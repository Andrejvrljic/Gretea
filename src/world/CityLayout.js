import { rng } from '../core/utils.js';

/**
 * Pure data description of "Port Solana": a grid city on a peninsula corner.
 * East = Atlantic beach (+X), North = bay (-Z). Units: metres.
 */
export const N_ROADS = 11;
export const SPACING = 110;
export const ROAD_HALF = 8;          // 4 lanes of 3.6 m + margins
export const LANE_W = 3.6;
export const SIDEWALK = 4.5;
export const CURB_H = 0.15;
export const CITY_MIN = -(N_ROADS - 1) / 2 * SPACING;  // -550
export const CITY_MAX = (N_ROADS - 1) / 2 * SPACING;   //  550
export const CITY_EDGE = CITY_MAX + ROAD_HALF + SIDEWALK; // 562.5
export const BEACH = { promenadeEnd: 592, shoreX: 680, sandEnd: 820 };
export const BAY = { wallZ: -572, waterY: -0.6, westX: -1000 }; // westX: west shore (land beyond it)
export const SEA_LEVEL = -0.6;
export const PIER = { x0: 624, x1: 850, z: 140, w: 4, y: 0.6, rampEnd: 640 }; // submarine jetty off Solana Beach (gameplay/Submarines.js)
export const BEACH_BAR = { x0: 606, x1: 624, z0: -2, z1: 10 }; // deck of the beach bar (kept free of palms)
export const WORLD_BOUNDS = { minX: -660, maxX: 900, minZ: -900, maxZ: 660 };

export const roadPos = (i) => CITY_MIN + i * SPACING;

export const DISTRICT = { DOWNTOWN: 'downtown', MIDTOWN: 'midtown', BEACH: 'beachfront', RESIDENTIAL: 'residential', PARK: 'park', PARKING: 'parking', INDUSTRIAL: 'industrial' };

export const DISTRICT_NAMES = {
  downtown: 'Downtown Solana', midtown: 'Midtown', beachfront: 'Ocean Drive', residential: 'Little Palms',
  park: 'Bayfront Park', parking: 'Midtown', industrial: 'Port District',
};

export class CityLayout {
  constructor(seed = 1337) {
    this.seed = seed;
    const r = rng(seed);
    this.blocks = [];
    for (let bj = 0; bj < N_ROADS - 1; bj++) {
      for (let bi = 0; bi < N_ROADS - 1; bi++) {
        const x0 = roadPos(bi) + ROAD_HALF, x1 = roadPos(bi + 1) - ROAD_HALF;
        const z0 = roadPos(bj) + ROAD_HALF, z1 = roadPos(bj + 1) - ROAD_HALF;
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        let d = DISTRICT.MIDTOWN;
        const dd = Math.hypot(bi - 5.0, bj - 1.6);
        if (bi === 9) d = DISTRICT.BEACH;
        else if (dd < 2.6) d = DISTRICT.DOWNTOWN;
        else if (bj >= 7 || bi <= 1) d = DISTRICT.RESIDENTIAL;
        else if (bj >= 4 && bi >= 6 && bi <= 8 && bj <= 6 && r() < 0.25) d = DISTRICT.PARKING;
        if ((bi === 7 && bj === 5) || (bi === 2 && bj === 4) || (bi === 4 && bj === 8) || (bi === 8 && bj === 0)) d = DISTRICT.PARK;
        if (bi <= 1 && bj <= 2) d = DISTRICT.INDUSTRIAL;
        this.blocks.push({ bi, bj, x0, x1, z0, z1, cx, cz, district: d, downtownness: Math.max(0, 1 - dd / 3) });
      }
    }
    this._buildLaneGraph();
    this._buildSidewalkGraph();
  }

  blockAt(x, z) {
    const bi = Math.floor((x - CITY_MIN) / SPACING), bj = Math.floor((z - CITY_MIN) / SPACING);
    if (bi < 0 || bj < 0 || bi >= N_ROADS - 1 || bj >= N_ROADS - 1) return null;
    return this.blocks[bj * (N_ROADS - 1) + bi];
  }

  districtAt(x, z) {
    if (x > -1440 && x < -1080 && z > -1320 && z < -630) return 'Fort Solana · Sperrzone'; // = MilitaryBase.BASE
    if (z < -1250 || (z < BAY.wallZ && x < BAY.westX)) return 'North Hills';
    if (z < BAY.wallZ - 2 && Math.abs(x) < 14) return 'Bay Bridge';
    if (z < BAY.wallZ - 2 && Math.abs(x + 880) < 13) return 'Harbor Arch Bridge';
    if (x > -1460 && x < -1100 && z > -420 && z < 1720) return 'Airport';
    if (x > CITY_EDGE + 25) return 'Solana Beach';
    if (x > CITY_MAX - 2 && z > -CITY_EDGE && z < CITY_EDGE) return 'Ocean Drive';
    if (z < -CITY_EDGE) return 'Bayside';
    const b = this.blockAt(x, z);
    return b ? DISTRICT_NAMES[b.district] : 'Outskirts';
  }

  /** True if (x,z) lies on a road surface (including intersections). */
  isOnRoad(x, z) {
    if (x < CITY_MIN - ROAD_HALF || x > CITY_MAX + ROAD_HALF || z < CITY_MIN - ROAD_HALF || z > CITY_MAX + ROAD_HALF) return false;
    const fx = ((x - CITY_MIN) % SPACING + SPACING) % SPACING, fz = ((z - CITY_MIN) % SPACING + SPACING) % SPACING;
    return fx < ROAD_HALF || fx > SPACING - ROAD_HALF || fz < ROAD_HALF || fz > SPACING - ROAD_HALF;
  }

  /**
   * Lane graph for traffic. Nodes are lane endpoints at intersections.
   * A "lane segment" runs between two intersections in one direction, lane index 0 (inner) or 1 (outer).
   * Directions: 0=+X (east), 1=+Z (south), 2=-X (west), 3=-Z (north).
   */
  _buildLaneGraph() {
    const segs = [];
    const STOP = ROAD_HALF + 4.2; // stop line distance from intersection centre
    for (let j = 0; j < N_ROADS; j++) {
      for (let i = 0; i < N_ROADS - 1; i++) {
        // horizontal road (along X) at z = roadPos(j)
        const z = roadPos(j), xa = roadPos(i), xb = roadPos(i + 1);
        for (let lane = 0; lane < 2; lane++) {
          const off = (lane + 0.5) * LANE_W;
          segs.push({ dir: 0, lane, ix0: i, iz0: j, ix1: i + 1, iz1: j, a: [xa + STOP, z + off], b: [xb - STOP, z + off] });
          segs.push({ dir: 2, lane, ix0: i + 1, iz0: j, ix1: i, iz1: j, a: [xb - STOP, z - off], b: [xa + STOP, z - off] });
        }
      }
    }
    for (let i = 0; i < N_ROADS; i++) {
      for (let j = 0; j < N_ROADS - 1; j++) {
        const x = roadPos(i), za = roadPos(j), zb = roadPos(j + 1);
        for (let lane = 0; lane < 2; lane++) {
          const off = (lane + 0.5) * LANE_W;
          // southbound (+Z): right side is -X ; northbound (-Z): right side is +X
          segs.push({ dir: 1, lane, ix0: i, iz0: j, ix1: i, iz1: j + 1, a: [x - off, za + STOP], b: [x - off, zb - STOP] });
          segs.push({ dir: 3, lane, ix0: i, iz0: j + 1, ix1: i, iz1: j, a: [x + off, zb - STOP], b: [x + off, za + STOP] });
        }
      }
    }
    segs.forEach((s, id) => { s.id = id; s.len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]); });
    // outgoing index by intersection + direction
    const out = new Map();
    for (const s of segs) {
      const k = s.ix0 + ',' + s.iz0;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(s);
    }
    this.lanes = segs;
    this.lanesFrom = out;
  }

  /** Candidate next segments after reaching the end of seg (straight / left / right turns). */
  nextLanes(seg) {
    const list = this.lanesFrom.get(seg.ix1 + ',' + seg.iz1) || [];
    const res = [];
    for (const s of list) {
      const turn = (s.dir - seg.dir + 4) % 4; // 0 straight, 1 right, 3 left, 2 u-turn
      if (turn === 2) continue;
      // inner lane (0) turns left or goes straight, outer lane (1) turns right or goes straight
      if (turn === 0 && s.lane !== seg.lane) continue;
      if (turn === 1 && (seg.lane !== 1 || s.lane !== 1)) continue;
      if (turn === 3 && (seg.lane !== 0 || s.lane !== 0)) continue;
      res.push({ seg: s, turn });
    }
    return res;
  }

  /** Sidewalk loops around each block (pedestrian paths). */
  _buildSidewalkGraph() {
    this.walkLoops = this.blocks.map((b) => {
      const inset = 2.0; // metres from the curb
      const x0 = b.x0 + inset, x1 = b.x1 - inset, z0 = b.z0 + inset, z1 = b.z1 - inset;
      return { block: b, pts: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] };
    });
  }

  intersectionPos(i, j) { return [roadPos(i), roadPos(j)]; }

  /** Nearest lane segment to a point (used to spawn traffic and to place the player on roads). */
  nearestLane(x, z) {
    let best = null, bd = Infinity;
    for (const s of this.lanes) {
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      let t = ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / (s.len * s.len);
      t = Math.max(0, Math.min(1, t));
      const px = s.a[0] + dx * t, pz = s.a[1] + dz * t;
      const d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < bd) { bd = d; best = { seg: s, t, x: px, z: pz, dist: Math.sqrt(d) }; }
    }
    return best;
  }
}
