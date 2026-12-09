import * as THREE from 'three';
import { RECIPES } from './Cooking.js';
import { armRig, pointBone } from './Combat.js';

/*
 * Eating – the only way to get health back. Every dish you cook at home is either eaten at once or packed into
 * your backpack (max. 10 portions) and eaten on the way with X (touch: ESSEN). The best fitting dish is taken: the
 * smallest one that fills you up, else the biggest.
 *
 * Every dish has its own animation, made on the skeleton (two-bone IK on both arms) with the dish in the hands:
 *  - spoon dishes (pasta, curry, stir-fry, fruit salad in a wooden bowl; omelette, fish, paella on a carved plate):
 *    the left hand holds the bowl in front of the chest, the right hand scoops with a wooden spoon, a piece of the
 *    food rides on the spoon to the mouth, the bowl empties bite by bite, hot dishes steam, the head chews;
 *  - finger food (scrambled egg on toast, cheese toast): bites out of the toast, crumbs fall, the melted cheese
 *    pulls a string that snaps;
 *  - curry is hot (little red sparks), fruit salad is fresh (green sparkles), the paella is a feast (golden ones).
 * Health comes in with every bite (+numbers over the head). Moving stops eating (what you ate stays eaten).
 * Bowl, plate and spoon: Poly Haven wooden_bowl_02, carved_wooden_plate, wooden_spoon (CC0); the food on them is
 * made of simple shapes in plain colours.
 */

export const MAX_MEALS = 10;
const UP = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const ss = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const backOut = (x) => { x = Math.min(1, Math.max(0, x)); const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };

/** How each dish is eaten and what it looks like. */
const DISHES = {
  eggs: { style: 'bite', bites: 3, hot: true, main: 0xf5d34a },
  toast: { style: 'bite', bites: 3, hot: true, cheese: true, main: 0xf2b632 },
  omelette: { style: 'spoon', dish: 'plate', bites: 4, hot: true, main: 0xf2cf52 },
  pasta: { style: 'spoon', dish: 'bowl', bites: 5, hot: true, main: 0xc0391f },
  stirfry: { style: 'spoon', dish: 'bowl', bites: 4, hot: true, main: 0xefe9dc },
  curry: { style: 'spoon', dish: 'bowl', bites: 5, hot: true, spicy: true, main: 0xdb8a22 },
  fish: { style: 'spoon', dish: 'plate', bites: 4, hot: true, main: 0xe9e2cf },
  fruit: { style: 'spoon', dish: 'bowl', bites: 3, fresh: true, main: 0xffb020 },
  paella: { style: 'spoon', dish: 'plate', bites: 6, hot: true, feast: true, main: 0xe8b23a },
};

export class Eating {
  constructor(game) {
    this.game = game;
    this.job = null;
    this._mats = new Map();
    this._parts = []; // crumbs and sparks
    this._models = null;
    this._chip = null; this._chipTxt = '';
  }

  // ------------------------------------------------------------------ backpack (save game)
  get meals() { const s = this.game.state; if (!s.meals || typeof s.meals !== 'object' || Array.isArray(s.meals)) s.meals = {}; return s.meals; }
  get count() { return Object.values(this.meals).reduce((n, k) => n + Math.max(0, k | 0), 0); }
  get full() { return this.count >= MAX_MEALS; }
  get maxMeals() { return MAX_MEALS; }
  pack(id) {
    if (this.full) return false;
    this.meals[id] = (this.meals[id] | 0) + 1;
    return true;
  }
  packedText() {
    const list = RECIPES.filter((r) => this.meals[r.id] > 0).map((r) => `${this.meals[r.id]}× ${r.name}`);
    return list.length ? list.join(' · ') : 'leer';
  }
  /** The packed dish that fits best: the smallest that fills you up, otherwise the biggest. */
  pick() {
    const p = this.game.player, need = 100 - p.health;
    const have = RECIPES.filter((r) => this.meals[r.id] > 0);
    if (!have.length) return null;
    const enough = have.filter((r) => r.heal >= need).sort((a, b) => a.heal - b.heal);
    return enough[0] || have.sort((a, b) => b.heal - a.heal)[0];
  }
  get active() { return !!this.job; }

  /** X / ESSEN: eat something from the backpack. */
  tryEat() {
    const g = this.game, p = g.player;
    if (this.job) return;
    if (!this.count) { g.hud.notify('Kein Essen dabei. Koch zu Hause am Herd und wähle <b>Mitnehmen</b> – nur selbst gekochtes Essen heilt dich.', 5000); return; }
    if (p.vehicle || g.plane) { g.hud.notify('Zum Essen erst aussteigen.'); return; }
    if (p.swimming || !p.grounded && !p.seat || p.dead || p.ragdoll || p.seat?.lie) return;
    if (p.health >= 99.5) { g.hud.notify(`Du bist satt – volle Gesundheit. Im Rucksack: ${this.packedText()}`, 3500); return; }
    const r = this.pick(); if (!r) return;
    this.meals[r.id]--; if (this.meals[r.id] <= 0) delete this.meals[r.id];
    this.start(r.id, true);
  }

  // ------------------------------------------------------------------ the animation
  start(id, packed = false) {
    const g = this.game, p = g.player, r = RECIPES.find((x) => x.id === id), D = DISHES[id];
    if (!r || !D || this.job) return;
    this._load();
    const T = D.style === 'spoon' ? 1.0 : 1.2;
    this.job = { r, D, id, t: 0, T, intro: 0.5, n: D.bites, bite: -1, healed: 0, seat: p.seat, packed, steam: 0, loaded: false, string: 0, chewT: 0 };
    this._build(this.job);
    g.audio.play('unwrap');
  }
  /** Moving or getting up stops eating: what you ate stays eaten, an untouched dish goes back into the backpack. */
  cancel(quiet = false) {
    const j = this.job; if (!j) return;
    this.job = null;
    this._remove(j);
    if (j.bite < 0 && j.packed) this.meals[j.id] = (this.meals[j.id] | 0) + 1;
    else if (j.bite >= 0 && !quiet) this.game.hud.notify(`<b>${j.r.name}</b> nicht aufgegessen – ${Math.round(j.healed)} Gesundheit bekommen.`, 2500);
  }
  _finish(j) {
    const g = this.game, r = j.r;
    this.job = null;
    this._remove(j);
    if (r.energy) g.shops.energyT = Math.max(g.shops.energyT, r.energy);
    const st = g.state.stats; st.eaten = (st.eaten || 0) + 1;
    g.audio.play('yum');
    g.hud.notify(`<b>${r.name}</b> aufgegessen · ${this.game.houses.cooking.effectText(r)}${this.count ? ` · im Rucksack: ${this.count}` : ''}`, 3000);
    g.save(false);
  }

  /** Called by the player right after the animation mixer (like the combat pose). */
  pose(dt) {
    this._updateParts(dt);
    this._hudChip();
    const j = this.job; if (!j) return;
    const g = this.game, p = g.player;
    if (p.dead || p.ragdoll || p.vehicle || p.swimming || p.seat !== j.seat) { this.cancel(true); return; }
    const char = p.char, R = armRig(char), head = headBone(char);
    if (!R || !R.LeftArm || !R.LeftForeArm || !R.LeftHand || !head) { this._eatAll(j); return; }
    j.t += dt;
    const total = j.intro + j.n * j.T + 0.55, out = Math.max(0, j.t - (total - 0.55)) / 0.55;
    const w = Math.min(ss(j.t / 0.35), 1 - ss(out)); // arms blend in and out
    // body frame
    const yaw = p.seat ? p.seat.yaw : p.heading;
    const f = _f.set(Math.sin(yaw), 0, Math.cos(yaw)), rt = _r.set(-Math.cos(yaw), 0, Math.sin(yaw)); // forward, the figure's right
    char.root.updateMatrixWorld(true);
    const LS = wp(R.LeftArm, _a1), RS = wp(R.RightArm, _a2), C = _c.copy(LS).add(RS).multiplyScalar(0.5);
    const mouth = wp(head, _m).addScaledVector(f, 0.1).addScaledVector(UP, -0.035);
    // bite timing
    const tb = j.t - j.intro, i = Math.floor(tb / j.T), u = tb / j.T - i;
    const inBites = tb >= 0 && i < j.n;
    if (inBites && u >= (j.D.style === 'spoon' ? 0.64 : 0.4) && j.bite < i) this._bite(j, i, mouth);
    if (j.t >= total) { this._finish(j); return; }
    const pop = j.t < j.intro ? backOut(j.t / 0.42) : 1 - ss(out * 1.3);
    if (j.D.style === 'spoon') this._spoonPose(j, R, f, rt, C, mouth, inBites ? u : -1, w, pop, dt);
    else this._bitePose(j, R, f, rt, C, mouth, inBites ? u : -1, w, pop, dt);
    // chewing: the head bobs a little after each bite
    if (j.chewT > 0) { j.chewT -= dt; rotateBoneWorld(head, rt, Math.sin(j.chewT * 22) * 0.06 * Math.min(1, j.chewT * 3)); }
    // steam from hot food
    if (j.D.hot && j.obj && (j.steam -= dt) <= 0) {
      j.steam = 0.3; const o = j.obj.position;
      g.smoke.emit(o.x + (Math.random() - 0.5) * 0.05, o.y + 0.08, o.z + (Math.random() - 0.5) * 0.05, 0, 0.14 + Math.random() * 0.08, 0, 0.7 + Math.random() * 0.3, 0.025, 1, 0.07);
    }
  }

  /** Bowl / plate on the open left hand, spoon in the right fist: scoop, up to the mouth, down again. */
  _spoonPose(j, R, f, rt, C, mouth, u, w, pop, dt) {
    const char = this.game.player.char, HL = handRig(char, 'Left'), HR = handRig(char, 'Right');
    const bowlAt = _b.copy(C).addScaledVector(f, 0.3).addScaledVector(UP, -0.25).addScaledVector(rt, -0.04);
    // left hand flat under the bowl, palm up, fingers forward
    ik(R.LeftArm, R.LeftForeArm, R.LeftHand, _t.copy(bowlAt).addScaledVector(UP, -0.03).addScaledVector(f, -0.07).addScaledVector(rt, -0.02), _p.copy(UP).negate().addScaledVector(rt, -0.8).addScaledVector(f, -0.3), w);
    const palmL = HL ? grip(R.LeftHand, HL, _d1.copy(f).addScaledVector(rt, 0.35).normalize(), UP, 0.22, w) : null;
    const top = j.D.dish === 'bowl' ? 0.072 : 0.03;
    if (palmL) j.obj.position.copy(palmL.c).addScaledVector(palmL.n, 0.022);
    else j.obj.position.copy(wp(R.LeftHand, _a1)).addScaledVector(f, 0.06).addScaledVector(UP, 0.03);
    j.obj.quaternion.setFromAxisAngle(UP, Math.atan2(f.x, f.z)).premultiply(_q.setFromAxisAngle(rt, -0.22)); // tilted towards you
    j.obj.scale.setScalar(pop);
    const surf = _s.copy(j.obj.position).addScaledVector(UP, top * pop);
    // right hand: keyframes for the spoon tip and the direction from the fist to the tip
    const dScoop = _d1.copy(rt).multiplyScalar(-0.75).addScaledVector(f, 0.35).addScaledVector(UP, -0.55).normalize();
    const dMouth = _d2.copy(rt).multiplyScalar(-0.35).addScaledVector(f, -0.65).addScaledVector(UP, 0.45).normalize(); // fist in front of the face, spoon up into the mouth
    const rest = _t2.copy(surf).addScaledVector(rt, 0.1).addScaledVector(UP, 0.07);
    let tip, dir, km = 0; // km: 0 = scooping hand, 1 = hand at the mouth
    if (u < 0) { tip = rest; dir = _d3.copy(dScoop); }
    else if (u < 0.22) { const k = ss(u / 0.22); tip = _t3.copy(rest).lerp(surf, k); dir = _d3.copy(dScoop); }
    else if (u < 0.34) { const k = (u - 0.22) / 0.12; tip = _t3.copy(surf).addScaledVector(rt, -0.03 + 0.05 * k).addScaledVector(UP, -0.005 + 0.012 * k); dir = _d3.copy(dScoop); if (!j.loaded && k > 0.5) this._load1(j); }
    else if (u < 0.62) { const k = ss((u - 0.34) / 0.28); km = k; tip = _t3.copy(surf).addScaledVector(UP, 0.01).lerp(mouth, k); dir = _d3.copy(dScoop).lerp(dMouth, k).normalize(); }
    else if (u < 0.72) { km = 1; tip = _t3.copy(mouth); dir = _d3.copy(dMouth); }
    else { const k = ss((u - 0.72) / 0.28); km = 1 - k; tip = _t3.copy(mouth).lerp(rest, k); dir = _d3.copy(dMouth).lerp(dScoop, k).normalize(); }
    // fist grip: the handle lies across the closed fist and comes out on the thumb side (spoon axis = pinky -> index).
    // Knuckles point forward over the bowl and to the left in front of the face; palm = spoon x knuckles (right hand).
    const kn = _kn.copy(f).multiplyScalar(1 - 0.8 * km).addScaledVector(rt, -1.1 * km).addScaledVector(UP, 0.25 + 0.35 * km);
    kn.addScaledVector(dir, -kn.dot(dir)).normalize();
    const palm = _pa.crossVectors(dir, kn).normalize();
    ik(R.RightArm, R.RightForeArm, R.RightHand, _h.copy(tip).addScaledVector(dir, -0.087).addScaledVector(kn, -0.075).addScaledVector(palm, -0.03), _p.copy(UP).negate().addScaledVector(rt, 0.5).addScaledVector(f, -0.1), w);
    const fist = HR ? grip(R.RightHand, HR, kn, palm, 1, w) : null;
    if (j.spoon) {
      if (fist) j.spoon.position.copy(fist.c); else j.spoon.position.copy(tip).addScaledVector(dir, -0.087);
      orient(j.spoon, fist ? fist.s : dir);
      j.spoon.scale.setScalar(pop);
      j.spoon.visible = true;
    }
  }

  /** Finger food held at the fingertips: up to the mouth, bite, crumbs, (cheese string), down. */
  _bitePose(j, R, f, rt, C, mouth, u, w, pop, dt) {
    const HR = handRig(this.game.player.char, 'Right');
    const restTip = _t2.copy(C).addScaledVector(f, 0.3).addScaledVector(UP, -0.17).addScaledVector(rt, -0.05);
    const dRest = _d1.copy(rt).multiplyScalar(-0.8).addScaledVector(UP, 0.15).addScaledVector(f, -0.15).normalize(); // toast across in front of the chest
    const dMouth = _d2.copy(rt).multiplyScalar(-0.35).addScaledVector(f, -0.75).addScaledVector(UP, 0.2).normalize(); // its front end in the mouth
    const len = 0.105 - Math.min(0.07, Math.max(0, j.bite + (u >= 0.4 ? 1 : 0)) * 0.035); // the toast gets shorter
    let tip, dir;
    if (u < 0) { tip = restTip; dir = _d3.copy(dRest); }
    else if (u < 0.35) { const k = ss(u / 0.35); tip = _t3.copy(restTip).lerp(mouth, k); dir = _d3.copy(dRest).lerp(dMouth, k).normalize(); }
    else if (u < 0.45) { tip = _t3.copy(mouth).addScaledVector(dMouth, (u - 0.35) * 0.2); dir = _d3.copy(dMouth); }
    else if (u < 0.75) { const k = ss((u - 0.45) / 0.3); tip = _t3.copy(mouth).lerp(restTip, k); dir = _d3.copy(dMouth).lerp(dRest, k).normalize(); }
    else { tip = restTip; dir = _d3.copy(dRest); }
    ik(R.RightArm, R.RightForeArm, R.RightHand, _h.copy(tip).addScaledVector(dir, -(0.085 + len)), _p.copy(UP).negate().addScaledVector(rt, 0.35).addScaledVector(f, 0.1), w);
    const g2 = HR ? grip(R.RightHand, HR, dir, _pa.copy(UP).negate().addScaledVector(rt, -0.3), 0.5, w) : null;
    if (g2) j.obj.position.copy(g2.c).addScaledVector(g2.d, 0.02).addScaledVector(g2.n, 0.012);
    else j.obj.position.copy(wp(R.RightHand, _a2)).addScaledVector(dir, 0.09);
    orient(j.obj, g2 ? g2.d : dir);
    j.obj.scale.setScalar(pop);
    // melted cheese pulls a string from the mouth when the toast comes away, then snaps
    if (j.str) {
      const on = j.D.cheese && u >= 0.42 && u < 0.6;
      j.str.visible = on;
      if (on) {
        const front = _s.copy(j.obj.position).addScaledVector(g2 ? g2.d : dir, len);
        const L = front.distanceTo(mouth), thin = 1 - (u - 0.42) / 0.18;
        j.str.position.copy(front).add(mouth).multiplyScalar(0.5);
        j.str.quaternion.setFromUnitVectors(UP, _v.copy(mouth).sub(front).normalize());
        j.str.scale.set(0.5 + thin, Math.max(0.01, L / 0.1), 0.5 + thin);
        if (u > 0.585 && !j.snapped) { j.snapped = true; this.game.audio.play('snap'); this._burst(mouth, 0xf2b632, 4, 0.6, -1); }
      } else if (u < 0.42) j.snapped = false;
    }
  }

  /** One bite: health, a piece of the food goes, sounds, numbers, particles. */
  _bite(j, i, mouth) {
    const g = this.game, p = g.player;
    j.bite = i;
    const add = i === j.n - 1 ? j.r.heal - j.healed : Math.round(j.r.heal / j.n);
    const before = p.health;
    p.health = Math.min(100, p.health + add); j.healed += add;
    j.chewT = 0.75;
    // the food gets less
    const parts = j.pieces || [], from = Math.round(parts.length * i / j.n), to = Math.round(parts.length * (i + 1) / j.n);
    for (let k = from; k < to; k++) if (parts[k]) parts[k].visible = false;
    if (j.base) { const s = Math.max(0.05, 1 - (i + 1) / j.n); j.base.scale.set(0.4 + 0.6 * s, s, 0.4 + 0.6 * s); j.base.visible = i < j.n - 1; }
    if (j.load) j.load.visible = false; j.loaded = false;
    g.audio.play(j.D.style === 'bite' ? 'crunch' : 'chew');
    if (j.D.style === 'bite') this._burst(mouth, j.D.cheese ? 0xd9a25a : 0xc98a45, 7, 0.9, -1); // crumbs fall
    if (j.D.spicy && i >= 1) { this._burst(mouth, 0xff4a1c, 6, 1.4, 1); if (i === 2) g.hud.notify('<b>Scharf!</b> 🌶', 1400); }
    if (j.D.fresh) this._burst(mouth, 0x8cff6b, 5, 0.9, 1);
    if (j.D.feast && i === j.n - 1) this._burst(mouth, 0xffd25a, 18, 1.6, 1);
    this._floater(mouth, `+${Math.round(p.health - before)}`, i === j.n - 1 && j.D.feast);
  }
  /** No skeleton (should not happen): eat without animation. */
  _eatAll(j) { const p = this.game.player; p.health = Math.min(100, p.health + j.r.heal - j.healed); j.healed = j.r.heal; this._finish(j); }

  // ------------------------------------------------------------------ meshes
  _load() {
    if (this._models) return;
    const A = this.game.assets;
    this._models = {};
    for (const n of ['wooden_bowl_02', 'carved_wooden_plate', 'wooden_spoon']) A.model(`props/${n}.glb`).then((m) => { this._models[n] = m.scene; if (this.job) this._attachModels(this.job); }).catch(() => { /* plain shapes only */ });
  }
  _mat(hex, rough = 0.6, metal = 0) {
    const k = hex + '|' + rough + '|' + metal;
    let m = this._mats.get(k);
    if (!m) { m = this.game.engine.prepMaterial(new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal })); this._mats.set(k, m); }
    return m;
  }
  _build(j) {
    const scene = this.game.engine.scene, D = j.D, id = j.id;
    const g = j.obj = new THREE.Group(); g.name = 'meal'; g.scale.setScalar(0.001);
    const food = j.food = new THREE.Group(); g.add(food);
    const pieces = j.pieces = [];
    const M = (c, r, m) => this._mat(c, r, m);
    const add = (geo, mat, x, y, z, piece = true, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.castShadow = false; food.add(o); if (piece) pieces.push(o); return o;
    };
    const rnd = rng(id.length * 977 + 13);
    const disc = (r, h, c, rough = 0.5) => new THREE.CylinderGeometry(r, r * 0.92, h, 22);
    const sph = (r) => new THREE.SphereGeometry(r, 9, 7), cube = (s) => new THREE.BoxGeometry(s, s, s);
    const scatter = (n, R0, y, fn) => { for (let k = 0; k < n; k++) { const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * R0; fn(Math.cos(a) * r, y, Math.sin(a) * r, k); } };
    if (D.style === 'spoon') {
      const top = D.dish === 'bowl' ? 0.062 : 0.022, R0 = D.dish === 'bowl' ? 0.06 : (id === 'paella' ? 0.1 : 0.085);
      food.position.y = top;
      const base = (c, rough) => { j.base = add(disc(R0, 0.012, c), M(c, rough), 0, 0, 0, false); };
      if (id === 'pasta') {
        base(0xb8321e, 0.35);
        const pen = new THREE.CylinderGeometry(0.006, 0.006, 0.03, 8, 1, true), pm = M(0xe8c66a, 0.55);
        scatter(16, R0 * 0.8, 0.01, (x, y, z) => add(pen, pm, x, y + rnd() * 0.006, z, true, Math.PI / 2, rnd() * 6, 0));
        scatter(7, R0 * 0.7, 0.018, (x, y, z) => add(cube(0.008), M(0xf6efd6, 0.8), x, y, z, true, rnd(), rnd(), rnd()));
        add(sph(0.012), M(0x2f8a2a, 0.6), 0.01, 0.02, -0.01, true, 0, 0, 0, 1.2, 0.25, 0.8);
      } else if (id === 'stirfry') {
        base(0xefe9dc, 0.85);
        const cols = [0xd23a2a, 0x3f9a3a, 0xe8c22a, 0xe8742a, 0x7a4a2a];
        scatter(18, R0 * 0.8, 0.012, (x, y, z, k) => add(cube(0.013), M(cols[k % 5], 0.5), x, y, z, true, rnd(), rnd(), rnd()));
      } else if (id === 'curry') {
        base(0xd9902a, 0.35);
        add(sph(0.035), M(0xf3efe4, 0.85), -0.025, 0.006, 0.015, false, 0, 0, 0, 1, 0.45, 1); // rice
        scatter(11, R0 * 0.75, 0.012, (x, y, z) => add(cube(0.016), M(0xe9c9a0, 0.7), x, y, z, true, rnd(), rnd(), rnd()));
        scatter(8, R0 * 0.7, 0.012, (x, y, z) => add(sph(0.005), M(0x5aa83a, 0.5), x, y, z));
        add(sph(0.01), M(0x2f8a2a, 0.6), 0.02, 0.018, -0.02, true, 0, 0, 0, 1.3, 0.2, 0.8);
      } else if (id === 'fruit') {
        j.base = null;
        const cols = [0xffb020, 0xf5e05a, 0x8bc34a, 0xe5383b, 0xff8c1a];
        scatter(20, R0 * 0.8, 0.0, (x, y, z, k) => add(cube(0.017), M(cols[k % 5], 0.35), x, y + rnd() * 0.012, z, true, rnd(), rnd(), rnd()));
        scatter(6, R0 * 0.6, 0.014, (x, y, z) => add(sph(0.006), M(0x3a3f8f, 0.4), x, y, z));
        add(sph(0.009), M(0x3fae4a, 0.6), 0, 0.03, 0, true, 0, 0, 0, 1.4, 0.25, 0.9); // mint
      } else if (id === 'omelette') {
        j.base = null;
        for (let k = 0; k < 4; k++) add(new THREE.CylinderGeometry(0.075, 0.075, 0.018, 8, 1, false, k * Math.PI / 4, Math.PI / 4), M(0xf2cf52, 0.55), 0, 0.009, 0, true);
        scatter(8, 0.05, 0.02, (x, y, z, k) => add(sph(0.006), M(k % 2 ? 0xd23a2a : 0x3f9a3a, 0.5), x, y, Math.abs(z) * -1));
        for (let k = 0; k < 3; k++) add(sph(0.02), M(0x4f9a3a, 0.7), -0.04 + k * 0.03, 0.005, 0.05, true, 0, rnd() * 3, 0, 1.2, 0.2, 0.8); // salad
      } else if (id === 'fish') {
        j.base = null;
        for (let k = 0; k < 4; k++) add(sph(0.03), M(0xb7ad97, 0.4, 0.15), -0.045 + k * 0.03, 0.014, -0.005, true, 0, 0, 0, 1.25, 0.5, 0.8);
        add(new THREE.ConeGeometry(0.022, 0.04, 6), M(0x9d927d, 0.5), -0.085, 0.014, -0.005, true, 0, 0, Math.PI / 2, 1, 1, 0.35); // tail
        for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(0.006, 0.002, 0.04), M(0x3b2a1a, 0.8), -0.03 + k * 0.025, 0.03, -0.005, false); // grill marks
        add(new THREE.CylinderGeometry(0.02, 0.02, 0.006, 14), M(0x9ccc3a, 0.4), 0.05, 0.012, 0.045, true, 0.4, 0, 0); // lime
        scatter(8, 0.03, 0.008, (x, y, z, k) => add(cube(0.012), M([0xd23a2a, 0x3f9a3a, 0xe8c22a][k % 3], 0.5), x + 0.02, y, z + 0.05));
      } else if (id === 'paella') {
        base(0xe8b23a, 0.6);
        const shrimp = new THREE.TorusGeometry(0.014, 0.0065, 6, 10, Math.PI * 1.3);
        scatter(6, R0 * 0.75, 0.012, (x, y, z) => add(shrimp, M(0xf07850, 0.45), x, y, z, true, Math.PI / 2, 0, rnd() * 6));
        scatter(5, R0 * 0.8, 0.01, (x, y, z) => add(sph(0.016), M(0x1e2229, 0.3, 0.2), x, y, z, true, 0, rnd() * 3, 0, 1, 0.35, 0.6)); // mussels
        scatter(14, R0 * 0.85, 0.008, (x, y, z) => add(sph(0.005), M(0x5aa83a, 0.5), x, y, z));
        scatter(8, R0 * 0.8, 0.009, (x, y, z) => add(new THREE.BoxGeometry(0.03, 0.004, 0.006), M(0xd32f2f, 0.45), x, y, z, true, 0, rnd() * 3, 0));
        add(new THREE.SphereGeometry(0.025, 10, 6, 0, Math.PI), M(0xf2e15a, 0.4), 0.06, 0.012, 0.05, true, 0, 0.8, Math.PI / 2, 1, 0.6, 0.6); // lemon wedge
      }
      // the bit of food that rides on the spoon
      j.load = new THREE.Mesh(sph(0.013), M(D.main, 0.5)); j.load.scale.set(1, 0.5, 1.2); j.load.visible = false;
      j.spoon = new THREE.Group(); j.spoon.visible = false; j.spoon.add(j.load); j.load.position.set(0, 0.008, 0.087);
      scene.add(j.spoon);
    } else {
      // toast in three slices (the front one is eaten first), topped with egg or melted cheese
      for (let k = 0; k < 3; k++) {
        const seg = new THREE.Group(); seg.position.z = 0.035 * (2 - k) + 0.0175; food.add(seg); pieces.push(seg);
        const add2 = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz); seg.add(o); };
        add2(new THREE.BoxGeometry(0.1, 0.013, 0.035), M(0xd9a25a, 0.85), 0, 0, 0);
        add2(new THREE.BoxGeometry(0.104, 0.009, 0.0352), M(0x8a5a2a, 0.9), 0, -0.002, 0, 1, 1, 1); // crust edge
        if (D.cheese) {
          add2(new THREE.BoxGeometry(0.104, 0.005, 0.036), M(0xf2b632, 0.3), 0, 0.009, 0);
          add2(sph(0.007), M(0xf2b632, 0.3), (k - 1) * 0.04, 0.002, 0.016, 1, 1.6, 1); // drip
        } else for (let q = 0; q < 4; q++) add2(sph(0.013), M(0xf5d34a, 0.55), -0.035 + q * 0.023, 0.01, (q % 2 - 0.5) * 0.01, 1, 0.55, 1);
      }
      food.position.y = 0.007;
      if (D.cheese) { j.str = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.1, 5), M(0xf2b632, 0.3)); j.str.visible = false; scene.add(j.str); }
    }
    scene.add(g);
    this._attachModels(j);
  }
  /** Bowl / plate and spoon models (when loaded). */
  _attachModels(j) {
    const Mo = this._models || {};
    if (j.D.style === 'spoon' && !j.dishModel) {
      const src = Mo[j.D.dish === 'bowl' ? 'wooden_bowl_02' : 'carved_wooden_plate'];
      if (src) { const o = j.dishModel = src.clone(true); o.scale.setScalar(j.D.dish === 'bowl' ? 1.3 : (j.id === 'paella' ? 1.0 : 0.85)); o.traverse((c) => { if (c.isMesh) c.castShadow = true; }); j.obj.add(o); }
      else if (!j.plain) { // until the model is there: a plain dish
        j.plain = new THREE.Mesh(j.D.dish === 'bowl' ? new THREE.CylinderGeometry(0.085, 0.05, 0.07, 18, 1, true) : new THREE.CylinderGeometry(0.12, 0.1, 0.02, 20), this._mat(0x8a5a35, 0.7));
        j.plain.position.y = j.D.dish === 'bowl' ? 0.035 : 0.01; j.plain.material.side = THREE.DoubleSide; j.obj.add(j.plain);
      }
      if (src && j.plain) { j.plain.removeFromParent(); j.plain = null; }
    }
    if (j.spoon && !j.spoonModel && Mo.wooden_spoon) {
      const o = j.spoonModel = Mo.wooden_spoon.clone(true); o.scale.setScalar(0.72); o.position.z = 0.065; // the fist holds the handle, the bowl of the spoon ahead
      j.spoon.add(o); j.load.position.set(0, 0.008, 0.065 + 0.03 * 0.72);
    }
  }
  _load1(j) { j.loaded = true; if (j.load) j.load.visible = true; this.game.audio.play('scoop'); }
  _remove(j) {
    j.obj?.removeFromParent(); j.spoon?.removeFromParent(); j.str?.removeFromParent();
    const geos = new Set(); for (const o of [j.obj, j.spoon, j.str]) o?.traverse((c) => { if (c.isMesh && !c.userData.shared && c.geometry && !j.dishModel?.getObjectById?.(c.id) && !j.spoonModel?.getObjectById?.(c.id)) geos.add(c.geometry); });
    // geometries of the food shapes are per meal; the bowl, plate and spoon share the cached model's geometry
    for (const g of geos) g.dispose();
  }

  // ------------------------------------------------------------------ particles and numbers
  _burst(at, color, n, speed, dir) {
    if (!this._pm) {
      this._pm = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 80);
      this._pm.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this._pm.count = 0; this._pm.frustumCulled = false; this._pm.name = 'meal-fx';
      this._pm.setColorAt(0, new THREE.Color()); this.game.engine.scene.add(this._pm);
    }
    const c = new THREE.Color(color);
    for (let k = 0; k < n; k++) {
      if (this._parts.length >= 80) this._parts.shift();
      const a = Math.random() * Math.PI * 2;
      this._parts.push({ p: at.clone(), v: new THREE.Vector3(Math.cos(a) * 0.35 * speed, (dir > 0 ? 0.6 + Math.random() * 0.6 : 0.2) * speed, Math.sin(a) * 0.35 * speed), g: dir > 0 ? -0.6 : 7, t: 0, life: dir > 0 ? 0.9 : 0.7, s: dir > 0 ? 0.006 : 0.004, c, spin: Math.random() * 6 });
    }
  }
  _updateParts(dt) {
    const P = this._parts, m = this._pm; if (!m) return;
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    let n = 0;
    for (let k = P.length - 1; k >= 0; k--) { const o = P[k]; o.t += dt; if (o.t >= o.life) P.splice(k, 1); }
    for (const o of P) {
      o.v.y -= o.g * dt; o.p.addScaledVector(o.v, dt); o.v.multiplyScalar(1 - 1.5 * dt);
      const k = o.s * (1 - (o.t / o.life) ** 2);
      q.setFromAxisAngle(UP, o.spin + o.t * 8); s.setScalar(Math.max(0.0001, k));
      m.setMatrixAt(n, M.compose(o.p, q, s)); m.setColorAt(n, o.c); n++;
    }
    m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  _floater(at, text, big) {
    const cam = this.game.engine.camera, v = at.clone().project(cam);
    if (v.z > 1) return;
    const root = document.getElementById('ui-root') || document.body;
    const el = document.createElement('div');
    el.textContent = text + ' ❤';
    el.style.cssText = `position:fixed;left:${(v.x * 0.5 + 0.5) * innerWidth + 18}px;top:${(-v.y * 0.5 + 0.5) * innerHeight - 10}px;transform:translate(-50%,0);pointer-events:none;z-index:30;font:800 ${big ? 26 : 19}px/1 system-ui,sans-serif;color:${big ? '#ffd25a' : '#8cff6b'};text-shadow:0 2px 6px rgba(0,0,0,.7)`;
    root.appendChild(el);
    const a = el.animate([{ transform: 'translate(-50%,6px) scale(.7)', opacity: 0 }, { transform: 'translate(-50%,-8px) scale(1.1)', opacity: 1, offset: 0.18 }, { transform: 'translate(-50%,-56px) scale(1)', opacity: 0 }], { duration: 1200, easing: 'ease-out' });
    a.onfinish = () => el.remove();
  }
  /** Backpack counter under the health bar, ESSEN button on touch screens. */
  _hudChip() {
    const n = this.count, touch = document.body.classList.contains('touch-on');
    const txt = n ? (touch ? `ESSEN ×${n}` : `<kbd>X</kbd> Essen ×${n}`) : '';
    if (txt === this._chipTxt) return;
    this._chipTxt = txt;
    if (!this._chip) {
      const tr = document.querySelector('#hud .tr'); if (!tr) return;
      this._chip = document.createElement('div'); this._chip.className = 'meals'; tr.appendChild(this._chip);
    }
    this._chip.innerHTML = txt; this._chip.style.display = n ? '' : 'none';
    const b = document.querySelector('#touch [data-b="eat"]'); if (b) { b.style.display = n ? '' : 'none'; b.innerHTML = `ESSEN<br>×${n}`; }
  }
}

// ------------------------------------------------------------------ skeleton helpers
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _a1 = new THREE.Vector3(), _a2 = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Vector3();
const _b = new THREE.Vector3(), _t = new THREE.Vector3(), _t2 = new THREE.Vector3(), _t3 = new THREE.Vector3(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _h = new THREE.Vector3();
const _pa = new THREE.Vector3(), _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _d3 = new THREE.Vector3(), _kn = new THREE.Vector3(), _pp = new THREE.Vector3();
function wp(bone, out) { return out.setFromMatrixPosition(bone.matrixWorld); }
function headBone(char) {
  if (char._head !== undefined) return char._head;
  let h = null; char.mesh.traverse((o) => { if (!h && o.isBone && /(^|[:_]|mixamorig)Head$/i.test(o.name)) h = o; });
  return (char._head = h);
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
/** Two-bone IK: the hand reaches `target`, the elbow bends towards `pole`; w blends with the animation. */
function ik(upper, fore, hand, target, pole, w) {
  if (w <= 0.001) return;
  upper.updateWorldMatrix(true, true);
  const S = wp(upper, _iS), E0 = wp(fore, _iE), H0 = wp(hand, _iH);
  const a = S.distanceTo(E0), b = E0.distanceTo(H0);
  const to = _v.copy(target).sub(S); let d = to.length(); if (d < 1e-4) return;
  const dir = to.divideScalar(d); d = Math.min(d, (a + b) * 0.999);
  const x = (a * a - b * b + d * d) / (2 * d), y = Math.sqrt(Math.max(0, a * a - x * x));
  const pp = _pp.copy(pole).addScaledVector(dir, -pole.dot(dir)); if (pp.lengthSq() < 1e-6) pp.set(0, -1, 0); pp.normalize();
  const E = _iE.copy(S).addScaledVector(dir, x).addScaledVector(pp, y);
  pointBone(upper, fore, E.sub(S).normalize(), w);
  const E1 = wp(fore, _iH);
  pointBone(fore, hand, _iS.copy(target).sub(E1).normalize(), w);
}
const _iS = new THREE.Vector3(), _iE = new THREE.Vector3(), _iH = new THREE.Vector3();
/** Finger bones of one hand (Index, Middle, Ring, Pinky, Thumb chains), cached on the character. */
function handRig(char, side) {
  const key = '_hand' + side; if (char[key] !== undefined) return char[key];
  const map = {}; char.mesh.traverse((o) => { if (o.isBone) { const n = o.name.replace(/^mixamorig:?/i, ''); if (!map[n]) map[n] = o; } });
  const chain = (fn) => [1, 2, 3, 4].map((i) => map[`${side}Hand${fn}${i}`]).filter(Boolean);
  const fingers = ['Index', 'Middle', 'Ring', 'Pinky'].map(chain).filter((c) => c.length >= 3);
  const r = { fingers, thumb: chain('Thumb'), mid: map[`${side}HandMiddle1`] };
  return (char[key] = r.mid && fingers.length >= 2 ? r : null);
}
const _gq = new THREE.Quaternion(), _gn = new THREE.Vector3(), _gs = new THREE.Vector3(), _gd = new THREE.Vector3(), _gc = new THREE.Vector3(), _gx = new THREE.Vector3();
const _grip = { c: _gc, d: _gd, n: _gn, s: _gs };
/**
 * Hand pose: the hand points along `dir` (wrist bend), turns its palm towards `palm`, and curls the fingers
 * (curl 0 = flat, 1 = fist). Returns the centre of the grip, the hand direction and the palm normal (world).
 */
function grip(hand, H, dir, palm, curl, w) {
  if (dir) pointBone(hand, H.mid, dir, w * 0.9);
  const hp = wp(hand, _gx);
  _gd.setFromMatrixPosition(H.mid.matrixWorld).sub(hp).normalize();
  const i1 = H.fingers[0][0], p1 = H.fingers[H.fingers.length - 1][0];
  _gs.setFromMatrixPosition(i1.matrixWorld).sub(_v.setFromMatrixPosition(p1.matrixWorld)); // pinky -> index
  _gs.addScaledVector(_gd, -_gs.dot(_gd)).normalize();
  // palm side: the thumb sits in front of the palm
  const tb = H.thumb[1] || H.thumb[0];
  if (tb) _gn.setFromMatrixPosition(tb.matrixWorld).sub(hp); else _gn.crossVectors(_gd, _gs);
  _gn.addScaledVector(_gd, -_gn.dot(_gd)).addScaledVector(_gs, -_gn.dot(_gs));
  if (_gn.lengthSq() < 1e-8) _gn.crossVectors(_gd, _gs); _gn.normalize();
  if (palm) { // roll the wrist so the palm faces `palm`
    const want = _v2.copy(palm).addScaledVector(_gd, -palm.dot(_gd));
    if (want.lengthSq() > 1e-6) {
      want.normalize();
      const ang = Math.atan2(_v.crossVectors(_gn, want).dot(_gd), _gn.dot(want)) * w;
      rotateBoneWorld(hand, _gd, ang);
      _gq.setFromAxisAngle(_gd, ang); _gn.applyQuaternion(_gq); _gs.applyQuaternion(_gq);
    }
  }
  // fingers curl towards the palm, joint by joint
  const bend = [1.2, 1.55, 1.0]; // fist at curl 1
  for (const c of H.fingers) {
    let acc = 0;
    for (let k = 0; k < Math.min(3, c.length - 1); k++) {
      acc += curl * bend[k];
      pointBone(c[k], c[k + 1], _v.copy(_gd).multiplyScalar(Math.cos(acc)).addScaledVector(_gn, Math.sin(acc)), w);
    }
  }
  const T = H.thumb; // thumb comes round in front of the fingers
  for (let k = 0; k < T.length - 1; k++) pointBone(T[k], T[k + 1], _v.copy(_gd).multiplyScalar(0.55 + 0.25 * k).addScaledVector(_gs, 0.45 - 0.2 * curl).addScaledVector(_gn, 0.25 + 0.55 * curl).normalize(), w * 0.85);
  _gc.copy(hp).addScaledVector(_gd, 0.065 + 0.01 * (1 - curl)).addScaledVector(_gn, 0.01 + 0.025 * curl);
  return _grip;
}
const _ob = new THREE.Matrix4(), _ox = new THREE.Vector3(), _oy = new THREE.Vector3();
/** Points an object's +z along d with its top (+y) as close to up as possible (spoon bowl and toast face up). */
function orient(o, d) {
  _oy.copy(UP).addScaledVector(d, -UP.dot(d)); if (_oy.lengthSq() < 1e-6) _oy.set(1, 0, 0); _oy.normalize();
  _ox.crossVectors(_oy, d);
  o.quaternion.setFromRotationMatrix(_ob.makeBasis(_ox, _oy, d));
}
/** Rotates a bone by `angle` around a world axis. */
function rotateBoneWorld(bone, axis, angle) {
  bone.getWorldQuaternion(_q2); _q.setFromAxisAngle(axis, angle); _q2.premultiply(_q);
  bone.parent.getWorldQuaternion(_pq); bone.quaternion.copy(_pq.invert().multiply(_q2)); bone.updateWorldMatrix(false, true);
}
