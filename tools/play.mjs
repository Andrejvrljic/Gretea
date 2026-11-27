// Scripted play-test: node tools/play.mjs <script.json> <outPrefix>
// script: [{keys:["KeyW"], sec:3, shot:"name"} ...]  (simulation runs at 30 Hz without rendering, then one frame is rendered)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [scriptFile, prefix = '/tmp/claude-0/play', query = '?autostart=1&frames=1'] = process.argv.slice(2);
const script = JSON.parse(fs.readFileSync(scriptFile, 'utf8'));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (m) => { if (m.type() !== 'debug') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
await page.goto('http://localhost:5173/' + query, { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000, polling: 500 });
const err = await page.evaluate('window.__error'); if (err) { console.log('ERROR', err); }
for (const [i, step] of script.entries()) {
  const out = await page.evaluate(async ({ keys, sec, hour, evalJs }) => {
    const g = window.__game, e = window.__engine;
    if (hour !== undefined) g.sky.setHour(hour);
    if (evalJs) { try { (0, eval)(evalJs); } catch (er) { return 'evalErr ' + er.message; } }
    const n = Math.round((sec || 0) * 30);
    for (let k = 0; k < n; k++) {
      g.input.keys = new Set(keys || []);
      if (k === 0) for (const kk of keys || []) g.input.pressed.add(kk);
      g.update(1 / 30);
    }
    g.input.keys = new Set();
    e.render(1 / 30);
    const p = g.player, v = p.vehicle;
    return JSON.stringify({ pos: [p.position.x, p.position.y, p.position.z].map((x) => +x.toFixed(1)), inCar: !!v, kmh: v ? +(v.forwardSpeed * 3.6).toFixed(0) : 0, gear: v?.phys.gear, hp: p.health, wanted: g.police.wanted, traffic: g.traffic.cars.length, peds: g.peds.count, calls: e.renderer.info.render.calls, money: g.state.money, mission: g.missions.active?.type || null });
  }, step);
  console.log(i, step.shot || '', out);
  if (step.shot) await page.screenshot({ path: `${prefix}_${step.shot}.png`, timeout: 240000 });
}
console.log(logs.filter((l) => !/vite|GPU stall|Download the React/.test(l)).slice(-(+process.env.NLOG || 20)).join('\n'));
await browser.close();
