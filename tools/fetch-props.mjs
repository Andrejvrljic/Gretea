// Downloads CC0 prop models from Poly Haven (1K glTF), merges and simplifies them for the web and writes
// public/assets/props/<name>.glb.   node tools/fetch-props.mjs name[:ratio[:error[:texSize[:keepRegex[:outName]]]]] ...
// keepRegex: only the kit pieces (node names) matching it are kept (e.g. one post out of a modular fence kit).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, simplify, prune, textureCompress, flatten, join } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
const out = 'public/assets/props';
fs.mkdirSync(out, { recursive: true });
const tris = (doc) => { let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? 0) / 3; return t; };
for (const arg of process.argv.slice(2)) {
  const [name, ratioS = '1', errS = '0.01', texS = '512', keep = '', outName = name] = arg.split(':');
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const g = files.gltf['1k'].gltf;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
  const get = async (url, rel) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(await (await fetch(url)).arrayBuffer())); };
  await get(g.url, 'model.gltf');
  for (const [rel, f] of Object.entries(g.include)) await get(f.url, rel);
  const doc = await io.read(path.join(dir, 'model.gltf'));
  if (keep) { const re = new RegExp(keep); for (const n of doc.getRoot().listNodes()) if (!re.test(n.getName()) && n.getMesh()) n.dispose(); }
  const before = tris(doc), ratio = +ratioS;
  await doc.transform(dedup(), flatten(), join(), weld({}),
    ...(ratio < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio, error: +errS, lockBorder: false })] : []),
    prune(), textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [+texS, +texS], quality: 85 }));
  await io.write(`${out}/${outName}.glb`, doc);
  const box = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).map((p) => [p.getAttribute('POSITION').getMin([]), p.getAttribute('POSITION').getMax([])]);
  const mn = [0, 1, 2].map((i) => Math.min(...box.map((b) => b[0][i]))), mx = [0, 1, 2].map((i) => Math.max(...box.map((b) => b[1][i])));
  console.log(outName, 'tris', before, '->', tris(doc), (fs.statSync(`${out}/${outName}.glb`).size / 1024 | 0) + 'KB', 'size', mx.map((v, i) => (v - mn[i]).toFixed(2)).join(' x '), 'min', mn.map((v) => v.toFixed(2)).join(','));
  fs.rmSync(dir, { recursive: true, force: true });
}
