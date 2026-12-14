/**
 * Chain mode, checked without loading wallet dependencies. The game page (/play) is the server game by default (owner,
 * 2026-12-11: the server game ships to live first; the on-chain game stays opt-in until the owner says otherwise).
 * `?chain=1` opens the on-chain game; `?chain=0` opens the server game. Other pages (landing, wiki, admin, rigs) never
 * are.
 *
 * The choice of the on-chain game is remembered in this browser (`?chain=1`, e.g. "Play on chain" in the settings), so
 * a plain `/play` link (the landing page, the wiki, the playtest page) opens the game the player chose. `?chain=0`
 * ("Play without a wallet" on the wallet screen, or the settings switch) forgets it.
 */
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

export const chainOn = () => {
  if (!onPlay()) return false;
  const f = flag();
  if (f === '1') return true;
  if (f === '0') return false;
  return remembered();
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
