// The landing page's measure (docs/design/LANDING.md): one run of every row, as JSON on the last line.
// Usage: node landing-measure.mjs <baseUrl> [label]      (same setup as e2e.mjs, see README)
// Compare two builds by alternating runs (main, branch, main, …) and taking the median of each row.
// Phone: 390x844 at 4x CPU. Desktop: 1280x720. A fresh browser context (cold cache) for every part.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const LABEL = process.argv[3] ?? '';
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);
const browser = await chromium.launch({ executablePath: exe, headless: true });

/** observers from the first line of the page: paints, largest picture, long tasks, layout shifts */
const WATCH = () => {
  const m = (window.__m = { long: [], shift: 0, lcp: 0 });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) m.long.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) m.shift += e.value; }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
};
const READ = () => {
  const nav = performance.getEntriesByType('navigation')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
  const m = window.__m;
  return {
    fcp, lcp: m.lcp, load: nav.loadEventEnd,
    longTotal: m.long.reduce((a, [, d]) => a + d, 0), longMax: Math.max(0, ...m.long.map(([, d]) => d)),
    longAfterLoad: m.long.filter(([s]) => s > nav.loadEventEnd).length,
    tbtAfterPaint: m.long.filter(([s]) => s >= fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0),
    shift: m.shift, nLong: m.long.length, height: document.documentElement.scrollHeight,
  };
};

async function open(opts, cpu) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(WATCH);
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable');
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const bytes = { own: 0, other: 0 };
  const urls = new Map();
  cdp.on('Network.requestWillBeSent', (e) => urls.set(e.requestId, e.request.url));
  cdp.on('Network.loadingFinished', (e) => { bytes[(urls.get(e.requestId) ?? '').startsWith(BASE) ? 'own' : 'other'] += e.encodedDataLength; });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  return { ctx, p, bytes };
}
/** scroll the whole page in steps and count frames; returns frames per second and frames over 33 ms */
const SCROLL = async (step) => {
  const h = document.documentElement.scrollHeight - innerHeight;
  let frames = 0, slow = 0, last = performance.now();
  const t0 = last;
  for (let y = 0; y <= h; y += step) {
    scrollTo({ top: y, behavior: 'instant' });
    await new Promise((f) => requestAnimationFrame(f));
    const now = performance.now();
    frames++;
    if (now - last > 33.4) slow++;
    last = now;
  }
  scrollTo({ top: 0, behavior: 'instant' });
  return { fps: Math.round((frames * 1000) / (performance.now() - t0)), slow };
};
const kb = (n) => Math.round(n / 1024);
const out = { label: LABEL };

// phone, first view: nothing is scrolled
{
  const { ctx, p, bytes } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 4);
  await p.waitForTimeout(3500);
  const r = await p.evaluate(READ);
  Object.assign(out, {
    firstPaint: Math.round(r.fcp), largestPaint: Math.round(r.lcp), load: Math.round(r.load), longTotal: Math.round(r.longTotal), longMax: Math.round(r.longMax),
    longAfterLoad: r.longAfterLoad, blockAfterPaint: Math.round(r.tbtAfterPaint), shift: +r.shift.toFixed(4), firstOwnKB: kb(bytes.own), firstOtherKB: kb(bytes.other), heightPhone: r.height,
  });
  // then the whole page
  const before = r.nLong;
  await p.evaluate(SCROLL, 300);
  await p.waitForTimeout(1500);
  const r2 = await p.evaluate(READ);
  Object.assign(out, { scrollLongPhone: r2.nLong - before, wholeOwnKB: kb(bytes.own), heightPhoneAfter: r2.height, shiftAfterScroll: +r2.shift.toFixed(4) });
  await ctx.close();
}
// desktop
{
  const { ctx, p, bytes } = await open({ viewport: { width: 1280, height: 720 } }, 1);
  await p.waitForTimeout(2500);
  const r = await p.evaluate(READ);
  const firstOwn = kb(bytes.own);
  const s1 = await p.evaluate(SCROLL, 120);
  const s2 = await p.evaluate(SCROLL, 120);
  const r2 = await p.evaluate(READ);
  Object.assign(out, { deskFirstPaint: Math.round(r.fcp), deskLargestPaint: Math.round(r.lcp), deskShift: +r2.shift.toFixed(4), deskLongMax: Math.round(r2.longMax), deskFirstOwnKB: firstOwn, deskWholeOwnKB: kb(bytes.own), deskHeight: r2.height, deskScroll1: `${s1.fps} fps, ${s1.slow} slow`, deskScroll2: `${s2.fps} fps, ${s2.slow} slow` });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(out));
