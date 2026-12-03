import * as THREE from 'three';
import { VehiclePhysics, VEHICLE_SPECS } from './VehiclePhysics.js';
import { buildProceduralCar, fitGltfCar, PAINTS, lightMats, buildLods, lodGeometries, meshoptReady, LOD_CFG, carDetail } from './VehicleModels.js';
import { rng } from '../core/utils.js';

const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

/** Factory + registry of vehicles. */
export class VehicleFactory {
  constructor(engine, assets, physics) { this.engine = engine; this.assets = assets; this.physics = physics; this.gltf = {}; this.templates = {}; this.lodTools = { buildLods, LOD_CFG }; }
  async load() {
    const [sports, concept] = await Promise.all([this.assets.model('vehicles/sports.glb'), this.assets.model('vehicles/concept.glb')]);
    this.gltf.sports = sports; this.gltf.concept = concept;
    carDetail.metal = (await this.assets.pbr('metal_plate_02', { arm: false })).map; // brushed metal for all rims
    // scanned tyre (Poly Haven "old_tyre", CC0) for all procedural cars
    const tyre = await this.assets.model('props/old_tyre.glb');
    tyre.scene.traverse((o) => { if (o.isMesh && !carDetail.tyre) { o.updateWorldMatrix(true, false); const g = o.geometry.clone().applyMatrix4(o.matrixWorld); carDetail.tyre = { geometry: g, material: this.engine.prepMaterial(o.material) }; } });
    await meshoptReady;
  }
  /**
   * Each vehicle type is built only once (template); further cars are cheap clones that share the geometry
   * and only get their own paint and light materials. Avoids 70-150 ms hitches whenever a new car appears.
   */
  build(type, color) {
    let t = this.templates[type];
    if (!t) {
      t = this.templates[type] = this._buildRaw(type, color);
      const mark = (o) => o.traverse((m) => { if (m.geometry) m.geometry.userData.shared = true; });
      mark(t.shell); t.wheels.forEach(mark);
      // detailed GLB cars get distance LODs (the procedural cars are already light)
      if (LOD_CFG.enabled && (type === 'sports' || type === 'concept')) { buildLods(t.shell); t.wheels.forEach((w) => buildLods(w)); }
    }
    let paint = null;
    if (t.paint) { paint = t.paint.clone(); paint.userData = {}; this.engine.prepMaterial(paint); paint.color.set(color); }
    const lights = lightMats();
    const swap = (root) => root.traverse((m) => {
      if (!m.isMesh) return;
      if (t.paint && m.material === t.paint) m.material = paint;
      else if (m.material === t.lights.material) m.material = lights.material;
    });
    const shell = t.shell.clone(); swap(shell);
    const wheels = t.wheels.map((w) => { const c = w.clone(); swap(c); return c; });
    return { shell, wheels, lights, paint, height: t.height, wheelRadius: t.wheelRadius };
  }

  _buildRaw(type, color) {
    const spec = VEHICLE_SPECS[type];
    if (type === 'sports') return fitGltfCar(this.gltf.sports, ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'], spec, this.engine, { color, paintMatch: /^Body_Color$/ });
    if (type === 'concept') return fitGltfCar(this.gltf.concept, ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'], spec, this.engine, { color, paintMatch: /^Paint 1/ });
    return buildProceduralCar(type, color, this.engine);
  }
  create(type, pos, heading, { color, seed = 1 } = {}) {
    const r = rng(seed);
    const col = color ?? (type === 'taxi' ? 0xf2c21b : type === 'police' ? 0x0d0d10 : PAINTS[Math.floor(r() * PAINTS.length)]);
    return new Vehicle(this, type, pos, heading, col);
  }
}

export class Vehicle {
  constructor(factory, type, pos, heading, color) {
    this.factory = factory; this.type = type; this.color = color;
    this.spec = VEHICLE_SPECS[type];
    this.phys = new VehiclePhysics(factory.physics, this.spec, pos, heading);
    this.phys.owner = this;
    const model = factory.build(type, color);
    this.model = model;
    this.root = new THREE.Group(); this.root.name = 'vehicle-' + type;
    // visual ground offset: model ground (y=0) sits ride-height below the physics origin
    const s = this.spec;
    this.rideOffset = -(s.wheelRadius + s.susp.rest * 0.62 - 0.05);
    model.shell.position.y = this.rideOffset;
    this.root.add(model.shell);
    this.wheels = model.wheels;
    this.wheels.forEach((w) => this.root.add(w));
    factory.engine.scene.add(this.root);
    this.lightsOn = false; this.siren = false; this.sirenT = 0;
    this.driver = null; // 'player' | npc object
    this.isTraffic = false;
    this.damage = 0; this.smoke = 0;
    this.prevPos = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.position = new THREE.Vector3(); this.quaternion = new THREE.Quaternion();
    this.sync(1);
  }

  get body() { return this.phys.body; }
  get speed() { return this.phys.speed; }
  get forwardSpeed() { return this.phys.forwardSpeed; }

  forward(out = new THREE.Vector3()) { return out.set(0, 0, 1).applyQuaternion(this.quaternion); }

  /** Copy physics state to visuals. */
  sync() {
    const t = this.phys.body.translation(), r = this.phys.body.rotation();
    this.position.set(t.x, t.y, t.z); this.quaternion.set(r.x, r.y, r.z, r.w);
    this.root.position.copy(this.position); this.root.quaternion.copy(this.quaternion);
    const c = this.phys.ctrl;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i]; if (!w) continue;
      const wp = this.phys.wheelPos[i];
      const len = c.wheelSuspensionLength(i) ?? this.spec.susp.rest;
      w.position.set(wp[0], wp[1] - len, wp[2]);
      _e.set(c.wheelRotation(i) || 0, c.wheelSteering(i) || 0, 0, 'YXZ');
      w.quaternion.setFromEuler(_e);
    }
  }

  /**
   * Physics LOD: unattended cars that have come to rest are put to sleep and skip the
   * (expensive) raycast-vehicle update until something hits them. Returns true if stepped.
   */
  physicsStep(dt) {
    const b = this.phys.body;
    if (!b.isEnabled()) return false;
    const unattended = !this.driver && !this.isTraffic && !this.police;
    if (unattended) {
      if (b.isSleeping()) return false;
      const lv = b.linvel(), av = b.angvel();
      const still = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z < 0.03 && av.x * av.x + av.y * av.y + av.z * av.z < 0.02;
      this._idleT = still ? (this._idleT || 0) + dt : 0;
      if (this._idleT > 1.2) { this.setInput(0, 0, 0, 1); b.sleep(); this._idleT = 0; return false; }
    } else this._idleT = 0;
    this.phys.step(dt);
    return true;
  }

  setInput(throttle, brake, steer, handbrake) {
    const i = this.phys.input; i.throttle = throttle; i.brake = brake; i.steer = steer; i.handbrake = handbrake;
  }

  /** Distance LOD: geometric detail levels, hide far vehicles, drop shadows at mid range. */
  lod(camPos) {
    const d = this.position.distanceTo(camPos);
    const vis = d < (this.driver ? 520 : 300);
    if (this.root.visible !== vis) this.root.visible = vis;
    if (this.hasLods !== false && vis) {
      // switch distances grow with the screen resolution so the simplification always stays below ~1 px
      const k = this.factory.engine.lodScale || 1, cur = this._lodLevel ?? 0;
      const t1 = (cur >= 1 ? 14.5 : 17.5) * k, t2 = (cur === 2 ? 43.5 : 46.5) * k; // hysteresis: no flicker at the border
      const level = d > t2 ? 2 : d > t1 ? 1 : 0;
      if (level !== cur) this._setLod(level);
    }
    const sh = d < 70;
    if (this._sh !== sh) { this._sh = sh; this.root.traverse((o) => { if (o.isMesh) o.castShadow = sh; }); }
  }

  _setLod(level) {
    let any = false;
    this.root.traverse((m) => {
      if (!m.isMesh) return;
      const hi = m._lodHi || m.geometry, lods = lodGeometries.get(hi);
      if (!lods) return;
      m._lodHi = hi; any = true;
      m.geometry = level === 0 ? hi : lods[level - 1];
    });
    this._lodLevel = level;
    if (!any) this.hasLods = false; // procedural car: nothing to switch, skip from now on
  }

  update(dt, night) {
    const L = this.model.lights;
    const braking = this.phys.input.brake > 0.1 && !this.phys.reverse;
    const tailBase = this.lightsOn || night > 0.4 ? 1.4 : 0.35;
    L.tail.color.setRGB(braking ? 9 : tailBase, braking ? 0.2 : tailBase * 0.05, braking ? 0.15 : tailBase * 0.04);
    const head = this.lightsOn || night > 0.4;
    L.head.color.setRGB(head ? 12 : 0.85, head ? 11.5 : 0.85, head ? 10 : 0.8);
    L.reverse.color.setScalar(this.phys.reverse && this.phys.input.brake > 0.1 ? 6 : 0.3);
    if (this.siren) {
      this.sirenT += dt;
      const ph = Math.floor(this.sirenT * 6) % 2;
      L.sirenR.color.setRGB(ph ? 14 : 0.2, 0.1, 0.1); L.sirenB.color.setRGB(0.1, 0.2, ph ? 0.2 : 14);
    } else { L.sirenR.color.setRGB(0.3, 0.02, 0.02); L.sirenB.color.setRGB(0.02, 0.05, 0.3); }
  }

  dispose() {
    this.phys.dispose();
    this.root.removeFromParent();
    this.root.traverse((o) => { if (o.isMesh && o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
    this.model.paint?.dispose(); this.model.lights?.material?.dispose();
  }
}
