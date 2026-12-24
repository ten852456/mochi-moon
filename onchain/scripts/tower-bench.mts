// Compute of one Tower floor on a local validator running a `--features bench` build (bench_tower: the team at full HP
// on one floor, with its gear and supplies). Replays the longest floors of a parity file (engine/diff/tower-gen.mts
// gen / stress) and prints each one's compute units (the transaction's, minus a no-fight baseline).
//   npx tsx onchain/scripts/tower-bench.mts <rpc> <tower-cases.txt> [n] [picks.txt]
// picks.txt (optional): lines "case floorIndex" to bench instead of the longest climb floors
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';

const [rpc = 'http://127.0.0.1:18899', file = 'onchain/engine/diff/tower-2k.txt', nArg = '12', pickFile, profArg] = process.argv.slice(2);
// prof: 'prof' = log the engine's compute profile of each floor (the probes add their own cost)
const PROF = profArg === 'prof' ? 1 : 0;
const PROGRAM = new PublicKey(process.env.PROGRAM ?? 'CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS');
const disc = createHash('sha256').update('global:bench_tower').digest().subarray(0, 8);
const c = new Connection(rpc, 'confirmed');
const payer = Keypair.generate();
await c.confirmTransaction(await c.requestAirdrop(payer.publicKey, 2 * LAMPORTS_PER_SOL), 'confirmed');

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
/** parity encoding (enc.mts) → the Rust Build's bytes: the same fields minus the relic count */
const buildBytes = (e: number[]) => Buffer.from([e[0], e[1], ...e.slice(3)]);

/** a parity / stress line's Seals, equipment (packGear) and supplies, as bench_tower takes them */
const gearOf = (r: number[][]) => Buffer.from([0, 1, 2].flatMap((k) => [...r[1].slice(k * 6, k * 6 + 6), (r[2][6 + k] ?? 0) & 255, (r[2][6 + k] ?? 0) >> 8]));
const supplyOf = (r: number[][]) => Buffer.from([r[0][5], r[0][6], r[0][7]]);

async function run(r: number[][], floor: number) {
  const [season, day, seed] = r[0];
  const builds = [buildBytes(r[3]), buildBytes(r[4]), buildBytes(r[5])];
  const data = Buffer.concat([disc, ...builds, gearOf(r), supplyOf(r), u32(season), u32(day), u32(seed), Buffer.from([floor, floor === 255 ? 0 : PROF])]);
  const ix = new TransactionInstruction({ programId: PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }], data });
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ix);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(payer);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  await c.confirmTransaction(sig, 'confirmed');
  const t = await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const line = t?.meta?.logMessages?.find((l) => l.includes('tower bench')) ?? '';
  for (const l of t?.meta?.logMessages ?? []) if (l.includes('prof ')) console.log('   ', l.replace('Program log: ', ''));
  return { cu: t?.meta?.computeUnitsConsumed ?? 0, err: t?.meta?.err, line: line.replace('Program log: ', '') };
}

// the longest floors of the file
const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => l.split(' | ').map((p) => p.split(' ').map(Number)));
const picks: { i: number; k: number; ticks: number }[] = [];
rows.forEach((p, i) => { for (let k = 0; k < (p[8]?.length ?? 0); k += 2) picks.push({ i, k: k / 2, ticks: p[8][k] }); });
picks.sort((a, b) => b.ticks - a.ticks);
if (pickFile) {
  picks.length = 0;
  for (const l of fs.readFileSync(pickFile, 'utf8').trim().split(String.fromCharCode(10))) {
    const [i, k, ticks] = l.trim().split(' ').map(Number);
    picks.push({ i, k, ticks });
  }
}
const base = await run(rows[0], 255);
console.log(`baseline ${base.cu} CU`);
let worst = 0;
for (const p of picks.slice(0, Number(nArg))) {
  const res = await run(rows[p.i], p.k);
  worst = Math.max(worst, res.cu - base.cu);
  console.log(`case ${p.i} floor ${p.k + 1} (${p.ticks} ticks): ${res.cu - base.cu} CU ${res.err ? 'ERR ' + JSON.stringify(res.err) : ''} ${res.line}`);
}
console.log(`worst floor: ${worst} CU`);
