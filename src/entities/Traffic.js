import * as THREE from 'three';
import { rng, clamp } from '../core/utils.js';
import { roadPos } from '../world/CityLayout.js';

const TYPES = ['sedan', 'sedan', 'sedan', 'suv', 'suv', 'taxi', 'taxi', 'pickup', 'van', 'sedan', 'sports', 'concept'];
const _f = new THREE.Vector3(), _d = new THREE.Vector3();

function bezier(a, c, b, n) {
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return pts;
}

/** AI-driven civilian traffic using the lane graph and real vehicle physics. */
export class Traffic {
  constructor(game) {
    this.game = game; this.layout = game.city.layout; this.lights = game.city.trafficLights;
    this.cars = []; this.pool = new Map();
    this.r = rng(4242);
    this.maxCars = Math.round(26 * game.settings.get('trafficDensity'));
    this.spawnTimer = 0;
  }

  _acquire(type) {
    const list = this.pool.get(type);
    if (list && list.length) return list.pop();
    return null;
  }

  spawnOn(seg, t, type) {
    const pos = [seg.a[0] + (seg.b[0] - seg.a[0]) * t, seg.a[1] + (seg.b[1] - seg.a[1]) * t];
    const heading = Math.atan2(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
    let v = this._acquire(type);
    if (v) { v.phys.body.setEnabled(true); v.phys.reset(pos[0], 1.0, pos[1], heading); v.root.visible = true; v.phys.health = 1000; }
    else v = this.game.vehicles.create(type, { x: pos[0], y: 1.0, z: pos[1] }, heading, { seed: Math.floor(this.r() * 1e6) });
    v.isTraffic = true; v.driver = 'npc';
    v.ai = { seg, path: [], pIdx: 0, stuck: 0, honkT: 0, cruise: 11 + this.r() * 4, wait: 0, aggressive: this.r() < 0.15, turnSlow: 0, lastLightKey: '' };
    // initial path: rest of the segment
    v.ai.path = [[seg.b[0], seg.b[1]]];
    v.ai.endsAtStop = true;
    v.phys.body.setLinvel({ x: Math.sin(heading) * 9, y: 0, z: Math.cos(heading) * 9 }, true);
    this.cars.push(v); this.game._dirtyVehicles?.();
    return v;
  }

  release(v) {
    const i = this.cars.indexOf(v); if (i >= 0) this.cars.splice(i, 1); this.game._dirtyVehicles?.();
    v.ai = null; v.isTraffic = false;
    if (this.game.player.vehicle === v) return; // player took it
    v.root.visible = false; v.phys.body.setEnabled(false);
    v.phys.body.setTranslation({ x: 0, y: -100 - Math.random() * 50, z: 0 }, false);
    if (!this.pool.has(v.type)) this.pool.set(v.type, []);
    this.pool.get(v.type).push(v);
  }

  /** Remove a car from AI control (e.g. carjacked or wrecked) without pooling it. */
  detach(v) { const i = this.cars.indexOf(v); if (i >= 0) this.cars.splice(i, 1); this.game._dirtyVehicles?.(); v.ai = null; v.isTraffic = false; }

  _planNext(v) {
    const ai = v.ai;
    const opts = this.layout.nextLanes(ai.seg);
    if (!opts.length) return false;
    // prefer straight a bit, avoid leaving the populated area
    const pick = opts[Math.floor(this.r() * opts.length)];
    const next = pick.seg;
    const a = ai.seg.b, b = next.a;
    let c;
    if (pick.turn === 0) c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    else if (ai.seg.dir === 0 || ai.seg.dir === 2) c = [b[0], a[1]]; else c = [a[0], b[1]];
    const curve = bezier(a, c, b, pick.turn === 0 ? 3 : 8);
    ai.turnPts = curve.length; ai.turn = pick.turn;
    ai.path = [...curve, [next.b[0], next.b[1]]];
    ai.pIdx = 0; ai.prevSeg = ai.seg; ai.seg = next; ai.endsAtStop = true; ai.inIntersection = true;
    return true;
  }

  update(dt) {
    const game = this.game;
    this.honkCD = Math.max(0, (this.honkCD || 0) - dt);
    const p = game.player.position;
    const all = game.allVehicles();
    // spawn / despawn around the player
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.cars.length < this.maxCars) {
      this.spawnTimer = 0.25;
      this._trySpawn(p);
    }
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const v = this.cars[i];
      const d = v.position.distanceTo(p);
      if (d > 330 || v.position.y < -20 || (v.ai.stuck > 25 && d > 60)) { this.release(v); continue; }
      this._drive(v, dt, all);
    }
  }

  _trySpawn(p) {
    const lanes = this.layout.lanes;
    for (let k = 0; k < 12; k++) {
      const seg = lanes[Math.floor(this.r() * lanes.length)];
      const t = 0.1 + this.r() * 0.6;
      const x = seg.a[0] + (seg.b[0] - seg.a[0]) * t, z = seg.a[1] + (seg.b[1] - seg.a[1]) * t;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 90 || d > 260) continue;
      // not in view if close-ish
      const cam = this.game.engine.camera;
      _d.set(x - cam.position.x, 0, z - cam.position.z).normalize();
      cam.getWorldDirection(_f); _f.y = 0; _f.normalize();
      if (d < 150 && _f.dot(_d) > 0.5) continue;
      // keep distance to other cars
      let ok = true;
      for (const v of this.game.allVehicles()) if ((v.position.x - x) ** 2 + (v.position.z - z) ** 2 < 15 * 15) { ok = false; break; }
      if (!ok) continue;
      const type = TYPES[Math.floor(this.r() * TYPES.length)];
      this.spawnOn(seg, t, type);
      return;
    }
  }

  _drive(v, dt, all) {
    const ai = v.ai;
    const pos = v.position;
    v.forward(_f); _f.y = 0; _f.normalize();
    const speed = v.forwardSpeed;
    // advance along path
    let tgt = ai.path[ai.pIdx];
    const look = 4 + Math.abs(speed) * 0.55;
    while (tgt && Math.hypot(tgt[0] - pos.x, tgt[1] - pos.z) < look && ai.pIdx < ai.path.length - 1) { ai.pIdx++; tgt = ai.path[ai.pIdx]; if (ai.inIntersection && ai.pIdx >= ai.turnPts) ai.inIntersection = false; }
    const end = ai.path[ai.path.length - 1];
    const distEnd = Math.hypot(end[0] - pos.x, end[1] - pos.z);
    // steering (pure pursuit-ish)
    _d.set(tgt[0] - pos.x, 0, tgt[1] - pos.z); const dl = _d.length(); _d.divideScalar(dl || 1);
    const rightX = -_f.z, rightZ = _f.x;
    const ang = Math.atan2(_d.x * rightX + _d.z * rightZ, _d.x * _f.x + _d.z * _f.z);
    let steer = clamp(ang * 2.4, -1, 1);
    // desired speed
    let vt = ai.cruise;
    if (ai.inIntersection && ai.turn !== 0) vt = 6.5;
    // upcoming turn: slow before stop line
    // traffic light at the end of the current segment
    const st = this.lights.state(ai.seg.ix1, ai.seg.iz1, ai.seg.dir);
    if (!ai.inIntersection && distEnd < 45) {
      const stopDist = distEnd - 1.5;
      if (st === 'R' || (st === 'Y' && stopDist > speed * speed / (2 * 5.5))) {
        vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 3.2 * Math.max(0, stopDist - 0.5))));
      } else if (distEnd < 6 + speed * 0.3) {
        // proceed into the intersection: plan next
        this._planNext(v);
      }
    }
    if (ai.pIdx >= ai.path.length - 1 && distEnd < 3 && !ai.inIntersection && (st === 'G')) this._planNext(v);
    // car following: nearest obstacle in a forward cone
    let gap = Infinity, obstacleSpeed = 0, blocker = null;
    for (const o of all) {
      if (o === v) continue;
      const ox = o.position.x - pos.x, oz = o.position.z - pos.z;
      const along = ox * _f.x + oz * _f.z; if (along < 0 || along > 40) continue;
      const lat = Math.abs(ox * rightX + oz * rightZ);
      if (lat > 2.0 + Math.abs(steer) * 1.5) continue;
      const g = along - (o.spec ? o.spec.halfExtents[2] : 0.5) - v.spec.halfExtents[2];
      if (g < gap) { gap = g; obstacleSpeed = o.forwardSpeed ?? 0; blocker = o; }
    }
    // pedestrians / player on foot
    for (const ped of this.game.pedestriansOnRoad()) {
      const ox = ped.x - pos.x, oz = ped.z - pos.z;
      const along = ox * _f.x + oz * _f.z; if (along < 0 || along > 25) continue;
      if (Math.abs(ox * rightX + oz * rightZ) > 2.2) continue;
      const g = along - v.spec.halfExtents[2] - 0.8;
      if (g < gap) { gap = g; blocker = ped; }
    }
    if (gap < 40) {
      const safe = 3 + Math.max(0, speed) * 1.0;
      const vFollow = Math.max(0, obstacleSpeed) + (gap - safe) * 0.8;
      vt = Math.min(vt, Math.max(0, vFollow));
      if (gap < 2.5) vt = 0;
    }
    // honk – rarely: only when the player blocks the way for a few seconds (or a real jam lasts long),
    // never just for waiting in a queue at a red light; at most one horn every 10 s in the whole city
    const pl = this.game.player;
    const byPlayer = blocker && (blocker === pl.vehicle || blocker === pl.position);
    const blocked = gap < 8 && speed < 1;
    ai.honkT = blocked ? ai.honkT + dt : 0;
    ai.honkCD = Math.max(0, (ai.honkCD || 0) - dt);
    if (ai.honkT > (byPlayer ? 3 : 25) && ai.honkCD <= 0 && this.honkCD <= 0) {
      const d = v.position.distanceTo(pl.position);
      if (d < 90) this.game.audio?.play('horn', { pos: v.position, short: true, vol: 1 - d / 90 });
      ai.honkCD = byPlayer ? 20 + this.r() * 10 : 60 + this.r() * 30; this.honkCD = 10; ai.honkT = 0;
    }
    // longitudinal control
    const err = vt - speed;
    let throttle = 0, brake = 0;
    if (err > 0.3) throttle = clamp(err * 0.35, 0, ai.aggressive ? 1 : 0.75);
    else if (err < -0.5) brake = clamp(-err * 0.25, 0, 1);
    if (vt < 0.1 && speed < 0.6) brake = 0.6;
    v.setInput(throttle, brake, steer, 0);
    // stuck / wrecked detection
    ai.stuck = speed < 0.5 && vt > 2 ? ai.stuck + dt : Math.max(0, ai.stuck - dt * 2);
    if (v.phys.isUpsideDown()) ai.stuck += dt * 3;
  }
}

export const ROAD_SPEED = 13;
export { roadPos };
