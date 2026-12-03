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
for (const arg of process.argv.slice(2)) {
  const [name, ratioS = '1', errS = '0.01', texS = '1024', outName = name] = arg.split(':');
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
  const ratio = +ratioS;
  await doc.transform(dedup(), weld({}),
    ...(ratio < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio, error: +errS, lockBorder: false })] : []),
    prune(), textureCompress({ encoder: sharp, resize: [+texS, +texS], quality: 84 })); // keeps PNG (leaf alpha) / JPEG as they are
  const out = `public/assets/nature/${outName}.glb`;
  await io.write(out, doc);
  console.log(outName, 'tris', before, '->', tris(doc), (fs.statSync(out).size / 1024 | 0) + ' KB');
  fs.rmSync(dir, { recursive: true, force: true });
}
