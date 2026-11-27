import { json, error, authPlayer, readJson, RACES } from './_lib.js';

/** GET /api/leaderboard?race=<id> – top 20 best times. */
export async function onRequestGet({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const race = new URL(request.url).searchParams.get('race');
  if (!race || !(race in RACES)) return error('unknown race');
  const { results } = await env.DB.prepare(`SELECT p.name AS name, r.time_ms AS timeMs, r.updated_at AS at
    FROM race_times r JOIN players p ON p.id = r.player_id WHERE r.race_id = ? ORDER BY r.time_ms ASC LIMIT 20`).bind(race).all();
  return json({ race, entries: results }, 200, { 'cache-control': 'public, max-age=15' });
}

/** POST /api/leaderboard { race, timeMs } – submit a finished race; keeps the personal best. */
export async function onRequestPost({ request, env }) {
  if (!env.DB) return error('database not configured', 503);
  const me = await authPlayer(request, env);
  if (!me) return error('unauthorized', 401);
  const body = await readJson(request, 1024);
  const race = String(body.race || '');
  const t = Math.round(Number(body.timeMs));
  if (!(race in RACES)) return error('unknown race');
  if (!Number.isFinite(t) || t < RACES[race] || t > 60 * 60 * 1000) return error('implausible time', 422);
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO race_times (race_id, player_id, time_ms, runs, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
    ON CONFLICT(race_id, player_id) DO UPDATE SET runs = runs + 1,
      time_ms = MIN(race_times.time_ms, excluded.time_ms),
      updated_at = CASE WHEN excluded.time_ms < race_times.time_ms THEN excluded.updated_at ELSE race_times.updated_at END`)
    .bind(race, me.id, t, now, now).run();
  const best = await env.DB.prepare('SELECT time_ms FROM race_times WHERE race_id = ? AND player_id = ?').bind(race, me.id).first();
  const rank = await env.DB.prepare('SELECT COUNT(*) + 1 AS rank FROM race_times WHERE race_id = ? AND time_ms < ?').bind(race, best.time_ms).first();
  return json({ ok: true, best: best.time_ms, rank: rank.rank });
}
