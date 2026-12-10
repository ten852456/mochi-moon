// Moon Sprint (sim v23: the 5-win Casual run). Usage: node e2e-sprint.mjs <baseUrl> <outDir>   (README.md; a fresh server)
// At 1280x800 (English) and 390x844 (touch, Thai). One new player per viewport:
// 1. the hero pick's moon names the Sprint until the player chooses; a tap on it opens one card per mode: "Sprint ·
//    5 wins · ~14 min", "Classic · 10 wins · ~25 min" (2 min a day until this player's days are measured), Ranked;
//    nothing overlaps, with a hero card closed and open; Ranked keeps the Casual run's size;
// 2. Sprint is chosen and remembered; the run starts on the day-1 relic the server dealt, with 8 HP and 9 gold;
//    `run_start` carries rules: sprint; the shop counts wins of 5 and the ult's Lv2 asks for 1 Lv3;
// 3. the run is played to its end through the UI (Pick for me, Fight, Skip): the server takes every fight;
//    the end screen has 5 stars; the server pays it as a Sprint;
// 4. "Play again" starts another Sprint with the same hero;
// 5. a second player: Classic starts as before (no day-1 relic, 16 HP, wins of 10) and the server takes its fight.
import { ok, session, summary } from './lib.mjs';

const VPS = {
  desktop: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' },
  phone: { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, lang: 'th' },
};
const pick = (process.env.VP ?? 'desktop,phone').split(',');
const savedRun = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
/** boxes on the screen that a tap in their middle reaches, and whether any two of them overlap */
const boxes = (s, sels, passive = ['.pk-title', '.pk-rules', '.rules-note']) =>
  s.p.evaluate(({ sels, passive }) => {
    const out = [];
    for (const sel of sels) {
      for (const e of document.querySelectorAll(sel)) {
        const r = e.getBoundingClientRect();
        if (!r.width || getComputedStyle(e).visibility === 'hidden' || Number(getComputedStyle(e).opacity) < 0.1) continue;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        out.push({ sel, l: r.left, t: r.top, r: r.right, b: r.bottom, on: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, hit: !!top && (top === e || e.contains(top)) });
      }
    }
    const over = [];
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i], b = out[j];
        if (a.sel === b.sel && a.sel === '.pk-card') continue; // the three cards are dealt as a fan
        if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) over.push(`${a.sel} x ${b.sel}`);
      }
    return { n: out.length, off: out.filter((x) => !x.on).map((x) => x.sel), covered: out.filter((x) => !x.hit && !passive.includes(x.sel)).map((x) => x.sel), over };
  }, { sels, passive });
const closeSplash = async (s) => {
  if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash .ds-card', 500);
  await s.p.waitForTimeout(300);
};

/** one step of a run from whatever screen is up; returns the view it acted on */
async function step(s) {
  const v = await s.view();
  if (v === 'relic') await s.tap('.rl-take', 700);
  else if (v === 'shop') {
    await closeSplash(s);
    await s.tap('.pickme:visible:not([disabled])', 400);
    await s.tap('.fightbtn[data-a="fight"]', 600);
    if ((await s.view()) === 'shop') await s.tap('.fightbtn[data-a="fight"]', 600);
    await s.waitView('fighting', 8000);
  } else if (v === 'fighting') {
    await s.tap('[data-a="skip"]', 900);
    await s.waitView('result', 8000);
  } else if (v === 'result') await s.tap('.rv-next', 900);
  else if (v === 'lastchance') await s.tap('[data-a="lc"]', 900);
  else if (v === 'mark') await s.tap('[data-a="mark"]', 900);
  else await s.p.waitForTimeout(400);
  return v;
}

async function toPick(s) {
  await s.open();
  await s.waitView('town');
  await s.waitFor('.tn-nav', 6000);
  await s.tap('.tn-play[data-a="enterArena"]', 1200);
  await s.waitFor('.pk-card', 5000);
  await s.p.waitForTimeout(900);
}

async function sprint(vp) {
  const L = vp.label;
  const en = vp.lang === 'en';
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang, 'mochi.rules': null } });
  const events = [];
  const fights = [];
  s.p.on('request', (r) => {
    if (r.method() !== 'POST' || !r.postData()) return;
    try {
      if (r.url().endsWith('/api/events')) events.push(...(JSON.parse(r.postData()).events ?? []));
      if (r.url().endsWith('/api/fight')) fights.push(JSON.parse(r.postData()));
    } catch { /* not ours */ }
  });
  let finish = null;
  s.p.on('response', async (r) => {
    if (r.url().endsWith('/api/run/finish')) finish = await r.json().catch(() => null);
  });
  const sent = async (e, f) => {
    for (let i = 0; i < 30 && !events.some((x) => x.e === e && f(x)); i++) await s.p.waitForTimeout(300);
    return events.filter((x) => x.e === e && f(x));
  };
  try {
    // ---- 1. the choice: the moon above the heroes names the mode, a tap on it opens one card per mode ----
    await toPick(s);
    const chip = (await s.text('.amm-chip')).replace(/\s+/g, ' ').trim();
    ok(`${L}: with no choice made yet the moon names the Sprint, 5 wins, ~14 min`, (await s.p.evaluate(() => localStorage.getItem('mochi.rules'))) === null && (en ? /Sprint.*5 wins · ~14 min/ : /สปรินต์.*ชนะ 5 · ~14 นาที/).test(chip) && (await s.count('.amm-moon.amm-sprint')) === 1, chip);
    let b = await boxes(s, ['.amm-moon', '.amm-chip', '.pk-card', '.pk-title', '.pk-rules', '.pk-top .back', '.pk-top .name']);
    ok(`${L}: pick (no card open): the moon, its chip, the cards and the title are on the screen, reachable, none over another`, b.n >= 7 && !b.off.length && !b.covered.length && !b.over.length, JSON.stringify(b));
    await s.fits('hero pick with the moon');
    await s.shot('pick-moon-default');
    ok(`${L}: a tap on the moon opens the mode cards`, await s.pickMode('sprint', { keepOpen: true }));
    await s.p.waitForTimeout(500);
    const cards = await s.p.$$eval('.amm-card', (bs) => bs.map((c) => ({ id: c.getAttribute('data-i'), on: c.classList.contains('on'), meta: (c.querySelector('.amm-meta')?.textContent ?? '').trim(), note: (c.querySelector('.amm-note')?.textContent ?? '').trim() })));
    const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
    ok(`${L}: the moon offers Sprint (chosen), Classic and Ranked with their sizes`, cards.length === 3 && byId.sprint?.on && !byId.classic?.on && (en
      ? byId.sprint.meta === '5 wins · ~14 min' && byId.classic.meta === '10 wins · ~25 min'
      : byId.sprint.meta === 'ชนะ 5 · ~14 นาที' && byId.classic.meta === 'ชนะ 10 · ~25 นาที'), JSON.stringify(cards));
    ok(`${L}: the Classic card says what only Classic gives`, byId.classic?.note === (en ? 'Hero Book, crowns and Tower: Classic only' : 'สมุดฮีโร่ มงกุฎ หอคอย: คลาสสิกเท่านั้น'), byId.classic?.note);
    b = await boxes(s, ['.amm-card', '.amm-keep'], []);
    ok(`${L}: the mode cards and Keep are on the screen, reachable, none over another`, b.n >= 4 && !b.off.length && !b.covered.length && !b.over.length, JSON.stringify(b));
    await s.shot('pick-moon-cards');
    await s.tap('.amm-card[data-a="moonPick"][data-i="classic"]', 1600);
    ok(`${L}: Classic chosen: the pick says 10 wins and 16 HP, and the choice is remembered`, /10/.test(await s.text('.pk-rules')) && /16 HP/.test(await s.text('.pk-rules')) && (await s.p.evaluate(() => localStorage.getItem('mochi.rules'))) === 'classic' && (await s.count('.amm-moon.amm-classic')) === 1, await s.text('.pk-rules'));
    await s.shot('pick-choice-classic');
    await s.pickMode('sprint');
    const head = await s.text('.pk-rules');
    ok(`${L}: Sprint chosen: the pick says 5 wins and 8 HP, and the choice is remembered`, /5/.test(head) && /8 HP/.test(head) && (await s.p.evaluate(() => localStorage.getItem('mochi.rules'))) === 'sprint' && (await s.count('.amm-moon.amm-sprint')) === 1, head);
    await s.shot('pick-choice-sprint');
    await s.pickMode('ranked');
    ok(`${L}: Ranked says 10 wins, 16 HP and keeps the Casual run's size`, /10/.test(await s.text('.pk-rules')) && /16 HP/.test(await s.text('.pk-rules')) && (await s.count('.amm-moon.amm-ranked')) === 1 && (await s.p.evaluate(() => localStorage.getItem('mochi.rules'))) === 'sprint', await s.text('.pk-rules'));
    await s.pickMode('sprint');
    ok(`${L}: back on Casual the choice is still Sprint`, (await s.count('.amm-moon.amm-sprint')) === 1);
    await s.p.waitForTimeout(900);
    await s.tap('.pk-card', 1100);
    b = await boxes(s, ['.amm-chip', '.pk-start', '.pk-return', '.pk-card.focused', '.pk-stats']);
    const start = (await s.text('.pk-start')).trim();
    ok(`${L}: pick (a card open): the moon's chip, the card, the radar and Start are on the screen, reachable, none over another; Start names the Sprint`, b.n >= 4 && !b.off.length && !b.covered.length && !b.over.length && (en ? /Start Sprint/ : /เริ่มสปรินต์/).test(start), `${start} ${JSON.stringify(b)}`);
    await s.shot('pick-card-open-sprint');

    // ---- 2. the start ----
    await s.tap('.pk-start', 1800);
    ok(`${L}: a Sprint starts on its day-1 relic`, await s.waitView('relic', 8000), await s.view());
    const r0 = await savedRun(s);
    ok(`${L}: the run is a Sprint: 8 HP, 9 gold, day 1, an offer of 3 relics from the server`, r0?.rules === 'sprint' && r0.hp === 8 && r0.gold === 9 && r0.day === 1 && r0.relicOffer?.length === 3 && Array.isArray(r0.relicRe), JSON.stringify({ rules: r0?.rules, hp: r0?.hp, gold: r0?.gold, offer: r0?.relicOffer }));
    ok(`${L}: run_start {rules: sprint} is sent`, (await sent('run_start', (x) => x.rules === 'sprint' && x.mode === 'casual')).length === 1, JSON.stringify(events.filter((x) => x.e === 'run_start')));
    await s.fits('day-1 relic');
    await s.shot('sprint-day1-relic');
    await s.tap('.rl-take', 900);
    ok(`${L}: the relic is taken and the day-1 shop opens`, (await s.waitView('shop')) && (await savedRun(s)).relics?.length === 1);
    await closeSplash(s);
    const hud = await s.text('.hud');
    ok(`${L}: the shop counts wins of 5 and HP of 8`, /0\s*\/\s*5/.test(hud) && /8\s*\/\s*8/.test(hud) && (await s.count('.hud-star')) === 5, hud);
    const ult = await s.p.getAttribute('.ult-chk', 'aria-label');
    const need = await s.p.$$eval('.ult-chk .uc-step', (xs) => (xs[1]?.textContent ?? '').replace(/s+/g, ' '));
    ok(`${L}: the ult's Lv2 step asks for 1 Lv3 ("Lv3 0/1")`, need.includes('Lv3 0/1'), `${need} | ${ult ?? ''}`);
    const path = await s.text('.run-path');
    ok(`${L}: the run path says wins of 5`, /0\/5/.test(path), path);
    ok(`${L}: the run path ends in the Sprint's bolt, not a crown`, (await s.count('.run-path .rp-sprint')) === 1 && (await s.count('.run-path .rp-crown')) === 0);
    await s.fits('Sprint shop');
    await s.shot('sprint-day1-shop');
    s.clean('sprint start');

    // ---- 3. to the end ----
    let last = '';
    for (let i = 0; i < 160 && (await s.view()) !== 'over'; i++) last = await step(s);
    const end = await savedRun(s);
    ok(`${L}: the Sprint is played to its end through the UI (${end?.wins}-${end?.losses}, ${end?.log?.length} days)`, (await s.view()) === 'over' && (end.phase === 'won' ? end.wins === 5 : end.phase === 'dead' && end.wins < 5), `${await s.view()} after ${last}: ${JSON.stringify({ phase: end?.phase, wins: end?.wins, hp: end?.hp })}`);
    ok(`${L}: the server took every fight (none against a local AI)`, fights.length === end.log.length && fights[0]?.rules === 'sprint' && fights[0].build?.rules === 'sprint' && !end.log.some((l) => l.offline), `${fights.length} requests, ${end.log.length} days`);
    await s.p.waitForTimeout(4200); // the reveal
    ok(`${L}: the end screen has 5 stars, ${end.wins} of them on`, (await s.count('.re-star')) === 5 && (await s.count('.re-star.on')) === end.wins);
    ok(`${L}: the server paid the run as a Sprint (rules: sprint, target 5, no Moon Points)`, finish?.reward?.rules === 'sprint' && finish.reward.target === 5 && finish.reward.stardust > 0 && !finish.reward.moon, JSON.stringify(finish?.reward));
    const marks = await s.p.evaluate(() => ({ crown: document.querySelectorAll('.mm-over-hero .re-crown:not(.re-sprint)').length, bolt: document.querySelectorAll('.mm-over-hero .re-sprint').length, card: !!document.querySelector('[data-card] img[alt*="rown"], [data-card] img[alt*="มงกุฎ"]') }));
    ok(`${L}: no crown on the hero after a Sprint (${end.phase === 'won' ? 'a clear wears the bolt' : 'not cleared: no mark'})`, marks.crown === 0 && marks.bolt === (end.phase === 'won' ? 1 : 0) && !marks.card, JSON.stringify(marks));
    ok(`${L}: the Sprint pays half of Classic at the same progress, no flawless bonus (${finish?.reward?.base} for ${end.wins} wins)`, finish?.reward?.base === [3, 8, 18, 33, 50, 80][end.wins] && !finish.reward.flawless, JSON.stringify(finish?.reward));
    const again = (await s.text('.re-again')).trim();
    ok(`${L}: "Play again" says it is a Sprint`, en ? /Play again · .+Sprint · 5 wins · free/.test(again) : /เล่นอีกรอบ · .+สปรินต์ · ชนะ 5 · ฟรี/.test(again), again);
    await s.fits('Sprint end screen');
    await s.shot('sprint-end');
    s.clean('sprint run');

    // ---- 4. play again ----
    await s.p.locator('.re-again').first().click({ force: true, timeout: 3000 }).catch(() => {}); // the button pulses: no waiting for it to hold still
    await s.p.waitForTimeout(2200);
    for (let i = 0; i < 20 && !['relic', 'shop'].includes(await s.view()); i++) await s.p.waitForTimeout(300);
    const r2 = await savedRun(s);
    ok(`${L}: Play again starts another Sprint with the same hero`, r2?.id !== end.id && r2.rules === 'sprint' && r2.hero === end.hero && r2.hp === 8 && r2.day === 1 && (await s.view()) === 'relic', JSON.stringify({ view: await s.view(), rules: r2?.rules, hero: r2?.hero, was: end.hero }));
    ok(`${L}: the choice is still Sprint`, (await s.p.evaluate(() => localStorage.getItem('mochi.rules'))) === 'sprint');
    await s.shot('sprint-again');
    s.clean('play again');
  } catch (e) {
    ok(`${L}: sprint flow ran to the end`, false, String(e).slice(0, 300));
    await s.shot('sprint-crash');
  }
  await s.close();
}

async function classic(vp) {
  const L = `${vp.label} classic`;
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang, 'mochi.rules': null } });
  const fights = [];
  s.p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/fight') && r.postData()) fights.push(JSON.parse(r.postData()));
  });
  try {
    await toPick(s);
    ok(`${L}: Classic is picked on the moon`, await s.pickMode('classic'));
    await s.p.waitForTimeout(900);
    await s.tap('.pk-card', 1000);
    ok(`${L}: with Classic chosen, Start is the plain Start`, !/Sprint|สปรินต์/.test(await s.text('.pk-start')), await s.text('.pk-start'));
    await s.tap('.pk-start', 1800);
    ok(`${L}: Classic chosen: a Casual run is Classic: the day-1 shop, no relic`, await s.waitView('shop', 8000), await s.view());
    const r0 = await savedRun(s);
    ok(`${L}: 16 HP, 7 gold (+1 for the lucky cat), no rules mark`, r0 && r0.rules === undefined && r0.hp === 16 && (r0.gold === 7 || r0.gold === 8) && !r0.relicOffer?.length, JSON.stringify({ rules: r0?.rules, hp: r0?.hp, gold: r0?.gold }));
    await closeSplash(s);
    const hud = await s.text('.hud');
    ok(`${L}: the shop counts wins of 10 and HP of 16`, /0\s*\/\s*10/.test(hud) && /16\s*\/\s*16/.test(hud) && (await s.count('.hud-star')) === 10, hud);
    await s.shot('classic-day1-shop');
    await step(s);
    await step(s);
    ok(`${L}: the server takes the day-1 fight, sent without a rules mark`, (await s.view()) === 'result' && fights.length === 1 && fights[0].rules === undefined && fights[0].build.rules === undefined, `${await s.view()} ${fights.length}`);
    await step(s);
    for (let i = 0; i < 6 && (await s.view()) !== 'relic'; i++) await step(s);
    ok(`${L}: the first relic comes on day 2`, (await s.view()) === 'relic' && (await savedRun(s)).day === 2, `${await s.view()} day ${(await savedRun(s)).day}`);
    s.clean('classic run');
  } catch (e) {
    ok(`${L}: classic flow ran to the end`, false, String(e).slice(0, 300));
  }
  await s.close();
}

for (const k of pick) {
  if (!VPS[k]) continue;
  await sprint(VPS[k]);
  await classic(VPS[k]);
}
summary('e2e-sprint.json');
