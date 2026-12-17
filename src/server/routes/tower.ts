// Tower API (v5.1 build plan tasks 8, 12 and 13, server side). Engine and rules: src/sim/tower.ts.
//   GET  /api/tower?playerId=…   today's floors, my climbs left and first clears, the board
//   POST /api/tower/climb {playerId, heroes: [front, middle, back], supplyRule?, supplies?, counted?}
// A team is 3 different owned heroes with a Hero Book Save; each brings the Seal and Kit equipped on it.
// Counted climbs: 1 a day, banked up to 3. The server draws the climb seed only after the team is locked (this
// request), so a counted climb cannot be re-rolled; it counts as soon as it runs. Practice: 30 a day, pays nothing,
// wears nothing, uses no supplies.
// One counted climb runs the same seed three times for the board: Pure (no Kit, no Seals), Fair (gear ≤ ×1.18) and
// Full (gear ≤ ×1.30, what the player has). Rewards and the log come from Full.
// Floors are designed monsters (src/sim/monsters.ts) drawn from the public day seed: the same for everyone all day.
import { randomInt } from 'node:crypto';
import { aiBuild } from '../../sim/bot';
import { HEROES_BY_ID } from '../../sim/heroes';
import { hashSeed } from '../../sim/rng';
import * as TW from '../../sim/tower';
import { LINES } from '../../sim/types';
import * as G from '../../shared/gear';
import * as V from '../../shared/vault';
import { ledgerAdd } from '../game/ledger';
import { cleanId } from '../game/validate';
import { titlesOf } from '../game/rank';
import { bad, type Res } from '../http/http';
import { GEAR_ON, SEASON, TOWER_BOARD, db, save, towerBoardRev, type TowerRec, type TowerRow, type TowerScore } from '../store';
import { allow } from './site';
import { ev } from './telemetry';
import { MARKET_OPEN, TEST_CLOCK_SCALE, rnd, vaultOf, vaultViewFor } from './vault';
import * as F from '../../sim/farm';
import { serverFloorLoot, type FloorLoot } from '../../shared/towerLoot';
import { ZONE_FLOORS } from '../../sim/towerGear';
import type { EggKind } from '../../sim/cosmetics';
import { CRAFTS_PER_DAY, CRAFT_COST, CRAFT_IDS, type CraftId } from '../../shared/craft';

export const BANK_MAX = 3;
export const PRACTICE_PER_DAY = 30;
/** a counted climb pays 2 ore per floor F1-15 (max 30) */
export const ORE_PER_FLOOR = 2;
/** F16-19 pay too with equipment (owner 2026-12-02) */
export const ORE_FLOORS = GEAR_ON ? 19 : 15;
/** weekly Moonstone: clearing F20 in a counted climb (the weekly cap is in vault.ts) */
export const MOON_FLOOR = 20;
/** first clears this season: these floors give 1 bound Moonstone each, outside the weekly cap [I] */
export const FIRST_CLEAR_MOON = [10, 20];
export const FIRST_CLEARS = [5, 10, 15, 20];

/** Kit wears 2 uses a counted climb, a Seal 1 */
export const KIT_WEAR = 2;
export const SEAL_WEAR = 1;
export const SUPPLY_TAKE_MAX = 2;
/** per IP: Tower page reads a minute, climbs a minute (each counted climb runs 3 climbs) */
const GETS_PER_MIN = 120;
const CLIMBS_PER_MIN = 60;
const FULL_KEEP = 7;

const today = (now: number) => V.dayOf(now, TEST_CLOCK_SCALE);

// ---------- floors ----------
/** a hero with no Save yet borrows a bot build for the taster (never kept, never counted) */
function loaner(hero: string) {
  const h = HEROES_BY_ID[hero];
  const second = LINES.find((l) => l !== h?.line) ?? 'hit';
  return aiBuild(hero, 9, [h?.line ?? 'hit', second], hashSeed('loaner', hero), 'normal');
}
const floorCache = new Map<string, TW.Floor[]>();
/** today's floors: the same for everyone all day (a pure function of the season and the day) */
export function floorsToday(now: number): TW.Floor[] {
  const day = today(now);
  const key = `${SEASON}:${day}`;
  const hit = floorCache.get(key);
  if (hit) return hit;
  // equipment rules (docs/design/TOWER_GEAR.md) come with the equipment switch
  const floors = TW.floorsFor(SEASON, day, GEAR_ON ? 3 : 2);
  floorCache.set(key, floors);
  if (floorCache.size > 4) floorCache.delete(floorCache.keys().next().value!);
  return floors;
}

// ---------- per-player state ----------
/** test tools (routes/testtools.ts): a test player's counted climbs, full */
export function fillTowerBank(playerId: string, now: number) {
  recOf(playerId, now, true)!.bank = BANK_MAX;
}
function recOf(playerId: string, now: number, create: boolean): TowerRec | null {
  const day = today(now);
  let r = Object.hasOwn(db.tower, playerId) ? db.tower[playerId] : undefined;
  if (r && r.season !== SEASON) r = undefined;
  if (!r) {
    if (!create) return null;
    r = db.tower[playerId] = { season: SEASON, day, bank: 1, practice: 0, firstClears: [], t: now };
    return r;
  }
  if (r.day !== day) {
    r.bank = Math.min(BANK_MAX, r.bank + Math.max(0, day - r.day));
    r.practice = 0;
    r.crafts = 0;
    r.day = day;
  }
  return r;
}
const leftOf = (r: TowerRec | null) => ({
  taster: !r?.taster,
  counted: r ? r.bank : 1, practice: r ? PRACTICE_PER_DAY - r.practice : PRACTICE_PER_DAY, bankMax: BANK_MAX,
  crafts: CRAFTS_PER_DAY - (r?.crafts ?? 0),
});

function boardOf(): Record<string, TowerRow> {
  return (db.towerBoard[TOWER_BOARD] ??= Object.create(null) as Record<string, TowerRow>);
}
/** the Full column: the average of a row's best 7 counted climbs, shown with the team of its best one */
const fullOf = (row: TowerRow): TowerScore | null =>
  row.full.length ? { s: Math.round(row.full.slice(0, FULL_KEEP).reduce((a, b) => a + b.s, 0) / Math.min(FULL_KEEP, row.full.length)), team: row.full[0].team, t: row.full[0].t } : null;
type BoardLine = { id: string; name: string; team: string[]; floor: number; score: number };
/** the top 20 of each column, rebuilt only after a counted climb (a GET does not sort 20,000 rows) */
let top: { season: string; rev: number; cols: Record<'pure' | 'fair' | 'full', BoardLine[]> } | null = null;
function topCols() {
  if (top?.season === SEASON && top.rev === towerBoardRev) return top.cols;
  const rows = Object.entries(boardOf());
  const col = (get: (r: TowerRow) => TowerScore | null) =>
    rows
      .map(([id, r]) => ({ id, r, x: get(r) }))
      .filter((v): v is { id: string; r: TowerRow; x: TowerScore } => !!v.x && v.x.s > 0)
      .sort((a, b) => b.x.s - a.x.s || a.x.t - b.x.t)
      .slice(0, 20)
      .map((v) => ({ id: v.id, name: v.r.name, team: v.x.team, floor: Math.floor(v.x.s / 1e6), score: v.x.s }));
  top = { season: SEASON, rev: towerBoardRev, cols: { pure: col((r) => r.pure), fair: col((r) => r.fair), full: col(fullOf) } };
  return top.cols;
}
/** the main (Fair) column's top 20 with player ids, and this player's own Fair score (the leaderboard page's Tower tab) */
export function towerFairTop(playerId: string) {
  const mine = Object.hasOwn(boardOf(), playerId) ? boardOf()[playerId] : undefined;
  const s = mine?.fair?.s ?? 0;
  const t = mine?.fair?.t ?? 0;
  // my place: the rows ahead of mine in the board's own order (better score, or the same score set earlier), +1
  const place = s ? Object.entries(boardOf()).reduce((n, [id, r]) => {
    const rs = r.fair?.s ?? 0;
    const rt = r.fair?.t ?? 0;
    return n + (id !== playerId && (rs > s || (rs === s && rt < t)) ? 1 : 0);
  }, 1) : 0;
  return { rows: topCols().fair, mine: s, place, players: Object.keys(boardOf()).length };
}
function boardView(playerId: string) {
  const cols = topCols();
  const me = (xs: BoardLine[]) => xs.map(({ id, ...x }) => ({ ...x, me: id === playerId }));
  const mine = Object.hasOwn(boardOf(), playerId) ? boardOf()[playerId] : undefined;
  return {
    pure: me(cols.pure),
    fair: me(cols.fair),
    full: me(cols.full),
    mine: mine ? { pure: mine.pure?.s ?? 0, fair: mine.fair?.s ?? 0, full: fullOf(mine)?.s ?? 0, climbs: mine.full.length } : null,
  };
}

const floorView = (f: TW.Floor) => ({ n: f.n, mods: f.mods, monster: f.monster, kind: f.kind });

export function handleTowerGet(q: URLSearchParams, ip: string): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  if (!allow('towerget:' + ip, GETS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const now = Date.now();
  const r = recOf(playerId, now, false);
  const used = !!vaultOf(playerId, now, false)?.taster;
  return {
    status: 200,
    json: {
      season: SEASON, day: today(now), floors: floorsToday(now).map(floorView), left: { ...leftOf(r), ...(used ? { taster: false } : {}) },
      firstClears: r?.firstClears ?? [], board: boardView(playerId),
      craft: { cost: CRAFT_COST, perDay: CRAFTS_PER_DAY },
      rules: { floors: TW.TOWER_FLOORS, restEvery: TW.REST_EVERY, supplyMax: SUPPLY_TAKE_MAX, kitWear: KIT_WEAR, sealWear: SEAL_WEAR, oreFloors: ORE_FLOORS, orePerFloor: ORE_PER_FLOOR, moonFloor: MOON_FLOOR, firstClearMoon: FIRST_CLEAR_MOON },
    },
  };
}

/**
 * Board score: floor cleared × 1e6, then the tie-break: how close the team came on the floor that stopped it
 * (monster HP taken, ppm of its max), or, on a full clear, the team's HP left at the end of the last fight (ppm of its
 * max; `c.hp` is after the F20 rest, which heals every hero standing to full: Codex review 2026-12-01).
 */
const score = (c: TW.Climb) => {
  const last = c.floors.at(-1);
  if (!last) return 0;
  let tie = 0;
  if (!last.cleared) {
    if (last.foeMax > 0) tie = Math.round(((last.foeMax - last.foe) * 999_999) / last.foeMax);
  } else {
    const total = last.maxHp.reduce((a, b) => a + b, 0);
    tie = Math.round((last.hp[1].reduce((a, b) => a + b, 0) * 999_999) / Math.max(1, total));
  }
  return c.reached * 1e6 + Math.max(0, Math.min(999_999, tie));
};

export function handleTowerClimb(raw: unknown, ip: string): Res {
  const body = (raw ?? {}) as Record<string, unknown>;
  const playerId = cleanId(body.playerId);
  if (!playerId) return bad('bad request');
  if (!allow('towerclimb:' + ip, CLIMBS_PER_MIN, 60_000)) return bad('too many climbs, slow down', 429);
  // the onboarding taster: 1 floor, once per account, free; heroes without a Save borrow a bot build
  const taster = body.taster === true;
  const counted = !taster && body.counted === true;
  const ids = body.heroes;
  if (!Array.isArray(ids) || ids.length !== 3 || !ids.every((h) => typeof h === 'string') || new Set(ids).size !== 3) return bad('pick 3 different heroes');
  const rule = body.supplyRule === undefined ? 'auto' : body.supplyRule;
  if (rule !== 'auto' && rule !== 'heartsOnly' && rule !== 'none') return bad('bad supplyRule');
  const want = (body.supplies ?? {}) as Record<string, unknown>;
  const take = { ration: want.ration ?? 0, spareHeart: want.spareHeart ?? 0 };
  if (!Object.values(take).every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= SUPPLY_TAKE_MAX)) return bad(`take 0-${SUPPLY_TAKE_MAX} of each supply`);
  const now = Date.now();
  const v = vaultOf(playerId, now, false);
  if (!v) return { status: 409, json: { error: 'no Hero Book yet: finish a run first' } };
  const owned = Object.hasOwn(db.farms, playerId) ? db.farms[playerId].owned : F.STARTERS;
  for (const h of ids as string[]) {
    if (!owned.includes(h)) return { status: 409, json: { error: `you do not own ${h}` } };
    if (!v.saves[h] && !taster) return { status: 409, json: { error: `${h} has no Save in the Hero Book` } };
  }
  const supplies = { ration: take.ration as number, spareHeart: take.spareHeart as number };
  if (supplies.ration > v.supplies.ration || supplies.spareHeart > v.supplies.spareHeart) return { status: 409, json: { error: 'not enough supplies' } };
  const r = recOf(playerId, now, true)!;
  if (taster && (r.taster || v.taster)) return { status: 409, json: { error: 'the taster was used', left: { ...leftOf(r), taster: false } } };
  if (!taster && (counted ? r.bank < 1 : r.practice >= PRACTICE_PER_DAY)) {
    return { status: 409, json: { error: counted ? 'no counted climb left today' : 'no practice climbs left today', left: leftOf(r) } };
  }
  const gear = (ids as string[]).map((h) => ({ seal: v.seals.find((s) => s.on === h), kit: v.kit.find((k) => k.on === h) }));
  const team: TW.TowerTeam = {
    heroes: (ids as string[]).map((h, i) => ({
      build: v.saves[h]?.build ?? loaner(h),
      ...(gear[i].seal ? { seal: { line: gear[i].seal!.line, grade: gear[i].seal!.grade, roll: gear[i].seal!.roll, timing: gear[i].seal!.timing, ...(gear[i].seal!.mutated ? { mutated: true } : {}) } } : {}),
      ...(GEAR_ON ? { gear: G.gearSetOf(v, h) } : {}),
      ...(gear[i].kit ? { kit: { tier: gear[i].kit!.tier, ...(gear[i].kit!.line ? { line: gear[i].kit!.line } : {}) } } : {}),
    })) as TW.TowerTeam['heroes'],
    supplyRule: rule,
    supplies,
  };
  const floors = floorsToday(now);
  // the seed is drawn now, after the team is locked: a counted climb cannot be re-rolled
  const seed = randomInt(0, 2 ** 32 - 1);
  // the guiding lantern (equipment rules): weaker monsters in the zones it lights, never on a board column
  const light = GEAR_ON && !taster ? G.lightOf(v) : undefined;
  let full: TW.Climb;
  try {
    full = TW.climb(team, floors, seed, { band: 'full', ...(taster ? { upTo: 1 } : {}), ...(light ? { light } : {}) });
  } catch (e) {
    return bad(String((e as Error).message ?? e));
  }
  const rewards: { ore: number; moonstone: number; firstClear: number[]; eggs: EggKind[]; eggsMissed: number; gear?: G.DropOut[]; broke?: string[]; light?: { zone: number; shards: number }; floors?: FloorLoot[] } = { ore: 0, moonstone: 0, firstClear: [], eggs: [], eggsMissed: 0 };
  let columns: { pure: number; fair: number; full: number } | undefined;
  // telemetry: the titles held before this climb (a first clear may earn one)
  const titles0 = counted ? titlesOf(playerId) : [];
  const eggsAt = new Map<number, { got: ('tower' | 'boss')[]; missed: number }>();
  if (counted) {
    r.bank--;
    const pure = TW.climb(team, floors, seed, { band: 'pure' });
    const fair = TW.climb(team, floors, seed, { band: 'fair' });
    // the board and the weekly Moonstone count the climb at full strength
    const plain = light ? TW.climb(team, floors, seed, { band: 'full' }) : full;
    columns = { pure: score(pure), fair: score(fair), full: score(plain) };
    // wear: supplies used, Kit 2 uses, a Seal 1 use
    for (let i = 0; i < full.used.ration; i++) V.useSupply(v, 'ration', now);
    for (let i = 0; i < full.used.spareHeart; i++) V.useSupply(v, 'spareHeart', now);
    if (GEAR_ON) {
      const broke = G.wearGear(v, ids as string[], now);
      if (broke.length) rewards.broke = broke;
      rewards.gear = G.climbDrops(v, full.reached, rnd, now);
      const last = full.floors.at(-1);
      const lit = G.lightAfterClimb(v, { reached: full.reached, ...(last && !last.cleared ? { stop: { foe: last.foe, foeMax: last.foeMax } } : {}) }, now);
      if (lit?.shards) rewards.light = lit;
    }
    for (const g of gear) {
      // a Kit that could not be converted yet (full bag) gives nothing under rules 3, so it wears nothing
      if (g.kit && !GEAR_ON) V.wear(v, g.kit.id, KIT_WEAR, now);
      if (g.seal) V.wear(v, g.seal.id, SEAL_WEAR, now);
    }
    // ore and eggs go to the town: like an Arena run's eggs, they need one (a climb never creates it: the town's
    // first visit sets up its gift and ruins)
    const farm = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
    if (farm) {
      rewards.ore = ORE_PER_FLOOR * Math.min(ORE_FLOORS, full.reached);
      if (rewards.ore) {
        farm.res.ore += rewards.ore;
        ledgerAdd('ore', 'mint', rewards.ore);
      }
      // eggs: each cleared floor may drop one (a Tower egg from a monster, a Boss egg from a boss), more often higher up
      // floor by floor (the same rolls in the same order as one call), so each floor's eggs are known
      const roll = () => randomInt(0, 1_000_000) / 1_000_000;
      for (const x of full.floors) {
        const drop = F.towerEggs(farm, [{ n: x.n, boss: x.kind !== 'normal', cleared: x.cleared }], roll, now);
        rewards.eggs.push(...drop.got);
        rewards.eggsMissed += drop.missed;
        if (drop.got.length || drop.missed) eggsAt.set(x.n, { got: drop.got as ('tower' | 'boss')[], missed: drop.missed });
      }
    }
    if (plain.reached >= MOON_FLOOR) rewards.moonstone += V.grantMoonstone(v, 1, 'weekly', MARKET_OPEN, now, TEST_CLOCK_SCALE);
    for (const n of FIRST_CLEARS) {
      if (full.reached < n || r.firstClears.includes(n)) continue;
      r.firstClears.push(n);
      rewards.firstClear.push(n);
      if (FIRST_CLEAR_MOON.includes(n)) rewards.moonstone += V.grantMoonstone(v, 1, 'firstClear', MARKET_OPEN, now, TEST_CLOCK_SCALE);
    }
    rewards.floors = serverFloorLoot(full.floors, rewards, eggsAt, { ore: rewards.ore ? ORE_PER_FLOOR : 0, oreFloors: ORE_FLOORS, firstMoon: FIRST_CLEAR_MOON, top: MOON_FLOOR, zoneFloors: ZONE_FLOORS });
    // the board
    const board = boardOf();
    const name = Object.hasOwn(db.players, playerId) ? db.players[playerId].name : 'player';
    const row = Object.hasOwn(board, playerId) ? board[playerId] : (board[playerId] = { name, pure: null, fair: null, full: [], t: now });
    row.name = name;
    const sc = (x: number): TowerScore => ({ s: x, team: [...(ids as string[])], t: now });
    // a column keeps the team and the time of its own best (a tie keeps the earlier one)
    if (columns.pure > (row.pure?.s ?? 0)) row.pure = sc(columns.pure);
    if (columns.fair > (row.fair?.s ?? 0)) row.fair = sc(columns.fair);
    row.full = [...row.full, sc(columns.full)].sort((a, b) => b.s - a.s || a.t - b.t).slice(0, FULL_KEEP);
    row.t = now;
    top = null;
  } else if (taster) {
    r.taster = true;
    v.taster = true; // the account keeps it: a new season or a new Tower record does not give it again
  }
  else r.practice++;
  if (rewards.moonstone) ledgerAdd('moonstone', 'mint', rewards.moonstone);
  ev('tower_climb', playerId, { counted, reached: full.reached, team: (ids as string[]).join(','), setup: `${(ids as string[]).join(',')}|${rule}|${supplies.ration}${supplies.spareHeart}` });
  if (rewards.firstClear.length) for (const t of titlesOf(playerId)) if (!titles0.includes(t)) ev('title_earned', playerId, { title: t, from: 'tower' });
  r.t = now;
  save();
  return {
    status: 200,
    // the team and the floors it met, so the browser can replay any floor and try "what if" (deterministic)
    json: { day: today(now), counted, ...(taster ? { taster: true } : {}), seed, climb: full, team, ...(light ? { light } : {}), floorsFull: floors.slice(0, full.floors.length), ...(columns ? { columns } : {}), rewards, left: leftOf(r), floors: floors.map(floorView), moonstone: v.moonstone, supplies: v.supplies, ...(Object.hasOwn(db.farms, playerId) ? { res: db.farms[playerId].res } : {}), ...(GEAR_ON && !taster ? { vault: vaultViewFor(playerId, now) } : {}) },
  };
}

/**
 * POST /api/tower/craft {playerId, item}: make a Kit or a supply in the town. Pays wood / ore / crystal from the town
 * (all-or-nothing), adds the item to the account store; 4 crafts a day.
 */
export function handleTowerCraft(raw: unknown, ip: string): Res {
  const body = (raw ?? {}) as Record<string, unknown>;
  const playerId = cleanId(body.playerId);
  if (!playerId) return bad('bad request');
  if (!allow('towercraft:' + ip, CLIMBS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const item = body.item as CraftId;
  if (!CRAFT_IDS.includes(item)) return bad('bad item');
  // equipment comes from Tower drops only (owner 2026-12-03)
  if (GEAR_ON && (item === 'kit1' || item === 'kit2')) return bad('bad item');
  const farm = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
  if (!farm) return { status: 409, json: { error: 'no town yet' } };
  const now = Date.now();
  const r = recOf(playerId, now, true)!;
  if ((r.crafts ?? 0) >= CRAFTS_PER_DAY) return { status: 409, json: { error: 'no crafts left today', left: leftOf(r) } };
  const cost = CRAFT_COST[item];
  for (const k of ['wood', 'ore', 'crystal'] as const) if ((cost[k] ?? 0) > farm.res[k]) return { status: 409, json: { error: 'not enough resources' } };
  const v = vaultOf(playerId, now, true)!;
  const made = item === 'kit1' || item === 'kit2' ? V.addKit(v, { tier: item === 'kit1' ? 1 : 2 }, now) : V.addSupply(v, item, 1, now);
  if (typeof made === 'string') return { status: 409, json: { error: made } };
  for (const k of ['wood', 'ore', 'crystal'] as const) {
    const n = cost[k] ?? 0;
    if (!n) continue;
    farm.res[k] -= n;
    ledgerAdd(k, 'burn', n);
  }
  r.crafts = (r.crafts ?? 0) + 1;
  ev('craft', playerId, { item });
  r.t = now;
  save();
  return { status: 200, json: { item, left: leftOf(r), res: farm.res, vault: vaultViewFor(playerId, now) } };
}
