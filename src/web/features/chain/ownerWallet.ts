/**
 * The owner wallet behind one interface: the chain client (chain.ts) and the onboarding screens use only this, so
 * Phantom and the Privy embedded wallet play the same flow. Provider code stays in its own file (Phantom here, Privy
 * in privyWallet.ts, loaded only when the player picks it).
 *
 * What the game needs from an owner wallet: SIGN transactions WITHOUT sending them. The setup goes to Solana, but the
 * game-key approval goes to MagicBlock's private rollup (TEE), a different RPC with its own blockhashes: a wallet
 * that can only "sign and send" to Solana could not do it. Every adapter returns the signed transactions; chain.ts
 * sends each to the right network.
 */
import type { PublicKey, Transaction } from '@solana/web3.js';

export type WalletKind = 'phantom' | 'privy' | 'burner';

export interface OwnerWallet {
  readonly kind: WalletKind;
  /** shown to the player ("Phantom", "Email wallet") */
  readonly label: string;
  readonly publicKey: PublicKey;
  /**
   * Sign every transaction with ONE approval where the wallet allows it (Phantom: one popup; Privy: the game's own
   * confirm screen comes first, then the key signs without a popup). Never sends. Rejects when the player refuses.
   */
  signAll(txs: Transaction[]): Promise<Transaction[]>;
  /** the wallet shows its own approval popup for each signAll (Phantom); false: the game must ask first (Privy) */
  readonly ownPopup: boolean;
  disconnect(): Promise<void>;
  /** the wallet went away (disconnected, locked, account switched): `reload` = the account changed */
  onGone(f: (reload: boolean) => void): void;
}

// ---------------- Phantom (browser extension / in-app browser) ----------------
interface PhantomApi {
  isPhantom?: boolean;
  publicKey?: PublicKey;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: PublicKey }>;
  disconnect(): Promise<void>;
  signTransaction(tx: Transaction): Promise<Transaction>;
  signAllTransactions?(txs: Transaction[]): Promise<Transaction[]>;
  on?(ev: 'accountChanged' | 'disconnect', cb: (pk?: PublicKey | null) => void): void;
}
export function phantomApi(): PhantomApi | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { phantom?: { solana?: PhantomApi }; solana?: PhantomApi };
  return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : null) ?? null;
}
export const phantomInstalled = () => !!phantomApi();

function race<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: no answer after ${Math.round(ms / 1000)} s`)), ms))]);
}

/** wired once per Phantom object (a log out and in again gets the same object) */
const wired = new WeakSet<object>();
let phantomGone: ((reload: boolean) => void) | null = null;
let phantomCurrent: PhantomApi | null = null;

/** Connect Phantom (`silent`: only if this site is already trusted, no popup). */
export async function connectPhantom(silent: boolean): Promise<OwnerWallet> {
  const ph = phantomApi();
  if (!ph) throw new Error('Phantom is not installed');
  const { publicKey } = await race(ph.connect(silent ? { onlyIfTrusted: true } : undefined), silent ? 15_000 : 120_000, 'Phantom connect (open / unlock Phantom)');
  phantomCurrent = ph;
  if (!wired.has(ph)) {
    wired.add(ph);
    ph.on?.('accountChanged', () => { if (phantomCurrent === ph) phantomGone?.(true); });
    ph.on?.('disconnect', () => { if (phantomCurrent === ph) phantomGone?.(false); });
    // Phantom sends no event when the site is removed in its Connected apps: ask again silently on coming back
    const recheck = () => {
      if (phantomCurrent !== ph || document.visibilityState !== 'visible') return;
      ph.connect({ onlyIfTrusted: true }).catch(() => { if (phantomCurrent === ph) phantomGone?.(false); });
    };
    addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
  }
  return {
    kind: 'phantom',
    label: 'Phantom',
    publicKey,
    ownPopup: true,
    async signAll(txs) {
      const out = ph.signAllTransactions && txs.length > 1 ? await race(ph.signAllTransactions(txs), 180_000, 'Phantom approval') : [await race(ph.signTransaction(txs[0]), 180_000, 'Phantom approval')];
      // a wallet without signAllTransactions: one popup per transaction
      for (let i = out.length; i < txs.length; i++) out.push(await race(ph.signTransaction(txs[i]), 180_000, 'Phantom approval'));
      return out;
    },
    async disconnect() {
      if (phantomCurrent === ph) phantomCurrent = null;
      await ph.disconnect();
    },
    onGone(f) { phantomGone = f; },
  };
}

/** which wallet this browser logged in with last (to reconnect it silently on load) */
const KIND_KEY = 'arena.chain.walletKind';
export function rememberedKind(): WalletKind | null {
  try {
    const k = localStorage.getItem(KIND_KEY);
    return k === 'phantom' || k === 'privy' ? k : null;
  } catch {
    return null;
  }
}
export function rememberKind(k: WalletKind | null) {
  try {
    if (k && k !== 'burner') localStorage.setItem(KIND_KEY, k);
    else localStorage.removeItem(KIND_KEY);
  } catch { /* private mode */ }
}

// ---------------- an email wallet's login screens (the UI shows them; privyWallet.ts drives them) ----------------
/** what a login screen may do: the provider stays behind it (privyWallet.ts) */
export interface EmailLogin {
  /** send a one-time code to the address */
  sendCode(email: string): Promise<void>;
  /** log in with the code */
  verify(email: string, code: string): Promise<void>;
  /** log in with Google (leaves the page and comes back) */
  google(): Promise<void>;
}
/** shows the login screen; resolves once logged in, rejects when the player closes it */
let loginUi: (api: EmailLogin) => Promise<void> = () => Promise.reject(new Error('no login screen'));
export const setEmailLoginUi = (f: (api: EmailLogin) => Promise<void>) => { loginUi = f; };
export const privyLoginUi = (api: EmailLogin) => loginUi(api);

/**
 * Scripts only (onchain/scripts/devnet-zero-key.mts): a test key as the owner wallet. Never used by the game's pages:
 * the key lives in the script's memory (its file is the script's DEVNET_KEYS), never in a browser.
 */
export function keypairOwner(kp: import('@solana/web3.js').Keypair, label = 'Test key'): OwnerWallet {
  return {
    kind: 'phantom',
    label,
    publicKey: kp.publicKey,
    ownPopup: true,
    async signAll(txs) {
      for (const t of txs) t.partialSign(kp);
      return txs;
    },
    async disconnect() {},
    onGone() {},
  };
}
