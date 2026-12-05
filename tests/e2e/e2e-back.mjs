// The browser's Back and the focus of open windows (src/web/ui/layers.ts), at 1280x720 and on an upright touch phone
// (390x844). Usage (fresh local server, see README.md): node e2e-back.mjs <baseUrl> <outDir>
//
// Every window: opening it moves the focus inside, Tab stays inside, Back (page.goBack) and Escape close it and the
// focus returns to what opened it. Screens: Back from the hero pick, the shop and a result goes to the town and Play
// resumes the run; Back mid-fight skips to the result (nothing is lost); Back in the town leaves the page.
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const runOf = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
const depth = (s) => s.p.evaluate(() => history.state?.mmDepth ?? 0);
const back = async (s, wait = 700) => {
  await s.p.goBack({ waitUntil: 'commit', timeout: 5000 }).catch(() => {});
  await s.p.waitForTimeout(wait);
};
const key = async (s, k, wait = 400) => {
  await s.p.keyboard.press(k);
  await s.p.waitForTimeout(wait);
};
/** the focused element is inside `sel` */
const focusIn = (s, sel) => s.p.evaluate((q) => !!document.activeElement && document.activeElement !== document.body && !!document.activeElement.closest(q), sel);
const focusIs = (s, sel) => s.p.evaluate((q) => !!document.activeElement?.matches(q), sel);
/** Tab (and Shift+Tab) many times: true when the focus never left `sel` */
async function tabStays(s, sel, n = 14) {
  for (let k = 0; k < n; k++) {
    await s.p.keyboard.press(k % 5 === 4 ? 'Shift+Tab' : 'Tab');
    if (!(await focusIn(s, sel))) return false;
  }
  return true;
}
/** open a card's sheet: a long press (touch) or a right click (mouse) */
async function hold(s, loc) {
  await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await s.p.waitForTimeout(300);
  const b = await loc.boundingBox();
  if (!b) return false;
  const x = b.x + Math.min(60, b.width / 2);
  const y = b.y + b.height / 2;
  if (s.touch) {
    const cdp = await s.ctx.newCDPSession(s.p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await s.p.waitForTimeout(650);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach().catch(() => {});
  } else await s.p.mouse.click(x, y, { button: 'right' });
  await s.p.waitForTimeout(600);
  return true;
}
/** the header (language, sound, help) sits behind a gear in the town and on phones */
async function showHeader(s, btn) {
  if (!(await s.visible(btn)) && (await s.visible('[data-a="townSettings"]'))) await s.tap('[data-a="townSettings"]:visible', 500);
  return s.visible(btn);
}

/**
 * One window, three ways out. `open` opens it (returns false if it cannot), `win` is its selector, `opener` the
 * control the focus returns to, `modal` = Tab is kept inside.
 */
async function windowChecks(s, L, name, { open, win, opener, modal = true, stay = 'town' }) {
  if (!(await open())) return ok(`${L}: ${name}: opens`, false, 'no opener on screen');
  ok(`${L}: ${name}: opens with the focus inside`, (await s.has(win)) && (await focusIn(s, win)), await s.p.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  if (modal) {
    ok(`${L}: ${name}: says it is modal`, await s.p.evaluate((q) => !!document.querySelector(q)?.closest('[aria-modal="true"]') || !!document.querySelector(`${q} [aria-modal="true"]`), win));
    ok(`${L}: ${name}: Tab stays inside`, await tabStays(s, win));
  }
  ok(`${L}: ${name}: has a history entry`, (await depth(s)) >= 1, await depth(s));
  await back(s);
  ok(`${L}: ${name}: Back closes it and stays on the screen`, !(await s.visible(win)) && (await s.view()) === stay, await s.view());
  if (opener) ok(`${L}: ${name}: after Back the focus is on what opened it`, await focusIs(s, opener), await s.p.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  if (!(await open())) return;
  await key(s, 'Escape', 600);
  ok(`${L}: ${name}: Escape closes it`, !(await s.visible(win)) && (await s.view()) === stay);
  if (opener) ok(`${L}: ${name}: after Escape the focus is on what opened it`, await focusIs(s, opener), await s.p.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
}

async function play(vp) {
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' } });
  // a control is opened the way this device does it: a tap on touch, the keyboard on the desktop (focus, then Enter)
  const press = async (sel, wait = 800) => {
    if (s.touch) return s.tap(sel, wait);
    const l = s.p.locator(sel).first();
    if (!(await l.count())) return false;
    await l.focus();
    await key(s, 'Enter', wait);
    return true;
  };
  try {
    await s.open();
    await s.waitView('town');
    await s.p.waitForTimeout(900);
    ok(`${L}: town: nothing open, no history entry (Back would leave)`, (await depth(s)) === 0, await depth(s));

    // ---- the town's windows ----
    await windowChecks(s, L, 'Hero Hall window', { open: () => press('.tn-n-hero'), win: '.town-modal', opener: '.tn-n-hero' });
    await s.shot('town-window');
    await windowChecks(s, L, 'restore window', { open: () => press('.tn-strip[data-a="townRestore"]'), win: '.town-modal', opener: '.tn-strip' });
    ok(`${L}: town: windows closed, the history is back at the start`, (await depth(s)) === 0, await depth(s));
    if (!s.touch) {
      // a mouse on a desktop: the focus is left alone, so Enter is still Play (not the button that opened the window)
      await s.tap('.tn-n-hero', 700);
      await s.tap('.town-modal [data-a="townClose"]:visible', 600);
      ok(`${L}: Hero Hall by mouse: closed, the focus is not left on a button`, !(await s.has('.town-modal')) && (await s.p.evaluate(() => document.activeElement === document.body)));
    }

    // ---- the header's windows ----
    await windowChecks(s, L, 'settings panel', { open: async () => (await showHeader(s, 'header .vol-btn')) && press('header .vol-btn', 600), win: '.vol-panel', opener: '.vol-btn', modal: false });
    await windowChecks(s, L, 'codex', { open: async () => (await showHeader(s, 'header .cx-open')) && press('header .cx-open', 700), win: '.cx-modal', opener: '.cx-open' });
    await windowChecks(s, L, 'How to play', { open: async () => (await showHeader(s, 'header .tut-open')) && press('header .tut-open', 700), win: '.gd-help', opener: '.tut-open' });
    if (await s.has('.fsteps [data-a="glossary"]'))
      await windowChecks(s, L, 'glossary', { open: () => press('.fsteps [data-a="glossary"]', 700), win: '.rn-modal', opener: '.fsteps [data-a="glossary"]' });
    // a window over a window: Back closes one at a time
    if ((await showHeader(s, 'header .tut-open')) && (await press('header .tut-open', 700))) {
      await s.tap('.gd-help [data-h="slides"]', 700);
      ok(`${L}: rule slides: open with the focus inside`, (await s.has('.tut-backdrop')) && (await focusIn(s, '.tut-backdrop')));
      await back(s);
      ok(`${L}: rule slides: Back closes them, still in the town`, !(await s.has('.tut-backdrop')) && (await s.view()) === 'town');
    }
    await s.tap('.tn-n-hero', 800);
    if (await s.has('.town-modal')) {
      await s.p.evaluate(() => document.querySelector('header .cx-open')?.click());
      await s.p.waitForTimeout(600);
      ok(`${L}: codex over a town window: both open, two history entries`, (await s.has('.cx-modal')) && (await s.has('.town-modal')) && (await depth(s)) === 2, await depth(s));
      await back(s);
      ok(`${L}: codex over a town window: Back closes the codex only`, !(await s.has('.cx-modal')) && (await s.has('.town-modal')));
      await key(s, 'Escape', 600);
      ok(`${L}: codex over a town window: Escape closes the window`, !(await s.has('.town-modal')) && (await depth(s)) === 0, await depth(s));
    }
    s.clean('windows');

    // ---- screens ----
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    ok(`${L}: Play opens the hero pick, one history entry`, (await s.waitView('title')) && (await depth(s)) === 1, await depth(s));
    await back(s, 1200);
    ok(`${L}: hero pick: Back returns to the town`, (await s.view()) === 'town' && (await depth(s)) === 0, `${await s.view()} ${await depth(s)}`);
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(1200);
    await s.tap('.pk-card', 900);
    ok(`${L}: hero pick: a card opens`, await s.has('.pickv.has-focus'));
    await back(s, 900);
    ok(`${L}: hero pick: Back folds the card, still the hero pick`, !(await s.has('.pickv.has-focus')) && (await s.view()) === 'title');
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 2200);
    ok(`${L}: the run starts in the shop`, await s.waitView('shop'));
    await s.p.waitForTimeout(600);
    if (await s.has('.day-splash:not(.out)')) await s.tap('.day-splash', 700);
    await s.p.waitForTimeout(3200); // the day card is gone
    ok(`${L}: shop: one history entry for the whole arena`, (await depth(s)) === 1, await depth(s));

    // the skill sheet of a shop card (a long press on touch, a right click with the mouse)
    await windowChecks(s, L, 'skill sheet', { open: () => hold(s, s.p.locator('.shopv .shop .card.offer').first()), win: '.modal[data-a="treeClose"]', opener: null, stay: 'shop' });
    await hold(s, s.p.locator('.shopv .shop .card.offer').first());
    await s.shot('skill-sheet');
    await s.tap('.modal [data-a="treeClose"]:visible', 600);
    ok(`${L}: skill sheet: ✕ closes it, the history is back at one entry`, !(await s.has('.modal[data-a="treeClose"]')) && (await depth(s)) === 1, await depth(s));
    await windowChecks(s, L, 'give-up question', { open: () => press('[data-a="concede"]:visible', 600), win: '.concede-box', opener: null, modal: false, stay: 'shop' });
    ok(`${L}: give-up question: Back did not give up`, (await runOf(s))?.phase === 'shop');

    // buy one skill, then Back: the town, and Play resumes the same run
    const before = await runOf(s);
    for (let i = 0; i < 5 && ((await runOf(s))?.skills.length ?? 0) === (before?.skills.length ?? 0); i++) {
      await s.p.evaluate((k) => document.querySelectorAll('.shopv .shop [data-a="buy"]:not([disabled])')[k]?.click(), i);
      await s.p.waitForTimeout(500);
      if (await s.has('.bp-modal')) await key(s, 'Escape', 400);
    }
    const mine = await runOf(s);
    ok(`${L}: shop: a skill is bought`, (mine?.skills.length ?? 0) > (before?.skills.length ?? 0), mine?.skills.length);
    await back(s, 1200);
    ok(`${L}: shop: Back returns to the town`, (await s.view()) === 'town' && (await depth(s)) === 0, `${await s.view()} ${await depth(s)}`);
    const kept = await runOf(s);
    ok(`${L}: shop: the run is kept`, kept?.id === mine?.id && kept?.skills.length === mine?.skills.length && kept?.phase === 'shop');
    await s.shot('town-after-back');
    await s.tap('.tn-play[data-a="enterArena"]', 1500);
    ok(`${L}: Play resumes the run in the shop`, (await s.waitView('shop')) && (await runOf(s))?.id === mine?.id && (await s.count('.shopv')) > 0);
    await s.p.waitForTimeout(3500);

    // mid-fight: the result is saved before the fight plays; Back skips to it and never leaves the fight half-shown
    // Back while the fight request is still on its way keeps the shop (its answer would pull the player back)
    let asked = false;
    let answer = () => {};
    await s.p.route('**/api/fight', async (route) => {
      asked = true;
      await new Promise((r) => (answer = r));
      await route.continue().catch(() => {});
    });
    // the first press may only point at a card that can still be bought; the next one fights
    for (let i = 0; i < 3 && !asked; i++) {
      await s.p.evaluate(() => document.querySelector('[data-a="fight"]')?.click());
      await s.p.waitForTimeout(700);
    }
    await back(s, 700);
    ok(`${L}: fight asked: Back keeps the shop until the answer comes`, (await s.view()) === 'shop' && (await depth(s)) === 1, `${await s.view()} ${await depth(s)}`);
    answer();
    await s.p.waitForTimeout(400);
    await s.p.unroute('**/api/fight').catch(() => {});
    for (let i = 0; i < 3 && (await s.view()) === 'shop'; i++) {
      await s.p.evaluate(() => document.querySelector('[data-a="fight"]')?.click());
      await s.p.waitForTimeout(1500);
    }
    ok(`${L}: the fight starts`, await s.waitView('fighting', 10000));
    await s.p.waitForTimeout(1200);
    const fought = await runOf(s);
    ok(`${L}: fight: its result is saved before it plays`, fought?.log.length === 1, fought?.log.length);
    await back(s, 600);
    ok(`${L}: fight: Back does not leave the arena`, ['fighting', 'result'].includes(await s.view()), await s.view());
    ok(`${L}: fight: Back skips to the result`, await s.waitView('result', 9000), await s.view());
    ok(`${L}: fight: still one history entry`, (await depth(s)) === 1, await depth(s));
    await back(s, 1200);
    ok(`${L}: result: Back returns to the town`, (await s.view()) === 'town');
    const after = await runOf(s);
    ok(`${L}: result: the run and its fight are kept`, after?.id === mine?.id && after?.log.length === 1);
    await s.tap('.tn-play[data-a="enterArena"]', 1500);
    ok(`${L}: Play resumes the run after the fight`, ['shop', 'relic', 'lastchance', 'mark'].includes(await s.view()) && (await runOf(s))?.id === mine?.id, await s.view());

    // the records: the leaderboard is a screen too
    await back(s, 1200);
    await s.tap('.rk-hudbtn', 1200);
    ok(`${L}: leaderboard opens`, (await s.view()) === 'leaderboard');
    await back(s, 1200);
    ok(`${L}: leaderboard: Back returns to the town`, (await s.view()) === 'town' && (await depth(s)) === 0);
    s.clean('screens');

    // Back in the town leaves the page (the tab opened on about:blank)
    await back(s, 800);
    ok(`${L}: town: Back leaves the game`, !s.p.url().includes('/play'), s.p.url());
  } finally {
    await s.close();
  }
}

/** a reload mid-run keeps Back working: the page opens in the town with no entry left over */
async function reload() {
  const vp = VIEWPORTS.phone;
  const L = `${vp.label} reload`;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' } });
  try {
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    await s.waitView('title');
    await s.p.reload({ waitUntil: 'load' });
    await s.p.waitForTimeout(2500);
    ok(`${L}: the page opens in the town with no history entry left`, (await s.view()) === 'town' && (await depth(s)) === 0, `${await s.view()} ${await depth(s)}`);
    await s.tap('.tn-play[data-a="enterArena"]', 1400);
    await back(s, 1200);
    ok(`${L}: Back from the hero pick still returns to the town`, (await s.view()) === 'town');
    s.clean('reload');
  } finally {
    await s.close();
  }
}

const vps = (process.env.VP ?? 'desktop,phone').split(',');
for (const v of vps) if (VIEWPORTS[v]) await play(VIEWPORTS[v]);
await reload();
summary('e2e-back.json');
