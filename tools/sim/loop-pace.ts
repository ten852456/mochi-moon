// How long the long goals take, today and under the proposal in docs/design/ENGAGEMENT.md: hero adoptions and Tower
// equipment. Arithmetic and dice on the live tables with ASSUMED play habits (below), not player data.
//   npx tsx tools/sim/loop-pace.ts
import { DAILY_GIFTS } from '../../src/shared/daily';
import { EVENT_REWARD_STARDUST } from '../../src/shared/eventReward';
import { BOSS_DROPS, DROP_ODDS, SCRAP_PARTS, UPGRADE } from '../../src/shared/gear';
import { STARDUST_BY_WINS } from '../../src/shared/rewards';
import { CHAIN_DUST_BOSS, CHAIN_DUST_FLOOR } from '../../src/shared/towerLoot';
import { ADOPT_STARDUST, CASUAL_STARDUST, RANKED_STARDUST } from '../../src/sim/farm';
import { Rng } from '../../src/sim/rng';

// wins a run, Casual runs a day beside the one free Ranked run, play days a week, highest boss cleared each climb
const HABITS = [
  { name: 'light', wins: 4, casual: 1, days: 4, boss: 5 },
  { name: 'regular', wins: 6, casual: 2, days: 6, boss: 10 },
  { name: 'active', wins: 8, casual: 3, days: 7, boss: 15 },
];
const ADOPT_NEW = [300, 600, 1000, 1500, 2100, 2800];
const gift = DAILY_GIFTS.reduce((a, g) => a + (g.stardust ?? 0), 0) / DAILY_GIFTS.length;

console.log('stardust a calendar day, and the calendar day each hero is adopted (today → proposed prices)');
for (const h of HABITS) {
  const floors = h.boss + 3;
  const bosses = h.boss / 5;
  const play = STARDUST_BY_WINS[h.wins] * (RANKED_STARDUST + h.casual * CASUAL_STARDUST[0]) + gift + EVENT_REWARD_STARDUST + (floors - bosses) * CHAIN_DUST_FLOOR + bosses * CHAIN_DUST_BOSS;
  const day = (play * h.days) / 7;
  const when = (p: number[]) => p.map((_, i) => Math.ceil(p.slice(0, i + 1).reduce((a, b) => a + b, 0) / day)).join(' / ');
  console.log(`  ${h.name.padEnd(8)} ${day.toFixed(0).padStart(4)}   ${when(ADOPT_STARDUST)}   →   ${when(ADOPT_NEW)}`);
}

/** climbs until the first T3 weapon; `miss`: weapon parts a clear of F5 gives when no piece drops */
function climbsToT3(rng: Rng, miss: number): number {
  let best = 0, parts = 0, clears = 0;
  const tries = [0, 0];
  for (let c = 1; c < 2000; c++) {
    clears++;
    const b = BOSS_DROPS[5];
    const sure = clears >= b.sure;
    if (sure) clears = 0;
    if (sure || rng.next() < DROP_ODDS) {
      const tier = sure ? b.sureTier : rng.next() < b.high ? b.tiers[1] : b.tiers[0];
      // the better piece is kept, the other one is taken apart
      if (tier > best) { if (best) parts += SCRAP_PARTS[best as 1]; best = tier; } else parts += SCRAP_PARTS[tier];
    } else parts += miss;
    while (best && best < 3 && parts > 0) {
      const u = UPGRADE[best as 1 | 2];
      parts--;
      if (++tries[best - 1] >= u.sure || rng.next() < u.odds) { tries[best - 1] = 0; best++; }
    }
    if (best === 3) return c;
  }
  return 2000;
}
console.log('counted climbs (1 a day) that clear F5 until the first T3 weapon, 20,000 rolls: median / slowest 10%');
for (const [name, miss] of [['today', 0], ['a miss gives 1 part', 1]] as const) {
  const rng = new Rng(20261224);
  const a = Array.from({ length: 20_000 }, () => climbsToT3(rng, miss)).sort((x, y) => x - y);
  console.log(`  ${name.padEnd(20)} ${a[10_000]} / ${a[18_000]}`);
}
