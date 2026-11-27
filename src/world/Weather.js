import * as THREE from 'three';

/** GPU rain streaks around the camera (no per-frame CPU work). */
export class Rain {
  constructor(scene, count = 9000) {
    const BOX = 70, H = 36;
    const pos = new Float32Array(count * 2 * 3), seed = new Float32Array(count * 2 * 4);
    for (let i = 0; i < count; i++) {
      const sx = Math.random(), sy = Math.random(), sz = Math.random(), sp = 0.8 + Math.random() * 0.4;
      for (let k = 0; k < 2; k++) { seed.set([sx, sy, sz, sp], (i * 2 + k) * 4); pos.set([0, k === 0 ? 0 : -1, 0], (i * 2 + k) * 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, cam: { value: new THREE.Vector3() }, amount: { value: 0 }, wind: { value: new THREE.Vector2(1.5, 0.6) }, color: { value: new THREE.Color(0.75, 0.8, 0.88) } },
      vertexShader: /* glsl */`
        attribute vec4 seed; uniform float time; uniform vec3 cam; uniform vec2 wind; varying float vA;
        void main() {
          float B = ${BOX.toFixed(1)}, H = ${H.toFixed(1)};
          float fall = 22.0 * seed.w;
          vec3 p;
          p.x = mod(seed.x * B - cam.x + wind.x * time * 0.3, B) + cam.x - B * 0.5;
          p.z = mod(seed.z * B - cam.z + wind.y * time * 0.3, B) + cam.z - B * 0.5;
          p.y = mod(seed.y * H - time * fall - cam.y, H) + cam.y - H * 0.5;
          // streak: second vertex trails along the velocity
          vec3 vel = normalize(vec3(wind.x, -fall, wind.y));
          p -= vel * position.y * -0.55;
          vA = 1.0 - smoothstep(B * 0.25, B * 0.5, length(p.xz - cam.xz));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`uniform float amount; uniform vec3 color; varying float vA; void main(){ gl_FragColor = vec4(color, 0.28 * amount * vA); }`,
      transparent: true, depthWrite: false,
    });
    this.mesh = new THREE.LineSegments(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 10; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  update(dt, camera, amount, light) {
    this.mat.uniforms.time.value += dt;
    this.mat.uniforms.cam.value.copy(camera.position);
    this.mat.uniforms.amount.value = amount;
    this.mat.uniforms.color.value.setRGB(0.6, 0.65, 0.72).multiplyScalar(0.4 + light);
    this.mesh.visible = amount > 0.02;
  }
}
