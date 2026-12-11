// First-session flow checks. Usage: ADMIN_TOKEN=… node e2e-flow.mjs <baseUrl> <outDir>   (see README.md)
// 1. The town's Today card for a player whose Tower opened by a first Seal: under 3 hero builds it says what a climb
//    needs (n/3) and leads there (the free taster, then the Arena); with 3 builds it counts the climbs left.
// 2. A route to feedback on the screens without the header or its gear (a Tower climb and a fight playing) and one
//    tap from a fight's result and from the run end; the form never stops the screen under it. On a Tower climb, Speed
//    and Skip are on the scene, not only in the closed details drawer.
// The Seal and the builds are given with the admin API, so the server needs ADMIN_TOKEN (32+ characters).
import { BASE, VIEWPORTS, ok, session, summary } from './lib.mjs';

const TOKEN = process.env.ADMIN_TOKEN ?? '';
if (TOKEN.length < 32) {
  console.error('ADMIN_TOKEN (the server\'s, 32+ characters) is needed: the script gives a Seal and Hero Book builds');
  process.exit(2);
}
const grant = (playerId, grants) =>
  fetch(BASE + '/api/admin/vault/grant', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ playerId, grants }) }).then((r) => r.status);

/** the Today card is folded on short screens (the fold buttons) and on upright phones (nav / tip) */
async function showToday(s) {
  if (await s.visible('.tn-today')) return true;
  if (await s.visible('.tn-fold-b[data-i="today"]')) await s.tap('.tn-fold-b[data-i="today"]', 600);
  else if (await s.visible('[data-a="townTab"][data-i="today"]')) await s.tap('[data-a="townTab"][data-i="today"]', 600);
  return s.visible('.tn-today');
}
/** the Today card's Tower row: its words and its button */
const towerRow = (s) =>
  s.p.evaluate(() => {
    const row = [...document.querySelectorAll('.tn-today .tn-row')].find((r) => /Tower|หอเวท/.test(r.textContent ?? ''));
    const b = row?.querySelector('.tn-act');
    return row ? { text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(), a: b?.getAttribute('data-a') ?? '', i: b?.getAttribute('data-i') ?? '', done: row.classList.contains('done') } : null;
  });
async function town(s) {
  await s.open();
  await s.waitView('town');
  await s.waitFor('.tn-nav', 6000);
  // the row needs the farm, the store and the Tower page: all three are asked for when the town opens
  for (let i = 0; i < 30 && !(await towerRow(s)); i++) {
    await showToday(s);
    await s.p.waitForTimeout(300);
  }
  await showToday(s);
}

/** the screen's own feedback button: there, big enough for a finger, opens the form, and the screen stays as it was */
async function feedbackHere(s, L, where, sel, view) {
  const box = await s.p.locator(sel).first().boundingBox().catch(() => null);
  const seen = !!box && (await s.visible(sel));
  ok(`${L}: ${where}: a feedback button is on the screen`, seen, box ? `${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.x)},${Math.round(box.y)}` : 'none');
  if (!seen) return;
  // what a finger hits: the button, or its larger touch area (::after)
  const hit = await s.p.evaluate((q) => {
    const el = document.querySelector(q);
    const r = el.getBoundingClientRect();
    const at = (dx, dy) => document.elementFromPoint(r.left + r.width / 2 + dx, r.top + r.height / 2 + dy) === el;
    return at(0, 0) && at(0, r.height < 40 ? 14 : 0) && at(r.width < 40 ? -12 : 0, 0);
  }, sel);
  ok(`${L}: ${where}: the button takes a finger (nothing over it)`, hit);
  ok(`${L}: ${where}: the button is inside the screen`, box.x >= 0 && box.y >= 0 && box.x + box.width <= s.p.viewportSize().width && box.y + box.height <= s.p.viewportSize().height);
  await s.shot(`${where.replace(/\W+/g, '-')}-button`);
  await s.tap(sel, 500);
  const open = await s.visible('.fb-sheet .fb-card');
  ok(`${L}: ${where}: one tap opens the feedback form`, open, await s.text('.fb-ctx'));
  await s.shot(`feedback-${where.replace(/\W+/g, '-')}`);
  if (!open) return;
  await s.tap('.fb-sheet .fb-x', 400);
  ok(`${L}: ${where}: closing the form leaves the game where it was`, !(await s.has('.fb-sheet')) && view.includes(await s.view()), await s.view());
}

async function play(vp) {
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' }, locale: 'en-US' });
  try {
    await town(s);
    const pid = await s.p.evaluate(() => localStorage.getItem('mochi.pid'));
    ok(`${L}: a new player: no Tower row on the Today card yet`, !(await towerRow(s)), JSON.stringify(await towerRow(s)));

    // ---- the Tower opened by a first Seal, no hero builds yet ----
    ok(`${L}: the server gives a first Seal`, (await grant(pid, [{ kind: 'seal', line: 'hit', grade: 'C', roll: 7, timing: 'early' }])) === 200);
    await town(s);
    let row = await towerRow(s);
    ok(`${L}: Seal, 0 builds: the Today card says what a climb needs`, /needs 3 hero builds \(0\/3\)/.test(row?.text ?? ''), row?.text);
    ok(`${L}: Seal, 0 builds: no "climb left" and no Climb button`, !!row && !/climbs? left/.test(row.text) && !/Climb$/.test(row.text), row?.text);
    ok(`${L}: Seal, 0 builds: the button opens the Tower for the free floor`, row?.a === 'goto' && row?.i === 'tower', JSON.stringify(row));
    await s.shot('today-tower-needs-builds');
    await s.fits('town with the Tower row');
    await s.tap('.tn-today .tn-act[data-a="goto"][data-i="tower"]', 1800);
    ok(`${L}: the Tower window offers the free floor`, await s.waitFor('[data-a="towerTaster"]', 6000));

    // ---- a Tower climb playing: no header and no gear, so its own feedback button ----
    await s.tap('[data-a="towerTaster"]', 2500);
    if (await s.waitFor('.st-root.zone', 8000)) await s.tap('.st-skip', 900);
    ok(`${L}: the free floor plays`, await s.waitView('towerClimb', 8000));
    await s.p.waitForTimeout(600);
    // Speed and Skip sit on the scene: in view and in reach with the details drawer closed (phones keep it closed)
    const ctl = await s.p.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const inView = (q) => {
        const el = document.querySelector(q);
        const r = el?.getBoundingClientRect();
        if (!r || r.width < 1) return false;
        return r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(q) === el;
      };
      return { closed: !document.querySelector('.tclimbv.tc-open'), speed: inView('.tc-ctl [data-a="tcSpeed"]'), skip: inView('.tc-ctl [data-a="tcSkip"]') };
    });
    ok(`${L}: tower climb: Speed and Skip are on the screen with the drawer closed`, ctl.closed && ctl.speed && ctl.skip, JSON.stringify(ctl));
    await feedbackHere(s, L, 'tower climb', '.tclimbv [data-fb]', ['towerClimb']);
    await s.fits('tower climb');
    await s.tap('[data-a="tcBack"]', 1200);

    // ---- the taster is used: the row leads to the Arena, where builds are made ----
    await town(s);
    row = await towerRow(s);
    ok(`${L}: Seal, taster used: the row still says what a climb needs`, /needs 3 hero builds \(0\/3\)/.test(row?.text ?? '') && !/climbs? left/.test(row?.text ?? ''), row?.text);
    ok(`${L}: Seal, taster used: the button goes to the Arena`, row?.a === 'enterArena', JSON.stringify(row));
    await s.shot('today-tower-to-arena');
    await s.tap('.tn-today .tn-row .tn-act[data-a="enterArena"]:not([data-i])', 1400);
    ok(`${L}: the button opens the hero pick`, await s.waitView('title'));

    // ---- a run: the fight, its result, the run end ----
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(1300);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 2200);
    ok(`${L}: the run starts in the shop`, await s.waitView('shop'));
    await s.p.waitForTimeout(600);
    if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash', 700);
    await s.p.waitForTimeout(3200);
    await s.p.evaluate(() => document.querySelector('.shopv .shop [data-a="buy"]:not([disabled])')?.click());
    await s.p.waitForTimeout(600);
    if (await s.has('.bp-modal')) await s.p.keyboard.press('Escape');
    for (let i = 0; i < 4 && (await s.view()) === 'shop'; i++) {
      await s.p.evaluate(() => document.querySelector('[data-a="fight"]')?.click());
      await s.p.waitForTimeout(1500);
    }
    ok(`${L}: the fight starts`, await s.waitView('fighting', 10000));
    await s.p.waitForTimeout(500);
    await feedbackHere(s, L, 'fight', '.fv-top [data-fb]', ['fighting', 'result']);
    await s.fits('fight');
    if ((await s.view()) === 'fighting') await s.tap('[data-a="skip"]', 1200);
    ok(`${L}: the result shows`, await s.waitView('result', 60000));
    await s.p.waitForTimeout(900);
    // the header (and its feedback button) is folded away on phones and short windows: the button sits by the gear
    if (await s.visible('.resv > .hdr-gear')) await feedbackHere(s, L, 'result', '.resv > [data-fb]', ['result']);
    else ok(`${L}: result: the header is on the screen (its own feedback route)`, await s.visible('header'));
    await s.fits('result');
    await s.tap('[data-a="next"]', 1500);
    // day 2 opens with a relic pick (skipped) and the day card: then the run is given up to reach the run end
    for (let i = 0; i < 8 && (await s.view()) !== 'shop'; i++) {
      if ((await s.view()) === 'relic') await s.tap('[data-a="relic"][data-i="-1"]', 800);
      else await s.p.waitForTimeout(600);
    }
    await s.p.waitForTimeout(600);
    if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash', 700);
    await s.p.waitForTimeout(3200);
    await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
    await s.tap('[data-a="concedeYes"]', 1500);
    ok(`${L}: giving up reaches the run end`, await s.waitView('over', 8000));
    await s.p.waitForTimeout(600);
    await s.p.keyboard.press('Escape'); // skip the staged reveal
    await s.p.waitForTimeout(1200);
    // the row under "Play again" is drawn twice (phones on their side have it at the end of the right panel): the one on show
    const sec = (await s.p.evaluate(() => !!document.querySelector('.re-sec-alt [data-fb]')?.getClientRects().length)) ? '.re-sec-alt' : '.re-sec:not(.re-sec-alt)';
    await s.p.locator(`${sec} [data-fb]`).first().scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    await feedbackHere(s, L, 'run end', `${sec} [data-fb]`, ['over']);
    await s.fits('run end');

    // ---- 3 hero builds: the row counts the climbs ----
    const farm = await fetch(BASE + '/api/farm?playerId=' + encodeURIComponent(pid)).then((r) => r.json());
    const heroes = (farm.owned ?? []).slice(0, 3);
    ok(`${L}: the server gives builds to 3 owned heroes`, heroes.length === 3 && (await grant(pid, heroes.map((hero) => ({ kind: 'save', hero })))) === 200, heroes.join());
    await town(s);
    row = await towerRow(s);
    ok(`${L}: Seal, 3 builds: the row counts the climbs left and offers Climb`, /Tower: \d+ climbs? left/.test(row?.text ?? '') && row?.a === 'goto' && row?.i === 'tower', JSON.stringify(row));
    await s.shot('today-tower-climbs');
    // the script reloads the page many times: a usage event still on its way then is cut off by the browser
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events /.test(s.bad[i])) s.bad.splice(i, 1);
    s.clean('flow');
  } finally {
    await s.close();
  }
}

const pick = (process.env.VP ?? 'desktop,land,phone').split(',');
for (const k of pick) if (VIEWPORTS[k]) await play(VIEWPORTS[k]).catch((e) => ok(`${VIEWPORTS[k].label}: the script ran to its end`, false, String(e).slice(0, 300)));
summary('e2e-flow.json');
