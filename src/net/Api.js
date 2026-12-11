const SESSION_KEY = 'neoncoast.session.v2';
const SKEY = 'neoncoast.save.v1';

/**
 * Client for the Cloudflare Pages Functions API (accounts, saves, leaderboard, multiplayer).
 * A player must be logged in to play online; if the server cannot be reached at all (e.g. local
 * `vite dev` without the API) the game can still be played offline with local saves.
 */
export class Api {
  constructor() {
    this.base = (import.meta.env.VITE_API_BASE || '') + '/api';
    this.online = false;
    this.user = null;
    try { this.session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { this.session = null; }
  }

  get token() { return this.session?.token || null; }
  get loggedIn() { return !!this.user; }
  get identity() { return { id: this.user?.id, name: this.user?.username || 'Offline' }; }

  _store() { try { if (this.session) localStorage.setItem(SESSION_KEY, JSON.stringify(this.session)); else localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ } }

  async _req(path, opts = {}) {
    const headers = { 'content-type': 'application/json' };
    if (this.token) headers.authorization = 'Bearer ' + this.token;
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(this.base + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, signal: ctl.signal });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw Object.assign(new Error('Server nicht erreichbar'), { offline: true });
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.error || 'HTTP ' + res.status), { status: res.status });
      return data;
    } catch (e) {
      if (e.name === 'AbortError' || e instanceof TypeError) e.offline = true;
      throw e;
    } finally { clearTimeout(to); }
  }

  async connect() {
    try { const h = await this._req('/health'); this.online = !!h.ok; this.dbReady = !!h.db; } catch { this.online = false; }
    return this.online;
  }

  /** Restores a stored session. Returns the user or null. */
  async resume() {
    if (!this.online || !this.token) return null;
    try { const r = await this._req('/auth/me'); this.user = r.user; return this.user; }
    catch (e) { if (e.status === 401 || e.status === 403) { if (e.status === 403) this.banNotice = e.message; this.session = null; this._store(); } return null; }
  }

  async register(username, password, char) {
    const r = await this._req('/auth/register', { method: 'POST', body: JSON.stringify({ username, password, char }) });
    this.session = { token: r.token }; this.user = r.user; this._store();
    return r.user;
  }

  async login(username, password) {
    const r = await this._req('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    this.session = { token: r.token }; this.user = r.user; this._store();
    return r.user;
  }

  async logout() {
    try { if (this.online && this.token) await this._req('/auth/logout', { method: 'POST', body: '{}' }); } catch { /* ignore */ }
    this.session = null; this.user = null; this._store();
  }

  // admin tools (the server checks the admin right; nobody else gets past it)
  adminBan(target, minutes, reason) { return this._req('/admin/ban', { method: 'POST', body: JSON.stringify({ ...target, minutes, reason }) }); }
  adminUnban(target) { return this._req('/admin/unban', { method: 'POST', body: JSON.stringify(target) }); }
  async adminBans() { return (await this._req('/admin/bans')).bans || []; }
  // owner only (Dinnerboneagg): who is admin, give / take admin rights
  async adminRoles() { return (await this._req('/admin/roles')).admins || []; }
  setAdminRole(target, admin) { return this._req('/admin/roles', { method: 'POST', body: JSON.stringify({ ...target, admin: !!admin }) }); }

  async setCharacter(char) {
    if (!this.loggedIn) return;
    try { await this._req('/auth/character', { method: 'POST', body: JSON.stringify({ char }) }); this.user.charKey = char; } catch { /* ignore */ }
  }

  _localKey(server) { return SKEY + (this.user ? '.' + this.user.id : '') + (server ? '.' + server : ''); }

  /** Loads the save game: per server (Neon 1/2/3) when `server` is given, otherwise the single-player save. */
  async loadGame(server = null) {
    let local = null; try { local = JSON.parse(localStorage.getItem(this._localKey(server)) || 'null'); } catch { /* ignore */ }
    if (this.online && this.loggedIn) {
      try {
        const r = await this._req('/save/' + this.user.id + (server ? '?server=' + server : ''));
        if (r.save && (!local || (r.save.savedAt || 0) >= (local.savedAt || 0))) return r.save;
        if (server) return r.save || local; // the server copy wins unless the local one is newer
      } catch (e) { console.warn('cloud load failed', e); }
    }
    return local;
  }

  /** Houses on a server: [{b, owner, mine}] (gameplay/Houses.js). */
  houses(server) { return this._req('/houses?server=' + encodeURIComponent(server)); }
  /** Buy or sell a house on a server ('buy' | 'sell'); the server decides (one owner, max. 10 per player). */
  houseAction(server, building, action) { return this._req('/houses', { method: 'POST', body: JSON.stringify({ server, building, action }) }); }

  async saveGame(data, server = null) {
    data.savedAt = Date.now();
    try { localStorage.setItem(this._localKey(server), JSON.stringify(data)); } catch { /* ignore */ }
    if (this.online && this.loggedIn) {
      try { await this._req('/save/' + this.user.id + (server ? '?server=' + server : ''), { method: 'PUT', body: JSON.stringify(data) }); return 'cloud'; } catch (e) { console.warn('cloud save failed', e); }
    }
    return 'local';
  }

  /** Last-chance save when the tab is closed (keepalive request survives the page unload). */
  saveOnExit(data, server = null) {
    data.savedAt = Date.now();
    try { localStorage.setItem(this._localKey(server), JSON.stringify(data)); } catch { /* ignore */ }
    if (!this.online || !this.loggedIn) return;
    try {
      fetch(this.base + '/save/' + this.user.id + (server ? '?server=' + server : ''), {
        method: 'PUT', keepalive: true, body: JSON.stringify(data),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + this.token },
      });
    } catch { /* ignore */ }
  }

  /** Money / last played per server for the server list. */
  async serverSaves() {
    if (!this.online || !this.loggedIn) return [];
    try { return (await this._req('/save/' + this.user.id + '?server=all')).saves || []; } catch { return []; }
  }


  async submitTime(raceId, timeMs) {
    const key = 'neoncoast.best.' + raceId;
    let best = +localStorage.getItem(key) || Infinity;
    if (timeMs < best) { best = timeMs; try { localStorage.setItem(key, String(timeMs)); } catch { /* ignore */ } }
    if (this.online && this.loggedIn) {
      try { return await this._req('/leaderboard', { method: 'POST', body: JSON.stringify({ race: raceId, timeMs: Math.round(timeMs) }) }); } catch (e) { console.warn('submit failed', e); }
    }
    return { rank: null, best };
  }

  async leaderboard(raceId) {
    if (this.online) { try { return (await this._req('/leaderboard?race=' + encodeURIComponent(raceId))).entries; } catch { /* ignore */ } }
    const best = +localStorage.getItem('neoncoast.best.' + raceId);
    return best ? [{ name: this.user?.username || 'Du', timeMs: best, local: true }] : [];
  }

  async stats() { if (!this.online) return null; try { return await this._req('/stats'); } catch { return null; } }
  async onlinePlayers() { if (!this.online) return null; try { return await this._req('/online'); } catch { return null; } }

  async event(type, data) { if (!this.online || !this.loggedIn) return; try { await this._req('/events', { method: 'POST', body: JSON.stringify({ type, data }) }); } catch { /* ignore */ } }

  /** WebSocket URL of the multiplayer room. */
  wsUrl(server = 'neon1') {
    const b = this.base.startsWith('http') ? this.base : location.origin + this.base;
    return b.replace(/^http/, 'ws') + '/mp?server=' + encodeURIComponent(server);
  }
}
