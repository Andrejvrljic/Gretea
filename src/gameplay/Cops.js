import * as THREE from 'three';
import { AnimState } from '../entities/Characters.js';
import { Ragdoll } from '../entities/Ragdoll.js';
import { holdWeapon, rayCapsule } from './Combat.js';
import { WEAPON, weaponTier, uvMeters } from './Weapons.js';
import { GROUP, groups } from '../physics/Physics.js';
import { SEA_LEVEL } from '../world/CityLayout.js';
import { dampAngle, angleDiff, rng } from '../core/utils.js';

/**
 * Police officers on foot: patrols walking the sidewalks, and the crews of pursuing patrol cars, who get out next to
 * the suspect. Wanted level 1: they run after you and arrest you. From level 2 they draw their pistols and shoot.
 * They can be shot (attacking an officer raises the wanted level), and get back into their car when the suspect is gone.
 *
 * The uniform is made of Poly Haven photo scans (CC0): navy cotton twill (denim_fabric_06) for shirt, trousers and cap,
 * black duty leather (brown_leather, darkened) for boots, belt, holster and visor, and a metal scan (metal_plate_02)
 * for the badge. Texture size follows the graphics preset: 4K on Ultra, 2K on High, 1K otherwise.
 */
const KEYS = ['man_beard', 'man_casual', 'man_beard', 'woman_casual'];
const TEX_DIR = { '4k': 'tex4k', '2k': 'tex', '1k': 'tex1k' };
const SIGHT = 70;           // m (half at night)
const FIRE_RANGE = 34;      // armed officers stop and shoot inside this distance
const RUN = 5.0, WALK = 1.35;
const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3(), _f = new THREE.Vector3(), _m = new THREE.Matrix4();

/** Shared uniform materials (one set for every officer, local and remote). */
class Uniform {
  constructor(game) {
    const e = game.engine, std = (o) => e.prepMaterial(new THREE.MeshStandardMaterial({ metalness: 0, roughness: 1, ...o }));
    // plain colours until the photo textures are there (then white, the scan carries the colour)
    this.shirt = std({ color: 0x1c2333 });
    this.trousers = std({ color: 0x141924 });
    this.cap = std({ color: 0x1c2333 });
    this.leather = std({ color: 0x151311 });
    this.badge = std({ color: 0xe8d9a8, metalness: 1, roughness: 0.3 });
    this.uvGeo = new Map();
    const dir = TEX_DIR[weaponTier(game.settings)], A = game.assets;
    const set = (m, t, tint) => { Object.assign(m, t); m.color.setHex(tint); m.needsUpdate = true; };
    // the scan is a very dark navy: lifted a little so the uniform reads as police blue in the sun, not black
    A.pbr('denim_fabric_06', { dir }).then((t) => { set(this.shirt, t, 0xffffff); set(this.cap, t, 0xffffff); set(this.trousers, t, 0xffffff); this.shirt.color.setRGB(1.45, 1.6, 2.0); this.cap.color.setRGB(1.3, 1.42, 1.8); this.trousers.color.setRGB(1.1, 1.18, 1.45); }).catch(() => {});
    A.pbr('brown_leather', { dir }).then((t) => set(this.leather, t, 0x2c2a2a)).catch(() => {});
    A.pbr('metal_plate_02', { arm: false }).then((t) => { this.badge.map = t.map; this.badge.normalMap = t.normalMap; this.badge.color.setRGB(2.4, 2.0, 1.2); this.badge.needsUpdate = true; }).catch(() => {});
  }
  /**
   * Outfit geometry with the fabric tiled (the outfits' own UV atlases cover a whole garment with 0..1). With `cut`
   * (mesh, world height in the rest pose) every triangle reaching below it is dropped: the civilian coats and tunics
   * of the character models become a uniform jacket that ends at the duty belt.
   */
  tiled(geo, k, cut) {
    let g = this.uvGeo.get(geo);
    if (!g) {
      g = geo.clone(); const uv = g.attributes.uv;
      if (uv) { for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k); uv.needsUpdate = true; }
      if (cut) {
        const pos = g.attributes.position, m = cut.mesh.matrixWorld, v = new THREE.Vector3(), low = new Uint8Array(pos.count);
        for (let i = 0; i < pos.count; i++) low[i] = v.fromBufferAttribute(pos, i).applyMatrix4(m).y < cut.y ? 1 : 0;
        const src = g.index ? g.index.array : [...Array(pos.count).keys()], out = [];
        for (let i = 0; i < src.length; i += 3) if (!low[src[i]] && !low[src[i + 1]] && !low[src[i + 2]]) out.push(src[i], src[i + 1], src[i + 2]);
        g.setIndex(out);
      }
      this.uvGeo.set(geo, g);
    }
    return g;
  }
}
function uniformOf(game) { return game._policeUniform || (game._policeUniform = new Uniform(game)); }

/** Mesh of primitives with metre-based UVs (the photo scans keep their real size). */
function part(geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, k = 3) {
  const m = new THREE.Mesh(uvMeters(geo, k), mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); return m;
}
/** Hangs `obj` on `bone` so that it sits at `world` (upright, facing +z) in the rest pose. */
function attach(bone, obj, world) {
  bone.updateWorldMatrix(true, false);
  _m.copy(bone.matrixWorld).invert().multiply(new THREE.Matrix4().makeTranslation(world.x, world.y, world.z));
  _m.decompose(obj.position, obj.quaternion, obj.scale);
  bone.add(obj);
}

/**
 * Turns a fresh character instance (rest pose, at the origin) into a police officer: uniform on the outfit meshes,
 * peaked cap with badge on the head, duty belt with holster on the hips.
 */
export function dressOfficer(game, char) {
  const U = uniformOf(game), bones = new Map();
  char.root.updateMatrixWorld(true);
  char.mesh.traverse((o) => { if (o.isBone) bones.set(o.name.replace(/^mixamorig[:_]?/i, ''), o); });
  const hipY = bones.get('Hips')?.getWorldPosition(new THREE.Vector3()).y;
  char.mesh.traverse((o) => {
    if (!o.isMesh) return;
    const n = (o.material?.name || '').toLowerCase();
    if (/outfit_top/.test(n)) { o.material = U.shirt; o.geometry = U.tiled(o.geometry, 5, hipY ? { mesh: o, y: hipY - 0.1 * char.height / 1.8 } : null); }
    else if (/outfit_bottom/.test(n)) { o.material = U.trousers; o.geometry = U.tiled(o.geometry, 5); }
    else if (/footwear/.test(n)) { o.material = U.leather; o.geometry = U.tiled(o.geometry, 3); }
    else if (/headwear/.test(n)) o.visible = false;
  });
  const wp = (k) => bones.get(k)?.getWorldPosition(new THREE.Vector3());
  const head = bones.get('Head'), hips = bones.get('Hips');
  const s = char.height / 1.8;
  if (head) {
    const top0 = wp('HeadTop_End') || wp('Head').add(new THREE.Vector3(0, 0.2 * s, 0));
    const neck = wp('Head');
    const cap = new THREE.Group();
    const r = 0.1 * s, bandH = 0.042 * s;
    // peaked service cap: leather band, crown flaring out to a wide flat top (oval, longer front to back), visor, badge
    cap.add(part(new THREE.CylinderGeometry(r, r * 0.98, bandH, 24), U.leather, 0, 0, 0));
    const crown = part(new THREE.CylinderGeometry(r * 1.3, r, 0.05 * s, 24), U.cap, 0, bandH / 2 + 0.025 * s, -0.006 * s); crown.scale.z = 1.08; cap.add(crown);
    const top = part(new THREE.CylinderGeometry(r * 1.31, r * 1.3, 0.008 * s, 24), U.cap, 0, bandH / 2 + 0.054 * s, -0.006 * s); top.scale.z = 1.08; cap.add(top);
    const visor = part(new THREE.CylinderGeometry(r * 1.01, r * 1.01, 0.006 * s, 18, 1, false, -Math.PI / 2, Math.PI), U.leather, 0, -bandH / 2 + 0.004 * s, 0, 0.22);
    visor.scale.z = (r + 0.058 * s) / r; cap.add(visor);
    cap.add(part(new THREE.BoxGeometry(0.03 * s, 0.034 * s, 0.006 * s), U.badge, 0, bandH / 2 + 0.022 * s, r * 1.2, -0.45, 0, 0, 30));
    cap.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    // the band sits low on the forehead
    const at = top0.clone().lerp(neck, 0.3); at.z += 0.004 * s;
    attach(head, cap, at);
  }
  if (hips && bones.get('LeftUpLeg') && bones.get('RightUpLeg')) {
    const l = wp('LeftUpLeg'), rr = wp('RightUpLeg'), c = wp('Hips');
    const rx = Math.abs(l.x - rr.x) * 0.5 + 0.075 * s, rz = rx * 0.72;
    const belt = new THREE.Group();
    const ring = part(new THREE.TorusGeometry(rx, 0.024 * s, 6, 28), U.leather, 0, 0, 0, Math.PI / 2);
    ring.scale.y = rz / rx; // ellipse in x/z (the torus lies in its local x/y plane, local y becomes depth)
    belt.add(ring);
    belt.add(part(new THREE.BoxGeometry(0.055 * s, 0.15 * s, 0.075 * s), U.leather, -rx - 0.01 * s, -0.06 * s, 0.01 * s, 0, 0, 0.05)); // holster (right side = -x)
    belt.add(part(new THREE.BoxGeometry(0.05 * s, 0.07 * s, 0.04 * s), U.leather, rx * 0.82, -0.01 * s, rz * 0.45));                   // pouch (left)
    belt.add(part(new THREE.BoxGeometry(0.045 * s, 0.03 * s, 0.01 * s), U.badge, 0, 0, rz + 0.004 * s, 0, 0, 0, 40));                  // buckle
    belt.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    attach(hips, belt, new THREE.Vector3(c.x, c.y + 0.07 * s, c.z + 0.005 * s));
  }
  char.police = true;
  return char;
}

/** Police officers on foot (see top of file). */
export class Cops {
  constructor(game) {
    this.game = game; this.r = rng(911); this.list = []; this.pool = []; this.created = 0; this.nextId = 1;
    const dens = game.settings.get('pedDensity') ?? 0.5;
    this.maxPatrol = Math.max(1, Math.round(1 + 4 * dens)); // Stromsparen 2, Hoch 5
    this.max = game.settings.mobile ? 6 : 9;
    this._spawnT = 2; this._seeT = 0; this._warnT = 0; this._armedWarned = false;
  }

  get ready() { return !!this.game.characters?.models?.man_beard && !!this.game.city?.layout; }

  // ------------------------------------------------------------------ pool
  _make() {
    const g = this.game, lib = g.characters, i = this.created;
    const key = KEYS[i % KEYS.length]; if (!lib.models[key]) return null;
    this.created++;
    const c = lib.create(key, { seed: 3100 + i * 17, variation: true });
    dressOfficer(g, c);
    c.root.visible = false; g.engine.scene.add(c.root);
    const gun = g.combat.models.create(WEAPON.PISTOL); gun.visible = false; g.engine.scene.add(gun);
    return { cop: true, char: c, anim: new AnimState(c), gun, female: /woman/.test(key), pos: new THREE.Vector3(), shadow: true };
  }
  _take() {
    if (this.pool.length) return this.pool.pop();
    if (this.created >= this.max || this._madeThisFrame) return null;
    this._madeThisFrame = true; // cloning a skinned character is slow: at most one per frame
    return this._make();
  }
  _activate(o, x, y, z, heading, role) {
    Object.assign(o, {
      id: this.nextId++ % 1000, role, hp: 100, heading, state: role === 'patrol' ? 'patrol' : 'engage', car: null, board: false,
      sees: false, lastSeen: null, lostT: 0, aimK: 0, fireT: 1 + this.r() * 1.5, avoidT: 0, blockT: 0, deadT: 0, ragdoll: null,
      loop: null, wp: 0, acc: 0, speed: 0, anim: o.anim,
    });
    o.pos.set(x, y, z);
    o.char.root.visible = true; o.char.root.position.copy(o.pos); o.char.root.rotation.y = heading;
    o.anim.current = null; o.anim.play(role === 'patrol' ? 'walk' : 'run', 0);
    o.char.mixer.setTime(this.r() * 2);
    this.list.push(o);
    return o;
  }
  _release(o) {
    const i = this.list.indexOf(o); if (i >= 0) this.list.splice(i, 1);
    if (o.ragdoll) { o.ragdoll.dispose(); o.ragdoll = null; }
    o.char.mesh.traverse((m) => { if (m.isSkinnedMesh) m.skeleton.pose(); });
    o.char.root.visible = false; o.gun.visible = false; o.anim.current = null; o.car = null;
    this.pool.push(o);
  }
  clearAll() { for (const o of [...this.list]) this._release(o); }

  // ------------------------------------------------------------------ spawning
  _spawnPatrol(p) {
    const L = this.game.city.layout;
    // blocks around the player (list refreshed when the player has moved on)
    if (!this._near || Math.hypot(p.x - this._nearAt.x, p.z - this._nearAt.z) > 40) {
      this._nearAt = { x: p.x, z: p.z };
      this._near = L.walkLoops.filter((l) => l.pts.some((q) => { const d = Math.hypot(q[0] - p.x, q[1] - p.z); return d > 30 && d < 150; }));
    }
    if (!this._near.length) return;
    const loop = this._near[Math.floor(this.r() * this._near.length)];
    const e = Math.floor(this.r() * 4), t = this.r(), a = loop.pts[e], c = loop.pts[(e + 1) % 4];
    const x = a[0] + (c[0] - a[0]) * t, z = a[1] + (c[1] - a[1]) * t, d = Math.hypot(x - p.x, z - p.z);
    if (d < 45 || d > 140) return;
    const y = this._ground(x, 2, z); if (y === null) return;
    const o = this._take(); if (!o) return;
    this._activate(o, x, y, z, 0, 'patrol');
    o.loop = loop; o.dir = this.r() < 0.5 ? 1 : -1; o.wp = o.dir > 0 ? (e + 1) % 4 : e;
  }
  /** Crew of a police car that stopped next to the suspect: two officers get out (driver side and passenger side). */
  deploy(car, n = 2) {
    const out = [];
    if (this.game.policeEnabled === false) return out;
    const f = car.forward(_f); f.y = 0; f.normalize();
    for (let k = 0; k < n; k++) {
      const o = this._take(); if (!o) break;
      const side = k ? -1 : 1, x = car.position.x - f.z * side * 1.6 + f.x * 0.4, z = car.position.z + f.x * side * 1.6 + f.z * 0.4;
      const y = this._ground(x, car.position.y + 1, z) ?? car.position.y - 0.4;
      this._activate(o, x, y, z, Math.atan2(f.x, f.z), 'unit');
      o.car = car; out.push(o);
    }
    if (out.length) this.game.audio.play('door');
    return out;
  }

  _ground(x, y, z) {
    const h = this.game.physics.raycast(_v.set(x, y + 1.1, z), DOWN, 3, groups(0xffff, GROUP.STATIC));
    if (!h || h.point.y < SEA_LEVEL - 0.2) return null;
    return h.point.y;
  }

  // ------------------------------------------------------------------ queries used by the police / combat
  seesPlayer() { return this.list.some((o) => o.sees && o.hp > 0); }
  /** An officer is right next to the (slow) suspect: counts for the arrest. */
  arresting(tgt, inCar) {
    const R = inCar ? 3.6 : 1.9;
    return this.list.some((o) => o.hp > 0 && !o.ragdoll && !o.board && Math.hypot(o.pos.x - tgt.x, o.pos.z - tgt.z) < R && Math.abs(o.pos.y - tgt.y) < 2);
  }
  /** Nearest officer along a ray (for every weapon; reported as kind 'soldier' with soldier.cop = true). */
  trace(start, dir, maxT) {
    let best = null;
    for (const o of this.list) {
      if (o.hp <= 0 || o.ragdoll || !o.char.root.visible) continue;
      const t = rayCapsule(start, dir, o.pos.x, o.pos.y + 0.15, o.pos.y + 1.72, o.pos.z, 0.36);
      if (t < (best ? best.t : maxT)) best = { t, kind: 'soldier', soldier: o };
    }
    return best;
  }
  hurt(o, dmg, dir, byPlayer) {
    if (o.hp <= 0) return;
    o.hp -= dmg;
    const g = this.game, P = g.police;
    if (byPlayer) P.atLeast(o.hp <= 0 ? 3 : 2, o.hp <= 0 ? 'Polizist getötet' : 'Angriff auf einen Polizisten');
    o.lastSeen = this._target().clone();
    if (o.hp > 0) { o.fireT = Math.min(o.fireT, 0.4); return; }
    o.char.root.updateMatrixWorld(true);
    o.ragdoll = new Ragdoll(g.physics, o.char, { x: dir.x * 5, y: 2, z: dir.z * 5 }); o.deadT = 0; o.gun.visible = false;
    g.audio.play('thud');
  }
  blast(pos, R, own) {
    for (const o of this.list) {
      if (o.hp <= 0) continue;
      const d = o.pos.distanceTo(pos); if (d > R) continue;
      _d.subVectors(o.pos, pos).setY(0).normalize();
      this.hurt(o, 160 * (1 - d / R) + 20, _d.clone(), own);
    }
  }
  blips() {
    const out = [];
    for (const o of this.list) if (o.hp > 0 && o.state === 'engage') out.push({ x: o.pos.x, z: o.pos.z, color: '#4b7bff', size: 3 });
    return out;
  }
  /** Officers in pursuit for the multiplayer message: [id, x, y, z, heading, state(0 idle 1 walk 2 run 3 aim 4 down), aimY]. */
  netState(me, out) {
    const r2 = (x) => Math.round(x * 100) / 100;
    for (const o of this.list) {
      if (out.length >= 8 || o.role === 'patrol' && o.state !== 'engage' || o.pos.distanceTo(me) > 400) continue;
      const st = o.hp <= 0 ? 4 : o.aimK > 0.5 ? 3 : o.speed > 3 ? 2 : o.speed > 0.2 ? 1 : 0;
      out.push([o.id, r2(o.pos.x), r2(o.pos.y), r2(o.pos.z), r2(Math.atan2(Math.sin(o.heading), Math.cos(o.heading))), st, o.armed ? 1 : 0]);
    }
    return out;
  }

  /** Where the officers aim: the player, or the vehicle they are in. */
  _target() {
    const p = this.game.player;
    if (p.vehicle) return _t.copy(p.vehicle.position).setY(p.vehicle.position.y + 0.7);
    return _t.set(p.position.x, p.position.y + 1.2, p.position.z);
  }
  _sees(o, tgt, night) {
    const d = o.pos.distanceTo(tgt);
    if (d > SIGHT * (night > 0.5 ? 0.55 : 1)) return false;
    _v.set(o.pos.x, o.pos.y + 1.6, o.pos.z); _d.subVectors(tgt, _v); const L = _d.length(); _d.divideScalar(L);
    return !this.game.physics.raycast(_v, _d, L - 1.2, groups(0xffff, GROUP.STATIC), this.game.player.vehicle?.body);
  }

  // ------------------------------------------------------------------ update
  update(dt) {
    const g = this.game, p = g.player;
    this._madeThisFrame = false;
    if (!this.ready || g.plane) { if (g.plane && this.list.length) this.clearAll(); return; }
    const me = p.vehicle ? p.vehicle.position : p.position;
    const wanted = g.policeEnabled === false ? 0 : g.police.wanted;
    // patrols on the sidewalks around the player
    this._spawnT -= dt;
    if (this._spawnT <= 0) {
      this._spawnT = 1.2;
      if (this.list.filter((o) => o.role === 'patrol').length < this.maxPatrol) this._spawnPatrol(me);
    }
    const tgt = this._target().clone();
    this._seeT -= dt;
    if (this._seeT <= 0) {
      this._seeT = 0.25;
      const night = g.sky.nightFactor;
      for (const o of this.list) {
        o.sees = o.hp > 0 && !o.ragdoll && !p.dead && this._sees(o, tgt, night);
        if (o.sees) o.lastSeen = tgt.clone();
        // the crew of a pursuing car is told by radio where the suspect is
        else if (wanted > 0 && o.role === 'unit' && o.pos.distanceTo(tgt) < 90) o.lastSeen = tgt.clone();
      }
    }
    this._warnT -= dt;
    if (!wanted) this._armedWarned = false;
    const cam = g.engine.camera.position;
    for (const o of [...this.list]) this._cop(o, dt, tgt, cam, wanted, me);
  }

  _cop(o, dt, tgt, cam, wanted, me) {
    const g = this.game, c = o.char, dc = o.pos.distanceTo(cam), dMe = Math.hypot(o.pos.x - me.x, o.pos.z - me.z);
    if (o.ragdoll) {
      o.deadT += dt;
      if (dc < 200) o.ragdoll.update(dt);
      if (o.deadT > 25 || (o.deadT > 4 && dc > 160)) this._release(o);
      return;
    }
    if (o.hp <= 0) { this._release(o); return; }
    // patrols out of range (and not after anyone) go home
    if (o.role === 'patrol' && o.state !== 'engage' && dMe > 170) { this._release(o); return; }
    if (o.role === 'unit' && (!o.car || !o.car.police)) { o.role = 'patrol'; o.car = null; o.board = false; } // car gone / stolen: on foot from now on
    const d = o.pos.distanceTo(tgt), toT = Math.atan2(tgt.x - o.pos.x, tgt.z - o.pos.z);
    let move = 0, want = o.heading, aim = 0;
    o.armed = wanted >= 2;
    const hunting = wanted > 0 && !g.player.dead && (o.sees || o.lastSeen) && (o.role === 'unit' || o.sees || o.state === 'engage');
    if (o.role === 'unit' && (o.board || wanted === 0 || (!o.sees && o.car.position.distanceTo(tgt) > 65))) {
      // back into the car (pursuit over, or the suspect got away from it)
      if (!o.board) o.boardT = 0;
      o.board = true; o.state = 'board'; o.boardT += dt;
      const cp = o.car.position;
      want = Math.atan2(cp.x - o.pos.x, cp.z - o.pos.z); move = RUN * 0.85;
      // in at the door (or after a while anyway, e.g. blocked by a wall)
      if (Math.hypot(cp.x - o.pos.x, cp.z - o.pos.z) < 2.8 || dc > 260 || o.boardT > 15) { this._release(o); return; }
    } else if (hunting) {
      o.state = 'engage';
      const goal = o.sees ? tgt : o.lastSeen;
      want = Math.atan2(goal.x - o.pos.x, goal.z - o.pos.z);
      if (o.armed && o.sees && d < FIRE_RANGE) { aim = 1; want = toT; move = d > 22 ? WALK : 0; }
      else if (!o.armed && o.sees && d < 1.7 && !g.player.vehicle) { want = toT; } // hands on the suspect: arrest (see Police)
      else {
        move = RUN;
        if (!o.sees && Math.hypot(goal.x - o.pos.x, goal.z - o.pos.z) < 2.5) o.lastSeen = null;
      }
      if (o.sees && this._warnT <= 0) {
        this._warnT = 25;
        g.hud.notify(o.armed ? '<b>Polizei:</b> „Waffe weg! Hände hoch!“' : '<b>Polizei:</b> „Stehen bleiben! Polizei!“', 3000);
      }
    } else if (o.role === 'patrol') {
      o.state = 'patrol';
      if (!o.loop) this._joinLoop(o);
      const w = o.loop.pts[o.wp];
      want = Math.atan2(w[0] - o.pos.x, w[1] - o.pos.z); move = WALK;
      if (Math.hypot(w[0] - o.pos.x, w[1] - o.pos.z) < 1.2) o.wp = (o.wp + o.dir + 4) % 4;
    } else { o.state = 'idle'; want = toT; }
    // obstacle avoidance (houses, cars): sidestep for a moment
    if (move > 0) {
      o.blockT -= dt;
      if (o.blockT <= 0) {
        o.blockT = 0.3;
        _v.set(o.pos.x, o.pos.y + 1, o.pos.z); _d.set(Math.sin(o.heading), 0, Math.cos(o.heading));
        // (the own car is no obstacle on the way back to it)
        if (g.physics.raycast(_v, _d, 1.5, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE), o.board ? o.car.body : g.player.vehicle?.body)) o.avoidT = 0.8;
      }
      if (o.avoidT > 0) { o.avoidT -= dt; want = o.heading + 1.3; }
    }
    o.heading = dampAngle(o.heading, want, move > 3 ? 8 : 5, dt);
    o.speed = 0;
    if (move > 0) {
      const nx = o.pos.x + Math.sin(o.heading) * move * dt, nz = o.pos.z + Math.cos(o.heading) * move * dt;
      const y = this._ground(nx, o.pos.y, nz);
      if (y !== null && y - o.pos.y < 0.6) { o.pos.set(nx, y, nz); o.speed = move; } else o.avoidT = 0.6;
    }
    // shooting: single shots / short strings; accuracy drops with distance and a fast target
    o.fireT -= dt;
    if (aim >= 1 && o.fireT <= 0 && Math.abs(angleDiff(o.heading, toT)) < 0.3) {
      if (!this._armedWarned) { this._armedWarned = true; o.fireT = 1.2; } // the warning comes first
      else { o.fireT = (wanted >= 3 ? 0.5 : 0.8) + this.r() * (wanted >= 3 ? 0.6 : 1.0); this._shoot(o, tgt, d, wanted); }
    }
    // ---- looks (skipped far away)
    const vis = dc < 170;
    if (c.root.visible !== vis) c.root.visible = vis;
    if (!vis) { o.gun.visible = false; return; }
    const shadow = dc < 50;
    if (shadow !== o.shadow) { o.shadow = shadow; c.mesh.traverse((m) => { if (m.isMesh) m.castShadow = shadow; }); }
    o.anim.play(o.speed > 3 ? 'run' : o.speed > 0 ? 'walk' : 'idle', 0.25, o.speed > 3 ? 1.05 : o.speed > 0 ? o.speed / 1.4 : 1);
    const step = dc < 60 ? 0 : dc < 110 ? 1 / 30 : 1 / 15;
    o.acc += dt; if (o.acc >= step) { c.mixer.update(o.acc); o.acc = 0; }
    c.root.position.copy(o.pos); c.root.rotation.y = o.heading;
    o.aimK += ((aim > 0 && o.speed < 2 ? 1 : 0) - o.aimK) * Math.min(1, dt * 7);
    if (o.armed && dc < 120) {
      c.root.updateMatrixWorld(true);
      const aimDir = _d.set(tgt.x - o.pos.x, tgt.y - (o.pos.y + 1.45), tgt.z - o.pos.z).normalize();
      holdWeapon(c, o.gun, WEAPON.PISTOL, { aimK: o.aimK, aimDir, fwd: _f.set(Math.sin(o.heading), 0, Math.cos(o.heading)), show: true });
    } else o.gun.visible = false;
  }

  /** A patrol that lost its pursuit walks to the nearest sidewalk loop and goes on from there. */
  _joinLoop(o) {
    const L = this.game.city.layout, b = L.blockAt(o.pos.x, o.pos.z);
    let loop = b ? L.walkLoops[L.blocks.indexOf(b)] : null;
    if (!loop) { let bd = 1e18; for (const l of L.walkLoops) { const q = l.pts[0], dd = (q[0] - o.pos.x) ** 2 + (q[1] - o.pos.z) ** 2; if (dd < bd) { bd = dd; loop = l; } } }
    o.loop = loop; o.dir = 1;
    let bi = 0, bd = 1e18; loop.pts.forEach((q, i) => { const dd = (q[0] - o.pos.x) ** 2 + (q[1] - o.pos.z) ** 2; if (dd < bd) { bd = dd; bi = i; } });
    o.wp = bi;
  }

  _shoot(o, tgt, d, wanted) {
    const g = this.game, p = g.player;
    const fast = (p.vehicle ? p.vehicle.speed : p.speed || 0) > 5;
    const err = (0.3 + d / 38) * (wanted >= 4 ? 0.8 : 1.15) * (fast ? 1.7 : 1);
    _v.copy(tgt).add(_d.set((this.r() - 0.5) * err, (this.r() - 0.5) * err, (this.r() - 0.5) * err));
    const from = o.gun.visible ? o.gun.userData.muzzle.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(o.pos.x, o.pos.y + 1.45, o.pos.z);
    g.military.fireGun(from, _v.sub(from).normalize(), { npc: true, dmg: wanted >= 4 ? 9 : wanted >= 3 ? 7 : 5, cause: 'police' });
    g.peds.panicAt(o.pos.clone(), 30); // bystanders run
  }
}
