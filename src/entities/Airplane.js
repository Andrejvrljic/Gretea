import * as THREE from 'three';
import { makeCanvas, canvasTexture, clamp } from '../core/utils.js';
import { GROUP, groups } from '../physics/Physics.js';
import { SEA_LEVEL } from '../world/CityLayout.js';
import { onRunway, GEAR_HEIGHT } from '../world/Airport.js';

/**
 * Wide-body four-engine airliner (own livery "NEON AIR"), ~70 m long, nose along +Z.
 * Arcade flight model: throttle, pitch, roll; banking turns the plane, stall below ~55 m/s.
 */
let _mats = null;
function materials(engine) {
  if (_mats) return _mats;
  // fuselage livery: u = around the body, v = along the body (tail -> nose)
  const W = 2048, H = 512, c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, W, H);
  // after the rotations: u 0 / 0.5 = sides, 0.25 = top, 0.75 = belly (deep blue with thin cheat lines)
  g.fillStyle = '#1b2fa8'; g.fillRect(W * 0.64, 0, W * 0.22, H);
  g.fillStyle = '#3b5cff'; g.fillRect(W * 0.62, 0, W * 0.015, H); g.fillRect(W * 0.865, 0, W * 0.015, H);
  // panel lines and light grime (makes the paint look like a real airframe)
  g.strokeStyle = 'rgba(80,90,100,0.18)'; g.lineWidth = 2;
  for (let v = 0; v < H; v += H / 26) { g.beginPath(); g.moveTo(0, v); g.lineTo(W, v); g.stroke(); }
  for (let u = 0; u < W; u += W / 16) { g.beginPath(); g.moveTo(u, 0); g.lineTo(u, H); g.stroke(); }
  const grime = g.createLinearGradient(0, 0, W, 0);
  grime.addColorStop(0.55, 'rgba(60,60,60,0)'); grime.addColorStop(0.75, 'rgba(60,60,60,0.10)'); grime.addColorStop(0.95, 'rgba(60,60,60,0)');
  g.fillStyle = grime; g.fillRect(0, 0, W, H);
  // passenger windows on both sides (u ~ 0.17 and 0.83)
  g.fillStyle = '#1c2230';
  for (const u of [0.035, 0.465]) for (let v = 0.12; v < 0.86; v += 0.012) g.fillRect(W * u - 9, H * v, 18, H * 0.006);
  // doors
  g.strokeStyle = '#9aa3ad'; g.lineWidth = 3;
  for (const u of [0.035, 0.465]) for (const v of [0.2, 0.45, 0.7, 0.86]) g.strokeRect(W * u - 22, H * v, 44, H * 0.022);
  // airline name on both sides (reads along the body)
  g.save(); g.fillStyle = '#1b2fa8'; g.font = 'italic 900 120px Arial, sans-serif';
  for (const [u, flip] of [[0.975, 1], [0.525, -1]]) {
    g.save(); g.translate(W * u, H * 0.62); g.rotate(flip * Math.PI / 2); if (flip > 0) g.scale(-1, 1); g.textAlign = 'center'; g.textBaseline = 'middle'; // the cylinder shows the texture mirrored from outside
    g.fillText('NEON AIR', 0, 0); g.restore();
  }
  g.restore();
  const livery = canvasTexture(c, { aniso: 8 });
  const paint = engine.prepMaterial(new THREE.MeshPhysicalMaterial({ map: livery, roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const blue = engine.prepMaterial(new THREE.MeshPhysicalMaterial({ color: 0x1b2fa8, roughness: 0.3, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1 }));
  const white = engine.prepMaterial(new THREE.MeshPhysicalMaterial({ color: 0xeef1f4, roughness: 0.32, metalness: 0.15, clearcoat: 0.8 }));
  const metal = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.35, metalness: 0.9 }));
  const dark = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x141820, roughness: 0.15, metalness: 0.6 }));
  _mats = { paint, blue, white, metal, dark };
  return _mats;
}

/** Builds the airliner mesh (shared by the local plane and the planes of other players). */
export function buildPlaneMesh(engine) {
  const M = materials(engine), root = new THREE.Group(); root.name = 'airliner';
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; root.add(m); return m; };
  // fuselage (cylinder along Z), nose and tail cones
  const body = new THREE.CylinderGeometry(3.1, 3.1, 52, 40, 1, true); body.rotateX(Math.PI / 2); body.rotateZ(Math.PI / 2);
  add(body, M.paint, 0, 0, 2);
  const nose = new THREE.SphereGeometry(3.1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2); nose.scale(1, 2.4, 1); nose.rotateX(Math.PI / 2);
  add(nose, M.white, 0, 0, 28);
  const tail = new THREE.CylinderGeometry(3.1, 0.6, 16, 40, 1, true); tail.rotateX(-Math.PI / 2); tail.translate(0, 1.2, 0);
  add(tail, M.white, 0, 0, -32);
  // 747-style upper deck hump
  const hump = new THREE.CylinderGeometry(2.3, 2.3, 18, 32, 1, false, -Math.PI / 2, Math.PI); hump.rotateX(Math.PI / 2); hump.scale(1, 0.9, 1);
  add(hump, M.white, 0, 2.2, 16);
  // cockpit windshield band
  const cw = new THREE.CylinderGeometry(3.12, 3.12, 1.1, 40, 1, true, -0.75, 1.5); cw.rotateX(Math.PI / 2 - 0.35); cw.rotateY(0);
  const wsh = add(cw, M.dark, 0, 1.4, 27.2); wsh.rotation.set(-0.35, 0, 0);
  // navigation lights (red left, green right, white tail) and strobes
  const nav = (c, x, y, z) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(6) })); m.position.set(x, y, z); root.add(m); return m; };
  nav(0xff2020, -32.3, -0.6, -11); nav(0x20ff40, 32.3, -0.6, -11); nav(0xffffff, 0, 1.4, -40);
  root.userData.strobes = [nav(0xffffff, -32.3, -0.3, -12.2), nav(0xffffff, 32.3, -0.3, -12.2), nav(0xff3030, 0, -3.2, 5)];
  // landing gear (shown near the ground)
  const gear = new THREE.Group(); gear.name = 'gear';
  const strut = new THREE.CylinderGeometry(0.25, 0.25, 2.4, 10), tyre = new THREE.CylinderGeometry(0.65, 0.65, 0.5, 18); tyre.rotateZ(Math.PI / 2);
  for (const [x, z] of [[0, 22], [-3.5, -2], [3.5, -2], [-7, 1], [7, 1]]) {
    const s1 = new THREE.Mesh(strut, M.metal); s1.position.set(x, -3.8, z); gear.add(s1);
    for (const dx of [-0.4, 0.4]) { const t = new THREE.Mesh(tyre, M.dark); t.position.set(x + dx, -4.95, z); t.castShadow = true; gear.add(t); }
  }
  root.add(gear); root.userData.gear = gear; gear.visible = false;
  // wings: swept trapezoid
  const wing = (side) => {
    const s = new THREE.Shape(); s.moveTo(0, 6); s.lineTo(side * 32, -10); s.lineTo(side * 32, -13); s.lineTo(0, -6); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.7, bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, -1.2, 2);
    add(geo, M.white);
    // winglet
    const wl = new THREE.BoxGeometry(0.3, 3.5, 2.5); wl.rotateZ(side * -0.35); add(wl, M.blue, side * 32.3, -0.2, -9.8);
  };
  wing(1); wing(-1);
  // engines (4) with intake ring and blue cowling
  for (const x of [-9, -18, 9, 18]) {
    const z = x === 9 || x === -9 ? 1.2 : -4.2;
    const eng = new THREE.CylinderGeometry(1.5, 1.2, 6, 28, 1, false); eng.rotateX(Math.PI / 2);
    add(eng, M.blue, x, -3.1, z);
    const ring = new THREE.TorusGeometry(1.45, 0.18, 10, 28); add(ring, M.metal, x, -3.1, z + 3);
    const fan = new THREE.CircleGeometry(1.3, 24); add(fan, M.dark, x, -3.1, z + 2.9);
    const spin = new THREE.ConeGeometry(0.45, 0.9, 16); spin.rotateX(Math.PI / 2); add(spin, M.metal, x, -3.1, z + 3.2);
    const exh = new THREE.CylinderGeometry(0.9, 0.7, 1.2, 20, 1, true); exh.rotateX(Math.PI / 2); add(exh, M.metal, x, -3.1, z - 3.4);
    const pylon = new THREE.BoxGeometry(0.4, 1.8, 4); add(pylon, M.white, x, -1.8, z);
  }
  // horizontal stabilizers
  for (const side of [1, -1]) {
    const s = new THREE.Shape(); s.moveTo(0, 3); s.lineTo(side * 11, -3); s.lineTo(side * 11, -5); s.lineTo(0, -3); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, 1.4, -32);
    add(geo, M.white);
  }
  // vertical fin in blue with a white swirl stripe
  const fs = new THREE.Shape(); fs.moveTo(0, 0); fs.lineTo(-9, 12); fs.lineTo(-14, 12); fs.lineTo(-11, 0); fs.closePath();
  const fin = new THREE.ExtrudeGeometry(fs, { depth: 0.6, bevelEnabled: false }); fin.rotateY(Math.PI / 2); fin.translate(-0.3, 2.4, -27);
  add(fin, M.blue);
  return root;
}

/** Airliner flight data (the defaults); fighter jets pass their own (see MilitaryVehicles / Military). */
const _down = { x: 0, y: -1, z: 0 };
const AIRLINER = {
  kind: 'plane', name: 'Jumbojet', gear: GEAR_HEIGHT, thrust: 14, groundThrust: 12, maxSpeed: 260, groundMax: 120, takeoff: 78, liftV: [40, 25],
  pitchRate: 0.6, rollRate: 1.1, turn: 0.45, landMax: 120, camDist: 52, camH: 11, exitSide: 9, taxiSteer: 25, span: 31,
  /** Ground height where the plane may roll / land (null = not here). */
  ground: (x, z, pad = 5) => (onRunway(x, z, pad) ? 0 : null),
};

export class Airplane {
  constructor(game, pos, heading, opts = {}) {
    this.game = game;
    this.o = { ...AIRLINER, ...opts }; this.kind = this.o.kind; this.name = this.o.name;
    this.camDist = this.o.camDist; this.camH = this.o.camH; this.exitSide = this.o.exitSide;
    this.mesh = this.o.mesh ? this.o.mesh(game.engine) : buildPlaneMesh(game.engine); game.engine.scene.add(this.mesh);
    this.position = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.speed = this.o.startSpeed ?? 95; this.throttle = this.o.startSpeed === 0 ? 0 : 0.65; this.sink = 0; this.crashed = false;
    if (this.o.parked) { this.onGround = true; this.groundY = this.o.ground(pos.x, pos.z) ?? 0; this.position.y = this.groundY + this.o.gear; }
    this._sync();
  }
  get forward() { return new THREE.Vector3(0, 0, 1).applyQuaternion(this.quaternion); }
  /**
   * Height of ground the plane can land and roll on at (x, z): its airfield / runway, or else any flat solid surface
   * (road, square, beach, field, flat roof). null = water, a slope or nothing below.
   */
  _groundAt(x, z, pad, fromY, minNy = 0.97) {
    const gy = this.o.ground(x, z, pad);
    if (gy !== null) return gy;
    const h = this.game.physics.raycast({ x, y: fromY, z }, _down, 120, groups(0xffff, GROUP.STATIC));
    if (!h || h.normal.y < minNy || h.point.y < SEA_LEVEL + 0.25) return null;
    return h.point.y;
  }
  _sync() { this.mesh.position.copy(this.position); this.mesh.quaternion.copy(this.quaternion); }

  /** Controls: joystick/WASD = pitch (W / stick up = climb, S / stick down = descend) + roll, Shift/GAS = more thrust, Space/BREMSE = less. */
  update(dt, input) {
    const ax = input.moveAxis();
    this.t = (this.t || 0) + dt;
    const ud = this.mesh.userData; ud.strobes?.forEach((s, i) => { s.visible = (this.t * 1.1 + i * 0.07) % 1 < 0.06; });
    if (ud.gear) ud.gear.visible = this.onGround || this.position.y < 160;
    ud.afterburner?.(this.throttle > 0.85 ? (this.throttle - 0.85) / 0.15 : 0);
    const o = this.o;
    if (this.onGround) return this._ground(dt, input, ax);
    const more = input.down('ShiftLeft') || input.down('ShiftRight') || input.touch.buttons.has('gas');
    const less = input.down('Space') || input.down('ControlLeft') || input.touch.buttons.has('brake');
    this.throttle = clamp(this.throttle + ((more ? 0.45 : 0) - (less ? 0.45 : 0)) * dt, 0, 1);
    const ctrl = clamp(this.speed / (o.takeoff * 0.9), 0.2, 1.2);
    const q = this.quaternion, tmp = new THREE.Quaternion();
    tmp.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -ax.y * o.pitchRate * ctrl * dt); q.multiply(tmp);       // pitch: up = nose up
    tmp.setFromAxisAngle(new THREE.Vector3(0, 0, 1), ax.x * o.rollRate * ctrl * dt); q.multiply(tmp);        // roll
    // banked turn: yaw around world up from the bank angle
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const bank = Math.asin(clamp(-right.y, -1, 1));
    tmp.setFromAxisAngle(new THREE.Vector3(0, 1, 0), bank * o.turn * ctrl * dt); q.premultiply(tmp);
    q.normalize();
    const f = this.forward;
    // thrust, drag, gravity along the flight path
    this.speed += (this.throttle * o.thrust - 0.0011 * this.speed * this.speed - 9.8 * f.y) * dt;
    this.speed = clamp(this.speed, 0, o.maxSpeed);
    // stall: below ~55 m/s the wings stop carrying the plane
    const lift = clamp((this.speed - o.liftV[0]) / o.liftV[1], 0, 1);
    this.sink = this.sink + ((1 - lift) * 18 - this.sink) * Math.min(1, dt * 1.5);
    const vel = f.multiplyScalar(this.speed).add(new THREE.Vector3(0, -this.sink, 0));
    // collision: anything static/vehicles along the path, or the ground / sea
    const step = vel.length() * dt;
    const hit = this.game.physics.raycast(this.position, vel.clone().normalize(), step + 8, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
    this.position.addScaledVector(vel, dt);
    // touchdown: on the runway / airfield or any other flat ground (road, beach, field) with a gentle sink rate,
    // wings level and not too fast -> roll out; walls, slopes, water and steep descents are a crash
    const r2 = new THREE.Vector3(1, 0, 0).applyQuaternion(q), fw = this.forward;
    const gentle = Math.abs(r2.y) < 0.4 && vel.y > -11 && fw.y > -0.25; // forgiving limits: playable with a joystick
    const gy = this._groundAt(this.position.x, this.position.z, 0, this.position.y + 2);
    if (gy !== null && this.position.y < gy + o.gear + 0.5) {
      if (gentle && this.speed < o.landMax) { this.onGround = true; this.groundY = gy; this.position.y = gy + o.gear; this.landed = o.ground(this.position.x, this.position.z) !== null ? 'field' : 'off'; }
      else this.crashed = true;
    } else if (hit && !(hit.normal.y > 0.9 && gentle)) this.crashed = true; // a wall, a building, a slope ahead
    else if (gy === null && this.position.y < Math.max(SEA_LEVEL, 0) + 3) this.crashed = true; // into the sea
    this._sync();
    return { kmh: Math.round(this.speed * 3.6), alt: Math.round(this.position.y), thr: Math.round(this.throttle * 100) };
  }
  /** On the ground: roll, brake (less thrust / BREMSE), steer with left/right, pull up (S) above ~280 km/h to take off. */
  _ground(dt, input, ax) {
    const more = input.down('ShiftLeft') || input.down('ShiftRight') || input.touch.buttons.has('gas');
    const less = input.down('Space') || input.down('ControlLeft') || input.touch.buttons.has('brake');
    this.throttle = clamp(this.throttle + ((more ? 0.45 : 0) - (less ? 0.6 : 0)) * dt, 0, 1);
    const o = this.o;
    const heading = Math.atan2(this.forward.x, this.forward.z) - ax.x * clamp(this.speed / o.taxiSteer, 0, 1) * 0.35 * (o.taxiSteer < 10 ? 1.8 : 1) * dt;
    this.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.speed += (this.throttle * o.groundThrust - 0.0011 * this.speed * this.speed - (less ? 6 : 0.6)) * dt;
    this.speed = clamp(this.speed, 0, o.groundMax);
    const next = this.position.clone().addScaledVector(this.forward, this.speed * dt);
    // something in the way (hangar wall, parked plane, building, lamp post): stop, or crash when fast.
    // Checked from the nose and from both wing tips (an airliner on a street hits the houses with its wings)
    const gY = this.groundY ?? 0, right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quaternion);
    let blk = null;
    if (this.speed > 0.3) {
      const reach = this.speed * dt + o.gear * 1.6;
      for (const [sx, y] of [[0, gY + 1.2], [-1, gY + Math.max(1.2, o.gear - 1.2)], [1, gY + Math.max(1.2, o.gear - 1.2)]]) {
        const ox = this.position.x + right.x * sx * (o.span || 6), oz = this.position.z + right.z * sx * (o.span || 6);
        const h = this.game.physics.raycast({ x: ox, y, z: oz }, this.forward, sx ? this.speed * dt + 2 : reach, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
        if (h && h.point.y > gY + 0.6 && !(h.normal.y > 0.9)) { blk = h; break; }
      }
    }
    if (blk) { if (this.speed > 18) this.crashed = true; this.speed = 0; } else this.position.copy(next);
    const gy = this._groundAt(this.position.x, this.position.z, 60, this.position.y - o.gear + 3, 0.93);
    this.groundY = gy ?? this.groundY ?? 0; this.position.y = this.groundY + o.gear;
    if (ax.y > 0.3 && this.speed > o.takeoff) { // W / stick up: rotate and lift off
      this.onGround = false; this.position.y += 1;
      this.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.12));
    } else if (gy === null && this.speed > 25) this.crashed = true; // rolled into the water / down a slope
    this.sink = 0; this._sync();
    return { kmh: Math.round(this.speed * 3.6), alt: 0, thr: Math.round(this.throttle * 100), ground: true };
  }
  dispose() { this.mesh.removeFromParent(); }
}
