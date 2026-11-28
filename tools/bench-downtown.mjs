// Downtown cost analysis: node tools/bench-downtown.mjs [preset]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const preset = process.argv[2] || 'high';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.goto(`http://localhost:5173/?autostart=1&frames=1&preset=${preset}`, { timeout: 120000 });
await page.waitForFunction('window.__ready || window.__error', null, { timeout: 400000, polling: 500 });
const res = await page.evaluate(async () => {
  const g = window.__game, e = window.__engine, r = e.renderer;
  g.sky.setHour(15);
  await g.sky.prepare(15);
  g.player.teleport(3.6, 0.15, -300, Math.PI); g.cameraRig.yaw = Math.PI; g.cameraRig.pitch = 0.05;
  for (let i = 0; i < 120; i++) g.update(1 / 30);
  g.cameraRig.update = () => {};
  const cam = e.camera;
  const views = { street: [[3.6, 1.8, -300], [3.6, 30, -460]], up: [[3.6, 1.8, -300], [40, 120, -420]], aerial: [[-150, 120, -150], [40, 60, -400]] };
  const time = () => { for (let k = 0; k < 4; k++) e.render(1 / 30); r.getContext().finish(); const t = performance.now(); for (let k = 0; k < 8; k++) e.render(1 / 30); r.getContext().finish(); return +((performance.now() - t) / 8).toFixed(1); };
  const out = {};
  for (const [name, [p, l]] of Object.entries(views)) {
    cam.position.set(...p); cam.lookAt(...l); cam.updateMatrixWorld();
    g.city.update(0, g.sky, cam);
    const o = { base: time(), calls: r.info.render.calls, tris: +(r.info.render.triangles / 1e6).toFixed(2) };
    const toggles = {
      noShadow: [() => e.csm.lights.forEach((l) => { l.castShadow = false; }), () => e.csm.lights.forEach((l) => { l.castShadow = true; })],
      noAO: [() => { e.gtao.enabled = false; }, () => { e.gtao.enabled = !!g.settings.get('ao'); }],
      noBloom: [() => { e.bloom.enabled = false; }, () => { e.bloom.enabled = true; }],
      noBuildings: [() => g.city.group.children.filter((c) => c.isMesh && c.geometry.attributes.bdata).forEach((c) => { c.visible = false; }), () => g.city.group.children.filter((c) => c.isMesh && c.geometry.attributes.bdata).forEach((c) => { c.visible = true; })],
      noVehicles: [() => g.allVehicles().forEach((v) => { v.root.visible = false; }), () => g.allVehicles().forEach((v) => { v.root.visible = true; })],
      noPeds: [() => g.peds.active.forEach((p) => { p.char.root.visible = false; }), () => g.peds.active.forEach((p) => { p.char.root.visible = true; })],
      noLampLights: [() => g.lampLights.forEach((l) => { l.visible = false; }), () => g.lampLights.forEach((l) => { l.visible = true; })],
    };
    for (const [k, [off, on]] of Object.entries(toggles)) { off(); o[k] = time(); on(); }
    out[name] = o;
  }
  // CPU update cost downtown
  const t0 = performance.now(); for (let i = 0; i < 10; i++) g.update(1 / 30); out.updateMs = +((performance.now() - t0) / 10).toFixed(1);
  out.vehicles = g.allVehicles().length; out.peds = g.peds.count; out.pr = r.getPixelRatio();
  return out;
});
console.log(preset, JSON.stringify(res, null, 1));
await browser.close();
