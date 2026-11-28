// Real start flow (auth screen if present → menu → "Neues Spiel") with the live rAF loop, then frame times
// at the spawn and downtown. Dynamic resolution is frozen so versions are comparable.
// BASE=http://localhost:5173 node tools/real-flow.mjs [preset]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.env.BASE || 'http://localhost:5173';
const preset = process.argv[2] || 'high';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errs = []; page.on('pageerror', (e) => { if (!/Pointer Lock/i.test(e.message)) errs.push(e.message); });
await page.goto(`${base}/?preset=${preset}`, { timeout: 120000 });
await page.waitForFunction('window.__game && window.__game.mode === "menu"', null, { timeout: 400000, polling: 500 });
await page.evaluate(() => { window.__engine.setDynamicScale = () => {}; });
// auth screen (offline variant when no API) or straight to menu
for (let i = 0; i < 60; i++) {
  if (await page.$('#auth [data-offline]:not(.hidden)')) { await page.evaluate(() => document.querySelector('#auth [data-offline]').click()); }
  if (await page.evaluate(() => { const b = document.querySelector('[data-a=new]'); return b && b.offsetParent !== null; })) break;
  await page.waitForTimeout(500);
}
await page.waitForTimeout(3000); // menu cinematic like a real player
await page.evaluate(() => document.querySelector('[data-a=new]').click());
await page.waitForFunction('window.__game.mode === "playing"', null, { timeout: 200000, polling: 250 });
const measure = (label, secs) => page.evaluate(async ([label, secs]) => {
  const g = window.__game;
  const frames = []; let last = performance.now();
  await new Promise((res) => {
    const end = performance.now() + secs * 1000;
    const f = () => { const n = performance.now(); frames.push(n - last); last = n; if (n < end) requestAnimationFrame(f); else res(); };
    requestAnimationFrame(f);
  });
  frames.shift(); frames.sort((a, b) => a - b);
  return { label, n: frames.length, median: +frames[frames.length >> 1].toFixed(0), p95: +frames[Math.floor(frames.length * 0.95)].toFixed(0), max: +frames[frames.length - 1].toFixed(0), calls: window.__engine.renderer.info.render.calls, pr: +window.__engine.renderer.getPixelRatio().toFixed(2), mode: g.mode, mp: g.mp?.status };
}, [label, secs]);
await page.waitForTimeout(4000);
const out = [await measure('spawn', 12)];
await page.evaluate(() => { const g = window.__game; g.sky.setHour(15); g.player.teleport(3.6, 0.15, -300, Math.PI); g.cameraRig.yaw = Math.PI; });
await page.waitForTimeout(5000);
out.push(await measure('downtown', 12));
console.log(base, JSON.stringify(out), errs.slice(0, 3));
await browser.close();
