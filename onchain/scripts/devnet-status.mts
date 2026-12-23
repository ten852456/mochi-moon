// Read-only status of the season setup on a cluster (no key, nothing sent): the program's Config, the season it names
// (state, times, the rule versions pinned at activation), what the browser client concludes from them (seasonConfig.ts,
// the code the page runs), and the season's setup accounts on Solana (delegated?) and on the TEE.
//   npx tsx onchain/scripts/devnet-status.mts [program id]
import { Connection, PublicKey } from '@solana/web3.js';
import * as SC from '../../src/web/features/chain/seasonConfig';
import { SIM_VERSION } from '../../src/sim/combat';
const P = new PublicKey(process.argv[2] ?? 'CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS'), DLP = 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh';
const c = new Connection('https://api.devnet.solana.com', 'confirmed'), tee = new Connection('https://devnet-tee.magicblock.app', 'confirmed');
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, P)[0];
const cfgAcc = await c.getAccountInfo(pda(Buffer.from('config')));
const cfg = cfgAcc && SC.isConfig(new Uint8Array(cfgAcc.data)) ? SC.readConfig(new Uint8Array(cfgAcc.data)) : null;
console.log('Config', pda(Buffer.from('config')).toBase58(), 'owner ok', cfgAcc?.owner.equals(P), cfg && { admin: cfg.admin.toBase58(), operator: cfg.operator.toBase58(), current: cfg.current, next: cfg.next, count: cfg.count, notice: cfg.notice });
if (!cfg) { console.log('no Config: the browser game will not start on this program (not set up)'); process.exit(1); }
const id = cfg.current;
if (!id) { console.log('the Config names no season yet'); process.exit(1); }
const sAcc = await c.getAccountInfo(pda(Buffer.from('season'), u32(id)));
const s = SC.readGameSeason(new Uint8Array(sAcc!.data));
const now = Math.floor(Date.now() / 1000);
console.log('Season', id, pda(Buffer.from('season'), u32(id)).toBase58(), { state: SC.SEASON_STATES[s.state], start: new Date(s.start * 1000).toISOString(), end: new Date(s.end * 1000).toISOString(), sim: s.sim, layout: s.layout, tower: s.tower, activated: new Date(s.activated * 1000).toISOString() });
console.log('the browser client would see: phase', SC.seasonPhase(cfg, s, now), '· TS SIM_VERSION', SIM_VERSION, s.sim === SIM_VERSION ? '= pinned' : '≠ pinned');
const setup = { season_secret: pda(Buffer.from('season_secret'), u32(id)), ranking: pda(Buffer.from('ranking'), u32(id)), runs: pda(Buffer.from('runs'), u32(id), u16(0)), runs_sprint: pda(Buffer.from('runs'), u32(id), u16(1)), monument: pda(Buffer.from('monument'), u32(id)), tboard: pda(Buffer.from('tboard'), u32(id)) };
const base = await c.getMultipleAccountsInfo(Object.values(setup));
const onTee = await tee.getMultipleAccountsInfo(Object.values(setup)).catch((e) => { console.log('TEE read', String(e).slice(0, 80)); return []; });
Object.keys(setup).forEach((k, i) => console.log(k.padEnd(14), Object.values(setup)[i].toBase58(), 'Solana owner', base[i]?.owner.toBase58() === DLP ? 'delegation program (delegated)' : base[i]?.owner.toBase58(), '· TEE', onTee[i] ? `readable ${onTee[i]!.data.length} B` : 'not readable without a token (private)'));
