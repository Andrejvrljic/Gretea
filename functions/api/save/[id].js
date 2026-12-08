import { json, error, authPlayer, readJson } from '../_lib.js';
import { isServer } from '../_servers.js';

/**
 * GET /api/save/:id               – single-player cloud save (owner only)
 * GET /api/save/:id?server=neon1  – save game on that server
 * GET /api/save/:id?server=all    – overview of the player's saves on every server (money, last played)
 */
export async function onRequestGet({ request, env, params }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me || me.id !== params.id) return error('unauthorized', 401);
  const server = new URL(request.url).searchParams.get('server');
  if (server === 'all') {
    const { results } = await env.DB.prepare('SELECT server, money, updated_at FROM server_saves WHERE player_id = ?').bind(me.id).all();
    return json({ saves: results.map((r) => ({ server: r.server, money: r.money, updatedAt: r.updated_at })) }, 200, { 'cache-control': 'no-store' });
  }
  if (server) {
    if (!isServer(server)) return error('unknown server');
    const row = await env.DB.prepare('SELECT data, updated_at FROM server_saves WHERE player_id = ? AND server = ?').bind(me.id, server).first();
    return json({ save: row ? JSON.parse(row.data) : null, updatedAt: row?.updated_at ?? null }, 200, { 'cache-control': 'no-store' });
  }
  const row = await env.DB.prepare('SELECT data, updated_at FROM saves WHERE player_id = ?').bind(me.id).first();
  return json({ save: row ? JSON.parse(row.data) : null, updatedAt: row?.updated_at ?? null });
}

/** PUT /api/save/:id[?server=neon1] – store the save game JSON (max 32 KB). */
export async function onRequestPut({ request, env, params }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me || me.id !== params.id) return error('unauthorized', 401);
  const server = new URL(request.url).searchParams.get('server');
  if (server && !isServer(server)) return error('unknown server');
  const data = await readJson(request, 32768);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return error('invalid save');
  const money = Math.max(0, Math.min(1e9, Math.floor(Number(data.money) || 0)));
  data.money = money;
  // houses: at most 10 different buildings (on a server the house_owners table is the real owner list)
  if (data.houses !== undefined) data.houses = Array.isArray(data.houses) ? [...new Set(data.houses.filter((x) => Number.isInteger(x) && x >= 0 && x < 100000))].slice(0, 10) : [];
  const now = Date.now();
  if (server) {
    await env.DB.prepare(`INSERT INTO server_saves (player_id, server, data, money, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(player_id, server) DO UPDATE SET data = excluded.data, money = excluded.money, updated_at = excluded.updated_at`)
      .bind(me.id, server, JSON.stringify(data), money, now).run();
  } else {
    await env.DB.prepare(`INSERT INTO saves (player_id, data, money, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(player_id) DO UPDATE SET data = excluded.data, money = excluded.money, updated_at = excluded.updated_at`)
      .bind(me.id, JSON.stringify(data), money, now).run();
  }
  return json({ ok: true, updatedAt: now });
}
