// Downloads CC0 models from Poly Haven (1K glTF), simplifies them for the web and writes
// public/assets/nature/<name>.glb.   node tools/fetch-models.mjs name:ratio:error [...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, simplify, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
fs.mkdirSync('public/assets/nature', { recursive: true });
const tris = (doc) => { let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? 0) / 3; return t; };
function leafCards(doc, prim, keep) {
  const idx = prim.getIndices().getArray(), P = prim.getAttribute('POSITION'), UV = prim.getAttribute('TEXCOORD_0'), N = prim.getAttribute('NORMAL');
  const n = P.getCount(), par = new Int32Array(n).map((_, i) => i);
  const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let i = 0; i < idx.length; i += 3) { const a = f(idx[i]); par[f(idx[i + 1])] = a; par[f(idx[i + 2])] = a; }
  const comps = new Map();
  for (let i = 0; i < n; i++) { const r = f(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i); }
  const s = Math.sqrt(keep), pos = [], uvs = [], nrm = [], ind = [];
  let k = 0, rnd = 12345; const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const p = [0, 0, 0], t = [0, 0], q = [0, 0, 0];
  for (const verts of comps.values()) {
    if (verts.length < 3 || rand() * keep >= 1) continue;
    // least-squares affine map uv -> position over the leaf's vertices
    let su = 0, sv = 0, c = [0, 0, 0], nn = [0, 0, 0], u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const i of verts) { UV.getElement(i, t); P.getElement(i, p); su += t[0]; sv += t[1]; for (let j = 0; j < 3; j++) c[j] += p[j]; if (N) { N.getElement(i, q); for (let j = 0; j < 3; j++) nn[j] += q[j]; } u0 = Math.min(u0, t[0]); u1 = Math.max(u1, t[0]); v0 = Math.min(v0, t[1]); v1 = Math.max(v1, t[1]); }
    const m = verts.length; su /= m; sv /= m; c = c.map((x) => x / m);
    let uu = 0, uv_ = 0, vv = 0; const pu = [0, 0, 0], pv = [0, 0, 0];
    for (const i of verts) { UV.getElement(i, t); P.getElement(i, p); const du = t[0] - su, dv = t[1] - sv; uu += du * du; uv_ += du * dv; vv += dv * dv; for (let j = 0; j < 3; j++) { pu[j] += du * (p[j] - c[j]); pv[j] += dv * (p[j] - c[j]); } }
    const det = uu * vv - uv_ * uv_; if (Math.abs(det) < 1e-12) continue;
    const A = [0, 1, 2].map((j) => (vv * pu[j] - uv_ * pv[j]) / det), B = [0, 1, 2].map((j) => (uu * pv[j] - uv_ * pu[j]) / det);
    const corner = (u, v) => [0, 1, 2].map((j) => c[j] + s * ((u - su) * A[j] + (v - sv) * B[j]));
    const ln = Math.hypot(...nn) || 1;
    for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]) { pos.push(...corner(u, v)); uvs.push(u, v); nrm.push(...nn.map((x) => x / ln)); }
    ind.push(k, k + 1, k + 2, k, k + 2, k + 3); k += 4;
  }
  const buf = doc.getRoot().listBuffers()[0];
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(nrm)).setBuffer(buf));
  for (const sem of prim.listSemantics()) if (!['POSITION', 'TEXCOORD_0', 'NORMAL'].includes(sem)) prim.setAttribute(sem, null);
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(ind)).setBuffer(buf));
}
for (const arg of process.argv.slice(2)) {
  const [name, ratioS = '1', errS = '0.01', texS = '1024', outName = name, keepS = '0'] = arg.split(':');
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const g = files.gltf['1k'].gltf;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
  const get = async (url, rel) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(await (await fetch(url)).arrayBuffer())); };
  await get(g.url, 'model.gltf');
  for (const [rel, f] of Object.entries(g.include)) await get(f.url, rel);
  const doc = await io.read(path.join(dir, 'model.gltf'));
  const before = tris(doc);
  // the glTF ships leaf colours as JPEG without alpha: merge Poly Haven's separate alpha map into a PNG
  for (const [key, v] of Object.entries(files)) {
    if (!/alpha$/i.test(key) || !v['1k']?.jpg) continue;
    const part = key.replace(/_?alpha$/i, '');
    const mat = doc.getRoot().listMaterials().find((m) => m.getName().endsWith(part));
    const tex = mat?.getBaseColorTexture(); if (!tex) continue;
    const diff = Buffer.from(tex.getImage()); const { width, height } = await sharp(diff).metadata();
    const aJpg = Buffer.from(await (await fetch(v['1k'].jpg.url)).arrayBuffer());
    const alpha = await sharp(aJpg).resize(width, height).extractChannel(0).raw().toBuffer();
    const png = await sharp(diff).removeAlpha().joinChannel(alpha, { raw: { width, height, channels: 1 } }).png().toBuffer();
    tex.setImage(png).setMimeType('image/png'); tex.setURI(tex.getURI().replace(/\.jpe?g$/i, '.png'));
    mat.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true);
    console.log('  alpha merged into', mat.getName());
  }
  const ratio = +ratioS, keep = +keepS;
  await doc.transform(dedup(), weld({}));
  // leaves: every modelled leaf becomes one textured card (2 triangles); only every n-th leaf is kept and
  // enlarged so the crown keeps its coverage. Mesh simplification would delete whole leaves instead.
  const detached = [];
  if (keep > 0) for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    if (!/leaves|leaf/i.test(prim.getMaterial()?.getName() || '')) continue;
    leafCards(doc, prim, keep); mesh.removePrimitive(prim); detached.push([mesh, prim]);
  }
  if (ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: +errS, lockBorder: false }));
  for (const [mesh, prim] of detached) mesh.addPrimitive(prim);
  await doc.transform(prune(), textureCompress({ encoder: sharp, resize: [+texS, +texS], quality: 84 })); // keeps PNG (leaf alpha) / JPEG as they are
  const out = `public/assets/nature/${outName}.glb`;
  await io.write(out, doc);
  console.log(outName, 'tris', before, '->', tris(doc), (fs.statSync(out).size / 1024 | 0) + ' KB');
  fs.rmSync(dir, { recursive: true, force: true });
}
