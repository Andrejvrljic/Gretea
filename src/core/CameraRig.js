import { SEA_LEVEL } from '../world/CityLayout.js';
import * as THREE from 'three';
import { clamp, damp, dampAngle, angleDiff } from './utils.js';
import { GROUP, groups } from '../physics/Physics.js';

/** Third-person camera for walking and driving with collision, look-behind and speed effects. */
export class CameraRig {
  constructor(camera, physics, settings) {
    this.camera = camera; this.physics = physics; this.settings = settings;
    this.yaw = 0; this.pitch = 0.18; this.dist = 3.6;
    this.mode = 'foot';
    this.idleLook = 0; this.shake = 0;
    this.carYaw = 0; this.carDistMode = 0; // 0 normal, 1 far, 2 hood
    this.pos = new THREE.Vector3(); this.target = new THREE.Vector3();
    this.baseFov = settings.get('fov');
    this._ray = { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 0 } };
    this.firstPerson = !!settings.get('firstPerson'); // on foot: ego view (V / SICHT), remembered
    this.fpActive = false; // ego view is being used right now (on foot, alive, not swimming)
    this._eye = new THREE.Vector3(); this._eyeOk = false;
  }

  cycleView() { this.carDistMode = (this.carDistMode + 1) % 3; }

  /** V on foot: switch between the over-the-shoulder view and the ego view. */
  toggleFirstPerson() {
    this.firstPerson = !this.firstPerson;
    this.settings.set('firstPerson', this.firstPerson);
    if (!this.firstPerson) this.pitch = clamp(this.pitch, -0.55, 1.2);
    this._eyeOk = false;
    return this.firstPerson;
  }

  /** Show the own head again (cameras that bypass update(), e.g. aircraft). */
  releaseHead(player) { if (this.fpActive || this._headShadow?.visible) this._hideHead(player, false); this.fpActive = false; }

  /** The player's head bone (hidden in the ego view so it never sits in front of the camera). */
  _head(player) {
    const root = player.char?.root; if (!root) return null;
    if (this._headRoot !== root) {
      this._headRoot = root; this._headBone = null;
      root.traverse((o) => { if (!this._headBone && o.isBone && /(^|[:_]|mixamorig)Head$/i.test(o.name)) this._headBone = o; });
    }
    return this._headBone;
  }

  /** Hide / show the own head; an invisible stand-in keeps the head in the shadow. */
  _hideHead(player, hide) {
    const hb = this._head(player);
    if (hb) hb.scale.setScalar(hide ? 0.001 : 1);
    if (hide && hb && !this._headShadow) {
      const m = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      this._headShadow = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 8), m);
      this._headShadow.scale.set(1, 1.25, 1.1); this._headShadow.castShadow = true; this._headShadow.receiveShadow = false; this._headShadow.frustumCulled = false;
      this._headShadow.name = 'fp-head-shadow';
      this.camera.parent?.isScene ? this.camera.parent.add(this._headShadow) : player.char.root.parent?.add(this._headShadow);
    }
    if (this._headShadow) {
      this._headShadow.visible = !!(hide && hb);
      if (hide && hb) { hb.getWorldPosition(this._headShadow.position); this._headShadow.position.y += 0.1; }
    }
  }

  addShake(a) { this.shake = Math.min(1.5, this.shake + a); }

  update(dt, input, player) {
    // sniper scope (set by the combat code): strong zoom, much finer mouse
    this.scopeK = (this.scopeK || 0) + ((this.scope || 0) - (this.scopeK || 0)) * Math.min(1, dt * 12);
    const sens = 0.0022 * this.settings.get('mouseSensitivity') * (1 - 0.45 * (this.aimK || 0)) * (1 - 0.75 * this.scopeK); // finer while aiming
    const { dx, dy } = input.lookDelta();
    const inv = this.settings.get('invertY') ? -1 : 1;
    if (Math.abs(dx) + Math.abs(dy) > 0.5) this.idleLook = 0; else this.idleLook += dt;
    this.yaw -= dx * sens;
    const fpNow = this.firstPerson && !player.vehicle && !player.seat?.lie && !player.swimming && !player.dead && !player.ragdoll && !player.flying;
    this.pitch = fpNow ? clamp(this.pitch + dy * sens * inv, -1.25, 1.25) : clamp(this.pitch + dy * sens * inv, -0.55, 1.2);
    if (input.mouse.wheel && !player.vehicle) {
      // scroll all the way in: ego view; scroll out of it: back over the shoulder
      if (this.firstPerson) { if (input.mouse.wheel > 0) { this.toggleFirstPerson(); this.dist = 2.2; } }
      else if (input.mouse.wheel < 0 && this.dist <= 2.2 + 1e-3) this.toggleFirstPerson();
      else this.dist = clamp(this.dist + input.mouse.wheel * 0.5, 2.2, 7);
    } else if (input.mouse.wheel) this.dist = clamp(this.dist + input.mouse.wheel * 0.5, 2.2, 7);
    const cam = this.camera;
    let fovTarget = this.baseFov;
    const v = player.vehicle;
    if (!fpNow) { if (this.fpActive || this._headShadow?.visible) this._hideHead(player, false); if (v) this.fpActive = false; }
    if (v) {
      const fwd = v.forward(new THREE.Vector3());
      const carYaw = Math.atan2(fwd.x, fwd.z);
      const speed = v.speed;
      // auto-recenter behind the car when the mouse is idle and the car moves
      if (this.idleLook > 1.2 && speed > 2) {
        const look = v.forwardSpeed < -3 ? carYaw + Math.PI : carYaw;
        this.yaw = dampAngle(this.yaw, look, 3.0, dt);
        this.pitch = damp(this.pitch, 0.16, 2, dt);
      }
      let yaw = this.yaw;
      if (input.action('lookBehind')) yaw = carYaw + Math.PI;
      const size = v.spec.halfExtents[2];
      const far = this.carDistMode === 1 ? 1.45 : 1;
      if (this.carDistMode === 2) {
        // hood / bumper cam
        const p = new THREE.Vector3(0, 0.55 + v.spec.halfExtents[1], size * 0.15).applyQuaternion(v.quaternion).add(v.position);
        cam.position.copy(p);
        const look = new THREE.Vector3(0, 0.45 + v.spec.halfExtents[1], size + 20).applyQuaternion(v.quaternion).add(v.position);
        cam.lookAt(look);
      } else {
        const d = (size * 2.0 + 2.2) * far + speed * 0.025;
        const h = 1.3 + v.spec.halfExtents[1] * 1.6;
        const tgt = this.target.copy(v.position).add(new THREE.Vector3(0, h * 0.55, 0));
        const ox = -Math.sin(yaw) * Math.cos(this.pitch) * d, oz = -Math.cos(yaw) * Math.cos(this.pitch) * d;
        const want = new THREE.Vector3(tgt.x + ox, tgt.y + Math.sin(this.pitch) * d + h * 0.35, tgt.z + oz);
        this._collide(tgt, want, v.body);
        this.pos.lerp(want, 1 - Math.exp(-14 * dt));
        if (this.pos.distanceToSquared(want) > 400) this.pos.copy(want);
        cam.position.copy(this.pos);
        cam.lookAt(tgt);
      }
      fovTarget += clamp((speed - 15) * 0.25, 0, 16);
      this.shake += Math.max(0, speed - 45) * 0.0006;
    } else if (fpNow) {
      // ego view: eyes at the head (the head itself is hidden), a little in front of the body's centre
      if (!this.fpActive) { this.fpActive = true; this._eyeOk = false; }
      this._hideHead(player, true);
      const hb = this._headBone;
      const hy = hb ? hb.getWorldPosition(this.target).y + 0.09 : player.position.y + 1.62;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      // eyes a little in front of the body's centre; looking down they lean forward (you see your chest and legs,
      // not into the collar); never through a wall in front
      let fwd = 0.1 + 0.26 * Math.max(0, Math.sin(this.pitch));
      const hit = this.physics.raycast({ x: player.position.x, y: hy, z: player.position.z }, { x: fx, y: 0, z: fz }, fwd + 0.22, groups(GROUP.SENSOR, GROUP.STATIC), null);
      if (hit) fwd = Math.max(-0.12, Math.min(fwd, hit.toi - 0.22));
      const want = this._eye.set(player.position.x + fx * fwd, hy, player.position.z + fz * fwd);
      // no head bob from the animation: the height follows smoothly, the position exactly
      if (!this._eyeOk || Math.abs(this._fpY - hy) > 1.2) { this._fpY = hy; this._eyeOk = true; } else this._fpY = damp(this._fpY, hy, 9, dt);
      want.y = this._fpY;
      cam.position.copy(want);
      const cp = Math.cos(this.pitch);
      cam.lookAt(want.x + fx * cp, want.y - Math.sin(this.pitch), want.z + fz * cp);
      this.pos.copy(want);
      this.aimK = (this.aimK || 0) + ((player.aiming ? 1 : 0) - (this.aimK || 0)) * Math.min(1, dt * 10);
      fovTarget += 8 - 12 * this.aimK; // a slightly wider view in first person, narrower while aiming
      if (player.speed > 6) fovTarget += 4;
      if (this.scopeK > 0.01) fovTarget += (11 - fovTarget) * this.scopeK;
    } else {
      if (this.fpActive) { this.fpActive = false; this.pitch = clamp(this.pitch, -0.55, 1.2); }
      // swimming at the surface: camera stays above the water; while diving it follows under water
      const diving = player.swimming && player.diving;
      if (player.swimming && !diving) this.pitch = Math.max(this.pitch, 0.18);
      const head = this.target.set(player.position.x, player.swimming ? (diving ? player.char.root.position.y + 0.4 : SEA_LEVEL + 0.55) : player.position.y + 1.55, player.position.z);
      // aiming: closer over-the-shoulder view with a narrower field of view
      this.aimK = (this.aimK || 0) + ((player.aiming ? 1 : 0) - (this.aimK || 0)) * Math.min(1, dt * 10);
      const d = this.dist + (1.55 - this.dist) * this.aimK;
      const cy = Math.cos(this.pitch);
      // shoulder offset to the right
      const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      const shoulder = right.multiplyScalar(0.45 + 0.2 * this.aimK);
      fovTarget -= 14 * this.aimK;
      const want = new THREE.Vector3(head.x - Math.sin(this.yaw) * cy * d, head.y + Math.sin(this.pitch) * d, head.z - Math.cos(this.yaw) * cy * d).add(shoulder);
      const focus = head.clone().add(shoulder);
      this._collide(focus, want, null);
      this.pos.lerp(want, 1 - Math.exp(-25 * dt));
      if (this.pos.distanceToSquared(want) > 100) this.pos.copy(want);
      cam.position.copy(this.pos);
      cam.lookAt(focus);
      if (player.speed > 6) fovTarget += 5;
      if (this.scopeK > 0.01) fovTarget += (11 - fovTarget) * this.scopeK;
    }
    // shake
    if (this.shake > 0.001) {
      const s = this.shake * 0.06;
      cam.rotation.x += (Math.random() - 0.5) * s; cam.rotation.y += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-4 * dt);
    }
    cam.fov = this.scopeK > 0.01 && !v ? damp(cam.fov, fovTarget, 14, dt) : damp(cam.fov, fovTarget, 3, dt);
    cam.updateProjectionMatrix();
  }

  /** Pull the camera in front of obstacles. */
  _collide(from, to, excludeBody) {
    const dir = to.clone().sub(from); const len = dir.length(); if (len < 0.01) return;
    dir.divideScalar(len);
    const hit = this.physics.raycast({ x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z }, len, groups(GROUP.SENSOR, GROUP.STATIC), excludeBody);
    if (hit) to.copy(from).addScaledVector(dir, Math.max(0.4, hit.toi - 0.25));
    if (to.y < 0.3) to.y = 0.3;
  }

  /** The camera's horizontal facing angle (for camera-relative movement). */
  get facingYaw() { return this.yaw; }
}
