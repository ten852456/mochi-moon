// Tower parity cases, TS side (the reference): whole climbs (src/sim/tower.ts climb) with a hash of the full fight state
// after every tick of every floor (towerFight.ts opts.digest), today's floors (floorsFor) and the climb's result.
//   gen <N> <out.txt>             N climbs: half bot teams, half chaos teams; random Seals, Kit, supplies, bands
//   dump <i> <floor> <tick> [n]   print the TS digest rows of one floor of case i around a tick (debugging)
//   stress <N> <out.txt>          N heavy teams for the compute bench (full gear on all three, both supplies, big
//                                 builds): the same first six fields, no floors / result (tower_scan.rs, tower-bench.mts)
// Half of the gen cases climb by the equipment rules (rules 3: head[8] = 3, the packed sets after the kits).
// Line: head | seals | kits, equipment | build0 | build1 | build2 | floors | result | per floor: ticks hash
import fs from 'node:fs';
import { randomAiBuild } from '../../../src/sim/bot';
import { HEROES } from '../../../src/sim/heroes';
import { MAX_RELICS, RELICS } from '../../../src/sim/relics';
import { Rng, hashSeed } from '../../../src/sim/rng';
import { MARKS } from '../../../src/sim/run';
import { SKILL_LIST, VARIANTS } from '../../../src/sim/skills';
import { BONUS_KINDS, MAX_BONUS } from '../../../src/sim/links';
import * as TW from '../../../src/sim/tower';
import { towerFight } from '../../../src/sim/towerFight';
import { MONSTERS } from '../../../src/sim/monsters';
import { LINES, type Build, type Line } from '../../../src/sim/types';
import * as TG from '../../../src/sim/towerGear';
import { enc } from './enc.mts';

const RULES: TW.SupplyRule[] = ['auto', 'heartsOnly', 'none'];
const BANDS: TW.Band[] = ['pure', 'fair', 'full'];

function chaos(rng: Rng, hero: string): Build {
  const n = 1 + rng.int(8);
  const ids = SKILL_LIST.map((d) => d.id);
  const skills = [];
  for (let i = 0; i < n; i++) {
    const id = ids.splice(rng.int(ids.length), 1)[0];
    const nb = rng.int(MAX_BONUS + 1);
    const bonus = [];
    for (let j = 0; j < nb; j++) {
      const t = rng.next() < 0.5 ? rng.pick(SKILL_LIST).id : 'line:' + rng.pick(LINES);
      bonus.push({ t, e: rng.pick(BONUS_KINDS) });
    }
    const v = rng.pick(VARIANTS);
    const star = v.length === 2 && rng.next() < 0.5 ? 1 + rng.int(3) : 0;
    skills.push({ id, v, ...(rng.next() < 0.3 ? { mark: rng.pick(MARKS) } : {}), bonus, ...(star ? { star } : {}) });
  }
  const pool = RELICS.map((r) => r.id);
  const relics = Array.from({ length: rng.int(MAX_RELICS + 1) }, () => pool.splice(rng.int(pool.length), 1)[0]);
  return { hero, skills, ...(relics.length ? { relics } : {}) };
}
/** a bot build of this hero (randomAiBuild picks the hero from its seed: try seeds until it is this one) */
function botOf(hero: string, i: number, k: number): Build {
  for (let s = 0; s < 400; s++) {
    const b = randomAiBuild(TW.TOWER_DAY + (s % 6), hashSeed('tw-bot', i, k, s));
    if (b.hero === hero) return b;
  }
  return randomAiBuild(TW.TOWER_DAY, hashSeed('tw-bot', i, k));
}

/** each slot worn 3 times out of 4, any tier, special and step */
function gearSet(g: Rng): TG.GearSet {
  const out: TG.GearSet = {};
  const tier = () => (1 + g.int(3)) as TG.GearTier;
  if (g.next() < 0.75) out.weapon = { tier: tier(), special: { id: g.pick(TG.WEAPON_SPECIALS), step: g.int(TG.SPECIAL_STEPS) } };
  if (g.next() < 0.75) out.armour = { tier: tier(), special: { id: g.pick(TG.ARMOUR_SPECIALS), step: g.int(TG.SPECIAL_STEPS) } };
  if (g.next() < 0.75) out.charm = { tier: tier(), charm: g.pick(TG.CHARM_KINDS) };
  if (JSON.stringify(TG.unpackGear(TG.packGear(out))) !== JSON.stringify(out)) throw new Error('packGear does not read back');
  return out;
}

export function caseOf(i: number) {
  const rng = new Rng(hashSeed('tower-diff', i));
  const heroes = [...HEROES.map((h) => h.id)];
  const ids = [0, 1, 2].map(() => heroes.splice(rng.int(heroes.length), 1)[0]);
  const builds = ids.map((h, k) => (i % 2 === 0 ? botOf(h, i, k) : chaos(rng, h)));
  const gear = rng.next() < 0.7;
  const team: TW.TowerTeam = {
    heroes: builds.map((b) => {
      const seal: TW.TowerSeal | undefined = gear && rng.next() < 0.6
        ? { line: rng.pick(LINES) as Line, grade: rng.next() < 0.5 ? 'D' : 'C', roll: 1 + rng.int(10), timing: rng.next() < 0.5 ? 'early' : 'late', ...(rng.next() < 0.3 ? { mutated: true } : {}) }
        : undefined;
      const tier = gear && rng.next() < 0.5 ? ((1 + rng.int(3)) as 1 | 2 | 3) : 0;
      return { build: b, ...(seal ? { seal } : {}), ...(tier ? { kit: { tier, ...(tier === 3 ? { line: rng.pick(LINES) as Line } : {}) } } : {}) };
    }) as TW.TowerTeam['heroes'],
    supplyRule: rng.pick(RULES),
    supplies: { ration: rng.int(3), spareHeart: rng.int(3) },
  };
  const season = rng.int(4_000_000_000);
  const day = rng.int(40_000);
  const seed = rng.int(4_294_967_295);
  const band = rng.pick(BANDS);
  const upTo = rng.next() < 0.1 ? 1 + rng.int(TW.TOWER_FLOORS) : TW.TOWER_FLOORS;
  // its own dice, so the rules 2 cases stay what they were
  const rules: TW.TowerRules = i % 4 >= 2 ? 3 : 2;
  const g = new Rng(hashSeed('tower-diff-gear', i));
  for (const h of team.heroes) {
    const set = gearSet(g);
    // a few rules 2 teams wear equipment too: it must count for nothing there
    if (rules === 3 || g.next() < 0.1) h.gear = set;
  }
  return { team, season, day, seed, band, upTo, rules };
}

type Case = ReturnType<typeof caseOf>;
const FNV = 2166136261;
const mix = (h: number, x: number) => {
  h = Math.imul(h ^ (x >>> 0), 16777619) >>> 0;
  return Math.imul(h ^ (Math.floor(x / 4294967296) >>> 0), 16777619) >>> 0;
};

export function run(c: Case, keep?: { floor: number; rows: number[][] }) {
  const floors = TW.floorsFor(c.season, c.day, c.rules);
  const climb = TW.climb(c.team, floors, c.seed, { band: c.band, upTo: c.upTo });
  let nonInt = 0;
  const per = climb.floors.map((f, k) => {
    let h = FNV;
    let ticks = 0;
    const r = towerFight(f.fight, {
      events: false,
      digest: (row) => {
        for (const x of row) {
          if (!Number.isInteger(x)) nonInt++;
          h = mix(h, x);
        }
        ticks++;
        if (keep && keep.floor === k) keep.rows.push(row);
      },
    });
    if (r.ticks !== f.ticks || r.end !== f.end) throw new Error('replay differs from the climb');
    return [ticks, h];
  });
  const last = climb.floors.at(-1);
  // score as routes/tower.ts
  let tie = 0;
  if (last) {
    if (!last.cleared) {
      if (last.foeMax > 0) tie = Math.round(((last.foeMax - last.foe) * 999_999) / last.foeMax);
    } else {
      const total = last.maxHp.reduce((a, b) => a + b, 0);
      tie = Math.round((last.hp[1].reduce((a, b) => a + b, 0) * 999_999) / Math.max(1, total));
    }
  }
  const score = last ? climb.reached * 1e6 + Math.max(0, Math.min(999_999, tie)) : 0;
  return { floors, climb, per, score, nonInt };
}

const sealEnc = (s?: TW.TowerSeal) => (s ? [1, LINES.indexOf(s.line), s.grade === 'D' ? 1 : 0, s.roll, s.timing === 'late' ? 1 : 0, s.mutated ? 1 : 0] : [0, 0, 0, 0, 0, 0]);
const kitEnc = (k?: TW.TowerKit) => (k ? [k.tier, k.line ? LINES.indexOf(k.line) : LINES.length] : [0, LINES.length]);

const [mode, ...args] = process.argv.slice(2);
if (mode === 'gen') {
  const N = Number(args[0]);
  const lines: string[] = [];
  let nonInt = 0, fights = 0, ticks = 0;
  const reached: number[] = Array(TW.TOWER_FLOORS + 1).fill(0);
  const fired: Record<string, number> = {};
  for (let i = 0; i < N; i++) {
    const c = caseOf(i);
    const r = run(c);
    nonInt += r.nonInt;
    fights += r.per.length;
    ticks += r.per.reduce((a, p) => a + p[0], 0);
    reached[r.climb.reached]++;
    for (const f of r.climb.floors) for (const tk of f.tokens) if (tk.k === 'fired') fired[tk.seal] = (fired[tk.seal] ?? 0) + 1;
    const head = [c.season, c.day, c.seed, BANDS.indexOf(c.band), c.upTo, RULES.indexOf(c.team.supplyRule), c.team.supplies.ration, c.team.supplies.spareHeart, c.rules];
    const fl = r.floors.flatMap((f) => [MONSTERS.findIndex((m) => m.id === f.monster), f.mods.length ? TW.MODS.indexOf(f.mods[0]) : 255]);
    const cl = r.climb;
    const res = [cl.reached, cl.floors.length, cl.used.ration, cl.used.spareHeart, r.score, ...cl.hp];
    lines.push([
      ...head, '|', ...c.team.heroes.flatMap((h) => sealEnc(h.seal)), '|', ...c.team.heroes.flatMap((h) => kitEnc(h.kit)), ...c.team.heroes.map((h) => TG.packGear(h.gear)), '|',
      ...enc(c.team.heroes[0].build), '|', ...enc(c.team.heroes[1].build), '|', ...enc(c.team.heroes[2].build), '|',
      ...fl, '|', ...res, '|', ...r.per.flat(),
    ].join(' '));
  }
  fs.writeFileSync(args[1], lines.join('\n') + '\n');
  console.log(`${N} climbs, ${fights} floor fights, ${ticks} ticks, non-integer state values: ${nonInt}`);
  console.log(`  floors reached: ${reached.map((n, k) => `${k}:${n}`).filter((x) => !x.endsWith(':0')).join(' ')}`);
  console.log(`  Seals fired: ${JSON.stringify(fired)}`);
} else if (mode === 'stress') {
  const N = Number(args[0]);
  const lines: string[] = [];
  for (let i = 0; i < N; i++) {
    const rng = new Rng(hashSeed('tower-stress', i));
    const heroes = [...HEROES.map((h) => h.id)];
    const ids = [0, 1, 2].map(() => heroes.splice(rng.int(heroes.length), 1)[0]);
    const builds = ids.map((h, k) => {
      if (i % 3 === 0) return botOf(h, i, k);
      // the biggest of a few chaos builds (skills, bonuses)
      let best = chaos(rng, h);
      for (let r = 0; r < 4; r++) {
        const b = chaos(rng, h);
        if (b.skills.length > best.skills.length) best = b;
      }
      return best;
    });
    const seals = builds.map(() => [1, rng.int(LINES.length), rng.int(2), 1 + rng.int(10), rng.int(2), rng.next() < 0.3 ? 1 : 0]);
    const kits = builds.map(() => {
      const tier = rng.next() < 0.7 ? 3 : 1 + rng.int(2);
      return [tier, tier === 3 ? rng.int(LINES.length) : LINES.length];
    });
    const head = [rng.int(4_000_000_000), rng.int(40_000), rng.int(4_294_967_295), 2, TW.TOWER_FLOORS, 0, 2, 2];
    lines.push([...head, '|', ...seals.flat(), '|', ...kits.flat(), '|', ...enc(builds[0]), '|', ...enc(builds[1]), '|', ...enc(builds[2])].join(' '));
  }
  fs.writeFileSync(args[1], lines.join('\n') + '\n');
  console.log(`${N} stress teams`);
} else if (mode === 'dump') {
  const [ci, floor, tick, n] = args.map(Number);
  const keep = { floor, rows: [] as number[][] };
  const c = caseOf(ci);
  const r = run(c, keep);
  console.log(JSON.stringify({ season: c.season, day: c.day, band: c.band, floor: r.climb.floors[floor]?.n, monster: r.climb.floors[floor]?.monster, mods: r.climb.floors[floor]?.mods, team: c.team.heroes.map((h) => h.build.hero) }));
  for (let t = Math.max(1, tick - (n || 1)); t <= Math.min(keep.rows.length, tick); t++) console.log(keep.rows[t - 1].join(' '));
}
