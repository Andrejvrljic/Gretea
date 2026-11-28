import { isAdmin, json, error, authPlayer } from '../_lib.js';

/** GET /api/auth/me -> the logged-in user (401 if the session is missing or expired) */
export async function onRequestGet({ request, env }) {
  if (!env.DB) return error('Datenbank nicht verbunden', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('nicht angemeldet', 401);
  return json({ user: { id: me.id, username: me.username || me.name, charKey: me.charKey, admin: isAdmin(me.username) } });
}
