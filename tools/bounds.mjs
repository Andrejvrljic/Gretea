import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/core';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const b = getBounds(doc.getRoot().listScenes()[0]);
  console.log(f.split('/').pop().padEnd(28), 'min', b.min.map(v => v.toFixed(2)).join(','), 'max', b.max.map(v => v.toFixed(2)).join(','),
    'mats', doc.getRoot().listMaterials().map(m => m.getName() + (m.getAlphaMode() !== 'OPAQUE' ? '(' + m.getAlphaMode() + ')' : '') + (m.getEmissiveTexture() ? '[E]' : '')).join(' '));
}
