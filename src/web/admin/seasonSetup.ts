// /admin → Seasons → New season: the Game Admin creates and sets up a season from the page (it replaces
// `onchain/scripts/devnet-e2e.mts --ui`; docs/design/SEASON-ADMIN.md §11). The steps, in the order the program needs:
//   1. Solana: create_season (+ the hash of a new season secret) and init_season_secret; the ranking, the pool shards
//      (0 … shards-1; 6 seats each), monument and Tower board; `delegate` of them all to the TEE
//                                                                         → one wallet approval (signAllTransactions)
//   2. TEE login (the wallet signs the TEE's challenge)                   → one approval (signMessage)
//   3. TEE: `set_permission` (season secret private with no members; the others public) and set_season_secret
//                                                                         → one approval
//   4. Solana: schedule_season, end the running season (if asked), activate_season → one approval
// A Draft season (a setup stopped half-way: a closed tab, a refused step) is continued from the page: what is done is
// read from the chain and skipped. The season secret lives only in this tab (sessionStorage) until the TEE holds it;
// if it is gone, a new one is made and the Draft's commitment replaced (edit_season, Draft only).
// More players than the season's seats: `addPoolShards` adds shards to a running season (init_pool is allowed while
// it is Active or Paused; players take a seat in any shard of the season: join_pool).
// The program checks every signer and state: this page only builds the calls.
import '../features/chain/chainPolyfill';
import { confirmPolling } from '../features/chain/rpcFallback';
import bs58 from 'bs58';
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { esc } from '../ui/html';
import { S, type ConfigView, type SeasonRow } from '../features/chain/seasonConfig';

export interface SetupPhantom {
  signAllTransactions(txs: Transaction[]): Promise<Transaction[]>;
  signMessage(msg: Uint8Array, display?: 'utf8'): Promise<{ signature: Uint8Array }>;
}
export interface SetupNet { rpc: string; program: string; tee?: string; validator?: string }
export interface SetupCtx {
  c: Connection;
  program: PublicKey;
  config: PublicKey;
  cfg: ConfigView;
  rows: SeasonRow[];
  net: SetupNet;
  wallet: PublicKey;
  phantom: SetupPhantom;
  /** a line of progress for the page */
  log: (line: string) => void;
}
export interface SetupOpts {
  /** a Draft season to continue; else a new one (Config.count + 1) */
  draft?: SeasonRow;
  start: number;
  end: number;
  /** activate as soon as it is set up (else it stays Scheduled: activate it later from the list) */
  activate: boolean;
  /** end the running season first so this one starts now */
  takeOver: boolean;
  /** pool shards to make (6 seats each; shard 0 is the one activate_season checks) */
  shards: number;
}
/** a pool shard holds 6 players (pool.rs SEATS). The program makes shards in order (init_pool: shard == GameSeason.pools)
 * and caps them at MAX_POOL_SHARDS (10,922); MAX_SHARDS is only this page's batch size per season, not a rule. */
export const POOL_SEATS = 6;
export const MAX_SHARDS = 64;
/** GameSeason (borsh, season.rs): the u16 `pools` (shards made) after the fixed fields */
const SEASON_POOLS = 8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 2 + 2 + 2 + 8 + 8 + 8 + 8 + 8 + 32;
export const DEFAULT_SHARDS = 4;

const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const PERMISSION_PROGRAM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const MAGIC_VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
/** delegate / set_permission kinds (lib.rs) */
const K = { SEASON_SECRET: 2, POOL: 3, RANKING: 4, MONUMENT: 6, BOARD: 9 } as const;
const SHARD = 0;
/** what a season's setup costs the Game Admin on devnet (2026-12-09: accounts 0.044 + delegation records 0.015 + fees) */
export const SETUP_SOL = 0.06;

const enc = (s: string) => new TextEncoder().encode(s);
const le = (n: number | bigint, bytes: number) => {
  const b = new Uint8Array(bytes), d = new DataView(b.buffer);
  if (bytes === 2) d.setUint16(0, Number(n), true);
  else if (bytes === 4) d.setUint32(0, Number(n) >>> 0, true);
  else d.setBigInt64(0, BigInt(n), true);
  return b;
};
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b)));
const disc = async (name: string) => (await sha256(enc(`global:${name}`))).slice(0, 8);
const W = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });
/**
 * The public devnet RPC rate-limits by IP (429, about 100 calls per 10 s, the game tabs included): wait and try again
 * (up to about a minute) instead of stopping the setup half-way
 */
async function retry<T>(f: () => Promise<T>, log?: (s: string) => void): Promise<T> {
  for (let k = 0; ; k++) {
    try {
      return await f();
    } catch (e) {
      if (k >= 7 || !/429|rate limit|Too Many/i.test(String((e as Error).message))) throw e;
      if (k === 0) log?.('   the network is busy (rate limit): waiting and trying again…');
      await new Promise((r) => setTimeout(r, 2000 * (k + 1)));
    }
  }
}
const secretKey = (program: PublicKey, id: number) => `mm.admin.seasonSecret:${program.toBase58()}:${id}`;
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

/** the card: a new season (Game Admin only), or the continuation of a Draft */
export function setupCardHTML(cfg: ConfigView, rows: SeasonRow[], now: number): string {
  const running = rows.find((r) => r.id === cfg.current && (r.state === S.ACTIVE || r.state === S.PAUSED));
  const draft = rows.find((r) => !r.legacy && r.state === S.DRAFT);
  const local = (t: number) => { const d = new Date(t * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const start = now, end = now + 30 * 86400;
  return `<section class="card"><h2>${draft ? `Continue setting up season ${draft.id} (Draft)` : `New season · id ${cfg.count + 1}`}</h2>
    <p class="note">${draft
      ? 'This season was created but its setup stopped part-way. What is already done on chain is skipped.'
      : 'Creates the season with its accounts (ranking, pool, monument, Tower board), hands them to the TEE and starts it.'}
      Your wallet approves about 4 times (Solana setup, TEE login, TEE setup, start). Cost to this wallet: about ${SETUP_SOL} SOL
      (storage rent of the season's accounts, plus fees).</p>
    <p><label>Start <input type="datetime-local" data-setup-start value="${local(draft?.start ?? start)}"></label>
      <label>End <input type="datetime-local" data-setup-end value="${local(draft?.end ?? end)}"></label></p>
    <p><label>Pool shards <input type="number" min="1" max="${MAX_SHARDS}" value="${DEFAULT_SHARDS}" data-setup-shards></label>
      <span class="note">${POOL_SEATS} players each (${DEFAULT_SHARDS} = ${DEFAULT_SHARDS * POOL_SEATS} players). More can be added while the season runs.</span></p>
    <p><label><input type="checkbox" data-setup-activate checked> Start it as soon as it is set up (else it stays Scheduled: start it later from the list)</label></p>
    ${running ? `<p><label><input type="checkbox" data-setup-takeover> End the running season ${running.id} now so this one starts (players can still finish runs that already ended)</label></p>` : ''}
    <p><button data-setup-go>${draft ? 'Continue setup' : 'Create and set up'}</button></p>
    <pre class="setup-log" data-setup-log hidden></pre></section>`;
}

/** read what the form says */
export function readSetupForm(root: ParentNode, cfg: ConfigView, rows: SeasonRow[]): SetupOpts | string {
  const t = (sel: string) => Math.floor(new Date((root.querySelector(sel) as HTMLInputElement).value).getTime() / 1000);
  const start = t('[data-setup-start]'), end = t('[data-setup-end]');
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Pick a start and an end.';
  if (end <= start) return 'The end must come after the start.';
  if (end <= Date.now() / 1000) return 'The end must be in the future.';
  const draft = rows.find((r) => !r.legacy && r.state === S.DRAFT);
  const activate = (root.querySelector('[data-setup-activate]') as HTMLInputElement).checked;
  const takeOver = !!(root.querySelector('[data-setup-takeover]') as HTMLInputElement | null)?.checked;
  if (activate && cfg.current && !takeOver && rows.some((r) => r.id === cfg.current && (r.state === S.ACTIVE || r.state === S.PAUSED)))
    return `Season ${cfg.current} is running: tick "End the running season" to start this one now, or untick "Start it as soon as it is set up" to queue it.`;
  const shards = Number((root.querySelector('[data-setup-shards]') as HTMLInputElement | null)?.value ?? 1);
  if (!Number.isInteger(shards) || shards < 1 || shards > MAX_SHARDS) return `Pool shards: a whole number from 1 to ${MAX_SHARDS}.`;
  return { draft, start, end, activate, takeOver, shards };
}

/** the season's accounts and the calls that make them (runSetup, addPoolShards) */
function calls(x: SetupCtx, id: number) {
  const { program, config, wallet: me } = x;
  const pda = (seeds: Uint8Array[], p = program) => PublicKey.findProgramAddressSync(seeds, p)[0];
  const sid = le(id, 4);
  const acc = {
    season: pda([enc('season'), sid]), ss: pda([enc('season_secret'), sid]), ranking: pda([enc('ranking'), sid]),
    pool: pda([enc('pool'), sid, le(SHARD, 2)]), monument: pda([enc('monument'), sid]), board: pda([enc('tboard'), sid]),
  };
  const ix = async (name: string, data: Uint8Array[], keys: AccountMeta[]) => new TransactionInstruction({ programId: program, keys, data: Buffer.from(cat(await disc(name), ...data)) });
  const sys = R(SystemProgram.programId);
  const kindArgs = (k: number, shard = SHARD) => [Uint8Array.of(k), sid, le(shard, 2)];
  const delegateIx = (kind: number, a: PublicKey, withSeason: boolean, shard = SHARD) => ix('delegate', kindArgs(kind, shard), [
    R(me, true), R(withSeason ? acc.season : program),
    W(pda([enc('buffer'), a.toBytes()])), W(pda([enc('delegation'), a.toBytes()], DLP)), W(pda([enc('delegation-metadata'), a.toBytes()], DLP)),
    W(a), R(new PublicKey(x.net.validator!)), R(withSeason ? config : program), R(program), R(DLP), sys,
  ]);
  const permissionIx = (kind: number, a: PublicKey, withSeason: boolean, shard = SHARD) => ix('set_permission', kindArgs(kind, shard), [
    W(me, true), R(withSeason ? acc.season : program), W(a), W(pda([enc('permission:'), a.toBytes()], PERMISSION_PROGRAM)), R(PERMISSION_PROGRAM), W(MAGIC_VAULT), R(MAGIC_PROGRAM),
    R(withSeason ? config : program),
  ]);
  const poolOf = (n: number) => pda([enc('pool'), sid, le(n, 2)]);
  return { pda, sid, acc, ix, sys, delegateIx, permissionIx, poolOf };
}

/** log in to the TEE with the admin wallet (one approval: it signs the TEE's challenge) */
async function teeLogin(x: SetupCtx): Promise<Connection> {
  const me = x.wallet;
  const teeUrl = x.net.tee!.startsWith('/') ? `${location.origin}${x.net.tee}` : x.net.tee!;
  const { challenge } = await (await fetch(`${teeUrl}/auth/challenge?pubkey=${me.toBase58()}`)).json();
  const { signature } = await x.phantom.signMessage(enc(challenge), 'utf8');
  const login = await (await fetch(`${teeUrl}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: me.toBase58(), challenge, signature: bs58.encode(signature) }) })).json();
  if (!login.token) throw new Error('TEE login failed');
  return new Connection(`${teeUrl}?token=${login.token}`, 'confirmed');
}
/** wait until delegated accounts show on the TEE (a little after the delegation) */
async function waitOnTee(tee: Connection, want: PublicKey[]) {
  for (let i = 0; ; i++) {
    const seen = await tee.getMultipleAccountsInfo(want).catch(() => [] as null[]);
    if (seen.length === want.length && seen.every((a) => !!a)) return;
    if (i > 60) throw new Error('the accounts did not reach the TEE in 3 minutes: try again (what is done is skipped)');
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** the season's pool shards that exist on Solana: 0 … GameSeason.pools-1 (the program makes them in order) */
export async function readPoolShards(x: SetupCtx, id: number): Promise<number[]> {
  const { acc } = calls(x, id);
  const sa = await retry(() => x.c.getAccountInfo(acc.season, 'confirmed'), x.log);
  const n = sa && sa.data.length >= SEASON_POOLS + 2 ? new DataView(sa.data.buffer, sa.data.byteOffset, sa.data.byteLength).getUint16(SEASON_POOLS, true) : 0;
  return Array.from({ length: n }, (_, i) => i);
}

/**
 * More seats for a set-up season (Active, Paused or Scheduled): `add` new pool shards after the last one, made and
 * handed to the TEE (one approval), the TEE login (one), their public permission (one). Continued when run again.
 */
export async function addPoolShards(x: SetupCtx, id: number, add: number): Promise<number[]> {
  if (!x.net.tee || !x.net.validator) throw new Error('this network has no TEE in chain.json (tee, validator)');
  const { acc, ix, sys, delegateIx, permissionIx, poolOf } = calls(x, id);
  const have = await readPoolShards(x, id);
  // the next shard is the count (init_pool refuses any other), made in this order in the transactions below
  const from = have.length;
  const to = from + Math.min(MAX_SHARDS, add);
  // a shard made earlier but not handed over / permitted yet (a stopped run) is finished too
  const pending = have.filter((n) => n > 0);
  const ids = [...pending, ...Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)];
  const pools = ids.map(poolOf);
  const infos = await retry(() => x.c.getMultipleAccountsInfo(pools, 'confirmed'), x.log);
  const sol: TransactionInstruction[][] = [];
  const inits: TransactionInstruction[] = [], dels: TransactionInstruction[] = [];
  for (const [i, n] of ids.entries()) {
    if (!infos[i]) inits.push(await ix('init_pool', [le(id, 4), le(n, 2)], [W(x.wallet, true), W(pools[i]), sys, R(x.config), W(acc.season)]));
    if (!infos[i]?.owner.equals(DLP)) dels.push(await delegateIx(K.POOL, pools[i], false, n));
  }
  const fresh = ids.filter((_, i) => !infos[i]?.owner.equals(DLP));
  if (!fresh.length) { x.log(`Pool shards ${have.join(', ')} are set up already (the limit is ${MAX_SHARDS}).`); return have; }
  for (let i = 0; i < inits.length; i += 4) sol.push(inits.slice(i, i + 4));
  for (let i = 0; i < dels.length; i += 3) sol.push(dels.slice(i, i + 3));
  x.log(`1/3 Solana: pool shards ${fresh.join(', ')} for season ${id}, handed to the TEE (${sol.length} transactions, one approval)…`);
  await sendAll(x.c, x.wallet, x.phantom, sol, x.log);
  x.log('2/3 TEE login: approve the message in your wallet…');
  const tee = await teeLogin(x);
  const freshPools = fresh.map(poolOf);
  await waitOnTee(tee, freshPools);
  const perms: TransactionInstruction[] = [];
  for (const [i, n] of fresh.entries()) perms.push(await permissionIx(K.POOL, freshPools[i], false, n));
  const groups: TransactionInstruction[][] = [];
  for (let i = 0; i < perms.length; i += 3) groups.push(perms.slice(i, i + 3));
  x.log('3/3 TEE: the new shards are public like shard 0 (one approval)…');
  await sendAll(tee, x.wallet, x.phantom, groups, x.log);
  x.log(`Season ${id} now has ${have.length + fresh.filter((n) => !have.includes(n)).length} pool shards (${POOL_SEATS} seats each).`);
  return readPoolShards(x, id);
}

/** create (or continue) and set up a season; throws with the failing step */
export async function runSetup(x: SetupCtx, o: SetupOpts): Promise<number> {
  const { c, program, config, wallet: me } = x;
  if (!x.net.tee || !x.net.validator) throw new Error('this network has no TEE in chain.json (tee, validator)');
  const id = o.draft?.id ?? x.cfg.count + 1;
  const { pda, sid, acc, ix, sys, delegateIx, permissionIx } = calls(x, id);
  // the season secret: kept in this tab only until the TEE holds it
  const key = secretKey(program, id);
  let secret: Uint8Array;
  let newCommit = false;
  const kept = sessionStorage.getItem(key);
  if (kept) secret = unhex(kept);
  else {
    secret = crypto.getRandomValues(new Uint8Array(32));
    sessionStorage.setItem(key, hex(secret));
    newCommit = !!o.draft;
  }
  const commit = await sha256(secret);

  // ---- 1. Solana: create + the accounts + delegate (one approval) ----
  const order = ['ss', 'ranking', 'pool', 'monument', 'board'] as const;
  const infos = await retry(() => c.getMultipleAccountsInfo(order.map((k) => acc[k]), 'confirmed'), x.log);
  const made = Object.fromEntries(order.map((k, i) => [k, !!infos[i]])) as Record<(typeof order)[number], boolean>;
  const delegated = Object.fromEntries(order.map((k, i) => [k, !!infos[i]?.owner.equals(DLP)])) as Record<(typeof order)[number], boolean>;
  const solA: TransactionInstruction[][] = [];
  const first: TransactionInstruction[] = [];
  if (!o.draft) first.push(await ix('create_season', [sid, le(o.start, 8), le(o.end, 8), commit, new Uint8Array(32)], [W(me, true), W(config), W(acc.season), sys]));
  else if (newCommit || o.start !== o.draft.start || o.end !== o.draft.end)
    first.push(await ix('edit_season', [le(o.start, 8), le(o.end, 8), commit], [R(me, true), W(config), W(acc.season)]));
  if (!made.ss) first.push(await ix('init_season_secret', [sid], [W(me, true), R(acc.season), W(acc.ss), sys, R(config)]));
  if (first.length) solA.push(first);
  const inits: TransactionInstruction[] = [];
  if (!made.ranking) inits.push(await ix('init_ranking', [sid], [W(me, true), W(acc.ranking), sys, R(config), R(acc.season)]));
  if (!made.pool) inits.push(await ix('init_pool', [sid, le(SHARD, 2)], [W(me, true), W(acc.pool), sys, R(config), W(acc.season)]));
  if (!made.monument) inits.push(await ix('init_monument', [sid], [W(me, true), W(acc.monument), sys, R(config), R(acc.season)]));
  if (!made.board) inits.push(await ix('init_tower_board', [sid], [W(me, true), W(acc.board), sys, R(config), R(acc.season)]));
  if (inits.length) solA.push(inits);
  const dels: TransactionInstruction[] = [];
  if (!delegated.ss) dels.push(await delegateIx(K.SEASON_SECRET, acc.ss, true));
  if (!delegated.pool) dels.push(await delegateIx(K.POOL, acc.pool, false));
  if (!delegated.ranking) dels.push(await delegateIx(K.RANKING, acc.ranking, false));
  if (!delegated.monument) dels.push(await delegateIx(K.MONUMENT, acc.monument, false));
  if (!delegated.board) dels.push(await delegateIx(K.BOARD, acc.board, false));
  // the other pool shards (1 …): made and handed over in the same approval
  const extra = Array.from({ length: Math.max(0, o.shards - 1) }, (_, i) => i + 1);
  const extraPools = extra.map((n) => pda([enc('pool'), sid, le(n, 2)]));
  const extraInfos = extra.length ? await retry(() => c.getMultipleAccountsInfo(extraPools, 'confirmed'), x.log) : [];
  const extraInits: TransactionInstruction[] = [];
  for (const [i, n] of extra.entries()) {
    if (!extraInfos[i]) extraInits.push(await ix('init_pool', [sid, le(n, 2)], [W(me, true), W(extraPools[i]), sys, R(config), W(acc.season)]));
    if (!extraInfos[i]?.owner.equals(DLP)) dels.push(await delegateIx(K.POOL, extraPools[i], false, n));
  }
  for (let i = 0; i < extraInits.length; i += 4) solA.push(extraInits.slice(i, i + 4));
  for (let i = 0; i < dels.length; i += 3) solA.push(dels.slice(i, i + 3));
  if (solA.length) {
    x.log(`1/4 Solana: ${o.draft ? 'the missing setup' : `create season ${id}`}, its accounts, hand them to the TEE (${solA.length} transactions, one approval)…`);
    await sendAll(c, me, x.phantom, solA, x.log);
  } else x.log('1/4 Solana: already done');

  // ---- 2. TEE login (one approval: the wallet signs the TEE's challenge) ----
  x.log('2/4 TEE login: approve the message in your wallet…');
  const tee = await teeLogin(x);
  await waitOnTee(tee, [acc.pool, acc.ranking, acc.monument, acc.board, ...extraPools]);

  // ---- 3. TEE: permissions + the season secret (one approval) ----
  x.log('3/4 TEE: who may read what (season secret private, the rest public) and the season secret (one approval)…');
  const teeTxs = [
    [await permissionIx(K.SEASON_SECRET, acc.ss, true), await permissionIx(K.POOL, acc.pool, false), await permissionIx(K.RANKING, acc.ranking, false)],
    [await permissionIx(K.MONUMENT, acc.monument, false), await permissionIx(K.BOARD, acc.board, false)],
    [await ix('set_season_secret', [secret], [W(me, true), R(acc.season), W(acc.ss), R(config)])],
  ];
  // the other shards' permissions (public, like shard 0): before the secret, in groups of 3
  const extraPerms: TransactionInstruction[] = [];
  for (const [i, n] of extra.entries()) extraPerms.push(await permissionIx(K.POOL, extraPools[i], false, n));
  for (let i = 0; i < extraPerms.length; i += 3) teeTxs.splice(teeTxs.length - 1, 0, extraPerms.slice(i, i + 3));
  try {
    await sendAll(tee, me, x.phantom, teeTxs, x.log);
  } catch (e) {
    // a continued setup whose secret the TEE already holds (BadStatus = already set): the season is set up
    if (!/BadStatus|0x1770\b|"Custom":6000\b/.test(String((e as Error).message))) throw e;
    x.log('   the TEE already holds the season secret');
  }
  sessionStorage.removeItem(key);

  // ---- 4. Solana: schedule, end the running season (if asked), activate (one approval) ----
  const row = o.draft;
  const fin: TransactionInstruction[][] = [];
  if (!row || row.state === S.DRAFT) fin.push([await ix('schedule_season', [], [R(me, true), W(config), W(acc.season)])]);
  const cur = x.cfg.current;
  const curRow = x.rows.find((r) => r.id === cur);
  if (o.activate) {
    if (cur && o.takeOver && curRow && (curRow.state === S.ACTIVE || curRow.state === S.PAUSED))
      fin.push([await ix('end_season', [], [R(me, true), W(config), W(pda([enc('season'), le(cur, 4)]))])]);
    fin.push([await ix('activate_season', [], [R(me, true), W(config), W(acc.season), cur ? W(pda([enc('season'), le(cur, 4)])) : R(program),
      R(acc.ss), R(acc.ranking), R(acc.pool), R(acc.monument), R(acc.board)])]);
  }
  if (fin.length) {
    x.log(`4/4 Solana: ${fin.length === 1 && !o.activate ? 'schedule' : o.activate ? 'schedule and start' : 'schedule'} (one approval)…`);
    await sendAll(c, me, x.phantom, fin, x.log);
  }
  x.log(`Season ${id} ${o.activate ? 'is running' : 'is scheduled'}.`);
  return id;
}

/** sign every transaction with one approval, then send them in order, each confirmed before the next */
async function sendAll(c: Connection, me: PublicKey, phantom: SetupPhantom, groups: TransactionInstruction[][], log: (s: string) => void) {
  const { blockhash } = await retry(() => c.getLatestBlockhash('confirmed'), log);
  const txs = groups.map((ixs) => {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = me;
    tx.recentBlockhash = blockhash;
    return tx;
  });
  const signed = await phantom.signAllTransactions(txs);
  for (const [i, tx] of signed.entries()) {
    // no preflight (the TEE's simulation differs); a failure is read from the confirmed transaction's logs
    const raw = tx.serialize();
    const sig = await retry(() => c.sendRawTransaction(raw, { skipPreflight: true }), log);
    const r = await retry(() => confirmPolling(c, sig), log);
    if (r.value.err) {
      const t = await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
      const code = (t?.meta?.logMessages ?? []).join('\n').match(/Error Code: (\w+)/)?.[1];
      throw new Error(`${code ?? 'refused'} · ${JSON.stringify(r.value.err)} · transaction ${i + 1}/${signed.length} ${sig}`.slice(0, 300));
    }
    log(`   ok ${i + 1}/${signed.length} · ${sig.slice(0, 16)}…`);
  }
}

export const setupLogHTML = (lines: string[]) => esc(lines.join('\n'));
