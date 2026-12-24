/**
 * Chain mode, checked without loading wallet dependencies. `?chain=1` opens the on-chain game; `?chain=0` opens the
 * server game ("Play without a wallet", in the settings). Other pages (landing, wiki, admin, rigs) never are.
 *
 * With no flag and no choice remembered: `CHAIN_BY_DEFAULT` (branch feat/frictionless-onboarding-privy: the new
 * player's journey starts on chain, with the browser demo and the wallet onboarding). A browser that already played
 * the server game (it has a server player id) keeps the server game: an existing player is never sent through the new
 * player's onboarding. Owner, 2026-12-11, before this branch: the server game was the default ("ships to live first").
 *
 * The choice of the on-chain game is remembered in this browser (`?chain=1`, e.g. "Play on chain" in the settings), so
 * a plain `/play` link (the landing page, the wiki, the playtest page) opens the game the player chose. `?chain=0`
 * ("Play without a wallet" on the wallet screen, or the settings switch) forgets it.
 */
import './sponsor'; // a sponsor code in the address is kept before any login leaves the page

const KEY = 'mochi.chainGame';
/** the old key (2026-12-10 build, chain by default): a remembered server-game choice; now the default, so it is dropped */
const OLD_KEY = 'mochi.serverGame';

const onPlay = () => typeof location !== 'undefined' && /^\/play(\/|$)/.test(location.pathname);
const flag = () => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('chain'));

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** remember (or forget) the on-chain game for this browser */
export function rememberChainGame(on: boolean) {
  try {
    localStorage.removeItem(OLD_KEY);
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage off: the URL flag still works for this page */
  }
}

// the page's own flag wins, and is what this browser remembers from now on
if (onPlay()) {
  const f = flag();
  if (f === '1') rememberChainGame(true);
  else if (f === '0') rememberChainGame(false);
}

/** a new browser on /play gets the on-chain game (see above); false = the server game stays the default */
export const CHAIN_BY_DEFAULT = true;
/** this browser played the server game before (features/records/meta.ts keeps its player id there) */
function serverPlayer(): boolean {
  try {
    return !!localStorage.getItem('mochi.pid');
  } catch {
    return false;
  }
}
/** what this browser opens with no flag in the address: pure (tests/onboarding-check.ts) */
export function defaultGame(o: { remembered: boolean; serverPlayer: boolean; byDefault: boolean }): 'chain' | 'server' {
  if (o.remembered) return 'chain';
  return o.byDefault && !o.serverPlayer ? 'chain' : 'server';
}
let decided: boolean | null = null;
export const chainOn = () => {
  if (!onPlay()) return false;
  const f = flag();
  if (f === '1') return true;
  if (f === '0') return false;
  if (decided === null) {
    decided = defaultGame({ remembered: remembered(), serverPlayer: serverPlayer(), byDefault: CHAIN_BY_DEFAULT }) === 'chain';
    // a new browser sent to the chain by default stays there (the server id the page may make later never moves it)
    if (decided && !remembered()) rememberChainGame(true);
  }
  return decided;
};

/**
 * A browser storage key of the game the page plays: the on-chain game keeps its own run in progress, run history and
 * records (`<key>.chain`), so switching between the two games never hands one game's run to the other (a chain run
 * in the server game was fought day by day against a server that never saw it start; a chain run overwrote the
 * player's server run in progress).
 */
export const modeKey = (key: string) => (chainOn() ? `${key}.chain` : key);

/** the game page in the server game, for links out of the wallet screen */
export function serverGameUrl(): string {
  const u = new URL(location.href);
  u.searchParams.set('chain', '0');
  return u.toString();
}

/**
 * The on-chain season's Tower has no Seal link (a season made by a program from before tower fight v2: towerChain.ts
 * reads GameSeason.tower_version). The server game always has the link.
 */
let chainNoLink = false;
export const setChainNoLink = (off: boolean) => { chainNoLink = off; };
export const sealLinkOff = () => chainOn() && chainNoLink;
