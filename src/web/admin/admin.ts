// /admin: the team's back office. Every call carries the ADMIN_TOKEN (kept in this tab's sessionStorage only).
// Overview (players, funnel, D1, heroes from real runs), Retention (cohorts by game day, runs per player, First steps,
// quit points), feedback inbox (with the screen, run day and hero it
// was sent from), client errors grouped by message, waitlist (+ CSV), recent runs, banner, Seasons (on chain: seasons.ts).
import '../app/errors'; // first: script errors are reported from here on (the Errors tab)
import { HEROES_EN } from '../i18n/i18n_en';
import './admin.css';
import { esc } from '../ui/html';

const KEY = 'mochi.admin';
const root = document.getElementById('admin')!;
let token = sessionStorage.getItem(KEY) ?? '';
let tab: 'overview' | 'retention' | 'economy' | 'v51' | 'feedback' | 'errors' | 'waitlist' | 'runs' | 'announce' | 'test' | 'sponsor' | 'seasons' = 'overview';

const when = (t: number) => new Date(t).toLocaleString();
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) + '%' : '–');

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), authorization: 'Bearer ' + token, 'content-type': 'application/json' } });
  if (r.status === 401 || r.status === 503 || r.status === 429) {
    const j = await r.json().catch(() => ({}));
    throw Object.assign(new Error(j.error ?? 'denied'), { auth: true });
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
  return r.json() as Promise<T>;
}

function login(err = '') {
  root.innerHTML = `<form class="login"><img src="/assets/img/logo.webp" alt="Mochi Moon" width="180">
    <h1>Admin</h1><label>Admin token<input type="password" name="t" autocomplete="current-password" required></label>
    <button>Open</button><p class="err">${esc(err)}</p></form>`;
  root.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    token = String(new FormData(e.target as HTMLFormElement).get('t') ?? '');
    sessionStorage.setItem(KEY, token);
    void show();
  });
}

function shell(body: string) {
  const tabs = ['overview', 'retention', 'economy', 'v51', 'feedback', 'errors', 'waitlist', 'runs', 'announce', 'test', 'sponsor', 'seasons'] as const;
  root.innerHTML = `<nav class="bar"><img src="/assets/img/logo.webp" alt="" width="110"><b>Admin</b>
    ${tabs.map((t) => `<button data-tab="${t}" aria-pressed="${t === tab}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
    <span class="sp"></span><a href="/" target="_blank">Site ↗</a><a href="/play" target="_blank">Game ↗</a><button data-out>Log out</button></nav>
    <main>${body}</main>`;
  root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab as typeof tab;
      void show();
    }),
  );
  root.querySelector('[data-out]')!.addEventListener('click', () => {
    sessionStorage.removeItem(KEY);
    token = '';
    login();
  });
}

interface Overview {
  days: number;
  performance: { device: string; tier: string; scene: string; visitors: number; count: number; minutes: number; p50: number; p95: number; longPerMin: number | null; mem: number | null }[];
  totals: Record<string, number>;
  perDay: { day: string; visitors: number; playClicks: number; players: number; fights: number; runs: number; waitlist: number; feedback: number }[];
  funnel: { step: string; n: number }[];
  retentionD1: { cohort: number; back: number };
  heroes: Record<string, { runs: number; wins: number; clears: number }>;
  lang: Record<string, number>;
  device: Record<string, number>;
}

/** one small bar chart per metric: one hue, a value on every bar, the day under it */
function bars(title: string, rows: { label: string; v: number }[]) {
  const max = Math.max(1, ...rows.map((r) => r.v));
  return `<figure class="chart"><figcaption>${esc(title)}</figcaption><div class="bars">${rows
    .map((r) => `<div class="b" title="${esc(r.label)}: ${r.v}"><span class="v">${r.v || ''}</span><i style="height:${(r.v / max) * 100}%"></i><span class="d">${esc(r.label.slice(5))}</span></div>`)
    .join('')}</div></figure>`;
}

async function overview() {
  const o = await call<Overview>('/api/admin/overview?days=14');
  const T = o.totals;
  const tiles: [string, number | string][] = [
    ['Players (all time)', T.players], ['Finished runs kept', T.runs], ['Waitlist', T.waitlist],
    ['Feedback (open)', `${T.feedback} (${T.feedbackOpen})`], ['Client errors today (groups)', `${T.errorsToday ?? 0} (${T.errorGroups ?? 0})`], ['D1 retention (game days)', `${pct(o.retentionD1.back, o.retentionD1.cohort)} of ${o.retentionD1.cohort}`],
  ];
  const top = o.funnel[0]?.n || 0;
  const heroRows = Object.entries(o.heroes).sort((a, b) => b[1].runs - a[1].runs);
  const totalRuns = heroRows.reduce((n, [, h]) => n + h.runs, 0);
  return `
    <section class="tiles">${tiles.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</section>
    <section class="grid2">
      ${bars('Players per day', o.perDay.map((d) => ({ label: d.day, v: d.players })))}
      ${bars('Landing visitors per day', o.perDay.map((d) => ({ label: d.day, v: d.visitors })))}
      ${bars('Finished runs per day', o.perDay.map((d) => ({ label: d.day, v: d.runs })))}
      ${bars('Waitlist sign-ups per day', o.perDay.map((d) => ({ label: d.day, v: d.waitlist })))}
    </section>
    <section class="grid2">
      <div class="card"><h2>Funnel · last ${o.days} days</h2>${o.funnel
        .map((f) => `<div class="fn"><span>${esc(f.step.replace('_', ' '))}</span><div class="fnbar"><i style="width:${top ? (100 * f.n) / top : 0}%"></i></div><b>${f.n}</b><em>${pct(f.n, top)}</em></div>`)
        .join('')}<p class="note">Landing and Play are counted per browser; game steps per player id. Players who open /play directly skip the first two steps.</p></div>
      <div class="card"><h2>Heroes · real finished runs</h2>${
        heroRows.length
          ? `<table><thead><tr><th>Hero</th><th>Runs</th><th>Pick</th><th>Avg wins</th><th>Cleared</th></tr></thead><tbody>${heroRows
              .map(([id, h]) => `<tr><td>${esc(HEROES_EN[id]?.name ?? id)}</td><td>${h.runs}</td><td>${pct(h.runs, totalRuns)}</td><td>${(h.wins / h.runs).toFixed(1)}</td><td>${pct(h.clears, h.runs)}</td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="note">No finished runs in this window yet.</p>'
      }</div>
    </section>
    <section class="card"><h2>Frame times on real devices</h2>
      <p class="note">From the game's own summaries in the last ${o.days} days (one per scene when a tab is hidden or closed). p50 / p95: time between frames in ms, the median over the summaries; 17 ms = 60 fps, 33 ms = 30 fps. The town and the low tier cap themselves at 30 fps. Long tasks: main-thread blocks over 50 ms (Chromium only). Heap: the page's JavaScript memory (Chromium only).</p>
      ${
        o.performance.length
          ? `<table><thead><tr><th>Device</th><th>Tier</th><th>Scene</th><th>Browsers</th><th>Summaries</th><th>Minutes</th><th>p50 ms</th><th>p95 ms</th><th>Long tasks / min</th><th>Heap MB</th></tr></thead><tbody>${o.performance
              .map(
                (r) =>
                  `<tr><td>${esc(r.device)}</td><td>${esc(r.tier)}</td><td>${esc(r.scene)}</td><td>${r.visitors}</td><td>${r.count}</td><td>${r.minutes}</td><td>${r.p50}</td><td>${r.p95}</td><td>${r.longPerMin ?? '–'}</td><td>${r.mem ?? '–'}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="note">No frame-time summaries in this window yet.</p>'
      }
    </section>
    <section class="grid2">
      <div class="card"><h2>Language (game opens)</h2><p>TH ${o.lang.th ?? 0} · EN ${o.lang.en ?? 0}</p></div>
      <div class="card"><h2>Device (game opens)</h2><p>Phone ${o.device.phone ?? 0} · Tablet ${o.device.tablet ?? 0} · Desktop ${o.device.desktop ?? 0}</p></div>
    </section>`;
}

type Back = { back: number; of: number } | null;
interface Retention {
  today: string;
  days: number;
  returnDays: number[];
  cohorts: { day: string; n: number; d: Record<string, Back> }[];
  total: { n: number; d: Record<string, Back> };
  perDay: { day: string; players: number; fresh: number; returning: number; started: number; runs: number; runners: number; runsPerPlayer: number | null; runsPerRunner: number | null; sessions: number }[];
  steps: { base: number; rows: { step: string; n: number }[] };
  returnFirst: { collect: number; play: number; other: number };
  quits: { where: string; all: number; first: number }[];
  story: { watched: number; skipped: number };
  replay?: { runEnds: number; end: number; town: number; same: number; goals: { kind: string; n: number }[] };
  runRules?: { rules: string; started: number; ended: number; cleared: number; medDays: number | null; medMin: number | null; back: { back: number; of: number } | null }[];
  log: { files: number; bytes: number; oldest: string | null; keepDays: number; warnBytes: number; big: boolean; today: { day: string; client: number; server: number; clientMax: number; serverMax: number; dropped: { client: number; server: number } } };
}
const STEP_NAMES: Record<string, string> = { repair: 'Repair a ruin', work: 'Send heroes to work', run1: 'Finish run 1', taster: 'Tower taster', lv2: 'A building at Lv2', run2: 'Finish run 2', seal: 'First Seal on a hero' };
const mb = (n: number) => (n / 1048576).toFixed(n < 104858 ? 2 : 1) + ' MB';
/** Retention (GET /api/admin/retention): cohorts by first-seen game day, runs per player, First steps, quit points */
async function retention() {
  const o = await call<Retention>('/api/admin/retention?days=30');
  const cell = (b: Back) => (b ? `${pct(b.back, b.of)} <small>${b.back}/${b.of}</small>` : '–');
  const ds = o.returnDays;
  const shown = o.cohorts.filter((c) => c.n > 0).reverse();
  const days = [...o.perDay].reverse().filter((d) => d.players > 0 || d.runs > 0);
  const ret = o.returnFirst.collect + o.returnFirst.play + o.returnFirst.other;
  const quitN = o.quits.reduce((n, q) => n + q.all, 0);
  const quitFirst = o.quits.reduce((n, q) => n + q.first, 0);
  const T = o.log.today;
  return `
    <section class="tiles">${[
      ...ds.map((k): [string, string] => [`D${k} retention`, o.total.d[k] ? `${pct(o.total.d[k]!.back, o.total.d[k]!.of)} of ${o.total.d[k]!.of}` : '–']),
      ['New players', String(o.total.n)] as [string, string],
      ['Prologue watched / skipped', `${o.story.watched} / ${o.story.skipped}`] as [string, string],
    ]
      .map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
      .join('')}</section>
    <section class="card"><h2>Cohorts by first game day · last ${o.days} days</h2>
      <p class="note">A game day is the calendar day in Bangkok (UTC+7), the day the free ticket and the Tower climb turn on; today is ${esc(o.today)}. A player is in the cohort of the first day any event carried their id (a player the server knew before the window is not new in it). D${ds.join(' / D')}: the share who were seen again exactly that many days later; "–" while that day is not over. A tab only being closed or hidden does not count as a day played. A player id is one browser: clearing storage or a second phone makes a new player.</p>
      ${
        shown.length
          ? `<table><thead><tr><th>First day</th><th>New players</th>${ds.map((k) => `<th>D${k}</th>`).join('')}</tr></thead><tbody>${shown
              .map((c) => `<tr><td>${esc(c.day)}</td><td>${c.n}</td>${ds.map((k) => `<td>${cell(c.d[k])}</td>`).join('')}</tr>`)
              .join('')}<tr><td><b>All</b></td><td><b>${o.total.n}</b></td>${ds.map((k) => `<td><b>${cell(o.total.d[k])}</b></td>`).join('')}</tr></tbody></table>`
          : '<p class="note">No players in this window yet.</p>'
      }</section>
    <section class="grid2">
      <div class="card"><h2>First steps · new players</h2>${[{ step: 'new', n: o.steps.base }, ...o.steps.rows]
        .map((f) => `<div class="fn steps"><span>${esc(f.step === 'new' ? 'New players' : (STEP_NAMES[f.step] ?? f.step))}</span><div class="fnbar"><i style="width:${o.steps.base ? Math.min(100, (100 * f.n) / o.steps.base) : 0}%"></i></div><b>${f.n}</b><em>${pct(f.n, o.steps.base)}</em></div>`)
        .join('')}<p class="note">Players first seen in the window who reached each step of the First steps card (reported once per step by the browser, from this release on).</p></div>
      <div class="card"><h2>Where sessions end</h2>${
        o.quits.length
          ? `<table><thead><tr><th>Screen</th><th>Sessions</th><th>Share</th><th>First sessions</th><th>Share</th></tr></thead><tbody>${o.quits
              .slice(0, 14)
              .map((q) => `<tr><td>${esc(q.where)}</td><td>${q.all}</td><td>${pct(q.all, quitN)}</td><td>${q.first}</td><td>${pct(q.first, quitFirst)}</td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="note">No quit points in this window yet.</p>'
      }<p class="note">The screen (and run day, with a run open) on show when the tab was last hidden in a session. A session ends after 30 minutes away.</p>
      <p class="note">Days a player came back (${ret}): town collect first ${pct(o.returnFirst.collect, ret)} · a fight first ${pct(o.returnFirst.play, ret)} · neither ${pct(o.returnFirst.other, ret)}.</p>
      ${
        o.replay
          ? `<p class="note"><b>Play again</b> (finished runs: ${o.replay.runEnds}): ${o.replay.end} taps at the run end (${pct(o.replay.end, o.replay.runEnds)} of finished runs) · ${o.replay.town} on the town shortcut · ${pct(o.replay.same, o.replay.end + o.replay.town)} of the taps started the same hero and mode at once. Next-goal card shown: ${
              o.replay.goals.length ? o.replay.goals.map((g) => `${esc(g.kind)} ${g.n}`).join(' · ') : 'none yet'
            }.</p>`
          : ''
      }${
        o.runRules
          ? `<p class="note"><b>Casual runs by rules</b>: ${o.runRules
              .map((r) => `${r.rules === 'sprint' ? 'Sprint (5 wins)' : 'Classic (10 wins)'}: ${r.started} started · ${r.ended} ended, ${r.cleared} cleared (${pct(r.cleared, r.ended)}) · middle run ${r.medDays ?? '–'} days, ${r.medMin ?? '–'} min · back the next day ${r.back ? `${r.back.back}/${r.back.of} (${pct(r.back.back, r.back.of)})` : '–'}`)
              .join(' | ')}. Minutes run from the first fight to the end, waits included.</p>`
          : ''
      }</div>
    </section>
    <section class="card"><h2>Runs per player per game day</h2>
      ${
        days.length
          ? `<table><thead><tr><th>Day</th><th>Players</th><th>New</th><th>Returning</th><th>Sessions</th><th>Runs started</th><th>Runs finished</th><th>Finished / player</th><th>Finished / player who finished one</th></tr></thead><tbody>${days
              .map((d) => `<tr><td>${esc(d.day)}${d.day === o.today ? ' (today)' : ''}</td><td>${d.players}</td><td>${d.fresh}</td><td>${d.returning}</td><td>${d.sessions}</td><td>${d.started}</td><td>${d.runs}</td><td>${d.runsPerPlayer ?? '–'}</td><td>${d.runsPerRunner ?? '–'}</td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="note">No players in this window yet.</p>'
      }</section>
    <section class="card"><h2>Event log on disk</h2>
      ${o.log.big ? `<p class="err">The events folder is over ${mb(o.log.warnBytes)}. ${o.log.keepDays ? '' : 'No day is ever deleted: set EVENTS_KEEP_DAYS (for example 90) on the server to delete older days, or move the old files away.'}</p>` : ''}
      <p class="note">${o.log.files} day file${o.log.files === 1 ? '' : 's'}, ${mb(o.log.bytes)} in all${o.log.oldest ? `, oldest ${esc(o.log.oldest)}` : ''}. ${o.log.keepDays ? `Files older than ${o.log.keepDays} days are deleted.` : 'No day is ever deleted (EVENTS_KEEP_DAYS is not set).'} Today (UTC ${esc(T.day)}): browser events ${mb(T.client)} of ${mb(T.clientMax)}, server events ${mb(T.server)} of ${mb(T.serverMax)}; events past a budget are dropped until the next UTC day${T.dropped.client + T.dropped.server ? `: <b>${T.dropped.client} browser and ${T.dropped.server} server events dropped since the server started today</b>` : ' (none dropped)'}.</p></section>`;
}

interface Fb { id: string; rating?: number; text: string; screen: string; hero?: string; wins?: number; day?: number; lang: string; device: string; ver: string; at: number; done?: boolean }
interface Economy {
  days: number;
  rows: ({ day: string } & Record<string, { mint: number; burn: number }>)[];
  total: Record<string, { mint: number; burn: number; ratio: number | null }>;
  target: Record<string, [number, number]>;
}
/** Mint / burn per resource (server ledger.ts): is anything piling up? Wood and ore aim for burn/mint 0.8–1.0. */
async function economy() {
  const o = await call<Economy>('/api/admin/economy?days=30');
  const RES = ['wood', 'ore', 'crystal', 'stardust', 'tickets'];
  const flag = (r: string) => {
    const t = o.target[r];
    const x = o.total[r]?.ratio;
    return t && x !== null && x !== undefined && (x < t[0] || x > t[1]) ? ' class="warn"' : '';
  };
  return `<section class="card"><h2>Economy · mint and burn, last ${o.days} days</h2>
    <p class="note">Mint = what the game created (collects, rewards, crafted tickets). Burn = what players spent (upgrades, tickets, unlocks, the monument). Target for wood and ore: burn/mint 0.8–1.0; below that, resources pile up.</p>
    <table><thead><tr><th>Resource</th><th>Mint</th><th>Burn</th><th>Burn/mint</th></tr></thead><tbody>${RES.map(
      (r) => `<tr${flag(r)}><td>${esc(r)}</td><td>${o.total[r]?.mint ?? 0}</td><td>${o.total[r]?.burn ?? 0}</td><td>${o.total[r]?.ratio ?? '–'}</td></tr>`,
    ).join('')}</tbody></table></section>
    <section class="card"><h2>Per day</h2><table><thead><tr><th>Day</th>${RES.map((r) => `<th>${esc(r)} +/−</th>`).join('')}</tr></thead><tbody>${[...o.rows]
      .reverse()
      .map((row) => `<tr><td>${esc(row.day)}</td>${RES.map((r) => `<td>${row[r]?.mint ?? 0} / ${row[r]?.burn ?? 0}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></section>`;
}

/** v5.1 playtest numbers (GET /api/admin/v51): Seals, Tower, crafting, Crack, market, picks, stock per currency */
interface V51 {
  days: number;
  seals: Record<string, number>;
  tower: Record<string, number | null>;
  crafts: Record<string, number>;
  cracks: Record<string, number>;
  market: Record<string, number>;
  moonstone: Record<string, number>;
  picks: { ranked: Record<string, number>; casual: Record<string, number> };
  stockNow?: Record<string, number>;
  stock: ({ day: string } & Record<string, number | string>)[];
}
async function v51() {
  const o = await call<V51>('/api/admin/v51?days=14');
  const kv = (title: string, r: Record<string, number | null>, note = '') =>
    `<div class="card"><h2>${esc(title)}</h2>${note ? `<p class="note">${esc(note)}</p>` : ''}<table><tbody>${Object.entries(r)
      .map(([k, x]) => `<tr><td>${esc(k)}</td><td>${x === null ? '–' : esc(String(x))}</td></tr>`)
      .join('')}</tbody></table></div>`;
  const share = (m: Record<string, number>) => {
    const n = Object.values(m).reduce((a, b) => a + b, 0);
    return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).map(([h, c]) => [HEROES_EN[h]?.name ?? h, n ? Math.round((100 * c) / n) : 0]));
  };
  const cols = o.stock.length ? Object.keys(o.stock[o.stock.length - 1]).filter((k) => k !== 'day') : [];
  return `<section class="grid2">
    ${kv('Seals and the Hero Book', o.seals)}
    ${kv('Tower', o.tower, 'lossesBackToArena15min: share of Tower losses followed by an Arena fight by the same player within 15 min (target 25%+). setupChangedShare: share of climbs whose team / Finisher / supplies differ from the last one (target 30%+).')}
    ${kv('Crafts', o.crafts)}
    ${kv('Crack', o.cracks)}
    ${kv('Market', o.market)}
    ${kv('Moonstone pieces', o.moonstone, 'Sold vs Cracked vs burned on glows')}
    ${kv('Ranked pick share %', share(o.picks.ranked), 'No line under 5% (target)')}
    ${kv('Casual pick share %', share(o.picks.casual))}
    ${o.stockNow ? kv('Stock now', o.stockNow, 'Targets: stardust stock under 3k, crystal under 150, unsold Moonstone under 2 per player') : ''}
    </section>
    <section class="card"><h2>Stock per day</h2><table class="wide"><thead><tr><th>Day</th>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${[...o.stock]
      .reverse()
      .map((r) => `<tr><td>${esc(String(r.day))}</td>${cols.map((c) => `<td>${esc(String(r[c] ?? ''))}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></section>`;
}

/** Feedback inbox: every row says where it was sent from (screen, hero, run day, wins), the language, device and build. */
async function feedback() {
  const { rows } = await call<{ rows: Fb[] }>('/api/admin/feedback');
  if (!rows.length) return '<p class="note">No feedback yet.</p>';
  const open = rows.filter((f) => !f.done).length;
  const rated = rows.filter((f) => f.rating);
  const avg = rated.length ? (rated.reduce((n, f) => n + (f.rating ?? 0), 0) / rated.length).toFixed(1) : '–';
  const byScreen = new Map<string, number>();
  for (const f of rows) byScreen.set(f.screen, (byScreen.get(f.screen) ?? 0) + 1);
  const screens = [...byScreen].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}`).join(' · ');
  return `<p class="note fb-sum">${rows.length} shown · ${open} open · average rating ${avg} (${rated.length} rated) · by screen: ${screens}</p>
    <section class="list">${rows
    .map((f) => `<article class="fb ${f.done ? 'done' : ''}"><header><b>${f.rating ? '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating) : '—'}</b>
      <span class="fb-from">${esc(f.screen)}${f.hero ? ' · ' + esc(HEROES_EN[f.hero]?.name ?? f.hero) : ''}${f.day !== undefined ? ' · day ' + f.day : ''}${f.wins !== undefined ? ' · ' + f.wins + ' wins' : ''} · ${esc(f.lang)} · ${esc(f.device)} · ${esc(f.ver)}</span>
      <time>${when(f.at)}</time><button data-done="${f.id}" data-v="${!f.done}">${f.done ? 'Reopen' : 'Mark done'}</button></header>
      ${f.text ? `<p>${esc(f.text)}</p>` : ''}</article>`)
    .join('')}</section>`;
}

interface ErrGroup {
  id: string; kind: string; msg: string; stack: string; src: string; n: number; today: number; first: number; last: number;
  browsers: number; browsersCapped: boolean; pages: Record<string, number>; screens: Record<string, number>; devices: Record<string, number>; vers: Record<string, number>;
}
const split = (m: Record<string, number>) =>
  Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}`).join(' · ');
/** Client errors (POST /api/errors from our pages), one row per message: how often, how many browsers, where. */
async function errors() {
  const { rows, cap } = await call<{ rows: ErrGroup[]; cap: number }>('/api/admin/errors');
  const head = `<p class="note">Script errors and unhandled promise rejections reported by our pages (the game, the landing page, the wiki, the playtest guide and this page), grouped by message (numbers in a message do not split a group). No player ids are kept, and the page cuts typed text (the name, text fields, the admin token) out before it sends. At most ${cap} groups; Clear removes a fixed one (it comes back if it happens again).</p>`;
  if (!rows.length) return head + '<p class="note">No client errors reported.</p>';
  return `${head}<div class="row"><b>${rows.length} groups · ${rows.reduce((n, g) => n + g.today, 0)} reports today</b><button data-errclear="*">Clear all</button></div>
    <section class="list">${rows
      .map((g) => `<article class="fb er"><header><b>${g.n}×</b>
        <span>${g.today} today · ${g.browsers}${g.browsersCapped ? '+' : ''} browser${g.browsers === 1 ? '' : 's'} · ${esc(g.kind)}</span>
        <time>last ${when(g.last)} · first ${when(g.first)}</time><button data-errclear="${esc(g.id)}">Clear</button></header>
        <p class="er-msg">${esc(g.msg)}</p>
        <p class="note">pages: ${split(g.pages)} · screens: ${split(g.screens)} · devices: ${split(g.devices)} · builds: ${split(g.vers)}</p>
        ${g.stack || g.src ? `<details><summary>Stack</summary><pre>${esc([g.src, g.stack].filter(Boolean).join('\n'))}</pre></details>` : ''}</article>`)
      .join('')}</section>`;
}

interface Wait { id: string; telegram?: string; x?: string; email?: string; wallet?: string; lang: string; src: string; at: number }
async function waitlist() {
  const { rows } = await call<{ rows: Wait[] }>('/api/admin/waitlist');
  return `<div class="row"><b>${rows.length} people</b><button data-csv>Download CSV</button></div>
    <table class="wide"><thead><tr><th>#</th><th>When</th><th>Telegram</th><th>X</th><th>Email</th><th>Wallet</th><th>Lang</th><th>From</th></tr></thead><tbody>${rows
      .map((w, i) => `<tr><td>${rows.length - i}</td><td>${when(w.at)}</td><td>${esc(w.telegram)}</td><td>${esc(w.x)}</td><td>${esc(w.email)}</td><td class="mono">${esc(w.wallet ? w.wallet.slice(0, 4) + '…' + w.wallet.slice(-4) : '')}</td><td>${esc(w.lang)}</td><td>${esc(w.src)}</td></tr>`)
      .join('')}</tbody></table>`;
}

async function runs() {
  const r = await call<{ runs: { runId: string; name: string; hero: string; wins: number; losses: number; finishedAt: number }[]; fights: { id: string; day: number; a: string; b: string; ai: boolean; winner: number; at: number }[] }>('/api/admin/runs');
  return `<section class="grid2"><div class="card"><h2>Recent finished runs</h2><table><thead><tr><th>When</th><th>Player</th><th>Hero</th><th>W–L</th></tr></thead><tbody>${r.runs
    .map((x) => `<tr><td>${when(x.finishedAt)}</td><td>${esc(x.name)}</td><td>${esc(HEROES_EN[x.hero]?.name ?? x.hero)}</td><td>${x.wins}–${x.losses}</td></tr>`)
    .join('')}</tbody></table></div>
    <div class="card"><h2>Recent fights</h2><table><thead><tr><th>When</th><th>Day</th><th>Fight</th><th></th></tr></thead><tbody>${r.fights
      .map((f) => `<tr><td>${when(f.at)}</td><td>${f.day}</td><td>${esc(f.a)} vs ${esc(f.b)}${f.ai ? ' (AI)' : ''}</td><td><a href="/play?replay=${encodeURIComponent(f.id)}" target="_blank">replay</a></td></tr>`)
      .join('')}</tbody></table></div></section>`;
}

async function announce() {
  const a = await fetch('/api/announce').then((r) => r.json()).catch(() => ({ on: false }));
  return `<form class="card ann"><h2>Banner on the game</h2><p class="note">Shown once per player at the top of /play until they close it.</p>
    <label>Thai<input name="th" maxlength="200" value="${esc(a.th ?? '')}"></label>
    <label>English<input name="en" maxlength="200" value="${esc(a.en ?? '')}"></label>
    <label class="check"><input type="checkbox" name="on" ${a.on ? 'checked' : ''}> Show it</label>
    <button>Save</button><span class="ok"></span></form>`;
}

/** test tools (staging and local, TEST_TOOLS=on): make a player able to try every screen at once */
async function test() {
  let pid = '';
  try {
    pid = localStorage.getItem('mochi.pid') ?? '';
  } catch {
    /* private mode */
  }
  return `<form class="card tp"><h2>Test player</h2>
    <p class="note">Gives a player everything to try every screen: all heroes owned with a Hero Book build, full town storages, stardust, tickets, eggs, cosmetics, Seals, supplies, Moonstone, test money, 3 counted Tower climbs, and equipment when the server has it on. Works only on a server with TEST_TOOLS=on (staging and local, never live).</p>
    <label>Player id<input name="pid" maxlength="64" value="${esc(pid)}" placeholder="open /play once in this browser first"></label>
    <p class="note">${pid ? 'Filled in with the player of this browser: after the button, open /play in this browser.' : 'No player in this browser yet: open /play once, then come back.'}</p>
    <button>Make test player</button> <a href="/play/" target="_blank" rel="noopener">Open the game</a><p class="ok"></p></form>`;
}

interface Sponsor {
  key: boolean; on: boolean; off: boolean; broken: boolean; address: string; balance: number | null; each: number; low: boolean;
  codes: { code: string; max: number; used: number }[]; today: number; daily: number; sent: number; total: number;
  grants: { w: string; season: number; code: string; t: number; lamports: number; sig: string; st: string }[];
}
/** Sponsored devnet SOL (routes/sponsor.ts): what is left, who got it, and the off switch. */
async function sponsor() {
  const s = await call<Sponsor>('/api/admin/sponsor');
  const sol = (n: number) => (n / 1e9).toFixed(2);
  const setup = '<p class="note">Set SPONSOR_KEY (a devnet wallet used for nothing else) and SPONSOR_CODES ("code:max wallets") on the server. Players then open /play?chain=1&amp;sponsor=code. docs/ops/SPONSOR.md</p>';
  if (!s.key || !s.codes.length || s.broken) return `<section class="card"><h2>Sponsored test SOL: not set up</h2>${s.broken ? '<p class="err">data/sponsor.json could not be read: nothing is sent.</p>' : ''}${setup}</section>`;
  return `<section class="card"><h2>Sponsored test SOL: ${s.on ? 'on' : 'OFF'}</h2>
    <p>Wallet <span class="mono">${esc(s.address)}</span></p>
    <p><b>${s.balance === null ? 'balance not readable now' : `${sol(s.balance)} SOL left: about ${Math.floor(s.balance / s.each)} players`}</b> · ${s.total} players so far, ${sol(s.sent)} SOL · today ${s.today} of ${s.daily}</p>
    ${s.low ? '<p class="err">Running low: send devnet SOL to this wallet.</p>' : ''}
    <button data-sponsor="${s.on ? '0' : '1'}">${s.on ? 'Turn off' : 'Turn on'}</button></section>
    <table class="wide"><thead><tr><th>Code</th><th>Used</th><th>Max</th></tr></thead><tbody>${s.codes.map((c) => `<tr><td class="mono">${esc(c.code)}</td><td>${c.used}</td><td>${c.max}</td></tr>`).join('')}</tbody></table>
    <table class="wide"><thead><tr><th>When</th><th>Wallet</th><th>Season</th><th>Code</th><th>SOL</th><th>State</th><th></th></tr></thead><tbody>${s.grants
      .map((g) => `<tr><td>${when(g.t)}</td><td class="mono">${esc(g.w.slice(0, 4) + '…' + g.w.slice(-4))}</td><td>${g.season}</td><td>${esc(g.code)}</td><td>${sol(g.lamports)}</td><td>${esc(g.st)}</td><td><a href="https://explorer.solana.com/tx/${encodeURIComponent(g.sig)}?cluster=devnet" target="_blank" rel="noopener">tx</a></td></tr>`)
      .join('')}</tbody></table>`;
}

/** the on-chain season lifecycle: its own module (it brings @solana/web3.js), loaded only when this tab opens.
 *  It reads the chain, not this server: the ADMIN_TOKEN plays no part in it, the wallet's on-chain role does. */
async function seasons() {
  const m = await import('./seasons');
  return m.seasonsTab((html) => {
    if (tab === 'seasons') shell(html);
  });
}

async function show() {
  if (!token) return login();
  try {
    const body = await { overview, retention, economy, v51, feedback, errors, waitlist, runs, announce, test, sponsor, seasons }[tab]();
    shell(body);
    bindTab();
  } catch (e) {
    if ((e as { auth?: boolean }).auth) {
      sessionStorage.removeItem(KEY);
      token = '';
      return login((e as Error).message);
    }
    shell(`<p class="err">${esc((e as Error).message)}</p>`);
  }
}

function bindTab() {
  root.querySelectorAll<HTMLButtonElement>('[data-done]').forEach((b) =>
    b.addEventListener('click', async () => {
      await call('/api/admin/feedback/done', { method: 'POST', body: JSON.stringify({ id: b.dataset.done, done: b.dataset.v === 'true' }) });
      void show();
    }),
  );
  root.querySelectorAll<HTMLButtonElement>('[data-errclear]').forEach((b) =>
    b.addEventListener('click', async () => {
      // "Clear all" asks twice (no dialog): the first click arms the button
      if (b.dataset.errclear === '*' && !b.dataset.armed) {
        b.dataset.armed = '1';
        b.textContent = 'Clear all: click again';
        return;
      }
      await call('/api/admin/errors/clear', { method: 'POST', body: JSON.stringify(b.dataset.errclear === '*' ? { all: true } : { id: b.dataset.errclear }) });
      void show();
    }),
  );
  root.querySelector<HTMLButtonElement>('[data-sponsor]')?.addEventListener('click', async (e) => {
    await call('/api/admin/sponsor', { method: 'POST', body: JSON.stringify({ on: (e.currentTarget as HTMLButtonElement).dataset.sponsor === '1' }) });
    void show();
  });
  root.querySelector('[data-csv]')?.addEventListener('click', async () => {
    const r = await fetch('/api/admin/waitlist.csv', { headers: { authorization: 'Bearer ' + token } });
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `mochi-waitlist-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
  const tp = root.querySelector<HTMLFormElement>('form.tp');
  tp?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = tp.querySelector('.ok')!;
    try {
      const r = await call<{ heroes: number; gear: boolean; market: boolean }>('/api/admin/test-player', { method: 'POST', body: JSON.stringify({ playerId: String(new FormData(tp).get('pid') ?? '').trim() }) });
      out.textContent = `Done ✓ ${r.heroes} heroes${r.gear ? ', equipment' : ''}${r.market ? ', market open' : ''}: reload /play`;
    } catch (err) {
      out.textContent = (err as Error).message;
    }
  });
  const ann = root.querySelector<HTMLFormElement>('form.ann');
  ann?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(ann);
    await call('/api/admin/announce', { method: 'POST', body: JSON.stringify({ th: f.get('th'), en: f.get('en'), on: f.get('on') === 'on' }) });
    ann.querySelector('.ok')!.textContent = 'Saved ✓';
  });
}

void show();
