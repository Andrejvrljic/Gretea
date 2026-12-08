import { json, error, readJson, isAdmin, BAN_FOREVER, banMessage } from '../_lib.js';
import { requireAdmin, kickEverywhere, logAdmin } from './_admin.js';

/**
 * POST /api/admin/ban { username | id, minutes (0 = für immer), reason } – admins only.
 * The account cannot log in or join a server until then; if it is online it is thrown out of every server at once.
 */
export async function onRequestPost({ request, env }) {
  const { me, res } = await requireAdmin(request, env); if (res) return res;
  const b = await readJson(request, 2048);
  const minutes = Math.max(0, Math.min(525600 * 10, Math.floor(Number(b.minutes) || 0)));
  const reason = String(b.reason || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 120);
  const p = b.id ? await env.DB.prepare('SELECT id, username FROM players WHERE id = ?').bind(String(b.id)).first()
    : await env.DB.prepare('SELECT id, username FROM players WHERE username = ? COLLATE NOCASE').bind(String(b.username || '').trim()).first();
  if (!p) return error('Spieler nicht gefunden', 404);
  if (await isAdmin(env, p)) return error('Admins können nicht gebannt werden', 400);
  const until = minutes ? Date.now() + minutes * 60000 : BAN_FOREVER;
  await env.DB.prepare('UPDATE players SET banned_until = ?, ban_reason = ?, banned_by = ? WHERE id = ?').bind(until, reason || null, me.username, p.id).run();
  await env.DB.prepare('DELETE FROM sessions WHERE player_id = ?').bind(p.id).run(); // logged out on every device
  const msg = banMessage({ bannedUntil: until, banReason: reason, bannedBy: me.username });
  await kickEverywhere(env, p.id, { kind: 'ban', msg });
  await logAdmin(env, me, 'ban', { who: p.username, minutes, reason });
  return json({ ok: true, username: p.username, until });
}
