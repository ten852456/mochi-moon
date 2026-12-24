// Sponsored test SOL (owner, 2026-12-24: testers get stuck at the devnet faucet). A new player who came with a sponsor
// code (`/play?chain=1&sponsor=<code>`) gets the setup's SOL from our own devnet wallet, so the faucet step disappears.
// Devnet only: the network's genesis hash is checked before anything is signed.
//   SPONSOR_KEY    the sponsor wallet (a wallet used for nothing else): a solana-keygen JSON array or base58
//   SPONSOR_CODES  who may ask: "code:max wallets", comma separated, for example "survey-a1b2:60"
//   SPONSOR_DAILY  wallets per day over all codes (default 60)
//   SPONSOR_RPC    optional; else SOLANA_RPC, then the RPCs of chain.json
// Without a key or a code the route answers 503 and the game shows the faucet panel as before.
// One grant per wallet and season. The browser never says how much: the wallet is filled up to SPONSOR_LAMPORTS.
// A grant is on disk (data/sponsor.json: wallet, code, time, amount, signature) BEFORE it is sent, so a retry or a
// restart finds it and asks the chain what became of it instead of paying again.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { isConfig, readConfig } from '../../web/features/chain/seasonConfig';
import { bad, type Res } from '../http/http';
import { DATA_DIR, ROOT } from '../store';
import { allow, dayOf } from './site';

/** what a wallet is filled up to: the full setup with the Tower's storage and equipment (tests/sponsor-check.ts prices it) */
export const SPONSOR_LAMPORTS = 180_000_000;
const DEVNET = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const FEE = 5000;
/** kept in the sponsor wallet (a Solana account may not fall under its rent minimum) */
const KEEP = 1_000_000;
/** the admin page warns under this many full grants */
const LOW_GRANTS = 10;
/** asks per IP per hour (a class on one Wi-Fi), and wrong codes per IP per hour */
const PER_IP = 200;
const WRONG_PER_IP = 30;
/** how long a request waits for its transaction before it answers "pending" */
const WAIT_MS = 20_000;
/** blocks after a transaction's last valid one before it counts as never landed */
const DEAD_MARGIN = 60;

interface Grant { w: string; season: number; code: string; t: number; lamports: number; sig: string; until: number; st: 'sent' | 'ok' | 'failed' }

const FILE = join(DATA_DIR, 'sponsor.json');
function load(): { off: boolean; grants: Grant[] } {
  let raw: string;
  try {
    raw = readFileSync(FILE, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { off: false, grants: [] };
    throw e;
  }
  const d = JSON.parse(raw) as { off?: boolean; grants?: Grant[] };
  return { off: !!d.off, grants: d.grants ?? [] };
}
let store: ReturnType<typeof load> = { off: false, grants: [] };
/** an unreadable list would forget who was paid: nothing is sent then */
let broken = false;
try {
  store = load();
} catch (e) {
  broken = true;
  console.error('sponsor: could not read', FILE, 'so sponsoring is off:', (e as Error).message);
}
/** throws when the disk refuses: the caller then sends nothing */
function save() {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(FILE + '.tmp', JSON.stringify(store));
  renameSync(FILE + '.tmp', FILE);
}

function readKey(): Keypair | null {
  const s = process.env.SPONSOR_KEY?.trim();
  if (!s) return null;
  try {
    return Keypair.fromSecretKey(s.startsWith('[') ? Uint8Array.from(JSON.parse(s) as number[]) : bs58.decode(s));
  } catch {
    console.error('sponsor: SPONSOR_KEY is not a Solana key, sponsoring is off'); // (never the value)
    return null;
  }
}
const key = readKey();
const codes = new Map<string, number>();
for (const part of (process.env.SPONSOR_CODES ?? '').split(',')) {
  const m = part.trim().match(/^([\w-]{4,40}):(\d{1,5})$/);
  if (m) codes.set(m[1], Number(m[2]));
  else if (part.trim()) console.error('sponsor: an entry of SPONSOR_CODES is not "code:max", skipped');
}
const DAILY = Math.max(0, Number(process.env.SPONSOR_DAILY ?? 60) || 0);
const ready = () => !!key && codes.size > 0 && !broken;

const net = JSON.parse(readFileSync(join(ROOT, 'src', 'web', 'public', 'chain.json'), 'utf8')) as { rpc: string; rpcFallback?: string[]; program: string };
const rpcs = [...new Set([process.env.SPONSOR_RPC?.trim(), process.env.SOLANA_RPC?.trim(), net.rpc, ...(net.rpcFallback ?? [])])].filter((u): u is string => !!u);
/** each call goes to the first RPC that answers (8 s each) */
const anyRpc = async (_url: unknown, init?: RequestInit): Promise<Response> => {
  let last: unknown;
  for (const u of process.env.SPONSOR_RPC ? rpcs.slice(0, 1) : rpcs) {
    try {
      const r = await fetch(u, { ...init, signal: AbortSignal.timeout(8000) });
      if (r.ok) return r;
      last = new Error(`RPC ${r.status}`);
    } catch (e) {
      last = e;
    }
  }
  throw last;
};
const chain = new Connection(rpcs[0], { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: anyRpc as typeof fetch });
let onDevnet = false;
async function checkDevnet() {
  if (!onDevnet && (await chain.getGenesisHash()) !== DEVNET) throw new Error('not devnet');
  onDevnet = true;
}
async function seasonNow(): Promise<number> {
  const program = new PublicKey(net.program);
  const a = await chain.getAccountInfo(PublicKey.findProgramAddressSync([Buffer.from('config')], program)[0]);
  if (!a?.owner.equals(program) || !isConfig(a.data)) throw new Error('no season config');
  return readConfig(a.data).current;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** what became of a grant that was sent: on chain, never landed (its time is over), or not known yet */
async function settle(g: Grant): Promise<Grant['st']> {
  if (g.st !== 'sent') return g.st;
  // the height first: a transaction not seen after its last block is really gone
  const height = await chain.getBlockHeight('confirmed');
  const s = (await chain.getSignatureStatuses([g.sig], { searchTransactionHistory: true })).value[0];
  if (s?.err || (!s && height > g.until + DEAD_MARGIN)) g.st = 'failed';
  else if (s && s.confirmationStatus !== 'processed') g.st = 'ok';
  if (g.st !== 'sent') save();
  return g.st;
}

type State = 'ok' | 'enough' | 'pending';
const done = (state: State): Res => ({ status: 200, json: { state } });
const no = (reason: string, status: number): Res => ({ status, json: { error: reason, reason } });

async function grant(wallet: PublicKey, code: string): Promise<Res> {
  await checkDevnet();
  const w = wallet.toBase58();
  const season = await seasonNow();
  const old = store.grants.find((g) => g.w === w && g.season === season && g.st !== 'failed');
  if (old) {
    const st = await settle(old);
    if (st === 'ok') return no('already', 409);
    if (st === 'sent') return done('pending');
  }
  const [have, mine, bh] = await Promise.all([chain.getBalance(wallet), chain.getBalance(key!.publicKey), chain.getLatestBlockhash('confirmed')]);
  const lamports = SPONSOR_LAMPORTS - have;
  if (lamports <= 0) return done('enough');
  if (mine < lamports + FEE + KEEP) return no('empty', 503);
  const tx = new Transaction({ feePayer: key!.publicKey, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight })
    .add(SystemProgram.transfer({ fromPubkey: key!.publicKey, toPubkey: wallet, lamports }));
  tx.sign(key!);
  // from here to save(): no await, so two requests can never both take the last place of a limit
  const live = store.grants.filter((g) => g.st !== 'failed');
  if (store.off) return no('off', 503);
  if (live.filter((g) => g.code === code).length >= codes.get(code)!) return no('used up', 403);
  const today = dayOf(Date.now());
  if (live.filter((g) => dayOf(g.t) === today).length >= DAILY) return no('used up today', 403);
  const g: Grant = { w, season, code, t: Date.now(), lamports, sig: bs58.encode(tx.signature!), until: bh.lastValidBlockHeight, st: 'sent' };
  store.grants.push(g);
  try {
    save();
  } catch (e) {
    store.grants.pop();
    throw e;
  }
  const raw = tx.serialize();
  for (const end = Date.now() + WAIT_MS; Date.now() < end; ) {
    // the same signed transaction again: it can land only once
    await chain.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch((e: Error) => console.error('sponsor: send', e.message));
    await sleep(1500);
    const st = await settle(g).catch(() => g.st);
    if (st === 'ok') return done('ok');
    if (st === 'failed') return no('failed', 503);
  }
  return done('pending');
}

/** one request per wallet at a time: a second one gets the first one's answer */
const busy = new Map<string, Promise<Res>>();

/** POST /api/sponsor {wallet, code} → {state: ok | enough | pending}, or an error (the game then shows the faucet) */
export async function handleSponsor(raw: unknown, ip: string): Promise<Res> {
  const body = (raw && typeof raw === 'object' ? raw : {}) as { wallet?: unknown; code?: unknown };
  if (!ready() || store.off) return no('off', 503);
  if (!allow('sponsor:' + ip, PER_IP, 3_600_000)) return no('slow down', 429);
  if (typeof body.code !== 'string' || !codes.has(body.code)) return allow('sponsor-code:' + ip, WRONG_PER_IP, 3_600_000) ? no('unknown code', 403) : no('slow down', 429);
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(String(body.wallet));
    if (typeof body.wallet !== 'string' || !PublicKey.isOnCurve(wallet.toBytes())) throw new Error('not a wallet');
  } catch {
    return bad('not a wallet address');
  }
  const w = wallet.toBase58();
  let p = busy.get(w);
  if (!p) {
    p = grant(wallet, body.code)
      .catch((e: Error) => {
        console.error('sponsor:', e.message.replace(/https?:\/\/\S+/g, '<rpc>'));
        return no('failed', 503);
      })
      .finally(() => busy.delete(w));
    busy.set(w, p);
  }
  return p;
}

/** GET /api/admin/sponsor */
export async function adminSponsor(): Promise<Res> {
  const live = store.grants.filter((g) => g.st !== 'failed');
  const today = dayOf(Date.now());
  const balance = key ? await chain.getBalance(key.publicKey).catch(() => null) : null;
  return {
    status: 200,
    json: {
      key: !!key, on: ready() && !store.off, off: store.off, broken, address: key?.publicKey.toBase58() ?? '', balance, each: SPONSOR_LAMPORTS,
      low: balance !== null && balance < LOW_GRANTS * SPONSOR_LAMPORTS,
      codes: [...codes].map(([code, max]) => ({ code, max, used: live.filter((g) => g.code === code).length })),
      today: live.filter((g) => dayOf(g.t) === today).length, daily: DAILY,
      sent: live.reduce((n, g) => n + g.lamports, 0), total: live.length,
      grants: store.grants.slice(-100).reverse(),
    },
  };
}
/** POST /api/admin/sponsor {on}: the off switch, kept over restarts */
export function adminSponsorSwitch(raw: unknown): Res {
  const on = (raw as { on?: unknown } | null)?.on;
  if (typeof on !== 'boolean') return bad('on: true or false');
  store.off = !on;
  if (!broken) save();
  return { status: 200, json: { ok: true, on } };
}
