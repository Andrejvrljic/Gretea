import * as THREE from 'three';
import { patchMaterial } from '../core/utils.js';
import { NOISE_GLSL, addNoiseUniform } from './Materials.js';
import { SEA_LEVEL, BEACH, BAY } from './CityLayout.js';

// Gerstner wave set (direction xz, steepness, wavelength) – shared with the CPU for buoyancy.
export const WAVES = [
  [0.95, 0.3, 0.16, 38], [0.7, -0.7, 0.12, 21], [0.98, 0.18, 0.1, 13], [0.3, 0.95, 0.08, 7.5],
];

export function waveHeight(x, z, t) {
  // approximate height (ignores horizontal displacement), damped near the shore
  let h = 0;
  for (const [dx, dz, st, L] of WAVES) {
    const k = 2 * Math.PI / L, c = Math.sqrt(9.8 / k), a = st / k;
    const l = Math.hypot(dx, dz);
    h += a * Math.sin(k * ((dx * x + dz * z) / l - c * t));
  }
  return SEA_LEVEL + h * shoreDamp(x, z);
}
/** The bay between the city and the North Hills is sheltered: smaller waves than on the open sea. */
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function bayCalm(x, z) { return 1 - 0.6 * ss(-1150, -900, x) * (z < BAY.wallZ ? 1 : 0) * ss(-1340, -1300, z); }
function shoreDamp(x, z) {
  const de = (x - BEACH.shoreX) / 120, dn = (BAY.wallZ - z) / 60;
  const d = Math.max(Math.min(de, 1), Math.min(dn, 1));
  return Math.max(0.12, Math.min(1, d)) * bayCalm(x, z);
}

export async function createOcean(assets, engine) {
  const group = new THREE.Group(); group.name = 'ocean';
  const normalTex = await assets.texture('misc/waternormals.jpg', { srgb: false });
  const mat = engine.prepMaterial(new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.02, 0.11, 0.13), roughness: 0.06, metalness: 0.0, transparent: true, opacity: 1,
    ior: 1.333, specularIntensity: 1, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.0,
  }));
  mat.normalMap = normalTex;

  patchMaterial(mat, 'ocean', (shader) => {
    shader.uniforms.waves = { value: WAVES.map((w) => new THREE.Vector4(...w)) };
    shader.uniforms.shoreX = { value: BEACH.shoreX };
    addNoiseUniform(shader);
    shader.uniforms.wallZ = { value: BAY.wallZ };
    shader.uniforms.promEnd = { value: BEACH.promenadeEnd };
    shader.uniforms.sandEnd = { value: BEACH.sandEnd };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform vec4 waves[4]; uniform vec4 worldGlobals; uniform float shoreX, wallZ;
varying vec3 vOceanWP; varying float vCrest;
vec3 gerstner(vec4 w, vec3 p, inout vec3 tangent, inout vec3 binormal, float damp) {
  vec2 d = normalize(w.xy); float k = 6.28318 / w.w; float c = sqrt(9.8 / k); float a = w.z / k * damp;
  float f = k * (dot(d, p.xz) - c * worldGlobals.x);
  tangent += vec3(-d.x * d.x * (w.z * damp * sin(f)), d.x * (w.z * damp * cos(f)), -d.x * d.y * (w.z * damp * sin(f)));
  binormal += vec3(-d.x * d.y * (w.z * damp * sin(f)), d.y * (w.z * damp * cos(f)), -d.y * d.y * (w.z * damp * sin(f)));
  return vec3(d.x * (a * cos(f)), a * sin(f), d.y * (a * cos(f)));
}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
float de = (wp0.x - shoreX) / 120.0, dn = (wallZ - wp0.z) / 60.0;
float damp = clamp(max(min(de, 1.0), min(dn, 1.0)), 0.12, 1.0) * (1.0 - 0.6 * smoothstep(-1150.0, -900.0, wp0.x) * step(wp0.z, wallZ) * smoothstep(-1340.0, -1300.0, wp0.z));
vec3 tng = vec3(1.0, 0.0, 0.0), bin = vec3(0.0, 0.0, 1.0); vec3 disp = vec3(0.0);
for (int i = 0; i < 4; i++) disp += gerstner(waves[i], wp0, tng, bin, damp);
vCrest = disp.y;
objectNormal = normalize(cross(bin, tng));`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += disp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOceanWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 worldGlobals; uniform float shoreX, wallZ, promEnd, sandEnd; varying vec3 vOceanWP; varying float vCrest;\n' + NOISE_GLSL + `
float sandY(float x) {
  if (x <= promEnd) return 0.15;
  if (x <= 660.0) return 0.15 + (-0.4) * (x - promEnd) / (660.0 - promEnd);
  if (x <= 700.0) return -0.25 - 1.45 * (x - 660.0) / 40.0;
  float t = min(1.0, (x - 700.0) / (sandEnd - 700.0)); return -1.7 - 4.3 * t;
}
// beach of the North Hills across the bay (same profile as NorthHills.naturalHeight near the shore)
float northY(vec2 p) {
  float s = -1290.0 - p.y;
  float land = smoothstep(0.0, 160.0, min(p.x + 1300.0, 900.0 - p.x));
  return mix(-8.0, -3.5 + 5.5 * smoothstep(-10.0, 55.0, s), land);
}`)
      .replace('#include <normal_fragment_maps>', `
  {
    vec2 uvA = vOceanWP.xz * 0.045 + vec2(worldGlobals.x * 0.012, worldGlobals.x * 0.006);
    vec2 uvB = vOceanWP.xz * 0.11 - vec2(worldGlobals.x * 0.01, -worldGlobals.x * 0.016);
    vec3 nA = texture2D(normalMap, uvA).xyz * 2.0 - 1.0;
    vec3 nB = texture2D(normalMap, uvB).xyz * 2.0 - 1.0;
    vec3 mapN = normalize(vec3((nA.xy + nB.xy) * normalScale, nA.z * nB.z));
    // the water plane is horizontal: build world-space perturbation, then move to view space
    vec3 nW = normalize(vec3(mapN.x, 1.0, mapN.y) + vec3(0.0));
    normal = normalize(mix(normal, normalize((viewMatrix * vec4(nW, 0.0)).xyz), 0.75));
  }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float depthShore = clamp((vOceanWP.x - shoreX) / 90.0, 0.0, 1.0);
  float depthBay = clamp((wallZ - vOceanWP.z) / 40.0, 0.0, 1.0);
  float deep = max(depthShore, depthBay);
  vec3 shallow = vec3(0.07, 0.38, 0.36);
  diffuseColor.rgb = mix(shallow, diffuseColor.rgb, smoothstep(0.0, 0.9, deep));
  float wDepth = vOceanWP.z < wallZ ? mix(6.0, min(6.0, vOceanWP.y - northY(vOceanWP.xz)), smoothstep(-1200.0, -1260.0, vOceanWP.z)) : vOceanWP.y - sandY(vOceanWP.x);
  float foamN = fbm(vOceanWP.xz * 0.35 + vec2(worldGlobals.x * 0.3, 0.0));
  float surf = 1.0 - smoothstep(0.0, 0.14, wDepth + (foamN - 0.5) * 0.1);
  float breakers = (1.0 - smoothstep(0.2, 0.9, wDepth)) * smoothstep(0.05, 0.25, wDepth) * smoothstep(0.55, 0.75, foamN + 0.25 * sin(vOceanWP.x * 0.4 - worldGlobals.x * 1.7));
  float bayIn = smoothstep(-1150.0, -900.0, vOceanWP.x) * step(vOceanWP.z, wallZ) * smoothstep(-1340.0, -1300.0, vOceanWP.z); // sheltered bay: hardly any whitecaps
  float foam = clamp(surf * 0.85 + breakers * 0.55 + smoothstep(0.55, 0.9, vCrest * 1.6) * smoothstep(0.45, 0.8, foamN) * 0.5 * (1.0 - 0.85 * bayIn), 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92), foam);
  diffuseColor.a = smoothstep(-0.02, 0.5, wDepth) * mix(0.6, 0.97, smoothstep(0.3, 4.0, wDepth)) + foam * 0.25;
  if (wDepth < -0.02) discard;
  float oFoam = foam;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.6, oFoam);');
  });

  // dense grid near the coast, coarse far away
  // The dense grids are split into tiles that are frustum-culled: same vertices (snapped to the identical grid,
  // so neighbouring tiles share bit-identical edges), but water behind the camera is no longer processed.
  const add = (g, y = SEA_LEVEL, cull = false) => { const m = new THREE.Mesh(g, mat); m.position.y = y; m.receiveShadow = true; m.frustumCulled = cull; group.add(m); return m; };
  const tiled = (W, H, sx, sz, cx, cz, nx, nz) => {
    const cw = W / sx, ch = H / sz, x0 = cx - W / 2, z0 = cz - H / 2;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const g = new THREE.PlaneGeometry(W / nx, H / nz, sx / nx, sz / nz); g.rotateX(-Math.PI / 2);
      g.translate(x0 + (i + 0.5) * W / nx, 0, z0 + (j + 0.5) * H / nz);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) { p.setX(k, x0 + Math.round((p.getX(k) - x0) / cw) * cw); p.setZ(k, z0 + Math.round((p.getZ(k) - z0) / ch) * ch); }
      g.computeBoundingSphere(); g.boundingSphere.radius += 12; // room for the wave displacement
      add(g, SEA_LEVEL, true);
    }
  };
  tiled(1400, 2400, 280, 480, BEACH.shoreX - 60 + 700, 0, 4, 6); // dense grid near the coast
  tiled(1650, 790, 220, 102, -225, BAY.wallZ - 395, 4, 2); // bay: x -1050..600, ends under the west shore, reaches the North Hills beach
  const far = new THREE.PlaneGeometry(12000, 12000, 40, 40); far.rotateX(-Math.PI / 2);
  const farMesh = add(far, SEA_LEVEL - 0.25); farMesh.renderOrder = -1;
  group.userData.material = mat;
  return group;
}
