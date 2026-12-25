// A fingerprint of ordinary fights (Ranked, Classic, Sprint bots, events, Tower-like starts), tick by tick. The new pick
// mode added an opt-in option to simulate(): every fight without it must be what it was before. The hash was taken from the
// engine before the change (SIM_VERSION 23). Fight rules changed on purpose? Bump SIM_VERSION, then take a new hash.
import { createHash } from 'node:crypto';
import { randomAiBuild } from '../src/sim/bot';
import { simulate } from '../src/sim/combat';
import { eventFightOpts, eventFor } from '../src/sim/events';
import { HEROES } from '../src/sim/heroes';
import { hashSeed } from '../src/sim/rng';

const GOLD = 'e43a4fe76dc54662b77d59187ac1b75ad28be1e9539204f42f50655377f3c511';
function goldenHash(n = 1500): string {
  const h = createHash('sha256');
  for (let i = 0; i < n; i++) {
    const day = 1 + (i % 14);
    const tier = (['easy', 'normal', 'hard'] as const)[i % 3];
    const rules = i % 5 === 4 ? 'sprint' : 'classic';
    const a = randomAiBuild(day, hashSeed('gold-a', i), tier, undefined, rules);
    const b = randomAiBuild(day, hashSeed('gold-b', i), tier, undefined, rules);
    // every hero meets every hero over the run of i
    if (i % 2) a.hero = HEROES[i % HEROES.length].id;
    const opts = i % 4 === 1 ? eventFightOpts(eventFor(i), a, b) : i % 4 === 2 ? { start: [{ hp: 20, burns: [{ dps: 2, t: 60 }], regenP: 10_000, dodge: 1 }, { atkP: 1_100_000, frozen: 5 }] as [object, object] } : {};
    const r = simulate(a, b, hashSeed('gold', i), day, { ...opts, digest: (row) => h.update(row.join()) });
    h.update(JSON.stringify(r));
  }
  return h.digest('hex');
}
const got = goldenHash();
console.log(got === GOLD ? 'ordinary fights: the same as before pick mode' : `ordinary fights CHANGED: ${got}`);
process.exit(got === GOLD ? 0 : 1);
