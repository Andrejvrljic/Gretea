import * as THREE from 'three';
import { GROUP, groups } from '../physics/Physics.js';
import { makeCanvas, canvasTexture } from '../core/utils.js';

/** Normal values of the admin multipliers (money, walking speed, car speed, jump height, gravity, invincible). */
export const NO_BOOST = Object.freeze({ money: 1, speed: 1, car: 1, jump: 1, grav: 1, god: false, ammo: false });
const DOWN = { x: 0, y: -1, z: 0 };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Everything admins can do to the players of a server, on the receiving side: multipliers (server-wide × personal),
 * giant announcements, freezing, and the "admin abuse" events (money rain, meteor shower, fireworks, disco).
 * All effects are cheap: a few DOM layers and small instanced/point meshes that only exist while an event runs.
 */
export class AdminFx {
  constructor(game) {
    this.game = game;
    this.all = null; this.me = null; this.boost = { ...NO_BOOST };
    this.frozen = false; this.safeFall = 0;
    this.rain = null; this.meteors = []; this.bursts = []; this.fwLeft = 0; this.fwT = 0;
    this.el = document.createElement('div'); this.el.id = 'adminfx';
    this.el.innerHTML = '<div class="ann"><small></small><b></b></div>';
    // screen tints (disco, frozen) lie under the HUD, the announcement above it
    this.bg = document.createElement('div'); this.bg.id = 'adminfx-bg';
    this.bg.innerHTML = '<div class="disco"></div><div class="ice"></div>';
    document.getElementById('ui-root').append(this.bg, this.el);
  }

  // ------------------------------------------------------------------ multipliers
  setBoost(scope, b) {
    if (scope === 'all') this.all = b || null; else this.me = b || null;
    const a = this.all || NO_BOOST, m = this.me || NO_BOOST;
    this.boost = {
      money: Math.min(100, a.money * m.money), speed: Math.min(6, a.speed * m.speed), car: Math.min(4, a.car * m.car),
      jump: Math.min(12, a.jump * m.jump), grav: Math.min(a.grav, m.grav), god: !!(a.god || m.god), ammo: !!(a.ammo || m.ammo),
    };
    this.game.hud?.setBoosts?.(this.boost);
    if (this.boost.ammo) this.game.grenades?.prepare?.(); // grenades without having bought any: warm up their shaders
  }
  reset() { this.all = this.me = null; this.setBoost('me', null); this.setFrozen(false); }

  // ------------------------------------------------------------------ announcement
  /** Huge message across the screen of every player, gone after a few seconds. */
  announce(text, by) {
    const a = this.el.querySelector('.ann');
    a.querySelector('small').textContent = 'Admin-Durchsage' + (by ? ' · ' + by : '');
    a.querySelector('b').textContent = text;
    a.classList.remove('show'); void a.offsetWidth; a.classList.add('show');
    this.game.audio?.play('mission');
    clearTimeout(this._annT);
    this._annT = setTimeout(() => a.classList.remove('show'), Math.min(9000, Math.max(4500, 3500 + text.length * 60)));
  }

  // ------------------------------------------------------------------ player actions
  setFrozen(on) {
    this.frozen = on;
    this.bg.querySelector('.ice').classList.toggle('show', on);
    const p = this.game.player;
    if (on && p) { if (p.vehicle) this.game.exitVehicle(true); p.flying = false; p.velocity?.set(0, 0, 0); p.vy = 0; }
  }
  fling() {
    const g = this.game, p = g.player; if (p.dead) return;
    if (p.vehicle) g.exitVehicle(true);
    p.flying = false; p.grounded = false; p.vy = 26;
    const a = Math.random() * 6.28; p.velocity.x += Math.cos(a) * 7; p.velocity.z += Math.sin(a) * 7;
    this.safeFall = 9; // no fall damage from an admin throw
    g.audio?.play('jump');
  }

  // ------------------------------------------------------------------ events
  event(m) {
    const g = this.game;
    switch (m.e) {
      case 'moneyrain': {
        const amount = m.amount | 0;
        if (amount > 0) { g.addMoney(amount, true); g.audio?.play('cash'); }
        this._startRain();
        g.hud?.big('Geldregen!', 'passed', amount ? '+$' + amount.toLocaleString('de-DE') + ' für alle' : '', 3000);
        break;
      }
      case 'meteor': this._startMeteors(m.seed | 0); g.hud?.big('Meteoritenschauer!', 'wasted', 'Such Deckung!', 3000); break;
      case 'fireworks': this.fwLeft = 16; this.fwT = 0; break;
      case 'disco': {
        const d = this.bg.querySelector('.disco'); d.classList.add('show');
        clearTimeout(this._discoT); this._discoT = setTimeout(() => d.classList.remove('show'), 25000);
        g.hud?.big('Disco!', 'passed', '', 2500);
        break;
      }
      default:
    }
    if (m.by) g.hud?.notify('Admin <b>' + esc(m.by) + '</b> hat ein Event gestartet');
  }

  _startRain() {
    if (!this.rain) {
      const c = makeCanvas(128, 64), x = c.getContext('2d');
      x.fillStyle = '#6fbf73'; x.fillRect(0, 0, 128, 64); x.strokeStyle = '#2f6b33'; x.lineWidth = 6; x.strokeRect(3, 3, 122, 58);
      x.fillStyle = '#1f4d22'; x.font = '900 40px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('$', 64, 34);
      const mat = new THREE.MeshBasicMaterial({ map: canvasTexture(c, { mipmaps: false }), side: THREE.DoubleSide, fog: false });
      const N = 140, mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.62, 0.3), mat, N);
      mesh.frustumCulled = false; mesh.renderOrder = 3;
      const parts = [];
      for (let i = 0; i < N; i++) parts.push({ p: new THREE.Vector3(), v: 2 + Math.random() * 2, r: Math.random() * 6.28, w: 1 + Math.random() * 3 });
      this.rain = { mesh, parts, t: 0, dummy: new THREE.Object3D() };
      this.game.engine.scene.add(mesh);
      const cam = this.game.engine.camera.position;
      for (const q of parts) this._respawnBill(q, cam, Math.random() * 30);
    }
    this.rain.t = 0;
  }
  _respawnBill(q, cam, h = 22 + Math.random() * 10) {
    const a = Math.random() * 6.28, d = 1.5 + Math.sqrt(Math.random()) * 18;
    q.p.set(cam.x + Math.cos(a) * d, cam.y + h - 6, cam.z + Math.sin(a) * d);
  }
  _updateRain(dt) {
    const R = this.rain; R.t += dt;
    const cam = this.game.engine.camera.position, dm = R.dummy;
    let alive = 0;
    R.parts.forEach((q, i) => {
      q.p.y -= q.v * dt; q.r += q.w * dt;
      q.p.x += Math.sin(q.r * 0.7) * dt * 0.8;
      if (q.p.y < cam.y - 12) { if (R.t < 9) this._respawnBill(q, cam); else q.p.y = -1e4; }
      if (q.p.y > -1e3) alive++;
      dm.position.copy(q.p); dm.rotation.set(q.r, q.r * 0.6, q.r * 0.3); dm.updateMatrix();
      R.mesh.setMatrixAt(i, dm.matrix);
    });
    R.mesh.instanceMatrix.needsUpdate = true;
    if (!alive) { R.mesh.removeFromParent(); R.mesh.geometry.dispose(); R.mesh.material.map.dispose(); R.mesh.material.dispose(); this.rain = null; }
  }

  _startMeteors(seed) {
    const r = rng(seed || 1), p = this.game.player.position, fwd = new THREE.Vector3();
    this.game.engine.camera.getWorldDirection(fwd); const yaw = Math.atan2(fwd.z, fwd.x);
    for (let i = 0; i < 10; i++) {
      const a = i % 2 ? yaw + (r() - 0.5) * 1.6 : r() * 6.28, d = 16 + r() * 50; // every second one lands in view
      this.meteors.push({ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d, t: -i * 1.1 - 0.5, mesh: null });
    }
  }
  _updateMeteors(dt) {
    const g = this.game, FALL = 1.5;
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i]; m.t += dt;
      if (m.t < 0) continue;
      if (!m.mesh) {
        const hit = g.physics.raycast({ x: m.x, y: 400, z: m.z }, DOWN, 800, groups(0xffff, GROUP.STATIC));
        m.gy = hit ? hit.point.y : 0;
        m.mesh = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb347, fog: false }));
        g.engine.scene.add(m.mesh);
      }
      const k = Math.min(1, m.t / FALL);
      m.mesh.position.set(m.x + (1 - k) * 60, m.gy + 0.6 + (1 - k) * 160, m.z + (1 - k) * 25);
      g.grenades?._emit('fire', m.mesh.position, 0.5, 1.6, 0.4, new THREE.Vector3(0, 2, 0), 0.9);
      if (k >= 1) {
        m.mesh.removeFromParent(); m.mesh.geometry.dispose(); m.mesh.material.dispose();
        g.grenades?.explode(new THREE.Vector3(m.x, m.gy + 0.6, m.z), false, { police: false, r: 1.4 });
        this.meteors.splice(i, 1);
      }
    }
  }

  _burst() {
    const g = this.game, cam = g.engine.camera.position, fwd = new THREE.Vector3();
    g.engine.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const c = cam.clone().addScaledVector(fwd, 45 + Math.random() * 40); c.x += (Math.random() - 0.5) * 60; c.z += (Math.random() - 0.5) * 60;
    c.y = Math.max(cam.y, 0) + 35 + Math.random() * 30;
    const N = 90, pos = new Float32Array(N * 3), vel = [];
    for (let i = 0; i < N; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.28, s = Math.sqrt(1 - u * u), sp = 14 + Math.random() * 6;
      vel.push(new THREE.Vector3(s * Math.cos(a) * sp, u * sp, s * Math.sin(a) * sp));
      pos[i * 3] = c.x; pos[i * 3 + 1] = c.y; pos[i * 3 + 2] = c.z;
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const col = new THREE.Color().setHSL(Math.random(), 1, 0.6);
    if (!this._spark) { // soft round glow for the firework stars
      const sc = makeCanvas(32, 32), x = sc.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 32, 32); this._spark = canvasTexture(sc, { mipmaps: false });
    }
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: this._spark, color: col, size: 2.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    pts.frustumCulled = false; g.engine.scene.add(pts);
    this.bursts.push({ pts, vel, t: 0 });
    g.audio?.play('explosion', { vol: 0.22, far: cam.distanceTo(c) });
  }
  _updateBursts(dt) {
    if (this.fwLeft > 0 && (this.fwT -= dt) <= 0) { this.fwLeft--; this.fwT = 0.35 + Math.random() * 0.6; this._burst(); }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]; b.t += dt;
      const a = b.pts.geometry.attributes.position, arr = a.array, drag = Math.exp(-2.2 * dt);
      for (let j = 0; j < b.vel.length; j++) {
        const v = b.vel[j]; v.multiplyScalar(drag); v.y -= 6 * dt;
        arr[j * 3] += v.x * dt; arr[j * 3 + 1] += v.y * dt; arr[j * 3 + 2] += v.z * dt;
      }
      a.needsUpdate = true;
      b.pts.material.opacity = Math.max(0, 1 - b.t / 2.4);
      if (b.t > 2.4) { b.pts.removeFromParent(); b.pts.geometry.dispose(); b.pts.material.dispose(); this.bursts.splice(i, 1); }
    }
  }

  update(dt) {
    this.safeFall = Math.max(0, this.safeFall - dt);
    if (this.rain) this._updateRain(dt);
    if (this.meteors.length) this._updateMeteors(dt);
    if (this.fwLeft > 0 || this.bursts.length) this._updateBursts(dt);
  }

  // ------------------------------------------------------------------ kicked / banned
  /** Full-screen notice after a kick or ban (the connection is already closed by the server). */
  showRemoved(kind, msg, onOk) {
    const d = document.createElement('div'); d.id = 'removed'; d.className = 'interactive';
    d.innerHTML = `<div><h1>${kind === 'ban' ? 'Gebannt' : 'Gekickt'}</h1><p>${esc(msg || '')}</p><button class="btn">OK</button></div>`;
    document.getElementById('ui-root').appendChild(d);
    d.querySelector('button').addEventListener('click', () => { d.remove(); onOk?.(); });
  }
}
