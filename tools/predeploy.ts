// Pre-deploy gate for the on-chain game: every check in one run, before a program upgrade, a new season or a web
// release of the chain game. It sends NO transaction anywhere: the devnet stage only reads (getAccountInfo, getSlot).
//
//   npm run predeploy                         → every stage that can run here; a report at the end
//   npm run predeploy -- --only devnet,config → some stages (code, server, engine, config, devnet, browser, local)
//   npm run predeploy -- --skip server        → all but some
//   npm run predeploy -- --so <mochi_game.so> → also compare a local program build with the deployed code
//   OUT=<dir>                                 → where the report and logs go (default: <tmp>/mochi-predeploy)
//
// Stages
//   code    typecheck, lint, npm test (sim determinism, i18n, chain UI / cost / onboarding / sync checks …),
//           facts --check, build
//   server  the CI's API checks, each on a fresh server with an empty data folder (ports 18760-18764): security,
//           farm-api (fast town clock), market-api, tower-api, save-api
//   engine  TS → Rust parity (npm run ts-to-rust: fights and whole runs bit-exact) and the program's unit tests
//           (cargo test -p mochi-game; on Windows in WSL unless CARGO=native)
//   config  chain.json points at devnet only (RPC, TEE, ids well formed, top-up small), the Rust and TS versions
//           agree, the landing Play buttons open the chain game, no key material in the build or the repo
//   devnet  READ ONLY: the RPC really is devnet (genesis hash), the program is deployed and upgradeable (authority,
//           size, room for the next build), the TEE runs the same code, the Config's season is Active with the
//           client's sim / layout / Tower versions, its accounts exist and are delegated, the pool shards exist
//   browser the onboarding in a real browser (tests/e2e/e2e-onboard.mjs): landing → Play → Knight demo → story →
//           the wallet choice → the email card (nothing is sent). Needs Playwright: E2E_TOOLS=<folder with it>
//   local   the local-validator suites (onchain/engine/bench/*, session-test): needs the validator and local-vrf
//           already running as onchain/README "Play everything on a local validator" says; only with --only local
//           or --local. NOTE: chain-setup rewrites src/web/public/chain-local.json (restored at the end)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Connection, PublicKey } from '@solana/web3.js';
import * as SC from '../src/web/features/chain/seasonConfig';
import { baseConnection } from '../src/web/features/chain/rpcFallback';
import { hasRpcKey, withKeyedRpc } from '../src/shared/chainRpc';
import { SIM_VERSION } from '../src/sim/combat';
import { TOWER_FIGHT_VERSION } from '../src/sim/towerFight';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const STAGES = ['code', 'server', 'engine', 'config', 'devnet', 'browser', 'local'] as const;
type Stage = (typeof STAGES)[number];
const only = arg('--only')?.split(',') as Stage[] | undefined;
const skip = new Set((arg('--skip')?.split(',') ?? []) as Stage[]);
const want = (s: Stage) => (only ? only.includes(s) : s !== 'local' || args.includes('--local')) && !skip.has(s);
const OUT = process.env.OUT ?? path.join(os.tmpdir(), 'mochi-predeploy');
fs.mkdirSync(OUT, { recursive: true });
const WIN = process.platform === 'win32';

// ---------- results ----------
type Row = { stage: Stage; name: string; status: 'pass' | 'fail' | 'warn' | 'skip'; info: string; ms?: number };
const rows: Row[] = [];
let stage: Stage = 'code';
const mark = { pass: '✔', fail: '✘', warn: '!', skip: '–' };
function rec(name: string, status: Row['status'], info = '', ms?: number) {
  rows.push({ stage, name, status, info, ms });
  console.log(`  ${mark[status]} ${name}${info ? ` — ${info}` : ''}${ms ? ` (${(ms / 1000).toFixed(0)} s)` : ''}`);
}
const check = (name: string, ok: boolean, info = '', warnOnly = false) => rec(name, ok ? 'pass' : warnOnly ? 'warn' : 'fail', info);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- processes ----------
const logName = (name: string) => path.join(OUT, name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.log');
/** run a shell command to the end; its output goes to a log file (the tail is shown on failure) */
async function run(name: string, cmd: string, o: { env?: Record<string, string>; cwd?: string; timeout?: number } = {}) {
  const t0 = Date.now();
  const log = logName(name);
  const out = fs.createWriteStream(log);
  const p = spawn(cmd, { cwd: o.cwd ?? ROOT, env: { ...process.env, ...o.env }, shell: true, windowsHide: true });
  p.stdout.pipe(out);
  p.stderr.pipe(out);
  const timer = setTimeout(() => kill(p), o.timeout ?? 20 * 60_000);
  const code: number = await new Promise((r) => p.on('close', (c) => r(c ?? 1)));
  clearTimeout(timer);
  await new Promise((r) => out.end(r));
  const tail = fs.readFileSync(log, 'utf8').trim().split('\n').slice(-6).join(' ⏎ ').slice(-400);
  rec(name, code === 0 ? 'pass' : 'fail', code === 0 ? summaryLine(log) : `exit ${code} · ${tail} · log ${log}`, Date.now() - t0);
  return code === 0;
}
/** a check script's own count line (e.g. "42/42", "Found 76 warnings") when it prints one */
function summaryLine(log: string) {
  const t = fs.readFileSync(log, 'utf8');
  const counts = [...t.matchAll(/^[^\n]*\b\d+\s*\/\s*\d+\b[^\n]*(passed|checks|ok)[^\n]*$/gim)];
  const m = (counts.length ? [counts[counts.length - 1][0]] : null) ?? t.match(/(Found \d+ (warnings|errors)[^\n]*)/) ?? t.match(/(✓ built in [^\n]+)/);
  return m ? (m[1] ?? m[0]).trim().slice(0, 80) : '';
}
function kill(p: ChildProcess) {
  if (!p.pid) return;
  if (WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true });
  else try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); }
}
const started: ChildProcess[] = [];
/** start a game server on a fresh data folder and wait until it answers */
async function server(port: number, env: Record<string, string>) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mochi-pd-'));
  const log = fs.openSync(logName(`server-${port}`), 'w');
  const p = spawn('npx tsx src/server/index.ts', { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: data, ...env }, shell: true, detached: !WIN, stdio: ['ignore', log, log], windowsHide: true });
  started.push(p);
  for (let i = 0; i < 90; i++) {
    if (await fetch(`http://localhost:${port}/api/version`).then((r) => r.ok, () => false)) return { p, data };
    await sleep(1000);
  }
  throw new Error(`server on ${port} did not start (log ${logName(`server-${port}`)})`);
}
function stopAll() {
  for (const p of started.splice(0)) kill(p);
}
process.on('exit', stopAll);
process.on('SIGINT', () => { stopAll(); process.exit(130); });

const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const NET_FILE = readJson('src/web/public/chain.json');
/** chain.json as players get it: with SOLANA_RPC first when it is set here (as on Railway) */
const NET = JSON.parse(withKeyedRpc(JSON.stringify(NET_FILE), process.env));
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const isKey = (s: unknown) => { try { return typeof s === 'string' && new PublicKey(s).toBytes().length === 32; } catch { return false; } };
const rustConst = (file: string, name: string) => Number(fs.readFileSync(path.join(ROOT, file), 'utf8').match(new RegExp(`pub const ${name}: \\w+ = (\\d+);`))?.[1]);

// =====================================================================================================================
async function stageCode() {
  await run('typecheck', 'npm run typecheck');
  await run('lint (errors fail, warnings are the baseline)', 'npm run lint');
  await run('npm test (all unit checks)', 'npm test');
  await run('FACTS.md generated block up to date', 'npm run facts -- --check');
  await run('production build', 'npm run build');
}

async function stageServer() {
  const token = crypto.randomBytes(24).toString('hex');
  const suites: [string, number, Record<string, string>, string, Record<string, string>][] = [
    ['security checks', 18760, {}, 'npm run security', {}],
    ['town API (fast clock)', 18761, { FARM_TIME_SCALE: '3600' }, 'npm run farm-api', {}],
    ['Moon Market API', 18762, { MOON_MARKET: 'on', ADMIN_TOKEN: token }, 'npm run market-api', { ADMIN_TOKEN: token }],
    ['Tower API', 18763, { FARM_TIME_SCALE: '3600', ADMIN_TOKEN: token }, 'npm run tower-api', { ADMIN_TOKEN: token }],
  ];
  for (const [name, port, env, cmd, cenv] of suites) {
    try {
      const s = await server(port, env);
      await run(name, cmd, { env: { BASE: `http://localhost:${port}`, ...cenv } });
      kill(s.p);
      fs.rmSync(s.data, { recursive: true, force: true });
    } catch (e) { rec(name, 'fail', String(e)); }
  }
  // starts and kills its own server (a failed write, kill -9 after a roll, SIGTERM)
  await run('save API (crash safety)', 'npm run save-api', { env: { PORT: '18764' } });
}

async function stageEngine() {
  await run('TS → Rust parity (fights + whole runs bit-exact)', 'npm run ts-to-rust', { timeout: 40 * 60_000 });
  // Windows: in WSL by default (where the program is built; Git Bash's `link` hides the MSVC linker); CARGO=native
  const wsl = process.env.CARGO === 'wsl' || (WIN && process.env.CARGO !== 'native');
  const cmd = wsl
    ? `wsl -e bash -lc "cd \\"$(wslpath '${path.join(ROOT, 'onchain').replace(/\\/g, '/')}')\\" && cargo test -p mochi-game"`
    : 'cargo test -p mochi-game';
  await run(`program unit tests (cargo test -p mochi-game${wsl ? ', WSL' : ''})`, cmd, { cwd: path.join(ROOT, 'onchain'), timeout: 40 * 60_000 });
}

async function stageConfig() {
  const host = (u: string) => { try { return new URL(u).host; } catch { return ''; } };
  check('chain.json: RPC is Solana devnet', host(NET.rpc) === 'api.devnet.solana.com' || /devnet/.test(host(NET.rpc)), host(NET.rpc)); // the host only: SOLANA_RPC carries a key
  check('chain.json: nothing points at mainnet', !/mainnet/i.test(JSON.stringify(NET)));
  const keyed = [NET_FILE.rpc, ...(NET_FILE.rpcFallback ?? [])].filter(hasRpcKey);
  check('chain.json (committed): no RPC with a key in it (the repo is public: SOLANA_RPC)', !keyed.length, keyed.map((u) => new URL(u).host).join(', '));
  rec('RPC players get', process.env.SOLANA_RPC ? 'pass' : 'warn', process.env.SOLANA_RPC ? `SOLANA_RPC ${new URL(NET.rpc).host} first, then ${(NET.rpcFallback ?? []).map((u: string) => new URL(u).host).join(', ')}` : `no SOLANA_RPC here: the public ${new URL(NET.rpc).host} (rate limited when busy)`);
  check('chain.json: TEE is the devnet TEE', NET.mode !== 'tee' || /devnet/.test(host(NET.tee)), NET.tee);
  check('chain.json: program and TEE validator ids are valid keys', isKey(NET.program) && (NET.mode !== 'tee' || isKey(NET.validator)));
  check('chain.json: no season pinned (the game reads the Config)', !('season' in NET), 'season' in NET ? `season ${NET.season} is ignored` : '', true);
  check('chain.json: shard count set', Number.isInteger(NET.shards) && NET.shards >= 1, String(NET.shards));
  check('chain.json: game-key top-up ≤ 0.02 SOL', !NET.sessionTopUp || NET.sessionTopUp <= 20_000_000, `${(NET.sessionTopUp ?? 0) / 1e9} SOL`);
  check('chain.json: Privy app id set (email / Google wallet)', typeof NET.privyAppId === 'string' && /^c[a-z0-9]{20,30}$/.test(NET.privyAppId), NET.privyAppId ?? 'none', true);
  const local = readJson('src/web/public/chain-local.json');
  check('chain-local.json stays on this machine', /127\.0\.0\.1|localhost/.test(local.rpc ?? ''), local.rpc);

  const engineSim = rustConst('onchain/engine/mochi-engine/src/data.rs', 'SIM_VERSION');
  check('sim version: TS = Rust engine', engineSim === SIM_VERSION, `TS ${SIM_VERSION} · Rust ${engineSim}`);

  const landing = fs.readFileSync(path.join(ROOT, 'src/web/landing/landing.ts'), 'utf8');
  const plays = landing.match(/href="[^"]*" data-play=/g) ?? [];
  check('landing: every Play button opens the chain game', plays.length > 0 && plays.every((h) => h.includes('$' + '{PLAY_URL}')) && /PLAY_URL = '\/play\/\?chain=1'/.test(landing), `${plays.length} buttons`);
  const small = landing.match(/'free · no sign-up · no wallet'/);
  check('landing: no "no wallet" promise on the chain game\'s Play', !small, small ? 'the hero button still says "free · no sign-up · no wallet"' : '', true);

  // key material: a Solana secret key is 64 bytes (a JSON array of 64 numbers, or ~88 base58 characters under a
  // secret / private name: a transaction signature is as long and public)
  const SECRET = [/\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /(secret|private|priv|seed)\w*["']?\s*[:=]\s*["'`][1-9A-HJ-NP-Za-km-z]{86,88}["'`]/i];
  const scan = (files: string[]) => files.filter((f) => { try { const t = fs.readFileSync(f, 'utf8'); return SECRET.some((r) => r.test(t)); } catch { return false; } });
  const walk = (d: string): string[] => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(js|json|html|txt|map)$/.test(e.name) ? [path.join(d, e.name)] : []) : [];
  const dist = walk(path.join(ROOT, 'dist'));
  if (!dist.length) rec('build: no key material in dist/', 'skip', 'no build (run the code stage)');
  else { const hit = scan(dist); check('build: no key material in dist/', !hit.length, hit.map((f) => path.relative(ROOT, f)).join(', ') || `${dist.length} files`); }
  const tracked = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter((f) => /\.(json|ts|mts|mjs|js|env|txt|md)$/.test(f) && !f.startsWith('node_modules'));
  const hit = scan(tracked.map((f) => path.join(ROOT, f))).map((f) => path.relative(ROOT, f));
  check('repo: no key material in tracked files', !hit.length, hit.join(', ') || `${tracked.length} files`);
  const built = path.join(ROOT, 'dist/chain.json');
  if (fs.existsSync(built)) check('build: dist/chain.json = src/web/public/chain.json', fs.readFileSync(built, 'utf8') === fs.readFileSync(path.join(ROOT, 'src/web/public/chain.json'), 'utf8'), 'rebuild', true);

  const g = (a: string[]) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const dirty = g(['status', '--porcelain']);
  check('git: working tree clean (deploy what is committed)', !dirty, dirty ? `${dirty.split('\n').length} changed files` : `${g(['rev-parse', '--abbrev-ref', 'HEAD'])} @ ${g(['rev-parse', '--short', 'HEAD'])}`, true);
}

async function stageDevnet() {
  const c = baseConnection(NET); // as the game reads it: fallbacks and the plan's batch limit (rpcFallback.ts)
  const P = new PublicKey(NET.program);
  const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
  const DLP = 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh';
  const genesis = await c.getGenesisHash();
  check('RPC is devnet (genesis hash)', genesis === DEVNET_GENESIS, genesis === MAINNET_GENESIS ? 'THIS IS MAINNET' : genesis);
  if (genesis !== DEVNET_GENESIS) return;

  const prog = await c.getAccountInfo(P);
  check('program deployed and executable', !!prog?.executable && prog.owner.toBase58() === LOADER, prog ? prog.owner.toBase58() : 'no account');
  let code: Buffer | null = null;
  if (prog) {
    const pdAddr = new PublicKey(prog.data.subarray(4, 36));
    const pd = await c.getAccountInfo(pdAddr);
    if (pd) {
      const auth = pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null;
      check('program upgradeable (authority set)', !!auth, auth ? `authority ${auth}` : 'frozen: no upgrade possible', true);
      code = Buffer.from(pd.data.subarray(45));
      let end = code.length;
      while (end > 0 && code[end - 1] === 0) end--;
      const used = end;
      rec('deployed code', 'pass', `${used.toLocaleString()} B of ${code.length.toLocaleString()} B room · sha256 ${crypto.createHash('sha256').update(code.subarray(0, used)).digest('hex').slice(0, 16)}…`);
      const so = arg('--so');
      if (so) {
        const b = fs.readFileSync(so);
        const same = crypto.createHash('sha256').update(b).digest('hex') === crypto.createHash('sha256').update(code.subarray(0, b.length)).digest('hex') && code.subarray(b.length).every((x) => x === 0);
        check('local build fits the program account', b.length <= code.length, `${b.length.toLocaleString()} B build · ${code.length.toLocaleString()} B room${b.length > code.length ? ` → extend by ${(b.length - code.length).toLocaleString()} B first (solana program extend)` : ''}`);
        rec('local build vs deployed code', same ? 'pass' : 'warn', same ? 'identical: already deployed' : 'different: this build is not deployed yet');
      }
      // the TEE runs a copy of the same program under the same id
      if (NET.mode === 'tee') {
        const tee = new Connection(NET.tee, 'confirmed');
        const slot = await tee.getSlot().catch((e) => String(e));
        check('TEE answers', typeof slot === 'number', String(slot));
        const tpd = await tee.getAccountInfo(pdAddr).catch(() => null);
        const tcode = tpd ? Buffer.from(tpd.data.subarray(45)) : null;
        check('TEE runs the same program code as Solana', !!tcode && crypto.createHash('sha256').update(tcode).digest('hex') === crypto.createHash('sha256').update(code).digest('hex'), tcode ? '' : 'program data not readable on the TEE', !tcode);
      }
    }
  }

  // the Config and its season, as the browser reads them
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, P)[0];
  const cfgAcc = await c.getAccountInfo(pda(Buffer.from('config')));
  const cfg = cfgAcc && SC.isConfig(new Uint8Array(cfgAcc.data)) ? SC.readConfig(new Uint8Array(cfgAcc.data)) : null;
  check('Config exists and is readable', !!cfg, cfg ? `admin ${cfg.admin.toBase58()} · operator ${cfg.operator.toBase58()} · season ${cfg.current} (next ${cfg.next})` : 'no Config: the game will not start');
  if (!cfg?.current) return;
  const sAcc = await c.getAccountInfo(pda(Buffer.from('season'), u32(cfg.current)));
  const s = sAcc && SC.isGameSeason(new Uint8Array(sAcc.data)) ? SC.readGameSeason(new Uint8Array(sAcc.data)) : null;
  check('current season readable', !!s);
  if (!s) return;
  const now = Math.floor(Date.now() / 1000);
  const phase = SC.seasonPhase(cfg, s, now);
  const days = (s.end - now) / 86400;
  check(`season ${s.id} is Active`, phase === 'active', `${SC.SEASON_STATES[s.state]} · phase ${phase}`);
  check(`season ${s.id} has time left`, days > 0, `ends ${new Date(s.end * 1000).toISOString().slice(0, 16)} (${days.toFixed(1)} days)`);
  if (days > 0 && days < 7) rec('season ends within a week', 'warn', 'start the next season before players arrive');
  check('season sim version = this client', s.sim === SIM_VERSION, `season ${s.sim} · client ${SIM_VERSION} (a fight rule change needs a new season)`);
  const layout = rustConst('onchain/programs/mochi-game/src/lib.rs', 'LAYOUT');
  check('season account layout = this program build', s.layout === layout, `season ${s.layout} · program source ${layout}`);
  check('season Tower version not older than the client', !(s.tower > 0 && s.tower < TOWER_FIGHT_VERSION), `season ${s.tower} · client ${TOWER_FIGHT_VERSION}`);

  const setup: Record<string, PublicKey> = {
    'season secret': pda(Buffer.from('season_secret'), u32(s.id)), ranking: pda(Buffer.from('ranking'), u32(s.id)),
    monument: pda(Buffer.from('monument'), u32(s.id)), 'Tower board': pda(Buffer.from('tboard'), u32(s.id)),
  };
  const accs = await c.getMultipleAccountsInfo(Object.values(setup));
  Object.keys(setup).forEach((k, i) => {
    const o = accs[i]?.owner.toBase58();
    check(`season ${k} exists and is delegated to the TEE`, o === DLP, o ? (o === DLP ? '' : `owner ${o}`) : 'missing', NET.mode !== 'tee' && !!o);
  });
  const n = Math.max(1, NET.shards ?? 1);
  const pools = await c.getMultipleAccountsInfo(Array.from({ length: n }, (_, i) => pda(Buffer.from('pool'), u32(s.id), u16(i))));
  const made = pools.filter(Boolean).length;
  check('pool shards exist (6 seats each)', made > 0 && pools[NET.shard ?? 0] != null, `${made} of ${n} in chain.json → ${made * 6} seats`, made > 0);
  // seats taken (Pool: 8 disc + nonce 8, magic 4, season 4, layout 2, sim 2, shard 2, used 1), read where the pool lives
  const keys = pools.map((a, i) => (a ? pda(Buffer.from('pool'), u32(s.id), u16(i)) : null)).filter((k): k is PublicKey => !!k);
  const live = NET.mode === 'tee' ? await new Connection(NET.tee, 'confirmed').getMultipleAccountsInfo(keys).catch(() => []) : pools.filter(Boolean);
  const used = live.reduce((t, a) => t + (a && a.data.length > 30 ? a.data[30] : 0), 0);
  const free = made * 6 - used;
  if (live.length) check('pool: free seats for new players', free >= 6, `${used} of ${made * 6} seats taken · ${free} free${free < 6 ? ' (add shards: /admin → Seasons)' : ''}`, free > 0);
}

async function stageBrowser() {
  const tools = process.env.E2E_TOOLS;
  if (!tools || !fs.existsSync(path.join(tools, 'node_modules/playwright'))) {
    rec('onboarding in a real browser', 'skip', 'needs Playwright: E2E_TOOLS=<folder with `npm i playwright`> (tests/e2e/README.md)');
    return;
  }
  for (const f of ['lib.mjs', 'e2e-onboard.mjs']) fs.copyFileSync(path.join(ROOT, 'tests/e2e', f), path.join(tools, f));
  const port = 18765;
  try {
    await server(port, {});
    await run('onboarding in a real browser (e2e-onboard.mjs)', `node e2e-onboard.mjs http://localhost:${port} "${path.join(OUT, 'browser')}"`, { cwd: tools, timeout: 15 * 60_000 });
  } catch (e) { rec('onboarding in a real browser', 'fail', String(e)); }
}

async function stageLocal() {
  const rpc = process.env.LOCAL_RPC ?? 'http://127.0.0.1:18899';
  const up = await new Connection(rpc).getSlot().then(() => true, () => false);
  if (!up) { rec('local validator suites', 'skip', `no validator at ${rpc} (onchain/README: "Play everything on a local validator")`); return; }
  const genesis = await new Connection(rpc).getGenesisHash();
  if (genesis === DEVNET_GENESIS || genesis === MAINNET_GENESIS) { rec('local validator suites', 'fail', `${rpc} is not a local validator`); return; }
  const localJson = path.join(ROOT, 'src/web/public/chain-local.json');
  const keep = fs.readFileSync(localJson);
  const program = process.env.LOCAL_PROGRAM ?? readJson('src/web/public/chain-local.json').program;
  try {
    // a fresh season first: the pool shard has 6 seats, and the later suites end the season for their own
    await run('local: new season (chain-setup)', `node onchain/scripts/chain-setup.mjs ${program} ${rpc}`);
    await run('local: whole game (game-e2e)', `npx tsx onchain/engine/bench/game-e2e.mts ${rpc}`, { timeout: 40 * 60_000 });
    await run('local: browser client (client-e2e)', `npx tsx onchain/engine/bench/client-e2e.mts ${rpc}`);
    await run('local: social (social-e2e)', `npx tsx onchain/engine/bench/social-e2e.mts ${rpc}`);
    // these end the running season for their own
    await run('local: session key rules', `node onchain/scripts/session-test.mjs ${program} ${rpc}`);
    await run('local: randomness (local-e2e)', `npx tsx onchain/engine/bench/local-e2e.mts ${rpc}`);
    await run('local: player cost, season end, claim (cost-e2e)', `npx tsx onchain/engine/bench/cost-e2e.mts ${rpc}`);
    await run('local: client across pause / new season / RPC down', 'npx tsx onchain/engine/bench/season-client-e2e.mts');
  } finally {
    fs.writeFileSync(localJson, keep);
  }
}

// =====================================================================================================================
const RUNNERS: Record<Stage, () => Promise<void>> = { code: stageCode, server: stageServer, engine: stageEngine, config: stageConfig, devnet: stageDevnet, browser: stageBrowser, local: stageLocal };
const t0 = Date.now();
console.log(`Mochi Moon pre-deploy checks · ${new Date().toISOString()} · logs in ${OUT}`);
console.log('No transaction is sent: devnet is only read.\n');
for (const s of STAGES) {
  if (!want(s)) continue;
  stage = s;
  console.log(`▶ ${s}`);
  try { await RUNNERS[s](); } catch (e) { rec(`${s} stage stopped`, 'fail', String(e).slice(0, 300)); }
  stopAll();
}
const count = (st: Row['status']) => rows.filter((r) => r.status === st).length;
const md = [
  `# Pre-deploy report · ${new Date().toISOString().slice(0, 16)}`, '',
  `${count('pass')} passed · ${count('fail')} failed · ${count('warn')} warnings · ${count('skip')} skipped · ${((Date.now() - t0) / 60000).toFixed(1)} min`, '',
  '| Stage | Check | Result | Detail |', '|---|---|---|---|',
  ...rows.map((r) => `| ${r.stage} | ${r.name} | ${mark[r.status]} ${r.status} | ${r.info.replace(/\|/g, '/').replace(/\n/g, ' ')} |`),
].join('\n');
fs.writeFileSync(path.join(OUT, 'report.md'), md);
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(rows, null, 2));
console.log(`\n${count('pass')} passed · ${count('fail')} failed · ${count('warn')} warnings · ${count('skip')} skipped`);
for (const r of rows.filter((x) => x.status === 'fail' || x.status === 'warn')) console.log(`  ${mark[r.status]} [${r.stage}] ${r.name}: ${r.info.slice(0, 200)}`);
console.log(`report: ${path.join(OUT, 'report.md')}`);
console.log(count('fail') ? '\nNOT READY TO DEPLOY' : '\nREADY (read the warnings)');
process.exit(count('fail') ? 1 : 0);
