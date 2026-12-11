import { Minimap } from './Minimap.js';
import { formatMoney, formatTime } from '../core/utils.js';
import { PRESETS } from '../core/Settings.js';
import { CHARACTER_DEFS } from '../entities/Characters.js';
import { esc, SERVERS as SERVER_LIST } from '../net/Multiplayer.js';
import { GARAGE_CARS } from '../game/Game.js';
import { VEHICLE_SPECS } from '../entities/VehiclePhysics.js';

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const LOGO = `<div class="logo"><div class="l1">NEON COAST</div><div class="l2">Port Solana</div><div class="sub">Open World · Physics · Day &amp; Night</div></div>`;

const TIPS = [
  'Halte <kbd>Leertaste</kbd> für die Handbremse und lass das Heck in Kurven kommen.',
  'Rote Ampeln sind nicht nur Deko: Die KI hält an, Fußgänger nutzen die Zebrastreifen.',
  'Drücke <kbd>N</kbd> im Auto, um den Radiosender zu wechseln.',
  'Fahre durch die Garage von <em>Pastel Paint &amp; Go</em>, um deinen Fahndungslevel loszuwerden.',
  'Mit <kbd>V</kbd> wechselst du zu Fuß in die Ego-Perspektive, im Auto die Kamera. <kbd>X</kbd> schaut zurück.',
  'Zum Sonnenuntergang über Ocean Drive wird Port Solana richtig schön.',
  'Deine Bestzeiten landen in der Online-Bestenliste, sobald die Datenbank verbunden ist.',
];

export class LoadingScreen {
  constructor() {
    this.el = h(`<div id="loading"><div class="sun"></div>${LOGO}<div><div class="status">Lade Welt …</div><div class="bar"><i></i></div><div class="tip"></div></div></div>`);
    document.body.appendChild(this.el);
    this.el.querySelector('.tip').innerHTML = TIPS[Math.floor(Math.random() * TIPS.length)];
  }
  set(p, text) { this.el.querySelector('.bar i').style.width = Math.round(p * 100) + '%'; if (text) this.el.querySelector('.status').textContent = text; }
  hide() { this.el.style.opacity = 0; setTimeout(() => this.el.remove(), 900); }
}

/** Login / registration screen shown before the main menu. Resolves with the user (or null = offline). */
export class AuthScreen {
  constructor(api, { offline = false, notice = '' } = {}) {
    this.api = api;
    this.el = h(`<div id="auth" class="interactive"><div class="left">${LOGO}</div>
      <div class="panel auth-panel">
        <div class="tabs"><button class="tab sel" data-t="login">Anmelden</button><button class="tab" data-t="register">Registrieren</button></div>
        <form autocomplete="on">
          <label>Benutzername<input name="username" autocomplete="username" maxlength="20" required pattern="[A-Za-z0-9_]{3,20}" placeholder="z. B. sunset_rider"></label>
          <label>Passwort<input name="password" type="password" autocomplete="current-password" minlength="6" maxlength="128" required placeholder="mindestens 6 Zeichen"></label>
          <label class="reg hidden">Passwort wiederholen<input name="password2" type="password" autocomplete="new-password" maxlength="128"></label>
          <div class="err"></div>
          <div class="btn-row"><button class="btn" type="submit">Anmelden</button></div>
          <p class="hint-small reg hidden">Benutzername: 3–20 Zeichen (Buchstaben, Zahlen, _). Dein Name erscheint im Multiplayer und in der Bestenliste. Passwörter werden nur verschlüsselt (gehasht) gespeichert.</p>
        </form>
        <div class="offline ${offline ? '' : 'hidden'}"><p>Der Server ist gerade nicht erreichbar. Anmelden und Multiplayer sind deshalb nicht möglich.</p><button class="btn ghost" data-offline>Offline spielen</button></div>
      </div></div>`);
    document.getElementById('ui-root').appendChild(this.el);
    this.mode = 'login';
    const form = this.el.querySelector('form');
    if (offline) form.classList.add('hidden');
    this.el.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.t)));
    this.done = new Promise((resolve) => {
      this.el.querySelector('[data-offline]').addEventListener('click', () => { this.close(); resolve(null); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(form), u = String(f.get('username') || '').trim(), pw = String(f.get('password') || '');
        const err = this.el.querySelector('.err'); err.textContent = '';
        if (this.mode === 'register' && pw !== String(f.get('password2') || '')) { err.textContent = 'Die Passwörter stimmen nicht überein.'; return; }
        const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Bitte warten …';
        try {
          const user = this.mode === 'login' ? await api.login(u, pw) : await api.register(u, pw, localStorage.getItem('neoncoast.settings.v1') ? JSON.parse(localStorage.getItem('neoncoast.settings.v1')).character : undefined);
          this.close(); resolve(user);
        } catch (ex) {
          err.textContent = ex.offline ? 'Server nicht erreichbar – bitte später erneut versuchen.' : ex.message;
          btn.disabled = false; btn.textContent = this.mode === 'login' ? 'Anmelden' : 'Konto erstellen';
        }
      });
    });
    if (notice) this.el.querySelector('.err').textContent = notice; // e.g. a ban (reason, until when)
    setTimeout(() => this.el.querySelector('input[name=username]')?.focus(), 50);
  }
  setMode(m) {
    this.mode = m;
    this.el.querySelectorAll('.tab').forEach((b) => b.classList.toggle('sel', b.dataset.t === m));
    this.el.querySelectorAll('.reg').forEach((x) => x.classList.toggle('hidden', m !== 'register'));
    const pw = this.el.querySelector('input[name=password]'); pw.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    this.el.querySelector('input[name=password2]').required = m === 'register';
    this.el.querySelector('[type=submit]').textContent = m === 'login' ? 'Anmelden' : 'Konto erstellen';
    this.el.querySelector('.err').textContent = '';
  }
  close() { this.el.remove(); }
}

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = h(`<div id="hud" class="hidden">
      <div class="notify"></div>
      <div class="tr"><div class="money">$0</div><div class="boosts"></div><div class="clock">09:00</div><div class="stars"></div><div class="health"><i class="armor"><b style="width:0%"></b></i><i class="hp"><b style="width:100%"></b></i></div></div>
      <div id="minimap"></div>
      <div class="district"></div>
      <div id="speedo" class="hidden"><div class="v">0</div><div class="u">KM/H</div><div class="g">N</div><div class="rpm"><b></b></div><div class="dmg"></div></div>
      <div class="hint hidden"></div>
      <div class="objective"></div>
      <div class="timer hidden"></div>
      <div class="big"></div>
      <div class="radio"></div>
      <div class="fps hidden"></div>
      <div class="online hidden"><span class="dot on"></span><span class="srv"></span> · <span class="n">0</span> online</div>
      <div class="crosshair hidden"><i></i><b></b></div>
      <div class="scope hidden"><i></i></div>
      <div class="weapon"><span class="wn">Faust</span><span class="ammo"></span></div>
      <div class="chat"><div class="log"></div><input class="chat-in interactive hidden" maxlength="140" placeholder="Nachricht … (Enter senden, Esc abbrechen)"></div>
    </div>`);
    document.getElementById('ui-root').appendChild(this.el);
    this.$ = (s) => this.el.querySelector(s);
    this.minimap = new Minimap(this.$('#minimap'), game.city.layout, game.city.buildingData.footprints);
    this._districtT = 0; this._lastDistrict = ''; this._radioT = 0; this._fpsAcc = 0; this._fpsN = 0;
    this.bigMap = h('<div id="bigmap" class="hidden"><canvas></canvas><div class="legend"><b>Karte</b><br><span style="color:#ffb347">●</span> Missionen &nbsp;<span style="color:#3de0ff">●</span> Rennen<br><span style="color:#7cff9b">●</span> Geld &nbsp;<span style="color:#ff3d8b">●</span> Sammelobjekte<br><span style="color:#e33">●</span> Polizei &nbsp;<span style="color:#c7a2ff">■</span> Lackiererei<br><span style="color:#ffd23d">■</span> Geschäfte &nbsp;<span style="color:#7cff9b">■</span> Dein Besitz<br><small>M / Tab schließen</small></div></div>');
    document.getElementById('ui-root').appendChild(this.bigMap);
  }
  show(v) { this.el.classList.toggle('hidden', !v); }

  /** Short flash of the crosshair when a shot or punch hit someone. */
  hitMarker() {
    const ch = this.$('.crosshair'); ch.classList.remove('hit'); void ch.offsetWidth; ch.classList.add('hit');
    this.game.audio.play('hitmark');
  }

  /** Kill feed line ("A hat B erledigt"). */
  killFeed(killer, victim) {
    this.chatMessage('', killer ? `${killer} hat ${victim} erledigt` : `${victim} ist gestorben`, false, true);
  }

  /** Chat line from the multiplayer room (text is escaped). */
  chatMessage(name, text, mine, system = false) {
    const log = this.$('.chat .log');
    const d = document.createElement('div');
    d.innerHTML = system ? `<i style="color:#ff8a8a">☠ ${esc(text)}</i>` : `<b style="color:${mine ? 'var(--orange)' : 'var(--cyan)'}">${esc(name)}:</b> ${esc(text)}`;
    log.appendChild(d);
    while (log.children.length > 7) log.firstChild.remove();
    setTimeout(() => d.classList.add('old'), 15000);
  }

  /** Opens the chat input; resolves when sent or cancelled. */
  openChat(onSend) {
    const inp = this.$('.chat-in');
    if (!inp.classList.contains('hidden')) return;
    const g = this.game;
    g.input.enabled = false; g.input.keys.clear();
    g._ignoreUnlock = true; g.input.unlock();
    inp.classList.remove('hidden'); inp.value = ''; this.$('.chat').classList.add('open');
    setTimeout(() => inp.focus(), 0);
    const close = () => {
      inp.classList.add('hidden'); this.$('.chat').classList.remove('open'); inp.onkeydown = null; inp.blur();
      g.input.enabled = true; g.input.keys.clear();
      setTimeout(() => { g._ignoreUnlock = false; }, 300);
      if (g.mode === 'playing') g.input.lock();
    };
    inp.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const t = inp.value.trim(); if (t) onSend(t); close(); }
      if (e.key === 'Escape') close();
    };
  }
  get chatOpen() { return !this.$('.chat-in').classList.contains('hidden'); }

  notify(html, ms = 4500, important = false) {
    if (!html || !String(html).replace(/<[^>]*>/g, '').trim()) return; // never an empty dark box
    const d = document.createElement('div'); d.innerHTML = html; this.$('.notify').appendChild(d);
    setTimeout(() => d.remove(), important ? ms : Math.min(ms, 3000)); // important = performance warnings, stay readable
    while (this.$('.notify').children.length > 4) this.$('.notify').firstChild.remove();
  }
  hint(text) {
    const e = this.$('.hint');
    // touch screens: name the on-screen button instead of the keyboard key
    if (text && document.body.classList.contains('touch-on')) text = text.replace(/<kbd>F<\/kbd>/g, '<kbd>EIN/AUS</kbd>');
    if (text && String(text).replace(/<[^>]*>/g, '').trim()) { e.innerHTML = text; e.classList.remove('hidden'); } else e.classList.add('hidden'); }
  objective(html) { this.$('.objective').innerHTML = html || ''; }
  timer(text, label) { const e = this.$('.timer'); if (text == null) e.classList.add('hidden'); else { e.classList.remove('hidden'); e.innerHTML = `${label ? `<small>${label}</small>` : ''}${text}`; } }
  big(text, cls = 'passed', sub = '', ms = 3000) {
    ms = Math.min(ms, 3000); // on-screen texts disappear after 3 s at the latest
    const e = this.$('.big'); e.className = 'big ' + cls; e.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
    requestAnimationFrame(() => e.classList.add('show'));
    clearTimeout(this._bigT); this._bigT = setTimeout(() => e.classList.remove('show'), ms);
  }
  /** Active admin multipliers under the money (×5 GELD · ×2 TEMPO …). */
  setBoosts(b) {
    const t = [];
    if (b.money > 1) t.push('×' + b.money + ' GELD'); if (b.speed > 1) t.push('×' + b.speed + ' TEMPO'); if (b.car > 1) t.push('×' + b.car + ' AUTO');
    if (b.jump > 1) t.push('×' + b.jump + ' SPRUNG'); if (b.grav < 1) t.push('MOND'); if (b.god) t.push('GOTT'); if (b.ammo) t.push('∞ MUNITION');
    this.$('.boosts').textContent = t.join(' · ');
  }
  radio(name) { const e = this.$('.radio'); e.textContent = name; e.classList.add('show'); clearTimeout(this._rT); this._rT = setTimeout(() => e.classList.remove('show'), 2600); }
  flashDamage() { const f = this.game.engine.finish.uniforms; f.flash.value = 0.55; f.flashColor.value.setRGB(0.8, 0, 0); }

  toggleMap(force) {
    const open = force ?? this.bigMap.classList.contains('hidden');
    this.bigMap.classList.toggle('hidden', !open);
    if (open) { const c = this.bigMap.querySelector('canvas'); c.width = c.clientWidth * devicePixelRatio; c.height = c.clientHeight * devicePixelRatio; this._drawBig(); }
    return open;
  }
  _drawBig() { const p = this.game.player; this.minimap.drawFull(this.bigMap.querySelector('canvas'), p.position.x, p.position.z, p.inVehicle ? Math.atan2(p.vehicle.forward().x, p.vehicle.forward().z) : p.heading); }

  update(dt) {
    // DOM updates are throttled (~12 Hz) – text changes do not need 60 Hz and layout work is costly on phones
    this._acc = (this._acc || 0) + dt; this._mapAcc = (this._mapAcc || 0) + dt;
    const f = this.game.engine.finish.uniforms; f.flash.value = Math.max(0, f.flash.value - dt * 1.2);
    if (this._mapAcc >= 1 / 30) { this._mapAcc = 0; this._drawMinimap(); }
    if (this._acc < 0.08) return;
    const step = this._acc; this._acc = 0;
    this._update(step);
  }

  _drawMinimap() {
    const g = this.game, p = g.player;
    const heading = p.vehicle ? Math.atan2(p.vehicle.forward().x, p.vehicle.forward().z) : p.heading;
    this._blipT = (this._blipT || 0) + 1;
    if (this._blipT % 3 === 0 || !this._blips) this._blips = g.blips();
    this.minimap.setBlips(this._blips);
    this.minimap.draw(p.position.x, p.position.z, heading, g.cameraRig.yaw, p.vehicle ? 1 + Math.min(1.2, p.vehicle.speed / 30) : 0.8, g.missions?.gpsPath);
    if (!this.bigMap.classList.contains('hidden')) this._drawBig();
  }

  /** Writes to the DOM only when a value really changed (every write costs style/layout/paint work). */
  _txt(sel, v) { const c = this._cache || (this._cache = {}); if (c[sel] === v) return; c[sel] = v; (this._els[sel] || (this._els[sel] = this.$(sel))).textContent = v; }
  _w(sel, pct) { const c = this._cache || (this._cache = {}), k = sel + '|w', v = Math.round(pct); if (c[k] === v) return; c[k] = v; (this._els[sel] || (this._els[sel] = this.$(sel))).style.width = v + '%'; }
  _hide(sel, hidden) { const c = this._cache || (this._cache = {}), k = sel + '|h'; if (c[k] === hidden) return; c[k] = hidden; (this._els[sel] || (this._els[sel] = this.$(sel))).classList.toggle('hidden', hidden); }

  _update(dt) {
    const g = this.game, p = g.player, st = g.state;
    this._els = this._els || {};
    this._txt('.money', formatMoney(st.money));
    const mp = g.mp, on = !!mp && mp.status === 'online';
    this._hide('.online', !on);
    if (on) { this._txt('.online .n', String(mp.count)); this._txt('.online .srv', mp.serverName || ''); }
    // weapon / crosshair
    const cb = g.combat, onFoot = !p.vehicle && !p.dead;
    if (cb) {
      const gun = !!cb.def, nade = cb.weapon === 2;
      this._hide('.weapon', !onFoot);
      this._txt('.weapon .wn', cb.weaponLabel);
      this._txt('.weapon .ammo', cb.infinite && (gun || nade) ? '∞' : gun ? (cb.reloadT > 0 ? 'lädt …' : cb.def.spin && cb.spinK > 0 && cb.spinK < 1 ? 'läuft an …' : `${cb.ammo} / ${cb.magazine}`) : nade ? `× ${cb.grenades}` : cb.grenades > 0 ? `💣 ${cb.grenades}` : '');
      const scoped = onFoot && (g.cameraRig.scopeK || 0) > 0.6;
      const fp = onFoot && g.cameraRig.fpActive;
      this._hide('.crosshair', !(onFoot && (gun || fp)) || scoped);
      this._hide('.scope', !scoped);
      const ch = this._els['.crosshair'] || (this._els['.crosshair'] = this.$('.crosshair'));
      if (onFoot && (gun || fp)) { ch.classList.toggle('aim', !!cb.aiming); ch.classList.toggle('dot', fp && !gun); }
    }
    const hr = g.sky.hour; const hh = Math.floor(hr), mm = Math.floor((hr - hh) * 60);
    this._txt('.clock', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    const w = g.police.wanted;
    if (this._wl !== w) { this._wl = w; this.$('.stars').innerHTML = [1, 2, 3, 4, 5].map((i) => `<span class="${i <= w ? 'on' : ''}">★</span>`).join(''); }
    this._w('.hp b', Math.max(0, p.health));
    this._w('.armor b', Math.max(0, p.armor));
    this._hide('.health i.armor', !(p.armor > 0.5)); // no empty dark bar without a vest
    // speedo
    if (p.vehicle) {
      const v = p.vehicle; this._hide('#speedo', false);
      this._txt('#speedo .v', String(Math.round(Math.abs(v.forwardSpeed) * 3.6)));
      this._txt('#speedo .g', v.phys.reverse ? 'R' : v.spec.electric ? 'D' : String(v.phys.gear));
      this._w('#speedo .rpm b', Math.min(100, (v.phys.rpm / v.spec.redline) * 100));
      this._txt('#speedo .dmg', v.spec.name.toUpperCase() + ' · ' + Math.round(v.phys.health / 10) + '%');
    } else this._hide('#speedo', true);
    // district name
    const d = g.city.layout.districtAt(p.position.x, p.position.z);
    if (d !== this._lastDistrict) { this._lastDistrict = d; const e = this.$('.district'); e.textContent = d; e.classList.add('show'); clearTimeout(this._dT); this._dT = setTimeout(() => e.classList.remove('show'), 3000); }
    // minimap
    // fps
    if (g.settings.get('showFps')) {
      this._fpsAcc += dt; this._fpsN++;
      if (this._fpsAcc > 0.5) {
        const i = g.engine.renderer.info, e = g.engine, rt = e.composer.renderTarget1;
        const gpu = (e.gpuName || '').replace(/^ANGLE \(|\)$/g, '').replace(/Apple, ANGLE Metal Renderer: /, '').replace(/, Unspecified Version/, '').slice(0, 40);
        this.$('.fps').textContent = `${Math.round(this._fpsN / this._fpsAcc)} FPS\n${i.render.calls} draws\n${(i.render.triangles / 1e6).toFixed(1)}M tris\nPeds ${g.peds.count} · Cars ${g.traffic.cars.length}\n${rt.width}×${rt.height} (${Math.round(e.dynScale * 100)} %)\n${gpu}`;
        this._fpsAcc = 0; this._fpsN = 0;
      }
      this._hide('.fps', false);
    } else this._hide('.fps', true);
  }
}

/** Graphics chip as the browser reports it, plus whether the GPU is really used (diagnosis for slow frame rates). */
function gpuInfo(e) {
  const name = (e.gpuName || '?').replace(/^ANGLE \(|\)$/g, '').replace(/Apple, ANGLE Metal Renderer: /, '').replace(/, Unspecified Version/, '').slice(0, 48);
  const rt = e.composer.renderTarget1;
  return e.softwareGpu
    ? `<b style="color:#ff6b6b">${name} – KEINE Grafikkarte!</b><br><small>Chrome: chrome://settings/system → „Grafikbeschleunigung verwenden, wenn verfügbar“ an, Chrome neu starten</small>`
    : `${name} <span style="color:#7dff9a">✓</span><br><small>Bild: ${rt.width}×${rt.height}</small>`;
}

/**
 * Performance test: renders the current view under several settings and waits for the GPU after each frame
 * (readPixels), so the times are real GPU+CPU frame times. Nothing is saved; every setting is restored.
 */
async function perfTest(g) {
  const e = g.engine, s = g.settings, gl = e.renderer.getContext(), px = new Uint8Array(4), P = window.__perf || {};
  const tick = () => new Promise((r) => setTimeout(r, 40));
  const frame = () => { e.render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  const measure = async (n = 8) => {
    frame(); frame(); await tick();
    const t = [];
    for (let i = 0; i < n; i++) { const t0 = performance.now(); frame(); t.push(performance.now() - t0); }
    await tick();
    return t.sort((a, b) => a - b)[n >> 1];
  };
  const base = { ...s.data }, dyn = e.dynScale;
  const withCfg = async (patch, dynScale = dyn) => {
    Object.assign(s.data, patch); e.dynScale = dynScale; e.applySettings(); e.resize();
    const ms = await measure();
    Object.assign(s.data, base); e.dynScale = dyn; e.applySettings(); e.resize();
    return ms;
  };
  const rt = () => `${e.composer.renderTarget1.width}×${e.composer.renderTarget1.height}`;
  // true display refresh: rAF intervals while nothing heavy is drawn (the paused game renders nothing)
  const hz = await new Promise((r) => { const t = []; let last = 0; const f = (ts) => { if (last) t.push(ts - last); last = ts; if (t.length < 40) requestAnimationFrame(f); else r(1000 / t.sort((a, b) => a - b)[20]); }; requestAnimationFrame(f); });
  const res = rt();
  const full = await withCfg({});
  const half = await withCfg({}, Math.max(0.1, dyn * 0.5));
  const noAO = await withCfg({ ao: false });
  const noSh = await withCfg({ shadows: 0 });
  const noMS = await withCfg({ msaa: 0 });
  const high = await withCfg({ ...{ shadowRes: 2048, viewDistance: 2200 } });
  frame();
  const focus = P.frames ? Math.round((P.focused / P.frames) * 100) : 100;
  const f = (ms) => `${ms.toFixed(1)} ms (${Math.min(999, Math.round(1000 / ms))} FPS)`;
  const notes = [];
  if (focus < 90) notes.push('Das Spielfenster hatte oft keinen Fokus → das Spiel drosselt dann absichtlich auf 10 FPS.');
  if (hz < 50) notes.push(`Bildschirm/Browser liefert nur ${Math.round(hz)} Hz.`);
  if (P.upd > 25) notes.push('Spiel-Logik (CPU) ist sehr langsam.');
  if (full > 25 && half < full * 0.6) notes.push('Engpass: Auflösung (Pixel). Weniger Auflösung hilft stark.');
  else if (full > 25) notes.push('Engpass liegt nicht an der Auflösung.');
  if (full > 25 && noSh < full * 0.75) notes.push('Schatten kosten viel.');
  if (full > 25 && noAO < full * 0.8) notes.push('Ambient Occlusion kostet viel.');
  if (full > 25 && noMS < full * 0.8) notes.push('Kantenglättung (MSAA) kostet viel.');
  if (!notes.length) notes.push('Grafik ist schnell genug – der Engpass liegt woanders.');
  const gpu = (e.gpuName || '?').replace(/^ANGLE \(|\)$/g, '').slice(0, 70);
  return [
    `NEON COAST Leistungstest`,
    `GPU: ${gpu}${e.softwareGpu ? ' (SOFTWARE!)' : ''}`,
    `Stufe: ${s.get('preset')} · Auflösung-Einst.: ${s.get('renderScale')} · Bild: ${res} · dyn ${Math.round(dyn * 100)} %`,
    `Fenster: ${innerWidth}×${innerHeight} · dpr ${devicePixelRatio} · ${Math.round(hz)} Hz · Limit ${P.limit ?? '?'} · Fokus ${focus} %`,
    `CPU Logik ${(P.upd || 0).toFixed(1)} ms · Zeichnen ${(P.rnd || 0).toFixed(1)} ms`,
    `Bild komplett: ${f(full)}`,
    `halbe Auflösung: ${f(half)}`,
    `ohne AO: ${f(noAO)} · ohne Schatten: ${f(noSh)}`,
    `ohne MSAA: ${f(noMS)} · Schatten 2048/Sicht 2200: ${f(high)}`,
    `→ ${notes.join(' ')}`,
  ].join('\n');
}

/** Start menu, pause menu and settings panels. */
export class Menu {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('ui-root');
    this.el = h(`<div id="menu" class="interactive hidden"><div class="left">${LOGO}
      <nav>
        <button class="menu-btn" data-a="servers">Online spielen<small>Server Neon 1 · Neon 2 · Neon 3</small></button>
        <button class="menu-btn" data-a="continue">Weiterspielen (Solo)<small>Letzten Spielstand laden</small></button>
        <button class="menu-btn" data-a="new">Neues Spiel (Solo)<small>Starte in Port Solana</small></button>
        <button class="menu-btn" data-a="character">Charakter<small>Wähle deine Spielfigur</small></button>
        <button class="menu-btn" data-a="settings">Einstellungen<small>Grafik bis 4K, Audio, Steuerung</small></button>
        <button class="menu-btn" data-a="leaderboard">Bestenliste<small>Online-Rennzeiten</small></button>
        <button class="menu-btn" data-a="controls">Steuerung</button>
        <button class="menu-btn" data-a="credits">Credits</button>
        <button class="menu-btn" data-a="logout">Abmelden<small>Mit einem anderen Konto anmelden</small></button>
      </nav>
      <div class="footer"><span><span class="dot"></span><span class="net">Offline-Modus</span></span><span class="acct"></span><span class="ver">v0.2</span></div>
    </div></div>`);
    this.root.appendChild(this.el);
    this.panel = null;
    this.el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => { game.audio.start(); game.audio.play('ui'); this.action(b.dataset.a); }));
    this.pauseEl = h(`<div id="pause" class="interactive hidden"><div><div class="logo" style="margin-bottom:30px"><div class="l1" style="font-size:72px">PAUSE</div></div><nav style="display:flex;flex-direction:column;gap:6px">
      <button class="menu-btn" data-p="resume">Fortsetzen</button>
      <button class="menu-btn" data-p="spawn">Zum Spawnpunkt</button>
      <button class="menu-btn" data-p="map">Karte</button>
      <button class="menu-btn" data-p="property">Mein Besitz</button>
      <button class="menu-btn" data-p="save">Spiel speichern</button>
      <button class="menu-btn" data-p="settings">Einstellungen</button>
      <button class="menu-btn" data-p="controls">Steuerung</button>
      <button class="menu-btn" data-p="quit">Server verlassen / Hauptmenü</button>
      <button class="menu-btn" data-p="logout">Abmelden</button></nav></div></div>`);
    this.root.appendChild(this.pauseEl);
    this.pauseEl.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { game.audio.play('ui'); this.pauseAction(b.dataset.p); }));
  }

  showMain(hasSave) {
    this.el.classList.remove('hidden');
    this.el.querySelector('[data-a=continue]').toggleAttribute('disabled', !hasSave);
    this.el.querySelector('[data-a=servers]').classList.toggle('hidden', !(this.game.api.online && this.game.api.loggedIn));
    this.el.querySelector('[data-a=logout]').classList.toggle('hidden', !this.game.api.loggedIn);
    const online = this.game.api.online;
    this.el.querySelector('.dot').classList.toggle('on', online);
    this.el.querySelector('.net').textContent = online ? 'Online · Cloudflare D1 verbunden' : 'Offline-Modus (lokale Spielstände)';
    const acct = this.el.querySelector('.acct');
    const u = this.game.api.user;
    acct.innerHTML = u ? `Angemeldet als <b>${esc(u.username)}</b> · <a href="#" class="logout interactive" style="color:var(--cyan)">Abmelden</a>` : '';
    acct.querySelector('.logout')?.addEventListener('click', async (e) => { e.preventDefault(); await this.game.api.logout(); location.reload(); });
    this.game.api.onlinePlayers().then((r) => { if (r && r.multiplayer) this.el.querySelector('.net').textContent = `Online · ${r.online} Spieler in Port Solana`; });
  }
  hideMain() { this.el.classList.add('hidden'); this.closePanel(); }
  showPause(v) { this.pauseEl.classList.toggle('hidden', !v); if (!v) this.closePanel(); }

  action(a) {
    const g = this.game;
    if (a === 'new') return g.startSingle(false);
    if (a === 'continue') return g.startSingle(true);
    if (a === 'servers') return this.openServers();
    if (a === 'logout') return this.logout();
    if (a === 'settings') return this.openSettings();
    if (a === 'character') return this.openCharacter();
    if (a === 'leaderboard') return this.openLeaderboard();
    if (a === 'controls') return this.openControls();
    if (a === 'credits') return this.openCredits();
  }
  pauseAction(a) {
    const g = this.game;
    if (a === 'resume') return g.resume();
    if (a === 'spawn') return g.respawnAtSpawn();
    if (a === 'map') { this.showPause(false); g.hud.toggleMap(true); g.mapOpen = true; return; }
    if (a === 'save') return g.save(true);
    if (a === 'property') return this._panel(g.shops.overviewHTML()).classList.add('shop-panel');
    if (a === 'settings') return this.openSettings();
    if (a === 'controls') return this.openControls();
    if (a === 'quit') return g.quitToMenu();
    if (a === 'logout') return this.logout();
  }

  /** Server list: Neon 1 / 2 / 3 with players online and the own save game on each server. */
  async openServers() {
    const g = this.game;
    const card = (sv) => `<button class="server-card" data-s="${sv.id}"><b>${sv.name}</b><span class="on">… online</span><span class="me">…</span><em>Beitreten</em></button>`;
    const p = this._panel(`<h2>Server wählen</h2><p style="font-size:13px;color:var(--muted)">Jeder Server hat seine eigene Welt und deinen eigenen Spielstand (Geld, Position, Auto). Spieler auf demselben Server sehen sich gegenseitig.</p>
      <div class="servers">${SERVER_LIST.map(card).join('')}</div>`);
    p.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => {
      if (b.disabled) return;
      p.querySelectorAll('[data-s]').forEach((x) => { x.disabled = true; });
      b.querySelector('em').textContent = 'Verbinde …';
      g.audio.play('ui'); g.joinServer(b.dataset.s);
    }));
    const [online, saves] = await Promise.all([g.api.onlinePlayers(), g.api.serverSaves()]);
    if (this.panel !== p) return;
    for (const sv of SERVER_LIST) {
      const el = p.querySelector(`[data-s=${sv.id}]`);
      const o = online?.servers?.find((x) => x.id === sv.id);
      el.querySelector('.on').textContent = `${o ? o.online : 0} / 64 online`;
      const me = saves.find((x) => x.server === sv.id);
      el.querySelector('.me').textContent = me ? `Dein Stand: $${Number(me.money).toLocaleString('de-DE')}` : 'Neu: Start mit $1.500';
    }
  }

  /**
   * Admin panel (only for admin accounts – the server checks the right again for every command).
   * Tabs: players (teleport, money, actions, multipliers, kick/ban), server (announcement, multipliers for everybody,
   * events, time/weather/police), bans (list, unban, ban by name) and "me" (fly, invincible, money …).
   */
  openAdmin(tab = this._admTab || 'players') {
    const g = this.game, p = g.player, mp = g.mp;
    this._admTab = tab;
    const online = !!g.server && mp.status === 'online';
    const remotes = [...(mp?.remotes?.values() || [])].sort((a, b) => a.name.localeCompare(b.name));
    if (this._admWho !== '*' && !remotes.some((r) => r.id === this._admWho)) this._admWho = remotes[0]?.id || '*';
    const who = this._admWho;
    const b = (attrs, label, on = true) => `<button class="btn ${on ? '' : 'ghost'}" ${attrs}>${label}</button>`;
    const grid = (...x) => `<div class="adm-grid">${x.join('')}</div>`;
    const H = (t) => `<h3 class="adm-h">${t}</h3>`;
    const opts = (sel) => `<option value="*" ${sel === '*' ? 'selected' : ''}>★ ALLE Spieler</option>` + remotes.map((r) => `<option value="${esc(r.id)}" ${sel === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    const NB = { money: 1, speed: 1, car: 1, jump: 1, grav: 1, god: false, ammo: false };
    const boostUI = (target, cur) => {
      cur = { ...NB, ...(cur || {}) };
      const row = (k, label, vals, fmt = (v) => '×' + String(v).replace('.', ',')) => `<div class="adm-grid"><span style="min-width:92px;align-self:center;font-size:13px">${label}</span>${vals.map((v) => b(`data-bk="${k}" data-bv="${v}" data-bt="${esc(target)}"`, fmt(v), cur[k] === v)).join('')}</div>`;
      return row('money', 'Geld', [1, 2, 5, 10]) + row('speed', 'Lauftempo', [1, 2, 3, 5]) + row('car', 'Auto-Tempo', [1, 1.5, 2, 3])
        + row('jump', 'Sprung', [1, 2, 4, 6]) + row('grav', 'Schwerkraft', [1, 0.3], (v) => (v === 1 ? 'Normal' : 'Mond'))
        + `<div class="adm-grid"><span style="min-width:92px;align-self:center;font-size:13px">Unverwundbar</span>${b(`data-bk="god" data-bv="0" data-bt="${esc(target)}"`, 'Aus', !cur.god)}${b(`data-bk="god" data-bv="1" data-bt="${esc(target)}"`, 'An', cur.god)}</div>`
        + `<div class="adm-grid"><span style="min-width:92px;align-self:center;font-size:13px">Unendlich Munition</span>${b(`data-bk="ammo" data-bv="0" data-bt="${esc(target)}"`, 'Aus', !cur.ammo)}${b(`data-bk="ammo" data-bv="1" data-bt="${esc(target)}"`, 'An', cur.ammo)}${b(`data-breset="${esc(target)}"`, 'Alles normal', false)}</div>`;
    };
    // weapons to hand out: one button per gun, grenades and everything at once (target = player id, '*' or 'me')
    const gunsUI = (target) => grid(...[[1, 'Pistole'], [7, 'Schrotflinte'], [3, 'Sturmgewehr'], [4, 'Scharfschütze'], [5, 'Raketenwerfer'], [6, 'Minigun'], [2, '+20 Granaten']]
      .map(([w, l]) => b(`data-gun="${w}" data-gt="${esc(target)}"`, l, false)), b(`data-gun="all" data-gt="${esc(target)}"`, 'Alle Waffen'));
    const owner = !!g.api.user?.owner; // Dinnerboneagg: the only one who may give / take admin rights (checked on the server)
    if (tab === 'roles' && !owner) tab = this._admTab = 'players';
    const tabs = `<div class="adm-tabs">${[['players', 'Spieler'], ['server', 'Server'], ['bans', 'Banns'], ...(owner ? [['roles', 'Admins']] : []), ['me', 'Ich']].map(([k, l]) => b(`data-atab="${k}"`, l, k === tab)).join('')}</div>`;
    let body = '';
    if (tab === 'players') {
      if (!online) body = '<p style="font-size:13px;color:var(--muted)">Spieler-Werkzeuge gehen nur auf einem Server (Neon 1/2/3). Bannen per Name: Reiter <b>Banns</b>.</p>';
      else {
        const all = who === '*';
        body = `<div class="adm-grid"><select class="adm-sel" data-who style="flex:1">${opts(who)}</select></div>`
          + (remotes.length ? '' : '<p style="font-size:13px;color:var(--muted)">Gerade ist sonst niemand auf diesem Server.</p>')
          + H('Teleportieren') + grid(b('data-pa="bring"', all ? 'Alle zu mir holen' : 'Zu mir holen'), all ? '' : b('data-pa="goto"', 'Ich zu ihm', false))
          + `<div class="adm-grid"><span style="align-self:center;font-size:13px">${all ? 'Alle' : 'Ihn'} zu</span><select class="adm-sel" data-to style="flex:1">${remotes.filter((r) => r.id !== who).map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select>${b('data-pa="send"', 'Teleportieren')}</div>`
          + H('Geld') + `<div class="adm-grid"><input class="adm-in" data-amount type="number" inputmode="numeric" min="1" max="10000000" value="${this._admAmount || 10000}" style="flex:1 1 120px">${b('data-pa="give"', 'Geben')}${b('data-pa="take"', 'Abziehen', false)}</div>`
          + grid(...[1000, 10000, 100000, 1000000].map((v) => b(`data-amt="${v}"`, '$' + v.toLocaleString('de-DE'), false)))
          + H('Aktionen') + grid(b('data-act="heal"', 'Heilen'), b('data-act="kill"', 'Töten'), b('data-act="freeze"', 'Einfrieren'), b('data-act="unfreeze"', 'Auftauen', false), b('data-act="fling"', 'Hochschleudern'), b('data-act="clearwanted"', 'Fahndung weg', false))
          + H(all ? 'Waffen an alle geben' : 'Waffen geben') + gunsUI(who)
          + H(all ? 'Boni für alle' : 'Boni für diesen Spieler') + boostUI(who, all ? g.adminFx.all : mp.boosts.get(who))
          + (all ? '' : H('Moderation') + `<div class="adm-grid"><select class="adm-sel" data-bandur>${[[60, '1 Stunde'], [1440, '1 Tag'], [10080, '7 Tage'], [43200, '30 Tage'], [0, 'Für immer']].map(([m, l]) => `<option value="${m}">${l}</option>`).join('')}</select><input class="adm-in" data-banwhy maxlength="120" placeholder="Grund (optional)" style="flex:1 1 140px"></div>`
            + grid(b('data-pa="kick"', 'Kicken', false), b('data-pa="ban"', 'Bannen'))
            + (owner ? H('Admin-Rechte (nur du)') + grid(b('data-role="1"', 'Zum Admin machen'), b('data-role="0"', 'Admin entfernen', false)) : ''));
      }
    } else if (tab === 'server') {
      body = H('Große Nachricht an alle') + `<div class="adm-grid"><input class="adm-in" data-ann maxlength="120" placeholder="z. B. Party am Strand!" style="flex:1 1 200px">${b('data-pa="announce"', 'Senden')}</div>`
        + H('Admin-Abuse') + grid(b('data-ev="moneyrain" data-evamt="10000"', 'Geldregen $10.000'), b('data-ev="moneyrain" data-evamt="100000"', 'Geldregen $100.000'), b('data-ev="meteor"', 'Meteoriten'), b('data-ev="fireworks"', 'Feuerwerk'), b('data-ev="disco"', 'Disco'))
        + grid(b('data-all="bring"', 'Alle zu mir', false), b('data-all="fling"', 'Alle hochschleudern', false), b('data-all="heal"', 'Alle heilen', false), b('data-all="freeze"', 'Alle einfrieren', false), b('data-all="unfreeze"', 'Alle auftauen', false), b('data-all="clearwanted"', 'Alle Fahndungen weg', false))
        + H('Boni für alle (Multiplikatoren)') + boostUI('*', g.adminFx.all)
        + H('Welt') + grid(b('data-adm="morning"', 'Morgen', false), b('data-adm="day"', 'Mittag', false), b('data-adm="evening"', 'Abend', false), b('data-adm="night"', 'Nacht', false), b('data-adm="sun"', 'Sonne', false), b('data-adm="rain"', 'Regen', false), b('data-adm="police"', g.policeEnabled ? 'Polizei aus' : 'Polizei an', false));
    } else if (tab === 'bans') {
      body = H('Spieler per Name bannen') + `<div class="adm-grid"><input class="adm-in" data-banname maxlength="20" placeholder="Benutzername" autocapitalize="off" style="flex:1 1 140px"><select class="adm-sel" data-bandur>${[[60, '1 Stunde'], [1440, '1 Tag'], [10080, '7 Tage'], [43200, '30 Tage'], [0, 'Für immer']].map(([m, l]) => `<option value="${m}">${l}</option>`).join('')}</select></div>`
        + `<div class="adm-grid"><input class="adm-in" data-banwhy maxlength="120" placeholder="Grund (optional)" style="flex:1 1 200px">${b('data-pa="banname"', 'Bannen')}${b('data-pa="unbanname"', 'Entbannen', false)}</div>`
        + H('Gebannte Spieler') + '<div data-banlist><p style="font-size:13px;color:var(--muted)">Lade …</p></div>';
    } else if (tab === 'roles') {
      body = '<p style="font-size:13px;color:var(--muted)">Nur du kannst Admin-Rechte vergeben und wegnehmen. Es wirkt sofort, auch wenn der Spieler gerade spielt.</p>'
        + H('Spieler zum Admin machen') + `<div class="adm-grid"><input class="adm-in" data-rolename maxlength="20" placeholder="Benutzername" autocapitalize="off" style="flex:1 1 140px">${b('data-rolebyname="1"', 'Zum Admin machen')}${b('data-rolebyname="0"', 'Admin entfernen', false)}</div>`
        + H('Aktuelle Admins') + '<div data-rolelist><p style="font-size:13px;color:var(--muted)">Lade …</p></div>';
    } else {
      body = grid(b('data-adm="fly"', p.flying ? 'Fliegen aus' : 'Fliegen an (K)'), b('data-adm="god"', g.adminFx.me?.god ? 'Unverwundbar aus' : 'Unverwundbar an'), b('data-adm="money"', '+ $100.000'), b('data-adm="heal"', 'Heilen + Rüstung'), b('data-adm="wanted"', 'Fahndung löschen'), b('data-adm="spawn"', 'Zum Spawnpunkt'))
        + H('Mir Waffen geben') + gunsUI(online ? mp.me : 'me')
        + H('Meine Boni') + boostUI(online ? mp.me : 'me', g.adminFx.me)
        + H('Zu Spieler teleportieren') + (remotes.map((r) => `<button class="btn ghost" data-tp="${esc(r.id)}" style="margin:4px 4px 0 0">${esc(r.name)}</button>`).join('') || '<p style="font-size:13px;color:var(--muted)">Keine anderen Spieler online.</p>');
    }
    const scroll = this.panel?.classList.contains('adm-panel') && this._admTabShown === tab ? this.panel.scrollTop : 0;
    const panel = this._panel(`<h2>Admin</h2><p style="font-size:13px;color:var(--muted);margin:0">${online ? 'Server <b>' + mp.serverName + '</b> · ' + (remotes.length + 1) + ' online' : 'Einzelspieler / offline'}</p>${tabs}${body}`);
    panel.classList.add('adm-panel'); panel.scrollTop = scroll; this._admTabShown = tab;
    panel.querySelector('[data-close]').addEventListener('click', () => g.closeGarage());
    const on = (sel, f) => panel.querySelectorAll(sel).forEach((el) => el.addEventListener('click', (e) => { g.audio.play('ui'); f(el, e); }));
    const rerender = (ms = 0) => setTimeout(() => { if (this.panel === panel) this.openAdmin(tab); }, ms);
    const name = (id) => (id === '*' ? 'alle' : mp.remotes.get(id)?.name || 'Spieler');
    const send = (cmd, extra) => { if (!g.admin(cmd, extra)) g.hud.notify('Geht nur online auf einem Server'); };
    on('[data-atab]', (el) => this.openAdmin(el.dataset.atab));
    panel.querySelector('[data-who]')?.addEventListener('change', (e) => { this._admWho = e.target.value; this.openAdmin(tab); });
    const amountEl = panel.querySelector('[data-amount]');
    amountEl?.addEventListener('input', () => { this._admAmount = Math.max(1, Math.min(1e7, Math.round(+amountEl.value) || 0)); });
    on('[data-amt]', (el) => { amountEl.value = el.dataset.amt; this._admAmount = +el.dataset.amt; });
    on('[data-pa]', async (el) => {
      const a = el.dataset.pa, pp = p.vehicle ? p.vehicle.position : p.position, here = { x: +pp.x.toFixed(2), y: +pp.y.toFixed(2), z: +pp.z.toFixed(2) };
      const amount = Math.max(1, Math.min(1e7, Math.round(+(amountEl?.value) || 0)));
      if (a === 'bring') { send('tp', { id: who, to: 'me', ...here }); g.hud.notify(who === '*' ? 'Alle werden zu dir geholt' : esc(name(who)) + ' wird zu dir geholt'); }
      if (a === 'send') { const to = panel.querySelector('[data-to]')?.value; if (to) { send('tp', { id: who, to }); g.hud.notify(esc(name(who)) + ' → ' + esc(name(to))); } }
      if (a === 'goto') { const r = mp.remotes.get(who); if (r) { if (p.vehicle) g.exitVehicle(true); p.flying = false; p.teleport(r.pos.x + 2, r.pos.y + 0.3, r.pos.z + 2, p.heading); this.closePanel(); g.resume(); } }
      if (a === 'give' || a === 'take') { send('money', { id: who, amount: a === 'give' ? amount : -amount }); g.hud.notify((a === 'give' ? '$' + amount.toLocaleString('de-DE') + ' an ' : '$' + amount.toLocaleString('de-DE') + ' abgezogen von ') + esc(name(who))); if (a === 'give') g.audio.play('cash'); }
      if (a === 'kick') { if (confirm(name(who) + ' vom Server kicken?')) { send('kick', { id: who }); g.hud.notify(esc(name(who)) + ' wurde gekickt'); rerender(400); } }
      if (a === 'announce') { const t = panel.querySelector('[data-ann]').value.trim(); if (t) { send('announce', { m: t }); panel.querySelector('[data-ann]').value = ''; } }
      if (a === 'ban' || a === 'banname' || a === 'unbanname') {
        const target = a === 'ban' ? { id: who } : { username: panel.querySelector('[data-banname]').value.trim() };
        const label = a === 'ban' ? name(who) : target.username;
        if (!label) { g.hud.notify('Bitte einen Benutzernamen eingeben'); return; }
        const minutes = +(panel.querySelector('[data-bandur]')?.value || 0), reason = panel.querySelector('[data-banwhy]')?.value.trim() || '';
        if (a !== 'unbanname' && !confirm(label + ' bannen (' + panel.querySelector('[data-bandur]').selectedOptions[0].text + ')?')) return;
        try {
          if (a === 'unbanname') { const r = await g.api.adminUnban(target); g.hud.notify('<b>' + esc(r.username) + '</b> ist entbannt'); }
          else { const r = await g.api.adminBan(target, minutes, reason); g.hud.notify('<b>' + esc(r.username) + '</b> wurde gebannt'); }
          rerender(300);
        } catch (e) { g.hud.notify('Fehler: ' + esc(e.offline ? 'Server nicht erreichbar' : e.message)); }
      }
    });
    panel.querySelector('[data-ann]')?.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') panel.querySelector('[data-pa="announce"]').click(); });
    on('[data-act]', (el) => { const a = el.dataset.act; if (a === 'kill' && !confirm((who === '*' ? 'Alle Spieler' : name(who)) + ' töten?')) return; send('act', { id: who, a }); g.hud.notify('Aktion für ' + esc(name(who)) + ': ' + el.textContent); });
    on('[data-gun]', (el) => {
      const t = el.dataset.gt, w = el.dataset.gun === 'all' ? [1, 2, 3, 4, 5, 6, 7] : [+el.dataset.gun];
      const self = t === 'me' || (online && t === mp.me);
      if (!g.admin('weapon', { id: t === 'me' ? undefined : t, w })) { g.hud.notify('Geht nur online auf einem Server'); return; }
      if (!self) g.hud.notify(el.textContent + ' → ' + esc(name(t)));
    });
    on('[data-all]', (el) => {
      const a = el.dataset.all, pp = p.vehicle ? p.vehicle.position : p.position;
      if (a === 'bring') send('tp', { id: '*', to: 'me', x: +pp.x.toFixed(2), y: +pp.y.toFixed(2), z: +pp.z.toFixed(2) });
      else send('act', { id: '*', a });
      g.hud.notify('An alle: ' + el.textContent);
    });
    on('[data-ev]', (el) => send('event', { e: el.dataset.ev, amount: +(el.dataset.evamt || 0) }));
    on('[data-bk]', (el) => {
      const k = el.dataset.bk, v = k === 'god' || k === 'ammo' ? el.dataset.bv === '1' : +el.dataset.bv, t = el.dataset.bt;
      send('boost', { id: t === 'me' ? undefined : t, b: { [k]: v } }); rerender(online ? 450 : 50);
    });
    on('[data-breset]', (el) => { const t = el.dataset.breset; send('boost', { id: t === 'me' ? undefined : t, reset: true }); rerender(online ? 450 : 50); });
    on('[data-tp]', (el) => {
      const r = mp.remotes.get(el.dataset.tp); if (!r) return;
      if (p.vehicle) g.exitVehicle(true);
      p.flying = false; p.teleport(r.pos.x + 2, r.pos.y + 0.3, r.pos.z + 2, p.heading);
      g.hud.notify('Teleportiert zu <b>' + esc(r.name) + '</b>'); this.closePanel(); g.resume();
    });
    on('[data-adm]', (el) => {
      const a = el.dataset.adm;
      if (a === 'fly') { g.toggleFly(); this.closePanel(); g.resume(); return; }
      if (a === 'god') { send('boost', { id: online ? mp.me : undefined, b: { god: !g.adminFx.me?.god } }); rerender(online ? 450 : 50); return; }
      if (a === 'police') { g.adminPolice(!g.policeEnabled); rerender(400); return; }
      if (a === 'money') g.addMoney(100000, true);
      if (a === 'heal') { p.health = 100; p.armor = 100; }
      if (a === 'wanted') g.police.clear();
      if (a === 'morning') g.adminTime(7.5);
      if (a === 'day') g.adminTime(12);
      if (a === 'evening') g.adminTime(18.6);
      if (a === 'night') g.adminTime(22.5);
      if (a === 'sun') g.adminWeather(false);
      if (a === 'rain') g.adminWeather(true);
      if (a === 'spawn') { this.closePanel(); g.respawnAtSpawn(); return; }
      g.hud.notify('Erledigt: ' + el.textContent);
    });
    // owner only: give / take admin rights (the server checks that it really is the owner)
    const setRole = async (target, admin, label) => {
      if (!label) { g.hud.notify('Bitte einen Benutzernamen eingeben'); return; }
      if (!admin && !confirm(label + ' die Admin-Rechte wegnehmen?')) return;
      try {
        const r = await g.api.setAdminRole(target, admin);
        g.hud.notify('<b>' + esc(r.username) + '</b> ' + (r.admin ? 'ist jetzt Admin' : 'ist kein Admin mehr'));
        rerender(200);
      } catch (e) { g.hud.notify('Fehler: ' + esc(e.offline ? 'Server nicht erreichbar' : e.message)); }
    };
    on('[data-role]', (el) => setRole({ id: who }, el.dataset.role === '1', name(who)));
    on('[data-rolebyname]', (el) => { const u = panel.querySelector('[data-rolename]').value.trim(); setRole({ username: u }, el.dataset.rolebyname === '1', u); });
    // stop the game's keyboard shortcuts while typing in the panel
    panel.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    if (tab === 'roles') {
      const list = panel.querySelector('[data-rolelist]');
      g.api.adminRoles().then((admins) => {
        if (this.panel !== panel) return;
        list.innerHTML = admins.map((x) => `<div class="adm-ban"><span><b>${esc(x.username)}</b>${x.owner ? '<br><small style="color:var(--muted)">Besitzer · kann nicht entfernt werden</small>' : ''}</span>${x.owner ? '' : `<button class="btn ghost" data-unrole="${esc(x.id)}" data-uname="${esc(x.username)}">Admin entfernen</button>`}</div>`).join('') || '<p style="font-size:13px;color:var(--muted)">Keine Admins gefunden.</p>';
        list.querySelectorAll('[data-unrole]').forEach((el) => el.addEventListener('click', () => { g.audio.play('ui'); setRole({ id: el.dataset.unrole }, false, el.dataset.uname); }));
      }).catch((e) => { list.innerHTML = `<p style="font-size:13px;color:var(--muted)">Admin-Liste nicht erreichbar (${esc(e.offline ? 'offline' : e.message)}).</p>`; });
    }
    if (tab === 'bans') {
      const list = panel.querySelector('[data-banlist]');
      g.api.adminBans().then((bans) => {
        if (this.panel !== panel) return;
        list.innerHTML = bans.length ? bans.map((x) => `<div class="adm-ban"><span><b>${esc(x.username || '?')}</b><br><small style="color:var(--muted)">${x.until >= 9e15 ? 'für immer' : 'bis ' + new Date(x.until).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${x.reason ? ' · ' + esc(x.reason) : ''}${x.by ? ' · von ' + esc(x.by) : ''}</small></span><button class="btn ghost" data-unban="${esc(x.id)}">Entbannen</button></div>`).join('') : '<p style="font-size:13px;color:var(--muted)">Niemand ist gebannt.</p>';
        list.querySelectorAll('[data-unban]').forEach((el) => el.addEventListener('click', async () => {
          try { const r = await g.api.adminUnban({ id: el.dataset.unban }); g.hud.notify('<b>' + esc(r.username) + '</b> ist entbannt'); rerender(); } catch (e) { g.hud.notify('Fehler: ' + esc(e.message)); }
        }));
      }).catch((e) => { list.innerHTML = `<p style="font-size:13px;color:var(--muted)">Bannliste nicht erreichbar (${esc(e.offline ? 'offline' : e.message)}).</p>`; });
    }
  }

  /** Garage: owned cars can be spawned, the others bought with in-game money. */
  openGarage() {
    const g = this.game;
    const owned = new Set(g.ownedCars);
    const rows = Object.entries(GARAGE_CARS).map(([t, c]) => {
      const name = VEHICLE_SPECS[t]?.name || c.name || t, have = owned.has(t);
      return `<div class="row"><label><b>${name}</b><br><small style="color:var(--muted)">${have ? (c.price ? 'Gekauft' : 'Starterauto') : '$' + c.price.toLocaleString('de-DE')}</small></label>
        <button class="btn ${have ? '' : 'ghost'}" data-car="${t}">${have ? 'Spawnen' : 'Kaufen'}</button></div>`;
    }).join('');
    const p = this._panel(`<h2>Garage</h2><p style="font-size:13px;color:var(--muted)">Dein Geld: <b style="color:#fff">$${g.state.money.toLocaleString('de-DE')}</b> · gekaufte Autos bleiben auf diesem Server gespeichert.</p>${rows}`);
    p.querySelector('[data-close]').addEventListener('click', () => g.closeGarage());
    p.querySelectorAll('[data-car]').forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.car;
      if (!owned.has(t)) {
        if (g.buyCar(t)) { g.audio.play('ui'); this.openGarage(); }
        else { b.textContent = 'Zu wenig Geld'; setTimeout(() => { b.textContent = 'Kaufen'; }, 1500); }
        return;
      }
      this.closePanel(); g.resume(); g.spawnCar(t);
    }));
  }

  /** Saves (when playing), ends the session and reloads to the login screen. */
  async logout() {
    const g = this.game;
    try { if (g.mode === 'playing' || g.mode === 'paused') await g.save(false); } catch { /* ignore */ }
    await g.api.logout();
    location.reload();
  }

  closePanel() { this.panel?.remove(); this.panel = null; this.game.hidePreview?.(); }
  _panel(html) {
    this.closePanel();
    this.panel = h(`<div class="panel interactive">${html}<div class="btn-row"><button class="btn ghost" data-close>Schließen</button></div></div>`);
    this.root.appendChild(this.panel);
    this.panel.querySelector('[data-close]').addEventListener('click', () => this.closePanel());
    return this.panel;
  }

  openSettings() {
    const s = this.game.settings;
    const sel = (k, opts) => `<select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(s.get(k)) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const rng = (k, min, max, step) => `<input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${s.get(k)}">`;
    const chk = (k) => `<input type="checkbox" data-k="${k}" ${s.get(k) ? 'checked' : ''}>`;
    const p = this._panel(`<h2>Einstellungen</h2>
      <h3>Grafik</h3>
      <div class="row"><label>Qualitätsstufe</label>${sel('preset', [['eco', 'Stromsparen (Standard)'], ['low', 'Niedrig'], ['medium', 'Mittel'], ['high', 'Hoch'], ['ultra', 'Ultra']])}</div>
      <p style="font-size:12px;color:var(--muted);margin:-2px 0 6px">${s.get('preset') === 'eco' ? '<b>Stromsparen</b> braucht am wenigsten Leistung und Akku (ideal für iPad und Handy). Für schönere Grafik eine höhere Stufe wählen.' : 'Höhere Stufen sehen schöner aus, brauchen aber mehr Leistung und Akku. <b>Stromsparen</b> ist am flüssigsten auf iPad und Handy.'}</p>
      <div class="row"><label>Auflösung</label>${sel('renderScale', [['0.5', '50 %'], ['0.75', '75 %'], ['1', '100 % (nativ)'], ['1.5', '150 % Supersampling'], ['uhd', '4K (3840×2160)']])}</div>
      <div class="row"><label>Schattenqualität</label>${sel('shadowRes', [['1024', '1024'], ['2048', '2048'], ['4096', '4096 (Ultra)']])}</div>
      <div class="row"><label>Ambient Occlusion (GTAO)</label>${chk('ao')}</div>
      <div class="row"><label>Bloom</label>${chk('bloom')}</div>
      <div class="row"><label>Kantenglättung</label>${chk('aa')}</div>
      <div class="row"><label>Scharfe Bildausgabe (volle Auflösung)</label>${chk('nativeCanvas')}</div>
      <div class="row"><label>Sichtweite</label>${rng('viewDistance', 700, 3500, 100)}</div>
      <div class="row"><label>Sichtfeld (FOV)</label>${rng('fov', 50, 90, 1)}</div>
      <div class="row"><label>Fußgänger-Dichte</label>${rng('pedDensity', 0.2, 1.5, 0.1)}</div>
      <div class="row"><label>Verkehrsdichte</label>${rng('trafficDensity', 0.2, 1.5, 0.1)}</div>
      <div class="row"><label>Bildraten-Limit</label>${sel('fpsCap', [['30', '30 FPS (Akku sparen)'], ['60', '60 FPS (empfohlen)'], ['0', 'Unbegrenzt']])}</div>
      <div class="row"><label>FPS anzeigen</label>${chk('showFps')}</div>
      <div class="row"><label>Grafikchip</label><span class="gpu-info">${gpuInfo(this.game.engine)}</span></div>
      <div class="row"><label>Leistungstest<br><small style="color:var(--muted)">misst ca. 10 Sekunden, was bremst</small></label><span><button class="btn" data-perf>Test starten</button> <button class="btn ghost hidden" data-perfcopy>Ergebnis kopieren</button></span></div>
      <pre class="perf-out hidden" style="white-space:pre-wrap;font:12px/1.45 monospace;background:rgba(0,0,0,.35);padding:8px 10px;border-radius:8px;margin:4px 0 8px;user-select:text"></pre>
      <h3>Zeit</h3>
      <div class="row"><label>Tageszeit-Geschwindigkeit</label>${sel('timeScale', [['0', 'Angehalten'], ['0.5', 'Langsam'], ['1', 'Normal (1 h = 2 min)'], ['4', 'Schnell']])}</div>
      <h3>Audio</h3>
      <div class="row"><label>Gesamt</label>${rng('masterVolume', 0, 1, 0.05)}</div>
      <div class="row"><label>Musik / Radio</label>${rng('musicVolume', 0, 1, 0.05)}</div>
      <div class="row"><label>Effekte</label>${rng('sfxVolume', 0, 1, 0.05)}</div>
      <div class="row"><label>Stimmen der Passanten</label>${chk('pedVoices')}</div>
      <h3>Steuerung</h3>
      <div class="row"><label>Mausempfindlichkeit</label>${rng('mouseSensitivity', 0.2, 3, 0.1)}</div>
      <div class="row"><label>Y-Achse invertieren</label>${chk('invertY')}</div>
      <p style="font-size:12px;color:var(--muted)">Qualitätsstufe und Dichte-Einstellungen gelten nach einem Neustart vollständig.</p>`);
    const out = p.querySelector('.perf-out'), copyBtn = p.querySelector('[data-perfcopy]');
    p.querySelector('[data-perf]').addEventListener('click', async (ev) => {
      const b = ev.currentTarget; b.disabled = true; out.classList.remove('hidden'); out.textContent = 'Test läuft … bitte ca. 10 Sekunden warten.';
      try { out.textContent = await perfTest(this.game); copyBtn.classList.remove('hidden'); } catch (e) { out.textContent = 'Test fehlgeschlagen: ' + (e?.message || e); }
      b.disabled = false;
    });
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(out.textContent); copyBtn.textContent = 'Kopiert ✓'; } catch { const r = document.createRange(); r.selectNodeContents(out); getSelection().removeAllRanges(); getSelection().addRange(r); copyBtn.textContent = 'Markiert – Cmd/Win + C'; }
    });
    p.querySelectorAll('[data-k]').forEach((el) => el.addEventListener('change', () => {
      const k = el.dataset.k;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (k === 'preset') { s.applyPreset(v); this.openSettings(); return; }
      if (el.type === 'range' || ['shadowRes', 'timeScale'].includes(k)) v = Number(v);
      if (k === 'renderScale' && v !== 'uhd') v = Number(v);
      s.set(k, v);
    }));
  }

  openCharacter() {
    const s = this.game.settings;
    const chars = Object.entries(CHARACTER_DEFS).filter(([k]) => k !== 'officer');
    const p = this._panel(`<h2>Charakter</h2><div class="chars">${chars.map(([k, d]) => `<button class="char-card ${s.get('character') === k ? 'sel' : ''}" data-c="${k}"><b>${d.label}</b><span>${d.gender === 'f' ? 'Weiblich' : 'Männlich'} · ${d.height.toFixed(2)} m</span></button>`).join('')}</div>
      <h3>Konto</h3><p style="font-size:13px;color:var(--muted)">${this.game.api.user ? 'Dein Name in Bestenliste und Multiplayer: <b style="color:#fff">' + esc(this.game.api.user.username) + '</b>' : 'Offline-Modus – nicht angemeldet.'}</p>`);
    this.game.showPreview(s.get('character'));
    p.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => {
      s.set('character', b.dataset.c); p.querySelectorAll('.char-card').forEach((x) => x.classList.toggle('sel', x === b));
      this.game.showPreview(b.dataset.c);
      this.game.api.setCharacter(b.dataset.c); this.game.mp?.sendChar(b.dataset.c);
    }));
  }

  async openLeaderboard() {
    const races = this.game.missions?.races || [];
    const p = this._panel(`<h2>Bestenliste</h2><div class="lbs">Lade …</div>`);
    const parts = await Promise.all(races.map(async (r) => {
      const e = await this.game.api.leaderboard(r.id);
      return `<h3>${r.name}</h3><table class="lb">${e.length ? e.slice(0, 10).map((x, i) => `<tr><td>${i + 1}.</td><td>${String(x.name || '???').replace(/</g, '&lt;')}${x.local ? ' (lokal)' : ''}</td><td>${formatTime(x.timeMs)}</td></tr>`).join('') : '<tr><td>Noch keine Zeiten</td></tr>'}</table>`;
    }));
    const stats = await this.game.api.stats();
    if (this.panel === p) p.querySelector('.lbs').innerHTML = parts.join('') + (stats ? `<h3>Server</h3><p style="font-size:13px;color:var(--muted)">${stats.players} Spieler · ${stats.races} Rennen gefahren</p>` : '');
  }

  openControls() {
    this._panel(`<h2>Steuerung</h2><div class="keys">
      <kbd>W A S D</kbd><span>Laufen / Fahren</span><kbd>Maus</kbd><span>Kamera</span><kbd>Shift</kbd><span>Sprinten</span><kbd>C / Alt</kbd><span>Gehen</span>
      <kbd>Leertaste</kbd><span>Springen / Handbremse</span><kbd>F / Enter</kbd><span>Ein- / Aussteigen (Autos klauen)</span>
      <kbd>1 – 8 / Q</kbd><span>Faust · Pistole · Granate · Sturmgewehr · Scharfschützengewehr · Raketenwerfer · Minigun · Schrotflinte / Waffe wechseln</span><kbd>Linke Maustaste</kbd><span>Schlagen / Schießen (gedrückt halten: Dauerfeuer)</span>
      <kbd>Rechte Maustaste</kbd><span>Zielen (Scharfschützengewehr: Zielfernrohr)</span><kbd>R</kbd><span>Nachladen (zu Fuß)</span><kbd>T</kbd><span>Chat (online)</span>
      <kbd>H</kbd><span>Hupe</span><kbd>L</kbd><span>Scheinwerfer</span><kbd>G</kbd><span>Garage (Autos kaufen / spawnen)</span><kbd>K / O</kbd><span>Admin: Fliegen / Admin-Menü</span><kbd>B</kbd><span>Sirene (Polizeiauto)</span><kbd>N</kbd><span>Radiosender</span>
      <kbd>V</kbd><span>Ego-Perspektive / Kamera</span><kbd>X</kbd><span>Zurückschauen</span><kbd>R</kbd><span>Auto aufrichten</span>
      <kbd>E</kbd><span>Mission starten · Läden betreten · Leute ansprechen · Haus betreten</span>
      <kbd>E</kbd><span>Im Haus: auf Sofa, Sessel, Stuhl oder Hocker setzen · ins Bett legen (im eigenen Bett nochmal E = schlafen) · am Herd mit Zutaten aus dem Supermarkt kochen (gleich essen oder mitnehmen)</span>
      <kbd>X</kbd><span>Mitgenommenes Essen essen (Touch: ESSEN) – nur selbst gekochtes Essen heilt dich</span>
      <kbd>E</kbd><span>Militär-Job: am grünen Marker vor Fort Solana (oder bei der Torwache) bewerben</span><kbd>F</kbd><span>In Panzer, Hubschrauber und Jets einsteigen (ohne Pass oder Schicht gibt es Alarm)</span><kbd>Hubschrauber</kbd><span>W vor · S zurück · A links · D rechts · Leertaste hoch · Shift runter</span><kbd>M / Tab</kbd><span>Karte</span><kbd>Esc / P</kbd><span>Pause</span>
      <kbd>Gamepad</kbd><span>RT Gas · LT Bremse · A Handbremse · Y Einsteigen</span></div>`);
  }

  openCredits() {
    this._panel(`<h2>Credits</h2><div class="credits">
      <p><b>NEON COAST</b> – ein Open-World-Prototyp im Browser, gebaut mit <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a> und der Physik-Engine <a href="https://rapier.rs" target="_blank" rel="noopener">Rapier</a>. Eigene Welt, eigene Figurennamen – inspiriert vom Genre, keine Kopie eines bestehenden Spiels.</p>
      <p><b>HDR-Himmel, PBR-Texturen &amp; Requisiten:</b> <a href="https://polyhaven.com" target="_blank" rel="noopener">Poly Haven</a> (CC0) – u. a. kloofendal_48d_partly_cloudy, kloppenheim_02/06, qwantani, citrus_orchard, evening_road_01, asphalt_02, concrete_pavement, leafy_grass, aerial_beach_01, street_lamp_01, fire_hydrant, shrub_02.</p>
      <p><b>Figuren &amp; Animationen:</b> Mixamo-Modelle (Michelle, Soldier, X Bot) und Ready-Player-Me-Avatare aus den Beispielen von three.js und Babylon.js.</p>
      <p><b>Fahrzeuge:</b> Ferrari-458-Modell aus den three.js-Beispielen (Modell von vicent091036, aus den three.js-Beispielen), Car Concept aus den Khronos glTF Sample Assets (CC-BY 4.0), restliche Fahrzeuge prozedural.</p>
      <p><b>Wasser-Normalmap:</b> three.js-Beispiele. <b>Audio &amp; Musik:</b> komplett in Echtzeit synthetisiert.</p></div>`);
  }
}
