// "While you were away": what a player's saved builds did against other players' runs.
//   GET  /api/defense?playerId=…                 results the owner has not been shown yet, and the latest few
//   POST /api/defense/seen {playerId, wins, losses}   the owner was shown the results up to these totals
// A fight against a saved build (routes/fight.ts) adds one result to the build OWNER's record (store.ts DefenseRec):
// the record is keyed by owner and lives on its own, because the saved build can be replaced or evicted any time.
// Display only: nothing here enters a fight, pays anything or moves a rating. An entry carries what a leaderboard
// row already shows of the other side (display name, hero), never its player id or build. A lost entry also says
// whether a rematch is there (routes/duel.ts): the attacker's saved build is named by an id that stays on the server.
// Identity is the game's own: the playerId is the secret (docs/API.md "Ids and names"), like the town and the store.
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { DEFENSE_LOG_CAP, db, save, type DefenseEntry, type DefenseRec } from '../store';
import { allow } from './site';

const GETS_PER_MIN = 120;
const SEEN_PER_MIN = 60;
const SEEN_PER_PLAYER_HOUR = 120;

/**
 * One result for the owner of a saved build: `won` is the OWNER's side (the attacker lost). A draw is not a result
 * (nobody is told "you won" or "you lost" for a double KO). Called by the fight route only, for a real opponent.
 */
export function recordDefense(owner: string | undefined, r: { won: boolean; day: number; hero: string; opp: string; oppHero: string; snap?: string }, now = Date.now()) {
  if (!owner) return; // a build saved without a player id has nobody to tell
  const rec: DefenseRec = Object.hasOwn(db.defense, owner) ? db.defense[owner] : (db.defense[owner] = { wins: 0, losses: 0, seenWins: 0, seenLosses: 0, log: [], t: now });
  if (r.won) rec.wins++;
  else rec.losses++;
  rec.log.push({ n: rec.wins + rec.losses, t: now, won: r.won, day: r.day, hero: r.hero, opp: r.opp, oppHero: r.oppHero, ...(r.snap ? { snap: r.snap } : {}) });
  if (rec.log.length > DEFENSE_LOG_CAP) rec.log.splice(0, rec.log.length - DEFENSE_LOG_CAP);
  rec.t = now;
}

/**
 * A lost entry can be fought again once (routes/duel.ts) while the attacker's saved build of that day still exists.
 * The owner only learns "there is a rematch": the build's id stays on the server.
 */
export const rematchSnap = (e: DefenseEntry, owner: string) => (e.won || e.re || !e.snap ? undefined : db.snapshots.find((s) => s.id === e.snap && s.playerId !== owner));

/** `n` is the owner's own count of results (the entry's number: what a rematch names) */
const entryView = (e: DefenseEntry, seen: number, owner: string) => ({ n: e.n, t: e.t, won: e.won, day: e.day, hero: e.hero, opp: e.opp, oppHero: e.oppHero, fresh: e.n > seen, rematch: !!rematchSnap(e, owner) });

/** What GET /api/defense answers; an owner with no record gets zeros (nothing is created by a look). */
export function defenseView(playerId: string) {
  const rec = Object.hasOwn(db.defense, playerId) ? db.defense[playerId] : null;
  if (!rec) return { wins: 0, losses: 0, total: { wins: 0, losses: 0 }, latest: [] };
  const seen = rec.seenWins + rec.seenLosses;
  return {
    // not shown to the owner yet
    wins: rec.wins - rec.seenWins,
    losses: rec.losses - rec.seenLosses,
    // every result so far: send these back to POST /api/defense/seen once the owner has read the card
    total: { wins: rec.wins, losses: rec.losses },
    // newest first; `fresh` marks the ones not shown yet
    latest: rec.log.map((e) => entryView(e, seen, playerId)).reverse(),
  };
}

export function handleDefenseGet(q: URLSearchParams, ip: string): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  if (!allow('defget:' + ip, GETS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  return { status: 200, json: defenseView(playerId) };
}

/**
 * Mark results as shown, up to the totals the client read (so a result that arrived after its GET stays new).
 * The totals only ever move forward and never past what exists. `newly` is what this call marked (for the event log).
 */
export function handleDefenseSeen(raw: unknown, ip: string): Res & { newly?: { wins: number; losses: number } } {
  const body = raw && typeof raw === 'object' ? (raw as { playerId?: unknown; wins?: unknown; losses?: unknown }) : {};
  const playerId = cleanId(body.playerId);
  const int = (x: unknown) => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : null);
  const wins = int(body.wins);
  const losses = int(body.losses);
  if (!playerId || wins === null || losses === null) return bad('bad request');
  if (!allow('defseen:' + ip, SEEN_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const rec = Object.hasOwn(db.defense, playerId) ? db.defense[playerId] : null;
  if (!rec) return { status: 200, json: { ok: true, ...defenseView(playerId) } }; // nothing to mark, nothing created
  if (!allow('defseen:' + playerId, SEEN_PER_PLAYER_HOUR, 3_600_000)) return bad('too many requests, slow down', 429);
  const w = Math.max(rec.seenWins, Math.min(rec.wins, wins));
  const l = Math.max(rec.seenLosses, Math.min(rec.losses, losses));
  const newly = { wins: w - rec.seenWins, losses: l - rec.seenLosses };
  if (newly.wins || newly.losses) {
    rec.seenWins = w;
    rec.seenLosses = l;
    rec.t = Date.now();
    save();
  }
  return { status: 200, json: { ok: true, ...defenseView(playerId) }, ...(newly.wins || newly.losses ? { newly } : {}) };
}
