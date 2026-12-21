// Cross-shard matchmaking (layout 8) and the guided run's 9-fight training callback on DEVNET + the MagicBlock TEE,
// with the REAL VRF oracle, through the browser's own client (src/web/features/chain/chain.ts, burner wallets).
// Runs against the season the Config names (made by devnet-new-season.mts --shards N); it makes no season.
//
//   DEVNET_KEYS=<file> FUND_KEY=<keypair> ADMIN_KEY=<game admin keypair> \
//     npx tsx onchain/scripts/devnet-xshard.mts [--wallets 7] [--out onchain/docs/devnet-xshard.json]
//
// Each wallet runs in its own process (chain.ts keeps one wallet per page): `worker <i> <phase>` prints one RESULT
// line. Wallet keys are SAVED to DEVNET_KEYS (xshard_w<i>) before any SOL moves; FUND_KEY gives each 0.25 SOL.
// Phases: connect (init + join_pool: the shard the Ranking's fill names), guided (begin_guided; buy nothing, so the
// training fight loses all 8 tries: 9 fight simulations in one VRF callback), run <ranked|casual> (a whole run;
// every fight: the shard the program rolled, ghost or bot, the ghost's owner, the callback's CU and CU limit),
// defense (finish_run WITHOUT the other shards' pools → DefensePending on the next begin → post_defense → begins),
// attack (wrong / old-season pool, a forged and a replayed VRF callback, admin instructions from a player key).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import bs58 from 'bs58';
import { fileURLToPath } from 'node:url';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';

const argv = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const KEYS = process.env.DEVNET_KEYS;
if (!KEYS) throw new Error('set DEVNET_KEYS=<file>');
const chainCfg = JSON.parse(fs.readFileSync(new URL('../../src/web/public/chain.json', import.meta.url), 'utf8'));
const RPC = process.env.RPC ?? chainCfg.rpc;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const readKeys = () => (fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS, 'utf8')) : {});
const keyOf = (i: number) => Keypair.fromSecretKey(Uint8Array.from(readKeys()[`xshard_w${i}`]));
const kpFile = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));

if (argv[0] === 'worker') await worker(Number(argv[1]), argv[2], argv[3]);
else await orchestrate();

// =====================================================================================================================
async function worker(i: number, phase: string, arg?: string) {
  const me = keyOf(i);
  const store = new Map<string, string>([['arena.chain.burner', JSON.stringify([...me.secretKey])]]);
  const g = globalThis as Record<string, unknown>;
  g.location = new URL('http://localhost/play/?chain=1&wallet=burner');
  g.history = { replaceState() {} };
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), key: () => null, get length() { return store.size; } };
  g.window = globalThis;
  const realFetch = globalThis.fetch;
  g.fetch = (u: string, o?: RequestInit) => (String(u).endsWith('/chain.json') ? Promise.resolve(new Response(JSON.stringify({ ...chainCfg, rpc: RPC, rpcBatch: 5 }))) : realFetch(u, o));
  const C = await import('../../src/web/features/chain/chain');
  const Rn = await import('../../src/web/features/chain/runChain');
  Rn.setChainQueue(C.chainQueue);
  const { simulate } = await import('../../src/sim/combat');
  const { eventFightOpts } = await import('../../src/sim/events');
  type RS = import('../../src/sim/run').RunState;
  const out: Record<string, unknown> = { wallet: i, owner: me.publicKey.toBase58(), phase };
  const done = (ok: boolean, extra: Record<string, unknown> = {}) => { console.log('RESULT ' + JSON.stringify({ ...out, ok, ...extra })); process.exit(0); };

  try {
    const st = await C.chainConnect();
    const P = C.chainParts()!;
    const OFF = C.PLAYER_OFF as Record<string, number>;
    const tee = P.game as Connection;
    const season = P.cfg.season as number;
    out.season = season;
    const player = async () => Buffer.from((await tee.getAccountInfo(P.playerPda()))!.data);
    const u16 = (b: Buffer, o: number) => b.readUInt16LE(o);
    const pools = new Map<number, PublicKey[]>();
    const ownersOf = async (shard: number) => {
      const a = await tee.getAccountInfo(P.poolOf(season, shard));
      if (!a) return [];
      const d = Buffer.from(a.data), used = d[30];
      const o = Array.from({ length: used }, (_, j) => new PublicKey(d.subarray(32 + j * 32, 64 + j * 32)));
      pools.set(shard, o);
      return o;
    };
    /** the VRF callback that answered request `reqSig`: its signature, CU used and the CU limit it ran with */
    const callbackOf = async (reqSig: string) => {
      for (let k = 0; k < 6; k++) {
        const sigs = await tee.getSignaturesForAddress(P.playerPda(), { limit: 6 }).catch(() => []);
        const idx = sigs.findIndex((s) => s.signature === reqSig);
        for (const s of (idx > 0 ? sigs.slice(0, idx) : sigs).reverse()) {
          const t = await tee.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
          const logs = t?.meta?.logMessages ?? [];
          if (!logs.some((l) => /Instruction: (ApplyRandom|Fulfill|VrfCallback|FarmApply)/.test(l))) continue;
          const line = logs.find((l) => l.startsWith(`Program ${P.cfg.program} consumed`)) ?? '';
          const m = /consumed (\d+) of (\d+)/.exec(line);
          return { sig: s.signature, cu: t?.meta?.computeUnitsConsumed ?? null, programCu: m ? Number(m[1]) : null, limit: m ? Number(m[2]) : null, err: t?.meta?.err ?? null };
        }
        await sleep(1500);
      }
      return { sig: null, cu: null, programCu: null, limit: null, err: 'callback not found' };
    };
    const p0 = await player();
    out.shard = u16(p0, OFF.shard);
    out.seat = p0[OFF.seat];
    out.knownShards = u16(p0, OFF.knownShards);
    out.shardState = await C.readShardState();
    if (phase === 'connect') done(st.status === 0, { status: st.status });

    const fights: Record<string, unknown>[] = [];
    const fight = async () => {
      const pre = await player();
      const oppShard = u16(pre, OFF.oppShard);
      const day = run!.day;
      const t0 = Date.now();
      let f: Awaited<ReturnType<typeof C.chainFight>>;
      try {
        f = await C.chainFight();
      } catch (e) {
        const after = await player().catch(() => null);
        fights.push({ day, oppShard, error: String((e as Error).message).slice(0, 200), pendState: after?.[OFF.pendState], cb: null });
        throw e;
      }
      const ms = Date.now() - t0;
      const post = await player();
      const kind = post[OFF.lastKind], seat = post[OFF.lastOppSeat], gShard = u16(post, OFF.lastOppShard);
      const owners = kind === 1 ? await ownersOf(gShard) : [];
      const ghostOwner = kind === 1 && seat > 0 ? owners[seat - 1]?.toBase58() : null;
      const cb = await callbackOf(f.sig);
      // replayed the way the game does (ui.ts): the chain's copy of the build, and the day's event (Casual runs have them)
      const replay = (simulate(f.build, f.opp, f.seed, day, eventFightOpts(f.event, f.build, f.opp)).winner === 0) === f.won;
      const rec = { day, oppShard, kind: kind === 1 ? 'ghost' : 'bot', ghostShard: kind === 1 ? gShard : null, ghostSeat: seat, ghostOwner, self: ghostOwner === me.publicKey.toBase58(), won: f.won, replay, event: f.event ? String((f.event as { id?: unknown }).id ?? 'yes') : null, ms, reqSig: f.sig, cb, knownShards: u16(post, OFF.knownShards) };
      fights.push(rec);
      adopt(f.run);
      return rec;
    };
    let run: RS | null = null;
    const adopt = (b: Uint8Array) => { run = Object.assign(C.runOf(b, 'ui'), { log: [], rating: 1000 }); };
    const playOut = async (buy: boolean) => {
      for (let s = 0; s < 90 && run && run.phase !== 'won' && run.phase !== 'dead'; s++) {
        const r = run as RS;
        if (r.phase === 'relic') { Rn.pickRelic(r, 0); await C.chainFlush(); continue; }
        if (r.phase === 'lastchance') { adopt((await C.chainRoll(7, 0)).run); continue; }
        if (r.phase === 'mark') { adopt((await C.chainRoll(8, r.skills.length ? 0 : -1)).run); continue; }
        if (buy) for (let k = 0; k < 5; k++) if (r.shop[k] && !Rn.buy(r, k)) break;
        if (C.chainQueued()) await C.chainFlush();
        await fight();
      }
    };
    const finish = async () => { if ((await C.chainState())?.status === 3) await C.chainFinish(); };
    const after = async () => {
      const p = await player();
      return { vsPost: p.readUInt32LE(OFF.vsPost), status: p[OFF.status], bestScore: p.readUInt32LE(OFF.bestScore), guided: p[OFF.guided], knownShards: u16(p, OFF.knownShards) };
    };

    if (phase === 'guided') {
      const b = await C.chainBeginRun('casual', 'classic', 12345 + i);
      out.guidedOffer = b.guided;
      adopt((await C.chainPickHero(0)).run);
      // buy nothing: the training opponent search loses every try (9 fight simulations in this callback)
      const tr = await fight();
      out.training = { ...tr, guidedAfter: (await player())[OFF.guided] };
      await playOut(true);
      await finish();
      done(!!b.guided && tr.cb?.err === null && (await player())[OFF.guided] === 2, { fights, end: await after() });
    }
    if (phase === 'resume') {
      // a run left waiting on a callback (the guided training fight before the fixed bot): the client's own recovery,
      // retry_request → a new VRF request → its callback; then the run is played out
      const pre = await player();
      out.before = { status: pre[OFF.status], pendState: pre[OFF.pendState], guided: pre[OFF.guided] };
      if (pre[OFF.pendState] === 1) {
        const t0 = Date.now();
        adopt(await C.chainWaitPending());
        const p = await player();
        out.recovered = { ms: Date.now() - t0, pendState: p[OFF.pendState], guided: p[OFF.guided], kind: p[OFF.lastKind] === 1 ? 'ghost' : 'bot', won: p[OFF.lastResult] === 2 };
      } else {
        const st = await C.chainState();
        if (st?.run) adopt(st.run);
      }
      if (run) await playOut(true);
      await finish();
      const end = await after();
      done(end.guided === 2 && end.status === 0 && end.vsPost === 0, { fights, end });
    }
    if (phase === 'run') {
      const mode = (arg ?? 'casual') as 'ranked' | 'casual';
      await C.chainBeginRun(mode, 'classic');
      adopt((await C.chainPickHero(0)).run);
      await playOut(true);
      await finish();
      const end = await after();
      done(end.vsPost === 0 && fights.every((f) => f.replay && !f.self), { fights, end, wins: run!.wins, losses: run!.losses });
    }
    if (phase === 'defense') {
      // play casual runs until one fights a ghost in ANOTHER shard; finish it without that shard's pool
      for (let n = 0; n < 4; n++) {
        await C.chainBeginRun('casual', 'classic');
        adopt((await C.chainPickHero(0)).run);
        await playOut(true);
        const p = await player();
        const others = C.otherShards(new Uint8Array(p), false);
        if (!others.length) { await finish(); continue; }
        // finish_run with no remaining pools (a cut-short finish: the Tower is the only extra account)
        await P.sendSession([P.ix('finish_run', [], [P.Rd(P.session.publicKey, true), P.W(P.playerPda()), P.W(P.pda([P.enc('secret'), P.u32(season), P.owner.toBytes()])), P.W(P.poolPda()), P.W(P.rankPda()), P.W(P.profilePda()), P.Rd(P.seasonPda()), P.W(P.towerPda())])]);
        const mid = await after();
        let refused = '';
        try {
          await P.sendSession([P.ix('begin_casual', [], [P.W(P.session.publicKey, true), P.W(P.playerPda()), P.W(P.pda([P.enc('secret'), P.u32(season), P.owner.toBytes()])), P.Rd(P.seasonSecretPda()), P.Rd(P.seasonPda()), P.W(P.profilePda()), ...P.vrfTail()])]);
        } catch (e) { refused = String((e as { raw?: string }).raw ?? '') + String((e as Error).message); }
        await C.flushDefense();
        const fin = await after();
        await C.chainBeginRun('casual', 'classic');
        done(mid.vsPost !== 0 && /6048|DefensePending/.test(refused) && fin.vsPost === 0, { fights, otherShards: others, vsPostAfterFinish: mid.vsPost, beginWhilePending: refused.match(/custom program error: 0x[0-9a-f]+|Custom":\d+|DefensePending/)?.[0] ?? refused.slice(0, 120), vsPostAfterPostDefense: fin.vsPost, beginAfter: 'ok' });
      }
      done(false, { fights, note: 'no cross-shard ghost met in 4 runs' });
    }
    if (phase === 'attack') {
      const res: Record<string, string> = {};
      const fails = async (f: () => Promise<unknown>) => { try { await f(); return 'ACCEPTED'; } catch (e) { const m = String((e as { raw?: string }).raw ?? '') + String((e as Error).message); return m.match(/custom program error: 0x[0-9a-f]+|"Custom":\d+|ConstraintAddress|AccountNotSigner|already been processed|Blockhash not found|[A-Za-z]+Error/)?.[0] ?? m.slice(0, 120); } };
      const secret = P.pda([P.enc('secret'), P.u32(season), P.owner.toBytes()]);
      await C.chainBeginRun('casual', 'classic');
      adopt((await C.chainPickHero(0)).run);
      const pl = await player();
      const want = u16(pl, OFF.oppShard), pools = (out.shardState as { pools: number }).pools;
      const wrong = (want + 1) % Math.max(2, pools);
      const reqKeys = (pool: PublicKey) => [P.W(P.session.publicKey, true), P.W(P.playerPda()), P.Rd(secret), P.Rd(pool), P.Rd(P.rankPda()), P.Rd(P.profilePda()), P.Rd(P.seasonPda()), ...P.vrfTail()];
      res.fightWithAnotherShardsPool = await fails(() => P.sendSession([P.ix('request_action', [10, 0, 0], reqKeys(P.poolOf(season, wrong)))]));
      res.fightWithOldSeasonPool = await fails(() => P.sendSession([P.ix('request_action', [10, 0, 0], reqKeys(P.poolOf(7, 0)))]));
      res.fightWithShardPastPools = await fails(() => P.sendSession([P.ix('request_action', [10, 0, 0], reqKeys(P.poolOf(season, pools + 5)))]));
      // a forged VRF callback: the player signs as if it were the VRF program's identity (any randomness)
      const cbKeys = [P.Rd(me.publicKey, true), P.W(P.playerPda()), P.W(secret), P.W(P.poolOf(season, want)), P.W(P.rankPda()), P.W(P.profilePda())];
      res.forgedCallback = await fails(() => P.sendSession([P.ix('apply_random', [...new Uint8Array(32).fill(7), 1, 0, 0, 0], cbKeys)]));
      // a replayed callback: an earlier real VRF callback transaction, sent again byte for byte
      const f = await fight();
      if (f.cb?.sig) {
        const t = await tee.getTransaction(f.cb.sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
        const raw = t ? new VersionedTransaction(t.transaction.message, t.transaction.signatures.map((s) => Buffer.from(bs58.decode(s)))).serialize() : null;
        res.replayedCallback = raw ? await fails(async () => { const s = await tee.sendRawTransaction(raw, { skipPreflight: false }); await tee.confirmTransaction(s, 'confirmed'); const r = await tee.getSignatureStatus(s); if (r.value?.err) throw new Error(JSON.stringify(r.value.err)); }) : 'no tx';
        const pAfter = await player();
        res.stateAfterReplay = `pendReq ${pAfter.readUInt32LE(OFF.pendReq)}, run day ${(pAfter[OFF.run])}`;
      }
      // the Game Admin's instructions from this player's key
      const adm = await import('./season-lifecycle.mjs');
      const LC = adm.lifecycle(new Connection(RPC, 'confirmed'), new PublicKey(P.cfg.program));
      const base = new Connection(RPC, 'confirmed');
      const sendBase = async (ixs: import('@solana/web3.js').TransactionInstruction[]) => {
        const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
        tx.feePayer = me.publicKey;
        tx.recentBlockhash = (await base.getLatestBlockhash()).blockhash;
        tx.sign(me);
        const r = await base.simulateTransaction(tx);
        if (r.value.err) throw new Error(JSON.stringify(r.value.err) + ' ' + (r.value.logs ?? []).filter((l) => /Error|error/.test(l)).slice(-1).join(''));
        return 'simulated ok';
      };
      res.initPoolByPlayer = await fails(() => sendBase([LC.ix.initPool(me.publicKey, season, pools)]));
      res.endSeasonByPlayer = await fails(() => sendBase([LC.ix.end(me.publicKey, season)]));
      res.createSeasonByPlayer = await fails(() => sendBase([LC.ix.create(me.publicKey, 999, 0, 1, Buffer.alloc(32))]));
      await playOut(true);
      await finish();
      done(Object.entries(res).every(([k, v]) => k === 'stateAfterReplay' || v !== 'ACCEPTED'), { attacks: res, fights });
    }
    done(false, { error: 'unknown phase' });
  } catch (e) {
    done(false, { error: String((e as Error).stack ?? e).slice(0, 600) });
  }
}

// =====================================================================================================================
async function orchestrate() {
  const N = Number(opt('--wallets', '7'));
  const OUT = opt('--out', fileURLToPath(new URL('../docs/devnet-xshard.json', import.meta.url)));
  const only = opt('--only', '');
  const saved = readKeys();
  for (let i = 0; i < N; i++) if (!saved[`xshard_w${i}`]) saved[`xshard_w${i}`] = [...Keypair.generate().secretKey];
  fs.writeFileSync(KEYS!, JSON.stringify(saved));
  const base = new Connection(RPC, { commitment: 'confirmed' });
  const log: Record<string, unknown>[] = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).log ?? [] : [];
  const save = (extra: Record<string, unknown> = {}) => fs.writeFileSync(OUT, JSON.stringify({ made: new Date().toISOString(), program: chainCfg.program, rpc: /api\.devnet|onfinality/.test(RPC) ? RPC : 'keyed devnet RPC (not stored)', note: 'DEVNET + MagicBlock TEE, real VRF oracle. cb.cu = the VRF callback transaction\'s computeUnitsConsumed; cb.limit = the CU limit the program ran with in it (from its log).', ...extra, log }, null, 1));

  if (!only || only === 'fund') {
    if (!process.env.FUND_KEY) throw new Error('set FUND_KEY=<keypair> (pays 0.25 SOL to each test wallet)');
    const funder = kpFile(process.env.FUND_KEY);
    for (let i = 0; i < N; i++) {
      const k = keyOf(i).publicKey;
      const have = await base.getBalance(k);
      if (have >= 0.2 * LAMPORTS_PER_SOL) continue;
      const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: k, lamports: Math.round(0.25 * LAMPORTS_PER_SOL) - have }));
      for (let t = 0; ; t++) {
        try { const s = await base.sendTransaction(tx, [funder]); await base.confirmTransaction(s, 'confirmed'); console.log(`funded w${i} ${k.toBase58()} · ${s}`); break; } catch (e) { if (t > 8) throw e; await sleep(5000 * (t + 1)); }
      }
    }
  }
  const runWorker = (i: number, phase: string, arg = '') => new Promise<Record<string, unknown>>((resolve) => {
    const t0 = Date.now();
    const ch = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), 'worker', String(i), phase, ...(arg ? [arg] : [])], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    ch.stdout.on('data', (d) => { buf += d; });
    ch.stderr.on('data', (d) => { buf += d; });
    ch.on('close', () => {
      const line = buf.split('\n').find((l) => l.startsWith('RESULT '));
      const r = line ? JSON.parse(line.slice(7)) : { wallet: i, phase, ok: false, error: buf.slice(-600) };
      r.ms = Date.now() - t0;
      log.push(r);
      save();
      console.log(`${r.ok ? 'OK  ' : 'FAIL'} w${i} ${phase}${arg ? ' ' + arg : ''} ${Math.round(r.ms / 1000)}s shard ${r.shard} seat ${r.seat}${r.error ? ' · ' + String(r.error).slice(0, 300) : ''}`);
      resolve(r);
    });
  });
  const plan: [number, string, string?][] = [];
  // --only fund: nothing else; --only a,b: those phases; no --only: fund and every phase
  const order = only === 'fund' ? [] : only ? only.split(',') : ['connect', 'guided', 'ranked', 'casual', 'defense', 'attack'];
  if (order.includes('connect')) for (let i = 0; i < N; i++) plan.push([i, 'connect']);
  // the last wallet (alone in the next shard) plays first, so the first shard's players have a ghost to meet there
  if (order.includes('guided')) for (const i of [N - 1, 0, 1, 2]) plan.push([i, 'guided']);
  if (order.includes('resume')) for (const i of [N - 1, 0, 1, 2]) plan.push([i, 'resume']);
  if (order.includes('ranked')) for (const i of [N - 1, ...Array.from({ length: N - 1 }, (_, k) => k)]) plan.push([i, 'run', 'ranked']);
  if (order.includes('casual')) for (const i of [N - 1, 0, 1]) plan.push([i, 'run', 'casual']);
  if (order.includes('defense')) plan.push([0, 'defense']);
  if (order.includes('attack')) plan.push([1, 'attack']);
  for (const [i, ph, a] of plan) await runWorker(i, ph, a);
  save();
  const all = log.filter((r) => r.ok !== undefined);
  console.log(`${all.filter((r) => r.ok).length}/${all.length} phases ok → ${OUT}`);
}
