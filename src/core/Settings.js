// Persistent user settings with graphics presets.
const KEY = 'neoncoast.settings.v1';

export const PRESETS = {
  // energy saver (the default on every device): fewer pixels, no bloom / AO / edge smoothing, one short sharp shadow
  // cascade with cheap filtering, no extra street-light lights, 1K textures, shorter view distance, fewer people and cars
  eco:    { pixelRatio: 0.6,  shadows: 1, shadowRes: 1024, shadowDist: 110, ao: false, bloom: false, aa: false, nativeCanvas: false, msaa: 0, renderScale: 1, viewDistance: 800, pedDensity: 0.35, trafficDensity: 0.35, foliage: 0.4, reflections: false, motionBlur: false },
  low:    { shadowDist: 0, aa: true, nativeCanvas: true, pixelRatio: 0.75, shadows: 1, shadowRes: 1024, ao: false, bloom: true,  msaa: 0, viewDistance: 900,  pedDensity: 0.5, trafficDensity: 0.5, foliage: 0.5, reflections: false, motionBlur: false },
  medium: { shadowDist: 0, aa: true, nativeCanvas: true, pixelRatio: 1.0,  shadows: 2, shadowRes: 2048, ao: false, bloom: true,  msaa: 4, viewDistance: 1400, pedDensity: 0.75, trafficDensity: 0.75, foliage: 0.75, reflections: true, motionBlur: false },
  high:   { shadowDist: 0, aa: true, nativeCanvas: true, pixelRatio: 1.0,  shadows: 3, shadowRes: 2048, ao: true,  bloom: true,  msaa: 4, viewDistance: 2200, pedDensity: 1.0, trafficDensity: 1.0, foliage: 1.0, reflections: true, motionBlur: true },
  ultra:  { shadowDist: 0, aa: true, nativeCanvas: true, pixelRatio: 1.0,  shadows: 3, shadowRes: 4096, ao: true,  bloom: true,  msaa: 4, viewDistance: 3200, pedDensity: 1.3, trafficDensity: 1.25, foliage: 1.0, reflections: true, motionBlur: true },
};

const DEFAULTS = {
  preset: 'eco',
  ...PRESETS.eco,
  ecoDefault1: 1,
  fov: 62,
  renderScale: 1,
  masterVolume: 0.8, musicVolume: 0.55, sfxVolume: 0.9,
  mouseSensitivity: 1.0, invertY: false,
  showFps: false,
  pedVoices: true, // pedestrians read their lines aloud with the system's speech voices (offline)
  fpsCap: 60, // frame limiter: 60 fps is smooth and keeps 120/144 Hz screens from rendering twice the frames (heat, throttling)
  timeScale: 1, // game-minutes per real second multiplier (1 = 1 game hour per 2 real minutes)
  language: 'de',
  playerName: '',
  character: 'man_beard',
};

export class Settings {
  constructor() {
    this.data = { ...DEFAULTS };
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* storage unavailable */ }
    Object.assign(this.data, stored);
    // the energy saver is the default: switch every older save to it once (afterwards the player's own choice stays)
    if (!stored.ecoDefault1) { Object.assign(this.data, PRESETS.eco, { preset: 'eco', ecoDefault1: 1 }); this.save(); }
    this.listeners = new Set();
  }
  get(k) { return this.data[k]; }
  set(k, v) { this.data[k] = v; this.save(); this.listeners.forEach((f) => f(k, v)); }
  applyPreset(name) {
    Object.assign(this.data, PRESETS[name], { preset: name });
    // tablets/phones: never MSAA buffers or 4K shadow maps (memory per tab), whatever preset is picked
    if (this.mobile) { this.data.msaa = 0; this.data.shadowRes = Math.min(this.data.shadowRes, 2048); }
    this.save(); this.listeners.forEach((f) => f('preset', name));
  }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* ignore */ } }
}

/** Pick a sensible default preset for the device on first run. */
export function autoDetectPreset(renderer) {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
  // iPads report themselves as a Mac ("desktop website" user agent) – the touch screen gives them away
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (mobile) return 'low';
  if (/RTX|RX 6|RX 7|RX 9|Apple M[2-9]|Radeon Pro/i.test(name)) return 'ultra';
  if (/Intel|UHD|Iris|Mali|Adreno|SwiftShader|llvmpipe/i.test(name)) return 'medium';
  return 'high';
}
