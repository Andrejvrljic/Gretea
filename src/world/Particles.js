import * as THREE from 'three';
import { makeCanvas, canvasTexture } from '../core/utils.js';

/** Pooled soft smoke particles (tyre smoke, engine smoke, dust). One draw call. */
export class Smoke {
  constructor(scene, max = 700) {
    this.max = max; this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.data = new Float32Array(max * 4); // size, alpha, shade, unused
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.age = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pdata', new THREE.BufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage));
    const c = makeCanvas(64, 64), x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: canvasTexture(c, { srgb: false }) }, light: { value: new THREE.Color(1, 1, 1) }, scale: { value: 600 } },
      vertexShader: /* glsl */`attribute vec4 pdata; varying vec2 vD; uniform float scale;
        void main(){ vD = pdata.yz; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = pdata.x * scale / -mv.z; }`,
      fragmentShader: /* glsl */`uniform sampler2D map; uniform vec3 light; varying vec2 vD;
        void main(){ float a = texture2D(map, gl_PointCoord).a * vD.x; if (a < 0.01) discard; gl_FragColor = vec4(light * vD.y, a); }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 8;
    scene.add(this.points);
    this.cursor = 0;
  }

  emit(x, y, z, vx, vy, vz, life, size, shade = 0.85, grow = 2.2) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max; this.n = Math.min(this.max, this.n + 1);
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = life; this.age[i] = 0; this.data.set([size, 0, shade, grow], i * 4); // w: growth per second (m)
  }

  update(dt, lightColor) {
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { this.data[i * 4 + 1] = 0; continue; }
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      this.vel[i * 3 + 1] += 0.6 * dt; // buoyancy
      for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt; this.vel[i * 3 + k] *= 1 - 1.2 * dt; }
      this.data[i * 4] += dt * this.data[i * 4 + 3]; // grow
      this.data[i * 4 + 1] = Math.sin(Math.min(1, t * 4) * Math.PI / 2) * (1 - t) * 0.55;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.pdata.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.n);
    this.mat.uniforms.light.value.copy(lightColor);
  }
}
