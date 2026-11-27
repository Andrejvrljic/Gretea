import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const i = p.getIndices(); tris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
  const nodes = doc.getRoot().listNodes().filter(n => n.getMesh());
  console.log(f.split('/').pop(), 'tris', tris, 'meshNodes', nodes.length, nodes.slice(0,6).map(n=>n.getName()).join(','));
}
