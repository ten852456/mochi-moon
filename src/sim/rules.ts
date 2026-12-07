import { T } from './tuning';

/**
 * Run rules (sim v23): the knobs that differ between the two kinds of run. A run plays by one set for its whole life
 * (RunState.rules) and every build it makes carries the same mark (Build.rules), because the ultimate's level is a
 * pure function of the build and combat reads it: the server, the replay and the Rust engine then agree.
 *
 * - classic: the 10-win run. Ranked always plays it. No mark on the run or the build (so a Classic run and its builds
 *   are byte for byte what they were before sim v23).
 * - sprint: Moon Sprint, a 5-win run for a short break. Casual only.
 *
 * Everything not listed here (loss damage, last chance, shop size, prices, reroll, slots, income after day 1) is the
 * same in both.
 */
export type RulesId = 'classic' | 'sprint';

export interface RunRules {
  id: RulesId;
  /** wins that clear the run */
  winTarget: number;
  /** HP at the start of the run */
  startHp: number;
  /** gold on day 1 */
  day1Gold: number;
  /** days with a relic offer before the shop (at most one relic each) */
  relicDays: readonly number[];
  /** Lv3 upgrades are offered from this day */
  lv3Day: number;
  /** ★ star cards are offered from this day */
  starDay: number;
  /** from this day the shop leans to upgrades and stars of owned skills */
  lateDay: number;
  /** ult Lv2 needs all the line pieces and this many of them at Lv3 */
  ultLv2Lv3: number;
}

export const RULES: Record<RulesId, RunRules> = {
  classic: { id: 'classic', winTarget: 10, startHp: T['run.startHp'], day1Gold: 7, relicDays: [2, 4, 6], lv3Day: 4, starDay: 7, lateDay: 9, ultLv2Lv3: 3 },
  sprint: { id: 'sprint', winTarget: 5, startHp: 8, day1Gold: 9, relicDays: [1, 3, 5], lv3Day: 3, starDay: 4, lateDay: 5, ultLv2Lv3: 1 },
};

/** the mark a run or a build carries: only Sprint has one (absent = Classic) */
export type RulesMark = 'sprint';
/** the rules of a run, a build or a server record (anything with the optional `rules` mark) */
export const rulesOf = (x?: { rules?: unknown } | null): RunRules => (x?.rules === 'sprint' ? RULES.sprint : RULES.classic);
/** the mark to spread into a run or build: `{ rules: 'sprint' }` for Sprint, nothing for Classic */
export const rulesMark = (r: RunRules | RulesId | undefined): { rules?: RulesMark } => ((typeof r === 'string' ? r : r?.id) === 'sprint' ? { rules: 'sprint' } : {});
