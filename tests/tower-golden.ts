// A fingerprint of the old Tower's fights: whoever changes src/sim/towerFight.ts for something else (the new town's
// Tower) must leave them, and the Knight demo that plays by them, exactly as they are. A wanted change of those rules
// bumps TOWER_FIGHT_VERSION and gets a new fingerprint here.
import { createHash } from 'node:crypto';
import { HEROES } from '../src/sim/heroes';
import { RELICS } from '../src/sim/relics';
import { Rng } from '../src/sim/rng';
import { SKILL_LIST, type Variant } from '../src/sim/skills';
import { climb, floorsFor, type TowerTeam } from '../src/sim/tower';
import { towerFight } from '../src/sim/towerFight';

const WANT = 'c5f0e452d944fe1eb7567b03';
const h = createHash('sha256');
const VS = ['', 'a', 'b', 'a1', 'a2', 'b1', 'b2'] as Variant[];
let n = 0;
for (let i = 0; i < 120; i++) {
  const r = new Rng(i);
  const left = [...HEROES];
  const heroes = [0, 1, 2].map(() => {
    const x = left.splice(r.int(left.length), 1)[0];
    const own = SKILL_LIST.filter((s) => !s.hero || s.hero === x.id);
    return { build: { hero: x.id, skills: Array.from({ length: 6 }, () => ({ id: r.pick(own).id, v: r.pick(VS) })), relics: [r.pick(RELICS).id, r.pick(RELICS).id] } };
  });
  const c = climb({ heroes, supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } } as unknown as TowerTeam, floorsFor(1, i), i, { band: 'full' });
  for (const f of c.floors) {
    const o = towerFight(f.fight);
    h.update(JSON.stringify([o.end, o.ticks, o.hp, o.foeHp, o.events]));
    n++;
  }
}
const got = h.digest('hex').slice(0, 24);
console.log(got === WANT ? `tower golden: ok (${n} fights)` : `tower golden: ${n} fights, ${got} is not ${WANT}`);
process.exit(got === WANT ? 0 : 1);
