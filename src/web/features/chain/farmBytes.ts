// The town on chain, bytes side (pure: no chain I/O, so node checks can import it):
// - farmOfBytes: the program's Profile.farm (mochi_engine::farm::Farm, repr(C)) → a TS FarmState, so every town view
//   (src/sim/farm.ts pending, capOf, eggOdds, …) runs on it unchanged
// - encodeTownOps: FarmOpReq[] → the program's compact op encoding (engine farm.rs decode_action)
// The field order below IS the Rust struct's (8-byte fields, then 4-, 2-, 1-byte); `npm run ts-to-rust` checks it:
// the Rust test writes Farm bytes of replayed towns and engine/diff/farm-gen.mts `bytes` decodes them here.
import * as F from '../../../sim/farm';
import * as C from '../../../sim/cosmetics';
import { HEROES } from '../../../sim/heroes';
import type { FarmOpReq } from '../../app/api';

const NB = 3, MAX_JOBS = 4, NH = HEROES.length, NEST = F.NEST, NM = F.MACHINES_MAX, NS = C.COS_SLOTS.length;
const PARTS = [...C.PARTS, ...C.CLASS_PARTS];
const COS_WORDS = Math.ceil((PARTS.length * C.COLOURS) / 64);
const B = F.BUILDING_IDS;
const R = ['wood', 'ore', 'crystal'] as const;
const NO = 255;
export const FLAG = { CASUAL_TICKET: 1, CASUAL_EGG: 2, PASS: 4, FIRST_SHIFT: 8, FIRST_SHIFT_AT: 16, HEAD: 32, ROLLOVER: 64 } as const;

const H = 3_600_000;
const dayStr = (d: number) => new Date(d * 24 * H).toISOString().slice(0, 10);
const heroesOf = (m: number) => HEROES.filter((_, i) => m & (1 << i)).map((h) => h.id);
export const variantOf = (code: number) => C.variantId(PARTS[Math.floor(code / C.COLOURS)].id, (code % C.COLOURS) + 1);
export const codeOf = (id: string) => {
  const v = C.parseVariant(id);
  if (!v) throw new Error('bad look ' + id);
  return PARTS.findIndex((p) => p.id === v.part.id) * C.COLOURS + v.n - 1;
};

/** the raw Farm fields, in the Rust struct's order */
export function readFarm(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const f64 = () => { const x = dv.getFloat64(o, true); o += 8; return x; };
  const i64 = () => { const x = Number(dv.getBigInt64(o, true)); o += 8; return x; };
  const u64 = () => { const x = dv.getBigUint64(o, true); o += 8; return x; };
  const u32 = () => { const x = dv.getUint32(o, true); o += 4; return x; };
  const i32 = () => { const x = dv.getInt32(o, true); o += 4; return x; };
  const u16 = () => { const x = dv.getUint16(o, true); o += 2; return x; };
  const u8 = () => b[o++];
  const grid = <T,>(rows: number, cols: number, f: () => T) => Array.from({ length: rows }, () => Array.from({ length: cols }, f));
  const arr = <T,>(n: number, f: () => T) => Array.from({ length: n }, f);
  const x = {
    since: grid(NB, MAX_JOBS, f64), fastUsed: grid(NB, MAX_JOBS, f64), fastCap: grid(NB, MAX_JOBS, f64), mastery: grid(NH, NB, f64),
    res: arr(NB, i64), createdAt: i64(), firstShiftAt: i64(), eggFrom: arr(NEST, i64),
    incStart: arr(NM, i64), incMs: arr(NM, i64), incFrom: arr(NM, i64),
    findCarry: f64(), poured: f64(), headMult: f64(), headFrom: i64(), updatedAt: i64(), rollExcess: i64(), rollHead: f64(),
    cosmetics: arr(COS_WORDS, u64),
    finds: arr(3, u32), day: i32(), stampDay: i32(), season: u32(), pouredSeason: u32(), rollFrom: u32(), rollTo: u32(),
    lv: arr(NB, u16), owned: u16(), shinies: u16(), fastHeroes: u16(), pity: u16(), pityLeg: u16(), casualRuns: u16(), wear: grid(NH, NS, u16),
    jobHero: grid(NB, MAX_JOBS, u8), jobFast: grid(NB, MAX_JOBS, u8), jobN: arr(NB, u8),
    tickets: u8(), free: u8(), crafted: u8(), stamps: u8(), findRolls: u8(), shinyRolls: u8(), flags: u8(), damaged: u8(), nEggs: u8(),
    eggKind: arr(NEST, u8), machines: u8(), incKind: arr(NM, u8), rollTickets: u8(), rollDamaged: u8(), dayFlags: u8(),
  };
  return { ...x, size: o };
}
/** bytes of the Rust struct before its tail padding (FARM_SIZE rounds this up to 8) */
export const FARM_FIELDS = readFarm(new Uint8Array(4096)).size;
export const FARM_SIZE = FARM_FIELDS + ((8 - (FARM_FIELDS % 8)) % 8);

/** Profile.farm → FarmState (what src/sim/farm.ts works on) */
export function farmOfBytes(b: Uint8Array): F.FarmState {
  const x = readFarm(b);
  const fl = (k: number) => (x.flags & k) !== 0;
  const egg = (kind: number, from: number): F.Egg => ({ h: 0, need: 0, from, kind: C.EGG_KINDS[kind] });
  const cos: string[] = [];
  for (let v = 0; v < PARTS.length * C.COLOURS; v++) if ((x.cosmetics[v >> 6] >> BigInt(v & 63)) & 1n) cos.push(variantOf(v));
  const mastery: Record<string, number> = {};
  HEROES.forEach((h, i) => B.forEach((bb, k) => { if (x.mastery[i][k]) mastery[F.masteryKey(h.id, bb)] = x.mastery[i][k]; }));
  const wear: Record<string, C.Wear> = {};
  HEROES.forEach((h, i) => C.COS_SLOTS.forEach((s, k) => { const v = x.wear[i][k]; if (v) (wear[h.id] ??= {})[s] = variantOf(v - 1); }));
  const f: F.FarmState = {
    v: F.FARM_VERSION,
    owned: heroesOf(x.owned),
    res: { wood: x.res[0], ore: x.res[1], crystal: x.res[2] },
    lv: { lumber: x.lv[0], mine: x.lv[1], shrine: x.lv[2] } as F.FarmState['lv'],
    jobs: Object.fromEntries(B.map((bb, k) => [bb, Array.from({ length: x.jobN[k] }, (_, j) => ({
      hero: HEROES[x.jobHero[k][j]].id, since: x.since[k][j],
      ...(x.jobFast[k][j] ? { fast: true as const, fastUsed: x.fastUsed[k][j], fastCap: x.fastCap[k][j] } : {}),
    }))])) as F.FarmState['jobs'],
    tickets: x.tickets,
    day: dayStr(x.day),
    casualRuns: x.casualRuns,
    ...(fl(FLAG.CASUAL_TICKET) ? { casualTicket: true as const } : {}),
    ...(fl(FLAG.CASUAL_EGG) ? { casualEgg: true as const } : {}),
    ...(x.dayFlags & 1 ? { casualEgg3: true as const } : {}),
    finds: Object.fromEntries(F.FINDS.map((d, k) => [d.id, x.finds[k]])),
    findRolls: x.findRolls,
    findCarry: x.findCarry,
    shinies: heroesOf(x.shinies),
    shinyRolls: x.shinyRolls,
    free: x.free,
    crafted: x.crafted,
    stamps: x.stamps,
    ...(x.stampDay !== -2147483648 ? { stampDay: dayStr(x.stampDay) } : {}),
    ...(x.season ? { season: String(x.season) } : {}),
    ...(fl(FLAG.ROLLOVER) ? { rollover: { from: String(x.rollFrom), to: String(x.rollTo), excess: x.rollExcess, tickets: x.rollTickets, head: x.rollHead, ...(x.rollDamaged !== NO ? { damaged: B[x.rollDamaged] } : {}) } } : {}),
    mastery,
    ...(x.damaged !== NO ? { damaged: B[x.damaged] } : {}),
    createdAt: x.createdAt,
    ...(fl(FLAG.PASS) ? { pass: true } : {}),
    ...(fl(FLAG.FIRST_SHIFT) ? { firstShift: true as const } : {}),
    ...(fl(FLAG.FIRST_SHIFT_AT) ? { firstShiftAt: x.firstShiftAt } : {}),
    fastHeroes: heroesOf(x.fastHeroes),
    eggs: Array.from({ length: x.nEggs }, (_, k) => egg(x.eggKind[k], x.eggFrom[k])),
    ...(x.machines ? { machines: x.machines } : {}),
    // one slot per machine BUILT (0 = 1, as the program's machines_of): the fixed NM-long array made every town look
    // like 3 machines, the Hatchery showed machines 2 and 3 as empty ones (no Build), and an egg put there came back
    // to the bag when the program refused it (2026-12-21)
    inc: Array.from({ length: Math.max(1, Math.min(NM, x.machines || 1)) }, (_, m) => (x.incKind[m] !== NO ? { egg: egg(x.incKind[m], x.incFrom[m]), start: x.incStart[m], ms: x.incMs[m] } : null)),
    cosmetics: cos,
    pity: x.pity,
    pityLeg: x.pityLeg,
    wear,
    poured: x.poured,
    pouredSeason: x.pouredSeason ? String(x.pouredSeason) : '',
    ...(fl(FLAG.HEAD) ? { head: { mult: x.headMult, from: x.headFrom } } : {}),
    updatedAt: x.updatedAt,
  } as F.FarmState;
  return f;
}

/** an op whose outcome needs a roll (lucky finds while collecting): farm_request, not farm_act */
export const ROLLING_OPS = new Set(['collect', 'recall', 'upgrade']);
const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const heroIdx = (h: string) => { const i = HEROES.findIndex((x) => x.id === h); if (i < 0) throw new Error('bad hero ' + h); return i; };
const bIdx = (b: string) => { const i = B.indexOf(b as F.Building); if (i < 0) throw new Error('bad landmark ' + b); return i; };

/** FarmOpReq[] (+ hatch slots) → the program's op bytes (engine farm.rs decode_action) */
export function encodeTownOps(ops: (FarmOpReq | { op: 'hatch'; slot: number })[]): Uint8Array {
  const out: number[] = [];
  for (const o of ops) {
    switch (o.op) {
      case 'send': out.push(0, bIdx(o.b), heroIdx(o.hero)); break;
      case 'recall': out.push(1, heroIdx(o.hero)); break;
      case 'collect': out.push(2, o.b ? bIdx(o.b) : NO); break;
      case 'craft': out.push(3, o.n ?? 1); break;
      case 'upgrade': out.push(4, bIdx(o.b)); break;
      case 'unlock': out.push(5, heroIdx(o.hero)); break;
      case 'pour': out.push(6, R.indexOf(o.res), ...u32le(o.n)); break;
      case 'pourFind': out.push(7, F.FINDS.findIndex((x) => x.id === o.id)); break;
      case 'repair': out.push(8); break;
      case 'wear': {
        out.push(9, heroIdx(o.hero));
        for (const s of C.COS_SLOTS) {
          const v = o.look[s];
          const n = v === undefined ? 0 : v === null ? 1 : codeOf(v) + 2;
          out.push(n & 0xff, n >> 8);
        }
        break;
      }
      case 'incubate': out.push(10, o.egg, o.slot); break;
      case 'buildMachine': out.push(11); break;
      case 'hatch': out.push(12, o.slot); break;
    }
  }
  return Uint8Array.from(out);
}
