// The guided tutorial's seed (src/web/features/tutorial/guidePlan.ts): for the hero offer a player really gets, every
// offered hero's day-1 shop has two cards that chain and that the day-1 gold pays for, buying them gives an active
// chain, and that build wins most training fights (an easy bot cut to one skill, as the server's tutorial fight). The shop roll is the sim's own: the seed only chooses among what it rolls.
import assert from 'node:assert/strict';
import { HEROES } from '../src/sim/heroes';
import * as R from '../src/sim/run';
import { chainPair, hasChain, partnerOffer, trainingWins, tutorialPair, tutorialSeed } from '../src/web/features/tutorial/guidePlan';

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
for (const [name, offer] of offers)
  for (let k = 0; k < 20; k++) {
    const t0 = performance.now();
    const seed = tutorialSeed(offer);
    slowest = Math.max(slowest, performance.now() - t0);
    const heroes = offer(seed);
    assert.ok(heroes.length > 0, `${name}: an offer`);
    for (const hero of heroes) {
      const r = R.newRun(hero, seed, 'guide-check');
      assert.ok(chainPair(r), `${name}: ${hero} has a chaining pair in its day-1 shop (seed ${seed})`);
      const plan = tutorialPair(r);
      assert.ok(plan?.ok, `${name}: ${hero}'s pair wins the training fight (seed ${seed})`);
      const pair = plan.pair;
      assert.ok(trainingWins(r, pair) >= 5, `${name}: ${hero}'s pair wins 5+ of 8 training fights`);
      // the guide's two buys: the first card, then the partner it points at
      assert.equal(R.buy(r, pair[0]), null, `${name}: ${hero} buys the first card`);
      assert.equal(hasChain(r.skills), false, 'one skill is no chain');
      assert.ok(partnerOffer(r) >= 0, `${name}: ${hero} is offered a partner after the first buy`);
      assert.equal(R.buy(r, pair[1]), null, `${name}: ${hero} buys the pair's second card`);
      assert.ok(hasChain(r.skills), `${name}: ${hero}'s two skills chain`);
      runs++;
    }
  }
// an offer no seed can serve (no hero at all): a seed still comes back, and the guide's words follow hasChain
assert.equal(typeof tutorialSeed(() => [], 5), 'number');
assert.equal(hasChain([]), false);
console.log(`guide check OK: ${runs} tutorial runs, each with a chaining pair that wins the training fight (slowest seed search ${slowest.toFixed(0)} ms)`);
