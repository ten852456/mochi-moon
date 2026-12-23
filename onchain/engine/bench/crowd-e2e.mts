// Matchmaking without seats (layout 9, onchain/docs/UNLIMITED-PLAYERS.md) with a crowd, end to end on a LOCAL validator
// (program built with feature "local": the season admin answers randomness with local_vrf / local_apply, the same code
// as the VRF callbacks). WALLETS wallets join one season and play at the same time, in waves:
// - nobody is refused: no seat, no shard
// - a fight meets a player's run whenever the program rolled wallets for it (only runs that reached the day), never the
//   player's own, and a bot only when no other run reached that day
// - a fight request or answer that names other accounts than the rolled wallets' Builds is refused (WrongOpponent)
// - the season's run indexes name exactly runs their owners' Builds still keep
// - every result reaches the opponent's Builds (finish_run, or post_defense later; a new run waits for it)
// - many runs finish at once; the fight callback stays under the VRF oracle's 300,000 CU
// - a duel meets another player's build
//
//   npx tsx onchain/engine/bench/crowd-e2e.mts [rpc] [wallets]     (local-vrf.mjs NOT running: this script answers)
import crypto from 'node:crypto';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';
import { lifecycle, localKeys } from '../../scripts/season-lifecycle.mjs';

const rpc = process.argv[2] ?? 'http://127.0.0.1:18899';
const WALLETS = Number(process.argv[3] ?? 60);
const c = new Connection(rpc, 'confirmed');
const PROGRAM = new PublicKey('7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r');
const VRF = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
const QUEUE = new PublicKey('5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc');
const VRF_CU = 300_000;
const disc = (n: string) => crypto.createHash('sha256').update(`global:${n}`).digest().subarray(0, 8);
const u8 = (n: number) => Buffer.from([n & 255]);
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const pda = (...s: (Buffer | string)[]) => PublicKey.findProgramAddressSync(s.map((x) => Buffer.from(x)), PROGRAM)[0];
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const W = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey: PublicKey, isSigner = false): Meta => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);
const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push([name, ok]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- sending: many at once, one status poll for all ----------
const waiting = new Map<string, (err: unknown) => void>();
void (async () => {
  for (;;) {
    const sigs = [...waiting.keys()].slice(0, 256);
    if (sigs.length) {
      const st = await c.getSignatureStatuses(sigs).catch(() => null);
      st?.value.forEach((s, i) => { if (s && s.confirmationStatus !== 'processed') { waiting.get(sigs[i])!(s.err); waiting.delete(sigs[i]); } });
    }
    await sleep(80);
  }
})();
let hash = { at: 0, value: '' };
async function blockhash() {
  if (Date.now() - hash.at > 5000) hash = { at: Date.now(), value: (await c.getLatestBlockhash('confirmed')).blockhash };
  return hash.value;
}
let nth = 0;
const cus: Record<string, number[]> = {};
async function send(signer: Keypair, name: string, data: Buffer[], keys: Meta[], label = '', cuLimit = 1_400_000): Promise<string> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: ++nth }) /* no two transactions are the same bytes */, new TransactionInstruction({ programId: PROGRAM, keys, data: Buffer.concat([disc(name), ...data]) }));
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = await blockhash();
  tx.sign(signer);
  const raw = tx.serialize();
  const sig = await c.sendRawTransaction(raw, { skipPreflight: true });
  const err = await Promise.race([new Promise((r) => waiting.set(sig, r)), sleep(60_000).then(() => 'not confirmed in 60 s')]);
  if (err || label) {
    const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    if (err) throw new Error(`${name}: ${(t?.meta?.logMessages ?? []).join('\n').match(/Error Code: (\w+)/)?.[1] ?? JSON.stringify(err)}`);
    (cus[label] ??= []).push(t?.meta?.computeUnitsConsumed ?? 0);
  }
  return sig;
}
const errOf = async (f: () => Promise<unknown>) => { try { await f(); return ''; } catch (e) { return String((e as Error).message); } };
const fund = async (k: Keypair, sol = 5) => { const s = await c.requestAirdrop(k.publicKey, sol * 1e9); await new Promise((r) => waiting.set(s, r)); };
const acct = async (k: PublicKey) => Buffer.from((await c.getAccountInfo(k, 'confirmed'))!.data);
async function many(ks: PublicKey[]) {
  const out: Buffer[] = [];
  for (let i = 0; i < ks.length; i += 100) out.push(...(await c.getMultipleAccountsInfo(ks.slice(i, i + 100), 'confirmed')).map((a) => Buffer.from(a!.data)));
  return out;
}

// ---------- layouts (+ the 8-byte discriminator) ----------
const P = {
  runNo: 8 + 208, pendReq: 8 + 236, status: 8 + 253, lastDay: 8 + 255, lastKind: 8 + 257, pendState: 8 + 263, run: 8 + 268, lastOppSeat: 8 + 6403, vsN: 8 + 6406,
  duelRes: 8 + 6407, duelOppSeat: 8 + 6422, vs: 8 + 6423, candN: 8 + 6706, duelCandN: 8 + 6707, vsPost: 8 + 6712, cand: 8 + 6716, duelCand: 8 + 6844, lastOppOwner: 8 + 6972, duelOppOwner: 8 + 7004, vsOwner: 8 + 7036,
};
const IX = { total: 8 + 8, count: 8 + 20, refs: 8 + 40, perDay: 14, days: 20 };
const BD = { wins: 8 + 12, losses: 8 + 14, ghosts: 8 + 48 };
const ST = { IDLE: 0, RUN: 2, ENDED: 3 };
const keysIn = (d: Buffer, o: number, n: number) => Array.from({ length: n }, (_, i) => new PublicKey(d.subarray(o + 32 * i, o + 32 * i + 32)));
/** the runs a Builds keeps */
const runsIn = (b: Buffer) => [0, 1, 2, 3, 4].map((k) => BD.ghosts + 12 * k).filter((r) => b[r + 10] === 1).map((r) => ({ no: b.readUInt32LE(r), end: b[r + 8], rules: b[r + 11] }));

// ---------- the season ----------
const { upgrade, admin, operator } = localKeys();
await fund(admin, 50); await fund(upgrade);
const LC = lifecycle(c, PROGRAM);
await LC.ensureConfig(upgrade, admin, operator);
const S0 = await LC.startSeason(admin, { days: 7 });
const SEASON = S0.id;
const seasonAcc = await acct(S0.season);
const vrfTail = [W(QUEUE), R(pda('identity')), R(VRF), R(SYSVAR_SLOT_HASHES_PUBKEY), sys];
const buildsOf = (o: PublicKey) => pda('builds', u32(SEASON), o.toBuffer());
type Who = { k: Keypair; id: string; pl: PublicKey; sec: PublicKey; builds: PublicKey; profile: PublicKey };
const who = (k: Keypair): Who => ({ k, id: k.publicKey.toBase58(), pl: pda('player', u32(SEASON), k.publicKey.toBuffer()), sec: pda('secret', u32(SEASON), k.publicKey.toBuffer()), builds: buildsOf(k.publicKey), profile: pda('profile', k.publicKey.toBuffer()) });
const keysPS = (w: Who) => [W(w.k.publicKey, true), W(w.pl), W(w.sec), R(S0.season)];
const keysReq = (w: Who, met: PublicKey[]) => [W(w.k.publicKey, true), W(w.pl), R(w.sec), R(S0.runs), R(S0.season), ...vrfTail, ...met.map((o) => R(buildsOf(o)))];
const keysApply = (w: Who, met: PublicKey[]) => [R(admin.publicKey, true), R(S0.season), W(w.pl), W(w.sec), R(S0.runs), ...met.map((o) => R(buildsOf(o)))];
const keysFinish = (w: Who, met: PublicKey[]) => [W(w.k.publicKey, true), W(w.pl), W(w.sec), W(w.builds), W(S0.runs), W(S0.runsSprint), W(S0.ranking), W(w.profile), R(S0.season), ...met.map((o) => W(buildsOf(o)))];
const begin = async (w: Who, kind: string) => {
  await send(w.k, kind, [], [W(w.k.publicKey, true), W(w.pl), W(w.sec), R(S0.ss), R(S0.season), R(S0.runs), W(w.profile), ...vrfTail]);
  const d = await acct(w.pl);
  await send(admin, 'local_vrf', [crypto.randomBytes(32), u32(d.readUInt32LE(P.runNo))], [W(admin.publicKey, true), R(S0.season), W(w.pl), W(w.sec), R(S0.ss), R(S0.runs)], 'run start callback', VRF_CU);
  await send(w.k, 'pick_hero', [u8(crypto.randomInt(3))], [...keysPS(w), W(w.profile)]);
};
type Fight = { me: string; day: number; rolled: number; ghost: boolean; opp: string; ok: boolean };
const fights: Fight[] = [];
async function random(w: Who, code: number, a = 0) {
  const d = await acct(w.pl);
  const met = code === 10 ? keysIn(d, P.cand, d[P.candN]) : [];
  await send(w.k, 'request_action', [u8(code), u8(a), u8(0)], keysReq(w, met), code === 10 ? 'fight request' : '');
  await send(admin, 'local_apply', [crypto.randomBytes(32), u32((await acct(w.pl)).readUInt32LE(P.pendReq))], keysApply(w, met), code === 10 ? `fight callback (${met.length} wallets)` : '', VRF_CU);
  if (code !== 10) return;
  const q = await acct(w.pl);
  const day = q[P.lastDay], ghost = q[P.lastKind] === 1;
  const opp = ghost ? keysIn(q, P.lastOppOwner, 1)[0] : null;
  const reached = opp ? runsIn(await acct(buildsOf(opp))).some((r) => r.end >= day && r.rules === 0) : true;
  fights.push({ me: w.id, day, rolled: met.length, ghost, opp: opp?.toBase58() ?? '', ok: reached && (!opp || met.some((o) => o.equals(opp))) && (q[P.lastOppSeat] === 1) === ghost });
}
/** the wallets that still need this run's results */
const opponents = (d: Buffer, after: boolean) => {
  const out: PublicKey[] = [];
  for (let f = 0; f < 24; f++) {
    if (!(after ? (d.readUInt32LE(P.vsPost) >>> f) & 1 : f < d[P.vsN] && d[P.vs + 4 * f + 3] !== 1)) continue;
    const [o] = keysIn(d, P.vsOwner + 32 * f, 1);
    if (!out.some((x) => x.equals(o))) out.push(o);
  }
  return out;
};
let results = 0;
/** play until the run ends (not finished): returns its Player bytes */
async function play(w: Who, kind = 'begin_run') {
  await begin(w, kind);
  for (let step = 0; step < 200; step++) {
    const d = await acct(w.pl);
    if (d[P.status] !== ST.RUN) break;
    const phase = d[P.run + 21];
    if (phase === 1) { await send(w.k, 'act', [u8(11), u8(0), u8(0)], keysPS(w)); continue; }
    if (phase === 2) { await random(w, 7); continue; }
    if (phase === 3) { await random(w, 8, d[P.run + 25] ? 0 : -1); continue; }
    if (phase !== 0) break;
    await Promise.all([0, 1, 2].map((k) => send(w.k, 'act', [u8(0), u8(k), u8(-1)], keysPS(w)).catch(() => {})));
    await random(w, 10);
  }
  const d = await acct(w.pl);
  for (let f = 0; f < d[P.vsN]; f++) if (d[P.vs + 4 * f + 3] !== 1) results++;
  return d;
}
const post = async (w: Who) => {
  for (;;) {
    const met = opponents(await acct(w.pl), true).slice(0, 12);
    if (!met.length) return;
    await send(w.k, 'post_defense', [], [R(w.k.publicKey, true), W(w.pl), ...met.map((o) => W(buildsOf(o)))], 'post_defense');
  }
};
const finish = async (w: Who, take = 4) => { await send(w.k, 'finish_run', [], keysFinish(w, opponents(await acct(w.pl), false).slice(0, take)), 'finish_run'); };

try {
  // ---------- everyone joins ----------
  const t0 = Date.now();
  const ws = Array.from({ length: WALLETS }, () => who(Keypair.generate()));
  const joined = await Promise.all(ws.map((w) => errOf(async () => {
    await fund(w.k);
    await send(w.k, 'init_player', [u32(SEASON)], [W(w.k.publicKey, true), W(w.pl), W(w.sec), W(w.builds), sys, R(S0.season)]);
    await send(w.k, 'init_profile', [], [W(w.k.publicKey, true), W(w.profile), sys]);
  })));
  check(`${WALLETS} wallets join one season at once (the old season had 24 seats)`, joined.every((e) => !e), joined.find(Boolean) ?? `${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // ---------- three waves: each plays at the same time, and all of a wave finish at the same time ----------
  const third = Math.ceil(WALLETS / 3);
  const waves = [ws.slice(0, third), ws.slice(third, 2 * third), ws.slice(2 * third)];
  let ended: string[] = [];
  for (const [i, wave] of waves.entries()) {
    const from = fights.length, t = Date.now();
    ended = await Promise.all(wave.map((w) => errOf(() => play(w))));
    const t1 = Date.now();
    const fin = await Promise.all(wave.map((w) => errOf(async () => { await finish(w); await post(w); })));
    const f = fights.slice(from), bots = f.filter((x) => !x.ghost).length;
    check(`wave ${i + 1}: ${wave.length} wallets play and finish at the same time`, [...ended, ...fin].every((e) => !e), [...ended, ...fin].find(Boolean) ?? `${f.length} fights, ${bots} against bots (${Math.round((100 * bots) / f.length)}%), play ${Math.round((t1 - t) / 1000)} s, all finished in ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  }
  check('a player is met whenever the program rolled wallets', fights.every((f) => f.ghost === f.rolled > 0), `${fights.filter((f) => f.ghost).length} of ${fights.length} fights`);
  check('nobody meets their own run', fights.every((f) => f.opp !== f.me));
  check('every ghost is a rolled wallet, with a run that reached the day', fights.every((f) => f.ok));
  const late = fights.slice(-1)[0] && fights.filter((f) => waves[2].some((w) => w.id === f.me));
  check('the last wave meets many different players', new Set(late.filter((f) => f.ghost).map((f) => f.opp)).size > 10, `${new Set(late.filter((f) => f.ghost).map((f) => f.opp)).size} different`);
  const byDay = new Map<number, [number, number]>();
  for (const f of late) { const x = byDay.get(f.day) ?? [0, 0]; x[f.ghost ? 0 : 1]++; byDay.set(f.day, x); }
  console.log('  last wave, day: players/bots ', [...byDay].sort((a, b) => a[0] - b[0]).map(([d, [g, b]]) => `${d}: ${g}/${b}`).join('  '));

  // ---------- the books balance ----------
  const books = async (what: string, wallets: Who[]) => {
    const index = await acct(S0.runs), builds = await many(wallets.map((w) => w.builds));
    let refs = 0, bad = 0;
    for (let d = 0; d < IX.days; d++) for (let k = 0; k < index[IX.count + d]; k++) {
      const o = IX.refs + 36 * (d * IX.perDay + k);
      const i = wallets.findIndex((w) => w.k.publicKey.equals(new PublicKey(index.subarray(o, o + 32))));
      refs++;
      if (i < 0 || !runsIn(builds[i]).some((r) => r.no === index.readUInt32LE(o + 32) && r.end === d + 1)) bad++;
    }
    check(`${what}: every run in the index is one its owner's Builds keep`, bad === 0 && refs > 0, `${refs} runs listed, ${index.readUInt32LE(IX.total)} filed`);
    const got = builds.reduce((s, b) => s + b.readUInt16LE(BD.wins) + b.readUInt16LE(BD.losses), 0);
    check(`${what}: every result reached the opponent's Builds`, got === results, `${got} of ${results}`);
  };
  await books('after the waves', ws);

  // ---------- the accounts can't be chosen ----------
  const a = ws[0];
  await begin(a, 'begin_casual');
  let d = await acct(a.pl);
  while (d[P.run + 21] === 1) { await send(a.k, 'act', [u8(11), u8(0), u8(0)], keysPS(a)); d = await acct(a.pl); }
  const met = keysIn(d, P.cand, d[P.candN]);
  const other = ws.find((w) => w !== a && !met.some((o) => o.equals(w.k.publicKey)))!.k.publicKey;
  check('day 1: 4 wallets rolled, all different, not me', met.length === 4 && new Set(met.map(String)).size === 4 && !met.some((o) => o.equals(a.k.publicKey)));
  const ask = (m: PublicKey[]) => errOf(() => send(a.k, 'request_action', [u8(10), u8(0), u8(0)], keysReq(a, m)));
  const wrong = [await ask([other, ...met.slice(1)]), await ask([...met].reverse()), await ask(met.slice(1)), await ask([]), await ask([...met, other]), await ask([a.k.publicKey, ...met.slice(1)])];
  check('a request with another wallet, another order, one missing, none, one too many or my own is refused', wrong.every((e) => /WrongOpponent/.test(e)), wrong.join(' | '));
  await send(a.k, 'request_action', [u8(10), u8(0), u8(0)], keysReq(a, met));
  const req = (await acct(a.pl)).readUInt32LE(P.pendReq);
  const answer = (m: PublicKey[]) => errOf(() => send(admin, 'local_apply', [crypto.randomBytes(32), u32(req)], keysApply(a, m)));
  const badAns = [await answer([other, ...met.slice(1)]), await answer([])];
  check('an answer with other accounts is refused', badAns.every((e) => /WrongOpponent/.test(e)), badAns.join(' | '));
  check('the right answer lands, once', (await answer(met)) === '' && !!(await answer(met)));

  // ---------- results left for later: a new run waits ----------
  // a loses the rest of its run without buying; finish_run gets nobody's Builds
  for (let i = 0; i < 100; i++) {
    d = await acct(a.pl);
    if (d[P.status] !== ST.RUN) break;
    const ph = d[P.run + 21];
    if (ph === 1) await send(a.k, 'act', [u8(11), u8(0), u8(0)], keysPS(a));
    else await random(a, ph === 2 ? 7 : ph === 3 ? 8 : 10, ph === 3 && !d[P.run + 25] ? -1 : 0);
  }
  for (let f = 0; f < d[P.vsN]; f++) if (d[P.vs + 4 * f + 3] !== 1) results++;
  await finish(a, 0);
  check('finish_run without the opponents\' Builds: the results stay marked and a new run is refused', opponents(await acct(a.pl), true).length > 0 && /DefensePending/.test(await errOf(() => begin(a, 'begin_casual'))));
  await post(a);
  await books('after post_defense', ws);

  // ---------- a duel ----------
  const slot = 0;
  await send(a.k, 'duel_roll', [u8(slot)], [R(a.k.publicKey, true), W(a.pl), R(a.builds), R(S0.runs), R(S0.season), R(S0.ss)], 'duel_roll');
  d = await acct(a.pl);
  const dm = keysIn(d, P.duelCand, d[P.duelCandN]);
  const duelKeys = (m: PublicKey[]) => [R(a.k.publicKey, true), W(a.pl), W(a.builds), W(a.profile), R(S0.season), R(S0.ss), ...m.map((o) => R(buildsOf(o)))];
  const stranger = ws.find((w) => w !== a && !dm.some((o) => o.equals(w.k.publicKey)))!.k.publicKey;
  const badDuel = [await errOf(() => send(a.k, 'duel', [u8(0), u16(slot)], duelKeys([stranger, ...dm.slice(1)]))), await errOf(() => send(a.k, 'duel', [u8(0), u16(slot)], duelKeys([a.k.publicKey, ...dm.slice(1)])))];
  check('a duel with another wallet or my own is refused', dm.length === 4 && /WrongOpponent/.test(badDuel[0]) && !!badDuel[1], badDuel.join(' | '));
  await send(a.k, 'duel', [u8(0), u16(slot)], duelKeys(dm), 'duel');
  d = await acct(a.pl);
  check('a duel meets one of the rolled players', d[P.duelOppSeat] === 1 && dm.some((o) => o.equals(keysIn(d, P.duelOppOwner, 1)[0])) && d[P.duelRes] > 0);

  // ---------- the season keeps its size; the callback fits ----------
  check('nothing was added to the season for them', (await acct(S0.season)).equals(seasonAcc));
  const cb = Object.entries(cus).filter(([k]) => k.startsWith('fight callback')).flatMap(([, v]) => v);
  check(`the fight callback fits the VRF oracle's ${VRF_CU.toLocaleString()} CU`, cb.length === fights.length && Math.max(...cb) < VRF_CU, `max ${Math.max(...cb).toLocaleString()} of ${cb.length}`);
} catch (e) {
  check('crowd e2e', false, String((e as Error).stack ?? e).slice(0, 600));
}
console.log('\nCU (max / mean / count)');
for (const [k, v] of Object.entries(cus).sort()) console.log(`  ${k.padEnd(30)} ${String(Math.max(...v)).padStart(7)} / ${String(Math.round(v.reduce((s, x) => s + x, 0) / v.length)).padStart(7)} / ${v.length}`);
const ok = checks.filter(([, v]) => v).length;
console.log(`\n${ok}/${checks.length} checks passed`);
process.exit(ok === checks.length ? 0 : 1);
