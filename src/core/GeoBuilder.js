import * as THREE from 'three';

/**
 * Fast accumulator for large static meshes (one draw call per material).
 * Supports position/normal/uv, optional vertex colour and one optional custom vec4 attribute.
 */
export class GeoBuilder {
  constructor({ color = false, extra = null } = {}) {
    this.pos = []; this.nor = []; this.uv = []; this.idx = [];
    this.col = color ? [] : null;
    this.extraName = extra; this.ext = extra ? [] : null;
    this.vcount = 0;
  }

  /** Quad p0..p3 counter-clockwise when looking at its front. uvs: [[u,v] x4]. */
  quad(p0, p1, p2, p3, n, uvs, color, extra) {
    const b = this.vcount;
    for (let i = 0; i < 4; i++) {
      const p = [p0, p1, p2, p3][i];
      this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]);
      this.uv.push(uvs[i][0], uvs[i][1]);
      if (this.col) this.col.push(color[0], color[1], color[2]);
      if (this.ext) this.ext.push(extra[0], extra[1], extra[2], extra[3]);
    }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.vcount += 4;
  }

  /** Axis aligned horizontal rectangle at height y facing up; uv = world xz / tile. */
  rectUp(x0, z0, x1, z1, y, tile = 1, color, extra) {
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0],
      [[x0 / tile, -z1 / tile], [x1 / tile, -z1 / tile], [x1 / tile, -z0 / tile], [x0 / tile, -z0 / tile]], color, extra);
  }

  /**
   * Axis aligned box. uv on walls = (horizontal metres, vertical metres) / tile so facades tile in metres.
   * faces: which faces to emit {top,bottom,sides}. uvOffset lets adjacent stacked boxes keep continuity.
   */
  box(x0, y0, z0, x1, y1, z1, { tile = 1, top = true, bottom = false, sides = true, color, extra, topExtra, vOffset = 0 } = {}) {
    const w = x1 - x0, d = z1 - z0;
    const v0 = (vOffset) / tile, v1 = (vOffset + y1 - y0) / tile;
    if (sides) {
      // +Z face (south)
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [[0, v0], [w / tile, v0], [w / tile, v1], [0, v1]], color, extra);
      // -Z face (north)
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [[0, v0], [w / tile, v0], [w / tile, v1], [0, v1]], color, extra);
      // +X face (east)
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [[0, v0], [d / tile, v0], [d / tile, v1], [0, v1]], color, extra);
      // -X face (west)
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [[0, v0], [d / tile, v0], [d / tile, v1], [0, v1]], color, extra);
    }
    if (top) this.rectUp(x0, z0, x1, z1, y1, tile, color, topExtra || extra);
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [[0, 0], [w / tile, 0], [w / tile, d / tile], [0, d / tile]], color, extra);
  }

  /** Generic triangle (for slopes etc). */
  tri(p0, p1, p2, n, uvs, color, extra) {
    const b = this.vcount;
    [p0, p1, p2].forEach((p, i) => {
      this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uv.push(uvs[i][0], uvs[i][1]);
      if (this.col) this.col.push(color[0], color[1], color[2]);
      if (this.ext) this.ext.push(extra[0], extra[1], extra[2], extra[3]);
    });
    this.idx.push(b, b + 1, b + 2); this.vcount += 3;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.ext) g.setAttribute(this.extraName, new THREE.Float32BufferAttribute(this.ext, 4));
    g.setIndex(this.vcount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
  get empty() { return this.vcount === 0; }
}
