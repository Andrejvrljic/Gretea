import * as THREE from 'three';
import { clamp, rng } from '../core/utils.js';

const _f = new THREE.Vector3(), _d = new THREE.Vector3();

/** Wanted level and pursuing police cars. */
export class Police {
  constructor(game) {
    this.game = game; this.wanted = 0; this.heat = 0; this.cars = []; this.r = rng(31);
    this.unseen = 0; this.spawnT = 0; this.bustT = 0;
  }

  /** Raise the wanted level (crime committed). */
  report(level = 1, reason = '') {
    if (this.game.policeEnabled === false) return; // switched off by an admin
    const before = this.wanted;
    this.wanted = clamp(Math.max(this.wanted, 0) + level, 0, 5);
    this.unseen = 0;
    if (this.wanted > before) { this.game.hud.notify(`<b>Fahndungslevel ${'★'.repeat(this.wanted)}</b>${reason ? '<br>' + reason : ''}`); }
  }

  clear() {
    this.wanted = 0; this.unseen = 0;
    for (const c of [...this.cars]) this._release(c);
  }

  _release(c) {
    const i = this.cars.indexOf(c); if (i >= 0) this.cars.splice(i, 1);
    c.siren = false; c.police = null;
    if (this.game.player.vehicle !== c) this.game.removeVehicle(c);
  }

  seesPlayer() {
    const p = this.game.player.position;
    for (const c of this.cars) if (c.position.distanceTo(p) < 90) return true;
    return false;
  }

  update(dt) {
    const g = this.game, p = g.player;
    if (this.wanted <= 0) { if (this.cars.length) for (const c of [...this.cars]) { c.siren = false; if (c.position.distanceTo(p.position) > 60) this._release(c); else if (c.police) { c.police.leave = true; } } this._driveAll(dt); return; }
    // spawn pursuers
    const want = Math.min(1 + this.wanted, 6);
    this.spawnT -= dt;
    if (this.cars.filter((c) => !c.police?.leave).length < want && this.spawnT <= 0) { this.spawnT = 3.5; this._spawn(); }
    // decay when unseen
    if (this.seesPlayer()) this.unseen = 0; else this.unseen += dt;
    if (this.unseen > 12 + this.wanted * 6) { this.wanted--; this.unseen = 0; g.hud.notify(this.wanted ? `Fahndungslevel sinkt: ${'★'.repeat(this.wanted)}` : '<b>Die Polizei hat deine Spur verloren.</b>'); if (!this.wanted) { for (const c of this.cars) c.police.leave = true; } }
    this._driveAll(dt);
    // busted check
    const target = p.vehicle ? p.vehicle.position : p.position;
    const slow = p.vehicle ? p.vehicle.speed < 1.2 : p.speed < 3.5;
    const near = this.cars.some((c) => c.position.distanceTo(target) < (p.vehicle ? 7 : 6) && c.speed < 3);
    this.bustT = near && slow ? this.bustT + dt : Math.max(0, this.bustT - dt);
    if (this.bustT > (p.vehicle ? 3.5 : 2.2)) { this.bustT = 0; g.onBusted(); }
  }

  _spawn() {
    const g = this.game, p = g.player.position, lanes = g.city.layout.lanes;
    for (let k = 0; k < 20; k++) {
      const seg = lanes[Math.floor(this.r() * lanes.length)];
      const x = (seg.a[0] + seg.b[0]) / 2, z = (seg.a[1] + seg.b[1]) / 2;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 110 || d > 220) continue;
      const heading = Math.atan2(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
      const c = g.vehicles.create('police', { x, y: 1.0, z }, heading, { seed: Math.floor(this.r() * 1e6) });
      c.siren = true; c.lightsOn = true; c.driver = 'npc'; c.phys.body.enableCcd(true);
      c.police = { stuck: 0, reverseT: 0, leave: false };
      g.registerVehicle(c);
      this.cars.push(c);
      return;
    }
  }

  _driveAll(dt) {
    const g = this.game, p = g.player;
    const tgt = p.vehicle ? p.vehicle.position : p.position;
    const tv = p.vehicle ? p.vehicle.body.linvel() : { x: 0, z: 0 };
    for (const c of [...this.cars]) {
      const ai = c.police;
      if (!ai) continue;
      const d = c.position.distanceTo(tgt);
      if (d > 420 || c.position.y < -20) { this._release(c); continue; }
      if (ai.leave) { c.setInput(0, 0.3, 0, 0); if (d > 120) this._release(c); continue; }
      // predict target
      const lead = Math.min(1.5, d / 30);
      const px = tgt.x + tv.x * lead, pz = tgt.z + tv.z * lead;
      c.forward(_f); _f.y = 0; _f.normalize();
      _d.set(px - c.position.x, 0, pz - c.position.z); const dl = _d.length(); _d.divideScalar(dl || 1);
      const rx = -_f.z, rz = _f.x;
      const ang = Math.atan2(_d.x * rx + _d.z * rz, _d.x * _f.x + _d.z * _f.z);
      let steer = clamp(ang * 2.0, -1, 1), throttle = 1, brake = 0;
      const speed = c.forwardSpeed;
      // slow down to box in when close
      if (dl < 14) { throttle = clamp((dl - 5) / 10, 0, 1) * 0.8; if (speed > 8 && dl < 9) brake = 0.6; }
      if (Math.abs(ang) > 1.6 && dl < 25) { throttle = 0; brake = 1; steer = -steer; } // target behind: reverse
      // corner speed
      if (Math.abs(ang) > 0.7 && speed > 18) { throttle = 0.2; brake = 0.4; }
      // stuck recovery
      ai.stuck = speed < 1 && throttle > 0.5 ? ai.stuck + dt : 0;
      if (ai.stuck > 1.6) { ai.reverseT = 1.4; ai.stuck = 0; }
      if (ai.reverseT > 0) { ai.reverseT -= dt; throttle = 0; brake = 1; steer = -steer; }
      if (c.phys.isUpsideDown()) { ai.flipT = (ai.flipT || 0) + dt; if (ai.flipT > 4 && d > 40) { this._release(c); continue; } }
      c.setInput(throttle, brake, steer, 0);
    }
  }
}
