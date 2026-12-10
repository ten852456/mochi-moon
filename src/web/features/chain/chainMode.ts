/**
 * Chain mode, checked without loading wallet dependencies. The game page (/play) is the on-chain game by default;
 * `?chain=0` opens the server game (its progress stays on the server). Other pages (landing, wiki, admin, rigs)
 * never are. `?chain=1` from older links still works (it is the default).
 *
 * The choice of the server game is remembered in this browser ("Play without a wallet" on the wallet screen, or the
 * switch in the settings), so a plain `/play` link (the landing page, the wiki, the playtest page) opens the game the
 * player chose rather than the wallet screen again. `?chain=1` (the settings switch, or an old link) forgets it.
 */
const KEY = 'mochi.serverGame';

const onPlay = () => typeof location !== 'undefined' && /^\/play(\/|$)/.test(location.pathname);
const flag = () => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('chain'));

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** remember (or forget) the server game for this browser */
export function rememberServerGame(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage off: the URL flag still works for this page */
  }
}

// the page's own flag wins, and is what this browser remembers from now on
if (onPlay()) {
  const f = flag();
  if (f === '0') rememberServerGame(true);
  else if (f === '1') rememberServerGame(false);
}

export const chainOn = () => {
  if (!onPlay()) return false;
  const f = flag();
  if (f === '0') return false;
  if (f === '1') return true;
  return !remembered();
};

/** the game page in the server game, for links out of the wallet screen */
export function serverGameUrl(): string {
  const u = new URL(location.href);
  u.searchParams.set('chain', '0');
  return u.toString();
}
