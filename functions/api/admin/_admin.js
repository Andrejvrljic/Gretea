import { authPlayer, isAdmin, error } from '../_lib.js';
import { SERVERS } from '../_servers.js';

/** The logged-in admin, or an error response (admins are decided here on the server by account name). */
export async function requireAdmin(request, env) {
  if (!env.DB) return { res: error('Datenbank nicht verbunden', 503) };
  const me = await authPlayer(request, env);
  if (!me) return { res: error('nicht angemeldet', 401) };
  if (!(await isAdmin(env, me))) return { res: error('nur für Admins', 403) };
  return { me };
}

/** Throw a player out of every server room (Neon 1/2/3) – with a message for their screen. */
export async function kickEverywhere(env, id, msg) {
  if (!env.ROOM) return;
  await Promise.all(SERVERS.map(async (s) => {
    try { await env.ROOM.get(env.ROOM.idFromName(s.id)).fetch('https://room/kick', { method: 'POST', body: JSON.stringify({ id, ...msg }) }); } catch { /* room asleep */ }
  }));
}

/** Admin right given or taken: the rooms update the player's connection and tell their game at once. */
export async function notifyRole(env, id, admin, by) {
  if (!env.ROOM) return;
  await Promise.all(SERVERS.map(async (s) => {
    try { await env.ROOM.get(env.ROOM.idFromName(s.id)).fetch('https://room/role', { method: 'POST', body: JSON.stringify({ id, admin, by }) }); } catch { /* room asleep */ }
  }));
}

/** Audit log of admin actions (events table). */
export async function logAdmin(env, me, type, data) {
  try { await env.DB.prepare('INSERT INTO events (player_id, type, data, created_at) VALUES (?, ?, ?, ?)').bind(me.id, 'admin_' + type, JSON.stringify(data).slice(0, 500), Date.now()).run(); } catch { /* ignore */ }
}
