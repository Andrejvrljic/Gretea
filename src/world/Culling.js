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

/**
 * Per-instance culling for large instanced sets (palms, street furniture): one InstancedMesh per part,
 * and each update only the instances near the camera / inside a padded view frustum are packed into
 * the draw range. Gives one draw call per part instead of one per spatial cell, without dropping objects.
 */
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sphere = new THREE.Sphere();
export class CulledInstances {
  /**
   * minDist / maxDist allow detail bands (LOD): the same instances split over several meshes by distance.
   * LOD borders scale with the screen resolution (lodScale), the outermost limit with the view distance (cullScale).
   */
  constructor(meshes, matrices, { minDist = 0, maxDist = 300, lodMax = false, radius = 10, shadowPad = 60, hidden = null } = {}) {
    this.hidden = hidden; // optional Set of instance indices that are not drawn (destroyed objects)
    this.meshes = meshes; this.matrices = matrices; this.maxDist = maxDist; this.minDist = minDist; this.lodMax = lodMax; this.radius = radius; this.shadowPad = shadowPad;
    this.pos = matrices.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
    for (const m of meshes) { m.frustumCulled = false; m.count = 0; }
    this.lastCam = new THREE.Vector3(1e9, 0, 0); this.lastDir = new THREE.Vector3();
    culledSets.push(this);
  }
  update(camera, force = false) {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    if (!force && camera.position.distanceToSquared(this.lastCam) < 4 && dir.dot(this.lastDir) > 0.995) return;
    this.lastCam.copy(camera.position); this.lastDir.copy(dir);
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pm);
    const maxD2 = (this.maxDist * (this.lodMax ? lodScale : cullScale)) ** 2, minD2 = (this.minDist * lodScale) ** 2, near2 = this.shadowPad ** 2;
    let n = 0;
    for (let i = 0; i < this.pos.length; i++) {
      const p = this.pos[i];
      const d2 = p.distanceToSquared(camera.position);
      if (d2 > maxD2 || d2 < minD2) continue;
      if (this.hidden && this.hidden.size && this.hidden.has(i)) continue;
      if (d2 > near2) { _sphere.set(p, this.radius + this.shadowPad * 0.5); if (!_frustum.intersectsSphere(_sphere)) continue; }
      for (const m of this.meshes) m.setMatrixAt(n, this.matrices[i]);
      n++;
    }
    for (const m of this.meshes) {
      m.count = n; m.visible = n > 0; // an empty band costs no draw calls (main + every shadow cascade)
      m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, n * 16); m.instanceMatrix.needsUpdate = true;
    }
  }
  /** Re-pack the instances at the next update (after `hidden` changed). */
  refresh() { this.lastCam.set(1e9, 0, 0); }
}
export const culledSets = [];
let cullScale = 1, lodScale = 1;
/** LOD borders grow with the rendered resolution so simplified levels always stay below one pixel. */
export function setLodScale(k) { if (Math.abs(k - lodScale) > 0.01) { lodScale = k; for (const st of culledSets) st.lastCam.set(1e9, 0, 0); } }
export function updateCulledSets(camera, force = false) { for (const s of culledSets) s.update(camera, force); }
