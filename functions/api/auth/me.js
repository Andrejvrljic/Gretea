import { isAdmin, isOwner, json, error, authPlayer, banMessage } from '../_lib.js';

/** GET /api/auth/me -> the logged-in user (401 if the session is missing or expired) */
export async function onRequestGet({ request, env }) {
  if (!env.DB) return error('Datenbank nicht verbunden', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('nicht angemeldet', 401);
  const ban = banMessage(me); if (ban) return error(ban, 403);
  return json({ user: { id: me.id, username: me.username || me.name, charKey: me.charKey, admin: await isAdmin(env, me), owner: isOwner(me) } });
}
