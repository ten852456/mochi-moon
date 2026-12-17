// The on-chain game's first visit, in a real browser. Usage: node e2e-onboard.mjs <baseUrl> <outDir>   (README.md)
// Run by `npm run predeploy` (stage browser). Nothing is signed or sent: no wallet logs in; the page may READ devnet
// (season, balances) like any visitor. CHAIN_NET=0 blocks Solana and the TEE (then the wallet step is not reached).
// 1. the landing page: every Play button opens /play/?chain=1, and the main one lands there;
// 2. the Knight demo starts by itself, plays to the fall (skill picks between floors), shows the red danger layer and
//    the "The Knight has fallen" card, marks itself done, then the story; Skip ends the story;
// 3. the wallet choice: Email or Google (Privy, on when chain.json has an app id) and Phantom; Email opens the game's
//    own card (email field, Google, Email me a code), Cancel closes it; no wallet key is written to localStorage;
// 4. a visitor who has seen the demo goes straight to the wallet choice; "Already playing?" in a fresh demo skips it;
// 5. the wallet choice fits an upright phone; no page errors anywhere.
import { BASE, ok, session, summary } from './lib.mjs';

const VP = { label: 'pc-1280x720', opts: { viewport: { width: 1280, height: 720 } } };
const PHONE = { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };
const BLOCK = process.env.CHAIN_NET === '0';
const fresh = { 'mochi.lang': 'en', 'mm.story.prologue.v1': null, 'mm.guide.v1': null };

async function open(vp, keys = {}) {
  const s = await session(vp, { first: true, keys: { ...fresh, ...keys }, locale: 'en-US' });
  if (BLOCK) await s.ctx.route(/solana\.com|magicblock\.app/, (r) => r.abort());
  // the chain's own reads may be rate-limited by the public RPC: those are not page errors of ours
  s.realErrs = () => s.errs.filter((e) => !/429|Too Many Requests|Failed to fetch|ERR_|net::/i.test(e));
  return s;
}
const gateUp = (s, ms = 20000) => s.waitFor('[data-g="privy"],[data-g="phantom"]', ms);

// ---------- 1-3: landing → demo → story → wallet choice ----------
{
  const s = await open(VP);
  const p = s.p;
  try {
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.waitForTimeout(1500);
    const hrefs = await p.$$eval('[data-play]', (as) => as.map((a) => a.getAttribute('href')));
    ok('landing: every Play button opens the chain game', hrefs.length >= 2 && hrefs.every((h) => h === '/play/?chain=1'), hrefs.join(' '));
    await s.tap('[data-play="hero"]', 2500);
    ok('landing: Play lands on /play/?chain=1', /\/play\/\?chain=1/.test(p.url()), p.url());

    ok('demo: starts by itself for a new visitor', await s.waitFor('.dm-knight', 20000));
    await s.shot('demo-start');
    // play the demo: pick a skill whenever the pick card is up, until the story takes over
    let picks = 0, lost = false, fell = false, danger = 0;
    const end = Date.now() + 8 * 60_000;
    while (Date.now() < end) {
      if (await s.has('.st-root')) break;
      if (!lost && await p.evaluate(() => document.body.classList.contains('dm-lost'))) { lost = true; await s.shot('demo-lost'); }
      danger = Math.max(danger, await p.evaluate(() => Number(getComputedStyle(document.querySelector('.dm-danger') ?? document.body).getPropertyValue('--d')) || 0));
      if (!fell && await s.visible('.dm-fall')) { fell = true; await s.shot('demo-fall'); }
      if (await s.visible('.dm-pop .dm-skill')) { await s.tap('.dm-pop .dm-skill', 700); picks++; continue; }
      if (await s.visible('.dm-pop button')) { await s.tap('.dm-pop button.main, .dm-pop button', 700); continue; }
      await p.waitForTimeout(500);
    }
    ok('demo: skill picks between floors', picks >= 1, `${picks} picks`);
    ok('demo: the Knight is hurt (red danger layer)', danger > 0, `--d up to ${danger.toFixed(2)}`);
    ok('demo: the fall greys the scene', lost);
    ok('demo: "The Knight has fallen" card before the story', fell);
    ok('demo: marked done', (await p.evaluate(() => localStorage.getItem('mm.onboard.demoDone'))) != null);
    ok('story: the prologue follows the demo', await s.waitFor('.st-root', 15000));
    await s.shot('story');
    await s.tap('.st-skip', 1500);
    ok('story: Skip ends it', !(await s.has('.st-root')));
    ok('demo: its layers are gone', !(await s.has('.dm-danger, .dm-flash, .dm-fall, .dm-knight')));

    ok('wallet choice: shows after the story', await gateUp(s));
    await s.shot('wallet-choice');
    const privyOn = await p.locator('[data-g="privy"]').isEnabled().catch(() => false);
    ok('wallet choice: Email or Google is on (Privy app id)', privyOn);
    ok('wallet choice: Phantom is offered', await s.has('[data-g="phantom"]'));
    if (privyOn) {
      await s.tap('[data-g="privy"]', 2500);
      ok('email card: the game\'s own card with an email field', await s.waitFor('#onboard input[type="email"], #onboard input', 15000));
      ok('email card: Google and "Email me a code"', (await s.has('#onboard [data-o="google"]')) && (await s.has('#onboard [data-o="send"]')));
      await s.shot('email-card');
      await s.tap('#onboard [data-o="cancel"]', 1500);
      ok('email card: Cancel closes it', !(await s.visible('#onboard .ob-card')));
    }
    const keys = await p.evaluate(() => Object.entries(localStorage).filter(([, v]) => /^\[(\s*\d+\s*,){63}/.test(v) || /^[1-9A-HJ-NP-Za-km-z]{86,88}$/.test(v)).map(([k]) => k));
    ok('no secret key in localStorage', !keys.length, keys.join(', '));
    ok('first visit: no page errors', !s.realErrs().length, s.realErrs().slice(0, 3).join(' | '));
  } finally { await s.browser.close(); }
}

// ---------- 4: back again, and "Already playing?" ----------
{
  const s = await open(VP, { 'mm.onboard.demoDone': '1' });
  try {
    await s.p.goto(BASE + '/play/?chain=1', { waitUntil: 'load' });
    ok('demo seen: straight to the wallet choice', await gateUp(s));
    ok('demo seen: no demo', !(await s.has('.dm-knight')));
  } finally { await s.browser.close(); }
}
{
  const s = await open(VP);
  try {
    await s.p.goto(BASE + '/play/?chain=1', { waitUntil: 'load' });
    await s.waitFor('.dm-have', 20000);
    await s.tap('.dm-have', 2000);
    ok('"Already playing? Connect your wallet" skips the demo to the wallet choice', await gateUp(s));
    ok('"Already playing?": no page errors', !s.realErrs().length, s.realErrs().slice(0, 3).join(' | '));
  } finally { await s.browser.close(); }
}

// ---------- 5: an upright phone ----------
{
  const s = await open(PHONE, { 'mm.onboard.demoDone': '1' });
  try {
    await s.p.goto(BASE + '/play/?chain=1', { waitUntil: 'load' });
    ok('phone: the wallet choice shows', await gateUp(s));
    const box = await s.p.locator('[data-g="privy"]').boundingBox();
    ok('phone: Email or Google is on screen', !!box && box.y >= 0 && box.y + box.height <= 844 && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
    await s.shot('phone-wallet-choice');
  } finally { await s.browser.close(); }
}

summary();
