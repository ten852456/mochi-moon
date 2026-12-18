// The guided run's training fight against the program's heap, on a LOCAL validator (program built with feature
// CALLBACK_CU=300000: run the fight callback under the MagicBlock VRF oracle's CU limit (vrf-oracle processor.rs).
// "local": the season admin answers randomness with local_vrf / local_apply, the same code as the VRF callbacks).
// Each wallet starts a guided run (begin_guided), buys nothing (the worst case: before 2026-12-18 the training search
// then ran all 8 tries and the fight, 9 fight simulations in one callback; now the training opponent is one fixed bot
// and the callback runs one fight) and fights. History: with Solana's never-freeing heap the 5th simulation found no
// heap (fixed by src/heap.rs); then on devnet the 9 simulations needed ~400,000 CU, over the VRF oracle's 300,000
// (fixed by the fixed bot). Run it with CALLBACK_CU=300000 to hold the callback to the oracle's limit. Checks: the callback lands, the run goes on (day 2, the training fight recorded as fought), the Player
// stays valid, and the heap's deepest point (logged by local builds) is far under 32 KiB.
//
//   npx tsx onchain/engine/bench/guided-heap-e2e.mts [rpc] [wallets]     (local-vrf.mjs NOT running)
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';
import { lifecycle, localKeys } from '../../scripts/season-lifecycle.mjs';

const rpc = process.argv[2] ?? 'http://127.0.0.1:18899';
const WALLETS = Number(process.argv[3] ?? 4);
const c = new Connection(rpc, 'confirmed');
const PROGRAM = new PublicKey('7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r');
const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
const disc = (n: string) => sha(`global:${n}`).subarray(0, 8);
const u8 = (n: number) => Buffer.from([n & 255]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push([name, ok]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`); };
async function send(signers: Keypair[], name: string, data: Buffer[], keys: Meta[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: name === 'local_apply' && process.env.CALLBACK_CU ? Number(process.env.CALLBACK_CU) : 1_400_000 }), new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) }));
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const st = await c.confirmTransaction(sig, 'confirmed');
  const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  const logs = t?.meta?.logMessages ?? [];
  if (st.value.err) throw new Error(`${name}: ${JSON.stringify(st.value.err)} ${logs.filter((l) => /panicked|Error|failed/i.test(l)).slice(-2).join(' | ')}`);
  return { sig, cu: t?.meta?.computeUnitsConsumed ?? 0, logs };
}
const fund = async (k: Keypair) => c.confirmTransaction(await c.requestAirdrop(k.publicKey, 2e9), 'confirmed');
const acct = async (k: PublicKey) => Buffer.from((await c.getAccountInfo(k, 'confirmed'))!.data);
const P = { runNo: 8 + 208, pendReq: 8 + 236, status: 8 + 253, lastKind: 8 + 257, pendState: 8 + 263, run: 8 + 268, magic: 8 + 200, oppShard: 8 + 6706, guided: 8 + 6705 };

const { upgrade, admin, operator } = localKeys();
await fund(admin);
await fund(upgrade);
const LC = lifecycle(c, PROGRAM);
await LC.ensureConfig(upgrade, admin, operator);
const secret = crypto.randomBytes(32);
const now = Math.floor(Date.now() / 1000);
const S0 = await LC.startSeason(admin, {
  secret, start: now - 600, days: 7,
  setup: async (id: number) => {
    await LC.send([LC.ix.initSecretAccount(admin.publicKey, id)], [admin]);
    await LC.send([LC.ix.setSecret(admin.publicKey, id, secret)], [admin]);
    await LC.send([LC.ix.initRanking(admin.publicKey, id), LC.ix.initPool(admin.publicKey, id, 0), LC.ix.initMonument(admin.publicKey, id), LC.ix.initBoard(admin.publicKey, id)], [admin]);
  },
});
const SEASON = S0.id;
const seasonPda = pda(Buffer.from('season'), u32(SEASON)), ssPda = pda(Buffer.from('season_secret'), u32(SEASON));
const rankPda = pda(Buffer.from('ranking'), u32(SEASON)), poolOf = (s: number) => pda(Buffer.from('pool'), u32(SEASON), u16(s));
const identity = PublicKey.findProgramAddressSync([Buffer.from('identity')], PROGRAM)[0];
const vrfTail = [W(QUEUE), R(identity), R(VRF), R(SYSVAR_SLOT_HASHES_PUBKEY), sys];

const peaks: number[] = [];
const cus: number[] = [];
for (let i = 0; i < WALLETS; i++) {
  const o = Keypair.generate();
  await fund(o);
  const pl = pda(Buffer.from('player'), u32(SEASON), o.publicKey.toBuffer()), sec = pda(Buffer.from('secret'), u32(SEASON), o.publicKey.toBuffer());
  const profile = pda(Buffer.from('profile'), o.publicKey.toBuffer());
  await send([o], 'init_player', [u32(SEASON), u16(0)], [W(o.publicKey, true), W(pl), W(sec), sys, R(seasonPda)]);
  await send([o], 'init_profile', [], [W(o.publicKey, true), W(profile), sys]);
  await send([o], 'join_pool', [], [W(o.publicKey, true), W(pl), W(poolOf(0)), W(rankPda)]);
  await send([o], 'begin_guided', [u32(crypto.randomInt(2 ** 31))], [W(o.publicKey, true), W(pl), W(sec), R(ssPda), R(seasonPda), W(profile), ...vrfTail]);
  const d0 = await acct(pl);
  await send([admin], 'local_vrf', [crypto.randomBytes(32), u32(d0.readUInt32LE(P.runNo))], [W(admin.publicKey, true), R(seasonPda), W(pl), W(sec), R(ssPda)]);
  await send([o], 'pick_hero', [u8(0)], [W(o.publicKey, true), W(pl), W(sec), R(seasonPda), W(profile)]);
  // no purchase: the day-1 build has no skill, every training try is lost
  const d1 = await acct(pl);
  const os = d1.readUInt16LE(P.oppShard);
  const skills = d1[P.run + 25];
  await send([o], 'request_action', [u8(10), u8(0), u8(0)], [W(o.publicKey, true), W(pl), R(sec), R(poolOf(os)), R(rankPda), R(profile), R(seasonPda), ...vrfTail]);
  const req = (await acct(pl)).readUInt32LE(P.pendReq);
  let res: Awaited<ReturnType<typeof send>> | null = null;
  let err = '';
  try { res = await send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], [R(admin.publicKey, true), R(seasonPda), W(pl), W(sec), W(poolOf(os)), W(rankPda), W(profile)]); } catch (e) { err = (e as Error).message; }
  const d2 = await acct(pl);
  const peak = Number(res?.logs.map((l) => /heap peak (\d+) B/.exec(l)?.[1]).find(Boolean) ?? NaN);
  if (res) { peaks.push(peak); cus.push(res.cu); }
  check(`wallet ${i + 1}: the training fight (fixed bot, no skill bought: ${skills} skills) lands${process.env.CALLBACK_CU ? ` within ${process.env.CALLBACK_CU} CU` : ''}`, !!res, res ? `CU ${res.cu}, heap peak ${peak} B, sig ${res.sig.slice(0, 16)}…` : err.slice(0, 160));
  check(`wallet ${i + 1}: the run goes on (request answered, training fight done, a bot, Player valid)`, d2[P.pendState] === 0 && d2[P.guided] === 2 && d2[P.lastKind] === 2 && d2.readUInt32LE(P.magic) === 0x4d504c31, `pend ${d2[P.pendState]} guided ${d2[P.guided]} kind ${d2[P.lastKind]}`);
}
if (peaks.length) check('heap peak far under 32 KiB in every training fight', peaks.every((p) => p < 20_000), `peaks ${peaks.join(', ')} B; CU ${cus.join(', ')}`);
const ok = checks.filter(([, v]) => v).length;
console.log(`\n${ok}/${checks.length} checks passed`);
process.exit(ok === checks.length ? 0 : 1);
