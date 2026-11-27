// Converts Poly Haven glTF props into compact GLBs for the web (simplified meshes, 1k textures).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, simplify, prune, textureCompress, flatten, join, resample } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out] = process.argv.slice(2);
const spec = {
  street_lamp_01: [0.05, 0.01], fire_hydrant: [0.012, 0.02], metal_trash_can: [0.08, 0.02], modular_street_seating: [0.08, 0.01],
  concrete_road_barrier: [0.03, 0.01], shrub_02: [0.12, 0.05], wooden_crate_01: [0.3, 0.01], Barrel_01: [0.4, 0.01],
  CoffeeCart_01: [0.1, 0.01], painted_wooden_bench: [1, 0], planter_box_01: [0.2, 0.01],
};
await MeshoptSimplifier.ready;
fs.mkdirSync(out, { recursive: true });
for (const [name, [ratio, error]] of Object.entries(spec)) {
  const doc = await io.read(`${src}/${name}/${name}.gltf`);
  await doc.transform(dedup(), flatten(), join(), weld({}),
    ...(ratio < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false })] : []),
    prune(), textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [1024, 1024], quality: 85 }));
  // normal/ARM maps stay JPEG; fine for props.
  await io.write(`${out}/${name}.glb`, doc);
  let tris = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
  console.log(name, 'tris', tris, (fs.statSync(`${out}/${name}.glb`).size / 1024 | 0) + 'KB');
}
