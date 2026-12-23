// Matchmaking without seats (docs/UNLIMITED-PLAYERS.md): compute of the pick for 0 / 1 / 4 / 10 candidate wallets, of
// filing a finished run, and how many runs per second can finish when all of them write the same index.
//   1. BENCH_ACCOUNTS=<dir> cargo test -p mochi-game --lib write_bench_accounts -- --ignored
//   2. npx tsx onchain/engine/bench/arena-cu.mts accounts <dir> <program id>     → <dir>/json (validator --account-dir)
//   3. a local validator with a `--features local,bench` build at that id and --account-dir <dir>/json
//   4. npx tsx onchain/engine/bench/arena-cu.mts run <dir> <program id> [rpc]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';

const [mode, dir, pid, rpc = 'http://127.0.0.1:18899'] = process.argv.slice(2);
const program = new PublicKey(pid);
const names = fs.readdirSync(dir).filter((f) => f.endsWith('.hex')).map((f) => f.slice(0, -4)).sort();
const at = (n: string) => new PublicKey(crypto.createHash('sha256').update('bench:' + n).digest());
if (mode === 'accounts') {
  fs.mkdirSync(path.join(dir, 'json'), { recursive: true });
  for (const n of names) {
    const data = Buffer.from(fs.readFileSync(path.join(dir, n + '.hex'), 'utf8'), 'hex');
    fs.writeFileSync(path.join(dir, 'json', n + '.json'), JSON.stringify({ pubkey: at(n).toBase58(), account: { lamports: 1e9, data: [data.toString('base64'), 'base64'], owner: program.toBase58(), executable: false, rentEpoch: 0, space: data.length } }));
  }
  console.log(`${names.length} accounts`);
  process.exit(0);
}
const c = new Connection(rpc, 'confirmed');
const disc = (n: string) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const ro = (k: PublicKey, s = false) => ({ pubkey: k, isSigner: s, isWritable: false });
const rw = (k: PublicKey) => ({ pubkey: k, isSigner: false, isWritable: true });
const limit = ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 });
const payer = Keypair.generate();
await c.confirmTransaction(await c.requestAirdrop(payer.publicKey, 100 * LAMPORTS_PER_SOL));
const wallets = names.filter((n) => n.startsWith('builds-'));
const cu = async (ix: TransactionInstruction) => {
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: PublicKey.default.toBase58(), instructions: [limit, ix] }).compileToV0Message();
  const r = await c.simulateTransaction(new VersionedTransaction(msg), { replaceRecentBlockhash: true, sigVerify: false });
  if (r.value.err) throw new Error(JSON.stringify(r.value.err) + '\n' + r.value.logs?.join('\n'));
  return r.value.unitsConsumed! - 150; // the compute-budget instruction
};
const stat = (x: number[]) => `mean ${Math.round(x.reduce((a, b) => a + b) / x.length)} max ${Math.max(...x)}`;
const match = (n: number, day: number, roll: number, index = 'index-classic') => {
  const first = crypto.randomInt(wallets.length);
  const cands = Array.from({ length: n }, (_, i) => ro(at(wallets[(first + i * 5) % wallets.length])));
  return new TransactionInstruction({ programId: program, keys: [ro(payer.publicKey, true), ro(at(index)), ...cands], data: Buffer.concat([disc('bench_match'), Buffer.from([day]), u64(crypto.randomBytes(8).readBigUInt64LE()), Buffer.from([roll])]) });
};
for (const day of [2, 8, 15]) for (const n of [0, 1, 4, 10]) {
  const [pick, both] = await Promise.all([0, 1].map((roll) => Promise.all(Array.from({ length: 40 }, () => cu(match(n, day, n ? roll : 0))))));
  console.log(`day ${day} · ${n} candidates: pick ${stat(pick)} · pick + next roll ${stat(both)}`);
}
for (const n of [4, 10]) console.log(`slowest roll (day 1, full index of 3 wallets) · ${n} candidates: pick + next roll ${stat(await Promise.all(Array.from({ length: 40 }, () => cu(match(n, 1, 1, 'index-few')))))}`);
const journal = Buffer.from(fs.readFileSync(path.join(dir, 'journal-8.txt'), 'utf8'), 'hex');
let run = 1000;
const keep = (w: string, signer: PublicKey, own = 'index-classic') => new TransactionInstruction({ programId: program, keys: [ro(signer, true), rw(at(w)), rw(at(own)), rw(at('index-sprint'))], data: Buffer.concat([disc('bench_keep'), u32(run++), Buffer.from([1 + crypto.randomInt(20)]), u32(journal.length), journal]) });
const keepCu = await Promise.all(wallets.map((w) => cu(keep(w, payer.publicKey))));
console.log(`file a finished run (journal ${journal.length} B): ${stat(keepCu)}`);
// all at once: each wallet pays for itself, so the index is the only account they share
const payers = wallets.map(() => Keypair.generate());
for (let i = 0; i < payers.length; i += 15) {
  const t = new Transaction().add(...payers.slice(i, i + 15).map((p) => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: p.publicKey, lamports: LAMPORTS_PER_SOL })));
  t.feePayer = payer.publicKey; t.recentBlockhash = (await c.getLatestBlockhash()).blockhash; t.sign(payer);
  await c.confirmTransaction(await c.sendRawTransaction(t.serialize()));
}
const N = 1200;
const bh = (await c.getLatestBlockhash()).blockhash;
const raws = Array.from({ length: N }, (_, i) => {
  const p = payers[i % payers.length];
  const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }), keep(wallets[i % wallets.length], p.publicKey));
  t.feePayer = p.publicKey; t.recentBlockhash = bh; t.sign(p);
  return t.serialize();
});
const t0 = Date.now();
const sigs: string[] = [];
for (let i = 0; i < N; i += 100) sigs.push(...await Promise.all(raws.slice(i, i + 100).map((r) => c.sendRawTransaction(r, { skipPreflight: true }))));
const sent = Date.now() - t0;
let done = 0, bad = 0; const slots = new Map<number, number>();
while (Date.now() - t0 < 40_000) {
  const st = (await Promise.all(Array.from({ length: Math.ceil(N / 200) }, (_, i) => c.getSignatureStatuses(sigs.slice(i * 200, i * 200 + 200))))).flatMap((r) => r.value);
  done = st.filter((s) => s).length; bad = st.filter((s) => s?.err).length;
  if (done === N) { for (const s of st) slots.set(s!.slot, (slots.get(s!.slot) ?? 0) + 1); break; }
  await new Promise((r) => setTimeout(r, 150));
}
console.log(`${N} runs finishing at once, one index: ${done} landed, ${bad} failed, sent in ${sent} ms, all in ${Date.now() - t0} ms, ${slots.size} slots, busiest ${Math.max(0, ...slots.values())} in one slot (400 ms)`);
const ixAcc = await c.getAccountInfo(at('index-classic'));
console.log(`index after: ${ixAcc!.data.readUInt32LE(16)} runs filed, ${ixAcc!.data.length} B`);
