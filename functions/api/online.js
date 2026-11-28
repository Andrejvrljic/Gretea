import { json } from './_lib.js';

/** GET /api/online – number (and names) of players currently in the world room. */
export async function onRequestGet({ env }) {
  if (!env.ROOM) return json({ online: 0, players: [], multiplayer: false });
  const stub = env.ROOM.get(env.ROOM.idFromName('world'));
  const r = await stub.fetch('https://room/count');
  const d = await r.json();
  return json({ ...d, multiplayer: true }, 200, { 'cache-control': 'no-store' });
}
