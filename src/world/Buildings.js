import { AIRPORT_AREA } from './Airport.js';
import * as THREE from 'three';
import { GeoBuilder } from '../core/GeoBuilder.js';
import { patchMaterial, rng } from '../core/utils.js';
import { NOISE_GLSL, addNoiseUniform } from './Materials.js';
import { DISTRICT, SIDEWALK, CURB_H, N_ROADS, SPACING, CITY_MIN } from './CityLayout.js';


// facade styles (bdata.x)
export const S_GLASS = 0, S_PLASTER = 1, S_CONCRETE = 2, S_ROOF = 3, S_STORE = 4, S_PLAIN = 5, S_INDUSTRIAL = 6, S_HOUSE = 7, S_TILES = 8;

const GLASS_TINTS = [[0.22, 0.4, 0.5], [0.13, 0.22, 0.36], [0.42, 0.33, 0.24], [0.5, 0.56, 0.6], [0.2, 0.42, 0.4], [0.3, 0.32, 0.36]];
const PASTELS = [[0.98, 0.78, 0.8], [0.72, 0.93, 0.86], [0.99, 0.86, 0.68], [0.82, 0.78, 0.96], [0.7, 0.86, 0.98], [0.98, 0.95, 0.84], [1.0, 0.97, 0.93], [0.95, 0.72, 0.62]];
const CONCRETE_TINTS = [[0.92, 0.9, 0.86], [0.8, 0.8, 0.82], [0.95, 0.93, 0.88], [0.7, 0.7, 0.72]];
const ROOF_TINTS = [[0.6, 0.26, 0.15], [0.52, 0.24, 0.17], [0.66, 0.34, 0.2], [0.36, 0.34, 0.33]];
const HOUSE_TINTS = [[1.0, 0.97, 0.92], [0.98, 0.86, 0.84], [0.84, 0.95, 0.9], [1.0, 0.93, 0.78], [0.86, 0.9, 1.0], [1.0, 1.0, 0.97]];
const NEON = [[4, 0.4, 2.2], [0.3, 2.6, 4], [4, 1.2, 0.3], [2.4, 0.4, 4], [0.4, 4, 1.6], [4, 0.3, 0.6]];

const FACADE_GLSL = /* glsl */`
varying vec2 vBUv; flat varying vec4 vBData; varying vec3 vBColor; varying vec3 vBNormalW; varying float vBWX;
uniform sampler2D tConcrete; uniform vec4 worldGlobals;
uniform sampler2D tAtlasD, tAtlasN;
// photo texture atlas (3 x 2 tiles): 0 brick, 1 smooth plaster, 2 clay roof tiles, 3 gravel roof, 4 corrugated iron, 5 granite
vec2 aDx, aDy; float fNTile = -1.0; vec2 fNUv; float fNK = 1.0;
vec4 atlasTex(sampler2D t, vec2 uv, float tile, float k) {
  vec2 cell = vec2(mod(tile, 3.0), 1.0 - floor(tile / 3.0));
  vec2 auv = (cell + fract(uv) * 0.98 + 0.01) / vec2(3.0, 2.0);
  return textureGrad(t, auv, aDx * k / vec2(3.0, 2.0), aDy * k / vec2(3.0, 2.0));
}
vec3 atlasCol(float tile, vec2 m, float k) { fNTile = tile; fNUv = m * k; fNK = k; return atlasTex(tAtlasD, m * k, tile, k).rgb; }
float bHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
`;

/** Packs the photo texture sets into one colour and one normal atlas (keeps the shader under 16 textures). */
function buildAtlas(textures, key) {
  const imgs = textures.map((t) => t[key].image);
  const T = Math.min(1024, (imgs[0].width || 2048) / 2); // 1024 px tiles from the 2K set, 512 px on phones (1K set)
  const c = document.createElement('canvas'); c.width = T * 3; c.height = T * 2;
  const g = c.getContext('2d');
  imgs.forEach((im, i) => g.drawImage(im, (i % 3) * T, Math.floor(i / 3) * T, T, T));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = key === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  return tex;
}

export function createBuildingMaterial(engine, textures) {
  const plasterMap = textures.plaster.map.clone(); plasterMap.repeat.set(0.45, 0.45); plasterMap.needsUpdate = true;
  const plasterNor = textures.plaster.normalMap.clone(); plasterNor.repeat.set(0.45, 0.45); plasterNor.needsUpdate = true;
  const concreteMap = textures.concrete.map.clone();
  const atlasD = buildAtlas(textures.facadeSets, 'map'), atlasN = buildAtlas(textures.facadeSets, 'normalMap');
  const mat = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: plasterMap, normalMap: plasterNor, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.9, metalness: 0 }));
  patchMaterial(mat, 'facade', (shader) => {
    shader.uniforms.tConcrete = { value: concreteMap };
    shader.uniforms.tAtlasD = { value: atlasD }; shader.uniforms.tAtlasN = { value: atlasN };
    addNoiseUniform(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 bdata; attribute vec3 bcolor;\nvarying vec2 vBUv; flat varying vec4 vBData; varying vec3 vBColor; varying vec3 vBNormalW; varying float vBWX;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvBUv = uv; vBData = bdata; vBColor = bcolor; vBNormalW = normalize(mat3(modelMatrix) * normal); vBWX = (modelMatrix * vec4(position, 1.0)).x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FACADE_GLSL + NOISE_GLSL + '\nfloat fWall = 1.0; float fRough = 0.9; float fMetal = 0.0; vec3 fEmit = vec3(0.0);')
      .replace('#include <map_fragment>', /* glsl */`
{
  float style = floor(vBData.x + 0.5); float seed = floor(vBData.y * 4096.0 + 0.5) / 4096.0; float fh = max(vBData.z, 2.5); float modW = max(vBData.w, 1.0);
  vec2 m = vBUv;
  aDx = dFdx(m); aDy = dFdy(m); // derivatives before any branching (needed for textureGrad)
  // no brick on the art-deco beach front (Ocean Drive, east of x = 420): pastel stucco there
  float wallPick = vBWX > 420.0 ? 0.5 + 0.5 * bHash(vec3(seed * 31.0, 5.0, 9.0)) : bHash(vec3(seed * 31.0, 5.0, 9.0));
  float fi = floor(m.y / fh); float fy = fract(m.y / fh);
  float ci = floor(m.x / modW); float fx = fract(m.x / modW);
  float night = worldGlobals.z;
  vec3 plaster = texture2D(map, vMapUv).rgb;
  vec3 conc = texture2D(tConcrete, m * 0.33).rgb;
  float rnd = bHash(vec3(ci, fi, seed * 97.0 + floor(vBNormalW.x * 2.0 + vBNormalW.z * 3.0 + 0.5) * 13.0));
  float lit = step(rnd, 0.08 + 0.32 * bHash(vec3(fi * 0.21, seed * 33.0, 1.7)));
  vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.92, 1.0), step(0.72, bHash(vec3(ci * 1.7, fi, seed))));
  float curtain = step(0.55, bHash(vec3(ci, fi * 3.1, seed + 4.0)));
  vec3 base = vBColor; float win = 0.0;
  if (style < 0.5) { // glass curtain wall
    float frame = 1.0 - step(0.035, fx) * step(fx, 0.965) * step(0.05, fy) * step(fy, 0.97);
    float spandrel = 1.0 - step(0.2, fy);
    vec3 glass = vBColor * (0.85 + 0.3 * rnd);
    base = mix(glass, vBColor * 0.35 + 0.05, max(frame, spandrel * 0.85));
    win = (1.0 - frame) * (1.0 - spandrel);
    fRough = mix(0.5, 0.035 + rnd * 0.05 + night * 0.12, win); fMetal = mix(0.6, 0.92, win); fWall = 0.0;
    vec3 interior = warm * (0.9 + 1.1 * rnd) * mix(1.0, 0.45, curtain * smoothstep(0.55, 0.95, fy));
    fEmit = interior * lit * win * night;
  } else if (style < 1.5) { // plaster with punched windows (photo brick / smooth plaster / beige plaster)
    if (wallPick < 0.34) base = atlasCol(0.0, m, 0.42) * mix(vec3(1.0), vBColor, 0.25) * 1.05;
    else if (wallPick < 0.67) base = atlasCol(1.0, m, 0.35) * vBColor * 1.3;
    else base = plaster * vBColor * 1.15;
    float ground = 1.0 - step(1.0, fi);
    vec2 wmin = mix(vec2(0.24, 0.3), vec2(0.07, 0.08), ground);
    vec2 wmax = mix(vec2(0.76, 0.84), vec2(0.93, 0.78), ground);
    float inWin = step(wmin.x, fx) * step(fx, wmax.x) * step(wmin.y, fy) * step(fy, wmax.y);
    float inFrame = step(wmin.x - 0.03, fx) * step(fx, wmax.x + 0.03) * step(wmin.y - 0.04, fy) * step(fy, wmax.y + 0.04) - inWin;
    float sill = step(wmin.x - 0.05, fx) * step(fx, wmax.x + 0.05) * step(wmin.y - 0.09, fy) * step(fy, wmin.y - 0.04);
    float band = step(0.93, fy) * 0.12;
    base *= 1.0 + band;
    base = mix(base, vec3(0.92), clamp(inFrame + sill, 0.0, 1.0));
    vec3 glass = mix(vec3(0.06, 0.08, 0.1), vec3(0.16, 0.2, 0.22), rnd);
    base = mix(base, glass, inWin);
    win = inWin;
    fRough = mix(0.88, 0.05 + night * 0.15, inWin); fMetal = mix(0.0, 0.7, inWin); fWall = 1.0 - inWin - inFrame;
    vec3 interior = warm * (0.7 + 0.9 * rnd) * mix(1.0, 0.5, curtain * step(0.6, fy));
    fEmit = interior * lit * inWin * night * mix(1.0, 1.6, ground);
  } else if (style < 2.5) { // concrete with ribbon windows
    base = conc * vBColor;
    float inWin = step(0.32, fy) * step(fy, 0.86);
    float mull = 1.0 - step(0.03, fx) * step(fx, 0.97);
    base = mix(base, mix(vec3(0.08, 0.1, 0.12), vec3(0.18), mull), inWin);
    win = inWin * (1.0 - mull);
    fRough = mix(0.85, 0.05, win); fMetal = mix(0.0, 0.8, win); fWall = 1.0 - inWin;
    fEmit = warm * (1.2 + rnd) * lit * win * night;
  } else if (style < 3.5) { // flat roof: photo gravel
    float tiles = fbm(m * 0.7 + seed * 10.0);
    base = atlasCol(3.0, m, 0.3) * mix(0.75, 0.95, tiles) * mix(vec3(1.0), vBColor, 0.4);
    fRough = 0.95; fWall = 0.4;
  } else if (style < 4.5) { // storefront podium: glass ground floor + concrete above
    float ground = 1.0 - step(1.0, fi);
    base = mix(conc * vBColor, atlasCol(5.0, m, 0.6) * 0.9, ground); // granite plinth on the shop floor
    float inWin = ground * step(0.06, fx) * step(fx, 0.94) * step(0.05, fy) * step(fy, 0.82);
    float upper = (1.0 - ground) * step(0.3, fy) * step(fy, 0.8) * step(0.1, fx) * step(fx, 0.9);
    float w = max(inWin, upper);
    base = mix(base, vec3(0.05, 0.07, 0.09), w);
    win = w; fRough = mix(0.8, 0.04, w); fMetal = mix(0.0, 0.85, w); fWall = 1.0 - w;
    vec3 shop = mix(vec3(1.0, 0.85, 0.65), vec3(0.75, 0.9, 1.0), step(0.5, bHash(vec3(ci, 0.0, seed)))) * 1.1;
    float shopOn = step(0.3, bHash(vec3(ci * 3.1, 7.0, seed)));
    float shopGrad = mix(0.25, 1.0, smoothstep(0.15, 0.75, fy)) * (0.65 + 0.35 * step(0.5, fract(fx * 5.0 + seed * 3.0))) * (1.0 - 0.6 * step(0.68, fy) * step(fy, 0.72));
    fEmit = (shop * inWin * mix(0.0, 0.26 * shopOn * shopGrad, night) + warm * upper * lit * night * 0.8);
  } else if (style < 5.5) { // plain wall: smooth plaster photo
    base = atlasCol(1.0, m, 0.35) * vBColor * 1.3; fRough = 0.9; fWall = 1.0;
  } else if (style < 6.5) { // industrial corrugated
    base = atlasCol(4.0, m, 0.45) * mix(vec3(1.0), vBColor, 0.5);
    fRough = 0.6; fMetal = 0.3; fWall = 0.3;
  } else if (style < 7.5) { // house: small windows with shutters, a door on the ground floor
    base = wallPick < 0.3 ? atlasCol(0.0, m, 0.42) * 1.05 : atlasCol(1.0, m, 0.35) * vBColor * 1.32;
    float inWin = step(0.33, fx) * step(fx, 0.67) * step(0.32, fy) * step(fy, 0.8);
    float shutter = (step(0.2, fx) * step(fx, 0.32) + step(0.68, fx) * step(fx, 0.8)) * step(0.32, fy) * step(fy, 0.8);
    float door = (1.0 - step(1.0, fi)) * step(0.5, bHash(vec3(ci, seed, 3.0))) * step(0.36, fx) * step(fx, 0.64) * step(fy, 0.78);
    vec3 shutterCol = mix(vec3(0.12, 0.35, 0.33), vec3(0.95, 0.95, 0.92), step(0.5, bHash(vec3(seed, 1.0, 2.0))));
    base = mix(base, shutterCol * (0.85 + 0.15 * step(0.5, fract(fy * 14.0))), shutter);
    vec3 glass = mix(vec3(0.05, 0.07, 0.09), vec3(0.14, 0.18, 0.2), rnd);
    base = mix(base, glass, inWin * (1.0 - door));
    base = mix(base, vec3(0.32, 0.2, 0.12), door);
    win = inWin * (1.0 - door);
    fRough = mix(0.88, 0.06 + night * 0.15, win); fMetal = mix(0.0, 0.6, win); fWall = 1.0 - inWin - shutter - door;
    fEmit = warm * (0.6 + 0.6 * rnd) * lit * win * night;
  } else { // terracotta tile roof (uv: x along the eave, y up the slope)
    base = atlasCol(2.0, m, 0.5) * mix(vec3(0.92), vBColor * 1.3, 0.18) * (0.9 + 0.2 * fbm(m * 0.8 + seed * 9.0));
    fRough = 0.72; fWall = 0.0;
  }
  // grime towards the ground and slight per-building variation
  float grime = smoothstep(3.0, 0.0, m.y) * 0.22 + (fbm(m * vec2(0.15, 0.05) + seed * 7.0) - 0.5) * 0.12 * fWall;
  base *= 1.0 - grime;
  diffuseColor.rgb = base;
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = fMetal;')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = (fNTile >= 0.0 ? atlasTex(tAtlasN, fNUv, fNTile, fNK).xyz : texture2D( normalMap, vNormalMapUv ).xyz) * 2.0 - 1.0;')
        + '\nnormal = normalize(mix(nonPerturbedNormal, normal, fWall));')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fEmit;');
  });
  return mat;
}

/** Generates all buildings for the layout. Returns builders per chunk and physics boxes. */
export function generateBuildings(layout, seed = 7) {
  const r = rng(seed);
  const CH = 2; // blocks per chunk side
  const nCh = Math.ceil((N_ROADS - 1) / CH);
  const chunks = Array.from({ length: nCh * nCh }, () => new GeoBuilder({ color: false, extra: 'bdata' }));
  const colors = Array.from({ length: nCh * nCh }, () => []);
  const neon = new GeoBuilder({ color: true });
  const colliders = [];
  const footprints = [];
  const awnings = [];
  const rooftopSpots = [];
  const suburbLots = []; // suburb houses (not in footprints: those are also used for the minimap and the palms)

  const add = (ci, x0, y0, z0, x1, y1, z1, style, tint, fh, mod, s, opts = {}) => {
    const b = chunks[ci]; const before = b.vcount;
    const ex = [style, s, fh, mod];
    b.box(x0, y0, z0, x1, y1, z1, { tile: 1, extra: ex, topExtra: [S_ROOF, s, 3, 1], top: opts.top !== false, vOffset: y0 });
    const added = b.vcount - before; for (let i = 0; i < added; i++) colors[ci].push(...tint);
    if (opts.collide !== false) colliders.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, hz: (z1 - z0) / 2 });
  };
  const snap = (v, m) => Math.max(m, Math.round(v / m) * m);

  const roofDetails = (ci, x0, z0, x1, z1, y, s) => {
    const n = 1 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const w = 2 + r() * 4, d = 2 + r() * 4, h = 1 + r() * 2.5;
      const cx = x0 + 3 + r() * Math.max(0.1, x1 - x0 - 6 - w), cz = z0 + 3 + r() * Math.max(0.1, z1 - z0 - 6 - d);
      add(ci, cx, y, cz, cx + w, y + h, cz + d, S_PLAIN, [0.75, 0.75, 0.75], 3, 1, s, { collide: false });
    }
    // parapet
    const p = 0.35, ph = 1.1;
    add(ci, x0, y, z0, x1, y + ph, z0 + p, S_PLAIN, [0.85, 0.85, 0.85], 3, 1, s, { collide: false, top: true });
    add(ci, x0, y, z1 - p, x1, y + ph, z1, S_PLAIN, [0.85, 0.85, 0.85], 3, 1, s, { collide: false });
    add(ci, x0, y, z0, x0 + p, y + ph, z1, S_PLAIN, [0.85, 0.85, 0.85], 3, 1, s, { collide: false });
    add(ci, x1 - p, y, z0, x1, y + ph, z1, S_PLAIN, [0.85, 0.85, 0.85], 3, 1, s, { collide: false });
  };

  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const ncross = (a, b) => { const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; const l = Math.hypot(...c) || 1; return c.map((v) => v / l); };
  const hipRoof = (ci, x0, z0, x1, z1, y, rh, tint, s) => {
    const b = chunks[ci]; const before = b.vcount;
    const o = 0.45, ex0 = x0 - o, ex1 = x1 + o, ez0 = z0 - o, ez1 = z1 + o, top = y + rh;
    const ex = [S_TILES, s, 3, 1];
    const W = ex1 - ex0, D = ez1 - ez0;
    const face = (pts) => {
      const n = ncross(vsub(pts[1], pts[0]), vsub(pts[2], pts[0]));
      const eave = Math.hypot(...vsub(pts[1], pts[0]));
      const slope = (p) => Math.hypot(p[0] - pts[0][0], p[2] - pts[0][2]) * 0 + Math.abs(p[1] - y) / Math.max(0.2, Math.abs(n[1]) < 0.99 ? Math.sqrt(1 - n[1] * n[1]) : 1);
      const uvOf = (p) => { const e = vsub(pts[1], pts[0]); const el = Math.hypot(...e); const d = vsub(p, pts[0]); return [(d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / el, slope(p)]; };
      if (pts.length === 4) b.quad(pts[0], pts[1], pts[2], pts[3], n, pts.map(uvOf), null, ex);
      else b.tri(pts[0], pts[1], pts[2], n, pts.map(uvOf), null, ex);
      return eave;
    };
    if (W >= D) {
      const rx0 = ex0 + D / 2, rx1 = ex1 - D / 2, cz = (ez0 + ez1) / 2;
      face([[ex0, y, ez1], [ex1, y, ez1], [rx1, top, cz], [rx0, top, cz]]);
      face([[ex1, y, ez0], [ex0, y, ez0], [rx0, top, cz], [rx1, top, cz]]);
      face([[ex0, y, ez0], [ex0, y, ez1], [rx0, top, cz]]);
      face([[ex1, y, ez1], [ex1, y, ez0], [rx1, top, cz]]);
    } else {
      const rz0 = ez0 + W / 2, rz1 = ez1 - W / 2, cx = (ex0 + ex1) / 2;
      face([[ex1, y, ez1], [ex1, y, ez0], [cx, top, rz0], [cx, top, rz1]]);
      face([[ex0, y, ez0], [ex0, y, ez1], [cx, top, rz1], [cx, top, rz0]]);
      face([[ex0, y, ez1], [ex1, y, ez1], [cx, top, rz1]]);
      face([[ex1, y, ez0], [ex0, y, ez0], [cx, top, rz0]]);
    }
    // soffit (underside of the overhang)
    b.quad([ex0, y, ez0], [ex1, y, ez0], [ex1, y, ez1], [ex0, y, ez1], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], null, [S_PLAIN, s, 3, 1]);
    const added = b.vcount - before; for (let i = 0; i < added; i++) colors[ci].push(...tint);
  };

  const cornice = (ci, x0, z0, x1, z1, y, s) => {
    add(ci, x0 - 0.35, y - 0.55, z0 - 0.35, x1 + 0.35, y, z1 + 0.35, S_PLAIN, [0.95, 0.94, 0.9], 3, 1, s, { collide: false });
  };

  const neonOutline = (x0, z0, x1, z1, y, col, t = 0.25) => {
    const c = col;
    neon.box(x0 - 0.05, y, z0 - 0.05, x1 + 0.05, y + t, z0 + 0.1, { color: c });
    neon.box(x0 - 0.05, y, z1 - 0.1, x1 + 0.05, y + t, z1 + 0.05, { color: c });
    neon.box(x0 - 0.05, y, z0, x0 + 0.1, y + t, z1, { color: c });
    neon.box(x1 - 0.1, y, z0, x1 + 0.05, y + t, z1, { color: c });
  };

  const tower = (ci, cx, cz, w, d, H, baseY, b) => {
    const s = r();
    const style = r() < 0.72 ? S_GLASS : S_CONCRETE;
    const tint = style === S_GLASS ? r.pick(GLASS_TINTS) : r.pick(CONCRETE_TINTS);
    const fh = style === S_GLASS ? 3.8 : 3.6;
    const tiers = H > 150 ? 3 : H > 90 ? 2 : 1;
    let y = baseY, cw = w, cd = d;
    for (let t = 0; t < tiers; t++) {
      const th = t === tiers - 1 ? H - (y - baseY) : H * (t === 0 ? 0.55 : 0.28);
      const x0 = cx - cw / 2, x1 = cx + cw / 2, z0 = cz - cd / 2, z1 = cz + cd / 2;
      add(ci, x0, y, z0, x1, y + th, z1, style, tint, fh, 1.6, s);
      y += th;
      if (t < tiers - 1) { cw = snap(cw * 0.78, 1.6); cd = snap(cd * 0.78, 1.6); }
    }
    const x0 = cx - cw / 2, x1 = cx + cw / 2, z0 = cz - cd / 2, z1 = cz + cd / 2;
    roofDetails(ci, x0, z0, x1, z1, y, s);
    rooftopSpots.push({ x: cx, y, z: cz, w: cw, d: cd });
    if (r() < 0.55) neonOutline(x0, z0, x1, z1, y - 0.6, r.pick(NEON).map((v) => v * 0.8), 0.3);
    if (r() < 0.3) { // antenna / spire
      const sh = 10 + r() * 25;
      add(ci, cx - 0.4, y, cz - 0.4, cx + 0.4, y + sh, cz + 0.4, S_PLAIN, [0.6, 0.6, 0.6], 3, 1, s, { collide: false });
      neon.box(cx - 0.5, y + sh, cz - 0.5, cx + 0.5, y + sh + 0.8, cz + 0.5, { color: [6, 0.2, 0.1] });
    }
    const f = { x0: cx - w / 2, z0: cz - d / 2, x1: cx + w / 2, z1: cz + d / 2, h: H + baseY, kind: 'tower', style, tint, seed: s, fh, mod: 1.6, base: baseY, top: y, district: b.district, pent: { x0, z0, x1, z1 } };
    footprints.push(f);
    return f;
  };

  const midrise = (ci, x0, z0, x1, z1, H, b, forceStyle) => {
    const s = r();
    const style = forceStyle ?? r.pick([S_PLASTER, S_PLASTER, S_CONCRETE, S_GLASS, S_STORE]);
    const mod = style === S_PLASTER ? 3.2 : 1.6;
    x1 = x0 + snap(x1 - x0, mod); z1 = z0 + snap(z1 - z0, mod);
    const tint = style === S_GLASS ? r.pick(GLASS_TINTS) : style === S_PLASTER ? r.pick(PASTELS) : r.pick(CONCRETE_TINTS);
    const fh = style === S_PLASTER ? 3.3 : 3.6;
    if (style === S_PLASTER || style === S_CONCRETE) {
      // store podium for ground floor
      add(ci, x0, CURB_H, z0, x1, CURB_H + 4.2, z1, S_STORE, r.pick(CONCRETE_TINTS), 4.2, 3.2, s);
      add(ci, x0, CURB_H + 4.2, z0, x1, CURB_H + H, z1, style, tint, fh, mod, s);
      if (r() < 0.6) awnings.push({ x0, z0, x1, z1, y: CURB_H + 3.6, color: r.pick(PASTELS) });
    } else {
      add(ci, x0, CURB_H, z0, x1, CURB_H + H, z1, style, tint, fh, mod, s);
    }
    roofDetails(ci, x0, z0, x1, z1, CURB_H + H, s);
    if (style === S_PLASTER || style === S_CONCRETE) cornice(ci, x0, z0, x1, z1, CURB_H + H, s);
    if (style !== S_GLASS) cornice(ci, x0, z0, x1, z1, CURB_H + 4.5, s);
    rooftopSpots.push({ x: (x0 + x1) / 2, y: CURB_H + H, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });
    footprints.push({ x0, z0, x1, z1, h: H, kind: b.district === DISTRICT.BEACH ? 'beach' : 'midrise', style, tint, podium: style === S_PLASTER || style === S_CONCRETE, fh, mod, seed: s, base: CURB_H, top: CURB_H + H, district: b.district });
    return { x0, z0, x1, z1 };
  };

  for (const b of layout.blocks) {
    const ci = Math.floor(b.bj / CH) * nCh + Math.floor(b.bi / CH);
    const lx0 = b.x0 + SIDEWALK, lx1 = b.x1 - SIDEWALK, lz0 = b.z0 + SIDEWALK, lz1 = b.z1 - SIDEWALK;
    const L = lx1 - lx0;
    b.buildings = [];
    switch (b.district) {
      case DISTRICT.DOWNTOWN: {
        const podH = 8 + r() * 6;
        add(ci, lx0 + 2, CURB_H, lz0 + 2, lx1 - 2, CURB_H + podH, lz1 - 2, S_STORE, r.pick(CONCRETE_TINTS), 4.4, 3.2, r());
        const pod = { x0: lx0 + 2, z0: lz0 + 2, x1: lx1 - 2, z1: lz1 - 2, h: podH };
        footprints.push(pod);
        const n = 1 + Math.floor(r() * 2.6);
        const spots = n === 1 ? [[0, 0]] : n === 2 ? [[-0.24, -0.2], [0.24, 0.22]] : [[-0.25, -0.25], [0.25, -0.22], [0, 0.27]];
        for (const [ox, oz] of spots) {
          const w = snap(20 + r() * (n === 1 ? 22 : 12), 1.6), d = snap(20 + r() * (n === 1 ? 22 : 12), 1.6);
          const H = 50 + b.downtownness * (110 + r() * 150) + r() * 40;
          const t = tower(ci, b.cx + ox * L, b.cz + oz * L, w, d, H, CURB_H + podH, b);
          t.sub = true; // stands on the podium: entered through the podium's doors
          if (!pod.kind) Object.assign(pod, { kind: 'tower', style: t.style, tint: t.tint, seed: t.seed, fh: t.fh, mod: t.mod, top: t.top, pent: t.pent, district: b.district, base: CURB_H });
        }
        break;
      }
      case DISTRICT.MIDTOWN: {
        const split = r() < 0.5;
        const parts = split ? [[lx0, lz0, b.cx - 1.5, lz1], [b.cx + 1.5, lz0, lx1, lz1]] : [[lx0, lz0, lx1, b.cz - 1.5], [lx0, b.cz + 1.5, lx1, lz1]];
        for (const [x0, z0, x1, z1] of parts) {
          if (r() < 0.5) {
            // split again
            const sx = (x1 - x0) > (z1 - z0);
            const m = sx ? (x0 + x1) / 2 : (z0 + z1) / 2;
            const sub = sx ? [[x0, z0, m - 1.5, z1], [m + 1.5, z0, x1, z1]] : [[x0, z0, x1, m - 1.5], [x0, m + 1.5, x1, z1]];
            for (const [a, c, e, f] of sub) midrise(ci, a + 1, c + 1, e - 1, f - 1, 10 + r() * 32, b);
          } else midrise(ci, x0 + 1, z0 + 1, x1 - 1, z1 - 1, 14 + r() * 45, b);
        }
        break;
      }
      case DISTRICT.BEACH: {
        // pastel art-deco hotels facing the ocean (east side) + condo towers inland
        let z = lz0 + 1;
        while (z < lz1 - 12) {
          const d = Math.min(14 + r() * 14, lz1 - 1 - z);
          const w = 18 + r() * 12;
          const H = 10 + r() * 16;
          const box = midrise(ci, lx1 - w - 1, z, lx1 - 1, z + d, H, b, S_PLASTER);
          const nc = r.pick(NEON);
          neonOutline(box.x0, box.z0, box.x1, box.z1, CURB_H + H - 1.2, nc, 0.18);
          neonOutline(box.x0, box.z0, box.x1, box.z1, CURB_H + 4.1, nc.map((v) => v * 0.7), 0.12);
          // vertical sign facing the ocean
          if (r() < 0.7) neon.box(box.x1 + 0.1, CURB_H + 5, (box.z0 + box.z1) / 2 - 0.4, box.x1 + 0.5, CURB_H + H - 0.5, (box.z0 + box.z1) / 2 + 0.4, { color: r.pick(NEON) });
          z += d + 2 + r() * 3;
        }
        if (r() < 0.75) tower(ci, lx0 + 18, b.cz, snap(24, 1.6), snap(30 + r() * 10, 1.6), 40 + r() * 60, CURB_H, b);
        break;
      }
      case DISTRICT.RESIDENTIAL: {
        const n = 4, cell = L / n;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          if (r() < 0.12) continue;
          // keep inner cells for back yards: only perimeter houses
          if (i > 0 && i < n - 1 && j > 0 && j < n - 1) continue;
          const x0 = lx0 + i * cell + 3 + r() * 2, z0 = lz0 + j * cell + 3 + r() * 2;
          const w = cell - 6 - r() * 4, d = cell - 7 - r() * 4;
          const H = r() < 0.55 ? 3.6 : 6.9;
          const s = r(); const tint = r.pick(HOUSE_TINTS);
          const hx1 = x0 + snap(w, 3.2), hz1 = z0 + snap(d, 3.2);
          add(ci, x0, CURB_H, z0, hx1, CURB_H + H, hz1, S_HOUSE, tint, 3.45, 3.2, s, { top: false });
          const rh = 1.6 + r() * 1.2, roof = r.pick(ROOF_TINTS);
          hipRoof(ci, x0, z0, hx1, hz1, CURB_H + H, rh, roof, s);
          footprints.push({ x0, z0, x1: x0 + w, z1: z0 + d, h: H, kind: 'house', style: S_HOUSE, tint, roof, seed: s, fh: 3.45, mod: 3.2, floors: H > 5 ? 2 : 1, base: CURB_H, top: CURB_H + H, district: b.district, box: { x0, z0, x1: hx1, z1: hz1 } });
          b.buildings.push({ x0, z0, x1: x0 + w, z1: z0 + d });
        }
        break;
      }
      case DISTRICT.INDUSTRIAL: {
        const k = r() < 0.5 ? 1 : 2;
        for (let i = 0; i < k; i++) {
          const x0 = lx0 + 3 + i * (L / k), x1 = x0 + L / k - 8, z0 = lz0 + 4, z1 = lz1 - 18;
          const H = 9 + r() * 6;
          const tint = r.pick([[0.75, 0.78, 0.8], [0.85, 0.75, 0.6], [0.6, 0.7, 0.8]]);
          const s = r();
          add(ci, x0, CURB_H, z0, x1, CURB_H + H, z1, S_INDUSTRIAL, tint, 4, 1, s);
          footprints.push({ x0, z0, x1, z1, h: H, kind: 'industrial', style: S_INDUSTRIAL, tint, seed: s, fh: 4, mod: 1, base: CURB_H, top: CURB_H + H, district: b.district });
        }
        // shipping containers in the yard
        for (let c = 0; c < 10; c++) {
          const x = lx0 + 4 + r() * (L - 16), z = lz1 - 15 + r() * 10, stack = r() < 0.4 ? 2 : 1;
          const col = r.pick([[0.7, 0.15, 0.1], [0.1, 0.3, 0.6], [0.2, 0.5, 0.25], [0.8, 0.55, 0.1], [0.5, 0.5, 0.5]]);
          for (let sIdx = 0; sIdx < stack; sIdx++) add(ci, x, CURB_H + sIdx * 2.6, z, x + 12.2, CURB_H + 2.59 + sIdx * 2.6, z + 2.44, S_INDUSTRIAL, col, 4, 1, r());
        }
        break;
      }
      default: break; // parks & parking: handled elsewhere
    }
  }

  // ---- outer suburbs (drivable: houses have collision boxes, merged into the static trimesh like the city)
  const sub = chunks.length; chunks.push(new GeoBuilder({ color: false, extra: 'bdata' })); colors.push([]);
  const sub2 = chunks.length; chunks.push(new GeoBuilder({ color: false, extra: 'bdata' })); colors.push([]);
  const overStreet = (a, b) => { const p = CITY_MIN + Math.floor((b - CITY_MIN) / SPACING) * SPACING; return p + 7.5 > a || p + SPACING - 7.5 < b; };
  const suburb = (xa, xb, za, zb, ci) => {
    for (let x = xa; x < xb; x += 26) for (let z = za; z < zb; z += 24) {
      if (((x - CITY_MIN) % SPACING + SPACING) % SPACING < 20 || ((z - CITY_MIN) % SPACING + SPACING) % SPACING < 20) continue; // keep streets free
      if (r() < 0.18) continue;
      if (x > AIRPORT_AREA.x0 && x < AIRPORT_AREA.x1 && z > AIRPORT_AREA.z0 && z < AIRPORT_AREA.z1) continue; // airport
      const w = 9 + r() * 6, d = 8 + r() * 5, H = r() < 0.6 ? 3.6 : 6.9, s = r();
      const x0 = x + r() * 4, z0 = z + r() * 4;
      if (overStreet(x0, x0 + w) || overStreet(z0, z0 + d)) continue; // houses never reach into a street
      const tint = r.pick(HOUSE_TINTS);
      add(ci, x0, 0, z0, x0 + w, H, z0 + d, S_HOUSE, tint, 3.45, 3.2, s, { top: false });
      const rh = 1.5 + r(), roof = r.pick(ROOF_TINTS);
      hipRoof(ci, x0, z0, x0 + w, z0 + d, H, rh, roof, s);
      suburbLots.push({ x0, z0, x1: x0 + w, z1: z0 + d, h: H, kind: 'house', style: S_HOUSE, tint, roof, seed: s, fh: 3.45, mod: 3.2, floors: H > 5 ? 2 : 1, base: 0, top: H, district: 'suburb' });
    }
  };
  suburb(-1700, -700, -560, 1700, sub);
  suburb(-700, 600, 700, 1700, sub2);

  const meshes = chunks.map((b, i) => {
    if (b.empty) return null;
    const g = b.build();
    g.setAttribute('bcolor', new THREE.Float32BufferAttribute(colors[i], 3));
    return g;
  }).filter(Boolean);
  // every building you can walk up to is a lot that can be bought and entered; id = index (same on every client)
  const lots = footprints.filter((f) => f.kind && !f.sub).concat(suburbLots);
  lots.forEach((l, i) => { l.id = i; });
  return { geometries: meshes, neon: neon.empty ? null : neon.build(), colliders, footprints, awnings, rooftopSpots, lots };
}
