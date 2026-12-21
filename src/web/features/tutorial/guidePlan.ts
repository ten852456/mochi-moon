/**
 * Pure helpers for the guided tutorial: which shop cards chain with each other, which chaining pair also wins the
 * training fight, and a run seed whose heroes all have such a pair in their day-1 shop. Nothing here changes the game rules: the seed of a Casual run is picked by
 * the client anyway (it decides the heroes offered and what the shops roll), and the shop is rolled by the sim as ever.
 */
import { randomAiBuild } from '../../../sim/bot';
import { simulate } from '../../../sim/combat';
import { matches } from '../../../sim/links';
import { hashSeed } from '../../../sim/rng';
import * as R from '../../../sim/run';
import type { Build, SkillInstance } from '../../../sim/types';

type Offer = NonNullable<R.RunState['shop'][number]>;
type Skillish = Pick<SkillInstance, 'id'> & { bonus?: SkillInstance['bonus'] };

/** Next to each other, does a or b switch on one of its connect bonuses? */
export const chains = (a: Skillish, b: Skillish) =>
  (a.bonus ?? []).some((x) => matches(x.t, b)) || (b.bonus ?? []).some((x) => matches(x.t, a));

const isNew = (o: Offer | null): o is Offer => !!o && o.v === '';

/** Every two new-skill offers that chain and that the gold can pay for together: [first, second] shop indexes. */
export function* chainPairs(r: Readonly<R.RunState>): Generator<[number, number]> {
  for (let i = 0; i < r.shop.length; i++)
    for (let j = 0; j < r.shop.length; j++) {
      const a = r.shop[i];
      const b = r.shop[j];
      if (i === j || !isNew(a) || !isNew(b)) continue;
      if (R.priceOf(a) + R.priceOf(b) <= r.gold && chains(a, b)) yield [i, j];
    }
}
/** The first such pair (null = none). */
export function chainPair(r: Readonly<R.RunState>): [number, number] | null {
  for (const p of chainPairs(r)) return p;
  return null;
}

/** A shop offer that chains with a skill the player owns and can be bought now (-1 = none). */
export function partnerOffer(r: Readonly<R.RunState>): number {
  return r.shop.findIndex((o) => isNew(o) && R.priceOf(o) <= r.gold && r.skills.some((k) => chains(k, o)));
}

/**
 * The on-chain guided run's training opponent (onchain mochi-game `training_opponent`): ONE fixed bot, the day-1 bot
 * template k = 1 (engine BOT_BUILDS[0][1] = randomAiBuild(1, hashSeed('bot', 1, 1)), the knight) cut to its first
 * skill, at the fight seed the VRF gives. The program used to search up to 8 bots for one the player beats, but the
 * MagicBlock VRF oracle gives a callback 300,000 CU and 9 fight simulations need about 400,000 (DEVNET-LAYOUT8.md).
 * Measured over 1,396 guided day-1 builds: the guide's pair beats this bot 98.0% (the search: 98.8%); a player who
 * buys nothing loses either way. Chain mode plans against it; the server game keeps its search (match.ts).
 */
export const CHAIN_TRAINING_BOT = 1;
export function chainTrainingBot(): Build {
  const b = randomAiBuild(1, hashSeed('bot', 1, CHAIN_TRAINING_BOT));
  return { ...b, skills: b.skills.slice(0, 1) };
}

/** how many training fights `trainingWins` plays, and how many of them a pair must win to be the guide's pair */
const TRAINING_FIGHTS = 8;
const TRAINING_PASS = 5;

/**
 * How the build of two bought cards does in the tutorial's first fight: wins out of `n` against the kind of
 * opponent the server sends there (server/game/match.ts tutorialOpponent: an easy day-1 bot cut down to its first
 * skill; the server tries 24 of them and keeps the first one the player beats). A pair with no damage in it (a
 * guard and a helper) beats none of them, and the "first game is a win" is lost. Client-side planning only: the
 * real fight is the server's.
 */
export function trainingWins(r: Readonly<R.RunState>, pair: readonly [number, number], n = TRAINING_FIGHTS, vs?: Build): number {
  const run = structuredClone(r) as R.RunState;
  if (R.buy(run, pair[0]) !== null || R.buy(run, pair[1]) !== null) return 0;
  const build = R.toBuild(run);
  let wins = 0;
  for (let k = 0; k < n; k++) {
    const seed = (r.seed + Math.imul(k + 1, 0x9e3779b1)) >>> 0;
    // `vs`: a fixed opponent (chain mode: chainTrainingBot), at n fight seeds; else the server's kind of opponent
    const bot = vs ?? randomAiBuild(run.day, seed, 'easy');
    if (simulate(build, vs ?? { ...bot, skills: bot.skills.slice(0, 1) }, seed ^ 0x5bd1e995, run.day).winner === 0) wins++;
  }
  return wins;
}

/**
 * The two cards the guide points at: a chaining pair the gold pays for whose build wins the training fight
 * (`ok`: it won TRAINING_PASS of TRAINING_FIGHTS). With several pairs the first that passes; with none that
 * passes, the one that won the most (the guide still teaches the chain; the fight may be lost, and the guide's last
 * step has words for that). null = the shop has no chaining pair.
 */
export function tutorialPair(r: Readonly<R.RunState>, vs?: Build): { pair: [number, number]; ok: boolean } | null {
  let best: [number, number] | null = null;
  let bestWins = -1;
  for (const pair of chainPairs(r)) {
    const w = trainingWins(r, pair, TRAINING_FIGHTS, vs);
    if (w >= TRAINING_PASS) return { pair, ok: true };
    if (w > bestWins) [best, bestWins] = [pair, w];
  }
  return best ? { pair: best, ok: false } : null;
}

/**
 * A run seed where every offered hero's day-1 shop has a chaining pair that wins the training fight. `offer` is the
 * hero offer the player will really get for a seed (a Casual offer depends on the heroes they may use and on the
 * first-runs guarantee, so the caller passes its own); the default is the plain offer from all heroes. When no seed
 * in `tries` does it for every hero, the one that does it for the most heroes is returned: the guide then only
 * claims a chain where one forms.
 */
export function tutorialSeed(offer: (seed: number) => string[] = (seed) => R.heroChoices(seed), tries = 120, vs?: Build): number {
  let best = 0;
  let bestN = -1;
  for (let k = 0; k < tries; k++) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const heroes = offer(seed);
    let n = 0;
    // every hero is scored (2 = a pair that wins the training fight, 1 = a pair, 0 = none), so the fallback is the
    // seed that serves the most heroes whatever their order
    for (const h of heroes) {
      const p = tutorialPair(R.newRun(h, seed, 'guide'), vs);
      n += p ? (p.ok ? 2 : 1) : 0;
    }
    if (heroes.length && n === heroes.length * 2) return seed;
    if (n > bestN) [best, bestN] = [seed, n];
  }
  return best;
}

/** Do two skills that sit next to each other in this build chain (the chain panel shows an active chain)? */
export function hasChain(skills: readonly Skillish[]): boolean {
  return skills.some((k, i) => i > 0 && chains(skills[i - 1], k));
}
