// Upgrade a program from a filled buffer with one loader `Upgrade` instruction (for an RPC that refuses the CLI's
// large requests). The buffer's lamports go back to the authority (spill).
//   RPC=<url> node onchain/scripts/upgrade-program.mjs <program id> <buffer> <upgrade authority keypair.json>
import fs from 'node:fs';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';
const [PROG, BUF, AUTH] = process.argv.slice(2);
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const c = new Connection(process.env.RPC, 'confirmed');
const auth = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(AUTH, 'utf8'))));
const program = new PublicKey(PROG), buffer = new PublicKey(BUF);
const [programData] = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER);
const data = Buffer.alloc(4); data.writeUInt32LE(3, 0); // Upgrade
const W = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true }), R = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
  new TransactionInstruction({ programId: LOADER, data, keys: [W(programData), W(program), W(buffer), W(auth.publicKey), R(SYSVAR_RENT_PUBKEY), R(SYSVAR_CLOCK_PUBKEY), R(auth.publicKey, true)] }));
const sig = await c.sendTransaction(tx, [auth], { skipPreflight: false });
const r = await c.confirmTransaction(sig, 'confirmed');
if (r.value.err) throw new Error('upgrade failed ' + JSON.stringify(r.value.err));
const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
console.log(JSON.stringify({ sig, slot: t?.slot, fee: t?.meta?.fee, cu: t?.meta?.computeUnitsConsumed, programData: programData.toBase58() }));
