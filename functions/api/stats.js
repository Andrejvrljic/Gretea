import { json, error } from './_lib.js';

/** GET /api/stats – a few global numbers for the menu. */
export async function onRequestGet({ env }) {
  if (!env.DB) return error('database not configured', 503);
  const [p, r] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM players'),
    env.DB.prepare('SELECT COALESCE(SUM(runs), 0) AS n FROM race_times'),
  ]);
  return json({ players: p.results[0].n, races: r.results[0].n }, 200, { 'cache-control': 'public, max-age=30' });
}
