// What a roll's save costs everyone (npm run bench-save): a db filled to the caps, then ROUNDS × N Crack requests
// from N different players arriving together, each in its own turn of the event loop as HTTP requests do. Reports
// how long the rolls took (from the moment they arrived to their answer) and how long the server could not answer
// anybody (event-loop delay). In-process, no HTTP; nothing is written outside a temp folder.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const N = Number(process.env.N ?? 20);
const ROUNDS = Number(process.env.ROUNDS ?? 5);
const dir = mkdtempSync(join(tmpdir(), 'bench-save-'));
process.env.DATA_DIR = dir;
process.env.SAVE_EVERY_MS = '600000'; // only the rolls save
const { db, FIGHT_CAP, PLAYER_CAP, RUN_CAP, TRACK_CAP } = await import('../src/server/store');
const F = await import('../src/sim/farm');
const { aiBuild } = await import('../src/sim/bot');
const { adminVaultGrant, handleVaultOps } = await import('../src/server/routes/vault');

const build = aiBuild('knight', 8, ['shield'], 7);
const now = Date.now();
for (let i = 0; i < PLAYER_CAP; i++) {
  const id = `p${i}`;
  db.players[id] = { id, name: `Mochi-${i}`, stardust: 500, runs: 5, wins: 30, losses: 10, createdAt: now - 1e9, updatedAt: now };
  db.farms[id] = F.newFarm(now - 1e9);
}
for (let i = 0; i < TRACK_CAP; i++) db.tracks[`r${i}`] = { name: 'x', playerId: `p${i % PLAYER_CAP}`, hero: 'knight', snaps: [], opps: [], days: { 1: 1, 2: 0, 3: 1 }, t: now };
for (let i = 0; i < RUN_CAP; i++)
  db.runs.push({ runId: `r${i}`, playerId: `p${i % 3000}`, name: `Mochi-${i}`, hero: 'knight', wins: i % 11, losses: 2, day: 12, build, stardust: 50, season: 's1', finishedAt: now - i * 1000 });
for (let i = 0; i < FIGHT_CAP; i++)
  db.fights.push({ id: `f${i}`, day: 5, seed: i, a: { name: 'a', build }, b: { name: 'b', build, ai: true }, winner: 0, v: 22, createdAt: now });

// the rollers: a C3 Seal, Moonstone and crystal each
const rollers: { playerId: string; seal: string }[] = [];
for (let i = 0; i < N * (ROUNDS + 1); i++) {
  const playerId = `p${i}`;
  db.farms[playerId].res.crystal = 50;
  const g = adminVaultGrant({ playerId, grants: [{ kind: 'seal', line: 'ice', grade: 'C', roll: 3, timing: 'late' }, { kind: 'moonstone', n: 3, source: 'firstClear' }] });
  const seal = (g.json as { vault?: { seals?: { id: string }[] } }).vault?.seals?.[0]?.id;
  if (g.status !== 200 || !seal) throw new Error('could not prepare a roller: ' + JSON.stringify(g.json).slice(0, 200));
  rollers.push({ playerId, seal });
}
console.log(`db at the caps: ${(JSON.stringify(db).length / 1e6).toFixed(1)} MB of JSON · ${ROUNDS} rounds of ${N} Cracks at once, each from another player\n`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function round(k: number): Promise<number[]> {
  const t0 = performance.now();
  return Promise.all(
    rollers.slice(k * N, (k + 1) * N).map(
      (r, i) =>
        new Promise<number>((done, fail) =>
          setImmediate(async () => {
            const res = await handleVaultOps({ playerId: r.playerId, ops: [{ op: 'crack', id: r.seal, rid: `bench-${k}-${i}-0000` }] });
            if (res.status !== 200) fail(new Error(`a roll answered ${res.status} ${JSON.stringify(res.json)}`));
            done(performance.now() - t0);
          }),
        ),
    ),
  );
}
await round(ROUNDS); // warm-up (not counted)
await sleep(300);
const loop = monitorEventLoopDelay({ resolution: 1 });
const lat: number[] = [];
const walls: number[] = [];
loop.enable();
for (let k = 0; k < ROUNDS; k++) {
  const ls = await round(k);
  lat.push(...ls);
  walls.push(Math.max(...ls));
  await sleep(300);
}
loop.disable();
lat.sort((a, b) => a - b);
const pct = (p: number) => lat[Math.min(lat.length - 1, Math.floor((lat.length * p) / 100))];
const ms = (x: number) => `${x.toFixed(0)} ms`;
console.log(`roll answered after        p50 ${ms(pct(50))} · p99 ${ms(pct(99))} · max ${ms(lat[lat.length - 1])}`);
console.log(`a round of ${N} is done in   ${ms(walls.reduce((a, b) => a + b, 0) / walls.length)} (mean)`);
console.log(`server could not answer    max ${ms(loop.max / 1e6)} at a stretch · p99 ${ms(loop.percentile(99) / 1e6)} (event-loop delay)`);
rmSync(dir, { recursive: true, force: true });
process.exit(0);
