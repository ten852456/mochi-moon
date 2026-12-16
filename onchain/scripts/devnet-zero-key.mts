// Can the game key play with 0 SOL? The check that must pass before `sessionTopUp` (0.01 SOL that the setup sends
// to the game key) is removed from src/web/public/chain.json. NOT RUN YET (written 2026-12-16, branch
// feat/frictionless-onboarding-privy): it sends devnet transactions, so it runs only when the owner says so.
//
// Why it should pass (read from the code): every transaction the game key signs and pays for goes to the MagicBlock
// TEE (chain.ts sendSession → `game`), where fees are 0; no instruction signed by the game key creates an account or
// moves lamports from it (static read of programs/mochi-game, 2026-12-16). What is not known: whether the TEE accepts a
// fee payer that holds 0 lamports, or has no account at all on Solana. This script finds out, for both cases:
//   A  a game key that was never funded (setup with top-up 0)
//   B  a game key that was funded (top-up 0.01 SOL) and then drained to 0 (as after a top-up is spent)
// For each, one write per feature, signed by the game key: Arena (a Casual run: begin, hero, shop, fights, finish),
// Town (collect, daily), Tower (fight storage + a taster climb), Store (buy from the market's bot), Market (sell),
// Duel, Crack. A step PASSES the fee question when it succeeds, or when the program refuses it by a game rule (the TEE
// took the transaction: fees are not the problem). It FAILS when the TEE refuses the payer (no funds, no account).
// A step that stops in the client before anything is sent (it needs game state this fresh account lacks) is reported
// as "not reached": it proves nothing and is listed for a manual check.
//
// Safety: nothing is sent without --yes. The two owner keys are new throwaway keys, written to DEVNET_KEYS before any
// SOL moves. The script never funds anything itself: it prints the owners' addresses and waits until the person has
// sent devnet SOL to them from https://faucet.solana.com/ (about 0.08 SOL each; most of it is storage rent that comes
// back at the season's end). Devnet only: it refuses any RPC that is not devnet.
//
//   DEVNET_KEYS=<new file> npx tsx onchain/scripts/devnet-zero-key.mts          → the plan, nothing sent
//   DEVNET_KEYS=<new file> npx tsx onchain/scripts/devnet-zero-key.mts --yes    → the check; result in
//                                                                    onchain/docs/devnet-zero-key.json
import fs from 'node:fs';
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from '@solana/web3.js';

const YES = process.argv.includes('--yes');
const cfgFile = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
if (!/devnet/.test(cfgFile.rpc) || !/devnet/.test(cfgFile.tee ?? '')) throw new Error('chain.json is not devnet: this script runs on devnet only');
const KEYS = process.env.DEVNET_KEYS;
if (!KEYS) throw new Error('DEVNET_KEYS=<file>: where the throwaway owner keys are saved before any SOL moves');
const base = new Connection(cfgFile.rpc, 'confirmed');
const NEED = 0.08 * LAMPORTS_PER_SOL;

// the throwaway owners (kept in the file: a rerun goes on with the same ones)
const saved = fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS, 'utf8')) : {};
const A = saved.A ? Keypair.fromSecretKey(Uint8Array.from(saved.A)) : Keypair.generate();
const B = saved.B ? Keypair.fromSecretKey(Uint8Array.from(saved.B)) : Keypair.generate();
fs.writeFileSync(KEYS, JSON.stringify({ A: [...A.secretKey], B: [...B.secretKey] }), { mode: 0o600 });

console.log(`Owners (throwaway, saved to ${KEYS}):\n  A never-funded game key  ${A.publicKey.toBase58()}\n  B drained game key        ${B.publicKey.toBase58()}`);
console.log(`Each needs about ${NEED / LAMPORTS_PER_SOL} devnet SOL from https://faucet.solana.com/ (choose Devnet).`);
console.log('Steps per owner: setup (its own approval, paid by the owner) → the game key\'s Solana balance must be 0 → Arena, Town, Tower, Store, Market, Duel, Crack');
if (!YES) {
  console.log('\nPlan only: nothing was sent. Add --yes to run it (devnet transactions; the owner decides).');
  process.exit(0);
}

// the game's own client in Node (as devnet-e2e.mts): a quiet browser stand-in
const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, get length() { return store.size; } };
g.sessionStorage = g.localStorage;
g.window = globalThis;
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain.json') ? Promise.resolve(new Response(JSON.stringify(cfgFile))) : realFetch(u, o));
const C = await import('../../src/web/features/chain/chain');
const Rn = await import('../../src/web/features/chain/runChain');
Rn.setChainQueue(C.chainQueue);
const T = await import('../../src/web/features/chain/townChain');
const TW = await import('../../src/web/features/chain/towerChain');
const M = await import('../../src/web/features/chain/marketChain');
const SO = await import('../../src/web/features/chain/socialChain');
const { keypairOwner } = await import('../../src/web/features/chain/ownerWallet');
type RS = import('../../src/sim/run').RunState;

type Verdict = 'ok' | 'program refused (fee accepted)' | 'FEE REFUSED' | 'not reached (client)';
const FEE = /insufficient funds for fee|InsufficientFundsForFee|AccountNotFound|could not find account|Attempt to debit an account but found no record|invalid fee payer/i;
const SENT = /transaction failed|custom program error|Error Code|Program log/i;
const verdict = (e: unknown): Verdict => {
  const m = String((e as Error)?.message ?? e);
  return FEE.test(m) ? 'FEE REFUSED' : SENT.test(m) ? 'program refused (fee accepted)' : 'not reached (client)';
};
async function waitFunds(kp: Keypair) {
  for (let i = 0; ; i++) {
    const b = await base.getBalance(kp.publicKey);
    if (b >= NEED) return b;
    if (i % 6 === 0) console.log(`  waiting for ${kp.publicKey.toBase58()} to hold ${NEED / LAMPORTS_PER_SOL} SOL (has ${b / LAMPORTS_PER_SOL}): faucet.solana.com`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

async function playCasual() {
  let run: RS | null = null;
  const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: [], rating: 1000 }); };
  await C.chainBeginRun('casual');
  adopt((await C.chainPickHero(0)).run);
  let fights = 0;
  for (let s = 0; s < 40 && run && (run as RS).phase !== 'won' && (run as RS).phase !== 'dead' && fights < 3; s++) {
    const r = run as RS;
    if (r.phase === 'relic') { Rn.pickRelic(r, 0); await C.chainFlush(); continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
    for (let i = 0; i < 5; i++) if (r.shop[i] && !Rn.buy(r, i)) break;
    if (C.chainQueued()) await C.chainFlush();
    adopt((await C.chainFight()).run);
    fights++;
  }
  if ((await C.chainState())?.status === 3) await C.chainFinish();
  return `${fights} fights`;
}

async function checkOwner(label: string, kp: Keypair, topUp: number, drain: boolean) {
  const out: Record<string, unknown> = { owner: kp.publicKey.toBase58() };
  console.log(`\n== ${label}`);
  await waitFunds(kp);
  for (const k of [...store.keys()]) store.delete(k);
  await C.chainConnect(() => {}, false, true, { owner: keypairOwner(kp, label), topUp, onSetup: async () => ({ storage: true }) });
  const session = C.chainInfo()!.session;
  const { PublicKey } = await import('@solana/web3.js');
  const sk = new PublicKey(session);
  if (drain) {
    // B: the key was funded by the setup; send it all back to the owner (the key pays this one Solana fee)
    const kpKey = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(store.get(`arena.chain.key.${kp.publicKey.toBase58()}`)!)));
    const bal = await base.getBalance(sk);
    if (bal > 5000) {
      const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: sk, toPubkey: kp.publicKey, lamports: bal - 5000 }));
      tx.feePayer = sk;
      tx.recentBlockhash = (await base.getLatestBlockhash('confirmed')).blockhash;
      tx.sign(kpKey);
      await base.confirmTransaction(await base.sendRawTransaction(tx.serialize()), 'confirmed');
    }
  }
  const keyBal = await base.getBalance(sk);
  out.gameKey = session;
  out.gameKeySolanaLamports = keyBal;
  if (keyBal !== 0) throw new Error(`${label}: the game key holds ${keyBal} lamports: the check needs 0`);
  const steps: [string, () => Promise<unknown>][] = [
    ['Arena (Casual run)', playCasual],
    ['Town: collect', () => T.chainFarmOps([{ op: 'collect' }])],
    ['Town: daily', () => T.chainDailyClaim()],
    ['Tower: fight storage', () => C.chainEnsureSlices()],
    ['Tower: taster climb', async () => TW.chainTowerClimb({ heroes: [(await TW.chainTower() as unknown as { heroes?: { id: string }[] }).heroes?.[0]?.id ?? 'knight'], counted: false, taster: true, supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } })],
    ['Store: buy from the bot', () => M.chainMarketOp({ op: 'buyNow', key: 'wood', max: 1, from: 'bot' })],
    ['Market: sell', () => M.chainMarketOp({ op: 'sellNow', item: 'wood' })],
    ['Duel', async () => { const v = await SO.chainDuelView(); return SO.chainDuelGo({ build: (v as unknown as { builds?: { id: string }[] }).builds?.[0]?.id ?? 'knight' }); }],
    ['Crack', () => TW.chainVaultOps([{ op: 'crack', id: 'none', rid: `zk-${Date.now()}` }])],
  ];
  const res: Record<string, string> = {};
  for (const [name, f] of steps) {
    try {
      await f();
      res[name] = 'ok';
    } catch (e) {
      res[name] = `${verdict(e)}: ${String((e as Error)?.message ?? e).slice(0, 160)}`;
    }
    console.log(`  ${name}: ${res[name]}`);
  }
  out.steps = res;
  out.gameKeySolanaLamportsAfter = await base.getBalance(sk);
  await C.chainLogout().catch(() => {});
  return out;
}

const result = {
  at: new Date().toISOString(),
  program: cfgFile.program,
  A: await checkOwner('A never-funded game key', A, 0, false),
  B: await checkOwner('B drained game key', B, 10_000_000, true),
};
const all = JSON.stringify(result);
const feeRefused = /FEE REFUSED/.test(all);
const notReached = (all.match(/not reached/g) ?? []).length;
fs.mkdirSync(new URL('../docs/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../docs/devnet-zero-key.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(`\n${feeRefused ? 'FAIL: the TEE refused a 0-SOL game key: keep sessionTopUp' : `PASS on every step that reached the chain${notReached ? ` (${notReached} step(s) not reached: check those by hand before removing the top-up)` : ': sessionTopUp can be set to 0'}`}`);
process.exit(feeRefused ? 1 : 0);
