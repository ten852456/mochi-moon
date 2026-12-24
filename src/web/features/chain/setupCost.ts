/**
 * What a wallet's on-chain setup costs, priced before anything is sent, from the program's account sizes and the
 * cluster's live rent. Rent-exempt minimum = (bytes + 128) × lamports per byte; one RPC call
 * (getMinimumBalanceForRentExemption(0) / 128) gives the rate of any cluster (devnet and mainnet differ).
 * Pure (no RPC, no DOM): tests/chain-cost-check.ts.
 */

/** bytes on Solana, discriminator included (program test `account_sizes_for_the_client`; keep in step) */
export const SIZES = { player: 7816, secret: 128, builds: 1848, profile: 1568, tower: 3672, slice: 8920, gear: 1008, claim: 49, wallet: 48, pname: 86, nameClaim: 40 } as const;
/** Solana's base fee per signature, lamports */
export const SIG_FEE = 5000;
/**
 * What the browser's game key gets from the wallet in LOCAL mode (no TEE: the key pays Solana fees for every move;
 * back to the wallet on logout). In TEE mode the game key pays nothing: the private rollup charges 0 lamports for its
 * transactions (devnet, 2026-12-15: a never-funded key played 3 whole runs, 77 transactions), so no SOL goes to it
 * unless `/chain.json` sets `sessionTopUp` (lamports), a switch kept until every flow is verified on devnet
 * (onchain/scripts/devnet-zero-key.mts).
 */
export const SESSION_TOP_UP = 10_000_000;
/** the game key is topped up again under this */
export const SESSION_LOW = 3_000_000;

export type Acct = 'player' | 'secret' | 'builds' | 'profile' | 'tower' | 'slice' | 'gear' | 'name';
/** the seeds' lengths (delegation metadata keeps them) and the TEE permission's members (program `prefund`) */
const SEEDS: Record<Exclude<Acct, 'name'>, number[]> = { player: [6, 4, 32], secret: [6, 4, 32], builds: [6, 4, 32], profile: [7, 32], tower: [5, 32], slice: [6, 32, 2], gear: [4, 32] };
/** TEE permission members (none: the name lives on Solana only, never delegated) */
const MEMBERS: Record<Acct, number> = { player: 2, secret: 0, builds: 0, profile: 2, tower: 2, slice: 0, gear: 0, name: -1 };
/** a season account comes back at season end (`close_player`); the others are kept for good */
const BACK: Record<Acct, Back> = { player: 'season end', secret: 'season end', builds: 'season end', profile: 'kept', tower: 'kept', slice: 'kept', gear: 'kept', name: 'kept' };
const NAMES: Record<Acct, string> = { player: 'season account', secret: 'run secret', builds: 'saved builds', profile: 'town', tower: 'Tower', slice: 'Tower fight storage', gear: 'Tower equipment', name: 'name' };
/** bytes of what an account type makes (the name: its PlayerName and its NameClaim, two accounts) */
const BYTES: Record<Acct, number[]> = { player: [SIZES.player], secret: [SIZES.secret], builds: [SIZES.builds], profile: [SIZES.profile], tower: [SIZES.tower], slice: [SIZES.slice], gear: [SIZES.gear], name: [SIZES.pname, SIZES.nameClaim] };

/** MagicBlock delegation records per delegated account: DelegationRecord (8 + 88 B) + DelegationMetadata
 *  (8 + 8 + 1 + 32 + 4 + Σ(4 + seed)); paid by the delegating wallet. */
export const DLP_RECORD = 96;
export const dlpMetadata = (a: Exclude<Acct, 'name'>) => 8 + 8 + 1 + 32 + 4 + SEEDS[a].reduce((s, n) => s + 4 + n, 0);
/**
 * The delegation program prices its records at the LEGACY rent, 6,960 lamports per byte (3,480 × 2 years), not the
 * cluster's live rate: devnet 2026-12-15, a new wallet's 4 delegations took 12,667,200 lamports = (459 + 459 + 452 +
 * 450) × 6,960 to the lamport, while devnet rent is 2,575. MagicBlock keeps its session and commit fees out of this
 * deposit at undelegation, so it is counted as spent, not as coming back.
 */
export const DLP_RATE = 6960;
/** the TEE permission's rent, sent into the account first (program `prefund`): ephemeral rent (len + 60) × 32,
 *  len = 35 + (1 + members) × 33 */
export const permissionPrefund = (members: number) => (35 + (1 + members) * 33 + 60) * 32;

export const rentOf = (rate: number, bytes: number) => (bytes + 128) * rate;

/** kept: locked for good; season end: back by `close_player` (+ the undelegation); tx: back within the same
 *  transaction (the delegation buffer); logout: the game key's SOL; spent: fees and the TEE permission */
export type Back = 'kept' | 'season end' | 'tx' | 'logout' | 'spent' | 'refund';
export interface CostLine { what: string; lamports: number; back: Back }
export interface SetupCost {
  lines: CostLine[];
  /** what leaves the wallet (refunds from old seasons counted off) */
  total: number;
  /** what the wallet must hold for it to go through (total + the delegation buffer, which comes back at once) */
  need: number;
}

export interface SetupInput {
  /** lamports per byte (rent) */
  rate: number;
  /** accounts made now (a slice counts once per slice) */
  make: Acct[];
  /** accounts delegated now (the TEE); usually the same as `make` in TEE mode */
  delegate: Acct[];
  /** what the game key gets */
  topUp: number;
  /** transactions the wallet signs (each pays SIG_FEE per signature: the wallet's only) */
  txs: number;
  /** lamports given back in these transactions (closing an ended season's accounts) */
  refund?: number;
}

export function setupCost(o: SetupInput): SetupCost {
  const lines: CostLine[] = [];
  for (const a of o.make) {
    lines.push({ what: NAMES[a], lamports: BYTES[a].reduce((s, b) => s + rentOf(o.rate, b), 0), back: BACK[a] });
    // the program sends it at the account's creation (`prefund`), delegated or not
    if (MEMBERS[a] >= 0) lines.push({ what: `${NAMES[a]}: TEE privacy`, lamports: permissionPrefund(MEMBERS[a]), back: 'spent' });
  }
  let buffer = 0;
  for (const a of o.delegate) {
    if (a === 'name') continue;
    lines.push({ what: `${NAMES[a]}: TEE delegation deposit`, lamports: rentOf(DLP_RATE, DLP_RECORD) + rentOf(DLP_RATE, dlpMetadata(a)), back: 'spent' });
    buffer = Math.max(buffer, rentOf(o.rate, SIZES[a]));
  }
  if (o.topUp > 0) lines.push({ what: 'game key (this browser)', lamports: o.topUp, back: 'logout' });
  if (o.txs > 0) lines.push({ what: `fees (${o.txs} transaction${o.txs > 1 ? 's' : ''})`, lamports: o.txs * SIG_FEE, back: 'spent' });
  if (o.refund) lines.push({ what: 'back from an ended season', lamports: -o.refund, back: 'refund' });
  const total = lines.reduce((s, l) => s + l.lamports, 0);
  if (buffer > 0) lines.push({ what: 'delegation buffer (comes back in the same transaction)', lamports: buffer, back: 'tx' });
  return { lines, total, need: Math.max(0, total + buffer) };
}

export const sol = (lamports: number) => (lamports / 1e9).toFixed(4);

/** a short breakdown for the "not enough SOL" message */
export function costText(c: SetupCost, have: number): string {
  const rows = c.lines.map((l) => `${l.what}: ${sol(l.lamports)}${l.back === 'season end' ? ' (back at season end)' : l.back === 'logout' ? ' (back on logout)' : ''}`);
  return `needs ${sol(c.need)} SOL, has ${sol(have)} · ${rows.join(' · ')}`;
}
