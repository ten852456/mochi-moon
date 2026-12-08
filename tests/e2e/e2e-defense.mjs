// "While you were away" (features/town/defenseCard.ts, server routes/defense.ts), in a real browser.
// Player A plays one fight in the browser and gives up: the run end says the build now defends for them. Other
// players then fight day 1 through the API until some meet A's saved build. A reloads the town: the card is in the
// Today card with the server's totals and the best moment, stays until it is closed, closes with one tap (the server
// then has nothing new) and does not come back on the next load. A result that arrives later brings a new card with
// that result only. A brand-new player (a fight, no finished run) with results sees the first steps and no card.
// Usage: node e2e-defense.mjs <baseUrl> <outDir>   on a fresh server (VP=phone,desk picks viewports). See README.md.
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
/** GET /api/defense (120 a minute per address: over it, wait and ask again) */
async function defense(pid) {
  for (let i = 0; ; i++) {
    const d = await get('/api/defense?playerId=' + pid);
    if (d.total || i >= 8) return d;
    await new Promise((r) => setTimeout(r, 8000));
  }
}
const BUILD = { hero: 'knight', skills: [{ id: 'strike', v: '' }, { id: 'shield', v: '' }] };
// One attacking player with many runs: a player never meets their own saved builds, so the attacker's builds do not
// crowd the pool, and on a fresh server the pool is this script's players only.
const ATTACKER = `e2e-def-att-${Date.now()}`;
let attacks = 0;
/** the attacker fights day 1 with new runs until `pid` has `want` more results (the pick among the pool is random) */
async function attackUntil(pid, want, tries = 40) {
  const before = await defense(pid);
  const base = before.total.wins + before.total.losses;
  for (let i = 0; i < tries; i++) {
    // a look every third fight (the GET is rate limited)
    if (i % 3 === 0) {
      const now = await defense(pid);
      if (now.total.wins + now.total.losses - base >= want) return now;
    }
    const [st, j] = await post('/api/fight', { runId: `${ATTACKER}-r${attacks++}`, playerId: ATTACKER, name: 'Nok', day: 1, rating: 1000, build: BUILD });
    if (st !== 200) {
      console.log('attacker fight refused', st, JSON.stringify(j).slice(0, 120));
      break;
    }
  }
  return defense(pid);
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
  for (let i = 0; i < 4; i++) {
    if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
    if (!(await s.tap(buyable, 450))) break;
  }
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
/** open the town and wait for the Today card's rows (the farm has arrived) and, when `card`, for the card */
async function town(s, card) {
  await s.open();
  await s.waitView('town');
  await s.waitFor('.tn-nav', 6000);
  await showToday(s);
  await s.waitFor('.tn-today .tn-row', 8000);
  if (card) await s.waitFor('.tn-today .away', 6000);
  else await s.p.waitForTimeout(1500);
  await showToday(s);
}

/** where the card sits: inside Today and the screen, over nothing, its close button finger sized and on top */
const layout = (s) =>
  s.p.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
    };
    const hit = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
    const card = document.querySelector('.tn-today .away');
    const today = document.querySelector('.tn-today');
    if (!card || !today) return null;
    const c = box(card);
    const t = box(today);
    const x = card.querySelector('.away-x');
    const xb = box(x);
    const others = [...today.querySelectorAll('.fsteps, .tn-row, .tn-card-h, .fwarn')].filter((el) => hit(box(el), c)).map((el) => el.className);
    // every line of text inside the card is fully inside it, and no two of its children overlap
    const kids = [...card.querySelectorAll('.away-t > *, .away-x')].map(box);
    const inside = kids.every((k) => k.x >= c.x - 0.5 && k.r <= c.r + 0.5 && k.y >= c.y - 0.5 && k.b <= c.b + 0.5);
    const clash = kids.some((a, i) => kids.some((b, j) => j > i && hit(a, b)));
    const top = document.elementFromPoint(xb.x + xb.w / 2, xb.y + xb.h / 2);
    const text = document.querySelector('.away-t > b');
    return {
      inToday: c.x >= t.x - 0.5 && c.r <= t.r + 0.5 && c.y >= t.y - 0.5,
      inScreen: c.x >= 0 && c.r <= innerWidth + 0.5 && c.y >= 0 && c.b <= innerHeight + 0.5,
      others, inside, clash,
      x: { w: Math.round(xb.w), h: Math.round(xb.h), top: top === x || !!top?.closest?.('.away-x') },
      font: parseFloat(getComputedStyle(text).fontSize),
      size: `${Math.round(c.w)}x${Math.round(c.h)} at ${Math.round(c.x)},${Math.round(c.y)}`,
      text: (card.textContent ?? '').replace(/\s+/g, ' ').trim(),
    };
  });

async function run(vp) {
  const L = vp.label;
  // ---------- player A: one fight in the browser, then the run end ----------
  let s = await session(vp, { keys: { 'mochi.lang': 'en' }, locale: 'en-US' });
  let pid = '';
  try {
    ok(`${L}: A: one fight, then give up → the run end`, await oneFightRun(s), await s.view());
    pid = await s.p.evaluate(() => localStorage.getItem('mochi.pid'));
    await s.p.waitForTimeout(2500); // the staged reveal
    const line = await s.text('.away-line');
    ok(`${L}: run end: one line says the build now defends for the player`, /This build now defends the moon for you · we'll tell you how it does/.test(line) && (await s.count('.away-line')) === 1, line);
    await s.p.locator('.away-line').first().scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    ok(`${L}: run end: the line is on the screen`, await s.visible('.away-line'));
    await s.shot('run-end-defends-line');
    await s.fits('run end');
    const none = await defense(pid);
    ok(`${L}: A has a saved build and no results yet`, none.wins === 0 && none.losses === 0 && none.latest.length === 0, JSON.stringify(none));

    // ---------- nothing new: no card ----------
    await town(s, false);
    ok(`${L}: town, nothing new: no card`, !(await s.has('.away')));

    // ---------- other players fight A's saved build ----------
    const d = await attackUntil(pid, 3);
    ok(`${L}: other players met A's saved build (results on the server)`, d.wins + d.losses >= 1 && d.latest[0]?.opp === 'Nok' && d.latest[0].fresh, JSON.stringify({ wins: d.wins, losses: d.losses }));

    // ---------- A comes back: the card ----------
    const events = [];
    s.p.on('request', (r) => { if (r.url().includes('/api/events')) events.push(r.postData() ?? ''); });
    await town(s, true);
    let lay = await layout(s);
    const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
    // a side with nothing is left out ("3 losses", not "0 wins, 3 losses")
    const tally = (x) => [x.wins ? plural(x.wins, 'win', 'wins') : '', x.losses ? plural(x.losses, 'loss', 'losses') : ''].filter(Boolean).join(', ');
    const want = `Your builds defended the moon: ${tally(d)} `;
    ok(`${L}: back in town: "While you were away" with the server's totals`, !!lay && lay.text.includes('While you were away') && lay.text.includes(want), lay?.text ?? 'no card');
    ok(`${L}: the card tells the best moment (names the other player and both heroes)`, !!lay && /Nok/.test(lay.text) && /(beat Nok's|Nok's .+ got past your)/.test(lay.text), lay?.text);
    ok(`${L}: the card is inside the Today card and the screen`, !!lay && lay.inToday && lay.inScreen, lay?.size);
    ok(`${L}: the card covers nothing (first steps, Today rows, the heading)`, !!lay && lay.others.length === 0, lay?.others.join());
    ok(`${L}: the card's text and button stay inside it and do not overlap`, !!lay && lay.inside && !lay.clash);
    ok(`${L}: the close button is finger sized (44 px) and nothing is over it`, !!lay && lay.x.w >= 44 && lay.x.h >= 44 && lay.x.top, JSON.stringify(lay?.x));
    ok(`${L}: the card's text is readable (12 px or more)`, !!lay && lay.font >= 12, String(lay?.font));
    await s.shot('defense-card-en');
    await s.fits('town with the card');

    // not closed: it is still there on the next load (in Thai this time)
    await s.p.evaluate(() => localStorage.setItem('mochi.lang', 'th'));
    await town(s, true);
    lay = await layout(s);
    ok(`${L}: not closed → still there on the next load, in Thai`, !!lay && lay.text.includes('ระหว่างที่คุณไม่อยู่') && lay.text.includes(`ป้องกันดวงจันทร์: ${[d.wins ? `ชนะ ${d.wins}` : '', d.losses ? `แพ้ ${d.losses}` : ''].filter(Boolean).join(' · ')} `), lay?.text ?? 'no card');
    ok(`${L}: Thai: inside Today, over nothing, nothing overlapping`, !!lay && lay.inToday && lay.inScreen && lay.others.length === 0 && lay.inside && !lay.clash, JSON.stringify(lay));
    await s.shot('defense-card-th');
    await s.p.evaluate(() => localStorage.setItem('mochi.lang', 'en'));
    await town(s, true);

    // ---------- one tap closes it, once ----------
    await s.tap('.away-x', 900);
    ok(`${L}: one tap closes the card`, !(await s.has('.away')) && (await s.view()) === 'town');
    await s.shot('defense-card-closed');
    let after = await defense(pid);
    for (let i = 0; i < 10 && after.wins + after.losses > 0; i++) {
      await s.p.waitForTimeout(300);
      after = await defense(pid);
    }
    ok(`${L}: the server has nothing new for A, the totals stay`, after.wins === 0 && after.losses === 0 && after.total.wins === d.total.wins && after.total.losses === d.total.losses && after.latest.every((e) => !e.fresh), JSON.stringify(after.total));
    await s.p.waitForTimeout(4600); // the event queue goes out after 4 s
    const sent = events.join('\n');
    ok(`${L}: the browser reported the card shown and closed`, /"e":"defense_card","act":"show"/.test(sent) && /"e":"defense_card","act":"close"/.test(sent), sent.slice(0, 200));
    await town(s, false);
    ok(`${L}: the next load: no card (it came once)`, !(await s.has('.away')));

    // ---------- a later result is a new card with that result only ----------
    const d2 = await attackUntil(pid, 1);
    await town(s, d2.wins + d2.losses > 0);
    lay = await layout(s);
    ok(`${L}: a later result brings a card with the new results only`, d2.wins + d2.losses >= 1 && !!lay && lay.text.includes(`the moon: ${tally(d2)} `), `${JSON.stringify({ wins: d2.wins, losses: d2.losses })} ${lay?.text ?? 'no card'}`);
    // a beacon cut short by the next page load is not a failed request of the game
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events .*ERR_ABORTED/.test(s.bad[i])) s.bad.splice(i, 1);
    s.clean('player A');
  } finally {
    await s.close();
  }

  // ---------- a brand-new player (no finished run): the first steps only ----------
  const C = `e2e-def-new-${Date.now()}`;
  const [fc] = await post('/api/fight', { runId: C + '-r', playerId: C, name: 'Newbie', day: 1, rating: 1000, build: BUILD });
  const dc = await attackUntil(C, 1);
  s = await session(vp, { keys: { 'mochi.lang': 'en', 'mochi.pid': C }, locale: 'en-US' });
  try {
    await town(s, false);
    ok(`${L}: a brand-new player has results on the server`, fc === 200 && dc.wins + dc.losses >= 1, JSON.stringify({ wins: dc.wins, losses: dc.losses }));
    ok(`${L}: brand-new player: the first-steps card, and no "While you were away" on top of it`, (await s.has('.tn-today .fsteps')) && !(await s.has('.away')), await s.text('.tn-today'));
    await s.shot('brand-new-first-steps-only');
    const still = await defense(C);
    ok(`${L}: their results wait (nothing was marked shown)`, still.wins + still.losses === dc.wins + dc.losses);
    s.clean('brand-new player');
  } finally {
    await s.close();
  }
}

for (const vp of vps) await run(vp);
summary('e2e-defense.json');
