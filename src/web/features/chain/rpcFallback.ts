// The Solana RPC with fallbacks (chain.json `rpc`, then `rpcFallback`): a fetch for web3.js's Connection that sends the
// same request to the next RPC when one answers 429 (rate limited), a 5xx or nothing. The public devnet RPC refused
// ~60% of calls for minutes at a time on 2026-12-17 (a limit shared by everyone on its node), which failed connects.
// A resent transaction is the same signed bytes (same signature), so a send that reaches two RPCs lands once.
// The RPC that answered is tried first next time; after RETURN_MS the first one gets another chance.
import { Connection, type Commitment, type TransactionError } from '@solana/web3.js';

const RETURN_MS = 60_000;

/** a fetch over `urls` in order; `fetchFn` is the real fetch (tests pass a stand-in) */
export function fallbackFetch(urls: string[], fetchFn: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now): typeof fetch {
  let cur = 0;
  let movedAt = 0;
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (cur !== 0 && now() - movedAt > RETURN_MS) cur = 0;
    let last: Response | unknown = new Error('no Solana RPC');
    for (let k = 0; k < urls.length; k++) {
      const i = (cur + k) % urls.length;
      try {
        const r = await fetchFn(urls[i], init);
        if (r.status !== 429 && r.status < 500) {
          if (i !== cur) { cur = i; movedAt = now(); }
          return r;
        }
        last = r;
      } catch (e) {
        last = e;
      }
    }
    if (last instanceof Response) return last;
    throw last;
  }) as typeof fetch;
}

/**
 * A fetch that splits a JSON-RPC getMultipleAccounts over more than `max` accounts into calls of `max` and joins the
 * answers (QuickNode's free plan refuses more than 5 with a 413; the game asks up to 16 pool shards or Tower slices).
 * Any other request, or a split part that fails, is passed on as it is.
 */
export function batchFetch(inner: typeof fetch, max: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    let req: { jsonrpc: string; id: unknown; method: string; params: [string[], ...unknown[]] } | null = null;
    try { req = typeof init?.body === 'string' ? JSON.parse(init.body) : null; } catch { req = null; }
    if (!req || Array.isArray(req) || req.method !== 'getMultipleAccounts' || !Array.isArray(req.params?.[0]) || req.params[0].length <= max) return inner(input, init);
    const keys = req.params[0];
    const parts: Response[] = [];
    for (let i = 0; i < keys.length; i += max) {
      parts.push(await inner(input, { ...init, body: JSON.stringify({ ...req, params: [keys.slice(i, i + max), ...req.params.slice(1)] }) }));
    }
    const bad = parts.find((r) => !r.ok);
    if (bad) return bad;
    const json = await Promise.all(parts.map((r) => r.json() as Promise<{ error?: unknown; result?: { context: unknown; value: unknown[] } }>));
    const err = json.find((j) => j.error || !j.result);
    if (err) return new Response(JSON.stringify(err), { status: 200, headers: { 'content-type': 'application/json' } });
    const result = { context: json[0].result!.context, value: json.flatMap((j) => j.result!.value) };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

type Net = { rpc: string; rpcFallback?: string[]; rpcBatch?: number };
/** the RPC list of a chain.json: `rpc` first, then `rpcFallback`, without repeats */
export const rpcList = (net: Net) => [...new Set([net.rpc, ...(net.rpcFallback ?? [])].filter(Boolean))];

/**
 * confirmTransaction without a WebSocket: polls getSignatureStatuses over HTTPS. web3.js's confirmTransaction opens a
 * WebSocket to the RPC, and QuickNode's domain whitelist (Referrer) does not cover WebSockets: with the whitelist on,
 * a WebSocket from the browser is refused and the confirmation never comes. Same answer shape as confirmTransaction.
 */
export async function confirmPolling(c: Connection, sig: string, timeoutMs = 90_000, everyMs = 1500): Promise<{ value: { err: TransactionError | null } }> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st?.err) return { value: { err: st.err } };
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return { value: { err: null } };
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new Error(`not confirmed after ${Math.round(timeoutMs / 1000)} s · ${sig}`);
}

/** web3.js Connection over the RPC list (HTTPS only: nothing here subscribes, see confirmPolling), with getMultipleAccounts split to `rpcBatch` accounts when it is set */
export const baseConnection = (net: Net, commitment: Commitment = 'confirmed') => {
  const urls = rpcList(net);
  if (urls.length < 2 && !net.rpcBatch) return new Connection(urls[0], commitment);
  const f = fallbackFetch(urls);
  return new Connection(urls[0], { commitment, fetch: net.rpcBatch ? batchFetch(f, net.rpcBatch) : f });
};
