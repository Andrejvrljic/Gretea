import * as THREE from 'three';
import { VehiclePhysics, VEHICLE_SPECS } from './VehiclePhysics.js';
import { buildProceduralCar, fitGltfCar, PAINTS, lightMats, buildLods, lodGeometries, meshoptReady, LOD_CFG, carDetail, addRoofExtras, buildProxy, proxyRestMaterial } from './VehicleModels.js';

/**
 * Every car type uses one of the two realistic models (Aurora EV / Veloce GT) with its own paint and roof
 * extras. The types take over the model's dimensions (so wheels sit exactly in the arches) and keep their
 * own driving behaviour (mass, power, gearing, drive, grip).
 */
export const REALISTIC_BASE = { sedan: 'concept', taxi: 'concept', suv: 'concept', van: 'concept', pickup: 'concept', police: 'sports' };
for (const [type, base] of Object.entries(REALISTIC_BASE)) {
  const s = VEHICLE_SPECS[type], b = VEHICLE_SPECS[base];
  Object.assign(s, { wheelRadius: b.wheelRadius, wheelBase: b.wheelBase, track: b.track, halfExtents: [...b.halfExtents], comY: b.comY, susp: { ...b.susp } });
}
import { rng } from '../core/utils.js';
import { buildTankModel, tankParts } from './MilitaryVehicles.js';

const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _m4 = new THREE.Matrix4();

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
    if (!t && REALISTIC_BASE[type]) {
      // shares the base model's geometry (and LODs); only roof extras are added
      this.build(REALISTIC_BASE[type], color);
      const bt = this.templates[REALISTIC_BASE[type]];
      t = this.templates[type] = { ...bt, shell: bt.shell.clone() };
      addRoofExtras(t.shell, type, bt.lights, bt.height);
    }
    if (!t) {
      t = this.templates[type] = this._buildRaw(type, color);
      const mark = (o) => o.traverse((m) => { if (m.geometry) m.geometry.userData.shared = true; });
      mark(t.shell); t.wheels.forEach(mark);
      // detailed GLB cars get distance LODs (the procedural cars are already light)
      if (LOD_CFG.enabled && (type === 'sports' || type === 'concept')) { buildLods(t.shell); t.wheels.forEach((w) => buildLods(w)); }
      // far proxy (one simplified body in the car's paint + one merged rest) for the detailed models
      if (type === 'sports' || type === 'concept') {
        t.proxy = buildProxy(t.shell, t.paint, t.lights.material);
        t.wheelProxy = buildProxy(t.wheels[0], null, t.lights.material, 0.02).restGeo;
      }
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
    shell.traverse((m) => { if (m.isMesh && m.material === lights.material) m.userData.keep = true; });
    let hasProxy = false;
    if (t.proxy) {
      const add = (parent, geo, mat) => { if (!geo) return; const m = new THREE.Mesh(geo, mat); m.userData.proxy = true; m.visible = false; m.castShadow = true; m.receiveShadow = true; parent.add(m); };
      add(shell, t.proxy.paintGeo, paint || t.paint); add(shell, t.proxy.restGeo, proxyRestMaterial(this.engine));
      // near: the detailed model casts no shadow itself; an invisible copy of the proxy does (2 instead of ~80 shadow draw calls)
      for (const geo of [t.proxy.paintGeo, t.proxy.restGeo]) if (geo) { const sm = new THREE.Mesh(geo, SHADOW_ONLY); sm.userData.shadowProxy = true; sm.castShadow = true; shell.add(sm); }
      hasProxy = true;
    }
    return { shell, wheels, lights, paint, height: t.height, wheelRadius: t.wheelRadius, hasProxy };
  }

  /**
   * Wheels of far cars: one InstancedMesh per detailed model (all far wheels in one draw call),
   * filled every frame from the wheels' current positions.
   */
  updateFarWheels(vehicles) {
    const fw = this.farWheels || (this.farWheels = {});
    for (const k in fw) fw[k].count = 0;
    const m = _m4;
    for (const v of vehicles) {
      if (!v.model.hasProxy || !(v._lodLevel >= 1) || !v.root.visible) continue;
      const base = REALISTIC_BASE[v.type] || v.type, t = this.templates[base];
      let im = fw[base];
      if (!im) {
        im = fw[base] = new THREE.InstancedMesh(t.wheelProxy, proxyRestMaterial(this.engine), 512);
        im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; im.count = 0; this.engine.scene.add(im);
      }
      v.root.updateMatrix();
      v.wheels.forEach((w, i) => { if (im.count >= 512) return; w.updateMatrix(); m.multiplyMatrices(v.root.matrix, w.matrix); const sp = v._spin?.[i]; if (sp && sp !== w) { sp.updateMatrix(); m.multiply(sp.matrix); } im.setMatrixAt(im.count++, m); });
    }
    for (const k in fw) fw[k].instanceMatrix.needsUpdate = true;
  }

  _buildRaw(type, color) {
    const spec = VEHICLE_SPECS[type];
    if (type === 'tank') return buildTankModel(this.engine);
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
    // the spinning part of each wheel (brake calipers stay outside it); visual spin angles
    this._spin = this.wheels.map((w) => w.getObjectByName('spin') || w);
    this._spinAng = [0, 0, 0, 0]; this._spinPrev = [null, null, null, null];
    factory.engine.scene.add(this.root);
    this.lightsOn = false; this.siren = false; this.sirenT = 0;
    this.driver = null; // 'player' | npc object
    this.isTraffic = false;
    this.damage = 0; this.smoke = 0;
    this.prevPos = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.position = new THREE.Vector3(); this.quaternion = new THREE.Quaternion();
    if (type === 'tank') this.tank = tankParts(model.shell, factory.engine);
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
      // steering turns the whole wheel; only the spinning part rotates about the axle. The visible spin per frame
      // is capped (~20 deg) so fast wheels never strobe or seem to turn backwards (wagon-wheel effect).
      const rot = c.wheelRotation(i) || 0, prev = this._spinPrev[i];
      let d = prev === null ? 0 : rot - prev; this._spinPrev[i] = rot;
      if (!Number.isFinite(d)) d = 0;
      this._spinAng[i] = (this._spinAng[i] + Math.max(-0.35, Math.min(0.35, d))) % (Math.PI * 2);
      const sp = this._spin[i];
      if (sp === w) { _e.set(this._spinAng[i], c.wheelSteering(i) || 0, 0, 'YXZ'); w.quaternion.setFromEuler(_e); }
      else { w.rotation.set(0, c.wheelSteering(i) || 0, 0); sp.rotation.x = this._spinAng[i]; }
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
      const t1 = (cur >= 1 ? 26 : 29) * k, t2 = (cur === 2 ? 66 : 70) * k; // hysteresis: no flicker at the border
      const level = d > t2 ? 2 : d > t1 ? 1 : 0;
      if (level !== cur) this._setLod(level);
    }
    const sh = d < 70;
    if (this._sh !== sh) {
      this._sh = sh;
      const px = this.model.hasProxy;
      this.root.traverse((o) => { if (o.isMesh) o.castShadow = sh && (!px || o.userData.proxy || o.userData.shadowProxy); });
    }
  }

  _setLod(level) {
    if (this.model.hasProxy) {
      // far: simplified proxy (2 draw calls) instead of the full detailed model
      const far = level >= 1;
      this.model.shell.traverse((o) => { if (!o.isMesh) return; o.visible = o.userData.proxy ? far : o.userData.shadowProxy ? !far : (o.userData.keep ? true : !far); });
      for (const w of this.wheels) w.visible = !far; // far wheels are drawn instanced by the factory
      this._lodLevel = level; return;
    }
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
