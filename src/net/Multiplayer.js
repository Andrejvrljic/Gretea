import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';
import { AnimState, CHARACTER_DEFS } from '../entities/Characters.js';
import { VEHICLE_SPECS } from '../entities/VehiclePhysics.js';
import { makeCanvas, canvasTexture, clamp, lerp, angleDiff } from '../core/utils.js';
import { Player } from '../entities/Player.js';
import { applyArmPose, holdWeapon, pumpOffset } from '../gameplay/Combat.js';
import { GUNS, isGun } from '../gameplay/Weapons.js';
import { buildPlaneMesh } from '../entities/Airplane.js';
import { buildHeliMesh, buildJetMesh } from '../entities/MilitaryVehicles.js';
import { buildSubMesh } from '../gameplay/Submarines.js';
import { dressOfficer } from '../gameplay/Cops.js';
import { WEAPON } from '../gameplay/Weapons.js';

const SEND_HZ = 10;
const DELAY = 0.13;          // minimum interpolation delay (s); grows with the measured network/frame jitter (max. DELAY_MAX)
const DELAY_MAX = 0.45;
const TS_WRAP = 10000;       // the sender clock (s) runs modulo this (the relay only passes numbers < 1e5)
const F_BRAKE = 1, F_SIREN = 2, F_LIGHTS = 4, F_REVERSE = 8, F_AIM = 16;
export const SERVERS = [{ id: 'neon1', name: 'Neon 1' }, { id: 'neon2', name: 'Neon 2' }, { id: 'neon3', name: 'Neon 3' }];
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

function nameTag(text) {
  const c = makeCanvas(256, 64), g = c.getContext('2d');
  g.font = '700 30px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = Math.min(250, g.measureText(text).width + 28);
  g.fillStyle = 'rgba(10,6,20,0.72)'; g.beginPath(); g.roundRect((256 - w) / 2, 10, w, 44, 22); g.fill();
  g.fillStyle = '#ffffff'; g.fillText(text, 128, 33);
  const m = new THREE.SpriteMaterial({ map: canvasTexture(c, { mipmaps: false }), depthWrite: false, transparent: true, fog: false });
  const s = new THREE.Sprite(m); s.scale.set(1.6, 0.4, 1); s.renderOrder = 20;
  return s;
}

/** Head/tail/siren lights of a remote car from its state flags. */
function carLights(L, f, now, night) {
  const lit = (f & F_LIGHTS) || night > 0.4;
  L.head.color.setRGB(lit ? 12 : 0.85, lit ? 11.5 : 0.85, lit ? 10 : 0.8);
  const brake = f & F_BRAKE, tb = lit ? 1.4 : 0.35;
  L.tail.color.setRGB(brake ? 9 : tb, brake ? 0.2 : tb * 0.05, brake ? 0.15 : tb * 0.04);
  const ph = Math.floor(now * 6) % 2, sir = f & F_SIREN;
  L.sirenR?.color.setRGB(sir && ph ? 14 : 0.3, 0.05, 0.05); L.sirenB?.color.setRGB(0.05, 0.05, sir && !ph ? 14 : 0.3);
}

/** Builds a remote car (model + kinematic collider, so local cars and the player bump into it). */
function remoteCar(g, type, color, pos) {
  const spec = VEHICLE_SPECS[type]; if (!spec) return null;
  const model = g.vehicles.build(type, color);
  const root = new THREE.Group(); root.name = 'remote-' + type;
  const rideOffset = -(spec.wheelRadius + spec.susp.rest * 0.62 - 0.05);
  model.shell.position.y = rideOffset; root.add(model.shell);
  const wb = spec.wheelBase / 2, tr = spec.track / 2, wy = 0.05 - spec.susp.rest * 0.62;
  const wpos = [[tr, wy, wb], [-tr, wy, wb], [tr, wy, -wb], [-tr, wy, -wb]];
  model.wheels.forEach((w, i) => { w.position.set(...wpos[i]); root.add(w); });
  g.engine.scene.add(root);
  const W = g.physics.world;
  const body = W.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z));
  const [hx, hy, hz] = spec.halfExtents;
  W.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, hy * 0.6, 0).setCollisionGroups(groups(GROUP.VEHICLE, 0xffff)), body);
  return { type, color, model, root, body, spec };
}
function disposeRemoteCar(g, c) {
  c.root.removeFromParent();
  c.model.paint?.dispose(); c.model.lights?.material?.dispose();
  g.physics.world.removeRigidBody(c.body);
}

/**
 * A police car that chases another player (simulated on that player's device): everybody sees the same pursuit.
 * Played back on the sender's time line like the players themselves (push / _sample are shared with Remote).
 */
class PoliceGhost {
  constructor(mp) { this.mp = mp; this.buf = []; this.delay = this.dTarget = DELAY; this.jit = 0; this.off = null; this.lastTs = null; this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.speed = 0; this.siren = false; this.car = null; this.spin = 0; this.seen = 0; }
  update(dt, now, camPos) {
    this.delay += clamp(this.dTarget - this.delay, -0.25 * dt, 0.35 * dt);
    const s = this._sample(now); if (!s) return;
    const g = this.mp.game;
    if (!this.car) this.car = remoteCar(g, 'police', 0x0d0d10, s);
    const c = this.car; if (!c) return;
    const prev = this.pos.clone(); this.pos.set(s.x, s.y, s.z); this.vel.copy(this.pos).sub(prev).divideScalar(Math.max(dt, 1e-3));
    this.speed = s.sp || 0; this.siren = !!(s.f & F_SIREN);
    c.root.position.copy(this.pos); if (s.q) c.root.quaternion.fromArray(s.q);
    c.body.setNextKinematicTranslation(this.pos); c.body.setNextKinematicRotation(c.root.quaternion);
    this.spin += (this.speed / c.spec.wheelRadius) * dt * (s.f & F_REVERSE ? -1 : 1);
    c.model.wheels.forEach((w) => { _e.set(this.spin, 0, 0, 'YXZ'); w.quaternion.setFromEuler(_e); });
    carLights(c.model.lights, s.f, now, g.sky.nightFactor);
    c.root.visible = this.pos.distanceTo(camPos) < 520;
  }
  get asVehicle() {
    if (!this.car) return null;
    const self = this, c = this.car;
    return { position: this.pos, spec: c.spec, root: c.root, siren: this.siren, police: true, get speed() { return self.speed; },
      forward: (out = new THREE.Vector3()) => out.set(0, 0, 1).applyQuaternion(c.root.quaternion),
      body: { linvel: () => ({ x: self.vel.x, y: self.vel.y, z: self.vel.z }) } };
  }
  dispose() { if (this.car) disposeRemoteCar(this.mp.game, this.car); this.car = null; }
}

/**
 * A police officer on foot in another player's pursuit (simulated on that player's device), same playback as above.
 * State: 0 standing, 1 walking, 2 running, 3 aiming, 4 down; armed = pistol drawn.
 */
const COP_KEYS = ['man_beard', 'man_casual', 'man_beard', 'woman_casual'];
class OfficerGhost {
  constructor(mp, id) { this.mp = mp; this.id = id; this.buf = []; this.delay = this.dTarget = DELAY; this.jit = 0; this.off = null; this.lastTs = null; this.pos = new THREE.Vector3(); this.seen = 0; this.char = null; this.acc = 0; this.aimK = 0; }
  update(dt, now, camPos, suspect) {
    this.delay += clamp(this.dTarget - this.delay, -0.25 * dt, 0.35 * dt);
    const s = this._sample(now); if (!s) return;
    const g = this.mp.game, lib = g.characters;
    if (!this.char) {
      const key = COP_KEYS[this.id % COP_KEYS.length]; if (!lib.models[key]) return;
      this.char = dressOfficer(g, lib.create(key, { seed: 3100 + this.id * 17, variation: true }));
      this.anim = new AnimState(this.char); g.engine.scene.add(this.char.root);
      this.gun = g.combat.models.create(WEAPON.PISTOL); this.gun.visible = false; g.engine.scene.add(this.gun);
    }
    const c = this.char, last = this.buf[this.buf.length - 1], st = last?.st ?? 0, dc = this.pos.distanceTo(camPos);
    this.pos.set(s.x, s.y, s.z);
    c.root.visible = st !== 4 && dc < 170;
    if (!c.root.visible) { this.gun.visible = false; return; }
    c.root.position.copy(this.pos); c.root.rotation.y = s.h;
    this.anim.play(st === 2 ? 'run' : st === 1 ? 'walk' : 'idle', 0.25, st === 2 ? 1.05 : 1);
    this.acc += dt; if (this.acc >= (dc < 60 ? 0 : 1 / 30)) { c.mixer.update(this.acc); this.acc = 0; }
    this.aimK += ((st === 3 ? 1 : 0) - this.aimK) * Math.min(1, dt * 7);
    if (last?.armed && dc < 120) {
      c.root.updateMatrixWorld(true);
      const aimDir = suspect ? new THREE.Vector3(suspect.x - s.x, suspect.y + 1.2 - (s.y + 1.45), suspect.z - s.z).normalize() : new THREE.Vector3(Math.sin(s.h), 0, Math.cos(s.h));
      holdWeapon(c, this.gun, WEAPON.PISTOL, { aimK: this.aimK, aimDir, fwd: new THREE.Vector3(Math.sin(s.h), 0, Math.cos(s.h)), show: true });
    } else this.gun.visible = false;
  }
  dispose() { if (this.char) { this.char.root.removeFromParent(); this.gun.removeFromParent(); this.char = null; } }
}

/** A remote player: animated character on foot, or a (kinematic) car. */
class Remote {
  constructor(mp, id, name, charKey) {
    this.mp = mp; this.id = id; this.name = name; this.charKey = charKey;
    this.buf = []; this.delay = this.dTarget = DELAY; this.jit = 0; this.off = null; this.lastTs = null; this.pos = new THREE.Vector3(); this.heading = 0; this.speed = 0; this.vel = new THREE.Vector3();
    this.tag = nameTag(name); mp.game.engine.scene.add(this.tag);
    this.avatar = null; this.car = null; this.wheelSpin = 0;
  }

  _ensureAvatar() {
    const lib = this.mp.game.characters;
    const key = lib.models[this.charKey] ? this.charKey : 'man_beard';
    if (this.avatar && this.avatar.key === key) return;
    this._disposeAvatar();
    const c = lib.create(key, { seed: 5000 + this.id.charCodeAt(0), variation: false });
    Player.styleOutfit(c); // exactly the skin the other player sees on himself
    this.avatar = c; this.anim = new AnimState(c); this.anim.play('idle', 0);
    this.mp.game.engine.scene.add(c.root);
  }
  _disposeAvatar() { if (this.avatar) { this.avatar.root.removeFromParent(); this.avatar = null; } if (this.gun) this.gun.visible = false; }

  _ensureCar(type, color) {
    if (this.car && this.car.type === type) { if (this.car.color !== color && this.car.model.paint) { this.car.model.paint.color.set(color); this.car.color = color; } return; }
    this._disposeCar();
    this.car = remoteCar(this.mp.game, type, color, this.pos); // kinematic stand-in: local cars and the player collide with it
  }
  _disposeCar() {
    if (!this.car) return;
    disposeRemoteCar(this.mp.game, this.car);
    this.car = null;
  }

  /** The police cars chasing this player (their device simulates them): created, moved, removed as they report. */
  pushPolice(m, now) {
    const pol = this.pol || (this.pol = new Map()), seen = new Set();
    for (const c of Array.isArray(m.c) ? m.c : []) {
      if (!Array.isArray(c) || c.length < 10) continue;
      const [id, x, y, z, qx, qy, qz, qw, sp, f] = c;
      let gh = pol.get(id); if (!gh) { gh = new PoliceGhost(this.mp); pol.set(id, gh); }
      gh.push({ ts: m.ts, x, y, z, h: 0, q: [qx, qy, qz, qw], sp, f }, now); gh.seen = now; seen.add(id);
    }
    for (const [id, gh] of pol) if (!seen.has(id)) { gh.dispose(); pol.delete(id); }
    // officers on foot
    const cops = this.cops || (this.cops = new Map()), seenO = new Set();
    for (const o of Array.isArray(m.o) ? m.o : []) {
      if (!Array.isArray(o) || o.length < 7) continue;
      const [id, x, y, z, h, st, armed] = o;
      let gh = cops.get(id); if (!gh) { gh = new OfficerGhost(this.mp, id); cops.set(id, gh); }
      gh.push({ ts: m.ts, x, y, z, h, sp: 0, st, armed }, now); gh.seen = now; seenO.add(id);
    }
    for (const [id, gh] of cops) if (!seenO.has(id)) { gh.dispose(); cops.delete(id); }
  }
  _updatePolice(dt, now, camPos) {
    if (this.cops) for (const [id, gh] of this.cops) {
      if (now - gh.seen > 3) { gh.dispose(); this.cops.delete(id); continue; }
      gh.update(dt, now, camPos, this.pos);
    }
    if (!this.pol) return;
    for (const [id, gh] of this.pol) {
      if (now - gh.seen > 3) { gh.dispose(); this.pol.delete(id); continue; } // sender stopped reporting (tab hidden, lag)
      gh.update(dt, now, camPos);
    }
  }

  /**
   * t = receive time. Snapshots carry the sender's clock (ts): they are played back on that time line (mapped to the
   * local clock with the smallest seen offset), not by when they arrived. A short hitch on either device (iPad under
   * load, a busy tab) delivers several snapshots at once: by receive time they would pile up at one instant and the
   * figure would stop and jump; by send time they stay evenly spaced. The playback delay follows the measured jitter.
   */
  push(s, t) {
    let at = t;
    if (typeof s.ts === 'number') {
      let ts = s.ts;
      if (this.lastTs !== null) { while (ts < this.lastTs - TS_WRAP / 2) ts += TS_WRAP; if (ts <= this.lastTs - 2) this.off = null; } // wrap / sender restarted
      this.lastTs = ts;
      const o = t - ts;
      if (this.off === null || o < this.off) this.off = o; // fastest delivery = true clock offset + minimal latency
      else this.off += (o - this.off) * 0.01; // follows clock drift / a slower route slowly
      const late = t - (ts + this.off); // how late this one came compared with the fastest
      this.jit += (Math.min(0.5, late) - this.jit) * (late > this.jit ? 0.25 : 0.03);
      at = ts + this.off;
    }
    this.dTarget = clamp(DELAY + this.jit * 1.6, DELAY, DELAY_MAX);
    const b = this.buf, last = b[b.length - 1];
    if (last && at <= last.t) { if (typeof s.ts === 'number') return; at = last.t + 0.001; } // out of order / duplicate
    b.push({ ...s, t: at }); // (the message also has a type field "t")
    if (b.length > 30) b.shift();
  }

  /** Interpolated state at render time (t - delay). */
  _sample(now) {
    const tt = now - this.delay, b = this.buf;
    if (!b.length) return null;
    if (tt <= b[0].t) return b[0];
    for (let i = b.length - 1; i >= 0; i--) {
      if (b[i].t <= tt) {
        const a = b[i], c = b[i + 1];
        if (!c) {
          // short extrapolation using the last velocity
          const dt = Math.min(0.25, tt - a.t), prev = b[i - 1];
          if (!prev) return a;
          const k = dt / Math.max(1e-3, a.t - prev.t);
          return { ...a, x: a.x + (a.x - prev.x) * k, y: a.y + (a.y - prev.y) * k, z: a.z + (a.z - prev.z) * k };
        }
        const f = clamp((tt - a.t) / Math.max(1e-3, c.t - a.t), 0, 1);
        const out = { ...c, x: lerp(a.x, c.x, f), y: lerp(a.y, c.y, f), z: lerp(a.z, c.z, f), h: a.h + angleDiff(a.h, c.h) * f, sp: lerp(a.sp, c.sp, f) };
        if (a.q && c.q) { _q.fromArray(a.q); _q2.fromArray(c.q); _q.slerp(_q2, f); out.q = _q.toArray(); }
        return out;
      }
    }
    return b[0];
  }

  update(dt, now, camPos) {
    this._updatePolice(dt, now, camPos);
    // the delay glides to its target (a jump would make the figure stop or skip ahead)
    this.delay += clamp(this.dTarget - this.delay, -0.25 * dt, 0.35 * dt);
    const s = this._sample(now);
    if (!s) { this.tag.visible = false; return; }
    const prev = this.pos.clone();
    this.pos.set(s.x, s.y, s.z); this.heading = s.h; this.speed = s.sp || 0;
    this.vel.copy(this.pos).sub(prev).divideScalar(Math.max(dt, 1e-3));
    const dist = this.pos.distanceTo(camPos);
    if (s.v === 'plane' || s.v === 'heli' || s.v === 'jet' || s.v === 'sub') {
      // another player flies the jumbo jet / a helicopter / a fighter jet from Fort Solana
      this._disposeCar(); if (this.avatar) this.avatar.root.visible = false;
      if (this.plane && this.planeKind !== s.v) this._disposePlane();
      if (!this.plane) { const e = this.mp.game.engine; this.plane = s.v === 'heli' ? buildHeliMesh(e) : s.v === 'jet' ? buildJetMesh(e) : s.v === 'sub' ? buildSubMesh(e) : buildPlaneMesh(e); this.planeKind = s.v; e.scene.add(this.plane); }
      if (s.v === 'heli') this.plane.userData.spin(dt, 1);
      if (s.v === 'sub') this.plane.userData.prop.rotation.z += (s.sp || 0) * dt * 2.2;
      if (s.v === 'jet' && this.plane.userData.gear) this.plane.userData.gear.visible = this.pos.y < 40;
      this.plane.visible = true; this.plane.position.copy(this.pos); if (s.q) this.plane.quaternion.fromArray(s.q);
      this.tag.position.set(this.pos.x, this.pos.y + 14, this.pos.z); this.tag.visible = dist < 1500;
      const sc = clamp(dist * 0.045, 0.9, 30); this.tag.scale.set(1.6 * sc, 0.4 * sc, 1);
      return;
    }
    if (this.plane) this.plane.visible = false;
    if (s.v) {
      this._ensureCar(s.v, s.c ?? 0xcccccc);
      const c = this.car; if (!c) return;
      c.root.position.copy(this.pos);
      if (s.q) c.root.quaternion.fromArray(s.q); else c.root.rotation.set(0, s.h, 0);
      c.body.setNextKinematicTranslation(this.pos); c.body.setNextKinematicRotation(c.root.quaternion);
      // wheels spin with speed
      this.wheelSpin += (this.speed / c.spec.wheelRadius) * dt * (s.f & F_REVERSE ? -1 : 1);
      c.model.wheels.forEach((w, i) => { _e.set(this.wheelSpin, 0, 0, 'YXZ'); w.quaternion.setFromEuler(_e); });
      carLights(c.model.lights, s.f, now, this.mp.game.sky.nightFactor);
      c.root.visible = dist < 520;
      if (this.avatar) this.avatar.root.visible = false;
      this.tag.position.set(this.pos.x, this.pos.y + c.spec.halfExtents[1] * 2 + 1.4, this.pos.z);
    } else {
      this._disposeCar();
      this._ensureAvatar();
      const a = this.avatar;
      a.root.visible = dist < 200;
      a.root.position.copy(this.pos); a.root.rotation.set(0, this.heading, 0);
      const sp = this.speed;
      if (sp < 0.3) this.anim.play('idle', 0.25);
      else if (sp < 2.6) this.anim.play('walk', 0.25, sp / 1.45);
      else this.anim.play('run', 0.2, clamp(sp / 5.2, 0.7, 1.85));
      if (a.root.visible) {
        a.mixer.update(dt);
        // combat pose: weapon in hand, aiming (or right after a shot), punches
        this.aimT = Math.max(0, (this.aimT || 0) - dt);
        const gun = isGun(s.w) ? s.w : -1, aiming = gun >= 0 && (!!(s.f & F_AIM) || this.aimT > 0);
        this.aimK = (this.aimK || 0) + ((aiming ? 1 : 0) - (this.aimK || 0)) * Math.min(1, dt * 12);
        const fwd = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
        const aimDir = this.aimT > 0 && this.aimAt ? this.aimAt.clone().sub(this.pos.clone().setY(this.pos.y + 1.4)).normalize() : fwd;
        if (this.punchT >= 0) { this.punchT += dt; if (this.punchT > 0.5) this.punchT = -1; }
        // the weapon object follows what the other player holds (models load on first sight)
        const cb = this.mp.game.combat;
        if (gun >= 0 && cb && (!this.gun || this.gun.userData.id !== gun)) { this.gun?.removeFromParent(); this.gun = cb.models.create(gun); this.mp.game.engine.scene.add(this.gun); }
        if (gun >= 0 && this.gun) holdWeapon(a, this.gun, gun, { aimK: this.aimK, aimDir, fwd, punch: this.punchT ?? -1, show: dist < 140 });
        else { applyArmPose(a, { punch: this.punchT ?? -1, fwd }); if (this.gun) this.gun.visible = false; }
        if (this.gun?.userData.barrels && this.spinT > 0) { this.spinT -= dt; this.gun.userData.barrels.rotation.z += dt * 45; }
        if (this.pumpT >= 0) { this.pumpT += dt; if (this.pumpT > 0.7) this.pumpT = -1; if (this.gun?.userData.pump) this.gun.userData.pump.position.z = pumpOffset(this.pumpT); }
      } else if (this.gun) this.gun.visible = false;
      this.tag.position.set(this.pos.x, this.pos.y + 2.2, this.pos.z);
    }
    this.tag.visible = dist < 250;
    const sc = clamp(dist * 0.045, 0.9, 6);
    this.tag.scale.set(1.6 * sc, 0.4 * sc, 1);
  }

  /** Duck-typed vehicle facade so pedestrians react to remote cars too. */
  get asVehicle() {
    if (!this.car) return null;
    const self = this, c = this.car;
    return {
      position: this.pos, spec: c.spec, root: c.root, get speed() { return self.speed; },
      forward: (out = new THREE.Vector3()) => out.set(0, 0, 1).applyQuaternion(c.root.quaternion),
      body: { linvel: () => ({ x: self.vel.x, y: self.vel.y, z: self.vel.z }) },
    };
  }

  /** Another player fired or punched: show it (tracer from their pistol, sound by distance). */
  fx(m, camPos) {
    const g = this.mp.game, d = this.pos.distanceTo(camPos), vol = clamp(1 - d / 260, 0, 1);
    if (m.k === 'shot' || m.k === 'rl') {
      const def = GUNS[m.w] || GUNS[1];
      this.aimT = def.long ? 1.1 : 0.7; this.aimAt = new THREE.Vector3(m.x, m.y, m.z);
      if (def.spin) this.spinT = 0.35;
      if (def.pump) this.pumpT = 0;
      const from = this.gun?.visible ? this.gun.userData.muzzle.getWorldPosition(new THREE.Vector3()) : this.pos.clone().setY(this.pos.y + 1.4);
      if (m.k === 'rl') { g.combat?.spawnRocket(from, this.aimAt, false); g.combat?.fx.shot(from, from.clone().lerp(this.aimAt, 0.01), 2.2); g.audio.play('rocket', { vol: vol * vol }); }
      else {
        g.combat?.fx.shot(from, this.aimAt, def.long ? 1.3 : 1); g.combat?.fx.impact(this.aimAt); g.audio.play(def.sound, { vol: vol * vol });
        // shotgun: the other pellets as a cone around the sent aim point
        if (def.pellets && d < 160) {
          const len = from.distanceTo(this.aimAt), r = len * def.spread;
          for (let i = 1; i < Math.min(def.pellets, 6); i++) g.combat?.fx.tracer(from, this.aimAt.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * r, (Math.random() - 0.5) * 2 * r, (Math.random() - 0.5) * 2 * r)));
        }
      }
      if (d < 60) g.peds.panicAt(this.pos.clone(), 40);
    } else if (m.k === 'punch') { this.punchT = 0; if (d < 25) g.audio.play('punch', { vol: vol * 0.7 }); }
  }

  /** The aircraft / sub meshes are built per remote player: their geometry goes back to the GPU pool (materials are shared). */
  _disposePlane() { if (!this.plane) return; this.plane.removeFromParent(); this.plane.traverse((o) => o.geometry?.dispose()); this.plane = null; this.planeKind = null; }
  dispose() { if (this.cops) { for (const gh of this.cops.values()) gh.dispose(); this.cops = null; } if (this.pol) { for (const gh of this.pol.values()) gh.dispose(); this.pol = null; } this._disposeCar(); this._disposeAvatar(); this.gun?.removeFromParent(); this._disposePlane(); this.tag.removeFromParent(); this.tag.material.map?.dispose(); this.tag.material.dispose(); }
}

// police ghosts use the same jitter-tolerant playback as the players
PoliceGhost.prototype.push = Remote.prototype.push;
PoliceGhost.prototype._sample = Remote.prototype._sample;
OfficerGhost.prototype.push = Remote.prototype.push;
OfficerGhost.prototype._sample = Remote.prototype._sample;

/** Client side of the multiplayer room. */
export class Multiplayer {
  constructor(game) {
    this.game = game; this.api = game.api;
    this.remotes = new Map(); this.ws = null; this.status = 'offline';
    this.sendT = 0; this.lastSent = ''; this.retry = 0; this.wanted = false; this.me = null;
    this.server = 'neon1';
    this.boosts = new Map(); // admin view: multipliers given to single players
  }

  get serverName() { return SERVERS.find((x) => x.id === this.server)?.name || ''; }

  get count() { return this.remotes.size + (this.status === 'online' ? 1 : 0); }

  connect(server = this.server) {
    if (server !== this.server && this.ws) this.disconnect();
    this.server = server;
    if (!this.api.online || !this.api.loggedIn) { this.status = 'offline'; return; }
    this.wanted = true;
    if (this.ws && this.ws.readyState <= 1) return;
    this.status = 'connecting';
    let ws;
    try { ws = new WebSocket(this.api.wsUrl(this.server), ['nc', this.api.token]); } catch { this._scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => { this.status = 'online'; this.retry = 0; this.game.hud?.notify(`<b>Online:</b> verbunden mit <b>${this.serverName}</b>.`); this._pingT = setInterval(() => { try { ws.send('{"t":"ping"}'); } catch { /* ignore */ } }, 25000); };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this._onMessage(m); };
    ws.onclose = (e) => {
      clearInterval(this._pingT);
      this._clearRemotes();
      if (this.ws === ws) this.ws = null;
      if (e.code === 4000) { this.status = 'replaced'; this.game.hud?.notify('Du hast dich auf einem anderen Gerät angemeldet.'); return; }
      this.game.adminFx?.reset();
      if (this.status === 'kicked') return;
      if (e.code === 4001 || e.code === 4003) { this._kicked({ kind: e.code === 4003 ? 'ban' : 'kick' }); return; } // kicked / banned by an admin: no reconnect
      this.status = 'offline';
      if (this.wanted) this._scheduleRetry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  /** Kicked or banned by an admin: no reconnect, the game shows the notice. */
  _kicked(m) {
    if (this.status === 'kicked') return;
    this.wanted = false; this.status = 'kicked'; clearTimeout(this._rt);
    try { this.ws?.close(1000, 'kicked'); } catch { /* ignore */ }
    this._clearRemotes();
    this.game.onRemoved(m.kind === 'ban' ? 'ban' : 'kick', m.msg || (m.kind === 'ban' ? 'Du wurdest gebannt.' : 'Du wurdest vom Server geworfen.'));
  }

  _scheduleRetry() {
    clearTimeout(this._rt);
    const delay = Math.min(30000, 1000 * 2 ** this.retry++);
    this._rt = setTimeout(() => { if (this.wanted) this.connect(); }, delay);
  }

  disconnect() {
    this.wanted = false; clearTimeout(this._rt); clearInterval(this._pingT);
    if (this.ws) { try { this.ws.close(1000, 'leave'); } catch { /* ignore */ } this.ws = null; }
    this._clearRemotes(); this.status = 'offline';
  }

  _clearRemotes() { for (const r of this.remotes.values()) r.dispose(); this.remotes.clear(); }

  _remote(id, name, charKey) {
    let r = this.remotes.get(id);
    if (!r) { r = new Remote(this, id, name || 'Spieler', charKey); this.remotes.set(id, r); }
    else if (charKey && charKey !== r.charKey) { r.charKey = charKey; }
    return r;
  }

  _onMessage(m) {
    const now = performance.now() / 1000;
    switch (m.t) {
      case 'welcome':
        this.me = m.you;
        if (m.world) { this.game.setPolice(m.world.police !== false, false); this.game.setWorld(m.world); }
        this.game.adminFx.setBoost('all', m.world?.boost || null); this.game.adminFx.setBoost('me', m.boost || null);
        for (const p of m.players) { const r = this._remote(p.id, p.name, p.char); if (p.s) r.push(p.s, now); }
        break;
      case 'join': {
        const isNew = !this.remotes.has(m.id);
        this._remote(m.id, m.name, m.char);
        if (isNew) this.game.hud?.notify(`<b>${esc(m.name)}</b> ist jetzt in Port Solana.`, 3500);
        break;
      }
      case 'leave': {
        const r = this.remotes.get(m.id);
        if (r) { this.game.hud?.notify(`${esc(r.name)} hat das Spiel verlassen.`, 3000); r.dispose(); this.remotes.delete(m.id); }
        break;
      }
      case 's': { const r = this.remotes.get(m.id) || this._remote(m.id, '…', 'man_beard'); r.push(m, now); break; }
      case 'pol': { const r = this.remotes.get(m.id); if (r) r.pushPolice(m, now); break; }
      case 'chat': this.game.hud?.chatMessage(m.name, m.m, m.id === this.me); break;
      case 'fx': {
        if (m.k === 'nade' || m.k === 'rocket') { if ([m.x, m.y, m.z].every(Number.isFinite)) this.game.grenades?.explode(new THREE.Vector3(m.x, m.y, m.z), false, { kind: m.k }); break; }
        const r = this.remotes.get(m.id); if (r) r.fx(m, this.game.engine.camera.position); break;
      }
      case 'hurt': this.game.combat?.onHurt(m); break;
      case 'tp': case 'money': case 'gun': case 'adm': case 'boost': case 'announce': case 'event': this.game.applyAdmin(m); break;
      case 'boosted': this.boosts.set(m.id, m.b); break; // admin: confirmation with the player's current multipliers
      case 'kicked': this._kicked(m); break;
      case 'role': this.game.onRole?.(m); break; // the owner gave or took this player's admin rights
      case 'kill': this.game.hud?.killFeed(m.killer, m.victim); break;
      case 'world': if ('police' in m) this.game.setPolice(m.police !== false, true, m.by); if ('hour' in m) this.game.setWorld(m, m.by); break;
      default: break;
    }
  }

  sendChat(text) { if (this.ws?.readyState === 1 && text.trim()) this.ws.send(JSON.stringify({ t: 'chat', m: text.slice(0, 140) })); }
  sendChar(char) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'char', char })); }
  _send(o) { if (this.ws?.readyState === 1) try { this.ws.send(JSON.stringify(o)); } catch { /* reconnect handles it */ } }
  /** Combat: effect for everybody, hit for the server (which validates it and tells the victim). */
  sendFx(k, at, w) { this._send(at ? { t: 'fx', k, x: +at.x.toFixed(2), y: +at.y.toFixed(2), z: +at.z.toFixed(2), ...(w ? { w } : {}) } : { t: 'fx', k }); }
  sendHit(id, k, n = 1) { this._send(n > 1 ? { t: 'hit', id, k, n } : { t: 'hit', id, k }); }
  sendAdmin(cmd, on, extra = {}) { this._send({ t: 'admin', cmd, on, ...extra }); }
  sendDied(by) { this._send(by ? { t: 'died', by } : { t: 'died' }); }

  update(dt) {
    const now = performance.now() / 1000;
    const camPos = this.game.engine.camera.position;
    for (const r of this.remotes.values()) r.update(dt, now, camPos);
    if (this.ws?.readyState !== 1) return;
    this._sendPolice(dt);
    // own state ~10 Hz (and at least once per second while idle)
    this.sendT -= dt;
    if (this.sendT > 0) return;
    this.sendT = 1 / SEND_HZ;
    const p = this.game.player, v = p.vehicle, pl = this.game.plane;
    const r2 = (x) => Math.round(x * 100) / 100;
    const s = { t: 's', ts: Math.round((performance.now() / 1000 % TS_WRAP) * 100) / 100 }; // sender clock (see Remote.push)
    if (pl) {
      s.x = r2(pl.position.x); s.y = r2(pl.position.y); s.z = r2(pl.position.z); s.h = 0; s.sp = r2(pl.speed); s.v = pl.kind || 'plane'; s.c = 0; s.f = 0;
      s.q = [pl.quaternion.x, pl.quaternion.y, pl.quaternion.z, pl.quaternion.w].map((x) => Math.round(x * 1000) / 1000);
    } else if (v) {
      s.x = r2(v.position.x); s.y = r2(v.position.y); s.z = r2(v.position.z);
      s.h = r2(Math.atan2(v.forward().x, v.forward().z)); s.sp = r2(Math.abs(v.forwardSpeed));
      s.q = [v.quaternion.x, v.quaternion.y, v.quaternion.z, v.quaternion.w].map((x) => Math.round(x * 1000) / 1000);
      s.v = v.type; s.c = typeof v.color === 'number' ? v.color : 0xcccccc;
      s.f = (v.phys.input.brake > 0.1 && !v.phys.reverse ? F_BRAKE : 0) | (v.siren ? F_SIREN : 0) | (v.lightsOn ? F_LIGHTS : 0) | (v.phys.reverse ? F_REVERSE : 0);
    } else {
      const pp = p.seat ? p.seat.back : p.position; // on furniture: where you stand up again (not the lowered camera point)
      s.x = r2(pp.x); s.y = r2(pp.y); s.z = r2(pp.z); s.h = r2(p.heading); s.sp = r2(p.speed || 0);
      const cb = this.game.combat; s.w = cb ? cb.weapon : 0; s.f = cb?.aiming ? F_AIM : 0;
    }
    const { ts, ...rest } = s, key = JSON.stringify(rest);
    if (key === this.lastSent && (this._idleT = (this._idleT || 0) + 1 / SEND_HZ) < 1) return;
    this._idleT = 0; this.lastSent = key;
    try { this.ws.send(JSON.stringify(s)); } catch { /* reconnect handles it */ }
  }

  /**
   * The police cars chasing us (simulated here) go to the room ~8 times a second, so every player sees the same
   * pursuit; one empty message when the last one is gone.
   */
  _sendPolice(dt) {
    if ((this._polT = (this._polT || 0) - dt) > 0) return;
    this._polT = 0.125;
    const cars = this.game.police?.cars || [], me = this.game.player.position, out = [];
    const r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;
    for (const c of cars) {
      if (out.length >= 8 || c.position.distanceTo(me) > 600) continue;
      if (c._polId === undefined) c._polId = this._polNext = ((this._polNext || 0) + 1) % 1000;
      const q = c.quaternion, ph = c.phys;
      const f = (ph.input?.brake > 0.1 && !ph.reverse ? F_BRAKE : 0) | (c.siren ? F_SIREN : 0) | (c.lightsOn ? F_LIGHTS : 0) | (ph.reverse ? F_REVERSE : 0);
      out.push([c._polId, r2(c.position.x), r2(c.position.y), r2(c.position.z), r3(q.x), r3(q.y), r3(q.z), r3(q.w), r2(Math.abs(c.forwardSpeed)), f]);
    }
    const cops = this.game.cops?.netState(me, []) || []; // officers on foot in our pursuit
    if (!out.length && !cops.length && !this._polSent) return;
    this._polSent = out.length > 0 || cops.length > 0;
    this._send({ t: 'pol', ts: Math.round((performance.now() / 1000 % TS_WRAP) * 100) / 100, c: out, ...(cops.length ? { o: cops } : {}) });
  }

  /** Police cars of other players' pursuits (for the siren light/sound, minimap and pedestrians). */
  policeCars() { const out = []; for (const r of this.remotes.values()) if (r.pol) for (const gh of r.pol.values()) { const v = gh.asVehicle; if (v) out.push(v); } return out; }

  blips() {
    const out = [];
    for (const r of this.remotes.values()) if (r.buf.length) out.push({ x: r.pos.x, z: r.pos.z, color: '#3de0ff', size: 6, edge: true, name: r.name });
    const blink = Math.floor(performance.now() / 250) % 2;
    for (const v of this.policeCars()) out.push({ x: v.position.x, z: v.position.z, color: blink ? '#e33' : '#36f', size: 5 });
    return out;
  }

  /** Remote cars as vehicle-like objects (for pedestrian reactions). */
  vehicles() { const out = this.policeCars(); for (const r of this.remotes.values()) { const v = r.asVehicle; if (v) out.push(v); } return out; }

  playerNames() { return [...this.remotes.values()].map((r) => r.name); }
}

export function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export { CHARACTER_DEFS };
