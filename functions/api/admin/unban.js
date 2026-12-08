import { json, error, readJson } from '../_lib.js';
import { requireAdmin, logAdmin } from './_admin.js';

/** POST /api/admin/unban { username | id } – admins only. */
export async function onRequestPost({ request, env }) {
  const { me, res } = await requireAdmin(request, env); if (res) return res;
  const b = await readJson(request, 1024);
  const p = b.id ? await env.DB.prepare('SELECT id, username FROM players WHERE id = ?').bind(String(b.id)).first()
    : await env.DB.prepare('SELECT id, username FROM players WHERE username = ? COLLATE NOCASE').bind(String(b.username || '').trim()).first();
  if (!p) return error('Spieler nicht gefunden', 404);
  await env.DB.prepare('UPDATE players SET banned_until = 0, ban_reason = NULL, banned_by = NULL, failed_logins = 0, locked_until = 0 WHERE id = ?').bind(p.id).run();
  await logAdmin(env, me, 'unban', { who: p.username });
  return json({ ok: true, username: p.username });
}
