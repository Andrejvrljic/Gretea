import * as THREE from 'three';

/**
 * Global exponential height fog with sun in-scattering, injected into all built-in materials.
 * Values are shared between every program by using uniform values whose clone() returns themselves.
 */
class SharedVector3 extends THREE.Vector3 { clone() { return this; } }
class SharedVector4 extends THREE.Vector4 { clone() { return this; } }
class SharedColor extends THREE.Color { clone() { return this; } }

export const atmosphere = {
  cameraPos: new SharedVector3(),
  sunDir: new SharedVector3(0, 1, 0),
  sunColor: new SharedColor(1, 1, 1),
  // x: height falloff, y: base density multiplier, z: sun glow exponent, w: max opacity
  params: new SharedVector4(0.0028, 1, 10, 0.97),
  // x: time (s), y: rain/wetness 0..1, z: night factor, w: unused
  globals: new SharedVector4(0, 0, 0, 0),
};

const uniformsToAdd = {
  fogCameraPos: { value: atmosphere.cameraPos },
  fogSunDir: { value: atmosphere.sunDir },
  fogSunColor: { value: atmosphere.sunColor },
  fogParams: { value: atmosphere.params },
  worldGlobals: { value: atmosphere.globals },
};

export function installAtmosphere() {
  for (const name of ['basic', 'lambert', 'phong', 'standard', 'physical', 'toon', 'matcap', 'points', 'sprite', 'dashed']) {
    const lib = THREE.ShaderLib[name];
    if (lib) Object.assign(lib.uniforms, uniformsToAdd);
  }
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  {
    vec4 fwp = vec4( transformed, 1.0 );
    #ifdef USE_INSTANCING
      fwp = instanceMatrix * fwp;
    #endif
    #ifdef USE_BATCHING
      fwp = batchingMatrix * fwp;
    #endif
    vFogWorldPos = ( modelMatrix * fwp ).xyz;
  }
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  uniform vec3 fogCameraPos;
  uniform vec3 fogSunDir;
  uniform vec3 fogSunColor;
  uniform vec4 fogParams;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  vec3 applyHeightFog( vec3 col, vec3 wp ) {
    vec3 ray = wp - fogCameraPos;
    float dist = length( ray );
    vec3 rd = ray / max( dist, 1e-4 );
    #ifdef FOG_EXP2
      float k = fogParams.x;
      float h0 = max( fogCameraPos.y, 0.0 );
      float ry = ray.y;
      float integ = abs( ry ) > 0.01 ? ( 1.0 - exp( -k * ry ) ) / ( k * ry ) : 1.0;
      float amount = fogDensity * fogParams.y * exp( -k * h0 ) * integ * dist;
      float f = clamp( 1.0 - exp( -amount ), 0.0, fogParams.w );
    #else
      float f = smoothstep( fogNear, fogFar, dist );
    #endif
    float sunAmt = pow( max( dot( rd, fogSunDir ), 0.0 ), fogParams.z );
    vec3 fc = mix( fogColor, fogSunColor, sunAmt );
    return mix( col, fc, f );
  }
#endif`;
  THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  gl_FragColor.rgb = applyHeightFog( gl_FragColor.rgb, vFogWorldPos );
#endif`;
}

/** For custom ShaderMaterials that want the same fog. */
export function atmosphereUniforms() { return { ...uniformsToAdd, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } }; }
