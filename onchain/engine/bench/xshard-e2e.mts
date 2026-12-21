// Cross-shard matchmaking (layout 8), end to end on a LOCAL validator (program built with feature "local": the season
// admin answers randomness with local_vrf / local_apply, which run the same code as the VRF callbacks):
// - shards are made in order (init_pool: shard == GameSeason.pools), also while the season is Active
// - seats fill in order (join_pool: only the shard Ranking.fill names); 13 wallets over shards 0, 1, 2
// - every fight's shard is rolled by the program (Player.opp_shard) over the seated shards; the request must name
//   that shard's pool (bind_shard) and the callback must get it (do_apply), any other pool is WrongShard
// - a player meets ghosts of other shards, never its own; a shop reroll never moves the fight's shard
// - a lost / won fight against another shard's ghost reaches that ghost's owner's defense log: finish_run with that
//   pool, or post_defense later; a new run is refused while one is pending (DefensePending)
// - another season's pool and a forged / replayed / cross-player answer are refused
//
//   npx tsx onchain/engine/bench/xshard-e2e.mts [rpc]     (local-vrf.mjs NOT running: this script answers randomness)
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';
import { lifecycle, localKeys } from '../../scripts/season-lifecycle.mjs';

const rpc = process.argv[2] ?? 'http://127.0.0.1:18899';
const c = new Connection(rpc, 'confirmed');
const PROGRAM = new PublicKey('7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r');
const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const sha = (...xs: (Buffer | string)[]) => crypto.createHash('sha256').update(Buffer.concat(xs.map((x) => Buffer.from(x)))).digest();
const disc = (n: string) => sha(`global:${n}`).subarray(0, 8);
const u8 = (n: number) => Buffer.from([n & 255]);
const i8 = (n: number) => { const b = Buffer.alloc(1); b.writeInt8(n); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push([name, ok]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`); };
const mkIx = (name: string, data: Buffer[], keys: Meta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) });
const cus: Record<string, number[]> = {};
const sizes: Record<string, number> = {};
async function sendIxs(signers: Keypair[], label: string, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const raw = tx.serialize();
  sizes[label] = Math.max(sizes[label] ?? 0, raw.length);
  const sig = await c.sendRawTransaction(raw, { skipPreflight: true });
  const st = await c.confirmTransaction(sig, 'confirmed');
  const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  if (st.value.err) {
    const code = (t?.meta?.logMessages ?? []).join('\n').match(/Error Code: (\w+)/)?.[1];
    throw new Error(`${label}: ${code ?? JSON.stringify(st.value.err)}`);
  }
  const cu = t?.meta?.computeUnitsConsumed ?? 0;
  (cus[label] ??= []).push(cu);
  return cu;
}
const send = (signers: Keypair[], name: string, data: Buffer[], keys: Meta[], label = name) => sendIxs(signers, label, [mkIx(name, data, keys)]);
const errOf = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return String((e as Error).message); } };
const fund = async (k: Keypair) => c.confirmTransaction(await c.requestAirdrop(k.publicKey, 5e9), 'confirmed');

// ---------- layouts (lib.rs; offsets after the 8-byte discriminator) ----------
const P = {
  runNo: 8 + 208, pendReq: 8 + 236, shard: 8 + 248, seat: 8 + 252, status: 8 + 253, lastKind: 8 + 257, pendState: 8 + 263, run: 8 + 268,
  vsN: 8 + 6406, lastOppSeat: 8 + 6403, vs: 8 + 6423, oppShard: 8 + 6706, knownShards: 8 + 6708, vsShard: 8 + 6710, lastOppShard: 8 + 6758, vsPost: 8 + 6760,
};
const PO = { shard: 8 + 20, used: 8 + 22, owners: 8 + 24, def: 8 + 216 + 6 * 1600, defSet: 68 };
const RK = { fill: 8 + 12, seated: 8 + 14 };
const SEASON_POOLS = 8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 2 + 2 + 2 + 8 + 8 + 8 + 8 + 8 + 32;
const ST = { IDLE: 0, PICK: 1, RUN: 2, ENDED: 3 };
const acct = async (k: PublicKey) => Buffer.from((await c.getAccountInfo(k, 'confirmed'))!.data);

// ---------- a season with shards 0 and 1 made before it starts, 2 and 3 added while it runs ----------
const { upgrade, admin, operator } = localKeys();
await fund(admin);
await fund(upgrade);
const LC = lifecycle(c, PROGRAM);
await LC.ensureConfig(upgrade, admin, operator);
const now = Math.floor(Date.now() / 1000);
const secret = crypto.randomBytes(32);
let outOfOrder = '';
const S0 = await LC.startSeason(admin, {
  secret, start: now - 600, days: 7,
  setup: async (id: number) => {
    await LC.send([LC.ix.initSecretAccount(admin.publicKey, id)], [admin]);
    await LC.send([LC.ix.setSecret(admin.publicKey, id, secret)], [admin]);
    await LC.send([LC.ix.initRanking(admin.publicKey, id), LC.ix.initPool(admin.publicKey, id, 0), LC.ix.initMonument(admin.publicKey, id), LC.ix.initBoard(admin.publicKey, id)], [admin]);
    outOfOrder = await errOf(() => LC.send([LC.ix.initPool(admin.publicKey, id, 2)], [admin]));
    await LC.send([LC.ix.initPool(admin.publicKey, id, 1)], [admin]);
  },
});
const SEASON = S0.id;
const seasonPda = pda(Buffer.from('season'), u32(SEASON)), ssPda = pda(Buffer.from('season_secret'), u32(SEASON));
const rankPda = pda(Buffer.from('ranking'), u32(SEASON));
const poolOf = (s: number, season = SEASON) => pda(Buffer.from('pool'), u32(season), u16(s));
const identity = PublicKey.findProgramAddressSync([Buffer.from('identity')], PROGRAM)[0];
const vrfTail = [W(QUEUE), R(identity), R(VRF), R(SYSVAR_SLOT_HASHES_PUBKEY), sys];
const pools = async () => (await acct(seasonPda)).readUInt16LE(SEASON_POOLS);
check('C1 shards are made in order: shard 2 before shard 1 is refused', /WrongShard|0x179f|6047/.test(outOfOrder), outOfOrder.slice(0, 80));
check('C1 GameSeason.pools counts the shards made (2)', (await pools()) === 2);
await LC.send([LC.ix.initPool(admin.publicKey, SEASON, 2)], [admin]);
check('C2 the admin adds a shard while the season is Active (pools 3)', (await pools()) === 3);

// ---------- 13 wallets join in order ----------
type Who = { owner: Keypair; pl: PublicKey; sec: PublicKey; profile: PublicKey; tower: PublicKey };
const who = (o: Keypair): Who => ({ owner: o, pl: pda(Buffer.from('player'), u32(SEASON), o.publicKey.toBuffer()), sec: pda(Buffer.from('secret'), u32(SEASON), o.publicKey.toBuffer()), profile: pda(Buffer.from('profile'), o.publicKey.toBuffer()), tower: pda(Buffer.from('tower'), o.publicKey.toBuffer()) });
const keysPS = (w: Who) => [W(w.owner.publicKey, true), W(w.pl), W(w.sec), R(seasonPda)];
const keysBegin = (w: Who) => [W(w.owner.publicKey, true), W(w.pl), W(w.sec), R(ssPda), R(seasonPda), W(w.profile), ...vrfTail];
const keysReq = (w: Who, shard: number) => [W(w.owner.publicKey, true), W(w.pl), R(w.sec), R(poolOf(shard)), R(rankPda), R(w.profile), R(seasonPda), ...vrfTail];
const keysApply = (w: Who, shard: number) => [R(admin.publicKey, true), R(seasonPda), W(w.pl), W(w.sec), W(poolOf(shard)), W(rankPda), W(w.profile)];
const keysFinish = (w: Who, others: number[]) => [W(w.owner.publicKey, true), W(w.pl), W(w.sec), W(poolOf(playerShard.get(w)!)), W(rankPda), W(w.profile), R(seasonPda), ...others.map((s) => W(poolOf(s))), W(w.tower)];
const playerShard = new Map<Who, number>();
const join = (w: Who, shard: number) => send([w.owner], 'join_pool', [], [W(w.owner.publicKey, true), W(w.pl), W(poolOf(shard)), W(rankPda)]);
async function init(o: Keypair) {
  await fund(o);
  const w = who(o);
  await send([o], 'init_player', [u32(SEASON), u16(0)], [W(o.publicKey, true), W(w.pl), W(w.sec), sys, R(seasonPda)]);
  await send([o], 'init_profile', [], [W(o.publicKey, true), W(w.profile), sys]);
  await send([o], 'init_tower', [], [W(o.publicKey, true), W(w.tower), sys]);
  return w;
}
const ws: Who[] = [];
for (let i = 0; i < 13; i++) ws.push(await init(Keypair.generate()));
check('C3 a wallet cannot pick an empty shard: joining shard 1 while shard 0 fills is refused', (await errOf(() => join(ws[0], 1))).includes('WrongShard'));
for (const w of ws) {
  const rk = await acct(rankPda);
  await join(w, rk.readUInt16LE(RK.fill));
  const p = await acct(w.pl);
  playerShard.set(w, p.readUInt16LE(P.shard));
}
const rk = await acct(rankPda);
const per = [0, 1, 2, 3].map((s) => ws.filter((w) => playerShard.get(w) === s).length);
check('C3 13 wallets fill shards 0, 1, 2 in order: 6, 6, 1', per.join() === '6,6,1,0', per.join());
check('C3 Ranking: fill cursor 2, seated shards 3', rk.readUInt16LE(RK.fill) === 2 && rk.readUInt16LE(RK.seated) === 3, `${rk.readUInt16LE(RK.fill)} / ${rk.readUInt16LE(RK.seated)}`);
check('C3 a full shard takes nobody more: joining shard 0 now is refused', !!(await errOf(() => join(ws[0], 0))));
await LC.send([LC.ix.initPool(admin.publicKey, SEASON, 3)], [admin]);
check('C2 shard 3 added while Active; joins still go to shard 2 until it is full', (await pools()) === 4 && (await acct(rankPda)).readUInt16LE(RK.fill) === 2);

// ---------- runs ----------
type Fight = { shard: number; kind: number; seat: number; lastShard: number; owner: string | null };
const fightLog = new Map<Who, Fight[]>();
async function begin(w: Who, kind: 'begin_run' | 'begin_casual') {
  await send([w.owner], kind, [], keysBegin(w));
  const d = await acct(w.pl);
  await send([admin], 'local_vrf', [crypto.randomBytes(32), u32(d.readUInt32LE(P.runNo))], [W(admin.publicKey, true), R(seasonPda), W(w.pl), W(w.sec), R(ssPda)], 'vrf callback (run start)');
  await send([w.owner], 'pick_hero', [u8(0)], [...keysPS(w), W(w.profile)]);
}
async function random(w: Who, code: number, a = 0) {
  const d = await acct(w.pl);
  const os = d.readUInt16LE(P.oppShard);
  await send([w.owner], 'request_action', [u8(code), i8(a), i8(0)], keysReq(w, os), code === 10 ? 'request fight' : 'request (shop)');
  const req = (await acct(w.pl)).readUInt32LE(P.pendReq);
  await send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(w, os), code === 10 ? 'fight callback' : 'shop callback');
  const q = await acct(w.pl);
  if (code === 10) {
    const seat = q[P.lastOppSeat], lastShard = q.readUInt16LE(P.lastOppShard);
    let owner: string | null = null;
    if (q[P.lastKind] === 1 && seat) owner = new PublicKey((await acct(poolOf(lastShard))).subarray(PO.owners + 32 * (seat - 1), PO.owners + 32 * seat)).toBase58();
    (fightLog.get(w) ?? fightLog.set(w, []).get(w)!).push({ shard: os, kind: q[P.lastKind], seat, lastShard, owner });
  }
  return { before: os, after: q.readUInt16LE(P.oppShard) };
}
const otherShards = (p: Buffer, after: boolean) => {
  const own = p.readUInt16LE(P.shard), post = p.readUInt32LE(P.vsPost), out: number[] = [];
  for (let f = 0; f < 24; f++) {
    const marked = after ? (post >>> f) & 1 : f < p[P.vsN] && p[P.vs + 4 * f + 3] !== 1 ? 1 : 0;
    const sh = p.readUInt16LE(P.vsShard + 2 * f);
    if (marked && sh !== own && !out.includes(sh)) out.push(sh);
  }
  return out;
};
let rerollKept = 0, rerollMoved = 0;
/** play a run: buy what is affordable, fight; `finish`: 'all' passes the other shards' pools, 'none' leaves them */
async function playRun(w: Who, kind: 'begin_run' | 'begin_casual', finish: 'all' | 'none' = 'all') {
  await begin(w, kind);
  for (let step = 0; step < 200; step++) {
    const d = await acct(w.pl);
    if (d[P.status] !== ST.RUN) break;
    const phase = d[P.run + 21];
    if (phase === 1) { await send([w.owner], 'act', [u8(11), i8(0), i8(0)], keysPS(w)).catch(() => {}); continue; }
    if (phase === 2) { await random(w, 7, 0).catch(() => {}); continue; }
    if (phase === 3) { await random(w, 8, d[P.run + 25] ? 0 : -1).catch(() => {}); continue; }
    if (phase !== 0) break;
    for (let k = 0; k < 3; k++) await send([w.owner], 'act', [u8(0), i8(k), i8(-1)], keysPS(w)).catch(() => {});
    if (step % 3 === 1) {
      const r = await random(w, 3).catch(() => null);
      if (r) r.before === r.after ? rerollKept++ : rerollMoved++;
    }
    await random(w, 10);
  }
  const d = await acct(w.pl);
  if (d[P.status] === ST.ENDED) await send([w.owner], 'finish_run', [], keysFinish(w, finish === 'all' ? otherShards(d, false) : []), finish === 'all' ? `finish_run (+${otherShards(d, false).length} pools)` : 'finish_run (own pool only)');
}
// every wallet's free Ranked run: the first ones meet bots (no ghosts yet), later ones meet the earlier ghosts
for (const w of ws) await playRun(w, 'begin_run');
const first = fightLog.get(ws[0])![0];
check('C4 bot fallback: the very first fight of the season (no ghost anywhere) is a bot', first.kind === 2 && first.seat === 0, `kind ${first.kind} (2 = bot), seat ${first.seat}`);

// the shard-2 wallet (alone in its shard) and a shard-0 wallet play Casual runs: their fights roll over all shards
const lone = ws[12], zero = ws[3];
check('C5 the lone shard-2 wallet knows 3 seated shards', (await acct(lone.pl)).readUInt16LE(P.knownShards) === 3);
for (let r = 0; r < 4; r++) { await playRun(lone, 'begin_casual'); await playRun(zero, 'begin_casual'); }
const all = [...fightLog.entries()];
const own = (w: Who, f: Fight) => f.owner === w.owner.publicKey.toBase58();
check('C6 nobody ever met their own ghost (every fight of every wallet)', all.every(([w, fs]) => fs.every((f) => !own(w, f))), `${all.reduce((n, [, fs]) => n + fs.length, 0)} fights`);
const lf = fightLog.get(lone)!;
const ghostShards = new Set(lf.filter((f) => f.kind === 1).map((f) => f.lastShard));
check('C7 cross-shard: the lone shard-2 wallet met ghosts of other shards', [...ghostShards].some((s) => s !== 2), `ghost shards ${[...ghostShards].join(',')}`);
const rolled = new Set([...lf, ...fightLog.get(zero)!].map((f) => f.shard));
check('C8 fights spread over several shards (the program rolls each fight\'s shard)', rolled.size >= 2, `rolled ${[...rolled].join(',')}`);
check('C8 each ghost met is in the shard the fight rolled (one pool per fight)', all.every(([, fs]) => fs.every((f) => f.kind !== 1 || f.lastShard === f.shard)));
check('C9 an empty shard is never rolled (shard 3 has no player)', ![...all].some(([, fs]) => fs.some((f) => f.shard === 3)));
check('C10 a shop reroll never moves the fight\'s shard (only fights roll it)', rerollMoved === 0 && rerollKept > 0, `kept ${rerollKept}, moved ${rerollMoved}`);
const lonelyGhost = lf.filter((f) => f.kind === 1 && f.lastShard === 2).length;
check('C6 the lone shard-2 wallet never met a ghost of its own shard (it is the only one there)', lonelyGhost === 0, `${lonelyGhost}`);

// ---------- shard manipulation: request / answer with another pool ----------
await begin(lone, 'begin_casual');
const dl = await acct(lone.pl);
const os = dl.readUInt16LE(P.oppShard);
const wrong = [0, 1, 2].find((s) => s !== os)!;
check('C11 a request naming another shard\'s pool than the rolled one is refused', (await errOf(() => send([lone.owner], 'request_action', [u8(10), i8(0), i8(0)], keysReq(lone, wrong)))).includes('WrongShard'), `rolled ${os}, sent ${wrong}`);
const prev = SEASON - 1;
const prevPool = await c.getAccountInfo(poolOf(0, prev));
if (prevPool) check('C12 a pool of another season is refused', !!(await errOf(() => send([lone.owner], 'request_action', [u8(10), i8(0), i8(0)], [W(lone.owner.publicKey, true), W(lone.pl), R(lone.sec), R(poolOf(0, prev)), R(rankPda), R(lone.profile), R(seasonPda), ...vrfTail]))));
await send([lone.owner], 'request_action', [u8(10), i8(0), i8(0)], keysReq(lone, os));
const req = (await acct(lone.pl)).readUInt32LE(P.pendReq);
check('C11 an answer carrying another pool than the rolled one is refused', (await errOf(() => send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(lone, wrong)))).includes('WrongShard'));
const other = ws[5];
check('C13 an answer for one player\'s request applied to another player is refused', !!(await errOf(() => send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(other, os)))));
check('C13 a player cannot answer its own request (forged callback)', !!(await errOf(() => send([lone.owner], 'local_apply', [crypto.randomBytes(32), u32(req)], [R(lone.owner.publicKey, true), R(seasonPda), W(lone.pl), W(lone.sec), W(poolOf(os)), W(rankPda), W(lone.profile)]))));
await send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(lone, os));
const replay = await errOf(() => send([admin], 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(lone, os)));
check('C13 a replayed answer (same request) is refused', !!replay, replay.slice(0, 80));

// ---------- defense results across shards ----------
// finish the run passing NO other pool: the results for other shards stay pending; a new run waits for them
for (let step = 0; step < 200; step++) {
  const d = await acct(lone.pl);
  if (d[P.status] !== ST.RUN) break;
  const phase = d[P.run + 21];
  if (phase === 1) { await send([lone.owner], 'act', [u8(11), i8(0), i8(0)], keysPS(lone)).catch(() => {}); continue; }
  if (phase === 2) { await random(lone, 7, 0).catch(() => {}); continue; }
  if (phase === 3) { await random(lone, 8, d[P.run + 25] ? 0 : -1).catch(() => {}); continue; }
  await random(lone, 10);
}
const de = await acct(lone.pl);
const pendingShards = otherShards(de, false);
const defBefore = new Map<number, number>();
for (const s of pendingShards) {
  const b = await acct(poolOf(s));
  let n = 0;
  for (let seat = 0; seat < b[PO.used]; seat++) n += b.readUInt16LE(PO.def + PO.defSet * seat) + b.readUInt16LE(PO.def + PO.defSet * seat + 2);
  defBefore.set(s, n);
}
await send([lone.owner], 'finish_run', [], keysFinish(lone, []), 'finish_run (own pool only)');
const dp = await acct(lone.pl);
if (pendingShards.length) {
  check('C14 finish_run without the other pools leaves their results pending (vs_post)', dp.readUInt32LE(P.vsPost) !== 0, `shards ${pendingShards.join(',')}`);
  check('C14 a new run is refused while results for other shards are pending', (await errOf(() => send([lone.owner], 'begin_casual', [], keysBegin(lone)))).includes('DefensePending'));
  check('C14 post_defense with a pool that has nothing pending is refused', (await errOf(() => send([lone.owner], 'post_defense', [], [R(lone.owner.publicKey, true), W(lone.pl), W(poolOf(2))]))).includes('WrongShard'));
  const after = otherShards(dp, true);
  await send([lone.owner], 'post_defense', [], [R(lone.owner.publicKey, true), W(lone.pl), ...after.map((s) => W(poolOf(s)))], `post_defense (${after.length} pools)`);
  check('C14 post_defense writes them: nothing pending', (await acct(lone.pl)).readUInt32LE(P.vsPost) === 0);
  let grew = true;
  for (const s of pendingShards) {
    const b = await acct(poolOf(s));
    let n = 0;
    for (let seat = 0; seat < b[PO.used]; seat++) n += b.readUInt16LE(PO.def + PO.defSet * seat) + b.readUInt16LE(PO.def + PO.defSet * seat + 2);
    if (n <= defBefore.get(s)!) grew = false;
  }
  check('C14 the ghosts\' owners in the other shards got the results (defense wins + losses grew)', grew);
  const b = await acct(poolOf(pendingShards[0]));
  let named = false;
  for (let seat = 0; seat < b[PO.used]; seat++) for (let i = 0; i < 4; i++) {
    const e = PO.def + PO.defSet * seat + 4 + 16 * i;
    if (b.readUInt16LE(e + 8) && b.readUInt16LE(e + 14) === 2 * 6 + dl[P.seat]) named = true;
  }
  check('C14 a defense entry names the attacker as its shard × 6 + seat (opp_ref)', named);
} else check('C14 (skipped: this run met no ghost of another shard)', true);
await begin(lone, 'begin_casual');
check('C14 then a new run starts', (await acct(lone.pl))[P.status] === ST.RUN);

// ---------- cost ----------
const avg = (k: string) => (cus[k]?.length ? Math.round(cus[k].reduce((a, b) => a + b, 0) / cus[k].length) : 0);
const max = (k: string) => (cus[k]?.length ? Math.max(...cus[k]) : 0);
console.log('\ncompute units (avg / max) and transaction size (largest, bytes):');
for (const k of Object.keys(cus).sort()) console.log(`  ${k.padEnd(34)} ${String(avg(k)).padStart(8)} / ${String(max(k)).padStart(8)}   ${sizes[k] ?? ''} B   (${cus[k].length}×)`);
const ok = checks.filter(([, v]) => v).length;
console.log(`\n${ok}/${checks.length} checks passed`);
process.exit(ok === checks.length ? 0 : 1);
