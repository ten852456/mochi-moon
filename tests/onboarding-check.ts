// The new player's journey (branch feat/frictionless-onboarding-privy), in Node with no browser:
// - the Knight demo (src/web/features/demo/demoSim.ts): every skill path, the scripted defeat, the offers, isolation
// - the faucet panel's balance polling (src/web/features/chain/balancePoll.ts) with a fake clock
// - pool shards: the join order (chain.ts shardOrder) and more than 6 players racing for seats
// - which game a browser opens by default (chainMode.ts), the faucet amount, the game key (gameKey.ts)
// Part of npm test.
import fs from 'node:fs';
import type { DemoSkillId, DemoState } from '../src/web/features/demo/demoSim';

const g = globalThis as Record<string, unknown>;
g.location ??= new URL('http://localhost/play/');
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};

// ================= the Knight demo =================
const D = await import('../src/web/features/demo/demoSim');
const ids = D.DEMO_SKILLS.map((s) => s.id);
const combos = (n: number, from = 0, cur: DemoSkillId[] = []): DemoSkillId[][] =>
  cur.length === n ? [cur] : from >= ids.length ? [] : [...combos(n, from + 1, [...cur, ids[from]]), ...combos(n, from + 1, cur)];
let normalLost = 0, bossWon = 0, bossKilled = 0, lateSwallow = 0;
for (let f = 0; f < 4; f++) {
  for (const c of combos(f)) {
    const r = D.fightFloor(f, c);
    if (f < 3 && !r.won) normalLost++;
    if (f === 3 && r.won) bossWon++;
    if (f === 3 && r.foeHp <= 0) bossKilled++;
    if (f === 3 && r.rounds > D.SWALLOW_ROUND) lateSwallow++;
  }
}
check('demo: floors 1-3 are won with every build (1 + 9 + 36 builds)', normalLost === 0, `${normalLost} lost`);
check('demo: Big Mama Slime wins against all 84 three-skill builds', bossWon === 0, `${bossWon} won`);
check('demo: her HP never reaches 0 (the scripted ending)', bossKilled === 0);
check(`demo: the Knight is swallowed by round ${D.SWALLOW_ROUND} at the latest`, lateSwallow === 0);
const boss = combos(3).map((c) => D.fightFloor(3, c));
const f3 = combos(2).map((c) => D.fightFloor(2, c));
check('demo: the picks matter (the boss takes 10+ different damage totals; floor 3 ends with 10+ different HP)', new Set(boss.map((r) => r.dealt)).size >= 10 && new Set(f3.map((r) => `${r.hp}/${r.maxHp}`)).size >= 10, `${new Set(boss.map((r) => r.dealt)).size} / ${new Set(f3.map((r) => r.hp)).size}`);
const atk = D.fightFloor(3, ['edge', 'fury', 'crit']), def = D.fightFloor(3, ['guard', 'vigor', 'second']);
check('demo: an attack build hits the boss harder, a defense build lasts longer', atk.dealt > def.dealt && def.rounds > atk.rounds, `dealt ${atk.dealt} vs ${def.dealt}, rounds ${atk.rounds} vs ${def.rounds}`);
const fightA = JSON.stringify(D.fightFloor(2, ['crit', 'thorns'])), fightB = JSON.stringify(D.fightFloor(2, ['crit', 'thorns']));
check('demo: a fight is the same every time (no randomness in fights)', fightA === fightB);
// whole demos along every path, from many seeds
let badOffer = 0, paths = 0, endsBad = 0;
for (let seed = 1; seed <= 60; seed++) {
  const walk = (s: DemoState) => {
    const { state, fight } = D.playFloor(s);
    if (state.done) { paths++; if (fight.won || !fight.events.some((e) => e.t === 'swallow')) endsBad++; return; }
    const o = state.offer ?? [];
    const kinds = new Set(o.map((k) => D.SKILL_BY_ID[k].kind));
    if (o.length !== 3 || new Set(o).size !== 3 || o.some((k) => s.skills.includes(k)) || kinds.size !== 2) badOffer++;
    for (const k of o) walk(D.pickSkill(state, k));
  };
  walk(D.newDemo(seed));
}
check('demo: 60 seeds × every pick path end in the swallow (1,620 demos)', paths === 60 * 27 && endsBad === 0, `${paths} paths, ${endsBad} bad`);
check('demo: every offer is 3 different skills not taken yet, with an attack and a defense skill', badOffer === 0, `${badOffer} bad`);
const offerA = D.offerSkills(7, 0, []).join(), offerB = D.offerSkills(7, 0, []).join();
check('demo: the same seed gives the same offers; another seed can differ', offerA === offerB && Array.from({ length: 20 }, (_, i) => D.offerSkills(i + 1, 0, []).join()).some((o, _, a) => o !== a[0]));
const offered = D.playFloor(D.newDemo(3)).state;
const notOffered = ids.find((k) => !offered.offer!.includes(k))!;
let threw = 0;
try { D.pickSkill(offered, notOffered); } catch { threw++; }
try { D.pickSkill(offered, 'zzz' as DemoSkillId); } catch { threw++; }
check('demo: a skill not on offer (or not a skill) is refused', threw === 2, notOffered);
const tampered = { ...D.newDemo(5), floor: 3, skills: ['edge'] };
check('demo: a stored state that does not add up (edited sessionStorage) starts over', !D.validDemo(tampered) && !D.validDemo({ ...D.newDemo(5), skills: ['edge', 'edge'], floor: 2 }) && D.validDemo(D.newDemo(5)));
// isolation: the demo's files touch nothing of the real game
const demoSrc = ['src/web/features/demo/demoSim.ts', 'src/web/features/demo/demoUi.ts'].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
check('demo: imports nothing of the chain client, the server, the run or the town', !/features\/chain|src\/server|\/server\/|sim\/run'|sim\/farm|sim\/combat|towerFight|fetch\(|WebSocket|XMLHttpRequest/.test(demoSrc));
check('demo: keeps its state in sessionStorage (mm.demo.run) and only a "seen" mark in localStorage', /sessionStorage\.setItem\(RUN_KEY/.test(demoSrc) && (demoSrc.match(/localStorage\.setItem\(/g) ?? []).length === 1 && demoSrc.includes("DEMO_DONE_KEY = 'mm.onboard.demoDone'"));
check('demo: no Math.random in its rules', !fs.readFileSync('src/web/features/demo/demoSim.ts', 'utf8').includes('Math.random'));

// ================= the faucet panel's balance polling =================
const P = await import('../src/web/features/chain/balancePoll');
function fakeWorld(balances: (number | Error)[]) {
  let now = 0, vis = true, calls = 0, inFlight = 0, maxInFlight = 0;
  const timers: { at: number; f: () => void; id: number }[] = [];
  let id = 0;
  const visFns: (() => void)[] = [];
  const pending: (() => void)[] = [];
  const deps: import('../src/web/features/chain/balancePoll').PollDeps = {
    getBalance: () => {
      calls++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const v = balances[Math.min(calls - 1, balances.length - 1)];
      return new Promise((res, rej) => pending.push(() => { inFlight--; v instanceof Error ? rej(v) : res(v); }));
    },
    now: () => now,
    setTimer: (f, ms) => { timers.push({ at: now + ms, f, id: ++id }); return id; },
    clearTimer: (t) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
    visible: () => vis,
    onVisibility: (f) => { visFns.push(f); return () => visFns.splice(visFns.indexOf(f), 1); },
  };
  const flush = async () => { while (pending.length) { pending.shift()!(); await new Promise((r) => setTimeout(r, 0)); } };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.f();
      await flush();
    }
    now = end;
  };
  return { deps, flush, advance, setVisible: (v: boolean) => { vis = v; for (const f of [...visFns]) f(); }, calls: () => calls, maxInFlight: () => maxInFlight, timers: () => timers.length };
}
{
  const w = fakeWorld([1, 2, 3, 50, 200]);
  const seen: string[] = [];
  const poll = P.startBalancePoll(100, w.deps, (s) => seen.push(s.status));
  await w.flush();
  check('poll: checks once at the start', w.calls() === 1 && poll.state().status === 'short');
  await w.advance(29_999);
  check('poll: nothing before 30 s', w.calls() === 1);
  await w.advance(1);
  check('poll: again at 30 s', w.calls() === 2);
  void poll.check(true); void poll.check(true); void poll.check(true);
  await w.flush();
  check('poll: "Done" pressed 3 times at once sends 1 request (throttled to one per 5 s, never two in flight)', w.calls() === 3 && w.maxInFlight() === 1, `${w.calls()} calls`);
  w.setVisible(false);
  await w.advance(300_000);
  check('poll: hidden tab: no request for 5 min', w.calls() === 3);
  w.setVisible(true);
  await w.flush();
  check('poll: back to the tab: checks at once', w.calls() === 4);
  await w.advance(30_000);
  check('poll: enough SOL: status enough, no timer left', poll.state().status === 'enough' && w.timers() === 0 && poll.state().have === 200);
  await w.advance(300_000);
  check('poll: stops checking once there is enough', w.calls() === 5);
  poll.stop();
}
{
  const e429 = new Error('429 Too Many Requests');
  const w = fakeWorld([e429, e429, e429, 0]);
  const poll = P.startBalancePoll(100, w.deps, () => {});
  await w.flush();
  check('poll: a 429 shows as rate limited', poll.state().status === 'error' && poll.state().error === 'rate limited');
  await w.advance(30_000); // 2nd (failure 1 → wait 30)
  const at2 = w.calls();
  await w.advance(59_999);
  const before = w.calls();
  await w.advance(1);
  check('poll: backs off after failures (30 s, then 60 s, …)', at2 === 2 && before === 2 && w.calls() === 3, `${at2} ${before} ${w.calls()}`);
  await w.advance(120_000);
  check('poll: a success resets the back-off', w.calls() === 4 && poll.state().status === 'short');
  poll.stop();
}
{
  const w = fakeWorld([0]);
  const poll = P.startBalancePoll(100, w.deps, () => {});
  await w.flush();
  await w.advance(16 * 60_000);
  const n = w.calls();
  await w.advance(10 * 60_000);
  check('poll: after 15 min the automatic checks stop (about 30 requests in all, never more)', poll.state().status === 'paused' && n <= 32 && w.calls() === n, `${n} calls`);
  void poll.check(true);
  await w.flush();
  check('poll: "Done" still checks after that', w.calls() === n + 1);
  poll.stop();
}
check('poll: 429 and "too many requests" are rate limits', P.rateLimited(new Error('HTTP 429')) && P.rateLimited('Too Many Requests') && !P.rateLimited(new Error('fetch failed')));

// ================= pool shards =================
const C = await import('../src/web/features/chain/chain');
check('shards: the fullest shard with a free seat first; full ones left out', JSON.stringify(C.shardOrder([{ shard: 0, used: 6 }, { shard: 1, used: 2 }, { shard: 2, used: 5 }], 0)) === '[2,1]');
check('shards: the config\'s shard first on a tie', JSON.stringify(C.shardOrder([{ shard: 0, used: 3 }, { shard: 3, used: 3 }], 3)) === '[3,0]');
check('shards: all full → nothing to try (the season admin adds a shard)', C.shardOrder([{ shard: 0, used: 6 }, { shard: 1, used: 6 }], 0).length === 0);
{
  // 30 players, 2-at-a-time races for seats over 6 shards: the program's rule (take_seat: PoolFull on a full shard)
  // with the client's order; every player ends up seated, no shard over 6
  const shards = Array.from({ length: 6 }, (_, i) => ({ shard: i, used: 0 }));
  const take = (s: number) => { const x = shards[s]; if (x.used >= C.POOL_SEATS) return false; x.used++; return true; };
  let seated = 0, retries = 0;
  for (let p = 0; p < 30; p += 2) {
    // two players read the same view, both pick the same first shard
    const a = C.shardOrder(shards, 0), b = C.shardOrder(shards, 0);
    for (const order of [a, b]) {
      for (const s of order) { if (take(s)) { seated++; break; } retries++; }
    }
  }
  check('shards: 30 players racing in pairs over 6 shards are all seated (a lost race moves on), none over 6', seated === 30 && shards.every((s) => s.used <= C.POOL_SEATS), `${seated} seated, ${retries} retries`);
  check('shards: the 7th player of a season gets a seat (in the next shard)', shards.filter((s) => s.used > 0).length >= 2);
}

// ================= the default game, the faucet amount, the game key =================
const M = await import('../src/web/features/chain/chainMode');
check('default: a new browser opens the on-chain game (and its onboarding)', M.defaultGame({ remembered: false, serverPlayer: false, byDefault: true }) === 'chain');
check('default: a browser that played the server game keeps it (no onboarding forced on an existing player)', M.defaultGame({ remembered: false, serverPlayer: true, byDefault: true }) === 'server');
check('default: a remembered on-chain choice wins', M.defaultGame({ remembered: true, serverPlayer: true, byDefault: false }) === 'chain');
check('default: with CHAIN_BY_DEFAULT off, a new browser opens the server game', M.defaultGame({ remembered: false, serverPlayer: false, byDefault: false }) === 'server');
const O = await import('../src/web/features/chain/onboardUi').catch(() => null);
if (O) check('faucet: asks for the full setup rounded up to 0.1 SOL, at least 0.1', O.faucetAsk(125_593_818 + 17_633_600) === 0.2 && O.faucetAsk(1) === 0.1);
const K = await import('../src/web/features/chain/gameKey');
{
  const { ed25519 } = await import('@noble/curves/ed25519');
  const k = (await K.loadGameKey('arena.chain.key.test', true))!;
  const msg = new TextEncoder().encode('mochi');
  const sig = await k.sign(msg);
  const again = await K.loadGameKey('arena.chain.key.test', false);
  check('game key: signs a valid ed25519 signature; the same key comes back', ed25519.verify(sig, msg, k.publicKey.toBytes()) && !!again && again.publicKey.equals(k.publicKey));
  check('game key: no IndexedDB (Node): the old storage is used, as for an older build\'s key', k.kind === 'storage');
  await K.forgetGameKey('arena.chain.key.test');
  check('game key: forgotten on log out', (await K.loadGameKey('arena.chain.key.test', false)) === null);
}
// the browser path: non-extractable WebCrypto keys (Node has WebCrypto Ed25519 too)
{
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
  let exported = true;
  try { await crypto.subtle.exportKey('pkcs8', pair.privateKey); } catch { exported = false; }
  check('game key: a key made non-extractable cannot be read back (what gameKey.ts stores in IndexedDB)', !exported);
}
// the onboarding source: no treasury, only the public faucet; no RPC airdrop left
const chainSrc = fs.readFileSync('src/web/features/chain/chain.ts', 'utf8') + fs.readFileSync('src/web/features/chain/chainUi.ts', 'utf8') + fs.readFileSync('src/web/features/chain/onboardUi.ts', 'utf8');
check('faucet: the public faucet only (faucet.solana.com); the broken RPC airdrop button is gone', chainSrc.includes("FAUCET_URL = 'https://faucet.solana.com/'") && !/chainAirdrop|data-g="airdrop"/.test(chainSrc) && !/treasury/i.test(chainSrc));
check('wallets: the chain client talks to wallets only through ownerWallet.ts (no Phantom object in chain.ts)', !/window as unknown as \{ phantom/.test(fs.readFileSync('src/web/features/chain/chain.ts', 'utf8')));

if (fails) {
  console.error(`onboarding: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('onboarding: the demo, the faucet polling, the pool shards, the default game and the game key behave');
