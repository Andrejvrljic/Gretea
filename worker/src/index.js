import { DurableObject } from 'cloudflare:workers';

/**
 * NEON COAST multiplayer room (Cloudflare Durable Object, WebSocket Hibernation API).
 * The Pages Function /api/mp authenticates the player and forwards the WebSocket here with
 * X-Player-Id / X-Player-Name / X-Player-Char headers. The room relays compact state snapshots
 * (~10 Hz per player), join/leave events and chat messages to everybody else in the room.
 * One room exists per server (Neon 1 / Neon 2 / Neon 3). Combat: shot/punch effects are relayed to everyone,
 * hits on other players are validated (weapon range, rate, nobody in a car) and the damage is set by the room.
 */
const MAX_PLAYERS = 64;
const MAX_MSG = 1024;           // bytes
const MAX_RATE = 60;            // messages per second per player (a minigun fires 20 rounds a second)
const CHARS = /^[a-z_]{3,24}$/;
// combat: damage is decided here (not by the client), hits are checked against the last known positions
// damage per hit, max. range and max. hits per second (per attacker and weapon); cannon: Fort Solana vehicles
const WEAPONS = {
  fist: { dmg: 8, range: 3.5, rate: 6 }, pistol: { dmg: 20, range: 150, rate: 6 },
  rifle: { dmg: 14, range: 220, rate: 11 }, sniper: { dmg: 90, range: 650, rate: 2 }, minigun: { dmg: 8, range: 200, rate: 21 },
  shotgun: { dmg: 8, range: 48, rate: 3, pellets: 8 }, // dmg per pellet; one message per blast carries the pellet count n
  cannon: { dmg: 34, range: 600, rate: 6, from: ['heli', 'jet', 'tank'] },
};
// admin tools (only accounts the Pages API marked as admin): player actions, multipliers, announcements, server events
const ADMIN_CMDS = new Set(['tp', 'money', 'act', 'kick', 'boost', 'announce', 'event', 'weapon']);
/** Weapon ids an admin may hand out (1 pistol, 2 grenades, 3 rifle, 4 sniper, 5 rocket launcher, 6 minigun, 7 shotgun). */
const GIVE_WEAPONS = new Set([1, 2, 3, 4, 5, 6, 7]);
const ACTS = new Set(['heal', 'kill', 'freeze', 'unfreeze', 'fling', 'clearwanted']);
const EVENTS = new Set(['moneyrain', 'disco', 'meteor', 'fireworks']);
// multipliers: [min, max] (1 = normal); grav < 1 = moon gravity
const BOOST = { money: [1, 10], speed: [1, 5], car: [1, 3], jump: [1, 6], grav: [0.15, 1] };
function cleanBoost(b) {
  const o = {};
  for (const [k, [lo, hi]] of Object.entries(BOOST)) { const v = Number(b?.[k]); o[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 1; }
  o.god = !!b?.god; o.ammo = !!b?.ammo; // invincible, unlimited ammo
  return o;
}
const isNormal = (b) => Object.keys(BOOST).every((k) => b[k] === 1) && !b.god && !b.ammo;

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // keep-alive pings are answered by the runtime without waking the object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/count')) {
      const players = this.ctx.getWebSockets().map((w) => w.deserializeAttachment()?.name).filter(Boolean);
      return Response.json({ online: players.length, players });
    }
    if (url.pathname.endsWith('/kick') && request.method === 'POST') {
      // from the Pages API (admin ban): message on the screen, then the connection is closed
      const b = await request.json().catch(() => ({}));
      for (const w of this.ctx.getWebSockets(String(b.id || ''))) {
        this.remove(w, b.kind === 'ban' ? 'ban' : 'kick', String(b.msg || '').slice(0, 300));
      }
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith('/role') && request.method === 'POST') {
      // from the Pages API (owner gave or took admin rights): update the connection, tell the player's game
      const b = await request.json().catch(() => ({}));
      for (const w of this.ctx.getWebSockets(String(b.id || ''))) {
        const a = w.deserializeAttachment(); if (!a || a.gone) continue;
        a.admin = b.admin === true; w.serializeAttachment(a);
        try { w.send(JSON.stringify({ t: 'role', admin: a.admin, by: String(b.by || '').slice(0, 24) })); } catch { /* closing */ }
      }
      return Response.json({ ok: true });
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const id = request.headers.get('X-Player-Id');
    const name = (request.headers.get('X-Player-Name') || 'Player').slice(0, 24);
    const charKey = CHARS.test(request.headers.get('X-Player-Char') || '') ? request.headers.get('X-Player-Char') : 'man_beard';
    if (!id) return new Response('missing player', { status: 400 });
    // one connection per account: a new login replaces the old one
    for (const old of this.ctx.getWebSockets(id)) { try { old.close(4000, 'replaced'); } catch { /* ignore */ } }
    if (this.ctx.getWebSockets().length >= MAX_PLAYERS) return new Response('room full', { status: 503 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [id]);
    const admin = request.headers.get('X-Player-Admin') === '1';
    server.serializeAttachment({ id, name, char: charKey, s: null, win: 0, n: 0, admin });
    const police = (await this.ctx.storage.get('police')) ?? true;
    const world = await this.world();
    const others = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === server) continue;
      const a = ws.deserializeAttachment(); if (a) others.push({ id: a.id, name: a.name, char: a.char, s: a.s });
    }
    const pboost = (await this.ctx.storage.get('pboost')) || {};
    server.send(JSON.stringify({ t: 'welcome', you: id, players: others, world: { police, ...world, now: Date.now() }, boost: pboost[id] || null }));
    this.broadcast({ t: 'join', id, name, char: charKey }, server);
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'nc' } });
  }

  broadcast(msg, except) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch { /* socket closing */ }
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG) return;
    const a = ws.deserializeAttachment(); if (!a || a.gone) return; // kicked/banned sockets are ignored until they close
    // simple rate limit (per second window)
    const sec = Math.floor(Date.now() / 1000);
    if (a.win !== sec) { a.win = sec; a.n = 0; }
    if (++a.n > MAX_RATE) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 's') {
      // state snapshot: only whitelisted numeric fields are relayed
      const num = (v, lim = 1e5) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim ? Math.round(v * 100) / 100 : 0);
      const s = { x: num(m.x), y: num(m.y), z: num(m.z), h: num(m.h, 10), sp: num(m.sp, 200), f: num(m.f, 1024) | 0 };
      if (Array.isArray(m.q) && m.q.length === 4) s.q = m.q.map((v) => num(v, 2));
      if (typeof m.v === 'string' && /^[a-z]{3,10}$/.test(m.v)) { s.v = m.v; s.c = num(m.c, 0x1000000) | 0; }
      if (typeof m.ts === 'number') s.ts = num(m.ts); // sender clock (s, modulo 10000): receivers play the snapshots back evenly
      s.w = num(m.w, 16) | 0; // weapon in hand (0 fist, 1 pistol, 2 grenade, 3 rifle, 4 sniper, 5 rocket launcher, 6 minigun)
      a.s = s; ws.serializeAttachment(a);
      this.broadcast(JSON.stringify({ t: 's', id: a.id, ...s }), ws);
    } else if (m.t === 'pol' && Array.isArray(m.c) && m.c.length <= 8) {
      // the police cars chasing this player (simulated on their device): relayed so everybody sees the same pursuit.
      // Only plain numbers, and only cars near the sender's own position.
      const num = (v, lim = 1e5, k = 100) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim ? Math.round(v * k) / k : 0);
      const cars = [];
      for (const c of m.c) {
        if (!Array.isArray(c) || c.length !== 10) continue;
        const car = [num(c[0], 1000, 1), num(c[1]), num(c[2]), num(c[3]), num(c[4], 1.01, 1000), num(c[5], 1.01, 1000), num(c[6], 1.01, 1000), num(c[7], 1.01, 1000), num(c[8], 200), num(c[9], 1024, 1)];
        if (a.s && Math.hypot(car[1] - a.s.x, car[3] - a.s.z) > 700) continue;
        cars.push(car);
      }
      // officers on foot: [id, x, y, z, heading, state 0-4, armed 0/1]
      const cops = [];
      if (Array.isArray(m.o)) for (const o of m.o.slice(0, 8)) {
        if (!Array.isArray(o) || o.length !== 7) continue;
        const cop = [num(o[0], 1000, 1), num(o[1]), num(o[2]), num(o[3]), num(o[4], 10), num(o[5], 5, 1), o[6] ? 1 : 0];
        if (a.s && Math.hypot(cop[1] - a.s.x, cop[3] - a.s.z) > 700) continue;
        cops.push(cop);
      }
      this.broadcast(JSON.stringify({ t: 'pol', id: a.id, ts: num(m.ts), c: cars, ...(cops.length ? { o: cops } : {}) }), ws);
    } else if (m.t === 'chat' && typeof m.m === 'string') {
      const text = m.m.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 140);
      if (text) this.broadcast({ t: 'chat', id: a.id, name: a.name, m: text, at: Date.now() }); // incl. sender (echo)
    } else if (m.t === 'char' && CHARS.test(m.char || '')) {
      a.char = m.char; ws.serializeAttachment(a);
      this.broadcast({ t: 'join', id: a.id, name: a.name, char: a.char }, ws);
    } else if (m.t === 'emote' && typeof m.e === 'string' && /^[a-z]{2,12}$/.test(m.e)) {
      this.broadcast({ t: 'emote', id: a.id, e: m.e }, ws);
    } else if (m.t === 'fx' && (m.k === 'shot' || m.k === 'punch' || m.k === 'rl')) {
      // visual/audio effect of an attack (tracer end point for shots, flight target of a rocket)
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5 ? Math.round(v * 100) / 100 : 0);
      const fx = { t: 'fx', id: a.id, k: m.k };
      if (m.k !== 'punch') { fx.x = num(m.x); fx.y = num(m.y); fx.z = num(m.z); fx.w = num(m.w) | 0; }
      this.broadcast(fx, ws);
    } else if (m.t === 'fx' && m.k === 'nade') {
      this.grenade(ws, a, m);
    } else if (m.t === 'fx' && m.k === 'rocket') {
      this.grenade(ws, a, m, { k: 'rocket', range: 480, gap: 650 });
    } else if (m.t === 'hit' && typeof m.id === 'string' && WEAPONS[m.k]) {
      this.hit(ws, a, m);
    } else if (m.t === 'admin' && a.admin && (m.cmd === 'time' || m.cmd === 'weather')) {
      // admin: time of day / weather for the whole server
      const w = await this.world();
      if (m.cmd === 'time' && typeof m.hour === 'number' && m.hour >= 0 && m.hour < 24) { w.hour = m.hour; w.t0 = Date.now(); }
      if (m.cmd === 'weather') w.rain = !!m.on;
      await this.ctx.storage.put('world', w);
      this.broadcast({ t: 'world', ...w, now: Date.now(), by: a.name });
    } else if (m.t === 'admin' && a.admin && typeof m.cmd === 'string' && ADMIN_CMDS.has(m.cmd)) {
      await this.admin(ws, a, m);
    } else if (m.t === 'admin' && a.admin && m.cmd === 'police') {
      // admin: police on/off for the whole server (stored, survives restarts)
      const on = !!m.on;
      await this.ctx.storage.put('police', on);
      this.broadcast({ t: 'world', police: on, by: a.name });
    } else if (m.t === 'died') {
      // kill feed: the victim reports its death (optionally caused by another player)
      let killer = null;
      if (typeof m.by === 'string') for (const w of this.ctx.getWebSockets(m.by)) killer = w.deserializeAttachment()?.name || null;
      this.broadcast({ t: 'kill', victim: a.name, killer });
    }
  }

  /** Kick/ban: message for the player's screen, the others see them leave, the socket is closed and ignored. */
  remove(w, kind, msg) {
    const at = w.deserializeAttachment();
    try { w.send(JSON.stringify({ t: 'kicked', kind, msg })); } catch { /* closing */ }
    if (at) { at.gone = true; at.s = null; w.serializeAttachment(at); this.broadcast({ t: 'leave', id: at.id }, w); }
    try { w.close(kind === 'ban' ? 4003 : 4001, kind === 'ban' ? 'banned' : 'kicked'); } catch { /* closing */ }
  }

  /** Sockets an admin command is aimed at: one player id, or '*' = everybody (optionally without the admin). */
  targets(id, self, withSelf = false) {
    if (id === '*') return this.ctx.getWebSockets().filter((w) => withSelf || w !== self);
    return typeof id === 'string' && id ? this.ctx.getWebSockets(id) : [];
  }

  async admin(ws, a, m) {
    const send = (w, o) => { try { w.send(JSON.stringify(o)); } catch { /* closing */ } };
    const by = a.name;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5 ? v : null);
    switch (m.cmd) {
      case 'tp': {
        // move player `id` (or everybody else: '*') to the admin ('me', or the position sent with it) or to another player
        let dest = m.to === 'me' || !m.to ? (num(m.x) !== null ? { x: m.x, y: num(m.y) ?? 1, z: num(m.z) ?? 0 } : a.s) : null;
        if (!dest) for (const w of this.ctx.getWebSockets(String(m.to))) dest = w.deserializeAttachment()?.s;
        if (!dest) return;
        let i = 0;
        for (const w of this.targets(m.id, ws)) {
          if (w.deserializeAttachment()?.id === m.to) continue;
          const ang = i++ * 2.4, r = 2.5 + Math.floor(i / 6) * 1.5; // a ring around the destination, nobody lands inside another
          send(w, { t: 'tp', x: dest.x + Math.cos(ang) * r, y: dest.y + 0.3, z: dest.z + Math.sin(ang) * r, by });
        }
        return;
      }
      case 'money': {
        if (!Number.isFinite(m.amount)) return;
        const amount = Math.max(-1e7, Math.min(1e7, Math.round(m.amount)));
        if (amount) for (const w of this.targets(m.id, ws, true)) send(w, { t: 'money', amount, by });
        return;
      }
      case 'weapon': {
        const list = [...new Set((Array.isArray(m.w) ? m.w : [m.w]).filter((w) => GIVE_WEAPONS.has(w)))];
        if (list.length) for (const w of this.targets(m.id, ws, true)) send(w, { t: 'gun', w: list, by });
        return;
      }
      case 'act':
        if (ACTS.has(m.a)) for (const w of this.targets(m.id, ws, m.a === 'heal' || m.a === 'clearwanted')) send(w, { t: 'adm', a: m.a, by });
        return;
      case 'kick':
        for (const w of this.targets(m.id, ws)) {
          if (w.deserializeAttachment()?.admin) continue;
          this.remove(w, 'kick', `Du wurdest von Admin ${by} vom Server geworfen.`);
        }
        return;
      case 'boost': {
        if (m.id === '*') {
          const w = await this.world();
          w.boost = cleanBoost(m.reset ? null : { ...(w.boost || {}), ...(m.b || {}) });
          if (isNormal(w.boost)) delete w.boost;
          await this.ctx.storage.put('world', w);
          this.broadcast({ t: 'boost', scope: 'all', b: w.boost || null, by });
        } else if (typeof m.id === 'string') {
          const all = (await this.ctx.storage.get('pboost')) || {};
          const b = cleanBoost(m.reset ? null : { ...(all[m.id] || {}), ...(m.b || {}) });
          if (isNormal(b)) delete all[m.id]; else all[m.id] = b;
          await this.ctx.storage.put('pboost', all);
          for (const w of this.ctx.getWebSockets(m.id)) send(w, { t: 'boost', scope: 'me', b: all[m.id] || null, by });
          send(ws, { t: 'boosted', id: m.id, b: all[m.id] || null });
        }
        return;
      }
      case 'announce': {
        const text = String(m.m || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120);
        if (text) this.broadcast({ t: 'announce', m: text, by });
        return;
      }
      case 'event': {
        if (!EVENTS.has(m.e)) return;
        const amount = Math.max(0, Math.min(1e6, Math.round(Number(m.amount) || 0)));
        this.broadcast({ t: 'event', e: m.e, amount, by, seed: Math.floor(Math.random() * 1e9) });
        return;
      }
      default:
    }
  }

  /** Shared clock (hour at t0, advancing 1 game hour per 2 real minutes) and weather of this server. */
  async world() {
    let w = await this.ctx.storage.get('world');
    if (!w) { w = { hour: 9.5, t0: Date.now(), rain: false }; await this.ctx.storage.put('world', w); }
    return w;
  }

  /**
   * Hand grenade of player `a` exploded at (x, y, z): every other client shows the blast + destruction, the room
   * applies the area damage to players on foot (falloff over 9 m). Max. one per second, only near the thrower.
   */
  grenade(ws, a, m, { k = 'nade', range = 60, gap = 900 } = {}) {
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5 ? Math.round(v * 100) / 100 : null);
    const x = num(m.x), y = num(m.y), z = num(m.z);
    if (x === null || y === null || z === null || !a.s || (a.s.v && !(k === 'rocket' && a.s.v === 'sub'))) return; // on foot (torpedoes: from the submarine)
    const now = Date.now(), key = k + 'T';
    if (a[key] && now - a[key] < gap) return;
    // grenade: thrown range + rolling + own movement during the fuse; rocket: flight range of the launcher
    if (Math.hypot(a.s.x - x, a.s.z - z) > range) return;
    a[key] = now; ws.serializeAttachment(a);
    this.broadcast({ t: 'fx', id: a.id, k, x, y, z }, ws);
    for (const target of this.ctx.getWebSockets()) {
      if (target === ws) continue;                         // the thrower damages itself locally
      const b = target.deserializeAttachment();
      if (!b || !b.s || b.s.v) continue;                   // cars shield their passengers
      const d = Math.hypot(b.s.x - x, b.s.y + 1 - y, b.s.z - z);
      if (d >= 9) continue;
      const dmg = Math.round(110 * Math.pow(1 - d / 9, 1.3));
      if (dmg < 1) continue;
      try { target.send(JSON.stringify({ t: 'hurt', from: a.id, name: a.name, k: k === 'nade' ? 'grenade' : k, d: dmg, x, z })); } catch { /* closing */ }
    }
  }

  /** A player hit another player: validate and forward the damage to the victim. */
  hit(ws, a, m) {
    const sec = Math.floor(Date.now() / 1000), weapon = WEAPONS[m.k];
    if (a.hwin !== sec) { a.hwin = sec; a.hn = {}; }
    if (typeof a.hn !== 'object' || !a.hn) a.hn = {};
    a.hn[m.k] = (a.hn[m.k] || 0) + 1;
    ws.serializeAttachment(a);
    if (a.hn[m.k] > weapon.rate) return;
    if (m.id === a.id || !a.s || (a.s.v && !weapon.from?.includes(a.s.v))) return; // no self hits, no hits from inside a car (armed vehicles excepted)
    for (const target of this.ctx.getWebSockets(m.id)) {
      const b = target.deserializeAttachment();
      if (!b || !b.s || b.s.v) continue;                   // victims inside cars are protected by the car
      const d = Math.hypot(a.s.x - b.s.x, a.s.y - b.s.y, a.s.z - b.s.z);
      if (d > weapon.range) continue;
      const n = weapon.pellets ? Math.max(1, Math.min(weapon.pellets, Math.floor(+m.n) || 1)) : 1;
      const dmg = weapon.pellets ? Math.round(weapon.dmg * n * (d > 15 ? Math.max(0.35, 1 - (d - 15) / 50) : 1)) : weapon.dmg; // shot loses power with distance
      try { target.send(JSON.stringify({ t: 'hurt', from: a.id, name: a.name, k: m.k, d: dmg, x: a.s.x, z: a.s.z })); } catch { /* closing */ }
    }
  }

  async webSocketClose(ws, code) {
    const a = ws.deserializeAttachment();
    if (a && !a.gone) this.broadcast({ t: 'leave', id: a.id }, ws);
    try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* already closed */ }
  }

  async webSocketError(ws) {
    const a = ws.deserializeAttachment();
    if (a) this.broadcast({ t: 'leave', id: a.id }, ws);
  }
}

/** The Worker itself only hosts the Durable Object; all public traffic goes through the Pages site. */
export default {
  async fetch() { return new Response('NEON COAST multiplayer – use the game site', { status: 404 }); },
};
