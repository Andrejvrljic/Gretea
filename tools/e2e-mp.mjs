// End-to-end: two browsers register via the UI, start the game and see each other.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:8788';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const sfx = Math.floor(Math.random() * 1e5);
async function player(name, pw) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { if (!/Pointer Lock/.test(e.message)) console.log(name, 'pageerror', e.message); });
  await page.goto(base + '/?frames=2&preset=low', { timeout: 120000 });
  await page.waitForSelector('#auth', { timeout: 400000 });
  await page.screenshot({ path: `/tmp/claude-0/e2e_auth_${name}.png`, timeout: 240000 });
  await page.click('#auth .tab[data-t=register]');
  await page.fill('#auth input[name=username]', name);
  await page.fill('#auth input[name=password]', pw);
  await page.fill('#auth input[name=password2]', pw);
  await page.click('#auth [type=submit]');
  await page.waitForFunction(() => !document.getElementById('auth') && window.__game.authDone, null, { timeout: 60000 });
  const footer = await page.textContent('#menu .footer');
  await page.click('[data-a=new]');
  await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 120000 });
  return { page, footer };
}
const A = await player('alice' + sfx, 'geheim123');
const B = await player('bob' + sfx, 'geheim456');
console.log('footer A:', A.footer.replace(/\s+/g, ' ').trim());
// let both connect and exchange states; place B in front of A
const step = (page, n, extra = '') => page.evaluate(({ n, extra }) => { if (extra) (0, eval)(extra); for (let i = 0; i < n; i++) window.__game.update(1 / 30); window.__engine.render(1 / 30); return { status: window.__game.mp.status, remotes: [...window.__game.mp.remotes.values()].map((r) => r.name + '@' + r.pos.toArray().map(Math.round).join(',')) }; }, { n, extra });
for (let k = 0; k < 6; k++) { await step(A.page, 10); await step(B.page, 10); await new Promise((r) => setTimeout(r, 300)); }
console.log('A', JSON.stringify(await step(A.page, 1, "__game.player.teleport(560, 0.15, 60, Math.PI); __game.cameraRig.yaw = Math.PI;")));
console.log('B', JSON.stringify(await step(B.page, 1, "__game.player.teleport(560.5, 0.15, 52, 0);")));
for (let k = 0; k < 6; k++) { await step(B.page, 6); await new Promise((r) => setTimeout(r, 250)); await step(A.page, 6); }
// B gets into a car and drives a bit
await step(B.page, 1, "const g=__game; const v=g.vehicles.create('sports',{x:563,y:1,z:45},0); g.registerVehicle(v); g.enterVehicle(v); v.color=0x2266ff; v.model.paint && v.model.paint.color.set(0x2266ff);");
for (let k = 0; k < 8; k++) { await step(B.page, 6); await new Promise((r) => setTimeout(r, 250)); await step(A.page, 6); }
await B.page.evaluate(() => window.__game.mp.sendChat('Hallo aus dem Auto!'));
await new Promise((r) => setTimeout(r, 800));
console.log('A after', JSON.stringify(await step(A.page, 3)));
console.log('B dbg', await B.page.evaluate(() => { const m = window.__game.mp; return JSON.stringify({ last: m.lastSent, ready: m.ws && m.ws.readyState, sendT: m.sendT, pos: window.__game.player.position.toArray(), inCar: !!window.__game.player.vehicle }); }));
console.log('A dbg', await A.page.evaluate(() => { const r = [...window.__game.mp.remotes.values()][0]; return JSON.stringify({ n: r.buf.length, last: r.buf.slice(-2), now: performance.now() / 1000 }); }));
await A.page.screenshot({ path: '/tmp/claude-0/e2e_A.png', timeout: 240000 });
console.log('chat A:', await A.page.textContent('#hud .chat .log'));
console.log('online HUD A:', await A.page.textContent('#hud .online'));
await browser.close();
