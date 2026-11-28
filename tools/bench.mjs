// Performance benchmark: node tools/bench.mjs [query]
// Starts a game, places the player in a car downtown and measures update/render cost.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const query = process.argv[2] || '?autostart=1&frames=1';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; page.on('pageerror', (e) => { if (!/Pointer Lock/.test(e.message)) errs.push(e.message); });
await page.goto('http://localhost:5173/' + query, { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000, polling: 500 });
const res = await page.evaluate(async () => {
  const g = window.__game, e = window.__engine;
  g.sky.setHour(17.5);
  const P = (new URLSearchParams(location.search).get('pos') || '115.4,300').split(',').map(Number); const v = g.vehicles.create('sports', { x: P[0], y: 1, z: P[1] }, Math.PI); g.registerVehicle(v); g.enterVehicle(v);
  // warm-up: drive a little so traffic and peds spawn
  for (let i = 0; i < 90; i++) { g.input.keys = new Set(['KeyW']); g.update(1 / 30); }
  for (let i = 0; i < 3; i++) e.render(1 / 30);
  const prof = {};
  const wrap = (obj, name, label) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const t = performance.now(); const r = f(...a); prof[label] = (prof[label] || 0) + performance.now() - t; return r; }; };
  wrap(g.physics, 'step', 'physics'); wrap(g.traffic, 'update', 'traffic'); wrap(g.peds, 'update', 'peds'); wrap(g.peds, 'checkVehicleHits', 'pedHits');
  wrap(g.hud, 'update', 'hud'); wrap(g.missions, 'update', 'missions'); wrap(g.sky, 'update', 'sky'); wrap(g.city, 'update', 'city');
  wrap(g.police, 'update', 'police'); wrap(g.cameraRig, 'update', 'camera'); wrap(g, '_effects', 'effects'); wrap(g, '_dynamicLights', 'lights'); wrap(g.player, 'update', 'player');
  const N = 12; let tu = 0, tr = 0, calls = 0, tris = 0, steps = 0;
  for (let i = 0; i < N; i++) {
    g.input.keys = new Set(['KeyW']);
    const t0 = performance.now(); g.update(1 / 30); const t1 = performance.now();
    e.render(1 / 30); e.renderer.getContext().finish(); const t2 = performance.now();
    tu += t1 - t0; tr += t2 - t1; calls += e.renderer.info.render.calls; tris += e.renderer.info.render.triangles;
  }
  const calls0 = () => { e.render(1 / 30); return e.renderer.info.render.calls; };
  const base = calls0(); const breakdown = {};
  const cats = { vehicles: g.allVehicles().map((v) => v.root), peds: g.peds.pool.concat(g.peds.active).map((p) => p.char.root), missions: [g.missions.group] };
  for (const c of g.city.group.children) { const k = c.name || c.type; (cats['city:' + k] = cats['city:' + k] || []).push(c); }
  for (const [k, objs] of Object.entries(cats)) { const vis = objs.map((o) => o.visible); objs.forEach((o) => { o.visible = false; }); breakdown[k] = base - calls0(); objs.forEach((o, i) => { o.visible = vis[i]; }); }
  Object.keys(prof).forEach((k) => { prof[k] = +(prof[k] / N).toFixed(2); });
  return { breakdown, prof, updateMs: +(tu / N).toFixed(1), renderMs: +(tr / N).toFixed(1), drawCalls: Math.round(calls / N), trisM: +(tris / N / 1e6).toFixed(2),
    vehicles: g.allVehicles().length, traffic: g.traffic.cars.length, peds: g.peds.count, preset: g.settings.get('preset'), pr: e.renderer.getPixelRatio() };
});
console.log(JSON.stringify(res), errs.slice(0, 3).join(' | '));
await browser.close();
