import { json, error, authPlayer, readJson } from './_lib.js';

const TYPES = new Set(['mission_complete', 'race_finished', 'wasted', 'busted', 'collectible']);

/** POST /api/events { type, data } – lightweight gameplay telemetry (authenticated, whitelisted types). */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('unauthorized', 401);
  const body = await readJson(request, 2048);
  if (!TYPES.has(body.type)) return error('unknown event type');
  await env.DB.prepare('INSERT INTO events (player_id, type, data, created_at) VALUES (?, ?, ?, ?)')
    .bind(me.id, body.type, JSON.stringify(body.data ?? null).slice(0, 1000), Date.now()).run();
  return json({ ok: true }, 201);
}
