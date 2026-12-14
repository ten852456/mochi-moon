// The town's near-goal bar (src/web/features/town/goalPick.ts): which goals it shows and in what order. Ready goals
// (one tap does it) first, then the most done; one per kind; nothing at 0%; at most 3; what waits to be collected
// counts towards a cost (and the tap collects), a damaged or maxed landmark is left out. Part of npm test.
import * as G from '../src/web/features/town/goalPick';
import * as F from '../src/sim/farm';

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};

const farm = (o: Partial<G.GoalFarm> = {}): G.GoalFarm => ({
  res: { wood: 0, ore: 0, crystal: 0 },
  lv: { lumber: 0, mine: 0, shrine: 0 },
  jobs: { lumber: [], mine: [], shrine: [] },
  owned: [...F.STARTERS],
  stardust: 0,
  machines: [null],
  ...o,
});
const gift = (o: Partial<G.GoalGift> = {}): G.GoalGift => ({ claimed: false, n: 0, step: 0, steps: 7, waiting: true, ...o });
const kinds = (gs: G.Goal[]) => gs.map((g) => g.kind).join(',');

// a new town: 30 wood pays a ruin's repair (30 wood), today's gift waits
{
  const gs = G.pickGoals(farm({ res: { wood: 30, ore: 0, crystal: 0 } }), gift());
  check('a new town: the repair and the gift, both ready', kinds(gs) === 'build,gift' && gs.every((g) => g.ready) && gs[0].ruin === true && gs[0].lv === 1, gs);
  check('nothing at 0% (no stardust: no hero goal)', !gs.some((g) => g.kind === 'hero'));
}
// a few days in: lumber Lv2 (Lv3 costs 150 wood, 100 ore, 1 crystal), mine Lv1, shrine a ruin
{
  const f = farm({ res: { wood: 53, ore: 7, crystal: 0 }, lv: { lumber: 2, mine: 1, shrine: 0 }, jobs: { lumber: [{ ready: 300 }], mine: [{ ready: 63 }], shrine: [] }, stardust: 120 });
  const all = G.goalsOf(f, gift({ claimed: true, n: 3, step: 3, waiting: false }));
  const b = all.find((g) => g.kind === 'build')!;
  check('the closest landmark: the shrine repair (30 wood, in the bank: ready)', b.b === 'shrine' && b.ready && b.p === 1, b);
  const gs = G.pickGoals(f, gift({ claimed: true, n: 3, step: 3, waiting: false }));
  check('ready first, then the most done: repair, chest 3/7, then the hero (its crystal is the short part: 0/3)', kinds(gs) === 'build,gift,hero' && gs[1].taken === 3 && gs[2].res === 'crystal' && gs[2].have === 0 && gs[2].need === F.ADOPT_CRYSTAL, gs);
  check('at most 3 goals and one per kind', gs.length === 3 && new Set(gs.map((g) => g.kind)).size === 3);
}
// what waits to be collected counts: enough with it, not in the bank → "collect" (the tap collects)
{
  const f = farm({ res: { wood: 10, ore: 0, crystal: 0 }, lv: { lumber: 1, mine: 5, shrine: 5 }, jobs: { lumber: [{ ready: 70 }], mine: [{ ready: 40 }], shrine: [] } });
  const b = G.goalsOf(f, null).find((g) => g.kind === 'build')!;
  check('lumber Lv2 (60 wood + 40 ore) with what waits: 100% but collect first', b.b === 'lumber' && b.p === 1 && !b.ready && b.collect === true, b);
  check('a collect goal goes before a goal half done', G.pickGoals(f, null)[0].kind === 'build');
}
// the part furthest from done is the one shown; crystal weighs more
{
  const f = farm({ res: { wood: 150, ore: 30, crystal: 1 }, lv: { lumber: 2, mine: 5, shrine: 5 } });
  const b = G.goalsOf(f, null).find((g) => g.kind === 'build')!;
  check('lumber Lv3: ore is short (30/100)', b.res === 'ore' && b.have === 30 && b.need === 100 && b.p > 0.5 && b.p < 1, b);
}
// a damaged landmark (its own Repair) and a shrine at its max level are left out
{
  const f = farm({ res: { wood: 999, ore: 999, crystal: 9 }, lv: { lumber: 3, mine: 3, shrine: F.maxLvOf('shrine') }, damaged: 'lumber' });
  const b = G.goalsOf(f, null).find((g) => g.kind === 'build')!;
  check('not the damaged lumber yard, not the maxed shrine: the mine', b.b === 'mine' && b.ready, b);
}
// the gift: claimed today with the chest taken (a new week starts tomorrow) shows no chest goal; a claim mid-week shows k/7
{
  const done = G.goalsOf(farm(), gift({ claimed: true, n: 7, step: 0, waiting: false }));
  check('the week chest was just taken: no gift goal until tomorrow', !done.some((g) => g.kind === 'gift'), done);
  const mid = G.goalsOf(farm(), gift({ claimed: true, n: 9, step: 2, waiting: false }));
  check('week 2, two claims: chest 2/7, not ready', mid.find((g) => g.kind === 'gift')?.taken === 2 && !mid.find((g) => g.kind === 'gift')?.ready);
  check('chain mode (no gift view): no gift goal', !G.goalsOf(farm(), null).some((g) => g.kind === 'gift'));
}
// eggs: the one closest to hatching; a hatched one is ready
{
  const gs = G.goalsOf(farm({ machines: [{ left: 6 * 3_600_000, total: 12 * 3_600_000 }, { left: 3_600_000, total: 12 * 3_600_000 }] }), null);
  const e = gs.find((g) => g.kind === 'egg')!;
  check('the egg closest to hatching (11/12 done)', Math.abs(e.p - 11 / 12) < 1e-9 && !e.ready && e.left === 3_600_000, e);
  const h = G.goalsOf(farm({ machines: [{ left: 0, total: 1000 }] }), null).find((g) => g.kind === 'egg')!;
  check('a hatched egg is ready', h.ready && h.p === 1);
}
// every hero owned: no hero goal; a hero goal is ready only with both stardust and crystal in the bank
{
  check('every hero owned: no hero goal', !G.goalsOf(farm({ owned: ['knight', 'assassin', 'pyro', 'duelist', 'thornguard', 'witch', 'sage', 'luckycat', 'chrono', 'berserker'], stardust: 9999 }), null).some((g) => g.kind === 'hero'));
  const cost = F.adoptCost({ owned: [...F.STARTERS] });
  const h = G.goalsOf(farm({ stardust: cost.stardust, res: { wood: 0, ore: 0, crystal: (cost.crystal ?? 0) - 1 }, jobs: { lumber: [], mine: [], shrine: [{ ready: 1 }] } }), null).find((g) => g.kind === 'hero')!;
  check('stardust there, crystal only with what waits: not ready yet', !!h && !h.ready && h.p === 1, h);
}

// the town's first week (firstWeek.ts): its goals come right after the ready ones; its chest hides the weekly chest
{
  const wk = (id: string, p: number): G.Goal => ({ kind: 'week', p, ready: false, week: { id, t: id, sub: '', a: 'goto', i: 'lumber' } });
  const f = farm({ res: { wood: 30, ore: 0, crystal: 0 }, stardust: 120 });
  const gs = G.pickGoals(f, gift({ claimed: true, n: 3, step: 3, waiting: false }), 3, [wk('lv3', 0.6), wk('chest', 0.43)]);
  check('ready first (the repair), then the week goals, then the rest', gs.map((g) => g.week?.id ?? g.kind).join(',') === 'build,lv3,chest', gs);
  const gs2 = G.pickGoals(f, gift({ claimed: true, n: 3, step: 3, waiting: false }), 3, [wk('egg', 0.3)]);
  check('without a week chest the weekly chest goal is back', gs2.some((g) => g.kind === 'gift'), gs2);
  const gs3 = G.pickGoals(f, gift({ waiting: true }), 3, [wk('chest', 0)]);
  check("today's gift waiting stays (ready), even with the week's chest", gs3[0].kind === 'build' && gs3.some((g) => g.kind === 'gift' && g.ready), gs3);
}

console.log(fails ? `\n${fails} FAILED` : '\nall goal checks passed');
process.exit(fails ? 1 : 0);
