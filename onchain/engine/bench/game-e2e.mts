// The whole game loop on a LOCAL validator, through the UI's own chain client (chain.ts, townChain.ts, towerChain.ts,
// marketChain.ts: the code the browser runs), with edge cases. Browser APIs are stubbed as in client-e2e.mts.
// Needs: validator with mochi-game (--features local), `node onchain/scripts/chain-setup.mjs <program>`, and the
// responder `node onchain/scripts/local-vrf.mjs` already running (this script does not start one).
//   npx tsx onchain/engine/bench/game-e2e.mts
// Covers: Casual (free, unlimited, no ticket needed, drop to switch to Ranked), Ranked (the day's free run, refused with
// no ticket, a paid offer cannot be dropped), a full run with fights replayed by the TS sim, finish_run rewards, the
// Hero Book, the Seal tray / store ops, crafting, the Tower (practice and a counted climb), the Moon Market
// (list / cancel, bad prices), stale or repeated calls, and the guided first run (begin_guided, the training fight).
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
/** local_grant (feature "local" only): test resources for this wallet, signed by the local season's admin */
async function grant(stardust: number, res: [number, number, number], moon: number, seal?: { line: number; grade: number; roll: number }) {
  const cfg = JSON.parse(fs.readFileSync(new URL('../../.local-season.json', import.meta.url), 'utf8'));
  const admin = Keypair.fromSecretKey(Uint8Array.from(cfg.admin));
  const P = C.chainParts()!;
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const data = Buffer.concat([createHash('sha256').update('global:local_grant').digest().subarray(0, 8), u32(stardust), ...res.map(u32), Buffer.from([moon, seal?.line ?? 0, seal?.grade ?? 255, seal?.roll ?? 1])]);
  const keys = [{ pubkey: admin.publicKey, isSigner: true, isWritable: false }, { pubkey: P.seasonPda(), isSigner: false, isWritable: false }, { pubkey: P.towerPda(), isSigner: false, isWritable: true }, { pubkey: P.profilePda(), isSigner: false, isWritable: true }];
  const conn = new Connection(cfg.rpc, 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({ programId: new PublicKey(cfg.program), keys, data }));
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(admin);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, 'confirmed');
}
/** local_save (feature "local" only): a hero's Save from a given build, so the counted climb clears floors */
async function localSave(build: Uint8Array) {
  const cfg = JSON.parse(fs.readFileSync(new URL('../../.local-season.json', import.meta.url), 'utf8'));
  const admin = Keypair.fromSecretKey(Uint8Array.from(cfg.admin));
  const P = C.chainParts()!;
  const len = Buffer.alloc(4);
  len.writeUInt32LE(build.length);
  const data = Buffer.concat([createHash('sha256').update('global:local_save').digest().subarray(0, 8), len, Buffer.from(build)]);
  const keys = [{ pubkey: admin.publicKey, isSigner: true, isWritable: false }, { pubkey: P.seasonPda(), isSigner: false, isWritable: false }, { pubkey: P.towerPda(), isSigner: false, isWritable: true }, { pubkey: P.profilePda(), isSigner: false, isWritable: true }];
  const conn = new Connection(cfg.rpc, 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({ programId: new PublicKey(cfg.program), keys, data }));
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(admin);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, 'confirmed');
}
/** local_kit / local_gear_grant (feature "local" only): a Kit from before equipment; a test piece and parts */
async function localAdmin(name: string, data: number[], accs: 'tower' | 'gear') {
  const cfg = JSON.parse(fs.readFileSync(new URL('../../.local-season.json', import.meta.url), 'utf8'));
  const admin = Keypair.fromSecretKey(Uint8Array.from(cfg.admin));
  const P = C.chainParts()!;
  const w = (pubkey: InstanceType<typeof PublicKey>) => ({ pubkey, isSigner: false, isWritable: true });
  const keys = [{ pubkey: admin.publicKey, isSigner: true, isWritable: false }, { pubkey: P.seasonPda(), isSigner: false, isWritable: false }, ...(accs === 'gear' ? [w(P.gearPda())] : [w(P.towerPda()), w(P.profilePda())])];
  const conn = new Connection(cfg.rpc, 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({ programId: new PublicKey(cfg.program), keys, data: Buffer.concat([createHash('sha256').update('global:' + name).digest().subarray(0, 8), Buffer.from(data)]) }));
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(admin);
  const r = await conn.confirmTransaction(await conn.sendRawTransaction(tx.serialize()), 'confirmed');
  if (r.value.err) throw new Error(`${name}: ${JSON.stringify(r.value.err)}`);
}
/** a Build as the engine's 93 bytes (chain.ts buildOf reads them back): hero, n, relics[3], 8 × 11-byte skills */
async function buildBytes(b: import('../../../src/sim/types').Build): Promise<Uint8Array> {
  const { HEROES } = await import('../../../src/sim/heroes');
  const { SKILL_LIST, VARIANTS } = await import('../../../src/sim/skills');
  const { MARKS } = await import('../../../src/sim/run');
  const { BONUS_KINDS } = await import('../../../src/sim/links');
  const { RELICS } = await import('../../../src/sim/relics');
  const { LINES } = await import('../../../src/sim/types');
  const out = new Uint8Array(93);
  const skills = b.skills.slice(0, 8);
  out[0] = HEROES.findIndex((h) => h.id === b.hero);
  out[1] = skills.length;
  const rel = (b.relics ?? []).map((r) => RELICS.findIndex((x) => x.id === r));
  for (let i = 0; i < 3; i++) out[2 + i] = rel[i] ?? 255;
  skills.forEach((k, i) => {
    const o = 5 + 11 * i;
    out[o] = SKILL_LIST.findIndex((x) => x.id === k.id);
    out[o + 1] = VARIANTS.indexOf(k.v);
    out[o + 2] = k.mark ? MARKS.indexOf(k.mark) + 1 : 0;
    out[o + 3] = k.star ?? 0;
    const bs = (k.bonus ?? []).slice(0, 3);
    out[o + 4] = bs.length;
    bs.forEach((x, j) => {
      out[o + 5 + 2 * j] = x.t.startsWith('line:') ? 200 + LINES.indexOf(x.t.slice(5) as never) : SKILL_LIST.findIndex((s) => s.id === x.t);
      out[o + 6 + 2 * j] = BONUS_KINDS.indexOf(x.e);
    });
  });
  return out;
}
const C = await import('../../../src/web/features/chain/chain');
const { gameErrorOf } = await import('../../../src/web/features/chain/chainErrors');
const R = await import('../../../src/web/features/chain/runChain');
// the run's deterministic actions go to the chain queue as in the browser (ui.ts wires it in chain mode since 184aa50)
R.setChainQueue(C.chainQueue);
const TC = await import('../../../src/web/features/chain/townChain');
const TW = await import('../../../src/web/features/chain/towerChain');
const MK = await import('../../../src/web/features/chain/marketChain');
const CB = await import('../../../src/web/features/chain/boardChain');
const { simulate } = await import('../../../src/sim/combat');
const { eventFightOpts, eventFor } = await import('../../../src/sim/events');
const { dayOf } = await import('../../../src/shared/vault');
type RS = import('../../../src/sim/run').RunState;

const checks: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push([n, ok, d]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); };
const msg = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 160);
/** a step that must fail on chain (or in the client) */
async function refused(n: string, f: () => Promise<unknown>, want?: RegExp) {
  try {
    await f();
    check(n, false, 'it went through');
  } catch (e) {
    // the client shows the player a translated message and keeps the program's own text as `raw` (chain.ts friendlier):
    // the expected error is matched against both
    const raw = String((e as { raw?: string })?.raw ?? '');
    // the program's error by name, whether the client got its log ("Error Code: X") or only its number ("Custom":60xx)
    const name = gameErrorOf(raw) ?? gameErrorOf(msg(e)) ?? '';
    check(n, !want || want.test(msg(e)) || want.test(raw) || want.test(name), msg(e) + (raw ? ` [${name || raw.slice(0, 60)}]` : ''));
  }
}
async function step(n: string, f: () => Promise<string | void>) {
  try {
    const d = await f();
    check(n, true, d || '');
  } catch (e) {
    check(n, false, msg(e));
  }
}
let run: RS | null = null;
const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: run?.log ?? [], rating: 1000 }); };

/** play the run in progress to its end like a player would (buy, fight, pick relics, rolls); fights replay in TS */
async function playOut(maxSteps = 80, concedeAt = 99) {
  let fights = 0, ok = 0;
  for (let s = 0; s < maxSteps && run && run.phase !== 'won' && run.phase !== 'dead'; s++) {
    const r = run as RS;
    if (r.day >= concedeAt) { R.concede(r); break; }
    if (r.phase === 'relic') { R.pickRelic(r, 0); await C.chainFlush(); continue; }
    if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
    if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
    for (let i = 0; i < 5; i++) if (r.shop[i] && !R.buy(r, i)) break;
    const build = R.toBuild(run!);
    const day = run!.day;
    const f = await C.chainFight();
    fights++;
    // the chain's own fight builds carry the run's rules (Moon Sprint) and its Daily Event holds for both sides
    if ((simulate(f.build, f.opp, f.seed, day, eventFightOpts(f.event, f.build, f.opp)).winner === 0) === f.won && JSON.stringify(f.build.skills) === JSON.stringify(build.skills)) ok++;
    adopt(f.run);
  }
  return { fights, ok };
}
async function finish(name?: string) {
  // a fight that ends the run archives it itself; finish_run is for a concede (status ENDED once the queue is sent)
  if (C.chainQueued()) await C.chainFlush();
  const st = await C.chainState();
  if (st?.status === 3) await C.chainFinish(name);
}

if (process.env.BUY) {
  // the second wallet: buy the listing given in BUY ("id price"), after earning stardust with a Casual run
  const [id, price] = process.env.BUY.split(' ');
  try {
    await C.chainConnect();
    await refused('buyer: not enough stardust (a new wallet has none)', () => MK.chainMarketOp({ op: 'buyNow', id, max: Number(price) } as never), /NotEnough|6029|0x/);
    await grant(100, [0, 0, 0], 0);
    const sd = (await TC.chainFarm()).stardust;
    await refused('buyer: a max price under the listing is refused (the offer changed)', () => MK.chainMarketOp({ op: 'buyNow', id, max: Number(price) - 1 } as never), /changed/);
    await step('buyer: buy the listing', async () => { const o = await MK.chainMarketOp({ op: 'buyNow', id, max: Number(price) } as never); return `stardust ${sd} → ${o.vault.stardust}, seals ${o.vault.seals.length}`; });
    await refused('buyer: buy the same listing again (gone)', () => MK.chainMarketOp({ op: 'buyNow', id, max: Number(price) } as never), /ListingGone|changed/);
  } catch (e) {
    check('buyer flow', false, msg(e));
  }
  const bad = checks.filter((x) => !x[1]);
  console.log(`BUYER ${checks.length - bad.length}/${checks.length}`);
  process.exit(bad.length ? 1 : 0);
}

try {
  // ---------------- connect + town ----------------
  const st0 = await C.chainConnect();
  check('connect: burner wallet, Player + secret + Builds + Profile + Tower made', st0.status === 0, `status ${st0.status}`);
  // player cost: the Tower's fight storage is not made at setup (only before the first counted climb)
  const sliceInfo = async () => { const P0 = C.chainParts()!; return new Connection(P0.cfg.rpc, 'confirmed').getMultipleAccountsInfo([0, 1, 2].map((i) => P0.slicePda(i))); };
  const sl0 = await sliceInfo();
  const setupCost = C.chainLastSetupCost();
  check('player cost: no Tower fight storage at setup (made before the first counted climb)', sl0.every((x) => !x), `slices ${sl0.filter(Boolean).length}/3${setupCost ? `, setup priced ${(setupCost.total / 1e9).toFixed(4)} SOL` : ', wallet set up before'}`);
  let farm = await TC.chainFarm();
  check('town reads from chain (Profile)', farm.stored === true && typeof farm.runsLeft === 'number', `runsLeft ${farm.runsLeft}, stardust ${farm.stardust}, usable ${farm.usable.length}`);
  const ranked0 = farm.runsLeft;

  // ---------------- Casual: free, from usable heroes ----------------
  const cas = await C.chainBeginRun('casual');
  farm = await TC.chainFarm();
  check('Casual start is free (no ticket spent)', farm.runsLeft === ranked0, `runsLeft ${ranked0} → ${farm.runsLeft}`);
  check('Casual counts in the town (casualRuns)', farm.casualRuns === 1, `casualRuns ${farm.casualRuns}`);
  check('Casual offer: from owned / rotation heroes only', cas.mode === 'casual' && cas.choices.length > 0 && cas.choices.every((h) => farm.usable.includes(h)), `${cas.choices.join(', ')} of ${farm.usable.join(', ')}`);
  check('Casual offer: day-1 shop of each offered hero', cas.choices.every((h) => (cas.preview[h] ?? []).filter(Boolean).length === 5));

  // ---------------- switch to Ranked: drop the free offer, pay the day's free run ----------------
  const rk = await C.chainBeginRun('ranked');
  farm = await TC.chainFarm();
  check('Ranked after a Casual offer: the Casual offer is dropped, Ranked drawn', rk.mode === 'ranked' && rk.choices.length === 3, rk.choices.join(', '));
  check('Ranked costs one run (the day\'s free one)', farm.runsLeft === ranked0 - 1, `runsLeft ${ranked0} → ${farm.runsLeft}`);
  const again = await C.chainBeginRun('casual');
  check('a paid Ranked offer is kept (asking for Casual returns it, no new draw)', again.mode === 'ranked' && again.choices.join() === rk.choices.join());
  const P = C.chainParts()!;
  const S4 = Uint8Array.from(P.u32(P.cfg.season));
  const playerPda = P.pda([P.enc('player'), S4, P.owner.toBytes()]), secretPda = P.pda([P.enc('secret'), S4, P.owner.toBytes()]);
  const ssPda = P.pda([P.enc('season_secret'), S4]);
  const keysP = () => [P.Rd(P.session.publicKey, true), P.W(playerPda), P.W(secretPda), P.Rd(P.seasonPda())];
  await refused('drop_pick of a paid Ranked offer is refused', () => P.sendSession([P.ix('drop_pick', [], keysP())]));

  // ---------------- Ranked run ----------------
  // a hero this wallet does not own when one is offered: its run goes to the Hero Book as a pending build (book_run),
  // so the store's "not owned" refusal below always has its case
  const ownedNow = (await TC.chainFarm()).owned;
  const pick1 = Math.max(0, rk.choices.findIndex((h) => !ownedNow.includes(h)));
  const picked = await C.chainPickHero(pick1);
  adopt(picked.run);
  check('hero pick starts the Ranked run', run!.hero === rk.choices[pick1] && run!.day === 1 && run!.phase === 'shop', `${run!.hero}${picked.shiny ? ' (moonlit!)' : ''}`);
  await refused('a second pick on a started run is refused', () => C.chainPickHero(pick1 === 1 ? 0 : 1));
  await refused('begin_run during a run is refused', () => P.sendSession([P.ix('begin_run', [], [P.W(P.session.publicKey, true), P.W(playerPda), P.W(secretPda), P.Rd(ssPda), P.Rd(P.seasonPda()), P.Rd(P.runsOf(P.cfg.season, 0)), P.W(P.profilePda()), ...P.vrfTail()])]));
  const before = (await TC.chainFarm()).stardust;
  const t0 = Date.now();
  const r1 = await playOut();
  check('Ranked run played to its end: every fight replays the same in the TS sim', r1.fights > 0 && r1.ok === r1.fights, `${r1.fights} fights, ${run!.wins} wins, ${run!.losses} losses, phase ${run!.phase}, ${Math.round((Date.now() - t0) / 1000)} s`);
  const wins1 = run!.wins, losses1 = run!.losses;
  // ---------------- post-round disclosure: nothing of this run is public before finish_run ----------------
  const me = C.chainParts()!.owner.toBase58();
  const lb0 = await CB.chainLeaderboard();
  check('disclosure: the ended (not finished) run is NOT on the public board', !lb0.entries.some((e) => e.me), `${lb0.entries.length} rows`);
  // ---------------- replay = the last fight only, while the run lasts (from the private Player) ----------------
  const lf = await C.chainReadLastFight();
  check('last-fight replay: read back from the Player while the run lasts (as after a reload), same result in the TS sim', !!lf && lf.day > 0 && (simulate(lf.build, lf.opp, lf.seed, lf.day, eventFightOpts(lf.event, lf.build, lf.opp)).winner === 0) === lf.won, lf ? `day ${lf.day}, ${lf.won ? 'won' : lf.draw ? 'draw' : 'lost'}` : 'none');
  // the board name is the wallet's claimed name#TAG (claim_name, 2026-12-08): finish_run copies it to the board row
  const nm = await C.chainClaimName(`e2e ${Math.random().toString(36).slice(2, 6)} ไทย`);
  const final1 = R.toBuild(run!);
  await finish(nm);
  const fin = await C.chainState();
  check('finish_run archives the run (status idle)', fin?.status === 0);
  check('no lasting replay: the last fight is gone once the run is finished', (await C.chainReadLastFight()) === null);
  // ---------------- after finish_run: the live public board, Scout ----------------
  const lb = await CB.chainLeaderboard();
  const myRow = lb.entries.find((e) => e.me);
  // every finished Ranked run enters the board, as off chain (lib.rs run_score: wins, then fewer losses, then the
  // earlier end day)
  const scored1 = true;
  check('live public board: the board score is the server order (wins, losses, end day)', !!myRow && myRow.score === wins1 * 10_000 + (100 - losses1) * 100 + (100 - run!.day), `${myRow?.score} for ${wins1}-${losses1} day ${run!.day}`);
  check('live public board: this Ranked run with its name, wins and losses', !!myRow && myRow.name === nm && myRow.wins === wins1 && myRow.losses === losses1, `rank ${myRow?.rank}, ${myRow?.name}, ${myRow?.wins}-${myRow?.losses} (${me.slice(0, 6)})`);
  const ids = (b?: { hero: string; skills: { id: string; v?: string }[]; relics?: string[] }) => JSON.stringify(b ? [b.hero, b.skills.map((k) => [k.id, k.v ?? '']), b.relics ?? []] : null);
  if (scored1) check('live public board: the run final build is disclosed exactly', ids(myRow?.build) === ids(final1), `${myRow?.build?.skills.map((k) => k.id).join(',')} vs ${final1.skills.map((k) => k.id).join(',')}`);
  const sc = await CB.chainScout(1);
  check('Scout on chain: alone in the season, the next opponent is an AI (my own runs are never met)', sc === null, JSON.stringify(sc));
  await refused('finish_run on an archived run is refused', () => C.chainFinish());
  await refused('a fight with no run is refused', () => C.chainFight());
  farm = await TC.chainFarm();
  check('Ranked rewards paid into the town (stardust)', farm.stardust > before, `${before} → ${farm.stardust}`);
  const prof1 = await C.chainProfile();
  check('Ranked run counts on the leaderboard (best score)', !!prof1 && (scored1 ? prof1.bestScore > 0 : prof1.bestScore === 0), `best ${prof1?.bestScore}`);
  let vault = await TW.chainVault();
  check('Hero Book: the run\'s build is waiting (pending) or saved', Object.keys(vault.pending).length + Object.keys(vault.saves).length > 0, `pending ${Object.keys(vault.pending).join(',')} saves ${Object.keys(vault.saves).join(',')}`);
  check('line rank grew from the run', Object.values(vault.lineRank).some((n) => n > 0), JSON.stringify(vault.lineRank));
  // owner 2026-12-03: a 3+ win run's Seal goes straight into the stash, free (the tray only holds it when the stash is full)
  check(`Seal ${wins1 >= 3 ? 'straight into the stash, free (3+ wins)' : 'none (under 3 wins)'}`, wins1 >= 3 ? vault.seals.length > 0 && vault.tray.length === 0 : vault.seals.length === 0 && vault.tray.length === 0, `stash ${vault.seals.length}, tray ${vault.tray.length}, mail ${vault.mail.length}`);

  // ---------------- no ticket left: Ranked refused, Casual still works (the reported UI bug) ----------------
  farm = await TC.chainFarm();
  // a Ranked run with 7+ wins gives its ticket back (farm.ts runEnded): spend what is left on Ranked runs conceded on
  // day 1 (0 wins: no ticket back), so the no-ticket case always runs
  for (let k = 0; k < 4 && farm.runsLeft > 0; k++) {
    await C.chainBeginRun('ranked');
    adopt((await C.chainPickHero(0)).run);
    R.concede(run!);
    await C.chainFinish();
    farm = await TC.chainFarm();
  }
  check('(setup) no run left: the free run and any ticket back spent', farm.runsLeft === 0, `runsLeft ${farm.runsLeft}`);
  await refused('no ticket: Ranked start is refused (NoRuns)', () => C.chainBeginRun('ranked'), /NoRuns|0x17|custom program error/i);
  const stNo = await C.chainState();
  check('the refused Ranked start leaves the player idle (nothing stuck)', stNo?.status === 0, `status ${stNo?.status}`);
  const cas2 = await C.chainBeginRun('casual');
  check('no ticket: Casual still starts', cas2.mode === 'casual' && cas2.choices.length > 0, cas2.choices.join(', '));
  adopt((await C.chainPickHero(0)).run);
  const bestBefore = (await C.chainProfile())!.bestScore;
  const sdBefore = (await TC.chainFarm()).stardust;
  const eggs0 = (await TC.chainFarm()).eggs.length;
  const r2 = await playOut(80);
  await finish();
  const farm2 = await TC.chainFarm();
  check('Casual run plays and finishes', (await C.chainState())?.status === 0 && r2.ok === r2.fights, `${r2.fights} fights, ${run!.wins} wins`);
  // the day's first Casual run with 3+ wins lays a 3-win egg (farm.ts runEnded), a 10-win one the 10-win egg too
  const laid = farm2.eggs.slice(eggs0).map((e) => e.kind).join();
  check('Casual: the first 3+ win run of the day lays a 3-win egg', laid === (run!.wins >= 10 ? '3,10' : run!.wins >= 3 ? '3' : ''), `${run!.wins} wins, laid ${laid || 'none'}`);
  check('Casual pays stardust (half rate)', farm2.stardust > sdBefore, `${sdBefore} → ${farm2.stardust}`);
  check('Casual never touches the leaderboard', (await C.chainProfile())!.bestScore === bestBefore, `best ${bestBefore}`);
  // a quick casual concede on day 1 (edge: ends with 0 wins); a hero not owned when offered (a pending Hero Book build)
  const cas3 = await C.chainBeginRun('casual');
  const owned3 = (await TC.chainFarm()).owned;
  adopt((await C.chainPickHero(Math.max(0, cas3.choices.findIndex((h) => !owned3.includes(h))))).run);
  R.concede(run!);
  await step('Casual concede on day 1 then finish (0 wins)', async () => { await C.chainFinish(); const st = await C.chainState(); if (st?.status !== 0) throw new Error(`status ${st?.status}`); return 'idle'; });

  // ---------------- Moon Sprint, the Daily Event (Casual runs), the Moon Gift ----------------
  const today = eventFor(dayOf(Date.now()));
  check('Ranked runs play under no Daily Event', !lf || lf.event === null, lf?.event ? JSON.stringify(lf.event) : 'none');
  const sp = await C.chainBeginRun('casual', 'sprint');
  check('Moon Sprint: begin_sprint draws a Casual offer with the Sprint rules', sp.mode === 'casual' && sp.rules === 'sprint' && sp.choices.length > 0, `${sp.rules}: ${sp.choices.join(', ')}`);
  adopt((await C.chainPickHero(0)).run);
  check('Moon Sprint: the run starts with the Sprint rules (8 HP, 9 gold, day-1 relic)', run!.rules === 'sprint' && run!.hp === 8 && run!.gold === 9 && run!.phase === 'relic', `hp ${run!.hp}, gold ${run!.gold}, phase ${run!.phase}`);
  check("Casual run plays under today's Daily Event (fixed at begin)", !!run!.event && run!.event.kind === today.kind && run!.event.hero === today.hero && run!.event.line === today.line, `${run!.event?.kind ?? 'none'} vs today ${today.kind}`);
  const sdSprint = (await TC.chainFarm()).stardust;
  const rs = await playOut(40);
  const sprintWins = run!.wins;
  await finish();
  check('Moon Sprint: played to its end, every fight (Sprint builds, the event) replays the same in the TS sim', rs.fights > 0 && rs.ok === rs.fights && sprintWins <= 5, `${rs.fights} fights, ${sprintWins} wins, phase ${run!.phase}`);
  const sdAfter = (await TC.chainFarm()).stardust;
  check('Moon Sprint pays from its own table', sdAfter >= sdSprint, `${sdSprint} → ${sdAfter}`);
  const cl = await C.chainBeginRun('casual', 'classic');
  check('a Casual offer of the other rules is dropped and drawn again (Sprint → Classic)', cl.rules === 'classic' && cl.mode === 'casual', cl.rules);
  await P.sendSession([P.ix('drop_pick', [], keysP())]);
  // ---------------- shop Undo and Pick for me in chain mode (queued, unsent actions) ----------------
  {
    const PF = await import('../../../src/web/features/shop/pickForMe');
    const U = await import('../../../src/web/features/shop/undo');
    U.setUndoQueue({ mark: C.chainQueued, trim: C.chainQueueTrim });
    const cu = await C.chainBeginRun('casual', 'classic');
    adopt((await C.chainPickHero(0)).run);
    if (run!.phase === 'relic') { R.pickRelic(run!, 0); await C.chainFlush(); }
    const shopState = (r: RS) => JSON.stringify([r.gold, r.skills.map((k) => [k.id, k.v]), r.shop.map((o) => o?.id ?? null), r.slots]);
    const i0 = run!.shop.findIndex((o) => !!o && R.priceOf(o) <= run!.gold);
    const look0 = shopState(run!);
    const q0 = C.chainQueued();
    // the same calls ui.ts makes: snapshot, buy (queued), offer the undo, take it
    const before = U.snapshot(run!);
    R.buy(run!, i0);
    const q1 = C.chainQueued();
    // the undo toast's DOM, stubbed only around these calls (Node has none; nothing else may see a fake window)
    const G = globalThis as Record<string, unknown>;
    const withDom = <T,>(f: () => T): T => {
      G.document = { createElement: () => ({ setAttribute() {}, style: { setProperty() {} }, classList: { remove() {}, add() {}, contains: () => false, toggle() {} }, querySelector: () => ({ addEventListener() {} }), innerHTML: '', offsetWidth: 0 }), body: { appendChild() {} } };
      G.window = { setTimeout, clearTimeout };
      try { return f(); } finally { delete G.document; delete G.window; }
    };
    withDom(() => U.offerUndo(before, run!, 'bought', () => {}));
    const back = withDom(() => U.takeUndo(run!));
    check('chain shop Undo: the buy is taken back with its queued action (unsent)', !!back && shopState(back) === look0 && C.chainQueued() === q0 && q1 === q0 + 1, `queue ${q0} → ${q1} → ${C.chainQueued()}`);
    run = Object.assign(back!, { log: run!.log, rating: 1000 });
    const plan = PF.planPicks(run!, [], R);
    run = Object.assign(plan.run, { log: run!.log, rating: 1000 });
    const qPick = C.chainQueued();
    await C.chainFlush();
    const onChain = (await C.chainState())!.run!;
    const chainRun = C.runOf(onChain, 'ui');
    check('chain Pick for me: its buys and moves are queued and the chain agrees with the browser', plan.steps.length > 0 && shopState(chainRun) === shopState(run!), `${plan.steps.length} picks, ${qPick} actions, gold ${run!.gold}`);
    // an undo after the actions were sent is refused (the queue no longer matches)
    const b2 = U.snapshot(run!);
    const sellAt = run!.skills.length - 1;
    R.sell(run!, sellAt);
    withDom(() => U.offerUndo(b2, run!, 'sold', () => {}));
    await C.chainFlush();
    check('chain shop Undo after the action was sent is refused', withDom(() => U.takeUndo(run!)) === null);
    R.concede(run!);
    await C.chainFinish();
    check('(setup) the Undo / Pick for me run was a Casual Classic one', cu.mode === 'casual' && cu.rules === 'classic');
  }
  const g0 = await TC.chainDaily();
  if (!g0.claimed) {
    const sd0 = (await TC.chainFarm()).stardust;
    const g1 = await TC.chainDailyClaim();
    check('Moon Gift: today\'s gift claimed on chain, the track moves one step', g1.claimed && g1.n === g0.n + 1 && Object.keys(g1.got).length > 0, `step ${g0.step + 1} paid ${JSON.stringify(g1.got)}`);
    check('Moon Gift: its stardust lands in the Profile', (g1.got.stardust ?? 0) === (await TC.chainFarm()).stardust - sd0);
  }
  await refused('Moon Gift: a second claim the same day is refused', () => TC.chainDailyClaim(), /409|BadTime/);

  // ---------------- account store ----------------
  vault = await TW.chainVault();
  const owned = (await TC.chainFarm()).owned;
  const pend = Object.keys(vault.pending);
  const notMine = pend.find((h) => !owned.includes(h));
  if (notMine) await refused(`Hero Book: a rotation hero's build cannot be kept (${notMine} not owned)`, () => TW.chainVaultOps([{ op: 'keepSave', hero: notMine }]), /NotOwner/);
  if (notMine) await step('Hero Book: drop a pending build', async () => { vault = await TW.chainVaultOps([{ op: 'dropPending', hero: notMine }]); return `pending ${Object.keys(vault.pending).join(',') || '-'}`; });
  // fill the Hero Book to 3 Saves with quick Casual runs on owned heroes (a Tower team is 3 different heroes)
  for (let k = 0; k < 8 && Object.keys(vault.saves).length < 3; k++) {
    const b = await C.chainBeginRun('casual');
    const i = b.choices.findIndex((h) => owned.includes(h) && !vault.saves[h]);
    if (i < 0) { await P.sendSession([P.ix('drop_pick', [], keysP())]); continue; }
    adopt((await C.chainPickHero(i)).run);
    await playOut(80, 3);
    await finish();
    vault = await TW.chainVault();
    const p = Object.keys(vault.pending).find((h) => owned.includes(h));
    if (p) vault = await TW.chainVaultOps([{ op: 'keepSave', hero: p }]);
  }
  check('Hero Book: 3 Saves from owned heroes (first run saves, later ones wait to be kept)', Object.keys(vault.saves).length >= 3, `saves ${Object.keys(vault.saves).join(', ')}`);
  await refused('Hero Book: keep a build that is not pending', () => TW.chainVaultOps([{ op: 'keepSave', hero: 'nobody' } as never]));
  vault = await TW.chainVault();
  const offer = vault.tray[0] ?? vault.mail[0];
  if (offer) {
    const op = vault.tray[0] ? 'claim' : 'takeMail';
    await step(`Seal: ${op} the offer`, async () => { vault = await TW.chainVaultOps([{ op, id: offer.id } as never]); return `${vault.seals.length} seals`; });
  }
  await refused('Seal: claim an id that does not exist (all-or-nothing)', () => TW.chainVaultOps([{ op: 'claim', id: '999' }]));
  vault = await TW.chainVault();
  // no Seal from the run (under 3 wins, no offer): a test Seal (local_grant), so the Seal ops and the worn Seal of the
  // counted climb always run
  await step('(setup) a Seal for the Seal ops: the run\'s, or a test Seal (local_grant, C dodge)', async () => {
    if (vault.seals.length) return `the run's: ${vault.seals.length} seals`;
    await grant(0, [0, 0, 0], 0, { line: 1, grade: 1, roll: 8 });
    vault = await TW.chainVault();
    if (!vault.seals.length) throw new Error('no Seal after local_grant');
    return `granted: ${vault.seals.length} seals`;
  });
  const seal = vault.seals[0];
  const hero = Object.keys(vault.saves)[0] ?? 'nimbus';
  if (seal) {
    await step('Seal: equip on a hero', async () => { vault = await TW.chainVaultOps([{ op: 'equip', id: seal.id, hero }]); return `on ${vault.seals.find((s) => s.id === seal.id)?.on}`; });
    await step('Seal: unequip', async () => { vault = await TW.chainVaultOps([{ op: 'unequip', id: seal.id }]); return `on ${vault.seals.find((s) => s.id === seal.id)?.on ?? '-'}`; });
    await refused('Seal: merge needs 3 different Seals', () => TW.chainVaultOps([{ op: 'merge', ids: [seal.id, seal.id, seal.id] }]));
  } else check('Seal ops (skipped: no Seal earned this time)', true);
  await refused('store: a batch over the op limit is refused (BatchSize)', () => P.sendSession([P.ix('store_act', [...TW.le32(129), ...new Array(129).fill(1)], [P.Rd(P.session.publicKey, true), P.W(P.towerPda()), P.W(P.profilePda())])]), /BatchSize|6003/);
  await step('crafting (Ration) from town resources, or a clean refusal', async () => {
    try { const c = await TW.chainTowerCraft('ration' as never); return `ok, crafts left ${c.left.crafts}`; } catch (e) { if (/NotEnough|0x17/i.test(msg(e)) || /custom program error/.test(msg(e))) return `refused cleanly: ${msg(e).slice(0, 60)}`; throw e; }
  });

  // ---------------- Tower ----------------
  const tv = await TW.chainTower();
  check('Tower view reads (floors, board, counted climbs left)', tv.floors.length > 0, `${tv.floors.length} floors, counted ${tv.left.counted}, practice ${tv.left.practice}`);
  vault = await TW.chainVault();
  const saved = Object.keys(vault.saves).slice(0, 3);
  const none = { supplyRule: 'none' as const, supplies: { ration: 0, spareHeart: 0 } };
  const three = ['knight', 'pyro', 'chrono'];
  await refused('Tower: a team of 1 is refused', () => TW.chainTowerClimb({ heroes: [hero], counted: false, ...none }), /3 different/);
  await step('Tower taster (bot builds, 1 floor)', async () => { const c = await TW.chainTowerClimb({ heroes: three, counted: true, taster: true, ...none }); return `floors ${c.climb.floors.length}`; });
  await refused('Tower taster a second time', () => TW.chainTowerClimb({ heroes: three, counted: true, taster: true, ...none }), /taster/);
  if (saved.length === 3) {
    await step('Tower practice with 3 Saves (worn gear)', async () => { const c = await TW.chainTowerClimb({ heroes: saved, counted: false, ...none }); return `reached ${c.climb.floors.length}`; });
    await refused('Tower: a hero without a Save cannot climb', () => TW.chainTowerClimb({ heroes: [saved[0], saved[1], three.find((h) => !saved.includes(h))!], counted: false, ...none }), /Save/);
    if (seal) await step('Seal worn for the counted climb', async () => { vault = await TW.chainVaultOps([{ op: 'equip', id: seal.id, hero: saved[0] }]); return `on ${saved[0]}`; });
    if (tv.left.counted > 0) {
      // an Arena run's Save is a day-1 build that falls on F1: strong Saves (day-9 bot builds, as the taster's) so
      // the counted climb clears floors and pays them (local only: local_save)
      const { aiBuild } = await import('../../../src/sim/bot');
      const { hashSeed } = await import('../../../src/sim/rng');
      const { HEROES_BY_ID } = await import('../../../src/sim/heroes');
      let same = true;
      for (const h of saved) {
        const line = HEROES_BY_ID[h].line;
        const b = aiBuild(h, 9, [line, line === 'hit' ? 'gold' : 'hit'], hashSeed('e2e-save', h), 'normal');
        const bytes = await buildBytes(b);
        const back = C.buildOf(bytes);
        const sig = (x: typeof b) => [x.hero, ...x.skills.slice(0, 8).map((k) => `${k.id}:${k.v}:${k.mark ?? ''}:${k.star ?? 0}:${(k.bonus ?? []).map((y) => y.t + y.e).join()}`), ...(x.relics ?? [])].join('|');
        same &&= sig(back) === sig(b);
        await localSave(bytes);
      }
      check('local: strong Saves for the counted climb (bytes read back as the same builds)', same);
      // equipment: a worn T3 Kit from before it (turned into pieces at the lock), a granted weapon and charm
      const { HEROES } = await import('../../../src/sim/heroes');
      await C.chainEnsureSlices();
      const ga = await C.chainParts()!.game.getAccountInfo(C.chainParts()!.gearPda());
      check('player cost: the equipment account is made with the fight slices (1,008 B)', ga?.data.length === 1008, `${ga?.data.length}`);
      await localAdmin('local_kit', [3, 20, HEROES.findIndex((h) => h.id === saved[0]) + 1], 'tower');
      await localAdmin('local_kit', [2, 5, 0], 'tower');
      await localAdmin('local_gear_grant', [0, 2, 3, 7, 0, 0, 0], 'gear');
      await localAdmin('local_gear_grant', [2, 1, 0, 9, 0, 0, 0], 'gear');
      await step('equipment: wear a weapon and a charm on the second hero', async () => {
        const g = (await TW.chainVault()).gear!.items;
        const v = await TW.chainVaultOps(g.map((x) => ({ op: 'gearEquip' as const, id: x.id, hero: saved[1] })));
        const on = v.gear!.items.filter((x) => x.on === saved[1]);
        if (on.length !== 2 || !on.every((x) => x.bound)) throw new Error(JSON.stringify(v.gear!.items));
        return on.map((x) => `${x.slot} T${x.tier}`).join(', ');
      });
      const t1 = Date.now();
      // the client logs "the browser replay reached …" when the chain's climb and the TS replay differ
      const errs: string[] = [];
      const logErr = console.error;
      console.error = (...a: unknown[]) => { errs.push(a.map(String).join(' ')); logErr(...a); };
      const sdClimb = (await TC.chainFarm()).stardust;
      let cv: Awaited<ReturnType<typeof TW.chainTowerClimb>> | null = null;
      await step('Tower counted climb on chain (chunked fights, bands, rewards)', async () => {
        const c = (cv = await TW.chainTowerClimb({ heroes: saved, counted: true, supplyRule: 'auto', supplies: { ration: Math.min(1, vault.supplies.ration ?? 0), spareHeart: 0 } }));
        return `reached ${c.climb.floors.length}, ore ${c.rewards.ore}, stardust ${c.rewards.stardust}, moonstone ${c.rewards.moonstone}, ${Math.round((Date.now() - t1) / 1000)} s`;
      });
      console.error = logErr;
      check('the counted climb on chain = its replay in the browser (TS engine)', !errs.some((e) => e.includes('replay reached')), errs.join(' | ').slice(0, 120));
      if (cv) {
        const c = cv as NonNullable<typeof cv>;
        const v = await TW.chainVault();
        const worn = c.team.heroes.map((h) => Object.entries(h.gear ?? {}).map(([s, p]) => `${s} T${p.tier}`).join('+') || '-');
        check('the climb was fought with the equipment (the Kit\'s pieces included), rules 3', worn[0] === 'weapon T3+armour T2' && worn[1] === 'weapon T2+charm T1' && worn[2] === '-', worn.join(' | '));
        check('both Kits are equipment now: none left, the T3 one still worn', !v.kit.length && v.gear!.items.filter((x) => x.on === saved[0]).length === 2 && v.gear!.items.filter((x) => !x.on && x.left === 3).length === 2, v.gear!.items.map((x) => `${x.slot}${x.tier}${x.on ? '*' : ''}:${x.left}`).join(' '));
        check('every worn piece lost one climb', v.gear!.items.filter((x) => x.on).every((x) => x.left === 9));
        const bosses = [5, 10, 15, 20].filter((f) => c.climb.reached >= f);
        const dr = c.rewards.gear ?? [];
        check('drops: the F3 gift once, a boss drop only from a cleared boss, the sure count goes up', (c.climb.reached >= 3) === dr.some((d) => d.floor === 3 && 'choice' in d) && dr.every((d) => d.floor === 3 || bosses.includes(d.floor)) && bosses.every((f) => v.gear!.clears[f].n === 1), dr.map((d) => `F${d.floor} ${'item' in d ? `${d.item.slot} T${d.item.tier}` : 'choice' in d ? `pick T${d.tier}` : `parts ${d.parts}`}`).join(', ') || 'none');
        const fl = c.rewards.floors ?? [];
        const sum = (k: 'ore' | 'stardust') => fl.reduce((a, e) => a + e[k], 0);
        const want = c.climb.floors.filter((f) => f.cleared).reduce((a, f) => a + (f.kind !== 'normal' ? 3 : 1), 0);
        const sdNow = (await TC.chainFarm()).stardust;
        check('Tower floors pay stardust on chain (1 a floor, 3 a boss) into the Profile', c.rewards.stardust === want && sdNow - sdClimb === want, `paid ${c.rewards.stardust}, rule ${want}, Profile ${sdClimb} → ${sdNow}`);
        check('each cleared floor has its rewards (ore, stardust add up to the chain totals)', fl.length === c.climb.reached && sum('ore') === c.rewards.ore && sum('stardust') === c.rewards.stardust, `${fl.length} floors, ore ${sum('ore')}/${c.rewards.ore}, stardust ${sum('stardust')}/${c.rewards.stardust}`);
        check('the eggs per floor = the chain egg rolls replayed in the browser', !errs.some((e) => e.includes('egg replay')) && fl.reduce((a, e) => a + e.eggs.length, 0) === (c.rewards.eggs?.length ?? 0), errs.find((e) => e.includes('egg replay')) ?? `${fl.filter((e) => e.eggs.length).map((e) => 'F' + e.n).join(' ') || 'no eggs'}`);
      }
      const tv2 = await TW.chainTower();
      const sl1 = await sliceInfo();
      check('player cost: the counted climb made the Tower fight storage (3 slices of the program, 8,920 B)', sl1.every((x) => !!x && x.data.length === 8920 && x.owner.toBase58() === C.chainParts()!.cfg.program), sl1.map((x) => x?.data.length ?? 0).join(','));
      check('counted climb used a bank climb and is on the board', tv2.left.counted === tv.left.counted - 1 && !!tv2.board.mine, `left ${tv2.left.counted}, mine ${JSON.stringify(tv2.board.mine)}`);
      const v2 = await TW.chainVault();
      if (seal) check('the worn Seal wore down on the counted climb', (v2.seals.find((x) => x.id === seal.id)?.uses ?? 0) < (seal.uses ?? 99) || !v2.seals.some((x) => x.id === seal.id), `uses ${seal.uses} → ${v2.seals.find((x) => x.id === seal.id)?.uses ?? 'gone'}`);
      await refused('Tower: no counted climb left', () => TW.chainTowerClimb({ heroes: saved, counted: true, ...none }));
    }
  } else check('Tower climbs with 3 Saves', false, `saves ${saved.join(',')}`);

  // ---------------- test resources (local_grant): what takes days of play ----------------
  await step('local_grant: 500 stardust, 200 wood / 200 ore / 20 crystal, 8 Moonstone, a C Seal (dodge, roll 8)', async () => {
    await grant(500, [200, 200, 20], 8, { line: 1, grade: 1, roll: 8 });
    const v = await TW.chainVault();
    return `stardust ${v.stardust}, crystal ${v.crystal}, moonstone ${JSON.stringify(v.moonstone)}, seals ${v.seals.length}`;
  });

  // ---------------- equipment ops ----------------
  if ((await TW.chainVault()).gear?.items.length) {
    const G = async () => (await TW.chainVault()).gear!;
    const g0 = await G();
    if (g0.choices.length) await step('equipment: pick the slot of the waiting piece (VRF)', async () => {
      const v = await TW.chainVaultOps([{ op: 'gearChoose', id: g0.choices[0].id, slot: 'armour' }]);
      if (v.gear!.choices.length !== g0.choices.length - 1 || v.gear!.items.at(-1)!.slot !== 'armour') throw new Error('no armour came');
      return `armour T${v.gear!.items.at(-1)!.tier}`;
    });
    const w = (await G()).items.find((x) => x.on === saved[1] && x.slot === 'weapon')!;
    await step('equipment: upgrade T2 (VRF): a part and 20 ore paid once, the same request id is not paid twice', async () => {
      const [a, ore] = [await G(), (await TC.chainFarm()).res.ore];
      const v = await TW.chainVaultOps([{ op: 'gearUp', id: w.id, rid: 'e2e-upgrade-1' }]);
      const r = v.gearRes;
      if (r?.kind !== 'up' || a.parts.weapon - v.gear!.parts.weapon !== 1 || ore - (v.ore ?? 0) !== 20) throw new Error(JSON.stringify([r, a.parts, v.gear!.parts, ore, v.ore]));
      const again = await TW.chainVaultOps([{ op: 'gearUp', id: w.id, rid: 'e2e-upgrade-1' }]);
      if (again.ore !== v.ore || again.gear!.parts.weapon !== v.gear!.parts.weapon) throw new Error('paid twice');
      return r.ok ? `worked: T${r.tier}` : `missed, ${r.tries} in a row`;
    });
    await step('equipment: reroll (VRF), then keep or take', async () => {
      const v = await TW.chainVaultOps([{ op: 'gearRoll', id: w.id, keep: true, rid: 'e2e-reroll-1' }]);
      const r = v.gearRes;
      if (r?.kind !== 'roll' || r.next.id !== w.special!.id) throw new Error(JSON.stringify(r));
      await refused('equipment: no upgrade while a special waits for the pick', () => TW.chainVaultOps([{ op: 'gearUp', id: w.id, rid: 'e2e-upgrade-2' }]), /pick a special first/);
      const t = await TW.chainVaultOps([{ op: 'gearPick', id: w.id, take: true }]);
      const now = t.gear!.items.find((x) => x.id === w.id)!;
      if (now.next || now.special!.step !== r.next.step) throw new Error(JSON.stringify(now));
      return `step ${w.special!.step} → ${r.next.step}`;
    });
    await step('equipment: repair a worn piece, take a bag piece apart', async () => {
      const a = await G();
      const spare = a.items.find((x) => !x.on)!;
      const v = await TW.chainVaultOps([{ op: 'gearRepair', id: w.id }, { op: 'gearScrap', id: spare.id }]);
      if (v.gear!.items.find((x) => x.id === w.id)!.left !== 10 || v.gear!.items.some((x) => x.id === spare.id) || v.gear!.parts[spare.slot] <= a.parts[spare.slot]) throw new Error('not done');
      return `${spare.slot} parts ${a.parts[spare.slot]} → ${v.gear!.parts[spare.slot]}`;
    });
    await refused('equipment: repair a piece that is not worn out', () => TW.chainVaultOps([{ op: 'gearRepair', id: w.id }]), /not worn out/);
    await refused('equipment: take apart a worn piece', () => TW.chainVaultOps([{ op: 'gearScrap', id: w.id }]), /worn/);
    await refused('equipment: a piece that does not exist', () => TW.chainVaultOps([{ op: 'gearOff', id: '60000' }]), /no such item/);
    await refused('equipment: a hero that is not owned', async () => { const { HEROES } = await import('../../../src/sim/heroes'); const own = (await TC.chainFarm()).owned; return TW.chainVaultOps([{ op: 'gearEquip', id: w.id, hero: HEROES.find((h) => !own.includes(h.id))!.id }]); }, /not owned/);
    const other = Keypair.generate();
    const P2 = C.chainParts()!;
    await refused('equipment: another wallet cannot touch it (NotOwner)', async () => {
      const conn = P2.game;
      await conn.confirmTransaction(await conn.requestAirdrop(other.publicKey, 1e9), 'confirmed');
      const tx = new Transaction().add(P2.ix('gear_act', [...TW.le32(4), 2, ...TW.le16(Number(w.id)), 0], [P2.Rd(other.publicKey, true), P2.W(P2.towerPda()), P2.W(P2.gearPda()), P2.W(P2.profilePda())]));
      tx.feePayer = other.publicKey;
      tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
      tx.sign(other);
      await conn.sendRawTransaction(tx.serialize());
    }, /NotOwner/);
  } else check('equipment ops (no equipment account)', false);

  // ---------------- Crack ----------------
  vault = await TW.chainVault();
  const cs = vault.seals.find((x) => x.grade === 'C') ?? vault.seals[0];
  if (cs) await step('Crack a Seal (VRF request, answered by the responder) or a clean refusal', async () => {
    try { const o = await TW.chainVaultOps([{ op: 'crack', id: cs.id }]); const k = o.cracks![0]; return `${k.ok ? 'up' : 'failed'} ${k.from} → ${k.to} (odds ${k.odds})`; } catch (e) { if (/NotEnough|BadArgs|NoItem/.test(msg(e))) return `refused: ${msg(e).slice(0, 80)}`; throw e; }
  });

  // ---------------- market ----------------
  await step('market reads (4 shards, stardust)', async () => { const m = await MK.chainMarket(); return `${m.products.length} products, ${m.listings.length} mine, unit ${m.unit}`; });
  await refused('market: price 0 is refused', () => MK.chainMarketOp({ op: 'list', item: 'moonstone', price: 0 } as never), /price/);
  await refused('market: price over 100,000 is refused', () => MK.chainMarketOp({ op: 'list', item: 'moonstone', price: 100_001 } as never), /price/);
  await refused('market: no bot buys (sell now)', () => MK.chainMarketOp({ op: 'sellNow', item: 'moonstone' } as never));
  const mine = (await MK.chainMarket()).mine;
  const item = mine.seals[0]?.id ?? (mine.moonstone > 0 ? 'moonstone' : null);
  if (item) {
    let listed = '';
    await step(`market: list ${item === 'moonstone' ? 'a Moonstone' : 'a Seal'} for 50 stardust`, async () => {
      const o = await MK.chainMarketOp({ op: 'list', item, price: 50 } as never);
      listed = o.market.listings[0]?.id ?? '';
      return listed;
    });
    if (listed) {
      await refused('market: buying your own listing is refused', () => MK.chainMarketOp({ op: 'buyNow', id: listed, max: 50 } as never));
      await step('market: cancel the listing (item back)', async () => { const o = await MK.chainMarketOp({ op: 'cancel', id: listed } as never); return `${o.market.listings.length} mine left`; });
      await refused('market: cancel it again', () => MK.chainMarketOp({ op: 'cancel', id: listed } as never));
    }
  } else check('market list / cancel (skipped: nothing tradable yet: Seals from runs are bound, no Moonstone)', true);
  await refused('no new Kits: equipment replaced them', () => TW.chainTowerCraft('kit2' as never));
  // a C Seal of roll 8 is tradable: list it, then a second wallet (child process) buys it
  await grant(0, [0, 0, 0], 0, { line: 2, grade: 1, roll: 8 });
  const saleId = (await MK.chainMarket()).mine.seals.at(-1)?.id;
  if (saleId) {
    const PRICE = 20;
    const o = await MK.chainMarketOp({ op: 'list', item: saleId, price: PRICE } as never);
    const lid = o.market.listings[0]?.id;
    check('market: list a Seal for 20 stardust', !!lid, lid ?? '');
    await refused('market: list the same Seal twice', () => MK.chainMarketOp({ op: 'list', item: saleId, price: PRICE } as never));
    const sd0 = (await TC.chainFarm()).stardust;
    const { spawnSync } = await import('node:child_process');
    const child = spawnSync(process.execPath, ['--import', 'tsx', new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')], { env: { ...process.env, BUY: `${lid} ${PRICE}` }, encoding: 'utf8', timeout: 600_000 });
    for (const line of (child.stdout ?? '').split(String.fromCharCode(10))) if (/^(OK|FAIL)/.test(line)) console.log('  [buyer] ' + line);
    check('second wallet bought the listing', child.status === 0, (child.stdout ?? '').match(/BUYER .*/)?.[0] ?? (child.stderr ?? '').slice(-300));
    const sd1 = (await TC.chainFarm()).stardust;
    check('seller got the price minus the 10% fee (burned)', sd1 - sd0 === PRICE - Math.floor(PRICE / 10), `${sd0} → ${sd1}`);
    check('the listing is gone from the seller list', (await MK.chainMarket()).listings.length === 0);
  } else check('market sale (skipped: no tradable Seal)', false);

  // ---------------- Overtime ----------------
  await step('Overtime status reads', async () => { const o = await TW.chainOvertimeSeals(); return o ? `${o.seals.length} seals, ready ${o.ready}` : 'no store'; });
  vault = await TW.chainVault();
  const job = vault.seals[0];
  if (job) {
    await step('Overtime: a Seal worn by a hero, paid once a day', async () => {
      const worker = saved[0] ?? hero;
      await TW.chainVaultOps([{ op: 'equip', id: job.id, hero: worker }]).catch(() => undefined);
      await TC.chainFarmOps([{ op: 'send', b: 'lumber', hero: worker }]);
      const r0 = (await TC.chainFarm()).res;
      await TW.chainOvertime();
      const r1 = (await TC.chainFarm()).res;
      if (r1.wood <= r0.wood) throw new Error(`no Overtime wood: ${r0.wood} → ${r1.wood}`);
      return `${worker} at the lumber yard wearing a Seal: wood ${r0.wood} → ${r1.wood}`;
    });
    await refused('Overtime a second time the same day', () => TW.chainOvertime(), /ClaimedToday|6029|0x/);
  }

  // ---------------- the guided first run (begin_guided): the guide's seed, then the training fight ----------------
  {
    const RS = await import('../../../src/sim/run');
    const { tutorialSeed } = await import('../../../src/web/features/tutorial/guidePlan');
    if (C.chainQueued()) await C.chainFlush();
    const st = await C.chainState();
    if (st?.status === 3) await C.chainFinish();
    const usable = (await TC.chainFarm()).usable;
    // the seed the guide picks in chain mode (ui.ts chainGuidedSeed): against the offer the program makes from it
    const seed = tutorialSeed((x) => RS.offerFor('casual', x, usable));
    const gd = await C.chainBeginRun('casual', 'classic', seed);
    const want = RS.offerFor('casual', seed, usable);
    check('guided run: begin_guided, the offer is the guide\'s (offerFor(casual, seed, usable))', gd.guided && gd.mode === 'casual' && gd.choices.join() === want.join(), `${gd.choices.join(', ')} · want ${want.join(', ')}`);
    const shopIds = (o: (R.Offer | null)[]) => o.map((x) => (x ? `${x.id}:${x.v}` : '-')).join(' ');
    check('guided run: each hero\'s day-1 shop = TS newRun(hero, seed) (what the guide planned on)', gd.lookSeed === seed && gd.choices.every((h) => shopIds(gd.preview[h] ?? []) === shopIds(RS.newRun(h, seed, 'guide').shop)));
    adopt((await C.chainPickHero(0)).run);
    check('guided run: no Daily Event, Classic', !run!.event && run!.rules !== 'sprint', `event ${JSON.stringify(run!.event ?? null)}`);
    for (let i = 0; i < 5; i++) if (run!.shop[i] && !R.buy(run!, i)) break;
    const build = R.toBuild(run!);
    const f = await C.chainFight();
    adopt(f.run);
    const replay = simulate(f.build, f.opp, f.seed, 1).winner === 0;
    check('guided run: the first fight is the training fight (a day-1 bot with one skill), replayed in TS', !f.ghost && f.opp.skills.length <= 1 && replay === f.won && JSON.stringify(f.build.skills) === JSON.stringify(build.skills), `${f.won ? 'won' : f.draw ? 'draw' : 'lost'} vs ${f.opp.hero} (${f.opp.skills.length} skill)`);
    const pb = (await C.chainPlayerBytes())!;
    check('guided run: the training fight is spent (Player.guided 1 → 2)', pb[C.PLAYER_OFF.guided] === 2, `guided ${pb[C.PLAYER_OFF.guided]}`);
    if (run!.phase !== 'won' && run!.phase !== 'dead') { R.concede(run!); await finish(); }
    const P2 = C.chainParts()!;
    const S = Uint8Array.from(P2.u32(P2.cfg.season));
    const pl = P2.pda([P2.enc('player'), S, P2.owner.toBytes()]), sec = P2.pda([P2.enc('secret'), S, P2.owner.toBytes()]);
    await refused('guided run: a second one on the same wallet is refused (GuidedUsed)', () => P2.sendSession([P2.ix('begin_guided', Uint8Array.from(P2.u32(seed)), [P2.W(P2.session.publicKey, true), P2.W(pl), P2.W(sec), P2.Rd(P2.pda([P2.enc('season_secret'), S])), P2.Rd(P2.seasonPda()), P2.Rd(P2.runsOf(P2.cfg.season, 0)), P2.W(P2.profilePda()), ...P2.vrfTail()])]), /GuidedUsed/);
    const plain = await C.chainBeginRun('casual', 'classic', seed);
    check('guided run: asked again, the client starts a plain Casual run', !plain.guided && plain.mode === 'casual' && plain.choices.length > 0, plain.choices.join(', '));
  }
} catch (e) {
  check('game flow', false, String((e as Error).stack ?? e).slice(0, 600));
}
const bad = checks.filter((x) => !x[1]);
console.log(`\n${checks.length - bad.length}/${checks.length} checks passed`);
for (const b of bad) console.log(`  FAIL ${b[0]} · ${b[2]}`);
process.exit(bad.length ? 1 : 0);
