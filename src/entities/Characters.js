import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { rng } from '../core/utils.js';

/**
 * Character library: loads rigged humans, retargets one shared animation set (Mixamo rig) to every
 * model by baking world-space rotation deltas relative to each rig's rest (T) pose.
 */
export const CHARACTER_DEFS = {
  man_beard:    { file: 'characters/man_beard.glb', gender: 'm', height: 1.82, label: 'Marco' },
  man_casual:   { file: 'characters/man_casual.glb', gender: 'm', height: 1.78, label: 'Dev' },
  woman_casual: { file: 'characters/woman_casual.glb', gender: 'f', height: 1.68, label: 'Valeria' },
  officer:      { file: 'characters/officer.glb', gender: 'm', height: 1.84, label: 'Officer' },
};

const CLIPS = ['idle', 'walk', 'run', 'agree', 'headShake', 'sad_pose', 'sneak_pose'];

/** Still poses: direction of each limb bone in body space (+z forward, +x = the figure's left, +y up). */
const POSES = {
  // in a car: hands on the wheel
  drive: {
    LeftUpLeg: [0.12, -0.05, 1], RightUpLeg: [-0.12, -0.05, 1], LeftLeg: [0.02, -1, 0.35], RightLeg: [-0.02, -1, 0.35],
    LeftArm: [0.25, -0.55, 0.8], RightArm: [-0.25, -0.55, 0.8], LeftForeArm: [-0.25, 0.15, 1], RightForeArm: [0.25, 0.15, 1],
  },
  // on a chair / sofa: thighs level, shins down, hands resting on the thighs
  sit: {
    LeftUpLeg: [0.13, -0.08, 1], RightUpLeg: [-0.13, -0.08, 1], LeftLeg: [0.04, -1, 0.1], RightLeg: [-0.04, -1, 0.1],
    LeftArm: [0.24, -0.86, 0.32], RightArm: [-0.24, -0.86, 0.32], LeftForeArm: [0.02, -0.4, 1], RightForeArm: [-0.02, -0.4, 1],
  },
  // stretched out (the figure is laid on its back by turning the root): legs straight, arms along the body
  lie: {
    LeftUpLeg: [0.07, -1, 0.02], RightUpLeg: [-0.07, -1, 0.02], LeftLeg: [0.03, -1, -0.03], RightLeg: [-0.03, -1, -0.03],
    LeftArm: [0.2, -1, -0.06], RightArm: [-0.2, -1, -0.06], LeftForeArm: [0.06, -1, 0.22], RightForeArm: [-0.06, -1, 0.22],
  },
};

const boneKey = (name) => name.replace(/^mixamorig[:_]?/i, '').replace(/^mixamorig/i, '');

function collectBones(root) {
  const map = new Map();
  root.traverse((o) => { if (o.isBone || /Hips|Spine|Leg|Arm|Head|Neck|Foot|Hand|Shoulder|Toe/i.test(o.name)) { const k = boneKey(o.name); if (!map.has(k)) map.set(k, o); } });
  return map;
}

function restWorldQuats(root, bones) {
  root.updateMatrixWorld(true);
  const q = new Map(), p = new Map();
  for (const [k, b] of bones) { q.set(k, b.getWorldQuaternion(new THREE.Quaternion())); p.set(k, b.getWorldPosition(new THREE.Vector3())); }
  return { q, p };
}

export class CharacterLibrary {
  constructor(assets, engine) { this.assets = assets; this.engine = engine; this.models = {}; this.clips = {}; }

  async load(keys = Object.keys(CHARACTER_DEFS)) {
    const animGltf = await this.assets.model('characters/anims.glb');
    this.src = { root: animGltf.scene, bones: collectBones(animGltf.scene), clips: animGltf.animations };
    this.src.rest = restWorldQuats(this.src.root, this.src.bones);
    await Promise.all(keys.map(async (key) => {
      const def = CHARACTER_DEFS[key];
      const gltf = await this.assets.model(def.file);
      const raw = gltf.scene;
      raw.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.pose(); o.frustumCulled = false; } });
      // normalise: stand upright (hips->head = +Y), face +Z (left arm towards +X), feet at y=0, real-world height
      const scene = new THREE.Group(); scene.add(raw);
      let bones = collectBones(scene);
      const wp = (k) => bones.get(k).getWorldPosition(new THREE.Vector3());
      scene.updateMatrixWorld(true);
      const up = wp('Head').sub(wp('Hips')).normalize();
      raw.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 1, 0)));
      scene.updateMatrixWorld(true);
      const lat = wp('LeftArm').sub(wp('RightArm')); lat.y = 0; lat.normalize();
      raw.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(lat, new THREE.Vector3(1, 0, 0)));
      scene.updateMatrixWorld(true);
      const headTop = (bones.get('HeadTop_End') ? wp('HeadTop_End') : wp('Head').add(new THREE.Vector3(0, 0.12, 0))).y;
      let foot = Infinity; for (const k of ['LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot']) if (bones.get(k)) foot = Math.min(foot, wp(k).y);
      const rawH = (headTop - foot) * 1.035;
      const sc = def.height / rawH;
      if (location.search.includes('debugrig')) console.log('rig', key, 'headTop', headTop.toFixed(4), 'foot', foot.toFixed(4), 'rawH', rawH.toFixed(4), 'hips', wp('Hips').toArray().map((v) => v.toFixed(4)).join(','), 'head', wp('Head').toArray().map((v) => v.toFixed(4)).join(','));
      raw.scale.multiplyScalar(sc); raw.position.multiplyScalar(sc);
      scene.updateMatrixWorld(true);
      let minFoot = Infinity; for (const k of ['LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot']) if (bones.get(k)) minFoot = Math.min(minFoot, wp(k).y);
      raw.position.y -= minFoot - 0.04 * def.height / 1.8;
      scene.updateMatrixWorld(true);
      bones = collectBones(scene);
      const rest = restWorldQuats(scene, bones);
      // per-bone alignment of the rest pose onto the source (T) pose: R_align * Rt
      rest.aligned = new Map();
      for (const [k, b] of bones) {
        const child = [...b.children].find((c) => bones.get(boneKey(c.name)) === c && this.src.bones.has(boneKey(c.name)));
        const rq = rest.q.get(k).clone();
        if (child && this.src.bones.has(k) && /Arm|ForeArm|Hand|Leg|UpLeg|Foot|Shoulder/.test(k)) {
          const ck = boneKey(child.name);
          const dt = rest.p.get(ck).clone().sub(rest.p.get(k)).normalize();
          const ds = this.src.rest.p.get(ck).clone().sub(this.src.rest.p.get(k)).normalize();
          rest.aligned.set(k, new THREE.Quaternion().setFromUnitVectors(dt, ds).multiply(rq));
        } else rest.aligned.set(k, rq);
      }
      const h = def.height;
      const clips = {};
      for (const name of CLIPS) {
        const src = this.src.clips.find((c) => c.name === name);
        if (src) clips[name] = this._retarget(src, scene, bones, rest, h);
      }
      clips.drive = this._poseClip('drive', POSES.drive, scene, bones, rest);
      clips.sit = this._poseClip('sit', POSES.sit, scene, bones, rest);
      clips.lie = this._poseClip('lie', POSES.lie, scene, bones, rest);
      this.models[key] = { def, scene, bones, rest, height: h, minY: 0, clips };
    }));
  }

  _retarget(clip, tScene, tBones, tRest, tHeight) {
    const { root: sRoot, bones: sBones, rest: sRest } = this.src;
    const mixer = new THREE.AnimationMixer(sRoot);
    const action = mixer.clipAction(clip); action.play();
    const fps = 30, frames = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(frames);
    const tracks = new Map();
    // order target bones parent-first
    const order = [];
    tScene.traverse((o) => { const k = boneKey(o.name); if (tBones.get(k) === o) order.push(k); });
    for (const k of order) tracks.set(k, new Float32Array(frames * 4));
    const hipsPos = new Float32Array(frames * 3);
    const sHips = sBones.get('Hips'), tHips = tBones.get('Hips');
    const sHipH = sRest.p.get('Hips').y, tHipH = tRest.p.get('Hips').y;
    const scale = tHipH / Math.max(sHipH, 1e-3);
    const worldQ = new Map();
    const qTmp = new THREE.Quaternion(), qInv = new THREE.Quaternion(), pTmp = new THREE.Vector3();
    for (let f = 0; f < frames; f++) {
      const t = Math.min(f / fps, clip.duration);
      times[f] = t;
      mixer.setTime(t); sRoot.updateMatrixWorld(true);
      worldQ.clear();
      for (const k of order) {
        const tb = tBones.get(k);
        const sb = sBones.get(k);
        let wq;
        if (sb && sRest.q.has(k)) {
          // delta = Qs * Rs^-1 ; Qt = delta * Rt
          const qs = sb.getWorldQuaternion(new THREE.Quaternion());
          wq = qs.multiply(qInv.copy(sRest.q.get(k)).invert()).multiply(tRest.aligned.get(k));
        } else {
          wq = tRest.q.get(k).clone();
        }
        worldQ.set(k, wq);
        // parent world quaternion (parent bone animated or scene-static parent)
        const parent = tb.parent;
        const pk = parent ? boneKey(parent.name) : null;
        let pq;
        if (pk && worldQ.has(pk) && tBones.get(pk) === parent) pq = worldQ.get(pk);
        else pq = parent ? parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
        qTmp.copy(pq).invert().multiply(wq);
        tracks.get(k).set([qTmp.x, qTmp.y, qTmp.z, qTmp.w], f * 4);
      }
      // hips translation (world delta scaled), converted into the hips parent's space
      sHips.getWorldPosition(pTmp);
      const d = pTmp.sub(sRest.p.get('Hips')).multiplyScalar(scale);
      const tw = tRest.p.get('Hips').clone().add(d);
      const parent = tHips.parent;
      const local = parent ? parent.worldToLocal(tw.clone()) : tw;
      hipsPos.set([local.x, local.y, local.z], f * 3);
    }
    mixer.stopAllAction(); mixer.uncacheRoot(sRoot);
    // reset source skeleton
    const out = [];
    for (const k of order) out.push(new THREE.QuaternionKeyframeTrack(tBones.get(k).name + '.quaternion', times, tracks.get(k)));
    out.push(new THREE.VectorKeyframeTrack(tHips.name + '.position', times, hipsPos));
    return new THREE.AnimationClip(clip.name, clip.duration, out);
  }

  /** Procedural still pose: bones are rotated so they point in target directions (body space: +z forward, +x left). */
  _poseClip(name, target, tScene, tBones, tRest) {
    const sp = this.src.rest.p;
    const childOf = { LeftUpLeg: 'LeftLeg', RightUpLeg: 'RightLeg', LeftLeg: 'LeftFoot', RightLeg: 'RightFoot', LeftArm: 'LeftForeArm', RightArm: 'RightForeArm', LeftForeArm: 'LeftHand', RightForeArm: 'RightHand' };
    const tracks = [];
    const order = [];
    tScene.traverse((o) => { const k = boneKey(o.name); if (tBones.get(k) === o) order.push(k); });
    const worldQ = new Map();
    for (const k of order) {
      const tb = tBones.get(k);
      const parent = tb.parent; const pk = parent ? boneKey(parent.name) : null;
      const parentDelta = pk && worldQ.has(pk) ? worldQ.get(pk).clone().multiply(tRest.aligned.get(pk).clone().invert()) : new THREE.Quaternion();
      let wq = parentDelta.clone().multiply(tRest.aligned.get(k));
      if (target[k] && sp.get(k) && sp.get(childOf[k])) {
        const restDir = sp.get(childOf[k]).clone().sub(sp.get(k)).normalize().applyQuaternion(parentDelta);
        const want = new THREE.Vector3(...target[k]).normalize();
        wq = new THREE.Quaternion().setFromUnitVectors(restDir, want).multiply(wq);
      }
      worldQ.set(k, wq);
      const pq = pk && worldQ.has(pk) && tBones.get(pk) === parent ? worldQ.get(pk) : (parent ? parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion());
      const lq = pq.clone().invert().multiply(wq);
      tracks.push(new THREE.QuaternionKeyframeTrack(tb.name + '.quaternion', [0], [lq.x, lq.y, lq.z, lq.w]));
    }
    return new THREE.AnimationClip(name, 1, tracks);
  }

  /** Create an animated instance with optional random appearance. */
  create(key, { seed = 1, variation = true, height } = {}) {
    const model = this.models[key];
    const r = rng(seed);
    const obj = SkeletonUtils.clone(model.scene);
    const root = new THREE.Group();
    root.add(obj);
    const targetH = height ?? model.def.height * (variation ? 0.94 + r() * 0.1 : 1);
    obj.scale.multiplyScalar(targetH / model.height);
    const skin = 0.55 + r() * 0.45;
    const outfit = new THREE.Color().setHSL(r(), 0.25 + r() * 0.5, 0.35 + r() * 0.4);
    const pants = new THREE.Color().setHSL(r(), 0.15 + r() * 0.3, 0.2 + r() * 0.4);
    obj.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const m = o.material.clone();
      this.engine.prepMaterial(m);
      if (variation) {
        const n = (m.name || '').toLowerCase();
        if (/skin|body|head/.test(n) && !/outfit/.test(n)) m.color.setRGB(1, 0.92 + (skin - 0.55) * 0.15, 0.85 + (skin - 0.55) * 0.3).multiplyScalar(skin * 0.55 + 0.45);
        else if (/top|shirt|outfit_top/.test(n)) m.color.copy(outfit).multiplyScalar(1.6);
        else if (/bottom|pants/.test(n)) m.color.copy(pants).multiplyScalar(1.6);
        else if (/hair|beard/.test(n)) m.color.setHSL(0.07, 0.4, 0.12 + r() * 0.5);
        else if (/ch03|ch14/.test(n)) m.color.setHSL(r(), 0.12, 0.85 + r() * 0.15);
      }
      o.material = m;
    });
    const mixer = new THREE.AnimationMixer(obj);
    const actions = {};
    for (const [name, clip] of Object.entries(model.clips)) actions[name] = mixer.clipAction(clip);
    return { root, mesh: obj, mixer, actions, key, height: targetH };
  }
}

/** Small helper that cross-fades between named actions. */
export class AnimState {
  constructor(char) { this.c = char; this.current = null; }
  play(name, fade = 0.25, timeScale = 1) {
    const a = this.c.actions[name]; if (!a) return;
    a.timeScale = timeScale;
    if (this.current === name) return;
    const prev = this.current ? this.c.actions[this.current] : null;
    a.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (prev) prev.fadeOut(fade);
    this.current = name;
  }
  setSpeed(ts) { if (this.current) this.c.actions[this.current].timeScale = ts; }
}
