// The Tower and the account store on chain, client side (chain mode, opt-in with /play?chain=1; program
// onchain/programs/mochi-game/src/climb.rs + store.rs). The wallet's lasting Tower account holds the Hero Book (Saves
// from on-chain Arena runs), the store (Seals, Kit, supplies, Moonstone, line rank, the Seal tray) and the season's
// counted climbs; a season's public board holds the best climbs. The Tower screen, the Hero Book and the store work
// unchanged: this file builds the same TowerView / VaultView / TowerClimbView the server sends.
//   counted climb  tower_lock (team + worn Seals / Kit + supplies locked, a banked climb spent) → VRF seed →
//                  tower_play again and again until the climb is paid. Any error, a reload or another tab: the climb's
//                  state is on chain, the next counted climb press carries it on.
//   practice       in the browser only (same engine, a random seed, pays and wears nothing), as the taster
//   store ops      store_act (all-or-nothing); a Crack step: crack_request → VRF → crack_apply
//   equipment      gear_act (all-or-nothing); an upgrade, a reroll or a slot pick: gear_request → VRF → gear_apply
//                  (gearChain.ts reads the account). A season of Tower v3 or newer climbs by the equipment rules, an
//                  older one by the Kit rules it was made with. The guiding lantern is not on chain.
import { PublicKey } from '@solana/web3.js';
import { L } from '../../../shared/i18n';
import { CRAFT_COST, CRAFT_IDS, type CraftId } from '../../../shared/craft';
import { CLOCK_EPOCH, DAY_MS, dayOf, weekOf, type SealGrade } from '../../../shared/vault';
import { aiBuild } from '../../../sim/bot';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import { hashSeed, Rng } from '../../../sim/rng';
import { towerDropChance } from '../../../sim/cosmetics';
import { NEST } from '../../../sim/farm';
import { addClears, CHAIN_DUST_BOSS, CHAIN_DUST_FLOOR, floorLootBase, type FloorLoot } from '../../../shared/towerLoot';
import * as TW from '../../../sim/tower';
import { LINES, type Build, type Line } from '../../../sim/types';
import type { SaveView, SealOfferView, SealView, TowerBoardLine, TowerClimbView, TowerView, VaultOpReq, VaultView } from '../../app/api';
import { GOP_KITS, gearLootOf, gearOpBytes, gearRandomArgs, gearRefusal, gearRequestOf, gearSetOn, gearViewOf, isGearOp } from './gearChain';
import type { GearOp, GearOpOut } from '../../../shared/gear';
import { unpackGear } from '../../../sim/towerGear';
import { buildOf, chainBoardNames, chainBusyNote, chainEnsureSlices, chainGearOn, chainParts, chainSeason, chainTrack, seasonTowerV, townSettled, vrfRetry } from './chain';
import { gameErrorOf, noRandomness } from './chainErrors';
import { chainFarm } from './townChain';

/** Tower offsets (8-byte discriminator + climb.rs Tower, 3,664 B; the store at 2,576, the band scores at 3,624) */
const T = {
  score: 8 + 16, best: 8 + 24, climbNo: 8 + 100, cursor: 8 + 104, seed: 8 + 108, season: 8 + 112, day: 8 + 116,
  climbSeason: 8 + 120, climbDay: 8 + 124, climbs: 8 + 128, runs: 8 + 136,
  state: 8 + 142, bank: 8 + 143, firstClears: 8 + 144, reached: 8 + 146, ore: 8 + 147, eggsGot: 8 + 148, eggsMissed: 8 + 149, firstNew: 8 + 150, moonNew: 8 + 151,
  team: 8 + 152, saves: 8 + 152 + 279 + 224, pending: 8 + 152 + 279 + 224 + 960, store: 8 + 2576,
  bandScore: 8 + 3624, bandBest: 8 + 3640, band: 8 + 3656, bandReached: 8 + 3657, dustNew: 8 + 3663,
};
/** store.rs Store offsets (from T.store; 1,048 B) */
const S = {
  moonWeek: 8, claimDay: 16, craftDay: 20, crackReq: 24, crackBright: 28, moonBound: 32, moonTradable: 34, lineRank: 36,
  weekEarned: 60, freeD: 62, crafts: 63, crackState: 65, crackOk: 66, crackFrom: 67, crackTo: 68, crackOdds: 69,
  ration: 70, spare: 71, nSeals: 72, nKit: 73, nTray: 74, nMail: 75, seals: 76, kit: 556, tray: 796, mail: 844,
  climbGear: 1004, climbTake: 1028, climbRules: 1031, overtimeDay: 1044, size: 1048,
};
const BUILD = 93, SAVE = 3 + BUILD, NH = 10;
/**
 * The season's Tower rules (GameSeason.tower_version; the program refuses a climb in a season of other rules). A v1
 * season is from before the 2026-12-10 floors and the Seal link (v1 floor scale, no link), a v2 season from before the
 * harder floors of 2026-12-24 (v2 floors, with the link). Unknown (0, no season read yet) = this build's rules.
 */
const seasonV = () => seasonTowerV(chainSeason()?.tower ?? 0);
const chainFloors = () => ({ v: seasonV() });
const chainClimb = () => ({ noLink: seasonV() === 1 });
const TS = { IDLE: 0, SEEDING: 1, CLIMBING: 2, DONE: 3 } as const;
/** the season's rules: 3 = equipment, 2 = Kit (a season from before it) */
const rulesNow = (): TW.TowerRules => (chainGearOn() ? 3 : 2);
const oreFloorsOf = (rules: TW.TowerRules) => (rules === 3 ? 19 : 15);
const BANK_MAX = 3, ORE_PER_FLOOR = 2, FIRST_CLEARS = [5, 10, 15, 20];
const CRAFTS_PER_DAY = 4, MOON_WEEK_CAP = 2, LINE_RANK_C = 30;
const SF = { BOUND: 1, MUTATED: 2, GLOW: 4 };
const OP = { claim: 1, discard: 2, takeMail: 3, keepSave: 4, dropPending: 5, equip: 6, unequip: 7, glow: 8, merge: 9, dissolve: 10, craft: 11 } as const;
const RULES = ['auto', 'heartsOnly', 'none'] as const;
/** practice climbs a day (browser only: counted in this browser) */
const PRACTICE_PER_DAY = 30;
/** board offsets: magic, season, brights, _r, used[4] (pure, fair, full), then 3 columns of 20 entries of 56 B
 *  (score, slot, player, team[3], reached) */
const B = { used: 8 + 16, cols: 8 + 32, size: 56, n: 20 };
type Col = 'pure' | 'fair' | 'full';
const COLS: Col[] = ['pure', 'fair', 'full'];

function parts() {
  const p = chainParts();
  if (!p) throw new Error('connect your wallet first (chain mode)');
  return p;
}
const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const heroIndex = (id: string) => HEROES.findIndex((h) => h.id === id);
export const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
export const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
/** the season's board, or "none" (the program id) for a program instruction's optional account */
async function boardOrNone(season: number) {
  const c = parts();
  const board = c.boardPda(season);
  return (await c.game.getAccountInfo(board, 'confirmed').catch(() => null)) ? c.W(board) : c.Rd(new PublicKey(c.cfg.program));
}

export async function readTower(): Promise<Uint8Array> {
  const a = await parts().game.getAccountInfo(parts().towerPda(), 'confirmed');
  if (!a) throw new Error(L('ยังไม่มีหอคอยบนเชน: เชื่อมต่อกระเป๋าอีกครั้งเพื่อสร้าง', 'no Tower on chain yet: reconnect your wallet to set it up'));
  return new Uint8Array(a.data);
}

/** the wallet's equipment account; null = not made yet (before the first counted climb), or a season without it */
async function readGear(): Promise<Uint8Array | null> {
  if (!chainGearOn()) return null;
  const c = parts();
  const a = await c.game.getAccountInfo(c.gearPda(), 'confirmed');
  return a ? new Uint8Array(a.data) : null;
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

// ---------------- the store ----------------
export type ChainKit = VaultView['kit'][number];
export interface ChainStore {
  seals: SealView[];
  kit: ChainKit[];
  tray: SealOfferView[];
  mail: SealOfferView[];
  moon: { bound: number; tradable: number; weekLeft: number };
  lineRank: Record<Line, number>;
  claimDay: number;
  freeD: number;
  crafts: number;
  supplies: { ration: number; spareHeart: number };
  crack: { state: number; req: number; ok: boolean; from: number; to: number; odds: number; bright: number };
  /** Overtime is still to come today */
  overtimeReady: boolean;
}
const heroOn = (on: number) => (on ? HEROES[on - 1]?.id : undefined);
/** a SealRec (16 B, store.rs) as the vault's SealView */
export function sealOf(b: Uint8Array): SealView {
  const d = dv(b);
  const flags = b[11];
  const s: SealView = {
    id: String(d.getUint16(0, true)), line: LINES[b[6]], grade: b[7] ? 'C' : 'D', roll: b[8], timing: b[9] ? 'late' : 'early',
    uses: b[10], bound: !!(flags & SF.BOUND), tradable: false,
  };
  if (flags & SF.MUTATED) s.mutated = true;
  if (flags & SF.GLOW) s.glow = true;
  if (b[12]) s.crack = b[12];
  if (b[13]) s.crackFail = b[13];
  if (d.getUint16(2, true)) s.bright = d.getUint16(2, true);
  if (d.getUint16(4, true)) s.paid = d.getUint16(4, true);
  const on = heroOn(b[14]);
  if (on) s.on = on;
  s.tradable = !s.bound && s.grade === 'C' && (s.roll >= 7 || !!s.mutated || (s.crack ?? 0) > 0);
  return s;
}
/** a KitRec (8 B, store.rs) */
export function kitOf(b: Uint8Array): ChainKit {
  const k: ChainKit = { id: String(dv(b).getUint16(0, true)), tier: b[2] as 1 | 2 | 3, uses: b[4], tradable: b[2] >= 2 && !b[5] };
  if (b[2] === 3 && b[3] < 10) k.line = LINES[b[3]];
  const on = heroOn(b[5]);
  if (on) k.on = on;
  return k;
}
export function storeOf(t: Uint8Array, now = Date.now()): ChainStore {
  const s = t.subarray(T.store, T.store + S.size);
  const d = dv(s);
  // Seals are free and unlimited (owner 2026-12-03; store.rs claim_cost)
  const claimCost = (_g: SealGrade) => ({ stardust: 0, crystal: 0 });
  const offer = (o: Uint8Array): SealOfferView => {
    const od = dv(o);
    const exp = od.getUint32(0, true) * 1000;
    const grade: SealGrade = o[7] ? 'C' : 'D';
    return { id: String(od.getUint16(4, true)), line: LINES[o[6]], grade, roll: o[8], timing: o[9] ? 'late' : 'early', hero: HEROES[o[10]]?.id ?? '?', runId: 'chain', wins: o[11], at: exp - DAY_MS, exp, cost: claimCost(grade) };
  };
  const list = <X>(at: number, n: number, size: number, f: (b: Uint8Array) => X) => Array.from({ length: n }, (_, i) => f(s.subarray(at + i * size, at + (i + 1) * size)));
  return {
    seals: list(S.seals, s[S.nSeals], 16, sealOf),
    kit: list(S.kit, s[S.nKit], 8, kitOf),
    tray: list(S.tray, s[S.nTray], 16, offer).filter((o) => o.exp > now),
    mail: list(S.mail, s[S.nMail], 16, offer).filter((o) => o.exp > now),
    moon: { bound: d.getUint16(S.moonBound, true), tradable: d.getUint16(S.moonTradable, true), weekLeft: MOON_WEEK_CAP - (d.getUint32(S.moonWeek, true) === weekOf(now) ? s[S.weekEarned] : 0) },
    lineRank: Object.fromEntries(LINES.map((l, i) => [l, d.getUint16(S.lineRank + 2 * i, true)])) as Record<Line, number>,
    claimDay: d.getUint32(S.claimDay, true),
    freeD: s[S.freeD],
    crafts: d.getUint32(S.craftDay, true) === dayOf(now) ? s[S.crafts] : 0,
    supplies: { ration: s[S.ration], spareHeart: s[S.spare] },
    crack: { state: s[S.crackState], req: d.getUint32(S.crackReq, true), ok: !!s[S.crackOk], from: s[S.crackFrom], to: s[S.crackTo], odds: s[S.crackOdds] / 100, bright: d.getUint32(S.crackBright, true) },
    overtimeReady: d.getUint32(S.overtimeDay, true) !== dayOf(now),
  };
}
/** for the town (townChain.ts): the store's Seals and whether today's Overtime is still to come, or null */
export async function chainOvertimeSeals(): Promise<{ seals: SealView[]; ready: boolean } | null> {
  const a = await parts().game.getAccountInfo(parts().towerPda(), 'confirmed').catch(() => null);
  if (!a) return null;
  const s = storeOf(new Uint8Array(a.data));
  return { seals: s.seals, ready: s.overtimeReady };
}
/** the day's Overtime (sent before the day's first collect) */
export async function chainOvertime(): Promise<void> {
  await townSettled();
  const c = parts();
  await c.sendSession([c.ix('overtime', [], [c.Rd(c.session.publicKey, true), c.W(c.towerPda()), c.W(c.profilePda())])]);
}

const floorView = (f: TW.Floor) => ({ n: f.n, mods: f.mods, monster: f.monster, kind: f.kind });

export async function readBoard(season: number): Promise<Record<Col, TowerBoardLine[]>> {
  const c = parts();
  const a = await c.game.getAccountInfo(c.boardPda(season), 'confirmed').catch(() => null);
  const out: Record<Col, TowerBoardLine[]> = { pure: [], fair: [], full: [] };
  if (!a) return out;
  const b = new Uint8Array(a.data);
  const d = dv(b);
  const me = c.owner.toBase58();
  const raw: Record<Col, { score: number; slot: number; player: string; team: string[]; reached: number }[]> = { pure: [], fair: [], full: [] };
  COLS.forEach((col, k) => {
    const n = Math.min(B.n, d.getUint32(B.used + 4 * k, true));
    const rows = Array.from({ length: n }, (_, i) => {
      const o = B.cols + (k * B.n + i) * B.size;
      const player = new PublicKey(b.subarray(o + 16, o + 48)).toBase58();
      return { score: Number(d.getBigInt64(o, true)), slot: Number(d.getBigUint64(o + 8, true)), player, team: [...b.subarray(o + 48, o + 51)].map((h) => HEROES[h]?.id ?? '?'), reached: b[o + 51] };
    });
    rows.sort((x, y) => y.score - x.score || x.slot - y.slot);
    raw[col] = rows;
  });
  const names = await chainBoardNames(COLS.flatMap((col) => raw[col].map((r) => r.player)));
  for (const col of COLS) out[col] = raw[col].map((r) => ({ name: names.get(r.player)!, team: r.team, floor: r.reached, score: r.score, me: r.player === me }));
  return out;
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
  return { counted: recordNow(t, season, day).bank, practice: Math.max(0, PRACTICE_PER_DAY - practiceUsed(day)), bankMax: BANK_MAX, crafts: CRAFTS_PER_DAY - storeOf(t).crafts, taster: !tasterUsed() };
}

// ---------------- views ----------------
export async function chainTower(): Promise<TowerView> {
  const season = parts().cfg.season;
  const day = dayOf(Date.now());
  const [t, board] = await Promise.all([readTower(), readBoard(season)]);
  const rec = recordNow(t, season, day);
  const best = rec.best;
  const sameSeason = dv(t).getUint32(T.season, true) === season;
  const bandBest = (k: number) => (sameSeason ? Number(dv(t).getBigInt64(T.bandBest + 8 * k, true)) : 0);
  return {
    season: String(season),
    day,
    floors: TW.floorsFor(season, day, rulesNow(), chainFloors()).map(floorView),
    left: leftOf(t, season, day),
    firstClears: FIRST_CLEARS.filter((_, k) => rec.firstClears & (1 << k)),
    craft: { cost: CRAFT_COST, perDay: CRAFTS_PER_DAY },
    board: { pure: board.pure, fair: board.fair, full: board.full, mine: rec.climbs ? { pure: bandBest(0), fair: bandBest(1), full: best, climbs: rec.climbs } : null },
    rules: { floors: TW.TOWER_FLOORS, restEvery: TW.REST_EVERY, supplyMax: 2, kitWear: 2, sealWear: 1, oreFloors: oreFloorsOf(rulesNow()), orePerFloor: ORE_PER_FLOOR, moonFloor: TW.TOWER_FLOORS, firstClearMoon: [10, 20], dust: [CHAIN_DUST_FLOOR, CHAIN_DUST_BOSS] },
  };
}

function vaultOf(t: Uint8Array, farm: { res: { crystal: number; ore: number; wood: number }; stardust: number }, gear: Uint8Array | null): VaultView {
  const now = Date.now();
  const s = storeOf(t, now);
  const day = dayOf(now);
  return {
    stored: true, seals: s.seals, saves: bookOf(t, T.saves), pending: bookOf(t, T.pending),
    lineRank: s.lineRank, cLines: LINES.filter((l) => s.lineRank[l] >= LINE_RANK_C),
    tray: s.tray, mail: s.mail,
    claim: { left: true, freeD: 0, next: CLOCK_EPOCH + (day + 1) * DAY_MS },
    crystal: farm.res.crystal, stardust: farm.stardust, kit: s.kit,
    runs: dv(t).getUint32(T.runs, true),
    supplies: s.supplies, moonstone: s.moon,
    ...(chainGearOn() ? { gear: gearViewOf(gear, now), ore: farm.res.ore, wood: farm.res.wood } : {}),
  };
}
/** the account store on chain (the Hero Book included) */
export async function chainVault(): Promise<VaultView> {
  const [t, farm, marketOpen, gear] = await Promise.all([readTower(), chainFarm(), chainMarketOpen(), readGear()]);
  return { ...vaultOf(t, farm, gear), marketOpen };
}

/**
 * Whether the Moon Market is open on this network: its shards (["market", i], market.rs MARKET_SHARDS) exist. The
 * town shows the Market from `vault.marketOpen` (the server's MARKET_OPEN off chain); without this, chain mode always
 * said "The Market opens later". Made once and never closed: kept once seen, asked again at most once a minute.
 */
let marketSeen = false;
let marketAskedAt = 0;
async function chainMarketOpen(): Promise<boolean> {
  if (marketSeen || Date.now() - marketAskedAt < 60_000) return marketSeen;
  const c = chainParts();
  if (!c) return false; // not connected yet: asked again at the next vault read
  const keys = [0, 1, 2, 3].map((i) => c.pda([c.enc('market'), Uint8Array.from(le16(i))]));
  const accs = await c.game.getMultipleAccountsInfo(keys, 'confirmed').catch(() => null);
  if (!accs) return false; // a failed read is not an answer either
  marketAskedAt = Date.now();
  marketSeen = accs.some((a) => !!a);
  return marketSeen;
}

type CrackOut = { ok: boolean; from: number; to: number; odds: number; bright?: number };
export const itemNo = (id: string) => {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1 || n > 0xffff) throw new Error('no such item');
  return n;
};
function encodeOp(o: VaultOpReq): number[] {
  switch (o.op) {
    case 'claim': case 'discard': case 'takeMail': case 'unequip': case 'glow': case 'dissolve':
      return [OP[o.op], ...le16(itemNo(o.id))];
    case 'keepSave': case 'dropPending': {
      const h = heroIndex(o.hero);
      if (h < 0) throw new Error('bad hero');
      return [OP[o.op], h];
    }
    case 'equip': {
      const h = heroIndex(o.hero);
      if (h < 0) throw new Error('bad hero');
      return [OP.equip, ...le16(itemNo(o.id)), h];
    }
    case 'merge':
      if (o.ids.length !== 3) throw new Error('pick 3 different Seals');
      return [OP.merge, ...o.ids.flatMap((id) => le16(itemNo(id)))];
    default:
      throw new Error(L('อุปกรณ์ยังไม่มีบนเชน', 'equipment is not on chain'));
  }
}
async function storeAct(bytes: number[]): Promise<void> {
  await townSettled();
  const c = parts();
  await c.sendSession([c.ix('store_act', [...le32(bytes.length), ...bytes], [c.Rd(c.session.publicKey, true), c.W(c.towerPda()), c.W(c.profilePda())])]);
}

/** store ops, all-or-nothing in one transaction (16 at most); a Crack goes alone (a VRF request, waited for) */
export async function chainVaultOps(ops: VaultOpReq[]): Promise<VaultView & { cracks?: CrackOut[]; gearRes?: GearOpOut['res'] }> {
  if (ops.some(isGearOp)) return gearOps(ops);
  const crack = ops.find((o) => o.op === 'crack');
  if (crack && crack.op === 'crack') {
    if (ops.length > 1) throw new Error('a crack goes alone');
    const r = await chainCrack(itemNo(crack.id));
    return { ...(await chainVault()), cracks: [r] };
  }
  if (ops.length) await storeAct(ops.flatMap(encodeOp));
  return chainVault();
}

// ---------------- equipment ----------------
/** a refusal in the words of the server's answer (gearUI reads "409 {error}"); anything else goes on as it is */
function gearFail(e: unknown, op: GearOp['op']): never {
  const raw = (e as { raw?: string })?.raw ?? (e instanceof Error ? e.message : String(e));
  const why = gearRefusal(gameErrorOf(raw), op);
  if (why) throw new Error(`409 ${JSON.stringify({ error: why })}`);
  throw e;
}
async function gearAct(bytes: number[]): Promise<void> {
  await townSettled();
  const c = parts();
  await c.sendSession([c.ix('gear_act', [...le32(bytes.length), ...bytes], [c.Rd(c.session.publicKey, true), c.W(c.towerPda()), c.W(c.gearPda()), c.W(c.profilePda())])]);
}
async function gearOps(ops: VaultOpReq[]): Promise<VaultView & { gearRes?: GearOpOut['res'] }> {
  const list = ops.filter(isGearOp);
  if (!chainGearOn() || list.length !== ops.length) throw new Error('409 {"error":"bad op"}');
  const args = list.map(gearRandomArgs);
  if (args.some(Boolean)) {
    if (list.length > 1) throw new Error('409 {"error":"a roll goes alone"}');
    const res = await chainTrack('random', () => gearRoll(args[0]!, list[0], (ops[0] as { rid?: string }).rid), 'equipment roll');
    return { ...(await chainVault()), ...(res ? { gearRes: res } : {}) };
  }
  if (list.length) await gearAct(list.flatMap(gearOpBytes)).catch((e) => gearFail(e, list[0].op));
  return chainVault();
}
/** request id → the program's request number: a press again after a lost answer waits for that roll, never pays twice */
const gearRids = new Map<string, number>();
async function gearRoll(args: number[], op: GearOp, rid?: string): Promise<GearOpOut['res']> {
  await townSettled();
  const c = parts();
  const keys = () => [c.W(c.session.publicKey, true), c.Rd(c.towerPda()), c.W(c.gearPda()), c.W(c.profilePda()), ...c.vrfTail()];
  const read = async () => {
    const a = await readGear();
    if (!a) throw new Error('409 {"error":"no such item"}');
    return { a, ...gearRequestOf(a) };
  };
  let g = await read();
  let want = rid ? gearRids.get(rid) : undefined;
  if (want === undefined || g.req < want) {
    if (g.waiting) want = g.req; // another roll still waits for its answer: settle it first
    else {
      want = g.req + 1;
      if (rid) gearRids.set(rid, want);
      await c.sendSession([c.ix('gear_request', args, keys())]).catch((e) => gearFail(e, op.op));
    }
  }
  const t0 = Date.now();
  let nextRetry = t0 + 20_000;
  let lastRetry: string | null = null;
  for (;;) {
    g = await read();
    if (!g.waiting && g.req >= want) break;
    if (Date.now() > t0 + 120_000) throw new Error(noRandomness('equipment', 120, lastRetry, ' (press again to keep waiting)'));
    if (Date.now() > nextRetry) {
      nextRetry = Date.now() + 20_000;
      lastRetry = (await vrfRetry(() => c.sendSession([c.ix('retry_gear', [], keys())]), 'equipment')) ?? lastRetry;
    }
    await sleep(400);
  }
  if (op.op === 'gearRoll') {
    const next = gearViewOf(g.a).items.find((x) => x.id === op.id)?.next;
    return next ? { kind: 'roll', next } : undefined;
  }
  return g.res;
}

function chainCrack(id: number): Promise<CrackOut> {
  return chainTrack('random', () => crackWait(id), 'crack');
}
async function crackWait(id: number): Promise<CrackOut> {
  await townSettled();
  const c = parts();
  const keys = async () => [c.W(c.session.publicKey, true), c.W(c.towerPda()), c.W(c.profilePda()), await boardOrNone(c.cfg.season), ...c.vrfTail(), c.Rd(c.configPda())];
  let s = storeOf(await readTower());
  let req = s.crack.req;
  if (s.crack.state === 0) {
    await c.sendSession([c.ix('crack_request', le16(id), await keys())]);
    req++;
  }
  // the VRF callback rolls it; ask again for the SAME request if it takes long (refused until its timeout)
  const t0 = Date.now();
  let nextRetry = t0 + 20_000;
  let lastRetry: string | null = null;
  for (;;) {
    s = storeOf(await readTower());
    if (s.crack.state === 0 && s.crack.req >= req) {
      const k = s.crack;
      return { ok: k.ok, from: k.from, to: k.to, odds: k.odds, ...(k.ok && k.to === 10 && k.bright ? { bright: k.bright } : {}) };
    }
    if (Date.now() > t0 + 120_000) throw new Error(noRandomness('crack', 120, lastRetry, ' (press again to keep waiting)'));
    if (Date.now() > nextRetry) {
      nextRetry = Date.now() + 20_000;
      lastRetry = (await vrfRetry(async () => c.sendSession([c.ix('retry_crack', [], await keys())]), 'crack')) ?? lastRetry;
    }
    await sleep(400);
  }
}

/** town crafting (Ration, Spare Heart; Kit T1 / T2 only in a season from before equipment): paid from the town's resources, 4 a day */
export async function chainTowerCraft(item: CraftId) {
  const k = CRAFT_IDS.indexOf(item);
  if (k < 0) throw new Error('bad item');
  await storeAct([OP.craft, k]);
  const season = parts().cfg.season;
  const [t, farm, gear] = await Promise.all([readTower(), chainFarm(), readGear()]);
  return { item, left: leftOf(t, season, dayOf(Date.now())), res: farm.res, vault: vaultOf(t, farm, gear) };
}

// ---------------- climbs ----------------
type ClimbReq = { heroes: string[]; counted: boolean; taster?: boolean; supplyRule: 'auto' | 'heartsOnly' | 'none'; supplies: { ration: number; spareHeart: number } };

export async function chainTowerClimb(body: ClimbReq, onStatus: (s: string) => void = () => {}): Promise<TowerClimbView> {
  if (body.counted && !body.taster) return countedClimb(body, onStatus);
  return browserClimb(body);
}

/** a hero's worn Seal / Kit, as the Tower climbs with them */
function gearOf(s: ChainStore, hero: string): Pick<TW.TowerHero, 'seal' | 'kit'> {
  const seal = s.seals.find((x) => x.on === hero);
  const kit = s.kit.find((x) => x.on === hero);
  return {
    ...(seal ? { seal: { line: seal.line, grade: seal.grade, roll: seal.roll, timing: seal.timing, ...(seal.mutated ? { mutated: true } : {}) } } : {}),
    ...(kit ? { kit: { tier: kit.tier, ...(kit.line ? { line: kit.line } : {}) } } : {}),
  };
}

/** practice (Saves and worn gear, no supplies, wears nothing) or the taster (bot builds for heroes without a Save) */
async function browserClimb(body: ClimbReq): Promise<TowerClimbView> {
  const season = parts().cfg.season;
  const day = dayOf(Date.now());
  const t = await readTower();
  const saves = bookOf(t, T.saves);
  const st = storeOf(t);
  const items = chainGearOn() && !body.taster ? gearViewOf(await readGear()).items : [];
  if (body.taster && tasterUsed()) throw new Error('the taster was used');
  if (!body.taster && practiceUsed(day) >= PRACTICE_PER_DAY) throw new Error('no practice climbs left today');
  const heroes = body.heroes.map((h) => {
    const b: Build | undefined = saves[h]?.build ?? (body.taster ? loaner(h) : undefined);
    if (!b) throw new Error(`${h} has no Save in the Hero Book`);
    return { build: b, ...(body.taster ? {} : gearOf(st, h)), ...(chainGearOn() && !body.taster ? { gear: gearSetOn(items, h) } : {}) };
  });
  const team: TW.TowerTeam = { heroes: heroes as TW.TowerTeam['heroes'], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } };
  const floors = TW.floorsFor(season, day, rulesNow(), chainFloors());
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const climb = TW.climb(team, floors, seed, { ...chainClimb(), band: 'full', ...(body.taster ? { upTo: 1 } : {}) });
  try {
    if (body.taster) localStorage.setItem(TASTER_KEY, '1');
    else localStorage.setItem(PRACTICE_KEY, JSON.stringify({ day, n: practiceUsed(day) + 1 }));
  } catch { /* private mode */ }
  const farm = await chainFarm();
  return {
    day, counted: false, ...(body.taster ? { taster: true } : {}), seed, climb, team, floorsFull: floors.slice(0, climb.floors.length),
    rewards: { ore: 0, moonstone: 0, firstClear: [] }, left: leftOf(t, season, day),
    supplies: st.supplies, moonstone: st.moon, res: farm.res,
  };
}
/** routes/tower.ts loaner: a hero with no Save yet borrows a bot build for the taster */
function loaner(hero: string): Build {
  const h = HEROES_BY_ID[hero];
  const second = LINES.find((l) => l !== h?.line) ?? 'hit';
  return aiBuild(hero, 9, [h?.line ?? 'hit', second], hashSeed('loaner', hero), 'normal');
}

/** the rules a climb was locked with (store.rs climb_rules) */
const climbRules = (t: Uint8Array): TW.TowerRules => (t[T.store + S.climbRules] === 3 ? 3 : 2);

/** the climb's team as locked on chain: builds, worn Seals, equipment (or Kit), the supply rule and supplies taken */
function teamOf(t: Uint8Array): TW.TowerTeam {
  const s = t.subarray(T.store, T.store + S.size);
  const heroes = [0, 1, 2].map((i) => {
    const g = s.subarray(S.climbGear + i * 8, S.climbGear + i * 8 + 8);
    const h: TW.TowerHero = { build: buildOf(t.subarray(T.team + i * BUILD, T.team + (i + 1) * BUILD)) };
    if (g[0] === 1) h.seal = { line: LINES[g[1]], grade: g[2] ? 'D' : 'C', roll: g[3], timing: g[4] ? 'late' : 'early', ...(g[5] ? { mutated: true } : {}) };
    if (s[S.climbRules] === 3) h.gear = unpackGear(g[6] | (g[7] << 8));
    else if (g[6]) h.kit = { tier: g[6] as 1 | 2 | 3, ...(g[6] === 3 && g[7] < 10 ? { line: LINES[g[7]] } : {}) };
    return h;
  });
  const take = s.subarray(S.climbTake, S.climbTake + 3);
  return { heroes: heroes as TW.TowerTeam['heroes'], supplyRule: RULES[take[0]] ?? 'none', supplies: { ration: take[1], spareHeart: take[2] } };
}

/**
 * A counted climb on chain. A climb already locked (an earlier press, another tab, a reload) is carried on first:
 * its team, gear and supplies are the ones it was locked with. The wallet's first counted climb makes the Tower's
 * fight storage first (before the lock, so a climb is never spent without the storage to play it).
 */
/** fight ticks per tower_play transaction (program `budget`): devnet has no remaining-compute syscall, so the client
 *  chooses; a transaction over the compute limit fails with no change and the next one gets half */
const BUDGET_MIN = 16, BUDGET_MAX = 1_600, BUDGET_START = 1_200;
let playBudget = BUDGET_START;

function countedClimb(body: ClimbReq, onStatus: (s: string) => void): Promise<TowerClimbView> {
  // the whole climb is one wait on screen (lock, seed, every tower_play); its progress lines show on the busy card
  return chainTrack('send', () => countedClimbRun(body, (s) => { chainBusyNote(s); onStatus(s); }), 'tower climb');
}
async function countedClimbRun(body: ClimbReq, onStatus: (s: string) => void): Promise<TowerClimbView> {
  await townSettled();
  const c = parts();
  await chainEnsureSlices(onStatus);
  const tw = c.towerPda();
  const eggsBefore = (await chainFarm()).eggs.length;
  let t = await readTower();
  const lockKeys = () => [c.W(c.session.publicKey, true), c.W(tw), c.Rd(c.profilePda()), c.Rd(c.seasonPda()), ...c.vrfTail(), c.Rd(c.configPda()), ...(chainGearOn() ? [c.W(c.gearPda())] : [])];
  if (t[T.state] !== TS.SEEDING && t[T.state] !== TS.CLIMBING) {
    const idx = body.heroes.map(heroIndex);
    if (idx.some((h) => h < 0) || new Set(idx).size !== 3) throw new Error('pick 3 different heroes');
    const rule = Math.max(0, RULES.indexOf(body.supplyRule));
    const take = (n: number) => Math.max(0, Math.min(2, Math.floor(n) || 0));
    // Kits from before equipment become pieces first (a worn Kit's pieces stay worn)
    if (chainGearOn() && storeOf(t).kit.length) await gearAct(GOP_KITS);
    onStatus(L('ล็อกทีมบนเชน…', 'locking the team on chain…'));
    await c.sendSession([c.ix('tower_lock', [...idx, rule, take(body.supplies.ration), take(body.supplies.spareHeart)], lockKeys())]);
    t = await readTower();
  }
  // the seed: the program's VRF callback; ask again for the SAME seed if it takes long (refused until its timeout)
  if (t[T.state] === TS.SEEDING) {
    onStatus(L('รอสุ่มบนเชน…', 'waiting for the on-chain roll…'));
    const t0 = Date.now();
    let nextRetry = t0 + 20_000;
    let lastRetry: string | null = null;
    while ((t = await readTower())[T.state] === TS.SEEDING) {
      if (Date.now() > t0 + 120_000) throw new Error(noRandomness('tower', 120, lastRetry, ' (press again to keep waiting)'));
      if (Date.now() > nextRetry) {
        nextRetry = Date.now() + 20_000;
        lastRetry = (await vrfRetry(() => c.sendSession([c.ix('retry_tower_seed', [], lockKeys())]), 'tower')) ?? lastRetry;
      }
      await sleep(400);
    }
  }
  // the climb: tower_play until it is paid (each names the climb and its place: a retry can never count twice).
  // The season's board is optional for the program: a season without one passes "none" (the TEE refuses a
  // transaction that writes an account it does not hold).
  const boardKey = await boardOrNone(dv(t).getUint32(T.climbSeason, true));
  let fails = 0;
  let sent = 0;
  while (t[T.state] === TS.CLIMBING) {
    const d = dv(t);
    const no = d.getUint32(T.climbNo, true), cursor = d.getUint32(T.cursor, true);
    onStatus(L(`ปีนบนเชน… (ธุรกรรม ${sent + 1})`, `climbing on chain… (transaction ${sent + 1})`));
    const budget = Math.round(playBudget);
    try {
      await c.sendSession([c.ix('tower_play', [...c.u32(no), ...c.u32(cursor), ...c.u32(budget)], [
        c.Rd(c.session.publicKey, true), c.W(tw), c.W(c.profilePda()), c.W(c.slicePda(0)), c.W(c.slicePda(1)), c.W(c.slicePda(2)), boardKey, ...(chainGearOn() ? [c.W(c.gearPda())] : []),
      ])]);
      sent++;
      fails = 0;
      playBudget = Math.min(BUDGET_MAX, playBudget * 1.25);
    } catch (e) {
      // refused (already played by a duplicate, or out of date), lost, or too many ticks for the compute limit:
      // read the climb again and go on from there; if it did not move, the next one gets half the ticks
      t = await readTower();
      if (t[T.state] === TS.CLIMBING && dv(t).getUint32(T.cursor, true) === cursor) playBudget = Math.max(BUDGET_MIN, playBudget / 2);
      if (++fails > 8) throw e;
      await sleep(300 * fails);
      continue;
    }
    t = await readTower();
  }
  if (t[T.state] !== TS.DONE) throw new Error('tower: the climb is not running');
  return climbView(t, eggsBefore);
}

/**
 * What each cleared floor gave on chain (climb.rs pay_climb): ore F1-15, stardust (a little a floor), the eggs (the
 * program rolls Rng(Fnv "tower-eggs" | seed | climb no) once per cleared floor, in order, into a bag of `bag` eggs:
 * replayed here exactly), first clears and their Moonstone. If the replay does not match the chain's egg counts, the
 * eggs go on the last floor (the totals are the chain's either way).
 */
export function chainFloorLoot(t: Uint8Array, floors: readonly { n: number; kind: string; cleared: boolean }[], bag: number, drops: readonly { floor: number }[] = []): FloorLoot[] {
  const d = dv(t);
  const reached = t[T.reached];
  const cleared = floors.filter((f) => f.cleared && f.n <= reached);
  const out = floorLootBase(cleared, { ore: ORE_PER_FLOOR, oreFloors: oreFloorsOf(climbRules(t)), dust: true });
  for (const g of drops) {
    const e = out.find((x) => x.n === g.floor);
    if (e) e.gear++;
  }
  const rng = new Rng(hashSeed('tower-eggs', d.getUint32(T.seed, true), d.getUint32(T.climbNo, true)));
  let got = 0, missed = 0;
  for (const e of out) {
    const boss = cleared.find((f) => f.n === e.n)!.kind !== 'normal';
    if (rng.next() >= towerDropChance(e.n, boss)) continue;
    if (bag >= NEST) (e.missed++, missed++);
    else (e.eggs.push(boss ? 'boss' : 'tower'), bag++, got++);
  }
  if (got !== t[T.eggsGot] || missed !== t[T.eggsMissed]) {
    console.error('[chain] tower: the egg replay differs', `${got}/${missed}`, 'the chain', `${t[T.eggsGot]}/${t[T.eggsMissed]}`);
    for (const e of out) (e.eggs = [], e.missed = 0);
    const last = out.at(-1);
    if (last) (last.eggs = Array.from({ length: t[T.eggsGot] }, () => 'tower' as const), last.missed = t[T.eggsMissed]);
  }
  // the chain's own totals win: stardust stored by the program (0 on a Tower from before the rule)
  const dust = t[T.dustNew];
  if (out.reduce((a, e) => a + e.stardust, 0) !== dust) {
    for (const e of out) e.stardust = 0;
    const last = out.at(-1);
    if (last) last.stardust = dust;
  }
  addClears(out, FIRST_CLEARS.filter((_, k) => t[T.firstNew] & (1 << k)), { firstMoon: [10, 20], top: TW.TOWER_FLOORS, total: t[T.moonNew] });
  return out;
}

/** the finished counted climb as the server's answer: replayed in the browser from its team, floors and seed */
async function climbView(t: Uint8Array, eggsBefore: number): Promise<TowerClimbView> {
  const d = dv(t);
  const season = d.getUint32(T.climbSeason, true), day = d.getUint32(T.climbDay, true), seed = d.getUint32(T.seed, true);
  const team = teamOf(t);
  const floors = TW.floorsFor(season, day, climbRules(t), chainFloors());
  const climb = TW.climb(team, floors, seed, { ...chainClimb(), band: 'full' });
  if (climb.reached !== t[T.reached]) console.error('[chain] tower: the browser replay reached', climb.reached, 'the chain', t[T.reached]);
  const farm = await chainFarm();
  const got = t[T.eggsGot];
  const eggs = got ? farm.eggs.slice(Math.max(eggsBefore, farm.eggs.length - got)).map((e) => e.kind as 'tower' | 'boss') : [];
  const ga = climbRules(t) === 3 ? await readGear() : null;
  const loot = ga && gearLootOf(ga, d.getUint32(T.climbNo, true));
  const floorLoot = chainFloorLoot(t, climb.floors, Math.max(0, farm.eggs.length - got), loot?.gear);
  const nowSeason = parts().cfg.season, nowDay = dayOf(Date.now());
  const sc = Number(d.getBigInt64(T.score, true));
  const st = storeOf(t);
  return {
    day, counted: true, seed, climb, team, floorsFull: floors.slice(0, climb.floors.length),
    columns: { pure: Number(d.getBigInt64(T.bandScore, true)), fair: Number(d.getBigInt64(T.bandScore + 8, true)), full: sc },
    rewards: { ore: t[T.ore], moonstone: t[T.moonNew], firstClear: FIRST_CLEARS.filter((_, k) => t[T.firstNew] & (1 << k)), eggs, eggsMissed: t[T.eggsMissed], stardust: t[T.dustNew], floors: floorLoot, ...(loot ? { gear: loot.gear, ...(loot.broke.length ? { broke: loot.broke } : {}) } : {}) },
    left: leftOf(t, nowSeason, nowDay),
    supplies: st.supplies, moonstone: st.moon, res: farm.res,
  };
}
