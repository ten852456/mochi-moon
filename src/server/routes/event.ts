// Daily Event (src/sim/events.ts, docs/design/daily-event.md): today's "micro season" rule for everybody.
//   GET /api/event   → { event, day, endsAt, now, next }   (public, the same answer for everyone; no player data)
// The day is the game day of shared/vault.ts (Bangkok midnight, the Tower's day), under the test clock in API checks.
// A Casual / Moon Sprint run takes the event of the day it starts on (routes/fight.ts, claimEvent below).
import { eventFor, cleanEvent, type DailyEvent } from '../../sim/events';
import * as V from '../../shared/vault';
import type { Res } from '../http/http';
import { TEST_CLOCK_SCALE } from './vault';

export const eventDay = (now: number) => V.dayOf(now, TEST_CLOCK_SCALE);
/** when the game day `day` ends (ms, real clock) */
export const dayEndsAt = (day: number) => V.CLOCK_EPOCH + Math.ceil(((day + 1) * V.DAY_MS) / TEST_CLOCK_SCALE);

export function handleEventGet(now = Date.now()): Res {
  const day = eventDay(now);
  return { status: 200, json: { event: eventFor(day), day, endsAt: dayEndsAt(day), now, next: eventFor(day + 1) } };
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
