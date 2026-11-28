import { error, authPlayer } from './_lib.js';

/**
 * GET /api/mp (WebSocket upgrade) – authenticated entry to the multiplayer room.
 * The session token comes as WebSocket sub-protocol: new WebSocket(url, ['nc', token]).
 */
export async function onRequestGet({ request, env }) {
  if (request.headers.get('Upgrade') !== 'websocket') return error('WebSocket erwartet', 426);
  if (!env.ROOM) return error('Multiplayer ist nicht eingerichtet', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('nicht angemeldet', 401);
  const room = new URL(request.url).searchParams.get('room') || 'world';
  const stub = env.ROOM.get(env.ROOM.idFromName(/^[a-z0-9-]{1,32}$/.test(room) ? room : 'world'));
  const headers = new Headers(request.headers);
  headers.set('X-Player-Id', me.id);
  headers.set('X-Player-Name', me.username || me.name);
  headers.set('X-Player-Char', me.charKey || 'man_beard');
  return stub.fetch(new Request('https://room/ws', { method: 'GET', headers }));
}
