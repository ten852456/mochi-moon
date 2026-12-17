// The usage events a browser may send to POST /api/events, and the few short fields an event may carry. One list for
// both sides: the client's track() only takes these names (a typo fails the type check), the server drops any other
// name, and tests/retention-check.ts reads every track('…') call in src/web against this list.
// No personal data: an event is a name, a random visitor id, the game's player id and the fields below.

export const CLIENT_EVENTS = [
  // the site
  'landing_view', 'play_click', 'docs_view',
  // the game: opens and sessions
  'game_open', 'session_start', 'quit',
  // the first session
  'story', 'tutorial_start', 'tutorial_done', 'first_step',
  // play
  'run_start', 'shop_undo', 'today_tap', 'share_card',
  // the next run: a "Play again" tap (run end or the town's shortcut), and the next-goal card shown at a run's end
  'replay_tap', 'next_goal_shown',
  // day-sized runs: "Leave for now" on a fight's result (day = the day that waits), the shop's "Pick for me" (n = cards
  // bought), a tap on the open run's day in the town (src: today / play / arena)
  'run_leave', 'pick_for_me', 'day_card_tap',
  // the town's "While you were away" card (your saved builds' fights): shown / closed
  'defense_card',
  // the town's Moon Duel row (the daily duel) and the rematch on the "While you were away" card
  'duel_card',
  // the town's near-goal bar (kind = the goal tapped) and the "Welcome back" sheet (act: show / collect / close; n =
  // whole hours away)
  'goal_tap', 'welcome_back',
  // the town's first week (tutorial/firstWeek.ts): act = done when all 5 goals are done (the "town restored" moment);
  // mastery_up: a hero reached a 10th mastery level at a landmark (n = the level)
  'first_week', 'mastery_up',
  // feedback and frame times
  'feedback_open', 'perf_summary',
  // the new player's journey (on-chain game): the browser Knight demo (act start / pick / end; step = floor; kind =
  // the skill, or how it ended: done / skipped) and the wallet onboarding (act = the screen reached: wallet, login,
  // fund, explain, name, approve, ready, tutorial; kind = phantom / privy, or start / skip for the tutorial question)
  'demo', 'onboard',
] as const;
export type ClientEvent = (typeof CLIENT_EVENTS)[number];
export const isClientEvent = (e: unknown): e is ClientEvent => typeof e === 'string' && (CLIENT_EVENTS as readonly string[]).includes(e);

/** Fields an event may carry: a number (rounded, 0 to its limit) or a short word (24 safe characters). */
export const EVENT_PROPS = [
  'screen', 'hero', 'src', 'lang', 'device', 'day', 'wins', 'tier', 'p50', 'p95', 'longtasks', 'secs', 'mem',
  // run_start: ranked / casual, and the run rules (classic / sprint: src/sim/rules.ts)
  'mode', 'rules',
  // session_start: whole Bangkok days since the session before (none on the first), and this browser's session count
  'days_since_last', 'session_n',
  // first_step: the step's id; tutorial_done: the guide step it ended on
  'step',
  // story: watched / skipped, and the panel it ended on (0 = skipped on the start card); tutorial_done, share_card
  'action', 'panel',
  // today_tap: which row of the town's Today card
  'row',
  // quit: the run day the player was on (0 = no run open)
  'run_day',
  // replay_tap: 1 = the same hero and mode started at once, 0 = something else (the button said what); with `src`
  // (end / town) and `mode`. next_goal_shown: which goal (moon, crown, seal, flawless, best, team, line, tower)
  'same', 'kind',
  // defense_card: show / close (wins and losses ride in `wins` and `losses`); duel_card: show / open (the build
  // list) / go (the day's duel) / practice / rematch / play (no build yet: to the Arena)
  'act', 'losses',
  // pick_for_me: how many cards it bought; welcome_back: whole hours away
  'n',
] as const;
export type EventProp = (typeof EVENT_PROPS)[number];
export type EventProps = Partial<Record<EventProp, string | number>>;

/** the largest number kept per field (999 unless named): a scene can stay open for hours before its summary is sent */
export const EVENT_PROP_MAX: Partial<Record<EventProp, number>> = { secs: 86_400, longtasks: 99_999, mem: 9_999, session_n: 99_999 };

/**
 * Events that say "the browser was closed or hidden", not "the player came to play": they can arrive the day after
 * the visit (a tab left open overnight), so they never count as a day played.
 */
export const PASSIVE_EVENTS: readonly string[] = ['perf_summary', 'quit'];

/** the game day (the calendar day in Bangkok, UTC+7) of a time, as a day number */
export const bkDayNum = (t: number) => Math.floor((t + 7 * 3_600_000) / 864e5);

/** The First steps card's steps, in order (web/features/tutorial/firstSteps.ts): `first_step` carries one of these. */
export const FIRST_STEP_IDS = ['repair', 'work', 'run1', 'taster', 'lv2', 'run2', 'seal'] as const;
export type FirstStepId = (typeof FIRST_STEP_IDS)[number];
