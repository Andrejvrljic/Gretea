import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const BASE = (import.meta.env.BASE_URL || './') + 'assets/';

// ------------------------------------------------------------------ reversible image release (see Assets._release)
const SRC = new WeakMap();    // Source -> release state
const USERS = new WeakMap();  // Source -> Set of (weak) textures that share it
const TRACKED = new WeakSet();
const STATES = new Set(), RESTORES = { n: 0 }; // for diagnostics (window.__texStats)
if (typeof window !== 'undefined') window.__texStats = () => { let rel = 0, restoring = 0, kept = 0; for (const st of STATES) { if (st.restoring) restoring++; else if (st.isReleased()) rel++; else kept++; } return { sources: STATES.size, released: rel, restoring, kept, restores: RESTORES.n }; };
const weak = (t) => (typeof WeakRef !== 'undefined' ? new WeakRef(t) : { deref: () => t });
function trackTexture(t) {
  if (TRACKED.has(t)) return; TRACKED.add(t);
  let s = USERS.get(t.source); if (!s) USERS.set(t.source, (s = new Set()));
  s.add(weak(t));
}
function liveUsers(src) {
  const out = [], s = USERS.get(src); if (!s) return out;
  for (const r of s) { const t = r.deref(); if (t && t.source === src) out.push(t); else s.delete(r); }
  return out;
}
// clones (texture.clone() for other repeats etc.) share the source: they must be known so that a restore reaches them
const _copy = THREE.Texture.prototype.copy;
THREE.Texture.prototype.copy = function (src) {
  _copy.call(this, src);
  const st = SRC.get(this.source);
  if (st) { trackTexture(src); trackTexture(this); this.onUpdate = st.onUp; }
  return this;
};

function loadImage(url) {
  return new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.decoding = 'async';
    im.onload = () => res(im); im.onerror = () => rej(new Error('image ' + url)); im.src = url;
  });
}

/** Source -> function that decodes the embedded image of a glb texture again (the glb data is still in memory). */
function glbReloads(gltf, url) {
  const map = new Map(), parser = gltf.parser, json = parser?.json;
  if (!json?.textures || !json.images) return map;
  for (const [obj, ref] of parser.associations) {
    if (!obj?.isTexture || ref?.textures === undefined || map.has(obj.source)) continue;
    const td = json.textures[ref.textures]; if (!td) continue;
    const si = td.source ?? td.extensions?.EXT_texture_webp?.source ?? td.extensions?.EXT_texture_avif?.source;
    const img = json.images[si]; if (!img) continue;
    if (img.bufferView !== undefined) {
      map.set(obj.source, () => parser.getDependency('bufferView', img.bufferView).then((buf) => {
        const u = URL.createObjectURL(new Blob([buf], { type: img.mimeType || 'image/png' }));
        return loadImage(u).finally(() => URL.revokeObjectURL(u));
      }));
    } else if (img.uri && !img.uri.startsWith('data:')) {
      const base = url.slice(0, url.lastIndexOf('/') + 1);
      map.set(obj.source, () => loadImage(base + img.uri));
    }
  }
  return map;
}

/**
 * Clear glass without three.js "transmission" (tablets/phones). Transmission draws the whole scene a second time into
 * an extra full-screen target (about 130 MB of video memory at iPad resolution) whenever such glass is on screen
 * (every car window). Here the glass adds its own reflection (sky, sun, fresnel) on top of what is behind it and lets
 * the background through almost unchanged (blend: src + dst * (1 - alpha)) - what clear transmissive glass looks like.
 */
const GLASS = new WeakMap();
function clearGlass(m) {
  if (!(m && m.transmission > 0)) return m;
  if (GLASS.has(m)) return GLASS.get(m);
  const g = m.clone();
  g.userData.baseColor = m.color.toArray(); // far-away car proxies still average the real glass colour
  g.transmission = 0; g.color.multiplyScalar(0); // no diffuse: only the specular reflection is drawn
  g.transparent = true; g.opacity = 0.1; g.depthWrite = false;
  g.blending = THREE.CustomBlending; g.blendSrc = THREE.OneFactor; g.blendDst = THREE.OneMinusSrcAlphaFactor;
  g.blendSrcAlpha = THREE.OneFactor; g.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  GLASS.set(m, g); return g;
}

/**
 * Central asset loader with weighted progress reporting.
 * All assets are CC0 (Poly Haven) or from the three.js / Khronos / Babylon.js sample repositories (see CREDITS.md).
 */
export class Assets {
  constructor(renderer) {
    this.renderer = renderer;
    this.manager = new THREE.LoadingManager();
    this.draco = new DRACOLoader(this.manager).setDecoderPath(BASE + 'draco/');
    this.gltf = new GLTFLoader(this.manager).setDRACOLoader(this.draco);
    this.tex = new THREE.TextureLoader(this.manager);
    this.rgbe = new RGBELoader(this.manager).setDataType(THREE.HalfFloatType);
    this.cache = new Map();
    this.pinned = new Set(); // cache keys a lasting user asked for (never evicted, see _evict)
    // phones: every loaded image is scaled down to this size (0 = off). iOS closes a tab that uses too much memory,
    // and 1K textures alone took ~650 MB of video memory; on a phone screen 512 px look the same.
    this.maxTexSize = 0;
    // tablets: normal + AO/roughness/metal maps of 'lite' PBR sets (the military base) at most this size;
    // the colour map stays full size (the detail maps are hardly visible at half resolution, but take half the memory)
    this.detailMax = 0;
    // phones/tablets: free the CPU copy of every image once it is on the GPU (otherwise each texture is held twice)
    this.releaseImages = false;
    this.total = 0; this.done = 0;
    this.onProgress = null;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    // phones / low preset get 1K surface textures (a quarter of the video memory, no visible difference on small screens)
    this.texDir = 'tex';
  }

  _track(promise, weight = 1) {
    this.total += weight;
    return promise.then((r) => { this.done += weight; this.onProgress?.(this.done / this.total); return r; });
  }

  url(path) { return BASE + path; }

  /**
   * After the first upload the pixels live on the GPU; the CPU copy (decoded image / canvas) is dropped (phones and
   * tablets have little memory per tab). The average colour is kept for code that only needs that (far-away car
   * models). The release is reversible: should three.js ever have to upload the texture again (WebGL context
   * restored, texture disposed, a clone with other sampler settings, ...) the full image is loaded again from its
   * file / the glb and uploaded once more, instead of leaving a flat 1x1 colour (players looked silver, roads black).
   */
  _release(t, reload, max = 0) {
    if (!this.releaseImages) return;
    trackTexture(t);
    let st = SRC.get(t.source);
    if (!st) { st = this._releaseState(t.source, reload); st.max = max; }
    else if (!st.reload && reload) st.reload = reload;
    t.onUpdate = st.onUp;
  }

  _releaseState(src, reload) {
    const st = { src, restoring: false, reload, small: null, avg: null, used: new WeakSet(), pending: null, timer: 0, seen: 0 };
    // onUpdate runs only when three.js really uploaded pixels of this source
    st.onUp = (tex) => {
      st.used.add(tex);
      if (src.data === st.small) { this._restore(src, st); return; } // the 1x1 stand-in went up: load the real image again
      if (st.restoring) return;
      if (st.pending) { st.pending.delete(tex); if (st.pending.size) return; }
      this._drop(src, st);
    };
    // a needsUpdate while released (texture clones do that) must not upload the 1x1 stand-in over the good GPU copy
    Object.defineProperty(src, 'needsUpdate', { configurable: true, set: (v) => { if (v === true && src.data !== st.small) src.version++; } });
    st.isReleased = () => !!st.small && src.data === st.small;
    SRC.set(src, st); STATES.add(st);
    return st;
  }

  /**
   * GPU streaming for tablets/phones: images that were not drawn for `idle` seconds leave the GPU (only those that
   * can be loaded again from their file / glb – see the reversible release). three.js uploads them again as soon as
   * something shows them; far-away city props, pedestrians' clothes etc. then do not take memory while you are at the
   * base, in a house or on the other side of the map. "Drawn" = bound by WebGL (catches every way a texture is used:
   * material maps, shader uniforms, injected shader code).
   */
  gpuTrim(now, scene, idle = 30) {
    const r = this.renderer, gl = r?.getContext?.();
    if (!gl || !this.releaseImages) return 0;
    if (!this._bound) { // record every texture WebGL binds between two trims
      this._bound = new Set();
      const bind = gl.bindTexture.bind(gl), bound = this._bound;
      gl.bindTexture = (t, x) => { if (x) bound.add(x); return bind(t, x); };
      return 0;
    }
    if (gl.isContextLost()) return 0;
    const bound = this._bound;
    // still bound in a texture unit (three.js skips redundant binds): in use as well
    const active = gl.getParameter(gl.ACTIVE_TEXTURE), units = Math.min(32, gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS));
    for (let i = 0; i < units; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      for (const b of [gl.TEXTURE_BINDING_2D, gl.TEXTURE_BINDING_CUBE_MAP, gl.TEXTURE_BINDING_2D_ARRAY, gl.TEXTURE_BINDING_3D]) { const x = gl.getParameter(b); if (x) bound.add(x); }
    }
    gl.activeTexture(active);
    // everything a visible object could show (also behind the camera: turning around must never flash)
    const keep = this._keep || (this._keep = new Set()); keep.clear();
    const addM = (m) => {
      for (const k in m) { const v = m[k]; if (v && v.isTexture) keep.add(v.source); }
      if (m.uniforms) for (const k in m.uniforms) { const v = m.uniforms[k]?.value; if (v && v.isTexture) keep.add(v.source); }
    };
    const walk = (o) => {
      if (!o.visible) return;
      const m = o.material; if (m) { if (Array.isArray(m)) m.forEach(addM); else addM(m); }
      if (o.customDepthMaterial) addM(o.customDepthMaterial);
      for (const c of o.children) walk(c);
    };
    if (scene) { walk(scene); if (scene.environment?.isTexture) keep.add(scene.environment.source); if (scene.background?.isTexture) keep.add(scene.background.source); }
    let freed = 0;
    for (const st of STATES) {
      if (!st.reload || st.restoring || st.pending) continue;
      const users = liveUsers(st.src);
      let onGpu = false, used = false;
      for (const u of users) { const w = r.properties.get(u).__webglTexture; if (w) { onGpu = true; if (bound.has(w)) used = true; } }
      if (!onGpu || used || keep.has(st.src) || !st.seen) { st.seen = now; continue; }
      if (now - st.seen < idle) continue;
      for (const u of users) if (r.properties.get(u).__webglTexture) { u.dispose(); freed++; }
      st.seen = 0;
    }
    bound.clear();
    return freed;
  }

  /** Frees the CPU pixels of a source (they are on the GPU now). */
  _drop(src, st) {
    clearTimeout(st.timer); st.timer = 0; st.pending = null;
    const im = src.data;
    if (!im || im === st.small || !(im.width > 1)) return;
    try {
      if (!st.small) {
        const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(im, 0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data;
        st.small = c; st.avg = [d[0], d[1], d[2]];
      }
      for (const u of liveUsers(src)) u.userData.avg = st.avg;
      if (st.reload) { // only images that can be loaded again are freed
        if (im.close) im.close(); else if (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement && im.id !== 'game-canvas') im.width = im.height = 1;
        src.data = st.small; // no version bump: nothing is uploaded again
      }
    } catch { /* keep it */ }
  }

  /** Loads the full image of a released source again and lets the textures that showed the stand-in upload it. */
  _restore(src, st) {
    if (st.restoring || !st.reload) return;
    st.restoring = true; RESTORES.n++;
    Promise.resolve().then(() => st.reload()).then((im) => {
      st.restoring = false;
      if (src.data !== st.small) return; // replaced meanwhile
      src.data = this._fit(im, st.max);
      // WebGL2 allocates immutable storage of the stand-in's size (1x1): the full image does not fit into it, so the
      // GPU textures of this source are deleted and created anew (all users, or a shared one would survive)
      const users = liveUsers(src);
      st.pending = new Set(users.filter((u) => st.used.has(u)));
      for (const u of users) { u.onUpdate = st.onUp; u.dispose(); }
      // a texture that is not drawn right now uploads when it comes into view (and restores again if needed)
      clearTimeout(st.timer); st.timer = setTimeout(() => this._drop(src, st), 3000);
    }).catch(() => { st.restoring = false; });
  }

  /** Scales an image down to maxTexSize (returns a canvas, or the image itself when it is small enough). */
  _fit(im, cap = 0) {
    const max = cap && this.maxTexSize ? Math.min(cap, this.maxTexSize) : cap || this.maxTexSize;
    if (!max || !im || !(im.width > max || im.height > max)) return im;
    try {
      const k = max / Math.max(im.width, im.height);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
      if (im.close) im.close();
      return c;
    } catch { return im; }
  }

  /** Scales a loaded image down to maxTexSize (keeps the aspect ratio; mipmaps are built from the smaller image). */
  _shrink(t, cap = 0) {
    const max = cap && this.maxTexSize ? Math.min(cap, this.maxTexSize) : cap || this.maxTexSize, im = t.image;
    if (!max || !im || !(im.width > max || im.height > max)) return;
    const ok = (typeof HTMLImageElement !== 'undefined' && im instanceof HTMLImageElement) || (typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap) || (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement);
    if (!ok) return;
    const c = this._fit(im, cap);
    if (c !== im) { t.image = c; t.needsUpdate = true; }
  }

  texture(path, { srgb = true, repeat = true, aniso = 16, transient = false, max = 0 } = {}) {
    const key = 'tex:' + path + srgb + (max ? '@' + max : '');
    if (!transient) this.pinned.add(key);
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(new Promise((res, rej) => this.tex.load(BASE + path, res, undefined, rej)).then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(aniso, this.maxAniso);
      this._shrink(t, max); this._release(t, () => loadImage(BASE + path), max);
      return t;
    }));
    this.cache.set(key, p); return p;
  }

  /** Loads a Poly Haven style PBR set: diff (sRGB), nor (GL), arm (AO/Rough/Metal). */
  async pbr(name, { arm: withArm = true, dir = this.texDir, transient = false, lite = false } = {}) {
    const max = lite ? this.detailMax : 0;
    const [map, normalMap, arm] = await Promise.all([
      this.texture(`${dir}/${name}_diff.jpg`, { transient }), this.texture(`${dir}/${name}_nor.jpg`, { srgb: false, transient, max }),
      withArm ? this.texture(`${dir}/${name}_arm.jpg`, { srgb: false, transient, max }) : Promise.resolve(null),
    ]);
    return arm ? { map, normalMap, aoMap: arm, roughnessMap: arm, metalnessMap: arm } : { map, normalMap };
  }

  model(path, { transient = false } = {}) {
    const key = 'glb:' + path;
    if (!transient) this.pinned.add(key);
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(this.gltf.loadAsync(BASE + path).then((gltf) => {
      if (this.noTransmission) gltf.scene.traverse((o) => { if (o.material) o.material = Array.isArray(o.material) ? o.material.map(clearGlass) : clearGlass(o.material); });
      if (this.maxTexSize || this.releaseImages) {
        const seen = new Set(), reloads = this.releaseImages ? glbReloads(gltf, BASE + path) : null;
        gltf.scene.traverse((o) => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const v of Object.values(m)) if (v && v.isTexture && !seen.has(v)) { seen.add(v); this._shrink(v); this._release(v, reloads?.get(v.source)); } });
      }
      return gltf;
    }), 3);
    this.cache.set(key, p); return p;
  }

  /**
   * Frees what only a short-lived user (a house interior) loaded: the GPU copies of the textures, models' geometry,
   * materials and textures, and the cache entry (a later request loads it again, from the browser cache).
   * Anything that was also requested by a lasting user (city, weapons, ...) is pinned and stays.
   */
  evictPbr(name, dir = this.texDir) {
    for (const [f, srgb] of [['diff', true], ['nor', false], ['arm', false]]) this._evict('tex:' + `${dir}/${name}_${f}.jpg` + srgb);
  }
  evictModel(path) { this._evict('glb:' + path); }
  _evict(key) {
    if (this.pinned.has(key)) return;
    const p = this.cache.get(key); if (!p) return;
    this.cache.delete(key);
    p.then((r) => {
      if (r?.isTexture) { r.dispose(); return; }
      const seen = new Set();
      r?.scene?.traverse((o) => {
        o.geometry?.dispose();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
          if (seen.has(m)) continue; seen.add(m);
          for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
          m.dispose();
        }
      });
    }).catch(() => { /* never loaded */ });
  }

  hdr(path) {
    const key = 'hdr:' + path;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(this.rgbe.loadAsync(BASE + path).then((t) => { t.mapping = THREE.EquirectangularReflectionMapping; return t; }), 2);
    this.cache.set(key, p); return p;
  }

  json(path) {
    const key = 'json:' + path;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(fetch(BASE + path).then((r) => r.json()), 0.2);
    this.cache.set(key, p); return p;
  }
}
