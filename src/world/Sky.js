import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { clamp, lerp, smoothstep } from '../core/utils.js';

/**
 * Time-of-day system built from real HDR sky captures (Poly Haven, CC0).
 * - Background: 4K sky photos blended between keyframes and rotated so the sun follows one consistent arc.
 * - Lighting: 1K HDRs blended into an equirect target, prefiltered (PMREM) as scene.environment.
 * - Provides sun/moon direction, colour, intensity, fog colour and "night factor" for city lights.
 */

// Keyframes (hour -> sky). Each sky's measured sun elevation is used, its azimuth is re-aligned.
const TIMELINE = [
  { t: 0.0, k: 'night' }, { t: 4.9, k: 'night' }, { t: 6.0, k: 'dawn' }, { t: 6.9, k: 'sunrise' },
  { t: 8.3, k: 'morning' }, { t: 10.6, k: 'noon' }, { t: 16.2, k: 'noon' }, { t: 18.1, k: 'evening' },
  { t: 19.15, k: 'sunrise' }, { t: 19.95, k: 'dusk' }, { t: 21.1, k: 'night' }, { t: 24.0, k: 'night' },
];

// Artistic calibration per sky: target ambient level, sun boost, exposure, fog density, light elevation override.
const LOOK = {
  night:   { amb: 0.035, sun: 0.0, moon: 1, exposure: 1.55,  fog: 0.0004,  sunElev: null, lights: 1.0 },
  dawn:    { amb: 0.16,  sun: 0.0, moon: 0, exposure: 1.35, fog: 0.0006,  sunElev: -2,   lights: 0.85 },
  sunrise: { amb: 0.3,   sun: 0.95, moon: 0, exposure: 0.95, fog: 0.00045, sunElev: 4.7, lights: 0.3 },
  morning: { amb: 0.5,   sun: 0.95, moon: 0, exposure: 0.72, fog: 0.0003, sunElev: 18,   lights: 0.0 },
  noon:    { amb: 0.62,  sun: 1.0,  moon: 0, exposure: 0.6,  fog: 0.00022, sunElev: 52,  lights: 0.0 },
  evening: { amb: 0.42,  sun: 1.0,  moon: 0, exposure: 0.78, fog: 0.0003, sunElev: 11,   lights: 0.08 },
  dusk:    { amb: 0.14,  sun: 0.0,  moon: 0, exposure: 1.2, fog: 0.0005, sunElev: -3,   lights: 0.9 },
};

/** Direct sun irradiance from elevation (simple atmospheric attenuation), in the scene's light units. */
function sunStrength(elevDeg) {
  const e = Math.max(elevDeg, 0) * Math.PI / 180;
  return 14 * smoothstep(-1.0, 5.0, elevDeg) * (0.3 + 0.7 * Math.sqrt(Math.sin(e)));
}
/** Sunlight colour: warm near the horizon, neutral-warm at midday. */
function sunColorAt(elevDeg, out) {
  const t = smoothstep(1, 35, elevDeg);
  return out.setRGB(1.0, lerp(0.58, 0.95, t), lerp(0.32, 0.86, t));
}

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // on the far plane
}`;

const SKY_FRAG = /* glsl */`
uniform sampler2D texA, texB;
uniform float blend, gainA, gainB, rotA, rotB, crop;
uniform vec3 sunDir, sunColor, horizonColor, groundColor;
uniform float sunDisk, time, overcast;
varying vec3 vDir;
#define PI 3.141592653589793
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 sampleSky(sampler2D tex, vec3 d, float rot, float gain) {
  float elev = asin(clamp(d.y, -1.0, 1.0));
  float vImg = (PI * 0.5 - elev) / PI / crop;
  float u = (atan(d.z, d.x) - rot) / (2.0 * PI) + 0.5;
  vec2 uv = vec2(fract(u), 1.0 - clamp(vImg, 0.0, 0.999));
  // seam-free derivatives across the u wrap (avoids a 1px mip seam line)
  vec2 uvB = vec2(fract(u + 0.5) - 0.5, uv.y);
  vec2 dx = dFdx(uv), dy = dFdy(uv), dxB = dFdx(uvB), dyB = dFdy(uvB);
  if (dot(dxB, dxB) < dot(dx, dx)) dx = dxB;
  if (dot(dyB, dyB) < dot(dy, dy)) dy = dyB;
  return srgbToLinear(textureGrad(tex, uv, dx, dy).rgb) * gain;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 a = sampleSky(texA, d, rotA, gainA);
  vec3 b = sampleSky(texB, d, rotB, gainB);
  vec3 col = mix(a, b, blend);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum) * vec3(0.92, 0.96, 1.0) * 0.65, overcast);
  // below the horizon fade into haze/ground (the ocean and terrain cover most of it)
  float below = smoothstep(0.0, -0.12, d.y);
  col = mix(col, mix(horizonColor, groundColor, smoothstep(0.0, -0.5, d.y)), below);
  // HDR sun disk + glow (clipped in the LDR photo)
  float cosA = dot(d, sunDir);
  float disk = smoothstep(0.99996, 0.99999, cosA);
  float glow = pow(max(cosA, 0.0), 900.0) * 0.6 + pow(max(cosA, 0.0), 60.0) * 0.04;
  col += sunColor * (disk * 60.0 + glow) * sunDisk * smoothstep(-0.03, 0.02, sunDir.y);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const ENV_FRAG = /* glsl */`
uniform sampler2D envA, envB;
uniform float blend, gainA, gainB, rotA, rotB, envClamp;
uniform vec3 groundColor;
varying vec2 vUv;
#define PI 3.141592653589793
vec3 sampleEnv(sampler2D tex, vec3 d, float rot, float gain) {
  float u = (atan(d.z, d.x) - rot) / (2.0 * PI) + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5;
  return texture2D(tex, vec2(fract(u), v)).rgb * gain;
}
void main() {
  // equirect output in three.js convention
  float phi = (vUv.x - 0.5) * 2.0 * PI;
  float theta = (vUv.y - 0.5) * PI;
  vec3 d = vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));
  vec3 c = mix(sampleEnv(envA, d, rotA, gainA), sampleEnv(envB, d, rotB, gainB), blend);
  // replace the lower hemisphere with a ground bounce colour
  c = mix(c, groundColor, smoothstep(0.02, -0.15, d.y));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= min(1.0, envClamp / max(l, 1e-4)); // tame fireflies (stars) for glossy reflections
  gl_FragColor = vec4(c, 1.0);
}`;

export class Sky {
  constructor(renderer, scene, assets) {
    this.renderer = renderer; this.scene = scene; this.assets = assets;
    this.hour = 9.0; // start in the morning
    this.sunDir = new THREE.Vector3(0.5, 0.6, 0.3).normalize();
    this.lightDir = this.sunDir.clone();
    this.lightColor = new THREE.Color(1, 1, 1);
    this.lightIntensity = 3;
    this.envIntensity = 1;
    this.exposure = 1;
    this.nightFactor = 0;
    this.fogColor = new THREE.Color(0.7, 0.8, 0.9);
    this.fogSunColor = new THREE.Color(1, 0.9, 0.7);
    this.fogDensity = 0.0004;
    this.isMoon = false;
    this._envTimer = 0; this._lastEnvKey = ''; this.overcast = 0;
  }

  async load() {
    this.meta = await this.assets.json('sky/sky.json');
    const keys = Object.keys(this.meta);
    this.skyTex = {}; this.envTex = {}; this._loading = {}; this._lastUsed = {};
    this._texLoader = new THREE.TextureLoader();
    this._rgbe = new RGBELoader().setDataType(THREE.HalfFloatType);
    // derive per-sky calibration
    this.cal = {};
    for (const k of keys) {
      const m = this.meta[k];
      const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const look = LOOK[k];
      const norm = look.amb / Math.max(lum(m.ambient), 1e-4);
      const sunAz = (m.sunU - 0.5) * Math.PI * 2; // atan2(z,x) of sun in the raw image
      const elev = look.sunElev ?? (90 - m.sunV * 180);
      const irr = m.sunIrr; const il = Math.max(lum(irr), 1e-5);
      const sunCol = new THREE.Color(irr[0] / il, irr[1] / il, irr[2] / il);
      // keep sun colour sane (clouds can skew it)
      sunCol.r = clamp(sunCol.r, 0.6, 1.6); sunCol.g = clamp(sunCol.g, 0.55, 1.3); sunCol.b = clamp(sunCol.b, 0.3, 1.3);
      const horizon = new THREE.Color(...m.horizon.map((v) => v * norm));
      this.cal[k] = { norm, sunAz, elev, sunCol, clarity: look.sun, horizon, look, bgGain: norm / m.scale, crop: m.crop };
    }

    // background sky dome
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        texA: { value: null }, texB: { value: null }, blend: { value: 0 }, gainA: { value: 1 }, gainB: { value: 1 },
        rotA: { value: 0 }, rotB: { value: 0 }, crop: { value: 0.56 }, sunDir: { value: new THREE.Vector3() },
        sunColor: { value: new THREE.Color() }, sunDisk: { value: 1 }, horizonColor: { value: new THREE.Color() },
        groundColor: { value: new THREE.Color() }, time: { value: 0 }, overcast: { value: 0 },
      },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), this.skyMat);
    this.dome.frustumCulled = false; this.dome.renderOrder = -1000;
    this.scene.add(this.dome);

    // environment blend target + PMREM
    this.envRT = new THREE.WebGLRenderTarget(1024, 512, { type: THREE.HalfFloatType, depthBuffer: false });
    this.envRT.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.envMat = new THREE.ShaderMaterial({
      uniforms: { envClamp: { value: 1000 }, envA: { value: null }, envB: { value: null }, blend: { value: 0 }, gainA: { value: 1 }, gainB: { value: 1 }, rotA: { value: 0 }, rotB: { value: 0 }, groundColor: { value: new THREE.Color() } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: ENV_FRAG, depthTest: false, depthWrite: false,
    });
    this.envQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.envMat);
    this.envScene = new THREE.Scene(); this.envScene.add(this.envQuad);
    this.envCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmremRT = null;
    await this.prepare(this.hour);
    this.update(0, null, true);
  }

  /**
   * On-demand sky streaming: only the two skies of the current time segment (plus the next one, ahead of
   * time) are downloaded and kept on the GPU. Others are released again. Saves ~9 MB of downloads at start
   * and well over 100 MB of video memory.
   */
  ensure(k) {
    if (this.skyTex[k]) return Promise.resolve();
    if (this._loading[k]) return this._loading[k];
    const base = this.assets.url('sky/');
    this._loading[k] = Promise.all([
      this._texLoader.loadAsync(base + `sky_${k}.jpg`),
      this._rgbe.loadAsync(base + `env_${k}.hdr`),
    ]).then(([bg, env]) => {
      bg.wrapS = THREE.RepeatWrapping; bg.colorSpace = THREE.NoColorSpace; bg.anisotropy = 4; // decoded manually in shader
      if (this.maxWidth && bg.image && bg.image.width > this.maxWidth) {
        const c = document.createElement('canvas'); c.width = this.maxWidth; c.height = Math.round(bg.image.height * this.maxWidth / bg.image.width);
        c.getContext('2d').drawImage(bg.image, 0, 0, c.width, c.height); bg.image = c; bg.needsUpdate = true;
      }
      env.mapping = THREE.EquirectangularReflectionMapping;
      env.wrapS = THREE.RepeatWrapping; env.minFilter = THREE.LinearFilter; env.magFilter = THREE.LinearFilter; env.generateMipmaps = false;
      this.skyTex[k] = bg; this.envTex[k] = env; this._lastUsed[k] = this._clock || 0;
      delete this._loading[k];
      this._envTimer = 0; this._lastEnvKey = '';
    }).catch((e) => { delete this._loading[k]; console.warn('sky load failed', k, e); });
    return this._loading[k];
  }

  /** Load everything needed for a given hour (used before showing the game after a time jump). */
  prepare(hour) {
    const [a, b] = this._segment(((hour % 24) + 24) % 24);
    return Promise.all([this.ensure(a), this.ensure(b)]);
  }

  _release(k) {
    this.skyTex[k]?.dispose(); this.envTex[k]?.dispose();
    delete this.skyTex[k]; delete this.envTex[k];
  }

  /** Sun azimuth (atan2(z,x)) along a consistent east->south->west arc. East = +X (over the ocean). */
  static sunAzimuth(h) { return Math.PI * (h - 6.8) / 12.4; }

  _segment(h) {
    for (let i = 0; i < TIMELINE.length - 1; i++) {
      const a = TIMELINE[i], b = TIMELINE[i + 1];
      if (h >= a.t && h <= b.t) { const f = (h - a.t) / Math.max(b.t - a.t, 1e-6); return [a.k, b.k, smoothstep(0, 1, f)]; }
    }
    return ['night', 'night', 0];
  }

  update(dt, camera, force = false) {
    if (!this.cal) return;
    let [ka, kb, f] = this._segment(this.hour);
    // streaming: request current + upcoming skies, fall back to whatever is loaded meanwhile
    const [na, nb] = this._segment((this.hour + 0.9) % 24);
    for (const k of [ka, kb, na, nb]) if (!this.skyTex[k]) this.ensure(k);
    if (!this.skyTex[kb] && this.skyTex[ka]) { kb = ka; }
    if (!this.skyTex[ka] && this.skyTex[kb]) { ka = kb; }
    if (!this.skyTex[ka]) { if (!this._last) return; [ka, kb, f] = this._last; }
    this._last = [ka, kb, f];
    this._clock = (this._clock || 0) + dt * 1000;
    const now = this._clock;
    for (const k of [ka, kb, na, nb]) this._lastUsed[k] = now;
    this._gcT = (this._gcT || 0) + dt;
    if (this._gcT > 8) {
      this._gcT = 0;
      for (const k of Object.keys(this.skyTex)) if (now - (this._lastUsed[k] || 0) > 20000) this._release(k);
    }
    const A = this.cal[ka], B = this.cal[kb];
    const az = Sky.sunAzimuth(this.hour);
    const isNight = this.hour < 6.0 || this.hour > 20.2;
    // Moon follows its own slow arc
    const moonAz = Math.PI * ((this.hour + 24 - 19.5) % 24) / 12 - Math.PI * 0.15;
    const azA = ka === 'night' ? moonAz : az, azB = kb === 'night' ? moonAz : az;
    const rotA = azA - A.sunAz, rotB = azB - B.sunAz;
    // light elevation interpolated between the skies' measured suns
    let elev = lerp(A.elev, B.elev, f);
    const lightAz = f < 0.5 ? azA : azB;
    const useAz = (ka === 'night') === (kb === 'night') ? az : lightAz;
    const azL = (ka === 'night' && kb === 'night') ? moonAz : useAz;
    const e = THREE.MathUtils.degToRad(elev);
    this.sunDir.set(Math.cos(azL) * Math.cos(e), Math.sin(e), Math.sin(azL) * Math.cos(e)).normalize();

    // sun / moon light
    const moonW = lerp(A.look.moon, B.look.moon, f);
    this.isMoon = moonW > 0.5;
    const sunI = sunStrength(elev) * lerp(A.clarity, B.clarity, f);
    const moonI = 0.5 * moonW;
    const col = sunColorAt(elev, new THREE.Color());
    if (this.isMoon) { col.setRGB(0.62, 0.72, 1.0); }
    this.lightColor.copy(col);
    // fade light when sun is under the horizon
    const horizonFade = 1;
    this.lightIntensity = (this.isMoon ? moonI : sunI) * horizonFade;
    // keep light direction above horizon for shadows
    this.lightDir.copy(this.sunDir); if (this.lightDir.y < 0.06) { this.lightDir.y = 0.06; this.lightDir.normalize(); }

    this.exposure = lerp(A.look.exposure, B.look.exposure, f);
    this.nightFactor = lerp(A.look.lights, B.look.lights, f);
    this.envIntensity = 1.0;
    this.fogDensity = lerp(A.look.fog, B.look.fog, f);
    this.fogColor.copy(A.horizon).lerp(B.horizon, f);
    // fog colour: slightly desaturated horizon colour
    const fl = this.fogColor.r * 0.2126 + this.fogColor.g * 0.7152 + this.fogColor.b * 0.0722;
    this.fogColor.lerp(new THREE.Color(fl, fl, fl), 0.25);
    this.fogSunColor.copy(this.lightColor).multiplyScalar(Math.min(this.lightIntensity * 0.25, 2.5)).add(this.fogColor);

    // sky uniforms
    const u = this.skyMat.uniforms;
    u.texA.value = this.skyTex[ka]; u.texB.value = this.skyTex[kb]; u.blend.value = f;
    u.gainA.value = A.bgGain; u.gainB.value = B.bgGain; u.rotA.value = rotA; u.rotB.value = rotB;
    u.sunDir.value.copy(this.sunDir); u.sunColor.value.copy(this.lightColor).multiplyScalar(this.isMoon ? 0.6 : 1);
    u.sunDisk.value = (this.isMoon ? 0.0 : clamp(sunI / 6, 0, 1.5)) * (1 - this.overcast);
    u.overcast.value = this.overcast;
    u.horizonColor.value.copy(this.fogColor);
    u.groundColor.value.copy(this.fogColor).multiplyScalar(0.35);
    if (camera) this.dome.position.copy(camera.position);
    this.dome.scale.setScalar(camera ? camera.far * 0.9 / 10 : 100);

    // environment map (throttled)
    this._envTimer -= dt;
    // re-filter the environment only when the sky has visibly changed (PMREM is costly on mobile GPUs)
    const key = ka + kb + (Math.round(f * 40) / 40).toFixed(3) + (Math.round(rotA * 20) / 20).toFixed(2);
    if (force || (this._envTimer <= 0 && key !== this._lastEnvKey)) {
      this._envTimer = 2.0; this._lastEnvKey = key;
      const eu = this.envMat.uniforms;
      eu.envA.value = this.envTex[ka]; eu.envB.value = this.envTex[kb]; eu.blend.value = f;
      eu.gainA.value = A.norm; eu.gainB.value = B.norm; eu.rotA.value = rotA; eu.rotB.value = rotB;
      const clampOf = (k) => (k === 'night' ? 0.25 : k === 'dusk' || k === 'dawn' ? 6 : 1000);
      eu.envClamp.value = Math.exp(Math.log(clampOf(ka)) * (1 - f) + Math.log(clampOf(kb)) * f);
      // ground bounce: sky ambient * typical urban albedo, plus a little sun
      eu.groundColor.value.copy(this.fogColor).multiplyScalar(0.22).add(new THREE.Color().copy(this.lightColor).multiplyScalar(this.lightIntensity * Math.max(this.sunDir.y, 0) * 0.035));
      const prevTarget = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.envRT);
      this.renderer.render(this.envScene, this.envCam);
      this.renderer.setRenderTarget(prevTarget);
      this.pmremRT = this.pmrem.fromEquirectangular(this.envRT.texture, this.pmremRT);
      this.scene.environment = this.pmremRT.texture;
    }
  }

  setHour(h) { this.hour = ((h % 24) + 24) % 24; this._envTimer = 0; }
  advance(dtGameHours) { this.setHour(this.hour + dtGameHours); }
}
