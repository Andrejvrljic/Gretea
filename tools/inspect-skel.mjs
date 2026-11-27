import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const r = doc.getRoot();
  const hips = r.listNodes().find(n => /Hips/.test(n.getName()));
  let tris = 0; for (const m of r.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
  console.log('==', f.split('/').pop(), 'tris', tris, 'bones', r.listSkins().map(s => s.listJoints().length), 'hips', hips?.getName(), hips?.getTranslation().map(v => +v.toFixed(3)));
  console.log('  root chain:', (() => { let n = hips, s = []; while (n) { s.push(n.getName() + ' s' + n.getScale().map(v => +v.toFixed(3)) + ' r' + n.getRotation().map(v => +v.toFixed(2))); n = n.getParentNode(); } return s.join(' <- '); })());
  console.log('  mats', r.listMaterials().map(m => m.getName()).join(', '), '| meshes', r.listMeshes().map(m=>m.getName()).join(','));
  for (const a of r.listAnimations()) { const hc = a.listChannels().find(c => c.getTargetNode() === hips && c.getTargetPath() === 'translation'); const out = hc?.getSampler().getOutput(); console.log('  anim', a.getName(), 'channels', a.listChannels().length, 'dur', a.listSamplers()[0].getInput().getMax([])[0].toFixed(2), 'hipsT0', out ? out.getElement(0, []).map(v => +v.toFixed(2)) : '-', 'hipsTend', out ? out.getElement(out.getCount() - 1, []).map(v => +v.toFixed(2)) : '-'); }
}
