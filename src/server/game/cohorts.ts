// Retention numbers from the event log (the admin page's Retention tab). Pure: rows in, tables out, no store, no
// clock of its own. Every day here is the GAME day: the calendar day in Bangkok (UTC+7), the same day the free
// ticket, the Tower climb and the day card turn on. A player is "seen" on a day when any event carries their id,
// except the passive ones (a tab hidden or closed can report the day after the visit).
import { FIRST_STEP_IDS, PASSIVE_EVENTS, bkDayNum } from '../../shared/events';
import type { EventRow } from './eventLog';

const DAY = 864e5;
export { bkDayNum };
/** a day number as "YYYY-MM-DD" */
export const dayName = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/** the return days measured: D1 = played again the day after the first day, and so on */
export const RETURN_DAYS = [1, 3, 7, 14] as const;
export type ReturnDay = (typeof RETURN_DAYS)[number];
/** players who came back on that day; null while that day is not over yet (or no player to count) */
export type Back = { back: number; of: number } | null;
export interface CohortRow {
  /** first-seen Bangkok day */
  day: string;
  /** players first seen that day */
  n: number;
  d: Record<ReturnDay, Back>;
}
export interface DayRow {
  day: string;
  /** players seen; of them first seen that day / seen before */
  players: number;
  fresh: number;
  returning: number;
  /** runs started (the server's first fight of a run) and finished, and players who finished one */
  started: number;
  runs: number;
  runners: number;
  /** finished runs per player seen, and per player who finished one (null: nobody) */
  runsPerPlayer: number | null;
  runsPerRunner: number | null;
  /** sessions the browsers counted (session_start) */
  sessions: number;
}
export interface Retention {
  /** the Bangkok day of `now` (not over: it is in the tables, never in a return rate) */
  today: string;
  days: number;
  cohorts: CohortRow[];
  /** all cohorts together: per return day, only the cohorts whose day is over */
  total: { n: number; d: Record<ReturnDay, Back> };
  perDay: DayRow[];
  /** First steps: players first seen in the window, and how many of them reached each step */
  steps: { base: number; rows: { step: string; n: number }[] };
  /** what a returning player did first on a day they came back: collected in town, played (a fight), or neither */
  returnFirst: { collect: number; play: number; other: number };
  /** where sessions ended (the last quit point of each session): all sessions, and each browser's first */
  quits: { where: string; all: number; first: number }[];
  /** the prologue, by each browser's first answer */
  story: { watched: number; skipped: number };
  /**
   * The next run: finished runs in the window, "Play again" taps at the run end and on the town's shortcut, how many
   * of those taps started the same hero and mode at once, and the next-goal cards shown at a run's end, by kind.
   */
  replay: { runEnds: number; end: number; town: number; same: number; goals: { kind: string; n: number }[] };
  /**
   * Casual runs by their rules (sim v23: the 10-win Classic and the 5-win Moon Sprint), in the window: runs started
   * (the browser's run_start), runs ended and how many of those were cleared, the middle run's length in days and in
   * minutes (first fight to the end; a run left overnight counts its whole wait, so read the median), and of the
   * players who ended such a run on a day that is over with its next day, how many were seen on the next day.
   */
  runRules: { rules: 'classic' | 'sprint'; started: number; ended: number; cleared: number; medDays: number | null; medMin: number | null; back: Back }[];
}

export interface RetentionOpts {
  /** Bangkok days in the tables, today included */
  days: number;
  /** when the server first knew a player (a town or profile record), if it did: a player known before the window is not new in it */
  born?: (playerId: string) => number | undefined;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function retention(evs: EventRow[], now: number, opts: RetentionOpts): Retention {
  const today = bkDayNum(now);
  const days = Math.max(1, Math.floor(opts.days));
  const start = today - days + 1;
  const inWindow = (d: number) => d >= start && d <= today;

  // who was seen on which day
  const seen = new Map<string, Set<number>>();
  const first = new Map<string, number>();
  for (const e of evs) {
    if (!e.p || typeof e.t !== 'number' || PASSIVE_EVENTS.includes(e.e)) continue;
    const d = bkDayNum(e.t);
    let s = seen.get(e.p);
    if (!s) seen.set(e.p, (s = new Set()));
    s.add(d);
    const f = first.get(e.p);
    if (f === undefined || d < f) first.set(e.p, d);
  }
  // the server's own record wins when it is older than the log read (old files rotate away; the window is short)
  if (opts.born)
    for (const [p, f] of first) {
      const b = opts.born(p);
      if (typeof b === 'number' && Number.isFinite(b) && bkDayNum(b) < f) first.set(p, bkDayNum(b));
    }

  // cohorts by first-seen day
  const cohorts: CohortRow[] = [];
  const total = { n: 0, d: Object.fromEntries(RETURN_DAYS.map((k) => [k, { back: 0, of: 0 }])) as Record<ReturnDay, { back: number; of: number }> };
  const members = new Map<number, string[]>();
  for (const [p, f] of first) if (inWindow(f)) members.set(f, [...(members.get(f) ?? []), p]);
  for (let d = start; d <= today; d++) {
    const ps = members.get(d) ?? [];
    const row: CohortRow = { day: dayName(d), n: ps.length, d: { 1: null, 3: null, 7: null, 14: null } };
    for (const k of RETURN_DAYS) {
      if (d + k >= today || !ps.length) continue; // that day is not over yet
      const back = ps.filter((p) => seen.get(p)!.has(d + k)).length;
      row.d[k] = { back, of: ps.length };
      total.d[k].back += back;
      total.d[k].of += ps.length;
    }
    total.n += ps.length;
    cohorts.push(row);
  }

  // per day: players, runs, sessions
  const perDay: DayRow[] = [];
  const byDay = new Map<number, EventRow[]>();
  for (const e of evs) {
    if (typeof e.t !== 'number') continue;
    const d = bkDayNum(e.t);
    if (!inWindow(d)) continue;
    let list = byDay.get(d);
    if (!list) byDay.set(d, (list = []));
    list.push(e);
  }
  for (let d = start; d <= today; d++) {
    const es = byDay.get(d) ?? [];
    const players = [...seen].filter(([, s]) => s.has(d)).map(([p]) => p);
    const fresh = players.filter((p) => first.get(p) === d).length;
    const ends = es.filter((e) => e.e === 'run_end');
    const runners = new Set(ends.map((e) => e.p).filter(Boolean)).size;
    perDay.push({
      day: dayName(d), players: players.length, fresh, returning: players.length - fresh,
      started: es.filter((e) => e.e === 'fight' && e.day === 1).length,
      runs: ends.length, runners,
      runsPerPlayer: players.length ? round2(ends.length / players.length) : null,
      runsPerRunner: runners ? round2(ends.length / runners) : null,
      sessions: es.filter((e) => e.e === 'session_start').length,
    });
  }

  // First steps: of the players first seen in the window
  const fresh = new Set([...first].filter(([, f]) => inWindow(f)).map(([p]) => p));
  const reached = new Map<string, Set<string>>();
  for (const e of evs) {
    if (e.e !== 'first_step' || !e.p || !fresh.has(e.p) || typeof e.step !== 'string') continue;
    let s = reached.get(e.step);
    if (!s) reached.set(e.step, (s = new Set()));
    s.add(e.p);
  }
  const steps = { base: fresh.size, rows: FIRST_STEP_IDS.map((step) => ({ step, n: reached.get(step)?.size ?? 0 })) };

  // a day a player came back: the town first, or a fight first?
  const returnFirst = { collect: 0, play: 0, other: 0 };
  const firstAct = new Map<string, 'collect' | 'play'>();
  for (const e of [...evs].sort((a, b) => a.t - b.t)) {
    if (!e.p || (e.e !== 'town_collect' && e.e !== 'fight')) continue;
    const d = bkDayNum(e.t);
    if (!inWindow(d) || first.get(e.p) === d) continue;
    const key = `${e.p}|${d}`;
    if (!firstAct.has(key)) firstAct.set(key, e.e === 'fight' ? 'play' : 'collect');
  }
  for (const [p, s] of seen)
    for (const d of s) {
      if (!inWindow(d) || first.get(p) === d) continue;
      returnFirst[firstAct.get(`${p}|${d}`) ?? 'other']++;
    }

  // quit points: the last one of each session (a browser may report a session's quit point more than once)
  const lastQuit = new Map<string, EventRow>();
  for (const e of evs) {
    if (e.e !== 'quit' || typeof e.t !== 'number' || !inWindow(bkDayNum(e.t))) continue;
    // the session count is the browser's (its visitor id): one player on two devices has two "session 1"
    const who = e.v ?? e.p;
    if (!who) continue;
    const key = `${who}|${Number(e.session_n) || 0}`;
    const cur = lastQuit.get(key);
    if (!cur || e.t >= cur.t) lastQuit.set(key, e);
  }
  const where = new Map<string, { all: number; first: number }>();
  for (const e of lastQuit.values()) {
    const day = Number(e.run_day) || 0;
    const key = `${typeof e.screen === 'string' && e.screen ? e.screen : 'game'}${day ? ` · run day ${day}` : ''}`;
    const w = where.get(key) ?? { all: 0, first: 0 };
    w.all++;
    if (Number(e.session_n) === 1) w.first++;
    where.set(key, w);
  }
  const quits = [...where].map(([k, w]) => ({ where: k, ...w })).sort((a, b) => b.all - a.all || (a.where < b.where ? -1 : 1));

  // the prologue: each player's first answer
  const story = { watched: 0, skipped: 0 };
  const answered = new Set<string>();
  for (const e of [...evs].sort((a, b) => a.t - b.t)) {
    if (e.e !== 'story' || e.src !== 'prologue') continue;
    const who = e.v ?? e.p; // the start card is shown once per browser
    if (!who || answered.has(who) || !inWindow(bkDayNum(e.t))) continue;
    answered.add(who);
    story[e.action === 'watched' ? 'watched' : 'skipped']++;
  }

  // the next run: "Play again" taps and the next-goal cards
  const replay = { runEnds: 0, end: 0, town: 0, same: 0, goals: [] as { kind: string; n: number }[] };
  const goalN = new Map<string, number>();
  for (const e of evs) {
    if (typeof e.t !== 'number' || !inWindow(bkDayNum(e.t))) continue;
    if (e.e === 'run_end') replay.runEnds++;
    else if (e.e === 'replay_tap') {
      replay[e.src === 'town' ? 'town' : 'end']++;
      if (Number(e.same) === 1) replay.same++;
    } else if (e.e === 'next_goal_shown' && typeof e.kind === 'string' && e.kind) goalN.set(e.kind, (goalN.get(e.kind) ?? 0) + 1);
  }
  replay.goals = [...goalN].map(([kind, n]) => ({ kind, n })).sort((a, b) => b.n - a.n || (a.kind < b.kind ? -1 : 1));

  // Casual runs by their rules
  const median = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const runRules = (['classic', 'sprint'] as const).map((rules) => {
    const mine = (e: EventRow) => typeof e.t === 'number' && inWindow(bkDayNum(e.t)) && e.mode !== 'ranked' && (e.rules === 'sprint' ? 'sprint' : 'classic') === rules;
    const ends = evs.filter((e) => e.e === 'run_end' && mine(e));
    const num = (k: 'days' | 'secs') => ends.map((e) => Number(e[k])).filter((x) => Number.isFinite(x) && x > 0);
    const medSecs = median(num('secs'));
    // one count per player and day: back the day after a day they ended such a run on
    const pd = new Set(ends.filter((e) => e.p && bkDayNum(e.t as number) + 1 < today).map((e) => `${e.p}|${bkDayNum(e.t as number)}`));
    const back = [...pd].filter((k) => { const [p, d] = k.split('|'); return seen.get(p)?.has(Number(d) + 1); }).length;
    return {
      rules, started: evs.filter((e) => e.e === 'run_start' && mine(e)).length, ended: ends.length, cleared: ends.filter((e) => e.won === true).length,
      medDays: median(num('days')), medMin: medSecs === null ? null : round2(medSecs / 60), back: pd.size ? { back, of: pd.size } : null,
    };
  });

  const totalOut = { n: total.n, d: Object.fromEntries(RETURN_DAYS.map((k) => [k, total.d[k].of ? total.d[k] : null])) as Record<ReturnDay, Back> };
  return { today: dayName(today), days, cohorts, total: totalOut, perDay, steps, returnFirst, quits, story, replay, runRules };
}

/** the UTC days whose files cover the Bangkok days of the window (one more at the front: Bangkok is ahead of UTC) */
export function utcDaysFor(now: number, days: number): string[] {
  const out: string[] = [];
  const start = bkDayNum(now) - Math.max(1, Math.floor(days)) + 1;
  for (let d = start - 1; d <= Math.floor(now / DAY); d++) out.push(dayName(d));
  return out;
}
