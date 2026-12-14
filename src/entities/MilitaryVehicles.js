import * as THREE from 'three';
import { makeCanvas, canvasTexture, clamp } from '../core/utils.js';
import { VEHICLE_SPECS } from './VehiclePhysics.js';
import { lightMats } from './VehicleModels.js';
import { GROUP, groups } from '../physics/Physics.js';
import { SEA_LEVEL } from '../world/CityLayout.js';

/**
 * Fort Solana's vehicles (all original designs): the "Bison" main battle tank (drives with the normal car physics,
 * tracked steering, turret follows the camera), the "Kestrel" attack helicopter with a chin cannon and the
 * "Falke" fighter jet. Surfaces use Poly Haven photo scans (CC0): worn green paint on steel for the armour,
 * rusty grating for the track links, and the scans' normal/roughness maps under the aircraft paint.
 */

// tracked vehicle: heavy, slow, steers with both axles and turns on the spot
VEHICLE_SPECS.tank = {
  name: 'Kampfpanzer Bison', mass: 9000, power: 210e3, maxTorque: 1600, redline: 2800, idle: 650, gears: [5.0, 3.2, 2.1, 1.4, 1.0], final: 7.0,
  drive: 'awd', grip: 3.4, wheelRadius: 0.45, wheelBase: 4.6, track: 2.7, halfExtents: [1.78, 0.95, 3.55], comY: -0.6,
  susp: { rest: 0.3, stiff: 46, comp: 4.2, relax: 4.8, travel: 0.16 }, cd: 0.9, area: 7, down: 0, maxSteer: 0.42, brake: 42000, tracked: true, side: 0.9,
};

// ---------------------------------------------------------------------------------------------- textures / materials
const TEX = { set: null, loading: null };
const MATS = { list: [] };
/** Loads the photo-scan sets once (called by the base before vehicles appear; materials pick them up when ready). */
export function loadMilitaryTextures(assets) {
  if (!TEX.loading) {
    TEX.loading = Promise.all([assets.pbr('green_metal_rust', { lite: true }), assets.pbr('metal_grate_rusty', { lite: true }), assets.pbr('metal_plate_02', { arm: false })]).then(([paint, grate, plate]) => {
      TEX.set = { paint, grate, plate };
      for (const f of MATS.list) f();
      return TEX.set;
    });
  }
  return TEX.loading;
}
/** Runs `apply(set)` now if the scans are loaded, otherwise as soon as they are. */
function withTex(apply) { if (TEX.set) apply(TEX.set); else MATS.list.push(() => apply(TEX.set)); }

/** Box-projected UVs in metres / tile: photo textures keep their real-world scale on every face. */
function boxUV(geo, tile = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal; if (!n) geo.computeVertexNormals();
  const nn = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nn.getX(i)), ay = Math.abs(nn.getY(i)), az = Math.abs(nn.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

let _m = null;
function mats(engine) {
  if (_m) return _m;
  const std = (o) => engine.prepMaterial(new THREE.MeshStandardMaterial(o));
  const armour = std({ color: 0xc9cfb4, roughness: 0.8, metalness: 0.35 });
  const track = std({ color: 0x6a645c, roughness: 0.75, metalness: 0.7 });
  const steel = std({ color: 0x3d403b, roughness: 0.5, metalness: 0.8 });
  const rubber = std({ color: 0x1b1b1a, roughness: 0.92, metalness: 0 });
  const gunmetal = std({ color: 0x2a2c2a, roughness: 0.42, metalness: 0.85 });
  // aircraft paint: matte military finish with panel lines; the scan adds surface relief and roughness variation
  const panel = (base, lines) => {
    const c = makeCanvas(1024, 1024), g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 1024, 1024);
    g.strokeStyle = lines; g.lineWidth = 2;
    for (let i = 0; i < 1024; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.stroke(); g.beginPath(); g.moveTo(0, i + 40); g.lineTo(1024, i + 40); g.stroke(); }
    g.fillStyle = 'rgba(30,30,30,0.35)'; for (let x = 6; x < 1024; x += 128) for (let y = 10; y < 1024; y += 22) g.fillRect(x, y, 3, 3); // rivets
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.04})`; g.fillRect(Math.random() * 1024, Math.random() * 1024, 4 + Math.random() * 30, 2 + Math.random() * 12); }
    const t = canvasTexture(c, { repeat: true, aniso: 8 }); return t;
  };
  const heli = std({ map: panel('#59613f', 'rgba(25,28,18,0.45)'), roughness: 0.72, metalness: 0.25 });
  const jet = std({ map: panel('#5d656e', 'rgba(28,30,34,0.45)'), roughness: 0.62, metalness: 0.22 });
  const glass = engine.prepMaterial(new THREE.MeshPhysicalMaterial({ color: 0x1a2630, roughness: 0.04, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.82 }));
  const white = std({ color: 0xe8e8e4, roughness: 0.5, metalness: 0.1 });
  const nozzle = std({ color: 0x3a3632, roughness: 0.45, metalness: 0.9 });
  withTex(({ paint, grate, plate }) => {
    Object.assign(armour, { map: paint.map, normalMap: paint.normalMap, roughnessMap: paint.roughnessMap, metalnessMap: paint.metalnessMap, aoMap: paint.aoMap }); armour.needsUpdate = true;
    Object.assign(track, { map: grate.map, normalMap: grate.normalMap, roughnessMap: grate.roughnessMap, metalnessMap: grate.metalnessMap }); track.needsUpdate = true;
    for (const m of [heli, jet]) { m.normalMap = paint.normalMap; m.normalScale = new THREE.Vector2(0.35, 0.35); m.roughnessMap = paint.roughnessMap; m.needsUpdate = true; }
    for (const m of [steel, gunmetal, nozzle]) { m.map = plate.map; m.normalMap = plate.normalMap; m.needsUpdate = true; }
  });
  _m = { armour, track, steel, rubber, gunmetal, heli, jet, glass, white, nozzle };
  return _m;
}

function light(geo, slot, lm) {
  const m = new THREE.Mesh(geo, lm.material);
  const SLOT = { head: 0, tail: 1, reverse: 2, sirenR: 3, sirenB: 4 }[slot];
  geo.setAttribute('ltype', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(SLOT), 1));
  return m;
}
/** Extrudes a side profile (points [z, y]) across the width (x). */
function profile(pts, width, bevel = 0) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 });
  g.rotateY(-Math.PI / 2); g.translate(width / 2, 0, 0); // shape x -> world z, extrusion -> world x
  return g;
}

// ---------------------------------------------------------------------------------------------- tank
/**
 * Builds the tank for the vehicle factory: { shell, wheels, lights, height, wheelRadius }. The four physics wheels
 * are invisible; the visible road wheels and the scrolling track belts are part of the shell.
 */
/** Per-tank parts after the template was cloned: turret, gun, muzzle and an own track material (scrolling links). */
export function tankParts(shell, engine) {
  const turret = shell.getObjectByName('turret'), gun = shell.getObjectByName('gun'), muzzle = shell.getObjectByName('muzzle');
  const tracks = []; shell.traverse((o) => { if (o.name === 'track') tracks.push(o); });
  const mat = tracks[0].material.clone(); mat.userData = {}; engine.prepMaterial(mat);
  withTex(({ grate }) => { mat.map = grate.map.clone(); mat.normalMap = grate.normalMap; mat.roughnessMap = grate.roughnessMap; mat.metalnessMap = grate.metalnessMap; mat.needsUpdate = true; });
  for (const t of tracks) t.material = mat;
  return { turret, gun, muzzle, trackMat: mat, yaw: 0, pitch: 0, scroll: 0,
    /** Scrolls the track links with the hull speed. */
    roll(dist) { this.scroll += dist; if (mat.map) mat.map.offset.x = (-this.scroll / 0.5) % 1; } };
}

export function buildTankModel(engine) {
  const M = mats(engine), lm = lightMats();
  const shell = new THREE.Group(); shell.name = 'tank';
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = shell) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  // track belts: rounded side profile, 0.62 m wide
  const L = 6.9, TR = 0.46;
  const belt = new THREE.Shape(); belt.moveTo(-L / 2 + TR, 0); belt.lineTo(L / 2 - TR, 0); belt.absarc(L / 2 - TR, TR, TR, -Math.PI / 2, Math.PI / 2, false);
  belt.lineTo(-L / 2 + TR + 0.2, TR * 2 + 0.05); belt.absarc(-L / 2 + TR, TR, TR, Math.PI / 2, Math.PI * 1.5, false);
  for (const sx of [-1, 1]) {
    const g = new THREE.ExtrudeGeometry(belt, { depth: 0.62, bevelEnabled: false, curveSegments: 10 }); g.rotateY(-Math.PI / 2); g.translate(0.31, 0, 0);
    boxUV(g, 0.5); add(g, M.track, sx * 1.46, 0, 0).name = 'track';
    // road wheels, drive sprocket (rear) and idler (front)
    for (let i = 0; i < 6; i++) { const w = new THREE.CylinderGeometry(0.36, 0.36, 0.1, 18); w.rotateZ(Math.PI / 2); add(w, M.steel, sx * 1.78, 0.42, -2.45 + i * 0.98); const t = new THREE.CylinderGeometry(0.2, 0.2, 0.12, 12); t.rotateZ(Math.PI / 2); add(t, M.gunmetal, sx * 1.8, 0.42, -2.45 + i * 0.98); }
    for (const [z, r] of [[-3.0, 0.38], [3.0, 0.34]]) { const w = new THREE.CylinderGeometry(r, r, 0.12, 14); w.rotateZ(Math.PI / 2); add(w, M.gunmetal, sx * 1.79, 0.48, z); }
    // armoured side skirt over the upper run
    add(boxUV(new THREE.BoxGeometry(0.06, 0.5, 6.0), 1), M.armour, sx * 1.81, 0.78, -0.1);
  }
  // hull: lower body between the tracks, upper hull over the tracks with a sloped glacis
  add(boxUV(new THREE.BoxGeometry(2.3, 0.75, 6.6), 1), M.armour, 0, 0.62, 0);
  const upper = profile([[-3.45, 1.0], [3.0, 1.0], [3.55, 0.62], [3.6, 0.95], [2.4, 1.42], [-3.35, 1.46], [-3.45, 1.3]], 3.6, 0.02);
  boxUV(upper, 1); add(upper, M.armour, 0, 0, 0);
  // engine deck grilles, exhausts, tools, fenders lights
  add(boxUV(new THREE.BoxGeometry(2.6, 0.04, 1.4), 0.5), M.track, 0, 1.47, -2.6);
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.5, 0.25, 0.08), M.gunmetal, sx * 1.0, 1.15, -3.47);
    const hl = new THREE.BoxGeometry(0.18, 0.12, 0.06); add(boxUV(new THREE.BoxGeometry(0.3, 0.22, 0.2), 1), M.armour, sx * 1.45, 1.12, 3.0);
    const h = light(hl, 'head', lm); h.position.set(sx * 1.45, 1.12, 3.11); shell.add(h);
    const tl = light(new THREE.BoxGeometry(0.14, 0.1, 0.05), 'tail', lm); tl.position.set(sx * 1.55, 1.25, -3.47); shell.add(tl);
  }
  // details: driver hatch + periscopes, spare track links on the glacis, tow cables, fender stowage boxes
  add(new THREE.CylinderGeometry(0.34, 0.36, 0.1, 16), M.armour, 0.7, 1.47, 2.15);
  for (const x of [0.45, 0.7, 0.95]) add(new THREE.BoxGeometry(0.16, 0.1, 0.1), M.gunmetal, x, 1.5, 2.45);
  for (let i = 0; i < 5; i++) { const l = boxUV(new THREE.BoxGeometry(0.62, 0.06, 0.18), 0.5); l.rotateX(-0.55); add(l, M.track, -0.9 + i * 0.002, 1.24 - i * 0.03, 2.75 + i * 0.16); }
  for (const sx of [-1, 1]) {
    const cab = new THREE.TorusGeometry(0.16, 0.025, 6, 18); cab.rotateY(Math.PI / 2); add(cab, M.gunmetal, sx * 1.62, 1.25, -2.4);
    add(boxUV(new THREE.BoxGeometry(0.5, 0.4, 1.6), 1), M.armour, sx * 1.52, 1.66, -1.2);
    add(new THREE.BoxGeometry(0.1, 0.18, 0.3), M.gunmetal, sx * 0.6, 0.85, 3.52); // tow hooks
  }
  // turret (yaw) with gun (pitch)
  const turret = new THREE.Group(); turret.name = 'turret'; turret.position.set(0, 1.45, -0.35); shell.add(turret);
  const tpts = [[-1.45, -1.9], [1.45, -1.9], [1.62, 0.6], [1.0, 1.95], [-1.0, 1.95], [-1.62, 0.6]];
  const ts = new THREE.Shape(tpts.map(([x, z]) => new THREE.Vector2(x, z)));
  const tg = new THREE.ExtrudeGeometry(ts, { depth: 0.82, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 }); tg.rotateX(Math.PI / 2); tg.translate(0, 0.82, 0);
  { const q = tg.attributes.position; for (let i = 0; i < q.count; i++) if (q.getY(i) > 0.45) { q.setX(i, q.getX(i) * 0.88); q.setZ(i, q.getZ(i) * 0.94 - 0.06); } tg.computeVertexNormals(); } // sloped turret sides
  boxUV(tg, 1); add(tg, M.armour, 0, 0, 0, turret);
  add(boxUV(new THREE.BoxGeometry(2.4, 0.55, 0.9), 1), M.armour, 0, 0.42, -2.25, turret); // bustle
  add(boxUV(new THREE.BoxGeometry(2.6, 0.08, 1.0), 0.5), M.track, 0, 0.75, -2.3, turret); // stowage rack
  for (const [x, z, r] of [[-0.55, -0.6, 0.38], [0.6, -0.3, 0.32]]) { add(new THREE.CylinderGeometry(r, r + 0.04, 0.22, 16), M.armour, x, 0.95, z, turret); }
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) { const c = new THREE.CylinderGeometry(0.06, 0.06, 0.32, 8); c.rotateX(Math.PI / 2 - 0.4); add(c, M.gunmetal, sx * (1.55 + i * 0.01), 0.55 + i * 0.1, 0.4 - i * 0.05, turret); }
  add(new THREE.CylinderGeometry(0.015, 0.015, 2.4, 4), M.gunmetal, -1.0, 1.9, -1.6, turret); // antenna
  { const mg = new THREE.CylinderGeometry(0.03, 0.03, 1.1, 6); mg.rotateX(Math.PI / 2); add(mg, M.gunmetal, -0.55, 1.25, -0.2, turret); }
  // sights
  add(boxUV(new THREE.BoxGeometry(0.4, 0.35, 0.5), 1), M.armour, 0.95, 1.0, 0.7, turret);
  const gun = new THREE.Group(); gun.name = 'gun'; gun.position.set(0, 0.42, 1.9); turret.add(gun);
  add(boxUV(new THREE.BoxGeometry(0.9, 0.6, 0.5), 1), M.armour, 0, 0, 0.1, gun);            // mantlet
  { const b = new THREE.CylinderGeometry(0.085, 0.12, 5.4, 16); b.rotateX(Math.PI / 2); add(b, M.armour, 0, 0, 3.0, gun); }
  { const f = new THREE.CylinderGeometry(0.17, 0.17, 0.9, 16); f.rotateX(Math.PI / 2); add(f, M.armour, 0, 0, 3.2, gun); } // fume extractor
  { const mz = new THREE.CylinderGeometry(0.12, 0.12, 0.35, 12); mz.rotateX(Math.PI / 2); add(mz, M.gunmetal, 0, 0, 5.7, gun); }
  const muzzle = new THREE.Object3D(); muzzle.name = 'muzzle'; muzzle.position.set(0, 0, 5.95); gun.add(muzzle);
  const wheels = [0, 1, 2, 3].map(() => new THREE.Group());
  return { shell, wheels, lights: lm, paint: null, height: 2.6, wheelRadius: VEHICLE_SPECS.tank.wheelRadius, hasProxy: false };
}

// ---------------------------------------------------------------------------------------------- helicopter
/** Attack helicopter mesh, origin on the ground under the skids, nose along +Z. userData.spin(dt, rate). */
export function buildHeliMesh(engine) {
  const M = mats(engine), root = new THREE.Group(); root.name = 'heli';
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = root) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  // narrow fuselage: lathe along z, squeezed sideways
  const prof = [[0, 4.6], [0.35, 4.4], [0.62, 3.8], [0.85, 2.6], [0.98, 0.8], [1.0, -0.8], [0.85, -2.2], [0.5, -3.4], [0.34, -4.2]];
  const lg = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 28); lg.rotateX(Math.PI / 2); lg.scale(0.72, 1.05, 1);
  boxUV(lg, 2); add(lg, M.heli, 0, 2.1, 0);
  // tail boom, fin, stabiliser
  const boom = new THREE.CylinderGeometry(0.2, 0.36, 6.2, 16); boom.rotateX(Math.PI / 2); boxUV(boom, 2); add(boom, M.heli, 0, 2.45, -7.0);
  const fin = profile([[0, 0], [0.9, 0], [0.4, 2.1], [-0.5, 2.3], [-0.7, 0.3]], 0.14); boxUV(fin, 1); add(fin, M.heli, 0, 2.4, -10.2);
  add(boxUV(new THREE.BoxGeometry(2.6, 0.07, 0.65), 1), M.heli, 0, 2.55, -9.2);
  // stepped tandem canopy
  for (const [z, y, s] of [[2.7, 2.65, 0.8], [1.1, 2.95, 0.88]]) { const c = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2); c.scale(0.62 * s, 0.75 * s, 1.15 * s); add(c, M.glass, 0, y, z); }
  // engines and rotor mast fairing
  for (const sx of [-1, 1]) { const e = new THREE.CylinderGeometry(0.38, 0.42, 2.6, 16); e.rotateX(Math.PI / 2); boxUV(e, 2); add(e, M.heli, sx * 0.72, 3.05, -0.9); const ex = new THREE.CylinderGeometry(0.3, 0.26, 0.5, 12, 1, true); ex.rotateX(Math.PI / 2); add(ex, M.nozzle, sx * 0.76, 3.05, -2.4); }
  add(boxUV(new THREE.BoxGeometry(1.0, 0.6, 2.4), 1), M.heli, 0, 3.25, -0.4);
  // stub wings with rocket pods and missiles
  for (const sx of [-1, 1]) {
    add(boxUV(new THREE.BoxGeometry(1.9, 0.12, 0.95), 1), M.heli, sx * 1.55, 2.25, -0.2);
    const pod = new THREE.CylinderGeometry(0.24, 0.24, 1.6, 14); pod.rotateX(Math.PI / 2); add(pod, M.heli, sx * 1.7, 1.95, -0.1);
    for (let k = 0; k < 2; k++) { const ms = new THREE.CylinderGeometry(0.08, 0.08, 1.5, 8); ms.rotateX(Math.PI / 2); add(ms, M.white, sx * (2.3 + k * 0.18), 2.05, -0.15); }
  }
  // chin cannon (turns with the aim)
  const chin = new THREE.Group(); chin.position.set(0, 1.42, 3.4); root.add(chin);
  add(new THREE.SphereGeometry(0.28, 14, 10), M.gunmetal, 0, 0, 0, chin);
  const cg = new THREE.CylinderGeometry(0.05, 0.06, 1.4, 8); cg.rotateX(Math.PI / 2); add(cg, M.gunmetal, 0, -0.05, 0.75, chin);
  // skids
  for (const sx of [-1, 1]) {
    const sk = new THREE.CylinderGeometry(0.06, 0.06, 4.6, 8); sk.rotateX(Math.PI / 2); add(sk, M.gunmetal, sx * 1.15, 0.07, 0.3);
    for (const z of [-0.8, 1.6]) { const st = new THREE.CylinderGeometry(0.05, 0.05, 1.35, 6); st.rotateZ(sx * 0.35); add(st, M.gunmetal, sx * 0.92, 0.7, z); }
  }
  // main rotor: hub + 4 blades and a faint disc when spinning fast
  const rotor = new THREE.Group(); rotor.position.set(0, 3.95, -0.3); root.add(rotor);
  add(new THREE.CylinderGeometry(0.25, 0.32, 0.45, 12), M.gunmetal, 0, -0.15, 0, rotor);
  for (let i = 0; i < 4; i++) { const b = new THREE.BoxGeometry(0.42, 0.05, 6.4); b.translate(0, 0, 3.4); b.rotateY(i * Math.PI / 2); add(b, M.gunmetal, 0, 0, 0, rotor).castShadow = true; }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(6.6, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x202020, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.set(0, 3.95, -0.3); root.add(disc);
  const tail = new THREE.Group(); tail.position.set(0.18, 3.6, -10.0); root.add(tail);
  for (let i = 0; i < 2; i++) { const b = new THREE.BoxGeometry(0.04, 1.2, 0.18); b.translate(0, 0.6, 0); b.rotateX(i * Math.PI); add(b, M.gunmetal, 0, 0, 0, tail); }
  // navigation lights + strobe
  const nav = (c, x, y, z) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(5) })); m.position.set(x, y, z); root.add(m); return m; };
  nav(0xff2020, 2.5, 2.25, -0.2); nav(0x20ff40, -2.5, 2.25, -0.2); const strobe = nav(0xff3030, 0, 3.55, -1.8);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, -0.05, 1.5); chin.add(muzzle);
  let ang = 0, tang = 0, t = 0;
  root.userData = {
    chin, muzzle, rotor,
    /** rate 0..1 = rotor speed */
    spin(dt, rate) {
      t += dt; ang += Math.min(0.42, rate * 40 * dt); tang += Math.min(0.5, rate * 60 * dt);
      rotor.rotation.y = ang; tail.rotation.x = tang;
      disc.material.opacity = clamp((rate - 0.4) * 0.35, 0, 0.18); disc.visible = rate > 0.4;
      strobe.visible = rate > 0.1 && (t * 1.2) % 1 < 0.08;
    },
  };
  return root;
}

// ---------------------------------------------------------------------------------------------- fighter jet
/** Fighter jet mesh, origin at the fuselage centre (gear height 1.9 m), nose along +Z. */
export function buildJetMesh(engine) {
  const M = mats(engine), root = new THREE.Group(); root.name = 'jet';
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = root) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  const prof = [[0, 8.6], [0.25, 8.0], [0.6, 6.6], [0.9, 4.6], [1.05, 2.0], [1.1, -2.0], [1.05, -5.6], [0.9, -7.1]];
  const lg = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 28); lg.rotateX(Math.PI / 2); lg.scale(1.1, 0.82, 1);
  boxUV(lg, 2); add(lg, M.jet);
  const nose = new THREE.ConeGeometry(0.2, 0.7, 16); nose.rotateX(Math.PI / 2); add(nose, M.jet, 0, 0, 8.8);
  { const c = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2); c.scale(0.55, 0.6, 2.1); add(c, M.glass, 0, 0.55, 4.6); }
  // intakes
  for (const sx of [-1, 1]) { add(boxUV(new THREE.BoxGeometry(0.7, 0.9, 3.6), 1), M.jet, sx * 1.15, -0.2, 0.6); add(new THREE.BoxGeometry(0.55, 0.75, 0.05), M.nozzle, sx * 1.15, -0.2, 2.42); }
  // wings, tailplanes, twin canted fins
  const wing = (side, pts, y, thick, mat = M.jet) => { const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(side * x, z))); const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }); g.rotateX(Math.PI / 2); g.translate(0, y + thick / 2, 0); boxUV(g, 2); return add(g, mat); };
  for (const s of [-1, 1]) {
    wing(s, [[0.9, 2.2], [5.6, -3.2], [5.6, -4.2], [0.9, -4.6]], -0.05, 0.16);
    wing(s, [[0.8, -5.0], [3.3, -6.6], [3.3, -7.3], [0.8, -7.3]], -0.05, 0.1);
    const fin = profile([[0, 0], [2.4, 0], [0.6, 2.6], [-0.4, 2.6]], 0.1); boxUV(fin, 1); const f = add(fin, M.jet, s * 0.75, 0.5, -7.0); f.rotation.z = -s * 0.28;
    const ms = new THREE.CylinderGeometry(0.1, 0.1, 2.8, 10); ms.rotateX(Math.PI / 2); add(ms, M.white, s * 3.6, -0.35, -1.6);
    const nz = new THREE.CylinderGeometry(0.5, 0.42, 1.0, 18, 1, true); nz.rotateX(Math.PI / 2); add(nz, M.nozzle, s * 0.5, -0.05, -7.4);
  }
  // afterburner glow
  const ab = [];
  for (const s of [-1, 1]) { const c = new THREE.ConeGeometry(0.4, 3.2, 14, 1, true); c.rotateX(-Math.PI / 2); c.translate(0, 0, -1.6); const m = new THREE.Mesh(c, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.6, 0.6), transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })); m.position.set(s * 0.5, -0.05, -7.9); root.add(m); ab.push(m); }
  // landing gear
  const gear = new THREE.Group(); root.add(gear);
  for (const [x, z] of [[0, 5.0], [-1.4, -1.6], [1.4, -1.6]]) {
    const st = new THREE.CylinderGeometry(0.07, 0.07, 1.4, 8); const m = new THREE.Mesh(st, M.gunmetal); m.position.set(x, -1.0, z); gear.add(m);
    const ty = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 16); ty.rotateZ(Math.PI / 2); const t = new THREE.Mesh(ty, M.rubber); t.position.set(x, -1.54, z); t.castShadow = true; gear.add(t);
  }
  const nav = (c, x, y, z) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(5) })); m.position.set(x, y, z); root.add(m); return m; };
  nav(0xff2020, 5.6, 0.05, -3.4); nav(0x20ff40, -5.6, 0.05, -3.4);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0.9, 0.3, 5.0); root.add(muzzle);
  root.userData.gear = gear; root.userData.strobes = []; root.userData.muzzle = muzzle;
  root.userData.afterburner = (k) => { for (const m of ab) { m.material.opacity = k * 0.8; m.visible = k > 0.02; m.scale.set(1, 1, 0.6 + k * 0.8); } };
  return root;
}

// ---------------------------------------------------------------------------------------------- helicopter flight
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const DOWN = { x: 0, y: -1, z: 0 };
/**
 * Arcade helicopter: W/S fly forwards/backwards, A/D turn left/right, Space climb, Shift sink. Banks and pitches
 * with the manoeuvre. Lands on any flat ground; hitting things fast or a hard landing is a crash.
 * Used by the player and (with an AI controller) by the base's gunships.
 */
export class Helicopter {
  constructor(game, pos, heading, { ai = false } = {}) {
    this.game = game; this.kind = 'heli'; this.name = 'Kampfhubschrauber Kestrel';
    this.mesh = buildHeliMesh(game.engine); game.engine.scene.add(this.mesh);
    this.position = new THREE.Vector3(pos.x, pos.y, pos.z); this.vel = new THREE.Vector3();
    this.yaw = heading; this.pitch = 0; this.roll = 0; this.quaternion = new THREE.Quaternion();
    this.rotor = 0; this.onGround = true; this.crashed = false; this.health = 100; this.ai = ai;
    this.groundY = pos.y; this._gT = 0; this.speed = 0; this.camDist = 17; this.exitSide = 4;
    this._sync();
  }
  get forward() { return _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)).clone(); }
  _sync() {
    _e.set(this.pitch, this.yaw, this.roll, 'YXZ'); this.quaternion.setFromEuler(_e);
    this.mesh.position.copy(this.position); this.mesh.quaternion.copy(this.quaternion);
  }
  _ground() {
    const h = this.game.physics.raycast({ x: this.position.x, y: this.position.y + 2, z: this.position.z }, DOWN, 400, groups(0xffff, GROUP.STATIC));
    return h ? h.point.y : SEA_LEVEL - 50;
  }
  /** ctl: { fwd -1..1, turn -1..1 (right +), lift -1..1, side -1..1 }, powered: rotor driven. */
  update(dt, ctl, powered = true) {
    this.rotor = clamp(this.rotor + (powered ? dt / 2.5 : -dt / 6), 0, 1);
    this.mesh.userData.spin(dt, this.rotor);
    if (this.crashed) return this.stats();
    this._gT -= dt; if (this._gT <= 0) { this._gT = 0.1; this.groundY = this._ground(); }
    const lift = this.rotor > 0.85 ? 1 : 0;
    this.yaw -= ctl.turn * 1.45 * dt * (this.onGround ? 0.4 : 1);
    const f = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)), rx = -f.z, rz = f.x; // right = (-fz, 0, fx)
    // horizontal: thrust from the tilt, strong side drag (no drifting), weaker drag along the nose
    if (!this.onGround) {
      this.vel.x += (f.x * ctl.fwd * 17 + rx * (ctl.side || 0) * 9) * dt; this.vel.z += (f.z * ctl.fwd * 17 + rz * (ctl.side || 0) * 9) * dt;
      const vf = this.vel.x * f.x + this.vel.z * f.z, vs = this.vel.x * rx + this.vel.z * rz;
      const nf = vf * Math.exp(-0.26 * dt), ns = vs * Math.exp(-1.6 * dt);
      this.vel.x = f.x * nf + rx * ns; this.vel.z = f.z * nf + rz * ns;
    } else { this.vel.x *= Math.exp(-6 * dt); this.vel.z *= Math.exp(-6 * dt); }
    // vertical: hover holds the height, climb/sink up to 11 m/s; without rotor power it falls
    // near the ground the sink rate is limited (soft touchdown with the sink key held)
    const agl = this.position.y - this.groundY;
    const vyT = lift ? Math.max(ctl.lift * 11, ctl.lift < 0 ? -(1.2 + agl * 0.7) : -11) : -30;
    this.vel.y += (vyT - this.vel.y) * Math.min(1, dt * (lift ? 2.2 : 0.6));
    // lift-off: a clean first climb (otherwise the touchdown check below caught the first centimetre every frame and
    // the helicopter could never leave the ground at 60 fps)
    if (this.onGround && lift && ctl.lift > 0.2) { this.onGround = false; this.vel.y = Math.max(this.vel.y, 2.5); }
    if (this.onGround) this.vel.y = Math.max(0, this.vel.y);
    // attitude follows the controls (visual + where the gun points)
    const vf = this.vel.x * f.x + this.vel.z * f.z;
    this.pitch += ((this.onGround ? 0 : ctl.fwd * 0.22 + clamp(vf / 70, -0.1, 0.1)) - this.pitch) * Math.min(1, dt * 3);
    this.roll += ((this.onGround ? 0 : ctl.turn * 0.3 * clamp(Math.abs(vf) / 20 + 0.3, 0, 1) + (ctl.side || 0) * 0.2) - this.roll) * Math.min(1, dt * 3);
    // collisions along the path (body and rotor height)
    const sp = this.vel.length(); this.speed = sp;
    if (sp > 0.5) {
      _v.copy(this.vel).divideScalar(sp);
      for (const hy of [1.4, 3.9]) {
        const h = this.game.physics.raycast({ x: this.position.x, y: this.position.y + hy, z: this.position.z }, _v, sp * dt + (hy > 3 ? 6.5 : 3), groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
        if (h && h.point.y > this.groundY + 0.6) {
          if (sp > 13) { this.crashed = true; this.crashWhy = 'Kollision'; return this.stats(); }
          this.vel.multiplyScalar(-0.3); break;
        }
      }
    }
    this.position.addScaledVector(this.vel, dt);
    // touchdown (only while sinking or standing: never during the climb)
    if (this.vel.y <= 0.05 && this.position.y <= Math.max(this.groundY, SEA_LEVEL - 0.4) + 0.02) {
      if (this.groundY < SEA_LEVEL + 0.2 && !this.game?.grenades?.inCrater(this.position.x, this.position.z)) { this.crashed = true; this.crashWhy = 'Wasser'; return this.stats(); }
      if (!this.onGround && (this.vel.y < -8 || Math.hypot(this.vel.x, this.vel.z) > 22)) { this.crashed = true; this.crashWhy = 'Harte Landung'; return this.stats(); }
      this.position.y = this.groundY; if (!this.onGround) this.vel.y = 0;
      this.onGround = this.vel.y <= 0.01;
    }
    if (this.position.y > 900) { this.position.y = 900; this.vel.y = Math.min(0, this.vel.y); }
    this._sync();
    return this.stats();
  }
  stats() { return { kmh: Math.round(Math.hypot(this.vel.x, this.vel.z) * 3.6), alt: Math.round(this.position.y - Math.max(this.groundY, SEA_LEVEL)), ground: this.onGround, rotor: this.rotor }; }
  /** Takes damage (cannon fire, explosions); 0 = shot down. */
  hurt(n) { if (this.crashed) return; this.health -= n; if (this.health <= 0) { this.crashed = true; this.crashWhy = 'Abgeschossen'; } }
  /** Pulls the chin gun towards a world point. */
  aimAt(p) {
    const c = this.mesh.userData.chin; this.mesh.updateMatrixWorld(true);
    const local = c.parent.worldToLocal(_v.copy(p)).sub(c.position);
    const yaw = Math.atan2(local.x, local.z), pitch = -Math.atan2(local.y, Math.hypot(local.x, local.z));
    c.rotation.set(clamp(pitch, -0.2, 1.2), clamp(yaw, -1.6, 1.6), 0, 'YXZ');
  }
  dispose() { this.mesh.removeFromParent(); }
}

/** Player controls for the helicopter (keyboard / touch / pad). */
export function heliControls(input) {
  const ax = input.moveAxis();
  // Space (touch SPRUNG or GAS, pad A) climbs, Shift (touch SPRINT or BREMSE, pad X) sinks
  const pad = input._pad?.(), tb = input.touch.buttons;
  const up = input.down('Space') || tb.has('jump') || tb.has('gas') || !!pad?.buttons[0]?.pressed;
  const down = input.down('ShiftLeft') || input.down('ShiftRight') || input.down('ControlLeft') || tb.has('sprint') || tb.has('brake') || !!pad?.buttons[2]?.pressed;
  const side = (input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0);
  return { fwd: ax.y, turn: ax.x, lift: (up ? 1 : 0) - (down ? 1 : 0), side };
}
