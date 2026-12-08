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
 * asphalt, sand) and scorches walls. Everything repairs itself 3 minutes after it was destroyed.
 * Crater / scorch textures: Poly Haven (CC0) – burned_ground_01, concrete_debris, coast_sand_04, damaged_plaster.
 */
export { MAX_GRENADES } from './Combat.js';
const FUSE = 3.0, THROW_SPEED = 17, BASE_BLAST_R = 9, BLAST_R = BASE_BLAST_R, CRATER_R = 2.8, RESET_S = 180, MAX_DEBRIS = 40;
const SURF = { dirt: 'burned_ground_01', rubble: 'concrete_debris', sand: 'coast_sand_04', wall: 'damaged_plaster' };
const TILE = { dirt: 2.6, rubble: 2.2, sand: 2.4, wall: 2.0 }; // metres per texture repeat
const TINT = { dirt: 0.85, rubble: 0.58, sand: 1.0, wall: 0.8 }; // matches the brightness of the surrounding surface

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
        a.receiveShadow = b.receiveShadow = b.castShadow = true; tmp.push(a, b);
      }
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
      return { map, nor, arm, rock, kind };
    }).catch((err) => { console.warn('crater textures', err); return null; });
    return this.mats[kind];
  }
  /** One material per crater (own seed + fade); the shader is shared (same program). */
  _decalMaterial(set, wall, radius) {
    const e = this.game.engine;
    const m = new THREE.MeshStandardMaterial({
      map: set.map, normalMap: set.nor, roughnessMap: set.arm, aoMap: set.arm, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    m.normalScale.set(1.5, 1.5);
    e.prepMaterial(m);
    const U = m.userData.u = { cSeed: { value: Math.random() * 10 }, cFade: { value: 0 }, cR: { value: radius }, cTile: { value: TILE[set.kind] }, cWall: { value: wall ? 1 : 0 }, cTint: { value: TINT[set.kind] } };
    const swap = (chunk) => THREE.ShaderChunk[chunk].replace(/v(Map|NormalMap|RoughnessMap|AoMap|MetalnessMap)Uv/g, 'cUv');
    patchMaterial(m, 'crater', (shader) => {
      Object.assign(shader.uniforms, U); addNoiseUniform(shader);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vCW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvC = uv * 2.0 - 1.0; vCW = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vCW; uniform float cSeed, cFade, cR, cTile, cWall, cTint;\n' + NOISE_GLSL)
        .replace('#include <map_fragment>', /* glsl */`
  float cN = fbm(vC * 7.0 + cSeed * 13.0), cN2 = fbm(vC * 21.0 + cSeed * 5.0);
  float cr = length(vC) + (cN - 0.5) * 0.34 + (cN2 - 0.5) * 0.1;
  float bowl = 1.0 - smoothstep(0.0, 0.62, cr);
  // parallax: the bowl is drawn on the surface, its depth is faked by shifting the texture along the view ray
  vec3 cV = normalize(cameraPosition - vCW);
  float cDepth = cWall > 0.5 ? 0.0 : 0.6 * bowl * bowl;
  vec2 cOff = -vec2(cV.x, -cV.z) / max(cV.y, 0.3) * cDepth;
  vec2 cUv = (vC * cR + cOff) / cTile + vec2(cSeed * 3.1, cSeed * 1.7);
` + swap('map_fragment') + /* glsl */`
  float cEdge = 1.0 - smoothstep(0.7, 1.0, cr);
  float cSoot = 1.0 - smoothstep(0.2, 1.08, cr + (cN2 - 0.5) * 0.35);
  diffuseColor.rgb *= cTint;
  diffuseColor.rgb *= mix(1.0, 0.2, cSoot * 0.85);
  diffuseColor.rgb *= mix(1.0, 0.55, bowl * (1.0 - cWall));
  diffuseColor.a = cEdge * cFade;`)
        .replace('#include <normal_fragment_begin>', swap('normal_fragment_begin'))
        .replace('#include <normal_fragment_maps>', swap('normal_fragment_maps') + /* glsl */`
  if (cWall < 0.5) {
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
    const water = !gh && pos.y < SEA_LEVEL + 0.6 || (gh && gh.point.y < SEA_LEVEL - 0.05 && pos.y < SEA_LEVEL + 0.5);
    const air = pos.y - groundY;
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
    if (!water && air < 2.2) this._crater(pos, groundY, ev);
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
      _v2.subVectors(v.position, pos).setY(0).normalize();
      const m = v.spec.mass * (2 + 9 * f);
      try { v.phys.body.wakeUp(); v.phys.body.applyImpulseAtPoint({ x: _v2.x * m, y: m * 0.9, z: _v2.z * m }, { x: pos.x + _v2.x * 0.5, y: v.position.y - 0.3, z: pos.z + _v2.z * 0.5 }, true); } catch { /* ignore */ }
    }
    const p = g.player;
    if (!p.dead) {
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
  _crater(pos, groundY, ev) {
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
