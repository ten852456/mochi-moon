// Daily Event reward (owner 2026-12-12; design docs/design/daily-event.md "Reward"): the first Casual or Moon Sprint
// run of a game day that ends with EVENT_REWARD_WINS+ wins under a Daily Event pays EVENT_REWARD_STARDUST, and gives
// that event kind's badge. Nothing exclusive: stardust comes from every run, every kind comes back each week, and
// the badges never reset (a missed day only waits). All 7 kinds earn a title. Shared so the server, the town card and
// the tests read the same numbers. Outside the Arena: nothing here enters a fight (arena equality).
import { EVENT_KINDS, type EventKind } from '../sim/events';

/** stardust for the day's first run under an event with enough wins */
export const EVENT_REWARD_STARDUST = 20;
/** wins that run needs */
export const EVENT_REWARD_WINS = 3;
/** the badges to collect (one per kind, all of them earn the title) */
export const EVENT_BADGES = EVENT_KINDS.length;

/** a player's event reward state, as GET /api/event?playerId= answers it */
export interface EventMine {
  /** today's reward was paid */
  got: boolean;
  /** the kinds collected so far, in EVENT_KINDS order (never reset) */
  kinds: EventKind[];
}
/** what a run's finish says about it (POST /api/run/finish → reward.eventReward) */
export interface EventPaid {
  stardust: number;
  kind: EventKind;
  /** this run gave a badge not held before */
  fresh: boolean;
  /** badges held after it */
  badges: number;
}
export const isEventKind = (x: unknown): x is EventKind => typeof x === 'string' && (EVENT_KINDS as readonly string[]).includes(x);
