// Game Admin (or TEE Operator): a season's public accounts that its setup is missing: the town monument (kind 6) and
// the Tower board (kind 9). For each one missing: init on Solana, delegate to the TEE, public permission there.
// Season lifecycle (docs/design/SEASON-ADMIN.md): these are set up while the season is Draft or Scheduled (the program
// refuses them once it runs, and activate_season refuses a season without them), so the season is the queued one
// (Config.next) unless SEASON=<id> names a Draft one. A season made before the Config (a legacy season) is never
// played again and gets nothing here.
//   ADMIN_KEY=<Game Admin or TEE Operator keypair> [SEASON=<id>] npx tsx onchain/scripts/season-monument.mts
// Program, TEE and validator come from src/web/public/chain.json.
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { lifecycle, STATE } from './season-lifecycle.mjs';

const cfg = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
const PROGRAM = new PublicKey(cfg.program), TEE = cfg.tee;
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'), PERM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999'), MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY!, 'utf8'))));
const base = new Connection(cfg.rpc, 'confirmed');
const LC = lifecycle(base, PROGRAM);
const config = await LC.readConfig();
if (!config) throw new Error('no Config on this program (init_config, by the upgrade authority)');
if (!config.admin.equals(admin.publicKey) && !config.operator.equals(admin.publicKey)) throw new Error('ADMIN_KEY is neither the Game Admin nor the TEE Operator');
const SEASON = Number(process.env.SEASON ?? config.next);
if (!SEASON) throw new Error('no season queued (Config.next): pass SEASON=<id> of a Draft season');
const season = await LC.readSeason(SEASON).catch(() => null);
if (!season || (season.state !== STATE.DRAFT && season.state !== STATE.SCHEDULED)) throw new Error(`season ${SEASON} is not being set up (Draft / Scheduled): ${season ? `state ${season.state}` : 'not a GameSeason'}`);

const disc = (n: string) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (s: Buffer[], p = PROGRAM) => PublicKey.findProgramAddressSync(s, p)[0];
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const mk = (n: string, d: Buffer[], keys: ReturnType<typeof W>[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(n), ...d]) });
const accounts = [
  { name: 'monument', kind: 6, init: LC.ix.initMonument(admin.publicKey, SEASON), acc: pda([Buffer.from('monument'), u32(SEASON)]) },
  { name: 'Tower board', kind: 9, init: LC.ix.initBoard(admin.publicKey, SEASON), acc: pda([Buffer.from('tboard'), u32(SEASON)]) },
];
async function send(c: Connection, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs); tx.feePayer = admin.publicKey; tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.sign(admin);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 100; i++) { const st = (await c.getSignatureStatuses([sig])).value[0]; if (st?.err) throw new Error(JSON.stringify(st.err)); if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return sig; await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('timeout');
}
const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${admin.publicKey.toBase58()}`)).json();
const tok = (await (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: admin.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(ed25519.sign(Buffer.from(ch.challenge), admin.secretKey.subarray(0, 32))) }) })).json()).token;
const tee = new Connection(`${TEE}?token=${tok}`, 'confirmed');
for (const { name, kind, init, acc } of accounts) {
  const args = [Buffer.from([kind]), u32(SEASON), Buffer.from([0, 0])];
  if (await base.getAccountInfo(acc)) {
    console.log(name, 'already made', acc.toBase58());
    continue;
  }
  // delegate: the Config (none here: only the season secret's delegation names it) sits after the validator, before
  // the accounts the #[delegate] macro appends (lib.rs test delegate_account_order)
  await send(base, [
    init,
    mk('delegate', args, [R(admin.publicKey, true), R(PROGRAM), W(pda([Buffer.from('buffer'), acc.toBuffer()])), W(pda([Buffer.from('delegation'), acc.toBuffer()], DLP)), W(pda([Buffer.from('delegation-metadata'), acc.toBuffer()], DLP)), W(acc), R(new PublicKey(cfg.validator)), R(PROGRAM), R(PROGRAM), R(DLP), R(SystemProgram.programId)]),
  ]);
  console.log(name, 'created + delegated', acc.toBase58());
  for (let i = 0; i < 30; i++) {
    try { await send(tee, [mk('set_permission', args, [W(admin.publicKey, true), R(PROGRAM), W(acc), W(pda([Buffer.from('permission:'), acc.toBuffer()], PERM)), R(PERM), W(VAULT), R(MAGIC), R(PROGRAM)])]); console.log(name, 'public permission set'); break; }
    catch (e) { console.log('waiting for the delegation…', String(e).slice(0, 80)); await new Promise((r) => setTimeout(r, 4000)); }
  }
  console.log(name, 'readable by anyone on the TEE:', !!(await new Connection(`${TEE}?token=${tok}`).getAccountInfo(acc)));
}
