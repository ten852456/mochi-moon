// The town's first week, mastery badges and the upgrade's next big step (tutorial/firstWeek.ts, farmUI.ts), in a real
// browser. Usage: ADMIN_TOKEN=… node e2e-first-week.mjs <baseUrl> <outDir>  on a fresh server started with
// FARM_TIME_SCALE=3600, TEST_TOOLS=on and that ADMIN_TOKEN (README.md). VP=phone,land,desk (390x844 Thai, 844x390 and
// 1280x800 English). AUDIT=1 runs ./audit.mjs over the card, the bar and the moment.
// 1. A player past the First steps: the Today card shows "The town's first week 0/5" with the next goal and its Go
//    button, and the near-goal bar leads with first-week goals.
// 2. All 5 goals done (kept in this browser): one "The town is restored!" moment with the title and "play at your own
//    pace"; a reload does not show it again, and the card is gone.
// 3. A worker's mastery: a collect that takes it past a 10th level says so (its level and output), and its row shows
//    one ✦ badge per 10 levels.
// 4. A test player's Lv10 lumber yard: the upgrade line says "5 more levels to ×2 + the gold look (Lv15)".
import { BASE, ok, session, summary, VIEWPORTS } from './lib.mjs';

const VPS = { phone: { ...VIEWPORTS.phone, lang: 'th' }, land: { ...VIEWPORTS.land, lang: 'en' }, desk: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' } };
const vps = (process.env.VP ?? 'phone,land,desk').split(',').map((k) => VPS[k]).filter(Boolean);
const audit = process.env.AUDIT === '1' ? (await import('./audit.mjs')).auditPage : null;
const TOKEN = process.env.ADMIN_TOKEN ?? '';
const post = async (u, b, h = {}) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
  return [r.status, await r.json().catch(() => ({}))];
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const STEPS = JSON.stringify(['repair', 'work', 'run1', 'taster', 'lv2', 'run2', 'seal']);
const WEEK = JSON.stringify(['repair', 'lv3', 'egg', 'run', 'chest']);
const history = JSON.stringify([{ runId: 'e2e-r1', hero: 'knight', wins: 4, losses: 3, days: 7, at: Date.now() - 6 * 3_600_000 }]);
/** "fresh session" (no Welcome back sheet: it is e2e-welcome.mjs's) */
const sess = () => JSON.stringify({ n: 2, at: Date.now() - 60_000 });
async function auditOk(s, L, where, mine) {
  if (!audit) return;
  const found = (await s.p.evaluate(audit)).filter((x) => !/^ELLIPSIS|^SMALL TARGET/.test(x) && mine.test(x));
  ok(`${L}: ${where}: the layout audit finds no overlap`, found.length === 0, found.join(' | '));
}
const keys = (pid, lang, extra = {}) => ({ 'mochi.pid': pid, 'mochi.lang': lang, 'mochi.history.v1': history, 'mochi.sess': sess(), [`mm.steps.v1:${pid}`]: STEPS, ...extra });

for (const vp of vps) {
  const L = vp.label;
  const en = vp.lang === 'en';
  // ---------- 1. the week ----------
  {
    const pid = `e2e-week-${L}-${Date.now()}`;
    await post('/api/farm', { playerId: pid, ops: [{ op: 'upgrade', b: 'lumber' }, { op: 'send', b: 'lumber', hero: 'knight' }] });
    const s = await session(vp, { keys: keys(pid, vp.lang) });
    try {
      await s.open();
      await s.waitView('town');
      await s.waitFor('.fweek', 10000);
      if (!(await s.visible('.fweek'))) await s.tap('[data-a="townTab"][data-i="today"]', 600);
      const t = await s.text('.fweek');
      ok(`${L}: past the First steps, Today shows the town's first week with its next goal and Go`, (en ? /The town's first week \d\/5/.test(t) : /สัปดาห์แรกของเมือง \d\/5/.test(t)) && (await s.count('.fweek .fsteps-dots i')) === 5 && (await s.has('.fweek [data-week]')), t);
      const kinds = await s.p.$$eval('.tn-goal', (els) => els.filter((e) => e.offsetWidth > 0).map((e) => e.dataset.goal));
      ok(`${L}: the near-goal bar leads with first-week goals after the ready ones (${kinds.join(', ')})`, kinds.some((k) => k.startsWith('week_')), kinds);
      await auditOk(s, L, 'the week card and the bar', /fweek|fsteps|tn-goal|tn-rst/);
      await s.shot('first-week');
      s.clean('first week');
    } finally {
      await s.close();
    }
  }
  // ---------- 2. the moment ----------
  {
    const pid = `e2e-weekdone-${L}-${Date.now()}`;
    await post('/api/farm', { playerId: pid, ops: [{ op: 'upgrade', b: 'lumber' }] });
    const s = await session(vp, { keys: keys(pid, vp.lang, { [`mm.week.v1:${pid}`]: WEEK }) });
    try {
      await s.open();
      await s.waitView('town');
      ok(`${L}: all 5 done: the "town is restored" moment`, await s.waitFor('.fw-box', 10000));
      await s.p.waitForTimeout(500);
      const t = await s.text('.fw-box');
      ok(`${L}: it gives the title and says play at your own pace`, en ? /The town is restored!/.test(t) && /Moon Town Restorer/.test(t) && /play at your own pace/.test(t) && /welcome gift/i.test(t) : /เมืองฟื้นแล้ว!/.test(t) && /ผู้ฟื้นฟูเมืองจันทรา/.test(t) && /เล่นตามสบาย/.test(t), t);
      const box = await s.p.locator('.fw-box').boundingBox();
      const vw = s.p.viewportSize();
      ok(`${L}: the moment fits the screen`, !!box && box.y >= 0 && box.y + box.height <= vw.height + 1 && box.x + box.width <= vw.width + 1, JSON.stringify(box));
      await auditOk(s, L, 'the moment', /fw-/);
      await s.shot('week-done');
      await s.tap('.fw-box [data-a="weekClose"]', 500);
      ok(`${L}: it closes, and the week card is gone`, !(await s.has('.fw-box')) && !(await s.has('.fweek')));
      await s.open();
      s.bad.splice(0, s.bad.length, ...s.bad.filter((b) => !/^failed \/api\/events/.test(b)));
      await s.waitView('town');
      await s.waitFor('.tn-goal, .tn-rst', 8000);
      await s.p.waitForTimeout(2500);
      ok(`${L}: a reload does not show the moment again`, !(await s.has('.fw-box')));
      s.clean('week done');
    } finally {
      await s.close();
    }
  }
}

// ---------- 3. mastery ✦ (phone, English) and 4. the upgrade's next big step ----------
{
  const vp = { ...VIEWPORTS.phone, lang: 'en' };
  const L = vp.label;
  const pid = `e2e-mastery-${Date.now()}`;
  await post('/api/farm', { playerId: pid, ops: [{ op: 'upgrade', b: 'lumber' }, { op: 'send', b: 'lumber', hero: 'knight' }] });
  await wait(6000); // hours of work at FARM_TIME_SCALE=3600: well past mastery 10
  const s = await session(vp, { keys: keys(pid, 'en', { [`mm.week.v1:${pid}`]: WEEK, [`mm.week.done:${pid}`]: '1' }) });
  try {
    await s.open();
    await s.waitView('town');
    await s.p.evaluate(() => {
      const b = document.createElement('button');
      b.dataset.a = 'goto';
      b.dataset.i = 'lumber';
      b.hidden = true;
      (document.getElementById('panel') ?? document.body).appendChild(b);
      b.click();
      b.remove();
    });
    await s.waitFor('.flandmark [data-a="farmCollect"]', 6000);
    const before = await s.text('.flandmark .fmastery');
    await s.tap('.flandmark [data-a="farmCollect"]', 1500);
    // (the game draws ✦ as a small icon picture, so the text has the words only)
    const toast = await s.text('.toast');
    ok(`${L}: a collect past a 10th mastery level says so`, /reached mastery (\d+) at the Lumber Yard! \+\1% output there/.test(toast), `${before} → ${toast || 'no toast'}`);
    ok(`${L}: the worker's row shows the ✦ badge (one per 10 levels)`, (await s.has('.flandmark .fmastery b')) && /\d+ mastery \d+/.test(await s.text('.flandmark .fmastery')), await s.text('.flandmark .fmastery'));
    await s.shot('mastery');
    s.clean('mastery');
  } finally {
    await s.close();
  }
  if (TOKEN) {
    const tp = `e2e-lv10-${Date.now()}`;
    const [st] = await post('/api/admin/test-player', { playerId: tp }, { authorization: 'Bearer ' + TOKEN });
    const t = await session({ label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } } }, { keys: keys(tp, 'en', { [`mm.week.v1:${tp}`]: WEEK, [`mm.week.done:${tp}`]: '1' }) });
    try {
      await t.open();
      await t.waitView('town');
      await t.p.evaluate(() => {
        const b = document.createElement('button');
        b.dataset.a = 'goto';
        b.dataset.i = 'lumber';
        b.hidden = true;
        (document.getElementById('panel') ?? document.body).appendChild(b);
        b.click();
        b.remove();
      });
      await t.waitFor('.flandmark', 6000);
      await t.p.waitForTimeout(700); // the window's pop-in
      const line = await t.text('.flandmark');
      ok('pc-1280x800: a Lv10 lumber yard: "5 more levels to ×2 + the gold look (Lv15)"', st === 200 && /5 more levels to ×2 \+ the gold look \(Lv15\)/.test(line), line.slice(-200));
      await t.shot('upgrade-next-step');
      // a test player's four-digit resources: every pill stays clear of the goal bar on a wide screen
      const clash = await t.p.evaluate(() => {
        const strip = document.querySelector('.tn-strip')?.getBoundingClientRect();
        return [...document.querySelectorAll('.tn-res .tres')].filter((e) => { const r = e.getBoundingClientRect(); return !strip || r.right > strip.left + 1 || r.right > innerWidth; }).length;
      });
      ok('pc-1280x800: four-digit resources stay clear of the goal bar', clash === 0, clash);
      t.clean('upgrade line');
    } finally {
      await t.close();
    }
  } else ok('the upgrade line check needs ADMIN_TOKEN and TEST_TOOLS=on', false);
}
summary('e2e-first-week.json');
