// Fill an upgradeable-loader buffer with a program binary through an RPC that refuses large / batched requests
// (the CLI's `program write-buffer` sends batches). Reads the buffer back first and writes only the chunks that differ,
// paced; then reads it all back and compares it with the file byte for byte. The buffer must already exist with the
// right size and the given authority (a first `solana program write-buffer` run creates it).
//   RPC=<url> node onchain/scripts/write-buffer.mjs <program.so> <buffer address | buffer keypair.json> <authority keypair.json>
// Given a buffer KEYPAIR file and no such account yet, it creates the buffer first (rent paid by the authority).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

const [SO, BUF, AUTH] = process.argv.slice(2);
if (!SO || !BUF || !AUTH || !process.env.RPC) throw new Error('RPC=<url> node write-buffer.mjs <program.so> <buffer> <authority.json>');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const c = new Connection(process.env.RPC, { commitment: 'confirmed', disableRetryOnRateLimit: false });
const so = fs.readFileSync(SO);
const auth = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(AUTH, 'utf8'))));
const bufKey = BUF.endsWith('.json') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(BUF, 'utf8')))) : null;
const buf = bufKey ? bufKey.publicKey : new PublicKey(BUF);
const HEAD = 37, CHUNK = 900;
// public devnet refuses an IP above ~40 sends in 10 s, and then for minutes: 3 a second by default (a full program: ~9 min).
// A keyed RPC takes more: PAR=16 WAIT_MS=250
const PAR = Number(process.env.PAR ?? 3), WAIT_MS = Number(process.env.WAIT_MS ?? 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function readBuffer() {
  const out = Buffer.alloc(so.length);
  const STEP = 100_000;
  for (let o = 0; o < so.length; o += STEP) {
    const n = Math.min(STEP, so.length - o);
    for (let k = 0; ; k++) {
      try {
        const a = await c.getAccountInfo(buf, { dataSlice: { offset: HEAD + o, length: n } });
        if (!a) throw new Error('no buffer account');
        if (!a.owner.equals(LOADER)) throw new Error('not a loader buffer');
        Buffer.from(a.data).copy(out, o);
        break;
      } catch (e) { if (k > 8 || /no buffer|not a loader/.test(String(e))) throw e; await sleep(2000 * (k + 1)); }
    }
  }
  return out;
}
if (bufKey && !(await c.getAccountInfo(buf))) {
  const space = HEAD + so.length;
  const lamports = await c.getMinimumBalanceForRentExemption(space);
  const init = new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: buf, isSigner: false, isWritable: true }, { pubkey: auth.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([0, 0, 0, 0]) });
  const tx = new Transaction().add(SystemProgram.createAccount({ fromPubkey: auth.publicKey, newAccountPubkey: buf, lamports, space, programId: LOADER }), init);
  const sig = await c.sendTransaction(tx, [auth, bufKey]);
  await c.confirmTransaction(sig, 'confirmed');
  console.log(`created buffer ${buf.toBase58()} (${space} B, ${lamports / 1e9} SOL) · ${sig}`);
}
const info = await c.getAccountInfo(buf, { dataSlice: { offset: 0, length: HEAD } });
if (!info) throw new Error('no buffer');
const d = Buffer.from(info.data);
if (d.readUInt32LE(0) !== 1 || d[4] !== 1 || !new PublicKey(d.subarray(5, 37)).equals(auth.publicKey)) throw new Error('buffer: wrong state or authority');
console.log(`buffer ${buf.toBase58()} · authority ${auth.publicKey.toBase58()} · file ${so.length} B sha256 ${sha(so).slice(0, 16)}…`);

for (let pass = 0; pass < 6; pass++) {
  const have = await readBuffer();
  const todo = [];
  for (let o = 0; o < so.length; o += CHUNK) if (!have.subarray(o, o + CHUNK).equals(so.subarray(o, o + CHUNK))) todo.push(o);
  console.log(`pass ${pass}: ${todo.length} of ${Math.ceil(so.length / CHUNK)} chunks differ`);
  if (!todo.length) {
    console.log(`VERIFIED: buffer = file, sha256 ${sha(have)}`);
    process.exit(0);
  }
  let bh = (await c.getLatestBlockhash('confirmed')).blockhash, bhAt = Date.now();
  for (let i = 0; i < todo.length; i += PAR) {
    if (Date.now() - bhAt > 30_000) { bh = (await c.getLatestBlockhash('confirmed')).blockhash; bhAt = Date.now(); }
    const sigs = await Promise.all(todo.slice(i, i + PAR).map(async (o) => {
      const bytes = so.subarray(o, o + CHUNK);
      const data = Buffer.alloc(4 + 4 + 8 + bytes.length);
      data.writeUInt32LE(1, 0); // Write
      data.writeUInt32LE(o, 4);
      data.writeBigUInt64LE(BigInt(bytes.length), 8);
      bytes.copy(data, 16);
      const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }), ComputeBudgetProgram.setComputeUnitLimit({ units: 10_000 }),
        new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: buf, isSigner: false, isWritable: true }, { pubkey: auth.publicKey, isSigner: true, isWritable: false }], data }));
      tx.feePayer = auth.publicKey;
      tx.recentBlockhash = bh;
      tx.sign(auth);
      try { return await c.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 3 }); } catch { return null; }
    }));
    if ((i / PAR) % 20 === 0) console.log(`  sent ${Math.min(i + PAR, todo.length)}/${todo.length}`);
    await sleep(WAIT_MS);
    void sigs;
  }
  await sleep(15_000); // let the last ones land; the next pass reads the buffer and resends what is missing
}
throw new Error('buffer still differs after 6 passes');
