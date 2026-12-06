// What the game says when the network lets it down (playtest UI audit, 2026-12-06). Replies are stubbed with
// Playwright's route(), at 390x844 touch and 1280x720, in Thai and English.   Usage: node e2e-net.mjs <baseUrl> <outDir>
// 1. The town cannot be fetched (5xx): "Could not reach the town" + Retry in the bar and the Today card, never an
//    endless "Loading…"; Retry loads it. A 429 the server explains is shown in the player's language.
// 2. /api/fight answers 429: "too many fights, wait", not "the server refused this build"; a real validation refusal
//    (400) keeps the build advice.
// 3. A slow fight reply: the FIGHT button says "Finding an opponent…" and is aria-busy until the fight starts.
// 4. The server is down (5xx) for a fight: the fight runs against a local AI and says so when it starts and on the
//    result; the next day, with the server back (it refuses a run with a day it never saw), the run still goes on.
// 5. The leaderboard opens on Today for a player with no Ranked run; the run end of an upright phone shows what the
//    run earned above "Play again", which stays on screen.
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const picked = (process.env.VP ?? 'desktop,phone').split(',');
const buyable = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
const json = (status, body) => (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function toShop(s) {
  await s.open();
  await s.waitView('town');
  await s.tap('.tn-play[data-a="enterArena"]', 1200);
  await s.waitFor('.pk-card', 4000);
  await s.p.waitForTimeout(700);
  await s.tap('.pk-card', 900);
  await s.tap('.pk-start', 1800);
  await s.waitView('shop');
  if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 600);
}
async function buyAll(s) {
  for (let i = 0; i < 6; i++) {
    if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
    const b = s.p.locator(buyable).first();
    if (!(await b.count())) break;
    await b.scrollIntoViewIfNeeded().catch(() => {});
    await (s.touch ? b.tap({ timeout: 4000 }) : b.click({ timeout: 4000 })).catch(() => {});
    await s.p.waitForTimeout(450);
  }
}
/** leave the result / relic / day card screens until the shop is back; false when the run is over */
async function backToShop(s) {
  for (let g = 0; g < 30; g++) {
    const v = await s.view();
    if (v === 'over') return false;
    if (v === 'shop') {
      if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 600);
      if (await s.has('.bp-modal')) await s.tap('[data-a="branchClose"]', 400);
      return true;
    }
    if (v === 'fighting') await s.tap('[data-a="skip"]', 1000);
    else if (v === 'result') await s.tap('[data-a="next"]', 900);
    else if (v === 'relic') await s.tap('[data-a="relic"][data-i="0"]', 900);
    else if (v === 'lastchance') await s.tap('[data-a="lc"][data-i="supply"]', 800);
    else if (v === 'mark') await s.tap('[data-a="mark"][data-i="0"]', 700);
    else await s.p.waitForTimeout(500);
  }
  return false;
}
/** press FIGHT (the first press of a day may only point at a card to buy) */
async function pressFight(s, wait) {
  await s.tap('.shopv [data-a="fight"]', 300);
  if ((await s.view()) === 'shop' && !(await s.has('.toast')) && !(await s.has('.fightbtn[aria-busy="true"]'))) await s.tap('.shopv [data-a="fight"]', 300);
  await s.p.waitForTimeout(wait);
}

async function townDown(vp, lang) {
  const L = `${vp.label} ${lang}`;
  const s = await session(vp, { keys: { 'mochi.lang': lang } });
  try {
    await s.p.route('**/api/farm?*', (r) => r.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' }));
    await s.open();
    await s.waitView('town');
    await s.waitFor('[data-a="farmRetry"]', 6000);
    const today = await s.text('.tn-today');
    const bar = await s.text('.tn-res');
    const said = lang === 'th' ? /ติดต่อเมืองไม่ได้/ : /Could not reach the town/;
    ok(`${L}: town down: the Today card says so and offers Retry`, said.test(today) && (await s.has('.tn-today [data-a="farmRetry"]')), today.slice(0, 80));
    ok(`${L}: town down: the top bar says so too`, said.test(bar) && (await s.has('.tn-res [data-a="farmRetry"]')), bar.slice(0, 80));
    ok(`${L}: town down: nothing says "Loading" any more`, !/Loading your town|กำลังโหลดเมือง/.test(await s.text('.tn')));
    const b = await s.p.locator('.tn-today [data-a="farmRetry"]').boundingBox();
    ok(`${L}: town down: Retry is finger sized`, !!b && b.height >= 44 && b.width >= 44, b ? `${Math.round(b.width)}x${Math.round(b.height)}` : 'none');
    await s.fits('town (could not be fetched)');
    await s.shot(`town-down-${lang}`);
    await s.p.unroute('**/api/farm?*');
    await s.tap('.tn-today [data-a="farmRetry"]', 2500);
    ok(`${L}: town down: Retry loads the town`, (await s.has('.tn-today .tn-row')) && !(await s.has('[data-a="farmRetry"]')), (await s.text('.tn-today')).slice(0, 80));
    // the server's own refusal, in the player's language
    await s.p.route('**/api/farm?*', json(429, { error: 'too many new towns from here, try again later' }));
    await s.p.reload({ waitUntil: 'load' });
    await s.waitFor('[data-a="farmRetry"]', 6000);
    const t429 = await s.text('.tn-today');
    ok(`${L}: town 429: the reason is said in the player's language`, lang === 'th' ? /มีเมืองใหม่จากเครือข่ายนี้มากเกินไป/.test(t429) && !/too many/.test(t429) : /too many new towns/.test(t429), t429.slice(0, 100));
    await s.shot(`town-429-${lang}`);
  } finally {
    await s.close();
  }
}

async function fights(vp, lang) {
  const L = `${vp.label} ${lang}`;
  const s = await session(vp, { keys: { 'mochi.lang': lang } });
  try {
    await toShop(s);
    await buyAll(s);
    // 429: too fast, nothing wrong with the build
    await s.p.route('**/api/fight', json(429, { error: 'too many fights, slow down' }));
    await pressFight(s, 500);
    let t = await s.text('.toast');
    ok(`${L}: fight 429: says to wait, not that the build was refused`, (lang === 'th' ? /สู้ถี่เกินไป/ : /Too many fights in a row/).test(t) && !/refused this build|ไม่รับ build/.test(t) && (await s.view()) === 'shop', t);
    await s.shot(`fight-429-${lang}`);
    await s.p.unroute('**/api/fight');
    // a real validation refusal keeps the build advice
    await s.p.route('**/api/fight', json(400, { error: 'implausible: costs more gold than this run can have' }));
    await s.p.waitForTimeout(3200);
    await pressFight(s, 500);
    t = await s.text('.toast');
    ok(`${L}: fight 400: a refused build still says to change the build`, (lang === 'th' ? /ไม่รับ build นี้/ : /refused this build/).test(t) && /implausible/.test(t), t);
    await s.p.unroute('**/api/fight');
    await s.p.waitForTimeout(3200);
    // a slow reply
    await s.p.route('**/api/fight', async (r) => {
      await new Promise((x) => setTimeout(x, 4000));
      await r.continue();
    });
    await pressFight(s, 1200);
    const btn = await s.p.evaluate(() => {
      const b = document.querySelector('.shopv [data-a="fight"]');
      return b ? { text: (b.textContent ?? '').replace(/\s+/g, ' ').trim(), busy: b.getAttribute('aria-busy'), disabled: b.disabled } : null;
    });
    ok(`${L}: slow fight: the FIGHT button says "Finding an opponent…" and is aria-busy`, !!btn && (lang === 'th' ? /กำลังหาคู่ต่อสู้/ : /Finding an opponent/).test(btn.text) && btn.busy === 'true' && btn.disabled, JSON.stringify(btn));
    await s.fits('shop (finding an opponent)');
    await s.shot(`fight-slow-${lang}`);
    ok(`${L}: slow fight: the fight starts when the answer comes`, await s.waitView('fighting', 9000));
    await s.p.unroute('**/api/fight');
    await backToShop(s);
    await buyAll(s);
    // the server is down: a local AI, said out loud
    await s.p.route('**/api/fight', (r) => r.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' }));
    await pressFight(s, 900);
    t = await s.text('.toast');
    ok(`${L}: server down: the fight starts against a local AI and says so`, (await s.view()) === 'fighting' && (lang === 'th' ? /AI ในเครื่อง/ : /local AI/).test(t), t);
    await s.shot(`fight-offline-start-${lang}`);
    await s.tap('[data-a="skip"]', 1200);
    await s.waitView('result', 6000);
    const note = await s.text('.rv-offline');
    ok(`${L}: server down: the result says it was a local AI`, (lang === 'th' ? /AI ในเครื่อง/ : /local AI/).test(note), note);
    await s.shot(`fight-offline-result-${lang}`);
    await s.p.unroute('**/api/fight');
    // the server is back, but it never saw that day: the run goes on (it used to be stuck in the shop)
    if (await backToShop(s)) {
      await buyAll(s);
      s.bad.length = 0;
      await pressFight(s, 1500);
      t = await s.text('.toast');
      ok(`${L}: after a local fight: the next day still fights (not stuck on "days must be fought in order")`, (await s.view()) === 'fighting' && !/days must be fought/.test(t), `${await s.view()} · ${t}`);
    }
  } finally {
    await s.close();
  }
}

async function runEndAndBoard(vp) {
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' } });
  try {
    await toShop(s);
    await buyAll(s);
    await pressFight(s, 600);
    await s.waitView('fighting', 6000);
    await s.tap('[data-a="skip"]', 1200);
    await backToShop(s);
    await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
    await s.tap('[data-a="concedeYes"]', 1500);
    ok(`${L}: run end: reached after giving up`, await s.waitView('over', 8000));
    await s.waitFor('.re-dust:not(.pending)', 8000);
    await s.p.waitForTimeout(4500); // the staged reveal
    const m = await s.p.evaluate(() => {
      const box = (sel) => {
        const e = document.querySelector(sel);
        const r = e?.getBoundingClientRect();
        return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null;
      };
      const title = document.querySelector('.mm-over-title');
      return { ih: innerHeight, wide: innerWidth > innerHeight, dust: box('.re-dust'), again: box('.re-again'), title: title?.textContent ?? '', cut: title ? title.scrollWidth > title.clientWidth + 1 : true, sub: document.querySelector('.mm-over-sub')?.textContent ?? '' };
    });
    ok(`${L}: run end: the give-up title reads as ended, whole on its ribbon`, m.title === 'Run ended (gave up)' && !m.cut, `${m.title} cut=${m.cut}`);
    ok(`${L}: run end: no "1 wins"`, !/\b1 wins\b/.test(await s.text('.over-box')), m.sub);
    ok(`${L}: run end: the stardust is on the first screen`, !!m.dust && m.dust.bottom <= m.ih, JSON.stringify(m.dust));
    ok(`${L}: run end: "Play again" is on the first screen`, !!m.again && m.again.top >= 0 && m.again.bottom <= m.ih, JSON.stringify(m.again));
    if (!m.wide) ok(`${L}: run end: on an upright screen the stardust comes before "Play again"`, !!m.dust && !!m.again && m.dust.top < m.again.top, `${m.dust?.top} < ${m.again?.top}`);
    await s.fits('run end');
    await s.shot('run-end-gave-up');
    // the leaderboard of a player with no Ranked run opens on Today
    await s.tap('.re-sec [data-a="town"]', 1500);
    await s.waitView('town');
    await s.tap('.rk-hudbtn', 1800);
    ok(`${L}: leaderboard: opens on Today for a player with no Ranked run`, (await s.view()) === 'leaderboard' && (await s.has('.mm-tab.on[data-i="day"]')), await s.p.evaluate(() => document.querySelector('.mm-tab.on')?.dataset.i ?? ''));
    await s.tap('[data-a="lbPeriod"][data-i="tower"]', 1000);
    await s.tap('.lb-main [data-a="town"], .page [data-a="town"], header .logo', 1500);
    await s.waitView('town');
    await s.tap('.rk-hudbtn', 1500);
    ok(`${L}: leaderboard: a tab the player picked stays on the next visit`, await s.has('.mm-tab.on[data-i="tower"]'));
    s.clean('run end and leaderboard');
  } finally {
    await s.close();
  }
}

for (const k of picked) {
  const vp = VIEWPORTS[k];
  if (!vp) continue;
  for (const lang of ['th', 'en']) {
    await townDown(vp, lang);
    await fights(vp, lang);
  }
  await runEndAndBoard(vp);
}
summary('e2e-net.json');
