// Measures bytes downloaded until the main menu is ready: node tools/load-size.mjs [url]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = process.argv[2] || 'http://localhost:5173/?frames=1';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
let total = 0; const byType = {};
page.on('response', async (r) => { try { const b = await r.body(); total += b.length; const u = r.url(); const k = u.includes('/assets/sky/') ? 'sky' : u.includes('/assets/tex/') ? 'textures' : u.includes('/assets/props/') ? 'props' : u.includes('/characters/') ? 'characters' : u.includes('/vehicles/') ? 'vehicles' : 'code+other'; byType[k] = (byType[k] || 0) + b.length; } catch {} });
const t0 = Date.now();
await page.goto(url, { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000 });
await page.waitForTimeout(1500);
const mb = (x) => (x / 1048576).toFixed(1) + ' MB';
console.log('total', mb(total), JSON.stringify(Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, mb(v)]))), 'peds created', await page.evaluate(() => window.__game?.peds.created), 'vehicles', await page.evaluate(() => window.__game?.allVehicles().length), 'skies loaded', await page.evaluate(() => Object.keys(window.__game?.sky.skyTex || {}).join(',')));
await browser.close();
