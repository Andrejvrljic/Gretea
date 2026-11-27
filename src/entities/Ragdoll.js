import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';

const key = (n) => n.replace(/^mixamorig[:_]?/i, '');
const SEGMENTS = [
  // name, bone, end bone, radius, parent segment
  ['pelvis', 'Hips', 'Spine', 0.14, null],
  ['torso', 'Spine', 'Neck', 0.15, 'pelvis'],
  ['head', 'Head', 'HeadTop_End', 0.11, 'torso'],
  ['lUpperArm', 'LeftArm', 'LeftForeArm', 0.055, 'torso'],
  ['lForeArm', 'LeftForeArm', 'LeftHand', 0.045, 'lUpperArm'],
  ['rUpperArm', 'RightArm', 'RightForeArm', 0.055, 'torso'],
  ['rForeArm', 'RightForeArm', 'RightHand', 0.045, 'rUpperArm'],
  ['lThigh', 'LeftUpLeg', 'LeftLeg', 0.08, 'pelvis'],
  ['lShin', 'LeftLeg', 'LeftFoot', 0.06, 'lThigh'],
  ['rThigh', 'RightUpLeg', 'RightLeg', 0.08, 'pelvis'],
  ['rShin', 'RightLeg', 'RightFoot', 0.06, 'rThigh'],
];
const MASS = { pelvis: 14, torso: 22, head: 5, lUpperArm: 2.5, lForeArm: 2, rUpperArm: 2.5, rForeArm: 2, lThigh: 9, lShin: 5, rThigh: 9, rShin: 5 };
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

/** Physical ragdoll that drives a skinned character's bones. */
export class Ragdoll {
  constructor(physics, char, velocity = { x: 0, y: 0, z: 0 }) {
    this.physics = physics; this.char = char; this.parts = []; this.joints = [];
    const W = physics.world;
    const bones = new Map();
    char.mesh.traverse((o) => { if (o.isBone) bones.set(key(o.name), o); });
    char.root.updateMatrixWorld(true);
    const byName = {};
    for (const [name, b, e, radius, parent] of SEGMENTS) {
      const bone = bones.get(b), end = bones.get(e) || (b === 'Head' ? null : null);
      if (!bone) continue;
      const p0 = bone.getWorldPosition(new THREE.Vector3());
      const p1 = end ? end.getWorldPosition(new THREE.Vector3()) : p0.clone().add(new THREE.Vector3(0, 0.2, 0));
      const dir = p1.clone().sub(p0); const len = Math.max(0.08, dir.length()); dir.normalize();
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const body = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(mid.x, mid.y, mid.z).setRotation(rot)
        .setLinvel(velocity.x, velocity.y, velocity.z).setAngularDamping(1.2).setLinearDamping(0.15).setCcdEnabled(true));
      const half = Math.max(0.01, len / 2 - radius * 0.6);
      W.createCollider(RAPIER.ColliderDesc.capsule(half, radius).setMass(MASS[name]).setFriction(0.9).setRestitution(0.05)
        .setCollisionGroups(groups(GROUP.RAGDOLL, GROUP.STATIC | GROUP.VEHICLE)), body);
      const boneQ = bone.getWorldQuaternion(new THREE.Quaternion());
      const offsetQ = rot.clone().invert().multiply(boneQ);
      // bone origin in body space
      const offsetP = p0.clone().sub(mid).applyQuaternion(rot.clone().invert());
      const part = { name, bone, body, offsetQ, offsetP, len };
      this.parts.push(part); byName[name] = part;
      if (parent && byName[parent]) {
        const pb = byName[parent].body;
        const anchorW = p0;
        const a1 = this._toLocal(pb, anchorW), a2 = this._toLocal(body, anchorW);
        const jd = RAPIER.JointData.spherical(a1, a2);
        const j = W.createImpulseJoint(jd, pb, body, true);
        this.joints.push(j);
      }
    }
    // stop animation influence
    char.mixer.stopAllAction();
    this.time = 0;
  }

  _toLocal(body, w) {
    const t = body.translation(), r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w).invert();
    const v = new THREE.Vector3(w.x - t.x, w.y - t.y, w.z - t.z).applyQuaternion(_q);
    return { x: v.x, y: v.y, z: v.z };
  }

  /** Apply an impulse to the torso (e.g. car impact). */
  impulse(ix, iy, iz) {
    for (const p of this.parts) {
      const s = p.name === 'torso' || p.name === 'pelvis' ? 1 : 0.25;
      p.body.applyImpulse({ x: ix * s * MASS[p.name] / 70, y: iy * s * MASS[p.name] / 70, z: iz * s * MASS[p.name] / 70 }, true);
    }
  }

  /** Write body transforms into the skeleton (parents first as SEGMENTS order). */
  update(dt) {
    this.time += dt;
    for (const p of this.parts) {
      const t = p.body.translation(), r = p.body.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      const worldQ = _q.clone().multiply(p.offsetQ);
      const parent = p.bone.parent;
      parent.updateMatrixWorld(true);
      parent.matrixWorld.decompose(_v, _q2, _s);
      p.bone.quaternion.copy(_q2.clone().invert().multiply(worldQ));
      if (p.name === 'pelvis') {
        const wp = new THREE.Vector3(...p.offsetP.toArray()).applyQuaternion(_q).add(new THREE.Vector3(t.x, t.y, t.z));
        p.bone.position.copy(parent.worldToLocal(wp));
      }
      p.bone.updateMatrixWorld(true);
    }
  }

  get pelvisPosition() { const t = this.parts[0].body.translation(); return new THREE.Vector3(t.x, t.y, t.z); }

  get speed() { const v = this.parts[0].body.linvel(); return Math.hypot(v.x, v.y, v.z); }

  dispose() {
    const W = this.physics.world;
    for (const j of this.joints) W.removeImpulseJoint(j, true);
    for (const p of this.parts) W.removeRigidBody(p.body);
    this.parts = []; this.joints = [];
  }
}
