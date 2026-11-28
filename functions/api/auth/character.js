import { json, error, authPlayer, readJson } from '../_lib.js';

/** POST /api/auth/character { char } -> stores the chosen character (shown to other players) */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('Datenbank nicht verbunden', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('nicht angemeldet', 401);
  const b = await readJson(request, 512);
  if (!/^[a-z_]{3,24}$/.test(b.char || '')) return error('ungültiger Charakter');
  await env.DB.prepare('UPDATE players SET char_key = ?, updated_at = ? WHERE id = ?').bind(b.char, Date.now(), me.id).run();
  return json({ ok: true });
}
