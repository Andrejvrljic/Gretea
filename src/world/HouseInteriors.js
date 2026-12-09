import * as THREE from 'three';
import { GeoBuilder } from '../core/GeoBuilder.js';
import { S_GLASS, S_PLASTER, S_CONCRETE, S_STORE, S_HOUSE } from './Buildings.js';
import { CITY_MIN, SPACING } from './CityLayout.js';
import { rng } from '../core/utils.js';

/*
 * Walk-in interiors for every building you can buy (gameplay/Houses.js).
 * The flat is built in place, inside the real building: its outer walls stand right behind the facade, and their
 * window openings sit exactly where the facade shader paints the windows. The facade is drawn front faces only, so
 * through those openings you see the real street, the sea or the skyline, and the sun shines in through them.
 * The layout comes from the building itself:
 *  - family houses: the whole house; two-storey houses get a staircase and bedrooms upstairs; the painted front door
 *    is the real door, the other painted doors are closed doors inside
 *  - Midtown flats: a corner flat on an upper floor, windows in the style of the facade (punched, ribbon or glass)
 *  - Ocean Drive: art-deco flat in the facade's pastel colour, on the top floor facing the sea
 *  - towers: penthouse on the top floor of the highest tier, glass all round, lift in the corner
 *  - port: loft in the warehouse, brick walls, skylights
 * Wall paint follows the facade tint (a brick house gets a brick wall inside), and the furniture, floors, lamps and
 * decoration are picked per building from a themed set, so every house looks different but always the same.
 * All surfaces are Poly Haven photo-scanned PBR sets, all furniture Poly Haven scans (CC0).
 */

// ------------------------------------------------------------------------------------------------ facade emulation
const f32 = Math.fround;
const fract = (x) => f32(x - Math.floor(x));
/** Same hash as the facade shader (bHash), in float32 steps. */
function bHash(x, y, z) {
  let px = fract(f32(f32(x * f32(0.3183099)) + f32(0.1))), py = fract(f32(f32(y * f32(0.3183099)) + f32(0.1))), pz = fract(f32(f32(z * f32(0.3183099)) + f32(0.1)));
  px = f32(px * 17); py = f32(py * 17); pz = f32(pz * 17);
  return fract(f32(f32(f32(px * py) * pz) * f32(f32(px + py) + pz)));
}
/** Window openings of each facade style, as fractions of one facade cell (module width x floor height). */
const WIN = {
  [S_HOUSE]: { fx: [0.33, 0.67], fy: [0.32, 0.8] },
  [S_PLASTER]: { fx: [0.24, 0.76], fy: [0.3, 0.84] },
  [S_CONCRETE]: { fx: [0.03, 0.97], fy: [0.32, 0.86] },
  [S_GLASS]: { fx: [0.035, 0.965], fy: [0.2, 0.97] },
  [S_STORE]: { fx: [0.1, 0.9], fy: [0.3, 0.8] },
};
const SIDES = ['n', 's', 'e', 'w'];
/** Inward normal (x, z) of the wall on each side of a rectangle; n = +z side, e = +x side. */
const IN = { n: [0, -1], s: [0, 1], e: [-1, 0], w: [1, 0] };
const alongX = (side) => side === 'n' || side === 's';

// ------------------------------------------------------------------------------------------------ themes
/** Furniture and finishes per building type (names = Poly Haven assets). */
const THEMES = {
  house: {
    floors: ['herringbone_parquet', 'laminate_floor_02', 'wood_floor', 'diagonal_parquet', 'dark_wooden_planks'],
    kitchenFloors: ['floor_tiles_06', 'patterned_terracotta_tiling'],
    walls: ['plastered_wall_04', 'white_plaster_02', 'beige_wall_001'],
    counters: ['granite_tile', 'marble_01'],
    rugs: ['fabric_pattern_07', 'poly_wool_herringbone', 'fabric_pattern_05', 'dirty_carpet'],
    sofas: ['Sofa_01', 'sofa_02', 'painted_wooden_sofa', 'vintage_day_bed'],
    armchairs: ['ArmChair_01', 'GreenChair_01', 'Rockingchair_01'],
    coffee: ['CoffeeTable_01', 'coffee_table_round_01', 'WoodenTable_01'],
    tvStands: ['gallinera_table', 'painted_wooden_cabinet', 'ClassicConsole_01'],
    tvs: ['Television_01', 'television_02'],
    dining: ['dining_table', 'round_wooden_table_02'],
    chairs: ['painted_wooden_chair_01', 'dining_chair_02', 'gallinera_chair'],
    beds: ['GothicBed_01', 'old_bed_frame'],
    nights: ['ClassicNightstand_01', 'painted_wooden_nightstand'],
    storage: ['wooden_bookshelf_worn', 'chinese_cabinet', 'GothicCommode_01', 'vintage_wooden_drawer_01'],
    lamps: ['Chandelier_02', 'ceiling_fan', 'Chandelier_01'],
    plants: ['potted_plant_01', 'potted_plant_02'],
    art: ['fancy_picture_frame_01', 'ornate_mirror_01', 'wall_clock'],
    extras: ['vintage_grandfather_clock_01', 'scandinavian_masonry_heater', 'Ottoman_01'],
    small: ['ceramic_vase_01', 'potted_plant_04', 'chess_set', 'throw_pillows_01'],
  },
  midrise: {
    floors: ['laminate_floor_02', 'diagonal_parquet', 'herringbone_parquet', 'grey_cartago_01'],
    kitchenFloors: ['floor_tiles_06', 'grey_cartago_01'],
    walls: ['white_plaster_02', 'plastered_wall_04'],
    counters: ['marble_01', 'grey_cartago_01', 'granite_tile'],
    rugs: ['poly_wool_herringbone', 'fabric_pattern_07'],
    sofas: ['sofa_03', 'sofa_02', 'Sofa_01'],
    armchairs: ['modern_arm_chair_01', 'mid_century_lounge_chair', 'Ottoman_01'],
    coffee: ['modern_coffee_table_02', 'modern_coffee_table_01', 'coffee_table_round_01'],
    tvStands: ['modern_wooden_cabinet', 'gallinera_table'],
    tvs: ['Television_01'],
    dining: ['dining_table', 'round_wooden_table_02'],
    chairs: ['dining_chair_02', 'painted_wooden_chair_01'],
    beds: ['GothicBed_01', 'old_bed_frame'],
    nights: ['painted_wooden_nightstand', 'ClassicNightstand_01'],
    storage: ['wooden_bookshelf_worn', 'vintage_wooden_drawer_01', 'modern_wooden_cabinet'],
    lamps: ['modern_ceiling_lamp_01', 'Chandelier_02'],
    plants: ['potted_plant_02', 'potted_plant_01'],
    art: ['fancy_picture_frame_01', 'wall_clock', 'ornate_mirror_01'],
    extras: ['desk_lamp_arm_01', 'boombox', 'Ottoman_01'],
    small: ['ceramic_vase_03', 'potted_plant_04', 'throw_pillows_01'],
  },
  beach: {
    floors: ['marble_01', 'patterned_terracotta_tiling', 'floor_tiles_06', 'herringbone_parquet'],
    kitchenFloors: ['patterned_terracotta_tiling', 'floor_tiles_06'],
    walls: ['plastered_wall_04', 'white_plaster_02'],
    counters: ['marble_01', 'granite_tile'],
    rugs: ['fabric_pattern_07', 'poly_wool_herringbone'],
    sofas: ['vintage_day_bed', 'painted_wooden_sofa', 'Sofa_01'],
    armchairs: ['mid_century_lounge_chair', 'Rockingchair_01', 'GreenChair_01'],
    coffee: ['coffee_table_round_01', 'modern_coffee_table_01'],
    tvStands: ['painted_wooden_cabinet', 'gallinera_table'],
    tvs: ['Television_01', 'television_02'],
    dining: ['round_wooden_table_02', 'dining_table'],
    chairs: ['painted_wooden_chair_01', 'gallinera_chair'],
    beds: ['GothicBed_01', 'old_bed_frame'],
    nights: ['painted_wooden_nightstand'],
    storage: ['painted_wooden_cabinet', 'chinese_cabinet', 'vintage_wooden_drawer_01'],
    lamps: ['ceiling_fan'],
    plants: ['potted_plant_02', 'potted_plant_01'],
    art: ['fancy_picture_frame_01', 'ornate_mirror_01'],
    extras: ['bronze_shark_statue', 'ceramic_vase_01', 'Ottoman_01'],
    small: ['bronze_shark_statue', 'ceramic_vase_03', 'ceramic_vase_01', 'potted_plant_04'],
  },
  tower: {
    floors: ['marble_01', 'grey_cartago_01', 'dark_wooden_planks', 'herringbone_parquet'],
    kitchenFloors: ['marble_01', 'grey_cartago_01'],
    walls: ['white_plaster_02', 'plastered_wall_04'],
    counters: ['marble_01', 'grey_cartago_01'],
    rugs: ['poly_wool_herringbone', 'fabric_pattern_07'],
    sofas: ['sofa_03', 'sofa_02'],
    armchairs: ['mid_century_lounge_chair', 'modern_arm_chair_01', 'ArmChair_01'],
    coffee: ['modern_coffee_table_02', 'coffee_table_round_01'],
    tvStands: ['modern_wooden_cabinet'],
    tvs: ['Television_01'],
    dining: ['dining_table'],
    chairs: ['dining_chair_02', 'gallinera_chair'],
    beds: ['GothicBed_01'],
    nights: ['ClassicNightstand_01'],
    storage: ['GothicCommode_01', 'ClassicConsole_01', 'chinese_cabinet', 'wooden_bookshelf_worn'],
    lamps: ['Chandelier_01', 'Chandelier_02', 'modern_ceiling_lamp_01'],
    plants: ['potted_plant_01', 'potted_plant_02'],
    art: ['fancy_picture_frame_01', 'ornate_mirror_01'],
    extras: ['marble_bust_01', 'chess_set', 'bronze_shark_statue'],
    small: ['marble_bust_01', 'chess_set', 'ceramic_vase_03', 'bronze_shark_statue'],
  },
  industrial: {
    floors: ['concrete_floor_worn_001', 'dark_wooden_planks'],
    kitchenFloors: ['concrete_floor_worn_001'],
    walls: ['painted_brick', 'red_brick_03'],
    counters: ['grey_cartago_01', 'granite_tile'],
    rugs: ['dirty_carpet', 'fabric_pattern_05', 'poly_wool_herringbone'],
    sofas: ['sofa_02', 'Sofa_01', 'vintage_day_bed'],
    armchairs: ['mid_century_lounge_chair', 'modern_arm_chair_01'],
    coffee: ['industrial_coffee_table', 'WoodenTable_01'],
    tvStands: ['modern_wooden_cabinet', 'gallinera_table'],
    tvs: ['Television_01', 'television_02'],
    dining: ['WoodenTable_01', 'metal_office_desk'],
    chairs: ['metal_stool_01', 'bar_chair_round_01'],
    beds: ['old_bed_frame', 'GothicBed_01'],
    nights: ['metal_stool_02', 'painted_wooden_nightstand'],
    storage: ['steel_frame_shelves_03', 'drawer_cabinet', 'steel_frame_shelves_01'],
    lamps: ['hanging_industrial_lamp', 'caged_hanging_light'],
    plants: ['potted_plant_02', 'potted_plant_01'],
    art: ['dartboard', 'industrial_wall_lamp', 'wall_clock'],
    extras: ['boombox', 'metal_office_desk', 'desk_lamp_arm_01'],
    small: ['boombox', 'potted_plant_04', 'chess_set'],
  },
};
/** Size fixes for scans that do not come in real-world size, and models whose front is not +z. */
const FIX = {
  steel_frame_shelves_01: { h: 2.0 }, vintage_microwave: { w: 0.5 },
  television_02: { back: true }, Chandelier_01: { h: 0.75 }, desk_lamp_arm_01: { s: 0.8 },
};
/** Furniture you can sit or lie on (E): sofa / armchair / chair / stool / bed. */
const SEAT = {
  Sofa_01: 'sofa', sofa_02: 'sofa', sofa_03: 'sofa', painted_wooden_sofa: 'sofa', vintage_day_bed: 'sofa',
  ArmChair_01: 'arm', GreenChair_01: 'arm', Rockingchair_01: 'arm', modern_arm_chair_01: 'arm', mid_century_lounge_chair: 'arm',
  painted_wooden_chair_01: 'chair', dining_chair_02: 'chair', gallinera_chair: 'chair', bar_chair_round_01: 'chair',
  metal_stool_01: 'stool', metal_stool_02: 'stool', Ottoman_01: 'stool',
  GothicBed_01: 'bed', old_bed_frame: 'bed',
};
/** Texture tile size in metres, and which sets only exist in 1K. */
const TILE = { floor: 2, kfloor: 1.6, wall: 2.6, ceil: 3.2, counter: 1.5, kitchen: 1.1, rug: 1.6, brick: 2.2, tread: 1.4 };
const ONLY_1K = new Set(['wood_floor', 'dirty_carpet', 'fabric_pattern_05']);
const NO_ARM = new Set(['beige_wall_001']);

// ------------------------------------------------------------------------------------------------ planning
/** Distance from a facade line to the next road in front of it (city grid), used to find the street side. */
function roadGap(side, B) {
  const m = (v) => ((v - CITY_MIN) % SPACING + SPACING) % SPACING;
  if (side === 'n') return SPACING - m(B.z1);
  if (side === 's') return m(B.z0);
  if (side === 'e') return SPACING - m(B.x1);
  return m(B.x0);
}
const snapTo = (v, m) => Math.max(m, Math.floor(v / m + 1e-6) * m);

/**
 * Deterministic description of a building's flat (same on every client, same every visit): where it is inside the
 * building, its storeys, which walls are facade (with windows), where the doors are.
 */
export function planHouse(lot) {
  const r = rng(((lot.id + 1) * 2654435761) >>> 0);
  const seed = Math.floor((lot.seed ?? 0.37) * 4096 + 0.5) / 4096;
  const kind = lot.kind, style = lot.style, mod = lot.mod || 3.2, fh = lot.fh || 3.45;
  const P = { lot, kind, style, mod, fh, seed, r, theme: THEMES[kind] || THEMES.midrise };
  let B = lot.box || lot;
  const bw = B.x1 - B.x0, bd = B.z1 - B.z0;
  const corner = (W, D, cx, cz) => ({ x0: cx ? B.x1 - W : B.x0, x1: cx ? B.x1 : B.x0 + W, z0: cz ? B.z1 - D : B.z0, z1: cz ? B.z1 : B.z0 + D });
  let U, levels;
  if (kind === 'house') {
    U = { ...B };
    const base = lot.base, top = lot.top;
    levels = lot.floors === 2 ? [{ fy: base + 0.03, cy: fh - 0.2 }, { fy: fh, cy: top - 0.1 }] : [{ fy: base + 0.03, cy: top - 0.1 }];
  } else if (kind === 'industrial') {
    const W = Math.min(bw, 18 + r() * 6), D = Math.min(bd, 13 + r() * 4);
    // corner on the street side
    const ns = roadGap('n', B) < roadGap('s', B), ew = roadGap('e', B) < roadGap('w', B);
    U = corner(W, D, ew, ns);
    levels = [{ fy: lot.base + 0.03, cy: Math.min(lot.top - 0.4, lot.base + 7.2) }];
    P.skylights = true;
  } else {
    let n;
    if (kind === 'tower') {
      B = lot.pent;
      n = Math.floor((lot.top - 0.3) / fh) - 1;
    } else {
      const start = lot.podium ? lot.base + 4.2 : lot.base + fh * 0.5;
      const nMin = Math.ceil((start + 0.01) / fh), nMax = Math.max(nMin, Math.floor((lot.top - 0.15) / fh) - 1);
      n = kind === 'beach' ? nMax : Math.max(nMin, nMax - (r() < 0.5 ? 1 : 0));
    }
    const pw = B.x1 - B.x0, pd = B.z1 - B.z0;
    const cx = kind === 'beach' ? true : r() < 0.5, cz = r() < 0.5;
    if (kind === 'tower' && pw <= 27 && pd <= 27) U = { ...B }; // the whole top floor
    else {
      const wMax = kind === 'tower' ? 20 : 15, dMax = kind === 'tower' ? 16 : 12;
      let W = snapTo(Math.min(pw, (kind === 'tower' ? 16 : 11) + r() * 5), mod), D = snapTo(Math.min(pd, (kind === 'tower' ? 13 : 9) + r() * 4), mod);
      W = Math.min(W, wMax + mod); D = Math.min(D, dMax + mod);
      if (pw - W < mod * 1.5) W = pw; if (pd - D < mod * 1.5) D = pd;
      U = corner(W, D, cx, cz);
    }
    levels = [{ fy: n * fh + 0.02, cy: Math.min((n + 1) * fh - 0.15, lot.top - 0.3) }];
    P.floorNo = n;
  }
  P.B = B; P.U = U; P.levels = levels;
  P.facade = {};
  for (const s of SIDES) P.facade[s] = Math.abs((s === 'n' ? U.z1 - B.z1 : s === 's' ? U.z0 - B.z0 : s === 'e' ? U.x1 - B.x1 : U.x0 - B.x0)) < 0.01;
  // brick facade outside -> brick wall inside (the shader's pick; never on Ocean Drive)
  const pick = (B.x0 + B.x1) / 2 > 420 ? 0.5 + 0.5 * bHash(seed * 31, 5, 9) : bHash(seed * 31, 5, 9);
  P.brick = (style === S_HOUSE && pick < 0.3) || (style === S_PLASTER && pick < 0.34);
  // street side (the facade facing the nearest road)
  const facades = SIDES.filter((s) => P.facade[s]);
  P.street = (facades.length ? facades : SIDES).slice().sort((a, b) => roadGap(a, B) - roadGap(b, B))[0];
  // exit door
  if (kind === 'house') {
    // the painted front door on the street side (the shader puts a door into ground-floor columns with hash >= 0.5)
    const side = P.street, len = alongX(side) ? B.x1 - B.x0 : B.z1 - B.z0, cols = Math.floor(len / mod + 1e-3);
    const doors = []; for (let ci = 0; ci < cols; ci++) if (bHash(ci, seed, 3) >= 0.5) doors.push(ci);
    const mid = (cols - 1) / 2;
    const ci = doors.length ? doors.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] : Math.round(mid);
    P.door = { side, a: u2a(P, side, (ci + 0.5) * mod), w: 0.9, y1: 0.78 * fh - lot.base, kind: 'front', ci };
  } else if (kind === 'industrial') {
    const side = P.street, a0 = alongX(side) ? U.x0 : U.z0, a1 = alongX(side) ? U.x1 : U.z1;
    P.door = { side, a: a0 + (a1 - a0) * (0.3 + r() * 0.4), w: 1.6, y1: 2.6, kind: 'front' };
  } else if (U.x0 === B.x0 && U.x1 === B.x1 && U.z0 === B.z0 && U.z1 === B.z1) {
    P.core = true; // whole floor: lift in a corner
  } else {
    const inner = SIDES.filter((s) => !P.facade[s]);
    const side = inner[Math.floor(r() * inner.length)] || 'n', a0 = alongX(side) ? U.x0 : U.z0, a1 = alongX(side) ? U.x1 : U.z1;
    P.door = { side, a: a0 + (a1 - a0) * (0.25 + r() * 0.5), w: 0.95, y1: 2.15, kind: 'flat' };
  }
  return P;
}
/** Facade u coordinate (metres along the face, as the shader's uv) -> world coordinate along the wall. */
function u2a(P, side, u) {
  const B = P.B;
  return side === 'n' ? B.x0 + u : side === 's' ? B.x1 - u : side === 'e' ? B.z1 - u : B.z0 + u;
}

/** Window (and painted door) openings of a facade side between heights yLo..yHi (world y). */
function facadeOps(P, side, yLo, yHi) {
  const spec = WIN[P.style]; if (!spec || !P.facade[side]) return [];
  const B = P.B, len = alongX(side) ? B.x1 - B.x0 : B.z1 - B.z0, mod = P.mod, fh = P.fh, out = [];
  for (let ci = 0; (ci + spec.fx[1]) * mod <= len + 1e-3; ci++) {
    const a = u2a(P, side, (ci + (spec.fx[0] + spec.fx[1]) / 2) * mod), w = (spec.fx[1] - spec.fx[0]) * mod;
    for (let fi = Math.max(0, Math.floor(yLo / fh)); fi * fh < yHi; fi++) {
      if (P.style === S_HOUSE && fi === 0 && bHash(ci, P.seed, 3) >= 0.5) {
        // painted door: the real front door, or a closed door
        const front = P.door && P.door.side === side && P.door.ci === ci;
        out.push({ a: u2a(P, side, (ci + 0.5) * mod), w: 0.28 * mod, y0: P.levels[0].fy, y1: Math.min(0.78 * fh, yHi - 0.1), kind: front ? 'exit' : 'door', french: !front });
        continue;
      }
      if (P.style === S_STORE && fi === 0) continue;
      const y0 = Math.max(fi * fh + spec.fy[0] * fh, yLo + 0.3), y1 = Math.min(fi * fh + spec.fy[1] * fh, yHi - 0.06);
      if (y1 - y0 > 0.45) out.push({ a, w, y0, y1, kind: 'window', glass: P.style === S_GLASS });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ builder
export class HouseInteriors {
  constructor(game) {
    this.game = game;
    // count running compileAsync calls (see dispose)
    const rr = game.engine?.renderer;
    if (rr?.compileAsync && !rr.__countCompiles) {
      const orig = rr.compileAsync.bind(rr); rr.__countCompiles = true; rr.__compiling = 0;
      rr.compileAsync = (...a) => { rr.__compiling++; const p = orig(...a); p.then(() => rr.__compiling--, () => rr.__compiling--); return p; };
    }
    this.refs = new Map(); // texture set / model -> number of interiors (built or being built) using it
    this._box = new Map(); // model name -> bounding box of the scan
  }

  get lite() { return !!this.game.assets.maxTexSize; }

  /** Tablets/phones: 1K surface sets like the city outside (2K interiors took ~700 MB of video memory on an iPad). */
  get small() { return this.lite || this.game.assets.texDir === 'tex1k'; }
  _texDir(name) { return ONLY_1K.has(name) || this.small ? 'tex1k' : 'tex'; }
  _tex(name) {
    return this.game.assets.pbr(name, { dir: this._texDir(name), arm: !NO_ARM.has(name) && !this.lite, transient: true });
  }

  /** Builds the interior of a lot. Returns the interior record (group, colliders, doors, lights). */
  async build(lot) {
    const g = this.game, e = g.engine, P = planHouse(lot), r = P.r, T = P.theme;
    const pick = (list) => list[Math.floor(r() * list.length)];
    // ---- choices (all from the lot's own random stream: the same house always looks the same)
    const ch = {
      floor: pick(T.floors), floorB: pick(T.floors), kfloor: pick(T.kitchenFloors), wall: pick(T.walls), counter: pick(T.counters),
      rug: pick(T.rugs), rugB: pick(T.rugs), sofa: pick(T.sofas), arm: pick(T.armchairs), coffee: pick(T.coffee), tvStand: pick(T.tvStands), tv: pick(T.tvs),
      dining: pick(T.dining), chair: pick(T.chairs), bed: pick(T.beds), night: pick(T.nights), storage: pick(T.storage), storage2: pick(T.storage),
      lamp: pick(T.lamps), plant: pick(T.plants), plant2: pick(T.plants), art: pick(T.art), art2: pick(T.art), extra: pick(T.extras), small: pick(T.small), small2: pick(T.small),
    };
    // ---- colours from the facade
    const tint = new THREE.Color(...(lot.tint || [1, 1, 1]));
    const paint = new THREE.Color(1, 1, 1).lerp(tint, P.kind === 'beach' ? 0.75 : P.kind === 'house' || P.kind === 'midrise' ? 0.55 : 0.2);
    const accentCol = P.kind === 'beach' ? tint.clone().multiplyScalar(0.92) : tint.clone().lerp(new THREE.Color(0.55, 0.5, 0.46), P.style === S_GLASS ? 0.6 : 0.25);
    const accentSet = P.brick ? 'red_brick_03' : P.kind === 'tower' ? 'marble_01' : P.kind === 'industrial' ? 'red_brick_03' : ch.wall;
    // ---- textures
    const sets = [...new Set([ch.floor, ch.floorB, ch.kfloor, ch.wall, ch.counter, ch.rug, ch.rugB, accentSet, P.kind === 'industrial' ? 'concrete_wall_008' : 'plastered_wall_04', 'kitchen_wood', 'dark_wooden_planks'])];
    for (const n of sets) this._use('s:' + n);
    const texArr = await Promise.all(sets.map((n) => this._tex(n).catch(() => null)));
    const TX = Object.fromEntries(sets.map((n, i) => [n, texArr[i]]));
    // ---- models
    const names = new Set([ch.sofa, ch.arm, ch.coffee, ch.tvStand, ch.tv, ch.dining, ch.chair, ch.bed, ch.night, ch.storage, ch.storage2, ch.lamp, ch.plant, ch.plant2, ch.art, ch.art2, ch.extra, ch.small, ch.small2,
      'electric_stove', 'vintage_microwave', 'vintage_electric_kettle', 'desk_lamp_arm_01', 'metal_office_desk', 'modern_arm_chair_01', 'wall_clock', 'wooden_bookshelf_worn', 'ornate_mirror_01', 'old_bed_frame']);
    if (P.kind === 'industrial') for (const n of ['metal_stool_02', 'steel_frame_shelves_03', 'steel_frame_shelves_01', 'dartboard', 'industrial_wall_lamp', 'wooden_crate_01', 'Barrel_01']) names.add(n);
    const nameArr = [...names];
    for (const n of nameArr) this._use('m:' + n);
    const gl = await Promise.all(nameArr.map((n) => g.assets.model(`props/${n}.glb`, { transient: true }).catch(() => null)));
    const MODELS = Object.fromEntries(nameArr.map((n, i) => [n, gl[i]]));

    // ---- materials
    const mats = [], room = [];
    const warm = new THREE.Color(1, 0.92, 0.78);
    const mat = (set, opts = {}, glow = true) => {
      const t = set ? TX[set] : null;
      const m = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, ...(t ? Object.fromEntries(Object.entries(t).filter(([, v]) => v)) : {}), ...opts });
      if (t?.metalnessMap && opts.metalness == null) m.metalness = 1; // ARM blue channel = metalness
      e.prepMaterial(m); mats.push(m);
      if (glow && m.map) { m.emissive = m.color.clone().multiply(warm); m.emissiveMap = m.map; m.emissiveIntensity = 0; room.push(m); }
      return m;
    };
    const lin = (c, k = 1) => new THREE.Color(c).multiplyScalar(k);
    const M = {
      wall: mat(ch.wall, { color: ch.wall === 'painted_brick' ? paint.clone().multiply(new THREE.Color(2.6, 1.45, 1.22)) : paint.clone().multiplyScalar(P.kind === 'industrial' ? 1.5 : ch.wall === 'white_plaster_02' ? 1.6 : 2.5) }), // painted_brick is teal: neutralised to whitewashed brick
      accent: mat(accentSet, { color: accentSet === 'red_brick_03' ? lin(0xffffff, 1.15) : accentSet === 'marble_01' ? lin(0xffffff, 1.25) : accentCol.clone().multiplyScalar(2.0) }),
      ceil: mat(P.kind === 'industrial' ? 'concrete_wall_008' : 'plastered_wall_04', { color: P.kind === 'industrial' ? lin(0xffffff, 1.5) : new THREE.Color(2.7, 2.65, 2.55) }),
      floor: mat(ch.floor, { color: lin(0xffffff, 1.1) }),
      floorB: mat(ch.floorB, { color: lin(0xffffff, 1.1) }),
      kfloor: mat(ch.kfloor, { color: lin(0xffffff, 1.15) }),
      counter: mat(ch.counter, { color: lin(0xffffff, 1.2), roughness: 0.35 }),
      kitchen: mat('kitchen_wood', { color: P.kind === 'tower' ? lin(0x8a8a8a) : P.kind === 'beach' ? new THREE.Color(1.6, 1.6, 1.5) : lin(0xffffff, 1.05) }),
      rug: mat(ch.rug, { color: new THREE.Color().setHSL(r(), 0.35, 0.55).multiplyScalar(1.6), roughness: 1 }),
      rugB: mat(ch.rugB, { color: new THREE.Color().setHSL(r(), 0.3, 0.6).multiplyScalar(1.5), roughness: 1 }),
      tread: mat('dark_wooden_planks', { color: lin(0xffffff, 1.2) }),
      frame: mat(null, { color: P.style === S_GLASS || P.kind === 'industrial' ? 0x2a2c2e : 0xf1efe9, roughness: 0.5, metalness: P.style === S_GLASS ? 0.6 : 0 }, false),
      door: mat('dark_wooden_planks', { color: P.kind === 'beach' ? lin(0xffffff, 1.6) : lin(0xffffff, 1.0) }),
      steel: mat(null, { color: 0x9a9ea2, roughness: 0.35, metalness: 0.9 }, false),
      dark: mat(null, { color: 0x1c1c1e, roughness: 0.6 }, false),
      glass: mat(null, { color: 0xb9cbd2, roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.12, depthWrite: false }, false),
    };
    const tileOf = { wall: ch.wall.includes('brick') ? TILE.brick : TILE.wall, accent: accentSet.includes('brick') ? TILE.brick : TILE.wall, ceil: TILE.ceil, floor: TILE.floor, floorB: TILE.floor, kfloor: TILE.kfloor, counter: TILE.counter, kitchen: TILE.kitchen, rug: TILE.rug, rugB: TILE.rug, tread: TILE.tread, frame: 1, door: 1.2, steel: 1, dark: 1, glass: 1 };

    // ---- geometry accumulation (one draw call per material)
    const GB = {};
    const gb = (k) => GB[k] || (GB[k] = new GeoBuilder());
    const colliders = [];
    const ph = g.physics;
    const collide = (x0, y0, z0, x1, y1, z1, rot) => {
      if (!ph) return;
      const c = ph.addStaticBox((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2, rot ? { rotation: rot } : {});
      if (c) colliders.push(c);
    };
    /** Box with texture coordinates in world metres (wall pieces next to each other continue the same texture). */
    const box = (k, x0, y0, z0, x1, y1, z1, o = {}) => {
      if (x1 - x0 < 0.005 || y1 - y0 < 0.005 || z1 - z0 < 0.005) return;
      const b = gb(k), t = tileOf[k], U2 = (a, c) => [a / t, c / t];
      b.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [U2(x0, y0), U2(x1, y0), U2(x1, y1), U2(x0, y1)]);
      b.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [U2(-x1, y0), U2(-x0, y0), U2(-x0, y1), U2(-x1, y1)]);
      b.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [U2(-z1, y0), U2(-z0, y0), U2(-z0, y1), U2(-z1, y1)]);
      b.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [U2(z0, y0), U2(z1, y0), U2(z1, y1), U2(z0, y1)]);
      if (o.top !== false) b.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [U2(x0, -z1), U2(x1, -z1), U2(x1, -z0), U2(x0, -z0)]);
      if (o.bottom) b.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [U2(x0, z0), U2(x1, z0), U2(x1, z1), U2(x0, z1)]);
      if (o.col) collide(x0, y0, z0, x1, y1, z1);
    };
    /** Single wall face (no end faces, so joints between wall pieces never show a line): plane z = c (X) or x = c, facing n (+1/-1), spanning a0..a1 along the wall. */
    const face1 = (k, X, c, n, a0, a1, y0, y1) => {
      if (a1 - a0 < 0.005 || y1 - y0 < 0.005) return;
      const b = gb(k), t = tileOf[k], U2 = (a, cc) => [a / t, cc / t];
      if (X && n > 0) b.quad([a0, y0, c], [a1, y0, c], [a1, y1, c], [a0, y1, c], [0, 0, 1], [U2(a0, y0), U2(a1, y0), U2(a1, y1), U2(a0, y1)]);
      else if (X) b.quad([a1, y0, c], [a0, y0, c], [a0, y1, c], [a1, y1, c], [0, 0, -1], [U2(-a1, y0), U2(-a0, y0), U2(-a0, y1), U2(-a1, y1)]);
      else if (n > 0) b.quad([c, y0, a1], [c, y0, a0], [c, y1, a0], [c, y1, a1], [1, 0, 0], [U2(-a1, y0), U2(-a0, y0), U2(-a0, y1), U2(-a1, y1)]);
      else b.quad([c, y0, a0], [c, y0, a1], [c, y1, a1], [c, y1, a0], [-1, 0, 0], [U2(a0, y0), U2(a1, y0), U2(a1, y1), U2(a0, y1)]);
    };
    /** Horizontal face at height y facing up (up = true) or down. */
    const faceH = (k, y, x0, z0, x1, z1, up) => {
      if (x1 - x0 < 0.005 || z1 - z0 < 0.005) return;
      const b = gb(k), t = tileOf[k], U2 = (a, cc) => [a / t, cc / t];
      if (up) b.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], [U2(x0, -z1), U2(x1, -z1), U2(x1, -z0), U2(x0, -z0)]);
      else b.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, -1, 0], [U2(x0, z0), U2(x1, z0), U2(x1, z1), U2(x0, z1)]);
    };
    const rectUp = (k, x0, z0, x1, z1, y) => { if (x1 - x0 > 0.005 && z1 - z0 > 0.005) gb(k).rectUp(x0, z0, x1, z1, y, tileOf[k]); };
    const rectDown = (k, x0, z0, x1, z1, y) => {
      if (x1 - x0 < 0.005 || z1 - z0 < 0.005) return; const t = tileOf[k];
      gb(k).quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, -1, 0], [[x0 / t, z0 / t], [x1 / t, z0 / t], [x1 / t, z1 / t], [x0 / t, z1 / t]]);
    };
    /** Rectangle minus holes (axis aligned) -> pieces. */
    const minus = (R, holes) => {
      let pieces = [R];
      for (const h of holes) {
        const out = [];
        for (const p of pieces) {
          if (h.x0 >= p.x1 || h.x1 <= p.x0 || h.z0 >= p.z1 || h.z1 <= p.z0) { out.push(p); continue; }
          if (h.x0 > p.x0) out.push({ x0: p.x0, x1: h.x0, z0: p.z0, z1: p.z1 });
          if (h.x1 < p.x1) out.push({ x0: h.x1, x1: p.x1, z0: p.z0, z1: p.z1 });
          const mx0 = Math.max(p.x0, h.x0), mx1 = Math.min(p.x1, h.x1);
          if (h.z0 > p.z0) out.push({ x0: mx0, x1: mx1, z0: p.z0, z1: h.z0 });
          if (h.z1 < p.z1) out.push({ x0: mx0, x1: mx1, z0: h.z1, z1: p.z1 });
        }
        pieces = out;
      }
      return pieces;
    };

    const U = P.U, levels = P.levels, WT = 0.24; // wall thickness
    const yBot = levels[0].fy - 0.12, yTop = levels[levels.length - 1].cy + 0.16;
    const inner = { x0: U.x0 + WT, x1: U.x1 - WT, z0: U.z0 + WT, z1: U.z1 - WT };
    // line of each outer wall (centre) and its inner face
    const wallC = { n: U.z1 - WT / 2 - 0.02, s: U.z0 + WT / 2 + 0.02, e: U.x1 - WT / 2 - 0.02, w: U.x0 + WT / 2 + 0.02 };
    const face = { n: inner.z1, s: inner.z0, e: inner.x1, w: inner.x0 };

    // ---- doors, windows and lights collected per wall
    const ops = { n: [], s: [], e: [], w: [] };
    for (const s of SIDES) ops[s].push(...facadeOps(P, s, levels[0].fy, levels[levels.length - 1].cy));
    let exit = null;
    if (P.door && P.door.kind !== 'front') ops[P.door.side].push({ a: P.door.a, w: P.door.w, y0: levels[0].fy, y1: levels[0].fy + P.door.y1, kind: 'exit' });
    if (P.door && P.door.kind === 'front' && P.kind === 'industrial') ops[P.door.side].push({ a: P.door.a, w: P.door.w, y0: levels[0].fy, y1: levels[0].fy + P.door.y1, kind: 'exit', big: true });
    // the house's front door is part of the facade ops (kind 'exit'); without a painted door (rare) use the middle
    if (P.kind === 'house' && !ops[P.door.side].some((o) => o.kind === 'exit')) {
      const o = ops[P.door.side].filter((q) => q.y0 < levels[0].cy).sort((a, b) => Math.abs(a.a - P.door.a) - Math.abs(b.a - P.door.a))[0];
      if (o) { o.kind = 'exit'; o.y0 = levels[0].fy; o.y1 = levels[0].fy + 2.2; o.w = Math.max(o.w, 0.9); }
      else ops[P.door.side].push({ a: P.door.a, w: 0.9, y0: levels[0].fy, y1: levels[0].fy + 2.2, kind: 'exit' });
    }

    const exitOp = (() => { for (const s of SIDES) { const o = ops[s].find((q) => q.kind === 'exit'); if (o) return { side: s, o }; } return null; })();
    // ---- zones per level
    const zones = [];
    const iw = inner.x1 - inner.x0, idp = inner.z1 - inner.z0, longX = iw >= idp;
    const occAll = levels.map(() => []); // occupied rectangles per level
    const occ = (li, x0, z0, x1, z1) => occAll[li].push({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1) });
    const free = (li, R, m = 0.04) => !occAll[li].some((o) => R.x0 < o.x1 - m && R.x1 > o.x0 + m && R.z0 < o.z1 - m && R.z1 > o.z0 + m) && R.x0 >= inner.x0 - 0.01 && R.x1 <= inner.x1 + 0.01 && R.z0 >= inner.z0 - 0.01 && R.z1 <= inner.z1 + 0.01;
    const partitions = []; // {axis:'x'|'z', c, a0, a1, li, door:{a,w}}
    const split = (li, f, types, across = false) => {
      const L = levels[li];
      if (longX !== across) {
        const xs = inner.x0 + iw * f;
        zones.push({ li, type: types[0], x0: inner.x0, x1: xs - 0.06, z0: inner.z0, z1: inner.z1, ...L });
        zones.push({ li, type: types[1], x0: xs + 0.06, x1: inner.x1, z0: inner.z0, z1: inner.z1, ...L });
        partitions.push({ axis: 'z', c: xs, a0: inner.z0, a1: inner.z1, li });
      } else {
        const zs = inner.z0 + idp * f;
        zones.push({ li, type: types[0], x0: inner.x0, x1: inner.x1, z0: inner.z0, z1: zs - 0.06, ...L });
        zones.push({ li, type: types[1], x0: inner.x0, x1: inner.x1, z0: zs + 0.06, z1: inner.z1, ...L });
        partitions.push({ axis: 'x', c: zs, a0: inner.x0, a1: inner.x1, li });
      }
    };
    const fA = 0.56 + r() * 0.08, flip = r() < 0.5;
    const two = (li, a, b) => split(li, flip ? 1 - fA : fA, flip ? [b, a] : [a, b]);
    if (P.kind === 'house' && levels.length === 2) {
      zones.push({ li: 0, type: 'living', ...inner, ...levels[0] });
      // upstairs: two rooms side by side along the long walls (the partition never crosses the stairwell);
      // the stairs come up in the study
      const stairHigh = longX ? !(exitOp?.side === 'n') : !(exitOp?.side === 'e'); // stairs on the n / e wall
      const f = 0.42 + r() * 0.16;
      split(1, f, stairHigh ? ['bed', 'study'] : ['study', 'bed'], true);
    } else if (P.kind === 'industrial') {
      zones.push({ li: 0, type: 'loft', ...inner, ...levels[0] });
    } else if (Math.max(iw, idp) < 7.5) {
      zones.push({ li: 0, type: 'studio', ...inner, ...levels[0] });
    } else if (Math.max(iw, idp) >= 10.5 && Math.min(iw, idp) >= 7.2) {
      // big flat: living room with kitchen on one side, bedroom + study / guest room on the other
      const L = levels[0], fL = 0.52 + r() * 0.08;
      // the living room is on the side of the front door
      let lowA = r() < 0.5;
      if (exitOp) { const dp = alongX(exitOp.side) ? exitOp.o.a : face[exitOp.side]; const dz = alongX(exitOp.side) ? face[exitOp.side] : exitOp.o.a; const u = longX ? dp : dz, mid = longX ? (inner.x0 + inner.x1) / 2 : (inner.z0 + inner.z1) / 2; lowA = u < mid; }
      const second = P.kind === 'tower' || r() < 0.55 ? 'study' : 'guest';
      const fB = 0.55 + r() * 0.1, bedLow = r() < 0.5;
      if (longX) {
        const xs = lowA ? inner.x0 + iw * fL : inner.x1 - iw * fL, zm = inner.z0 + idp * (bedLow ? fB : 1 - fB);
        const A = lowA ? { x0: inner.x0, x1: xs - 0.06 } : { x0: xs + 0.06, x1: inner.x1 }, Bx = lowA ? { x0: xs + 0.06, x1: inner.x1 } : { x0: inner.x0, x1: xs - 0.06 };
        zones.push({ li: 0, type: 'living', ...A, z0: inner.z0, z1: inner.z1, ...L });
        zones.push({ li: 0, type: bedLow ? 'bed' : second, ...Bx, z0: inner.z0, z1: zm - 0.06, ...L });
        zones.push({ li: 0, type: bedLow ? second : 'bed', ...Bx, z0: zm + 0.06, z1: inner.z1, ...L });
        partitions.push({ axis: 'z', c: xs, a0: inner.z0, a1: zm, li: 0 }, { axis: 'z', c: xs, a0: zm, a1: inner.z1, li: 0 }, { axis: 'x', c: zm, a0: Bx.x0 - 0.06, a1: Bx.x1 + 0.06, li: 0, noDoor: true });
      } else {
        const zs = lowA ? inner.z0 + idp * fL : inner.z1 - idp * fL, xm = inner.x0 + iw * (bedLow ? fB : 1 - fB);
        const A = lowA ? { z0: inner.z0, z1: zs - 0.06 } : { z0: zs + 0.06, z1: inner.z1 }, Bz = lowA ? { z0: zs + 0.06, z1: inner.z1 } : { z0: inner.z0, z1: zs - 0.06 };
        zones.push({ li: 0, type: 'living', ...A, x0: inner.x0, x1: inner.x1, ...L });
        zones.push({ li: 0, type: bedLow ? 'bed' : second, ...Bz, x0: inner.x0, x1: xm - 0.06, ...L });
        zones.push({ li: 0, type: bedLow ? second : 'bed', ...Bz, x0: xm + 0.06, x1: inner.x1, ...L });
        partitions.push({ axis: 'x', c: zs, a0: inner.x0, a1: xm, li: 0 }, { axis: 'x', c: zs, a0: xm, a1: inner.x1, li: 0 }, { axis: 'z', c: xm, a0: Bz.z0 - 0.06, a1: Bz.z1 + 0.06, li: 0, noDoor: true });
      }
    } else two(0, 'living', 'bed');
    // the exit door must open into the living area: swap the zone roles if needed
    const doorPoint = (side, a, li = 0) => alongX(side) ? { x: a, z: face[side], y: levels[li].fy } : { x: face[side], z: a, y: levels[li].fy };
    const inZone = (z, x, zz) => x >= z.x0 - 0.3 && x <= z.x1 + 0.3 && zz >= z.z0 - 0.3 && zz <= z.z1 + 0.3;
    if (exitOp && zones.length === 2 && zones[0].li === 0 && zones[1].li === 0) {
      const dp = doorPoint(exitOp.side, exitOp.o.a);
      const zl = zones.find((z) => z.type === 'living'), zb = zones.find((z) => z.type === 'bed');
      if (zl && zb && inZone(zb, dp.x, dp.z) && !inZone(zl, dp.x, dp.z)) { zl.type = 'bed'; zb.type = 'living'; }
    }
    // lift core for whole-floor penthouses (corner, opposite the street)
    if (P.core) {
      const L = levels[0], cs = 2.6, cxp = r() < 0.5, czp = r() < 0.5;
      const c = { x0: cxp ? inner.x1 - cs : inner.x0, x1: cxp ? inner.x1 : inner.x0 + cs, z0: czp ? inner.z1 - cs : inner.z0, z1: czp ? inner.z1 : inner.z0 + cs };
      const wx = cxp ? c.x0 : c.x1, wz = czp ? c.z0 : c.z1;
      box('wall', Math.min(wx, wx + (cxp ? -0.2 : 0.2)), L.fy - 0.05, c.z0, Math.max(wx, wx + (cxp ? -0.2 : 0.2)), L.cy + 0.05, c.z1, { col: true });
      box('wall', c.x0, L.fy - 0.05, Math.min(wz, wz + (czp ? -0.2 : 0.2)), c.x1, L.cy + 0.05, Math.max(wz, wz + (czp ? -0.2 : 0.2)), { col: true });
      // lift doors in the x-facing core wall
      const dz = (c.z0 + c.z1) / 2, nx = cxp ? -1 : 1, fx = wx + nx * 0.2;
      box('steel', Math.min(fx, fx + nx * 0.03), L.fy, dz - 0.55, Math.max(fx, fx + nx * 0.03), L.fy + 2.2, dz + 0.55);
      box('dark', Math.min(fx, fx + nx * 0.04), L.fy, dz - 0.008, Math.max(fx, fx + nx * 0.04), L.fy + 2.2, dz + 0.008);
      box('frame', Math.min(fx, fx + nx * 0.05), L.fy + 2.2, dz - 0.7, Math.max(fx, fx + nx * 0.05), L.fy + 2.35, dz + 0.7);
      box('dark', Math.min(fx, fx + nx * 0.04), L.fy + 1.1, dz + 0.75, Math.max(fx, fx + nx * 0.04), L.fy + 1.3, dz + 0.85); // call button
      occ(0, c.x0 - 0.1, c.z0 - 0.1, c.x1 + 0.1, c.z1 + 0.1);
      occ(0, fx, dz - 0.8, fx + nx * 1.3, dz + 0.8);
      exit = { x: fx + nx * 0.5, z: dz, y: L.fy, nx, nz: 0, lift: true };
    }

    // ---- outer walls (one run per side, whole height), with windows and doors
    const lamps = [];
    const run = (side, c, a0, a1, yb, yt, t, k, list) => {
      const X = alongX(side), [nx, nz] = IN[side];
      const piece = (p0, p1, y0, y1) => { // only the face towards the room (the facade covers the outside)
        if (p1 - p0 < 0.01 || y1 - y0 < 0.01) return;
        face1(k, X, c + (X ? nz : nx) * t / 2, X ? nz : nx, p0 - 0.003, p1 + 0.003, y0 - 0.002, y1 + 0.002);
      };
      const col = (p0, p1, y0, y1) => { if (p1 - p0 < 0.01 || y1 - y0 < 0.01) return; if (X) collide(p0, y0, c - t / 2, p1, y1, c + t / 2); else collide(c - t / 2, y0, p0, c + t / 2, y1, p1); };
      const fc = c + (X ? nz : nx) * t / 2; // inner face coordinate
      const at = (u, y, du, dy, dn, kk, off = 0) => { // box on the inner face: u along, n out of the face
        const n = X ? nz : nx, f0 = fc + n * off, f1 = fc + n * (off + dn);
        if (X) box(kk, u - du / 2, y, Math.min(f0, f1), u + du / 2, y + dy, Math.max(f0, f1)); else box(kk, Math.min(f0, f1), y, u - du / 2, Math.max(f0, f1), y + dy, u + du / 2);
      };
      const items = list.filter((o) => o.a + o.w / 2 > a0 && o.a - o.w / 2 < a1).map((o) => ({ o, p0: Math.max(a0, o.a - o.w / 2), p1: Math.min(a1, o.a + o.w / 2) }));
      // the room face of the wall: the whole wall minus the openings (windows, glazed doors); closed doors sit in front of it
      const holes = items.filter(({ o }) => o.kind === 'window' || o.french);
      const us = [...new Set([a0, a1, ...holes.flatMap((h) => [h.p0, h.p1])])].sort((p, q) => p - q);
      for (let i = 0; i < us.length - 1; i++) {
        const u0 = us[i], u1 = us[i + 1], um = (u0 + u1) / 2;
        if (u1 - u0 < 0.005) continue;
        let y = yb;
        for (const h of holes.filter((q) => q.p0 < um && q.p1 > um).sort((p, q) => p.o.y0 - q.o.y0)) { piece(u0, u1, y, h.o.y0); y = Math.max(y, h.o.y1); }
        piece(u0, u1, y, yt);
      }
      for (const { o, p0, p1 } of items) {
        const dw = p1 - p0, mid = (p0 + p1) / 2, n = X ? nz : nx, cg = c + n * (-t / 2 + 0.06);
        const fo = c - n * t / 2, f0 = Math.min(fc, fo), f1 = Math.max(fc, fo);
        const reveals = (y0, y1, sill) => { // the sides of an opening between the room face and the outer face
          if (X) { face1(k, false, p0, 1, f0, f1, y0, y1); face1(k, false, p1, -1, f0, f1, y0, y1); faceH(k, y1, p0, f0, p1, f1, false); if (sill) faceH(k, y0, p0, f0, p1, f1, true); }
          else { face1(k, true, p0, 1, f0, f1, y0, y1); face1(k, true, p1, -1, f0, f1, y0, y1); faceH(k, y1, f0, p0, f1, p1, false); if (sill) faceH(k, y0, f0, p0, f1, p1, true); }
        };
        const frameBox = (kk, du, dy, uu, yy) => { if (X) box(kk, uu - du / 2, yy, cg - 0.04, uu + du / 2, yy + dy, cg + 0.04); else box(kk, cg - 0.04, yy, uu - du / 2, cg + 0.04, yy + dy, uu + du / 2); };
        if (o.french) { // glazed garden door: wooden lower panel, glass above
          const gy = o.y0 + 0.75;
          if (X) box('glass', p0, gy, cg - 0.01, p1, o.y1, cg + 0.01, { top: false }); else box('glass', cg - 0.01, gy, p0, cg + 0.01, o.y1, p1, { top: false });
          reveals(o.y0, o.y1, false);
          for (const [du, dy, uu, yy, kk] of [[dw, 0.75, mid, o.y0, 'door'], [dw, 0.06, mid, o.y1 - 0.06, 'frame'], [0.06, o.y1 - o.y0, p0 + 0.03, o.y0, 'frame'], [0.06, o.y1 - o.y0, p1 - 0.03, o.y0, 'frame'], [0.05, o.y1 - gy, mid, gy, 'frame'], [dw, 0.04, mid, gy + (o.y1 - gy) * 0.5, 'frame']]) frameBox(kk, du, dy, uu, yy);
          for (const sg of [-1, 1]) at(mid + sg * 0.08, o.y0 + 1.0, 0.03, 0.14, 0.06, 'steel', -(t - 0.1));
          continue;
        }
        if (o.kind === 'door' || o.kind === 'exit') { // closed door in front of the wall: leaf, frame, handle
          at(mid, o.y0, dw - 0.06, o.y1 - o.y0 - 0.03, 0.045, o.big ? 'steel' : 'door');
          at(mid, o.y0, dw + 0.14, 0.012, 0.03, 'frame', 0.0); // threshold
          at(mid - dw / 2 - 0.035, o.y0, 0.07, o.y1 - o.y0 + 0.07, 0.06, 'frame'); at(mid + dw / 2 + 0.035, o.y0, 0.07, o.y1 - o.y0 + 0.07, 0.06, 'frame');
          at(mid, o.y1, dw + 0.14, 0.07, 0.06, 'frame');
          const hu = mid + (dw / 2 - 0.12) * (o.a > (a0 + a1) / 2 ? -1 : 1);
          at(hu, o.y0 + 1.02, 0.16, 0.03, 0.09, 'steel', 0.045); at(hu, o.y0 + 0.98, 0.04, 0.1, 0.05, 'steel', 0.045);
          if (o.kind === 'exit') { const [ex, ez] = X ? [mid, fc] : [fc, mid]; exit = { x: ex + nx * 0.05, z: ez + nz * 0.05, y: o.y0, nx, nz }; }
          continue;
        }
        // window: frame, glass, sill (it stays closed: the wall collider covers it)
        const gh = o.y1 - o.y0, fw = o.glass ? 0.05 : 0.07;
        if (X) box('glass', p0, o.y0, cg - 0.01, p1, o.y1, cg + 0.01, { top: false }); else box('glass', cg - 0.01, o.y0, p0, cg + 0.01, o.y1, p1, { top: false });
        for (const [du, dy, uu, yy] of [[dw, fw, mid, o.y1 - fw], [dw, fw, mid, o.y0], [fw, gh, p0 + fw / 2, o.y0], [fw, gh, p1 - fw / 2, o.y0], ...(o.glass ? [] : [[fw * 0.7, gh, mid, o.y0]])]) frameBox('frame', du, dy, uu, yy);
        if (!o.glass) at(mid, o.y0 - 0.025, dw + 0.16, 0.045, t - 0.03, P.kind === 'house' || P.kind === 'beach' ? 'counter' : 'frame', -(t - 0.07));
        reveals(o.y0, o.y1, true);
      }
      const cu = a0;
      col(cu, a1, yb, yt);
    };
    // n/s walls span the full length, e/w walls fit between them
    run('n', wallC.n, U.x0, U.x1, yBot, yTop, WT, 'wall', ops.n);
    run('s', wallC.s, U.x0, U.x1, yBot, yTop, WT, 'wall', ops.s);
    run('e', wallC.e, U.z0 + WT + 0.02, U.z1 - WT - 0.02, yBot, yTop, WT, 'wall', ops.e);
    run('w', wallC.w, U.z0 + WT + 0.02, U.z1 - WT - 0.02, yBot, yTop, WT, 'wall', ops.w);
    if (exit) occ(0, exit.x - 0.8 + Math.min(0, exit.nx) * 1.4, exit.z - 0.8 + Math.min(0, exit.nz) * 1.4, exit.x + 0.8 + Math.max(0, exit.nx) * 1.4, exit.z + 0.8 + Math.max(0, exit.nz) * 1.4);

    // ---- stairs (two-storey houses), slabs, floors, ceilings
    let hole = null;
    if (levels.length === 2) {
      const L0 = levels[0], L1 = levels[1], rise = L1.fy - L0.fy, steps = Math.round(rise / 0.18), sh = rise / steps, tr = 0.26, run_ = steps * tr, sw = 1.0;
      // along the long axis, against the wall without the front door, starting away from the door
      const sideA = longX ? (exitOp?.side === 'n' ? 's' : 'n') : (exitOp?.side === 'e' ? 'w' : 'e');
      const a0L = longX ? inner.x0 : inner.z0, a1L = longX ? inner.x1 : inner.z1;
      const ex = exitOp ? (longX ? doorPoint(exitOp.side, exitOp.o.a).x : doorPoint(exitOp.side, exitOp.o.a).z) : a0L;
      const dir = ex - a0L < a1L - ex ? -1 : 1; // climb towards the far end... start near the far end, run back
      const start = dir < 0 ? a1L - 0.15 : a0L + 0.15; // bottom step
      const fc = face[sideA], [nx, nz] = IN[sideA], n = alongX(sideA) ? nz : nx;
      const s0 = Math.min(start, start + dir * run_), s1 = Math.max(start, start + dir * run_);
      for (let i = 0; i < steps; i++) {
        const p0 = start + dir * i * tr, p1 = start + dir * (i + 1) * tr, ya = L0.fy + (i + 1) * sh;
        if (alongX(sideA)) box('tread', Math.min(p0, p1), L0.fy - 0.02, Math.min(fc, fc + n * sw), Math.max(p0, p1), ya, Math.max(fc, fc + n * sw));
        else box('tread', Math.min(fc, fc + n * sw), L0.fy - 0.02, Math.min(p0, p1), Math.max(fc, fc + n * sw), ya, Math.max(p0, p1));
      }
      // ramp collider through the step noses
      const ang = Math.atan2(rise, run_), len = Math.hypot(rise, run_), mid = start + dir * (run_ / 2 - tr / 2), ym = L0.fy + rise / 2;
      const cxr = alongX(sideA) ? mid : fc + n * sw / 2, czr = alongX(sideA) ? fc + n * sw / 2 : mid;
      if (ph) {
        const q = new THREE.Quaternion();
        if (alongX(sideA)) q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), dir * ang); else q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -dir * ang);
        const off = new THREE.Vector3(0, -0.06, 0).applyQuaternion(q);
        const c = ph.addStaticBox(cxr + off.x, ym + off.y, czr + off.z, alongX(sideA) ? len / 2 : sw / 2, 0.06, alongX(sideA) ? sw / 2 : len / 2, { rotation: q });
        if (c) colliders.push(c);
      }
      hole = alongX(sideA) ? { x0: s0 - 0.05, x1: s1 + 0.02, z0: Math.min(fc, fc + n * (sw + 0.05)), z1: Math.max(fc, fc + n * (sw + 0.05)) }
        : { x0: Math.min(fc, fc + n * (sw + 0.05)), x1: Math.max(fc, fc + n * (sw + 0.05)), z0: s0 - 0.05, z1: s1 + 0.02 };
      // keep the stairs, their foot (downstairs) and the landing (upstairs) free
      const top = start + dir * run_;
      const strip = (li, p, q, w) => alongX(sideA) ? occ(li, Math.min(p, q), Math.min(fc, fc + n * w), Math.max(p, q), Math.max(fc, fc + n * w)) : occ(li, Math.min(fc, fc + n * w), Math.min(p, q), Math.max(fc, fc + n * w), Math.max(p, q));
      strip(0, s0 - 0.05, s1 + 0.05, sw + 0.1); strip(0, start, start - dir * 1.2, sw + 0.3);
      strip(1, s0 - 0.05, s1 + 0.05, sw + 0.15); strip(1, top, top + dir * 1.2, sw + 0.5);
      P.stairSide = sideA;
      // balustrade around the opening upstairs (long open side and the deep end)
      const railH = 1.0, rt = 0.05;
      const railX = (x0, x1, z) => { box('tread', x0, L1.fy + railH - 0.06, z - 0.04, x1, L1.fy + railH, z + 0.04); for (let x = x0 + 0.05; x < x1; x += 0.14) box('frame', x - 0.012, L1.fy, z - 0.012, x + 0.012, L1.fy + railH - 0.06, z + 0.012); collide(x0, L1.fy, z - rt, x1, L1.fy + railH, z + rt); };
      const railZ = (z0, z1, x) => { box('tread', x - 0.04, L1.fy + railH - 0.06, z0, x + 0.04, L1.fy + railH, z1); for (let z = z0 + 0.05; z < z1; z += 0.14) box('frame', x - 0.012, L1.fy, z - 0.012, x + 0.012, L1.fy + railH - 0.06, z + 0.012); collide(x - rt, L1.fy, z0, x + rt, L1.fy + railH, z1); };
      if (alongX(sideA)) {
        const zr = fc + n * (sw + 0.05); railX(hole.x0, hole.x1, zr);
        const xe = dir < 0 ? hole.x1 : hole.x0; railZ(Math.min(fc, zr), Math.max(fc, zr), xe);
      } else {
        const xr = fc + n * (sw + 0.05); railZ(hole.z0, hole.z1, xr);
        const ze = dir < 0 ? hole.z1 : hole.z0; railX(Math.min(fc, xr), Math.max(fc, xr), ze);
      }
      // slab between the floors (with the stair opening): floor upstairs, ceiling downstairs
      for (const p of minus(inner, [hole])) { box('wall', p.x0, L0.cy, p.z0, p.x1, L1.fy - 0.005, p.z1, { top: false, bottom: false }); collide(p.x0, L0.cy, p.z0, p.x1, L1.fy, p.z1); rectDown('ceil', p.x0, p.z0, p.x1, p.z1, L0.cy); }
    }
    for (const [li, L] of levels.entries()) {
      // floor slab collider (the floors are drawn per zone below)
      if (li === 0) collide(inner.x0, L.fy - 0.25, inner.z0, inner.x1, L.fy, inner.z1);
      if (li === levels.length - 1) {
        // ceiling (+ skylights in the loft)
        const sky = [];
        if (P.skylights) {
          const nSk = Math.max(1, Math.floor((longX ? iw : idp) / 5));
          for (let i = 0; i < nSk; i++) {
            const t = (i + 0.5) / nSk;
            if (longX) { const x = inner.x0 + iw * t; sky.push({ x0: x - 0.9, x1: x + 0.9, z0: inner.z0 + idp * 0.3, z1: inner.z1 - idp * 0.3 }); }
            else { const z = inner.z0 + idp * t; sky.push({ x0: inner.x0 + iw * 0.3, x1: inner.x1 - iw * 0.3, z0: z - 0.9, z1: z + 0.9 }); }
          }
        }
        for (const p of minus(inner, sky)) { rectDown('ceil', p.x0, p.z0, p.x1, p.z1, L.cy); box('wall', p.x0, L.cy, p.z0, p.x1, L.cy + 0.15, p.z1, { top: true }); }
        collide(inner.x0, L.cy, inner.z0, inner.x1, L.cy + 0.15, inner.z1);
        for (const s of sky) { // light well + glass + frame
          box('wall', s.x0 - 0.05, L.cy, s.z0 - 0.05, s.x0, L.cy + 0.6, s.z1 + 0.05); box('wall', s.x1, L.cy, s.z0 - 0.05, s.x1 + 0.05, L.cy + 0.6, s.z1 + 0.05);
          box('wall', s.x0, L.cy, s.z0 - 0.05, s.x1, L.cy + 0.6, s.z0); box('wall', s.x0, L.cy, s.z1, s.x1, L.cy + 0.6, s.z1 + 0.05);
          box('glass', s.x0, L.cy + 0.55, s.z0, s.x1, L.cy + 0.57, s.z1);
          for (let x = s.x0; x <= s.x1 + 0.01; x += (s.x1 - s.x0) / 3) box('frame', x - 0.03, L.cy + 0.5, s.z0, x + 0.03, L.cy + 0.6, s.z1);
        }
      }
      // skirting boards
      for (const s of SIDES) {
        const X = alongX(s), [nx, nz] = IN[s], f = face[s];
        const a0 = X ? inner.x0 : inner.z0, a1 = X ? inner.x1 : inner.z1;
        const doorsHere = ops[s].filter((o) => (o.kind === 'door' || o.kind === 'exit') && o.y0 < L.fy + 0.5);
        let segs = [[a0, a1]];
        for (const o of doorsHere) segs = segs.flatMap(([p, q]) => (o.a + o.w / 2 + 0.1 <= p || o.a - o.w / 2 - 0.1 >= q) ? [[p, q]] : [[p, o.a - o.w / 2 - 0.1], [o.a + o.w / 2 + 0.1, q]]);
        for (const [p, q] of segs) {
          if (q - p < 0.05) continue;
          if (X) box('frame', p, L.fy, Math.min(f, f + nz * 0.015), q, L.fy + 0.09, Math.max(f, f + nz * 0.015));
          else box('frame', Math.min(f, f + nx * 0.015), L.fy, p, Math.max(f, f + nx * 0.015), L.fy + 0.09, q);
        }
      }
    }

    // ---- partitions with a doorway
    for (const pt of partitions) {
      const L = levels[pt.li], t = 0.12, len = pt.a1 - pt.a0;
      // doorway away from the outer walls, not into the stairs
      let da = pt.a0 + len * (r() < 0.5 ? 0.22 : 0.78);
      for (const cand of [da, pt.a0 + len * 0.5, pt.a0 + len * 0.22, pt.a0 + len * 0.78]) {
        const R = pt.axis === 'x' ? { x0: cand - 0.6, x1: cand + 0.6, z0: pt.c - 1.0, z1: pt.c + 1.0 } : { x0: pt.c - 1.0, x1: pt.c + 1.0, z0: cand - 0.6, z1: cand + 0.6 };
        if (free(pt.li, R, 0.0)) { da = cand; break; }
      }
      const dw = 0.95, dh = pt.noDoor ? 0 : 2.1;
      if (pt.noDoor) { // plain wall
        for (const sg of [-1, 1]) face1('wall', pt.axis === 'x', pt.c + sg * t / 2, sg, pt.a0, pt.a1, L.fy - 0.02, L.cy + 0.02);
        if (pt.axis === 'x') collide(pt.a0, L.fy, pt.c - t / 2, pt.a1, L.cy, pt.c + t / 2); else collide(pt.c - t / 2, L.fy, pt.a0, pt.c + t / 2, L.cy, pt.a1);
        for (const sg of [-1, 1]) { if (pt.axis === 'x') box('frame', pt.a0, L.fy, Math.min(pt.c + sg * t / 2, pt.c + sg * (t / 2 + 0.015)), pt.a1, L.fy + 0.09, Math.max(pt.c + sg * t / 2, pt.c + sg * (t / 2 + 0.015))); else box('frame', Math.min(pt.c + sg * t / 2, pt.c + sg * (t / 2 + 0.015)), L.fy, pt.a0, Math.max(pt.c + sg * t / 2, pt.c + sg * (t / 2 + 0.015)), L.fy + 0.09, pt.a1); }
        continue;
      }
      pt.door = { a: da, w: dw };
      const seg = (p, q, y0, y1) => {
        if (q - p < 0.01) return;
        for (const sg of [-1, 1]) face1('wall', pt.axis === 'x', pt.c + sg * t / 2, sg, p - 0.003, q + 0.003, y0, y1);
        if (y0 < L.fy + 0.1) { if (pt.axis === 'x') collide(p, y0, pt.c - t / 2, q, y1, pt.c + t / 2); else collide(pt.c - t / 2, y0, p, pt.c + t / 2, y1, q); }
      };
      seg(pt.a0, da - dw / 2, L.fy - 0.02, L.cy + 0.02); seg(da + dw / 2, pt.a1, L.fy - 0.02, L.cy + 0.02); seg(da - dw / 2, da + dw / 2, L.fy + dh, L.cy + 0.02);
      { // doorway reveals, lintel underside and a threshold over the floor joint
        const f0 = pt.c - t / 2, f1 = pt.c + t / 2, X = pt.axis === 'x';
        face1('wall', !X, da - dw / 2, 1, f0, f1, L.fy, L.fy + dh); face1('wall', !X, da + dw / 2, -1, f0, f1, L.fy, L.fy + dh);
        if (X) { faceH('wall', L.fy + dh, da - dw / 2, f0, da + dw / 2, f1, false); box('frame', da - dw / 2, L.fy - 0.03, f0 - 0.02, da + dw / 2, L.fy + 0.008, f1 + 0.02); }
        else { faceH('wall', L.fy + dh, f0, da - dw / 2, f1, da + dw / 2, false); box('frame', f0 - 0.02, L.fy - 0.03, da - dw / 2, f1 + 0.02, L.fy + 0.008, da + dw / 2); }
      }
      // casing
      for (const s of [-1, 1]) {
        if (pt.axis === 'x') { box('frame', da + s * (dw / 2 + 0.035) - 0.035, L.fy, pt.c - t / 2 - 0.015, da + s * (dw / 2 + 0.035) + 0.035, L.fy + dh + 0.07, pt.c + t / 2 + 0.015); }
        else box('frame', pt.c - t / 2 - 0.015, L.fy, da + s * (dw / 2 + 0.035) - 0.035, pt.c + t / 2 + 0.015, L.fy + dh + 0.07, da + s * (dw / 2 + 0.035) + 0.035);
      }
      if (pt.axis === 'x') box('frame', da - dw / 2 - 0.07, L.fy + dh, pt.c - t / 2 - 0.015, da + dw / 2 + 0.07, L.fy + dh + 0.07, pt.c + t / 2 + 0.015);
      else box('frame', pt.c - t / 2 - 0.015, L.fy + dh, da - dw / 2 - 0.07, pt.c + t / 2 + 0.015, L.fy + dh + 0.07, da + dw / 2 + 0.07);
      // keep both sides of the doorway free
      if (pt.axis === 'x') occ(pt.li, da - 0.7, pt.c - 1.1, da + 0.7, pt.c + 1.1); else occ(pt.li, pt.c - 1.1, da - 0.7, pt.c + 1.1, da + 0.7);
      // skirting on both sides
      for (const s of [-1, 1]) for (const [p, q] of [[pt.a0, da - dw / 2 - 0.07], [da + dw / 2 + 0.07, pt.a1]]) {
        if (q - p < 0.05) continue;
        if (pt.axis === 'x') box('frame', p, L.fy, Math.min(pt.c + s * t / 2, pt.c + s * (t / 2 + 0.015)), q, L.fy + 0.09, Math.max(pt.c + s * t / 2, pt.c + s * (t / 2 + 0.015)));
        else box('frame', Math.min(pt.c + s * t / 2, pt.c + s * (t / 2 + 0.015)), L.fy, p, Math.max(pt.c + s * t / 2, pt.c + s * (t / 2 + 0.015)), L.fy + 0.09, q);
      }
    }

    // ---- furniture
    const group = new THREE.Group(); group.name = 'house-interior';
    const seats = [], stoves = []; // furniture to sit / lie on, kitchen stoves (cooking)
    const bbox = (name) => {
      if (this._box.has(name)) return this._box.get(name);
      const m = MODELS[name]; if (!m) return null;
      m.scene.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(m.scene); this._box.set(name, b); return b;
    };
    /** Size (w along the model's x, h, d along z) of a model after the size fixes, or null. */
    const dims = (name, k = 1) => {
      const b = bbox(name); if (!b) return null; const s = b.getSize(new THREE.Vector3()), f = FIX[name] || {};
      const sc = (f.s ?? (f.w ? f.w / s.x : f.h ? f.h / s.y : 1)) * k;
      return { w: s.x * sc, h: s.y * sc, d: s.z * sc, sc };
    };
    const put = (name, x, y, z, ry, { k = 1, col = true, li = 0, cast = true } = {}) => {
      const m = MODELS[name], b = bbox(name); if (!m || !b) return null;
      const D = dims(name, k), f = FIX[name] || {};
      const o = new THREE.Group(), inner2 = m.scene.clone(true);
      inner2.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
      o.add(inner2); o.scale.setScalar(D.sc); o.rotation.y = ry + (f.back ? Math.PI : 0); o.position.set(x, y, z);
      o.traverse((c) => { if (c.isMesh) { c.castShadow = cast; c.receiveShadow = true; } });
      group.add(o);
      const q = Math.abs(Math.sin(ry)) > 0.7, hx = (q ? D.d : D.w) / 2, hz = (q ? D.w : D.d) / 2;
      if (col) collide(x - hx, y, z - hz, x + hx, y + Math.min(D.h, 2.4), z + hz);
      occ(li, x - hx, z - hz, x + hx, z + hz);
      const sk = SEAT[name];
      const seat = sk ? { kind: sk, name, x, y, z, ry, w: D.w, d: D.d, h: D.h, obj: o, top: name === 'old_bed_frame' ? 0.52 * D.sc : undefined } : null;
      if (seat) seats.push(seat);
      return { x, z, ry, hx, hz, D, seat, obj: o };
    };
    /** Spot against a wall of zone Z: item w wide (along the wall), d deep, ht tall; pref = 0..1 along the wall. */
    const wallSpot = (Z, side, w, d, ht, pref = 0.5, { off = 0.03, yItem = 0, ignoreOcc = false, float = false } = {}) => {
      if (Z.virt?.includes(side)) return null; // open side of a part of a room: no wall there
      const X = alongX(side), [nx, nz] = IN[side];
      const line = side === 'n' ? Z.z1 : side === 's' ? Z.z0 : side === 'e' ? Z.x1 : Z.x0;
      const A0 = X ? Z.x0 : Z.z0, A1 = X ? Z.x1 : Z.z1;
      if (A1 - A0 < w + 0.1) return null;
      const outer = Math.abs(line - face[side]) < 0.08; // zone side on an outer wall (windows, doors)
      const list = outer ? ops[side] : [];
      const pts = partitions.filter((p) => p.li === Z.li && p.door && (p.axis === 'x') === X && Math.abs(Math.abs(p.c - line) - 0.06) < 0.1);
      const target = A0 + (A1 - A0) * pref, cands = [];
      for (let a = A0 + w / 2 + 0.05; a <= A1 - w / 2 - 0.05 + 1e-6; a += 0.05) cands.push(a);
      cands.sort((p, q) => Math.abs(p - target) - Math.abs(q - target));
      for (const a of cands) {
        const p0 = a - w / 2, p1 = a + w / 2;
        let ok = true;
        for (const o of list) {
          if (o.y0 > Z.cy || o.y1 < Z.fy) continue;
          const o0 = o.a - o.w / 2, o1 = o.a + o.w / 2;
          if (o.kind === 'window') { if (Z.fy + yItem + ht > o.y0 - 0.03 && Z.fy + yItem < o.y1 && p1 > o0 - 0.08 && p0 < o1 + 0.08) { ok = false; break; } }
          else if (p1 > o0 - 0.4 && p0 < o1 + 0.4) { ok = false; break; }
        }
        if (ok && pts.some((pt) => p1 > pt.door.a - pt.door.w / 2 - 0.4 && p0 < pt.door.a + pt.door.w / 2 + 0.4)) ok = false;
        if (!ok) continue;
        const c = line + (X ? nz : nx) * (off + d / 2);
        const R = X ? { x0: p0, x1: p1, z0: c - d / 2, z1: c + d / 2 } : { x0: c - d / 2, x1: c + d / 2, z0: p0, z1: p1 };
        if (!ignoreOcc && !free(Z.li, R)) continue;
        return { x: X ? a : c, z: X ? c : a, ry: Math.atan2(nx, nz), nx, nz, a, line };
      }
      // no free stretch of wall (doors, windows): stand free in the room, a passage's width away from the wall
      if (float && outer && (X ? Z.z1 - Z.z0 : Z.x1 - Z.x0) >= 1.0 + d + 1.6) {
        const fl = line + (X ? nz : nx) * 1.0;
        for (const a of cands) {
          const p0 = a - w / 2, p1 = a + w / 2, c = fl + (X ? nz : nx) * (d / 2);
          const R = X ? { x0: p0, x1: p1, z0: c - d / 2, z1: c + d / 2 } : { x0: c - d / 2, x1: c + d / 2, z0: p0, z1: p1 };
          if (!free(Z.li, R)) continue;
          return { x: X ? a : c, z: X ? c : a, ry: Math.atan2(nx, nz), nx, nz, a, line: fl, floating: true };
        }
      }
      return null;
    };
    /** Model against a wall, front into the room. */
    const atWall = (Z, name, sides, pref = 0.5, o = {}) => {
      const D = dims(name, o.k ?? 1); if (!D) return null;
      for (const fl of o.float ? [false, true] : [false]) for (const s of sides) { // against a wall first, free-standing only if no wall has room
        const sp = wallSpot(Z, s, D.w, D.d, D.h, pref, { ...o, float: fl });
        if (sp) { const p = put(name, sp.x, Z.fy + (o.yItem || 0), sp.z, sp.ry, { li: Z.li, k: o.k ?? 1, col: o.col !== false }); if (p) return { ...p, ...sp, D }; }
      }
      return null;
    };
    /** Free-standing model at x, z if the floor there is free. */
    const at = (Z, name, x, z, ry, o = {}) => {
      const D = dims(name, o.k ?? 1); if (!D) return null;
      const q = Math.abs(Math.sin(ry)) > 0.7, hx = (q ? D.d : D.w) / 2, hz = (q ? D.w : D.d) / 2;
      const R = { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz };
      if (!o.force && (!free(Z.li, R) || R.x0 < Z.x0 || R.x1 > Z.x1 || R.z0 < Z.z0 || R.z1 > Z.z1)) return null;
      return put(name, x, Z.fy + (o.y || 0), z, ry, { li: Z.li, k: o.k ?? 1, col: o.col !== false });
    };
    const zoneSides = (Z) => { // long walls first
      const lx = Z.x1 - Z.x0, lz = Z.z1 - Z.z0;
      return lx >= lz ? ['n', 's', 'e', 'w'] : ['e', 'w', 'n', 's'];
    };
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const opposite = { n: 's', s: 'n', e: 'w', w: 'e' };
    const rug = (Z, cx, cz, w, d, k = 'rug') => { const x0 = Math.max(Z.x0 + 0.2, cx - w / 2), x1 = Math.min(Z.x1 - 0.2, cx + w / 2), z0 = Math.max(Z.z0 + 0.2, cz - d / 2), z1 = Math.min(Z.z1 - 0.2, cz + d / 2); box(k, x0, Z.fy, z0, x1, Z.fy + 0.012, z1); };
    const floorOf = (Z, k) => { for (const p of minus(Z, Z.li === 1 && hole ? [hole] : [])) rectUp(k, p.x0, p.z0, p.x1, p.z1, Z.fy); };
    const ceilingLamp = (Z, x, z, name = ch.lamp, prio = 1) => {
      const D = dims(name); if (!D) return;
      const hang = name === 'hanging_industrial_lamp' || name === 'caged_hanging_light';
      const yTopL = Z.cy - 0.01, y = yTopL - D.h;
      put(name, x, y, z, 0, { col: false, li: Z.li, cast: false });
      lamps.push({ x, y: Math.max(Z.fy + 1.9, y - 0.15), z, prio, hang });
    };
    const wallArt = (Z, name, sides, y = 1.55, pref = 0.5) => {
      const D = dims(name); if (!D) return null;
      for (const s of sides) {
        const sp = wallSpot(Z, s, D.w, Math.max(0.02, D.d), D.h, pref, { yItem: y - D.h / 2, ignoreOcc: true, off: 0.005 });
        if (sp) return put(name, sp.x, Z.fy + y - D.h / 2, sp.z, sp.ry, { col: false, li: Z.li });
      }
      return null;
    };
    const accentPanel = (Z, side) => { // accent wall (paint / brick / stone) on one wall of the zone
      const X = alongX(side), [nx, nz] = IN[side], line = side === 'n' ? Z.z1 : side === 's' ? Z.z0 : side === 'e' ? Z.x1 : Z.x0;
      const outer = Math.abs(line - face[side]) < 0.08;
      if (outer && ops[side].some((o) => o.kind === 'window' && (X ? o.a > Z.x0 && o.a < Z.x1 : o.a > Z.z0 && o.a < Z.z1))) return false;
      const f0 = line + (X ? nz : nx) * 0.004, f1 = line + (X ? nz : nx) * 0.02;
      const a0 = X ? Z.x0 : Z.z0, a1 = X ? Z.x1 : Z.z1;
      const segs = [[a0, a1]];
      const exits = outer ? ops[side].filter((o) => o.kind !== 'window') : [];
      let parts = segs;
      for (const o of exits) parts = parts.flatMap(([p, q]) => (o.a + o.w / 2 + 0.12 <= p || o.a - o.w / 2 - 0.12 >= q) ? [[p, q]] : [[p, o.a - o.w / 2 - 0.12], [o.a + o.w / 2 + 0.12, q]]);
      for (const pd of partitions.filter((p) => p.li === Z.li && p.door && (p.axis === 'x') === X && Math.abs(Math.abs(p.c - line) - 0.06) < 0.1)) parts = parts.flatMap(([p, q]) => (pd.door.a + pd.door.w / 2 + 0.1 <= p || pd.door.a - pd.door.w / 2 - 0.1 >= q) ? [[p, q]] : [[p, pd.door.a - pd.door.w / 2 - 0.1], [pd.door.a + pd.door.w / 2 + 0.1, q]]);
      for (const [p, q] of parts) {
        if (q - p < 0.2) continue;
        if (X) box('accent', p, Z.fy + 0.09, Math.min(f0, f1), q, Z.cy, Math.max(f0, f1)); else box('accent', Math.min(f0, f1), Z.fy + 0.09, p, Math.max(f0, f1), Z.cy, q);
      }
      return true;
    };

    // kitchen run along a wall: base cabinets, counter, stove, tall cabinet, wall cabinets
    const kitchen = (Z, sides, pref) => {
      for (const flt of [false, true]) for (const s of sides) { // against a wall; if no wall has room, as a free-standing block
        const Lk = Math.min(4.2, ((alongX(s) ? Z.x1 - Z.x0 : Z.z1 - Z.z0) - 0.6));
        for (let len = Lk; len >= 1.8; len -= 0.6) {
          const sp = wallSpot(Z, s, len, 0.62, 0.92, pref, { float: flt });
          if (sp && flt && !sp.floating) continue;
          if (!sp) continue;
          const X = alongX(s), [nx, nz] = IN[s], line = sp.line, fl = sp.floating;
          const a0 = sp.a - len / 2, a1 = sp.a + len / 2, d0 = line, d1 = line + (X ? nz : nx) * 0.62, n = X ? nz : nx;
          const B2 = (k, p0, y0, p1, y1, q0, q1, o = {}) => X ? box(k, p0, y0, Math.min(q0, q1), p1, y1, Math.max(q0, q1), o) : box(k, Math.min(q0, q1), y0, p0, Math.max(q0, q1), y1, p1, o);
          // tall cabinet at the end away from the room centre
          const tallAtStart = r() < 0.5, tall0 = tallAtStart ? a0 : a1 - 0.62, tall1 = tall0 + 0.62;
          const tallOk = !fl && len >= 2.4 && !ops[s].some((o) => o.kind === 'window' && o.a + o.w / 2 > tall0 - 0.05 && o.a - o.w / 2 < tall1 + 0.05) || Math.abs(line - face[s]) > 0.08;
          const b0 = tallOk && tallAtStart ? tall1 : a0, b1 = tallOk && !tallAtStart ? tall0 : a1;
          if (tallOk) { B2('kitchen', tall0, Z.fy, tall1, Z.fy + 2.15, d0, d1); B2('steel', tall0 + 0.04, Z.fy + 1.0, tall0 + 0.06, Z.fy + 1.5, d1, d1 + n * 0.03); }
          // stove slot
          const st = b0 + (b1 - b0) * (0.3 + r() * 0.4), sw0 = st - 0.26, sw1 = st + 0.26;
          B2('kitchen', b0, Z.fy, sw0, Z.fy + 0.86, d0, d1 - n * 0.02); B2('kitchen', sw1, Z.fy, b1, Z.fy + 0.86, d0, d1 - n * 0.02);
          B2('dark', b0, Z.fy, b1, Z.fy + 0.1, d0, d1 - n * 0.05); // plinth
          B2('counter', b0, Z.fy + 0.86, sw0, Z.fy + 0.9, d0, d1 + n * 0.02); B2('counter', sw1, Z.fy + 0.86, b1, Z.fy + 0.9, d0, d1 + n * 0.02);
          for (let p = b0 + 0.6; p < b1 - 0.1; p += 0.6) if (p < sw0 - 0.05 || p > sw1 + 0.05) B2('dark', p - 0.004, Z.fy + 0.12, p + 0.004, Z.fy + 0.84, d1 - n * 0.02, d1); // door gaps
          for (let p = b0 + 0.3; p < b1; p += 0.6) if (p < sw0 - 0.1 || p > sw1 + 0.1) B2('steel', p - 0.08, Z.fy + 0.78, p + 0.08, Z.fy + 0.8, d1, d1 + n * 0.025); // handles
          // backsplash + wall cabinets where there is no window
          const winHere = (p0, p1, y0, y1) => fl || Math.abs(line - face[s]) < 0.08 && ops[s].some((o) => o.kind === 'window' && o.a + o.w / 2 > p0 && o.a - o.w / 2 < p1 && o.y1 > y0 && o.y0 < y1);
          if (!winHere(b0, b1, Z.fy + 0.9, Z.fy + 1.45)) B2('counter', b0, Z.fy + 0.9, b1, Z.fy + 1.45, d0, d0 + n * 0.015);
          for (let p = b0; p < b1 - 0.3; p += 0.6) {
            const q = Math.min(b1, p + 0.6);
            if (!fl && !winHere(p, q, Z.fy + 1.45, Math.min(Z.cy, Z.fy + 2.25)) && Z.cy - Z.fy > 2.3) { B2('kitchen', p + 0.005, Z.fy + 1.5, q - 0.005, Z.fy + 2.2, d0, d0 + n * 0.36); B2('steel', (p + q) / 2 - 0.08, Z.fy + 1.55, (p + q) / 2 + 0.08, Z.fy + 1.57, d0 + n * 0.36, d0 + n * 0.38); }
          }
          collide(...(X ? [a0, Z.fy, Math.min(d0, d1), a1, Z.fy + 0.9, Math.max(d0, d1)] : [Math.min(d0, d1), Z.fy, a0, Math.max(d0, d1), Z.fy + 0.9, a1]));
          if (tallOk) collide(...(X ? [tall0, Z.fy, Math.min(d0, d1), tall1, Z.fy + 2.15, Math.max(d0, d1)] : [Math.min(d0, d1), Z.fy, tall0, Math.max(d0, d1), Z.fy + 2.15, tall1]));
          occ(Z.li, ...(X ? [a0, Math.min(d0, d1 + n * 0.9), a1, Math.max(d0, d1 + n * 0.9)] : [Math.min(d0, d1 + n * 0.9), a0, Math.max(d0, d1 + n * 0.9), a1]));
          // stove, microwave, kettle
          const cpos = (u, dd) => X ? [u, line + n * dd] : [line + n * dd, u];
          const [sx, sz] = cpos(st, 0.33), stove = put('electric_stove', sx, Z.fy, sz, sp.ry, { col: false, li: Z.li });
          const mwU = b0 + 0.45 < sw0 - 0.3 ? b0 + 0.45 : b1 - 0.45, [mx, mz] = cpos(mwU, 0.3); put('vintage_microwave', mx, Z.fy + 0.9, mz, sp.ry, { col: false, li: Z.li });
          const ktU = sw1 + 0.35 < b1 - 0.2 ? sw1 + 0.35 : sw0 - 0.35, [kx, kz] = cpos(ktU, 0.28); put('vintage_electric_kettle', kx, Z.fy + 0.9, kz, sp.ry + 0.4, { col: false, li: Z.li });
          // cooking (gameplay/Cooking.js): the stove, and a free bit of worktop beside it for the cutting board
          const bdU = st - Math.sign(ktU - st) * 0.62;
          const boardOk = bdU > b0 + 0.26 && bdU < b1 - 0.26 && Math.abs(bdU - mwU) > 0.52 && Math.abs(bdU - ktU) > 0.36;
          stoves.push({ x: sx, y: Z.fy, z: sz, ry: sp.ry, obj: stove?.obj, board: boardOk ? cpos(bdU, 0.3) : null });
          return { side: s, a: sp.a, len };
        }
      }
      return null;
    };

    const lounge = (Z, sides) => {
      // sofa against a wall, TV opposite, coffee table + rug between, armchair at the side
      for (const sq of [...sides, ...sides.map((q) => '~' + q)]) { // second round: free-standing sofa
        const s = sq.replace('~', '');
        const sofa = atWall(Z, ch.sofa, [s], 0.5, sq[0] === '~' ? { float: true } : {});
        if (!sofa) continue;
        const depth = alongX(s) ? Z.z1 - Z.z0 : Z.x1 - Z.x0;
        const [nx, nz] = IN[s];
        const ct = dims(ch.coffee);
        const sofaFront = (alongX(s) ? sofa.z : sofa.x) + (alongX(s) ? nz : nx) * (sofa.D.d / 2);
        const tcx = alongX(s) ? sofa.x : sofaFront + nx * (0.45 + (ct ? Math.min(ct.w, ct.d) / 2 : 0.4)), tcz = alongX(s) ? sofaFront + nz * (0.45 + (ct ? Math.min(ct.w, ct.d) / 2 : 0.4)) : sofa.z;
        rug(Z, alongX(s) ? sofa.x : tcx, alongX(s) ? tcz : sofa.z, alongX(s) ? sofa.D.w + 0.8 : Math.min(2.6, depth - 1), alongX(s) ? Math.min(2.6, depth - 1) : sofa.D.w + 0.8);
        if (ct) at(Z, ch.coffee, tcx, tcz, ct.w > ct.d ? sofa.ry : sofa.ry + Math.PI / 2);
        if (r() < 0.6) at(Z, ch.small, tcx, tcz, r() * 6, { y: (ct?.h ?? 0.45) + 0.0, col: false, force: true });
        // TV on a stand on the opposite wall, facing the sofa
        const o = opposite[s];
        const stand = depth > 3.2 ? atWall(Z, ch.tvStand, [o], alongX(s) ? (sofa.x - Z.x0) / (Z.x1 - Z.x0) : (sofa.z - Z.z0) / (Z.z1 - Z.z0)) : null;
        if (stand) put(ch.tv, stand.x + stand.nx * 0.02, Z.fy + stand.D.h, stand.z + stand.nz * 0.02, stand.ry, { col: false, li: Z.li });
        // armchair at the side of the coffee table, turned towards it
        const ad = dims(ch.arm);
        if (ad) {
          for (const sgn of shuffle([1, -1])) {
            const off = (sofa.D.w / 2 + ad.w / 2 + 0.35) * sgn;
            const ax = alongX(s) ? sofa.x + off : tcx, az = alongX(s) ? tcz : sofa.z + off;
            if (at(Z, ch.arm, ax, az, Math.atan2(alongX(s) ? -sgn : 0, alongX(s) ? 0 : -sgn))) break;
          }
        }
        wallArt(Z, ch.art, [s], 1.55, alongX(s) ? (sofa.x - Z.x0) / (Z.x1 - Z.x0) : (sofa.z - Z.z0) / (Z.z1 - Z.z0));
        return { sofa, side: s };
      }
      return null;
    };
    const dining = (Z, cx, cz) => {
      const D = dims(ch.dining); if (!D) return false;
      const ry = (Z.x1 - Z.x0 >= Z.z1 - Z.z0) === (D.w >= D.d) ? 0 : Math.PI / 2;
      const t = at(Z, ch.dining, cx, cz, ry); if (!t) return false;
      const C = dims(ch.chair); if (!C) return true;
      const long = Math.max(t.hx, t.hz), short = Math.min(t.hx, t.hz), alongTx = t.hx >= t.hz;
      const n = long > 0.9 ? 2 : 1;
      for (const sgn of [-1, 1]) for (let i = 0; i < n; i++) {
        const u = n === 1 ? 0 : (i - 0.5) * long;
        const dd = short + 0.18;
        const x = alongTx ? cx + u : cx + sgn * dd, z = alongTx ? cz + sgn * dd : cz + u;
        put(ch.chair, x, Z.fy, z, alongTx ? (sgn > 0 ? Math.PI : 0) : (sgn > 0 ? -Math.PI / 2 : Math.PI / 2), { li: Z.li });
      }
      ceilingLamp(Z, cx, cz, ch.lamp, 2);
      return true;
    };
    const plants = (Z, n = 2) => {
      const cs = shuffle([[Z.x0 + 0.45, Z.z0 + 0.45], [Z.x1 - 0.45, Z.z0 + 0.45], [Z.x0 + 0.45, Z.z1 - 0.45], [Z.x1 - 0.45, Z.z1 - 0.45]]);
      let k = 0; for (const [x, z] of cs) { if (k >= n) break; if (at(Z, k ? ch.plant2 : ch.plant, x, z, r() * 6)) k++; }
    };
    const center = (Z) => [(Z.x0 + Z.x1) / 2, (Z.z0 + Z.z1) / 2];

    const fill = (Z) => {
      const sides = zoneSides(Z);
      if (Z.type === 'living' || Z.type === 'studio' || Z.type === 'loft') {
        const lx = Z.x1 - Z.x0, lz = Z.z1 - Z.z0, long = Math.max(lx, lz);
        // split the room: lounge half and kitchen/dining half along the long axis
        const kFirst = r() < 0.5;
        const half = (k) => lx >= lz ? { ...Z, x0: k ? Z.x0 : Z.x0 + lx / 2, x1: k ? Z.x0 + lx / 2 : Z.x1, virt: [...(Z.virt || []), k ? 'e' : 'w'] } : { ...Z, z0: k ? Z.z0 : Z.z0 + lz / 2, z1: k ? Z.z0 + lz / 2 : Z.z1, virt: [...(Z.virt || []), k ? 'n' : 's'] };
        const K = long >= 6 ? half(kFirst) : Z, Lg = long >= 6 ? half(!kFirst) : Z;
        const kEnd = lx >= lz ? (kFirst ? 'w' : 'e') : (kFirst ? 's' : 'n');
        let bedArea = null;
        if (Z.type === 'loft') { // bed area in the third away from the door
          const third = (a) => lx >= lz ? { ...Z, x0: a ? Z.x0 : Z.x1 - lx / 3, x1: a ? Z.x0 + lx / 3 : Z.x1, virt: [a ? 'e' : 'w'] } : { ...Z, z0: a ? Z.z0 : Z.z1 - lz / 3, z1: a ? Z.z0 + lz / 3 : Z.z1, virt: [a ? 'n' : 's'] };
          bedArea = third(!kFirst);
        }
        // floors: tiles in the kitchen half of family houses and flats, one floor elsewhere
        if (long >= 6 && P.kind !== 'industrial' && P.kind !== 'tower') { floorOf(K, 'kfloor'); floorOf(Lg, 'floor'); } else floorOf(Z, 'floor');
        kitchen(K, [kEnd, ...sides], 0.5);
        const [kcx, kcz] = center(K);
        const din = long >= 6 && dining(K, lx >= lz ? kcx + (kFirst ? 0.5 : -0.5) : kcx, lx >= lz ? kcz : kcz + (kFirst ? 0.5 : -0.5));
        if (Z.type === 'loft') { // counter with bar stools
          const lounge2 = lounge(Lg, sides);
          if (bedArea) bedroom(bedArea, true);
          for (const n of ['dartboard', 'industrial_wall_lamp']) wallArt(Z, n, shuffle([...sides]), n === 'dartboard' ? 1.7 : 2.2, r());
          atWall(Z, 'steel_frame_shelves_03', shuffle([...sides]), r());
          atWall(Z, ch.storage, shuffle([...sides]), r());
          atWall(Z, 'boombox', shuffle([...sides]), r());
          // a loft is big: shelving, a workbench, crates and a second seating group in the middle
          atWall(Z, 'steel_frame_shelves_01', shuffle([...sides]), r());
          const wb = atWall(Z, 'metal_office_desk', shuffle([...sides]), r(), { k: 0.8 });
          if (wb) { put('desk_lamp_arm_01', wb.x - wb.nz * 0.4, Z.fy + wb.D.h, wb.z + wb.nx * 0.4, wb.ry, { col: false, li: Z.li }); at(Z, 'metal_stool_02', wb.x + wb.nx * (wb.D.d / 2 + 0.4), wb.z + wb.nz * (wb.D.d / 2 + 0.4), r() * 6); }
          const cr = atWall(Z, 'wooden_crate_01', shuffle([...sides]), r());
          if (cr) { put('wooden_crate_01', cr.x, Z.fy + cr.D.h, cr.z, cr.ry + 0.25, { col: false, li: Z.li }); at(Z, 'Barrel_01', cr.x - cr.nz * (cr.D.w + 0.2), cr.z + cr.nx * (cr.D.w + 0.2), r() * 6); }
          const [mx, mz] = center(Z), hz = lx >= lz;
          if (free(Z.li, { x0: mx - 1.8, x1: mx + 1.8, z0: mz - 1.5, z1: mz + 1.5 })) {
            rug(Z, mx, mz, hz ? 3.2 : 2.6, hz ? 2.6 : 3.2, 'rugB');
            at(Z, ch.coffee, mx, mz, hz ? 0 : Math.PI / 2);
            at(Z, ch.arm, hz ? mx - 1.2 : mx, hz ? mz : mz - 1.2, hz ? Math.PI / 2 : 0); at(Z, ch.arm, hz ? mx + 1.2 : mx, hz ? mz : mz + 1.2, hz ? -Math.PI / 2 : Math.PI);
          }
          plants(Z, 4);
          void lounge2; void Lg;
        } else {
          const lg = lounge(Lg, zoneSides(Lg).sort((a, b) => (a === kEnd) - (b === kEnd)));
          atWall(Lg, ch.storage, shuffle([...sides]), r());
          if (P.kind === 'house' && r() < 0.6) atWall(Lg, ch.extra, shuffle([...sides]), r());
          if (Z.type === 'studio') bedroom(Z, true);
          void lg;
        }
        plants(Lg, (Lg.x1 - Lg.x0) * (Lg.z1 - Lg.z0) > 16 ? 3 : 2);
        wallArt(K, 'wall_clock', shuffle([...sides]), 2.0, r());
        const [lcx, lcz] = center(Lg); ceilingLamp(Lg, lcx, lcz, ch.lamp, 1);
        if (long >= 6 && !din) ceilingLamp(K, kcx, kcz, ch.lamp, 2);
        if (Z.type === 'loft') { const [bx, bz] = center(bedArea); ceilingLamp(bedArea, bx, bz, ch.lamp, 3); }
      } else if (Z.type === 'bed') {
        floorOf(Z, 'floorB');
        bedroom(Z);
      } else if (Z.type === 'guest') {
        floorOf(Z, 'floor');
        bedroom(Z, false, 'old_bed_frame');
      } else if (Z.type === 'study') {
        floorOf(Z, 'floor');
        const desk = atWall(Z, 'metal_office_desk', shuffle([...sides]), r(), { k: 0.75 });
        if (desk) {
          put('desk_lamp_arm_01', desk.x - desk.nz * 0.4, Z.fy + desk.D.h, desk.z + desk.nx * 0.4, desk.ry, { col: false, li: Z.li });
          at(Z, 'modern_arm_chair_01', desk.x + desk.nx * (desk.D.d / 2 + 0.5), desk.z + desk.nz * (desk.D.d / 2 + 0.5), desk.ry + Math.PI, { k: 0.85 });
        }
        atWall(Z, 'wooden_bookshelf_worn', shuffle([...sides]), r());
        atWall(Z, ch.storage2, shuffle([...sides]), r());
        const [cx, cz] = center(Z);
        rug(Z, cx, cz, 2.2, 1.6, 'rugB');
        if (r() < 0.5) at(Z, ch.arm, cx, cz, r() * 6);
        plants(Z, 1);
        wallArt(Z, ch.art2, shuffle([...sides]), 1.6, r());
        ceilingLamp(Z, cx, cz, ch.lamp, 3);
      }
    };
    function bedroom(Z, noLamp = false, bedName = ch.bed) {
      const sides = zoneSides(Z);
      // bed head against a wall (prefer the side with the fewest windows), nightstands both sides
      const order = [...sides].sort((a, b) => ops[a].filter((o) => o.kind === 'window').length - ops[b].filter((o) => o.kind === 'window').length);
      const bed = atWall(Z, bedName, order, 0.5, { k: bedName === 'old_bed_frame' && bedName === ch.bed ? 1.15 : 1, float: true });
      if (bed) bed.side = order.find((s2) => Math.abs(Math.atan2(IN[s2][0], IN[s2][1]) - bed.ry) < 0.01);
      if (bed && bedName === 'old_bed_frame') { // the metal frame is bare: mattress, duvet and pillow
        const k = bed.D.sc, ax = Math.abs(bed.nx) > 0.5, hw = 0.43 * k, hl = 0.95 * k;
        const B = (kk, c0, c1, y0, y1, w) => { // c0..c1 along the bed from its centre (positive = towards the foot)
          const p0 = Math.min(c0, c1), p1 = Math.max(c0, c1), n = ax ? bed.nx : bed.nz;
          const ua = (ax ? bed.x : bed.z) + n * p0, ub = (ax ? bed.x : bed.z) + n * p1, u0 = Math.min(ua, ub), u1 = Math.max(ua, ub);
          if (ax) box(kk, u0, Z.fy + y0, bed.z - w, u1, Z.fy + y1, bed.z + w); else box(kk, bed.x - w, Z.fy + y0, u0, bed.x + w, Z.fy + y1, u1);
        };
        B('frame', -hl, hl, 0.32 * k, 0.47 * k, hw);
        B('rugB', -hl * 0.2, hl + 0.02, 0.47 * k, 0.52 * k, hw + 0.03);
        B('frame', -hl + 0.08, -hl + 0.45, 0.47 * k, 0.57 * k, hw - 0.08);
      }
      if (bed) {
        const ND = dims(ch.night);
        if (ND) for (const sgn of [-1, 1]) {
          const off = bed.D.w / 2 + ND.w / 2 + 0.06;
          const nx = bed.x + (bed.nx * (-bed.D.d / 2 + ND.d / 2)) + (-bed.nz) * off * sgn, nz = bed.z + (bed.nz * (-bed.D.d / 2 + ND.d / 2)) + bed.nx * off * sgn;
          const nt = at(Z, ch.night, nx, nz, bed.ry);
          if (nt?.seat) nt.seat.off = true; // a stool used as a nightstand is not a seat
          if (nt && sgn > 0 && r() < 0.7) put(ch.small2, nx, Z.fy + ND.h, nz, r() * 6, { col: false, li: Z.li });
        }
        const [cx, cz] = [bed.x + bed.nx * (bed.D.d / 2 + 0.3), bed.z + bed.nz * (bed.D.d / 2 + 0.3)];
        rug(Z, cx, cz, Math.abs(bed.nx) > 0.5 ? 1.2 : bed.D.w + 0.9, Math.abs(bed.nx) > 0.5 ? bed.D.w + 0.9 : 1.2, 'rugB');
        accentPanel(Z, bed.side);
        wallArt(Z, ch.art, [bed.side], 1.75);
        if (!bedSpot || Z.type === 'bed') bedSpot = { x: bed.x, z: bed.z, y: Z.fy };
      }
      atWall(Z, ch.storage2, shuffle([...sides]), r());
      atWall(Z, ch.storage, shuffle([...sides]), r());
      if (r() < 0.6) wallArt(Z, 'ornate_mirror_01', shuffle([...sides]), 1.5, r());
      if (r() < 0.5) atWall(Z, ch.arm, shuffle([...sides]), r());
      plants(Z, 1);
      if (!noLamp) { const [cx, cz] = center(Z); ceilingLamp(Z, cx, cz, ch.lamp, 2); }
    }
    let bedSpot = null;
    for (const Z of zones) fill(Z);
    // accent wall in the lounge (behind the sofa if possible)
    const liv = zones.find((z) => z.type === 'living' || z.type === 'studio');
    if (liv) { for (const s of shuffle([...SIDES])) if (accentPanel(liv, s)) break; }
    // the industrial loft is brick all round already; towers: stone wall by the lift

    // ---- meshes
    for (const [k, b] of Object.entries(GB)) {
      if (b.empty) continue;
      const m = new THREE.Mesh(b.build(), M[k]);
      m.castShadow = k !== 'glass'; m.receiveShadow = k !== 'glass';
      if (k === 'glass') m.renderOrder = 5;
      m.matrixAutoUpdate = false; m.updateMatrix();
      group.add(m);
    }
    // compile shaders before the flat appears (no hitch when stepping in)
    const rr = e.renderer;
    e.scene.add(group);
    group.visible = false;
    try { if (rr.compileAsync) await Promise.race([rr.compileAsync(group, e.camera, e.scene), new Promise((res) => setTimeout(res, 6000))]); } catch { /* optional */ }
    group.visible = true;
    lamps.sort((a, b) => a.prio - b.prio);
    // spawn point: inside the exit door
    const ex = exit || { x: (inner.x0 + inner.x1) / 2, z: (inner.z0 + inner.z1) / 2, y: levels[0].fy, nx: 0, nz: 1 };
    const spawn = { x: ex.x + ex.nx * 0.9, y: ex.y + 0.05, z: ex.z + ex.nz * 0.9, h: Math.atan2(ex.nx, ex.nz) };
    return { lot, plan: P, group, colliders, mats, room, lamps, uses: { sets, models: nameArr }, exit: ex, spawn, bed: bedSpot, seats: seats.filter((q) => !q.off), stoves, debug: { zones: zones.map((z) => ({ type: z.type, li: z.li, x0: +z.x0.toFixed(2), x1: +z.x1.toFixed(2), z0: +z.z0.toFixed(2), z1: +z.z1.toFixed(2) })), partitions: partitions.map((q) => ({ axis: q.axis, c: +q.c.toFixed(2), door: q.door })) }, bounds: { x0: U.x0 - 0.5, x1: U.x1 + 0.5, z0: U.z0 - 0.5, z1: U.z1 + 0.5, y0: yBot - 1, y1: yTop + 1 } };
  }

  _use(k) { this.refs.set(k, (this.refs.get(k) || 0) + 1); }
  /** true when nothing uses it any more */
  _unuse(k) { const n = (this.refs.get(k) || 1) - 1; if (n > 0) { this.refs.set(k, n); return false; } this.refs.delete(k); return true; }

  /** Removes an interior (meshes, materials, colliders). On tablets/phones its textures and models are freed as well. */
  dispose(cur) {
    if (!cur) return;
    cur.group.removeFromParent();
    // GPU resources are freed once no shader compile is running (three's compileAsync polls the programs of every
    // material it compiles and throws if one was disposed meanwhile, which would leave that compile hanging)
    const geos = []; cur.group.traverse((o) => { if (o.isMesh && cur.mats.includes(o.material)) geos.push(o.geometry); }); // merged shells (model clones share the cached geometry)
    const mats = cur.mats.slice(), rr = this.game.engine.renderer, t0 = performance.now();
    const free = () => {
      if ((rr.__compiling || 0) > 0 && performance.now() - t0 < 20000) { setTimeout(free, 400); return; }
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      // tablets/phones: textures and furniture of this house leave the video memory too (otherwise every visited house
      // adds its sets and models until iOS resets the graphics)
      if (cur.uses && this.game.settings?.mobile) {
        const A = this.game.assets;
        for (const n of cur.uses.sets) if (this._unuse('s:' + n)) A.evictPbr(n, this._texDir(n));
        for (const n of cur.uses.models) if (this._unuse('m:' + n)) A.evictModel(`props/${n}.glb`);
      } else if (cur.uses) { for (const n of cur.uses.sets) this._unuse('s:' + n); for (const n of cur.uses.models) this._unuse('m:' + n); }
    };
    free();
    const ph = this.game.physics;
    if (ph) for (const c of cur.colliders) ph.world.removeCollider(c, true);
    cur.colliders.length = 0;
  }
}
