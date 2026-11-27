import { Settings, autoDetectPreset } from './core/Settings.js';
import { Engine } from './core/Engine.js';
import { Assets } from './core/Assets.js';
import { Physics } from './physics/Physics.js';
import { Game } from './game/Game.js';

const q = new URLSearchParams(location.search);

async function boot() {
  const settings = new Settings();
  const firstRun = !localStorage.getItem('neoncoast.settings.v1');
  if (q.get('preset')) settings.applyPreset(q.get('preset'));
  await Physics.init();
  const physics = new Physics();
  const engine = new Engine(document.getElementById('app'), settings);
  if (firstRun && !q.get('preset')) settings.applyPreset(autoDetectPreset(engine.renderer));
  if ('ontouchstart' in window) document.body.classList.add('touch-on');
  const assets = new Assets(engine.renderer);

  if (q.get('test')) return devTest(engine, assets, physics, settings);

  const game = new Game(engine, settings, physics, assets);
  window.__game = game; window.__engine = engine;
  await game.load();
  if (q.get('autostart')) game.startGame(false);
  if (q.get('hour')) game.sky.setHour(+q.get('hour'));
  let last = performance.now(), frames = 0;
  const maxFrames = q.get('frames') ? +q.get('frames') : -1;
  const loop = () => {
    const now = performance.now(); const dt = Math.min((now - last) / 1000, 0.1); last = now;
    game.update(q.get('frames') ? 1 / 30 : dt);
    engine.render(dt); frames++;
    if (frames === maxFrames) { window.__ready = true; return; }
    requestAnimationFrame(loop);
  };
  loop();
  if (maxFrames < 0) window.__ready = true;
}

async function devTest(engine, assets, physics, settings) {
  const { Sky } = await import('./world/Sky.js');
  const { City } = await import('./world/City.js');
  const { culling } = await import('./world/Culling.js');
  const tests = await import('./dev/tests.js');
  const sky = new Sky(engine.renderer, engine.scene, assets); await sky.load();
  if (q.get('hour')) sky.setHour(+q.get('hour'));
  const city = new City(engine, assets, physics, settings); await city.build();
  const cam = (q.get('cam') || '420,30,300').split(',').map(Number);
  const look = (q.get('look') || '200,40,0').split(',').map(Number);
  engine.camera.position.set(...cam); engine.camera.lookAt(...look);
  if (q.get('test') === 'cars') await tests.carTest(engine, assets, physics, q);
  if (q.get('test') === 'chars') await tests.charTest(engine, assets, q);
  culling.forceAll(engine.camera);
  window.__engine = engine;
  let frames = 0; const maxFrames = +(q.get('frames') || 2);
  const loop = () => {
    sky.update(1 / 30, engine.camera); engine.applySky(sky); city.update(1 / 30, sky, engine.camera); engine.render(1 / 30);
    if (++frames >= maxFrames) { window.__ready = true; return; }
    requestAnimationFrame(loop);
  };
  loop();
}

boot().catch((e) => { console.error(e); window.__error = String(e && e.stack || e); const d = document.createElement('pre'); d.style.cssText = 'position:fixed;left:10px;top:10px;color:#f66;z-index:99;white-space:pre-wrap;font:12px monospace'; d.textContent = 'Fehler beim Start:\n' + (e && e.stack || e); document.body.appendChild(d); });
