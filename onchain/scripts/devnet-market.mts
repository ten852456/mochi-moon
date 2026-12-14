// The Moon Market's shards on a cluster (market.rs MARKET_SHARDS; made once, for every season, by any payer): for each
// one missing, init on Solana, delegate to the TEE, public permission there (as season-monument.mts does for a season's
// monument and Tower board). A shard that exists is only checked (delegated? readable on the TEE?).
//   ADMIN_KEY=<payer keypair> npx tsx onchain/scripts/devnet-market.mts
// Program, TEE and validator come from src/web/public/chain.json.
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

const MARKET_SHARDS = 4, K_MARKET = 10;
const cfg = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
const PROGRAM = new PublicKey(cfg.program), TEE = cfg.tee;
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'), PERM = new PublicKey('ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1');
const VAULT = new PublicKey('MagicVau1t999999999999999999999999999999999'), MAGIC = new PublicKey('Magic11111111111111111111111111111111111111');
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY!, 'utf8'))));
const base = new Connection(cfg.rpc, 'confirmed');
/** devnet's public RPC answers 429 under load: try again a few times */
async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) { if (i >= 8 || !/429|Too Many|fetch failed|timeout/i.test(String(e))) throw e; await new Promise((r) => setTimeout(r, 1000 * 2 ** Math.min(i, 4))); }
  }
}

const disc = (n: string) => crypto.createHash('sha256').update('global:' + n).digest().subarray(0, 8);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pda = (s: Buffer[], p = PROGRAM) => PublicKey.findProgramAddressSync(s, p)[0];
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const mk = (n: string, d: Buffer[], keys: ReturnType<typeof W>[]) => new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(n), ...d]) });
async function send(c: Connection, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs); tx.feePayer = admin.publicKey; tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.sign(admin);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 100; i++) { const st = (await c.getSignatureStatuses([sig])).value[0]; if (st?.err) throw new Error(JSON.stringify(st.err)); if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return sig; await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('timeout');
}
console.log('program', PROGRAM.toBase58(), 'payer', admin.publicKey.toBase58(), 'balance', (await base.getBalance(admin.publicKey)) / LAMPORTS_PER_SOL);
const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${admin.publicKey.toBase58()}`)).json();
const tok = (await (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: admin.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(ed25519.sign(Buffer.from(ch.challenge), admin.secretKey.subarray(0, 32))) }) })).json()).token;
const tee = new Connection(`${TEE}?token=${tok}`, 'confirmed');
const open = new Connection(TEE, 'confirmed'); // no token: what a stranger (the game page before login) reads

for (let m = 0; m < MARKET_SHARDS; m++) {
  const acc = pda([Buffer.from('market'), u16(m)]);
  // delegate / set_permission args: kind, season (unused for a shard), shard
  const args = [Buffer.from([K_MARKET]), Buffer.alloc(4), u16(m)];
  const info = await retry(() => base.getAccountInfo(acc));
  if (!info) {
    // the Config (none here) sits after the validator, before the accounts #[delegate] appends (lib.rs delegate_account_order)
    await retry(() => send(base, [
      mk('init_market', [u16(m)], [W(admin.publicKey, true), W(acc), R(SystemProgram.programId)]),
      mk('delegate', args, [R(admin.publicKey, true), R(PROGRAM), W(pda([Buffer.from('buffer'), acc.toBuffer()])), W(pda([Buffer.from('delegation'), acc.toBuffer()], DLP)), W(pda([Buffer.from('delegation-metadata'), acc.toBuffer()], DLP)), W(acc), R(new PublicKey(cfg.validator)), R(PROGRAM), R(PROGRAM), R(DLP), R(SystemProgram.programId)]),
    ]));
    console.log(`shard ${m} created + delegated`, acc.toBase58());
  } else console.log(`shard ${m} exists`, acc.toBase58(), info.owner.equals(DLP) ? '(delegated)' : `(owner ${info.owner.toBase58()})`);
  // the public permission (as for the Tower board): an account the TEE holds with no permission record reads as open
  // today, but the game should not lean on that default
  const perm = pda([Buffer.from('permission:'), acc.toBuffer()], PERM);
  if (!(await retry(() => tee.getAccountInfo(perm)))) {
    for (let i = 0; i < 30; i++) {
      try { await send(tee, [mk('set_permission', args, [W(admin.publicKey, true), R(PROGRAM), W(acc), W(pda([Buffer.from('permission:'), acc.toBuffer()], PERM)), R(PERM), W(VAULT), R(MAGIC), R(PROGRAM)])]); console.log(`shard ${m} public permission set`); break; }
      catch (e) { console.log('waiting for the delegation…', String(e).slice(0, 80)); await new Promise((r) => setTimeout(r, 4000)); }
    }
  }
  const seen = await open.getAccountInfo(acc).catch(() => null);
  const permSeen = await retry(() => tee.getAccountInfo(perm));
  console.log(`shard ${m} readable by anyone on the TEE:`, seen ? `${seen.data.length} B` : 'NO', '· permission record:', permSeen ? 'yes' : 'NO');
}
console.log('balance after', (await retry(() => base.getBalance(admin.publicKey))) / LAMPORTS_PER_SOL);
