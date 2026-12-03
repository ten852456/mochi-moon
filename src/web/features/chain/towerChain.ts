// The Tower on chain, client side (chain mode, ?chain=1; program onchain/programs/mochi-game/src/climb.rs). The
// wallet's lasting Tower account holds the Hero Book (Saves from on-chain Arena runs) and the season's counted climbs;
// a season's public board holds the best climbs. The Tower screen and the Hero Book work unchanged: this file builds
// the same TowerView / VaultView / TowerClimbView the server sends (routes/tower.ts, routes/vault.ts).
//   counted climb  tower_lock (team locked, a banked climb spent) → VRF seed → tower_play again and again (floors;
//                  a long fight goes on in the next transaction) until the climb is paid. Any error, a reload or
//                  another tab: the climb's state is on chain, the next counted climb press carries it on.
//   practice       in the browser only (same engine, a random seed, pays nothing), as the taster
// Stage 3 teams are bare: no Seals, Kit, gear or supplies on chain yet (stage 4).
import { PublicKey, type TransactionInstruction } from '@solana/web3.js';
import { L } from '../../../shared/i18n';
import { CRAFT_COST } from '../../../shared/craft';
import { dayOf } from '../../../shared/vault';
import { aiBuild } from '../../../sim/bot';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import { hashSeed } from '../../../sim/rng';
import * as TW from '../../../sim/tower';
import { LINES, type Build, type Line } from '../../../sim/types';
import type { SaveView, TowerBoardLine, TowerClimbView, TowerView, VaultOpReq, VaultView } from '../../app/api';
import { buildOf, chainParts } from './chain';
import { chainFarm } from './townChain';

/** Tower offsets (8-byte discriminator + climb.rs Tower, 2,576 B) */
const T = {
  score: 8 + 16, best: 8 + 24, climbNo: 8 + 100, cursor: 8 + 104, seed: 8 + 108, season: 8 + 112, day: 8 + 116,
  climbSeason: 8 + 120, climbDay: 8 + 124, climbs: 8 + 128, runs: 8 + 136,
  state: 8 + 142, bank: 8 + 143, firstClears: 8 + 144, reached: 8 + 146, ore: 8 + 147, eggsGot: 8 + 148, eggsMissed: 8 + 149, firstNew: 8 + 150,
  team: 8 + 152, saves: 8 + 152 + 279 + 224, pending: 8 + 152 + 279 + 224 + 960,
};
const BUILD = 93, SAVE = 3 + BUILD, NH = 10;
const TS = { IDLE: 0, SEEDING: 1, CLIMBING: 2, DONE: 3 } as const;
const BANK_MAX = 3, ORE_PER_FLOOR = 2, ORE_FLOORS = 15, FIRST_CLEARS = [5, 10, 15, 20];
/** practice climbs a day (browser only: counted in this browser) */
const PRACTICE_PER_DAY = 30;
/** board offsets: magic, season, used, _r, then entries of 56 B (score, slot, player, team[3], reached) */
const B = { used: 8 + 8, entries: 8 + 16, size: 56 };

function parts() {
  const p = chainParts();
  if (!p) throw new Error('connect your wallet first (chain mode)');
  return p;
}
const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const heroIndex = (id: string) => HEROES.findIndex((h) => h.id === id);

async function readTower(): Promise<Uint8Array> {
  const a = await parts().game.getAccountInfo(parts().towerPda(), 'confirmed');
  if (!a) throw new Error(L('ยังไม่มีหอคอยบนเชน: เชื่อมต่อกระเป๋าอีกครั้งเพื่อสร้าง', 'no Tower on chain yet: reconnect your wallet to set it up'));
  return new Uint8Array(a.data);
}

/** the season record as the program will see it today (climb.rs roll_record) */
function recordNow(t: Uint8Array, season: number, day: number) {
  const d = dv(t);
  if (d.getUint32(T.season, true) !== season) return { bank: 1, firstClears: 0, climbs: 0, best: 0 };
  const was = d.getUint32(T.day, true);
  const bank = day > was ? Math.min(BANK_MAX, t[T.bank] + (day - was)) : t[T.bank];
  return { bank, firstClears: t[T.firstClears], climbs: d.getUint32(T.climbs, true), best: Number(d.getBigInt64(T.best, true)) };
}

function bookOf(t: Uint8Array, at: number): Record<string, SaveView> {
  const out: Record<string, SaveView> = {};
  for (let h = 0; h < NH; h++) {
    const e = t.subarray(at + h * SAVE, at + (h + 1) * SAVE);
    if (e[0] !== 1) continue;
    const id = HEROES[h].id;
    out[id] = { hero: id, runId: 'chain', build: buildOf(e.subarray(3)), wins: e[1], losses: e[2], mode: 'ranked', at: 0 };
  }
  return out;
}
function teamOf(t: Uint8Array): TW.TowerTeam {
  const heroes = [0, 1, 2].map((i) => ({ build: buildOf(t.subarray(T.team + i * BUILD, T.team + (i + 1) * BUILD)) }));
  return { heroes: heroes as TW.TowerTeam['heroes'], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } };
}

const floorView = (f: TW.Floor) => ({ n: f.n, mods: f.mods, monster: f.monster, kind: f.kind });
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

async function readBoard(season: number): Promise<{ lines: TowerBoardLine[]; players: number }> {
  const c = parts();
  const a = await c.game.getAccountInfo(c.boardPda(season), 'confirmed').catch(() => null);
  if (!a) return { lines: [], players: 0 };
  const b = new Uint8Array(a.data);
  const d = dv(b);
  const me = c.owner.toBase58();
  const n = Math.min(20, d.getUint32(B.used, true));
  const rows = Array.from({ length: n }, (_, i) => {
    const o = B.entries + i * B.size;
    const player = new PublicKey(b.subarray(o + 16, o + 48)).toBase58();
    return { score: Number(d.getBigInt64(o, true)), slot: Number(d.getBigUint64(o + 8, true)), player, team: [...b.subarray(o + 48, o + 51)].map((h) => HEROES[h]?.id ?? '?'), reached: b[o + 51] };
  });
  rows.sort((x, y) => y.score - x.score || x.slot - y.slot);
  return { lines: rows.map((r) => ({ name: r.player === me ? L('คุณ', 'you') : short(r.player), team: r.team, floor: r.reached, score: r.score, me: r.player === me })), players: n };
}

// ---------------- practice / taster (browser only) ----------------
const PRACTICE_KEY = 'arena.chain.towerPractice';
const TASTER_KEY = 'arena.chain.towerTaster';
function practiceUsed(day: number): number {
  try {
    const p = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? 'null');
    return p?.day === day ? p.n : 0;
  } catch {
    return 0;
  }
}
const tasterUsed = () => { try { return localStorage.getItem(TASTER_KEY) === '1'; } catch { return false; } };

function leftOf(t: Uint8Array, season: number, day: number): TowerView['left'] {
  return { counted: recordNow(t, season, day).bank, practice: Math.max(0, PRACTICE_PER_DAY - practiceUsed(day)), bankMax: BANK_MAX, crafts: 0, taster: !tasterUsed() };
}

// ---------------- views ----------------
export async function chainTower(): Promise<TowerView> {
  const season = parts().cfg.season;
  const day = dayOf(Date.now());
  const [t, board] = await Promise.all([readTower(), readBoard(season)]);
  const rec = recordNow(t, season, day);
  const best = rec.best;
  return {
    season: String(season),
    day,
    floors: TW.floorsFor(season, day, 2).map(floorView),
    left: leftOf(t, season, day),
    firstClears: FIRST_CLEARS.filter((_, k) => rec.firstClears & (1 << k)),
    craft: { cost: CRAFT_COST, perDay: 0 },
    board: { pure: board.lines, fair: board.lines, full: board.lines, mine: rec.climbs ? { pure: best, fair: best, full: best, climbs: rec.climbs } : null },
    rules: { floors: TW.TOWER_FLOORS, restEvery: TW.REST_EVERY, supplyMax: 0, kitWear: 0, sealWear: 0, oreFloors: ORE_FLOORS, orePerFloor: ORE_PER_FLOOR, moonFloor: TW.TOWER_FLOORS, firstClearMoon: [] },
  };
}

/** the account store on chain: the Hero Book only (Seals, Kit, supplies, Moonstone come with stage 4) */
export async function chainVault(): Promise<VaultView> {
  const [t, farm] = await Promise.all([readTower(), chainFarm()]);
  return {
    stored: true, seals: [], saves: bookOf(t, T.saves), pending: bookOf(t, T.pending),
    lineRank: Object.fromEntries(LINES.map((l) => [l, 0])) as Record<Line, number>, cLines: [],
    tray: [], mail: [], claim: { left: false, freeD: 0, next: 0 },
    crystal: farm.res.crystal, stardust: farm.stardust, kit: [],
    runs: dv(t).getUint32(T.runs, true),
    supplies: { ration: 0, spareHeart: 0 }, moonstone: { bound: 0, tradable: 0, weekLeft: 0 },
  };
}

/** Hero Book ops (keep / drop a pending run), all in one transaction; the rest of the store is not on chain yet */
export async function chainVaultOps(ops: VaultOpReq[]): Promise<VaultView & { cracks?: [] }> {
  const c = parts();
  const ixs: TransactionInstruction[] = [];
  for (const o of ops) {
    if (o.op !== 'keepSave' && o.op !== 'dropPending') throw new Error(L('ยังไม่มีบนเชน (ขั้นที่ 4)', 'not on chain yet (stage 4)'));
    const h = heroIndex(o.hero);
    if (h < 0) throw new Error('bad hero');
    ixs.push(c.ix('book_op', [o.op === 'keepSave' ? 0 : 1, h], [c.Rd(c.session.publicKey, true), c.W(c.towerPda()), c.Rd(c.profilePda())]));
  }
  if (ixs.length) await c.sendSession(ixs);
  return chainVault();
}

// ---------------- climbs ----------------
type ClimbReq = { heroes: string[]; counted: boolean; taster?: boolean };

export async function chainTowerClimb(body: ClimbReq, onStatus: (s: string) => void = () => {}): Promise<TowerClimbView> {
  if (body.counted && !body.taster) return countedClimb(body.heroes, onStatus);
  return browserClimb(body);
}

/** practice (Saves) or the taster (heroes without a Save borrow a bot build): the browser only, pays nothing */
async function browserClimb(body: ClimbReq): Promise<TowerClimbView> {
  const season = parts().cfg.season;
  const day = dayOf(Date.now());
  const t = await readTower();
  const saves = bookOf(t, T.saves);
  if (body.taster && tasterUsed()) throw new Error('the taster was used');
  if (!body.taster && practiceUsed(day) >= PRACTICE_PER_DAY) throw new Error('no practice climbs left today');
  const heroes = body.heroes.map((h) => {
    const b: Build | undefined = saves[h]?.build ?? (body.taster ? loaner(h) : undefined);
    if (!b) throw new Error(`${h} has no Save in the Hero Book`);
    return { build: b };
  });
  const team: TW.TowerTeam = { heroes: heroes as TW.TowerTeam['heroes'], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } };
  const floors = TW.floorsFor(season, day, 2);
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const climb = TW.climb(team, floors, seed, { band: 'full', ...(body.taster ? { upTo: 1 } : {}) });
  try {
    if (body.taster) localStorage.setItem(TASTER_KEY, '1');
    else localStorage.setItem(PRACTICE_KEY, JSON.stringify({ day, n: practiceUsed(day) + 1 }));
  } catch { /* private mode */ }
  const farm = await chainFarm();
  return {
    day, counted: false, ...(body.taster ? { taster: true } : {}), seed, climb, team, floorsFull: floors.slice(0, climb.floors.length),
    rewards: { ore: 0, moonstone: 0, firstClear: [] }, left: leftOf(t, season, day),
    supplies: { ration: 0, spareHeart: 0 }, moonstone: { bound: 0, tradable: 0, weekLeft: 0 }, res: farm.res,
  };
}
/** routes/tower.ts loaner: a hero with no Save yet borrows a bot build for the taster */
function loaner(hero: string): Build {
  const h = HEROES_BY_ID[hero];
  const second = LINES.find((l) => l !== h?.line) ?? 'hit';
  return aiBuild(hero, 9, [h?.line ?? 'hit', second], hashSeed('loaner', hero), 'normal');
}

/**
 * A counted climb on chain. A climb already locked (an earlier press, another tab, a reload) is carried on first:
 * its team is the one it was locked with.
 */
async function countedClimb(heroes: string[], onStatus: (s: string) => void): Promise<TowerClimbView> {
  const c = parts();
  const tw = c.towerPda();
  const eggsBefore = (await chainFarm()).eggs.length;
  let t = await readTower();
  if (t[T.state] !== TS.SEEDING && t[T.state] !== TS.CLIMBING) {
    const idx = heroes.map(heroIndex);
    if (idx.some((h) => h < 0) || new Set(idx).size !== 3) throw new Error('pick 3 different heroes');
    onStatus(L('ล็อกทีมบนเชน…', 'locking the team on chain…'));
    await c.sendSession([c.ix('tower_lock', idx, lockKeys())]);
    t = await readTower();
  }
  // the seed: the program's VRF callback; ask again for the SAME seed if it takes long (refused until its timeout)
  if (t[T.state] === TS.SEEDING) {
    onStatus(L('รอสุ่มบนเชน…', 'waiting for the on-chain roll…'));
    const t0 = Date.now();
    let nextRetry = t0 + 20_000;
    while ((t = await readTower())[T.state] === TS.SEEDING) {
      if (Date.now() > t0 + 120_000) throw new Error('tower: no randomness answer after 120 s (press again to keep waiting)');
      if (Date.now() > nextRetry) {
        nextRetry = Date.now() + 20_000;
        await c.sendSession([c.ix('retry_tower_seed', [], lockKeys())]).catch(() => { /* not timed out yet */ });
      }
      await sleep(400);
    }
  }
  // the climb: tower_play until it is paid (each names the climb and its place: a retry can never count twice).
  // The season's board is optional for the program: a season without one passes "none" (the program id), since the
  // TEE refuses a transaction that writes an account it does not hold.
  const board = c.boardPda(dv(t).getUint32(T.climbSeason, true));
  const boardKey = (await c.game.getAccountInfo(board, 'confirmed').catch(() => null)) ? c.W(board) : c.Rd(new PublicKey(c.cfg.program));
  let fails = 0;
  let sent = 0;
  while (t[T.state] === TS.CLIMBING) {
    const d = dv(t);
    const no = d.getUint32(T.climbNo, true), cursor = d.getUint32(T.cursor, true);
    onStatus(L(`ปีนบนเชน… (ธุรกรรม ${sent + 1})`, `climbing on chain… (transaction ${sent + 1})`));
    try {
      await c.sendSession([c.ix('tower_play', [...c.u32(no), ...c.u32(cursor)], [
        c.Rd(c.session.publicKey, true), c.W(tw), c.W(c.profilePda()), c.W(c.slicePda(0)), c.W(c.slicePda(1)), c.W(c.slicePda(2)), boardKey,
      ])]);
      sent++;
      fails = 0;
    } catch (e) {
      // refused (already played by a duplicate, or out of date) or lost: read the climb again and go on from there
      if (++fails > 5) throw e;
      await sleep(500 * fails);
    }
    t = await readTower();
  }
  if (t[T.state] !== TS.DONE) throw new Error('tower: the climb is not running');
  return climbView(t, eggsBefore);

  function lockKeys() {
    return [c.W(c.session.publicKey, true), c.W(tw), c.Rd(c.profilePda()), c.Rd(c.seasonPda()), ...c.vrfTail()];
  }
}

/** the finished counted climb as the server's answer: replayed in the browser from its team, floors and seed */
async function climbView(t: Uint8Array, eggsBefore: number): Promise<TowerClimbView> {
  const d = dv(t);
  const season = d.getUint32(T.climbSeason, true), day = d.getUint32(T.climbDay, true), seed = d.getUint32(T.seed, true);
  const team = teamOf(t);
  const floors = TW.floorsFor(season, day, 2);
  const climb = TW.climb(team, floors, seed, { band: 'full' });
  if (climb.reached !== t[T.reached]) console.error('[chain] tower: the browser replay reached', climb.reached, 'the chain', t[T.reached]);
  const farm = await chainFarm();
  const got = t[T.eggsGot];
  const eggs = got ? farm.eggs.slice(Math.max(eggsBefore, farm.eggs.length - got)).map((e) => e.kind as 'tower' | 'boss') : [];
  const nowSeason = parts().cfg.season, nowDay = dayOf(Date.now());
  const sc = Number(d.getBigInt64(T.score, true));
  return {
    day, counted: true, seed, climb, team, floorsFull: floors.slice(0, climb.floors.length),
    columns: { pure: sc, fair: sc, full: sc },
    rewards: { ore: t[T.ore], moonstone: 0, firstClear: FIRST_CLEARS.filter((_, k) => t[T.firstNew] & (1 << k)), eggs, eggsMissed: t[T.eggsMissed] },
    left: leftOf(t, nowSeason, nowDay),
    supplies: { ration: 0, spareHeart: 0 }, moonstone: { bound: 0, tradable: 0, weekLeft: 0 }, res: farm.res,
  };
}

export const chainTowerCraft = (): never => {
  throw new Error(L('การคราฟต์ยังไม่มีบนเชน (ขั้นที่ 4)', 'crafting is not on chain yet (stage 4)'));
};
