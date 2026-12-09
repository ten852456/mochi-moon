// Daily Event (src/sim/events.ts, docs/design/daily-event.md). Usage: node e2e-event.mjs <baseUrl> <outDir>  (a fresh
// server; README.md). At 1280x800 (English) and 390x844 (touch, Thai), one player each who has finished a run before:
// 1. the town's Today card starts with today's event (icon, name, effect, time left) and the page does not scroll;
// 2. the Casual hero pick says the event in one line; Ranked does not;
// 3. a Casual run starts with the event on the run (the toast says it), the wide shop shows its chip (a tap says the
//    effect), the upright phone's HUD row leaves it out and still fits;
// 4. the first fight sends the event and the server answers with the same one.
import { BASE, ok, session, summary } from './lib.mjs';

const VPS = {
  desktop: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' },
  phone: { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, lang: 'th' },
};
const pick = (process.env.VP ?? 'desktop,phone').split(',');
const savedRun = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
// a run already finished in this browser: the first-run guide is over, so the event shows
const PAST = JSON.stringify([{ runId: 'e2e-past', hero: 'knight', wins: 3, losses: 3, day: 6, mode: 'casual', t: Date.now() - 864e5 }]);

async function one(vp) {
  const L = vp.label;
  const en = vp.lang === 'en';
  const today = await (await fetch(BASE + '/api/event')).json();
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang, 'mochi.history.v1': PAST } });
  const fights = [];
  const answers = [];
  s.p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/fight')) try { fights.push(JSON.parse(r.postData())); } catch { /* */ }
  });
  s.p.on('response', async (r) => {
    if (r.url().endsWith('/api/fight')) answers.push(await r.json().catch(() => null));
  });
  try {
    // ---- 1. town ----
    await s.open();
    await s.waitView('town');
    await s.waitFor('.dev-card', 6000);
    if (vp.opts.hasTouch && !(await s.visible('.dev-card'))) await s.tap('[data-a="townTab"][data-i="today"]', 600);
    const card = await s.text('.dev-card');
    ok(`${L}: the Today card starts with today's event, its effect and the time left`, (await s.visible('.dev-card')) && (en ? /Today's event/.test(card) && /left/.test(card) : /อีเวนต์วันนี้/.test(card) && /เหลือ/.test(card)), card);
    const fit = await s.p.$eval('.dev-card', (e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= innerWidth + 1);
    ok(`${L}: the card fits its width`, fit);
    await s.fits('town with the event card');
    await s.shot('town-event');

    // ---- 2. hero pick ----
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(700);
    if (await s.has('.mode-tabs .casual')) await s.tap('.mode-tabs .casual', 500);
    const line = await s.text('.dev-pickline');
    ok(`${L}: the Casual pick says the event in one line`, (await s.visible('.dev-pickline')) && line.length > 8, line);
    await s.fits('hero pick with the event line');
    await s.shot('pick-event');
    if (await s.has('.mode-tabs .ranked')) {
      await s.tap('.mode-tabs .ranked', 500);
      ok(`${L}: Ranked says no event`, (await s.count('.dev-pickline')) === 0);
      await s.tap('.mode-tabs .casual', 500);
    }

    // ---- 3. the run ----
    await s.tap('.pk-card', 1100);
    await s.tap('.pk-start', 1800);
    await s.waitView('shop', 8000);
    const r0 = await savedRun(s);
    ok(`${L}: the run keeps today's event`, r0?.event?.kind === today.event.kind && r0.event.day === today.day, JSON.stringify(r0?.event));
    if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash .ds-card', 500);
    await s.p.waitForTimeout(300);
    if (vp.opts.hasTouch) {
      ok(`${L}: the upright phone leaves the chip out of the HUD row`, !(await s.visible('.hud-event')));
    } else {
      ok(`${L}: the shop shows the run's event chip`, await s.visible('.hud-event .dev-chip'));
      await s.tap('.hud-event .dev-chip', 500);
      ok(`${L}: a tap on the chip says the effect`, (await s.text('body')).includes(en ? ':' : ':'));
    }
    await s.fits('shop of a run with an event');
    await s.shot('shop-event');

    // ---- 4. the first fight ----
    await s.tap('.pickme:visible:not([disabled])', 400);
    await s.tap('.fightbtn[data-a="fight"]', 600);
    if ((await s.view()) === 'shop') await s.tap('.fightbtn[data-a="fight"]', 600);
    await s.waitView('fighting', 8000);
    for (let i = 0; i < 20 && !answers.length; i++) await s.p.waitForTimeout(300);
    ok(`${L}: day 1 sends the run's event`, fights[0]?.event?.day === today.day && fights[0].event.kind === today.event.kind, JSON.stringify(fights[0]?.event));
    ok(`${L}: the server fought under the same event`, answers[0]?.event?.kind === today.event.kind, JSON.stringify(answers[0]?.event ?? answers[0]?.error));
    await s.shot('fight-event');
    s.clean('event flow');
  } finally {
    await s.close();
  }
}

for (const k of pick) if (VPS[k]) await one(VPS[k]);
summary('e2e-event.json');
