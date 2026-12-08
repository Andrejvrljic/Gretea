import * as THREE from 'three';
import { SEA_LEVEL, BEACH } from './CityLayout.js';

/**
 * Open sea east of Solana Beach: the floor drops from the end of the beach (-6 m) to 30-42 m below the surface
 * (room for the submarine), with long gentle dunes. Poly Haven coast_sand_rocks_02 (sand with stones).
 * The mesh is only drawn while the camera is under water (from above the water hides it completely) and only
 * the tiles near the camera.
 */
export const DEEP = { x0: BEACH.sandEnd, x1: 2040, z0: -2200, z1: 1800 }; // inside the world boundary walls (City.js)
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Height of the sea floor (east of the beach). */
export function seabedY(x, z) {
  const d = x - DEEP.x0;
  if (d <= 0) return -6;
  const k = ss(60, 320, d);
  return -6 - 30 * ss(0, 280, d)
    + k * (3.2 * Math.sin(x * 0.011 + z * 0.006) + 2.2 * Math.sin(z * 0.017 - x * 0.005 + 1.3) + 1.1 * Math.sin((x + z) * 0.031));
}

const TILE = 400, CELL = 20, VIEW = 520;

/** Static collider of the sea floor (coarser grid than the mesh; the dunes are long and smooth). */
export function seabedCollider() {
  const S = 40, xs = [], zs = [];
  for (let x = DEEP.x0; x < DEEP.x1 + 0.1; x += S) xs.push(x);
  for (let z = DEEP.z0; z < DEEP.z1 + 0.1; z += S) zs.push(z);
  const v = new Float32Array(xs.length * zs.length * 3), idx = [];
  let o = 0;
  for (const z of zs) for (const x of xs) { v[o++] = x; v[o++] = seabedY(x, z); v[o++] = z; }
  const W = xs.length;
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return { vertices: v, indices: new Uint32Array(idx) };
}

export class Seabed {
  constructor(engine, assets) {
    this.group = new THREE.Group(); this.group.name = 'seabed'; this.group.visible = false;
    // less light reaches the floor through 30-40 m of water: darker, slightly blue-green sand
    this.mat = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.42, 0.5, 0.48), roughness: 0.95, metalness: 0 }));
    assets.pbr('coast_sand_rocks_02', { arm: false }).then((t) => { Object.assign(this.mat, t); this.mat.needsUpdate = true; }).catch(() => { /* plain colour */ });
    this.tiles = [];
    for (let x0 = DEEP.x0; x0 < DEEP.x1; x0 += TILE) for (let z0 = DEEP.z0; z0 < DEEP.z1; z0 += TILE) {
      const m = new THREE.Mesh(this._tile(x0, z0, Math.min(TILE, DEEP.x1 - x0), Math.min(TILE, DEEP.z1 - z0)), this.mat);
      m.matrixAutoUpdate = false; m.visible = false; m.receiveShadow = false;
      m.userData.c = new THREE.Vector2(x0 + TILE / 2, z0 + TILE / 2);
      this.group.add(m); this.tiles.push(m);
    }
  }
  _tile(x0, z0, w, h) {
    const nx = Math.round(w / CELL), nz = Math.round(h / CELL), n = (nx + 1) * (nz + 1);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = [];
    let k = 0;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = x0 + i * CELL, z = z0 + j * CELL, y = seabedY(x, z);
      pos.set([x, y, z], k * 3);
      const e = 1, dx = (seabedY(x + e, z) - seabedY(x - e, z)) / (2 * e), dz = (seabedY(x, z + e) - seabedY(x, z - e)) / (2 * e);
      const l = Math.hypot(dx, 1, dz); nor.set([-dx / l, 1 / l, -dz / l], k * 3);
      uv.set([x / 5, -z / 5], k * 2); // 5 m per texture tile
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeBoundingSphere();
    return g;
  }
  /** Only under water, only the tiles within sight (the underwater haze ends after a few dozen metres). */
  update(camera) {
    const p = camera.position, under = p.y < SEA_LEVEL + 1.5 && p.x > DEEP.x0 - 150;
    this.group.visible = under;
    if (!under) return;
    for (const t of this.tiles) t.visible = Math.abs(t.userData.c.x - p.x) < VIEW && Math.abs(t.userData.c.y - p.z) < VIEW;
  }
}
