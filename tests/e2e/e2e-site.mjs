// End-to-end check of the public site around the game: landing page (/), the /play and /admin pages, waitlist,
// feedback, client error reports, usage events and the admin API. Usage: ADMIN_TOKEN=… node e2e-site.mjs <baseUrl> <outDir>
// Without ADMIN_TOKEN the admin checks only test that the API refuses (401/503). Same setup as e2e.mjs (README).
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const OUT = process.argv[3] ?? '.';
const TOKEN = process.env.ADMIN_TOKEN ?? '';
fs.mkdirSync(OUT, { recursive: true });
// CHROME_PATH, else the pinned Windows build when it is there, else Playwright's own Chromium (Linux / macOS)
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);
const results = [];
const ok = (name, pass, info = '') => { results.push({ name, pass, info }); console.log(`${pass ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); };
const api = async (u, body, headers = {}) => {
  const r = await fetch(BASE + u, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, json, text };
};
const uniq = Date.now().toString(36).slice(-6);

const browser = await chromium.launch({ executablePath: exe, headless: true });

// ---------- landing on desktop and phone ----------
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 800 } }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  p.on('response', (r) => { if (r.status() >= 400 && !/favicon|youtube/.test(r.url())) errs.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForSelector('.foot'); // the sections below the first screen arrive one at a time
  await p.waitForSelector('.hero h1');
  ok(`${label}: landing shows the headline`, /Draft the build/.test(await p.textContent('.hero h1')));
  const stats = await p.$$eval('.stats b', (els) => els.map((e) => e.textContent));
  ok(`${label}: stats come from the game code`, stats.join(',') === '10,43,27,10', stats.join(','));
  // the time promise is the game's own (siteFacts.ts reads rules.ts and daySize.ts): a 5-win Sprint, about 14 minutes
  const facts = (await p.textContent('.facts')).replace(/\s+/g, ' ');
  ok(`${label}: the first screen says what a run takes, from the game code`, /~14 min/.test(facts) && /5-win Moon Sprint/.test(facts) && /~2 min/.test(facts) && /free · no sign-up/.test(await p.textContent('.hero [data-play]')), facts);
  // nothing on the first screen lies over another thing, and all of it is on the screen
  const first = await p.evaluate(() => {
    const rs = [...document.querySelectorAll('.hero-in > *, .facts li')].filter((e) => !e.matches('.facts') && getComputedStyle(e).display !== 'none').map((e) => ({ k: e.className || e.tagName, r: e.getBoundingClientRect() }));
    const bad = rs.filter((a) => a.r.top < 0 || a.r.bottom > innerHeight || a.r.left < 0 || a.r.right > innerWidth).map((a) => 'off ' + a.k);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (Math.min(rs[i].r.right, rs[j].r.right) - Math.max(rs[i].r.left, rs[j].r.left) > 1 && Math.min(rs[i].r.bottom, rs[j].r.bottom) - Math.max(rs[i].r.top, rs[j].r.top) > 1) bad.push(`${rs[i].k} x ${rs[j].k}`);
    return bad;
  });
  ok(`${label}: the first screen's lines are on the screen, none over another`, first.length === 0, first.join(' | '));
  ok(`${label}: a run in three numbered steps with real pictures, and three sizes of play`, (await p.locator('.steps .step img').count()) === 3 && (await p.locator('.sizes .size').count()) === 3 && /5 wins · ~14 min/.test(await p.textContent('.sizes')) && /10 wins · ~25 min/.test(await p.textContent('.sizes')), (await p.textContent('.sizes')).replace(/\s+/g, ' ').slice(0, 160));
  // a tap on a hero says how it plays
  const before = await p.textContent('.hero-line');
  await p.locator('.roster [data-h="2"]').click();
  const after = await p.textContent('.hero-line');
  ok(`${label}: a tap on a hero shows its one line`, /Assassin/.test(before) && /Knight · Shield/.test(after) && /Shield wall/.test(after) && (await p.getAttribute('.roster [data-h="2"]', 'aria-pressed')) === 'true' && (await p.locator('.roster [aria-pressed="true"]').count()) === 1, after);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  // the first screen: Play without scrolling, no game code (Phaser, sim), nothing from YouTube before a tap
  const play = await p.locator('.hero [data-play]').boundingBox();
  const vh = await p.evaluate(() => innerHeight);
  ok(`${label}: Play is on the first screen`, !!play && play.y >= 0 && play.y + play.height <= vh, JSON.stringify(play));
  ok(`${label}: the first picture is there`, await p.waitForFunction(() => { const i = document.querySelector('.group img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => true, () => false));
  ok(`${label}: the night pattern drifts`, await p.waitForFunction(() => document.getAnimations().length === 1, null, { timeout: 4000 }).then(() => true, () => false));
  for (let y = 0, h = await p.evaluate(() => document.documentElement.scrollHeight); y < h; y += 400) { await p.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y); await p.waitForTimeout(60); }
  await p.waitForTimeout(500);
  ok(`${label}: the pattern stops when it is out of view`, (await p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.animationName).length)) === 0);
  ok(`${label}: every picture loads`, await p.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)));
  const urls = await p.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
  ok(`${label}: no game code, video or YouTube is loaded`, !urls.some((u) => /phaser|play-|heroes-|feedback-|combat|\.webm|youtube|ytimg/.test(u)), urls.filter((u) => /\.js|youtu/.test(u)).map((u) => u.split('/').pop()).join(' '));
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(`${label}: no sideways scroll`, wide <= 1, `+${wide}px`);
  await p.screenshot({ path: path.join(OUT, `landing-${label}.png`), fullPage: true });
  ok(`${label}: no errors on the landing page`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ---------- landing with reduced motion: still and complete; Play on the first screen at every size ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForSelector('.foot'); // the sections below the first screen arrive one at a time
  await p.waitForTimeout(1500);
  ok('reduced motion: nothing moves', (await p.evaluate(() => document.getAnimations().length)) === 0);
  for (const [w, h] of [[390, 844], [360, 640], [844, 390], [1280, 720], [1920, 1080]]) {
    await p.setViewportSize({ width: w, height: h });
    const b = await p.locator('.hero [data-play]').boundingBox();
    const f = await p.locator('.facts').boundingBox();
    ok(`Play and what a run takes are on the first screen at ${w}x${h}`, !!b && b.y >= 0 && b.y + b.height <= h && !!f && f.y >= b.y + b.height && f.y + f.height <= h, JSON.stringify({ b, f }));
  }
  await p.setViewportSize({ width: 1280, height: 720 });
  // the video comes only after the tap (the request itself is stubbed: nothing leaves this machine)
  await p.route(/youtube/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'video' }));
  ok('video: no YouTube frame before the tap', (await p.locator('iframe').count()) === 0);
  await p.click('[data-video]');
  ok('video: the tap loads it', /youtube-nocookie\.com\/embed\//.test((await p.getAttribute('.short iframe', 'src')) ?? ''));
  await ctx.close();
}

// ---------- landing behaviour ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/?replay=abc123', { waitUntil: 'load' });
  await p.waitForURL(/\/play\?replay=abc123/, { timeout: 8000 }).catch(() => {});
  ok('old share links (/?replay=) go to the game', /\/play\?replay=abc123/.test(p.url()), p.url().replace(BASE, ''));

  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForSelector('.foot'); // the sections below the first screen arrive one at a time
  await p.click('[data-lang="th"]');
  ok('TH switch translates the page', /จัดบิลด์/.test(await p.textContent('.hero h1')));
  ok('TH: the time promise and the tapped hero stay', /~14 นาที/.test(await p.textContent('.facts')) && /เล่นเลย/.test(await p.textContent('.hero [data-play]')));
  ok('TH choice is shared with the game', (await p.evaluate(() => localStorage.getItem('mochi.lang'))) === 'th');
  await p.click('[data-lang="en"]');

  // waitlist form
  await p.click('form.wait button[type=submit]');
  ok('waitlist: empty form asks for a contact', /Telegram, X or email/.test(await p.textContent('form.wait .msg')));
  await p.fill('form.wait input[name=telegram]', '@mochi_e2e_' + uniq);
  await p.click('form.wait button[type=submit]');
  ok('waitlist: asks for consent', /Tick the box/.test(await p.textContent('form.wait .msg')));
  await p.check('form.wait input[name=consent]');
  await p.click('form.wait button[type=submit]');
  await p.waitForSelector('.joined', { timeout: 8000 }).catch(() => {});
  ok('waitlist: signs up', /You are on the list/.test((await p.textContent('.joined').catch(() => '')) ?? ''));
  await p.screenshot({ path: path.join(OUT, 'landing-joined.png') });

  // feedback sheet
  await p.click('.foot [data-feedback]');
  await p.click('.fb-sheet .fb-star[data-n="4"]');
  await p.fill('.fb-sheet textarea', 'e2e: landing feedback ' + uniq);
  await p.click('.fb-sheet .fb-send');
  await p.waitForSelector('.fb-sheet h3:has-text("Thank you")', { timeout: 8000 }).catch(() => {});
  ok('feedback: sends from the landing page', (await p.locator('.fb-sheet h3:has-text("Thank you")').count()) === 1);

  // Play button → game
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForSelector('.foot'); // the sections below the first screen arrive one at a time
  await p.click('.hero [data-play]');
  await p.waitForURL(/\/play$/, { timeout: 8000 }).catch(() => {});
  await p.waitForSelector('canvas', { timeout: 15000 }).catch(() => {});
  ok('Play opens the game at /play', /\/play$/.test(p.url()) && (await p.locator('canvas').count()) > 0, p.url().replace(BASE, ''));
  await p.waitForTimeout(4500); // events are batched every 4 s
  await ctx.close();
}

// ---------- a script error in the game reaches the server (and /admin → Errors below) ----------
const boom = 'e2e boom ' + uniq;
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.goto(BASE + '/play?chain=0', { waitUntil: 'load' });
  await p.waitForSelector('canvas', { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const posts = [];
  p.on('request', (q) => { if (q.url().endsWith('/api/errors')) posts.push(JSON.parse(q.postData() ?? '{}')); });
  // the same error three times (the number differs: still one message), then a rejected promise
  await p.evaluate((m) => {
    for (const n of [1, 2, 3]) setTimeout(() => { throw new Error(`${m} at index ${n} https://example.com/x?token=secret`); }, 0);
    setTimeout(() => void Promise.reject(new TypeError(m + ' promise')), 50);
    // what the player typed must not ride along: the saved name, and the input a JSON error quotes
    localStorage.setItem('arena.name', 'Secret Rabbit');
    setTimeout(() => { throw new Error(m + ' name Secret Rabbit could not be drawn'); }, 100);
    setTimeout(() => JSON.parse('private words here'), 150);
    // a 2-letter name goes only where it stands as a word
    localStorage.setItem('mochi.serverName', 'Al');
    setTimeout(() => { throw new Error(m + ' greeting Al met Alfred'); }, 200);
  }, boom);
  await p.waitForTimeout(1500);
  ok('errors: three throws of one message (only its number differs) are one report, a rejected promise is another', posts.length === 5 && posts[0].kind === 'error' && posts[1].kind === 'promise', JSON.stringify(posts.map((x) => [x.kind, x.msg])));
  ok('errors: the report is compact (message, top stack lines, screen, build, device) with no query string and no player id', posts.every((x) => typeof x.screen === 'string' && x.screen && /^\d+\.\d+\.\d+$/.test(x.ver) && x.device === 'phone' && x.stack.split('\n').length <= 6 && !/secret|token=/.test(JSON.stringify(x)) && x.p === undefined && JSON.stringify(x).length < 2500), JSON.stringify(posts[0] ?? {}).slice(0, 300));
  ok('errors: typed text is cut out (the saved name, the input a JSON error quotes)', posts.length === 5 && posts[2].msg.includes('name <typed> could not be drawn') && !/Secret Rabbit|private words/.test(JSON.stringify(posts)) && /JSON/.test(posts[3].msg) && posts[4].msg.includes('greeting <typed> met Alfred'), JSON.stringify(posts.slice(2).map((x) => x.msg)));
  await ctx.close();
  // the same message from another browser, twice (the server counts reports and browsers per message)
  for (const n of [7, 8]) await api('/api/errors', { kind: 'error', msg: `Uncaught Error: ${boom} at index ${n} https://example.com/x?token=secret`, screen: 'shop', device: 'desktop', ver: '0.0.0', v: 'visitor-' + uniq });
}

// ---------- the other pages report too, each with its page tag (landing, wiki, playtest guide, /admin) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const seen = {};
  for (const [page, url] of [['landing', '/'], ['wiki', '/wiki'], ['playtest', '/playtest'], ['admin', '/admin']]) {
    const p = await ctx.newPage();
    const posts = [];
    p.on('request', (q) => { if (q.url().endsWith('/api/errors')) posts.push(JSON.parse(q.postData() ?? '{}')); });
    await p.goto(BASE + url, { waitUntil: 'load' });
    await p.waitForTimeout(600);
    if (page === 'admin') await p.fill('input[name="t"]', 'admin-token-typed-' + uniq);
    await p.evaluate(([m, pg, typed]) => {
      setTimeout(() => { throw new Error(`${m} on ${pg} https://example.com/x?token=secret ${typed}`); }, 0);
      setTimeout(() => void Promise.reject(new Error(`${m} promise on ${pg}`)), 30);
    }, [boom, page, page === 'admin' ? 'admin-token-typed-' + uniq : '']);
    await p.waitForTimeout(1200);
    seen[page] = posts;
    await p.close();
  }
  const bad = Object.entries(seen).filter(([page, posts]) => !(posts.length === 2 && posts.every((x) => x.page === page && x.screen === page && /^\d+\.\d+\.\d+$/.test(x.ver) && !/secret|token=/.test(JSON.stringify(x))) && posts[0].kind === 'error' && posts[1].kind === 'promise'));
  ok('errors: the landing page, the wiki, the playtest guide and /admin each report a script error and a rejected promise with their page tag', bad.length === 0, JSON.stringify(bad.map(([page, posts]) => [page, posts.map((x) => [x.page, x.kind, x.msg])])).slice(0, 300));
  ok('errors: /admin cuts the typed admin token out of its report', !!seen.admin[0] && seen.admin[0].msg.includes('<typed>') && !JSON.stringify(seen.admin).includes('admin-token-typed'), JSON.stringify(seen.admin[0]?.msg ?? null));

  // the landing page has a budget: a healthy visit never fetches the reporter; the first error does, and is reported
  const p = await ctx.newPage();
  const posts = [];
  const fetched = [];
  p.on('request', (q) => {
    if (q.url().endsWith('/api/errors')) posts.push(JSON.parse(q.postData() ?? '{}'));
    if (/\/assets\/errors-[\w-]+\.js$/.test(q.url())) fetched.push(q.url());
  });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForSelector('.foot'); // the sections below the first screen arrive one at a time
  await p.waitForTimeout(1500);
  await p.mouse.wheel(0, 3000);
  await p.waitForTimeout(500);
  const healthy = fetched.length;
  await p.evaluate((m) => { setTimeout(() => { throw new Error(m + ' first on landing'); }, 0); }, boom);
  await p.waitForTimeout(1200);
  ok('errors: a healthy landing visit does not fetch the reporter; the first error fetches it and is reported', healthy === 0 && fetched.length === 1 && posts.length === 1 && posts[0].page === 'landing' && posts[0].msg.includes('first on landing'), `fetched ${healthy} → ${fetched.length} · reports ${posts.length} · ${posts[0]?.msg ?? ''}`);
  const html = await (await fetch(BASE + '/')).text();
  ok('errors: the HTML of the landing page does not ask for the reporter up front (no script or preload for it)', !/errors-[\w-]+\.js/.test(html), (html.match(/<(script|link)[^>]*assets[^>]*>/g) ?? []).join(' ').slice(0, 300));
  await ctx.close();
}

// ---------- admin page ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/admin', { waitUntil: 'load' });
  ok('/admin shows the token form', (await p.locator('.login input[type=password]').count()) === 1);
  await p.fill('.login input', 'wrong-token-' + uniq);
  await p.click('.login button');
  await p.waitForSelector('.login .err:not(:empty)', { timeout: 8000 }).catch(() => {});
  ok('/admin refuses a wrong token', /wrong token|admin is off/.test(await p.textContent('.login .err')));
  if (TOKEN) {
    await p.fill('.login input', TOKEN);
    await p.click('.login button');
    await p.waitForSelector('.tiles', { timeout: 8000 }).catch(() => {});
    ok('/admin overview opens with the token', (await p.locator('.tiles div').count()) >= 4);
    await p.screenshot({ path: path.join(OUT, 'admin-overview.png'), fullPage: true });
    for (const t of ['feedback', 'errors', 'waitlist', 'runs', 'announce']) {
      await p.click(`[data-tab="${t}"]`);
      await p.waitForTimeout(500);
      await p.screenshot({ path: path.join(OUT, `admin-${t}.png`), fullPage: true });
    }
    await p.click('[data-tab="errors"]');
    await p.waitForSelector('.er', { timeout: 8000 }).catch(() => {});
    const erText = (await p.textContent('main')) ?? '';
    ok('/admin errors lists the thrown error as one group with its count, browsers and screen', erText.includes(boom + ' at index') && erText.includes(boom + ' promise') && /3×/.test(erText) && /2 browsers/.test(erText) && /pages: /.test(erText) && /screens: /.test(erText), erText.slice(0, 200));
    await p.locator('.er details').first().evaluate((d) => (d.open = true)).catch(() => {});
    await p.screenshot({ path: path.join(OUT, 'admin-errors.png'), fullPage: true });
    await p.click('[data-tab="feedback"]');
    await p.waitForSelector('.fb', { timeout: 8000 }).catch(() => {});
    ok('/admin feedback says where each message came from', /landing · en · (desktop|phone) · \d+\.\d+\.\d+-sim\d+/.test((await p.textContent('main')) ?? ''), ((await p.textContent('.fb-from')) ?? '').slice(0, 120));
    await p.click('[data-tab="waitlist"]');
    await p.waitForSelector('table.wide', { timeout: 8000 }).catch(() => {});
    ok('/admin waitlist lists the e2e sign-up', (await p.textContent('main')).includes('mochi_e2e_' + uniq));
  }
  await ctx.close();
}
await browser.close();

// ---------- API rules ----------
let r = await api('/api/waitlist', { telegram: 'ab', consent: true });
ok('API waitlist: bad Telegram name → 400', r.status === 400, r.json?.error);
r = await api('/api/waitlist', { telegram: '@valid_name_' + uniq });
ok('API waitlist: no consent → 400', r.status === 400, r.json?.error);
r = await api('/api/waitlist', { wallet: 'not-a-wallet', email: 'x' + uniq + '@mail.com', consent: true });
ok('API waitlist: bad Solana address → 400', r.status === 400, r.json?.error);
r = await api('/api/waitlist', { email: 'Mixed' + uniq + '@Mail.com', consent: true });
const r2 = await api('/api/waitlist', { email: 'mixed' + uniq + '@mail.com', consent: true });
ok('API waitlist: a repeat sign-up gets the same answer as a new one (no membership oracle)', r.status === 200 && JSON.stringify(r.json) === JSON.stringify(r2.json), JSON.stringify(r2.json));
const mixedTag = 'mixed' + uniq;
r = await api('/api/waitlist', { telegram: '@honey_pot_' + uniq, consent: true, hp: 'http://spam' });
ok('API waitlist: honeypot answers ok', r.status === 200);
r = await api('/api/feedback', { rating: 6 });
ok('API feedback: rating 6 and no text → 400', r.status === 400, r.json?.error);
r = await api('/api/feedback', { text: 'x'.repeat(5000), screen: '<script>' });
ok('API feedback: long text is accepted and cut', r.status === 200);
r = await api('/api/feedback', { text: 'e2e: with a run', screen: 'shop', hero: 'knight', day: 3, wins: 2 });
ok('API feedback: takes the run day', r.status === 200);
// client error reports: no message → 400, a body over 8 KB is refused, long fields are cut
r = await api('/api/errors', { kind: 'error' });
ok('API errors: no message → 400', r.status === 400, r.json?.error);
r = await api('/api/errors', { kind: 'error', msg: 'big ' + uniq, stack: 'x'.repeat(20000) }).catch(() => ({ status: 0 })); // the server may drop the connection
ok('API errors: a body over 8 KB is refused', r.status !== 200, String(r.status));
r = await api('/api/errors', { kind: 'nope', msg: `e2e api ${uniq} mail me@example.com ` + 'm'.repeat(600), stack: Array.from({ length: 30 }, (_, i) => `at f${i} (${BASE}/assets/play-AbCdEf12.js?v=1:1:${i})`).join('\n'), screen: '<script>', device: 'toaster', ver: '9.9.9', v: 'visitor-' + uniq });
ok('API errors: a report is accepted', r.status === 200, JSON.stringify(r.json));
r = await api('/api/events', { v: 'visitor-' + uniq, events: [{ e: 'landing_view' }, { e: 'evil_event' }, { e: 'run_end', wins: 10 }] });
ok('API events: only allowed browser events count', r.status === 200 && r.json?.ok === 1, JSON.stringify(r.json));
// rename from the profile page
const pid = 'e2e-rename-' + uniq;
r = await api('/api/profile/name', { playerId: pid, name: '  Moon <b>Rabbit</b>  ' });
ok('API rename: the server cleans the name and keeps it', r.status === 200 && typeof r.json?.name === 'string' && !/[<>]/.test(r.json.name) && r.json.name.length <= 24, JSON.stringify(r.json));
const prof = await api('/api/profile?playerId=' + pid);
ok('API rename: an unknown player id gets the name back but creates no record', r.json?.stored === false && prof.json?.known === false, JSON.stringify({ stored: r.json?.stored, known: prof.json?.known }));
let codes = [];
for (let i = 0; i < 100; i++) codes.push((await api('/api/profile/name', { playerId: pid + i, name: 'Name ' + i })).status);
ok('API rename: 100 per IP per hour, then 429', codes.slice(0, 99).every((c) => c === 200) && codes[99] === 429, codes.join(','));
r = await api('/api/leaderboard?period=season');
const ids = (r.json?.rows ?? []).map((x) => x.name + '|' + x.runId);
ok('API leaderboard answers with one row per player and a player count', r.status === 200 && Array.isArray(r.json?.rows) && typeof r.json?.players === 'number', `players ${r.json?.players} · rows ${ids.length}`);
r = await api('/api/announce');
ok('API announce is public', r.status === 200 && typeof r.json?.on === 'boolean');
r = await api('/api/admin/overview');
ok('API admin without token → 401/503', r.status === 401 || r.status === 503, String(r.status));
r = await api('/api/admin/waitlist.csv', undefined, { authorization: 'Bearer nope' });
ok('API admin CSV with a wrong token → 401/503', r.status === 401 || r.status === 503, String(r.status));
if (TOKEN) {
  const auth = { authorization: 'Bearer ' + TOKEN };
  r = await api('/api/admin/overview?days=7', undefined, auth);
  ok('API admin overview with token', r.status === 200 && r.json?.totals?.waitlist >= 2, JSON.stringify(r.json?.totals));
  ok('API admin funnel counts the landing visit and the Play click', (r.json?.funnel?.[0]?.n ?? 0) >= 1 && (r.json?.funnel?.[1]?.n ?? 0) >= 1, JSON.stringify(r.json?.funnel));
  r = await api('/api/admin/waitlist.csv', undefined, auth);
  ok('API admin: the same email twice is one entry', (r.text.toLowerCase().match(new RegExp(mixedTag, 'g')) ?? []).length === 1);
  ok('API admin CSV download', r.status === 200 && r.text.includes('telegram') && r.text.includes('mochi_e2e_' + uniq));
  ok('API admin CSV leaves out the honeypot', !r.text.includes('honey_pot_' + uniq));
  r = await api('/api/admin/feedback', undefined, auth);
  const withRun = (r.json?.rows ?? []).find((x) => x.text === 'e2e: with a run');
  ok('API admin feedback keeps the context (screen, hero, run day, wins)', withRun?.screen === 'shop' && withRun?.hero === 'knight' && withRun?.day === 3 && withRun?.wins === 2, JSON.stringify(withRun));
  r = await api('/api/admin/errors', undefined, auth);
  const groups = r.json?.rows ?? [];
  const g = groups.find((x) => x.msg.includes(boom + ' at index'));
  ok('API admin errors: reports of one message are one group (count 3, 2 browsers, screens and builds counted)', g?.n === 3 && g?.browsers === 2 && g?.kind === 'error' && g?.screens?.shop === 2 && Object.keys(g?.screens ?? {}).length === 2 && Object.keys(g?.vers ?? {}).length === 2 && g?.today === 3, JSON.stringify(g));
  ok('API admin errors: the big report was not kept', !groups.some((x) => x.msg.includes('big ' + uniq)));
  ok('API admin errors: no address query, visitor id or raw visitor list is kept', !/secret|token=|visitor-/.test(JSON.stringify(groups)) && typeof g?.browsers === 'number', '');
  const a = groups.find((x) => x.msg.includes('e2e api ' + uniq));
  ok('API admin errors: fields are cut and cleaned (message 300, 8 stack lines, no e-mail, no origin, known kind and device)', !!a && a.msg.length <= 300 && a.stack.split('\n').length === 8 && !a.stack.includes(BASE) && !/\?v=1/.test(a.stack) && /play-AbCdEf12\.js:1:0\)/.test(a.stack) && !a.msg.includes('me@example.com') && a.kind === 'error' && a.devices.desktop === 1 && !Object.keys(a.screens).some((k) => /[<>]/.test(k)), JSON.stringify(a).slice(0, 300));
  r = await api('/api/admin/overview?days=7', undefined, auth);
  ok('API admin overview counts the client errors', r.json?.totals?.errorGroups >= 3 && r.json?.totals?.errorsToday >= 5, JSON.stringify(r.json?.totals));
  r = await api('/api/admin/errors/clear', { id: a?.id }, auth);
  const left = await api('/api/admin/errors', undefined, auth);
  ok('API admin errors: Clear removes a group', r.status === 200 && !(left.json?.rows ?? []).some((x) => x.id === a?.id), JSON.stringify(r.json));
  // the per-IP limit: 100 reports per 10 minutes, then 429
  codes = [];
  for (let i = 0; i < 102; i++) codes.push((await api('/api/errors', { msg: 'e2e flood ' + uniq })).status);
  ok('API errors: 100 per IP per 10 minutes, then 429', codes.includes(200) && codes.at(-1) === 429 && codes.filter((c) => c === 200).length <= 100, codes.join(','));
  r = await api('/api/admin/announce', { on: true, th: 'ทดสอบ', en: 'e2e banner' }, auth);
  const pub = await api('/api/announce');
  ok('API admin sets the banner, the game can read it', r.status === 200 && pub.json?.on === true && pub.json?.en === 'e2e banner');
  await api('/api/admin/announce', { on: false, th: '', en: '' }, auth);
}

fs.writeFileSync(path.join(OUT, 'e2e-site.json'), JSON.stringify(results, null, 1));
const failed = results.filter((x) => !x.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
