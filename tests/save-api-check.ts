// Save checks (src/server/store.ts requestSave, the roll rules in src/server/routes/vault.ts): `npm run save-api`.
// Unlike the other API checks this one starts its OWN local server (it has to kill and restart it and to break its
// data folder), in a fresh temp folder, on PORT (default 18242). Nothing outside that folder is touched.
//   1. several rolls at once on one account: only one is made at a time, the others get 409 busy
//   2. a write that fails: 503 save_failed, db.json untouched and readable, the retry answers once a save works
//   3. kill -9 right after a roll's reply: the roll is in db.json and still there after a restart
//   4. SIGTERM: the last changes are written before the server goes (not on Windows, where a signal is a hard kill)
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.PORT ?? '18242';
const BASE = `http://localhost:${PORT}`;
const TOKEN = 'save-check-token-0123456789abcdef';
const DATA_DIR = mkdtempSync(join(tmpdir(), 'save-check-'));
const DB_FILE = join(DATA_DIR, 'db.json');
const TMP = DB_FILE + '.tmp';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : info}`);
};
const post = async (u: string, b: unknown, admin = false) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json', ...(admin ? { authorization: 'Bearer ' + TOKEN } : {}) }, body: JSON.stringify(b) });
  return [r.status, await r.json()] as const;
};
const get = async (u: string) => {
  const r = await fetch(BASE + u);
  return [r.status, await r.json()] as const;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server: ChildProcess | null = null;
/** the timed save is pushed far away: whatever reaches the disk in these checks was written by a roll or a shutdown */
async function start(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    env: { ...process.env, PORT, DATA_DIR, ADMIN_TOKEN: TOKEN, TEST_TOOLS: 'on', SAVE_EVERY_MS: '600000' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  server = child;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`the server stopped at once (is port ${PORT} taken?)`);
    try {
      if ((await fetch(BASE + '/api/stats')).ok) return child;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('the server did not start');
}
const exited = (child: ChildProcess) => new Promise<void>((r) => (child.exitCode !== null || child.signalCode !== null ? r() : child.once('exit', () => r())));

type Seal = { id: string; grade: string; roll: number; crack?: number };
type View = { seals: Seal[]; moonstone: { bound: number; tradable: number } };
const moon = (v: View) => v.moonstone.bound + v.moonstone.tradable;
/** a test player (Seals C7-C9, Moonstone, a town with crystal) and a Seal of theirs that can crack */
async function player(id: string): Promise<{ v: View; seal: Seal }> {
  const [s] = await post('/api/admin/test-player', { playerId: id }, true);
  if (s !== 200) throw new Error('test-player answered ' + s);
  const [, v] = (await get('/api/vault?playerId=' + id)) as unknown as [number, View];
  const seal = v.seals.find((x) => x.grade === 'C' && x.roll >= 3 && x.roll < 10);
  if (!seal) throw new Error('the test player has no Seal to crack');
  return { v, seal };
}
const crack = (playerId: string, id: string, rid: string) => post('/api/vault', { playerId, ops: [{ op: 'crack', id, rid }] });
const onDisk = () => JSON.parse(readFileSync(DB_FILE, 'utf8')) as { vaults: Record<string, { lastCrack?: { rid: string; res: unknown }; seals: Seal[] }> };

try {
  await start();

  // 1. rolls at once on one account
  {
    let seen409 = false;
    let allGood = true;
    let info = '';
    for (let round = 0; round < 5 && !seen409; round++) {
      const P = `save-a${round}-${Date.now()}`;
      const { v, seal } = await player(P);
      const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => crack(P, seal.id, `at-once-${round}-${i}`)));
      const ok = rs.filter(([s]) => s === 200);
      const busy = rs.filter(([s, j]) => s === 409 && j.code === 'busy');
      const [, after] = (await get('/api/vault?playerId=' + P)) as unknown as [number, View];
      const made = after.seals.find((x) => x.id === seal.id)?.crack ?? 0;
      // every request is either made or refused as busy, and exactly the made ones were charged and counted
      if (ok.length + busy.length !== rs.length || ok.length < 1 || made !== ok.length || moon(after) >= moon(v)) {
        allGood = false;
        info = JSON.stringify({ statuses: rs.map(([s]) => s), made, moonBefore: moon(v), moonAfter: moon(after) });
      }
      seen409 ||= busy.length > 0;
    }
    check('at once: every roll is made or refused as busy, never half', allGood, info);
    check('at once: a roll during another roll of the same account → 409 busy', seen409);
  }

  // 2. a write that fails (a folder sits where the temp file goes)
  {
    const P = 'save-b-' + Date.now();
    const { v, seal } = await player(P);
    // one good roll first, so db.json exists and holds this player
    const first = await crack(P, seal.id, 'fail-test-0');
    check('fail: a roll before the fault → 200', first[0] === 200, JSON.stringify(first[1]));
    const before = readFileSync(DB_FILE);
    mkdirSync(TMP);
    const [s1, j1] = await crack(P, seal.id, 'fail-test-1');
    check('fail: the write fails → 503 save_failed, no roll in the reply', s1 === 503 && j1.code === 'save_failed' && !('cracks' in j1), JSON.stringify(j1));
    check('fail: db.json is untouched and readable', readFileSync(DB_FILE).equals(before) && onDisk().vaults[P]?.lastCrack?.rid === 'fail-test-0');
    const [s2, j2] = await crack(P, seal.id, 'fail-test-1');
    check('fail: the retry while the fault lasts → 503 again', s2 === 503 && j2.code === 'save_failed');
    const [, mid] = (await get('/api/vault?playerId=' + P)) as unknown as [number, View];
    // the store remembers only the last roll: a different roll now would make the unsaved one's retry roll again
    const [s2b, j2b] = await crack(P, seal.id, 'fail-test-2');
    const [, mid2] = (await get('/api/vault?playerId=' + P)) as unknown as [number, View];
    check('fail: no other roll is made while one is unsaved', s2b === 503 && j2b.code === 'save_failed' && moon(mid2) === moon(mid) && JSON.stringify(mid2.seals) === JSON.stringify(mid.seals), JSON.stringify(j2b));
    rmSync(TMP, { recursive: true });
    const [s3, j3] = await crack(P, seal.id, 'fail-test-1');
    check('fail: the retry after the fault → 200 with the roll, charged once', s3 === 200 && !!j3.cracks?.[0] && moon(j3) === moon(mid) && moon(mid) < moon(first[1]) && moon(first[1]) < moon(v), JSON.stringify({ s3, moon: [moon(v), moon(first[1]), moon(mid)] }));
    check('fail: that roll is on disk now', onDisk().vaults[P]?.lastCrack?.rid === 'fail-test-1' && JSON.stringify(onDisk().vaults[P].lastCrack?.res) === JSON.stringify(j3.cracks?.[0]));
    check('fail: the server is still up', (await get('/api/stats'))[0] === 200);
  }

  // 3. kill -9 right after the reply
  {
    const P = 'save-c-' + Date.now();
    const { seal } = await player(P);
    const [s1, j1] = await crack(P, seal.id, 'kill-test-1');
    const child = server!;
    child.kill('SIGKILL');
    await exited(child);
    const c = j1.cracks?.[0];
    check('kill -9: the roll was answered', s1 === 200 && !!c, JSON.stringify(j1));
    const d = onDisk().vaults[P];
    check('kill -9: the roll is in db.json', d?.lastCrack?.rid === 'kill-test-1' && JSON.stringify(d.lastCrack.res) === JSON.stringify(c) && d.seals.find((x) => x.id === seal.id)?.roll === c?.to);
    check('kill -9: no temp file is left behind', !existsSync(TMP));
    await start();
    const [, v2] = (await get('/api/vault?playerId=' + P)) as unknown as [number, View];
    check('kill -9: after the restart the Seal has the rolled value', v2.seals.find((x) => x.id === seal.id)?.roll === c?.to && moon(v2) === moon(j1));
    const [s2, j2] = await crack(P, seal.id, 'kill-test-1');
    check('kill -9: after the restart the same request gets the same answer', s2 === 200 && JSON.stringify(j2.cracks?.[0]) === JSON.stringify(c) && moon(j2) === moon(j1));
  }

  // 4. SIGTERM (a deploy): a change that only the timed save would have written is on disk when the server is gone
  if (process.platform !== 'win32') {
    const P = 'save-d-' + Date.now();
    const { seal } = await player(P);
    const [s1] = await post('/api/vault', { playerId: P, ops: [{ op: 'equip', id: seal.id, hero: 'knight' }] });
    const child = server!;
    child.kill('SIGTERM');
    await exited(child);
    const d = onDisk().vaults[P] as unknown as { seals: { id: string; on?: string }[] } | undefined;
    check('SIGTERM: the server left cleanly', child.exitCode === 0, String(child.exitCode));
    check('SIGTERM: the last change (a Seal put on) is in db.json', s1 === 200 && d?.seals.find((x) => x.id === seal.id)?.on === 'knight', JSON.stringify(d?.seals.find((x) => x.id === seal.id)));
  } else console.log('· SIGTERM check skipped on Windows (a signal is a hard kill there)');
} catch (e) {
  fails++;
  console.error('✘ stopped:', (e as Error).message);
} finally {
  const child = server as ChildProcess | null;
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await exited(child);
  }
  rmSync(DATA_DIR, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} check(s) failed` : '\nall save checks passed');
process.exit(fails ? 1 : 0);
