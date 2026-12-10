// Shared helpers for the browser end-to-end scripts (see README.md). Playwright is not a project dependency: these
// scripts are copied next to a scratch install of it and run with plain node.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BASE = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
export const OUT = process.argv[3] ?? './e2e-out';
fs.mkdirSync(OUT, { recursive: true });
// CHROME_PATH, else the pinned Windows build when it is there, else Playwright's own Chromium (Linux / macOS)
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);
/** ONLY=<regex> runs the sections whose name matches */
export const only = (name) => !process.env.ONLY || new RegExp(process.env.ONLY).test(name);

export const VIEWPORTS = {
  desktop: { label: 'pc-1280x720', opts: { viewport: { width: 1280, height: 720 } } },
  land: { label: 'phone-844x390', opts: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true } },
  phone: { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
};

export const results = [];
export function ok(name, pass, info = '') {
  results.push({ name, pass: !!pass, info: String(info ?? '') });
  console.log(`${pass ? '✔' : '✘'} ${name}${info ? ' — ' + String(info).slice(0, 160) : ''}`);
  return !!pass;
}

/** keys that keep first-visit popups away; pass `first: true` for a real first visit */
export const QUIET = {
  'mochi.fb.asked': () => String(Date.now()), // the post-run rating sheet (e2e-run-end.mjs checks it)
  'mochi.rotateHint': '1',
  'mochi.stopHint': '1', // a first run's day card stays longer for its once-only line (e2e-day.mjs checks it)
  'mm.story.prologue.v1': '1',
  'mm.guide.v1': 'done',
  'mochi.lang': 'th',
};

/**
 * A fresh browser + page with error and request capture. `keys` are written to localStorage before the page loads
 * (`QUIET` unless `first`). Each session is one player: a new random `mochi.pid` unless `keys` sets one.
 * A session's player has chosen the Classic Casual run (`mochi.rules`), so every script's Casual run is the 10-win
 * one it was written for; a player who has not chosen starts a Moon Sprint (pass `'mochi.rules': null` for that
 * player: e2e-sprint.mjs).
 */
export async function session(vp, { first = false, keys = {}, locale = 'th-TH', reducedMotion } = {}) {
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  const ctx = await browser.newContext({ ...vp.opts, locale, ...(reducedMotion ? { reducedMotion } : {}) });
  const set = { ...(first ? { 'mochi.rotateHint': '1', 'mochi.fb.asked': String(Date.now()) } : Object.fromEntries(Object.entries(QUIET).map(([k, v]) => [k, typeof v === 'function' ? v() : v]))), 'mochi.rules': 'classic', ...keys };
  for (const k of Object.keys(set)) if (set[k] == null) delete set[k];
  await ctx.addInitScript((kv) => {
    // only on the first load of the origin: a reload keeps what the game wrote since
    if (sessionStorage.getItem('e2e.seeded')) return;
    sessionStorage.setItem('e2e.seeded', '1');
    for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
  }, set);
  const p = await ctx.newPage();
  const errs = [];
  const bad = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  p.on('crash', () => errs.push('PAGE CRASHED'));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  p.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url()) && !r.url().startsWith('data:')) bad.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
  p.on('requestfailed', (r) => { if (!/favicon/.test(r.url())) bad.push(`failed ${r.url().replace(BASE, '')} ${r.failure()?.errorText ?? ''}`); });
  let n = 0;
  const s = {
    browser, ctx, p, errs, bad, touch: !!vp.opts.hasTouch, label: vp.label,
    async open(q = '') {
      await p.goto(BASE + '/play?chain=0' + q, { waitUntil: 'load' });
      await p.waitForTimeout(1800);
    },
    has: async (sel) => (await p.locator(sel).count()) > 0,
    visible: async (sel) => p.locator(sel).first().isVisible().catch(() => false),
    count: (sel) => p.locator(sel).count(),
    view: () => p.evaluate(() => document.body.dataset.view ?? ''),
    text: async (sel = '#panel') => (await p.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' '),
    /** click the first match (scrolled into view); false if there is none */
    async tap(sel, wait = 500) {
      const l = p.locator(sel).first();
      if (!(await l.count())) return false;
      await l.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      // touch screens get a real tap (touch events): a mouse click would also fire hover handlers
      await (s.touch ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 })).catch(() => {});
      await p.waitForTimeout(wait);
      return true;
    },
    /**
     * The hero pick's mode, chosen on the moon (since the Arena modes moved onto it): open the moon, tap the mode's
     * card ('sprint' | 'classic' | 'ranked'), and wait for the zoom back out. Leaves the moon open with `keepOpen`
     * (to read a card first: call it again without). False if the moon or the card is not there.
     */
    async pickMode(mode, { keepOpen = false } = {}) {
      if (!(await p.locator('.amm-card').first().isVisible().catch(() => false))) {
        if (!(await s.tap('[data-a="moonOpen"]', 1300))) return false;
      }
      if (keepOpen) return (await p.locator(`.amm-card.amm-${mode}`).count()) > 0;
      const tapped = await s.tap(`.amm-card[data-a="moonPick"][data-i="${mode}"]`, 1600);
      return tapped;
    },
    /** wait until a selector is there (true) or the time runs out (false) */
    async waitFor(sel, ms = 6000) {
      return p.locator(sel).first().waitFor({ state: 'attached', timeout: ms }).then(() => true, () => false);
    },
    async waitView(v, ms = 8000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if ((await s.view()) === v) return true;
        await p.waitForTimeout(200);
      }
      return false;
    },
    async shot(name) {
      n++;
      await p.screenshot({ path: path.join(OUT, `${vp.label}-${String(n).padStart(2, '0')}-${name}.png`) }).catch(() => {});
    },
    /** the one-screen rule: the page itself never scrolls (panels scroll inside) */
    async fits(screen) {
      const m = await p.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth }));
      return ok(`${vp.label}: ${screen} fits one screen (no page scroll)`, m.sh <= m.ih + 2 && m.sw <= m.iw + 1, `${m.sh}/${m.ih} tall, ${m.sw}/${m.iw} wide`);
    },
    /** a swipe with real touch events (CDP) or the mouse */
    async swipe(x0, y0, x1, y1, steps = 10) {
      if (s.touch) {
        const cdp = await ctx.newCDPSession(p);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
        for (let k = 1; k <= steps; k++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * k) / steps, y: y0 + ((y1 - y0) * k) / steps }] });
          await p.waitForTimeout(25);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach().catch(() => {});
      } else {
        await p.mouse.move(x0, y0);
        await p.mouse.down();
        await p.mouse.move(x1, y1, { steps });
        await p.mouse.up();
      }
      await p.waitForTimeout(600);
    },
    /** no page errors and no failed requests so far (then clears both) */
    clean(where) {
      ok(`${vp.label}: ${where}: no page or console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
      ok(`${vp.label}: ${where}: no failed requests`, bad.length === 0, bad.slice(0, 4).join(' | '));
      errs.length = 0;
      bad.length = 0;
    },
    close: () => browser.close().catch(() => {}),
  };
  return s;
}

/** print the totals (per label prefix), write e2e.json and set the exit code */
export function summary(file = 'e2e.json') {
  const failed = results.filter((r) => !r.pass);
  fs.writeFileSync(path.join(OUT, file), JSON.stringify(results, null, 1));
  const by = new Map();
  for (const r of results) {
    const k = r.name.split(':')[0];
    const x = by.get(k) ?? { pass: 0, all: 0 };
    x.all++;
    if (r.pass) x.pass++;
    by.set(k, x);
  }
  console.log('\n' + [...by.entries()].map(([k, x]) => `  ${k}: ${x.pass}/${x.all}`).join('\n'));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('FAILED:\n' + failed.map((f) => `  ${f.name} — ${f.info}`).join('\n'));
    process.exitCode = 1;
  }
}
