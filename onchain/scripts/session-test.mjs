// Session-key tests for mochi-game on the local validator: owner approves a browser key once; the key can play
// but not manage sessions; strangers, expired and revoked keys are rejected; the state never changes on a rejection.
// Needs: the program built `--features local`, loaded upgradeable with the local upgrade authority, and any executable
// at the VRF program id (onchain/README "Local validator"). Its season comes through the season lifecycle
// (season-lifecycle.mjs) and replaces the running local season.
//   node onchain/scripts/session-test.mjs [program] [rpc]
import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction, ComputeBudgetProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { lifecycle, localKeys } from './season-lifecycle.mjs';

const [programId = '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r', rpc = 'http://127.0.0.1:18899'] = process.argv.slice(2);
const PROGRAM = new PublicKey(programId);
const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const c = new Connection(rpc, 'confirmed');
const { upgrade, admin, operator } = localKeys();
const disc = (n) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const pda = (s) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const ix = (name, data, keys) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
let lastErr = '';
async function send(ixs, signers) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.feePayer = signers[0].publicKey; tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 200; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
      if (st.err) lastErr = ((await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }))?.meta?.logMessages ?? []).filter((l) => /Error|failed/.test(l)).slice(-2).join(' | ');
      return !st.err;
    }
    await sleep(40);
  }
  throw new Error('timeout');
}
/** a setup step: must go through */
const must = async (what, ixs, signers) => { if (!(await send(ixs, signers))) throw new Error(`setup failed: ${what}: ${lastErr}`); };
for (let i = 0; i < 60; i++) { try { await c.getVersion(); break; } catch { await sleep(1000); } }
const owner = Keypair.generate(), session = Keypair.generate(), stranger = Keypair.generate();
for (const k of [admin, upgrade, owner, session, stranger]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed');
const now = () => Math.floor(Date.now() / 1000);

// the season: the lifecycle (Config once, then a new season that replaces the running one)
const LC = lifecycle(c, PROGRAM);
await LC.ensureConfig(upgrade, admin, operator);
const S0 = await LC.startSeason(admin, { start: now() - 3600, days: 1 });
const season = S0.id;
const S = S0.season, SS = S0.ss, RK = S0.ranking, PO = S0.pool;
const PL = pda([Buffer.from('player'), u32(season), owner.publicKey.toBuffer()]);
const SEC = pda([Buffer.from('secret'), u32(season), owner.publicKey.toBuffer()]);
const PROFILE = pda([Buffer.from('profile'), owner.publicKey.toBuffer()]);
const vrfTail = [W(QUEUE), R(pda([Buffer.from('identity')])), R(VRF), R(SYSVAR_SLOT_HASHES_PUBKEY), sys];
await must('init_player + join_pool + init_profile', [
  ix('init_player', [u32(season), u16(0)], [W(owner.publicKey, true), W(PL), W(SEC), sys, R(S)]),
  ix('join_pool', [], [W(owner.publicKey, true), W(PL), W(PO), W(RK)]),
  ix('init_profile', [], [W(owner.publicKey, true), W(PROFILE), sys]),
], [owner]);

// Player offsets (lib.rs Player, +8): run_no, pend_req
const OFF = { runNo: 8 + 208, pendReq: 8 + 236 };
const keysPS = (k) => [W(k.publicKey, true), W(PL), W(SEC), R(S)];
const keysBegin = (k) => [W(k.publicKey, true), W(PL), W(SEC), R(SS), R(S), W(PROFILE), ...vrfTail];
const keysReq = (k) => [W(k.publicKey, true), W(PL), R(SEC), R(PO), R(RK), R(PROFILE), R(S), ...vrfTail];
const keysO = (k) => [R(k.publicKey, true), W(PL)];
const state = async () => (await c.getAccountInfo(PL)).data.toString('hex');
const player = async () => (await c.getAccountInfo(PL)).data;
/** the stand-in VRF oracle (local build: the season's admin) answers the run start / the pending request */
const answerRun = async () => (tests.at(-1)?.pass === false ? console.table(tests) : 0, must('local_vrf', [ix('local_vrf', [crypto.randomBytes(32), u32((await player()).readUInt32LE(OFF.runNo))], [W(admin.publicKey, true), R(S), W(PL), W(SEC), R(SS)])], [admin]));
const answerReq = async () => must('local_apply', [ix('local_apply', [crypto.randomBytes(32), u32((await player()).readUInt32LE(OFF.pendReq))], [R(admin.publicKey, true), R(S), W(PL), W(SEC), W(PO), W(RK), W(PROFILE)])], [admin]);

const tests = [];
async function expect(name, ok, ixs, signers) {
  const before = await state();
  const r = await send(ixs, signers);
  const after = await state();
  tests.push({ test: name, expected: ok ? 'accept' : 'reject', got: r ? 'accept' : 'reject', pass: r === ok && (ok || before === after), error: r ? '' : lastErr.replace(/.*Error Code: (\w+).*/, '$1').slice(0, 60) });
}
const begin = (k) => ix('begin_run', [], keysBegin(k));
const fightReq = (k) => ix('request_action', [Buffer.from([10, 0, 0])], keysReq(k));
/** a deterministic action that is legal now (so a refusal is about the signer, not the game rules): in the shop, lock
 *  a filled slot; on a relic day, take relic 0. Run state at Player +8+268: phase byte 21, shop slots at 129 + 11 i. */
async function legalAct() {
  const run = (await player()).subarray(8 + 268, 8 + 268 + 184);
  if (run[21] === 1) return Buffer.from([11, 0, 0]);
  const slot = [0, 1, 2, 3, 4].find((i) => run[129 + 11 * i] !== 0) ?? 0;
  return Buffer.from([4, slot, 0]);
}
const lock = async (k) => ix('act', [await legalAct()], keysPS(k));
await expect('session plays before the owner approved it', false, [begin(session)], [session]);
await expect('stranger approves a session for this account', false, [ix('set_session', [session.publicKey.toBuffer(), i64(now() + 3600)], keysO(stranger))], [stranger]);
await expect('owner approves a session longer than 7 days', false, [ix('set_session', [session.publicKey.toBuffer(), i64(now() + 8 * 86400)], keysO(owner))], [owner]);
await expect('owner approves the session (1 h)', true, [ix('set_session', [session.publicKey.toBuffer(), i64(now() + 3600)], keysO(owner))], [owner]);
await expect('session approves another session (owner only)', false, [ix('set_session', [stranger.publicKey.toBuffer(), i64(now() + 3600)], keysO(session))], [session]);
// (was "session sets the salt": set_salt is gone, the run's randomness is the VRF's; the session's first play is a run start)
await expect('session begins a run', true, [begin(session)], [session]);
await answerRun();
await expect('session picks a hero', true, [ix('pick_hero', [Buffer.from([0])], [...keysPS(session), W(PROFILE)])], [session]);
await expect('session buys (act)', true, [ix('act', [Buffer.from([0, 0, 0])], keysPS(session))], [session]);
// (was `fight`: a fight is now a request answered by the VRF)
await expect('session fights (fight request)', true, [fightReq(session)], [session]);
await answerReq();
await expect('stranger acts on the account', false, [await lock(stranger)], [stranger]);
await expect('stranger fights on the account', false, [fightReq(stranger)], [stranger]);
await expect('owner plays directly (still allowed)', true, [await lock(owner)], [owner]);
await expect('owner revokes the session', true, [ix('revoke_session', [], keysO(owner))], [owner]);
await expect('revoked session acts', false, [await lock(session)], [session]);
await expect('owner approves a session that expires in 3 s', true, [ix('set_session', [session.publicKey.toBuffer(), i64(now() + 3)], keysO(owner))], [owner]);
await sleep(6000);
await expect('expired session acts', false, [await lock(session)], [session]);
console.table(tests);
const passed = tests.filter((t) => t.pass).length;
console.log(`session tests: ${passed}/${tests.length} pass`);
process.exit(passed === tests.length ? 0 : 1);
