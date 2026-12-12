// Round-2 footage: clean, high-resolution in-engine shots (device pixel ratio 2, no upscaling) for the edit.
//
//   npx tsx tools/promo/stage.ts > ~/mochi-promo/v2/staged.json         (fights chosen from the real engine)
//   node tools/promo/record-v2.mjs --serve --staged ~/mochi-promo/v2/staged.json [--views wide,tall] [--scenes replays,tower,town,pick,shop]
//
// views: wide = 1280×720 CSS at 2x (2560×1440: fights and the Tower room are wide, the edit crops and punches in),
//        tall = 540×960 CSS at 2x (1080×1920: screens that are made for an upright phone: town, pick, shop, zone intros).
// scenes:
//   replays  each staged fight on the game's replay screen (its /api/replay answer comes from the staged file), at 1x;
//            marks: ult / ult-foe (a ★ line in the feed), result
//   tower    a practice climb of the local test player's team, at 1x; marks: zone (a zone intro shows), clear (a floor
//            cleared card), end
//   town     the built town (test player, Lv10) without the Today card: a slow look around
//   pick     the hero pick dealing its cards and one opening
//   shop     a day-1 shop: "Pick for me" buys
//   moon     the hero pick's moon: the Arena modes (Sprint / Classic / Ranked)
//   book     the Hero Book (every hero) and one hero's saved build
//   market   the Moon Market (MOON_MARKET=on on the local server only)
//   gear     the Tower window's equipment page (TOWER_GEAR=on on the local server only)
//   gift     Moon Gift: claim the day's gift (the week window opens)
//   event    a Casual shop with the Daily Event chip opened
//   wiki     the wiki's skills and lines page, scrolled
// The server is local (--serve: port 18350, empty temp DATA_DIR, TEST_TOOLS=on, TOWER_GEAR=on, MOON_MARKET=on, random
// ADMIN_TOKEN), stopped at the end.
// Clips: <PROMO_OUT>/v2/rec/<view>/<scene>.mp4 + .json (marks in seconds from the clip start).
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OUT_ROOT, REPO, args, chromePath, loadPlaywright, mkdirp, screencast } from './lib.mjs';

const A = args({ views: 'wide,tall', scenes: 'replays,tower,town,pick,shop', port: '18350', lang: 'th', staged: path.join(OUT_ROOT, 'v2', 'staged.json'), only: '' });
const VIEWS = {
  wide: { viewport: { width: 1280, height: 720 }, dpr: 2, w: 2560, h: 1440, fps: 60, crf: 12 },
  tall: { viewport: { width: 540, height: 960 }, dpr: 2, w: 1080, h: 1920, fps: 60, crf: 12 },
};
const scenes = new Set(A.scenes.split(','));
const staged = fs.existsSync(A.staged) ? JSON.parse(fs.readFileSync(A.staged, 'utf8')) : [];
const { chromium } = await loadPlaywright();
const TOKEN = crypto.randomBytes(24).toString('hex');

let server = null;
let BASE = A.base;
if (A.serve) {
  BASE = `http://localhost:${A.port}`;
  // a server left on the port from an earlier run would answer instead (another admin token: no test player)
  if (await fetch(BASE + '/api/version').then((r) => r.ok, () => false)) throw new Error(`port ${A.port} is already in use: stop that server first`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mochi-promo-data-'));
  server = spawn('npm start', { cwd: REPO, shell: true, env: { ...process.env, PORT: A.port, DATA_DIR: data, TEST_TOOLS: 'on', TOWER_GEAR: 'on', MOON_MARKET: 'on', ADMIN_TOKEN: TOKEN }, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    if (await fetch(BASE + '/api/version').then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
}
const stopServer = () => {
  if (!server) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', String(server.pid)], { stdio: 'ignore' });
  else server.kill('SIGTERM');
  server = null;
};
process.on('exit', stopServer);
process.on('SIGINT', () => process.exit(130));
process.on('uncaughtException', (e) => {
  console.error(e);
  stopServer();
  process.exit(1);
});

async function session(viewName, { testPlayer = true } = {}) {
  const v = VIEWS[viewName];
  const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: v.dpr, isMobile: viewName === 'tall', hasTouch: viewName === 'tall', locale: A.lang === 'th' ? 'th-TH' : 'en-US' });
  const pid = 'promo' + crypto.randomBytes(5).toString('hex');
  const keys = { 'mochi.pid': pid, 'mochi.lang': A.lang, 'mochi.rotateHint': '1', 'mochi.stopHint': '1', 'mm.story.prologue.v1': '1', 'mm.guide.v1': 'done', 'mochi.fb.asked': String(Date.now()), 'mochi.rules': 'classic',
    // one finished run in this browser's history: the town and the hero pick show what a returning player sees
    // (today's Daily Event, the news cards) instead of the first steps only
    'mochi.history.v1': JSON.stringify([{ runId: 'promo-run', hero: 'witch', wins: 6, losses: 2, days: 8, at: Date.now() - 86_400_000 }]) };
  await ctx.addInitScript((kv) => {
    if (sessionStorage.getItem('promo.seeded')) return;
    sessionStorage.setItem('promo.seeded', '1');
    for (const [k, val] of Object.entries(kv)) localStorage.setItem(k, val);
  }, keys);
  // staged fights: the replay answer comes from the staged file (the client simulates it again from the seed)
  await ctx.route('**/api/replay/promo-*', (route) => {
    const id = decodeURIComponent(route.request().url().split('/api/replay/')[1].split('?')[0]);
    const rec = staged.find((r) => r.id === id);
    return rec ? route.fulfill({ json: rec }) : route.fulfill({ status: 404, json: { error: 'not staged' } });
  });
  const p = await ctx.newPage();
  const dir = mkdirp(path.join(OUT_ROOT, 'v2', 'rec', viewName));
  const rec = await screencast(p, dir, v);
  const s = {
    p,
    rec,
    view: () => p.evaluate(() => document.body.dataset.view ?? ''),
    has: async (sel) => (await p.locator(sel).count()) > 0,
    visible: (sel) => p.locator(sel).first().isVisible().catch(() => false),
    async tap(sel, wait = 500) {
      const l = p.locator(sel).first();
      if (!(await l.count())) return false;
      await (viewName === 'tall' ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 })).catch(() => {});
      await p.waitForTimeout(wait);
      return true;
    },
    close: () => browser.close(),
  };
  if (testPlayer) {
    await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
    await p.waitForTimeout(1200);
    const tp = await fetch(BASE + '/api/admin/test-player', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ playerId: pid }) });
    if (!tp.ok) throw new Error(`test player: HTTP ${tp.status}`);
    await p.reload({ waitUntil: 'load' });
    await p.waitForTimeout(2500);
    for (const sel of ['.st-skip', '.gd-skip', '[data-a="townClose"]']) if (await s.visible(sel)) await s.tap(sel, 600);
  }
  return s;
}

/** a watch loop: marks ★ lines (ours = ult, theirs = ult-foe) until the view leaves `view` or the time runs out */
async function watchFight(s, until, ms) {
  let n = 0;
  for (const end = Date.now() + ms; Date.now() < end; await s.p.waitForTimeout(80)) {
    const sides = await s.p.$$eval('#fh-feed li.fi-ult', (ls) => ls.map((l) => (l.querySelector('.who.s0') ? 'ult' : 'ult-foe'))).catch(() => []);
    if (sides.length > n) {
      for (const m of sides.slice(0, sides.length - n).reverse()) s.rec.mark(m);
      n = sides.length;
    }
    if (!(await until())) break;
  }
}

for (const viewName of A.views.split(',')) {
  if (scenes.has('replays')) {
    for (const r of staged) {
      if (A.only && !A.only.split(',').includes(r.id)) continue;
      const s = await session(viewName, { testPlayer: false });
      await s.p.goto(`${BASE}/play?chain=0&replay=${r.id}`, { waitUntil: 'load' });
      await s.p.waitForFunction(() => document.body.dataset.view === 'replay', null, { timeout: 15000 }).catch(() => {});
      await s.rec.start(r.id);
      await watchFight(s, async () => (await s.view()) === 'replay', 60000);
      s.rec.mark('result');
      await s.p.waitForTimeout(2500);
      console.log(viewName, r.id, await s.rec.stop());
      await s.close();
    }
  }

  if (scenes.has('tower')) {
    const s = await session(viewName);
    await s.tap('.tn-n-tower[data-a="goto"], [data-a="goto"][data-i="tower"]', 2000);
    await s.tap('[data-a="towerAuto"]', 900);
    await s.rec.start('tower');
    await s.tap('[data-a="towerClimb"][data-i="practice"]', 300);
    let zone = false;
    let clears = 0;
    for (const end = Date.now() + 150000; Date.now() < end; await s.p.waitForTimeout(100)) {
      const z = await s.has('.st-root.zone');
      if (z && !zone) s.rec.mark('zone');
      zone = z;
      const c = await s.p.locator('text=/ผ่าน F\\d+!|F\\d+ cleared/').count().catch(() => 0);
      if (c > clears) s.rec.mark('clear');
      clears = c;
      if ((await s.view()) !== 'towerClimb' || (await s.visible('.tw-result'))) break;
    }
    s.rec.mark('end');
    await s.p.waitForTimeout(1500);
    console.log(viewName, 'tower', await s.rec.stop());
    await s.close();
  }

  if (viewName !== 'tall') continue;

  if (scenes.has('town')) {
    const s = await session(viewName);
    const hide = await s.p.addStyleTag({ content: '.tn-today{display:none!important}' });
    await s.p.waitForTimeout(1500);
    await s.rec.start('town');
    await s.p.waitForTimeout(3500);
    for (let i = 0; i < 5; i++) await s.tap('[data-zoom="out"]', 500);
    await s.p.waitForTimeout(2500);
    for (let i = 0; i < 5; i++) await s.tap('[data-zoom="in"]', 450);
    await s.p.waitForTimeout(2500);
    console.log(viewName, 'town', await s.rec.stop());
    await hide.evaluate((e) => e.remove());
    await s.close();
  }

  /** one short town-based scene: steps are [selector, wait ms] pairs, recorded from the first step on */
  const townScene = async (name, steps, hold = 2200) => {
    if (!scenes.has(name)) return;
    const s = await session(viewName);
    let started = false;
    for (const [sel, ms, rec] of steps) {
      if (rec && !started) {
        await s.rec.start(name);
        started = true;
      }
      if (sel) await s.tap(sel, ms);
      else await s.p.waitForTimeout(ms);
    }
    if (!started) await s.rec.start(name);
    await s.p.waitForTimeout(hold);
    console.log(viewName, name, await s.rec.stop());
    await s.close();
  };
  await townScene('moon', [['[data-a="enterArena"]', 1800], ['', 300, true], ['[data-a="moonOpen"]', 1500]]);
  await townScene('book', [['', 300, true], ['[data-a="goto"][data-i="hall"]', 1600], ['[data-a="bookView"][data-i="witch"]', 1500]]);
  await townScene('market', [['', 300, true], ['[data-a="goto"][data-i="market"]', 2200]]);
  await townScene('gear', [['[data-a="goto"][data-i="tower"]', 1500], ['', 200, true], ['[data-a="towerTab"][data-i="gear"]', 1500]]);
  await townScene('gift', [['', 500, true], ['[data-a="giftClaim"]', 1800]]);
  await townScene('event', [['', 300, true], ['', 1800], ['[data-a="enterArena"]', 2200], ['.pk-card', 1200], ['.pk-start', 2400], ['.day-splash .ds-card', 900], ['[data-a="eventInfo"]', 1800]]);
  if (scenes.has('wiki')) {
    const s = await session(viewName, { testPlayer: false });
    await s.p.goto(`${BASE}/wiki#skills`, { waitUntil: 'load' });
    await s.p.waitForTimeout(2000);
    await s.rec.start('wiki');
    for (let i = 0; i < 8; i++) {
      await s.p.mouse.wheel(0, 260);
      await s.p.waitForTimeout(350);
    }
    await s.p.waitForTimeout(800);
    console.log(viewName, 'wiki', await s.rec.stop());
    await s.close();
  }

  if (scenes.has('pick') || scenes.has('shop')) {
    const s = await session(viewName);
    if (scenes.has('pick')) await s.rec.start('pick');
    await s.tap('[data-a="enterArena"]', 1200);
    if (!(await s.has('.pk-card'))) await s.tap('.amm-card[data-a="moonPick"][data-i="classic"]', 1600);
    await s.p.locator('.pk-card').first().waitFor({ timeout: 6000 }).catch(() => {});
    await s.p.waitForTimeout(1500);
    await s.tap('.pk-card', 1500);
    if (scenes.has('pick')) console.log(viewName, 'pick', await s.rec.stop());
    await s.tap('.pk-start', 2000);
    if (scenes.has('shop')) {
      if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 600);
      await s.p.waitForTimeout(800);
      await s.rec.start('shop');
      await s.p.waitForTimeout(1200);
      for (let i = 0; i < 3; i++) {
        if (!(await s.tap('[data-a="pickForMe"]:not([disabled])', 1500))) break;
      }
      await s.p.waitForTimeout(1500);
      console.log(viewName, 'shop', await s.rec.stop());
    }
    await s.close();
  }
}
stopServer();
