// Shared helpers for the Pages Functions API.
export const RACES = { 'ocean-sprint': 25000, 'downtown-loop': 25000, 'palms-circuit': 25000 }; // id -> minimum plausible time (ms)

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}
export const error = (msg, status = 400) => json({ error: msg }, status);

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomToken() {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export function cleanName(name) {
  const n = String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);
  return n || 'Player';
}

export const SESSION_DAYS = 30;
export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

/** Bearer token from the Authorization header (or a WebSocket sub-protocol "nc, <token>"). */
export function bearer(request) {
  const h = request.headers.get('authorization') || '';
  let m = h.match(/^Bearer ([0-9a-f]{64})$/i);
  if (m) return m[1];
  const proto = request.headers.get('sec-websocket-protocol') || '';
  m = proto.match(/(?:^|,\s*)([0-9a-f]{64})(?:\s*,|$)/i);
  return m ? m[1] : null;
}

/** Resolve the logged-in player from the session token (or null). */
/** Admin accounts (by user name, case-insensitive). No passwords here: the account itself holds the password. */
export const ADMINS = ['dinnerboneagg', '3fach3'];
/**
 * Admins bound to the FIRST account that ever carried the name: the first time the name is seen, that account's id is
 * pinned in admin_pins (INSERT OR IGNORE – later accounts with the same name never become admin, even if the first
 * one is gone).
 */
export const FIRST_ACCOUNT_ADMINS = ['entity_2806', 'boo'];
/** The owner: always admin, and the only one who may give or take admin rights (admin panel -> admin_roles). */
export const OWNER = 'dinnerboneagg';
export const isOwner = (p) => String(p?.username || '').toLowerCase() === OWNER;

/** Is this player (row with id + username) an admin? Decided here on the server only. */
export async function isAdmin(env, p) {
  const u = String(p?.username || '').toLowerCase();
  if (!u) return false;
  if (u === OWNER) return true;
  // rights given or taken by the owner win over the built-in lists
  if (env?.DB && p.id) {
    try {
      const r = await env.DB.prepare('SELECT active FROM admin_roles WHERE player_id = ?').bind(p.id).first();
      if (r) return r.active === 1;
    } catch { /* table not there yet */ }
  }
  if (ADMINS.includes(u)) return true;
  if (!FIRST_ACCOUNT_ADMINS.includes(u) || !env?.DB || !p.id) return false;
  try {
    await env.DB.prepare(`INSERT OR IGNORE INTO admin_pins (username, player_id, created_at)
      SELECT ?, id, ? FROM players WHERE username = ? COLLATE NOCASE ORDER BY created_at, rowid LIMIT 1`).bind(u, Date.now(), u).run();
    const pin = await env.DB.prepare('SELECT player_id FROM admin_pins WHERE username = ?').bind(u).first();
    return pin?.player_id === p.id;
  } catch { return false; }
}

/** Permanent bans are stored as this "until" value. */
export const BAN_FOREVER = 9e15;

/** null when the player may play, otherwise a German message for the ban screen (reason, until when, by whom). */
export function banMessage(p, now = Date.now()) {
  if (!p || !(p.bannedUntil > now || p.banned_until > now)) return null;
  const until = p.bannedUntil ?? p.banned_until, reason = p.banReason ?? p.ban_reason, by = p.bannedBy ?? p.banned_by;
  const when = until >= BAN_FOREVER ? 'für immer' : 'bis ' + new Date(until).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  return `Du bist gebannt (${when})` + (reason ? ` · Grund: ${reason}` : '') + (by ? ` · von Admin ${by}` : '');
}

export async function authPlayer(request, env) {
  const tok = bearer(request);
  if (!tok || !env.DB) return null;
  const hash = await sha256(tok);
  return env.DB.prepare(`SELECT p.id AS id, p.name AS name, p.username AS username, p.char_key AS charKey,
    p.banned_until AS bannedUntil, p.ban_reason AS banReason, p.banned_by AS bannedBy
    FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ? AND s.expires_at > ?`).bind(hash, Date.now()).first();
}

/** PBKDF2-SHA256 password hash (hex). Iterations kept moderate for the Workers CPU budget. */
export async function hashPassword(password, saltHex, iterations = 25000) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(bytes = 16) {
  const b = new Uint8Array(bytes); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Creates a new login session and returns the (plain) token. */
export async function createSession(env, playerId) {
  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare('INSERT INTO sessions (token_hash, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), playerId, now, now + SESSION_DAYS * 86400000).run();
  // housekeeping: drop expired sessions of this player
  await env.DB.prepare('DELETE FROM sessions WHERE player_id = ? AND expires_at < ?').bind(playerId, now).run();
  return token;
}

export async function readJson(request, maxBytes = 32768) {
  const text = await request.text();
  if (text.length > maxBytes) throw Object.assign(new Error('payload too large'), { status: 413 });
  try { return JSON.parse(text || '{}'); } catch { throw Object.assign(new Error('invalid json'), { status: 400 }); }
}
