import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';
import { AnimState } from './Characters.js';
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
    this.body.setTranslation({ x, y: y + 0.95, z }, true); this.body.setNextKinematicTranslation({ x, y: y + 0.95, z });
    this.position.set(x, y, z); this.heading = heading; this.vy = 0;
  }

  /** Movement for one fixed physics step. */
  physicsStep(dt, input, camYaw) {
    if (this.vehicle || this.dead || this.ragdoll) return;
    const ax = input.moveAxis();
    const len = Math.min(1, Math.hypot(ax.x, ax.y));
    let target = RUN;
    if (input.action('sprint')) target = SPRINT;
    if (input.action('walk')) target = WALK;
    if (this.swimming) target = SWIM * (input.action('sprint') ? 1.6 : 1);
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
    if (this.aiming && this.knockTimer <= 0) this.heading = dampAngle(this.heading, camYaw, 18, dt); // face the crosshair (strafe)
    else if (len > 0.05 && this.knockTimer <= 0) this.heading = dampAngle(this.heading, Math.atan2(dx, dz), 10, dt);
    // vertical
    if (this.swimming) {
      const waterY = SEA_LEVEL - 1.25; // capsule centre floats with head above water
      this.vy += ((waterY + 0.95) - this.body.translation().y) * 6 * dt - this.vy * 2 * dt;
    } else {
      if (this.grounded && input.action('jump') && this.knockTimer <= 0) { this.vy = 6.2; this.grounded = false; this.game.audio?.play('jump'); }
      this.vy -= GRAVITY * dt;
      if (this.grounded && this.vy < 0) this.vy = -2;
    }
    const desiredMove = { x: this.velocity.x * dt, y: this.vy * dt, z: this.velocity.z * dt };
    this.ctrl.computeColliderMovement(this.collider, desiredMove, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(GROUP.CHARACTER, GROUP.STATIC | GROUP.VEHICLE));
    const m = this.ctrl.computedMovement();
    const wasGrounded = this.grounded;
    this.grounded = this.ctrl.computedGrounded();
    if (this.grounded && !wasGrounded && this.vy < -14) this.damage(Math.min(100, (-this.vy - 14) * 9), 'fall');
    if (this.grounded && this.vy < 0) this.vy = 0;
    const t = this.body.translation();
    const nt = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    this.body.setNextKinematicTranslation(nt);
    this.speed = Math.hypot(m.x, m.z) / dt;
    // water check
    this.swimming = nt.y - 0.95 < SEA_LEVEL - 1.15;
  }

  update(dt) {
    this.knockTimer = Math.max(0, this.knockTimer - dt);
    if (this.ragdoll) return;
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
      return;
    }
    this.char.root.visible = true;
    const t = this.body.translation();
    this.position.set(t.x, t.y - 0.95, t.z);
    this.char.root.position.copy(this.position);
    if (this.swimming) this.char.root.position.y += 0.05;
    this.char.root.rotation.set(0, this.heading, 0);
    // animation selection
    const sp = this.speed;
    if (this.dead) { /* ragdoll drives the body */ }
    else if (this.swimming) { this.anim.play('run', 0.3, 0.35); this.char.root.rotation.x = 1.2; this.char.root.position.y = SEA_LEVEL - 1.15; }
    else if (!this.grounded && this.vy > 1) this.anim.play('run', 0.15, 0.2);
    else if (sp < 0.3) this.anim.play('idle', 0.25);
    else if (sp < 2.6) this.anim.play('walk', 0.25, sp / 1.45);
    else this.anim.play('run', 0.2, clamp(sp / 5.2, 0.7, 1.85)); // playback follows the speed (no foot sliding)
    this.char.mixer.update(dt);
    this.game.combat?.pose(dt); // punch / aim pose on top of the animation
    // footsteps
    if (this.grounded && sp > 0.5) {
      const cyc = sp < 2.6 ? 1.05 * 1.45 / Math.max(1.45, sp) : 0.72 / clamp(sp / 5.2, 0.7, 1.85);
      this.stepPhase += dt / (cyc / 2);
      if (this.stepPhase >= 1) { this.stepPhase -= 1; this.game.audio?.play('step', { speed: sp }); }
    }
  }

  damage(amount, cause = '') {
    if (this.dead) return;
    const a = Math.min(this.armor, amount * 0.7); this.armor -= a; amount -= a;
    this.health = Math.max(0, this.health - amount);
    this.game.hud?.flashDamage();
    if (this.health <= 0) this.game.onPlayerDeath(cause);
  }

  setVisible(v) { this.char.root.visible = v; }

  /** Move the kinematic body out of the way while driving. */
  park() { this.body.setNextKinematicTranslation({ x: this.position.x, y: -50, z: this.position.z }); this.body.setTranslation({ x: this.position.x, y: -50, z: this.position.z }, true); }
}
