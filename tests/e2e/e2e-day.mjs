// Day-sized runs. Usage: node e2e-day.mjs <baseUrl> <outDir>   (see README.md; a fresh server)
// At 1280x800 (English), 844x390 and 390x844 (touch; Thai on the upright phone). One new player per viewport:
// 1. a new Casual run's day-1 shop: the day card says once "You can stop after any fight; your run waits in the
//    town", the shop says "one fight, about N min" (the default until a day is measured);
// 2. "Pick for me" buys with today's gold, the same undo toast takes all of it back, a second tap buys again; the
//    first use explains itself in one line; `pick_for_me` {day, n} is sent;
// 3. the day-1 fight (the desktop watches it at 1x and times it), then "Leave for now" on the result: the town, the
//    toast "Run saved · Day 2 waits for you", the same run still open, `run_leave` {day: 2};
// 4. a reload: the town shows the Day 2 card (the Today card's first row; the Play button on wide screens) with this
//    player's own measured minutes; a tap opens the day-2 shop of the same run, `day_card_tap` {day: 2}; the once-only
//    line does not come back; the server takes the day-2 fight (the run was never dropped);
// 5. a Ranked run's shop has no "Pick for me";
// 6. (desktop) the guided tutorial's shop has none either.
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const VPS = {
  desktop: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' },
  land: { ...VIEWPORTS.land, lang: 'en' },
  phone: { ...VIEWPORTS.phone, lang: 'th' },
};
const pick = (process.env.VP ?? 'desktop,land,phone').split(',');
const savedRun = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
const dayTime = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('mochi.dayTime') || 'null'));
/** a box that is on the screen */
const onScreen = (s, sel) =>
  s.p.evaluate((sel) => {
    const e = [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    // what a tap in its middle would hit: the element itself (or something inside it)
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, hit: !!top && (top === e || e.contains(top)), w: Math.round(r.width), h: Math.round(r.height), text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() };
  }, sel);
async function closeSplash(s) {
  if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash .ds-card', 500);
  await s.p.waitForTimeout(350);
}
/** press Fight (the first press may only point at a card that can still be bought) */
async function fight(s) {
  await s.tap('.fightbtn[data-a="fight"]', 600);
  if ((await s.view()) === 'shop') await s.tap('.fightbtn[data-a="fight"]', 600);
  return s.waitView('fighting', 8000);
}

async function flow(vp) {
  const L = vp.label;
  const en = vp.lang === 'en';
  const upright = vp.opts.viewport.height > vp.opts.viewport.width;
  const wide = !upright;
  // 'mochi.stopHint': the once-only line was not shown yet (lib.mjs keeps it away for the other scripts)
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang, 'mochi.stopHint': '0' } });
  const events = [];
  s.p.on('request', (r) => {
    if (!r.url().endsWith('/api/events') || r.method() !== 'POST' || !r.postData()) return;
    try { events.push(...(JSON.parse(r.postData()).events ?? [])); } catch { /* not ours */ }
  });
  const sent = async (e, f) => {
    for (let i = 0; i < 30 && !events.some((x) => x.e === e && f(x)); i++) await s.p.waitForTimeout(300);
    return events.filter((x) => x.e === e && f(x));
  };
  /** the size line the shop shows at this size */
  const SIZE = upright ? '.run-path .rp-size' : vp === VPS.land ? '.hud .hud-size' : '.sv-hero .sv-size';
  const PICK = '.pickme:visible';
  try {
    // ---- 1. a new Casual run: the day-1 shop ----
    await s.open();
    await s.waitView('town');
    await s.waitFor('.tn-nav', 6000);
    ok(`${L}: a town with no run: no day card, Play says Play`, (await s.count('[data-daycard]')) === 0);
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 1500);
    ok(`${L}: a Casual run starts in the day-1 shop`, await s.waitView('shop'));
    const stop = await s.text('.day-splash .ds-stop');
    ok(`${L}: day 1: the day card says once that the run can stop after any fight`, en ? /You can stop after any fight; your run waits in the town\./.test(stop) : /หยุดหลังไฟต์ไหนก็ได้ รอบนี้จะรออยู่ในเมือง/.test(stop), stop);
    const card = await onScreen(s, '.day-splash .ds-card');
    ok(`${L}: day 1: the card is on the screen and does not cover the shop's buttons`, !!card?.ok && (await s.p.evaluate(() => { const c = document.querySelector('.day-splash .ds-card')?.getBoundingClientRect(); const f = [...document.querySelectorAll('.fightbtn')].find((x) => x.getBoundingClientRect().width > 0)?.getBoundingClientRect(); return !!c && !!f && (c.bottom <= f.top || c.right <= f.left || c.left >= f.right); })), JSON.stringify(card));
    await s.shot('day1-card-stop-hint');
    ok(`${L}: the line is remembered as shown`, (await s.p.evaluate(() => localStorage.getItem('mochi.stopHint'))) === '1');
    await closeSplash(s);
    const size = await onScreen(s, SIZE);
    ok(`${L}: shop: "one fight, about 2 min" (nothing measured yet: the default)`, !!size?.ok && (en ? /one fight, about 2 min/ : /สู้ 1 ไฟต์ ราว 2 นาที/).test(size.text), JSON.stringify(size));

    // ---- 2. Pick for me ----
    const r0 = await savedRun(s);
    const pm = await onScreen(s, '.pickme');
    const rer = await onScreen(s, ".reroll");
    ok(`${L}: shop (Casual): the "Pick for me" button is on the screen, nothing over it, as tall as Reroll beside it (${pm?.h} px)`, !!pm?.ok && pm.hit && !!rer && pm.h >= rer.h && pm.h >= 36 && (en ? /Pick for me/ : /เลือกให้/).test(pm.text), JSON.stringify(pm));
    await s.fits('shop with Pick for me');
    await s.shot('shop-day1-pick-for-me');
    await s.tap(PICK, 700);
    const r1 = await savedRun(s);
    const boughtN = r1.skills.length - r0.skills.length;
    ok(`${L}: Pick for me buys with today's gold (${r0.gold} → ${r1.gold}, ${boughtN} skill${boughtN === 1 ? '' : 's'})`, boughtN >= 1 && r1.gold < r0.gold && r1.gold >= 0 && r1.rolls === r0.rolls && r1.id === r0.id, JSON.stringify({ gold: [r0.gold, r1.gold], skills: r1.skills.map((k) => k.id) }));
    const undo = await s.text('.undo-toast.on');
    ok(`${L}: the same undo toast as a buy, naming what was bought and the price`, (en ? /Picked for you: .+ −\d+.*Undo/ : /เลือกให้: .+ −\d+.*เลิกทำ/).test(undo), undo);
    const why = await s.text('#panel > .toast');
    ok(`${L}: the first use says in one line what it did`, en ? /Bought what fits your build’s lines with today’s gold · Undo takes it all back/.test(why) : /ซื้อการ์ดที่เข้ากับสายของ build ให้แล้วด้วยเงินวันนี้ · กดเลิกทำเพื่อคืนทั้งหมด/.test(why), why);
    await s.shot('picked-undo-toast');
    // Undo before anything that waits: the toast runs out after about 4 s (waiting for the event first made this flaky)
    await s.tap('.undo-toast.on .ut-undo', 700);
    const r2 = await savedRun(s);
    ok(`${L}: Undo takes the whole pick back (gold, skills and the shop's cards as before)`, JSON.stringify(r2) === JSON.stringify(r0), JSON.stringify({ gold: r2.gold, skills: r2.skills.length }));
    await s.tap(PICK, 700);
    const r3 = await savedRun(s);
    ok(`${L}: a second tap buys the same cards again, without the first-use line`, JSON.stringify(r3) === JSON.stringify(r1) && !(await s.has('#panel > .toast')), await s.text('#panel > .toast'));
    ok(`${L}: pick_for_me {day: 1, n: ${boughtN}} is sent once per tap`, (await (async () => { for (let i = 0; i < 30 && events.filter((x) => x.e === 'pick_for_me').length < 2; i++) await s.p.waitForTimeout(300); return events.filter((x) => x.e === 'pick_for_me' && x.day === 1 && x.n === boughtN).length === 2; })()), JSON.stringify(events.filter((x) => x.e === 'pick_for_me')));
    await s.p.waitForTimeout(4300); // the undo runs out
    const left = await s.p.evaluate(() => { const b = [...document.querySelectorAll('.pickme')].find((x) => x.getBoundingClientRect().width > 0); return b ? b.disabled : null; });
    ok(`${L}: nothing left to buy: the button is off`, left === true || (await savedRun(s)).gold >= 3, String(left));
    s.clean('pick for me');

    // ---- 3. the day-1 fight, then "Leave for now" ----
    const t0 = Date.now();
    ok(`${L}: the day-1 fight starts`, await fight(s));
    if (vp === VPS.desktop) {
      // watched to the end at the saved speed (1x): how long one fight takes
      const done = await s.waitView('result', 150000);
      console.log(`   ${L}: the day-1 fight took ${Math.round((Date.now() - t0) / 1000)} s at 1x (asked, found, played)`);
      ok(`${L}: the fight plays to its result`, done);
    } else {
      await s.tap('[data-a="skip"]', 1200);
      ok(`${L}: the fight (skipped) reaches its result`, await s.waitView('result', 8000));
    }
    await s.p.waitForTimeout(900);
    const leave = await onScreen(s, '.rv-leave');
    const next = await onScreen(s, '.rv-next');
    ok(`${L}: result: "Leave for now" is a second button beside the next-day one, on the screen, nothing over it`, !!leave?.ok && leave.hit && leave.h >= 40 && !!next?.ok && next.hit && (en ? /Leave for now/ : /พักไว้ก่อน/).test(leave.text), JSON.stringify({ leave, next }));
    ok(`${L}: result: the next-day button is still the big one`, !!next && !!leave && next.w * next.h > leave.w * leave.h, JSON.stringify({ next, leave }));
    await s.fits('result with Leave for now');
    await s.shot('result-leave-for-now');
    const before = await savedRun(s);
    await s.tap('.rv-leave', 1200);
    const toast = await s.text('.day-toast');
    ok(`${L}: Leave for now: the town, and the toast "Run saved · Day 2 waits for you"`, (await s.view()) === 'town' && (en ? /Run saved · Day 2 waits for you/ : /บันทึกรอบแล้ว · วันที่ 2 รอคุณอยู่/).test(toast), `${await s.view()} · ${toast}`);
    await s.shot('town-after-leave');
    await s.p.waitForTimeout(1800); // the farm has arrived and the town has redrawn itself
    ok(`${L}: the toast is still there after the town redrew itself`, (await s.text('.day-toast')) === toast && (await s.has('.tn-today .tn-row')), await s.text('.day-toast'));
    const after = await savedRun(s);
    ok(`${L}: the run is kept exactly as it was (same run, day 2, not ended)`, JSON.stringify(after) === JSON.stringify(before) && after.id === r0.id && after.day === 2 && !['won', 'dead'].includes(after.phase), JSON.stringify({ id: after?.id === r0.id, day: after?.day, phase: after?.phase }));
    ok(`${L}: run_leave {day: 2} is sent`, (await sent('run_leave', (x) => x.day === 2)).length === 1, JSON.stringify(events.filter((x) => x.e === 'run_leave')));
    const dt = await dayTime(s);
    ok(`${L}: this player's first day was timed in the browser (${dt?.s?.[0]} s)`, Array.isArray(dt?.s) && dt.s.length === 1 && dt.s[0] >= 5 && dt.s[0] <= 900, JSON.stringify(dt));
    const mins = Math.max(1, Math.min(9, Math.round(dt.s[0] / 60)));

    // ---- 4. a reload: the Day 2 card, a tap, the same run ----
    await s.p.reload({ waitUntil: 'load' });
    await s.p.waitForTimeout(2500);
    await s.waitFor('.tn-nav', 6000);
    ok(`${L}: after a reload the town opens (the run waits)`, (await s.view()) === 'town');
    const sizeRe = en ? new RegExp(`one fight, about ${mins} min`) : new RegExp(`สู้ 1 ไฟต์ ราว ${mins} นาที`);
    // an upright phone and the desktop show the Today card; a phone held sideways folds it (the Play button says it)
    const rowSel = '.tn-today .tn-row:has([data-daycard="today"])';
    const row = await onScreen(s, rowSel);
    const playL = await onScreen(s, '.tn-play .tn-play-l');
    const aria = await s.p.locator('.tn-play').first().getAttribute('aria-label');
    if (vp !== VPS.land) {
      ok(`${L}: town: the Today card's first row is the run's day: hero · Day 2 · n/10 wins, "one fight, about ${mins} min"`, !!row?.ok && (en ? /Day 2 · [01]\/10 wins/ : /วันที่ 2 · ชนะ [01]\/10/).test(row.text) && sizeRe.test(row.text), JSON.stringify(row));
      ok(`${L}: town: it is the first row of the card`, await s.p.evaluate(() => !!document.querySelector('.tn-today .tn-row')?.querySelector('[data-daycard="today"]')));
    }
    if (wide) ok(`${L}: town: the Play button says "Continue · Day 2" and "one fight, about ${mins} min"`, !!playL?.ok && (en ? /Continue · Day 2/ : /เล่นต่อ · วันที่ 2/).test(playL.text) && sizeRe.test(playL.text), JSON.stringify(playL));
    ok(`${L}: town: the Play button's label reads the whole line`, (en ? /Continue: Day 2 · [01]\/10 wins · one fight, about \d min/ : /เล่นต่อ: วันที่ 2 · ชนะ [01]\/10 · สู้ 1 ไฟต์ ราว \d นาที/).test(aria ?? ''), aria);
    await s.fits('town with the day card');
    await s.shot('town-day2-card');
    const src = vp === VPS.land ? 'play' : 'today';
    await s.tap(vp === VPS.land ? '.tn-play[data-a="enterArena"]' : `${rowSel} [data-daycard="today"]`, 1500);
    const back = await savedRun(s);
    // day 2 is a relic day: the relic choice comes first, then the shop
    const v2 = await s.view();
    ok(`${L}: a tap on the day card opens day 2 of the same run (its relic choice, then its shop)`, (v2 === 'shop' || v2 === 'relic') && back.id === r0.id && back.day === 2 && JSON.stringify(back) === JSON.stringify(after), `${v2} day ${back?.day}`);
    ok(`${L}: day_card_tap {day: 2, src: ${src}} is sent`, (await sent('day_card_tap', (x) => x.day === 2 && x.src === src)).length === 1, JSON.stringify(events.filter((x) => x.e === 'day_card_tap')));
    ok(`${L}: day 2: the once-only line does not come back`, (await s.count('.ds-stop')) === 0);
    await closeSplash(s);
    if (v2 === 'relic') {
      await s.shot('day2-relic');
      await s.tap('[data-a="relic"][data-i="0"]', 900);
      ok(`${L}: the relic picked, the day-2 shop opens`, await s.waitView('shop'));
      await closeSplash(s);
    }
    const size2 = await onScreen(s, SIZE);
    ok(`${L}: shop day 2: the size line uses this player's own minutes`, !!size2?.ok && sizeRe.test(size2.text), JSON.stringify(size2));
    await s.shot('shop-day2');
    if (await s.p.locator(`${PICK}:not([disabled])`).count()) await s.tap(PICK, 600);
    await s.p.waitForTimeout(4300);
    ok(`${L}: the day-2 fight of the same run starts (the server still knows the run)`, await fight(s), await s.text('#panel > .toast'));
    await s.tap('[data-a="skip"]', 1200);
    ok(`${L}: and reaches its result`, await s.waitView('result', 8000));
    ok(`${L}: the fight was the server's, not a local AI`, !(await s.has('.rv-offline')));
    // the page's own goodbye beacons are cut off by this script's reload: not a failed request of the game
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events .*ERR_ABORTED/.test(s.bad[i])) s.bad.splice(i, 1);
    s.clean('leave, reload, day card, day 2');

    // ---- 5. Ranked: no Pick for me ----
    await s.tap('[data-a="next"]', 900);
    for (let i = 0; i < 4 && (await s.view()) !== 'shop'; i++) {
      // a relic day or a last chance may come first
      const v = await s.view();
      if (v === 'relic') await s.tap('[data-a="relic"][data-i="0"]', 900);
      else if (v === 'lastchance') await s.tap('[data-a="lc"][data-i="supply"]', 800);
      else if (v === 'mark') await s.tap('[data-a="mark"][data-i="0"]', 700);
      else await s.p.waitForTimeout(500);
    }
    await closeSplash(s);
    await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
    await s.tap('[data-a="concedeYes"]', 1500);
    ok(`${L}: the Casual run is given up (to start a Ranked one)`, await s.waitView('over', 8000));
    await s.p.waitForTimeout(3200);
    await s.p.locator('.re-other[data-a="home"]').first().click({ force: true, timeout: 3000 }).catch(() => {});
    await s.p.waitForTimeout(1200);
    await s.waitFor('.pk-card', 5000);
    await s.pickMode('ranked');
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 1800);
    const rr = await savedRun(s);
    ok(`${L}: a Ranked run starts in its day-1 shop`, (await s.view()) === 'shop' && rr?.mode === 'ranked' && rr.day === 1, `${await s.view()} ${rr?.mode}`);
    await closeSplash(s);
    ok(`${L}: Ranked shop: no "Pick for me" anywhere`, (await s.count('.pickme')) === 0 && (await s.count('[data-a="pickForMe"]')) === 0);
    const sizeR = await onScreen(s, SIZE);
    ok(`${L}: Ranked shop: the day-size line is there all the same`, !!sizeR?.ok && sizeRe.test(sizeR.text), JSON.stringify(sizeR));
    await s.fits('Ranked shop');
    await s.shot('shop-ranked-no-pick');
    s.clean('ranked');
  } catch (e) {
    ok(`${L}: the flow ran through`, false, String(e).slice(0, 300));
    await s.shot('crash');
  } finally {
    await s.close();
  }
}

/** the guided tutorial's shop (a real first visit, the story skipped): no Pick for me, no once-only line used up */
async function guide(vp) {
  const L = `${vp.label} guide`;
  const s = await session(vp, { first: true, keys: { 'mm.story.prologue.v1': '1', 'mochi.lang': 'en' } });
  const step = () => s.p.evaluate(() => document.querySelector('.gd-root')?.getAttribute('data-step') ?? null);
  const waitStep = async (id, ms = 9000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if ((await step()) === id) { await s.p.waitForTimeout(450); return true; }
      await s.p.waitForTimeout(100);
    }
    return false;
  };
  try {
    await s.open();
    ok(`${L}: the guide is offered on a first visit`, await waitStep('welcome'));
    await s.p.locator('.gd-next').click();
    await waitStep('town');
    await s.p.waitForTimeout(500);
    const h = await s.p.locator('.gd-hole').boundingBox();
    await s.p.mouse.click(h.x + h.width / 2, h.y + h.height * 0.72);
    await waitStep('hero');
    await s.p.waitForTimeout(1300);
    await s.p.locator('.pk-card').first().click();
    await s.p.waitForTimeout(900);
    await s.p.locator('.pk-start').click();
    ok(`${L}: the guide reaches its shop step`, (await waitStep('buy1')) && (await s.view()) === 'shop');
    ok(`${L}: the guided shop has no "Pick for me"`, (await s.count('.pickme')) === 0);
    ok(`${L}: the once-only "stop after any fight" line is not used up by the guide`, (await s.count('.ds-stop')) === 0 && (await s.p.evaluate(() => localStorage.getItem('mochi.stopHint'))) === null);
    await s.shot('guide-shop-no-pick');
    s.clean('guide');
  } catch (e) {
    ok(`${L}: the flow ran through`, false, String(e).slice(0, 300));
  } finally {
    await s.close();
  }
}

for (const k of pick) if (VPS[k]) await flow(VPS[k]);
if (pick.includes('desktop')) await guide(VPS.desktop);
summary('e2e-day.json');
