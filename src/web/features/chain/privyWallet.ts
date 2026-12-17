/**
 * The Privy embedded wallet as an owner wallet (ownerWallet.ts), for players without Phantom: log in with an email
 * code or Google, and Privy makes (once) and keeps a Solana wallet for that login. Loaded only when the player picks
 * it (a separate chunk: the Privy SDK and its dependencies never load for Phantom players).
 *
 * Plain TypeScript: Privy's vanilla client `@privy-io/js-sdk-core` (no React). The wallet's key never comes to this
 * page: it lives in Privy's own iframe (another origin), which signs what it is sent. Privy's session tokens are kept
 * in localStorage by the SDK (its LocalStorage store), so a returning player is logged in again without a code.
 *
 * Signing: the Solana provider's `signTransaction` signs WITHOUT sending, and returns the signed transaction; the game
 * sends it itself to Solana or to the TEE (MagicBlock's private rollup), as it does with Phantom's. The embedded
 * wallet shows no popup of its own: chain.ts asks the player on the game's own confirm screen before every signing.
 *
 * Needs (Privy dashboard, see docs/ops/PRIVY.md): an app id in `/chain.json` (`privyAppId`), this site's origin in
 * the app's allowed domains, Solana embedded wallets on, email and Google login on, and for Google this page's URL
 * as an allowed OAuth redirect.
 */
import Privy, { LocalStorage, getEntropyDetailsFromUser, getUserEmbeddedSolanaWallet, type PrivyEmbeddedSolanaWalletProvider } from '@privy-io/js-sdk-core';
import type { PublicKey as PK, Transaction } from '@solana/web3.js';
import { PublicKey } from '@solana/web3.js';
import type { EmailLogin, OwnerWallet } from './ownerWallet';
import { privyLoginUi } from './ownerWallet';

let client: Privy | null = null;
let clientApp = '';
let ready: Promise<void> | null = null;
let frame: HTMLIFrameElement | null = null;

/** the client and its wallet iframe (made once per page) */
function privyClient(appId: string): Promise<Privy> {
  if (client && clientApp === appId && ready) return ready.then(() => client!);
  clientApp = appId;
  const c = new Privy({ appId, storage: new LocalStorage() });
  client = c;
  ready = (async () => {
    const url = await c.embeddedWallet.getURLAsync();
    const origin = new URL(url).origin;
    frame?.remove();
    const f = document.createElement('iframe');
    f.src = url;
    f.title = 'Privy wallet';
    f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    frame = f;
    const loaded = new Promise<void>((res, rej) => {
      f.onload = () => res();
      f.onerror = () => rej(new Error('the Privy wallet frame did not load'));
    });
    document.body.appendChild(f);
    await loaded;
    c.setMessagePoster({ postMessage: (m, o, t) => f.contentWindow?.postMessage(m, o, t ? [t] : undefined), reload: () => { f.src = url; } });
    addEventListener('message', (e) => {
      // only the wallet frame's own messages
      if (e.origin === origin && e.source === f.contentWindow) c.embeddedWallet.onMessage(e.data);
    });
    await c.initialize();
  })();
  return ready.then(() => c);
}

/** the logged-in Privy user, or null */
async function currentUser(c: Privy) {
  try {
    return (await c.user.get()).user;
  } catch {
    return null;
  }
}

const GOOGLE_RETURN = 'privy_oauth_code';
/** the page came back from Google's login (Privy's OAuth redirect): finish it, then clean the address */
async function finishGoogle(c: Privy): Promise<boolean> {
  const u = new URL(location.href);
  const code = u.searchParams.get(GOOGLE_RETURN), state = u.searchParams.get('privy_oauth_state');
  if (!code || !state) return false;
  for (const k of [GOOGLE_RETURN, 'privy_oauth_state', 'privy_oauth_provider']) u.searchParams.delete(k);
  history.replaceState(history.state, '', u);
  await c.auth.oauth.loginWithCode(code, state, 'google');
  return true;
}

export interface PrivyConnect {
  appId?: string;
  /** reconnect only if a Privy session is kept (no login screens) */
  silent: boolean;
  rpc: string;
}

/** Log in (email code / Google) if needed, make the Solana wallet if the user has none, and return it as an owner wallet. */
export async function connectPrivy(o: PrivyConnect): Promise<OwnerWallet> {
  if (!o.appId) throw new Error('The email wallet is not set up for this site yet (no Privy app id in chain.json)');
  const c = await privyClient(o.appId);
  await finishGoogle(c).catch((e) => { console.warn('[privy] Google login did not finish', e); });
  let user = await currentUser(c);
  if (!user) {
    if (o.silent) throw new Error('not logged in to Privy');
    const api: EmailLogin = {
      sendCode: async (email) => { await c.auth.email.sendCode(email); },
      verify: async (email, code) => { await c.auth.email.loginWithCode(email, code); },
      google: async () => {
        const back = new URL(location.href);
        back.searchParams.set('privy', '1');
        const { url } = await c.auth.oauth.generateURL('google', back.toString());
        location.assign(url);
      },
    };
    await privyLoginUi(api);
    user = await currentUser(c);
    if (!user) throw new Error('Privy login did not finish');
  }
  let account = getUserEmbeddedSolanaWallet(user);
  if (!account) {
    const made = await c.embeddedWallet.createSolanaWallet();
    user = (await currentUser(c)) ?? user;
    account = made.wallet;
  }
  const entropy = getEntropyDetailsFromUser(user, account);
  if (!entropy) throw new Error('Privy: the Solana wallet could not be opened');
  const provider: PrivyEmbeddedSolanaWalletProvider = await c.embeddedWallet.getSolanaProvider(account, entropy.entropyId, entropy.entropyIdVerifier);
  const publicKey: PK = new PublicKey(account.address);
  return {
    kind: 'privy',
    label: 'Email wallet',
    publicKey,
    ownPopup: false,
    async signAll(txs: Transaction[]) {
      const out: Transaction[] = [];
      // sign only (never sends): each signed transaction comes back to the game, which sends it where it belongs
      for (const tx of txs) out.push((await provider.request({ method: 'signTransaction', params: { transaction: tx } })).signedTransaction);
      for (const [i, s] of out.entries()) {
        if (!s.signatures.some((x) => x.publicKey.equals(publicKey) && x.signature)) throw new Error(`Privy did not sign transaction ${i + 1}`);
      }
      return out;
    },
    async disconnect() {
      await c.auth.logout().catch(() => {});
    },
    // the session lives in Privy's storage; it never goes away by itself while the page is open
    onGone() {},
  };
}
