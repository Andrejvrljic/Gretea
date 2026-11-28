import { json, bearer, sha256 } from '../_lib.js';

/** POST /api/auth/logout -> ends the current session */
export async function onRequestPost({ request, env }) {
  const tok = bearer(request);
  if (tok && env.DB) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(tok)).run();
  return json({ ok: true });
}
