import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';
import { AnimState } from './Characters.js';
import { applySwimPose } from '../gameplay/Combat.js';
import { waveHeight } from '../world/Ocean.js';
import { dampAngle, clamp } from '../core/utils.js';
import { SEA_LEVEL } from '../world/CityLayout.js';

// walking (Alt/C), normal running and sprinting (Shift) speeds in m/s
const WALK = 2.4, RUN = 6.0, SPRINT = 9.5, SWIM = 1.6;
const GRAVITY = 20;

export class Player {
  constructor(game, charKey, pos) {
    this.game = game;
    const lib = game.characters;
    this.char = lib.create(charKey, { seed: 7, variation: false });
    Player.styleOutfit(this.char);
    this.anim = new AnimState(this.char);
    this.anim.play('idle', 0);
    game.engine.scene.add(this.char.root);
    const R = game.physics.world;
    this.body = R.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + 0.95, pos.z));
    this.collider = R.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.32).setCollisionGroups(groups(GROUP.CHARACTER, GROUP.STATIC | GROUP.VEHICLE)), this.body);
    this.ctrl = R.createCharacterController(0.03);
    this.ctrl.enableAutostep(0.45, 0.25, false);
    this.ctrl.enableSnapToGround(0.35);
    this.ctrl.setMaxSlopeClimbAngle(50 * Math.PI / 180);
    this.ctrl.setApplyImpulsesToDynamicBodies(true);
    this.ctrl.setCharacterMass(80);
    this.position = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.velocity = new THREE.Vector3();
    this.heading = 0; this.vy = 0; this.grounded = true; this.swimming = false;
    this.vehicle = null; this.health = 100; this.armor = 0;
    this.speed = 0; this.dead = false; this.knockTimer = 0;
    this.stepPhase = 0;
  }

  /** Give the protagonist a distinctive dark outfit (the stock suit is skin-coloured from behind). */
  static styleOutfit(char) {
    char.mesh.traverse((o) => {
      if (!o.isMesh) return; const n = (o.material.name || '').toLowerCase();
      if (/outfit_top/.test(n)) o.material.color.setRGB(0.32, 0.42, 0.62);
      if (/outfit_bottom/.test(n)) o.material.color.setRGB(0.28, 0.3, 0.36);
    });
  }

  get inVehicle() { return !!this.vehicle; }

  teleport(x, y, z, heading = this.heading) {
    this.seat = null;
    this.body.setTranslation({ x, y: y + 0.95, z }, true); this.body.setNextKinematicTranslation({ x, y: y + 0.95, z });
    this.position.set(x, y, z); this.heading = heading; this.vy = 0;
  }

  /** Movement for one fixed physics step. */
  physicsStep(dt, input, camYaw) {
    if (this.vehicle || this.dead || this.ragdoll) return;
    const afx = this.game.adminFx, B = afx?.boost;
    if (afx?.frozen) { this.velocity.set(0, 0, 0); this.vy = 0; this.speed = 0; return; } // frozen by an admin
    if (this.seat) { // sitting / lying on furniture: moving or jumping gets you up
      const a = input.moveAxis();
      if (Math.hypot(a.x, a.y) > 0.5 || input.action('jump')) this.standUp(); else { this.speed = 0; this.velocity.set(0, 0, 0); this.vy = 0; }
      return;
    }
    if (this.game.eating?.active && this.grounded) { // eating: standing still; moving stops it
      const a = input.moveAxis();
      if (Math.hypot(a.x, a.y) > 0.5 || input.action('jump')) this.game.eating.cancel(); else { this.speed = 0; this.velocity.set(0, 0, 0); this.vy = 0; return; }
    }
    if (this.flying) { this._fly(dt, input, camYaw); return; }
    const ax = input.moveAxis();
    const len = Math.min(1, Math.hypot(ax.x, ax.y));
    let target = RUN;
    if (input.action('sprint')) target = SPRINT;
    target *= (this.game.shops?.sprintMul ?? 1) * (B?.speed ?? 1); // energy drink, admin speed boost
    if (this.game.combat?.heavy) target *= 0.72; // carrying the minigun
    if (input.action('walk')) target = WALK;
    if (this.swimming) target = SWIM;
    if (this.aiming) target = Math.min(target, 3.2); // careful steps while aiming
    if (this.knockTimer > 0) target = 0;
    // camera-relative direction: camera looks along (sin yaw, cos yaw) on XZ
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -fz, rz = fx; // right vector
    let dx = fx * ax.y + rx * ax.x, dz = fz * ax.y + rz * ax.x;
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    const desired = len > 0.05 ? target * len : 0;
    const accel = this.grounded || this.swimming ? 14 : 3;
    const tvx = dx * desired, tvz = dz * desired;
    this.velocity.x += (tvx - this.velocity.x) * Math.min(1, accel * dt);
    this.velocity.z += (tvz - this.velocity.z) * Math.min(1, accel * dt);
    if ((this.aiming || this.game.cameraRig?.fpActive) && this.knockTimer <= 0) this.heading = dampAngle(this.heading, camYaw, this.aiming ? 18 : 14, dt); // face the crosshair / the ego view (strafe)
    else if (len > 0.05 && this.knockTimer <= 0) this.heading = dampAngle(this.heading, Math.atan2(dx, dz), 10, dt);
    // vertical
    if (this.swimming) {
      // dive with Shift (SPRINT), come up with Space (SPRUNG); stays at the chosen depth
      const downKey = input.down?.('ShiftLeft') || input.down?.('ShiftRight'), upKey = input.down?.('Space');
      this.dive = Math.max(0, Math.min(9, (this.dive || 0) + ((downKey ? 2.2 : 0) - (upKey ? 2.8 : 0)) * dt));
      const waterY = SEA_LEVEL - 1.25 - this.dive; // capsule centre: head just above the surface at dive 0
      this.vy += ((waterY + 0.95) - this.body.translation().y) * 6 * dt - this.vy * 2 * dt;
    } else {
      if (this.grounded && input.action('jump') && this.knockTimer <= 0) { this.vy = 6.2 * Math.sqrt(B?.jump ?? 1); this.grounded = false; this.game.audio?.play('jump'); }
      this.vy -= GRAVITY * (B?.grav ?? 1) * dt;
      if (this.parachute) { this.vy = Math.max(this.vy, -5.5); if (this.grounded) { this.parachute = false; this.game.hud?.notify('Gelandet'); } }
      if (this.grounded && this.vy < 0) this.vy = -2;
    }
    const desiredMove = { x: this.velocity.x * dt, y: this.vy * dt, z: this.velocity.z * dt };
    this.ctrl.computeColliderMovement(this.collider, desiredMove, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(GROUP.CHARACTER, GROUP.STATIC | GROUP.VEHICLE));
    const m = this.ctrl.computedMovement();
    const wasGrounded = this.grounded;
    this.grounded = this.ctrl.computedGrounded();
    if (this.grounded && !wasGrounded && this.vy < -14 * Math.sqrt(B?.jump ?? 1) && !(afx?.safeFall > 0)) this.damage(Math.min(100, (-this.vy - 14) * 9), 'fall');
    if (this.grounded && this.vy < 0) this.vy = 0;
    const t = this.body.translation();
    const nt = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    this.body.setNextKinematicTranslation(nt);
    this.speed = Math.hypot(m.x, m.z) / dt;
    // water check
    this.swimming = nt.y - 0.95 < SEA_LEVEL - 1.15 && !this.game.grenades?.inCrater(nt.x, nt.z); // a deep crater is not the sea
    if (!this.swimming) this.dive = 0;
    else this.dive = Math.min(this.dive || 0, Math.max(0, SEA_LEVEL - 0.3 - nt.y + 0.05)); // not deeper than the sea floor allows
  }

  /** Admin flight: WASD relative to the camera, Space up, Shift down, no collisions. */
  _fly(dt, input, camYaw) {
    const ax = input.moveAxis(), sp = 28 * (this.game.adminFx?.boost.speed ?? 1);
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const dx = fx * ax.y - fz * ax.x, dz = fz * ax.y + fx * ax.x;
    const up = (input.down?.('Space') ? 1 : 0) - (input.down?.('ShiftLeft') || input.down?.('ShiftRight') ? 1 : 0);
    const t = this.body.translation();
    const nt = { x: t.x + dx * sp * dt, y: Math.max(0.95, t.y + up * sp * 0.7 * dt), z: t.z + dz * sp * dt };
    this.body.setNextKinematicTranslation(nt);
    if (Math.hypot(dx, dz) > 0.05) this.heading = dampAngle(this.heading, Math.atan2(dx, dz), 8, dt);
    this.vy = 0; this.grounded = false; this.swimming = false; this.speed = 0;
  }

  /**
   * Sit down / lie down on a piece of furniture. s = { lie, root: {x,y,z} (feet of the figure), yaw, cam: {x,y,z}
   * (point the camera follows), back: {x,y,z,h} (where you stand up again) }. The body stays where it was.
   */
  sitOn(s) {
    this.velocity.set(0, 0, 0); this.vy = 0; this.speed = 0;
    const r = this.char.root;
    s.q0 = r.quaternion.clone(); s.p0 = r.position.clone(); s.t = 0;
    s.q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.lie ? -Math.PI / 2 : 0, s.yaw, 0, 'YXZ'));
    this.seat = s;
  }
  standUp() {
    const s = this.seat; if (!s) return;
    this.teleport(s.back.x, s.back.y, s.back.z, s.back.h);
    this.anim.play('idle', 0.25);
  }

  update(dt) {
    this.knockTimer = Math.max(0, this.knockTimer - dt);
    if (this.ragdoll) return;
    if (this.seat && !this.dead) {
      // on the furniture: the figure glides into place (0.45 s) and holds the pose
      const s = this.seat, r = this.char.root;
      s.t = Math.min(1, s.t + dt / 0.45);
      const k = s.t * s.t * (3 - 2 * s.t);
      r.visible = true;
      r.position.set(s.p0.x + (s.root.x - s.p0.x) * k, s.p0.y + (s.root.y - s.p0.y) * k, s.p0.z + (s.root.z - s.p0.z) * k);
      r.quaternion.slerpQuaternions(s.q0, s.q1, k);
      this.anim.play(s.lie ? 'lie' : 'sit', 0.35);
      this.position.set(s.cam.x, s.cam.y, s.cam.z);
      this.heading = s.yaw; this.speed = 0;
      this.char.mixer.update(dt);
      this.game.eating?.pose(dt); // eating at the table
      return;
    }
    if (this.vehicle) {
      // sit in the car
      const v = this.vehicle;
      this.char.root.visible = v.type !== 'sports' ? false : true;
      const hipH = this.char.height * 0.53;
      const seat = new THREE.Vector3(0.36, v.rideOffset + 0.42 - hipH + 0.12, -0.25).applyQuaternion(v.quaternion).add(v.position);
      this.char.root.position.copy(seat); this.char.root.quaternion.copy(v.quaternion);
      this.anim.play('drive', 0.1);
      this.position.copy(v.position);
      this.char.mixer.update(dt);
      this.game.eating?.pose(dt); // (backpack counter, particles)
      return;
    }
    this.char.root.visible = true;
    const t = this.body.translation();
    this.position.set(t.x, t.y - 0.95, t.z);
    this.char.root.position.copy(this.position);
    if (this.swimming) this.char.root.position.y += 0.05;
    this.char.root.rotation.order = 'YXZ'; this.char.root.rotation.set(0, this.heading, 0);
    // animation selection
    const sp = this.speed;
    if (this.dead) { /* ragdoll drives the body */ }
    else if (this.swimming) {
      // body horizontal (slightly head-down while diving), centred on the swimmer's position
      this.anim.play('idle', 0.3);
      const pitch = 1.45 + (this.diving ? 0.18 : 0);
      this.char.root.rotation.x = pitch;
      const h = this.heading, sp2 = Math.sin(pitch), cp = Math.cos(pitch);
      this._swHead = (this._swHead || new THREE.Vector3()).set(Math.sin(h) * sp2, cp, Math.cos(h) * sp2);
      this._swBelly = (this._swBelly || new THREE.Vector3()).set(Math.sin(h) * cp, -sp2, Math.cos(h) * cp);
      // ride on the actual wave surface (back and head break the water); below it when diving
      const surfaceY = (this.dive || 0) > 0.6 ? this.position.y + 0.8 : waveHeight(this.position.x, this.position.z, this.game.engine.time) - 0.1;
      this.char.root.position.set(this.position.x, surfaceY, this.position.z).addScaledVector(this._swHead, -this.char.height * 0.5);
    }
    else if (this.flying) this.anim.play('idle', 0.3);
    else if (!this.grounded && this.vy > 1) this.anim.play('run', 0.15, 0.2);
    else if (sp < 0.3) this.anim.play('idle', 0.25);
    else if (sp < 2.6) this.anim.play('walk', 0.25, sp / 1.45);
    else this.anim.play('run', 0.2, clamp(sp / 5.2, 0.7, 1.85)); // playback follows the speed (no foot sliding)
    this.char.mixer.update(dt);
    if (this.swimming && !this.dead) {
      // stroke rate follows the swimming speed; slow sculling when treading water
      const amp = Math.min(1, sp / 1.6);
      this.swimPhase = (this.swimPhase || 0) + dt * (0.35 + 0.55 * amp);
      this.diving = (this.dive || 0) > 0.6;
      applySwimPose(this.char, this.swimPhase, this._swHead, this._swBelly, amp);
      this.swimSplash = (this.swimSplash || 0) + dt;
      if (!this.diving && amp > 0.3 && this.swimSplash > 0.55) { this.swimSplash = 0; this.game.audio?.play('step', { speed: 0.4 }); }
    }
    this.game.combat?.pose(dt);
    this.game.eating?.pose(dt);
    // parachute canopy
    if (this.parachute && !this._canopy) {
      const g = new THREE.SphereGeometry(4, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2.6); g.scale(1, 0.5, 1.3);
      this._canopy = new THREE.Mesh(g, this.game.engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xff3d6b, roughness: 0.8, side: THREE.DoubleSide })));
      this._canopy.castShadow = true; this.game.engine.scene.add(this._canopy);
    }
    if (this._canopy) { this._canopy.visible = !!this.parachute; if (this.parachute) { this._canopy.position.set(this.position.x, this.position.y + 6.5, this.position.z); this._canopy.rotation.y = this.heading; } } // punch / aim pose on top of the animation
    // footsteps
    if (this.grounded && sp > 0.5) {
      const cyc = sp < 2.6 ? 1.05 * 1.45 / Math.max(1.45, sp) : 0.72 / clamp(sp / 5.2, 0.7, 1.85);
      this.stepPhase += dt / (cyc / 2);
      if (this.stepPhase >= 1) { this.stepPhase -= 1; this.game.audio?.play('step', { speed: sp }); }
    }
  }

  damage(amount, cause = '') {
    if (this.dead || this.game.adminFx?.boost.god) return; // admin: invincible
    const a = Math.min(this.armor, amount * 0.7); this.armor -= a; amount -= a;
    this.health = Math.max(0, this.health - amount);
    this.game.hud?.flashDamage();
    if (this.health <= 0) this.game.onPlayerDeath(cause);
  }

  setVisible(v) { this.char.root.visible = v; }

  /** Move the kinematic body out of the way while driving. */
  park() { this.body.setNextKinematicTranslation({ x: this.position.x, y: -50, z: this.position.z }); this.body.setTranslation({ x: this.position.x, y: -50, z: this.position.z }, true); }
}
