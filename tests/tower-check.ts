// Tower engine rules (src/sim/tower.ts, v5.1 build plan tasks 5-7). Part of npm test.
// The Arena side (simulate without a FightStart) is covered by determinism.ts and the Rust parity tests; this file
// checks that a FightStart does what it says and that a climb is deterministic.
import { simulate } from '../src/sim/combat';
import * as TW from '../src/sim/tower';
import { ONE, P } from '../src/sim/fixed';
import { aiBuild } from '../src/sim/bot';
import { hashSeed } from '../src/sim/rng';
import type { Build, Line } from '../src/sim/types';
import { HEROES } from '../src/sim/heroes';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};

const hard = (hero: string, seed: number): Build => {
  const h = HEROES.find((x) => x.id === hero)!;
  const second = h.line === 'burn' ? 'poison' : 'burn';
  return aiBuild(hero, 9, [h.line, second as Line], seed, 'hard');
};
const pool: TW.Ghost[] = HEROES.flatMap((h, i) => [0, 1].map((k) => ({ build: hard(h.id, hashSeed('pool', i, k)), by: `bot-${h.id}-${k}` })));

// ---------- FightStart ----------
{
  const a = hard('pyro', 1);
  const b = hard('knight', 2);
  const plain = simulate(a, b, 7, 9);
  const empty = simulate(a, b, 7, 9, { start: [{}, {}] });
  check('an empty FightStart fights exactly like the Arena', plain.winner === empty.winner && plain.ticks === empty.ticks && plain.events.length === empty.events.length && JSON.stringify(plain.stats) === JSON.stringify(empty.stats));
  check('a plain fight has no Tower fields', !('left' in plain));
  const half = simulate(a, b, 7, 9, { start: [{ hp: 100 }, {}] });
  check('start HP is used and reported', half.init.hp[0] === 100 && half.left!.hp.length === 2);
  const big = simulate(a, b, 7, 9, { start: [{ hpP: P(2) }, {}] });
  check('hpP raises max HP', big.maxHp[0] === 2 * plain.maxHp[0] || Math.abs(big.maxHp[0] - 2 * plain.maxHp[0]) <= 1, `${big.maxHp[0]} vs ${plain.maxHp[0]}`);
  const strong = simulate(a, b, 7, 9, { start: [{ atkP: P(3) }, {}] });
  const dealt = (r: ReturnType<typeof simulate>) => r.events.filter((e) => e.type === 'damage' && e.side === 1 && e.kind !== 'fatigue').reduce((n, e) => n + (e.type === 'damage' ? e.amount + e.blocked : 0), 0);
  check('atkP raises the damage dealt', dealt(strong) > dealt(plain));
  const stop = simulate(a, b, 7, 9, { start: [{}, {}], stopAt: [0, P(0.6)] });
  check('stopAt ends the fight at the share and names the side', stop.left!.stopped === 1 && stop.left!.hp[1] * ONE <= P(0.6) * stop.left!.maxHp[1] && stop.left!.hp[1] > 0);
  const burned = simulate(a, b, 7, 9, { start: [{}, { burns: [{ dps: 5, t: 30 }] }] });
  check('carried burn stacks tick on the target', burned.events.some((e) => e.type === 'damage' && e.side === 1 && e.kind === 'burn' && e.t <= 10));
  const frozen = simulate(a, b, 7, 9, { start: [{}, { frozen: 8 }] });
  check('a frozen start shows in the first snapshot', frozen.init.fx[1].fr === 8);
}

// ---------- Seals ----------
{
  check('every line has one Seal', Object.keys(TW.SEAL_DEFS).length === 10);
  const c7: TW.TowerSeal = { line: 'burn', grade: 'C', roll: 7, timing: 'early' };
  check('a C7 Seal works at its full value', TW.sealScale(c7, 12) === ONE);
  check('a roll scales the value', TW.sealScale({ ...c7, roll: 10 }, 12) > ONE && TW.sealScale({ ...c7, roll: 3 }, 12) < ONE);
  check('a D Seal is weaker than a C Seal', TW.sealScale({ ...c7, grade: 'D' }, 12) < ONE);
  check('an Early mutation works ×1.5 on F1-10 only', TW.sealScale({ ...c7, mutated: true }, 5) === P(1.5) && TW.sealScale({ ...c7, mutated: true }, 15) === ONE);
  check('a Late mutation works ×1.5 from F11', TW.sealScale({ ...c7, timing: 'late', mutated: true }, 11) === P(1.5) && TW.sealScale({ ...c7, timing: 'late', mutated: true }, 10) === ONE);
}

// ---------- floors ----------
{
  const f1 = TW.floorsFor(1, 3, pool);
  const f2 = TW.floorsFor(1, 3, pool);
  check('the same season and day give the same floors', JSON.stringify(f1) === JSON.stringify(f2));
  check('another day draws other floors', JSON.stringify(TW.floorsFor(1, 4, pool).map((f) => f.mods)) !== JSON.stringify(f1.map((f) => f.mods)));
  check('20 floors, F1-10 have no daily modifier except the Gatekeeper', f1.length === 20 && f1.slice(0, 9).every((f) => f.mods.length === 0));
  check('F10 is the Gatekeeper: a Knight with Armored', f1[9].boss === 'gatekeeper' && f1[9].enemy.hero === 'knight' && f1[9].mods.includes('armored'));
  check('F20 is the Hydra', f1[19].boss === 'hydra');
  check('F11-20 have 1 modifier each', f1.slice(10).every((f) => f.mods.length === 1));
  let blockOk = true;
  for (let d = 0; d < 60; d++) {
    const m = TW.drawMods(1, d);
    for (const b of [10, 15]) {
      const block = m.slice(b, b + 5).flat();
      const hostile = block.map((x) => TW.MOD_HOSTILE[x]).filter(Boolean);
      if (new Set(block).size !== block.length || new Set(hostile).size !== hostile.length) blockOk = false;
    }
  }
  check('no 5-floor block repeats a modifier or holds two hostile to the same archetype (60 days)', blockOk);
  check('enemies get stronger by floor', TW.floorHpP(20) > TW.floorHpP(1) && TW.floorAtkP(20) > TW.floorAtkP(1));
}

// ---------- the climb ----------
const team = (seals: (TW.TowerSeal | undefined)[], heroes = ['thornguard', 'pyro', 'assassin'], kit?: TW.TowerKit): TW.TowerTeam => ({
  heroes: heroes.map((h, i) => ({ build: hard(h, 100 + i), ...(seals[i] ? { seal: seals[i] } : {}), ...(kit ? { kit } : {}) })) as TW.TowerTeam['heroes'],
  finisherAt: P(TW.FINISHER_AT),
  supplyRule: 'auto',
  supplies: { ration: 2, spareHeart: 1 },
});
const seal = (line: Line, extra: Partial<TW.TowerSeal> = {}): TW.TowerSeal => ({ line, grade: 'C', roll: 7, timing: 'early', ...extra });
const floors = TW.floorsFor(1, 1, pool);
{
  const t = team([seal('poison'), seal('burn'), seal('hit')]);
  const a = TW.climb(t, floors, 42, { band: 'fair' });
  const b = TW.climb(t, floors, 42, { band: 'fair' });
  check('a climb is deterministic', JSON.stringify(a) === JSON.stringify(b), `reached F${a.reached}`);
  check('a climb reaches at least F1 with a hard team', a.reached >= 1);
  check('every cleared floor ends in a clear part', a.floors.filter((f) => f.cleared).every((f) => f.parts.at(-1)?.end === 'clear'));
  check('a lost floor ends the climb', a.floors.length === a.reached + (a.reached < 20 ? 1 : 0));
  // with no supplies and no Mend, a hero's HP at the start of F2 is its HP at the end of F1
  const dry = TW.climb({ ...t, supplies: { ration: 0, spareHeart: 0 } }, floors, 42, { band: 'fair' });
  let compared = 0;
  let carriedOk = true;
  for (let i = 1; i < dry.floors.length; i++) {
    if (dry.floors[i - 1].n % TW.REST_EVERY === 0) continue; // a rest heals between these floors
    const lastHp = new Map<string, number>();
    for (const p of dry.floors[i - 1].parts) lastHp.set(p.hero, p.hp[1]);
    const seen = new Set<string>();
    for (const p of dry.floors[i].parts) {
      if (seen.has(p.hero)) continue;
      seen.add(p.hero);
      const before = lastHp.get(p.hero);
      if (before === undefined || before >= p.maxHp) continue;
      compared++;
      if (p.hp[0] !== before) carriedOk = false;
    }
  }
  carriedOk &&= compared > 0;
  check('HP carries from floor to floor (not reset to full)', carriedOk);
  // replay one part with simulate and its stored start
  const p = a.floors[0].parts[0];
  const re = simulate(t.heroes.find((h) => h.build.hero === p.hero)!.build, floors[0].enemy, p.seed, TW.TOWER_DAY, { start: p.start, ...(p.stopAt ? { stopAt: p.stopAt } : {}), ...(p.fatigueAt ? { fatigueAt: p.fatigueAt } : {}) });
  check('a part replays from its log', re.left!.hp[0] === p.hp[1] && re.left!.hp[1] === p.foe[1]);
  const one = TW.climb(t, floors, 42, { band: 'fair', upTo: 1 });
  check('the 1-floor taster stops after F1', one.floors.length === 1);
}
{
  // hand-off Seals fire on a KO or a swap
  let carried = 0;
  let fired = new Set<string>();
  for (let s = 0; s < 6; s++) {
    const c = TW.climb(team([seal('poison'), seal('burn'), seal('hit')]), floors, 1000 + s, { band: 'fair' });
    for (const f of c.floors) for (const p of f.parts) for (const k of p.tokens) {
      if (k.k === 'carried') carried++;
      if (k.k === 'fired') fired.add(k.seal);
    }
  }
  check('Venom / Ignite carry DoT stacks over a tag', carried > 0, `${carried} carries`);
  check('hand-off Seals fire (Venom, Ignite)', fired.has('poison') && fired.has('burn'), [...fired].join(','));
  // Charge on the Lead: the next hero's start has the first-hit charge; Frost: the enemy starts frozen
  let charge = false;
  let frost = false;
  let tail = false;
  let stray = false;
  for (let s = 0; s < 8; s++) {
    const c = TW.climb(team([seal('hit'), seal('ice'), seal('wind')], ['assassin', 'witch', 'chrono']), floors, 3000 + s, { band: 'fair' });
    for (const f of c.floors) for (let i = 1; i < f.parts.length; i++) {
      const prev = f.parts[i - 1].hero;
      const st = f.parts[i].start;
      if (prev === 'assassin' && (st[0].charge ?? 0) > ONE) charge = true;
      if (prev === 'witch' && (st[1].frozen ?? 0) > 0) frost = true;
      if (prev === 'chrono' && (st[0].hasteP ?? 0) > 0) tail = true;
      if (prev !== 'assassin' && (st[0].charge ?? 0) > ONE) stray = true;
    }
  }
  check('Charge, Frost and Tailwind reach only the next hero', charge && frost && tail && !stray, `${charge} ${frost} ${tail} ${stray}`);
  fired = new Set();
  for (let s = 0; s < 4; s++) {
    const c = TW.climb(team([seal('shield'), seal('time'), seal('dodge')], ['knight', 'sage', 'duelist']), floors, 2000 + s, { band: 'fair' });
    for (const f of c.floors) for (const p of f.parts) for (const k of p.tokens) if (k.k === 'fired') fired.add(k.seal);
  }
  check('flat Seals fire (Shield, Tick, Riposte)', fired.has('shield') && fired.has('time') && fired.has('dodge'), [...fired].join(','));
  // Shield goes to the ally who enters after the holder leaves, never to the holder or before it
  let early = false;
  for (let s = 0; s < 4; s++) {
    const c = TW.climb(team([undefined, seal('shield'), undefined], ['sage', 'knight', 'duelist']), floors, 4000 + s, { band: 'fair' });
    for (const f of c.floors) {
      const k = f.parts.findIndex((p) => p.hero === 'knight');
      f.parts.forEach((p, i) => { if (p.tokens.some((x) => x.k === 'fired' && x.seal === 'shield') && (k < 0 || i <= k)) early = true; });
    }
  }
  check('Shield never fires before its holder has left', !early);
}
{
  // bands: Pure ignores Kit and Seals; Fair clamps gear at ×1.18
  const kit3: TW.TowerKit = { tier: 3, line: 'poison' };
  check('T3 Kit on its line is ×1.21, off it ×1.18', TW.kitMult(kit3, 'thornguard') === P(1.21) && TW.kitMult(kit3, 'pyro') === P(1.18));
  const withKit = team([seal('poison'), seal('burn'), seal('hit')], undefined, kit3);
  const pure = TW.climb(withKit, floors, 7, { band: 'pure' });
  const bare = TW.climb(team([undefined, undefined, undefined]), floors, 7, { band: 'pure' });
  check('Pure: Kit and Seals change nothing', JSON.stringify(pure) === JSON.stringify(bare));
  const fair = TW.climb(withKit, floors, 7, { band: 'fair' });
  check('Fair: gear is clamped at ×1.18', fair.floors[0].parts[0].start[0].hpP! <= P(1.18) && fair.floors[0].parts[0].start[0].atkP! <= P(1.18));
  const full = TW.climb(withKit, floors, 7, { band: 'full' });
  check('Full: gear above ×1.18 counts', full.floors[0].parts[0].start[0].hpP === P(1.21));
}
{
  const bad = team([undefined, undefined, undefined], ['pyro', 'pyro', 'knight']);
  let threw = false;
  try {
    TW.climb(bad, floors, 1, { band: 'fair' });
  } catch {
    threw = true;
  }
  check('a team must be 3 different heroes', threw);
}

if (fails) {
  console.error(`${fails} tower check(s) failed`);
  process.exit(1);
}
console.log('all tower checks passed');
