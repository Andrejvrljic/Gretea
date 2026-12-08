import { error, authPlayer, isAdmin, banMessage } from './_lib.js';
import { isServer } from './_servers.js';

/**
 * GET /api/mp?server=neon1 (WebSocket upgrade) – authenticated entry to a server's multiplayer room.
 * The session token comes as WebSocket sub-protocol: new WebSocket(url, ['nc', token]).
 */
export async function onRequestGet({ request, env }) {
  if (request.headers.get('Upgrade') !== 'websocket') return error('WebSocket erwartet', 426);
  if (!env.ROOM) return error('Multiplayer ist nicht eingerichtet', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('nicht angemeldet', 401);
  if (banMessage(me)) return error('gebannt', 403);
  // one room per server: /api/mp?server=neon1 | neon2 | neon3
  const server = new URL(request.url).searchParams.get('server') || 'neon1';
  if (!isServer(server)) return error('unbekannter Server', 400);
  const stub = env.ROOM.get(env.ROOM.idFromName(server));
  const headers = new Headers(request.headers);
  headers.set('X-Player-Id', me.id);
  headers.set('X-Player-Name', me.username || me.name);
  headers.set('X-Player-Char', me.charKey || 'man_beard');
  headers.set('X-Player-Admin', (await isAdmin(env, me)) ? '1' : '0'); // always set here, a client value is overwritten
  return stub.fetch(new Request('https://room/ws', { method: 'GET', headers }));
}
