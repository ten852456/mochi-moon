// Pick mode's server side (src/server/routes/pick.ts), called directly on a throwaway store: whole runs through the API,
// nothing secret in an answer, nothing done twice, nobody else's run, and no trace in the rest of the store.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Rng } from '../src/sim/rng';
import { PICK_HEROES, bestHex, buildOf, freeHexes, teamOf, type PickRun } from '../src/sim/pick/run';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'pick-api-'));
process.env.PICK_MODE = 'on';
const { handlePickAct, handlePickGet, handlePickStart } = await import('../src/server/routes/pick');
const { db, PICK_TEAMS_PER_ROUND } = await import('../src/server/store');

let bad = 0;
const ok = (c: unknown, m: string) => {
  if (c) return;
  if (++bad < 15) console.error(`FAIL ${m}`);
};
type View = { id: string; n: number; run: PickRun };
type J = { run: View; error?: string; code?: string; fight?: { ai: boolean; name: string } };
let ip = 0;
const get = (playerId: string) => handlePickGet(new URLSearchParams({ playerId }), 'x').json as J;
const start = (playerId: string, hero: string) => (handlePickStart({ playerId, hero }, `ip${ip++}`).json as J).run;
const act = (playerId: string, v: View, op: object, who = `ip${ip++}`) => { const r = handlePickAct({ playerId, id: v.id, n: v.n, op, name: `<b>${playerId}` }, who); return { status: r.status, j: r.json as J }; };

/** play a run to its end the way the screen does: only from what the server sent */
function play(playerId: string, hero: string, seed: number) {
  let v = start(playerId, hero);
  const rng = new Rng(seed);
  let fights = 0, humans = 0;
  const go = (op: object) => {
    const r = act(playerId, v, op);
    ok(r.status === 200, `${hero}: ${JSON.stringify(op)} → ${r.status} ${r.j.code}`);
    ok(r.j.run.run.seed === 0, 'the seed is in an answer');
    ok(JSON.stringify(r.j).length < 12_000, 'an answer is too big');
    v = r.j.run;
    return r.j;
  };
  for (let guard = 0; v.run.phase === 'pick' && guard < 900; guard++) {
    const s = v.run;
    if (s.hand?.do === 'blind') {
      ok(s.hand.queue.length === 0, 'the face-down skills are in an answer');
      go(rng.int(2) ? { op: 'passBlind' } : { op: 'discardAt', hex: 0 });
    } else if (s.hand?.do === 'place') go({ op: 'place', hex: bestHex(s, s.hand.card)!.hex });
    else if (s.coins >= 6 && !s.out.includes('blind') && rng.int(3) === 0) go({ op: 'gift', id: 'blind' });
    else if (s.picks > 0) {
      const up = s.offer.findIndex((c) => c.up !== undefined);
      const fresh = s.offer.findIndex((c) => c.up === undefined); // -1 = only upgrades are on offer
      if (fresh >= 0 && freeHexes(s).length && (up < 0 || rng.int(2))) {
        go({ op: 'take', i: fresh });
      } else if (up >= 0) go({ op: 'take', i: up, path: s.offer[up].paths![rng.int(2)] });
      else go({ op: 'skip' });
    } else {
      const f = go({ op: 'fight' }).fight!;
      fights++;
      humans += +!f.ai;
      ok(f.ai || !f.name.includes('<'), `an opponent's name came through unclean: ${f.name}`);
    }
  }
  ok(v.run.phase !== 'pick', `${hero}: the run never ends`);
  ok(act(playerId, v, { op: 'skip' }).status === 400 && act(playerId, v, { op: 'fight' }).status === 400, 'a finished run goes on');
  return { v, fights, humans };
}

// the costume: kept for the whole run and on the board others meet; anything that is not a plain look number is dropped
{
  const worn = (look: unknown) => (handlePickStart({ playerId: 'look', hero: 'pyro', look }, `ip${ip++}`).json as J).run;
  const v = worn(123456);
  ok(v.run.look === 123456 && teamOf(v.run).look === 123456 && buildOf(teamOf(v.run)).look === 123456, 'the costume is lost');
  for (const x of [undefined, 0, -1, 1.5, '7', null, {}, 0xfffffffe, 2 ** 40, Number.NaN]) ok(worn(x).run.look === undefined, `a costume of ${String(x)} was kept`);
  delete db.pickRuns.look;
}
const before = JSON.stringify({ ...db, pickRuns: 0, pickTeams: 0 });
let fights = 0, humans = 0;
const t0 = Date.now();
PICK_HEROES.concat(PICK_HEROES).forEach((h, i) => { const r = play(`p${i}`, h, i); fights += r.fights; humans += r.humans; });
console.log(`${fights} fights, ${humans} against another player's board · ${((Date.now() - t0) / fights).toFixed(1)} ms a round`);
ok(humans > fights / 3, 'players rarely meet each other');
ok(db.pickTeams.every((x) => db.pickTeams.filter((y) => y.round === x.round).length <= PICK_TEAMS_PER_ROUND), 'too many boards kept');
ok(Object.values(db.pickRuns).every((r) => new Set(r.met).size === r.met.length && r.met.every((id) => db.pickTeams.find((x) => x.id === id)?.playerId !== Object.keys(db.pickRuns).find((k) => db.pickRuns[k] === r))), 'met twice, or met yourself');
ok(JSON.stringify({ ...db, pickRuns: 0, pickTeams: 0 }) === before, 'pick mode wrote to another part of the store');

// one step at a time: late, repeated, someone else's, made up
const v = start('solo', 'pyro');
const first = act('solo', v, { op: 'skip' });
const again = act('solo', v, { op: 'skip' });
ok(first.status === 200 && again.status === 409 && again.j.run.n === 1 && again.j.run.run.coins === first.j.run.run.coins, 'the same action counted twice');
ok(act('solo', { ...first.j.run, id: 'other' }, { op: 'skip' }).status === 409, 'an action for another run counted');
ok(act('nobody', v, { op: 'skip' }).status === 404, 'a player without a run could act');
const was = JSON.stringify(get('solo'));
for (const op of [null, 'fight', 7, [], {}, { op: 'fight', foe: 1, seed: 3 }.op, { op: 'coins', n: 99 }, { op: '__proto__' }, { op: 'place', hex: 0 }, { op: 'buy', i: 99 }]) ok(act('solo', first.j.run, op as object).status >= 400, `accepted ${JSON.stringify(op)}`);
ok(JSON.stringify(get('solo')) === was, 'a refused action changed the run');
for (const p of ['__proto__', '', null, 'a b', 'x'.repeat(65)]) ok(handlePickStart({ playerId: p, hero: 'pyro' }, 'y').status === 400, `player id ${p}`);
for (const h of ['constructor', 'nobody', null, 3]) ok(handlePickStart({ playerId: 'solo', hero: h }, 'y').status === 400, `hero ${h}`);
ok(handlePickStart(null, 'y').status === 400 && handlePickAct(null, 'y').status === 400, 'an empty body');
// two answers to the same request have different cards: the seed is drawn after the action
const offers = new Set(Array.from({ length: 6 }, () => start('solo', 'pyro').run.offer.map((c) => c.id).join()));
ok(offers.size > 1, 'every run starts with the same cards');
let limited = 0;
for (let i = 0; i < 80; i++) limited += +(handlePickStart({ playerId: `flood${i}`, hero: 'pyro' }, 'flood').status === 429);
ok(limited === 20, `new players from one address: ${80 - limited} let in`);

console.log(bad ? `pick api: ${bad} problems` : 'pick api: ok');
process.exit(bad ? 1 : 0);
