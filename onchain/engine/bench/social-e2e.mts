// Social e2e on the local stack (onchain/README.md "Play everything on a local validator"): Moon Duel, "While you
// were away" and the town feed in chain mode, with two wallets. Needs a fresh season (chain-setup.mjs; B must meet A's ghost, so run it before game-e2e) and local-vrf.mjs.
//   node onchain/scripts/chain-setup.mjs <program> http://127.0.0.1:18899 && npx tsx onchain/engine/bench/social-e2e.mts
// Browser APIs are stubbed as in game-e2e.mts; the code under test is the browser's own (chain/socialChain.ts).
import fs from 'node:fs';

const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&net=local&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain-local.json')
  ? Promise.resolve(new Response(fs.readFileSync(new URL('../../../src/web/public/chain-local.json', import.meta.url))))
  : realFetch(u, o));

const C = await import('../../../src/web/features/chain/chain');
const { gameErrorOf } = await import('../../../src/web/features/chain/chainErrors');
const R = await import('../../../src/web/features/chain/runChain');
// the run's deterministic actions go to the chain queue as in the browser (ui.ts wires it in chain mode since 184aa50)
R.setChainQueue(C.chainQueue);
const TC = await import('../../../src/web/features/chain/townChain');
const { simulate } = await import('../../../src/sim/combat');
const { eventFightOpts } = await import('../../../src/sim/events');
type RS = import('../../../src/sim/run').RunState;

const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const msg = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 160);
/** a step that must fail on chain (or in the client) */
async function refused(n: string, f: () => Promise<unknown>, want?: RegExp) {
  try {
    await f();
    check(n, false, 'it went through');
  } catch (e) {
    // the client shows the player a translated message and keeps the program's own text as `raw` (chain.ts friendlier):
    // the expected error is matched against both
    const raw = String((e as { raw?: string })?.raw ?? '');
    // the program's error by name, whether the client got its log ("Error Code: X") or only its number ("Custom":60xx)
    const name = gameErrorOf(raw) ?? gameErrorOf(msg(e)) ?? '';
    check(n, !want || want.test(msg(e)) || want.test(raw) || want.test(name), msg(e) + (raw ? ` [${name || raw.slice(0, 60)}]` : ''));
  }
}
let run: RS | null = null;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: run?.log ?? [], rating: 1000 }); };

/** play the run in progress to its end like a player would (buy, fight, pick relics, rolls); fights replay in TS */
async function playOut(maxSteps = 80, concedeAt = 99, buy = true) {
  let fights = 0, ok = 0;
  for (let s = 0; s < maxSteps && run && run.phase !== 'won' && run.phase !== 'dead'; s++) {
    const r = run as RS;
    if (r.day >= concedeAt) { R.concede(r); break; }
    if (r.phase === 'relic') { R.pickRelic(r, 0); await C.chainFlush(); continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
    for (let i = 0; i < 5 && buy; i++) if (r.shop[i] && !R.buy(r, i)) break;
    const build = R.toBuild(run!);
    const day = run!.day;
    const f = await C.chainFight();
    fights++;
    // the chain's own fight builds carry the run's rules (Moon Sprint) and its Daily Event holds for both sides
    if ((simulate(f.build, f.opp, f.seed, day, eventFightOpts(f.event, f.build, f.opp)).winner === 0) === f.won && JSON.stringify(f.build.skills) === JSON.stringify(build.skills)) ok++;
    adopt(f.run);
  }
  return { fights, ok };
}
async function finish(name?: string) {
  // a fight that ends the run archives it itself; finish_run is for a concede (status ENDED once the queue is sent)
  if (C.chainQueued()) await C.chainFlush();
  const st = await C.chainState();
  if (st?.status === 3) await C.chainFinish(name);
}


// ---------------- social e2e: Moon Duel, "While you were away", the town feed ----------------
// Two wallets on a FRESH local season (chain-setup.mjs first: only these two may have finished runs):
//   A (this process) finishes a Casual run (its ghost), then starts B (a child process: SIDE=B), which plays a run
//   against A's ghost and finishes it, and duels. Then A reads its defense record, fights a rematch, and duels.
const SD = await import('../../../src/web/features/chain/socialChain');

let scouted: { total?: number } | null = null;
async function playCasual(concedeAt = 99, buy = true) {
  const st = await C.chainState();
  if (st?.status !== 0) throw new Error(`not idle: status ${st?.status}`);
  await C.chainBeginRun('casual', 'classic');
  adopt((await C.chainPickHero(0)).run);
  scouted = await (await import('../../../src/web/features/chain/boardChain')).chainScout(1);
  const r = await playOut(80, concedeAt, buy);
  await finish();
  return r;
}

if (process.env.SIDE === 'B') {
  try {
    await C.chainConnect();
    // conceded on day 2: its build is of day 1, a day A's ghost reached (a duel meets a player's build of that day)
    const r = await playCasual(2);
    check('B: a Classic Casual run against A\'s ghost, finished', (await C.chainState())?.status === 0 && r.ok === r.fights, `${r.fights} fights`);
    check('B: Scout on day 1 reads A\'s finished run (the one wallet rolled)', scouted?.total === 1, JSON.stringify(scouted));
    const v = await SD.chainDuelView();
    check('B: its finished run is a saved build to duel with', v.builds.length === 1 && !v.done && v.practiceLeft === 30, JSON.stringify(v.builds));
    const wood0 = (await TC.chainFarm()).res.wood;
    const d = await SD.chainDuelGo({ build: v.builds[0].id });
    const wood1 = (await TC.chainFarm()).res.wood;
    check('B: the day\'s counted duel: against A\'s ghost (a player, not an AI), pays its wood', d.counted && !d.opponent.ai && wood1 - wood0 === (d.won ? 12 : 5) && d.paid.wood === wood1 - wood0, `${d.won ? 'won' : d.draw ? 'draw' : 'lost'} vs ${d.opponent.name}, wood ${wood0} → ${wood1}`);
    const sim = simulate(d.fight.a.build, d.fight.b.build, d.fight.seed, d.fight.day);
    check('B: the duel replays the same in the TS sim', sim.winner === d.fight.winner, `winner ${sim.winner} / ${d.fight.winner}`);
    check('B: the streak is 1 and the day is done', d.done && d.streak === 1, `streak ${d.streak}`);
    const d2 = await SD.chainDuelGo({ build: v.builds[0].id });
    check('B: a second duel the same day is practice: pays nothing', !d2.counted && d2.paid.wood === 0 && (await TC.chainFarm()).res.wood === wood1 && d2.practiceLeft === 29, `practice left ${d2.practiceLeft}`);
    await refused('B: a duel with a build that is not mine is refused', () => SD.chainDuelGo({ build: '4:999' }), /no_build/);
  } catch (e) {
    check('B flow', false, msg(e));
  }
  const bad = checks.filter((c) => !c[1]);
  console.log(`SIDE_B ${checks.length - bad.length}/${checks.length}`);
  process.exit(bad.length ? 1 : 0);
}

try {
  await C.chainConnect();
  // ---------------- A: a finished run = a saved build (its ghost) ----------------
  // a weak one on purpose (nothing bought, conceded on day 3): B's run beats it, so A has a lost result to rematch
  const ra = await playCasual(3, false);
  check('A: a Classic Casual run (nothing bought, conceded on day 3) finished', (await C.chainState())?.status === 0 && ra.ok === ra.fights, `${ra.fights} fights, ${run!.wins} wins`);
  const def0 = await SD.chainDefense();
  check('A: nothing defended yet', def0.total.wins + def0.total.losses === 0);
  const fe = await SD.chainFeed();
  check('town feed reads from the season Monument', Array.isArray(fe.rows), `${fe.rows.length} rows`);
  // ---------------- B plays against A's ghost ----------------
  const { spawnSync } = await import('node:child_process');
  const child = spawnSync(process.execPath, ['--import', 'tsx', new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')], { env: { ...process.env, SIDE: 'B' }, encoding: 'utf8', timeout: 900_000 });
  for (const line of (child.stdout ?? '').split(String.fromCharCode(10))) if (/^(OK|FAIL)/.test(line)) console.log('  [B] ' + line);
  check('second wallet (B) played against A and dueled', child.status === 0, (child.stdout ?? '').match(/SIDE_B .*/)?.[0] ?? (child.stderr ?? '').slice(-400));
  // ---------------- A: "While you were away" ----------------
  const def = await SD.chainDefense();
  const n = def.total.wins + def.total.losses;
  check('A: B\'s finished run left A\'s ghost its defense results (written at B\'s finish_run)', n > 0 && def.latest.length === Math.min(n, 4) && def.latest.every((e) => e.opp && e.fresh), `${def.total.wins} won, ${def.total.losses} lost: ${def.latest.map((e) => `#${e.n} day ${e.day} ${e.won ? 'won' : 'lost'} vs ${e.opp} (${e.oppHero})`).join('; ')}`);
  check('A: unseen = all of them, before the card is closed', def.wins === def.total.wins && def.losses === def.total.losses);
  const seen = await SD.chainDefenseSeen(def.total);
  check('A: closing the card marks them shown (kept in this browser)', seen.wins === 0 && seen.losses === 0 && seen.latest.every((e) => !e.fresh));
  // ---------------- A: Moon Duel ----------------
  const v = await SD.chainDuelView();
  check('A: one saved build to duel with (the finished run)', v.builds.length === 1 && !v.done && v.streak === 0, JSON.stringify(v.builds));
  const lost = def.latest.find((e) => e.rematch);
  if (lost) {
    const wood0 = (await TC.chainFarm()).res.wood;
    const r = await SD.chainDuelGo({ rematch: lost.n });
    check('A: rematch of a lost defense: against B\'s ghost, pays nothing, not the counted duel', r.rematch && !r.counted && r.paid.wood === 0 && !r.opponent.ai && !r.done && (await TC.chainFarm()).res.wood === wood0, `${r.won ? 'won' : r.draw ? 'draw' : 'lost'} vs ${r.opponent.name}`);
    check('A: the rematch replays the same in the TS sim', simulate(r.fight.a.build, r.fight.b.build, r.fight.seed, r.fight.day).winner === r.fight.winner);
    check('A: that result has no rematch any more', !(await SD.chainDefense()).latest.find((e) => e.n === lost.n)?.rematch);
    await refused('A: the same rematch a second time is refused', () => SD.chainDuelGo({ rematch: lost.n }), /no_rematch/);
  } else check('A: a lost result to rematch (A\'s weak ghost should lose to B)', false, 'no lost result');
  const wood0 = (await TC.chainFarm()).res.wood;
  const d = await SD.chainDuelGo({ build: v.builds[0].id });
  check('A: the counted duel pays its wood and starts the streak', d.counted && d.streak === 1 && d.done && (await TC.chainFarm()).res.wood - wood0 === (d.won ? 12 : 5), `${d.won ? 'won' : 'lost'} vs ${d.opponent.name}${d.opponent.ai ? ' (AI)' : ''}`);
  check('A: the counted duel replays the same in the TS sim', simulate(d.fight.a.build, d.fight.b.build, d.fight.seed, d.fight.day).winner === d.fight.winner);
  const v2 = await SD.chainDuelView();
  check('A: the town row says today\'s duel is done and how it went', v2.done && v2.won === d.won && v2.streak === 1);
  await refused('A: a rematch of a result that does not exist is refused', () => SD.chainDuelGo({ rematch: 999 }), /no_rematch/);
} catch (e) {
  check('social flow', false, msg(e));
}
const bad = checks.filter((c) => !c[1]);
console.log(`\n${checks.length - bad.length}/${checks.length} checks passed`);
for (const [n, , d] of bad) console.log(`  FAIL ${n}${d ? ' · ' + d : ''}`);
process.exit(bad.length ? 1 : 0);
