// Tap budgets (2026-12-11, the "freezes while playing" follow-up): on an upright phone with a 4x slower CPU, how long
// each tap in the shop (buy, reroll, lock, the skill list), the fight button, a result opening and Next block the
// page (the longest task the browser reports for it, `longtask` entries). Budget BUDGET ms (100): lock / unlock / the
// close of the list must stay within it; buy, reroll, the list opening, Fight, the result and Next are not there yet
// and are held to guard bounds (from the 2026-12-11 measurements with some room). Plays DAYS days of a Classic
// run: buys what the gold allows one card at a time, rerolls once, locks and unlocks a card, opens and closes the
// skill list, fights, skips the fight (the result opens), Next. Prints every tap's longest task and its frame (LoAF).
// Usage: DAYS=4 RATE=4 BUDGET=100 VP=phone|desktop node e2e-tap-budget.mjs <baseUrl> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { OUT, ok, session, summary } from './lib.mjs';

const DAYS = Number(process.env.DAYS) || 4;
const RATE = Number(process.env.RATE) || 4;
const BUDGET = Number(process.env.BUDGET) || 100;
const PHONE = (process.env.VP ?? 'phone') !== 'desktop';
const vp = PHONE
  ? { label: `phone-390x844-cpu${RATE}x`, opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } }
  : { label: 'pc-1280x720', opts: { viewport: { width: 1280, height: 720 } } };
const BUYABLE = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
fs.mkdirSync(OUT, { recursive: true });

const s = await session(vp);
await s.ctx.addInitScript(() => {
  window.__lt = [];
  window.__lf = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push({ t: e.startTime, d: Math.round(e.duration) }); }).observe({ type: 'longtask' });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lf.push({ t: e.startTime, d: Math.round(e.duration) }); }).observe({ type: 'long-animation-frame' });
  } catch { /* no long-task timing in this browser */ }
});
const cdp = await s.ctx.newCDPSession(s.p);
const L = vp.label;
const rows = [];
const wait = (ms) => s.p.waitForTimeout(ms);

/** tap `sel`, wait `ms`, record the longest task and frame that started after the tap */
async function timed(name, sel, ms = 1500) {
  const t0 = await s.p.evaluate(() => performance.now());
  if (!(await s.tap(sel, ms))) return null;
  const r = await s.p.evaluate((t0) => ({
    task: Math.max(0, ...window.__lt.filter((e) => e.t >= t0 - 5).map((e) => e.d)),
    frame: Math.max(0, ...window.__lf.filter((e) => e.t >= t0 - 5).map((e) => e.d)),
  }), t0);
  const row = { name, ...r };
  rows.push(row);
  console.log(`${name.padEnd(12)} longest task ${String(row.task).padStart(4)} ms · frame ${String(row.frame).padStart(4)} ms`);
  return row;
}

try {
  await s.open();
  await s.waitView('town');
  await s.tap('.tn-play[data-a="enterArena"]', 2500);
  await s.waitFor('.pk-card', 8000);
  await wait(1200);
  await s.tap('.pk-card', 1500);
  await s.tap('.pk-start', 3000);
  if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 1500);
  await wait(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE ? RATE : 1 });
  for (let day = 1; day <= DAYS; day++) {
    for (let guard = 0; guard < 8 && (await s.view()) !== 'shop'; guard++) {
      const v = await s.view();
      if (v === 'relic') await s.tap('[data-a="relic"][data-i="0"], .rl-take', 1500);
      else if (v === 'lastchance') await s.tap('[data-a="lc"][data-i="supply"], [data-a="lc"]', 1500);
      else if (v === 'mark') await s.tap('[data-a="mark"][data-i="0"]', 1500);
      else await wait(800);
      if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 1200);
    }
    if ((await s.view()) !== 'shop') break;
    if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 1200);
    if (await s.has('.bp-modal')) await s.tap('[data-a="branchClose"]', 800);
    for (let i = 0; i < 4 && (await s.has(BUYABLE)); i++) {
      await timed('buy', BUYABLE);
      if (await s.has('.bp-modal')) await s.tap('[data-a="branchClose"]', 800);
      if (await s.has('.shopv.drawer-open')) await timed('list close', '.drawer-x');
    }
    await timed('reroll', '[data-a="reroll"]:not([disabled])');
    await timed('lock', '[data-a="lock"]');
    await timed('unlock', '[data-a="lock"]');
    await timed('list open', '.sr-more, [data-a="drawer"]');
    if (await s.has('.shopv.drawer-open')) await timed('list close', '.drawer-x');
    await timed('fight', '[data-a="fight"]', 2500);
    if ((await s.view()) === 'shop') await timed('fight', '[data-a="fight"]', 2500);
    await s.waitView('fighting', 8000);
    await wait(1500);
    await timed('result open', '[data-a="skip"]', 3000);
    await timed('next', '[data-a="next"]', 2500);
  }
  fs.writeFileSync(path.join(OUT, `tap-budget-${L}.json`), JSON.stringify(rows, null, 1));
  const by = (n) => rows.filter((r) => r.name === n);
  const med = (a) => { const v = a.map((r) => r.task).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : 0; };
  // within budget now (the shop patched in place: ui/morph.ts): every tap
  for (const n of ['lock', 'unlock', 'list close']) {
    const a = by(n);
    // a garbage collection can land on any one tap: at most one over the budget, and the median within it
    ok(`${L}: ${n}: within ${BUDGET} ms (median, and all but one of ${a.length} taps)`, med(a) <= BUDGET && a.filter((r) => r.task > BUDGET).length <= 1, a.map((r) => r.task).join(' '));
  }
  // not yet within budget on a 4x phone (2026-12-11): a buy / reroll changes most of the shop, the others draw a new
  // screen. Guarded against getting worse (median and worst), the budget gap printed
  const GUARD = { buy: [200, 260], reroll: [200, 260], 'list open': [150, 200], fight: [200, 280], 'result open': [210, 320], next: [180, 300] };
  for (const [n, [m, worst]] of Object.entries(GUARD)) {
    const a = by(n).filter((r) => r.task > 0 || n !== 'fight');
    if (!a.length) continue;
    ok(`${L}: ${n}: median task ≤ ${m} ms and none over ${worst} ms (budget ${BUDGET}: ${a.filter((r) => r.task <= BUDGET).length}/${a.length} within)`, med(a) <= m && a.every((r) => r.task <= worst), a.map((r) => r.task).join(' '));
  }
  ok(`${L}: the shop was played`, by('buy').length >= 2 && by('result open').length >= 2, `${by('buy').length} buys, ${by('result open').length} results`);
  s.clean('tap budget');
} finally {
  await s.close();
}
summary(`tap-budget-${PHONE ? 'phone' : 'pc'}.json`);
