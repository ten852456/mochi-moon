// Local on-chain mode for the real UI: starts the next season (7 days) through the season lifecycle
// (docs/design/SEASON-ADMIN.md, season-lifecycle.mjs) on a LOCAL validator running mochi-game built with
// `--features local`, and writes
//   src/web/public/chain-local.json   (rpc, program, shard) for the UI (`?chain=1&net=local`; the UI reads the season
//                                     from the Config, never from this file)
//   onchain/.local-season.json        (game admin key + season) for local-vrf.mjs, which answers the randomness
// Run from the repo root:
//   node onchain/scripts/chain-setup.mjs --authority    makes (once) and prints the local upgrade authority key, for
//                                                       the validator's --upgradeable-program (README "Local validator")
//   node onchain/scripts/chain-setup.mjs [program] [rpc]
// The first run makes the Config (only the program's upgrade authority may: onchain/.local-upgrade.json) and names a
// local Game Admin (onchain/.local-admin.json; the operator key, onchain/.local-operator.json, is not used locally).
// Every run then: create → set up (season secret, ranking, pool shard 0, monument, Tower board) → schedule → end the
// running season, if any → activate.
import fs from 'node:fs';
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js';
import { lifecycle, localKeys } from './season-lifecycle.mjs';
import crypto from 'node:crypto';

const { upgrade, admin, operator } = localKeys();
if (process.argv[2] === '--authority') {
  console.log(upgrade.publicKey.toBase58());
  process.exit(0);
}
const [programId = '7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r', rpc = 'http://127.0.0.1:18899'] = process.argv.slice(2);
const PROGRAM = new PublicKey(programId);
const c = new Connection(rpc, 'confirmed');
for (const k of [upgrade, admin]) if ((await c.getBalance(k.publicKey)) < 2e9) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 10e9), 'confirmed');

const L = lifecycle(c, PROGRAM);
// a 60 s notice for an earlier end on a local validator (devnet / mainnet: 24 h)
if (!(await L.readConfig())) console.log('Config made · game admin', (await L.ensureConfig(upgrade, admin, operator, 60)).admin.toBase58());
else await L.ensureConfig(upgrade, admin, operator);
const s = await L.startSeason(admin, { days: 7 });
const season = s.id, shard = 0, current = s.previous;

// the Moon Market's shards (market.rs MARKET_SHARDS; made once, for every season)
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
for (let m = 0; m < 4; m++) {
  const acc = PublicKey.findProgramAddressSync([Buffer.from('market'), u16(m)], PROGRAM)[0];
  if (!(await c.getAccountInfo(acc))) {
    const data = Buffer.concat([crypto.createHash('sha256').update('global:init_market').digest().subarray(0, 8), u16(m)]);
    const keys = [{ pubkey: admin.publicKey, isSigner: true, isWritable: true }, { pubkey: acc, isSigner: false, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }];
    await sendAndConfirmTransaction(c, new Transaction().add(new TransactionInstruction({ programId: PROGRAM, keys, data })), [admin]);
  }
}
const cfgPath = new URL('../../src/web/public/chain-local.json', import.meta.url);
fs.writeFileSync(cfgPath, JSON.stringify({ mode: 'local', rpc, program: programId, shard }, null, 2) + '\n');
// prevSeason: local-vrf.mjs passes its monument when a town turns over from it into this season
fs.writeFileSync(new URL('../.local-season.json', import.meta.url), JSON.stringify({ rpc, program: programId, season, prevSeason: current, shard, admin: [...admin.secretKey] }));
console.log('season', season, current ? `(after season ${current}, now ended)` : '', 'active · wrote', cfgPath.pathname, '+ onchain/.local-season.json · now run: node onchain/scripts/local-vrf.mjs');
