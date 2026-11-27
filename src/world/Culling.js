import * as THREE from 'three';

/** Distance-based visibility for many static objects (in addition to frustum culling). */
class CullManager {
  constructor() { this.items = []; this.scale = 1; this._i = 0; }
  register(object, maxDist) {
    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    this.items.push({ object, center, radius, maxDist });
  }
  /** Spread the work over frames: checks a slice of items per call. */
  update(camera, budget = 400) {
    const n = this.items.length; if (!n) return;
    const p = camera.position;
    for (let k = 0; k < Math.min(budget, n); k++) {
      const it = this.items[this._i]; this._i = (this._i + 1) % n;
      const d = it.center.distanceTo(p) - it.radius;
      it.object.visible = d < it.maxDist * this.scale;
    }
  }
  forceAll(camera) { this._i = 0; this.update(camera, this.items.length); }
}
export const culling = new CullManager();

export function splitCells(placements, size = 160) {
  const cells = new Map();
  for (const p of placements) {
    const k = Math.floor(p.x / size) + ',' + Math.floor(p.z / size);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(p);
  }
  return [...cells.values()];
}
