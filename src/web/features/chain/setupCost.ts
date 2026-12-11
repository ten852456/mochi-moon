/**
 * What a wallet's on-chain setup costs, priced before anything is sent, from the program's account sizes and the
 * cluster's live rent. Rent-exempt minimum = (bytes + 128) × lamports per byte; one RPC call
 * (getMinimumBalanceForRentExemption(0) / 128) gives the rate of any cluster (devnet and mainnet differ).
 * Pure (no RPC, no DOM): tests/chain-cost-check.ts.
 */

/** bytes on Solana, discriminator included (program test `account_sizes_for_the_client`; keep in step) */
export const SIZES = { player: 6720, secret: 128, profile: 1568, tower: 3672, slice: 8920, claim: 49, wallet: 48 } as const;
/** Solana's base fee per signature, lamports */
export const SIG_FEE = 5000;
/** what the browser's game key gets from the wallet (pays its own transactions; back to the wallet on logout) */
export const SESSION_TOP_UP = 10_000_000;
/** the game key is topped up again under this */
export const SESSION_LOW = 3_000_000;

export type Acct = 'player' | 'secret' | 'profile' | 'tower' | 'slice';
/** the seeds' lengths (delegation metadata keeps them) and the TEE permission's members (program `prefund`) */
const SEEDS: Record<Acct, number[]> = { player: [6, 4, 32], secret: [6, 4, 32], profile: [7, 32], tower: [5, 32], slice: [6, 32, 2] };
const MEMBERS: Record<Acct, number> = { player: 2, secret: 0, profile: 2, tower: 2, slice: 0 };
/** a season account comes back at season end (`close_player`); the others are kept for good */
const BACK: Record<Acct, Back> = { player: 'season end', secret: 'season end', profile: 'kept', tower: 'kept', slice: 'kept' };
const NAMES: Record<Acct, string> = { player: 'season account', secret: 'run secret', profile: 'town', tower: 'Tower', slice: 'Tower fight storage' };

/** MagicBlock delegation records per delegated account: DelegationRecord (8 + 88 B) + DelegationMetadata
 *  (8 + 8 + 1 + 32 + 4 + Σ(4 + seed)); paid by the delegating wallet, back to it when the account is undelegated */
export const DLP_RECORD = 96;
export const dlpMetadata = (a: Acct) => 8 + 8 + 1 + 32 + 4 + SEEDS[a].reduce((s, n) => s + 4 + n, 0);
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
    lines.push({ what: NAMES[a], lamports: rentOf(o.rate, SIZES[a]), back: BACK[a] });
    // the program sends it at the account's creation (`prefund`), delegated or not
    lines.push({ what: `${NAMES[a]}: TEE privacy`, lamports: permissionPrefund(MEMBERS[a]), back: 'spent' });
  }
  let buffer = 0;
  for (const a of o.delegate) {
    lines.push({ what: `${NAMES[a]}: TEE delegation records`, lamports: rentOf(o.rate, DLP_RECORD) + rentOf(o.rate, dlpMetadata(a)), back: BACK[a] });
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
