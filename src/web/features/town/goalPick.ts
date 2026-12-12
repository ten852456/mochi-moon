// The town's near-goal bar (retention design 2026-12-12, docs/design/retention.md): the 1-3 goals closest to done,
// always on screen. This file only picks them, from numbers the town already has (the farm view, the Moon Gift view);
// townHud.ts draws them. Pure: no DOM, no clock of its own (tests/goals-check.ts).
// A goal is something the player can see coming: a landmark's next level, the Moon Gift's weekly chest, the next
// hero to adopt, an egg in a machine. "Ready" goals (one tap does it) come first, then the most done.
import * as F from '../../../sim/farm';
import { HEROES } from '../../../sim/heroes';

export type GoalKind = 'build' | 'gift' | 'hero' | 'egg' | 'week';
type Cost = Partial<Record<F.Res | 'stardust', number>>;
export interface Goal {
  kind: GoalKind;
  /** how much is done, 0..1 */
  p: number;
  /** one tap does it now */
  ready: boolean;
  /** build: the landmark, and whether it is a ruin (the step is its repair) */
  b?: F.Building;
  ruin?: boolean;
  /** build: enough with what waits to be collected, but not in the bank yet (the tap collects) */
  collect?: boolean;
  /** build / hero: the part furthest from done (what to show), what is there and what is needed */
  res?: F.Res | 'stardust';
  have?: number;
  need?: number;
  /** build: the level it goes to */
  lv?: number;
  /** gift: claims taken this week of the track, of `steps` */
  taken?: number;
  steps?: number;
  /** egg: ms left in its machine */
  left?: number;
  /** week: one of the town's first-week goals (tutorial/firstWeek.ts): its id, words and what a tap does */
  week?: { id: string; t: string; sub: string; a: string; i: string };
}

/** what the bar reads from the farm view (api.ts FarmView) */
export interface GoalFarm {
  res: Record<F.Res, number>;
  lv: Record<F.Building, number>;
  damaged?: F.Building;
  jobs: Record<F.Building, { ready: number }[]>;
  owned: string[];
  stardust: number;
  machines: ({ left: number; total: number } | null)[];
}
/** what the bar reads from the Moon Gift view (api.ts DailyView); null in chain mode or before it arrived */
export interface GoalGift {
  claimed: boolean;
  n: number;
  step: number;
  steps: number;
  /** today's gift waits (dailyGift.ts giftWaiting) */
  waiting: boolean;
}

/** how much each part of a cost weighs in "how much is done" (crystal is the scarce key: the monument's own weights) */
const WEIGHT: Record<F.Res | 'stardust', number> = { ...F.MONUMENT_POINTS, stardust: 0.4 };

/** the most a bar shows (the CSS shows fewer on narrow bars) */
export const GOALS_MAX = 3;

/** How far `have` is towards `cost`: weighted share done, the part furthest from done, and whether all of it is there. */
function towards(cost: Cost, have: (k: F.Res | 'stardust') => number, bank: (k: F.Res | 'stardust') => number) {
  let got = 0;
  let need = 0;
  let worst: { k: F.Res | 'stardust'; r: number; have: number; need: number } | null = null;
  let banked = true;
  for (const [k, n] of Object.entries(cost) as [F.Res | 'stardust', number][]) {
    if (!n || n <= 0) continue;
    const h = Math.max(0, have(k));
    got += WEIGHT[k] * Math.min(h, n);
    need += WEIGHT[k] * n;
    const r = h / n;
    if (!worst || r < worst.r) worst = { k, r, have: Math.floor(h), need: n };
    if (bank(k) < n) banked = false;
  }
  return { p: need > 0 ? got / need : 1, worst, banked, weight: need };
}

/** Every goal the town has now, one per kind (the closest of its kind), unsorted. */
export function goalsOf(f: GoalFarm, gift: GoalGift | null): Goal[] {
  const out: Goal[] = [];
  const ready: Record<F.Res, number> = { wood: 0, ore: 0, crystal: 0 };
  for (const b of F.BUILDING_IDS) ready[F.RES_OF[b]] += f.jobs[b].reduce((a, j) => a + (j.ready || 0), 0);
  const bank = (k: F.Res | 'stardust') => (k === 'stardust' ? f.stardust : f.res[k] ?? 0);
  const soon = (k: F.Res | 'stardust') => bank(k) + (k === 'stardust' ? 0 : ready[k]);

  // a landmark's next level (or a ruin's repair): the one closest to done, the cheaper on a tie. A landmark the last
  // season's calamity damaged has its own Repair in its window (a different cost): it is left out here.
  let best: (Goal & { w: number }) | null = null;
  for (const b of F.BUILDING_IDS) {
    const lv = f.lv[b] ?? 0;
    if (f.damaged === b || lv >= F.maxLvOf(b)) continue;
    const t = towards(F.upgradeCost(lv), soon, bank);
    if (!t.worst) continue;
    const g = { kind: 'build' as const, b, ruin: lv <= F.RUIN_LV, lv: lv + 1, p: Math.min(1, t.p), ready: t.banked, collect: !t.banked && t.p >= 1, res: t.worst.k, have: t.worst.have, need: t.worst.need, w: t.weight };
    if (!best || g.p > best.p + 1e-9 || (Math.abs(g.p - best.p) <= 1e-9 && g.w < best.w)) best = g;
  }
  if (best) {
    const { w: _w, ...g } = best;
    out.push(g);
  }

  // the Moon Gift: today's gift waits (ready), else the weekly chest (claims taken this week of the track)
  if (gift) {
    const taken = gift.claimed && gift.step === 0 && gift.n > 0 ? gift.steps : gift.step;
    if (gift.waiting) out.push({ kind: 'gift', p: taken / gift.steps, ready: true, taken, steps: gift.steps });
    else if (taken < gift.steps) out.push({ kind: 'gift', p: taken / gift.steps, ready: false, taken, steps: gift.steps });
  }

  // the next hero to adopt (stardust and crystal)
  if (f.owned.length < HEROES.length) {
    const t = towards(F.adoptCost(f), soon, bank);
    if (t.worst) out.push({ kind: 'hero', p: Math.min(1, t.p), ready: t.banked, res: t.worst.k, have: t.worst.have, need: t.worst.need });
  }

  // the egg closest to hatching
  let egg: Goal | null = null;
  for (const m of f.machines) {
    if (!m || m.total <= 0) continue;
    const g: Goal = { kind: 'egg', p: Math.max(0, Math.min(1, 1 - m.left / m.total)), ready: m.left <= 0, left: Math.max(0, m.left) };
    if (!egg || g.p > egg.p) egg = g;
  }
  if (egg) out.push(egg);
  return out;
}

/**
 * The bar's goals: ready ones first (one tap does it), then `first` (the town's first-week goals while that week is
 * open, the closest first), then the most done; nothing at 0% (a goal not started is not near), at most `max`. The
 * weekly chest goal is left out while a first-week goal is the chest.
 */
export function pickGoals(f: GoalFarm, gift: GoalGift | null, max = GOALS_MAX, first: readonly Goal[] = []): Goal[] {
  const chest = first.some((g) => g.week?.id === 'chest');
  const own = goalsOf(f, gift).filter((g) => (g.ready || g.collect || g.p > 0) && !(chest && g.kind === 'gift' && !g.ready));
  const ready = own.filter((g) => g.ready || g.collect).sort((a, b) => b.p - a.p);
  const rest = own.filter((g) => !(g.ready || g.collect)).sort((a, b) => b.p - a.p);
  return [...ready, ...first, ...rest].slice(0, max);
}
