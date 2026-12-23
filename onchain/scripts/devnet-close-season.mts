// Wind up one ENDED season for every player, with the program that made it, and give each player's rent back.
// Run it BEFORE an upgrade that changes the account layout: the new program cannot read the old accounts, so what is
// not closed by then stays locked (season 7's did).
//   ADMIN_KEY=<game admin keypair> npx tsx onchain/scripts/devnet-close-season.mts <season> <report.json> [--end] [--go]
// Without --go nothing is sent: it lists what would be done and what each owner gets back. --end also ends a season
// that still runs (the admin only; it cannot be undone). RPC / TEE / PROGRAM_ID for another cluster (TEE=<rpc> locally).
//
// Order: end_season → close_season (freezes the ranking) → every ranked player's proof into the report, checked against
// the chain's root → issue_proof → finalize_player for each → publish_root → clear_pool (layout 8) or clear_runs
// (layout 9) → once back on Solana, close_player for each. Every step looks at the chain first, so a rerun goes on
// where the last one stopped. Lamports can only go to the owner in the accounts' seeds (the program checks it).
import fs from 'node:fs';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { pacedFetch } from './paced-fetch.mjs';
import { lifecycle, parseSeason, STATE } from './season-lifecycle.mjs';

const ID = Number(process.argv[2]), OUT = process.argv[3], GO = process.argv.includes('--go'), END = process.argv.includes('--end');
if (!ID || !OUT || OUT.startsWith('--') || !process.env.ADMIN_KEY) throw new Error('ADMIN_KEY=<keypair> devnet-close-season.mts <season> <report.json> [--end] [--go]');
const P = new PublicKey(process.env.PROGRAM_ID ?? 'CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS');
const RPC = process.env.RPC ?? 'https://api.devnet.solana.com', TEE = process.env.TEE ?? 'https://devnet-tee.magicblock.app';
const LOCAL = RPC === TEE;
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const MAGIC_PROGRAM = new PublicKey('Magic11111111111111111111111111111111111111'), MAGIC_CONTEXT = new PublicKey('MagicContext1111111111111111111111111111111');
const REWARDS = [1000, 600, 400, 300, 250, 200, 150, 120, 100, 100, 80, 80, 60, 60, 50, 50];
const PLAYER_SIZE: Record<number, number> = { 8: 6776, 9: 7816 }, STATUS = 8 + 253, FINAL = 4;
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY, 'utf8'))));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(what: string, f: () => Promise<T>): Promise<T> {
  for (let k = 0; ; k++) {
    try { return await f(); } catch (e) {
      if (k >= 12 || !/429|Too many|fetch failed|ECONNRESET|ETIMEDOUT|socket|50[234]/i.test(String(e))) throw new Error(`${what}: ${String((e as Error).message ?? e).slice(0, 300)}`);
      await sleep(Math.min(2000 * (k + 1), 15_000));
    }
  }
}
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const sha = (...x: Buffer[]) => crypto.createHash('sha256').update(Buffer.concat(x)).digest();
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, P)[0];
const at = (n: string, ...s: Buffer[]) => pda(Buffer.from(n), u32(ID), ...s);
const W = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true }), R = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const mk = (name: string, data: Buffer[], keys: ReturnType<typeof W>[]) => new TransactionInstruction({ programId: P, keys, data: Buffer.concat([sha(Buffer.from('global:' + name)).subarray(0, 8), ...data]) });
const tail = () => [R(MAGIC_PROGRAM), W(MAGIC_CONTEXT)];
const me = admin.publicKey;

const base = new Connection(RPC, { commitment: 'confirmed', disableRetryOnRateLimit: true, ...(LOCAL ? {} : { fetch: pacedFetch(2) }) });
async function teeConn(): Promise<Connection> {
  if (LOCAL) return base;
  const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${me.toBase58()}`)).json();
  const signature = bs58.encode(ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), admin.secretKey.subarray(0, 32)));
  const j = await (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: me.toBase58(), challenge: ch.challenge, signature }) })).json();
  if (!j.token) throw new Error('TEE login refused');
  return new Connection(`${TEE}?token=${j.token}`, { commitment: 'confirmed', disableRetryOnRateLimit: true });
}
const tee = await teeConn();
const report = { season: ID, program: P.toBase58(), made: new Date().toISOString(), sent: GO, layout: 0, ranking: [] as unknown[], root: '', players: [] as Record<string, unknown>[], txs: [] as { step: string; sig: string }[], refunded: 0 };
const save = () => fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
async function send(c: Connection, step: string, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs);
  tx.feePayer = me;
  tx.recentBlockhash = (await retry('blockhash', () => c.getLatestBlockhash('confirmed'))).blockhash;
  tx.sign(admin);
  const sig = await retry(step, () => c.sendRawTransaction(tx.serialize()));
  for (let i = 0; i < 60; i++) {
    await sleep(LOCAL ? 300 : 1500);
    const st = await c.getSignatureStatuses([sig]).then((r) => r.value[0], () => null);
    if (st?.err) throw new Error(`${step} failed ${JSON.stringify(st.err)} · ${sig}`);
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') { report.txs.push({ step, sig }); save(); console.log(`OK ${step} · ${sig}`); return; }
  }
  throw new Error(`${step}: not confirmed (run again: done steps are skipped) · ${sig}`);
}
const many = async (c: Connection, keys: PublicKey[]) => { const out = []; for (let i = 0; i < keys.length; i += 50) out.push(...(await retry('accounts', () => c.getMultipleAccountsInfo(keys.slice(i, i + 50), 'confirmed')))); return out; };

// ---------- what is there ----------
const seasonKey = at('season'), rankKey = at('ranking');
const readSeason = async () => { const a = await retry('season', () => base.getAccountInfo(seasonKey, 'confirmed')); if (!a) throw new Error(`no season ${ID}`); return parseSeason(a.data); };
let s = await readSeason();
report.layout = s.layout;
const size = PLAYER_SIZE[s.layout];
if (!size) throw new Error(`season ${ID} is layout ${s.layout}: this script knows ${Object.keys(PLAYER_SIZE)}`);
const L9 = s.layout >= 9;
const owners = new Set<string>();
for (const prog of [DLP, P]) {
  const list = await retry('player list', () => base.getProgramAccounts(prog, { filters: [{ dataSize: size }, { memcmp: { offset: 8 + 204, bytes: bs58.encode(u32(ID)) } }], dataSlice: { offset: 48, length: 32 } }));
  for (const a of list) { const o = new PublicKey(a.account.data); if (at('player', o.toBuffer()).equals(a.pubkey)) owners.add(o.toBase58()); }
}
const readRank = async () => { const a = (await tee.getAccountInfo(rankKey, "confirmed").catch(() => null)) ?? (await retry('ranking', () => base.getAccountInfo(rankKey, 'confirmed'))); if (!a) throw new Error('no ranking'); return Buffer.from(a.data); };
const row = (d: Buffer, i: number) => { const o = 8 + 48 + i * 160; return { player: new PublicKey(d.subarray(o, o + 32)), score: d.readUInt32LE(o + 32) }; };
let rk = await readRank();
for (let i = 0; i < rk[16]; i++) if (!rk[18]) owners.add(row(rk, i).player.toBase58());
if (!L9) for (let n = 0; n < s.pools; n++) {
  const a = await retry('pool', () => tee.getAccountInfo(at('pool', u16(n))));
  if (a) for (let i = 0; i < a.data[30]; i++) owners.add(new PublicKey(a.data.subarray(32 + 32 * i, 64 + 32 * i)).toBase58());
}
const all = [...owners].map((k) => new PublicKey(k));
const accs = (o: PublicKey) => ['player', 'secret', ...(L9 ? ['builds'] : [])].map((n) => at(n, o.toBuffer()));
const held = async (o: PublicKey) => (await many(base, accs(o))).reduce((n, a) => n + (a?.lamports ?? 0), 0);
let total = 0;
for (const o of all) { const lamports = await held(o); total += lamports; report.players.push({ owner: o.toBase58(), lamports, ranked: false, refunded: false }); }
console.log(`season ${ID} · layout ${s.layout} · state ${Object.keys(STATE)[s.state]} · ${all.length} players hold ${total / 1e9} SOL · ${rk[16]} ranked${rk[17] ? ' (closed)' : ''}${rk[18] ? ' (published)' : ''}`);
save();
if (!GO) { console.log('plan only: nothing sent (--go to do it)'); process.exit(0); }

// ---------- end, freeze, proofs ----------
if (s.state === STATE.ACTIVE || s.state === STATE.PAUSED) {
  if (!END) throw new Error('the season still runs: --end ends it (cannot be undone)');
  await send(base, 'end_season', [lifecycle(base, P).ix.end(me, ID)]);
  s = await readSeason();
}
if (s.state !== STATE.ENDED) throw new Error('the season is not ended');
const until = async (what: string, f: () => Promise<boolean>, ms = 180_000) => { for (const end = Date.now() + ms; ; ) { if (await f()) return; if (Date.now() > end) throw new Error('timeout: ' + what); await sleep(LOCAL ? 400 : 4000); } };
if (!rk[17]) {
  // the TEE sees the season's end a little after Solana
  for (let k = 0; ; k++) { try { await send(tee, 'close_season', [mk('close_season', [u32(ID)], [R(me, true), R(seasonKey), W(rankKey)])]); break; } catch (e) { if (k >= 15) throw e; await sleep(4000); } }
  rk = await readRank();
}
if (!rk[18]) {
  const n = rk[16], rows = Array.from({ length: n }, (_, i) => row(rk, i));
  const leaf = (i: number) => (i < n ? sha(Buffer.from('mochi-leaf'), u32(ID), Buffer.from([i]), rows[i].player.toBuffer(), u32(REWARDS[i])) : Buffer.alloc(32));
  const levels = [Array.from({ length: 16 }, (_, i) => leaf(i))];
  while (levels.at(-1)!.length > 1) { const l = levels.at(-1)!; levels.push(Array.from({ length: l.length / 2 }, (_, i) => sha(l[2 * i], l[2 * i + 1]))); }
  report.root = levels[4][0].toString('hex');
  if (rk.indexOf(levels[4][0]) < 0) throw new Error('the proofs made here do not match the root on chain: stopped before anything is scrubbed');
  report.ranking = rows.map((r, i) => ({ rank: i, owner: r.player.toBase58(), score: r.score, reward: REWARDS[i], proof: levels.slice(0, 4).map((l, d) => l[(i >> d) ^ 1].toString('hex')) }));
  for (const r of rows) report.players.find((p) => p.owner === r.player.toBase58())!.ranked = true;
  save();
  if (rk[19] < n) for (const r of rows) await send(tee, `issue_proof ${r.player.toBase58().slice(0, 6)}`, [mk('issue_proof', [u32(ID)], [R(me, true), W(rankKey), W(at('player', r.player.toBuffer()))])]);
}

// ---------- everyone's accounts back to Solana, then closed to their owners ----------
const back = async (k: PublicKey) => (await retry('account', () => base.getAccountInfo(k, 'confirmed')))?.owner.equals(P) ?? false;
const failed: string[] = [];
for (const o of all) {
  const a = await retry('player', () => base.getAccountInfo(accs(o)[0], 'confirmed'));
  if (!a || (a.owner.equals(P) && a.data[STATUS] === FINAL)) continue;
  // an account that was never delegated is finalized nowhere: reported, not skipped silently
  try { await send(tee, `finalize_player ${o.toBase58().slice(0, 6)}`, [mk('finalize_player', [u32(ID)], [W(me, true), R(seasonKey), ...accs(o).map((k) => W(k)), ...tail()])]); } catch (e) { failed.push(o.toBase58()); console.log('FAIL', String((e as Error).message)); }
}
for (const o of all) {
  if (failed.includes(o.toBase58())) continue;
  const p = report.players.find((x) => x.owner === o.toBase58())!;
  try {
    if (!(await retry('player', () => base.getAccountInfo(accs(o)[0], 'confirmed')))) { p.refunded = true; continue; }
    await until(`${o.toBase58()} back on Solana`, async () => (await Promise.all(accs(o).map(back))).every(Boolean));
    const h = await held(o), b0 = await retry('balance', () => base.getBalance(o, 'confirmed'));
    await send(base, `close_player ${o.toBase58().slice(0, 6)}`, [mk('close_player', [u32(ID)], [R(me, true), W(o), ...accs(o).map((k) => W(k))])]);
    const got = (await retry('balance', () => base.getBalance(o, 'confirmed'))) - b0;
    Object.assign(p, { refunded: true, held: h, got });
    report.refunded += h;
    // (another transaction of theirs in the same moment changes `got`: shown, not an error)
    if (got !== h) console.log(`   note: balance changed by ${got}, the accounts held ${h}`);
    save();
  } catch (e) { failed.push(o.toBase58()); console.log('FAIL', String((e as Error).message)); }
}
// the ranking and the opponents' accounts only when nobody is left behind: a rerun may still need them
if (failed.length) { save(); throw new Error(`${failed.length} of ${all.length} players not closed: ${failed.join(', ')}. Do NOT upgrade the program; run this again.`); }
if (!rk[18]) await send(tee, 'publish_root', [mk('publish_root', [u32(ID)], [W(me, true), W(rankKey), ...tail()])]);
for (let n = 0; n < (L9 ? 2 : s.pools); n++) {
  const k = at(L9 ? 'runs' : 'pool', u16(n));
  if (!LOCAL && (await back(k))) continue;
  await send(tee, `${L9 ? 'clear_runs' : 'clear_pool'} ${n}`, [mk(L9 ? 'clear_runs' : 'clear_pool', [u32(ID), u16(n)], [W(me, true), R(seasonKey), W(k), ...tail()])]);
}
await until('the ranking root on Solana', () => back(rankKey));
const fin = Buffer.from((await base.getAccountInfo(rankKey, 'confirmed'))!.data);
if (!fin[17] || !fin[18] || (report.root && fin.indexOf(Buffer.from(report.root, 'hex')) < 0)) throw new Error('the published ranking on Solana is not the one frozen here');
save();
console.log(`DONE: ${all.length} players closed, ${report.refunded / 1e9} SOL back to their owners, root published, ${report.ranking.length} proofs in ${OUT}`);
