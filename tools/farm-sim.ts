// Idle town tuning harness (6-week season). Plays the town with the real rules in src/sim/farm.ts (every collect,
// send, craft, upgrade and adoption goes through applyOp) for three kinds of player, with the Arena and the Tower
// around it as an accounting model (stardust by wins from routes/meta.ts, Seals from shared/vault.ts, Tower crafting
// from shared/craft.ts). Prints the first day, a weekly table per kind and the targets with ✓ / ✗.
//   npm run farm-sim [-- days=42 seed=1 n=40]
// Numbers marked [I] in the kinds are guesses until the playtest measures them (/admin → v5.1).
import * as F from '../src/sim/farm';
import { HEROES } from '../src/sim/heroes';
import { Rng } from '../src/sim/rng';
import { CRAFT_COST, CRAFTS_PER_DAY } from '../src/shared/craft';
import * as V from '../src/shared/vault';
import { STARDUST_BY_WINS } from '../src/server/routes/meta';

const H = 3_600_000;
const arg = (k: string, d: number) => Number(process.argv.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
const DAYS = arg('days', 42);
const SEED = arg('seed', 1);
const N = arg('n', 40);
const T0 = Date.parse('2027-01-04T00:00:00+07:00');

interface Kind {
  name: string;
  /** hours of the day the player opens the town (the first one also plays the day's runs) */
  visits: number[];
  ranked: number;
  casual: number;
  /** mean wins of a run [I] */
  winMean: number;
  /** counted Tower climbs a day [I] */
  climbs: number;
}
const KINDS: Kind[] = [
  { name: 'free 1 h/day (08, 21)', visits: [8, 21], ranked: 3, casual: 1, winMean: 5, climbs: 1 },
  { name: 'casual 20 min/day (20)', visits: [20], ranked: 1, casual: 1, winMean: 4, climbs: 0.5 },
  { name: 'heavy 3 h/day (every 4 h)', visits: [8, 12, 16, 20, 23], ranked: 3, casual: 6, winMean: 6, climbs: 1 },
];
const RES = ['wood', 'ore', 'crystal'] as const;
type R = (typeof RES)[number];

const winsOf = (r: Rng, mean: number) => {
  const u = Math.max(1e-9, r.next());
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.next());
  return Math.max(0, Math.min(10, Math.round(mean + 2.5 * z)));
};

interface Week {
  lv: string;
  heroes: number;
  workers: string;
  stock: Record<R, number>;
  stardust: number;
  mint: Record<R, number>;
  burn: Record<R, number>;
  /** share of possible work time lost because a job's storage was full before the visit */
  idle: number;
  /** share of made resources thrown away by a full warehouse */
  capped: number;
  /** upgrades bought this week */
  ups: number;
  /** hours of the lumber yard's whole output for its next level */
  nextH: number;
  /** visits where nothing in the town could be bought (no upgrade, no ticket, no adoption) */
  dead: number;
}

function simulate(k: Kind, seed: number, log?: string[]) {
  const rng = new Rng(seed);
  const f = F.newFarm(T0 + 8 * H);
  let stardust = 0;
  let seals = 0;
  let freeD = 0;
  let lineRank = 0;
  let kitUses = 0;
  const z = () => ({ wood: 0, ore: 0, crystal: 0 });
  let wk = { mint: z(), burn: z(), possible: 0, lost: 0, made: 0, thrown: 0, ups: 0, visits: 0, dead: 0 };
  const weeks: Week[] = [];
  const ctx = (now: number): F.OpCtx => ({ now, scale: 1, stardust, season: 's1', rng: () => rng.next() });
  const op = (o: F.FarmOp, now: number) => {
    const before = { ...f.res };
    const r = F.applyOp(f, o, ctx(now));
    if (typeof r === 'string') return false;
    stardust -= r.stardust;
    for (const x of RES) {
      const d = f.res[x] - before[x];
      if (d > 0) wk.mint[x] += d;
      else wk.burn[x] -= d;
    }
    return true;
  };
  /** spend town resources outside farm.ts (Tower crafting, Seal merges): same accounting */
  const spend = (c: Partial<Record<R, number>>) => {
    if (RES.some((x) => f.res[x] < (c[x] ?? 0))) return false;
    for (const x of RES) {
      f.res[x] -= c[x] ?? 0;
      wk.burn[x] += c[x] ?? 0;
    }
    return true;
  };
  const t = (now: number) => `d${Math.floor((now - T0) / (24 * H))} ${String(new Date(now + 7 * H).getUTCHours()).padStart(2, '0')}:${String(new Date(now + 7 * H).getUTCMinutes()).padStart(2, '0')}`;
  const say = (now: number, s: string) => log?.push(`  ${t(now)}  ${s}`);

  /** heroes "Fill jobs" may send: owned, not already working (as the game's button; rotation heroes do not work) */
  const idleHeroes = (_now: number) => f.owned.filter((h) => !F.heroBusy(f, h));
  const visit = (now: number, plays: boolean) => {
    wk.visits++;
    // waste before collecting: work time past a full storage, and output a full warehouse cannot take
    for (const b of F.BUILDING_IDS)
      for (const j of f.jobs[b]) {
        const p = F.pending(f, b, j, now);
        const elapsed = Math.max(0, now - j.since) * p.speed;
        wk.possible += elapsed;
        wk.lost += Math.max(0, elapsed - p.used);
      }
    const before = { ...f.res };
    const pend = F.BUILDING_IDS.reduce((a, b) => a + f.jobs[b].reduce((s, j) => s + F.pending(f, b, j, now).n, 0), 0);
    op({ op: 'collect' }, now);
    const got = RES.reduce((a, x) => a + f.res[x] - before[x], 0);
    wk.made += pend;
    wk.thrown += Math.max(0, pend - got);
    if (got) say(now, `collect +${Math.round(f.res.wood - before.wood)} wood +${Math.round(f.res.ore - before.ore)} ore +${Math.round(f.res.crystal - before.crystal)} crystal`);
    const idle = idleHeroes(now);
    for (const s of F.fillPlan(f, idle)) op({ op: 'send', b: s.b, hero: s.hero }, now);

    let bought = false;
    // new-player ruins (Lv0): the first town quests repair them first, in the first-steps order (lumber, mine, shrine)
    for (const b of F.BUILDING_IDS)
      if (F.isRuin(f, b) && f.lv[b] === F.RUIN_LV && op({ op: 'upgrade', b }, now)) {
        bought = true;
        wk.ups++;
        say(now, `repair ${b} (Lv0 → Lv1)`);
      }
    if (plays) {
      // the Arena: free runs first, then crafted tickets
      let best = 0;
      for (let i = 0; i < k.ranked; i++) {
        if (f.free + f.tickets < 1) {
          if (!op({ op: 'craft', n: 1 }, now)) break;
          bought = true;
          say(now, 'craft a ticket');
        }
        F.spendRun(f, now);
        const w = winsOf(rng, k.winMean);
        best = Math.max(best, w);
        stardust += Math.round(STARDUST_BY_WINS[w] * F.RANKED_STARDUST);
        if (w >= F.RANKED_REFUND_WINS) f.tickets++;
        lineRank++;
      }
      for (let i = 0; i < k.casual; i++) {
        const w = winsOf(rng, k.winMean);
        best = Math.max(best, w);
        stardust += Math.round(STARDUST_BY_WINS[w] * F.stardustMult('casual', i + 1));
        lineRank++;
      }
      // the Seal tray: one claim a day (C at 5+ wins once the line has rank 30)
      if (best >= V.SEAL_D_WINS) {
        const c = best >= V.SEAL_C_WINS && lineRank >= V.LINE_RANK_C;
        const cost = c ? V.SEAL_COST.C : freeD < V.FREE_D_SEALS ? { stardust: 0, crystal: 0 } : V.SEAL_COST.D;
        if (stardust >= cost.stardust && spend({ crystal: cost.crystal })) {
          stardust -= cost.stardust;
          seals++;
          if (!c && cost.stardust === 0) freeD++;
        }
      }
      // merge 3 → 1 when the stash passes 8 (1 crystal)
      while (seals > 8 && spend({ crystal: V.MERGE_CRYSTAL })) seals -= V.MERGE_N - 1;
      // the Tower (opens with the first Seal): Kit T2, 2 Rations + 1 Spare Heart a climb [I]; ore back by floor
      if (seals > 0 && rng.next() < k.climbs) {
        let crafts = 0;
        if (kitUses < 6 && spend(CRAFT_COST.kit2)) {
          kitUses += V.KIT_USES;
          crafts++;
        }
        for (const c of ['ration', 'ration', 'spareHeart'] as const) if (crafts < CRAFTS_PER_DAY && spend(CRAFT_COST[c])) crafts++;
        const reached = 8 + Math.floor(rng.next() * 8);
        f.res.ore += 2 * Math.min(15, reached);
        wk.mint.ore += 2 * Math.min(15, reached);
        kitUses = Math.max(0, kitUses - 6);
      }
    }
    // adopt the next hero when the stardust and crystal are there
    const next = HEROES.find((h) => !f.owned.includes(h.id));
    if (next && op({ op: 'unlock', hero: next.id }, now)) {
      bought = true;
      say(now, `adopt ${next.id} (${f.owned.length} heroes)`);
      const idle2 = idleHeroes(now);
      for (const s of F.fillPlan(f, idle2)) op({ op: 'send', b: s.b, hero: s.hero }, now);
    }
    // upgrades: the cheapest landmark that can still level, keeping 120 ore for the next Kit from day 3 once the
    // Tower is open (as tools/sim/economy.ts)
    for (let guard = 0; guard < 30; guard++) {
      const can = F.BUILDING_IDS.filter((b) => f.lv[b] < F.maxLvOf(b)).sort((x, y) => (F.upgradeCost(f.lv[x]).wood ?? 0) - (F.upgradeCost(f.lv[y]).wood ?? 0));
      const b = can[0];
      if (!b) break;
      const c = F.upgradeCost(f.lv[b]);
      const keep = seals > 0 && now - T0 >= 3 * 24 * H ? CRAFT_COST.kit2 : {};
      if ((c.ore ?? 0) + (keep.ore ?? 0) > f.res.ore || (c.crystal ?? 0) + (c.crystal ? 2 : 0) > f.res.crystal) break;
      if (!op({ op: 'upgrade', b }, now)) break;
      bought = true;
      wk.ups++;
      say(now, `upgrade ${b} → Lv${f.lv[b]}`);
      for (const s of F.fillPlan(f, idleHeroes(now))) op({ op: 'send', b: s.b, hero: s.hero }, now);
    }
    if (!bought) wk.dead++;
  };

  // day 0: the player arrives at 08:00, plays the day's runs, sends the starters (the first shift fills in 5 min) and
  // comes back 10 min later
  visit(T0 + 8 * H, true);
  visit(T0 + 8 * H + 10 * 60_000, false);
  for (let d = 0; d < DAYS; d++) {
    k.visits.forEach((h, i) => {
      const now = T0 + d * 24 * H + h * H;
      if (d === 0 && h <= 8) return;
      // day 0's runs were played on arrival
      visit(now, i === 0 && d > 0);
    });
    if ((d + 1) % 7 === 0) {
      const now = T0 + (d + 1) * 24 * H;
      const perH = f.jobs.lumber.reduce((a, j) => a + F.rateOf(f, 'lumber', j.hero, now), 0);
      weeks.push({
        lv: F.BUILDING_IDS.map((b) => f.lv[b]).join('/'),
        heroes: f.owned.length,
        workers: `${F.BUILDING_IDS.reduce((a, b) => a + f.jobs[b].length, 0)}/${F.BUILDING_IDS.reduce((a, b) => a + F.slotsOf(f, b), 0)}`,
        stock: { ...f.res },
        stardust,
        mint: wk.mint,
        burn: wk.burn,
        idle: wk.possible ? wk.lost / wk.possible : 0,
        capped: wk.made ? wk.thrown / wk.made : 0,
        ups: wk.ups,
        nextH: perH ? (F.upgradeCost(f.lv.lumber).wood ?? 0) / perH : 0,
        dead: wk.visits ? wk.dead / wk.visits : 0,
      });
      wk = { mint: z(), burn: z(), possible: 0, lost: 0, made: 0, thrown: 0, ups: 0, visits: 0, dead: 0 };
    }
  }
  return weeks;
}

const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)}k` : `${Math.round(x)}`);

console.log(`Idle town harness: ${DAYS} days, ${N} players per kind, seed ${SEED}\n`);
console.log('First day of a "free 1 h/day" player:');
const log: string[] = [];
simulate(KINDS[0], SEED, log);
for (const l of log.filter((x) => /^ {2}d[01] /.test(x))) console.log(l);
console.log('');

const checks: { what: string; ok: boolean; got: string }[] = [];
for (const k of KINDS) {
  const runs = Array.from({ length: N }, (_, i) => simulate(k, SEED * 1000 + i));
  console.log(`## ${k.name}`);
  console.log('week | lumber/mine/shrine | heroes | workers | stock wood/ore/crystal | stardust | burn÷mint wood/ore/crystal | idle | capped | ups | next lumber Lv | dead visits');
  const W = runs[0].length;
  const rows: Week[] = [];
  for (let w = 0; w < W; w++) {
    const at = runs.map((r) => r[w]);
    const m = (g: (x: Week) => number) => med(at.map(g));
    const ratio = (x: R) => m((r) => (r.mint[x] ? r.burn[x] / r.mint[x] : 0));
    const row: Week = { ...at[Math.floor(N / 2)], heroes: m((r) => r.heroes), stardust: m((r) => r.stardust), idle: m((r) => r.idle), capped: m((r) => r.capped), ups: m((r) => r.ups), nextH: m((r) => r.nextH), dead: m((r) => r.dead) };
    row.stock = { wood: m((r) => r.stock.wood), ore: m((r) => r.stock.ore), crystal: m((r) => r.stock.crystal) };
    row.burn = { wood: ratio('wood'), ore: ratio('ore'), crystal: ratio('crystal') };
    rows.push(row);
    console.log(`${w + 1} | ${row.lv} | ${row.heroes} | ${row.workers} | ${fmt(row.stock.wood)}/${fmt(row.stock.ore)}/${fmt(row.stock.crystal)} | ${fmt(row.stardust)} | ${row.burn.wood.toFixed(2)}/${row.burn.ore.toFixed(2)}/${row.burn.crystal.toFixed(2)} | ${pct(row.idle)} | ${pct(row.capped)} | ${row.ups} | ${row.nextH.toFixed(1)} h | ${pct(row.dead)}`);
  }
  console.log('');
  const late = rows.slice(1);
  const avg = (g: (r: Week) => number) => late.reduce((a, r) => a + g(r), 0) / late.length;
  const last = rows.at(-1)!;
  checks.push(
    // every 10th level doubles the output (the incremental layer), so the hours saw-tooth: judge the median, with a floor
    { what: `${k.name}: a lumber level past Lv5 costs 13–26 h of its output (median of weeks 2+, no week under 8 h)`, ok: med(late.map((r) => r.nextH)) >= 13 && med(late.map((r) => r.nextH)) <= 26 && late.every((r) => r.nextH >= 8), got: late.map((r) => r.nextH.toFixed(0)).join(' ') },
    { what: `${k.name}: wood burn÷mint 0.8–1.05 (weeks 2+)`, ok: avg((r) => r.burn.wood) >= 0.8 && avg((r) => r.burn.wood) <= 1.05, got: avg((r) => r.burn.wood).toFixed(2) },
    { what: `${k.name}: ore burn÷mint 0.7–1.05 (weeks 2+: ore must not pile up; above 1 = spending the stock)`, ok: avg((r) => r.burn.ore) >= 0.7 && avg((r) => r.burn.ore) <= 1.05, got: avg((r) => r.burn.ore).toFixed(2) },
    { what: `${k.name}: crystal stock under 150 at week 6`, ok: last.stock.crystal < 150, got: fmt(last.stock.crystal) },
    { what: `${k.name}: under 10% of work time lost to full storage`, ok: avg((r) => r.idle) < 0.1, got: pct(avg((r) => r.idle)) },
    { what: `${k.name}: under 3% of output thrown away by the warehouse`, ok: avg((r) => r.capped) < 0.03, got: pct(avg((r) => r.capped)) },
    { what: `${k.name}: at least 1 upgrade every week`, ok: rows.every((r) => r.ups >= 1), got: rows.map((r) => r.ups).join(' ') },
  );
}
console.log('Targets (docs/design/FARM.md "Tuning targets"):');
for (const c of checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.what}: ${c.got}`);
