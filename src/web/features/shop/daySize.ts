/**
 * A run in day-sized pieces: every day is one shop and one fight, and the run waits in the town between days.
 * This file says so wherever a run is open ("Day 4 · 3/10 wins · one fight, about 2 min") and measures how long
 * this player's own days take, in the browser only (nothing is sent, nothing enters the run or a fight).
 *
 * A day's time = the seconds spent on that day's screens (shop, relic, last chance, mark, the fight) while the tab
 * is visible and the player is there (an input in the last IDLE_S seconds, or a fight playing). It is closed when the
 * fight's result is on screen. The estimate is the median of the last few days, in whole minutes.
 * Display only: the sim never reads it (no clock in src/sim).
 */
import { L } from '../../../shared/i18n';
import { RULES, type RulesId } from '../../../sim/rules';
import { WIN_TARGET } from '../../../sim/run';

/** minutes said before this browser has measured a day (e2e-day.mjs, 2026-12-07: a scripted day 1 with no thinking time took 42 to 51 s on this clock, its fight 11 s at 1x; a person choosing cards takes longer) */
export const DEFAULT_DAY_MIN = 2;
/** days kept, and how many of the newest the estimate reads */
export const KEEP_DAYS = 8;
export const ESTIMATE_DAYS = 5;
/** one day counts at most this long (a tab left open on the shop is not a slow day) */
export const DAY_CAP_S = 900;
/** shorter than this is not a day (a reload between fight and result) */
export const DAY_MIN_S = 5;
/** the estimate never says more than this */
export const MAX_MIN = 9;
/** no input for this long in the shop: the player is away, the clock stops */
export const IDLE_S = 90;
/** one tick adds at most this much (a throttled or sleeping tab must not add its whole gap) */
const TICK_CAP_S = 2;

const KEY = 'mochi.dayTime';
interface Saved {
  /** seconds of the last finished days, oldest first */
  s: number[];
  /** the day being played */
  cur?: { id: string; day: number; secs: number };
}

/** "about N min" from the measured days (seconds, oldest first): the median of the newest few, at least 1 */
export function estimateMin(secs: readonly number[]): number {
  const xs = secs.filter((x) => Number.isFinite(x) && x >= DAY_MIN_S).slice(-ESTIMATE_DAYS).map((x) => Math.min(x, DAY_CAP_S)).sort((a, b) => a - b);
  if (!xs.length) return DEFAULT_DAY_MIN;
  const mid = xs.length >> 1;
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return Math.max(1, Math.min(MAX_MIN, Math.round(median / 60)));
}

/** the list after one more finished day (too short = not a day; capped; the oldest fall off) */
export function addDay(secs: readonly number[], day: number): number[] {
  if (!Number.isFinite(day) || day < DAY_MIN_S) return [...secs];
  return [...secs, Math.round(Math.min(day, DAY_CAP_S))].slice(-KEEP_DAYS);
}

/** "one fight, about 2 min" */
export const sizeText = (mins: number) => L(`สู้ 1 ไฟต์ ราว ${mins} นาที`, `one fight, about ${mins} min`);
/** "Day 4 · 3/10 wins": a run has no fixed number of days (it ends at WIN_TARGET wins or when the hearts run out), so the goal is said in wins */
export const dayText = (day: number, wins: number, target = WIN_TARGET) => L(`วันที่ ${day} · ชนะ ${wins}/${target}`, `Day ${day} · ${wins}/${target} wins`);
/** the whole line: "Day 4 · 3/10 wins · one fight, about 2 min" */
export const dayLine = (day: number, wins: number, mins: number, target = WIN_TARGET) => `${dayText(day, wins, target)} · ${sizeText(mins)}`;
/** days a whole run takes on average, by its rules (bot runs, n 400 per hero, tier mix: `npm run sim -- runs --tier mix --n 400 [--rules sprint]`; docs/FACTS.md) */
export const RUN_DAYS: Record<RulesId, number> = { classic: 12.7, sprint: 7.2 };
/** "~14 min" for a whole run: its average days x this player's minutes per day */
export const runMinutes = (rules: RulesId, dayMin: number) => Math.max(1, Math.round(RUN_DAYS[rules] * dayMin));
/** the choice at the start of a Casual run: "Sprint · 5 wins · ~14 min" / "Classic · 10 wins · ~25 min" */
export const rulesName = (rules: RulesId) => (rules === 'sprint' ? L('สปรินต์', 'Sprint') : L('คลาสสิก', 'Classic'));
export const rulesChoiceText = (rules: RulesId, dayMin: number) =>
  `${rulesName(rules)} · ${L(`ชนะ ${RULES[rules].winTarget}`, `${RULES[rules].winTarget} wins`)} · ${L(`~${runMinutes(rules, dayMin)} นาที`, `~${runMinutes(rules, dayMin)} min`)}`;
/** under the choice: what only the 10-win Classic run gives (a Sprint build is not a Hero Book Save, so it never climbs the Tower; a Sprint clear is not a crown) */
export const classicOnlyText = () => L('สมุดฮีโร่ มงกุฎ หอคอย: คลาสสิกเท่านั้น', 'Hero Book, crowns and Tower: Classic only');
/** once, on a new run's first shop */
export const stopHintText = () => L('หยุดหลังไฟต์ไหนก็ได้ รอบนี้จะรออยู่ในเมือง', 'You can stop after any fight; your run waits in the town.');
/** the toast after "Leave for now" */
export const leftText = (day: number) => L(`บันทึกรอบแล้ว · วันที่ ${day} รอคุณอยู่`, `Run saved · Day ${day} waits for you`);

// ---------- this browser's days ----------
function read(): Saved {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    const s = Array.isArray(j?.s) ? j.s.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).slice(-KEEP_DAYS) : [];
    const c = j?.cur;
    const cur = c && typeof c.id === 'string' && typeof c.day === 'number' && typeof c.secs === 'number' && Number.isFinite(c.secs) ? { id: c.id, day: c.day, secs: Math.max(0, c.secs) } : undefined;
    return cur ? { s, cur } : { s };
  } catch {
    return { s: [] };
  }
}
let mem: Saved | null = null;
const state = () => (mem ??= read());
function write() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state()));
  } catch {
    /* storage blocked or full: the days are kept for this visit */
  }
}

/** minutes one day takes this player (their own last days; DEFAULT_DAY_MIN until one is measured) */
export const dayMinutes = () => estimateMin(state().s);

let lastTick = 0;
let unsaved = 0;
/**
 * Called about once a second. `on` = the run day on screen and the player is there (null = not in a run, hidden, or
 * away): its clock runs. Another day or run starts a new clock (the old one, never closed, is dropped).
 */
export function tickDay(on: { id: string; day: number } | null, now = performance.now()) {
  const dt = lastTick ? Math.max(0, Math.min(TICK_CAP_S, (now - lastTick) / 1000)) : 0;
  lastTick = now;
  if (!on) return;
  const st = state();
  if (!st.cur || st.cur.id !== on.id || st.cur.day !== on.day) st.cur = { id: on.id, day: on.day, secs: 0 };
  st.cur.secs += dt;
  if (++unsaved >= 10) saveDayClock();
}

/** keep the running clock (the tab hides, the player leaves the run for the town) */
export function saveDayClock() {
  unsaved = 0;
  if (mem) write();
}

/** that day's fight is over (its result is on screen): its seconds join the list. Only the day being timed counts. */
export function closeDay(id: string, day: number) {
  const st = state();
  if (!st.cur || st.cur.id !== id || st.cur.day !== day) return;
  st.s = addDay(st.s, st.cur.secs);
  delete st.cur;
  saveDayClock();
}

/** how long the page toast stays */
const TOAST_MS = 4000;
let $toast: HTMLElement | null = null;
let toastTimer = 0;
/**
 * A toast on the page itself (not in the game panel): the town redraws its panel when its farm arrives a moment after
 * the player lands there, which would wipe a panel toast before it was read.
 */
export function pageToast(text: string) {
  clearTimeout(toastTimer);
  $toast?.remove();
  const el = document.createElement('div');
  el.className = 'day-toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  $toast = el;
  toastTimer = window.setTimeout(() => el.remove(), TOAST_MS);
}

// ---------- shown once per player ----------
const HINT_KEY = 'mochi.stopHint';
let hintSeen: boolean | null = null;
/** the "you can stop after any fight" line was shown to this player before */
export function stopHintSeen() {
  if (hintSeen === null) {
    try {
      hintSeen = localStorage.getItem(HINT_KEY) === '1';
    } catch {
      hintSeen = false;
    }
  }
  return hintSeen;
}
export function stopHintDone() {
  hintSeen = true;
  try {
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    /* storage blocked: it shows again on the next new run */
  }
}
