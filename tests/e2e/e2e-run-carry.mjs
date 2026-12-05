// A run in progress when the game updates its run version (src/shared/runVersion.ts, features/run-carry): the run is
// not dropped without a word. A real run is started and fought once through the UI, then its save is rewritten as one
// from an older run version (and the server's record of it too, with the test tool) and the page reloaded.
// Checks the note, the browser's storage and the server (ticket back, the run in the records, no more fights).
// Usage: ADMIN_TOKEN=… node e2e-run-carry.mjs <baseUrl> <outDir>   on a fresh server started with TEST_TOOLS=on
// (VP=desktop,land,phone picks viewports, ONLY=<regex> scenarios: ranked, unfought, offline, lost, queue, full, current).
import { BASE, VIEWPORTS, ok, only, session, summary } from './lib.mjs';

const TOKEN = process.env.ADMIN_TOKEN ?? '';
const vps = (process.env.VP ?? 'desktop,land,phone').split(',').map((k) => VIEWPORTS[k]).filter(Boolean);
const RUN_KEY = 'arena.run.v7';
const OLD_KEY = 'mochi.run.outdated.v1';
const OLD_V = 13;

const get = (u) => fetch(BASE + u).then((r) => r.json());
const post = async (u, b, headers = {}) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
  return [r.status, await r.json().catch(() => ({}))];
};
/** the server's record of the run becomes one from an older run version */
const ageOnServer = (runId) => post('/api/admin/test-run-version', { runId, rv: OLD_V }, { authorization: 'Bearer ' + TOKEN });
const runsLeft = async (pid) => { const f = await get('/api/farm?playerId=' + pid); return f.free + f.tickets; };
const saved = (s, key) => s.p.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);

const buyable = '.card.offer:not(.nobuy):not(.poor):not(.can-up) button.buy[data-a="buy"]:not([disabled])';
async function dismissSplash(s) {
  if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
}
/** town → a new run in its day-1 shop */
async function startRun(s, mode) {
  await s.open();
  await s.waitView('town');
  await s.tap('.tn-play[data-a="enterArena"]', 1200);
  if (mode === 'ranked') await s.tap('[data-a="pickMode"][data-i="ranked"]', 2500);
  await s.waitFor('.pk-card', 6000);
  await s.p.waitForTimeout(700);
  await s.tap('.pk-card', 800);
  await s.tap('.pk-start', 1800);
  const inShop = await s.waitView('shop');
  await dismissSplash(s);
  return inShop;
}
/** from the shop: buy, fight day 1 (the server records the run and takes the ticket), back to the day-2 shop */
async function fightOnce(s) {
  for (let i = 0; i < 4; i++) {
    if (await s.has('.shopv.drawer-open')) await s.tap('.drawer-x', 400);
    if (!(await s.tap(buyable, 450))) break;
  }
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
}
/** the saved run becomes one from an older run version; returns it */
const ageInBrowser = (s) => s.p.evaluate(({ k, v }) => {
  const r = JSON.parse(localStorage.getItem(k));
  r.v = v;
  localStorage.setItem(k, JSON.stringify(r));
  return r;
}, { k: RUN_KEY, v: OLD_V });
async function reload(s) {
  await s.p.reload({ waitUntil: 'load' });
  await s.p.waitForTimeout(1800);
  // a usage ping still on its way is cut off by the reload itself: not a failed request of the game
  for (let i = s.bad.length - 1; i >= 0; i--) if (/^failed \/api\/events .*ERR_ABORTED/.test(s.bad[i])) s.bad.splice(i, 1);
}

// ---------- a Ranked run with one fight: closed, paid for its wins, the ticket back ----------
async function ranked(vp, lang) {
  const L = `${vp.label}: ranked ${lang}`;
  const pid = `carry-r-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a Ranked run starts`, await startRun(s, 'ranked'));
    const before = await runsLeft(pid).catch(() => null);
    await fightOnce(s);
    const run = await ageInBrowser(s);
    const afterFight = await runsLeft(pid);
    ok(`${L}: the first fight is on record and took a ticket`, run.log.length === 1 && run.mode === 'ranked', `log ${run.log.length}, mode ${run.mode}, runs left ${before}→${afterFight}`);
    const [st] = await ageOnServer(run.id);
    ok(`${L}: the test tool made the server's record an old-version one`, st === 200, `status ${st} (the server needs TEST_TOOLS=on and this script ADMIN_TOKEN)`);
    await reload(s);
    ok(`${L}: after the reload the note shows over the town`, (await s.waitFor('.rc-note[data-rc="closed"]', 8000)) && (await s.view()) === 'town', await s.view());
    const text = await s.text('.rc-note');
    const wins = run.wins;
    ok(`${L}: it says the game was updated and why the run stopped`, lang === 'en' ? /The game was updated/.test(text) && /started before this update/.test(text) : /เกมอัปเดตแล้ว/.test(text) && /เริ่มไว้ก่อนอัปเดต/.test(text), text.slice(0, 150));
    ok(`${L}: it says what the player keeps: stardust for the wins and the ticket`, (lang === 'en' ? /\+\d+ stardust/.test(text) && /Ranked ticket back/.test(text) : /ผงดาว \+\d+/.test(text) && /ตั๋วแรงค์คืน 1 ใบ/.test(text)), text.slice(100, 320));
    ok(`${L}: the note is in one language`, lang === 'en' ? !/[฀-๿]/.test(text) : true, text.slice(0, 80));
    ok(`${L}: the note is a dialog with its button focused`, await s.p.evaluate(() => document.activeElement?.classList.contains('rc-ok') && document.querySelector('.rc-note')?.getAttribute('aria-modal') === 'true'));
    const box = await s.p.locator('.rc-box').boundingBox();
    const view = s.p.viewportSize();
    ok(`${L}: the note is whole on screen`, !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height, JSON.stringify(box));
    await s.fits('the update note');
    await s.shot(`carry-ranked-${lang}`);
    // the server: the run is closed like a give-up, the ticket is back, no more fights
    const now = await runsLeft(pid);
    ok(`${L}: server: the Ranked ticket is back`, now === afterFight + 1, `runs left ${afterFight}→${now}`);
    const prof = await get('/api/profile?playerId=' + pid);
    const row = (prof.recent ?? []).find((r) => r.runId === run.id);
    ok(`${L}: server: the run is in the player's records with its wins and stardust`, !!row && row.wins === wins && row.stardust > 0 && prof.player.runs === 1, JSON.stringify(row ?? prof.player));
    const [again, aj] = await post('/api/run/finish', { runId: run.id, playerId: pid, name: '', outdated: true });
    ok(`${L}: server: asking again pays nothing more`, again === 200 && aj.already === true && (await runsLeft(pid)) === now, `${again}`);
    const [f2, fj] = await post('/api/fight', { runId: run.id, playerId: pid, day: 2, rating: 1000, build: { hero: run.hero, skills: [] } });
    ok(`${L}: server: the closed run takes no more fights`, f2 === 409, `${f2} ${fj.error ?? ''}`);
    // the browser: nothing of the old run is left, the history says why it ended
    ok(`${L}: browser: the old save and the waiting note are gone`, (await saved(s, RUN_KEY)) === null && (await saved(s, OLD_KEY)) === null);
    const hist = (await saved(s, 'mochi.history.v1')) ?? [];
    ok(`${L}: browser: the run is in the local history as closed by an update`, hist[0]?.runId === run.id && hist[0]?.updated === true && hist[0]?.wins === wins, JSON.stringify(hist[0] ?? null).slice(0, 120));
    await s.tap('.rc-ok', 600);
    ok(`${L}: Got it closes the note`, !(await s.has('.rc-note')));
    // the town's top bar has the fresh numbers (the stardust the run paid)
    const bar = await s.text('.tn-res');
    ok(`${L}: the town's top bar shows the stardust the run paid`, new RegExp(`(^|[^0-9])${row?.stardust}([^0-9]|$)`).test(bar), bar.slice(0, 80));
    await reload(s);
    ok(`${L}: the note does not come back on the next visit`, !(await s.has('.rc-note')) && (await s.view()) === 'town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    ok(`${L}: Play opens the hero pick for a new run`, await s.waitFor('.pk-card', 6000), await s.view());
    s.clean('ranked');
  } finally {
    await s.close();
  }
}

// ---------- a run that had not fought yet: the server has nothing on it, nothing was spent ----------
async function unfought(vp, lang) {
  const L = `${vp.label}: unfought ${lang}`;
  const pid = `carry-u-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a Casual run starts`, await startRun(s, 'casual'));
    await ageInBrowser(s);
    let asked = 0;
    s.p.on('request', (r) => { if (/\/api\/run\/finish/.test(r.url())) asked++; });
    await reload(s);
    ok(`${L}: the note shows`, await s.waitFor('.rc-note[data-rc="none"]', 8000));
    const text = await s.text('.rc-note');
    ok(`${L}: it says nothing was spent`, lang === 'en' ? /had not fought yet/.test(text) && /no ticket/.test(text) : /ยังไม่ได้สู้/.test(text), text.slice(0, 260));
    ok(`${L}: the server was asked once (a day-1 fight whose answer was lost would be on its record)`, asked === 1, `${asked} calls`);
    await s.fits('the update note (no fight yet)');
    await s.shot(`carry-unfought-${lang}`);
    // Escape closes it too (keyboards)
    await s.p.keyboard.press('Escape');
    await s.p.waitForTimeout(400);
    ok(`${L}: Escape closes the note`, !(await s.has('.rc-note')));
    ok(`${L}: the old save is gone`, (await saved(s, RUN_KEY)) === null && (await saved(s, OLD_KEY)) === null);
    s.clean('unfought');
  } finally {
    await s.close();
  }
}

// ---------- the server cannot be reached: told once, closed on a later visit ----------
async function offline(vp, lang) {
  const L = `${vp.label}: offline ${lang}`;
  const pid = `carry-o-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a Casual run starts`, await startRun(s, 'casual'));
    await fightOnce(s);
    const run = await ageInBrowser(s);
    await ageOnServer(run.id);
    s.clean('offline: the run'); // the blocked call below is meant to fail
    await s.p.route('**/api/run/finish', (route) => route.abort());
    await reload(s);
    ok(`${L}: with the server out of reach the note says it will be closed later`, await s.waitFor('.rc-note[data-rc="later"]', 8000), (await s.text('.rc-note')).slice(0, 260));
    await s.fits('the update note (server out of reach)');
    await s.shot(`carry-offline-${lang}`);
    await s.tap('.rc-ok', 500);
    ok(`${L}: the run still waits to be closed`, [(await saved(s, OLD_KEY)) ?? []].flat()[0]?.id === run.id && (await saved(s, RUN_KEY)) === null);
    await reload(s);
    await s.p.waitForTimeout(1500);
    ok(`${L}: still out of reach: the player is not told twice`, !(await s.has('.rc-note')) && [(await saved(s, OLD_KEY)) ?? []].flat()[0]?.id === run.id);
    s.errs.length = 0;
    s.bad.length = 0;
    await s.p.unroute('**/api/run/finish');
    await reload(s);
    ok(`${L}: back in reach: the run is closed and the note says what it earned`, await s.waitFor('.rc-note[data-rc="closed"]', 8000), (await s.text('.rc-note')).slice(0, 260));
    const text = await s.text('.rc-note');
    ok(`${L}: a Casual run gets no ticket line`, !/ticket|ตั๋ว/i.test(text), text.slice(0, 200));
    const prof = await get('/api/profile?playerId=' + pid);
    ok(`${L}: server: the run is in the records`, (prof.recent ?? []).some((r) => r.runId === run.id));
    await s.shot(`carry-offline-then-closed-${lang}`);
    await s.tap('.rc-ok', 500);
    ok(`${L}: nothing waits any more`, (await saved(s, OLD_KEY)) === null);
    s.clean('offline: closed');
  } finally {
    await s.close();
  }
}

// ---------- the day-1 fight reached the server but its answer never came back: the save shows no fight ----------
async function lost(vp, lang) {
  const L = `${vp.label}: lost answer ${lang}`;
  const pid = `carry-l-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a Ranked run starts`, await startRun(s, 'ranked'));
    await fightOnce(s);
    const afterFight = await runsLeft(pid);
    // the save as it was before the fight's answer: no fight in its log
    const run = await s.p.evaluate(({ k, v }) => {
      const r = JSON.parse(localStorage.getItem(k));
      Object.assign(r, { v, log: [], wins: 0, losses: 0, day: 1 });
      localStorage.setItem(k, JSON.stringify(r));
      return r;
    }, { k: RUN_KEY, v: OLD_V });
    await ageOnServer(run.id);
    await reload(s);
    ok(`${L}: the run is closed from the server's record all the same`, await s.waitFor('.rc-note[data-rc="closed"]', 8000), (await s.text('.rc-note')).slice(0, 200));
    ok(`${L}: server: the Ranked ticket is back`, (await runsLeft(pid)) === afterFight + 1);
    await s.tap('.rc-ok', 500);
    s.clean('lost answer');
  } finally {
    await s.close();
  }
}

// ---------- two old runs waiting (the first could not be closed before the second went old too) ----------
async function queue(vp, lang) {
  const L = `${vp.label}: two waiting ${lang}`;
  const pid = `carry-q-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a first run starts`, await startRun(s, 'casual'));
    await fightOnce(s);
    const a = await ageInBrowser(s);
    await ageOnServer(a.id);
    s.clean('two waiting: the first run');
    await s.p.route('**/api/run/finish', (route) => route.abort());
    await reload(s);
    ok(`${L}: the first run waits (server out of reach)`, await s.waitFor('.rc-note[data-rc="later"]', 8000));
    await s.tap('.rc-ok', 500);
    ok(`${L}: a second run starts`, await startRun(s, 'casual'));
    const b = await ageInBrowser(s);
    await reload(s);
    const waiting = [(await saved(s, OLD_KEY)) ?? []].flat();
    ok(`${L}: both runs wait, the first is not replaced`, waiting.length === 2 && waiting[0].id === a.id && waiting[1].id === b.id, JSON.stringify(waiting.map((x) => x.id)));
    await s.tap('.rc-ok', 500); // the second run's own "later" note
    s.errs.length = 0;
    s.bad.length = 0;
    await s.p.unroute('**/api/run/finish');
    await reload(s);
    ok(`${L}: back in reach: the first run's note (closed)`, await s.waitFor('.rc-note[data-rc="closed"]', 8000));
    await s.tap('.rc-ok', 800);
    ok(`${L}: nothing is left waiting, no note stays`, (await saved(s, OLD_KEY)) === null && !(await s.has('.rc-note')));
    const prof = await get('/api/profile?playerId=' + pid);
    ok(`${L}: server: the first run is in the records`, (prof.recent ?? []).some((r) => r.runId === a.id));
    s.clean('two waiting: closed');
  } finally {
    await s.close();
  }
}

// ---------- storage is full: the old save makes room for the waiting entry, so the run can still be closed later ----------
async function full(vp, lang) {
  const L = `${vp.label}: storage full ${lang}`;
  const pid = `carry-f-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': lang } });
  try {
    ok(`${L}: a Casual run starts`, await startRun(s, 'casual'));
    await fightOnce(s);
    const run = await ageInBrowser(s);
    await ageOnServer(run.id);
    s.clean('storage full: the run');
    // from the next load on, the waiting list cannot be written while the old save still takes its room
    await s.ctx.addInitScript(({ key, save }) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key && this.getItem(save) !== null) throw new DOMException('full', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    }, { key: OLD_KEY, save: RUN_KEY });
    await s.p.route('**/api/run/finish', (route) => route.abort());
    await reload(s);
    ok(`${L}: server out of reach: the note says later`, await s.waitFor('.rc-note[data-rc="later"]', 8000));
    ok(`${L}: the old save made room and the run is on the stored waiting list`, (await saved(s, RUN_KEY)) === null && [(await saved(s, OLD_KEY)) ?? []].flat()[0]?.id === run.id);
    await s.tap('.rc-ok', 500);
    s.errs.length = 0;
    s.bad.length = 0;
    await s.p.unroute('**/api/run/finish');
    await reload(s);
    ok(`${L}: back in reach: the run is closed`, await s.waitFor('.rc-note[data-rc="closed"]', 8000));
    ok(`${L}: nothing waits any more`, (await saved(s, OLD_KEY)) === null);
    const prof = await get('/api/profile?playerId=' + pid);
    ok(`${L}: server: the run is in the records`, (prof.recent ?? []).some((r) => r.runId === run.id));
    await s.tap('.rc-ok', 500);
    s.clean('storage full: closed');
  } finally {
    await s.close();
  }
}

// ---------- a run of the current version is untouched (no note, the shop comes back) ----------
async function current(vp) {
  const L = `${vp.label}: current`;
  const s = await session(vp, { keys: { 'mochi.pid': `carry-c-${vp.label}-${Date.now()}` } });
  try {
    ok(`${L}: a Casual run starts`, await startRun(s, 'casual'));
    const run = await saved(s, RUN_KEY);
    await reload(s);
    ok(`${L}: no note for a run of this version`, !(await s.has('.rc-note')));
    const kept = await saved(s, RUN_KEY);
    ok(`${L}: the run is still saved`, kept?.id === run.id && kept?.v === run.v);
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    ok(`${L}: Play goes back into the run`, await s.waitView('shop'), await s.view());
    s.clean('current');
  } finally {
    await s.close();
  }
}

if (TOKEN.length < 32) console.log('ADMIN_TOKEN is not set: the checks that need an old-version run on the server will fail');
for (const vp of vps) {
  // Thai on the upright phone and landscape, English on the desktop (and the other way round for the short ones)
  const lang = vp === VIEWPORTS.desktop ? 'en' : 'th';
  if (only('ranked')) await ranked(vp, lang);
  if (only('unfought')) await unfought(vp, lang === 'en' ? 'th' : 'en');
}
if (only('offline')) await offline(vps[0], 'en');
if (only('lost')) await lost(vps.at(-1), 'th');
if (only('queue')) await queue(vps.at(-1), 'en');
if (only('full')) await full(vps[0], 'th');
if (only('current')) await current(vps[0]);
summary('e2e-run-carry.json');
