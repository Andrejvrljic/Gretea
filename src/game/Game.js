import * as THREE from 'three';
import { Input } from '../core/Input.js';
import { CameraRig } from '../core/CameraRig.js';
import { Sky } from '../world/Sky.js';
import { City } from '../world/City.js';
import { CharacterLibrary } from '../entities/Characters.js';
import { VehicleFactory } from '../entities/Vehicle.js';
import { Player } from '../entities/Player.js';
import { Traffic } from '../entities/Traffic.js';
import { Pedestrians } from '../entities/Pedestrians.js';
import { Police } from '../entities/Police.js';
import { Cops } from '../gameplay/Cops.js';
import { Ragdoll } from '../entities/Ragdoll.js';
import { Missions } from '../gameplay/Missions.js';
import { Dialogue } from '../gameplay/Dialogue.js';
import { Shops } from '../gameplay/Shops.js';
import { Audio } from '../audio/Audio.js';
import { Api } from '../net/Api.js';
import { HUD, Menu, LoadingScreen, AuthScreen } from '../ui/UI.js';
import { Multiplayer, SERVERS } from '../net/Multiplayer.js';
import { Combat, GUNS, WEAPON, MAX_GRENADES } from '../gameplay/Combat.js';
import { Grenades } from '../gameplay/Grenades.js';
import { AdminFx, NO_BOOST } from '../gameplay/AdminFx.js';
import { Military } from '../gameplay/Military.js';
import { Submarines } from '../gameplay/Submarines.js';
import { Airplane } from '../entities/Airplane.js';
import { buildAirport } from '../world/Airport.js';
import { buildNorthHills, lookoutBays } from '../world/NorthHills.js';
import { AnimState } from '../entities/Characters.js';
import { TouchControls } from '../ui/Touch.js';
import { Rain } from '../world/Weather.js';
import { Smoke } from '../world/Particles.js';
import { Houses } from '../gameplay/Houses.js';
import { Eating } from '../gameplay/Eating.js';
import { PAINTS } from '../entities/VehicleModels.js';
import { culling } from '../world/Culling.js';
import { atmosphere } from '../core/Atmosphere.js';
import { CURB_H, BEACH, roadPos, SEA_LEVEL } from '../world/CityLayout.js';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';
import { clamp, damp, rng } from '../core/utils.js';

const LIVE = 'neoncoast.live';
const sessionGet = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };

const SPAWN = { x: 564.5, y: CURB_H, z: 72, heading: Math.PI };
const PREVIEW_SPOT = { x: 590, y: CURB_H, z: 18 }; // promenade lawn, open view to the sunset
// garage catalogue (prices in in-game dollars; the sports car is the free starter car)
export const GARAGE_CARS = { plane: { price: 50000, name: 'Jumbojet (spawnt in der Luft)' }, sports: { price: 0 }, sedan: { price: 6000 }, taxi: { price: 9000 }, van: { price: 12000 }, pickup: { price: 18000 }, suv: { price: 25000 }, concept: { price: 90000 } };        // Ocean Drive promenade
const HOSPITAL = { x: roadPos(6) + 12, y: CURB_H, z: roadPos(4) + 12 };
const POLICE_HQ = { x: roadPos(4) + 12, y: CURB_H, z: roadPos(2) - 12 };

export class Game {
  constructor(engine, settings, physics, assets) {
    this.engine = engine; this.settings = settings; this.physics = physics; this.assets = assets;
    this.mode = 'loading';
    this.vehicles_ = []; // all live vehicles (traffic, parked, police, player)
    this.state = { money: 1500, collected: [], stats: { distance: 0, crashes: 0, races: 0, deliveries: 0 }, hour: 17.2 };
    this.freezeControls = false; this.mapOpen = false; this.missionHint = null;
    this.r = rng(1);
  }

  async load() {
    const L = new LoadingScreen();
    this.loading = L;
    const steps = ['Himmel', 'Stadt', 'Figuren', 'Fahrzeuge', 'Fußgänger'];
    const base = (i) => i / steps.length;
    this.assets.onProgress = (p) => L.set(Math.min(0.98, p * 0.9), null);
    this.api = new Api();
    const apiReady = this.api.connect();
    L.set(0.02, 'Lade HDR-Himmel …');
    this.sky = new Sky(this.engine.renderer, this.engine.scene, this.assets);
    this.sky.maxWidth = this.assets.texDir === 'tex1k' ? 2048 : 4096;
    this.sky.hour = 18.4; // the menu's sunset: only these skies are fetched now, the rest streams in on demand
    await this.sky.load();
    L.set(base(1), 'Baue Port Solana …');
    this.city = new City(this.engine, this.assets, this.physics, this.settings);
    await this.city.build((s) => L.set(null ?? 0.3, 'Baue Port Solana: ' + s + ' …'));
    this.airport = buildAirport(this.engine, this.physics);
    L.set(0.5, 'Baue Nordhügel & Bay Bridge …');
    this.north = await buildNorthHills(this.engine, this.physics, this.assets, this.settings, this.city);
    L.set(0.55, 'Lade Figuren & Animationen …');
    this.characters = new CharacterLibrary(this.assets, this.engine);
    await this.characters.load();
    L.set(0.7, 'Lade Fahrzeuge …');
    this.vehicles = new VehicleFactory(this.engine, this.assets, this.physics);
    await this.vehicles.load();
    this.input = new Input(this.engine.renderer.domElement);
    this.cameraRig = new CameraRig(this.engine.camera, this.physics, this.settings);
    this.audio = new Audio(this.settings);
    this.player = new Player(this, this.settings.get('character'), SPAWN);
    this.player.char.root.visible = false;
    this.traffic = new Traffic(this);
    this.peds = new Pedestrians(this);
    L.set(0.8, 'Erzeuge Bewohner …');
    await this.peds.init((p) => L.set(0.8 + p * 0.15, 'Erzeuge Bewohner …'));
    this.police = new Police(this);
    this.cops = new Cops(this); // officers on foot (patrols, crews of pursuing cars)
    this.hud = new HUD(this);
    this.missions = new Missions(this);
    this.menu = new Menu(this);
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    if (this.isTouch) { this.touch = new TouchControls(this); this.touch.show(false); }
    this._setupLights();
    this.rain = new Rain(this.engine.scene);
    this.smoke = new Smoke(this.engine.scene);
    this.combat = new Combat(this);
    this.grenades = new Grenades(this);
    this.adminFx = new AdminFx(this);
    this.military = new Military(this);
    this.subs = new Submarines(this); this.subs.build();
    this.dialogue = new Dialogue(this);
    this.shops = new Shops(this);
    await this.shops.build();
    this.houses = new Houses(this);
    this.eating = new Eating(this);
    this.policeEnabled = true;
    this.server = null; // 'neon1' | 'neon2' | 'neon3' while playing on a server, null = single player
    this._smokeLight = new THREE.Color();
    this._setupPhysicsEvents();
    this._spawnParked();
    await apiReady;
    this.mp = new Multiplayer(this);
    L.set(1, 'Bereit');
    culling.forceAll(this.engine.camera);
    // warm up shaders (all vehicle types, characters, rain, shadows) behind the loading screen
    L.set(0.99, 'Bereite Shader vor …');
    await this._warmup();
    this.authDone = false;
    this.toMenu();
    L.hide();
    this._authGate();
    // a normal close / reload ends the session; a restart after a graphics reset (main.js) or a crashed tab keeps it,
    // so the player goes straight back to the server (see _rejoin)
    addEventListener('pagehide', () => { this._saveOnExit(); if (!sessionGet('neoncoast.rejoin')) this._liveClear(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this._saveOnExit(); });
    this.input.onLockChange = (locked) => { if (!locked && this.mode === 'playing' && !this._ignoreUnlock) this.pause(); };
    this.engine.renderer.domElement.addEventListener('click', () => { if (this.mode === 'playing') this.input.lock(); });
  }

  /**
   * Login / registration before the main menu (the city flies by in the background).
   * Without a reachable server the player may continue offline with local saves.
   */
  async _authGate() {
    const api = this.api;
    let user = null;
    if (new URLSearchParams(location.search).get('autostart')) user = api.online ? await api.resume() : null;
    else if (api.online) {
      user = await api.resume();
      let notice = api.banNotice || '';
      try { notice = sessionStorage.getItem('neoncoast.notice') || notice; sessionStorage.removeItem('neoncoast.notice'); } catch { /* ignore */ }
      if (!user) user = await new AuthScreen(api, { notice }).done;
    } else {
      user = await new AuthScreen(api, { offline: true }).done;
    }
    if (user?.charKey && user.charKey !== this.settings.get('character')) this.settings.set('character', user.charKey);
    this.savedGame = await api.loadGame();
    this.authDone = true;
    const back = this._rejoinTarget(user);
    if (back && this.mode === 'menu') {
      // the game crashed / restarted a moment ago (mostly an iPad/iPhone that ran out of graphics memory):
      // straight back onto the same server at the saved spot instead of the menu
      this._authResolve?.();
      if (back.s) await this.joinServer(back.s); else await this.startSingle(true);
      this.hud.notify('<b>Du bist zurück im Spiel.</b> Das Spiel musste kurz neu starten (der Browser hatte zu wenig Grafikspeicher) – du wurdest automatisch wieder verbunden.', 8000, true);
      return;
    }
    if (this.mode === 'menu') this.menu.showMain(!!this.savedGame);
    if (user) this.hud.notify?.(`Willkommen zurück, <b>${user.username.replace(/</g, '&lt;')}</b>!`, 4000);
    this._authResolve?.();
  }
  /**
   * Was the player in a game a moment ago (the page restarted after a graphics reset, or the tab crashed)?
   * Returns { s: server id or null } for the same account, at most 10 minutes later; the mark is used once.
   */
  _rejoinTarget(user) {
    let m = null; try { m = JSON.parse(localStorage.getItem(LIVE) || 'null'); } catch { /* ignore */ }
    this._liveClear(); try { sessionStorage.removeItem('neoncoast.rejoin'); } catch { /* ignore */ }
    if (!m || !(Date.now() - (m.t || 0) < 600000) || (m.u || null) !== (user?.id || null)) return null;
    if (m.s && !SERVERS.some((x) => x.id === m.s)) return null;
    return { s: m.s || null };
  }
  /** While playing: remember the server every few seconds (cleared on a normal exit, see _rejoinTarget). */
  _liveMark() {
    const now = Date.now(); if (now - (this._liveT || 0) < 4000) return; this._liveT = now;
    try { localStorage.setItem(LIVE, JSON.stringify({ s: this.server || null, t: now, u: this.api.user?.id || null })); } catch { /* ignore */ }
  }
  _liveClear() { this._liveT = 0; try { localStorage.removeItem(LIVE); } catch { /* ignore */ } }

  /** Resolves once login (or offline choice) is complete. */
  authReady() { return this.authDone ? Promise.resolve() : new Promise((r) => { this._authResolve = r; }); }

  // ------------------------------------------------------------------ setup
  _setupLights() {
    // pool of dynamic street lights near the camera (night)
    // the number of real lamp lights scales with the quality preset (every light is evaluated for every pixel);
    // the glowing lamp heads and light pools on the ground stay everywhere
    this.lampLights = [];
    const nLamps = { eco: 1, low: 2, medium: 4, high: 6, ultra: 8 }[this.settings.get('preset')] ?? 4;
    for (let i = 0; i < nLamps; i++) {
      const l = new THREE.PointLight(0xffc98a, 0, 26, 1.6); l.castShadow = false;
      this.engine.scene.add(l); this.lampLights.push(l);
    }
    // player car headlights
    // one wide headlight cone covering both lamps (one light less in every shader)
    this.headL = new THREE.SpotLight(0xfff2d8, 0, 75, 0.62, 0.5, 1.4);
    this.headL.castShadow = false;
    this.engine.scene.add(this.headL, this.headL.target);
    this.sirenLight = new THREE.PointLight(0xff0000, 0, 30, 1.5); this.engine.scene.add(this.sirenLight);
  }

  _setupPhysicsEvents() {
    this.physics.onContact.add((e) => {
      const a = this.physics.colliderOwner.get(e.collider1()), b = this.physics.colliderOwner.get(e.collider2());
      const f = e.totalForceMagnitude();
      for (const ph of [a, b]) {
        if (!ph) continue;
        const mass = ph.spec.mass;
        const g = f / (mass * 9.81);
        if (g < 6) continue;
        ph.health = Math.max(0, ph.health - Math.min(120, (g - 6) * 1.1) * (ph.tune?.armor ? 0.5 : 1) * (ph.spec.tracked ? 0.1 : 1));
        const v = ph.owner;
        if (v === this.player.vehicle) {
          this.cameraRig.addShake(Math.min(1, g / 40));
          this.state.stats.crashes++;
        }
        if (v && v.position.distanceTo(this.engine.camera.position) < 80 && (!v._lastCrash || this.engine.time - v._lastCrash > 0.35)) {
          v._lastCrash = this.engine.time;
          this.audio.play('crash', { intensity: Math.min(3, g / 20) });
        }
        if (ph.health <= 0 && ph.engineOn) { ph.engineOn = false; if (v === this.player.vehicle) this.hud.notify('Motor kaputt! Steig aus und nimm ein anderes Auto.'); }
      }
      // hitting a police car is a crime
      const pv = this.player.vehicle?.phys;
      if (pv && (a === pv || b === pv)) {
        const other = a === pv ? b : a;
        if (other?.owner?.police && f > 8000 && this.police.wanted < 2) this.police.report(1, 'Angriff auf ein Polizeifahrzeug');
      }
    });
  }

  _spawnParked() {
    // a few nice cars parked around the start + parking lots
    const spots = [
      ['sports', 569, SPAWN.z - 8, Math.PI, CURB_H], ['concept', 569, SPAWN.z + 9, Math.PI, CURB_H],
      ['suv', roadPos(10) - 5.4, 160, Math.PI], ['sedan', roadPos(10) + 5.4, -40, 0], ['taxi', roadPos(9) + 5.4, 230, 0],
      ['pickup', roadPos(1) + 30, roadPos(2) - 30, 0], ['sports', roadPos(5) - 5.4, roadPos(1) + 40, Math.PI], ['van', roadPos(2) + 5.4, roadPos(8) + 30, 0],
    ];
    for (const b of this.city.layout.blocks) if (b.parkingRows) {
      for (const row of b.parkingRows) for (let x = row.x0 + 1.4; x < row.x1; x += 2.8) if (this.r() < 0.2) spots.push([this.r() < 0.15 ? 'sports' : ['sedan', 'suv', 'pickup', 'taxi'][Math.floor(this.r() * 4)], x, row.z, this.r() < 0.5 ? 0 : Math.PI, CURB_H]);
    }
    // a few cars at the North Hills lookout
    const bays = lookoutBays(); for (const [i, t] of [[0, 'sports'], [2, 'suv'], [4, 'concept']]) spots.push([t, bays[i][0], bays[i][2], Math.PI, bays[i][1]]);
    // parked cars are streamed: only spots near the player hold a real vehicle (built + physics)
    this.parkedSpots = spots.map(([type, x, z, h, y]) => ({ type, x, z, h, y: y || 0, seed: Math.floor(this.r() * 1e6), vehicle: null }));
    this._parkT = 0;
  }

  _streamParked(dt, force = false) {
    this._parkT -= dt;
    if (this._parkT > 0 && !force) return;
    this._parkT = 0.5;
    const p = this.player.position;
    let built = 0;
    for (const sp of this.parkedSpots) {
      const d = Math.hypot(sp.x - p.x, sp.z - p.z);
      const v = sp.vehicle;
      if (v && (!v.parked || v.driver)) { sp.vehicle = null; continue; } // taken over by the player: no longer streamed
      if (!v && d < 230 && (force || built < 2)) {
        const nv = this.vehicles.create(sp.type, { x: sp.x, y: sp.y + 1.0, z: sp.z }, sp.h, { seed: sp.seed });
        nv.parked = true; this.registerVehicle(nv); sp.vehicle = nv; built++;
      } else if (v && d > 330 && v.position.distanceTo(this.engine.camera.position) > 330) {
        this.removeVehicle(v); sp.vehicle = null;
      }
    }
  }

  /**
   * Renders one example of everything that can appear later (every vehicle type, every character model,
   * rain, sirens, lights) once while the loading screen is up, so no shader has to be compiled mid-game.
   * The example cars go straight into the traffic pool and the characters into the pedestrian pool,
   * so nothing is built twice and the compiled programs stay alive for the whole session.
   */
  async _warmup() {
    const e = this.engine, cam = e.camera;
    const camPos = cam.position.clone(), camQ = cam.quaternion.clone();
    cam.position.set(556, 7, 75); cam.lookAt(556, 1, 40); cam.updateMatrixWorld();
    const types = ['sedan', 'taxi', 'police', 'suv', 'pickup', 'van', 'sports', 'concept'];
    const cars = types.map((t, i) => {
      const v = this.vehicles.create(t, { x: 547 + (i % 4) * 4.2, y: 0.9, z: 50 - Math.floor(i / 4) * 8 }, 0, { seed: 100 + i });
      v.siren = t === 'police'; v.lightsOn = true; v.sync(); v.update(0, 1); return v;
    });
    await this.combat.models.template(1).catch(() => {}); // the pistol is in everybody's hands: compile its material now
    const shown = [];
    for (const key of Object.keys(this.characters.models)) {
      if (key === 'officer') continue;
      this.peds._create();
      const ped = this.peds.pool[this.peds.pool.length - 1];
      ped.char.root.visible = true; ped.char.root.position.set(548 + shown.length * 1.5, CURB_H, 58);
      ped.anim.play('walk', 0); ped.char.mixer.update(0.1); shown.push(ped);
    }
    const pl = this.player.char.root; pl.visible = true; pl.position.set(554, CURB_H, 60);
    this.combat.fx.warm(new THREE.Vector3(553, 1.5, 56)); this.grenades.warm(new THREE.Vector3(551, 1.5, 56)); this.combat.pistol.visible = true; this.combat.pistol.position.set(553, 1.2, 58);
    this.rain.mesh.visible = true; this.rain.mat.uniforms.amount.value = 0.5;
    const L = this.lampLights; L.forEach((l) => { l.intensity = 1; l.position.set(556, 6, 50); });
    culling.forceAll(cam);
    this.city.update(0, this.sky, cam);
    try { if (e.renderer.compileAsync) await e.renderer.compileAsync(e.scene, cam); } catch { /* optional */ }
    e.render(1 / 30); e.render(1 / 30);
    // hand everything over / hide again
    for (const v of cars) { v.root.visible = false; v.phys.body.setEnabled(false); v.phys.body.setTranslation({ x: 0, y: -120, z: 0 }, false); v.siren = false; v.lightsOn = false;
      if (!this.traffic.pool.has(v.type)) this.traffic.pool.set(v.type, []); this.traffic.pool.get(v.type).push(v); }
    for (const p of shown) p.char.root.visible = false;
    pl.visible = false;
    this.combat.hideGuns(); this.combat.fx.update(1); this.grenades.warm(new THREE.Vector3(), false);
    this.rain.mesh.visible = false; this.rain.mat.uniforms.amount.value = 0;
    L.forEach((l) => { l.intensity = 0; });
    cam.position.copy(camPos); cam.quaternion.copy(camQ); cam.updateMatrixWorld();
  }

  registerVehicle(v) { if (!this.vehicles_.includes(v)) this.vehicles_.push(v); this._dirtyVehicles(); }
  removeVehicle(v) {
    const i = this.vehicles_.indexOf(v); if (i >= 0) this.vehicles_.splice(i, 1);
    if (v.isTraffic) this.traffic.detach(v);
    this._dirtyVehicles();
    v.dispose();
  }
  /** All live vehicles. Re-uses one array (rebuilt at most once per frame) to avoid garbage on phones. */
  allVehicles() {
    const f = this.engine.time;
    if (this._allVF !== f || !this._allV) {
      this._allVF = f;
      const a = this._allV || (this._allV = []);
      a.length = 0;
      for (const v of this.vehicles_) a.push(v);
      for (const v of this.traffic.cars) a.push(v);
    }
    return this._allV;
  }
  /** Call after adding/removing vehicles within the same frame. */
  _dirtyVehicles() { this._allVF = -1; }
  pedestriansOnRoad() {
    const out = this.peds.onRoad();
    if (!this.player.vehicle && this.city.layout.isOnRoad(this.player.position.x, this.player.position.z)) out.push(this.player.position);
    return out;
  }

  // ------------------------------------------------------------------ modes
  toMenu() {
    if (this.mode === 'playing' || this.mode === 'paused') this._liveClear(); // left the game on purpose (not the start-up)
    this.houses?.leave(false, true);
    this.mode = 'menu';
    this.touch?.show(false);
    this.hud.show(false);
    if (this.authDone) this.menu.showMain(!!this.savedGame);
    this.mp?.disconnect();
    this.adminFx?.reset();
    if (this.combat) { this.combat.hideGuns(); this.player.aiming = false; }
    this.sky.setHour(18.4);
    this.cine = { t: 0, shot: 0 };
    this.input.unlock();
  }

  /** Join Neon 1 / 2 / 3: loads this server's save game (money, position, car …) and connects to its room. */
  async joinServer(id) {
    if (this._starting || !SERVERS.some((x) => x.id === id)) return;
    this.server = id; this.mp.server = id;
    window.__crashGuard?.set('joining'); setTimeout(() => window.__crashGuard?.clear(), 20000);
    this.savedGame = await this.api.loadGame(id);
    await this.startGame(!!this.savedGame);
  }

  /** Single player (own save, no multiplayer room). */
  async startSingle(continueSave) {
    this.server = null;
    this.savedGame = await this.api.loadGame(null);
    await this.startGame(continueSave && !!this.savedGame);
  }

  async startGame(continueSave) {
    if (this._starting) return; this._starting = true;
    try {
      await this.sky.prepare(continueSave && this.savedGame ? (this.savedGame.hour ?? 12) : 9.5);
      // saved at the military base: build it first, so the player stands on its ground and not inside a hangar
      if (continueSave && this.savedGame?.position) await this.military.prepareAt(this.savedGame.position).catch((e) => console.warn('base', e));
    } finally { this._starting = false; }
    const s = continueSave ? this.savedGame : null;
    this.audio.start();
    if (s) {
      Object.assign(this.state, { money: s.money ?? 1500, collected: s.collected || [], cars: Array.isArray(s.cars) ? s.cars : [], stats: { ...this.state.stats, ...(s.stats || {}) },
        biz: s.biz && typeof s.biz === 'object' ? s.biz : {}, homes: Array.isArray(s.homes) ? s.homes : [], houses: Array.isArray(s.houses) ? s.houses : [], upgrades: s.upgrades || {}, tuning: s.tuning || {},
        outfits: Array.isArray(s.outfits) ? s.outfits : ['default'], outfit: s.outfit || 'default', military: s.military && typeof s.military === 'object' ? s.military : {},
        pantry: s.pantry && typeof s.pantry === 'object' && !Array.isArray(s.pantry) ? s.pantry : {},
        meals: s.meals && typeof s.meals === 'object' && !Array.isArray(s.meals) ? s.meals : {} });
      this.sky.setHour(s.hour ?? 12);
      const p = s.position || SPAWN;
      if (this.player.vehicle) this.exitVehicle(true);
      // older saves may hold a point in the air (flying, moon jumps): start on the ground below it
      this.player.teleport(p.x, this._landY(p.x, p.y, p.z) + 0.3, p.z, p.heading || 0);
      this.player.health = clamp(s.health ?? 100, 1, 100); this.player.armor = clamp(s.armor ?? 0, 0, 100);
      this.combat.load(s);
      if (this.combat.grenades > 0) this.grenades.prepare();
      // back into the car the player was driving when leaving
      if (s.vehicle && s.vehicle.type) {
        try {
          const v = this.vehicles.create(s.vehicle.type, { x: p.x, y: p.y + 0.6, z: p.z }, p.heading || 0, s.vehicle.color != null ? { color: s.vehicle.color } : {});
          this.registerVehicle(v); this.enterVehicle(v);
        } catch (e) { console.warn('could not restore vehicle', e); }
      }
      // remove already collected flamingos
      const got = new Set(this.state.collected);
      for (const c of [...this.missions.collectibles]) if (got.has(c.id)) { c.mesh.removeFromParent(); this.missions.collectibles.splice(this.missions.collectibles.indexOf(c), 1); }
    } else {
      this.sky.setHour(9.5);
      if (this.player.vehicle) this.exitVehicle(true);
      this.player.teleport(SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.heading);
      this.state.money = 1500; this.state.collected = []; this.state.cars = []; this.player.health = 100; this.player.armor = 0;
      Object.assign(this.state, { biz: {}, homes: [], houses: [], upgrades: {}, tuning: {}, outfits: ['default'], outfit: 'default', military: {}, pantry: {}, meals: {} });
      this.combat.load({ weapon: 0, ammo: 12 });
    }
    // apply selected character
    if (this.player.char.key !== this.settings.get('character')) {
      const old = this.player.char; old.root.removeFromParent();
      this.player.char = this.characters.create(this.settings.get('character'), { seed: 7, variation: false });
      this.player.anim = new (this.player.anim.constructor)(this.player.char);
      this.player.constructor.styleOutfit(this.player.char);
      this.engine.scene.add(this.player.char.root);
    }
    this.shops.applyOutfit(); this.shops.payT = 120;
    this.houses.onStart();
    this.player.char.root.visible = true;
    this.cameraRig.yaw = this.player.heading; this.cameraRig.pitch = 0.15;
    this._streamParked(0, true);
    this.menu.hideMain();
    this.hud.show(true);
    this.mode = 'playing';
    this.input.lock();
    this.touch?.show(true);
    if (this.server) this.mp.connect(this.server);
    this.player.flying = false;
    this.touch?.setAdmin?.(this.isAdmin);
    if (s && this.server) this.hud.notify('<b>Willkommen zurück auf ' + this.mp.serverName + '!</b><br>Dein Spielstand ($' + this.state.money.toLocaleString('de-DE') + ') wurde geladen.', 7000);
    else this.hud.notify('<b>Willkommen in Port Solana!</b><br>Ein Sportwagen steht direkt vor dir: <kbd>F</kbd> zum Einsteigen.', 7000);
    this.hud.notify('Cyan-Marker = Straßenrennen · Orange = Kurierjobs · <kbd>M</kbd> Karte', 7000);
    if (this.engine.softwareGpu) setTimeout(() => this.hud.notify('<b>Achtung: Chrome nutzt keine Grafikkarte</b> – deshalb ruckelt es. In die Adresszeile <b>chrome://settings/system</b> eingeben, <b>„Grafikbeschleunigung verwenden, wenn verfügbar“</b> einschalten und Chrome neu starten.', 20000, true), 1500);
    this.hud.notify('<b>Läden &amp; Geschäfte:</b> gelbe Quadrate auf der Karte – einkaufen, Geschäfte kaufen und Geld verdienen. Die Strandbar ist gleich hier am Strand!', 9000);
    this.lastSave = performance.now();
  }

  // ------------------------------------------------------------------ garage
  /** Cars the player owns (the sports car is the free starter car). */
  get ownedCars() { const c = new Set(this.state.cars || []); c.add('sports'); return [...c]; }

  /** G: opens the garage (buy cars with in-game money, spawn owned cars next to the player). */
  openGarage() {
    if (this.mode !== 'playing' || this.player.dead) return;
    this.mode = 'paused'; this.input.unlock(); this.touch?.show(false);
    this.menu.openGarage();
  }
  closeGarage() { if (this.mode === 'paused') { this.menu.closePanel(); this.resume(); } }

  buyCar(type) {
    const price = GARAGE_CARS[type]?.price ?? Infinity;
    if (this.ownedCars.includes(type)) return true;
    if (this.state.money < price) return false;
    this.addMoney(-price); this.state.cars = [...(this.state.cars || []), type];
    this.audio.play('cash'); this.save(false);
    return true;
  }

  /** Puts an owned car right next to the player (the previous garage car is removed). */
  spawnCar(type) {
    if (type === 'plane') return this.spawnPlane();
    if (!this.ownedCars.includes(type)) return;
    const p = this.player;
    if (p.vehicle) this.exitVehicle(true);
    // the previous garage car is parked invisibly (disabled body) and reused later; deleting its physics
    // body while the vehicle controller is alive crashes Rapier
    const pool = this._garagePool || (this._garagePool = {});
    const old = this._garageCar;
    if (old && old !== p.vehicle) {
      const i = this.vehicles_.indexOf(old); if (i >= 0) this.vehicles_.splice(i, 1); this._dirtyVehicles(); // (removeVehicle would dispose it)
      old.root.visible = false; old.driver = null;
      old.phys.body.setEnabled(false); old.phys.body.setTranslation({ x: 0, y: -120, z: 0 }, false); // same order as the warm-up pool
      pool[old.type] = old;
    }
    const h = p.heading, right = { x: -Math.cos(h), z: Math.sin(h) };
    const pos = { x: p.position.x + right.x * 3.2, y: p.position.y + 0.9, z: p.position.z + right.z * 3.2 };
    let v = pool[type];
    if (v) {
      delete pool[type];
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);
      v.phys.body.setEnabled(true); v.phys.body.setTranslation(pos, true); v.phys.body.setRotation(q, true);
      v.phys.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.phys.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      v.phys.health = 1000; v.phys.engineOn = true; v.sunk = false; v.resting = false; v.root.visible = true; v.sync(1);
    } else v = this.vehicles.create(type, pos, h, { color: this.state.carColors?.[type] });
    this.registerVehicle(v); this._garageCar = v;
    this.audio.play('door');
    this.hud.notify(`<b>${v.spec.name}</b> steht neben dir – <kbd>F</kbd> zum Einsteigen.`);
  }

  // ------------------------------------------------------------------ admin
  get isAdmin() { return !!this.api.user?.admin; }
  toggleFly() {
    const p = this.player; if (p.vehicle || p.dead) return;
    p.flying = !p.flying;
    this.hud.notify(p.flying ? '<b>Fliegen an</b> · Leertaste hoch, Shift runter, WASD bewegen' : 'Fliegen aus');
  }
  /** Police on/off: on a server for everybody (via the room), in single player locally. */
  setPolice(on, notify = true, by = '') {
    this.policeEnabled = on;
    if (!on) this.police.clear();
    if (notify) this.hud.notify(on ? 'Polizei ist wieder aktiv' + (by ? ' (Admin ' + by.replace(/</g, '') + ')' : '') : 'Polizei wurde deaktiviert' + (by ? ' (Admin ' + by.replace(/</g, '') + ')' : ''));
  }
  /** Time + weather from the server (same for all players there). */
  setWorld(w, by = '') {
    this.worldClock = { hour: w.hour, t0: w.t0, offset: (w.now || Date.now()) - Date.now() };
    this._raining = !!w.rain; this._rainT = 1e9;
    if (by) this.hud.notify('Admin ' + String(by).replace(/</g, '') + ' hat Zeit/Wetter geändert');
  }
  /** Admin: time of day / weather (on a server for everybody). */
  adminTime(hour) { if (this.server && this.mp.status === 'online') this.mp.sendAdmin('time', true, { hour }); else this.sky.setHour(hour); }
  adminWeather(rain) { if (this.server && this.mp.status === 'online') this.mp.sendAdmin('weather', rain); else this.setRain(rain); }
  adminPolice(on) { if (this.server && this.mp.status === 'online') this.mp.sendAdmin('police', on); else this.setPolice(on); }
  /**
   * Admin command: on a server it goes to the room (which checks the admin right and forwards it to the players);
   * in single player the commands that make sense alone are applied locally.
   */
  admin(cmd, extra = {}) {
    if (this.server && this.mp.status === 'online') { this.mp._send({ t: 'admin', cmd, ...extra }); return true; }
    const me = !extra.id || extra.id === '*' || extra.id === this.mp.me;
    if (!me) return false;
    if (cmd === 'boost') { const sc = extra.id === '*' ? 'all' : 'me'; this.applyAdmin({ t: 'boost', scope: sc, b: extra.reset ? null : { ...NO_BOOST, ...(this.adminFx[sc] || {}), ...extra.b } }); }
    else if (cmd === 'announce') this.applyAdmin({ t: 'announce', m: String(extra.m || '').slice(0, 120), by: this.api.user?.username });
    else if (cmd === 'event') this.applyAdmin({ t: 'event', e: extra.e, amount: extra.amount, seed: Math.floor(Math.random() * 1e9) });
    else if (cmd === 'money') this.applyAdmin({ t: 'money', amount: extra.amount });
    else if (cmd === 'weapon') this.applyAdmin({ t: 'gun', w: extra.w });
    else if (cmd === 'act' && extra.id === '*' && /heal|clearwanted/.test(extra.a)) this.applyAdmin({ t: 'adm', a: extra.a });
    else return false;
    return true;
  }

  /** Admin actions arriving from the server room (or applied locally in single player). */
  applyAdmin(m) {
    const fx = this.adminFx, p = this.player, by = m.by ? String(m.by).replace(/[<>&"]/g, '') : '';
    const from = by ? ' von Admin <b>' + by + '</b>' : '';
    switch (m.t) {
      case 'tp':
        if (p.dead) return;
        if (this.plane) return; // flying the jumbo: stays in the air
        if (p.vehicle) this.exitVehicle(true);
        if (p.ragdoll) { p.ragdoll.dispose(); p.ragdoll = null; p.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); }); p.anim.current = null; p.knockTimer = 0; }
        p.flying = false; p.teleport(m.x, m.y, m.z, p.heading); fx.safeFall = 3;
        this.hud.notify('Du wurdest' + from + ' teleportiert');
        break;
      case 'money': {
        const n = Math.round(m.amount) || 0; if (!n) return;
        this.addMoney(n, true); this.audio.play('cash'); this.save(false);
        this.hud.notify(n > 0 ? 'Du hast <b>$' + n.toLocaleString('de-DE') + '</b>' + (by ? ' von Admin <b>' + by + '</b>' : '') + ' bekommen' : 'Dir wurden <b>$' + (-n).toLocaleString('de-DE') + '</b>' + from + ' abgezogen');
        break;
      }
      case 'gun': {
        const c = this.combat, list = (Array.isArray(m.w) ? m.w : [m.w]).filter((w) => w === WEAPON.GRENADE || GUNS[w]);
        if (!list.length) return;
        const names = [];
        for (const w of list) {
          if (w === WEAPON.GRENADE) { c.grenades = Math.min(MAX_GRENADES, c.grenades + 20); names.push('20 Granaten'); continue; }
          c.owned.add(w); c.mags[w] = c.magOf(w); c.models.template(w); names.push(GUNS[w].name);
        }
        // a single weapon goes straight into the hand (not while driving, flying or dead)
        const one = list.length === 1 ? list[0] : null;
        if (one !== null && !p.dead && !p.vehicle && !this.plane && !p.seat) c.setWeapon(one);
        this.audio.play('reload'); this.save(false);
        this.hud.notify((list.length > 2 ? 'Du hast <b>alle Waffen</b>' : 'Du hast <b>' + names.join(' + ') + '</b>') + from + ' bekommen' + (one === null || one === WEAPON.GRENADE ? ' – mit Q / WAFFE durchschalten' : ''), 4500);
        break;
      }
      case 'adm':
        if (m.a === 'heal') { if (!p.dead) { p.health = 100; p.armor = 100; } this.hud.notify('Du wurdest' + from + ' geheilt'); }
        if (m.a === 'kill' && !p.dead) { if (p.vehicle) this.exitVehicle(true); p.health = 0; this.onPlayerDeath('admin'); }
        if (m.a === 'freeze') { fx.setFrozen(true); this.hud.notify('Du wurdest' + from + ' <b>eingefroren</b>'); }
        if (m.a === 'unfreeze') { fx.setFrozen(false); this.hud.notify('Du bist wieder frei'); }
        if (m.a === 'fling') { fx.fling(); this.hud.notify('Admin <b>' + by + '</b> hat dich in die Luft geschleudert!'); }
        if (m.a === 'clearwanted') { this.police.clear(); this.hud.notify('Fahndung' + from + ' gelöscht'); }
        break;
      case 'boost': {
        fx.setBoost(m.scope, m.b);
        const b = m.b, parts = [];
        if (b) {
          if (b.money > 1) parts.push('×' + b.money + ' Geld'); if (b.speed > 1) parts.push('×' + b.speed + ' Tempo'); if (b.car > 1) parts.push('×' + b.car + ' Auto-Tempo');
          if (b.jump > 1) parts.push('×' + b.jump + ' Sprung'); if (b.grav < 1) parts.push('Mond-Schwerkraft'); if (b.god) parts.push('Unverwundbar'); if (b.ammo) parts.push('Unendlich Munition');
        }
        const who = m.scope === 'all' ? 'für alle' : 'für dich';
        this.hud.notify(parts.length ? 'Bonus ' + who + from + ': <b>' + parts.join(' · ') + '</b>' : 'Boni ' + who + ' wieder normal', 5000);
        break;
      }
      case 'announce': fx.announce(m.m, by); break;
      case 'event': fx.event(m); break;
      default:
    }
  }

  /** Kicked or banned by an admin: the server closed the connection. */
  onRemoved(kind, msg) {
    if (kind !== 'ban') this.save(false);
    this.mode = 'paused'; this.input.unlock(); this.touch?.show(false); this.menu.closePanel?.();
    this.adminFx.showRemoved(kind, msg, () => {
      if (kind === 'ban') {
        try { sessionStorage.setItem('neoncoast.notice', msg || 'Du bist gebannt.'); } catch { /* ignore */ }
        this.api.session = null; this.api.user = null; this.api._store(); location.reload();
      } else this.quitToMenu();
    });
  }

  /** The owner gave or took this player's admin rights (live, via the server room). */
  onRole(m) {
    if (!this.api.user) return;
    const admin = m.admin === true, by = String(m.by || '').replace(/[<>&"]/g, '');
    if (!!this.api.user.admin === admin) return;
    this.api.user.admin = admin;
    this.touch?.setAdmin?.(admin);
    if (!admin) {
      this.player.flying = false;
      if (this.menu.panel?.classList.contains('adm-panel')) { this.menu.closePanel(); if (this.mode === 'paused') this.resume(); }
    }
    this.hud.notify(admin ? '<b>Du bist jetzt Admin!</b>' + (by ? ' (von ' + by + ')' : '') + '<br><kbd>O</kbd> öffnet das Admin-Panel.' : '<b>Deine Admin-Rechte wurden entfernt.</b>', 8000, true);
  }

  openAdmin() {
    if (this.mode !== 'playing') return;
    this.mode = 'paused'; this.input.unlock(); this.touch?.show(false);
    this.menu.openAdmin();
  }

  // ------------------------------------------------------------------ airplane
  /** Spawns the jumbo jet in the air (450 m, in flight) with the player in the cockpit. */
  spawnPlane() {
    const p = this.player;
    if (p.vehicle) this.exitVehicle(true);
    if (this.plane) this.plane.dispose();
    if (this.parkedPlane) { this.parkedPlane.dispose(); this.parkedPlane = null; }
    const h = this.cameraRig.yaw;
    this.plane = new Airplane(this, { x: p.position.x, y: Math.max(450, p.position.y + 300), z: p.position.z }, h);
    p.flying = false; p.parachute = false;
    this.freezeControls = true;
    this.hud.notify('<b>Jumbojet</b> · W/Joystick hoch: steigen · S/runter: sinken · A/D: rollen · Shift/GAS: mehr Schub · Leertaste/BREMSE: weniger · <kbd>F</kbd> Fallschirm-Absprung', 3000);
  }
  /** Helicopter control legend (keyboard or touch). */
  _heliKeys() {
    return document.body.classList.contains('touch-on') ? 'Joystick: vor/zurück/links/rechts · SPRUNG/GAS hoch · SPRINT/BREMSE runter'
      : '<kbd>W</kbd> vor · <kbd>S</kbd> zurück · <kbd>A</kbd> links · <kbd>D</kbd> rechts · <kbd>Leertaste</kbd> hoch · <kbd>Shift</kbd> runter';
  }
  _updatePlane(dt) {
    const pl = this.plane, p = this.player;
    if (pl.kind === 'sub') { this.subs.drive(dt); return; }
    const st = pl.kind === 'heli' ? pl.update(dt, this.military.heliInput(this.input)) : pl.update(dt, this.input);
    p.teleport(pl.position.x, pl.position.y - 8, pl.position.z, p.heading);
    p.char.root.visible = false;
    // chase camera (the military aircraft have their own aimable camera)
    if (pl.kind === 'plane') {
      const cam = this.engine.camera, f = pl.forward;
      const flat = new THREE.Vector3(f.x, 0, f.z).normalize();
      const want = pl.position.clone().addScaledVector(flat, -52).add(new THREE.Vector3(0, 11 - f.y * 30, 0));
      this._planeCam = this._planeCam ? this._planeCam.lerp(want, Math.min(1, dt * 4)) : want;
      cam.position.copy(this._planeCam);
      cam.lookAt(pl.position.clone().addScaledVector(f, 25));
    } else this.military.aircraftCamera(dt, pl, this.input);
    if (pl.landed) {
      const where = pl.landed; pl.landed = false;
      if (pl.kind === 'plane' && where === 'field') { this.addMoney(2000); this.hud.big('Gelandet!', 'passed', 'Port Solana International · +$2.000', 3000); this.audio.play('mission'); }
      else this.hud.big('Gelandet!', 'passed', where === 'field' ? 'Sauber aufgesetzt' : 'Außenlandung – mit S + Vollgas wieder starten', 2600);
    }
    if (pl.kind === 'heli') this.hud.hint(st.rotor < 0.85 ? `Rotor läuft an … ${Math.round(st.rotor * 100)}% · <kbd>F</kbd> Aussteigen`
      : `${st.kmh} km/h · Höhe ${st.alt} m · ${this._heliKeys()} · Klick/SCHUSS Bordkanone · <kbd>F</kbd> ${st.ground ? 'Aussteigen' : 'Absprung'}`);
    else this.hud.hint(st.ground ? `${st.kmh} km/h · Am Boden · Schub ${st.thr}% · Lenken links/rechts · BREMSE bremsen · S + Vollgas = Start${st.kmh < 30 ? ' · <kbd>F</kbd> Aussteigen' : ''}`
      : `${st.kmh} km/h · Höhe ${st.alt} m · Schub ${st.thr}%${st.kmh < (pl.kind === 'jet' ? 150 : 200) ? ' · <b style="color:#ff6b6b">STRÖMUNGSABRISS</b>' : ''}${pl.kind === 'jet' ? ' · Klick/SCHUSS Bordkanone' : ''} · <kbd>F</kbd> Absprung`);
    // the F press that boarded the aircraft must not also get the player straight out again
    const boarded = this._boardLock; this._boardLock = false;
    if (!boarded && this.input.action('enter')) {
      if (pl.onGround && pl.speed < 8) {
        // get out on the ground: the aircraft stays parked and can be boarded again
        this.plane = null; this.freezeControls = false; this._planeCam = null;
        if (pl.home) pl.home.parkAircraft(pl); else this.parkedPlane = pl;
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(pl.quaternion).setY(0).normalize();
        p.teleport(pl.position.x + side.x * (pl.exitSide || 9), (pl.groundY ?? 0) + 0.2, pl.position.z + side.z * (pl.exitSide || 9), p.heading); p.char.root.visible = true;
        this.audio.play('door'); return;
      }
      if (!pl.onGround) { this._leavePlane(true); return; }
    }
    if (pl.crashed) {
      const at = pl.position.clone();
      this.audio.play('crash', { strength: 1 });
      if (pl.kind !== 'plane') this.grenades.explode(at.clone().setY(Math.max(at.y, (pl.groundY ?? 0) + 0.5)), false);
      for (let i = 0; i < 40; i++) this.smoke?.emit?.(at.x + (Math.random() - 0.5) * 20, Math.max(at.y, 1) + Math.random() * 6, at.z + (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 6, 3 + Math.random() * 5, (Math.random() - 0.5) * 6, 4 + Math.random() * 3, 6 + Math.random() * 6, 0.25);
      this._leavePlane(false);
      this.onPlayerDeath('crash');
    }
  }
  /** Jump out (with parachute) or remove the plane after a crash. */
  _leavePlane(jump) {
    const pl = this.plane, p = this.player; if (!pl) return;
    this.plane = null; this.freezeControls = false; this._planeCam = null;
    if (pl.home) pl.home.lostAircraft(pl); else pl.dispose();
    if (jump) {
      p.teleport(pl.position.x, pl.position.y - 10, pl.position.z, p.heading);
      p.parachute = true; p.char.root.visible = true;
      this.cameraRig.yaw = Math.atan2(pl.forward.x, pl.forward.z);
      this.hud.notify('Fallschirm offen – lande mit WASD');
    }
  }

  /** Back to the spawn point (Ocean Drive). */
  respawnAtSpawn() {
    const p = this.player;
    if (p.vehicle) this.exitVehicle(true);
    if (p.ragdoll) { p.ragdoll.dispose(); p.ragdoll = null; p.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); }); p.anim.current = null; }
    p.dead = false; p.knockTimer = 0;
    p.teleport(SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.heading);
    this.cameraRig.yaw = SPAWN.heading;
    this.police.clear();
    this.menu.showPause(false); this.resume();
    this.hud.notify('Zurück am Spawnpunkt.');
  }

  pause() { if (this.mode !== 'playing') return; this.mode = 'paused'; this.menu.showPause(true); this.input.unlock(); this.touch?.show(false); }
  resume() { this.menu.showPause(false); this.mode = 'playing'; this.input.lock(); this.touch?.show(true); }
  quitToMenu() { this.save(false); this.menu.showPause(false); this.toMenu(); this.savedGame = null; }

  /** Last save when the tab/window is closed or hidden (mobile browsers may kill hidden tabs). */
  _saveOnExit() { if (this.mode === 'playing' || this.mode === 'paused') this.api.saveOnExit(this._saveData(), this.server); }

  /** Height to stand at below a point: the ground (or the sea surface) when the point is in the air, else y. */
  _landY(x, y, z) {
    const h = this.physics.raycast({ x, y: y + 1, z }, { x: 0, y: -1, z: 0 }, 4000, groups(0xffff, GROUP.STATIC));
    const ty = Math.max(h ? h.point.y : -Infinity, SEA_LEVEL);
    return y - ty > 1.2 ? ty : y;
  }

  _saveData() {
    const p = this.player, v = p.vehicle;
    // never save a position in the air or inside a house (the flat is only built while you are in it)
    let pos = this.plane || p.parachute ? SPAWN : v ? v.position : this.houses?.savePosition() || p.position;
    if (pos === p.position && !p.seat) pos = { x: pos.x, y: this._landY(pos.x, pos.y, pos.z), z: pos.z }; // flying / mid-jump: the ground below
    const heading = v ? Math.atan2(v.forward().x, v.forward().z) : p.heading;
    return {
      ...this.state, hour: this.sky.hour, position: { x: pos.x, y: Math.max(pos.y, 0.2), z: pos.z, heading }, character: this.settings.get('character'),
      // the car the player sits in (type + colour) is restored when re-joining
      vehicle: v && v.type !== 'tank' ? { type: v.type, color: typeof v.color === 'number' ? v.color : null } : null, // tanks stay at the base
      health: Math.round(p.dead ? 100 : p.health), armor: Math.round(p.armor), ...this.combat.saveData(),
    };
  }
  async save(manual) {
    const where = await this.api.saveGame(this._saveData(), this.server);
    if (manual) this.hud.notify(where === 'cloud' ? (this.server ? 'Spielstand auf <b>' + this.mp.serverName + '</b> gespeichert.' : 'Spiel in der Cloud gespeichert (Cloudflare D1).') : 'Spiel lokal gespeichert.');
  }

  /** Earnings are multiplied by an admin money boost (×2 … ×10); costs and admin transfers (raw) are not. */
  addMoney(n, raw = false) { if (n > 0 && !raw) n = Math.round(n * this.adminFx.boost.money); this.state.money = Math.max(0, this.state.money + n); }

  repaint(v) {
    const c = PAINTS[Math.floor(this.r() * PAINTS.length)];
    if (v.model.paint) v.model.paint.color.set(c);
    v.phys.health = 1000; v.phys.engineOn = true;
  }

  // ------------------------------------------------------------------ events
  onPedestrianHit(ped, v) {
    this.audio.play('thud');
    if (v === this.player.vehicle) {
      this.state.stats.pedsHit = (this.state.stats.pedsHit || 0) + 1;
      if (this.r() < 0.6 || this.police.wanted > 0) this.police.report(1, 'Fahrerflucht');
    }
  }

  onPlayerDeath(cause) {
    if (this.player.dead) return;
    this.player.dead = true;
    if (!this.player.ragdoll && !this.player.vehicle) this.player.ragdoll = new Ragdoll(this.physics, this.player.char);
    const killer = cause === 'player' ? this.combat.killer() : null;
    this.hud.big('Wasted', 'wasted', killer ? 'Erledigt von ' + killer.name.replace(/</g, '&lt;') : cause === 'fall' ? 'Sturz aus großer Höhe' : cause === 'admin' ? 'Von einem Admin erledigt' : cause === 'police' ? 'Von der Polizei niedergeschossen' : '', 4000);
    this.mp?.sendDied(killer?.id);
    this.audio.play('wasted');
    this.engine.finish.uniforms.wasted.value = 1;
    this.police.clear(); this.military.onPlayerDown(); this.missions.active && this.missions.fail('Du bist gestorben.');
    const home = this.houses.homeSpawn(this.player.position);
    setTimeout(() => (home ? this._respawn(home, `Du wachst zu Hause auf · <b>${home.name}</b>`, 0) : this._respawn(HOSPITAL, 'Port Solana General Hospital · Behandlungskosten −$200', 200)), 4200);
  }

  onBusted() {
    this.hud.big('Busted', 'wasted', 'Festgenommen · −$400', 3500);
    this.audio.play('wasted');
    this.engine.finish.uniforms.wasted.value = 0.8;
    if (this.player.vehicle) this.exitVehicle(true);
    this.missions.active && this.missions.fail('Du wurdest festgenommen.');
    this.police.clear(); this.military.onPlayerDown();
    setTimeout(() => this._respawn(POLICE_HQ, 'Polizeirevier Downtown · Kaution −$400', 400), 3200);
  }

  _respawn(where, text, cost) {
    const p = this.player;
    if (p.ragdoll) { p.ragdoll.dispose(); p.ragdoll = null; p.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); }); p.anim.current = null; }
    if (p.vehicle) this.exitVehicle(true);
    p.dead = false; p.health = 100; p.knockTimer = 0;
    p.teleport(where.x, where.y + 0.2, where.z, 0);
    this.addMoney(-cost);
    this.engine.finish.uniforms.wasted.value = 0;
    this.hud.notify(text);
  }

  // ------------------------------------------------------------------ vehicles
  nearestEnterable() {
    const p = this.player.position;
    let best = null, bd = 4.2;
    for (const v of this.allVehicles()) {
      if (v.police && this.police.wanted > 0) continue;
      const d = v.position.distanceTo(p);
      if (d < bd && !v.sunk && !v.wrecked && !v.phys.isUpsideDown()) { bd = d; best = v; }
    }
    return best;
  }

  enterVehicle(v) {
    const p = this.player;
    if (v.isTraffic) {
      this.traffic.detach(v); this.registerVehicle(v);
      // carjacking: the driver jumps out and flees
      this.hud.notify('Du hast ein Auto geklaut!');
      if (this.r() < 0.35 || this.police.seesPlayer()) this.police.report(1, 'Autodiebstahl');
      const f = v.forward(); this.peds.panicAt(v.position.clone().addScaledVector(f, 0), 20);
    }
    if (v.police) { const i = this.police.cars.indexOf(v); if (i >= 0) this.police.cars.splice(i, 1); v.police = null; this.police.report(2, 'Polizeiauto gestohlen'); }
    v.parked = false; v.driver = 'player'; v.phys.body.wakeUp(); v.phys.body.enableCcd(true);
    p.vehicle = v; p.park();
    this.audio.play('door');
    this.cameraRig.yaw = Math.atan2(v.forward().x, v.forward().z);
    this.cameraRig.idleLook = 2;
    if (this.cameraRig.firstPerson && v.spec?.halfExtents) this.cameraRig.carDistMode = 2; // ego view on foot: the driver's view in the car
    this.radioOn = true; this.hud.radio(this.audio.radio?.name || 'NEON FM 88.3');
  }

  /** A car in the water is wrecked: engine dies, it sinks to the bottom and stays there; the driver has to swim. */
  _sinkVehicle(v) {
    const b = v.phys.body;
    if (!v.sunk) {
      v.sunk = true; v.phys.health = 0; v.phys.engineOn = false; v.lightsOn = false; v.siren = false;
      v.setInput(0, 0, 0, 0);
      b.setLinearDamping(2.5); b.setAngularDamping(3);
      if (this.player.vehicle === v) {
        this.exitVehicle(true);
        this.player.teleport(v.position.x, SEA_LEVEL - 1.2, v.position.z, this.player.heading);
        this.hud.notify('<b>Dein Auto ist im Wasser versunken</b> und kaputt – schwimm an Land!');
        this.audio.play('crash', { strength: 0.6 });
      }
      return;
    }
    // rests on the bottom (max. ~3.5 m below the surface where there is no sea floor)
    if (!v.resting && (v.position.y < SEA_LEVEL - 3.5 || b.linvel().y > -0.05 && v.position.y < SEA_LEVEL - 1.2)) {
      v.resting = true; b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      b.setBodyType(RAPIER.RigidBodyType.Fixed, true);
    }
  }

  // ------------------------------------------------------------------ carjacking
  /** Stealing a car with a driver: walk to the door, door opens, driver is pulled out, get in, door closes. */
  /** A thin door panel in the car's paint, hinged at the front edge of the driver door. */
  _makeDoor(v) {
    const paint = v.model.paint || new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.4, roughness: 0.4 });
    const s = v.spec, L = Math.min(1.2, s.halfExtents[2] * 0.5), H = s.halfExtents[1] * 1.45;
    const geo = new THREE.BoxGeometry(0.05, H, L); geo.translate(0, 0, -L / 2);
    const door = new THREE.Mesh(geo, paint); door.castShadow = true;
    door.position.set(s.halfExtents[0] + 0.03, s.halfExtents[1] * 0.05, s.wheelBase / 2 - s.wheelRadius - 0.1);
    door.userData.len = L; v.root.add(door);
    return door;
  }

  /** Door opens and closes again (getting out). */
  _swingDoor(v) { (this._doors || (this._doors = [])).push({ door: this._makeDoor(v), t: 0 }); }
  _updateDoors(dt) {
    if (!this._doors?.length) return;
    for (const d of [...this._doors]) {
      d.t += dt; const open = d.t < 0.3 ? d.t / 0.3 : d.t < 0.55 ? 1 : Math.max(0, 1 - (d.t - 0.55) / 0.3);
      d.door.rotation.y = -1.15 * open * (2 - open);
      if (d.t > 0.9) { d.door.removeFromParent(); d.door.geometry.dispose(); this._doors.splice(this._doors.indexOf(d), 1); }
    }
  }

  /** Getting into a car: walk to the door, door opens, (driver thrown out when stealing), sit down, door closes. */
  _startCarjack(v, withDriver = true) {
    if (v.isTraffic) { this.traffic.detach(v); this.registerVehicle(v); v.isTraffic = false; }
    v.setInput(0, 1, 0, 1);
    // the car stops for the scene (traffic cars keep rolling otherwise)
    v.phys.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.phys.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    const door = this._makeDoor(v);
    this._jack = { v, door, t: 0, pulled: !withDriver, entered: false };
    this.freezeControls = true;
    if (withDriver) this.peds.panicAt(v.position.clone(), 20);
  }

  _updateCarjack(dt) {
    const j = this._jack, v = j.v, p = this.player;
    j.t += dt;
    if (!j.entered) { v.setInput(0, 1, 0, 1); const lv = v.phys.body.linvel(); v.phys.body.setLinvel({ x: lv.x * 0.5, y: lv.y, z: lv.z * 0.5 }, true); }
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quaternion); side.y = 0; side.normalize();
    const fwd = v.forward(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
    // stand next to the middle of the (closed) door
    j.door.updateMatrixWorld(true);
    const doorPt = new THREE.Vector3(0, 0, 0).applyMatrix4(j.door.matrixWorld).addScaledVector(fwd, -j.door.userData.len / 2).addScaledVector(side, 0.85);
    // door: opens (0-0.5 s), stays open, closes after the player sat down (1.25-1.6 s)
    const open = j.t < 0.5 ? j.t / 0.5 : j.t < 1.25 ? 1 : Math.max(0, 1 - (j.t - 1.25) / 0.35);
    j.door.rotation.y = -1.15 * open * (2 - open);
    if (!j.entered) {
      // walk to the door and face the car
      const k = Math.min(1, dt * 8);
      p.teleport(p.position.x + (doorPt.x - p.position.x) * k, Math.max(p.position.y, v.position.y - 0.6), p.position.z + (doorPt.z - p.position.z) * k, Math.atan2(-side.x, -side.z));
    }
    if (!j.pulled && j.t > 0.55) {
      // grab and throw the driver out
      j.pulled = true;
      this.combat.punchT = 0; this.combat.punchHit = true;
      // the driver appears in the door opening and is thrown out backwards along the car (away from the player)
      const ped = this.peds.spawnAt(doorPt.x - side.x * 0.7, Math.max(0, v.position.y - 0.7), doorPt.z - side.z * 0.7, Math.atan2(side.x, side.z));
      if (ped) {
        const push = side.clone().multiplyScalar(0.7).addScaledVector(fwd, -1).normalize();
        this.peds.knockDown(ped, { body: { linvel: () => ({ x: push.x * 6, y: 0, z: push.z * 6 }) }, speed: 4, position: v.position, forward: () => fwd });
      }
      this.audio.play('punch');
      this.hud.notify('Du hast ein Auto geklaut!');
      if (this.r() < 0.5 || this.police.seesPlayer()) this.police.report(1, 'Autodiebstahl');
    }
    if (!j.entered && j.t > 1.15) { j.entered = true; this.freezeControls = false; this.enterVehicle(v); this.freezeControls = true; }
    if (j.t > 1.65) { j.door.removeFromParent(); j.door.geometry.dispose(); this._jack = null; this.freezeControls = false; }
  }

  exitVehicle(force = false) {
    const p = this.player, v = p.vehicle; if (!v) return;
    const fast = v.speed > 9;
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quaternion); left.y = 0; left.normalize();
    const exitPos = v.position.clone().addScaledVector(left, v.spec.halfExtents[0] + 0.9);
    exitPos.y = Math.max(exitPos.y, 0) + 0.2;
    p.vehicle = null; v.driver = null; if (!v.police) v.phys.body.enableCcd(false);
    v.setInput(0, fast ? 0 : 0.3, 0, fast ? 0 : 1);
    p.teleport(exitPos.x, exitPos.y - 0.4, exitPos.z, Math.atan2(v.forward().x, v.forward().z));
    p.char.root.visible = true;
    this.audio.play('door');
    if (!fast) this._swingDoor(v);
    if (fast && !force) {
      // bail out: tumble as a ragdoll
      const lv = v.body.linvel();
      p.char.root.position.copy(exitPos); p.char.root.updateMatrixWorld(true);
      p.ragdoll = new Ragdoll(this.physics, p.char, { x: lv.x * 0.8, y: 2, z: lv.z * 0.8 });
      p.knockTimer = 3.5; p.damage(Math.min(40, v.speed * 1.2), 'bail');
    }
  }

  // ------------------------------------------------------------------ loop
  /** Debug / console helper: force weather. */
  setRain(on) { this._raining = on; this._rainT = on ? 120 : 600; }

  update(dt) {
    const e = this.engine;
    dt = Math.min(dt, 1 / 20);
    if (this.mode === 'menu') { this._updateMenu(dt); return; }
    if (this.mode === 'loading') return;
    const paused = this.mode === 'paused';
    const input = this.input;
    if (!paused) {
      if (input.action('pause') && !this.mapOpen) { this.pause(); input.endFrame(); return; }
      if (input.action('map')) { this.mapOpen = this.hud.toggleMap(); }
      else if (this.mapOpen && input.action('pause')) { this.mapOpen = this.hud.toggleMap(false); }
      // time of day
      if (this.worldClock && this.server && this.mp.status === 'online') {
        // same time for everybody on the server: follow the server clock (1 h = 2 min)
        const c = this.worldClock, want = ((c.hour + (Date.now() + c.offset - c.t0) / 120000) % 24 + 24) % 24;
        let d = want - this.sky.hour; if (d > 12) d -= 24; if (d < -12) d += 24;
        if (Math.abs(d) > 0.5) this.sky.setHour(want); else this.sky.advance(d);
      } else this.sky.advance(dt * this.settings.get('timeScale') / 120);
      if (!this.dialogue.open) this._playerControls(dt);
      this.combat.update(dt, input);
      // physics (fixed step)
      const vehicles = this.allVehicles();
      this.physics.step(dt, (fdt) => {
        for (const v of vehicles) v.physicsStep(fdt);
        this.player.physicsStep(fdt, this.freezeControls || this.dialogue.open ? { moveAxis: () => ({ x: 0, y: 0 }), action: () => false } : input, this.cameraRig.facingYaw);
      });
      const camP = this.engine.camera.position;
      for (const v of vehicles) { v.sync(); v.update(dt, this.sky.nightFactor); v.lod(camP); if ((v.position.y < SEA_LEVEL - 0.7 && !this.grenades.inCrater(v.position.x, v.position.z)) || v.sunk) this._sinkVehicle(v); }
      this.vehicles.updateFarWheels(vehicles);
      this._streamParked(dt);
      this._effects(dt, vehicles);
      this.traffic.update(dt);
      this.police.update(dt);
      this.cops.update(dt);
      if (this._jack) this._updateCarjack(dt);
      this._updateDoors(dt);
      this.grenades.update(dt);
      this.adminFx.update(dt);
      this.military.update(dt);
      this.subs.update(dt);
      this.peds.update(dt);
      this.peds.checkVehicleHits(this.mp.remotes.size ? [...this.allVehicles(), ...this.mp.vehicles()] : this.allVehicles());
      this.mp.update(dt);
      // tablets/phones: images nothing has shown for a while leave the GPU (clock runs only while playing)
      this._liveMark();
      if (this.settings.mobile && (this._trimClock = (this._trimClock || 0) + dt) - (this._trimLast || 0) > 3) { this._trimLast = this._trimClock; this.assets.gpuTrim(this._trimClock, this.engine.scene, this.military?.nearBase ? 5 : 30); }
      this._checkPlayerHit();
      this.player.update(dt);
      if (this.player.ragdoll) this._updatePlayerRagdoll(dt);
      this.missions.update(dt);
      this.dialogue.update(dt);
      this.shops.update(dt);
      this.houses.update(dt);
      // tuning bought at Coast Customs works in whatever car the player drives
      const tv = this.player.vehicle;
      if (this._tunedV && this._tunedV !== tv) { this._tunedV.phys.tune = null; this._tunedV.phys.boost = 1; }
      if (tv) { tv.phys.tune = this.shops.tune; tv.phys.boost = this.adminFx.boost.car; this._tunedV = tv; }
      if (this.plane) { this.cameraRig.releaseHead(this.player); this._updatePlane(dt); } else this.cameraRig.update(dt, input, this.player);
      this.hud.update(dt);
      this._hints();
      this._dynamicLights(dt);
      this._audio(dt);
      // autosave
      if (performance.now() - this.lastSave > (this.server ? 20000 : 60000)) { this.lastSave = performance.now(); this.save(false); } // on a server every 20 s
      // stats
      if (this.player.vehicle) this.state.stats.distance += this.player.vehicle.speed * dt;
    } else {
      this.hud.update(0);
    }
    this.sky.update(dt, e.camera); e.applySky(this.sky);
    // under water: dense blue-green haze
    const underwater = e.camera.position.y < SEA_LEVEL - 0.08 && !this.grenades.inCrater(e.camera.position.x, e.camera.position.z);
    if (underwater) { e.scene.fog.color.setRGB(0.03, 0.17, 0.2); e.scene.fog.density = 0.075; }
    // deeper down (diving, submarine) the sky is no longer visible through the water: only the blue-green haze
    const deep = underwater && e.camera.position.y < SEA_LEVEL - 1.5;
    this.sky.dome.visible = !deep;
    e.scene.background = deep ? (this._uwBg || (this._uwBg = new THREE.Color())).copy(e.scene.fog.color) : null;
    this.city.update(dt, this.sky, e.camera);
    this._wetness(dt);
    e.finish.uniforms.speedBlur.value = this.player.vehicle ? clamp((this.player.vehicle.speed - 25) / 40, 0, 1) * 0.9 : 0;
    input.endFrame();
  }

  _playerControls(dt) {
    const input = this.input, p = this.player;
    if (p.dead) return;
    if (this.adminFx.frozen) { if (input.action('chat') && this.mp.status === 'online') this.hud.openChat((t) => this.mp.sendChat(t)); return; } // frozen by an admin
    if (input.action('garage')) { this.openGarage(); return; }
    if (!this.missionHint && input.action('mission')) { const s = this.shops.target(); if (s) { this.shops.open(s); return; } }
    if (!p.vehicle && !this.missionHint && input.action('mission') && this.military.tryInteract()) return;
    if (!p.vehicle && !this.missionHint && input.action('mission')) {
      const ped = this.dialogue.target(); if (ped) { this.dialogue.start(ped); return; }
      const h = this.houses.target(); if (h) { this.houses.use(h); return; }
    }
    if (this.isAdmin) {
      if (input.action('fly')) this.toggleFly();
      if (input.action('admin')) { this.openAdmin(); return; }
    }
    if (input.action('chat') && this.mp.status === 'online') { this.hud.openChat((t) => this.mp.sendChat(t)); return; }
    if (this.plane) return;
    if (!p.vehicle && input.action('eat')) this.eating.tryEat(); // packed food from the backpack (the only way to heal) // flying the jumbo jet: handled in _updatePlane
    if (!p.vehicle && input.action('camera')) this.hud.notify(this.cameraRig.toggleFirstPerson() ? '<b>Ego-Perspektive</b> · <kbd>V</kbd> zurück zur Schulteransicht' : '<b>Schulteransicht</b>', 1600);
    if (this.parkedPlane && !p.vehicle && p.position.distanceTo(this.parkedPlane.position) < 22 && input.action('enter')) {
      this.plane = this.parkedPlane; this.parkedPlane = null; this.freezeControls = true; this._boardLock = true; this.audio.play('door'); return;
    }
    if (!p.vehicle && input.action('enter') && (this.military.tryBoard() || this.subs.tryBoard())) { this._boardLock = true; return; }
    if (input.action('enter')) {
      if (p.vehicle) this.exitVehicle();
      else if (!p.ragdoll && !this._jack) { const v = this.nearestEnterable(); if (v) { if (v.speed < 6) this._startCarjack(v, v.isTraffic); else this.enterVehicle(v); } }
    }
    const v = p.vehicle;
    if (v) {
      const d = this.freezeControls ? { throttle: 0, brake: 0, steer: 0, handbrake: 1 } : input.driveAxes();
      v.setInput(d.throttle, d.brake, d.steer, d.handbrake);
      const horn = input.action('horn'); // one honk per press (holding the key does not repeat it)
      if (horn && !this._hornHeld && !this._hornT) { this.audio.play('horn'); this._hornT = 0.5; this.peds.panicAt(v.position, 12); }
      this._hornHeld = horn;
      this._hornT = Math.max(0, (this._hornT || 0) - dt);
      if (input.action('camera')) this.cameraRig.cycleView();
      if (input.action('lights')) v.lightsOn = !v.lightsOn;
      if (input.action('siren') && v.type === 'police') v.siren = !v.siren;
      if (input.action('radio')) this.hud.radio(this.audio.radio?.next() || '');
      if (input.action('reset') && v.speed < 3) {
        const f = v.forward(); v.phys.reset(v.position.x, v.position.y + 1.2, v.position.z, Math.atan2(f.x, f.z));
      }
    }
  }

  /** Tyre smoke while sliding and engine smoke on damaged cars. */
  _effects(dt, vehicles) {
    const cam = this.engine.camera.position, wp = new THREE.Vector3();
    for (const v of vehicles) {
      if (!v.root.visible || v.position.distanceToSquared(cam) > 130 * 130) continue;
      const ph = v.phys;
      if (v.speed > 2.5) for (let i = 0; i < 4; i++) {
        const sl = ph.slip[i];
        if (sl > 0.45 && Math.random() < (sl - 0.35) * dt * 40) {
          v.wheels[i].getWorldPosition(wp);
          this.smoke.emit(wp.x, wp.y - v.spec.wheelRadius * 0.6, wp.z, (Math.random() - 0.5) * 1.2, 0.4, (Math.random() - 0.5) * 1.2, 1.6 + Math.random(), 0.9, 0.9);
        }
      }
      if (ph.health < 350 && Math.random() < dt * (ph.health < 150 ? 22 : 10)) {
        const f = v.forward(wp); const p = v.position.clone().addScaledVector(f, v.spec.halfExtents[2] * 0.7); p.y += v.spec.halfExtents[1] + 0.3;
        this.smoke.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 0.4, 1.2, (Math.random() - 0.5) * 0.4, 2.2, 0.6, ph.health < 150 ? 0.18 : 0.55);
      }
    }
    const sk = this.sky;
    this._smokeLight.copy(sk.fogColor).multiplyScalar(1.1).add(new THREE.Color().copy(sk.lightColor).multiplyScalar(Math.min(1, sk.lightIntensity * 0.06)));
    this.smoke.update(dt, this._smokeLight);
  }

  _checkPlayerHit() {
    const p = this.player; if (p.vehicle || p.ragdoll || p.dead) return;
    for (const v of this.allVehicles()) {
      if (v.speed < 4) continue;
      const dx = p.position.x - v.position.x, dz = p.position.z - v.position.z;
      if (dx * dx + dz * dz > 30) continue;
      const f = v.forward(new THREE.Vector3());
      const along = dx * f.x + dz * f.z, lat = dx * -f.z + dz * f.x;
      if (Math.abs(along) < v.spec.halfExtents[2] + 0.35 && Math.abs(lat) < v.spec.halfExtents[0] + 0.3) {
        const lv = v.body.linvel();
        p.char.root.updateMatrixWorld(true);
        p.ragdoll = new Ragdoll(this.physics, p.char, { x: lv.x, y: 2 + v.speed * 0.2, z: lv.z });
        p.knockTimer = 4; this.audio.play('thud');
        p.damage(Math.min(95, v.speed * v.spec.mass / 900), 'car');
        break;
      }
    }
  }

  _updatePlayerRagdoll(dt) {
    const p = this.player;
    p.ragdoll.update(dt);
    const pel = p.ragdoll.pelvisPosition;
    p.position.set(pel.x, pel.y - 0.9, pel.z);
    if (!p.dead && p.knockTimer <= 0 && p.ragdoll.speed < 0.6) {
      p.ragdoll.dispose(); p.ragdoll = null;
      p.char.mesh.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
      p.anim.current = null;
      p.teleport(pel.x, Math.max(pel.y - 0.6, 0.2), pel.z, p.heading);
    }
  }

  _hints() {
    const p = this.player;
    if (this.plane) return;
    if (this.dialogue.open) { this.hud.hint(null); return; }
    let hint = this.missionHint;
    if (!hint && !p.dead) { const s = this.shops.target(); if (s) hint = this.shops.hint(s); }
    if (!hint && !p.vehicle && !p.ragdoll) {
      const v = this.nearestEnterable();
      if (v) hint = `<kbd>F</kbd> ${v.isTraffic ? 'Auto klauen' : 'Einsteigen'} · <b>${v.spec.name}</b>`;
    }
    if (!hint && p.vehicle?.phys.isUpsideDown() && p.vehicle.speed < 2) hint = '<kbd>R</kbd> Auto aufrichten';
    if (!hint && !p.vehicle && this.parkedPlane && p.position.distanceTo(this.parkedPlane.position) < 22) hint = '<kbd>F</kbd> Einsteigen · <b>Jumbojet</b>';
    if (!hint && !p.dead) hint = this.military.hint();
    if (!hint && !p.dead) hint = this.subs.hint();
    if (!hint && !p.vehicle && !p.dead) { const ped = this.dialogue.target(); if (ped) hint = this.dialogue.hint(ped); }
    if (!hint && !p.vehicle && !p.dead) { const h = this.houses.target(); if (h) hint = this.houses.hint(h); }
    this.hud.hint(hint);
  }

  _dynamicLights(dt) {
    const night = this.sky.nightFactor;
    // inside a house: the light pool sits in the flat's lamps (warm room light, on day and night)
    const inner = this.houses?.lamps;
    if (inner) {
      for (let k = 0; k < this.lampLights.length; k++) {
        const l = this.lampLights[k], s = inner[k];
        if (!s) { l.intensity = 0; continue; }
        l.position.set(s.x, s.y, s.z); l.intensity = 6 + night * 10;
      }
      this._lampT = 0;
    }
    const cam = this.engine.camera.position;
    const lamps = this.city.streetLights.lights;
    if (inner) { /* lamps placed above */ } else if (night > 0.05) {
      // nearest lamps (cheap partial sort every few frames)
      this._lampT = (this._lampT || 0) - dt;
      if (this._lampT <= 0) {
        this._lampT = 0.3;
        // spatial grid lookup + fixed-size insertion (no per-frame garbage, no full sort)
        if (!this._lampGrid) {
          this._lampGrid = new Map();
          lamps.forEach((l, i) => { const k = Math.floor(l.x / 60) + ',' + Math.floor(l.z / 60); if (!this._lampGrid.has(k)) this._lampGrid.set(k, []); this._lampGrid.get(k).push(i); });
          this._nearIdx = new Int32Array(this.lampLights.length).fill(-1); this._nearD = new Float64Array(this.lampLights.length);
        }
        const N = this.lampLights.length, idx = this._nearIdx, dd = this._nearD;
        idx.fill(-1); dd.fill(Infinity);
        const cx = Math.floor(cam.x / 60), cz = Math.floor(cam.z / 60);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const cell = this._lampGrid.get(gx + ',' + gz); if (!cell) continue;
          for (const i of cell) {
            if (lamps[i].off) continue; // knocked over by an explosion
            const d = lamps[i].distanceToSquared(cam);
            if (d >= dd[N - 1]) continue;
            let k = N - 1; while (k > 0 && dd[k - 1] > d) { dd[k] = dd[k - 1]; idx[k] = idx[k - 1]; k--; }
            dd[k] = d; idx[k] = i;
          }
        }
      }
      for (let k = 0; k < this.lampLights.length; k++) {
        const l = this.lampLights[k], i = this._nearIdx ? this._nearIdx[k] : -1;
        if (i < 0) { l.intensity = 0; continue; }
        l.position.copy(lamps[i]); l.intensity = night * 45;
      }
    } else this.lampLights.forEach((l) => { l.intensity = 0; });
    const v = this.player.vehicle;
    const on = v && (v.lightsOn || night > 0.4);
    if (v && on) {
      const q = v.quaternion, p = v.position, hz = v.spec.halfExtents[2];
      const l = this.headL;
      l.position.copy(new THREE.Vector3(0, 0.1, hz).applyQuaternion(q).add(p));
      l.target.position.copy(new THREE.Vector3(0, -1.2, hz + 22).applyQuaternion(q).add(p));
      l.intensity = 200;
    } else { this.headL.intensity = 0; }
    // siren light of the nearest police car
    let nearest = null, nd = 70;
    for (const c of this.police.cars) { const d = c.position.distanceTo(cam); if (c.siren && d < nd) { nd = d; nearest = c; } }
    for (const c of this.mp?.policeCars?.() || []) { const d = c.position.distanceTo(cam); if (c.siren && d < nd) { nd = d; nearest = c; } } // other players' pursuits
    if (v?.siren) nearest = v;
    this.sirenLight.distance = 30;
    if (this.grenades?.applyFlash(this.sirenLight)) { this._sirenVol = nearest ? clamp(1 - nd / 70, 0, 1) : 0; } // explosion light has priority
    else if (nearest) {
      const ph = Math.floor(this.engine.time * 6) % 2;
      this.sirenLight.color.setRGB(ph ? 1 : 0.05, 0.05, ph ? 0.05 : 1);
      this.sirenLight.position.copy(nearest.position).add(new THREE.Vector3(0, 2.2, 0));
      this.sirenLight.intensity = 25 + night * 70;
      this._sirenVol = clamp(1 - nd / 70, 0, 1);
    } else { this.sirenLight.intensity = 0; this._sirenVol = 0; }
  }

  _audio(dt) {
    const p = this.player.position;
    const beach = clamp(1 - (BEACH.shoreX - p.x) / 140, 0, 1);
    this.audio.update(dt, { vehicle: this.player.vehicle, night: this.sky.nightFactor, beachAmount: beach, cityAmount: 1 - beach * 0.6, sirenVolume: this._sirenVol || 0, radioOn: !!this.player.vehicle && this.radioOn });
  }

  /** Occasional tropical showers drive road wetness. */
  _wetness(dt) {
    this._rainT = (this._rainT ?? 200) - dt * (this.settings.get('timeScale') || 0.0001);
    if (this._rainT <= 0 && !(this.server && this.worldClock)) { this._raining = !this._raining; this._rainT = this._raining ? 60 + this.r() * 80 : 300 + this.r() * 400; }
    const target = this._raining ? 1 : 0;
    atmosphere.globals.y = damp(atmosphere.globals.y, target, this._raining ? 0.08 : 0.02, dt);
    // falling rain is visible a bit before the roads are soaked; overcast light while it pours
    this._rainVis = damp(this._rainVis || 0, target, 0.3, dt);
    const rv = this._rainVis;
    this.sky.overcast = rv * 0.75;
    const e = this.engine;
    this.rain.update(dt, e.camera, this.houses?.inside ? 0 : rv, 0.3 + (1 - this.sky.nightFactor) * 0.7); // no rain indoors
    e.scene.fog.density *= 1 + rv * 2.2;
    e.renderer.toneMappingExposure *= 1 - rv * 0.15;
    e.csm.lights.forEach((l) => { l.intensity *= 1 - rv * 0.7; });
    e.scene.environmentIntensity *= 1 - rv * 0.25;
  }

  blips() {
    const out = this.missions.blips();
    for (const b of this.shops.blips()) out.push(b);
    for (const b of this.houses.blips()) out.push(b);
    for (const b of this.mp.blips()) out.push(b);
    for (const b of this.military.blips()) out.push(b);
    for (const b of this.subs.blips()) out.push(b);
    for (const c of this.police.cars) out.push({ x: c.position.x, z: c.position.z, color: Math.floor(this.engine.time * 4) % 2 ? '#e33' : '#36f', size: 5, edge: this.police.wanted > 0 });
    for (const b of this.cops.blips()) out.push(b);
    if (this.player.vehicle) return out;
    return out;
  }

  // ------------------------------------------------------------------ character preview (menu)
  /** Shows a character big on the promenade, slowly turning by itself. */
  showPreview(key) {
    const P = PREVIEW_SPOT;
    if (!this.preview) {
      this.preview = { yaw: 0.35, spin: 0, chars: {}, cur: null, t: 0 };
    }
    const pv = this.preview;
    if (pv.cur) pv.cur.c.root.visible = false;
    let e = pv.chars[key];
    if (!e) {
      const c = this.characters.create(key, { seed: 7, variation: false });
      Player.styleOutfit(c); this.engine.scene.add(c.root);
      e = pv.chars[key] = { c, anim: new AnimState(c) };
    }
    e.c.root.visible = true; e.c.root.position.set(P.x, P.y, P.z);
    e.anim.current = null; e.anim.play('agree', 0.15); pv.gestureT = 1.6; // short greeting when picked
    pv.cur = e; pv.t = 0;
    document.getElementById('menu')?.classList.add('previewing');
  }
  hidePreview() {
    if (!this.preview) return;
    for (const e of Object.values(this.preview.chars)) { e.c.root.removeFromParent(); e.c.mixer.stopAllAction(); e.c.root.traverse((o) => { if (o.isMesh) o.material.dispose?.(); }); }
    document.getElementById('menu')?.classList.remove('previewing');
    this.preview = null;
  }
  _updatePreview(dt, cam) {
    const pv = this.preview, e = pv.cur; if (!e) return;
    const P = PREVIEW_SPOT;
    pv.t += dt; pv.idle = (pv.idle || 0) + dt;
    pv.gestureT -= dt; if (pv.gestureT <= 0 && e.anim.current !== 'idle') e.anim.play('idle', 0.4);
    // slow turntable
    pv.yaw += dt * 0.4;
    e.c.root.rotation.set(0, Math.PI / 2 + pv.yaw, 0);
    e.c.mixer.update(dt);
    // camera glides in, character on the left of the screen (panel on the right)
    const k = Math.min(1, pv.t * 1.6), ease = 1 - Math.pow(1 - k, 3);
    const T = new THREE.Vector3(P.x, P.y + 0.95, P.z);
    cam.position.set(T.x + 2.6 + (1 - ease) * 6, T.y + 0.15 + (1 - ease) * 2, T.z - 0.15 - (1 - ease) * 3);
    cam.lookAt(T.x, T.y - 0.1, T.z - 0.55);
  }

  // ------------------------------------------------------------------ menu cinematic
  _updateMenu(dt) {
    // idle time in the menu: prepare the rest of the crowd (one character per frame, no downloads)
    if (this.peds.created < this.peds.capacity) this.peds._create();
    const c = this.cine; c.t += dt;
    const shots = [
      { from: [720, 18, -180], to: [600, 30, 260], look: [300, 60, -100] },
      { from: [-120, 160, 420], to: [260, 140, 280], look: [0, 90, -380] },
      { from: [560, 3, 120], to: [552, 3.5, -60], look: [470, 10, -300] },
      { from: [380, 260, -900], to: [-100, 220, -820], look: [0, 60, -300] },
    ];
    const dur = 16;
    const s = shots[Math.floor(c.t / dur) % shots.length];
    const k = (c.t % dur) / dur, ks = k * k * (3 - 2 * k);
    const cam = this.engine.camera;
    if (this.preview) { this._updatePreview(dt, cam); return; }
    cam.position.set(...s.from.map((v, i) => v + (s.to[i] - v) * ks));
    cam.lookAt(...s.look);
    this.sky.advance(dt / 120 * 0.6);
    if (this.sky.hour > 19.6) this.sky.setHour(17.6);
    // keep some traffic near the camera for life
    const p = this.player.position; p.copy(cam.position); p.y = 0;
    this._streamParked(dt);
    const vehicles = this.allVehicles();
    this.physics.step(dt, (fdt) => { for (const v of vehicles) v.physicsStep(fdt); });
    for (const v of vehicles) { v.sync(); v.update(dt, this.sky.nightFactor); v.lod(cam.position); }
    this.traffic.update(dt);
    this.peds.update(dt);
    this.sky.update(dt, cam); this.engine.applySky(this.sky);
    this.city.update(dt, this.sky, cam);
    this._dynamicLights(dt);
    this.engine.finish.uniforms.speedBlur.value = 0;
    this.input.endFrame();
  }
}
