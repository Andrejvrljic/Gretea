import { clamp, rng } from '../core/utils.js';

/** Fully synthesized audio: engines, tyres, wind, horn, siren, footsteps, impacts, ambience and a radio. */
export class Audio {
  constructor(settings) {
    this.settings = settings; this.ctx = null; this.ready = false;
  }

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);
    this.music = ctx.createGain(); this.music.connect(this.master);
    this.comp = ctx.createDynamicsCompressor(); this.comp.threshold.value = -14; this.comp.ratio.value = 4;
    this.master.disconnect(); this.master.connect(this.comp); this.comp.connect(ctx.destination);
    this.noise = this._noiseBuffer(2);
    this._buildEngine(); this._buildAmbience(); this._buildSiren();
    this.radio = new Radio(ctx, this.music);
    this.applyVolumes();
    this.settings.onChange(() => this.applyVolumes());
    this.ready = true;
    // stop all synthesis while the page/app is in the background
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.ctx.suspend(); else if (this.ctx.state === 'suspended') this.ctx.resume();
    });
  }

  applyVolumes() {
    if (!this.ctx) return;
    const s = this.settings;
    this.master.gain.value = s.get('masterVolume');
    this.sfx.gain.value = s.get('sfxVolume');
    this.music.gain.value = s.get('musicVolume');
  }

  _noiseBuffer(sec) {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate);
    const d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = w * 0.6 + last * 3; }
    return b;
  }

  _loopNoise(filterType, freq, q = 1) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(this.sfx); src.start();
    return { src, f, g };
  }

  _buildEngine() {
    const ctx = this.ctx;
    const out = ctx.createGain(); out.gain.value = 0; out.connect(this.sfx);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 2; lp.connect(out);
    const shaper = ctx.createWaveShaper(); const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.5); } shaper.curve = curve; shaper.connect(lp);
    const oscs = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['sawtooth', 2.01, 0.18], ['triangle', 3, 0.12]].map(([type, mul, gain]) => {
      const o = ctx.createOscillator(); o.type = type; const g = ctx.createGain(); g.gain.value = gain; o.connect(g); g.connect(shaper); o.start(); return { o, mul };
    });
    // intake / exhaust noise
    const n = this._loopNoise('bandpass', 400, 0.8);
    this.engine = { out, lp, oscs, noise: n };
    this.tyres = this._loopNoise('bandpass', 1800, 3);
    this.wind = this._loopNoise('lowpass', 500, 0.5);
    this.electric = (() => { const o = ctx.createOscillator(); o.type = 'sine'; const g = ctx.createGain(); g.gain.value = 0; o.connect(g); g.connect(this.sfx); o.start(); return { o, g }; })();
  }

  _buildAmbience() {
    this.city = this._loopNoise('lowpass', 350, 0.4);
    this.surf = this._loopNoise('lowpass', 900, 0.3);
    this.surfLfo = 0;
  }

  _buildSiren() {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'square';
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200;
    const g = ctx.createGain(); g.gain.value = 0;
    o.connect(f); f.connect(g); g.connect(this.sfx); o.start();
    this.siren = { o, g, t: 0 };
  }

  /** Per-frame update of continuous sounds. */
  update(dt, state) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const set = (param, v, tc = 0.05) => param.setTargetAtTime(v, t, tc);
    const v = state.vehicle;
    if (v) {
      const spec = v.spec, rpm = v.phys.rpm;
      const thr = v.phys.input.throttle;
      if (spec.electric) {
        set(this.engine.out.gain, 0);
        set(this.electric.g.gain, 0.05 + Math.min(0.12, v.speed * 0.003));
        set(this.electric.o.frequency, 120 + v.speed * 22);
      } else {
        const cyl = spec.redline > 7500 ? 4 : 3; // firing frequency multiplier
        const f0 = (rpm / 60) * cyl / 2;
        for (const o of this.engine.oscs) set(o.o.frequency, Math.max(20, f0 * o.mul), 0.03);
        set(this.engine.lp.frequency, 500 + rpm * 0.25 + thr * 1500);
        set(this.engine.out.gain, 0.12 + thr * 0.16 + Math.min(0.08, rpm / spec.redline * 0.1));
        set(this.engine.noise.g.gain, 0.03 + thr * 0.08);
        set(this.engine.noise.f.frequency, 200 + rpm * 0.12);
        set(this.electric.g.gain, 0);
      }
      const slip = Math.max(...v.phys.slip);
      set(this.tyres.g.gain, slip > 0.35 && v.speed > 3 ? Math.min(0.35, (slip - 0.35) * 0.8) : 0, 0.04);
      set(this.tyres.f.frequency, 1400 + v.speed * 12);
      set(this.wind.g.gain, Math.min(0.4, (v.speed / 70) ** 2 * 0.4));
      set(this.wind.f.frequency, 300 + v.speed * 18);
    } else {
      set(this.engine.out.gain, 0); set(this.engine.noise.g.gain, 0); set(this.tyres.g.gain, 0); set(this.electric.g.gain, 0);
      set(this.wind.g.gain, 0.02); set(this.wind.f.frequency, 400);
    }
    // ambience
    set(this.city.g.gain, 0.05 * (state.cityAmount ?? 1) * (1 - (state.night ?? 0) * 0.4));
    this.surfLfo += dt;
    set(this.surf.g.gain, (state.beachAmount ?? 0) * (0.12 + 0.08 * Math.sin(this.surfLfo * 0.55)));
    // siren (nearest police)
    const sv = state.sirenVolume ?? 0;
    this.siren.t += dt;
    const wail = 650 + 500 * (0.5 + 0.5 * Math.sin(this.siren.t * 2.6));
    set(this.siren.o.frequency, wail, 0.02);
    set(this.siren.g.gain, sv * 0.06);
    this.radio.update(dt, state.radioOn);
  }

  /** One-shot sounds. */
  play(name, opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const env = (g, a, peak, d, t0 = t) => { g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); };
    const noiseHit = (freq, q, peak, dur, type = 'bandpass') => {
      const t0 = ctx.currentTime; // also right for hits played later from a setTimeout
      const s = ctx.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.sfx); env(g, 0.004, peak, dur, t0);
      s.start(t0, Math.random()); s.stop(t0 + dur + 0.1);
    };
    switch (name) {
      case 'step': noiseHit(900 + Math.random() * 500, 1.2, 0.05 + Math.min(0.05, (opts.speed || 1) * 0.008), 0.09); break;
      case 'jump': noiseHit(500, 1, 0.05, 0.12); break;
      case 'door': noiseHit(180, 2, 0.4, 0.18, 'lowpass'); setTimeout(() => noiseHit(120, 3, 0.35, 0.12, 'lowpass'), 380); break;
      case 'crash': {
        const k = clamp(opts.intensity ?? 1, 0.2, 3);
        noiseHit(140, 0.7, 0.55 * k, 0.5 + k * 0.2, 'lowpass');
        noiseHit(2500, 0.8, 0.18 * k, 0.35);
        if (k > 1.2) setTimeout(() => noiseHit(4200, 2, 0.12, 0.6), 90);
        break;
      }
      case 'thud': noiseHit(90, 1, 0.5, 0.25, 'lowpass'); break;
      case 'sit': noiseHit(140, 1, 0.22, 0.22, 'lowpass'); noiseHit(700, 0.7, 0.03, 0.18); break; // cushion
      case 'sizzle': for (let i = 0; i < 5; i++) setTimeout(() => noiseHit(4200 + Math.random() * 2500, 0.9, 0.025 + Math.random() * 0.02, 0.09 + Math.random() * 0.1), i * 110); break; // frying pan
      case 'simmer': for (let i = 0; i < 4; i++) setTimeout(() => noiseHit(320 + Math.random() * 260, 4, 0.05, 0.06, 'lowpass'), i * 260 + Math.random() * 120); break; // bubbling pot
      case 'chew': for (let i = 0; i < 4; i++) setTimeout(() => noiseHit(260 + Math.random() * 120, 2.5, 0.07, 0.07, 'lowpass'), i * 150); break; // chewing
      case 'crunch': noiseHit(2600, 1.2, 0.16, 0.06); setTimeout(() => noiseHit(1900, 1.5, 0.12, 0.05), 60); setTimeout(() => { for (let i = 0; i < 3; i++) setTimeout(() => noiseHit(280, 2.5, 0.06, 0.06, 'lowpass'), i * 160); }, 260); break; // toast
      case 'scoop': noiseHit(900, 3, 0.04, 0.05); break; // spoon in the bowl
      case 'snap': noiseHit(1400, 4, 0.05, 0.04); break; // cheese string
      case 'unwrap': noiseHit(3800, 0.8, 0.06, 0.18); setTimeout(() => noiseHit(5200, 0.8, 0.05, 0.14), 140); break; // food comes out
      case 'yum': { // happy little two-note jingle
        [[660, 0], [880, 0.12], [1175, 0.24]].forEach(([fq, d]) => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = fq; const g = ctx.createGain(); o.connect(g); g.connect(this.sfx); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.07, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35); o.start(t + d); o.stop(t + d + 0.4); });
        break; }
      case 'chop': for (let i = 0; i < 3; i++) setTimeout(() => { noiseHit(1500, 2, 0.08, 0.03); noiseHit(260, 2, 0.08, 0.04, 'lowpass'); }, i * 170); break; // knife on the board
      case 'explosion': { // grenade: sharp crack, deep boom, long rumble + falling debris; sound arrives later from far away
        const v = clamp(opts.vol ?? 1, 0, 1); if (v < 0.02) break;
        const t0 = t + Math.min(1.2, (opts.far || 0) / 343);
        const near = clamp(1 - (opts.far || 0) / 120, 0, 1); // the crack and debris fade out with distance first
        const layer = (freq, q, peak, a, dur, type, off = 0) => {
          const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.55 + Math.random() * 0.2;
          const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
          const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.sfx);
          const st = t0 + off;
          g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(peak, st + a); g.gain.exponentialRampToValueAtTime(0.0001, st + a + dur);
          s.start(st, Math.random()); s.stop(st + a + dur + 0.1);
          return f;
        };
        layer(3200, 0.5, 0.5 * v * near, 0.002, 0.16, 'highpass');                 // crack
        const lp = layer(420, 0.8, 0.95 * v, 0.006, 1.4, 'lowpass');               // boom
        lp.frequency.setValueAtTime(900, t0); lp.frequency.exponentialRampToValueAtTime(120, t0 + 1.2);
        layer(70, 1.2, 0.8 * v, 0.03, 2.6, 'lowpass', 0.05);                       // rumble
        const o = ctx.createOscillator(); o.type = 'sine'; // sub thump
        o.frequency.setValueAtTime(70, t0); o.frequency.exponentialRampToValueAtTime(28, t0 + 0.6);
        const og = ctx.createGain(); o.connect(og); og.connect(this.sfx);
        og.gain.setValueAtTime(0, t0); og.gain.linearRampToValueAtTime(0.7 * v, t0 + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.8);
        o.start(t0); o.stop(t0 + 0.9);
        layer(650, 0.6, 0.25 * v, 0.02, 1.8, 'lowpass', 0.35);                     // echo between the buildings
        if (near > 0.05) for (let i = 0; i < 7; i++) layer(2200 + Math.random() * 3000, 3, (0.04 + Math.random() * 0.05) * v * near, 0.003, 0.06, 'bandpass', 0.5 + Math.random() * 1.3); // debris rain
        break;
      }
      case 'shot': { // pistol: sharp crack + low body; quieter when it is someone else's shot far away
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(2600, 0.6, 0.55 * v, 0.09, 'highpass'); noiseHit(900, 0.9, 0.5 * v, 0.14); noiseHit(150, 1, 0.6 * v, 0.22, 'lowpass');
        setTimeout(() => noiseHit(400, 0.7, 0.12 * v, 0.5, 'lowpass'), 60); break; } // short echo between the buildings
      case 'rifle': { // assault rifle: shorter, harder crack than the pistol
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(3200, 0.7, 0.5 * v, 0.06, 'highpass'); noiseHit(1100, 0.9, 0.42 * v, 0.1); noiseHit(130, 1, 0.55 * v, 0.17, 'lowpass');
        break; }
      case 'sniper': { // heavy rifle: loud crack, deep body, long echo rolling through the streets
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(2400, 0.5, 0.75 * v, 0.12, 'highpass'); noiseHit(700, 0.8, 0.6 * v, 0.2); noiseHit(90, 1, 0.85 * v, 0.4, 'lowpass');
        setTimeout(() => noiseHit(350, 0.6, 0.2 * v, 0.9, 'lowpass'), 90); setTimeout(() => noiseHit(260, 0.6, 0.1 * v, 1.2, 'lowpass'), 420); break; }
      case 'minigun': { // one round of the minigun (20 per second blend into a buzz)
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(2000 + Math.random() * 600, 0.8, 0.28 * v, 0.045, 'highpass'); noiseHit(160, 1, 0.38 * v, 0.07, 'lowpass'); break; }
      case 'shotgun': { // 12 gauge: wide, heavy blast with a deep boom and a long echo
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(1800, 0.4, 0.7 * v, 0.1, 'highpass'); noiseHit(600, 0.7, 0.7 * v, 0.2); noiseHit(75, 1, 0.95 * v, 0.38, 'lowpass');
        setTimeout(() => noiseHit(320, 0.6, 0.18 * v, 0.8, 'lowpass'), 80); break; }
      case 'pump': { // working the pump: two metal clacks (back, forward)
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(1800, 3, 0.2 * v, 0.05); noiseHit(450, 2, 0.12 * v, 0.06, 'lowpass');
        setTimeout(() => { noiseHit(2400, 3, 0.22 * v, 0.045); noiseHit(500, 2, 0.12 * v, 0.05, 'lowpass'); }, 190); break; }
      case 'sonar': { // submarine sonar: clear ping with a faint echo
        const v = opts.vol ?? 1;
        for (const [d, a] of [[0, 0.09], [0.55, 0.025]]) {
          const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 1320;
          const g = ctx.createGain(); o.connect(g); g.connect(this.sfx);
          g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(a * v, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.3);
          o.start(t + d); o.stop(t + d + 1.4);
        }
        break; }
      case 'spin': { // minigun barrels spinning up / down
        const v = opts.vol ?? 1, up = opts.up !== false, dur = opts.dur || 0.5;
        const o = ctx.createOscillator(); o.type = 'sawtooth';
        o.frequency.setValueAtTime(up ? 60 : 340, t); o.frequency.exponentialRampToValueAtTime(up ? 340 : 50, t + dur);
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
        const g = ctx.createGain(); o.connect(lp); lp.connect(g); g.connect(this.sfx);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06 * v, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
        o.start(t); o.stop(t + dur + 0.1); break; }
      case 'rocket': { // launch: thump + hissing whoosh of the motor
        const v = opts.vol ?? 1; if (v < 0.02) break;
        noiseHit(120, 1, 0.7 * v, 0.25, 'lowpass'); noiseHit(1800, 0.5, 0.35 * v, 0.08, 'highpass');
        const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.9);
        const g = ctx.createGain(); s.connect(f); f.connect(g); g.connect(this.sfx);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32 * v, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
        s.start(t, Math.random()); s.stop(t + 1.5); break; }
      case 'punch': noiseHit(260, 1.3, 0.45 * (opts.vol ?? 1), 0.08, 'lowpass'); noiseHit(1200, 1, 0.12 * (opts.vol ?? 1), 0.04); break;
      case 'swing': noiseHit(700, 0.8, 0.06, 0.12); break;
      case 'reload': noiseHit(3000, 3, 0.12 * (opts.vol ?? 1), 0.03); setTimeout(() => noiseHit(2200, 3, 0.14 * (opts.vol ?? 1), 0.04), 180); break;
      case 'empty': noiseHit(3500, 4, 0.12, 0.02); break;
      case 'hitmark': { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 1900; const g = ctx.createGain(); o.connect(g); g.connect(this.sfx); env(g, 0.002, 0.05, 0.05); o.start(t); o.stop(t + 0.08); break; }
      case 'horn': {
        const g = ctx.createGain(); g.connect(this.sfx);
        const dur = opts.short ? 0.35 : 0.6;
        for (const f of [392, 494]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; o.connect(lp); lp.connect(g); o.start(t); o.stop(t + dur); }
        const hv = opts.pos ? 0.05 * Math.max(0.15, opts.vol ?? 1) : 0.12;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(hv, t + 0.02); g.gain.setValueAtTime(hv, t + dur - 0.05); g.gain.linearRampToValueAtTime(0, t + dur);
        break;
      }
      case 'cash': case 'checkpoint': {
        const notes = name === 'cash' ? [988, 1319] : [784, 1175];
        notes.forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = ctx.createGain(); o.connect(g); g.connect(this.sfx); g.gain.setValueAtTime(0, t + i * 0.08); g.gain.linearRampToValueAtTime(0.18, t + i * 0.08 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.08 + 0.35); o.start(t + i * 0.08); o.stop(t + i * 0.08 + 0.4); });
        break;
      }
      case 'alarm': { // base alarm: two-tone siren for ~2 s
        const o = ctx.createOscillator(); o.type = 'square'; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400; const g = ctx.createGain();
        for (let i = 0; i < 8; i++) o.frequency.setValueAtTime(i % 2 ? 620 : 860, t + i * 0.25);
        o.connect(lp); lp.connect(g); g.connect(this.sfx); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.05); g.gain.setValueAtTime(0.05, t + 1.8); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
        o.start(t); o.stop(t + 2.2); break;
      }
      case 'ui': { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 880; const g = ctx.createGain(); o.connect(g); g.connect(this.sfx); env(g, 0.005, 0.08, 0.08); o.start(t); o.stop(t + 0.12); break; }
      case 'wasted': { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(55, t + 1.6); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; const g = ctx.createGain(); o.connect(lp); lp.connect(g); g.connect(this.sfx); env(g, 0.02, 0.3, 1.8); o.start(t); o.stop(t + 2); break; }
      case 'mission': { [523, 659, 784, 1047].forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; const g = ctx.createGain(); o.connect(lp); lp.connect(g); g.connect(this.sfx); g.gain.setValueAtTime(0, t + i * 0.11); g.gain.linearRampToValueAtTime(0.08, t + i * 0.11 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.11 + 0.45); o.start(t + i * 0.11); o.stop(t + i * 0.11 + 0.5); }); break; }
      default: break;
    }
  }
}

/** A tiny procedural synthwave station ("Neon FM"). */
class Radio {
  constructor(ctx, out) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(out);
    this.on = false; this.nextTime = 0; this.step = 0; this.bpm = 104; this.seed = rng(7);
    this.station = 0;
    this.stations = [
      { name: 'NEON FM 88.3', bpm: 104, scale: [0, 3, 5, 7, 10], root: 45, prog: [0, 5, 3, 4] },
      { name: 'SOLANA SUNSET 101.7', bpm: 92, scale: [0, 2, 4, 7, 9], root: 48, prog: [0, 4, 5, 3] },
      { name: 'BASS COAST 94.1', bpm: 128, scale: [0, 3, 5, 6, 7, 10], root: 40, prog: [0, 0, 5, 3] },
    ];
    const rev = ctx.createConvolver(); const len = ctx.sampleRate * 1.6; const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    rev.buffer = ir; this.rev = ctx.createGain(); this.rev.gain.value = 0.25; this.rev.connect(rev); rev.connect(this.out);
    this.dry = ctx.createGain(); this.dry.connect(this.out);
  }
  get name() { return this.stations[this.station].name; }
  next() { this.station = (this.station + 1) % (this.stations.length + 1); this.step = 0; return this.station < this.stations.length ? this.stations[this.station].name : 'RADIO AUS'; }
  _note(freq, t, dur, type, gain, cutoff = 2000, toRev = true) {
    const ctx = this.ctx; const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(cutoff, t); f.frequency.exponentialRampToValueAtTime(cutoff * 0.3, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.dry); if (toRev) g.connect(this.rev); o.start(t); o.stop(t + dur + 0.05);
  }
  _drum(t, kind) {
    const ctx = this.ctx;
    if (kind === 'kick') { const o = ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15); const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g); g.connect(this.dry); o.start(t); o.stop(t + 0.35); }
    else {
      const len = kind === 'snare' ? 0.18 : 0.04; const b = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      const s = ctx.createBufferSource(); s.buffer = b; const f = ctx.createBiquadFilter(); f.type = kind === 'snare' ? 'bandpass' : 'highpass'; f.frequency.value = kind === 'snare' ? 1800 : 7000;
      const g = ctx.createGain(); g.gain.value = kind === 'snare' ? 0.25 : 0.07; s.connect(f); f.connect(g); g.connect(this.dry); if (kind === 'snare') g.connect(this.rev); s.start(t);
    }
  }
  update(dt, on) {
    const ctx = this.ctx; const playing = on && this.station < this.stations.length;
    this.out.gain.setTargetAtTime(playing ? 0.5 : 0, ctx.currentTime, 0.3);
    if (!playing) return;
    const st = this.stations[this.station];
    const spb = 60 / st.bpm / 4; // 16th notes
    if (this.nextTime < ctx.currentTime) this.nextTime = ctx.currentTime + 0.05;
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    while (this.nextTime < ctx.currentTime + 0.25) {
      const s = this.step % 16, bar = Math.floor(this.step / 16) % 4;
      const chordRoot = st.root + st.prog[bar];
      if (s % 4 === 0) this._drum(this.nextTime, 'kick');
      if (s === 4 || s === 12) this._drum(this.nextTime, 'snare');
      if (s % 2 === 1) this._drum(this.nextTime, 'hat');
      // bass: 8th-note octave pattern
      if (s % 2 === 0) this._note(mtof(chordRoot - 12 + (s % 4 === 2 ? 12 : 0)), this.nextTime, spb * 1.8, 'sawtooth', 0.1, 900, false);
      // pad on bar start
      if (s === 0) for (const iv of [0, st.scale[2] ?? 4, 7, 12]) this._note(mtof(chordRoot + 12 + iv), this.nextTime, spb * 15, 'sawtooth', 0.025, 1400);
      // arpeggio lead
      if (s % 2 === 0 && this.seed() < 0.75) { const deg = st.scale[Math.floor(this.seed() * st.scale.length)]; this._note(mtof(chordRoot + 24 + deg), this.nextTime, spb * 1.5, 'square', 0.03, 3000); }
      this.nextTime += spb; this.step++;
    }
  }
}
