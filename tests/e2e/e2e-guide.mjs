// End-to-end check of the guided tutorial and the clickable town map. Usage: node e2e-guide.mjs <baseUrl> <outDir>
// 1. plays the guide end to end (desktop 1280x720 mouse, phone landscape 844x390 touch, phone portrait 390x844 touch),
//    screenshots every step and checks the spotlight, the click blocking, the easy first fight and the "why" step;
// 2. skips it (button on the first card, and Esc from the "? How to play" menu);
// 3. the story before the guide (start card, panels, skip, replay, a zone intro);
// 4. town map: dragging scrolls without selecting, tapping the selected arena enters it.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const OUT = process.argv[3] ?? '.';
fs.mkdirSync(OUT, { recursive: true });
// CHROME_PATH, else the pinned Windows build when it is there, else Playwright's own Chromium (Linux / macOS)
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);
const results = [];
const ok = (name, pass, info = '') => { results.push({ name, pass, info }); console.log(`${pass ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); };

/** every browser opened, closed at the end even when a part crashed (else node never exits) */
const browsers = [];
async function open(ctxOpts, lang = 'th-TH', story = false) {
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  browsers.push(browser);
  const ctx = await browser.newContext({ ...ctxOpts, locale: lang });
  // the post-run rating sheet (feedback.ts) is tested on its own: keep it from covering the screens checked here
  await ctx.addInitScript(() => localStorage.setItem('mochi.fb.asked', String(Date.now())));
  // the story plays before the guide on a first visit: storyFirst() checks it, the guide runs start after it
  if (!story) await ctx.addInitScript(() => localStorage.setItem('mm.story.prologue.v1', '1'));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
  await p.waitForTimeout(1500);
  return { browser, p, errs };
}
/** the help button sits in the header, behind the gear on the town screen and on phones */
async function openHelp(p) {
  const gear = p.locator('[data-a="townSettings"]:visible').first();
  if (!(await p.locator('.tut-open').first().isVisible().catch(() => false)) && (await gear.count())) { await gear.click().catch(() => {}); await p.waitForTimeout(400); }
  await p.locator('.tut-open').first().click({ timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(300);
}
const stepOf = (p) => p.evaluate(() => document.querySelector('.gd-root')?.getAttribute('data-step') ?? null);
const holeBox = (p) => p.locator('.gd-hole').boundingBox();
/** tap/click at a point (touch on phones) */
async function tapAt(p, touch, x, y) {
  if (touch) await p.touchscreen.tap(x, y);
  else await p.mouse.click(x, y);
}
async function waitStep(p, id, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await stepOf(p)) === id) { await p.waitForTimeout(450); return true; }
    await p.waitForTimeout(100);
  }
  return false;
}
/** the bubble must not cover the spotlighted target */
async function bubbleClear(p, retry = 2) {
  const h = await holeBox(p), b = await p.locator('.gd-bubble').boundingBox();
  if (!h || !b || h.width < 4) return true;
  const ix = Math.max(0, Math.min(h.x + h.width, b.x + b.width) - Math.max(h.x, b.x));
  const iy = Math.max(0, Math.min(h.y + h.height, b.y + b.height) - Math.max(h.y, b.y));
  if (ix * iy >= 0.15 * h.width * h.height && retry > 0) { await p.waitForTimeout(500); return bubbleClear(p, retry - 1); } // layout still settling
  if (ix * iy >= 0.15 * h.width * h.height) console.log('   overlap', JSON.stringify({ h, b }));
  return ix * iy < 0.15 * h.width * h.height;
}
/** click the Buy button of the shop card inside the spotlight */
async function buySpotlit(p, touch) {
  const h = await holeBox(p);
  const i = await p.evaluate((h) => {
    const cards = [...document.querySelectorAll('.card.offer')];
    return cards.findIndex((c) => { const r = c.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; return cx > h.x && cx < h.x + h.width && cy > h.y && cy < h.y + h.height; });
  }, h);
  if (i < 0) return null;
  const card = p.locator('.card.offer').nth(i);
  const name = (await card.locator('.offer-name').innerText()).trim();
  const bb = await card.locator('[data-a="buy"]').boundingBox();
  // shop v2: hold to buy (a press of ~0.75s on the price button)
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await p.waitForTimeout(750); await p.mouse.up();
  await p.waitForTimeout(500);
  return name;
}

async function playGuide(label, ctxOpts, lang = 'th-TH') {
  const touch = !!ctxOpts.hasTouch;
  const { browser, p, errs } = await open(ctxOpts, lang);
  const shot = (n) => p.screenshot({ path: path.join(OUT, `guide-${label}-${n}.png`) });
  const t0 = Date.now();
  ok(`${label}: guide is offered on the first visit`, (await stepOf(p)) === 'welcome');
  ok(`${label}: skip button visible on the first card`, await p.locator('.gd-skip').isVisible());
  await shot('1-welcome');
  await p.locator('.gd-next').click();

  ok(`${label}: step town`, await waitStep(p, 'town'));
  await p.waitForTimeout(500); // camera glides to the arena
  await shot('2-town');
  ok(`${label}: town spotlight clear of the bubble`, await bubbleClear(p));
  ok(`${label}: skip button visible (town)`, await p.locator('.gd-skip').isVisible());
  // a click outside the hole does nothing (the rank pill would open the leaderboard)
  const chip = await p.locator('.rk-hudbtn').boundingBox();
  const h1 = await holeBox(p);
  ok(`${label}: the rank pill is there to test the blocking`, !!chip);
  if (chip && !(chip.x > h1.x && chip.x < h1.x + h1.width && chip.y > h1.y && chip.y < h1.y + h1.height)) {
    await tapAt(p, touch, chip.x + chip.width / 2, chip.y + chip.height / 2);
    await p.waitForTimeout(400);
    ok(`${label}: clicks outside the spotlight are blocked`, (await p.evaluate(() => document.body.dataset.view)) === 'town');
  }
  {
    const h = await holeBox(p);
    // the arena building's lower part (the hole may also hold the Enter bubble above it)
    await tapAt(p, touch, h.x + h.width / 2, h.y + h.height * 0.72);
  }
  ok(`${label}: tapping the spotlit arena opens the hero pick`, await waitStep(p, 'hero'));
  await shot('3-hero');
  ok(`${label}: hero spotlight clear of the bubble`, await bubbleClear(p));
  {
    // card hero select: tap a card (it flips open, the guide moves its spotlight to the card + Start), then Start
    await p.waitForTimeout(1300); // the cards are dealt in
    const card = p.locator('.pk-card').first();
    const c = await card.boundingBox();
    await tapAt(p, touch, c.x + c.width / 2, c.y + c.height / 2);
    await p.waitForTimeout(900);
    const moved = await p.evaluate(() => { const v = document.querySelector('.pickv'); return v ? `${v.scrollLeft},${v.scrollTop}` : 'no hero select'; });
    ok(`${label}: the guide does not scroll the hero select`, moved === '0,0', moved);
    const b = await p.locator('.pk-start').boundingBox();
    await tapAt(p, touch, b.x + b.width / 2, b.y + b.height / 2);
  }
  ok(`${label}: step buy1 (shop)`, await waitStep(p, 'buy1'));
  await shot('4-buy1');
  ok(`${label}: buy1 spotlight clear of the bubble`, await bubbleClear(p));
  const n1 = await buySpotlit(p, touch);
  ok(`${label}: bought the first spotlit skill`, !!n1 && (await p.locator('.skillrow[data-i]').count()) === 1, n1 ?? '');
  ok(`${label}: step buy2`, await waitStep(p, 'buy2'));
  await shot('5-buy2');
  ok(`${label}: buy2 spotlight clear of the bubble`, await bubbleClear(p));
  const title2 = await p.locator('.gd-title').innerText().catch(() => '');
  ok(`${label}: second skill is a chain partner`, /🔗|ต่อโซ่|chains/.test(title2), title2);
  const n2 = await buySpotlit(p, touch);
  ok(`${label}: bought the second skill`, !!n2 && (await p.locator('.skillrow[data-i]').count()) === 2, n2 ?? '');
  ok(`${label}: step chain`, await waitStep(p, 'chain'));
  await shot('6-chain');
  const active = await p.evaluate(() => document.querySelectorAll('.cgap.on').length);
  ok(`${label}: the two skills form an active chain`, active >= 1, `${active} chain links`);
  ok(`${label}: chain step points at the chain picture (one short line)`, await (async () => { const t = await p.locator('.gd-text').innerText(); return /ตามรูป|in the picture/.test(t) && t.length < 80; })());
  await p.locator('.gd-next').click();
  ok(`${label}: step fight`, await waitStep(p, 'fight'));
  await shot('7-fight');
  ok(`${label}: fight spotlight clear of the bubble`, await bubbleClear(p));
  {
    const b = await p.locator('[data-a="fight"]').boundingBox();
    const resp = p.waitForResponse((r) => r.url().includes('/api/fight'));
    await tapAt(p, touch, b.x + b.width / 2, b.y + b.height / 2);
    const j = await (await resp).json();
    ok(`${label}: first fight is the server's tutorial fight vs an easy AI`, j.tutorial === true && j.opponent?.ai && j.opponent?.tier === 'easy', j.opponent ? `${j.opponent.name} · ${j.opponent.build.skills.length} skill(s) · won ${j.won} · ${(j.result?.ticks ?? 0) / 10}s` : `server said: ${j.error ?? JSON.stringify(j).slice(0, 120)}`);
    ok(`${label}: first fight is a win`, j.won === true);
  }
  ok(`${label}: step watch (passive)`, await waitStep(p, 'watch'));
  await p.waitForTimeout(1200);
  await shot('8-watch');
  ok(`${label}: watching the fight is not dimmed`, await p.evaluate(() => document.querySelector('.gd-root')?.classList.contains('passive')));
  const fightStart = Date.now();
  ok(`${label}: step why (result)`, await waitStep(p, 'why', 90000), `fight played ${((Date.now() - fightStart) / 1000).toFixed(1)}s at 1x`);
  await p.waitForTimeout(600);
  await shot('9-why');
  ok(`${label}: why-you-won spotlight is the explanation`, await p.evaluate(() => {
    const h = document.querySelector('.gd-hole')?.getBoundingClientRect(); const x = document.querySelector('.xv-callout')?.getBoundingClientRect();
    return !!h && !!x && Math.abs(h.top - (x.top - 6)) < 30;
  }));
  await p.locator('.gd-next').click();
  ok(`${label}: step done`, await waitStep(p, 'done'));
  await shot('10-done');
  await p.locator('.gd-next').click();
  await p.waitForTimeout(400);
  ok(`${label}: guide closes at the end`, !(await p.locator('.gd-root').count()));
  ok(`${label}: guide remembered as done`, (await p.evaluate(() => localStorage.getItem('mm.guide.v1'))) === 'done');
  ok(`${label}: whole guide took < 2 min`, Date.now() - t0 < 120000, `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  ok(`${label}: no horizontal scroll`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await p.reload({ waitUntil: 'load' }); await p.waitForTimeout(1300);
  ok(`${label}: guide not offered again after finishing`, !(await p.locator('.gd-root').count()));
  ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}

async function skipGuide(label, ctxOpts) {
  const { browser, p, errs } = await open(ctxOpts);
  ok(`${label}: guide offered`, (await stepOf(p)) === 'welcome');
  await p.locator('.gd-skip').click();
  await p.waitForTimeout(300);
  ok(`${label}: skip button closes the guide`, !(await p.locator('.gd-root').count()));
  ok(`${label}: skip remembered`, (await p.evaluate(() => localStorage.getItem('mm.guide.v1'))) === 'skipped');
  await p.reload({ waitUntil: 'load' }); await p.waitForTimeout(1300);
  ok(`${label}: not offered again after skipping`, !(await p.locator('.gd-root').count()));
  // replay from the header "?" button: the menu has the guide and the slides
  await openHelp(p);
  ok(`${label}: "? How to play" offers the guide and the rules`, (await p.locator('.gd-help [data-h="guide"]').count()) === 1 && (await p.locator('.gd-help [data-h="slides"]').count()) === 1);
  await p.locator('.gd-help [data-h="slides"]').click(); await p.waitForTimeout(300);
  ok(`${label}: the rule slides still open`, await p.locator('.tut-x').isVisible());
  await p.locator('.tut-x').click(); await p.waitForTimeout(200);
  await openHelp(p);
  await p.locator('.gd-help [data-h="guide"]').click(); await p.waitForTimeout(300);
  await p.locator('.gd-next').click();
  ok(`${label}: replayed guide reaches the town step`, await waitStep(p, 'town'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  ok(`${label}: Esc skips the guide`, !(await p.locator('.gd-root').count()));
  ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}

/** The story (features/story) on a first visit: the start card, panels that move on by tap / key, Skip → the guide;
 *  replay from "? How to play", and a zone intro (Tower) replayed from there once seen. */
async function storyFirst(label, ctxOpts, lang = 'th-TH') {
  const { browser, p, errs } = await open(ctxOpts, lang, true);
  const shot = (n) => p.screenshot({ path: path.join(OUT, `story-${label}-${n}.png`) });
  const dot = () => p.evaluate(() => [...document.querySelectorAll('.st-dots i')].findIndex((d) => d.classList.contains('on')));
  const noScroll = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1);
  ok(`${label}: the story start card shows first`, await p.locator('.st-start').isVisible());
  ok(`${label}: the guide waits for the story`, !(await p.locator('.gd-root').count()));
  await shot('0-start');
  await p.locator('.st-start [data-s="go"]').click();
  await p.waitForTimeout(1800);
  ok(`${label}: panel 1 shows with a subtitle`, (await dot()) === 0 && (await p.locator('.st-sub p').innerText()).length > 10);
  ok(`${label}: panel 1 image loaded`, await p.evaluate(() => [...document.querySelectorAll('.st-layer.on img')].some((i) => i.complete && i.naturalWidth > 0)));
  ok(`${label}: no page scroll during the story`, await noScroll());
  await shot('1-panel');
  await p.locator('.st-stage').click({ position: { x: 40, y: 120 } });
  await p.waitForTimeout(1200);
  ok(`${label}: a tap moves to panel 2`, (await dot()) === 1);
  await p.keyboard.press('Space');
  await p.waitForTimeout(1500);
  ok(`${label}: Space moves to panel 3`, (await dot()) === 2);
  await shot('3-panel');
  for (let k = 0; k < 3; k++) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(500); }
  await p.waitForTimeout(1200);
  await shot('6-panel');
  await p.locator('.st-skip').click();
  await p.waitForTimeout(800);
  ok(`${label}: Skip closes the story`, !(await p.locator('.st-root').count()));
  ok(`${label}: the guide follows the story`, await waitStep(p, 'welcome', 3000));
  ok(`${label}: the story is remembered`, (await p.evaluate(() => localStorage.getItem('mm.story.prologue.v1'))) === '1');
  await p.locator('.gd-skip').click(); await p.waitForTimeout(300);
  // a zone the player reached: replay it from the help menu
  await p.evaluate(() => localStorage.setItem('mm.story.zones.v1', JSON.stringify(['garden', 'summit'])));
  await openHelp(p);
  ok(`${label}: "? How to play" offers the story and the reached zones`, (await p.locator('.gd-help [data-h="story"]').count()) === 1 && (await p.locator('.gd-help [data-h="zone"]').count()) === 2);
  await p.locator('.gd-help [data-h="zone"][data-z="summit"]').click();
  await p.waitForTimeout(2200);
  ok(`${label}: the zone intro shows its name and boss`, (await p.locator('.st-root.zone .st-zname').count()) === 1 && /F20/.test(await p.locator('.st-boss').innerText()));
  ok(`${label}: no page scroll during the zone intro`, await noScroll());
  await shot('zone-summit');
  await p.keyboard.press('Escape'); await p.waitForTimeout(700);
  ok(`${label}: Esc closes the zone intro`, !(await p.locator('.st-root').count()));
  await openHelp(p);
  await p.locator('.gd-help [data-h="story"]').click(); await p.waitForTimeout(1500);
  ok(`${label}: the story replays (no start card)`, (await p.locator('.st-root').count()) === 1 && !(await p.locator('.st-start').count()));
  await p.keyboard.press('Escape'); await p.waitForTimeout(700);
  ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}

async function townMap(label, ctxOpts) {
  const touch = !!ctxOpts.hasTouch;
  const { browser, p, errs } = await open(ctxOpts);
  await p.locator('.gd-skip').click(); await p.waitForTimeout(300);
  const canvas = async () => p.locator('#stage canvas').boundingBox();
  const view = () => p.evaluate(() => document.body.dataset.view);
  const selected = () => p.locator('.town-modal .town-box[data-b]').getAttribute('data-b', { timeout: 500 }).catch(() => null);
  const closeBox = async () => { await p.locator('.town-box-h [data-a="townClose"]').first().click({ timeout: 2000 }).catch(() => {}); await p.waitForTimeout(500); };
  // a building's window, opened by the same action as the first-steps card's buttons, closes with its ✕
  await p.evaluate(() => {
    const b = document.createElement('button');
    b.dataset.a = 'goto';
    b.dataset.i = 'hall';
    b.hidden = true;
    document.querySelector('#panel')?.appendChild(b);
    b.click();
  });
  await p.waitForTimeout(1000);
  ok(`${label}: a building's window opens (Hero Hall)`, (await selected()) === 'hall');
  await p.screenshot({ path: path.join(OUT, `town-${label}-building.png`) });
  await closeBox();
  ok(`${label}: the building window closes with its ✕`, (await p.locator('.town-modal').count()) === 0);
  // a drag scrolls the town and does not count as a tap
  let c = await canvas();
  const y = c.y + c.height * 0.6;
  if (touch) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x + c.width * 0.7, y }] });
    for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c.x + c.width * (0.7 - 0.04 * k), y }] }); await p.waitForTimeout(25); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await p.mouse.move(c.x + c.width * 0.7, y); await p.mouse.down(); await p.mouse.move(c.x + c.width * 0.3, y, { steps: 10 }); await p.mouse.up();
  }
  await p.waitForTimeout(600);
  ok(`${label}: dragging the town does not open a building or leave the town`, (await view()) === 'town' && (await p.locator('.town-modal').count()) === 0);
  // taps down the middle of the map: a building opens its window, the arena enters the hero pick
  let opened = null;
  let entered = false;
  c = await canvas();
  // a grid of taps (cards and bars cover parts of the map): only points on the map canvas itself are tapped
  const onMap = (x, y) => p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y]);
  for (const fx of [0.5, 0.35, 0.65]) {
    for (let fy = 0.3; fy <= 0.9 && !(entered && opened); fy += 0.05) {
      const x = c.x + c.width * fx;
      const yy = c.y + c.height * fy;
      if (!(await onMap(x, yy))) continue;
      await tapAt(p, touch, x, yy);
      await p.waitForTimeout(900);
      if ((await view()) === 'title') {
        entered = true;
        // back to the town (the hero pick's back button) to keep looking for a building window
        if (!opened) { await p.locator('.pk-top [data-a="town"], [data-a="town"]').first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1500); c = await canvas(); }
        continue;
      }
      const b = await selected();
      if (b) { opened ??= b; if (b === 'arena') { await tapAt(p, touch, x, yy); await p.waitForTimeout(900); if ((await view()) === 'title') entered = true; } else await closeBox(); }
    }
  }
  ok(`${label}: tapping a building on the map opens its window`, !!opened, String(opened));
  ok(`${label}: tapping the arena on the map enters the hero pick`, entered, String(await view()));
  ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}

const PC = { viewport: { width: 1280, height: 720 } };
const LAND = { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true };
const PORT = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const runs = [
  ['guide-pc', () => playGuide('pc-1280x720', PC)],
  ['guide-land', () => playGuide('phone-landscape-844x390', LAND)],
  ['guide-port', () => playGuide('phone-portrait-390x844', PORT)],
  ['guide-en', () => playGuide('pc-en', PC, 'en-US')],
  ['skip-pc', () => skipGuide('skip-pc', PC)],
  ['skip-phone', () => skipGuide('skip-phone', LAND)],
  ['story-pc', () => storyFirst('pc-1280x720', PC)],
  ['story-land', () => storyFirst('phone-landscape-844x390', LAND)],
  ['story-port', () => storyFirst('phone-portrait-390x844', PORT, 'en-US')],
  ['town-pc', () => townMap('pc', PC)],
  ['town-phone', () => townMap('phone', LAND)],
];
for (const [k, f] of runs) {
  if (only && !only.test(k)) continue;
  try { await f(); } catch (e) { ok(`${k}: finished without a crash`, false, String(e).slice(0, 200)); }
  // a part that crashed left its browser open: close them all before the next part
  while (browsers.length) await browsers.pop().close().catch(() => {});
}
const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(OUT, 'e2e-guide.json'), JSON.stringify(results, null, 1));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED:\n' + failed.map((f) => `  ${f.name} — ${f.info}`).join('\n')); process.exitCode = 1; }
