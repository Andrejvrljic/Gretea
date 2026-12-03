import * as THREE from 'three';
import { patchMaterial } from '../core/utils.js';

/**
 * Tileable fbm value noise, pre-computed once on the CPU (same octave structure as the former per-pixel
 * shader version). Sampling one texture instead of 16 hashes per call saves a lot of GPU time on phones.
 * Domain period: 32 units (texture covers p in [0,32) at 8 texels per unit).
 */
function buildNoiseTexture() {
  const N = 256, P = 32; // texels, lattice period of octave 1
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const vnoise = (x, y, period) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const w = (a) => ((a % period) + period) % period;
    const a = hash(w(ix), w(iy)), b = hash(w(ix + 1), w(iy)), c = hash(w(ix), w(iy + 1)), d = hash(w(ix + 1), w(iy + 1));
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let x = (i / N) * P, y = (j / N) * P, amp = 0.5, sum = 0, per = P;
    for (let o = 0; o < 4; o++) { sum += amp * vnoise(x, y, per); x *= 2; y *= 2; per *= 2; amp *= 0.5; }
    const v = Math.round(Math.min(1, sum / 0.9375) * 255 * 0.9375);
    const k = (j * N + i) * 4; data[k] = v; data[k + 1] = v; data[k + 2] = v; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
export const NOISE_TEX = buildNoiseTexture();

export const NOISE_GLSL = /* glsl */`
uniform sampler2D tNoiseTex;
float fbm(vec2 p){ return texture2D(tNoiseTex, p * 0.03125).r; }
`;
/** Every shader that includes NOISE_GLSL must get the texture uniform. */
export function addNoiseUniform(shader) { shader.uniforms.tNoiseTex = { value: NOISE_TEX }; }

/**
 * Ground surface: anti-tiling (second rotated sample + macro brightness noise) and optional rain puddles.
 * opts: macroScale (in uv units), macroAmp, tint, wet (0..1 puddle capability)
 */
export function groundPatch(material, { macroScale = 0.05, macroAmp = 0.12, wet = 0, key = 'g', layer = null, layerScale = 0.2, layerGain = 1.3 } = {}) {
  patchMaterial(material, 'ground' + key, (shader) => {
    shader.uniforms.macroScale = { value: macroScale };
    shader.uniforms.macroAmp = { value: macroAmp };
    shader.uniforms.wetAmount = { value: wet };
    shader.uniforms.tLayer = { value: layer }; shader.uniforms.layerScale = { value: layerScale }; shader.uniforms.layerGain = { value: layerGain };
    addNoiseUniform(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float macroScale, macroAmp, wetAmount;\n' + (layer ? '#define G_LAYER\nuniform sampler2D tLayer; uniform float layerScale, layerGain;\n' : '') + 'uniform vec4 worldGlobals;\n' + NOISE_GLSL + '\nfloat gPuddle = 0.0;')
      .replace('#include <map_fragment>', /* glsl */`
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec2 uvR = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.61 + 0.37;
  vec4 s2 = texture2D( map, uvR );
  float mN = fbm( vMapUv * macroScale );
  sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, s2.rgb, smoothstep(0.3, 0.7, mN) * 0.6 );
  sampledDiffuseColor.rgb *= mix( 1.0 - macroAmp, 1.0 + macroAmp, fbm( vMapUv * macroScale * 0.27 + 11.0 ) );
#ifdef G_LAYER
  // second photo texture in large natural patches (e.g. mossy grass with stones between the lawn)
  vec3 lay = texture2D( tLayer, vMapUv * layerScale ).rgb * layerGain;
  sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, lay, smoothstep(0.4, 0.62, fbm( vMapUv * 0.085 + 5.0 )) * 0.8 );
#endif
  diffuseColor *= sampledDiffuseColor;
  float rain = worldGlobals.y;
  gPuddle = wetAmount * rain * smoothstep(0.52, 0.62, fbm( vMapUv * macroScale * 3.1 + 3.0 ));
  float dampness = wetAmount * rain;
  diffuseColor.rgb *= mix(1.0, 0.55, max(dampness * 0.8, gPuddle));
#endif`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.35, 0.03, gPuddle), clamp(wetAmount * worldGlobals.y + gPuddle, 0.0, 1.0));')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, gPuddle));');
  });
  return material;
}

export const FACADE_SETS = ['red_brick_03', 'white_plaster_02', 'clay_roof_tiles_02', 'gravel_concrete_03', 'corrugated_iron_02', 'granite_tile'];

export async function createMaterials(assets, engine) {
  const [asphalt, sidewalk, grass, sand, plaster, concrete, grassLayer, ...facadeSets] = await Promise.all([
    assets.pbr('asphalt_02'), assets.pbr('concrete_pavement'), assets.pbr('leafy_grass'), assets.pbr('aerial_beach_01'),
    assets.pbr('beige_wall_001', { arm: false }), assets.pbr('concrete_wall_008'), assets.pbr('aerial_grass_rock', { arm: false }),
    // Poly Haven photo scans for all buildings (atlas tiles 0-5): brick, smooth plaster, clay roof tiles,
    // gravel roof, corrugated iron, granite
    ...FACADE_SETS.map((n) => assets.pbr(n, { arm: false })),
  ]);
  const std = (maps, extra = {}) => engine.prepMaterial(new THREE.MeshStandardMaterial({ ...maps, metalness: 0, ...extra }));

  const m = {};
  m.asphalt = groundPatch(std(asphalt, { color: new THREE.Color(0.82, 0.82, 0.84), normalScale: new THREE.Vector2(0.9, 0.9) }), { macroScale: 0.04, macroAmp: 0.16, wet: 1, key: 'asphalt' });
  m.sidewalk = groundPatch(std(sidewalk, { color: new THREE.Color(1.02, 1.0, 0.96), normalScale: new THREE.Vector2(0.8, 0.8) }), { macroScale: 0.05, macroAmp: 0.1, wet: 0.7, key: 'sidewalk' });
  m.plaza = groundPatch(std(sidewalk, { color: new THREE.Color(0.93, 0.9, 0.85) }), { macroScale: 0.03, macroAmp: 0.08, wet: 0.5, key: 'plaza' });
  m.grass = groundPatch(std(grass, { color: new THREE.Color(0.48, 0.6, 0.34) }), { macroScale: 0.03, macroAmp: 0.22, wet: 0.2, key: 'grass', layer: grassLayer.map, layerScale: 0.19, layerGain: 1.25 });
  m.sand = groundPatch(std(sand, { color: new THREE.Color(0.86, 0.79, 0.67) }), { macroScale: 0.02, macroAmp: 0.1, wet: 0.3, key: 'sand' });
  m.curb = std({ map: concrete.map, normalMap: concrete.normalMap }, { color: new THREE.Color(0.95, 0.94, 0.92), roughness: 0.85 });
  m.concrete = std(concrete, { color: new THREE.Color(0.9, 0.9, 0.9) });
  m.textures = { asphalt, sidewalk, grass, sand, plaster, concrete, facadeSets };
  return m;
}
