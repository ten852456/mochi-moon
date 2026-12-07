// Moon Sprint start (sim v23, src/sim/rules.ts): the day-1 relic offer of a player's next Sprint run.
//   POST /api/sprint/start {playerId, hero}   → { relics, re }
// A Sprint offers a relic on day 1, before the run's first fight, and a run's relic offers come from a seed only the
// server knows (security review: a client must not pick its relics). So the server deals the day-1 offer here, keeps
// the seed for the player, and the run's first fight (routes/fight.ts) takes it as the run's relic seed: the relic the
// build carries on day 1 must be one of these, and days 3 and 5 are dealt from the same seed like any relic day.
// One seed per player until a Sprint starts with it: asking again returns the same offer, so nobody re-rolls it by
// asking. The offer depends on the hero's line too, so asking for another hero shows that hero's offer of the same
// seed (a Casual run picks its hero freely anyway). The seed itself is never sent. A look spends nothing.
import { randomInt } from 'node:crypto';
import { HEROES_BY_ID } from '../../sim/heroes';
import { relicOffersAll } from '../../sim/relics';
import { RULES } from '../../sim/rules';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { db, save } from '../store';
import { allow } from './site';

/** new seeds for players with no town yet, per IP per hour (the same budget as Ranked offers) */
const NEW_STARTS_PER_IP = 100;
const STARTS_PER_MIN = 60;

export function handleSprintStart(raw: unknown, ip: string): Res {
  const body = raw && typeof raw === 'object' ? (raw as { playerId?: unknown; hero?: unknown }) : {};
  const playerId = cleanId(body.playerId);
  const hero = typeof body.hero === 'string' && Object.hasOwn(HEROES_BY_ID, body.hero) ? body.hero : null;
  if (!playerId || !hero) return bad('bad request');
  if (!allow('sprintstart:' + ip, STARTS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  let o = Object.hasOwn(db.sprintStarts, playerId) ? db.sprintStarts[playerId] : undefined;
  if (!o) {
    if (!Object.hasOwn(db.farms, playerId) && !allow('sprintnew:' + ip, NEW_STARTS_PER_IP, 3_600_000)) return bad('too many new players from here, try again later', 429);
    o = db.sprintStarts[playerId] = { seed: randomInt(0, 2 ** 32 - 1), t: Date.now() };
    save();
  }
  const [relics, ...re] = relicOffersAll(o.seed, hero, RULES.sprint.relicDays[0], [], [], RULES.sprint);
  return { status: 200, json: { relics, re } };
}

/** the relic seed dealt to this player's next Sprint (undefined: the client never asked, so the run has no day-1 relic) */
export const sprintSeedOf = (playerId: string): number | undefined => (Object.hasOwn(db.sprintStarts, playerId) ? db.sprintStarts[playerId].seed : undefined);

/** the Sprint started: the next one gets a fresh seed (the caller saves) */
export function takeSprintStart(playerId: string) {
  delete db.sprintStarts[playerId];
}
