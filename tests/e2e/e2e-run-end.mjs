// End-of-run screen checks + screenshots (win and loss, TH and EN, 1280x720 / 844x390 / 390x844).
// A real run is started through the UI, then its saved state is turned into a finished run and the page reloaded
// (the town's arena card then offers the finished run's results). The stardust reward call is answered by a stub so the reveal has numbers.
// Usage: node e2e-re-end.mjs <baseUrl> <outDir>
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

const VIEWS = {
  pc: { viewport: { width: 1280, height: 720 } },
  phoneL: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  phoneP: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

/** Start a run through the UI, then rewrite it as finished (won 10–2, or lost 7–5 with a close last fight). */
async function finishedRun(p, won, lang) {
  const tap = async (sel, wait = 600) => { const l = p.locator(sel).first(); if (await l.count()) { await l.click({ timeout: 4000 }).catch(() => {}); await p.waitForTimeout(wait); return true; } return false; };
  await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
  await p.waitForTimeout(1300);
  await tap('.gd-skip');
  if (lang === 'en') {
    // the language switch is in the header, behind the town's gear
    if (!(await p.locator('header [data-lang="en"]').isVisible().catch(() => false))) await tap('[data-a="townSettings"]:visible', 400);
    await tap('header [data-lang="en"]', 400);
  }
  await p.waitForSelector('.tn-play[data-a="enterArena"]', { timeout: 8000 }).catch(() => {});
  await tap('.tn-play[data-a="enterArena"]', 900);
  await p.waitForSelector('.pk-card', { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(900); // the cards are dealt
  await tap('.pk-card', 900); // open a hero card (it flips, the hero steps onto the platform)
  await tap('.pk-start', 900);
  await p.waitForFunction(() => !!localStorage.getItem('arena.run.v7'), null, { timeout: 8000 }).catch(() => {});
  await p.evaluate(({ won }) => {
    const k = 'arena.run.v7';
    const r = JSON.parse(localStorage.getItem(k));
    const res = won ? [1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1] : [1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 0, 0];
    r.log = res.map((w, i) => ({ day: i + 1, won: !!w, opp: w ? `Mochi-${4100 + i}` : `Mochi-${5200 + i}`, ai: false }));
    r.wins = res.filter(Boolean).length; r.losses = res.length - r.wins; r.day = res.length;
    r.phase = won ? 'won' : 'dead'; r.hp = won ? 9 : 0; r.ghost = !won; r.rating = won ? 1342 : 1188;
    localStorage.setItem(k, JSON.stringify(r));
    const notes = r.log.map((l) => ({ day: l.day, won: l.won, opp: l.opp, close: l.day === 12, score: l.day, text: `วันที่ ${l.day}`, textEn: `Day ${l.day}`, hit: 40 + l.day * 7 }));
    const last = notes.at(-1);
    if (!won) Object.assign(last, {
      why: 'โล่ของ Mochi-5211 กันดาเมจคุณไป 212 (41%)', whyEn: 'The shield of Mochi-5211 blocked 212 of your damage (41%)',
      tip: 'ใช้ skill ที่ทะลุโล่ หรือ ตีทีเดียวแรง', tipEn: 'use a shield-piercing skill, or one big hit',
    });
    localStorage.setItem(`mochi.fights.${r.id}`, JSON.stringify(notes));
    // an earlier run on this device: best 5 wins, so 7 is a new best
    localStorage.setItem('mochi.records.v1', JSON.stringify({ runs: 3, bestWins: 5, bestStreak: 3, bigHit: 90, crowns: 0, flawless: 0, heroes: [r.hero], crowned: [] }));
  }, { won });
  await p.route('**/api/run/finish', async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    const stardust = won ? 160 : 80;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ already: false, reward: { stardust }, player: { stardust: 170 + stardust, runs: 4, best: { wins: won ? 10 : 7 } } }) });
  });
  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(1200);
  // a reload lands in the town; Play opens the finished run's results (like it opens a run in progress)
  await tap('.tn-play[data-a="enterArena"]', 0);
  await p.waitForSelector('.re-wrap', { timeout: 8000 }).catch(() => {});
  return (await p.evaluate(() => document.body.dataset.view)) === 'over';
}

async function scenario(view, lang, won, opts = {}) {
  const label = `${won ? 'win' : 'loss'}-${lang}-${view}${opts.reduced ? '-reduced' : ''}`;
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  const ctx = await browser.newContext({ ...VIEWS[view], locale: 'th-TH', ...(opts.reduced ? { reducedMotion: 'reduce' } : {}) });
  // the post-run rating sheet would cover the run-end screen: only the `ask` scenario lets it show
  if (!opts.ask) await ctx.addInitScript(() => localStorage.setItem('mochi.fb.asked', String(Date.now())));
  await ctx.addInitScript(() => localStorage.setItem('mm.story.prologue.v1', '1')); // the story plays before the guide (e2e-guide.mjs)
  // the 10-win Classic run these checks were written for (a player who has not chosen starts a 5-win Sprint)
  await ctx.addInitScript(() => { if (!localStorage.getItem('mochi.rules')) localStorage.setItem('mochi.rules', 'classic'); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  const has = async (sel) => (await p.locator(sel).count()) > 0;
  const text = async () => (await p.locator('#panel').innerText().catch(() => '')).replace(/\s+/g, ' ');
  const shot = (n) => p.screenshot({ path: path.join(OUT, `${label}-${n}.png`) });
  const viaTown = await finishedRun(p, won, lang);
  ok(`${label}: after a reload Play opens the last run's results`, viaTown);
  ok(`${label}: end screen opens for a finished run`, await has('.re-wrap'));
  if (opts.ask) {
    // the rating sheet pops up by itself once the reveal has played
    await p.waitForSelector('.fb-sheet', { timeout: 15000 }).catch(() => {});
    ok(`${label}: the "how was this run?" sheet pops up after the run`, await has('.fb-sheet .fb-star'));
    ok(`${label}: it waits for the reveal to finish`, !(await has('.re-wrap.re-on')));
    await shot('rating');
    const off = await p.$$eval('.fb-sheet .fb-star', (bs) => bs.map((b) => {
      const r = b.getBoundingClientRect(), s = b.querySelector('svg').getBoundingClientRect();
      return Math.max(Math.abs(r.x + r.width / 2 - (s.x + s.width / 2)), Math.abs(r.y + r.height / 2 - (s.y + s.height / 2)));
    }));
    ok(`${label}: every star sits in the middle of its button`, off.length === 5 && off.every((d) => d <= 1), off.map((d) => d.toFixed(1)).join(','));
    const tops = await p.$$eval('.fb-sheet .fb-star', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    ok(`${label}: the five stars line up`, new Set(tops).size === 1, tops.join(','));
    const ctxLine = (await p.locator('.fb-sheet .fb-ctx').first().textContent().catch(() => '')) ?? '';
    ok(`${label}: the sheet names the screen in words, not its id`, /run end|จบรอบ/.test(ctxLine) && !/run_end/.test(ctxLine), ctxLine);
    let sent = null;
    p.on('request', (r) => { if (r.url().endsWith('/api/feedback')) sent = r.postDataJSON(); });
    await p.locator('.fb-sheet .fb-star[data-n="4"]').click();
    await p.locator('.fb-sheet .fb-send').click();
    await p.waitForTimeout(800);
    ok(`${label}: one star + Send posts the rating with the run`, sent?.rating === 4 && sent?.screen === 'run_end' && !!sent?.runId, JSON.stringify(sent));
    await p.waitForTimeout(1200);
    ok(`${label}: the sheet closes after sending`, !(await has('.fb-sheet')));
    ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
    await browser.close();
    return;
  }
  if (opts.reduced) {
    ok(`${label}: reduced motion shows everything at once`, !(await has('.re-wrap.re-on')));
  } else if (!opts.skip) {
    ok(`${label}: staged reveal is running`, await has('.re-wrap.re-on'));
    await p.waitForTimeout(won ? 900 : 500);
    await shot('mid');
  }
  if (opts.skip) {
    await p.waitForTimeout(250);
    await p.locator('.mm-over .mm-over-sub').click({ force: true }).catch(() => {});
    await p.waitForTimeout(150);
    ok(`${label}: a tap skips the reveal`, !(await has('.re-wrap.re-on')));
    await p.waitForTimeout(500);
    ok(`${label}: numbers are final after the skip`, /\+\s*80\s/.test(await p.locator('.mm-reward-n').innerText().catch(() => '')), await p.locator('.mm-reward-n').innerText().catch(() => 'no reward'));
  }
  await p.waitForTimeout(won ? 3600 : 2600);
  ok(`${label}: reveal ends`, !(await has('.re-wrap.re-on')));
  const t = await text();
  const m = await p.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth }));
  ok(`${label}: fits one screen (no page scroll)`, m.sh <= m.ih + 2 && m.sw <= m.iw + 1, `${m.sh}/${m.ih} tall, ${m.sw}/${m.iw} wide`);
  const again = await p.locator('.re-again').boundingBox();
  ok(`${label}: "play again" is on screen without scrolling`, !!again && again.y >= 0 && again.y + again.height <= m.ih + 1, again ? `y ${Math.round(again.y)}–${Math.round(again.y + again.height)}` : 'missing');
  ok(`${label}: stars filled = wins`, (await p.locator('.re-star.on').count()) === (won ? 10 : 7) && (await p.locator('.re-star').count()) === 10);
  ok(`${label}: stardust counted up to the reward`, (lang === 'en' ? /\+\s*(160|80)\s*stardust/ : /\+\s*(160|80)\s*ผงดาว/).test(t), t.match(/\+\s*\d+\s*\S+/)?.[0]);
  ok(`${label}: stardust total + next title bar`, (await has('.re-bar i')) && (lang === 'en' ? /more stardust to/ : /ผงดาว ได้ฉายา/).test(t));
  // one next goal, the nearest: the crown (this run fell 3 short) after the 7-win loss, the flawless crown after a 10-2 crown
  const goal = (await p.locator('.re-goal').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  ok(`${label}: one next-goal card, the nearest goal`, (await p.locator('.re-goal').count()) === 1 && (lang === 'en' ? (won ? /Next goal.*flawless crown/i : /Next goal.*moon crown for .+: 10 wins in one run \(this run: 7, 3 short\)/i) : won ? /เป้าต่อไป.*มงกุฎไร้พ่าย/ : /เป้าต่อไป.*ชนะ 10 ในรอบเดียว \(รอบนี้ 7 ขาดอีก 3\)/).test(goal), goal);
  const gb = await p.locator('.re-goal').boundingBox();
  ok(`${label}: the goal sits right above "Play again"`, !!gb && !!again && gb.y + gb.height <= again.y + 1 && again.y - (gb.y + gb.height) < 40, gb && again ? `${Math.round(gb.y + gb.height)} → ${Math.round(again.y)}` : 'missing');
  // "Play again" says what it does: the same hero, Casual, free; "Other hero" is beside it
  const hero0 = await p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').hero);
  const btn = (await p.locator('.re-again').innerText()).replace(/\s+/g, ' ');
  ok(`${label}: "Play again" names the same hero and "Casual · free"`, (await p.locator('.re-again').getAttribute('data-go')) === 'start' && (lang === 'en' ? /Play again · .+ Casual · free/ : /เล่นอีกรอบ · .+ ทั่วไป · ฟรี/).test(btn), btn);
  ok(`${label}: "Other hero" is on screen too`, await p.locator('.re-other[data-a="home"]').isVisible());
  ok(`${label}: the four numbers and the build are folded behind Details`, (await p.locator('.mm-statgrid').count()) === 0 && (await p.locator('.bc-wrap').count()) === 0 && (await p.locator('.re-fold[aria-expanded="false"]').count()) === 1);
  if (won) {
    ok(`${label}: crown on the hero`, await p.locator('.re-crown').isVisible());
    ok(`${label}: first crown record`, (lang === 'en' ? /Your first crown!/ : /มงกุฎแรกของคุณ!/).test(t));
    ok(`${label}: build defends the moon`, (lang === 'en' ? /defends the moon/ : /เฝ้าดวงจันทร์/).test(t));
    await p.waitForSelector('.re-card img', { timeout: 6000 }).catch(() => {});
    const img = await p.locator('.re-card img').evaluate((e) => ({ w: e.naturalWidth, h: e.naturalHeight })).catch(() => null);
    ok(`${label}: share card PNG rendered`, !!img && img.w === 1200 && img.h === 675, JSON.stringify(img));
    if (view === 'pc' && lang === 'en') {
      const dl = p.waitForEvent('download', { timeout: 5000 }).catch(() => null);
      await p.locator('[data-a="saveCard"]').click();
      const d = await dl;
      if (d) await d.saveAs(path.join(OUT, `${label}-card.png`));
      ok(`${label}: "save image" downloads the card`, !!d && /\.png$/.test(d.suggestedFilename()), d?.suggestedFilename());
    }
  } else {
    ok(`${label}: near-miss line`, (lang === 'en' ? /Only 3 wins from the moon crown/ : /อีกแค่ 3 ชนะ/).test(t));
    ok(`${label}: new personal best`, (lang === 'en' ? /New best: 7 wins!/ : /สถิติใหม่: ชนะ 7!/).test(t));
    ok(`${label}: what ended the run + one tip`, (await has('.re-ended .re-tip')) && (lang === 'en' ? /shield-piercing/ : /ทะลุโล่/).test(t));
    ok(`${label}: close last fight called out`, await has('.re-close'));
  }
  await shot('final');
  if (view !== 'phoneL') {
    // Details opens in place: the four numbers (final), the build card, the fight list; and folds again
    await p.locator('.re-fold').click();
    await p.waitForTimeout(400);
    ok(`${label}: Details shows the four numbers, the build and the fights`, (await p.locator('.re-details .mm-statgrid b').first().innerText().catch(() => '')) === (won ? '10' : '7') && (await has('.re-details .bc-wrap')) && (await p.locator('.re-details .mm-hist li').count()) === 12);
    await p.locator('.re-fold').scrollIntoViewIfNeeded().catch(() => {});
    await shot('details');
    await p.locator('.re-fold').click();
    await p.waitForTimeout(300);
    ok(`${label}: Details folds again`, (await p.locator('.re-details').count()) === 0);
  }
  // the screen's own feedback button (💬, feedbackBtnHTML) is the one emoji that stays
  const emo = await p.evaluate(() => {
    let t = document.body.innerText;
    for (const b of document.querySelectorAll('[data-fb]')) t = t.replace(b.innerText, '');
    return (t.match(/[\u{1F300}-\u{1FAFF}]/gu) ?? []).join(' ');
  });
  ok(`${label}: no emoji left`, !emo, emo);
  // leaving: one key or one tap starts the next run with the same hero, in the day-1 shop (Thai upright phone: "Other hero" → the hero pick)
  const next = async (how) => {
    await p.waitForTimeout(1200);
    const r = await p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}'));
    ok(`${label}: ${how} starts the next run at once: the same hero, Casual, the day-1 shop`, (await has('.shopv')) && r.hero === hero0 && r.phase === 'shop' && r.day === 1 && r.wins === 0 && (r.mode ?? 'casual') === 'casual', `${hero0} → ${r.hero} day ${r.day} ${r.mode}`);
  };
  if (view === 'pc' && !opts.reduced) {
    // focus may sit on "save image" (clicked above): R works from anywhere, Enter when no other button has focus
    const key = view === 'pc' && lang === 'en' && won ? 'r' : 'Enter';
    await p.keyboard.press(key);
    await next(key);
  } else if (view === 'phoneP' && lang === 'th') {
    await p.locator('.re-other').click({ force: true });
    await p.waitForTimeout(900);
    ok(`${label}: "Other hero" opens a fresh hero pick`, (await p.locator('.pickv .pk-card').count()) === 3);
  } else if (!opts.reduced) {
    // the button pulses (never "stable" for Playwright): a forced click, like a finger's tap
    await p.locator('.re-again').click({ force: true });
    await next('a tap on "Play again"');
  }
  ok(`${label}: no page/console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}

/** a finished run whose reward came in, then a reload: Play goes to the hero pick for the next run, not back to the old
 * end screen; the arena's window still has "Last run results" */
async function afterReload(view) {
  const label = `reload-${view}`;
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  const ctx = await browser.newContext({ ...VIEWS[view], locale: 'th-TH' });
  await ctx.addInitScript(() => { localStorage.setItem('mochi.fb.asked', String(Date.now())); localStorage.setItem('mm.story.prologue.v1', '1'); if (!localStorage.getItem('mochi.rules')) localStorage.setItem('mochi.rules', 'classic'); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  ok(`${label}: the finished run's end screen opens (its reward is asked for there)`, await finishedRun(p, false, 'th'));
  await p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('mochi.claim')), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(1500);
  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(1500);
  await p.locator('.tn-play[data-a="enterArena"]').first().click({ timeout: 4000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const v = await p.evaluate(() => document.body.dataset.view);
  ok(`${label}: after a reload Play opens the hero pick, not the old end screen`, v === 'title', v);
  await p.screenshot({ path: path.join(OUT, `${label}-play.png`) });
  ok(`${label}: no page errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
}
await afterReload('pc');
await afterReload('phoneP');
for (const lang of ['th', 'en']) for (const view of ['pc', 'phoneL']) for (const won of [true, false]) await scenario(view, lang, won);
await scenario('phoneP', 'th', true);
await scenario('phoneP', 'en', false);
await scenario('pc', 'th', false, { skip: true });
await scenario('pc', 'en', true, { reduced: true });
await scenario('pc', 'th', false, { ask: true });
await scenario('phoneP', 'en', true, { ask: true });
const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(OUT, 'e2e-re-end.json'), JSON.stringify(results, null, 1));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED:\n' + failed.map((f) => `  ${f.name} — ${f.info}`).join('\n')); process.exitCode = 1; }
