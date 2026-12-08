// "While you were away" (src/server/routes/defense.ts): the per-owner record of what saved builds did, its cap, and
// marking results as shown. Part of npm test; runs on an empty temporary store through the real fight handler.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'defense-check-'));
process.env.FARM_GATE = 'off'; // not about the farm's arena gate (tests/farm-api-check.ts)
const { handleFight } = await import('../src/server/routes/fight');
const D = await import('../src/server/routes/defense');
const store = await import('../src/server/store');
const { db, DEFENSE_LOG_CAP } = store;

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
type View = ReturnType<typeof D.defenseView>;
const get = (playerId: string, ip = '10.1.0.1') => D.handleDefenseGet(new URLSearchParams({ playerId }), ip);
const seen = (body: unknown, ip = '10.1.0.1') => D.handleDefenseSeen(body, ip);
const build = (hero: string) => ({ hero, skills: [{ id: 'strike', v: '' }, { id: 'shield', v: '' }] });
const fight = (playerId: string, runId: string, hero: string, name: string) => handleFight({ runId, playerId, day: 1, name, build: build(hero) });

// ---------- a real fight against a saved build ----------
const OWNER = 'def-owner-1';
check('owner: a day-1 fight saves the build (an AI opponent: nobody else is there yet)', fight(OWNER, 'def-run-o', 'knight', 'Owner').status === 200 && db.snapshots.length === 1 && db.snapshots[0].playerId === OWNER);
check('no record for a player nobody has fought', !Object.hasOwn(db.defense, OWNER) && JSON.stringify(get(OWNER).json) === JSON.stringify({ wins: 0, losses: 0, total: { wins: 0, losses: 0 }, latest: [] }));
check('a look creates nothing', !Object.hasOwn(db.defense, OWNER) && Object.keys(db.defense).length === 0);

let results = 0;
let ownerWins = 0;
for (let i = 0; i < 6; i++) {
  // each attacker is a new player with a new run: the owner's build is the only one in the pool
  db.snapshots.splice(1);
  const r = fight(`def-att-${i}`, `def-run-a${i}`, 'pyro', `Att${i}`);
  const j = r.json as { opponent: { ai: boolean; name: string }; won: boolean; result: { winner: number } };
  check(`attacker ${i} meets the owner's saved build`, r.status === 200 && !j.opponent.ai && j.opponent.name === 'Owner', r.json);
  if (j.result.winner !== -1) {
    results++;
    if (!j.won) ownerWins++;
  }
}
const v1 = get(OWNER).json as View;
check('every fight that was not a draw is one result for the owner', v1.wins + v1.losses === results && v1.wins === ownerWins && v1.total.wins === ownerWins && v1.total.losses === results - ownerWins, v1);
check('the snapshot counters still move as before', db.snapshots[0].defWins + db.snapshots[0].defLosses === 6);
const e0 = v1.latest[0];
check('an entry: day, the owner\'s hero, the attacker\'s display name and hero, new', !!e0 && e0.day === 1 && e0.hero === 'knight' && e0.oppHero === 'pyro' && /^Att\d$/.test(e0.opp) && e0.fresh === true && typeof e0.t === 'number', e0);
check('newest first', v1.latest.map((e) => e.opp).join() === [...v1.latest].sort((a, b) => b.t - a.t || 0).map((e) => e.opp).join() && v1.latest[0].opp === `Att${5}`, v1.latest.map((e) => e.opp));
check('an entry carries no player id, run id or build', v1.latest.every((e) => Object.keys(e).sort().join() === 'day,fresh,hero,n,opp,oppHero,rematch,t,won') && !JSON.stringify(v1).includes('def-att-') && !JSON.stringify(v1).includes('def-run-'), v1.latest[0]);
check('the attackers got no record (nobody fought their builds)', Object.keys(db.defense).join() === OWNER);

// the record does not depend on the saved build: evict it, the results stay
db.snapshots.length = 0;
// (only "a rematch is there" goes with the builds: routes/duel.ts, tests/duel-check.ts)
const noRematch = (v: View) => JSON.stringify({ ...v, latest: v.latest.map((e) => ({ ...e, rematch: false })) });
check('the saved builds are gone, the owner\'s record is not', noRematch(get(OWNER).json as View) === noRematch(v1) && (get(OWNER).json as View).latest.every((e) => !e.rematch));

// a player never meets their own builds (matchmaking), so never their own record
db.snapshots.length = 0;
fight('def-solo', 'def-solo-r1', 'knight', 'Solo');
const solo = fight('def-solo', 'def-solo-r2', 'pyro', 'Solo').json as { opponent: { ai: boolean } };
check('your own other run is not an opponent: no result for yourself', solo.opponent.ai && !Object.hasOwn(db.defense, 'def-solo'));

// ---------- seen ----------
check('seen: bad input → 400', seen({ playerId: OWNER }).status === 400 && seen({ playerId: OWNER, wins: -1, losses: 0 }).status === 400 && seen({ playerId: OWNER, wins: 1.5, losses: 0 }).status === 400 && seen({ playerId: 'x y', wins: 0, losses: 0 }).status === 400 && get('').status === 400);
check('seen for a player with no record: 200, nothing created', seen({ playerId: 'def-nobody', wins: 3, losses: 3 }).status === 200 && !Object.hasOwn(db.defense, 'def-nobody'));
// one more result arrives after the owner's GET: it must stay new
D.recordDefense(OWNER, { won: true, day: 4, hero: 'knight', opp: 'Late', oppHero: 'witch' });
const s1 = seen({ playerId: OWNER, ...v1.total });
const v2 = s1.json as View & { ok: boolean };
check('seen up to the totals that were read: those are no longer new', s1.status === 200 && v2.ok && s1.newly?.wins === v1.wins && s1.newly?.losses === v1.losses, s1);
check('a result that came after the read stays new', v2.wins === 1 && v2.losses === 0 && v2.latest[0].opp === 'Late' && v2.latest[0].fresh && v2.latest.slice(1).every((e) => !e.fresh), v2);
const s2 = seen({ playerId: OWNER, ...v1.total });
check('the same call again changes nothing (and reports nothing new)', s2.newly === undefined && (s2.json as View).wins === 1);
const s3 = seen({ playerId: OWNER, wins: 0, losses: 0 });
check('seen never moves back', s3.newly === undefined && (s3.json as View).wins === 1 && (s3.json as View).losses === 0);
const s4 = seen({ playerId: OWNER, wins: 1e9, losses: 1e9 });
const v4 = s4.json as View;
check('seen never passes what exists', v4.wins === 0 && v4.losses === 0 && db.defense[OWNER].seenWins === db.defense[OWNER].wins && db.defense[OWNER].seenLosses === db.defense[OWNER].losses && s4.newly?.wins === 1 && s4.newly?.losses === 0, s4);
check('everything shown: totals stay, nothing is new', v4.total.wins === ownerWins + 1 && v4.latest.length === results + 1 && v4.latest.every((e) => !e.fresh));

// ---------- caps ----------
const CAPPED = 'def-capped';
for (let i = 0; i < DEFENSE_LOG_CAP + 15; i++) D.recordDefense(CAPPED, { won: i % 3 !== 0, day: 1 + (i % 9), hero: 'knight', opp: `Opp${i}`, oppHero: 'pyro' }, 1_000 + i);
const vc = get(CAPPED).json as View;
const wantWins = Array.from({ length: DEFENSE_LOG_CAP + 15 }, (_, i) => i % 3 !== 0).filter(Boolean).length;
check(`the log keeps the latest ${DEFENSE_LOG_CAP}, the totals count them all`, vc.latest.length === DEFENSE_LOG_CAP && db.defense[CAPPED].log.length === DEFENSE_LOG_CAP && vc.latest[0].opp === `Opp${DEFENSE_LOG_CAP + 14}` && vc.latest.at(-1)!.opp === 'Opp15' && vc.wins === wantWins && vc.losses === DEFENSE_LOG_CAP + 15 - wantWins, { n: vc.latest.length, wins: vc.wins });
check('a build with no owner id: nothing recorded, nothing thrown', (D.recordDefense(undefined, { won: true, day: 1, hero: 'knight', opp: 'x', oppHero: 'pyro' }), Object.keys(db.defense).length === 2));
check('a player id like "__proto__" is a plain key', (D.recordDefense('__proto__', { won: true, day: 1, hero: 'knight', opp: 'x', oppHero: 'pyro' }), Object.hasOwn(db.defense, '__proto__') && ({} as { wins?: number }).wins === undefined));
Reflect.deleteProperty(db.defense, '__proto__');
{
  // over the player cap the longest-untouched records go first
  const before = Object.keys(db.defense).length;
  for (let i = 0; i < store.PLAYER_CAP; i++) db.defense[`def-flood-${i}`] = { wins: 1, losses: 0, seenWins: 0, seenLosses: 0, log: [], t: 5_000_000 + i };
  db.defense[OWNER].t = Date.now();
  store.enforceCaps();
  check('records are capped per store: the oldest go, a fresh one stays', Object.keys(db.defense).length === store.PLAYER_CAP && Object.hasOwn(db.defense, OWNER) && !Object.hasOwn(db.defense, CAPPED) && before === 2);
}

// ---------- rate limits ----------
{
  let last = 200;
  for (let i = 0; i < 130 && last === 200; i++) last = get(OWNER, '10.9.9.9').status;
  check('GET is limited per address (429), another address still gets an answer', last === 429 && get(OWNER, '10.9.9.8').status === 200);
  last = 200;
  for (let i = 0; i < 70 && last === 200; i++) last = seen({ playerId: OWNER, wins: 0, losses: 0 }, '10.9.9.7').status;
  check('POST seen is limited per address (429)', last === 429);
}

if (fails) {
  console.error(`defense: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('defense-check: all passed');
process.exit(0);
