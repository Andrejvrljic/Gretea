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

  addStaticBox(x, y, z, hx, hy, hz, opts = {}) {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(opts.friction ?? 0.9)
      .setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    if (opts.rotation) d.setRotation(opts.rotation);
    return this.world.createCollider(d, this.staticBody);
  }

  addStaticCylinder(x, y, z, r, h) {
    const d = RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, y + h / 2, z).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
  }

  addStaticTrimesh(vertices, indices, opts = {}) {
    const d = RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(opts.friction ?? 0.8).setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    return this.world.createCollider(d, this.staticBody);
  }

  /** Steps with a fixed timestep; returns interpolation alpha. */
  step(dt, preStep) {
    this.accum += Math.min(dt, 0.1);
    let steps = 0;
    while (this.accum >= this.fixedDt && steps < 4) {
      preStep?.(this.fixedDt);
      this.world.step(this.eventQueue);
      this.eventQueue.drainContactForceEvents((e) => {
        for (const f of this.onContact) f(e);
      });
      this.eventQueue.drainCollisionEvents(() => {});
      this.accum -= this.fixedDt; steps++;
    }
    if (steps === 4) this.accum = 0;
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
