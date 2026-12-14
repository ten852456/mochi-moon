// "Welcome back" and the near-goal bar (features/town/welcomeBack.ts, goalPick.ts, townHud.ts), in a real browser.
// A player with a town at work comes back after 5 hours: one sheet says how long they were away, what waits to be
// collected and today's Moon Gift; its button collects everything and claims the gift (the gift window opens with its
// stamp). A reload in the same session shows no sheet again; 1 hour away shows none at all. The top bar has 1-3 goals
// (2 on a short sideways phone) beside the town's restore button, inside the bar and clear of each other; the gift
// goal opens the gift window and the restore button the milestones (with the newbie boost line).
// Usage: node e2e-welcome.mjs <baseUrl> <outDir>   on a fresh server started with FARM_TIME_SCALE=3600 (so the
// town makes something in seconds). VP=phone,land,desk picks viewports; AUDIT=1 runs ./audit.mjs (the in-page layout
// audit, kept next to the scripts) over the sheet and the bar and fails on overlaps. See README.md.
import { BASE, ok, session, summary, VIEWPORTS } from './lib.mjs';

const VPS = { phone: VIEWPORTS.phone, land: VIEWPORTS.land, desk: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } } } };
const vps = (process.env.VP ?? 'phone,land,desk').split(',').map((k) => VPS[k]).filter(Boolean);
const audit = process.env.AUDIT === '1' ? (await import('./audit.mjs')).auditPage : null;
const get = (u) => fetch(BASE + u).then((r) => r.json());
const post = async (u, b) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return [r.status, await r.json().catch(() => ({}))];
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const H = 3_600_000;
/** a finished run in this browser's history: the town is past its first steps (no other news before the first run) */
const history = () => JSON.stringify([{ runId: 'e2e-r1', hero: 'knight', wins: 4, losses: 3, days: 7, at: Date.now() - 6 * H }]);
const sess = (awayMs) => JSON.stringify({ n: 4, at: Date.now() - awayMs });

/** a town at work: the lumber yard repaired, three heroes sent; a few seconds at FARM_TIME_SCALE=3600 is hours of work */
async function town(pid) {
  const [st, f] = await post('/api/farm', { playerId: pid, ops: [{ op: 'upgrade', b: 'lumber' }, { op: 'send', b: 'lumber', hero: 'knight' }, { op: 'send', b: 'mine', hero: 'duelist' }, { op: 'send', b: 'shrine', hero: 'pyro' }] });
  if (st !== 200) throw new Error(`farm ops ${st} ${JSON.stringify(f)}`);
  await wait(5000);
}

/** the in-page audit's findings about this feature's own elements (overlaps, touching controls, clipped text) */
async function auditOk(s, L, where, mine) {
  if (!audit) return;
  const found = (await s.p.evaluate(audit)).filter((x) => !/^ELLIPSIS|^SMALL TARGET/.test(x) && mine.test(x));
  ok(`${L}: ${where}: the layout audit finds no overlap`, found.length === 0, found.join(' | '));
}

for (const vp of vps) {
  const L = vp.label;
  const pid = `e2e-welcome-${L}-${Date.now()}`;
  await town(pid);
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': 'en', 'mochi.history.v1': history(), 'mochi.sess': sess(5 * H) } });
  try {
    await s.open();
    await s.waitView('town');
    // ---------- the sheet ----------
    ok(`${L}: after 5 hours away the town opens with "Welcome back"`, await s.waitFor('.wb-box', 10000));
    await s.p.waitForTimeout(600);
    const txt = await s.text('.wb-box');
    ok(`${L}: it says how long and who worked`, /You were away 5 h/.test(txt) && /heroes kept working/.test(txt), txt.slice(0, 160));
    ok(`${L}: it shows what waits to be collected, in big numbers`, (await s.count('.wb-get')) >= 1 && /\+\d+/.test(await s.text('.wb-gets')));
    ok(`${L}: it lists today's Moon Gift and the free Ranked ticket`, /Moon Gift day 1\/7 waits/.test(txt) && /free Ranked ticket/.test(txt), txt);
    ok(`${L}: it never says what was lost to a full storage`, !/lost|wasted/i.test(txt), txt);
    ok(`${L}: one button collects it all and claims the gift`, /Collect all \+ claim the gift/.test(await s.text('.wb-box [data-a="welcomeCollect"]')));
    const box = await s.p.locator('.wb-box').boundingBox();
    const vw = s.p.viewportSize();
    ok(`${L}: the sheet fits the screen`, !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vw.width + 1 && box.y + box.height <= vw.height + 1, JSON.stringify(box));
    await auditOk(s, L, 'the sheet', /wb-|welcome/i);
    await s.shot('welcome');
    // ---------- one tap: collect + the gift ----------
    const before = await get('/api/farm?playerId=' + pid);
    const ready = Object.values(before.jobs).flat().reduce((a, j) => a + (j.ready ?? 0), 0);
    await s.tap('.wb-box [data-a="welcomeCollect"]', 400);
    ok(`${L}: the sheet closes and the gift window opens with its stamp`, !(await s.has('.wb-box')) && (await s.waitFor('.dg-box', 4000)));
    await s.p.waitForTimeout(2200);
    const after = await get('/api/farm?playerId=' + pid);
    ok(`${L}: the town collected (and the gift's 40 wood came in)`, ready > 0 && after.res.wood + after.res.ore + after.res.crystal >= before.res.wood + before.res.ore + before.res.crystal + 40, `${JSON.stringify(before.res)} +${ready} → ${JSON.stringify(after.res)}`);
    ok(`${L}: the gift is claimed`, (await get('/api/daily?playerId=' + pid)).claimed === true);
    await s.p.keyboard.press('Escape');
    await s.p.waitForTimeout(500);
    // ---------- the goal bar ----------
    const bar = await s.p.evaluate(() => {
      const r = (el) => el.getBoundingClientRect();
      const top = r(document.querySelector('.tn-top'));
      const vis = [...document.querySelectorAll('.tn-goal')].filter((e) => e.offsetWidth > 0);
      const els = [...vis, document.querySelector('.tn-rst'), document.querySelector('.tn-gear'), document.querySelector('.tn-rank .rk-hudbtn'), ...document.querySelectorAll('.tn-res .tres')].filter(Boolean);
      const hit = [];
      for (let i = 0; i < els.length; i++)
        for (let j = i + 1; j < els.length; j++) {
          const a = r(els[i]), b = r(els[j]);
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) hit.push(`${els[i].className} × ${els[j].className}`);
        }
      const inBar = els.every((e) => { const x = r(e); return x.top >= top.top - 1 && x.bottom <= top.bottom + 1 && x.left >= -1 && x.right <= innerWidth + 1; });
      return { n: vis.length, kinds: vis.map((e) => e.dataset.goal), hit, inBar, h: Math.round(top.height) };
    });
    const max = L.includes('844x390') ? 2 : 3;
    ok(`${L}: the bar shows 1-${max} goals (${bar.kinds.join(', ')})`, bar.n >= 1 && bar.n <= max, JSON.stringify(bar));
    ok(`${L}: the goals, the restore button, the rank pill, the gear and every resource sit in the top bar and clear of each other`, bar.inBar && bar.hit.length === 0, JSON.stringify(bar));
    await auditOk(s, L, 'the goal bar', /tn-goal|tn-rst|rk-hudbtn|tn-gear/);
    await s.shot('goals');
    if (bar.kinds.includes('gift')) {
      await s.tap('.tn-goal[data-goal="gift"]', 700);
      ok(`${L}: the gift goal opens the gift window (the week's chest)`, await s.visible('.dg-box'));
      await s.p.keyboard.press('Escape');
      await s.p.waitForTimeout(400);
    }
    await s.tap('.tn-rst', 700);
    ok(`${L}: the restore button opens the milestones, with the newbie boost line`, (await s.visible('.tn-restore .tn-ms li')) && /Output is \+\d+% for now/.test(await s.text('.tn-restore')));
    await s.tap('.tn-restore .town-box-h [data-a="townClose"]', 500);
    await s.fits('town');
    s.clean('welcome and goals');
    // ---------- the same session again: no sheet ----------
    await s.open();
    s.bad.splice(0, s.bad.length, ...s.bad.filter((b) => !/^failed \/api\/events/.test(b)));
    await s.waitView('town');
    await s.waitFor('.tn-goal', 8000);
    await s.p.waitForTimeout(2500);
    ok(`${L}: a reload in the same session shows no sheet again`, !(await s.has('.wb-box')));
    s.clean('reload');
  } finally {
    await s.close();
  }
}

// a short time away (1 hour): no sheet; and the Thai sheet on a phone
{
  const vp = VPS.phone;
  const pid = `e2e-welcome-short-${Date.now()}`;
  await town(pid);
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': 'en', 'mochi.history.v1': history(), 'mochi.sess': sess(H) } });
  try {
    await s.open();
    await s.waitView('town');
    await s.waitFor('.tn-goal', 8000);
    await s.p.waitForTimeout(3000);
    ok(`${vp.label}: 1 hour away: no sheet`, !(await s.has('.wb-box')));
    s.clean('short away');
  } finally {
    await s.close();
  }
  const pth = `e2e-welcome-th-${Date.now()}`;
  await town(pth);
  const t = await session(vp, { keys: { 'mochi.pid': pth, 'mochi.lang': 'th', 'mochi.history.v1': history(), 'mochi.sess': sess(26 * H) } });
  try {
    await t.open();
    await t.waitView('town');
    ok(`${vp.label}: Thai: the sheet says ยินดีต้อนรับกลับ and "ไม่อยู่ 26 ชม."`, (await t.waitFor('.wb-box', 10000)) && /ยินดีต้อนรับกลับ/.test(await t.text('.wb-box')) && /ไม่อยู่ 26 ชม\./.test(await t.text('.wb-box')), await t.text('.wb-box'));
    await auditOk(t, vp.label, 'the Thai sheet', /wb-|welcome/i);
    await t.shot('welcome-th');
    await t.tap('.wb-box [data-a="welcomeClose"]', 500);
    ok(`${vp.label}: Thai: "ไว้ทีหลัง" closes it and the Thai goal bar is there`, !(await t.has('.wb-box')) && (await t.count('.tn-goal')) >= 1);
    await auditOk(t, vp.label, 'the Thai goal bar', /tn-goal|tn-rst|rk-hudbtn|tn-gear/);
    await t.shot('goals-th');
    t.clean('thai');
  } finally {
    await t.close();
  }
}
summary('e2e-welcome.json');
