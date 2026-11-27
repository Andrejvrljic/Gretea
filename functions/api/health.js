import { json } from './_lib.js';

export async function onRequestGet({ env }) {
  let db = false;
  if (env.DB) { try { await env.DB.prepare('SELECT 1 AS ok').first(); db = true; } catch { db = false; } }
  return json({ ok: true, db, time: Date.now(), service: 'neon-coast-api' });
}
