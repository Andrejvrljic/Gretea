import * as THREE from 'three';
import { GeoBuilder } from '../core/GeoBuilder.js';
import { patchMaterial, rng } from '../core/utils.js';
import { NOISE_GLSL } from './Materials.js';
import { DISTRICT, SIDEWALK, CURB_H, N_ROADS, SPACING, CITY_MIN } from './CityLayout.js';

// facade styles (bdata.x)
export const S_GLASS = 0, S_PLASTER = 1, S_CONCRETE = 2, S_ROOF = 3, S_STORE = 4, S_PLAIN = 5, S_INDUSTRIAL = 6;

const GLASS_TINTS = [[0.22, 0.4, 0.5], [0.13, 0.22, 0.36], [0.42, 0.33, 0.24], [0.5, 0.56, 0.6], [0.2, 0.42, 0.4], [0.3, 0.32, 0.36]];
const PASTELS = [[0.98, 0.78, 0.8], [0.72, 0.93, 0.86], [0.99, 0.86, 0.68], [0.82, 0.78, 0.96], [0.7, 0.86, 0.98], [0.98, 0.95, 0.84], [1.0, 0.97, 0.93], [0.95, 0.72, 0.62]];
const CONCRETE_TINTS = [[0.92, 0.9, 0.86], [0.8, 0.8, 0.82], [0.95, 0.93, 0.88], [0.7, 0.7, 0.72]];
const NEON = [[4, 0.4, 2.2], [0.3, 2.6, 4], [4, 1.2, 0.3], [2.4, 0.4, 4], [0.4, 4, 1.6], [4, 0.3, 0.6]];

const FACADE_GLSL = /* glsl */`
varying vec2 vBUv; varying vec4 vBData; varying vec3 vBColor; varying vec3 vBNormalW;
uniform sampler2D tConcrete; uniform vec4 worldGlobals;
float bHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
`;

export function createBuildingMaterial(engine, textures) {
  const plasterMap = textures.plaster.map.clone(); plasterMap.repeat.set(0.45, 0.45); plasterMap.needsUpdate = true;
  const plasterNor = textures.plaster.normalMap.clone(); plasterNor.repeat.set(0.45, 0.45); plasterNor.needsUpdate = true;
  const concreteMap = textures.concrete.map.clone();
  const mat = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: plasterMap, normalMap: plasterNor, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.9, metalness: 0 }));
  patchMaterial(mat, 'facade', (shader) => {
    shader.uniforms.tConcrete = { value: concreteMap };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 bdata; attribute vec3 bcolor;\nvarying vec2 vBUv; varying vec4 vBData; varying vec3 vBColor; varying vec3 vBNormalW;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvBUv = uv; vBData = bdata; vBColor = bcolor; vBNormalW = normalize(mat3(modelMatrix) * normal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FACADE_GLSL + NOISE_GLSL + '\nfloat fWall = 1.0; float fRough = 0.9; float fMetal = 0.0; vec3 fEmit = vec3(0.0);')
      .replace('#include <map_fragment>', /* glsl */`
{
  float style = vBData.x; float seed = vBData.y; float fh = max(vBData.z, 2.5); float modW = max(vBData.w, 1.0);
  vec2 m = vBUv;
  float fi = floor(m.y / fh); float fy = fract(m.y / fh);
  float ci = floor(m.x / modW); float fx = fract(m.x / modW);
  float night = worldGlobals.z;
  vec3 plaster = texture2D(map, vMapUv).rgb;
  vec3 conc = texture2D(tConcrete, m * 0.33).rgb;
  float rnd = bHash(vec3(ci, fi, seed * 97.0 + floor(vBNormalW.x * 2.0 + vBNormalW.z * 3.0) * 13.0));
  float lit = step(rnd, 0.18 + 0.45 * bHash(vec3(fi * 0.21, seed * 33.0, 1.7)));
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
  } else if (style < 1.5) { // plaster with punched windows
    base = plaster * vBColor * 1.15;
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
  } else if (style < 3.5) { // roof
    float tiles = fbm(m * 0.7 + seed * 10.0);
    base = mix(conc * 0.55, conc * 0.75, tiles) * vBColor;
    fRough = 0.95; fWall = 0.4;
  } else if (style < 4.5) { // storefront podium: glass ground floor + concrete above
    float ground = 1.0 - step(1.0, fi);
    base = conc * vBColor;
    float inWin = ground * step(0.06, fx) * step(fx, 0.94) * step(0.05, fy) * step(fy, 0.82);
    float upper = (1.0 - ground) * step(0.3, fy) * step(fy, 0.8) * step(0.1, fx) * step(fx, 0.9);
    float w = max(inWin, upper);
    base = mix(base, vec3(0.05, 0.07, 0.09), w);
    win = w; fRough = mix(0.8, 0.04, w); fMetal = mix(0.0, 0.85, w); fWall = 1.0 - w;
    vec3 shop = mix(vec3(1.0, 0.85, 0.65), vec3(0.75, 0.9, 1.0), step(0.5, bHash(vec3(ci, 0.0, seed)))) * 1.1;
    float shopOn = step(0.3, bHash(vec3(ci * 3.1, 7.0, seed)));
    float shopGrad = mix(0.45, 1.0, smoothstep(0.1, 0.7, fy));
    fEmit = (shop * inWin * mix(0.0, 0.42 * shopOn * shopGrad, night) + warm * upper * lit * night * 0.8);
  } else if (style < 5.5) { // plain wall
    base = plaster * vBColor * 1.1; fRough = 0.9; fWall = 1.0;
  } else { // industrial corrugated
    float ribs = 0.5 + 0.5 * sin(m.x * 12.0);
    base = conc * vBColor * (0.85 + 0.15 * ribs);
    fRough = 0.6; fMetal = 0.3; fWall = 0.3;
  }
  // grime towards the ground and slight per-building variation
  float grime = smoothstep(3.0, 0.0, m.y) * 0.22 + (fbm(m * vec2(0.15, 0.05) + seed * 7.0) - 0.5) * 0.12 * fWall;
  base *= 1.0 - grime;
  if (vBNormalW.y > 0.5 && style > 2.5 && style < 3.5) base *= 1.0; // roofs unchanged
  diffuseColor.rgb = base;
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = fMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(nonPerturbedNormal, normal, fWall));')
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
    footprints.push({ x0: cx - w / 2, z0: cz - d / 2, x1: cx + w / 2, z1: cz + d / 2, h: H + baseY });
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
    rooftopSpots.push({ x: (x0 + x1) / 2, y: CURB_H + H, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });
    footprints.push({ x0, z0, x1, z1, h: H });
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
        footprints.push({ x0: lx0 + 2, z0: lz0 + 2, x1: lx1 - 2, z1: lz1 - 2, h: podH });
        const n = 1 + Math.floor(r() * 2.6);
        const spots = n === 1 ? [[0, 0]] : n === 2 ? [[-0.24, -0.2], [0.24, 0.22]] : [[-0.25, -0.25], [0.25, -0.22], [0, 0.27]];
        for (const [ox, oz] of spots) {
          const w = snap(20 + r() * (n === 1 ? 22 : 12), 1.6), d = snap(20 + r() * (n === 1 ? 22 : 12), 1.6);
          const H = 50 + b.downtownness * (110 + r() * 150) + r() * 40;
          tower(ci, b.cx + ox * L, b.cz + oz * L, w, d, H, CURB_H + podH, b);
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
          const s = r(); const tint = r.pick(PASTELS);
          add(ci, x0, CURB_H, z0, x0 + snap(w, 3.2), CURB_H + H, z0 + snap(d, 3.2), S_PLASTER, tint, 3.3, 3.2, s);
          roofDetails(ci, x0, z0, x0 + snap(w, 3.2), z0 + snap(d, 3.2), CURB_H + H, s);
          footprints.push({ x0, z0, x1: x0 + w, z1: z0 + d, h: H });
          b.buildings.push({ x0, z0, x1: x0 + w, z1: z0 + d });
        }
        break;
      }
      case DISTRICT.INDUSTRIAL: {
        const k = r() < 0.5 ? 1 : 2;
        for (let i = 0; i < k; i++) {
          const x0 = lx0 + 3 + i * (L / k), x1 = x0 + L / k - 8, z0 = lz0 + 4, z1 = lz1 - 18;
          const H = 9 + r() * 6;
          add(ci, x0, CURB_H, z0, x1, CURB_H + H, z1, S_INDUSTRIAL, r.pick([[0.75, 0.78, 0.8], [0.85, 0.75, 0.6], [0.6, 0.7, 0.8]]), 4, 1, r());
          footprints.push({ x0, z0, x1, z1, h: H });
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

  const meshes = chunks.map((b, i) => {
    if (b.empty) return null;
    const g = b.build();
    g.setAttribute('bcolor', new THREE.Float32BufferAttribute(colors[i], 3));
    return g;
  }).filter(Boolean);
  return { geometries: meshes, neon: neon.empty ? null : neon.build(), colliders, footprints, awnings, rooftopSpots };
}
