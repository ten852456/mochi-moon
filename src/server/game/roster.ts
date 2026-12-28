// The Guild's town switch and its records (db.rosters), read by the farm and pick routes. Rules: src/shared/roster.ts.
import { heroType } from '../../sim/farm';
import type { Wear } from '../../sim/cosmetics';
import { climbing, heroAt, keyOf, wearOf, type Roster } from '../../shared/roster';
import { db } from '../store';

/** the new town: single heroes, the Guild, Hex as the only Arena mode. Needs the Hex mode too */
export const TOWN_LOOP = process.env.TOWN_LOOP === 'on' && process.env.PICK_MODE === 'on';
export const rosterRec = (playerId: string): Roster | undefined => (Object.hasOwn(db.rosters, playerId) ? db.rosters[playerId] : undefined);
/** the hero whose Arena run is open */
export function inArena(playerId: string): string | null {
  const r = Object.hasOwn(db.pickRuns, playerId) ? db.pickRuns[playerId] : undefined;
  return r?.hero && r.run.phase === 'pick' ? r.hero : null;
}
/** the heroes who can do town work: all but the one in the Arena, those in training and those in the Tower */
export const crewOf = (playerId: string): string[] => {
  const away = inArena(playerId);
  const r = rosterRec(playerId);
  return (r?.heroes ?? []).filter((h) => h.at === undefined).map(keyOf).filter((k) => k !== away && !climbing(r!, k));
};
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
