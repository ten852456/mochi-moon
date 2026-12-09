// Make the program's Config once on a cluster (docs/design/SEASON-ADMIN.md §6 step 2): only the program's upgrade
// authority may (init_config checks the ProgramData). It names the Game Admin and the TEE Operator (public keys only:
// their keys never come here) and the minimum notice for an earlier season end (24 h; no setter: fixed until a
// program upgrade). A Config that already exists is only read: the script refuses if it names another admin.
//   UPGRADE_KEY=<upgrade authority keypair file> node onchain/scripts/devnet-config.mjs <program id> <game admin> <operator> [rpc]
import fs from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { lifecycle } from './season-lifecycle.mjs';

const [programId, adminKey, operatorKey, rpc = 'https://api.devnet.solana.com'] = process.argv.slice(2);
if (!programId || !adminKey || !operatorKey) throw new Error('usage: devnet-config.mjs <program id> <game admin> <operator> [rpc]');
const file = process.env.UPGRADE_KEY;
if (!file) throw new Error('set UPGRADE_KEY=<upgrade authority keypair file>');
const upgrade = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
const c = new Connection(rpc, 'confirmed');
const LC = lifecycle(c, new PublicKey(programId));
const NOTICE = 24 * 3600;
const before = await LC.readConfig();
const cfg = await LC.ensureConfig(upgrade, { publicKey: new PublicKey(adminKey) }, { publicKey: new PublicKey(operatorKey) }, NOTICE);
console.log(before ? 'Config already there' : 'Config made', LC.config.toBase58());
console.log({ admin: cfg.admin.toBase58(), operator: cfg.operator.toBase58(), pendingAdmin: cfg.pending.toBase58(), current: cfg.current, next: cfg.next, count: cfg.count, minEndNotice: cfg.notice });
