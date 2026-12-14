// Moon Duel and the defense rematch (src/server/routes/duel.ts): one counted duel per Bangkok day, what it pays, the
// streak, practice, when a rematch is there, the caps, and that a duel changes nothing a run or a Ranked fight reads.
// Part of npm test; runs on an empty temporary store through the real fight handler.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Build } from '../src/sim/types';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'duel-check-'));
const { handleFight } = await import('../src/server/routes/fight');
const U = await import('../src/server/routes/duel');
const D = await import('../src/server/routes/defense');
const store = await import('../src/server/store');
const { simulate } = await import('../src/sim/combat');
const { bkDay } = await import('../src/sim/farm');
const { db } = store;

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
type View = ReturnType<typeof U.duelView>;
type Out = View & { counted: boolean; rematch: boolean; won: boolean; draw: boolean; paid: { wood: number }; fight: { id: string; day: number; seed: number; a: { name: string; build: Build }; b: { name: string; build: Build; ai: boolean }; winner: number }; opponent: { name: string; ai: boolean } };
let ipN = 0;
/** every call from its own address unless the check is about the per-address limit */
const ip = () => `10.2.${(ipN >> 8) & 255}.${ipN++ & 255}`;
const get = (playerId: string) => U.handleDuelGet(new URLSearchParams({ playerId }), ip());
const duel = (body: unknown, now = Date.now()) => U.handleDuel(body, ip(), now);
const build = (hero: string) => ({ hero, skills: [{ id: 'strike', v: '' }, { id: 'shield', v: '' }] });
const fight = (playerId: string, runId: string, hero: string, name: string) => handleFight({ runId, playerId, day: 1, name, build: build(hero) }, ip());
const snapOf = (playerId: string) => db.snapshots.find((s) => s.playerId === playerId)!;
/** what a run or a Ranked fight can read, and every other account record: a duel must leave all of it as it was */
const arena = (playerId: string) => {
  const { res, ...farm } = db.farms[playerId] ?? { res: {} };
  const { wood: _wood, ...otherRes } = res as Record<string, number>;
  return JSON.stringify({ tracks: db.tracks, snapshots: db.snapshots, players: db.players, vaults: db.vaults, rankedOffers: db.rankedOffers, tower: db.tower, tutorials: db.tutorials, runs: db.runs, farm, otherRes, otherFarms: Object.keys(db.farms).filter((k) => k !== playerId).map((k) => db.farms[k]) });
};
const woodOf = (playerId: string) => db.farms[playerId].res.wood;
const DAY = 864e5;
const T0 = Date.now();

// ---------- no saved build yet ----------
const P = 'duel-player-1';
const v0 = get(P).json as View;
check('a player with no saved build: nothing to pick, not done, no streak', v0.done === false && v0.streak === 0 && v0.builds.length === 0 && v0.streakDays === 7 && v0.reward.win.wood === U.DUEL_WIN_WOOD && v0.reward.loss.wood === U.DUEL_LOSS_WOOD && v0.day === bkDay(T0), v0);
check('a look creates nothing', Object.keys(db.duels).length === 0);
check('bad input → 400', duel({ playerId: P }).status === 400 && duel({ build: 'x' }).status === 400 && duel({ playerId: 'a b', build: 'x' }).status === 400 && duel({ playerId: P, build: 'x y' }).status === 400 && duel({ playerId: P, rematch: 0 }).status === 400 && duel({ playerId: P, rematch: 1.5 }).status === 400 && duel({ playerId: P, rematch: '1' }).status === 400 && duel(null).status === 400 && get('').status === 400);
check('a build id that is not there → 404, nothing recorded', duel({ playerId: P, build: 'nope' }).status === 404 && Object.keys(db.duels).length === 0);

// ---------- the day's counted duel ----------
check('a day-1 fight saves a build (the town is made by the run)', fight(P, 'duel-run-1', 'knight', 'Duelist').status === 200 && db.snapshots.length === 1 && Object.hasOwn(db.farms, P));
const v1 = get(P).json as View;
check('the saved build can be picked: its id, day, hero and line (no rating, no run id)', v1.builds.length === 1 && v1.builds[0].id === snapOf(P).id && v1.builds[0].day === 1 && v1.builds[0].hero === 'knight' && Object.keys(v1.builds[0]).sort().join() === 'day,hero,id,line,skills' && !JSON.stringify(v1).includes('duel-run-1'), v1);
// another player's saved build of the same day: the opponent pool
check('another player saves a day-1 build', fight('duel-other', 'duel-run-o', 'pyro', 'Other').status === 200 && db.snapshots.length === 2);
const other = snapOf('duel-other');
check("another player's build cannot be my side (404, the same answer as a missing one)", duel({ playerId: P, build: other.id }).status === 404 && Object.keys(db.duels).length === 0);

const before = arena(P);
const wood0 = woodOf(P);
const fights0 = db.fights.length;
const mint0 = db.ledger[bkDay(Date.now())]?.['wood:mint'] ?? 0;
const otherBefore = JSON.stringify(other);
const defenseBefore = JSON.stringify(db.defense);
const r1 = duel({ playerId: P, build: snapOf(P).id }, T0);
const j1 = r1.json as Out;
check('the first duel of the day is the counted one', r1.status === 200 && j1.counted === true && j1.rematch === false && j1.done === true && j1.won === (j1.fight.winner === 0) && r1.done?.counted === true && r1.done.won === j1.won && r1.done.rematch === false, j1);
const want = j1.won ? U.DUEL_WIN_WOOD : U.DUEL_LOSS_WOOD;
check(`it pays wood into the town: ${U.DUEL_WIN_WOOD} for a win, ${U.DUEL_LOSS_WOOD} otherwise (and the mint ledger counts it)`, j1.paid.wood === want && woodOf(P) === wood0 + want && (db.ledger[bkDay(Date.now())]?.['wood:mint'] ?? 0) === mint0 + want, { paid: j1.paid, wood: woodOf(P) - wood0 });
check('the streak starts at 1', j1.streak === 1 && db.duels[P].streak === 1 && db.duels[P].day === bkDay(T0));
check("the opponent is the other player's saved build of that day (the Arena's matchmaking), never my own", j1.opponent.ai === false && j1.opponent.name === 'Other' && j1.fight.b.build.hero === 'pyro' && j1.fight.a.build.hero === 'knight', j1.opponent);
check('the fight is the game\'s own sim: the same seed gives the same winner', simulate(j1.fight.a.build, j1.fight.b.build, j1.fight.seed, j1.fight.day).winner === j1.fight.winner && j1.fight.day === 1);
check('the counted duel keeps one replay', db.fights.length === fights0 + 1 && db.fights.at(-1)!.id === j1.fight.id && j1.fight.id.length === 8);
check('nothing a run or a Ranked fight reads has changed (runs, saved builds and their ratings, players, stores, tickets, offers)', arena(P) === before);
check("the other player is not told and their build's rating and defense counters stay", JSON.stringify(other) === otherBefore && !Object.hasOwn(db.defense, 'duel-other') && JSON.stringify(db.defense) === defenseBefore);
check('the answer carries no player id and no run id', !JSON.stringify(j1).includes('duel-other') && !JSON.stringify(j1).includes('duel-run-') && !JSON.stringify(j1).includes(P));

// ---------- practice ----------
const wood1 = woodOf(P);
const r2 = duel({ playerId: P, build: snapOf(P).id }, T0 + 1000);
const j2 = r2.json as Out;
check('a second duel the same day is practice: no reward, no replay kept, the streak stays', r2.status === 200 && j2.counted === false && j2.paid.wood === 0 && woodOf(P) === wood1 && db.fights.length === fights0 + 1 && j2.fight.id === '' && j2.streak === 1 && j2.done === true && j2.practiceLeft === U.DUEL_PRACTICE_PER_DAY - 1 && r2.done?.counted === false, j2);
check('practice changes nothing of the Arena either', arena(P) === before);
check('the day\'s result stays the counted one', (get(P).json as View).won === j1.won);
{
  let last = r2;
  for (let i = 0; i < U.DUEL_PRACTICE_PER_DAY - 1; i++) last = duel({ playerId: P, build: snapOf(P).id }, T0 + 2000 + i);
  const over = duel({ playerId: P, build: snapOf(P).id }, T0 + 9000);
  check(`practice is capped at ${U.DUEL_PRACTICE_PER_DAY} a day (429), still no reward`, last.status === 200 && over.status === 429 && (over.json as { code: string }).code === 'practice_limit' && woodOf(P) === wood1 && (get(P).json as View).practiceLeft === 0, over.json);
}

// ---------- the next days: one counted duel a Bangkok day, the duel days ----------
const r3 = duel({ playerId: P, build: snapOf(P).id }, T0 + DAY);
const j3 = r3.json as Out;
check('the next Bangkok day has a counted duel again: streak 2, practice is back', r3.status === 200 && j3.counted === true && j3.streak === 2 && j3.paid.wood > 0 && j3.practiceLeft === U.DUEL_PRACTICE_PER_DAY, j3);
check('the view of the days after still shows the duel days (a missed day never resets them)', U.duelView(P, T0 + 2 * DAY).streak === 2 && U.duelView(P, T0 + 2 * DAY).done === false && U.duelView(P, T0 + 3 * DAY).streak === 2);
const r4 = duel({ playerId: P, build: snapOf(P).id }, T0 + 3 * DAY);
check('after a missed day the duel days go on (3), they never start again at 1', (r4.json as Out).counted === true && (r4.json as Out).streak === 3);
{
  // the day turns at Bangkok midnight (UTC+7), not at UTC midnight
  const Q = 'duel-clock';
  fight(Q, 'duel-run-q', 'knight', 'Clock');
  const lateBk = Date.parse('2026-12-07T16:30:00Z'); // 23:30 in Bangkok on the 7th
  const a = duel({ playerId: Q, build: snapOf(Q).id }, lateBk).json as Out;
  const b = duel({ playerId: Q, build: snapOf(Q).id }, lateBk + 20 * 60_000).json as Out; // 23:50, the same game day
  const c = duel({ playerId: Q, build: snapOf(Q).id }, lateBk + 40 * 60_000).json as Out; // 00:10 on the 8th in Bangkok (still the 7th in UTC)
  check('the counted duel follows the Bangkok day', a.counted && !b.counted && c.counted && c.streak === 2 && a.day === '2026-12-07' && c.day === '2026-12-08', [a.counted, b.counted, c.counted, c.streak]);
}

// ---------- no town: counted, but nothing to pay into ----------
{
  const N = 'duel-notown';
  fight(N, 'duel-run-n', 'knight', 'NoTown');
  Reflect.deleteProperty(db.farms, N);
  const r = duel({ playerId: N, build: snapOf(N).id }).json as Out;
  check('a player with no town: the duel counts, pays nothing and makes no town', r.counted === true && r.paid.wood === 0 && !Object.hasOwn(db.farms, N), r.paid);
}

// ---------- the pick list ----------
{
  const L = 'duel-list';
  for (let i = 0; i < U.DUEL_BUILDS + 2; i++) db.snapshots.push({ ...snapOf(P), id: `list-${i}-d1`, runId: `list-run-${i}`, playerId: L, day: 1, createdAt: 1000 + i * 10 }, { ...snapOf(P), id: `list-${i}-d2`, runId: `list-run-${i}`, playerId: L, day: 2, createdAt: 1001 + i * 10 });
  const v = get(L).json as View;
  check(`the pick list: the last day of each run, the newest ${U.DUEL_BUILDS} runs first`, v.builds.length === U.DUEL_BUILDS && v.builds.every((b) => b.day === 2) && v.builds[0].id === `list-${U.DUEL_BUILDS + 1}-d2`, v.builds.map((b) => b.id));
  check('an earlier day of a run is still mine to duel with', duel({ playerId: L, build: 'list-0-d1' }).status === 200);
  db.snapshots = db.snapshots.filter((s) => s.playerId !== L);
}

// ---------- rematch ----------
const OWNER = 'duel-owner';
db.snapshots.length = 0;
check('owner saves a build', fight(OWNER, 'rem-run-o', 'knight', 'Owner').status === 200);
let att = '';
for (let i = 0; i < 40 && !att; i++) {
  db.snapshots.splice(1); // the owner's build is the only one in the pool
  const id = `rem-att-${i}`;
  const j = fight(id, `rem-run-a${i}`, 'pyro', `Att${i}`).json as { won: boolean; opponent: { ai: boolean } };
  if (!j.opponent.ai && j.won) att = id;
}
check('an attacker beat the owner\'s saved build (a real fight)', !!att);
const lost = db.defense[OWNER].log.find((e) => !e.won)!;
check('the lost entry keeps the id of the attacker\'s saved build (server-only)', !!lost && lost.snap === snapOf(att).id);
type DView = ReturnType<typeof D.defenseView>;
const dv = D.defenseView(OWNER) as DView;
const eLost = dv.latest.find((e) => !e.won)!;
check('the owner sees "a rematch is there" on the lost entry, never the build\'s id, the player id or the run id', eLost.rematch === true && eLost.n === lost.n && Object.keys(eLost).sort().join() === 'day,fresh,hero,n,opp,oppHero,rematch,t,won' && !JSON.stringify(dv).includes(lost.snap!) && !JSON.stringify(dv).includes(att) && !JSON.stringify(dv).includes('rem-run-'), eLost);
check('a won entry has no rematch', dv.latest.filter((e) => e.won).every((e) => e.rematch === false) && (D.recordDefense(OWNER, { won: true, day: 1, hero: 'knight', opp: 'W', oppHero: 'pyro', snap: snapOf(att).id }), D.defenseView(OWNER).latest[0].rematch === false));
check('a rematch names the entry only: a build with it → 400; an entry that is not there, or a won one → 409', duel({ playerId: OWNER, rematch: lost.n, build: snapOf(OWNER).id }).status === 400 && duel({ playerId: OWNER, rematch: 9999 }).status === 409 && duel({ playerId: OWNER, rematch: db.defense[OWNER].log.at(-1)!.n }).status === 409);
check("another player cannot use the owner's rematch", duel({ playerId: att, rematch: lost.n }).status === 409 && !lost.re);
const beforeR = arena(OWNER);
const woodR = woodOf(OWNER);
const fightsR = db.fights.length;
const rr = duel({ playerId: OWNER, rematch: lost.n });
const jr = rr.json as Out;
check('the rematch fights that recorded build with my build of that day', rr.status === 200 && jr.rematch === true && jr.counted === false && jr.fight.b.build.hero === 'pyro' && jr.fight.b.name === snapOf(att).name && jr.fight.a.build.hero === 'knight' && jr.fight.day === 1 && rr.done?.rematch === true, jr);
check('a rematch pays nothing, keeps no replay and does not use the day\'s counted duel', jr.paid.wood === 0 && woodOf(OWNER) === woodR && db.fights.length === fightsR && jr.done === false && jr.streak === 0 && jr.fight.id === '');
check('a rematch changes nothing of the Arena, and the attacker is not told', arena(OWNER) === beforeR && !Object.hasOwn(db.defense, att));
check('one rematch per entry: the second → 409, the view says so', duel({ playerId: OWNER, rematch: lost.n }).status === 409 && D.defenseView(OWNER).latest.find((e) => e.n === lost.n)!.rematch === false && lost.re === true);
check('the day\'s counted duel is still there after a rematch', (duel({ playerId: OWNER, build: snapOf(OWNER).id }).json as Out).counted === true);
{
  // the attacker's saved build is evicted: no rematch any more
  D.recordDefense(OWNER, { won: false, day: 1, hero: 'knight', opp: 'Gone', oppHero: 'pyro', snap: snapOf(att).id });
  const n = db.defense[OWNER].log.at(-1)!.n;
  const there = D.defenseView(OWNER).latest[0].rematch;
  db.snapshots.splice(db.snapshots.indexOf(snapOf(att)), 1);
  check('the saved build is gone: the rematch is hidden and refused (409 no_rematch)', there === true && D.defenseView(OWNER).latest[0].rematch === false && duel({ playerId: OWNER, rematch: n }).status === 409 && !db.defense[OWNER].log.at(-1)!.re);
  // an entry from before this feature has no build id
  D.recordDefense(OWNER, { won: false, day: 1, hero: 'knight', opp: 'Old', oppHero: 'pyro' });
  check('an entry with no saved-build id has no rematch', D.defenseView(OWNER).latest[0].rematch === false);
  // my own builds are gone: nothing to fight with
  fight('rem-att-x', 'rem-run-ax', 'pyro', 'AttX');
  D.recordDefense('duel-nobuild', { won: false, day: 1, hero: 'knight', opp: 'AttX', oppHero: 'pyro', snap: snapOf('rem-att-x').id });
  check('a rematch with no saved build of my own → 404, the entry is not used up', duel({ playerId: 'duel-nobuild', rematch: 1 }).status === 404 && !db.defense['duel-nobuild'].log[0].re);
}

// ---------- caps and limits ----------
{
  const today = bkDay(Date.now());
  const n0 = Object.keys(db.duels).length;
  for (let i = 0; i < store.PLAYER_CAP; i++) db.duels[`duel-flood-${i}`] = { day: '2026-01-01', won: false, streak: 1, wins: 0, losses: 1, pDay: '', practice: 0, t: 1000 + i };
  db.duels['duel-today-old-t'] = { day: today, won: true, streak: 3, wins: 3, losses: 0, pDay: '', practice: 0, t: 1 };
  // only rematches so far today (no counted duel ever): the record holds the day's practice count
  db.duels['duel-rematch-only'] = { day: '', won: false, streak: 0, wins: 0, losses: 0, pDay: today, practice: 7, t: 2 };
  store.enforceCaps();
  const keys = Object.keys(db.duels);
  check('a record with only the practice count of today (rematches, no counted duel) is kept too: the practice cap cannot be reset', Object.hasOwn(db.duels, 'duel-rematch-only') && db.duels['duel-rematch-only'].practice === 7);
  {
    // the same records through the store file's loader (a restart)
    const a = store.duelRec(JSON.parse(JSON.stringify(db.duels['duel-rematch-only'])));
    const b = store.duelRec(JSON.parse(JSON.stringify(db.duels['duel-today-old-t'])));
    check('a restart keeps a rematch-only record (no counted day) and a counted one as they were', JSON.stringify(a) === JSON.stringify(db.duels['duel-rematch-only']) && JSON.stringify(b) === JSON.stringify(db.duels['duel-today-old-t']), [a, b]);
    check('the loader drops what is not a record and cleans bad fields', store.duelRec(null) === null && store.duelRec({ day: 'x', pDay: 5 }) === null && JSON.stringify(store.duelRec({ day: today, won: 'yes', streak: -3, wins: 1.5, losses: 2, pDay: 'nope', practice: 9, t: 'x' })) === JSON.stringify({ day: today, won: false, streak: 1, wins: 0, losses: 2, pDay: '', practice: 0, t: 0 }));
  }
  check('duel records are capped: the longest-untouched go, but never one of today or yesterday (no second reward, no broken streak)', keys.length === store.PLAYER_CAP && Object.hasOwn(db.duels, 'duel-today-old-t') && !Object.hasOwn(db.duels, 'duel-flood-0') && Object.hasOwn(db.duels, `duel-flood-${store.PLAYER_CAP - 1}`) && !Object.hasOwn(db.duels, 'duel-flood-1') && n0 < 20, keys.length);
  check('a player id like "__proto__" is refused', duel({ playerId: '__proto__', build: 'x' }).status === 400 && ({} as { day?: string }).day === undefined);
  let last = 200;
  for (let i = 0; i < 40 && last !== 429; i++) last = U.handleDuel({ playerId: P, build: 'nope' }, '10.9.9.9').status;
  check('POST is limited per address (429), another address still gets an answer', last === 429 && U.handleDuel({ playerId: P, build: 'nope' }, '10.9.9.8').status === 404);
  last = 200;
  for (let i = 0; i < 130 && last === 200; i++) last = U.handleDuelGet(new URLSearchParams({ playerId: P }), '10.9.9.7').status;
  check('GET is limited per address (429)', last === 429);
}

if (fails) {
  console.error(`duel: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('duel-check: all passed');
process.exit(0);
