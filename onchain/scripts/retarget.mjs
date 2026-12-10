// Point a COPY of the program at another program id: declare_id!, Anchor.toml, and the two VRF identities that are
// derived from the id and kept as constants in lib.rs (VRF_IDENTITY = PDA(["identity"], program),
// VRF_SCOPED_IDENTITY = PDA(["identity", program], VRF program)). The program's `vrf_constants` test checks the result.
// Never run it on the repo itself: the repo keeps the devnet program in Anchor.toml.
//   node onchain/scripts/retarget.mjs <copy of onchain/> <program id>
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey } from '@solana/web3.js';

const [dir, id] = process.argv.slice(2);
if (!dir || !id) throw new Error('usage: retarget.mjs <copy of onchain/> <program id>');
const repoOnchain = path.resolve(import.meta.dirname, '..');
if (path.resolve(dir) === repoOnchain) throw new Error('retarget a copy, not the repo');
const VRF_PROGRAM = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const ident = (p) => PublicKey.findProgramAddressSync([Buffer.from('identity')], p);
const scoped = (p) => PublicKey.findProgramAddressSync([Buffer.from('identity'), p.toBuffer()], VRF_PROGRAM)[0];

const libPath = path.join(dir, 'programs', 'mochi-game', 'src', 'lib.rs');
let lib = fs.readFileSync(libPath, 'utf8');
const oldId = new PublicKey(lib.match(/declare_id!\("(\w+)"\)/)[1]);
const neu = new PublicKey(id);
const [oi, ob] = ident(oldId), [ni, nb] = ident(neu);
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error(`${a} not found in lib.rs`); return s.split(a).join(b); };
lib = swap(lib, oldId.toBase58(), neu.toBase58());
lib = swap(lib, oi.toBase58(), ni.toBase58());
lib = swap(lib, scoped(oldId).toBase58(), scoped(neu).toBase58());
lib = lib.replace(/pub const VRF_IDENTITY_BUMP: u8 = \d+;/, `pub const VRF_IDENTITY_BUMP: u8 = ${nb};`);
if (ob !== 255 && nb === 255) console.warn('bump changed');
fs.writeFileSync(libPath, lib);
const anchorPath = path.join(dir, 'Anchor.toml');
fs.writeFileSync(anchorPath, fs.readFileSync(anchorPath, 'utf8').split(oldId.toBase58()).join(neu.toBase58()));
console.log(`program ${oldId.toBase58()} → ${neu.toBase58()}\nVRF identity ${oi.toBase58()} → ${ni.toBase58()} (bump ${nb})\nscoped VRF identity → ${scoped(neu).toBase58()}`);
