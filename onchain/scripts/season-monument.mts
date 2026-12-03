// Admin: the town monument of a season that was made before monuments existed (devnet-e2e.mts --ui makes one with
// every new UI season). Reads program / season / TEE from src/web/public/chain.json: init_monument on Solana,
// delegate (kind 6) to the TEE, public permission there. ADMIN_KEY=<season admin keypair> npx tsx onchain/scripts/season-monument.mts
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
const cfg = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
const PROGRAM = new PublicKey(cfg.program), SEASON: number = cfg.season, TEE = cfg.tee;
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'), PERM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999'), MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY!, 'utf8'))));
const disc = (n: string) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (s: Buffer[], p = PROGRAM) => PublicKey.findProgramAddressSync(s, p)[0];
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const mk = (n: string, d: Buffer[], keys: ReturnType<typeof W>[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(n), ...d]) });
const mon = pda([Buffer.from('monument'), u32(SEASON)]);
const args = [Buffer.from([6]), u32(SEASON), Buffer.from([0, 0])];
async function send(c: Connection, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs); tx.feePayer = admin.publicKey; tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.sign(admin);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 100; i++) { const st = (await c.getSignatureStatuses([sig])).value[0]; if (st?.err) throw new Error(JSON.stringify(st.err)); if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return sig; await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('timeout');
}
const base = new Connection(cfg.rpc, 'confirmed');
if (!(await base.getAccountInfo(mon))) {
  await send(base, [
    mk('init_monument', [u32(SEASON)], [W(admin.publicKey, true), W(mon), R(SystemProgram.programId)]),
    mk('delegate', args, [R(admin.publicKey, true), R(PROGRAM), W(pda([Buffer.from('buffer'), mon.toBuffer()])), W(pda([Buffer.from('delegation'), mon.toBuffer()], DLP)), W(pda([Buffer.from('delegation-metadata'), mon.toBuffer()], DLP)), W(mon), R(new PublicKey(cfg.validator)), R(PROGRAM), R(DLP), R(SystemProgram.programId)]),
  ]);
  console.log('monument created + delegated', mon.toBase58());
}
const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${admin.publicKey.toBase58()}`)).json();
const tok = (await (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: admin.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(ed25519.sign(Buffer.from(ch.challenge), admin.secretKey.subarray(0, 32))) }) })).json()).token;
const tee = new Connection(`${TEE}?token=${tok}`, 'confirmed');
for (let i = 0; i < 30; i++) {
  try { await send(tee, [mk('set_permission', args, [W(admin.publicKey, true), R(PROGRAM), W(mon), W(pda([Buffer.from('permission:'), mon.toBuffer()], PERM)), R(PERM), W(VAULT), R(MAGIC)])]); console.log('public permission set'); break; }
  catch (e) { console.log('waiting for the delegation…', String(e).slice(0, 80)); await new Promise((r) => setTimeout(r, 4000)); }
}
console.log('monument readable by anyone on the TEE:', !!(await new Connection(`${TEE}?token=${tok}`).getAccountInfo(mon)));
