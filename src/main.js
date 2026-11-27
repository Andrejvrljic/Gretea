import * as THREE from 'three';
import { Settings } from './core/Settings.js';
import { Engine } from './core/Engine.js';
import { Assets } from './core/Assets.js';
import { Physics } from './physics/Physics.js';
import { Sky } from './world/Sky.js';
import { City } from './world/City.js';

const q = new URLSearchParams(location.search);
(async () => {
  const settings = new Settings();
  if (q.get('preset')) settings.applyPreset(q.get('preset'));
  await Physics.init();
  const physics = new Physics();
  const engine = new Engine(document.getElementById('app'), settings);
  const assets = new Assets(engine.renderer);
  assets.onProgress = (p) => { document.title = 'Loading ' + Math.round(p * 100) + '%'; };
  const sky = new Sky(engine.renderer, engine.scene, assets);
  await sky.load();
  if (q.get('hour')) sky.setHour(+q.get('hour'));
  const city = new City(engine, assets, physics, settings);
  await city.build((s) => console.log('build:', s));
  const cam = (q.get('cam') || '420,30,300').split(',').map(Number);
  const look = (q.get('look') || '200,40,0').split(',').map(Number);
  engine.camera.position.set(...cam); engine.camera.lookAt(...look);
  let test = null;
  if (q.get('test') === 'cars') test = await (await import('./dev/tests.js')).carTest(engine, assets, physics, q);
  if (q.get('test') === 'chars') test = await (await import('./dev/tests.js')).charTest(engine, assets, q);
  (await import('./world/Culling.js')).culling.forceAll(engine.camera);
  window.__engine = engine; window.__sky = sky; window.__city = city;
  let last = performance.now(), frames = 0;
  const maxFrames = q.get('frames') ? +q.get('frames') : -1;
  console.log('build done', performance.now().toFixed(0));
  const loop = () => {
    const now = performance.now(); const dt = Math.min((now - last) / 1000, 0.1); last = now;
    sky.update(dt, engine.camera); engine.applySky(sky); city.update(dt, sky, engine.camera);
    engine.render(dt); frames++;
    if (frames === maxFrames) { window.__ready = true; console.log('frame ms', (performance.now() - now).toFixed(0)); return; }
    requestAnimationFrame(loop);
  };
  loop();
})().catch((e) => { console.error(e); window.__error = String(e && e.stack || e); });
