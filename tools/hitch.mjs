// Hitch profiler: drives through downtown and reports frames whose update/render exceed a budget.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const preset = process.argv[2] || 'high';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
await page.goto(`http://localhost:5173/?autostart=1&frames=1&preset=${preset}`, { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000, polling: 500 });
const res = await page.evaluate(async () => {
  const g = window.__game, e = window.__engine;
  g.sky.setHour(15); await g.sky.prepare(15);
  const v = g.vehicles.create('sedan', { x: -1.8, y: 1, z: 400 }, Math.PI); g.registerVehicle(v); g.enterVehicle(v);
  const prof = {}; let frameProf = {};
  const wrap = (obj, name, label) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const t = performance.now(); const r = f(...a); const d = performance.now() - t; frameProf[label] = (frameProf[label] || 0) + d; return r; }; };
  wrap(g.physics, 'step', 'physics'); wrap(g.traffic, 'update', 'traffic'); wrap(g.peds, 'update', 'peds'); wrap(g, '_streamParked', 'parked');
  wrap(g.sky, 'update', 'sky'); wrap(g.city, 'update', 'city'); wrap(g.hud, 'update', 'hud'); wrap(g.police, 'update', 'police'); wrap(g.missions, 'update', 'missions');
  const hitches = []; const all = []; const progLog = []; let progN = e.renderer.info.programs.length; const seen = new Set(e.renderer.info.programs.map((p) => p.cacheKey));
  for (let i = 0; i < 30 * 25; i++) { // 25 s driving north through downtown
    frameProf = {};
    g.input.keys = new Set(['KeyW']);
    const v2 = g.player.vehicle; if (v2 && v2.forwardSpeed > 14) g.input.keys = new Set();
    const t0 = performance.now(); g.update(1 / 30); const t1 = performance.now();
    let rt = 0; if (i % 5 === 0) { e.render(1 / 30); rt = performance.now() - t1; const ps = e.renderer.info.programs; if (ps.length !== progN) { for (const p of ps) if (!seen.has(p.cacheKey)) { seen.add(p.cacheKey); progLog.push(i + ':' + p.name + ':' + p.cacheKey.slice(0, 90)); } progN = ps.length; } }
    const ut = t1 - t0; all.push(ut);
    const sm = g.smoke; let near = 0; for (let k = 0; k < sm.n; k++) { if (sm.data[k * 4 + 1] > 0.01) { const dx = sm.pos[k * 3] - e.camera.position.x, dy = sm.pos[k * 3 + 1] - e.camera.position.y, dz = sm.pos[k * 3 + 2] - e.camera.position.z; if (dx * dx + dy * dy + dz * dz < 36) near++; } }
    if (ut > 12 || rt > 120) hitches.push({ i, smokeNear: near, update: +ut.toFixed(1), render: +rt.toFixed(0), z: Math.round(g.player.position.z), ...Object.fromEntries(Object.entries(frameProf).filter(([, x]) => x > 2).map(([k, x]) => [k, +x.toFixed(1)])) });
  }
  all.sort((a, b) => a - b);
  return { median: +all[all.length >> 1].toFixed(2), p95: +all[Math.floor(all.length * 0.95)].toFixed(2), max: +all[all.length - 1].toFixed(1), count: hitches.length, hitches: hitches.slice(0, 12), programsAdded: progLog.length, progLog: progLog.slice(0, 40) };
});
console.log(preset, JSON.stringify(res));
await browser.close();
