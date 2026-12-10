// Moon Gift: the daily login reward. Table and rules: src/shared/daily.ts; design: docs/design/daily-reward.md.
//   GET  /api/daily?playerId=…    today's state: claimed or not, the track's step and week, the table, time to the turn
//   POST /api/daily {playerId}     claim today's gift (once per Bangkok day), and the state after it
// The server's clock is the only clock: the day is the Bangkok calendar day of the server's now, so a client's clock,
// a replayed request or two taps at once cannot claim twice (the handler is synchronous: the second call sees the
// first one's record). A missed day pauses the track (the step is the count of claims), it never resets it.
// The gift goes into the town (wood, ore, crystal, a Ranked ticket) and the player's stardust, like a run's reward;
// a claim makes the town record when there is none yet (under the same per-address limit as POST /api/farm).
// Outside the Arena (arena equality): nothing here enters a fight. A ticket only lets a player start a Ranked run
// (the same for every player); with the ticket bag full (TICKET_HOLD) its craft materials come instead.
import * as F from '../../sim/farm';
import { DAILY_GIFTS, DAILY_STEPS, giftStep, giftWeek, type Gift } from '../../shared/daily';
import { ledgerAdd } from '../game/ledger';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { db, save, type DailyRec } from '../store';
import { farmOf, newTownAllowed } from './farm';
import { allow } from './site';
import { ev } from './telemetry';

const GETS_PER_MIN = 120;
const CLAIMS_PER_MIN = 30;
const H = 3_600_000;

const recOf = (playerId: string): DailyRec | null => (Object.hasOwn(db.daily, playerId) ? db.daily[playerId] : null);
/** ms until the next Bangkok midnight (when the next gift opens) */
export const msToTurn = (now: number) => 24 * H - ((now + 7 * H) % (24 * H));

/** What GET /api/daily answers (a look creates nothing). */
export function dailyView(playerId: string, now = Date.now()) {
  const rec = recOf(playerId);
  const n = rec?.n ?? 0;
  const claimed = !!rec && rec.day === F.bkDay(now);
  return {
    /** the game day (Bangkok) */
    day: F.bkDay(now),
    /** today's gift is claimed */
    claimed,
    /** claims in all */
    n,
    /** the step (0-based) the NEXT claim pays: today's when not claimed, else tomorrow's */
    step: giftStep(n),
    /** the week of the track that step is in (1 = the first) */
    week: giftWeek(n),
    steps: DAILY_STEPS,
    gifts: DAILY_GIFTS,
    /** ms until the next gift opens (Bangkok midnight) */
    turnIn: msToTurn(now),
  };
}

export function handleDailyGet(q: URLSearchParams, ip: string): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  if (!allow('dailyget:' + ip, GETS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  return { status: 200, json: dailyView(playerId) };
}

/** Claim today's gift. `now` is for the tests only: the route always passes the server's clock. */
export function handleDailyClaim(raw: unknown, ip: string, now = Date.now()): Res {
  const body = raw && typeof raw === 'object' ? (raw as { playerId?: unknown }) : {};
  const playerId = cleanId(body.playerId);
  if (!playerId) return bad('bad request');
  if (!allow('daily:' + ip, CLAIMS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const today = F.bkDay(now);
  const prev = recOf(playerId);
  if (prev?.day === today) return { status: 409, json: { error: "today's gift is already claimed", code: 'claimed', ...dailyView(playerId, now) } };
  // the gift lands in the town: make it if there is none (the same per-address limit as a first POST /api/farm)
  if (!Object.hasOwn(db.farms, playerId) && !newTownAllowed(ip)) return bad('too many new towns from here, try again later', 429);
  const f = farmOf(playerId, now)!;

  const step = giftStep(prev?.n ?? 0);
  const gift = DAILY_GIFTS[step];
  const got: Gift = {};
  const add = (k: keyof Gift, x: number) => (got[k] = (got[k] ?? 0) + x);
  // a reward may go past the warehouse cap (like the stamp card's crystal: sim/farm.ts stamp)
  for (const k of ['wood', 'ore', 'crystal'] as const) {
    const x = gift[k] ?? 0;
    if (x <= 0) continue;
    f.res[k] += x;
    add(k, x);
  }
  // a ticket: into the bag while it has room, else what crafting one costs (never lost, never past the hold)
  let swapped = false;
  for (let i = 0; i < (gift.ticket ?? 0); i++) {
    if (f.tickets < F.TICKET_HOLD) {
      f.tickets++;
      add('ticket', 1);
    } else {
      swapped = true;
      for (const [k, x] of Object.entries(F.TICKET_COST) as [F.Res, number][]) {
        f.res[k] += x;
        add(k, x);
      }
    }
  }
  if (gift.stardust) {
    const p = (db.players[playerId] ??= { id: playerId, name: '', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now });
    p.stardust = (p.stardust ?? 0) + gift.stardust;
    p.updatedAt = now;
    add('stardust', gift.stardust);
  }
  f.updatedAt = now;
  for (const k of ['wood', 'ore', 'crystal', 'stardust'] as const) ledgerAdd(k, 'mint', got[k] ?? 0);
  ledgerAdd('tickets', 'mint', got.ticket ?? 0);

  const rec: DailyRec = prev ?? (db.daily[playerId] = { day: '', n: 0, t: now });
  // whole Bangkok days since the last claim (0 = the first claim): how often players miss, for the design note
  const gap = prev ? Math.round((Date.parse(today) - Date.parse(prev.day)) / (24 * H)) : 0;
  rec.day = today;
  rec.n++;
  rec.t = now;
  save();
  ev('daily_claim', playerId, { n: rec.n, step: step + 1, gap, ...(swapped ? { swapped: true } : {}) });
  return { status: 200, json: { got, paidStep: step, ...(swapped ? { swapped: true } : {}), ...dailyView(playerId, now) } };
}
