import { json } from './_lib.js';

// CORS (same-origin in production; allows local development against a deployed API) + error handling.
export async function onRequest(context) {
  const { request } = context;
  const cors = {
    'access-control-allow-origin': request.headers.get('origin') || '*',
    'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  let res;
  try {
    res = await context.next();
  } catch (e) {
    res = json({ error: e.message || 'internal error' }, e.status || 500);
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}
