// Weapons: CC0 Poly Haven models and PBR texture sets in three texture tiers.
//   node tools/fetch-weapons.mjs
// Models  -> public/assets/weapons/<name>_{4k,2k,1k}.glb (full geometry, textures 4096/2048/1024 px)
// Sets    -> public/assets/tex4k (4K), public/assets/tex (2K), public/assets/tex1k (1K): <name>_{diff,nor,arm}.jpg
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, flatten, join, weld } from '@gltf-transform/functions';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// name -> nodes to keep (the pistol file shows two pistols plus magazines, the rifle file a spare bolt and a bullet)
const ALL = { service_pistol: /_a$/, bolt_action_rifle_7_62: /(scope|wrap|7_62|bolt_a|trigger)$/ };
const MODELS = process.env.ONLY_SETS ? {} : process.env.ONLY ? { [process.env.ONLY]: ALL[process.env.ONLY] } : ALL; // ONLY=name: just that model
const SETS = process.env.ONLY_SETS ? process.env.ONLY_SETS.split(',') : ['blue_metal_plate', 'rubber_tiles', 'green_metal_rust', 'dark_wood']; // ONLY_SETS=a,b: just these texture sets
const TIERS = { '4k': 4096, '2k': 2048, '1k': 1024 };
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const get = async (url) => Buffer.from(await (await fetch(url)).arrayBuffer());

fs.mkdirSync('public/assets/weapons', { recursive: true });
for (const [name, keep] of Object.entries(MODELS)) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const g = files.gltf['4k'].gltf;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phw-'));
  const save = async (url, rel) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, await get(url)); };
  await save(g.url, 'model.gltf');
  for (const [rel, f] of Object.entries(g.include)) await save(f.url, rel);
  for (const [tier, px] of Object.entries(TIERS)) {
    const doc = await io.read(path.join(dir, 'model.gltf'));
    for (const n of doc.getRoot().listNodes()) if (n.getMesh() && !keep.test(n.getName())) n.dispose();
    await doc.transform(dedup(), flatten(), join(), weld({}), prune(),
      // all textures as WebP (4K JPEG/PNG sets would be far too big for the web; WebP keeps the alpha of the sling)
      async (d) => {
        for (const t of d.getRoot().listTextures()) {
          const img = t.getImage(), meta = await sharp(img).metadata();
          const normal = /nor|normal/i.test(t.getName() + t.getURI());
          t.setImage(await sharp(img).resize(Math.min(px, meta.width), Math.min(px, meta.height)).webp({ quality: normal ? 90 : 86 }).toBuffer()).setMimeType('image/webp');
          if (t.getURI()) t.setURI(t.getURI().replace(/\.\w+$/, '.webp'));
        }
        d.createExtension(EXTTextureWebP).setRequired(true);
      });
    const out = `public/assets/weapons/${name}_${tier}.glb`;
    await io.write(out, doc);
    console.log(out, (fs.statSync(out).size / 1024 | 0) + ' KB');
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

for (const name of process.env.ONLY_MODELS ? [] : SETS) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const pick = (key) => files[key]?.['4k']?.jpg?.url || files[key]?.['4k']?.png?.url;
  for (const [suffix, key] of [['diff', 'Diffuse'], ['nor', 'nor_gl'], ['arm', 'arm']]) {
    const url = pick(key); if (!url) { console.log(name, suffix, 'missing'); continue; }
    const buf = await get(url);
    await sharp(buf).resize(4096, 4096).jpeg({ quality: 86, mozjpeg: true }).toFile(`public/assets/tex4k/${name}_${suffix}.jpg`);
    await sharp(buf).resize(2048, 2048).jpeg({ quality: 86, mozjpeg: true }).toFile(`public/assets/tex/${name}_${suffix}.jpg`);
    await sharp(buf).resize(1024, 1024).jpeg({ quality: 84, mozjpeg: true }).toFile(`public/assets/tex1k/${name}_${suffix}.jpg`);
    console.log(name, suffix, (fs.statSync(`public/assets/tex4k/${name}_${suffix}.jpg`).size / 1024 | 0) + ' KB (4K)');
  }
}
