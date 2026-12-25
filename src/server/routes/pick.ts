// Pick mode (survey point 1, src/sim/pick/): "pick, place, market" runs, held whole by the server. Off unless
// PICK_MODE=on, until its balance is done; it pays nothing yet (no stardust, eggs, Seals, Hero Book or Tower) and never
// touches Arena runs, Ranked or the chain.
//   GET  /api/pick?playerId=           → { run: View | null }            the open (or just ended) run
//   POST /api/pick/start {playerId, hero, look?}                 → { run }      a new run; an open one is given up
//   POST /api/pick/act   {playerId, id, n, op, name?}     → { run, gone?, fight? }
// The client only sends what the player did ("take card 2", "fight"); the rules (applyOp) decide if it is allowed, so
// there is no build to check. Every action gets a fresh secret seed, drawn after the action arrived: the next cards,
// random discards and fights cannot be worked out beforehand. `n` counts the actions: a repeated or late request is
// answered 409 with the run as it is, so nothing can be done twice or rolled again.
import { randomInt, randomUUID } from 'node:crypto';
import { PICK_VERSION, type Placed } from '../../sim/pick/board';
import { PICK_HEROES, applyOp, fight, foeRun, newPickRun, teamOf, type FightInfo, type Op, type PickRun } from '../../sim/pick/run';
import { cleanId, cleanName } from '../game/validate';
import { bad, type Res } from '../http/http';
import { PICK_TEAMS_PER_ROUND, db, save, type PickRec, type PickTeam } from '../store';
import { allow } from './site';

const ON = process.env.PICK_MODE === 'on';
const ACTS_PER_MIN = 900;
const NEW_PLAYERS_PER_HOUR = 60;
const POOL = 5;

const newSeed = () => randomInt(0, 2 ** 32 - 1);
const recOf = (playerId: string) => (Object.hasOwn(db.pickRuns, playerId) ? db.pickRuns[playerId] : undefined);

export interface PickView { id: string; n: number; run: PickRun }
/** what the player may see: no seed, and not what is still face down in a Blind Five */
function view(r: PickRec): PickView {
  const hand = r.run.hand?.do === 'blind' ? { ...r.run.hand, queue: [] } : r.run.hand;
  return { id: r.id, n: r.n, run: { ...r.run, seed: 0, hand } };
}

const gate = (ip: string): Res | null => (!ON ? bad('not found', 404) : !allow('pick:' + ip, ACTS_PER_MIN, 60_000) ? bad('too many requests, slow down', 429) : null);

export function handlePickGet(q: URLSearchParams, ip: string): Res {
  const no = gate(ip);
  if (no) return no;
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const r = recOf(playerId);
  return { status: 200, json: { run: r ? view(r) : null } };
}

export function handlePickStart(raw: unknown, ip: string): Res {
  const no = gate(ip);
  if (no) return no;
  const body = (raw && typeof raw === 'object' ? raw : {}) as { playerId?: unknown; hero?: unknown; look?: unknown };
  const playerId = cleanId(body.playerId);
  if (!playerId || typeof body.hero !== 'string' || !PICK_HEROES.includes(body.hero)) return bad('bad request');
  if (!recOf(playerId) && !allow('picknew:' + ip, NEW_PLAYERS_PER_HOUR, 3_600_000)) return bad('too many new players from here, try again later', 429);
  const r: PickRec = (db.pickRuns[playerId] = { id: randomUUID(), v: PICK_VERSION, n: 0, run: newPickRun(body.hero, newSeed()), met: [], t: Date.now() });
  // the costume is only a picture; the top numbers mean "worn look" in the client (chibi.ts MY_LOOK)
  const look = body.look;
  if (typeof look === 'number' && Number.isInteger(look) && look > 0 && look < 0xfffffff0) r.run.look = look;
  save();
  return { status: 200, json: { run: view(r) } };
}

/** another player's board of this round, closest in wins, not met yet; null = a bot */
function findTeam(playerId: string, r: PickRec): PickTeam | null {
  const { round, wins } = r.run;
  const pool = db.pickTeams.filter((x) => x.round === round && x.playerId !== playerId && !r.met.includes(x.id));
  pool.sort((a, b) => Math.abs(a.wins - wins) - Math.abs(b.wins - wins) || b.t - a.t);
  return pool.length ? pool[randomInt(0, Math.min(POOL, pool.length))] : null;
}

export function handlePickAct(raw: unknown, ip: string): Res {
  const no = gate(ip);
  if (no) return no;
  const body = (raw && typeof raw === 'object' ? raw : {}) as { playerId?: unknown; id?: unknown; n?: unknown; op?: unknown; name?: unknown };
  const playerId = cleanId(body.playerId);
  const op = body.op as (Op | { op: 'fight' }) | null;
  if (!playerId || !op || typeof op !== 'object') return bad('bad request');
  const r = recOf(playerId);
  if (!r) return bad('no run', 404);
  if (body.id !== r.id || body.n !== r.n) return { status: 409, json: { error: 'out of step', code: 'step', run: view(r) } };
  const s = r.run;
  s.seed = newSeed();
  let gone: Placed | undefined;
  let result: (FightInfo & { name: string; ai: boolean }) | undefined;
  if (op.op === 'fight') {
    // both are read before the fight: it moves the run on to the next round
    const [round, wins, mine] = [s.round, s.wins, teamOf(s)];
    const foe = findTeam(playerId, r);
    const f = fight(s, foe?.team ?? teamOf(foeRun(round, newSeed())));
    if (!f || typeof f === 'string') return { status: 400, json: { error: 'not possible now', code: f, run: view(r) } };
    result = { ...f, name: foe?.name ?? '', ai: !foe };
    if (foe) r.met.push(foe.id);
    db.pickTeams.push({ id: randomUUID(), v: PICK_VERSION, playerId, name: cleanName(body.name, playerId), round, wins, team: mine, t: Date.now() });
    const same = db.pickTeams.filter((x) => x.round === round);
    if (same.length > PICK_TEAMS_PER_ROUND) db.pickTeams.splice(db.pickTeams.indexOf(same[0]), 1);
  } else {
    const x = applyOp(s, op);
    if (typeof x === 'string') return { status: 400, json: { error: 'not possible now', code: x, run: view(r) } };
    if (x) gone = x;
  }
  r.n++;
  r.t = Date.now();
  save();
  return { status: 200, json: { run: view(r), ...(gone ? { gone } : {}), ...(result ? { fight: result } : {}) } };
}
