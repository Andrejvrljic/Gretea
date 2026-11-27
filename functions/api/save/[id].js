import { json, error, authPlayer, readJson } from '../_lib.js';

/** GET /api/save/:id – load the cloud save (owner only). */
export async function onRequestGet({ request, env, params }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me || me.id !== params.id) return error('unauthorized', 401);
  const row = await env.DB.prepare('SELECT data, updated_at FROM saves WHERE player_id = ?').bind(me.id).first();
  return json({ save: row ? JSON.parse(row.data) : null, updatedAt: row?.updated_at ?? null });
}

/** PUT /api/save/:id – store the save game JSON (max 32 KB). */
export async function onRequestPut({ request, env, params }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me || me.id !== params.id) return error('unauthorized', 401);
  const data = await readJson(request, 32768);
  if (typeof data !== 'object' || Array.isArray(data)) return error('invalid save');
  const money = Math.max(0, Math.min(1e9, Math.floor(Number(data.money) || 0)));
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO saves (player_id, data, money, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET data = excluded.data, money = excluded.money, updated_at = excluded.updated_at`)
    .bind(me.id, JSON.stringify(data), money, now).run();
  return json({ ok: true, updatedAt: now });
}
