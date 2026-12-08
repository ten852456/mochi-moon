// Load sanity for a public round (npm run load): N new players at once, each doing a first session's API calls
// against a LOCAL server: version, banner, events, profile, town, store, the Ranked offer, a whole Casual run played
// by the bot (the tutorial fight first), the run's finish, a name, the town again, the board and the Tower.
// Reports how long the calls took (p50 / p95 / p99 per route and over all) and every answer that was not 2xx.
//
//   PORT=18249 DATA_DIR=$(mktemp -d) npm start            # a local server with an empty data folder
//   BASE=http://localhost:18249 npm run load              # 50 players from one address (a classroom's shared IP)
//   BASE=... IPS=each npm run load                        # 50 players, each from an address of their own
//   N=30 THINK_MS=200 RAMP_MS=5000 npm run load           # 30 players, a pause between calls, starts spread out
//
// The script only talks to localhost: it creates players, towns and runs (CLAUDE.md: never write to live or staging
// data from a script). IPS=each sets x-real-ip per player, which the server reads the way it does behind the proxy.
import { botShopTurn } from '../src/sim/bot';
import { RUN_VERSION, applyMark, chooseLastChance, newRun, recordResult, toBuild } from '../src/sim/run';

const BASE = (process.env.BASE ?? 'http://localhost:8787').replace(/\/$/, '');
const N = Math.max(1, Number(process.env.N ?? 50) || 50);
const THINK_MS = Math.max(0, Number(process.env.THINK_MS ?? 0) || 0);
const RAMP_MS = Math.max(0, Number(process.env.RAMP_MS ?? 0) || 0);
const EACH = process.env.IPS === 'each';

const host = new URL(BASE).hostname;
if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
  console.error(`load: ${BASE} is not a local server. This script creates players and runs: it only runs against localhost.`);
  process.exit(2);
}

const tag = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
/** one shared address for everyone (a new one per script run, so an earlier run's limits do not count), or one each */
const natIp = `10.${200 + Math.floor(Math.random() * 50)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const ipOf = (i: number) => (EACH ? `10.${100 + Math.floor(i / 60_000)}.${Math.floor(i / 250) % 250}.${1 + (i % 250)}` : natIp);

interface Call {
  route: string;
  ms: number;
  status: number;
  error?: string;
}
const calls: Call[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** the fields of an answer this script reads */
interface Answer {
  error?: string;
  rating: number;
  won: boolean;
  fightId: string;
  opponent: { name: string; ai: boolean };
}

async function call(i: number, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: Answer | null }> {
  if (THINK_MS) await sleep(THINK_MS * (0.5 + Math.random()));
  const route = `${method} ${path.split('?')[0]}`;
  const t0 = performance.now();
  let status = 0;
  let json: Answer | null = null;
  let error: string | undefined;
  try {
    const r = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-real-ip': ipOf(i) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    status = r.status;
    const text = await r.text();
    try {
      json = JSON.parse(text);
    } catch {
      error = 'not JSON: ' + text.slice(0, 80);
    }
    if (status >= 300) error = String(json?.error ?? text.slice(0, 80));
  } catch (e) {
    error = String((e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message);
  }
  calls.push({ route, ms: performance.now() - t0, status, error });
  return { status, json };
}

/** what a first session did not get to, per player */
const stopped: string[] = [];
let finished = 0;

async function player(i: number) {
  if (RAMP_MS) await sleep((RAMP_MS * i) / N);
  const playerId = `load-${tag}-${i}`;
  const q = '?playerId=' + playerId;
  const name = `Load ${i}`;
  // the page opens
  await call(i, 'GET', '/api/version');
  await call(i, 'GET', '/api/announce');
  await call(i, 'POST', '/api/events', { v: `v-${tag}-${i}`, p: playerId, events: [{ e: 'game_open', device: 'phone', lang: 'en' }, { e: 'tutorial_start' }] });
  await call(i, 'GET', '/api/profile' + q);
  await call(i, 'GET', '/api/farm' + q);
  await call(i, 'GET', '/api/vault' + q);
  await call(i, 'GET', '/api/feed');
  await call(i, 'POST', '/api/ranked/offer', { playerId });
  // a whole Casual run on a starter hero; day 1 is the guided tutorial's training fight
  const s = newRun('knight', 1000 + i, `load-${tag}-${i}-r1`);
  let guard = 0;
  while (s.phase !== 'won' && s.phase !== 'dead' && guard++ < 60) {
    if (s.phase === 'lastchance') {
      chooseLastChance(s, 'supply');
      continue;
    }
    if (s.phase === 'mark') {
      applyMark(s, 0);
      continue;
    }
    botShopTurn(s, { prefer: [], reserve: 0, maxRerolls: 1 });
    const f = await call(i, 'POST', '/api/fight', { runId: s.id, playerId, name, day: s.day, rating: s.rating, build: toBuild(s), rv: RUN_VERSION, mode: 'casual', ...(s.day === 1 ? { tutorial: true } : {}) });
    if (f.status !== 200 || !f.json) {
      stopped.push(`player ${i}: the run stopped at day ${s.day} (fight answered ${f.status} ${f.json?.error ?? ''})`);
      return;
    }
    s.rating = f.json.rating;
    recordResult(s, f.json.won, { opp: f.json.opponent.name, ai: f.json.opponent.ai, fightId: f.json.fightId });
    if (s.day % 3 === 0) await call(i, 'GET', `/api/scout?day=${s.day}&rating=${s.rating}&runId=${s.id}&playerId=${playerId}`);
  }
  const fin = await call(i, 'POST', '/api/run/finish', { runId: s.id, playerId, name, hero: s.hero, wins: s.wins, losses: s.losses, day: s.day, build: toBuild(s) });
  if (fin.status !== 200) {
    stopped.push(`player ${i}: the finish answered ${fin.status} ${fin.json?.error ?? ''}`);
    return;
  }
  // after the run: a name, the town, the board, the Tower, the usage events of the visit
  await call(i, 'POST', '/api/profile/name', { playerId, name: `Tester ${i}` });
  await call(i, 'GET', '/api/farm' + q);
  await call(i, 'POST', '/api/farm', { playerId, ops: [{ op: 'collect' }] });
  await call(i, 'GET', '/api/profile' + q);
  await call(i, 'GET', '/api/leaderboard?period=season&playerId=' + playerId);
  await call(i, 'GET', '/api/tower' + q);
  await call(i, 'POST', '/api/events', { v: `v-${tag}-${i}`, p: playerId, events: [{ e: 'tutorial_done' }, { e: 'run_start', hero: 'knight' }, { e: 'perf_summary', screen: 'combat', tier: 'low', device: 'phone', p50: 17, p95: 33, secs: 300, longtasks: 2, mem: 60 }] });
  finished++;
}

const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))] ?? 0;
const ms = (x: number) => (x >= 100 ? x.toFixed(0) : x.toFixed(1)).padStart(6);

console.log(`load: ${N} new players at once against ${BASE} · ${EACH ? 'each from an address of their own' : 'all from one address (' + natIp + ')'} · pause between calls ${THINK_MS} ms · starts spread over ${RAMP_MS} ms\n`);
const up = await fetch(BASE + '/api/version').then((r) => r.ok).catch(() => false);
if (!up) {
  console.error(`load: no server answers at ${BASE}`);
  process.exit(2);
}
const t0 = performance.now();
await Promise.all(Array.from({ length: N }, (_, i) => player(i).catch((e) => stopped.push(`player ${i}: the script failed: ${(e as Error).message}`))));
const wall = (performance.now() - t0) / 1000;

const routes = [...new Set(calls.map((c) => c.route))].sort();
const line = (label: string, cs: Call[]) => {
  const xs = cs.map((c) => c.ms).sort((a, b) => a - b);
  const bad = cs.filter((c) => c.status < 200 || c.status >= 300).length;
  return `${label.padEnd(28)} ${String(cs.length).padStart(6)} ${String(bad).padStart(6)} ${ms(pct(xs, 50))} ${ms(pct(xs, 95))} ${ms(pct(xs, 99))} ${ms(xs[xs.length - 1] ?? 0)}`;
};
console.log(`${'route'.padEnd(28)} ${'calls'.padStart(6)} ${'not ok'.padStart(6)} ${'p50'.padStart(6)} ${'p95'.padStart(6)} ${'p99'.padStart(6)} ${'max'.padStart(6)}   (ms)`);
for (const r of routes) console.log(line(r, calls.filter((c) => c.route === r)));
console.log(line('ALL', calls));
console.log(`\n${calls.length} calls in ${wall.toFixed(1)} s (${(calls.length / wall).toFixed(0)} a second) · ${finished} of ${N} players finished a whole first session`);

const errs = new Map<string, number>();
for (const c of calls) if (c.status < 200 || c.status >= 300) errs.set(`${c.route} → ${c.status || 'no answer'} ${c.error ?? ''}`, (errs.get(`${c.route} → ${c.status || 'no answer'} ${c.error ?? ''}`) ?? 0) + 1);
if (errs.size) {
  console.log('\nnot ok:');
  for (const [k, n] of [...errs].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)} × ${k}`);
}
if (stopped.length) {
  console.log(`\n${stopped.length} sessions stopped early:`);
  for (const x of stopped.slice(0, 5)) console.log('  ' + x);
  if (stopped.length > 5) console.log(`  … and ${stopped.length - 5} more`);
}
if (!errs.size && !stopped.length) console.log('\nevery call was answered 2xx');
process.exit(errs.size || stopped.length ? 1 : 0);
