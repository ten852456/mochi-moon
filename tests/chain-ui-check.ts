// Chain-mode UI helpers (pure parts): the player's text for chain errors (and that its code table still follows the
// program's GameError order), the town prediction that shows a plain
// action at once, and the ghost opponent's name. Part of npm test.
import fs from 'node:fs';
import { setLangValue } from '../src/shared/i18n';
import { HEROES_BY_ID } from '../src/sim/heroes';
import * as F from '../src/sim/farm';

// the chain modules read location / localStorage when loaded: a quiet browser stand-in
const g = globalThis as Record<string, unknown>;
g.location ??= new URL('http://localhost/play/');
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

const { GAME_ERRORS, friendlyChainError, gameErrorOf, noRandomness, vrfRetryFailure } = await import('../src/web/features/chain/chainErrors');
const { predictTown } = await import('../src/web/features/chain/townChain');
const { displayName, withLang } = await import('../src/web/i18n/lang');

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};

// ---------- errors ----------
const rs = fs.readFileSync('onchain/programs/mochi-game/src/lib.rs', 'utf8');
const enumBody = rs.slice(rs.indexOf('pub enum GameError {'), rs.indexOf('}', rs.indexOf('pub enum GameError {')));
const rustNames = [...enumBody.matchAll(/^\s+([A-Z][A-Za-z]*),\s*$/gm)].map((m) => m[1]);
check('the error table follows the program\'s GameError order', JSON.stringify(rustNames) === JSON.stringify([...GAME_ERRORS]), `${rustNames.length} codes`);
check('a program log names its error', gameErrorOf('Program log: AnchorError thrown in town.rs:231. Error Code: Rejected. Error Number: 6002.') === 'Rejected');
check('a status error gives its number', gameErrorOf('transaction failed: {"InstructionError":[1,{"Custom":6021}]}') === 'NoRuns');
check('a hex code is read too', gameErrorOf('custom program error: 0x1775') === 'SeasonRunning');
check('an unknown number is not a game error', gameErrorOf('{"Custom":42}') === null);
setLangValue('en');
check('NoRuns reads as a sentence', friendlyChainError('Error Code: NoRuns') === 'No runs left today and no ticket (craft one in the town)');
check('no SOL for the fee', friendlyChainError('Attempt to debit an account but found no record of a prior credit.') === 'Not enough SOL to pay the fee');
check('an expired blockhash', /expired/.test(friendlyChainError('Blockhash not found')));
check('offline: says the progress is safe, not a raw error', /offline.*safe on chain/i.test(friendlyChainError('offline: the browser has no network')));
check('a hung RPC reads as a slow network', /slow/.test(friendlyChainError('RPC: no answer after 8 s')));
check('anything else stays as it is', friendlyChainError('some other failure') === 'some other failure');
const nice = friendlyChainError('Error Code: StoreFull');
check('a friendly text stays friendly', friendlyChainError(nice) === nice);
// a VRF wait's retries: "not timed out yet" is expected; anything else is kept and shown when the wait gives up
const badTime = 6000 + GAME_ERRORS.indexOf('BadTime');
check('VRF retry: not timed out yet is no failure', vrfRetryFailure(new Error(`{"InstructionError":[1,{"Custom":${badTime}}]}`)) === null);
const wrapped = Object.assign(new Error('a friendly text'), { raw: 'Error Code: BadAccount' });
check('VRF retry: the raw error of a friendly one is read', vrfRetryFailure(wrapped) === 'BadAccount');
check('VRF retry: a network failure is kept, short', vrfRetryFailure(new Error('failed to fetch')) === 'failed to fetch');
check('VRF timeout: the message says the last retry', noRandomness('town', 120, 'BadAccount') === 'town: no randomness answer after 120 s (last retry: BadAccount)');
check('VRF timeout: no retry failed, no note', noRandomness('tower', 120, null, ' (press again)') === 'tower: no randomness answer after 120 s (press again)');
check('VRF timeout: the player reads the cause too', /has not answered yet.*\(BadAccount\)$/.test(friendlyChainError(noRandomness('town', 120, 'BadAccount'))));
check('VRF timeout: no cause, the plain sentence', friendlyChainError(noRandomness('town', 120, null)).endsWith('press again to keep waiting'));
const raw = GAME_ERRORS.filter((n) => friendlyChainError(`Error Code: ${n}`).includes(n));
check('no game error shows its code name', raw.length === 0, raw.join(' '));
setLangValue('th');
check('Thai text in Thai', /[฀-๿]/.test(friendlyChainError('Error Code: NotEnough')));
setLangValue('en');

// ---------- the town prediction ----------
const now = Date.UTC(2026, 11, 8, 6);
const f = F.newFarm(now);
const hero = f.owned[0];
const before = JSON.stringify(f);
const sent = predictTown(f, 500, [{ op: 'send', b: 'lumber', hero }], now, 1);
check('a send is shown at once', !('error' in sent) && sent.farm.jobs.lumber.some((j) => j.hero === hero));
check('the town it was given is not changed', JSON.stringify(f) === before);
const twice = predictTown(f, 500, [{ op: 'send', b: 'lumber', hero }, { op: 'send', b: 'mine', hero }], now, 1);
check('a refused op gives the game\'s reason', 'error' in twice && twice.error === 'hero already working', JSON.stringify(twice));
const stranger = Object.keys(HEROES_BY_ID).find((h) => !f.owned.includes(h))!;
const notMine = predictTown(f, 500, [{ op: 'send', b: 'lumber', hero: stranger }], now, 1);
check('a hero not owned is refused before sending', 'error' in notMine && notMine.error === 'hero not owned');
const cost = F.adoptCost(f);
const rich = structuredClone(f);
rich.res.crystal = cost.crystal;
const unlock = predictTown(rich, cost.stardust + 7, [{ op: 'unlock', hero: stranger }], now, 1);
check('an unlock costs its stardust', !('error' in unlock) && unlock.stardust === 7 && unlock.farm.owned.includes(stranger), JSON.stringify('error' in unlock ? unlock : unlock.stardust));

// collect / recall / upgrade show at once: what they give is not random (only lucky finds are)
const worked = structuredClone(f);
worked.jobs.lumber.push({ hero, since: now - 3 * 3600e3 });
const got = predictTown(worked, 500, [{ op: 'collect', b: 'lumber' }], now, 1);
check('a collect is shown at once, without its roll', !('error' in got) && got.farm.res.wood > worked.res.wood, 'error' in got ? got.error : `${worked.res.wood} → ${got.farm.res.wood}`);
const again = predictTown(worked, 500, [{ op: 'collect', b: 'lumber' }], now, 1);
check('the same collect predicts the same amount', !('error' in got) && !('error' in again) && got.farm.res.wood === again.farm.res.wood);

// the hatching machines read from chain: one slot per machine BUILT (program machines_of: 0 = 1), not the 3 the bytes
// have room for (2026-12-21: machines 2 and 3 showed as empty ones and an egg put there came back to the bag)
{
  const FB = await import('../src/web/features/chain/farmBytes');
  // after it: the machines' eggs, roll_tickets, roll_damaged, day_flags
  const machinesAt = FB.FARM_FIELDS - 3 - F.MACHINES_MAX - 1;
  const bytes = (machines: number) => {
    const b = new Uint8Array(FB.FARM_SIZE);
    b.fill(255, machinesAt + 1, machinesAt + 1 + F.MACHINES_MAX); // no egg in any machine
    b[machinesAt] = machines;
    return b;
  };
  check('a new town (machines byte 0) has 1 machine', F.machineSlots(FB.farmOfBytes(bytes(0))).length === 1 && F.machinesOf(FB.farmOfBytes(bytes(0))) === 1);
  check('a town with 2 machines built has 2 slots', F.machineSlots(FB.farmOfBytes(bytes(2))).length === 2);
  const one = FB.farmOfBytes(bytes(0));
  one.eggs = [{ kind: 3 }] as F.FarmState['eggs'];
  const second = predictTown(one, 0, [{ op: 'incubate', egg: 0, slot: 1 }], now, 1);
  check('an egg for a machine not built is refused before sending (as the program does)', 'error' in second, JSON.stringify('error' in second ? second.error : 'accepted'));
}

// ---------- player names (program board.rs: check_base_name, name_key, tagged) ----------
const { nameKey, nameProblem, tagged } = await import('../src/web/features/chain/chain');
check('name#TAG has 4 upper-case hex digits', tagged('Mochi', 0x1a2b) === 'Mochi#1A2B' && tagged('มอนจิ', 1) === 'มอนจิ#0001' && tagged('a', 0xffff) === 'a#FFFF');
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
check('a name is one name whatever its case', hex(nameKey('Mochi')) === hex(nameKey('mOCHI')) && hex(nameKey('Mochi')) !== hex(nameKey('Mochi2')));
const { createHash } = await import('node:crypto');
check('the name key is sha256 of the lower-cased bytes (as the program)', hex(nameKey('MoChi มอนจิ')) === createHash('sha256').update(Buffer.from('mochi มอนจิ')).digest('hex'));
check('names a player may choose', nameProblem('Mochi') === null && nameProblem('มอนจิ 2') === null);
check('names refused', nameProblem('') === 'empty' && nameProblem(' Mochi') === 'space at an end' && nameProblem('a#b') !== null && nameProblem('a' + String.fromCharCode(10) + 'b') !== null && nameProblem('x'.repeat(17)) === 'too long', String(nameProblem('a' + String.fromCharCode(10) + 'b')));
check('Thai letters: 14 fit the program’s 43 bytes, 15 do not', nameProblem('ก'.repeat(14)) === null && nameProblem('ก'.repeat(15)) === 'too long');

// ---------- the ghost opponent's name ----------
const thName = withLang('th', () => HEROES_BY_ID.knight.name);
const enName = withLang('en', () => HEROES_BY_ID.knight.name);
check('the two names differ (the test means something)', thName !== enName, `${thName} / ${enName}`);
const ghost = withLang('en', () => displayName(`Ghost · ${thName}`));
check('a ghost is marked on chain, in the reader’s language', ghost === `⛓ Ghost · ${enName}`, ghost);
check('a bot keeps its AI name', withLang('en', () => displayName(`AI · ${thName}`)) === `AI · ${enName}`);
check('in Thai the ghost reads Thai', withLang('th', () => displayName(`Ghost · ${enName}`)) === `⛓ ผี · ${thName}`);

// the Seasons admin tab offers each role only the calls the program lets it make (season.rs); the program decides,
// this keeps the screen honest
{
  const { actionsFor } = await import('../src/web/admin/seasons');
  const { PublicKey } = await import('@solana/web3.js');
  const k = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
  const cfg = { admin: k(1), pending: k(0), operator: k(2), current: 3, next: 4, count: 4, notice: 86400 };
  const row = (id: number, state: number, start = 0, end = 2e9) => ({ id, legacy: false, state, start, end, sim: 23, layout: 4, tower: 1, activated: 0, paused: 0, ended: 0, pausedSecs: 0, admin: k(1) });
  const now = 1e9;
  const adminOnly = ['schedule_season', 'unschedule_season', 'cancel_season', 'set_season_end', 'resume_season'];
  const op = [...actionsFor('operator', row(3, 2), cfg, now), ...actionsFor('operator', row(3, 3), cfg, now), ...actionsFor('operator', row(4, 1, now + 99), cfg, now)];
  check('the operator is offered only pause, never an admin call', JSON.stringify(op) === JSON.stringify(['pause_season']), op.join(','));
  check('a stranger: nothing on a running season before its end', actionsFor('anyone', row(3, 2), cfg, now).length === 0);
  check('a stranger: the crank once the end came', JSON.stringify(actionsFor('anyone', row(3, 2, 0, now - 1), cfg, now)) === JSON.stringify(['end_season']));
  check('a stranger: starts the queued season only at its start', actionsFor('anyone', row(4, 1, now + 99), cfg, now).length === 0 && actionsFor('anyone', row(4, 1, now - 1), cfg, now).includes('activate_season'));
  check('an ended or cancelled season offers nothing, to anyone', (['admin', 'operator', 'anyone'] as const).every((r) => actionsFor(r, row(3, 4), cfg, now).length === 0 && actionsFor(r, row(2, 5), cfg, now).length === 0));
  check('the admin: the lifecycle calls of each state', JSON.stringify(actionsFor('admin', row(3, 2), cfg, now)) === JSON.stringify(['pause_season', 'set_season_end', 'end_season']) && actionsFor('admin', row(4, 1, now + 99), cfg, now).includes('activate_season'));
  check('a legacy season offers nothing', actionsFor('admin', { ...row(3, 2), legacy: true }, cfg, now).length === 0);
  check('admin-only calls stay admin-only', (['operator', 'anyone', 'pending'] as const).every((r) => [row(3, 2), row(3, 3), row(4, 1), row(5, 0)].every((x) => actionsFor(r, x, cfg, now).every((a) => !adminOnly.includes(a)))));
}

// ---------- the game's season = Config.current_season (seasonConfig.ts) ----------
{
  const SC = await import('../src/web/features/chain/seasonConfig');
  const { PublicKey } = await import('@solana/web3.js');
  const k = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
  const now = 1_000_000;
  const cfg = (current: number, next = 0) => ({ admin: k(1), pending: k(0), operator: k(2), current, next, count: Math.max(current, next), notice: 86400 });
  const row = (id: number, state: number, end = now + 99, legacy = false) => ({ id, legacy, state, start: now - 99, end, sim: 23, layout: 4, tower: 1, activated: 0, paused: 0, ended: 0, pausedSecs: 0, admin: k(1) });
  const ph = SC.seasonPhase;
  check('season: no Config is not a season', ph(null, null, now) === 'noconfig');
  check('season: a Config that names none', ph(cfg(0, 5), null, now) === 'none');
  check('season: Active in its time is played', ph(cfg(3), row(3, SC.S.ACTIVE), now) === 'active');
  check('season: Paused', ph(cfg(3), row(3, SC.S.PAUSED), now) === 'paused');
  check('season: Ended, and Active / Paused past the end, are over', ph(cfg(3), row(3, SC.S.ENDED), now) === 'over' && ph(cfg(3), row(3, SC.S.ACTIVE, now), now) === 'over' && ph(cfg(3), row(3, SC.S.PAUSED, now - 1), now) === 'over');
  check('season: never guessed around (missing, another id, legacy, Draft / Scheduled / Cancelled as current)',
    ph(cfg(3), null, now) === 'bad' && ph(cfg(3), row(2, SC.S.ACTIVE), now) === 'bad' && ph(cfg(3), row(3, SC.S.ACTIVE, now + 99, true), now) === 'bad' && [SC.S.DRAFT, SC.S.SCHEDULED, SC.S.CANCELLED].every((st) => ph(cfg(3), row(3, st), now) === 'bad'));
  check('season: Active before its start (this browser\'s clock) still plays', ph(cfg(3), { ...row(3, SC.S.ACTIVE), start: now + 30 }, now) === 'active');
  check('season: a new wallet joins only an Active or Paused season', SC.canJoin('active') && SC.canJoin('paused') && !SC.canJoin('over') && !SC.canJoin('none'));
  check('season: over still lets a wallet already in it look and archive, not a new one', SC.canConnect('over', true) && !SC.canConnect('over', false) && !SC.canConnect('bad', true) && !SC.canConnect('noconfig', true));
  // the parsers against the program's field order, and against a byte image laid out as Anchor stores it
  const se = fs.readFileSync('onchain/programs/mochi-game/src/season.rs', 'utf8');
  const fields = (name: string) => { const i = se.indexOf(`pub struct ${name} {`); return [...se.slice(i, se.indexOf('\n}', i)).matchAll(/^\s+pub (\w+):/gm)].map((m) => m[1]).join(','); };
  check('season: the Config layout the parser reads', fields('Config') === 'version,bump,flags,admin,pending_admin,operator,current_season,next_season,season_count,min_end_notice,reserved', fields('Config'));
  check('season: the GameSeason layout the parser reads', fields('GameSeason') === 'admin,id,start_ts,end_ts,secret_commit,version,state,sim_version,layout,tower_version,created_ts,activated_ts,paused_ts,ended_ts,paused_secs,metadata_hash,pools,reserved', fields('GameSeason'));
  // layout 8: `pools` (the shards made, u16) took the first 2 reserved bytes; the account keeps its size
  check('season: GameSeason.pools sits after metadata_hash (byte 172) and reserved shrank to 126', 8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 6 + 40 + 32 === 172 && /pub reserved: \[u8; 126\]/.test(se.slice(se.indexOf('pub struct GameSeason {'))));
  const c = new Uint8Array(8 + 4 + 96 + 12 + 8 + 64);
  c.set(SC.accountDisc('Config'));
  c.set(k(7).toBytes(), 12);
  const cv = new DataView(c.buffer);
  cv.setUint32(12 + 96, 9, true); cv.setUint32(12 + 100, 10, true); cv.setUint32(12 + 104, 10, true); cv.setBigInt64(12 + 108, 3600n, true);
  const rc = SC.readConfig(c);
  check('season: a Config image reads back', SC.isConfig(c) && rc.admin.equals(k(7)) && rc.current === 9 && rc.next === 10 && rc.count === 10 && rc.notice === 3600);
  const gs = new Uint8Array(8 + 32 + 4 + 8 + 8 + 32 + 1 + 1 + 6 + 40 + 32 + 128);
  gs.set(SC.accountDisc('GameSeason'));
  const gv = new DataView(gs.buffer);
  gv.setUint32(40, 9, true); gv.setBigInt64(44, 100n, true); gv.setBigInt64(52, 200n, true); gs[8 + 32 + 4 + 8 + 8 + 32 + 1] = SC.S.PAUSED;
  const rg = SC.readGameSeason(gs);
  check('season: a GameSeason image reads back', SC.isGameSeason(gs) && rg.id === 9 && rg.start === 100 && rg.end === 200 && rg.state === SC.S.PAUSED);
  check('season: another account type is not taken for a Config or a season', !SC.isConfig(gs) && !SC.isGameSeason(c) && !SC.isGameSeason(new Uint8Array(gs.length)));
}

if (fails) {
  console.error(`${fails} chain UI check(s) failed`);
  process.exit(1);
}
console.log('all chain UI checks passed');
