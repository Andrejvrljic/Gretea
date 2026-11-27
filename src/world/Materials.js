import * as THREE from 'three';
import { patchMaterial } from '../core/utils.js';

export const NOISE_GLSL = /* glsl */`
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1,0)), u.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

/**
 * Ground surface: anti-tiling (second rotated sample + macro brightness noise) and optional rain puddles.
 * opts: macroScale (in uv units), macroAmp, tint, wet (0..1 puddle capability)
 */
export function groundPatch(material, { macroScale = 0.05, macroAmp = 0.12, wet = 0, key = 'g' } = {}) {
  patchMaterial(material, 'ground' + key, (shader) => {
    shader.uniforms.macroScale = { value: macroScale };
    shader.uniforms.macroAmp = { value: macroAmp };
    shader.uniforms.wetAmount = { value: wet };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float macroScale, macroAmp, wetAmount;\nuniform vec4 worldGlobals;\n' + NOISE_GLSL + '\nfloat gPuddle = 0.0;')
      .replace('#include <map_fragment>', /* glsl */`
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec2 uvR = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.61 + 0.37;
  vec4 s2 = texture2D( map, uvR );
  float mN = fbm( vMapUv * macroScale );
  sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, s2.rgb, smoothstep(0.3, 0.7, mN) * 0.6 );
  sampledDiffuseColor.rgb *= mix( 1.0 - macroAmp, 1.0 + macroAmp, fbm( vMapUv * macroScale * 0.27 + 11.0 ) );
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

export async function createMaterials(assets, engine) {
  const [asphalt, sidewalk, grass, sand, plaster, concrete, facade] = await Promise.all([
    assets.pbr('asphalt_02'), assets.pbr('concrete_pavement'), assets.pbr('leafy_grass'), assets.pbr('aerial_beach_01'),
    assets.pbr('beige_wall_001'), assets.pbr('concrete_wall_008'), assets.pbr('concrete_tile_facade'),
  ]);
  const std = (maps, extra = {}) => engine.prepMaterial(new THREE.MeshStandardMaterial({ ...maps, metalness: 0, ...extra }));

  const m = {};
  m.asphalt = groundPatch(std(asphalt, { color: new THREE.Color(0.82, 0.82, 0.84), normalScale: new THREE.Vector2(0.9, 0.9) }), { macroScale: 0.04, macroAmp: 0.16, wet: 1, key: 'asphalt' });
  m.sidewalk = groundPatch(std(sidewalk, { color: new THREE.Color(1.02, 1.0, 0.96), normalScale: new THREE.Vector2(0.8, 0.8) }), { macroScale: 0.05, macroAmp: 0.1, wet: 0.7, key: 'sidewalk' });
  m.plaza = groundPatch(std(sidewalk, { color: new THREE.Color(0.93, 0.9, 0.85) }), { macroScale: 0.03, macroAmp: 0.08, wet: 0.5, key: 'plaza' });
  m.grass = groundPatch(std(grass, { color: new THREE.Color(0.48, 0.6, 0.34) }), { macroScale: 0.03, macroAmp: 0.22, wet: 0.2, key: 'grass' });
  m.sand = groundPatch(std(sand, { color: new THREE.Color(0.86, 0.79, 0.67) }), { macroScale: 0.02, macroAmp: 0.1, wet: 0.3, key: 'sand' });
  m.curb = std({ map: concrete.map, normalMap: concrete.normalMap }, { color: new THREE.Color(0.95, 0.94, 0.92), roughness: 0.85 });
  m.concrete = std(concrete, { color: new THREE.Color(0.9, 0.9, 0.9) });
  m.textures = { asphalt, sidewalk, grass, sand, plaster, concrete, facade };
  return m;
}
