// Moon Points, the season board, titles and the name card (server side of src/shared/rank.ts).
// The server decides every number; the browser only shows them. Cosmetic only: nothing here touches a fight.
import * as RK from '../../shared/rank';
import { SEASON, TOWER_BOARD, db, playersRev, type MoonRec, type Player } from '../store';

/** this season's Moon record of a player (another season's = none) */
export const moonOf = (p: Player | undefined): MoonRec | null => (p?.moon && p.moon.season === SEASON ? p.moon : null);

/** when the season's Moon Points started: SEASON_START (ISO date) if set, else the first Ranked finish (recorded) */
export function seasonStart(now: number): number {
  const env = Date.parse(process.env.SEASON_START ?? '');
  if (Number.isFinite(env)) return env;
  const rec = Object.hasOwn(db.seasons, SEASON) ? db.seasons[SEASON] : undefined;
  return rec?.start ?? now;
}
/** the boost on positive points right now */
export const multNow = (now: number) => RK.seasonMult(now - seasonStart(now));

// ---------- the season board (sorted once per change, not per request) ----------
let rev = 0;
let board: { season: string; rev: number; prev: number; ids: string[]; place: Map<string, number> } | null = null;
/** call after any change to Moon Points (or a player record going away) */
export const moonChanged = () => void rev++;
function boardNow() {
  if (board && board.season === SEASON && board.rev === rev && board.prev === playersRev) return board;
  const ids = Object.keys(db.players).filter((id) => (moonOf(db.players[id])?.runs ?? 0) > 0);
  ids.sort((a, b) => {
    const x = db.players[a].moon!;
    const y = db.players[b].moon!;
    return y.pts - x.pts || x.t - y.t || (a < b ? -1 : 1);
  });
  board = { season: SEASON, rev, prev: playersRev, ids, place: new Map(ids.map((id, i) => [id, i + 1])) };
  return board;
}
/** 1-based place on this season's board, null when not on it */
export const placeOf = (playerId: string) => boardNow().place.get(playerId) ?? null;
export const boardSize = () => boardNow().ids.length;
/** the board's player ids, best first (read only) */
export const boardIds = (): readonly string[] => boardNow().ids;

// ---------- feats, titles, badges, the card ----------
function towerBest(playerId: string): number {
  const b = Object.hasOwn(db.towerBoard, TOWER_BOARD) ? db.towerBoard[TOWER_BOARD] : undefined;
  const r = b && Object.hasOwn(b, playerId) ? b[playerId] : undefined;
  if (!r) return 0;
  const s = Math.max(r.pure?.s ?? 0, r.fair?.s ?? 0, ...r.full.map((x) => x.s));
  return Math.floor(s / 1e6);
}
export function featsOf(playerId: string): RK.Feats {
  const p = Object.hasOwn(db.players, playerId) ? db.players[playerId] : undefined;
  const m = moonOf(p);
  const tw = Object.hasOwn(db.tower, playerId) ? db.tower[playerId] : undefined;
  return {
    towerClears: tw && tw.season === SEASON ? tw.firstClears : [],
    peak: m?.peak ?? 0,
    place: m && m.runs > 0 ? placeOf(playerId) : null,
    tenWins: p?.tenWins ?? 0,
    bestStreak: p?.bestStreak ?? 0,
    towerBest: towerBest(playerId),
  };
}
/**
 * The title shown: the one picked while it is still held; none picked yet, or a pick no longer held (a place title
 * after dropping out of the top 100), shows the best earned (the last in TITLES order). '' = the player chose none.
 */
function shownTitle(p: Player | undefined, earned: RK.TitleId[]): RK.TitleId | null {
  if (p?.title === '') return null;
  if (p?.title && earned.includes(p.title)) return p.title;
  return earned.at(-1) ?? null;
}
function shownBadges(p: Player | undefined, earned: RK.Badge[]): RK.Badge[] {
  if (!p?.badges) return earned.slice(0, RK.BADGE_SLOTS);
  return p.badges.map((id) => earned.find((b) => b.id === id)).filter((b): b is RK.Badge => !!b).slice(0, RK.BADGE_SLOTS);
}
export function cardOf(playerId: string, fallbackName = 'player'): RK.NameCard {
  const p = Object.hasOwn(db.players, playerId) ? db.players[playerId] : undefined;
  const m = moonOf(p);
  const f = featsOf(playerId);
  const r = RK.rankOf(m?.pts ?? 0, f.place);
  const frames = m?.frames ?? [];
  const frame = (r.tier === 'king' ? 'king' : [...RK.TIERS].reverse().find((t) => frames.includes(t.id))?.id) ?? null;
  return {
    name: p?.name ?? fallbackName, title: shownTitle(p, RK.titlesEarned(f)), tier: r.tier, step: r.step, pts: m?.pts ?? 0,
    place: f.place, badges: shownBadges(p, RK.badgesEarned(f)), frame,
  };
}
/** everything the profile page needs about rank and looks */
export function rankView(playerId: string, now: number) {
  const p = Object.hasOwn(db.players, playerId) ? db.players[playerId] : undefined;
  const m = moonOf(p);
  const f = featsOf(playerId);
  const r = RK.rankOf(m?.pts ?? 0, f.place);
  return {
    season: SEASON, mult: multNow(now), pts: m?.pts ?? 0, peak: m?.peak ?? 0, runs: m?.runs ?? 0,
    tier: r.tier, step: r.step, checkpoint: RK.checkpointOf(m?.peak ?? 0), next: r.next, place: f.place, players: boardSize(),
    titles: RK.titlesEarned(f), title: p?.title ?? null, badges: RK.badgesEarned(f), picked: p?.badges ?? null,
    stats: { runs: p?.runs ?? 0, tenWins: f.tenWins, bestStreak: f.bestStreak, towerBest: f.towerBest },
    card: cardOf(playerId),
  };
}

// ---------- a finished run ----------
/** the longest run of won days in a run's day results */
export function streakOf(days: Record<string, 0 | 1 | 2>): number {
  let best = 0;
  let cur = 0;
  for (const d of Object.keys(days).map(Number).sort((a, b) => a - b)) {
    cur = days[d] === 1 ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  return best;
}
export interface MoonResult {
  before: number;
  after: number;
  delta: number;
  base: number;
  mult: number;
  checkpoint: number;
  /** a new step or tier (points only): the old and new rank */
  up?: { from: { tier: RK.TierId; step: number }; to: { tier: RK.TierId; step: number } };
  /** a name-plate frame won for the first time this season */
  frame?: RK.TierId;
}
/** a finished Ranked run moves the player's Moon Points (the caller saves). `wins` = the wins that count. */
export function onRankedFinish(p: Player, wins: number, now: number): MoonResult {
  if (!Object.hasOwn(db.seasons, SEASON)) db.seasons[SEASON] = { start: now };
  const m: MoonRec = moonOf(p) ?? { season: SEASON, pts: 0, peak: 0, runs: 0, frames: [], t: now };
  p.moon = m;
  const mult = multNow(now);
  const base = RK.basePoints(wins);
  const delta = RK.runPoints(wins, mult);
  const before = m.pts;
  const was = RK.rankOf(before);
  const next = RK.applyRun(m.pts, m.peak, delta);
  m.pts = next.pts;
  m.peak = next.peak;
  m.runs++;
  if (m.pts !== before || m.runs === 1) m.t = now;
  const is = RK.rankOf(m.pts);
  const res: MoonResult = { before, after: m.pts, delta: m.pts - before, base, mult, checkpoint: RK.checkpointOf(m.peak) };
  if (RK.rankOrder(is) > RK.rankOrder(was)) {
    res.up = { from: { tier: was.tier, step: was.step }, to: { tier: is.tier, step: is.step } };
    if (is.tier !== 'crescent' && !m.frames.includes(is.tier)) {
      m.frames.push(is.tier);
      res.frame = is.tier;
    }
  }
  moonChanged();
  // Moon Sovereign is a place, not points: anyone in the top 30 with Blood Moon points after this finish wins its
  // frame (kept for the season like every frame). Others' places move too (someone above may have dropped), so the
  // whole top 30 is checked, not only this player (Codex review).
  for (const id of boardIds().slice(0, RK.KING_TOP)) {
    const x = moonOf(db.players[id]);
    if (!x || x.pts < RK.TIER_BY_ID.blood.at || x.frames.includes('king')) continue;
    x.frames.push('king');
    if (id === p.id) res.frame = 'king';
  }
  return res;
}
