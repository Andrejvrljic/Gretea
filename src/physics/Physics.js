import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

// Collision groups (membership << 16 | filter)
export const GROUP = { STATIC: 0x0001, VEHICLE: 0x0002, CHARACTER: 0x0004, RAGDOLL: 0x0008, DEBRIS: 0x0010, SENSOR: 0x0020 };
export const groups = (member, filter) => (member << 16) | filter;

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
    for (const b of list) {
      if (b.off) continue;
      const base = v.length / 3;
      if (b.type === 'box') {
        for (let i = 0; i < 8; i++) v.push(b.x + (i & 1 ? b.hx : -b.hx), b.y + (i & 2 ? b.hy : -b.hy), b.z + (i & 4 ? b.hz : -b.hz));
        const f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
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
    const d = RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(opts.friction ?? 0.8).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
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
