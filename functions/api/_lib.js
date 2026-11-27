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

/** Resolve the authenticated player from the bearer token (or null). */
export async function authPlayer(request, env) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer ([0-9a-f]{64})$/i);
  if (!m || !env.DB) return null;
  const hash = await sha256(m[1]);
  return env.DB.prepare('SELECT id, name FROM players WHERE token_hash = ?').bind(hash).first();
}

export async function readJson(request, maxBytes = 32768) {
  const text = await request.text();
  if (text.length > maxBytes) throw Object.assign(new Error('payload too large'), { status: 413 });
  try { return JSON.parse(text || '{}'); } catch { throw Object.assign(new Error('invalid json'), { status: 400 }); }
}
