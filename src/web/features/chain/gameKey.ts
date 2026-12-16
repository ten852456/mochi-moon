/**
 * The browser's game key (session key): signs gameplay transactions so the wallet is not asked for every move. The
 * program lets it play only the game's own instructions for the wallet that approved it, for at most 7 days
 * (`MAX_SESSION`), and never move the wallet's funds.
 *
 * Where it lives:
 * - NEW keys: a WebCrypto Ed25519 key made NON-EXTRACTABLE and kept in IndexedDB. The page can ask it to sign, but its
 *   secret can never be read back (not by the page, not by a script injected into it, not from a copy of the storage
 *   on disk), so it cannot be copied off this browser.
 * - Fallback (a browser without WebCrypto Ed25519 or IndexedDB, and Node test harnesses): a Keypair in localStorage,
 *   as before. A key already kept there by an older build is used as it is until the player logs out (no new
 *   approval needed for a returning player).
 * Pure enough for Node: every browser API is feature-checked.
 */
import { Keypair, PublicKey } from '@solana/web3.js';

export interface GameKey {
  readonly publicKey: PublicKey;
  /** ed25519 signature of `msg` (64 bytes) */
  sign(msg: Uint8Array): Promise<Uint8Array>;
  /** where the key lives: 'device' = non-extractable in this browser, 'storage' = a Keypair in localStorage */
  readonly kind: 'device' | 'storage';
  /** only the burner owner (a test wallet that is its own game key) ever needs the Keypair */
  readonly keypair?: Keypair;
}

const DB = 'mochi-game-keys';
const STORE = 'keys';

function legacyKey(kp: Keypair): GameKey {
  return {
    publicKey: kp.publicKey,
    kind: 'storage',
    keypair: kp,
    async sign(msg) {
      const { ed25519 } = await import('@noble/curves/ed25519');
      return ed25519.sign(msg, kp.secretKey.slice(0, 32));
    },
  };
}
function readLegacy(name: string): Keypair | null {
  try {
    const s = localStorage.getItem(name);
    if (s) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
  } catch { /* none */ }
  return null;
}

function idb(): IDBFactory | null {
  return typeof indexedDB === 'undefined' ? null : indexedDB;
}
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const f = idb();
    if (!f) return reject(new Error('no IndexedDB'));
    const r = f.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function dbDo<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const rq = f(db.transaction(STORE, mode).objectStore(STORE));
      rq.onsuccess = () => resolve(rq.result as T);
      rq.onerror = () => reject(rq.error);
    });
  } finally {
    db.close();
  }
}

interface Stored { pair: CryptoKeyPair; pub: Uint8Array }
function deviceKey(s: Stored): GameKey {
  return {
    publicKey: new PublicKey(s.pub),
    kind: 'device',
    async sign(msg) {
      return new Uint8Array(await crypto.subtle.sign('Ed25519', s.pair.privateKey, msg as BufferSource));
    },
  };
}
/** WebCrypto Ed25519 works here (Chrome 137+, Firefox 129+, Safari 17+), checked by making a throwaway key */
let deviceOk: Promise<boolean> | null = null;
export function deviceKeysWork(): Promise<boolean> {
  deviceOk ??= (async () => {
    if (!idb() || typeof crypto === 'undefined' || !crypto.subtle) return false;
    try {
      const k = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
      const sig = await crypto.subtle.sign('Ed25519', k.privateKey, new Uint8Array([1]));
      await openDb().then((d) => d.close());
      return sig.byteLength === 64;
    } catch {
      return false;
    }
  })();
  return deviceOk;
}

/**
 * The key kept under `name`, else (when `create`) a new one: non-extractable in IndexedDB where the browser can,
 * else in localStorage. A key an older build kept in localStorage is used first.
 */
export async function loadGameKey(name: string, create: boolean): Promise<GameKey | null> {
  const old = readLegacy(name);
  if (old) return legacyKey(old);
  if (await deviceKeysWork()) {
    const got = await dbDo<Stored | undefined>('readonly', (s) => s.get(name)).catch(() => undefined);
    if (got?.pair && got.pub) return deviceKey(got);
    if (!create) return null;
    const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const s: Stored = { pair, pub };
    await dbDo('readwrite', (st) => st.put(s, name));
    return deviceKey(s);
  }
  if (!create) return null;
  const kp = Keypair.generate();
  try { localStorage.setItem(name, JSON.stringify([...kp.secretKey])); } catch { /* private mode */ }
  return legacyKey(kp);
}

/** forget the key kept under `name` (both places) */
export async function forgetGameKey(name: string): Promise<void> {
  try { localStorage.removeItem(name); } catch { /* private mode */ }
  if (idb()) await dbDo('readwrite', (s) => s.delete(name)).catch(() => {});
}

/** a Keypair key in memory (the burner test wallet, tests) */
export const keypairKey = (kp: Keypair): GameKey => legacyKey(kp);
