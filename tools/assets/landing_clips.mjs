// Records short clips of the real game for the landing page, from a LOCAL server with its own data folder (never live
// or staging: it makes players and grants test items). Needs a scratch Playwright (tests/e2e/README.md) and ffmpeg.
//   PORT=18290 DATA_DIR=<dir> ADMIN_TOKEN=<32+ characters> npm start
//   node landing_clips.mjs http://localhost:18290 <token> <out dir> <en|th> [town,shop,fight,tower,reward]
// Each clip: CDP screencast frames with their real times, then a VP9 webm (no sound) and a webp poster of the same clip.
// The town clip and the Tower clip use the player `clip-town`, prepared in the data folder before the server starts.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [URL_ARG, TOKEN, OUT, LANG = 'en', ONLY] = process.argv.slice(2);
const url = new URL(URL_ARG);
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.username || url.password) throw new Error('local server only');
const BASE = url.origin; // the admin token only ever goes to this machine
fs.mkdirSync(OUT, { recursive: true });
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);
const want = (n) => !ONLY || ONLY.split(',').includes(n);
const pid = 'clip-' + Math.random().toString(36).slice(2, 10);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--force-color-profile=srgb'] });
const ctx = await browser.newContext({ viewport: { width: 1120, height: 630 }, locale: LANG === 'th' ? 'th-TH' : 'en-US' });
await ctx.addInitScript((kv) => {
  if (sessionStorage.getItem('clip')) return;
  sessionStorage.setItem('clip', '1');
  for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
}, {
  'mochi.fb.asked': String(Date.now()), 'mochi.rotateHint': '1', 'mm.story.prologue.v1': '1', 'mm.guide.v1': 'done',
  'mochi.lang': LANG, 'mochi.pid': pid, 'mochi.speed': '1',
  'mm.story.zones.v1': JSON.stringify(['garden', 'gate', 'lanterns', 'summit']),
});
const p = await ctx.newPage();
p.on('pageerror', (e) => console.log('page error', String(e).slice(0, 160)));
const cdp = await ctx.newCDPSession(p);
const wait = (ms) => p.waitForTimeout(ms);
const has = async (s) => (await p.locator(s).count()) > 0;
const view = () => p.evaluate(() => document.body.dataset.view ?? '');
const tap = async (s, ms = 500) => {
  const l = p.locator(s).first();
  if (!(await l.count())) return false;
  await l.click({ timeout: 3000, force: true }).catch(() => {});
  await wait(ms);
  return true;
};
const waitView = async (v, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await view()) === v) return true;
    await wait(150);
  }
  return false;
};

let frames = null;
cdp.on('Page.screencastFrame', (e) => {
  if (frames) frames.push([e.metadata.timestamp, Buffer.from(e.data, 'base64')]);
  cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
});
const start = async () => {
  frames = [];
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 2 });
};
/** stop, keep the span [from, from + secs] of the recording, encode it */
async function save(name, { from = 0, secs = 6, poster = 0.5, crop = '' } = {}) {
  await cdp.send('Page.stopScreencast');
  const all = frames;
  frames = null;
  const t0 = all[0][0] + from;
  const keep = all.filter(([t]) => t >= t0 && t <= t0 + secs);
  const dir = path.join(OUT, `_${name}-${LANG}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  const rows = keep.map(([t, b], i) => {
    fs.writeFileSync(path.join(dir, `${i}.jpg`), b);
    return `file ${i}.jpg\nduration ${Math.max(0.01, (keep[i + 1]?.[0] ?? t + 0.05) - t).toFixed(4)}`;
  });
  fs.writeFileSync(path.join(dir, 'list.txt'), rows.join('\n') + '\n');
  const crf = name === 'fight' || name === 'tower' ? '48' : '41'; // the busiest clips are the biggest
  const webm = path.join(OUT, `${name}-${LANG}.webm`);
  const webp = path.join(OUT, `${name}-${LANG}.webp`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `${crop}fps=20,scale=768:432:flags=lanczos`, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', crf, '-row-mt', '1', '-deadline', 'good', '-cpu-used', '1', '-g', '200', '-pix_fmt', 'yuv420p', '-an', webm]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, `${Math.floor(keep.length * poster)}.jpg`), '-vf', `${crop}scale=768:432:flags=lanczos`, '-c:v', 'libwebp', '-quality', '72', webp]);
  const kb = (f) => Math.round(fs.statSync(f).size / 1024);
  console.log(`${name} ${LANG}: ${keep.length} of ${all.length} frames, webm ${kb(webm)} KB, poster ${kb(webp)} KB`);
}
const grant = (grants) =>
  fetch(BASE + '/api/admin/vault/grant', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN },
    body: JSON.stringify({ playerId: 'clip-town', grants }),
  }).then((r) => r.json());
const as = async (id) => {
  await p.evaluate((x) => localStorage.setItem('mochi.pid', x), id);
  await p.reload({ waitUntil: 'load' });
  await wait(4500);
};

await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
await wait(2500);

if (want('town')) {
  await as('clip-town');
  // the side cards fold away on small screens; here they are put aside so the town itself fills the clip
  await p.addStyleTag({ content: '.tn-today, .tn-idle, .tn-fold { opacity: 0 !important }' });
  await start();
  await wait(1500);
  await p.evaluate(() => [...document.querySelectorAll('.tn-today button')].find((b) => /Collect all|เก็บทั้งหมด/.test(b.textContent))?.click());
  await wait(6000);
  await p.screenshot({ path: path.join(OUT, `_town-${LANG}.png`) });
  await save('town', { from: 0.3, secs: 6.5 });
  await as(pid);
}

// owned skills first (upgrades), then new ones; a card with two paths opens the branch picker: take the first path
const CARD = '.card.offer:not(.nobuy):not(.poor)';
async function shopDay(slow, max = 8) {
  if (await has('.day-splash')) await tap('.day-splash .ds-card', 400);
  for (let i = 0; i < max; i++) {
    const up = `${CARD} button.buy[data-a="branchOpen"]:not([disabled])`;
    const buy = `${CARD}.can-up button.buy[data-a="buy"]:not([disabled]), ${CARD} button.buy[data-a="buy"]:not([disabled])`;
    if (await has(up)) {
      await tap(up, slow ? 1100 : 350);
      if (!(await tap('.bp-modal [data-a="buyBranch"], .bp-modal button[data-v]', slow ? 900 : 350))) await tap('[data-a="branchClose"]', 300);
      if (await has('.bp-modal')) await tap('[data-a="branchClose"]', 300);
    } else if (!(await tap(buy, slow ? 900 : 350))) break;
  }
}
/** one casual run; the shop clip is its day 2, the fight clip is a later fight, the reward clip is its end (3+ wins) */
async function playRun(rec) {
  await p.evaluate(() => localStorage.removeItem('arena.run.v7'));
  await p.reload({ waitUntil: 'load' });
  await wait(3500);
  await tap('.tn-play[data-a="enterArena"]', 1500);
  await wait(800);
  await tap('.pk-card', 800);
  await tap('.pk-start', 2200);
  for (let g = 0; g < 160; g++) {
    const v = await view();
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}'));
    if (v === 'over') return st.wins ?? 0;
    if (v === 'relic') await tap('[data-a="relic"][data-i="0"]', 700);
    else if (v === 'lastchance') await tap('[data-a="lc"][data-i="supply"]', 700);
    else if (v === 'mark') await tap('[data-a="mark"][data-i="0"]', 600);
    else if (v === 'shop') {
      if (rec.reward && st.wins >= 3) {
        // enough wins for a Seal: stop here and record the end page as it plays
        if (await has('.day-splash')) await tap('.day-splash .ds-card', 400);
        await tap('.concede-btn[data-a="concede"], [data-a="concede"]', 600);
        await start();
        await tap('[data-a="concedeYes"]', 11000);
        await save('reward', { from: 0.6, secs: 8, poster: 0.85 });
        rec.reward = false;
        return st.wins;
      }
      if (rec.shop && st.day === 2) {
        rec.shop = false;
        if (await has('.day-splash')) await tap('.day-splash .ds-card', 700);
        await wait(500);
        await start();
        await wait(600);
        await shopDay(true, 3);
        await tap('[data-a="reroll"]', 1300);
        await shopDay(true, 2);
        await wait(700);
        await save('shop', { secs: 8, poster: 0.5 });
      } else await shopDay(false);
      await tap('[data-a="fight"]', 500);
      if ((await view()) === 'shop') await tap('[data-a="fight"]', 500);
      await waitView('fighting', 5000);
      if (rec.fight && st.day >= 5) {
        rec.fight = false;
        await wait(2500);
        await start();
        await wait(11000);
        await save('fight', { from: 2.5, secs: 7, poster: 0.6, crop: 'crop=1112:530:4:2,' });
      }
      await tap('[data-a="skip"]', 1000);
      await waitView('result', 6000);
      await tap('[data-a="next"]', 800);
    } else if (v === 'fighting') await tap('[data-a="skip"]', 900);
    else if (v === 'result') await tap('[data-a="next"]', 800);
    else await wait(500);
  }
  return 0;
}
if (['shop', 'fight', 'reward'].some(want)) {
  const rec = { shop: want('shop'), fight: want('fight'), reward: want('reward') };
  for (let i = 0; i < 6 && (rec.shop || rec.fight || rec.reward); i++) console.log('run', i + 1, 'wins', await playRun(rec));
}

if (want('tower')) {
  const g = await grant(['knight', 'pyro', 'berserker'].map((hero, i) => ({ kind: 'save', hero, seed: 7 + i })));
  console.log('grant', JSON.stringify(g).slice(0, 120));
  await as('clip-town');
  await tap('.tn-n-tower[data-a="goto"]', 2500);
  await tap('[data-a="towerAuto"]', 800);
  await p.screenshot({ path: path.join(OUT, `_tower-a-${LANG}.png`) });
  await tap('[data-a="towerClimb"][data-i="practice"]', 3500);
  // skip to the end of the climb, then watch the Gate Golem's floor (F10) from the tower view
  for (let i = 0; i < 40 && (await tap('[data-a="tcSkip"]', 700)); i++);
  await wait(1500);
  await p.screenshot({ path: path.join(OUT, `_tower-a-${LANG}.png`) });
  await p.mouse.click(371, 426);
  await wait(1200);
  await start();
  await wait(16000);
  await p.screenshot({ path: path.join(OUT, `_tower-b-${LANG}.png`) });
  await save('tower', { from: 3, secs: 8, poster: 0.6, crop: 'crop=732:412:4:150,' });
}
await browser.close();
