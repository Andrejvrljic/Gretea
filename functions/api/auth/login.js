import { isAdmin, isOwner, json, error, readJson, hashPassword, safeEqual, createSession, banMessage } from '../_lib.js';

const MAX_FAILS = 5, LOCK_MS = 10 * 60 * 1000;

/** POST /api/auth/login { username, password } -> { token, user } */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('Datenbank nicht verbunden', 503);
  const b = await readJson(request, 2048);
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  const p = await env.DB.prepare('SELECT id, username, pass_hash, pass_salt, char_key, failed_logins, locked_until, banned_until, ban_reason, banned_by FROM players WHERE username = ? COLLATE NOCASE').bind(username).first();
  const now = Date.now();
  if (p && p.locked_until > now) return error('Zu viele Fehlversuche – bitte in ein paar Minuten erneut versuchen', 429);
  const ok = p && p.pass_hash && safeEqual(await hashPassword(password, p.pass_salt), p.pass_hash);
  if (!ok) {
    if (p) {
      const fails = p.failed_logins + 1;
      await env.DB.prepare('UPDATE players SET failed_logins = ?, locked_until = ? WHERE id = ?')
        .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now + LOCK_MS : 0, p.id).run();
    }
    return error('Benutzername oder Passwort falsch', 401);
  }
  const ban = banMessage(p, now); if (ban) return error(ban, 403); // right password, but banned: no session
  await env.DB.prepare('UPDATE players SET failed_logins = 0, locked_until = 0, updated_at = ? WHERE id = ?').bind(now, p.id).run();
  const token = await createSession(env, p.id);
  return json({ token, user: { id: p.id, username: p.username, charKey: p.char_key, admin: await isAdmin(env, p), owner: isOwner(p) } });
}
