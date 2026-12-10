/**
 * Chain mode, checked without loading wallet dependencies. The game page (/play) is the on-chain game by default;
 * `?chain=0` opens the old server game (its progress stays on the server). Other pages (landing, wiki, admin, rigs)
 * never are. `?chain=1` from older links still works (it is the default).
 */
export const chainOn = () =>
  typeof location !== 'undefined' && /^\/play(\/|$)/.test(location.pathname) && new URLSearchParams(location.search).get('chain') !== '0';
