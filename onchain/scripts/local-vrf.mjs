// LOCAL VALIDATOR ONLY: stands in for the MagicBlock VRF oracle for mochi-game built with `--features local`.
// Follows the program's Config (the season it names now; onchain/.local-season.json from chain-setup.mjs gives the
// program, RPC and admin key). Polls every Player account (each in its own season: a request sent in a season that has
// just been replaced still lands, as the oracle's would) and answers
//   - a run start waiting for randomness (status WAIT_VRF)  → local_vrf(random 32 bytes, run_no)
//   - a pending action request (pend_state 1)                → local_apply(random 32 bytes, req)
// and every Profile and Tower (stage 1 / 3):
//   - a town request waiting for its roll (Profile pend_state 1) → local_farm_apply(random 32 bytes, req)
//     (a town turning over from the season before passes that season's monument: the season the Config named before)
//   - a counted Tower climb waiting for its seed (Tower state 1)  → local_tower_seed(random 32 bytes, climb_no)
//   - an equipment roll waiting (Gear req_kind)                  → local_gear_apply(random 32 bytes, req)
//   - a Seal's Crack step waiting for its roll (store crack_state 1) → local_crack_apply(random 32 bytes, req)
// with fresh crypto randomness, signed by the season admin. On devnet / mainnet the VRF program does this.
//   node onchain/scripts/local-vrf.mjs [--once]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../.local-season.json', import.meta.url)));
const PROGRAM = new PublicKey(cfg.program);
const c = new Connection(cfg.rpc, 'confirmed');
const admin = Keypair.fromSecretKey(Uint8Array.from(cfg.admin));
const once = process.argv.includes('--once');
const disc = (n) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pda = (s) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
/** a season's accounts */
const S = (id) => ({
  season: pda([Buffer.from('season'), u32(id)]), ss: pda([Buffer.from('season_secret'), u32(id)]), runs: [0, 1].map((r) => pda([Buffer.from('runs'), u32(id), u16(r)])),
  rank: pda([Buffer.from('ranking'), u32(id)]), tboard: pda([Buffer.from('tboard'), u32(id)]), monument: pda([Buffer.from('monument'), u32(id)]),
});
const CONFIG = pda([Buffer.from('config')]);
/** Config.current_season (season.rs: disc 8, version, bump, flags, 3 keys, then current u32) */
const readCurrent = async () => { const a = await c.getAccountInfo(CONFIG, 'confirmed').catch(() => null); return a ? a.data.readUInt32LE(12 + 96) : 0; };
let current = 0, prevSeason = cfg.prevSeason ?? 0;
const W = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
// Player layout 9 (+8 discriminator): see programs/mochi-game Player
const OFF = { owner: 8 + 40, season: 8 + 204, runNo: 8 + 208, pendReq: 8 + 236, status: 8 + 253, pendCode: 8 + 260, pendState: 8 + 263, rules: 8 + 6404, candN: 8 + 6706, cand: 8 + 6716 };
const PLAYER_DISC = crypto.createHash('sha256').update('account:Player').digest().subarray(0, 8);
const PROFILE_DISC = crypto.createHash('sha256').update('account:Profile').digest().subarray(0, 8);
/** Gear (gear.rs): offsets with the discriminator */
const GEAR = { req: 52, reqKind: 76 };
const GEAR_DISC = crypto.createHash('sha256').update('account:Gear').digest().subarray(0, 8);
const TOWER_DISC = crypto.createHash('sha256').update('account:Tower').digest().subarray(0, 8);
// Profile (town.rs) and Tower (climb.rs) offsets, +8 discriminator
const PROF = { pendReq: 8 + 100, pendState: 8 + 116 };
const TOW = { climbNo: 8 + 100, state: 8 + 142, crackReq: 8 + 2576 + 24, crackState: 8 + 2576 + 65 };
const ofKind = (disc) => c.getProgramAccounts(PROGRAM, { filters: [{ memcmp: { offset: 0, bytes: disc.toString('base64'), encoding: 'base64' } }] }).catch(() => []);
async function send(name, data, keys) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) }));
  tx.feePayer = admin.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(admin);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const r = await c.confirmTransaction(sig, 'confirmed');
  // a failed transaction confirms too: report it (and answer again on the next pass)
  if (r.value.err) throw new Error(`${name} failed: ${JSON.stringify(r.value.err)} (${sig})`);
  return r;
}
const answered = new Set();
console.log('local VRF responder · program', PROGRAM.toBase58(), '· admin', admin.publicKey.toBase58());
for (;;) {
  const now = await readCurrent();
  if (now && now !== current) {
    if (current) prevSeason = current;
    current = now;
    console.log('season', current, '(the Config names it)');
  }
  const accs = await c.getProgramAccounts(PROGRAM, { filters: [{ memcmp: { offset: 0, bytes: PLAYER_DISC.toString('base64'), encoding: 'base64' } }] }).catch(() => []);
  for (const { pubkey, account } of accs) {
    const d = account.data;
    const id = d.readUInt32LE(OFF.season);
    const { season, ss } = S(id), runs = S(id).runs[d[OFF.rules] === 1 ? 1 : 0];
    const owner = new PublicKey(d.subarray(OFF.owner, OFF.owner + 32));
    const sec = pda([Buffer.from('secret'), u32(id), owner.toBuffer()]);
    if (d[OFF.status] === 5) {
      const key = `run:${pubkey}:${d.readUInt32LE(OFF.runNo)}`;
      if (answered.has(key)) continue;
      answered.add(key);
      await send('local_vrf', [crypto.randomBytes(32), u32(d.readUInt32LE(OFF.runNo))], [W(admin.publicKey, true), R(season), W(pubkey), W(sec), R(ss), R(runs)]).then(() => console.log('answered run start', key)).catch((e) => console.error(key, e.message));
    } else if (d[OFF.pendState] === 1) {
      const key = `req:${pubkey}:${d.readUInt32LE(OFF.pendReq)}`;
      if (answered.has(key)) continue;
      answered.add(key);
      // a fight reads the Builds of the wallets rolled for it, in order
      const met = d[OFF.pendCode] === 10 ? Array.from({ length: d[OFF.candN] }, (_, i) => R(pda([Buffer.from('builds'), u32(id), d.subarray(OFF.cand + 32 * i, OFF.cand + 32 * i + 32)]))) : [];
      await send('local_apply', [crypto.randomBytes(32), u32(d.readUInt32LE(OFF.pendReq))], [R(admin.publicKey, true), R(season), W(pubkey), W(sec), R(runs), ...met]).then(() => console.log('answered request', key)).catch((e) => { answered.delete(key); console.error(key, e.message); });
    }
  }
  if (!current) { if (once) break; await new Promise((r) => setTimeout(r, 300)); continue; }
  const { season, monument, tboard } = S(current), prevMonument = prevSeason ? S(prevSeason).monument : monument;
  for (const { pubkey, account } of await ofKind(PROFILE_DISC)) {
    const d = account.data;
    if (d[PROF.pendState] !== 1) continue;
    const key = `town:${pubkey}:${d.readUInt32LE(PROF.pendReq)}`;
    if (answered.has(key)) continue;
    answered.add(key);
    // the program checks the previous monument only on a season turn: try this season's, then the season before's
    const apply = (prev) => send('local_farm_apply', [crypto.randomBytes(32), u32(d.readUInt32LE(PROF.pendReq))], [R(admin.publicKey, true), W(pubkey), R(season), W(monument), R(prev)]);
    await apply(monument).catch((e) => (prevMonument.equals(monument) ? Promise.reject(e) : apply(prevMonument)))
      .then(() => console.log('answered town request', key)).catch((e) => console.error(key, e.message));
  }
  for (const { pubkey, account } of await ofKind(GEAR_DISC)) {
    const d = account.data;
    if (!d[GEAR.reqKind]) continue;
    const key = `gear:${pubkey}:${d.readUInt32LE(GEAR.req)}`;
    if (answered.has(key)) continue;
    answered.add(key);
    await send('local_gear_apply', [crypto.randomBytes(32), u32(d.readUInt32LE(GEAR.req))], [R(admin.publicKey, true), R(season), W(pubkey)]).then(() => console.log('answered equipment roll', key)).catch((e) => console.error(key, e.message));
  }
  for (const { pubkey, account } of await ofKind(TOWER_DISC)) {
    const d = account.data;
    if (d.length > TOW.crackState && d[TOW.crackState] === 1) {
      const key = `crack:${pubkey}:${d.readUInt32LE(TOW.crackReq)}`;
      if (!answered.has(key)) {
        answered.add(key);
        await send('local_crack_apply', [crypto.randomBytes(32), u32(d.readUInt32LE(TOW.crackReq))], [R(admin.publicKey, true), R(season), W(pubkey), W(tboard)]).then(() => console.log('answered crack', key)).catch((e) => console.error(key, e.message));
      }
    }
    if (d[TOW.state] !== 1) continue;
    const key = `tower:${pubkey}:${d.readUInt32LE(TOW.climbNo)}`;
    if (answered.has(key)) continue;
    answered.add(key);
    await send('local_tower_seed', [crypto.randomBytes(32), u32(d.readUInt32LE(TOW.climbNo))], [R(admin.publicKey, true), R(season), W(pubkey)]).then(() => console.log('answered tower seed', key)).catch((e) => console.error(key, e.message));
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, 300));
}
