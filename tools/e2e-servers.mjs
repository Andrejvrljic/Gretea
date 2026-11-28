// End-to-end (UI): two players register, join Neon 1 via the server list, see each other, shoot / punch,
// one dies (kill feed), then a player leaves with money in a car and re-joins: everything is restored.
// Needs the local stack: worker on :8787 and `wrangler pages dev dist` on :8788.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:8788';
const shots = process.env.SHOTS || '/tmp';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const sfx = Math.floor(Math.random() * 1e5);
let fails = 0;
const ok = (c, l) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); if (!c) fails++; };
const errors = [];
async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { if (!/Pointer Lock/.test(e.message)) errors.push(name + ': ' + e.message); });
  await page.goto(base + '/?frames=2&preset=low', { timeout: 120000 });
  await page.waitForSelector('#auth', { timeout: 400000 });
  await page.click('#auth .tab[data-t=register]');
  await page.fill('#auth input[name=username]', name);
  await page.fill('#auth input[name=password]', 'geheim123');
  await page.fill('#auth input[name=password2]', 'geheim123');
  await page.click('#auth [type=submit]');
  await page.waitForFunction(() => !document.getElementById('auth') && window.__game.authDone, null, { timeout: 60000 });
  return page;
}
const join = async (page, server) => {
  await page.click('[data-a=servers]');
  await page.waitForFunction((s) => { const el = document.querySelector(`[data-s=${s}] .on`); return el && !el.textContent.startsWith('…'); }, server, { timeout: 30000 });
  const card = (await page.textContent(`[data-s=${server}]`)).replace(/\s+/g, ' ');
  await page.click(`[data-s=${server}]`);
  await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 120000 });
  return card;
};
const step = (page, n, js = '') => page.evaluate(({ n, js }) => { if (js) (0, eval)(js); for (let i = 0; i < n; i++) window.__game.update(1 / 30); window.__engine.render(1 / 30); }, { n, js });
const sync = async (A, B, rounds = 6) => { for (let k = 0; k < rounds; k++) { await step(A, 4); await step(B, 4); await new Promise((r) => setTimeout(r, 200)); } };

const A = await player('ana' + sfx), B = await player('bob' + sfx);
const cardA = await join(A, 'neon1');
ok(/Neon 1/.test(cardA) && /Start mit \$1\.500/.test(cardA), 'server list: ' + cardA.trim());
await join(B, 'neon1');
await sync(A, B, 8);
ok(await A.evaluate(() => window.__game.mp.status === 'online' && window.__game.mp.server === 'neon1'), 'A online on Neon 1');
ok(await A.evaluate(() => [...window.__game.mp.remotes.values()].some((r) => !!r.avatar)), 'A sees B as a character');

// face-off: A at 560/60 looking south (+z is north? heading PI = -z), B 6 m in front of A
await step(A, 1, "__game.player.teleport(560, 0.15, 60, Math.PI); __game.cameraRig.yaw = Math.PI; __game.cameraRig.pitch = 0.05; __game.combat.setWeapon(1);");
await step(B, 1, "__game.player.teleport(560.45, 0.15, 54, 0);"); // under the crosshair (camera sits 0.45 m right of the player)
await sync(A, B, 8);
const hpBefore = await B.evaluate(() => window.__game.player.health);
// A shoots three times (direct calls; pointer lock is not available headless)
for (let i = 0; i < 3; i++) { await step(A, 8, "__game.cameraRig.yaw = Math.PI; __game.cameraRig.pitch = 0.02; __game.combat.cool = 0; __game.combat._shoot();"); await new Promise((r) => setTimeout(r, 250)); await step(B, 2); }
await sync(A, B, 4);
const hpAfter = await B.evaluate(() => window.__game.player.health);
ok(hpAfter < hpBefore, `pistol hits hurt the other player (health ${hpBefore} → ${hpAfter})`);
await A.screenshot({ path: shots + '/e2e_aim_A.png' });
await B.screenshot({ path: shots + '/e2e_view_B.png' });
// B sees A holding the pistol
ok(await B.evaluate(() => [...window.__game.mp.remotes.values()].some((r) => r.pistol && r.pistol.visible)), 'B sees the pistol in A\'s hand');
// punch: B walks up and punches A
await step(B, 1, "__game.player.teleport(560, 0.15, 58.9, 0); __game.combat.setWeapon(0);");
await sync(A, B, 4);
const hpA0 = await A.evaluate(() => window.__game.player.health);
await step(B, 1, "__game.player.heading = 0; __game.combat.punchT = 0; __game.combat.punchHit = false; __game.mp.sendFx('punch');");
await step(B, 8);
await sync(A, B, 4);
const hpA1 = await A.evaluate(() => window.__game.player.health);
ok(hpA1 < hpA0, `punch hurts (A health ${hpA0} → ${hpA1})`);
// finish B off: kill feed on A
await step(B, 1, "__game.player.health = 15; __game.player.teleport(560.45, 0.15, 54, 0); __game._deaths = 0; const od = __game.onPlayerDeath.bind(__game); __game.onPlayerDeath = (c) => { __game._deaths++; __game._deathCause = c; od(c); };"); await sync(A, B, 4);
await step(A, 8, "__game.cameraRig.yaw = Math.PI; __game.combat.cool = 0; __game.combat._shoot();");
await sync(A, B, 6);
ok(await B.evaluate(() => window.__game._deaths === 1 && window.__game._deathCause === 'player'), 'B is wasted (killed by a player)');
const feed = await A.evaluate(() => document.querySelector('#hud .chat .log').textContent);
ok(/hat bob\d+ erledigt/.test(feed), 'kill feed on A: ' + feed.trim().slice(-60));
await B.screenshot({ path: shots + '/e2e_wasted_B.png' });

// save + rejoin: A gets money, sits in a car somewhere, leaves to the menu and joins Neon 1 again
await step(A, 2, "const g=__game; g.state.money = 98765; g.player.teleport(300, 0.15, 20, 0); const v=g.vehicles.create('sports',{x:300,y:1,z:20},0.5,{color:0x22aa55}); g.registerVehicle(v); g.enterVehicle(v);");
await step(A, 20);
await A.evaluate(() => window.__game.quitToMenu());
await new Promise((r) => setTimeout(r, 1500));
const card2 = await join(A, 'neon1');
ok(/98\.765/.test(card2), 'server list shows the saved money: ' + card2.trim());
await step(A, 4);
const st = await A.evaluate(() => { const g = window.__game, v = g.player.vehicle; return { money: g.state.money, inCar: !!v, type: v?.type, color: v?.color, pos: g.player.position.toArray().map(Math.round) }; });
ok(st.money === 98765 && st.inCar && st.type === 'sports' && st.color === 0x22aa55 && Math.abs(st.pos[0] - 300) < 3 && Math.abs(st.pos[2] - 20) < 3, 'rejoin restores money, position and car: ' + JSON.stringify(st));
// Neon 2 is a separate world/save
await A.evaluate(() => window.__game.quitToMenu()); await new Promise((r) => setTimeout(r, 800));
await join(A, 'neon2');
ok(await A.evaluate(() => window.__game.state.money === 1500 && !window.__game.player.vehicle), 'Neon 2 starts with its own save ($1,500, on foot)');
await A.screenshot({ path: shots + '/e2e_rejoin_A.png' });
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);
