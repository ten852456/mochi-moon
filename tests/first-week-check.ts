// The town's first week (web/features/tutorial/firstWeek.ts, server game/rank.ts townWeekDone): the title "Moon Town
// Restorer" is earned from the server's own records once all 5 goals are done (every landmark repaired, one at Lv3,
// an egg hatched, a Sprint with 5 wins or a Classic run with 7+, the first Moon Gift chest), and not before; it comes
// before every rank and Tower title in TITLES so it never replaces a rank or Tower title as the one shown by default. Part of npm test.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'first-week-check-'));
const F = await import('../src/sim/farm');
const RK = await import('../src/shared/rank');
const { featsOf } = await import('../src/server/game/rank');
const { db } = await import('../src/server/store');

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
const P = 'fw-p1';
const has = () => RK.titlesEarned(featsOf(P)).includes('townRestored');
const now = Date.now();
db.players[P] = { id: P, name: 'W', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now };
const f = F.newFarm(now);
db.farms[P] = f;
check('a new town: no title', !has() && featsOf(P).townWeek === false);
f.lv = { lumber: 3, mine: 1, shrine: 1 };
f.cosmetics = ['kimono#1'];
db.daily[P] = { day: '2026-12-12', n: 7, t: now };
// biome-ignore lint/suspicious/noExplicitAny: a minimal finished-run row is enough for this check
const run = (wins: number, rules?: 'sprint') => db.runs.push({ runId: `fw-${db.runs.length}`, playerId: P, name: 'W', hero: 'knight', wins, losses: 3, day: wins + 3, build: { hero: 'knight', skills: [] }, stardust: 0, mode: 'casual', season: 'S1', finishedAt: now, ...(rules ? { rules } : {}) } as any);
run(6);
run(4, 'sprint');
check('four goals done, the best runs 6 (Classic) and 4 (Sprint): no title yet', !has());
run(5, 'sprint');
check('a Sprint with all 5 wins: the title', has());
f.lv.shrine = 0;
check('a ruin left: no title', !has());
f.lv.shrine = 1;
db.daily[P].n = 6;
check('6 Moon Gift claims (the chest not opened): no title', !has());
db.daily[P].n = 7;
f.cosmetics = [];
check('no egg hatched: no title', !has());
f.cosmetics = ['kimono#1'];
db.runs.splice(0);
run(7);
check('a Classic run with 7 wins counts too', has());
check('the title comes before every rank and Tower title in TITLES (the default shown title stays a rank or Tower one)', RK.TITLES.findIndex((t) => t.id === 'townRestored') < RK.TITLES.findIndex((t) => t.id === 'tower5'));
check('another player has nothing', !RK.titlesEarned(featsOf('fw-other')).includes('townRestored'));

console.log(fails ? `\n${fails} FAILED` : '\nall first-week checks passed');
process.exit(fails ? 1 : 0);
