// Tower harness (v5.1 build plan task 9): how far teams climb, and which archetype wins where.
// npx tsx tools/sim/tower.ts [days=7] [teams=40]
import * as TW from '../../src/sim/tower';
import { P } from '../../src/sim/fixed';
import { aiBuild } from '../../src/sim/bot';
import { HEROES } from '../../src/sim/heroes';
import { Rng, hashSeed } from '../../src/sim/rng';
import { LINES, type Build, type Line } from '../../src/sim/types';

const days = Number(process.argv[2] ?? 7);
const nTeams = Number(process.argv[3] ?? 40);
const tierOf = (i: number) => (i % 3 === 0 ? 'hard' : 'normal') as 'hard' | 'normal';
const build = (hero: string, seed: number, tier: 'hard' | 'normal' = 'hard'): Build => {
  const h = HEROES.find((x) => x.id === hero)!;
  const r = new Rng(seed);
  return aiBuild(hero, 9, [h.line, r.pick(LINES.filter((l) => l !== h.line))], seed, tier);
};
const pool: TW.Ghost[] = HEROES.flatMap((h, i) => [0, 1, 2].map((k) => ({ build: build(h.id, hashSeed('pool', i, k)), by: `bot-${h.id}` })));

const ARCH: Record<string, { heroes: string[]; seals: Line[] }> = {
  rot: { heroes: ['thornguard', 'pyro', 'assassin'], seals: ['poison', 'burn', 'hit'] },
  freeze: { heroes: ['witch', 'assassin', 'duelist'], seals: ['ice', 'hit', 'dodge'] },
  bulwark: { heroes: ['knight', 'sage', 'berserker'], seals: ['shield', 'time', 'heal'] },
  burst: { heroes: ['assassin', 'chrono', 'duelist'], seals: ['hit', 'wind', 'dodge'] },
  gold: { heroes: ['luckycat', 'knight', 'pyro'], seals: ['gold', 'shield', 'burn'] },
};
const reachedBy: Record<string, number[]> = {};
const bestOn: Record<string, number> = {};
let floorsSeen = 0;
const heroCount: Record<string, number> = {};
for (let d = 0; d < days; d++) {
  const floors = TW.floorsFor(1, d, pool);
  const tries: Record<number, Record<string, [number, number]>> = {};
  for (const [name, a] of Object.entries(ARCH)) {
    for (let k = 0; k < Math.ceil(nTeams / 5); k++) {
      const team: TW.TowerTeam = {
        heroes: a.heroes.map((h, i) => ({ build: build(h, hashSeed('team', name, d, k, i), tierOf(k)), seal: { line: a.seals[i], grade: 'C', roll: 7, timing: 'early' }, kit: { tier: 2 } })) as TW.TowerTeam['heroes'],
        finisherAt: P(TW.FINISHER_AT),
        supplyRule: name === 'gold' ? 'none' : 'auto',
        supplies: { ration: 2, spareHeart: 1 },
      };
      const c = TW.climb(team, floors, hashSeed('climb', name, d, k), { band: 'fair' });
      (reachedBy[name] ??= []).push(c.reached);
      for (const f of c.floors) {
        const t = ((tries[f.n] ??= {})[name] ??= [0, 0]);
        t[0]++;
        if (f.cleared) t[1]++;
      }
    }
  }
  for (const [fn, byArch] of Object.entries(tries)) {
    if (Number(fn) < 11) continue;
    const best = Object.entries(byArch).sort((x, y) => y[1][1] / y[1][0] - x[1][1] / x[1][0])[0];
    if (best && best[1][0] >= 2) { bestOn[best[0]] = (bestOn[best[0]] ?? 0) + 1; floorsSeen++; }
  }
}
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log(`Tower harness: ${days} daily draws × ${nTeams} teams (fair band, C7 Seals, T2 Kit)`);
for (const [name, xs] of Object.entries(reachedBy))
  console.log(`${name.padEnd(8)} median F${med(xs)}  max F${Math.max(...xs)}  F10+ ${Math.round((100 * xs.filter((x) => x >= 10).length) / xs.length)}%  F20 ${Math.round((100 * xs.filter((x) => x >= 20).length) / xs.length)}%  best on ${Math.round((100 * (bestOn[name] ?? 0)) / Math.max(1, floorsSeen))}% of floors`);
