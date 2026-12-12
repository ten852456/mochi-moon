// Moon Duel: one short fight a day, outside the Arena, and the rematch of a lost defense.
//   GET  /api/duel?playerId=…                       today's state, the streak, my saved builds to pick from
//   POST /api/duel {playerId, build}                 run one duel with one of MY saved builds (its id from the GET)
//   POST /api/duel {playerId, rematch}               fight the build that beat one of my saved builds again
// A saved build is the snapshot the fight route keeps of every run day it ran (routes/fight.ts): the server validated
// it then (validateBuild + spendCheck), so a duel never takes a build from the client. The opponent is another
// player's saved build of the same run day, closest in rating (the Arena's own matchmaking), else an AI of that day.
// The fight is the same `simulate` an Arena fight uses. A saved Moon Sprint build (src/sim/rules.ts) duels by its own
// rules: it meets saved Sprint builds or a Sprint AI, never a Classic build (the pools are apart, as in the Arena).
// The first duel of a Bangkok day is the counted one: it pays a little wood into the town (more on a win) and moves
// the count of duel days (a missed day pauses it, never resets it). Every later duel that day is practice: it pays nothing.
// A rematch (`rematch`: the number `n` of a lost entry of GET /api/defense) fights the build that beat one of my
// saved builds, once per entry, while that build still exists. My side is my saved build of that run day (the hero
// that lost first), else my build of the nearest day. It pays nothing and never uses the day's counted duel.
// Outside the Arena (arena equality): a duel reads saved builds and writes only the duel record, the town's wood
// and the replay. It moves no rating, no defense counter, no run, no ticket, no stardust, and tells no other player.
// Identity is the game's own: the playerId is the secret (docs/API.md "Ids and names").
import { randomInt, randomUUID } from 'node:crypto';
import { SIM_VERSION, simCarries, simulate } from '../../sim/combat';
import { rulesOf } from '../../sim/rules';
import { bkDay } from '../../sim/farm';
import { HEROES_BY_ID } from '../../sim/heroes';
import type { Build } from '../../sim/types';
import { ledgerAdd } from '../game/ledger';
import { aiBuildFor, avoidMirror, candidates, closest, lineOf, tierFor } from '../game/match';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { db, save, type BotTier, type DuelRec, type FightRec, type Snapshot } from '../store';
import { rematchSnap } from './defense';
import { allow } from './site';

/** wood for the day's counted duel: a win, and anything else (a loss or a draw) */
export const DUEL_WIN_WOOD = 12;
export const DUEL_LOSS_WOOD = 5;
/** the card shows the duel days on this many pips (a week of them); the count itself keeps going */
export const DUEL_STREAK_DAYS = 7;
/** practice duels and rematches a player may run a day */
export const DUEL_PRACTICE_PER_DAY = 30;
/** saved builds offered to pick from: the last day of each of my newest runs */
export const DUEL_BUILDS = 6;
const GETS_PER_MIN = 120;
const DUELS_PER_MIN = 30;

const recOf = (playerId: string): DuelRec | null => (Object.hasOwn(db.duels, playerId) ? db.duels[playerId] : null);
/**
 * Days with a counted duel, in all (retention design 2026-12-12: a count that a missed day resets reads as a debt, the
 * day it breaks is the day people quit; so a missed day pauses it, like the Moon Gift's track). The field keeps its old
 * name `streak`: a record from before goes on from the days in a row it had.
 */
const streakNow = (rec: DuelRec | null) => rec?.streak ?? 0;
const practiceUsed = (rec: DuelRec | null, now: number) => (rec && rec.pDay === bkDay(now) ? rec.practice : 0);

/** my saved builds, newest first */
const buildsOf = (playerId: string) => db.snapshots.filter((s) => s.playerId === playerId && simCarries(s.v) && !!HEROES_BY_ID[s.build.hero]).sort((a, b) => b.createdAt - a.createdAt);
/** the pick list: each run's last saved day (its finished build), newest run first */
function pickList(playerId: string): Snapshot[] {
  const last = new Map<string, Snapshot>();
  for (const s of buildsOf(playerId)) if (!last.has(s.runId) || last.get(s.runId)!.day < s.day) last.set(s.runId, s);
  return [...last.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, DUEL_BUILDS);
}
/** my side of a rematch: my saved build of that run day (the hero that lost first), else of the nearest day; newest first */
function rematchBuild(playerId: string, day: number, hero: string, rules: string): Snapshot | undefined {
  const rank = (s: Snapshot) => Math.abs(s.day - day) * 2 + (s.build.hero === hero ? 0 : 1);
  // only my builds of the rules the lost fight was fought by (a Sprint build never meets a Classic one)
  return buildsOf(playerId).filter((s) => rulesOf(s.build).id === rules).reduce<Snapshot | undefined>((best, s) => (!best || rank(s) < rank(best) ? s : best), undefined);
}

/** What GET /api/duel answers (a look creates nothing). */
export function duelView(playerId: string, now = Date.now()) {
  const rec = recOf(playerId);
  const done = !!rec && rec.day === bkDay(now);
  return {
    /** the game day (Bangkok); the counted duel comes back when it turns */
    day: bkDay(now),
    done,
    ...(done ? { won: rec.won } : {}),
    streak: streakNow(rec),
    streakDays: DUEL_STREAK_DAYS,
    reward: { win: { wood: DUEL_WIN_WOOD }, loss: { wood: DUEL_LOSS_WOOD } },
    practiceLeft: Math.max(0, DUEL_PRACTICE_PER_DAY - practiceUsed(rec, now)),
    builds: pickList(playerId).map((s) => ({ id: s.id, day: s.day, hero: s.build.hero, line: lineOf(s.build), skills: s.build.skills.length, ...(s.shiny ? { shiny: true } : {}), ...(s.build.rules ? { rules: s.build.rules } : {}) })),
  };
}

export function handleDuelGet(q: URLSearchParams, ip: string): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  if (!allow('duelget:' + ip, GETS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  return { status: 200, json: duelView(playerId) };
}

/** `done` is what the route logs as the `duel_done` event (never sent). */
export function handleDuel(raw: unknown, ip: string, now = Date.now()): Res & { done?: { won: boolean; counted: boolean; rematch: boolean } } {
  const body = raw && typeof raw === 'object' ? (raw as { playerId?: unknown; build?: unknown; rematch?: unknown }) : {};
  const playerId = cleanId(body.playerId);
  const rematchN = body.rematch === undefined ? null : Number.isInteger(body.rematch) && (body.rematch as number) > 0 ? (body.rematch as number) : 0;
  const rematch = rematchN !== null;
  // one or the other: a duel names my build, a rematch names the lost entry (the server picks my side)
  const buildId = rematch ? (body.build === undefined ? '' : null) : cleanId(body.build);
  if (!playerId || buildId === null || rematchN === 0) return bad('bad request');
  if (!allow('duel:' + ip, DUELS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const entry = rematch ? (Object.hasOwn(db.defense, playerId) ? db.defense[playerId].log.find((e) => e.n === rematchN) : undefined) : undefined;
  const oppSnap = entry ? rematchSnap(entry, playerId) : undefined;
  if (rematch && (!entry || !oppSnap)) return { status: 409, json: { error: 'this rematch is no longer there', code: 'no_rematch' } };
  // only a build the server saved for THIS player (one answer for "not yours" and "gone": ids of others stay unknown)
  const mine = rematch ? rematchBuild(playerId, oppSnap!.day, entry!.hero, rulesOf(oppSnap!.build).id) : buildsOf(playerId).find((s) => s.id === buildId);
  if (!mine) return { status: 404, json: { error: 'no such saved build of yours', code: 'no_build' } };

  const today = bkDay(now);
  const prev = recOf(playerId);
  const counted = !rematch && prev?.day !== today;
  if (!counted && practiceUsed(prev, now) >= DUEL_PRACTICE_PER_DAY) return { status: 429, json: { error: 'no more practice duels today', code: 'practice_limit' } };

  // the other side
  let day = mine.day;
  let opp: { name: string; build: Build; ai: boolean; tier?: BotTier; shiny?: boolean };
  if (oppSnap) {
    // the run day of the fight that was lost: the recorded build fights as it did then
    day = oppSnap.day;
    opp = { name: oppSnap.name, build: oppSnap.build, ai: false, ...(oppSnap.shiny ? { shiny: true } : {}) };
  } else {
    // the Arena's matchmaking for that build's day and rating: never my own builds; no run, so no "already met" list
    const rules = rulesOf(mine.build).id;
    const { pool } = candidates({ day, rating: mine.rating, runId: mine.runId, playerId, rules });
    if (pool.length) {
      const all = closest(pool);
      const other = all.filter((s) => s.build.hero !== mine.build.hero);
      const near = other.length && avoidMirror(day, mine.build.hero, randomInt(0, 2) / 2) ? other : all;
      const snap: Snapshot = near[randomInt(0, near.length)];
      opp = { name: snap.name, build: snap.build, ai: false, ...(snap.shiny ? { shiny: true } : {}) };
    } else {
      const tier = tierFor(day, mine.rating, 0);
      const build = aiBuildFor(day, randomInt(0, 2 ** 32 - 1), tier, avoidMirror(day, mine.build.hero, randomInt(0, 2) / 2), rules);
      opp = { name: `AI · ${HEROES_BY_ID[build.hero].name}`, build, ai: true, tier };
    }
  }

  const seed = randomInt(0, 2 ** 32 - 1);
  const result = simulate(mine.build, opp.build, seed, day);
  const won = result.winner === 0;

  // from here the duel is on record
  const rec: DuelRec = prev ?? (db.duels[playerId] = { day: '', won: false, streak: 0, wins: 0, losses: 0, pDay: '', practice: 0, t: now });
  let wood = 0;
  if (counted) {
    rec.streak++; // every counted day adds one; a missed day never takes any away
    rec.day = today;
    rec.won = won;
    if (won) rec.wins++;
    else rec.losses++;
    // the reward goes to the town, like the Tower's ore: a player with no town yet gets none (a duel never makes one)
    const farm = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
    if (farm) {
      wood = won ? DUEL_WIN_WOOD : DUEL_LOSS_WOOD;
      farm.res.wood += wood;
      ledgerAdd('wood', 'mint', wood);
    }
  } else {
    if (rec.pDay !== today) [rec.pDay, rec.practice] = [today, 0];
    rec.practice++;
    if (entry) entry.re = true;
  }
  rec.t = now;

  // the counted duel keeps a replay (one a player a day); practice and rematch are replayed from the answer only
  const fight: FightRec = {
    id: counted ? randomUUID().slice(0, 8) : '', day, seed,
    a: { name: mine.name, build: mine.build }, b: { name: opp.name, build: opp.build, ai: opp.ai, ...(opp.tier ? { tier: opp.tier } : {}) },
    winner: result.winner, v: SIM_VERSION, createdAt: now,
  };
  if (counted) db.fights.push(fight);
  save();

  const { createdAt: _at, ...replay } = fight;
  return {
    status: 200,
    json: {
      counted, rematch, won, draw: result.winner === -1,
      /** what this duel paid into the town (nothing for practice, a rematch, or a player with no town) */
      paid: { wood },
      /** the fight, in the shape of GET /api/replay/:id (the browser replays it from the seed); `id` is '' when not kept */
      fight: replay,
      opponent: { name: opp.name, ai: opp.ai, ...(opp.tier ? { tier: opp.tier } : {}), line: lineOf(opp.build), ...(opp.shiny ? { shiny: true } : {}) },
      ...duelView(playerId, now),
    },
    done: { won, counted, rematch },
  };
}
