/**
 * On-chain mode (opt-in: `/play?chain=1`; the server game is the default): the authoritative run lives in the `mochi-game` program (onchain/programs/mochi-game),
 * whose rules are the Rust port of src/sim (bit-exact, sim v22). Randomness: onchain/docs/RANDOMNESS.md.
 *
 * Wallets (ownerWallet.ts): the owner is Phantom or a Privy embedded wallet (or a burner key with `&wallet=burner`).
 * A new wallet's one-time setup is ONE approval that signs every transaction at once:
 *   1. Solana: the season account + its secret account, the town (Profile), the Tower, the name, and (when the wallet
 *      holds enough) the Tower's fight storage, all delegated to the TEE; an ended season's accounts are closed in
 *      the same go (their rent comes back)
 *   2. the TEE (MagicBlock's private rollup, its own blockhashes): approve the browser's game key for ≤ 7 days on
 *      the season account, the town and the Tower (+ the TEE privacy: player / town / Tower = owner + game key;
 *      secret = nobody). Signed in the same approval with a TEE blockhash and sent once the accounts reach the TEE;
 *      if that blockhash ran out meanwhile, the wallet is asked a second time for this part only.
 * What it costs is priced and checked before the approval (setupCost.ts). After that the browser's game key
 * (gameKey.ts: non-extractable, in this browser only) signs every action, with no wallet prompt, until it expires.
 * Pool shards: a player's seat is taken on chain (`join_pool`); a full shard sends it to the next one.
 *
 * How it plugs into the UI (sim v22, request + apply):
 * - DETERMINISTIC actions (buy, sell, move, lock, slot, pick relic, concede) play at once on the local TS RunState
 *   and are queued (runChain.ts); the queue goes out with the next chain transaction (act / act_batch);
 * - actions with a RANDOM outcome (fight, shop reroll, wish, last chance, place mark, relic reroll) can't be played
 *   locally: the browser does not know the run's secret. They are sent as the queue + `request_action` in one
 *   transaction; the program's VRF callback applies them; the UI then takes the chain's run state (`chainRoll`);
 * - a fight comes back with its opponent build, seed and day; the UI replays it with the TS sim;
 * - the run start waits for the run's VRF answer: the hero choices come from the chain.
 * Network: /chain.json (devnet + TEE) or /chain-local.json (`&net=local`, local validator; run
 * onchain/scripts/local-vrf.mjs there: it answers the randomness requests in place of the VRF oracle). The SEASON is
 * not in those files: it is the program's Config (`current_season`), read at every connect (seasonConfig.ts).
 */
import './chainPolyfill';
import { chainOn, setChainNoLink } from './chainMode';
export { chainOn } from './chainMode';
import { ComputeBudgetProgram, Connection, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction, type SendOptions, type SignatureStatus } from '@solana/web3.js';
import { sha256 } from '@noble/hashes/sha256';
import bs58 from 'bs58';
import { HEROES } from '../../../sim/heroes';
import { MARKS, RUN_VERSION, type Offer, type RunState } from '../../../sim/run';
import { SKILL_LIST, VARIANTS } from '../../../sim/skills';
import { LINES, type Bonus, type Build, type SkillInstance } from '../../../sim/types';
import { BONUS_KINDS } from '../../../sim/links';
import { RELICS, RELIC_DAYS } from '../../../sim/relics';
import { TOWER_FIGHT_VERSION } from '../../../sim/towerFight';
import { EVENT_KINDS, eventFor, type DailyEvent } from '../../../sim/events';
import { RULES, type RulesId } from '../../../sim/rules';
import { dayOf } from '../../../shared/vault';
import { costText, SESSION_LOW, setupCost, SIZES, sol, type Acct, type SetupCost } from './setupCost';
import { friendlyChainError, gameErrorOf, noRandomness, vrfRetryFailure } from './chainErrors';
import { canConnect, canJoin, isConfig, isGameSeason, readConfig, readGameSeason, seasonPhase, type SeasonPhase } from './seasonConfig';
import { L } from '../../../shared/i18n';
import { baseConnection, fetchWithin, rpcTimeoutFor } from './rpcFallback';
import { isOffline, netNote } from './netHealth';
import { forgetGameKey, loadGameKey, type GameKey } from './gameKey';
import { connectPhantom, phantomInstalled, rememberedKind, rememberKind, type OwnerWallet, type WalletKind } from './ownerWallet';

/** /chain.json: where the game is. A `season` in an old file is ignored: the Config on chain names the season. */
export interface ChainNet {
  mode?: 'local' | 'tee';
  /** Solana RPC (local validator or devnet) */
  rpc: string;
  /** RPCs tried in order when `rpc` answers 429, a 5xx or nothing (rpcFallback.ts) */
  rpcFallback?: string[];
  /** at most this many accounts per getMultipleAccounts on the Solana RPC (QuickNode's free plan: 5) */
  rpcBatch?: number;
  /** TEE RPC path or URL (tee mode), e.g. "/tee" (dev-server proxy to devnet-tee.magicblock.app) */
  tee?: string;
  /** TEE validator identity (tee mode) */
  validator?: string;
  program: string;
  /** the first pool shard to try (the program seats a player in any shard of its season) */
  shard: number;
  /** pool shards to look at (0 .. shards-1; default 16): the season admin makes them, more while it runs */
  shards?: number;
  /** lamports for the browser's game key in TEE mode (default 0: the TEE charges no fees; setupCost.ts) */
  sessionTopUp?: number;
  /** a Privy app id (privyWallet.ts): the "email / Google" wallet is offered when set */
  privyAppId?: string;
}
/** the network, and the season this connection plays: Config.current_season when it connected (fixed until the next
 * connect, so an action in flight never changes accounts under it) */
export interface ChainConfig extends ChainNet {
  season: number;
}

const LOGIN_KEY = 'arena.chain.login';
/** this browser logged in before (reconnect without a popup on load) */
export const chainRemembered = () => { try { return localStorage.getItem(LOGIN_KEY) === '1'; } catch { return false; } };
export class NotLoggedIn extends Error {}
/**
 * forget this browser's on-chain tokens / marks / login flag (the accounts on chain are untouched). A wallet's game key
 * (`arena.chain.key.<wallet>`) and the burner wallet are kept: they may hold SOL (the top-up; the burner's own), which only
 * logging out returns; they are safe to use again (every approval of a key expires; a new season's account approves it again).
 */
export function chainResetBrowser(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('arena.chain.') && !k.startsWith(SESSION_STORE) && k !== BURNER_KEY) localStorage.removeItem(k);
  } catch { /* private mode */ }
}
/** the season this browser played last (before resetIfNewSeason moves it on) */
function lastSeason(): number {
  try { return Number(localStorage.getItem('arena.chain.season')) || 0; } catch { return 0; }
}
/**
 * A new season (or &reset=1 in the URL) starts this browser clean. True when this browser played an EARLIER season:
 * everyone comes into a new season as a new player (owner, 2026-12-17), so the new-player path's marks go too (the
 * Knight demo, and the chain game's per-wallet story and tutorial marks) and the caller reloads the page to start it.
 * The server game's own marks (no wallet suffix) are left alone.
 */
export function resetIfNewSeason(season: number): boolean {
  try {
    const url = new URL(location.href);
    const prev = Number(localStorage.getItem('arena.chain.season')) || 0;
    if (url.searchParams.get('reset') === '1' || prev !== season) {
      console.info('[chain] step: clearing this browser\'s old chain data');
      chainResetBrowser();
      localStorage.setItem('arena.chain.season', String(season));
      if (url.searchParams.has('reset')) { url.searchParams.delete('reset'); history.replaceState(history.state, '', url); }
      if (prev && prev !== season) {
        for (const k of Object.keys(localStorage)) if (NEW_PLAYER_MARK.test(k)) localStorage.removeItem(k);
        return true;
      }
    }
  } catch { /* private mode */ }
  return false;
}
/** what a new player has not seen: the Knight demo (demoUi.ts), and per wallet the story (story.ts) and the guide (guide.ts) */
export const NEW_PLAYER_MARK = /^(mm\.onboard\.demoDone$|mm\.story\.[^:]+:.|mm\.guide\.v1:.)/;
/** keys in this browser (gameKey.ts): the burner owner, and one game key per owner wallet (wallets never share one) */
const BURNER_KEY = 'arena.chain.burner';
const SESSION_STORE = 'arena.chain.key.';
const sessionStore = (o: PublicKey) => `${SESSION_STORE}${o.toBase58()}`;
/**
 * One tab plays a wallet at a time (two tabs sending from the same session key would race on the same account).
 * `take` moves the game to this tab: the other tab is told and stops.
 */
let tabLockFor = '';
let releaseTab: (() => void) | null = null;
let onTabLost: () => void = () => {};
export const setOnTabLost = (f: () => void) => { onTabLost = f; };
async function lockTab(o: PublicKey, take: boolean): Promise<boolean> {
  const name = `mochi-chain-${o.toBase58()}`;
  if (tabLockFor === name) return true;
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return true;
  return new Promise<boolean>((resolve) => {
    locks.request(name, take ? { steal: true } : { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(false); return undefined; }
      tabLockFor = name;
      resolve(true);
      return new Promise<void>((r) => { releaseTab = r; });
    }).catch(() => {
      // another tab took the game (steal)
      if (tabLockFor === name) { tabLockFor = ''; releaseTab = null; onTabLost(); }
    });
  });
}
export class OtherTab extends Error {}
/** the chain changed under the UI (an earlier / outside action landed): resync, then retry */
export class StaleState extends Error {}
/** forget queued local actions (after a resync the local state they were built on is gone) */
export const chainDropQueue = () => { queue.length = 0; };
/**
 * The action never left the browser: offline, or no blockhash (the TEE or every RPC did not answer). Nothing of it can
 * land, so the actions queued with it were put back (chainRoll) and the local state they were built on still holds:
 * the UI keeps it and the player tries again. A transaction that was sent but not confirmed is not this: it may still
 * land, and the UI reads the chain (sending its queue again could apply a buy twice).
 */
export const chainNotSent = (e: unknown) => !!(e && typeof e === 'object' && (e as { notSent?: boolean }).notSent);
const notSentError = (e: unknown): Error => {
  const out = e instanceof Error ? e : new Error(String(e));
  (out as Error & { notSent?: boolean }).notSent = true;
  return out;
};

/** chain mode is opt-in on /play (`?chain=1`, chainMode.ts); the server game is the default */

let cfg: ChainConfig | null = null;
let base: Connection;
/** where gameplay runs and private state is read: the TEE (tee mode, with the session key's token) or Solana */
let game: Connection;
/** the wallet that owns the season account (its address; the session key itself in burner mode) */
let owner: PublicKey;
/** the owner's wallet (Phantom, Privy); null in burner mode */
let wallet: OwnerWallet | null = null;
/** browser session key ("game key"): signs gameplay transactions (gameKey.ts) */
let session: GameKey;
/** the pool shard of this season's Player (its seat's shard once seated; the config's first guess before) */
let myShard = 0;
/** the shard the run's next fight reads (Player.opp_shard, rolled by the program's VRF callbacks): the pool every
 * request_action / retry_request must name. Updated at every read of the Player. */
let fightShard = 0;
const queue: [number, number, number][] = [];
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const PERMISSION_PROGRAM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const MAGIC_VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111');
const VRF_PROGRAM = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const VRF_QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
/** run.ts codes the program applies through request + VRF callback (10 = fight) */
export const RANDOM_CODES = new Set([3, 6, 7, 8, 10, 12]);

// ---------------- decoding (mochi-engine layouts: RunState 184 B, Build 93 B, skill 11 B) ----------------
const PHASES = ['shop', 'relic', 'lastchance', 'mark', 'won', 'dead'] as const;
const PENDING_SECRET = 255;
const bonusOf = (b: Uint8Array, nb: number): Bonus[] =>
  Array.from({ length: nb }, (_, j) => {
    const t = b[2 * j], e = b[2 * j + 1];
    return { t: t >= 200 ? 'line:' + LINES[t - 200] : SKILL_LIST[t].id, e: BONUS_KINDS[e] };
  });
/** 11 bytes: id, v, mark, star, nb, 3 × (target, kind) */
const skillOf = (b: Uint8Array): SkillInstance => {
  const k: SkillInstance = { id: SKILL_LIST[b[0]].id, v: VARIANTS[b[1]], bonus: bonusOf(b.subarray(5, 11), b[4]) };
  if (b[2]) k.mark = MARKS[b[2] - 1];
  if (b[3]) k.star = b[3];
  return k;
};
const relicsOf = (b: Uint8Array) => [...b].filter((r) => r !== 255).map((r) => RELICS[r].id);

/** 11 bytes: present, id, v, star, nb, 3 × (target, kind) */
function offerOf(x: Uint8Array): Offer | null {
  if (!x[0]) return null;
  const of: Offer = { id: SKILL_LIST[x[1]].id, v: VARIANTS[x[2]] };
  if (x[3]) of.star = x[3];
  if (x[2] === 0) of.bonus = bonusOf(x.subarray(5, 11), x[4]);
  return of;
}

/** the chain's 184 raw bytes → a TS RunState (log and rating are UI-only; the secret stays on chain) */
export function runOf(b: Uint8Array, id: string): RunState {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b[25];
  const relics = relicsOf(b.subarray(31, 34));
  const offer = relicsOf(b.subarray(34, 37));
  const s: RunState = {
    v: RUN_VERSION, id, seed: dv.getUint32(0, true), hero: HEROES[b[10]].id, day: b[11], hp: dv.getInt16(4, true), wins: b[12], losses: b[13],
    gold: dv.getUint16(6, true), streak: (b[14] << 24) >> 24, lastIncome: { base: b[15], bonus: b[16] }, bonusSlots: b[17], slotBuys: b[18],
    skills: Array.from({ length: n }, (_, i) => skillOf(b.subarray(41 + 11 * i, 52 + 11 * i))),
    shop: Array.from({ length: 5 }, (_, i) => offerOf(b.subarray(129 + 11 * i, 140 + 11 * i))),
    rolls: dv.getUint16(8, true), ghost: !!b[19],
    // the last chance's mark: its kind is rolled on chain when it is placed (shown as a hidden mark until then)
    pendingMark: b[20] === PENDING_SECRET ? MARKS[0] : b[20] ? MARKS[b[20] - 1] : null,
    ...(b[20] === PENDING_SECRET ? { pendingHidden: true } : {}),
    phase: PHASES[b[21]], rating: 1000, log: [],
    ...(b[22] ? { conceded: true } : {}),
    locks: Array.from({ length: 5 }, (_, i) => !!b[26 + i]), wishes: b[23], wishMarks: b[24],
    ...(relics.length ? { relics } : {}),
    relicOffer: offer, relicDays: (b[39] === 1 ? RULES.sprint.relicDays : RELIC_DAYS).filter((_, i) => b[37] & (1 << i)), relicRolls: b[38],
    // run rules (sim v23) and the Daily Event, in the engine's two bytes after the relic rolls
    ...(b[39] === 1 ? { rules: 'sprint' as const } : {}),
  };
  const ev = eventOfByte(b[40]);
  if (ev) s.event = ev;
  return s;
}
/**
 * A run's Daily Event byte (onchain events.rs: (kind + 1) << 4 | hero or line) → the event. Its day is the most recent
 * game day with that event (a run keeps the event of the day it began; nothing in the rules reads the day).
 */
export function eventOfByte(x: number): DailyEvent | null {
  if (!x) return null;
  const kind = EVENT_KINDS[(x >> 4) - 1];
  if (!kind) return null;
  const p = x & 15;
  const want: DailyEvent = { kind, day: 0, ...(kind === 'star' && HEROES[p] ? { hero: HEROES[p].id } : {}), ...(kind === 'closed' && LINES[p] ? { line: LINES[p] } : {}) };
  const today = dayOf(Date.now());
  for (let d = today; d > today - 14; d--) {
    const e = eventFor(d);
    if (e.kind === want.kind && e.hero === want.hero && e.line === want.line) return e;
  }
  return want;
}
/** 93 bytes: hero, n, relics[3], 8 × 11-byte skills */
export function buildOf(b: Uint8Array): Build {
  const relics = relicsOf(b.subarray(2, 5));
  return { hero: HEROES[b[0]].id, skills: Array.from({ length: b[1] }, (_, i) => skillOf(b.subarray(5 + 11 * i, 16 + 11 * i))), ...(relics.length ? { relics } : {}) };
}

// ---------------- accounts + instructions ----------------
const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const u16 = (n: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const i64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(n), true); return b; };
const prog = () => new PublicKey(cfg!.program);
const pda = (seeds: Uint8Array[], p = prog()) => PublicKey.findProgramAddressSync(seeds, p)[0];
const enc = (s: string) => new TextEncoder().encode(s);
const seasonPdaOf = (id: number) => pda([enc('season'), u32(id)]);
const seasonPda = () => seasonPdaOf(cfg!.season);
/** the program's Config (season.rs): names THE current season; the Tower, the town and a Crack must name it too */
const configPda = () => pda([enc('config')]);
const seasonSecretPda = () => pda([enc('season_secret'), u32(cfg!.season)]);
const poolOf = (season: number, shard: number) => pda([enc('pool'), u32(season), u16(shard)]);
const poolPda = () => poolOf(cfg!.season, myShard);
const rankPda = () => pda([enc('ranking'), u32(cfg!.season)]);
const playerPda = () => pda([enc('player'), u32(cfg!.season), owner.toBytes()]);
const secretPda = () => pda([enc('secret'), u32(cfg!.season), owner.toBytes()]);
/** the wallet's lasting Profile (town, eggs, looks, stardust, tickets): one per wallet, every season */
export const profilePda = () => pda([enc('profile'), owner.toBytes()]);
/** the wallet's lasting Tower (Hero Book, counted climbs) and its 3 fight slices (program src/climb.rs) */
export const towerPda = () => pda([enc('tower'), owner.toBytes()]);
export const slicePda = (i: number) => pda([enc('tslice'), owner.toBytes(), u16(i)]);
/** a season's public Tower board */
export const boardPda = (season: number) => pda([enc('tboard'), u32(season)]);
/** anchor discriminator: sha256("global:<name>")[..8] */
const disc = (name: string) => sha256(enc(`global:${name}`)).subarray(0, 8);
function ix(name: string, data: number[] | Uint8Array, keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[]) {
  const d = new Uint8Array(8 + data.length);
  d.set(disc(name));
  d.set(data, 8);
  return new TransactionInstruction({ programId: prog(), keys, data: Buffer.from(d) });
}
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const Rd = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
/** the VRF request accounts after the program's own (`#[vrf]`: queue, identity, VRF program, slot hashes, system) */
const vrfTail = () => [W(VRF_QUEUE), Rd(pda([enc('identity')])), Rd(VRF_PROGRAM), Rd(SYSVAR_SLOT_HASHES_PUBKEY), Rd(SystemProgram.programId)];
const keysP = () => [Rd(session.publicKey, true), W(playerPda()), W(secretPda()), Rd(seasonPda())];
// begin_run spends a run from the Profile; a fight / finish_run pays the run's rewards into it
const keysBegin = () => [W(session.publicKey, true), W(playerPda()), W(secretPda()), Rd(seasonSecretPda()), Rd(seasonPda()), W(profilePda()), ...vrfTail()];
// the pool: the shard the program rolled for the next fight (cross-shard matchmaking), not the player's own
const keysReq = () => [W(session.publicKey, true), W(playerPda()), Rd(secretPda()), Rd(poolOf(cfg!.season, fightShard)), Rd(rankPda()), Rd(profilePda()), Rd(seasonPda()), ...vrfTail()];
// + the Tower: its Hero Book records the run's build (skipped by the program while the Tower is not made)
// remaining accounts: the other shards' pools this run fought ghosts in (their owners' defense results), then the Tower
const keysFinish = (pools: number[] = []) => [Rd(session.publicKey, true), W(playerPda()), W(secretPda()), W(poolPda()), W(rankPda()), W(profilePda()), Rd(seasonPda()), ...pools.map((s) => W(poolOf(cfg!.season, s))), W(towerPda())];
const tee = () => cfg!.mode === 'tee';
/** for townChain.ts (the town on chain): the connected chain's pieces; null before chainConnect */
export const chainParts = () => (cfg && game && session ? { cfg, game, owner, session, ix, W, Rd, vrfTail, sendSession, sendOwner, pda, enc, u32, u16, seasonPda, configPda, profilePda, towerPda, slicePda, boardPda, playerPda, poolPda, poolOf, rankPda, monumentPda, seasonSecretPda } : null);
/** the season's public Monument (town.rs: the community total and the town feed) */
const monumentPda = () => pda([enc('monument'), u32(cfg!.season)]);

/** `delegate` / `set_permission` kinds (program K_*) */
const K_PLAYER = 0, K_SECRET = 1, K_PROFILE = 5, K_TOWER = 7, K_TSLICE = 8;
/** args of `delegate` / `set_permission`: kind u8, season u32, shard u16 (a Tower slice: its index) */
const kindArgs = (kind: number, shard = cfg!.shard) => [kind, ...u32(cfg!.season), ...u16(shard)];
function delegateIx(kind: number, acc: PublicKey, shard?: number): TransactionInstruction {
  return ix('delegate', kindArgs(kind, shard), [
    Rd(owner, true),
    Rd(prog()), // season_acc: none (only the season secret's delegation needs it)
    W(pda([enc('buffer'), acc.toBytes()])),
    W(pda([enc('delegation'), acc.toBytes()], DLP)),
    W(pda([enc('delegation-metadata'), acc.toBytes()], DLP)),
    W(acc),
    Rd(new PublicKey(cfg!.validator!)),
    // config: none (only the season secret's delegation is checked against it). The program's own fields come
    // before the ones the #[delegate] macro appends (owner program, delegation program, system program).
    Rd(prog()),
    Rd(prog()), // owner_program
    Rd(DLP),
    Rd(SystemProgram.programId),
  ]);
}
function permissionIx(kind: number, acc: PublicKey, shard?: number): TransactionInstruction {
  return ix('set_permission', kindArgs(kind, shard), [
    W(owner, true), Rd(prog()) /* season_acc: none */, W(acc), W(pda([enc('permission:'), acc.toBytes()], PERMISSION_PROGRAM)),
    Rd(PERMISSION_PROGRAM), W(MAGIC_VAULT), Rd(MAGIC_PROGRAM), Rd(prog()) /* config: none */,
  ]);
}

/** add a key's signature (the game key never leaves gameKey.ts: it signs the message, nothing reads its secret) */
async function signWith(tx: Transaction, k: GameKey): Promise<void> {
  tx.addSignature(k.publicKey, Buffer.from(await k.sign(tx.serializeMessage())));
}
/** the RPC asked us to slow down (HTTP 429; web3.js gives up after its own few retries) */
const rateLimited = (e: unknown) => /\b429\b|too many requests/i.test(e instanceof Error ? e.message : String(e));
/**
 * Wait until a transaction is confirmed (or failed), for about `tries` × 150 ms. The TEE is asked every 150 ms; the
 * public Solana RPC every 1 s (it allows ~40 calls of one method per 10 s: polling it at 150 ms got 429s while the
 * setup's transactions were confirming, and the setup stopped after it was sent, 2026-12-17), and a 429 there only
 * slows the polling down, it is not a failure.
 */
/**
 * A failure that says nothing about the transaction itself: a rate limit, the network, a request with no answer in
 * time, a 5xx. The transaction may have landed all the same: its confirmation is asked again, not given up.
 */
export const transientNet = (e: unknown) => rateLimited(e) || /failed to fetch|fetch failed|networkerror|load failed|no answer after|ECONN|aborted|\b50[0-4]\b|bad gateway|service unavailable/i.test(e instanceof Error ? e.message : String(e));
/** while confirming, the same signed transaction is sent again this often (a transaction an RPC or the TEE dropped
 *  lands on a resend; one that landed is not run twice: the same signature) */
const RESEND_MS = 3000;
async function confirm(c: Connection, sig: string, tries = 200, resend?: () => Promise<unknown>): Promise<string> {
  const until = Date.now() + tries * 150;
  const every = c === base ? 1000 : 150;
  let wait = every;
  let nextResend = Date.now() + RESEND_MS;
  while (Date.now() < until) {
    let st: SignatureStatus | null;
    try {
      st = (await c.getSignatureStatuses([sig])).value[0];
      wait = every;
    } catch (e) {
      // a 429 slows the polling down; the network (offline a moment, an RPC that did not answer) is asked again
      // until the deadline instead of failing an action that may have landed (2026-12-21)
      if (!transientNet(e)) throw e;
      wait = Math.min(wait * 2, 8000);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!st && resend && Date.now() >= nextResend) {
      nextResend = Date.now() + RESEND_MS;
      void resend().catch(() => {});
    }
    if (st?.err) {
      const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
      throw new Error(`transaction failed: ${(t?.meta?.logMessages ?? []).filter((l) => l.includes('Error') || l.includes('rejected')).slice(-2).join(' | ') || JSON.stringify(st.err)}`);
    }
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
    await new Promise((r) => setTimeout(r, wait));
  }
  throw new Error('transaction timeout');
}
/** gameplay: signed and paid by the session key. `quiet`: a background send (the UI already shows its result):
 * no busy layer, only the receipt once it lands */
function sendSession(ixs: TransactionInstruction[], units = 1_400_000, opts: { quiet?: boolean } = {}): Promise<string> {
  const run = async () => {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixs);
    tx.feePayer = session.publicKey;
    if (isOffline()) throw notSentError(new Error('offline: the browser has no network'));
    try {
      tx.recentBlockhash = (await game.getLatestBlockhash('confirmed')).blockhash;
    } catch (e) {
      throw transientNet(e) ? notSentError(e) : e;
    }
    await signWith(tx, session);
    return sendAndConfirm(game, tx, { skipPreflight: true }, undefined, opts.quiet ? undefined : busySig);
  };
  if (!opts.quiet) return chainTrack('send', run);
  const t0 = Date.now();
  return run().then((sig) => { noteReceipt({ sig, ms: Date.now() - t0, rolled: false, quiet: true }); return sig; }, (e) => { throw friendlier(e); });
}
/**
 * Send options: Solana transactions are simulated first (preflight), so one that would fail is refused before it is
 * sent and costs no fee. The TEE's are not: a transaction on private accounts simulates as empty there, and the TEE
 * charges no fee for a failed one.
 */
const sendOpts = (c: Connection) => ({ skipPreflight: c !== base, preflightCommitment: 'confirmed' as const });
/** setup: signed and paid by the owner (Phantom popup, or the burner key) */
async function sendOwner(c: Connection, ixs: TransactionInstruction[]): Promise<string> {
  return (await sendOwnerAll(c, [ixs]))[0];
}
/**
 * Several owner transactions with ONE approval (Phantom signAllTransactions), sent and confirmed one after another
 * (each may need the one before): a failure stops there, and the next connect carries on from what exists on chain.
 */
async function sendOwnerAll(c: Connection, list: TransactionInstruction[][]): Promise<string[]> {
  const groups = list.filter((ixs) => ixs.length).map((ixs) => ({ c, ixs }));
  if (!groups.length) return [];
  return (await sendOwnerPlan(groups, groups.length)).sigs;
}
/**
 * A signed Solana transaction that can never land: its blockhash ran out before it was sent. A blockhash lasts 150
 * blocks, and devnet makes ~4.2 a second (250 a minute, measured 2026-12-17): about 36 s from the moment the game
 * asks for the approval. A player who reads the wallet popup longer than that got "Blockhash not found" and the
 * connect failed (2026-12-17).
 */
class StaleSign extends Error {}
const staleHash = (e: unknown) => /blockhash not found|block height exceeded/i.test(e instanceof Error ? e.message : String(e));
/** send one signed owner transaction; StaleSign when (and only when) it can no longer land */
async function sendFresh(s: SignedTx): Promise<string> {
  const valid = () => s.c.isBlockhashValid(s.bh, { commitment: 'confirmed' }).then((r) => r.value, () => true);
  if (s.c === base && !(await valid())) throw new StaleSign('the approval ran out of time');
  try {
    return await sendSigned(s);
  } catch (e) {
    if (s.c !== base) throw e;
    if (staleHash(e)) throw new StaleSign('the approval ran out of time');
    // sent but never seen: if its blockhash is gone too, it cannot land any more, so signing it again is safe
    if (e instanceof Error && e.message === 'transaction timeout' && !(await valid())) {
      const sig = bs58.encode(s.tx.signature!);
      const st = (await s.c.getSignatureStatuses([sig], { searchTransactionHistory: true }).catch(() => null))?.value[0];
      if (!st) throw new StaleSign('the approval ran out of time');
      if (!st.err) return sig;
    }
    throw e;
  }
}
/**
 * Sign every group with ONE approval, then send and confirm the first `sendN` in order (each may need the one before);
 * the rest stay signed and unsent (the TEE part of the setup). When the approval took longer than a blockhash lasts,
 * the wallet is asked again for what has not landed yet (at most twice): the player sees why.
 */
async function sendOwnerPlan(groups: { c: Connection; ixs: TransactionInstruction[] }[], sendN: number): Promise<{ sigs: string[]; rest: SignedTx[] }> {
  const sigs: string[] = [];
  let signed = await signOwnerPlan(groups);
  for (let round = 0; ; round++) {
    let i = 0;
    try {
      await chainTrack('send', async () => {
        for (; i < sendN; i++) sigs.push(await sendFresh(signed[i]));
      });
      return { sigs, rest: signed.slice(sendN) };
    } catch (e) {
      if (!(e instanceof StaleSign) || round >= 2) throw e;
      console.info('[chain] the wallet approval took longer than a blockhash lasts: asking again', { sent: i, left: sendN - i });
      groups = groups.slice(i);
      sendN -= i;
      setChainStatus('approve', L('อนุมัติไม่ทันเวลา (ธุรกรรมบนเชนใช้ได้ราว 30 วินาที): กรุณาอนุมัติอีกครั้งใน wallet', 'the approval took too long (a chain transaction lasts about 30 s): please approve again in your wallet'));
      signed = await signOwnerPlan(groups);
    }
  }
}
/** an owner transaction signed and not sent yet: where it goes, and the blockhash it was signed with */
interface SignedTx { c: Connection; tx: Transaction; bh: string }
/**
 * Sign every group as one transaction, ALL WITH ONE APPROVAL (one wallet popup; a Privy wallet: the game's confirm
 * screen first), each with its own network's blockhash (Solana's, or the TEE's). Nothing is sent.
 */
async function signOwnerPlan(groups: { c: Connection; ixs: TransactionInstruction[] }[]): Promise<SignedTx[]> {
  const hashes = new Map<Connection, string>();
  for (const g of groups) if (!hashes.has(g.c)) hashes.set(g.c, (await g.c.getLatestBlockhash('confirmed')).blockhash);
  const txs = groups.map((g) => {
    const tx = new Transaction().add(...g.ixs);
    tx.feePayer = owner;
    tx.recentBlockhash = hashes.get(g.c)!;
    return tx;
  });
  let signed: Transaction[];
  if (wallet) {
    const w = wallet;
    // a wallet with no popup of its own (Privy): the game asks the player first, with what is being approved. Asked
    // BEFORE the busy layer: that layer holds every click, and held the approval card's own buttons (2026-12-17)
    if (!w.ownPopup) await ownerConfirm(status.msg, txs.length);
    signed = await chainTrack('sign', () => w.signAll(txs));
    if (signed.length !== txs.length) throw new Error('the wallet signed fewer transactions than asked');
  } else {
    for (const tx of txs) await signWith(tx, session);
    signed = txs;
  }
  return signed.map((tx, i) => ({ c: groups[i].c, tx, bh: hashes.get(groups[i].c)! }));
}
async function sendSigned(s: SignedTx, tries?: number): Promise<string> {
  return sendAndConfirm(s.c, s.tx, sendOpts(s.c), tries, busySig);
}
/**
 * Send a signed transaction and wait for it. Its signature is known before it is sent, so a send that got no clear
 * answer (the network, a timeout) is confirmed all the same, and sent again while it is waited for; a send the RPC
 * refused (preflight: it would fail) still fails at once. Offline: refused before anything is sent.
 */
async function sendAndConfirm(c: Connection, tx: Transaction, opts: SendOptions, tries?: number, onSig?: (sig: string) => void): Promise<string> {
  if (isOffline()) throw notSentError(new Error('offline: the browser has no network'));
  const raw = tx.serialize();
  const sig = bs58.encode(tx.signature!);
  try {
    await c.sendRawTransaction(raw, opts);
  } catch (e) {
    if (!transientNet(e)) throw e;
    console.warn('[chain] the send got no clear answer: waiting for it all the same (and sending it again)', e instanceof Error ? e.message : e);
  }
  onSig?.(sig);
  return confirm(c, sig, tries, () => c.sendRawTransaction(raw, { skipPreflight: true }));
}
/** the game's own approval screen for a wallet without a popup (set by the UI; no UI: approved) */
let ownerConfirm: (what: string, n: number) => Promise<void> = async () => {};
export const setOwnerConfirm = (f: (what: string, n: number) => Promise<void>) => { ownerConfirm = f; };

// ---------------- what is in flight (the UI's busy layer, chainUi.ts) ----------------
/** step: 'sign' a wallet approval, 'send' a transaction on its way to confirmation, 'random' waiting for the VRF answer */
export type BusyStep = 'sign' | 'send' | 'random';
export interface ChainBusy { n: number; since: number; step: BusyStep; what: string; sig: string; /** a player-facing line (localized) */ note: string }
const busy: ChainBusy = { n: 0, since: 0, step: 'send', what: '', sig: '', note: '' };
/** bumped when the player leaves a wait (chainBusyLeave): calls of an earlier round no longer count in `busy` */
let busyRound = 0;
const busyFns: (() => void)[] = [];
export const onChainBusy = (f: () => void) => busyFns.push(f);
export const chainBusy = (): Readonly<ChainBusy> => busy;
/**
 * The player left a long wait (the card's "Check again"): the layer goes, the game is usable again. The calls still
 * running carry on (an action may still land: the game reads the chain again right after) but no longer hold the
 * layer; when they end they throw LeftWait (chainLeft) instead of handing on a result.
 */
export class LeftWait extends Error {
  constructor() {
    super(L('ออกจากการรอแล้ว: เกมอ่านข้อมูลจากเชนใหม่', 'You left the wait: the game read the chain again'));
  }
}
export const chainLeft = (e: unknown) => e instanceof LeftWait;
export function chainBusyLeave() {
  busyRound++;
  Object.assign(busy, { n: 0, what: '', note: '', sig: '' });
  busyEmit();
}
const busyEmit = () => { for (const f of busyFns) f(); };
/** what the last action left on chain (the UI's receipt chip): its last transaction, how long it took, whether it
 * waited for a VRF roll */
export interface ChainReceipt { sig: string; ms: number; rolled: boolean; quiet: boolean; at: number }
let receipt: ChainReceipt | null = null;
const receiptFns: (() => void)[] = [];
export const onChainReceipt = (f: () => void) => receiptFns.push(f);
export const chainReceipt = () => receipt;
function noteReceipt(r: Omit<ChainReceipt, 'at'>) {
  if (!r.sig) return;
  receipt = { ...r, at: Date.now() };
  for (const f of receiptFns) f();
}
/** the player's text for a failure (the raw text stays in the console) */
function friendlier(e: unknown): Error {
  const raw = e instanceof Error ? e.message : String(e);
  // the browser is offline: that is the reason, whatever the request said
  const nice = friendlyChainError(isOffline() && transientNet(e) ? 'offline: the browser has no network' : raw);
  // the season moved on (paused, over, a new one): read the Config again so the game says so
  const g = gameErrorOf(raw);
  if (g === 'SeasonOver' || g === 'SeasonPaused' || g === 'NotCurrentSeason' || g === 'BadSeasonState') void chainCheckSeason();
  if (nice === raw) return e instanceof Error ? e : new Error(raw);
  console.warn('[chain]', raw);
  const out = new Error(nice);
  (out as Error & { raw?: string }).raw = raw;
  return chainNotSent(e) ? notSentError(out) : out;
}
/** a background action that waited for a VRF roll has landed: its receipt (🎲) */
export function chainQuietRoll(sig: string, ms: number) { noteReceipt({ sig, ms, rolled: true, quiet: true }); }
/** a background town roll turned up lucky finds (ids of sim/farm FINDS): the UI shows them */
let foundFn: (ids: string[]) => void = () => {};
export const onChainFound = (f: (ids: string[]) => void) => { foundFn = f; };
export const chainFound = (ids: string[]) => foundFn(ids);
/** a background action (already shown to the player) was refused on chain: the UI says so and reloads the state */
let syncFail: (msg: string) => void = (m) => console.error('[chain] background action failed:', m);
export const onChainSyncFail = (f: (msg: string) => void) => { syncFail = f; };
export const chainSyncFail = (msg: string) => syncFail(msg);
/** the town's background sends all landed: the UI reads the town again (the chain's, in place of the prediction) */
let townConfirmedFn: () => void = () => {};
export const onChainTownConfirmed = (f: () => void) => { townConfirmedFn = f; };
export const chainTownConfirmed = () => townConfirmedFn();
let rolledInAction = false;
let failedInAction = false;
function busySig(sig: string) { busy.sig = sig; busyEmit(); }
/** a line for the busy card while the current action runs (already localized, e.g. a climb's progress) */
export function chainBusyNote(note: string) { if (busy.n) { busy.note = note; busyEmit(); } }
/** count `p` as in flight while it runs (nested calls: the innermost step shows, the outer one comes back after).
 * Other chain modules wrap a whole action in it (a send, then a wait for its VRF answer) so it reads as one wait. */
export async function chainTrack<T>(step: BusyStep, p: () => Promise<T>, what = ''): Promise<T> {
  const prev = { step: busy.step, what: busy.what };
  const round = busyRound;
  if (!busy.n++) { busy.since = Date.now(); busy.sig = ''; busy.note = ''; rolledInAction = false; failedInAction = false; }
  busy.step = step;
  if (step === 'random') rolledInAction = true;
  if (what) busy.what = what;
  busyEmit();
  try {
    const out = await p();
    // the player left this wait and the game read the chain again: the result is not handed on (the UI would play
    // the same fight twice); the caller stops here
    if (round !== busyRound) throw new LeftWait();
    return out;
  } catch (e) {
    if (round !== busyRound || e instanceof LeftWait) throw e instanceof LeftWait ? e : new LeftWait();
    failedInAction = true;
    throw friendlier(e);
  } finally {
    // a wait the player left (chainBusyLeave): this call no longer counts (no return here: it would swallow the
    // call's own result or error)
    if (round === busyRound) {
      busy.n--;
      if (busy.n) Object.assign(busy, prev);
      else {
        if (!failedInAction) noteReceipt({ sig: busy.sig, ms: Date.now() - busy.since, rolled: rolledInAction, quiet: false });
        busy.what = '';
        busy.note = '';
      }
      busyEmit();
    }
  }
}

/** TEE RPC token for the session key (signs the login challenge itself: no wallet popup) */
async function teeToken(url: string, fresh = false): Promise<string> {
  const k = 'arena.chain.teeToken';
  try {
    const t = JSON.parse(localStorage.getItem(k) ?? 'null');
    if (!fresh && t && t.pk === session.publicKey.toBase58() && t.exp > Date.now() + 3600e3) return t.token;
  } catch { /* none */ }
  const { challenge } = await (await fetch(`${url}/auth/challenge?pubkey=${session.publicKey.toBase58()}`)).json();
  const sig = await session.sign(new TextEncoder().encode(challenge));
  const r = await (await fetch(`${url}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: session.publicKey.toBase58(), challenge, signature: bs58.encode(sig) }) })).json();
  if (!r.token) throw new Error('TEE login failed');
  try { localStorage.setItem(k, JSON.stringify({ pk: session.publicKey.toBase58(), token: r.token, exp: r.expiresAt ?? Date.now() + 29 * 86400e3 })); } catch { /* private mode */ }
  return r.token;
}
/**
 * The TEE connection's fetch (every game action and read goes through it; there is one TEE, no fallback):
 * - each request has a deadline (rpcFallback.ts fetchWithin): a TEE that takes a request and never answers fails it
 *   as "the network is slow" instead of holding the game on its wait card for good
 * - what it saw goes to the badge's network dot (netHealth.ts)
 * - a login token the TEE refuses (401: expired or revoked before the 29 days the cache keeps it) is replaced once by
 *   a new login with the session key (no wallet popup) and the request sent again
 */
function teeFetch(url: string, first: string): typeof fetch {
  let token = first;
  const once = (init?: RequestInit) => fetchWithin((...a) => fetch(...a), `${url}?token=${token}`, init, rpcTimeoutFor(init));
  const noted = async (init?: RequestInit) => {
    try {
      const r = await once(init);
      netNote(r.status >= 500 ? 'tee-down' : 'tee-ok');
      return r;
    } catch (e) {
      netNote('tee-down');
      throw e;
    }
  };
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const r = await noted(init);
    if (r.status !== 401) return r;
    console.warn('[chain] the TEE refused its login token: logging in again');
    token = await within(teeToken(url, true), 30_000, 'TEE login');
    return noted(init);
  }) as typeof fetch;
}

/** Player account offsets (8-byte discriminator + mochi-game Player, layout 7: + duel and defense fields at the end) */
const OFF = {
  vrfSlot: 8, pendSlot: 8 + 8, sessionExpiry: 8 + 32, sessionKey: 8 + 72, runNo: 8 + 208, bestScore: 8 + 216, lastSeed: 8 + 224,
  lookSeed: 8 + 220, revealedRun: 8 + 232, pendReq: 8 + 236, seat: 8 + 252, status: 8 + 253, lastDay: 8 + 255, lastResult: 8 + 256, lastKind: 8 + 257,
  shard: 8 + 248, pendState: 8 + 263, choices: 8 + 264, run: 8 + 268, prev: 8 + 268 + 184, lastOpp: 8 + 268 + 184 + 93,
  /** after run, prev, last_opp, journal (1323), claim_proof (128): the day-1 shop of each offered hero */
  preview: 8 + 268 + 184 + 93 + 93 + 1323 + 128,
  /** layout 5: the run's arena mode (0 Ranked, 1 Casual), after the preview and the random log */
  mode: 8 + 6350,
  /** the last fight's ghost: pool seat + 1 (0 = a bot); in the old padding after the board name */
  lastOppSeat: 8 + 6403,
  /** the next / current run's rules (0 Classic, 1 Moon Sprint) and Daily Event byte (begin_*), in the old padding */
  runRules: 8 + 6404, runEvent: 8 + 6405,
  /** layout 7: this run's fights against ghosts (for their owners' defense log), the last Moon Duel (duel.rs) */
  vsN: 8 + 6406, duelRes: 8 + 6407, duelSeed: 8 + 6408, duelNo: 8 + 6412, duelPday: 8 + 6416, duelPrac: 8 + 6418, duelDay: 8 + 6419,
  duelFlags: 8 + 6420, duelPaid: 8 + 6421, duelOppSeat: 8 + 6422, vs: 8 + 6423, duelMe: 8 + 6519, duelOpp: 8 + 6612,
  /** the guided first run (begin_guided): 1 until its training fight, 2 after it, 0 for any other run (old padding) */
  guided: 8 + 6705,
  /** layout 8 (cross-shard matchmaking): the next fight's shard, the shards known to have players, each `vs`
   * entry's shard, the entries whose defense result still waits for another shard's pool (bit f = entry f) */
  oppShard: 8 + 6706, knownShards: 8 + 6708, vsShard: 8 + 6710, lastOppShard: 8 + 6758, vsPost: 8 + 6760,
};
/** the Player's bytes as the chain has them now (null: none this season) */
export const chainPlayerBytes = () => player();
export const PLAYER_OFF = OFF;
const ST = { IDLE: 0, PICK: 1, RUN: 2, ENDED: 3, FINAL: 4, WAIT_VRF: 5 } as const;
async function player(c = game): Promise<Uint8Array | null> {
  const a = await c.getAccountInfo(playerPda(), 'confirmed');
  const p = a ? new Uint8Array(a.data) : null;
  if (p && p.length >= OFF.oppShard + 2) fightShard = dvOf(p).getUint16(OFF.oppShard, true);
  return p;
}
const dvOf = (p: Uint8Array) => new DataView(p.buffer, p.byteOffset, p.byteLength);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** reject with a clear message if a step takes too long (instead of hanging on "connecting") */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: no answer after ${Math.round(ms / 1000)} s`)), ms))]);
}
/**
 * Send a VRF wait's retry. "Not timed out yet" is expected (null); any other failure is logged and returned, so a
 * callback that fails every time shows its cause when the wait gives up (chainErrors.ts vrfRetryFailure).
 */
export async function vrfRetry(send: () => Promise<unknown>, what: string): Promise<string | null> {
  try {
    await send();
    return null;
  } catch (e) {
    const why = vrfRetryFailure(e);
    if (why) console.warn(`[chain] ${what}: the VRF retry failed:`, why);
    return why;
  }
}
/**
 * Wait for the program's VRF callback: poll the player until `done`. After a while without an answer, ask the
 * program to re-send the SAME request (`retry`, refused by the program until its timeout); give up after `ms`.
 */
function waitRandom(done: (p: Uint8Array) => boolean, retry: () => TransactionInstruction, what: string, ms = 120_000): Promise<Uint8Array> {
  return chainTrack('random', () => pollRandom(done, retry, what, ms), what);
}
async function pollRandom(done: (p: Uint8Array) => boolean, retry: () => TransactionInstruction, what: string, ms: number): Promise<Uint8Array> {
  const t0 = Date.now();
  let nextRetry = t0 + 20_000;
  let lastRetry: string | null = null;
  for (;;) {
    // a read the network dropped is asked again until the deadline (the request is on chain: its answer will come)
    let p: Uint8Array | null = null;
    let dropped = false;
    try {
      p = await player();
    } catch (e) {
      if (!transientNet(e)) throw e;
      dropped = true;
    }
    if (p && done(p)) return p;
    if (Date.now() > t0 + ms) throw new Error(noRandomness(what, Math.round(ms / 1000), lastRetry));
    if (dropped) { await sleep(1000); continue; }
    if (Date.now() > nextRetry) {
      nextRetry = Date.now() + 20_000;
      lastRetry = await vrfRetry(() => sendSession([retry()]), what) ?? lastRetry;
    }
    await sleep(250);
  }
}

// ---------------- public API for the UI ----------------
/** `wallet`: the owner wallet's name ("Phantom", "Email wallet"), null for the burner test wallet */
export const chainInfo = () => (cfg && owner && session ? { mode: cfg.mode ?? 'local', owner: owner.toBase58(), session: session.publicKey.toBase58(), wallet: wallet?.label ?? null, walletKind: wallet?.kind ?? null, player: playerPda().toBase58(), season: cfg.season, shard: myShard } : null);
export interface ChainStart {
  status: number;
  /** the run in progress (status RUN / ENDED) */
  run: Uint8Array | null;
  /** hero choices of the run being started (status PICK) */
  choices: string[] | null;
  /** their day-1 shops (card bonuses), shown before the pick */
  preview: Record<string, (Offer | null)[]> | null;
  /** a random action was requested and waits for its VRF answer (e.g. the page was reloaded meanwhile) */
  pending: boolean;
  /** the run's cosmetic seed (public, set with the hero choices): the offered heroes' looks = the run's look */
  lookSeed: number;
  /** the arena mode of the run being started or played */
  mode: ChainMode;
  /** its run rules (a Casual run: Classic or Moon Sprint) */
  rules: RulesId;
}
export type ChainMode = 'casual' | 'ranked';
const modeOf = (p: Uint8Array): ChainMode => (p[OFF.mode] === 1 ? 'casual' : 'ranked');
const rulesOfPlayer = (p: Uint8Array): RulesId => (p[OFF.runRules] === 1 ? 'sprint' : 'classic');
/** the day-1 shop of each offered hero, published by the program with the hero choices */
const previewOf = (p: Uint8Array): Record<string, (Offer | null)[]> =>
  Object.fromEntries(choicesOf(p).map((h, i) => [h, Array.from({ length: 5 }, (_, k) => offerOf(p.subarray(OFF.preview + 55 * i + 11 * k, OFF.preview + 55 * i + 11 * (k + 1))))]));
/** a Casual offer with fewer usable heroes than places leaves 255 in the rest */
const choicesOf = (p: Uint8Array) => [...p.subarray(OFF.choices, OFF.choices + 3)].filter((h) => h < HEROES.length).map((h) => HEROES[h].id);
const startOf = (p: Uint8Array): ChainStart => {
  const st = p[OFF.status];
  return { status: st, run: st === ST.RUN || st === ST.ENDED ? p.slice(OFF.run, OFF.run + 184) : null, choices: st === ST.PICK ? choicesOf(p) : null, preview: st === ST.PICK ? previewOf(p) : null, pending: p[OFF.pendState] === 1, lookSeed: dvOf(p).getUint32(OFF.lookSeed, true), mode: modeOf(p), rules: rulesOfPlayer(p) };
};

/** What a wallet with something to set up is about to do: the onboarding screens show it and choose (chainUi.ts). */
export interface SetupPlan {
  /** the owner wallet's address */
  wallet: string;
  /** a new player this season (a season account is made) */
  fresh: boolean;
  /** the wallet chose its name before (else the setup can claim one in the same approval) */
  named: boolean;
  /** the Tower's fight storage is not made yet (can be made in the same approval, or before the first counted climb) */
  storageMissing: boolean;
  /** what the setup costs with / without the name and the fight storage (lamports; `need` = what to hold) */
  price(o: { name: boolean; storage: boolean }): SetupCost;
  /** the game key's approval lasts this many days */
  sessionDays: number;
  /** a test network (devnet / local): SOL comes free from a faucet */
  testNet: boolean;
}
export interface SetupChoice {
  /** a name to claim now (absent: none, or the wallet has one) */
  name?: string;
  /** make the Tower's fight storage now (no approval later before the first counted climb) */
  storage: boolean;
}
export interface ConnectOpts {
  /** the owner wallet to use (default: the one this browser used last, else Phantom when installed) */
  wallet?: WalletKind;
  /** a setup is needed: the UI explains it, asks for the name, makes sure of the SOL, then resolves (or rejects to stop) */
  onSetup?: (plan: SetupPlan) => Promise<SetupChoice>;
  /** scripts only (onchain/scripts/devnet-zero-key.mts): a ready owner wallet (a test key), used as is */
  owner?: OwnerWallet;
  /** scripts only: the game key's top-up for this connect (lamports; overrides chain.json `sessionTopUp`) */
  topUp?: number;
}
export class SetupCancelled extends Error {}
/** the onboarding asked which wallet to use: no wallet was chosen yet (the UI shows the choice) */
export class NoWalletChosen extends Error {}

/** this network's config (chain.json / chain-local.json), read once per page */
let netCache: Promise<ChainNet> | null = null;
export function chainNet(): Promise<ChainNet> {
  netCache ??= fetch(new URLSearchParams(location.search).get('net') === 'local' ? '/chain-local.json' : '/chain.json', { cache: 'no-store' }).then(async (r) => {
    if (!r.ok) { netCache = null; throw new Error(`chain network config: HTTP ${r.status}`); }
    return (await r.json()) as ChainNet;
  });
  return netCache;
}

/**
 * Connect the owner wallet, set up what is missing for it (the one-time setup: one approval, a second only if the
 * TEE part ran out of time), approve this browser's game key if needed, take a pool seat, and return the chain's
 * current run (if any).
 */
export async function chainConnect(onStatus: (s: string) => void = () => {}, silent = false, take = false, opts: ConnectOpts = {}): Promise<ChainStart> {
  const net = await chainNet();
  stopSeasonWatch();
  cfg = { mode: net.mode, rpc: net.rpc, rpcFallback: net.rpcFallback, rpcBatch: net.rpcBatch, tee: net.tee, validator: net.validator, program: net.program, shard: net.shard ?? 0, shards: net.shards, sessionTopUp: net.sessionTopUp, privyAppId: net.privyAppId, season: 0 };
  myShard = cfg.shard;
  base = baseConnection(cfg);
  // the season: the program's Config, now. No fallback: a season this browser cannot read is not played.
  setChainStatus('connecting', L('กำลังอ่านซีซันจากเชน…', 'reading the season from the chain…'));
  const sv = await within(readSeasonNow(), 30_000, 'Solana RPC (season)');
  if (sv.phase === 'none' || sv.phase === 'noconfig' || sv.phase === 'bad') { setSeasonView(sv); throw new SeasonUnavailable(sv); }
  cfg.season = sv.current;
  const prevSeason = lastSeason();
  if (resetIfNewSeason(cfg.season) && !opts.owner) {
    // a new season: in again as a new player, from the top (the Knight demo, the story, then the wallet)
    location.reload();
    return new Promise<never>(() => {});
  }
  setSeasonView({ ...sv, bound: cfg.season });
  owner = undefined as unknown as PublicKey;
  session = undefined as unknown as GameKey;
  const burner = new URLSearchParams(location.search).get('wallet') === 'burner';
  const say = (state: ChainStatus, msg: string) => { console.info('[chain] step:', msg || state); setChainStatus(state, msg); onStatus(msg); };
  if (!burner) {
    const kind = opts.owner?.kind ?? opts.wallet ?? rememberedKind() ?? (silent && phantomInstalled() ? 'phantom' : null);
    if (!kind) {
      setChainStatus('loggedout');
      throw silent ? new NotLoggedIn('not logged in') : new NoWalletChosen('choose a wallet');
    }
    say('connecting', kind === 'privy' ? L('กำลังเปิดกระเป๋าอีเมล…', 'opening your email wallet…') : L('กำลังเชื่อมต่อ Phantom…', 'connecting Phantom…'));
    let w: OwnerWallet;
    try {
      w = opts.owner ?? (kind === 'privy' ? await (await import('./privyWallet')).connectPrivy({ appId: cfg.privyAppId, silent, rpc: cfg.rpc }) : await connectPhantom(silent));
    } catch (e) {
      wallet = null;
      setChainStatus('loggedout');
      throw silent ? new NotLoggedIn('not logged in') : e;
    }
    wallet = w;
    w.onGone((reload) => {
      if (wallet !== w) return;
      if (reload) location.reload();
      else if (!loggingOut) walletGone();
    });
    rememberKind(w.kind);
    owner = w.publicKey;
    session = (await loadGameKey(sessionStore(owner), true))!;
  } else {
    wallet = null;
    session = (await loadGameKey(BURNER_KEY, true))!;
    owner = session.publicKey;
  }
  if (!(await lockTab(owner, take))) {
    setChainStatus('othertab');
    throw new OtherTab('this wallet is already playing in another tab');
  }
  if (tee()) {
    const url = cfg!.tee!.startsWith('/') ? `${location.origin}${cfg!.tee}` : cfg!.tee!;
    say('connecting', L('กำลังเข้าสู่ระบบ MagicBlock TEE…', 'logging in to the MagicBlock TEE…'));
    const token = await within(teeToken(url), 30_000, 'TEE login');
    game = new Connection(`${url}?token=${token}`, { commitment: 'confirmed', fetch: teeFetch(url, token) });
  } else {
    game = base;
    for (const pk of [owner, session.publicKey]) {
      if ((await base.getBalance(pk)) < 50_000_000) await base.confirmTransaction(await base.requestAirdrop(pk, 1_000_000_000), 'confirmed');
    }
  }
  const burnerOwner = owner.equals(session.publicKey);
  rate = 0;
  say('connecting', L('กำลังหาบัญชีของคุณ…', 'looking for your accounts…'));
  const slices = [0, 1, 2].map((i) => slicePda(i));
  const [pInfo, profInfo, towerInfo, ...sliceInfo] = await within(base.getMultipleAccountsInfo([playerPda(), profilePda(), towerPda(), ...slices], 'confirmed'), 30_000, 'Solana RPC (accounts)');
  const fresh = !pInfo, noProfile = !profInfo, noTower = !towerInfo;
  const storageMissing = sliceInfo.some((a) => !a || a.data.length !== SIZES.slice || (tee() && a.owner.equals(prog())));
  // a season that is over takes no new account (init_player refuses it); a wallet already in it may still look and
  // archive a run that ended
  if (!canConnect(sv.phase, !fresh)) throw new SeasonUnavailable(sv);
  // the game key's SOL: in TEE mode none (the TEE charges no fees) unless chain.json says otherwise; topped up only
  // when it runs low (a key kept from an earlier season or visit still has its SOL)
  const topUpAmt = tee() ? Math.max(0, opts.topUp ?? cfg!.sessionTopUp ?? 0) : 0;
  const topUp = topUpAmt > 0 && !burnerOwner && (await base.getBalance(session.publicKey)) < SESSION_LOW ? topUpAmt : 0;
  // this wallet's ended seasons (finalized, back on Solana): closed in the same approval, their rent comes back
  const old = fresh ? await endedSeasons() : [];
  // the pool shard: a first guess with a free seat (the program seats the player wherever it finds one)
  if (fresh) myShard = await pickShard();
  // owner approval (Solana): what is missing is made and delegated to the TEE
  const made: Acct[] = [];
  const setup: TransactionInstruction[] = old.map((o) => closePlayerIx(o.season));
  if (fresh) {
    setup.push(ix('init_player', [...u32(cfg!.season), ...u16(myShard)], [W(owner, true), W(playerPda()), W(secretPda()), Rd(SystemProgram.programId), Rd(seasonPda())]));
    made.push('player', 'secret');
  }
  if (noProfile) {
    setup.push(ix('init_profile', [], [W(owner, true), W(profilePda()), Rd(SystemProgram.programId)]));
    made.push('profile');
  }
  if (topUp) setup.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: session.publicKey, lamports: topUp }));
  if (tee()) {
    if (fresh) setup.push(delegateIx(K_PLAYER, playerPda()), delegateIx(K_SECRET, secretPda()));
    if (noProfile) setup.push(delegateIx(K_PROFILE, profilePda()));
  }
  // the Tower (Hero Book, Seals, climbs): made at setup, so the first runs already fill the Hero Book
  const tower: TransactionInstruction[] = [];
  if (noTower) {
    tower.push(ix('init_tower', [], [W(owner, true), W(towerPda()), Rd(SystemProgram.programId)]));
    if (tee()) tower.push(delegateIx(K_TOWER, towerPda()));
    made.push('tower');
  }
  const refund = old.reduce((s, o) => s + o.lamports, 0);
  const rateNow = setup.length || tower.length ? await rentRate() : 0;
  // the season account as it is (a wallet already in this season: read before anything is signed)
  let p: Uint8Array | null = null;
  if (!fresh) {
    say('connecting', L('กำลังอ่านบัญชีของคุณ…', 'reading your account…'));
    for (let i = 0; i < 3 && !(p = await player()); i++) await sleep(1000);
  }
  if (p) myShard = shardOf(p);
  // the game key's approval (TEE; first time / new browser key / after expiry): this browser's key on the season
  // account, the town and the Tower, with the TEE privacy (player / town / Tower = owner + key; secret = nobody)
  const live = !noProfile && !!p && keyLive(p, 600);
  const tw = towerPda();
  const twMark = `${tw.toBase58()}:${session.publicKey.toBase58()}`;
  let twKnown = false;
  try {
    const k = JSON.parse(localStorage.getItem(TOWER_SESSION_KEY) ?? 'null');
    twKnown = k?.mark === twMark && k.until > Date.now() / 1000 + 600;
  } catch { /* private mode */ }
  // The mark is only this browser's memory: another browser or site of the same wallet (staging and localhost, a
  // phone) may have moved the Tower to its own key since. The TEE does not show a private Tower to a key it does not
  // name: then this key is approved on the Tower again, in the same approval (2026-12-21: the Tower page said "Cannot
  // reach the server" while the town read fine). A failed read is not taken as an answer.
  if (twKnown && tee() && !noTower && !burnerOwner) {
    const seen = await game.getAccountInfo(tw, 'confirmed').then((a) => !!a, () => true);
    if (!seen) {
      console.info('[chain] the TEE does not show the Tower to this browser\'s key: approving it again');
      twKnown = false;
    }
  }
  // a new approval of this browser's key (not live) covers the Tower too: it is one approval either way
  const towerSession = noTower || ((!twKnown || !live) && !burnerOwner);
  const until = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 - 120;
  const approve = approveIxs({ live, burnerOwner, towerSession, until });

  // ---- the one-time setup: the onboarding screens explain it, take the name, make sure of the SOL ----
  let choice: SetupChoice = { storage: false };
  const named = !!(await chainMyName().catch(() => null));
  const price = (o: { name: boolean; storage: boolean }) => setupCost({
    rate: rateNow,
    make: [...made, ...(o.name && !named ? ['name' as const] : []), ...(o.storage && storageMissing ? ['slice' as const, 'slice' as const, 'slice' as const] : [])],
    delegate: tee() ? [...made, ...(o.storage && storageMissing ? ['slice' as const, 'slice' as const, 'slice' as const] : [])] : [],
    topUp,
    txs: (setup.length ? 1 : 0) + (tower.length ? 1 : 0) + (o.name && !named ? 1 : 0) + (o.storage && storageMissing ? sliceSetupGroups(sliceInfo).filter((g) => g.length).length : 0),
    refund,
  });
  if ((setup.length || tower.length) && opts.onSetup) {
    choice = await opts.onSetup({ wallet: owner.toBase58(), fresh, named, storageMissing, price, sessionDays: SESSION_DAYS, testNet: chainTestNet() });
  }
  const nameIxs = choice.name && !named ? await nameClaimIxs(choice.name) : [];
  const storage = choice.storage && storageMissing && !!(setup.length || tower.length);
  const sliceGroups = storage ? sliceSetupGroups(sliceInfo) : [];
  const solGroups = [setup, tower, nameIxs, ...sliceGroups].filter((g) => g.length);
  let signedTee: SignedTx[] = [];
  if (solGroups.length) {
    const cost = setupCost({
      rate: rateNow,
      make: [...made, ...(nameIxs.length ? ['name' as const] : []), ...(storage ? sliceInfo.flatMap((a) => (a && a.data.length === SIZES.slice ? [] : ['slice' as const])) : [])],
      delegate: tee() ? [...made, ...(storage ? sliceInfo.flatMap((a) => (a && a.data.length === SIZES.slice && !a.owner.equals(prog()) ? [] : ['slice' as const])) : [])] : [],
      topUp, txs: solGroups.length, refund,
    });
    await checkFunds(cost);
    const what = [fresh ? L('บัญชีซีซัน', 'your season account') : '', noProfile ? L('เมืองของคุณ', 'your town') : '', noTower ? L('หอคอยของคุณ', 'your Tower') : '', nameIxs.length ? L(`ชื่อ ${choice.name}`, `your name ${choice.name}`) : '', storage ? L('พื้นที่ไฟต์หอคอย', 'your Tower fight storage') : '', topUp ? L(`${sol(topUp)} SOL สำหรับกุญแจเกมของเบราว์เซอร์นี้`, `${sol(topUp)} SOL for this browser's game key`) : ''].filter(Boolean).join(', ');
    const back = old.length ? sol(refund) : '';
    // the TEE part is signed in the same approval (its own blockhash); sent once the accounts are on the TEE
    const teeGroups = tee() && !burnerOwner ? [approve, storage ? slices.map((k, i) => permissionIx(K_TSLICE, k, i)) : []].filter((g) => g.length) : [];
    say('approve', L(`อนุมัติครั้งเดียวใน wallet: ${what || 'ตั้งค่า'} และกุญแจเกม ${SESSION_DAYS} วัน (${sol(cost.total)} SOL${back ? `, ได้คืน ${back} จากซีซันที่แล้ว` : ''})`, `approve once in your wallet: ${what || 'set up'}${teeGroups.length ? ` and this browser's game key for ${SESSION_DAYS} days` : ''} (${sol(cost.total)} SOL${back ? `, ${back} back from your last season` : ''})`) + L(' · กดอนุมัติภายใน 30 วินาที', ' · approve within 30 s'));
    // a slow approval (longer than a blockhash lasts) is asked again for what has not landed, not a failed connect
    signedTee = (await sendOwnerPlan([...solGroups.map((ixs) => ({ c: base, ixs })), ...teeGroups.map((ixs) => ({ c: game, ixs }))], solGroups.length)).rest;
    names.delete(owner.toBase58());
    if (storage) try { localStorage.setItem(SLICES_KEY, tw.toBase58()); } catch { /* private mode */ }
  }
  const waitPlayer = async (what: string) => {
    say('connecting', what);
    let q: Uint8Array | null = null;
    for (let i = 0; i < 60 && !(q = await player()); i++) await sleep(1500);
    if (!q) throw new Error('season account not visible on the game RPC');
    return q;
  };
  if (fresh || (burnerOwner && !p)) p = await waitPlayer(tee() ? L('กำลังรอบัญชีของคุณบน TEE…', 'waiting for your account on the TEE…') : L('กำลังอ่านบัญชีของคุณ…', 'reading your account…'));
  if (approve.length) {
    // only a Tower made just now: its delegation has to reach the TEE first, and with no permission yet anyone reads
    // it there. A Tower that exists is private to the owner and its old browser key: this browser's new key cannot
    // read it until the approval, so waiting for it only cost 90 s on every new browser (2026-12-11).
    if (tee() && noTower) {
      say('connecting', L('กำลังรอหอคอยของคุณบน TEE…', 'waiting for your Tower on the TEE…'));
      for (let i = 0; i < 60 && !(await game.getAccountInfo(tw, 'confirmed').catch(() => null)); i++) await sleep(1500);
    }
    if (tee() && storage) {
      say('connecting', 'waiting for your Tower storage on the TEE…');
      for (let i = 0; i < 60; i++) {
        const a = await game.getMultipleAccountsInfo(slices, 'confirmed').catch(() => []);
        if (a.length === 3 && a.every(Boolean)) break;
        await sleep(1500);
      }
    }
    const sent = signedTee.length ? await sendPresigned(signedTee) : false;
    if (!sent) {
      // no setup (a returning wallet on a new browser, an expired key), or the signed TEE part ran out of time
      if (!burnerOwner) say('approve', L(`อนุมัติใน wallet: ให้เบราว์เซอร์นี้เล่นได้ ${SESSION_DAYS} วัน`, `approve in your wallet: let this browser play for ${SESSION_DAYS} days`));
      await sendOwnerAll(game, [approve, storage && tee() ? slices.map((k, i) => permissionIx(K_TSLICE, k, i)) : []]);
    }
    if (!live && !burnerOwner) p = await waitPlayer('reading your account…');
  }
  // a burner owner signs as itself (it is its own session key): its Tower approval never runs out
  if (towerSession || burnerOwner) {
    try { localStorage.setItem(TOWER_SESSION_KEY, JSON.stringify({ mark: twMark, until: burnerOwner ? Number.MAX_SAFE_INTEGER : until })); } catch { /* private mode */ }
  }
  if (p![OFF.seat] === 255 && canJoin(sv.phase)) p = await joinPool();
  myShard = shardOf(p!);
  // earlier seasons: a run there that ended but was never archived is archived now (finish_run has no season check,
  // so its rewards and its Hero Book entry are not lost to the season change). Found from the chain, not from this
  // browser's memory: retried at every connect until it lands or the season is wound up (finalize_player).
  await archiveOldRuns(prevSeason, burnerOwner);
  try { localStorage.setItem(LOGIN_KEY, '1'); } catch { /* private mode */ }
  startSeasonWatch();
  startKeyWatch();
  say('ready', '');
  return startOf(p!);
}

/** how long the game key's approval lasts (the program's MAX_SESSION is 7 days) */
export const SESSION_DAYS = 7;
const shardOf = (p: Uint8Array) => dvOf(p).getUint16(OFF.shard, true);
/** this browser's key is the season account's approved key for at least `marginS` more seconds */
const keyLive = (p: Uint8Array, marginS: number) => new PublicKey(p.subarray(OFF.sessionKey, OFF.sessionKey + 32)).equals(session.publicKey) && Number(dvOf(p).getBigInt64(OFF.sessionExpiry, true)) > Date.now() / 1000 + marginS;
/** the owner's game-key approval: the season account, the town, the Tower (+ their TEE privacy) */
function approveIxs(o: { live: boolean; burnerOwner: boolean; towerSession: boolean; until: number }): TransactionInstruction[] {
  const out: TransactionInstruction[] = [];
  if (!o.live && !o.burnerOwner) {
    out.push(
      ix('set_session', [...session.publicKey.toBytes(), ...i64(o.until)], [Rd(owner, true), W(playerPda())]),
      ix('set_profile_session', [...session.publicKey.toBytes(), ...i64(o.until)], [Rd(owner, true), W(profilePda())]),
    );
  }
  if (!o.live && tee()) out.push(permissionIx(K_PLAYER, playerPda()), permissionIx(K_SECRET, secretPda()), permissionIx(K_PROFILE, profilePda()));
  if (o.towerSession) {
    out.push(ix('set_tower_session', [...session.publicKey.toBytes(), ...i64(o.until)], [Rd(owner, true), W(towerPda())]));
    if (tee()) out.push(permissionIx(K_TOWER, towerPda()));
  }
  return out;
}
/**
 * Send the TEE part signed in the setup's approval. False (nothing landed; the caller asks the wallet again) when its
 * blockhash is no longer valid there, or when it does not land in 20 s. A late landing after the caller re-signed is
 * harmless: the approvals are idempotent (same key, same expiry; permissions are updated in place).
 */
async function sendPresigned(list: SignedTx[]): Promise<boolean> {
  try {
    for (const s of list) {
      const ok = await s.c.isBlockhashValid(s.bh, { commitment: 'confirmed' }).then((r) => r.value, () => true);
      if (!ok) { console.info('[chain] the signed game-key approval ran out of time: asking the wallet again'); return false; }
      await chainTrack('send', () => sendSigned(s, 130));
    }
    return true;
  } catch (e) {
    console.warn('[chain] the signed game-key approval did not land: asking the wallet again', e);
    return false;
  }
}

// ---------------- pool shards (["pool", season, shard], SEATS seats each) ----------------
/** seats per shard (program SEATS) */
export const POOL_SEATS = 6;
/** GameSeason (borsh, season.rs): `pools` (the shards made, in order: 0 .. pools-1) after the fixed fields */
export const SEASON_POOLS = 8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 2 + 2 + 2 + 8 + 8 + 8 + 8 + 8 + 32;
/** Ranking (8 disc + magic, season, used, closed, published, issued): `fill` (the shard taking seats), `seated` */
export const RANK_FILL = 8 + 12, RANK_SEATED = 8 + 14;
/**
 * The season's shards as the chain counts them: how many were made (GameSeason.pools, on Solana), which one takes
 * new players (Ranking.fill: seats fill in order, the program refuses any other) and how many have players
 * (Ranking.seated: every fight's shard is rolled over those). Nothing is probed and no client-side count is trusted.
 */
export async function readShardState(): Promise<{ pools: number; fill: number; seated: number }> {
  const [sa, rk] = await Promise.all([base.getAccountInfo(seasonPda(), 'confirmed'), game.getAccountInfo(rankPda(), 'confirmed')]);
  const pools = sa && sa.data.length >= SEASON_POOLS + 2 ? dvOf(new Uint8Array(sa.data)).getUint16(SEASON_POOLS, true) : 0;
  const r = rk ? dvOf(new Uint8Array(rk.data)) : null;
  return { pools, fill: r ? r.getUint16(RANK_FILL, true) : 0, seated: r ? r.getUint16(RANK_SEATED, true) : 0 };
}
/** the first guess for init_player: the shard taking seats now (join_pool seats the player in it) */
async function pickShard(): Promise<number> {
  return (await readShardState().catch(() => null))?.fill ?? cfg!.shard;
}
/** the season's pool is full: every shard's seats are taken (the season admin adds a shard: init_pool) */
export class SeasonFull extends Error {}
/**
 * Take a seat in the shard the season's Ranking names (`fill`). Two players racing for its last seat: the loser gets
 * WrongShard / PoolFull, reads the cursor again (it has moved on) and joins the next shard. No shard made past the
 * cursor yet: the season is full until the admin adds one.
 */
async function joinPool(): Promise<Uint8Array> {
  for (let round = 0; round < 4; round++) {
    const st = await readShardState();
    if (st.fill >= st.pools) break;
    try {
      await sendSession([ix('join_pool', [], [Rd(session.publicKey, true), W(playerPda()), W(poolOf(cfg!.season, st.fill)), W(rankPda())])]);
      const q = (await player())!;
      if (q[OFF.seat] !== 255) { myShard = shardOf(q); return q; }
    } catch (e) {
      const g = gameErrorOf((e as Error & { raw?: string }).raw ?? (e as Error).message);
      if (g === 'PoolFull' || g === 'WrongShard') { console.info(`[chain] pool shard ${st.fill} filled meanwhile: reading the cursor again`); continue; }
      throw e;
    }
  }
  throw new SeasonFull(L('ทุกที่นั่งของซีซันนี้เต็มแล้ว ผู้ดูแลต้องเพิ่มพูลก่อน (บัญชีของคุณสร้างไว้แล้ว ลองใหม่ภายหลัง)', 'Every seat of this season is taken: the season admin has to add a pool first (your account is made: try again later)'));
}

/** the name's claim (claim_name): a random #tag 0001-FFFF that nobody has with this name */
async function nameClaimIxs(name: string): Promise<TransactionInstruction[]> {
  const why = nameProblem(name);
  if (why) throw new Error(`bad name: ${why}`);
  for (let i = 0; i < 12; i++) {
    const tag = 1 + Math.floor(Math.random() * 0xffff);
    if (await base.getAccountInfo(claimPda(name, tag), 'confirmed')) continue;
    const data = [...u32(enc(name).length), ...enc(name), tag & 0xff, tag >> 8, ...nameKey(name)];
    return [ix('claim_name', data, [W(owner, true), W(pnamePda(owner)), W(claimPda(name, tag)), Rd(SystemProgram.programId)])];
  }
  throw new Error('no free tag found for that name: try another name');
}
/** the Tower fight storage's Solana part (make + delegate: 2 transactions), for what is missing */
function sliceSetupGroups(infos: (import('@solana/web3.js').AccountInfo<Buffer> | null)[]): TransactionInstruction[][] {
  const keys = [0, 1, 2].map((i) => slicePda(i));
  const made = infos.map((a) => !!a && a.data.length === SIZES.slice);
  const toDelegate = tee() ? [0, 1, 2].filter((i) => !made[i] || infos[i]!.owner.equals(prog())) : [];
  const init = made.every(Boolean) ? [] : [ix('init_tower_slices', [], [W(owner, true), W(keys[0]), W(keys[1]), W(keys[2]), Rd(SystemProgram.programId)])];
  const del = toDelegate.map((i) => delegateIx(K_TSLICE, keys[i], i));
  return [[...init, ...del.slice(0, 1)], del.slice(1)];
}

// ---------------- the game key while playing: renew before it runs out ----------------
let keyTimer: ReturnType<typeof setInterval> | null = null;
const keyFns: (() => void)[] = [];
/** the game key's approval runs out soon (or did): the UI offers a renewal (one approval) */
export const onKeyExpiring = (f: () => void) => keyFns.push(f);
let keyEnds = 0;
/** unix seconds the game key's approval ends (0: unknown / burner) */
export const chainKeyEnds = () => keyEnds;
function startKeyWatch() {
  if (keyTimer) clearInterval(keyTimer);
  const check = async () => {
    if (!cfg || !session || !owner || owner.equals(session.publicKey)) return;
    const q = await player().catch(() => null);
    if (!q || !new PublicKey(q.subarray(OFF.sessionKey, OFF.sessionKey + 32)).equals(session.publicKey)) return;
    keyEnds = Number(dvOf(q).getBigInt64(OFF.sessionExpiry, true));
    // a day before the end: ask once at a quiet moment (the renewal keeps the same key: one approval, no setup)
    if (keyEnds - Date.now() / 1000 < 86400) for (const f of keyFns) f();
  };
  void check();
  keyTimer = setInterval(() => void check(), 15 * 60_000);
}
/**
 * Renew this browser's game key for another SESSION_DAYS (one approval, nothing paid): the same key, a new end. Its
 * TEE permissions already name it, so only the three session records change.
 */
export async function chainRenewKey(): Promise<void> {
  if (!cfg || !owner || !session || owner.equals(session.publicKey)) return;
  const until = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 - 120;
  const ixs = [
    ix('set_session', [...session.publicKey.toBytes(), ...i64(until)], [Rd(owner, true), W(playerPda())]),
    ix('set_profile_session', [...session.publicKey.toBytes(), ...i64(until)], [Rd(owner, true), W(profilePda())]),
  ];
  if (await game.getAccountInfo(towerPda(), 'confirmed').catch(() => null)) ixs.push(ix('set_tower_session', [...session.publicKey.toBytes(), ...i64(until)], [Rd(owner, true), W(towerPda())]));
  setChainStatus('approve', L(`อนุมัติใน wallet: ให้เบราว์เซอร์นี้เล่นต่ออีก ${SESSION_DAYS} วัน`, `approve in your wallet: let this browser play ${SESSION_DAYS} more days`));
  try {
    await sendOwner(game, ixs);
  } finally {
    setChainStatus('ready');
  }
  keyEnds = until;
  try { localStorage.setItem(TOWER_SESSION_KEY, JSON.stringify({ mark: `${towerPda().toBase58()}:${session.publicKey.toBase58()}`, until })); } catch { /* private mode */ }
}
/** the owner wallet's SOL on Solana (lamports), for the onboarding's balance check; null before a wallet connects */
export async function chainOwnerBalance(): Promise<number | null> {
  if (!base || !owner) return null;
  return base.getBalance(owner, 'confirmed');
}

let oldRunsLeft: number[] = [];
/** earlier seasons whose ended run could not be archived at the last connect (the UI says so; the next connect retries) */
export const chainOldRunsLeft = () => oldRunsLeft;
/**
 * The seasons before this one where the wallet may have an ended, unarchived run: the one this browser played last and
 * the 3 before the current (ids only grow). Each is archived with this browser's key while that season's account still
 * approves it, else with the wallet itself (finish_run takes the owner too): an expired key never strands a run.
 */
async function archiveOldRuns(prev: number, burnerOwner: boolean): Promise<void> {
  const now = cfg!.season;
  const ids = [...new Set([prev, now - 1, now - 2, now - 3])].filter((x) => x > 0 && x !== now);
  oldRunsLeft = [];
  if (!ids.length) return;
  const accs = await game.getMultipleAccountsInfo(ids.map(playerPdaOf), 'confirmed').catch(() => ids.map(() => null));
  for (const [i, a] of accs.entries()) {
    const q = a ? new Uint8Array(a.data) : null;
    if (!q || q[OFF.status] !== ST.ENDED || q[OFF.pendState] !== 0) continue;
    const season = ids[i];
    try {
      await finishOldRun(season, q, burnerOwner);
      console.info('[chain] archived the run that ended in season', season);
    } catch (e) {
      console.warn(`[chain] the run that ended in season ${season} was not archived (retried at the next connect)`, e);
      oldRunsLeft.push(season);
    }
  }
}
async function finishOldRun(season: number, q: Uint8Array, burnerOwner: boolean): Promise<void> {
  const pool = poolOf(season, shardOf(q)), rank = pda([enc('ranking'), u32(season)]);
  const finish = (signer: PublicKey) => ix('finish_run', [], [Rd(signer, true), W(playerPdaOf(season)), W(secretPdaOf(season)), W(pool), W(rank), W(profilePda()), Rd(seasonPdaOf(season)), W(towerPda())]);
  const keyLive = new PublicKey(q.subarray(OFF.sessionKey, OFF.sessionKey + 32)).equals(session.publicKey) && Number(dvOf(q).getBigInt64(OFF.sessionExpiry, true)) > Date.now() / 1000 + 60;
  if (burnerOwner || keyLive) {
    await sendSession([finish(session.publicKey)]);
    return;
  }
  // this browser's key ran out there (or that season was played from another browser): the wallet signs it once
  setChainStatus('approve', L(`อนุมัติใน wallet: เก็บผลรอบที่จบแล้วของซีซัน ${season}`, `approve in your wallet: archive your finished run from season ${season}`));
  await sendOwner(game, [finish(owner)]);
}

// ---------------- the season (Config.current_season), read at connect and watched while playing ----------------
export interface ChainSeason {
  phase: SeasonPhase;
  /** the season the Config names now */
  current: number;
  /** the season this connection plays (Config.current_season at connect); `current !== bound`: a new season began */
  bound: number;
  state: number;
  start: number;
  end: number;
  /** the queued season (0 = none) and its start */
  next: number;
  nextStart: number;
  /** unix seconds of this read */
  at: number;
  /** the current season's Tower fight version (GameSeason.tower_version: the floors its climbs use; 0 = unknown) */
  tower: number;
}
/** the season can't be played from this browser now (no Config, no season, over for a new wallet, unreadable) */
export class SeasonUnavailable extends Error {
  constructor(readonly season: ChainSeason) { super(seasonProblem(season)); }
}
const day = (t: number) => new Date(t * 1000).toLocaleString();
/** the player's words for a season that is not plain Active (empty when it is) */
export function seasonProblem(v: ChainSeason): string {
  const next = v.next ? (v.nextStart ? L(` ซีซันถัดไป (${v.next}) เริ่ม ${day(v.nextStart)}`, ` The next season (${v.next}) starts ${day(v.nextStart)}.`) : L(` ซีซันถัดไป (${v.next}) กำลังเตรียม`, ` The next season (${v.next}) is being prepared.`)) : '';
  switch (v.phase) {
    case 'noconfig': return L('เกมบนเชนยังไม่ได้ตั้งค่าในเครือข่ายนี้', 'The on-chain game is not set up on this network yet');
    case 'none': return L('ยังไม่มีซีซันที่เปิดอยู่', 'No season is running yet.') + next;
    case 'bad': return L('อ่านซีซันปัจจุบันจากเชนไม่ได้ จึงยังเล่นไม่ได้', 'The current season on chain could not be read, so the game will not start');
    case 'over': return L(`ซีซัน ${v.current} จบแล้ว`, `Season ${v.current} is over.`) + next;
    case 'paused': return L(`ซีซัน ${v.current} หยุดชั่วคราว: เริ่มรอบใหม่หรือเล่นต่อไม่ได้จนกว่าจะกลับมา (สิ่งที่ส่งไปแล้วยังจบได้)`, `Season ${v.current} is paused: new runs and actions wait until it resumes (what you already sent still lands).`);
    default: return '';
  }
}
async function readSeasonNow(): Promise<ChainSeason> {
  const at = Math.floor(Date.now() / 1000);
  const [ca] = await base.getMultipleAccountsInfo([configPda()], 'confirmed');
  const cd = ca ? new Uint8Array(ca.data) : null;
  const bound = cfg?.season ?? 0;
  const empty = { current: 0, bound, state: -1, start: 0, end: 0, next: 0, nextStart: 0, at, tower: 0 };
  if (!cd) return { ...empty, phase: 'noconfig' };
  if (!isConfig(cd) || !ca!.owner.equals(prog())) return { ...empty, phase: 'bad' };
  const c = readConfig(cd);
  const ids = [c.current, c.next].filter((x) => x > 0);
  const accs = ids.length ? await base.getMultipleAccountsInfo(ids.map(seasonPdaOf), 'confirmed') : [];
  const row = (id: number) => {
    const a = accs[ids.indexOf(id)];
    const d = a?.owner.equals(prog()) ? new Uint8Array(a.data) : null;
    return d && isGameSeason(d) ? readGameSeason(d) : null;
  };
  const cur = c.current ? row(c.current) : null, nxt = c.next ? row(c.next) : null;
  return { phase: seasonPhase(c, cur, at), current: c.current, bound, state: cur?.state ?? -1, start: cur?.start ?? 0, end: cur?.end ?? 0, next: c.next, nextStart: nxt?.start ?? 0, at, tower: cur?.tower ?? 0 };
}
let seasonView: ChainSeason | null = null;
const seasonFns: (() => void)[] = [];
/** the last season read (null before the first connect) */
export const chainSeason = () => seasonView;
export const onChainSeason = (f: () => void) => { seasonFns.push(f); };
/** a season made by a program from before this build's Tower rules (0 = unknown: this build's) */
export const seasonTowerOld = (tower: number) => tower > 0 && tower < TOWER_FIGHT_VERSION;
function setSeasonView(v: ChainSeason) {
  seasonView = v;
  setChainNoLink(seasonTowerOld(v.tower));
  for (const f of seasonFns) f();
}
let seasonCheck: Promise<ChainSeason | null> | null = null;
/**
 * Read the Config again (a refusal that names the season, every minute, and when the tab comes back). A failed read
 * keeps the last view and changes nothing: the connection keeps its bound season, which the program checks anyway.
 */
export function chainCheckSeason(): Promise<ChainSeason | null> {
  if (!cfg || !base || !cfg.season) return Promise.resolve(seasonView);
  seasonCheck ??= readSeasonNow()
    .then((v) => { setSeasonView(v); return v; })
    .catch((e) => { console.warn('[chain] season check failed', e); return seasonView; })
    .finally(() => { seasonCheck = null; });
  return seasonCheck;
}
let seasonTimer: ReturnType<typeof setInterval> | null = null;
const onVisible = () => { if (document.visibilityState === 'visible') void chainCheckSeason(); };
function startSeasonWatch() {
  stopSeasonWatch();
  seasonTimer = setInterval(() => void chainCheckSeason(), 60_000);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
}
function stopSeasonWatch() {
  if (seasonTimer) clearInterval(seasonTimer);
  seasonTimer = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
}

/** lamports per byte of rent on this cluster (getMinimumBalanceForRentExemption is (bytes + 128) × rate) */
let rate = 0;
async function rentRate(): Promise<number> {
  if (!rate) rate = (await within(base.getMinimumBalanceForRentExemption(0), 30_000, 'Solana RPC (rent)')) / 128;
  return rate;
}
/** the last setup priced (the profile window and the tests show it) */
let lastCost: SetupCost | null = null;
export const chainLastSetupCost = () => lastCost;
/** the wallet can't pay a setup step: nothing was sent (no fee, no half-made setup) */
export class NotEnoughSol extends Error {
  constructor(readonly have: number, readonly cost: SetupCost) {
    super(`wallet ${owner.toBase58()} ${costText(cost, have)}${chainTestNet() ? ' · get devnet SOL at faucet.solana.com' : ''}`);
  }
}
/** checked before the first popup of a step: the wallet holds what the step costs (+ the buffer it gets back) */
async function checkFunds(cost: SetupCost): Promise<void> {
  lastCost = cost;
  const have = await within(base.getBalance(owner, 'confirmed'), 30_000, 'Solana RPC (balance)');
  noSol = have < cost.need ? { wallet: owner.toBase58(), have, need: cost.need } : null;
  if (have < cost.need) throw new NotEnoughSol(have, cost);
}

// ---------- a new player's SOL (the connect screen's first-time help, chainUi.ts) ----------
/** the last setup step stopped for want of SOL (lamports): the connect screen shows what to do; null once paid */
let noSol: { wallet: string; have: number; need: number } | null = null;
export const chainNoSol = () => noSol;
/** the network is a test network (devnet or a local validator): its SOL is free, from a faucet or an airdrop */
export const chainTestNet = () => !!cfg && (cfg.mode !== 'tee' || /devnet|localhost|127\.0\.0\.1/.test(cfg.rpc));
/** the public devnet faucet (devnet's RPC airdrop is closed: requestAirdrop answers 410 since 2026-12) */
export const FAUCET_URL = 'https://faucet.solana.com/';

/** a Player's owner and season (Player layout; the status is OFF.status) */
const P_OWNER = 8 + 40, P_SEASON = 8 + 204;
const playerPdaOf = (season: number) => pda([enc('player'), u32(season), owner.toBytes()]);
const secretPdaOf = (season: number) => pda([enc('secret'), u32(season), owner.toBytes()]);
/** close an ended season's accounts (program `close_player`): everything they hold goes back to the owner */
const closePlayerIx = (season: number) => ix('close_player', [...u32(season)], [Rd(owner, true), W(owner), W(playerPdaOf(season)), W(secretPdaOf(season))]);
/**
 * This wallet's season accounts of ended seasons that can be closed now: FINAL (scrubbed and undelegated by
 * finalize_player) and on Solana. Best effort (an RPC without getProgramAccounts filters: none found, nothing lost:
 * the operator's sweep or a later season closes them). At most 3 at a time (transaction size).
 */
async function endedSeasons(): Promise<{ season: number; lamports: number }[]> {
  try {
    const accs = await within(base.getProgramAccounts(prog(), { commitment: 'confirmed', filters: [{ dataSize: SIZES.player }, { memcmp: { offset: P_OWNER, bytes: owner.toBase58() } }] }), 20_000, 'Solana RPC (ended seasons)');
    const out: { season: number; lamports: number }[] = [];
    for (const a of accs) {
      const d = new Uint8Array(a.account.data);
      const season = new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(P_SEASON, true);
      if (season === cfg!.season || d[OFF.status] !== ST.FINAL || !a.pubkey.equals(playerPdaOf(season))) continue;
      const sec = await base.getAccountInfo(secretPdaOf(season), 'confirmed');
      if (!sec?.owner.equals(prog())) continue;
      out.push({ season, lamports: a.account.lamports + sec.lamports });
      if (out.length === 3) break;
    }
    return out;
  } catch (e) {
    console.warn('[chain] could not look for ended seasons', e);
    return [];
  }
}

/**
 * The Tower's 3 fight slices (they carry a counted climb's fight from one transaction to the next), made before the
 * wallet's first counted climb instead of at setup: 3 × 8,920 bytes, most of a new wallet's rent, not paid by a
 * wallet that never climbs. Owner approvals, once per wallet: Solana (make + delegate, 2 transactions, one popup), then
 * the TEE (privacy: no members). Every step is skipped once done, so an interrupted setup carries on where it stopped.
 */
export async function chainEnsureSlices(onStatus: (s: string) => void = () => {}): Promise<void> {
  const keys = [0, 1, 2].map((i) => slicePda(i));
  const mark = towerPda().toBase58();
  let known = false;
  try { known = localStorage.getItem(SLICES_KEY) === mark; } catch { /* private mode */ }
  const infos = await within(base.getMultipleAccountsInfo(keys, 'confirmed'), 30_000, 'Solana RPC (Tower storage)');
  const made = infos.map((a) => !!a && a.data.length === SIZES.slice);
  // made but still on Solana (not delegated yet)
  const toDelegate = tee() ? [0, 1, 2].filter((i) => !made[i] || infos[i]!.owner.equals(prog())) : [];
  if (made.every(Boolean) && !toDelegate.length && (!tee() || known)) return;
  const tell = (state: ChainStatus, m: string) => { setChainStatus(state, m); onStatus(m); };
  // a refused or timed-out approval must not leave the status on "approve" (the badge then says Stuck): the climb
  // shows the error itself
  try {
    if (!made.every(Boolean) || toDelegate.length) {
      const init = made.every(Boolean) ? [] : [ix('init_tower_slices', [], [W(owner, true), W(keys[0]), W(keys[1]), W(keys[2]), Rd(SystemProgram.programId)])];
      const del = toDelegate.map((i) => delegateIx(K_TSLICE, keys[i], i));
      const list = [[...init, ...del.slice(0, 1)], del.slice(1)];
      const cost = setupCost({ rate: await rentRate(), make: made.flatMap((m) => (m ? [] : ['slice' as const])), delegate: toDelegate.map(() => 'slice' as const), topUp: 0, txs: list.filter((l) => l.length).length });
      await checkFunds(cost);
      tell('approve', `approve in your wallet: storage for your Tower fights (once, before your first counted climb: ${sol(cost.total)} SOL)`);
      await sendOwnerAll(base, list);
    }
    if (tee()) {
      const permKeys = keys.map((k) => pda([enc('permission:'), k.toBytes()], PERMISSION_PROGRAM));
      const permsAll = async () => {
        const a = await game.getMultipleAccountsInfo(permKeys, 'confirmed').catch(() => []);
        return a.length === 3 && a.every(Boolean);
      };
      // Only right after this call delegated them: a moment for the TEE to take the slices over. Storage delegated
      // earlier is not waited for: without its privacy the TEE does not show the slices, so that wait ran its whole
      // 90 s on every press, the climb button grey and no wait card (the status said "connecting"), and only then
      // asked the wallet (2026-12-21). The step shows on the climb's wait card (onStatus), not as the connection's.
      if (toDelegate.length) {
        onStatus('waiting for your Tower storage on the TEE…');
        for (let i = 0; i < 10; i++) {
          const a = await game.getMultipleAccountsInfo(keys, 'confirmed').catch(() => []);
          if ((a.length === 3 && a.every(Boolean)) || (await permsAll())) break;
          await sleep(1500);
        }
      }
      // the privacy (idempotent in the program); skipped when the TEE shows all three permissions already
      if (!(await permsAll())) {
        tell('approve', 'approve in your wallet: keep your Tower fights private');
        await sendOwner(game, keys.map((k, i) => permissionIx(K_TSLICE, k, i)));
      }
    }
    try { localStorage.setItem(SLICES_KEY, mark); } catch { /* private mode */ }
  } finally {
    setChainStatus('ready', '');
  }
}
const TOWER_SESSION_KEY = 'arena.chain.towerSession';
const SLICES_KEY = 'arena.chain.slices';

/**
 * Start a run: one VRF request; returns the hero choices (+ their day-1 shops) once the program's callback answered.
 * Casual (begin_casual) is free; Ranked (begin_run) costs the day's free run or a ticket. A Casual offer not picked yet
 * is dropped (drop_pick, free) to start a Ranked one; a Ranked offer already paid for is kept and returned as it is
 * (`mode` says which one came back).
 */
export async function chainBeginRun(mode: ChainMode = 'ranked', rules: RulesId = 'classic', guidedSeed?: number): Promise<{ choices: string[]; preview: Record<string, (Offer | null)[]>; lookSeed: number; mode: ChainMode; rules: RulesId; guided: boolean }> {
  // Moon Sprint is a Casual run (begin_sprint); Ranked always plays Classic
  if (mode === 'ranked') rules = 'classic';
  // the guided first run (begin_guided, features/tutorial/guide.ts): a Casual Classic run from the guide's seed
  const guided = guidedSeed !== undefined && mode === 'casual' && rules === 'classic';
  let p = (await player())!;
  // the last run ended but its finish_run did not land (a failed send, a closed tab): archive it first. Without this
  // the draw below waited 120 s for an offer that could never come, and the hero screen asked again on every render.
  if (p[OFF.status] === ST.ENDED && !p[OFF.pendState]) {
    setChainStatus('sending', L('กำลังจบรอบที่แล้วบนเชน…', 'finishing your last run on chain…'));
    await chainFinish();
    p = (await player())!;
  }
  if (p[OFF.status] === ST.FINAL) throw new Error(L('ซีซันนี้ปิดแล้วสำหรับบัญชีของคุณ', 'this season is closed for your account'));
  if (p[OFF.status] !== ST.IDLE && p[OFF.status] !== ST.PICK && p[OFF.status] !== ST.WAIT_VRF) throw new Error(L('รอบที่แล้วยังไม่จบบนเชน ลองใหม่อีกสักครู่', 'your last run is not finished on chain yet: try again in a moment'));
  // a free Casual offer gives way to Ranked or to the other Casual rules (Classic / Sprint) the player asked for
  // (and a plain Casual offer gives way to the guided run, once: a guided offer is kept)
  if (p[OFF.status] === ST.PICK && modeOf(p) === 'casual' && (mode === 'ranked' || rulesOfPlayer(p) !== rules || (guided && p[OFF.guided] !== 1 && !guidedTried))) {
    await sendSession([ix('drop_pick', [], keysP())]);
    p = (await player())!;
  }
  if (p[OFF.status] === ST.IDLE) {
    // the last run's defense results for other shards (if a finish was cut short): the program refuses a new run
    // until they are written (DefensePending)
    await flushDefense();
    setChainStatus('sending', L('กำลังสุ่มรอบของคุณบนเชน…', 'rolling your run on chain…'));
    let begun = false;
    if (guided && !guidedTried) {
      guidedTried = true;
      const seed = new Uint8Array(4);
      new DataView(seed.buffer).setUint32(0, guidedSeed! >>> 0, true);
      try {
        await sendSession([ix('begin_guided', seed, keysBegin())]);
        begun = true;
      } catch (e) {
        // this wallet had its guided run already: a plain Casual run (the guide adapts to any shop)
        if (gameErrorOf(String((e as { raw?: string })?.raw ?? '') + String((e as Error)?.message ?? e)) !== 'GuidedUsed') throw e;
      }
    }
    if (!begun) await sendSession([ix(mode === 'ranked' ? 'begin_run' : rules === 'sprint' ? 'begin_sprint' : 'begin_casual', [], keysBegin())]);
  }
  p = await waitRandom((q) => q[OFF.status] === ST.PICK, () => ix('retry_vrf', [], keysBegin()), 'run start');
  setChainStatus('ready');
  return { choices: choicesOf(p), preview: previewOf(p), lookSeed: dvOf(p).getUint32(OFF.lookSeed, true), mode: modeOf(p), rules: rulesOfPlayer(p), guided: p[OFF.guided] === 1 };
}
/** this page asked for its guided run once (a refusal or a drop is not asked again: the guide plays any shop) */
let guidedTried = false;

/** Pick offered hero `choice` (index); returns the new run's state and whether its hero is moonlit (the program's
 *  shiny roll, with the wallet's Profile as the extra account). */
export async function chainPickHero(choice: number): Promise<{ run: Uint8Array; shiny: boolean }> {
  queue.length = 0;
  // the Profile (the moonlit roll's day counter), then the Monument (a moonlit hero goes to the town feed)
  await sendSession([ix('pick_hero', [choice], [...keysP(), W(profilePda()), W(monumentPda())])]);
  const p = (await player())!;
  return { run: p.slice(OFF.run, OFF.run + 184), shiny: p[OFF.choices + 3] === 1 };
}

/** A deterministic action the local TS rules accepted (runChain.ts calls this); sent with the next transaction. */
export function chainQueue(code: number, a = 0, b = 0) {
  if (chainOn() && !RANDOM_CODES.has(code)) queue.push([code, a, b]);
}
export const chainQueued = () => queue.length;
/** Shop undo (shop/undo.ts): take the queue back to `n` actions. Only while those actions are still unsent: the undo
 *  checks the queue is exactly as the action left it (`after`), else it refuses and the state stays. */
export function chainQueueTrim(n: number, after: number): boolean {
  if (queue.length !== after || n > after) return false;
  queue.length = n;
  return true;
}

function queueIxs(): TransactionInstruction[] {
  const out: TransactionInstruction[] = [];
  const q = queue.splice(0);
  if (q.length === 1) out.push(ix('act', [q[0][0], q[0][1] & 0xff, q[0][2] & 0xff], keysP()));
  for (let i = 0; q.length > 1 && i < q.length; i += 32) {
    const part = q.slice(i, i + 32);
    const d = new Uint8Array(4 + 3 * part.length);
    new DataView(d.buffer).setUint32(0, 3 * part.length, true);
    part.forEach(([c, a, b], j) => d.set([c, a & 0xff, b & 0xff], 4 + 3 * j));
    out.push(ix('act_batch', d, keysP()));
  }
  return out;
}

/** Send the queued deterministic actions now (e.g. before leaving the shop for a while). */
export async function chainFlush(): Promise<void> {
  const ixs = queueIxs();
  if (ixs.length) await sendSession(ixs);
}

export interface ChainFight {
  seed: number;
  day: number;
  /** the build the chain fought with (its journal's day entry): the replay uses it, not the local build */
  build: Build;
  opp: Build;
  /** the run's Daily Event (both sides): replay with eventFightOpts */
  event: DailyEvent | null;
  ghost: boolean;
  won: boolean;
  draw: boolean;
  /** chain run state after the fight */
  run: Uint8Array;
  sig: string;
}

/**
 * An action with a random outcome (RANDOM_CODES): the queue + request_action in ONE transaction, then wait for the
 * program's VRF callback to apply it. Returns the chain's run state after it (the UI takes it as is).
 */
export async function chainRoll(code: number, a = 0, b = 0, what = 'rolling on chain…'): Promise<{ run: Uint8Array; player: Uint8Array; sig: string }> {
  if (!RANDOM_CODES.has(code)) throw new Error(`code ${code} is not a random action`);
  setChainStatus('sending', what);
  let sig: string;
  // a read that got no answer: nothing was sent yet (the queue is untouched)
  const before = (await player().catch((e) => { throw transientNet(e) ? notSentError(friendlier(e)) : e; }))!;
  const req0 = dvOf(before).getUint32(OFF.pendReq, true);
  try {
    if (before[OFF.pendState] === 1) {
      // an earlier request (reload, another device) still waits: let it land first, never pass its result off as this
      // action's. The local queue was built on a state that is gone: drop it. The UI resyncs and the player retries.
      queue.length = 0;
      await waitRandom((q) => q[OFF.pendState] === 0, () => ix('retry_request', [], keysReq()), 'earlier action');
      throw new StaleState('an earlier action was still waiting on chain and has now been applied: check the new state, then try again');
    }
    const taken = queue.slice();
    try {
      sig = await sendSession([...queueIxs(), ix('request_action', [code, a & 0xff, b & 0xff], keysReq())]);
    } catch (e) {
      // never sent: the queued actions go back (in front of any queued since), the UI keeps its state (chainNotSent)
      if (chainNotSent(e)) queue.unshift(...taken);
      throw e;
    }
    const p = await waitRandom((q) => q[OFF.pendState] === 0 && dvOf(q).getUint32(OFF.pendReq, true) >= req0 + 1, () => ix('retry_request', [], keysReq()), what);
    setChainStatus('ready');
    return { run: p.slice(OFF.run, OFF.run + 184), player: p, sig };
  } catch (e) {
    if (!(e instanceof LeftWait)) setChainStatus('error', (e as Error).message);
    throw e;
  }
}

/** A request sent before (e.g. before a reload) still waits: wait for its answer, return the run after it. */
export async function chainWaitPending(): Promise<Uint8Array> {
  setChainStatus('sending', L('กำลังรอการกระทำล่าสุดบนเชน…', 'waiting for your last action on chain…'));
  const p = await waitRandom((q) => q[OFF.pendState] === 0, () => ix('retry_request', [], keysReq()), 'last action');
  setChainStatus('ready');
  return p.slice(OFF.run, OFF.run + 184);
}

/** The fight (request + VRF callback); returns it as the chain resolved it. */
export async function chainFight(): Promise<ChainFight> {
  const r = await chainRoll(10, 0, 0, 'fight on chain…');
  const p = r.player;
  const dv = dvOf(p);
  const res = p[OFF.lastResult];
  const f: ChainFight = {
    seed: dv.getUint32(OFF.lastSeed, true), day: p[OFF.lastDay], ...fightBuilds(p),
    ghost: p[OFF.lastKind] === 1, won: res === 2, draw: res === 1, run: r.run, sig: r.sig,
  };
  noteChainFight(f);
  return f;
}

/** After a concede: send the queue (with the concede) + finish_run (archives the ghost, updates the ranking). */
/** After the last fight: send the queue + finish_run (with set_name first when the wallet has a name: finish_run
 * copies it to the public board if this run makes it). The argument is ignored: the board name is the wallet's
 * claimed name#TAG (kept for the scripts that pass one). */
export async function chainFinish(_name?: string): Promise<void> {
  const named = (await chainMyName()) !== null;
  const p = await player();
  const pools = p ? otherShards(p, false).slice(0, FINISH_POOLS) : [];
  await sendSession([...queueIxs(), ...(named ? [setNameIx()] : []), ix('finish_run', [], keysFinish(pools))]);
  await flushDefense();
}
/** other shards' pools finish_run takes in its own transaction (each 32 bytes; the rest go by post_defense) */
const FINISH_POOLS = 4;
/** post_defense: pools per transaction */
const POST_POOLS = 12;
/**
 * The other shards whose pools still need this run's defense results: from the `vs` entries (before finish_run:
 * every non-draw entry in another shard; after it: the entries `vs_post` still marks), in order, each once.
 */
export function otherShards(p: Uint8Array, after: boolean): number[] {
  const dv = dvOf(p);
  const own = dv.getUint16(OFF.shard, true);
  const post = dv.getUint32(OFF.vsPost, true);
  const out: number[] = [];
  for (let f = 0; f < 24; f++) {
    const marked = after ? (post >>> f) & 1 : f < p[OFF.vsN] && p[OFF.vs + 4 * f + 3] !== 1 ? 1 : 0;
    const sh = dv.getUint16(OFF.vsShard + 2 * f, true);
    if (marked && sh !== own && !out.includes(sh)) out.push(sh);
  }
  return out;
}
/** write the last run's pending defense results into the other shards' pools (post_defense), if any are left */
export async function flushDefense(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const p = await player();
    if (!p || p.length < OFF.vsPost + 4 || dvOf(p).getUint32(OFF.vsPost, true) === 0) return;
    const pools = otherShards(p, true).slice(0, POST_POOLS);
    if (!pools.length) return;
    await sendSession([ix('post_defense', [], [Rd(session.publicKey, true), W(playerPda()), ...pools.map((s) => W(poolOf(cfg!.season, s)))])]);
  }
}
/** set_name: the program copies the wallet's claimed name#TAG into this season's Player */
const setNameIx = () => ix('set_name', [], [Rd(session.publicKey, true), W(playerPda()), Rd(pnamePda(owner))]);

// ---------------- player names: "name#1A2B", chosen once per wallet (claim_name), unique with its tag ----------------
/** the chosen part of a name: at most 43 bytes of UTF-8 (48 with "#1A2B"), shown as at most this many characters */
export const NAME_BASE_BYTES = 43;
export const NAME_CHARS = 16;
const pnamePda = (o: PublicKey) => pda([enc('pname'), o.toBytes()]);
/** what a name is unique under (program board::name_key): sha256 with ASCII letters in lower case */
export const nameKey = (name: string) => sha256(enc(name).map((b) => (b >= 65 && b <= 90 ? b + 32 : b)));
const claimPda = (name: string, tag: number) => pda([enc('name'), nameKey(name), Uint8Array.of(tag & 0xff, tag >> 8)]);
/** "name#1A2B" */
export const tagged = (name: string, tag: number) => `${name}#${tag.toString(16).toUpperCase().padStart(4, '0')}`;
/** zero-width and bidi format characters: the program's board::invisible refuses the same list */
const INVISIBLE: [number, number][] = [[0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfff8], [0xe0000, 0xe0fff]];
const invisibleChar = (c: number) => INVISIBLE.some(([a, b]) => c >= a && c <= b);
/** a name the program accepts (board::check_base_name), with this game's length limit; null = fine, else why not */
export function nameProblem(name: string): string | null {
  if (!name) return 'empty';
  if (name.trim() !== name) return 'space at an end';
  // Rust char::is_control: U+0000-001F and U+007F-009F
  if ([...name].some((ch) => { const c = ch.codePointAt(0)!; return ch === '#' || c < 0x20 || (c >= 0x7f && c <= 0x9f); })) return 'no # or control characters';
  if ([...name].some((ch) => invisibleChar(ch.codePointAt(0)!))) return 'no invisible or text-direction characters';
  if ([...name].length > NAME_CHARS || enc(name).length > NAME_BASE_BYTES) return 'too long';
  return null;
}
/** PlayerName: 8 disc + owner 32, tag u16, len u8, name */
function readName(data: Uint8Array): string | null {
  if (data.length < 8 + 35) return null;
  const tag = data[8 + 32] | (data[8 + 33] << 8);
  const len = Math.min(data[8 + 34], NAME_BASE_BYTES);
  return tagged(new TextDecoder().decode(data.subarray(8 + 35, 8 + 35 + len)), tag);
}
const names = new Map<string, string | null>();
/** a wallet's name#TAG (null: it has none), read once per page */
export async function chainNameOf(o: PublicKey): Promise<string | null> {
  const k = o.toBase58();
  if (names.has(k) && names.get(k) !== null) return names.get(k)!;
  const a = await base.getAccountInfo(pnamePda(o), 'confirmed').catch(() => null);
  const n = a ? readName(new Uint8Array(a.data)) : null;
  names.set(k, n);
  return n;
}
/** what a wallet with no name is shown as: "Player 3xTb", never its address */
export const namelessTag = (key: string) => `${L('ผู้เล่น', 'Player')} ${key.slice(-4)}`;
/**
 * The names a board shows, by wallet: the claimed name#TAG, else `namelessTag`. One batched read for the wallets this
 * page has not read yet. A board never fails or waits long for its names: with no answer in `ms` the rows show the tag.
 */
export async function chainBoardNames(keys: string[], ms = 4000): Promise<Map<string, string>> {
  const ask = [...new Set(keys)].filter((k) => !names.get(k));
  if (ask.length) {
    const read = async () => {
      const accs = await base.getMultipleAccountsInfo(ask.map((k) => pnamePda(new PublicKey(k))), 'confirmed');
      accs.forEach((a, i) => names.set(ask[i], a ? readName(new Uint8Array(a.data)) : null));
    };
    await within(read(), ms, 'Solana RPC (names)').catch((e) => console.warn('[chain] names', e));
  }
  return new Map(keys.map((k) => [k, names.get(k) ?? namelessTag(k)]));
}
/** this wallet's name#TAG, null until it chose one */
export const chainMyName = () => (owner ? chainNameOf(owner) : Promise.resolve(null));
/**
 * Choose this wallet's name, once: a random #tag 0001-FFFF that nobody has with this name (a taken one is skipped,
 * and the program refuses a taken one anyway). On Solana, paid by the owner (one approval). Returns "name#TAG".
 */
export async function chainClaimName(name: string): Promise<string> {
  await sendOwner(base, await nameClaimIxs(name));
  // the claim landed: wait for the RPC to show it, never send a second claim because a read lagged behind
  for (let k = 0; k < 20; k++) {
    names.delete(owner.toBase58());
    const got = await chainMyName();
    if (got) return got;
    await sleep(500);
  }
  throw new Error(L('บันทึกชื่อแล้ว อีกสักครู่จะขึ้นที่นี่', 'your name is saved: it shows here in a moment'));
}
/** the last fight's ghost: its owner's name#TAG (null for a bot, a nameless player, or an old account) */
export async function chainGhostName(p?: Uint8Array): Promise<string | null> {
  const pl = p ?? (await player());
  const seat = pl ? pl[OFF.lastOppSeat] : 0;
  if (!pl || !seat || pl[OFF.lastKind] !== 1) return null;
  // the ghost's own shard (cross-shard matchmaking: the fight's shard, not necessarily the player's)
  const shard = dvOf(pl).getUint16(OFF.lastOppShard, true);
  const pool = await game.getAccountInfo(poolOf(cfg!.season, shard), 'confirmed').catch(() => null);
  if (!pool) return null;
  const o = 8 + 24 + (seat - 1) * 32;
  return chainNameOf(new PublicKey(new Uint8Array(pool.data).subarray(o, o + 32)));
}

/**
 * The last fight of the run in progress (owner decision 2026-12-04: replay = last fight only, while the run lasts):
 * its inputs are in the private Player (prev = my build, last_opp, last_seed, last_day) and the fight is simulated
 * again from them. Null with no run, before the first fight, and once the run is finished (finish_run clears them).
 */
export async function chainReadLastFight(): Promise<{ seed: number; day: number; build: Build; opp: Build; event: DailyEvent | null; ghost: boolean; won: boolean; draw: boolean } | null> {
  const p = await player();
  if (!p || (p[OFF.status] !== ST.RUN && p[OFF.status] !== ST.ENDED) || !p[OFF.lastDay]) return null;
  const res = p[OFF.lastResult];
  return {
    seed: dvOf(p).getUint32(OFF.lastSeed, true), day: p[OFF.lastDay], ...fightBuilds(p),
    ghost: p[OFF.lastKind] === 1, won: res === 2, draw: res === 1,
  };
}
/**
 * The last fight's two builds as the program fought them: a Moon Sprint run's build and its opponent (Sprint pools and
 * bots only) carry the Sprint mark, and the run's Daily Event holds for both (replay: simulate(…, eventFightOpts)).
 */
function fightBuilds(p: Uint8Array): { build: Build; opp: Build; event: DailyEvent | null } {
  const run = p.subarray(OFF.run, OFF.run + 184);
  const mark = run[39] === 1 ? { rules: 'sprint' as const } : {};
  return {
    build: { ...buildOf(p.subarray(OFF.prev, OFF.prev + 93)), ...mark },
    opp: { ...buildOf(p.subarray(OFF.lastOpp, OFF.lastOpp + 93)), ...mark },
    event: eventOfByte(run[40]),
  };
}

/** The chain's current run (resync after an error). */
export async function chainState(): Promise<ChainStart | null> {
  const p = await player();
  return p ? startOf(p) : null;
}

/** set by the UI: the wallet went away (Phantom disconnected this site) */
/**
 * The town's background sends (townChain: an action shown at once, confirmed behind), one after the other. Every
 * other send that reads or writes the Profile (hatch, Overtime, the store, the Tower, the market) waits for them
 * first, so it never builds on a town the chain has not caught up with.
 */
let townTail: Promise<unknown> = Promise.resolve();
export const townSettled = () => townTail.catch(() => {});
export const setTownTail = (p: Promise<unknown>) => { townTail = p; };
let walletGone: () => void = () => {};
export const onWalletGone = (f: () => void) => { walletGone = f; };

// ---------------- what the chain UI shows (chainUi.ts) ----------------
export type ChainStatus = 'off' | 'loggedout' | 'othertab' | 'connecting' | 'approve' | 'ready' | 'sending' | 'error';
let status: { state: ChainStatus; msg: string } = { state: chainOn() ? 'connecting' : 'off', msg: '' };
const listeners: (() => void)[] = [];
export const onChain = (f: () => void) => listeners.push(f);
export const chainStatus = () => status;
export function setChainStatus(state: ChainStatus, msg = '') {
  status = { state, msg };
  for (const f of listeners) f();
}
export interface LastFight { day: number; won: boolean; draw: boolean; ghost: boolean; seed: number; sig: string; at: number }
let lastFight: LastFight | null = null;
export const chainLastFight = () => lastFight;
export function noteChainFight(f: ChainFight) {
  lastFight = { day: f.day, won: f.won, draw: f.draw, ghost: f.ghost, seed: f.seed, sig: f.sig, at: Date.now() };
  for (const g of listeners) g();
}

export interface ChainProfile {
  mode: 'local' | 'tee';
  network: string;
  owner: string;
  /** the owner wallet's name, null for the burner test wallet */
  wallet: string | null;
  session: string;
  sessionExpiresAt: number | null;
  player: string;
  program: string;
  season: number;
  ownerSol: number;
  sessionSol: number;
  runsStarted: number;
  bestScore: number;
  status: string;
  run: { hero: string; day: number; wins: number; losses: number; hp: number; gold: number; phase: string } | null;
}
const STATUS_NAMES = () => [L('ว่าง', 'idle'), L('กำลังเลือกฮีโร่', 'picking a hero'), L('อยู่ในรอบ', 'in a run'), L('รอบจบแล้ว', 'run ended'), L('ปิดซีซันแล้ว', 'season finalized'), L('รอผลสุ่ม', 'waiting for randomness')];

/** Everything the profile window shows, read from the chain (the session key can read the private account). */
export async function chainProfile(): Promise<ChainProfile | null> {
  if (!cfg || !owner || !session) return null;
  const p = await player().catch(() => null);
  const [ownerSol, sessionSol] = await Promise.all([base.getBalance(owner).catch(() => 0), base.getBalance(session.publicKey).catch(() => 0)]);
  const dv = p ? new DataView(p.buffer) : null;
  const run = p && p[OFF.status] === 2 ? runOf(p.slice(OFF.run, OFF.run + 184), 'x') : null;
  const sessionLive = p && new PublicKey(p.subarray(OFF.sessionKey, OFF.sessionKey + 32)).equals(session.publicKey);
  return {
    mode: cfg.mode ?? 'local',
    network: cfg.mode === 'tee' ? 'Solana devnet + MagicBlock TEE' : 'local validator',
    owner: owner.toBase58(), wallet: wallet?.label ?? null, session: session.publicKey.toBase58(),
    sessionExpiresAt: sessionLive && dv ? Number(dv.getBigInt64(OFF.sessionExpiry, true)) * 1000 : null,
    player: playerPda().toBase58(), program: cfg.program, season: cfg.season,
    ownerSol: ownerSol / 1e9, sessionSol: sessionSol / 1e9,
    runsStarted: dv ? dv.getUint32(OFF.runNo, true) : 0, bestScore: dv ? dv.getUint32(OFF.bestScore, true) : 0,
    status: p ? STATUS_NAMES()[p[OFF.status]] ?? '?' : L('ยังไม่มีบัญชี', 'no account yet'),
    run: run ? { hero: run.hero, day: run.day, wins: run.wins, losses: run.losses, hp: run.hp, gold: run.gold, phase: run.phase } : null,
  };
}

/** Owner revokes this browser's session key (wallet popup); the next action asks for a new approval. */
export async function chainRevoke(): Promise<void> {
  if (!cfg || !owner || !session || owner.equals(session.publicKey)) throw new Error('nothing to revoke (burner wallet)');
  await sendOwner(game, await revokeIxs());
}
/** the owner's three revokes: the season's Player, the Profile (town), the Tower (store, market) */
async function revokeIxs(): Promise<TransactionInstruction[]> {
  const out = [ix('revoke_session', [], [Rd(owner, true), W(playerPda())]), ix('revoke_profile_session', [], [Rd(owner, true), W(profilePda())])];
  if (await game.getAccountInfo(towerPda(), 'confirmed').catch(() => null)) out.push(ix('revoke_tower_session', [], [Rd(owner, true), W(towerPda())]));
  return out;
}

export const explorerUrl = (addr: string, kind: 'address' | 'tx' = 'address') =>
  cfg?.mode === 'tee' ? `https://explorer.solana.com/${kind}/${addr}?cluster=devnet` : `https://explorer.solana.com/${kind}/${addr}?cluster=custom&customUrl=${encodeURIComponent(cfg?.rpc ?? '')}`;

/**
 * Log out: return the session key's leftover SOL to the wallet (best effort), forget the session key and the TEE
 * token in this browser, disconnect Phantom. The season account stays on chain, owned by the wallet: logging in
 * again (on any browser) continues it after approving a new session key.
 */
let loggingOut = false;
/**
 * `walletGone`: the wallet went away by itself (disconnected, locked, or a silent re-check on coming back to the tab
 * failed), not the player's own log out: nothing can sign a revoke, and this browser KEEPS its session key, its SOL
 * and the remembered login, so connecting again carries on without a new approval.
 */
export async function chainLogout(opts: { walletGone?: boolean } = {}): Promise<void> {
  if (loggingOut) return;
  loggingOut = true;
  try { await logoutNow(!opts.walletGone); } finally { loggingOut = false; }
}
async function logoutNow(forget: boolean): Promise<void> {
  stopSeasonWatch();
  // the session key stays valid on chain for up to 7 days unless revoked: ask the wallet once (best effort: a
  // refused or failed approval still logs out, and the key is forgotten in this browser below)
  if (forget && cfg && session && owner && wallet && !owner.equals(session.publicKey)) {
    try {
      await within(sendOwner(game, await revokeIxs()), 120_000, 'revoke the session key');
    } catch (e) {
      console.warn('[chain] the session key was not revoked', e);
    }
  }
  if (forget && cfg && session && owner && !owner.equals(session.publicKey)) {
    try {
      const bal = await base.getBalance(session.publicKey);
      const fee = 5000;
      if (bal > fee) {
        const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: session.publicKey, toPubkey: owner, lamports: bal - fee }));
        tx.feePayer = session.publicKey;
        tx.recentBlockhash = (await base.getLatestBlockhash('confirmed')).blockhash;
        await signWith(tx, session);
        await sendAndConfirm(base, tx, { skipPreflight: true });
      }
    } catch (e) {
      console.warn('[chain] could not return the session SOL', e);
    }
  }
  try { await wallet?.disconnect(); } catch { /* already */ }
  if (forget) rememberKind(null);
  const mine = owner && session && !owner.equals(session.publicKey) ? [sessionStore(owner)] : [];
  releaseTab?.();
  releaseTab = null;
  tabLockFor = '';
  for (const k of forget ? [...mine, 'arena.chain.key', 'arena.chain.teeToken', LOGIN_KEY] : []) {
    try { localStorage.removeItem(k); } catch { /* private mode */ }
  }
  // the game key itself (non-extractable, in IndexedDB): gone with the log out; a new one is approved next time
  if (forget) for (const k of mine) await forgetGameKey(k);
  if (keyTimer) clearInterval(keyTimer);
  keyTimer = null;
  wallet = null;
  cfg = null;
  queue.length = 0;
  lastFight = null;
  setChainStatus('loggedout');
}
