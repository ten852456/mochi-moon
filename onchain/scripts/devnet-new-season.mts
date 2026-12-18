// Create, set up and start a season on devnet with the Game Admin key, patiently: the public devnet RPC rate-limits by
// IP (429) for minutes at a time, so EVERY call is retried with long waits, and a rerun resumes: what the chain
// already has (the season, its accounts, their delegation, the schedule) is skipped. The same steps as /admin →
// Seasons → New season (src/web/admin/seasonSetup.ts) and devnet-e2e.mts --ui.
//   ADMIN_KEY=<game admin keypair> DEVNET_KEYS=<file> npx tsx onchain/scripts/devnet-new-season.mts [--days 30] [--id N]
// --id N: continue season N (a Draft or Scheduled one made by an earlier run); default: a new one (Config.count + 1).
// The season secret is SAVED to DEVNET_KEYS (season_<id>) before the season is created, so a rerun can still set it.
// The running season, if any, is ended first only with --take-over.
// --shards N (default 1): pool shards 0 … N-1, made in order (init_pool: shard == GameSeason.pools), delegated and public
// on the TEE. Run again with a larger N on an Active season to add shards to it (layout 8). PROGRAM_ID=<id> for
// another program than the default devnet one.
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { lifecycle, parseSeason, STATE } from './season-lifecycle.mjs';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = process.env.RPC ?? 'https://api.devnet.solana.com', TEE = 'https://devnet-tee.magicblock.app';
const PROGRAM = new PublicKey(process.env.PROGRAM_ID ?? 'CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS');
const VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo');
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const PERMISSION_PROGRAM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const MAGIC_VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
const DAYS = Number(arg('--days') ?? 30), TAKE_OVER = process.argv.includes('--take-over'), SHARDS = Math.max(1, Number(arg('--shards') ?? 1));
if (!process.env.ADMIN_KEY || !process.env.DEVNET_KEYS) throw new Error('set ADMIN_KEY=<game admin keypair> and DEVNET_KEYS=<file>');
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY, 'utf8'))));
const KEYS = process.env.DEVNET_KEYS;
const saved: Record<string, unknown> = fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS, 'utf8')) : {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** retry anything the RPC refuses for its rate limit (429) or a passing network error: up to ~10 minutes */
async function retry<T>(what: string, f: () => Promise<T>): Promise<T> {
  for (let k = 0; ; k++) {
    try {
      return await f();
    } catch (e) {
      const m = String((e as Error).message ?? e);
      if (k >= 40 || !/429|rate limit|Too many|fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(m)) throw e;
      if (k % 5 === 0) console.log(`   ${what}: the RPC is busy (rate limit), waiting…`);
      await sleep(Math.min(5000 * (k + 1), 20_000));
    }
  }
}
const base = new Connection(BASE, { commitment: 'confirmed', disableRetryOnRateLimit: true });
const LC = lifecycle(base, PROGRAM);
const u8 = (n: number) => Buffer.from([n]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest();
const disc = (n: string) => sha(Buffer.from('global:' + n)).subarray(0, 8);
const pdaOf = (seeds: Buffer[], p = PROGRAM) => PublicKey.findProgramAddressSync(seeds, p)[0];
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const mk = (name: string, data: Buffer[], keys: Meta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });

async function send(c: Connection, ixs: TransactionInstruction[], label: string): Promise<string> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await retry(`${label} blockhash`, () => c.getLatestBlockhash('confirmed'))).blockhash;
  tx.sign(admin);
  const sig = await retry(`${label} send`, () => c.sendRawTransaction(tx.serialize(), { skipPreflight: true }));
  // poll gently (every 5 s; a rate-limited poll is just a missed look): the status method has its own, tighter limit
  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    const st = await c.getSignatureStatuses([sig]).then((r) => r.value[0], () => undefined);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
      if (st.err) {
        const t = await retry(`${label} logs`, () => c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })).catch(() => null);
        throw new Error(`${label} failed ${JSON.stringify(st.err)} ${(t?.meta?.logMessages ?? []).filter((l) => /Error/.test(l)).slice(-2).join(' | ')}`);
      }
      console.log(`OK ${label} · ${sig}`);
      return sig;
    }
  }
  throw new Error(`${label}: not confirmed in 5 minutes (it may still land: run again, done steps are skipped)`);
}

// ---------- which season ----------
const cfg = await retry('Config', () => LC.readConfig());
if (!cfg) throw new Error('no Config on this program');
if (!cfg.admin.equals(admin.publicKey)) throw new Error(`ADMIN_KEY is not the Game Admin (${cfg.admin.toBase58()})`);
const ID = Number(arg('--id') ?? cfg.count + 1);
const sid = u32(ID), SHARD = 0;
const acc = {
  season: pdaOf([Buffer.from('season'), sid]), ss: pdaOf([Buffer.from('season_secret'), sid]), ranking: pdaOf([Buffer.from('ranking'), sid]),
  pool: pdaOf([Buffer.from('pool'), sid, u16(SHARD)]), monument: pdaOf([Buffer.from('monument'), sid]), board: pdaOf([Buffer.from('tboard'), sid]),
};
const secretHex = (saved[`season_${ID}`] as string | undefined) ?? crypto.randomBytes(32).toString('hex');
const secret = Buffer.from(secretHex, 'hex');
fs.writeFileSync(KEYS, JSON.stringify({ ...saved, [`season_${ID}`]: secretHex }));
console.log(`program ${PROGRAM.toBase58()} · season ${ID} · admin ${admin.publicKey.toBase58()} · balance ${(await retry('balance', () => base.getBalance(admin.publicKey))) / 1e9} SOL`);

const seasonNow = async () => { const a = await retry('season', () => base.getAccountInfo(acc.season, 'confirmed')); return a ? parseSeason(a.data) : null; };

// ---------- 1. Solana: the season, its accounts, the delegation ----------
let s = await seasonNow();
if (!s) {
  const start = Math.floor(Date.now() / 1000) - 60, end = start + Math.round(DAYS * 86400);
  await send(base, [LC.ix.create(admin.publicKey, ID, start, end, sha(secret)), LC.ix.initSecretAccount(admin.publicKey, ID)], 'create_season + season secret account');
  s = await seasonNow();
}
if (!s) throw new Error('the season is not there after create_season');
if (s.state !== STATE.DRAFT && s.state !== STATE.SCHEDULED && s.state !== STATE.ACTIVE) throw new Error(`season ${ID} is in state ${s.state}: not continued`);
const order = ['ss', 'ranking', 'pool', 'monument', 'board'] as const;
const infos = async () => { const a = await retry('accounts', () => base.getMultipleAccountsInfo(order.map((k) => acc[k]), 'confirmed')); return Object.fromEntries(order.map((k, i) => [k, a[i]])) as Record<(typeof order)[number], { owner: PublicKey } | null>; };
let have = await infos();
const inits = [];
if (!have.ss) inits.push(LC.ix.initSecretAccount(admin.publicKey, ID));
if (!have.ranking) inits.push(LC.ix.initRanking(admin.publicKey, ID));
if (!have.pool) inits.push(LC.ix.initPool(admin.publicKey, ID, SHARD));
if (!have.monument) inits.push(LC.ix.initMonument(admin.publicKey, ID));
if (!have.board) inits.push(LC.ix.initBoard(admin.publicKey, ID));
if (inits.length) await send(base, inits, 'ranking, pool, monument, Tower board');
// the other pool shards (1 … SHARDS-1), in order: GameSeason.pools says how many exist
const poolAt = (n: number) => pdaOf([Buffer.from('pool'), sid, u16(n)]);
const POOLS_AT = 8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 2 + 2 + 2 + 8 + 8 + 8 + 8 + 8 + 32;
const madePools = async () => (await retry('season', () => base.getAccountInfo(acc.season, 'confirmed')))!.data.readUInt16LE(POOLS_AT);
for (let n = await madePools(); n < SHARDS; n = await madePools()) {
  const batch = Array.from({ length: Math.min(4, SHARDS - n) }, (_, i) => LC.ix.initPool(admin.publicKey, ID, n + i));
  await send(base, batch, `pool shards ${n}…${n + batch.length - 1}`);
}
const extra = Array.from({ length: SHARDS - 1 }, (_, i) => i + 1);
const kindArgs = (k: number, shard = SHARD) => [u8(k), sid, u16(shard)];
const delegateIx = (kind: number, a: PublicKey, withSeason: boolean, shard = SHARD) => mk('delegate', kindArgs(kind, shard), [
  R(admin.publicKey, true), R(withSeason ? acc.season : PROGRAM),
  W(pdaOf([Buffer.from('buffer'), a.toBuffer()])), W(pdaOf([Buffer.from('delegation'), a.toBuffer()], DLP)), W(pdaOf([Buffer.from('delegation-metadata'), a.toBuffer()], DLP)),
  W(a), R(VALIDATOR), R(withSeason ? LC.config : PROGRAM), R(PROGRAM), R(DLP), R(SystemProgram.programId),
]);
const permissionIx = (kind: number, a: PublicKey, withSeason: boolean, shard = SHARD) => mk('set_permission', kindArgs(kind, shard), [
  W(admin.publicKey, true), R(withSeason ? acc.season : PROGRAM), W(a), W(pdaOf([Buffer.from('permission:'), a.toBuffer()], PERMISSION_PROGRAM)), R(PERMISSION_PROGRAM), W(MAGIC_VAULT), R(MAGIC_PROGRAM),
  R(withSeason ? LC.config : PROGRAM),
]);
const KIND = { ss: 2, pool: 3, ranking: 4, monument: 6, board: 9 } as const;
have = await infos();
const dels = order.filter((k) => !have[k]?.owner.equals(DLP)).map((k) => delegateIx(KIND[k], acc[k], k === 'ss'));
const extraInfos = extra.length ? await retry('pools', () => base.getMultipleAccountsInfo(extra.map(poolAt), 'confirmed')) : [];
const freshPools = extra.filter((_, i) => !extraInfos[i]?.owner.equals(DLP));
dels.push(...freshPools.map((n) => delegateIx(KIND.pool, poolAt(n), false, n)));
for (let i = 0; i < dels.length; i += 3) await send(base, dels.slice(i, i + 3), 'delegate to the TEE');
if (!dels.length) console.log('OK already delegated');

// ---------- 2. TEE: permissions + the season secret ----------
const ch = await retry('TEE challenge', async () => (await fetch(`${TEE}/auth/challenge?pubkey=${admin.publicKey.toBase58()}`)).json());
const sig = ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), admin.secretKey.subarray(0, 32));
const login = await retry('TEE login', async () => (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: admin.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(sig) }) })).json());
if (!login.token) throw new Error('TEE login ' + JSON.stringify(login));
const tee = new Connection(`${TEE}?token=${login.token}`, { commitment: 'confirmed', disableRetryOnRateLimit: true });
for (let i = 0; ; i++) {
  const seen = await retry('TEE accounts', () => tee.getMultipleAccountsInfo([acc.pool, acc.ranking, acc.monument, acc.board, ...freshPools.map(poolAt)]));
  if (seen.every((a) => !!a)) break;
  if (i > 60) throw new Error('the season accounts did not reach the TEE in 3 minutes: run again');
  await sleep(3000);
}
// the TEE can need a moment after the delegation: a few tries (the season's own accounts: only on the first run)
const seasonPermsDone = s.state === STATE.ACTIVE;
for (let i = 0; !seasonPermsDone; i++) {
  try {
    await send(tee, [permissionIx(KIND.ss, acc.ss, true), permissionIx(KIND.pool, acc.pool, false), permissionIx(KIND.ranking, acc.ranking, false)], 'TEE permissions (season secret private; pool, ranking public)');
    await send(tee, [permissionIx(KIND.monument, acc.monument, false), permissionIx(KIND.board, acc.board, false)], 'TEE permissions (monument, Tower board public)');
    break;
  } catch (e) {
    if (i >= 10) throw e;
    console.log(`   permissions not yet (${String((e as Error).message).slice(0, 120)}): again in 10 s`);
    await sleep(10_000);
  }
}
// the new pool shards: public on the TEE, like shard 0
for (let i = 0; i < freshPools.length; i += 3) {
  const part = freshPools.slice(i, i + 3);
  for (let k = 0; ; k++) {
    try {
      await send(tee, part.map((n) => permissionIx(KIND.pool, poolAt(n), false, n)), `TEE permissions (pool shards ${part.join(', ')} public)`);
      break;
    } catch (e) {
      if (k >= 10) throw e;
      console.log(`   permissions not yet (${String((e as Error).message).slice(0, 120)}): again in 10 s`);
      await sleep(10_000);
    }
  }
}
if (!seasonPermsDone) try {
  await send(tee, [LC.ix.setSecret(admin.publicKey, ID, secret)], 'set_season_secret');
} catch (e) {
  if (!/"Custom":6000\b|BadStatus/.test(String((e as Error).message))) throw e;
  console.log('OK the TEE already holds the season secret');
}

// ---------- 3. Solana: schedule, (end the running season), activate ----------
s = (await seasonNow())!;
if (s.state === STATE.DRAFT) await send(base, [LC.ix.schedule(admin.publicKey, ID)], 'schedule_season');
s = (await seasonNow())!;
if (s.state === STATE.SCHEDULED) {
  const c2 = (await retry('Config', () => LC.readConfig()))!;
  if (c2.current) {
    const cur = await retry('current season', () => LC.readSeason(c2.current));
    if (cur && (cur.state === STATE.ACTIVE || cur.state === STATE.PAUSED)) {
      if (!TAKE_OVER) throw new Error(`season ${c2.current} is running: pass --take-over to end it, or start season ${ID} later`);
      await send(base, [LC.ix.end(admin.publicKey, c2.current)], `end_season ${c2.current}`);
    }
  }
  await send(base, [LC.ix.activate(admin.publicKey, ID, c2.current)], 'activate_season');
}
const done = (await retry('Config', () => LC.readConfig()))!;
s = (await seasonNow())!;
console.log(`season ${ID}: state ${s.state} (2 = Active) · Config current ${done.current} · pool shards ${await madePools()} · ends ${new Date(s.end * 1000).toISOString()}`);
