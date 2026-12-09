import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, canvasTexture, rng, patchMaterial } from '../core/utils.js';
import { culling, splitCells, CulledInstances } from './Culling.js';

function frondTexture() {
  const W = 256, H = 1024;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const r = rng(42);
  for (let i = 0; i < 170; i++) {
    const t = 0.03 + (i / 170) * 0.95;
    const y = H - t * H;
    const len = (W * 0.49) * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.04)), 0.65) * (0.82 + r() * 0.22);
    for (const side of [-1, 1]) {
      const droop = 10 + r() * 26;
      const x0 = W / 2, x1 = x0 + side * len, y1 = y - len * (0.42 + r() * 0.12) + droop;
      const gr = g.createLinearGradient(x0, y, x1, y1);
      const base = [44 + r() * 18, 68 + r() * 22, 22 + r() * 10];
      const tip = [base[0] + 30 + r() * 25, base[1] + 30 + r() * 20, base[2] + 8];
      gr.addColorStop(0, `rgb(${base.map(Math.round)})`); gr.addColorStop(1, `rgb(${tip.map(Math.round)})`);
      g.strokeStyle = gr; g.lineWidth = 2.2 + r() * 1.6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x0, y); g.quadraticCurveTo(x0 + side * len * 0.55, y - len * 0.5, x1, y1); g.stroke();
    }
  }
  g.strokeStyle = '#6d7044'; g.lineWidth = 6;
  g.beginPath(); g.moveTo(W / 2, H); g.lineTo(W / 2, 0); g.stroke();
  return canvasTexture(c, { repeat: false });
}

function barkTexture() {
  const W = 128, H = 512; const c = makeCanvas(W, H), g = c.getContext('2d');
  const r = rng(9);
  g.fillStyle = '#8a7a66'; g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 10 + r() * 8) {
    g.fillStyle = `rgba(${60 + r() * 30},${52 + r() * 25},${42 + r() * 20},0.9)`; g.fillRect(0, y, W, 2 + r() * 3);
    g.fillStyle = `rgba(200,190,170,${0.15 + r() * 0.2})`; g.fillRect(0, y + 3, W, 2);
  }
  for (let i = 0; i < 900; i++) { const v = 90 + r() * 80; g.fillStyle = `rgba(${v},${v - 8},${v - 20},0.25)`; g.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 6); }
  return canvasTexture(c, { repeat: true });
}

function frondGeometry(L, W, elev, droop, fold, tint, segs = 12) {
  const pos = [], uv = [], col = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const y = L * (Math.sin(elev) * s - droop * s * s);
    const z = L * Math.cos(elev) * s * (1 - 0.15 * s);
    const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.08 + 0.02)), 0.55);
    const f = fold * w;
    pos.push(-w, y - f, z, 0, y, z, w, y - f, z);
    uv.push(0, s, 0.5, s, 1, s);
    for (let k = 0; k < 3; k++) col.push(...tint);
    if (i < segs) { const a = i * 3; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// lod 0 = full detail; 1 / 2 = the same palm (same random shape) with fewer segments for the distance band
// (from 130 m: 4 frond segments still bend within ~0.4 px of the full 12-segment curve)
function palmVariant(seed, H, lod = 0) {
  const r = rng(seed);
  // trunk: curved tapered tube
  const radial = [9, 6, 5][lod], hs = [14, 6, 3][lod];
  const lean = (r() - 0.5) * 0.25 * H, leanDir = r() * Math.PI * 2;
  const trunk = new THREE.CylinderGeometry(0.17, 0.27, H, radial, hs, true);
  trunk.translate(0, H / 2, 0);
  const p = trunk.attributes.position;
  const curve = (y) => { const t = y / H; return lean * t * t; };
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), off = curve(y);
    // swollen base
    const swell = 1 + 0.6 * Math.max(0, 1 - y / 1.2) ** 2;
    p.setX(i, p.getX(i) * swell + Math.cos(leanDir) * off);
    p.setZ(i, p.getZ(i) * swell + Math.sin(leanDir) * off);
  }
  const uvA = trunk.attributes.uv; for (let i = 0; i < uvA.count; i++) uvA.setY(i, uvA.getY(i) * H / 2.2);
  trunk.computeVertexNormals();
  const top = new THREE.Vector3(Math.cos(leanDir) * curve(H), H, Math.sin(leanDir) * curve(H));
  // crown shaft / boot
  const boot = new THREE.CylinderGeometry(0.22, 0.2, 0.9, [8, 5, 4][lod], 1); boot.translate(top.x, top.y + 0.2, top.z);
  const trunkGeo = mergeGeometries([trunk.toNonIndexed(), boot.toNonIndexed()]);

  const fronds = [];
  const n = 14 + Math.floor(r() * 6);
  for (let i = 0; i < n; i++) {
    const L = 3.6 + r() * 1.6, W = 0.75 + r() * 0.25;
    const elev = 0.15 + r() * 0.85, droop = 0.55 + r() * 0.35;
    const g = 0.8 + r() * 0.3;
    const tint = [0.95 * g, 0.95 * g, 0.85 * g];
    const fg = frondGeometry(L, W, elev, droop, 0.35, tint, [12, 6, 4][lod]);
    fg.rotateY((i / n) * Math.PI * 2 + r() * 0.3);
    fg.translate(top.x, top.y + 0.55, top.z);
    fronds.push(fg);
  }
  // dead hanging fronds
  for (let i = 0; i < 4; i++) {
    const fg = frondGeometry(3.0, 0.6, -1.0 - r() * 0.3, 0.1, 0.2, [0.55, 0.42, 0.25], [12, 6, 4][lod]);
    fg.rotateY(r() * Math.PI * 2); fg.translate(top.x, top.y + 0.3, top.z); fronds.push(fg);
  }
  // coconuts
  const nuts = [];
  for (let i = 0; i < 5; i++) {
    const s = new THREE.SphereGeometry(0.13, [6, 5, 4][lod], [5, 4, 3][lod]); const a = r() * Math.PI * 2;
    s.translate(top.x + Math.cos(a) * 0.25, top.y + 0.1 + r() * 0.2, top.z + Math.sin(a) * 0.25);
    const c = new Float32Array(s.attributes.position.count * 3).fill(0); for (let k = 0; k < c.length; k += 3) { c[k] = 0.35; c[k + 1] = 0.3; c[k + 2] = 0.12; }
    s.setAttribute('color', new THREE.BufferAttribute(c, 3)); s.deleteAttribute('uv');
    const uvs = new Float32Array(s.attributes.position.count * 2).fill(0.5); s.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    nuts.push(s.toNonIndexed());
  }
  const frondGeo = mergeGeometries([...fronds.map((f) => f.toNonIndexed()), ...nuts]);
  return { trunkGeo, frondGeo, height: H };
}

const WIND = /* glsl */`
uniform vec4 worldGlobals;
vec3 windSway(vec3 p, vec3 inst, float flutter) {
  float t = worldGlobals.x;
  float phase = dot(inst.xz, vec2(0.13, 0.17));
  float bend = p.y * p.y * 0.0009;
  float gust = 0.6 + 0.4 * sin(t * 0.35 + phase * 0.3);
  vec3 o = vec3(sin(t * 1.1 + phase) * bend * gust, 0.0, cos(t * 0.9 + phase * 1.3) * bend * 0.6 * gust);
  o += flutter * vec3(sin(t * 4.3 + p.x * 2.1 + phase), sin(t * 3.7 + p.z * 1.7) * 0.6, cos(t * 4.9 + p.y + phase)) * 0.05 * smoothstep(5.0, 12.0, p.y);
  return o;
}`;

function addWind(material, flutter, key) {
  patchMaterial(material, 'wind' + key, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WIND)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        transformed += windSway(position, instanceMatrix[3].xyz, ${flutter.toFixed(2)});
      #endif`);
  });
}

export function createPalms(placements, engine, { foliage = 1 } = {}) {
  const group = new THREE.Group(); group.name = 'palms';
  const barkMap = barkTexture(); barkMap.wrapT = THREE.RepeatWrapping;
  const trunkMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: barkMap, roughness: 0.95, color: new THREE.Color(0.95, 0.92, 0.88) }));
  addWind(trunkMat, 0, 't');
  const frondMap = frondTexture();
  const frondMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: frondMap, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.72 }));
  addWind(frondMat, 1, 'f');
  // fake leaf translucency: back-lit fronds glow slightly in the sun colour
  patchMaterial(frondMat, 'translucent', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n#ifndef USE_FOG\nuniform vec3 fogSunDir; uniform vec3 fogSunColor;\n#endif')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ vec3 vd = normalize(vViewPosition); vec3 sd = normalize((viewMatrix * vec4(fogSunDir, 0.0)).xyz); float back = pow(max(dot(vd, sd), 0.0), 3.0); totalEmissiveRadiance += diffuseColor.rgb * fogSunColor * back * 0.12; }');
  });
  const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: frondMap, alphaTest: 0.45, side: THREE.DoubleSide });

  const SPEC = [[1, 9.5], [2, 12.5], [3, 7.5], [4, 14.5], [5, 10.5]];
  // detail bands (scaled with the rendered resolution): a far palm is only a few pixels tall, so its fronds need
  // fewer segments; shape, colours and placement are identical in every band (same random seed)
  // (two bands only: every band is another draw call per variant and shadow cascade)
  const BANDS = [[0, 130], [130, 800]];
  const variants = SPEC.map(([sd, h]) => palmVariant(sd, h, 0));
  const lods = SPEC.map(([sd, h], i) => [variants[i], palmVariant(sd, h, 2)]);
  const count = Math.floor(placements.length * Math.min(1, foliage + 0.15));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const colliders = [];
  // destructible palms (grenades): each can be hidden and replaced by a falling copy until it grows back
  const items = [];
  const debrisTrunk = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: barkMap, roughness: 0.95, color: new THREE.Color(0.95, 0.92, 0.88) }));
  const debrisFrond = engine.prepMaterial(new THREE.MeshStandardMaterial({ map: frondMap, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.72 }));
  const used = placements.slice(0, count);
  used.forEach((p, i) => { p.variant = i % variants.length; });
  variants.forEach((v, vi) => {
    const list = used.filter((p) => p.variant === vi); if (!list.length) return;
    const hidden = new Set(), sets = [];
    const mats = list.map((p, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rot ?? (i * 2.399));
      const sc = p.scale ?? 1; s.set(sc, sc, sc);
      colliders.push({ x: p.x, z: p.z, y: p.y ?? 0, r: 0.3, h: v.height * sc });
      const mat = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q, s);
      items.push({
        kind: 'palm', x: p.x, y: p.y ?? 0, z: p.z, h: v.height * sc, r: 0.35, matrix: mat, colliderIdx: colliders.length - 1,
        parts: [{ geo: v.trunkGeo, mat: debrisTrunk }, { geo: v.frondGeo, mat: debrisFrond, depth: depthMat }],
        hide(on) { if (on) hidden.add(i); else hidden.delete(i); for (const st of sets) st.refresh(); },
      });
      return mat;
    });
    lods[vi].forEach((lv, li) => {
      const trunk = new THREE.InstancedMesh(lv.trunkGeo, trunkMat, list.length);
      const crown = new THREE.InstancedMesh(lv.frondGeo, frondMat, list.length);
      crown.customDepthMaterial = depthMat;
      for (const im of [trunk, crown]) { im.castShadow = true; im.receiveShadow = true; group.add(im); }
      const [minDist, maxDist] = BANDS[li];
      sets.push(new CulledInstances([trunk, crown], mats, { minDist, maxDist, lodMax: li < BANDS.length - 1, radius: 9, shadowPad: 70, hidden }));
    });
  });
  return { group, colliders, items };
}

/** Instances Poly Haven shrub models from a loaded glTF. */
export function instanceModel(gltf, placements, engine, { cast = false, receive = true, alphaFix = false, maxDist = 220, cell = 330 } = {}) {
  const group = new THREE.Group();
  if (!placements.length) return group;
  gltf.scene.updateMatrixWorld(true);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pmat = new THREE.Matrix4();
  const parts = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const mat = o.material;
    engine.prepMaterial(mat);
    if (alphaFix && mat.map) { mat.alphaTest = 0.5; mat.transparent = false; mat.side = THREE.DoubleSide; }
    parts.push(o);
  });
  const mats = placements.map((p) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rot ?? 0);
    const sc = p.scale ?? 1; s.set(sc, sc, sc);
    return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q, s);
  });
  const ims = parts.map((o) => {
    const im = new THREE.InstancedMesh(o.geometry, o.material, placements.length);
    // bake the part's own transform into the geometry so all parts share the placement matrices
    im.geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
    im.castShadow = cast; im.receiveShadow = receive;
    if (alphaFix && o.material.map) im.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: o.material.map, alphaTest: 0.5 });
    group.add(im);
    return im;
  });
  group.userData.culled = new CulledInstances(ims, mats, { maxDist, radius: 4, shadowPad: cast ? 40 : 8 }); // matrices can be changed + refresh()
  return group;
}
