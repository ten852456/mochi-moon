// Tower difficulty curve (docs/design/TOWER_BALANCE.md): how far realistic player teams climb, the clear rate of each
// floor and how long the fights take, on the live rules (rules 2: Kit, no equipment), Full band (what a counted climb
// pays from).
//   npx tsx tools/sim/tower-curve.ts [days=10] [teams=60] [--json out.json] [--best]
//     [--hp 1,1.05,…] [--atk 1,1.03,…]   try another floor table (20 numbers each) without editing tower.ts
//     [--gear] equipment rules (rules 3) instead of Kit   [--curve 0.62,…] try another FLOOR_CURVE (with --gear)
// Profiles (who brings what; Hero Book Saves only come from Classic runs, so a Save is the build at a run's end):
//   casual   a 3-5 win Classic run (build of day 7, normal bot), no Kit, a D5 Seal on one hero, 1 Ration
//   typical  a 6-8 win run (day 9, normal bot), Kit T1, C6 Seals of each hero's line, 2 Rations + 1 Spare Heart
//   tester   the test account's Saves (routes/vault.ts: day 9 hard bots), Kit T2, C7 Seals: what the owner plays
//   strong   a 10-win run (day 12, hard bot), Kit T2, C8 Seals, 2 Rations + 1 Spare Heart
//   best     the strongest known teams (the 5 tuned archetypes and the best random trios found with --best), day 12
//            hard bots, Kit T3 Attuned, C10 Seals (Late mutation), 2 Rations + 1 Spare Heart
// A random team is 3 different heroes, the one with the most HP in front and the least at the back (what most players do).
import fs from 'node:fs';
import * as TW from '../../src/sim/tower';
import { aiBuild, type BotTier } from '../../src/sim/bot';
import { HEROES, HEROES_BY_ID } from '../../src/sim/heroes';
import { Rng, hashSeed } from '../../src/sim/rng';
import { simulate } from '../../src/sim/combat';
import { LINES, type Build, type Line } from '../../src/sim/types';
import { FLOOR_CURVE, type GearSet, type GearTier } from '../../src/sim/towerGear';

const args = process.argv.slice(2);
const flag = (k: string) => args.includes(k);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const nums = args.filter((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith('--'));
const days = Number(nums[0] ?? 10);
const nTeams = Number(nums[1] ?? 60);
for (const [k, arr] of [['--hp', TW.FLOOR_HP], ['--atk', TW.FLOOR_ATK]] as const) {
  const v = opt(k)?.split(',').map(Number);
  if (!v) continue;
  if (v.length !== TW.TOWER_FLOORS || v.some((x) => !(x > 0))) throw new Error(`${k}: ${TW.TOWER_FLOORS} positive numbers`);
  arr.splice(0, arr.length, ...v);
}

/** equipment rules: what each profile wears instead of its Kit (weapon + armour + charm tier, special step 0-4) */
const RULES3 = flag('--gear');
const GEAR: Record<Profile, { tiers: [GearTier, GearTier, GearTier]; step: number } | null> = {
  casual: null,
  typical: { tiers: [1, 1, 1], step: 0 },
  tester: { tiers: [2, 2, 2], step: 1 },
  strong: { tiers: [2, 2, 2], step: 2 },
  best: { tiers: [3, 3, 3], step: 4 },
};
function gearSet(p: Profile, slot: number): GearSet | undefined {
  const g = GEAR[p];
  if (!g) return undefined;
  return {
    weapon: { tier: g.tiers[0], special: { id: 'boss', step: g.step } },
    armour: { tier: g.tiers[1], special: { id: slot === 0 ? 'front' : 'low', step: g.step } },
    charm: { tier: g.tiers[2], charm: slot === 0 ? 'ration' : 'bar' },
  };
}
const RULES: TW.TowerRules = RULES3 ? 3 : 2;
const curve = opt('--curve')?.split(',').map(Number);
if (curve) {
  if (curve.length !== TW.TOWER_FLOORS || curve.some((x) => !(x > 0))) throw new Error(`--curve: ${TW.TOWER_FLOORS} positive numbers`);
  FLOOR_CURVE.splice(0, FLOOR_CURVE.length, ...curve.map((x) => Math.round(x * 1e6)));
}

type Profile = 'casual' | 'typical' | 'tester' | 'strong' | 'best';
interface Spec { day: number; tier: BotTier; kit?: 1 | 2 | 3; seal?: { grade: 'D' | 'C'; roll: number; mutated?: boolean }; sealsOn: number; ration: number; heart: number }
const SPEC: Record<Profile, Spec> = {
  casual: { day: 7, tier: 'normal', seal: { grade: 'D', roll: 5 }, sealsOn: 1, ration: 1, heart: 0 },
  typical: { day: 9, tier: 'normal', kit: 1, seal: { grade: 'C', roll: 6 }, sealsOn: 3, ration: 2, heart: 1 },
  tester: { day: 9, tier: 'hard', kit: 2, seal: { grade: 'C', roll: 7 }, sealsOn: 3, ration: 2, heart: 1 },
  strong: { day: 12, tier: 'hard', kit: 2, seal: { grade: 'C', roll: 8 }, sealsOn: 3, ration: 2, heart: 1 },
  best: { day: 12, tier: 'hard', kit: 3, seal: { grade: 'C', roll: 10, mutated: true }, sealsOn: 3, ration: 2, heart: 1 },
};
/** the 5 archetypes of tools/sim/tower.ts plus the strongest trios found by --best (front → back) */
const BEST: { heroes: string[]; seals?: Line[] }[] = [
  { heroes: ['thornguard', 'pyro', 'assassin'], seals: ['poison', 'burn', 'hit'] },
  { heroes: ['knight', 'witch', 'assassin'], seals: ['shield', 'ice', 'hit'] },
  { heroes: ['knight', 'sage', 'berserker'], seals: ['shield', 'time', 'heal'] },
  { heroes: ['duelist', 'chrono', 'assassin'], seals: ['dodge', 'wind', 'hit'] },
  { heroes: ['knight', 'luckycat', 'pyro'], seals: ['shield', 'gold', 'burn'] },
  // --best search on the 2026-12-10 floors (day 12 hard, C10 Seals, Kit T3; on the old floors every top trio cleared
  // F20): the top 3, put in order by HP, each wearing its own line's Seal
  { heroes: ['assassin', 'knight', 'thornguard'] },
  { heroes: ['knight', 'pyro', 'thornguard'] },
  { heroes: ['knight', 'thornguard', 'witch'] },
];

/** Fisher-Yates with the sim's Rng */
function shuffle<T>(r: Rng, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = r.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const buildCache = new Map<string, Build>();
function build(hero: string, day: number, tier: BotTier, seed: number): Build {
  const key = `${hero}:${day}:${tier}:${seed}`;
  let b = buildCache.get(key);
  if (!b) {
    const h = HEROES_BY_ID[hero];
    const r = new Rng(seed);
    b = aiBuild(hero, day, [h.line, r.pick(LINES.filter((l) => l !== h.line))], seed, tier);
    buildCache.set(key, b);
  }
  return b;
}
const hpOf = (b: Build) => simulate(b, b, 1, TW.TOWER_DAY, { start: [{}, {}], stopAt: [1e6, 1e6] }).left!.maxHp[0];

function team(p: Profile, heroes: string[], seals: (Line | undefined)[] | undefined, seed: number, order: boolean): TW.TowerTeam {
  const s = SPEC[p];
  let hs = heroes.map((h, i) => ({ h, b: build(h, s.day, s.tier, hashSeed(seed, 'b', i, h)) }));
  if (order) hs = hs.map((x) => ({ ...x, hp: hpOf(x.b) })).sort((a, b) => b.hp - a.hp);
  const r = new Rng(hashSeed(seed, 'seals'));
  const sealed = new Set(shuffle(r, [0, 1, 2]).slice(0, s.sealsOn));
  return {
    heroes: hs.map((x, i) => {
      const line = seals?.[i] ?? HEROES_BY_ID[x.h].line;
      return {
        build: x.b,
        ...(s.seal && sealed.has(i) ? { seal: { line, grade: s.seal.grade, roll: s.seal.roll, timing: 'late' as const, ...(s.seal.mutated ? { mutated: true } : {}) } } : {}),
        ...(RULES3 ? (gearSet(p, i) ? { gear: gearSet(p, i) } : {}) : s.kit ? { kit: { tier: s.kit, ...(s.kit === 3 ? { line: HEROES_BY_ID[x.h].line } : {}) } } : {}),
      };
    }) as TW.TowerTeam['heroes'],
    supplyRule: 'auto',
    supplies: { ration: s.ration, spareHeart: s.heart },
  };
}

interface Stat { reached: number[]; tried: number[]; cleared: number[]; secs: number[][] }
const newStat = (): Stat => ({ reached: [], tried: Array(21).fill(0), cleared: Array(21).fill(0), secs: Array.from({ length: 21 }, () => []) });
function record(st: Stat, c: TW.Climb) {
  st.reached.push(c.reached);
  for (const f of c.floors) {
    st.tried[f.n]++;
    if (f.cleared) {
      st.cleared[f.n]++;
      st.secs[f.n].push(f.ticks / 10);
    }
  }
}
const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
const pct = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] : 0);
const share = (xs: number[], f: (x: number) => boolean) => Math.round((100 * xs.filter(f).length) / Math.max(1, xs.length));

// ---------- --best: search every trio (best profile, heroes ordered by HP) over a few days ----------
if (flag('--best')) {
  const ids = HEROES.map((h) => h.id);
  const rows: { t: string; m: number; avg: number }[] = [];
  for (let a = 0; a < ids.length; a++)
    for (let b = a + 1; b < ids.length; b++)
      for (let c = b + 1; c < ids.length; c++) {
        const xs: number[] = [];
        for (let d = 0; d < 4; d++) {
          const tm = team('best', [ids[a], ids[b], ids[c]], undefined, hashSeed('best', a, b, c, d), true);
          xs.push(TW.climb(tm, TW.floorsFor(1, 100 + d, RULES), hashSeed('bc', a, b, c, d), { band: 'full' }).reached);
        }
        rows.push({ t: [ids[a], ids[b], ids[c]].join(','), m: med(xs), avg: xs.reduce((s, x) => s + x, 0) / xs.length });
      }
  rows.sort((x, y) => y.avg - x.avg);
  for (const r of rows.slice(0, 12)) console.log(`${r.t.padEnd(30)} avg F${r.avg.toFixed(1)}`);
  process.exit(0);
}

// ---------- the curve ----------
const stats: Record<Profile, Stat> = { casual: newStat(), typical: newStat(), tester: newStat(), strong: newStat(), best: newStat() };
const ids = HEROES.map((h) => h.id);
for (let d = 0; d < days; d++) {
  const floors = TW.floorsFor(1, d, RULES);
  for (const p of ['casual', 'typical', 'tester', 'strong'] as Profile[])
    for (let k = 0; k < nTeams; k++) {
      const r = new Rng(hashSeed('pick', p, d, k));
      const heroes = shuffle(r, [...ids]).slice(0, 3);
      const tm = team(p, heroes, undefined, hashSeed('t', p, d, k), true);
      record(stats[p], TW.climb(tm, floors, hashSeed('climb', p, d, k), { band: 'full' }));
    }
  for (let k = 0; k < BEST.length * 3; k++) {
    const a = BEST[k % BEST.length];
    const tm = team('best', a.heroes, a.seals, hashSeed('tb', d, k), !a.seals);
    record(stats.best, TW.climb(tm, floors, hashSeed('climb-best', d, k), { band: 'full' }));
  }
}

const out: Record<string, unknown> = { days, teams: nTeams, profiles: {} };
console.log(`Tower curve: ${days} daily towers; ${nTeams} random teams a day for casual / typical / tester / strong, ${BEST.length * 3} best teams a day (Full band, rules ${RULES})`);
console.log('profile   median  p25  p75  p90   F5+   F10+  F15+  F20');
for (const [p, st] of Object.entries(stats)) {
  const x = st.reached;
  console.log(`${p.padEnd(9)} F${String(med(x)).padEnd(5)} F${String(pct(x, 0.25)).padEnd(3)} F${String(pct(x, 0.75)).padEnd(3)} F${String(pct(x, 0.9)).padEnd(3)} ${String(share(x, (v) => v >= 5)).padStart(4)}% ${String(share(x, (v) => v >= 10)).padStart(4)}% ${String(share(x, (v) => v >= 15)).padStart(4)}% ${String(share(x, (v) => v >= 20)).padStart(4)}%`);
  (out.profiles as Record<string, unknown>)[p] = {
    median: med(x), p25: pct(x, 0.25), p75: pct(x, 0.75), p90: pct(x, 0.9),
    f5: share(x, (v) => v >= 5), f10: share(x, (v) => v >= 10), f15: share(x, (v) => v >= 15), f20: share(x, (v) => v >= 20),
    clearRate: st.tried.slice(1).map((t, i) => (t ? Math.round((100 * st.cleared[i + 1]) / t) : null)),
    secs: st.secs.slice(1).map((s) => med(s)),
  };
}
console.log('\nclear rate per floor (cleared / reached, %), and median seconds of a cleared fight');
console.log('floor     ' + Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(4)).join(''));
for (const [p, st] of Object.entries(stats)) {
  console.log(`${p.padEnd(9)} ` + st.tried.slice(1).map((t, i) => (t ? String(Math.round((100 * st.cleared[i + 1]) / t)) : '-').padStart(4)).join(''));
  console.log(`  secs    ` + st.secs.slice(1).map((s) => (s.length ? String(Math.round(med(s))) : '-').padStart(4)).join(''));
}
const j = opt('--json');
if (j) fs.writeFileSync(j, JSON.stringify(out, null, 1));
