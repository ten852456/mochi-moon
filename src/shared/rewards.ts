// What a finished Arena run pays in stardust, before the mode's multiplier (src/sim/farm.ts stardustMult).
// Shared so the server (routes/meta.ts), the tools and the wiki page (src/web/wiki) read the same table.
import { RULES, type RulesId } from '../sim/rules';

/** stardust by wins (index = wins); a flawless run (10 wins, no loss) adds FLAWLESS_BONUS */
export const STARDUST_BY_WINS = [5, 10, 15, 25, 35, 50, 65, 80, 100, 120, 160];
export const FLAWLESS_BONUS = 70;

/**
 * Moon Sprint (the 5-win Casual run, src/sim/rules.ts) pays half of Classic at the same progress (owner, 2026-12-08):
 * a Sprint with w wins is half as far as a Classic run with 2w wins, so it pays half of that entry, rounded up
 * (3 / 8 / 18 / 33 / 50 / 80 for 0-5 wins).
 * A minute of Sprint must still never pay more stardust than a minute of Classic. A run day is one shop and one
 * fight, about DAY_MINUTES minutes either way, so "per minute" is "per day played". With the bots of
 * `npm run sim -- runs --tier mix --n 400` (FACTS.md has the numbers): Classic pays its table over about 12.7 days,
 * Sprint this one over about 7.2 days. tests/sprint-check.ts keeps the rule: it fails when Sprint's stardust per day
 * is above Classic's.
 * A flawless Sprint pays no bonus: with half of Classic's (35) the halved table paid as much a minute as Classic or
 * more (the sim's bots 0.99 of Classic, the test's bots 1.06), without it 0.94 and 0.97. The end screen still says
 * "Flawless Sprint!".
 */
export const SPRINT_STARDUST_BY_WINS = Array.from({ length: RULES.sprint.winTarget + 1 }, (_, w) => Math.ceil(STARDUST_BY_WINS[Math.min(2 * w, STARDUST_BY_WINS.length - 1)] / 2));
export const SPRINT_FLAWLESS_BONUS = 0;
/** minutes one run day takes a player (the default of the day-size estimate, features/shop/daySize.ts) */
export const DAY_MINUTES = 2;

/** a run's stardust by its rules: the table entry for its wins, plus the flawless bonus for a clear with no loss */
export function runStardust(rules: RulesId, wins: number, losses: number) {
  const sprint = rules === 'sprint';
  const table = sprint ? SPRINT_STARDUST_BY_WINS : STARDUST_BY_WINS;
  const target = RULES[sprint ? 'sprint' : 'classic'].winTarget;
  // never read past the table (the win target can change): the last entry is the full-run reward
  const base = table[Math.max(0, Math.min(wins, target, table.length - 1))] ?? 0;
  const flawless = wins >= target && losses === 0 ? (sprint ? SPRINT_FLAWLESS_BONUS : FLAWLESS_BONUS) : 0;
  return { base, flawless, stardust: base + flawless };
}

/**
 * Line rank a finished run adds (src/shared/vault.ts onRunEnd): Classic 1, +1 at 5 wins, +1 at 10. A Sprint adds 1,
 * whatever its wins: it is about half as long, and 1 + 1 for its 5 wins would be more rank per minute than Classic.
 */
export const lineRankFor = (rules: RulesId, wins: number) => (rules === 'sprint' ? 1 : 1 + (wins >= 5 ? 1 : 0) + (wins >= 10 ? 1 : 0));

/** a Sprint clear earns its Seal only with this many losses or fewer */
export const SPRINT_SEAL_MAX_LOSSES = 2;
/**
 * The wins a run's Seal is judged by (vault.ts sealGradeFor: 3 wins = a D Seal, 5 = a C Seal once the line has the
 * rank for it). A Sprint earns a Seal only by clearing (5 wins) with SPRINT_SEAL_MAX_LOSSES losses or fewer, and then
 * a D Seal: its wins count as 3. A Seal for every Sprint clear would be more Seals per minute than Classic's
 * "3 wins" gives (the bots: 0.084 against 0.064 a day played); with the loss limit it is 0.051.
 */
export const sealWinsFor = (rules: RulesId, wins: number, losses: number) =>
  rules === 'sprint' ? (wins >= RULES.sprint.winTarget && losses <= SPRINT_SEAL_MAX_LOSSES ? 3 : 0) : wins;
