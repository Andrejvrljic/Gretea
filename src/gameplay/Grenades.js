import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../physics/Physics.js';
import { makeCanvas, canvasTexture, patchMaterial } from '../core/utils.js';
import { NOISE_GLSL, addNoiseUniform } from '../world/Materials.js';
import { BEACH, BAY, CITY_EDGE, CITY_MIN, SPACING, ROAD_HALF, SIDEWALK, SEA_LEVEL, DISTRICT } from '../world/CityLayout.js';
import { Ragdoll } from '../entities/Ragdoll.js';
import { armRig } from './Combat.js';

/**
 * Hand grenades: thrown with a ballistic arc (physics body, bounces), explode after a 3 s fuse.
 * The blast damages everything in its radius (pedestrians, players, cars), knocks over palms, street lights
 * and traffic signals, leaves a crater whose texture matches the ground it hit (burnt soil, broken concrete /
 * asphalt, sand) and scorches walls. On the ground the crater is real 3D: a bowl you can walk and drive into
 * (own collider, the ground colliders get a hole), and every further blast in it digs deeper and wider.
 * Everything repairs itself 3 minutes after it was destroyed.
 * Crater / scorch textures: Poly Haven (CC0) – burned_ground_01, concrete_debris, coast_sand_04, damaged_plaster.
 */
export { MAX_GRENADES } from './Combat.js';
const FUSE = 3.0, THROW_SPEED = 17, BASE_BLAST_R = 9, BLAST_R = BASE_BLAST_R, CRATER_R = 2.8, RESET_S = 180, MAX_DEBRIS = 40;
const SURF = { dirt: 'burned_ground_01', rubble: 'concrete_debris', sand: 'coast_sand_04', wall: 'damaged_plaster' };
const TILE = { dirt: 2.6, rubble: 2.2, sand: 2.4, wall: 2.0 }; // metres per texture repeat
const TINT = { dirt: 0.85, rubble: 0.58, sand: 1.0, wall: 0.8 }; // matches the brightness of the surrounding surface

// 3D craters: a crater site is a 32 x 32 m patch of ground (0.5 m grid) that every blast inside it deepens.
// Each blast digs a bowl below the CURRENT floor (so repeated blasts dig deeper) and widens it so the walls
// stay walkable (max. gradient WALL); the ground colliders get a hole and the crater brings its own collider.
const SITE_HALF = 16, CELL = 0.5, STAMP_D = 0.85, MAX_DEPTH = 3.2, WALL = 0.8, RIM = 1.38, MAX_SITES = 10, MAX_ROCKS = 96;
const SITE_N = Math.round(2 * SITE_HALF / CELL) + 1;
/** Deterministic random numbers from a position (every client digs the same crater). */
function seededRandom(x, z) {
  let a = (Math.imul(Math.round(x * 8) | 0, 374761393) ^ Math.imul(Math.round(z * 8) | 0, 668265263)) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
const DOWN = { x: 0, y: -1, z: 0 };

function spriteTex(stops, size = 128) {
  const c = makeCanvas(size, size), g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  return canvasTexture(c, { mipmaps: false });
}
/** Soft, irregular smoke puff (several overlapping blobs). */
function smokeTex() {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d');
  for (let i = 0; i < 9; i++) {
    const x = S / 2 + (Math.random() - 0.5) * S * 0.28, y = S / 2 + (Math.random() - 0.5) * S * 0.28, r = S * (0.16 + Math.random() * 0.14); // stays inside the sprite (no hard edges)
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  }
  return canvasTexture(c, { mipmaps: false });
}

/** Small hand grenade (~10 cm), body along +Y. */
export function grenadeMesh(engine) {
  const g = new THREE.Group(); g.name = 'grenade';
  const body = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x3b4430, roughness: 0.65, metalness: 0.25 }));
  const metal = engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.35, metalness: 0.9 }));
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), body); b.scale.set(1, 1.25, 1);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.03, 10), metal); top.position.y = 0.048;
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.07, 0.006), metal); lever.position.set(0.026, 0.02, 0); lever.rotation.z = -0.18;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0025, 4, 12), metal); ring.position.set(-0.018, 0.06, 0);
  g.add(b, top, lever, ring);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export class Grenades {
  constructor(game) {
    this.game = game;
    const e = game.engine;
    this.group = new THREE.Group(); this.group.name = 'grenades'; e.scene.add(this.group);
    this.template = grenadeMesh(e);
    this.hand = this.template.clone(); this.hand.visible = false; e.scene.add(this.hand);
    this.live = [];        // flying grenades {mesh, body, t}
    this.events = [];      // destruction to repair: {t, craters, items, debris}
    this.sites = [];       // 3D crater sites (see _crater3d)
    this.debrisCount = 0;
    this.flash = 0;
    this.mats = {};        // surface -> Promise<material>
    this._buildFx();
    this._buildPreview();
    // spatial grid of destructible objects (20 m cells)
    this.grid = new Map();
    for (const it of game.city.destructibles || []) {
      const k = Math.floor(it.x / 20) + ',' + Math.floor(it.z / 20);
      if (!this.grid.has(k)) this.grid.set(k, []);
      this.grid.get(k).push(it);
    }
  }

  // ------------------------------------------------------------------ textures / materials
  _texDirs() {
    const a = this.game.assets, preset = this.game.settings.get('preset');
    if (a.texDir === 'tex1k') return ['tex1k', 'tex1k'];
    return preset === 'ultra' ? ['tex4k', 'tex'] : ['tex', 'tex']; // 4K colour + normal on Ultra, packed AO/roughness in 2K
  }
  /** Loads the crater / scorch textures in the background (called when grenades are owned or bought). */
  prepare() {
    if (this._prepared) return; this._prepared = true;
    for (const k of Object.keys(SURF)) this._material(k);
    setTimeout(() => this._flatGround(), 2000); // scan once ahead of the first 3D crater (no hitch at the blast)
    // compile the crater shaders in the background once the textures are there (no hitch at the first blast)
    Promise.all(Object.keys(SURF).map((k) => this.mats[k])).then((sets) => {
      const e = this.game.engine, r = e.renderer, tmp = [];
      // upload the (up to 4K) textures one by one, spread over a few seconds instead of all at the first blast
      const texs = sets.filter(Boolean).flatMap((x) => [x.map, x.nor, x.arm]);
      const up = (i) => { if (i >= texs.length) return; try { r.initTexture(texs[i]); } catch { /* optional */ } setTimeout(() => up(i + 1), 250); };
      up(0);
      for (const set of sets) if (set) {
        const a = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), this._decalMaterial(set, set.kind === 'wall', 1));
        const b = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), set.rock);
        const geo = new THREE.PlaneGeometry(0.01, 0.01); geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(12).fill(1), 3));
        const c = new THREE.Mesh(geo, set.bowl);
        a.receiveShadow = b.receiveShadow = b.castShadow = c.receiveShadow = c.castShadow = true; tmp.push(a, b, c);
      }
      tmp.push(new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), this._capMat()));
      const grp = new THREE.Group(); grp.add(...tmp); e.scene.add(grp);
      // the materials are kept alive: disposing them would release the compiled programs again
      const done = () => { grp.removeFromParent(); this._keep = tmp.map((m) => m.material); };
      try { if (r.compileAsync) r.compileAsync(grp, e.camera, e.scene).then(done, done); else { r.compile(grp, e.camera, e.scene); done(); } } catch { done(); }
    });
  }
  _material(kind) {
    if (this.mats[kind]) return this.mats[kind];
    const a = this.game.assets, [d, dArm] = this._texDirs(), n = SURF[kind];
    this.mats[kind] = Promise.all([
      a.texture(`${d}/${n}_diff.jpg`), a.texture(`${d}/${n}_nor.jpg`, { srgb: false }), a.texture(`${dArm}/${n}_arm.jpg`, { srgb: false }),
    ]).then(([map, nor, arm]) => {
      const rock = this.game.engine.prepMaterial(new THREE.MeshStandardMaterial({ map, normalMap: nor, roughnessMap: arm, aoMap: arm }));
      // the real (3D) crater surface: same texture in world-space uv, darkened towards the floor by vertex colours
      const bowl = this.game.engine.prepMaterial(new THREE.MeshStandardMaterial({ map, normalMap: nor, roughnessMap: arm, aoMap: arm, vertexColors: true }));
      bowl.color.setScalar(TINT[kind]); bowl.normalScale.set(1.3, 1.3);
      return { map, nor, arm, rock, bowl, kind };
    }).catch((err) => { console.warn('crater textures', err); return null; });
    return this.mats[kind];
  }
  /** One material per crater (own seed + fade); the shader is shared (same program). */
  _decalMaterial(set, wall, radius, real = false) {
    const e = this.game.engine;
    const m = new THREE.MeshStandardMaterial({
      map: set.map, normalMap: set.nor, roughnessMap: set.arm, aoMap: set.arm, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    m.normalScale.set(1.5, 1.5);
    e.prepMaterial(m);
    const U = m.userData.u = { cSeed: { value: Math.random() * 10 }, cFade: { value: 0 }, cR: { value: radius }, cTile: { value: TILE[set.kind] }, cWall: { value: wall ? 1 : 0 }, cTint: { value: TINT[set.kind] }, cReal: { value: real ? 1 : 0 } };
    const swap = (chunk) => THREE.ShaderChunk[chunk].replace(/v(Map|NormalMap|RoughnessMap|AoMap|MetalnessMap)Uv/g, 'cUv');
    patchMaterial(m, 'crater', (shader) => {
      Object.assign(shader.uniforms, U); addNoiseUniform(shader);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vCW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvC = uv * 2.0 - 1.0; vCW = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vCW; uniform float cSeed, cFade, cR, cTile, cWall, cTint, cReal;\n' + NOISE_GLSL)
        .replace('#include <map_fragment>', /* glsl */`
  float cN = fbm(vC * 7.0 + cSeed * 13.0), cN2 = fbm(vC * 21.0 + cSeed * 5.0);
  float cr = length(vC) + (cN - 0.5) * 0.34 + (cN2 - 0.5) * 0.1;
  float bowl = 1.0 - smoothstep(0.0, 0.62, cr);
  // parallax: the bowl is drawn on the surface, its depth is faked by shifting the texture along the view ray
  vec3 cV = normalize(cameraPosition - vCW);
  float cDepth = cWall > 0.5 || cReal > 0.5 ? 0.0 : 0.6 * bowl * bowl; // real craters have real depth
  vec2 cOff = -vec2(cV.x, -cV.z) / max(cV.y, 0.3) * cDepth;
  vec2 cUv = (vC * cR + cOff) / cTile + vec2(cSeed * 3.1, cSeed * 1.7);
` + swap('map_fragment') + /* glsl */`
  float cEdge = 1.0 - smoothstep(0.7, 1.0, cr);
  float cSoot = 1.0 - smoothstep(0.2, 1.08, cr + (cN2 - 0.5) * 0.35);
  diffuseColor.rgb *= cTint;
  diffuseColor.rgb *= mix(1.0, 0.2, cSoot * 0.85);
  diffuseColor.rgb *= mix(1.0, 0.55, bowl * (1.0 - max(cWall, cReal)));
  diffuseColor.a = cEdge * cFade;`)
        .replace('#include <normal_fragment_begin>', swap('normal_fragment_begin'))
        .replace('#include <normal_fragment_maps>', swap('normal_fragment_maps') + /* glsl */`
  if (cWall < 0.5 && cReal < 0.5) {
    // slope of the bowl (towards the centre) and of the raised rim (outwards)
    float cl = max(length(vC), 1e-3);
    float k = smoothstep(0.05, 0.3, cr) * (1.0 - smoothstep(0.42, 0.66, cr)) * 0.9 - smoothstep(0.66, 0.78, cr) * (1.0 - smoothstep(0.84, 0.98, cr)) * 0.7;
    vec3 tilt = vec3(-vC.x / cl * k, 0.0, vC.y / cl * k);
    normal = normalize(normal + (viewMatrix * vec4(tilt, 0.0)).xyz);
  }`)
        .replace('#include <roughnessmap_fragment>', swap('roughnessmap_fragment'))
        .replace('#include <aomap_fragment>', swap('aomap_fragment'));
    });
    return m;
  }

  // ------------------------------------------------------------------ effects
  _buildFx() {
    const e = this.game.engine;
    const fire = spriteTex([[0, 'rgba(255,250,220,1)'], [0.25, 'rgba(255,190,80,0.95)'], [0.6, 'rgba(230,90,20,0.6)'], [1, 'rgba(120,30,0,0)']]);
    const flash = spriteTex([[0, 'rgba(255,255,240,1)'], [0.3, 'rgba(255,220,150,0.6)'], [1, 'rgba(255,160,60,0)']]);
    const smoke = smokeTex();
    const chunk = spriteTex([[0, 'rgba(40,34,28,1)'], [0.6, 'rgba(30,26,22,0.9)'], [1, 'rgba(20,18,16,0)']], 32);
    const spark = spriteTex([[0, 'rgba(255,240,200,1)'], [0.4, 'rgba(255,170,60,0.8)'], [1, 'rgba(255,100,20,0)']], 32);
    this.fx = [];
    const add = (n, kind, mat) => { for (let i = 0; i < n; i++) { const s = new THREE.Sprite(mat.clone()); s.visible = false; s.frustumCulled = false; this.group.add(s); this.fx.push({ o: s, kind, t: 0, life: 0, v: new THREE.Vector3(), s0: 1, s1: 1 }); } };
    add(2, 'flash', new THREE.SpriteMaterial({ map: flash, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, color: new THREE.Color(3, 2.6, 2) }));
    add(16, 'fire', new THREE.SpriteMaterial({ map: fire, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, color: new THREE.Color(2.2, 1.6, 1.1) }));
    add(40, 'smoke', new THREE.SpriteMaterial({ map: smoke, depthWrite: false, transparent: true, fog: false, color: 0x4a4540 }));
    add(16, 'dust', new THREE.SpriteMaterial({ map: smoke, depthWrite: false, transparent: true, fog: false, color: 0x8a7a66 }));
    add(60, 'chunk', new THREE.SpriteMaterial({ map: chunk, depthWrite: false, transparent: true, fog: false }));
    add(40, 'spark', new THREE.SpriteMaterial({ map: spark, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, color: new THREE.Color(2.5, 1.8, 1) }));
    add(16, 'splash', new THREE.SpriteMaterial({ map: smoke, depthWrite: false, transparent: true, fog: false, color: 0xe8f2f4 }));
  }
  _get(kind) {
    let best = null;
    for (const f of this.fx) if (f.kind === kind) { if (!f.o.visible) return f; if (!best || f.t / f.life > best.t / best.life) best = f; }
    return best;
  }
  _emit(kind, pos, life, s0, s1, vel, opacity = 1) {
    const f = this._get(kind); if (!f) return;
    f.o.position.copy(pos); f.o.visible = true; f.t = 0; f.life = life; f.s0 = s0; f.s1 = s1; f.v.copy(vel); f.op = opacity;
    f.o.material.rotation = Math.random() * 6.28; f.o.material.opacity = opacity; f.o.scale.setScalar(s0);
  }
  /** Compiles every effect shader during loading (no hitch at the first explosion). */
  warm(pos, on = true) {
    for (const f of this.fx) { f.o.visible = on; f.o.position.copy(pos); f.t = 0; f.life = 0.01; }
    this.hand.visible = this.arc.visible = this.ring.visible = on;
    this.hand.position.copy(pos); this.ring.position.copy(pos);
  }

  _buildPreview() {
    const n = 64;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.arc = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xffd27a, dashSize: 0.35, gapSize: 0.22, transparent: true, opacity: 0.9, depthTest: true, fog: false }));
    this.arc.frustumCulled = false; this.arc.visible = false; this.arc.renderOrder = 5;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff6040, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
    ring.visible = false; this.ring = ring;
    this.group.add(this.arc, ring);
  }

  // ------------------------------------------------------------------ throwing
  _launch() {
    const g = this.game, p = g.player, cam = g.engine.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    dir.y += 0.28; dir.normalize();
    const from = new THREE.Vector3(p.position.x, p.position.y + 1.75, p.position.z).addScaledVector(new THREE.Vector3(dir.x, 0, dir.z).normalize(), 0.45);
    return { from, vel: dir.multiplyScalar(THROW_SPEED) };
  }
  /** Shows the predicted flight path while aiming (dashed arc + landing marker). */
  preview(show) {
    this.arc.visible = this.ring.visible = false;
    if (!show) return;
    const g = this.game, { from, vel } = this._launch();
    const pos = this.arc.geometry.attributes.position, n = pos.count, dt = 0.05;
    const p = from.clone(), v = vel.clone(); let i = 0, hit = null;
    for (; i < n; i++) {
      pos.setXYZ(i, p.x, p.y, p.z);
      const len = v.length() * dt; _v.copy(v).normalize();
      const h = g.physics.raycast(p, _v, len, groups(0xffff, GROUP.STATIC | GROUP.VEHICLE));
      if (h) { hit = h; p.addScaledVector(_v, h.toi); i++; pos.setXYZ(Math.min(i, n - 1), p.x, p.y, p.z); i++; break; }
      p.addScaledVector(v, dt); v.y -= 9.81 * dt;
    }
    for (let k = i; k < n; k++) pos.setXYZ(k, p.x, p.y, p.z);
    pos.needsUpdate = true; this.arc.geometry.computeBoundingSphere(); this.arc.computeLineDistances();
    this.arc.visible = true;
    if (hit) { this.ring.position.set(p.x, p.y + 0.06, p.z); this.ring.visible = true; }
  }
  throw() {
    const g = this.game, { from, vel } = this._launch();
    const desc = RAPIER.RigidBodyDesc.dynamic().setTranslation(from.x, from.y, from.z).setLinvel(vel.x, vel.y, vel.z)
      .setAngvel({ x: Math.random() * 8 - 4, y: Math.random() * 8 - 4, z: 8 }).setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.6);
    const body = g.physics.world.createRigidBody(desc);
    g.physics.world.createCollider(RAPIER.ColliderDesc.ball(0.045).setDensity(900).setRestitution(0.32).setFriction(0.9)
      .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.STATIC | GROUP.VEHICLE | GROUP.DEBRIS)), body);
    const mesh = this.template.clone(); this.group.add(mesh);
    this.live.push({ mesh, body, t: 0 });
    this.prepare();
    g.audio.play('swing');
  }
  /** Grenade in the right hand while it is the selected weapon. */
  holdInHand(char, show) {
    this.hand.visible = show; if (!show) return;
    const r = armRig(char); if (!r) { this.hand.visible = false; return; }
    r.RightHand.updateWorldMatrix(true, false);
    r.RightHand.matrixWorld.decompose(this.hand.position, this.hand.quaternion, _s);
    // sit in the palm: a little past the wrist along the forearm direction
    _v.setFromMatrixPosition(r.RightForeArm.matrixWorld);
    _v2.copy(this.hand.position).sub(_v).normalize();
    this.hand.position.addScaledVector(_v2, 0.07);
  }

  // ------------------------------------------------------------------ explosion
  /**
   * Blast at `pos`. own = thrown by the local player (applies damage to peds / cars / our own player and tells the
   * server); remote explosions (other players) only show the effects and the destruction.
   */
  explode(pos, own = true, opts = {}) {
    const BLAST_R = BASE_BLAST_R * (opts.r || 1);
    const g = this.game, ph = g.physics, cam = g.engine.camera;
    const dist = cam.position.distanceTo(pos);
    // ground below: crater surface + water check
    const gh = ph.raycast({ x: pos.x, y: pos.y + 1.5, z: pos.z }, DOWN, 6, groups(0xffff, GROUP.STATIC));
    const groundY = gh ? gh.point.y : SEA_LEVEL;
    const water = !this.inCrater(pos.x, pos.z) && (!gh && pos.y < SEA_LEVEL + 0.6 || (gh && gh.point.y < SEA_LEVEL - 0.05 && pos.y < SEA_LEVEL + 0.5));
    const air = pos.y - groundY;
    g.military?.base?.fence?.blast(pos, BLAST_R); // the base fence falls over
    // --- visuals
    _v.copy(pos); _v.y += 0.4;
    this._emit('flash', _v, 0.14, 2, 13, _v2.set(0, 0, 0));
    for (let i = 0; i < 14; i++) {
      _v2.set(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).multiplyScalar(5);
      this._emit('fire', _v.clone().addScaledVector(_v2, 0.1), 0.35 + Math.random() * 0.35, 0.6, 3.2 + Math.random() * 2.4, _v2, 1);
    }
    for (let i = 0; i < 26; i++) {
      _v2.set(Math.random() - 0.5, 0.25 + Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(2.6);
      this._emit('smoke', _v.clone().addScaledVector(_v2, 0.5), 5 + Math.random() * 5, 1.6, 6 + Math.random() * 4, _v2, 0.55);
    }
    if (water) {
      for (let i = 0; i < 16; i++) { _v2.set((Math.random() - 0.5) * 3, 6 + Math.random() * 8, (Math.random() - 0.5) * 3); this._emit('splash', _v, 1.2 + Math.random() * 0.8, 0.8, 3.5, _v2, 0.95); }
    } else if (air < 2.5) {
      for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28; _v2.set(Math.cos(a) * 7, 0.6, Math.sin(a) * 7); this._emit('dust', _v.clone().setY(groundY + 0.4), 2.5 + Math.random(), 1.5, 5, _v2, 0.7); }
      for (let i = 0; i < 46; i++) {
        _v2.set((Math.random() - 0.5) * 16, 5 + Math.random() * 11, (Math.random() - 0.5) * 16);
        const f = this._get('chunk'); if (!f) break;
        f.o.position.copy(_v); f.o.visible = true; f.t = 0; f.life = 1.2 + Math.random() * 1.2; f.s0 = f.s1 = 0.06 + Math.random() * 0.14; f.o.scale.setScalar(f.s0); f.v.copy(_v2); f.ground = groundY; f.op = 1; f.o.material.opacity = 1;
      }
    }
    for (let i = 0; i < 30; i++) {
      _v2.set((Math.random() - 0.5) * 30, 4 + Math.random() * 14, (Math.random() - 0.5) * 30);
      const f = this._get('spark'); if (!f) break;
      f.o.position.copy(_v); f.o.visible = true; f.t = 0; f.life = 0.4 + Math.random() * 0.6; f.s0 = f.s1 = 0.08 + Math.random() * 0.08; f.o.scale.setScalar(f.s0); f.v.copy(_v2); f.ground = groundY; f.op = 1; f.o.material.opacity = 1;
    }
    this.flash = 0.45; this.flashPos = pos.clone();
    g.audio.play('explosion', { vol: Math.max(0.05, 1 - dist / 420), far: dist });
    g.cameraRig.addShake(Math.max(0, 0.9 * (1 - dist / 70)));
    // --- destruction (identical on every client: depends only on the position)
    const ev = { t: 0, craters: [], items: [], debris: [] };
    this.events.push(ev);
    if (!water && air < 2.2) this._crater(pos, groundY, ev, opts);
    this._scorchWall(pos, ev);
    this._topple(pos, ev);
    ph.rebuildStatic();
    // --- damage (local simulation)
    g.peds.panicAt(pos.clone(), 90);
    for (const ped of g.peds.active) {
      if (ped.ragdoll) continue;
      const d = Math.hypot(ped.x - pos.x, ped.y + 1 - pos.y, ped.z - pos.z); if (d > BLAST_R) continue;
      const f = 1 - d / BLAST_R; _v2.set(ped.x - pos.x, 0, ped.z - pos.z).normalize();
      g.peds.knockDown(ped, { body: { linvel: () => ({ x: _v2.x * (6 + 16 * f), y: 0, z: _v2.z * (6 + 16 * f) }) }, speed: 10 + 28 * f, position: new THREE.Vector3(), forward: () => _v2 });
      if (f > 0.35) g.combat?.fx.blood(new THREE.Vector3(ped.x, ped.y + 1.1, ped.z), _v2, ped.y, 0.8);
    }
    for (const v of g.allVehicles()) {
      const d = v.position.distanceTo(pos); if (d > BLAST_R + 2) continue;
      const f = Math.max(0, 1 - d / (BLAST_R + 2));
      if (own || !g.mp) v.phys.health = Math.max(0, v.phys.health - (1100 * f * f + 120 * f) * (v.type === 'tank' ? 0.3 : 1)); // armour
      if (v.type === 'tank' && own && !opts.chain) g.military?.tankHit(v);
      _v2.subVectors(v.position, pos).setY(0).normalize();
      if (v.type === 'tank') {
        // a 9-tonne tank only rocks (pushed at its centre: no flip), it is never thrown through the air
        const m = v.spec.mass * (0.15 + 0.6 * f);
        try { v.phys.body.wakeUp(); v.phys.body.applyImpulse({ x: _v2.x * m, y: m * 0.25, z: _v2.z * m }, true); } catch { /* ignore */ }
        continue;
      }
      const m = v.spec.mass * (2 + 9 * f);
      try { v.phys.body.wakeUp(); v.phys.body.applyImpulseAtPoint({ x: _v2.x * m, y: m * 0.9, z: _v2.z * m }, { x: pos.x + _v2.x * 0.5, y: v.position.y - 0.3, z: pos.z + _v2.z * 0.5 }, true); } catch { /* ignore */ }
    }
    const p = g.player;
    if (!p.dead && !opts.harmless) {
      const tgt = p.vehicle ? p.vehicle.position : p.position;
      const d = Math.hypot(tgt.x - pos.x, tgt.y + 1 - pos.y, tgt.z - pos.z);
      if (d < BLAST_R) {
        const f = 1 - d / BLAST_R;
        if (p.vehicle) p.damage(35 * f * f * (p.vehicle.type === 'tank' ? 0.3 : 1), 'explosion');
        else {
          // own blast or no server: damage locally (remote players' blasts are applied by the server)
          if (own || !(g.mp?.ws?.readyState === 1)) p.damage(Math.round(110 * Math.pow(f, 1.3)), 'explosion');
          if (!p.ragdoll && f > 0.25 && !p.swimming) {
            _v2.set(p.position.x - pos.x, 0, p.position.z - pos.z).normalize();
            p.char.root.updateMatrixWorld(true);
            p.ragdoll = new Ragdoll(ph, p.char, { x: _v2.x * 9 * f, y: 3 + 5 * f, z: _v2.z * 9 * f });
            p.knockTimer = 3.5;
          }
        }
      }
    }
    g.military?.onExplosion(pos, BLAST_R, own, opts);
    if (own) {
      if (opts.police !== false) g.police.report(3, 'Explosion');
      g.mp?.sendFx(opts.kind === 'rocket' ? 'rocket' : 'nade', pos);
    }
  }

  /** Surface type at a point (decides the crater texture). */
  _surface(x, z, y) {
    const L = this.game.city.layout;
    if (y > 1.2) return 'rubble';                                    // roofs, decks, bridges
    // what is actually drawn there (grass, sand, asphalt / pavement)
    const gg = this.game.city.groundGroup;
    if (gg) {
      this._ray = this._ray || new THREE.Raycaster();
      this._ray.set(_v.set(x, y + 1.5, z), _v2.set(0, -1, 0)); this._ray.far = 3;
      const hit = this._ray.intersectObjects(gg.children, false).find((h) => h.object.userData.surface);
      if (hit) return hit.object.userData.surface;
    }
    if (z < BAY.wallZ - 20 || x < -700 || z > 700) return 'dirt';    // North Hills, suburbs
    if (x > BEACH.promenadeEnd) return 'sand';
    if (x > CITY_EDGE) return 'rubble';                              // promenade
    if (L.isOnRoad(x, z)) return 'rubble';                           // broken asphalt
    const near = (v) => { const d = ((v - CITY_MIN) % SPACING + SPACING) % SPACING; return Math.min(d, SPACING - d); };
    if (Math.min(near(x), near(z)) < ROAD_HALF + SIDEWALK + 0.6) return 'rubble'; // sidewalks
    const dist = L.districtAt(x, z);
    return dist === DISTRICT.PARK || dist === DISTRICT.RESIDENTIAL || dist === DISTRICT.BEACH ? 'dirt' : 'rubble';
  }

  /** Ground crater: a disc that follows the surface (raycasts), raised torn rim, matching 4K texture, rubble. */
  _crater(pos, groundY, ev, opts = {}) {
    if (this._crater3d(pos, groundY, opts)) return;
    const ph = this.game.physics, kind = this._surface(pos.x, pos.z, groundY);
    const R = CRATER_R * (0.9 + Math.random() * 0.25), N = 22;
    const geo = new THREE.PlaneGeometry(2 * R, 2 * R, N, N).rotateX(-Math.PI / 2);
    const pa = geo.attributes.position, seed = Math.random() * 100;
    for (let i = 0; i < pa.count; i++) {
      const lx = pa.getX(i), lz = pa.getZ(i), x = pos.x + lx, z = pos.z + lz;
      const h = ph.raycast({ x, y: groundY + 2.5, z }, DOWN, 5, groups(0xffff, GROUP.STATIC));
      let y = h && Math.abs(h.point.y - groundY) < 0.9 ? h.point.y : groundY;
      const r = Math.hypot(lx, lz) / R;
      if (r > 0.6 && r < 1.0) y += 0.17 * Math.sin(Math.PI * (r - 0.6) / 0.4) * (0.55 + 0.45 * Math.sin(Math.atan2(lz, lx) * 5 + seed) * Math.sin(r * 17 + seed));
      pa.setXYZ(i, x, y + 0.025, z);
    }
    geo.computeVertexNormals(); geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo); mesh.renderOrder = 3; mesh.receiveShadow = true; mesh.visible = false;
    this.group.add(mesh);
    const cr = { mesh, kind, fade: 0 };
    ev.craters.push(cr);
    this._material(kind).then((set) => {
      if (!set || !mesh.parent) return;
      mesh.material = this._decalMaterial(set, false, R); mesh.visible = true;
      // loose rubble around the crater (same surface texture)
      const n = 12 + Math.floor(Math.random() * 8);
      const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.1, 0), set.rock, n);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.28, rr = R * (0.55 + Math.random() * 0.9), sc = 0.4 + Math.random() * 1.4;
        const x = pos.x + Math.cos(a) * rr, z = pos.z + Math.sin(a) * rr;
        const h = ph.raycast({ x, y: groundY + 2.5, z }, DOWN, 5, groups(0xffff, GROUP.STATIC));
        const y = h && Math.abs(h.point.y - groundY) < 0.9 ? h.point.y : groundY;
        _q.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
        rocks.setMatrixAt(i, _m.compose(_v.set(x, y + 0.04 * sc, z), _q, _s.set(sc, sc * (0.5 + Math.random() * 0.4), sc)));
      }
      rocks.castShadow = true; rocks.receiveShadow = true; rocks.computeBoundingSphere();
      this.group.add(rocks); cr.rocks = rocks;
    });
  }

  // ------------------------------------------------------------------ 3D craters
  /** Shared material of the hole caps: depth only (hides the ground above the bowl, see _buildSite). */
  _capMat() {
    // pulled towards the camera more than the road markings (polygon offset -2), so they are hidden as well
    return this._cap || (this._cap = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  }
  /** Crater site containing x/z (with a margin), or null. */
  siteAt(x, z, margin = 0) {
    for (const s of this.sites) if (s.rect && x > s.rect.x0 - margin && x < s.rect.x1 + margin && z > s.rect.z0 - margin && z < s.rect.z1 + margin) return s;
    return null;
  }
  /** True inside a crater (no water there, even below sea level). */
  inCrater(x, z) { return this.sites.length > 0 && !!this.siteAt(x, z, 1); }
  /** How far the ground at x/z is lowered (negative) or raised (rim) by a crater. */
  groundOffset(x, z) {
    if (!this.sites.length) return 0;
    const s = this.siteAt(x, z); return s ? this._sample(s, s.off, x, z) : 0;
  }
  _sample(s, arr, x, z) {
    const fx = (x - s.x0) / CELL, fz = (z - s.z0) / CELL, N = SITE_N;
    const i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j)), k = j * N + i;
    return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - tz) + (arr[k + N] * (1 - tx) + arr[k + N + 1] * tx) * tz;
  }
  /** Crater shape at x/z: negative inside the bowls (depth), positive on the raised rims. */
  _shape(s, x, z) {
    let d = 0, rim = 0;
    for (const st of s.stamps) {
      const dx = x - st.x, dz = z - st.z, r = Math.hypot(dx, dz);
      if (r > st.R * RIM * 1.2) continue;
      const a = Math.atan2(dz, dx), p = st.p;
      const q = r / (st.R * (1 + 0.07 * Math.sin(3 * a + p[0]) + 0.045 * Math.sin(5 * a + p[1]) + 0.05 * Math.sin(2 * a + p[2])));
      if (q < 1) d = Math.max(d, st.D * (1 - q * q) * (1 + 0.06 * Math.sin(x * 1.9 + p[3]) * Math.sin(z * 2.3 + p[4])));
      else if (q < RIM) {
        const u = (q - 1) / (RIM - 1);
        rim = Math.max(rim, st.H * (0.72 + 0.28 * Math.sin(4 * a + p[5])) * (u < 0.22 ? Math.sin(u / 0.22 * Math.PI / 2) : (1 - (u - 0.22) / 0.78) ** 2));
      }
    }
    return d > 0 ? -d : rim;
  }
  /** Meshes lying flat on the ground (runways, pads, lots): drawn after the hole caps like the streets. */
  _flatGround() {
    if (this._flat) return this._flat;
    const box = new THREE.Box3(), out = [];
    this.game.engine.scene.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.renderOrder !== 0) return;
      const m = o.material; if (!m || Array.isArray(m) || m.transparent || m.colorWrite === false) return;
      const g = o.geometry; if (!g?.attributes?.position) return;
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox; if (b.max.y - b.min.y > 0.3 || (b.max.x - b.min.x) * (b.max.z - b.min.z) < 16) return;
      o.updateWorldMatrix(true, false); box.copy(b).applyMatrix4(o.matrixWorld);
      out.push({ o, box: box.clone() });
    });
    return (this._flat = out);
  }
  /**
   * Real crater: deepens an existing crater site or starts a new one. Returns false where a 3D crater is not
   * possible (roofs, bridges, decks, water's edge, too close to another site): those get the flat crater.
   */
  _crater3d(pos, groundY, opts) {
    const g = this.game, ph = g.physics;
    if (!ph.groundSampler) return false;
    const k = Math.min(1.5, opts.r || 1);
    let s = this.sites.find((q) => Math.abs(pos.x - q.cx) < SITE_HALF - 3 && Math.abs(pos.z - q.cz) < SITE_HALF - 3 && pos.y > q.y - MAX_DEPTH - 2 && pos.y < q.y + 3);
    if (!s) {
      if (this.sites.some((q) => Math.abs(pos.x - q.cx) < 2 * SITE_HALF && Math.abs(pos.z - q.cz) < 2 * SITE_HALF)) return false;
      const x0 = pos.x - SITE_HALF, z0 = pos.z - SITE_HALF;
      const sample = ph.groundSampler(x0, z0, x0 + 2 * SITE_HALF, z0 + 2 * SITE_HALF, groundY);
      const c = sample(pos.x, pos.z);
      if (c === null || Math.abs(c - groundY) > 0.3 || c < SEA_LEVEL + 0.3) return false; // not on the ground
      if (this.sites.length >= MAX_SITES) { const old = this.sites.find((q) => !this._occupied(q)); if (!old) return false; this._removeSite(old); }
      const base = new Float32Array(SITE_N * SITE_N);
      for (let j = 0; j < SITE_N; j++) for (let i = 0; i < SITE_N; i++) { const y = sample(x0 + i * CELL, z0 + j * CELL); base[j * SITE_N + i] = y === null ? c : y; }
      s = { cx: pos.x, cz: pos.z, x0, z0, y: c, base, off: new Float32Array(SITE_N * SITE_N), stamps: [], rocks: [], decals: [], t: 0,
        kind: this._surface(pos.x, pos.z, groundY), hole: {} };
      this.sites.push(s);
      // streets, lots, runways under the site are drawn after the hole cap
      for (const f of this._flatGround()) if (f.box.min.x < x0 + 2 * SITE_HALF && f.box.max.x > x0 && f.box.min.z < z0 + 2 * SITE_HALF && f.box.max.z > z0 && Math.abs(f.box.max.y - c) < 0.6) f.o.renderOrder = 2;
    }
    // dig below the current floor: deeper and wider with every blast
    const rnd = seededRandom(pos.x, pos.z);
    const floor = Math.max(0, -this._sample(s, s.off, pos.x, pos.z));
    let D = Math.min(MAX_DEPTH, floor + STAMP_D * k), R = Math.max(CRATER_R * k, 2 * D / WALL);
    const edge = SITE_HALF - Math.max(Math.abs(pos.x - s.cx), Math.abs(pos.z - s.cz)) - 0.5;
    R = Math.min(R, edge / 1.8); D = Math.min(D, R * WALL / 2);
    if (R < 1) return false;
    s.stamps.push({ x: pos.x, z: pos.z, D, R, H: 0.14 + 0.07 * D, p: Array.from({ length: 6 }, () => rnd() * 6.283) });
    s.t = 0;
    // rubble thrown around the new bowl (re-seated on the surface whenever the crater changes)
    const n = 12 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, rr = R * (0.85 + Math.random() * 0.7), sc = 0.4 + Math.random() * 1.4;
      s.rocks.push({ x: pos.x + Math.cos(a) * rr, z: pos.z + Math.sin(a) * rr, sc, sy: 0.5 + Math.random() * 0.4, e: [Math.random() * 6, Math.random() * 6, Math.random() * 6] });
    }
    if (s.rocks.length > MAX_ROCKS) s.rocks.splice(0, s.rocks.length - MAX_ROCKS);
    this._buildSite(s);
    return true;
  }
  /** Someone (player, a car) is inside the site: it must not be filled in now. */
  _occupied(s) {
    const g = this.game, P = g.player.position;
    if (!s.rect) return false;
    const inside = (x, z, m) => x > s.rect.x0 - m && x < s.rect.x1 + m && z > s.rect.z0 - m && z < s.rect.z1 + m;
    if (inside(P.x, P.z, 1)) return true;
    for (const v of g.allVehicles()) if (inside(v.position.x, v.position.z, 3)) return true;
    for (const r of g.mp?.remotes?.values?.() || []) { const p = r.pos; if (p && inside(p.x, p.z, 1)) return true; }
    return false;
  }
  /** (Re)builds offsets, collider, hole, meshes, soot decals and rubble of a site. */
  _buildSite(s) {
    const g = this.game, ph = g.physics, N = SITE_N;
    // area touched by the stamps (bowl, rim and soot), whole grid cells inside the site
    let i0 = N, j0 = N, i1 = 0, j1 = 0;
    for (const st of s.stamps) {
      const e = st.R * 1.8;
      i0 = Math.min(i0, Math.floor((st.x - e - s.x0) / CELL)); i1 = Math.max(i1, Math.ceil((st.x + e - s.x0) / CELL));
      j0 = Math.min(j0, Math.floor((st.z - e - s.z0) / CELL)); j1 = Math.max(j1, Math.ceil((st.z + e - s.z0) / CELL));
    }
    i0 = Math.max(0, i0); j0 = Math.max(0, j0); i1 = Math.min(N - 1, i1); j1 = Math.min(N - 1, j1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) s.off[j * N + i] = this._shape(s, s.x0 + i * CELL, s.z0 + j * CELL);
    s.ij = { i0, j0, i1, j1 };
    s.rect = { x0: s.x0 + i0 * CELL, z0: s.z0 + j0 * CELL, x1: s.x0 + i1 * CELL, z1: s.z0 + j1 * CELL };
    const W = i1 - i0 + 1, H = j1 - j0 + 1, B = s.base, O = s.off;
    // --- physics: the crater surface replaces the ground inside the rectangle
    const cv = new Float32Array(W * H * 3), ci = [];
    for (let j = j0, n = 0; j <= j1; j++) for (let i = i0; i <= i1; i++, n++) { const k = j * N + i; cv[n * 3] = s.x0 + i * CELL; cv[n * 3 + 1] = B[k] + O[k]; cv[n * 3 + 2] = s.z0 + j * CELL; }
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i; ci.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); }
    if (s.collider) ph.world.removeCollider(s.collider, true);
    s.collider = ph.world.createCollider(RAPIER.ColliderDesc.trimesh(cv, new Uint32Array(ci)).setFriction(0.9).setCollisionGroups(groups(GROUP.STATIC, 0xffff)), ph.staticBody);
    ph.setHole(s.hole, { ...s.rect, y: s.y });
    // --- render mesh: the bowl and the raised rim (the part level with the ground is left out)
    const pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2), col = new Float32Array(W * H * 3), cap = new Float32Array(W * H * 3);
    const tile = TILE[s.kind] || 2.4;
    for (let j = j0, n = 0; j <= j1; j++) for (let i = i0; i <= i1; i++, n++) {
      const k = j * N + i, o = O[k], x = s.x0 + i * CELL, z = s.z0 + j * CELL;
      // rim slightly lowered so it meets the ground in a clean line instead of flickering against it
      const y = Math.abs(o) < 0.004 ? B[k] - 0.05 : o < 0 ? B[k] + o : B[k] + o - 0.025;
      pos[n * 3] = x; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z;
      cap[n * 3] = x; cap[n * 3 + 1] = B[k] + 0.03; cap[n * 3 + 2] = z;
      uv[n * 2] = x / tile; uv[n * 2 + 1] = -z / tile;
      const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453, jit = (h - Math.floor(h) - 0.5) * 0.12;
      const c = o < 0 ? 0.92 - 0.52 * Math.min(1, -o / 1.6) + jit : 0.86 + jit; // the deeper, the darker
      col[n * 3] = col[n * 3 + 1] = col[n * 3 + 2] = c;
    }
    const mi = [], capi = [];
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
      const a = j * W + i, q = [a, a + 1, a + W, a + W + 1].map((v) => O[(j0 + Math.floor(v / W)) * N + i0 + (v % W)]);
      if (q.some((o) => Math.abs(o) >= 0.004)) mi.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
      if (q.some((o) => o < -0.004)) capi.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(mi); geo.computeVertexNormals(); geo.computeBoundingSphere();
    const capGeo = new THREE.BufferGeometry(); capGeo.setAttribute('position', new THREE.BufferAttribute(cap, 3)); capGeo.setIndex(capi); capGeo.computeBoundingSphere();
    if (!s.mesh) {
      s.mesh = new THREE.Mesh(geo, this._tmpBowl || (this._tmpBowl = g.engine.prepMaterial(new THREE.MeshStandardMaterial({ color: 0x3a3430, roughness: 1, vertexColors: true }))));
      s.mesh.castShadow = s.mesh.receiveShadow = true; s.mesh.userData.crater = true;
      // depth-only lid at ground level: the ground (drawn after it) is hidden there, so the bowl shows through
      s.cap = new THREE.Mesh(capGeo, this._capMat()); s.cap.renderOrder = 1; s.cap.userData.crater = true;
      this.group.add(s.mesh, s.cap);
    } else { s.mesh.geometry.dispose(); s.mesh.geometry = geo; s.cap.geometry.dispose(); s.cap.geometry = capGeo; }
    this._material(s.kind).then((set) => { if (set && s.mesh.parent) { s.mesh.material = set.bowl; this._siteDecals(s, set); } });
  }
  /** Soot around each bowl (following the real surface) and the rubble, re-seated on the new surface. */
  _siteDecals(s, set) {
    const N = SITE_N, B = s.base, O = s.off;
    const top = (k) => (O[k] < 0 ? B[k] + O[k] - 0.01 : Math.max(B[k] + O[k], B[k] + 0.025)) + 0.025;
    for (let d = 0; d < s.stamps.length; d++) {
      const st = s.stamps[d], Rd = st.R * 1.8;
      const i0 = Math.max(0, Math.floor((st.x - Rd - s.x0) / CELL)), i1 = Math.min(N - 1, Math.ceil((st.x + Rd - s.x0) / CELL));
      const j0 = Math.max(0, Math.floor((st.z - Rd - s.z0) / CELL)), j1 = Math.min(N - 1, Math.ceil((st.z + Rd - s.z0) / CELL));
      const W = i1 - i0 + 1, H = j1 - j0 + 1, pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2), idx = [];
      for (let j = j0, n = 0; j <= j1; j++) for (let i = i0; i <= i1; i++, n++) {
        const x = s.x0 + i * CELL, z = s.z0 + j * CELL;
        pos[n * 3] = x; pos[n * 3 + 1] = top(j * N + i); pos[n * 3 + 2] = z;
        uv[n * 2] = ((x - st.x) / Rd + 1) / 2; uv[n * 2 + 1] = ((z - st.z) / Rd + 1) / 2;
      }
      for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i; idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
      let m = s.decals[d];
      if (!m) { m = new THREE.Mesh(geo, this._decalMaterial(set, false, Rd, true)); m.renderOrder = 3; m.receiveShadow = true; m.userData.crater = true; this.group.add(m); s.decals[d] = m; }
      else { m.geometry.dispose(); m.geometry = geo; m.material.userData.u.cR.value = Rd; }
    }
    if (!s.rockMesh) {
      s.rockMesh = new THREE.InstancedMesh(this._rockGeo || (this._rockGeo = new THREE.DodecahedronGeometry(0.1, 0)), set.rock, MAX_ROCKS);
      s.rockMesh.castShadow = s.rockMesh.receiveShadow = true; this.group.add(s.rockMesh);
    }
    s.rockMesh.count = s.rocks.length;
    for (let i = 0; i < s.rocks.length; i++) {
      const r = s.rocks[i], y = this._sample(s, B, r.x, r.z) + Math.max(-MAX_DEPTH, this._sample(s, O, r.x, r.z));
      _q.setFromEuler(new THREE.Euler(r.e[0], r.e[1], r.e[2]));
      s.rockMesh.setMatrixAt(i, _m.compose(_v.set(r.x, y + 0.04 * r.sc, r.z), _q, _s.set(r.sc, r.sc * r.sy, r.sc)));
    }
    s.rockMesh.instanceMatrix.needsUpdate = true; s.rockMesh.computeBoundingSphere();
  }
  _removeSite(s) {
    const ph = this.game.physics;
    for (const m of [s.mesh, s.cap, ...s.decals]) if (m) { m.removeFromParent(); m.geometry.dispose(); }
    for (const m of s.decals) m.material.dispose();
    if (s.rockMesh) { s.rockMesh.removeFromParent(); s.rockMesh.dispose(); }
    if (s.collider) ph.world.removeCollider(s.collider, true);
    ph.removeHole(s.hole);
    this.sites.splice(this.sites.indexOf(s), 1);
  }

  /** Blast mark on a wall right next to the explosion. */
  _scorchWall(pos, ev) {
    const ph = this.game.physics;
    let best = null;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, d = { x: Math.cos(a), y: 0, z: Math.sin(a) };
      const h = ph.raycast({ x: pos.x, y: pos.y + 0.6, z: pos.z }, d, 4, groups(0xffff, GROUP.STATIC));
      if (h && Math.abs(h.normal.y) < 0.3 && (!best || h.toi < best.toi)) best = h;
    }
    if (!best) return;
    const size = 2 * (4.6 - best.toi) + 1.2;
    const geo = new THREE.PlaneGeometry(size, size);
    const mesh = new THREE.Mesh(geo); mesh.visible = false; mesh.renderOrder = 3; mesh.receiveShadow = true;
    const n = _v.set(best.normal.x, 0, best.normal.z).normalize();
    mesh.position.set(best.point.x + n.x * 0.03, Math.max(best.point.y, pos.y + size * 0.3), best.point.z + n.z * 0.03);
    mesh.lookAt(mesh.position.x + n.x, mesh.position.y, mesh.position.z + n.z);
    this.group.add(mesh);
    const cr = { mesh, kind: 'wall', fade: 0 };
    ev.craters.push(cr);
    this._material('wall').then((set) => { if (!set || !mesh.parent) return; mesh.material = this._decalMaterial(set, true, size / 2); mesh.visible = true; });
  }

  /** Palms, street lights and traffic signals in the blast fall over (physics), their collider is removed. */
  _topple(pos, ev) {
    const g = this.game, ph = g.physics, R = 7.5;
    const cx = Math.floor(pos.x / 20), cz = Math.floor(pos.z / 20);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gz = cz - 1; gz <= cz + 1; gz++) {
      for (const it of this.grid.get(gx + ',' + gz) || []) {
        if (it.destroyed) continue;
        const d = Math.hypot(it.x - pos.x, it.z - pos.z); if (d > R || Math.abs(it.y - pos.y) > 6) continue;
        it.destroyed = true; it.hide(true); ph.setStaticEnabled(it.collider, false);
        ev.items.push(it);
        if (this.debrisCount < MAX_DEBRIS) { const db = this._debris(it, pos, 1 - d / R); if (db) ev.debris.push(db); }
      }
    }
  }
  _debris(it, pos, f) {
    const g = this.game, ph = g.physics;
    const root = new THREE.Group();
    it.matrix.decompose(_v, _q, _s);
    const pivot = new THREE.Group(); pivot.scale.copy(_s); pivot.position.y = -it.h / 2; root.add(pivot);
    for (const part of it.parts) {
      const m = new THREE.Mesh(part.geo, part.mat); m.castShadow = true; m.receiveShadow = true;
      if (part.depth) m.customDepthMaterial = part.depth;
      pivot.add(m);
    }
    const c = _v.clone(); c.y += it.h / 2;
    const body = ph.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setRotation(_q).setAngularDamping(0.4).setLinearDamping(0.1));
    ph.world.createCollider(RAPIER.ColliderDesc.cylinder(it.h / 2, it.r * Math.max(1, _s.x)).setDensity(it.kind === 'palm' ? 350 : 900).setFriction(0.8).setRestitution(0.1)
      .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.STATIC | GROUP.VEHICLE | GROUP.DEBRIS)), body);
    // push the upper part away from the blast: the object breaks off and tips over
    const dir = _v2.set(it.x - pos.x, 0, it.z - pos.z).normalize(), mass = body.mass();
    const k = mass * (3 + 7 * f);
    body.applyImpulseAtPoint({ x: dir.x * k, y: mass * 1.5, z: dir.z * k }, { x: c.x, y: c.y + it.h * 0.4, z: c.z }, true);
    this.group.add(root);
    this.debrisCount++;
    return { root, body };
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const g = this.game, ph = g.physics;
    // flying grenades
    for (let i = this.live.length - 1; i >= 0; i--) {
      const gr = this.live[i]; gr.t += dt;
      const t = gr.body.translation(), r = gr.body.rotation();
      gr.mesh.position.set(t.x, t.y, t.z); gr.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      if (gr.t >= FUSE || t.y < -30) {
        const at = new THREE.Vector3(t.x, t.y + 0.05, t.z);
        ph.world.removeRigidBody(gr.body); gr.mesh.removeFromParent(); this.live.splice(i, 1);
        if (t.y > -30) this.explode(at, true);
      }
    }
    // effects
    for (const f of this.fx) {
      if (!f.o.visible) continue;
      f.t += dt; const k = f.t / f.life;
      if (k >= 1) { f.o.visible = false; continue; }
      if (f.kind === 'chunk' || f.kind === 'spark') {
        f.v.y -= 9.81 * dt; f.o.position.addScaledVector(f.v, dt);
        if (f.o.position.y < f.ground + 0.03) { f.o.position.y = f.ground + 0.03; f.v.multiplyScalar(0.3); f.v.y = Math.abs(f.v.y) * 0.3; }
        f.o.material.opacity = f.op * (1 - k * k);
      } else {
        const damp = f.kind === 'smoke' ? 0.55 : f.kind === 'dust' ? 2.2 : f.kind === 'splash' ? 0 : 3.5;
        if (f.kind === 'splash') f.v.y -= 9.81 * dt;
        f.v.multiplyScalar(Math.max(0, 1 - damp * dt));
        if (f.kind === 'smoke') f.v.y += 0.9 * dt; // hot smoke rises
        f.o.position.addScaledVector(f.v, dt);
        const e = f.kind === 'fire' || f.kind === 'flash' ? 1 - (1 - k) * (1 - k) : Math.sqrt(k);
        f.o.scale.setScalar(f.s0 + (f.s1 - f.s0) * e);
        f.o.material.opacity = f.kind === 'smoke' ? f.op * Math.min(1, k * 8) * (1 - k) : f.op * (1 - k);
        if (f.kind === 'smoke') { const day = 1 - (g.sky?.nightFactor ?? 0) * 0.75; f.o.material.color.setRGB(0.4 * day, 0.38 * day, 0.35 * day); }
      }
    }
    // debris follows its physics body
    for (const ev of this.events) for (const db of ev.debris) {
      const t = db.body.translation(), r = db.body.rotation();
      db.root.position.set(t.x, t.y, t.z); db.root.quaternion.set(r.x, r.y, r.z, r.w);
    }
    // craters fade in; everything repairs itself after RESET_S
    for (let i = this.events.length - 1; i >= 0; i--) {
      const ev = this.events[i]; ev.t += dt;
      const out = ev.t > RESET_S ? Math.max(0, 1 - (ev.t - RESET_S) / 2) : 1;
      for (const cr of ev.craters) { const u = cr.mesh.material?.userData?.u; if (u) u.cFade.value = Math.min(1, ev.t * 6) * out; if (cr.rocks) cr.rocks.visible = out > 0.5; }
      if (ev.t > RESET_S + 2 && this._repair(ev)) this.events.splice(i, 1);
    }
    // 3D craters: soot fades in; filled in again RESET_S after the last blast (not while someone is inside)
    for (let i = this.sites.length - 1; i >= 0; i--) {
      const st = this.sites[i]; st.t += dt;
      for (const d of st.decals) { const u = d.material.userData.u; if (u) u.cFade.value = Math.min(1, st.t * 6); }
      if (st.t > RESET_S && !this._occupied(st)) this._removeSite(st);
    }
    if (this.flash > 0) this.flash -= dt;
  }
  /** Restores everything of one explosion. Waits while someone stands where a pole would reappear. */
  _repair(ev) {
    const g = this.game, ph = g.physics, P = g.player.position;
    for (const it of ev.items) {
      const blocked = Math.hypot(P.x - it.x, P.z - it.z) < 1.2 || g.allVehicles().some((v) => Math.hypot(v.position.x - it.x, v.position.z - it.z) < 2.6);
      if (blocked) return false;
    }
    for (const cr of ev.craters) { cr.mesh.removeFromParent(); cr.mesh.geometry.dispose(); cr.mesh.material?.dispose?.(); if (cr.rocks) { cr.rocks.removeFromParent(); cr.rocks.geometry.dispose(); } }
    for (const db of ev.debris) { db.root.removeFromParent(); ph.world.removeRigidBody(db.body); this.debrisCount--; }
    for (const it of ev.items) { it.destroyed = false; it.hide(false); ph.setStaticEnabled(it.collider, true); }
    ph.rebuildStatic();
    return true;
  }
  /** Explosion light: borrows the siren light for a moment (a new light would recompile every shader). */
  applyFlash(light) {
    if (this.flash <= 0) return false;
    const k = this.flash / 0.45;
    light.color.setRGB(1, 0.62, 0.3); light.position.copy(this.flashPos).setY(this.flashPos.y + 1.2);
    light.intensity = 2600 * k * k; light.distance = 45;
    return true;
  }
}
