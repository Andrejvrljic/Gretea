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

  texture(path, { srgb = true, repeat = true, aniso = 16 } = {}) {
    const key = 'tex:' + path + srgb;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = this._track(new Promise((res, rej) => this.tex.load(BASE + path, res, undefined, rej)).then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = Math.min(aniso, this.maxAniso);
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
    const p = this._track(this.gltf.loadAsync(BASE + path), 3);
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
