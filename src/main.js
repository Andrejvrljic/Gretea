import { Settings } from './core/Settings.js';
import { Engine } from './core/Engine.js';
import { Assets } from './core/Assets.js';
import { Physics } from './physics/Physics.js';
import { Game } from './game/Game.js';

const q = new URLSearchParams(location.search);

async function boot() {
  const settings = new Settings();
  if (q.get('preset')) settings.applyPreset(q.get('preset'));
  // crash guard: if the last start / server join never finished (the tab was killed, e.g. out of memory
  // on an iPad), start this time with the lightest graphics
  const GUARD = 'neoncoast.crashguard';
  let crashed = false; try { crashed = !!localStorage.getItem(GUARD); localStorage.setItem(GUARD, 'loading'); } catch { /* ignore */ }
  // a tab that died while playing (iPad/iPhone out of memory) leaves its 'in game' mark behind (see Game._rejoinTarget)
  const mobileUA = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  try {
    const live = JSON.parse(localStorage.getItem('neoncoast.live') || 'null');
    if (mobileUA && live && Date.now() - (live.t || 0) < 600000 && !sessionStorage.getItem('neoncoast.rejoin')) crashed = true;
  } catch { /* ignore */ }
  if (crashed && !q.get('preset') && settings.get('preset') !== 'eco') settings.applyPreset('eco');
  // older versions also cut the resolution to 75 % after a crash and kept it forever: undo that once
  // (the 'low' preset already renders fewer pixels, and the upscaler now restores the sharpness)
  if (!settings.get('rsFix1')) { if (settings.get('renderScale') === 0.75) settings.set('renderScale', 1); settings.set('rsFix1', 1); }
  window.__crashGuard = { set: (v) => { try { localStorage.setItem(GUARD, v); } catch { /* ignore */ } }, clear: () => { try { localStorage.removeItem(GUARD); } catch { /* ignore */ } }, crashed };
  const mobile = mobileUA;
  settings.mobile = mobile;
  if (mobile) {
    // tablets/phones have far less memory per tab: no MSAA buffers, max. 1.5x pixels, shadows max. 2048 (before the engine allocates them)
    if (settings.get('msaa')) settings.set('msaa', 0);
    if (settings.get('shadowRes') > 2048) settings.set('shadowRes', 2048);
    if (settings.get('renderScale') === 'uhd' || +settings.get('renderScale') > 1) settings.set('renderScale', 1);
  }
  await Physics.init();
  const physics = new Physics();
  const engine = new Engine(document.getElementById('app'), settings);
  // first start: the energy saver (Settings defaults); higher quality only when the player picks it in the settings
  if ('ontouchstart' in window) document.body.classList.add('touch-on');
  const assets = new Assets(engine.renderer);
  if (mobile || ['low', 'eco'].includes(settings.get('preset'))) assets.texDir = 'tex1k';
  // tablets/phones and the energy saver: car glass without a second scene render (see Assets.clearGlass)
  assets.noTransmission = mobile || settings.get('preset') === 'eco';
  if (mobile) { engine.maxPixelRatio = 1.5; engine.resize(); }
  // phones (not tablets) have the least memory per tab: smaller textures, after a crash even smaller
  const phone = /iPhone|iPod/i.test(navigator.userAgent) || (/Android/i.test(navigator.userAgent) && /Mobile/i.test(navigator.userAgent));
  if (phone) assets.maxTexSize = crashed ? 256 : 512;
  else if (mobile) assets.detailMax = 512; // tablets: the base's normal/AO maps at half size (Assets.pbr lite)
  if (mobile) assets.releaseImages = true;
  if (phone) { engine.lowMemory = true; engine.resize(); }

  if (q.get('test')) return devTest(engine, assets, physics, settings);

  const game = new Game(engine, settings, physics, assets);
  window.__game = game; window.__engine = engine;
  await game.load();
  if (q.get('autostart')) { await game.authReady(); await game.startGame(false); }
  if (q.get('hour')) game.sky.setHour(+q.get('hour'));
  let last = performance.now(), frames = 0;
  const maxFrames = q.get('frames') ? +q.get('frames') : -1;
  // dynamic resolution controller, measured over ~1 s windows. Uses the MEDIAN frame time, so single hitches
  // (loading, shader compile) never lower the resolution; it always recovers when the frame rate allows it
  // (the old version could stay stuck at 50-80 % resolution for the whole session).
  let win = [], wsum = 0, warm = 0, slow = 0, floorSlow = 0, hinted = false, lpmTold = false, lowTold = false;
  const adapt = (rawDt) => {
    if (game.mode !== 'playing' || !document.hasFocus()) { win = []; wsum = 0; return; }
    if (rawDt > 0.5) return; // tab switch etc.
    warm += rawDt; if (warm < 3) return; // ignore shader warm-up after start
    // the display refresh measured in the (light) menu: ~30 Hz on an iPad/iPhone means Low Power Mode (or heat):
    // the browser then delivers only 30 frames per second, whatever the game does
    if (!lpmTold && mobile && perf.menuHz && perf.menuHz < 40) {
      lpmTold = true;
      let seen = false; try { seen = !!sessionStorage.getItem('neoncoast.lpm'); sessionStorage.setItem('neoncoast.lpm', '1'); } catch { /* ignore */ }
      if (!seen) // once per tab, not again after every reload
      game.hud?.notify?.(`<b>Dein Gerät liefert nur ${Math.round(perf.menuHz)} Bilder pro Sekunde.</b> Meist ist der <b>Stromsparmodus</b> an (Einstellungen → Batterie → Stromsparmodus aus) oder das Gerät ist sehr warm.`, 12000, true);
    }
    win.push(rawDt); wsum += rawDt;
    if (wsum < 1) return;
    const med = win.sort((a, b) => a - b)[win.length >> 1]; win = []; wsum = 0;
    const s = engine.dynScale;
    if (med > 1 / 27) {
      // still slow at the lowest resolution: suggest a lighter preset once per session (never changed silently)
      // tablets/phones: step down one quality level by itself (nobody looks for the settings there); saved for next time
      if (s <= (engine.minDyn ?? 0.6) + 0.01 && ++floorSlow >= (mobile ? 6 : 10)) {
        const next = { ultra: ['high', 'Hoch'], high: ['medium', 'Mittel'], medium: ['low', 'Niedrig'], low: ['eco', 'Stromsparen'] }[settings.get('preset')];
        if (next && mobile) {
          floorSlow = 0; settings.applyPreset(next[0]); engine.setDynamicScale(0.85);
          game.hud?.notify?.(`Grafik automatisch auf <b>${next[1]}</b> gesenkt – dein Gerät war zu langsam (${Math.round(1 / med)} FPS). Ändern: Einstellungen → Grafik.`, 8000, true);
        } else if (next && !hinted) { hinted = true; game.hud?.notify?.(`Dein Gerät schafft diese Grafikstufe nicht flüssig (${Math.round(1 / med)} FPS). Tipp: <b>Einstellungen → Grafik → ${next[1]}</b>.`, 9000, true); }
        else if (!next && mobile && !lowTold) { lowTold = true; game.hud?.notify?.('<b>Das Gerät ist sehr langsam.</b> Andere Apps und Tabs schließen, Stromsparmodus aus, iPad abkühlen lassen und nicht während des Ladens spielen hilft.', 10000, true); }
      }
      if (++slow >= 2) { slow = 0; engine.setDynamicScale(Math.max(engine.minDyn ?? 0.6, s * 0.9)); } return; // only after 2 slow seconds in a row
    }
    slow = 0; floorSlow = 0;
    if (med < 1 / 46 && s < 1) engine.setDynamicScale(Math.min(1, s * 1.06));
    else if (med < 1 / 34 && s < 0.85) engine.setDynamicScale(s * 1.05);
    else if (med > 1 / 40 && s > 0.85) engine.setDynamicScale(Math.max(0.85, s * 0.95));
  };
  // Frame pacing. The game never renders faster than needed:
  //  - in game: at most the fps limit (default 60), so 120/144 Hz screens do not render twice the frames (heat → throttling),
  //  - menu / login screen: ~30 fps (slow cinematic behind the panels),
  //  - window without focus (e.g. a second game window for multiplayer): ~10 fps, so it does not steal the GPU.
  // It renders every k-th display refresh, so frame spacing stays perfectly even (no judder on 75/144 Hz screens).
  const vsync = new Float32Array(30); let vi = 0, vMin = 16.7, lastCb = performance.now(), lastRender = 0, skip = 0;
  const targetFps = () => {
    if (q.get('frames')) return 0;
    const focused = document.hasFocus();
    if (game.mode === 'menu') return focused ? 30 : 8;
    if (!focused && !('ontouchstart' in window)) return 10;
    return +settings.get('fpsCap') || 0;
  };
  const perf = window.__perf = { upd: 0, rnd: 0, frames: 0, focused: 0, limit: 0, hz: 60 };
  const loop = () => {
    const tc = performance.now();
    vsync[vi++ % 30] = Math.min(50, Math.max(4, tc - lastCb)); lastCb = tc;
    if (vi % 30 === 0) {
      const sorted = Float32Array.from(vsync).sort();
      vMin = sorted[15]; // median refresh interval (robust to jitter)
      // in the menu only every 2nd refresh is drawn: the short intervals (25 %) are the true display rate
      if (game.mode === 'menu' && document.hasFocus()) perf.menuHz = 1000 / sorted[7];
    }
    const fps = targetFps();
    if (fps > 0) {
      const k = Math.max(1, Math.round(1000 / fps / vMin));
      // skip this refresh unless k refreshes passed or the frame is already due (a slow frame must not halve the rate)
      if (++skip < k && tc - lastRender < 1000 / fps - 2) { requestAnimationFrame(loop); return; }
      skip = 0;
    }
    lastRender = tc;
    const now = performance.now(); const raw = (now - last) / 1000; const dt = Math.min(raw, 0.1); last = now;
    if (!q.get('frames')) adapt(raw);
    // an error in one frame must never freeze the game: log it and keep the loop running
    try {
      const t0 = performance.now();
      game.update(q.get('frames') ? 1 / 30 : dt);
      const t1 = performance.now();
      // while paused the scene is frozen: draw it once and then stop rendering (saves battery and heat)
      if (game.mode === 'paused') game.pausedFrames = (game.pausedFrames || 0) + 1; else game.pausedFrames = 0;
      if (game.pausedFrames < 3) engine.render(dt);
      // statistics for the performance test in the settings (CPU time per frame, focus, display refresh)
      if (game.mode === 'playing') {
        perf.upd += (t1 - t0 - perf.upd) * 0.05; perf.rnd += (performance.now() - t1 - perf.rnd) * 0.05;
        perf.frames++; if (document.hasFocus()) perf.focused++; perf.limit = fps; perf.hz = 1000 / vMin;
        if (perf.frames > 600) { perf.frames >>= 1; perf.focused >>= 1; }
      }
    } catch (e) {
      if (!loop.errors) console.error('frame error', e);
      loop.errors = (loop.errors || 0) + 1;
      try { game.input.endFrame(); } catch { /* ignore */ }
    }
    frames++;
    if (frames === maxFrames) { window.__ready = true; return; }
    requestAnimationFrame(loop);
  };
  loop();
  setTimeout(() => window.__crashGuard.clear(), 15000);
  if (window.__crashGuard.crashed) setTimeout(() => game.hud?.notify?.('Das Spiel ist zuletzt abgestürzt – Grafik läuft auf <b>Stromsparen</b> (Einstellungen).', 8000), 3000);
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

/**
 * The browser took the graphics context away (iOS does this when the GPU memory runs short, e.g. right after a
 * previous tab crashed). Nothing can be drawn any more: save, then start again by itself (with lighter graphics,
 * see the crash guard). At most 2 automatic restarts within 3 minutes, so it can never loop.
 */
function contextReload() {
  const K = 'neoncoast.ctxreload';
  let n = 0; try { const v = JSON.parse(sessionStorage.getItem(K) || '{}'); n = Date.now() - (v.t || 0) < 180000 ? v.n || 0 : 0; } catch { /* ignore */ }
  if (n >= 2) return false;
  try { sessionStorage.setItem(K, JSON.stringify({ n: n + 1, t: Date.now() })); } catch { /* ignore */ }
  try { window.__game?._saveOnExit?.(); } catch { /* ignore */ }
  // after the restart the player goes straight back to the server (Game._rejoinTarget)
  try { if (window.__game && ['playing', 'paused'].includes(window.__game.mode)) { window.__game._liveT = 0; window.__game._liveMark(); sessionStorage.setItem('neoncoast.rejoin', '1'); } } catch { /* ignore */ }
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;background:rgba(10,6,20,.92);color:#fff;font:600 17px Inter,system-ui,sans-serif';
  d.textContent = 'Der Browser hat den Grafikspeicher zurückgesetzt – das Spiel startet gleich neu und bringt dich zurück auf deinen Server …';
  document.body.appendChild(d);
  setTimeout(() => location.reload(), 1500);
  return true;
}
const contextLost = (e) => {
  if (/shaderSource|createShader|createProgram|context/i.test(String(e && (e.stack || e.message) || e))) return true;
  try { const c = document.getElementById('game-canvas'); const gl = c && (c.getContext('webgl2') || c.getContext('webgl')); return !!gl?.isContextLost?.(); } catch { return false; }
};
window.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); contextReload(); }, true);
// should the context come back without a restart (the restart limit was reached): render the sky light again
// (released textures restore themselves, see Assets._release)
window.addEventListener('webglcontextrestored', () => { const s = window.__game?.sky; if (s) { s._envTimer = 0; s._lastEnvKey = ''; } }, true);

// The page cannot be zoomed: two-finger pinch (iPad/iPhone Safari and Chrome ignore user-scalable=no), trackpad
// pinch (Safari: gesture events, Chrome: ctrl + wheel), ctrl/cmd + wheel and ctrl/cmd + plus/minus/0.
// Double-tap zoom is switched off in CSS (touch-action), the game's own touch controls are unaffected.
{
  const stop = (e) => { if (e.cancelable) e.preventDefault(); };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) stop(e); }, { passive: false });
  // iOS double-tap zoom (rapid taps on GAS/BREMSE zoomed into the corner): swallow the second tap's default,
  // a tapped menu button still gets its click
  const editable = (t) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable]');
  let lastEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = e.timeStamp;
    if (now - lastEnd < 400 && e.touches.length === 0 && !editable(e.target)) {
      stop(e);
      const b = e.target instanceof Element && e.target.closest('button, a, label, [data-a], [data-p], [data-t]');
      if (b) b.click();
    }
    lastEnd = now;
  }, { passive: false });
  // game controls and 3D view: no browser gesture at all (zoom, magnifier, selection) – pointer events still arrive
  document.addEventListener('touchstart', (e) => {
    const t = e.target;
    if (t instanceof Element && (t.closest('#touch') || t.tagName === 'CANVAS')) stop(e);
    else if (e.touches.length > 1) stop(e);
  }, { passive: false });
  // if the browser zoomed anyway: snap back to 1 by re-applying the viewport tag
  const vv = window.visualViewport, meta = document.querySelector('meta[name=viewport]');
  if (vv && meta) {
    const base = meta.getAttribute('content');
    vv.addEventListener('resize', () => {
      if (vv.scale > 1.01) { meta.setAttribute('content', base + ', minimum-scale=1'); requestAnimationFrame(() => meta.setAttribute('content', base)); }
    });
  }
  window.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) stop(e); }, { passive: false });
  window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0', 'Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0'].some((k) => e.key === k || e.code === k)) stop(e); }, { capture: true });
}

boot().catch((e) => { console.error(e); if (contextLost(e) && contextReload()) return; window.__error = String(e && e.stack || e); const d = document.createElement('pre'); d.style.cssText = 'position:fixed;left:10px;top:10px;color:#f66;z-index:99;white-space:pre-wrap;font:12px monospace'; d.textContent = 'Fehler beim Start:\n' + (e && e.stack || e); document.body.appendChild(d); });
