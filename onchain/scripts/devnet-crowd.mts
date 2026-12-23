// 50 wallets (or more) in one season on DEVNET: the MagicBlock TEE and the real VRF oracle. The devnet twin of
// engine/bench/crowd-e2e.mts: nobody answers the randomness here. Wallets are made and funded from FUNDER, their keys
// are SAVED to KEYS before any SOL moves, and `--refund` sends what they still hold back.
//   ADMIN_KEY=<game admin> FUNDER=<keypair> KEYS=<file> PROGRAM_ID=<id> npx tsx onchain/scripts/devnet-crowd.mts <season> [wallets] [--refund]
// Checks: everyone joins; waves play and finish at the same time; players are met, bots only when nobody reached the
// day; wrong accounts refused; every result delivered once; a duel and a rematch against another wallet; every VRF request answered.
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { gameErrorOf } from '../../src/web/features/chain/chainErrors';
import { pacedFetch } from './paced-fetch.mjs';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';

const SEASON = Number(process.argv[2]), WALLETS = Number(process.argv[3]?.startsWith('--') ? 50 : (process.argv[3] ?? 50)), REFUND = process.argv.includes('--refund');
const { ADMIN_KEY, FUNDER, KEYS } = process.env;
if (!SEASON || !ADMIN_KEY || !FUNDER || !KEYS || !process.env.PROGRAM_ID) throw new Error('see the usage line');
const PROGRAM = new PublicKey(process.env.PROGRAM_ID);
const TEE = 'https://devnet-tee.magicblock.app', VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo');
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'), PERM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999'), MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz'), QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const FUND = Number(process.env.FUND_SOL ?? 0.06);
const key = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
const admin = key(ADMIN_KEY), funder = key(FUNDER);
// all calls of this script together: 2 a second to Solana, 20 a second to the TEE
const baseFetch = pacedFetch(Number(process.env.RPS ?? 2)), teeFetch = pacedFetch(Number(process.env.TEE_RPS ?? 20));
const base = new Connection(process.env.RPC ?? 'https://api.devnet.solana.com', { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: baseFetch });
/** one blockhash serves everyone for 15 s */
const hashes = new Map<Connection, { at: number; v: Promise<string> }>();
function blockhash(c: Connection) {
  const k = c === base ? base : pub, h = hashes.get(k);
  if (h && Date.now() - h.at < 15_000) return h.v;
  const v = retry(() => k.getLatestBlockhash('confirmed')).then((x) => x.blockhash);
  v.catch(() => hashes.delete(k));
  hashes.set(k, { at: Date.now(), v });
  return v;
}
const disc = (n: string) => crypto.createHash('sha256').update(`global:${n}`).digest().subarray(0, 8);
const u8 = (n: number) => Buffer.from([n & 255]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const at = (p: PublicKey, ...s: (string | Buffer)[]) => PublicKey.findProgramAddressSync(s.map((x) => Buffer.from(x as string)), p)[0];
const pda = (...s: (string | Buffer)[]) => at(PROGRAM, ...s);
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push([name, ok]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errOf = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return String((e as Error).message) || 'error'; } };
let retries = 0;
async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let k = 0; ; k++) try { return await f(); } catch (e) {
    if (k >= 15 || !/429|Too many|fetch failed|ECONN|ETIMEDOUT|socket|50[0234]|terminated|timeout/i.test(String(e))) throw e;
    retries++;
    await sleep(700 * (k + 1) + Math.random() * 800);
  }
}
const mk = (name: string, data: Buffer[], keys: Meta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
let nth = 0;
const ms: Record<string, number[]> = {};
async function sendIx(c: Connection, signer: Keypair, ixs: TransactionInstruction[], label: string, more: Keypair[] = []): Promise<string> {
  // (the price only makes every transaction's bytes differ)
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: ++nth }), ...ixs);
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = await blockhash(c);
  tx.sign(signer, ...more);
  const raw = tx.serialize(), t0 = Date.now();
  const sig = await retry(() => c.sendRawTransaction(raw, { skipPreflight: true }));
  for (let i = 0; Date.now() - t0 < 85_000; i++) {
    await sleep(c === base ? 4000 : 700);
    const s = (await retry(() => c.getSignatureStatuses([sig]))).value[0];
    if (s?.err) {
      const t = await retry(() => c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })).catch(() => null);
      throw new Error(`${label}: ${(t?.meta?.logMessages ?? []).join('\n').match(/Error Code: (\w+)/)?.[1] ?? gameErrorOf(JSON.stringify(s.err)) ?? JSON.stringify(s.err)}`);
    }
    if (s && s.confirmationStatus !== 'processed') { (ms[label] ??= []).push(Date.now() - t0); return sig; }
    if (c === base && i % 4 === 3) await retry(() => c.sendRawTransaction(raw, { skipPreflight: true })).catch(() => {});
  }
  throw new Error(`${label}: not confirmed in 85 s`);
}
/** at most `n` at a time */
async function pool<T, U>(xs: T[], n: number, f: (x: T) => Promise<U>): Promise<U[]> { const out: U[] = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } })); return out; }

const saved: number[][] = fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS, 'utf8')) : [];
while (saved.length < WALLETS) saved.push([...Keypair.generate().secretKey]);
fs.writeFileSync(KEYS, JSON.stringify(saved));
const kps = saved.slice(0, WALLETS).map((s) => Keypair.fromSecretKey(Uint8Array.from(s)));
const balances = async () => (await retry(() => base.getMultipleAccountsInfo(kps.map((k) => k.publicKey)))).map((a) => a?.lamports ?? 0);
if (REFUND) {
  // the funder pays the fee, so every wallet empties to exactly 0 (less than the rent minimum, but not 0, is refused)
  const b = await balances(), full = kps.map((k, i) => ({ k, l: b[i] })).filter((x) => x.l > 0);
  let sent = 0;
  for (let i = 0; i < full.length; i += 6) {
    const part = full.slice(i, i + 6);
    await sendIx(base, funder, part.map((x) => SystemProgram.transfer({ fromPubkey: x.k.publicKey, toPubkey: funder.publicKey, lamports: x.l })), 'refund', part.map((x) => x.k));
    sent += part.reduce((n, x) => n + x.l, 0);
  }
  console.log(`sent ${sent / 1e9} SOL back to the funder`);
  process.exit(0);
}
async function login(k: Keypair): Promise<Connection> {
  return retry(async () => {
    const ch = await (await teeFetch(`${TEE}/auth/challenge?pubkey=${k.publicKey.toBase58()}`)).json();
    const signature = bs58.encode(ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), k.secretKey.subarray(0, 32)));
    const r = await teeFetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: k.publicKey.toBase58(), challenge: ch.challenge, signature }) });
    const j = await r.json().catch(() => ({}));
    if (!j.token) throw new Error(`TEE login 503 (${r.status})`);
    return new Connection(`${TEE}?token=${j.token}`, { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: teeFetch });
  });
}
const pub = await login(admin);
const acct = async (k: PublicKey, c = pub) => { const a = await retry(() => c.getAccountInfo(k, 'confirmed')); if (!a) throw new Error('not readable ' + k.toBase58()); return Buffer.from(a.data); };
const many = async (ks: PublicKey[]) => (await retry(() => pub.getMultipleAccountsInfo(ks, 'confirmed'))).map((a) => Buffer.from(a!.data));

// ---------- layouts (+ the 8-byte discriminator) ----------
const P = {
  runNo: 8 + 208, pendReq: 8 + 236, status: 8 + 253, lastDay: 8 + 255, lastKind: 8 + 257, pendState: 8 + 263, run: 8 + 268, lastOppSeat: 8 + 6403, vsN: 8 + 6406,
  duelRes: 8 + 6407, duelOppSeat: 8 + 6422, vs: 8 + 6423, candN: 8 + 6706, duelCandN: 8 + 6707, vsPost: 8 + 6712, cand: 8 + 6716, duelCand: 8 + 6844, lastOppOwner: 8 + 6972, duelOppOwner: 8 + 7004, vsOwner: 8 + 7036,
};
const IX = { total: 8 + 8, count: 8 + 20, refs: 8 + 40, perDay: 14, days: 20 };
const BD = { wins: 8 + 12, losses: 8 + 14, ghosts: 8 + 48 };
const ST = { IDLE: 0, RUN: 2, ENDED: 3 };
const keysIn = (d: Buffer, o: number, n: number) => Array.from({ length: n }, (_, i) => new PublicKey(d.subarray(o + 32 * i, o + 32 * i + 32)));
/** the runs a Builds keeps */
const runsIn = (b: Buffer) => [0, 1, 2, 3, 4].map((k) => BD.ghosts + 12 * k).filter((r) => b[r + 10] === 1).map((r) => ({ no: b.readUInt32LE(r), end: b[r + 8], rules: b[r + 11] }));

// ---------- the season (made by devnet-new-season.mts) ----------
const S = { season: pda('season', u32(SEASON)), runs: pda('runs', u32(SEASON), u16(0)), runsSprint: pda('runs', u32(SEASON), u16(1)), ranking: pda('ranking', u32(SEASON)), ss: pda('season_secret', u32(SEASON)) };
const vrfTail = [W(QUEUE), R(pda('identity')), R(VRF), R(SYSVAR_SLOT_HASHES_PUBKEY), sys];
const buildsOf = (o: PublicKey) => pda('builds', u32(SEASON), o.toBuffer());
type Who = { k: Keypair; id: string; c: Connection; pl: PublicKey; sec: PublicKey; builds: PublicKey; profile: PublicKey };
const keysPS = (w: Who) => [W(w.k.publicKey, true), W(w.pl), W(w.sec), R(S.season)];
const keysReq = (w: Who, met: PublicKey[]) => [W(w.k.publicKey, true), W(w.pl), R(w.sec), R(S.runs), R(S.season), ...vrfTail, ...met.map((o) => R(buildsOf(o)))];
const keysFinish = (w: Who, met: PublicKey[]) => [W(w.k.publicKey, true), W(w.pl), W(w.sec), W(w.builds), W(S.runs), W(S.runsSprint), W(S.ranking), W(w.profile), R(S.season), ...met.map((o) => W(buildsOf(o)))];
const send = (w: Who, name: string, data: Buffer[], keys: Meta[], label = name) => sendIx(w.c, w.k, [mk(name, data, keys)], label);
const mine = (w: Who) => acct(w.pl, w.c);
/** wait for the VRF oracle's callback */
async function answered(w: Who, done: (d: Buffer) => boolean, label: string) {
  for (const t0 = Date.now(); ; ) {
    const d = await mine(w);
    if (done(d)) { (ms[label] ??= []).push(Date.now() - t0); return d; }
    if (Date.now() - t0 > 120_000) throw new Error(`${label}: no VRF answer in 120 s`);
    await sleep(1000);
  }
}
const begin = async (w: Who, kind: string) => {
  await send(w, kind, kind === 'begin_guided' ? [u32(crypto.randomInt(2 ** 31))] : [], [W(w.k.publicKey, true), W(w.pl), W(w.sec), R(S.ss), R(S.season), R(S.runs), W(w.profile), ...vrfTail]);
  await answered(w, (d) => d[P.status] === 1, 'VRF run start');
  await send(w, 'pick_hero', [u8(crypto.randomInt(3))], [...keysPS(w), W(w.profile)]);
};
type Fight = { me: string; day: number; rolled: number; ghost: boolean; opp: string; ok: boolean; req0?: number; req1?: number; prevDay?: number; runDay?: number; guided?: boolean; afterLc?: boolean; short?: number };
const fights: Fight[] = [];
/** wallets whose last chance came right after their last fight */
const lastChance = new Set<string>();
async function random(w: Who, code: number, a = 0) {
  const d = await mine(w);
  const met = code === 10 ? keysIn(d, P.cand, d[P.candN]) : [];
  if (code === 7) lastChance.add(w.id);
  // rolled wallets with no run that reaches this fight's day (day = the last one fought + 1)
  const short = met.length ? (await many(met.map(buildsOf))).filter((b) => !runsIn(b).some((r) => r.rules === 0 && r.end > d[P.lastDay])).length : 0;
  await send(w, 'request_action', [u8(code), u8(a), u8(0)], keysReq(w, met), code === 10 ? 'fight request' : 'roll request');
  const q = await answered(w, (x) => x[P.pendState] === 0, code === 10 ? 'VRF fight' : 'VRF roll');
  if (code !== 10) return;
  const day = q[P.lastDay], ghost = q[P.lastKind] === 1, opp = ghost ? keysIn(q, P.lastOppOwner, 1)[0] : null;
  fights.push({ me: w.id, day, rolled: met.length, short, afterLc: lastChance.delete(w.id), ghost, opp: opp?.toBase58() ?? '', guided: d[8 + 6705] === 1, req0: d.readUInt32LE(P.pendReq), req1: q.readUInt32LE(P.pendReq), prevDay: d[P.lastDay], runDay: d[P.run + 20], ok: (!opp || met.some((o) => o.equals(opp))) && (q[P.lastOppSeat] === 1) === ghost });
}
/** the wallets that still need this run's results */
const opponents = (d: Buffer, after: boolean) => {
  const out: PublicKey[] = [];
  for (let f = 0; f < 24; f++) {
    if (!(after ? (d.readUInt32LE(P.vsPost) >>> f) & 1 : f < d[P.vsN] && d[P.vs + 4 * f + 3] !== 1)) continue;
    const [o] = keysIn(d, P.vsOwner + 32 * f, 1);
    if (!out.some((x) => x.equals(o))) out.push(o);
  }
  return out;
};
let results = 0;
/** results each wallet had before this run of the script */
const before0 = new Map<string, number>();
const resultsOf = (b: Buffer) => b.readUInt16LE(BD.wins) + b.readUInt16LE(BD.losses);
const errors: string[] = [];
const STOP = Date.now() + 60 * 60_000;
/** play until the run ends (not finished): returns its Player bytes */
async function play(w: Who, kind = 'begin_run') {
  const st0 = (await mine(w))[P.status];
  // a run an earlier, interrupted call left: go on with it
  if (st0 === 5) await answered(w, (d) => d[P.status] === 1, 'VRF run start');
  if (st0 === 5 || st0 === 1) await send(w, 'pick_hero', [u8(0)], [...keysPS(w), W(w.profile)]);
  if (st0 === ST.RUN) await answered(w, (d) => d[P.pendState] === 0, 'VRF roll');
  const e0 = st0 === ST.IDLE ? await errOf(() => begin(w, kind)) : '';
  // (a rerun the same day: the free Ranked run is spent)
  if (/NoRuns/.test(e0)) await begin(w, 'begin_casual'); else if (e0) throw new Error(e0);
  for (let step = 0; step < 200 && Date.now() < STOP; step++) {
    const d = await mine(w);
    if (d[P.status] !== ST.RUN) break;
    const phase = d[P.run + 21];
    if (phase === 1) { await send(w, 'act', [u8(11), u8(0), u8(0)], keysPS(w)); continue; }
    if (phase === 2) { await random(w, 7); continue; }
    if (phase === 3) { await random(w, 8, d[P.run + 25] ? 0 : -1); continue; }
    if (phase !== 0) break;
    await Promise.all([0, 1].map((k) => send(w, 'act', [u8(0), u8(k), u8(-1)], keysPS(w)).catch(() => {})));
    await random(w, 10);
  }
  const d = await mine(w);
  for (let f = 0; f < d[P.vsN]; f++) if (d[P.vs + 4 * f + 3] !== 1) results++;
  return d;
}
const post = async (w: Who) => {
  for (;;) {
    const met = opponents(await mine(w), true).slice(0, 12);
    if (!met.length) return;
    await send(w, 'post_defense', [], [R(w.k.publicKey, true), W(w.pl), ...met.map((o) => W(buildsOf(o)))]);
  }
};
const finish = async (w: Who, take = 4) => { await send(w, 'finish_run', [], keysFinish(w, opponents(await mine(w), false).slice(0, take))); };
const kindArgs = (k: number) => [u8(k), u32(SEASON), u16(0)];
const delegateIx = (o: PublicKey, kind: number, a: PublicKey) => mk('delegate', kindArgs(kind), [R(o, true), R(PROGRAM), W(pda('buffer', a.toBuffer())), W(at(DLP, 'delegation', a.toBuffer())), W(at(DLP, 'delegation-metadata', a.toBuffer())), W(a), R(VALIDATOR), R(PROGRAM), R(PROGRAM), R(DLP), sys]);
const permIx = (o: PublicKey, kind: number, a: PublicKey) => mk('set_permission', kindArgs(kind), [W(o, true), R(PROGRAM), W(a), W(at(PERM, 'permission:', a.toBuffer())), R(PERM), W(VAULT), R(MAGIC), R(PROGRAM)]);

try {
  // ---------- fund, join ----------
  const b0 = await balances(), poor = kps.filter((_, i) => b0[i] < FUND * 1e9 * 0.5);
  const accs = (k: Keypair) => ({ pl: pda('player', u32(SEASON), k.publicKey.toBuffer()), sec: pda('secret', u32(SEASON), k.publicKey.toBuffer()), builds: buildsOf(k.publicKey), profile: pda('profile', k.publicKey.toBuffer()) });
  const have = (await retry(() => base.getMultipleAccountsInfo(kps.map((k) => accs(k).pl)))).map(Boolean);
  const need = poor.filter((k) => !have[kps.indexOf(k)]);
  for (let i = 0; i < need.length; i += 15) await sendIx(base, funder, need.slice(i, i + 15).map((k) => SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: k.publicKey, lamports: Math.round(FUND * 1e9) })), 'fund');
  const before = await balances(), t0 = Date.now();
  const joined = await pool(kps, 3, (k) => errOf(async () => {
    const a = accs(k), o = k.publicKey;
    if (have[kps.indexOf(k)]) return;
    await sendIx(base, k, [mk('init_player', [u32(SEASON)], [W(o, true), W(a.pl), W(a.sec), W(a.builds), sys, R(S.season)]), mk('init_profile', [], [W(o, true), W(a.profile), sys]),
      ...([[0, a.pl], [1, a.sec], [11, a.builds], [5, a.profile]] as const).map(([n, x]) => delegateIx(o, n, x))], 'join (Solana)');
  }));
  const after = await retry(() => base.getMultipleAccountsInfo(kps.map((k) => accs(k).pl)));
  after.forEach((a, i) => { if (a?.owner.equals(DLP)) joined[i] = ''; });
  const paid = (await balances()).map((x, i) => before[i] - x).filter((x) => x > 0);
  check(`${WALLETS} wallets join one season`, joined.every((e) => !e), joined.find(Boolean) ?? `${((Date.now() - t0) / 1000).toFixed(0)} s; each paid ${[...new Set(paid)].map((x) => x / 1e9).join(' / ')} SOL (no Tower, no name)`);
  const ws: Who[] = (await pool(kps, 3, async (k) => {
    const a = accs(k), c = await login(k), o = k.publicKey, w = { k, id: o.toBase58(), c, ...a };
    for (let i = 0; ; i++) { if (await retry(() => c.getAccountInfo(a.builds))) break; if (i > 60) throw new Error('Builds not on the TEE'); await sleep(1000); }
    const e = await errOf(() => sendIx(c, k, ([[0, a.pl], [1, a.sec], [11, a.builds], [5, a.profile]] as const).map(([n, x]) => permIx(o, n, x)), 'approve (TEE)'));
    if (e && !have[kps.indexOf(k)]) throw new Error(e);
    return w;
  }));
  check('every wallet reads its own private account on the TEE, a stranger does not', (await mine(ws[0])).length === 7816 && !(await ws[1].c.getAccountInfo(ws[0].pl).catch(() => null)));

  // ---------- a beginner's guided run: its training fight is the one callback that once passed the oracle's CU ----------
  if ((await mine(ws.at(-1)!)).readUInt32LE(P.runNo) === 0) {
    const g = ws.at(-1)!;
    await begin(g, 'begin_guided');
    let q = await mine(g);
    for (let i = 0; i < 4 && q[P.run + 21] !== 0; i++) { await send(g, 'act', [u8(11), u8(0), u8(0)], keysPS(g)); q = await mine(g); }
    await random(g, 10);
    q = await mine(g);
    check('a guided run: the training fight (a fixed bot) is answered by the real oracle', q[8 + 6705] === 2 && q[P.lastKind] === 2, `status ${q[P.status]}`);
  }

  // ---------- waves: each plays at the same time ----------
  const n1 = Math.min(10, Math.ceil(WALLETS / 5));
  const waves = [ws.slice(0, n1), ws.slice(n1)].filter((x) => x.length);
  let fin: string[] = [];
  // an earlier, interrupted call: its finished runs are saved, its pending results written
  let resumed = 0;
  await pool(ws, 5, async (w) => { const d = await mine(w); if (d[P.status] === ST.ENDED) await finish(w); await post(w); if (d[P.status] !== ST.IDLE) resumed++; });
  if (resumed) console.log(`  ${resumed} wallets go on from an interrupted run`);
  // results other runs of this script left in these Builds
  {
    const index = await acct(S.runs), ids = new Set(ws.map((w) => w.id));
    for (let d = 0; d < IX.days; d++) for (let q = 0; q < index[IX.count + d]; q++) { const o = IX.refs + 36 * (d * IX.perDay + q); ids.add(new PublicKey(index.subarray(o, o + 32)).toBase58()); }
    const list = [...ids];
    for (let i = 0; i < list.length; i += 50) (await many(list.slice(i, i + 50).map((o) => buildsOf(new PublicKey(o))))).forEach((b, n) => before0.set(list[i + n], resultsOf(b)));
  }
  for (const [i, wave] of waves.entries()) {
    const from = fights.length, t = Date.now();
    const done = await Promise.all(wave.map((w) => errOf(() => play(w))));
    const t1 = Date.now();
    fin = await Promise.all(wave.map((w) => errOf(async () => { await finish(w); await post(w); })));
    const f = fights.slice(from), bots = f.filter((x) => !x.ghost).length;
    const bad = [...done, ...fin].filter(Boolean);
    errors.push(...bad);
    check(`wave ${i + 1}: ${wave.length} wallets play and finish at the same time`, !bad.length, `${f.length} fights, ${bots} against bots, play ${((t1 - t) / 1000).toFixed(0)} s, all finished in ${((Date.now() - t1) / 1000).toFixed(1)} s${bad.length ? ` · ${bad.length} errors: ${[...new Set(bad)].slice(0, 5).join(' | ')}` : ''}`);
  }
  check('a player is met whenever the program rolled wallets, a bot only when nobody reached the day', fights.every((f) => f.ghost === f.rolled > 0 || f.guided), `${fights.filter((f) => f.ghost).length} of ${fights.length} fights against players`);
  { const odd = fights.filter((f) => f.ghost !== f.rolled > 0); if (odd.length) console.log('  odd:', JSON.stringify(odd.slice(0, 4))); }
  { const lc = fights.filter((f) => f.afterLc), off = fights.filter((f) => f.short);
    check('every rolled wallet had reached the day of the fight, also after a last chance', !off.length && lc.length > 0, `${fights.length} fights, ${lc.length} right after a last chance (${lc.filter((f) => f.ghost).length} against players); ${off.length} with a wallet that had not, ${off.filter((f) => f.afterLc).length} of them after a last chance`); }
  check('nobody meets their own run; every opponent is a rolled wallet', fights.every((f) => f.opp !== f.me && f.ok));
  const last = fights.filter((f) => waves.at(-1)!.some((w) => w.id === f.me));
  console.log(`  last wave: ${new Set(last.filter((f) => f.ghost).map((f) => f.opp)).size} different opponents; days fought ${Math.min(...last.map((f) => f.day))}-${Math.max(...last.map((f) => f.day))}`);
  // ---------- the books balance ----------
  // (a live season has other players too: they may be met, and file runs and results of their own)
  const books = async (what: string, wallets: Who[]) => {
    const index = await acct(S.runs), mineIds = new Set(wallets.map((w) => w.id));
    const listed: { o: string; no: number; day: number }[] = [];
    for (let d = 0; d < IX.days; d++) for (let k = 0; k < index[IX.count + d]; k++) {
      const o = IX.refs + 36 * (d * IX.perDay + k);
      listed.push({ o: new PublicKey(index.subarray(o, o + 32)).toBase58(), no: index.readUInt32LE(o + 32), day: d + 1 });
    }
    const all = [...new Set([...mineIds, ...before0.keys(), ...listed.map((x) => x.o), ...fights.map((f) => f.opp).filter(Boolean)])];
    const builds = new Map<string, Buffer>();
    for (let i = 0; i < all.length; i += 50) (await many(all.slice(i, i + 50).map((o) => buildsOf(new PublicKey(o))))).forEach((b, n) => builds.set(all[i + n], b));
    const bad = listed.filter((x) => !runsIn(builds.get(x.o)!).some((r) => r.no === x.no && r.end === x.day)).length;
    const others = all.length - mineIds.size;
    check(`${what}: every run in the index is one its owner's Builds keep`, bad === 0 && listed.length > 0, `${listed.length} runs listed, ${listed.filter((x) => !mineIds.has(x.o)).length} of other players`);
    const got = all.reduce((n, o) => n + resultsOf(builds.get(o)!) - (before0.get(o) ?? 0), 0);
    // others who play at the same time add results of their own: never fewer than ours, and exactly ours when alone
    check(`${what}: every result reached the opponent's Builds`, others ? got >= results : got === results, `${got} delivered, ${results} from these wallets${others ? ` (${others} other players in the season)` : ''}`);
  };
  await books('after the waves', ws);


  // ---------- the accounts can't be chosen ----------
  const a = ws[0];
  await begin(a, 'begin_casual');
  let d = await mine(a);
  while (d[P.run + 21] === 1) { await send(a, 'act', [u8(11), u8(0), u8(0)], keysPS(a)); d = await mine(a); }
  const met = keysIn(d, P.cand, d[P.candN]);
  const other = ws.find((w) => w !== a && !met.some((o) => o.equals(w.k.publicKey)));
  check('day 1: wallets rolled, all different, not me', met.length > 0 && new Set(met.map(String)).size === met.length && !met.some((o) => o.equals(a.k.publicKey)), `${met.length} rolled`);
  const ask = (m: PublicKey[]) => errOf(() => send(a, 'request_action', [u8(10), u8(0), u8(0)], keysReq(a, m)));
  const wrong = [await ask(met.slice(1)), await ask([]), await ask([a.k.publicKey, ...met.slice(1)]), ...(other ? [await ask([other.k.publicKey, ...met.slice(1)]), await ask([...met, other.k.publicKey])] : []), ...(met.length > 1 ? [await ask([...met].reverse())] : [])];
  check('a fight that names other accounts than the rolled ones is refused', wrong.every((e) => /WrongOpponent/.test(e)), wrong.join(' | '));
  const twice = await Promise.all([ask(met), ask(met)]);
  check('two requests at the same moment: exactly one lands', twice.filter((e) => !e).length === 1, twice.join(' | '));
  await answered(a, (x) => x[P.pendState] === 0, 'VRF fight');
  { const q = await mine(a); if (q[P.lastKind] === 1 || q[P.lastDay]) fights.push({ me: a.id, day: q[P.lastDay], rolled: met.length, ghost: q[P.lastKind] === 1, opp: '', ok: true }); }

  // ---------- an interrupted finish: the results wait, a new run too ----------
  for (let i = 0; i < 120; i++) {
    d = await mine(a);
    if (d[P.status] !== ST.RUN) break;
    const ph = d[P.run + 21];
    if (ph === 1) await send(a, 'act', [u8(11), u8(0), u8(0)], keysPS(a));
    else await random(a, ph === 2 ? 7 : ph === 3 ? 8 : 10, ph === 3 && !d[P.run + 25] ? -1 : 0);
  }
  for (let f = 0; f < d[P.vsN]; f++) if (d[P.vs + 4 * f + 3] !== 1) results++;
  await finish(a, 0);
  check('finish_run without the opponents\' Builds: a new run is refused until they are written', opponents(await mine(a), true).length > 0 && /DefensePending/.test(await errOf(() => begin(a, 'begin_casual'))));
  await post(a);
  if (waves.length > 1 && fights.length) await books('after post_defense', ws);

  // ---------- a duel, then a rematch against a wallet of another group ----------
  await send(a, 'duel_roll', [u8(0)], [R(a.k.publicKey, true), W(a.pl), R(a.builds), R(S.runs), R(S.season), R(S.ss)]);
  d = await mine(a);
  const dm = keysIn(d, P.duelCand, d[P.duelCandN]);
  const duelKeys = (w: Who, m: PublicKey[]) => [R(w.k.publicKey, true), W(w.pl), W(w.builds), W(w.profile), R(S.season), R(S.ss), ...m.map((o) => R(buildsOf(o)))];
  const badDuel = await errOf(() => send(a, 'duel', [u8(0), u16(0)], duelKeys(a, dm.slice(1))));
  await send(a, 'duel', [u8(0), u16(0)], duelKeys(a, dm));
  d = await mine(a);
  check('a duel: other accounts refused, then a rolled player is met', /WrongOpponent/.test(badDuel) && d[P.duelOppSeat] === 1 && dm.some((o) => o.equals(keysIn(d, P.duelOppOwner, 1)[0])) && d[P.duelRes] > 0, badDuel);
  let rematch = 'no lost defense whose attacker still keeps that run';
  let rok = false;
  for (const w of ws) {
    const b = await acct(w.builds);
    // DefEntry: t u32, opp_run u32, opp 32, n u16, day, flags (1 won, 2 rematched), hero, opp_hero
    for (let e = 0; e < 4 && !rok; e++) {
      const o = 8 + 48 + 1600 + 48 * e, n = b.readUInt16LE(o + 40), fl = b[o + 43];
      if (!n || fl & 3) continue;
      const foe = new PublicKey(b.subarray(o + 8, o + 40));
      if (!runsIn(await acct(buildsOf(foe))).some((r) => r.no === b.readUInt32LE(o + 4))) continue;
      const x = await errOf(() => send(w, 'duel', [u8(1), u16(n)], duelKeys(w, [foe]), 'rematch'));
      if (x) { rematch = x; continue; }
      const q = await mine(w);
      rok = keysIn(q, P.duelOppOwner, 1)[0].equals(foe) && q[P.duelRes] > 0 && !!(await errOf(() => send(w, 'duel', [u8(1), u16(n)], duelKeys(w, [foe]), 'rematch')));
      rematch = `${w.id.slice(0, 4)} against ${foe.toBase58().slice(0, 4)}, day ${b[o + 42]}; a second rematch of the same result is refused`;
    }
    if (rok) break;
  }
  check('a rematch against the attacker', rok, rematch);

  // the TEE hides what a transaction used (logs and compute are blank for everyone), so the 300,000 CU limit shows only
  // as an answer that never comes: `answered` fails after 120 s
  const asked = (ms['VRF fight'] ?? []).length + (ms['VRF roll'] ?? []).length + (ms['VRF run start'] ?? []).length;
  check('every VRF request of every wallet was answered', !errors.some((e) => /no VRF answer/.test(e)), `${asked} answers`);
} catch (e) {
  check('devnet crowd', false, String((e as Error).stack ?? e).slice(0, 600));
}
const pc = (v: number[], q: number) => [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(v.length * q))];
console.log('\nms (median / p95 / max / count)');
for (const [k, v] of Object.entries(ms).sort()) console.log(`  ${k.padEnd(18)} ${pc(v, 0.5)} / ${pc(v, 0.95)} / ${Math.max(...v)} / ${v.length}`);
const ok = checks.filter(([, v]) => v).length;
console.log(`calls: Solana ${baseFetch.stats.calls} (${baseFetch.stats.limited} refused with 429), TEE ${teeFetch.stats.calls} (${teeFetch.stats.limited}) · retried after an error: ${retries}\n\n${ok}/${checks.length} checks passed`);
process.exit(ok === checks.length ? 0 : 1);
