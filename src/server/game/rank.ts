// Moon Points, the season board, titles and the name card (server side of src/shared/rank.ts).
// The server decides every number; the browser only shows them. Cosmetic only: nothing here touches a fight.
import * as RK from '../../shared/rank';
import { SEASON, TOWER_BOARD, db, playersRev, type MoonRec, type Player } from '../store';
import { BUILDING_IDS, RUIN_LV } from '../../sim/farm';
import { DAILY_STEPS } from '../../shared/daily';

/**
 * MOON_START (ISO date, env): Moon Points count from then on (owner decision 2026-12-01: they start with the next
 * season, everyone at 0). Unset or not a date = not set yet. Read on every call, so a restart is all a change needs.
 */
export function moonStart(): number | null {
  const t = Date.parse(process.env.MOON_START ?? '');
  return Number.isFinite(t) ? t : null;
}
/** are Moon Points counting at `now`? */
export function moonGate(now: number): RK.MoonGate {
  const start = moonStart();
  return { on: start !== null && now >= start, start };
}
export const moonOn = (now: number) => moonGate(now).on;

/**
 * this season's Moon record of a player, or none: another season's record, any record while Moon Points are off,
 * and a record made before MOON_START (older data stays in the file untouched, it just does not count)
 */
export function moonOf(p: Player | undefined, now = Date.now()): MoonRec | null {
  const m = p?.moon;
  if (!m || m.season !== SEASON) return null;
  const g = moonGate(now);
  return g.on && g.start !== null && (m.since ?? -Infinity) >= g.start ? m : null;
}

/** the season start boost runs from MOON_START (before it there are no points to boost) */
export const multNow = (now: number) => {
  const g = moonGate(now);
  return g.on && g.start !== null ? RK.seasonMult(now - g.start) : 1;
};

// ---------- the season board (sorted once per change, not per request) ----------
let rev = 0;
let board: { season: string; rev: number; prev: number; gate: string; ids: string[]; place: Map<string, number> } | null = null;
/** call after any change to Moon Points (or a player record going away) */
export const moonChanged = () => void rev++;
function boardNow() {
  // the gate is part of the key: the board fills the moment MOON_START passes (or empties if it moves)
  const g = moonGate(Date.now());
  const gate = `${g.on}:${g.start}`;
  if (board && board.season === SEASON && board.rev === rev && board.prev === playersRev && board.gate === gate) return board;
  const ids = Object.keys(db.players).filter((id) => (moonOf(db.players[id])?.runs ?? 0) > 0);
  ids.sort((a, b) => {
    const x = db.players[a].moon!;
    const y = db.players[b].moon!;
    return y.pts - x.pts || x.t - y.t || (a < b ? -1 : 1);
  });
  board = { season: SEASON, rev, prev: playersRev, gate, ids, place: new Map(ids.map((id, i) => [id, i + 1])) };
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
/**
 * The town's first week (web/features/tutorial/firstWeek.ts), from the server's own records: every landmark repaired,
 * one at Lv3, an egg hatched (a look owned), a Moon Sprint with 5 wins or a Classic run with 7+, the first Moon Gift
 * chest (7 claims). The browser shows the same goals; this decides the title.
 */
export const WEEK_CLASSIC_WINS = 7;
function townWeekDone(playerId: string): boolean {
  const f = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
  if (!f || !BUILDING_IDS.every((b) => f.lv[b] > RUIN_LV) || !BUILDING_IDS.some((b) => f.lv[b] >= 3) || !f.cosmetics.length) return false;
  const gift = Object.hasOwn(db.daily, playerId) ? db.daily[playerId] : undefined;
  if (!gift || gift.n < DAILY_STEPS) return false;
  return db.runs.some((r) => r.playerId === playerId && (r.rules === 'sprint' ? r.wins >= 5 : r.wins >= WEEK_CLASSIC_WINS));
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
    townWeek: townWeekDone(playerId),
    eventBadges: Object.hasOwn(db.eventRewards, playerId) ? db.eventRewards[playerId].kinds.length : 0,
  };
}
/** every title a player holds right now (title_earned telemetry compares it before and after a run or a climb) */
export const titlesOf = (playerId: string): RK.TitleId[] => RK.titlesEarned(featsOf(playerId));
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
    place: f.place, badges: shownBadges(p, RK.badgesEarned(f)), frame, ...(moonOn(Date.now()) ? {} : { off: true as const }),
  };
}
/** everything the profile page needs about rank and looks */
export function rankView(playerId: string, now: number) {
  const p = Object.hasOwn(db.players, playerId) ? db.players[playerId] : undefined;
  const m = moonOf(p);
  const f = featsOf(playerId);
  const r = RK.rankOf(m?.pts ?? 0, f.place);
  return {
    moon: moonGate(now), season: SEASON, mult: multNow(now), pts: m?.pts ?? 0, peak: m?.peak ?? 0, runs: m?.runs ?? 0,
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
/**
 * a finished Ranked run moves the player's Moon Points (the caller saves). `wins` = the wins that count.
 * null = Moon Points are off (before MOON_START): nothing is written.
 */
export function onRankedFinish(p: Player, wins: number, now: number): MoonResult | null {
  const g = moonGate(now);
  if (!g.on || g.start === null) return null;
  // a record from before MOON_START (or another season) does not count: start again at 0 (it is replaced)
  const m: MoonRec = moonOf(p, now) ?? { season: SEASON, pts: 0, peak: 0, runs: 0, frames: [], t: now, since: g.start };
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
    const x = moonOf(db.players[id], now);
    if (!x || x.pts < RK.TIER_BY_ID.blood.at || x.frames.includes('king')) continue;
    x.frames.push('king');
    if (id === p.id) res.frame = 'king';
  }
  return res;
}
