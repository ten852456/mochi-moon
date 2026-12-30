// The Guild's town (src/shared/roster.ts, src/server/routes/roster.ts and pick.ts with TOWN_LOOP=on), called directly on
// a throwaway store: picks, Hero Hall, single heroes at work, and an Arena run that trains its hero or takes them away.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as G from '../src/shared/roster';
import * as F from '../src/sim/farm';
import * as C from '../src/sim/cosmetics';
import { HEROES } from '../src/sim/heroes';
import { bestHex, type PickRun } from '../src/sim/pick/run';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'roster-'));
process.env.PICK_MODE = process.env.TOWN_LOOP = 'on';
const { handleRosterGet, handleRosterOp } = await import('../src/server/routes/roster');
const { handleFarmGet, handleFarmOps } = await import('../src/server/routes/farm');
const { handlePickAct, handlePickStart } = await import('../src/server/routes/pick');
const { db } = await import('../src/server/store');

let bad = 0;
const ok = (c: unknown, m: string) => {
  if (!c && ++bad < 20) console.error(`FAIL ${m}`);
};
type View = ReturnType<typeof get>;
let ip = 0;
const get = (playerId: string) => handleRosterGet(new URLSearchParams({ playerId })).json as import('../src/server/routes/roster').RosterView;
const op = (playerId: string, o: object) => { const r = handleRosterOp({ playerId, op: o }, `ip${ip++}`); return { status: r.status, j: r.json as { roster: View; got?: string; call?: string; error?: string } }; };
const farm = (playerId: string, ...ops: object[]) => { const r = handleFarmOps({ playerId, ops }, `ip${ip++}`); return { status: r.status, j: r.json as { crew: string[]; wear: Record<string, C.Wear>; jobs: Record<string, { hero: string }[]>; owned: string[]; error?: string } }; };
const start = (playerId: string, hero: string) => { const r = handlePickStart({ playerId, hero }, `ip${ip++}`); return { status: r.status, j: r.json as { run: { id: string; n: number; run: PickRun } } }; };
const act = (playerId: string, v: { id: string; n: number }, o: object) => handlePickAct({ playerId, id: v.id, n: v.n, op: o }, `ip${ip++}`).json as { run: { id: string; n: number; run: PickRun }; fight?: { ai: boolean; paid?: { stardust: number; eggs: number } } };

// rules: the picks come back one by one, never over the most
{
  const r = G.newRoster(['knight', 'pyro', 'duelist', 'assassin'], 1, 0);
  for (let i = 0; i < 5; i++) ok(typeof G.takeOffer(r, 0, ['knight', 'pyro', 'duelist'], i, i) === 'object', `pick ${i}`);
  ok(G.takeOffer(r, 0, ['knight'], 1, 9) === 'no Guild picks left', 'a 6th pick at once');
  ok(G.takeOffer(r, 0, ['knight'], 1, G.PICK_MS) === 'Hero Hall is full', 'a hero over the hall size');
  ok(r.picks === 1 && G.nextPickIn(r, G.PICK_MS + 60_000) === G.PICK_MS - 60_000, 'the clock runs on after a pick came back');
  G.refill(r, G.PICK_MS * 99);
  ok(r.picks === 5 && G.nextPickIn(r, G.PICK_MS * 99) === 0, 'more picks than the most');
  ok(new Set(r.heroes.map(G.keyOf)).size === 5 && r.heroes.every((h) => !h.st && !h.tr.length), 'hero numbers repeat, or a rookie has a star or a trait');
  const odds = G.callOdds(['a', 'b', 'c', 'd'], ['a'], '2026-12-28');
  ok(Math.abs(odds.reduce((a, o) => a + o.p, 0) - 1) < 1e-9 && Math.abs(odds[0].p - odds[1].p * G.FEATURED) < 1e-9 && !odds.some((o) => o.t === 'a'), 'call odds');
  ok(G.foeRound(10, 0) < 10 && G.foeRound(1, 0) === 1 && G.foeRound(10, 1) === 10, 'easier opponents until the first trained hero');
}

// stars: EXP to level 10, then the next star from level 1 again; traits at 1, 3 and 5 stars; 5 stars is the end
{
  const r = G.newRoster(['knight', 'pyro', 'duelist'], 1, 0);
  const h = G.takeOffer(r, 0, ['knight', 'pyro', 'duelist'], 1, 0) as G.Hero;
  const key = G.keyOf(h);
  ok(G.startTraining(r, key, 0) === 'hero not trained yet', 'a rookie went to training');
  G.endRun(r, key, true, {} as Parameters<typeof G.endRun>[3], 5);
  ok(h.st === 1 && h.tr.length === 1, 'the first star brings no trait');
  let now = 0;
  ok(G.startTraining(r, key, now) === null && G.startTraining(r, key, now) === 'hero already in training', 'training');
  for (const [st, traits] of [[2, 1], [3, 2], [4, 2], [5, 3]]) {
    ok(G.starUp(r, key, st) === 'not level 10 yet', 'a star too early');
    const left = G.trainLeft(h);
    G.train(r, (now += left - 60_000));
    ok(h.lv === 9 && !G.starReady(h), `level ${h.lv} a minute before the end`);
    G.train(r, (now += 60_000));
    G.train(r, (now += 9e9));
    ok(h.lv === G.MAX_LV && !h.xp && G.starReady(h) && G.trainLeft(h) === 0, 'level 10 is where they wait');
    ok(G.starUp(r, key, st) === null && h.st === st && h.lv === 1 && new Set(h.tr).size === traits && h.tr.length === traits, `star ${st}`);
  }
  ok(h.at === undefined && G.startTraining(r, key, now) === 'max level', '5 stars is the end');
  const a: G.Hero = { t: 'knight', n: 90, st: 1, lv: 1, xp: 0, tr: ['learner'], at: 0 };
  const b: G.Hero = { ...a, n: 91, tr: ['fast'] };
  G.train({ heroes: [a, b] }, 8 * 60_000);
  ok(a.xp === 10 && b.xp === 8, 'Quick Learner');
  // looking often counts the same as looking once
  const c: G.Hero = { ...b, xp: 0, at: 0 };
  const d: G.Hero = { ...c };
  for (let i = 1; i <= 100; i++) G.train({ heroes: [c] }, i * 60_000);
  G.train({ heroes: [d] }, 100 * 60_000);
  ok(c.lv === d.lv && c.xp === d.xp, 'looking often changes the EXP');
}

// stats: every level and every star makes a hero stronger in all of them; each star's price fits the warehouse by then
for (const iv of [undefined, [-G.SPREAD, -G.SPREAD, -G.SPREAD], [G.SPREAD, G.SPREAD, G.SPREAD]] as (G.Roll | undefined)[]) for (const { id } of HEROES) {
  let was = G.statsOf({ t: id, st: 0, lv: 1, iv });
  for (let st = 1; st <= G.MAX_STARS; st++)
    for (let lv = 1; lv <= (st < G.MAX_STARS ? G.MAX_LV : 1); lv++) {
      const s = G.statsOf({ t: id, st, lv, iv });
      ok(G.STATS.every((k) => s[k] > was[k]), `${id} is not stronger at ${st} stars level ${lv}`);
      was = s;
    }
}
for (let st = 2; st <= G.MAX_STARS; st++) {
  const f = F.newFarm(0, false);
  Object.assign(f.lv, st < 5 ? { lumber: 1, mine: 1, shrine: 1 } : { lumber: 2, mine: 2, shrine: 2 });
  ok(Object.entries(G.STAR_COST[st]).every(([k, v]) => v <= F.capOf(f, k as F.Res)), `star ${st} costs more than the warehouse holds`);
}

// stat rolls: always inside the range, the ends can come but rarely, the middle is the type's own, the same roll twice is the same
{
  const all = Array.from({ length: 20_000 }, (_, i) => G.rollStats(i));
  ok(all.flat().every((x) => Number.isInteger(x) && Math.abs(x) <= G.SPREAD), 'a roll outside the range');
  ok(Math.abs(all.flat().reduce((a, b) => a + b, 0) / 60_000) < 0.3, 'rolls lean to one side');
  const great = all.flat().filter((x) => x >= 15).length / 60_000;
  ok(great > 0.02 && great < 0.08, `a great stat comes ${great}`);
  ok(JSON.stringify(G.rollStats(7)) === JSON.stringify(all[7]), 'one roll, two heroes');
  const { lo, hi } = G.rangeOf({ t: 'knight', st: 0, lv: 1 });
  ok(lo.def === 80 && hi.def === 120, `a Knight's Defense goes from ${lo.def} to ${hi.def}`);
}

// first costumes: every piece fits its hero, the same roll gives the same clothes, and heroes of one type differ
{
  const looks = new Set<string>();
  for (const { id } of HEROES)
    for (let i = 0; i < 200; i++) {
      const w = G.rollWear(id, i);
      looks.add(`${id}${JSON.stringify(w)}`);
      ok(!!w.outfit && Object.entries(w).every(([slot, v]) => C.fits(id, slot as C.CosSlot, v)), `${id} came in clothes that do not fit: ${JSON.stringify(w)}`);
      ok(JSON.stringify(G.rollWear(id, i)) === JSON.stringify(w), 'one roll, two costumes');
    }
  ok(looks.size > 1900, `only ${looks.size} different costumes in 2000`);
}

// a look stores nothing, and shows the offer the first pick really gives
const seen = get('p').offer;
ok(!db.rosters.p && !db.farms.p, 'a look made a record');
ok(JSON.stringify(get('p').offer) === JSON.stringify(seen), 'the offer changes by looking again');
const one = op('p', { op: 'pick', i: 1 });
ok(JSON.stringify(one.j.roster.heroes[0].w0) === JSON.stringify(seen[1].w0) && !!seen[1].w0?.outfit, 'they came in another costume than the poster showed');
ok(JSON.stringify(one.j.roster.heroes[0].iv) === JSON.stringify(seen[1].iv) && seen[1].iv?.length === 3, 'they came with other stats than the poster showed');
ok(op('p', { op: 'name', hero: one.j.got, name: 'Momo' }).status === 409, 'a 0-star hero got a name tag');
ok(one.j.got === `${seen[1].t}#1` && one.j.roster.heroes[0].t === seen[1].t, 'another hero than the one picked');
for (const o of [{ op: 'pick', i: 9 }, { op: 'pick' }, { op: 'x' }, { op: 'pick', i: '__proto__' }, null]) ok(op('p', o as object).status === 400, `op ${JSON.stringify(o)}`);
for (let i = 0; i < 4; i++) ok(op('p', { op: 'pick', i: 0 }).status === 200, 'the first five picks');
ok(op('p', { op: 'pick', i: 0 }).status === 409, 'a pick with none left');
ok(op('p', { op: 'call' }).status === 409, 'a call before the first run');
ok(op('p', { op: 'hall' }).status === 409, 'a bigger hall without wood');

// town work by single heroes, also two of one type
db.rosters.p.heroes[1].t = db.rosters.p.heroes[0].t = 'knight';
const keys = db.rosters.p.heroes.map(G.keyOf);
const f1 = farm('p', { op: 'upgrade', b: 'lumber' }, { op: 'send', b: 'lumber', hero: keys[0] }, { op: 'send', b: 'mine', hero: keys[1] });
ok(f1.status === 200 && f1.j.jobs.lumber[0].hero === keys[0] && f1.j.jobs.mine[0].hero === keys[1], `two Knights at work: ${f1.j.error}`);
ok(JSON.stringify(f1.j.owned) === JSON.stringify(db.farms.p.owned) && !f1.j.owned.some((x) => x.includes('#')), 'the hero types were overwritten');
ok(farm('p', { op: 'send', b: 'shrine', hero: keys[0] }).status === 409, 'one hero at two places');
ok((f1.j.jobs.mine[0] as { fits?: boolean }).fits === false && F.fits('knight', 'mine'), 'a 0-star hero has a work bonus, or the old town lost its own');
for (const o of [{ op: 'collect' }, { op: 'collect', b: 'lumber' }]) ok(farm('p', o).j.jobs.lumber[0]?.hero === keys[0] && farm('p', o).j.jobs.mine[0]?.hero === keys[1], 'a collect sent the heroes home');
for (const h of ['knight', 'knight#99', 'nobody#1', '__proto__']) ok(farm('p', { op: 'send', b: 'shrine', hero: h }).status === 409, `${h} was sent to work`);

// the Arena: only an own rookie; not one who works in town; no second run while one is open
for (const h of ['knight', 'knight#99', 'constructor#1']) ok(start('p', h).status >= 400, `${h} entered the Arena`);
ok(start('q', keys[0]).status === 409, "somebody else's hero entered the Arena");
ok((start('p', keys[0]).j as { error?: string }).error === 'hero is at work' && farm('p', { op: 'collect' }).j.jobs.lumber.length === 1, 'they went to the Arena from work');
farm('p', { op: 'recall', hero: keys[0] });
const s1 = start('p', keys[0]);
ok(s1.status === 200 && s1.j.run.run.hero === 'knight', 'the hero could not enter');
ok(!farm('p', { op: 'collect' }).j.jobs.lumber.length && !farm('p', { op: 'collect' }).j.crew.includes(keys[0]), 'they still work in town');
ok(farm('p', { op: 'send', b: 'lumber', hero: keys[0] }).status === 409, 'they went to work from the Arena');
ok(farm('p', { op: 'send', b: 'lumber', hero: keys[0] }).j.error === 'hero is in the Arena', 'the reason is not told');
const swap = start('p', keys[1]);
ok(swap.status === 409 && swap.j.run.id === s1.j.run.id, 'a second hero while a run is open');

// give up = gone, once
const gone = act('p', s1.j.run, { op: 'giveUp' });
ok(gone.run.run.phase === 'dead' && get('p').heroes.length === 4 && get('p').runs === 1, 'giving up kept the hero');
act('p', gone.run, { op: 'giveUp' });
ok(get('p').heroes.length === 4 && get('p').runs === 1, 'one run counted twice');

/** play a run to its end; the store's HP and wins can be set so it ends soon */
function play(playerId: string, hero: string, set: Partial<PickRun>) {
  let v = start(playerId, hero).j.run;
  Object.assign(db.pickRuns[playerId].run, set);
  let last: ReturnType<typeof act> | null = null;
  for (let i = 0; v.run.phase === 'pick' && i < 400; i++) {
    const r = v.run;
    last = act(playerId, v, r.hand?.do === 'place' ? { op: 'place', hex: bestHex(r, r.hand.card)!.hex } : r.picks > 0 ? (r.offer[0]?.up === undefined && r.offer[0]?.kind === 'skill' ? { op: 'take', i: 0 } : { op: 'skip' }) : { op: 'fight' });
    // a skill that also wants a path chosen is refused here: pass on it instead of asking again
    if (last.run.n === v.n) last = act(playerId, v, { op: 'skip' });
    v = last.run;
    if (last.fight) ok(last.fight.ai, 'a player before their first trained hero met another player');
  }
  return { v, paid: last?.fight?.paid };
}
let won = false;
for (let n = 0; n < 40 && !won; n++) {
  const p = `w${n}`;
  const key = op(p, { op: 'pick', i: 0 }).j.got!;
  const before = db.rosters[p].heroes[0];
  const r = play(p, key, { wins: 9 });
  const now = get(p);
  if (r.v.run.phase === 'won') {
    won = true;
    const h = now.heroes[0];
    ok(h.st === 1 && h.lv === 1 && h.tr.length === 1 && h.n === before.n && !!h.build && h.build.hero === h.t && now.wins === 1, 'a won run did not train the hero');
    ok(r.paid?.stardust === 10 * G.DUST_PER_WIN && r.paid.eggs > 0 && db.players[p].stardust === r.paid.stardust, 'the run paid nothing');
    ok(start(p, key).status === 409, 'a trained hero entered the Arena again');
    // the Training Ground: not while they work in town, cannot be sent back to work, comes home on request
    db.farms[p].lv.lumber = 1;
    farm(p, { op: 'send', b: 'lumber', hero: key });
    ok(op(p, { op: 'train', hero: key }).j.error === 'hero is at work' && db.farms[p].jobs.lumber.length === 1 && !db.rosters[p].heroes[0].at, 'to training from work');
    farm(p, { op: 'recall', hero: key });
    ok(op(p, { op: 'train', hero: key }).status === 200 && !db.farms[p].jobs.lumber.length && !!db.rosters[p].heroes[0].at, 'to training');
    ok(farm(p, { op: 'send', b: 'lumber', hero: key }).status === 409, 'at work and in training');
    ok(op(p, { op: 'star', hero: key }).status === 409, 'a star at level 1');
    db.rosters[p].heroes[0].at = Date.now() - 7 * 86_400_000;
    Object.assign(db.farms[p].res, { wood: 99, ore: 60 });
    ok(op(p, { op: 'star', hero: key }).status === 409 && db.farms[p].res.ore === 60 && db.rosters[p].heroes[0].st === 1, 'a star without the wood for it');
    db.farms[p].res.wood = 130;
    const up = op(p, { op: 'star', hero: key });
    ok(db.farms[p].res.wood === 30 && db.farms[p].res.ore === 0, 'the price of a star');
    ok(up.status === 200 && up.j.roster.heroes[0].st === 2 && up.j.roster.heroes[0].lv === 1, 'the second star');
    ok(op(p, { op: 'rest', hero: key }).status === 200 && op(p, { op: 'rest', hero: key }).status === 409 && farm(p, { op: 'send', b: 'lumber', hero: key }).status === 200, 'back from training');
    for (const x of ['knight', 'nobody#1', '__proto__', null, 5]) for (const o of ['train', 'rest', 'star', 'name', 'wear']) ok(op(p, { op: o, hero: x }).status === 409, `${o} ${x}`);
    // the name tag: from the first star on, cleaned and cut; empty takes it off
    const named = (name: unknown) => op(p, { op: 'name', hero: key, name }).j.roster.heroes[0].name;
    ok(named('  <b>Mo\u202emo ') === 'bMomo' && named('x'.repeat(99)) === 'x'.repeat(G.NAME_MAX) && named('') === undefined && named({}) === undefined, 'the name tag');
    // the Dressing Room dresses this hero only: own pieces and the first costume, paid in stardust
    const w0 = db.rosters[p].heroes[0].w0!;
    const wear = (look: object) => op(p, { op: 'wear', hero: key, look });
    const had = db.players[p].stardust;
    ok(wear({ outfit: 'kimono#16' }).status === 409 && wear({ hat: 'x' }).status === 409 && wear(null as never).status === 409 && !db.rosters[p].heroes[0].w, 'clothes nobody owns');
    ok(wear({ outfit: null }).status === 200 && !G.wearOf(db.rosters[p].heroes[0]).outfit && had - db.players[p].stardust === C.WEAR_COST.part, 'taking the outfit off');
    ok(wear({ outfit: w0.outfit }).status === 200 && G.wearOf(db.rosters[p].heroes[0]).outfit === w0.outfit, 'their first costume is theirs to put back on');
    ok(JSON.stringify(farm(p, { op: 'collect' }).j.wear) === JSON.stringify({ [key]: G.wearOf(db.rosters[p].heroes[0]) }) && !db.farms[p].wear, 'the farm shows other clothes');
    db.players[p].stardust = had;
    const c = op(p, { op: 'call' });
    ok(c.status === 200 && db.farms[p].owned.includes(c.j.call!) && db.farms[p].owned.length === 5 && c.j.roster.call.cost === G.CALL_STEP, 'the first call');
    ok(op(p, { op: 'call' }).status === 409, 'a second call without the stardust');
  } else ok(!now.heroes.length && now.runs === 1 && now.wins === 0, 'a lost run kept the hero');
}
ok(won, 'no run was ever won');

// a bigger hall costs its price
Object.assign(db.farms.p.res, { wood: 130, ore: 0 });
const big = op('p', { op: 'hall' });
ok(big.j.roster.cap === 8 && db.farms.p.res.wood === 10, 'the hall upgrade');

// a town from before the Guild: its hero types stop working and keep what they made
db.farms.old = structuredClone(db.farms.p);
db.farms.old.jobs = { lumber: [{ hero: 'knight', since: Date.now() - 3_600_000 }], mine: [], shrine: [] };
ok(op('old', { op: 'pick', i: 0 }).status === 200 && !db.farms.old.jobs.lumber.length && db.farms.old.res.wood > 10, 'an old town kept its old workers');
ok((handleFarmGet(new URLSearchParams({ playerId: 'old' })).json as { crew: string[] }).crew.length === 1, 'the crew of an old town');

console.log(bad ? `roster: ${bad} problems` : 'roster: ok');
process.exit(bad ? 1 : 0);
