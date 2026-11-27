import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const r = doc.getRoot();
  console.log('==', f, 'meshes', r.listMeshes().length, 'mats', r.listMaterials().map(m=>m.getName()).join(','), 'tex', r.listTextures().map(t=>t.getName()+':'+(t.getSize()||[]).join('x')).join(' '));
  console.log(' anims', r.listAnimations().map(a=>a.getName()).join(','), 'skins', r.listSkins().length);
  const nodes = r.listNodes(); console.log(' nodes', nodes.length, nodes.slice(0,12).map(n=>n.getName()+(n.getMesh()?'[M]':'')+' s'+n.getScale().map(v=>+v.toFixed(3))).join(' | '));
  const exts = doc.getRoot().listExtensionsUsed().map(e=>e.extensionName); console.log(' ext', exts.join(','));
}
