// Local on-chain mode for the real UI: starts the next season (7 days) through the season lifecycle
// (docs/design/SEASON-ADMIN.md) on a LOCAL validator running mochi-game built with `--features local`, and writes
//   src/web/public/chain-local.json   (rpc, program, season, shard) for the UI (`?chain=1&net=local`)
//   onchain/.local-season.json        (game admin key + season) for local-vrf.mjs, which answers the randomness
// Run from the repo root:
//   node onchain/scripts/chain-setup.mjs --authority    makes (once) and prints the local upgrade authority key, for
//                                                       the validator's --upgradeable-program (README "Local validator")
//   node onchain/scripts/chain-setup.mjs [program] [rpc]
// The first run makes the Config (only the program's upgrade authority may: onchain/.local-upgrade.json) and names a
// local Game Admin (onchain/.local-admin.json; the operator key, onchain/.local-operator.json, is not used locally). Every run then: create → set up (season secret,
// ranking, pool shard 0, monument, Tower board) → schedule → end the running season, if any → activate.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js';

const keyFile = (name) => {
  const url = new URL(`../${name}`, import.meta.url);
  if (!fs.existsSync(url)) fs.writeFileSync(url, JSON.stringify([...Keypair.generate().secretKey]));
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(url, 'utf8'))));
};
const upgrade = keyFile('.local-upgrade.json');
if (process.argv[2] === '--authority') {
  console.log(upgrade.publicKey.toBase58());
  process.exit(0);
}
const admin = keyFile('.local-admin.json');

const [programId = '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r', rpc = 'http://127.0.0.1:18899'] = process.argv.slice(2);
const PROGRAM = new PublicKey(programId);
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const c = new Connection(rpc, 'confirmed');
const sha = (...x) => crypto.createHash('sha256').update(Buffer.concat(x.map((y) => Buffer.from(y)))).digest();
const disc = (n) => sha('global:' + n).subarray(0, 8);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const pda = (s) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
const W = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const send = (name, data, keys, signer = admin) => sendAndConfirmTransaction(c, new Transaction().add(new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) })), [signer]);
for (const k of [upgrade, admin]) if ((await c.getBalance(k.publicKey)) < 2e9) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 10e9), 'confirmed');

// the Config: once, by the program's upgrade authority
const config = pda([Buffer.from('config')]);
if (!(await c.getAccountInfo(config))) {
  const programData = PublicKey.findProgramAddressSync([PROGRAM.toBuffer()], LOADER)[0];
  const pd = await c.getAccountInfo(programData);
  if (!pd) throw new Error('the program is not loaded as upgradeable: start the validator with --upgradeable-program <id> <so> ' + upgrade.publicKey.toBase58());
  // ProgramData: u32 tag, u64 slot, Option<Pubkey> authority
  if (pd.data[12] !== 1 || !new PublicKey(pd.data.subarray(13, 45)).equals(upgrade.publicKey)) throw new Error('the program\'s upgrade authority is not ' + upgrade.publicKey.toBase58() + ' (node onchain/scripts/chain-setup.mjs --authority)');
  // a 60 s notice for an earlier end on a local validator (devnet / mainnet: 24 h)
  // the operator must not be the admin (the program refuses it); locally the admin does the operator's setup too
  await send('init_config', [admin.publicKey.toBuffer(), keyFile('.local-operator.json').publicKey.toBuffer(), i64(60)], [W(upgrade.publicKey, true), W(config), R(programData), sys], upgrade);
  console.log('Config made · game admin', admin.publicKey.toBase58());
}
const cfgData = (await c.getAccountInfo(config)).data;
const o = 8 + 4;
if (!new PublicKey(cfgData.subarray(o, o + 32)).equals(admin.publicKey)) throw new Error('the Config\'s admin is not onchain/.local-admin.json: start the validator with --reset');
const current = cfgData.readUInt32LE(o + 96), count = cfgData.readUInt32LE(o + 104);
const season = count + 1, shard = 0;
const seasonPda = (id) => pda([Buffer.from('season'), u32(id)]);
const now = Math.floor(Date.now() / 1000);
const seasonSecret = crypto.randomBytes(32);
const S = seasonPda(season), ss = pda([Buffer.from('season_secret'), u32(season)]);
const ranking = pda([Buffer.from('ranking'), u32(season)]), pool = pda([Buffer.from('pool'), u32(season), u16(shard)]);
const monument = pda([Buffer.from('monument'), u32(season)]), board = pda([Buffer.from('tboard'), u32(season)]);
await send('create_season', [u32(season), i64(now), i64(now + 7 * 86400), sha(seasonSecret), Buffer.alloc(32)], [W(admin.publicKey, true), W(config), W(S), sys]);
await send('init_season_secret', [u32(season)], [W(admin.publicKey, true), R(S), W(ss), sys, R(config)]);
await send('set_season_secret', [seasonSecret], [W(admin.publicKey, true), R(S), W(ss), R(config)]);
await send('init_ranking', [u32(season)], [W(admin.publicKey, true), W(ranking), sys, R(config), R(S)]);
await send('init_pool', [u32(season), u16(shard)], [W(admin.publicKey, true), W(pool), sys, R(config), R(S)]);
await send('init_monument', [u32(season)], [W(admin.publicKey, true), W(monument), sys, R(config), R(S)]);
await send('init_tower_board', [u32(season)], [W(admin.publicKey, true), W(board), sys, R(config), R(S)]);
await send('schedule_season', [], [R(admin.publicKey, true), W(config), W(S)]);
// a running season ends first (the admin may end it at any time; an ended season never comes back)
if (current) {
  const st = (await c.getAccountInfo(seasonPda(current))).data[8 + 32 + 4 + 8 + 8 + 32 + 1];
  if (st === 2 || st === 3) await send('end_season', [], [R(admin.publicKey, true), W(config), W(seasonPda(current))]);
}
await send('activate_season', [], [R(admin.publicKey, true), W(config), W(S), current ? W(seasonPda(current)) : R(PROGRAM), R(ss), R(ranking), R(pool), R(monument), R(board)]);
// the Moon Market's shards (market.rs MARKET_SHARDS; made once, for every season)
for (let shard = 0; shard < 4; shard++) {
  const m = pda([Buffer.from('market'), u16(shard)]);
  if (!(await c.getAccountInfo(m))) await send('init_market', [u16(shard)], [W(admin.publicKey, true), W(m), sys]);
}
const cfgPath = new URL('../../src/web/public/chain-local.json', import.meta.url);
fs.writeFileSync(cfgPath, JSON.stringify({ mode: 'local', rpc, program: programId, season, shard }, null, 2) + '\n');
// prevSeason: local-vrf.mjs passes its monument when a town turns over from it into this season
fs.writeFileSync(new URL('../.local-season.json', import.meta.url), JSON.stringify({ rpc, program: programId, season, prevSeason: current, shard, admin: [...admin.secretKey] }));
console.log('season', season, current ? `(after season ${current}, now ended)` : '', 'active · wrote', cfgPath.pathname, '+ onchain/.local-season.json · now run: node onchain/scripts/local-vrf.mjs');
