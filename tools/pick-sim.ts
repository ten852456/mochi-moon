// How hard is pick mode for a player who picks sensibly? Both sides play its rules (bots, not real players).
// Run: npx tsx tools/pick-sim.ts [games per hero]
import { hashSeed } from '../src/sim/rng';
import * as P from '../src/sim/pick/run';

const N = Number(process.argv[2]) || 60;
for (const hero of P.PICK_HEROES) {
  const wins: number[] = [], fights: number[] = [];
  let coins = 0, cleared = 0, rounds = 0, skills = 0, secs = 0, all = 0;
  for (let g = 0; g < N; g++) {
    const s = P.newPickRun(hero, hashSeed('sim', hero, g));
    while (s.phase === 'pick') {
      P.botPicks(s);
      const round = s.round;
      if (round === 6) coins += s.coins;
      const f = P.fight(s) as P.FightInfo;
      fights[round] = (fights[round] ?? 0) + 1;
      wins[round] = (wins[round] ?? 0) + +f.won;
      secs += f.secs;
      all++;
    }
    cleared += +(s.phase === 'won');
    rounds += s.round;
    skills += s.board.filter((k) => !!k).length;
  }
  console.log(`${hero.padEnd(9)} cleared ${Math.round((cleared / N) * 100)}% · ${(rounds / N).toFixed(1)} rounds · ${(skills / N).toFixed(1)} skills at the end · ${(secs / all).toFixed(0)}s a fight · ${(coins / N).toFixed(0)} coins unused in round 6 · win rate by round ${fights.map((f, r) => `${r}:${Math.round((wins[r] / f) * 100)}`).filter(Boolean).slice(0, 12).join(' ')}`);
}
