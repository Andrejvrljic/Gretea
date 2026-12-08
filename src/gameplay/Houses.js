import * as THREE from 'three';
import { DISTRICT_NAMES } from '../world/CityLayout.js';
import { HouseInteriors, planHouse } from '../world/HouseInteriors.js';
import { Cooking } from './Cooking.js';

/*
 * Houses: every building in Port Solana can be bought (family houses, Midtown flats, art-deco flats on Ocean Drive,
 * penthouses on top of the towers, lofts in the port). Each player can own at most 10.
 *  - Walk up to any wall of a building and press E: buy it, look inside first, or go home if it is yours.
 *  - On a server the ownership is kept in the database (/api/houses): a building belongs to one player only and the
 *    server enforces the limit of 10. In single player the houses are part of the save game.
 *  - Your houses are safe places: going inside clears the police search, you can sleep there and you wake up at the
 *    nearest one after "Wasted".
 *  - Inside, E at a sofa, armchair, chair or stool sits you down, at a bed you lie down (in your own bed E again
 *    sleeps); moving or E gets you up. At the kitchen stove of your own house you cook (gameplay/Cooking.js).
 * The interiors are built by world/HouseInteriors.js, inside the real building.
 */

export const MAX_HOUSES = 10;
const SELL_BACK = 0.6; // share of the price you get back when selling
const $ = (n) => '$' + Math.round(n).toLocaleString('de-DE');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CELL = 40;
const SEAT_NAME = { sofa: 'Sofa', arm: 'Sessel', chair: 'Stuhl', stool: 'Hocker', bed: 'Bett' };

export class Houses {
  constructor(game) {
    this.game = game;
    this.interiors = new HouseInteriors(game);
    this.owners = new Map(); // lot id -> { owner, mine } (server) – single player: built from the save
    this.inside = null; // the interior the player is in
    this.busy = false;
    this._plans = new Map();
    this._syncT = 0;
    this.cooking = new Cooking(game);
    this._rc = new THREE.Raycaster();
  }

  get lots() { return this.game.city.lots || []; }
  get st() { const s = this.game.state; if (!Array.isArray(s.houses)) s.houses = []; return s; }
  /** Ownership comes from the server while playing on Neon 1/2/3 and logged in. */
  get shared() { const g = this.game; return !!(g.server && g.api?.loggedIn && g.api?.online); }

  // ------------------------------------------------------------------ lots
  _grid() {
    if (this._g) return this._g;
    const m = new Map();
    for (const l of this.lots) {
      const B = l.box || l;
      for (let gx = Math.floor((B.x0 - 2) / CELL); gx <= Math.floor((B.x1 + 2) / CELL); gx++)
        for (let gz = Math.floor((B.z0 - 2) / CELL); gz <= Math.floor((B.z1 + 2) / CELL); gz++) {
          const k = gx + ',' + gz; if (!m.has(k)) m.set(k, []); m.get(k).push(l);
        }
    }
    return (this._g = m);
  }
  lot(id) { return this.lots[id] || null; }
  plan(lot) { let p = this._plans.get(lot.id); if (!p) { p = planHouse(lot); this._plans.set(lot.id, p); } return p; }
  /** The building whose wall the player stands at (on foot, outside), or null. */
  _wallLot(pos) {
    const list = this._grid().get(Math.floor(pos.x / CELL) + ',' + Math.floor(pos.z / CELL)); if (!list) return null;
    let best = null, bd = 1.6;
    for (const l of list) {
      const B = l.box || l;
      const dx = Math.max(B.x0 - pos.x, 0, pos.x - B.x1), dz = Math.max(B.z0 - pos.z, 0, pos.z - B.z1);
      const d = Math.hypot(dx, dz);
      if (d > 0 && d < bd && pos.y > l.base - 1.5 && pos.y < l.base + 3) { bd = d; best = l; }
    }
    return best;
  }

  // ------------------------------------------------------------------ ownership
  isMine(id) { return this.shared ? !!this.owners.get(id)?.mine : this.st.houses.includes(id); }
  ownerName(id) { const o = this.owners.get(id); return o && !o.mine ? o.owner : null; }
  mine() { return this.shared ? [...this.owners].filter(([, o]) => o.mine).map(([id]) => id) : this.st.houses.slice(); }
  get count() { return this.mine().length; }

  /** Loads who owns what (server) and mirrors your own houses into the save game. */
  async sync() {
    const g = this.game;
    if (!this.shared) { this.owners.clear(); return; }
    try {
      const r = await g.api.houses(g.server);
      this.owners.clear();
      for (const h of r.houses || []) this.owners.set(h.b, { owner: h.owner, mine: !!h.mine });
      this.st.houses = this.mine();
      this._syncOk = true;
    } catch (e) { console.warn('houses', e); }
  }

  /** New game / game loaded: converts the old flats (estate agent list) into money, then syncs. */
  onStart() {
    const st = this.st, g = this.game;
    st.houses = st.houses.filter((id) => Number.isInteger(id) && this.lot(id)).slice(0, MAX_HOUSES);
    if (Array.isArray(st.homes) && st.homes.length) {
      const old = { apt: 25000, loft: 90000, villa: 300000 };
      const sum = st.homes.reduce((n, id) => n + (old[id] || 0), 0);
      st.homes = [];
      if (sum > 0) { g.addMoney(sum, true); setTimeout(() => g.hud.notify(`<b>Neu: Jedes Haus der Stadt ist kaufbar!</b><br>Deine alten Wohnungen wurden zurückgekauft: +${$(sum)}. Geh zu einem Gebäude und drück <kbd>E</kbd>.`, 12000, true), 2500); }
    }
    this._syncT = 0;
    this.sync();
  }

  // ------------------------------------------------------------------ prices and names
  price(lot) {
    const P = this.plan(lot), U = P.U, area = (U.x1 - U.x0) * (U.z1 - U.z0) * P.levels.length;
    const k = { house: lot.district === 'suburb' ? 280 : 330, midrise: 480 * (1 + (P.floorNo || 0) * 0.025), beach: 820, tower: 1100 * (1 + (P.floorNo || 0) * 0.01), industrial: 240 }[lot.kind] || 400;
    return Math.max(15000, Math.round(area * k / 500) * 500);
  }
  area(lot) { const P = this.plan(lot), U = P.U; return Math.round((U.x1 - U.x0 - 0.5) * (U.z1 - U.z0 - 0.5) * P.levels.length); }
  where(lot) {
    if (lot.district === 'suburb') return (lot.x0 + lot.x1) / 2 < -700 ? 'Palm Hills' : 'Coral Gardens';
    return DISTRICT_NAMES[lot.district] || 'Port Solana';
  }
  name(lot) {
    const P = this.plan(lot), w = this.where(lot), fl = P.floorNo ? ` · ${P.floorNo}. Etage` : '';
    switch (lot.kind) {
      case 'house': return (lot.floors === 2 ? 'Einfamilienhaus' : 'Bungalow') + ' in ' + w;
      case 'beach': return 'Art-déco-Apartment am Ocean Drive' + fl;
      case 'tower': return 'Penthouse in ' + w + fl;
      case 'industrial': return 'Loft im ' + w;
      default: return 'Stadtwohnung in ' + w + fl;
    }
  }
  /** Short description for the panel. */
  info(lot) {
    const P = this.plan(lot);
    const view = lot.kind === 'beach' ? 'Meerblick' : lot.kind === 'tower' ? 'Blick über die ganze Stadt' : lot.kind === 'industrial' ? 'Backsteinwände, Oberlichter' : lot.kind === 'house' ? (lot.floors === 2 ? '2 Etagen mit Treppe' : 'alles auf einer Etage') : 'Eckwohnung';
    return `${this.area(lot)} m² · ${view}${P.brick ? ' · Backstein' : ''}`;
  }
  /** Outside point in front of the building (street side) – respawn point and way out of upper flats. */
  street(lot) {
    const P = this.plan(lot), B = lot.box || lot, s = P.street;
    const x = s === 'e' ? B.x1 + 1.4 : s === 'w' ? B.x0 - 1.4 : (B.x0 + B.x1) / 2;
    const z = s === 'n' ? B.z1 + 1.4 : s === 's' ? B.z0 - 1.4 : (B.z0 + B.z1) / 2;
    const h = { n: 0, s: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 }[s];
    return { x, y: lot.base + 0.2, z, h };
  }
  /** Respawn at the owned house nearest to a point (after "Wasted"), or null. */
  homeSpawn(near) {
    const ids = this.mine(); if (!ids.length) return null;
    const p = near || this.game.player.position;
    let best = null, bd = Infinity;
    for (const id of ids) { const l = this.lot(id); if (!l) continue; const s = this.street(l), d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2; if (d < bd) { bd = d; best = { ...s, name: this.name(l) }; } }
    return best;
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const g = this.game;
    if (this.shared && g.mode === 'playing' && (this._syncT -= dt) <= 0) { this._syncT = 90; this.sync(); }
    this.cooking.update(dt);
    const I = this.inside; if (!I) return;
    // fell out / teleported away (admin goto, respawn …): close the flat
    const p = g.player.position, b = I.bounds;
    if (p.x < b.x0 - 3 || p.x > b.x1 + 3 || p.z < b.z0 - 3 || p.z > b.z1 + 3 || p.y < b.y0 - 3 || p.y > b.y1 + 3 || g.player.vehicle) this.leave(false);
    else {
      const k = 0.1 + g.sky.nightFactor * 0.28; // soft room light on all surfaces (brighter at night)
      if (I._k !== k) { I._k = k; for (const m of I.room) m.emissiveIntensity = k; }
    }
  }
  /** Interior lamps that take over the pool of dynamic lights while inside (Game._dynamicLights). */
  get lamps() { return this.inside ? this.inside.lamps : null; }

  // ------------------------------------------------------------------ interaction
  /** What pressing E does right now: { exit } inside at the door, { menu } elsewhere inside, { lot } at a wall. */
  target() {
    const g = this.game, p = g.player;
    if (p.dead || p.ragdoll || p.vehicle || g.plane || this.busy) return null;
    if (this.inside) {
      if (p.seat) return p.seat.lie && !this.inside.visit && !p.seat.slept ? { sleep: true } : { up: true };
      if (this.cooking.busy) return { cooking: true };
      const e = this.inside.exit, d = Math.hypot(p.position.x - e.x, p.position.z - e.z);
      if (d < 1.4 && Math.abs(p.position.y - e.y) < 1.5) return { exit: true };
      return this._furniture(p.position) || { menu: true };
    }
    const lot = this._wallLot(p.position);
    return lot ? { lot } : null;
  }
  hint(t) {
    if (t.up) return `<kbd>E</kbd> Aufstehen`;
    if (t.sleep) return '<kbd>E</kbd> Schlafen bis 8 Uhr · Bewegen: Aufstehen';
    if (t.cooking) return this.cooking.hint();
    if (t.seat) return `<kbd>E</kbd> ${t.seat.kind === 'bed' ? 'Hinlegen' : 'Hinsetzen'} · <b>${SEAT_NAME[t.seat.kind]}</b>`;
    if (t.stove) return this.inside.visit ? '<b>Herd</b> <small style="opacity:.75">· kochen kannst du in deinem eigenen Haus</small>' : `<kbd>E</kbd> Kochen <small style="opacity:.75">· Vorrat: ${this.cooking.pantryText()}</small>`;
    if (t.exit) return `<kbd>E</kbd> ${this.inside.plan.door?.kind === 'flat' ? 'Ins Treppenhaus' : this.inside.plan.core ? 'Aufzug nach unten' : 'Haus verlassen'}`;
    if (t.menu) return this.inside.visit ? '<kbd>E</kbd> Besichtigung · Kaufen / Verlassen' : '<kbd>E</kbd> Haus-Menü';
    const l = t.lot;
    if (this.isMine(l.id)) return `<kbd>E</kbd> Nach Hause · <b>${esc(this.name(l))}</b>`;
    const o = this.ownerName(l.id);
    if (o) return `<b>${esc(this.name(l))}</b> <small style="opacity:.75">gehört ${esc(o)}</small>`;
    return `<kbd>E</kbd> <b>${esc(this.name(l))}</b> · ${$(this.price(l))} <small style="opacity:.75">ansehen / kaufen</small>`;
  }
  use(t) {
    const g = this.game;
    if (t.up) { g.player.standUp(); return; }
    if (t.sleep) { g.player.seat.slept = true; g.shops.sleep(); return; }
    if (t.cooking) return;
    if (t.seat) { this.sit(t.seat); return; }
    if (t.stove) { if (this.inside.visit) g.hud.notify('Kochen kannst du nur in deinem eigenen Haus – kauf es über das Haus-Menü (<kbd>E</kbd> im Raum).'); else this.cooking.open(t.stove); return; }
    if (t.exit) { this.leave(true); return; }
    if (t.menu) { this.open({ inside: true }); return; }
    const l = t.lot;
    if (this.isMine(l.id)) { this.enter(l, false); return; }
    if (this.ownerName(l.id)) { this.game.hud.notify(`<b>${esc(this.name(l))}</b> gehört <b>${esc(this.ownerName(l.id))}</b>.`); return; }
    this.open({ lot: l });
  }

  // ------------------------------------------------------------------ furniture: sit, lie, cook
  /** Seat, bed or stove right next to the player (inside), or null. */
  _furniture(pos) {
    const I = this.inside; let best = null, bd = 0.75;
    for (const s of I.seats || []) {
      if (Math.abs(pos.y - s.y) > 1.1) continue;
      const dx = pos.x - s.x, dz = pos.z - s.z, c = Math.cos(s.ry), sn = Math.sin(s.ry);
      const a = dx * sn + dz * c, b = dx * c - dz * sn; // along the facing / along the width
      const d = Math.hypot(Math.max(Math.abs(a) - s.d / 2, 0), Math.max(Math.abs(b) - s.w / 2, 0));
      if (d < bd) { bd = d; best = { seat: s }; }
    }
    for (const s of I.stoves || []) {
      if (Math.abs(pos.y - s.y) > 1.1) continue;
      const d = Math.hypot(pos.x - s.x, pos.z - s.z) - 0.55;
      if (d < bd) { bd = d; best = { stove: s }; }
    }
    return best;
  }
  /** Height of the seat (or mattress) above the floor under x, z: first surface of the model from above. */
  _surface(s, x, z) {
    if (s.top) return s.top;
    const lim = { bed: 0.95, chair: 0.8, arm: 0.68, sofa: 0.68, stool: s.h + 0.05 }[s.kind];
    s.obj.updateMatrixWorld(true);
    this._rc.set(new THREE.Vector3(x, s.y + s.h + 0.3, z), new THREE.Vector3(0, -1, 0)); this._rc.far = s.h + 0.3;
    const hit = this._rc.intersectObject(s.obj, true).find((h) => h.point.y - s.y <= lim && h.point.y - s.y > 0.2);
    const [lo, hi, def] = { bed: [0.3, 0.8, 0.55], chair: [0.38, 0.62, 0.47], arm: [0.3, 0.55, 0.42], sofa: [0.3, 0.55, 0.43], stool: [0.35, 0.85, Math.min(s.h, 0.75)] }[s.kind];
    return hit ? Math.min(hi, Math.max(lo, hit.point.y - s.y)) : def;
  }
  /** Sit down / lie down on a piece of furniture. */
  sit(s) {
    const g = this.game, p = g.player;
    const f = { x: Math.sin(s.ry), z: Math.cos(s.ry) }, rt = { x: Math.cos(s.ry), z: -Math.sin(s.ry) };
    const dx = p.position.x - s.x, dz = p.position.z - s.z, along = dx * rt.x + dz * rt.z;
    // sofas: the cushion nearest to you; wide beds: your side of the bed
    let u = 0;
    if (s.kind === 'sofa') { const n = Math.max(1, Math.round(s.w / 0.7)); let bd = Infinity; for (let i = 0; i < n; i++) { const c = (i + 0.5) * s.w / n - s.w / 2; if (Math.abs(c - along) < bd) { bd = Math.abs(c - along); u = c; } } }
    else if (s.kind === 'bed' && s.w > 1.3) u = Math.sign(along) * Math.min(s.w / 2 - 0.45, s.w * 0.2);
    const back = { x: p.position.x, y: p.position.y, z: p.position.z, h: p.heading };
    const H = p.char.height || 1.8, hipH = H * 0.53;
    let seat;
    if (s.kind === 'bed') {
      // on the back, head on the pillow (head end against the wall), feet towards the foot end
      const L = s.d, cx = s.x + rt.x * u, cz = s.z + rt.z * u;
      const top = this._surface(s, cx - f.x * L * 0.15, cz - f.z * L * 0.15);
      const k = Math.min(L / 2 + 0.05, -(L / 2 - 0.3) + H * 0.9); // feet from the centre along the bed
      seat = { lie: true, yaw: s.ry, root: { x: cx + f.x * k, y: s.y + top + 0.13, z: cz + f.z * k }, cam: { x: cx, y: s.y + top - 0.85, z: cz }, back };
    } else {
      const off = s.kind === 'stool' ? 0 : s.kind === 'chair' ? -s.d / 2 + 0.17 : -s.d / 2 + 0.32; // hips a hand's width in front of the backrest
      const hx = s.x + rt.x * u + f.x * off, hz = s.z + rt.z * u + f.z * off;
      const top = this._surface(s, hx + f.x * 0.12, hz + f.z * 0.12);
      seat = { lie: false, yaw: s.ry, root: { x: hx, y: s.y + top - hipH + 0.11, z: hz }, cam: { x: hx, y: s.y + top - 0.8, z: hz }, back };
    }
    p.sitOn(seat);
    g.audio.play('sit');
  }

  // ------------------------------------------------------------------ entering / leaving
  /** Builds the flat inside the building and puts the player behind its door. visit = look around before buying. */
  async enter(lot, visit) {
    const g = this.game, p = g.player;
    if (this.busy) return;
    if (this.inside) this.leave(false, true);
    this.busy = true;
    const from = { x: p.position.x, y: p.position.y + 0.1, z: p.position.z, h: p.heading + Math.PI };
    g.hud.notify(visit ? 'Besichtigung … die Tür geht auf' : 'Schlüssel …', 1500);
    let I;
    try { I = await this.interiors.build(lot); } catch (e) { console.error('interior', e); this.busy = false; g.hud.notify('Das Haus konnte nicht geladen werden.'); return; }
    if (p.dead || p.vehicle) { this.interiors.dispose(I); this.busy = false; return; }
    I.visit = !!visit; I.from = from;
    // the building's own collision boxes are replaced by the flat's walls (and the rest of the building around it)
    this._cutBuilding(I);
    this.inside = I;
    g.audio.play('door');
    p.teleport(I.spawn.x, I.spawn.y, I.spawn.z, I.spawn.h); g.cameraRig.yaw = I.spawn.h; g.cameraRig.pitch = 0.1;
    if (!visit && g.police.wanted > 0) { g.police.clear?.(); g.hud.notify('In deinem Haus bist du sicher – die Polizei hat deine Spur verloren.'); }
    else if (!visit) g.police.clear?.();
    this.busy = false;
    g.hud.notify(visit ? `<b>${esc(this.name(lot))}</b> · ${$(this.price(lot))}<br><small>Schau dich um · <kbd>E</kbd> Kaufen oder Verlassen</small>` : `<b>${esc(this.name(lot))}</b> · Willkommen zu Hause<br><small><kbd>E</kbd> Haus-Menü · an der Tür <kbd>E</kbd> Verlassen</small>`, 5000);
  }
  /** Leaves the flat: back outside (in front of the door / where you came in). */
  leave(teleport = true, quiet = false) {
    const g = this.game, I = this.inside; if (!I) return;
    if (g.player.seat) g.player.seat = null;
    this.cooking.cancel();
    this.inside = null;
    if (teleport) {
      const out = I.plan.door?.kind === 'front' && I.plan.kind === 'house'
        ? { x: I.exit.x - I.exit.nx * (0.24 + 1.3), y: I.lot.base + 0.2, z: I.exit.z - I.exit.nz * (0.24 + 1.3), h: Math.atan2(-I.exit.nx, -I.exit.nz) }
        : I.from || this.street(I.lot);
      g.player.teleport(out.x, out.y, out.z, out.h); g.cameraRig.yaw = out.h;
      if (!quiet) g.audio.play('door');
    }
    this._restoreBuilding(I);
    this.interiors.dispose(I);
  }
  /** Switches off the building's colliders around the flat and adds the rest of the building back as boxes. */
  _cutBuilding(I) {
    const ph = this.game.physics, cols = this.game.city.buildingData?.colliders || []; if (!ph) return;
    const U = I.plan.U, y0 = I.bounds.y0 + 0.9, y1 = I.bounds.y1 - 0.9;
    I.cut = []; I.rest = [];
    for (const c of cols) {
      if (!c.h) continue;
      if (c.x + c.hx <= U.x0 + 0.01 || c.x - c.hx >= U.x1 - 0.01 || c.z + c.hz <= U.z0 + 0.01 || c.z - c.hz >= U.z1 - 0.01) continue;
      if (c.y + c.hy <= y0 || c.y - c.hy >= y1) continue;
      ph.setStaticEnabled(c.h, false); I.cut.push(c);
      // the parts of this box outside the flat stay solid
      const bx0 = c.x - c.hx, bx1 = c.x + c.hx, by0 = c.y - c.hy, by1 = c.y + c.hy, bz0 = c.z - c.hz, bz1 = c.z + c.hz;
      const add = (x0, y0_, z0, x1, y1_, z1) => { if (x1 - x0 > 0.02 && y1_ - y0_ > 0.02 && z1 - z0 > 0.02) I.rest.push(ph.addStaticBox((x0 + x1) / 2, (y0_ + y1_) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1_ - y0_) / 2, (z1 - z0) / 2)); };
      const my0 = Math.max(by0, y0), my1 = Math.min(by1, y1);
      add(bx0, by0, bz0, bx1, my0, bz1); add(bx0, my1, bz0, bx1, by1, bz1);
      if (U.x0 > bx0) add(bx0, my0, bz0, U.x0, my1, bz1);
      if (U.x1 < bx1) add(U.x1, my0, bz0, bx1, my1, bz1);
      const mx0 = Math.max(bx0, U.x0), mx1 = Math.min(bx1, U.x1);
      if (U.z0 > bz0) add(mx0, my0, bz0, mx1, my1, U.z0);
      if (U.z1 < bz1) add(mx0, my0, U.z1, mx1, my1, bz1);
    }
    ph.rebuildStatic();
  }
  _restoreBuilding(I) {
    const ph = this.game.physics; if (!ph || !I.cut) return;
    for (const c of I.rest) if (c) ph.world.removeCollider(c, true);
    for (const c of I.cut) ph.setStaticEnabled(c.h, true);
    I.cut = I.rest = null;
    ph.rebuildStatic();
  }
  /** Saved position while inside: outside in front of the house (never inside the walls). */
  savePosition() {
    const I = this.inside; if (!I) return null;
    if (I.plan.kind === 'house' && I.plan.door?.kind === 'front') return { x: I.exit.x - I.exit.nx * 1.55, y: I.lot.base + 0.2, z: I.exit.z - I.exit.nz * 1.55 };
    return I.from || this.street(I.lot);
  }

  // ------------------------------------------------------------------ buying and selling
  async buy(lot, btn) {
    const g = this.game, shops = g.shops, price = this.price(lot);
    if (this.isMine(lot.id)) return true;
    if (this.count >= MAX_HOUSES) { shops._deny(btn, `Limit: ${MAX_HOUSES} Häuser`); return false; }
    if (g.state.money < price) { shops._deny(btn); g.audio.play('empty'); return false; }
    if (this.shared) {
      btn.disabled = true; btn.textContent = '…';
      try { await g.api.houseAction(g.server, lot.id, 'buy'); }
      catch (e) {
        btn.disabled = false; btn.textContent = 'Kaufen';
        await this.sync();
        if (/limit/.test(e.message)) shops._deny(btn, `Limit: ${MAX_HOUSES} Häuser`);
        else if (/taken by/.test(e.message)) shops._deny(btn, 'Schon verkauft an ' + e.message.replace('taken by ', ''));
        else shops._deny(btn, e.offline ? 'Server nicht erreichbar' : 'Fehler');
        return false;
      }
      this.owners.set(lot.id, { owner: g.api.user?.username || '', mine: true });
    }
    if (g.state.money < price) return false;
    g.addMoney(-price); g.audio.play('cash');
    if (!this.st.houses.includes(lot.id)) this.st.houses = [...this.st.houses, lot.id];
    if (this.shared) this.st.houses = this.mine();
    if (this.inside?.lot === lot) this.inside.visit = false;
    g.hud.big('Haus gekauft', 'passed', `${this.name(lot)} · ${this.count} / ${MAX_HOUSES}`, 3200);
    g.save(false);
    return true;
  }
  async sell(id, btn) {
    const g = this.game, lot = this.lot(id); if (!lot || !this.isMine(id)) return false;
    if (this.shared) {
      btn && (btn.disabled = true);
      try { await g.api.houseAction(g.server, id, 'sell'); } catch (e) { btn && (btn.disabled = false); g.shops._deny(btn, e.offline ? 'Server nicht erreichbar' : 'Fehler'); await this.sync(); return false; }
      this.owners.delete(id);
    }
    this.st.houses = this.st.houses.filter((x) => x !== id);
    const back = Math.round(this.price(lot) * SELL_BACK);
    g.addMoney(back, true); g.audio.play('cash');
    if (this.inside?.lot === lot) this.inside.visit = true;
    g.hud.notify(`<b>${esc(this.name(lot))}</b> verkauft · +${$(back)}`);
    g.save(false);
    return true;
  }

  // ------------------------------------------------------------------ panels
  open(o) {
    const g = this.game;
    if (g.mode !== 'playing') return;
    g.mode = 'paused'; g.input.unlock(); g.touch?.show(false);
    this._esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.close(); } };
    addEventListener('keydown', this._esc, true);
    this._cur = o;
    this._render();
    g.audio.play('ui');
    if (this.shared && !o.inside) this.sync().then(() => { if (this._cur === o) this._render(); });
  }
  close() {
    const g = this.game; this._cur = null;
    if (this._esc) { removeEventListener('keydown', this._esc, true); this._esc = null; }
    g.menu.closePanel(); if (g.mode === 'paused') g.resume();
  }
  _render() {
    const g = this.game, o = this._cur; if (!o) return;
    const lot = o.inside ? this.inside?.lot : o.lot; if (!lot) return this.close();
    const mine = this.isMine(lot.id), owner = this.ownerName(lot.id), price = this.price(lot), n = this.count, money = g.state.money;
    const row = (title, desc, btn) => `<div class="row shop-row"><label><b>${title}</b><br><small>${desc}</small></label>${btn}</div>`;
    let body = `<p class="shop-note">${esc(this.info(lot))}</p>`;
    if (mine) {
      body += row('Schlafen', 'Bis 8 Uhr morgens · volle Gesundheit · Spiel wird gespeichert', '<button class="btn" data-a="sleep">Schlafen</button>');
      if (!o.inside) body += row('Reingehen', 'Dein Haus betreten', '<button class="btn" data-a="enter">Reingehen</button>');
      body += row('Verkaufen', `Du bekommst ${$(price * SELL_BACK)} zurück (${Math.round(SELL_BACK * 100)} % des Preises)`, '<button class="btn ghost" data-a="sell">Verkaufen</button>');
    } else if (owner) {
      body += `<p class="shop-note">Dieses Haus gehört <b>${esc(owner)}</b>.</p>`;
    } else {
      const full = n >= MAX_HOUSES;
      body += row(`Kaufen · ${$(price)}`, full ? `Du hast schon ${MAX_HOUSES} Häuser – verkauf erst eins (Immobilienbüro oder Haus-Menü).` : `Danach gehört es dir: Startpunkt nach „Wasted“, Schlafen, sicher vor der Polizei · deine Häuser: ${n} / ${MAX_HOUSES}`,
        `<button class="btn ${full || money < price ? 'ghost' : ''}" data-a="buy" ${full ? 'disabled' : ''}>${full ? 'Limit erreicht' : 'Kaufen'}</button>`);
      if (!o.inside) body += row('Besichtigen', 'Erst mal reinschauen – jedes Haus ist anders eingerichtet', '<button class="btn" data-a="visit">Besichtigen</button>');
    }
    if (o.inside) body += row('Verlassen', this.inside.plan.door?.kind === 'flat' ? 'Durchs Treppenhaus auf die Straße' : this.inside.plan.core ? 'Mit dem Aufzug nach unten' : 'Zur Haustür hinaus', '<button class="btn ghost" data-a="leave">Verlassen</button>');
    const sub = `${mine ? 'Dein Haus' : owner ? 'Privatbesitz' : 'Zu verkaufen'} · Dein Geld: <b>${$(money)}</b> · Häuser: <b>${n} / ${MAX_HOUSES}</b>`;
    const p = g.shops._panel(`<h2>${esc(this.name(lot))}</h2><p class="shop-sub">${sub}</p>${body}`);
    p.querySelector('[data-close]')?.addEventListener('click', () => this.close());
    p.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', async () => {
      const a = b.dataset.a;
      if (a === 'buy') { if (await this.buy(lot, b)) this._render(); return; }
      if (a === 'sell') { if (b.dataset.sure) { if (await this.sell(lot.id, b)) this._render(); } else { b.dataset.sure = 1; b.textContent = 'Wirklich?'; b.classList.remove('ghost'); } return; }
      if (a === 'visit') { this.close(); this.enter(lot, true); return; }
      if (a === 'enter') { this.close(); this.enter(lot, false); return; }
      if (a === 'leave') { this.close(); this.leave(true); return; }
      if (a === 'sleep') { this.close(); g.shops.sleep(); }
    }));
  }

  /** Owned houses for the estate agent and the property overview. */
  listHTML(withButtons = true) {
    const ids = this.mine();
    if (!ids.length) return '<p class="shop-note">Noch keine Häuser. Jedes Gebäude der Stadt ist zu kaufen: hingehen, an der Wand <kbd>E</kbd> drücken – ansehen, besichtigen, kaufen.</p>';
    return ids.map((id) => { const l = this.lot(id); if (!l) return ''; return `<div class="row shop-row"><label><b>${esc(this.name(l))}</b><br><small>${esc(this.info(l))}</small></label>${withButtons ? `<span class="btn-pair"><button class="btn ghost" data-house-map="${id}">Karte</button><button class="btn ghost" data-house-sell="${id}">Verkaufen</button></span>` : ''}</div>`; }).join('');
  }
  /** A few buildings for sale of every kind, for the estate agent's window. */
  offers() {
    const g = this.game, p = g.player.position, out = [];
    for (const kind of ['house', 'midrise', 'beach', 'tower', 'industrial']) {
      const cands = this.lots.filter((l) => l.kind === kind && !this.owners.has(l.id) && !this.st.houses.includes(l.id));
      cands.sort((a, b) => ((a.x0 - p.x) ** 2 + (a.z0 - p.z) ** 2) - ((b.x0 - p.x) ** 2 + (b.z0 - p.z) ** 2));
      for (const l of cands.slice(0, kind === 'house' ? 2 : 1)) out.push(l);
    }
    return out;
  }
  offersHTML() {
    return this.offers().map((l) => `<div class="row shop-row"><label><b>${esc(this.name(l))}</b><br><small>${$(this.price(l))} · ${esc(this.info(l))}</small></label><button class="btn ghost" data-house-map="${l.id}">Karte</button></div>`).join('');
  }
  /** Wires the Karte / Verkaufen buttons of listHTML / offersHTML. */
  bind(panel, refresh) {
    const g = this.game;
    panel.querySelectorAll('[data-house-map]').forEach((b) => b.addEventListener('click', () => {
      const l = this.lot(+b.dataset.houseMap); if (!l) return; const s = this.street(l);
      g.missions.setWaypoint(s.x, s.z, this.name(l)); g.hud.notify(`Ziel auf der Karte: <b>${esc(this.name(l))}</b>`); g.shops.close();
    }));
    panel.querySelectorAll('[data-house-sell]').forEach((b) => b.addEventListener('click', async () => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = `${$(this.price(this.lot(+b.dataset.houseSell)) * SELL_BACK)}?`; b.classList.remove('ghost'); return; }
      if (await this.sell(+b.dataset.houseSell, b)) refresh?.();
    }));
  }

  blips() {
    const out = [];
    for (const id of this.mine()) { const l = this.lot(id); if (!l) continue; const B = l.box || l; out.push({ x: (B.x0 + B.x1) / 2, z: (B.z0 + B.z1) / 2, color: '#7cff9b', shape: 'square', size: 7, name: this.name(l) }); }
    return out;
  }
}
