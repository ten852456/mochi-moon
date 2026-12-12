// Daily Event reward on the town's event card (features/event/dailyEvent.ts; server routes/event.ts; design
// docs/design/daily-event.md "Reward"). Usage: node e2e-event-reward.mjs <baseUrl> <outDir>  (a fresh server;
// README.md). At 390x844 (Thai), 844x390 and 1280x800 (English), one player who has finished a run before:
// 1. the card says today's reward (first Casual / Sprint run with 3+ wins: +20 stardust and the kind's badge) and the
//    7 badges (0/7, today's kind marked), inside the Today card, the page not scrolling;
// 2. with the server's answer patched to "paid today, 3 badges" the row says the reward is in and 3 badges are lit.
// The payment itself is checked through the real handlers in tests/event-reward-check.ts. AUDIT=1 runs ./audit.mjs.
import { ok, session, summary, VIEWPORTS } from './lib.mjs';

const VPS = {
  phone: { ...VIEWPORTS.phone, lang: 'th' },
  land: { ...VIEWPORTS.land, lang: 'en' },
  desk: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } }, lang: 'en' },
};
const vps = (process.env.VP ?? 'phone,land,desk').split(',').map((k) => VPS[k]).filter(Boolean);
const audit = process.env.AUDIT === '1' ? (await import('./audit.mjs')).auditPage : null;
const PAST = JSON.stringify([{ runId: 'e2e-past', hero: 'knight', wins: 3, losses: 3, day: 6, mode: 'casual', t: Date.now() - 864e5 }]);

async function showCard(s) {
  await s.waitFor('.dev-card', 8000);
  if (!(await s.visible('.dev-card'))) await s.tap('[data-a="townTab"][data-i="today"]', 600);
  return s.visible('.dev-card');
}
async function auditOk(s, L, where) {
  if (!audit) return;
  const found = (await s.p.evaluate(audit)).filter((x) => !/^ELLIPSIS|^SMALL TARGET/.test(x) && /dev-/.test(x));
  ok(`${L}: ${where}: the layout audit finds no overlap`, found.length === 0, found.join(' | '));
}

for (const vp of vps) {
  const L = vp.label;
  const en = vp.lang === 'en';
  const s = await session(vp, { keys: { 'mochi.lang': vp.lang, 'mochi.history.v1': PAST } });
  try {
    await s.open();
    await s.waitView('town');
    ok(`${L}: the event card is in Today`, await showCard(s));
    await s.waitFor('.dev-rw', 6000);
    const t = await s.text('.dev-card');
    ok(`${L}: it says today's reward: the first 3+ win Casual / Sprint run, +20 stardust and the badge`, en ? /First Casual or Sprint run with 3\+ wins today: \+20 stardust and the .+ badge/.test(t) : /ครั้งแรกวันนี้: \+20 ผงดาว และตรา/.test(t), t);
    ok(`${L}: 7 badges, none yet, today's kind marked, "0/7"`, (await s.count('.dev-pips i')) === 7 && (await s.count('.dev-pips i.on')) === 0 && (await s.count('.dev-pips i.now')) === 1 && /0\/7/.test(await s.text('.dev-badges')));
    const box = await s.p.$eval('.dev-card', (e) => {
      const r = e.getBoundingClientRect();
      const today = e.closest('.tn-today')?.getBoundingClientRect();
      return { fits: e.scrollWidth <= e.clientWidth + 1 && r.right <= innerWidth + 1, inToday: !!today && r.left >= today.left - 1 && r.right <= today.right + 1 };
    });
    ok(`${L}: the card fits its width, inside Today`, box.fits && box.inToday, JSON.stringify(box));
    await auditOk(s, L, 'the event card');
    await s.fits('town with the event reward');
    await s.shot('event-reward');
    s.clean('event reward');

    // the server says: paid today, 3 badges
    await s.p.route('**/api/event?*', async (route) => {
      const r = await route.fetch();
      const j = await r.json();
      await route.fulfill({ response: r, json: { ...j, mine: { got: true, kinds: ['star', 'shield', j.event.kind === 'star' || j.event.kind === 'shield' ? 'ember' : j.event.kind] } } });
    });
    await s.open();
    s.bad.splice(0, s.bad.length, ...s.bad.filter((b) => !/^failed \/api\/events/.test(b)));
    await s.waitView('town');
    await showCard(s);
    await s.waitFor('.dev-rw.done', 6000);
    ok(`${L}: paid today: the row says the reward is in`, en ? /Today's event reward is in \(\+20 stardust\)/.test(await s.text('.dev-rw')) : /รับรางวัลอีเวนต์วันนี้แล้ว/.test(await s.text('.dev-rw')));
    ok(`${L}: 3 badges lit, "3/7"`, (await s.count('.dev-pips i.on')) === 3 && /3\/7/.test(await s.text('.dev-badges')));
    await auditOk(s, L, 'the paid card');
    await s.shot('event-reward-paid');
    s.clean('event reward paid');
  } finally {
    await s.close();
  }
}
summary('e2e-event-reward.json');
