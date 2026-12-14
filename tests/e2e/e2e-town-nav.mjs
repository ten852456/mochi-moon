// The town's main buttons (Play · Arena, Tower, Heroes) where a thumb finds them. Owner report on v0.0.11: on an
// upright phone the round Play sat 36-44 px right of the screen's centre (four buttons spread "space-around", Play
// the third) and the Tower was a faint icon alone on the far edge. Checked at five upright phones (320x640 to
// 430x932), two phones on their side, an upright tablet and a PC, in Thai and English: every button is inside the
// screen and above its bottom safe area, over nothing (the other buttons, the Today card, the zoom buttons, the tip),
// finger-sized, with its words whole (nothing cut off with "…"); on upright screens Play is on the centre line with
// Tower and Heroes on either side of it (the PC's order), on the PC the row is centred. Also a run in progress (Play
// says Resume and the run's day) and a town with the Market open (a fifth button: Play stays in the middle).
// Usage (fresh local server, see README.md): node e2e-town-nav.mjs <baseUrl> <outDir>   (VP=<regex> picks sizes)
import { ok, session, summary } from './lib.mjs';

const T = { isMobile: true, hasTouch: true };
const SIZES = [
  ['phone-320x640', { viewport: { width: 320, height: 640 }, ...T }],
  ['phone-360x780', { viewport: { width: 360, height: 780 }, ...T }],
  ['phone-390x844', { viewport: { width: 390, height: 844 }, ...T }],
  ['phone-412x915', { viewport: { width: 412, height: 915 }, ...T }],
  ['phone-430x932', { viewport: { width: 430, height: 932 }, ...T }],
  ['land-844x390', { viewport: { width: 844, height: 390 }, ...T }],
  ['land-667x375', { viewport: { width: 667, height: 375 }, ...T }],
  ['tablet-820x1180', { viewport: { width: 820, height: 1180 }, ...T }],
  ['pc-1280x720', { viewport: { width: 1280, height: 720 } }],
];

/** the nav's buttons and what is around them, measured in the page */
const measure = (s) =>
  s.p.evaluate(() => {
    const box = (e) => {
      const r = e.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
    };
    const shown = (e) => e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden';
    const btns = [...document.querySelectorAll('.tn-nav > button')].filter(shown).map((e) => ({
      cls: [...e.classList].find((c) => /^tn-(play|again|n-)/.test(c)) ?? e.className,
      ...box(e),
      // words cut short: an element whose text is wider than its box (ellipsis or overflow)
      cut: [...e.querySelectorAll('span, b, small')].filter((k) => shown(k) && k.scrollWidth > k.clientWidth + 1).map((k) => `${k.className || k.tagName}: ${k.textContent}`),
      text: e.innerText.replace(/\s+/g, ' ').trim(),
    }));
    const others = [...document.querySelectorAll('.tn .tn-card, .tn .tn-zoom, .tn .tn-tip, .tn .tn-fold')].filter(shown).map((e) => ({ cls: e.className.split(' ').slice(0, 2).join('.'), ...box(e) }));
    const nav = document.querySelector('.tn-nav');
    return { vw: innerWidth, vh: innerHeight, btns, others, nav: nav ? box(nav) : null, padB: nav ? parseFloat(getComputedStyle(nav).paddingBottom) : 0 };
  });
const hit = (a, b, m = 0) => a.l < b.r - m && b.l < a.r - m && a.t < b.b - m && b.t < a.b - m;

function check(L, m, { upright, pc }) {
  const play = m.btns.find((b) => b.cls === 'tn-play');
  const tower = m.btns.find((b) => b.cls === 'tn-n-tower');
  const hero = m.btns.find((b) => b.cls === 'tn-n-hero');
  if (!ok(`${L}: Play, Tower and Heroes are on screen`, play && tower && hero, m.btns.map((b) => b.cls).join(' '))) return;
  // the Play ring and its shadow reach ~10 px past the box: keep that inside too
  const out = m.btns.filter((b) => b.l < 0 || b.r > m.vw || b.t < 0 || b.b > m.vh).map((b) => b.cls);
  ok(`${L}: every nav button is inside the screen`, !out.length, out.join(' '));
  ok(`${L}: Play's ring is inside the screen`, play.l >= 4 && play.r <= m.vw - 4 && play.b <= m.vh - 4, `${Math.round(play.l)}..${Math.round(play.r)} / ${m.vw}, bottom ${Math.round(play.b)}`);
  const over = [];
  for (let i = 0; i < m.btns.length; i++) for (let j = i + 1; j < m.btns.length; j++) if (hit(m.btns[i], m.btns[j], 1)) over.push(`${m.btns[i].cls}×${m.btns[j].cls}`);
  for (const b of m.btns) for (const o of m.others) if (hit(b, o, 1)) over.push(`${b.cls}×${o.cls}`);
  ok(`${L}: the nav buttons cover nothing (each other, the Today / Idle card, zoom, tip)`, !over.length, over.join(', '));
  const small = m.btns.filter((b) => b.w < 44 || b.h < 44).map((b) => `${b.cls} ${Math.round(b.w)}x${Math.round(b.h)}`);
  ok(`${L}: every nav button is at least 44x44`, !small.length, small.join(', '));
  ok(`${L}: Play is the biggest button`, m.btns.every((b) => b === play || b.w * b.h <= play.w * play.h), `${Math.round(play.w)}x${Math.round(play.h)}`);
  const cut = m.btns.flatMap((b) => b.cut.map((c) => `${b.cls} (${c})`));
  ok(`${L}: no nav words cut off`, !cut.length, cut.join(', '));
  ok(`${L}: Tower is left of Play, Heroes right of it (the PC's order)`, tower.r <= play.l + 1 && hero.l >= play.r - 1, `${Math.round(tower.r)} | ${Math.round(play.l)}..${Math.round(play.r)} | ${Math.round(hero.l)}`);
  const mid = (b) => (b.l + b.r) / 2;
  if (upright) {
    ok(`${L}: Play is on the screen's centre line`, Math.abs(mid(play) - m.vw / 2) <= 1, `${mid(play).toFixed(1)} vs ${m.vw / 2}`);
    ok(`${L}: Play is round and big (>= 80 px)`, Math.abs(play.w - play.h) < 1 && play.w >= 80, `${Math.round(play.w)}x${Math.round(play.h)}`);
    ok(`${L}: Play stands over the bar (raised), the bar runs to the bottom`, m.nav && play.t < m.nav.t && Math.abs(m.nav.b - m.vh) <= 1, `${Math.round(play.t)} < ${Math.round(m.nav?.t)}`);
    ok(`${L}: Tower and Heroes sit the same distance from Play's centre`, Math.abs(mid(play) - mid(tower) - (mid(hero) - mid(play))) <= 2, `${(mid(play) - mid(tower)).toFixed(0)} / ${(mid(hero) - mid(play)).toFixed(0)}`);
    ok(`${L}: the bar keeps room under its buttons (and the safe area)`, m.padB >= 6, m.padB);
    ok(`${L}: Play says what it plays (its word and the line under it)`, /^(เล่น|เล่นต่อ|Play|Resume) (สนามประลอง|Arena|วันที่ \d+|Day \d+)/.test(play.text), play.text);
  } else {
    if (pc) ok(`${L}: the row of buttons is centred`, m.nav && Math.abs((m.nav.l + m.nav.r) / 2 - m.vw / 2) <= 1, m.nav && `${((m.nav.l + m.nav.r) / 2).toFixed(1)} vs ${m.vw / 2}`);
    ok(`${L}: Play, Tower and Heroes share one centre line (one row)`, Math.abs((tower.t + tower.b) / 2 - (play.t + play.b) / 2) <= 1 && Math.abs((hero.t + hero.b) / 2 - (play.t + play.b) / 2) <= 1);
    ok(`${L}: Play reads "Play · Arena" or the run's day`, /(เล่น · สนามประลอง|Play · Arena|เล่นต่อ|Continue)/.test(play.text), play.text);
  }
}

const only = process.env.VP ? new RegExp(process.env.VP) : null;
for (const [name, opts] of SIZES) {
  if (only && !only.test(name)) continue;
  const upright = opts.viewport.width < opts.viewport.height;
  const pc = !opts.hasTouch;
  for (const lang of ['th', 'en']) {
    const L = `${name} ${lang.toUpperCase()}`;
    const s = await session({ label: `${name}-${lang}`, opts }, { keys: { 'mochi.lang': lang }, locale: lang === 'th' ? 'th-TH' : 'en-US' });
    try {
      await s.open();
      ok(`${L}: the town opens`, await s.waitView('town', 15000));
      await s.waitFor('.tn-nav', 8000);
      await s.p.waitForTimeout(1500);
      check(L, await measure(s), { upright, pc });
      await s.shot('town');
      if (upright) {
        // a run in progress: Play says Resume and the run's day
        await s.tap('.tn-play[data-a="enterArena"]', 1400);
        await s.waitFor('.pk-card', 6000);
        await s.p.waitForTimeout(800);
        await s.tap('.pk-card', 700);
        await s.tap('.pk-start', 2000);
        if (await s.waitView('shop')) {
          await s.p.waitForTimeout(800);
          await s.p.evaluate(() => document.querySelector('#panel [data-a="town"]')?.click());
          await s.waitView('town');
          await s.p.waitForTimeout(1500);
          const m = await measure(s);
          const play = m.btns.find((b) => b.cls === 'tn-play');
          ok(`${L} (run open): Play says Resume and the day`, /^(เล่นต่อ วันที่ 1|Resume Day 1)/.test(play?.text ?? ''), play?.text);
          check(`${L} (run open)`, m, { upright, pc });
          await s.shot('town-run');
        } else ok(`${L}: a run starts`, false, await s.view());
        // the Market open: a fifth button, Play stays in the middle
        await s.p.route('**/api/vault?*', async (route) => {
          const r = await route.fetch();
          const j = await r.json().catch(() => null);
          await route.fulfill({ response: r, json: j ? { ...j, marketOpen: true } : j });
        });
        s.clean('town-nav (before the reload)');
        await s.p.reload({ waitUntil: 'load' });
        // the reload cuts off the usage events still on their way: not a failure
        for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events /.test(s.bad[i])) s.bad.splice(i, 1);
        await s.waitView('town', 15000);
        await s.waitFor('.tn-n-market', 8000);
        await s.p.waitForTimeout(1500);
        const mm = await measure(s);
        ok(`${L} (Market open): the Market button shows`, mm.btns.some((b) => b.cls === 'tn-n-market'));
        check(`${L} (Market open)`, mm, { upright, pc });
        await s.shot('town-market');
        await s.p.unroute('**/api/vault?*').catch(() => {});
      }
      s.clean('town-nav');
    } finally {
      await s.close();
    }
  }
}
summary('e2e-town-nav.json');
