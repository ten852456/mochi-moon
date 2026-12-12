// Retention telemetry: (1) every event name the client sends is on the server's allowlist (shared/events.ts), and the
// First steps ids match the admin funnel; (2) the cohort math counts GAME days (Bangkok, UTC+7), checked with events
// on both sides of a UTC midnight that is not a Bangkok midnight, and the other way round; (3) the event log keeps
// its daily budgets and drops old files; (4) the server's own handlers write what the admin page reads.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLIENT_EVENTS, EVENT_PROPS, FIRST_STEP_IDS, PASSIVE_EVENTS, bkDayNum, isClientEvent } from '../src/shared/events';
import { RETURN_DAYS, dayName, retention, utcDaysFor } from '../src/server/game/cohorts';
import { EVENT_LOG_DEFAULTS, createEventLog, type EventRow } from '../src/server/game/eventLog';
import { bkDay } from '../src/sim/farm';

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (ok) return;
  fails++;
  console.error(`FAIL ${name}`, detail);
};

// ---------- 1. the allowlist ----------
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === 'public' ? [] : files(p)) : /\.ts$/.test(n) ? [p] : [];
  });
}
const sent = new Map<string, string[]>();
let calls = 0;
for (const f of files('src/web')) {
  if (f.replace(/\\/g, '/').endsWith('app/track.ts')) continue; // the definition itself
  const text = readFileSync(f, 'utf8');
  // every call of track(…): the name must be a plain string, so this check (and a reader) can see it
  for (const m of text.matchAll(/(?<![\w.$])track\(\s*([^,)]*)/g)) {
    calls++;
    const lit = /^'([^']+)'$|^"([^"]+)"$/.exec(m[1].trim());
    const line = text.slice(0, m.index).split('\n').length;
    if (!lit) {
      check(`${f}:${line}: track() is called with a plain string name`, false, m[0]);
      continue;
    }
    const name = lit[1] ?? lit[2];
    sent.set(name, [...(sent.get(name) ?? []), `${f}:${line}`]);
  }
}
check('the scan found the client track() calls', calls >= 12, calls);
for (const [name, at] of sent) check(`client event "${name}" is on the allowlist (else the server drops it)`, isClientEvent(name), at.join(', '));
for (const must of ['shop_undo', 'run_start', 'session_start', 'first_step', 'story', 'today_tap', 'quit', 'share_card', 'game_open', 'tutorial_start', 'tutorial_done', 'replay_tap', 'next_goal_shown', 'defense_card', 'goal_tap', 'welcome_back'])
  check(`the client sends "${must}"`, sent.has(must));
check('no event name twice on the allowlist', new Set(CLIENT_EVENTS).size === CLIENT_EVENTS.length);
check('no field twice', new Set(EVENT_PROPS).size === EVENT_PROPS.length);
check('names and fields survive the server cleaning (word characters, 24 at most)', [...CLIENT_EVENTS, ...EVENT_PROPS, ...FIRST_STEP_IDS].every((x) => /^[\w.-]{1,24}$/.test(x)));
{
  // the First steps card's ids, in the card's order, are the funnel's steps
  const src = readFileSync('src/web/features/tutorial/firstSteps.ts', 'utf8');
  const list = src.slice(src.indexOf('const STEPS: StepDef[] = ['), src.indexOf('function doneSet'));
  const ids = [...list.matchAll(/^\s*(?:\{ )?id: '(\w+)'/gm)].map((m) => m[1]);
  assert.deepEqual(ids, [...FIRST_STEP_IDS], 'First steps ids match shared/events.ts FIRST_STEP_IDS');
  // the Today card's buttons all name their row
  const hud = readFileSync('src/web/features/town/townHud.ts', 'utf8');
  const rows = [...hud.matchAll(/\bact\('(\w+)', '/g)].map((m) => m[1]);
  check('every Today button names its row', rows.length >= 6 && rows.every((r) => /^[\w.-]{1,24}$/.test(r)), rows);
}

// ---------- 2. cohorts by game day ----------
const T = (iso: string) => Date.parse(iso);
check('the game day is the Bangkok day (same as the farm)', dayName(bkDayNum(T('2026-12-01T17:30:00Z'))) === '2026-12-02' && bkDay(T('2026-12-01T17:30:00Z')) === '2026-12-02' && dayName(bkDayNum(T('2026-12-01T16:59:59Z'))) === '2026-12-01');
{
  const ev = (e: string, p: string, iso: string, more: Record<string, unknown> = {}): EventRow => ({ e, t: T(iso), p, ...more });
  const evs: EventRow[] = [
    // A: 23:30 and 00:30 Bangkok, one UTC day (Dec 1). By UTC days that is one day; by game days it is D1.
    ev('game_open', 'A', '2026-12-01T16:30:00Z'),
    ev('fight', 'A', '2026-12-01T17:30:00Z', { day: 1 }),
    // B: 01:00 and 23:00 Bangkok on Dec 2, two UTC days (Dec 1 and Dec 2). By UTC days that is D1; by game days it is not.
    ev('game_open', 'B', '2026-12-01T18:00:00Z'),
    ev('town_collect', 'B', '2026-12-02T16:00:00Z'),
    // C: first seen Dec 1 (Bangkok), back on Dec 4 (D3) and Dec 8 (D7); only a hidden tab on Dec 2 (not a day played)
    ev('game_open', 'C', '2026-12-01T05:00:00Z'),
    ev('quit', 'C', '2026-12-02T05:00:00Z', { screen: 'town', session_n: 1 }),
    ev('perf_summary', 'C', '2026-12-02T05:00:01Z'),
    ev('town_collect', 'C', '2026-12-04T05:00:00Z'),
    ev('fight', 'C', '2026-12-04T05:10:00Z', { day: 1 }),
    ev('run_end', 'C', '2026-12-04T05:30:00Z'),
    ev('run_end', 'C', '2026-12-04T05:50:00Z'),
    ev('fight', 'C', '2026-12-08T05:00:00Z', { day: 2 }),
    // D: first seen Dec 2 (Bangkok), back on Dec 16 (D14)
    ev('session_start', 'D', '2026-12-02T03:00:00Z', { session_n: 1 }),
    ev('first_step', 'D', '2026-12-02T03:01:00Z', { step: 'repair' }),
    ev('first_step', 'D', '2026-12-02T03:02:00Z', { step: 'work' }),
    ev('first_step', 'D', '2026-12-02T03:02:30Z', { step: 'repair' }), // a second browser: still one player
    ev('story', 'D', '2026-12-02T03:00:30Z', { action: 'skipped', panel: 2, src: 'prologue' }),
    ev('story', 'D', '2026-12-02T03:05:00Z', { action: 'watched', panel: 8, src: 'prologue' }), // a replay: the first answer counts
    ev('quit', 'D', '2026-12-02T03:10:00Z', { screen: 'shop', run_day: 2, session_n: 1 }),
    ev('quit', 'D', '2026-12-02T03:40:00Z', { screen: 'town', run_day: 0, session_n: 1 }), // the same session, later: this one counts
    ev('session_start', 'D', '2026-12-16T03:00:00Z', { session_n: 2, days_since_last: 14 }),
    ev('quit', 'D', '2026-12-16T03:20:00Z', { screen: 'shop', run_day: 3, session_n: 2 }),
    // D on a second device (another visitor id) the same morning: its own session 1, ending on the fight screen
    { ...ev('quit', 'D', '2026-12-02T03:15:00Z', { screen: 'fight', run_day: 1, session_n: 1 }), v: 'visitor-phone-2' },
    // E: the server knew this player long before the window: seen, never new
    ev('fight', 'E', '2026-12-02T04:00:00Z', { day: 1 }),
    ev('fight', 'E', '2026-12-03T04:00:00Z', { day: 1 }),
    // no player id: never a player
    { e: 'landing_view', t: T('2026-12-02T04:00:00Z'), v: 'visitor-1' },
  ];
  const now = T('2026-12-17T05:00:00Z'); // Dec 17 noon in Bangkok: Dec 16 is over, Dec 17 is not
  const r = retention(evs, now, { days: 20, born: (p) => (p === 'E' ? T('2026-10-01T00:00:00Z') : undefined) });
  const cohort = (day: string) => r.cohorts.find((c) => c.day === day)!;
  check('today is the Bangkok day', r.today === '2026-12-17' && r.cohorts.length === 20 && r.cohorts[0].day === '2026-11-28' && r.cohorts.at(-1)!.day === '2026-12-17');
  check('Dec 1 cohort: A and C', cohort('2026-12-01').n === 2, cohort('2026-12-01'));
  check('Dec 2 cohort: B and D (E was known before, the visitor has no player id)', cohort('2026-12-02').n === 2, cohort('2026-12-02'));
  assert.deepEqual(cohort('2026-12-01').d, { 1: { back: 1, of: 2 }, 3: { back: 1, of: 2 }, 7: { back: 1, of: 2 }, 14: { back: 0, of: 2 } }, 'Dec 1: A is D1 across the Bangkok midnight inside one UTC day; C is D3 and D7; a hidden tab is not a day played');
  assert.deepEqual(cohort('2026-12-02').d, { 1: { back: 0, of: 2 }, 3: { back: 0, of: 2 }, 7: { back: 0, of: 2 }, 14: { back: 1, of: 2 } }, 'Dec 2: B stayed inside one Bangkok day across the UTC midnight (no D1); D is D14');
  assert.deepEqual(r.total, { n: 4, d: { 1: { back: 1, of: 4 }, 3: { back: 1, of: 4 }, 7: { back: 1, of: 4 }, 14: { back: 1, of: 4 } } });
  // a day that is not over is never a rate
  const early = retention(evs, T('2026-12-02T18:00:00Z'), { days: 5 }); // Dec 3 01:00 Bangkok
  check('D1 of the Dec 2 cohort is open while Dec 3 is not over', early.cohorts.find((c) => c.day === '2026-12-02')!.d[1] === null && early.cohorts.find((c) => c.day === '2026-12-01')!.d[1]?.back === 1, early.cohorts);
  check('D3 not due: no rate, and the total says none', early.total.d[3] === null && early.total.d[1]?.of === 2, early.total);
  // per day
  const day = (d: string) => r.perDay.find((x) => x.day === d)!;
  assert.deepEqual(day('2026-12-04'), { day: '2026-12-04', players: 1, fresh: 0, returning: 1, started: 1, runs: 2, runners: 1, runsPerPlayer: 2, runsPerRunner: 2, sessions: 0 });
  check('Dec 2: A, B, D, E seen (C only hid a tab); B and D new', day('2026-12-02').players === 4 && day('2026-12-02').fresh === 2 && day('2026-12-02').returning === 2 && day('2026-12-02').sessions === 1 && day('2026-12-02').started === 2, day('2026-12-02'));
  check('a day with nobody: no rate', day('2026-12-10').players === 0 && day('2026-12-10').runsPerPlayer === null);
  // First steps, of new players only
  assert.deepEqual(r.steps, { base: 4, rows: [{ step: 'repair', n: 1 }, { step: 'work', n: 1 }, ...FIRST_STEP_IDS.slice(2).map((step) => ({ step, n: 0 }))] });
  // days back: A (Dec 2: a fight first), C (Dec 4: collect first; Dec 8: fight), D (Dec 16: neither), E (Dec 2 and 3: E is never new, so both are days back: fights)
  assert.deepEqual(r.returnFirst, { collect: 1, play: 4, other: 1 });
  // quit points: the last of each session
  assert.deepEqual(r.quits, [{ where: 'town', all: 2, first: 2 }, { where: 'fight · run day 1', all: 1, first: 1 }, { where: 'shop · run day 3', all: 1, first: 0 }], 'quit points: the last of each browser session');
  assert.deepEqual(r.story, { watched: 0, skipped: 1 });
  {
    // the next run: taps by place, how many were "the same again", goal cards by kind (most shown first)
    const more: EventRow[] = [
      ev('run_end', 'D', '2026-12-02T03:20:00Z'), ev('run_end', 'D', '2026-12-02T03:50:00Z'),
      ev('replay_tap', 'D', '2026-12-02T03:21:00Z', { src: 'end', same: 1, mode: 'casual' }),
      ev('replay_tap', 'D', '2026-12-02T03:51:00Z', { src: 'end', same: 0, mode: 'ranked' }),
      ev('replay_tap', 'D', '2026-12-02T09:00:00Z', { src: 'town', same: 1, mode: 'casual' }),
      ev('next_goal_shown', 'D', '2026-12-02T03:20:05Z', { kind: 'crown' }), ev('next_goal_shown', 'D', '2026-12-02T03:50:05Z', { kind: 'crown' }),
      ev('next_goal_shown', 'D', '2026-12-02T09:30:00Z', { kind: 'seal' }),
    ];
    const base = r.replay.runEnds;
    const rr = retention([...evs, ...more], now, { days: 20 }).replay;
    check('replay: taps at the run end and in town, the same-again count, goals by kind', rr.runEnds === base + 2 && rr.end === 2 && rr.town === 1 && rr.same === 2 && JSON.stringify(rr.goals) === JSON.stringify([{ kind: 'crown', n: 2 }, { kind: 'seal', n: 1 }]), rr);
    check('replay: nothing sent = zeros and no goals', r.replay.end === 0 && r.replay.town === 0 && r.replay.same === 0 && r.replay.goals.length === 0, r.replay);
  }
  check('passive events are named', PASSIVE_EVENTS.includes('quit') && PASSIVE_EVENTS.includes('perf_summary'));
  check('return days', RETURN_DAYS.join() === '1,3,7,14');
  // the files to read: the Bangkok window starts 7 hours before its first UTC day
  assert.deepEqual(utcDaysFor(T('2026-12-17T05:00:00Z'), 2), ['2026-12-15', '2026-12-16', '2026-12-17']);
  assert.deepEqual(utcDaysFor(T('2026-12-17T18:00:00Z'), 1), ['2026-12-17']); // Dec 18 01:00 Bangkok: the game day began at 17:00 UTC on Dec 17
}

// ---------- 2b. Casual runs by their rules (sim v23: Classic and Moon Sprint) ----------
{
  const ev = (e: string, p: string, iso: string, more: Record<string, unknown> = {}): EventRow => ({ e, t: T(iso), p, ...more });
  const evs: EventRow[] = [
    ev('run_start', 'S1', '2026-12-10T03:00:00Z', { mode: 'casual', rules: 'sprint' }),
    ev('run_end', 'S1', '2026-12-10T03:14:00Z', { mode: 'casual', rules: 'sprint', won: true, days: 6, secs: 780 }),
    ev('run_start', 'S1', '2026-12-10T03:20:00Z', { mode: 'casual', rules: 'sprint' }),
    ev('run_end', 'S1', '2026-12-10T03:36:00Z', { mode: 'casual', rules: 'sprint', won: false, days: 8, secs: 900 }),
    ev('game_open', 'S1', '2026-12-11T03:00:00Z'), // back the next day
    ev('run_start', 'S2', '2026-12-10T05:00:00Z', { mode: 'casual', rules: 'sprint' }), // started, never ended, not seen again
    ev('run_start', 'C1', '2026-12-10T03:00:00Z', { mode: 'casual', rules: 'classic' }),
    ev('run_end', 'C1', '2026-12-10T03:30:00Z', { mode: 'casual', rules: 'classic', won: false, days: 13, secs: 1560 }),
    ev('run_end', 'C2', '2026-12-10T04:00:00Z', { mode: 'casual', won: true, days: 12 }), // a row from before the rules were logged: Classic
    ev('run_start', 'R1', '2026-12-10T03:00:00Z', { mode: 'ranked', rules: 'classic' }),
    ev('run_end', 'R1', '2026-12-10T03:30:00Z', { mode: 'ranked', rules: 'classic', won: true, days: 11, secs: 1500 }), // Ranked is not in this table
    ev('run_end', 'S3', '2026-12-12T03:30:00Z', { mode: 'casual', rules: 'sprint', won: true, days: 5, secs: 600 }), // today: its next day is not over
  ];
  const r = retention(evs, T('2026-12-12T05:00:00Z'), { days: 7 });
  const [c, s] = r.runRules;
  check('runs by rules: one row for Classic and one for Sprint', r.runRules.length === 2 && c.rules === 'classic' && s.rules === 'sprint');
  check('Sprint: 3 started, 3 ended, 2 cleared, the middle run 6 days and 13 minutes', s.started === 3 && s.ended === 3 && s.cleared === 2 && s.medDays === 6 && s.medMin === 13, s);
  check('Sprint: of the players who ended one on a day whose next day is over, 1 of 1 came back', s.back?.back === 1 && s.back.of === 1, s.back);
  check('Classic: Casual only (no Ranked run), a row with no rules is Classic, nobody came back', c.started === 1 && c.ended === 2 && c.cleared === 1 && c.medDays === 12.5 && c.medMin === 26 && c.back?.back === 0 && c.back.of === 2, c);
}

// ---------- 3. the event log: budgets and rotation ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'mochi-evlog-'));
  const now = T('2026-12-10T12:00:00Z');
  for (const d of ['2026-12-01', '2026-12-07', '2026-12-08', '2026-12-09']) writeFileSync(join(dir, d + '.ndjson'), JSON.stringify({ e: 'fight', t: T(d + 'T01:00:00Z') }) + '\n');
  writeFileSync(join(dir, 'notes.txt'), 'not an event file');
  const row = (e: string): EventRow => ({ e, t: now, p: 'player-1' });
  const size = Buffer.byteLength(JSON.stringify(row('game_open')) + '\n');
  const log = createEventLog(dir, { clientDayBytes: size * 3, serverDayBytes: Buffer.byteLength(JSON.stringify(row('fight')) + '\n') * 2, keepDays: 3, warnBytes: 1e9 }, isClientEvent, () => {});
  check('3 browser rows fit the budget, the 4th and 5th are dropped', [1, 2, 3, 4, 5].map(() => log.log(row('game_open'), 'client')).join() === 'true,true,true,false,false');
  check('the server budget is its own: server rows still land', log.log(row('fight')) && log.log(row('fight')) && !log.log(row('fight')));
  check('files older than keepDays are gone, the rest and other files stay', readdirSync(dir).sort().join() === '2026-12-08.ndjson,2026-12-09.ndjson,2026-12-10.ndjson,notes.txt', readdirSync(dir));
  const u = log.usage(now);
  check('usage: bytes per source, drops counted', u.today.client === size * 3 && u.today.dropped.client === 2 && u.today.dropped.server === 1 && u.files === 3 && u.oldest === '2026-12-08', u);
  check('read gives the rows back', log.read(['2026-12-10']).length === 5 && log.read(['2026-12-10', '2026-12-09', '2026-11-01']).length === 6);
  // a restart measures what the day already holds, so the budget is per day, not per process
  const warned: string[] = [];
  const again = createEventLog(dir, { clientDayBytes: size * 3, serverDayBytes: 1e6, keepDays: 3, warnBytes: 100 }, isClientEvent, (m) => warned.push(m));
  check('after a restart the day is still full for the browser, open for the server', !again.log(row('game_open'), 'client') && again.log(row('fight')));
  // the next day starts empty, and rotation runs again
  const next = { ...row('game_open'), t: now + 864e5 };
  check('a new day has a new budget', again.log(next, 'client') && !existsSync(join(dir, '2026-12-08.ndjson')) && existsSync(join(dir, '2026-12-09.ndjson')));
  check('past warnBytes the log says so (once per day) and usage flags it', warned.filter((m) => /day files/.test(m)).length === 2 && again.usage(now + 864e5).big, warned);
  // the default: budgets on, nothing ever deleted (rotation is the owner's switch)
  check('defaults: 8 MB / 24 MB a day, no deletion, warn at 200 MB', EVENT_LOG_DEFAULTS.keepDays === 0 && EVENT_LOG_DEFAULTS.clientDayBytes === 8 * 1048576 && EVENT_LOG_DEFAULTS.serverDayBytes === 24 * 1048576 && EVENT_LOG_DEFAULTS.warnBytes === 200 * 1048576);
  const keepDir = mkdtempSync(join(tmpdir(), 'mochi-evlog-'));
  writeFileSync(join(keepDir, '2020-01-01.ndjson'), '{"e":"fight","t":1}\n');
  const keep = createEventLog(keepDir);
  check('keepDays 0 never deletes', keep.log(row('fight')) && keep.prune(now).length === 0 && existsSync(join(keepDir, '2020-01-01.ndjson')) && !keep.usage(now).big);
}

// ---------- 4. the server's handlers ----------
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'mochi-retention-'));
{
  const site = await import('../src/server/routes/site');
  const farm = await import('../src/server/routes/farm');
  const F = await import('../src/sim/farm');
  const eventsDir = join(process.env.DATA_DIR!, 'events');
  const rows = () => readdirSync(eventsDir).flatMap((f) => readFileSync(join(eventsDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as EventRow));
  const pid = 'retention-player-1';
  // every allowed name is kept, anything else is not; fields are cleaned
  const res = site.handleEvents({ v: 'visitor-abc123', p: pid, events: [...CLIENT_EVENTS.map((e) => ({ e })), { e: 'fight' }, { e: 'town_collect' }, { e: 'nope' }] }, '10.0.0.1');
  check('every allowlisted name is kept, server names and unknown ones are dropped', (res.json as { ok: number }).ok === CLIENT_EVENTS.length, res.json);
  site.handleEvents({ v: 'visitor-abc123', p: pid, events: [{ e: 'session_start', session_n: 123456, days_since_last: 3.4, bogus: 'x' }, { e: 'quit', screen: 'shop<script>', run_day: -5 }, { e: 'run_start', hero: 'knight', mode: 'ranked', rules: 'sprint<b>' }, { e: 'first_step', step: 'repair' }, { e: 'story', action: 'skipped', panel: 2, src: 'prologue' }, { e: 'today_tap', row: 'collect' }, { e: 'replay_tap', src: 'end', same: 1, mode: 'casual' }, { e: 'next_goal_shown', kind: 'crown' }] }, '10.0.0.1');
  const got = rows();
  const one = (e: string) => got.filter((x) => x.e === e).at(-1)!;
  check('session_start: numbers are rounded and capped, unknown fields are dropped', one('session_start').session_n === 99_999 && one('session_start').days_since_last === 3 && !('bogus' in one('session_start')), one('session_start'));
  check('quit: text is cleaned, a negative number is 0', one('quit').screen === 'shopscript' && one('quit').run_day === 0, one('quit'));
  check('run_start carries the mode and the run rules (cleaned like any word)', one('run_start').mode === 'ranked' && one('run_start').hero === 'knight' && one('run_start').rules === 'sprintb', one('run_start'));
  check('first_step, story and today_tap keep their fields', one('first_step').step === 'repair' && one('story').action === 'skipped' && one('story').panel === 2 && one('today_tap').row === 'collect');
  check('replay_tap and next_goal_shown keep their fields', one('replay_tap').src === 'end' && one('replay_tap').same === 1 && one('replay_tap').mode === 'casual' && one('next_goal_shown').kind === 'crown', [one('replay_tap'), one('next_goal_shown')]);
  site.handleEvents({ v: 'visitor-abc123', p: pid, events: [{ e: 'defense_card', act: 'show', wins: 4, losses: 1 }, { e: 'defense_seen', wins: 9, losses: 9 }] }, '10.0.0.1');
  check('defense_card keeps act, wins and losses; a server name (defense_seen) cannot come from a browser', rows().filter((x) => x.e === 'defense_card').at(-1)?.act === 'show' && rows().filter((x) => x.e === 'defense_card').at(-1)?.wins === 4 && rows().filter((x) => x.e === 'defense_card').at(-1)?.losses === 1 && !rows().some((x) => x.e === 'defense_seen'));
  check('no server event name came in from the browser', !got.some((x) => x.e === 'fight' || x.e === 'town_collect'));

  // the town: the server says what happened
  const post = (ops: unknown[]) => farm.handleFarmOps({ playerId: pid, ops }, '10.0.0.1');
  let r = post([{ op: 'upgrade', b: 'lumber' }]);
  check('repair: 200', r.status === 200, r.json);
  check('town_upgrade names the building and its new level', one2('town_upgrade')?.building === 'lumber' && one2('town_upgrade')?.level === F.RUIN_LV + 1 && one2('town_upgrade')?.p === pid, one2('town_upgrade'));
  // nobody works yet: the collect brings nothing in
  check('an empty collect is not an event', post([{ op: 'collect' }]).status === 200 && !rows().some((x) => x.e === 'town_collect'));
  check('send: 200', post([{ op: 'send', b: 'lumber', hero: F.STARTERS[0] }]).status === 200);
  r = post([{ op: 'upgrade', b: 'lumber' }, { op: 'upgrade', b: 'lumber' }, { op: 'upgrade', b: 'lumber' }, { op: 'upgrade', b: 'lumber' }, { op: 'upgrade', b: 'lumber' }, { op: 'upgrade', b: 'lumber' }]);
  check('a refused batch says nothing', r.status === 409 && rows().filter((x) => x.e === 'town_upgrade').length === 1, r.json);
  function one2(e: string) {
    return rows().filter((x) => x.e === e).at(-1);
  }

  // a player whose history is older than the window read: seen today, but not new today
  writeFileSync(join(eventsDir, '2026-10-01.ndjson'), JSON.stringify({ e: 'game_open', t: T('2026-10-01T05:00:00Z'), p: 'old-player-1' }) + String.fromCharCode(10));
  site.handleEvents({ v: 'visitor-old123', p: 'old-player-1', events: [{ e: 'game_open' }] }, '10.0.0.2');
  // the admin answer
  const a = site.adminRetention(new URLSearchParams({ days: '7' })).json as { cohorts: { n: number }[]; perDay: unknown[]; steps: { base: number; rows: { step: string; n: number }[] }; log: { files: number; today: { client: number; server: number } }; total: { n: number } };
  check('admin retention: this player is today\'s cohort, reached "repair", and the log reports its size', a.cohorts.length === 7 && a.total.n === 1 && (a.perDay.at(-1) as { players: number; returning: number }).players === 2 && (a.perDay.at(-1) as { returning: number }).returning === 1 && a.steps.base === 1 && a.steps.rows[0].n === 1 && a.log.files >= 1 && a.log.today.client > 0 && a.log.today.server > 0, a);
  const o = site.adminOverview(new URLSearchParams({ days: '14' })).json as { retentionD1: { cohort: number; back: number } };
  check('admin overview still answers D1', o.retentionD1.cohort === 0 && o.retentionD1.back === 0, o.retentionD1);
}

if (fails) {
  console.error(`retention: ${fails} check(s) failed`);
  process.exit(1);
}
console.log(`retention: ${sent.size} client event names on the allowlist, cohorts by game day, the event log's budgets and rotation hold`);
