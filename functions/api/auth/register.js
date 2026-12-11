import { isAdmin, isOwner, json, error, readJson, USERNAME_RE, hashPassword, randomHex, createSession } from '../_lib.js';

/** POST /api/auth/register { username, password, char? } -> { token, user } */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('Datenbank nicht verbunden', 503);
  const b = await readJson(request, 2048);
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!USERNAME_RE.test(username)) return error('Benutzername: 3–20 Zeichen, nur Buchstaben, Zahlen und _', 422);
  if (password.length < 6 || password.length > 128) return error('Passwort: mindestens 6 Zeichen', 422);
  const taken = await env.DB.prepare('SELECT 1 FROM players WHERE username = ? COLLATE NOCASE').bind(username).first();
  if (taken) return error('Dieser Benutzername ist schon vergeben', 409);
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const now = Date.now();
  const charKey = /^[a-z_]{3,24}$/.test(b.char || '') ? b.char : null;
  try {
    await env.DB.prepare(`INSERT INTO players (id, name, token_hash, created_at, updated_at, username, pass_hash, pass_salt, char_key)
      VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)`).bind(id, username, now, now, username, hash, salt, charKey).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return error('Dieser Benutzername ist schon vergeben', 409);
    throw e;
  }
  const token = await createSession(env, id);
  return json({ token, user: { id, username, charKey, admin: await isAdmin(env, { id, username }), owner: isOwner({ username }) } }, 201);
}
