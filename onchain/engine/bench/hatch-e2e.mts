// The Hatchery on a LOCAL validator, through the UI's own chain client (chain.ts, townChain.ts: the code the browser
// runs): one machine at first, machines 2 and 3 shown as not built (with machine 2's price), an egg refused for a
// machine not built (by the client, as by the program), machine 2 built, an egg put in it that stays on chain.
// Needs: validator with mochi-game (--features local), `node onchain/scripts/chain-setup.mjs <program>`, and the
// responder `node onchain/scripts/local-vrf.mjs` running.
//   npx tsx onchain/engine/bench/hatch-e2e.mts
// An egg comes from a Ranked run with 3+ wins (Casual: 10): the free run and tickets crafted from test resources are played until one lays it.
import fs from 'node:fs';

const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.location = new URL('http://localhost/play/?chain=1&net=local&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
Object.defineProperty(g.localStorage, 'keys', { value: () => [...store.keys()] });
g.window = globalThis;
const realFetch = globalThis.fetch;
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain-local.json')
  ? Promise.resolve(new Response(fs.readFileSync(new URL('../../../src/web/public/chain-local.json', import.meta.url))))
  : realFetch(u, o));

const { Connection, Keypair, Transaction, TransactionInstruction, PublicKey } = await import('@solana/web3.js');
const { createHash } = await import('node:crypto');
const C = await import('../../../src/web/features/chain/chain');
const R = await import('../../../src/web/features/chain/runChain');
R.setChainQueue(C.chainQueue);
const TC = await import('../../../src/web/features/chain/townChain');
const F = await import('../../../src/sim/farm');
type RS = import('../../../src/sim/run').RunState;

/** local_grant (feature "local" only): test resources for this wallet, signed by the local season's admin */
async function grant(res: [number, number, number]) {
  const cfg = JSON.parse(fs.readFileSync(new URL('../../.local-season.json', import.meta.url), 'utf8'));
  const admin = Keypair.fromSecretKey(Uint8Array.from(cfg.admin));
  const P = C.chainParts()!;
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const data = Buffer.concat([createHash('sha256').update('global:local_grant').digest().subarray(0, 8), u32(0), ...res.map(u32), Buffer.from([0, 0, 255, 1])]);
  const keys = [{ pubkey: admin.publicKey, isSigner: true, isWritable: false }, { pubkey: P.seasonPda(), isSigner: false, isWritable: false }, { pubkey: P.towerPda(), isSigner: false, isWritable: true }, { pubkey: P.profilePda(), isSigner: false, isWritable: true }];
  const conn = new Connection(cfg.rpc, 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({ programId: new PublicKey(cfg.program), keys, data }));
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(admin);
  await conn.confirmTransaction(await conn.sendRawTransaction(tx.serialize()), 'confirmed');
}

const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const msg = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);

let run: RS | null = null;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: run?.log ?? [], rating: 1000 }); };
/** a Ranked run played out like a player (buy what fits, fight, first relic / mark / last chance), then archived */
async function rankedRun(): Promise<number> {
  const offer = await C.chainBeginRun('ranked');
  if (!offer.choices.length) throw new Error('no Ranked offer');
  adopt((await C.chainPickHero(0)).run);
  for (let s = 0; s < 80 && run && run.phase !== 'won' && run.phase !== 'dead'; s++) {
    const r = run as RS;
    if (r.phase === 'relic') { R.pickRelic(r, 0); await C.chainFlush(); continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
    for (let i = 0; i < 5; i++) if (r.shop[i] && !R.buy(r, i)) break;
    adopt((await C.chainFight()).run);
  }
  const wins = run?.wins ?? 0;
  if (C.chainQueued()) await C.chainFlush();
  if ((await C.chainState())?.status === 3) await C.chainFinish();
  run = null;
  return wins;
}

try {
  const st0 = await C.chainConnect();
  check('connect: a new burner wallet set up on the local validator', st0.status === 0, `status ${st0.status}`);

  // ---------- one machine at first: 2 and 3 are not built, machine 2 shows its price ----------
  let farm = await TC.chainFarm();
  check('the Hatchery reads 1 machine (not the 3 the bytes have room for)', farm.machines.length === 1, `${farm.machines.length} machine(s)`);
  check('machine 2 is offered to build, with its price (300 wood + 200 ore)', JSON.stringify(farm.machineCost) === JSON.stringify(F.MACHINE_COST[1]), JSON.stringify(farm.machineCost));

  // ---------- an egg: Ranked runs until one lays it (3+ wins; Casual lays one only at 10 wins). The runs past the
  // day's free one take tickets, crafted from test wood and ore (4 a day) ----------
  await grant([4 * 30, 4 * 20, 0]);
  await TC.chainFarmOps([{ op: 'craft', n: 4 }]);
  await C.townSettled();
  farm = await TC.chainFarm();
  console.log(`     Ranked runs left: ${farm.runsLeft} (tickets ${farm.tickets}, free ${farm.free})`);
  let runs = 0, best = 0;
  while (!farm.eggs.length && farm.runsLeft > 0) {
    const w = await rankedRun();
    runs++;
    best = Math.max(best, w);
    farm = await TC.chainFarm();
    console.log(`     run ${runs}: ${w} wins · eggs ${farm.eggs.length} · runs left ${farm.runsLeft}`);
  }
  check('an egg from a Ranked run (3+ wins)', farm.eggs.length > 0, `${runs} run(s), best ${best} wins, eggs ${farm.eggs.map((e) => e.kind).join(',')}`);
  if (!farm.eggs.length) throw new Error('no egg: cannot test the machines');
  // the first machine may already be free or not: the test uses machine 2 (slot 1) either way
  const eggs0 = farm.eggs.length;

  // ---------- an egg for machine 2 before it is built: refused by the client (the program refuses it too) ----------
  let refusedFirst = '';
  try { await TC.chainFarmOps([{ op: 'collect' }, { op: 'incubate', egg: 0, slot: 1 }]); } catch (e) { refusedFirst = msg(e); }
  check('an egg for machine 2 (not built) is refused before sending', !!refusedFirst, refusedFirst || 'it was accepted');
  farm = await TC.chainFarm();
  check('the egg stays in the bag', farm.eggs.length === eggs0, `eggs ${farm.eggs.length}`);

  // ---------- build machine 2 with test resources ----------
  await grant([300, 200, 0]);
  farm = await TC.chainFarm();
  check('test resources granted (local_grant)', farm.res.wood >= 300 && farm.res.ore >= 200, `wood ${farm.res.wood}, ore ${farm.res.ore}`);
  const wood0 = farm.res.wood, ore0 = farm.res.ore;
  await TC.chainFarmOps([{ op: 'buildMachine' }]);
  await C.townSettled();
  farm = await TC.chainFarm();
  check('machine 2 built on chain (2 machines, paid 300 wood + 200 ore)', farm.machines.length === 2 && wood0 - farm.res.wood === 300 && ore0 - farm.res.ore === 200, `${farm.machines.length} machines, wood ${wood0} → ${farm.res.wood}, ore ${ore0} → ${farm.res.ore}`);
  check('machine 3 is now the one offered, with its price', JSON.stringify(farm.machineCost) === JSON.stringify(F.MACHINE_COST[2]), JSON.stringify(farm.machineCost));

  // ---------- the egg into machine 2: it stays there ----------
  const kind = farm.eggs[0].kind;
  await TC.chainFarmOps([{ op: 'collect' }, { op: 'incubate', egg: 0, slot: 1 }]);
  await C.townSettled();
  farm = await TC.chainFarm();
  check('the egg is in machine 2 on chain (not back in the bag)', farm.machines[1]?.kind === kind && farm.eggs.length === eggs0 - 1, `machine 2: ${JSON.stringify(farm.machines[1])}, eggs ${farm.eggs.length}`);
} catch (e) {
  check('hatch flow', false, msg(e));
}
const bad = checks.filter((x) => !x[1]);
console.log(`\nHATCH ${checks.length - bad.length}/${checks.length}`);
process.exit(bad.length ? 1 : 0);
