// Chain-link wire texture of Poly Haven's "modular_chainlink_fence" (CC0): colour + alpha mask merged into one
// RGBA PNG, plus the normal map (2K in tex/, 1K in tex1k/).   node tools/fetch-chainlink.mjs
import sharp from 'sharp';
const files = await (await fetch('https://api.polyhaven.com/files/modular_chainlink_fence')).json();
const get = async (k) => Buffer.from(await (await fetch(files[k]['2k'].png.url)).arrayBuffer());
const [diff, alpha, nor] = await Promise.all([get('wire_diff'), get('wire_alpha'), get('wire_nor_gl')]);
for (const [dir, size] of [['public/assets/tex', 1024], ['public/assets/tex1k', 512]]) {
  // interleave by hand: 8-bit RGB from the colour map + one channel of the alpha map
  const rgb = await sharp(diff).resize(size, size).removeAlpha().toColourspace('srgb').raw({ depth: 'uchar' }).toBuffer();
  const a = await sharp(alpha).resize(size, size).toColourspace('b-w').raw({ depth: 'uchar' }).toBuffer();
  const n = size * size, ca = a.length / n, out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) { out[i * 4] = rgb[i * 3]; out[i * 4 + 1] = rgb[i * 3 + 1]; out[i * 4 + 2] = rgb[i * 3 + 2]; out[i * 4 + 3] = a[i * ca]; }
  await sharp(out, { raw: { width: size, height: size, channels: 4 } }).png({ compressionLevel: 9 }).toFile(`${dir}/chainlink_wire_diff.png`);
  await sharp(nor).resize(size, size).jpeg({ quality: 86 }).toFile(`${dir}/chainlink_wire_nor.jpg`);
}
console.log('ok');
