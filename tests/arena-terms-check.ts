// The Arena battle's texts (src/web/pick/terms.ts): the list on the left shows a win and a loss, and only the traits and
// quests that wait for one of them; the box after the fight names every coin the run got.
import { battleTerms, coinRows } from '../src/web/pick/terms';
import { FOLK, UNIQUES, botPicks, fight, newPickRun } from '../src/sim/pick/run';

let bad = 0;
const ok = (x: unknown, t: string) => { if (!x) { bad++; console.error('✗', t); } };

const rows = (html: string) => [...html.matchAll(/<li class="t-(\w+)( off)?">/g)].map((m) => m[1] + (m[2] ?? ''));
const r = newPickRun('berserker', 7);
ok(rows(battleTerms(r, 'pyro')).join() === 'win,lose', 'a new run: only what a win and a loss do');
r.traits.push({ id: 'bounty' }, { id: 'sale' }, { id: 'unique', n: UNIQUES.berserker.indexOf('lossCoins') });
r.deals.push({ id: 'hunt', left: 2, folk: 'mage' }, { id: 'combos', left: 1 });
ok(rows(battleTerms(r, FOLK.mage[0])).join() === 'win,lose,win,win,any,lose', `bounty, hunt, Combos and the hero's own: ${rows(battleTerms(r, FOLK.mage[0]))}`);
ok(rows(battleTerms(r, FOLK.fighter[0]))[3] === 'win off', 'the hunt is faint against someone else');
r.deals = [{ id: 'invest', left: 2 }, { id: 'safeNight', left: 2 }];
ok(rows(battleTerms(r, 'pyro')).join() === 'win,lose,win,lose,lose', 'an investment shows only when this fight pays it');
// the box after the fight: its coins are all the coins the run got
let n = 0;
for (let seed = 1; seed <= 30; seed++) {
  const run = newPickRun(['berserker', 'sage', 'luckycat'][seed % 3], seed);
  if (seed % 2) run.traits.push({ id: 'bounty' }, { id: 'wage' }, { id: 'unique', n: seed % 3 });
  while (run.phase === 'pick' && run.round < 12) {
    botPicks(run);
    if (run.round % 2) run.deals = [{ id: 'invest', left: 1 }, { id: 'quick', left: 1 }, { id: 'streak', left: 2 }];
    const before = structuredClone(run);
    const f = fight(run);
    if (!f || typeof f === 'string') break;
    const sum = coinRows(before, run, f).reduce((a, x) => a + x.n, 0);
    ok(sum === run.coins - before.coins, `seed ${seed} round ${before.round}: the box says ${sum}, the run got ${run.coins - before.coins}`);
    n++;
  }
}
ok(n > 100, `${n} fights counted`);
if (bad) process.exit(1);
console.log('arena terms: ok');
