// The Solana RPC with fallbacks (chain.json `rpc`, then `rpcFallback`): a fetch for web3.js's Connection that sends the
// same request to the next RPC when one answers 429 (rate limited), a 5xx or nothing. The public devnet RPC refused
// ~60% of calls for minutes at a time on 2026-12-17 (a limit shared by everyone on its node), which failed connects.
// A resent transaction is the same signed bytes (same signature), so a send that reaches two RPCs lands once.
// The RPC that answered is tried first next time; after RETURN_MS the first one gets another chance.
import { Connection, type Commitment, type TransactionError } from '@solana/web3.js';
import { netNote } from './netHealth';

const RETURN_MS = 60_000;

/**
 * How long one RPC gets to answer one request before it counts as failed (the next RPC is asked, or the call fails
 * with "no answer after N s"). An RPC that takes the request and never answers used to hold the call for good: the
 * fallback only moved on for a 429, a 5xx or a refused connection (measured 2026-12-21: still waiting after 45 s).
 * A send gets longer (a resend is safe: the same signed bytes, the same signature, land once).
 */
export const RPC_TIMEOUT_MS = 8_000, RPC_SEND_TIMEOUT_MS = 15_000;
/** the JSON-RPC method of a request body ('' when it is not one) */
export function rpcMethod(init?: RequestInit): string {
  try {
    const b = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    return b && !Array.isArray(b) && typeof b.method === 'string' ? b.method : '';
  } catch {
    return '';
  }
}
export const rpcTimeoutFor = (init?: RequestInit) => (/^send/.test(rpcMethod(init)) ? RPC_SEND_TIMEOUT_MS : RPC_TIMEOUT_MS);

/** the error of a request that got no answer in time (chainErrors.ts words it "the network is slow") */
export class RpcTimeout extends Error {
  constructor(readonly ms: number) {
    super(`RPC: no answer after ${Math.round(ms / 1000)} s`);
  }
}
/**
 * One request with a deadline: aborted (and failed with RpcTimeout) when no answer comes in `ms`. A caller's own
 * abort signal still works.
 */
export async function fetchWithin(fetchFn: typeof fetch, url: string, init: RequestInit | undefined, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) ctl.abort();
    else outer.addEventListener('abort', () => ctl.abort(), { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  // the timeout first, then the abort: the fetch's own AbortError would otherwise win the race (and the message
  // would read "signal is aborted" instead of "no answer after N s")
  const late = new Promise<never>((_, rej) => { timer = setTimeout(() => { rej(new RpcTimeout(ms)); ctl.abort(); }, ms); });
  try {
    // the race too, not only the abort: a fetch stand-in (tests) may not listen to the signal
    return await Promise.race([fetchFn(url, { ...init, signal: ctl.signal }), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A fetch over `urls` in order; `fetchFn` is the real fetch (tests pass a stand-in), `timeoutFor` the deadline of a
 * request at one RPC (0: none).
 */
export function fallbackFetch(urls: string[], fetchFn: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now, timeoutFor: (init?: RequestInit) => number = rpcTimeoutFor): typeof fetch {
  let cur = 0;
  let movedAt = 0;
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (cur !== 0 && now() - movedAt > RETURN_MS) cur = 0;
    const start = cur;
    let last: unknown = new Error('no Solana RPC');
    let answer: Response | null = null;
    for (let k = 0; k < urls.length; k++) {
      const i = (start + k) % urls.length;
      try {
        const ms = timeoutFor(init);
        const r = ms > 0 ? await fetchWithin(fetchFn, urls[i], init, ms) : await fetchFn(urls[i], init);
        if (r.status !== 429 && r.status < 500) {
          if (i !== cur) { cur = i; movedAt = now(); }
          netNote(i === 0 ? 'rpc-ok' : 'rpc-fallback');
          return r;
        }
        // a 429 is kept over a 5xx: web3.js retries a 429 (with its own backoff), not a 5xx
        if (!answer || r.status === 429) answer = r;
      } catch (e) {
        if (e instanceof RpcTimeout) {
          netNote('rpc-timeout');
          // a hung RPC goes to the back of the line for a while: the next requests do not each wait for it
          if (i === cur && urls.length > 1) { cur = (i + 1) % urls.length; movedAt = now(); }
        }
        last = e;
      }
    }
    // every RPC refused or failed: an answer (a 429: web3.js tries again) rather than a thrown error
    if (answer) return answer;
    netNote('rpc-down');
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
  // through the fallback fetch even for one RPC: it is what gives each request its deadline
  const f = fallbackFetch(urls);
  return new Connection(urls[0], { commitment, fetch: net.rpcBatch ? batchFetch(f, net.rpcBatch) : f });
};
