// Town / egg / looks differential cases, TS side (reference = src/sim/farm.ts + cosmetics.ts). Each case plays a town
// from newFarm through a log of timed actions (the visit ops, hatching, run ends, Tower egg drops, season rollovers),
// recording accept/reject and a hash of the WHOLE town after every action. tests/farm_diff.rs replays them in Rust.
//   gen <N> <out.txt>    half "player" towns (sensible visits over days), half "adversarial" (random ops and args)
//   dump <case>          print the decoded actions and states of one case
import fs from 'node:fs';
import * as F from '../../../src/sim/farm';
import * as C from '../../../src/sim/cosmetics';
import { HEROES } from '../../../src/sim/heroes';
import { Rng, hashSeed } from '../../../src/sim/rng';

const B = F.BUILDING_IDS;
const R = ['wood', 'ore', 'crystal'] as const;
const H = 3_600_000;
const hIdx = (h: string) => HEROES.findIndex((x) => x.id === h);
const mask = (hs: readonly string[] | undefined) => (hs ?? []).reduce((m, h) => m | (1 << hIdx(h)), 0);
const PARTS = [...C.PARTS, ...C.CLASS_PARTS];
const vCode = (id: string) => {
  const v = C.parseVariant(id)!;
  return PARTS.findIndex((p) => p.id === v.part.id) * C.COLOURS + v.n - 1;
};
const vId = (code: number) => C.variantId(PARTS[Math.floor(code / C.COLOURS)].id, (code % C.COLOURS) + 1);
const EK = (k: C.EggKind) => C.EGG_KINDS.indexOf(k);
const dayNum = (d: string) => Math.round(Date.parse(d + 'T00:00:00Z') / (24 * H));
const fbits = (x: number) => {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  return [dv.getUint32(0), dv.getUint32(4)];
};

/** the whole town as integers (same layout as farm_diff.rs encode) */
export function encodeFarm(f: F.FarmState): number[] {
  const o: number[] = [];
  const fl = (x: number) => o.push(...fbits(x));
  for (const b of B) {
    o.push(f.lv[b], f.jobs[b].length);
    for (const j of f.jobs[b]) {
      o.push(hIdx(j.hero));
      fl(j.since);
      o.push(j.fast ? 1 : 0);
      fl(j.fast ? (j.fastUsed ?? 0) : 0);
      fl(j.fast ? (j.fastCap ?? 0) : 0);
    }
  }
  o.push(...R.map((r) => f.res[r]), mask(f.owned), f.tickets, dayNum(f.day), f.casualRuns ?? 0, f.casualTicket ? 1 : 0, f.casualEgg ? 1 : 0, f.casualEgg3 ? 1 : 0);
  o.push(...F.FINDS.map((x) => f.finds?.[x.id] ?? 0), f.findRolls ?? 0);
  fl(f.findCarry ?? 0);
  o.push(mask(f.shinies), f.shinyRolls ?? 0, f.free, f.crafted, f.stamps, f.stampDay === undefined ? -2147483648 : dayNum(f.stampDay));
  o.push(f.season === undefined ? 0 : Number(f.season));
  if (f.rollover) {
    o.push(1, Number(f.rollover.from), Number(f.rollover.to), f.rollover.excess, f.rollover.tickets);
    fl(f.rollover.head);
    o.push(f.rollover.damaged ? B.indexOf(f.rollover.damaged) : 255);
  } else o.push(0);
  for (const h of HEROES) for (const b of B) fl(f.mastery?.[F.masteryKey(h.id, b)] ?? 0);
  o.push(f.damaged ? B.indexOf(f.damaged) : 255, f.createdAt, f.pass ? 1 : 0, f.firstShift ? 1 : 0);
  o.push(f.firstShiftAt === undefined ? 0 : 1, f.firstShiftAt ?? 0, mask(f.fastHeroes));
  o.push(f.eggs.length);
  for (const e of f.eggs) o.push(EK(F.eggKind(e)), e.from);
  o.push(f.machines ?? 0);
  for (let m = 0; m < F.MACHINES_MAX; m++) {
    const x = f.inc?.[m];
    if (x) o.push(1, EK(F.eggKind(x.egg)), x.egg.from, x.start, x.ms);
    else o.push(0);
  }
  const cos = f.cosmetics.map(vCode).sort((a, b) => a - b);
  o.push(cos.length, ...cos);
  o.push(f.pity, f.pityLeg ?? 0);
  for (const h of HEROES) for (const s of C.COS_SLOTS) {
    const id = f.wear?.[h.id]?.[s];
    o.push(id ? vCode(id) + 1 : 0);
  }
  fl(f.poured);
  o.push(f.pouredSeason === '' ? 0 : Number(f.pouredSeason));
  if (f.head) {
    o.push(1);
    fl(f.head.mult);
    o.push(f.head.from);
  } else o.push(0);
  o.push(f.updatedAt);
  return o;
}
export const hashOf = (xs: number[]) => {
  let h = 2166136261;
  for (const x of xs) {
    h = Math.imul(h ^ (x >>> 0), 16777619) >>> 0;
    h = Math.imul(h ^ (Math.floor(x / 4294967296) >>> 0), 16777619) >>> 0;
  }
  return h;
};

/**
 * Actions: [code, ...args]. 0..11 = FarmOp (send b hero · recall hero · collect b(255 = all) · craft n · upgrade b ·
 * unlock hero · pour res n · pourFind id · repair · wear hero s0..s8 · incubate egg slot · buildMachine), with the ctx
 * stardust as the last arg of every op; 12 hatch slot · 13 runEnded ranked wins · 14 spendRun · 15 startCasual ·
 * 16 towerEggs n (n, boss, cleared)×n · 17 seasonRollover season goal(-1 null, 0 false, 1 true) pick.
 * Randomness of action k: new Rng(hashSeed(caseSeed, 'act', k)) (finds, hatch roll + pick, Tower egg rolls).
 */
type Act = { t: number; code: number; args: number[] };
const N_OP_ARGS = [2, 1, 1, 1, 1, 1, 2, 1, 0, 1 + C.COS_SLOTS.length, 2, 0];

function apply(f: F.FarmState, a: Act, seed: number, k: number, season: { s: number }): boolean {
  const rng = new Rng(hashSeed(seed, 'act', k));
  const next = () => rng.next();
  const x = a.args;
  if (a.code <= 11) {
    const sd = x[N_OP_ARGS[a.code]];
    const b = (i: number) => (i === 255 ? undefined : (B[i] ?? (`x${i}` as F.Building)));
    const hero = (i: number) => HEROES[i]?.id ?? `nohero${i}`;
    let op: F.FarmOp;
    switch (a.code) {
      case 0: op = { op: 'send', b: b(x[0])!, hero: hero(x[1]) }; break;
      case 1: op = { op: 'recall', hero: hero(x[0]) }; break;
      case 2: op = { op: 'collect', ...(x[0] === 255 ? {} : { b: b(x[0]) }) }; break;
      case 3: op = { op: 'craft', n: x[0] }; break;
      case 4: op = { op: 'upgrade', b: b(x[0])! }; break;
      case 5: op = { op: 'unlock', hero: hero(x[0]) }; break;
      case 6: op = { op: 'pour', res: (R[x[0]] ?? 'gold') as F.Res, n: x[1] }; break;
      case 7: op = { op: 'pourFind', id: F.FINDS[x[0]]?.id ?? 'nofind' }; break;
      case 8: op = { op: 'repair' }; break;
      case 9: {
        const look: Partial<Record<C.CosSlot, string | null>> = {};
        C.COS_SLOTS.forEach((s, i) => {
          const v = x[1 + i];
          if (v === 1) look[s] = null;
          else if (v >= 2) look[s] = vId(v - 2);
        });
        op = { op: 'wear', hero: hero(x[0]), look };
        break;
      }
      case 10: op = { op: 'incubate', egg: x[0], slot: x[1] }; break;
      default: op = { op: 'buildMachine' };
    }
    const r = F.applyOp(f, op, { now: a.t, scale: 1, stardust: sd, season: String(season.s), rng: next });
    return typeof r !== 'string';
  }
  switch (a.code) {
    case 12: return typeof F.hatch(f, x[0], a.t, 1, next(), next()) !== 'string';
    case 13: F.runEnded(f, x[0] ? 'ranked' : 'casual', x[1], a.t); return true;
    case 14: return F.spendRun(f, a.t) === null;
    case 15: F.startCasual(f, a.t); return true;
    case 16: {
      const floors = Array.from({ length: x[0] }, (_, i) => ({ n: x[1 + 3 * i], boss: !!x[2 + 3 * i], cleared: !!x[3 + 3 * i] }));
      F.towerEggs(f, floors, next, a.t);
      return true;
    }
    case 17: {
      season.s = x[0];
      return F.seasonRollover(f, String(x[0]), x[1] < 0 ? null : !!x[1], a.t, () => B[x[2]]) !== null;
    }
  }
  throw new Error('bad code ' + a.code);
}

const SD = [0, 25, 400, 3000, 1_000_000];
/** a sensible visit at time t */
function playerAct(f: F.FarmState, rng: Rng, t: number, season: { s: number }): Act {
  const sd = rng.pick(SD);
  const owned = f.owned.map(hIdx);
  const idle = owned.filter((h) => !F.heroBusy(f, HEROES[h].id));
  const busy = owned.filter((h) => F.heroBusy(f, HEROES[h].id));
  const r = rng.next();
  if (r < 0.2 && idle.length) return { t, code: 0, args: [rng.int(3), rng.pick(idle), sd] };
  if (r < 0.38) return { t, code: 2, args: [rng.next() < 0.7 ? 255 : rng.int(3), sd] };
  if (r < 0.46) return { t, code: 4, args: [rng.int(3), sd] };
  if (r < 0.5 && busy.length) return { t, code: 1, args: [rng.pick(busy), sd] };
  if (r < 0.54) return { t, code: 3, args: [1 + rng.int(2), sd] };
  if (r < 0.57) return { t, code: 5, args: [rng.int(HEROES.length), sd] };
  if (r < 0.6) return { t, code: 6, args: [rng.int(3), 1 + rng.int(60), sd] };
  if (r < 0.62) return { t, code: 7, args: [rng.int(3), sd] };
  if (r < 0.64) return { t, code: 8, args: [sd] };
  if (r < 0.7 && f.cosmetics.length) {
    // dress an owned hero in something it owns (sometimes something that does not fit, or a class part)
    const look = Array(C.COS_SLOTS.length).fill(0);
    const hero = rng.pick(owned);
    for (let n = 1 + rng.int(3); n > 0; n--) {
      const id = rng.pick(f.cosmetics);
      const s = C.COS_SLOTS.indexOf(C.parseVariant(id)!.part.slot);
      look[s] = rng.next() < 0.15 ? 1 : vCode(id) + 2;
    }
    if (rng.next() < 0.2) {
      const cp = C.CLASS_PARTS.filter((p) => p.cls === HEROES[hero].id);
      if (cp.length) {
        const p = rng.pick(cp);
        look[C.COS_SLOTS.indexOf(p.slot)] = vCode(C.variantId(p.id, rng.next() < 0.5 ? 1 : 1 + rng.int(16))) + 2;
      }
    }
    return { t, code: 9, args: [hero, ...look, sd] };
  }
  if (r < 0.76 && f.eggs.length) return { t, code: 10, args: [rng.int(f.eggs.length), rng.int(F.machinesOf(f)), sd] };
  if (r < 0.78) return { t, code: 11, args: [sd] };
  if (r < 0.84) return { t, code: 12, args: [rng.int(F.machinesOf(f))] };
  if (r < 0.89) return { t, code: 13, args: [rng.int(2), rng.int(11)] };
  if (r < 0.91) return { t, code: 14, args: [] };
  if (r < 0.93) return { t, code: 15, args: [] };
  if (r < 0.98) {
    const n = 1 + rng.int(20);
    const fl: number[] = [];
    for (let i = 1; i <= n; i++) fl.push(i, i % 5 === 0 ? 1 : 0, i < n || rng.next() < 0.5 ? 1 : 0);
    return { t, code: 16, args: [n, ...fl] };
  }
  return { t, code: 17, args: [season.s + (rng.next() < 0.8 ? 1 : 0), rng.int(3) - 1, rng.int(3)] };
}
/** anything, with out-of-range args */
function wildAct(rng: Rng, t: number, season: { s: number }): Act {
  const code = rng.int(18);
  const a = () => rng.int(14) - 2;
  const sd = rng.pick(SD);
  if (code <= 11) {
    const n = N_OP_ARGS[code];
    const args = Array.from({ length: n }, a);
    if (code === 2 && rng.next() < 0.5) args[0] = 255;
    if (code === 3) args[0] = rng.int(7) - 1;
    if (code === 6) args[1] = rng.int(200) - 20;
    if (code === 9) for (let i = 1; i <= C.COS_SLOTS.length; i++) args[i] = rng.next() < 0.6 ? 0 : rng.next() < 0.2 ? 1 : 2 + rng.int(PARTS.length * C.COLOURS);
    return { t, code, args: [...args, sd] };
  }
  if (code === 12) return { t, code, args: [rng.int(5) - 1] };
  if (code === 13) return { t, code, args: [rng.int(2), rng.int(12)] };
  if (code === 16) {
    const n = rng.int(6);
    return { t, code, args: [n, ...Array.from({ length: n }, () => [1 + rng.int(20), rng.int(2), rng.int(2)]).flat()] };
  }
  if (code === 17) return { t, code, args: [season.s + rng.int(2), rng.int(3) - 1, rng.int(3)] };
  return { t, code, args: [] };
}

function caseOf(i: number) {
  const rng = new Rng(hashSeed('farmcase', i));
  const seed = (rng.next() * 2 ** 32) >>> 0;
  // start somewhere in 2026-2027, at any hour (Bangkok day boundaries get crossed)
  let t = Date.UTC(2026, 0, 1) + Math.floor(rng.next() * 700) * 24 * H + Math.floor(rng.next() * 24 * H);
  const start = t;
  const f = F.newFarm(t);
  const season = { s: 1 };
  const acts: Act[] = [];
  const wild = i % 2 === 1;
  const n = wild ? 120 : 260;
  for (let k = 0; k < n; k++) {
    // time steps: seconds (first shift), minutes, hours, days
    const r = rng.next();
    t += r < 0.15 ? Math.floor(rng.next() * 60_000) : r < 0.45 ? Math.floor(rng.next() * 40 * 60_000) : r < 0.85 ? Math.floor(rng.next() * 14 * H) : Math.floor(rng.next() * 4 * 24 * H);
    const a = wild ? wildAct(rng, t, season) : playerAct(f, rng, t, season);
    acts.push(a);
    apply(f, a, seed, k, season); // keep the planning town in step (the recorded case replays from newFarm)
  }
  return { seed, start, acts };
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'gen') {
  // gen <N> <out> [first]: towns first..first+N-1, so parts can run side by side
  const N = Number(args[0]), first = Number(args[2] ?? 0);
  const lines: string[] = [];
  const codes = Array(18).fill(0), rejected = Array(18).fill(0);
  let hatched = 0, worn = 0, rolled = 0, maxLv = 0, finds = 0;
  for (let i = first; i < first + N; i++) {
    const c = caseOf(i);
    const f = F.newFarm(c.start);
    const season = { s: 1 };
    const toks: number[] = [c.seed, c.start, hashOf(encodeFarm(f))];
    c.acts.forEach((a, k) => {
      const ok = apply(f, a, c.seed, k, season);
      codes[a.code]++;
      if (!ok) rejected[a.code]++;
      else if (a.code === 12) hatched++;
      else if (a.code === 9) worn++;
      else if (a.code === 17) rolled++;
      toks.push(a.t, a.code, a.args.length, ...a.args, ok ? 1 : 0, hashOf(encodeFarm(f)));
    });
    maxLv = Math.max(maxLv, ...B.map((b) => f.lv[b]));
    finds += Object.values(f.finds ?? {}).reduce((x, y) => x + y, 0);
    lines.push(toks.join(' '));
  }
  fs.writeFileSync(args[1], lines.join('\n') + '\n');
  console.log(`${N} towns · actions by code [send,recall,collect,craft,upgrade,unlock,pour,pourFind,repair,wear,incubate,build,hatch,runEnd,spend,casual,towerEggs,rollover]: ${codes.join(',')} · rejected: ${rejected.join(',')}`);
  console.log(`coverage: hatched ${hatched}, looks saved ${worn}, rollovers ${rolled}, finds kept ${finds}, max level ${maxLv}`);
} else if (mode === 'bytes') {
  // the web client's decoder (farmBytes.ts) reads the Rust struct back: same whole-town hash as the Rust state
  const { farmOfBytes, FARM_SIZE } = await import('../../../src/web/features/chain/farmBytes');
  let n = 0;
  for (const line of fs.readFileSync(args[0], 'utf8').split(/\r?\n/).filter(Boolean)) {
    const [h, hex] = line.split(' ');
    const b = Uint8Array.from(hex.match(/../g)!.map((x) => parseInt(x, 16)));
    if (b.length !== FARM_SIZE) throw new Error(`Farm is ${b.length} B in Rust, ${FARM_SIZE} B in farmBytes.ts`);
    const got = hashOf(encodeFarm(farmOfBytes(b)));
    if (got !== Number(h)) throw new Error(`town ${n}: farmBytes.ts decodes the Rust Farm differently (hash ${got} vs ${h})`);
    n++;
  }
  console.log(`farmBytes.ts reads ${n} Rust towns back exactly (${FARM_SIZE} B each)`);
} else if (mode === 'dump') {
  const c = caseOf(Number(args[0]));
  const f = F.newFarm(c.start);
  const season = { s: 1 };
  console.log('start', JSON.stringify(encodeFarm(f)));
  c.acts.forEach((a, k) => {
    const ok = apply(f, a, c.seed, k, season);
    console.log(k, a.t, a.code, a.args.join(','), ok ? 'ok' : 'REJ', JSON.stringify(encodeFarm(f)));
  });
}
