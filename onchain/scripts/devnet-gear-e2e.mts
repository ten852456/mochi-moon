// Tower equipment and the daily Casual egg on DEVNET, as one new player gets them: the MagicBlock TEE, the real VRF
// oracle and the browser's own chain client (burner wallet). Three Casual runs with three heroes fill the Hero Book, the
// day's first 3+ win run lays an egg, a counted Tower climb (rules 3) makes the equipment account, and clearing F3 gives a
// piece whose slot the player picks (VRF); it is worn, and a second roll (upgrade) is tried when parts allow.
//   FUNDER=<keypair> KEY=<file: the player's key, made and SAVED before any SOL moves> npx tsx onchain/scripts/devnet-gear-e2e.mts
// A rerun with the same KEY goes on with the same wallet (one counted climb a day).
import fs from 'node:fs';
import { Connection, Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { pacedFetch } from './paced-fetch.mjs';

const { FUNDER, KEY } = process.env;
if (!FUNDER || !KEY) throw new Error('see the usage line');
const cfg = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
const player = fs.existsSync(KEY) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEY, 'utf8')))) : Keypair.generate();
fs.writeFileSync(KEY, JSON.stringify([...player.secretKey]));

const g = globalThis as Record<string, unknown>;
const store = new Map<string, string>([['arena.chain.burner', JSON.stringify([...player.secretKey])]]);
g.location = new URL('http://localhost/play/?chain=1&wallet=burner');
g.history = { replaceState() {} };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
g.window = globalThis;
const realFetch = globalThis.fetch, paced = pacedFetch(2);
g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain.json') ? Promise.resolve(new Response(JSON.stringify(cfg))) : String(u).startsWith(cfg.rpc) ? paced(u, o) : realFetch(u, o));

const C = await import('../../src/web/features/chain/chain');
const R = await import('../../src/web/features/chain/runChain');
R.setChainQueue(C.chainQueue);
const TC = await import('../../src/web/features/chain/townChain');
const TW = await import('../../src/web/features/chain/towerChain');
const { planPicks } = await import('../../src/web/features/shop/pickForMe');
type RS = import('../../src/sim/run').RunState;
let failed = 0;
const check = (n: string, ok: boolean, d = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ` · ${d}` : ''}`); };

const base = new Connection(cfg.rpc, { commitment: 'confirmed', fetch: paced });
const have = await base.getBalance(player.publicKey);
console.log('player', player.publicKey.toBase58(), have / 1e9, 'SOL');
if (have < 0.1e9) {
  const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(FUNDER, 'utf8'))));
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: player.publicKey, lamports: 0.2e9 - have }));
  tx.feePayer = funder.publicKey;
  const h = await base.getLatestBlockhash();
  tx.recentBlockhash = h.blockhash;
  tx.sign(funder);
  const signature = await base.sendRawTransaction(tx.serialize());
  await base.confirmTransaction({ signature, ...h }, 'confirmed');
}
await C.chainConnect();
const season = C.chainSeason()!;
check('season with Tower rules 3', C.chainGearOn(), `season ${C.chainParts()!.cfg.season}, tower v${season.tower}`);

let run: RS;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: [], rating: 1000 }) as RS; };
async function playCasual() {
  const eggs0 = (await TC.chainFarm()).eggs.length;
  const fresh = Object.keys((await TW.chainVault()).saves);
  const offer = await C.chainBeginRun('casual', 'classic');
  // an owned hero without a Save yet: three different ones make a team
  const owned = (await TC.chainFarm()).owned;
  const pick = Math.max(0, offer.choices.findIndex((h) => owned.includes(h) && !fresh.includes(h)));
  adopt((await C.chainPickHero(pick)).run);
  let fights = 0;
  while (run.phase !== 'won' && run.phase !== 'dead' && fights < 40) {
    if (run.phase === 'relic') { R.pickRelic(run, 0); await C.chainFlush(); continue; }
    if (run.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (run.phase === 'mark') { adopt((await C.chainRoll(8, run.skills.length ? 0 : -1)).run); continue; }
    planPicks(run, [], R);
    adopt((await C.chainFight()).run);
    fights++;
  }
  if ((await C.chainState())?.status === 3) await C.chainFinish();
  const f = await TC.chainFarm();
  return { hero: run.hero, wins: run.wins, fights, laid: f.eggs.slice(eggs0).map((e) => e.kind).join() };
}
let dailyEgg = false;
for (let i = 0; i < 6 && Object.keys((await TW.chainVault()).saves).length < 3; i++) {
  const first = !(await TC.chainFarm()).casualRuns;
  const r = await playCasual();
  // what this run should lay is known only while the day's quick egg has not been laid by an earlier run of this wallet
  const want = [r.wins >= 3 && !dailyEgg ? '3' : '', r.wins >= 10 ? '10' : ''].filter(Boolean).join();
  if (first || i > 0) check(`Casual run ${i + 1}: ${r.wins} wins lay "${want || 'nothing'}"`, r.laid === want, `${r.hero}, ${r.fights} fights, laid ${r.laid || 'nothing'}`);
  if (r.wins >= 3) dailyEgg = true;
}
check('the daily 3-win egg was laid once', dailyEgg);

let v = await TW.chainVault();
const hadGear = !!v.gear && v.gear.items.length + v.gear.choices.length > 0;
const team = Object.keys(v.saves).slice(0, 3);
check('three Saves in the Hero Book', team.length === 3, team.join(', '));
if ((await TW.chainTower()).left.counted > 0) {
  const c = await TW.chainTowerClimb({ heroes: team, counted: true, supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } } as never);
  const reached = c.climb.reached, drops = c.rewards.gear ?? [];
  check('counted climb on rules 3 is paid', reached >= 0, `reached F${reached}`);
  const g = (await TW.chainVault()).gear!;
  // everything the account holds after a first climb is in the result the player sees
  if (!hadGear) check('the climb result shows every piece won', drops.length === g.items.length + g.choices.length, JSON.stringify(drops.map((d) => [d.floor, 'item' in d ? `${d.item.slot} T${d.item.tier}` : 'choice' in d ? `pick T${d.tier}` : 'parts'])));
  check('the F3 gift came when F3 was cleared', hadGear || (reached >= 3) === g.choices.length > 0);
} else console.log('--   no counted climb left today');
const ga = await C.chainParts()!.game.getAccountInfo(C.chainParts()!.gearPda());
check('the equipment account is on the TEE (1,008 B)', ga?.data.length === 1008, `${ga?.data.length}`);
v = await TW.chainVault();
if (v.gear?.choices.length) {
  const t0 = Date.now();
  v = await TW.chainVaultOps([{ op: 'gearChoose', id: v.gear.choices[0].id, slot: 'weapon' }]);
  check('pick the gift\'s slot (real VRF)', v.gear!.items.some((x) => x.slot === 'weapon') && !v.gear!.choices.length, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
const w = v.gear?.items.find((x) => x.slot === 'weapon');
if (w) {
  if (!w.on) v = await TW.chainVaultOps([{ op: 'gearEquip', id: w.id, hero: team[0] }]);
  check('wear it', v.gear!.items.find((x) => x.id === w.id)?.on === team[0]);
  if ((v.ore ?? 0) >= 5) {
    const t0 = Date.now();
    v = await TW.chainVaultOps([{ op: 'gearRoll', id: w.id, keep: true, rid: `devnet-${Date.now()}` }]);
    check('reroll its special (real VRF)', v.gearRes?.kind === 'roll', `${JSON.stringify(v.gearRes)} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    v = await TW.chainVaultOps([{ op: 'gearPick', id: w.id, take: false }]);
    check('keep the old one', !v.gear!.items.find((x) => x.id === w.id)?.next);
  } else console.log(`--   reroll skipped: ore ${v.ore}`);
} else console.log('--   no piece yet: F3 was not cleared');
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
