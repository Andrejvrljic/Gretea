import * as THREE from 'three';
import { BASE, GATE, GATEHOUSE, RECRUIT, TOWERS, HELIPADS, inBase } from '../world/MilitaryBase.js';
import { CURB_H } from '../world/CityLayout.js';
import { rng, formatMoney } from '../core/utils.js';

/**
 * Jobs at Fort Solana. Each job has three fixed shifts per day (game time). During the shift the player may move
 * freely on the compound and use its vehicles; finishing the shift's duties pays. After three completed shifts
 * the player is hired permanently and gets the military pass (entry at any time) – or earns it right away with
 * the "Geheimauftrag" mission (bring a sealed case from the city to the Kommandantur).
 */
export const JOBS = {
  wache: { name: 'Wache', pay: 600, shifts: [[6, 12], [14, 20], [22, 28]], desc: 'Kontrollgang: Tor, Wachtürme und Kommandantur abgehen.' },
  mechaniker: { name: 'Mechaniker', pay: 800, shifts: [[8, 14], [16, 22], [0, 6]], desc: 'Wartung an Panzern, Hubschraubern und Jets (je <kbd>E</kbd> halten).' },
  pilot: { name: 'Pilot', pay: 1200, shifts: [[10, 16], [18, 24], [2, 8]], desc: 'Patrouillenflug durch die Wegpunkte, danach auf dem Stützpunkt landen.' },
};
/** Game hours until the job's next shift starts (0 while one is running). */
export function hoursToShift(job, hour) {
  if (shiftAt(job, hour) >= 0) return 0;
  let best = 99;
  for (const [a] of JOBS[job].shifts) { const d = ((a - hour) % 24 + 24) % 24; if (d < best) best = d; }
  return best;
}
const realMin = (h) => Math.max(1, Math.round(h * 2)); // 1 game hour = 2 real minutes
const HQ_DOOR = { x: -1276, z: -686 };
const SHIFTS_FOR_PASS = 3;
const hh = (h) => `${String(Math.floor(h % 24)).padStart(2, '0')}:00`;

/** Index of the job's shift running at `hour` (or -1). */
export function shiftAt(job, hour) {
  const j = JOBS[job]; if (!j) return -1;
  return j.shifts.findIndex(([a, b]) => (hour >= a && hour < b) || (hour + 24 >= a && hour + 24 < b));
}

export class MilitaryJobs {
  constructor(military) {
    this.m = military; this.game = military.game; this.r = rng(7331);
    this.shift = null; this.markers = []; this._lastHour = null; this.holdT = 0; this.secret = null;
  }
  get st() { const s = this.game.state; if (!s.military || typeof s.military !== 'object') s.military = {}; return s.military; }
  get job() { return this.st.job || null; }
  get pass() { return !!this.st.pass; }
  /** On duty right now (job + its shift is running). */
  get onShift() { return !!this.job && shiftAt(this.job, this.game.sky.hour) >= 0; }
  /** May be on the compound / use its vehicles. */
  authorized() { return this.pass || this.onShift || this.secret?.stage === 2; }

  // ------------------------------------------------------------------ recruiting office
  _atOffice() {
    const p = this.game.player.position;
    if (Math.hypot(p.x - RECRUIT.door.x, p.z - (RECRUIT.door.z + 1)) < 4) return true;
    if (Math.abs(p.x - RECRUIT.x) < 6 && Math.abs(p.z - RECRUIT.z) < 2.3) return true; // inside the office
    // the gate guards take applications too (only while nobody is being hunted)
    const G = this.m.garrison; if (G.level) return false;
    return Math.hypot(p.x - GATE.x, p.z - (GATE.z + 2)) < 9 && G.soldiers.some((s) => s.role === 'gate' && s.hp > 0);
  }
  tryInteract() {
    const g = this.game;
    if (g.player.vehicle || g.plane) return false;
    if (this._atOffice()) { this.open(); return true; }
    return false;
  }
  hint() {
    const g = this.game;
    if (g.player.vehicle || g.plane) return null;
    if (this._atOffice()) return this.job || this.pass ? '<kbd>E</kbd> Rekrutierungsbüro · <b>Schichten &amp; Job</b>' : '<kbd>E</kbd> <b>Beim Militär arbeiten</b> · Bewerben';
    const t = this._mechTarget(); if (t) return `Halte <kbd>E</kbd> · Wartung <b>${t.name}</b> ${Math.round(this.holdT / 3 * 100)}%`;
    return null;
  }
  open() {
    const g = this.game;
    if (g.mode !== 'playing') return;
    g.mode = 'paused'; g.input.unlock(); g.touch?.show(false);
    this._esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.close(); } };
    addEventListener('keydown', this._esc, true);
    this._render(); g.audio.play('ui');
  }
  close() {
    const g = this.game;
    if (this._esc) { removeEventListener('keydown', this._esc, true); this._esc = null; }
    g.menu.closePanel(); if (g.mode === 'paused') g.resume();
  }
  _render() {
    const g = this.game, st = this.st, hour = g.sky.hour;
    const jobRows = Object.entries(JOBS).map(([k, j]) => {
      const cur = st.job === k, now = shiftAt(k, hour) >= 0;
      return `<div class="row shop-row"><label><b>${j.name}</b> · ${formatMoney(j.pay)} pro Schicht<br><small>Schichten ${j.shifts.map(([a, b]) => hh(a) + '–' + hh(b)).join(' und ')}${now ? ' · läuft gerade' : ''}<br>${j.desc}</small></label>
        <button class="btn${cur ? ' ghost' : ''}" data-job="${k}">${cur ? 'Kündigen' : 'Anheuern'}</button></div>`;
    }).join('');
    const passTxt = st.pass ? '<b style="color:#7cff9b">Militärpass: JA</b> – Zutritt jederzeit' : `Militärpass: nein · Schichten ${st.shifts || 0}/${SHIFTS_FOR_PASS} bis zur Einstellung`;
    const sec = st.pass ? '' : this.secret ? `<p class="shop-sub">Geheimauftrag läuft: ${this.secret.stage === 1 ? 'hole den Koffer (roter Marker)' : 'bring ihn zur Kommandantur'}.</p>`
      : `<h3>Auftrag</h3><div class="row shop-row"><label><b>Geheimauftrag</b> · Militärpass sofort<br><small>Hole einen versiegelten Koffer in der Stadt ab und bring ihn zur Kommandantur.</small></label><button class="btn" data-secret>Annehmen</button></div>`;
    const p = g.menu._panel(`<h2>Rekrutierungsbüro · Fort Solana</h2><p class="shop-sub">${passTxt}${st.job ? ` · Dein Job: <b>${JOBS[st.job].name}</b>` : ''} · Uhrzeit ${hh(hour)}</p>
      <p class="shop-note">Während deiner Schicht darfst du aufs Gelände und alle Fahrzeuge benutzen. Ohne Pass außerhalb der Schicht ist es Sperrzone.</p>
      <h3>Jobs</h3>${jobRows}${sec}`);
    p.classList.add('shop-panel');
    p.querySelector('[data-close]').addEventListener('click', () => this.close());
    p.querySelectorAll('[data-job]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.job;
      if (st.job === k) { st.job = null; this._endShift(false); g.hud.notify('Du hast bei Fort Solana gekündigt.'); }
      else { st.job = k; this._endShift(false); g.hud.notify(`<b>Eingestellt als ${JOBS[k].name}!</b><br>Schichten ${JOBS[k].shifts.map(([a, c]) => hh(a) + '–' + hh(c)).join(' und ')}. ${hoursToShift(k, g.sky.hour) ? `Nächste Schicht um ${hh(g.sky.hour + hoursToShift(k, g.sky.hour))} (in ca. ${realMin(hoursToShift(k, g.sky.hour))} Min.).` : '<b>Deine Schicht läuft schon!</b>'} Geh dann aufs Gelände – das Tor geht für dich auf.`, 9000); g.audio.play('mission'); }
      g.save(false); this._render();
    }));
    p.querySelector('[data-secret]')?.addEventListener('click', () => { this._startSecret(); this.close(); });
  }

  // ------------------------------------------------------------------ shifts
  _marker(x, z, color, y = BASE.y, r = 2.2) { const mk = this.game.missions._marker(x, z, r, color, 3, y); this.markers.push(mk); return mk; }
  _ring(x, y, z) {
    const mk = new THREE.Mesh(new THREE.TorusGeometry(14, 0.9, 10, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.2, 3.2), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    mk.position.set(x, y, z); this.game.missions.group.add(mk); this.markers.push(mk); return mk;
  }
  _clearMarkers() { for (const mk of this.markers) { mk.removeFromParent(); if (mk.geometry !== this.game.missions.markerGeo) mk.geometry.dispose(); mk.material.dispose(); } this.markers = []; }
  _startShift(idx) {
    const g = this.game, job = this.job, m = this.m;
    const key = `${job}-${idx}-${this.st.day || 0}`;
    if (this.st.doneKey === key) return; // this shift is already done
    const tasks = [];
    if (job === 'wache') {
      for (const [x, z] of [[GATEHOUSE.x - 6, GATEHOUSE.z], [TOWERS[0].x + 5, TOWERS[0].z - 4], [TOWERS[2].x + 5, TOWERS[2].z], [TOWERS[3].x - 5, TOWERS[3].z], [TOWERS[1].x - 5, TOWERS[1].z - 4], [HQ_DOOR.x, HQ_DOOR.z + 3]]) tasks.push({ x, z, name: 'Kontrollpunkt' });
    } else if (job === 'mechaniker') {
      const pick = [...m.tanks.slice(0, 2), ...m.parked.filter((c) => c.kind === 'heli').slice(0, 1), ...m.parked.filter((c) => c.kind === 'jet').slice(0, 1)];
      for (const v of pick) tasks.push({ obj: v, name: v.spec?.name || v.name, x: v.position.x, z: v.position.z });
    } else if (job === 'pilot') {
      const pts = [[-1260, 140, -1500], [-1600, 160, -900], [-1350, 120, -300], [-700, 150, -450], [-800, 130, -1100]];
      for (const [x, y, z] of pts) tasks.push({ x, y, z, ring: true, name: 'Wegpunkt' });
      tasks.push({ land: true, name: 'Landung auf dem Stützpunkt', x: HELIPADS[0].x, z: HELIPADS[0].z });
    }
    this.shift = { key, idx, tasks, i: 0 };
    this._showTask();
    g.hud.notify(`<b>Dienstbeginn: ${JOBS[job].name}</b><br>${JOBS[job].desc}`, 6000); g.audio.play('checkpoint');
  }
  _showTask() {
    this._clearMarkers();
    const s = this.shift, t = s?.tasks[s.i]; if (!t) return;
    if (t.ring) this._ring(t.x, t.y, t.z);
    else if (!t.land) this._marker(t.obj ? t.obj.position.x : t.x, t.obj ? t.obj.position.z : t.z, 0x8cff6a, BASE.y, t.obj ? 5 : 2.2);
    else this._marker(t.x, t.z, 0x8cff6a, BASE.y, 11);
  }
  _endShift(paid) {
    const g = this.game, s = this.shift;
    this._clearMarkers(); this.shift = null; this.holdT = 0;
    if (!this.game.missions.active) { g.hud.objective(''); }
    if (!paid || !s) return;
    const j = JOBS[this.job];
    this.st.doneKey = s.key; this.st.shifts = (this.st.shifts || 0) + 1;
    g.addMoney(j.pay); g.audio.play('mission');
    g.hud.big('Schicht erledigt', 'passed', `${j.name} · +${formatMoney(j.pay)}`, 3500);
    if (!this.st.pass && this.st.shifts >= SHIFTS_FOR_PASS) { this.st.pass = true; setTimeout(() => g.hud.big('Eingestellt!', 'passed', 'Du erhältst den Militärpass – Zutritt jederzeit', 4500), 3800); }
    g.save(false);
  }
  _mechTarget() {
    const s = this.shift, t = s?.tasks[s.i]; if (!t?.obj || this.job !== 'mechaniker') return null;
    const p = this.game.player.position, o = t.obj.position;
    return Math.hypot(p.x - o.x, p.z - o.z) < 7 ? t : null;
  }

  _nextAfterCurrent(hour) {
    const sh = JOBS[this.job].shifts, i = shiftAt(this.job, hour); const b = sh[i][1];
    return b + hoursToShift(this.job, b % 24);
  }

  // ------------------------------------------------------------------ "Geheimauftrag"
  _startSecret() {
    const g = this.game, b = g.city.layout.blocks;
    const blk = b[Math.floor(this.r() * b.length)];
    const x = blk.x0 + 2.4, z = blk.z0 + 2.4;
    this.secret = { stage: 1, x, z };
    this._clearSecretMarker();
    this.secretMk = g.missions._marker(x, z, 1.4, 0xff4040, 2.4, CURB_H);
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, 0.14), g.engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.35, metalness: 0.7 })));
    c.position.set(x, CURB_H + 0.2, z); c.castShadow = true; g.missions.group.add(c); this.secretCase = c;
    g.hud.notify('<b>Geheimauftrag</b><br>Hol den versiegelten Koffer (roter Marker auf der Karte).', 7000); g.audio.play('mission');
  }
  _clearSecretMarker() { this.secretMk?.removeFromParent(); this.secretCase?.removeFromParent(); this.secretMk = this.secretCase = null; }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const g = this.game, st = this.st, hour = g.sky.hour, p = g.player;
    // big green beacon at the recruiting office, visible from the road
    if (!this.officeMk) this.officeMk = g.missions._marker(RECRUIT.door.x, RECRUIT.door.z + 1.6, 2.2, 0x8cff6a, 4, 0);
    // first time near the base without a job: explain how to get one
    if (!this._told && !this.job && !this.pass && !p.dead && !g.plane) {
      const q = p.position, dg = Math.hypot(q.x - RECRUIT.door.x, q.z - RECRUIT.door.z);
      if (dg < 160) {
        this._told = true;
        g.hud.notify('<b>Fort Solana – Arbeit beim Militär</b><br>Geh zum <b style="color:#8cff6a">grünen Leuchtmarker</b> (Rekrutierungsbüro, links vor dem Tor) oder sprich die Torwache an und drück <kbd>E</kbd>. Ohne Job oder Militärpass ist das Gelände Sperrzone!', 11000);
      }
    }
    // day counter (one shift of each kind per day)
    if (this._lastHour != null && hour < this._lastHour - 12) st.day = (st.day || 0) + 1;
    this._lastHour = hour;
    const pos = g.plane ? g.plane.position : p.vehicle ? p.vehicle.position : p.position;
    // shift start / end
    const idx = this.job ? shiftAt(this.job, hour) : -1;
    if (this.shift && (idx !== this.shift.idx || p.dead)) { g.hud.notify('Schichtende – Aufgaben nicht erledigt, kein Lohn.'); this._endShift(false); }
    if (!this.shift && idx >= 0 && !p.dead && inBase(pos.x, pos.z, 30)) this._startShift(idx);
    const s = this.shift, t = s?.tasks[s.i];
    if (t) {
      if (!g.missions.active) g.hud.objective(`Schicht <em>${JOBS[this.job].name}</em> · ${t.name} (${s.i + 1}/${s.tasks.length}) · bis ${hh(JOBS[this.job].shifts[s.idx][1])}`);
      let done = false;
      if (t.ring) { done = !!g.plane && g.plane.position.distanceTo(_t.set(t.x, t.y, t.z)) < 16; for (const mk of this.markers) mk.rotation.y += dt; }
      else if (t.land) done = !!g.plane && g.plane.onGround && inBase(pos.x, pos.z) && g.plane.speed < 3;
      else if (t.obj) {
        if (this._mechTarget() && (g.input.down('KeyE')) && !p.vehicle) { this.holdT += dt; if (this.holdT >= 3) done = true; } else this.holdT = Math.max(0, this.holdT - dt);
        if (t.obj.phys) t.obj.phys.health = done ? 1000 : t.obj.phys.health;
        if (this.markers[0]) this.markers[0].position.set(t.obj.position.x, this.markers[0].position.y, t.obj.position.z);
      } else done = Math.hypot(pos.x - t.x, pos.z - t.z) < 3.5 && !g.plane;
      if (done) {
        s.i++; this.holdT = 0; g.audio.play('checkpoint');
        if (s.i >= s.tasks.length) this._endShift(true); else this._showTask();
      }
    }
    // hired, but no shift running: say when the next one starts (near the base)
    if (this.job && !this.shift && !g.missions.active && !this.secret) {
      const q = p.position, nearBase = inBase(q.x, q.z, 500);
      const wait = hoursToShift(this.job, hour);
      const txt = !nearBase ? '' : wait > 0 ? `Job <em>${JOBS[this.job].name}</em> · nächste Schicht ${hh(hour + wait)} (in ca. ${realMin(wait)} Min.)${this.pass ? '' : ' · bis dahin ist das Gelände Sperrzone'}`
        : st.doneKey === `${this.job}-${shiftAt(this.job, hour)}-${st.day || 0}` ? `Job <em>${JOBS[this.job].name}</em> · Schicht erledigt · nächste ${hh(this._nextAfterCurrent(hour))}` : `Job <em>${JOBS[this.job].name}</em> · Schicht läuft – geh aufs Gelände`;
      if (txt !== this._waitTxt) { this._waitTxt = txt; g.hud.objective(txt); }
    } else this._waitTxt = null;
    // secret mission
    const sc = this.secret;
    if (sc) {
      if (p.dead) { this.secret = null; this._clearSecretMarker(); g.hud.notify('Geheimauftrag gescheitert.'); }
      else if (sc.stage === 1 && Math.hypot(pos.x - sc.x, pos.z - sc.z) < 3) {
        sc.stage = 2; this._clearSecretMarker();
        this.secretMk = g.missions._marker(HQ_DOOR.x, HQ_DOOR.z + 2, 2.2, 0xff4040, 3, BASE.y);
        g.hud.notify('<b>Koffer aufgenommen.</b><br>Bring ihn zur Kommandantur in Fort Solana – die Wache weiß Bescheid.', 7000); g.audio.play('checkpoint');
      } else if (sc.stage === 2 && Math.hypot(pos.x - HQ_DOOR.x, pos.z - (HQ_DOOR.z + 2)) < 3.5 && !g.plane) {
        this.secret = null; this._clearSecretMarker(); st.pass = true; g.addMoney(1500); g.save(false);
        g.hud.big('Geheimauftrag erfüllt', 'passed', 'Militärpass erhalten · +$1.500', 4500); g.audio.play('mission');
      }
      if (this.secret && !g.missions.active && !t) g.hud.objective(sc.stage === 1 ? 'Geheimauftrag: hol den <em>Koffer</em> (roter Marker).' : 'Geheimauftrag: bring den Koffer zur <em>Kommandantur</em>.');
    }
    for (const mk of this.markers) if (mk.material) mk.material.opacity = 0.6 + 0.3 * Math.sin(g.engine.time * 3);
  }

  blips() {
    const out = [{ x: RECRUIT.door.x, z: RECRUIT.door.z, color: '#8cff6a', shape: 'square', size: 6, name: 'Rekrutierungsbüro' }];
    const t = this.shift?.tasks[this.shift.i];
    if (t) out.push({ x: t.obj ? t.obj.position.x : t.x, z: t.obj ? t.obj.position.z : t.z, color: '#8cff6a', size: 9, edge: true, name: t.name });
    if (this.secret) out.push(this.secret.stage === 1 ? { x: this.secret.x, z: this.secret.z, color: '#ff4040', size: 9, edge: true, name: 'Koffer' } : { x: HQ_DOOR.x, z: HQ_DOOR.z, color: '#ff4040', size: 9, edge: true, name: 'Kommandantur' });
    return out;
  }
}
const _t = new THREE.Vector3();
void GATE;
