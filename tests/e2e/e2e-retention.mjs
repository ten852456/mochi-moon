// Retention events in a real browser. Usage: ADMIN_TOKEN=… node e2e-retention.mjs <baseUrl> <outDir>   (see README.md)
// A real first visit (story start card → Watch → Skip → the guide → skip → the ruined town → Repair → a Today row →
// a Casual run → buy and Undo → the tab hidden): every event the page posts to /api/events is on the allowlist (the
// server counts each one), carries the fields the admin page reads, and nothing personal. Then /admin's Retention
// tab shows the player in today's cohort, the First steps funnel and the quit point.
import { BASE, VIEWPORTS, ok, session, summary } from './lib.mjs';

const TOKEN = process.env.ADMIN_TOKEN ?? '';
if (TOKEN.length < 32) {
  console.error("ADMIN_TOKEN (the server's, 32+ characters) is needed: the script reads /api/admin/retention");
  process.exit(2);
}
const admin = (path) => fetch(BASE + path, { headers: { authorization: 'Bearer ' + TOKEN } }).then((r) => r.json());
const buyable = '.shopv .shop .card.offer[data-tip^="s:"]:not(.cant)';

async function showToday(s) {
  if (await s.visible('.tn-today')) return true;
  if (await s.visible('.tn-fold-b[data-i="today"]')) await s.tap('.tn-fold-b[data-i="today"]', 600);
  else if (await s.visible('[data-a="townTab"][data-i="today"]')) await s.tap('[data-a="townTab"][data-i="today"]', 600);
  return s.visible('.tn-today');
}

for (const vp of (process.env.VP ?? 'phone,desktop').split(',').map((k) => VIEWPORTS[k])) {
  const L = vp.label;
  const s = await session(vp, { first: true });
  /** every event the page sent (by request, or by beacon when the tab hides), and the answers' status */
  const sent = [];
  const status = [];
  const take = (body) => {
    const b = JSON.parse(body || '{}');
    for (const e of b.events ?? []) sent.push({ ...e, _p: b.p, _v: b.v });
  };
  // a beacon's body cannot be read from here: the page hands a copy over before it sends it
  await s.ctx.exposeBinding('__e2eBeacon', (_src, body) => take(body));
  await s.ctx.addInitScript(() => {
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (String(url).endsWith('/api/events') && data instanceof Blob) void data.text().then((t) => window.__e2eBeacon(t));
      return send(url, data);
    };
    // "two days later": the session record is aged before the game reads it (asked for with a flag, see below)
    if (sessionStorage.getItem('e2e.age')) {
      sessionStorage.removeItem('e2e.age');
      const v = JSON.parse(localStorage.getItem('mochi.sess') ?? 'null');
      if (v) localStorage.setItem('mochi.sess', JSON.stringify({ ...v, at: v.at - 2 * 86_400_000 }));
    }
  });
  s.p.on('request', (r) => {
    if (r.url().endsWith('/api/events') && r.method() === 'POST' && r.postData()) take(r.postData());
  });
  s.p.on('response', (r) => {
    if (r.url().endsWith('/api/events')) status.push(r.status());
  });
  const of = (name) => sent.filter((e) => e.e === name);
  /** the page's own flush (4 s timer) or a hidden tab sends the queue: wait until an event is out */
  const until = async (name, ms = 7000, n = 1) => {
    const end = Date.now() + ms;
    while (Date.now() < end && of(name).length < n) await s.p.waitForTimeout(200);
    return of(name).length >= n ? of(name).at(-1) : undefined;
  };
  try {
    await s.open();
    await s.waitFor('.st-root .st-start [data-s="go"]', 6000);
    await s.tap('.st-start [data-s="go"]', 1500);
    await s.tap('.st-stage', 900);
    await s.tap('.st-skip', 900);
    await s.waitFor('.gd-root .gd-bubble', 5000);
    await s.tap('.gd-skip', 800);
    await s.waitView('town');
    const pid = await s.p.evaluate(() => localStorage.getItem('mochi.pid'));

    const open = await until('session_start');
    ok(`${L}: session_start: the first session, no "days since" yet`, open?.session_n === 1 && !('days_since_last' in (open ?? {})) && open?._p === pid, JSON.stringify(open));
    ok(`${L}: game_open still goes out`, of('game_open').length === 1);
    const st = await until('story');
    ok(`${L}: story: skipped on panel 2 of the prologue`, st?.action === 'skipped' && st?.panel === 2 && st?.src === 'prologue', JSON.stringify(st));
    const td = await until('tutorial_done');
    ok(`${L}: tutorial_start and tutorial_done (skipped) are sent`, of('tutorial_start').length === 1 && td?.action === 'skipped', JSON.stringify(td));

    // the first step: repair the lumber yard
    await s.waitFor('.tn-today', 6000);
    await showToday(s);
    await s.waitFor('.fsteps [data-a="farmUpgrade"][data-i="lumber"]', 6000);
    await s.tap('.fsteps [data-a="farmUpgrade"][data-i="lumber"]', 1500);
    const step = await until('first_step');
    ok(`${L}: first_step: repair, once`, step?.step === 'repair' && of('first_step').filter((e) => e.step === 'repair').length === 1, JSON.stringify(of('first_step')));

    // a Today row
    await showToday(s);
    const row = await s.p.locator('.tn-today .tn-act[data-today]').first().getAttribute('data-today').catch(() => null);
    ok(`${L}: Today: the buttons name their row`, !!row, String(row));
    await s.tap('.tn-today .tn-act[data-today]', 1500);
    const tap = await until('today_tap');
    ok(`${L}: today_tap carries the row`, tap?.row === row, JSON.stringify(tap));
    await s.shot('town-today');
    if (await s.visible('button[data-a="townClose"]')) await s.tap('button[data-a="townClose"]:visible', 600);
    // the first row is the Moon Gift: its week window opens over the town (Escape closes it)
    // (a mouse resting on a resource picture may open its hover card too: Escape closes one window at a time)
    await s.p.mouse.move(2, 2);
    for (let i = 0; i < 4 && (await s.has('.modal[data-a="giftClose"]')); i++) {
      await s.p.keyboard.press('Escape');
      await s.p.waitForTimeout(600);
    }
    ok(`${L}: the Moon Gift window closes`, !(await s.has('.modal[data-a="giftClose"]')));

    // a Casual run: run_start with its mode; a buy and Undo
    await s.tap('[data-a="enterArena"]:visible', 1200);
    await s.waitView('title');
    await s.waitFor('.pk-card', 4000);
    await s.p.waitForTimeout(700);
    await s.pickMode('classic');
    await s.waitFor('.pk-card', 4000);
    await s.p.waitForTimeout(600);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 1800);
    ok(`${L}: the shop opens`, await s.waitView('shop'));
    if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
    const rs = await until('run_start');
    ok(`${L}: run_start carries the mode and the hero`, rs?.mode === 'casual' && typeof rs?.hero === 'string' && rs.hero.length > 2, JSON.stringify(rs));
    await s.tap(buyable, 600);
    if (await s.visible('.undo-toast.on .ut-undo')) await s.tap('.undo-toast.on .ut-undo', 600);
    ok(`${L}: shop_undo is sent and kept (it was dropped before)`, !!(await until('shop_undo')), JSON.stringify(sent.map((e) => e.e)));

    // the tab is hidden: the quit point leaves with the page, once
    const hide = (state) =>
      s.p.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await hide('hidden');
    const q = await until('quit', 3000);
    ok(`${L}: quit: the screen, the run day and the session`, q?.screen === 'shop' && q?.run_day === 1 && q?.session_n === 1, JSON.stringify(q));
    await hide('visible');
    await hide('hidden');
    await s.p.waitForTimeout(800);
    ok(`${L}: quit: a second hide on the same screen sends no second one; coming back is the same session`, of('quit').length === 1 && of('session_start').length === 1, `${of('quit').length} quit, ${of('session_start').length} session_start`);
    await hide('visible');

    // nothing dropped, nothing personal
    await s.p.waitForTimeout(600);
    ok(`${L}: every batch was answered 200`, status.length >= 5 && status.every((x) => x === 200), status.join());
    const FIELDS = ['e', 'screen', 'hero', 'src', 'lang', 'device', 'day', 'wins', 'tier', 'p50', 'p95', 'longtasks', 'secs', 'mem', 'mode', 'rules', 'days_since_last', 'session_n', 'step', 'action', 'panel', 'row', 'run_day', '_p', '_v'];
    const odd = sent.flatMap((e) => Object.keys(e).filter((k) => !FIELDS.includes(k)));
    const long = sent.flatMap((e) => Object.entries(e).filter(([k, v]) => !k.startsWith('_') && typeof v === 'string' && !/^[\w.-]{1,24}$/.test(v)).map(([k, v]) => `${e.e}.${k}=${v}`));
    ok(`${L}: events carry only the allowed fields, as short words or numbers`, odd.length === 0 && long.length === 0, [...odd, ...long].join(' '));

    // a later session in the same browser: the counter goes on, with the game days since
    await s.p.evaluate(() => sessionStorage.setItem('e2e.age', '1'));
    await s.p.reload({ waitUntil: 'load' });
    await s.p.waitForTimeout(1500);
    // the beacons a page sends while it unloads are reported "aborted" to this script (the page that asked is gone)
    for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events net::ERR_ABORTED/.test(s.bad[i])) s.bad.splice(i, 1);
    const again = await until('session_start', 8000, 2);
    ok(`${L}: a visit two days later is session 2, 2 game days since the last`, again?.session_n === 2 && again?.days_since_last === 2, JSON.stringify(again));

    // the admin numbers
    await s.p.waitForTimeout(500);
    const r = await admin('/api/admin/retention?days=7');
    const today = r.cohorts.at(-1);
    ok(`${L}: admin: the player is in today's cohort, D1 still open`, today.day === r.today && today.n >= 1 && today.d[1] === null, JSON.stringify(today));
    ok(`${L}: admin: First steps counts the repair`, r.steps.base >= 1 && r.steps.rows.find((x) => x.step === 'repair').n >= 1, JSON.stringify(r.steps));
    ok(`${L}: admin: the quit point is the shop on run day 1`, r.quits.some((x) => x.where === 'shop · run day 1' && x.first >= 1), JSON.stringify(r.quits));
    ok(`${L}: admin: today has the player and both sessions; the server's own events (the repair) are in the log, none dropped`, r.perDay.at(-1).players >= 1 && r.perDay.at(-1).sessions >= 2 && r.log.today.server > 0 && r.log.today.dropped.client === 0, JSON.stringify(r.perDay.at(-1)));
    s.clean('retention events');
  } finally {
    await s.close();
  }
}

// /admin: the Retention tab
{
  const s = await session(VIEWPORTS.desktop);
  try {
    await s.p.goto(BASE + '/admin', { waitUntil: 'load' });
    await s.p.fill('input[name="t"]', TOKEN);
    await s.p.click('form.login button');
    await s.p.waitForSelector('[data-tab="retention"]', { timeout: 6000 });
    await s.p.click('[data-tab="retention"]');
    await s.p.waitForSelector('main .card table', { timeout: 6000 }).catch(() => {});
    const text = await s.text('main');
    ok('admin: the Retention tab shows the cohort table, First steps, quit points, runs per player and the log size', /Cohorts by first game day/.test(text) && /D1/.test(text) && /D14/.test(text) && /First steps/.test(text) && /Where sessions end/.test(text) && /Runs per player per game day/.test(text) && /Event log on disk/.test(text), text.slice(0, 200));
    await s.p.screenshot({ path: `${process.argv[3] ?? './e2e-out'}/admin-retention.png`, fullPage: true });
    await s.p.click('[data-tab="overview"]');
    await s.p.waitForSelector('main .tiles', { timeout: 6000 });
    ok('admin: Overview still shows D1 (by game day)', /D1 retention \(game days\)/i.test(await s.text('main')));
    s.clean('admin');
  } finally {
    await s.close();
  }
}
summary('e2e-retention.json');
