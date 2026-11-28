// Removes unused morph targets (facial blend shapes) from character GLBs: smaller downloads, cheaper skinning.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import fs from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });
for (const f of process.argv.slice(2)) {
  const before = fs.statSync(f).size;
  const doc = await io.read(f);
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) for (const t of prim.listTargets()) { prim.removeTarget(t); t.dispose(); n++; }
    mesh.setWeights([]);
  }
  await doc.transform(prune());
  const ext = doc.getRoot().listExtensionsUsed().find((e) => e.extensionName === 'KHR_draco_mesh_compression');
  if (!ext) doc.createExtension(KHRDracoMeshCompression).setRequired(true);
  await io.write(f, doc);
  console.log(f, 'morph targets removed:', n, (before / 1024 | 0) + 'KB ->', (fs.statSync(f).size / 1024 | 0) + 'KB');
}
