// Headless screenshot helper: node tools/shot.mjs "<query>" out.png [width height waitMs]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [query = '', out = 'shot.png', w = '1280', h = '720', wait = '1500'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
const t0 = Date.now();
await page.goto('http://localhost:5173/' + query, { waitUntil: 'load', timeout: 120000 });
try { await page.waitForFunction('window.__ready || window.__error', null, { timeout: 300000, polling: 500 }); } catch (e) { logs.push('timeout waiting for ready'); }
await page.waitForTimeout(+wait);
const err = await page.evaluate('window.__error');
const info = await page.evaluate(() => { const e = window.__engine; if (!e) return null; const i = e.renderer.info; return { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, progs: i.programs?.length }; });
await page.screenshot({ path: out });
console.log('time', ((Date.now() - t0) / 1000).toFixed(1) + 's', 'info', JSON.stringify(info));
if (err) console.log('ERROR', err);
console.log(logs.filter((l) => !l.includes('[vite]')).slice(-25).join('\n'));
await browser.close();
