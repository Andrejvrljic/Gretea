import { json } from '../_lib.js';
import { requireAdmin } from './_admin.js';

/** GET /api/admin/bans – currently banned accounts (admins only). */
export async function onRequestGet({ request, env }) {
  const { res } = await requireAdmin(request, env); if (res) return res;
  const { results } = await env.DB.prepare('SELECT id, username, banned_until, ban_reason, banned_by FROM players WHERE banned_until > ? ORDER BY banned_until DESC LIMIT 200').bind(Date.now()).all();
  return json({ bans: results.map((r) => ({ id: r.id, username: r.username, until: r.banned_until, reason: r.ban_reason, by: r.banned_by })) });
}
