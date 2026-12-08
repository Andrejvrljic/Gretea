import * as THREE from 'three';
import { patchMaterial, rng } from '../core/utils.js';
import { CulledInstances } from './Culling.js';
import { instanceModel } from './Vegetation.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { SEA_LEVEL, BAY, CITY_MIN, SPACING, DISTRICT, SIDEWALK } from './CityLayout.js';
import { AIRPORT_AREA, RUNWAY } from './Airport.js';
import { flattenForBase, inBase } from './MilitaryBase.js';

/**
 * North Hills: a hilly peninsula across the bay (real terrain with collision, forests of scanned trees,
 * coastal cliffs and rocks) and the cable-stayed Bay Bridge that connects it to the city.
 * Everything uses Poly Haven photo textures / scans (CC0).
 */
// The terrain also covers the land WEST of the bay (x < westX, from the north shore down to the city edge at
// BAY.wallZ), so the west suburbs continue into hills instead of ending at a drop into the open sea.
export const NORTH = { x0: -2400, x1: 900, z0: -2120, z1: BAY.wallZ, shoreZ: -1290, westX: BAY.westX };
/** Bay Bridge (cable-stayed, on the city's central avenue) and Harbor Arch Bridge (steel arch, west suburbs). */
export const BRIDGES = [
  { x: 0, z0: -557, z1: -1335, width: 18, hMax: 24, style: 'cable', name: 'Bay Bridge' },
  { x: -880, z0: -566, z1: -1335, width: 16, hMax: 15, style: 'arch', name: 'Harbor Arch Bridge' },
];
export const BRIDGE = BRIDGES[0];
/** Hill roads: two from the bridges to the north and a ridge road connecting them. */
const RIDGE_Z = -1880;
export const ROADS = [
  { dir: 'z', c: 0, a: BRIDGES[0].z1, b: NORTH.z0 + 172 },
  { dir: 'z', c: -880, a: BRIDGES[1].z1, b: RIDGE_Z - 7 },
  { dir: 'x', c: RIDGE_Z, a: -880, b: 0 },
];
const STEP = 8;

// ---------------------------------------------------------------- terrain height
function hash(ix, iz) { let h = (ix * 374761393 + iz * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
function fbm(x, z) { let v = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { v += a * vnoise(x * f, z * f); f *= 2.03; a *= 0.5; } return v; }
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Natural ground height (before the road is cut in). */
/** Distance inland from the bay (north shore line and west shore); negative inside the bay. */
export function shoreDist(x, z) {
  const dz = NORTH.shoreZ - z, dx = NORTH.westX - x;
  return dz >= 0 && dx >= 0 ? Math.hypot(dx, dz) : Math.max(dz, dx);
}
function naturalHeight(x, z) {
  const s = shoreDist(x, z);
  const edge = Math.min(x - NORTH.x0, NORTH.x1 - x, z - NORTH.z0);
  const land = sstep(0, 160, edge);
  const beach = -3.5 + 5.5 * sstep(-10, 55, s);
  const hills = (fbm(x * 0.0032 + 11.3, z * 0.0032 - 4.1) - 0.32) * 150 * sstep(70, 420, s);
  const ridge = 32 * sstep(250, 700, s) * (0.6 + 0.4 * vnoise(x * 0.004, 7.7));
  let h = Math.max(-8, beach + Math.max(0, hills) + ridge) * land + (-8) * (1 - land);
  if (s > 0 && z > NORTH.shoreZ) {
    // west of the bay: the land meets the flat suburbs at the city edge (ground level 0) and rises into hills
    // further north; the airport's runway axis stays low for a longer stretch (take-off path)
    const d = BAY.wallZ - z, cw = 1 - sstep(120, 260, Math.abs(x - RUNWAY.x));
    const f = sstep(0, 220, d) * (1 - cw * (1 - sstep(380, 900, d)));
    h = h * f;
  }
  return h;
}
/** Smoothed terrain along a north-south line (gentle grades). */
function nsHeight(x, z) {
  let sum = 0, n = 0;
  for (let dz = -60; dz <= 60; dz += 10) { sum += naturalHeight(x, z + dz); n++; }
  // soft maximum with the minimum road level: no kink where the road leaves the flat coast and starts to climb
  const v = sum / n + 0.4, k = 1.6;
  return (v + 2.2 + Math.sqrt((v - 2.2) * (v - 2.2) + k * k)) / 2;
}
function ewRaw(x) {
  let sum = 0, n = 0;
  for (let dx = -60; dx <= 60; dx += 10) { sum += naturalHeight(x + dx, RIDGE_Z); n++; }
  return sum / n + 0.4;
}
const _cache = new Map();
/** Road surface height at a position along road r (cached every 2.5 m, interpolated). */
function roadAt(r, u) {
  const k = ROADS.indexOf(r);
  let tab = _cache.get(k);
  const lo = Math.min(r.a, r.b) - 80, n = Math.ceil((Math.abs(r.a - r.b) + 160) / 2.5) + 1;
  if (!tab) {
    tab = new Float32Array(n);
    // ridge road: corrected so both ends meet the north-south roads exactly
    const e0 = r.dir === 'x' ? nsHeight(r.a, r.c) - ewRaw(r.a) : 0, e1 = r.dir === 'x' ? nsHeight(r.b, r.c) - ewRaw(r.b) : 0;
    for (let i = 0; i < n; i++) {
      const v = lo + i * 2.5;
      tab[i] = r.dir === 'z' ? nsHeight(r.c, v) : ewRaw(v) + e0 + (e1 - e0) * Math.min(1, Math.max(0, (v - r.a) / (r.b - r.a)));
    }
    _cache.set(k, tab);
  }
  const f = Math.min(n - 1.001, Math.max(0, (u - lo) / 2.5)), i = Math.floor(f);
  return tab[i] + (tab[i + 1] - tab[i]) * (f - i);
}
/** Height of the road running north from a bridge (used for its landing). */
function roadHeight(z, x = 0) { return roadAt(ROADS.find((r) => r.dir === 'z' && r.c === x), z); }
/** Nearest road: distance and surface height. */
function nearestRoad(x, z) {
  let best = 1e9, y = 0;
  for (const r of ROADS) {
    const along = r.dir === 'z' ? z : x, across = r.dir === 'z' ? x : z;
    const lo = Math.min(r.a, r.b), hi = Math.max(r.a, r.b);
    const u = Math.min(hi, Math.max(lo, along));
    const d = Math.hypot(across - r.c, along - u);
    if (d < best) { best = d; y = roadAt(r, u); }
  }
  return { d: best, y };
}
/** Lookout with parking at the end of the hill road (view over the open sea). */
export const LOOKOUT = { x0: -22, x1: 22, z0: -1986, z1: -1950 };
let _lookY = null;
const lookoutY = () => (_lookY ??= roadAt(ROADS[0], ROADS[0].b));
/** Parking bays at the lookout (cars facing the sea): [x, y, z]. */
export function lookoutBays() { return [-17.5, -14.5, -11.5, 9.5, 12.5, 15.5].map((x) => [x, lookoutY() + 0.05, LOOKOUT.z1 - 3.5]); }
export function terrainHeight(x, z) {
  return flattenForBase(x, z, hillHeight(x, z)); // Fort Solana sits on a levelled plateau
}
function hillHeight(x, z) {
  const h = naturalHeight(x, z);
  if (z > NORTH.shoreZ - 40) return h;
  const { d, y } = nearestRoad(x, z);
  let out = d > 38 ? h : h + (y - 0.04 - h) * (1 - sstep(8, 38, d)); // collider just under the asphalt strip
  const dl = Math.hypot(Math.max(LOOKOUT.x0 - x, 0, x - LOOKOUT.x1), Math.max(LOOKOUT.z0 - z, 0, z - LOOKOUT.z1));
  if (dl < 30) out += (lookoutY() - 0.04 - out) * (1 - sstep(2, 30, dl));
  return out;
}

// ---------------------------------------------------------------- bridge deck profile
/** Deck surface height along a bridge (t = 0 city end, 1 north end). */
function ramp(u) { u = Math.min(1, Math.max(0, u)); return 0.3 * (u * (2 - u)) + 0.7 * u * u * (3 - 2 * u); }
function deckY(t, b = BRIDGE) {
  const y0 = 0.04, land = roadHeight(b.z1, b.x) - 0.1, rampLen = b.style === 'arch' ? 0.24 : 0.3;
  return y0 + (b.hMax - y0) * ramp(t / rampLen) - (b.hMax - land) * (1 - ramp((1 - t) / rampLen));
}

// ---------------------------------------------------------------- materials
function terrainMaterial(engine, tex) {
  const set = (t, r) => { t.map.repeat.set(r, r); t.normalMap.repeat.set(r, r); };
  const m = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.grass.map, normalMap: tex.grass.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.95, metalness: 0 }));
  patchMaterial(m, 'terrain', (sh) => {
    sh.uniforms.tRock = { value: tex.rock.map }; sh.uniforms.tSand = { value: tex.sand.map }; sh.uniforms.tForest = { value: tex.forest.map };
    sh.uniforms.tGrass2 = { value: tex.grass2.map };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying vec3 vTN; attribute float aSand; varying float vSand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSand = aSand;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vTW; varying vec3 vTN; varying float vSand; uniform sampler2D tRock, tSand, tForest, tGrass2;
float tN(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
float tVN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tN(i), tN(i + vec2(1, 0)), f.x), mix(tN(i + vec2(0, 1)), tN(i + vec2(1, 1)), f.x), f.y); }
float tRockW = 0.0;`)
      .replace('#include <map_fragment>', `
{
  vec3 n = normalize(vTN);
  vec2 uv = vTW.xz;
  float patches = tVN(uv / 70.0) * 0.65 + tVN(uv / 23.0) * 0.35;
  // two photo grasses (meadow + mossy grass with rocks) at two scales against visible tiling
  vec3 g1 = texture2D(map, uv / 6.0).rgb * vec3(0.4, 0.52, 0.28);
  vec3 g2 = texture2D(tGrass2, uv / 31.0).rgb * vec3(0.62, 0.74, 0.5);
  vec3 grass = mix(g1, g2, smoothstep(0.35, 0.7, patches));
  grass *= 0.7 + 0.9 * texture2D(tGrass2, uv / 260.0).g; // large-scale variation from the photo
  grass *= 0.8 + 0.5 * dot(texture2D(tGrass2, uv / 13.0).rgb, vec3(0.33)); // mid-scale detail that survives mip-mapping
  vec3 forest = texture2D(tForest, uv / 5.0).rgb * vec3(0.74, 0.78, 0.58); // darker, less sandy forest floor
  vec3 sand = texture2D(tSand, uv / 7.0).rgb * 1.25;
  // rock: tri-planar so cliffs are not stretched
  vec3 bw = pow(abs(n), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  vec3 rock = 0.85 * texture2D(tRock, vTW.zy / 11.0).rgb * bw.x + texture2D(tRock, vTW.xz / 11.0).rgb * bw.y + texture2D(tRock, vTW.xy / 11.0).rgb * bw.z;
  vec3 col = mix(grass, forest, 0.62 * smoothstep(0.5, 0.66, patches) * smoothstep(6.0, 14.0, vTW.y));
  col = mix(col, sand, smoothstep(0.3, 0.7, vSand + (patches - 0.5) * 0.35));
  tRockW = smoothstep(0.8, 0.6, n.y + (patches - 0.5) * 0.12);
  rock = mix(vec3(dot(rock, vec3(0.3, 0.59, 0.11))), rock, 0.55) * 0.8; // grey cliff rock
  col = mix(col, rock, tRockW);
  diffuseColor.rgb *= col;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(mix(normal, nonPerturbedNormal, tRockW * 0.6));`);
  });
  return m;
}

// ---------------------------------------------------------------- build
export async function buildNorthHills(engine, physics, assets, settings, city = null) {
  const group = new THREE.Group(); group.name = 'north-hills';
  const [grass, grass2, forest, rock, sand, concrete, asphalt, metal] = await Promise.all([
    assets.pbr('leafy_grass', { arm: false }), assets.pbr('aerial_grass_rock', { arm: false }), assets.pbr('forest_ground_04', { arm: false }), assets.pbr('rock_face_03', { arm: false }),
    assets.pbr('coast_sand_rocks_02', { arm: false }), assets.pbr('concrete_wall_003', { arm: false }), assets.pbr('asphalt_02', { arm: false }),
    assets.pbr('metal_plate_02', { arm: false }),
  ]);
  const clone = (t, r) => { const c = t.clone(); c.repeat.set(r, r); c.needsUpdate = true; return c; };
  // ground textures are seen at grazing angles: full anisotropic filtering where the GPU offers it (not on the 1K/mobile set)
  if (assets.texDir !== 'tex1k') { const an = engine.renderer.capabilities.getMaxAnisotropy(); for (const t of [grass, grass2, forest, rock, sand, asphalt]) for (const m of [t.map, t.normalMap]) if (m) m.anisotropy = Math.min(16, an); }

  // ---- terrain mesh + collider
  const nx = Math.round((NORTH.x1 - NORTH.x0) / STEP), nz = Math.round((NORTH.z1 - NORTH.z0) / STEP);
  const geo = new THREE.PlaneGeometry(NORTH.x1 - NORTH.x0, NORTH.z1 - NORTH.z0, nx, nz);
  geo.rotateX(-Math.PI / 2); geo.translate((NORTH.x0 + NORTH.x1) / 2, 0, (NORTH.z0 + NORTH.z1) / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  // uv in metres for the normal map tangent frame (texture coordinates themselves come from world xz in the shader)
  const uv = geo.attributes.uv; for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 9, -pos.getZ(i) / 9);
  // beach sand only along the shore (not on the low, flat land next to the city)
  const sandA = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) sandA[i] = 1 - sstep(26, 52, shoreDist(pos.getX(i), pos.getZ(i)));
  geo.setAttribute('aSand', new THREE.BufferAttribute(sandA, 1));
  // drawn in tiles (~550 m) so the camera and the shadow cascades only draw the parts they actually see;
  // all tiles share the same vertex buffers, each has its own index list and bounding sphere
  const tMat = terrainMaterial(engine, { grass, grass2, forest, rock, sand });
  {
    const T = 550, idx = geo.index.array, tiles = new Map();
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const key = Math.floor((cx - NORTH.x0) / T) + ',' + Math.floor((cz - NORTH.z0) / T);
      let t = tiles.get(key); if (!t) tiles.set(key, (t = []));
      t.push(a, b, c);
    }
    const v = new THREE.Vector3();
    for (const list of tiles.values()) {
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv', 'aSand']) g.setAttribute(k, geo.attributes[k]);
      g.setIndex(list);
      const box = new THREE.Box3(); for (const i of list) box.expandByPoint(v.fromBufferAttribute(pos, i));
      g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(g, tMat); m.receiveShadow = true; m.castShadow = true; m.renderOrder = 2; group.add(m); // after crater hole caps
    }
  }
  {
    // keep only quads that are not entirely deep under water (most of the bay lies inside the terrain's rectangle)
    const src = geo.index.array, keep = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i], b = src[i + 1], c = src[i + 2];
      if (pos.getY(a) < -7.5 && pos.getY(b) < -7.5 && pos.getY(c) < -7.5) continue;
      keep.push(a, b, c);
    }
    geo.setIndex(keep);
  }
  physics?.addStaticTrimesh(new Float32Array(pos.array), new Uint32Array(geo.index.array), { terrain: true });

  // ---- road through the hills (asphalt strip following the road profile) with edge lines
  const roadMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: clone(asphalt.map, 1), normalMap: clone(asphalt.normalMap, 1), roughness: 0.9 }));
  const lineMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.6 }));
  const roadGeo = [], lineGeo = [];
  // a strip across road r from offset o0 to o1 (metres from the centre line), between positions a and b along it
  const strip = (arr, r, o0, o1, a, b, dy, dash, step = 5) => {
    const dir = Math.sign(b - a);
    for (let u = a; dir * (b - u) > 0.01; u += dir * step) {
      const u2 = dir > 0 ? Math.min(b, u + step) : Math.max(b, u - step);
      if (dash && Math.floor(Math.abs(u) / 6) % 2) continue;
      const y1 = roadAt(r, u) + dy, y2 = roadAt(r, u2) + dy;
      const P = (o, uu, y) => (r.dir === 'z' ? [r.c + o, y, uu] : [uu, y, r.c + o]);
      // keep the winding upward (+y normal) for both directions
      const flip = (r.dir === 'z') === (dir < 0);
      const A = P(o0, u, y1), B = P(o1, u, y1), C = P(o1, u2, y2), D = P(o0, u2, y2);
      if (flip) arr.push(...A, ...B, ...C, ...A, ...C, ...D); else arr.push(...A, ...C, ...B, ...A, ...D, ...C);
    }
  };
  for (const r of ROADS) {
    const cut = r.dir === 'x' ? 7 : 0; // the ridge road stops at the edges of the north-south roads
    const a = r.dir === 'x' ? r.a + cut : r.a + 2, b = r.dir === 'x' ? r.b - cut : r.b;
    strip(roadGeo, r, -7, 7, a, b, 0.02, false, 2.5);
    strip(lineGeo, r, -0.12, 0.12, a, b, 0.04, true);
    strip(lineGeo, r, -6.6, -6.4, a, b, 0.04);
    strip(lineGeo, r, 6.4, 6.6, a, b, 0.04);
  }
  const mk = (arr, mat, uvScale) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const u = new Float32Array(arr.length / 3 * 2); for (let i = 0; i < arr.length / 3; i++) { u[i * 2] = arr[i * 3] / uvScale; u[i * 2 + 1] = -arr[i * 3 + 2] / uvScale; }
    g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m); return m;
  };
  mk(roadGeo, roadMat, 8).renderOrder = 2; mk(lineGeo, lineMat, 1).renderOrder = 3; // after crater hole caps
  // the cars drive on the road strip itself (2.5 m segments of the exact road profile), not on the coarser
  // 8 m terrain grid underneath, so crests and dips are smooth at any speed
  if (physics) { const idx = new Uint32Array(roadGeo.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i; physics.addStaticTrimesh(new Float32Array(roadGeo), idx, { terrain: true }); }

  for (const b of BRIDGES) buildBridge(group, engine, physics, { concrete, asphalt, metal }, b);

  // ---- vegetation and rocks (scanned models)
  const r = rng(4242);
  const foliage = settings?.get('foliage') ?? 1;
  const slopeAt = (x, z) => { const e = 3; return Math.hypot(terrainHeight(x + e, z) - terrainHeight(x - e, z), terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e); };
  // random point on land: the original hills at full density, the land west of the bay a little sparser;
  // vegetation stops shortly beyond the west boundary wall (x = -1760)
  const XV = -2000;
  const landPoint = (margin) => {
    for (;;) {
      const x = XV + r() * (NORTH.x1 - 60 - XV), z = NORTH.z0 + 60 + r() * (BAY.wallZ - 30 - NORTH.z0 - 60);
      if (shoreDist(x, z) < margin) continue;
      if (inBase(x, z, 55) || (x > -1290 && x < -1150 && z > -640)) continue; // Fort Solana and its forecourt
      if (!(x >= -1240 && z <= NORTH.shoreZ - 40) && r() > 0.45) continue;
      return [x, z];
    }
  };
  const trees = [[], [], []];
  const nTrees = Math.round(2330 * Math.min(1, foliage));
  for (let i = 0, tries = 0; i < nTrees && tries < nTrees * 8; tries++) {
    const [x, z] = landPoint(40);
    if (nearestRoad(x, z).d < 12 || (x > LOOKOUT.x0 - 8 && x < LOOKOUT.x1 + 8 && z > LOOKOUT.z0 - 8 && z < LOOKOUT.z1 + 8)) continue;
    const y = terrainHeight(x, z); if (y < 3.2 || slopeAt(x, z) > 0.55) continue;
    if (fbm(x * 0.006, z * 0.006) < 0.45 && r() > 0.12) continue; // forests in patches, meadows between
    const k = Math.floor(r() * 3); trees[k].push({ x, y: y - 0.2, z, s: (k === 1 ? 2.2 : 1.8) + r() * 1.1, rot: r() * 6.28 });
    i++;
  }
  const names = ['island_tree_01', 'island_tree_02', 'tree_small_02'];
  await Promise.all(names.map(async (n, k) => {
    const [near, far] = await Promise.all([assets.model(`nature/${n}.glb`), assets.model(`nature/${n}_far.glb`)]);
    const nd = Math.round(170 * (0.55 + 0.45 * Math.min(1, foliage))); // full-detail radius (smaller on weak devices)
    instanceLods(group, engine, [near.scene, far.scene], trees[k], [[0, nd], [nd, 1300]], { radius: 12, shadowPad: 60, farShadow: false });
  }));
  // coastal cliffs along the shore, rocks on the slopes and beaches
  const [cliff, rocks] = await Promise.all([assets.model('nature/coastal_cliff_04.glb'), assets.model('nature/coast_land_rocks_04.glb')]);
  const cliffs = [], stones = [];
  // the cliff scan faces +z (the bay): small random turns only
  for (let x = NORTH.westX + 60; x < NORTH.x1 - 80; x += 45 + r() * 35) {
    const sc = 1.3 + r() * 0.8;
    if (BRIDGES.some((b) => Math.abs(x - b.x) < 44 * sc + 26)) continue; // keep the bridge landings free
    const z = NORTH.shoreZ - 22 - r() * 18;
    cliffs.push({ x, y: Math.min(terrainHeight(x, z), 6) - 3, z, s: sc, rot: (r() - 0.5) * 0.6 });
  }
  // west shore of the bay: the same cliffs turned to face east (+x), away from the city edge
  for (let z = NORTH.shoreZ + 70; z < BAY.wallZ - 150; z += 45 + r() * 35) {
    const sc = 1.3 + r() * 0.8, x = NORTH.westX - 22 - r() * 18;
    cliffs.push({ x, y: Math.min(terrainHeight(x, z), 6) - 3, z, s: sc, rot: Math.PI / 2 + (r() - 0.5) * 0.6 });
  }
  for (let i = 0; i < 220; i++) {
    const [x, z] = landPoint(0);
    // scaled rocks reach up to ~9 m from their centre: keep them clear of the 14 m wide hill roads
    if (nearestRoad(x, z).d < 20 || (x > LOOKOUT.x0 - 10 && x < LOOKOUT.x1 + 10 && z > LOOKOUT.z0 - 10 && z < LOOKOUT.z1 + 10)) continue;
    stones.push({ x, y: terrainHeight(x, z) - 0.35, z, s: 1.0 + r() * 1.6, sy: 1.6 + r() * 1.2, rot: r() * 6.28 });
  }
  // far bands: the same scans with a reduced index buffer (all vertices, normals and UVs unchanged; max. deviation
  // 0.3 % of the scan size = under one pixel at the band border, which also grows with the screen resolution)
  await MeshoptSimplifier.ready;
  instanceLods(group, engine, [cliff.scene, cliff.scene], cliffs, [[0, 350], [350, 1600]], { radius: 20, shadowPad: 80, simplify: [0, 0.003] });
  instanceLods(group, engine, [rocks.scene, rocks.scene], stones, [[0, 220], [220, 900]], { radius: 6, shadowPad: 40, simplify: [0, 0.003] });
  if (physics) {
    physics.beginBatch();
    // walk/drive onto cliffs and rocks: simplified copies of the scans as one triangle-mesh collider
    await MeshoptSimplifier.ready;
    const verts = [], ids = [];
    const addShape = (scene, list, tris) => {
      const shape = simplifiedShape(scene, tris), m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3();
      for (const p of list) {
        m.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), sc.set(p.s, p.s * (p.sy || 1), p.s));
        const base = verts.length / 3;
        for (let i = 0; i < shape.pos.length; i += 3) { v.set(shape.pos[i], shape.pos[i + 1], shape.pos[i + 2]).applyMatrix4(m); verts.push(v.x, v.y, v.z); }
        for (const i of shape.idx) ids.push(base + i);
      }
    };
    addShape(cliff.scene, cliffs, 900); addShape(rocks.scene, stones, 160);
    physics.addStaticTrimesh(new Float32Array(verts), new Uint32Array(ids));
    // tree trunks
    for (const list of trees) for (const p of list) physics.addStaticCylinder(p.x, p.y, p.z, 0.16 * p.s, 3 * p.s);
    physics.flushStatic();
  }
  // ---- street lamps on the bridges and along the hill roads (glow at night like the city's lamps), shrubs on the meadows
  const lamps = [];
  for (const b of BRIDGES) {
    const L = b.z0 - b.z1;
    for (let d = 15; d < L - 5; d += 32) { const t = d / L, y = deckY(t, b) + 0.2, z = b.z0 - d; for (const s of [-1, 1]) lamps.push({ x: b.x + s * (b.width / 2 - 0.7), y, z, rot: 0 }); }
  }
  for (const rd of ROADS) {
    const dir = Math.sign(rd.b - rd.a);
    for (let u = rd.a + dir * 20, k = 0; dir * (rd.b - u) > 10; u += dir * 42, k++) {
      const o = (k % 2 ? 1 : -1) * 8.6, y = roadAt(rd, u);
      lamps.push(rd.dir === 'z' ? { x: rd.c + o, y: terrainHeight(rd.c + o, u), z: u, rot: 0 } : { x: u, y: terrainHeight(u, rd.c + o), z: rd.c + o, rot: 0 });
      if (Math.abs(lamps[lamps.length - 1].y - y) > 2) lamps.pop();
    }
  }
  const shrubs = [];
  for (let i = 0, tries = 0; i < Math.round(960 * Math.min(1, foliage)) && tries < 8000; tries++) {
    const [x, z] = landPoint(50);
    if (nearestRoad(x, z).d < 9 || (x > LOOKOUT.x0 - 4 && x < LOOKOUT.x1 + 4 && z > LOOKOUT.z0 - 4 && z < LOOKOUT.z1 + 4)) continue;
    const y = terrainHeight(x, z); if (y < 2.5 || slopeAt(x, z) > 0.6) continue;
    shrubs.push({ x, y: y - 0.1, z, scale: 0.8 + r() * 1.0, rot: r() * 6.28 }); i++;
  }
  const [lampM, shrubM] = await Promise.all([assets.model('props/street_lamp_01.glb'), assets.model('props/shrub_02.glb')]);
  group.add(instanceModel(lampM, lamps, engine, { cast: true, maxDist: 450 }));
  group.add(instanceModel(shrubM, shrubs, engine, { alphaFix: true, cast: false, maxDist: 260 }));
  if (physics) for (const p of lamps) physics.addStaticCylinder(p.x, p.y, p.z, 0.15, 3.8);
  if (city?.lampGlowMat) {
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 10, 8), city.lampGlowMat, lamps.length), m = new THREE.Matrix4();
    lamps.forEach((p, i) => im.setMatrixAt(i, m.makeTranslation(p.x, p.y + 3.42, p.z)));
    im.computeBoundingSphere(); group.add(im);
  }
  // warm light pools on the road under each lamp at night (same material as the city's, tilted with the road)
  const poolMat = city?.streetLights?.poolMat;
  if (poolMat) {
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(g, poolMat, lamps.length), m = new THREE.Matrix4(), q = new THREE.Quaternion();
    lamps.forEach((p, i) => {
      const ridge = Math.abs(p.z - RIDGE_Z) < 12 && Math.abs(p.x - nearestRoadC(p)) < 0.01;
      const cx = ridge ? p.x : p.x - Math.sign(p.x - nearestRoadC(p)) * 2.2, cz = ridge ? p.z - Math.sign(p.z - RIDGE_Z) * 2.2 : p.z;
      const hx = surfaceAt(cx + 2, cz) - surfaceAt(cx - 2, cz), hz = surfaceAt(cx, cz + 2) - surfaceAt(cx, cz - 2);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-hx / 4, 1, -hz / 4).normalize());
      pools.setMatrixAt(i, m.compose(new THREE.Vector3(cx, surfaceAt(cx, cz) + 0.06, cz), q, new THREE.Vector3(11, 1, 11)));
    });
    pools.renderOrder = 2; pools.receiveShadow = false; pools.computeBoundingSphere(); group.add(pools);
  }
  // ---- lookout: paved parking area, railing towards the sea, benches and lamps
  {
    const L = LOOKOUT, y = lookoutY() + 0.03;
    const zTop = ROADS[0].b; // the paving starts exactly where the road ends (no grass gap)
    const pave = new THREE.PlaneGeometry(L.x1 - L.x0, zTop - L.z0); pave.rotateX(-Math.PI / 2);
    const uvp = pave.attributes.uv; for (let i = 0; i < uvp.count; i++) uvp.setXY(i, uvp.getX(i) * (L.x1 - L.x0) / 8, uvp.getY(i) * (zTop - L.z0) / 8);
    const pm = new THREE.Mesh(pave, roadMat); pm.position.set((L.x0 + L.x1) / 2, y, (L.z0 + zTop) / 2); pm.receiveShadow = true; group.add(pm);
    const marks = [];
    for (let x = L.x0 + 3; x <= L.x1 - 3; x += 3) { if (Math.abs(x) < 8) continue; marks.push(x - 0.06, y + 0.02, L.z1 - 1, x + 0.06, y + 0.02, L.z1 - 1, x + 0.06, y + 0.02, L.z1 - 6, x - 0.06, y + 0.02, L.z1 - 1, x + 0.06, y + 0.02, L.z1 - 6, x - 0.06, y + 0.02, L.z1 - 6); }
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3)); mg.computeVertexNormals();
    group.add(new THREE.Mesh(mg, lineMat));
    // railing along the sea side (posts + two rails), with a collider
    const steel = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: metal.map, color: 0xd8dde2, roughness: 0.35, metalness: 0.85 }));
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.1, 0.1), steel, 40), m4 = new THREE.Matrix4(); let n = 0;
    for (let x = L.x0 + 0.5; x <= L.x1 - 0.5; x += 2) posts.setMatrixAt(n++, m4.makeTranslation(x, y + 0.55, L.z0 + 0.4));
    posts.count = n; posts.castShadow = true; group.add(posts);
    for (const h of [0.6, 1.08]) { const rail = new THREE.Mesh(new THREE.BoxGeometry(L.x1 - L.x0 - 1, 0.06, 0.06), steel); rail.position.set((L.x0 + L.x1) / 2, y + h, L.z0 + 0.4); rail.castShadow = true; group.add(rail); }
    physics?.addStaticBox((L.x0 + L.x1) / 2, y + 0.6, L.z0 + 0.4, (L.x1 - L.x0) / 2, 0.65, 0.15);
    const bench = await assets.model('props/painted_wooden_bench.glb');
    const benches = [-14, -6, 6, 14].map((x) => ({ x, y, z: L.z0 + 2.2, rot: Math.PI, scale: 1 }));
    group.add(instanceModel(bench, benches, engine, { cast: true, maxDist: 250 }));
    if (physics) for (const b of benches) physics.addStaticBox(b.x, y + 0.25, b.z, 0.9, 0.25, 0.3);
  }
  if (city) await plantCityTrees(group, engine, physics, assets, city, foliage);
  engine.scene.add(group);
  group.userData.heightAt = surfaceAt;
  return group;
}

/** The same scanned trees in the city parks and between the suburb houses. */
async function plantCityTrees(group, engine, physics, assets, city, foliage) {
  const r = rng(777), trees = [[], [], []];
  const k = Math.min(1, foliage);
  const put = (x, y, z) => { const t = Math.floor(r() * 3); trees[t].push({ x, y, z, s: (t === 1 ? 2.0 : 1.7) + r() * 0.9, rot: r() * 6.28 }); };
  const inFoot = (x, z, pad) => city.footprints.some((f) => x > f.x0 - pad && x < f.x1 + pad && z > f.z0 - pad && z < f.z1 + pad);
  // parks: groups of deciduous trees between the palms
  for (const b of city.layout.blocks) {
    if (b.district !== DISTRICT.PARK) continue;
    const lx0 = b.x0 + SIDEWALK + 4, lx1 = b.x1 - SIDEWALK - 4, lz0 = b.z0 + SIDEWALK + 4, lz1 = b.z1 - SIDEWALK - 4;
    for (let i = 0, n = Math.round(14 * k), tries = 0; i < n && tries < 100; tries++) {
      const x = lx0 + r() * (lx1 - lx0), z = lz0 + r() * (lz1 - lz0);
      if (inFoot(x, z, 4) || city.layout.isOnRoad(x, z)) continue;
      put(x, 0.12, z); i++;
    }
  }
  // suburbs: the 6 m strips between the house rows are always free (houses: 26 m grid, at most 19.5 m wide)
  const nearStreet = (v) => { const d = ((v - CITY_MIN) % SPACING + SPACING) % SPACING; return d < 11 || d > SPACING - 11; };
  const strips = (xa, xb, za, zb, n) => {
    for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
      const col = Math.floor(r() * Math.floor((xb - xa) / 26)), x = xa + col * 26 + 21.5 + r() * 3, z = za + r() * (zb - za);
      if (nearStreet(x) || nearStreet(z)) continue;
      if (x > AIRPORT_AREA.x0 - 60 && x < AIRPORT_AREA.x1 + 60 && z > AIRPORT_AREA.z0 - 320 && z < AIRPORT_AREA.z1 + 40) continue;
      put(x, 0, z); i++;
    }
  };
  strips(-1700, -700, -555, 1700, Math.round(520 * k));
  strips(-700, 600, 705, 1700, Math.round(220 * k));
  const names = ['island_tree_01', 'island_tree_02', 'tree_small_02'];
  await Promise.all(names.map(async (n, i) => {
    const [near, far] = await Promise.all([assets.model(`nature/${n}.glb`), assets.model(`nature/${n}_far.glb`)]);
    const nd = Math.round(110 * (0.55 + 0.45 * k));
    instanceLods(group, engine, [near.scene.clone(), far.scene.clone()], trees[i], [[0, nd], [nd, 750]], { radius: 12, shadowPad: 40, farShadow: false });
  }));
  if (physics) for (const list of trees) for (const p of list) physics.addStaticCylinder(p.x, p.y, p.z, 0.16 * p.s, 3 * p.s);
}

/** Driving surface (bridge deck or terrain) at x/z. */
function surfaceAt(x, z) {
  for (const b of BRIDGES) if (Math.abs(x - b.x) < b.width / 2 + 1 && z <= b.z0 && z >= b.z1) return deckY((b.z0 - z) / (b.z0 - b.z1), b);
  return terrainHeight(x, z);
}
function nearestRoadC(p) {
  for (const b of BRIDGES) if (Math.abs(p.x - b.x) < 12) return b.x;
  for (const r of ROADS) if (r.dir === 'z' && Math.abs(p.x - r.c) < 12) return r.c;
  return p.x; // ridge road: lamps stand north/south of it, pools stay under the lamp
}

/** Low-poly copy of a scan (positions only) for collisions. */
function simplifiedShape(scene, tris) {
  scene.updateMatrixWorld(true);
  const pos = [], idx = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const pa = g.attributes.position, p = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) { p[i * 3] = pa.getX(i); p[i * 3 + 1] = pa.getY(i); p[i * 3 + 2] = pa.getZ(i); }
    const src = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: p.length / 3 }, (_, i) => i);
    const [out] = MeshoptSimplifier.simplify(src, p, 3, Math.min(src.length, tris * 3), 0.2, ['Permissive']); // eslint-disable-line
    const remap = new Map(), base = pos.length / 3;
    for (const i of out) {
      if (!remap.has(i)) { remap.set(i, remap.size); pos.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); }
      idx.push(base + remap.get(i));
    }
  });
  return { pos, idx };
}

/** Fewer triangles over the same vertices: only the index buffer changes (UV seams stay closed). */
function simplifyIndex(g, maxError) {
  const pa = g.attributes.position, p = new Float32Array(pa.count * 3);
  for (let i = 0; i < pa.count; i++) { p[i * 3] = pa.getX(i); p[i * 3 + 1] = pa.getY(i); p[i * 3 + 2] = pa.getZ(i); }
  const src = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: pa.count }, (_, i) => i);
  const [out] = MeshoptSimplifier.simplify(src, p, 3, Math.floor(src.length * 0.05 / 3) * 3, maxError, []);
  if (out.length >= 3 && out.length < src.length) g.setIndex(new THREE.BufferAttribute(pa.count > 65535 ? out : Uint16Array.from(out), 1));
  g.userData.lodTris = [src.length / 3, out.length / 3];
}

/** Instanced detail levels of a (multi-mesh) scanned model; bands = [[minDist, maxDist], ...] per level. */
function instanceLods(group, engine, scenes, placements, bands, opts) {
  if (!placements.length) return;
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const mats = placements.map((p) => new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), sc.set(p.s, p.s * (p.sy || 1), p.s)));
  scenes.forEach((scene, li) => {
    scene.updateMatrixWorld(true);
    const meshes = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (opts.simplify?.[li]) simplifyIndex(g, opts.simplify[li]);
      const m = o.material;
      engine.prepMaterial(m);
      if (m.transparent || m.alphaTest > 0) { m.alphaTest = li > 0 ? 0.28 : 0.42; m.transparent = false; m.side = THREE.DoubleSide; } // far level: lower cut-off so mip-mapped leaves stay dense
      const im = new THREE.InstancedMesh(g, m, placements.length);
      im.castShadow = li === 0 || opts.farShadow !== false; im.receiveShadow = true;
      if (m.alphaTest > 0) im.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.map, alphaTest: m.alphaTest, side: THREE.DoubleSide });
      group.add(im); meshes.push(im);
    });
    const [minDist, maxDist] = bands[li];
    new CulledInstances(meshes, mats, { minDist, maxDist, lodMax: li < bands.length - 1, radius: opts.radius, shadowPad: opts.shadowPad });
  });
}

// ---------------------------------------------------------------- bridge
function buildBridge(group, engine, physics, tex, B) {
  const W = B.width, half = W / 2, seg = 5, L = B.z0 - B.z1;
  const concrete = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.concrete.map, normalMap: tex.concrete.normalMap, color: new THREE.Color(0.86, 0.89, 0.92), roughness: 0.85 })); // cool grey: tones down the warm stains of the photo
  const asphalt = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.asphalt.map, normalMap: tex.asphalt.normalMap, roughness: 0.9 }));
  const steel = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.metal.map, color: 0xd8dde2, roughness: 0.35, metalness: 0.85 }));
  const lineMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xeeeee6, roughness: 0.6 }));
  const concreteDS = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.concrete.map, normalMap: tex.concrete.normalMap, roughness: 0.85, side: THREE.DoubleSide }));
  const steelDS = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: tex.metal.map, color: 0xd8dde2, roughness: 0.35, metalness: 0.85, side: THREE.DoubleSide }));
  const deck = [], sides = [], walk = [], lines = [], col = [];
  const P = (t) => ({ z: B.z0 - L * t, y: deckY(t, B) });
  const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  const n = Math.ceil(L / seg);
  for (let i = 0; i < n; i++) {
    const p0 = P(i / n), p1 = P((i + 1) / n);
    const X = B.x;
    // road surface (between the sidewalks), sidewalks raised 0.2 m, outer faces, underside
    quad(deck, [X - half + 2, p0.y, p0.z], [X + half - 2, p0.y, p0.z], [X + half - 2, p1.y, p1.z], [X - half + 2, p1.y, p1.z]);
    for (const s of [-1, 1]) {
      const xi = X + s * (half - 2), xo = X + s * half;
      quad(walk, [Math.min(xi, xo), p0.y + 0.2, p0.z], [Math.max(xi, xo), p0.y + 0.2, p0.z], [Math.max(xi, xo), p1.y + 0.2, p1.z], [Math.min(xi, xo), p1.y + 0.2, p1.z]);
      quad(sides, [xo, p0.y - 1.6, p0.z], [xo, p0.y + 0.2, p0.z], [xo, p1.y + 0.2, p1.z], [xo, p1.y - 1.6, p1.z]);
      quad(sides, [xi, p0.y, p0.z], [xi, p0.y + 0.2, p0.z], [xi, p1.y + 0.2, p1.z], [xi, p1.y, p1.z]); // curb face
    }
    quad(sides, [X + half, p0.y - 1.6, p0.z], [X - half, p0.y - 1.6, p0.z], [X - half, p1.y - 1.6, p1.z], [X + half, p1.y - 1.6, p1.z]);
    // markings: dashed centre line, solid edge lines
    if (i % 3 !== 2) quad(lines, [X - 0.12, p0.y + 0.03, p0.z], [X + 0.12, p0.y + 0.03, p0.z], [X + 0.12, p1.y + 0.03, p1.z], [X - 0.12, p1.y + 0.03, p1.z]);
    for (const s of [-1, 1]) { const x = X + s * (half - 2.4); quad(lines, [x - 0.1, p0.y + 0.03, p0.z], [x + 0.1, p0.y + 0.03, p0.z], [x + 0.1, p1.y + 0.03, p1.z], [x - 0.1, p1.y + 0.03, p1.z]); }
    // collision: road + sidewalks + railing walls (1.1 m)
    quad(col, [X - half, p0.y, p0.z], [X + half, p0.y, p0.z], [X + half, p1.y, p1.z], [X - half, p1.y, p1.z]);
    for (const s of [-1, 1]) { const x = X + s * half; quad(col, [x, p0.y, p0.z], [x, p0.y + 1.3, p0.z], [x, p1.y + 1.3, p1.z], [x, p1.y, p1.z]); }
  }
  const mesh = (arr, mat, uvMode) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const u = new Float32Array(arr.length / 3 * 2);
    for (let i = 0; i < arr.length / 3; i++) { const x = arr[i * 3], y = arr[i * 3 + 1], z = arr[i * 3 + 2]; u[i * 2] = uvMode === 'xz' ? x / 8 : (x + z) / 8; u[i * 2 + 1] = uvMode === 'xz' ? -z / 8 : y / 4 + z / 8; }
    g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; group.add(m); return m;
  };
  mesh(deck, asphalt, 'xz'); mesh(walk, concrete, 'xz'); mesh(sides, concreteDS, 'side'); mesh(lines, lineMat, 'xz');
  if (physics) {
    const idx = new Uint32Array(col.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i;
    physics.addStaticTrimesh(new Float32Array(col), idx);
  }
  // railings: posts + two rails on both sides (steel)
  const postG = new THREE.BoxGeometry(0.12, 1.1, 0.12);
  const posts = new THREE.InstancedMesh(postG, steel, Math.ceil(L / 2.5) * 2 + 4);
  const m4 = new THREE.Matrix4(); let k = 0;
  for (let d = 0; d <= L; d += 2.5) { const t = d / L, p = P(t); for (const s of [-1, 1]) posts.setMatrixAt(k++, m4.makeTranslation(B.x + s * (half - 0.15), p.y + 0.75, p.z)); }
  posts.count = k; posts.castShadow = true; group.add(posts);
  const rails = [];
  for (let i = 0; i < n; i++) {
    const p0 = P(i / n), p1 = P((i + 1) / n);
    for (const s of [-1, 1]) for (const h of [0.75, 1.28]) {
      const x = B.x + s * (half - 0.15);
      quadBox(rails, x, p0, p1, h, 0.06);
    }
  }
  mesh(rails, steelDS, 'side');
  const cables = [];
  const pyl = B.style === 'cable' ? [0.27, 0.73].map((t) => P(t)) : [];
  if (B.style === 'arch') {
    // two steel arches over the main span with vertical hangers, braced at the crown
    const t0 = 0.3, t1 = 0.7, rise = 34, arcSeg = 40, archR = 0.9;
    const springY = (t) => P(t).y + 0.5;
    const archPt = (s, u) => { const t = t0 + (t1 - t0) * u, p = P(t); return new THREE.Vector3(B.x + s * (half + 0.6), springY(t0) + (springY(t1) - springY(t0)) * u + rise * 4 * u * (1 - u), p.z); };
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: arcSeg + 1 }, (_, i) => archPt(s, i / arcSeg)));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, archR, 10, false), steel); tube.castShadow = true; tube.receiveShadow = true; group.add(tube);
      for (let i = 1; i < 24; i++) { const u = i / 24, a = archPt(s, u), d = P(t0 + (t1 - t0) * u); cables.push([new THREE.Vector3(a.x, d.y - 0.3, d.z), new THREE.Vector3(a.x, a.y - archR, a.z)]); }
    }
    for (const sd of [-1, 1]) { const a = archPt(sd, 0.5), l = new THREE.Mesh(WARN_GEO, WARN_MAT); l.position.set(a.x, a.y + archR + 0.2, a.z); group.add(l); }
    // wind bracing between the arches near the crown
    for (let i = 7; i <= 17; i += 2) {
      const a = archPt(-1, i / 24), b = archPt(1, i / 24);
      if (a.y - P(t0).y < 8) continue;
      const brace = new THREE.Mesh(new THREE.BoxGeometry(b.x - a.x, 0.7, 0.7), steel); brace.position.set(B.x, a.y, a.z); brace.castShadow = true; group.add(brace);
    }
    // massive abutments where the arches meet the deck
    for (const t of [t0, t1]) { const p = P(t); const ab = new THREE.Mesh(uvMetres(new THREE.BoxGeometry(W + 3, p.y + 12, 6)), concrete); ab.position.set(B.x, (p.y - 13.6) / 2, p.z); ab.castShadow = true; ab.receiveShadow = true; group.add(ab); physics?.addStaticBox(B.x, (p.y - 13.6) / 2 - 0.5, p.z, (W + 3) / 2, (p.y + 12) / 2 - 0.5, 3); }
  }
  // two pylons (A-frames from the water to 95 m), cross beams, stay cables
  for (const p of pyl) {
    for (const s of [-1, 1]) {
      const leg = uvMetres(new THREE.CylinderGeometry(1.5, 2.4, 105, 16)); leg.translate(0, 105 / 2 - 10, 0);
      const m = new THREE.Mesh(leg, concrete); m.position.set(B.x + s * (half + 2.6), 0, p.z); m.rotation.z = s * 0.045; m.castShadow = true; m.receiveShadow = true; group.add(m);
      physics?.addStaticCylinder(B.x + s * (half + 2.6), -10, p.z, 2.2, 105);
    }
    for (const sd of [-1, 1]) { const l = new THREE.Mesh(WARN_GEO, WARN_MAT); l.position.set(B.x + sd * (half + 2.6 - 95.6 * 0.045), 95.6, p.z); group.add(l); } // aviation warning lights
    for (const h of [p.y - 2.2, 70, 93]) { const beam = new THREE.Mesh(uvMetres(new THREE.BoxGeometry(W + 6.5 - (h > 60 ? (h - 60) * 0.1 : 0), 2.2, 2.2)), concrete); beam.position.set(B.x, h, p.z); beam.castShadow = true; group.add(beam); }
    // fan of stays to both sides along the deck
    for (const dir of [-1, 1]) for (let i = 1; i <= 11; i++) {
      const t = Math.min(1, Math.max(0, (B.z0 - p.z) / L + dir * i * 0.0215)), d = P(t);
      for (const s of [-1, 1]) cables.push([new THREE.Vector3(B.x + s * (half + 2.6 - (88 - i * 1.6) * 0.045), 88 - i * 1.6, p.z), new THREE.Vector3(B.x + s * (half - 0.1), d.y + 1.2, d.z)]);
    }
  }
  const cableG = new THREE.CylinderGeometry(0.11, 0.11, 1, 6); cableG.translate(0, 0.5, 0);
  const ci = new THREE.InstancedMesh(cableG, steel, cables.length);
  const qq = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3();
  cables.forEach(([a, b], i) => { const dv = b.clone().sub(a); qq.setFromUnitVectors(yAxis, dv.clone().normalize()); ci.setMatrixAt(i, m4.compose(a, qq, sc.set(1, dv.length(), 1))); });
  ci.castShadow = true; group.add(ci);
  // piers under the ramps (every 45 m where the deck is above the water)
  for (let d = 30; d < L - 20; d += 45) {
    const t = d / L, p = P(t); if (p.y < 4 || (B.style === 'cable' ? Math.abs(t - 0.27) < 0.04 || Math.abs(t - 0.73) < 0.04 : t > 0.28 && t < 0.72)) continue;
    for (const s of [-1, 1]) {
      const h = p.y - 1.6 + 10, pier = new THREE.Mesh(uvMetres(new THREE.CylinderGeometry(1.0, 1.3, h, 12)), concrete);
      pier.position.set(B.x + s * 5.5, p.y - 1.6 - h / 2, p.z); pier.castShadow = true; pier.receiveShadow = true; group.add(pier);
      physics?.addStaticCylinder(B.x + s * 5.5, -12, p.z, 1.2, p.y - 1.8 + 12);
    }
  }
}
/** Texture coordinates in metres (one photo tile = 4 m) for primitive boxes and cylinders. */
function uvMetres(g, tile = 4) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, P = g.parameters;
  for (let i = 0; i < uv.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    if (P.radiusTop !== undefined) uv.setXY(i, uv.getX(i) * Math.PI * 2 * Math.max(P.radiusTop, P.radiusBottom) / tile, y / tile);
    else if (ax > 0.5) uv.setXY(i, z / tile, y / tile); else if (ay > 0.5) uv.setXY(i, x / tile, z / tile); else uv.setXY(i, x / tile, y / tile);
  }
  return g;
}
const WARN_GEO = new THREE.SphereGeometry(0.45, 10, 8);
const WARN_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.15, 0.08) }); // bright enough for bloom at night

/** Thin rail box between two deck points (side faces only, enough for a rail). */
function quadBox(arr, x, p0, p1, h, r) {
  const q = (a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  const y0 = p0.y + h, y1 = p1.y + h;
  q([x - r, y0 - r, p0.z], [x - r, y0 + r, p0.z], [x - r, y1 + r, p1.z], [x - r, y1 - r, p1.z]);
  q([x + r, y0 + r, p0.z], [x + r, y0 - r, p0.z], [x + r, y1 - r, p1.z], [x + r, y1 + r, p1.z]);
  q([x - r, y0 + r, p0.z], [x + r, y0 + r, p0.z], [x + r, y1 + r, p1.z], [x - r, y1 + r, p1.z]);
}
export { deckY, roadAt, BAY as _BAY, SEA_LEVEL as _SEA };
