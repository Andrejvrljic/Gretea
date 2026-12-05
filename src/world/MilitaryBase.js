import * as THREE from 'three';
import { makeCanvas, canvasTexture, rng } from '../core/utils.js';
import { instanceModel } from './Vegetation.js';
import { culling } from './Culling.js';

/**
 * Fort Solana – military base at the north-west edge of the city, in the flat valley between the west hills and
 * the bay. Fenced compound with a guarded gate, watchtowers, arched hangars, barracks, motor pool, airstrip with
 * apron and helipads. Surfaces are Poly Haven photo-scanned PBR sets (CC0), props are Poly Haven scans.
 * Only the layout constants are needed at start (terrain flattening, map, trees); the meshes are built when the
 * player comes near (buildMilitaryBase), so the base costs no memory or loading time elsewhere in the city.
 */
export const BASE = { x0: -1440, x1: -1080, z0: -1320, z1: -630, y: 0.3, name: 'Fort Solana' };
export const BASE_CENTER = { x: (BASE.x0 + BASE.x1) / 2, z: (BASE.z0 + BASE.z1) / 2 };
/** Opening in the south fence and the road down to the suburb street at x = -1210. */
export const GATE = { x: -1210, z: BASE.z1, w: 12 };
const FORECOURT = { x0: -1268, x1: -1172, z0: BASE.z1, z1: -572 }; // flattened area outside the gate (slopes to street level)
export const BASE_RUNWAY = { x: -1125, z0: -1300, z1: -684, w: 30, y: BASE.y };
const APRON = { x0: -1203, x1: -1140, z0: -1250, z1: -760 };
export const HELIPADS = [{ x: -1172, z: -868 }, { x: -1172, z: -806 }];
export const HANGARS = [-1205, -1150, -1095].map((z) => ({ x0: -1266, x1: -1218, z, span: 44, h: 15 }));
export const JET_SPOTS = HANGARS.map((hg) => ({ x: -1178, z: hg.z, h: Math.PI / 2 }));
const BARRACKS = [-1290, -1255, -1220].map((z) => ({ x0: -1420, x1: -1362, z, d: 14, h: 7.2 }));
const MOTOR = { x0: -1424, x1: -1292, z0: -1032, z1: -928 };
export const TANK_SPOTS = [-1395, -1360, -1325].map((x) => ({ x, z: -982, h: Math.PI }));
const WORKSHOP = { x0: -1290, x1: -1244, z0: -1018, z1: -962, h: 9 };
const DEPOT = { x0: -1424, x1: -1336, z0: -884, z1: -776 };
const HQ = { x0: -1302, x1: -1250, z0: -714, z1: -690, h: 10 };
const PARADE = { x0: -1312, x1: -1238, z0: -800, z1: -732 };
export const GATEHOUSE = { x: -1228, z: -646 };
/** Recruiting office outside the fence (reachable without a pass). */
export const RECRUIT = { x: -1243, z: -598, door: { x: -1232.5, z: -596 } };
export const TOWERS = [[-1432, -638], [-1088, -638], [-1432, -975], [-1088, -975], [-1432, -1312], [-1088, -1312]].map(([x, z]) => ({ x, z, deck: 7.2 }));

/** Rectangles for the map (drawn into the pre-rendered minimap). */
export function mapShapes() {
  const R = BASE_RUNWAY, out = [
    { ...BASE, c: '#3d4436' }, { x0: GATE.x - 6, x1: GATE.x + 6, z0: BASE.z1, z1: -566, c: '#7d858e' }, { x0: GATE.x - 6, x1: GATE.x + 6, z0: BASE.z0 + 10, z1: BASE.z1, c: '#7d858e' },
    { ...APRON, c: '#80827f' }, { x0: R.x - R.w / 2, x1: R.x + R.w / 2, z0: R.z0, z1: R.z1, c: '#4c5056' },
    { ...MOTOR, c: '#6b6758' }, { ...DEPOT, c: '#6b6758' }, { ...PARADE, c: '#80827f' },
  ];
  for (const hg of HANGARS) out.push({ x0: hg.x0, x1: hg.x1, z0: hg.z - hg.span / 2, z1: hg.z + hg.span / 2, c: '#23262b' });
  for (const b of BARRACKS) out.push({ x0: b.x0, x1: b.x1, z0: b.z - b.d / 2, z1: b.z + b.d / 2, c: '#23262b' });
  for (const r of [HQ, WORKSHOP]) out.push({ ...r, c: '#23262b' });
  return out;
}

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Inside the fenced compound (pad > 0 = a little around it). */
export function inBase(x, z, pad = 0) { return x > BASE.x0 - pad && x < BASE.x1 + pad && z > BASE.z0 - pad && z < BASE.z1 + pad; }
/**
 * Terrain flattening for the compound and the forecourt: returns the blended height (h = natural terrain height).
 * Used by NorthHills.terrainHeight.
 */
export function flattenForBase(x, z, h) {
  const P = 14; // flat margin around the fence (towers, patrol path)
  const dx = Math.max(BASE.x0 - P - x, 0, x - BASE.x1 - P), dz = Math.max(BASE.z0 - P - z, 0, z - BASE.z1 - P);
  let d = Math.hypot(dx, dz), y = BASE.y;
  const fx = Math.max(FORECOURT.x0 - x, 0, x - FORECOURT.x1), fz = Math.max(FORECOURT.z0 - z, 0, z - FORECOURT.z1);
  const df = Math.hypot(fx, fz);
  if (df < d) { d = df; y = BASE.y * Math.min(1, Math.max(0, (z - FORECOURT.z1) / (FORECOURT.z0 - FORECOURT.z1))); }
  if (d >= 45) return h;
  return y + (h - y) * sstep(0, 45, d);
}

// ---------------------------------------------------------------------------------------------- geometry helpers
/** Box with texture coordinates in metres / tile (photo textures keep their real-world scale on every face). */
function boxGeo(w, h, d, tile = 2) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] / tile, uv.getY(k) * dims[f][1] / tile); }
  return g;
}
function planeGeo(w, d, tile = 2) {
  const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * d / tile);
  return g;
}
function canvasSign(lines, { w = 1024, h = 256, bg = '#f2f2ee', fg = '#b01818', border = '#b01818', font = 'bold 88px Arial' } = {}) {
  const c = makeCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (border) { g.strokeStyle = border; g.lineWidth = h * 0.06; g.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  const sizes = Array.isArray(font) ? font : lines.map(() => font);
  lines.forEach((t, i) => { g.font = sizes[i]; g.fillText(t, w / 2, h * (i + 1) / (lines.length + 1)); });
  // light weathering
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(90,80,60,${Math.random() * 0.06})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 5, 1 + Math.random() * 3); }
  return canvasTexture(c, { aniso: 8 });
}
function runwayMarkings(len, w) {
  const W = 256, H = 4096, c = makeCanvas(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H); g.fillStyle = 'rgba(236,236,230,0.92)';
  const px = W / w; // pixels per metre across
  g.fillRect(px * 0.8, 0, px * 0.6, H); g.fillRect(W - px * 1.4, 0, px * 0.6, H);                 // edge lines
  for (let z = 0.07; z < 0.93; z += 0.035) g.fillRect(W / 2 - px * 0.35, H * z, px * 0.7, H * 0.018); // centre line
  for (const z of [0.008, 0.962]) for (let i = 0; i < 8; i++) { if (i === 3 || i === 4) continue; g.fillRect(px * 2.2 + i * (W - px * 4.4) / 8, H * z, (W - px * 4.4) / 8 - px * 0.9, H * 0.028); }
  for (const z of [0.1, 0.86]) { g.fillRect(W * 0.22, H * z, px * 1.6, H * 0.03); g.fillRect(W * 0.78 - px * 1.6, H * z, px * 1.6, H * 0.03); }
  g.font = 'bold 54px Arial'; g.textAlign = 'center';
  g.save(); g.translate(W / 2, H * 0.06); g.fillText('36', 0, 0); g.restore();
  g.save(); g.translate(W / 2, H * 0.94); g.rotate(Math.PI); g.fillText('18', 0, 0); g.restore();
  return canvasTexture(c, { aniso: 16 });
}
function helipadMarking() {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.strokeStyle = 'rgba(240,240,232,0.95)'; g.lineWidth = 18; g.beginPath(); g.arc(S / 2, S / 2, S * 0.42, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(240,200,40,0.9)'; g.lineWidth = 8; g.strokeRect(10, 10, S - 20, S - 20);
  g.fillStyle = 'rgba(240,240,232,0.95)'; g.font = 'bold 300px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H', S / 2, S / 2 + 10);
  return canvasTexture(c, { aniso: 8 });
}
/** Faint tyre marks and oil stains on concrete (decal on top of the photo texture). */
function stainTexture(seed) {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d'), r = rng(seed);
  g.clearRect(0, 0, S, S);
  for (let i = 0; i < 22; i++) {
    const x = r() * S, y = r() * S, rad = 8 + r() * 40, gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(20,18,14,${0.25 + r() * 0.25})`); gr.addColorStop(1, 'rgba(20,18,14,0)'); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return canvasTexture(c, { repeat: true });
}
function flagTexture() {
  const c = makeCanvas(512, 320), g = c.getContext('2d');
  g.fillStyle = '#2f3d2a'; g.fillRect(0, 0, 512, 320);                     // olive field
  g.fillStyle = '#c9a54a'; g.fillRect(0, 140, 512, 40);                      // gold band
  g.fillStyle = '#c9a54a'; g.beginPath();                                    // star
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 34 : 80; g.lineTo(130 + Math.cos(a) * rr, 160 + Math.sin(a) * rr); }
  g.closePath(); g.fill();
  g.fillStyle = '#e8e2cf'; g.font = 'bold 34px Arial'; g.fillText('FORT SOLANA', 250, 120);
  return canvasTexture(c, { aniso: 4 });
}

/**
 * Merges all plain meshes of the group per material (and per 200 m cell, for culling and shadow cascades) into
 * single meshes: a few dozen draw calls for the whole compound instead of more than a thousand.
 */
function mergeStatic(group, mergeGeometries, keep) {
  const buckets = new Map();
  for (const o of [...group.children]) {
    if (!o.isMesh || o.isInstancedMesh || keep.has(o)) continue;
    o.updateMatrixWorld(true);
    const key = o.material.uuid + '|' + o.castShadow + '|' + o.renderOrder + '|' + Math.floor(o.position.x / 200) + ',' + Math.floor(o.position.z / 200);
    let b = buckets.get(key); if (!b) buckets.set(key, (b = { mat: o.material, cast: o.castShadow, recv: o.receiveShadow, ro: o.renderOrder, geos: [] }));
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(o.matrixWorld);
    b.geos.push(g); group.remove(o); o.geometry.dispose();
  }
  for (const b of buckets.values()) {
    const m = new THREE.Mesh(mergeGeometries(b.geos), b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.ro;
    m.geometry.computeBoundingSphere(); group.add(m); for (const g of b.geos) g.dispose();
  }
}

// ---------------------------------------------------------------------------------------------- build
/**
 * Builds the base meshes and colliders. Returns { group, barrier, flag, cones, windows, update(dt, night) }.
 */
export async function buildMilitaryBase(engine, physics, assets) {
  const group = new THREE.Group(); group.name = 'military-base';
  const Y = BASE.y;
  const big = assets.texDir !== 'tex1k';
  const [concrete, corr, olive, block, asphalt, runway, gravel, galv, roofT, grate, cont, rust, wireMap, wireNor] = await Promise.all([
    assets.pbr('concrete_floor_worn_001'), assets.pbr('worn_corrugated_iron'), assets.pbr('green_metal_rust'), assets.pbr('concrete_wall_004'),
    assets.pbr('asphalt_02', { arm: false }), assets.pbr('aerial_asphalt_01'), assets.pbr('gravel_floor_02'), assets.pbr('corrugated_iron'), assets.pbr('corrugated_iron_02', { arm: false }),
    assets.pbr('metal_grate_rusty'), assets.pbr('container_side'), assets.pbr('rusty_corrugated_iron'),
    assets.texture(`${assets.texDir}/chainlink_wire_diff.png`), assets.texture(`${assets.texDir}/chainlink_wire_nor.jpg`, { srgb: false }),
  ]);
  const [postG, crateG, mcrateG, ammoG, canG, floodG, searchG, genG, barrelG, comprG, barrierG] = await Promise.all([
    assets.model('props/chainlink_post.glb'), assets.model('props/old_military_crate.glb'), assets.model('props/wooden_military_crate.glb'), assets.model('props/ammo_box.glb'),
    assets.model('props/metal_jerrycan_green.glb'), assets.model('props/flood_light_stand.glb'), assets.model('props/portable_searchlight.glb'), assets.model('props/portable_generator.glb'),
    assets.model('props/Barrel_02.glb'), assets.model('props/old_military_compressor.glb'), assets.model('props/concrete_road_barrier.glb'),
  ]);
  const an = Math.min(big ? 16 : 4, engine.renderer.capabilities.getMaxAnisotropy());
  for (const s of [concrete, asphalt, runway, gravel]) for (const t of [s.map, s.normalMap]) t.anisotropy = an;
  const std = (o) => engine.prepMaterial(new THREE.MeshStandardMaterial(o));
  const pbr = (set, extra = {}) => std({ ...Object.fromEntries(Object.entries(set).filter(([, v]) => v)), ...extra });
  // texture coordinates are in metres divided by the scan's real-world size (tile), so every surface keeps its scale
  const M = {
    concrete: pbr(concrete, { color: 0xe2e0da }),
    apron: pbr(concrete, { color: 0xd2d0ca, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    asphalt: pbr(asphalt, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    runway: pbr(runway, { color: 0xc4c4c4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    gravel: pbr(gravel, { color: 0xd8d6d0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    corr: pbr(corr, { color: 0xc4c4bc, side: THREE.DoubleSide }),
    roof: pbr(roofT, { color: 0xa4a49c, roughness: 0.6, metalness: 0.6 }),
    olive: pbr(olive, { color: 0xb8c0a4 }),
    block: pbr(block, { color: 0xf0ece2 }),
    blockDark: pbr(block, { color: 0xa8a49a }),
    profile: pbr(cont, { color: 0x9aa47e, side: THREE.DoubleSide }),
    profileGrey: pbr(galv, { color: 0xc8ccc8, side: THREE.DoubleSide }),
    grate: pbr(grate, { color: 0xb0aaa2 }),
    steel: std({ color: 0x4f5550, roughness: 0.55, metalness: 0.85 }),
    glass: std({ color: 0x1a2229, roughness: 0.08, metalness: 0.6, emissive: new THREE.Color(1, 0.78, 0.45), emissiveIntensity: 0 }),
    frame: std({ color: 0x3b3f3a, roughness: 0.6, metalness: 0.5 }),
    door: std({ color: 0x4b5a3e, roughness: 0.7, metalness: 0.3 }),
    red: std({ color: 0xb01818, roughness: 0.5 }), white: std({ color: 0xeeeeea, roughness: 0.5 }),
    containers: [pbr(cont, { color: 0xffffff }), pbr(cont, { color: 0xd4c890 }), pbr(cont, { color: 0x9fb0b4 }), pbr(rust, { color: 0xffffff })],
  };
  const wire = std({ map: wireMap, normalMap: wireNor, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.8, depthWrite: false, color: 0xd0d4d0 });
  wire.map.wrapS = wire.map.wrapT = THREE.RepeatWrapping;
  const add = (geo, mat, x, y, z, { ry = 0, cast = true, recv = true, parent = group } = {}) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = cast; m.receiveShadow = recv; parent.add(m); return m;
  };
  const collide = (x, y, z, hx, hy, hz, ry = 0) => physics?.addStaticBox(x, y, z, hx, hy, hz, ry ? { rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry) } : {});
  /** Solid box with collider (x/z = centre, y = bottom). */
  const solid = (w, h, d, mat, x, y, z, tile = 2, ry = 0) => { const m = add(boxGeo(w, h, d, tile), mat, x, y + h / 2, z, { ry }); collide(x, y + h / 2, z, w / 2, h / 2, d / 2, ry); return m; };
  const windows = []; // glowing at night

  // ---- ground surfaces: runway, apron, roads, yards
  const flat = (x0, x1, z0, z1, mat, tile, y = Y + 0.035) => add(planeGeo(x1 - x0, z1 - z0, tile), mat, (x0 + x1) / 2, y, (z0 + z1) / 2, { cast: false });
  const R = BASE_RUNWAY, RL = R.z1 - R.z0;
  flat(R.x - R.w / 2 - 3, R.x + R.w / 2 + 3, R.z0 - 6, R.z1 + 6, M.runway, 30);
  const mk = add(new THREE.PlaneGeometry(R.w, RL).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: runwayMarkings(RL, R.w), transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), R.x, Y + 0.05, (R.z0 + R.z1) / 2, { cast: false });
  engine.prepMaterial(mk.material);
  flat(APRON.x0, APRON.x1, APRON.z0, APRON.z1, M.apron, 3, Y + 0.04);
  const stains = std({ map: stainTexture(7), transparent: true, depthWrite: false, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  stains.map.repeat.set(4, 30);
  add(planeGeo(APRON.x1 - APRON.x0, APRON.z1 - APRON.z0, 1), stains, (APRON.x0 + APRON.x1) / 2, Y + 0.045, (APRON.z0 + APRON.z1) / 2, { cast: false });
  const padMat = std({ map: helipadMarking(), transparent: true, depthWrite: false, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  for (const hp of HELIPADS) add(new THREE.PlaneGeometry(22, 22).rotateX(-Math.PI / 2), padMat, hp.x, Y + 0.05, hp.z, { cast: false });
  // roads: main axis from the gate to the north end, cross roads to the yards, the access road to the suburb street
  const road = (x0, x1, z0, z1) => flat(x0, x1, z0, z1, M.asphalt, 3, Y + 0.03);
  road(GATE.x - 6, GATE.x + 6, BASE.z0 + 10, BASE.z1 + 2);
  { // forecourt: follows the gentle slope down to the suburb street (y = 0 at z = -572)
    const g = planeGeo(12, FORECOURT.z1 + 6 - BASE.z1, 3), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const z = (BASE.z1 + FORECOURT.z1 + 6) / 2 + p.getZ(i); p.setY(i, Y * Math.min(1, Math.max(0, (z - FORECOURT.z1) / (BASE.z1 - FORECOURT.z1))) + 0.03); }
    g.computeVertexNormals(); add(g, M.asphalt, GATE.x, 0, (BASE.z1 + FORECOURT.z1 + 6) / 2, { cast: false });
  }
  road(-1424, GATE.x, -775, -763); road(-1424, GATE.x, -942, -930); road(-1424, GATE.x, -1150, -1140); road(-1290, GATE.x, -1046, -1034);
  road(GATE.x, APRON.x0, -1268, -1256);
  flat(MOTOR.x0, MOTOR.x1, MOTOR.z0, MOTOR.z1, M.gravel, 2);
  flat(DEPOT.x0, DEPOT.x1, DEPOT.z0, DEPOT.z1, M.gravel, 2);
  flat(PARADE.x0, PARADE.x1, PARADE.z0, PARADE.z1, M.apron, 3, Y + 0.04);
  flat(HQ.x0 - 6, HQ.x1 + 6, HQ.z1, HQ.z1 + 10, M.apron, 3, Y + 0.04);
  for (const b of BARRACKS) flat(b.x0 - 4, b.x1 + 4, b.z - b.d / 2 - 4, b.z + b.d / 2 + 4, M.gravel, 2);

  // ---- perimeter fence: photo-scanned posts every 3 m, chain-link wire, outriggers with barbed wire
  const posts = [], wireGeo = [], barb = [];
  const side = (ax, az, bx, bz, gapA = null) => {
    const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, ry = Math.atan2(dx, dz);
    const n = Math.round(L / 3);
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (gapA && Math.abs(x - gapA.x) < gapA.w / 2 - 0.5 && Math.abs(z - gapA.z) < 1) continue;
      posts.push({ x, y: Y, z, rot: ry });
    }
    const pieces = gapA ? [[0, Math.abs(gapA.x - ax) - gapA.w / 2], [Math.abs(gapA.x - ax) + gapA.w / 2, L]] : [[0, L]];
    for (const [s0, s1] of pieces) {
      const len = s1 - s0, cx = ax + dx * (s0 + len / 2), cz = az + dz * (s0 + len / 2);
      const g = new THREE.PlaneGeometry(len, 2.4); g.translate(0, 1.32, 0);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / 1.1, uv.getY(i) * 2.4 / 1.1);
      g.rotateY(ry - Math.PI / 2); g.translate(cx, Y, cz); wireGeo.push(g);
      // top rail + three barbed strands on outward-leaning arms
      const nx = dz, nz = -dx; // outward normal (the rectangle is walked counter-clockwise seen from above)
      for (const [h, o] of [[2.5, 0], [2.68, 0.16], [2.86, 0.32], [3.04, 0.48]]) {
        const r = o ? 0.008 : 0.025, c = new THREE.CylinderGeometry(r, r, len, 4, 1, true); c.rotateZ(Math.PI / 2); c.rotateY(ry - Math.PI / 2);
        c.translate(cx + nx * o, Y + h, cz + nz * o); barb.push(c);
      }
      collide(cx, Y + 1.6, cz, Math.abs(dx) * len / 2 + 0.12, 1.6, Math.abs(dz) * len / 2 + 0.12);
    }
  };
  const { x0, x1, z0, z1 } = BASE;
  side(x0, z1, x1, z1, GATE); side(x1, z1, x1, z0); side(x1, z0, x0, z0); side(x0, z0, x0, z1);
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
  const wm = add(mergeGeometries(wireGeo), wire, 0, 0, 0, { cast: false }); wm.renderOrder = 1;
  add(mergeGeometries(barb), M.steel, 0, 0, 0, { cast: false });
  // the post model stands 1 m off its origin: centre it
  postG.scene.traverse((o) => { if (o.isMesh) { o.geometry = o.geometry.clone(); o.geometry.translate(1.005, 0, 1.0); } });
  group.add(instanceModel(postG, posts.map((p) => ({ ...p, scale: 1.1 })), engine, { cast: true, maxDist: 260 }));

  // ---- gate: guard house, barrier boom, jersey barriers, signs
  const gh = GATEHOUSE;
  solid(9, 3.4, 7, M.block, gh.x, Y, gh.z);
  add(boxGeo(10, 0.35, 8, 2), M.roof, gh.x, Y + 3.55, gh.z);
  for (const [w, d, x, z] of [[7.6, 0.06, gh.x, gh.z + 3.53], [7.6, 0.06, gh.x, gh.z - 3.53], [0.06, 5.4, gh.x + 4.53, gh.z]]) { const m = add(new THREE.BoxGeometry(w, 1.3, d), M.glass, x, Y + 2.0, z, { cast: false }); windows.push(m); }
  const boomPivot = new THREE.Group(); boomPivot.position.set(GATE.x - GATE.w / 2 + 0.6, Y + 1.05, GATE.z - 5); group.add(boomPivot);
  add(boxGeo(0.5, 1.05, 0.5, 1), M.steel, GATE.x - GATE.w / 2 + 0.6, Y + 0.52, GATE.z - 5);
  const boomC = makeCanvas(512, 32), bg = boomC.getContext('2d');
  for (let i = 0; i < 8; i++) { bg.fillStyle = i % 2 ? '#f2f2ee' : '#c41a1a'; bg.fillRect(i * 64, 0, 64, 32); }
  const boom = new THREE.Mesh(new THREE.BoxGeometry(GATE.w - 1.2, 0.14, 0.14).translate((GATE.w - 1.2) / 2, 0, 0), std({ map: canvasTexture(boomC), roughness: 0.5 }));
  boom.castShadow = true; boomPivot.add(boom);
  const stop = canvasSign(['HALT!', 'MILITÄRISCHER SICHERHEITSBEREICH', 'Unbefugten ist das Betreten verboten · Schusswaffengebrauch!'], { w: 1024, h: 384, font: ['bold 120px Arial', 'bold 52px Arial', 'bold 32px Arial'] });
  for (const sx of [-1, 1]) {
    const sm = add(new THREE.PlaneGeometry(4, 1.5), std({ map: stop, roughness: 0.6 }), GATE.x + sx * (GATE.w / 2 + 3), Y + 2.4, GATE.z + 0.4, { cast: false });
    sm.rotation.y = 0; add(boxGeo(0.12, 2.4, 0.12, 1), M.steel, GATE.x + sx * (GATE.w / 2 + 3), Y + 1.2, GATE.z + 0.3);
  }
  const nameSign = canvasSign(['FORT SOLANA', 'Port Solana Garrison · 3. Küstenregiment'], { w: 1024, h: 256, bg: '#2f3d2a', fg: '#e8e2cf', border: '#c9a54a', font: ['bold 110px Arial', 'bold 40px Arial'] });
  const ns = add(new THREE.PlaneGeometry(9, 2.25), std({ map: nameSign, roughness: 0.7 }), GATE.x - GATE.w / 2 - 8.5, Y + 1.6, GATE.z + 12, { cast: false });
  add(boxGeo(9.6, 0.6, 0.6, 2), M.blockDark, ns.position.x, Y + 0.3, ns.position.z - 0.35);
  // jersey barriers forming a chicane in front of the gate
  const jersey = [];
  for (const [x, z, r] of [[GATE.x - 3.2, GATE.z + 16, 0], [GATE.x - 1.6, GATE.z + 16, 0], [GATE.x + 1.6, GATE.z + 26, 0], [GATE.x + 3.2, GATE.z + 26, 0], [GATE.x + 7.5, GATE.z + 3, Math.PI / 2], [GATE.x - 7.5, GATE.z + 3, Math.PI / 2]]) {
    jersey.push({ x, y: Y * 0.6, z, rot: r, scale: 1.05 }); collide(x, Y + 0.45, z, r ? 0.33 : 0.8, 0.45, r ? 0.8 : 0.33);
  }
  group.add(instanceModel(barrierG, jersey, engine, { cast: true, maxDist: 260 }));

  // ---- recruiting office outside the fence (portable office container)
  {
    const r = RECRUIT;
    solid(12, 3, 4.6, M.containers[0], r.x, Y * 0.4, r.z, 2);
    add(boxGeo(12.4, 0.2, 5, 2), M.roof, r.x, Y * 0.4 + 3.1, r.z);
    windows.push(add(new THREE.BoxGeometry(3, 1.2, 0.06), M.glass, r.x - 2.5, Y * 0.4 + 1.8, r.z + 2.32, { cast: false }));
    add(new THREE.BoxGeometry(1.1, 2.2, 0.08), M.door, r.door.x, Y * 0.4 + 1.1, r.z + 2.32, { cast: false });
    const rs = canvasSign(['REKRUTIERUNG', 'Wache · Mechaniker · Pilot – jetzt bewerben!'], { w: 1024, h: 256, bg: '#2f3d2a', fg: '#e8e2cf', border: '#c9a54a', font: ['bold 100px Arial', 'bold 40px Arial'] });
    add(new THREE.PlaneGeometry(6, 1.5), std({ map: rs, roughness: 0.7 }), r.x, Y * 0.4 + 3.95, r.z + 2.36, { cast: false });
    add(boxGeo(1.6, 0.2, 1.4, 1), M.concrete, r.door.x, Y * 0.4 + 0.1, r.z + 3.0);
  }

  // ---- watchtowers: steel legs with bracing, grate deck, cabin, searchlight
  const cones = [];
  // soft volumetric beam: fades along its length and towards the silhouette (no hard cone edges)
  const coneMat = new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 0 }, color: { value: new THREE.Color(1.0, 0.93, 0.78) } },
    vertexShader: `attribute float beamT; varying float vT; varying vec3 vN; varying vec3 vV;
      void main() { vT = beamT; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float opacity; uniform vec3 color; varying float vT; varying vec3 vN; varying vec3 vV;
      void main() { float edge = abs(dot(normalize(vN), normalize(vV))); float a = opacity * pow(edge, 2.0) * pow(1.0 - vT, 1.6) * smoothstep(0.0, 0.04, vT);
        gl_FragColor = vec4(color * a, a); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const coneGeo = new THREE.ConeGeometry(7, 60, 24, 6, true); coneGeo.translate(0, -30, 0);
  { const p = coneGeo.attributes.position, t = new Float32Array(p.count); for (let i = 0; i < p.count; i++) t[i] = -p.getY(i) / 60; coneGeo.setAttribute('beamT', new THREE.BufferAttribute(t, 1)); }
  coneGeo.rotateX(-Math.PI / 2 - 0.22);
  const searchPl = [];
  const poolMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  const pools = new THREE.Mesh(new THREE.BufferGeometry(), poolMat); pools.visible = false; pools.renderOrder = 2; group.add(pools);
  for (const t of TOWERS) {
    const D = t.deck, y0 = Y;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const leg = new THREE.CylinderGeometry(0.11, 0.13, D, 8); add(leg, M.steel, t.x + sx * 1.8, y0 + D / 2, t.z + sz * 1.8);
      physics?.addStaticCylinder(t.x + sx * 1.8, y0, t.z + sz * 1.8, 0.15, D);
    }
    for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) {
      for (const hh of [1.2, 4.2]) {
        const ax = t.x + a[0] * 1.8, az = t.z + a[1] * 1.8, bx = t.x + b[0] * 1.8, bz = t.z + b[1] * 1.8;
        const len = Math.hypot(bx - ax, 3, bz - az), br = new THREE.CylinderGeometry(0.04, 0.04, len, 5);
        const m = add(br, M.steel, (ax + bx) / 2, y0 + hh + 1.5, (az + bz) / 2, { cast: false });
        m.lookAt(bx, y0 + hh + 3, bz); m.rotateX(Math.PI / 2);
      }
    }
    add(boxGeo(5, 0.25, 5, 1.2), M.grate, t.x, y0 + D, t.z);
    // cabin: half-height walls, open window band, roof
    for (const [w, d, ox, oz] of [[4.6, 0.12, 0, 2.24], [4.6, 0.12, 0, -2.24], [0.12, 4.6, 2.24, 0], [0.12, 4.6, -2.24, 0]]) add(boxGeo(w, 1.15, d, 2), M.profile, t.x + ox, y0 + D + 0.7, t.z + oz);
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add(boxGeo(0.12, 2.3, 0.12, 1), M.steel, t.x + sx * 2.22, y0 + D + 1.25, t.z + sz * 2.22);
    add(boxGeo(5.4, 0.18, 5.4, 2), M.roof, t.x, y0 + D + 2.5, t.z);
    // ladder
    for (const s of [-0.3, 0.3]) add(boxGeo(0.06, D, 0.06, 1), M.steel, t.x + s, y0 + D / 2, t.z + 2.6, { cast: false });
    for (let k = 0.4; k < D; k += 0.35) add(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 4).rotateZ(Math.PI / 2), M.steel, t.x, y0 + k, t.z + 2.6, { cast: false });
    // searchlight on the roof + its night beam
    searchPl.push({ x: t.x, y: y0 + D + 2.6, z: t.z, rot: 0, scale: 4.2 });
    const cone = new THREE.Mesh(coneGeo, coneMat); cone.position.set(t.x, y0 + D + 3.1, t.z); cone.renderOrder = 3; cone.visible = false; group.add(cone);
    cones.push({ mesh: cone, phase: cones.length * 1.7 });
  }
  group.add(instanceModel(searchG, searchPl, engine, { cast: false, maxDist: 400 }));

  // ---- hangars: arched corrugated-iron halls open towards the apron, box-profile end walls
  for (const hg of HANGARS) {
    const r = hg.span / 2, depth = hg.x1 - hg.x0, cx = (hg.x0 + hg.x1) / 2;
    const N = 28, pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const a = Math.PI * i / N, z = -Math.cos(a) * r, y = Math.sin(a) * r * (hg.h / r);
      for (const x of [-depth / 2, depth / 2]) { pos.push(x, y, z); uv.push(x / 1.8, a * r / 1.8); }
    }
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    add(g, M.corr, cx, Y, hg.z);
    // arch collider: segments along the arc
    for (let i = 0; i < 10; i++) {
      const a0 = Math.PI * i / 10, a1 = Math.PI * (i + 1) / 10;
      const p0 = [-Math.cos(a0) * r, Math.sin(a0) * hg.h], p1 = [-Math.cos(a1) * r, Math.sin(a1) * hg.h];
      const mz = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2, len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      physics?.addStaticBox(cx, Y + my, hg.z + mz, depth / 2, 0.15, len / 2 + 0.2, { rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -ang) });
    }
    // back wall (half ellipse) and front frame around the open door
    const back = new THREE.Shape(); back.moveTo(-r, 0); for (let i = 0; i <= 24; i++) { const a = Math.PI * i / 24; back.lineTo(-Math.cos(a) * r, Math.sin(a) * hg.h); }
    const bgeo = new THREE.ShapeGeometry(back); { const u = bgeo.attributes.uv, p = bgeo.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, p.getX(i) / 1.12, p.getY(i) / 1.12); }
    add(bgeo, M.profileGrey, hg.x0 + 0.05, Y, hg.z, { ry: Math.PI / 2 });
    collide(hg.x0, Y + hg.h / 2, hg.z, 0.2, hg.h / 2, r);
    // front: two side pieces and the part above the door (plain polygons, no holes)
    const dw = r - 4, dh = 11.5, arcY = (x) => hg.h * Math.sqrt(Math.max(0, 1 - (x / r) ** 2));
    const piece = (pts) => { const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))); const fg = new THREE.ShapeGeometry(sh); const u = fg.attributes.uv, p = fg.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, p.getX(i) / 1.12, p.getY(i) / 1.12); add(fg, M.profileGrey, hg.x1 - 0.05, Y, hg.z, { ry: Math.PI / 2 }); };
    const arcPts = (xa, xb, n = 12) => Array.from({ length: n + 1 }, (_, i) => { const x = xa + (xb - xa) * i / n; return [x, arcY(x)]; });
    piece([[-r, 0], [-dw, 0], ...arcPts(-dw, -r)]);
    piece([[dw, 0], [r, 0], ...arcPts(r, dw)]);
    piece([[-dw, dh], [dw, dh], ...arcPts(dw, -dw, 20)]);
    for (const s of [-1, 1]) collide(hg.x1, Y + hg.h / 2, hg.z + s * (dw + (r - dw) / 2), 0.2, hg.h / 2, (r - dw) / 2);
    collide(hg.x1, Y + dh + (hg.h - dh) / 2, hg.z, 0.2, (hg.h - dh) / 2, dw);
    // hangar floor + number
    add(planeGeo(depth - 0.4, hg.span - 2, 3), M.apron, cx, Y + 0.05, hg.z, { cast: false });
    const num = canvasSign([String(HANGARS.indexOf(hg) + 1)], { w: 256, h: 256, bg: '#3a4532', fg: '#e8e2cf', border: null, font: 'bold 200px Arial' });
    add(new THREE.PlaneGeometry(4, 4), std({ map: num, roughness: 0.8 }), hg.x1 + 0.08, Y + 13.2, hg.z, { ry: Math.PI / 2, cast: false });
    // roof lights inside (glow at night)
    windows.push(add(new THREE.BoxGeometry(depth - 6, 0.08, 0.6), M.glass, cx, Y + hg.h - 0.6, hg.z, { cast: false }));
  }

  // ---- barracks: two-storey concrete block buildings with windows, doors and a corrugated roof
  for (const b of BARRACKS) {
    const w = b.x1 - b.x0, cx = (b.x0 + b.x1) / 2;
    solid(w, b.h, b.d, M.block, cx, Y, b.z, 2);
    const roofG = new THREE.CylinderGeometry(b.d / 2 + 0.8, b.d / 2 + 0.8, w + 1.2, 3, 1); roofG.rotateZ(Math.PI / 2); roofG.scale(1, 0.33, 1);
    { const u = roofG.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * (b.d + 2) * 1.5 / 2.7, u.getY(i) * w / 2.7); }
    add(roofG, M.roof, cx, Y + b.h + 1.1, b.z);
    for (let x = b.x0 + 3; x < b.x1 - 2; x += 4) for (const fl of [1.9, 5.2]) for (const s of [-1, 1]) {
      if (fl < 3 && Math.abs(x - cx) < 3) continue; // main door
      const wnd = add(new THREE.BoxGeometry(1.6, 1.3, 0.08), M.glass, x, Y + fl, b.z + s * (b.d / 2 + 0.02), { cast: false }); windows.push(wnd);
      add(boxGeo(1.9, 0.12, 0.25, 1), M.concrete, x, Y + fl - 0.72, b.z + s * (b.d / 2 + 0.1), { cast: false });
    }
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(2.2, 2.6, 0.1), M.door, cx, Y + 1.3, b.z + s * (b.d / 2 + 0.04), { cast: false });
      add(boxGeo(3.4, 0.25, 2, 1), M.concrete, cx, Y + 0.12, b.z + s * (b.d / 2 + 1));
      add(boxGeo(3.6, 0.15, 2.2, 1), M.roof, cx, Y + 3.1, b.z + s * (b.d / 2 + 1.1), { cast: false });
    }
    const nsg = canvasSign([`KASERNE ${BARRACKS.indexOf(b) + 1}`], { w: 512, h: 128, bg: '#2f3d2a', fg: '#e8e2cf', border: null, font: 'bold 70px Arial' });
    add(new THREE.PlaneGeometry(3.2, 0.8), std({ map: nsg, roughness: 0.8 }), cx, Y + 3.7, b.z + b.d / 2 + 0.06, { cast: false });
  }

  // ---- HQ (Kommandantur) with parade ground and flag
  {
    const w = HQ.x1 - HQ.x0, d = HQ.z1 - HQ.z0, cx = (HQ.x0 + HQ.x1) / 2, cz = (HQ.z0 + HQ.z1) / 2;
    solid(w, HQ.h, d, M.block, cx, Y, cz, 2);
    add(boxGeo(w + 0.6, 0.9, d + 0.6, 2), M.blockDark, cx, Y + HQ.h + 0.45, cz);
    for (let x = HQ.x0 + 3; x < HQ.x1 - 2; x += 3.5) for (const fl of [2.2, 6.6]) for (const s of [-1, 1]) {
      if (fl < 3 && Math.abs(x - cx) < 4) continue;
      windows.push(add(new THREE.BoxGeometry(2, 1.8, 0.08), M.glass, x, Y + fl, cz + s * (d / 2 + 0.02), { cast: false }));
    }
    add(boxGeo(8, 0.3, 4, 2), M.concrete, cx, Y + 3.6, HQ.z1 + 2, { cast: false });
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.2, 0.2, 3.5, 10), M.white, cx + s * 3.6, Y + 1.75, HQ.z1 + 3.7);
    windows.push(add(new THREE.BoxGeometry(3.2, 2.8, 0.1), M.glass, cx, Y + 1.4, HQ.z1 + 0.04, { cast: false }));
    const hs = canvasSign(['KOMMANDANTUR'], { w: 1024, h: 160, bg: '#2f3d2a', fg: '#e8e2cf', border: '#c9a54a', font: 'bold 96px Arial' });
    add(new THREE.PlaneGeometry(10, 1.6), std({ map: hs, roughness: 0.7 }), cx, Y + 4.6, HQ.z1 + 0.06, { cast: false });
  }
  const flagPole = { x: (PARADE.x0 + PARADE.x1) / 2, z: PARADE.z1 - 4 };
  add(new THREE.CylinderGeometry(0.07, 0.11, 14, 10), M.white, flagPole.x, Y + 7, flagPole.z);
  physics?.addStaticCylinder(flagPole.x, Y, flagPole.z, 0.12, 14);
  const flagGeo = new THREE.PlaneGeometry(3.6, 2.2, 12, 6); flagGeo.translate(1.8, 0, 0);
  const flag = add(flagGeo, std({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.9 }), flagPole.x + 0.08, Y + 12.6, flagPole.z, { cast: true });
  const flagBase = Float32Array.from(flagGeo.attributes.position.array);

  // ---- motor pool: long open shelter for the tanks, workshop hall
  {
    const sx0 = -1414, sx1 = -1306, sz = -982, sd = 20, sh = 6.2;
    for (let x = sx0; x <= sx1 + 0.1; x += 12) for (const s of [-1, 1]) { add(boxGeo(0.3, sh, 0.3, 1), M.steel, x, Y + sh / 2, sz + s * sd / 2); collide(x, Y + sh / 2, sz + s * sd / 2, 0.15, sh / 2, 0.15); }
    const rf = add(boxGeo(sx1 - sx0 + 2, 0.12, sd + 2, 2), M.profile, (sx0 + sx1) / 2, Y + sh + 0.2, sz); rf.rotation.x = 0.05;
    collide((sx0 + sx1) / 2, Y + sh + 0.2, sz, (sx1 - sx0) / 2 + 1, 0.1, sd / 2 + 1);
    const W = WORKSHOP, w = W.x1 - W.x0, d = W.z1 - W.z0, cx = (W.x0 + W.x1) / 2, cz = (W.z0 + W.z1) / 2;
    // walls with a big door opening facing east
    add(boxGeo(0.3, W.h, d, 2), M.profileGrey, W.x0, Y + W.h / 2, cz); collide(W.x0, Y + W.h / 2, cz, 0.2, W.h / 2, d / 2);
    for (const s of [-1, 1]) { add(boxGeo(w, W.h, 0.3, 2), M.profileGrey, cx, Y + W.h / 2, cz + s * d / 2); collide(cx, Y + W.h / 2, cz + s * d / 2, w / 2, W.h / 2, 0.2); }
    for (const s of [-1, 1]) { add(boxGeo(0.3, W.h, 9, 2), M.profileGrey, W.x1, Y + W.h / 2, cz + s * (d / 2 - 4.5)); collide(W.x1, Y + W.h / 2, cz + s * (d / 2 - 4.5), 0.2, W.h / 2, 4.5); }
    add(boxGeo(0.3, 2.5, d - 18, 2), M.profileGrey, W.x1, Y + W.h - 1.25, cz);
    add(boxGeo(w + 1, 0.2, d + 1, 2), M.roof, cx, Y + W.h + 0.1, cz);
    add(planeGeo(w - 0.6, d - 0.6, 3), M.apron, cx, Y + 0.05, cz, { cast: false });
    windows.push(add(new THREE.BoxGeometry(w - 4, 0.08, 0.6), M.glass, cx, Y + W.h - 0.4, cz, { cast: false }));
    const ws = canvasSign(['INSTANDSETZUNG'], { w: 1024, h: 160, bg: '#2f3d2a', fg: '#e8e2cf', border: null, font: 'bold 96px Arial' });
    add(new THREE.PlaneGeometry(9, 1.4), std({ map: ws, roughness: 0.8 }), W.x1 + 0.2, Y + W.h - 1.25, cz, { ry: Math.PI / 2, cast: false });
  }

  // ---- depot: shipping containers in rows
  {
    const r = rng(55);
    for (let row = 0; row < 3; row++) for (let i = 0; i < 6; i++) {
      if (r() < 0.18) continue;
      const long = r() < 0.5, L = long ? 12.19 : 6.06, x = DEPOT.x0 + 8 + i * 14, z = DEPOT.z0 + 14 + row * 34;
      const mat = M.containers[Math.floor(r() * 4)];
      solid(L, 2.59, 2.44, mat, x, Y, z, 2.2);
      if (r() < 0.4) solid(L, 2.59, 2.44, M.containers[Math.floor(r() * 4)], x + (r() - 0.5) * 0.4, Y + 2.59, z, 2.2);
    }
  }

  // ---- props: crates, ammo boxes, jerry cans, barrels, generators, compressors, flood lights (Poly Haven scans)
  {
    const r = rng(91);
    const crates = [], mcr = [], ammo = [], cans = [], barrels = [], gens = [], comps = [], floods = [];
    const pile = (x, z) => {
      for (let i = 0; i < 4; i++) crates.push({ x: x + (i % 2) * 1.9, y: Y + (i > 1 ? 0.3 : 0), z: z + (r() - 0.5) * 0.2, rot: (r() - 0.5) * 0.1 });
      for (let i = 0; i < 3; i++) mcr.push({ x: x + 4 + i * 1.3, y: Y, z: z + (r() - 0.5) * 0.4, rot: Math.PI / 2 + (r() - 0.5) * 0.2 });
      for (let i = 0; i < 6; i++) ammo.push({ x: x + 0.2 + i * 0.3, y: Y + 0.6, z: z + 1.4, rot: (r() - 0.5) * 0.3, scale: 1.6 });
      for (let i = 0; i < 5; i++) cans.push({ x: x + 7.5 + (i % 3) * 0.42, y: Y, z: z + 0.2 + Math.floor(i / 3) * 0.3, rot: (r() - 0.5) * 0.4 });
      collide(x + 1, Y + 0.5, z, 2.2, 0.5, 1.2);
    };
    pile(-1412, -906); pile(-1396, -918); pile(-1350, -900);
    for (const hg of HANGARS) { pile(hg.x0 + 6, hg.z - 16); gens.push({ x: hg.x0 + 12, y: Y, z: hg.z + 14, rot: r() * 6 }); comps.push({ x: hg.x1 - 6, y: Y, z: hg.z + 18, rot: -Math.PI / 2, scale: 1.2 }); }
    for (let i = 0; i < 14; i++) barrels.push({ x: DEPOT.x1 - 4 + (i % 4) * 0.62, y: Y, z: DEPOT.z0 + 6 + Math.floor(i / 4) * 0.62, rot: r() * 6 });
    for (let i = 0; i < 10; i++) barrels.push({ x: WORKSHOP.x0 + 2 + (i % 5) * 0.62, y: Y, z: WORKSHOP.z1 - 3 - Math.floor(i / 5) * 0.62, rot: r() * 6 });
    gens.push({ x: WORKSHOP.x0 + 10, y: Y, z: WORKSHOP.z0 + 4, rot: 0 }); comps.push({ x: WORKSHOP.x0 + 18, y: Y, z: WORKSHOP.z0 + 5, rot: 0, scale: 1.2 });
    collide(DEPOT.x1 - 3, Y + 0.45, DEPOT.z0 + 7, 1.4, 0.45, 2);
    for (let z = APRON.z0 + 30; z < APRON.z1; z += 70) floods.push({ x: APRON.x0 + 2, y: Y, z, rot: Math.PI / 2, scale: 2.4 });
    for (const t of [[-1300, -940], [-1300, -1020], [-1236, -660], [-1186, -660]]) floods.push({ x: t[0], y: Y, z: t[1], rot: Math.PI, scale: 2.4 });
    // the compressor scan sits off its origin: centre it
    comprG.scene.traverse((o) => { if (o.isMesh && !o.userData.centred) { o.userData.centred = true; o.geometry = o.geometry.clone(); o.geometry.translate(0.42, 0, 4.22); } });
    // warm pools of light on the ground under the flood lights (cheap stand-in for real lamps at night)
    const pc = makeCanvas(256, 256), pg = pc.getContext('2d'), gr = pg.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(255,214,150,0.55)'); gr.addColorStop(0.35, 'rgba(255,200,130,0.28)'); gr.addColorStop(1, 'rgba(255,190,120,0)');
    pg.fillStyle = gr; pg.fillRect(0, 0, 256, 256);
    poolMat.map = canvasTexture(pc);
    const pgeo = [];
    for (const f of floods) { const g = new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2); g.translate(f.x, Y + 0.08, f.z); pgeo.push(g); }
    for (const t of TOWERS) { const g = new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2); g.translate(t.x, Y + 0.08, t.z); pgeo.push(g); }
    pools.geometry = mergeGeometries(pgeo); pools.geometry.computeBoundingSphere();
    for (const [gl, list, cast, md] of [[crateG, crates, true, 160], [mcrateG, mcr, true, 160], [ammoG, ammo, false, 70], [canG, cans, false, 80], [barrelG, barrels, true, 140], [genG, gens, true, 120], [comprG, comps, true, 120], [floodG, floods, true, 220]]) group.add(instanceModel(gl, list, engine, { cast, maxDist: md }));
  }

  mergeStatic(group, mergeGeometries, new Set([flag, pools, ...cones.map((c) => c.mesh)]));
  engine.scene.add(group);
  // big structures stay visible from far away; the compound as a whole drops out beyond 2.4 km
  culling.register(group, 2400);
  const _night = { v: -1 };
  return {
    group, barrier: boomPivot, flag, cones, windows,
    /** Gate barrier 0 = closed, 1 = open. */
    setBarrier(k) { boomPivot.rotation.z = k * 1.35; },
    update(dt, t, night, camPos) {
      // flag waves near the camera only
      if (camPos.distanceToSquared(flag.position) < 300 * 300) {
        const p = flagGeo.attributes.position;
        for (let i = 0; i < p.count; i++) { const x = flagBase[i * 3], y = flagBase[i * 3 + 1]; p.setZ(i, Math.sin(x * 1.6 - t * 5.5 + y * 0.6) * 0.16 * (x / 3.6) + Math.sin(x * 3.1 - t * 9) * 0.03 * (x / 3.6)); }
        p.needsUpdate = true; flagGeo.computeVertexNormals();
      }
      const n = night > 0.35;
      if (Math.abs(_night.v - night) > 0.02) { _night.v = night; M.glass.emissiveIntensity = Math.max(0, night - 0.25) * 2.4; coneMat.uniforms.opacity.value = n ? 0.35 * Math.min(1, (night - 0.35) * 4) : 0; poolMat.opacity = Math.max(0, Math.min(1, (night - 0.3) * 3)); pools.visible = night > 0.3; }
      for (const c of cones) { c.mesh.visible = n; if (n) c.mesh.rotation.y = c.phase + Math.sin(t * 0.25 + c.phase) * 1.6; }
    },
  };
}
