// Tower chunked-combat proof of concept: the client driver + every PoC check (program feature `towerpoc`,
// src/towerpoc.rs). The driver (`playFight`) is what the game client will do: send `poc_fight_start`, then, while
// the public fight header says FIGHTING, `poc_fight_step(id, cursor)` again and again; any error or a page reload
// just re-reads the header and carries on (a retried / duplicated step is refused by the program and changes
// nothing). The player starts a floor once.
//
//   local validator (towerpoc build, program CVDW5q2u…):
//     npx tsx onchain/scripts/tower-chunk.mts local http://127.0.0.1:18899 <cases.txt> <picks.txt> [n]
//   devnet + MagicBlock TEE (the stage-1 e2e burner, keys never printed; spends a little devnet SOL for setup):
//     npx tsx onchain/scripts/tower-chunk.mts tee <keys.json> <cases.txt> <picks.txt> [n]
// cases.txt / picks.txt as tower-bench.mts (tower-gen gen / stress lines; picks "case floorIndex …").
// Checks: (1) the same fight in 1, 2 and 3 forced chunks and with a low compute limit (split by the compute check)
// ends identically (end, ticks, HP, monster HP, FNV of the whole result); (2) compute per transaction; (3) duplicate,
// stale and out-of-order steps refused, a fight resumed from the header alone, no new fight while one runs;
// (tee) (4) fees: per transaction and the payer's balances; (5) creating / growing accounts on the TEE, and
// delegating a > 10 KB account.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

const [mode = 'local', where = 'http://127.0.0.1:18899', casesFile = 'onchain/engine/diff/tower-stress.txt', pickFile, nArg = '6'] = process.argv.slice(2);
const TEE_MODE = mode === 'tee';
const PROGRAM = new PublicKey('CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS');
const BASE_URL = TEE_MODE ? 'https://api.devnet.solana.com' : where;
const TEE_URL = 'https://devnet-tee.magicblock.app';
const VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo');
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const PERMISSION_PROGRAM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const MAGIC_VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
const K_PROFILE = 5, K_TFIGHT = 7, K_TSLICE = 8, K_TBIG = 9;
const ST = ['idle', 'fighting', 'done'];
const BUILD_BYTES = 93;

const disc = (n: string) => createHash('sha256').update(`global:${n}`).digest().subarray(0, 8);
const u8 = (n: number) => Buffer.from([n]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const ix = (name: string, data: Buffer[], keys: ReturnType<typeof W>[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
const pda = (seeds: Buffer[], p = PROGRAM) => PublicKey.findProgramAddressSync(seeds, p)[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------- keys + connections ----------------
let owner: Keypair;
if (TEE_MODE) {
  const keys = JSON.parse(fs.readFileSync(where, 'utf8'));
  owner = Keypair.fromSecretKey(Uint8Array.from(keys.burner));
} else owner = Keypair.generate();
const base = new Connection(BASE_URL, 'confirmed');
async function teeToken(k: Keypair): Promise<string> {
  const ch = await (await fetch(`${TEE_URL}/auth/challenge?pubkey=${k.publicKey.toBase58()}`)).json();
  const sig = ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), k.secretKey.subarray(0, 32));
  const r = await fetch(`${TEE_URL}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: k.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(sig) }) });
  const j = await r.json();
  if (!j.token) throw new Error('TEE login failed');
  return j.token;
}
const game = TEE_MODE ? new Connection(`${TEE_URL}?token=${await teeToken(owner)}`, 'confirmed') : base;

const profile = pda([Buffer.from('profile'), owner.publicKey.toBuffer()]);
const head = pda([Buffer.from('tfight'), owner.publicKey.toBuffer()]);
const slices = [0, 1, 2].map((i) => pda([Buffer.from('tslice'), owner.publicKey.toBuffer(), u16(i)]));
const big = pda([Buffer.from('tbig'), owner.publicKey.toBuffer()]);

type Sent = { sig: string; cu: number; fee: number; err: unknown; logs: string[] };
async function send(c: Connection, ixs: TransactionInstruction[], cuLimit = 1_400_000): Promise<Sent> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }), ...ixs);
  tx.feePayer = owner.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(owner);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 200; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break;
    await sleep(300);
  }
  let t = null;
  for (let i = 0; i < 20 && !t; i++) {
    t = await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
    if (!t) await sleep(300);
  }
  return { sig, cu: t?.meta?.computeUnitsConsumed ?? -1, fee: t?.meta?.fee ?? -1, err: t ? t.meta?.err ?? null : 'no tx', logs: t?.meta?.logMessages ?? [] };
}
const errText = (s: Sent) => (s.err ? `${JSON.stringify(s.err)} ${s.logs.filter((l) => /Error|error|failed/.test(l)).slice(-2).join(' | ')}` : '');

// ---------------- the fight header (public; the client reads it to know what to do next) ----------------
type Head = { fightId: bigint; ticks: number; hp: number[]; foeHp: number; foeMax: number; cursor: number; restarts: number; status: number; end: number; outHash: number };
async function readHead(): Promise<Head | null> {
  const a = await game.getAccountInfo(head, 'confirmed');
  if (!a || a.data.length < 400) return null;
  const d = Buffer.from(a.data);
  const i64 = (o: number) => Number(d.readBigInt64LE(o));
  // FightHead (repr C): fight_id 0, ticks 8, hp 16..40, foe_hp 40, foe_max 48, breaks 56, start_slot 64, owner 72,
  // magic 104, engine_tag 108, cursor 112, season 116, day 120, seed 124, out_hash 128, restarts 132, layout 136,
  // status 138, floor 139, end 140, nraised 141
  return { fightId: d.readBigUInt64LE(0), ticks: i64(8), hp: [i64(16), i64(24), i64(32)], foeHp: i64(40), foeMax: i64(48), cursor: d.readUInt32LE(112), outHash: d.readUInt32LE(128), restarts: d.readUInt32LE(132), status: d[138], end: d[140] };
}

// ---------------- the driver ----------------
const fightKeys = () => [R(owner.publicKey, true), W(profile), W(head), W(slices[0]), W(slices[1]), W(slices[2])];
type Case = number[][];
const buildBytes = (e: number[]) => Buffer.from([e[0], e[1], ...e.slice(3)]);
const gearOf = (r: Case) => Buffer.from([0, 1, 2].flatMap((k) => [...r[1].slice(k * 6, k * 6 + 6), ...r[2].slice(k * 2, k * 2 + 2)]));
const supplyOf = (r: Case) => Buffer.from([r[0][5], r[0][6], r[0][7]]);
const startIx = (r: Case, floor: number, maxTicks: number) => ix('poc_fight_start', [buildBytes(r[3]), buildBytes(r[4]), buildBytes(r[5]), gearOf(r), supplyOf(r), u32(r[0][0]), u32(r[0][1]), u32(r[0][2]), u8(floor), u32(maxTicks)], fightKeys());
const stepIx = (id: bigint, cursor: number, maxTicks: number) => ix('poc_fight_step', [u64(id), u32(cursor), u32(maxTicks)], fightKeys());

/** play a fight to its end like the client: start once, then steps until the header says done; errors → re-read */
async function playFight(r: Case, floor: number, maxTicks = 0, cuLimit = 1_400_000, interruptAfter = 0) {
  const txs: Sent[] = [];
  const s = await send(game, [startIx(r, floor, maxTicks)], cuLimit);
  txs.push(s);
  if (s.err) throw new Error('start failed ' + errText(s));
  let h = await readHead();
  let fails = 0;
  while (h && h.status === 1) {
    if (interruptAfter && txs.length === interruptAfter) return { txs, h, interrupted: true };
    const st = await send(game, [stepIx(h.fightId, h.cursor, maxTicks)], cuLimit);
    txs.push(st);
    if (st.err && ++fails > 5) throw new Error('step keeps failing ' + errText(st));
    h = await readHead();
  }
  return { txs, h: h!, interrupted: false };
}
/** after a reload: nothing but the header, carry the fight on */
async function resume(maxTicks = 0) {
  const txs: Sent[] = [];
  let h = await readHead();
  while (h && h.status === 1) {
    txs.push(await send(game, [stepIx(h.fightId, h.cursor, maxTicks)]));
    h = await readHead();
  }
  return { txs, h: h! };
}

// ---------------- setup ----------------
const out: Record<string, unknown> = { mode, program: PROGRAM.toBase58() };
const balances = async (label: string) => {
  const b: Record<string, number> = { base: await base.getBalance(owner.publicKey) };
  if (TEE_MODE) b.tee = await game.getBalance(owner.publicKey).catch(() => -1);
  (out.balances ??= {} as Record<string, unknown>) && ((out.balances as Record<string, unknown>)[label] = b);
  return b;
};
if (!TEE_MODE) {
  await base.confirmTransaction(await base.requestAirdrop(owner.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed');
  const p = await send(base, [ix('init_profile', [], [W(owner.publicKey, true), W(profile), R(SystemProgram.programId)])]);
  if (p.err) throw new Error('init_profile ' + errText(p));
}
await balances('before setup');
const setupIx = (which: number, target: PublicKey) => ix('poc_fight_setup', [u8(which)], [W(owner.publicKey, true), W(target), R(SystemProgram.programId)]);
const delegateIx = (kind: number, acc: PublicKey, shard = 0) => ix('delegate', [u8(kind), u32(0), u16(shard)], [
  R(owner.publicKey, true), R(PROGRAM),
  W(pda([Buffer.from('buffer'), acc.toBuffer()])), W(pda([Buffer.from('delegation'), acc.toBuffer()], DLP)), W(pda([Buffer.from('delegation-metadata'), acc.toBuffer()], DLP)),
  W(acc), R(VALIDATOR), R(PROGRAM), R(DLP), R(SystemProgram.programId),
]);
const permissionIx = (kind: number, acc: PublicKey, shard = 0) => ix('set_permission', [u8(kind), u32(0), u16(shard)], [
  W(owner.publicKey, true), R(PROGRAM), W(acc), W(pda([Buffer.from('permission:'), acc.toBuffer()], PERMISSION_PROGRAM)), R(PERMISSION_PROGRAM), W(MAGIC_VAULT), R(MAGIC_PROGRAM),
]);
if (!(await base.getAccountInfo(head))) {
  const setup: Sent[] = [];
  setup.push(await send(base, [setupIx(255, head), setupIx(0, slices[0]), setupIx(1, slices[1]), setupIx(2, slices[2])]));
  if (TEE_MODE) {
    setup.push(await send(base, [delegateIx(K_TFIGHT, head), delegateIx(K_TSLICE, slices[0], 0)]));
    setup.push(await send(base, [delegateIx(K_TSLICE, slices[1], 1), delegateIx(K_TSLICE, slices[2], 2)]));
    for (let i = 0; i < 40 && !(await game.getAccountInfo(head).catch(() => null)); i++) await sleep(1500);
    setup.push(await send(game, [permissionIx(K_TFIGHT, head), permissionIx(K_TSLICE, slices[0], 0)]));
    setup.push(await send(game, [permissionIx(K_TSLICE, slices[1], 1), permissionIx(K_TSLICE, slices[2], 2)]));
  }
  out.setup = setup.map((s) => ({ fee: s.fee, cu: s.cu, err: errText(s) }));
  if (setup.some((s) => s.err)) { console.log(JSON.stringify(out, null, 1)); throw new Error('setup failed'); }
}
await balances('after setup');

// ---------------- (1) + (2): parity across cuts, compute per transaction ----------------
const rows: Case[] = fs.readFileSync(casesFile, 'utf8').trim().split('\n').map((l) => l.split(' | ').map((p) => p.split(' ').map(Number)));
const picks = fs.readFileSync(pickFile!, 'utf8').trim().split('\n').map((l) => l.trim().split(' ').map(Number)).slice(0, Number(nArg));
const parity: unknown[] = [];
let maxCu = 0, allSame = true, natural = 0;
const fees = new Map<number, number>();
const key = (h: Head) => `${h.end} ${h.ticks} ${h.hp.join(',')} ${h.foeHp}/${h.foeMax} #${h.outHash}`;
for (const [ci, fi] of picks) {
  const r = rows[ci];
  const one = await playFight(r, fi);
  const T = one.h.ticks;
  const two = await playFight(r, fi, Math.ceil(T / 2));
  const three = await playFight(r, fi, Math.ceil(T / 3));
  // the compute check splits it: a low limit per transaction (the reserve is 200K: ~200K of fight per chunk)
  const low = await playFight(r, fi, 0, 420_000);
  const runs = { one, two, three, low };
  const keys = Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, key(v.h)]));
  const same = new Set(Object.values(keys)).size === 1;
  allSame &&= same;
  if (one.txs.length > 1) natural++;
  for (const v of Object.values(runs)) for (const t of v.txs) { maxCu = Math.max(maxCu, t.cu); fees.set(t.fee, (fees.get(t.fee) ?? 0) + 1); }
  const row = { case: ci, floor: fi + 1, ticks: T, same, result: keys.one, chunks: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, v.txs.map((t) => t.cu)])) };
  parity.push(row);
  console.log(JSON.stringify(row));
}
out.fightTxFees = Object.fromEntries(fees); // lamports → number of fight transactions charged that
out.parity = { fights: picks.length, allSame, maxCuPerTx: maxCu, marginToLimit: 1_400_000 - maxCu, splitNaturallyAt14M: natural, rows: parity };

// ---------------- (3) retries, order, interruption ----------------
{
  const [ci, fi] = picks[0];
  const r = rows[ci];
  const ref = await playFight(r, fi);
  const T = ref.h.ticks;
  const res: Record<string, unknown> = {};
  // interrupted after the start (a page reload): resume from the header alone
  const cut = await playFight(r, fi, Math.ceil(T / 3), 1_400_000, 1);
  const h0 = await readHead();
  // no new fight while one runs
  const again = await send(game, [startIx(r, fi, 0)]);
  res.startWhileFighting = errText(again) || 'ACCEPTED (bad)';
  // out of order: a cursor ahead of the fight
  const ahead = await send(game, [stepIx(h0!.fightId, h0!.cursor + 1, 0)]);
  res.cursorAhead = errText(ahead) || 'ACCEPTED (bad)';
  // duplicate: the same step twice at once → one plays, the other is refused
  // (two different transactions: identical bytes would be one signature, dropped by the runtime itself)
  const [d1, d2] = await Promise.all([send(game, [stepIx(h0!.fightId, h0!.cursor, Math.ceil(T / 3))]), send(game, [stepIx(h0!.fightId, h0!.cursor, Math.ceil(T / 3))], 1_399_999)]);
  res.duplicate = { distinctSigs: d1.sig !== d2.sig, ok: [d1, d2].filter((x) => !x.err).length, refused: [d1, d2].filter((x) => x.err).map((x) => errText(x).match(/Error Code: (\w+)/)?.[1] ?? errText(x)) };
  // stale: the same (already played) step again
  const stale = await send(game, [stepIx(h0!.fightId, h0!.cursor, 0)]);
  res.staleRetry = errText(stale) || 'ACCEPTED (bad)';
  const rest = await resume(Math.ceil(T / 3));
  res.resumed = { interrupted: cut.interrupted, finished: ST[rest.h.status], same: key(rest.h) === key(ref.h), chunks: 1 + 1 + rest.txs.length };
  out.recovery = res;
  console.log(JSON.stringify(res));
}

// ---------------- (4) fees, (5) delegated accounts (TEE only) ----------------
if (TEE_MODE) {
  await balances('after fights');
  const one = await send(game, [stepIx(0n, 0, 0)]); // refused, but shows the fee of a TEE tx that fails
  out.failedTxFee = one.fee;
  const probe: Record<string, string> = {};
  const g = await send(game, [ix('poc_probe_grow', [i32(8)], [W(owner.publicKey, true), W(head), R(SystemProgram.programId)])]);
  probe.growDelegatedOnTee = errText(g) || `ok (${g.logs.find((l) => l.includes('probe grow')) ?? ''})`;
  if (!g.err) await send(game, [ix('poc_probe_grow', [i32(-8)], [W(owner.publicKey, true), W(head), R(SystemProgram.programId)])]);
  const tprobe = pda([Buffer.from('tprobe'), owner.publicKey.toBuffer()]);
  const c = await send(game, [ix('poc_probe_create', [], [W(owner.publicKey, true), W(tprobe), R(SystemProgram.programId)])]);
  probe.createOnTee = errText(c) || 'ok (an account made on the TEE)';
  if (!(await base.getAccountInfo(big))) {
    const mk = await send(base, [setupIx(254, big), ix('poc_probe_grow', [i32(10_240)], [W(owner.publicKey, true), W(big), R(SystemProgram.programId)])]);
    probe.makeBig20k = errText(mk) || 'ok (20,480 B on Solana)';
  }
  const dg = await send(base, [delegateIx(K_TBIG, big)]);
  probe.delegateBig20k = errText(dg) || 'ok (delegated)';
  out.probes = probe;
  console.log(JSON.stringify(probe));
}
fs.writeFileSync(`tower-chunk-${mode}.json`, JSON.stringify(out, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
console.log(`parity ${allSame ? 'SAME' : 'DIFFERENT'} over ${picks.length} fights; max CU per tx ${maxCu} (margin ${1_400_000 - maxCu}); written tower-chunk-${mode}.json`);
