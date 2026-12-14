// The game's own address (2026-12-11): https://playmochimoon.com. www.playmochimoon.com and the Railway addresses
// (*.up.railway.app: live and staging) serve the same pages, so search engines must see one of them only:
// - www.playmochimoon.com → 301 to the apex, for page loads only (GET / HEAD outside /api/: a tab that is already
//   open on www keeps its API calls, a POST would turn into a GET on a redirect)
// - the Railway addresses keep working for staging, tests and old links, but their pages say "noindex"
// WWW_REDIRECT=0 turns the redirect off (e.g. while the apex has no valid TLS certificate yet).

export const SITE_HOST = 'playmochimoon.com';
export const SITE_URL = `https://${SITE_HOST}`;

/** the Host header without port, lower case */
export const hostOf = (host: string | undefined) => String(host ?? '').trim().toLowerCase().replace(/:\d+$/, '');

/** where to send this request instead (a 301), or null to serve it here */
export function canonicalRedirect(method: string | undefined, host: string | undefined, url: string, on = process.env.WWW_REDIRECT !== '0'): string | null {
  if (!on || (method !== 'GET' && method !== 'HEAD')) return null;
  if (hostOf(host) !== `www.${SITE_HOST}`) return null;
  const path = url.startsWith('/') && !url.startsWith('//') ? url : '/';
  if (path.startsWith('/api/')) return null;
  return SITE_URL + path;
}

/** pages that must stay out of search results: the back office, and every page on a host that is not the game's own */
export function noindex(host: string | undefined, path: string): boolean {
  if (/^\/admin(\/|$)/.test(path)) return true;
  return hostOf(host).endsWith('.railway.app');
}
