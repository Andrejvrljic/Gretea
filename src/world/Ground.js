import * as THREE from 'three';
import { GeoBuilder } from '../core/GeoBuilder.js';
import { makeCanvas, canvasTexture, rng } from '../core/utils.js';
import { seabedCollider } from './Seabed.js';
import { DISTRICT, ROAD_HALF, SIDEWALK, CURB_H, N_ROADS, CITY_MIN, CITY_MAX, CITY_EDGE, BEACH, BAY, roadPos, LANE_W } from './CityLayout.js';

const FAR = 3200;

export function beachHeight(x) {
  // dry sand gently falls from the promenade, the swash zone is steeper, then the sea floor drops off
  const P = BEACH.promenadeEnd;
  if (x <= P) return CURB_H;
  if (x <= 660) { const t = (x - P) / (660 - P); return CURB_H + (-0.25 - CURB_H) * t; }
  if (x <= 700) { const t = (x - 660) / 40; return -0.25 - 1.45 * t; }
  const t = Math.min(1, (x - 700) / (BEACH.sandEnd - 700)); return -1.7 - 4.3 * t;
}

function wornTexture() {
  const c = makeCanvas(256, 256), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let i = 0; i < 2600; i++) { const v = 150 + r() * 105; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * 256, r() * 256, 1 + r() * 4, 1 + r() * 2); }
  return canvasTexture(c, { repeat: true });
}

export function buildGround(layout, mats, engine) {
  const group = new THREE.Group(); group.name = 'ground';
  const colliders = []; // {type:'box', x,y,z,hx,hy,hz} or {type:'trimesh', vertices, indices}

  // --- asphalt for the whole road network (blocks sit on top as raised slabs)
  const E = CITY_MAX + ROAD_HALF;
  const asphalt = new GeoBuilder();
  asphalt.rectUp(-E, -E, E, E, 0, 4);
  // --- sidewalks + lots
  const side = new GeoBuilder(), curb = new GeoBuilder(), plaza = new GeoBuilder(), grass = new GeoBuilder();
  const lotParking = new GeoBuilder();
  const slab = (x0, z0, x1, z1, inset, lotBuilder) => {
    const y = CURB_H;
    // ring
    side.rectUp(x0, z0, x1, z0 + inset, y, 3); side.rectUp(x0, z1 - inset, x1, z1, y, 3);
    side.rectUp(x0, z0 + inset, x0 + inset, z1 - inset, y, 3); side.rectUp(x1 - inset, z0 + inset, x1, z1 - inset, y, 3);
    if (lotBuilder) lotBuilder.rectUp(x0 + inset, z0 + inset, x1 - inset, z1 - inset, y, lotBuilder === grass ? 5 : 3);
    // curb faces
    curb.box(x0, 0, z0, x1, y, z1, { tile: 1, top: false });
    colliders.push({ type: 'box', x: (x0 + x1) / 2, y: y / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: y / 2, hz: (z1 - z0) / 2, tag: 'curb' });
  };
  for (const b of layout.blocks) {
    const lot = b.district === DISTRICT.PARK || b.district === DISTRICT.RESIDENTIAL ? grass : b.district === DISTRICT.PARKING ? lotParking : plaza;
    slab(b.x0, b.z0, b.x1, b.z1, SIDEWALK, lot);
  }
  // perimeter sidewalks (outer side of the edge roads)
  const P0 = CITY_MIN - ROAD_HALF - SIDEWALK, P1 = CITY_MAX + ROAD_HALF + SIDEWALK;
  const strip = (x0, z0, x1, z1) => { side.rectUp(x0, z0, x1, z1, CURB_H, 3); curb.box(x0, 0, z0, x1, CURB_H, z1, { top: false }); colliders.push({ type: 'box', x: (x0 + x1) / 2, y: CURB_H / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: CURB_H / 2, hz: (z1 - z0) / 2, tag: 'curb' }); };
  strip(P0, P0, -E, P1);           // west
  strip(E, P0, P1, P1);            // east (Ocean Drive beach side)
  strip(-E, P0, E, -E);            // north
  strip(-E, E, E, P1);             // south

  // --- north bay promenade + sea wall
  side.rectUp(P0, BAY.wallZ, BEACH.promenadeEnd, P0, CURB_H, 3);
  colliders.push({ type: 'box', x: (P0 + BEACH.promenadeEnd) / 2, y: (CURB_H - 4) / 2, z: (BAY.wallZ + P0) / 2, hx: (BEACH.promenadeEnd - P0) / 2, hy: (CURB_H + 4) / 2, hz: (P0 - BAY.wallZ) / 2 });
  const wall = new GeoBuilder();
  wall.quad([BEACH.promenadeEnd, -4, BAY.wallZ], [BAY.westX, -4, BAY.wallZ], [BAY.westX, CURB_H, BAY.wallZ], [BEACH.promenadeEnd, CURB_H, BAY.wallZ], [0, 0, -1], [[0, 0], [(BEACH.promenadeEnd - BAY.westX) / 3, 0], [(BEACH.promenadeEnd - BAY.westX) / 3, 1.4], [0, 1.4]]); // west of westX the land continues (North Hills terrain)

  // --- beach promenade park (east of Ocean Drive): grass with a walkway
  grass.rectUp(P1, BAY.wallZ, BEACH.promenadeEnd - 8, FAR, CURB_H, 5);
  side.rectUp(BEACH.promenadeEnd - 8, BAY.wallZ, BEACH.promenadeEnd, FAR, CURB_H, 3);
  colliders.push({ type: 'box', x: (P1 + BEACH.promenadeEnd) / 2, y: CURB_H / 2 - 2, z: (BAY.wallZ + FAR) / 2, hx: (BEACH.promenadeEnd - P1) / 2, hy: CURB_H / 2 + 2, hz: (FAR - BAY.wallZ) / 2 });

  // --- outskirts streets (visual continuation of the grid)
  for (let k = -6; k <= 15; k++) {
    const p = CITY_MIN + k * 110;
    if (p < -1750 || p > 1750) continue;
    if (p - 6 > BAY.wallZ) asphalt.rectUp(-1750, p - 6, P0 - 40, p + 6, 0.02, 4); // west suburbs, E-W streets (none in the bay)
    if (p < P0 - 40) asphalt.rectUp(p - 6, BAY.wallZ, p + 6, 1750, 0.02, 4); // west suburbs, N-S streets
    if (p > P0 && p < 600) asphalt.rectUp(p - 6, P1 + 40, p + 6, 1750, 0.02, 4); // south suburbs N-S
    if (p > P1 + 40) asphalt.rectUp(P0, p - 6, 600, p + 6, 0.02, 4);    // south suburbs E-W
  }
  // --- outskirts land (west and south of the city)
  grass.rectUp(-FAR, BAY.wallZ, P0, FAR, 0, 5);
  grass.rectUp(P0, P1, P1, FAR, 0, 5);
  colliders.push({ type: 'box', x: (-FAR + BEACH.promenadeEnd) / 2, y: -2, z: (BAY.wallZ + FAR) / 2, hx: (BEACH.promenadeEnd + FAR) / 2, hy: 2, hz: (FAR - BAY.wallZ) / 2, tag: 'ground' });

  // --- beach (heightfield strip, also extends north past the sea wall as a sand spit)
  const sand = new GeoBuilder();
  const xs = []; for (let x = BEACH.promenadeEnd; x <= BEACH.sandEnd + 0.01; x += 4) xs.push(x);
  const z0 = -1400, z1 = FAR, zStep = 40;
  const tv = [], ti = []; let vi = 0;
  for (let z = z0; z < z1; z += zStep) {
    for (let k = 0; k < xs.length - 1; k++) {
      const xa = xs[k], xb = xs[k + 1], ya = beachHeight(xa), yb = beachHeight(xb);
      const n = new THREE.Vector3(-(yb - ya), xb - xa, 0).normalize();
      sand.quad([xa, ya, z + zStep], [xb, yb, z + zStep], [xb, yb, z], [xa, ya, z], [n.x, n.y, n.z],
        [[xa / 6, -(z + zStep) / 6], [xb / 6, -(z + zStep) / 6], [xb / 6, -z / 6], [xa / 6, -z / 6]]);
    }
  }
  // physics trimesh for the beach (coarser)
  const pxs = [BEACH.promenadeEnd, 610, 630, 660, 670, 680, 690, 700, 760, BEACH.sandEnd];
  const pz = [z0, -600, 0, 600, z1];
  for (const z of pz) for (const x of pxs) { tv.push(x, beachHeight(x), z); vi++; }
  const W = pxs.length;
  for (let j = 0; j < pz.length - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    ti.push(a, c, b, b, c, d);
  }
  colliders.push({ type: 'trimesh', vertices: new Float32Array(tv), indices: new Uint32Array(ti), tag: 'sand' });
  // sea floor
  // open sea east of the beach: deep floor (Seabed.js), the bay keeps its shallow floor
  { const sb = seabedCollider(); colliders.push({ type: 'trimesh', vertices: sb.vertices, indices: sb.indices, tag: 'seabed' }); }
  colliders.push({ type: 'box', x: -1340, y: -6.5, z: -2000, hx: 2160, hy: 1, hz: 1400 }); // bay floor (ends where the deep sea begins)

  // --- road markings
  const marks = new GeoBuilder({ color: true });
  const WHITE = [0.92, 0.92, 0.9], YEL = [0.95, 0.72, 0.12];
  const Y = 0.012;
  const lineX = (xa, xb, z, w, col) => marks.rectUp(xa, z - w / 2, xb, z + w / 2, Y, 2, col);
  const lineZ = (za, zb, x, w, col) => marks.rectUp(x - w / 2, za, x + w / 2, zb, Y, 2, col);
  const dashedX = (xa, xb, z, w, col) => { for (let x = xa; x < xb - 3; x += 9) lineX(x, Math.min(x + 3, xb), z, w, col); };
  const dashedZ = (za, zb, x, w, col) => { for (let z = za; z < zb - 3; z += 9) lineZ(z, Math.min(z + 3, zb), x, w, col); };
  const STOP = ROAD_HALF + 4.2;
  for (let j = 0; j < N_ROADS; j++) for (let i = 0; i < N_ROADS - 1; i++) {
    const z = roadPos(j), xa = roadPos(i) + STOP + 0.5, xb = roadPos(i + 1) - STOP - 0.5;
    lineX(xa, xb, z - 0.16, 0.12, YEL); lineX(xa, xb, z + 0.16, 0.12, YEL);
    dashedX(xa, xb, z - LANE_W, 0.13, WHITE); dashedX(xa, xb, z + LANE_W, 0.13, WHITE);
    lineX(xa, xb, z - ROAD_HALF + 0.5, 0.14, WHITE); lineX(xa, xb, z + ROAD_HALF - 0.5, 0.14, WHITE);
    // stop lines (right side lanes)
    marks.rectUp(roadPos(i + 1) - STOP - 0.5, z, roadPos(i + 1) - STOP + 0.1, z + ROAD_HALF - 0.4, Y, 2, WHITE);
    marks.rectUp(roadPos(i) + STOP - 0.1, z - ROAD_HALF + 0.4, roadPos(i) + STOP + 0.5, z, Y, 2, WHITE);
  }
  for (let i = 0; i < N_ROADS; i++) for (let j = 0; j < N_ROADS - 1; j++) {
    const x = roadPos(i), za = roadPos(j) + STOP + 0.5, zb = roadPos(j + 1) - STOP - 0.5;
    lineZ(za, zb, x - 0.16, 0.12, YEL); lineZ(za, zb, x + 0.16, 0.12, YEL);
    dashedZ(za, zb, x - LANE_W, 0.13, WHITE); dashedZ(za, zb, x + LANE_W, 0.13, WHITE);
    lineZ(za, zb, x - ROAD_HALF + 0.5, 0.14, WHITE); lineZ(za, zb, x + ROAD_HALF - 0.5, 0.14, WHITE);
    marks.rectUp(x - ROAD_HALF + 0.4, roadPos(j + 1) - STOP - 0.5, x, roadPos(j + 1) - STOP + 0.1, Y, 2, WHITE);
    marks.rectUp(x, roadPos(j) + STOP - 0.1, x + ROAD_HALF - 0.4, roadPos(j) + STOP + 0.5, Y, 2, WHITE);
  }
  // zebra crosswalks on all four sides of every intersection
  for (let i = 0; i < N_ROADS; i++) for (let j = 0; j < N_ROADS; j++) {
    const cx = roadPos(i), cz = roadPos(j);
    for (const s of [-1, 1]) {
      const xa = cx + s * (ROAD_HALF + 0.4), xb = cx + s * (ROAD_HALF + 3.6);
      if (Math.abs(cx + s * 10) <= E) for (let k = -ROAD_HALF + 0.6; k < ROAD_HALF - 0.6; k += 1.25) marks.rectUp(Math.min(xa, xb), cz + k, Math.max(xa, xb), cz + k + 0.6, Y, 2, WHITE);
      const za = cz + s * (ROAD_HALF + 0.4), zb = cz + s * (ROAD_HALF + 3.6);
      if (Math.abs(cz + s * 10) <= E) for (let k = -ROAD_HALF + 0.6; k < ROAD_HALF - 0.6; k += 1.25) marks.rectUp(cx + k, Math.min(za, zb), cx + k + 0.6, Math.max(za, zb), Y, 2, WHITE);
    }
  }
  // parking lot bays
  for (const b of layout.blocks) if (b.district === DISTRICT.PARKING) {
    const x0 = b.x0 + SIDEWALK + 4, x1 = b.x1 - SIDEWALK - 4, z0 = b.z0 + SIDEWALK + 4;
    for (let row = 0; row < 4; row++) {
      const zr = z0 + row * 19;
      for (let x = x0; x <= x1; x += 2.8) marks.rectUp(x - 0.06, zr, x + 0.06, zr + 5.2, CURB_H + 0.012, 2, WHITE);
      b.parkingRows = b.parkingRows || []; b.parkingRows.push({ x0, x1, z: zr + 2.6 });
    }
  }

  const mk = (builder, mat, opts = {}) => {
    const m = new THREE.Mesh(builder.build(), mat); m.receiveShadow = true; m.castShadow = !!opts.cast; m.matrixAutoUpdate = false; m.updateMatrix();
    m.renderOrder = 2; // ground is drawn after the 3D craters' hole caps (Grenades.js)
    group.add(m); return m;
  };
  // userData.surface: which crater texture a grenade leaves on it
  mk(asphalt, mats.asphalt).userData.surface = 'rubble';
  mk(side, mats.sidewalk).userData.surface = 'rubble';
  mk(curb, mats.curb).userData.surface = 'rubble';
  mk(plaza, mats.plaza).userData.surface = 'rubble';
  mk(grass, mats.grass).userData.surface = 'dirt';
  mk(sand, mats.sand).userData.surface = 'sand';
  mk(wall, mats.concrete).userData.surface = 'rubble';
  if (!lotParking.empty) mk(lotParking, mats.asphalt).userData.surface = 'rubble';
  const markMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, map: wornTexture(), roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const markMesh = mk(marks, markMat); markMesh.renderOrder = 3;
  return { group, colliders };
}
