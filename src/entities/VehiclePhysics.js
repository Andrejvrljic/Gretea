import { RAPIER, GROUP, groups } from '../physics/Physics.js';

/**
 * Vehicle tuning presets. Forces in Newtons, masses in kg, lengths in metres.
 * wheelBase/track/wheelRadius describe the physical layout (visual models are fitted to it).
 */
export const VEHICLE_SPECS = {
  sports:  { name: 'Veloce GT', mass: 1450, power: 420e3, maxTorque: 620, redline: 8200, idle: 900, gears: [3.3, 2.3, 1.75, 1.38, 1.12, 0.92, 0.78], final: 3.6, drive: 'rwd', grip: 3.2, wheelRadius: 0.35, wheelBase: 2.65, track: 1.66, halfExtents: [0.98, 0.36, 2.25], comY: -0.25, susp: { rest: 0.22, stiff: 42, comp: 3.6, relax: 4.6, travel: 0.14 }, cd: 0.32, area: 1.9, down: 1.1, maxSteer: 0.6, brake: 9500 },
  concept: { name: 'Aurora EV', mass: 1700, power: 380e3, maxTorque: 900, redline: 12000, idle: 0, gears: [8.5], final: 1.0, drive: 'awd', grip: 3.0, wheelRadius: 0.37, wheelBase: 2.85, track: 1.7, halfExtents: [1.0, 0.45, 2.3], comY: -0.2, susp: { rest: 0.25, stiff: 36, comp: 3.4, relax: 4.2, travel: 0.16 }, cd: 0.27, area: 2.1, down: 0.7, maxSteer: 0.58, brake: 10500, electric: true },
  sedan:   { name: 'Solaris Sedan', mass: 1380, power: 150e3, maxTorque: 280, redline: 6500, idle: 800, gears: [3.6, 2.1, 1.4, 1.0, 0.8, 0.65], final: 3.9, drive: 'fwd', grip: 2.5, wheelRadius: 0.33, wheelBase: 2.75, track: 1.58, halfExtents: [0.9, 0.5, 2.35], comY: -0.15, susp: { rest: 0.3, stiff: 30, comp: 2.8, relax: 3.6, travel: 0.2 }, cd: 0.3, area: 2.2, down: 0.15, maxSteer: 0.62, brake: 8000 },
  taxi:    { name: 'Cab', mass: 1450, power: 140e3, maxTorque: 270, redline: 6200, idle: 800, gears: [3.6, 2.1, 1.4, 1.0, 0.8], final: 3.9, drive: 'rwd', grip: 2.4, wheelRadius: 0.33, wheelBase: 2.8, track: 1.6, halfExtents: [0.92, 0.5, 2.4], comY: -0.15, susp: { rest: 0.3, stiff: 28, comp: 2.8, relax: 3.5, travel: 0.2 }, cd: 0.33, area: 2.2, down: 0.15, maxSteer: 0.62, brake: 8000 },
  police:  { name: 'Interceptor', mass: 1650, power: 300e3, maxTorque: 520, redline: 6800, idle: 800, gears: [3.2, 2.1, 1.5, 1.15, 0.92, 0.75], final: 3.5, drive: 'rwd', grip: 2.9, wheelRadius: 0.34, wheelBase: 2.9, track: 1.64, halfExtents: [0.94, 0.5, 2.5], comY: -0.18, susp: { rest: 0.28, stiff: 34, comp: 3.2, relax: 4.0, travel: 0.18 }, cd: 0.32, area: 2.3, down: 0.3, maxSteer: 0.6, brake: 9500 },
  suv:     { name: 'Everglade SUV', mass: 2100, power: 230e3, maxTorque: 480, redline: 6000, idle: 750, gears: [3.8, 2.2, 1.5, 1.1, 0.88, 0.7], final: 3.7, drive: 'awd', grip: 2.5, wheelRadius: 0.39, wheelBase: 2.9, track: 1.7, halfExtents: [0.98, 0.7, 2.45], comY: -0.1, susp: { rest: 0.36, stiff: 24, comp: 2.6, relax: 3.2, travel: 0.26 }, cd: 0.38, area: 2.8, down: 0.1, maxSteer: 0.58, brake: 11000 },
  pickup:  { name: 'Ranchero', mass: 2200, power: 260e3, maxTorque: 560, redline: 5800, idle: 700, gears: [3.9, 2.3, 1.5, 1.1, 0.85, 0.68], final: 3.73, drive: 'rwd', grip: 2.4, wheelRadius: 0.4, wheelBase: 3.3, track: 1.72, halfExtents: [1.0, 0.65, 2.75], comY: -0.1, susp: { rest: 0.38, stiff: 24, comp: 2.6, relax: 3.2, travel: 0.28 }, cd: 0.42, area: 3.0, down: 0.1, maxSteer: 0.56, brake: 11500 },
  van:     { name: 'Cargo Van', mass: 2600, power: 140e3, maxTorque: 360, redline: 5200, idle: 700, gears: [4.0, 2.4, 1.5, 1.1, 0.85], final: 4.1, drive: 'rwd', grip: 2.2, wheelRadius: 0.37, wheelBase: 3.4, track: 1.72, halfExtents: [1.0, 1.0, 2.75], comY: -0.05, susp: { rest: 0.34, stiff: 26, comp: 2.8, relax: 3.4, travel: 0.22 }, cd: 0.45, area: 4.2, down: 0.0, maxSteer: 0.55, brake: 12000 },
};

const RHO = 1.2;
const SIDE = 0.42;
const BRAKE_MULT = 1.7;

export class VehiclePhysics {
  /** physics: Physics wrapper; spec: VEHICLE_SPECS entry; pos {x,y,z}; heading (rad, 0 = +Z). */
  constructor(physics, spec, pos, heading = 0) {
    this.physics = physics; this.spec = spec;
    const R = physics.world;
    const s = Math.sin(heading / 2), c = Math.cos(heading / 2);
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation({ x: 0, y: s, z: 0, w: c })
      .setLinearDamping(0.02).setAngularDamping(0.4).setCcdEnabled(false).setCanSleep(true);
    this.body = R.createRigidBody(bodyDesc);
    const [hx, hy, hz] = spec.halfExtents;
    const colDesc = RAPIER.ColliderDesc.roundCuboid(hx - 0.08, hy - 0.08, hz - 0.08, 0.08).setTranslation(0, hy * 0.6, 0)
      .setFriction(0.45).setRestitution(0.1)
      .setMassProperties(spec.mass, { x: 0, y: spec.comY, z: 0.05 }, { x: spec.mass * 0.55, y: spec.mass * 0.9, z: spec.mass * 0.28 }, { x: 0, y: 0, z: 0, w: 1 })
      .setCollisionGroups(groups(GROUP.VEHICLE, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(spec.mass * 4);
    this.collider = R.createCollider(colDesc, this.body);
    this.ctrl = R.createVehicleController(this.body);
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2;
    const wb = spec.wheelBase / 2, tr = spec.track / 2, r = spec.wheelRadius;
    // wheel order: FL, FR, RL, RR. Car faces +Z, left is +X.
    this.wheelPos = [[tr, 0.05, wb], [-tr, 0.05, wb], [tr, 0.05, -wb], [-tr, 0.05, -wb]];
    for (const p of this.wheelPos) {
      this.ctrl.addWheel({ x: p[0], y: p[1], z: p[2] }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, spec.susp.rest, r);
    }
    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelSuspensionStiffness(i, spec.susp.stiff * 0.8);
      this.ctrl.setWheelSuspensionCompression(i, spec.susp.comp);
      this.ctrl.setWheelSuspensionRelaxation(i, spec.susp.relax);
      this.ctrl.setWheelMaxSuspensionTravel(i, spec.susp.travel);
      this.ctrl.setWheelMaxSuspensionForce(i, spec.mass * 30);
      this.ctrl.setWheelFrictionSlip(i, spec.grip);
      this.ctrl.setWheelSideFrictionStiffness(i, spec.side ?? SIDE);
    }
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    this.steer = 0; this.gear = 1; this.rpm = spec.idle || 0; this.shiftTimer = 0;
    this.speed = 0; this.forwardSpeed = 0; this.slip = [0, 0, 0, 0]; this.airborne = false;
    this.engineOn = true; this.health = 1000; this.reverse = false;
    this.damageImpulse = 0;
    physics.colliderOwner.set(this.collider.handle, this);
  }

  /** Torque (Nm) available at rpm, simple curve peaking around 65% of redline. */
  torqueAt(rpm) {
    const s = this.spec;
    if (s.electric) return s.maxTorque * Math.min(1, (s.power / Math.max(rpm * 0.10472, 1)) / s.maxTorque);
    const x = rpm / s.redline;
    const shape = 0.55 + 0.45 * Math.sin(Math.min(1, x / 0.68) * Math.PI / 2) - Math.max(0, x - 0.82) * 1.6;
    return Math.max(0, s.maxTorque * shape);
  }

  step(dt) {
    const s = this.spec, c = this.ctrl, b = this.body;
    const inp = this.input;
    const lv = b.linvel(); const rot = b.rotation();
    // forward vector from rotation
    const fx = 2 * (rot.x * rot.z + rot.w * rot.y), fy = 2 * (rot.y * rot.z - rot.w * rot.x), fz = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
    this.forwardSpeed = lv.x * fx + lv.y * fy + lv.z * fz;
    this.speed = Math.hypot(lv.x, lv.y, lv.z);
    const v = this.forwardSpeed;
    // --- steering: speed sensitive with smoothing
    const maxSteer = s.maxSteer * (1 / (1 + Math.abs(v) * 0.045));
    const target = -inp.steer * maxSteer;
    const rate = 2.8 + (Math.abs(inp.steer) < 0.05 ? 2.5 : 0);
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    c.setWheelSteering(0, this.steer); c.setWheelSteering(1, this.steer);
    if (s.tracked) { c.setWheelSteering(2, -this.steer); c.setWheelSteering(3, -this.steer); } // tracks: both ends steer

    // --- drive direction / reverse logic
    let throttle = inp.throttle, brake = inp.brake;
    if (brake > 0.1 && v < 0.8 && throttle < 0.1) { this.reverse = true; }
    if (throttle > 0.1 && v > -0.8) this.reverse = false;
    let drive = 0, brakeForce = 0;
    if (this.reverse) { drive = -brake * 0.55; brakeForce = throttle * s.brake * BRAKE_MULT; }
    else { drive = throttle; brakeForce = brake * s.brake * BRAKE_MULT; }
    const tu = this.tune; // tuning bought by the player (null for every other car)
    if (tu) brakeForce *= tu.brake;
    if (!this.engineOn) drive = 0;

    // --- gearbox & engine
    const cb = this.boost || 1; // admin car boost: the engine behaves as if the car were cb× slower and pulls cb²× harder
    const wheelRpm = Math.abs(v) / cb / s.wheelRadius * 9.549;
    const ratio = s.gears[this.gear - 1] * s.final;
    let rpm = wheelRpm * ratio;
    const idle = s.idle || 0;
    if (!s.electric) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0 && !this.reverse) {
        if (rpm > s.redline * 0.9 && this.gear < s.gears.length) { this.gear++; this.shiftTimer = 0.32; }
        else if (this.gear > 1 && rpm < s.redline * 0.42) { this.gear--; this.shiftTimer = 0.25; }
      }
      if (this.reverse) this.gear = 1;
      rpm = Math.max(idle + throttle * 1500 * (Math.abs(v) < 3 ? 1 : 0), wheelRpm * s.gears[this.gear - 1] * s.final);
    }
    rpm = Math.min(rpm, s.redline * 1.02);
    this.rpm += (rpm - this.rpm) * Math.min(1, dt * 12);
    const shifting = this.shiftTimer > 0.15;
    let engineForce = 0;
    if (Math.abs(drive) > 0.01 && !shifting) {
      const tq = this.torqueAt(Math.max(this.rpm, idle + 300)) * (s.electric ? s.gears[0] : s.gears[this.gear - 1] * s.final);
      engineForce = (tq / s.wheelRadius) * drive * 0.92 * (tu ? tu.power : 1) * cb * cb;
      // power limit
      const pmax = s.power * (tu ? tu.power : 1) * cb * cb / Math.max(Math.abs(v) / cb, 4);
      engineForce = Math.sign(engineForce) * Math.min(Math.abs(engineForce), pmax);
      if (this.rpm >= s.redline && !s.electric) engineForce *= 0.2;
    } else if (!s.electric && Math.abs(v) > 1) {
      // engine braking
      brakeForce += 0.02 * s.mass * (this.rpm / s.redline);
    }
    const driven = s.drive === 'fwd' ? [0, 1] : s.drive === 'rwd' ? [2, 3] : [0, 1, 2, 3];
    for (let i = 0; i < 4; i++) c.setWheelEngineForce(i, driven.includes(i) ? engineForce / driven.length : 0);
    // brakes: rapier "brake" is an impulse limit (N*s per step)
    const bImp = (brakeForce * dt) / 4;
    for (let i = 0; i < 4; i++) c.setWheelBrake(i, bImp);
    // handbrake: lock rears and reduce their grip (drift)
    const hb = inp.handbrake;
    c.setWheelBrake(2, bImp + hb * s.mass * 2.0 * dt / 2);
    c.setWheelBrake(3, bImp + hb * s.mass * 2.0 * dt / 2);
    const gm = tu ? tu.grip : 1;
    c.setWheelFrictionSlip(0, s.grip * gm); c.setWheelFrictionSlip(1, s.grip * gm);
    c.setWheelFrictionSlip(2, s.grip * gm * (1 - hb * 0.62));
    c.setWheelFrictionSlip(3, s.grip * gm * (1 - hb * 0.62));
    const side = s.side ?? SIDE;
    c.setWheelSideFrictionStiffness(2, side * (1 - hb * 0.5));
    c.setWheelSideFrictionStiffness(3, side * (1 - hb * 0.5));

    c.updateVehicle(dt, undefined, groups(GROUP.VEHICLE, GROUP.STATIC | GROUP.VEHICLE), (col) => col.handle !== this.collider.handle);

    // --- aerodynamics, rolling resistance, downforce
    const sp = this.speed;
    if (sp > 0.1) {
      const drag = 0.5 * RHO * s.cd * s.area * sp;
      const roll = 0.012 * s.mass * 9.81 / sp;
      const k = (drag + roll) * dt;
      b.applyImpulse({ x: -lv.x * k, y: -lv.y * k * 0.2, z: -lv.z * k }, true);
      const down = s.down * 0.5 * RHO * sp * sp * dt;
      // downforce along the car's local down axis
      const ux = 2 * (rot.x * rot.y - rot.w * rot.z), uy = 1 - 2 * (rot.x * rot.x + rot.z * rot.z), uz = 2 * (rot.y * rot.z + rot.w * rot.x);
      let contact = 0; for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) contact++;
      if (contact >= 2) b.applyImpulse({ x: -ux * down, y: -uy * down, z: -uz * down }, true);
    }
    // anti-roll / stability assist: damp roll & pitch rates a little when grounded
    let grounded = 0; for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) grounded++;
    this.airborne = grounded === 0;
    const av = b.angvel();
    if (s.tracked && grounded >= 2) {
      // tracks turn the hull on the spot (opposite track speeds): yaw rate straight from the steering
      const want = -inp.steer * (0.85 - Math.min(0.45, Math.abs(v) * 0.03)) * (this.engineOn ? 1 : 0);
      if (Math.abs(inp.steer) > 0.05 || Math.abs(av.y) > 0.02) b.setAngvel({ x: av.x, y: av.y + (want - av.y) * Math.min(1, dt * 5), z: av.z }, true);
    } else if (grounded >= 3) {
      // yaw stability: limit spin at speed unless handbraking
      const yawLimit = 2.2 - Math.min(1.2, sp * 0.02) + hb * 1.5;
      if (Math.abs(av.y) > yawLimit) b.setAngvel({ x: av.x, y: Math.sign(av.y) * yawLimit, z: av.z }, true);
    } else if (grounded === 0) {
      // air control (small) for fun jumps
      b.applyTorqueImpulse({ x: 0, y: -inp.steer * s.mass * 0.6 * dt, z: 0 }, true);
    }
    for (let i = 0; i < 4; i++) {
      const si = c.wheelSideImpulse(i) || 0, fi = c.wheelForwardImpulse(i) || 0;
      this.slip[i] = c.wheelIsInContact(i) ? Math.min(1, (Math.abs(si) / (s.mass * dt * 3.5)) + hb * (i > 1 ? Math.min(1, sp / 12) : 0) + Math.abs(fi) / (s.mass * dt * 12)) : 0;
    }
  }

  /** Flip upright (used for R / respawn). */
  reset(x, y, z, heading) {
    const s = Math.sin(heading / 2), c = Math.cos(heading / 2);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: s, z: 0, w: c }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true); this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  isUpsideDown() { const r = this.body.rotation(); const uy = 1 - 2 * (r.x * r.x + r.z * r.z); return uy < 0.2; }

  dispose() {
    this.physics.colliderOwner.delete(this.collider.handle);
    this.physics.world.removeVehicleController(this.ctrl);
    this.physics.world.removeRigidBody(this.body);
  }
}
