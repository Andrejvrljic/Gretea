// Prepares character + vehicle GLBs: converts spec/gloss -> metal/rough, resizes textures to WebP, keeps rigs and animations.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, metalRough, draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import fs from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });
const S = '/tmp/claude-0', O = 'public/assets';
const jobs = [
  { src: `${S}/bab/mixamo/Characters/Ch14_nonPBR.glb`, out: `${O}/characters/man_hoodie.glb`, size: 2048, specgloss: true },
  { src: `${S}/bab/mixamo/Characters/rpm.glb`, out: `${O}/characters/man_casual.glb`, size: 1024 },
  { src: `${S}/stage/readyplayer.me.glb`, out: `${O}/characters/man_beard.glb`, size: 1024 },
  { src: `${S}/stage/Michelle.glb`, out: `${O}/characters/woman_casual.glb`, size: 1024, dropAnims: true },
  { src: `${S}/stage/Soldier.glb`, out: `${O}/characters/officer.glb`, size: 1024, dropAnims: true },
  { src: `${S}/stage/Xbot.glb`, out: `${O}/characters/anims.glb`, size: 256, animOnly: true },
  { src: `${S}/stage/CarConcept.glb`, out: `${O}/vehicles/concept.glb`, size: 1024 },
  { src: `${S}/stage/ferrari.glb`, out: `${O}/vehicles/sports.glb`, size: 1024 },
];
for (const j of jobs) {
  const doc = await io.read(j.src);
  const root = doc.getRoot();
  if (j.dropAnims) root.listAnimations().forEach(a => a.dispose());
  if (j.animOnly) { root.listMeshes().forEach(m => m.dispose()); root.listMaterials().forEach(m => m.dispose()); }
  const tf = [dedup()];
  if (j.specgloss) tf.push(metalRough());
  tf.push(prune({ keepLeaves: true }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [j.size, j.size], quality: 88 }));
  await doc.transform(...tf);
  if (!j.animOnly) { doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({ method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER }); }
  await io.write(j.out, doc);
  console.log(j.out, (fs.statSync(j.out).size / 1024 | 0) + 'KB', 'anims', root.listAnimations().map(a => a.getName()).join(','));
}
