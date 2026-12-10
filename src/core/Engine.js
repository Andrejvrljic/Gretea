import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { installAtmosphere, atmosphere } from './Atmosphere.js';
import { setLodScale } from '../world/Culling.js';

installAtmosphere();

// Very glossy surfaces (car paint, glass, metal) catching the sun can produce highlights above the
// half-float limit (65504) -> Infinity in the scene target; bloom then smears it into blocks that the
// tone mapper turns into black squares. Cap every lit/unlit material output (no visible change: anything
// above ~20 is already pure white after tone mapping) and drop NaN (max() returns the non-NaN operand).
const HDR_MAX = '256.0';
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(
  'gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
  `gl_FragColor = vec4( min( max( outgoingLight, vec3( 0.0 ) ), vec3( ${HDR_MAX} ) ), diffuseColor.a );`);

/**
 * Single final post pass (was three separate passes): colour grade -> ACES filmic tone mapping -> sRGB,
 * plus sharpen / speed blur / chromatic aberration / vignette / grain / damage flash.
 * Same maths as before, but two full-screen passes fewer per frame.
 */
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null }, time: { value: 0 }, vignette: { value: 0.28 }, grain: { value: 0.02 },
    aberration: { value: 0.0007 }, speedBlur: { value: 0 }, resolution: { value: new THREE.Vector2(1, 1) }, sharpen: { value: 0.25 },
    flash: { value: 0 }, flashColor: { value: new THREE.Color(1, 0, 0) }, wasted: { value: 0 },
    exposure: { value: 1 }, saturation: { value: 1.12 }, contrast: { value: 1.06 },
    lift: { value: new THREE.Vector3(0.0, 0.0, 0.004) }, gain: { value: new THREE.Vector3(1.03, 1.0, 0.97) }, nightTint: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float time, vignette, grain, aberration, speedBlur, sharpen, flash, wasted;
    uniform float exposure, saturation, contrast, nightTint; uniform vec3 lift, gain;
    uniform vec2 resolution; uniform vec3 flashColor; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    vec3 ncRRTODT(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    // HDR scene colour -> graded, tone-mapped linear colour in [0,1]
    vec3 toLDR(vec3 c) {
      vec3 col = min(max(c, 0.0), vec3(${HDR_MAX}));
      vec3 lg = log2(col + 1e-4);
      lg = (lg - log2(0.18)) * contrast + log2(0.18);
      col = exp2(lg);
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, saturation);
      col = col * gain + lift * l;
      col = mix(col, col * vec3(0.86, 0.95, 1.12), nightTint);
      const mat3 ACESIn = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 ACESOut = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      col *= exposure / 0.6;
      col = ACESOut * ncRRTODT(ACESIn * col);
      return clamp(col, 0.0, 1.0);
    }
    vec3 S(vec2 uv) { return toLDR(texture2D(tDiffuse, uv).rgb); }
    vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    void main(){
      vec2 uv = vUv; vec2 dc = uv - 0.5;
      vec3 col;
      if (speedBlur > 0.001) {
        vec3 acc = vec3(0.0); float wsum = 0.0;
        for (int i = 0; i < 8; i++) { float t = float(i) / 7.0; float w = 1.0 - t * 0.6; vec2 o = dc * t * speedBlur * 0.08 * smoothstep(0.1, 0.6, length(dc)); acc += S(uv - o) * w; wsum += w; }
        col = acc / wsum;
      } else {
        vec2 px = 1.0 / resolution;
        vec3 c0 = S(uv);
        vec3 n = S(uv + vec2(px.x, 0)) + S(uv - vec2(px.x, 0)) + S(uv + vec2(0, px.y)) + S(uv - vec2(0, px.y));
        col = c0 + (c0 * 4.0 - n) * sharpen * 0.25;
      }
      float ca = aberration * dot(dc, dc) * 4.0;
      if (ca > 1e-5) {
        col.r = mix(col.r, S(uv - dc * ca * 2.0).r, 0.7);
        col.b = mix(col.b, S(uv + dc * ca * 2.0).b, 0.7);
      }
      col = toSRGB(clamp(col, 0.0, 1.0));
      float v = smoothstep(0.85, 0.2, length(dc * vec2(1.0, 0.85)));
      col *= mix(1.0 - vignette, 1.0, v);
      col += (h(uv * resolution + fract(time) * 100.0) - 0.5) * grain;
      col = mix(col, flashColor, flash * smoothstep(0.2, 0.75, length(dc)));
      float g = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(g) * vec3(1.05, 0.95, 0.9), wasted);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

/**
 * Upscaler (in the spirit of AMD FSR 1): the 3D scene is rendered at the internal resolution as before, but the
 * final image is reconstructed at the screen's full native resolution instead of letting the browser stretch it
 * bilinearly. Catmull-Rom bicubic reconstruction + contrast-adaptive sharpening (CAS), clamped to the local
 * min/max so edges get crisp without halos. Film grain is added here at native resolution (no blocky noise).
 * Cost: one cheap full-screen pass with 9 texture taps; the expensive scene rendering does not change.
 */
const UpscaleShader = {
  uniforms: { tDiffuse: { value: null }, srcSize: { value: new THREE.Vector2(1, 1) }, sharp: { value: 1.0 }, grain: { value: 0.02 }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec2 srcSize; uniform float sharp, grain, time; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    // Catmull-Rom bicubic with 5 bilinear taps (corner taps dropped, weights renormalised)
    vec3 bicubic(vec2 uv) {
      vec2 sp = uv * srcSize, t1 = floor(sp - 0.5) + 0.5, f = sp - t1;
      vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
      vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
      vec2 w12 = w1 + w2, t12 = (t1 + w2 / w12) / srcSize, t0 = (t1 - 1.0) / srcSize, t3 = (t1 + 2.0) / srcSize;
      vec3 r = texture2D(tDiffuse, vec2(t0.x, t12.y)).rgb * (w0.x * w12.y)
             + texture2D(tDiffuse, vec2(t12.x, t0.y)).rgb * (w12.x * w0.y)
             + texture2D(tDiffuse, t12).rgb * (w12.x * w12.y)
             + texture2D(tDiffuse, vec2(t3.x, t12.y)).rgb * (w3.x * w12.y)
             + texture2D(tDiffuse, vec2(t12.x, t3.y)).rgb * (w12.x * w3.y);
      return r / (w0.x * w12.y + w12.x * w0.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
    }
    void main() {
      vec2 px = 1.0 / srcSize;
      vec3 c = bicubic(vUv);
      vec3 a = texture2D(tDiffuse, vUv + vec2(0.0, -px.y)).rgb, b = texture2D(tDiffuse, vUv + vec2(-px.x, 0.0)).rgb;
      vec3 d = texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb, e = texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb;
      vec3 mn = min(min(min(a, b), min(d, e)), c), mx = max(max(max(a, b), max(d, e)), c);
      // contrast-adaptive sharpening: strong on soft detail, gentle on already hard edges
      vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
      vec3 w = -amp / mix(8.0, 5.0, sharp);
      vec3 col = clamp((c + (a + b + d + e) * w) / (1.0 + 4.0 * w), mn, mx);
      col += (h(gl_FragCoord.xy + fract(time) * 100.0) - 0.5) * grain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

/**
 * Draws the scene into its own (multisampled) target. Only this one target carries MSAA: the post passes
 * ping-pong between plain targets, so each full-screen pass no longer writes 4 samples per pixel and resolves
 * them again (that cost ~6 MSAA resolves of the whole screen per frame, the main cost at 1440p / 4K).
 * The image is identical: post passes only ever read the resolved colour.
 */
class ScenePass extends Pass {
  constructor(scene, camera, rt) {
    super();
    this.needsSwap = false;
    this.inner = new RenderPass(scene, camera);
    this.rt = rt;
    this.readsScene = null; // the pass that reads this.rt directly (AO): set by the engine
    this.copy = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), vertexShader: CopyShader.vertexShader, fragmentShader: CopyShader.fragmentShader, depthTest: false, depthWrite: false }));
  }
  render(renderer, writeBuffer, readBuffer) {
    if (this.readsScene?.enabled) { this.inner.render(renderer, null, this.rt); return; } // AO reads the scene target itself
    if (!this.rt.samples) { this.inner.render(renderer, null, readBuffer); return; } // no MSAA: draw straight into the chain
    this.inner.render(renderer, null, this.rt);
    this.copy.material.uniforms.tDiffuse.value = this.rt.texture;
    renderer.setRenderTarget(readBuffer); this.copy.render(renderer);
  }
}

export class Engine {
  constructor(container, settings) {
    this.settings = settings;
    this.container = container;
    // depth: false — the scene is always drawn into the composer's own target (with its depth texture); the
    // canvas only receives the final full-screen pass, so it needs no depth buffer (saves memory at native resolution)
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, powerPreference: 'high-performance', stencil: false, logarithmicDepthBuffer: false });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    // energy saver: plain 3x3 PCF instead of the soft filter (a quarter of the shadow-map reads per pixel)
    renderer.shadowMap.type = settings.get('preset') === 'eco' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    renderer.info.autoReset = false;
    // compileAsync that tolerates materials disposed while their shaders compile (three's own version then throws in
    // a timer and never resolves: a house interior, a meal or a crater removed during a compile)
    renderer.compileAsync = function (scene, camera, target = null) {
      const mats = renderer.compile(scene, camera, target), parallel = renderer.extensions.get('KHR_parallel_shader_compile') !== null;
      return new Promise((resolve) => {
        const check = () => {
          for (const m of mats) { const p = renderer.properties.get(m).currentProgram; if (!p || p.isReady()) mats.delete(m); }
          if (mats.size) setTimeout(check, 10); else resolve(scene);
        };
        if (parallel) check(); else setTimeout(check, 10);
      });
    };
    container.appendChild(renderer.domElement);
    // graphics chip as reported by the browser (shown in the FPS overlay; a software renderer means no GPU is used)
    try { const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info'); this.gpuName = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); } catch { this.gpuName = '?'; }
    this.softwareGpu = /SwiftShader|llvmpipe|Software|Basic Render|Microsoft Basic/i.test(this.gpuName);
    renderer.domElement.id = 'game-canvas';

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xbfd1e5, 0.0004);
    this.camera = new THREE.PerspectiveCamera(settings.get('fov'), innerWidth / innerHeight, 0.15, settings.get('viewDistance'));
    this.camera.position.set(0, 50, 100);
    this.clock = new THREE.Clock();
    this.time = 0;
    this.dynScale = 1; // dynamic resolution factor (0.5 .. 1)

    this._setupShadows();
    this._setupComposer();
    this.resize();
    addEventListener('resize', () => this.resize());
    settings.onChange((k) => this.applySettings(k));
  }

  _setupShadows() {
    const s = this.settings;
    this.csm = new CSM({
      maxFar: this._shadowFar(),
      cascades: Math.max(1, s.get('shadows')),
      mode: 'practical',
      parent: this.scene,
      shadowMapSize: s.get('shadowRes'),
      lightDirection: new THREE.Vector3(-1, -1, -1).normalize(),
      lightIntensity: 3,
      lightNear: 1,
      lightFar: 3000,
      lightMargin: 400,
      shadowBias: -0.0009,
      camera: this.camera,
    });
    this.csm.fade = true;
    this.csm.lights.forEach((l, i) => { l.shadow.normalBias = [0.14, 0.45, 1.1][i] ?? 1.1; l.castShadow = s.get('shadows') > 0; });
  }

  /** Shadow range: the energy saver keeps one short cascade (sharp around the player, far fewer shadow casters). */
  _shadowFar() { const s = this.settings; return Math.min(s.get('viewDistance') * 0.3, 700, +s.get('shadowDist') || Infinity); }

  /** Must be called for every lit material BEFORE any custom onBeforeCompile patch is applied. */
  prepMaterial(material) {
    if (!material || material.userData._csm) return material;
    if (material.isMeshStandardMaterial || material.isMeshPhongMaterial || material.isMeshLambertMaterial || material.isMeshPhysicalMaterial) {
      this.csm.setupMaterial(material);
      material.userData._csm = true;
    }
    return material;
  }

  prepObject(root) {
    root.traverse((o) => {
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => this.prepMaterial(m));
    });
  }

  _setupComposer() {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    // the scene render target carries a depth texture so ambient occlusion can reuse the main depth
    // instead of rendering the whole city a second time
    this.sceneRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.settings.get('aa') === false ? 0 : this.settings.get('msaa'), depthTexture: new THREE.DepthTexture(size.x, size.y) });
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType }); // post chain: no MSAA
    this.composer = new EffectComposer(r, rt);
    this.renderPass = new ScenePass(this.scene, this.camera, this.sceneRT);
    this.composer.addPass(this.renderPass);
    this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.renderPass.readsScene = this.gtao;
    const gtaoRender = this.gtao.render.bind(this.gtao);
    this.gtao.render = (renderer, writeBuffer, readBuffer, dt, mask) => gtaoRender(renderer, writeBuffer, this.sceneRT, dt, mask);
    // AO is soft and low-frequency: compute it at half resolution (a quarter of the pixels), depth from the main pass
    const gtaoSetSize = this.gtao.setSize.bind(this.gtao);
    this.gtao.setSize = (w, h) => gtaoSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.blendIntensity = 0.85;
    this.gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1.5, thickness: 2.0, scale: 1.0, samples: 12, distanceFallOff: 1.0 });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.composer.addPass(this.gtao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.55, 1.6);
    // custom shaders (sky, water, particles) don't use opaque_fragment: clamp the bloom input as well
    const hp = this.bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
      `vec4 texel = min( max( texture2D( tDiffuse, vUv ), vec4( 0.0 ) ), vec4( ${HDR_MAX} ) );`);
    hp.needsUpdate = true;
    this.composer.addPass(this.bloom);
    this.finish = new ShaderPass(FinishShader);
    this.grade = this.finish; // grading now lives in the final pass
    this.composer.addPass(this.finish);
    this.smaa = new SMAAPass(size.x, size.y);
    // edge and blend-weight buffers only hold values 0..1: 8 bit like the reference SMAA (three uses 16-bit float,
    // twice the video memory for two full-screen targets, no visible difference)
    for (const rt of [this.smaa.edgesRT, this.smaa.weightsRT]) { rt.texture.type = THREE.UnsignedByteType; rt.dispose(); }
    this.composer.addPass(this.smaa);
    this.upscale = new ShaderPass(UpscaleShader);
    this.composer.addPass(this.upscale);
    this.applySettings();
  }

  applySettings(key) {
    const s = this.settings;
    if (!key || key === 'preset' || key === 'pixelRatio' || key === 'nativeCanvas') this.resize();
    this.gtao.enabled = !!s.get('ao');
    this.bloom.enabled = !!s.get('bloom');
    this.smaa.enabled = !s.get('msaa') && s.get('aa') !== false;
    const st = s.get('preset') === 'eco' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (this.renderer.shadowMap.type !== st) { // quality switched in the settings: lit materials pick up the other filter
      this.renderer.shadowMap.type = st;
      this.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); });
    }
    const ms = s.get('aa') === false ? 0 : (+s.get('msaa') || 0); // 'Kantenglättung' off: no MSAA either
    if (this.sceneRT.samples !== ms) { this.sceneRT.samples = ms; this.sceneRT.dispose(); } // reallocated on next use
    this.camera.far = s.get('viewDistance'); this.camera.fov = s.get('fov'); this.camera.updateProjectionMatrix();
    if (this.csm) {
      this.csm.maxFar = this._shadowFar();
      this.csm.lights.forEach((l) => {
        l.castShadow = s.get('shadows') > 0;
        if (l.shadow.mapSize.x !== s.get('shadowRes')) { l.shadow.mapSize.set(s.get('shadowRes'), s.get('shadowRes')); l.shadow.map?.dispose(); l.shadow.map = null; }
      });
      this.csm.updateFrustums();
    }
  }

  resize() {
    const w = this.container.clientWidth || innerWidth, h = this.container.clientHeight || innerHeight;
    // renderScale: multiplier on the device pixel ratio, or 'uhd' = render internally at 3840x2160 (4K)
    const rs = this.settings.get('renderScale') ?? 1;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const pxr = this.settings.get('pixelRatio');
    let pr = rs === 'uhd' ? 2160 / Math.max(h, 1) : dpr * Number(rs) * pxr;
    // energy saver on a plain (non-Retina) screen: never below one pixel per CSS pixel (otherwise just blurry)
    if (rs !== 'uhd' && pxr < 0.75) pr = Math.max(pr, Math.min(dpr, 1) * Number(rs));
    // a scaled 4K/5K monitor (e.g. Mac "looks like 2560x1440" = 5120x2880) would render ~15 million pixels per frame:
    // at native resolution never render more than 4K internally; the upscaler restores the full sharpness
    if (rs !== 'uhd' && Number(rs) <= 1) pr = Math.min(pr, Math.sqrt((3840 * 2160) / Math.max(1, w * h)));
    // internal = resolution the 3D scene is rendered at (unchanged cost); the canvas always has at least the
    // screen's native resolution and the upscaler reconstructs the final image there (sharp instead of stretched)
    // lowest dynamic scale: down to 60 % of the screen's NATIVE resolution (not of a supersampled / 4K request), so
    // a too-high resolution setting can always be rescued before the frame rate collapses
    // Retina / scaled 4K desktop screens (2 device pixels per CSS pixel) may go down to 1 internal pixel per CSS pixel:
    // still a full-HD image, sharpened up by the upscaler, instead of a juddering frame rate
    const floor = !this.maxPixelRatio && dpr >= 1.75 ? 0.5 : 0.6;
    this.minDyn = Math.max(0.1, Math.min(floor, (floor * dpr) / Math.max(pr, 0.01))); // never above the old 0.6 floor
    const internal = Math.min(Math.max(pr * this.dynScale, 0.35), this.maxPixelRatio || 3);
    // phones: the canvas stays at the internal resolution (no native-resolution post pass: less memory per frame)
    // energy saver: the same, the browser scales the canvas up (saves the full-resolution final pass)
    const out = this.composer && !this.lowMemory && this.settings.get('nativeCanvas') !== false ? Math.max(dpr, internal) : internal;
    this.renderer.setPixelRatio(out);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setPixelRatio(internal);
      this.composer.setSize(w, h);
      const ds = new THREE.Vector2(Math.floor(this.composer.renderTarget1.width), Math.floor(this.composer.renderTarget1.height)); // GL truncates fractional sizes
      const up = ds.x < w * out * 0.97;
      this.upscale.enabled = up;
      this.upscale.uniforms.srcSize.value.copy(ds);
      this.finish.uniforms.grain.value = up ? 0 : 0.02; // grain moves to the native-resolution pass
      this.finish.uniforms.resolution.value.copy(ds);
      this.sceneRT.setSize(ds.x, ds.y);
      this.gtao.setSize(ds.x, ds.y);
      this.lodScale = Math.max(1, ds.y / 1080); // LOD switch distances scale with the rendered resolution
      setLodScale(this.lodScale);
    }
    this.csm?.updateFrustums();
  }

  /** Dynamic resolution: keeps the frame rate up by rendering slightly fewer pixels when needed. */
  setDynamicScale(s) {
    s = Math.min(1, Math.max(this.minDyn ?? 0.5, s));
    if (Math.abs(s - this.dynScale) < 0.02) return;
    this.dynScale = s; this.resize();
  }

  /** Apply time-of-day lighting state from the sky. */
  applySky(sky) {
    const ld = sky.lightDir;
    this.csm.lightDirection.copy(ld).negate();
    this.csm.lights.forEach((l) => { l.intensity = sky.lightIntensity; l.color.copy(sky.lightColor); });
    this.renderer.toneMappingExposure = sky.exposure;
    this.scene.environmentIntensity = sky.envIntensity;
    this.scene.fog.color.copy(sky.fogColor);
    this.scene.fog.density = sky.fogDensity;
    atmosphere.sunDir.copy(sky.sunDir);
    atmosphere.sunColor.copy(sky.fogSunColor);
    atmosphere.globals.z = sky.nightFactor;
    this.grade.uniforms.nightTint.value = sky.nightFactor * 0.6;
    this.bloom.strength = 0.2 + sky.nightFactor * 0.18;
  }

  /**
   * Shadow cascade scheduling. The near cascade (around the player) is redrawn every frame; the middle and far
   * cascades take turns (each every 2nd frame), so per frame the city is drawn into 2 shadow maps instead of 3.
   * A skipped cascade keeps its previous map AND its matching shadow matrix, so static shadows stay exactly in
   * place; only distant moving objects lag one frame. Camera jumps or sun changes refresh every cascade at once.
   */
  _scheduleShadows() {
    const L = this.csm.lights; if (L.length < 2) return;
    const f = (this._shadowFrame = (this._shadowFrame || 0) + 1);
    const cam = this.camera.position, ld = this.csm.lightDirection;
    const prevC = this._shCam || (this._shCam = cam.clone()), prevL = this._shLight || (this._shLight = ld.clone());
    const jump = cam.distanceToSquared(prevC) > 12 * 12 || ld.dot(prevL) < 0.99995;
    prevC.copy(cam); prevL.copy(ld);
    L[0].shadow.autoUpdate = true;
    for (let i = 1; i < L.length; i++) {
      const sh = L[i].shadow;
      sh.autoUpdate = false;
      sh.needsUpdate = jump || sh.map === null || (f + i) % 2 === 0;
    }
  }

  render(dt) {
    this.time += dt;
    atmosphere.cameraPos.copy(this.camera.position);
    atmosphere.globals.x = this.time;
    this.finish.uniforms.time.value = this.time;
    this.upscale.uniforms.time.value = this.time;
    this.finish.uniforms.exposure.value = this.renderer.toneMappingExposure;
    this.csm.update();
    this._scheduleShadows();
    this.renderer.info.reset();
    if (this.gtao.enabled) {
      const dt0 = this.sceneRT.depthTexture;
      if (dt0 && this.gtao.depthTexture !== dt0) {
        this.gtao.setGBuffer(dt0); // normals are reconstructed from depth (no extra geometry pass)
        if (!this._gtaoShared) { this._gtaoShared = true; this.gtao.gtaoMaterial.needsUpdate = true; this.gtao.pdMaterial.needsUpdate = true; }
      }
    }
    this.composer.render(dt);
  }
}
