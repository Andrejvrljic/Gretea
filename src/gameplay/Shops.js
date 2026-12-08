import * as THREE from 'three';
import { CURB_H, BEACH_BAR } from '../world/CityLayout.js';
import { beachHeight } from '../world/Ground.js';
import { instanceModel } from '../world/Vegetation.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAX_GRENADES } from './Grenades.js';
import { GUNS, WEAPON_ORDER } from './Weapons.js';

/*
 * Shops, businesses and homes.
 *  - Shops sell things (food, armour, weapon parts, clothes, car tuning, a hotel room, a car wash).
 *  - Every shop – and a few places that sell nothing – can be bought as a business: it then pays
 *    its income every game hour (every 2 real minutes) and can be extended twice for more income.
 *  - Homes are bought at the estate agent: you wake up there after "Wasted" and can sleep there.
 * All models and textures are CC0 assets from Poly Haven; signs are lettering on the shop fronts.
 */

const $ = (n) => '$' + Math.round(n).toLocaleString('de-DE');

/** Everything that can be bought in a shop. */
export const ITEMS = {
  cocktail: { name: 'Mango-Cocktail', desc: '+20 Gesundheit', price: 15, heal: 20 },
  smoothie: { name: 'Kokos-Smoothie', desc: '+30 Gesundheit', price: 22, heal: 30 },
  tacos: { name: 'Fisch-Tacos', desc: '+50 Gesundheit', price: 30, heal: 50 },
  energy: { name: 'Neon Energy Drink', desc: '2 Minuten lang 25 % schneller laufen und sprinten', price: 35, energy: 120 },
  water: { name: 'Wasserflasche', desc: '+10 Gesundheit', price: 4, heal: 10 },
  coffee: { name: 'Kaffee to go', desc: '+10 Gesundheit · 45 s schneller', price: 6, heal: 10, energy: 45 },
  sandwich: { name: 'Club-Sandwich', desc: '+30 Gesundheit', price: 12, heal: 30 },
  medkit: { name: 'Erste-Hilfe-Kasten', desc: 'Volle Gesundheit', price: 150, heal: 100 },
  grenade: { name: 'Splittergranate', desc: 'Einzeln oder 10er-Pack · max. 100 · Taste 3 (Touch: WAFFE) wählen, rechte Maustaste zielt, Klick wirft · 3 s Zünder, Radius 9 m', price: 300, grenade: 1 },
  vest: { name: 'Schutzweste', desc: 'Volle Panzerung (fängt 70 % des Schadens ab)', price: 450, armor: 100 },
  mag: { name: 'Erweitertes Magazin', desc: 'Pistole: 20 statt 12 Schuss', price: 3500, upgrade: 'mag' },
  reload: { name: 'Schnellladegriff', desc: 'Alle Waffen: Nachladen fast doppelt so schnell', price: 2500, upgrade: 'reload' },
  // firearms (models and stats in Weapons.js)
  ...Object.fromEntries(Object.entries(GUNS).filter(([, d]) => d.price).map(([w, d]) => ['w_' + d.key, { name: d.name, desc: d.desc, price: d.price, gun: +w }])),
  eng1: { name: 'Motor-Tuning Stufe 1', desc: '+15 % Motorleistung für jedes Auto, das du fährst', price: 5000, tune: ['engine', 1] },
  eng2: { name: 'Motor-Tuning Stufe 2', desc: '+30 % Motorleistung', price: 12000, tune: ['engine', 2], needs: 'eng1' },
  eng3: { name: 'Motor-Tuning Stufe 3', desc: '+50 % Motorleistung', price: 26000, tune: ['engine', 3], needs: 'eng2' },
  brakes: { name: 'Sportbremsen', desc: '+40 % Bremskraft', price: 4000, tune: ['brakes', 1] },
  tyres: { name: 'Sportreifen', desc: '+12 % Grip in Kurven', price: 6500, tune: ['tyres', 1] },
  plating: { name: 'Panzerung', desc: 'Autos nehmen bei Unfällen nur halben Schaden', price: 15000, tune: ['armor', 1] },
  wash: { name: 'Waschen & Reparieren', desc: 'Repariert das Auto, in dem du sitzt, komplett', price: 120, repair: true },
  room: { name: 'Zimmer für eine Nacht', desc: 'Schlafen bis 8 Uhr morgens, volle Gesundheit, Spiel wird gespeichert', price: 150, sleep: true },
  vip: { name: 'VIP-Eintritt', desc: 'Volle Gesundheit und 3 Minuten Energie – die Nacht ist jung', price: 80, heal: 100, energy: 180 },
};

/** Clothing (colours of top, trousers, shoes, hat). */
export const OUTFITS = [
  { id: 'default', name: 'Standard-Outfit', price: 0, top: [0.32, 0.42, 0.62], bottom: [0.28, 0.3, 0.36] },
  { id: 'linen', name: 'Weißes Leinen-Set', price: 180, top: [0.92, 0.9, 0.84], bottom: [0.85, 0.82, 0.74], shoes: [0.55, 0.4, 0.28] },
  { id: 'beach', name: 'Strand-Look Türkis', price: 240, top: [0.1, 0.72, 0.72], bottom: [0.95, 0.75, 0.45], shoes: [0.9, 0.9, 0.9] },
  { id: 'neon', name: 'Neon-Pink Streetwear', price: 650, top: [1.0, 0.18, 0.5], bottom: [0.08, 0.08, 0.1], shoes: [0.95, 0.95, 0.95], hat: [1.0, 0.18, 0.5] },
  { id: 'night', name: 'Schwarzer Anzug', price: 1200, top: [0.06, 0.06, 0.07], bottom: [0.06, 0.06, 0.07], shoes: [0.03, 0.03, 0.03], hat: [0.05, 0.05, 0.05] },
  { id: 'sunset', name: 'Sunset Orange', price: 420, top: [1.0, 0.5, 0.15], bottom: [0.35, 0.22, 0.45], shoes: [0.2, 0.2, 0.22] },
  { id: 'gold', name: 'Goldene Jacke', price: 2500, top: [0.95, 0.72, 0.2], bottom: [0.12, 0.1, 0.08], shoes: [0.85, 0.68, 0.2], hat: [0.95, 0.72, 0.2] },
];

/** Homes sold by the estate agent. */
export const HOMES = [
  { id: 'apt', name: 'Apartment in Little Palms', price: 25000, district: 'residential', near: [-430, 420], color: '#7cff9b' },
  { id: 'loft', name: 'Loft in Downtown', price: 90000, district: 'downtown', near: [110, -430], color: '#7cff9b' },
  { id: 'villa', name: 'Strandvilla am Ocean Drive', price: 300000, district: 'beachfront', near: [500, -230], sides: [[1, 0]], color: '#7cff9b' },
];

/**
 * Places. `biz`: price and income per game hour when bought as a business ($/h at level 1).
 * `district`/`near`: where the shop front is placed (on a real building facade facing a road).
 */
export const SHOPS = [
  { id: 'beachbar', name: 'Sunset Shack', kind: 'Beach Bar', color: '#ffb347', items: ['cocktail', 'smoothie', 'tacos', 'energy'], biz: { price: 18000, income: 300 }, beach: true },
  { id: 'market', name: 'Corner 24/7', kind: 'Supermarkt', color: '#7cff9b', items: ['water', 'coffee', 'sandwich', 'energy', 'medkit'], biz: { price: 12000, income: 200 }, district: 'midtown', near: [330, 140] },
  { id: 'defense', name: 'Coast Defense', kind: 'Sicherheitsladen', color: '#ff5a5a', items: ['w_rifle', 'w_sniper', 'w_rocket', 'w_minigun', 'grenade', 'vest', 'medkit', 'mag', 'reload'], biz: { price: 40000, income: 620 }, district: 'midtown', near: [120, -120] },
  { id: 'threads', name: 'Neon Threads', kind: 'Modegeschäft', color: '#ff3d8b', outfits: true, biz: { price: 30000, income: 460 }, district: 'downtown', near: [60, -300] },
  { id: 'customs', name: 'Coast Customs', kind: 'Tuning-Werkstatt', color: '#3de0ff', items: ['eng1', 'eng2', 'eng3', 'brakes', 'tyres', 'plating'], biz: { price: 60000, income: 900 }, district: 'industrial', near: [-470, -430], drive: true },
  { id: 'carwash', name: 'Bubble Wash', kind: 'Autowaschanlage', color: '#6fb8ff', items: ['wash'], biz: { price: 22000, income: 340 }, district: 'midtown', near: [240, 280], drive: true },
  { id: 'realty', name: 'Solana Immobilien', kind: 'Immobilienbüro', color: '#c7a2ff', homes: true, district: 'downtown', near: [170, -260] },
  { id: 'club', name: 'Neon Nights', kind: 'Nachtclub', color: '#b45cff', items: ['vip'], biz: { price: 120000, income: 1400, night: 2 }, district: 'downtown', near: [-90, -260] },
  { id: 'hotel', name: 'Ocean View Hotel', kind: 'Hotel', color: '#ffe14d', items: ['room'], biz: { price: 250000, income: 2800 }, district: 'beachfront', near: [500, 150], sides: [[1, 0]] },
  { id: 'warehouse', name: 'Pier 7 Lagerhalle', kind: 'Lagerhalle', color: '#ffd27a', biz: { price: 80000, income: 1050 }, district: 'industrial', near: [-470, -250] },
];

const LEVEL_MUL = [0, 1, 1.6, 2.4];
const PAYOUT_EVERY = 120; // real seconds = one game hour at normal speed

/** Neon lettering for a shop sign (canvas text, glowing through the bloom pass). */
function signTexture(text, color) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 160;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(10,6,20,0.92)'; x.fillRect(0, 0, c.width, c.height);
  x.font = '400 112px Anton, Impact, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = Math.min(1, 960 / x.measureText(text.toUpperCase()).width);
  x.save(); x.translate(512, 84); x.scale(w, 1);
  x.shadowColor = color; x.shadowBlur = 26; x.fillStyle = color; x.fillText(text.toUpperCase(), 0, 0);
  x.shadowBlur = 0; x.fillStyle = '#fff8f0'; x.globalAlpha = 0.55; x.fillText(text.toUpperCase(), 0, 0);
  x.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class Shops {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group(); this.group.name = 'shops';
    this.places = []; // { def, door: Vector3, normal, home? }
    this.payT = PAYOUT_EVERY; this.energyT = 0;
  }

  // ---------------------------------------------------------------------------- state
  get st() {
    const s = this.game.state;
    s.biz ??= {}; s.homes ??= []; s.upgrades ??= {}; s.tuning ??= {}; s.outfits ??= ['default']; s.outfit ??= 'default';
    return s;
  }
  /** Multipliers for the car the player drives. */
  get tune() {
    const t = this.st.tuning;
    return { power: [1, 1.15, 1.3, 1.5][t.engine || 0], brake: t.brakes ? 1.4 : 1, grip: t.tyres ? 1.12 : 1, armor: !!t.armor };
  }
  get sprintMul() { return this.energyT > 0 ? 1.25 : 1; }
  incomeOf(def, level = this.st.biz[def.id] || 0) {
    if (!level || !def.biz) return 0;
    const h = this.game.sky.hour, night = h >= 20 || h < 4;
    return def.biz.income * LEVEL_MUL[level] * (def.biz.night && night ? def.biz.night : 1);
  }
  get incomePerHour() { let n = 0; for (const d of SHOPS) n += this.incomeOf(d); return n; }
  /** Respawn point at the best home owned, or null. */
  homeSpawn() {
    const own = HOMES.filter((h) => this.st.homes.includes(h.id));
    if (!own.length) return null;
    const best = own[own.length - 1], pl = this.places.find((p) => p.home === best);
    return pl ? { x: pl.door.x, y: pl.door.y, z: pl.door.z, name: best.name } : null;
  }

  // ---------------------------------------------------------------------------- world
  async build() {
    const g = this.game, assets = g.assets;
    await document.fonts?.load?.('400 112px Anton').catch?.(() => {});
    const iron = await assets.pbr('corrugated_iron_02').catch(() => null);
    this.awningTex = iron;
    const used = new Set();
    for (const def of SHOPS) {
      if (def.beach) { await this._beachBar(def); continue; }
      const f = this._facade(def, used); if (!f) { console.warn('no facade for', def.id); continue; }
      this._storefront(def, f);
    }
    for (const home of HOMES) {
      const f = this._facade(home, used); if (!f) continue;
      const door = new THREE.Vector3(f.q[0] + f.n[0] * 1.6, CURB_H, f.q[1] + f.n[1] * 1.6);
      this.places.push({ def: home, home, door, normal: f.n, marker: this._marker(door, 0x7cff9b, 1.2, 2) });
    }
    this._refreshHomeMarkers();
    g.engine.scene.add(this.group);
  }

  /** Finds a building facade on a road in the wanted district (each block only once). */
  _facade(def, used) {
    const L = this.game.city.layout, fps = this.game.city.footprints || [];
    const [px, pz] = def.near;
    const blocks = L.blocks.filter((b) => b.district === def.district && !used.has(b))
      .sort((a, b) => Math.hypot(a.cx - px, a.cz - pz) - Math.hypot(b.cx - px, b.cz - pz));
    const sides = def.sides || [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const b of blocks) {
      for (const [nx, nz] of sides) {
        const edge = nx > 0 ? b.x1 : nx < 0 ? b.x0 : nz > 0 ? b.z1 : b.z0;
        let best = null, bs = Infinity;
        for (const f of fps) {
          const cx = (f.x0 + f.x1) / 2, cz = (f.z0 + f.z1) / 2;
          if (cx < b.x0 || cx > b.x1 || cz < b.z0 || cz > b.z1) continue;
          const face = nx > 0 ? f.x1 : nx < 0 ? f.x0 : nz > 0 ? f.z1 : f.z0;
          const len = nx ? f.z1 - f.z0 : f.x1 - f.x0;
          const gap = (edge - face) * (nx || nz);
          if (len < 10 || gap < 4 || gap > 16) continue;
          // nothing else may stand between the facade and the sidewalk
          const t = nx ? cz : cx;
          const blocked = fps.some((o) => o !== f && (nx
            ? (o.z0 < t + 4 && o.z1 > t - 4 && (nx > 0 ? o.x0 > face - 0.5 && o.x0 < edge : o.x1 < face + 0.5 && o.x1 > edge))
            : (o.x0 < t + 4 && o.x1 > t - 4 && (nz > 0 ? o.z0 > face - 0.5 && o.z0 < edge : o.z1 < face + 0.5 && o.z1 > edge))));
          if (blocked) continue;
          const s = gap + Math.abs(nx ? cz - b.cz : cx - b.cx) * 0.3;
          if (s < bs) { bs = s; best = { q: nx ? [face, cz] : [cx, face], n: [nx, nz], len, h: f.h }; }
        }
        if (best) { used.add(b); return best; }
      }
    }
    return null;
  }

  _marker(pos, color, radius = 1.3, height = 2.2) {
    const m = this.game.missions._marker(pos.x, pos.z, radius, color, height, pos.y);
    return m;
  }

  _storefront(def, f) {
    const e = this.game.engine, [qx, qz] = f.q, [nx, nz] = f.n;
    const col = new THREE.Color(def.color);
    const root = new THREE.Group();
    root.position.set(qx, CURB_H, qz); root.rotation.y = Math.atan2(nx, nz); // local +z = out of the facade
    const w = Math.min(9, f.len - 1.5);
    // awning (corrugated iron, tinted in the shop colour)
    const am = e.prepMaterial(new THREE.MeshStandardMaterial({ color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.25), roughness: 0.55, metalness: 0.3, ...(this.awningTex ? { map: this.awningTex.map, normalMap: this.awningTex.normalMap } : {}) }));
    const aw = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 2.0), am);
    aw.position.set(0, 3.3, 1.05); aw.rotation.x = 0.16; aw.castShadow = true; aw.receiveShadow = true; root.add(aw);
    // sign above the awning
    const sh = 1.15, sw = Math.min(w, 7.5);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: signTexture(def.name, def.color), color: new THREE.Color(1.6, 1.6, 1.6), toneMapped: true }));
    sign.position.set(0, 4.15, 0.62); root.add(sign); // in front of the cornice
    const back = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.2, sh + 0.2, 0.1), e.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x15121c, roughness: 0.5, metalness: 0.6 })));
    back.position.set(0, 4.15, 0.55); root.add(back);
    this.group.add(root);
    const door = new THREE.Vector3(qx + nx * (def.drive ? 4.2 : 1.7), CURB_H, qz + nz * (def.drive ? 4.2 : 1.7));
    this.places.push({ def, door, normal: f.n, marker: this._marker(door, col.getHex(), def.drive ? 2.6 : 1.2, 2.2), root });
  }

  async _beachBar(def) {
    const g = this.game, e = g.engine, A = g.assets;
    const [planks, thatch, tables, stool, reg, buoy] = await Promise.all([
      A.pbr('weathered_planks'), A.pbr('thatch_roof_angled'),
      A.model('props/outdoor_table_chair_set_01.glb'), A.model('props/bar_chair_round_01.glb'), A.model('props/CashRegister_01.glb'), A.model('props/lifebuoy.glb'),
    ]);
    const tex = (set, rx, ry) => { const o = {}; for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap']) if (set[k]) { const t = set[k].clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.needsUpdate = true; o[k] = t; } if (o.metalnessMap) o.metalness = 1; return o; };
    const X0 = BEACH_BAR.x0, Z0 = (BEACH_BAR.z0 + BEACH_BAR.z1) / 2, root = new THREE.Group(); // deck on the sand just south of the spawn
    const y0 = beachHeight(X0 + 9) + 0.3;
    // all wooden parts share one material and are merged into one mesh (one draw call); the plank
    // texture is scaled per box through its UVs instead of per-material texture repeats
    const woodGeo = [];
    const box = (w, h, d, x, y, z, ru = 1, rv = 1) => {
      const geo = new THREE.BoxGeometry(w, h, d), uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
      geo.translate(x, y, z); woodGeo.push(geo);
    };
    // deck
    box(18, 0.3, 12, X0 + 9, y0 - 0.15, Z0, 4.5, 3);
    g.physics.addStaticBox(X0 + 9, y0 - 1.2, Z0, 9, 1.2, 6);
    // bar hut: four posts, back wall, counter, shelf
    for (const [px, pz] of [[X0 + 11, Z0 - 4], [X0 + 11, Z0 + 4], [X0 + 17, Z0 - 4], [X0 + 17, Z0 + 4]]) { box(0.28, 3.2, 0.28, px, y0 + 1.6, pz, 0.3, 1.2); g.physics.addStaticBox(px, y0 + 1.6, pz, 0.14, 1.6, 0.14); }
    box(0.2, 2.6, 8, X0 + 17, y0 + 1.3, Z0, 2, 0.7);
    g.physics.addStaticBox(X0 + 17, y0 + 1.3, Z0, 0.1, 1.3, 4);
    box(1.0, 1.1, 7, X0 + 11.6, y0 + 0.55, Z0, 2, 0.4); // counter facing the promenade
    box(1.2, 0.08, 7.3, X0 + 11.6, y0 + 1.14, Z0, 2.5, 0.4);
    g.physics.addStaticBox(X0 + 11.6, y0 + 0.6, Z0, 0.5, 0.6, 3.5);
    box(0.5, 0.06, 6, X0 + 16.6, y0 + 1.6, Z0, 1.5, 0.2); // shelf on the back wall
    const woodMat = e.prepMaterial(new THREE.MeshStandardMaterial({ ...tex(planks, 1, 1), color: new THREE.Color(2.1, 1.85, 1.5) }));
    const wood = new THREE.Mesh(mergeGeometries(woodGeo), woodMat); wood.castShadow = true; wood.receiveShadow = true; root.add(wood);
    const roofMat = e.prepMaterial(new THREE.MeshStandardMaterial({ ...tex(thatch, 3, 1.5), color: new THREE.Color(2.0, 1.75, 1.35), side: THREE.DoubleSide }));
    const roof = new THREE.Mesh(new THREE.ConeGeometry(6.2, 2.4, 4, 1, true), roofMat);
    roof.rotation.y = Math.PI / 4; roof.scale.set(1.15, 1, 1.5); roof.position.set(X0 + 14, y0 + 4.35, Z0); roof.castShadow = true; roof.receiveShadow = true; root.add(roof);
    // sign on the front of the roof
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.85), new THREE.MeshBasicMaterial({ map: signTexture(def.name, def.color), color: new THREE.Color(1.6, 1.6, 1.6) }));
    sign.position.set(X0 + 10.8, y0 + 2.72, Z0); sign.rotation.y = -Math.PI / 2; root.add(sign); // hangs under the eave between the front posts
    // Poly Haven props as instanced meshes with distance culling: tables with chairs, stools, till, lifebuoy
    const tablesAt = [[X0 + 2.6, Z0 - 3.8, 0.3], [X0 + 2.6, Z0 + 0.6, -0.4], [X0 + 3.2, Z0 + 4.4, 1.2], [X0 + 6.8, Z0 + 4.2, 2.2], [X0 + 6.8, Z0 - 4.2, -2.6]];
    root.add(instanceModel(tables, tablesAt.map(([x, z, rot]) => ({ x, y: y0, z, rot })), e, { cast: true, maxDist: 160 }));
    for (const [tx, tz] of tablesAt) g.physics.addStaticCylinder(tx, y0, tz, 0.55, 0.75);
    root.add(instanceModel(stool, [-2.4, 0, 2.4].map((dz) => ({ x: X0 + 10.4, y: y0, z: Z0 + dz, rot: Math.PI / 2 })), e, { maxDist: 90 }));
    root.add(instanceModel(reg, [{ x: X0 + 11.7, y: y0 + 1.18, z: Z0 + 2.4, rot: -Math.PI / 2 }], e, { maxDist: 70 }));
    root.add(instanceModel(buoy, [{ x: X0 + 10.85, y: y0 + 1.9, z: Z0 + 4.05, rot: Math.PI / 2 }], e, { maxDist: 90 }));
    root.traverse((o) => { if (o.isMesh) o.updateMatrix(); });
    this.group.add(root);
    const door = new THREE.Vector3(X0 + 9.4, y0, Z0);
    this.places.push({ def, door, normal: [-1, 0], marker: this._marker(door, new THREE.Color(def.color).getHex(), 1.2, 2.2), root });
  }

  _refreshHomeMarkers() {
    for (const p of this.places) if (p.home) p.marker.visible = this.st.homes.includes(p.home.id);
  }

  // ---------------------------------------------------------------------------- per frame
  update(dt) {
    const g = this.game;
    this.energyT = Math.max(0, this.energyT - dt);
    // business income: every game hour (= 2 real minutes) straight into the wallet
    if (g.mode === 'playing' && !g.player.dead) {
      this.payT -= dt;
      if (this.payT <= 0) {
        this.payT = PAYOUT_EVERY;
        const own = SHOPS.filter((d) => this.st.biz[d.id]);
        const sum = Math.round(own.reduce((n, d) => n + this.incomeOf(d), 0));
        if (sum > 0) {
          g.addMoney(sum); g.audio.play('cash');
          this.st.stats.bizIncome = (this.st.stats.bizIncome || 0) + sum;
          g.hud.notify(`<b>Einnahmen deiner Geschäfte:</b> +${$(sum)}<br><small>${own.length} ${own.length === 1 ? 'Geschäft' : 'Geschäfte'} · nächste Auszahlung in einer Spielstunde</small>`);
        }
      }
    }
    const t = g.engine.time, cam = g.engine.camera.position;
    for (const p of this.places) if (p.marker.visible) p.marker.material.opacity = 0.65 + 0.3 * Math.sin(t * 3);
    // shop fronts further than ~260 m away are a few pixels in the haze: not drawn (fewer draw calls)
    if ((this._cullT = (this._cullT || 0) - dt) <= 0) {
      this._cullT = 0.5;
      for (const p of this.places) if (p.root) p.root.visible = (p.door.x - cam.x) ** 2 + (p.door.z - cam.z) ** 2 < 260 * 260;
    }
  }

  /** The shop the player stands at (or drives into, for the garages), or null. */
  target() {
    const g = this.game, p = g.player;
    if (p.dead || p.ragdoll || g.plane) return null;
    const pos = p.vehicle ? p.vehicle.position : p.position;
    let best = null, bd = Infinity;
    for (const pl of this.places) {
      if (!pl.marker.visible) continue;
      if (p.vehicle && !pl.def.drive) continue;
      const d = Math.hypot(pos.x - pl.door.x, pos.z - pl.door.z);
      const r = p.vehicle ? 4.5 : pl.def.drive ? 3.2 : 2.2;
      if (d < r && Math.abs(pos.y - pl.door.y) < 2.5 && d < bd) { bd = d; best = pl; }
    }
    return best;
  }
  hint(pl) {
    if (pl.home) return `<kbd>E</kbd> Zuhause · <b>${pl.home.name}</b>`;
    const own = this.st.biz[pl.def.id];
    return `<kbd>E</kbd> ${pl.def.items || pl.def.outfits || pl.def.homes ? 'Laden betreten' : 'Ansehen'} · <b>${pl.def.name}</b> <small style="opacity:.75">${pl.def.kind}${own ? ' · gehört dir' : ''}</small>`;
  }

  blips() {
    const out = [];
    for (const p of this.places) {
      if (!p.marker.visible) continue;
      if (p.home) { out.push({ x: p.door.x, z: p.door.z, color: '#7cff9b', shape: 'square', size: 7, name: 'Zuhause' }); continue; }
      out.push({ x: p.door.x, z: p.door.z, color: this.st.biz[p.def.id] ? '#7cff9b' : '#ffd23d', shape: 'square', size: 5, name: p.def.name });
    }
    return out;
  }

  // ---------------------------------------------------------------------------- buying
  open(pl) {
    const g = this.game;
    if (g.mode !== 'playing') return;
    g.mode = 'paused'; g.input.unlock(); g.touch?.show(false);
    this.current = pl;
    this._esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.close(); } };
    addEventListener('keydown', this._esc, true);
    if (pl.home) this._homePanel(pl); else this._shopPanel(pl.def);
    g.audio.play('ui');
  }
  close() {
    const g = this.game; this.current = null;
    if (this._esc) { removeEventListener('keydown', this._esc, true); this._esc = null; }
    g.menu.closePanel(); if (g.mode === 'paused') g.resume();
  }
  _panel(html) {
    const p = this.game.menu._panel(html);
    p.classList.add('shop-panel');
    p.querySelector('[data-close]').addEventListener('click', () => this.close());
    return p;
  }
  _refresh() { const pl = this.current; if (!pl) return; if (pl.home) this._homePanel(pl); else this._shopPanel(pl.def); }
  _deny(btn, text = 'Zu wenig Geld') { const t = btn.textContent; btn.textContent = text; btn.disabled = true; setTimeout(() => { btn.textContent = t; btn.disabled = false; }, 1400); }
  _pay(price, btn) {
    const g = this.game;
    if (g.state.money < price) { this._deny(btn); g.audio.play('empty'); return false; }
    g.addMoney(-price); g.audio.play('cash'); return true;
  }

  _shopPanel(def) {
    const g = this.game, st = this.st, money = g.state.money;
    const row = (id, title, desc, label, cls = '', dis = false) => `<div class="row shop-row"><label><b>${title}</b><br><small>${desc}</small></label><button class="btn ${cls}" data-buy="${id}" ${dis ? 'disabled' : ''}>${label}</button></div>`;
    let body = '';
    if (def.items) {
      body += '<h3>Angebot</h3>' + def.items.map((id) => {
        const it = ITEMS[id];
        if (it.grenade) {
          const n = g.combat.grenades, full = n >= MAX_GRENADES, k = Math.min(10, MAX_GRENADES - n);
          const pack = !full && k > 1 ? `<button class="btn ${money >= it.price * k ? '' : 'ghost'}" data-buy="${id}" data-n="${k}">${k}× ${$(it.price * k)}</button>` : '';
          return `<div class="row shop-row"><label><b>${it.name} <span class="shop-count">${n} / ${MAX_GRENADES}</span></b><br><small>${it.desc}</small></label>${pack}<button class="btn ${full || money < it.price ? 'ghost' : ''}" data-buy="${id}" ${full ? 'disabled' : ''}>${full ? 'Voll' : $(it.price)}</button></div>`;
        }
        if (it.upgrade && st.upgrades[it.upgrade]) return row(id, it.name, it.desc, 'Gekauft', 'ghost', true);
        if (it.gun && g.combat.owned.has(it.gun)) return row(id, it.name, it.desc, g.combat.weapon === it.gun ? 'In der Hand' : 'Nehmen', g.combat.weapon === it.gun ? 'ghost' : '', g.combat.weapon === it.gun);
        if (it.tune && (st.tuning[it.tune[0]] || 0) >= it.tune[1]) return row(id, it.name, it.desc, 'Eingebaut', 'ghost', true);
        if (it.needs && !(st.tuning[ITEMS[it.needs].tune[0]] >= ITEMS[it.needs].tune[1])) return row(id, it.name, it.desc + ' · erst ' + ITEMS[it.needs].name, $(it.price), 'ghost', true);
        return row(id, it.name, it.desc, $(it.price), money >= it.price ? '' : 'ghost');
      }).join('');
      if (def.drive) body += '<p class="shop-note">Tuning gilt für jedes Auto, das du fährst.</p>';
    }
    if (def.outfits) {
      const ok = this._canDress();
      body += '<h3>Kleidung</h3>' + (ok ? '' : '<p class="shop-note">Deine Figur trägt ein festes Outfit. Wähle im Hauptmenü unter „Figur“ einen Mann-Charakter, um Kleidung zu wechseln.</p>') + OUTFITS.map((o) => {
        const have = st.outfits.includes(o.id), on = st.outfit === o.id;
        const sw = `<i class="swatch" style="background:linear-gradient(90deg,${rgb(o.top)} 50%,${rgb(o.bottom)} 50%)"></i>`;
        return `<div class="row shop-row"><label>${sw}<b>${o.name}</b><br><small>${have ? 'Gehört dir' : $(o.price)}</small></label><button class="btn ${on ? 'ghost' : ''}" data-outfit="${o.id}" ${on || !ok ? 'disabled' : ''}>${on ? 'Angezogen' : have ? 'Anziehen' : 'Kaufen'}</button></div>`;
      }).join('');
    }
    if (def.homes) {
      body += '<h3>Immobilien</h3><p class="shop-note">Ein Zuhause ist dein Startpunkt nach „Wasted“ (keine Krankenhauskosten). Dort kannst du schlafen: Zeit springt auf 8 Uhr, volle Gesundheit, Spiel wird gespeichert.</p>' + HOMES.map((h) => {
        const have = st.homes.includes(h.id);
        return `<div class="row shop-row"><label><b>${h.name}</b><br><small>${have ? 'Gehört dir' : $(h.price)}</small></label><span class="btn-pair"><button class="btn ghost" data-show="${h.id}">Karte</button>${have ? '' : `<button class="btn ${money >= h.price ? '' : 'ghost'}" data-home="${h.id}">Kaufen</button>`}</span></div>`;
      }).join('');
    }
    if (def.biz) {
      const lvl = st.biz[def.id] || 0, inc = def.biz.income;
      body += '<h3>Geschäft</h3>';
      if (!lvl) body += row('biz', `${def.name} kaufen`, `Bringt ${$(inc)} pro Spielstunde${def.biz.night ? ' (nachts doppelt)' : ''} – automatisch alle 2 Minuten aufs Konto.`, $(def.biz.price), money >= def.biz.price ? '' : 'ghost');
      else if (lvl < 3) { const c = def.biz.price * 0.5 * lvl; body += row('up', `Ausbau auf Stufe ${lvl + 1}`, `Dir gehört dieses Geschäft (Stufe ${lvl}) · jetzt ${$(inc * LEVEL_MUL[lvl])}/h → danach ${$(inc * LEVEL_MUL[lvl + 1])}/h`, $(c), money >= c ? '' : 'ghost'); }
      else body += `<p class="shop-note">Dir gehört dieses Geschäft – voll ausgebaut (Stufe 3): <b>${$(inc * LEVEL_MUL[3])}</b> pro Spielstunde${def.biz.night ? ', nachts doppelt' : ''}.</p>`;
    }
    const p = this._panel(`<h2>${def.name}</h2><p class="shop-sub">${def.kind} · Dein Geld: <b>${$(money)}</b></p>${body}`);
    p.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => this._buy(def, b.dataset.buy, b)));
    p.querySelectorAll('[data-outfit]').forEach((b) => b.addEventListener('click', () => this._outfit(b.dataset.outfit, b)));
    p.querySelectorAll('[data-home]').forEach((b) => b.addEventListener('click', () => this._buyHome(b.dataset.home, b)));
    p.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => {
      const pl = this.places.find((x) => x.home?.id === b.dataset.show); if (!pl) return;
      g.missions.setWaypoint(pl.door.x, pl.door.z, pl.home.name); g.hud.notify(`Ziel auf der Karte: <b>${pl.home.name}</b>`); this.close();
    }));
  }

  _buy(def, id, btn) {
    const g = this.game, st = this.st, p = g.player;
    if (id === 'biz') {
      if (!this._pay(def.biz.price, btn)) return;
      st.biz[def.id] = 1; g.hud.big('Geschäft gekauft', 'passed', `${def.name} · +${$(def.biz.income)} pro Spielstunde`, 3000);
      g.save(false); return this._refresh();
    }
    if (id === 'up') {
      const lvl = st.biz[def.id] || 0; if (!lvl || lvl >= 3) return;
      if (!this._pay(def.biz.price * 0.5 * lvl, btn)) return;
      st.biz[def.id] = lvl + 1; g.hud.notify(`<b>${def.name}</b> ausgebaut: Stufe ${lvl + 1}`); g.save(false); return this._refresh();
    }
    const it = ITEMS[id]; if (!it) return;
    if (it.gun && g.combat.owned.has(it.gun)) { g.combat.setWeapon(it.gun); return this._refresh(); } // already owned: take it
    if (it.heal && !it.energy && p.health >= 100) return this._deny(btn, 'Schon gesund');
    if (it.armor && p.armor >= 100) return this._deny(btn, 'Weste ist voll');
    if (it.grenade && g.combat.grenades >= MAX_GRENADES) return this._deny(btn, `Tasche voll (${MAX_GRENADES})`);
    if (it.grenade && +btn.dataset.n > 1) { // pack: as many as still fit (max. 10), paid at once
      const k = Math.min(+btn.dataset.n, MAX_GRENADES - g.combat.grenades);
      if (!this._pay(it.price * k, btn)) return;
      g.combat.grenades += k; g.grenades?.prepare(); g.audio.play('reload', { vol: 0.6 }); g.save(false);
      return this._refresh();
    }
    if (it.repair) {
      const v = p.vehicle; if (!v) return this._deny(btn, 'Fahr mit dem Auto rein');
      if (v.phys.health >= 999 && !v.damage) return this._deny(btn, 'Auto ist heil');
    }
    if (!this._pay(it.price, btn)) return;
    if (it.heal) p.health = Math.min(100, p.health + it.heal);
    if (it.armor) p.armor = Math.min(100, p.armor + it.armor);
    if (it.energy) this.energyT = Math.max(this.energyT, it.energy);
    if (it.upgrade) { st.upgrades[it.upgrade] = true; g.combat.ammo = g.combat.magazine; }
    if (it.grenade) { g.combat.grenades = Math.min(MAX_GRENADES, g.combat.grenades + 1); g.grenades?.prepare(); g.audio.play('reload', { vol: 0.6 }); g.save(false); }
    if (it.tune) st.tuning[it.tune[0]] = it.tune[1];
    if (it.gun) { g.combat.give(it.gun); g.hud.big(it.name, 'passed', 'Gekauft · Taste ' + (WEAPON_ORDER.indexOf(it.gun) + 1) + ' / WAFFE wechselt', 3000); g.save(false); }
    if (it.repair) { const v = p.vehicle; v.phys.health = 1000; v.phys.engineOn = true; v.damage = 0; v.smoke = 0; g.hud.notify('Auto gewaschen und repariert.'); }
    if (it.sleep) { this.close(); this.sleep(); return; }
    if (it.upgrade || it.tune) g.save(false);
    this._refresh();
  }

  _buyHome(id, btn) {
    const g = this.game, h = HOMES.find((x) => x.id === id); if (!h || this.st.homes.includes(id)) return;
    if (!this._pay(h.price, btn)) return;
    this.st.homes = [...this.st.homes, id]; this._refreshHomeMarkers();
    g.hud.big('Zuhause gekauft', 'passed', h.name, 3000); g.save(false);
    this._refresh();
  }

  _canDress() { return /^man_/.test(this.game.player.char.key || ''); }
  _outfit(id, btn) {
    const g = this.game, st = this.st, o = OUTFITS.find((x) => x.id === id); if (!o) return;
    if (!st.outfits.includes(id)) { if (!this._pay(o.price, btn)) return; st.outfits = [...st.outfits, id]; }
    st.outfit = id; this.applyOutfit(); g.save(false); this._refresh();
  }
  /** Colours the player's clothes with the chosen outfit. */
  applyOutfit() {
    const o = OUTFITS.find((x) => x.id === this.st.outfit) || OUTFITS[0];
    if (!this._canDress()) return;
    this.game.player.char.mesh.traverse((m) => {
      if (!m.isMesh) return; const n = (m.material.name || '').toLowerCase();
      if (/outfit_top/.test(n)) m.material.color.setRGB(...o.top);
      else if (/outfit_bottom/.test(n)) m.material.color.setRGB(...o.bottom);
      else if (/footwear/.test(n) && o.shoes) m.material.color.setRGB(...o.shoes);
      else if (/headwear/.test(n)) m.material.color.setRGB(...(o.hat || [1, 1, 1]));
    });
  }

  _homePanel(pl) {
    const g = this.game, h = pl.home;
    const p = this._panel(`<h2>${h.name}</h2><p class="shop-sub">Dein Zuhause · hier wachst du nach „Wasted“ auf</p>
      <div class="row shop-row"><label><b>Schlafen</b><br><small>Bis 8 Uhr morgens schlafen · volle Gesundheit · Spiel wird gespeichert</small></label><button class="btn" data-sleep>Schlafen</button></div>`);
    p.querySelector('[data-sleep]').addEventListener('click', () => { this.close(); this.sleep(); });
    void g;
  }

  /** Sleep: time jumps to 8:00, full health, save. */
  sleep() {
    const g = this.game;
    if (g.server && g.worldClock && g.mp.status === 'online') g.hud.notify('Auf dem Server läuft die Uhr für alle gleich – du ruhst dich nur aus.');
    else g.sky.setHour(8);
    g.player.health = 100;
    g.engine.finish.uniforms.flash.value = 1; g.engine.finish.uniforms.flashColor.value.setRGB(0, 0, 0);
    g.hud.big('Ausgeschlafen', 'passed', 'Volle Gesundheit · Spiel gespeichert', 2500);
    g.save(false);
  }

  /** Summary for the pause menu. */
  overviewHTML() {
    const st = this.st;
    const own = SHOPS.filter((d) => st.biz[d.id]);
    const homes = HOMES.filter((h) => st.homes.includes(h.id));
    const t = this.tune, up = st.upgrades;
    const list = own.length ? own.map((d) => `<div class="row shop-row"><label><b>${d.name}</b><br><small>${d.kind} · Stufe ${st.biz[d.id]}</small></label><b>${$(this.incomeOf(d))}/h</b></div>`).join('') : '<p class="shop-note">Noch keine Geschäfte. Geschäfte findest du als gelbe Quadrate auf der Karte – dort mit <kbd>E</kbd> ansehen und kaufen.</p>';
    const extras = [
      ...homes.map((h) => h.name),
      t.power > 1 ? `Motor-Tuning +${Math.round((t.power - 1) * 100)} %` : '', st.tuning.brakes ? 'Sportbremsen' : '', st.tuning.tyres ? 'Sportreifen' : '', st.tuning.armor ? 'Panzerung' : '',
      up.mag ? 'Erweitertes Magazin' : '', up.reload ? 'Schnellladegriff' : '',
      st.outfits.length > 1 ? `${st.outfits.length - 1} ${st.outfits.length === 2 ? 'Outfit' : 'Outfits'}` : '',
    ].filter(Boolean);
    return `<h2>Mein Besitz</h2><p class="shop-sub">Einnahmen: <b>${$(this.incomePerHour)}</b> pro Spielstunde · insgesamt verdient: <b>${$(st.stats.bizIncome || 0)}</b></p>
      <h3>Geschäfte</h3>${list}<h3>Sonstiges</h3><p class="shop-note">${extras.length ? extras.join(' · ') : 'Noch nichts – schau in den Läden vorbei!'}</p>`;
  }
}

const rgb = (c) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(',')})`;
