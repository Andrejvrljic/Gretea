import * as THREE from 'three';
import { makeCanvas, canvasTexture, clamp } from '../core/utils.js';
import { GROUP, groups } from '../physics/Physics.js';
import { SEA_LEVEL } from '../world/CityLayout.js';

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
  // passenger windows on both sides (u ~ 0.17 and 0.83)
  g.fillStyle = '#1c2230';
  for (const u of [0.035, 0.465]) for (let v = 0.12; v < 0.86; v += 0.012) g.fillRect(W * u - 9, H * v, 18, H * 0.006);
  // doors
  g.strokeStyle = '#9aa3ad'; g.lineWidth = 3;
  for (const u of [0.035, 0.465]) for (const v of [0.2, 0.45, 0.7, 0.86]) g.strokeRect(W * u - 22, H * v, 44, H * 0.022);
  // airline name on both sides (reads along the body)
  g.save(); g.fillStyle = '#1b2fa8'; g.font = 'italic 900 120px Arial, sans-serif';
  for (const [u, flip] of [[0.975, 1], [0.525, -1]]) {
    g.save(); g.translate(W * u, H * 0.62); g.rotate(flip * Math.PI / 2); g.scale(-1, 1); g.textAlign = 'center'; g.textBaseline = 'middle'; // the cylinder shows the texture mirrored from outside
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
  // cockpit windows
  const cw = new THREE.BoxGeometry(2.6, 0.55, 0.9); cw.rotateX(-0.6);
  add(cw, M.dark, 0, 3.0, 25.5);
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

export class Airplane {
  constructor(game, pos, heading) {
    this.game = game;
    this.mesh = buildPlaneMesh(game.engine); game.engine.scene.add(this.mesh);
    this.position = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.speed = 95; this.throttle = 0.65; this.sink = 0; this.crashed = false;
    this._sync();
  }
  get forward() { return new THREE.Vector3(0, 0, 1).applyQuaternion(this.quaternion); }
  _sync() { this.mesh.position.copy(this.position); this.mesh.quaternion.copy(this.quaternion); }

  /** Controls: joystick/WASD = pitch (W nose down) + roll, Shift/GAS = more thrust, Space/BREMSE = less. */
  update(dt, input) {
    const ax = input.moveAxis();
    const more = input.down('ShiftLeft') || input.down('ShiftRight') || input.touch.buttons.has('gas');
    const less = input.down('Space') || input.down('ControlLeft') || input.touch.buttons.has('brake');
    this.throttle = clamp(this.throttle + ((more ? 0.45 : 0) - (less ? 0.45 : 0)) * dt, 0, 1);
    const ctrl = clamp(this.speed / 70, 0.2, 1.2);
    const q = this.quaternion, tmp = new THREE.Quaternion();
    tmp.setFromAxisAngle(new THREE.Vector3(1, 0, 0), ax.y * 0.6 * ctrl * dt); q.multiply(tmp);        // pitch
    tmp.setFromAxisAngle(new THREE.Vector3(0, 0, 1), ax.x * 1.1 * ctrl * dt); q.multiply(tmp);        // roll
    // banked turn: yaw around world up from the bank angle
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const bank = Math.asin(clamp(-right.y, -1, 1));
    tmp.setFromAxisAngle(new THREE.Vector3(0, 1, 0), bank * 0.45 * ctrl * dt); q.premultiply(tmp);
    q.normalize();
    const f = this.forward;
    // thrust, drag, gravity along the flight path
    this.speed += (this.throttle * 14 - 0.0011 * this.speed * this.speed - 9.8 * f.y) * dt;
    this.speed = clamp(this.speed, 0, 260);
    // stall: below ~55 m/s the wings stop carrying the plane
    const lift = clamp((this.speed - 40) / 25, 0, 1);
    this.sink = this.sink + ((1 - lift) * 18 - this.sink) * Math.min(1, dt * 1.5);
    const vel = f.multiplyScalar(this.speed).add(new THREE.Vector3(0, -this.sink, 0));
    // collision: anything static/vehicles along the path, or the ground / sea
    const step = vel.length() * dt;
    const hit = this.game.physics.raycast(this.position, vel.clone().normalize(), step + 8, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
    this.position.addScaledVector(vel, dt);
    if (hit || this.position.y < Math.max(SEA_LEVEL, 0) + 3) this.crashed = true;
    this._sync();
    return { kmh: Math.round(this.speed * 3.6), alt: Math.round(this.position.y), thr: Math.round(this.throttle * 100) };
  }
  dispose() { this.mesh.removeFromParent(); }
}
