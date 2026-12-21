// Read-only snapshot of one season on devnet, before an upgrade or a take-over changes what the program can read:
// the Config, the GameSeason, its setup accounts (Solana and TEE copies, raw), the public Ranking and Pool shards as
// the TEE holds them, and every Player account of that season (address, owner, size, where it lives). Nothing is
// sent: the TEE login only proves the key (ADMIN_KEY, for the public accounts' reads).
//   ADMIN_KEY=<keypair> RPC=<devnet rpc> npx tsx onchain/scripts/devnet-snapshot.mts <season> <out.json> [program id]
import fs from 'node:fs';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { parseConfig, parseSeason } from './season-lifecycle.mjs';

const [ID, OUT] = [Number(process.argv[2]), process.argv[3]];
if (!ID || !OUT) throw new Error('usage: devnet-snapshot.mts <season> <out.json> [program id]');
const P = new PublicKey(process.argv[4] ?? 'CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS');
const DLP = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
const TEE = 'https://devnet-tee.magicblock.app';
const c = new Connection(process.env.RPC ?? 'https://api.devnet.solana.com', { commitment: 'confirmed', disableRetryOnRateLimit: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(what: string, f: () => Promise<T>): Promise<T> {
  for (let k = 0; ; k++) {
    try {
      return await f();
    } catch (e) {
      const m = String((e as Error).message ?? e);
      if (k >= 30 || !/429|rate limit|Too many|fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(m)) throw e;
      if (k % 5 === 0) console.log(`   ${what}: rate limited, waiting…`);
      await sleep(Math.min(4000 * (k + 1), 20_000));
    }
  }
}
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, P)[0];
const sid = u32(ID);
/** getMultipleAccountsInfo in groups of 5 (some RPC plans refuse more in one call) */
const many = async (cn: Connection, ks: PublicKey[]) => { const out = []; for (let i = 0; i < ks.length; i += 5) out.push(...(await cn.getMultipleAccountsInfo(ks.slice(i, i + 5)))); return out; };
const raw = (a: { owner: PublicKey; lamports: number; data: Buffer } | null) => a && { owner: a.owner.toBase58(), lamports: a.lamports, size: a.data.length, data: a.data.toString('base64') };

const config = pda(Buffer.from('config'));
const cfgAcc = await retry('Config', () => c.getAccountInfo(config));
const seasonKey = pda(Buffer.from('season'), sid);
const sAcc = await retry('season', () => c.getAccountInfo(seasonKey));
if (!cfgAcc || !sAcc) throw new Error('no Config or no season');
const cfg = parseConfig(cfgAcc.data), s = parseSeason(sAcc.data);
// how many pool shards: layout 7 seasons do not count them, so look until one is missing
const pools: PublicKey[] = [];
for (let n = 0; n < 64; n++) {
  const k = pda(Buffer.from('pool'), sid, u16(n));
  if (!(await retry('pool', () => c.getAccountInfo(k)))) break;
  pools.push(k);
}
const setup: Record<string, PublicKey> = {
  season_secret: pda(Buffer.from('season_secret'), sid), ranking: pda(Buffer.from('ranking'), sid),
  monument: pda(Buffer.from('monument'), sid), tboard: pda(Buffer.from('tboard'), sid),
  ...Object.fromEntries(pools.map((k, i) => [`pool_${i}`, k])),
};
const keys = Object.values(setup);
const onSolana = await retry('setup', () => many(c, keys));

let onTee: ({ owner: PublicKey; lamports: number; data: Buffer } | null)[] = [];
if (process.env.ADMIN_KEY) {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY, 'utf8'))));
  const ch = await (await fetch(`${TEE}/auth/challenge?pubkey=${kp.publicKey.toBase58()}`)).json();
  const sig = ed25519.sign(Buffer.from(ch.challenge, 'utf-8'), kp.secretKey.subarray(0, 32));
  const login = await (await fetch(`${TEE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: kp.publicKey.toBase58(), challenge: ch.challenge, signature: bs58.encode(sig) }) })).json();
  if (login.token) onTee = await new Connection(`${TEE}?token=${login.token}`, 'confirmed').getMultipleAccountsInfo(keys).catch(() => []) /* the TEE has no such limit */;
}

// the public Ranking (TEE copy when readable, else the Solana copy from its last commit)
const rk = (onTee[1] ?? onSolana[1])?.data;
const ranking = rk && {
  from: onTee[1] ? 'TEE' : 'Solana (last commit)', magic: rk.readUInt32LE(8), season: rk.readUInt32LE(12), used: rk[16], closed: rk[17], published: rk[18], issued: rk[19],
  entries: Array.from({ length: rk[16] }, (_, i) => {
    const o = 8 + 48 + i * 160;
    return { player: new PublicKey(rk.subarray(o, o + 32)).toBase58(), score: rk.readUInt32LE(o + 32), wins: rk[o + 37], losses: rk[o + 38], name: rk.subarray(o + 48, o + 48 + rk[o + 39]).toString('utf8') };
  }),
};
const poolSummary = pools.map((k, i) => {
  const d = (onTee[4 + i] ?? onSolana[4 + i])!.data;
  return { shard: i, address: k.toBase58(), from: onTee[4 + i] ? 'TEE' : 'Solana', season: d.readUInt32LE(20), layout: d.readUInt16LE(24), used: d[30], owners: Array.from({ length: d[30] }, (_, j) => new PublicKey(d.subarray(32 + j * 32, 64 + j * 32)).toBase58()) };
});

// every Player of this season: delegated ones sit under the delegation program on Solana (same bytes, same size)
const filters = [{ dataSize: 6720 }, { memcmp: { offset: 8 + 204, bytes: bs58.encode(sid) } }];
const players: { address: string; owner: string; size: number; on: string }[] = [];
for (const [prog, on] of [[DLP, 'delegated (Solana copy owned by the delegation program)'], [P, 'on Solana (not delegated)']] as const) {
  const list = await retry('players', () => c.getProgramAccounts(prog, { filters, dataSlice: { offset: 0, length: 8 + 72 } })).catch((e) => { console.log('player list', prog.toBase58(), String(e).slice(0, 120)); return []; });
  for (const a of list) players.push({ address: a.pubkey.toBase58(), owner: new PublicKey(a.account.data.subarray(48, 80)).toBase58(), size: 6720, on });
}

const snap = {
  made: new Date().toISOString(), program: P.toBase58(), season: ID,
  config: { address: config.toBase58(), admin: cfg.admin.toBase58(), operator: cfg.operator.toBase58(), current: cfg.current, next: cfg.next, count: cfg.count },
  gameSeason: { address: seasonKey.toBase58(), ...s, admin: s.admin?.toBase58?.() ?? s.admin },
  ranking, pools: poolSummary,
  players: { count: players.length, list: players },
  accounts: Object.fromEntries(Object.entries(setup).map(([k, v], i) => [k, { address: v.toBase58(), solana: raw(onSolana[i]), tee: k === 'season_secret' ? 'private (not read)' : raw(onTee[i]) }])),
  rawSeason: raw(sAcc), rawConfig: raw(cfgAcc),
};
fs.writeFileSync(OUT, JSON.stringify(snap, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
console.log(JSON.stringify({ config: snap.config, season: { state: s.state, start: s.start, end: s.end, layout: s.layout }, ranking: ranking && { from: ranking.from, used: ranking.used, closed: ranking.closed, top: ranking.entries.slice(0, 3) }, pools: poolSummary.map((p) => ({ shard: p.shard, used: p.used, layout: p.layout, from: p.from })), players: players.length }, null, 1));
