// The season lifecycle for test scripts (docs/design/SEASON-ADMIN.md): the Config, then create → set up → schedule →
// (end the running season) → activate, and the end. One place for the instructions' account orders (season.rs).
// Used by chain-setup.mjs, session-test.mjs, season-e2e's neighbours in engine/bench (local-e2e, cost-e2e) and, with
// devnet keys, devnet-e2e.mts / season-monument.mts.
//
// LOCAL keys (git-ignored, made on first use): onchain/.local-upgrade.json (the program's upgrade authority: start the
// validator with --upgradeable-program <id> <so> <its pubkey>, see `node onchain/scripts/chain-setup.mjs --authority`),
// .local-admin.json (Game Admin), .local-operator.json (TEE Operator, not used locally).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

export const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const STATE = { DRAFT: 0, SCHEDULED: 1, ACTIVE: 2, PAUSED: 3, ENDED: 4, CANCELLED: 5 };
const sha = (...x) => crypto.createHash('sha256').update(Buffer.concat(x.map((y) => Buffer.from(y)))).digest();
const disc = (n) => sha('global:' + n).subarray(0, 8);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const W = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const R = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
const sys = R(SystemProgram.programId);

/** a key file, made on first use */
export function keyFile(path) {
  if (!fs.existsSync(path)) fs.writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]));
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, 'utf8'))));
}
/** the local validator's upgrade authority, Game Admin and TEE Operator */
export function localKeys() {
  const at = (n) => new URL(`../${n}`, import.meta.url);
  return { upgrade: keyFile(at('.local-upgrade.json')), admin: keyFile(at('.local-admin.json')), operator: keyFile(at('.local-operator.json')) };
}

/** Config (season.rs): disc 8, version u16, bump u8, flags u8, admin, pending, operator, current u32, next u32, count u32, notice i64 */
export function parseConfig(d) {
  const o = 12;
  return {
    admin: new PublicKey(d.subarray(o, o + 32)), pending: new PublicKey(d.subarray(o + 32, o + 64)), operator: new PublicKey(d.subarray(o + 64, o + 96)),
    current: d.readUInt32LE(o + 96), next: d.readUInt32LE(o + 100), count: d.readUInt32LE(o + 104), notice: Number(d.readBigInt64LE(o + 108)),
  };
}
/** GameSeason: admin, id, start, end, commit[32], version u8, state u8, … */
export function parseSeason(d) {
  return { admin: new PublicKey(d.subarray(8, 40)), id: d.readUInt32LE(40), start: Number(d.readBigInt64LE(44)), end: Number(d.readBigInt64LE(52)), state: d[8 + 32 + 4 + 8 + 8 + 32 + 1], layout: d.readUInt16LE(96), pools: d.readUInt16LE(172) };
}

/**
 * @param {import('@solana/web3.js').Connection} c
 * @param {PublicKey} program
 * @param {{ send?: (ixs: TransactionInstruction[], signers: Keypair[]) => Promise<unknown> }} [opts] the caller's own
 *   sender (a TEE-aware one, a retrying one); default: send, confirm, throw with the program's error lines
 */
export function lifecycle(c, program, opts = {}) {
  const pda = (...s) => PublicKey.findProgramAddressSync(s.map((x) => Buffer.from(x)), program)[0];
  const ix = (name, data, keys) => new TransactionInstruction({ programId: program, keys, data: Buffer.concat([disc(name), ...data]) });
  const config = pda('config');
  const seasonPda = (id) => pda('season', u32(id));
  const accounts = (id) => ({
    season: seasonPda(id), ss: pda('season_secret', u32(id)), ranking: pda('ranking', u32(id)), runs: pda('runs', u32(id), u16(0)), runsSprint: pda('runs', u32(id), u16(1)),
    monument: pda('monument', u32(id)), board: pda('tboard', u32(id)),
  });
  async function defaultSend(ixs, signers) {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = signers[0].publicKey;
    tx.recentBlockhash = (await c.getLatestBlockhash('confirmed')).blockhash;
    tx.sign(...signers);
    const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    // (web3.js throws the bare error object when the transaction has already failed)
    const st = await c.confirmTransaction(sig, 'confirmed').catch((err) => { if (err instanceof Error) throw err; return { value: { err } }; });
    if (st.value.err) {
      const t = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
      throw new Error(`${JSON.stringify(st.value.err)} ${(t?.meta?.logMessages ?? []).filter((l) => /Error|error|failed/.test(l)).slice(-2).join(' | ')}`);
    }
    return sig;
  }
  const send = opts.send ?? defaultSend;

  // instructions, account order = season.rs / lib.rs Accounts
  const I = {
    initConfig: (upgrade, admin, operator, notice) => {
      const programData = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER)[0];
      return ix('init_config', [admin.toBuffer(), operator.toBuffer(), i64(notice)], [W(upgrade, true), W(config), R(programData), sys]);
    },
    create: (admin, id, start, end, commit, meta = Buffer.alloc(32)) => ix('create_season', [u32(id), i64(start), i64(end), commit, meta], [W(admin, true), W(config), W(seasonPda(id)), sys]),
    initSecretAccount: (by, id) => ix('init_season_secret', [u32(id)], [W(by, true), R(seasonPda(id)), W(accounts(id).ss), sys, R(config)]),
    setSecret: (by, id, secret) => ix('set_season_secret', [secret], [W(by, true), R(seasonPda(id)), W(accounts(id).ss), R(config)]),
    initRanking: (by, id) => ix('init_ranking', [u32(id)], [W(by, true), W(accounts(id).ranking), sys, R(config), R(seasonPda(id))]),
    /** the index of finished runs: `rules` 0 Classic, 1 Sprint */
    initRuns: (by, id, rules) => ix('init_runs', [u32(id), u16(rules)], [W(by, true), W(rules ? accounts(id).runsSprint : accounts(id).runs), sys, R(config), R(seasonPda(id))]),
    initMonument: (by, id) => ix('init_monument', [u32(id)], [W(by, true), W(accounts(id).monument), sys, R(config), R(seasonPda(id))]),
    initBoard: (by, id) => ix('init_tower_board', [u32(id)], [W(by, true), W(accounts(id).board), sys, R(config), R(seasonPda(id))]),
    schedule: (admin, id) => ix('schedule_season', [], [R(admin, true), W(config), W(seasonPda(id))]),
    end: (by, id) => ix('end_season', [], [R(by, true), W(config), W(seasonPda(id))]),
    pause: (by, id) => ix('pause_season', [], [R(by, true), W(config), W(seasonPda(id))]),
    resume: (by, id) => ix('resume_season', [], [R(by, true), W(config), W(seasonPda(id))]),
    setEnd: (admin, id, end) => ix('set_season_end', [i64(end)], [R(admin, true), W(config), W(seasonPda(id))]),
    activate: (by, id, current) => {
      const a = accounts(id);
      return ix('activate_season', [], [R(by, true), W(config), W(seasonPda(id)), current ? W(seasonPda(current)) : R(program), R(a.ss), R(a.ranking), R(a.runs), R(a.runsSprint), R(a.monument), R(a.board)]);
    },
  };

  async function readConfig() {
    const a = await c.getAccountInfo(config, 'confirmed');
    return a ? parseConfig(a.data) : null;
  }
  async function readSeason(id) {
    const a = await c.getAccountInfo(seasonPda(id), 'confirmed');
    return a ? parseSeason(a.data) : null;
  }
  /** the Config, made by the upgrade authority if it is missing; refuses if it names another admin */
  async function ensureConfig(upgrade, admin, operator, notice = 60) {
    let cfg = await readConfig();
    if (!cfg) {
      if (!upgrade) throw new Error('no Config on this cluster: the upgrade authority makes it once (init_config)');
      const programData = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER)[0];
      const pd = await c.getAccountInfo(programData, 'confirmed');
      if (!pd) throw new Error(`the program is not loaded upgradeable: start the validator with --upgradeable-program ${program.toBase58()} <so> ${upgrade.publicKey.toBase58()}`);
      if (pd.data[12] !== 1 || !new PublicKey(pd.data.subarray(13, 45)).equals(upgrade.publicKey)) throw new Error(`the program's upgrade authority is not ${upgrade.publicKey.toBase58()}`);
      await send([I.initConfig(upgrade.publicKey, admin.publicKey, operator.publicKey, notice)], [upgrade]);
      cfg = await readConfig();
    }
    if (!cfg.admin.equals(admin.publicKey)) throw new Error(`the Config's admin is ${cfg.admin.toBase58()}, not ${admin.publicKey.toBase58()}`);
    return cfg;
  }

  /**
   * a new season, made the way the lifecycle wants it: create (the next id) → set up → schedule → end the running
   * season (if `takeOver`) → activate. `setup(id, a)` replaces the default setup (secret account + secret, ranking,
   * run indexes, monument, board) for callers that test a step in between or set up on the TEE.
   * @param {Keypair} admin
   * @param {{ secret?: Buffer, start?: number, days?: number, end?: number, takeOver?: boolean,
   *   activate?: boolean, setup?: (id: number, a: ReturnType<typeof accounts>) => Promise<void> }} [o]
   */
  async function startSeason(admin, o = {}) {
    const { secret = crypto.randomBytes(32), start = Math.floor(Date.now() / 1000) - 60, days = 7, end, takeOver = true, setup, activate = true } = o;
    const cfg = await readConfig();
    if (!cfg) throw new Error('no Config: ensureConfig first');
    const id = cfg.count + 1, a = accounts(id);
    const endTs = end ?? start + Math.round(days * 86400);
    await send([I.create(admin.publicKey, id, start, endTs, sha(secret))], [admin]);
    if (setup) await setup(id, a);
    else {
      await send([I.initSecretAccount(admin.publicKey, id), I.setSecret(admin.publicKey, id, secret)], [admin]);
      await send([I.initRanking(admin.publicKey, id), I.initRuns(admin.publicKey, id, 0), I.initRuns(admin.publicKey, id, 1), I.initMonument(admin.publicKey, id), I.initBoard(admin.publicKey, id)], [admin]);
    }
    await send([I.schedule(admin.publicKey, id)], [admin]);
    if (!activate) return { id, secret, end: endTs, ...a };
    if (cfg.current) {
      const cur = await readSeason(cfg.current);
      if (cur && (cur.state === STATE.ACTIVE || cur.state === STATE.PAUSED)) {
        if (!takeOver) throw new Error(`season ${cfg.current} is running: pass takeOver to end it first`);
        await send([I.end(admin.publicKey, cfg.current)], [admin]);
      }
    }
    await send([I.activate(admin.publicKey, id, cfg.current)], [admin]);
    return { id, secret, end: endTs, previous: cfg.current, ...a };
  }

  return { ix: I, config, seasonPda, accounts, readConfig, readSeason, ensureConfig, startSeason, send };
}
