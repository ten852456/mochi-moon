/**
 * Sponsored test SOL: a link with `?sponsor=<code>` (the player survey's) lets our server fill a new player's wallet
 * for the setup, so the faucet step disappears (src/server/routes/sponsor.ts decides who and how much). The code is
 * remembered in this browser: Google's login comes back to `/play/` without it. Light: chainMode.ts loads it first.
 */
const KEY = 'mochi.sponsor';
const OK = /^[\w-]{4,40}$/;

let mem = '';
if (typeof location !== 'undefined') {
  const c = new URLSearchParams(location.search).get('sponsor') ?? '';
  if (OK.test(c)) {
    mem = c;
    try { localStorage.setItem(KEY, c); } catch { /* private mode: this page still knows it */ }
  }
}
export function sponsorCode(): string {
  if (mem) return mem;
  try {
    const c = localStorage.getItem(KEY) ?? '';
    return OK.test(c) ? c : '';
  } catch {
    return '';
  }
}

/** ask for the setup's SOL. True: it is there or on its way. False: not for this player now (the faucet panel) */
export async function askSponsor(wallet: string): Promise<boolean> {
  const code = sponsorCode();
  if (!code) return false;
  try {
    const r = await fetch('/api/sponsor', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, code }), signal: AbortSignal.timeout(45_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}
