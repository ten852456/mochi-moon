// Records real gameplay of the server game (/play?chain=0) for promo videos, at 9:16 and/or 4:5.
//
//   node tools/promo/record.mjs --serve [--format 9x16,4x5] [--lang th] [--fights 3,5] [--scenes town,pick,shop,fight]
//   node tools/promo/record.mjs --base http://localhost:18350 ...      (a server you started yourself)
//
// --serve builds nothing: run `npm run build` first. It starts `npm start` on PORT (default 18350) with an empty temp
// DATA_DIR, TEST_TOOLS=on and a random ADMIN_TOKEN (never live or staging data), and stops it at the end.
// The player is a local test player (town at Lv10, every hero) so the town looks built; a run is still a normal run.
// Clips go to <PROMO_OUT>/rec/<format>/<scene>.mp4 with <scene>.json (frame count, length, marks such as "ult").
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FORMATS, OUT_ROOT, REPO, args, chromePath, loadPlaywright, mkdirp, screencast } from './lib.mjs';

const A = args({ format: '9x16', lang: 'th', fights: '3,5', scenes: 'town,pick,shop,fight', port: '18350', hero: '' });
const scenes = new Set(A.scenes.split(','));
const fightDays = A.fights.split(',').map(Number);
const { chromium } = await loadPlaywright();
const TOKEN = process.env.ADMIN_TOKEN || crypto.randomBytes(24).toString('hex');

// ---------- the server ----------
let server = null;
let BASE = A.base;
if (A.serve) {
  BASE = `http://localhost:${A.port}`;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mochi-promo-data-'));
  server = spawn('npm start', { cwd: REPO, shell: true, env: { ...process.env, PORT: A.port, DATA_DIR: data, TEST_TOOLS: 'on', ADMIN_TOKEN: TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 80; i++) {
    if (await fetch(BASE + '/api/version').then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
}
function stopServer() {
  if (!server) return;
  // npm start runs node under a shell: kill the whole tree (Windows) or the group
  if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', String(server.pid)], { stdio: 'ignore' });
  else server.kill('SIGTERM');
  server = null;
}
process.on('exit', stopServer);
process.on('SIGINT', () => process.exit(130));
process.on('uncaughtException', (e) => { console.error(e); stopServer(); process.exit(1); });

// ---------- one format ----------
async function record(fmtName) {
  const fmt = FORMATS[fmtName];
  const dir = mkdirp(path.join(OUT_ROOT, 'rec', fmtName));
  const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: fmt.viewport, deviceScaleFactor: fmt.dpr, isMobile: true, hasTouch: true, locale: A.lang === 'th' ? 'th-TH' : 'en-US' });
  const pid = 'promo' + crypto.randomBytes(5).toString('hex');
  const keys = { 'mochi.pid': pid, 'mochi.lang': A.lang, 'mochi.rotateHint': '1', 'mochi.stopHint': '1', 'mm.story.prologue.v1': '1', 'mm.guide.v1': 'done', 'mochi.fb.asked': String(Date.now()), 'mochi.rules': 'classic' };
  await ctx.addInitScript((kv) => {
    if (sessionStorage.getItem('promo.seeded')) return;
    sessionStorage.setItem('promo.seeded', '1');
    for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
  }, keys);
  const p = await ctx.newPage();
  const rec = await screencast(p, dir, fmt);
  const view = () => p.evaluate(() => document.body.dataset.view ?? '');
  const has = async (sel) => (await p.locator(sel).count()) > 0;
  const tap = async (sel, wait = 500) => {
    const l = p.locator(sel).first();
    if (!(await l.count())) return false;
    await l.tap({ timeout: 4000 }).catch(() => {});
    await p.waitForTimeout(wait);
    return true;
  };
  const waitView = async (v, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await p.waitForTimeout(200)) if ((await view()) === v) return true;
    return false;
  };
  const buyable = '.card.offer:not(.nobuy):not(.poor) button.buy[data-a="buy"]:not([disabled])';
  const dismiss = async () => {
    if (await has('.day-splash')) await tap('.day-splash .ds-card', 500);
    if (await has('.shopv.drawer-open')) await tap('.drawer-x', 400);
    if (await has('.bp-modal')) await tap('[data-a="branchClose"]', 400);
  };
  const runState = () => p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}'));

  // the player: a local test player (built-up town, every hero)
  await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
  await p.waitForTimeout(1500);
  if (A.serve || process.env.ADMIN_TOKEN) {
    const r = await fetch(BASE + '/api/admin/test-player', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ playerId: pid }) });
    console.log(fmtName, 'test player', r.status);
    await p.reload({ waitUntil: 'load' });
  }
  await waitView('town', 10000);
  await p.waitForTimeout(2500);
  // first-visit cards that may cover the town
  for (const sel of ['.st-skip', '.gd-skip', '[data-a="townClose"]', '.wb-close', '.away-x']) if (await p.locator(sel).first().isVisible().catch(() => false)) await tap(sel, 600);

  if (scenes.has('town')) {
    // the map without the Today card over its lower half (a promo shot; everything else is the real screen)
    const hide = await p.addStyleTag({ content: '.tn-today{display:none!important}' });
    await p.waitForTimeout(800);
    await rec.start('town');
    await p.waitForTimeout(1500);
    for (let i = 0; i < 6; i++) await tap('[data-zoom="out"]', 420);
    await p.waitForTimeout(2500);
    for (let i = 0; i < 6; i++) await tap('[data-zoom="in"]', 380);
    await p.waitForTimeout(1500);
    console.log(fmtName, 'town', await rec.stop());
    await hide.evaluate((e) => e.remove());
  }

  // the hero pick → a Classic Casual run
  if (scenes.has('pick')) await rec.start('pick');
  await tap('[data-a="enterArena"]', 1200);
  await waitView('title');
  await p.waitForTimeout(600);
  if (!(await has('.pk-card'))) await tap('.amm-card[data-a="moonPick"][data-i="classic"]', 1600);
  await p.locator('.pk-card').first().waitFor({ timeout: 6000 }).catch(() => {});
  await p.waitForTimeout(900);
  // --hero witch,pyro: the first of these the deal offers, else the first card
  let card = '.pk-card';
  for (const h of A.hero.split(',').filter(Boolean)) {
    if (await has(`.pk-card[data-i="${h}"]`)) {
      card = `.pk-card[data-i="${h}"]`;
      break;
    }
  }
  await tap(card, 1100);
  await tap('.pk-start', 1800);
  await waitView('shop');
  if (scenes.has('pick')) console.log(fmtName, 'pick', await rec.stop());

  let lastDay = 0;
  let shopDone = !scenes.has('shop');
  for (let guard = 0; guard < 90; guard++) {
    const v = await view();
    if (v === 'over') break;
    if (v === 'relic') { await tap('[data-a="relic"][data-i="0"]', 900); continue; }
    if (v === 'lastchance') { await tap('[data-a="lc"][data-i="supply"]', 800); continue; }
    if (v === 'mark') { await tap('[data-a="mark"][data-i="0"]', 700); continue; }
    if (v === 'result') { await tap('[data-a="next"]', 900); continue; }
    if (v === 'fighting') { await tap('[data-a="skip"]', 1000); continue; }
    if (v !== 'shop') { await p.waitForTimeout(600); continue; }
    const st = await runState();
    if (st.day !== lastDay) {
      lastDay = st.day;
      if (!shopDone) await rec.start('shop');
      await dismiss();
      if (!shopDone) await p.waitForTimeout(1500);
      for (let i = 0; i < 6; i++) {
        await dismiss();
        // the game's own "Pick for me" plans better buys than the first card; plain buys when it is not offered
        const pm = p.locator('[data-a="pickForMe"]:not([disabled])').first();
        if (await pm.isVisible().catch(() => false)) {
          await pm.tap({ timeout: 4000 }).catch(() => {});
          await p.waitForTimeout(shopDone ? 500 : 1300);
          continue;
        }
        const b = p.locator(buyable).first();
        if (!(await b.count())) break;
        await b.tap({ timeout: 4000 }).catch(() => {});
        await p.waitForTimeout(shopDone ? 350 : 1300);
      }
      if (!shopDone) {
        await p.waitForTimeout(800);
        console.log(fmtName, 'shop', await rec.stop());
        shopDone = true;
      }
    }
    await dismiss();
    const watch = scenes.has('fight') && fightDays.includes(st.day);
    if (watch) await rec.start(`fight-d${st.day}`);
    await tap('[data-a="fight"]', 600);
    if ((await view()) === 'shop') await tap('[data-a="fight"]', 600);
    if (!(await waitView('fighting', 6000))) continue;
    if (watch) {
      // watch it at 1x; mark each ultimate (a new ★ line in the feed) and the end
      let ults = 0;
      for (const end = Date.now() + 70000; Date.now() < end; await p.waitForTimeout(100)) {
        const sides = await p.$$eval('#fh-feed li.fi-ult', (ls) => ls.map((l) => (l.querySelector('.who.s0') ? 'ult' : 'ult-foe'))).catch(() => []);
        if (sides.length > ults) {
          // the feed shows the newest line first: mark ours as 'ult', the opponent's as 'ult-foe'
          for (const m of sides.slice(0, sides.length - ults).reverse()) rec.mark(m);
          ults = sides.length;
        }
        if ((await view()) !== 'fighting') break;
      }
      rec.mark('result');
      await p.waitForTimeout(2200);
      const won = await has('.mm-result.won, .rc.rc-won');
      const clip = await rec.stop();
      // the player's hero, for its voice lines in the edit
      const meta = clip.replace(/\.mp4$/, '.json');
      fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), hero: st.hero, won }, null, 1));
      console.log(fmtName, `fight day ${st.day}`, clip, `${ults} ults`, won ? 'won' : 'lost');
    } else await tap('[data-a="skip"]', 1200);
    await waitView('result', 6000);
    if (Math.max(...fightDays) <= st.day && shopDone) break;
  }
  await browser.close();
}

try {
  for (const f of A.format.split(',')) await record(f);
} finally {
  stopServer();
}
