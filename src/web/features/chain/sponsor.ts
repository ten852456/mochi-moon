/**
 * Sponsored test SOL: our server fills a new player's wallet for the setup, so the faucet step disappears
 * (src/server/routes/sponsor.ts decides who and how much).
 * True: the SOL is there or on its way. False: not for this player now (the faucet panel).
 */
export async function askSponsor(wallet: string): Promise<boolean> {
  try {
    const r = await fetch('/api/sponsor', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet }), signal: AbortSignal.timeout(45_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}
