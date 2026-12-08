import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLE_SPECS } from './VehiclePhysics.js';
import { patchMaterial } from '../core/utils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * Geometric level of detail for the detailed GLB cars. Each mesh gets simplified index buffers that share the
 * original vertex data. The error bound is absolute (metres) and chosen so that at the switch distance it stays
 * below one pixel: LOD1 (≤2 cm) from ~16 m, LOD2 (≤6 cm) from ~45 m (scaled up for 1440p/4K screens).
 */
export const LOD_CFG = { enabled: false, errors: [0.02, 0.06], normalWeight: 1, permissive: true }; // replaced by the far proxy below // enabled once verified pixel-identical at the switch distances
export const lodGeometries = new WeakMap(); // full-detail geometry -> [lod1, lod2]
export const meshoptReady = MeshoptSimplifier.ready;
/**
 * The error metric includes the vertex normals, not only the shape: glossy car paint shows every normal change
 * as a wobble in the reflections, so a level is only coarser where the shading stays the same.
 */
export function buildLods(root, cfg = LOD_CFG, force = false) {
  let before = 0; const after = cfg.errors.map(() => 0);
  root.traverse((m) => {
    if (!m.isMesh || !m.geometry.index) return;
    const g = m._lodHi || m.geometry;
    if (!force && lodGeometries.has(g)) return;
    const pos = g.attributes.position, nrm = g.attributes.normal;
    if (pos.isInterleavedBufferAttribute || !nrm || g.index.count < 600) return;
    const src = g.index.array instanceof Uint32Array ? g.index.array : Uint32Array.from(g.index.array);
    const positions = pos.array instanceof Float32Array ? pos.array : Float32Array.from(pos.array);
    const normals = nrm.array instanceof Float32Array ? nrm.array : Float32Array.from(nrm.array);
    const w = cfg.normalWeight;
    before += src.length / 3;
    const levels = cfg.errors.map((err, li) => {
      const flags = ['ErrorAbsolute']; if (cfg.permissive) flags.push('Permissive');
      const [idx] = MeshoptSimplifier.simplifyWithAttributes(src, positions, 3, normals, 3, [w, w, w], null, 3, err, flags);
      after[li] += idx.length / 3;
      if (idx.length > src.length * 0.85) return g; // not worth a separate level
      const lg = new THREE.BufferGeometry();
      for (const [k, a2] of Object.entries(g.attributes)) lg.setAttribute(k, a2);
      lg.setIndex(new THREE.BufferAttribute(idx, 1));
      if (!g.boundingSphere) g.computeBoundingSphere();
      lg.boundingSphere = g.boundingSphere; lg.boundingBox = g.boundingBox;
      lg.userData.shared = true;
      return lg;
    });
    lodGeometries.set(g, levels);
  });
  return { before, after };
}
export const PAINTS = [0xc81e1e, 0x1d3f8a, 0xf2f2f2, 0x111214, 0x8c9198, 0x2f6d4f, 0xd8b04a, 0x6b2d7a, 0x1a8fb0, 0xe2652b, 0x4a4f55, 0xa8a39a, 0x0f2b4a, 0x7a1c2a];

const matCache = new Map();
function cached(key, make) { if (!matCache.has(key)) matCache.set(key, make()); return matCache.get(key); }

/** Shared detail textures for all cars (set once the photo textures are loaded). */
export const carDetail = { metal: null, tyre: null }; // real photo textures / scans (Poly Haven)
export function paintMaterial(engine, color) {
  return engine.prepMaterial(new THREE.MeshPhysicalMaterial({ color, metalness: 0.45, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06,
  }));
}
// Trim parts (plastic, chrome, rubber, rims, plates) share ONE material; colour, roughness and
// metalness are stored per vertex so a whole car needs only a handful of draw calls.
const TRIM = {
  plastic: [0.082, 0.086, 0.09, 0.65, 0.1], chrome: [0.72, 0.72, 0.72, 0.12, 1.0], tire: [0.07, 0.07, 0.07, 0.92, 0.0],
  rim: [0.48, 0.5, 0.53, 0.28, 1.0], plate: [0.88, 0.86, 0.8, 0.5, 0.0], white: [0.9, 0.9, 0.9, 0.32, 0.35],
};
const TRIM_KIND = { plastic: 0, chrome: 1, tire: 2, rim: 3, plate: 4, white: 5 };
function trimMaterial(engine) {
  return cached('trim', () => {
    const m = engine.prepMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 }));
    patchMaterial(m, 'trim', (sh) => {
      sh.uniforms.tMetalD = { value: carDetail.metal || new THREE.Texture() };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 rm; attribute float tk; varying vec2 vRm; flat varying float vTk; varying vec2 vTUv; varying vec3 vON;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRm = rm; vTk = tk; vTUv = uv; vON = normal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRm; flat varying float vTk; varying vec2 vTUv; varying vec3 vON; uniform sampler2D tMetalD;')
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float k = floor(vTk + 0.5); bool cap = abs(normalize(vON).x) > 0.7; vec2 cu = vTUv - 0.5; float rr = length(cu) * 2.0; float ang = atan(cu.y, cu.x);
  if (k == 3.0) diffuseColor.rgb *= texture2D(tMetalD, vTUv * 2.0).rgb * 0.95;      // rims: brushed-metal photo texture
  else if (k == 4.0) diffuseColor.rgb = texture2D(tMetalD, vTUv).rgb * 1.5;       // plates: aluminium photo texture
}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRm.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRm.y;');
    });
    return m;
  });
}
function shared(engine) {
  return {
    glass: cached('glass', () => engine.prepMaterial(new THREE.MeshPhysicalMaterial({ color: 0x0b0f12, metalness: 0.2, roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.88 }))),
    trim: trimMaterial(engine),
  };
}
/** A mesh using the shared trim material; its look comes from TRIM[key] (baked into vertex attributes on merge). */
function tmesh(geo, key, engine) {
  const m = new THREE.Mesh(geo, trimMaterial(engine));
  const t = TRIM[key];
  m.userData.attrs = { color: [[t[0], t[1], t[2]], 3], rm: [[t[3], t[4]], 2], tk: [[TRIM_KIND[key] ?? 0], 1] };
  return m;
}

const LIGHT_SLOTS = { head: 0, tail: 1, reverse: 2, sirenR: 3, sirenB: 4, sign: 5 };
/** All lights of one vehicle share one material; each light keeps its own colour (uniform array). */
export function lightMats() {
  const colors = [new THREE.Color(0.9, 0.9, 0.85), new THREE.Color(0.5, 0.02, 0.02), new THREE.Color(0.3, 0.3, 0.3),
    new THREE.Color(0.3, 0.02, 0.02), new THREE.Color(0.02, 0.05, 0.3), new THREE.Color(1.6, 1.4, 0.7)];
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  patchMaterial(material, 'carlights', (sh) => {
    sh.uniforms.lcol = { value: colors };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float ltype; flat varying int vL;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = int(ltype + 0.5);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 lcol[6]; flat varying int vL;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = lcol[vL];');
  });
  const lm = { material };
  for (const [k, i] of Object.entries(LIGHT_SLOTS)) lm[k] = { color: colors[i] };
  return lm;
}
function lmesh(geo, key, lm) {
  const m = new THREE.Mesh(geo, lm.material);
  m.userData.attrs = { ltype: [[LIGHT_SLOTS[key]], 1] };
  return m;
}

// side profiles (z from rear to front, y from ground), normalised to length 1 / height 1 then scaled
const PROFILES = {
  sedan: { body: [[0, 0.24], [0.0, 0.52], [0.04, 0.63], [0.2, 0.67], [0.71, 0.66], [0.93, 0.6], [1.0, 0.46], [1.0, 0.26]], cabin: [[0.17, 0.64], [0.3, 0.98], [0.63, 0.99], [0.79, 0.64]], h: 1.46 },
  taxi: { body: [[0, 0.24], [0.0, 0.52], [0.04, 0.63], [0.2, 0.67], [0.71, 0.66], [0.93, 0.6], [1.0, 0.46], [1.0, 0.26]], cabin: [[0.17, 0.64], [0.3, 0.98], [0.63, 0.99], [0.79, 0.64]], h: 1.5 },
  police: { body: [[0, 0.24], [0.0, 0.53], [0.05, 0.64], [0.2, 0.67], [0.72, 0.66], [0.93, 0.6], [1.0, 0.46], [1.0, 0.26]], cabin: [[0.18, 0.64], [0.31, 0.97], [0.63, 0.98], [0.79, 0.64]], h: 1.48 },
  suv: { body: [[0, 0.25], [0.0, 0.6], [0.02, 0.66], [0.78, 0.66], [0.95, 0.62], [1.0, 0.5], [1.0, 0.27]], cabin: [[0.03, 0.64], [0.06, 0.98], [0.64, 1.0], [0.8, 0.64]], h: 1.78 },
  pickup: { body: [[0, 0.27], [0.0, 0.6], [0.4, 0.6], [0.42, 0.62], [0.78, 0.62], [0.96, 0.6], [1.0, 0.5], [1.0, 0.28]], cabin: [[0.42, 0.6], [0.45, 0.98], [0.68, 0.99], [0.8, 0.62]], h: 1.85 },
  van: { body: [[0, 0.18], [0.0, 0.97], [0.02, 1.0], [0.8, 1.0], [0.92, 0.72], [1.0, 0.55], [1.0, 0.2]], cabin: [[0.78, 0.6], [0.8, 0.96], [0.86, 0.96], [0.93, 0.62]], h: 2.3 },
};

function profileShape(pts, L, H, arches) {
  const s = new THREE.Shape();
  const P = pts.map(([z, y]) => [z * L - L / 2, y * H]);
  s.moveTo(P[0][0], P[0][1]);
  for (let i = 1; i < P.length; i++) s.lineTo(P[i][0], P[i][1]);
  // underside from front to rear with wheel arches
  if (arches) {
    const sorted = [...arches].sort((a, b) => b.z - a.z);
    for (const a of sorted) {
      s.lineTo(a.z + a.r, P[0][1] < a.y ? P[0][1] : P[0][1]);
      s.absarc(a.z, a.y, a.r, 0, Math.PI, false);
    }
  }
  s.lineTo(P[0][0], P[0][1]);
  return s;
}

function extrude(shape, width, bevel = 0.05) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2); // extrusion along X, profile x -> +Z (front)
  return g;
}

/** Merge all meshes of a group by material (keeps one mesh per material). */
export function mergeByMaterial(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    // keep geometry indexed: shared vertices are transformed once instead of once per triangle corner
    // (the sports car would otherwise push ~960k vertices through every pass instead of ~180k)
    let g = o.geometry.clone();
    if (!g.index) { const n = g.attributes.position.count, idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); }
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const [name, [vals, size]] of Object.entries(o.userData.attrs || {})) {
      const n = g.attributes.position.count, arr = new Float32Array(n * size);
      for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) arr[i * size + c] = vals[c];
      g.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (!buckets.has(o.material)) buckets.set(o.material, []);
    buckets.get(o.material).push(g);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of buckets) {
    const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = true; m.receiveShadow = true; out.add(m);
  }
  return out;
}

function wheelMesh(r, engine) {
  const g = new THREE.Group();
  let tire;
  if (carDetail.tyre) { // real scanned tyre (60 cm, axis z) scaled to this wheel; its own photo textures
    const tg = carDetail.tyre.geometry.clone(); tg.rotateY(Math.PI / 2); tg.scale(0.24 / 0.165, r / 0.3, r / 0.3);
    tire = new THREE.Mesh(tg, carDetail.tyre.material);
  } else { tire = tmesh(new THREE.CylinderGeometry(r, r, 0.24, 24, 1), 'tire', engine); tire.rotation.z = Math.PI / 2; }
  const rim = tmesh(new THREE.CylinderGeometry(r * 0.66, r * 0.66, 0.25, 18, 1), 'rim', engine); rim.rotation.z = Math.PI / 2;
  const spokes = [];
  for (let i = 0; i < 5; i++) { const b = new THREE.BoxGeometry(0.04, r * 1.18, 0.07); b.rotateX((i / 5) * Math.PI * 2); b.translate(0.13, 0, 0); spokes.push(b); }
  const sp = tmesh(mergeGeometries(spokes), 'chrome', engine);
  const hub = tmesh(new THREE.CylinderGeometry(r * 0.17, r * 0.17, 0.27, 10), 'chrome', engine); hub.rotation.z = Math.PI / 2;
  g.add(tire, rim, sp, hub);
  const spin = mergeByMaterial(g); spin.name = 'spin';
  const w = new THREE.Group(); w.add(spin);
  return w;
}

/** Builds a procedural car. Returns { shell, wheels:[4 groups], lights, paint } with ground at y=0 and axles centred on z=0. */
export function buildProceduralCar(type, color, engine) {
  const spec = VEHICLE_SPECS[type];
  const prof = PROFILES[type] || PROFILES.sedan;
  const L = spec.halfExtents[2] * 2 + 0.25, W = spec.halfExtents[0] * 2, H = prof.h, r = spec.wheelRadius;
  const m = shared(engine), lm = lightMats();
  const paint = paintMaterial(engine, color);
  const shell = new THREE.Group();
  const wb = spec.wheelBase / 2;
  const arches = [{ z: wb, y: r, r: r + 0.07 }, { z: -wb, y: r, r: r + 0.07 }];
  const body = new THREE.Mesh(extrude(profileShape(prof.body, L, H, arches), W, 0.07), paint);
  const cabinShape = profileShape(prof.cabin, L, H, null);
  const cabin = new THREE.Mesh(extrude(cabinShape, W - 0.16, 0.06), m.glass);
  // roof panel on top of the glass cabin
  const roofPts = prof.cabin.slice(1, 3);
  const rz0 = roofPts[0][0] * L - L / 2 + 0.06, rz1 = roofPts[1][0] * L - L / 2 - 0.06, ry = Math.max(roofPts[0][1], roofPts[1][1]) * H;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 0.06, rz1 - rz0), paint); roof.position.set(0, ry + 0.035, (rz0 + rz1) / 2);
  // pillars (B pillar)
  const bp = new THREE.Mesh(new THREE.BoxGeometry(W - 0.12, (ry - prof.cabin[0][1] * H) * 0.95, 0.1), paint); bp.position.set(0, (ry + prof.cabin[0][1] * H) / 2, (rz0 + rz1) / 2 - 0.05);
  shell.add(body, cabin, roof, bp);
  // bumpers & grille
  const zf = L / 2, zr = -L / 2;
  const yb = prof.body[0][1] * H + 0.1;
  const fb = tmesh(new THREE.BoxGeometry(W - 0.02, 0.18, 0.16), 'plastic', engine); fb.position.set(0, yb, zf - 0.02);
  const rb = tmesh(new THREE.BoxGeometry(W - 0.02, 0.18, 0.16), 'plastic', engine); rb.position.set(0, yb, zr + 0.02);
  const grille = tmesh(new THREE.BoxGeometry(W * 0.5, 0.14, 0.05), 'plastic', engine); grille.position.set(0, yb + 0.2, zf + 0.0);
  shell.add(fb, rb, grille);
  // lights
  const frontY = prof.body[prof.body.length - 2][1] * H - 0.06;
  const rearY = prof.body[1][1] * H + 0.02;
  for (const sx of [-1, 1]) {
    const hl = lmesh(new THREE.BoxGeometry(0.34, 0.11, 0.06), 'head', lm); hl.position.set(sx * (W / 2 - 0.25), frontY, zf + 0.02); shell.add(hl);
    const tl = lmesh(new THREE.BoxGeometry(0.36, 0.12, 0.06), 'tail', lm); tl.position.set(sx * (W / 2 - 0.22), rearY, zr - 0.02); shell.add(tl);
    const rv = lmesh(new THREE.BoxGeometry(0.1, 0.08, 0.05), 'reverse', lm); rv.position.set(sx * (W / 2 - 0.48), rearY, zr - 0.02); shell.add(rv);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.08), paint); mirror.position.set(sx * (W / 2 + 0.07), prof.cabin[0][1] * H + 0.08, prof.cabin[3][0] * L - L / 2 - 0.15); shell.add(mirror);
  }
  const plateF = tmesh(new THREE.BoxGeometry(0.5, 0.12, 0.02), 'plate', engine); plateF.position.set(0, yb, zf + 0.08);
  const plateR = tmesh(new THREE.BoxGeometry(0.5, 0.12, 0.02), 'plate', engine); plateR.position.set(0, rearY - 0.18, zr - 0.06);
  shell.add(plateF, plateR);
  if (type === 'taxi') {
    const sign = lmesh(new THREE.BoxGeometry(0.7, 0.18, 0.26), 'sign', lm); sign.position.set(0, ry + 0.15, (rz0 + rz1) / 2); shell.add(sign);
    shell.userData.taxiSign = sign;
  }
  if (type === 'police') {
    const bar = new THREE.Group();
    const base = tmesh(new THREE.BoxGeometry(1.2, 0.08, 0.28), 'plastic', engine);
    const red = lmesh(new THREE.BoxGeometry(0.5, 0.1, 0.22), 'sirenR', lm); red.position.x = 0.32;
    const blue = lmesh(new THREE.BoxGeometry(0.5, 0.1, 0.22), 'sirenB', lm); blue.position.x = -0.32;
    bar.add(base, red, blue); bar.position.set(0, ry + 0.11, (rz0 + rz1) / 2); shell.add(bar);
    // white doors
    for (const sx of [-1, 1]) { const d = tmesh(new THREE.BoxGeometry(0.02, 0.38, 1.7), 'white', engine); d.position.set(sx * (W / 2 + 0.005), prof.body[0][1] * H + 0.32, 0.05); shell.add(d); }
  }
  if (type === 'pickup') {
    // open bed: hollow out with a dark floor box
    const bedLen = 0.4 * L - 0.1;
    const floor = tmesh(new THREE.BoxGeometry(W - 0.3, 0.05, bedLen - 0.1), 'plastic', engine); floor.position.set(0, 0.6 * H - 0.25, -L / 2 + bedLen / 2 + 0.05); shell.add(floor);
  }
  const merged = mergeByMaterial(shell);
  if (shell.userData.taxiSign) merged.userData.taxiSign = true;
  const wheels = [0, 1, 2, 3].map(() => wheelMesh(r, engine));
  return { shell: merged, wheels, lights: lm, paint, height: H };
}

/**
 * Fit a glTF car to the physics layout: orientation from wheel nodes, scale from wheelbase,
 * wheels detached into pivot groups. wheelNames: [FL, FR, RL, RR].
 */
/**
 * Puts a wheel's real axle on the local X axis through the origin: finds the axle as the tyre's direction of
 * least spread (some models ship with steered or cambered wheels) and its centre from the axle-aligned bounds,
 * then moves the geometry of the wheel (and of its non-spinning parts) accordingly. Spinning about X is then
 * perfectly round and straight.
 */
function trueAxle(spin, others = []) {
  const meshes = []; spin.traverse((o) => { if (o.isMesh) meshes.push(o); });
  let tyre = meshes.filter((m) => /tire|tyre|tread/i.test(m.material.name || ''));
  if (!tyre.length) tyre = [meshes.reduce((a, b) => (b.geometry.attributes.position.count > a.geometry.attributes.position.count ? b : a))];
  const pts = []; for (const m of tyre) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) pts.push(p.getX(i), p.getY(i), p.getZ(i)); }
  const n = pts.length / 3, mean = [0, 0, 0], C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mean[k] += pts[i * 3 + k] / n;
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (pts[i * 3 + a] - mean[a]) * (pts[i * 3 + b] - mean[b]) / n;
  // smallest-variance eigenvector = power iteration on (trace * I - C)
  const tr = C[0][0] + C[1][1] + C[2][2]; let v = [1, 0.05, 0.05];
  for (let it = 0; it < 300; it++) { const w = [0, 1, 2].map((r) => tr * v[r] - (C[r][0] * v[0] + C[r][1] * v[1] + C[r][2] * v[2])); const l = Math.hypot(...w); v = w.map((x) => x / l); }
  const axle = new THREE.Vector3(...v); if (axle.x < 0) axle.negate();
  const rot = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(axle, new THREE.Vector3(1, 0, 0)));
  const all = [...meshes]; for (const g of others) g.traverse((o) => { if (o.isMesh) all.push(o); });
  for (const m of all) m.geometry.applyMatrix4(rot);
  const box = new THREE.Box3(); for (const m of tyre) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); }
  const c = box.getCenter(new THREE.Vector3());
  for (const m of all) { m.geometry.translate(-c.x, -c.y, -c.z); m.geometry.computeBoundingSphere(); m.geometry.computeBoundingBox(); }
}

export function fitGltfCar(gltf, wheelNames, spec, engine, { color, paintMatch } = {}) {
  const scene = gltf.scene.clone(true);
  scene.updateMatrixWorld(true);
  const find = (n) => { let r = null; scene.traverse((o) => { if (!r && o.name === n) r = o; }); return r; };
  const nodes = wheelNames.map(find);
  const centre = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  let wc = nodes.map(centre);
  const front = wc[0].clone().add(wc[1]).multiplyScalar(0.5), rear = wc[2].clone().add(wc[3]).multiplyScalar(0.5);
  const fwd = front.clone().sub(rear).normalize();
  const right = wc[1].clone().sub(wc[0]).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const basis = new THREE.Matrix4().makeBasis(right.clone().negate(), up, fwd); // columns: X(left), Y, Z(fwd)
  const q = new THREE.Quaternion().setFromRotationMatrix(basis).invert();
  const holder = new THREE.Group(); holder.add(scene);
  scene.quaternion.premultiply(q); scene.position.applyQuaternion(q);
  holder.updateMatrixWorld(true);
  wc = nodes.map(centre);
  const wbMeasured = wc[0].clone().add(wc[1]).multiplyScalar(0.5).distanceTo(wc[2].clone().add(wc[3]).multiplyScalar(0.5));
  const radius = new THREE.Box3().setFromObject(nodes[0]).getSize(new THREE.Vector3()).y / 2;
  const sc = spec.wheelBase / wbMeasured;
  scene.scale.multiplyScalar(sc); scene.position.multiplyScalar(sc);
  holder.updateMatrixWorld(true);
  wc = nodes.map(centre);
  const mid = wc.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(0.25);
  scene.position.sub(mid).add(new THREE.Vector3(0, radius * sc, 0));
  holder.updateMatrixWorld(true);
  wc = nodes.map(centre); // the wheel pivots must use the FINAL positions (stale centres made every wheel spin off-axis)
  const lm = lightMats();
  let paint = null;
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const nm = mats.map((mm) => {
      const n = (mm.name || '').toLowerCase();
      if (paintMatch && paintMatch.test(mm.name || '')) { if (!paint) { paint = mm.clone(); if (color !== undefined) paint.color.set(color); paint.metalness = Math.max(paint.metalness, 0.4); paint.roughness = Math.min(paint.roughness, 0.35); if (paint.isMeshPhysicalMaterial) { paint.clearcoat = 1; paint.clearcoatRoughness = 0.05; } engine.prepMaterial(paint); } return paint; }
      if (/headlight|projector/.test(n)) { o.userData.attrs = { ltype: [[0], 1] }; return lm.material; }
      if (/brakelight|taillight/.test(n)) { o.userData.attrs = { ltype: [[1], 1] }; return lm.material; }
      // plain (untextured, opaque, non-emissive) parts are baked into the shared trim material:
      // same colour / roughness / metalness per vertex, but one draw call instead of ~20
      const plain = (mm.isMeshStandardMaterial) && !mm.map && !mm.normalMap && !mm.roughnessMap && !mm.metalnessMap && !mm.aoMap
        && !mm.emissiveMap && !mm.alphaMap && !mm.transparent && mm.opacity >= 1 && !(mm.transmission > 0)
        && (!mm.emissive || mm.emissive.r + mm.emissive.g + mm.emissive.b < 0.01) && mm.side !== THREE.DoubleSide;
      if (plain && !Array.isArray(o.material)) {
        const c = mm.color;
        o.userData.attrs = { color: [[c.r, c.g, c.b], 3], rm: [[mm.roughness, mm.metalness], 2], tk: [[0], 1] };
        return trimMaterial(engine);
      }
      return cached('glb:' + mm.uuid, () => engine.prepMaterial(mm.clone()));
    });
    o.material = Array.isArray(o.material) ? nm : nm[0];
  });
  // detach wheels
  const wheels = nodes.map((n, i) => {
    const pivot = new THREE.Group(), fixed = new THREE.Group();
    pivot.position.copy(wc[i]); fixed.position.copy(wc[i]);
    holder.add(pivot, fixed); pivot.updateMatrixWorld(true); fixed.updateMatrixWorld(true);
    pivot.attach(n);
    // brake calipers do not turn with the wheel (they only steer)
    const pads = []; n.traverse((o) => { if (o.isMesh && /brakepad|caliper/i.test(o.name)) pads.push(o); });
    for (const o of pads) fixed.attach(o);
    holder.remove(pivot, fixed);
    // collapse the wheel's parts into one mesh per material (pivot keeps its transform)
    const spin = mergeByMaterial(pivot), still = mergeByMaterial(fixed);
    trueAxle(spin, [still]);
    spin.name = 'spin';
    const w = new THREE.Group(); w.add(spin); if (still.children.length) w.add(still);
    return w;
  });
  const height = new THREE.Box3().setFromObject(holder).max.y;
  return { shell: mergeByMaterial(holder), wheels, lights: lm, paint, height, wheelRadius: radius * sc };
}

/** Roof extras for cars built from the realistic models: taxi sign, police light bar (share the car's light material). */
export function addRoofExtras(shell, type, lm, height) {
  if (type === 'taxi') {
    const sign = lmesh(new THREE.BoxGeometry(0.62, 0.16, 0.24), 'sign', lm); sign.position.set(0, height + 0.06, -0.25); shell.add(sign);
  } else if (type === 'police') {
    const red = lmesh(new THREE.BoxGeometry(0.42, 0.09, 0.2), 'sirenR', lm); red.position.set(0.24, height + 0.04, -0.35);
    const blue = lmesh(new THREE.BoxGeometry(0.42, 0.09, 0.2), 'sirenB', lm); blue.position.set(-0.24, height + 0.04, -0.35);
    shell.add(red, blue);
  }
}

/** Average colour of a material (its texture averaged to one pixel, times the material colour). */
function avgColor(mat) {
  const bc = mat.userData?.baseColor; // clear glass without transmission keeps its real colour here (Assets.clearGlass)
  const c = bc ? new THREE.Color().fromArray(bc) : mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
  const avg = mat.map?.userData?.avg, img = avg ? null : mat.map?.image; // (reading .image of a released texture would load it again)
  if (avg) c.multiply(new THREE.Color().setRGB(avg[0] / 255, avg[1] / 255, avg[2] / 255, THREE.SRGBColorSpace)); // image already released (mobile)
  else if (img && (img.width || img.videoWidth)) {
    try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d');
      g.drawImage(img, 0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data;
      c.multiply(new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace));
    } catch { /* ignore */ }
  }
  if (mat.transparent || mat.transmission > 0) c.multiplyScalar(0.25); // glass reads dark from afar
  return c;
}

/**
 * Far proxy of a detailed car (from ~30 m): every part simplified (absolute error) and merged into two
 * meshes: the body in the car's own paint, everything else with per-vertex average colours. Light meshes
 * stay separate (they glow). Turns ~40 draw calls and 200k+ triangles into 2 calls and a few thousand.
 */
export function buildProxy(root, paintMat, lightsMat, errAbs = 0.035) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const paint = [], rest = [];
  root.traverse((o) => {
    if (!o.isMesh || o.material === lightsMat || o.userData.proxy) return;
    let g = o.geometry.index ? o.geometry.clone() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.index) { const n = g.attributes.position.count, idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const src = g.index.array instanceof Uint32Array ? g.index.array : Uint32Array.from(g.index.array);
    const [idx] = MeshoptSimplifier.simplify(src, g.attributes.position.array, 3, 0, errAbs, ['ErrorAbsolute', 'Permissive']);
    if (idx.length < 3) return;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g = g.toNonIndexed(); // compact: only the kept triangles
    if (o.material === paintMat) { paint.push(g); return; }
    const col = avgColor(Array.isArray(o.material) ? o.material[0] : o.material);
    const n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    rest.push(g);
  });
  return { paintGeo: paint.length ? mergeGeometries(paint) : null, restGeo: rest.length ? mergeGeometries(rest) : null };
}
export function proxyRestMaterial(engine) {
  return cached('proxyRest', () => engine.prepMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3 })));
}
