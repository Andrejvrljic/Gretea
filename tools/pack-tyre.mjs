// Packs the Poly Haven "old_tyre" scan (CC0) into public/assets/props/old_tyre.glb with 1K textures.
//   node tools/pack-tyre.mjs <folder with old_tyre.gltf>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, getBounds } from '@gltf-transform/functions';
import sharp from 'sharp';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2] + '/old_tyre.gltf');
await doc.transform(dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [1024, 1024], quality: 85 }));
let tris = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
const b = getBounds(doc.getRoot().listScenes()[0]);
console.log('tris', tris, 'bounds min', b.min.map((v) => v.toFixed(3)), 'max', b.max.map((v) => v.toFixed(3)));
await io.write('public/assets/props/old_tyre.glb', doc);
