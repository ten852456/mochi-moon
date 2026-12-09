// Devnet cost report: one player's journey through the UI's own chain client (chain.ts / townChain.ts, the code the
// browser runs) on the devnet test program + the MagicBlock TEE with the real VRF oracle, then every transaction it
// caused read back from both chains: compute units, fee, and the wait the player saw for each action.
// Wallet: a lasting devnet test keypair (scripts/devnet-wallets.mts), used as the burner owner (owner = session key).
// The journey: connect (account setup on Solana + the TEE), claim a name, town (send, collect, recall), a Casual run
// played to its end (pick, shop buys, reroll, fights, relics), finish (set_name + finish_run).
// The VRF oracle's callbacks are found by listing the transactions that touched the player's accounts.
//   WALLET=<keypair.json> npx tsx onchain/scripts/devnet-cost-report.mts   → onchain/docs/devnet-cost.json
import fs from 'node:fs';
import crypto from 'node:crypto';

const KEY = process.env.WALLET;
if (!KEY) throw new Error('WALLET=<devnet test keypair file>');
const store = new Map<string, string>([['arena.chain.burner', JSON.stringify(JSON.parse(fs.readFileSync(KEY, 'utf8')))]]);
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
const realFetch = globalThis.fetch;
const cfgText = fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8');
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain.json') ? Promise.resolve(new Response(cfgText)) : realFetch(u, o));

const W3 = await import('@solana/web3.js');
type Conn = InstanceType<typeof W3.Connection>;
// every transaction the client sends, with the action that sent it
let action = 'connect';
const sent: { sig: string; conn: Conn; action: string }[] = [];
const origSend = W3.Connection.prototype.sendRawTransaction;
W3.Connection.prototype.sendRawTransaction = async function (this: Conn, ...a: Parameters<Conn['sendRawTransaction']>) {
  const sig = await origSend.apply(this, a);
  sent.push({ sig, conn: this, action });
  return sig;
};

const C = await import('../../src/web/features/chain/chain');
const T = await import('../../src/web/features/chain/townChain');
const Rn = await import('../../src/web/features/chain/runChain');
// the run's deterministic actions go to the chain queue as in the browser (ui.ts wires it in chain mode since 184aa50)
Rn.setChainQueue(C.chainQueue);
type RS = import('../../src/sim/run').RunState;

const actions: { action: string; ms: number; ok: boolean; note?: string }[] = [];
async function step<T>(name: string, f: () => Promise<T>): Promise<T | null> {
  action = name;
  const t0 = Date.now();
  try {
    const r = await f();
    actions.push({ action: name, ms: Date.now() - t0, ok: true });
    console.log(`OK ${String(Date.now() - t0).padStart(6)} ms  ${name}`);
    return r;
  } catch (e) {
    actions.push({ action: name, ms: Date.now() - t0, ok: false, note: String((e as Error).message).slice(0, 160) });
    console.log(`-- ${String(Date.now() - t0).padStart(6)} ms  ${name}: ${(e as Error).message.slice(0, 120)}`);
    return null;
  }
}

const started = Math.floor(Date.now() / 1000) - 5;
await step('connect (account setup)', () => C.chainConnect());
const owner = new W3.PublicKey(C.chainInfo()!.owner);
await step('claim name', async () => (await C.chainMyName()) ?? C.chainClaimName(`Cost${crypto.randomBytes(2).toString('hex')}`));
const farm = await T.chainFarm();
const idle = farm.owned.find((h) => !Object.values(farm.jobs ?? {}).flat().some((j) => (j as { hero: string }).hero === h)) ?? farm.owned[0];
await step('town: send a hero to work', () => T.chainFarmOps([{ op: 'send', b: 'lumber', hero: idle }]));
await new Promise((r) => setTimeout(r, 20_000));
await step('town: collect (VRF lucky finds)', () => T.chainFarmOps([{ op: 'collect', b: 'lumber' }]));
await step('town: recall (VRF lucky finds)', () => T.chainFarmOps([{ op: 'recall', hero: idle }]));
// a Casual run to its end
const st0 = await C.chainState();
if (st0?.status === 3) await step('finish an old run', () => C.chainFinish());
await step('run: draw 3 heroes (VRF)', () => C.chainBeginRun('casual'));
let run: RS | null = null;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: [], rating: 1000 }); };
const picked = await step('run: pick a hero', () => C.chainPickHero(0));
if (picked) adopt(picked.run);
let rerolled = false;
for (let s = 0; s < 80 && run && (run as RS).phase !== 'won' && (run as RS).phase !== 'dead'; s++) {
  const r = run as RS;
  if (r.phase === 'relic') { Rn.pickRelic(r, 0); await step('run: pick a relic', () => C.chainFlush()); continue; }
  if (r.phase === 'lastchance') { const x = await step('run: last chance roll (VRF)', () => C.chainRoll(7, s % 3)); if (x) adopt(x.run); continue; }
  if (r.phase === 'mark') { const x = await step('run: moon mark roll (VRF)', () => C.chainRoll(8, r.skills.length ? 0 : -1)); if (x) adopt(x.run); continue; }
  if (!rerolled && r.day >= 2 && r.gold >= 1) { rerolled = true; const x = await step('run: shop reroll (VRF)', () => C.chainRoll(3)); if (x) adopt(x.run); }
  for (let i = 0; i < 5; i++) if ((run as RS).shop[i] && !Rn.buy(run as RS, i)) break;
  if (C.chainQueued()) await step('run: shop buys (queued, one tx)', () => C.chainFlush());
  const f = await step('run: fight (VRF seed + on-chain sim)', () => C.chainFight());
  if (!f) break;
  adopt(f.run);
}
if ((await C.chainState())?.status === 3) await step('run: finish (set_name + finish_run)', () => C.chainFinish());

// ---------- read every transaction back ----------
action = 'read';
const P = C.chainParts()!;
const S4 = Uint8Array.from(P.u32(P.cfg.season));
const accounts = [P.pda([P.enc('player'), S4, owner.toBytes()]), P.profilePda(), P.pda([P.enc('pname'), owner.toBytes()])];
const base = new W3.Connection(P.cfg.rpc, 'confirmed');
const names = new Map<string, string>();
const lib = fs.readFileSync(new URL('../programs/mochi-game/src/lib.rs', import.meta.url), 'utf8');
for (const m of lib.matchAll(/pub fn (\w+)\s*(?:<[^>]*>)?\(ctx/g)) names.set(crypto.createHash('sha256').update(`global:${m[1]}`).digest().subarray(0, 8).toString('hex'), m[1]);
const PROGRAM = P.cfg.program;
const known: Record<string, string> = { ComputeBudget111111111111111111111111111111: 'compute_budget', '11111111111111111111111111111111': 'system' };
const seen = new Map<string, { conn: Conn; chain: string; action: string }>();
for (const s of sent) seen.set(s.sig, { conn: s.conn, chain: s.conn === base || s.conn.rpcEndpoint === P.cfg.rpc ? 'solana' : 'tee', action: s.action });
// the oracle's callbacks and anything else that touched the player's accounts during the journey
for (const [chain, conn] of [['solana', base], ['tee', P.game]] as const) {
  for (const a of accounts) {
    const list = await conn.getSignaturesForAddress(a, { limit: 200 }).catch(() => []);
    for (const x of list) if (!seen.has(x.signature) && (x.blockTime ?? started) >= started) seen.set(x.signature, { conn, chain, action: '(oracle / callback)' });
  }
}
const rows: { action: string; chain: string; ixs: string[]; cu: number | null; feeLamports: number | null; err: boolean; sig: string }[] = [];
for (const [sig, s] of seen) {
  let tx = null;
  for (let i = 0; i < 6 && !tx; i++) {
    tx = await s.conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
    if (!tx) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!tx) { rows.push({ action: s.action, chain: s.chain, ixs: [], cu: null, feeLamports: null, err: false, sig }); continue; }
  const keys = tx.transaction.message.staticAccountKeys.map((k) => k.toBase58());
  const ixs = tx.transaction.message.compiledInstructions.map((ix) => {
    const prog = keys[ix.programIdIndex];
    if (prog === PROGRAM) return names.get(Buffer.from(ix.data).subarray(0, 8).toString('hex')) ?? 'mochi?';
    return known[prog] ?? `${prog.slice(0, 6)}…`;
  }).filter((n) => n !== 'compute_budget');
  rows.push({ action: s.action, chain: s.chain, ixs, cu: tx.meta?.computeUnitsConsumed ?? null, feeLamports: tx.meta?.fee ?? null, err: !!tx.meta?.err, sig });
}
const out = {
  made: new Date().toISOString(),
  program: PROGRAM,
  season: P.cfg.season,
  wallet: owner.toBase58(),
  note: 'devnet + MagicBlock TEE (real VRF). cu = computeUnitsConsumed of the whole transaction; fee in lamports (1 SOL = 1e9). ms = the wait the player saw for the whole action (several transactions and the VRF answer included).',
  actions,
  transactions: rows,
};
fs.writeFileSync(new URL('../docs/devnet-cost.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`${actions.length} actions, ${rows.length} transactions → onchain/docs/devnet-cost.json`);
process.exit(0);
