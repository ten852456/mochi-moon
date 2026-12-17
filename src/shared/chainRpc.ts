// The Solana RPC with a key (QuickNode, Helius …) is never committed: the repo is public, and a key in git stays in
// its history. src/web/public/chain.json names keyless RPCs only; the server that serves /chain.json puts the keyed
// one first when SOLANA_RPC is set (Railway → Variables on staging / production; `.env.local` for `npm run dev`,
// git-ignored). Players' browsers still see the URL: the provider's domain whitelist is what protects its quota.
//   SOLANA_RPC        the keyed RPC (https only: the game never opens a WebSocket to it, rpcFallback.ts)
//   SOLANA_RPC_BATCH  accounts per getMultipleAccounts on it (default 5: QuickNode's free plan; 0 = no limit)

/** chain.json with SOLANA_RPC first and the committed RPCs after it as fallbacks; unchanged without SOLANA_RPC */
export function withKeyedRpc(json: string, env: Record<string, string | undefined>): string {
  const rpc = env.SOLANA_RPC?.trim();
  if (!rpc) return json;
  if (!/^https:\/\/[^\s"]+$/.test(rpc)) throw new Error('SOLANA_RPC must be an https URL');
  const net = JSON.parse(json) as { rpc: string; rpcFallback?: string[]; rpcBatch?: number; mode?: string };
  if (net.mode === 'local') return json; // a local validator is never swapped
  const batch = Number(env.SOLANA_RPC_BATCH ?? 5);
  const out = { ...net, rpc, rpcFallback: [...new Set([net.rpc, ...(net.rpcFallback ?? [])])].filter((u) => u !== rpc) };
  if (batch > 0) out.rpcBatch = batch;
  else delete out.rpcBatch;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** an RPC URL that carries a key (a long token in its path, or an api-key query): never in a committed file */
export const hasRpcKey = (u: string) => {
  try {
    const x = new URL(u);
    return /[?&](api[-_]?key|token|key)=/i.test(x.search) || x.pathname.split('/').some((p) => /^[A-Za-z0-9_-]{24,}$/.test(p));
  } catch { return false; }
};
