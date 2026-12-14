import * as THREE from 'three';
import { BASE, BASE_CENTER, GATE, HELIPADS, JET_SPOTS, TANK_SPOTS, RECRUIT, inBase, buildMilitaryBase } from '../world/MilitaryBase.js';
import { Helicopter, heliControls, buildJetMesh, loadMilitaryTextures } from '../entities/MilitaryVehicles.js';
import { Airplane } from '../entities/Airplane.js';
import { onRunway } from '../world/Airport.js';
import { GROUP, groups } from '../physics/Physics.js';
import { rayCapsule } from './Combat.js';
import { Garrison } from './Garrison.js';
import { MilitaryJobs } from './MilitaryJobs.js';
import { clamp, angleDiff } from '../core/utils.js';

const LOAD_DIST = 1500; // the base is built when the player comes this close (streams in during the drive)
const RESPAWN_S = 120;  // a lost tank / aircraft is replaced after this long (when nobody is looking)

/** Fighter jet flight data for the shared Airplane flight model. */
export const JET = {
  kind: 'jet', name: 'Kampfjet Falke', mesh: buildJetMesh, gear: 1.9, thrust: 34, groundThrust: 26, maxSpeed: 320, groundMax: 95, takeoff: 62, liftV: [38, 18],
  pitchRate: 1.25, rollRate: 2.6, turn: 0.75, landMax: 95, camDist: 22, camH: 5, exitSide: 7, taxiSteer: 4, startSpeed: 0, parked: true,
  /** Base airfield (whole compound is paved / flat) and the city airport runway. */
  ground: (x, z, pad = 5) => (inBase(x, z, -2) ? BASE.y : onRunway(x, z, pad) ? 0 : null),
};

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion();

/**
 * Soldier rifle (Poly Haven "bolt_action_rifle_7_62", CC0). The scan's barrel runs along +X with the butt at the
 * origin; it is turned so the barrel points along +Z with the grip at the origin (held like the pistol).
 */
function rifleModel(gltf, engine) {
  const root = new THREE.Group(), inner = gltf.scene.clone();
  inner.rotation.y = -Math.PI / 2; inner.position.set(0, -0.045, 0.27);
  inner.traverse((o) => { if (o.isMesh) { o.castShadow = true; engine.prepMaterial(o.material); } });
  root.add(inner);
  const muzzle = new THREE.Object3D(); muzzle.name = 'muzzle'; muzzle.position.set(0, 0.005, 0.87); root.add(muzzle);
  return root;
}

/**
 * Fort Solana gameplay: streams the base in, owns its vehicles (tanks, helicopters, jets) and their weapons,
 * the soldiers, the restricted zone with its alert levels, and the jobs (shifts, pay, military pass).
 */
export class Military {
  constructor(game) {
    this.game = game; this.base = null; this._loading = null; this.t = 0;
    this.tanks = []; this.parked = []; this.respawn = [];
    this.reload = 0; this.gunT = 0; this.heat = 0; this._sndT = 0;
    this.camYaw = 0; this.camPitch = 0.22; this._idle = 0;
    const r = document.createElement('div'); r.id = 'milret';
    r.innerHTML = '<i></i><b></b><s></s>';
    document.getElementById('ui-root')?.appendChild(r); this.ret = r; this._retOn = false;
    // armour bar of the tank the player is shooting at
    const tb = document.createElement('div'); tb.id = 'tankbar'; tb.innerHTML = '<b>PANZER</b><span><i></i></span>';
    document.getElementById('ui-root')?.appendChild(tb); this.tankBar = tb; this._barT = 0;
    this.garrison = new Garrison(this); this.jobs = new MilitaryJobs(this); this.barrier = 0;
  }

  // ------------------------------------------------------------------ hooks used by weapons, game and HUD
  authorized() { return this.jobs.authorized(); }
  /** Soldiers and police officers on foot (an officer comes back as kind 'soldier' with soldier.cop = true). */
  traceSoldiers(start, dir, maxT) { const a = this.garrison.trace(start, dir, maxT), b = this.game.cops?.trace(start, dir, a ? a.t : maxT); return b || a; }
  hurtSoldier(s, dmg, dir, byPlayer) { if (s.cop) this.game.cops.hurt(s, dmg, dir, byPlayer); else this.garrison.hurt(s, dmg, dir, byPlayer); }
  onBlast(pos, R, own) { this.garrison.blast(pos, R, own); this.game.cops?.blast(pos, R, own); }
  /** A bullet / blast of the player hit tank `v`: shows its remaining armour for a moment. */
  tankHit(v) {
    if (v.wrecked) return;
    v._hitByPlayer = this.t;
    const k = Math.max(0, v.phys.health) / 1000;
    this.tankBar.querySelector('i').style.width = (k * 100).toFixed(1) + '%';
    this.tankBar.classList.toggle('low', k < 0.3);
    this.tankBar.style.display = 'flex'; this._barT = 2.2;
  }
  /**
   * A tank without armour left blows up: big explosion (the ammunition cooks off a moment later), the crew bails
   * out, the hull burns out black with the turret knocked askew, and it smokes for a while. The wreck stays until
   * nobody is near, then a new tank replaces it.
   */
  _wreckTank(v) {
    const g = this.game, ph = v.phys;
    v.wrecked = true; v.wreckT = 0; ph.health = 0; ph.engineOn = false; v.lightsOn = false; v.siren = false;
    if (this.garrison.aiTanks.has(v)) this.garrison._releaseTank(v);
    v.setInput(0, 1, 0, 1);
    const at = v.position.clone(); at.y += 1.7;
    g.grenades.explode(at, false, { r: 1.5, police: false, chain: true }); // the crew is still inside: the armour shields them
    if (v === g.player.vehicle) { g.exitVehicle(true); if (!g.player.dead) g.player.damage(35, 'explosion'); } // bails out, hurt
    // burnt: every material of this tank becomes charred steel (own copies; the other tanks keep their paint)
    const burnt = new Map();
    const char = (m) => {
      if (!burnt.has(m)) {
        const c = m.clone(); c.userData = {};
        c.color?.multiplyScalar(0.13); if (c.emissive) c.emissive.setRGB(0, 0, 0); if ('roughness' in c) { c.roughness = 1; c.metalness = 0.25; }
        g.engine.prepMaterial(c); burnt.set(m, c);
      }
      return burnt.get(m);
    };
    v.root.traverse((o) => { if (o.isMesh && o.material) o.material = Array.isArray(o.material) ? o.material.map(char) : char(o.material); });
    v._burnt = [...burnt.values()];
    const tk = v.tank;
    if (tk) { tk.turret.position.y += 0.32; tk.turret.rotation.x = -0.1; tk.turret.rotation.z = (Math.random() < 0.5 ? -1 : 1) * (0.12 + Math.random() * 0.12); tk.gun.rotation.x = 0.3; }
    // the ammunition cooks off a moment later (spectacle only: nobody is hurt twice)
    setTimeout(() => { if (v.wrecked && v.root.parent) g.grenades.explode(v.position.clone().setY(v.position.y + 2.2), false, { r: 0.8, police: false, chain: true, harmless: true }); }, 650);
    if (v._hitByPlayer !== undefined && this.t - v._hitByPlayer < 8) g.hud.notify('<b>Panzer zerstört!</b>', 3500);
    this.tankBar.style.display = 'none'; this._barT = 0;
  }
  /** Burning wreck: flames and a black smoke column for a while (only near the camera). */
  _burn(v, dt) {
    v.wreckT += dt;
    const g = this.game, cam = g.engine.camera.position;
    if (v.wreckT > 75 || v.position.distanceToSquared(cam) > 260 * 260) return;
    const k = v.wreckT < 40 ? 1 : 1 - (v.wreckT - 40) / 35;
    const top = v.tank ? v.tank.turret.getWorldPosition(_p) : _p.copy(v.position).setY(v.position.y + 1.6);
    if (Math.random() < dt * 26 * k) g.smoke?.emit(top.x + (Math.random() - 0.5) * 1.6, top.y + 0.8, top.z + (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.8, 2.4 + Math.random() * 1.5, (Math.random() - 0.5) * 0.8, 4 + Math.random() * 2, 1.6 + Math.random(), 0.12);
    if (Math.random() < dt * 14 * k) { _v.set(top.x + (Math.random() - 0.5) * 1.4, top.y + 0.5, top.z + (Math.random() - 0.5) * 1.4); _d.set((Math.random() - 0.5) * 0.6, 1.5 + Math.random() * 1.5, (Math.random() - 0.5) * 0.6); g.grenades?._emit('fire', _v, 0.5 + Math.random() * 0.4, 0.5, 1.3 + Math.random() * 0.8, _d, 0.9); }
  }
  /**
   * Tanks are heavy: blasts may rock them but never throw them through the air. While no track touches the ground
   * the upward speed and the tumbling are capped (a tank can still drive down a slope or fall off an edge normally).
   */
  _heavy(v) {
    const c = v.phys.ctrl; if (!c) return;
    for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) return;
    const b = v.phys.body, lv = b.linvel(), av = b.angvel();
    if (lv.y > 1.5) b.setLinvel({ x: lv.x, y: 1.5, z: lv.z }, true);
    if (Math.abs(av.x) > 0.8 || Math.abs(av.z) > 0.8) b.setAngvel({ x: clamp(av.x, -0.8, 0.8), y: av.y, z: clamp(av.z, -0.8, 0.8) }, true);
  }
  onPlayerDown() { this.garrison.onPlayerDown(); }
  /** Unauthorised use of a military vehicle / firing its weapons on the compound. */
  onVehicleUse(kind) { if (!this.authorized()) this.garrison.raise(2, 'Diebstahl eines Militärfahrzeugs'); }
  onVehicleFire(kind) { const p = this._pos(); if (inBase(p.x, p.z, 120) && !this.authorized()) this.garrison.raise(3, 'Schüsse auf dem Stützpunkt'); }
  _pos() { const g = this.game; return g.plane ? g.plane.position : g.player.vehicle ? g.player.vehicle.position : g.player.position; }
  tryInteract() { return this.jobs.tryInteract(); }
  blips() {
    const out = this.base ? this.jobs.blips() : [{ x: RECRUIT.door.x, z: RECRUIT.door.z, color: '#8cff6a', shape: 'square', size: 6, name: 'Rekrutierungsbüro' }];
    for (const h of this.garrison.gunships) out.push({ x: h.position.x, z: h.position.z, color: '#ff4a3d', size: 7, edge: true, name: 'Kampfhubschrauber' });
    for (const v of this.garrison.aiTanks) out.push({ x: v.position.x, z: v.position.z, color: '#ff4a3d', shape: 'square', size: 7, edge: true, name: 'Panzer' });
    return out;
  }

  get ready() { return !!this.base; }

  /** Builds the base (once) and parks its vehicles. Resolves when it is in the scene. */
  ensureBase() {
    if (this.base) return Promise.resolve(this.base);
    if (!this._loading) {
      const g = this.game;
      this._loading = Promise.all([buildMilitaryBase(g.engine, g.physics, g.assets), loadMilitaryTextures(g.assets), g.assets.model('props/rifle.glb')]).then(async ([b, , rifle]) => {
        this.rifle = rifleModel(rifle, g.engine);
        this.base = b;
        this._spawnFleet();
        try { await g.engine.renderer.compileAsync(g.engine.scene, g.engine.camera); } catch { /* compiles on first draw */ }
        return b;
      }).catch((e) => { console.error('base', e); this._loading = null; });
    }
    return this._loading;
  }

  /** Called with the player's start position: builds the base right away when starting close to it. */
  async prepareAt(pos) { if (Math.hypot(pos.x - BASE_CENTER.x, pos.z - BASE_CENTER.z) < LOAD_DIST) await this.ensureBase(); }

  // ------------------------------------------------------------------ fleet
  _spawnFleet() {
    TANK_SPOTS.forEach((s, i) => this._spawn('tank', i));
    HELIPADS.forEach((s, i) => this._spawn('heli', i));
    JET_SPOTS.forEach((s, i) => this._spawn('jet', i));
  }
  _spawn(kind, i) {
    const g = this.game;
    if (kind === 'tank') {
      const s = TANK_SPOTS[i], v = g.vehicles.create('tank', { x: s.x, y: BASE.y + 0.75, z: s.z }, s.h, { color: 0x56603f });
      v.milSpot = i; g.registerVehicle(v); this.tanks.push(v); return v;
    }
    const s = kind === 'heli' ? HELIPADS[i] : JET_SPOTS[i];
    const c = kind === 'heli' ? new Helicopter(g, { x: s.x, y: BASE.y, z: s.z }, Math.PI) : new Airplane(g, { x: s.x, y: BASE.y, z: s.z }, s.h, JET);
    c.home = this; c.spot = i; this.parked.push(c); return c;
  }
  /** Player got out on the ground: the aircraft stays where it is and can be boarded again. */
  parkAircraft(c) { if (!this.parked.includes(c)) this.parked.push(c); }
  /** Crashed / abandoned in the air: gone, a new one appears on its spot later. */
  lostAircraft(c) {
    const i = this.parked.indexOf(c); if (i >= 0) this.parked.splice(i, 1);
    c.dispose(); this.respawn.push({ kind: c.kind, i: c.spot, t: RESPAWN_S });
  }
  _nearestParked(range = 1) {
    const p = this.game.player.position; let best = null, bd = 1e9;
    for (const c of this.parked) {
      const r = (c.kind === 'heli' ? 7 : 9) * range, d = Math.hypot(c.position.x - p.x, c.position.z - p.z);
      if (d < r && d < bd && Math.abs(c.position.y - p.y) < 6) { bd = d; best = c; }
    }
    return best;
  }
  /** F next to a parked helicopter / jet: climb in. */
  tryBoard() {
    const g = this.game, p = g.player;
    if (g.plane || p.vehicle || p.ragdoll || p.dead) return false;
    const c = this._nearestParked(); if (!c) return false;
    this.parked.splice(this.parked.indexOf(c), 1);
    g.plane = c; g.freezeControls = true; g.audio.play('door');
    this.camYaw = 0; this.camPitch = 0.22;
    g.hud.notify(c.kind === 'heli'
      ? `<b>Kampfhubschrauber Kestrel</b> · Rotor läuft an.<br>${document.body.classList.contains('touch-on') ? 'Joystick vor/zurück/links/rechts · SPRUNG hoch · SPRINT runter' : 'W vor · S zurück · A links · D rechts · Leertaste hoch · Shift runter · Q/E seitlich'} · Maus zielen · Klick/SCHUSS Bordkanone`
      : '<b>Kampfjet Falke</b> · Rollen: Shift/GAS Schub, A/D lenken – auf der Startbahn ab 220 km/h mit W abheben.<br>Flug: W/Joystick hoch steigen, S/runter sinken, A/D rollen · Klick/SCHUSS Bordkanone', 9000);
    this.onVehicleUse(c.kind);
    return true;
  }
  hint() {
    const p = this.game.player;
    if (p.vehicle || this.game.plane) return null;
    const j = this.jobs.hint(); if (j) return j;
    const c = this._nearestParked(); return c ? `<kbd>F</kbd> Einsteigen · <b>${c.name}</b>` : null;
  }
  heliInput(input) { return heliControls(input); }

  // ------------------------------------------------------------------ cameras for the armed aircraft
  aircraftCamera(dt, pl, input) {
    const cam = this.game.engine.camera;
    const { dx, dy } = input.lookDelta();
    const sens = 0.0022 * this.game.settings.get('mouseSensitivity');
    if (Math.abs(dx) + Math.abs(dy) > 0.5) this._idle = 0; else this._idle += dt;
    if (pl.kind === 'heli') {
      this.camYaw = clamp(this.camYaw - dx * sens, -1.7, 1.7); this.camPitch = clamp(this.camPitch + dy * sens * (this.game.settings.get('invertY') ? -1 : 1), -0.25, 1.1);
      if (this._idle > 1.5) { this.camYaw *= Math.exp(-2 * dt); }
      const yaw = pl.yaw + this.camYaw, cp = Math.cos(this.camPitch);
      _d.set(Math.sin(yaw) * cp, -Math.sin(this.camPitch), Math.cos(yaw) * cp);
      const tgt = _p.copy(pl.position).setY(pl.position.y + 2.4);
      const want = tgt.clone().addScaledVector(_d, -pl.camDist).add(_v.set(0, 2.6, 0));
      if (want.y < pl.groundY + 1) want.y = pl.groundY + 1;
      this._cam = this._cam ? this._cam.lerp(want, Math.min(1, dt * 8)) : want;
      cam.position.copy(this._cam); cam.lookAt(_v.copy(this._cam).add(_d));
    } else {
      const f = pl.forward, up = _v.set(0, 1, 0).applyQuaternion(pl.quaternion);
      const want = pl.position.clone().addScaledVector(f, -pl.camDist).addScaledVector(up, pl.camH);
      if (pl.onGround) want.y = Math.max(want.y, pl.position.y + 2);
      this._cam = this._cam ? this._cam.lerp(want, Math.min(1, dt * 6)) : want;
      cam.position.copy(this._cam); cam.up.copy(up).lerp(_d.set(0, 1, 0), 0.5).normalize(); cam.lookAt(pl.position.clone().addScaledVector(f, 30)); cam.up.set(0, 1, 0);
    }
    cam.fov += (this.game.cameraRig.baseFov + (pl.kind === 'jet' ? clamp((pl.speed - 60) * 0.08, 0, 14) : 0) - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ weapons
  /** Ray from the camera through the screen centre, starting beyond `skipTo` (the own vehicle). */
  _aimPoint(skipTo, exclude) {
    const cam = this.game.engine.camera, dir = cam.getWorldDirection(new THREE.Vector3());
    const start = cam.position.clone().addScaledVector(dir, cam.position.distanceTo(skipTo) + 2);
    const h = this.game.physics.raycast(start, dir, 700, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE), exclude);
    return h ? new THREE.Vector3(h.point.x, h.point.y, h.point.z) : start.addScaledVector(dir, 700);
  }
  /** Hitscan along a ray: world, vehicles, pedestrians, soldiers, other players. Returns the hit. */
  _trace(start, dir, range, exclude, { npc = false } = {}) {
    const g = this.game;
    let best = { t: range, kind: 'none' };
    const wh = g.physics.raycast(start, dir, range, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE), exclude);
    if (wh) best = { t: wh.toi, kind: 'world', collider: wh.collider };
    for (const ped of g.peds.active) {
      if (ped.ragdoll || !ped.char.root.visible) continue;
      const t = rayCapsule(start, dir, ped.x, ped.y + 0.15, ped.y + 1.65, ped.z, 0.35); if (t < best.t) best = { t, kind: 'ped', ped };
    }
    const sh = this.traceSoldiers(start, dir, best.t); if (sh) best = sh;
    if (!npc && g.mp) for (const r of g.mp.remotes.values()) {
      if (!r.avatar || !r.avatar.root.visible || r.car) continue;
      const t = rayCapsule(start, dir, r.pos.x, r.pos.y + 0.15, r.pos.y + 1.65, r.pos.z, 0.4); if (t < best.t) best = { t, kind: 'player', remote: r };
    }
    if (npc) { // AI fire can hit the local player
      const p = g.player, tgt = p.vehicle ? null : p.position;
      if (tgt && !p.dead) { const t = rayCapsule(start, dir, tgt.x, tgt.y + 0.15, tgt.y + 1.65, tgt.z, 0.45); if (t < best.t) best = { t, kind: 'me' }; }
    }
    best.point = start.clone().addScaledVector(dir, best.t);
    return best;
  }
  /** Cannon round (helicopter chin gun, jet gun, AI gunships): dmg per hit. */
  fireGun(from, dir, { exclude, npc = false, dmg = 30, cause = 'military' } = {}) {
    const g = this.game, fx = g.combat.fx;
    const spread = npc ? 0.035 : 0.008;
    _d.copy(dir).add(_v.set((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread)).normalize();
    const hit = this._trace(from, _d, 600, exclude, { npc });
    fx.shot(from, hit.point);
    if (this._sndT <= 0 && g.engine.camera.position.distanceTo(from) < 300) { g.audio.play('shot'); this._sndT = 0.07; }
    if (hit.kind === 'world' || hit.kind === 'none') {
      if (hit.kind === 'world') {
        fx.impact(hit.point.clone().addScaledVector(_d, -0.1));
        if (Math.random() < 0.5) g.smoke?.emit(hit.point.x, hit.point.y + 0.2, hit.point.z, (Math.random() - 0.5), 1.4, (Math.random() - 0.5), 1.6, 0.7, 0.75);
        const v = g.allVehicles().find((veh) => veh.phys.body.handle === hit.collider.parent()?.handle);
        if (v) { v.phys.health = Math.max(0, v.phys.health - dmg * (v.type === 'tank' ? 0.25 : 2.2)); try { v.phys.body.applyImpulseAtPoint({ x: _d.x * 300, y: _d.y * 300, z: _d.z * 300 }, hit.point, true); } catch { /* ignore */ } if (v === g.player.vehicle && npc) g.player.damage(dmg * (v.type === 'tank' ? 0.05 : 0.35), cause); }
      }
    } else if (hit.kind === 'ped') {
      fx.impact(hit.point, true);
      g.peds.knockDown(hit.ped, { body: { linvel: () => ({ x: _d.x * 9, y: 0, z: _d.z * 9 }) }, speed: 14, position: new THREE.Vector3(), forward: () => _d });
      if (!npc) { g.police.report(2, 'Schüsse auf Passanten'); g.hud.hitMarker?.(); }
    } else if (hit.kind === 'soldier') {
      fx.impact(hit.point, true);
      this.hurtSoldier(hit.soldier, dmg * 2, _d, !npc);
      if (!npc) g.hud.hitMarker?.();
    } else if (hit.kind === 'gunship') {
      fx.impact(hit.point); this.garrison.hurtGunship(hit.heli, dmg * 0.5, !npc); if (!npc) g.hud.hitMarker?.();
    } else if (hit.kind === 'player') {
      fx.impact(hit.point, true);
      g.mp.sendHit(hit.remote.id, 'cannon'); g.hud.hitMarker?.();
    } else if (hit.kind === 'me') {
      fx.impact(hit.point, true);
      g.player.damage(dmg, cause);
    }
    return hit;
  }
  /** Tank round: explodes where it hits. */
  fireShell(from, dir, { exclude, npc = false, shooter = null } = {}) {
    const g = this.game, fx = g.combat.fx;
    if (npc) { _d.copy(dir).add(_v.set((Math.random() - 0.5) * 0.03, (Math.random() - 0.5) * 0.015, (Math.random() - 0.5) * 0.03)).normalize(); dir = _d.clone(); }
    const hit = this._trace(from, dir, 800, exclude, { npc });
    fx.shot(from, hit.point);
    for (let i = 0; i < 10; i++) g.smoke?.emit(from.x + dir.x * i * 0.4, from.y + dir.y * i * 0.4, from.z + dir.z * i * 0.4, dir.x * 6 + (Math.random() - 0.5) * 2, 1 + Math.random(), dir.z * 6 + (Math.random() - 0.5) * 2, 2.5 + Math.random() * 2, 1.4, 0.8);
    const dist = g.engine.camera.position.distanceTo(from);
    g.audio.play('explosion', { vol: Math.max(0.05, 0.7 - dist / 600), far: dist });
    if (!npc) g.cameraRig.addShake(0.5);
    if (shooter) try { shooter.phys.body.applyImpulse({ x: -dir.x * 14000, y: 0, z: -dir.z * 14000 }, true); } catch { /* ignore */ }
    const at = hit.point.clone().addScaledVector(dir, -0.4);
    if (hit.kind === 'soldier') this.hurtSoldier(hit.soldier, 500, dir, !npc);
    if (hit.kind === 'gunship') this.garrison.hurtGunship(hit.heli, 200, !npc);
    if (hit.kind === 'me') g.player.damage(80, 'military');
    // the shell detonates at the impact (in the compound: no police, the military reacts instead)
    g.grenades.explode(at, !npc, { r: 1.25, police: !inBase(at.x, at.z, 60), shell: true });
    return hit;
  }
  /** Explosions near aircraft / soldiers (from Grenades.explode). */
  onExplosion(pos, R, own, opts) {
    const g = this.game;
    const near = (c) => c.position.distanceTo(pos) < R * 1.4;
    if (g.plane?.home === this && near(g.plane) && g.plane.kind === 'heli') g.plane.hurt(90 * (1 - g.plane.position.distanceTo(pos) / (R * 1.4)));
    for (const c of [...this.parked]) if (near(c) && !opts.chain) { this.lostAircraft(c); const at = c.position.clone(); setTimeout(() => g.grenades.explode(at, false, { police: false, chain: true }), 180); }
    this.onBlast(pos, R, own, opts);
  }

  /**
   * Tablets/phones: while the compound is beyond the view distance its textures leave the video memory (about 300 MB
   * on an iPad, otherwise held for the rest of the session even in the city). Drawn again, they come back by
   * themselves (Assets reloads released images from their files), at the far edge of the view.
   */
  _gpuStream(cam) {
    if (!this.game.settings?.mobile) return;
    const dx = Math.max(BASE.x0 - cam.x, 0, cam.x - BASE.x1), dz = Math.max(BASE.z0 - cam.z, 0, cam.z - BASE.z1);
    // near the base: the rest of the world leaves the GPU quicker (Game: GPU trim), so city + base never sit there together
    this.nearBase = Math.hypot(dx, dz) < this.game.engine.camera.far + 600;
    if (Math.hypot(dx, dz) < this.game.engine.camera.far + 250) { this._gpuFree = false; return; }
    if (this._gpuFree) return;
    this._gpuFree = true;
    const texOf = (o, out) => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const v of Object.values(m)) if (v && v.isTexture) out.add(v); };
    const own = new Set(), others = new Set(), root = this.base.group;
    root.traverse((o) => texOf(o, own));
    const walk = (o) => { if (o === root) return; texOf(o, others); for (const c of o.children) walk(c); };
    walk(this.game.engine.scene);
    // anything the rest of the world shows as well stays (it would flicker in the city while it reloads)
    const shared = new Set([...others].map((t) => t.source));
    for (const t of own) if (!shared.has(t.source) && !t.isRenderTargetTexture) t.dispose();
  }

  /** Breakable perimeter fence: every car (own, traffic, police, other players) can knock panels over. */
  _fence(dt) {
    const f = this.base.fence; if (!f) return;
    const g = this.game, pv = g.player.vehicle, blockers = this._fenceBlk || (this._fenceBlk = []);
    blockers.length = 0; blockers.push(g.player.position);
    for (const v of g.allVehicles()) {
      if (!v.root.visible && v !== pv) continue;
      const n = f.check(v, dt);
      if (n) {
        const heavy = v.type === 'tank', lv = v.body.linvel(), k = heavy ? 0.97 : Math.max(0.72, 1 - 0.09 * n);
        v.body.setLinvel({ x: lv.x * k, y: lv.y, z: lv.z * k }, true);
        if (!heavy && v.phys) v.phys.health = Math.max(0, v.phys.health - 10 * n);
        if (v === pv) g.cameraRig.addShake(heavy ? 0.2 : 0.45);
        if (v.position.distanceTo(g.engine.camera.position) < 90) g.audio.play('crash', { intensity: heavy ? 0.8 : 1.3 });
      }
      if (f.runs.length) blockers.push(v.position);
    }
    for (const r of g.mp?.remotes?.values() || []) {
      if (!r.car) continue;
      const v = r.asVehicle;
      if (v && f.check(v, dt) && r.pos.distanceTo(g.engine.camera.position) < 90) g.audio.play('crash', { intensity: 1.2 });
      if (f.runs.length) blockers.push(r.pos);
    }
    f.update(dt, g.engine.camera, blockers);
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const g = this.game, p = g.player.position;
    this.t += dt;
    if (!this.base) { if (!this._loading && Math.hypot(p.x - BASE_CENTER.x, p.z - BASE_CENTER.z) < LOAD_DIST) this.ensureBase(); this._reticle(null); return; }
    this.base.update(dt, this.t, g.sky.nightFactor, g.engine.camera.position);
    this._gpuStream(g.engine.camera.position);
    this._fence(dt);
    this.reload = Math.max(0, this.reload - dt); this.gunT -= dt; this._sndT -= dt;
    // idle aircraft: rotors run down
    for (const c of this.parked) if (c.kind === 'heli' && c.rotor > 0) c.update(dt, { fwd: 0, turn: 0, lift: 0 }, false);
    // tanks: tracks roll with the speed; the player's tank aims with the camera
    for (const v of this.tanks) {
      if (v.tank && v.root.visible && !v.wrecked) v.tank.roll(v.forwardSpeed * dt);
      if (!v.wrecked && v.phys.health <= 0 && !v.sunk) this._wreckTank(v);
      if (v.wrecked) this._burn(v, dt);
      this._heavy(v);
    }
    if (this._barT > 0 && (this._barT -= dt) <= 0) this.tankBar.style.display = 'none';
    let aim = null;
    const pv = g.player.vehicle, input = g.input;
    if (pv !== this._lastPV) { this._lastPV = pv; if (pv?.type === 'tank') { this.onVehicleUse('tank'); this.garrison._releaseTank(pv); g.hud.notify('<b>Kampfpanzer Bison</b> · W/S fahren, A/D drehen (auch auf der Stelle)<br>Maus/Kamera richtet den Turm · Klick/SCHUSS feuert (3 s Nachladen)', 7000); } }
    if (pv?.type === 'tank' && g.mode === 'playing') {
      const tk = pv.tank, tgt = this._aimPoint(pv.position, pv.body);
      this._aimTurret(pv, tgt, dt);
      tk.muzzle.getWorldPosition(_p); _d.set(0, 0, 1).transformDirection(tk.gun.matrixWorld);
      aim = this.game.physics.raycast(_p, _d, 700, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE), pv.body)?.point ?? _p.clone().addScaledVector(_d, 700);
      if (input.action('fire') && !g.freezeControls) {
        if (this.reload <= 0) { this.fireShell(_p.clone(), _d.clone(), { exclude: pv.body, shooter: pv }); this.reload = 3.2; this.onVehicleFire('tank'); }
        else g.audio.play('empty');
      }
    }
    const pl = g.plane;
    if (pl?.home === this && !pl.crashed && g.mode === 'playing') {
      const firing = input.mouse.left || input.down('Mouse0');
      if (pl.kind === 'heli') {
        aim = this._aimPoint(pl.position, undefined);
        pl.aimAt(aim);
        if (firing && pl.rotor > 0.5 && this.gunT <= 0) {
          this.gunT = 0.11; const m = pl.mesh.userData.muzzle; m.getWorldPosition(_p);
          this.fireGun(_p.clone(), aim.clone().sub(_p).normalize(), { dmg: 30 }); this.onVehicleFire('heli');
        }
      } else if (pl.kind === 'jet') {
        const f = pl.forward; pl.mesh.userData.muzzle.getWorldPosition(_p);
        aim = _p.clone().addScaledVector(f, 300);
        if (firing && !pl.onGround && this.gunT <= 0) { this.gunT = 0.07; this.fireGun(_p.clone(), f, { dmg: 26 }); this.onVehicleFire('jet'); }
      }
    }
    this._reticle(aim);
    // replacements for lost vehicles (only when nobody watches the spot)
    for (const r of [...this.respawn]) {
      r.t -= dt; if (r.t > 0) continue;
      const s = r.kind === 'tank' ? TANK_SPOTS[r.i] : r.kind === 'heli' ? HELIPADS[r.i] : JET_SPOTS[r.i];
      if (Math.hypot(s.x - p.x, s.z - p.z) < 80) { r.t = 10; continue; }
      this.respawn.splice(this.respawn.indexOf(r), 1); this._spawn(r.kind, r.i);
    }
    // destroyed / sunk tanks are replaced too
    for (const v of [...this.tanks]) {
      if (v === g.player.vehicle) continue;
      const gone = !g.allVehicles().includes(v);
      if (gone || (v.phys.health <= 0 && v.position.distanceTo(p) > 120 && !(v.wreckT < 20))) {
        this.tanks.splice(this.tanks.indexOf(v), 1); if (!gone) g.removeVehicle(v);
        v._burnt?.forEach((m) => m.dispose()); v._burnt = null;
        this.respawn.push({ kind: 'tank', i: v.milSpot, t: RESPAWN_S });
      }
    }
    this.garrison.update(dt);
    this.jobs.update(dt);
    // gate barrier: opens for whoever may enter (and when soldiers storm out)
    const q = this._pos(), want = (this.authorized() || this.garrison.level >= 2) && Math.hypot(q.x - GATE.x, q.z - GATE.z) < 26 ? 1 : 0;
    if (want !== this.barrier) { this.barrier += clamp(want - this.barrier, -dt * 0.8, dt * 0.8); this.base.setBarrier(this.barrier); }
  }

  /** Turns the turret / lifts the gun of tank `v` towards world point `tgt` (limited traverse speed). */
  _aimTurret(v, tgt, dt, rate = 1) {
    const tk = v.tank; v.root.updateMatrixWorld(true);
    const sh = tk.turret.parent, l = sh.worldToLocal(_v.copy(tgt)).sub(tk.turret.position);
    const want = Math.atan2(l.x, l.z), d = angleDiff(tk.turret.rotation.y, want);
    tk.turret.rotation.y += clamp(d, -0.9 * rate * dt, 0.9 * rate * dt);
    tk.turret.updateMatrixWorld(true);
    const l2 = tk.turret.worldToLocal(_v.copy(tgt)).sub(tk.gun.position);
    const pitch = clamp(Math.atan2(l2.y, Math.hypot(l2.x, l2.z)), -0.12, 0.36);
    tk.gun.rotation.x += clamp(-pitch - tk.gun.rotation.x, -0.5 * dt, 0.5 * dt);
    return Math.abs(d) < 0.03;
  }

  /** Aim reticle where the gun actually points (hidden when not in an armed vehicle). */
  _reticle(at) {
    const on = !!at;
    if (on !== this._retOn) { this._retOn = on; this.ret.style.display = on ? 'block' : 'none'; }
    if (!on) return;
    _v.copy(at).project(this.game.engine.camera);
    if (_v.z > 1) { this.ret.style.display = 'none'; this._retOn = false; return; }
    const x = (_v.x * 0.5 + 0.5) * innerWidth, y = (-_v.y * 0.5 + 0.5) * innerHeight;
    this.ret.style.transform = `translate(${x | 0}px, ${y | 0}px)`;
    this.ret.classList.toggle('reload', this.game.player.vehicle?.type === 'tank' && this.reload > 0);
  }
}
export { BASE };
void _q;
