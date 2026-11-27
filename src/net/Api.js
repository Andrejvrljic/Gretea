import { uuid } from '../core/utils.js';

const PKEY = 'neoncoast.player.v1';
const SKEY = 'neoncoast.save.v1';

/**
 * Client for the Cloudflare Pages Functions API (D1 database).
 * Falls back to localStorage when the API is unreachable (e.g. local `vite dev`).
 */
export class Api {
  constructor() {
    this.base = (import.meta.env.VITE_API_BASE || '') + '/api';
    this.online = false;
    try { this.identity = JSON.parse(localStorage.getItem(PKEY) || 'null'); } catch { this.identity = null; }
    if (!this.identity) this.identity = { id: uuid(), token: null, name: '' };
  }

  _saveIdentity() { try { localStorage.setItem(PKEY, JSON.stringify(this.identity)); } catch { /* ignore */ } }

  async _req(path, opts = {}) {
    const headers = { 'content-type': 'application/json' };
    if (this.identity.token) headers.authorization = 'Bearer ' + this.identity.token;
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 6000);
    try {
      const res = await fetch(this.base + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, signal: ctl.signal });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw new Error('no api');
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.error || 'HTTP ' + res.status), { status: res.status });
      return data;
    } finally { clearTimeout(to); }
  }

  async connect() {
    try { const h = await this._req('/health'); this.online = !!h.ok; this.dbReady = !!h.db; } catch { this.online = false; }
    return this.online;
  }

  /** Register (or rename) the anonymous player; returns identity. */
  async register(name) {
    this.identity.name = (name || 'Player').slice(0, 24);
    this._saveIdentity();
    if (!this.online) return this.identity;
    try {
      const r = await this._req('/players', { method: 'POST', body: JSON.stringify({ id: this.identity.id, name: this.identity.name, token: this.identity.token }) });
      if (r.token) this.identity.token = r.token;
      if (r.id) this.identity.id = r.id;
      this._saveIdentity();
    } catch (e) { console.warn('register failed', e); }
    return this.identity;
  }

  async loadGame() {
    let local = null; try { local = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch { /* ignore */ }
    if (this.online && this.identity.token) {
      try {
        const r = await this._req('/save/' + this.identity.id);
        if (r.save && (!local || (r.save.savedAt || 0) >= (local.savedAt || 0))) return r.save;
      } catch (e) { console.warn('cloud load failed', e); }
    }
    return local;
  }

  async saveGame(data) {
    data.savedAt = Date.now();
    try { localStorage.setItem(SKEY, JSON.stringify(data)); } catch { /* ignore */ }
    if (this.online && this.identity.token) {
      try { await this._req('/save/' + this.identity.id, { method: 'PUT', body: JSON.stringify(data) }); return 'cloud'; } catch (e) { console.warn('cloud save failed', e); }
    }
    return 'local';
  }

  async submitTime(raceId, timeMs) {
    const key = 'neoncoast.best.' + raceId;
    let best = +localStorage.getItem(key) || Infinity;
    if (timeMs < best) { best = timeMs; try { localStorage.setItem(key, String(timeMs)); } catch { /* ignore */ } }
    if (this.online && this.identity.token) {
      try { return await this._req('/leaderboard', { method: 'POST', body: JSON.stringify({ race: raceId, timeMs: Math.round(timeMs) }) }); } catch (e) { console.warn('submit failed', e); }
    }
    return { rank: null, best };
  }

  async leaderboard(raceId) {
    if (this.online) { try { return (await this._req('/leaderboard?race=' + encodeURIComponent(raceId))).entries; } catch { /* ignore */ } }
    const best = +localStorage.getItem('neoncoast.best.' + raceId);
    return best ? [{ name: this.identity.name || 'Du', timeMs: best, local: true }] : [];
  }

  async stats() { if (!this.online) return null; try { return await this._req('/stats'); } catch { return null; } }

  async event(type, data) { if (!this.online || !this.identity.token) return; try { await this._req('/events', { method: 'POST', body: JSON.stringify({ type, data }) }); } catch { /* ignore */ } }
}
