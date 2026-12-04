import * as THREE from 'three';
import { rng, formatMoney, formatTime, makeCanvas, canvasTexture } from '../core/utils.js';
import { roadPos, N_ROADS, CURB_H, CITY_MIN, SPACING } from '../world/CityLayout.js';

const R = roadPos;
// Street races: checkpoints on road centre lines (x, z)
export const RACES = [
  { id: 'ocean-sprint', name: 'Ocean Drive Sprint', reward: 2500, start: [R(10) - 3.6, R(9) - 20], heading: Math.PI,
    cps: [[R(10), R(6)], [R(10), R(3)], [R(10), R(0) + 2], [R(8), R(0)], [R(8), R(2)], [R(6), R(2)], [R(6), R(5)], [R(9), R(5)], [R(9), R(8)], [R(10), R(8)], [R(10), R(9) - 30]] },
  { id: 'downtown-loop', name: 'Downtown Loop', reward: 3500, start: [R(3) + 30, R(1) + 1.8], heading: Math.PI / 2,
    cps: [[R(5), R(1)], [R(7), R(1)], [R(7), R(3)], [R(5), R(3)], [R(5), R(2)], [R(3), R(2)], [R(3), R(4)], [R(1), R(4)], [R(1), R(1)], [R(3) + 25, R(1)]] },
  { id: 'palms-circuit', name: 'Little Palms Circuit', reward: 3000, start: [R(1) + 30, R(9) + 1.8], heading: Math.PI / 2,
    cps: [[R(4), R(9)], [R(4), R(7)], [R(2), R(7)], [R(2), R(5)], [R(0), R(5)], [R(0), R(8)], [R(1), R(8)], [R(1), R(10)], [R(3), R(10)], [R(3), R(9)], [R(1) + 28, R(9)]] },
];

function markerTexture() {
  const c = makeCanvas(64, 256), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 256, 0, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 256);
  return canvasTexture(c, { srgb: false });
}

/** Missions, street races, courier jobs, collectibles, cash, paint shop and stunt jumps. */
export class Missions {
  constructor(game) {
    this.game = game; this.r = rng(555);
    this.group = new THREE.Group(); this.group.name = 'missions';
    game.engine.scene.add(this.group);
    this.races = RACES;
    this.active = null; this.gpsPath = null;
    this.tex = markerTexture();
    this.markerGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true);
    this.startMarkers = RACES.map((r) => this._marker(r.start[0], r.start[1], 3.2, 0x3de0ff, 3));
    // courier job boards
    this.jobSpots = [[R(5) + 14, R(5) + 14], [R(2) + 14, R(8) - 14], [R(8) - 14, R(1) + 14], [R(9) + 14, R(6) + 14]];
    this.jobMarkers = this.jobSpots.map(([x, z]) => this._marker(x, z, 1.6, 0xffb347, 2.4, CURB_H));
    // paint shop (clears wanted level) in the Port District
    this.paintShop = { x: R(1) + 30, z: R(2) - 14 };
    this._buildPaintShop();
    this.paintMarker = this._marker(this.paintShop.x, this.paintShop.z, 3, 0xc7a2ff, 1.5, CURB_H);
    // collectibles: neon flamingos
    this.collectibles = this._placeCollectibles(25);
    this.cash = [];
    this.ramps = this._buildRamps();
    this.cooldown = 0;
  }

  _marker(x, z, radius, color, height = 3, y = 0) {
    const m = new THREE.Mesh(this.markerGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), map: this.tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.scale.set(radius, height, radius); m.position.set(x, y + height / 2, z); m.renderOrder = 5;
    this.group.add(m); return m;
  }

  _buildPaintShop() {
    const e = this.game.engine;
    const mat = e.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xe9d8ff, roughness: 0.7 }));
    const sign = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.2, 4) });
    const g = new THREE.Group();
    const { x, z } = this.paintShop;
    const wall = (w, h, d, px, py, pz, m = mat) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(px, py, pz); b.castShadow = b.receiveShadow = true; g.add(b); this.game.physics.addStaticBox(px, py, pz, w / 2, h / 2, d / 2); };
    wall(0.4, 5, 12, x - 4, CURB_H + 2.5, z - 2);
    wall(0.4, 5, 12, x + 4, CURB_H + 2.5, z - 2);
    wall(8.4, 0.4, 12, x, CURB_H + 5.2, z - 2);
    wall(8.4, 5, 0.4, x, CURB_H + 2.5, z - 8);
    const s = new THREE.Mesh(new THREE.BoxGeometry(7, 0.9, 0.2), sign); s.position.set(x, CURB_H + 6.0, z + 4); g.add(s);
    this.group.add(g);
  }

  _placeCollectibles(n) {
    const out = [];
    const geo = new THREE.TorusKnotGeometry(0.35, 0.12, 64, 8);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.6, 2.6) });
    const got = new Set(this.game.state.collected || []);
    const r = rng(808);
    for (let i = 0; i < n; i++) {
      // place on random sidewalks, parks and beach
      let x, z;
      if (i % 5 === 0) { x = 600 + r() * 60; z = -500 + r() * 1000; }
      else { const b = this.game.city.layout.blocks[Math.floor(r() * 100)]; x = b.x0 + 2 + r() * (b.x1 - b.x0 - 4); z = r() < 0.5 ? b.z0 + 2.2 : b.z1 - 2.2; }
      const m = new THREE.Mesh(geo, mat); m.position.set(x, 1.3, z);
      if (got.has(i)) continue;
      this.group.add(m); out.push({ id: i, mesh: m });
    }
    return out;
  }

  _buildRamps() {
    const e = this.game.engine, ph = this.game.physics;
    const mat = e.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xd6c7a1, roughness: 0.8 }));
    const stripes = e.prepMaterial(new THREE.MeshStandardMaterial({ color: 0xff3d8b, roughness: 0.5, emissive: 0x330011 }));
    const ramps = [
      { x: 625, z: -120, rot: Math.PI / 2, len: 14, h: 3.2 },
      { x: 625, z: 250, rot: -Math.PI / 2, len: 12, h: 2.6 },
      { x: R(7) + 20, z: R(5) + 30, rot: 0, len: 10, h: 2.2 },
    ];
    for (const rp of ramps) {
      const w = 6;
      const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.lineTo(rp.len, 0); shape.lineTo(rp.len, rp.h); shape.lineTo(0, 0);
      const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false }); g.translate(-rp.len / 2, 0, -w / 2); g.rotateY(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.position.set(rp.x, rp.x > 590 ? 0.0 : CURB_H, rp.z); m.rotation.y = rp.rot; m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      const st = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.1, 0.5), stripes); st.position.set(0, rp.h, rp.len / 2 - 0.25); m.add(st);
      // physics: thin rotated box along the slope
      const angle = Math.atan2(rp.h, rp.len), L = Math.hypot(rp.len, rp.h);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-angle, rp.rot, 0, 'YXZ'));
      const c = new THREE.Vector3(0, rp.h / 2 - 0.15, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rp.rot).add(m.position);
      ph.addStaticBox(c.x, c.y, c.z, w / 2, 0.15, L / 2, { rotation: { x: q.x, y: q.y, z: q.z, w: q.w } });
    }
    return ramps;
  }

  /** GPS polyline along the road grid from the player to (x,z). */
  route(x, z) {
    const p = this.game.player.position;
    const ni = (v) => Math.max(0, Math.min(N_ROADS - 1, Math.round((v - CITY_MIN) / SPACING)));
    const i0 = ni(p.x), j0 = ni(p.z), i1 = ni(x), j1 = ni(z);
    return [[p.x, p.z], [R(i0), R(j0)], [R(i1), R(j0)], [R(i1), R(j1)], [x, z]];
  }

  /** A destination on the map (e.g. recommended by a pedestrian); `via` = points the route passes first. */
  setWaypoint(x, z, name, via = null) { this.waypoint = { x, z, name, via }; this._wpT = 0; if (!this.active) this.gpsPath = this._wpPath(this.waypoint); }
  clearWaypoint() { this.waypoint = null; if (!this.active) this.gpsPath = null; }
  _wpPath(w) {
    const pts = [...(w.via || []), [w.x, w.z]];
    // skip via points the player has already passed (closer to the goal than the via point is)
    const p = this.game.player.position;
    while (pts.length > 1 && Math.hypot(p.x - w.x, p.z - w.z) < Math.hypot(pts[0][0] - w.x, pts[0][1] - w.z)) pts.shift();
    return [...this.route(pts[0][0], pts[0][1]), ...pts.slice(1)];
  }

  blips() {
    const out = [];
    if (!this.active) {
      RACES.forEach((r) => out.push({ x: r.start[0], z: r.start[1], color: '#3de0ff', size: 7, name: r.name }));
      this.jobSpots.forEach(([x, z]) => out.push({ x, z, color: '#ffb347', size: 7, name: 'Kurierjob' }));
    }
    out.push({ x: this.paintShop.x, z: this.paintShop.z, color: '#c7a2ff', shape: 'square', size: 6, name: 'Pastel Paint & Go' });
    if (this.active?.target) out.push({ x: this.active.target[0], z: this.active.target[1], color: '#ffe14d', size: 9, edge: true, name: 'Ziel' });
    else if (this.waypoint) out.push({ x: this.waypoint.x, z: this.waypoint.z, color: '#ffe14d', size: 9, edge: true, name: this.waypoint.name });
    for (const c of this.collectibles) out.push({ x: c.mesh.position.x, z: c.mesh.position.z, color: '#ff3d8b', size: 4 });
    for (const c of this.cash) out.push({ x: c.mesh.position.x, z: c.mesh.position.z, color: '#7cff9b', size: 4 });
    return out;
  }

  update(dt) {
    const g = this.game, p = g.player, pos = p.position, t = g.engine.time;
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const m of [...this.startMarkers, ...this.jobMarkers, this.paintMarker]) m.material.opacity = 0.7 + 0.3 * Math.sin(t * 3);
    for (const m of this.startMarkers) m.visible = !this.active;
    for (const m of this.jobMarkers) m.visible = !this.active;
    // collectibles
    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const c = this.collectibles[i];
      c.mesh.visible = c.mesh.position.distanceToSquared(pos) < 180 * 180;
      if (c.mesh.visible) { c.mesh.rotation.y += dt * 2; c.mesh.position.y = 1.3 + Math.sin(t * 2 + i) * 0.2; }
      if (c.mesh.position.distanceTo(pos) < 2.2 + (p.vehicle ? 1.5 : 0)) {
        c.mesh.removeFromParent(); this.collectibles.splice(i, 1);
        g.state.collected = [...(g.state.collected || []), c.id];
        g.addMoney(500); g.audio.play('checkpoint');
        g.hud.notify(`<b>Neon-Flamingo gefunden!</b> ${g.state.collected.length}/25 · +$500`);
        g.save(false);
      }
    }
    // cash pickups
    if (this.cash.length < 12 && this.r() < dt) this._spawnCash();
    for (let i = this.cash.length - 1; i >= 0; i--) {
      const c = this.cash[i]; c.mesh.rotation.y += dt * 3;
      const d = c.mesh.position.distanceTo(pos);
      if (d < 1.8 + (p.vehicle ? 1.2 : 0)) { g.addMoney(c.value); g.audio.play('cash'); c.mesh.removeFromParent(); this.cash.splice(i, 1); g.hud.notify(`+${formatMoney(c.value)}`, 1800); }
      else if (d > 250) { c.mesh.removeFromParent(); this.cash.splice(i, 1); }
    }
    // paint shop
    const ps = this.paintShop;
    if (p.vehicle && Math.hypot(pos.x - ps.x, pos.z - (ps.z - 2)) < 4 && p.vehicle.speed < 3 && this.cooldown <= 0) {
      if (g.police.wanted > 0 && !g.police.seesPlayer()) {
        if (g.state.money >= 250) { g.addMoney(-250); g.police.clear(); g.repaint(p.vehicle); g.hud.big('Neu lackiert', 'passed', 'Fahndung aufgehoben · −$250', 2500); g.audio.play('mission'); }
        else g.hud.notify('Du brauchst $250 für eine Neulackierung.');
      } else if (g.police.wanted === 0) { g.repaint(p.vehicle); g.hud.notify('Frische Farbe! Diesmal gratis.'); }
      else g.hud.notify('Die Polizei sieht dich – häng sie erst ab!');
      this.cooldown = 6;
    }
    // stunt jumps: airborne time
    if (p.vehicle) {
      if (p.vehicle.phys.airborne) this.air = (this.air || 0) + dt;
      else { if (this.air > 1.3) { const bonus = Math.round(this.air * 150); g.addMoney(bonus); g.hud.big('Stunt!', 'passed', `${this.air.toFixed(1)} s Flugzeit · +$${bonus}`, 2200); g.audio.play('mission'); g.state.stats.stunts = (g.state.stats.stunts || 0) + 1; } this.air = 0; }
    }
    // waypoint someone recommended (GPS line until the player gets there)
    const w = this.waypoint;
    if (w && !this.active) {
      if (Math.hypot(pos.x - w.x, pos.z - w.z) < 30) { g.hud.notify(`Ziel erreicht: <b>${w.name}</b>`); g.audio.play('checkpoint'); this.clearWaypoint(); }
      else if ((this._wpT = (this._wpT || 0) - dt) <= 0) { this._wpT = 0.5; this.gpsPath = this._wpPath(w); }
    }
    // active mission
    if (this.active) { g.missionHint = null; this._updateActive(dt); }
    else this._checkStarts();
  }

  _spawnCash() {
    const b = this.game.city.layout.blocks[Math.floor(this.r() * 100)];
    const p = this.game.player.position;
    const x = b.x0 + 2 + this.r() * (b.x1 - b.x0 - 4), z = this.r() < 0.5 ? b.z0 + 2 : b.z1 - 2;
    if (Math.hypot(x - p.x, z - p.z) > 200 || Math.hypot(x - p.x, z - p.z) < 30) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 3, 0.8) }));
    m.position.set(x, CURB_H + 0.5, z); this.group.add(m);
    this.cash.push({ mesh: m, value: 50 + Math.floor(this.r() * 8) * 25 });
  }

  _checkStarts() {
    const g = this.game, p = g.player, pos = p.position;
    let hint = null;
    for (const r of RACES) {
      if (Math.hypot(pos.x - r.start[0], pos.z - r.start[1]) < 4) {
        if (!p.vehicle) hint = `<b>${r.name}</b> – steig in ein Auto, um zu starten`;
        else { hint = `<b>${r.name}</b> · Drücke <kbd>E</kbd> zum Starten · Belohnung ${formatMoney(r.reward)}`; if (g.input.action('mission')) this.startRace(r); }
      }
    }
    for (const [x, z] of this.jobSpots) {
      if (Math.hypot(pos.x - x, pos.z - z) < 2.5) { hint = '<b>Kurierjob</b> · Drücke <kbd>E</kbd> für einen Auftrag'; if (g.input.action('mission')) this.startCourier(x, z); }
    }
    g.missionHint = hint;
  }

  startRace(r) {
    const g = this.game, v = g.player.vehicle;
    v.phys.reset(r.start[0], 1.2, r.start[1], r.heading);
    g.cameraRig.yaw = r.heading;
    this.active = { type: 'race', race: r, idx: 0, countdown: 3.5, time: 0, cpMesh: null };
    g.police.clear();
    g.audio.play('mission');
    this._showCheckpoint();
  }

  startCourier(x, z) {
    const g = this.game;
    // pick a destination 300-800 m away
    let tx, tz;
    for (let k = 0; k < 50; k++) {
      const b = g.city.layout.blocks[Math.floor(this.r() * 100)];
      tx = b.x0 + 1.5; tz = b.cz;
      if (Math.hypot(tx - x, tz - z) > 300) break;
    }
    const dist = Math.hypot(tx - x, tz - z);
    const limit = 25 + dist / 8;
    this.active = { type: 'courier', target: [tx, tz], time: limit, reward: Math.round(dist * 2.2 / 50) * 50 + 300 };
    this.active.marker = this._marker(tx, tz, 2.5, 0xffe14d, 4, CURB_H);
    g.hud.notify(`<b>Kurierjob angenommen</b><br>Liefere das Paket in ${Math.round(limit)} s.`);
    g.audio.play('mission');
  }

  _showCheckpoint() {
    const a = this.active, r = a.race;
    a.cpMesh?.removeFromParent(); a.nextMesh?.removeFromParent();
    const [x, z] = r.cps[a.idx];
    const last = a.idx === r.cps.length - 1;
    a.cpMesh = this._marker(x, z, 6, last ? 0xffe14d : 0x3de0ff, 6);
    if (!last) { const [nx, nz] = r.cps[a.idx + 1]; a.nextMesh = this._marker(nx, nz, 6, 0x3de0ff, 2); a.nextMesh.material.opacity = 0.25; }
    a.target = [x, z];
  }

  _updateActive(dt) {
    const g = this.game, a = this.active, p = g.player;
    if (a.type === 'race') {
      if (a.countdown > 0) {
        a.countdown -= dt;
        p.vehicle?.setInput(0, 0, 0, 1);
        g.hud.big(a.countdown > 0.5 ? String(Math.ceil(a.countdown - 0.5)) : 'LOS!', 'passed', a.race.name, 700);
        g.freezeControls = a.countdown > 0.5;
        return;
      }
      g.freezeControls = false;
      a.time += dt;
      g.hud.timer(formatTime(a.time * 1000), `Checkpoint ${a.idx + 1}/${a.race.cps.length}`);
      g.hud.objective(`Rennen: <em>${a.race.name}</em>`);
      this.gpsPath = this.route(...a.target);
      if (!p.vehicle) { this.fail('Du hast dein Fahrzeug verlassen.'); return; }
      const [x, z] = a.target;
      if (Math.hypot(p.position.x - x, p.position.z - z) < 9) {
        g.audio.play('checkpoint');
        a.idx++;
        if (a.idx >= a.race.cps.length) return this._finishRace();
        this._showCheckpoint();
      }
    } else if (a.type === 'courier') {
      a.time -= dt;
      g.hud.timer(formatTime(Math.max(0, a.time) * 1000), 'Lieferung');
      g.hud.objective('Liefere das Paket zum <em>gelben Marker</em>.');
      this.gpsPath = this.route(...a.target);
      if (a.time <= 0) return this.fail('Zu spät – der Kunde hat storniert.');
      if (Math.hypot(p.position.x - a.target[0], p.position.z - a.target[1]) < 3.5) {
        g.addMoney(a.reward); g.state.stats.deliveries = (g.state.stats.deliveries || 0) + 1;
        g.hud.big('Lieferung erfolgreich', 'passed', `+${formatMoney(a.reward)}`);
        g.audio.play('mission');
        this._end(); g.save(false);
      }
    }
  }

  async _finishRace() {
    const g = this.game, a = this.active;
    const ms = a.time * 1000;
    const prev = +(localStorage.getItem('neoncoast.best.' + a.race.id) || 0);
    g.addMoney(a.race.reward);
    g.state.stats.races = (g.state.stats.races || 0) + 1;
    g.hud.big('Rennen beendet', 'passed', `${formatTime(ms)}${!prev || ms < prev ? ' · NEUE BESTZEIT' : ''} · +${formatMoney(a.race.reward)}`, 5000);
    g.audio.play('mission');
    const race = a.race;
    this._end();
    const res = await g.api.submitTime(race.id, ms);
    if (res && res.rank) g.hud.notify(`Online-Rang <b>#${res.rank}</b> in „${race.name}“`);
    g.save(false);
  }

  fail(reason) {
    this.game.hud.big('Mission gescheitert', 'wasted', reason, 3500);
    this._end();
  }

  _end() {
    const a = this.active; if (!a) return;
    a.cpMesh?.removeFromParent(); a.nextMesh?.removeFromParent(); a.marker?.removeFromParent();
    this.active = null; this.gpsPath = null;
    this.game.hud.timer(null); this.game.hud.objective('');
    this.game.freezeControls = false;
  }
}
