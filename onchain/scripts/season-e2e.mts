// Season lifecycle and authority, on a LOCAL validator: every rule of docs/design/SEASON-ADMIN.md tried by the
// wrong signer, in the wrong state, with a stale or foreign season, and by the right one.
//
//   1. node --import tsx onchain/scripts/season-e2e.mts prepare
//        makes onchain/.season-e2e/ (keys, an old-style season + its ranking as genesis accounts) and prints the
//        validator command (WSL), with mochi-game built `--features local` (onchain/README "Local validator")
//   2. start that validator (it loads the program as UPGRADEABLE, so init_config's upgrade-authority check is real)
//   3. node --import tsx onchain/scripts/season-e2e.mts run [rpc]      (default http://127.0.0.1:18899)
//
// Nothing here touches devnet. The VRF program is stood in by any executable (the checks under test refuse before
// any VRF call).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { farmOfBytes } from '../../src/web/features/chain/farmBytes';

const PROGRAM = new PublicKey('7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r'); // the source id (build-devnet.sh retargets devnet builds)
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const VRF_PROGRAM = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const VRF_QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
const DIR = path.resolve(import.meta.dirname, '..', '.season-e2e');
const LEGACY_ID = 3_000_000_123;
const PROFILE_FARM = 8 + 377;
const FARM_SIZE = 1568 - PROFILE_FARM;

const sha = (...x: (Uint8Array | string)[]) => crypto.createHash('sha256').update(Buffer.concat(x.map((y) => Buffer.from(y)))).digest();
const disc = (kind: 'global' | 'account', n: string) => sha(`${kind}:${n}`).subarray(0, 8);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const pda = (...s: (Buffer | Uint8Array | string)[]) => PublicKey.findProgramAddressSync(s.map((x) => Buffer.from(x)), PROGRAM)[0];
const W = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });
const NONE = R(PROGRAM); // an Anchor Option account left out
const keyFile = (n: string) => path.join(DIR, `${n}.json`);
const loadKey = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyFile(n), 'utf8'))));

const seasonPda = (id: number) => pda('season', u32(id));
const config = pda('config');
const programData = PublicKey.findProgramAddressSync([PROGRAM.toBuffer()], LOADER)[0];

// ---------------- prepare ----------------
if (process.argv[2] === 'prepare') {
  fs.mkdirSync(DIR, { recursive: true });
  for (const n of ['upgrade', 'admin', 'operator', 'stranger', 'player', 'admin2']) fs.writeFileSync(keyFile(n), JSON.stringify([...Keypair.generate().secretKey]));
  const now = Math.floor(Date.now() / 1000);
  // an old-style Season (version 1: admin, id, start, end, secret_commit), already over, and its open Ranking
  const legacy = Buffer.concat([disc('account', 'Season'), Keypair.generate().publicKey.toBuffer(), u32(LEGACY_ID), i64(now - 7 * 86400), i64(now - 3600), Buffer.alloc(32, 9)]);
  const rank = Buffer.alloc(8 + 48 + 16 * 160);
  disc('account', 'Ranking').copy(rank, 0);
  rank.writeUInt32LE(0x4d524b31, 8); // RANK_MAGIC
  rank.writeUInt32LE(LEGACY_ID, 12);
  const acct = (key: PublicKey, data: Buffer) => JSON.stringify({ pubkey: key.toBase58(), account: { lamports: 1e9, data: [data.toString('base64'), 'base64'], owner: PROGRAM.toBase58(), executable: false, rentEpoch: 0, space: data.length } });
  fs.writeFileSync(path.join(DIR, 'legacy-season.json'), acct(seasonPda(LEGACY_ID), legacy));
  fs.writeFileSync(path.join(DIR, 'legacy-ranking.json'), acct(pda('ranking', u32(LEGACY_ID)), rank));
  const up = loadKey('upgrade').publicKey.toBase58();
  const wsl = (p: string) => p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/');
  console.log(`prepared ${DIR}\nvalidator (WSL, from onchain/, after: cargo-build-sbf --manifest-path programs/mochi-game/Cargo.toml --arch v3 --features local --sbf-out-dir target/local):\n` +
    `solana-test-validator --reset --ledger /tmp/mochi-season-e2e --rpc-port 18899 --faucet-port 18902 --gossip-port 18903 --dynamic-port-range 18910-18990 \\\n` +
    `  --upgradeable-program ${PROGRAM.toBase58()} target/local/mochi_game.so ${up} \\\n` +
    `  --bpf-program ${VRF_PROGRAM.toBase58()} target/local/mochi_game.so \\\n` +
    `  --account ${seasonPda(LEGACY_ID).toBase58()} ${wsl(path.join(DIR, 'legacy-season.json'))} \\\n` +
    `  --account ${pda('ranking', u32(LEGACY_ID)).toBase58()} ${wsl(path.join(DIR, 'legacy-ranking.json'))}`);
  process.exit(0);
}

// ---------------- run ----------------
const c = new Connection(process.argv[3] ?? 'http://127.0.0.1:18899', 'confirmed');
const [upgrade, admin, operator, stranger, player, admin2] = ['upgrade', 'admin', 'operator', 'stranger', 'player', 'admin2'].map(loadKey);
let pass = 0, fail = 0;
const ok = (name: string) => { pass++; console.log(`  ✔ ${name}`); };
const bad = (name: string, why: string) => { fail++; console.log(`  ✘ ${name}: ${why}`); };

const ix = (name: string, data: Buffer[], keys: AccountMeta[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc('global', name), ...data]) });
async function send(signers: Keypair[], ...ixs: TransactionInstruction[]): Promise<string> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
  await c.confirmTransaction(sig, 'confirmed');
  return sig;
}
const logsOf = (e: unknown) => {
  const x = e as { logs?: string[]; transactionLogs?: string[]; message?: string };
  return [...(x.logs ?? x.transactionLogs ?? []), x.message ?? String(e)].join('\n');
};
const errLines = (e: unknown) => logsOf(e).split('\n').filter((l) => /Error|error|failed/.test(l)).slice(0, 4).join(' | ');
/** the call must succeed */
async function must(name: string, signers: Keypair[], ...ixs: TransactionInstruction[]) {
  try { await send(signers, ...ixs); ok(name); } catch (e) { bad(name, logsOf(e).split('\n').filter((l) => /Error|error/.test(l)).slice(0, 3).join(' | ')); }
}
/** the call must fail, with `want` (an Anchor error name, or a text) in its logs */
async function refused(name: string, want: string, signers: Keypair[], ...ixs: TransactionInstruction[]) {
  try {
    await send(signers, ...ixs);
    bad(name, 'it went through');
  } catch (e) {
    const l = logsOf(e);
    if (l.includes(want)) ok(`${name} → ${want}`);
    else bad(name, `wanted ${want}, got: ${l.split('\n').filter((x) => /Error|error|failed/.test(x)).slice(0, 3).join(' | ')}`);
  }
}
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// instructions (account order = the program's Accounts structs)
const initConfig = (by: Keypair, adminKey: PublicKey, op: PublicKey, notice: number) =>
  ix('init_config', [adminKey.toBuffer(), op.toBuffer(), i64(notice)], [W(by.publicKey, true), W(config), R(programData), R(SystemProgram.programId)]);
const cfgAdmin = (name: string, by: Keypair, data: Buffer[] = []) => ix(name, data, [R(by.publicKey, true), W(config)]);
const createSeason = (by: Keypair, id: number, start: number, end: number, commit: Buffer) =>
  ix('create_season', [u32(id), i64(start), i64(end), commit, Buffer.alloc(32)], [W(by.publicKey, true), W(config), W(seasonPda(id)), R(SystemProgram.programId)]);
const seasonAdmin = (name: string, by: Keypair, id: number, data: Buffer[] = []) => ix(name, data, [R(by.publicKey, true), W(config), W(seasonPda(id))]);
const seasonCall = (name: string, by: Keypair, id: number) => ix(name, [], [R(by.publicKey, true), W(config), W(seasonPda(id))]);
const setup = (id: number) => ({
  ss: pda('season_secret', u32(id)), ranking: pda('ranking', u32(id)), pool: pda('pool', u32(id), u16(0)), monument: pda('monument', u32(id)), board: pda('tboard', u32(id)),
});
const activate = (by: Keypair, id: number, current: number) => {
  const s = setup(id);
  return ix('activate_season', [], [R(by.publicKey, true), W(config), W(seasonPda(id)), current ? W(seasonPda(current)) : NONE, R(s.ss), R(s.ranking), R(s.pool), R(s.monument), R(s.board)]);
};
const sys = R(SystemProgram.programId);
const setupIxs = (by: Keypair, id: number, secret: Buffer) => {
  const s = setup(id), sa = R(seasonPda(id)), cf = R(config), p = W(by.publicKey, true);
  return [
    ix('init_season_secret', [u32(id)], [p, sa, W(s.ss), sys, cf]),
    ix('set_season_secret', [secret], [R(by.publicKey, true), sa, W(s.ss), cf]),
    ix('init_ranking', [u32(id)], [p, W(s.ranking), sys, cf, sa]),
    ix('init_pool', [u32(id), u16(0)], [p, W(s.pool), sys, cf, W(seasonPda(id))]),
    ix('init_monument', [u32(id)], [p, W(s.monument), sys, cf, sa]),
    ix('init_tower_board', [u32(id)], [p, W(s.board), sys, cf, sa]),
  ];
};
const profile = pda('profile', player.publicKey.toBuffer()), tower = pda('tower', player.publicKey.toBuffer());
/** a town visit with no roll: send starter hero `hero` to building `b` (farm.rs decode_action code 0) */
const farmAct = (seasonId: number, b: number, hero: number, signer = player) => {
  const ops = Buffer.from([0, b, hero]);
  return ix('farm_act', [u32(ops.length), ops], [R(signer.publicKey, true), W(profile), R(seasonPda(seasonId)), W(pda('monument', u32(seasonId))), R(config)]);
};
/** a season turn always rolls (town.rs turn_needs_roll): farm_request, then the stand-in oracle (local build:
 *  the season's admin) answers with local_farm_apply. `prev` = the season the town turns over from. */
const farmTurn = async (seasonId: number, prev: number, seasonAdminKey: Keypair, ops = Buffer.from([0, 1, 0])) => {
  const mon = W(pda('monument', u32(seasonId))), prevMon = R(pda('monument', u32(prev)));
  await send([player], ix('farm_request', [u32(ops.length), ops], [R(player.publicKey, true), W(profile), R(seasonPda(seasonId)), mon, prevMon, W(VRF_QUEUE), R(pda('identity')), R(VRF_PROGRAM), R(SLOT_HASHES), sys, R(config)]));
  const req = (await c.getAccountInfo(profile, 'confirmed'))!.data.readUInt32LE(8 + 100);
  await send([seasonAdminKey], ix('local_farm_apply', [crypto.randomBytes(32), u32(req)], [R(seasonAdminKey.publicKey, true), W(profile), R(seasonPda(seasonId)), mon, prevMon]));
};
const towerLock = (seasonId: number) =>
  ix('tower_lock', [Buffer.from([0, 1, 2]), Buffer.from([0, 0, 0])], [W(player.publicKey, true), W(tower), R(profile), R(seasonPda(seasonId)), W(VRF_QUEUE), R(pda('identity')), R(VRF_PROGRAM), R(SLOT_HASHES), sys, R(config)]);
const crackReq = (boardSeason: number) =>
  ix('crack_request', [u16(1)], [W(player.publicKey, true), W(tower), W(profile), R(pda('tboard', u32(boardSeason))), W(VRF_QUEUE), R(pda('identity')), R(VRF_PROGRAM), R(SLOT_HASHES), sys, R(config)]);
const farmSeason = async () => {
  const a = await c.getAccountInfo(profile, 'confirmed');
  const f = farmOfBytes(new Uint8Array(a!.data).subarray(PROFILE_FARM, PROFILE_FARM + FARM_SIZE));
  return { season: Number(f.season ?? 0), rollover: f.rollover ?? null };
};
const readConfig = async () => {
  const d = (await c.getAccountInfo(config, 'confirmed'))!.data;
  const o = 8 + 4; // version u16, bump u8, flags u8
  return { admin: new PublicKey(d.subarray(o, o + 32)), pending: new PublicKey(d.subarray(o + 32, o + 64)), operator: new PublicKey(d.subarray(o + 64, o + 96)), current: d.readUInt32LE(o + 96), next: d.readUInt32LE(o + 100), count: d.readUInt32LE(o + 104) };
};
const seasonState = async (id: number) => {
  const d = (await c.getAccountInfo(seasonPda(id), 'confirmed'))!.data;
  return { state: d[8 + 32 + 4 + 8 + 8 + 32 + 1], end: Number(d.readBigInt64LE(8 + 32 + 4 + 8)) };
};
const eq = (name: string, got: unknown, want: unknown) => (JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));

console.log('funding test keys');
for (const k of [upgrade, admin, operator, stranger, player, admin2]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 20e9), 'confirmed');

console.log('\n1. Config: only the upgrade authority, only once');
await refused('a stranger makes the Config', 'NotUpgradeAuthority', [stranger], initConfig(stranger, stranger.publicKey, operator.publicKey, 60));
await refused('the future admin makes the Config', 'NotUpgradeAuthority', [admin], initConfig(admin, admin.publicKey, operator.publicKey, 60));
// a 60 s notice for an earlier end, so this test can let a season run out (production: 24 h)
await must('the upgrade authority makes the Config (admin ≠ upgrade authority)', [upgrade], initConfig(upgrade, admin.publicKey, operator.publicKey, 60));
await refused('a second Config', 'already in use', [upgrade], initConfig(upgrade, stranger.publicKey, stranger.publicKey, 0));
eq('Config names the admin and the operator', [(await readConfig()).admin.toBase58(), (await readConfig()).operator.toBase58()], [admin.publicKey.toBase58(), operator.publicKey.toBase58()]);

console.log('\n2. Creating a season: the admin only, ids only grow');
const secret1 = crypto.randomBytes(32), secret2 = crypto.randomBytes(32), secret3 = crypto.randomBytes(32);
const t0 = now();
await refused('a stranger creates a season', 'NotAdmin', [stranger], createSeason(stranger, 1, t0 - 10, t0 + 600, sha(secret1)));
await refused('the operator creates a season', 'NotAdmin', [operator], createSeason(operator, 1, t0 - 10, t0 + 600, sha(secret1)));
await refused('the upgrade authority creates a season', 'NotAdmin', [upgrade], createSeason(upgrade, 1, t0 - 10, t0 + 600, sha(secret1)));
await must('the admin creates season 1 (Draft)', [admin], createSeason(admin, 1, t0 - 10, t0 + 600, sha(secret1)));
await refused('season id 0 / an id not above the last', 'BadSeasonId', [admin], createSeason(admin, 0, t0, t0 + 600, sha(secret1)));
await refused('season 1 again', 'already in use', [admin], createSeason(admin, 1, t0, t0 + 600, sha(secret1)));
await refused('the operator edits a draft', 'NotAdmin', [operator], seasonAdmin('edit_season', operator, 1, [i64(t0), i64(t0 + 600), sha(secret1)]));

console.log('\n3. Setup: the admin or the operator, never a stranger');
await refused('a stranger makes the season secret account', 'NotAdmin', [stranger], setupIxs(stranger, 1, secret1)[0]);
await refused('a stranger makes the ranking', 'NotAdmin', [stranger], setupIxs(stranger, 1, secret1)[2]);
for (const [i, x] of setupIxs(operator, 1, secret1).entries()) await must(`the operator sets up season 1 (${['secret account', 'secret', 'ranking', 'pool', 'monument', 'board'][i]})`, [operator], x);

console.log('\n4. Schedule and activate');
await refused('activate a Draft', 'BadSeasonState', [admin], activate(admin, 1, 0));
await refused('the operator schedules', 'NotAdmin', [operator], seasonAdmin('schedule_season', operator, 1));
await must('the admin schedules season 1', [admin], seasonAdmin('schedule_season', admin, 1));
await must('a player makes their town (Profile) and Tower', [player], ix('init_profile', [], [W(player.publicKey, true), W(profile), sys]), ix('init_tower', [], [W(player.publicKey, true), W(tower), sys]));
await refused('town play in a Scheduled season', 'NotCurrentSeason', [player], farmAct(1, 0, 2));
await must('anyone starts season 1 once its start came (the crank)', [stranger], activate(stranger, 1, 0));
await refused('activate season 1 again', 'BadSeasonState', [stranger], activate(stranger, 1, 0));
eq('Config: current 1, next none', [(await readConfig()).current, (await readConfig()).next], [1, 0]);

console.log('\n5. Playing in THE season, and the town turns over once');
await must('town play in season 1', [player], farmAct(1, 0, 2));
eq('the town is in season 1', (await farmSeason()).season, 1);

console.log('\n6. Season switching: a second season cannot be used while the first runs');
const t1 = now();
await must('the admin creates season 2 (starts in an hour)', [admin], createSeason(admin, 2, t1 + 3600, t1 + 7200, sha(secret2)));
for (const x of setupIxs(operator, 2, secret2)) await send([operator], x);
await must('the admin schedules season 2', [admin], seasonAdmin('schedule_season', admin, 2));
await must('the admin creates season 3', [admin], createSeason(admin, 3, t1 + 9000, t1 + 12000, sha(secret3)));
await refused('a second season queued next', 'NextSeasonTaken', [admin], seasonAdmin('schedule_season', admin, 3));
await refused('town play with season 2 (Scheduled)', 'NotCurrentSeason', [player], farmAct(2, 1, 0));
await refused('a Tower climb locked with season 2', 'NotCurrentSeason', [player], towerLock(2));
await refused('a Crack with season 2\'s board (Bright serial)', 'NotCurrentSeason', [player], crackReq(2));
await refused('a stranger starts season 2 early', 'TooEarly', [stranger], activate(stranger, 2, 1));
await refused('the operator starts season 2 early', 'TooEarly', [operator], activate(operator, 2, 1));
await refused('the admin starts season 2 while season 1 runs', 'CurrentSeasonRunning', [admin], activate(admin, 2, 1));
await refused('the admin starts season 2 without naming season 1', 'CurrentSeasonRunning', [admin], activate(admin, 2, 0));

console.log('\n7. Stale seasons: an old-style (legacy) season is refused for play, still wound up');
await refused('town play with the legacy season', 'AccountDiscriminatorMismatch', [player], farmAct(LEGACY_ID, 1, 0));
await refused('a Tower climb with the legacy season', 'AccountDiscriminatorMismatch', [player], towerLock(LEGACY_ID));
await must('close_season reads the legacy season (its end came)', [stranger], ix('close_season', [u32(LEGACY_ID)], [R(stranger.publicKey, true), R(seasonPda(LEGACY_ID)), W(pda('ranking', u32(LEGACY_ID)))]));
await refused('close_season on season 1 (still running)', 'SeasonRunning', [stranger], ix('close_season', [u32(1)], [R(stranger.publicKey, true), R(seasonPda(1)), W(setup(1).ranking)]));

console.log('\n8. Pause: the admin or the operator; resume: the admin only');
await refused('a stranger pauses', 'NotAdmin', [stranger], seasonCall('pause_season', stranger, 1));
await refused('pause season 2 (not the current one)', 'NotCurrentSeason', [operator], seasonCall('pause_season', operator, 2));
await must('the operator pauses season 1', [operator], seasonCall('pause_season', operator, 1));
await refused('town play while paused', 'SeasonPaused', [player], farmAct(1, 1, 0));
await refused('a Tower climb while paused', 'SeasonPaused', [player], towerLock(1));
await refused('the operator resumes', 'NotAdmin', [operator], seasonCall('resume_season', operator, 1));
await refused('a stranger resumes', 'NotAdmin', [stranger], seasonCall('resume_season', stranger, 1));
await must('the admin resumes', [admin], seasonCall('resume_season', admin, 1));
await must('town play again after the resume', [player], farmAct(1, 1, 0));

console.log('\n9. The end: notice, who, and final');
await refused('the operator moves the end', 'NotAdmin', [operator], seasonAdmin('set_season_end', operator, 1, [i64(now() + 30)]));
await refused('the admin ends it sooner without notice', 'NoticeTooShort', [admin], seasonAdmin('set_season_end', admin, 1, [i64(now() + 30)]));
await must('the admin extends it', [admin], seasonAdmin('set_season_end', admin, 1, [i64(now() + 900)]));
await refused('a stranger ends it before its time', 'NotAdmin', [stranger], seasonCall('end_season', stranger, 1));
await refused('the operator ends it unilaterally', 'NotAdmin', [operator], seasonCall('end_season', operator, 1));
await must('the admin ends season 1', [admin], seasonCall('end_season', admin, 1));
eq('season 1 is Ended (4) and its end moved to now', (await seasonState(1)).state, 4);
await refused('town play in the ended season', 'SeasonOver', [player], farmAct(1, 2, 4));
for (const [n, by] of [['resume_season', admin], ['pause_season', admin]] as const) await refused(`${n} on an ended season`, 'BadSeasonState', [by], seasonCall(n, by, 1));
await refused('schedule an ended season', 'BadSeasonState', [admin], seasonAdmin('schedule_season', admin, 1));
await refused('cancel an ended season', 'BadSeasonState', [admin], seasonAdmin('cancel_season', admin, 1));
await refused('move an ended season\'s end', 'BadSeasonState', [admin], seasonAdmin('set_season_end', admin, 1, [i64(now() + 9000)]));

console.log('\n10. The next season; the town turns over once, the old season is refused');
await refused('a stranger still cannot start season 2 early', 'TooEarly', [stranger], activate(stranger, 2, 1));
await must('the admin starts season 2 early (season 1 is over)', [admin], activate(admin, 2, 1));
eq('Config: current 2', (await readConfig()).current, 2);
await refused('town play with the old season 1', 'NotCurrentSeason', [player], farmAct(1, 2, 4));
await refused('a Tower climb with the old season 1', 'NotCurrentSeason', [player], towerLock(1));
await refused('the season turn without its roll (farm_act)', 'NeedsRequest', [player], farmAct(2, 2, 4));
await refused('the season turn through farm_request with the old season 1', 'NotCurrentSeason', [player], ix('farm_request', [u32(3), Buffer.from([0, 1, 0])], [R(player.publicKey, true), W(profile), R(seasonPda(1)), W(pda('monument', u32(1))), R(pda('monument', u32(0))), W(VRF_QUEUE), R(pda('identity')), R(VRF_PROGRAM), R(SLOT_HASHES), sys, R(config)]));
try { await farmTurn(2, 1, admin, Buffer.from([0, 2, 4])); ok('town play in season 2 (the turn, with its roll)'); } catch (e) { bad('town play in season 2', errLines(e)); }
const f2 = await farmSeason();
eq('the town turned over from season 1 to season 2', [f2.season, f2.rollover?.from, f2.rollover?.to], [2, '1', '2']);
await refused('activate season 1 again (ended for good)', 'BadSeasonState', [admin], activate(admin, 1, 2));

console.log('\n11. Admin hand-over (two steps) and the operator\'s limits');
await refused('the operator proposes a new admin', 'NotAdmin', [operator], cfgAdmin('propose_admin', operator, [operator.publicKey.toBuffer()]));
await refused('the operator names an operator', 'NotAdmin', [operator], cfgAdmin('set_operator', operator, [stranger.publicKey.toBuffer()]));
await must('the admin proposes admin2', [admin], cfgAdmin('propose_admin', admin, [admin2.publicKey.toBuffer()]));
await refused('a stranger accepts', 'NotAdmin', [stranger], ix('accept_admin', [], [R(stranger.publicKey, true), W(config)]));
await refused('admin2 cannot act before accepting', 'NotAdmin', [admin2], createSeason(admin2, 4, now() + 99999, now() + 199999, sha(secret3)));
await must('admin2 accepts', [admin2], ix('accept_admin', [], [R(admin2.publicKey, true), W(config)]));
await refused('the old admin creates a season', 'NotAdmin', [admin], createSeason(admin, 4, now() + 99999, now() + 199999, sha(secret3)));
await must('admin2 cancels draft season 3', [admin2], seasonAdmin('cancel_season', admin2, 3));
await refused('schedule a cancelled season', 'BadSeasonState', [admin2], seasonAdmin('schedule_season', admin2, 3));
// a pool shard may be added while the season runs (a full season gets another; check_pool_setup), only in order
// (layout 8: init_pool needs shard == GameSeason.pools): a gap is refused, the next one goes in
await refused('the operator adds a pool shard with a gap to a running season', 'WrongShard', [operator], ix('init_pool', [u32(2), u16(2)], [W(operator.publicKey, true), W(pda('pool', u32(2), u16(2))), sys, R(config), W(seasonPda(2))]));
await must('the operator adds the next pool shard to a running season', [operator], ix('init_pool', [u32(2), u16(1)], [W(operator.publicKey, true), W(pda('pool', u32(2), u16(1))), sys, R(config), W(seasonPda(2))]));

console.log('\n12. The crank: it ends a season whose end came, and starts the next');
await must("admin2 moves season 2's end earlier, with the notice", [admin2], seasonAdmin('set_season_end', admin2, 2, [i64(now() + 65)]));
const t2 = now();
await must('admin2 creates season 5 (starts in 5 s)', [admin2], createSeason(admin2, 5, t2 + 5, t2 + 9999, sha(secret3)));
for (const x of setupIxs(operator, 5, secret3)) await send([operator], x);
await must('admin2 schedules season 5', [admin2], seasonAdmin('schedule_season', admin2, 5));
await sleep(6_000);
await refused("the crank cannot replace season 2 while it runs (season 5's start came)", 'CurrentSeasonRunning', [stranger], activate(stranger, 5, 2));
await refused('the crank cannot end season 2 before its end', 'NotAdmin', [stranger], seasonCall('end_season', stranger, 2));
const wait = (await seasonState(2)).end - now() + 2;
console.log(`  (waiting ${wait} s for season 2's end)`);
await sleep(wait * 1000);
await refused("town play once season 2's end came, before any crank", 'SeasonOver', [player], farmAct(2, 1, 0));
await must('anyone cranks: season 2 ends, season 5 starts', [stranger], activate(stranger, 5, 2));
eq('season 2 Ended, Config current 5', [(await seasonState(2)).state, (await readConfig()).current], [4, 5]);
try { await farmTurn(5, 2, admin2, Buffer.from([1, 4])); ok('town play in season 5 (the town turns over again, once)'); } catch (e) { bad('town play in season 5', errLines(e)); }
const f5 = await farmSeason();
eq('the town turned over from season 2 to season 5', [f5.season, f5.rollover?.from, f5.rollover?.to], [5, '2', '5']);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
