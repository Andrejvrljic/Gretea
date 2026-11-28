import { json } from './_lib.js';
import { SERVERS } from './_servers.js';

/** GET /api/online – players online per server (Neon 1 / 2 / 3) and in total. */
export async function onRequestGet({ env }) {
  if (!env.ROOM) return json({ online: 0, servers: SERVERS.map((s) => ({ ...s, online: 0 })), multiplayer: false });
  const servers = await Promise.all(SERVERS.map(async (s) => {
    try {
      const r = await env.ROOM.get(env.ROOM.idFromName(s.id)).fetch('https://room/count');
      const d = await r.json();
      return { ...s, online: d.online | 0, players: d.players || [] };
    } catch { return { ...s, online: 0, players: [] }; }
  }));
  return json({ online: servers.reduce((n, s) => n + s.online, 0), servers, multiplayer: true }, 200, { 'cache-control': 'no-store' });
}
