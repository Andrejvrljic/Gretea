// Drives to the slow spot and isolates the expensive scene part with toggles.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
await page.goto('http://localhost:5173/?autostart=1&frames=1&preset=high', { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000, polling: 500 });
const res = await page.evaluate(async () => {
  const g = window.__game, e = window.__engine, r = e.renderer;
  g.sky.setHour(15); await g.sky.prepare(15);
  const v = g.vehicles.create('sedan', { x: -1.8, y: 1, z: 400 }, Math.PI); g.registerVehicle(v); g.enterVehicle(v);
  const trace = []; let parts = {}; let perDraw = false; let draws = [];
  const gl = r.getContext(); const rbd = r.renderBufferDirect.bind(r);
  r.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    if (!perDraw) return rbd(camera, scene, geometry, material, object, group);
    gl.finish(); const t0 = performance.now(); rbd(camera, scene, geometry, material, object, group); gl.finish();
    const ms = performance.now() - t0;
    if (ms > 50) { let p = object, path = []; while (p && path.length < 4) { path.push(p.name || p.type); p = p.parent; } draws.push({ ms: Math.round(ms), obj: path.join('<'), mat: material.type + ':' + (material.name || ''), count: object.count, vis: object.visible, pos: object.getWorldPosition(new (object.position.constructor)()).toArray().map(Math.round) }); }
  };
  const W = (obj, name, label) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const t0 = performance.now(); const res = f(...a); parts[label] = (parts[label] || 0) + performance.now() - t0; return res; }; };
  W(r.shadowMap, 'render', 'shadowMap'); e.composer.passes.forEach((p, k) => W(p, 'render', 'pass' + k + ':' + p.constructor.name));
  W(e.csm, 'update', 'csmUpdate'); W(g.sky, 'update', 'skyUpdate'); W(g.sky.pmrem, 'fromEquirectangular', 'pmrem');
  for (let i = 0; i < 600; i++) {
    const v2 = g.player.vehicle; g.input.keys = new Set(v2 && v2.forwardSpeed > 14 ? [] : ['KeyW']); parts = {}; g.update(1 / 30); const upd = { ...parts };
    parts = {}; perDraw = i >= 540; draws = [];
    if (i % 5 === 0) { const t0 = performance.now(); e.render(1 / 30); const ms = performance.now() - t0; if (ms > 200 || Object.values(upd).some((x) => x > 100)) { const m = r.info.memory; trace.push([i, Math.round(ms), JSON.stringify(draws.slice(0, 5)), JSON.stringify(Object.fromEntries(Object.entries(upd).map(([k, v]) => [k, Math.round(v)]))), Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v)]))]); } }
  }
  return trace;
  const t = () => { const t0 = performance.now(); e.render(1 / 30); r.getContext().finish(); return Math.round(performance.now() - t0); };
  const out = { cam: e.camera.position.toArray().map(Math.round), car: g.player.vehicle?.position.toArray().map(Math.round), speed: g.player.vehicle?.speed.toFixed(1), base: t(), calls: r.info.render.calls };
  const sceneKids = e.scene.children;
  for (const c of sceneKids) {
    const name = (c.name || c.type) + (c.isMesh ? ':' + (c.material?.type || '') : '');
    const was = c.visible; c.visible = false; const ms = t(); c.visible = was;
    if (ms < out.base * 0.6) out['hide ' + name] = ms;
  }
  for (const c of g.city.group.children) { const was = c.visible; c.visible = false; const ms = t(); c.visible = was; if (ms < out.base * 0.6) out['hide city/' + (c.name || c.type)] = ms; }
  for (const [k, pass] of Object.entries({ gtao: e.gtao, bloom: e.bloom, smaa: e.smaa })) { const w = pass.enabled; pass.enabled = false; const ms = t(); pass.enabled = w; if (ms < out.base * 0.6) out['off ' + k] = ms; }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
