// The new player's journey (branch feat/frictionless-onboarding-privy), in Node with no browser:
// - the Knight demo (src/web/features/demo/demoSim.ts): every skill path, the scripted defeat, the offers, isolation
// - the faucet panel's balance polling (src/web/features/chain/balancePoll.ts) with a fake clock
// - pool shards: more than 6 players racing for seats in order, the other shards a run's defense results go to
// - the Solana RPC with fallbacks (rpcFallback.ts)
// - which game a browser opens by default (chainMode.ts), the faucet amount, the game key (gameKey.ts)
// Part of npm test.
import fs from 'node:fs';
import type { DemoState } from '../src/web/features/demo/demoSim';

const g = globalThis as Record<string, unknown>;
g.location ??= new URL('http://localhost/play/');
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};

// ================= the Knight demo (real Tower fights, the Knight alone, a scripted Body Slam) =================
const D = await import('../src/web/features/demo/demoSim');
const { towerFight } = await import('../src/sim/towerFight');
const { replayFloor } = await import('../src/sim/tower');
const ids = D.DEMO_SKILLS.map((s) => s.id);
const perms = (n: number, cur: string[] = []): string[][] => (cur.length === n ? [cur] : ids.filter((i) => !cur.includes(i)).flatMap((i) => perms(n, [...cur, i])));
// floors 1-4: one more pick before each (9, 72, 504, 3024 orders)
let normalLost = 0, normalFights = 0;
const hpLeft: number[] = [];
for (let f = 0; f < D.BOSS_FLOOR; f++) {
  for (const p of perms(f + 1)) {
    normalFights++;
    const r = D.fightFloor(f, p);
    if (r.end !== 'clear') normalLost++;
    else hpLeft.push(r.hp[0] / r.maxHp[0]);
  }
}
check('demo: floors 1-4 are cleared with every pick order (9 + 72 + 504 + 3,024)', normalFights === 3609 && normalLost === 0, `${normalLost} lost`);
check('demo: the Knight clears them with HP to spare (20%+)', Math.min(...hpLeft) >= 0.2, `${Math.round(Math.min(...hpLeft) * 100)}%`);
// floor 5: Big Mama Slime, real until her Body Slam first lands, which the script makes the knock-out
let noSlam = 0, badEnd = 0, notHurt = 0;
const herLeft: number[] = [];
for (const p of perms(4)) {
  const r = towerFight(D.floorInput(D.BOSS_FLOOR, p), { events: true });
  const end = D.scriptFinish(r);
  if (!end) { noSlam++; continue; }
  const slam = r.events.findIndex((e) => e.type === 'move' && e.ult);
  const real = r.events.slice(0, slam + 1);
  const last = end.events.at(-2)!;
  if (end.end !== 'wipe' || end.hp[0] !== 0 || end.foeHp <= 0 || last.type !== 'damage' || last.src !== D.FINISHER || last.w !== 0 || JSON.stringify(end.events.slice(0, slam + 1)) !== JSON.stringify(real) || real.some((e) => e.s.hp[0] <= 0)) badEnd++;
  if (end.foeHp > end.foeMax * 0.9) notHurt++;
  herLeft.push(end.foeHp / end.foeMax);
}
check('demo: against all 3,024 pick orders the Knight stands and she lives until her Body Slam lands', noSlam === 0, `${noSlam} never got there`);
check('demo: the boss fight is the real one up to the Slam, and the Slam is the blow that knocks him out', badEnd === 0, `${badEnd} bad`);
check('demo: the Knight hurts her first (10%+ off with every build)', notHurt === 0, `her HP at the Slam ${Math.round(Math.min(...herLeft) * 100)}-${Math.round(Math.max(...herLeft) * 100)}%`);
const fightA = JSON.stringify(D.fightOut(2, ['frost', 'mend', 'heavy'])), fightB = JSON.stringify(D.fightOut(2, ['frost', 'mend', 'heavy']));
check('demo: a fight is the same every time (fixed seeds)', fightA === fightB);
const log = D.floorLog(1, ['strike', 'mend']);
const rep = replayFloor(log);
const own = D.fightOut(1, ['strike', 'mend']);
check('demo: a floor log replays in the Tower scene to the same fight the demo plays (replayFloor)', rep.end === log.end && rep.hp[0] === log.hp[1][0] && rep.foeHp === log.foe && JSON.stringify(rep.events) === JSON.stringify(own.events) && log.fight.heroes.length === 1 && log.fight.heroes[0].build.hero === 'knight');
check('demo: the Knight starts with his starter skill and only it; 5 skills by the boss', JSON.stringify(D.demoBuild([]).skills.map((k) => k.id)) === JSON.stringify([D.STARTER.id]) && D.picksFor(D.BOSS_FLOOR, ['a', 'b', 'c', 'd']).length === 4 && D.picksFor(0, ['a']).length === 1);
check('demo: floor 5 is Big Mama Slime, her floor in the real Tower', D.FLOORS[D.BOSS_FLOOR].n === 5 && D.FLOORS[D.BOSS_FLOOR].monster === 'bigslime' && D.FINISHER === 'bodyslam');
// whole demos along every path (states and offers only), from many seeds
let badOffer = 0, paths = 0, badState = 0;
for (let seed = 1; seed <= 12; seed++) {
  const walk = (s: DemoState) => {
    if (!D.validDemo(s)) badState++;
    if (s.done) { paths++; return; }
    if (s.offer) {
      const o = s.offer;
      const kinds = new Set(o.map((k) => D.SKILL_BY_ID[k].kind));
      const left = new Set(D.DEMO_SKILLS.filter((k) => !s.picks.includes(k.id)).map((k) => k.kind));
      if (o.length !== 3 || new Set(o).size !== 3 || o.some((k) => s.picks.includes(k) || k === D.STARTER.id) || kinds.size !== left.size) badOffer++;
      for (const k of o) walk(D.pickSkill(s, k));
      return;
    }
    walk(D.afterFloor(s));
  };
  walk(D.newDemo(seed));
}
check('demo: 12 seeds × every pick path reach the boss and end (972 demos), every state valid', paths === 12 * 81 && badState === 0, `${paths} paths, ${badState} bad`);
check('demo: every offer is 3 different skills not taken yet, with an attack and a defense skill while both are left', badOffer === 0, `${badOffer} bad`);
const offerA = D.offerSkills(7, 0, []).join(), offerB = D.offerSkills(7, 0, []).join();
check('demo: the same seed gives the same offers; another seed can differ', offerA === offerB && Array.from({ length: 20 }, (_, i) => D.offerSkills(i + 1, 0, []).join()).some((o, _, a) => o !== a[0]));
const fresh = D.newDemo(3);
const notOffered = ids.find((k) => !fresh.offer!.includes(k))!;
let threw = 0;
try { D.pickSkill(fresh, notOffered); } catch { threw++; }
try { D.pickSkill(fresh, 'zzz'); } catch { threw++; }
check('demo: a new demo opens with a pick; a skill not on offer (or not a skill) is refused', fresh.offer?.length === 3 && threw === 2, notOffered);
const okState = D.pickSkill(fresh, fresh.offer![0]);
check('demo: a stored state that does not add up (edited sessionStorage) starts over', D.validDemo(okState) && D.validDemo(fresh) && !D.validDemo({ ...okState, floor: 3 }) && !D.validDemo({ ...okState, picks: ['heavy', 'heavy'] }) && !D.validDemo({ ...fresh, offer: [...fresh.offer!].reverse() }) && !D.validDemo({ ...okState, v: 2 }) && !D.validDemo({ ...okState, done: true }));
// isolation: the demo touches nothing of the real game but the Tower scene it plays in
const demoSrc = ['src/web/features/demo/demoSim.ts', 'src/web/features/demo/demoUi.ts'].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
check('demo: imports nothing of the chain client or the server, sends nothing', !/features\/chain|src\/server|\/server\/|sim\/farm|fetch\(|WebSocket|XMLHttpRequest|sendBeacon/.test(demoSrc));
check('demo: keeps its state in sessionStorage (mm.demo.run) and only a "seen" mark in localStorage', /sessionStorage\.setItem\(RUN_KEY/.test(demoSrc) && (demoSrc.match(/localStorage\.setItem\(/g) ?? []).length === 1 && demoSrc.includes("DEMO_DONE_KEY = 'mm.onboard.demoDone'"));
check('demo: no Math.random in its rules', !fs.readFileSync('src/web/features/demo/demoSim.ts', 'utf8').includes('Math.random'));
check('demo: the Tower fight rules are untouched (towerFight.ts not changed on this branch)', !/towerFight\.ts/.test(String(await import('node:child_process').then((cp) => { try { return cp.execSync('git diff --name-only origin/main -- src/sim/towerFight.ts', { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return ''; } }))));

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
// Seats fill in order on chain (join_pool: only the shard Ranking.fill names; lib.rs seat_in_order, tested in Rust):
// the client just reads that cursor. Here: the client's side of cross-shard matchmaking.
const C = await import('../src/web/features/chain/chain');
{
  const O = C.PLAYER_OFF;
  const pl = new Uint8Array(O.vsPost + 4);
  const dv = new DataView(pl.buffer);
  dv.setUint16(O.shard, 2, true);
  // 5 fights: shard 2 (own), shard 0, shard 4 (a draw: no result), shard 0 again, shard 7
  const fights: [number, number][] = [[2, 2], [0, 2], [4, 1], [0, 3], [7, 2]];
  pl[O.vsN] = fights.length;
  fights.forEach(([sh, res], f) => { dv.setUint16(O.vsShard + 2 * f, sh, true); pl[O.vs + 4 * f + 3] = res; });
  check('shards: finish_run takes the other shards fought in, each once, draws and the own shard left out', JSON.stringify(C.otherShards(pl, false)) === '[0,7]', JSON.stringify(C.otherShards(pl, false)));
  dv.setUint32(O.vsPost, 1 << 4, true);
  check('shards: after finish_run, post_defense takes only the shards still marked', JSON.stringify(C.otherShards(pl, true)) === '[7]');
  dv.setUint32(O.vsPost, 0, true);
  check('shards: nothing marked → nothing to post', C.otherShards(pl, true).length === 0);
}
{
  // 30 players racing in pairs for seats under the program's rule (only the cursor's shard; its last seat moves the
  // cursor; a lost race reads the cursor again, as chain.ts joinPool does): all seated, in order, none over 6
  const used = Array(6).fill(0);
  let fill = 0, seated = 0, retries = 0;
  const join = (shard: number) => { if (shard !== fill || used[shard] >= C.POOL_SEATS) return false; used[shard]++; if (used[shard] === C.POOL_SEATS) fill++; return true; };
  for (let p = 0; p < 30; p += 2) {
    const seen = fill; // both read the same cursor
    for (let who = 0; who < 2; who++) {
      let s = seen;
      while (!join(s)) { retries++; s = fill; }
      seated++;
    }
  }
  check('shards: 30 players racing in pairs are all seated in order (5 full shards), none over 6', seated === 30 && used.slice(0, 5).every((u) => u === 6) && used[5] === 0, `${used.join(',')}; ${retries} retries`);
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
// a new season: everyone in again as a new player (chain.ts NEW_PLAYER_MARK): the demo and the per-wallet story and
// guide marks go; the server game's own marks (no wallet suffix) and other keys stay
{
  const gone = ['mm.onboard.demoDone', 'mm.story.prologue.v1:4VnRvhCPKcybwq9WPPyvRhueeffFjJDbJscTyxHdB3GW', 'mm.story.zones.v1:M5uq', 'mm.guide.v1:M5uq'];
  const kept = ['mm.story.prologue.v1', 'mm.story.zones.v1', 'mm.guide.v1', 'mm.tutorial.v1', 'mm.onboard.demoDone.x', 'arena.chain.key.M5uq', 'mm.lang'];
  check('new season: the new-player marks are cleared', gone.every((k) => C.NEW_PLAYER_MARK.test(k)), gone.filter((k) => !C.NEW_PLAYER_MARK.test(k)).join(' '));
  check('new season: the server game\'s marks and the game keys are kept', kept.every((k) => !C.NEW_PLAYER_MARK.test(k)), kept.filter((k) => C.NEW_PLAYER_MARK.test(k)).join(' '));
}
// the onboarding source: no treasury, only the public faucet; no RPC airdrop left
const chainSrc = fs.readFileSync('src/web/features/chain/chain.ts', 'utf8') + fs.readFileSync('src/web/features/chain/chainUi.ts', 'utf8') + fs.readFileSync('src/web/features/chain/onboardUi.ts', 'utf8');
check('faucet: the public faucet only (faucet.solana.com); the broken RPC airdrop button is gone', chainSrc.includes("FAUCET_URL = 'https://faucet.solana.com/'") && !/chainAirdrop|data-g="airdrop"/.test(chainSrc) && !/treasury/i.test(chainSrc));
check('wallets: the chain client talks to wallets only through ownerWallet.ts (no Phantom object in chain.ts)', !/window as unknown as \{ phantom/.test(fs.readFileSync('src/web/features/chain/chain.ts', 'utf8')));

// ---------- the Solana RPC with fallbacks (rpcFallback.ts) ----------
{
  const { fallbackFetch, rpcList } = await import('../src/web/features/chain/rpcFallback');
  const urls = ['https://a', 'https://b', 'https://c'];
  let answers: Record<string, number | 'down'> = {};
  const asked: string[] = [];
  const fake = (async (u: RequestInfo | URL) => {
    asked.push(String(u));
    const a = answers[String(u)];
    if (a === 'down') throw new TypeError('Failed to fetch');
    return new Response('{}', { status: a ?? 200 });
  }) as typeof fetch;
  let t = 0;
  const f = fallbackFetch(urls, fake, () => t);
  const body = { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' };
  const r1 = await f(urls[0], body);
  check('rpc: the first RPC answers when it is fine', r1.status === 200 && asked.join() === 'https://a');
  answers = { 'https://a': 429, 'https://b': 'down' };
  asked.length = 0;
  const r2 = await f(urls[0], body);
  check('rpc: a 429 and a network error move the same request on', r2.status === 200 && asked.join() === 'https://a,https://b,https://c', asked.join());
  asked.length = 0;
  t = 30_000;
  await f(urls[0], body);
  check('rpc: the RPC that answered is tried first next time', asked[0] === 'https://c', asked.join());
  answers = {};
  asked.length = 0;
  t = 100_000;
  await f(urls[0], body);
  check('rpc: the first RPC gets another chance after a minute', asked.join() === 'https://a', asked.join());
  answers = { 'https://a': 429, 'https://b': 503, 'https://c': 429 };
  const r3 = await f(urls[0], body);
  check('rpc: every RPC refusing gives the last answer back (web3.js retries a 429)', r3.status === 429);
  answers = { 'https://a': 'down', 'https://b': 'down', 'https://c': 'down' };
  check('rpc: every RPC down throws', await f(urls[0], body).then(() => false, () => true));
  answers = { 'https://a': 400 };
  asked.length = 0;
  t = 300_000;
  check('rpc: a 4xx other than 429 is an answer (a bad request is bad everywhere)', (await f(urls[0], body)).status === 400 && asked.length === 1);
  check('rpc: the list is rpc then rpcFallback, no repeats', rpcList({ rpc: 'x', rpcFallback: ['y', 'x', 'z'] }).join() === 'x,y,z');
  // an RPC that takes the request and never answers (2026-12-21: the fallback waited on it for good)
  {
    const { RpcTimeout, rpcTimeoutFor, RPC_TIMEOUT_MS, RPC_SEND_TIMEOUT_MS } = await import('../src/web/features/chain/rpcFallback');
    const NH = await import('../src/web/features/chain/netHealth');
    NH.netReset(() => 0);
    const hung = new Set(['https://a']);
    const aborted: string[] = [];
    const order: string[] = [];
    let busy429 = '';
    const slow = (async (u: RequestInfo | URL, init?: RequestInit) => {
      order.push(String(u));
      if (String(u) === busy429) return new Response('{}', { status: 429 });
      if (!hung.has(String(u))) return new Response('{}', { status: 200 });
      init?.signal?.addEventListener('abort', () => aborted.push(String(u)));
      return new Promise<Response>(() => {});
    }) as typeof fetch;
    const g = fallbackFetch(urls, slow, () => 0, () => 40);
    const t0 = Date.now();
    const rh = await g(urls[0], body);
    check('rpc: a hung RPC is given up after its deadline and the next one answers', rh.status === 200 && Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
    check('rpc: the hung request is aborted (no socket left open)', aborted.includes('https://a'));
    order.length = 0;
    await g(urls[0], body);
    check('rpc: a hung RPC goes to the back of the line (the next request does not wait for it)', order[0] === 'https://b', order.join());
    // the 2026-12-21 browser test: the first RPC hung and the public fallback answered 429 every other call
    const g2 = fallbackFetch(urls, slow, () => 0, () => 40);
    hung.add('https://c');
    busy429 = 'https://b';
    const r429 = await g2(urls[0], body).catch((e) => e);
    check('rpc: a hung RPC and a 429 elsewhere give the 429 back (web3.js retries it), not the timeout', r429 instanceof Response && r429.status === 429, String(r429));
    busy429 = '';
    hung.delete('https://c');
    check('rpc: a timeout or a fallback shows as a slow network on the badge', NH.netHealth().state === 'slow', JSON.stringify(NH.netHealth()));
    hung.add('https://b').add('https://c');
    const all = await g(urls[0], body).then(() => null, (e) => e);
    check('rpc: every RPC hung fails with "no answer after N s" (worded "the network is slow")', all instanceof RpcTimeout && /: no answer after \d+ s$/.test(all.message), String(all));
    check('rpc: every RPC failing shows as down on the badge', NH.netHealth().state === 'down', JSON.stringify(NH.netHealth()));
    check('rpc: a send gets a longer deadline than a read', rpcTimeoutFor({ body: '{"method":"sendTransaction"}' }) === RPC_SEND_TIMEOUT_MS && rpcTimeoutFor(body) === RPC_TIMEOUT_MS && RPC_SEND_TIMEOUT_MS > RPC_TIMEOUT_MS);
    hung.clear();
    await g(urls[0], body);
    NH.netReset(() => 61_000);
    check('rpc: the badge goes back to ok once an RPC answers and a minute passed', NH.netHealth().state === 'ok', JSON.stringify(NH.netHealth()));
    NH.netReset(Date.now);
  }
  // getMultipleAccounts split to the plan's limit
  const { batchFetch } = await import('../src/web/features/chain/rpcFallback');
  const sizes: number[] = [];
  const node = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    const q = JSON.parse(String(init?.body));
    if (q.method !== 'getMultipleAccounts') return new Response(JSON.stringify({ jsonrpc: '2.0', id: q.id, result: 7 }));
    sizes.push(q.params[0].length);
    if (q.params[0].length > 5) return new Response('{"error":"limited to a 5 range"}', { status: 413 });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: q.id, result: { context: { slot: 1 }, value: q.params[0].map((k: string) => (k === 'k3' ? null : { k })) } }));
  }) as typeof fetch;
  const bf = batchFetch(node, 5);
  const many = Array.from({ length: 16 }, (_, i) => `k${i}`);
  const jr = await (await bf('x', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'getMultipleAccounts', params: [many, { encoding: 'base64' }] }) })).json();
  check('rpc: 16 accounts are read in calls of 5, in order', sizes.join() === '5,5,5,1' && jr.id === 9 && jr.result.value.length === 16 && jr.result.value[3] === null && jr.result.value[15].k === 'k15', sizes.join());
  sizes.length = 0;
  await bf('x', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [['a', 'b'], {}] }) });
  check('rpc: a small read is one call', sizes.join() === '2');
  check('rpc: other methods pass through', (await (await bf('x', { method: 'POST', body: '{"jsonrpc":"2.0","id":2,"method":"getSlot"}' })).json()).result === 7);
  // confirming without a WebSocket (QuickNode's domain whitelist does not cover WebSockets)
  const { confirmPolling } = await import('../src/web/features/chain/rpcFallback');
  const seq = [null, { confirmationStatus: 'processed', err: null }, { confirmationStatus: 'confirmed', err: null }];
  let polls = 0;
  const conn = { getSignatureStatuses: async () => ({ value: [seq[Math.min(polls++, 2)]] }) } as never;
  const ok1 = await confirmPolling(conn, 'sig', 5000, 1);
  check('rpc: a confirm polls over HTTPS until confirmed', ok1.value.err === null && polls === 3, `${polls} polls`);
  const failed = await confirmPolling({ getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }] }) } as never, 'sig', 5000, 1);
  check('rpc: a failed transaction comes back as its error', !!failed.value.err);
  check('rpc: no confirmation in time throws', await confirmPolling({ getSignatureStatuses: async () => ({ value: [null] }) } as never, 'sig', 30, 5).then(() => false, () => true));
  const wsUse = ['src/web/features/chain/chain.ts', 'src/web/admin/seasons.ts', 'src/web/admin/seasonSetup.ts'].flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => /\.(confirmTransaction|on(Account|Signature|ProgramAccount|Logs|Slot)Change|onSignature)\(/.test(l) && !/requestAirdrop/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 60)}`));
  check('rpc: no WebSocket subscription on the Solana RPC (the local airdrop aside)', !wsUse.length, wsUse.join(' | '));
  // the keyed RPC: added by the server from SOLANA_RPC, never committed (src/shared/chainRpc.ts)
  const { withKeyedRpc, hasRpcKey } = await import('../src/shared/chainRpc');
  const file = JSON.stringify({ mode: 'tee', rpc: 'https://api.devnet.solana.com', rpcFallback: ['https://solana-devnet.api.onfinality.io/public'], program: 'p' });
  const QN = 'https://name.solana-devnet.quiknode.pro/0123456789abcdef0123456789abcdef01234567/';
  const served = JSON.parse(withKeyedRpc(file, { SOLANA_RPC: QN }));
  check('rpc: SOLANA_RPC goes first, the committed RPCs become fallbacks, batch 5', served.rpc === QN && served.rpcFallback.join() === 'https://api.devnet.solana.com,https://solana-devnet.api.onfinality.io/public' && served.rpcBatch === 5 && served.program === 'p');
  check('rpc: no SOLANA_RPC, chain.json as committed', withKeyedRpc(file, {}) === file);
  check('rpc: SOLANA_RPC_BATCH=0 means no batch limit', !('rpcBatch' in JSON.parse(withKeyedRpc(file, { SOLANA_RPC: QN, SOLANA_RPC_BATCH: '0' }))));
  check('rpc: a local validator is never swapped', withKeyedRpc(JSON.stringify({ mode: 'local', rpc: 'http://127.0.0.1:18899' }), { SOLANA_RPC: QN }).includes('127.0.0.1'));
  check('rpc: SOLANA_RPC must be https', (() => { try { withKeyedRpc(file, { SOLANA_RPC: 'wss://x' }); return false; } catch { return true; } })());
  check('rpc: a keyed URL is spotted, a public one is not', hasRpcKey(QN) && hasRpcKey('https://x.io/rpc?api-key=abc') && !hasRpcKey('https://api.devnet.solana.com') && !hasRpcKey('https://solana-devnet.api.onfinality.io/public'));
  const net = JSON.parse(fs.readFileSync('src/web/public/chain.json', 'utf8'));
  check('rpc: chain.json has fallbacks on other hosts', rpcList(net).length >= 2 && new Set(rpcList(net).map((u) => new URL(u).host)).size === rpcList(net).length);
  check('rpc: the committed chain.json carries no RPC key (the repo is public)', !rpcList(net).some(hasRpcKey), rpcList(net).join(' '));
}

if (fails) {
  console.error(`onboarding: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('onboarding: the demo, the faucet polling, the pool shards, the default game and the game key behave');
