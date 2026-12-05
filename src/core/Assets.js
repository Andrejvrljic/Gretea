import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const BASE = (import.meta.env.BASE_URL || './') + 'assets/';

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
    // phones: every loaded image is scaled down to this size (0 = off). iOS closes a tab that uses too much memory,
    // and 1K textures alone took ~650 MB of video memory; on a phone screen 512 px look the same.
    this.maxTexSize = 0;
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
   * After the first upload the pixels live on the GPU; the CPU copy (decoded image / canvas) is dropped. The
   * average colour is kept for code that only needs that (far-away car models). Should the texture ever be
   * uploaded again it becomes a 1x1 pixel of that colour instead of failing.
   */
  _release(t) {
    if (!this.releaseImages || t.onUpdate) return;
    t.onUpdate = () => {
      const im = t.image; t.onUpdate = null;
      if (!im || !(im.width > 1)) return;
      try {
        const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(im, 0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data;
        t.userData.avg = [d[0], d[1], d[2]];
        if (im.close) im.close(); else if (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement && im.id !== 'game-canvas') im.width = im.height = 1;
        t.source.data = c; // no version bump: nothing is uploaded again
      } catch { /* keep it */ }
    };
  }

  /** Scales a loaded image down to maxTexSize (keeps the aspect ratio; mipmaps are built from the smaller image). */
  _shrink(t) {
    const max = this.maxTexSize, im = t.image;
    if (!max || !im || !(im.width > max || im.height > max)) return;
    const ok = (typeof HTMLImageElement !== 'undefined' && im instanceof HTMLImageElement) || (typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap) || (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement);
    if (!ok) return;
    try {
      const k = max / Math.max(im.width, im.height);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
      if (im.close) im.close(); // ImageBitmap: free the full-size pixels right away
      t.image = c; t.needsUpdate = true;
    } catch { /* keep the original */ }
  }

  texture(path, { srgb = true, repeat = true, aniso = 16 } = {}) {
    const key = 'tex:' + path + srgb;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(new Promise((res, rej) => this.tex.load(BASE + path, res, undefined, rej)).then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(aniso, this.maxAniso);
      this._shrink(t); this._release(t);
      return t;
    }));
    this.cache.set(key, p); return p;
  }

  /** Loads a Poly Haven style PBR set: diff (sRGB), nor (GL), arm (AO/Rough/Metal). */
  async pbr(name, { arm: withArm = true } = {}) {
    const [map, normalMap, arm] = await Promise.all([
      this.texture(`${this.texDir}/${name}_diff.jpg`), this.texture(`${this.texDir}/${name}_nor.jpg`, { srgb: false }),
      withArm ? this.texture(`${this.texDir}/${name}_arm.jpg`, { srgb: false }) : Promise.resolve(null),
    ]);
    return arm ? { map, normalMap, aoMap: arm, roughnessMap: arm, metalnessMap: arm } : { map, normalMap };
  }

  model(path) {
    const key = 'glb:' + path;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(this.gltf.loadAsync(BASE + path).then((gltf) => {
      if (this.maxTexSize || this.releaseImages) {
        const seen = new Set();
        gltf.scene.traverse((o) => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const v of Object.values(m)) if (v && v.isTexture && !seen.has(v)) { seen.add(v); this._shrink(v); this._release(v); } });
      }
      return gltf;
    }), 3);
    this.cache.set(key, p); return p;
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
