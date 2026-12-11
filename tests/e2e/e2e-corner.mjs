// The top-left corner on every screen goes back: the town is the game's home, and the town's own corner (the logo)
// leads to the site's home page (the landing). Owner report 2026-12-11: on v0.0.10 a tap there did nothing in the
// town, the shop and a fight's result. At 1280x720 (the header is hidden in the shop and the result), 1920x960 (it
// shows: its logo is the corner) and an upright touch phone (390x844).
// Usage (fresh local server, see README.md): node e2e-corner.mjs <baseUrl> <outDir>
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const SIZES = {
  desktop: VIEWPORTS.desktop,
  tall: { label: 'pc-1920x960', opts: { viewport: { width: 1920, height: 960 } } },
  phone: VIEWPORTS.phone,
};
const runOf = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
/** what a finger finds in the corner: a control (its data-a / href), or nothing */
const cornerIs = (s) =>
  s.p.evaluate(() => {
    const c = document.elementFromPoint(28, 30)?.closest('button, a, [role="link"]');
    return c ? `${c.tagName.toLowerCase()}.${c.className.split(' ')[0]}${c.dataset.a ? ` [${c.dataset.a}]` : ''}${c.getAttribute('href') ? ` → ${c.getAttribute('href')}` : ''}` : '';
  });
async function tapCorner(s, wait = 1400) {
  if (s.touch) await s.p.touchscreen.tap(28, 30);
  else await s.p.mouse.click(28, 30);
  await s.p.waitForTimeout(wait);
}

async function play(vp) {
  const L = vp.label;
  const s = await session(vp);
  try {
    await s.open();
    ok(`${L}: the town opens`, await s.waitView('town'));
    await s.waitFor('.tn-nav', 6000);

    // hero pick → the town
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    await s.waitView('title');
    await s.p.waitForTimeout(800);
    ok(`${L}: hero pick: the corner is a control`, !!(await cornerIs(s)), await cornerIs(s));
    await tapCorner(s);
    ok(`${L}: hero pick: the corner goes back to the town`, (await s.view()) === 'town', await s.view());

    // shop → the town, the run kept; Play resumes it
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(1000);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 2200);
    ok(`${L}: the run starts in the shop`, await s.waitView('shop'));
    await s.p.waitForTimeout(600);
    if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash', 700);
    await s.p.waitForTimeout(3200);
    const corner = await cornerIs(s);
    ok(`${L}: shop: the corner is back to the town`, /\[town\]|logo/.test(corner), corner);
    await s.shot('shop');
    await s.fits('shop');
    const hud = await s.p.evaluate(() => {
      const r = document.querySelector('.sv-top.hud')?.getBoundingClientRect();
      const kids = [...document.querySelectorAll('.sv-top.hud > *')].filter((e) => e.getBoundingClientRect().width > 0);
      return { right: r ? Math.round(r.right) : 0, last: Math.round(Math.max(...kids.map((e) => e.getBoundingClientRect().right))) };
    });
    ok(`${L}: shop: the top row (corner first, Give up last) fits its band`, hud.last <= hud.right + 1, `${hud.last} > ${hud.right}`);
    const houses = await s.p.evaluate(() => [...document.querySelectorAll('#panel [data-a="town"]')].filter((e) => e.getBoundingClientRect().width > 0).length);
    ok(`${L}: shop: one way back to the town on screen (no second house beside Fight)`, houses === 1, houses);
    const mine = await runOf(s);
    await tapCorner(s);
    ok(`${L}: shop: the corner goes back to the town`, (await s.view()) === 'town', await s.view());
    const kept = await runOf(s);
    ok(`${L}: shop: the run is kept`, kept?.id === mine?.id && kept?.phase === 'shop', kept?.phase);
    await s.tap('.tn-play[data-a="enterArena"]', 1500);
    ok(`${L}: Play resumes the run in the shop`, (await s.waitView('shop')) && (await runOf(s))?.id === mine?.id);
    await s.p.waitForTimeout(3500);

    // a fight's result → the town ("leave for now": the run waits)
    for (let i = 0; i < 5 && ((await runOf(s))?.skills.length ?? 0) === 0; i++) {
      await s.p.evaluate(() => document.querySelector('.shopv .shop [data-a="buy"]:not([disabled])')?.click());
      await s.p.waitForTimeout(600);
      if (await s.has('.bp-modal')) await s.p.keyboard.press('Escape');
    }
    for (let i = 0; i < 4 && (await s.view()) === 'shop'; i++) {
      await s.p.evaluate(() => document.querySelector('[data-a="fight"]')?.click());
      await s.p.waitForTimeout(1500);
    }
    await s.waitView('fighting', 8000);
    await s.p.waitForTimeout(1000);
    await s.tap('[data-a="skip"]', 1200);
    ok(`${L}: the fight's result shows`, await s.waitView('result', 15000), await s.view());
    await s.p.waitForTimeout(800);
    const rc = await cornerIs(s);
    ok(`${L}: result: the corner is back to the town`, /\[leave\]|\[town\]|logo/.test(rc), rc);
    await s.shot('result');
    const fought = await runOf(s);
    await tapCorner(s);
    ok(`${L}: result: the corner goes back to the town`, (await s.view()) === 'town', await s.view());
    const after = await runOf(s);
    ok(`${L}: result: the run and its fight are kept`, after?.id === fought?.id && after?.log.length === fought?.log.length, after?.phase);

    // the leaderboard → the town
    await s.tap('.rk-hudbtn', 1200);
    if ((await s.view()) === 'leaderboard') {
      await tapCorner(s);
      ok(`${L}: leaderboard: the corner goes back to the town`, (await s.view()) === 'town', await s.view());
    } else ok(`${L}: leaderboard opens`, false, await s.view());

    // the town's corner: the site's home page
    await s.p.waitForTimeout(600);
    const tc = await cornerIs(s);
    ok(`${L}: town: the corner is the logo, a link to the home page`, /^a\.tn-logo .*→ \/$/.test(tc), tc);
    await s.shot('town');
    s.clean('corner'); // before the page is left: leaving cuts off the usage events still on their way
    await tapCorner(s, 1800);
    ok(`${L}: town: the corner opens the home page`, new URL(s.p.url()).pathname === '/' && (await s.has('a[href^="/play"]')), s.p.url());
  } finally {
    await s.close();
  }
}

for (const v of (process.env.VP ?? 'desktop,tall,phone').split(',')) if (SIZES[v]) await play(SIZES[v]);
summary('e2e-corner.json');
