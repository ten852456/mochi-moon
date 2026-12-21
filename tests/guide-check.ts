// The guided tutorial's seed (src/web/features/tutorial/guidePlan.ts): for the hero offer a player really gets, every
// offered hero's day-1 shop has two cards that chain and that the day-1 gold pays for, buying them gives an active
// chain, and that build wins most training fights (an easy bot cut to one skill, as the server's tutorial fight). The shop roll is the sim's own: the seed only chooses among what it rolls.
import assert from 'node:assert/strict';
import { HEROES } from '../src/sim/heroes';
import * as R from '../src/sim/run';
import { simulate } from '../src/sim/combat';
import { CHAIN_TRAINING_BOT, chainPair, chainTrainingBot, hasChain, partnerOffer, trainingWins, tutorialPair, tutorialSeed } from '../src/web/features/tutorial/guidePlan';

const all = HEROES.map((h) => h.id);
/** offers as the game makes them: all heroes, a new player's few usable heroes, and the first-runs guarantee on top */
const offers: [string, (seed: number) => string[]][] = [
  ['all heroes', (s) => R.heroChoices(s)],
  ['casual, 4 usable heroes', (s) => R.offerFor('casual', s, all.slice(0, 4))],
  ['casual, 5 usable heroes, 1 guaranteed', (s) => R.offerFor('casual', s, all.slice(2, 7), [all[3]])],
  ['casual, every hero usable, 2 guaranteed', (s) => R.offerFor('casual', s, all, [all[0], all[all.length - 1]])],
];
let runs = 0;
let slowest = 0;
// the server game (its search of easy bots) and chain mode (one fixed bot: onchain training_opponent)
const vsChain = chainTrainingBot();
assert.equal(CHAIN_TRAINING_BOT, 1, 'onchain lib.rs TRAINING_BOT');
assert.equal(vsChain.skills.length, 1, 'the chain training bot has one skill');
assert.equal(vsChain.hero, 'knight', 'BOT_BUILDS[0][1] (engine data.rs) is the knight');
for (const [mode, vs] of [['server', undefined], ['chain', vsChain]] as const)
for (const [name0, offer] of offers)
  for (let k = 0; k < 20; k++) {
    const name = `${mode}, ${name0}`;
    const t0 = performance.now();
    const seed = tutorialSeed(offer, undefined, vs);
    slowest = Math.max(slowest, performance.now() - t0);
    const heroes = offer(seed);
    assert.ok(heroes.length > 0, `${name}: an offer`);
    for (const hero of heroes) {
      const r = R.newRun(hero, seed, 'guide-check');
      assert.ok(chainPair(r), `${name}: ${hero} has a chaining pair in its day-1 shop (seed ${seed})`);
      const plan = tutorialPair(r, vs);
      assert.ok(plan?.ok, `${name}: ${hero}'s pair wins the training fight (seed ${seed})`);
      const pair = plan.pair;
      assert.ok(trainingWins(r, pair, undefined, vs) >= 5, `${name}: ${hero}'s pair wins 5+ of 8 training fights`);
      // the guide's two buys: the first card, then the partner it points at
      assert.equal(R.buy(r, pair[0]), null, `${name}: ${hero} buys the first card`);
      assert.equal(hasChain(r.skills), false, 'one skill is no chain');
      assert.ok(partnerOffer(r) >= 0, `${name}: ${hero} is offered a partner after the first buy`);
      assert.equal(R.buy(r, pair[1]), null, `${name}: ${hero} buys the pair's second card`);
      assert.ok(hasChain(r.skills), `${name}: ${hero}'s two skills chain`);
      runs++;
    }
  }
// chain mode: the guide's pair against the fixed bot over many VRF seeds (the real fight's seed is the VRF's)
let won = 0;
let fought = 0;
for (let k = 0; k < 40; k++) {
  const seed = tutorialSeed(undefined, undefined, vsChain);
  for (const hero of R.heroChoices(seed)) {
    const r = R.newRun(hero, seed, 'guide-check');
    const plan = tutorialPair(r, vsChain)!;
    R.buy(r, plan.pair[0]);
    R.buy(r, plan.pair[1]);
    for (let f = 0; f < 10; f++) {
      fought++;
      if (simulate(R.toBuild(r), vsChain, (seed ^ Math.imul(f + 7, 0x9e3779b1)) >>> 0, 1).winner === 0) won++;
    }
  }
}
assert.ok(won / fought >= 0.9, `chain training fight: the guide's pair wins ${won}/${fought}`);
// an offer no seed can serve (no hero at all): a seed still comes back, and the guide's words follow hasChain
assert.equal(typeof tutorialSeed(() => [], 5), 'number');
assert.equal(hasChain([]), false);
console.log(`guide check OK: ${runs} tutorial runs (server + chain), each with a chaining pair that wins the training fight (slowest seed search ${slowest.toFixed(0)} ms); chain mode's fixed bot beaten ${won}/${fought}`);
