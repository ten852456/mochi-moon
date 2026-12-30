// The Guild's town switch and its records (db.rosters), read by the farm and pick routes. Rules: src/shared/roster.ts.
import { heroType } from '../../sim/farm';
import type { Wear } from '../../sim/cosmetics';
import { hashSeed } from '../../sim/rng';
import { BUSY, MAX_STARS, climbing, doing, heroAt, keyOf, newRoster, rollStats, rollWear, wearOf, type Roster } from '../../shared/roster';
import { db } from '../store';

/** the new town: single heroes, the Guild, Hex as the only Arena mode. Needs the Hex mode too */
export const TOWN_LOOP = process.env.TOWN_LOOP === 'on' && process.env.PICK_MODE === 'on';
/** the 15-minute showcase of that town (src/shared/showcase.ts, `npm run showcase`) */
export const SHOWCASE = TOWN_LOOP && process.env.SHOWCASE === 'on';
export const rosterRec = (playerId: string): Roster | undefined => (Object.hasOwn(db.rosters, playerId) ? db.rosters[playerId] : undefined);
/** the hero whose Arena run is open */
export function inArena(playerId: string): string | null {
  const r = Object.hasOwn(db.pickRuns, playerId) ? db.pickRuns[playerId] : undefined;
  return r?.hero && r.run.phase === 'pick' ? r.hero : null;
}
/** the heroes who can do town work: all but the one in the Arena, those in training, in the Tower or for sale */
export const crewOf = (playerId: string): string[] => {
  const away = inArena(playerId);
  const r = rosterRec(playerId);
  return (r?.heroes ?? []).filter((h) => h.at === undefined && !h.sale).map(keyOf).filter((k) => k !== away && !climbing(r!, k));
};
/** why this hero cannot be sent to town work (null = they can, or they are nobody here) */
export function notInTown(playerId: string, key: unknown): string | null {
  const r = rosterRec(playerId);
  const h = r && heroAt(r, key);
  const d = h && doing(r, h, { arena: inArena(playerId) === key, work: false });
  return d ? BUSY[d] : null;
}
/** what every hero wears; the type of the one in the Arena stands for them there (a run knows hero types only) */
export function wearsOf(playerId: string): Record<string, Wear> {
  const r = rosterRec(playerId);
  if (!r) return {};
  const out: Record<string, Wear> = Object.fromEntries(r.heroes.map((h) => [keyOf(h), wearOf(h)]));
  const away = inArena(playerId);
  const h = away && heroAt(r, away);
  if (h) out[heroType(away)] = wearOf(h);
  return out;
}
/** a player's roster as a copy to work on; one who never picked sees the first offer they will get (nothing is stored by looking) */
export function peek(playerId: string, types: readonly string[], now: number): Roster {
  const r = structuredClone(rosterRec(playerId) ?? newRoster(types, hashSeed(playerId, 'first'), now));
  // heroes from before first costumes and stat rolls get theirs: the same ones at every look
  for (const [i, h] of [...r.heroes, ...r.offer].entries()) {
    const who = 'n' in h ? h.n : `o${i}`;
    h.w0 ??= rollWear(h.t, hashSeed(playerId, `w${who}`));
    h.iv ??= rollStats(hashSeed(playerId, `iv${who}`));
  }
  if (r.heroes.some((h) => h.st >= MAX_STARS)) r.five = true;
  return r;
}
/** Stardust to (or, below 0, from) a player. The ledger is the caller's: a trade between players creates nothing. */
export function moveDust(playerId: string, n: number, now: number) {
  const p = (db.players[playerId] ??= { id: playerId, name: '', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now });
  p.stardust = (p.stardust ?? 0) + n;
  p.updatedAt = now;
}
export const dustOf = (playerId: string) => (Object.hasOwn(db.players, playerId) ? (db.players[playerId].stardust ?? 0) : 0);
