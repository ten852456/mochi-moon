// The Market and the Ritual of the Guild's town (src/shared/heroMarket.ts, heroRitual.ts and their routes), called on a
// throwaway store: nobody loses or doubles a hero or stardust, and no player's id ever leaves the server.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as G from '../src/shared/roster';
import * as K from '../src/shared/heroMarket';
import { RITUAL_COST, ritual } from '../src/shared/heroRitual';
import * as F from '../src/sim/farm';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'hero-market-'));
process.env.PICK_MODE = process.env.TOWN_LOOP = 'on';
const { handleHeroMarket, handleRosterGet, handleRosterOp } = await import('../src/server/routes/roster');
const { handleFarmOps } = await import('../src/server/routes/farm');
const { db } = await import('../src/server/store');
type Market = import('../src/server/routes/heroMarket').HeroMarketView;
type View = import('../src/server/routes/roster').RosterView;

let bad = 0;
const ok = (c: unknown, m: string) => { if (!c && ++bad < 20) console.error(`FAIL ${m}`); };
let ip = 0;
const op = (playerId: string, o: object) => { const r = handleRosterOp({ playerId, op: o }, `ip${ip++}`); return { status: r.status, j: r.json as { roster: View; market?: Market; got?: string; error?: string } }; };
const get = (playerId: string) => handleRosterGet(new URLSearchParams({ playerId })).json as View;
const market = (playerId: string) => handleHeroMarket(new URLSearchParams({ playerId }));
const goods = (playerId: string) => market(playerId).json as Market;
const dust = (p: string) => db.players[p].stardust ?? 0;
const hero = (n: number, t: string, st: number, tr: G.TraitId[]): G.Hero => ({ t, n, st, lv: 4, xp: 1, tr, iv: [5, -5, 0], w0: G.rollWear(t, n), build: { hero: t, board: [], ult: false } });
/** a town with these heroes, the first boss beaten and `stardust` */
function town(id: string, heroes: G.Hero[], stardust: number, top = K.MARKET_FLOOR) {
  const now = Date.now();
  db.farms[id] = F.newFarm(now, false);
  db.rosters[id] = { ...G.newRoster(['knight', 'pyro', 'duelist'], 1, now), heroes, seq: 50, runs: 1, wins: 3, tower: { top, runs: 1 } };
  db.players[id] = { id, name: '', stardust, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now };
}

// closed until the first boss; the trader brings three different-looking heroes, the same all day
town('secret-seller', [hero(1, 'knight', 2, ['thick']), hero(2, 'pyro', 1, ['fast']), hero(3, 'witch', 0, []), hero(4, 'sage', 1, ['boss']), hero(5, 'chrono', 1, ['paws'])], 0);
town('buyer', [hero(1, 'duelist', 1, ['fast'])], 5000);
town('new', [hero(1, 'duelist', 1, ['fast'])], 5000, 4);
ok(market('new').status === 409 && op('new', { op: 'sell', hero: 'duelist#1', price: 250 }).status === 409, 'the Market is open before the first boss');
const first = goods('buyer').trader;
ok(first.length === K.TRADER_HEROES && JSON.stringify(goods('buyer').trader) === JSON.stringify(first), 'the trader changes by looking');
ok(first.every((g) => g.hero.st >= 1 && g.hero.st <= 3 && g.hero.tr.length === G.TRAIT_STARS.filter((s) => s <= g.hero.st).length && g.hero.build?.hero === g.hero.t && g.price > K.guidePrice(g.hero)), 'a trader hero is not a proper trained hero');
ok(JSON.stringify(goods('secret-seller').trader) !== JSON.stringify(first), 'every player meets the same trader heroes');

// selling: trained heroes only, inside the price range, three at once; not one who works or trains, and no work, training or climb while for sale
const S = 'secret-seller';
const knight = db.rosters[S].heroes[0];
const g = K.guidePrice(knight);
const { min, max } = K.priceRange(knight);
for (const price of [min - 1, max + 1, 300.5, '300', null, Number.NaN, -5]) ok(op(S, { op: 'sell', hero: 'knight#1', price }).status === 409, `price ${price}`);
for (const h of ['witch#3', 'knight#99', '__proto__', null]) ok(op(S, { op: 'sell', hero: h, price: 250 }).status === 409, `${h} was put up for sale`);
db.farms[S].lv.lumber = 1;
handleFarmOps({ playerId: S, ops: [{ op: 'send', b: 'lumber', hero: 'knight#1' }] }, 'x');
ok(db.farms[S].jobs.lumber.length === 1, 'the test hero does not work');
ok(op(S, { op: 'sell', hero: 'knight#1', price: g }).j.error === 'hero is at work' && db.farms[S].jobs.lumber.length === 1, 'sold from work');
handleFarmOps({ playerId: S, ops: [{ op: 'recall', hero: 'knight#1' }] }, 'x');
op(S, { op: 'train', hero: 'knight#1' });
ok(op(S, { op: 'sell', hero: 'knight#1', price: g }).j.error === 'hero already in training', 'sold from training');
op(S, { op: 'rest', hero: 'knight#1' });
const put = op(S, { op: 'sell', hero: 'knight#1', price: g });
ok(put.status === 200 && !db.farms[S].jobs.lumber.length && put.j.market, `for sale: ${put.j.error}`);
ok(handleFarmOps({ playerId: S, ops: [{ op: 'send', b: 'lumber', hero: 'knight#1' }] }, 'x').status === 409, 'a hero for sale went to work');
for (const o of [{ op: 'sell', hero: 'knight#1', price: g }, { op: 'train', hero: 'knight#1' }, { op: 'climb', team: ['knight#1', 'pyro#2', 'sage#4'] }]) ok(op(S, o).status === 409, `${o.op} while for sale`);
op(S, { op: 'sell', hero: 'pyro#2', price: 250 });
op(S, { op: 'sell', hero: 'sage#4', price: 400 });
ok(op(S, { op: 'sell', hero: 'chrono#5', price: 500 }).j.error === 'too many heroes for sale', 'a fourth hero for sale');
ok(op(S, { op: 'unsell', hero: 'pyro#2' }).status === 200 && op(S, { op: 'unsell', hero: 'pyro#2' }).status === 409, 'taking a hero back');

// what others see: the hero and the price, never the seller's id, name tag or wardrobe
db.rosters[S].heroes[0].name = 'Momo';
db.rosters[S].heroes[0].w = { outfit: 'kimono#16' };
const seen = goods('buyer').players;
ok(seen.length === 2 && !JSON.stringify(market('buyer').json).includes(S) && !JSON.stringify(seen).includes('Momo') && !JSON.stringify(seen).includes('kimono#16'), 'the Market tells too much about the seller');
ok(!goods(S).players.length, 'a player sees their own hero among the others');

// buying: the price seen, once, with room and stardust; the hero is the same one, stardust adds up to the fee
const k = seen.find((x) => x.hero.t === 'knight')!;
ok(op('buyer', { op: 'buy', id: k.id, price: k.price - 10 }).j.error === 'the price changed', 'a price nobody asked');
ok(op(S, { op: 'buy', id: k.id, price: k.price }).status === 409, 'buying your own hero');
for (const id of ['', null, 'nope', {}, '__proto__']) ok(op('buyer', { op: 'buy', id, price: 1 }).status === 409, `buy ${JSON.stringify(id)}`);
db.players.buyer.stardust = k.price - 1;
ok(op('buyer', { op: 'buy', id: k.id, price: k.price }).status === 409, 'bought without the stardust');
db.players.buyer.stardust = 5000;
const room = db.rosters.buyer.heroes;
db.rosters.buyer.heroes = Array.from({ length: 5 }, (_, i) => hero(10 + i, 'pyro', 0, []));
ok(op('buyer', { op: 'buy', id: k.id, price: k.price }).j.error === 'Hero Hall is full', 'bought into a full hall');
db.rosters.buyer.heroes = room;
const b = op('buyer', { op: 'buy', id: k.id, price: k.price });
const mine = db.rosters.buyer.heroes.find((h) => G.keyOf(h) === b.j.got)!;
ok(b.status === 200 && mine.n === 51 && mine.st === 2 && mine.lv === 4 && mine.tr[0] === 'thick' && JSON.stringify(mine.iv) === '[5,-5,0]' && !!mine.build && !mine.sale && !mine.name && !mine.w, 'another hero came home than the one bought');
ok(!db.rosters[S].heroes.some((h) => h.t === 'knight') && get(S).sold[0]?.got === K.payout(g) && get(S).sold[0].name === 'Momo', 'the seller still has the hero, or was not told');
ok(dust('buyer') === 5000 - g && dust(S) === K.payout(g) && K.payout(g) < g, 'stardust was lost or made');
ok(op('buyer', { op: 'buy', id: k.id, price: k.price }).j.error === 'already sold', 'one hero sold twice');
const t = first[2];
const cost = dust('buyer');
ok(op('buyer', { op: 'buy', id: t.id, price: t.price }).status === 200 && dust('buyer') === cost - t.price && goods('buyer').trader.length === 2, 'the trader');
ok(op('buyer', { op: 'buy', id: t.id, price: t.price }).status === 409, 'a trader hero sold twice');

// the Ritual: opens with a 5-star hero and stays open; the same star's trait moves, the giver is gone, 300 stardust are paid
{
  const r: G.Roster = { ...G.newRoster(['knight'], 1, 0), heroes: [hero(1, 'knight', 5, ['fast', 'thick', 'learner']), hero(2, 'pyro', 3, ['wind', 'fast']), hero(3, 'sage', 1, ['fast'])] };
  for (const [a, x, i, why] of [['knight#1', 'pyro#2', 2, 'trait not open yet'], ['knight#1', 'pyro#2', 1, 'hero has this trait already'], ['knight#1', 'sage#3', 0, 'hero has this trait already'], ['knight#1', 'knight#1', 0, 'bad op'], ['knight#1', 'pyro#2', '0', 'bad op'], ['knight#1', 'pyro#2', -1, 'trait not open yet'], ['x', 'pyro#2', 0, 'hero not owned']] as const)
    ok(ritual(r, a, x, i) === why && r.heroes.length === 3, `ritual ${a} ${x} ${i}`);
  ok(ritual(r, 'knight#1', 'pyro#2', 0) === null && r.heroes.length === 2 && r.heroes[0].tr.join() === 'wind,thick,learner', 'the trait did not move');
}
town('rite', [hero(1, 'knight', 4, ['fast', 'thick']), hero(2, 'pyro', 1, ['wind']), hero(3, 'sage', 1, ['boss'])], 5000);
const rite = { op: 'ritual', hero: 'knight#1', from: 'pyro#2', trait: 0 };
ok(op('rite', rite).j.error === 'the Ritual is closed', 'the Ritual without a 5-star hero');
db.rosters.rite.heroes[0].st = 5;
db.rosters.rite.heroes[0].tr.push('paws');
db.players.rite.stardust = RITUAL_COST - 1;
ok(op('rite', rite).status === 409 && db.rosters.rite.heroes.length === 3, 'the Ritual without the stardust');
db.players.rite.stardust = 1000;
db.rosters.rite.heroes[1].sale = { id: 'x', price: 250, at: 0 };
ok(op('rite', rite).j.error === 'hero is for sale', 'a hero for sale was given up');
delete db.rosters.rite.heroes[1].sale;
db.farms.rite.lv.lumber = 1;
handleFarmOps({ playerId: 'rite', ops: [{ op: 'send', b: 'lumber', hero: 'pyro#2' }] }, 'x');
for (const x of [rite, { ...rite, hero: 'pyro#2', from: 'knight#1' }]) ok(op('rite', x).j.error === 'hero is at work' && db.rosters.rite.heroes.length === 3, 'a hero at work took part in the Ritual');
handleFarmOps({ playerId: 'rite', ops: [{ op: 'recall', hero: 'pyro#2' }] }, 'x');
const done = op('rite', rite);
ok(done.status === 200 && dust('rite') === 1000 - RITUAL_COST && done.j.roster.heroes.length === 2 && done.j.roster.heroes[0].tr[0] === 'wind' && !db.farms.rite.jobs.lumber.length, 'the Ritual');
ok(op('rite', rite).status === 409, 'the same hero given up twice');
db.rosters.rite.heroes = db.rosters.rite.heroes.filter((h) => h.st < 5);
ok(get('rite').five, 'the Ritual closed again');

console.log(bad ? `hero market: ${bad} problems` : 'hero market: ok');
process.exit(bad ? 1 : 0);
