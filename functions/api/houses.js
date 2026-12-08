import { json, error, authPlayer, readJson, banMessage } from './_lib.js';
import { isServer } from './_servers.js';

/** Max. houses per player and server (also checked by the client). */
export const MAX_HOUSES = 10;
const MAX_BUILDING = 100000;

/**
 * GET  /api/houses?server=neon1                         – every owned building on that server: [{b, owner, mine}]
 * POST /api/houses {server, building, action: 'buy'|'sell'} – buy (if free and fewer than 10) or sell one of your own
 * A building has one owner per server; the server decides, so two players can never buy the same house.
 */
export async function onRequestGet({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const server = new URL(request.url).searchParams.get('server');
  if (!isServer(server)) return error('unknown server');
  const me = await authPlayer(request, env);
  const { results } = await env.DB.prepare('SELECT building, player_id, owner_name FROM house_owners WHERE server = ?').bind(server).all();
  return json({ max: MAX_HOUSES, houses: results.map((r) => ({ b: r.building, owner: r.owner_name, mine: !!me && r.player_id === me.id })) });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('unauthorized', 401);
  if (banMessage(me)) return error('banned', 403);
  const body = await readJson(request, 1024);
  const server = body?.server, b = Number(body?.building);
  if (!isServer(server)) return error('unknown server');
  if (!Number.isInteger(b) || b < 0 || b >= MAX_BUILDING) return error('invalid building');
  if (body.action === 'sell') {
    const r = await env.DB.prepare('DELETE FROM house_owners WHERE server = ? AND building = ? AND player_id = ?').bind(server, b, me.id).run();
    return r.meta?.changes ? json({ ok: true }) : error('not your house', 409);
  }
  if (body.action !== 'buy') return error('invalid action');
  // the limit is part of the insert itself: no race between counting and inserting
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO house_owners (server, building, player_id, owner_name, created_at)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM house_owners WHERE server = ? AND player_id = ?) < ?`)
    .bind(server, b, me.id, me.username || me.name || 'Spieler', Date.now(), server, me.id, MAX_HOUSES).run();
  if (r.meta?.changes) return json({ ok: true });
  const row = await env.DB.prepare('SELECT player_id, owner_name FROM house_owners WHERE server = ? AND building = ?').bind(server, b).first();
  if (row) return row.player_id === me.id ? json({ ok: true }) : error('taken by ' + row.owner_name, 409);
  return error('limit', 409);
}
