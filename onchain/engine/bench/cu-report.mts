// Compute units per program instruction, from the transactions a local validator holds (run the e2e scripts first).
// Reads the program's recent signatures, each transaction's log ("Instruction: X" … "consumed N of M compute units"
// of the program's own top-level call) and prints count / mean / max per instruction, highest max first.
//   npx tsx onchain/engine/bench/cu-report.mts [rpc=http://127.0.0.1:18899] [program=7yVg…] [limit=1000]
import { Connection, PublicKey } from '@solana/web3.js';

const [rpc = 'http://127.0.0.1:18899', programArg = '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r', limitArg = '1000'] = process.argv.slice(2);
const program = new PublicKey(programArg);
const conn = new Connection(rpc, 'confirmed');
const sigs: string[] = [];
let before: string | undefined;
while (sigs.length < Number(limitArg)) {
  const page = await conn.getSignaturesForAddress(program, { before, limit: Math.min(1000, Number(limitArg) - sigs.length) });
  if (!page.length) break;
  for (const s of page) if (!s.err) sigs.push(s.signature);
  before = page[page.length - 1].signature;
}
const by = new Map<string, number[]>();
const id = program.toBase58();
for (let i = 0; i < sigs.length; i += 50) {
  const txs = await Promise.all(sigs.slice(i, i + 50).map((s) => conn.getTransaction(s, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })));
  for (const tx of txs) {
    const logs = tx?.meta?.logMessages ?? [];
    // the program's top-level calls, in order: "invoke [1]" … its instruction name … "consumed N of M"
    let depth = 0, name = '';
    for (const l of logs) {
      if (l === `Program ${id} invoke [1]`) { depth = 1; name = ''; continue; }
      if (depth === 1 && !name) { const m = /^Program log: Instruction: (\w+)/.exec(l); if (m) name = m[1]; }
      const c = new RegExp(`^Program ${id} consumed (\\d+) of \\d+ compute units`).exec(l);
      if (c && depth === 1 && name) {
        (by.get(name) ?? by.set(name, []).get(name)!).push(Number(c[1]));
        depth = 0;
      }
    }
  }
}
const rows = [...by.entries()].map(([k, v]) => ({ ix: k, n: v.length, mean: Math.round(v.reduce((a, b) => a + b, 0) / v.length), max: Math.max(...v) })).sort((a, b) => b.max - a.max);
console.log(`${sigs.length} transactions`);
for (const r of rows) console.log(`${r.ix.padEnd(22)} n ${String(r.n).padStart(4)}  mean ${String(r.mean).padStart(9)}  max ${String(r.max).padStart(9)}`);
