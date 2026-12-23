// The browser's chain client (src/web/features/chain/chain.ts, the code the page runs) against a LOCAL validator, for
// the season the game plays: Config.current_season, never the network file (docs/design/SEASON-ADMIN.md, phase 1.2).
// Burner wallets, `?chain=1&net=local`; browser APIs stubbed as in client-e2e.mts. The network file it is served
// carries a planted wrong `season` that must be ignored.
// Needs: validator with mochi-game (--features local), `node onchain/scripts/chain-setup.mjs` (a running season), the
// responder `node onchain/scripts/local-vrf.mjs` (started here; it follows the Config). ENDS the running local season
// and leaves the last one it makes ended: run chain-setup.mjs again to play.
// Checks:
//   connect binds Config.current; a pause (by the TEE Operator) shows, and refuses new actions while an ended run is
//   still archived; resume is the admin's; a new season shows to a page still on the old one, the old season refuses
//   new actions, reconnecting moves to the new season and archives the old season's ended run; an old run whose
//   browser key expired is archived with the wallet's own signature; a run archived after close_season leaves the
//   frozen ranking untouched; a Config that can't be
//   read (no Config at that program, RPC down) stops the connect, never a fallback; a season that is over takes no new
//   wallet, and a wallet already in it may still connect.
//   npx tsx onchain/engine/bench/season-client-e2e.mts
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { lifecycle, localKeys } from '../../scripts/season-lifecycle.mjs';

const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&net=local&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
// the wallet path listens for the tab coming back (chain.ts wireWallet): nothing to listen to here
g.addEventListener ??= () => {};
g.removeEventListener ??= () => {};
g.document ??= { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
const net0 = JSON.parse(fs.readFileSync(new URL('../../../src/web/public/chain-local.json', import.meta.url), 'utf8')) as { rpc: string; program: string };
const PLANTED = 424242;
let served: Record<string, unknown> = { ...net0, season: PLANTED };
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain-local.json') ? Promise.resolve(new Response(JSON.stringify(served))) : realFetch(u, o));

const C = await import('../../../src/web/features/chain/chain');
const R = await import('../../../src/web/features/chain/runChain');
const { gameErrorOf } = await import('../../../src/web/features/chain/chainErrors');
R.setChainQueue(C.chainQueue);

const conn = new Connection(net0.rpc, 'confirmed');
const PROGRAM = new PublicKey(net0.program);
const LC = lifecycle(conn, PROGRAM);
const { admin, operator } = localKeys();
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const progIx = (name: string, args: Buffer[], keys: AccountMeta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([createHash('sha256').update(`global:${name}`).digest().subarray(0, 8), ...args]) });
async function sendKp(kp: Keypair, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(kp);
  const r = await conn.confirmTransaction(await conn.sendRawTransaction(tx.serialize()), 'confirmed');
  if (r.value.err) throw new Error(JSON.stringify(r.value.err));
}
/** a Phantom stand-in signing with a local key (the page's wallet path: owner and browser key differ) */
const phantomOf = (kp: Keypair) => ({
  isPhantom: true, publicKey: kp.publicKey, connect: async () => ({ publicKey: kp.publicKey }), disconnect: async () => {}, on() {},
  signTransaction: async (tx: Transaction) => { tx.partialSign(kp); return tx; },
  signAllTransactions: async (txs: Transaction[]) => { for (const t of txs) t.partialSign(kp); return txs; },
});
/** a connect; the page finds a new season and reloads (chain.ts: everyone comes in as a new player): 'reload' */
const connectOrReload = (wallet?: 'phantom') => Promise.race([C.chainConnect(undefined, false, true, { wallet }), new Promise<'reload'>((ok) => { (g.location as unknown as { reload: () => void }).reload = () => ok('reload'); })]);
const connect = async (wallet?: 'phantom') => { if ((await connectOrReload(wallet)) === 'reload') await connectOrReload(wallet); };
const PL_STATUS = 8 + 253;
const playerStatus = async (season: number, owner: string) => (await conn.getAccountInfo(pda(Buffer.from('player'), u32(season), new PublicKey(owner).toBuffer()), 'confirmed'))?.data[PL_STATUS];

const responder = spawn(process.execPath, [new URL('../../scripts/local-vrf.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')], { stdio: ['ignore', 'ignore', 'inherit'] });

const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const rawOf = (e: unknown) => `${(e as Error)?.message ?? e} ${(e as { raw?: string })?.raw ?? ''}`;
/** the program's error name, as the client decodes it (a log line or a bare custom code) */
const codeOf = (e: unknown) => gameErrorOf((e as { raw?: string })?.raw ?? '') ?? gameErrorOf(rawOf(e));
async function refused(n: string, f: () => Promise<unknown>, want: RegExp | ((code: string | null) => boolean)) {
  try { await f(); check(n, false, 'it went through'); } catch (e) {
    const code = codeOf(e);
    check(n, typeof want === 'function' ? want(code) : want.test(`${code ?? ''} ${rawOf(e)}`), (code ?? rawOf(e)).slice(0, 140));
  }
}
/** the connect stops with SeasonUnavailable of this phase (the page's words are in the player's language) */
async function unavailable(n: string, f: () => Promise<unknown>, phase: string) {
  try { await f(); check(n, false, 'it went through'); } catch (e) { check(n, (e as { season?: { phase: string } }).season?.phase === phase, `${(e as { season?: { phase: string } }).season?.phase ?? rawOf(e).slice(0, 120)}`); }
}
const SEASON_CODES = new Set(['SeasonPaused', 'NotCurrentSeason', 'SeasonOver']);
/** a refusal that names the season starts a Config read by itself (chain.ts friendlier): wait for its view */
async function seasonViewWhere(f: (v: NonNullable<ReturnType<typeof C.chainSeason>>) => boolean, ms = 5000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 100))) { const v = C.chainSeason(); if (v && f(v)) return v; }
  return C.chainSeason();
}
/** a town action that only the current, Active season takes (farm_act: craft one ticket; the season is checked first) */
const farmProbe = () => { const P = C.chainParts()!; const d = [3, 1]; return P.sendSession([P.ix('farm_act', [...P.u32(d.length), ...d], [P.Rd(P.session.publicKey, true), P.W(P.profilePda()), P.Rd(P.seasonPda()), P.W(P.pda([P.enc('monument'), P.u32(P.cfg.season)])), P.Rd(P.configPda())])]); };
/** a run begun, picked and conceded on day 1: status ENDED (3), not archived */
async function endedRun(mode: 'casual' | 'ranked' = 'casual') {
  await C.chainBeginRun(mode);
  const run = C.runOf((await C.chainPickHero(0)).run, 'ui');
  R.concede(run);
  await C.chainFlush();
  return (await C.chainState())?.status;
}

try {
  const cfg0 = await LC.readConfig();
  if (!cfg0?.current) throw new Error('no running local season: run node onchain/scripts/chain-setup.mjs first');
  const A = cfg0.current;
  // the local TEE Operator pays its own pause: SOL from the local faucet (a local validator only)
  if ((await conn.getBalance(operator.publicKey)) < 1e8) await conn.confirmTransaction(await conn.requestAirdrop(operator.publicKey, 1e9), 'confirmed');
  // ---------- connect: the season is the Config's ----------
  const st0 = await C.chainConnect();
  const me = C.chainInfo()!.owner;
  check('connect binds the season the Config names, not the file\'s (planted season ignored)', C.chainInfo()!.season === A && A !== PLANTED, `bound ${C.chainInfo()!.season}, file says ${PLANTED}`);
  check('the season view after connect: Active, bound = current', C.chainSeason()?.phase === 'active' && C.chainSeason()?.bound === A && C.chainSeason()?.current === A);
  check('this browser remembers the bound season (its local data is per season)', store.get('arena.chain.season') === String(A));
  check('connect: account (status idle or pick)', st0.status === 0 || st0.status === 1, `status ${st0.status}`);
  check('(setup) a Casual run ended on day 1, not archived', (await endedRun()) === 3);

  // ---------- pause (the TEE Operator), resume (the Game Admin only) ----------
  let t = Date.now();
  await LC.send([LC.ix.pause(operator.publicKey, A)], [operator]);
  const tPause = Date.now() - t;
  await refused('paused: a town action is refused (SeasonPaused)', farmProbe, /SeasonPaused/);
  const vp = await seasonViewWhere((v) => v.phase === 'paused');
  check('paused: the refusal itself re-reads the Config, the page shows the pause', vp?.phase === 'paused', `${vp?.phase}`);
  check('paused: the player\'s words say so', /paused|หยุดชั่วคราว/i.test(C.seasonProblem(vp!)), C.seasonProblem(vp!).slice(0, 60));
  t = Date.now();
  const v2 = await C.chainCheckSeason();
  check('paused: a Config read sees it (local validator)', v2?.phase === 'paused', `pause tx ${tPause} ms, then read ${Date.now() - t} ms`);
  await refused('paused: begin is refused after the ended run is archived (finish_run has no season check)', () => C.chainBeginRun('casual'), /SeasonPaused/);
  check('paused: the ended run was archived all the same (status idle)', (await playerStatus(A, me)) === 0);
  await refused('resume by the TEE Operator is refused (NotAdmin)', () => LC.send([LC.ix.resume(operator.publicKey, A)], [operator]), /NotAdmin|0x17a0|6048|custom program error/);
  await LC.send([LC.ix.resume(admin.publicKey, A)], [admin]);
  check('resumed by the Game Admin: the page sees it Active', (await C.chainCheckSeason())?.phase === 'active');
  check('(setup) after the resume: another Casual run, ended, not archived', (await endedRun()) === 3);

  // ---------- a new season while the page plays the old one ----------
  const B = (await LC.startSeason(admin, { start: Math.floor(Date.now() / 1000) - 60, days: 1 })).id;
  const vb = await C.chainCheckSeason();
  check('a new season: the page still on the old one is told (current B, bound A)', vb?.current === B && vb?.bound === A && C.chainInfo()!.season === A, `current ${vb?.current}, bound ${vb?.bound}`);
  await refused('the old season refuses a new action (NotCurrentSeason)', farmProbe, /NotCurrentSeason|SeasonOver/);
  check('the old season\'s ended run is still there to archive', (await playerStatus(A, me)) === 3);
  // ---------- reconnect: the new season; the old season's ended run archived on the way ----------
  check('a new season starts the browser over (one reload)', (await connectOrReload()) === 'reload');
  const st1 = await C.chainConnect();
  check('reconnect binds the new season', C.chainInfo()!.season === B && C.chainSeason()?.bound === B && C.chainSeason()?.phase === 'active', `bound ${C.chainInfo()!.season}`);
  check('reconnect archived the old season\'s ended run (finish_run in season A)', (await playerStatus(A, me)) === 0);
  check('the new season\'s account is made', st1.status === 0 && (await playerStatus(B, me)) === 0);
  check('this browser\'s season moved on', store.get('arena.chain.season') === String(B));
  await refused('the new season takes town actions (the probe gets past the season check to the town rules)', farmProbe, (c) => !!c && !SEASON_CODES.has(c));

  // ---------- season B: two ended runs, archived only once B is over and its ranking frozen ----------
  check('(setup) a Ranked run in season B ended on day 1, not archived (its score would enter the ranking)', (await endedRun('ranked')) === 3);
  // a Phantom-like wallet (the owner is not the browser's key) whose key on B runs out before its run is archived
  const ownerKp = Keypair.generate();
  g.phantom = { solana: phantomOf(ownerKp) };
  g.location = new URL('http://localhost/play/?chain=1&net=local');
  await connect('phantom');
  const ph = C.chainInfo()!;
  check('(setup) a Phantom-like wallet in B: its own owner, a separate browser key', ph.walletKind === 'phantom' && ph.owner === ownerKp.publicKey.toBase58() && ph.session !== ph.owner && ph.season === B);
  check('(setup) its Casual run in B ended, not archived', (await endedRun()) === 3);
  const chainNow = async () => (await conn.getBlockTime(await conn.getSlot('confirmed'))) ?? Math.floor(Date.now() / 1000);
  const expiry = (await chainNow()) + 3;
  await sendKp(ownerKp, [progIx('set_session', [new PublicKey(ph.session).toBuffer(), i64(expiry)], [{ pubkey: ownerKp.publicKey, isSigner: true, isWritable: false }, { pubkey: pda(Buffer.from('player'), u32(B), ownerKp.publicKey.toBuffer()), isSigner: false, isWritable: true }])]);
  while ((await chainNow()) <= expiry) await new Promise((r) => setTimeout(r, 500));
  // ---------- season C; B's ranking frozen (close_season) before either run is archived ----------
  const Cn = (await LC.startSeason(admin, { start: Math.floor(Date.now() / 1000) - 60, days: 1 })).id;
  const rankB = LC.accounts(B).ranking;
  await LC.send([progIx('close_season', [u32(B)], [{ pubkey: admin.publicKey, isSigner: true, isWritable: false }, { pubkey: LC.accounts(B).season, isSigner: false, isWritable: false }, { pubkey: rankB, isSigner: false, isWritable: true }])], [admin]);
  const rankBefore = Buffer.from((await conn.getAccountInfo(rankB, 'confirmed'))!.data);
  check('(setup) B is closed: its ranking frozen, the Merkle root set', rankBefore[8 + 9] === 1);
  await connect('phantom');
  check('expired key: reconnecting archives the old run with the wallet\'s own signature', C.chainInfo()!.season === Cn && (await playerStatus(B, ownerKp.publicKey.toBase58())) === 0 && C.chainOldRunsLeft().length === 0, `status ${await playerStatus(B, ownerKp.publicKey.toBase58())}, left ${C.chainOldRunsLeft().join(',')}`);
  // back to the burner wallet
  delete g.phantom;
  g.location = new URL('http://localhost/play/?chain=1&net=local&wallet=burner');
  await connect();
  check('the Ranked run of the closed season is archived at reconnect (status idle)', C.chainInfo()!.owner === me && (await playerStatus(B, me)) === 0 && C.chainOldRunsLeft().length === 0, `status ${await playerStatus(B, me)}`);
  const rankAfter = Buffer.from((await conn.getAccountInfo(rankB, 'confirmed'))!.data);
  check('a run archived after close_season leaves the frozen ranking untouched (nothing after the root)', rankBefore.equals(rankAfter), `used ${rankBefore[8 + 8]} → ${rankAfter[8 + 8]}`);

  // ---------- the Config can't be read: no fallback ----------
  // the page reads the network file once: each of these is a fresh page (a fresh copy of the client)
  const freshPage = async (tag: string): Promise<typeof C> => import(`../../../src/web/features/chain/chain.ts?${tag}`);
  served = { ...net0, season: B, program: Keypair.generate().publicKey.toBase58() };
  await unavailable('a program with no Config: the connect stops (not set up), whatever the file says', async () => (await freshPage('noconfig')).chainConnect(undefined, false, true), 'noconfig');
  served = { ...net0, season: B, rpc: 'http://127.0.0.1:18897' };
  await refused('the RPC is down: the connect stops, no season is guessed', async () => (await freshPage('down')).chainConnect(undefined, false, true), /fetch failed|ECONNREFUSED|season|Failed/i);
  served = { ...net0, season: PLANTED };

  // ---------- a season that is over ----------
  await LC.send([LC.ix.end(admin.publicKey, Cn)], [admin]);
  const mine = store.get('arena.chain.burner')!;
  store.delete('arena.chain.burner');
  await unavailable('over: a new wallet is not let in (no account made in an ended season)', () => C.chainConnect(), 'over');
  check('over: the season view says so', C.chainSeason()?.phase === 'over');
  store.set('arena.chain.burner', mine);
  // the other wallet held this "tab": take the game back, as the page's "Play here" does
  await C.chainConnect(undefined, false, true);
  check('over: a wallet already in the season still connects (to see and archive)', C.chainInfo()!.season === Cn && C.chainSeason()?.phase === 'over');
} catch (e) {
  check('season client flow', false, rawOf(e).slice(0, 400));
}
responder.kill();
const ok = checks.filter((c) => c[1]).length;
console.log(`\n${ok}/${checks.length} checks passed`);
for (const [n, k, d] of checks) if (!k) console.log(`  FAIL ${n} · ${d}`);
process.exit(ok === checks.length ? 0 : 1);
