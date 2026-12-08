import * as THREE from 'three';
import { AnimState } from './Characters.js';
import { Ragdoll } from './Ragdoll.js';
import { rng, clamp, dampAngle } from '../core/utils.js';
import { N_ROADS, CURB_H, roadPos, BEACH, BAY } from '../world/CityLayout.js';
import { makePersona } from '../gameplay/Dialogue.js';

const CIVIL = ['man_beard', 'man_casual', 'woman_casual', 'man_casual', 'woman_casual'];
const CORNER = [[1, 1], [-1, 1], [-1, -1], [1, -1]]; // NW, NE, SE, SW (offset of corner from its intersection)
const cornerIndex = (sx, sz) => (sx > 0 ? (sz > 0 ? 0 : 3) : (sz > 0 ? 1 : 2));

/** Ambient pedestrians walking the sidewalks, crossing at crosswalks and reacting to danger. */
export class Pedestrians {
  constructor(game) {
    this.game = game; this.layout = game.city.layout;
    this.r = rng(99);
    this.max = Math.round(34 * game.settings.get('pedDensity'));
    this.pool = []; this.active = []; this.ragdolls = [];
  }

  /** Pre-create a pool of characters (cloning skinned meshes is slow, so do it at load). */
  /**
   * Characters are created lazily (one per frame at most) the first time they are needed, instead of
   * cloning the whole crowd during loading. A handful is prepared up front so the street is not empty.
   */
  async init(onProgress) {
    this.capacity = this.max + 6; this.created = 0;
    for (let i = 0; i < Math.min(6, this.capacity); i++) { this._create(); onProgress?.(i / 6); await new Promise((r) => setTimeout(r, 0)); }
  }

  _create() {
    const lib = this.game.characters;
    const i = this.created++;
    const key = CIVIL[i % CIVIL.length];
    if (!lib.models[key]) return;
    const c = lib.create(key, { seed: 1000 + i, variation: true });
    c.root.visible = false;
    this.game.engine.scene.add(c.root);
    this.pool.push({ char: c, anim: new AnimState(c), id: i, female: /woman/.test(key) });
  }

  get count() { return this.active.length; }

  _spawn(p) {
    if (!this.pool.length) { if (this.created < this.capacity && !this._createdThisFrame) { this._create(); this._createdThisFrame = true; } if (!this.pool.length) return; }
    const b = this.layout.blocks[Math.floor(this.r() * this.layout.blocks.length)];
    const loop = this.layout.walkLoops[b.bj * (N_ROADS - 1) + b.bi];
    const edge = Math.floor(this.r() * 4), t = this.r();
    const a = loop.pts[edge], c = loop.pts[(edge + 1) % 4];
    const x = a[0] + (c[0] - a[0]) * t, z = a[1] + (c[1] - a[1]) * t;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < 35 || d > 120) return;
    const ped = this.pool.pop();
    Object.assign(ped, {
      block: b, edge, t, dir: this.r() < 0.5 ? 1 : -1, x, z, y: CURB_H, heading: 0,
      speed: 1.15 + this.r() * 0.45, lateral: (this.r() - 0.3) * 1.6, state: 'walk', timer: 0, crossing: null,
      flee: 0, panicFrom: null, hp: 100, lod: 0, updAcc: 0, talking: null, gestureT: 0,
      persona: makePersona(this._pid = (this._pid || 0) + 7919, ped.female),
    });
    ped.char.root.visible = true;
    ped.anim.play('walk', 0);
    ped.char.mixer.setTime(this.r() * 2);
    this.active.push(ped);
  }

  /** Takes a character from the pool and puts it at (x, z) – e.g. the driver of a car that is stolen. */
  spawnAt(x, y, z, heading) {
    if (!this.pool.length && this.created < this.capacity) this._create();
    const ped = this.pool.pop(); if (!ped) return null;
    const b = this.layout.blockAt(x, z) || this.layout.blocks[0];
    Object.assign(ped, { block: b, edge: 0, t: 0.5, dir: 1, x, z, y, heading, speed: 1.3, lateral: 0, state: 'walk', timer: 0, crossing: null, flee: 0, panicFrom: null, hp: 100, lod: 0, updAcc: 0, talking: null, gestureT: 0, persona: makePersona(this._pid = (this._pid || 0) + 7919, ped.female) });
    ped.char.root.visible = true; ped.char.root.position.set(x, y, z); ped.char.root.rotation.y = heading;
    ped.anim.play('idle', 0);
    this.active.push(ped);
    return ped;
  }

  _despawn(ped) {
    const i = this.active.indexOf(ped); if (i >= 0) this.active.splice(i, 1);
    ped.char.root.visible = false;
    if (ped.ragdoll) { ped.ragdoll.dispose(); ped.ragdoll = null; this._restorePose(ped); }
    this.pool.push(ped);
  }

  _restorePose(ped) {
    // reset bones to rest pose by re-binding the skeleton
    ped.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
    ped.anim.current = null;
  }

  /** Positions of pedestrians currently on the carriageway (for traffic AI). */
  onRoad() {
    const out = [];
    for (const p of this.active) if (p.crossing && !p.ragdoll) out.push(p);
    return out;
  }

  /** A vehicle hit test: called by the game for each moving vehicle. */
  checkVehicleHits(vehicles) {
    for (const ped of this.active) {
      if (ped.ragdoll) continue;
      for (const v of vehicles) {
        const sp = v.speed; if (sp < 2.5 || !v.root.visible && v.position.distanceToSquared(this.game.player.position) > 10000) continue;
        const dx = ped.x - v.position.x, dz = ped.z - v.position.z;
        if (dx * dx + dz * dz > 30) continue;
        // car local frame
        const f = v.forward(new THREE.Vector3());
        const along = dx * f.x + dz * f.z, lat = dx * -f.z + dz * f.x;
        const [hx, , hz] = v.spec.halfExtents;
        if (Math.abs(along) < hz + 0.3 && Math.abs(lat) < hx + 0.25) {
          this.knockDown(ped, v);
          break;
        }
      }
    }
  }

  knockDown(ped, v) {
    const lv = v.body.linvel();
    ped.char.root.updateMatrixWorld(true);
    ped.ragdoll = new Ragdoll(this.game.physics, ped.char, { x: lv.x * 0.9, y: Math.min(6, v.speed * 0.25) + 1.5, z: lv.z * 0.9 });
    ped.state = 'down'; ped.timer = 0; ped.crossing = null;
    this.game.onPedestrianHit(ped, v);
    // panic the neighbours
    for (const o of this.active) if (o !== ped && !o.ragdoll && Math.hypot(o.x - ped.x, o.z - ped.z) < 25) { o.flee = 6 + this.r() * 4; o.panicFrom = new THREE.Vector3(ped.x, 0, ped.z); }
  }

  panicAt(pos, radius = 30) {
    for (const o of this.active) if (!o.ragdoll && Math.hypot(o.x - pos.x, o.z - pos.z) < radius) { o.flee = 6 + this.r() * 4; o.panicFrom = pos.clone(); }
  }

  update(dt) {
    const game = this.game, p = game.player.position, cam = game.engine.camera.position;
    this._createdThisFrame = false;
    if (this.active.length < this.max) for (let k = 0; k < 3; k++) this._spawn(p);
    const lights = game.city.trafficLights;
    const night = game.sky.nightFactor;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const ped = this.active[i];
      const d = Math.hypot(ped.x - p.x, ped.z - p.z);
      if (d > 150) { this._despawn(ped); continue; }
      if (ped.ragdoll) {
        ped.ragdoll.update(dt);
        ped.timer += dt;
        if (ped.timer > 25 || (ped.timer > 10 && d > 60)) this._despawn(ped);
        continue;
      }
      // danger: fast vehicle approaching close
      const pv = game.player.vehicle;
      if (pv && pv.speed > 7) {
        const dx = ped.x - pv.position.x, dz = ped.z - pv.position.z; const dd = Math.hypot(dx, dz);
        if (dd < 12) { const f = pv.forward(new THREE.Vector3()); if ((dx * f.x + dz * f.z) / (dd || 1) > 0.4) { ped.flee = Math.max(ped.flee, 3); ped.panicFrom = pv.position.clone(); } }
      }
      this._move(ped, dt, lights, night);
      // render
      ped.char.root.position.set(ped.x, ped.y + (game.grenades?.groundOffset(ped.x, ped.z) || 0), ped.z); // walks through craters
      ped.char.root.rotation.y = ped.heading;
      // beyond ~110 m a pedestrian is only a few pixels inside the haze: skip drawing it
      const camD2 = (ped.x - cam.x) ** 2 + (ped.z - cam.z) ** 2;
      ped.char.root.visible = camD2 < 110 * 110;
      // animation LOD by camera distance
      const dc = Math.hypot(ped.x - cam.x, ped.z - cam.z);
      const step = dc < 35 ? 0 : dc < 70 ? 1 / 20 : 1 / 10;
      ped.updAcc += dt;
      if (ped.updAcc >= step) { ped.char.mixer.update(ped.updAcc); ped.updAcc = 0; }
      // detail LOD: shadows and tiny meshes (eyes, teeth) only near the camera; only touch meshes when the state flips
      const near = dc < 45, close = dc < 18;
      if (ped._near !== near || ped._close !== close) {
        ped._near = near; ped._close = close;
        ped.char.mesh.traverse((o) => { if (!o.isMesh) return; o.castShadow = near; if (/Eye|Teeth/i.test(o.name)) o.visible = close; });
      }
    }
  }

  _move(ped, dt, lights, night) {
    // in a conversation with the player: stand still, face them, gesture now and then
    if (ped.talking && !(ped.flee > 0)) {
      const t = ped.talking;
      ped.heading = dampAngle(ped.heading, Math.atan2(t.x - ped.x, t.z - ped.z), 6, dt);
      if (ped.gestureT > 0) { ped.gestureT -= dt; if (ped.gestureT <= 0) ped.anim.play('idle', 0.4); }
      else ped.anim.play('idle', 0.4);
      return;
    }
    // fleeing: run along the sidewalk (never through buildings), away from the danger
    const fleeing = ped.flee > 0;
    if (fleeing) {
      ped.flee -= dt; ped.state = 'walk';
      if (!ped.crossing && !ped._fleeDir) {
        const lp = this.layout.walkLoops[ped.block.bj * (N_ROADS - 1) + ped.block.bi];
        const a = lp.pts[ped.edge], b = lp.pts[(ped.edge + 1) % 4];
        ped.dir = ((b[0] - a[0]) * (ped.x - ped.panicFrom.x) + (b[1] - a[1]) * (ped.z - ped.panicFrom.z)) >= 0 ? 1 : -1;
        ped._fleeDir = true;
      }
      if (ped.crossing) ped.crossing.waiting = false;
      if (ped.flee <= 0) ped._fleeDir = false;
    }
    const spd = fleeing ? 5.0 : ped.speed;
    if (ped.state === 'idle') {
      ped.timer -= dt;
      if (ped.timer <= 0) { ped.state = 'walk'; }
      return;
    }
    if (ped.crossing) {
      const c = ped.crossing;
      const dx = c.to[0] - ped.x, dz = c.to[1] - ped.z; const dd = Math.hypot(dx, dz);
      if (c.waiting) {
        ped.anim.play('idle', 0.3);
        if (lights.state(c.i, c.j, c.axis === 'x' ? 0 : 1) === 'R' && lights.state(c.i, c.j, c.axis === 'x' ? 2 : 3) === 'R') c.waiting = false;
        c.waitT = (c.waitT || 0) + dt;
        if (c.waitT > 40) c.waiting = false;
        return;
      }
      const sp = spd * 1.25;
      ped.x += dx / dd * sp * dt; ped.z += dz / dd * sp * dt;
      ped.heading = dampAngle(ped.heading, Math.atan2(dx, dz), 8, dt);
      ped.y = this.layout.isOnRoad(ped.x, ped.z) ? 0 : CURB_H;
      if (fleeing) ped.anim.play('run', 0.15, 1.05); else ped.anim.play('walk', 0.25, sp / 1.45);
      if (dd < 0.4) { ped.block = c.block; ped.edge = c.edge; ped.t = c.dir > 0 ? 0 : 1; ped.crossing = null; }
      return;
    }
    const loop = this.layout.walkLoops[ped.block.bj * (N_ROADS - 1) + ped.block.bi];
    const a = loop.pts[ped.edge], b = loop.pts[(ped.edge + 1) % 4];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    ped.t += ped.dir * spd * dt / L;
    const tx = b[0] - a[0], tz = b[1] - a[1];
    // lateral offset towards the building side
    const nx = -tz / L, nz = tx / L; // inward normal for clockwise loop
    const lx = a[0] + tx * clamp(ped.t, 0, 1) + nx * ped.lateral, lz = a[1] + tz * clamp(ped.t, 0, 1) + nz * ped.lateral;
    const mvx = lx - ped.x, mvz = lz - ped.z;
    if (Math.abs(mvx) + Math.abs(mvz) > 1e-4) ped.heading = dampAngle(ped.heading, Math.atan2(mvx, mvz), 7, dt);
    ped.x = lx; ped.z = lz; ped.y = CURB_H;
    if (fleeing) ped.anim.play('run', 0.15, 1.05); else ped.anim.play('walk', 0.3, ped.speed / 1.45);
    if (ped.t > 1 || ped.t < 0) {
      // reached a corner
      const cornerIdx = ped.dir > 0 ? (ped.edge + 1) % 4 : ped.edge;
      const r = this.r();
      if (r < (fleeing ? 0.5 : 0.32)) this._startCrossing(ped, cornerIdx);
      else if (!fleeing && r < 0.42) { ped.state = 'idle'; ped.timer = 3 + this.r() * 6; ped.anim.play(this.r() < 0.5 ? 'agree' : this.r() < 0.5 ? 'headShake' : 'idle', 0.3); ped.dir *= this.r() < 0.5 ? 1 : -1; }
      if (!ped.crossing) {
        ped.edge = ped.dir > 0 ? (ped.edge + 1) % 4 : (ped.edge + 3) % 4;
        ped.t = ped.dir > 0 ? 0 : 1;
      }
    }
  }

  _startCrossing(ped, cornerIdx) {
    const b = ped.block; const [sx, sz] = CORNER[cornerIdx];
    const i = b.bi + (sx > 0 ? 0 : 1), j = b.bj + (sz > 0 ? 0 : 1);
    const horizontal = this.r() < 0.5; // cross the road running along X (changes z side)
    let nbi = b.bi, nbj = b.bj, nsx = sx, nsz = sz;
    if (horizontal) { nbj = b.bj - sz; nsz = -sz; } else { nbi = b.bi - sx; nsx = -sx; }
    if (nbi < 0 || nbj < 0 || nbi >= N_ROADS - 1 || nbj >= N_ROADS - 1) return;
    const nb = this.layout.blocks[nbj * (N_ROADS - 1) + nbi];
    const nLoop = this.layout.walkLoops[nbj * (N_ROADS - 1) + nbi];
    const ci = cornerIndex(nsx, nsz);
    const to = nLoop.pts[ci];
    ped.crossing = { to, block: nb, edge: ped.dir > 0 ? ci : (ci + 3) % 4, dir: ped.dir, i, j, axis: horizontal ? 'x' : 'z', waiting: true };
  }

  _resnap(ped) {
    const b = this.layout.blockAt(ped.x, ped.z);
    if (b) { ped.block = b; ped.edge = Math.floor(this.r() * 4); ped.t = 0.5; }
    else ped.flee = 0.5;
  }
}
