// Retention signals of the game page (anonymous, our own admin page only; names and fields: shared/events.ts):
// - session_start: this browser's session count and the whole game days (Bangkok) since the session before. A
//   session ends after 30 minutes away, so a tab left open and picked up the next day is a new session;
// - quit: the screen and run day the player was on when the tab was hidden. A session reports it again only when
//   the player hides the tab somewhere else: the admin page keeps the last one of each session as where it ended;
// - today_tap: which row of the town's Today card was used; goal_tap: which goal of the town's near-goal bar.
// It also tells the town how long the player was away before this session (the "Welcome back" sheet:
// features/town/welcomeBack.ts).
import { bkDayNum } from '../../shared/events';
import { feedbackContext } from './feedback';
import { flushTracking, track } from './track';

const KEY = 'mochi.sess';
const AWAY_MS = 30 * 60_000;
const TOUCH_EVERY_MS = 60_000;

interface Sess {
  /** sessions this browser has had */
  n: number;
  /** the last time the player was here (a tap, the tab hidden) */
  at: number;
}
function read(): Sess | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Sess> | null;
    return s && Number.isInteger(s.n) && typeof s.at === 'number' ? { n: s.n as number, at: s.at } : null;
  } catch {
    return null;
  }
}
function write(s: Sess) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: every page load counts as session 1 */
  }
}

let sess: Sess | null = null;
/** this session: its number, when it began and how long the player was away before it (null: the first session) */
let away: { n: number; at: number; ms: number } | null = null;
const onNew: (() => void)[] = [];
/** how long the player was away before this session (null on a browser's first session) */
export const sessionAway = () => away;
/** `fn` runs when a new session begins while the page is open (the player came back to a tab left open) */
export const onNewSession = (fn: () => void) => void onNew.push(fn);
/** the quit point this session reported last ("screen|run day") */
let quitWhere = '';

/** a new session when the player was away long enough (or never here); else the open one goes on */
function arrive() {
  const now = Date.now();
  const last = sess ?? read();
  if (last && now - last.at < AWAY_MS && now >= last.at) {
    sess = { n: last.n, at: now };
  } else {
    sess = { n: (last?.n ?? 0) + 1, at: now };
    away = last && now >= last.at ? { n: sess.n, at: now, ms: now - last.at } : null;
    quitWhere = '';
    for (const fn of onNew) fn();
    track('session_start', { session_n: sess.n, ...(last ? { days_since_last: Math.max(0, bkDayNum(now) - bkDayNum(last.at)) } : {}) });
  }
  write(sess);
}

function touch() {
  const now = Date.now();
  if (!sess || now - sess.at < TOUCH_EVERY_MS) return;
  if (now - sess.at >= AWAY_MS) return arrive(); // the tab stayed open, the player was away: a new session
  sess.at = now;
  write(sess);
}

function leave() {
  if (!sess) return;
  const now = Date.now();
  // here until now, unless the tab sat untouched past the away time: then the session ended at the last tap
  if (now - sess.at < AWAY_MS) {
    sess.at = now;
    write(sess);
  }
  const ctx = feedbackContext();
  const where = `${ctx.screen}|${ctx.day ?? 0}`;
  if (where === quitWhere) return; // the same place again says nothing new
  quitWhere = where;
  track('quit', { screen: ctx.screen, run_day: ctx.day ?? 0, session_n: sess.n });
  flushTracking(true); // track.ts flushed before this listener ran: this row must leave with the page too
}

export function initRetention() {
  arrive();
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? leave() : arrive()));
  // a tap keeps the session alive (written at most once a minute)
  document.addEventListener('pointerdown', touch, { capture: true, passive: true });
  document.addEventListener('keydown', touch, { capture: true, passive: true });
  // the Today card: a row's button carries its row name
  document.addEventListener(
    'click',
    (e) => {
      const row = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-today]')?.dataset.today;
      if (row) track('today_tap', { row });
      const goal = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-goal]')?.dataset.goal;
      if (goal) track('goal_tap', { kind: goal });
    },
    { capture: true },
  );
}
