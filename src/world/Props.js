import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, canvasTexture, rng } from '../core/utils.js';
import { N_ROADS, ROAD_HALF, SIDEWALK, CURB_H, roadPos, LANE_W } from './CityLayout.js';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // 0=E,1=S,2=W,3=N (heading vectors x,z)

function poolTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return canvasTexture(c, { srgb: false });
}

function instanced(geo, mat, n, cast = true) {
  const im = new THREE.InstancedMesh(geo, mat, n); im.castShadow = cast; im.receiveShadow = true; im.count = 0; return im;
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _e = new THREE.Euler();
function push(im, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) {
  _q.setFromEuler(_e.set(0, ry, 0)); _s.set(sx, sy, sz); _p.set(x, y, z);
  _m.compose(_p, _q, _s); im.setMatrixAt(im.count++, _m);
}

/** Hides / restores single instances of plain InstancedMeshes (destroyed street furniture). */
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
function instToggle(entries, on) {
  for (const [im, i] of entries) {
    im.userData.saved = im.userData.saved || new Map();
    if (on) { if (!im.userData.saved.has(i)) { const m = new THREE.Matrix4(); im.getMatrixAt(i, m); im.userData.saved.set(i, m); im.setMatrixAt(i, _zero); } } else if (im.userData.saved.has(i)) { im.setMatrixAt(i, im.userData.saved.get(i)); im.userData.saved.delete(i); }
    im.instanceMatrix.needsUpdate = true;
  }
}

/** Road-side street lights (cobra-head poles) + night light pools. */
export function createStreetLights(layout, engine) {
  const group = new THREE.Group(); group.name = 'streetlights';
  const metal = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x5d6166, roughness: 0.45, metalness: 0.85 }));
  const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.86, 0.62) });
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 9, 8); poleGeo.translate(0, 4.5, 0);
  const armGeo = new THREE.BoxGeometry(0.1, 0.1, 3.2); armGeo.translate(0, 8.8, 1.6);
  const headGeo = new THREE.BoxGeometry(0.42, 0.16, 0.9); headGeo.translate(0, 8.75, 3.25);
  const lensGeo = new THREE.PlaneGeometry(0.34, 0.7); lensGeo.rotateX(Math.PI / 2); lensGeo.translate(0, 8.66, 3.25);
  const MAX = 2400;
  const pole = instanced(poleGeo, metal, MAX), arm = instanced(armGeo, metal, MAX), head = instanced(headGeo, metal, MAX), lens = instanced(lensGeo, lensMat, MAX, false);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTexture(), color: new THREE.Color(1.0, 0.72, 0.42), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, fog: true, polygonOffset: true, polygonOffsetFactor: -4 });
  const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);
  const pools = instanced(poolGeo, poolMat, MAX, false); pools.receiveShadow = false; pools.renderOrder = 2;
  const lights = []; // world positions of lamp heads (for dynamic point lights)
  const colliders = [];
  const items = [];
  const debrisGeo = mergeGeometries([poleGeo.clone().toNonIndexed(), armGeo.clone().toNonIndexed(), headGeo.clone().toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }));
  // place along every road side, facing the road
  const spacing = 32;
  const place = (x, z, faceX, faceZ) => {
    const ry = Math.atan2(faceX, faceZ);
    for (const im of [pole, arm, head, lens]) push(im, x, CURB_H, z, ry);
    const hx = x + faceX * 3.25, hz = z + faceZ * 3.25;
    push(pools, hx, 0.03, hz, 0, 15, 1, 15);
    lights.push(new THREE.Vector3(hx, 8.5, hz));
    colliders.push({ x, z, y: CURB_H, r: 0.16, h: 9 });
    const k = lights.length - 1, light = lights[k];
    items.push({
      kind: 'lamp', x, y: CURB_H, z, h: 9, r: 0.2, matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, CURB_H, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1)),
      colliderIdx: colliders.length - 1, parts: [{ geo: debrisGeo, mat: metal }],
      hide(on) { light.off = on; instToggle([[pole, k], [arm, k], [head, k], [lens, k], [pools, k]], on); },
    });
  };
  for (let j = 0; j < N_ROADS; j++) for (let i = 0; i < N_ROADS - 1; i++) {
    const z = roadPos(j), xa = roadPos(i) + ROAD_HALF + 14, xb = roadPos(i + 1) - ROAD_HALF - 14;
    for (let x = xa, k = 0; x <= xb; x += spacing, k++) {
      const side = k % 2 === 0 ? 1 : -1; // staggered both sides
      place(x, z + side * (ROAD_HALF + 0.7), 0, -side);
    }
  }
  for (let i = 0; i < N_ROADS; i++) for (let j = 0; j < N_ROADS - 1; j++) {
    const x = roadPos(i), za = roadPos(j) + ROAD_HALF + 14, zb = roadPos(j + 1) - ROAD_HALF - 14;
    for (let z = za, k = 0; z <= zb; z += spacing, k++) {
      const side = k % 2 === 0 ? -1 : 1;
      place(x + side * (ROAD_HALF + 0.7), z, -side, 0);
    }
  }
  for (const im of [pole, arm, head, lens, pools]) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); group.add(im); }
  return {
    group, lights, colliders, poolMat, items,
    setNight(f) {
      lensMat.color.setRGB(1, 0.86, 0.62).multiplyScalar(0.4 + f * 6);
      poolMat.opacity = f * 0.32; pools.visible = f > 0.02;
    },
  };
}

/**
 * Traffic signals at every intersection. Controller exposes state per intersection axis.
 * Cycle (s): EW green 0-15, EW yellow 15-18, all red 18-19, NS green 19-34, NS yellow 34-37, all red 37-38.
 */
export class TrafficLights {
  constructor(layout, engine) {
    this.layout = layout;
    this.group = new THREE.Group(); this.group.name = 'trafficlights';
    this.cycle = 38;
    const metal = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.5, metalness: 0.7 }));
    const housingMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x1c1c1a, roughness: 0.6, metalness: 0.2 }));
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const poleGeo = new THREE.CylinderGeometry(0.13, 0.16, 6.4, 8); poleGeo.translate(0, 3.2, 0);
    const armGeo = new THREE.CylinderGeometry(0.08, 0.1, 1, 6); armGeo.rotateZ(Math.PI / 2); armGeo.translate(-0.5, 6.1, 0);
    const housingGeo = new THREE.BoxGeometry(0.36, 1.05, 0.28); housingGeo.translate(0, 0, 0);
    const lensGeo = new THREE.CircleGeometry(0.11, 12);
    const visorGeo = new THREE.BoxGeometry(0.3, 0.03, 0.18);
    const MAX = 1200;
    this.pole = instanced(poleGeo, metal, MAX); this.arm = instanced(armGeo, metal, MAX);
    this.housing = instanced(housingGeo, housingMat, MAX * 2);
    this.visor = instanced(visorGeo, housingMat, MAX * 6, false);
    this.lens = instanced(lensGeo, lensMat, MAX * 6, false);
    this.approaches = []; // {i,j,dir, lensStart}
    this.colliders = [];
    this.items = []; // destructible (grenades)
    const hgeo = housingGeo.clone(); hgeo.translate(0, 5.5, 0);
    this.debrisGeo = mergeGeometries([poleGeo.clone().toNonIndexed(), hgeo.toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }));
    const color = new THREE.Color();
    for (let i = 0; i < N_ROADS; i++) for (let j = 0; j < N_ROADS; j++) {
      const cx = roadPos(i), cz = roadPos(j);
      for (let dir = 0; dir < 4; dir++) {
        const [fx, fz] = DIRS[dir];
        // incoming road must exist (car arrives travelling in `dir`)
        const fromI = i - fx, fromJ = j - fz;
        if (fromI < 0 || fromJ < 0 || fromI >= N_ROADS || fromJ >= N_ROADS) continue;
        const rx = -fz, rz = fx; // right vector for heading (fx,fz): (−fz, fx) since right = forward × up
        const px = cx + fx * (ROAD_HALF + 2.2) + rx * (ROAD_HALF + 2.2), pz = cz + fz * (ROAD_HALF + 2.2) + rz * (ROAD_HALF + 2.2);
        const ry = Math.atan2(fx, fz); // local +Z faces heading
        push(this.pole, px, CURB_H, pz, ry);
        // arm extends towards the road centre (local -X after rotation)
        // arm geometry spans local x in [-1,0]; map local -X onto the world "-right" direction and stretch it
        const armLen = ROAD_HALF + 2.2 - 1.0;
        _m.compose(new THREE.Vector3(px, CURB_H, pz), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(-rx, 0, -rz)), new THREE.Vector3(armLen, 1, 1));
        this.arm.setMatrixAt(this.arm.count++, _m);
        const lensStart = this.lens.count;
        for (const laneOff of [LANE_W * 0.5, LANE_W * 1.5]) {
          const hx = cx + fx * (ROAD_HALF + 2.2) + rx * laneOff, hz = cz + fz * (ROAD_HALF + 2.2) + rz * laneOff;
          const yH = CURB_H + 5.5;
          push(this.housing, hx, yH, hz, ry);
          // lenses face against the heading (towards approaching driver) => local -Z
          for (let k = 0; k < 3; k++) {
            const ly = yH + 0.32 - k * 0.32;
            _q.setFromEuler(_e.set(0, ry + Math.PI, 0));
            _m.compose(new THREE.Vector3(hx - fx * 0.145, ly, hz - fz * 0.145), _q, new THREE.Vector3(1, 1, 1));
            this.lens.setMatrixAt(this.lens.count, _m); this.lens.setColorAt(this.lens.count, color.setRGB(0.05, 0.05, 0.05)); this.lens.count++;
            _m.compose(new THREE.Vector3(hx - fx * 0.2, ly + 0.13, hz - fz * 0.2), _q, new THREE.Vector3(1, 1, 1));
            this.visor.setMatrixAt(this.visor.count++, _m);
          }
        }
        this.approaches.push({ i, j, dir, lensStart });
        this.colliders.push({ x: px, z: pz, y: CURB_H, r: 0.16, h: 6.4 });
        const a = this.approaches.length - 1, hs = this.housing.count - 2, self = this;
        this.items.push({
          kind: 'signal', x: px, y: CURB_H, z: pz, h: 6.4, r: 0.2, matrix: new THREE.Matrix4().compose(new THREE.Vector3(px, CURB_H, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1)),
          colliderIdx: this.colliders.length - 1, parts: [{ geo: this.debrisGeo, mat: metal }],
          hide(on) {
            const e = [[self.pole, a], [self.arm, a], [self.housing, hs], [self.housing, hs + 1]];
            for (let n = 0; n < 6; n++) e.push([self.lens, lensStart + n], [self.visor, lensStart + n]);
            instToggle(e, on);
          },
        });
      }
    }
    for (const im of [this.pole, this.arm, this.housing, this.visor, this.lens]) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); this.group.add(im); }
    this.offsets = new Map();
    const r = rng(77);
    for (let i = 0; i < N_ROADS; i++) for (let j = 0; j < N_ROADS; j++) this.offsets.set(i * 100 + j, Math.floor(r() * this.cycle));
    this._lastPhase = new Map();
    this.time = 0;
  }

  /** 'G' | 'Y' | 'R' for traffic travelling in direction dir at intersection (i,j). */
  state(i, j, dir, t = this.time) {
    const ph = (t + this.offsets.get(i * 100 + j)) % this.cycle;
    const ew = dir === 0 || dir === 2;
    if (ew) return ph < 15 ? 'G' : ph < 18 ? 'Y' : 'R';
    return ph >= 19 && ph < 34 ? 'G' : ph >= 34 && ph < 37 ? 'Y' : 'R';
  }

  /** Pedestrians may cross a street running along axis 'x' or 'z' when its cross traffic is red. */
  canCross(i, j, streetAxis) {
    // crossing the street that runs along X means X-traffic must be red
    const s = this.state(i, j, streetAxis === 'x' ? 0 : 1);
    return s === 'R';
  }

  update(dt) {
    this.time += dt;
    const c = new THREE.Color();
    let changed = false;
    for (const a of this.approaches) {
      const st = this.state(a.i, a.j, a.dir);
      const key = a.lensStart;
      if (this._lastPhase.get(key) === st) continue;
      this._lastPhase.set(key, st); changed = true;
      for (let h = 0; h < 2; h++) for (let k = 0; k < 3; k++) {
        const on = (k === 0 && st === 'R') || (k === 1 && st === 'Y') || (k === 2 && st === 'G');
        if (k === 0) c.setRGB(on ? 6 : 0.12, on ? 0.25 : 0.01, on ? 0.15 : 0.01);
        else if (k === 1) c.setRGB(on ? 6 : 0.12, on ? 2.8 : 0.07, on ? 0.2 : 0.0);
        else c.setRGB(on ? 0.3 : 0.0, on ? 6 : 0.1, on ? 2.6 : 0.05);
        this.lens.setColorAt(a.lensStart + h * 3 + k, c);
      }
    }
    if (changed && this.lens.instanceColor) this.lens.instanceColor.needsUpdate = true;
  }
}

/** Scatter small street furniture from Poly Haven models. Returns placements per model key. */
export function streetFurniturePlacements(layout, seed = 3) {
  const r = rng(seed);
  const out = { hydrant: [], trash: [], bench: [], seating: [], planter: [], barrier: [], crate: [], barrel: [], cart: [], parkLamp: [], shrub: [], bush: [] };
  for (const b of layout.blocks) {
    const inner = 1.2; // from curb
    const sides = [
      { x0: b.x0 + 14, x1: b.x1 - 14, z: b.z0 + inner, rot: 0, axis: 'x' },
      { x0: b.x0 + 14, x1: b.x1 - 14, z: b.z1 - inner, rot: Math.PI, axis: 'x' },
      { z0: b.z0 + 14, z1: b.z1 - 14, x: b.x0 + inner, rot: Math.PI / 2, axis: 'z' },
      { z0: b.z0 + 14, z1: b.z1 - 14, x: b.x1 - inner, rot: -Math.PI / 2, axis: 'z' },
    ];
    for (const s of sides) {
      const len = s.axis === 'x' ? s.x1 - s.x0 : s.z1 - s.z0;
      const at = (t) => (s.axis === 'x' ? { x: s.x0 + t * len, z: s.z } : { x: s.x, z: s.z0 + t * len });
      if (r() < 0.55) out.hydrant.push({ ...at(0.12 + r() * 0.1), y: CURB_H, rot: s.rot, scale: 1 });
      if (r() < 0.5) out.trash.push({ ...at(0.4 + r() * 0.2), y: CURB_H, rot: s.rot + Math.PI, scale: 0.8 });
      if (b.district === 'park' || b.district === 'beachfront' || r() < 0.2) out.bench.push({ ...at(0.65 + r() * 0.2), y: CURB_H, rot: s.rot, scale: 1 });
    }
    // park / residential details
    const lx0 = b.x0 + SIDEWALK, lx1 = b.x1 - SIDEWALK, lz0 = b.z0 + SIDEWALK, lz1 = b.z1 - SIDEWALK;
    if (b.district === 'park') {
      for (let k = 0; k < 10; k++) out.parkLamp.push({ x: lx0 + 6 + r() * (lx1 - lx0 - 12), z: lz0 + 6 + r() * (lz1 - lz0 - 12), y: CURB_H, rot: r() * 6.28 });
      for (let k = 0; k < 14; k++) out.shrub.push({ x: lx0 + 4 + r() * (lx1 - lx0 - 8), z: lz0 + 4 + r() * (lz1 - lz0 - 8), y: CURB_H, rot: r() * 6.28, scale: 0.45 + r() * 0.3 });
      for (let k = 0; k < 6; k++) out.seating.push({ x: lx0 + 8 + r() * (lx1 - lx0 - 16), z: lz0 + 8 + r() * (lz1 - lz0 - 16), y: CURB_H, rot: r() * 6.28 });
    }
    if (b.district === 'residential') {
      for (let k = 0; k < 18; k++) out.shrub.push({ x: lx0 + 2 + r() * (lx1 - lx0 - 4), z: lz0 + 2 + r() * (lz1 - lz0 - 4), y: CURB_H, rot: r() * 6.28, scale: 0.3 + r() * 0.25 });
    }
    if (b.district === 'downtown' || b.district === 'midtown') {
      for (let k = 0; k < 4; k++) out.planter.push({ x: lx0 + r() * (lx1 - lx0), z: r() < 0.5 ? lz0 - 2.2 : lz1 + 2.2, y: CURB_H, rot: 0, scale: 1.5 });
    }
    if (b.district === 'industrial') {
      for (let k = 0; k < 12; k++) out.barrel.push({ x: lx0 + 4 + r() * (lx1 - lx0 - 8), z: lz1 - 4 - r() * 14, y: CURB_H, rot: r() * 6.28 });
      for (let k = 0; k < 10; k++) out.crate.push({ x: lx0 + 4 + r() * (lx1 - lx0 - 8), z: lz1 - 4 - r() * 14, y: CURB_H, rot: r() * 6.28, scale: 1.4 });
      for (let k = 0; k < 6; k++) out.barrier.push({ x: lx0 + 6 + k * 2, z: lz1 - 1, y: CURB_H, rot: 0 });
    }
    if (b.district === 'beachfront' && r() < 0.6) out.cart.push({ x: b.x1 + 12, z: b.cz + (r() - 0.5) * 50, y: CURB_H, rot: Math.PI / 2 });
  }
  return out;
}
