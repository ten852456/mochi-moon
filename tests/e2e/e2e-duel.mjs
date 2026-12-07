// Moon Duel and the defense rematch (features/town/duelCard.ts, server routes/duel.ts), in a real browser.
// Player A plays one fight in the browser and gives up (a saved build and a finished run). Back in town the Today
// card has the Moon Duel row: one tap fights today's duel in the normal fight scene, the result says what it paid, the
// row then says done with the streak and offers practice (which pays nothing). Another player then beats A's saved
// build through the API: the "While you were away" card gets a Rematch button, the rematch plays, and the button is
// gone after it. A player with no saved build reads how to get one. The row and the card stay inside the Today card.
// Usage: node e2e-duel.mjs <baseUrl> <outDir>   on a fresh server (VP=phone,desk picks viewports). See README.md.
import { BASE, ok, session, summary } from './lib.mjs';

const VPS = {
  phone: { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  desk: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } } },
};
const vps = (process.env.VP ?? 'phone,desk').split(',').map((k) => VPS[k]).filter(Boolean);

const get = (u) => fetch(BASE + u).then((r) => r.json());
const post = async (u, b) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return [r.status, await r.json().catch(() => ({}))];
};
const BUILD = { hero: 'knight', skills: [{ id: 'strike', v: '' }, { id: 'shield', v: '' }] };
const ATTACKER = `e2e-duel-att-${Date.now()}`;
let attacks = 0;
const STARTERS = ['knight', 'pyro', 'assassin', 'duelist'];
/**
 * The attacker fights day 1 with new runs until `pid` has a lost result that can be fought again. Which saved build
 * a fight meets is random among the closest, and A's build may win: the attacker takes each starter hero in turn.
 */
async function attackUntilLoss(pid, tries = 160) {
  for (let i = 0; i < tries; i++) {
    if (i % 3 === 0) {
      const d = await get('/api/defense?playerId=' + pid);
      if (d.latest?.some((e) => !e.won && e.rematch)) return d;
    }
    const [st, j] = await post('/api/fight', { runId: `${ATTACKER}-r${attacks++}`, playerId: ATTACKER, name: 'Nok', day: 1, rating: 1000, build: { ...BUILD, hero: STARTERS[i % STARTERS.length] } });
    if (st !== 200) {
      console.log('attacker fight refused', st, JSON.stringify(j).slice(0, 120));
      break;
    }
  }
  return get('/api/defense?playerId=' + pid);
}

const buyable = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
async function dismissSplash(s) {
  if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
}
/** town → a new casual run → one fight → give up: ends on the run end page */
async function oneFightRun(s) {
  await s.open();
  await s.waitView('town');
  await s.tap('.tn-play[data-a="enterArena"]', 1200);
  await s.waitFor('.pk-card', 6000);
  await s.p.waitForTimeout(700);
  await s.tap('.pk-card', 800);
  await s.tap('.pk-start', 1800);
  await s.waitView('shop');
  await dismissSplash(s);
  // one skill only: a light build, so that an attacker with two skills soon beats it (the rematch needs a lost result)
  if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
  await s.tap(buyable, 450);
  await s.tap('[data-a="fight"]', 600);
  if ((await s.view()) === 'shop') await s.tap('[data-a="fight"]', 600);
  await s.waitView('fighting', 5000);
  await s.tap('[data-a="skip"]', 1200);
  await s.waitView('result', 5000);
  await s.tap('[data-a="next"]', 900);
  for (let i = 0; i < 5 && (await s.view()) !== 'shop'; i++) {
    if ((await s.view()) === 'relic') await s.tap('[data-a="relic"][data-i="-1"]', 800);
    else await s.p.waitForTimeout(600);
  }
  await dismissSplash(s);
  await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
  await s.tap('[data-a="concedeYes"]', 1500);
  return s.waitView('over');
}

/** the Today card is folded on short screens and behind the Idle tab on upright phones */
async function showToday(s) {
  if (await s.visible('.tn-today')) return true;
  if (await s.visible('.tn-fold-b[data-i="today"]')) await s.tap('.tn-fold-b[data-i="today"]', 600);
  else if (await s.visible('[data-a="townTab"][data-i="today"]')) await s.tap('[data-a="townTab"][data-i="today"]', 600);
  return s.visible('.tn-today');
}
/** open the town and wait for the Today card's rows and the Moon Duel row (and, when `away`, the away card) */
async function town(s, away = false) {
  await s.open();
  await s.waitView('town');
  await s.waitFor('.tn-nav', 6000);
  await showToday(s);
  await s.waitFor('.tn-today .tn-row', 8000);
  await s.waitFor('.tn-today .tn-duel', 6000);
  if (away) await s.waitFor('.tn-today .away-re', 6000);
  await s.p.waitForTimeout(600);
  await showToday(s);
}

/** where `sel` sits in the Today card: inside it, over no other row, its button finger sized and on top, text readable */
const layout = (s, sel, btnSel) =>
  s.p.evaluate(
    ([sel, btnSel]) => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
      };
      const hit = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
      const el = document.querySelector(sel);
      const today = document.querySelector('.tn-today');
      if (!el || !today) return null;
      el.scrollIntoView({ block: 'nearest' });
      const c = box(el);
      const t = box(today);
      // the other blocks of the Today card (a block that contains this one, or is inside it, is not "another")
      const others = [...today.querySelectorAll('.fsteps, .tn-row, .tn-card-h, .fwarn, .away, .dl-pick')].filter((o) => o !== el && !o.contains(el) && !el.contains(o) && hit(box(o), c)).map((o) => o.className);
      const btn = btnSel ? el.querySelector(btnSel) : null;
      const bb = btn ? box(btn) : null;
      const top = bb ? document.elementFromPoint(bb.x + bb.w / 2, bb.y + bb.h / 2) : null;
      const texts = [...el.querySelectorAll('.tn-rt, .tn-rt small, .away-re > span, .dl-bt small, .dl-pick > small')];
      const fonts = texts.map((x) => parseFloat(getComputedStyle(x).fontSize));
      // the label and the button of a row never overlap
      const label = el.querySelector('.tn-rt, .away-re > span');
      return {
        inToday: c.x >= t.x - 0.5 && c.r <= t.r + 0.5,
        inScreen: c.x >= 0 && c.r <= innerWidth + 0.5 && c.y >= 0 && c.b <= innerHeight + 0.5,
        others,
        btn: bb ? { w: Math.round(bb.w), h: Math.round(bb.h), top: top === btn || !!btn.contains(top), inside: bb.x >= c.x - 0.5 && bb.r <= c.r + 0.5 } : null,
        clash: !!(label && bb && hit(box(label), bb)),
        minFont: fonts.length ? Math.min(...fonts) : 0,
        size: `${Math.round(c.w)}x${Math.round(c.h)} at ${Math.round(c.x)},${Math.round(c.y)}`,
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
      };
    },
    [sel, btnSel],
  );
const layoutOk = (lay, minBtn = 30) => !!lay && lay.inToday && lay.inScreen && lay.others.length === 0 && !lay.clash && lay.minFont >= 11 && (!lay.btn || (lay.btn.top && lay.btn.inside && lay.btn.h >= minBtn));

/** the duel's fight plays as a replay in the fight scene; skip it and land on its result */
async function watchDuel(s) {
  const playing = await s.waitView('replay', 8000);
  await s.p.waitForTimeout(1200);
  const stage = await s.p.evaluate(() => !!document.querySelector('#stage canvas, canvas'));
  await s.shot('duel-fight-scene');
  await s.tap('[data-a="skip"]', 1200);
  const done = await s.waitView('replayDone', 8000);
  return playing && stage && done;
}

async function run(vp) {
  const L = vp.label;
  // another player's saved day-1 build: the duel's opponent pool
  const OPP = `e2e-duel-opp-${Date.now()}`;
  await post('/api/fight', { runId: OPP + '-r', playerId: OPP, name: 'Ploy', day: 1, rating: 1000, build: { hero: 'pyro', skills: [{ id: 'strike', v: '' }, { id: 'shield', v: '' }] } });

  const s = await session(vp, { keys: { 'mochi.lang': 'en' }, locale: 'en-US' });
  try {
    ok(`${L}: A: one fight, then give up → the run end (a saved build, a finished run)`, await oneFightRun(s), await s.view());
    const pid = await s.p.evaluate(() => localStorage.getItem('mochi.pid'));
    const v0 = await get('/api/duel?playerId=' + pid);
    ok(`${L}: the server offers A's saved build for a duel, today's duel is open`, v0.builds?.length === 1 && v0.done === false && v0.streak === 0, JSON.stringify(v0));
    const farm0 = await get('/api/farm?playerId=' + pid);
    const events = [];
    s.p.on('request', (r) => { if (r.url().includes('/api/events')) events.push(r.postData() ?? ''); });

    // ---------- the row: today's duel is ready ----------
    await town(s);
    let lay = await layout(s, '.tn-today .tn-duel', '.tn-act');
    ok(`${L}: Today has one Moon Duel row: today's fight, what it pays, a Duel button`, (await s.count('.tn-duel')) === 1 && !!lay && /Moon Duel: today's fight/.test(lay.text) && /win \+12 · loss \+5/.test(lay.text) && /Duel$/.test(lay.text), lay?.text ?? 'no row');
    ok(`${L}: the row is inside Today and the screen, over nothing, its button on top and 30 px or taller, text 11 px or more`, layoutOk(lay), JSON.stringify(lay));
    await s.shot('duel-row-ready');
    await s.fits('town with the duel row');

    // ---------- today's duel ----------
    await s.tap('.tn-duel [data-a="duelOpen"]', 300);
    ok(`${L}: one tap on Duel (one saved build): the fight plays in the fight scene, Skip ends it`, await watchDuel(s), await s.view());
    const v1 = await get('/api/duel?playerId=' + pid);
    const farm1 = await get('/api/farm?playerId=' + pid);
    const paid = v1.won ? 12 : 5;
    let txt = await s.text('.mm-result');
    ok(`${L}: the server counted today's duel: done, streak 1, wood +${paid} and nothing else`, v1.done === true && v1.streak === 1 && farm1.res.wood - farm0.res.wood === paid && farm1.res.ore === farm0.res.ore && farm1.stardust === farm0.stardust && farm1.tickets === farm0.tickets && farm1.runsLeft === farm0.runsLeft, JSON.stringify({ done: v1.done, streak: v1.streak, wood: farm1.res.wood - farm0.res.wood }));
    ok(`${L}: the result: "Moon Duel: you ${v1.won ? 'won!' : 'lost'}", +${paid} for the town, the streak 1/7`, /Moon Duel: (you won!|you lost|a draw)/.test(txt) && txt.includes(`+${paid}`) && /for your town/.test(txt) && /1\/7/.test(txt) && /outside the Arena/.test(txt), txt);
    ok(`${L}: the result names both sides (You vs the other player or an AI)`, /You vs \S+/.test(txt), txt);
    ok(`${L}: the result offers Watch again, Practice again and Back to town`, (await s.has('[data-a="replayAgain"]')) && (await s.has('[data-a="duelGo"]')) && /Back to town/.test(await s.text('[data-a="leaveReplay"]')));
    await s.shot('duel-result');
    await s.fits('duel result');
    await s.tap('[data-a="replayAgain"]', 900);
    ok(`${L}: Watch again replays the fight`, (await s.view()) === 'replay');
    await s.tap('[data-a="skip"]', 1200);
    await s.waitView('replayDone', 6000);
    await s.tap('[data-a="leaveReplay"]', 1500);
    ok(`${L}: Back to town`, await s.waitView('town', 6000));

    // ---------- the row: done, the streak, practice ----------
    await showToday(s);
    await s.waitFor('.tn-today .tn-duel.dl-done', 6000);
    lay = await layout(s, '.tn-today .tn-duel', '.tn-act');
    ok(`${L}: the row says done today (${v1.won ? 'won' : 'not won'}) with the streak 1/7 and offers Practice`, !!lay && lay.text.includes(`Moon Duel done today: ${v1.won ? 'won' : 'not won'}`) && /1\/7/.test(lay.text) && /a new one tomorrow/.test(lay.text) && /Practice$/.test(lay.text), lay?.text ?? 'no row');
    ok(`${L}: the done row: inside Today, over nothing, the Practice button 44 px tall`, layoutOk(lay, 44), JSON.stringify(lay));
    ok(`${L}: the streak has 7 pips, 1 lit`, (await s.count('.tn-duel .dl-pips i')) === 7 && (await s.count('.tn-duel .dl-pips i.on')) === 1);
    await s.shot('duel-row-done');
    await s.tap('.tn-duel [data-a="duelOpen"]', 300);
    ok(`${L}: Practice: the fight plays again`, await watchDuel(s), await s.view());
    txt = await s.text('.mm-result');
    const farm2 = await get('/api/farm?playerId=' + pid);
    const v2 = await get('/api/duel?practice&playerId=' + pid);
    ok(`${L}: the second duel is practice: "Practice duel", pays nothing, the town's wood and the streak stay`, /Practice duel: (you won!|you lost|a draw)/.test(txt) && /Practice pays nothing · 29 more today/.test(txt) && farm2.res.wood === farm1.res.wood && v2.streak === 1 && v2.practiceLeft === 29, txt);
    await s.shot('duel-practice-result');
    await s.tap('[data-a="leaveReplay"]', 1500);
    await s.waitView('town', 6000);

    // ---------- rematch: another player beats A's saved build ----------
    const d = await attackUntilLoss(pid);
    const lost = d.latest?.find((e) => !e.won && e.rematch);
    ok(`${L}: another player beat A's saved build (a lost result with a rematch on the server)`, !!lost && lost.opp === 'Nok', JSON.stringify({ wins: d.wins, losses: d.losses }));
    await town(s, true);
    lay = await layout(s, '.tn-today .away-re', '.tn-act');
    ok(`${L}: "While you were away" has the lost result with a Rematch button`, !!lay && /Lost to Nok's [\w ]+ \(day 1\)/.test(lay.text) && /Rematch$/.test(lay.text), lay?.text ?? 'no rematch row');
    ok(`${L}: the rematch line: inside Today and the screen, its text and button apart, the button 44 px tall and on top`, layoutOk(lay, 44), JSON.stringify(lay));
    const card = await layout(s, '.tn-today .away', '.away-x');
    ok(`${L}: the card with the rematch still covers no other part of Today`, !!card && card.inToday && card.others.length === 0, JSON.stringify(card));
    await s.shot('defense-card-rematch');
    await s.fits('town with the rematch');
    const n0 = await s.count('.away-re');
    await s.tap('.away-re [data-a="duelRematch"]', 300);
    ok(`${L}: Rematch: the fight against that build plays`, await watchDuel(s), await s.view());
    txt = await s.text('.mm-result');
    const farm3 = await get('/api/farm?playerId=' + pid);
    ok(`${L}: the result: "Rematch: …" against Nok, it pays nothing`, /Rematch: (you won!|you lost|a draw)/.test(txt) && /You vs Nok/.test(txt) && /A rematch pays nothing/.test(txt) && farm3.res.wood === farm2.res.wood, txt);
    await s.shot('rematch-result');
    await s.tap('[data-a="leaveReplay"]', 1500);
    await s.waitView('town', 6000);
    await showToday(s);
    const d2 = await get('/api/defense?playerId=' + pid);
    ok(`${L}: one rematch per result: its button is gone (the server says so too), today's duel stays done`, (await s.count('.away-re')) === n0 - 1 && d2.latest.find((e) => e.n === lost.n)?.rematch === false && (await s.has('.tn-duel.dl-done')), `${await s.count('.away-re')} of ${n0}`);
    await s.p.waitForTimeout(4600); // the event queue goes out after 4 s
    const sent = events.join('\n');
    ok(`${L}: the browser reported the row shown, the duel, the practice and the rematch`, ['show', 'go', 'practice', 'rematch'].every((a) => sent.includes(`"e":"duel_card","act":"${a}"`)), sent.slice(0, 300));

    // ---------- no saved build: the row says how to get one ----------
    await s.p.route('**/api/duel?*', async (route) => {
      const r = await route.fetch();
      const j = await r.json();
      await route.fulfill({ response: r, json: { ...j, done: false, streak: 0, builds: [] } });
    });
    await town(s);
    lay = await layout(s, '.tn-today .tn-duel', '.tn-act');
    ok(`${L}: no saved build: "Finish a run day to get a build for duels" and a Play button`, !!lay && /Finish a run day to get a build for duels/.test(lay.text) && /Play$/.test(lay.text), lay?.text ?? 'no row');
    ok(`${L}: that row too: inside Today, over nothing`, layoutOk(lay), JSON.stringify(lay));
    await s.shot('duel-row-no-build');
    await s.tap('.tn-duel [data-a="duelPlay"]', 1500);
    // the Arena, as the town's own Play button: the hero pick, or this player's run end while its results are still open
    ok(`${L}: Play goes to the Arena`, ['title', 'over'].includes(await s.view()), await s.view());
    await s.p.unroute('**/api/duel?*');
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events .*ERR_ABORTED/.test(s.bad[i])) s.bad.splice(i, 1);
    s.clean('player A');
  } finally {
    await s.close();
  }

  // ---------- a brand-new player (a saved build, no finished run): no row yet ----------
  const C = `e2e-duel-new-${Date.now()}`;
  await post('/api/fight', { runId: C + '-r', playerId: C, name: 'Newbie', day: 1, rating: 1000, build: BUILD });
  const sn = await session(vp, { keys: { 'mochi.lang': 'en', 'mochi.pid': C }, locale: 'en-US' });
  try {
    await sn.open();
    await sn.waitView('town');
    await showToday(sn);
    await sn.waitFor('.tn-today .tn-row', 8000);
    await sn.p.waitForTimeout(2500);
    await showToday(sn);
    ok(`${L}: brand-new player (no finished run): the first steps, no Moon Duel row`, (await sn.has('.tn-today .fsteps')) && !(await sn.has('.tn-duel')), await sn.text('.tn-today'));
    await sn.shot('brand-new-no-duel-row');
    sn.clean('brand-new player');
  } finally {
    await sn.close();
  }

  // ---------- several saved builds: the row opens a list to pick from ----------
  const M = `e2e-duel-many-${Date.now()}`;
  for (const hero of ['knight', 'pyro']) await post('/api/fight', { runId: `${M}-${hero}`, playerId: M, name: 'Many', day: 1, rating: 1000, build: { ...BUILD, hero } });
  const sm = await session(vp, { keys: { 'mochi.lang': 'en', 'mochi.pid': M }, locale: 'en-US' });
  try {
    // the row shows after a finished run: this browser has none, so the server's count is stubbed in the store answer
    await sm.p.route('**/api/vault?*', async (route) => {
      const r = await route.fetch();
      const j = await r.json();
      await route.fulfill({ response: r, json: { ...j, runs: Math.max(1, j.runs ?? 0) } });
    });
    await town(sm);
    const builds = (await get('/api/duel?playerId=' + M)).builds ?? [];
    ok(`${L}: a player with two runs has two saved builds to pick from`, builds.length === 2, JSON.stringify(builds));
    await sm.tap('.tn-duel [data-a="duelOpen"]', 600);
    const lay = await layout(sm, '.tn-today .dl-pick', '.dl-b');
    ok(`${L}: Duel opens the list: one button per build with the hero, the day and the line`, (await sm.count('.dl-pick .dl-b')) === 2 && !!lay && /Pick a build/.test(lay.text) && /Knight/.test(lay.text) && /day 1 · 2 skills/.test(lay.text), lay?.text ?? 'no list');
    ok(`${L}: the list: inside Today, over nothing, each build button 44 px or taller`, layoutOk(lay, 44), JSON.stringify(lay));
    await sm.shot('duel-pick-list');
    await sm.tap('.dl-pick .dl-b', 300);
    ok(`${L}: a tap on a build fights with it`, await watchDuel(sm), await sm.view());
    ok(`${L}: … and that was the day's counted duel`, (await get('/api/duel?playerId=' + M)).done === true);
    sm.clean('player with two builds');
  } finally {
    await sm.close();
  }
}

for (const vp of vps) await run(vp);
summary('e2e-duel.json');
