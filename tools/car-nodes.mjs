import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = await io.read(process.argv[2]);
const scene = doc.getRoot().listScenes()[0];
function walk(n, d) { const m = n.getMesh(); console.log(' '.repeat(d*2) + n.getName(), m ? '[' + m.listPrimitives().map(p => p.getMaterial()?.getName()).join(',') + ']' : '', 't', n.getTranslation().map(v => +v.toFixed(2)).join(','), 's', n.getScale().map(v=>+v.toFixed(2)).join(',')); n.listChildren().forEach(c => walk(c, d + 1)); }
scene.listChildren().forEach(n => walk(n, 0));
