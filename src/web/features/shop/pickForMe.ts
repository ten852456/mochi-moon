/**
 * "Pick for me" (Casual shop, a tired day): one button that buys what fits the build's lines with today's gold.
 *
 * It only does what the player could do with taps: buy a card of today's shop at its price (run.buy, the same rule
 * the server re-checks at fight time) and place a new skill in the list (run.moveSkill). It never rerolls, sells,
 * buys a slot, wishes, locks or touches a relic, rolls no dice and reads nothing from outside the run, so the run it
 * leaves is one the player could have made by hand, and the whole pick can be undone like a tap-buy.
 *
 * Casual only. A Ranked run is still the player's own run and these are legal moves, but Ranked stays pure: every
 * choice in a Ranked build is the player's own (ui.ts hides the button there, and `planPicks` refuses a Ranked run
 * too). Not in the guided tutorial either (it teaches buying by hand).
 */
import { botBranch } from '../../../sim/bot';
import { HEROES_BY_ID, ULT_PIECES, inLine, ultLv2Need, ultLv3, ultPieces } from '../../../sim/heroes';
import { activeBonuses } from '../../../sim/links';
import { buy as simBuy, moveSkill as simMove, offerChoices, priceOf, slotsOf, upgradeOf, type Offer, type RunState } from '../../../sim/run';

/** the shop actions a plan makes: the sim's own, or in chain mode runChain.ts's (the same, also queued for the program) */
export interface PickOps {
  buy: typeof simBuy;
  moveSkill: typeof simMove;
}
const SIM_OPS: PickOps = { buy: simBuy, moveSkill: simMove };
import { SKILLS, nodeOf } from '../../../sim/skills';

export interface PickStep {
  /** the shop place bought */
  i: number;
  id: string;
  /** the skill's name after the buy (the branch taken, for an upgrade) */
  name: string;
  price: number;
  upgrade: boolean;
  /** where the skill sits in the list after this step */
  at: number;
}
export interface PickPlan {
  /** the run after the picks (a copy; the run passed in is not changed) */
  run: RunState;
  steps: PickStep[];
  spent: number;
}

/** the Lone wolf relic pays for a list of at most this many skills: Pick for me never buys past it */
const LONE_WOLF_MAX = 3;

/**
 * How much the build wants an offer (0 = cannot or should not be bought now). Same spirit as the normal bot's taste
 * (sim/bot.ts) with the build's own lines added: the hero's line and unique first, lines the list already holds,
 * what the last fight's tip named, and an owned skill's upgrade over a stray new card.
 */
export function pickScore(r: RunState, o: Offer, tips: readonly string[] = []): number {
  const d = SKILLS[o.id];
  if (!d || priceOf(o) > r.gold) return 0;
  const hero = HEROES_BY_ID[r.hero];
  const own = inLine(r.hero, o.id);
  let score: number;
  if (o.v !== '') {
    if (!upgradeOf(r, o)) return 0;
    // an upgrade of something owned; a star is a late gold sink, a Lv3 on a line skill is a piece of the ultimate's Lv2
    score = o.star ? 2.5 : 3.5;
    if (own && !o.star && o.v.length === 2 && ultLv3(r) < ultLv2Need(r)) score += 1;
    if (own) score += 1;
  } else {
    if (r.skills.some((k) => k.id === o.id) || r.skills.length >= slotsOf(r)) return 0;
    if ((r.relics ?? []).includes('lonewolf') && r.skills.length >= LONE_WOLF_MAX) return 0;
    score = 2; // an empty slot fights for nothing
    if (own) score += 3 + (ultPieces(r) < ULT_PIECES[0] ? 1 : 0);
    // a line the list already plays (two skills of it count, more add nothing)
    else score += Math.min(2, r.skills.filter((k) => SKILLS[k.id]?.line === d.line).length);
    if (d.hero) score += 2;
    if (hero?.botWant?.includes(o.id)) score += 1.5;
    // a connect bonus it would switch on next to something owned
    if ((o.bonus ?? []).length && linkGain(r, o) > 0) score += 1;
  }
  if (tips.includes(o.id)) score += 1.5;
  return score;
}

const links = (r: RunState) => activeBonuses(r.skills).length;
/** connect bonuses gained by the best place for a new skill (0 = none) */
function linkGain(r: RunState, o: Offer): number {
  const base = links(r);
  const inst = { id: o.id, v: '', bonus: (o.bonus ?? []).map((b) => ({ ...b })) };
  let best = 0;
  for (let p = 0; p <= r.skills.length; p++) {
    const skills = [...r.skills.slice(0, p), inst, ...r.skills.slice(p)];
    best = Math.max(best, activeBonuses(skills).length - base);
  }
  return best;
}

/** Move the last skill (just bought) to the place with the most connect bonuses on; a tie keeps it last. Returns its place. */
function placeLast(r: RunState, { moveSkill }: PickOps): number {
  let at = r.skills.length - 1;
  let best = links(r);
  let bestAt = at;
  // walk it up one step at a time (the player's ▲ button), remember the best place, then walk back down to it
  while (at > 0) {
    moveSkill(r, at, -1);
    at--;
    const n = links(r);
    if (n > best) [best, bestAt] = [n, at];
  }
  while (at < bestAt) {
    moveSkill(r, at, 1);
    at++;
  }
  return at;
}

/**
 * What Pick for me would buy now, best first, until the gold or the good cards run out. Works on a copy.
 * `tips` = the skills the last fight's result suggested. A Ranked run gets no picks. `ops`: the actions it makes (chain
 * mode passes the queuing ones, and only for the plan it takes: a plan only counted must not queue anything).
 */
export function planPicks(run: RunState, tips: readonly string[] = [], ops: PickOps = SIM_OPS): PickPlan {
  const r = JSON.parse(JSON.stringify(run)) as RunState;
  const steps: PickStep[] = [];
  if (r.mode === 'ranked' || r.phase !== 'shop') return { run: r, steps, spent: 0 };
  for (let guard = 0; guard < 12; guard++) {
    let best = -1;
    let bestScore = 0;
    r.shop.forEach((o, i) => {
      if (!o) return;
      const sc = pickScore(r, o, tips);
      // the better card first; the cheaper one on a tie (more gold left for the next)
      if (sc > bestScore || (sc > 0 && sc === bestScore && priceOf(o) < priceOf(r.shop[best]!))) [bestScore, best] = [sc, i];
    });
    if (best < 0) break;
    const o = r.shop[best]!;
    const price = priceOf(o);
    const up = upgradeOf(r, o);
    // an upgrade with two branches: the one whose numbers suit the list (the same pick the strong bot makes; no dice)
    const pick = offerChoices(r, o).length > 1 ? botBranch(r, o, 'hard') : undefined;
    if (ops.buy(r, best, pick)) break; // refused (cannot happen after pickScore): stop rather than loop
    const at = up ? r.skills.indexOf(up) : placeLast(r, ops);
    steps.push({ i: best, id: o.id, name: nodeOf(r.skills[at]).name, price, upgrade: !!up, at });
  }
  return { run: r, steps, spent: steps.reduce((n, s) => n + s.price, 0) };
}
