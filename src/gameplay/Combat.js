import * as THREE from 'three';
import { GROUP, groups } from '../physics/Physics.js';
import { makeCanvas, canvasTexture, clamp } from '../core/utils.js';

/**
 * Melee and pistol combat (local player) plus the shared visuals that remote players use too:
 * procedural arm poses on the skeleton (there are no punch/aim clips), a pistol model, muzzle flash,
 * tracers and impact puffs. Hits on other players are sent to the server, which decides the damage.
 */
export const WEAPON = { FIST: 0, PISTOL: 1, GRENADE: 2 };
export const MAX_GRENADES = 100;
const THROW_TIME = 0.62, THROW_RELEASE = 0.2, THROW_GAP = 0.9;
const MAG = 12, RELOAD = 1.3, FIRE_GAP = 0.22, RANGE = 150, PUNCH_TIME = 0.5, PUNCH_HIT_AT = 0.16, PUNCH_RANGE = 1.75;

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _pq = new THREE.Quaternion();

// ------------------------------------------------------------------ skeleton helpers
const norm = (n) => n.replace(/^mixamorig:?/i, '').replace(/[^A-Za-z]/g, '');
/** Finds the arm bones of a character instance (cached on the character). */
export function armRig(char) {
  if (char._armRig !== undefined) return char._armRig;
  const want = { RightArm: 1, RightForeArm: 1, RightHand: 1, LeftArm: 1, LeftForeArm: 1, LeftHand: 1, Spine2: 1, Spine1: 1, RightUpLeg: 1, RightLeg: 1, RightFoot: 1, LeftUpLeg: 1, LeftLeg: 1, LeftFoot: 1 };
  const b = {};
  char.mesh.traverse((o) => { if (o.isBone) { const k = norm(o.name); if (want[k] && !b[k]) b[k] = o; } });
  char._armRig = b.RightArm && b.RightForeArm && b.RightHand ? b : null;
  return char._armRig;
}

/** Rotates `bone` (in world space) so that the direction bone→child points along `dir`, blended by w. */
function pointBone(bone, child, dir, w) {
  if (w <= 0.001) return;
  bone.updateWorldMatrix(true, false); child.updateWorldMatrix(false, false);
  _v.setFromMatrixPosition(bone.matrixWorld); _v2.setFromMatrixPosition(child.matrixWorld).sub(_v).normalize();
  _q.setFromUnitVectors(_v2, dir);
  if (w < 1) _q.slerp(_qi.identity(), 1 - w);
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q);
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_q2));
  bone.updateWorldMatrix(false, true);
}

/**
 * Front crawl on the skeleton: arms circle alternately (reach forward, pull under the body, recover above the
 * water), legs flutter kick. head = direction of the head (along the body), belly = down from the chest.
 * phase in cycles; amp 0..1 (0 = treading water: small sculling movements).
 */
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
export function applySwimPose(char, phase, head, belly, amp = 1) {
  const r = armRig(char); if (!r) return;
  const tau = Math.PI * 2;
  const arm = (up, fore, hand, ph) => {
    if (!up || !fore || !hand) return;
    const a = ph * tau;
    // big circle when swimming, small sculling circle when treading water
    const reach = 0.35 + 0.65 * amp;
    _a.copy(head).multiplyScalar(Math.cos(a) * reach + (1 - reach) * 0.2).addScaledVector(belly, Math.sin(a) * reach + (1 - reach) * 0.9).normalize();
    pointBone(up, fore, _a, 1);
    // forearm trails slightly (bent elbow during the pull, straighter at the reach)
    _b.copy(head).multiplyScalar(Math.cos(a + 0.55)).addScaledVector(belly, Math.sin(a + 0.55) + 0.35).normalize();
    pointBone(fore, hand, _b, 0.85);
  };
  arm(r.RightArm, r.RightForeArm, r.RightHand, phase);
  arm(r.LeftArm, r.LeftForeArm, r.LeftHand, phase + 0.5);
  const leg = (up, low, foot, ph) => {
    if (!up || !low || !foot) return;
    const k = Math.sin(ph * tau * 3) * (0.12 + 0.13 * amp); // 6-beat kick
    _a.copy(head).negate().addScaledVector(belly, k).normalize();
    pointBone(up, low, _a, 1);
    _b.copy(head).negate().addScaledVector(belly, k * 1.6 - 0.04).normalize();
    pointBone(low, foot, _b, 1);
  };
  leg(r.RightUpLeg, r.RightLeg, r.RightFoot, phase);
  leg(r.LeftUpLeg, r.LeftLeg, r.LeftFoot, phase + 0.5 / 3);
}

/**
 * Applies the combat pose after the animation mixer ran.
 * aim: 0..1 (right arm stretched along `aimDir`), punch: 0..1 phase of a punch along `fwd`.
 */
export function applyArmPose(char, { aim = 0, aimDir = null, punch = -1, fwd = null, ready = 0, toss = -1 } = {}) {
  const r = armRig(char); if (!r) return;
  if ((ready > 0 || toss >= 0) && fwd) {
    // overhand throw: arm cocked back above the shoulder, whipped forward over the head, follow-through down
    const back = new THREE.Vector3(-fwd.x * 0.55, 0.8, -fwd.z * 0.55).normalize();
    const fore = new THREE.Vector3(-fwd.x * 0.2, 1, -fwd.z * 0.2).normalize();
    let d1 = back, d2 = fore, w = ready;
    if (toss >= 0) {
      const t = toss;
      if (t < THROW_RELEASE) { w = Math.max(ready, t / THROW_RELEASE); }
      else {
        const k = Math.min(1, (t - THROW_RELEASE) / 0.16); // fast whip
        d1 = new THREE.Vector3().copy(back).lerp(new THREE.Vector3(fwd.x, -0.25, fwd.z), k).normalize();
        d2 = new THREE.Vector3().copy(fore).lerp(new THREE.Vector3(fwd.x, -0.1, fwd.z), k).normalize();
        w = Math.max(0, 1 - Math.max(0, t - THROW_RELEASE - 0.16) / 0.26);
      }
    }
    pointBone(r.RightArm, r.RightForeArm, d1, w);
    pointBone(r.RightForeArm, r.RightHand, d2, w * 0.9);
    if (r.LeftArm && r.LeftForeArm) { // the free arm points ahead for balance
      const la = new THREE.Vector3(fwd.x, 0.15, fwd.z).normalize();
      pointBone(r.LeftArm, r.LeftForeArm, la, w * 0.6);
    }
  }
  if (aim > 0 && aimDir) {
    pointBone(r.RightArm, r.RightForeArm, aimDir, aim);
    pointBone(r.RightForeArm, r.RightHand, aimDir, aim);
    // support hand comes up a little for a two-handed grip
    if (r.LeftArm && r.LeftForeArm && r.LeftHand) {
      const side = new THREE.Vector3(-aimDir.z, 0, aimDir.x).normalize(); // right of the aim direction
      const sup = new THREE.Vector3().copy(aimDir).addScaledVector(side, 0.55).normalize();
      pointBone(r.LeftArm, r.LeftForeArm, sup, aim * 0.8);
      pointBone(r.LeftForeArm, r.LeftHand, aimDir, aim * 0.8);
    }
  }
  if (punch >= 0 && fwd) {
    // quick jab: wind-up, extend (fast), retract
    const p = punch;
    const ext = p < 0.12 ? 0.25 * (p / 0.12) : p < 0.32 ? 0.25 + 0.75 * ((p - 0.12) / 0.2) : Math.max(0, 1 - (p - 0.32) / 0.68);
    const dir = new THREE.Vector3().copy(fwd).setY(0.12).normalize();
    pointBone(r.RightArm, r.RightForeArm, dir, Math.min(1, ext * 1.1));
    pointBone(r.RightForeArm, r.RightHand, dir, ext);
  }
}

// ------------------------------------------------------------------ meshes / effects
let _assets = null;
function assets(engine) {
  if (_assets) return _assets;
  const metal = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x1a1b1e, metalness: 0.8, roughness: 0.35 }));
  const grip = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x0d0d0e, metalness: 0.1, roughness: 0.8 }));
  const c = makeCanvas(64, 64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(0.25, 'rgba(255,210,90,0.9)'); gr.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const flashTex = canvasTexture(c, { mipmaps: false });
  const c2 = makeCanvas(64, 64), g2 = c2.getContext('2d');
  const gr2 = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr2.addColorStop(0, 'rgba(255,255,255,0.9)'); gr2.addColorStop(1, 'rgba(255,255,255,0)');
  g2.fillStyle = gr2; g2.fillRect(0, 0, 64, 64);
  const puffTex = canvasTexture(c2, { mipmaps: false });
  const c3 = makeCanvas(64, 64), g3 = c3.getContext('2d');
  const gr3 = g3.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr3.addColorStop(0, 'rgba(200,10,10,1)'); gr3.addColorStop(0.6, 'rgba(150,0,0,0.95)'); gr3.addColorStop(1, 'rgba(90,0,0,0)');
  g3.fillStyle = gr3; g3.fillRect(0, 0, 64, 64);
  // irregular pool for the ground
  const c4 = makeCanvas(128, 128), g4 = c4.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const x = 64 + (Math.random() - 0.5) * 60, y = 64 + (Math.random() - 0.5) * 60, r = 10 + Math.random() * 26;
    const gr4 = g4.createRadialGradient(x, y, 0, x, y, r); gr4.addColorStop(0, 'rgba(150,4,6,0.97)'); gr4.addColorStop(0.75, 'rgba(110,0,0,0.9)'); gr4.addColorStop(1, 'rgba(70,0,0,0)');
    g4.fillStyle = gr4; g4.fillRect(0, 0, 128, 128);
  }
  _assets = {
    dropMat: new THREE.SpriteMaterial({ map: canvasTexture(c3, { mipmaps: false }), color: 0xffffff, depthWrite: false, transparent: true, fog: false }),
    poolMat: new THREE.MeshBasicMaterial({ map: canvasTexture(c4, { mipmaps: false }), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false, opacity: 0.9 }),
    metal, grip,
    flashMat: new THREE.SpriteMaterial({ map: flashTex, color: new THREE.Color(4, 3, 1.6), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }),
    puffMat: new THREE.SpriteMaterial({ map: puffTex, color: 0xb0aaa0, depthWrite: false, transparent: true, opacity: 0.8, fog: false }),
    tracerMat: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.6, 1.4), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    tracerGeo: new THREE.BoxGeometry(0.012, 0.012, 1).translate(0, 0, 0.5),
  };
  return _assets;
}

/** A compact semi-automatic pistol (~20 cm), muzzle along +Z. */
export function createPistol(engine) {
  const A = assets(engine);
  const gun = new THREE.Group(); gun.name = 'pistol';
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.034, 0.19), A.metal); slide.position.set(0, 0.022, 0.035);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.02, 0.15), A.metal); frame.position.set(0, -0.002, 0.03);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.1, 0.045), A.grip); grip.position.set(0, -0.05, -0.03); grip.rotation.x = -0.25;
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 4, 10, Math.PI), A.metal); guard.position.set(0, -0.018, 0.035); guard.rotation.set(Math.PI, Math.PI / 2, 0);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.022, 0.13);
  gun.add(slide, frame, grip, guard, muzzle);
  gun.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  gun.userData.muzzle = muzzle;
  return gun;
}

/** Pool of short-lived effects (tracers, muzzle flashes, impact puffs). */
export class CombatFx {
  constructor(engine) {
    this.engine = engine; const A = assets(engine);
    this.items = [];
    this.group = new THREE.Group(); this.group.name = 'combat-fx'; engine.scene.add(this.group);
    for (let i = 0; i < 10; i++) { const m = new THREE.Mesh(A.tracerGeo, A.tracerMat.clone()); m.visible = false; m.frustumCulled = false; this.group.add(m); this.items.push({ o: m, kind: 'tracer', t: 0, life: 0 }); }
    for (let i = 0; i < 6; i++) { const s = new THREE.Sprite(A.flashMat.clone()); s.visible = false; this.group.add(s); this.items.push({ o: s, kind: 'flash', t: 0, life: 0 }); }
    for (let i = 0; i < 12; i++) { const s = new THREE.Sprite(A.puffMat.clone()); s.visible = false; this.group.add(s); this.items.push({ o: s, kind: 'puff', t: 0, life: 0 }); }
    // blood: flying drops (gravity) and pools on the ground that fade after a while
    for (let i = 0; i < 60; i++) { const s = new THREE.Sprite(A.dropMat.clone()); s.visible = false; this.group.add(s); this.items.push({ o: s, kind: 'drop', t: 0, life: 0, v: new THREE.Vector3() }); }
    const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(poolGeo, A.poolMat.clone()); m.visible = false; m.renderOrder = 2; this.group.add(m); this.items.push({ o: m, kind: 'pool', t: 0, life: 0 }); }
  }
  _get(kind) {
    let best = null;
    for (const it of this.items) if (it.kind === kind) { if (!it.o.visible) return it; if (!best || it.t / it.life > best.t / best.life) best = it; }
    return best;
  }
  shot(from, to) {
    const tr = this._get('tracer'); const len = from.distanceTo(to);
    tr.o.position.copy(from); tr.o.lookAt(to); tr.o.scale.set(1, 1, len); tr.o.visible = true; tr.t = 0; tr.life = 0.07; tr.o.material.opacity = 0.85;
    const fl = this._get('flash'); fl.o.position.copy(from); fl.o.scale.setScalar(0.32 + Math.random() * 0.12); fl.o.material.rotation = Math.random() * 6.28; fl.o.visible = true; fl.t = 0; fl.life = 0.05;
  }
  impact(at, blood = false) {
    const p = this._get('puff'); p.o.position.copy(at); p.o.visible = true; p.t = 0; p.life = blood ? 0.35 : 0.5;
    p.o.material.color.set(blood ? 0x8a1010 : 0xb8b0a4); p.o.scale.setScalar(0.15); p.grow = blood ? 0.9 : 1.4;
  }
  /** Blood spray at a hit (dir = direction of the blow) and a pool on the ground below. */
  blood(at, dir, groundY, amount = 1) {
    const n = Math.round(18 * amount);
    for (let i = 0; i < n; i++) {
      const d = this._get('drop');
      d.o.position.copy(at); d.o.visible = true; d.t = 0; d.life = 0.5 + Math.random() * 0.5; d.o.material.opacity = 1;
      d.o.scale.setScalar(0.08 + Math.random() * 0.1);
      d.v.set(dir.x * (1.5 + Math.random() * 2.5) + (Math.random() - 0.5) * 1.6, 0.8 + Math.random() * 2.2, dir.z * (1.5 + Math.random() * 2.5) + (Math.random() - 0.5) * 1.6);
      d.ground = groundY;
    }
    const p = this._get('pool');
    p.o.position.set(at.x + dir.x * 0.4, groundY + 0.03, at.z + dir.z * 0.4); p.o.rotation.y = Math.random() * 6.28;
    p.o.visible = true; p.t = 0; p.life = 30; p.size = (1.3 + Math.random() * 0.6) * (0.6 + 0.4 * amount); p.o.scale.setScalar(0.1); p.o.material.opacity = 0.9;
  }

  /** Makes all effect materials compile during the loading screen (no hitch at the first shot). */
  warm(pos) { for (const it of this.items) { it.o.visible = true; it.o.position.copy(pos); it.t = 0; it.life = 0.01; } }
  update(dt) {
    for (const it of this.items) {
      if (!it.o.visible) continue;
      it.t += dt; const k = it.t / it.life;
      if (k >= 1) { it.o.visible = false; continue; }
      if (it.kind === 'drop') {
        it.v.y -= 9.8 * dt; it.o.position.addScaledVector(it.v, dt);
        if (it.o.position.y < it.ground + 0.02) { it.o.position.y = it.ground + 0.02; it.v.set(0, 0, 0); }
        it.o.material.opacity = 1 - k * k;
      } else if (it.kind === 'pool') {
        // spreads in the first second, fades in the last 5 s
        it.o.scale.setScalar(it.size * Math.min(1, 0.2 + it.t * 0.9));
        it.o.material.opacity = 0.9 * Math.min(1, (it.life - it.t) / 5);
      } else if (it.kind === 'tracer') it.o.material.opacity = 0.85 * (1 - k);
      else if (it.kind === 'flash') it.o.material.opacity = 1 - k;
      else { it.o.material.opacity = 0.75 * (1 - k); it.o.scale.setScalar(0.15 + k * (it.grow || 1)); }
    }
  }
}

// ------------------------------------------------------------------ ray helpers
/** Distance along a ray (origin o, unit dir d) to a vertical capsule, or Infinity. */
export function rayCapsule(o, d, x, y0, y1, z, r) {
  // closest points between the ray and the capsule axis segment (vertical)
  const wx = o.x - x, wy = o.y - y0, wz = o.z - z;
  const segL = y1 - y0;
  const b = d.y;                    // dot(d, axis) with axis = (0,1,0)
  const dd = d.dot(_v3.set(wx, wy, wz)), e = wy;
  const den = 1 - b * b;
  let t = den > 1e-6 ? (b * e - dd) / den : 0;
  t = Math.max(0, t);
  let s = clamp(e + b * t, 0, segL);
  // recompute t for the clamped s
  t = Math.max(0, -(dd) + b * s);
  const px = o.x + d.x * t - x, py = o.y + d.y * t - (y0 + s), pz = o.z + d.z * t - z;
  if (px * px + py * py + pz * pz > r * r) return Infinity;
  return t;
}

// ------------------------------------------------------------------ local player combat
export class Combat {
  constructor(game) {
    this.game = game;
    this.weapon = WEAPON.FIST; this.ammo = MAG; this.reloadT = 0; this.cool = 0;
    this.punchT = -1; this.punchHit = false; this.aimHold = 0; this.aiming = false; this.aimK = 0;
    this.lastAttacker = null; this.lastAttackerT = 0;
    this.grenades = 0; this.tossT = -1; this.tossed = false; this.readyK = 0;
    this.fx = new CombatFx(game.engine);
    this.pistol = createPistol(game.engine); this.pistol.visible = false; game.engine.scene.add(this.pistol);
  }

  /** Admin bonus: unlimited pistol ammo and grenades (nothing is used up, no reloading). */
  get infinite() { return !!this.game.adminFx?.boost.ammo; }
  get hasNades() { return this.grenades > 0 || this.infinite; }
  get weaponName() { return this.weapon === WEAPON.PISTOL ? 'Pistole' : this.weapon === WEAPON.GRENADE ? 'Granate' : 'Faust'; }
  setWeapon(w) {
    if (w === WEAPON.GRENADE && !this.hasNades) { this.game.hud?.notify('Keine <b>Granaten</b> – einzeln im Waffenladen (Coast Defense) kaufen.'); return; }
    if (this.weapon === w || this.tossT >= 0) return;
    this.weapon = w; this.reloadT = 0; this.punchT = -1;
    this.game.audio.play('reload', { vol: 0.5 });
  }

  /** Called every frame while playing (after the player controls). */
  update(dt, input) {
    const g = this.game, p = g.player;
    this.fx.update(dt);
    this.cool = Math.max(0, this.cool - dt); this.aimHold = Math.max(0, this.aimHold - dt);
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { this.ammo = this.magazine; } }
    const able = !p.vehicle && !p.dead && !p.ragdoll && !p.swimming && p.knockTimer <= 0 && g.mode === 'playing' && !g.hud.chatOpen && !g.dialogue?.open;
    if (!able) {
      this.aiming = false; p.aiming = false; this.punchT = -1; this.tossT = -1;
      g.grenades?.preview(false);
      // the pose (and with it the pistol placement) is not updated in a car / as ragdoll: hide the gun
      if (p.vehicle || p.ragdoll || p.dead || p.swimming || g.mode !== 'playing') this.pistol.visible = false;
      return;
    }
    if (input.action('weapon1')) this.setWeapon(WEAPON.FIST);
    if (input.action('weapon2')) this.setWeapon(WEAPON.PISTOL);
    if (input.action('weapon3')) this.setWeapon(WEAPON.GRENADE);
    if (input.action('weaponNext')) this.setWeapon(this.weapon === WEAPON.FIST ? WEAPON.PISTOL : this.weapon === WEAPON.PISTOL && this.hasNades ? WEAPON.GRENADE : WEAPON.FIST);
    const fire = input.action('fire');
    if (this.weapon === WEAPON.GRENADE) {
      if (fire && this.tossT < 0 && this.cool <= 0 && this.hasNades) { this.tossT = 0; this.tossed = false; this.cool = THROW_GAP; }
      const touch = document.body.classList.contains('touch-on');
      this.aiming = input.action('aim');
      g.grenades?.preview(this.tossT < 0 && (this.aiming || touch) && this.hasNades);
    } else if (this.weapon === WEAPON.PISTOL) {
      if (input.action('reload') && this.ammo < this.magazine && this.reloadT <= 0) this._reload();
      if (fire && this.cool <= 0 && this.reloadT <= 0) {
        if (this.ammo > 0 || this.infinite) this._shoot(); else { this.game.audio.play('empty'); this._reload(); }
      }
      this.aiming = input.action('aim') || this.aimHold > 0;
    } else {
      this.aiming = false;
      if (fire && this.punchT < 0) { this.punchT = 0; this.punchHit = false; g.mp?.sendFx('punch'); }
    }
    if (this.tossT >= 0) {
      this.tossT += dt;
      if (!this.tossed && this.tossT >= THROW_RELEASE) {
        this.tossed = true; if (!this.infinite) this.grenades--; g.grenades.throw();
      }
      if (this.tossT >= THROW_TIME) { this.tossT = -1; if (!this.hasNades) { this.weapon = WEAPON.FIST; g.grenades?.preview(false); } }
    }
    if (this.punchT >= 0) {
      this.punchT += dt;
      if (!this.punchHit && this.punchT >= PUNCH_HIT_AT) { this.punchHit = true; this._resolvePunch(); }
      if (this.punchT >= PUNCH_TIME) this.punchT = -1;
    }
    p.aiming = this.aiming;
  }

  _reload() { this.reloadT = this.game.state.upgrades?.reload ? RELOAD * 0.55 : RELOAD; this.game.audio.play('reload'); }

  /** Pose + pistol placement; runs right after the player's animation mixer. */
  pose(dt) {
    const g = this.game, p = g.player;
    const free = !p.vehicle && !p.dead && !p.ragdoll && !p.swimming && p.char.root.visible;
    const show = this.weapon === WEAPON.PISTOL && free;
    const nade = this.weapon === WEAPON.GRENADE && free;
    this.aimK += ((this.aiming && !nade ? 1 : 0) - this.aimK) * Math.min(1, dt * 14);
    this.readyK += ((nade && this.aiming ? 1 : 0) - this.readyK) * Math.min(1, dt * 12);
    const cam = g.engine.camera;
    const aimDir = cam.getWorldDirection(new THREE.Vector3());
    const fwd = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
    applyArmPose(p.char, { aim: show ? this.aimK : 0, aimDir, punch: this.punchT, fwd, ready: nade ? this.readyK : 0, toss: nade ? this.tossT : -1 });
    placePistol(this.pistol, p.char, show, this.aimK > 0.5 ? aimDir : null);
    // the grenade stays in the hand until it is released
    g.grenades?.holdInHand(p.char, nade && this.hasNades && !(this.tossT >= 0 && this.tossed));
  }

  _muzzle() {
    this.pistol.updateMatrixWorld(true);
    return this.pistol.userData.muzzle.getWorldPosition(new THREE.Vector3());
  }

  _shoot() {
    const g = this.game, p = g.player, cam = g.engine.camera;
    if (!this.infinite) this.ammo--; this.cool = FIRE_GAP; this.aimHold = Math.max(this.aimHold, 0.7);
    // make sure the arm/pistol already point at the target for the muzzle position
    this.aimK = Math.max(this.aimK, 0.85); this.pose(0);
    const origin = cam.getWorldPosition(new THREE.Vector3()), dir = cam.getWorldDirection(new THREE.Vector3());
    // ignore everything between the camera and the player (the camera sits behind the shoulder)
    const chest = _v.set(p.position.x, p.position.y + 1.3, p.position.z);
    const tMin = Math.max(0, chest.clone().sub(origin).dot(dir) - 0.3);
    const start = origin.clone().addScaledVector(dir, tMin);
    let best = { t: RANGE, kind: 'none' };
    const wh = g.physics.raycast(start, dir, RANGE, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
    if (wh) best = { t: wh.toi, kind: 'world', collider: wh.collider, normal: wh.normal };
    // pedestrians
    for (const ped of g.peds.active) {
      if (ped.ragdoll || !ped.char.root.visible) continue;
      const t = rayCapsule(start, dir, ped.x, ped.y + 0.15, ped.y + 1.65, ped.z, 0.3);
      if (t < best.t) best = { t, kind: 'ped', ped };
    }
    // other players on foot
    if (g.mp) for (const r of g.mp.remotes.values()) {
      if (!r.avatar || !r.avatar.root.visible || r.car) continue;
      const t = rayCapsule(start, dir, r.pos.x, r.pos.y + 0.15, r.pos.y + 1.65, r.pos.z, 0.32);
      if (t < best.t) best = { t, kind: 'player', remote: r };
    }
    const sh = g.military?.traceSoldiers(start, dir, best.t); if (sh) best = sh;
    const hit = start.clone().addScaledVector(dir, best.t);
    const muzzle = this._muzzle();
    this.fx.shot(muzzle, hit);
    g.audio.play('shot');
    g.cameraRig.shake += 0.015;
    g.mp?.sendFx('shot', hit);
    g.peds.panicAt(p.position.clone(), 45);
    if (best.kind === 'world') {
      this.fx.impact(hit.clone().addScaledVector(dir, -0.05));
      const v = g.allVehicles().find((veh) => veh.phys.body.handle === best.collider.parent()?.handle);
      if (v) { v.phys.health = Math.max(0, v.phys.health - 40); try { v.phys.body.applyImpulseAtPoint({ x: dir.x * 60, y: dir.y * 60, z: dir.z * 60 }, hit, true); } catch { /* ignore */ } }
    } else if (best.kind === 'ped') {
      this.fx.impact(hit, true); this.fx.blood(hit, dir, best.ped.y, 1);
      g.peds.knockDown(best.ped, bulletPusher(dir, 7));
      g.police.report(2, 'Schüsse auf Passanten');
      g.hud.hitMarker?.();
    } else if (best.kind === 'soldier') {
      this.fx.impact(hit, true); this.fx.blood(hit, dir, best.soldier.pos.y, 1);
      g.military.hurtSoldier(best.soldier, 34, dir, true); g.hud.hitMarker?.();
    } else if (best.kind === 'gunship') {
      this.fx.impact(hit); g.military.garrison.hurtGunship(best.heli, 4, true);
    } else if (best.kind === 'player') {
      this.fx.impact(hit, true); this.fx.blood(hit, dir, best.remote.pos.y, 1);
      g.mp.sendHit(best.remote.id, 'pistol');
      g.hud.hitMarker?.();
    }
  }

  _resolvePunch() {
    const g = this.game, p = g.player;
    const fwd = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
    let best = null, bd = PUNCH_RANGE;
    const consider = (x, y, z, obj) => {
      const dx = x - p.position.x, dz = z - p.position.z, d = Math.hypot(dx, dz);
      if (d > bd || Math.abs(y - p.position.y) > 1.2) return;
      if ((dx * fwd.x + dz * fwd.z) / (d || 1) < 0.35) return;
      bd = d; best = obj;
    };
    for (const ped of g.peds.active) if (!ped.ragdoll) consider(ped.x, ped.y, ped.z, { ped });
    if (g.mp) for (const r of g.mp.remotes.values()) if (r.avatar && !r.car) consider(r.pos.x, r.pos.y, r.pos.z, { remote: r });
    for (const s of g.military?.garrison.soldiers || []) if (s.hp > 0 && !s.ragdoll) consider(s.pos.x, s.pos.y, s.pos.z, { soldier: s });
    if (!best) { g.audio.play('swing'); return; }
    g.audio.play('punch');
    g.cameraRig.shake += 0.01;
    if (best.soldier) { g.military.hurtSoldier(best.soldier, 12, fwd, true); g.hud.hitMarker?.(); return; }
    const tgt = best.ped ? new THREE.Vector3(best.ped.x, best.ped.y + 1.55, best.ped.z) : best.remote.pos.clone().setY(best.remote.pos.y + 1.55);
    this.fx.blood(tgt, fwd, tgt.y - 1.55, 0.45);
    if (best.ped) { g.peds.knockDown(best.ped, bulletPusher(fwd, 3.2)); g.police.report(1, 'Körperverletzung'); }
    else { g.mp.sendHit(best.remote.id, 'fist'); g.hud.hitMarker?.(); }
  }

  /** Damage from another player (already validated by the server). */
  onHurt(m) {
    const g = this.game, p = g.player;
    if (p.dead || p.vehicle) return;
    this.lastAttacker = m.from; this.lastAttackerT = performance.now(); this.lastAttackerName = m.name;
    if (m.k === 'fist') p.knockTimer = Math.max(p.knockTimer, 0.25);
    if (m.k === 'grenade') g.cameraRig.addShake(0.6);
    p.damage(m.d, 'player');
  }

  /** The player who caused our death (if attacked in the last 6 s). */
  killer() { return this.lastAttacker && performance.now() - this.lastAttackerT < 6000 ? { id: this.lastAttacker, name: this.lastAttackerName } : null; }

  /** Save-game fields. */
  saveData() { return { weapon: this.weapon, ammo: this.ammo, grenades: this.grenades }; }
  load(s) {
    if (!s) return;
    this.grenades = clamp(Math.floor(+s.grenades || 0), 0, MAX_GRENADES);
    this.weapon = s.weapon === WEAPON.PISTOL ? WEAPON.PISTOL : s.weapon === WEAPON.GRENADE && this.grenades > 0 ? WEAPON.GRENADE : WEAPON.FIST;
    this.ammo = clamp(s.ammo ?? this.magazine, 0, this.magazine);
  }
  get magazine() { return this.game.state.upgrades?.mag ? 20 : MAG; } // extended magazine from Coast Defense
}

/** Duck-typed "vehicle" so a pedestrian falls like after an impact (bullet or punch push). */
function bulletPusher(dir, power) {
  return { body: { linvel: () => ({ x: dir.x * power, y: 0, z: dir.z * power }) }, speed: power * 0.6, position: new THREE.Vector3(), forward: () => dir };
}

/** Puts the pistol into the right hand (aligned with the aim direction or the forearm). */
export function placePistol(gun, char, show, aimDir) {
  gun.visible = show; if (!show) return;
  const r = armRig(char); if (!r) { gun.visible = false; return; }
  r.RightHand.updateWorldMatrix(true, false);
  const hand = new THREE.Vector3().setFromMatrixPosition(r.RightHand.matrixWorld);
  let dir = aimDir;
  if (!dir) {
    const elbow = new THREE.Vector3().setFromMatrixPosition(r.RightForeArm.matrixWorld);
    dir = hand.clone().sub(elbow).normalize();
  }
  gun.position.copy(hand).addScaledVector(dir, 0.05);
  gun.lookAt(_v.copy(gun.position).add(dir));
}
