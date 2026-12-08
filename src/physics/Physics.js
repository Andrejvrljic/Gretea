import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

// Collision groups (membership << 16 | filter)
export const GROUP = { STATIC: 0x0001, VEHICLE: 0x0002, CHARACTER: 0x0004, RAGDOLL: 0x0008, DEBRIS: 0x0010, SENSOR: 0x0020 };
export const groups = (member, filter) => (member << 16) | filter;

/** Convex polygon (array of [x, y, z]) clipped to one side of an axis-aligned plane (axis 0 = x, 2 = z). */
function clipPoly(poly, axis, v, below) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = below ? v - a[axis] : a[axis] - v, db = below ? v - b[axis] : b[axis] - v;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  }
  return out;
}
const polyArea = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[2] - b[0] * a[2]; } return Math.abs(s) / 2; };
/** The parts of a convex polygon outside rectangle h (up to 4 convex pieces). */
function subtractRect(poly, h) {
  const pieces = [], add = (p) => { if (p.length >= 3 && polyArea(p) > 1e-5) pieces.push(p); };
  let rest = poly;
  add(clipPoly(rest, 0, h.x0, true)); rest = clipPoly(rest, 0, h.x0, false); if (rest.length < 3) return pieces;
  add(clipPoly(rest, 0, h.x1, false)); rest = clipPoly(rest, 0, h.x1, true); if (rest.length < 3) return pieces;
  add(clipPoly(rest, 2, h.z0, true)); rest = clipPoly(rest, 2, h.z0, false); if (rest.length < 3) return pieces;
  add(clipPoly(rest, 2, h.z1, false));
  return pieces;
}

export class Physics {
  static async init() { await RAPIER.init(); }

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.world.integrationParameters.numSolverIterations = 6;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.accum = 0;
    this.fixedDt = 1 / 60;
    this.onContact = new Set();
    this.colliderOwner = new Map(); // collider handle -> object
    this.staticBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    // 3D craters: the ground colliders get rectangular holes (the crater brings its own collider for them)
    this.holes = [];      // {x0, z0, x1, z1, y}  (y = ground height at the crater)
    this.cutBoxes = [];   // large ground boxes (not batched): {x, y, z, hx, hy, hz, friction, colliders}
    this.cutMeshes = [];  // terrain triangle meshes in ~256 m chunks: {v, i, x0, z0, x1, z1, collider}
  }

  /**
   * Static batching: while `batching` is on, small boxes and cylinders are collected and later baked into
   * one triangle-mesh collider per city cell (flushStatic). Same collision shapes, far fewer colliders,
   * which makes every physics step much cheaper.
   */
  beginBatch() { this.batching = true; this.batch = []; }

  flushStatic(cell = 220) {
    this.batching = false;
    this.staticCells = this.staticCells || new Map();
    const touched = new Set();
    for (const b of this.batch) {
      const k = Math.floor(b.x / cell) + ',' + Math.floor(b.z / cell);
      if (!this.staticCells.has(k)) this.staticCells.set(k, { list: [], collider: null });
      this.staticCells.get(k).list.push(b); b.cell = k; touched.add(k);
    }
    let n = 0;
    for (const k of touched) { // a later batch can add to a cell that already has a collider: rebuild it
      const c = this.staticCells.get(k);
      if (c.collider) this.world.removeCollider(c.collider, false);
      c.collider = this._cellCollider(c.list); n++;
    }
    const total = this.batch.length; this.batch = [];
    return { colliders: n, shapes: total };
  }

  /** One triangle-mesh collider for all enabled shapes of a cell. */
  _cellCollider(list) {
    const v = [], idx = [];
    const f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    for (const b of list) {
      if (b.off) continue;
      const base = v.length / 3;
      if (b.type === 'box') {
        // ground slabs (sidewalks, lots) get the crater holes cut out: up to 4 boxes around each hole
        const pieces = this.holes.length ? this._boxPieces(b) : null;
        if (pieces) {
          for (const p of pieces) {
            const pb = v.length / 3;
            for (let i = 0; i < 8; i++) v.push(i & 1 ? p.x1 : p.x0, b.y + (i & 2 ? b.hy : -b.hy), i & 4 ? p.z1 : p.z0);
            for (const [a, bb, c, d] of f) idx.push(pb + a, pb + bb, pb + c, pb + a, pb + c, pb + d);
          }
          continue;
        }
        for (let i = 0; i < 8; i++) v.push(b.x + (i & 1 ? b.hx : -b.hx), b.y + (i & 2 ? b.hy : -b.hy), b.z + (i & 4 ? b.hz : -b.hz));
        for (const [a, bb, c, d] of f) idx.push(base + a, base + bb, base + c, base + a, base + c, base + d);
      } else {
        const S = 8;
        for (let i = 0; i < S; i++) { const a = (i / S) * Math.PI * 2; v.push(b.x + Math.cos(a) * b.r, b.y, b.z + Math.sin(a) * b.r, b.x + Math.cos(a) * b.r, b.y + b.h, b.z + Math.sin(a) * b.r); }
        for (let i = 0; i < S; i++) {
          const a0 = base + i * 2, a1 = base + ((i + 1) % S) * 2;
          idx.push(a0, a1, a0 + 1, a1, a1 + 1, a0 + 1);
          if (i > 0 && i < S - 1) { idx.push(base, a0, a1); idx.push(base + 1, a1 + 1, a0 + 1); }
        }
      }
    }
    if (!idx.length) return null;
    const d = RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(idx)).setFriction(0.8).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
  }

  /**
   * Switches one batched static shape (handle returned by addStaticBox/addStaticCylinder) on or off, e.g. a
   * lamp post knocked over by an explosion. The cell's collider is rebuilt by rebuildStatic().
   */
  setStaticEnabled(b, on) {
    if (!b || !b.cell || !b.off === on) return;
    b.off = !on; (this._dirtyCells || (this._dirtyCells = new Set())).add(b.cell);
  }
  rebuildStatic() {
    if (!this._dirtyCells?.size) return;
    for (const k of this._dirtyCells) {
      const c = this.staticCells.get(k); if (!c) continue;
      if (c.collider) this.world.removeCollider(c.collider, true);
      c.collider = this._cellCollider(c.list);
    }
    this._dirtyCells.clear();
  }

  addStaticBox(x, y, z, hx, hy, hz, opts = {}) {
    if (this.batching && !opts.rotation && Math.max(hx, hz) < 120) { const b = { type: 'box', x, y, z, hx, hy, hz }; this.batch.push(b); return b; }
    if (!opts.rotation && (opts.ground || Math.max(hx, hz) >= 60)) { // large ground boxes can get crater holes
      const b = { x, y, z, hx, hy, hz, friction: opts.friction ?? 0.9, colliders: [] };
      this.cutBoxes.push(b); this._buildCutBox(b);
      return b.colliders[0];
    }
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(opts.friction ?? 0.9)
      .setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    if (opts.rotation) d.setRotation(opts.rotation);
    return this.world.createCollider(d, this.staticBody);
  }

  addStaticCylinder(x, y, z, r, h) {
    if (this.batching) { const b = { type: 'cyl', x, y, z, r, h }; this.batch.push(b); return b; }
    const d = RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, y + h / 2, z).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
  }

  addStaticTrimesh(vertices, indices, opts = {}) {
    if (opts.terrain) return this._addTerrain(vertices, indices, opts);
    const d = RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(opts.friction ?? 0.8).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
  }

  // ------------------------------------------------------------------ crater holes
  /** A box's top is ground that a crater at height y digs into (streets, sidewalks, lots, promenade). */
  _cuts(b, h) {
    const top = b.y + b.hy;
    return top >= h.y - 1.2 && top <= h.y + 0.35 && h.x0 < b.x + b.hx && h.x1 > b.x - b.hx && h.z0 < b.z + b.hz && h.z1 > b.z - b.hz;
  }
  /** Rectangles of box b left over after cutting out all holes, or null if no hole touches it. */
  _boxPieces(b) {
    let pieces = null;
    for (const h of this.holes) {
      if (!this._cuts(b, h)) continue;
      pieces = pieces || [{ x0: b.x - b.hx, x1: b.x + b.hx, z0: b.z - b.hz, z1: b.z + b.hz }];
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
  }
  _buildCutBox(b) {
    for (const c of b.colliders) this.world.removeCollider(c, true);
    b.colliders = [];
    const pieces = this._boxPieces(b) || [{ x0: b.x - b.hx, x1: b.x + b.hx, z0: b.z - b.hz, z1: b.z + b.hz }];
    for (const p of pieces) {
      if (p.x1 - p.x0 < 1e-3 || p.z1 - p.z0 < 1e-3) continue;
      const d = RAPIER.ColliderDesc.cuboid((p.x1 - p.x0) / 2, b.hy, (p.z1 - p.z0) / 2).setTranslation((p.x0 + p.x1) / 2, b.y, (p.z0 + p.z1) / 2)
        .setFriction(b.friction).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
      b.colliders.push(this.world.createCollider(d, this.staticBody));
    }
  }
  /** Terrain meshes are split into ~256 m chunks so a crater only rebuilds a small collider. */
  _addTerrain(vertices, indices, opts) {
    const C = 256, chunks = new Map();
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
      const k = Math.floor((vertices[a] + vertices[b] + vertices[c]) / 3 / C) + ',' + Math.floor((vertices[a + 2] + vertices[b + 2] + vertices[c + 2]) / 3 / C);
      let l = chunks.get(k); if (!l) chunks.set(k, (l = [])); l.push(indices[t], indices[t + 1], indices[t + 2]);
    }
    let first = null;
    for (const list of chunks.values()) {
      const remap = new Map(), v = [], idx = new Uint32Array(list.length);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let j = 0; j < list.length; j++) {
        let n = remap.get(list[j]);
        if (n === undefined) {
          const o = list[j] * 3; n = v.length / 3; remap.set(list[j], n); v.push(vertices[o], vertices[o + 1], vertices[o + 2]);
          x0 = Math.min(x0, vertices[o]); x1 = Math.max(x1, vertices[o]); z0 = Math.min(z0, vertices[o + 2]); z1 = Math.max(z1, vertices[o + 2]);
        }
        idx[j] = n;
      }
      const m = { v: new Float32Array(v), i: idx, x0, z0, x1, z1, friction: opts.friction ?? 0.8, collider: null };
      this.cutMeshes.push(m); this._buildCutMesh(m);
      first = first || m.collider;
    }
    return first;
  }
  _buildCutMesh(m) {
    if (m.collider) this.world.removeCollider(m.collider, true);
    m.collider = null;
    const hs = this.holes.filter((h) => h.x0 < m.x1 && h.x1 > m.x0 && h.z0 < m.z1 && h.z1 > m.z0);
    let v = m.v, idx = m.i;
    if (hs.length) {
      const nv = [], ni = [], V = m.v, remap = new Map();
      const keep = (k) => { let n = remap.get(k); if (n === undefined) { n = nv.length / 3; remap.set(k, n); nv.push(V[k * 3], V[k * 3 + 1], V[k * 3 + 2]); } return n; };
      for (let t = 0; t < m.i.length; t += 3) {
        const ia = m.i[t], ib = m.i[t + 1], ic = m.i[t + 2];
        const tx0 = Math.min(V[ia * 3], V[ib * 3], V[ic * 3]), tx1 = Math.max(V[ia * 3], V[ib * 3], V[ic * 3]);
        const tz0 = Math.min(V[ia * 3 + 2], V[ib * 3 + 2], V[ic * 3 + 2]), tz1 = Math.max(V[ia * 3 + 2], V[ib * 3 + 2], V[ic * 3 + 2]);
        if (!hs.some((h) => h.x0 < tx1 && h.x1 > tx0 && h.z0 < tz1 && h.z1 > tz0)) { ni.push(keep(ia), keep(ib), keep(ic)); continue; }
        // the part of the triangle outside all holes (exact polygon clipping, then fans)
        let polys = [[ia, ib, ic].map((k) => [V[k * 3], V[k * 3 + 1], V[k * 3 + 2]])];
        for (const h of hs) { const out = []; for (const p of polys) out.push(...subtractRect(p, h)); polys = out; }
        for (const p of polys) {
          const b0 = nv.length / 3;
          for (const q of p) nv.push(q[0], q[1], q[2]);
          for (let j = 1; j < p.length - 1; j++) ni.push(b0, b0 + j, b0 + j + 1);
        }
      }
      v = new Float32Array(nv); idx = new Uint32Array(ni);
    }
    if (!idx.length) return;
    const d = RAPIER.ColliderDesc.trimesh(v, idx).setFriction(m.friction).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    m.collider = this.world.createCollider(d, this.staticBody);
  }
  /** Rebuilds every ground collider touching rectangle r (after a hole was added, moved or removed). */
  _rebuildHoles(r) {
    for (const b of this.cutBoxes) if (this._cuts(b, r)) this._buildCutBox(b);
    for (const m of this.cutMeshes) if (r.x0 < m.x1 && r.x1 > m.x0 && r.z0 < m.z1 && r.z1 > m.z0) this._buildCutMesh(m);
    if (this.staticCells) for (const [k, c] of this.staticCells) {
      if (c.list.some((b) => b.type === 'box' && !b.off && this._cuts(b, r))) (this._dirtyCells || (this._dirtyCells = new Set())).add(k);
    }
    this.rebuildStatic();
  }
  /** Adds or moves a hole (rectangle in x/z, y = ground height there). */
  setHole(h, r) {
    const old = this.holes.includes(h) ? { x0: h.x0, z0: h.z0, x1: h.x1, z1: h.z1 } : null;
    Object.assign(h, r);
    if (!old) this.holes.push(h);
    this._rebuildHoles(old ? { x0: Math.min(old.x0, h.x0), z0: Math.min(old.z0, h.z0), x1: Math.max(old.x1, h.x1), z1: Math.max(old.z1, h.z1), y: h.y } : h);
  }
  removeHole(h) {
    const i = this.holes.indexOf(h); if (i < 0) return;
    this.holes.splice(i, 1);
    this._rebuildHoles(h);
  }
  /**
   * Height of the original ground (ignoring holes) in a rectangle, as a function (x, z) -> y | null.
   * Ground = low static boxes (streets, sidewalks, lots) and terrain; buildings, roofs and props are not ground.
   */
  groundSampler(x0, z0, x1, z1, y) {
    const h = { x0, z0, x1, z1, y }, boxes = [], tris = [];
    for (const b of this.cutBoxes) if (this._cuts(b, h)) boxes.push(b);
    if (this.staticCells) for (const c of this.staticCells.values()) for (const b of c.list) if (b.type === 'box' && !b.off && this._cuts(b, h)) boxes.push(b);
    for (const m of this.cutMeshes) {
      if (!(x0 < m.x1 && x1 > m.x0 && z0 < m.z1 && z1 > m.z0)) continue;
      const V = m.v;
      for (let t = 0; t < m.i.length; t += 3) {
        const a = m.i[t] * 3, b = m.i[t + 1] * 3, c = m.i[t + 2] * 3;
        if (Math.max(V[a], V[b], V[c]) < x0 || Math.min(V[a], V[b], V[c]) > x1 || Math.max(V[a + 2], V[b + 2], V[c + 2]) < z0 || Math.min(V[a + 2], V[b + 2], V[c + 2]) > z1) continue;
        tris.push(V[a], V[a + 1], V[a + 2], V[b], V[b + 1], V[b + 2], V[c], V[c + 1], V[c + 2]);
      }
    }
    return (x, z) => {
      let best = -Infinity;
      for (const b of boxes) if (Math.abs(x - b.x) <= b.hx + 1e-4 && Math.abs(z - b.z) <= b.hz + 1e-4) best = Math.max(best, b.y + b.hy);
      for (let t = 0; t < tris.length; t += 9) {
        const ax = tris[t], az = tris[t + 2], bx = tris[t + 3], bz = tris[t + 5], cx = tris[t + 6], cz = tris[t + 8];
        const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(det) < 1e-9) continue;
        const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det, l3 = 1 - l1 - l2;
        if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
        const ty = l1 * tris[t + 1] + l2 * tris[t + 4] + l3 * tris[t + 7];
        if (Math.abs(ty - y) < 15) best = Math.max(best, ty);
      }
      return best === -Infinity ? null : best;
    };
  }

  /** Steps with a fixed timestep; returns interpolation alpha. */
  step(dt, preStep) {
    // at most 3 sub-steps per frame: on slow devices the simulation slows down slightly
    // instead of spiralling into ever longer frames
    this.accum += Math.min(dt, 0.1);
    let steps = 0;
    while (this.accum >= this.fixedDt && steps < 3) {
      preStep?.(this.fixedDt);
      this.world.step(this.eventQueue);
      this.eventQueue.drainContactForceEvents((e) => {
        for (const f of this.onContact) f(e);
      });
      this.eventQueue.drainCollisionEvents(() => {});
      this.accum -= this.fixedDt; steps++;
    }
    if (steps === 3) this.accum = Math.min(this.accum, this.fixedDt);
    return this.accum / this.fixedDt;
  }

  /** Raycast helper returning {toi, point, normal, collider} or null. */
  raycast(origin, dir, maxToi = 100, filterGroups, excludeRigidBody) {
    const ray = new RAPIER.Ray(origin, dir);
    const hit = this.world.castRayAndGetNormal(ray, maxToi, true, undefined, filterGroups, undefined, excludeRigidBody);
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return { toi: hit.timeOfImpact, point: p, normal: hit.normal, collider: hit.collider };
  }
}
