// Daily Event (src/sim/events.ts, docs/design/daily-event.md): today's "micro season" rule for everybody.
//   GET /api/event   → { event, day, endsAt, now, next }   (public, the same answer for everyone)
//   GET /api/event?playerId=…  → the same + { mine: { got, kinds } }: today's reward paid, the badges collected
// The reward (shared/eventReward.ts): the first Casual / Moon Sprint run of a game day that ends with 3+ wins under a
// Daily Event pays 20 stardust and that kind's badge (routes/meta.ts handleFinish calls eventRunReward). The server's
// clock decides the day; the run's event is the server's record of it (RunTrack.event), never the client's word.
// The day is the game day of shared/vault.ts (Bangkok midnight, the Tower's day), under the test clock in API checks.
// A Casual / Moon Sprint run takes the event of the day it starts on (routes/fight.ts, claimEvent below).
import { eventFor, cleanEvent, EVENT_KINDS, type DailyEvent } from '../../sim/events';
import { EVENT_REWARD_STARDUST, EVENT_REWARD_WINS, type EventMine, type EventPaid } from '../../shared/eventReward';
import { cleanId } from '../game/validate';
import { bad } from '../http/http';
import { db, type EventRewardRec } from '../store';
import { allow } from './site';
import { ev } from './telemetry';
import * as V from '../../shared/vault';
import type { Res } from '../http/http';
import { TEST_CLOCK_SCALE } from './vault';

export const eventDay = (now: number) => V.dayOf(now, TEST_CLOCK_SCALE);
/** when the game day `day` ends (ms, real clock) */
export const dayEndsAt = (day: number) => V.CLOCK_EPOCH + Math.ceil(((day + 1) * V.DAY_MS) / TEST_CLOCK_SCALE);

const recOf = (playerId: string): EventRewardRec | null => (Object.hasOwn(db.eventRewards, playerId) ? db.eventRewards[playerId] : null);

/** a player's reward state today (a look creates nothing) */
export function eventMine(playerId: string, now = Date.now()): EventMine {
  const r = recOf(playerId);
  return { got: !!r && r.day === eventDay(now), kinds: r ? [...r.kinds] : [] };
}

export function handleEventGet(q?: URLSearchParams, ip = '', now = Date.now()): Res {
  const day = eventDay(now);
  const out = { event: eventFor(day), day, endsAt: dayEndsAt(day), now, next: eventFor(day + 1) };
  const raw = q?.get('playerId');
  if (raw == null) return { status: 200, json: out };
  const playerId = cleanId(raw);
  if (!playerId) return bad('bad request');
  if (!allow('eventget:' + ip, 120, 60_000)) return bad('too many requests, slow down', 429);
  return { status: 200, json: { ...out, mine: eventMine(playerId, now) } };
}

/**
 * A run finished (routes/meta.ts handleFinish, after its own checks): pay the day's event reward when this is the
 * first run of the game day (server clock) that ends with EVENT_REWARD_WINS+ wins under a Daily Event (the run's
 * event as the server recorded it), else nothing. The caller adds the stardust to the player and the ledger and
 * saves. One reward a game day: a second run the same day, or a run of yesterday's event finished today after
 * today's reward, pays nothing.
 */
export function eventRunReward(playerId: string, event: DailyEvent | null, wins: number, now = Date.now()): EventPaid | null {
  if (!event || wins < EVENT_REWARD_WINS) return null;
  const today = eventDay(now);
  const prev = recOf(playerId);
  if (prev?.day === today) return null;
  const rec: EventRewardRec = prev ?? (db.eventRewards[playerId] = { day: -1, kinds: [], n: 0, t: now });
  const fresh = !rec.kinds.includes(event.kind);
  if (fresh) rec.kinds = EVENT_KINDS.filter((k) => k === event.kind || rec.kinds.includes(k));
  rec.day = today;
  rec.n++;
  rec.t = now;
  ev('event_reward', playerId, { kind: event.kind, badges: rec.kinds.length, ...(fresh ? { fresh: 1 } : {}) });
  return { stardust: EVENT_REWARD_STARDUST, kind: event.kind, fresh, badges: rec.kinds.length };
}

/**
 * The event a new run asks for on its first fight (the client rolled its day-1 shop with it). Accepted when it is the
 * real event of today or of yesterday (a run picked just before midnight and fought just after), else none: a client
 * cannot pick its own rule, only play today's (or skip it by not asking, which only a modified client does).
 */
export function claimEvent(x: unknown, now = Date.now()): DailyEvent | null {
  const e = cleanEvent(x);
  if (!e) return null;
  const today = eventDay(now);
  return e.day === today || e.day === today - 1 ? e : null;
}
