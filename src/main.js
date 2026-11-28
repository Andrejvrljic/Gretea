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
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (mobile || settings.get('preset') === 'low') assets.texDir = 'tex1k';

  if (q.get('test')) return devTest(engine, assets, physics, settings);

  const game = new Game(engine, settings, physics, assets);
  window.__game = game; window.__engine = engine;
  await game.load();
  if (q.get('autostart')) { await game.authReady(); await game.startGame(false); }
  if (q.get('hour')) game.sky.setHour(+q.get('hour'));
  let last = performance.now(), frames = 0;
  const maxFrames = q.get('frames') ? +q.get('frames') : -1;
  // dynamic resolution controller: aim for >= 30 fps, measured over ~1 s windows
  let acc = 0, n = 0, warm = 0;
  const adapt = (rawDt) => {
    if (game.mode !== 'playing' && game.mode !== 'menu') return;
    if (rawDt > 0.5) return; // tab switch etc.
    warm += rawDt; if (warm < 3) return; // ignore shader warm-up after start
    acc += rawDt; n++;
    if (acc < 1) return;
    const avg = acc / n; acc = 0; n = 0;
    const s = engine.dynScale;
    if (avg > 1 / 28) engine.setDynamicScale(s * (avg > 1 / 15 ? 0.8 : 0.9));
    else if (avg < 1 / 50 && s < 1) engine.setDynamicScale(s * 1.07);
  };
  const loop = () => {
    const now = performance.now(); const raw = (now - last) / 1000; const dt = Math.min(raw, 0.1); last = now;
    if (!q.get('frames')) adapt(raw);
    game.update(q.get('frames') ? 1 / 30 : dt);
    // while paused the scene is frozen: draw it once and then stop rendering (saves battery and heat)
    if (game.mode === 'paused') game.pausedFrames = (game.pausedFrames || 0) + 1; else game.pausedFrames = 0;
    if (game.pausedFrames < 3) engine.render(dt);
    frames++;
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
