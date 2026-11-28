// Backend test: servers Neon 1/2/3, combat validation and per-server saves.  node tools/server-test.mjs [base]
const base = process.argv[2] || 'http://localhost:8788';
const sfx = Math.floor(Math.random() * 1e5);
let fails = 0;
const ok = (cond, label) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + label); if (!cond) fails++; };
const req = async (p, opts = {}, tok) => { const r = await fetch(base + p, { ...opts, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) } }); return [r.status, await r.json()]; };
const account = async (n) => { const [, r] = await req('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: n + sfx, password: 'geheim123' }) }); return r; };
const A = await account('anna'), B = await account('ben');
const ws = (tok, server) => new Promise((res, rej) => {
  const w = new WebSocket(base.replace('http', 'ws') + '/api/mp?server=' + server, ['nc', tok]); const msgs = [];
  w.onmessage = (e) => msgs.push(JSON.parse(e.data)); w.onopen = () => res({ w, msgs, send: (o) => w.send(JSON.stringify(o)) }); w.onerror = () => rej(new Error('ws ' + server));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (c, f) => c.msgs.some(f);

// --- separate servers
const a1 = await ws(A.token, 'neon1'), b2 = await ws(B.token, 'neon2');
await wait(300);
a1.send({ t: 's', x: 560, y: 0.2, z: 60, h: 0, sp: 0, w: 1 });
await wait(300);
ok(!has(b2, (m) => m.t === 's'), 'player on Neon 2 does not receive states from Neon 1');
const [, on1] = await req('/api/online');
ok(on1.servers.find((s) => s.id === 'neon1').online === 1 && on1.servers.find((s) => s.id === 'neon2').online === 1, 'online count per server: ' + on1.servers.map((s) => s.name + '=' + s.online).join(', '));
b2.w.close(); await wait(200);
const b1 = await ws(B.token, 'neon1');
await wait(300);
ok(b1.msgs[0]?.t === 'welcome' && b1.msgs[0].players.some((p) => p.name === 'anna' + sfx && p.s?.w === 1), 'joining Neon 1 shows the other player incl. weapon');
ok((await (async () => { try { await ws(A.token, 'neon9'); return false; } catch { return true; } })()), 'unknown server is rejected');

// --- combat
b1.send({ t: 's', x: 561, y: 0.2, z: 60, h: 0, sp: 0, w: 0 });
a1.send({ t: 's', x: 560, y: 0.2, z: 60, h: 0, sp: 0, w: 1 });
await wait(300);
a1.send({ t: 'fx', k: 'shot', x: 561, y: 1.2, z: 60 });
a1.send({ t: 'hit', id: B.user.id, k: 'fist' });
await wait(300);
ok(has(b1, (m) => m.t === 'fx' && m.k === 'shot'), 'shot effect relayed to the other player');
const hurt = b1.msgs.filter((m) => m.t === 'hurt');
ok(hurt.length === 1 && hurt[0].d === 8 && hurt[0].k === 'fist', 'punch in range: server sends 8 damage');
a1.send({ t: 'hit', id: B.user.id, k: 'pistol', d: 9999 });
await wait(250);
const h2 = b1.msgs.filter((m) => m.t === 'hurt');
ok(h2.length === 2 && h2[1].d === 20, 'pistol hit: damage decided by the server (client value 9999 ignored)');
b1.send({ t: 's', x: 600, y: 0.2, z: 60, h: 0, sp: 0, w: 0 }); await wait(250);
a1.send({ t: 'hit', id: B.user.id, k: 'fist' }); await wait(250);
ok(b1.msgs.filter((m) => m.t === 'hurt').length === 2, 'punch from 40 m away is rejected');
b1.send({ t: 's', x: 900, y: 0.2, z: 60, h: 0, sp: 0, w: 0 }); await wait(250);
a1.send({ t: 'hit', id: B.user.id, k: 'pistol' }); await wait(250);
ok(b1.msgs.filter((m) => m.t === 'hurt').length === 2, 'pistol hit beyond 150 m is rejected');
b1.send({ t: 's', x: 562, y: 0.2, z: 60, h: 0, sp: 10, v: 'sports', c: 255 }); await wait(250);
a1.send({ t: 'hit', id: B.user.id, k: 'pistol' }); await wait(250);
ok(b1.msgs.filter((m) => m.t === 'hurt').length === 2, 'player inside a car cannot be hit');
b1.send({ t: 's', x: 562, y: 0.2, z: 60, h: 0, sp: 0, w: 0 }); await wait(250);
for (let i = 0; i < 15; i++) a1.send({ t: 'hit', id: B.user.id, k: 'pistol' });
await wait(400);
const burst = b1.msgs.filter((m) => m.t === 'hurt').length - 2;
ok(burst <= 6, 'hit rate limited (' + burst + ' of 15 accepted within one second)');
b1.send({ t: 'died', by: A.user.id }); await wait(300);
ok(has(a1, (m) => m.t === 'kill' && m.killer === 'anna' + sfx && m.victim === 'ben' + sfx), 'kill feed: "anna hat ben erledigt"');

// --- per-server saves
const save = { money: 54321, position: { x: 100, y: 0.2, z: -50, heading: 1 }, vehicle: { type: 'sports', color: 255 }, health: 80, weapon: 1, ammo: 7 };
const [s1] = await req('/api/save/' + A.user.id + '?server=neon1', { method: 'PUT', body: JSON.stringify(save) }, A.token);
ok(s1 === 200, 'save on Neon 1');
const [, g1] = await req('/api/save/' + A.user.id + '?server=neon1', {}, A.token);
ok(g1.save?.money === 54321 && g1.save.vehicle?.type === 'sports' && g1.save.position.x === 100, 'Neon 1 save restored: money, position and car');
const [, g2] = await req('/api/save/' + A.user.id + '?server=neon2', {}, A.token);
ok(g2.save === null, 'Neon 2 has its own (empty) save');
const [, all] = await req('/api/save/' + A.user.id + '?server=all', {}, A.token);
ok(all.saves.length === 1 && all.saves[0].server === 'neon1' && all.saves[0].money === 54321, 'server overview lists money per server');
const [bad] = await req('/api/save/' + A.user.id + '?server=evil', { method: 'PUT', body: '{}' }, A.token);
ok(bad === 400, 'unknown server save rejected');
const [other] = await req('/api/save/' + A.user.id + '?server=neon1', {}, B.token);
ok(other === 401, "cannot read someone else's save");
a1.w.close(); b1.w.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
