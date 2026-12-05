import * as THREE from 'three';
import { AnimState } from '../entities/Characters.js';
import { Ragdoll } from '../entities/Ragdoll.js';
import { Helicopter } from '../entities/MilitaryVehicles.js';
import { BASE, GATE, TOWERS, HELIPADS, inBase } from '../world/MilitaryBase.js';
import { GROUP, groups } from '../physics/Physics.js';
import { applyArmPose, placePistol, rayCapsule } from './Combat.js';
import { clamp, dampAngle, angleDiff, rng } from '../core/utils.js';

/** Alert levels of the restricted zone. */
export const LEVELS = ['', 'WARNUNG', 'VERFOLGUNG', 'ANGRIFF'];
const WARN_S = 9;      // a trespasser has this long to turn back before the soldiers pursue
const PURSUE_S = 22;   // ... and this long in pursuit before they open fire with everything
const SIGHT = 130;     // soldiers see this far by day (half at night outside the flood lights)
const MAX_REINF = 6;

const Y = BASE.y;
const PATROLS = [
  [[-1320, -722], [-1232, -722], [-1232, -812], [-1320, -812]],
  [[-1414, -946], [-1252, -946], [-1252, -1042], [-1414, -1042]],
  [[-1209, -770], [-1209, -1245], [-1215, -1245], [-1215, -770]],
  [[-1430, -1203], [-1348, -1203], [-1348, -1306], [-1430, -1306]],
];
const BARRACK_DOORS = [[-1391, -1281], [-1391, -1246], [-1391, -1211]];

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();

/**
 * Soldiers of Fort Solana (guards at the gate and in the towers, patrols, reinforcements from the barracks) and
 * the restricted zone: whoever is inside without a military pass or outside their shift gets an alert level that
 * rises from a warning over pursuit to an attack by soldiers, tanks and gunships. Leaving the compound and
 * staying out of sight long enough lowers it again.
 */
export class Garrison {
  constructor(military) {
    this.m = military; this.game = military.game;
    this.level = 0; this.inside = 0; this.unseen = 0; this.levelT = 0;
    this.soldiers = []; this.r = rng(4242); this.gunships = []; this.aiTanks = new Set();
    this._seeT = 0; this._warned = 0; this._gateT = 0;
    // HUD indicator under the police stars
    const el = document.createElement('div'); el.className = 'milalert'; el.style.display = 'none';
    el.innerHTML = '<b>MILITÄR</b><span><i></i><i></i><i></i></span><em></em>';
    const tr = document.querySelector('#hud .tr'); (tr?.querySelector('.stars') || tr)?.after(el);
    this.el = el; this._shown = -1;
  }

  // ------------------------------------------------------------------ soldiers
  /** Guards and patrols (created a few per frame once the base is there). */
  _plan() {
    const plan = [];
    for (const s of [-1, 1]) plan.push({ role: 'gate', x: GATE.x + s * 8.5, z: GATE.z - 3.5, h: 0 });
    for (const t of TOWERS) plan.push({ role: 'tower', x: t.x, z: t.z, y: Y + t.deck + 0.13, h: Math.atan2(t.x - (BASE.x0 + BASE.x1) / 2, t.z - (BASE.z0 + BASE.z1) / 2) });
    PATROLS.forEach((p, i) => plan.push({ role: 'patrol', x: p[0][0], z: p[0][1], h: 0, path: p, wp: 1 }));
    PATROLS.forEach((p, i) => plan.push({ role: 'patrol', x: p[2][0], z: p[2][1], h: 0, path: p, wp: 3 }));
    return plan;
  }
  _create(spec) {
    const g = this.game, lib = g.characters;
    if (!lib.models.officer) return null;
    const c = lib.create('officer', { seed: 77 + this.soldiers.length, variation: false });
    g.engine.scene.add(c.root);
    const rifle = this.m.rifle ? this.m.rifle.clone() : new THREE.Group(); g.engine.scene.add(rifle);
    const s = {
      ...spec, char: c, anim: new AnimState(c), rifle, muzzle: rifle.getObjectByName('muzzle'),
      pos: new THREE.Vector3(spec.x, spec.y ?? Y, spec.z), heading: spec.h, hp: 100, home: { ...spec },
      state: 'idle', fireT: 1 + this.r() * 2, burst: 0, sees: false, lastSeen: null, avoidT: 0, blockT: 0, aimK: 0, deadT: 0, ragdoll: null,
    };
    s.anim.play('idle', 0);
    this.soldiers.push(s); return s;
  }
  _populate() {
    if (!this._plan_) this._plan_ = this._plan();
    if (this.soldiers.length < this._plan_.length) this._create(this._plan_[this.soldiers.length]);
  }
  /** Everybody back to their post (alert over, player far away). */
  _reset() {
    for (const s of [...this.soldiers]) {
      if (s.role === 'reinf') { this._remove(s); continue; }
      if (s.ragdoll) { s.ragdoll.dispose(); s.ragdoll = null; s.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); }); s.anim.current = null; }
      Object.assign(s, { hp: 100, state: 'idle', heading: s.home.h, wp: s.home.wp, lastSeen: null, aimK: 0, deadT: 0 });
      s.pos.set(s.home.x, s.home.y ?? Y, s.home.z); s.char.root.visible = true; s.anim.play('idle', 0);
    }
  }
  _remove(s) {
    if (s.ragdoll) s.ragdoll.dispose();
    s.char.root.removeFromParent(); s.rifle.removeFromParent();
    this.soldiers.splice(this.soldiers.indexOf(s), 1);
  }

  /** Nearest soldier capsule along a ray (for every weapon). */
  trace(start, dir, maxT) {
    let best = null;
    for (const s of this.soldiers) {
      if (s.hp <= 0 || !s.char.root.visible) continue;
      const t = rayCapsule(start, dir, s.pos.x, s.pos.y + 0.15, s.pos.y + 1.7, s.pos.z, 0.38);
      if (t < (best ? best.t : maxT)) best = { t, kind: 'soldier', soldier: s };
    }
    for (const h of this.gunships) {
      if (h.crashed) continue;
      _v.copy(h.position).setY(h.position.y + 2.2).sub(start); const t = _v.dot(dir);
      if (t > 0 && t < (best ? best.t : maxT) && _v.lengthSq() - t * t < 3.2 * 3.2) best = { t, kind: 'gunship', heli: h };
    }
    return best;
  }
  hurt(s, dmg, dir, byPlayer) {
    if (s.hp <= 0) return;
    s.hp -= dmg;
    if (byPlayer) this.raise(3, s.hp <= 0 ? 'Soldat getötet' : 'Angriff auf einen Soldaten');
    if (s.hp > 0) { s.lastSeen = this._target().clone(); return; }
    // down: ragdoll in the direction of the hit
    const g = this.game; s.char.root.updateMatrixWorld(true);
    s.ragdoll = new Ragdoll(g.physics, s.char, { x: dir.x * 5, y: 2, z: dir.z * 5 }); s.deadT = 0; s.rifle.visible = false;
    g.audio.play('thud');
  }
  hurtGunship(h, dmg, byPlayer) { h.hurt(dmg); if (byPlayer) this.raise(3, 'Angriff auf einen Hubschrauber'); }
  /** Explosions: soldiers and gunships in the radius. */
  blast(pos, R, own) {
    for (const s of this.soldiers) {
      if (s.hp <= 0) continue;
      const d = s.pos.distanceTo(pos); if (d > R) continue;
      _d.subVectors(s.pos, pos).setY(0).normalize();
      this.hurt(s, 160 * (1 - d / R) + 20, _d, own);
    }
    for (const h of this.gunships) if (h.position.distanceTo(pos) < R * 1.4) this.hurtGunship(h, 120 * (1 - h.position.distanceTo(pos) / (R * 1.4)), own);
    if (own && inBase(pos.x, pos.z, 40)) this.raise(3, 'Explosion auf dem Stützpunkt');
  }

  // ------------------------------------------------------------------ alert
  /** Where the soldiers aim: the player (or the vehicle / aircraft they are in). */
  _target() {
    const g = this.game, p = g.player;
    if (g.plane) return _t.copy(g.plane.position);
    if (p.vehicle) return _t.copy(p.vehicle.position).setY(p.vehicle.position.y + 0.6);
    return _t.set(p.position.x, p.position.y + 1.2, p.position.z);
  }
  raise(level, why = '') {
    const g = this.game;
    if (g.policeEnabled === false && level > 0) return; // admin switched the law off
    if (level <= this.level) { this.unseen = 0; return; }
    this.level = level; this.levelT = 0; this.unseen = 0;
    const txt = ['', '<b>WARNUNG – Militärischer Sicherheitsbereich!</b><br>Verlasse sofort das Gelände.', '<b>VERFOLGUNG</b> – die Wachen jagen dich.', '<b>ANGRIFF</b> – Soldaten, Panzer und Hubschrauber greifen an!'][level];
    g.hud.notify(txt + (why ? '<br>' + why : ''), 5000);
    g.audio.play(level >= 2 ? 'alarm' : 'ui');
  }
  clear(msg = '') {
    if (!this.level) return;
    this.level = 0; this.levelT = 0; this.unseen = 0;
    for (const v of this.aiTanks) this._releaseTank(v);
    for (const h of this.gunships) h.leave = true;
    if (msg) this.game.hud.notify(msg);
  }
  /** Player died / was arrested / respawned elsewhere. */
  onPlayerDown() { this.clear(); }

  update(dt) {
    const g = this.game, m = this.m, p = g.player;
    if (!m.base) return;
    const tgt = this._target().clone();
    const dBase = Math.hypot(Math.max(BASE.x0 - tgt.x, 0, tgt.x - BASE.x1), Math.max(BASE.z0 - tgt.z, 0, tgt.z - BASE.z1));
    const near = dBase < 450;
    this._dBase = dBase;
    if (near) this._populate();
    // ---- zone: inside the fence (or flying low over it) without being allowed to
    const inZone = !p.dead && dBase === 0 && tgt.y < BASE.y + 150;
    const allowed = m.authorized();
    if (inZone && !allowed) {
      this.inside += dt;
      if (this.level === 0) this.raise(1, `Kein Militärpass${m.jobs?.job ? ' und keine Schicht' : ''} – ${WARN_S} Sekunden, dann wird verfolgt.`);
      if (this.level === 1 && this.inside > WARN_S) this.raise(2, 'Unbefugter auf dem Gelände');
      if (this.level === 2 && this.inside > WARN_S + PURSUE_S) this.raise(3, 'Unbefugter verlässt das Gelände nicht');
    } else this.inside = Math.max(0, this.inside - dt * 0.5);
    // ---- seen by anyone? (decay only when out of the compound and out of sight)
    this._seeT -= dt;
    if (this._seeT <= 0) {
      this._seeT = 0.25;
      this.seen = false;
      for (const s of this.soldiers) { s.sees = s.hp > 0 && this._sees(s, tgt); if (s.sees) { this.seen = true; s.lastSeen = tgt.clone(); } }
      for (const h of this.gunships) if (!h.crashed && !h.leave && h.position.distanceTo(tgt) < 320) this.seen = true;
      for (const v of this.aiTanks) if (v.position.distanceTo(tgt) < 160) this.seen = true;
    }
    if (this.level > 0) {
      this.levelT += dt;
      if (this.seen || inZone) this.unseen = 0; else this.unseen += dt;
      if (this.unseen > 10 + this.level * 7) {
        this.level--; this.unseen = 0;
        if (!this.level) this.clear('<b>Das Militär hat die Suche eingestellt.</b>');
        else g.hud.notify(`Militär-Fahndung sinkt: ${LEVELS[this.level]}`);
      }
      // a level-1 trespasser who leaves in time is let go
      if (this.level === 1 && !inZone && this.inside <= 0.01 && this.levelT > 3) this.clear('Du hast den Sicherheitsbereich verlassen.');
    }
    // ---- gate guards warn people walking up without a pass
    this._gateT -= dt;
    if (!allowed && this.level === 0 && this._gateT <= 0 && Math.hypot(tgt.x - GATE.x, tgt.z - GATE.z) < 22) { this._gateT = 30; g.hud.notify('<b>Wache:</b> „Halt! Zutritt nur mit Militärpass oder zur Schicht.“<br>Bewerben kannst du dich hier bei mir (<kbd>E</kbd>) oder im Rekrutierungsbüro links vor dem Tor (grüner Marker).', 6000); }
    // ---- soldiers
    // far away and calm: nobody is looking, the garrison sleeps (no per-frame work)
    const cam = g.engine.camera.position;
    if (near || this.level) for (const s of [...this.soldiers]) this._soldier(s, dt, tgt, cam);
    else if (this._awake) { this._awake = false; for (const s of this.soldiers) if (!s.ragdoll) { s.char.root.visible = false; s.rifle.visible = false; } }
    if (near || this.level) this._awake = true;
    // ---- vehicles join at level 3
    if (this.level >= 3) {
      if (dBase < 600 && this.gunships.filter((h) => !h.leave).length < 1 && (this._heliT = (this._heliT ?? 6) - dt) <= 0) { this._heliT = 40; this._spawnGunship(); }
      if (this.aiTanks.size < 1 && dBase < 320) { const v = this._pickTank(tgt); if (v) { v.phys.body.wakeUp(); v.driver = 'npc'; v.milAI = { fireT: 4, stuck: 0, rev: 0 }; this.aiTanks.add(v); } }
      if ((this._reinfT = (this._reinfT ?? 2) - dt) <= 0 && dBase < 200) { this._reinfT = 9; this._reinforce(); }
    } else if (this.level === 2 && (this._reinfT = (this._reinfT ?? 4) - dt) <= 0 && dBase < 120) { this._reinfT = 14; this._reinforce(); }
    for (const v of [...this.aiTanks]) this._tankAI(v, dt, tgt);
    for (const h of [...this.gunships]) this._gunshipAI(h, dt, tgt);
    // ---- back to normal when it is over and the player is far away
    if (this.level || this.soldiers.some((s) => s.hp < 100)) this._dirty = true;
    if (this._dirty && !this.level && !near) { this._dirty = false; this._reset(); this._awake = true; }
    this._hud();
  }

  _hud() {
    const l = this.level;
    if (this._shown === l) return;
    this._shown = l;
    this.el.style.display = l ? '' : 'none';
    this.el.className = 'milalert l' + l;
    this.el.querySelector('em').textContent = LEVELS[l];
    this.el.querySelectorAll('i').forEach((e, i) => e.classList.toggle('on', i < l));
  }

  _sees(s, tgt) {
    const g = this.game;
    const d = s.pos.distanceTo(tgt);
    const lit = g.sky.nightFactor < 0.5 || inBase(tgt.x, tgt.z, 0) || g.plane;
    const range = (s.role === 'tower' ? 1.3 : 1) * SIGHT * (lit ? 1 : 0.5);
    if (d > range) return false;
    _v.set(s.pos.x, s.pos.y + 1.6, s.pos.z); _d.subVectors(tgt, _v); const L = _d.length(); _d.divideScalar(L);
    const ex = g.player.vehicle?.body;
    const h = g.physics.raycast(_v, _d, L - 1.2, groups(0xffff, GROUP.STATIC), ex);
    return !h;
  }

  _soldier(s, dt, tgt, cam) {
    const g = this.game, c = s.char;
    const dc = s.pos.distanceTo(cam);
    const vis = dc < 280;
    if (c.root.visible !== vis && !s.ragdoll) c.root.visible = vis;
    if (s.ragdoll) {
      s.deadT += dt;
      if (dc < 200) s.ragdoll.update(dt);
      if (s.deadT > 30) { if (s.role === 'reinf') { this._remove(s); return; } s.ragdoll.dispose(); s.ragdoll = null; c.root.visible = false; }
      return;
    }
    if (s.hp <= 0) { c.root.visible = false; s.rifle.visible = false; return; }
    const lvl = this.level, d = s.pos.distanceTo(tgt);
    let move = 0, want = s.heading, aim = 0;
    const toT = Math.atan2(tgt.x - s.pos.x, tgt.z - s.pos.z);
    if (lvl >= 2 && (s.sees || s.lastSeen)) {
      // combat: hold and shoot when seeing the target, otherwise close in to the last known position
      const goal = s.sees ? tgt : s.lastSeen;
      want = Math.atan2(goal.x - s.pos.x, goal.z - s.pos.z);
      if (s.sees && d < (s.role === 'tower' ? 160 : 95)) { aim = 1; s.state = 'fire'; }
      else if (s.role !== 'tower') { move = 5.2; s.state = 'chase'; if (!s.sees && Math.hypot(goal.x - s.pos.x, goal.z - s.pos.z) < 3) s.lastSeen = null; }
    } else if (lvl === 1 && s.sees && d < 90) { want = toT; aim = 0.5; s.state = 'warn'; }
    else if (s.role === 'patrol') {
      s.state = 'patrol';
      const w = s.path[s.wp]; want = Math.atan2(w[0] - s.pos.x, w[1] - s.pos.z); move = 1.45;
      if (Math.hypot(w[0] - s.pos.x, w[1] - s.pos.z) < 1.2) s.wp = (s.wp + 1) % s.path.length;
    } else if (s.role === 'reinf' && !s.lastSeen && lvl === 0) { s.state = 'idle'; }
    else { s.state = 'idle'; want = s.home.h; }
    // obstacle avoidance (buildings, vehicles): sidestep for a moment
    if (move > 0) {
      s.blockT -= dt;
      if (s.blockT <= 0) {
        s.blockT = 0.3;
        _v.set(s.pos.x, s.pos.y + 1, s.pos.z); _d.set(Math.sin(s.heading), 0, Math.cos(s.heading));
        if (g.physics.raycast(_v, _d, 1.6, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE))) s.avoidT = 0.9;
      }
      if (s.avoidT > 0) { s.avoidT -= dt; want = s.heading + 1.3; }
    }
    s.heading = dampAngle(s.heading, want, move > 3 ? 8 : 5, dt);
    if (move > 0) {
      const nx = s.pos.x + Math.sin(s.heading) * move * dt, nz = s.pos.z + Math.cos(s.heading) * move * dt;
      // soldiers stay on the compound (and the forecourt in front of the gate)
      if (inBase(nx, nz, -1.5) || (Math.abs(nx - GATE.x) < 50 && nz < -575 && nz > BASE.z1 - 2)) { s.pos.x = nx; s.pos.z = nz; } else s.lastSeen = null;
      if (s.role !== 'tower') s.pos.y = inBase(s.pos.x, s.pos.z) ? Y : Y * Math.min(1, Math.max(0, (s.pos.z + 572) / (BASE.z1 + 572)));
    }
    // shooting: short bursts; accuracy drops with distance and a fast target
    s.fireT -= dt;
    if (aim >= 1 && s.fireT <= 0 && Math.abs(angleDiff(s.heading, toT)) < 0.35) {
      s.burst = s.burst > 0 ? s.burst - 1 : 2;
      s.fireT = s.burst > 0 ? 0.13 : 1.1 + this.r() * 1.3;
      this._shoot(s, tgt, d);
    }
    if (!vis) return;
    // animation + rifle
    const anim = move > 3 ? 'run' : move > 0 ? 'walk' : 'idle';
    s.anim.play(anim, 0.25, move > 3 ? 1.05 : 1);
    if (dc < 120 || (s._skip = ((s._skip || 0) + 1) % 3) === 0) c.mixer.update(dc < 120 ? dt : dt * 3);
    c.root.position.copy(s.pos); c.root.rotation.y = s.heading;
    s.aimK += ((aim > 0 && move === 0 ? aim : 0) - s.aimK) * Math.min(1, dt * 8);
    let aimDir = null;
    if (s.aimK > 0.05 && dc < 150) {
      aimDir = _d.set(tgt.x - s.pos.x, tgt.y - (s.pos.y + 1.45), tgt.z - s.pos.z).normalize().clone();
      c.root.updateMatrixWorld(true);
      applyArmPose(c, { aim: s.aimK, aimDir });
    }
    if (dc < 150) placePistol(s.rifle, c, true, s.aimK > 0.5 ? aimDir : null); else s.rifle.visible = false;
  }

  _shoot(s, tgt, d) {
    const g = this.game;
    const err = (0.25 + d / 45) * (this.level >= 3 ? 0.8 : 1.3) * ((g.player.speed || g.player.vehicle?.speed || 0) > 5 ? 1.8 : 1);
    _t.copy(tgt).add(_v.set((this.r() - 0.5) * err, (this.r() - 0.5) * err, (this.r() - 0.5) * err));
    let from;
    if (s.muzzle && s.rifle.visible) { from = s.muzzle.getWorldPosition(new THREE.Vector3()); } else from = new THREE.Vector3(s.pos.x, s.pos.y + 1.45, s.pos.z);
    this.m.fireGun(from, _t.sub(from).normalize(), { npc: true, dmg: this.level >= 3 ? 10 : 4 });
  }

  _reinforce() {
    if (this.soldiers.filter((s) => s.role === 'reinf' && s.hp > 0).length >= MAX_REINF) return;
    const dr = BARRACK_DOORS[Math.floor(this.r() * BARRACK_DOORS.length)];
    const s = this._create({ role: 'reinf', x: dr[0] + (this.r() - 0.5) * 2, z: dr[1] + 9, h: 0 });
    if (s) s.lastSeen = this._target().clone();
  }

  // ------------------------------------------------------------------ tanks + gunships
  _pickTank(tgt) {
    const g = this.game; let best = null, bd = 1e9;
    for (const v of this.m.tanks) {
      if (v === g.player.vehicle || v.phys.health <= 0 || this.aiTanks.has(v)) continue;
      const d = v.position.distanceTo(tgt); if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  _releaseTank(v) { v.driver = null; v.milAI = null; v.setInput(0, 1, 0, 1); this.aiTanks.delete(v); }
  _tankAI(v, dt, tgt) {
    const g = this.game, ai = v.milAI;
    if (!ai || v.phys.health <= 0 || v === g.player.vehicle || this.level < 3) { this._releaseTank(v); return; }
    const d = Math.hypot(tgt.x - v.position.x, tgt.z - v.position.z);
    // drive towards the target until in firing range with a clear line, then stop and shoot
    const f = v.forward(_d); f.y = 0; f.normalize();
    const ang = Math.atan2((tgt.x - v.position.x) * -f.z + (tgt.z - v.position.z) * f.x, (tgt.x - v.position.x) * f.x + (tgt.z - v.position.z) * f.z);
    const muz = v.tank.muzzle.getWorldPosition(new THREE.Vector3());
    _d.subVectors(tgt, muz); const L = _d.length(); _d.divideScalar(L);
    const clear = !g.physics.raycast(muz, _d, L - 2, groups(0xffff, GROUP.STATIC), v.body);
    const leash = inBase(v.position.x, v.position.z, 260);
    let thr = 0, brk = 0, steer = 0;
    if ((!clear || d > 120) && leash) { thr = Math.abs(ang) > 1.2 ? 0 : 0.8; steer = clamp(ang * 1.8, -1, 1); } // ang > 0: target to the right (steer > 0 = right)
    else brk = 1;
    ai.stuck = thr > 0.5 && v.speed < 0.8 ? ai.stuck + dt : 0;
    if (ai.stuck > 2) { ai.rev = 1.6; ai.stuck = 0; }
    if (ai.rev > 0) { ai.rev -= dt; thr = 0; brk = 1; steer = -steer; }
    v.setInput(thr, brk, steer, 0);
    const onTarget = this.m._aimTurret(v, tgt, dt, 0.8);
    ai.fireT -= dt;
    if (ai.fireT <= 0 && onTarget && clear && d < 420) {
      ai.fireT = 5.5 + this.r() * 2.5;
      v.tank.muzzle.getWorldPosition(_v); _d.set(0, 0, 1).transformDirection(v.tank.gun.matrixWorld);
      this.m.fireShell(_v.clone(), _d.clone(), { exclude: v.body, npc: true, shooter: v });
    }
  }
  _spawnGunship() {
    const g = this.game, hp = HELIPADS[0];
    const h = new Helicopter(g, { x: hp.x, y: Y + 40, z: hp.z }, Math.PI, { ai: true });
    h.rotor = 1; h.onGround = false; h.fireT = 2; h.burst = 0; h.orbit = this.r() * 6.28; h.health = 140;
    this.gunships.push(h);
    g.hud.notify('<b>Kampfhubschrauber im Anflug!</b>');
  }
  _gunshipAI(h, dt, tgt) {
    const g = this.game;
    if (h.crashed) {
      // falls out of the sky and explodes on impact
      h.vel.y -= 14 * dt; h.position.addScaledVector(h.vel, dt); h.yaw += dt * 3; h._sync(); h.mesh.userData.spin(dt, 0.5);
      if (h.position.y <= h._ground() + 0.5) { g.grenades.explode(h.position.clone().setY(h.position.y + 0.5), false, { police: false }); h.dispose(); this.gunships.splice(this.gunships.indexOf(h), 1); g.hud.notify('Kampfhubschrauber abgeschossen!'); }
      return;
    }
    // the gunship guards the base area – far out in the city it breaks off
    if (this._dBase > 800) h.leave = true;
    if (h.leave || this.level < 3) {
      h.leave = true;
      h.update(dt, { fwd: 1, turn: 0, lift: h.position.y < 120 ? 1 : 0 });
      if (h.position.distanceTo(g.engine.camera.position) > 900 || h.crashed) { h.dispose(); this.gunships.splice(this.gunships.indexOf(h), 1); }
      return;
    }
    // circle the target at ~70 m, 35 m above it, nose towards it
    h.orbit += dt * 0.18;
    const gx = tgt.x + Math.cos(h.orbit) * 70, gz = tgt.z + Math.sin(h.orbit) * 70, gy = Math.max(tgt.y, h.groundY) + 35;
    const dx = gx - h.position.x, dz = gz - h.position.z, dist = Math.hypot(dx, dz);
    const toT = Math.atan2(tgt.x - h.position.x, tgt.z - h.position.z);
    const yawErr = angleDiff(h.yaw, dist > 120 ? Math.atan2(dx, dz) : toT);
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const along = (dx * fx + dz * fz) / Math.max(dist, 1), side = (dx * -fz + dz * fx) / Math.max(dist, 1);
    h.update(dt, { fwd: clamp(along * Math.min(1, dist / 40), -1, 1), turn: clamp(-yawErr * 1.6, -1, 1), lift: clamp((gy - h.position.y) / 10, -1, 1), side: clamp(-side * Math.min(1, dist / 40), -1, 1) });
    if (h.crashed) return;
    // chin gun: bursts when the target is in front and visible
    h.aimAt(tgt);
    h.fireT -= dt;
    const d = h.position.distanceTo(tgt);
    if (h.fireT <= 0 && d < 260 && Math.abs(angleDiff(h.yaw, toT)) < 0.7) {
      h.mesh.userData.muzzle.getWorldPosition(_v);
      _d.subVectors(tgt, _v); const L = _d.length(); _d.divideScalar(L);
      if (!g.physics.raycast(_v, _d, L - 2, groups(0xffff, GROUP.STATIC))) {
        h.burst = h.burst > 0 ? h.burst - 1 : 7;
        h.fireT = h.burst > 0 ? 0.11 : 2.4 + this.r() * 1.5;
        const err = 0.6 + d / 60; _t.copy(tgt).add(_v.clone().set((this.r() - 0.5) * err, (this.r() - 0.5) * err, (this.r() - 0.5) * err));
        h.mesh.userData.muzzle.getWorldPosition(_v);
        this.m.fireGun(_v.clone(), _t.sub(_v).normalize(), { npc: true, dmg: 9 });
      } else h.fireT = 0.5;
    }
  }
}
