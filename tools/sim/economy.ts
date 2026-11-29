// v5.1 economy check (build plan task 17): a 42-day season, day by day, per player type, with the numbers in the code
// (town rates and costs from src/sim/farm.ts, stardust from routes/meta.ts, Seals and Moonstone from src/shared/vault.ts,
// crafting from src/shared/craft.ts, Tower rewards from routes/tower.ts, Tower reach from tools/sim/tower.ts).
// It is an accounting model, not a fight sim: run results and Tower floors come from distributions [I] (below).
//   npx tsx tools/sim/economy.ts [seed=1] [players=200]
import * as F from '../../src/sim/farm';
import { CRAFT_COST } from '../../src/shared/craft';
import * as V from '../../src/shared/vault';
import { STARDUST_BY_WINS } from '../../src/server/routes/meta';
import { Rng } from '../../src/sim/rng';

const DAYS = 42;
const seed = Number(process.argv[2] ?? 1);
const N = Number(process.argv[3] ?? 200);

interface Kind {
  name: string;
  ranked: number;
  casual: number;
  /** collects a day: hours of storage the town fills (2 collects a day ≈ full uptime once storage ≥ 12 h) */
  collects: number;
  /** counted climbs a day (banked 3) */
  climbs: number;
  /** a skill shift on run wins: mean wins of a run [I] */
  winMean: number;
  /** Tower: share of daily climbs that clear F20 once the team has T2 Kit and C Seals [I, tools/sim/tower.ts 0-11%] */
  f20: number;
}
const KINDS: Kind[] = [
  { name: 'free 1 h/day', ranked: 3, casual: 1, collects: 2, climbs: 1, winMean: 5, f20: 0.08 },
  { name: 'casual 20 min/day', ranked: 1, casual: 1, collects: 1, climbs: 0.5, winMean: 4, f20: 0.03 },
  { name: 'heavy 3 h/day', ranked: 3, casual: 6, collects: 3, climbs: 1, winMean: 6, f20: 0.18 },
];

/** wins of a run: a clipped normal around the mean (sd 2.5) [I] */
const winsOf = (r: Rng, mean: number) => {
  const u = Math.max(1e-9, r.next());
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.next());
  return Math.max(0, Math.min(10, Math.round(mean + 2.5 * z)));
};

interface P {
  stardust: number;
  res: { wood: number; ore: number; crystal: number };
  lv: Record<F.Building, number>;
  owned: number;
  tickets: number;
  seals: number;
  sealsC: number;
  claimsFreeD: number;
  lineRank: number;
  kit: number;
  kitUses: number;
  moonstone: number;
  moonEarned: number;
  cracked: number;
  reachedF20: boolean;
  spent: Record<string, number>;
}
const newP = (): P => ({
  stardust: 0, res: { wood: 0, ore: 0, crystal: 0 }, lv: { lumber: 1, mine: 1, shrine: 1 }, owned: F.STARTERS.length, tickets: 0,
  seals: 0, sealsC: 0, claimsFreeD: 0, lineRank: 0, kit: 0, kitUses: 0, moonstone: 0, moonEarned: 0, cracked: 0, reachedF20: false, spent: {},
});
const pay = (p: P, c: Partial<Record<'wood' | 'ore' | 'crystal' | 'stardust', number>>, why: string) => {
  for (const [k, v] of Object.entries(c)) if ((k === 'stardust' ? p.stardust : p.res[k as 'wood']) < (v ?? 0)) return false;
  for (const [k, v] of Object.entries(c)) {
    if (k === 'stardust') p.stardust -= v ?? 0;
    else p.res[k as 'wood'] -= v ?? 0;
    p.spent[why] = (p.spent[why] ?? 0) + (v ?? 0);
  }
  return true;
};

function day(p: P, k: Kind, d: number, r: Rng) {
  // town: heroes fill the slots of the three landmarks; output per hero-hour × the level multiplier, for the hours the
  // storage covers between collects
  // heroes go round-robin to the three landmarks while they have free slots (shrine first: crystal is the key)
  const order: F.Building[] = ['shrine', 'mine', 'lumber'];
  const workers: Record<F.Building, number> = { shrine: 0, mine: 0, lumber: 0 };
  for (let h = 0; h < p.owned; h++) {
    const b = order.filter((x) => workers[x] < F.SLOTS[Math.min(4, p.lv[x] - 1)]).sort((x, y) => workers[x] - workers[y])[0];
    if (!b) break;
    workers[b]++;
  }
  for (const b of order) {
    const hours = Math.min(24, k.collects * F.STORAGE_H[Math.min(4, p.lv[b] - 1)]);
    const res = F.RES_OF[b];
    p.res[res] += workers[b] * hours * F.RATE[res] * F.outputMult(b, p.lv[b]);
  }
  // Arena runs: stardust by wins, a ticket per Ranked run (1 free a day, 7+ wins gives it back)
  p.tickets += 1;
  let best = 0;
  for (let i = 0; i < k.ranked; i++) {
    if (p.tickets < 1 && !pay(p, F.TICKET_COST, 'tickets')) break;
    if (p.tickets >= 1) p.tickets--;
    const w = winsOf(r, k.winMean);
    best = Math.max(best, w);
    p.stardust += Math.round(STARDUST_BY_WINS[w] * F.RANKED_STARDUST);
    if (w >= 7) p.tickets++;
    p.lineRank += 1;
  }
  for (let i = 0; i < k.casual; i++) {
    const w = winsOf(r, k.winMean);
    best = Math.max(best, w);
    p.stardust += Math.round(STARDUST_BY_WINS[w] * (i < F.CASUAL_FULL_RUNS ? F.CASUAL_STARDUST[0] : F.CASUAL_STARDUST[1]));
    p.lineRank += 1;
  }
  // the Seal tray: 1 claim a day when a run reached 3+ wins (C at 5+ wins and line rank 30)
  if (best >= V.SEAL_D_WINS && p.seals < V.STASH_MAX) {
    const c = best >= V.SEAL_C_WINS && p.lineRank >= V.LINE_RANK_C;
    const cost = c ? V.SEAL_COST.C : p.claimsFreeD < V.FREE_D_SEALS ? { stardust: 0, crystal: 0 } : V.SEAL_COST.D;
    if (pay(p, cost, 'seals')) {
      p.seals++;
      if (c) p.sealsC++;
      else if (cost.stardust === 0) p.claimsFreeD++;
    }
  }
  // adoption: the next hero as soon as it is affordable (stardust + 3 crystal)
  const ad = { stardust: F.ADOPT_STARDUST[Math.min(p.owned - F.STARTERS.length, F.ADOPT_STARDUST.length - 1)], crystal: F.ADOPT_CRYSTAL };
  if (p.owned < 10 && pay(p, ad, 'adoption')) p.owned++;
  // upgrades: the cheapest affordable landmark (shrine stops at Lv5), keeping 80 ore for Kit once the Tower opens
  for (const b of (['shrine', 'mine', 'lumber'] as F.Building[]).sort((x, y) => p.lv[x] - p.lv[y])) {
    if (p.lv[b] >= F.maxLvOf(b)) continue;
    const c = F.upgradeCost(p.lv[b]);
    const keep = d >= 3 ? 80 : 0;
    // crystal goes to Seals and heroes first: an upgrade may use it only above a 4-crystal reserve
    if ((c.ore ?? 0) + keep > p.res.ore || (c.crystal ?? 0) + (c.crystal ? 4 : 0) > p.res.crystal) continue;
    if (pay(p, c, 'upgrades')) p.lv[b]++;
  }
  // the Tower (opens with the first Seal): Kit T2 for the team, climbs, ore, weekly Moonstone at F20 (cap 2 a week)
  if (p.seals > 0) {
    if (p.kitUses < 6 && pay(p, CRAFT_COST.kit2, 'kit')) {
      p.kit++;
      p.kitUses += V.KIT_USES;
    }
    if (r.next() < k.climbs) {
      const geared = p.kitUses > 0 && p.sealsC > 0;
      const reached = geared && r.next() < k.f20 ? 20 : 8 + Math.floor(r.next() * 8);
      p.res.ore += 2 * Math.min(15, reached);
      if (p.kitUses > 0) p.kitUses = Math.max(0, p.kitUses - 2 * 3);
      if (reached >= 20) {
        p.reachedF20 = true;
        const week = Math.floor(d / 7);
        const got = (p as unknown as { moonWeek?: Record<number, number> }).moonWeek ??= {};
        if ((got[week] ?? 0) < V.MOONSTONE_WEEK_CAP) {
          got[week] = (got[week] ?? 0) + 1;
          p.moonstone++;
          p.moonEarned++;
        }
      }
    }
    // a heavy player Cracks a C Seal when Moonstone and crystal allow (1 Moonstone + 2 crystal a step on average)
    if (k.name.startsWith('heavy') && p.sealsC > 0 && p.moonstone >= 1 && pay(p, { crystal: 2 }, 'crack')) {
      p.moonstone--;
      p.cracked++;
    }
  }
}

const rng = new Rng(seed);
console.log(`v5.1 economy check: ${N} players per type, ${DAYS} days (seed ${seed})\n`);
for (const k of KINDS) {
  const ps = Array.from({ length: N }, newP);
  const weekly: { w: number; stardust: number; crystal: number; wood: number; ore: number; owned: number; seals: number; moon: number }[] = [];
  for (let d = 0; d < DAYS; d++) {
    for (const p of ps) day(p, k, d, rng);
    if ((d + 1) % 7 === 0) {
      const med = (f: (p: P) => number) => [...ps].map(f).sort((a, b) => a - b)[Math.floor(N / 2)];
      weekly.push({ w: (d + 1) / 7, stardust: med((p) => p.stardust), crystal: med((p) => p.res.crystal), wood: Math.round(med((p) => p.res.wood)), ore: Math.round(med((p) => p.res.ore)), owned: med((p) => p.owned), seals: med((p) => p.seals), moon: med((p) => p.moonEarned) });
    }
  }
  console.log(`## ${k.name}`);
  console.log('week | stardust | crystal | wood | ore | heroes | Seals | Moonstone earned');
  for (const x of weekly) console.log(`${x.w} | ${x.stardust} | ${Math.round(x.crystal)} | ${x.wood} | ${x.ore} | ${x.owned} | ${x.seals} | ${x.moon}`);
  const f20 = ps.filter((p) => p.reachedF20).length / N;
  const moonWeek = ps.reduce((a, p) => a + p.moonEarned, 0) / N / (DAYS / 7);
  const spend = Object.entries(ps.reduce((a, p) => { for (const [kk, v] of Object.entries(p.spent)) a[kk] = (a[kk] ?? 0) + v / N; return a; }, {} as Record<string, number>)).map(([kk, v]) => `${kk} ${Math.round(v)}`).join(', ');
  console.log(`players who ever cleared F20: ${Math.round(f20 * 100)}% · Moonstone per player-week: ${moonWeek.toFixed(2)} · spent per player (all currencies): ${spend}\n`);
}
