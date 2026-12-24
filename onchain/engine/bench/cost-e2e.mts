// Player cost and season-end cleanup on a LOCAL validator: the player acts through the UI's own chain client
// (chain.ts, the code the browser runs), the season admin and a stranger send the program's instructions directly.
// Its own seasons (ended on purpose), served to the client by a stubbed config fetch: src/web/public/chain-local.json
// is not touched, but one season runs at a time, so making them ENDS the shared local season (run chain-setup.mjs again). It answers its seasons' randomness itself (local_vrf /
// local_apply), as onchain/scripts/local-vrf.mjs does for the shared season.
// Needs: a validator with mochi-game built with `--features local`, and an executable account at the MagicBlock program
// id (the season-end instructions name it; in a local build their commit is a no-op): onchain/README.md "Local".
//   npx tsx onchain/engine/bench/cost-e2e.mts [rpc=http://127.0.0.1:18799]
// Covers: the setup priced before any popup (exact against the balance), not enough SOL (refused, nothing sent, no
// fee), an interrupted setup carried on, a reconnect that costs nothing, the Tower fight storage made before the first
// counted climb (also on an address someone sent lamports to), a Ranked run, season end (close_season, issue_proof,
// finalize_player, publish_root), claim (and a second claim), close_player (refused before the end / before finalize,
// by a stranger after it: everything to the owner, a second close refused), no season account for an ended season, the
// next season's connect closing the ended one in the same approval, and the browser reset keeping keys that hold SOL.
import crypto from 'node:crypto';

const rpc = process.argv[2] ?? 'http://127.0.0.1:18799';
const PROGRAM_ID = process.env.PROGRAM ?? '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r';
let cfgNow: Record<string, unknown> = {};

// ---- browser stubs: localStorage keeps its items as own properties (Object.keys lists them, as in a browser) ----
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&net=local&wallet=burner');
// a new season reloads the page (chain.ts: everyone comes in as a new player); here the reload is the next connect
let reloaded: (() => void) | null = null;
g.location.reload = () => reloaded?.();
g.history = { replaceState() {} };
const ls: Record<string, string> = {};
for (const [k, f] of Object.entries({
  getItem: (k: string) => (Object.hasOwn(ls, k) ? ls[k] : null),
  setItem: (k: string, v: string) => { ls[k] = String(v); },
  removeItem: (k: string) => { delete ls[k]; },
  key: () => null,
})) Object.defineProperty(ls, k, { value: f, enumerable: false });
g.localStorage = ls;
g.window = globalThis;
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain-local.json') ? Promise.resolve(new Response(JSON.stringify(cfgNow))) : realFetch(u, o));

const { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } = await import('@solana/web3.js');
const { lifecycle, localKeys } = await import('../../scripts/season-lifecycle.mjs');
const C = await import('../../../src/web/features/chain/chain');
const R = await import('../../../src/web/features/chain/runChain');
// the run's deterministic actions go to the chain queue as in the browser (ui.ts wires it in chain mode since 184aa50)
R.setChainQueue(C.chainQueue);
const SC = await import('../../../src/web/features/chain/setupCost');
type RS = import('../../../src/sim/run').RunState;
type Kp = InstanceType<typeof Keypair>;
type Pk = InstanceType<typeof PublicKey>;
type Ix = InstanceType<typeof TransactionInstruction>;

const c = new Connection(rpc, 'confirmed');
const PROGRAM = new PublicKey(PROGRAM_ID);
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
const MAGIC_CONTEXT = new PublicKey('MagicContext1111111111111111111111111111111');
const sha = (...x: (Uint8Array | string)[]) => crypto.createHash('sha256').update(Buffer.concat(x.map((y) => Buffer.from(y)))).digest();
const disc = (n: string) => sha(`global:${n}`).subarray(0, 8);
const u8 = (n: number) => Buffer.from([n & 255]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
const W = (pubkey: Pk, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const Rd = (pubkey: Pk, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const sys = Rd(SystemProgram.programId);
const mk = (name: string, data: Buffer[], keys: { pubkey: Pk; isSigner: boolean; isWritable: boolean }[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
async function send(signers: Kp[], ixs: Ix[]) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize());
  const r = await c.confirmTransaction(sig, 'confirmed');
  if (r.value.err) throw new Error(JSON.stringify(r.value.err));
  return sig;
}
const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const msg = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ');
const fails = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return msg(e) || 'error'; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bal = (k: Pk) => c.getBalance(k, 'confirmed');
const fund = async (k: Pk, lamports: number) => { await c.confirmTransaction(await c.requestAirdrop(k, lamports), 'confirmed'); };
const exists = async (k: Pk) => !!(await c.getAccountInfo(k, 'confirmed'));
const sol = (l: number) => (l / 1e9).toFixed(6);

// ---- seasons: through the season lifecycle (onchain/scripts/season-lifecycle.mjs), by the local Game Admin (the
// Config allows one admin and one running season: each new season here ends the one before, the shared local season
// included; the program is loaded upgradeable with the local upgrade authority, onchain/README "Local validator") ----
const { upgrade, admin, operator } = localKeys();
await fund(admin.publicKey, 20e9);
await fund(upgrade.publicKey, 2e9);
const LC = lifecycle(c, PROGRAM, { send: (ixs: Ix[], signers: Kp[]) => send(signers, ixs) });
await LC.ensureConfig(upgrade, admin, operator);
type Season = { id: number; season: Pk; ss: Pk; rank: Pk; runs: Pk };
async function makeSeason(): Promise<Season> {
  const s = await LC.startSeason(admin, { start: Math.floor(Date.now() / 1000) - 600, days: 7 });
  return { id: s.id, season: s.season, ss: s.ss, rank: s.ranking, runs: s.runs };
}
const playerOf = (s: Season, o: Pk) => pda(Buffer.from('player'), u32(s.id), o.toBuffer());
const secretOf = (s: Season, o: Pk) => pda(Buffer.from('secret'), u32(s.id), o.toBuffer());
const buildsOf = (s: Season, o: Pk) => pda(Buffer.from('builds'), u32(s.id), o.toBuffer());
const initPlayerIx = (s: Season, o: Pk) => mk('init_player', [u32(s.id)], [W(o, true), W(playerOf(s, o)), W(secretOf(s, o)), W(buildsOf(s, o)), sys, Rd(s.season)]);
const closeIx = (s: Season, closer: Pk, o: Pk) => mk('close_player', [u32(s.id)], [Rd(closer, true), W(o), W(playerOf(s, o)), W(secretOf(s, o)), W(buildsOf(s, o))]);
const commitTail = () => [Rd(MAGIC_PROGRAM), W(MAGIC_CONTEXT)];
// Player offsets (lib.rs Player; chain.ts OFF)
const PL = { runNo: 8 + 208, pendReq: 8 + 236, status: 8 + 253, pendState: 8 + 263, claimReward: 8 + 228, claimReady: 8 + 258, claimRank: 8 + 259, claimProof: 8 + 268 + 184 + 93 + 93 + 1323 };

// ---- the randomness responder for the current season and wallet (local_vrf / local_apply, signed by the admin) ----
let cur: Season;
let me: Pk | null = null;
let stop = false;
const responder = (async () => {
  while (!stop) {
    try {
      if (me) {
        const a = await c.getAccountInfo(playerOf(cur, me), 'confirmed');
        const d = a?.data;
        if (d && d[PL.status] === 5) await send([admin], [mk('local_vrf', [crypto.randomBytes(32), u32(d.readUInt32LE(PL.runNo))], [W(admin.publicKey, true), Rd(cur.season), W(playerOf(cur, me)), W(secretOf(cur, me)), Rd(cur.ss), Rd(cur.runs)])]).catch(() => {});
        else if (d && d[PL.pendState] === 1) await send([admin], [mk('local_apply', [crypto.randomBytes(32), u32(d.readUInt32LE(PL.pendReq))], [Rd(admin.publicKey, true), Rd(cur.season), W(playerOf(cur, me)), W(secretOf(cur, me)), Rd(cur.runs), ...(d[8 + 260] === 10 ? Array.from({ length: d[8 + 6706] }, (_, i) => Rd(buildsOf(cur, new PublicKey(d.subarray(8 + 6716 + 32 * i, 8 + 6748 + 32 * i))))) : [])])]).catch(() => {});
      }
    } catch { /* next round */ }
    await sleep(300);
  }
})();

let run: RS | null = null;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: run?.log ?? [], rating: 1000 }); };
async function playOut(maxSteps = 80) {
  let fights = 0;
  for (let s = 0; s < maxSteps && run && run.phase !== 'won' && run.phase !== 'dead'; s++) {
    const r = run as RS;
    if (r.phase === 'relic') { R.pickRelic(r, 0); await C.chainFlush(); continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
    for (let i = 0; i < 5; i++) if (r.shop[i] && !R.buy(r, i)) break;
    adopt((await C.chainFight()).run);
    fights++;
  }
  return fights;
}
/** connect the client as this burner wallet (the burner key is the browser's owner key) */
async function connectAs(k: Kp) {
  // another wallet: log the last one out first (its tab lock; the burner key itself is kept by logout)
  if (me && !me.equals(k.publicKey)) await C.chainLogout();
  ls['arena.chain.burner'] = JSON.stringify([...k.secretKey]);
  me = k.publicKey;
  return C.chainConnect();
}

try {
  cur = await makeSeason();
  cfgNow = { mode: 'local', rpc, program: PROGRAM_ID };
  const rate = (await c.getMinimumBalanceForRentExemption(0)) / 128;
  console.log(`season ${cur.id} · rent ${rate} lamports/byte on this validator`);

  // ---------------- not enough SOL: refused before anything is sent ----------------
  const A = Keypair.generate();
  const want = SC.setupCost({ rate, make: ['player', 'secret', 'profile', 'tower'], delegate: [], topUp: 0, txs: 2 });
  const short = Math.max(want.need - 1_000_000, 51_000_000); // over the client's local airdrop line (0.05 SOL)
  await fund(A.publicKey, short);
  {
    const b0 = await bal(A.publicKey);
    const e = await fails(() => connectAs(A));
    const made = await Promise.all([playerOf(cur, A.publicKey), pda(Buffer.from('profile'), A.publicKey.toBuffer()), pda(Buffer.from('tower'), A.publicKey.toBuffer())].map(exists));
    check('not enough SOL: refused before any transaction (shows what is needed and the parts)', short < want.need && /needs \d+\.\d{4} SOL, has/.test(e) && e.includes('season account'), e.slice(0, 150));
    check('not enough SOL: nothing made, no fee paid', made.every((x) => !x) && (await bal(A.publicKey)) === b0, `balance ${sol(b0)} → ${sol(await bal(A.publicKey))}`);
  }

  // ---------------- a new wallet: priced setup, exact against the balance ----------------
  await fund(A.publicKey, 1e9);
  {
    const b0 = await bal(A.publicKey);
    const st = await connectAs(A);
    const b1 = await bal(A.publicKey);
    const cost = C.chainLastSetupCost()!;
    const P = C.chainParts()!;
    const slices = await c.getMultipleAccountsInfo([0, 1, 2].map((i) => P.slicePda(i)));
    check('setup: season account, secret, town and Tower made; no Tower fight storage yet', st.status === 0 && (await exists(playerOf(cur, A.publicKey))) && (await exists(P.towerPda())) && slices.every((x) => !x));
    // + 1 more transaction after the setup: the Tower approval (burner: signs as itself)
    check('setup: the wallet paid exactly the priced setup (+ the fee after it)', b0 - b1 === cost.total + SC.SIG_FEE, `paid ${b0 - b1}, priced ${cost.total} (${sol(cost.total)} SOL) + ${SC.SIG_FEE}`);
    check('setup: priced rent = the cluster rent for the program account size', cost.lines.find((l) => l.what === 'season account')!.lamports === (await c.getMinimumBalanceForRentExemption(SC.SIZES.player)) && (await c.getAccountInfo(playerOf(cur, A.publicKey)))!.data.length === SC.SIZES.player);
  }
  {
    const b0 = await bal(A.publicKey);
    await C.chainConnect();
    check('reconnect: nothing to set up, no transaction, no fee', (await bal(A.publicKey)) === b0);
  }

  // ---------------- the Tower fight storage, before the first counted climb ----------------
  {
    const P = C.chainParts()!;
    const keys = [0, 1, 2].map((i) => P.slicePda(i));
    // someone sent lamports to a slice's address first (a plain create_account would fail on it for good)
    const gift = 1_000_000, giver = Keypair.generate();
    await fund(giver.publicKey, 1e8);
    await send([giver], [SystemProgram.transfer({ fromPubkey: giver.publicKey, toPubkey: keys[1], lamports: gift })]);
    const b0 = await bal(A.publicKey);
    await C.chainEnsureSlices();
    const b1 = await bal(A.publicKey);
    const cost = C.chainLastSetupCost()!;
    const sl = await c.getMultipleAccountsInfo(keys);
    check('fight storage: 3 slices made, the program\'s, 8,920 B (also the one someone sent lamports to)', sl.every((x) => !!x && x.owner.equals(PROGRAM) && x.data.length === SC.SIZES.slice));
    check('fight storage: the wallet paid the priced cost (less the lamports already on the address)', b0 - b1 === cost.total - gift, `paid ${b0 - b1}, priced ${cost.total} (${sol(cost.total)} SOL)`);
    const ga = await c.getAccountInfo(P.gearPda());
    check('Tower storage: the equipment account is made with it, the program\'s, 1,008 B', !!ga && ga.owner.equals(PROGRAM) && ga.data.length === SC.SIZES.gear);
    const b2 = await bal(A.publicKey);
    await C.chainEnsureSlices();
    const again = await fails(() => send([A], [mk('init_tower_slices', [], [W(A.publicKey, true), W(keys[0]), W(keys[1]), W(keys[2]), sys])]));
    check('fight storage: asked again = nothing to do (no transaction); the program accepts a repeat and makes nothing', (await bal(A.publicKey)) === b2 - (again ? 0 : SC.SIG_FEE) && !again, again || 'repeat accepted, fee only');
    const B = Keypair.generate();
    await fund(B.publicKey, 1e9);
    const e = await fails(() => send([B], [mk('init_tower_slices', [], [W(B.publicKey, true), W(keys[0]), W(keys[1]), W(keys[2]), sys])]));
    check('fight storage: another wallet cannot make (or claim) this wallet\'s slices', !!e, e.slice(0, 90));
  }

  // ---------------- an interrupted setup (the Tower transaction never landed): the next connect carries on ----------------
  const D = Keypair.generate();
  await fund(D.publicKey, 1e9);
  await send([D], [initPlayerIx(cur, D.publicKey), mk('init_profile', [], [W(D.publicKey, true), W(pda(Buffer.from('profile'), D.publicKey.toBuffer())), sys])]);
  {
    const b0 = await bal(D.publicKey);
    await connectAs(D);
    const cost = C.chainLastSetupCost()!;
    check('interrupted setup: the next connect makes only what is missing (the Tower), priced alone', cost.lines.filter((l) => l.back === 'kept' || l.back === 'season end').map((l) => l.what).join() === 'Tower' && (await exists(pda(Buffer.from('tower'), D.publicKey.toBuffer()))), cost.lines.map((l) => l.what).join(', '));
    check('interrupted setup: paid exactly that (+ the fee after it)', b0 - (await bal(D.publicKey)) === cost.total + SC.SIG_FEE, `${b0 - (await bal(D.publicKey))} vs ${cost.total}`);
  }

  // ---------------- Ranked runs: wallet A, then fresh wallets until one scores (every finished run scores since run_score) ----------------
  const ranked1 = async (k: Kp) => {
    await connectAs(k);
    await C.chainBeginRun('ranked');
    run = null;
    adopt((await C.chainPickHero(0)).run);
    const n = await playOut();
    if (C.chainQueued()) await C.chainFlush();
    if ((await C.chainState())?.status === 3) await C.chainFinish('cost e2e');
    const p = await C.chainProfile();
    // every run must play and finish; they are reported as one check (how many it takes to score is the VRF's)
    rankedRuns.push([n > 0 && (await C.chainState())?.status === 0, `${k.publicKey.toBase58().slice(0, 6)}: ${n} fights, ${run!.wins} wins, best ${p?.bestScore}`]);
    return (p?.bestScore ?? 0) > 0;
  };
  const rankedRuns: [boolean, string][] = [];
  let RK: Kp | null = (await ranked1(A)) ? A : null;
  const extra: Kp[] = [];
  for (let i = 0; i < 3 && !RK; i++) {
    const k = Keypair.generate();
    await fund(k.publicKey, 1e9);
    extra.push(k);
    if (await ranked1(k)) RK = k;
  }
  check(`Ranked runs played and finished until one scored (${rankedRuns.length} of at most 4)`, rankedRuns.every((r) => r[0]), rankedRuns.map((r) => r[1]).join(' · '));
  const ranked = !!RK;
  if (!ranked) check('a Ranked run scored (needed for the claim checks)', false, '4 runs, none scored');

  // ---------------- season end ----------------
  const B = Keypair.generate(), X = Keypair.generate(), stranger = Keypair.generate();
  for (const k of [B, X, stranger]) await fund(k.publicKey, 1e9);
  await send([B], [initPlayerIx(cur, B.publicKey)]);
  check('close_player during the season is refused', !!(await fails(() => send([stranger], [closeIx(cur, stranger.publicKey, B.publicKey)]))));
  // the admin ends the season now (end_season; an earlier end_ts through set_season_end needs the Config's notice)
  await LC.send([LC.ix.end(admin.publicKey, cur.id)], [admin]);
  await sleep(2000);
  {
    const e = await fails(() => send([X], [initPlayerIx(cur, X.publicKey)]));
    check('init_player for an ended season is refused (SeasonOver)', /SeasonOver|0x17|custom program error/.test(e) && !(await exists(playerOf(cur, X.publicKey))), e.slice(0, 100));
  }
  await send([admin], [mk('close_season', [u32(cur.id)], [Rd(admin.publicKey, true), Rd(cur.season), W(cur.rank)])]);
  let proof: { rank: number; reward: number; proof: Buffer } | null = null;
  if (ranked) {
    await send([admin], [mk('issue_proof', [u32(cur.id)], [Rd(admin.publicKey, true), W(cur.rank), W(playerOf(cur, RK!.publicKey))])]);
    const d = (await c.getAccountInfo(playerOf(cur, RK!.publicKey)))!.data;
    proof = { rank: d[PL.claimRank], reward: d.readUInt32LE(PL.claimReward), proof: Buffer.from(d.subarray(PL.claimProof, PL.claimProof + 128)) };
    check('issue_proof: the player has their rank, reward and proof', d[PL.claimReady] === 1, `rank ${proof.rank}, reward ${proof.reward}`);
  }
  check('close_player before finalize_player is refused (not FINAL)', !!(await fails(() => send([stranger], [closeIx(cur, stranger.publicKey, A.publicKey)]))));
  for (const o of [A.publicKey, B.publicKey, ...extra.map((k) => k.publicKey)]) await send([admin], [mk('finalize_player', [u32(cur.id)], [W(admin.publicKey, true), Rd(cur.season), W(playerOf(cur, o)), W(secretOf(cur, o)), W(buildsOf(cur, o)), ...commitTail()])]);
  await send([admin], [mk('publish_root', [u32(cur.id)], [W(admin.publicKey, true), W(cur.rank), ...commitTail()])]);
  for (const rules of [0, 1]) {
    const k = pda(Buffer.from('runs'), u32(cur.id), u16(rules));
    await send([admin], [mk('clear_runs', [u32(cur.id), u16(rules)], [W(admin.publicKey, true), Rd(cur.season), W(k), ...commitTail()])]);
    check(`clear_runs: the ${rules ? 'Sprint' : 'Classic'} index is empty after the season`, !(await c.getAccountInfo(k))!.data.subarray(8 + 20).some(Boolean));
  }
  check('finalize_player: the season accounts are FINAL', (await c.getAccountInfo(playerOf(cur, A.publicKey)))!.data[PL.status] === 4 && (await c.getAccountInfo(playerOf(cur, B.publicKey)))!.data[PL.status] === 4);
  const receipt = pda(Buffer.from('claim'), u32(cur.id), (RK ?? A).publicKey.toBuffer()), wallet = pda(Buffer.from('wallet'), (RK ?? A).publicKey.toBuffer());
  const claim = (reward: number) => send([RK!], [mk('claim_reward', [u32(cur.id), u8(proof!.rank), u32(reward), proof!.proof], [W(RK!.publicKey, true), Rd(cur.rank), W(receipt), W(wallet), sys])]);
  if (proof) {
    check('claim: a forged reward is refused', !!(await fails(() => claim(proof!.reward + 1))));
    check('claim: the reward is claimed with the proof', !(await fails(() => claim(proof!.reward))));
    check('claim: a second claim is refused', !!(await fails(() => claim(proof!.reward))));
  }

  // ---------------- close_player: a stranger sweeps wallet B; everything goes to B ----------------
  {
    const pb = (await c.getAccountInfo(playerOf(cur, B.publicKey)))!.lamports, sb = (await c.getAccountInfo(secretOf(cur, B.publicKey)))!.lamports, bb = (await c.getAccountInfo(buildsOf(cur, B.publicKey)))!.lamports;
    const [b0, s0] = [await bal(B.publicKey), await bal(stranger.publicKey)];
    await send([stranger], [closeIx(cur, stranger.publicKey, B.publicKey)]);
    const [b1, s1] = [await bal(B.publicKey), await bal(stranger.publicKey)];
    check('close_player (by anyone): everything the three accounts held goes back to their owner', b1 - b0 === pb + sb + bb, `+${b1 - b0} (${sol(pb + sb + bb)} SOL)`);
    check('close_player: the sender pays only the fee, gets nothing', s0 - s1 === SC.SIG_FEE);
    check('close_player: all three accounts are gone', !(await exists(buildsOf(cur, B.publicKey))) && !(await exists(playerOf(cur, B.publicKey))) && !(await exists(secretOf(cur, B.publicKey))));
    check('close_player again is refused (nothing left to close)', !!(await fails(() => send([stranger], [closeIx(cur, stranger.publicKey, B.publicKey)]))));
    check('the closed season account cannot be made again (season over)', !!(await fails(() => send([B], [initPlayerIx(cur, B.publicKey)]))));
    const evil = Keypair.generate();
    await fund(evil.publicKey, 1e8);
    const wrong = mk('close_player', [u32(cur.id)], [Rd(stranger.publicKey, true), W(evil.publicKey), W(playerOf(cur, A.publicKey)), W(secretOf(cur, A.publicKey)), W(buildsOf(cur, A.publicKey))]);
    check('close_player cannot send a wallet\'s rent anywhere else (the seeds name the owner)', !!(await fails(() => send([stranger], [wrong]))) && (await exists(playerOf(cur, A.publicKey))));
  }
  if (proof) check('claim: the receipt and the wallet stay (the claim never needed the season account)', (await exists(receipt)) && (await exists(wallet)));

  // ---------------- the next season: connecting closes the ended season's accounts in the same approval ----------------
  const old = cur;
  await connectAs(A);
  const keep = { burner: ls['arena.chain.burner'], slices: ls['arena.chain.slices'] };
  cur = await makeSeason();
  cfgNow = { mode: 'local', rpc, program: PROGRAM_ID };
  {
    const pa = (await c.getAccountInfo(playerOf(old, A.publicKey)))!.lamports, sa = (await c.getAccountInfo(secretOf(old, A.publicKey)))!.lamports, ba = (await c.getAccountInfo(buildsOf(old, A.publicKey)))!.lamports;
    const b0 = await bal(A.publicKey);
    // the page finds the new season and reloads; then it connects as after a reload
    const again = new Promise<'reload'>((ok) => { reloaded = () => ok('reload'); });
    check('new season: the browser starts over (one reload)', (await Promise.race([C.chainConnect(), again])) === 'reload');
    await C.chainConnect();
    const b1 = await bal(A.publicKey);
    const cost = C.chainLastSetupCost()!;
    const refund = -(cost.lines.find((l) => l.back === 'refund')?.lamports ?? 0);
    check('new season: the browser reset kept the burner wallet (its SOL) and dropped the old marks (Tower storage mark)', ls['arena.chain.burner'] === keep.burner && !!keep.slices && ls['arena.chain.slices'] === undefined);
    check('new season: the ended season\'s accounts were closed in the setup transaction', !(await exists(playerOf(old, A.publicKey))) && !(await exists(secretOf(old, A.publicKey))) && (await exists(playerOf(cur, A.publicKey))));
    check('new season: the price counted their lamports back', refund === pa + sa + ba, `${refund} vs ${pa + sa + ba}`);
    check('new season: the wallet paid exactly the priced setup less the refund', b0 - b1 === cost.total, `paid ${b0 - b1} (${sol(b0 - b1)} SOL), priced ${cost.total}`);
  }
} catch (e) {
  check('cost e2e', false, String((e as Error).stack ?? e).slice(0, 700));
}
stop = true;
await responder;
const bad = checks.filter((x) => !x[1]).length;
console.log(`\n${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
