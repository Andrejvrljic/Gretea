// Downloads CC0 PBR texture sets from Poly Haven (diffuse, OpenGL normal, ARM) as 2K JPEGs into
// public/assets/tex and 1K copies into public/assets/tex1k (phones / low preset).
//   node tools/fetch-textures.mjs red_brick_03 white_plaster_02 ...
import fs from 'node:fs';
import sharp from 'sharp';

const names = process.argv.slice(2);
const out2k = 'public/assets/tex', out1k = 'public/assets/tex1k';
for (const name of names) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const pick = (key) => files[key]?.['2k']?.jpg?.url || files[key]?.['2k']?.png?.url;
  const maps = { diff: pick('Diffuse'), nor: pick('nor_gl'), arm: pick('arm') };
  for (const [suffix, url] of Object.entries(maps)) {
    if (!url) { console.log(name, suffix, 'missing'); continue; }
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    await sharp(buf).jpeg({ quality: 86, mozjpeg: true }).toFile(`${out2k}/${name}_${suffix}.jpg`);
    await sharp(buf).resize(1024, 1024).jpeg({ quality: 84, mozjpeg: true }).toFile(`${out1k}/${name}_${suffix}.jpg`);
    console.log(name, suffix, (fs.statSync(`${out2k}/${name}_${suffix}.jpg`).size / 1024 | 0) + ' KB');
  }
}
