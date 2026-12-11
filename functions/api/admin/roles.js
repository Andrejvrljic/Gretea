import { json, error, readJson, isAdmin, isOwner, ADMINS, FIRST_ACCOUNT_ADMINS, OWNER } from '../_lib.js';
import { requireAdmin, notifyRole, logAdmin } from './_admin.js';

/** Only the owner (OWNER in _lib.js) may see and change admin rights. */
async function requireOwner(request, env) {
  const r = await requireAdmin(request, env);
  if (r.res) return r;
  if (!isOwner(r.me)) return { res: error('Nur ' + OWNER + ' darf Admin-Rechte vergeben', 403) };
  return r;
}

/** GET /api/admin/roles – everybody who is admin right now (owner only). */
export async function onRequestGet({ request, env }) {
  const { res } = await requireOwner(request, env); if (res) return res;
  const names = [OWNER, ...ADMINS, ...FIRST_ACCOUNT_ADMINS];
  const { results } = await env.DB.prepare(`SELECT id, username FROM players WHERE lower(username) IN (${names.map(() => '?').join(',')})
    UNION SELECT p.id, p.username FROM admin_roles r JOIN players p ON p.id = r.player_id WHERE r.active = 1 LIMIT 300`).bind(...names).all();
  const admins = [];
  for (const p of results) if (await isAdmin(env, p)) admins.push({ id: p.id, username: p.username, owner: isOwner(p) });
  admins.sort((a, b) => (b.owner - a.owner) || a.username.localeCompare(b.username));
  return json({ admins });
}

/** POST /api/admin/roles { id | username, admin: true|false } – give or take admin rights (owner only). */
export async function onRequestPost({ request, env }) {
  const { me, res } = await requireOwner(request, env); if (res) return res;
  const b = await readJson(request, 1024);
  const p = b.id ? await env.DB.prepare('SELECT id, username FROM players WHERE id = ?').bind(String(b.id)).first()
    : await env.DB.prepare('SELECT id, username FROM players WHERE username = ? COLLATE NOCASE').bind(String(b.username || '').trim()).first();
  if (!p) return error('Spieler nicht gefunden', 404);
  if (isOwner(p)) return error('Deine eigenen Rechte kannst du nicht ändern', 400);
  const admin = b.admin === true;
  await env.DB.prepare(`INSERT INTO admin_roles (player_id, username, active, granted_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET username = excluded.username, active = excluded.active, granted_by = excluded.granted_by, updated_at = excluded.updated_at`)
    .bind(p.id, p.username, admin ? 1 : 0, me.username, Date.now()).run();
  await notifyRole(env, p.id, admin, me.username);
  await logAdmin(env, me, admin ? 'grant' : 'revoke', { who: p.username });
  return json({ ok: true, username: p.username, admin });
}
