// End-to-end check of the game in a real browser at 1280x720, 844x390 and 390x844 (touch): first visit (story,
// guided tutorial, ruined town, first repair), town, a whole run (hero pick, shop, fight, result, relic, run end),
// the rank screens, the Tower's zone intro, the one-screen rule, page errors and failed requests, plus the API and
// asset checks. Usage: node e2e.mjs <baseUrl> <outDir>   (ONLY=<regex> runs some sections, VP=desktop,land,phone)
// Run it on a fresh local server: it makes players, runs and climbs.
import { BASE, OUT, VIEWPORTS, ok, only, session, summary } from './lib.mjs';

const vps = (process.env.VP ?? 'desktop,land,phone').split(',').map((k) => VIEWPORTS[k]).filter(Boolean);
const rid = () => 'e2e-' + Math.random().toString(36).slice(2, 10);
/**
 * Moon Points count only from MOON_START (server env; unset or ahead = off, the release default until the owner sets
 * it). The rank checks follow what the server says; run once more with MOON_START in the past to check the "on" side.
 */
const MOON_ON = await fetch(BASE + '/api/rank').then((r) => r.json()).then((j) => !!j.moon?.on, () => false);
console.log(`Moon Points are ${MOON_ON ? 'ON' : 'OFF (MOON_START unset or ahead)'} on this server`);

// ---------- API and assets (no browser) ----------
async function api() {
  const j = async (u, init) => { const r = await fetch(BASE + u, init); return [r.status, await r.text(), r]; };
  const post = (u, b) => j(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  ok('api: version answers', (await j('/api/version'))[0] === 200);
  ok('api: __proto__ run id rejected', (await post('/api/fight', { runId: '__proto__', day: 1, build: {} }))[0] === 400);
  ok('api: profile with a bad id rejected', (await j('/api/profile?playerId=__proto__'))[0] === 400);
  for (const period of ['moon', 'day', 'tower', 'season']) ok(`api: leaderboard ${period} answers`, (await j('/api/leaderboard?period=' + period))[0] === 200);
  ok('api: rank table answers', JSON.parse((await j('/api/rank'))[1]).table?.length === 5);
  ok('api: scout answers', (await j('/api/scout?day=2&rating=1000'))[0] === 200);
  ok('api: profile look refuses an unknown player', (await post('/api/profile/look', { playerId: rid(), title: '' }))[0] === 404);
  for (const [f, type] of [['/assets/img/logo.webp', 'image/webp'], ['/assets/sfx/click.ogg', 'audio/ogg'], ['/assets/voice/en/champion.mp3', 'audio/mpeg'], ['/assets/img/og.jpg', 'image/jpeg']]) {
    const [st, , r] = await j(f);
    ok(`api: asset ${f}`, st === 200 && (r.headers.get('content-type') ?? '').startsWith(type), `${st} ${r.headers.get('content-type')}`);
  }
  const story = await j('/assets/img/story/p1.webp');
  ok('api: story art is served', story[0] === 200 || story[0] === 404, String(story[0])); // name may change: only no 5xx
  const tr = await j('/../../package.json');
  ok('api: path traversal blocked', !tr[1].includes('"mochi-moon"'), String(tr[0]));
  ok('api: /play page answers', (await j('/play'))[0] === 200);
}

// ---------- town helpers (PR #31's town screen) ----------
/** the Today / Idle cards are folded on short screens (the fold buttons) and on upright phones (nav / tip) */
async function showCard(s, which) {
  const card = which === 'today' ? '.tn-today' : '.tn-idle';
  if (await s.visible(card)) return true;
  if (await s.visible(`.tn-fold-b[data-i="${which}"]`)) await s.tap(`.tn-fold-b[data-i="${which}"]`, 600);
  else if (await s.visible(`[data-a="townTab"][data-i="${which}"]`)) await s.tap(`[data-a="townTab"][data-i="${which}"]`, 600);
  return s.visible(card);
}
/** the header (language, sound, settings) sits behind a gear in the town and on phones (data-a="townSettings") */
async function openHeader(s) {
  if (!(await s.visible('header .vol-btn')) && (await s.visible('[data-a="townSettings"]'))) await s.tap('[data-a="townSettings"]:visible', 500);
  return s.visible('header .vol-btn');
}

// ---------- first visit: story, guide, ruined town, first repair ----------
async function firstVisit(vp) {
  const L = vp.label;
  let s = await session(vp, { first: true });
  try {
    await s.open();
    ok(`${L}: first visit: the story start card shows`, await s.waitFor('.st-root .st-start [data-s="go"]', 6000));
    await s.shot('story-card');
    await s.tap('.st-start [data-s="go"]', 1500);
    const dot0 = await s.p.locator('.st-dots i').evaluateAll((xs) => xs.findIndex((x) => x.classList.contains('on')));
    ok(`${L}: first visit: Watch plays the prologue (panel dots, subtitles)`, dot0 >= 0 && (await s.has('.st-sub p')), `dot ${dot0}`);
    ok(`${L}: first visit: the prologue is marked seen once it starts`, (await s.p.evaluate(() => localStorage.getItem('mm.story.prologue.v1'))) === '1');
    await s.tap('.st-stage', 900);
    const dot1 = await s.p.locator('.st-dots i').evaluateAll((xs) => xs.findIndex((x) => x.classList.contains('on')));
    ok(`${L}: first visit: tapping the story moves to the next panel`, dot1 > dot0, `${dot0} → ${dot1}`);
    await s.shot('story-panel');
    await s.fits('story');
    await s.tap('.st-skip', 900);
    ok(`${L}: first visit: Skip ends the story`, !(await s.has('.st-root')));
    ok(`${L}: first visit: the guided tutorial starts after the story`, await s.waitFor('.gd-root .gd-bubble', 5000));
    await s.shot('guide');
    await s.fits('guide');
    await s.tap('.gd-skip', 800);
    ok(`${L}: first visit: the guide can be skipped`, !(await s.has('.gd-root')) && /skipped|done/.test((await s.p.evaluate(() => localStorage.getItem('mm.guide.v1'))) ?? ''));
    ok(`${L}: first visit: the town shows`, await s.waitView('town'));
    // the ruined town: the first-steps card asks for the repair (the town's gift pays for it)
    await s.waitFor('.tn-today', 6000);
    await showCard(s, 'today');
    ok(`${L}: first visit: no map bubbles over ruins`, (await s.count('.tn-bub')) === 0);
    ok(`${L}: first visit: the first-steps card asks to repair the ruined lumber yard`, await s.waitFor('.fsteps [data-a="farmUpgrade"][data-i="lumber"]', 6000), await s.text('.fsteps'));
    await s.shot('town-ruin');
    await s.tap('.fsteps [data-a="farmUpgrade"][data-i="lumber"]', 1500);
    ok(`${L}: first visit: Repair moves the first-steps card to the next step`, !(await s.has('.fsteps [data-a="farmUpgrade"][data-i="lumber"]')) && (await s.has('.fsteps')), await s.text('.fsteps'));
    const lv = await s.p.evaluate(async () => {
      const r = await fetch('/api/farm?playerId=' + encodeURIComponent(localStorage.getItem('mochi.pid') ?? ''));
      return (await r.json()).lv?.lumber;
    }).catch(() => null);
    ok(`${L}: first visit: the server has the lumber yard repaired (Lv1)`, lv === 1, String(lv));
    await s.shot('town-repaired');
    // the repaired lumber yard has free job slots: a bubble over it sends an idle hero
    if (await s.waitFor('.tn-bub', 5000)) {
      const n0 = await s.count('.tn-bub');
      await s.shot('town-bubble');
      await s.tap('.tn-bub', 1500);
      const lj = await s.p.evaluate(async () => {
        const r = await fetch('/api/farm?playerId=' + encodeURIComponent(localStorage.getItem('mochi.pid') ?? ''));
        return (await r.json()).jobs?.lumber?.length ?? 0;
      }).catch(() => 0);
      ok(`${L}: first visit: a map bubble sends a hero to the repaired lumber yard`, lj >= 1, `bubbles ${n0}, lumber jobs ${lj}`);
    } else ok(`${L}: first visit: a map bubble shows over the repaired lumber yard`, false, 'no .tn-bub');
    s.clean('first visit');
  } finally {
    await s.close();
  }
  // the start card's Skip goes straight to the guide
  s = await session(vp, { first: true });
  try {
    await s.open();
    await s.waitFor('.st-start [data-s="skip"]', 6000);
    await s.tap('.st-start [data-s="skip"]', 1200);
    ok(`${L}: first visit: Skip on the start card goes straight to the guide`, !(await s.has('.st-root')) && (await s.waitFor('.gd-root', 4000)));
    s.clean('story skip');
  } finally {
    await s.close();
  }
  // the town's gift may go to the mine first (the sim allows it): the first quest takes any repair, it does not wait
  // hours for the lumber ruin to make 30 wood
  s = await session(vp, { first: true });
  try {
    await s.open();
    await s.waitFor('.st-start [data-s="skip"]', 6000);
    await s.tap('.st-start [data-s="skip"]', 1200);
    if (await s.waitFor('.gd-skip', 4000)) await s.tap('.gd-skip', 800);
    await s.waitView('town');
    await s.waitFor('.tn-today', 6000);
    await showCard(s, 'today');
    await s.waitFor('.fsteps [data-a="farmUpgrade"][data-i="lumber"]', 6000);
    // open the mine (as a tap on the map does) and repair it from its panel
    await s.p.evaluate(() => {
      const b = document.createElement('button');
      b.dataset.a = 'goto';
      b.dataset.i = 'mine';
      (document.getElementById('panel') ?? document.body).appendChild(b); // the UI's clicks are delegated on #panel
      b.click();
      b.remove();
    });
    const btn = '[data-a="farmUpgrade"][data-i="mine"]';
    ok(`${L}: mine first: the mine's panel offers its repair`, await s.waitFor(btn, 4000));
    await s.tap(`${btn}:visible`, 1500);
    const lv = await s.p.evaluate(async () => {
      const r = await fetch('/api/farm?playerId=' + encodeURIComponent(localStorage.getItem('mochi.pid') ?? ''));
      return (await r.json()).lv;
    }).catch(() => null);
    ok(`${L}: mine first: the server has the mine repaired and the lumber yard still a ruin`, lv?.mine === 1 && lv?.lumber === 0, JSON.stringify(lv));
    if (await s.visible('button[data-a="townClose"]')) await s.tap('button[data-a="townClose"]:visible', 600);
    await showCard(s, 'today');
    ok(`${L}: mine first: the first quest ticks (the card moves to the next step)`, (await s.has('.fsteps')) && !(await s.has('.fsteps [data-a="farmUpgrade"]')) && (await s.has('.fsteps-dots i.on')), await s.text('.fsteps'));
    await s.shot('town-mine-first');
    s.clean('mine first');
  } finally {
    await s.close();
  }
}

// ---------- town ----------
async function town(vp) {
  const L = vp.label;
  const s = await session(vp);
  try {
    await s.open();
    ok(`${L}: town: view is the town`, await s.waitView('town'));
    await s.waitFor('.tn-res', 6000);
    await s.p.waitForTimeout(1200);
    ok(`${L}: town: the top bar has resources, the rank pill, the goal bar with the restore button and the gear`, (await s.visible('.tn-top .tn-res')) && (await s.visible('.tn-rank .rk-hudbtn')) && (await s.visible('.tn-strip .tn-rst')) && (await s.visible('.tn-gear')));
    ok(`${L}: town: the map canvas is drawn`, await s.has('#stage canvas'));
    const phone = vp.opts.viewport.width < 600;
    ok(`${L}: town: ${phone ? 'the bottom nav with Play' : 'the big Play button'}`, (await s.visible('.tn-nav .tn-play')) && (phone ? !(await s.visible('.tn-play-l')) && (await s.visible('.tn-n-tower')) : await s.visible('.tn-play-l')));
    await s.fits('town');
    await s.shot('town');
    // the home view: on a wide screen the town's whole width is in view (its edge buildings and names were cut at
    // 1440x900); the drag hint on an upright phone keeps clear of the + / − buttons
    {
      const v = await s.p.evaluate(() => { const t = window.__townView(); return { s: t.s, rw: t.rw, rh: t.rh, k: t.k, home: t.home, left: t.left }; });
      if (vp.opts.viewport.width >= vp.opts.viewport.height) ok(`${L}: town: on a wide screen the map opens with the town's whole width in view`, 640 * v.s <= v.rw + 1 && Math.abs(v.k - v.home) < 0.003, JSON.stringify(v));
      else ok(`${L}: town: an upright phone opens at the cover view (the town big, a drag looks round)`, Math.abs(v.home - 1) < 0.003 && Math.abs(v.k - 1) < 0.003, JSON.stringify(v));
      const hint = await s.p.evaluate(() => {
        const h = document.querySelector('.tn-drag');
        const hr = h?.getBoundingClientRect();
        if (!hr || !hr.width || getComputedStyle(h).display === 'none') return null;
        const z = [...document.querySelectorAll('.tn-zoom button')].map((b) => b.getBoundingClientRect());
        return { over: z.some((r) => r.left < hr.right && r.right > hr.left && r.top < hr.bottom && r.bottom > hr.top), inside: hr.left >= 0 && hr.right <= innerWidth };
      });
      if (hint) ok(`${L}: town: the drag hint is on the screen and clear of the zoom buttons`, !hint.over && hint.inside, JSON.stringify(hint));
      // the header's feedback button (wide screens) says what it is
      if (await s.visible('header .fb-open')) {
        const fb = await s.p.evaluate(() => { const b = document.querySelector('header .fb-open'); const t = b.querySelector('.fb-open-t'); return { aria: b.getAttribute('aria-label'), title: b.title, word: t && getComputedStyle(t).display !== 'none' ? t.textContent : '' }; });
        ok(`${L}: header: the feedback button is named (aria-label, tooltip${vp.opts.viewport.width >= 1100 ? ', a word beside the bulb' : ''})`, /feedback|ความเห็น/i.test(fb.aria ?? '') && fb.title.length > 10 && (vp.opts.viewport.width < 1100 || /Feedback|ความเห็น/.test(fb.word)), JSON.stringify(fb));
      }
    }
    // zoom (townWorld.ts): − steps out to the farthest view (the whole town clear of the screen's UI, the moon round
    // it), + steps back in; the page still fits
    {
      const [k0, home] = await s.p.evaluate(() => [window.__townView?.().k, window.__townView?.().home]);
      for (let i = 0; i < 6; i++) await s.tap('[data-zoom="out"]', 250);
      await s.p.waitForTimeout(600);
      const farView = () => s.p.evaluate(() => {
        const c = document.querySelector('#stage canvas').getBoundingClientRect();
        const over = [...document.querySelectorAll('.tn .tn-top, .tn .tn-card, .tn .tn-nav > *, .tn .tn-zoom, .tn .tn-tip, .tn .tn-fold')].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.left < c.right - 1 && r.right > c.left + 1 && r.top < c.bottom - 1 && r.bottom > c.top + 1;
        }).map((e) => e.className);
        const v = window.__townView();
        return { k: v.k, min: v.min, land: !!document.querySelector('.tw-back.on .tw-land'), over };
      });
      const far = await farView();
      ok(`${L}: town: zoom out reaches the farthest view: the whole town clear of the UI, the moon round it`, Math.abs(k0 - home) < 0.003 && far.min < 1 && Math.abs(far.k - far.min) < 0.003 && far.land && !far.over.length, JSON.stringify({ k0, home, ...far }));
      await s.fits('town');
      await s.shot('town-zoom-far');
      for (let i = 0; i < 6; i++) await s.tap('[data-zoom="in"]', 250);
      await s.p.waitForTimeout(600);
      const near = await s.p.evaluate(() => ({ ...window.__townView(), land: !!document.querySelector('.tw-back.on') }));
      ok(`${L}: town: zoom in comes back closer than the default, the land put away`, near.k >= 1 && Math.abs(near.k - near.max) < 0.003 && !near.land, JSON.stringify({ k: near.k, max: near.max }));
      // a drag at the farthest view leaves the page where it is and opens nothing
      await s.p.evaluate(() => window.__townZoom(0.01));
      await s.p.waitForTimeout(300);
      const at = await s.p.evaluate(() => { const v = window.__townView(); return [v.clipX + v.free.x + v.free.w / 2, v.clipY + v.free.y + v.free.h / 2]; });
      await s.swipe(at[0], at[1], at[0] - 60, at[1]);
      ok(`${L}: town: a drag at the farthest view pans and opens nothing`, !(await s.has('.town-box')) && (await s.p.evaluate(() => window.__townView().k === window.__townView().min)));
      await s.p.evaluate(() => window.__townZoom(window.__townView().home));
      await s.p.waitForTimeout(300);
      // at the default view a drag up brings the rooms at the map's bottom corners out from under the buttons
      const mid = await s.p.evaluate(() => { const v = window.__townView(); return [v.clipX + v.rw / 2, v.clipY + v.rh * 0.45]; });
      for (let i = 0; i < 4; i++) await s.swipe(mid[0], mid[1], mid[0], mid[1] - 110);
      await s.p.waitForTimeout(400);
      const low = await s.p.evaluate(() => {
        const v = window.__townView();
        const end = v.clipY + v.top + 300 * v.s;
        const ui = Math.min(...[...document.querySelectorAll('.tn .tn-nav > *, .tn .tn-zoom')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.top > v.clipY + v.rh / 2).map((r) => r.top), v.clipY + v.rh);
        return { k: v.k, home: v.home, end: Math.round(end), ui: Math.round(ui), land: !!document.querySelector('.tw-back.on'), open: !!document.querySelector('.town-box') };
      });
      ok(`${L}: town: at the default view the map's bottom can be dragged clear of the buttons`, Math.abs(low.k - low.home) < 0.003 && low.end <= low.ui + 2 && !low.open && (low.end >= low.ui - 2 || low.land), JSON.stringify(low));
      await s.shot('town-dragged');
    }
    // the restore button (beside the goal bar) opens its milestones
    await s.tap('.tn-rst', 700);
    ok(`${L}: town: the restore button opens the milestones`, await s.visible('.tn-restore .tn-ms li'));
    await s.shot('town-restore');
    await s.tap('.tn-restore .town-box-h [data-a="townClose"]', 500);
    ok(`${L}: town: the restore window closes`, !(await s.has('.tn-restore')));
    // Today card: rows with actions (a new town: Repair, Fill jobs, Play)
    ok(`${L}: town: the Today card shows (opened if folded)`, await showCard(s, 'today'));
    ok(`${L}: town: the Today card lists what to do with buttons`, (await s.count('.tn-today .tn-row')) >= 3 && (await s.count('.tn-today .tn-act')) >= 1, await s.text('.tn-today'));
    await s.shot('town-today');
    if (await s.has('.tn-today .tn-act[data-a="farmFill"]')) {
      await s.tap('.tn-today .tn-act[data-a="farmFill"]', 1500);
      const jobs = await s.p.evaluate(async () => {
        const r = await fetch('/api/farm?playerId=' + encodeURIComponent(localStorage.getItem('mochi.pid') ?? ''));
        const j = await r.json();
        return Object.values(j.jobs ?? {}).reduce((n, x) => n + x.length, 0);
      }).catch(() => 0);
      ok(`${L}: town: Fill jobs from the Today card sends the idle heroes`, jobs >= 1, `${jobs} jobs`);
    }
    // the first-steps card's glossary
    if (await s.has('.fsteps [data-a="glossary"]')) {
      await showCard(s, 'today');
      await s.tap('.fsteps [data-a="glossary"]', 700);
      ok(`${L}: town: the glossary opens`, await s.visible('.rn-modal .rn-body'));
      await s.tap('.rn-modal .rn-x', 400);
      ok(`${L}: town: the glossary closes`, !(await s.has('.rn-modal')));
    }
    // Idle card: every hero with its job
    ok(`${L}: town: the Idle card shows (opened if folded)`, await showCard(s, 'idle'));
    ok(`${L}: town: the Idle card lists the heroes and their jobs`, (await s.count('.tn-idle .tn-job')) >= 3, await s.text('.tn-idle'));
    await s.shot('town-idle');
    // the gear shows the header: settings (hold-to-buy), language, mute
    ok(`${L}: town: the gear shows the header`, await openHeader(s));
    await s.tap('header .vol-btn', 500);
    ok(`${L}: town: the settings panel opens with the hold-to-buy switch`, (await s.visible('.vol-panel')) && (await s.has('.vol-panel input[data-holdbuy]')));
    await s.shot('settings');
    await s.tap('.vol-panel .vol-x', 400);
    ok(`${L}: town: the settings panel closes`, !(await s.visible('.vol-panel')));
    // feedback from the settings panel (the way in on phones: the header has no room for its own button there)
    await openHeader(s);
    await s.tap('header .vol-btn', 500);
    await s.p.locator('.vol-panel .vol-fb').scrollIntoViewIfNeeded().catch(() => {});
    await s.shot('settings-feedback-button');
    await s.tap('.vol-panel .vol-fb', 600);
    ok(`${L}: town: Send feedback in the settings panel opens the form and says what goes with it`, (await s.visible('.fb-sheet .fb-card')) && !(await s.visible('.vol-panel')) && /town|เมือง/.test(await s.text('.fb-sheet .fb-ctx')), await s.text('.fb-sheet .fb-ctx'));
    await s.fits('feedback form');
    const fbFit = await s.p.evaluate(() => {
      const c = document.querySelector('.fb-sheet .fb-card').getBoundingClientRect();
      const b = document.querySelector('.fb-sheet .fb-send').getBoundingClientRect();
      return { top: Math.round(c.top), sendBottom: Math.round(b.bottom), ih: innerHeight, left: Math.round(c.left), right: Math.round(c.right), iw: innerWidth };
    });
    ok(`${L}: town: the whole feedback form is on screen, Send included`, fbFit.top >= 0 && fbFit.sendBottom <= fbFit.ih && fbFit.left >= 0 && fbFit.right <= fbFit.iw, JSON.stringify(fbFit));
    await s.shot('feedback-form');
    const fbReq = s.p.waitForRequest((r) => r.url().endsWith('/api/feedback') && r.method() === 'POST', { timeout: 6000 }).catch(() => null);
    await s.tap('.fb-sheet .fb-star[data-n="4"]', 200);
    await s.p.fill('.fb-sheet textarea', 'e2e: feedback from the town settings');
    await s.tap('.fb-sheet .fb-send', 300);
    const fbBody = JSON.parse((await fbReq)?.postData() ?? '{}');
    ok(`${L}: town: the feedback goes out with the screen, the device class and the build`, fbBody.screen === 'town' && fbBody.rating === 4 && /^\d+\.\d+\.\d+-sim\d+$/.test(fbBody.ver ?? '') && fbBody.device === (s.touch ? 'phone' : 'desktop') && fbBody.runId === undefined, JSON.stringify(fbBody).slice(0, 200));
    ok(`${L}: town: the form thanks and closes`, (await s.waitFor('.fb-sheet h3', 3000)) && (await s.p.waitForSelector('.fb-sheet', { state: 'detached', timeout: 4000 }).then(() => true, () => false)));
    await openHeader(s);
    await s.tap('header [data-lang="en"]', 700);
    ok(`${L}: town: English switch`, (await s.p.locator('html').getAttribute('lang')) === 'en' && /Play|Today|Idle/.test(await s.text('.tn')), (await s.text('.tn-nav')).slice(0, 60));
    await openHeader(s);
    await s.tap('header [data-lang="th"]', 700);
    ok(`${L}: town: Thai switch`, (await s.p.locator('html').getAttribute('lang')) === 'th');
    await openHeader(s);
    const m0 = await s.p.locator('.mute-btn').getAttribute('aria-pressed');
    await s.tap('.mute-btn', 300);
    ok(`${L}: town: mute toggles`, m0 !== (await s.p.locator('.mute-btn').getAttribute('aria-pressed')));
    await s.tap('.mute-btn', 300);
    if (await s.visible('header .vol-btn')) await s.tap('.tn-gear', 400);
    // nav: the Heroes button opens the Hero Hall window
    await s.tap('.tn-n-hero', 1000);
    ok(`${L}: town: the Heroes button opens the Hero Hall`, (await s.p.locator('.town-box[data-b]').getAttribute('data-b', { timeout: 1000 }).catch(() => null)) === 'hall');
    ok(`${L}: town: the Hero Hall no longer shows the egg (it is in the Hatchery)`, !(await s.has('.town-box .fnest')));
    await s.tap('.town-box-h [data-a="townClose"]', 500);
    // the two rooms: a tap on the building opens its window (farthest view: both are on screen)
    const tapMap = async (x, y) => {
      await s.p.evaluate(() => window.__townZoom(0.01));
      await s.p.waitForTimeout(600);
      const at = await s.p.evaluate(([a, b]) => { const v = window.__townView(); return [v.clipX + v.left + a * v.s, v.clipY + v.top + b * v.s]; }, [x, y]);
      await (s.touch ? s.p.touchscreen.tap(at[0], at[1]) : s.p.mouse.click(at[0], at[1]));
      await s.p.waitForTimeout(900);
      return s.p.locator('.town-box[data-b]').getAttribute('data-b', { timeout: 1000 }).catch(() => null);
    };
    ok(`${L}: town: a tap on the Hatchery opens it with the odds`, (await tapMap(64, 235)) === 'hatch' && (await s.count('.town-box .fodds tr')) === 5);
    await s.fits('hatchery');
    await s.shot('hatchery');
    await s.tap('.town-box-h [data-a="townClose"]', 500);
    ok(`${L}: town: a tap on the Dressing Room opens it, marked as a preview`, (await tapMap(576, 235)) === 'wardrobe' && (await s.visible('.wr-note b')) && (await s.count('.wr-hero')) >= 1);
    const posts = [];
    const onReq = (r) => r.method() !== 'GET' && r.url().includes('/api/farm') && posts.push(r.url());
    s.p.on('request', onReq);
    const mirror = await s.p.locator('.wr-chibi').innerHTML();
    // the Outfit tab: "Class default" plus the 9 outfit parts, each part with its source tag (colours owned / from eggs)
    await s.tap('.wr-look[data-a="wrPart"][data-i="robe"]', 500);
    ok(`${L}: town: a look goes on in the mirror, every look has its source tag, nothing is sent`, mirror !== (await s.p.locator('.wr-chibi').innerHTML()) && (await s.p.locator('.wr-look[data-i="robe"]').getAttribute('aria-pressed')) === 'true' && (await s.count('.wr-look')) === 10 && (await s.count('.wr-src')) === 9 && !posts.length, `${await s.count('.wr-look')} looks, ${await s.count('.wr-src')} tags ${posts.join(' ')}`);
    s.p.off('request', onReq);
    await s.fits('dressing room');
    await s.shot('dressing-room');
    await s.tap('.town-box-h [data-a="townClose"]', 500);
    await s.p.evaluate(() => window.__townZoom(1));
    // the rank pill goes straight to the leaderboard
    await s.tap('.rk-hudbtn', 1500);
    ok(`${L}: town: the rank pill opens the leaderboard`, (await s.view()) === 'leaderboard');
    await s.tap('.page-nav [data-a="town"]', 1200);
    ok(`${L}: town: back to town`, (await s.view()) === 'town');
    // Play
    await s.tap('.tn-play', 1200);
    ok(`${L}: town: Play opens the hero pick`, (await s.view()) === 'title');
    s.clean('town');
  } finally {
    await s.close();
  }
}

// ---------- a run ----------
const rowsN = (s) => s.count('.skillrow[data-i]');
const gold = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').gold);
/** an affordable shop card that buys a new skill (not an upgrade, not locked out) */
const buyable = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
async function closeDrawer(s) {
  if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
}
async function dismissSplash(s) {
  if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
}
/** buy by tapping the card (one tap buys); false when nothing is affordable */
async function tapBuy(s) {
  await closeDrawer(s);
  const b = s.p.locator(buyable).first();
  if (!(await b.count())) return false;
  await b.scrollIntoViewIfNeeded().catch(() => {});
  await (s.touch ? b.tap({ timeout: 4000 }) : b.click({ timeout: 4000 })).catch(() => {});
  await s.p.waitForTimeout(450);
  return true;
}
/** long-press (touch) or right-click (mouse) on an element */
async function press(s, loc) {
  await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await s.p.waitForTimeout(300);
  const b = await loc.boundingBox();
  if (!b) return;
  const x = b.x + Math.min(60, b.width / 2);
  const y = b.y + b.height / 2;
  if (s.touch) {
    const cdp = await s.ctx.newCDPSession(s.p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await s.p.waitForTimeout(650);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach().catch(() => {});
  } else await s.p.mouse.click(x, y, { button: 'right' });
  await s.p.waitForTimeout(500);
}

async function shopChecks(s) {
  const L = s.label;
  await dismissSplash(s);
  await s.fits('shop');
  await s.shot('shop-d1');
  ok(`${L}: shop: HUD shows HP, day and 10 win stars`, (await s.has('[data-hud="hp"]')) && (await s.has('[data-hud="day"]')) && (await s.count('.hud-star')) === 10);
  // feedback from the shop carries the run: day and hero (settings panel; behind the gear on upright phones)
  if (await openHeader(s)) {
    await s.tap('header .vol-btn', 500);
    await s.tap('.vol-panel .vol-fb', 600);
    const req = s.p.waitForRequest((r) => r.url().endsWith('/api/feedback') && r.method() === 'POST', { timeout: 6000 }).catch(() => null);
    await s.shot('shop-feedback');
    await s.p.fill('.fb-sheet textarea', 'e2e: feedback from the shop');
    await s.tap('.fb-sheet .fb-send', 300);
    const b = JSON.parse((await req)?.postData() ?? '{}');
    ok(`${L}: shop: feedback carries the screen, the run day and the hero`, b.screen === 'shop' && b.day === 1 && typeof b.hero === 'string' && b.hero.length > 2 && b.wins === 0, JSON.stringify(b).slice(0, 200));
    await s.p.waitForSelector('.fb-sheet', { state: 'detached', timeout: 4000 }).catch(() => {});
    if ((await s.visible('header .vol-btn')) && (await s.visible('.hdr-gear'))) await s.tap('.hdr-gear', 400); // fold the header again
  }
  // reroll (day 1's first one is free)
  const g3 = await gold(s);
  const names0 = await s.p.locator('.card.offer .offer-name').allInnerTexts();
  if (await s.tap('.shopv [data-a="reroll"]:visible', 700)) {
    const names1 = await s.p.locator('.card.offer .offer-name').allInnerTexts();
    ok(`${L}: shop: reroll changes the cards`, names1.join() !== names0.join() || (await gold(s)) !== g3, `${names0.length} cards`);
  }
  // one tap buys, Undo gives it back
  const r0 = await rowsN(s);
  const g0 = await gold(s);
  const shelf = () => s.p.evaluate(() => {
    const cards = [...document.querySelectorAll('.shopv .shop .card.offer[data-tip^="s:"]')];
    return {
      n: cards.length,
      caps: cards.map((c) => c.querySelector('.kbd, .kb-hint')?.textContent ?? '').join(''),
      pages: document.querySelectorAll('.shopv .shop-page').length,
      wishPage: Number(document.querySelector('.shopv .card.wish')?.closest('.shop-page')?.dataset.page ?? -1),
      sold: document.querySelectorAll('.shopv .shop .card.empty').length,
    };
  });
  const sh0 = await shelf();
  const bought = await tapBuy(s);
  const sh1 = await shelf();
  ok(`${L}: shop: the bought card leaves the shelf, the number keys count again from 1`, bought && sh1.n === sh0.n - 1 && sh1.sold === 0 && sh1.caps === '12345'.slice(0, sh1.n), `${sh0.n}→${sh1.n} cards, keys ${sh1.caps}`);
  ok(`${L}: shop: the moon wish comes forward`, sh1.wishPage <= sh0.wishPage && sh1.wishPage === sh1.pages - 1, `page ${sh0.wishPage + 1} of ${sh0.pages} → ${sh1.wishPage + 1} of ${sh1.pages}`);
  const r1 = await rowsN(s);
  const g1 = await gold(s);
  ok(`${L}: shop: one tap on a card buys it`, bought && r1 === r0 + 1 && g1 < g0, `rows ${r0}→${r1}, gold ${g0}→${g1}`);
  ok(`${L}: shop: an Undo toast shows after a buy`, await s.visible('.undo-toast.on .ut-undo'));
  const under = await s.p.evaluate(() => {
    const t = document.querySelector('.undo-toast.on')?.getBoundingClientRect();
    return [...document.querySelectorAll('.shopv .shop-page.cur button.buy, .shopv [data-a="reroll"], .shopv [data-a="fight"]')].filter((b) => {
      const r = b.getBoundingClientRect();
      return t && r.width && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
    }).length;
  });
  ok(`${L}: shop: the Undo toast covers no buy, reroll or Fight button`, under === 0, `${under} covered`);
  await s.shot('shop-undo');
  await s.tap('.undo-toast.on .ut-undo', 600);
  ok(`${L}: shop: Undo returns the skill and the gold`, (await rowsN(s)) === r0 && (await gold(s)) === g0, `rows ${await rowsN(s)}, gold ${await gold(s)}`);
  const sh2 = await shelf();
  ok(`${L}: shop: Undo puts the card back on the shelf`, sh2.n === sh0.n && sh2.caps === '12345'.slice(0, sh2.n), `${sh2.n} cards, keys ${sh2.caps}`);
  // two quick presses on the same place: the card that slid in under the finger is not bought
  const two = await s.p.evaluate(async (sel) => {
    const run = () => JSON.parse(localStorage.getItem('arena.run.v7'));
    const n0 = run().skills.length;
    const press = () => document.querySelector(sel)?.click();
    press();
    await new Promise((r) => setTimeout(r, 120));
    press();
    await new Promise((r) => setTimeout(r, 300));
    return run().skills.length - n0;
  }, buyable);
  ok(`${L}: shop: a double tap buys one card, not the next one too`, two === 1, `${two} bought`);
  await s.tap('.undo-toast.on .ut-undo', 600);
  ok(`${L}: shop: that buy is undone too`, (await rowsN(s)) === r0 && (await gold(s)) === g0);
  // hold-to-buy setting: a plain tap no longer buys
  await openHeader(s);
  await s.tap('header .vol-btn', 400);
  await s.p.locator('.vol-panel input[data-holdbuy]').check().catch(() => {});
  await s.tap('.vol-panel .vol-x', 400);
  ok(`${L}: shop: the hold-to-buy setting is saved`, (await s.p.evaluate(() => localStorage.getItem('mochi.holdBuy'))) === '1');
  const card = s.p.locator('.card.offer:not(.nobuy):not(.poor):not(.can-up)').first();
  if (await card.count()) {
    const ra = await rowsN(s);
    const nm = card.locator('.offer-name');
    await (s.touch ? nm.tap({ timeout: 3000 }) : nm.click({ timeout: 3000 })).catch(() => {});
    await s.p.waitForTimeout(500);
    ok(`${L}: shop: with hold-to-buy on, a quick tap does not buy`, (await rowsN(s)) === ra);
    await s.p.keyboard.press('Escape');
    await closeDrawer(s);
    await s.p.waitForTimeout(300);
    const box = await card.locator('.offer-name').boundingBox();
    if (box) {
      if (s.touch) {
        const cdp = await s.ctx.newCDPSession(s.p);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
        await s.p.waitForTimeout(800);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach().catch(() => {});
      } else await s.p.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 800 });
      await s.p.waitForTimeout(600);
    }
    ok(`${L}: shop: holding the card buys it`, (await rowsN(s)) === ra + 1, `rows ${ra}→${await rowsN(s)}`);
  }
  await s.p.keyboard.press('Escape');
  await openHeader(s);
  await s.tap('header .vol-btn', 400);
  await s.p.locator('.vol-panel input[data-holdbuy]').uncheck().catch(() => {});
  await s.tap('.vol-panel .vol-x', 400);
  // carousel (upright phones): swipe to the next page of cards
  if (await s.has('.shop-pager.carousel')) {
    const cur0 = await s.p.locator('.shop-page.cur').getAttribute('data-page').catch(() => null);
    const pb = await s.p.locator('.shop-pager.carousel .shop').boundingBox();
    if (pb) await s.swipe(pb.x + pb.width * 0.85, pb.y + pb.height / 2, pb.x + pb.width * 0.1, pb.y + pb.height / 2, 12);
    await s.p.waitForTimeout(500);
    const cur1 = await s.p.locator('.shop-page.cur').getAttribute('data-page').catch(() => null);
    ok(`${L}: shop: swiping the card carousel shows the next card`, cur1 !== null && cur1 !== cur0, `${cur0} → ${cur1}`);
    await s.shot('shop-carousel');
  }
  // lock a card
  const lk = s.p.locator('.card.offer .lock[data-a="lock"]').first();
  if (await lk.count()) {
    await lk.scrollIntoViewIfNeeded().catch(() => {});
    await (s.touch ? lk.tap({ timeout: 3000 }) : lk.click({ timeout: 3000 })).catch(() => {});
    await s.p.waitForTimeout(400);
    ok(`${L}: shop: lock a card`, (await s.has('.card.offer .lock.on')) || (await s.has('.card.offer.locked')));
    await s.p.locator('.card.offer .lock.on').first().click({ timeout: 3000 }).catch(() => {});
    await s.p.waitForTimeout(300);
  }
  // sell from the skill sheet, then Undo
  await tapBuy(s);
  await tapBuy(s);
  await s.p.waitForTimeout(400);
  if (!(await s.has('.shopv.drawer-open'))) await s.tap('.shopv [data-a="drawer"]:visible', 700);
  const rows = await rowsN(s);
  if (rows > 0) {
    const g2 = await gold(s);
    await press(s, s.p.locator('.skillrow[data-i]').last());
    const sheet = await s.has('.sheet-acts [data-a="sheetSell"]');
    ok(`${L}: shop: ${s.touch ? 'long-press' : 'right-click'} on a skill opens its sheet with Sell`, sheet);
    if (sheet) {
      await s.shot('shop-sheet');
      await s.tap('.sheet-acts [data-a="sheetSell"]', 600);
      ok(`${L}: shop: Sell removes the skill and pays gold`, (await rowsN(s)) === rows - 1 && (await gold(s)) > g2, `rows ${rows}→${await rowsN(s)}, gold ${g2}→${await gold(s)}`);
      ok(`${L}: shop: an Undo toast shows after a sell`, await s.visible('.undo-toast.on .ut-undo'));
      await s.tap('.undo-toast.on .ut-undo', 600);
      ok(`${L}: shop: Undo puts the sold skill back`, (await rowsN(s)) === rows && (await gold(s)) === g2, `rows ${await rowsN(s)}, gold ${await gold(s)}`);
    }
    await s.p.keyboard.press('Escape');
    await closeDrawer(s);
  }

}

async function fightChecks(s) {
  const L = s.label;
  ok(`${L}: fight: the fight screen shows`, await s.waitView('fighting', 6000));
  await s.p.waitForTimeout(3500);
  await s.fits('fight');
  await s.shot('fight');
  // the big stage: the arena's share of the screen, the HP bars on its top edge, a canvas of the arena's shape
  const stage = await s.p.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    const c = box('#stage-clip');
    const bars = ['#fh-hp0', '#fh-hp1'].map((q) => box(`.fh-barw:has(${q})`));
    const cv = document.querySelector('#stage canvas');
    return { share: (c.width * c.height) / (innerWidth * innerHeight), inArena: bars.every((b) => b.top >= c.top && b.bottom < c.top + c.height * 0.3 && b.left >= c.left && b.right <= c.right && b.width > 60), shape: Math.abs(cv.width / cv.height - c.width / c.height) < 0.02, dpr: cv.width / c.width <= 2.01 };
  });
  ok(`${L}: fight: the arena has at least ${s.touch ? 44 : 75}% of the screen`, stage.share >= (s.touch ? 0.44 : 0.75), stage.share.toFixed(2));
  ok(`${L}: fight: both HP bars sit on the arena's top edge`, stage.inArena);
  ok(`${L}: fight: the canvas has the arena's shape (DPR cap 2)`, stage.shape && stage.dpr);
  ok(`${L}: fight: the live feed has lines`, (await s.count('#fh-feed li.fi')) > 0, `${await s.count('#fh-feed li.fi')} lines`);
  // speed 1x → 2x
  const sp0 = await s.p.locator('[data-a="speed"]').first().getAttribute('data-i').catch(() => null);
  await s.tap('[data-a="speed"]', 400);
  const sp1 = await s.p.locator('[data-a="speed"]').first().getAttribute('data-i').catch(() => null);
  ok(`${L}: fight: the speed button changes speed`, sp0 !== null && sp1 !== sp0, `${sp0} → ${sp1}`);
  // a status chip opens its explain card
  const chip = s.p.locator('.fh-chip').first();
  if (await chip.count()) {
    await (s.touch ? chip.tap({ timeout: 3000 }) : chip.click({ timeout: 3000 })).catch(() => {});
    await s.p.waitForTimeout(400);
    ok(`${L}: fight: tapping a status chip opens its explain card`, await s.visible('#fh-card'), await s.text('#fh-card'));
    await s.shot('fight-chip');
    await s.tap('#fh-card .fc-x', 300);
    ok(`${L}: fight: the explain card closes`, !(await s.visible('#fh-card')));
  } else ok(`${L}: fight: no status chip showed in this fight (skipped)`, true);
  await s.tap('[data-a="skip"]', 1500);
  ok(`${L}: fight: Skip goes to the result`, await s.waitView('result', 6000));
}

async function resultChecks(s) {
  const L = s.label;
  await s.p.waitForTimeout(600);
  await s.fits('result');
  await s.shot('result');
  const won = await s.has('.mm-result.won, .rc.rc-won');
  ok(`${L}: result: the result card says why (${won ? 'won' : 'lost'})`, (await s.has('.rc .rc-why')) && (await s.text('.rc .rc-why')).length > 5, await s.text('.rc'));
  ok(`${L}: result: names you and the opponent`, /คุณ/.test(await s.text()));
}

async function run(vp, { ranked = false, full = false } = {}) {
  const L = vp.label;
  const s = await session(vp);
  try {
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    ok(`${L}: hero pick: opens from the town`, await s.waitView('title'));
    await s.waitFor('.pk-card', 4000);
    await s.p.waitForTimeout(700);
    ok(`${L}: hero pick: deals 3 hero cards`, (await s.count('.pk-card')) === 3);
    // the mode is picked on the moon: read the Ranked card there, then take it (or Classic for a Casual run)
    await s.fits('hero pick'); // before the moon opens: its zoom is larger than the screen (clipped, not scrollable)
    await s.pickMode('ranked', { keepOpen: true });
    if (MOON_ON) ok(`${L}: hero pick: the Ranked card shows the Moon Points table`, (await s.count('.amm-ranked .rk-strip .rk-sc')) === 5, await s.text('.amm-ranked'));
    else ok(`${L}: hero pick: the Ranked card says Moon Points start next season`, (await s.has('.amm-ranked .rk-strip-off')) && /ซีซั่นหน้า/.test(await s.text('.amm-ranked')), await s.text('.mode.ranked'));
    await s.shot('pick-ranked');
    await s.pickMode(ranked ? 'ranked' : 'classic');
    await s.waitFor('.pk-card', 4000);
    await s.p.waitForTimeout(600);
    await s.tap('.pk-card', 900);
    ok(`${L}: hero pick: a card opens with Start`, await s.visible('.pk-start'));
    await s.tap('.pk-start', 1800);
    ok(`${L}: shop: opens on day 1`, await s.waitView('shop'));
    if (await s.has('.day-splash')) {
      ok(`${L}: shop: the day card shows`, true);
      await s.shot('day-card');
    }
    await shopChecks(s);
    let fights = 0;
    let relics = 0;
    let lastDay = 0;
    const seen = { lc: false, mark: false, branch: false };
    for (let guard = 0; guard < 80; guard++) {
      const v = await s.view();
      if (v === 'over') break;
      if (v === 'relic') {
        relics++;
        const n = await s.count('[data-a="relic"]:not([data-i="-1"])');
        if (relics === 1) {
          ok(`${L}: relic: 3 relics and a skip`, n === 3 && (await s.has('[data-a="relic"][data-i="-1"]')), `${n} relics`);
          await s.fits('relic pick');
          await s.shot('relic');
        }
        await s.tap('[data-a="relic"][data-i="0"]', 900);
        continue;
      }
      if (v === 'lastchance') { seen.lc = true; await s.tap('[data-a="lc"][data-i="supply"]', 800); continue; }
      if (v === 'mark') { seen.mark = true; await s.tap('[data-a="mark"][data-i="0"]', 700); continue; }
      if (v === 'shop') {
        await dismissSplash(s);
        if (await s.has('.bp-modal')) { seen.branch = true; await s.tap('[data-a="branchClose"]', 400); }
        const day = await s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').day).catch(() => 0);
        if (day !== lastDay) {
          lastDay = day;
          for (let i = 0; i < 6 && (await tapBuy(s)); i++);
        }
        // give up after the first relic on the shorter passes (the run end is checked either way)
        if (!full && relics >= 1 && fights >= 3) {
          await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
          await s.tap('[data-a="concedeYes"]', 1500);
          continue;
        }
        await s.tap('[data-a="fight"]', 600);
        if ((await s.view()) === 'shop') await s.tap('[data-a="fight"]', 600); // the first press may only nudge
        fights++;
        if (fights === 1) { await fightChecks(s); await resultChecks(s); }
        else { await s.waitView('fighting', 5000); await s.tap('[data-a="skip"]', 1200); await s.waitView('result', 5000); }
        await s.tap('[data-a="next"]', 900);
        continue;
      }
      if (v === 'fighting') { await s.tap('[data-a="skip"]', 1000); continue; }
      if (v === 'result') { await s.tap('[data-a="next"]', 900); continue; }
      await s.p.waitForTimeout(700);
    }
    ok(`${L}: run end: the run reaches its end page`, await s.waitView('over', 8000), `${fights} fights, ${relics} relics, last chance ${seen.lc}, mark ${seen.mark}`);
    ok(`${L}: run: a relic day came up`, relics >= 1);
    await s.p.waitForTimeout(3500); // the staged reveal and the reward call
    await s.p.locator('.mm-over').first().click({ position: { x: 8, y: 8 }, timeout: 3000 }).catch(() => {}); // a tap skips the reveal
    await s.p.waitForTimeout(800);
    await s.fits('run end');
    await s.shot('run-end');
    ok(`${L}: run end: shows a stardust reward`, await s.waitFor('.mm-reward-n b', 8000), (await s.text('.re-dust')).slice(0, 120));
    ok(`${L}: run end: Play again is on screen`, await s.visible('.mm-over [data-a="home"], .re-again'));
    if (ranked) ok(`${L}: run end: a Ranked run shows its Moon Points line`, await s.has('.mm-over .rk-receipt, .rk-receipt'));
    // "Play again" starts the same hero at once when that is possible (Casual: always here), else it opens the hero
    // pick and says so on the button. It pulses (never "stable" for Playwright): a forced click, like a finger's tap
    const go = await s.p.locator('.re-again').first().getAttribute('data-go').catch(() => null);
    const hero0 = await s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || '{}').hero);
    if (!ranked) ok(`${L}: run end: Play again will start the same hero (Casual, free)`, go === 'start' && /ทั่วไป · ฟรี/.test(await s.text('.re-again')), `${go} ${await s.text('.re-again')}`);
    else ok(`${L}: run end: a Ranked "Play again" names the ticket or falls back to Casual`, /ตั๋ว 1 ใบ|ทั่วไป/.test(await s.text('.re-again')), await s.text('.re-again'));
    for (let i = 0; i < 2 && (await s.view()) === 'over'; i++) {
      await s.p.locator('.re-again').first().click({ force: true, timeout: 3000 }).catch(() => {});
      await s.p.waitForTimeout(1500);
    }
    const now = await s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
    if (go === 'start') ok(`${L}: run end: Play again starts the next run: the same hero in the day-1 shop`, (await s.view()) === 'shop' && now?.hero === hero0 && now?.day === 1 && now?.wins === 0, `${await s.view()} ${hero0} → ${now?.hero}`);
    else ok(`${L}: run end: Play again goes to the hero pick`, (await s.view()) === 'title', await s.view());
    s.clean('run');
  } finally {
    await s.close();
  }
}

/** from an open shop: buy, fight once (the server records the run), then give up; ends on the run end page */
async function oneFightThenGiveUp(s) {
  for (let i = 0; i < 4 && (await tapBuy(s)); i++);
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
  await s.waitView('over');
}

// ---------- ranks: leaderboard tabs, own row, profile, the rank-up screen ----------
async function ranks(vp, pid) {
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.pid': pid } });
  try {
    // the rank-up ceremony needs a step reached: the run-end claim answer is stubbed with one (the rest is real);
    // with Moon Points off the answer is left alone and no ceremony may show
    if (MOON_ON) await s.p.route('**/api/run/finish', async (route) => {
      const r = await route.fetch();
      const j = await r.json().catch(() => ({}));
      j.moon = { before: 590, after: 630, delta: 40, base: 40, mult: 1, checkpoint: 600, up: { from: { tier: 'crescent', step: 3 }, to: { tier: 'half', step: 1 } }, frame: 'half' };
      await route.fulfill({ response: r, json: j });
    });
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    // a Ranked run (the day's free ticket): the server draws the offer
    await s.pickMode('ranked');
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 800);
    await s.tap('.pk-start', 1800);
    ok(`${L}: ranks: a Ranked run starts with the server's offer`, await s.waitView('shop'));
    await dismissSplash(s);
    await oneFightThenGiveUp(s);
    if (MOON_ON) {
      ok(`${L}: ranks: the rank-up screen shows after a step up`, await s.waitFor('.rk-up', 7000));
      await s.p.waitForTimeout(800);
      ok(`${L}: ranks: it names the new tier, the checkpoint and the frame`, /ครึ่งดวง/.test(await s.text('.rk-up')) && (await s.has('.rk-up .rk-up-safe')) && (await s.has('.rk-up .rk-plate')), await s.text('.rk-up'));
      await s.fits('rank-up');
      await s.shot('rank-up');
      await s.tap('.rk-up-ok', 700);
      ok(`${L}: ranks: Collect closes the rank-up screen`, !(await s.has('.rk-up')));
    } else {
      await s.p.waitForTimeout(4000);
      ok(`${L}: ranks: no rank-up while Moon Points are off`, !(await s.has('.rk-up')));
      ok(`${L}: ranks: no Moon Points line on the run end while off`, !(await s.has('.rk-receipt')));
    }
    // leaderboard
    await s.tap('header .logo', 1500); // the logo goes back to town
    ok(`${L}: ranks: the header logo goes back to town`, await s.waitView('town'));
    await s.tap('.rk-hudbtn', 1800);
    if (MOON_ON) ok(`${L}: ranks: the leaderboard opens on the Ranked tab with the points table`, (await s.view()) === 'leaderboard' && (await s.has('.mm-tab.on[data-i="moon"]')) && (await s.count('.rk-table .rk-pt')) === 5);
    else ok(`${L}: ranks: the Ranked tab says Moon Points start next season and lists the best Ranked runs`, (await s.view()) === 'leaderboard' && (await s.has('.mm-tab.on[data-i="moon"]')) && (await s.has('.rk-off')) && ((await s.has('.lb-pod:not(.empty)')) || (await s.has('.lb-row'))), (await s.text('.lb-main')).slice(0, 100));
    await s.fits('leaderboard');
    await s.shot('lb-moon');
    for (const tab of ['day', 'tower', 'moon']) {
      await s.tap(`[data-a="lbPeriod"][data-i="${tab}"]`, 1300);
      ok(`${L}: ranks: the ${tab} tab opens`, await s.has(`.mm-tab.on[data-i="${tab}"]`));
      if (tab === 'day') ok(`${L}: ranks: today's tab lists finished runs (podium or rows)`, (await s.has('.lb-pod:not(.empty)')) || (await s.has('.lb-row')), (await s.text('.lb-main')).slice(0, 80));
    }
    ok(`${L}: ranks: the own row is pinned at the bottom`, await s.has('.lb-main .rk-mine'));
    // profile
    await s.tap('.page-nav [data-a="profile"]', 1800);
    if (MOON_ON) ok(`${L}: ranks: the profile shows the name card, ladder and stats`, (await s.has('.rk-card')) && (await s.has('.rk-ladder')) && (await s.count('.rk-stats > div')) === 4);
    else ok(`${L}: ranks: the profile shows the name card and stats, and says when Moon Points start`, (await s.has('.rk-card')) && (await s.has('.rk-off')) && !(await s.has('.rk-ladder')) && (await s.count('.rk-stats > div')) === 4, (await s.text('.page-profile')).slice(0, 120));
    ok(`${L}: ranks: the title picker lists every title (earned ones tappable)`, (await s.count('.rk-titles .rk-tt')) >= 13);
    await s.tap('[data-a="pickTitle"][data-i=""]', 1200);
    ok(`${L}: ranks: picking "no title" is saved by the server`, /ยังไม่มีฉายา/.test(await s.text('.rk-card')), await s.text('.rk-card'));
    await s.fits('profile');
    await s.shot('profile');
    s.clean('ranks');
  } finally {
    await s.close();
  }
}

/** the Tower's server-side prerequisite: one finished (casual) run for `pid` */
async function prerequisiteRun(vp, pid) {
  const s = await session(vp, { keys: { 'mochi.pid': pid } });
  try {
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 800);
    await s.tap('.pk-start', 1800);
    await s.waitView('shop');
    await dismissSplash(s);
    await oneFightThenGiveUp(s);
    ok(`${vp.label}: tower: a first run is finished (the Hero Book exists)`, (await s.view()) === 'over');
  } finally {
    await s.close();
  }
}

// ---------- Tower: the zone intro on the first climb ----------
async function tower(vp, pid) {
  const L = vp.label;
  // as it is: this player finished one run with no Seal and no Save. The Tower window still offers the free taster
  // (First steps sends every new player there after the first run), not the "still closed" page. Its own browser:
  // a reload of one page would cut off the usage events the page sends as it goes
  const s0 = await session(vp, { keys: { 'mochi.pid': pid } });
  try {
    await s0.open();
    await s0.waitView('town');
    await s0.waitFor('.tn-nav', 6000);
    await s0.tap('.tn-n-tower[data-a="goto"]', 2000);
    ok(`${L}: tower: a new player with no Seal and no Save still gets the free taster, not a closed door`, (await s0.waitFor('[data-a="towerTaster"]', 6000)) && !(await s0.has('.tw-locked')), (await s0.text('.town-box')).slice(0, 120));
    await s0.shot('tower-new-player');
    s0.clean('tower (new player)');
  } finally {
    await s0.close();
  }
  const s = await session(vp, { keys: { 'mochi.pid': pid } });
  try {
    // the Tower opens in the browser with a first Seal or 3 Hero Book Saves: the vault answer gets 3 Saves (the
    // free taster itself borrows bot builds on the server, so the climb stays real)
    await s.p.route('**/api/vault?*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const r = await route.fetch();
      const j = await r.json().catch(() => null);
      if (!j || typeof j !== 'object') return route.fulfill({ response: r });
      const farm = await fetch(BASE + '/api/farm?playerId=' + encodeURIComponent(pid)).then((x) => x.json()).catch(() => ({}));
      for (const hero of (farm.owned ?? []).slice(0, 3)) j.saves[hero] ??= { hero, runId: 'e2e-' + hero, build: { hero, skills: [] }, wins: 3, losses: 2, mode: 'casual', at: Date.now() };
      await route.fulfill({ response: r, json: j });
    });
    await s.open();
    await s.waitView('town');
    await s.waitFor('.tn-nav', 6000);
    await s.tap('.tn-n-tower[data-a="goto"]', 2000);
    ok(`${L}: tower: the Tower window opens with the free taster`, await s.waitFor('[data-a="towerTaster"]', 6000));
    await s.shot('tower');
    await s.tap('[data-a="towerTaster"]', 2500);
    ok(`${L}: tower: the first climb plays the zone intro`, await s.waitFor('.st-root.zone .st-zname', 10000));
    await s.p.waitForTimeout(700);
    await s.shot('zone-intro');
    await s.fits('zone intro');
    ok(`${L}: tower: the intro names the zone and its boss`, (await s.text('.st-zname')).length > 2 && (await s.has('.st-boss')), await s.text('.st-zone'));
    await s.tap('.st-skip', 900);
    ok(`${L}: tower: Skip ends the zone intro`, !(await s.has('.st-root')));
    ok(`${L}: tower: the zone is remembered as seen`, /garden/.test((await s.p.evaluate(() => localStorage.getItem('mm.story.zones.v1'))) ?? ''));
    // back from the climb: the result comes first, then the team again; a floor and an item explain themselves
    await s.tap('[data-a="tcBack"]', 1200);
    ok(`${L}: tower: after the climb the result step shows first`, (await s.visible('.tw-result')) && (await s.visible('[data-a="towerNext"]')));
    await s.shot('tower-result');
    await s.fits('tower result');
    if (await s.p.evaluate(() => innerWidth <= 900)) await s.tap('.tw-t-floors', 600);
    await s.tap('.tw-floor', 500);
    ok(`${L}: tower: a tapped floor opens its card`, await s.visible('#ix-card'), await s.text('#ix-card'));
    await s.shot('tower-floor-card');
    await s.tap('#ix-card [data-itx]', 400);
    ok(`${L}: tower: the card's X closes it, the window stays`, !(await s.visible('#ix-card')) && (await s.visible('.town-box')));
    await s.tap('.tw-t-gear', 600);
    await s.tap('.it-row .it-big', 500);
    ok(`${L}: tower: an item's card says where it works (never in Ranked)`, /แรงค์|Ranked/.test(await s.text('#ix-card')), await s.text('#ix-card'));
    await s.tap('#ix-card [data-itx]', 400);
    await s.tap('.tw-t-climb', 400);
    await s.tap('[data-a="towerNext"]', 600);
    ok(`${L}: tower: next goes back to the team and the climb bar`, !(await s.has('.tw-result')) && (await s.visible('.tw-bar')));
    s.clean('tower');
  } finally {
    await s.close();
  }
}

if (only('api')) await api();
for (const vp of vps) {
  const desk = vp === VIEWPORTS.desktop;
  if (only('first')) await firstVisit(vp);
  if (only('town')) await town(vp);
  if (only('run')) await run(vp, { full: desk });
  // the same player for both: the Tower needs a Hero Book, made when its first run (the Ranked one) ends
  const pid = rid();
  if (only('ranks')) await ranks(vp, pid);
  if (only('tower')) {
    // run alone (ONLY=tower), the player has no Hero Book yet: one finished run makes it (the ranks section does it otherwise)
    if (!only('ranks')) await prerequisiteRun(vp, pid);
    await tower(vp, pid);
  }
}
summary();
