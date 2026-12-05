import { N_ROADS, ROAD_HALF, CITY_MIN, CITY_MAX, BEACH, BAY, roadPos } from '../world/CityLayout.js';
import { RUNWAY } from '../world/Airport.js';
import { NORTH, BRIDGES, ROADS, terrainHeight } from '../world/NorthHills.js';
import { BASE, BASE_RUNWAY, mapShapes } from '../world/MilitaryBase.js';

// covers the whole drivable world incl. the suburbs, the airport and the North Hills (square: 4000 m)
const WORLD = { x0: -2000, x1: 2000, z0: -2200, z1: 1800 };
const RES = (/iPhone|iPad|Android|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1) ? 1536 : 2560; // smaller on tablets/phones (memory)

/** Pre-rendered city map with a rotating radar and a full-screen map. */
export class Minimap {
  constructor(container, layout, footprints) {
    this.layout = layout;
    this.base = document.createElement('canvas'); this.base.width = this.base.height = RES;
    this._render(footprints);
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = 320;
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.blips = [];
  }

  w2m(x, z) { return [(x - WORLD.x0) / (WORLD.x1 - WORLD.x0) * RES, (z - WORLD.z0) / (WORLD.z1 - WORLD.z0) * RES]; }

  _render(footprints) {
    const g = this.base.getContext('2d');
    const s = RES / (WORLD.x1 - WORLD.x0);
    g.fillStyle = '#163345'; g.fillRect(0, 0, RES, RES); // water
    // land
    g.fillStyle = '#2c3b2a';
    let [a, b] = this.w2m(-3000, BAY.wallZ); g.fillRect(0, b, this.w2m(BEACH.promenadeEnd, 0)[0], RES);
    // beach
    g.fillStyle = '#c9b48a'; [a, b] = this.w2m(BEACH.promenadeEnd, -1400); g.fillRect(a, b, (680 - BEACH.promenadeEnd) * s, RES - b);
    // North Hills (shaded by height) and the Bay Bridge with the hill road
    for (let x = Math.max(NORTH.x0, WORLD.x0); x < NORTH.x1; x += 10) for (let z = NORTH.z0; z < NORTH.z1; z += 10) {
      const h = terrainHeight(x + 5, z + 5); if (h < 0) continue;
      const k = Math.min(1, h / 90); g.fillStyle = h < 2.5 ? '#b9a67d' : `rgb(${44 + k * 40 | 0},${62 + k * 40 | 0},${42 + k * 22 | 0})`;
      const [mx, mz] = this.w2m(x, z); g.fillRect(mx, mz, 10 * s + 0.6, 10 * s + 0.6);
    }
    g.fillStyle = '#9aa3ad';
    for (const r of ROADS) {
      const lo = Math.min(r.a, r.b) - 7, len = Math.abs(r.b - r.a) + 14;
      const [x, z] = r.dir === 'z' ? this.w2m(r.c - 7, lo) : this.w2m(lo, r.c - 7);
      if (r.dir === 'z') g.fillRect(x, z, 14 * s, len * s); else g.fillRect(x, z, len * s, 14 * s);
    }
    g.fillStyle = '#dfe4ea';
    for (const b of BRIDGES) { const [bx, bz] = this.w2m(b.x - b.width / 2, b.z1); g.fillRect(bx, bz, b.width * s, (b.z0 - b.z1) * s); }
    // suburb streets (continuation of the city grid to the west and south)
    g.fillStyle = '#7d858e';
    for (let k = -11; k <= 22; k++) {
      const p = CITY_MIN + k * 110;
      let [x, z] = this.w2m(-1760, p - 6); if (p > BAY.wallZ && p < 1760) g.fillRect(x, z, (CITY_MIN + 40 + 1760) * s, 12 * s);   // west, E-W
      [x, z] = this.w2m(p - 6, BAY.wallZ); if (p < CITY_MIN - 40 && p > -1760) g.fillRect(x, z, 12 * s, (1760 - BAY.wallZ) * s); // west, N-S
      [x, z] = this.w2m(p - 6, CITY_MAX + 40); if (p > CITY_MIN - 40 && p < 600) g.fillRect(x, z, 12 * s, (1760 - CITY_MAX - 40) * s); // south, N-S
      [x, z] = this.w2m(CITY_MIN - 40, p - 6); if (p > CITY_MAX + 40 && p < 1760) g.fillRect(x, z, (640 - CITY_MIN) * s, 12 * s);        // south, E-W
    }
    // airport runway
    { g.fillStyle = '#5c6168'; const [x, z] = this.w2m(RUNWAY.x - RUNWAY.w / 2 - 10, RUNWAY.z0); g.fillRect(x, z, (RUNWAY.w + 20) * s, (RUNWAY.z1 - RUNWAY.z0) * s);
      g.fillStyle = '#fff'; const [cx] = this.w2m(RUNWAY.x, 0); for (let zz = RUNWAY.z0 + 40; zz < RUNWAY.z1 - 40; zz += 60) { const [, mz] = this.w2m(0, zz); g.fillRect(cx - 1, mz, 2, 25 * s); } }
    // Fort Solana (military base): compound, airstrip, buildings and the red restricted-zone border
    for (const r of mapShapes()) { g.fillStyle = r.c; const [x0, z0] = this.w2m(r.x0, r.z0), [x1, z1] = this.w2m(r.x1, r.z1); g.fillRect(x0, z0, x1 - x0, z1 - z0); }
    { g.fillStyle = '#fff'; const [cx] = this.w2m(BASE_RUNWAY.x, 0); for (let zz = BASE_RUNWAY.z0 + 30; zz < BASE_RUNWAY.z1 - 30; zz += 40) { const [, mz] = this.w2m(0, zz); g.fillRect(cx - 0.8, mz, 1.6, 16 * s); }
      const [x0, z0] = this.w2m(BASE.x0, BASE.z0), [x1, z1] = this.w2m(BASE.x1, BASE.z1);
      g.strokeStyle = '#ff3b3b'; g.lineWidth = Math.max(2, 4 * s); g.setLineDash([10 * s * 2, 6 * s * 2]); g.strokeRect(x0, z0, x1 - x0, z1 - z0); g.setLineDash([]); }
    // city blocks
    for (const bl of this.layout.blocks) {
      const [x0, z0] = this.w2m(bl.x0, bl.z0), [x1, z1] = this.w2m(bl.x1, bl.z1);
      g.fillStyle = bl.district === 'park' ? '#2f5a33' : bl.district === 'residential' ? '#3b4a3a' : '#4a4d55';
      g.fillRect(x0, z0, x1 - x0, z1 - z0);
    }
    // roads
    g.fillStyle = '#9aa3ad';
    for (let i = 0; i < N_ROADS; i++) {
      const p = roadPos(i);
      let [x, z] = this.w2m(p - ROAD_HALF, CITY_MIN - ROAD_HALF); g.fillRect(x, z, ROAD_HALF * 2 * s, (CITY_MAX - CITY_MIN + ROAD_HALF * 2) * s);
      [x, z] = this.w2m(CITY_MIN - ROAD_HALF, p - ROAD_HALF); g.fillRect(x, z, (CITY_MAX - CITY_MIN + ROAD_HALF * 2) * s, ROAD_HALF * 2 * s);
    }
    // buildings
    g.fillStyle = 'rgba(28,30,38,0.9)';
    for (const f of footprints) { const [x0, z0] = this.w2m(f.x0, f.z0), [x1, z1] = this.w2m(f.x1, f.z1); g.fillRect(x0, z0, x1 - x0, z1 - z0); }
  }

  /** Blip list: {x, z, color, size, shape:'dot'|'square'|'star', edge:true (clamp to edge)} */
  setBlips(b) { this.blips = b; }

  draw(px, pz, heading, camYaw, zoom = 1, gpsPath = null) {
    const c = this.ctx, W = this.canvas.width;
    const scale = 1.297 * zoom * RES / (WORLD.x1 - WORLD.x0); // map px per screen px (1.3 m per screen px, as before)
    c.save();
    c.fillStyle = '#163345'; c.fillRect(0, 0, W, W);
    c.translate(W / 2, W / 2);
    c.rotate(camYaw + Math.PI); // map rotates with the camera ("up" = view direction)
    const [mx, mz] = this.w2m(px, pz);
    const span = W * scale;
    c.drawImage(this.base, mx - span / 2, mz - span / 2, span, span, -W / 2, -W / 2, W, W);
    const toScreen = (x, z) => { const [bx, bz] = this.w2m(x, z); return [(bx - mx) / scale, (bz - mz) / scale]; };
    if (gpsPath && gpsPath.length > 1) {
      c.strokeStyle = '#ff3d8b'; c.lineWidth = 5; c.lineJoin = 'round'; c.beginPath();
      gpsPath.forEach(([x, z], i) => { const [sx, sz] = toScreen(x, z); if (i) c.lineTo(sx, sz); else c.moveTo(sx, sz); });
      c.stroke();
    }
    c.restore();
    // blips (unrotated shapes, rotated positions)
    const cos = Math.cos(camYaw + Math.PI), sin = Math.sin(camYaw + Math.PI);
    for (const b of this.blips) {
      let [sx, sz] = toScreen(b.x, b.z);
      let rx = sx * cos - sz * sin, rz = sx * sin + sz * cos;
      const r = Math.hypot(rx, rz), lim = W / 2 - 12;
      if (r > lim) { if (!b.edge) continue; rx *= lim / r; rz *= lim / r; }
      c.fillStyle = b.color; c.strokeStyle = '#000'; c.lineWidth = 2;
      const x = W / 2 + rx, y = W / 2 + rz, s = b.size || 7;
      c.beginPath();
      if (b.shape === 'square') c.rect(x - s, y - s, s * 2, s * 2); else c.arc(x, y, s, 0, Math.PI * 2);
      c.fill(); c.stroke();
      if (b.label) { c.fillStyle = '#fff'; c.font = 'bold 12px Inter, sans-serif'; c.textAlign = 'center'; c.fillText(b.label, x, y + 4); }
    }
    // player arrow
    c.save(); c.translate(W / 2, W / 2); c.rotate(-(heading - camYaw));
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -11); c.lineTo(8, 9); c.lineTo(0, 4); c.lineTo(-8, 9); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // north marker
    const R = W / 2 - 14, nx = W / 2 - Math.sin(camYaw) * R, ny = W / 2 + Math.cos(camYaw) * R;
    c.fillStyle = '#ff3d8b'; c.font = 'bold 14px Inter, sans-serif'; c.textAlign = 'center'; c.fillText('N', nx, ny + 5);
  }

  /** Full map rendering into a target canvas. */
  drawFull(target, px, pz, heading) {
    const c = target.getContext('2d'); const W = target.width, H = target.height;
    c.fillStyle = '#163345'; c.fillRect(0, 0, W, H);
    const s = Math.min(W, H) / RES * 1.05; // whole world incl. the North Hills
    const ox = (W - RES * s) / 2, oy = (H - RES * s) / 2;
    c.drawImage(this.base, ox, oy, RES * s, RES * s);
    const toS = (x, z) => { const [mx, mz] = this.w2m(x, z); return [ox + mx * s, oy + mz * s]; };
    for (const b of this.blips) { const [x, y] = toS(b.x, b.z); c.fillStyle = b.color; c.strokeStyle = '#000'; c.lineWidth = 2; c.beginPath(); if (b.shape === 'square') c.rect(x - 7, y - 7, 14, 14); else c.arc(x, y, 7, 0, 7); c.fill(); c.stroke(); if (b.name) { c.fillStyle = '#fff'; c.font = '600 13px Inter'; c.fillText(b.name, x + 11, y + 4); } }
    const [x, y] = toS(px, pz);
    c.save(); c.translate(x, y); c.rotate(Math.PI - heading); c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.fill(); c.stroke(); c.restore();
    // district labels
    c.fillStyle = 'rgba(255,255,255,.7)'; c.font = '700 15px Inter'; c.textAlign = 'center';
    const lbl = (t, wx, wz) => { const [lx, ly] = toS(wx, wz); c.fillText(t, lx, ly); };
    lbl('DOWNTOWN', 0, -380); lbl('OCEAN DRIVE', 560, 0); lbl('SOLANA BEACH', 640, 300); lbl('LITTLE PALMS', -250, 420); lbl('MIDTOWN', 150, 80); lbl('PORT DISTRICT', -440, -440); lbl('BAYSIDE', -100, -640);
    lbl('NORTH HILLS', -420, -1640); lbl('AIRPORT', -1300, 650); lbl('LOOKOUT', 0, -2030);
    c.fillStyle = 'rgba(255,120,120,.9)'; lbl('FORT SOLANA', (BASE.x0 + BASE.x1) / 2, BASE.z0 - 18); c.font = '600 11px Inter'; lbl('Militärbasis · Sperrzone', (BASE.x0 + BASE.x1) / 2, BASE.z0 - 4); c.font = '700 15px Inter'; c.fillStyle = 'rgba(255,255,255,.7)';
    c.font = '700 12px Inter'; c.textAlign = 'left'; lbl('BAY BRIDGE', 22, -950); lbl('HARBOR ARCH', -858, -950);
    c.textAlign = 'left';
  }
}
