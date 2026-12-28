// How high teams of bots climb the new Tower (src/shared/heroTower.ts), by stars: `npx tsx tools/hero-tower.ts [teams]`.
import * as G from '../src/shared/roster';
import { climb, floorMs, type Climber } from '../src/shared/heroTower';
import { PICK_HEROES, foeRun, teamOf } from '../src/sim/pick/run';
import { Rng, hashSeed } from '../src/sim/rng';

const N = Number(process.argv[2] ?? 40);
for (const [st, lv] of [[1, 1], [1, 10], [2, 5], [3, 5], [4, 5], [5, 1]]) {
  const got: number[] = [], secs: number[] = [], hours: number[] = [], alive: number[] = [];
  const by: Record<string, number[]> = {};
  const ms0 = performance.now();
  for (let i = 0; i < N; i++) {
    const rng = new Rng(hashSeed('team', i));
    const types = [...PICK_HEROES];
    const team: Climber[] = [0, 1, 2].map((k) => {
      const t = types.splice(rng.int(types.length), 1)[0];
      return { t, n: k, st, lv, iv: G.rollStats(hashSeed(i, k)), tr: [], build: teamOf(foeRun(12, hashSeed(i, 'b', k), [t])) };
    });
    // the most HP and Defense in front, as a player would
    team.sort((a, b) => { const p = (h: Climber) => { const s = G.statsOf(h); return s.hp * (500 + s.def); }; return p(b) - p(a); });
    const r = climb(team, i);
    const n = r.filter((f) => f.ok).length;
    got.push(n);
    secs.push(...r.map((f) => f.t / 10));
    hours.push(r.reduce((a, f) => a + floorMs(f), 0) / 3_600_000);
    alive.push(r[Math.max(0, n - 1)].hp.filter((x) => x > 0).length);
    for (const h of team) (by[h.t] ??= []).push(n);
  }
  got.sort((a, b) => a - b); secs.sort((a, b) => a - b); hours.sort((a, b) => a - b);
  const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  console.log(`${st}★ lv${lv}: floor ${q(got, 0.1)} / ${q(got, 0.5)} / ${q(got, 0.9)} (10% / middle / 90%) · fight ${q(secs, 0.5)}s, longest ${q(secs, 1)}s · climb ${q(hours, 0.5).toFixed(1)} h · alive ${mean(alive).toFixed(1)} · ${((performance.now() - ms0) / N).toFixed(0)} ms each`);
  if (process.argv[3]) console.log('   ', Object.entries(by).map(([k, v]) => `${k} ${mean(v).toFixed(1)}`).join(', '));
}
