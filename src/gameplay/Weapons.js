import * as THREE from 'three';

/**
 * Firearms: stats, purchase data and the 3D models.
 * Models: pistol and sniper rifle are CC0 Poly Haven scans (service_pistol, bolt_action_rifle_7_62); assault rifle,
 * rocket launcher and minigun are built from simple shapes and dressed with CC0 Poly Haven PBR photo textures
 * (blue_metal_plate as blued steel, rubber_tiles as black polymer, green_metal_rust as the olive launcher tube,
 * dark_wood as the walnut stock and pump of the shotgun).
 * Texture tiers: 4K on the "ultra" preset, 2K on "high", 1K on everything else and on phones/tablets. Weapon assets
 * are only loaded when a weapon is first shown (no extra download or video memory for weapons nobody carries).
 *
 * Model convention: origin = where the right hand holds the grip, +Z = muzzle direction, +Y = up.
 */
export const WEAPON = { FIST: 0, PISTOL: 1, GRENADE: 2, RIFLE: 3, SNIPER: 4, ROCKET: 5, MINIGUN: 6, SHOTGUN: 7 };

/** Guns (everything that fires). hitK = damage key on the server. */
export const GUNS = {
  [WEAPON.PISTOL]: { key: 'pistol', name: 'Pistole', label: 'PISTOLE', mag: 12, gap: 0.22, reload: 1.3, spread: 0.002, range: 150, soldier: 34, veh: 40, ped: 7, hitK: 'pistol', sound: 'shot', shake: 0.015, muzzle: [0, 0.062, 0.175] },
  [WEAPON.RIFLE]: { key: 'rifle', name: 'Sturmgewehr „Vanta 556“', label: 'STURMGEWEHR', mag: 30, gap: 0.095, reload: 2.0, auto: true, spread: 0.011, range: 220, soldier: 26, veh: 32, ped: 8, hitK: 'rifle', sound: 'rifle', shake: 0.012, long: true, muzzle: [0, 0.055, 0.6], price: 14000, desc: 'Vollautomatisch · 30 Schuss · Taste 4' },
  [WEAPON.SNIPER]: { key: 'sniper', name: 'Scharfschützengewehr „Kestrel .308“', label: 'SCHARFSCHÜTZE', mag: 5, gap: 1.25, reload: 2.8, spread: 0, range: 650, soldier: 120, veh: 160, ped: 12, hitK: 'sniper', sound: 'sniper', shake: 0.05, long: true, scope: true, muzzle: [0, 0.06, 0.93], price: 22000, desc: 'Zielfernrohr (rechte Maustaste) · 5 Schuss · Taste 5' },
  [WEAPON.ROCKET]: { key: 'rocket', name: 'Raketenwerfer „Typhon RL“', label: 'RAKETENWERFER', mag: 1, gap: 0.8, reload: 2.4, spread: 0, range: 450, rocket: true, sound: 'rocket', shake: 0.08, long: true, shoulder: true, muzzle: [0, 0.11, 0.72], price: 48000, desc: 'Rakete mit Sprengkopf (Radius 9 m) · Taste 6' },
  [WEAPON.MINIGUN]: { key: 'minigun', name: 'Minigun „Mähwerk M6“', label: 'MINIGUN', mag: 300, gap: 0.05, reload: 4.2, auto: true, spin: 0.55, spread: 0.028, range: 200, soldier: 18, veh: 26, ped: 9, hitK: 'minigun', sound: 'minigun', shake: 0.008, long: true, heavy: true, muzzle: [0, -0.02, 0.86], price: 80000, desc: '20 Schuss pro Sekunde · läuft kurz an · Taste 7' },
  [WEAPON.SHOTGUN]: { key: 'shotgun', name: 'Pump-Schrotflinte „Brandung 12“', label: 'SCHROTFLINTE', mag: 6, gap: 0.82, reload: 2.7, pellets: 8, spread: 0.05, range: 48, soldier: 13, veh: 9, ped: 10, hitK: 'shotgun', sound: 'shotgun', shake: 0.045, long: true, pump: true, muzzle: [0, 0.062, 0.74], price: 9500, desc: '8 Schrotkugeln pro Schuss · stark auf kurze Distanz · Taste 8' },
};
/** Number keys 1-7 and the order of the weapon switch. */
export const WEAPON_ORDER = [WEAPON.FIST, WEAPON.PISTOL, WEAPON.GRENADE, WEAPON.RIFLE, WEAPON.SNIPER, WEAPON.ROCKET, WEAPON.MINIGUN, WEAPON.SHOTGUN];
export const isGun = (w) => !!GUNS[w];

/** Texture tier for weapons: '4k' | '2k' | '1k'. */
export function weaponTier(settings) {
  if (settings?.mobile) return '1k';
  const p = settings?.get?.('preset');
  return p === 'ultra' ? '4k' : p === 'high' ? '2k' : '1k';
}
const TEX_DIR = { '4k': 'tex4k', '2k': 'tex', '1k': 'tex1k' };

/** Rewrites the UVs as a box projection in metres (photo textures keep their real size on every part). */
export function uvMeters(geo, perMeter) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (nx >= ny && nx >= nz) uv.setXY(i, z * perMeter, y * perMeter);
    else if (ny >= nz) uv.setXY(i, x * perMeter, z * perMeter);
    else uv.setXY(i, x * perMeter, y * perMeter);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Shared weapon materials (photo textures are attached once loaded). */
class WeaponMaterials {
  constructor(engine, assets, tier) {
    this.engine = engine; this.assets = assets; this.dir = TEX_DIR[tier];
    const std = (o) => engine.prepMaterial(new THREE.MeshStandardMaterial(o));
    this.steel = std({ color: 0x5a5e66, metalness: 1, roughness: 1 });       // blued, worn gun steel
    this.dark = std({ color: 0x34373c, metalness: 1, roughness: 1 });        // barrels, darker
    this.polymer = std({ color: 0xffffff, metalness: 0, roughness: 1 });     // black polymer furniture
    this.olive = std({ color: 0xffffff, metalness: 1, roughness: 1 });       // launcher tube
    this.wood = std({ color: 0xffffff, metalness: 0, roughness: 1 });        // shotgun stock and pump (oiled walnut)
    this.glass = std({ color: 0x1a2a30, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55 });
    this.emissive = std({ color: 0x220000, emissive: new THREE.Color(3, 0.2, 0.1), roughness: 0.4 }); // red dot
    this._sets = {};
  }
  /** Loads the photo set for these materials (once). */
  use(set) {
    if (this._sets[set]) return this._sets[set];
    const mats = { blue_metal_plate: [this.steel, this.dark], rubber_tiles: [this.polymer], green_metal_rust: [this.olive], dark_wood: [this.wood] }[set];
    this._sets[set] = this.assets.pbr(set, { dir: this.dir }).then((t) => {
      for (const m of mats) { Object.assign(m, t); m.needsUpdate = true; }
    }).catch(() => { /* keep the plain colours */ });
    return this._sets[set];
  }
}

// ------------------------------------------------------------------ procedural models (+Z forward, grip at origin)
function part(geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, k = 2.2) {
  const m = new THREE.Mesh(uvMeters(geo, k), mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; return m;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cylZ = (r0, r1, len, seg = 16) => new THREE.CylinderGeometry(r0, r1, len, seg).rotateX(Math.PI / 2); // along Z

function buildRifle(M) {
  const g = new THREE.Group();
  M.use('blue_metal_plate'); M.use('rubber_tiles');
  g.add(
    part(box(0.052, 0.075, 0.3), M.steel, 0, 0.045, 0.1),                     // receiver
    part(box(0.03, 0.018, 0.42), M.dark, 0, 0.09, 0.15),                       // top rail
    part(box(0.06, 0.066, 0.26), M.polymer, 0, 0.05, 0.38),                    // handguard
    part(cylZ(0.0115, 0.0115, 0.26), M.dark, 0, 0.055, 0.6),                  // barrel
    part(cylZ(0.017, 0.017, 0.055, 8), M.dark, 0, 0.055, 0.74),               // muzzle brake
    part(box(0.008, 0.045, 0.012), M.dark, 0, 0.1, 0.5),                       // front sight post
    part(box(0.034, 0.17, 0.07), M.polymer, 0, -0.06, 0.14, -0.22),           // curved magazine (angled)
    part(box(0.034, 0.1, 0.045), M.polymer, 0, -0.04, -0.005, 0.3),           // pistol grip
    part(box(0.014, 0.04, 0.05), M.steel, 0, 0.0, 0.05),                       // trigger guard
    part(box(0.046, 0.06, 0.2), M.polymer, 0, 0.04, -0.14),                   // stock
    part(box(0.05, 0.11, 0.03), M.polymer, 0, 0.02, -0.25),                   // butt pad
    part(cylZ(0.016, 0.016, 0.07), M.steel, 0, 0.122, 0.12),                  // red-dot sight
  );
  const lens = part(new THREE.CircleGeometry(0.012, 12), M.emissive, 0, 0.122, 0.085, 0, Math.PI); g.add(lens);
  return g;
}

function buildLauncher(M) {
  const g = new THREE.Group();
  M.use('green_metal_rust'); M.use('blue_metal_plate'); M.use('rubber_tiles');
  const tube = part(cylZ(0.055, 0.055, 1.1, 20), M.olive, 0, 0.11, 0.17, 0, 0, 0, 1.6);
  g.add(tube,
    part(cylZ(0.064, 0.064, 0.08, 20), M.dark, 0, 0.11, 0.7),                 // front ring
    part(cylZ(0.07, 0.058, 0.1, 20), M.dark, 0, 0.11, -0.39),                 // rear blast cone
    part(box(0.04, 0.12, 0.05), M.polymer, 0, -0.01, 0.0, 0.2),               // rear grip
    part(box(0.04, 0.11, 0.05), M.polymer, 0, -0.0, 0.3, 0.1),                // front grip
    part(box(0.05, 0.06, 0.16), M.steel, -0.07, 0.15, 0.25),                  // optical sight
    part(box(0.07, 0.02, 0.2), M.polymer, 0, 0.17, -0.1),                     // shoulder pad
  );
  // the loaded warhead sticks out of the front
  const head = new THREE.Group(); head.name = 'warhead';
  head.add(part(cylZ(0.045, 0.045, 0.08, 14), M.olive, 0, 0.11, 0.76), part(new THREE.ConeGeometry(0.045, 0.16, 14).rotateX(Math.PI / 2), M.dark, 0, 0.11, 0.88));
  g.add(head); g.userData.warhead = head;
  return g;
}

function buildMinigun(M) {
  const g = new THREE.Group();
  M.use('blue_metal_plate'); M.use('rubber_tiles');
  g.add(
    part(box(0.15, 0.15, 0.3), M.steel, 0, -0.02, 0.12),                      // motor housing
    part(cylZ(0.085, 0.085, 0.06, 18), M.dark, 0, -0.02, 0.3),                // barrel clamp rear
    part(box(0.03, 0.12, 0.04), M.polymer, 0, -0.02, -0.03),                  // rear spade grip (hand)
    part(box(0.03, 0.04, 0.22), M.steel, 0, 0.08, 0.1),                       // carry handle bar
    part(box(0.03, 0.06, 0.03), M.steel, 0, 0.05, 0.2),
    part(box(0.03, 0.06, 0.03), M.steel, 0, 0.05, 0.0),
    part(box(0.12, 0.16, 0.2), M.polymer, -0.15, -0.1, 0.1),                  // ammo box
    part(box(0.05, 0.03, 0.18), M.steel, -0.08, -0.03, 0.14, 0, 0, 0.5),      // feed chute
  );
  const spin = new THREE.Group(); spin.position.set(0, -0.02, 0.3); spin.name = 'barrels';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    spin.add(part(cylZ(0.011, 0.011, 0.56, 8), M.dark, Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0.28));
  }
  spin.add(part(cylZ(0.065, 0.065, 0.04, 18), M.dark, 0, 0, 0.42), part(cylZ(0.06, 0.06, 0.03, 18), M.dark, 0, 0, 0.55));
  g.add(spin); g.userData.barrels = spin;
  return g;
}

/** Pump shotgun: blued receiver, barrel over the magazine tube, walnut stock and a sliding pump (userData.pump). */
function buildShotgun(M) {
  const g = new THREE.Group();
  M.use('blue_metal_plate'); M.use('dark_wood');
  g.add(
    part(box(0.05, 0.072, 0.27), M.steel, 0, 0.04, 0.09),                      // receiver
    part(box(0.052, 0.012, 0.03), M.dark, 0, 0.0, 0.22),                       // receiver front lip
    part(cylZ(0.0135, 0.0135, 0.54, 14), M.dark, 0, 0.062, 0.47),             // barrel
    part(cylZ(0.0115, 0.0115, 0.42, 12), M.dark, 0, 0.026, 0.43),             // magazine tube
    part(cylZ(0.013, 0.013, 0.03, 12), M.steel, 0, 0.026, 0.645),             // magazine cap
    part(box(0.012, 0.042, 0.016), M.steel, 0, 0.044, 0.64),                   // barrel band
    part(new THREE.SphereGeometry(0.0055, 8, 6), M.steel, 0, 0.08, 0.725),    // bead sight
    part(box(0.012, 0.014, 0.05), M.dark, 0, 0.083, 0.09),                     // rear sight rib
    part(box(0.016, 0.035, 0.06), M.steel, 0, 0.0, 0.03),                      // trigger guard
    part(box(0.006, 0.022, 0.008), M.dark, 0, 0.002, 0.04, 0.3),               // trigger
    part(box(0.012, 0.03, 0.05), M.dark, 0.026, 0.035, 0.07),                  // ejection port cover
    // walnut stock: wrist, comb and the butt with a dark recoil pad
    part(box(0.04, 0.06, 0.1), M.wood, 0, 0.03, -0.065, 0.12, 0, 0, 3),
    part(box(0.044, 0.09, 0.26), M.wood, 0, 0.0, -0.22, 0.1, 0, 0, 3),
    part(box(0.046, 0.125, 0.06), M.wood, 0, -0.012, -0.33, 0.06, 0, 0, 3),
    part(box(0.048, 0.13, 0.02), M.dark, 0, -0.014, -0.37, 0.06),
  );
  // pump fore-end: slides back after every shot (Combat moves userData.pump)
  const pump = new THREE.Group(); pump.name = 'pump';
  pump.add(part(box(0.05, 0.052, 0.17), M.wood, 0, 0.028, 0.4, 0, 0, 0, 3));
  for (let i = 0; i < 4; i++) pump.add(part(box(0.0512, 0.0532, 0.004), M.dark, 0, 0.028, 0.35 + i * 0.033)); // grip grooves
  pump.add(part(box(0.006, 0.01, 0.2), M.dark, 0.022, 0.04, 0.27), part(box(0.006, 0.01, 0.2), M.dark, -0.022, 0.04, 0.27)); // action bars
  g.add(pump);
  return g;
}

/** The flying rocket (id ROCKET + 100): olive body, dark warhead, four fins; +Z = flight direction. */
function buildRocket(M) {
  const g = new THREE.Group();
  M.use('green_metal_rust'); M.use('blue_metal_plate');
  g.add(part(cylZ(0.045, 0.045, 0.5, 14), M.olive, 0, 0, 0), part(new THREE.ConeGeometry(0.045, 0.18, 14).rotateX(Math.PI / 2), M.dark, 0, 0, 0.34),
    part(cylZ(0.03, 0.04, 0.08, 12), M.dark, 0, 0, -0.29));
  for (let i = 0; i < 4; i++) { const f = part(box(0.004, 0.08, 0.12), M.dark, 0, 0, -0.2); f.rotation.z = (i * Math.PI) / 2; f.position.set(Math.sin(f.rotation.z) * -0.06, Math.cos(f.rotation.z) * 0.06, -0.2); g.add(f); }
  return g;
}
export const ROCKET_MODEL = WEAPON.ROCKET + 100;

// ------------------------------------------------------------------ scanned models
const SCANS = {
  [WEAPON.PISTOL]: { file: 'service_pistol', grip: [-0.002, -0.022], scale: 1 },
  [WEAPON.SNIPER]: { file: 'bolt_action_rifle_7_62', grip: [-0.305, -0.035], scale: 1 },
};

/** Builds and caches weapon models; instances are cheap clones that share geometry and materials. */
export class WeaponModels {
  constructor(engine, assets, settings) {
    this.engine = engine; this.assets = assets; this.tier = weaponTier(settings);
    this.M = new WeaponMaterials(engine, assets, this.tier);
    this.templates = {}; this.loading = {};
  }

  /** Template of a weapon (resolves when its model is ready). */
  template(id) {
    if (this.templates[id]) return Promise.resolve(this.templates[id]);
    if (this.loading[id]) return this.loading[id];
    let p;
    const scan = SCANS[id];
    if (scan) {
      p = this.assets.model(`weapons/${scan.file}_${this.tier}.glb`).then((gltf) => {
        const pivot = new THREE.Group(), m = gltf.scene.clone(true);
        m.rotation.y = -Math.PI / 2;                       // model +X (muzzle) -> +Z
        m.position.set(0, -scan.grip[1], scan.grip[0]);    // grip point -> origin
        m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.material = this.engine.prepMaterial(o.material); } });
        pivot.add(m); return pivot;
      });
    } else {
      const build = { [WEAPON.RIFLE]: buildRifle, [WEAPON.ROCKET]: buildLauncher, [WEAPON.MINIGUN]: buildMinigun, [WEAPON.SHOTGUN]: buildShotgun, [ROCKET_MODEL]: buildRocket }[id];
      p = Promise.resolve(build ? build(this.M) : new THREE.Group());
    }
    this.loading[id] = p.then((t) => { this.templates[id] = t; delete this.loading[id]; return t; })
      .catch((e) => { console.warn('weapon model failed', id, e); delete this.loading[id]; return null; });
    return this.loading[id];
  }

  /** A new weapon object (filled as soon as the model is loaded). userData.muzzle marks the muzzle. */
  create(id) {
    const root = new THREE.Group(); root.name = 'weapon-' + id; root.userData.id = id;
    const def = GUNS[id];
    const muzzle = new THREE.Object3D(); muzzle.position.fromArray(def?.muzzle || [0, 0, 0.2]); root.add(muzzle);
    root.userData.muzzle = muzzle;
    this.template(id).then((t) => {
      if (!t) return;
      const inst = t.clone(true); root.add(inst);
      inst.traverse((o) => { if (o.name === 'barrels') root.userData.barrels = o; if (o.name === 'warhead') root.userData.warhead = o; if (o.name === 'pump') root.userData.pump = o; });
    });
    return root;
  }
}
