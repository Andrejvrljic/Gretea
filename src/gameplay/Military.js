import * as THREE from 'three';
import { BASE, BASE_CENTER, buildMilitaryBase } from '../world/MilitaryBase.js';

const LOAD_DIST = 1500; // the base is built when the player comes this close (streams in during the drive)

/**
 * Fort Solana gameplay: streams the base in, owns its vehicles and soldiers, the restricted zone with its
 * alert levels, and the jobs (shifts, pay, military pass).
 */
export class Military {
  constructor(game) {
    this.game = game; this.base = null; this._loading = null; this.t = 0;
  }

  get ready() { return !!this.base; }

  /** Builds the base (once). Resolves when it is in the scene. */
  ensureBase() {
    if (this.base) return Promise.resolve(this.base);
    if (!this._loading) {
      const g = this.game;
      this._loading = buildMilitaryBase(g.engine, g.physics, g.assets).then(async (b) => {
        try { await g.engine.renderer.compileAsync(b.group, g.engine.camera, g.engine.scene); } catch { /* compiles on first draw */ }
        this.base = b; return b;
      }).catch((e) => { console.error('base', e); this._loading = null; });
    }
    return this._loading;
  }

  /** Called with the player's start position: builds the base right away when starting close to it. */
  async prepareAt(pos) { if (Math.hypot(pos.x - BASE_CENTER.x, pos.z - BASE_CENTER.z) < LOAD_DIST) await this.ensureBase(); }

  update(dt) {
    const g = this.game, p = g.player.position;
    this.t += dt;
    if (!this.base) { if (!this._loading && Math.hypot(p.x - BASE_CENTER.x, p.z - BASE_CENTER.z) < LOAD_DIST) this.ensureBase(); return; }
    this.base.update(dt, this.t, g.sky.nightFactor, g.engine.camera.position);
  }
}
export { BASE };
void THREE;
