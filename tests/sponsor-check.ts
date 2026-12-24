// Sponsored test SOL (src/server/routes/sponsor.ts), through the real server with a made-up Solana RPC: who gets SOL,
// how much, once, every limit, a restart in the middle, and never off devnet.   npx tsx tests/sponsor-check.ts
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Keypair, SystemInstruction, SystemProgram, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { accountDisc } from '../src/web/features/chain/seasonConfig';
import * as SC from '../src/web/features/chain/setupCost';

let failed = 0;
const check = (n: string, ok: boolean, d = '') => { if (!ok) failed++; if (!ok || process.env.VERBOSE) console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${d ? ` · ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DEVNET = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const EACH = 180_000_000;
const PROGRAM = (JSON.parse(fs.readFileSync('src/web/public/chain.json', 'utf8')) as { program: string }).program;
const net = JSON.parse(fs.readFileSync('src/web/public/chain.json', 'utf8')) as { sessionTopUp?: number };

// ---------- the price: what is sent covers the full setup ----------
const make: SC.Acct[] = ['player', 'secret', 'builds', 'profile', 'tower', 'name', 'slice', 'slice', 'slice', 'gear'];
const full = SC.setupCost({ rate: 2575, make, delegate: make, topUp: net.sessionTopUp ?? 0, txs: 6 });
check('the amount covers the full setup (name, Tower storage, equipment, game key)', full.need <= EACH && full.need > EACH * 0.85, `need ${full.need}`);

// ---------- the made-up chain ----------
const sponsor = Keypair.generate();
const world = { genesis: DEVNET, season: 10, height: 1000, down: false, land: true, bal: new Map<string, number>(), txs: new Map<string, 'ok'>(), paid: [] as { to: string; lamports: number }[] };
world.bal.set(sponsor.publicKey.toBase58(), 10e9);
const config = () => { const d = Buffer.alloc(200); Buffer.from(accountDisc('Config')).copy(d); d.writeUInt32LE(world.season, 12 + 96); return d; };
const ctx = { slot: 1 };
const rpc = createServer((req, res) => {
  let s = '';
  req.on('data', (c) => { s += c; });
  req.on('end', () => {
    if (world.down) { res.writeHead(500); return res.end(); }
    const { id, method, params } = JSON.parse(s) as { id: string; method: string; params: any[] };
    const reply = (result: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })); };
    if (method === 'getGenesisHash') return reply(world.genesis);
    if (method === 'getAccountInfo') return reply({ context: ctx, value: { data: [config().toString('base64'), 'base64'], owner: PROGRAM, lamports: 1, executable: false, rentEpoch: 0 } });
    if (method === 'getBalance') return reply({ context: ctx, value: world.bal.get(params[0]) ?? 0 });
    if (method === 'getLatestBlockhash') return reply({ context: ctx, value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: world.height + 150 } });
    if (method === 'getBlockHeight') return reply(world.height);
    if (method === 'getSignatureStatuses') return reply({ context: ctx, value: [world.txs.has(params[0][0]) ? { slot: 1, confirmations: 1, err: null, confirmationStatus: 'confirmed' } : null] });
    if (method === 'sendTransaction') {
      const tx = Transaction.from(Buffer.from(params[0], 'base64')), sig = bs58.encode(tx.signature!);
      if (world.land && !world.txs.has(sig)) {
        const t = SystemInstruction.decodeTransfer(tx.instructions[0]);
        if (!tx.instructions[0].programId.equals(SystemProgram.programId) || !tx.verifySignatures()) throw new Error('bad transaction');
        const from = t.fromPubkey.toBase58(), to = t.toPubkey.toBase58(), n = Number(t.lamports);
        world.bal.set(from, world.bal.get(from)! - n - 5000);
        world.bal.set(to, (world.bal.get(to) ?? 0) + n);
        world.txs.set(sig, 'ok');
        world.paid.push({ to, lamports: n });
      }
      return reply(sig);
    }
    res.writeHead(400); res.end();
  });
});
const RPC_PORT = 18461, PORT = 18462, B = `http://127.0.0.1:${PORT}`;
await new Promise<void>((r) => rpc.listen(RPC_PORT, '127.0.0.1', r));

// ---------- the server ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mochi-sponsor-'));
let proc: ChildProcess;
let out = '';
async function start(env: Record<string, string> = {}) {
  proc = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, ADMIN_TOKEN: 'sponsor-check-token-1234567890-abcdefgh', SPONSOR_RPC: `http://127.0.0.1:${RPC_PORT}`, SPONSOR_KEY: JSON.stringify([...sponsor.secretKey]), SPONSOR_CODES: 'survey-a1:4,other-b2:50', SPONSOR_DAILY: '6', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout!.on('data', (c) => { out += c; });
  proc.stderr!.on('data', (c) => { out += c; });
  for (let i = 0; i < 150; i++) { if (await fetch(`${B}/api/version`).then((r) => r.ok, () => false)) return; await sleep(100); }
  throw new Error('the server did not start: ' + out);
}
const stop = () => new Promise<void>((r) => { proc.once('exit', () => r()); proc.kill('SIGKILL'); });
const wallet = () => Keypair.generate().publicKey.toBase58();
const ask = async (w: unknown, code: unknown = 'survey-a1') => {
  const r = await fetch(`${B}/api/sponsor`, { method: 'POST', body: JSON.stringify({ wallet: w, code }) });
  const j = (await r.json()) as { state?: string; reason?: string; error?: string };
  return `${r.status} ${j.state ?? j.reason ?? j.error}`;
};
const admin = async (body?: unknown) => (await fetch(`${B}/api/admin/sponsor`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer sponsor-check-token-1234567890-abcdefgh' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>;
const is = async (n: string, got: Promise<string>, want: string) => { const g = await got; check(n, g === want, `${g}, wanted ${want}`); };

try {
  await start();
  const a = wallet();
  await is('a new wallet with the code is paid', ask(a), '200 ok');
  check('it gets the fixed amount', world.bal.get(a) === EACH);
  await is('asked again with enough SOL: nothing more', ask(a), '409 already');
  world.bal.set(a, 0);
  await is('spent it: not a second time this season', ask(a), '409 already');
  await is('a wrong code', ask(wallet(), 'nope-nope'), '403 unknown code');
  await is('no code', ask(wallet(), null), '403 unknown code');
  await is('not an address', ask('hello'), '400 not a wallet address');
  await is('a program address (no wallet can sign for it)', ask('BxJqFfjgskkq4RsRA8rrzyv7kTHfZz2LHbvyrnc4qPcC'), '400 not a wallet address');
  const rich = wallet();
  world.bal.set(rich, EACH);
  await is('a wallet that has enough', ask(rich), '200 enough');
  const some = wallet();
  world.bal.set(some, 100_000_000);
  await is('a wallet with some SOL', ask(some), '200 ok');
  check('is only filled up', world.paid.at(-1)!.lamports === EACH - 100_000_000 && world.bal.get(some) === EACH);
  const b = wallet(), n0 = world.paid.length;
  const twice = await Promise.all([ask(b), ask(b), ask(b)]);
  check('three requests at once pay once', twice.every((x) => x === '200 ok') && world.paid.length === n0 + 1, twice.join(' / '));
  // one place left under this code: 5 wallets at once
  const five = await Promise.all(Array.from({ length: 5 }, () => ask(wallet())));
  check('5 wallets for the code\'s last place: one gets it', five.filter((x) => x === '200 ok').length === 1 && five.filter((x) => x === '403 used up').length === 4, five.join(' / '));
  await stop();
  await start();
  await is('after a restart the code is still used up', ask(wallet()), '403 used up');
  await is('and a paid wallet is still paid', ask(b, 'other-b2'), '409 already');

  // sent but not seen, then the server dies: the grant is on disk, and the chain decides
  world.land = false;
  const c = wallet();
  const lost = ask(c, 'other-b2').catch(() => 'cut');
  await sleep(2500);
  await stop();
  await lost;
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'sponsor.json'), 'utf8')) as { grants: { w: string; st: string }[] };
  check('the grant was saved before the answer', onDisk.grants.some((g) => g.w === c && g.st === 'sent'));
  await start();
  world.land = true;
  await is('its transaction may still land: not paid again', ask(c, 'other-b2'), '200 pending');
  world.height += 1000;
  await is('it can never land now: paid once', ask(c, 'other-b2'), '200 ok');
  check('one payment to that wallet', world.paid.filter((p) => p.to === c).length === 1);

  world.down = true;
  await is('the RPC is down', ask(wallet(), 'other-b2'), '503 failed');
  world.down = false;
  const had = world.bal.get(sponsor.publicKey.toBase58())!;
  world.bal.set(sponsor.publicKey.toBase58(), 100_000_000);
  await is('the sponsor wallet is empty', ask(wallet(), 'other-b2'), '503 empty');
  check('the admin page warns', (await admin()).low === true);
  world.bal.set(sponsor.publicKey.toBase58(), had);

  check('admin: off', (await admin({ on: false })).ok === true);
  await is('switched off', ask(wallet(), 'other-b2'), '503 off');
  await stop();
  await start();
  await is('still off after a restart', ask(wallet(), 'other-b2'), '503 off');
  await admin({ on: true });
  await is('on again: the 6th of the day', ask(wallet(), 'other-b2'), '200 ok');
  await is('the day\'s limit', ask(wallet(), 'other-b2'), '403 used up today');
  check('the admin API needs its token', (await fetch(`${B}/api/admin/sponsor`)).status === 401);
  check('the key is in no answer', !JSON.stringify(await admin()).includes(bs58.encode(sponsor.secretKey)) && !JSON.stringify(await admin()).includes([...sponsor.secretKey].slice(0, 8).join(',')));
  await stop();

  world.season = 11;
  await start({ SPONSOR_DAILY: '50' });
  world.bal.set(b, 0);
  await is('a new season: a returning wallet is paid again', ask(b, 'other-b2'), '200 ok');
  await stop();

  const paid = world.paid.length;
  world.genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  await start({ SPONSOR_DAILY: '50' });
  await is('mainnet: refused', ask(wallet(), 'other-b2'), '503 failed');
  check('nothing was sent there', world.paid.length === paid);
  await stop();
  world.genesis = DEVNET;

  await start({ SPONSOR_KEY: '' });
  await is('no key: off', ask(wallet(), 'other-b2'), '503 off');
  await stop();
  fs.writeFileSync(path.join(dir, 'sponsor.json'), '{broken');
  await start({ SPONSOR_DAILY: '50' });
  await is('an unreadable list: nothing is sent', ask(wallet(), 'other-b2'), '503 off');
  check('and the file is left as it is', fs.readFileSync(path.join(dir, 'sponsor.json'), 'utf8') === '{broken');
  check('the key is never logged', !out.includes([...sponsor.secretKey].slice(0, 8).join(',')) && !out.includes(bs58.encode(sponsor.secretKey)));
} finally {
  proc!.kill('SIGKILL');
  rpc.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failed) { console.error(`${failed} sponsor checks FAILED`); process.exit(1); }
console.log('sponsored test SOL: paid once per wallet and season, within every limit, on devnet only');
process.exit(0);
