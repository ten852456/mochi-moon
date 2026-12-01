// Tower harness (v2: the team against monsters): how far teams climb, where they stop, and which archetype does best.
// npx tsx tools/sim/tower.ts [days=7] [teams=40]
import * as TW from '../../src/sim/tower';
import { aiBuild } from '../../src/sim/bot';
import { HEROES } from '../../src/sim/heroes';
import { Rng, hashSeed } from '../../src/sim/rng';
import { MONSTERS } from '../../src/sim/monsters';
import { LINES, type Build, type Line } from '../../src/sim/types';

const days = Number(process.argv[2] ?? 7);
const nTeams = Number(process.argv[3] ?? 40);
const tierOf = (i: number) => (i % 3 === 0 ? 'hard' : 'normal') as 'hard' | 'normal';
const build = (hero: string, seed: number, tier: 'hard' | 'normal' = 'hard'): Build => {
  const h = HEROES.find((x) => x.id === hero)!;
  const r = new Rng(seed);
  return aiBuild(hero, 9, [h.line, r.pick(LINES.filter((l) => l !== h.line))], seed, tier);
};

/** heroes front → back */
const ARCH: Record<string, { heroes: string[]; seals: Line[] }> = {
  rot: { heroes: ['thornguard', 'pyro', 'assassin'], seals: ['poison', 'burn', 'hit'] },
  freeze: { heroes: ['knight', 'witch', 'assassin'], seals: ['shield', 'ice', 'hit'] },
  bulwark: { heroes: ['knight', 'sage', 'berserker'], seals: ['shield', 'time', 'heal'] },
  burst: { heroes: ['duelist', 'chrono', 'assassin'], seals: ['dodge', 'wind', 'hit'] },
  gold: { heroes: ['knight', 'luckycat', 'pyro'], seals: ['shield', 'gold', 'burn'] },
};
const reachedBy: Record<string, number[]> = {};
const stopAt: Record<number, number> = {};
const secs: Record<string, number[]> = { normal: [], mini: [], grand: [] };
const breaks: Record<string, number[]> = { normal: [], mini: [], grand: [] };
/** timed boss ultimates: wind-ups, interrupted (a break during the wind-up), landed; per monster and per team */
const wind: Record<string, { w: number; i: number; l: number }> = {};
const TIMED = new Set(MONSTERS.flatMap((m) => (m.ults ?? []).filter((u) => u.kind === 'timed').map((u) => u.id)));
const windOf = (k: string) => (wind[k] ??= { w: 0, i: 0, l: 0 });
for (let d = 0; d < days; d++) {
  const floors = TW.floorsFor(1, d);
  for (const [name, a] of Object.entries(ARCH)) {
    for (let k = 0; k < Math.ceil(nTeams / 5); k++) {
      const team: TW.TowerTeam = {
        heroes: a.heroes.map((h, i) => ({ build: build(h, hashSeed('team', name, d, k, i), tierOf(k)), seal: { line: a.seals[i], grade: 'C', roll: 7, timing: 'early' }, kit: { tier: 2 } })) as TW.TowerTeam['heroes'],
        supplyRule: name === 'gold' ? 'none' : 'auto',
        supplies: { ration: 2, spareHeart: 1 },
      };
      const c = TW.climb(team, floors, hashSeed('climb', name, d, k), { band: 'fair' });
      (reachedBy[name] ??= []).push(c.reached);
      const lastF = c.floors.at(-1);
      if (lastF && !lastF.cleared) stopAt[lastF.n] = (stopAt[lastF.n] ?? 0) + 1;
      for (const f of c.floors) {
        if (f.cleared) secs[f.kind].push(f.ticks / 10);
        breaks[f.kind].push(f.tokens.reduce((n, t) => n + (t.k === 'break' ? t.n : 0), 0));
        if (f.kind !== 'normal')
          for (const e of TW.replayFloor(f).events ?? []) {
            const k = e.type === 'windup' ? 'w' : e.type === 'interrupt' ? 'i' : e.type === 'move' && e.ult && TIMED.has(e.move) ? 'l' : null;
            if (!k) continue;
            windOf(f.monster)[k]++;
            windOf('team:' + name)[k]++;
          }
      }
    }
  }
}
const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
console.log(`Tower harness v2: ${days} daily draws × ${nTeams} teams (fair band, C7 Seals, T2 Kit, 2 Rations + 1 Spare Heart)`);
for (const [name, xs] of Object.entries(reachedBy))
  console.log(`${name.padEnd(8)} median F${med(xs)}  max F${Math.max(...xs)}  F5+ ${Math.round((100 * xs.filter((x) => x >= 5).length) / xs.length)}%  F10+ ${Math.round((100 * xs.filter((x) => x >= 10).length) / xs.length)}%  F20 ${Math.round((100 * xs.filter((x) => x >= 20).length) / xs.length)}%`);
console.log('stopped on:', Object.entries(stopAt).sort((a, b) => Number(a[0]) - Number(b[0])).map(([f, n]) => `F${f}×${n}`).join(' '));
for (const k of Object.keys(secs)) console.log(`${k.padEnd(7)} cleared fights: median ${med(secs[k])}s · breaks per fight median ${med(breaks[k])}`);
const pc = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
console.log('timed boss ultimates (wind-ups → interrupted by a break / landed; the rest were cut off by the fight ending):');
for (const [k, v] of Object.entries(wind)) console.log(`  ${k.padEnd(16)} wind-ups ${v.w}  interrupted ${v.i} (${pc(v.i, v.w)}%)  landed ${v.l} (${pc(v.l, v.w)}%)`);
