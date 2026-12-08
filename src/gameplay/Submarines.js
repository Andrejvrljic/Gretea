import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GROUP, groups } from '../physics/Physics.js';
import { SEA_LEVEL, PIER } from '../world/CityLayout.js';
export { PIER };
import { beachHeight } from '../world/Ground.js';
import { waveHeight } from '../world/Ocean.js';
import { DEEP, seabedY } from '../world/Seabed.js';
import { heliControls } from '../entities/MilitaryVehicles.js';
import { clamp } from '../core/utils.js';

/**
 * Submarines at the jetty off Solana Beach: two small coastal boats ("Tiefsee 1" / "Tiefsee 2") that surface,
 * dive down to the deep sea floor east of the beach and fire torpedoes.
 * Hull, sail and fins are simple shapes covered with the Poly Haven scan metal_plate_02 (dark hull, red-brown
 * antifouling below the waterline); the jetty uses weathered_planks.
 */
const R = 1.7, HALF = 12;               // hull radius, half length
const SURF = 1.05;                      // hull centre below the wave surface when surfaced
const DOCKS = [{ x: 836, z: PIER.z + 5.6 }, { x: 836, z: PIER.z - 5.6 }];
const DOWN = { x: 0, y: -1, z: 0 };
const _v = new THREE.Vector3(), _e = new THREE.Euler(), _q = new THREE.Quaternion();
const ZERO = { fwd: 0, turn: 0, lift: 0 };

// ---------------------------------------------------------------------------------------------- materials
const M = { assets: null, mats: null };
function mats(engine) {
  if (M.mats) return M.mats;
  const std = (o) => engine.prepMaterial(new THREE.MeshStandardMaterial(o));
  const hull = std({ color: 0xffffff, vertexColors: true, metalness: 0.45, roughness: 0.72 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const torp = std({ color: 0x2c2f33, metalness: 0.6, roughness: 0.5 });
  M.assets?.pbr('metal_plate_02', { arm: false }).then((t) => {
    hull.map = t.map; hull.normalMap = t.normalMap; hull.needsUpdate = true;
    torp.map = t.map; torp.normalMap = t.normalMap; torp.needsUpdate = true;
  }).catch(() => { /* plain colours */ });
  M.mats = { hull, glow, torp };
  return M.mats;
}

/** Box-projected UVs (metres / tile) and one vertex colour for a part. */
function dress(geo, col, tile = 2.4) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2), c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ax >= ay && ax >= az) { uv[i * 2] = z / tile; uv[i * 2 + 1] = y / tile; } else if (ay >= az) { uv[i * 2] = x / tile; uv[i * 2 + 1] = z / tile; } else { uv[i * 2] = x / tile; uv[i * 2 + 1] = y / tile; }
    const cc = typeof col === 'function' ? col(x, y, z) : col; c.set(cc, i * 3);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
const DARK = [0.24, 0.26, 0.28], RED = [0.5, 0.17, 0.13];
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Hull radius along the length (z from -HALF stern to +HALF bow). */
function hullR(z) {
  if (z > 7) return R * Math.sqrt(Math.max(0, 1 - ((z - 7) / 5) ** 2));
  if (z < -4) return R * Math.max(0.02, 1 - Math.pow((-4 - z) / 8, 1.6) * 0.82);
  return R;
}

/** The submarine mesh (origin = hull centre, +Z = bow). userData.prop spins. Shared by remote players. */
export function buildSubMesh(engine) {
  const m = mats(engine), parts = [];
  // pressure hull (lathe around Z), dark above and red-brown below the waterline
  const pts = [new THREE.Vector2(0, -HALF - 0.05)];
  for (let i = 0; i <= 48; i++) { const z = -HALF + (i / 48) * HALF * 2; pts.push(new THREE.Vector2(Math.max(0.001, hullR(z)), z)); }
  const hull = new THREE.LatheGeometry(pts, 40).rotateX(Math.PI / 2);
  {
    const p = hull.attributes.position, uv = hull.attributes.uv, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      uv.setXY(i, Math.atan2(x, -y) * R / 2.4, z / 2.4);
      const k = ss(-0.12 * R, -0.3 * R, y); c.set([DARK[0] + (RED[0] - DARK[0]) * k, DARK[1] + (RED[1] - DARK[1]) * k, DARK[2] + (RED[2] - DARK[2]) * k], i * 3);
    }
    hull.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(hull.toNonIndexed());
  }
  // sail (conning tower): rounded front, tapered back, extruded upwards
  const s = new THREE.Shape(); // shape x = across, shape y = -z (along)
  s.moveTo(0, -2.6);
  s.bezierCurveTo(0.62, -2.6, 0.68, -1.6, 0.66, -1.0); s.lineTo(0.3, 2.2); s.quadraticCurveTo(0, 2.5, -0.3, 2.2); s.lineTo(-0.66, -1.0);
  s.bezierCurveTo(-0.68, -1.6, -0.62, -2.6, 0, -2.6);
  const sail = new THREE.ExtrudeGeometry(s, { depth: 2.9, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2, curveSegments: 10 });
  sail.rotateX(-Math.PI / 2); sail.translate(0, R - 0.35, 2.4);
  parts.push(dress(sail.toNonIndexed(), DARK));
  const at = (geo, x, y, z, col = DARK, rx = 0, ry = 0, rz = 0) => { geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz); geo.translate(x, y, z); parts.push(dress(geo.index ? geo.toNonIndexed() : geo, col)); };
  const top = R - 0.35 + 2.96;
  at(new THREE.BoxGeometry(4.0, 0.1, 1.2), 0, R + 1.55, 3.3);                              // sail planes
  at(new THREE.CylinderGeometry(0.1, 0.1, 1.9, 10), 0, top + 0.95, 3.0);                     // periscope
  at(new THREE.CylinderGeometry(0.16, 0.12, 0.35, 10), 0, top + 1.9, 3.0, DARK, 0, 0, 0);     // periscope head
  at(new THREE.CylinderGeometry(0.05, 0.07, 2.4, 8), 0, top + 1.2, 2.1);                     // radio mast
  at(new THREE.BoxGeometry(0.22, 1.2, 0.5), 0, top + 0.6, 1.2);                              // snorkel
  at(new THREE.BoxGeometry(1.0, 0.1, 15.5), 0, R - 0.03, 0.3);                               // flat deck
  at(new THREE.CylinderGeometry(0.36, 0.36, 0.16, 16), 0, R + 0.08, -4.6);                   // hatches
  at(new THREE.CylinderGeometry(0.36, 0.36, 0.16, 16), 0, R + 0.08, 7.2);
  // cruciform stern: rudder (vertical) and stern planes
  at(new THREE.BoxGeometry(0.14, 3.9, 1.9), 0, 0, -10.2, DARK);
  at(new THREE.BoxGeometry(3.9, 0.14, 1.9), 0, 0, -10.2, RED);
  at(new THREE.CylinderGeometry(0.34, 0.2, 0.7, 14), 0, 0, -12.2, DARK, Math.PI / 2);        // shaft
  const body = new THREE.Mesh(mergeGeometries(parts), m.hull);
  body.castShadow = true; body.receiveShadow = true;
  const root = new THREE.Group(); root.name = 'submarine'; root.add(body);
  // propeller: seven twisted blades around a hub
  const pp = [];
  const hub = new THREE.ConeGeometry(0.3, 0.7, 14).rotateX(-Math.PI / 2); pp.push(dress(hub.toNonIndexed(), [0.55, 0.42, 0.26]));
  for (let i = 0; i < 7; i++) {
    const b = new THREE.BoxGeometry(0.06, 0.9, 0.34); b.rotateY(0.55); b.translate(0, 0.62, 0); b.rotateZ((i / 7) * Math.PI * 2);
    pp.push(dress(b.toNonIndexed(), [0.55, 0.42, 0.26])); // bronze
  }
  const prop = new THREE.Mesh(mergeGeometries(pp), m.hull); prop.position.z = -12.75; prop.castShadow = true; root.add(prop);
  root.userData.prop = prop;
  // navigation lights (port red, starboard green, white masthead)
  const lg = [];
  const lamp = (x, y, z, c) => { const g = new THREE.SphereGeometry(0.09, 8, 6).toNonIndexed(); g.translate(x, y, z); const col = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < col.length; i += 3) col.set(c, i); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); lg.push(g); };
  lamp(-0.7, R + 2.0, 3.6, [4, 0.25, 0.2]); lamp(0.7, R + 2.0, 3.6, [0.25, 4, 0.5]); lamp(0, top + 2.45, 2.1, [3.5, 3.4, 3.1]);
  root.add(new THREE.Mesh(mergeGeometries(lg), m.glow));
  return root;
}

// ---------------------------------------------------------------------------------------------- jetty
function buildPier(engine, assets, physics) {
  const P = PIER, group = new THREE.Group(); group.name = 'sub-pier';
  const wood = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.95, 0.9, 0.85), roughness: 0.9, metalness: 0 }));
  assets.pbr('weathered_planks').then((t) => { Object.assign(wood, t); wood.needsUpdate = true; }).catch(() => {});
  const steel = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x2e3236, roughness: 0.55, metalness: 0.7 }));
  assets.pbr('metal_plate_02', { arm: false }).then((t) => { steel.map = t.map; steel.normalMap = t.normalMap; steel.needsUpdate = true; }).catch(() => {});
  const ws = [], st = [];
  const W = (geo, x, y, z, rz = 0, tile = 2.5) => { geo.rotateZ(rz); geo.translate(x, y, z); ws.push(dress(geo.index ? geo.toNonIndexed() : geo, [1, 1, 1], tile)); };
  const sandY = (x) => (x <= 820 ? beachHeight(x) : seabedY(x, P.z));
  const y0 = sandY(P.x0);
  // deck (planks run across: texture u along the jetty) and the ramp up from the sand
  W(new THREE.BoxGeometry(P.x1 - P.rampEnd, 0.26, P.w), (P.rampEnd + P.x1) / 2, P.y - 0.13, P.z);
  const rl = Math.hypot(P.rampEnd - P.x0, P.y - y0), ra = Math.atan2(P.y - y0, P.rampEnd - P.x0);
  W(new THREE.BoxGeometry(rl, 0.26, P.w), (P.x0 + P.rampEnd) / 2, (y0 + P.y) / 2 - 0.13, P.z, ra);
  // posts down to the sand / sea floor, beams along both edges
  for (let x = P.rampEnd; x <= P.x1 + 0.1; x += 7) for (const s of [-1, 1]) {
    const bot = sandY(x) - 0.6, h = P.y - 0.2 - bot;
    W(new THREE.CylinderGeometry(0.17, 0.19, h, 10), x, bot + h / 2, P.z + s * (P.w / 2 - 0.15), 0, 1.2);
  }
  for (const s of [-1, 1]) W(new THREE.BoxGeometry(P.x1 - P.rampEnd, 0.22, 0.16), (P.rampEnd + P.x1) / 2, P.y - 0.36, P.z + s * (P.w / 2 - 0.08));
  // mooring bollards for the two boats
  for (const d of DOCKS) for (const dx of [-8, 8]) {
    const s = Math.sign(d.z - P.z), g = new THREE.CylinderGeometry(0.16, 0.2, 0.5, 12); g.translate(d.x + dx, P.y + 0.25, P.z + s * (P.w / 2 - 0.3));
    st.push(dress(g.toNonIndexed(), [1, 1, 1], 1));
  }
  const wm = new THREE.Mesh(mergeGeometries(ws), wood); wm.castShadow = true; wm.receiveShadow = true; group.add(wm);
  const sm = new THREE.Mesh(mergeGeometries(st), steel); sm.castShadow = true; group.add(sm);
  for (const o of group.children) { o.matrixAutoUpdate = false; o.updateMatrix(); }
  // walkable / drivable surface: ramp + deck as one trimesh
  const zA = P.z - P.w / 2, zB = P.z + P.w / 2;
  const v = new Float32Array([P.x0, y0, zA, P.x0, y0, zB, P.rampEnd, P.y, zA, P.rampEnd, P.y, zB, P.x1, P.y, zA, P.x1, P.y, zB]);
  physics.addStaticTrimesh(v, new Uint32Array([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]));
  return group;
}

// ---------------------------------------------------------------------------------------------- the boat
export class Submarine {
  constructor(game, pos, yaw, home) {
    this.game = game; this.kind = 'sub'; this.home = home;
    this.mesh = buildSubMesh(game.engine); game.engine.scene.add(this.mesh);
    this.position = new THREE.Vector3(pos.x, pos.y, pos.z); this.yaw = yaw; this.pitch = 0; this.roll = 0;
    this.quaternion = new THREE.Quaternion(); this.speed = 0; this.vy = 0; this.floorY = -40; this._fT = 0;
    this.onGround = true; this.groundY = SEA_LEVEL; this.crashed = false; this._bumpT = 0;
    this._sync();
  }
  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get surfaceY() { return waveHeight(this.position.x, this.position.z, this.game.engine.time) - SURF; }
  /** Metres from the surfaced position down to the hull centre (0 = surfaced). */
  get depth() { return Math.max(0, this.surfaceY - this.position.y); }
  _sync() {
    _e.set(this.pitch, this.yaw, this.roll, 'YXZ'); this.quaternion.setFromEuler(_e);
    this.mesh.position.copy(this.position); this.mesh.quaternion.copy(this.quaternion);
  }
  /** Highest static surface below a point (sea floor, beach, jetty deck), searched from above the water. */
  _floorAt(x, z, fromY) {
    const h = this.game.physics.raycast({ x, y: fromY, z }, DOWN, 160, groups(0xffff, GROUP.STATIC));
    return h ? h.point.y : -80;
  }
  /** ctl: { fwd -1..1, turn -1..1, lift -1..1 }. Returns the HUD numbers. */
  update(dt, ctl) {
    const t = this.game.engine.time, P = this.position, surf = this.surfaceY;
    // engine and rudder
    const target = ctl.fwd > 0 ? ctl.fwd * 11 : ctl.fwd * 4;
    this.speed += (target - this.speed) * Math.min(1, dt * (Math.abs(target) > Math.abs(this.speed) ? 0.32 : 0.55));
    const steer = clamp(Math.abs(this.speed) / 3, 0.2, 1) * (this.speed < -0.2 ? -1 : 1);
    this.yaw -= ctl.turn * 0.42 * steer * dt;
    // ballast: Space up, Shift down, otherwise the boat holds its depth
    this.vy += (ctl.lift * 3.2 - this.vy) * Math.min(1, dt * 1.2);
    const f = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this._fT -= dt;
    if (this._fT <= 0) {
      this._fT = 0.1;
      this.floorY = this._floorAt(P.x, P.z, P.y + R + 0.5);
      // look ahead (bow and both sides): shallow water, beach and the jetty stop the boat; a rising sea floor lifts it
      const dir = this.speed < -0.1 ? -1 : 1, rx = -f.z, rz = f.x;
      this.aheadY = -80;
      for (const side of [0, -1.7, 1.7]) this.aheadY = Math.max(this.aheadY, this._floorAt(P.x + f.x * dir * (HALF + 1.5) + rx * side, P.z + f.z * dir * (HALF + 1.5) + rz * side, SEA_LEVEL + 3));
      this.aheadDir = dir;
    }
    const minAhead = (this.aheadY ?? -80) + R + 0.35;
    const pushing = Math.abs(this.speed) > 0.15 && Math.sign(this.speed) === this.aheadDir;
    if (pushing && minAhead > surf + 0.05) {
      if (Math.abs(this.speed) > 3.5 && this._bumpT <= 0) { this.game.audio.play('thud'); this.game.cameraRig.addShake(0.25); this._bumpT = 1.5; }
      if (this._bumpT <= 0 || Math.abs(this.speed) > 0.3) this.blocked = 1.5;
      this.speed = -Math.sign(this.speed) * 0.5;
    } else if (pushing && minAhead > P.y) this.vy = Math.max(this.vy, Math.min(3, (minAhead - P.y) * 1.4));
    this._bumpT -= dt; this.blocked = Math.max(0, (this.blocked || 0) - dt);
    // other obstacles straight ahead (wrecks, steep walls)
    if (Math.abs(this.speed) > 0.5) {
      const d = f.clone().multiplyScalar(Math.sign(this.speed));
      for (const hy of [0, R + 2]) {
        const h = this.game.physics.raycast({ x: P.x, y: P.y + hy, z: P.z }, d, HALF + Math.abs(this.speed) * dt + 0.5, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
        if (h && Math.abs(h.normal.y) < 0.55) { if (Math.abs(this.speed) > 3.5) { this.game.audio.play('thud'); this.game.cameraRig.addShake(0.3); } this.speed *= -0.25; break; }
      }
    }
    P.x += f.x * this.speed * dt; P.z += f.z * this.speed * dt; P.y += this.vy * dt;
    // surface (follows the waves) and the sea floor
    // surfaced: rides the waves until the dive key floods the tanks
    if (P.y >= surf - 0.03 || (this.atSurface && ctl.lift >= 0)) { P.y = surf; this.vy = Math.min(this.vy, 0); this.atSurface = true; } else this.atSurface = false;
    const minY = this.floorY + R + 0.35;
    if (P.y < minY) { P.y = minY; this.vy = Math.max(this.vy, 0); }
    // open sea only: limits of the map
    const lx = clamp(P.x, DEEP.x0 - 40, 1960), lz = clamp(P.z, -1150, 1150); // where the detailed wavy ocean grid is
    if (lx !== P.x || lz !== P.z) { P.x = lx; P.z = lz; this.speed *= 0.3; this.edge = 2; }
    this.edge = Math.max(0, (this.edge || 0) - dt);
    // attitude: nose follows the ballast, a little roll in turns, rocking on the waves when surfaced
    const surfaced = this.atSurface;
    const tp = clamp(-this.vy * 0.07, -0.2, 0.2) + (surfaced ? 0.025 * Math.sin(t * 0.9 + P.x * 0.05) : 0);
    this.pitch += (tp - this.pitch) * Math.min(1, dt * 2);
    this.roll += ((ctl.turn * 0.07 * clamp(Math.abs(this.speed) / 8, 0, 1) + (surfaced ? 0.03 * Math.sin(t * 0.7 + P.z * 0.04) : 0)) - this.roll) * Math.min(1, dt * 2);
    this.mesh.userData.prop.rotation.z += this.speed * dt * 2.2;
    this._sync();
    this._effects(dt, surfaced);
    this.groundY = this.floorY; this.onGround = surfaced && Math.abs(this.speed) < 2;
    return { kmh: Math.round(Math.abs(this.speed) * 3.6), depth: Math.round(this.depth), floor: Math.round(Math.max(0, P.y - this.floorY - R)), surfaced };
  }
  /** Bubbles from the propeller under water, wake on the surface. */
  _effects(dt, surfaced) {
    const sm = this.game.smoke; if (!sm) return;
    const cam = this.game.engine.camera.position; if (cam.distanceToSquared(this.position) > 160 * 160) return;
    const s = Math.abs(this.speed), back = this.mesh.localToWorld(_v.set(0, 0, -HALF - 1));
    if (!surfaced) {
      if (Math.random() < dt * (2 + s * 2.5)) sm.emit(back.x + (Math.random() - 0.5), back.y, back.z + (Math.random() - 0.5), (Math.random() - 0.5) * 0.4, 1.4, (Math.random() - 0.5) * 0.4, 1.4, 0.12, 0.97);
      if (this.vy > 0.5 && Math.random() < dt * 8) { const p = this.mesh.localToWorld(_v.set((Math.random() - 0.5) * 2, R, (Math.random() - 0.5) * 14)); sm.emit(p.x, p.y, p.z, 0, 1.8, 0, 1.4, 0.15, 0.97); }
    } else if (s > 2 && Math.random() < dt * s * 1.6) {
      sm.emit(back.x + (Math.random() - 0.5) * 2, SEA_LEVEL + 0.1, back.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 0.8, 0.25, (Math.random() - 0.5) * 0.8, 1.8, 1.4, 0.96);
    }
  }
  dispose() { this.mesh.removeFromParent(); }
}

// ---------------------------------------------------------------------------------------------- manager
export class Submarines {
  constructor(game) {
    this.game = game; M.assets = game.assets;
    this.parked = []; this.torps = []; this.view = 0; this.camYaw = 0; this.camPitch = 0.25; this._idle = 0; this.cool = 0; this._ping = 3;
  }
  /** Builds the jetty and puts the boats alongside it (after the city's physics exist). */
  build() {
    const g = this.game;
    g.engine.scene.add(buildPier(g.engine, g.assets, g.physics));
    DOCKS.forEach((d, i) => { const s = new Submarine(g, { x: d.x, y: SEA_LEVEL - SURF, z: d.z }, Math.PI / 2, this); s.dock = i; s.name = `U-Boot „Tiefsee ${i + 1}“`; this.parked.push(s); });
  }
  _nearest() {
    const p = this.game.player.position; let best = null, bd = 1e9;
    for (const s of this.parked) {
      // distance to the hull axis (the boat is long)
      const f = s.forward, dx = p.x - s.position.x, dz = p.z - s.position.z, a = clamp(dx * f.x + dz * f.z, -HALF, HALF);
      const d = Math.hypot(dx - f.x * a, dz - f.z * a);
      if (d < 6 && d < bd && Math.abs(p.y - s.position.y) < 5) { bd = d; best = s; }
    }
    return best;
  }
  hint() {
    const g = this.game, p = g.player;
    if (p.vehicle || g.plane || p.dead) return null;
    const s = this._nearest(); return s ? `<kbd>F</kbd> Einsteigen · <b>${s.name}</b>` : null;
  }
  tryBoard() {
    const g = this.game, p = g.player;
    if (g.plane || p.vehicle || p.ragdoll || p.dead) return false;
    const s = this._nearest(); if (!s) return false;
    this.parked.splice(this.parked.indexOf(s), 1);
    g.plane = s; g.freezeControls = true; g.audio.play('door');
    this.camYaw = 0; this.camPitch = 0.25; this._cam = null; this.view = 0;
    g.hud.notify(`<b>${s.name}</b> · ${this.keys()}`, 9000);
    return true;
  }
  keys() {
    return document.body.classList.contains('touch-on') ? 'Joystick vor/zurück/lenken · SPRUNG auftauchen · SPRINT tauchen · SCHUSS Torpedo · SICHT Brücke'
      : '<kbd>W</kbd>/<kbd>S</kbd> Fahrt · <kbd>A</kbd>/<kbd>D</kbd> lenken · <kbd>Leertaste</kbd> auftauchen · <kbd>Shift</kbd> tauchen · Klick Torpedo · <kbd>V</kbd> Brücke';
  }

  /** Called from Game._updatePlane while the player steers a boat. */
  drive(dt) {
    const g = this.game, sub = g.plane, p = g.player, input = g.input;
    const st = sub.update(dt, heliControls(input));
    p.teleport(sub.position.x, sub.position.y - 1, sub.position.z, p.heading); p.char.root.visible = false;
    if (input.action('camera')) { this.view = 1 - this.view; g.hud.notify(this.view ? '<b>Brücke</b> (Sehrohr) · <kbd>V</kbd> zurück' : '<b>Außenansicht</b>', 1400); }
    this.camera(dt, sub, input);
    // torpedoes
    this.cool -= dt;
    if (input.action('fire') && this.cool <= 0) this._fire(sub);
    // sonar ping while submerged
    if (st.depth > 3) { this._ping -= dt; if (this._ping <= 0) { this._ping = 7; g.audio.play('sonar'); } } else this._ping = 1.5;
    const warn = sub.blocked > 0 ? ' · <b style="color:#ffb84d">Zu flach – hier geht es nicht weiter</b>' : sub.edge > 0 ? ' · <b style="color:#ffb84d">Ende des Seegebiets</b>' : '';
    const touch = document.body.classList.contains('touch-on'); // small screens: no key legend (shown when boarding)
    g.hud.hint(`${st.kmh} km/h · ${st.surfaced ? 'aufgetaucht' : `Tiefe ${st.depth} m`} · ${st.floor} m über Grund${warn}${touch ? '' : ' · ' + this.keys()} · <kbd>F</kbd> ${st.surfaced ? 'Aussteigen' : '(erst auftauchen)'}`);
    const boarded = g._boardLock; g._boardLock = false;
    if (!boarded && input.action('enter')) {
      if (!st.surfaced) { g.hud.notify('Erst auftauchen – <kbd>Leertaste</kbd> / SPRUNG', 2000); return; }
      this.leave(sub);
    }
  }
  /** Get out (surfaced): onto the jetty when alongside it, otherwise into the water next to the boat. */
  leave(sub) {
    const g = this.game, p = g.player, P = PIER;
    g.plane = null; g.freezeControls = false; this.parked.push(sub); sub.speed = 0; sub.vy = 0;
    g.engine.camera.fov = g.cameraRig.baseFov; g.engine.camera.updateProjectionMatrix();
    const nearPier = Math.abs(sub.position.z - P.z) < 12 && sub.position.x > P.rampEnd - 5 && sub.position.x < P.x1 + 16;
    if (nearPier) p.teleport(clamp(sub.position.x, P.rampEnd + 4, P.x1 - 1.5), P.y + 0.05, P.z, p.heading);
    else { const r = new THREE.Vector3(-sub.forward.z, 0, sub.forward.x); p.teleport(sub.position.x + r.x * 4.2, SEA_LEVEL - 1.2, sub.position.z + r.z * 4.2, sub.yaw); }
    p.char.root.visible = true; g.cameraRig.yaw = sub.yaw;
    g.audio.play('door');
  }

  /** Chase camera (mouse / right stick orbits) or the bridge view from the periscope. */
  camera(dt, sub, input) {
    const g = this.game, cam = g.engine.camera;
    const { dx, dy } = input.lookDelta();
    const sens = 0.0022 * g.settings.get('mouseSensitivity');
    if (Math.abs(dx) + Math.abs(dy) > 0.5) this._idle = 0; else this._idle += dt;
    this.camYaw -= dx * sens; this.camPitch = clamp(this.camPitch + dy * sens * (g.settings.get('invertY') ? -1 : 1), this.view ? -0.6 : -0.35, this.view ? 0.6 : 1.1);
    if (!this.view) this.camYaw = clamp(this.camYaw, -2.6, 2.6);
    if (this._idle > 1.5) this.camYaw *= Math.exp(-1.5 * dt);
    const yaw = sub.yaw + this.camYaw, cp = Math.cos(this.camPitch);
    const d = _v.set(Math.sin(yaw) * cp, -Math.sin(this.camPitch), Math.cos(yaw) * cp).clone();
    if (this.view) {
      const eye = sub.mesh.localToWorld(new THREE.Vector3(0, R + 4.9, 3.0));
      cam.position.copy(eye); cam.lookAt(eye.clone().add(d)); this._cam = null;
    } else {
      const tgt = sub.position.clone().setY(sub.position.y + 2.2);
      const want = tgt.clone().addScaledVector(d, -27).add(new THREE.Vector3(0, 3, 0));
      // surfaced: stay above the water; submerged: stay below it (no camera half in the waves)
      if (sub.depth < 1.5) want.y = Math.max(want.y, SEA_LEVEL + 2.2); else want.y = Math.min(want.y, SEA_LEVEL - 1.2);
      want.y = Math.max(want.y, sub.floorY + 1.5);
      this._cam = this._cam ? this._cam.lerp(want, Math.min(1, dt * 6)) : want;
      cam.position.copy(this._cam); cam.lookAt(tgt);
    }
    cam.fov += (g.cameraRig.baseFov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ torpedoes
  _fire(sub) {
    const g = this.game; this.cool = 2.5;
    const m = mats(g.engine);
    const o = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 3.2, 12).rotateX(Math.PI / 2), m.torp);
    const dir = sub.forward;
    const from = sub.position.clone().addScaledVector(dir, HALF + 2).setY(Math.min(sub.position.y - 0.4, SEA_LEVEL - 1.1));
    o.position.copy(from); o.lookAt(from.clone().add(dir)); g.engine.scene.add(o);
    this.torps.push({ o, dir, d: 0 });
    g.audio.play('rocket', { vol: 0.35 }); g.cameraRig.addShake(0.12);
    g.police.report(2, 'Torpedo');
  }
  _updateTorps(dt) {
    const g = this.game;
    for (const t of [...this.torps]) {
      const step = 30 * dt, P = t.o.position;
      const h = g.physics.raycast({ x: P.x, y: P.y, z: P.z }, t.dir, step + 1.6, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
      let hit = h ? P.clone().addScaledVector(t.dir, h.toi) : null;
      // other boats and players' boats count as targets
      if (!hit) for (const s of this.parked) if (s.position.distanceTo(P) < R + 1.2 || (Math.abs((P.x - s.position.x) * s.forward.z - (P.z - s.position.z) * s.forward.x) < R + 0.5 && Math.abs((P.x - s.position.x) * s.forward.x + (P.z - s.position.z) * s.forward.z) < HALF && Math.abs(P.y - s.position.y) < R + 0.5)) { hit = P.clone(); break; }
      if (!hit && g.mp) for (const r of g.mp.remotes.values()) if (r.planeKind === 'sub' && r.plane?.visible && r.pos.distanceTo(P) < HALF) { hit = P.clone(); break; }
      t.d += step; P.addScaledVector(t.dir, step);
      if (Math.random() < dt * 30) g.smoke?.emit(P.x - t.dir.x * 2, P.y, P.z - t.dir.z * 2, 0, 1.2, 0, 1.2, 0.12, 0.97);
      if (hit || t.d > 450) {
        t.o.removeFromParent(); t.o.geometry.dispose(); this.torps.splice(this.torps.indexOf(t), 1);
        if (hit) g.grenades.explode(hit, true, { r: 1.5, kind: 'rocket' });
      }
    }
  }

  update(dt) {
    const g = this.game, cam = g.engine.camera.position;
    for (const s of this.parked) if (s.position.distanceToSquared(cam) < 600 * 600) s.update(dt, ZERO);
    this._updateTorps(dt);
  }
  blips() { return this.parked.map((s) => ({ x: s.position.x, z: s.position.z, color: '#4ad0ff', shape: 'square', size: 6, name: s.name })); }
}
