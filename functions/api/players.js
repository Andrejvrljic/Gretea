import { json, error, sha256, randomToken, isUuid, cleanName, readJson } from './_lib.js';

/**
 * POST /api/players { id, name, token? }
 * Registers an anonymous player (returns a secret token once) or renames an existing one (token required).
 */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const body = await readJson(request, 2048);
  const name = cleanName(body.name);
  const now = Date.now();
  if (isUuid(body.id) && typeof body.token === 'string' && /^[0-9a-f]{64}$/i.test(body.token)) {
    const hash = await sha256(body.token);
    const p = await env.DB.prepare('SELECT id FROM players WHERE id = ? AND token_hash = ?').bind(body.id, hash).first();
    if (p) {
      await env.DB.prepare('UPDATE players SET name = ?, updated_at = ? WHERE id = ?').bind(name, now, p.id).run();
      return json({ id: p.id, name });
    }
  }
  // new identity (never re-use an id we cannot authenticate)
  let id = isUuid(body.id) ? body.id.toLowerCase() : crypto.randomUUID();
  const exists = await env.DB.prepare('SELECT 1 FROM players WHERE id = ?').bind(id).first();
  if (exists) id = crypto.randomUUID();
  const token = randomToken();
  await env.DB.prepare('INSERT INTO players (id, name, token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, name, await sha256(token), now, now).run();
  return json({ id, name, token }, 201);
}
