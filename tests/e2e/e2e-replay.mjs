// The next run in one tap, and the one next goal. Usage: node e2e-replay.mjs <baseUrl> <outDir>   (see README.md)
// At 1280x800 (English), 844x390 and 390x844 (touch; Thai on the upright phone). One new player per viewport:
// 1. a new player's town has no "play again" shortcut;
// 2. a finished Casual run (7 wins, lost): the run end reads result → earnings → one next goal → Play again; the
//    button names the same hero and "Casual · free", one tap lands in the day-1 shop with that hero; a run in
//    progress hides the town shortcut;
// 3. the town shortcut (beside Play on wide screens, the Today card's first row on an upright phone) starts the same
//    hero in one tap;
// 4. the hero is not playable any more (not owned, not on today's rotation): the button says so and opens the hero pick;
// 5. a Ranked run: the button names the ticket (it starts at once only when the server's offer deals that hero again);
//    with no ticket left it says "Play again (Casual)" and starts a Casual run, nothing spent.
// The events `replay_tap` and `next_goal_shown` are read from what the page posts to /api/events.
// A run is started through the UI, then its saved state is turned into a finished run (like e2e-run-end.mjs); the
// reward call is answered by a stub.
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const VPS = {
  desktop: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' },
  land: { ...VIEWPORTS.land, lang: 'en' },
  phone: { ...VIEWPORTS.phone, lang: 'th' },
};
const pick = (process.env.VP ?? 'desktop,land,phone').split(',');
/** every hero id (src/sim/heroes.ts): one of them is neither owned nor on today's rotation for a new player */
const HEROES = ['assassin', 'duelist', 'knight', 'berserker', 'pyro', 'thornguard', 'witch', 'chrono', 'luckycat', 'sage'];

/** the open run's saved state → a finished one (lost 7–5), with notes for the end screen */
const finish = (s, patch = {}) =>
  s.p.evaluate((patch) => {
    const k = 'arena.run.v7';
    const r = JSON.parse(localStorage.getItem(k));
    const res = [1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 0, 0];
    r.log = res.map((w, i) => ({ day: i + 1, won: !!w, opp: `Mochi-${4100 + i}`, ai: false }));
    r.wins = 7; r.losses = 5; r.day = 12; r.phase = 'dead'; r.hp = 0; r.ghost = true; r.rating = 1188;
    r.id = `${r.id}-${Date.now()}`; // each finished run is its own (its reward is asked for once)
    Object.assign(r, patch);
    localStorage.setItem(k, JSON.stringify(r));
    localStorage.setItem(`mochi.fights.${r.id}`, JSON.stringify(r.log.map((l) => ({ day: l.day, won: l.won, opp: l.opp, score: l.day, text: `วันที่ ${l.day}`, textEn: `Day ${l.day}`, hit: 40 + l.day * 7 }))));
    return r.hero;
  }, patch);
const savedRun = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
/** reload (a finished run then waits behind Play) and open its end screen, the reveal over */
async function toRunEnd(s) {
  await s.p.reload({ waitUntil: 'load' });
  await s.p.waitForTimeout(1500);
  await s.waitFor('.tn-play', 6000);
  await s.tap('.tn-play[data-a="enterArena"]', 300);
  // a run whose reward came in no longer opens first after a reload: Play opens the hero pick, whose "Last run" opens it
  for (let i = 0; i < 20 && !['title', 'over'].includes(await s.view()); i++) await s.p.waitForTimeout(200);
  if ((await s.view()) === 'title') {
    await s.waitFor('.pk-last', 4000);
    await s.tap('.pk-last', 300);
  }
  await s.waitFor('.re-wrap', 8000);
  await s.waitFor('.re-dust:not(.pending)', 8000);
  await s.p.waitForTimeout(2800);
  return (await s.view()) === 'over';
}
const btn = async (s) => ({ go: await s.p.locator('.re-again').first().getAttribute('data-go').catch(() => null), text: await s.text('.re-again') });
/** the pulsing button is never "stable" for Playwright: a forced click, like a finger's tap */
async function tapAgain(s) {
  await s.p.locator('.re-again').first().click({ force: true, timeout: 3000 }).catch(() => {});
  await s.p.waitForTimeout(1500);
}
/** the town's shortcut: beside Play (wide) or the Today card's first row (upright) */
const AGAIN = '.tn-again:visible, .tn-row-again:visible [data-a="replay"]';
async function townAgain(s) {
  for (let i = 0; i < 20 && !(await s.p.locator(AGAIN).count()); i++) await s.p.waitForTimeout(300);
  return (await s.p.locator(AGAIN).count()) > 0;
}

async function flow(vp) {
  const L = vp.label;
  const en = vp.lang === 'en';
  const upright = vp.opts.viewport.height > vp.opts.viewport.width;
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang } });
  const events = [];
  s.p.on('request', (r) => {
    if (!r.url().endsWith('/api/events') || r.method() !== 'POST' || !r.postData()) return;
    try { events.push(...(JSON.parse(r.postData()).events ?? [])); } catch { /* not ours */ }
  });
  const sent = async (e, f) => {
    for (let i = 0; i < 30 && !events.some((x) => x.e === e && f(x)); i++) await s.p.waitForTimeout(300);
    return events.filter((x) => x.e === e && f(x));
  };
  await s.p.route('**/api/run/finish', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ already: false, reward: { stardust: 80 }, player: { stardust: 250, runs: 4, best: { wins: 7 } } }) }));
  let farm = null;
  s.p.on('response', async (r) => { if (/\/api\/farm(\?|$)/.test(r.url()) && r.status() === 200) farm = await r.json().catch(() => farm); });
  try {
    // ---- 1. a new player's town: nothing new on it ----
    await s.open();
    await s.waitView('town');
    await s.waitFor('.tn-nav', 6000);
    await s.p.waitForTimeout(1500);
    ok(`${L}: a new player's town has no "play again" shortcut`, (await s.count('.tn-again')) === 0 && (await s.count('.tn-row-again')) === 0);
    await s.shot('town-new-player');

    // ---- 2. a finished Casual run → the run end → one tap → the day-1 shop, the same hero ----
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 1800);
    ok(`${L}: a first run starts from the hero pick`, await s.waitView('shop'));
    const hero = await finish(s);
    ok(`${L}: the run end opens for the finished run`, await toRunEnd(s));
    let b = await btn(s);
    ok(`${L}: run end: "Play again" will start the same hero at once, and says "Casual · free"`, b.go === 'start' && (en ? /Play again · .+ Casual · free/ : /เล่นอีกรอบ · .+ ทั่วไป · ฟรี/).test(b.text), `${b.go} ${b.text}`);
    ok(`${L}: run end: "Other hero" beside it`, await s.visible('.re-other[data-a="home"]'));
    const goal = await s.text('.re-goal');
    ok(`${L}: run end: one next-goal card: the crown, the whole target and how short this run fell`, (await s.count('.re-goal')) === 1 && (en ? /NEXT GOAL.*moon crown for .+: 10 wins in one run \(this run: 7, 3 short\)/i : /เป้าต่อไป.*ชนะ 10 ในรอบเดียว \(รอบนี้ 7 ขาดอีก 3\)/).test(goal), goal);
    // the reading order on the screen: result → earnings → next goal → Play again (wide: the earnings head the right panel)
    const m = await s.p.evaluate(() => {
      const box = (q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) } : null; };
      return { ih: innerHeight, iw: innerWidth, title: box('.mm-over-title'), dust: box('.re-dust'), goal: box('.re-goal'), again: box('.re-again'), other: box('.re-other'), stats: document.querySelectorAll('.mm-statgrid').length, fold: document.querySelector('.re-fold')?.getAttribute('aria-expanded') };
    });
    ok(`${L}: run end: the result, the stardust, the goal and "Play again" are all on the first screen`, [m.title, m.dust, m.goal, m.again].every((x) => !!x && x.top >= 0 && x.bottom <= m.ih + 1 && x.left >= 0 && x.right <= m.iw + 1), JSON.stringify(m));
    ok(`${L}: run end: result, then the goal, then "Play again"${upright ? ' (the stardust between the result and the goal)' : ''}`, !!m.title && !!m.goal && !!m.again && m.title.top < m.goal.top && m.goal.bottom <= m.again.top + 1 && (!upright || (m.title.bottom <= m.dust.top && m.dust.bottom <= m.goal.top + 1)), JSON.stringify(m));
    ok(`${L}: run end: the four numbers, the build and the fight list are folded behind Details`, m.stats === 0 && m.fold === 'false' && (await s.count('.bc-wrap')) === 0 && (await s.count('.mm-hist')) === 0);
    await s.fits('run end');
    await s.shot('run-end');
    await s.tap('.re-fold', 500);
    ok(`${L}: run end: Details opens the numbers, the build and the fights in place`, (await s.text('.re-details .mm-statgrid')).includes('1188') && (await s.has('.re-details .bc-wrap')) && (await s.count('.re-details .mm-hist li')) === 12);
    await s.shot('run-end-details');
    await s.tap('.re-fold', 400);
    ok(`${L}: next_goal_shown is sent once, with the goal's kind`, (await sent('next_goal_shown', (x) => x.kind === 'crown')).length === 1 && events.filter((x) => x.e === 'next_goal_shown').length === 1, JSON.stringify(events.filter((x) => x.e === 'next_goal_shown')));
    await tapAgain(s);
    let r = await savedRun(s);
    ok(`${L}: one tap on "Play again": the day-1 shop with the same hero (Casual)`, (await s.view()) === 'shop' && r?.hero === hero && r.phase === 'shop' && r.day === 1 && r.wins === 0 && (r.mode ?? 'casual') === 'casual', `${await s.view()} ${hero} → ${r?.hero} day ${r?.day}`);
    await s.shot('shop-after-play-again');
    ok(`${L}: replay_tap {src: end, same: 1, mode: casual} is sent`, (await sent('replay_tap', (x) => x.src === 'end' && x.same === 1 && x.mode === 'casual')).length === 1, JSON.stringify(events.filter((x) => x.e === 'replay_tap')));
    await sent('run_start', (x) => events.indexOf(x) > events.findIndex((y) => y.e === 'replay_tap'));
    ok(`${L}: run_start follows with the same hero`, events.slice(events.findIndex((x) => x.e === 'replay_tap')).some((x) => x.e === 'run_start' && x.hero === hero && x.mode === 'casual'), JSON.stringify(events.filter((x) => x.e === 'run_start')));
    // a run in progress: Play says Continue, no shortcut
    await s.p.reload({ waitUntil: 'load' });
    await s.p.waitForTimeout(2500);
    ok(`${L}: town with a run in progress: no "play again" shortcut`, (await s.view()) === 'town' && (await s.p.locator(AGAIN).count()) === 0, await s.view());

    // ---- 3. the town shortcut ----
    await finish(s);
    ok(`${L}: the second run ends`, await toRunEnd(s));
    await s.tap('.re-sec [data-a="town"]:visible, .re-sec-alt [data-a="town"]:visible', 1500);
    await s.waitView('town');
    ok(`${L}: town after a finished run: the "play again" shortcut is there`, await townAgain(s));
    const where = await s.p.evaluate(() => ({ nav: !!document.querySelector('.tn-again')?.getClientRects().length, row: !!document.querySelector('.tn-row-again')?.getClientRects().length }));
    ok(`${L}: it sits ${upright ? "at the top of the Today card (upright phone)" : 'beside Play (wide screen)'}, once`, upright ? where.row && !where.nav : where.nav && !where.row, JSON.stringify(where));
    const label = (await s.p.locator(upright ? '.tn-row-again' : '.tn-again').first().innerText()).replace(/\s+/g, ' ');
    ok(`${L}: it names the hero and "Casual · free"`, (en ? /Play again.* Casual · free/ : /เล่นอีกรอบ.*ทั่วไป · ฟรี/).test(label), label);
    const tb = await s.p.locator(AGAIN).first().boundingBox();
    ok(`${L}: it is a finger-sized button inside the screen`, !!tb && tb.height >= 36 && tb.x >= 0 && tb.y >= 0 && tb.x + tb.width <= vp.opts.viewport.width + 1 && tb.y + tb.height <= vp.opts.viewport.height + 1, JSON.stringify(tb));
    await s.fits('town');
    await s.shot('town-play-again');
    await s.tap(AGAIN, 1800);
    r = await savedRun(s);
    ok(`${L}: one tap on it: the day-1 shop with the same hero`, (await s.view()) === 'shop' && r?.hero === hero && r.phase === 'shop' && r.day === 1 && r.wins === 0, `${await s.view()} ${hero} → ${r?.hero}`);
    ok(`${L}: replay_tap {src: town, same: 1} is sent`, (await sent('replay_tap', (x) => x.src === 'town' && x.same === 1 && x.mode === 'casual')).length === 1, JSON.stringify(events.filter((x) => x.e === 'replay_tap')));

    // ---- 4. the hero is not playable any more ----
    const usable = new Set([...(farm?.owned ?? []), ...(farm?.rotation ?? [])]);
    const gone = HEROES.find((h) => !usable.has(h)) ?? null;
    if (!farm || !gone) ok(`${L}: a hero outside the usable ones was found for the check`, false, JSON.stringify({ farm: !!farm, gone }));
    else {
      await finish(s, { hero: gone });
      const opened = await toRunEnd(s);
      b = await btn(s);
      if (!opened || !b.text) ok(`${L}: run end for a hero that is not usable any more`, false, `${opened} ${b.text} (${gone})`);
      else {
        ok(`${L}: hero gone: the button opens the hero pick and says why`, b.go === 'pick' && (en ? /Play again: choose a hero .+ is not playable today/ : /เล่นอีกรอบ: เลือกฮีโร่ .*เล่น .+ ไม่ได้/).test(b.text), `${b.go} ${b.text}`);
        await s.shot('run-end-hero-gone');
        await tapAgain(s);
        ok(`${L}: hero gone: one tap opens the hero pick (3 cards), never a dead end`, (await s.view()) === 'title' && (await s.count('.pk-card')) === 3, await s.view());
        ok(`${L}: replay_tap {same: 0} for it`, (await sent('replay_tap', (x) => x.src === 'end' && x.same === 0)).length === 1);
        await s.tap('.pickv [data-a="town"]', 1500);
        await s.waitView('town');
        await s.p.waitForTimeout(1500);
        ok(`${L}: hero gone: the town has no shortcut (Play's hero pick is the way)`, (await s.p.locator(AGAIN).count()) === 0);
        await s.tap('.tn-play[data-a="enterArena"]', 1200);
        await s.waitFor('.pk-card', 5000);
        await s.tap('.pk-card', 900);
        await s.tap('.pk-start', 1800);
      }
    }

    // ---- 5. Ranked: the ticket is on the button; with none left, Casual, said on the button ----
    if ((await s.view()) === 'shop') {
      const h2 = await finish(s, { mode: 'ranked' });
      ok(`${L}: a finished Ranked run opens its end screen`, await toRunEnd(s));
      await s.p.waitForTimeout(1500); // the server's Ranked offer
      b = await btn(s);
      ok(`${L}: Ranked with a ticket: the button names the ticket (${b.go === 'start' ? 'the offer deals the hero again: starts at once' : 'another offer: the Ranked hero pick'})`, (en ? /Ranked.*uses 1 ticket/ : /แรงค์.*ใช้ตั๋ว 1 ใบ/).test(b.text) && (b.go === 'start' || b.go === 'pick'), `${b.go} ${b.text}`);
      await s.shot('run-end-ranked');
      // no ticket left: the farm answers with 0
      await s.p.route(/\/api\/farm(\?|$)/, async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const res = await route.fetch();
        const j = await res.json();
        await route.fulfill({ response: res, json: { ...j, runLimit: true, runsLeft: 0 } });
      });
      ok(`${L}: the same run end with no ticket left`, await toRunEnd(s));
      b = await btn(s);
      ok(`${L}: Ranked, no ticket: "Play again (Casual)" with the same hero, and it says no ticket`, b.go === 'start' && (en ? /Play again \(Casual\) · .+ no Ranked ticket · Casual is free/ : /เล่นอีกรอบ \(ทั่วไป\) · .+ไม่มีตั๋วแรงค์/).test(b.text), `${b.go} ${b.text}`);
      await s.shot('run-end-ranked-no-ticket');
      await tapAgain(s);
      r = await savedRun(s);
      ok(`${L}: one tap: a Casual run with the same hero in the day-1 shop, no ticket asked for`, (await s.view()) === 'shop' && r?.hero === h2 && r.mode === 'casual' && r.day === 1, `${await s.view()} ${h2} → ${r?.hero} ${r?.mode}`);
      ok(`${L}: replay_tap {same: 0, mode: casual} for the fallback`, (await sent('replay_tap', (x) => x.src === 'end' && x.same === 0 && x.mode === 'casual')).length >= 1);
    } else ok(`${L}: a run is open for the Ranked checks`, false, await s.view());
    // this script reloads the page many times: an event batch on its way at that moment is cut off (not a fault of the page)
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events /.test(s.bad[i])) s.bad.splice(i, 1);
    s.clean('replay');
  } finally {
    await s.close();
  }
}

for (const k of pick) if (VPS[k]) await flow(VPS[k]);
summary('e2e-replay.json');
