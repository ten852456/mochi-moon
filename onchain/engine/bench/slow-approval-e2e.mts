// A wallet approval slower than a blockhash lasts, against a LOCAL validator (the browser's chain client, chain.ts).
// A blockhash lasts 150 blocks: ~36 s on devnet (~4.2 blocks a second, 2026-12-17), ~60 s on a local validator. A
// player who read the Phantom popup longer than that got "Blockhash not found" and the connect failed; now the wallet
// is asked again for what has not landed, and the connect carries on.
// Needs: validator with mochi-game (--features local), `node onchain/scripts/chain-setup.mjs`. Takes ~2 minutes.
//   npx tsx onchain/engine/bench/slow-approval-e2e.mts
import fs from 'node:fs';
import { Connection, Keypair, type Transaction } from '@solana/web3.js';

const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&net=local');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
g.addEventListener ??= () => {};
g.removeEventListener ??= () => {};
g.document ??= { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
const net = JSON.parse(fs.readFileSync(new URL('../../../src/web/public/chain-local.json', import.meta.url), 'utf8')) as { rpc: string };
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain-local.json') ? Promise.resolve(new Response(JSON.stringify(net))) : realFetch(u, o));

const C = await import('../../../src/web/features/chain/chain');
const conn = new Connection(net.rpc, 'confirmed');
const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const asked: string[] = [];
const said: string[] = [];
C.onChain(() => { const m = C.chainStatus().msg; if (m && said[said.length - 1] !== m) said.push(m); });
const info = console.info;
console.info = (...a: unknown[]) => { if (String(a[0]).includes('asking again')) asked.push(String(a[0])); info(...a); };

/** a Phantom stand-in; `slow`: its first approval comes only once the blockhash it was given has run out */
function phantom(kp: Keypair, slow: boolean) {
  let n = 0;
  const approve = async (txs: Transaction[]) => {
    n++;
    if (slow && n === 1) {
      const bh = txs[0].recentBlockhash!;
      const t0 = Date.now();
      while ((await conn.isBlockhashValid(bh, { commitment: 'confirmed' })).value) await new Promise((r) => setTimeout(r, 2000));
      console.log(`  (the stand-in approved after ${Math.round((Date.now() - t0) / 1000)} s, its blockhash gone)`);
    }
    for (const t of txs) t.partialSign(kp);
    return txs;
  };
  return {
    calls: () => n,
    api: {
      isPhantom: true, publicKey: kp.publicKey, connect: async () => ({ publicKey: kp.publicKey }), disconnect: async () => {}, on() {},
      signTransaction: async (tx: Transaction) => (await approve([tx]))[0],
      signAllTransactions: approve,
    },
  };
}

try {
  // a quick approval: one approval, as before
  const quick = Keypair.generate();
  const pq = phantom(quick, false);
  g.phantom = { solana: pq.api };
  await C.chainConnect(undefined, false, true, { wallet: 'phantom' });
  // (local, no TEE: the setup, then the game key's approval: two; on devnet both are in one)
  const base = pq.calls();
  check('a quick approval: the connect is not asked again', C.chainInfo()?.owner === quick.publicKey.toBase58() && base >= 1 && asked.length === 0, `${base} approval(s)`);

  // a slow approval: the blockhash runs out first; the wallet is asked again and the connect carries on
  const slow = Keypair.generate();
  const ps = phantom(slow, true);
  g.phantom = { solana: ps.api };
  const t0 = Date.now();
  await C.chainConnect(undefined, false, true, { wallet: 'phantom' });
  const p = C.chainInfo();
  check('a slow approval (its blockhash ran out): the wallet is asked once more, the connect does not fail', p?.owner === slow.publicKey.toBase58() && ps.calls() === base + 1 && asked.length === 1, `${ps.calls()} approvals, ${Math.round((Date.now() - t0) / 1000)} s`);
  const why = said.find((m) => /approval took too long|อนุมัติไม่ทันเวลา/.test(m)) ?? '';
  check('the player sees why they approve again, and the first ask said how long they have', !!why && said.some((m) => /approve within 30 s|ภายใน 30 วินาที/.test(m)), why.slice(0, 90));
} catch (e) {
  check('slow approval flow', false, String((e as Error).stack ?? e).slice(0, 400));
}
const ok = checks.filter((c) => c[1]).length;
console.log(`${ok}/${checks.length} checks passed`);
process.exit(ok === checks.length ? 0 : 1);
