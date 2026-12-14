// Fight soak (the "freezes while playing" report, 2026-12-11): one player plays Arena fights back to back and watches
// each to its end at x1 / x2 / x3 (no Skip), on an upright phone with a 4x slower CPU (VP=desktop for a PC). After
// every fight the script forces a GC and reads the JS heap, DOM nodes and event listeners (Chrome DevTools Protocol),
// and the game's own counts (`__perf()`: textures, objects / tweens / timers per scene). It checks that:
// - heap, detached DOM nodes, listeners and the fight scene's objects stay flat from fight 3 to the last (no leak);
// - while a fight plays, only the fight scene runs (the town and the Tower sleep) and the night sky behind the
//   canvas is still (no running CSS animation there);
// - the fight steps at 60 fps at most (perf.ts capScene; on a faster screen it skips ticks);
// - no page errors. Long frames (> 50 ms) per fight are printed, not checked (they depend on the machine).
// Usage: FIGHTS=12 VP=phone|desktop node e2e-fight-soak.mjs <baseUrl> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { OUT, ok, session, summary } from './lib.mjs';

const FIGHTS = Number(process.env.FIGHTS) || 12;
const PHONE = (process.env.VP ?? 'phone') !== 'desktop';
const vp = PHONE
  ? { label: 'phone-390x844-cpu4x', opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } }
  : { label: 'pc-1280x720', opts: { viewport: { width: 1280, height: 720 } } };
const BUYABLE = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
fs.mkdirSync(OUT, { recursive: true });

const s = await session(vp);
// long frames, counted in the page from the start
await s.ctx.addInitScript(() => {
  window.__long = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'long-animation-frame' });
  } catch { /* no LoAF: nothing printed */ }
});
const cdp = await s.ctx.newCDPSession(s.p);
await cdp.send('Performance.enable');
await cdp.send('HeapProfiler.enable');
const L = vp.label;
const rows = [];
const wait = (ms) => s.p.waitForTimeout(ms);
async function measure(fight) {
  await cdp.send('HeapProfiler.collectGarbage');
  const dom = await cdp.send('Memory.getDOMCounters');
  const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  const p = await s.p.evaluate(() => {
    // nodes in the document now (elements and text): the rest of the DOM counter is nodes something still holds
    let attached = 0;
    const w = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
    while (w.nextNode()) attached++;
    return { perf: window.__perf(), long: window.__long.splice(0), attached };
  });
  const row = {
    fight, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: dom.nodes, detached: dom.nodes - p.attached, listeners: dom.jsEventListeners,
    textures: p.perf.textures, combat: p.perf.scenes.combat?.objects ?? 0, tweens: p.perf.scenes.combat?.tweens ?? 0, timers: p.perf.scenes.combat?.timers ?? 0,
    longFrames: p.long.filter((d) => d > 50).length, longest: Math.max(0, ...p.long),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
const speedOf = async () => Number(await s.p.locator('[data-a="speed"]').first().getAttribute('data-i').catch(() => 1)) || 1;
/** while a fight plays: which scenes run, sky animations still running, steps per second */
async function during() {
  return s.p.evaluate(() => new Promise((res) => {
    const a = window.__perf().stepped;
    const t0 = performance.now();
    setTimeout(() => {
      const p = window.__perf();
      const sky = document.getElementById('ambient');
      res({
        running: Object.entries(p.scenes).filter(([, v]) => v.on).map(([k]) => k),
        sky: document.getAnimations().filter((x) => x.playState === 'running' && sky?.contains(x.effect?.target)).length,
        steps: Math.round(((p.stepped - a) * 1000) / (performance.now() - t0)),
        cap: p.sceneCap,
      });
    }, 1500);
  }));
}

try {
  await s.open();
  await s.waitView('town');
  if (PHONE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let fights = 0;
  let lastDay = 0;
  const seen = [];
  for (let guard = 0; guard < FIGHTS * 16 && fights < FIGHTS; guard++) {
    const v = await s.view();
    if (v === 'town') { lastDay = 0; await s.tap('.tn-play[data-a="enterArena"]', 1500); await s.waitFor('.pk-card', 8000); await wait(800); await s.tap('.pk-card', 1200); await s.tap('.pk-start', 2500); continue; }
    if (v === 'title') { await s.tap('.pk-card', 1200); await s.tap('.pk-start', 2500); continue; }
    if (v === 'over') {
      await wait(2500);
      if (await s.has('.bv-modal')) { await s.p.locator('.bv-modal [data-a="vaultDrop"]').first().click({ timeout: 3000 }).catch(() => {}); await wait(800); if (await s.has('.bv-modal')) await s.p.keyboard.press('Escape'); }
      await s.p.locator('.mm-over').first().click({ position: { x: 8, y: 8 }, timeout: 3000 }).catch(() => {});
      await wait(600);
      await s.p.locator('.re-again').first().click({ force: true, timeout: 3000 }).catch(() => {});
      await wait(2000);
      continue;
    }
    if (v === 'relic') { await s.tap('[data-a="relic"][data-i="0"], .rl-take', 1200); continue; }
    if (v === 'lastchance') { await s.tap('[data-a="lc"][data-i="supply"], [data-a="lc"]', 1000); continue; }
    if (v === 'mark') { await s.tap('[data-a="mark"][data-i="0"]', 1000); continue; }
    if (v === 'shop') {
      if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 600);
      if (await s.has('.bp-modal')) await s.tap('[data-a="branchClose"]', 500);
      if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 500);
      const day = await s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').day).catch(() => 0);
      if (day !== lastDay) { lastDay = day; for (let i = 0; i < 6 && (await s.tap(BUYABLE, 600)); i++); }
      await s.tap('[data-a="fight"]', 800);
      if ((await s.view()) === 'shop') await s.tap('[data-a="fight"]', 800);
      continue;
    }
    if (v === 'fighting') {
      const want = [1, 2, 3][fights % 3];
      for (let i = 0; i < 4 && (await speedOf()) !== want; i++) await s.tap('[data-a="speed"]', 150);
      seen.push(await during());
      const start = Date.now();
      while ((await s.view()) === 'fighting' && Date.now() - start < 120000) await wait(500);
      fights++;
      await wait(1500);
      await measure(fights);
      continue;
    }
    if (v === 'result') { await s.tap('[data-a="next"]', 1200); continue; }
    await wait(800);
  }
  fs.writeFileSync(path.join(OUT, `fight-soak-${L}.json`), JSON.stringify({ rows, seen }, null, 1));
  ok(`${L}: ${FIGHTS} fights watched to the end`, fights >= FIGHTS, `${fights}`);
  // from fight 3 (the first fights load hero looks, sounds and the arena's textures) to the last
  const base = rows.slice(2, 4);
  const last = rows.slice(-2);
  const grow = (k) => Math.max(...last.map((r) => r[k])) - Math.min(...base.map((r) => r[k]));
  ok(`${L}: JS heap after GC stays flat across fights (≤ +3 MB from fight 3)`, grow('heapMB') <= 3, rows.map((r) => r.heapMB).join(' '));
  // the result screen itself grows with the run (its day list); nodes no screen shows go up and down by a few hundred
  // within a run (2026-12-11: +300..600 by day 9, back down when a run ends): a leak per fight would pass +1000
  ok(`${L}: DOM nodes outside the page stay bounded across fights (≤ +1000 from fight 3)`, grow('detached') <= 1000, rows.map((r) => `${r.nodes}/${r.detached}`).join(' '));
  ok(`${L}: event listeners stay flat across fights (≤ +40 from fight 3)`, grow('listeners') <= 40, rows.map((r) => r.listeners).join(' '));
  ok(`${L}: the fight scene's objects stay flat (≤ +40 from fight 3)`, grow('combat') <= 40, rows.map((r) => r.combat).join(' '));
  ok(`${L}: GPU textures stay flat (≤ +40 from fight 3)`, grow('textures') <= 40, rows.map((r) => r.textures).join(' '));
  ok(`${L}: while a fight plays only the fight scene runs`, seen.every((x) => x.running.join() === 'combat'), JSON.stringify(seen.map((x) => x.running)));
  ok(`${L}: the night sky behind the fight is still (no running animation)`, seen.every((x) => x.sky === 0), seen.map((x) => x.sky).join(' '));
  ok(`${L}: the fight asks for a 60 fps cap and steps no faster`, seen.every((x) => x.cap === 60 && x.steps <= 66), seen.map((x) => `${x.cap}:${x.steps}`).join(' '));
  console.log(`long frames (> 50 ms) per fight: ${rows.map((r) => r.longFrames).join(' ')} · longest ${rows.map((r) => r.longest).join(' ')} ms`);
  s.clean('fight soak');
} finally {
  await s.close();
}
summary(`fight-soak-results-${PHONE ? 'phone' : 'pc'}.json`);
