// Memory soak + field metrics check. One player plays Arena fights back to back (runs restart when they end) and
// after every fight the script logs how many textures the game holds (`__perf()`: all / hero looks) and the JS heap
// after a forced GC. Then the page is "hidden" like a phone going to the home screen: the frame-time summary
// (perf.ts) must reach the server, show in the admin overview and on the /admin page (screenshot).
// Usage: FIGHTS=25 ADMIN_TOKEN=<the server's> node e2e-soak.mjs <baseUrl> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { BASE, OUT, VIEWPORTS, ok, session, summary } from './lib.mjs';

const FIGHTS = Number(process.env.FIGHTS) || 25;
/** hero looks nothing shows that the game may keep (chibi.ts CHIBI_KEEP), 5 textures each at most */
const KEEP = 6;
const BUYABLE = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
const TOKEN = process.env.ADMIN_TOKEN ?? '';
fs.mkdirSync(OUT, { recursive: true });

const s = await session(VIEWPORTS.desktop ?? Object.values(VIEWPORTS)[0]);
const cdp = await s.ctx.newCDPSession(s.p);
await cdp.send('HeapProfiler.enable');
const measure = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await s.p.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
  const t = await s.p.evaluate(() => {
    const i = window.__perf();
    return { textures: i.textures, chibi: i.chibi };
  });
  return { ...t, heapMB: Math.round((heap / 1048576) * 10) / 10 };
};
const startRun = async () => {
  await s.tap('.tn-play[data-a="enterArena"]', 1200);
  await s.waitFor('.pk-card', 5000);
  await s.p.waitForTimeout(600);
  await s.tap('.pk-card', 900);
  await s.tap('.pk-start', 1800);
};

const rows = [];
try {
  await s.open();
  await s.waitView('town');
  rows.push({ fight: 0, ...(await measure()) });
  let fights = 0;
  let runs = 0;
  let lastDay = 0;
  for (let guard = 0; guard < FIGHTS * 12 && fights < FIGHTS; guard++) {
    const v = await s.view();
    // a script stuck on one screen says where (and leaves a screenshot)
    if (guard && guard % 40 === 0) { console.log(`guard ${guard}: ${fights} fights, on ${v}`); await s.shot(`guard-${guard}-${v}`); }
    if (v === 'town') { runs++; lastDay = 0; await startRun(); continue; }
    if (v === 'title') { await s.tap('.pk-card', 900); await s.tap('.pk-start', 1800); continue; }
    if (v === 'over') {
      await s.p.waitForTimeout(2500);
      // a later run of a hero with a kept build: the Hero Book's compare window opens by itself; keep the old build
      if (await s.has('.bv-modal')) {
        await s.p.locator('.bv-modal [data-a="vaultDrop"]').first().click({ timeout: 3000 }).catch(() => {});
        await s.p.waitForTimeout(800);
        if (await s.has('.bv-modal')) await s.p.keyboard.press('Escape');
        await s.p.waitForTimeout(400);
      }
      await s.p.locator('.mm-over').first().click({ position: { x: 8, y: 8 }, timeout: 3000 }).catch(() => {});
      await s.p.waitForTimeout(600);
      await s.p.locator('.re-again').first().click({ force: true, timeout: 3000 }).catch(() => {}); // the same hero again, straight to the shop
      await s.p.waitForTimeout(1500);
      continue;
    }
    if (v === 'relic') { await s.tap('[data-a="relic"][data-i="0"]', 900); continue; }
    if (v === 'lastchance') { await s.tap('[data-a="lc"][data-i="supply"]', 800); continue; }
    if (v === 'mark') { await s.tap('[data-a="mark"][data-i="0"]', 700); continue; }
    if (v === 'shop') {
      if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
      if (await s.has('.bp-modal')) await s.tap('[data-a="branchClose"]', 400);
      if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
      // Fight is off until the hero has a skill: buy what the gold allows, once a day
      const day = await s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').day).catch(() => 0);
      if (day !== lastDay) {
        lastDay = day;
        for (let i = 0; i < 6 && (await s.tap(BUYABLE, 450)); i++);
      }
      await s.tap('[data-a="fight"]', 600);
      if ((await s.view()) === 'shop') await s.tap('[data-a="fight"]', 600); // the first press may only nudge
      continue;
    }
    if (v === 'fighting') {
      await s.p.waitForTimeout(1500); // both fighters drawn and a few seconds of real frames
      await s.tap('[data-a="skip"]', 1000);
      await s.waitView('result', 6000);
      fights++;
      const m = { fight: fights, ...(await measure()) };
      rows.push(m);
      console.log(JSON.stringify(m));
      continue;
    }
    if (v === 'result') { await s.tap('[data-a="next"]', 900); continue; }
    await s.p.waitForTimeout(700);
  }
  const first = rows[0];
  const peak = Math.max(...rows.map((r) => r.chibi));
  const last = rows.at(-1);
  console.log(`soak: ${fights} fights in ${runs} runs · textures ${first.textures} → ${last.textures} · hero-look textures ${first.chibi} → ${last.chibi} (peak ${peak}) · heap ${first.heapMB} → ${last.heapMB} MB`);
  fs.writeFileSync(path.join(OUT, 'soak.json'), JSON.stringify(rows, null, 1));
  ok(`soak: ${FIGHTS} fights played`, fights >= FIGHTS, `${fights}`);
  // on screen at most: the two fighters (5 textures for the idling hero, 3 for the opponent) + KEEP looks nothing shows
  ok('soak: hero-look textures stay bounded', peak <= (KEEP + 4) * 5, `peak ${peak}, last ${last.chibi}`);
  s.clean('soak');

  // ---- field metrics: hide the page like a phone's home button does
  // (Playwright cannot read a beacon's body, so the page keeps a copy of what it hands to sendBeacon)
  await s.p.evaluate(() => {
    window.__beacons = [];
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, body) => {
      if (body instanceof Blob) void body.text().then((t) => window.__beacons.push(t));
      return send(url, body);
    };
  });
  const sentNow = async () => (await s.p.evaluate(() => window.__beacons)).flatMap((t) => JSON.parse(t).events ?? []).filter((e) => e.e === 'perf_summary');
  await s.p.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await s.p.waitForTimeout(1200);
  const sent = await sentNow();
  console.log('perf_summary sent:', JSON.stringify(sent));
  const combat = sent.find((e) => e.screen === 'combat');
  ok('metrics: hiding the page sends a frame-time summary for the arena', !!combat && combat.p50 > 0 && combat.p95 >= combat.p50 && combat.secs >= 5 && ['high', 'medium', 'low'].includes(combat.tier), JSON.stringify(combat));
  ok('metrics: one summary per scene and tier, none per frame', sent.length >= 1 && sent.length <= 6 && new Set(sent.map((e) => `${e.screen}|${e.tier}`)).size === sent.length, `${sent.length}`);
  // hiding again at once has nothing new worth sending
  const before = sent.length;
  await s.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await s.p.waitForTimeout(600);
  const again = (await sentNow()).length;
  ok('metrics: a second hide right after sends nothing more', again === before, `${again - before} more`);
  if (TOKEN) {
    const o = await fetch(BASE + '/api/admin/overview', { headers: { authorization: 'Bearer ' + TOKEN } }).then((r) => r.json());
    const row = (o.performance ?? []).find((r) => r.scene === 'combat' && r.device === 'desktop');
    ok('metrics: the admin overview has the arena row (desktop)', !!row && row.count >= 1 && row.p50 > 0 && row.visitors >= 1, JSON.stringify(o.performance));
    const a = await s.ctx.newPage();
    await a.setViewportSize({ width: 1280, height: 1100 });
    await a.goto(BASE + '/admin', { waitUntil: 'load' });
    await a.locator('input').first().fill(TOKEN);
    await a.locator('button', { hasText: 'Open' }).first().click();
    const card = a.locator('section.card', { hasText: 'Frame times on real devices' });
    ok('metrics: /admin shows the frame-time table', await card.locator('tbody tr').first().waitFor({ timeout: 8000 }).then(() => true, () => false), (await card.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
    await card.scrollIntoViewIfNeeded().catch(() => {});
    await a.screenshot({ path: path.join(OUT, 'admin-frame-times.png'), fullPage: true });
    await card.screenshot({ path: path.join(OUT, 'admin-frame-times-card.png') }).catch(() => {});
  } else console.log('ADMIN_TOKEN not set: the admin checks are skipped');
} finally {
  await s.close();
}
summary('soak-results.json');
