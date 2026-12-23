// mochi-game (sim v22) on devnet + the MagicBlock TEE, end to end, with the REAL VRF oracle:
//   admin (the Game Admin named by the Config): create_season (+ committed season secret), season secret, ranking,
//          the 2 run indexes, monument, Tower board → `delegate` kinds 2/4/6/9/12 → TEE: `set_permission` kinds 2 (no members),
//          4/6/9/12 (public) → set_season_secret → schedule_season → activate_season (season lifecycle,
//          docs/design/SEASON-ADMIN.md; one season runs at a time: a running one is ended only with --take-over)
//   player: the UI's own client (src/web/features/chain/chain.ts, burner wallet = owner + session key): init + `delegate` kinds
//          0/1/11, `set_permission` kinds 0/1/11, runs with every random action through request + VRF callback
//   privacy: who can read Player / RunSecret / SeasonSecret (private) and Builds / RunIndex / Ranking (public) on the TEE;
//          post-round disclosure (owner 2026-12-04): mid-run, nothing of the run is readable by a stranger (accounts,
//          transactions, logs); after finish_run the board row (name, score, wins, losses, final build) is public;
//          the last fight replays from the private Player while the run lasts, and is gone after finish_run
//   season end: end_season (the admin, now) → close_season → issue_proof (read privately) → finalize_player / publish_root /
//          clear_runs (commit + undelegate) → accounts back on Solana, scrubbed → claim_reward (forged / real / twice)
// Keys: admin = the Game Admin, WSL ~/.config/solana/mochi-game-admin.json (ADMIN_KEY=<file>); never the upgrade
// authority. The Config must exist (made once by the upgrade authority, init_config: not by this script). Throwaway
// keys are SAVED to DEVNET_KEYS before any SOL moves.
//   DEVNET_KEYS=<file> npx tsx onchain/scripts/devnet-e2e.mts [--take-over]       → full test, result in
//                                                                    onchain/docs/devnet-e2e.json
//   DEVNET_KEYS=<file> npx tsx onchain/scripts/devnet-e2e.mts --ui [--take-over]  → only a 30-day season for the UI
//                                                                    (writes src/web/public/chain.json)
// --take-over: END the running season (the UI's) so this one can start; without it the script stops before any SOL
// moves when a season runs.
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { pacedFetch } from './paced-fetch.mjs';
import { lifecycle, STATE } from './season-lifecycle.mjs';

const UI = process.argv.includes('--ui');
const BASE = 'https://api.devnet.solana.com', TEE = 'https://devnet-tee.magicblock.app';
/** every call of this script to the public devnet RPC, the game client's too: 3 a second (it refuses a busy IP) */
const basePaced = pacedFetch(3);
const VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo');
// PROGRAM_ID=<id>: another deployment of mochi-game (e.g. a test program); default the devnet program in Anchor.toml
const PROGRAM = new PublicKey(process.env.PROGRAM_ID ?? '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r');
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const PERMISSION_PROGRAM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const MAGIC_VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
const MAGIC_CONTEXT = new PublicKey('MagicContext1111111111111111111111111111111');
const ADMIN_KEY = process.env.ADMIN_KEY ?? '\\\\wsl.localhost\\Ubuntu-26.04\\home\\user\\.config\\solana\\mochi-game-admin.json';
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(ADMIN_KEY, 'utf8'))));
const KEYS = process.env.DEVNET_KEYS;
if (!KEYS) throw new Error('set DEVNET_KEYS=<file> (throwaway test keys are kept there)');
const saved = fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS, 'utf8')) : {};
const kp = (x?: number[]) => (x ? Keypair.fromSecretKey(Uint8Array.from(x)) : Keypair.generate());
const burner = kp(UI ? undefined : saved.burner), stranger = kp(saved.stranger);
const seasonSecret = crypto.randomBytes(32);
// the season lifecycle: the next id from the Config; a running season stays unless --take-over
const TAKE_OVER = process.argv.includes('--take-over');
const LC = lifecycle(new Connection(BASE, { commitment: 'confirmed', fetch: basePaced }), PROGRAM);
const cfg0 = await LC.readConfig();
if (!cfg0) throw new Error('no Config on this program: the upgrade authority makes it once (init_config), then run this again');
if (!cfg0.admin.equals(admin.publicKey)) throw new Error(`ADMIN_KEY is not the Config's Game Admin (${cfg0.admin.toBase58()})`);
const running = cfg0.current ? await LC.readSeason(cfg0.current) : null;
const CURRENT = running && (running.state === STATE.ACTIVE || running.state === STATE.PAUSED) ? cfg0.current : 0;
if (CURRENT && !TAKE_OVER) throw new Error(`season ${CURRENT} is running: pass --take-over to END it for this test's season`);
const SEASON = cfg0.count + 1;
fs.writeFileSync(KEYS, JSON.stringify({ ...saved, ...(UI ? {} : { burner: [...burner.secretKey] }), stranger: [...stranger.secretKey], [`season_${SEASON}`]: seasonSecret.toString('hex') }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (...x: (Buffer | Uint8Array | string)[]) => crypto.createHash('sha256').update(Buffer.concat(x.map((y) => Buffer.from(y)))).digest();
const disc = (n: string) => sha('global:' + n).subarray(0, 8);
const u8 = (n: number) => Buffer.from([n]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const pdaOf = (seeds: (Buffer | Uint8Array)[], p = PROGRAM) => PublicKey.findProgramAddressSync(seeds, p)[0];
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const mk = (name: string, data: Buffer[], keys: Meta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
const sys = R(SystemProgram.programId);
const now = () => Math.floor(Date.now() / 1000);

const seasonPda = pdaOf([Buffer.from('season'), u32(SEASON)]);
const ssPda = pdaOf([Buffer.from('season_secret'), u32(SEASON)]);
const rankPda = pdaOf([Buffer.from('ranking'), u32(SEASON)]);
const runsPda = pdaOf([Buffer.from('runs'), u32(SEASON), u16(0)]), runsSprintPda = pdaOf([Buffer.from('runs'), u32(SEASON), u16(1)]);
const buildsPda = pdaOf([Buffer.from('builds'), u32(SEASON), burner.publicKey.toBuffer()]);
const playerPda = pdaOf([Buffer.from('player'), u32(SEASON), burner.publicKey.toBuffer()]);
const secretPda = pdaOf([Buffer.from('secret'), u32(SEASON), burner.publicKey.toBuffer()]);
const monPda = pdaOf([Buffer.from('monument'), u32(SEASON)]);
const boardPda = pdaOf([Buffer.from('tboard'), u32(SEASON)]);
const configPda = LC.config;
const profilePda = pdaOf([Buffer.from('profile'), burner.publicKey.toBuffer()]);
const K = { PLAYER: 0, SECRET: 1, SEASON_SECRET: 2, RANKING: 4, PROFILE: 5, MONUMENT: 6, BOARD: 9, RUNS: 12 };
const kindArgs = (k: number, rules = 0) => [u8(k), u32(SEASON), u16(rules)];
// the season secret's delegation and permission name the Season and the Config (only the Game Admin or the TEE
// Operator, while it is set up); the Config sits after the validator, before the accounts #[delegate] appends
// (lib.rs test delegate_account_order)
const delegateIx = (payer: PublicKey, kind: number, acc: PublicKey, seasonAcc?: PublicKey, rules = 0) => mk('delegate', kindArgs(kind, rules), [
  R(payer, true), R(seasonAcc ?? PROGRAM),
  W(pdaOf([Buffer.from('buffer'), acc.toBuffer()])), W(pdaOf([Buffer.from('delegation'), acc.toBuffer()], DLP)), W(pdaOf([Buffer.from('delegation-metadata'), acc.toBuffer()], DLP)),
  W(acc), R(VALIDATOR), R(seasonAcc ? configPda : PROGRAM), R(PROGRAM), R(DLP), sys,
]);
const permissionIx = (payer: PublicKey, kind: number, acc: PublicKey, seasonAcc?: PublicKey, rules = 0) => mk('set_permission', kindArgs(kind, rules), [
  W(payer, true), R(seasonAcc ?? PROGRAM), W(acc), W(pdaOf([Buffer.from('permission:'), acc.toBuffer()], PERMISSION_PROGRAM)), R(PERMISSION_PROGRAM), W(MAGIC_VAULT), R(MAGIC_PROGRAM),
  R(seasonAcc ? configPda : PROGRAM),
]);
const commitTail = () => [R(MAGIC_PROGRAM), W(MAGIC_CONTEXT)];

async function token(k: Keypair): Promise<string> {
  const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${k.publicKey.toBase58()}`)).json();
  const sig = ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), k.secretKey.subarray(0, 32));
  const r = await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: k.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(sig) }) });
  const j = await r.json();
  if (r.status !== 200 || !j.token) throw new Error('TEE auth ' + JSON.stringify(j));
  return j.token;
}
const conn = (u: string) => new Connection(u, { commitment: 'confirmed', ...(u === BASE ? { fetch: basePaced } : {}) });
const lat: Record<string, number[]> = {};
async function send(c: Connection, signers: Keypair[], ixs: TransactionInstruction[], label: string): Promise<string> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(...signers);
  const t0 = performance.now();
  // the public devnet RPC rate-limits (429): retry the send / status calls instead of failing the step
  const retry = async <T,>(f: () => Promise<T>): Promise<T> => { for (let k = 0; ; k++) { try { return await f(); } catch (e) { if (k >= 8 || !/429|Too Many/.test(String(e))) throw e; await sleep(2000 * (k + 1)); } } };
  const sig = await retry(() => c.sendRawTransaction(tx.serialize(), { skipPreflight: true }));
  for (let i = 0; i < 400; i++) {
    const st = (await retry(() => c.getSignatureStatuses([sig]))).value[0];
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
      (lat[label] ??= []).push(performance.now() - t0);
      if (st.err) {
        const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
        throw new Error(`${label} failed ${JSON.stringify(st.err)} ${(t?.meta?.logMessages ?? []).filter((l) => /Error|error|failed|rejected/.test(l)).slice(-3).join(' | ')}`);
      }
      return sig;
    }
    await sleep(150);
  }
  throw new Error('timeout ' + label);
}
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 120_000, every = 2000): Promise<T> {
  const end = Date.now() + ms;
  let last = '';
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = String((e as Error).message).slice(0, 200); }
    if (Date.now() > end) throw new Error('timeout' + (last ? ': ' + last : ''));
    await sleep(every);
  }
}
const results: { name: string; ok: boolean; ms: number; detail: unknown }[] = [];
async function step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  const t0 = performance.now();
  try {
    const d = await fn();
    results.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail: d });
    console.log(`OK   ${String(Math.round(performance.now() - t0)).padStart(6)}ms  ${name}  ${typeof d === 'string' ? d : JSON.stringify(d) ?? ''}`);
    return d;
  } catch (e) {
    const m = String((e as Error).message ?? e).split('\n').slice(0, 2).join(' | ').slice(0, 400);
    results.push({ name, ok: false, ms: Math.round(performance.now() - t0), detail: m });
    console.log(`FAIL ${String(Math.round(performance.now() - t0)).padStart(6)}ms  ${name}  ${m}`);
    return undefined;
  }
}
const fails = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return String((e as Error).message).slice(0, 200) || 'error'; } };

// ---------- build every admin instruction BEFORE any SOL moves ----------
const start = now() - 600, end = now() + (UI ? 30 * 86400 : 3600);
const A = admin.publicKey;
const adminIxs = {
  season: LC.ix.create(A, SEASON, start, end, sha(seasonSecret)),
  ss: LC.ix.initSecretAccount(A, SEASON),
  ranking: LC.ix.initRanking(A, SEASON),
  runs: LC.ix.initRuns(A, SEASON, 0),
  runsSprint: LC.ix.initRuns(A, SEASON, 1),
  monument: LC.ix.initMonument(A, SEASON),
  board: LC.ix.initBoard(A, SEASON),
  delegates: [delegateIx(A, K.SEASON_SECRET, ssPda, seasonPda), delegateIx(A, K.RUNS, runsPda, undefined, 0), delegateIx(A, K.RUNS, runsSprintPda, undefined, 1), delegateIx(A, K.RANKING, rankPda), delegateIx(A, K.MONUMENT, monPda), delegateIx(A, K.BOARD, boardPda)],
  perms: [permissionIx(A, K.SEASON_SECRET, ssPda, seasonPda), permissionIx(A, K.RUNS, runsPda, undefined, 0), permissionIx(A, K.RUNS, runsSprintPda, undefined, 1), permissionIx(A, K.RANKING, rankPda), permissionIx(A, K.MONUMENT, monPda), permissionIx(A, K.BOARD, boardPda)],
  setSecret: LC.ix.setSecret(A, SEASON, seasonSecret),
  schedule: LC.ix.schedule(A, SEASON),
  endCurrent: CURRENT ? LC.ix.end(A, CURRENT) : null,
  activate: LC.ix.activate(A, SEASON, cfg0.current),
};
const base = conn(BASE);
const tee = { admin: conn(`${TEE}?token=${await token(admin)}`), stranger: conn(`${TEE}?token=${await token(stranger)}`), owner: conn(`${TEE}?token=${await token(burner)}`) };
console.log('program', PROGRAM.toBase58(), 'season', SEASON, 'admin', admin.publicKey.toBase58(), 'balance', (await base.getBalance(admin.publicKey)) / LAMPORTS_PER_SOL);

// ---------- admin setup ----------
await step('admin: create_season (Draft, + season secret commitment), season secret, ranking, run indexes, monument, Tower board on Solana', async () => {
  await send(base, [admin], [adminIxs.season, adminIxs.ss], 'init');
  await send(base, [admin], [adminIxs.ranking, adminIxs.runs, adminIxs.runsSprint, adminIxs.monument, adminIxs.board], 'init');
  return 'ok';
});
await step('admin: `delegate` kinds 2 (season secret), 12 (run indexes), 4 (ranking), 6 (monument), 9 (Tower board) → TEE', async () => {
  await send(base, [admin], adminIxs.delegates.slice(0, 3), 'delegate');
  await send(base, [admin], adminIxs.delegates.slice(3), 'delegate');
  return 'ok';
});
await step('admin: `set_permission` kind 2 (no members), 4/6/9/12 (public) on the TEE + set_season_secret', () => waitFor(async () => {
  await send(tee.admin, [admin], adminIxs.perms.slice(0, 3), 'permission');
  await send(tee.admin, [admin], adminIxs.perms.slice(3), 'permission');
  await send(tee.admin, [admin], [adminIxs.setSecret], 'season_secret');
  return 'ok';
}, 180_000, 4000));
await step(`admin: schedule_season → ${CURRENT ? `end_season ${CURRENT} (--take-over) → ` : ''}activate_season (Config: current ${SEASON})`, async () => {
  await send(base, [admin], [adminIxs.schedule], 'lifecycle');
  if (adminIxs.endCurrent) await send(base, [admin], [adminIxs.endCurrent], 'lifecycle');
  await send(base, [admin], [adminIxs.activate], 'lifecycle');
  const cfg = await LC.readConfig();
  if (cfg?.current !== SEASON) throw new Error('Config.current ' + cfg?.current);
  return 'active';
});
if (UI) {
  const cfgPath = new URL('../../src/web/public/chain.json', import.meta.url);
  fs.writeFileSync(cfgPath, JSON.stringify({ mode: 'tee', rpc: BASE, tee: TEE, validator: VALIDATOR.toBase58(), program: PROGRAM.toBase58() }, null, 2) + '\n');
  console.log('UI network → src/web/public/chain.json; season', SEASON, '(the Config names it) until', new Date(end * 1000).toISOString());
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

// ---------- the player: the UI's chain client, burner wallet, devnet + TEE ----------
const store = new Map<string, string>([['arena.chain.burner', JSON.stringify([...burner.secretKey])]]);
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
const realFetch = globalThis.fetch;
const uiCfg = { mode: 'tee', rpc: BASE, tee: TEE, validator: VALIDATOR.toBase58(), program: PROGRAM.toBase58() };
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain.json') ? Promise.resolve(new Response(JSON.stringify(uiCfg))) : String(u).startsWith(BASE) ? basePaced(u, o) : realFetch(u, o));
const C = await import('../../src/web/features/chain/chain');
const Rn = await import('../../src/web/features/chain/runChain');
// the run's deterministic actions go to the chain queue as in the browser (ui.ts wires it in chain mode since 184aa50)
Rn.setChainQueue(C.chainQueue);
const T = await import('../../src/web/features/chain/townChain');
const TW = await import('../../src/web/features/chain/towerChain');
const CB = await import('../../src/web/features/chain/boardChain');
const { simulate } = await import('../../src/sim/combat');
type RS = import('../../src/sim/run').RunState;

await step('fund the burner owner (0.15 devnet SOL: season account + Profile rent)', async () => {
  const have = await base.getBalance(burner.publicKey);
  if (have < 0.12 * LAMPORTS_PER_SOL) await send(base, [admin], [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: burner.publicKey, lamports: 0.15 * LAMPORTS_PER_SOL - have })], 'fund');
  return burner.publicKey.toBase58();
});
/** the leaderboard name: the wallet's claimed "name#TAG", set with finish_run, copied to the board row if the run makes it */
const nmBase = `devnet ${Math.random().toString(36).slice(2, 6)} ไทย`;
let nm = nmBase;
const connected = await step('player: connect = init_player + init_profile + `delegate` kinds 0/1/5/11 (Solana), `set_permission` kinds 0/1/5/11 (TEE)', async () => {
  const st = await C.chainConnect();
  if (st.status !== 0) throw new Error('status ' + st.status);
  return 'status idle';
});
await step('name: claim_name gives the wallet "name#TAG" (unique, on Solana); a taken name#tag is refused', async () => {
  nm = (await C.chainMyName()) ?? (await C.chainClaimName(nmBase));
  if (!/#[0-9A-F]{4}$/.test(nm)) throw new Error(nm);
  const again = await fails(() => C.chainClaimName(nmBase));
  if (!again) throw new Error('a second claim for the same wallet was ACCEPTED');
  return nm;
});
const PL = { claimReward: 8 + 5 * 8 + 5 * 32 + 7 * 4, claimRank: 0, claimProof: 0, bestScore: 8 + 5 * 8 + 5 * 32 + 4 * 4, status: 8 + 253 };
PL.claimRank = 8 + 5 * 8 + 5 * 32 + 11 * 4 + 4 * 2 + 7;
PL.claimProof = 8 + 268 + 184 + 93 + 93 + 1323;
const readPlayer = async (c: Connection) => { const a = await c.getAccountInfo(playerPda); return a ? Buffer.from(a.data) : null; };
const runStats: unknown[] = [];
let lastRun: RS | null = null;

// ---------- the town (lasting Profile) ----------
if (connected) {
  await step('town: the new Profile reads as a fresh town (starters, 30 wood, 1 free run)', async () => {
    const v = await T.chainFarm();
    if (v.owned.length !== 4 || v.res.wood !== 30 || v.free !== 1 || v.stardust !== 0) throw new Error(JSON.stringify({ owned: v.owned, res: v.res, free: v.free }));
    return v;
  });
  await step('town: farm_act (no roll): send the knight to the lumber yard (first shift: fast)', async () => {
    const v = await T.chainFarmOps([{ op: 'send', b: 'lumber', hero: 'knight' }]);
    if (v.jobs.lumber[0]?.hero !== 'knight' || !v.jobs.lumber[0].fast) throw new Error(JSON.stringify(v.jobs));
    return 'working, fast shift';
  });
  await step('town: farm_act refuses a rolling op (collect needs the VRF request)', async () => {
    const e = await fails(() => send(tee.owner, [burner], [mk('farm_act', [u32(2), Buffer.from([2, 255])], [R(burner.publicKey, true), W(profilePda), R(seasonPda), W(monPda), R(configPda)])], 'act'));
    if (!e) throw new Error('ACCEPTED');
    return 'refused';
  });
  await sleep(40_000);
  await step('town: farm_request → VRF → farm_apply: collect the lumber yard (lucky finds rolled by the VRF)', async () => {
    const v = await T.chainFarmOps([{ op: 'collect' }]);
    if (v.res.wood <= 30) throw new Error('no wood collected: ' + JSON.stringify(v.res));
    return { wood: v.res.wood, stamps: v.stamps, findRolls: v.findRolls };
  });
  await step('town: pour 5 wood into the season monument (public total)', async () => {
    const v = await T.chainFarmOps([{ op: 'pour', res: 'wood', n: 5 }]);
    if (v.monument.mine !== 5) throw new Error(JSON.stringify(v.monument));
    return v.monument;
  });
  await step('town: a hatch with an empty machine is refused at request time (dry run)', async () => {
    const e = await fails(() => T.chainHatch(0));
    if (!e) throw new Error('ACCEPTED');
    return 'refused';
  });
}
let midRun: Record<string, unknown> | null = null;
const runNoOf = (p: Buffer) => p.readUInt32LE(8 + 208);
/** In the middle of a run (after its 2nd fight): what a stranger can see of it, and a page reload (reconnect). */
async function probeMidRun(): Promise<Record<string, unknown>> {
  const own = await readPlayer(tee.owner);
  const runNo = own ? runNoOf(own) : -1;
  const out: Record<string, unknown> = { runNo };
  out.strangerReadsPlayer = !!(await readPlayer(tee.stranger));
  out.strangerReadsSecret = !!(await tee.stranger.getAccountInfo(secretPda).catch(() => null));
  const rk = await tee.stranger.getAccountInfo(rankPda).catch(() => null);
  out.rankingReadable = !!rk;
  out.runOnBoard = !!rk && CB.decodeRanking(new Uint8Array(rk.data)).some((x) => x.player.equals(burner.publicKey));
  const lf = await C.chainReadLastFight().catch(() => null);
  out.lastFightForOwner = lf ? `day ${lf.day}, replays ${(simulate(lf.build, lf.opp, lf.seed, lf.day).winner === 0) === lf.won ? 'the same' : 'DIFFERENTLY'}` : 'none';
  // transactions: the run's act / fight txs touch the Player; a stranger must get neither its data nor its logs
  const leaks: string[] = [];
  let seen = 0, listed = 0;
  for (const addr of [playerPda, runsPda, buildsPda, rankPda]) {
    const sigs = await tee.stranger.getSignaturesForAddress(addr, { limit: 25 }).catch((e) => { leaks.push(`list ${String(e).slice(0, 60)}`); return []; });
    listed += sigs.length;
    for (const sg of sigs) {
      const t = await tee.stranger.getTransaction(sg.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
      if (!t) continue;
      seen++;
      const keys = t.transaction.message.staticAccountKeys.map((k) => k.toBase58());
      if (!keys.includes(playerPda.toBase58())) continue;
      const data = t.transaction.message.compiledInstructions.some((ix) => ix.data.length > 0);
      const logs = (t.meta?.logMessages ?? []).length > 0;
      if (data || logs) leaks.push(`${sg.signature.slice(0, 8)}: ${data ? 'ix data' : ''}${logs ? ' logs' : ''}`);
    }
  }
  out.txListedToStranger = listed;
  out.txReadableByStranger = seen;
  out.txLeaks = leaks;
  // a page reload: connect again from the stored session; the run must come back as it is
  const st = await C.chainConnect();
  const back = st.run ? C.runOf(st.run, 'ui') : null;
  out.resumed = back ? `day ${back.day}, gold ${back.gold}, hp ${back.hp}, skills ${back.skills.map((k) => k.id).join(',')}` : 'no run';
  return out;
}
async function playRun(): Promise<{ fights: number; replayOk: number; rolls: number; wins: number; day: number; phase: string; vrfMs: number }> {
  let run: RS | null = null;
  const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: [], rating: 1000 }); };
  const t0 = Date.now();
  const begun = await C.chainBeginRun();
  const vrfMs = Date.now() - t0;
  adopt((await C.chainPickHero(0)).run);
  let fights = 0, replayOk = 0, rolls = 0;
  for (let s = 0; s < 80 && run && (run as RS).phase !== 'won' && (run as RS).phase !== 'dead'; s++) {
    const r = run as RS;
    if (r.phase === 'relic') { if (s % 3 === 0 && (r.relicRolls ?? 0) < 1) { adopt((await C.chainRoll(12)).run); rolls++; } else { Rn.pickRelic(r, 0); await C.chainFlush(); } continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, s % 3)).run); rolls++; continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); rolls++; continue; }
    for (let i = 0; i < 5; i++) if (r.shop[i] && !Rn.buy(r, i)) break;
    if (C.chainQueued()) await C.chainFlush();
    if (r.day >= 2 && r.gold >= 1 && s % 3 === 0) { adopt((await C.chainRoll(3)).run); rolls++; }
    const build = Rn.toBuild(run!), day = (run as RS).day;
    const f = await C.chainFight();
    fights++;
    const res = simulate(build, f.opp, f.seed, day);
    if ((res.winner === 0) === f.won && f.day === day) replayOk++;
    adopt(f.run);
    // mid-run (after the 2nd fight, run still going): the disclosure probes and a reconnect
    if (fights === 2 && (run as RS).phase !== 'won' && (run as RS).phase !== 'dead') midRun = await probeMidRun();
  }
  if ((await C.chainState())?.status === 3) await C.chainFinish(nm);
  if (!begun.choices?.length) throw new Error('no hero choices');
  lastRun = run;
  return { fights, replayOk, rolls, wins: (run as unknown as RS).wins, day: (run as unknown as RS).day, phase: (run as unknown as RS).phase, vrfMs };
}
if (connected) {
  for (let i = 1; i <= 1; i++) {
    const st = await step(`player: run ${i} on the TEE (real VRF for the run + every random action and fight; costs the free run)`, async () => {
      // player cost: what a run's transactions (TEE fees, VRF requests) take from the paying key, on the TEE and on Solana
      const bal0 = [await base.getBalance(burner.publicKey), await tee.owner.getBalance(burner.publicKey).catch(() => -1)];
      const s = await playRun();
      if (s.replayOk !== s.fights) throw new Error(`replay mismatch ${s.replayOk}/${s.fights}`);
      const bal1 = [await base.getBalance(burner.publicKey), await tee.owner.getBalance(burner.publicKey).catch(() => -1)];
      return { ...s, lamportsSpentSolana: bal0[0] - bal1[0], lamportsSpentTee: bal0[1] < 0 || bal1[1] < 0 ? 'unreadable' : bal0[1] - bal1[1] };
    });
    runStats.push(st);
    const p = await readPlayer(tee.owner);
    if (!st || (p && p.readUInt32LE(PL.bestScore) > 0)) break; // ranked (every finished run scores > 0): enough for the season end
  }
  await step('town: the run paid into the Profile (stardust; eggs at 3 / 10 wins; the free run spent)', async () => {
    const v = await T.chainFarm();
    const wins = (runStats[0] as { wins?: number } | undefined)?.wins ?? 0;
    const wantEggs = (wins >= 3 ? 1 : 0) + (wins >= 10 ? 1 : 0);
    if (v.stardust <= 0 || v.free !== 0 || v.eggs.length !== wantEggs) throw new Error(JSON.stringify({ stardust: v.stardust, free: v.free, eggs: v.eggs, wins }));
    return { wins, stardust: v.stardust, eggs: v.eggs.map((e) => e.kind), tickets: v.tickets };
  });
  await step('disclosure mid-run: a stranger reads neither the run (Player, RunSecret) nor its txs, and the board does not hold it yet', async () => {
    const m = midRun as Record<string, unknown> | null;
    if (!m) throw new Error('the run ended before its 2nd fight (no probe)');
    if (m.strangerReadsPlayer || m.strangerReadsSecret || m.runOnBoard || (m.txLeaks as string[]).length) throw new Error('LEAK ' + JSON.stringify(m));
    return m;
  });
  await step('last-fight replay mid-run: the owner reads it from the Player and it replays to the same result', async () => {
    const m = midRun as Record<string, unknown> | null;
    if (!m || !String(m.lastFightForOwner).includes('the same')) throw new Error(JSON.stringify(m?.lastFightForOwner));
    return m.lastFightForOwner;
  });
  await step('no lasting replay: the last fight is gone once the run is finished', async () => {
    const lf = await C.chainReadLastFight();
    if (lf) throw new Error(`still there: day ${lf.day}`);
    return 'gone';
  });
  await step('resume after reload: reconnecting mid-run gives the same run back', async () => {
    const m = midRun as Record<string, unknown> | null;
    if (!m || !String(m.resumed).startsWith('day')) throw new Error(JSON.stringify(m?.resumed));
    return m.resumed;
  });
  await step('duplicate tx: the same signed set_name sent twice runs once (same signature / refused)', async () => {
    const nameIx = mk('set_name', [], [R(burner.publicKey, true), W(playerPda), R(pdaOf([Buffer.from('pname'), burner.publicKey.toBuffer()]))]);
    const tx = new Transaction().add(nameIx);
    tx.feePayer = burner.publicKey;
    tx.recentBlockhash = (await tee.owner.getLatestBlockhash('confirmed')).blockhash;
    tx.sign(burner);
    const raw = tx.serialize();
    const a = await tee.owner.sendRawTransaction(raw, { skipPreflight: true });
    const b = await tee.owner.sendRawTransaction(raw, { skipPreflight: true }).catch((e) => 'refused: ' + String(e).slice(0, 80));
    await waitFor(async () => (await tee.owner.getSignatureStatuses([a])).value[0]?.confirmationStatus, 60_000, 1000);
    if (b !== a && !String(b).startsWith('refused')) throw new Error(`a second signature ${b}`);
    return { first: a.slice(0, 10), second: String(b).slice(0, 40) };
  });
  await step('the name waits in the private Player (a stranger cannot read it there)', async () => {
    if (await readPlayer(tee.stranger)) throw new Error('stranger reads the Player');
    return 'private until a finished run makes the board';
  });
  await step('live public board, read by a STRANGER: name, score, wins, losses and the final build of the finished run', async () => {
    const a = await tee.stranger.getAccountInfo(rankPda);
    if (!a) throw new Error('the ranking is not readable');
    const row = CB.decodeRanking(new Uint8Array(a.data)).find((x) => x.player.equals(burner.publicKey));
    const want = runStats[0] as { wins: number } | undefined;
    // lib.rs run_score: the server's order (wins, then fewer losses, then the earlier end day); every run scores
    const score = lastRun ? lastRun.wins * 10_000 + (100 - lastRun.losses) * 100 + (100 - lastRun.day) : 0;
    if (row && row.score !== score) throw new Error(`board score ${row.score}, want ${score}`);
    const ids = (b: { skills: { id: string; v?: string }[] } | null | undefined) => JSON.stringify(b?.skills.map((k) => [k.id, k.v ?? '']) ?? null);
    if (!row || row.name !== nm || row.wins !== want?.wins || ids(row.build) !== ids(lastRun ? Rn.toBuild(lastRun) : null)) throw new Error(JSON.stringify({ row: row && { ...row, player: row.player.toBase58(), build: row.build?.skills.map((k) => k.id) }, want }));
    return { name: row.name, score: row.score, wins: row.wins, losses: row.losses, finalBuild: row.build?.skills.map((k) => k.id).join(',') };
  });
  await step('Scout: alone in the season, the next opponent is an AI (own runs are never met)', async () => {
    const sc = await CB.chainScout(1);
    if (sc) throw new Error(JSON.stringify(sc));
    return 'none';
  });
  await step('Seal: a 3+ win run puts its Seal straight into the stash (free); under 3 wins, none', async () => {
    const v = await TW.chainVault();
    const wins = (runStats[0] as { wins?: number } | undefined)?.wins ?? 0;
    const ok = wins >= 3 ? v.seals.length > 0 && v.tray.length === 0 : v.seals.length === 0 && v.tray.length === 0;
    if (!ok) throw new Error(JSON.stringify({ wins, stash: v.seals.length, tray: v.tray.length, mail: v.mail.length }));
    return { wins, stash: v.seals.length, tray: v.tray.length };
  });
  await step('retry: finish_run again on the archived run is refused', async () => {
    const e = await fails(() => C.chainFinish());
    if (!e) throw new Error('ACCEPTED');
    return e.slice(0, 80);
  });
  await step('town: no free run and no ticket → begin_run refused (NoRuns)', async () => {
    const v = await T.chainFarm();
    if (v.tickets > 0) return 'skipped: the run refunded a ticket';
    const e = await fails(() => C.chainBeginRun());
    if (!e) throw new Error('ACCEPTED');
    return 'refused';
  });
}

// ---------- privacy ----------
await step('privacy: owner reads its Player + Profile; everyone reads the Monument, Builds, run index and Ranking; RunSecret / SeasonSecret unreadable to owner, stranger, admin', async () => {
  const r: Record<string, Record<string, boolean>> = {};
  for (const [who, c] of Object.entries(tee)) {
    r[who] = {};
    for (const [n, k] of [['player', playerPda], ['runSecret', secretPda], ['seasonSecret', ssPda], ['builds', buildsPda], ['runs', runsPda], ['ranking', rankPda], ['profile', profilePda], ['monument', monPda]] as const) r[who][n] = !!(await c.getAccountInfo(k).catch(() => null));
  }
  const pub = ['monument', 'builds', 'runs', 'ranking'];
  const leak = Object.entries(r).flatMap(([who, x]) => Object.entries(x).filter(([n, v]) => v && !pub.includes(n) && !(who === 'owner' && (n === 'player' || n === 'profile'))).map(([n]) => `${who}:${n}`));
  if (!r.owner.player || !r.owner.profile) throw new Error('owner cannot read its player / profile');
  const shut = pub.filter((n) => !r.stranger[n]);
  if (shut.length) throw new Error('not public: ' + shut.join(', '));
  if (leak.length) throw new Error('LEAK ' + leak.join(', '));
  return r;
});
await step('privacy: a stranger cannot play on the player (signer check)', async () => {
  const e = await fails(() => send(tee.stranger, [stranger], [mk('set_session', [stranger.publicKey.toBuffer(), i64(now() + 3600)], [R(stranger.publicKey, true), W(playerPda)])], 'stranger'));
  if (!e) throw new Error('ACCEPTED');
  return 'refused';
});
await step('privacy: a stranger cannot work in the town (farm_act signer check)', async () => {
  const e = await fails(() => send(tee.stranger, [stranger], [mk('farm_act', [u32(3), Buffer.from([0, 1, 1])], [R(stranger.publicKey, true), W(profilePda), R(seasonPda), W(monPda), R(configPda)])], 'stranger'));
  if (!e) throw new Error('ACCEPTED');
  return 'refused';
});

// ---------- season end ----------
// the Game Admin ends the season now (an earlier end_ts through set_season_end needs the Config's 24 h notice)
await step('season end: end_season (the Game Admin, now)', () => send(base, [admin], [LC.ix.end(admin.publicKey, SEASON)], 'season_end'));
await step('season end: close_season on the TEE after the end (Merkle root)', () => waitFor(() => send(tee.admin, [admin], [mk('close_season', [u32(SEASON)], [R(admin.publicKey, true), R(seasonPda), W(rankPda)])], 'close'), 240_000, 4000));
let proof: { rank: number; reward: number; proof: number[][] } | null = null;
await step('season end: issue_proof → the player reads it privately (owner token)', async () => {
  const e = await fails(() => send(tee.admin, [admin], [mk('issue_proof', [u32(SEASON)], [R(admin.publicKey, true), W(rankPda), W(playerPda)])], 'proof'));
  if (e) { if (/6012|NotRanked/.test(e)) return 'not ranked (no run scored)'; throw new Error(e); }
  const p = await waitFor(async () => { const d = await readPlayer(tee.owner); return d && d[PL.claimRank - 1] === 1 ? d : null; }, 60_000, 1500);
  proof = { rank: p[PL.claimRank], reward: p.readUInt32LE(PL.claimReward), proof: Array.from({ length: 4 }, (_, k) => [...p.subarray(PL.claimProof + 32 * k, PL.claimProof + 32 * (k + 1))]) };
  if (await readPlayer(tee.stranger)) throw new Error('stranger can read the proof');
  return { rank: proof.rank, reward: proof.reward };
});
await step('season end: finalize_player (scrub, commit + undelegate Player + RunSecret + Builds)', () => send(tee.admin, [admin], [mk('finalize_player', [u32(SEASON)], [W(admin.publicKey, true), R(seasonPda), W(playerPda), W(secretPda), W(buildsPda), ...commitTail()])], 'finalize'));
await step('season end: publish_root (scrub ranking, commit + undelegate)', () => send(tee.admin, [admin], [mk('publish_root', [u32(SEASON)], [W(admin.publicKey, true), W(rankPda), ...commitTail()])], 'publish'));
for (const [rules, k] of [runsPda, runsSprintPda].entries()) await step(`season end: clear_runs ${rules} (empty the index, commit + undelegate)`, () => send(tee.admin, [admin], [mk('clear_runs', [u32(SEASON), u16(rules)], [W(admin.publicKey, true), R(seasonPda), W(k), ...commitTail()])], 'clear'));
await step('season end: Player, RunSecret, Builds, Ranking, run indexes back on Solana (owned by the program again)', async () => {
  for (const k of [playerPda, secretPda, buildsPda, rankPda, runsPda, runsSprintPda]) await waitFor(async () => (await base.getAccountInfo(k))?.owner.equals(PROGRAM), 240_000, 3000);
  return 'yes';
});
await step('season end: the Solana copies hold no secret (run secret, VRF, run state, proof, ranking entries, ghosts)', async () => {
  const p = (await base.getAccountInfo(playerPda))!.data, s = (await base.getAccountInfo(secretPda))!.data;
  const r = (await base.getAccountInfo(rankPda))!.data, index = (await base.getAccountInfo(runsPda))!.data, builds = (await base.getAccountInfo(buildsPda))!.data;
  const bad: string[] = [];
  if (s.subarray(8 + 24 + 32).some(Boolean)) bad.push('run secret / vrf');
  if (p.subarray(8 + 268, 8 + 268 + 184).some(Boolean)) bad.push('run state');
  if (p.subarray(PL.claimProof, PL.claimProof + 128).some(Boolean)) bad.push('proof');
  if (r.subarray(8 + 48).some(Boolean)) bad.push('ranking entries');
  if (index.subarray(8 + 20).some(Boolean) || builds.subarray(8 + 48).some(Boolean)) bad.push('ghosts');
  if (bad.length) throw new Error('SECRETS ON SOLANA: ' + bad.join(', '));
  return { playerStatus: p[PL.status], rankingClosed: r[8 + 9], published: r[8 + 10], root: Buffer.from(r.subarray(8 + 16, 8 + 48)).toString('hex').slice(0, 16) + '…' };
});
if (proof) {
  const pr = proof as { rank: number; reward: number; proof: number[][] };
  const claim = (reward: number) => send(base, [burner], [mk('claim_reward', [u32(SEASON), u8(pr.rank), u32(reward), Buffer.from(pr.proof.flat())], [
    W(burner.publicKey, true), R(rankPda), W(pdaOf([Buffer.from('claim'), u32(SEASON), burner.publicKey.toBuffer()])), W(pdaOf([Buffer.from('wallet'), burner.publicKey.toBuffer()])), sys,
  ])], 'claim');
  await step('claim: forged reward rejected', async () => { if (!(await fails(() => claim(pr.reward + 1)))) throw new Error('ACCEPTED'); return 'rejected'; });
  await step('claim: own proof accepted on Solana', async () => { await claim(pr.reward); return pr; });
  await step('claim: second claim rejected', async () => { if (!(await fails(() => claim(pr.reward)))) throw new Error('ACCEPTED'); return 'rejected'; });
}

// ---------- player cost: the ended season's accounts back to the player (close_player, anyone may send it) ----------
await step('season end: no season account for an ended season (init_player refused)', async () => {
  const late = Keypair.generate();
  await send(base, [admin], [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: late.publicKey, lamports: 0.06 * LAMPORTS_PER_SOL }), SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: stranger.publicKey, lamports: 0.005 * LAMPORTS_PER_SOL })], 'fund');
  const e = await fails(() => send(base, [late], [mk('init_player', [u32(SEASON)], [W(late.publicKey, true), W(pdaOf([Buffer.from('player'), u32(SEASON), late.publicKey.toBuffer()])), W(pdaOf([Buffer.from('secret'), u32(SEASON), late.publicKey.toBuffer()])), W(pdaOf([Buffer.from('builds'), u32(SEASON), late.publicKey.toBuffer()])), sys, R(seasonPda)])], 'init'));
  if (!e) throw new Error('ACCEPTED');
  return 'refused';
});
await step('player cost: close_player by a stranger returns everything the season accounts hold to the player', async () => {
  const [pl, sx, bl] = [(await base.getAccountInfo(playerPda))!.lamports, (await base.getAccountInfo(secretPda))!.lamports, (await base.getAccountInfo(buildsPda))!.lamports];
  const b0 = await base.getBalance(burner.publicKey);
  await send(base, [stranger], [mk('close_player', [u32(SEASON)], [R(stranger.publicKey, true), W(burner.publicKey), W(playerPda), W(secretPda), W(buildsPda)])], 'close');
  const back = (await base.getBalance(burner.publicKey)) - b0;
  if (back !== pl + sx + bl || (await base.getAccountInfo(playerPda)) || (await base.getAccountInfo(secretPda))) throw new Error(`back ${back}, held ${pl + sx + bl}`);
  return { lamportsBack: back };
});
await step('player cost: a second close_player is refused', async () => {
  if (!(await fails(() => send(base, [stranger], [mk('close_player', [u32(SEASON)], [R(stranger.publicKey, true), W(burner.publicKey), W(playerPda), W(secretPda), W(buildsPda)])], 'close')))) throw new Error('ACCEPTED');
  return 'refused';
});

const stat = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { n: s.length, mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length), p95: Math.round(s[Math.floor(s.length * 0.95)]), max: Math.round(s[s.length - 1]) }; };
const latency = Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, stat(v)]));
console.log('LATENCY (script txs, ms)', JSON.stringify(latency));
const okN = results.filter((r) => r.ok).length;
console.log(`\n${okN}/${results.length} steps ok`);
fs.writeFileSync(new URL('../docs/devnet-e2e.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), program: PROGRAM.toBase58(), season: SEASON, runs: runStats, latency, results }, null, 1));
process.exit(okN === results.length ? 0 : 1);
