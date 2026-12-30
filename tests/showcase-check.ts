// The showcase (src/shared/showcase.ts) on the real routes: a short won run brings the friends and the gift, their climb
// opens the Market, one hero gets to 5 stars, a hero is bought, the Ritual works, and the clock keeps it short.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'mochi-showcase-check-'));
process.env.PICK_MODE = process.env.TOWN_LOOP = process.env.SHOWCASE = 'on';
const S = await import('../src/shared/showcase');
process.env.FARM_TIME_SCALE = String(S.SHOW_SCALE);
const G = await import('../src/shared/roster');
const H = await import('../src/shared/heroTower');
const { botPicks, fight, fightSeed, newPickRun, teamOf, ultOpen } = await import('../src/sim/pick/run');
const { teamFight } = await import('../src/sim/pick/board');
const { db } = await import('../src/server/store');
const { handleRosterOp, leaveArena } = await import('../src/server/routes/roster');
const { handlePickStart, handlePickAct } = await import('../src/server/routes/pick');
const { showcasePage } = await import('../src/server/http/showcase');

let bad = 0;
const ok = (x: unknown, t: string) => { if (!x) { bad++; console.error('✗', t); } };
const PID = 'showcase-check-1';
const realNow = Date.now;
let skip = 0;
Date.now = () => realNow() + skip;
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
const op = (o: object): any => { const r = handleRosterOp({ playerId: PID, op: o }, 'ip'); ok(r.status === 200, `${JSON.stringify(o)}: ${JSON.stringify(r.json).slice(0, 90)}`); return r.json; };

op({ op: 'pick', i: 0 });
ok(db.rosters[PID].offer.every((o) => !S.SHOW_LATER.includes(o.t)), 'no Duelist on the first posters');
for (let i = 1; i < S.SHOW_PICKS; i++) op({ op: 'pick', i: 0 });
const mine = G.keyOf(db.rosters[PID].heroes[0]);
// the run itself, by the rules' own simple player
let runs = 0, fine = 0;
for (let k = 0; k < 12; k++) {
  const id = `showcase-run-${k}`;
  handleRosterOp({ playerId: id, op: { op: 'pick', i: 0 } }, 'ip');
  handlePickStart({ playerId: id, hero: G.keyOf(db.rosters[id].heroes[0]) }, 'ip');
  const rec = db.pickRuns[id];
  ok(rec.run.target === S.SHOW_WINS, 'the run is short');
  while (rec.run.phase === 'pick') { botPicks(rec.run); const r = handlePickAct({ playerId: id, id: rec.id, n: rec.n, op: { op: 'fight' } }, 'ip'); if (r.status !== 200) { ok(false, `fight: ${JSON.stringify(r.json).slice(0, 80)}`); break; } }
  runs += rec.run.round; fine += Number(rec.run.phase === 'won');
}
ok(fine >= 11, `a simple player wins the short run: ${fine} of 12`);
console.log(`short runs won: ${fine}/12, ${(runs / 12).toFixed(1)} rounds each`);

// one hero item a round opens the Ultimate for the third fight, and the player sees it
let open = 0, cast = 0;
for (const hero of ['knight', 'assassin', 'pyro']) for (let k = 0; k < 6; k++) {
  const run = Object.assign(newPickRun(hero, 900 + k * 77), { target: S.SHOW_WINS });
  botPicks(run);
  while (run.phase === 'pick') {
    const foe = S.showFoe(run, k * 31 + run.round);
    if (run.round === 3) ok(ultOpen(run), `${hero} ${k}: the Ultimate is open in round 3`);
    if (ultOpen(run)) { open++; cast += Number(teamFight(teamOf(run), foe, fightSeed(run), run.round).events.some((e) => e.type === 'ult' && e.side === 0)); }
    fight(run, foe);
    if (run.phase === 'pick') botPicks(run);
  }
}
ok(cast >= open * 0.8, `the Ultimate is cast in ${cast} of ${open} fights`);
console.log(`ultimates seen: ${cast}/${open} fights`);

leaveArena(PID, mine, true, S.SHOW_WINS, H.climberOf(S.friends(1)[0]).build!);
const r0 = db.rosters[PID];
ok(r0.heroes.length === S.SHOW_PICKS + 3 && db.farms[PID].res.wood >= S.SHOW_GIFT.wood && db.farms[PID].eggs.length === 1, 'friends, gift and an egg came');
const pals = r0.heroes.filter((h) => h.st && G.keyOf(h) !== mine).map(G.keyOf);

// the friends' climbs always open the Market, in a short time
let longest = 0;
for (let k = 0; k < 25; k++) {
  const f = S.showClimb(S.friends(5).map(H.climberOf), k * 101 + 7);
  ok(f.filter((x) => x.ok).length >= 5, `climb ${k} beats the first boss`);
  longest = Math.max(longest, H.progress({ at: 0, floors: f }, 0, S.SHOW_SCALE).all / 1000);
}
ok(longest < 200, `a climb is short: ${longest}s`);
console.log(`longest climb: ${Math.round(longest)} s`);

op({ op: 'train', hero: mine });
op({ op: 'climb', team: pals });
// a visitor who spent everything can still pay for the last star
Object.assign(db.farms[PID].res, { wood: 100, ore: 60, crystal: 0 });
let secs = 0;
for (let s = 2; s <= G.MAX_STARS; s++) {
  const wait = G.trainLeft(db.rosters[PID].heroes.find((h) => G.keyOf(h) === mine)!, S.SHOW_SCALE) + 50;
  secs += wait / 1000; skip += wait;
  op({ op: 'star', hero: mine });
}
ok(secs < 200, `5 stars are quick: ${secs}s`);
console.log(`training to 5 stars: ${Math.round(secs)} s`);
skip += 200_000;
op({ op: 'home' });
op({ op: 'hall' });
const { handleHeroMarket } = await import('../src/server/routes/roster');
// biome-ignore lint/suspicious/noExplicitAny: the market's view
const goods = Object.values((handleHeroMarket(new URLSearchParams({ playerId: PID })).json as any)).flat().filter((g: any) => g?.hero && g?.price) as any[];
ok(goods.length >= 3, 'the trader is there');
const cheap = goods.sort((a, b) => a.price - b.price)[0];
op({ op: 'buy', id: cheap.id, price: cheap.price });
const a = db.rosters[PID].heroes.find((h) => G.keyOf(h) === mine)!;
const from = db.rosters[PID].heroes.find((h) => h !== a && h.st && !a.tr.includes(h.tr[0]));
ok(from, 'somebody has another first trait for the Ritual');
if (from) op({ op: 'ritual', hero: mine, from: G.keyOf(from), trait: 0 });
ok(showcasePage(new URL('http://x/showcase'))?.includes('removeItem') && showcasePage(new URL('http://x/')) && !showcasePage(new URL('http://x/play/?chain=0')) && !showcasePage(new URL('http://x/assets/a.js')), 'the front door');
if (bad) process.exit(1);
// one job at a time: when a step needs a hero who is busy, the path first asks to call them back
{
  type Hero = import('../src/shared/roster').Hero;
  const { step, hot } = await import('../src/web/features/guild/showcase');
  const hero = (n: number, st: number, tr: string[]) => ({ t: 'knight', n, st, lv: 1, xp: 0, tr }) as unknown as Hero;
  const at = (heroes: Hero[], busy: number[], o: { five?: boolean; runs?: number; done?: string[] } = {}) => step({
    r: { wins: 1, got: 2, five: !!o.five, runs: 1, cap: 9, heroes, tower: { top: o.runs ? 9 : 0, runs: o.runs ?? 0, climb: null } } as never,
    f: { lv: { lumber: 1 }, res: { wood: 9 }, cosmetics: [], eggs: [], machines: [], owned: Array(99).fill('x') } as never,
    heroes, did: (k) => (o.done ?? []).includes(k), nm: (h) => h.t, free: (h) => !busy.includes(h.n),
  });
  const team = () => [hero(1, 1, ['fast']), hero(2, 1, ['wind']), hero(3, 1, ['wind']), hero(4, 1, ['wind'])];
  ok(at(team(), []).id === 'train' && at(team(), [2]).id === 'train', 'the own hero is free: training');
  ok(at(team(), [1]).id === 'free-knight#1' && at(team(), [1]).go === 'hall', 'the own hero works: call them back');
  ok(hot('free-knight#1', team(), null).hot.some((q) => q.includes('farmRecall') && q.includes('knight#1')), 'the call back button is lit');
  const training = team();
  training[0].at = 1;
  ok(at(training, [1]).id === 'climb' && at(training, [1, 3]).id === 'free-knight#3', 'a friend is missing for the Tower');
  const last = { five: true, runs: 1, done: ['v-board', 'did-buy'] };
  const five = team();
  five[0].st = 5;
  ok(at(five, [2, 3], last).id === 'ritual' && at(five, [2, 3, 4], last).id.startsWith('free-'), 'nobody is free for the Ritual');
  five[1].sale = { id: 'x', price: 250, at: 0 };
  ok(at(five.slice(0, 2), [2], last).go === 'market', 'a hero for sale is taken back at the Market');
}
console.log('showcase: ok');
process.exit(0);
