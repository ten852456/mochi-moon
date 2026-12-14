// From the on-chain game back to the server game. Usage: node e2e-chain-switch.mjs <baseUrl> <outDir>   (README.md)
// A player with a server town and a server run in progress (and the old `mochi.serverGame` key of the 2026-12-10
// build) opens the on-chain game with a wallet that connects (a stand-in Phantom; the Solana network is blocked, so
// the chain part stops at its error screen: this checks the switch, not the chain). Then:
// 1. "Play without a wallet" on the wallet screen lands in the server game: the same town and run, nothing of the
//    chain loaded (no wallet code, no Solana requests, no wallet screen), `mochi.chainGame` forgotten;
// 2. a plain /play and a reload stay there; the run in progress is the server run (same id, hero, gold) and the
//    server takes its next fight; the town's resources are the server's;
// 3. the chain game's run never lands in the server game's storage (each game keeps its own run, history, records);
// 4. the settings switch (🔗 → Back to the normal game) does the same, and `?chain=1` opens the chain game again.
// No page errors on the server-game pages.
import { BASE, ok, session, summary } from './lib.mjs';

const VP = { label: 'pc-1280x720', opts: { viewport: { width: 1280, height: 720 } } };
const RUN = 'arena.run.v7';

/** a Phantom stand-in: connects at once to a fixed key, signs nothing (the chain is blocked anyway) */
const PHANTOM = () => {
  const bytes = new Uint8Array(32).map((_, i) => i + 7);
  const key = {
    toBytes: () => bytes.slice(), toBuffer: () => bytes.slice(), toBase58: () => 'E2eWa11et1111111111111111111111111111111111',
    equals: (o) => !!o && typeof o.toBase58 === 'function' && o.toBase58() === key.toBase58(), toString: () => key.toBase58(),
  };
  window.__phConnects = 0;
  const ph = {
    isPhantom: true, publicKey: key, isConnected: false,
    connect: async () => { window.__phConnects++; ph.isConnected = true; return { publicKey: key }; },
    disconnect: async () => { ph.isConnected = false; },
    signTransaction: async () => { throw new Error('e2e wallet: no signing'); },
    signAllTransactions: async () => { throw new Error('e2e wallet: no signing'); },
    signMessage: async () => { throw new Error('e2e wallet: no signing'); },
    on: () => {}, off: () => {}, removeListener: () => {},
  };
  Object.defineProperty(window, 'phantom', { value: { solana: ph }, configurable: true });
  Object.defineProperty(window, 'solana', { value: ph, configurable: true });
};

const s = await session(VP, { keys: { 'mochi.lang': 'en', 'mochi.serverGame': '1' }, locale: 'en-US' });
await s.ctx.addInitScript(PHANTOM);
// the chain's network is out of reach in this check: what matters is that the server game never asks it
const solana = [];
// CHAIN_NET=1 lets the chain game reach Solana devnet (the stand-in wallet then connects; it still cannot sign)
const NET = process.env.CHAIN_NET === '1';
await s.ctx.route(/solana\.com|magicblock\.app|helius|quiknode/, (r) => { solana.push(r.request().url()); return NET ? r.continue() : r.abort(); });
const go = (q) => s.p.goto(BASE + q, { waitUntil: 'load' });
// page errors and console errors, with the page they came from (the chain pages may complain: the network is blocked)
const errs = [];
s.p.on('pageerror', (e) => errs.push({ url: s.p.url(), e: String(e).slice(0, 200) }));
s.p.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push({ url: s.p.url(), e: m.text().slice(0, 200) }); });
const serverErrs = () => errs.filter((x) => !/chain=1/.test(x.url));
const store = () => s.p.evaluate((k) => ({ run: JSON.parse(localStorage.getItem(k) || 'null'), chainRun: localStorage.getItem(k + '.chain'), chainGame: localStorage.getItem('mochi.chainGame'), old: localStorage.getItem('mochi.serverGame'), pid: localStorage.getItem('mochi.pid') }), RUN);
const chainLoaded = () => s.p.evaluate(() => ({ gate: !!document.querySelector('#chain-gate'), on: !!document.querySelector('header .chain-open.on'), chunks: performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/assets\/(chain|web3|townChain|towerChain|runChain|chainUi)[^/]*\.js/.test(n)).length }));
const farm = (pid) => fetch(`${BASE}/api/farm?playerId=${pid}`).then((r) => r.json()).then((f) => f.res ?? f.farm?.res ?? null).catch(() => null);

try {
  // ---- a server player with a run in progress ----
  await go('/play');
  await s.waitView('town', 10000);
  await s.waitFor('.tn-nav', 8000);
  await s.tap('.tn-play[data-a="enterArena"]', 1500);
  await s.waitFor('.pk-card', 6000);
  await s.p.waitForTimeout(900);
  await s.tap('.pk-card', 900);
  await s.tap('.pk-start', 2000);
  ok('server game: a run starts in the shop', await s.waitView('shop', 8000), await s.view());
  const before = await store();
  const res0 = await farm(before.pid);
  ok('server game: the run in progress is saved, nothing of the chain', !!before.run?.id && before.run.phase === 'shop' && !before.chainRun && !before.chainGame, JSON.stringify({ id: before.run?.id, chainGame: before.chainGame }));

  // ---- the on-chain game, wallet connected ----
  await s.p.evaluate(() => localStorage.setItem('arena.chain.login', '1')); // played on chain before: it reconnects
  await go('/play?chain=1');
  await s.p.waitForTimeout(6000);
  const onChain = await chainLoaded();
  const c1 = await store();
  ok('?chain=1: the chain game opens (its wallet code loads, the wallet screen or the 🔗 button is up) and is remembered', onChain.chunks > 0 && (onChain.gate || onChain.on) && c1.chainGame === '1', JSON.stringify({ ...onChain, chainGame: c1.chainGame }));
  // offline (the default) the chain game stops at the network before it asks the wallet; with CHAIN_NET=1 it asks
  if (NET) ok('?chain=1: the wallet was asked to connect', (await s.p.evaluate(() => window.__phConnects)) >= 1);
  ok('?chain=1: the server run is untouched in the server game\'s storage', c1.run?.id === before.run.id && JSON.stringify(c1.run) === JSON.stringify(before.run));
  await s.shot('chain-on');

  // ---- 1. "Play without a wallet" ----
  const free = await s.p.locator('#chain-gate .cg-free').first().isVisible().catch(() => false);
  ok('the wallet screen offers "Play without a wallet"', free);
  if (free) await s.p.locator('#chain-gate .cg-free').first().click();
  else await go('/play?chain=0');
  await s.p.waitForTimeout(3500);
  const n0 = solana.length;
  const off = await chainLoaded();
  const c2 = await store();
  ok('Play without a wallet: the server game, nothing of the chain loaded, the choice forgotten (old key too)', !off.gate && !off.on && off.chunks === 0 && c2.chainGame === null && c2.old === null, JSON.stringify({ ...off, chainGame: c2.chainGame, old: c2.old }));
  ok('Play without a wallet: the wallet is not asked again', (await s.p.evaluate(() => window.__phConnects)) === 0);
  ok('Play without a wallet: the same server town (resources) and player', (await s.p.evaluate(() => localStorage.getItem('mochi.pid'))) === before.pid && JSON.stringify(await farm(before.pid)) === JSON.stringify(res0));
  await s.shot('server-after-switch');

  // ---- 2. a plain /play and a reload stay in the server game ----
  for (const how of ['a plain /play', 'a reload']) {
    if (how === 'a reload') await s.p.reload({ waitUntil: 'load' });
    else await go('/play');
    await s.p.waitForTimeout(3500);
    const v = await chainLoaded();
    ok(`${how}: still the server game (no wallet screen, no wallet code, no Solana request, the wallet not asked)`, !v.gate && !v.on && v.chunks === 0 && solana.length === n0 && (await s.p.evaluate(() => window.__phConnects)) === 0, JSON.stringify({ ...v, solana: solana.length - n0 }));
  }
  const c3 = await store();
  ok('the run in progress is the server run (same id, hero, gold, day)', c3.run?.id === before.run.id && c3.run.hero === before.run.hero && c3.run.gold === before.run.gold && c3.run.day === before.run.day, JSON.stringify({ id: c3.run?.id, hero: c3.run?.hero, gold: c3.run?.gold }));
  await s.waitView('town', 8000);
  await s.tap('.tn-play[data-a="enterArena"]', 1500);
  ok('Play resumes the server run in its shop', await s.waitView('shop', 8000), await s.view());
  if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash', 600);
  const fights = [];
  s.p.on('response', (r) => { if (r.url().endsWith('/api/fight')) fights.push(r.status()); });
  await s.p.evaluate(() => document.querySelector('.shopv [data-a="buy"]:not([disabled])')?.click());
  await s.p.waitForTimeout(600);
  for (let i = 0; i < 4 && (await s.view()) === 'shop'; i++) {
    await s.p.evaluate(() => document.querySelector('[data-a="fight"]')?.click());
    await s.p.waitForTimeout(1500);
  }
  for (let i = 0; i < 20 && !fights.length; i++) await s.p.waitForTimeout(300);
  ok('the server takes the server run\'s fight', fights[0] === 200, JSON.stringify(fights));
  await s.shot('server-fight');

  // ---- 3. each game keeps its own run ----
  await s.p.evaluate(() => localStorage.setItem('arena.run.v7.chain', JSON.stringify({ id: 'chain-run-e2e', hero: 'knight', day: 4, phase: 'shop' })));
  await go('/play');
  await s.p.waitForTimeout(2500);
  const c4 = await store();
  ok('a chain run in the chain game\'s storage never shows in the server game', c4.run?.id === before.run.id, JSON.stringify({ id: c4.run?.id }));

  // ---- 4. the settings switch, and back to the chain ----
  await go('/play?chain=1');
  await s.p.waitForTimeout(5000);
  ok('?chain=1 again: the chain game opens again', (await chainLoaded()).chunks > 0 && (await store()).chainGame === '1');
  // a wallet that is ready has no wallet screen over the header: take it away here (this stand-in wallet stops at it)
  await s.p.evaluate(() => document.querySelector('#chain-gate')?.remove());
  await s.p.waitForTimeout(300);
  // the town has no site header: its gear brings it up (language, sound, settings, 🔗)
  if (!(await s.visible('header .chain-open')) && (await s.visible('[data-a="townSettings"]'))) await s.tap('[data-a="townSettings"]:visible', 700);
  // the settings panel (sound and graphics) has the way back too
  if (await s.visible('header .vol-btn')) {
    await s.tap('header .vol-btn', 700);
    const row = await s.p.locator('.vol-chain-off').first().getAttribute('href').catch(() => null);
    ok('chain game: the settings panel has "Back to playing without a wallet" (?chain=0)', !!row && /chain=0/.test(row), String(row));
    await s.p.keyboard.press('Escape');
    await s.p.waitForTimeout(400);
    if (!(await s.visible('header .chain-open')) && (await s.visible('[data-a="townSettings"]'))) await s.tap('[data-a="townSettings"]:visible', 700);
  }
  const sw = s.p.locator('header .chain-open').first();
  if (await sw.isVisible().catch(() => false)) {
    await sw.click();
    await s.p.waitForTimeout(1200);
    const back = s.p.locator('#chain-set [data-x="off"]').first();
    ok('the 🔗 settings have "Back to the normal game"', await back.isVisible().catch(() => false));
    if (await back.isVisible().catch(() => false)) {
      await back.click();
      await s.p.waitForTimeout(3500);
      const v = await chainLoaded();
      ok('the settings switch lands in the server game, the choice forgotten', !v.gate && !v.on && v.chunks === 0 && (await store()).chainGame === null, JSON.stringify(v));
    }
  } else ok('the 🔗 settings button is in the header (chain game)', false, 'not visible');
  await go('/play');
  await s.p.waitForTimeout(2500);
  ok('then a plain /play is the server game with the same run', !(await chainLoaded()).gate && (await store()).run?.id === before.run.id);
  ok('no page or console errors on the server game\'s pages', serverErrs().length === 0, JSON.stringify(serverErrs().slice(0, 3)));
  // a navigation cancels the page's last beacons and sounds (ERR_ABORTED): not a server failure
  const bad = s.bad.filter((b) => !/solana|magicblock|helius|quiknode/.test(b) && !/ERR_ABORTED/.test(b));
  ok('no failed requests to the game server', bad.length === 0, bad.slice(0, 5).join(' | '));
} catch (e) {
  ok('chain switch ran to the end', false, String(e).slice(0, 300));
  await s.shot('crash');
}
await s.close();
summary('e2e-chain-switch.json');
