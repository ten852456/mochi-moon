// Daily Event reward (src/server/routes/event.ts eventRunReward, routes/meta.ts handleFinish, src/shared/eventReward.ts):
// the day's first Casual / Sprint run with 3+ wins under the day's event pays 20 stardust and that kind's badge; one
// reward a game day by the server's clock; fewer wins, a run with no event, a second run the same day pay nothing; the
// badges never reset and all 7 earn a title (shared/rank.ts); the store loader cleans records; GET /api/event?playerId=
// answers the player's part. Bots play whole runs through the real handlers. Part of npm test.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'event-reward-check-'));
process.env.FARM_GATE = 'off';
const { botDay, botRules } = await import('../src/sim/bot');
const { HEROES_BY_ID } = await import('../src/sim/heroes');
const { hashSeed } = await import('../src/sim/rng');
const R = await import('../src/sim/run');
const E = await import('../src/sim/events');
const S = await import('../src/shared/eventReward');
const RK = await import('../src/shared/rank');
const { handleFight } = await import('../src/server/routes/fight');
const { handleFinish } = await import('../src/server/routes/meta');
const EV = await import('../src/server/routes/event');
const { featsOf } = await import('../src/server/game/rank');
const store = await import('../src/server/store');
const { db } = store;

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
// biome-ignore lint/suspicious/noExplicitAny: the handlers answer loose JSON, read here field by field
type J = Record<string, any>;
let ipN = 0;
const ip = () => `10.7.${(ipN >> 8) & 255}.${ipN++ & 255}`;

const today = EV.eventDay(Date.now());
const todayEv = E.eventFor(today);

/** a bot plays one whole Casual run through the real handlers, under `event` (null = the client asked for none) */
function playRun(playerId: string, runId: string, hero: string, event: ReturnType<typeof E.eventFor> | null, tier: 'easy' | 'hard' = 'hard') {
  const s = R.newRun(hero, hashSeed('evr', runId), runId, undefined, 'classic', event);
  const bot = botRules([HEROES_BY_ID[hero].line], tier);
  let guard = 0;
  while (s.phase !== 'won' && s.phase !== 'dead' && guard++ < 40) {
    if (s.phase === 'lastchance') { R.chooseLastChance(s, 'supply'); continue; }
    if (s.phase === 'mark') { R.applyMark(s, 0); continue; }
    botDay(s, bot);
    const res = handleFight({ runId, playerId, name: 'Bot', day: s.day, rating: s.rating, build: R.toBuild(s), rv: R.RUN_VERSION, ...(s.day === 1 ? { mode: 'casual', seed: s.seed, ...(event ? { event } : {}) } : {}) }, ip());
    const j = res.json as J;
    if (res.status !== 200) return { s, error: `${res.status} ${j.error} (day ${s.day})` };
    s.rating = j.rating;
    s.online = true;
    if (Array.isArray(j.nextRelics)) s.relicNext = { day: s.day + 1, ids: j.nextRelics, ...(Array.isArray(j.nextRelicsRe) ? { re: j.nextRelicsRe } : {}) };
    R.recordResult(s, j.won, { opp: j.opponent.name, ai: j.opponent.ai, fightId: j.fightId }, j.result.winner === -1);
  }
  return { s, error: '' };
}
const finish = (playerId: string, s: import('../src/sim/run').RunState) => handleFinish({ runId: s.id, playerId, name: 'Bot', hero: s.hero, wins: s.wins, losses: s.losses, day: s.log.length, build: R.toBuild(s) });
/**
 * play runs until one ends with at least `min` wins (or at most `max` wins), each a new run id. `settle`: finish the
 * runs passed over (off when the run asked for must be the player's first to pay: a passed-over 3+ win run would pay)
 */
let runN = 0;
function runWith(playerId: string, test: (w: number) => boolean, event: ReturnType<typeof E.eventFor> | null = todayEv, tier: 'easy' | 'hard' = 'hard', settle = true) {
  for (let i = 0; i < 12; i++) {
    const p = playRun(playerId, `${playerId}-r${runN++}`, 'knight', event, tier);
    if (p.error) {
      console.log('  run error:', p.error);
      return { s: null, error: p.error, i };
    }
    if (test(p.s.wins)) return { ...p, i };
    if (settle) finish(playerId, p.s); // settle it (it may pay its own reward: callers look at the run they asked for)
  }
  return { s: null, error: 'no such run in 12 tries', i: -1 };
}

// ---------- the table ----------
check('the numbers: 20 stardust, 3 wins, 7 badges (one per kind)', S.EVENT_REWARD_STARDUST === 20 && S.EVENT_REWARD_WINS === 3 && S.EVENT_BADGES === E.EVENT_KINDS.length && E.EVENT_KINDS.length === 7);

// ---------- a run with fewer than 3 wins pays nothing ----------
{
  const P = 'evr-few';
  const r = runWith(P, (w) => w < 3, todayEv, 'easy', false);
  if (r.s) {
    const j = finish(P, r.s).json as J;
    check(`a run with ${r.s.wins} wins under the event: no reward`, !j.reward?.eventReward && !EV.eventMine(P).got, j.reward);
  } else check('a run with fewer than 3 wins was played', false, r.error);
}

// ---------- the day's first run with 3+ wins: +20 stardust and the badge ----------
const P = 'evr-p1';
const first = runWith(P, (w) => w >= 3);
if (!first.s) check('a run with 3+ wins was played', false, first.error);
else {
  check('the server recorded the run\'s event (Casual, today\'s)', db.tracks[first.s.id]?.event?.kind === todayEv.kind);
  const before = db.players[P]?.stardust ?? 0;
  const j = finish(P, first.s).json as J;
  const paid = j.reward?.eventReward;
  check(`the first ${first.s.wins}-win run of the day pays the event reward: +20 stardust and the ${todayEv.kind} badge`, !!paid && paid.stardust === 20 && paid.kind === todayEv.kind && paid.badges === 1 && paid.fresh === true, j.reward);
  check('the stardust is the run\'s own plus 20', db.players[P].stardust === before + j.reward.stardust + 20, { before, run: j.reward.stardust, after: db.players[P].stardust });
  check('the view says got today and the badge', EV.eventMine(P).got === true && EV.eventMine(P).kinds.join() === todayEv.kind);
  const again = finish(P, first.s).json as J;
  check('a retried /finish shows the same receipt and pays nothing more', again.already === true && again.reward?.eventReward?.stardust === 20 && db.players[P].stardust === before + j.reward.stardust + 20);
  // a second run the same day with 3+ wins: nothing
  const second = runWith(P, (w) => w >= 3);
  check('a second 3+ win run was played', !!second.s, second.error);
  if (second.s) {
    const s0 = db.players[P].stardust;
    const j2 = finish(P, second.s).json as J;
    check('a second 3+ win run the same day: no second reward', !j2.reward?.eventReward && db.players[P].stardust === s0 + j2.reward.stardust, j2.reward);
  }
  check('the reward record: today, one kind, paid once', db.eventRewards[P].day === today && db.eventRewards[P].n === 1);
}

// ---------- a run that asked for no event (a modified client) pays nothing ----------
{
  const Q = 'evr-none';
  const r = runWith(Q, (w) => w >= 3, null);
  check('a 3+ win run with no event was played', !!r.s, r.error);
  if (r.s) {
    const j = finish(Q, r.s).json as J;
    check('a 3+ win run with no event: no reward (the server\'s record of the run decides, never the client)', !db.tracks[r.s.id]?.event && !j.reward?.eventReward);
  }
}

// ---------- the next days, the badges, the title (eventRunReward on the server's clock) ----------
{
  const T = 'evr-days';
  db.players[T] = { id: T, name: 'T', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: 1, updatedAt: 1 };
  const DAY = 864e5;
  const now0 = Date.now();
  // one reward a game day: the same day twice pays once; a day missed takes nothing away
  const kinds = new Set<string>();
  let paidDays = 0;
  for (let d = 0; d < 20 && kinds.size < 7; d += 1) {
    if (d === 4) continue; // a missed day
    const t = now0 + d * DAY;
    const e = E.eventFor(EV.eventDay(t));
    const a = EV.eventRunReward(T, e, 3, t);
    const b = EV.eventRunReward(T, e, 5, t + 1000);
    if (a) paidDays++;
    kinds.add(e.kind);
    if (b) check(`day ${d}: a second reward the same day`, false);
  }
  check('one reward per game day; the badges keep growing over a missed day', paidDays >= 7 && db.eventRewards[T].kinds.length === 7, { paidDays, kinds: db.eventRewards[T].kinds });
  check('the badges are kept in the pool\'s order, no repeats', db.eventRewards[T].kinds.join() === E.EVENT_KINDS.join());
  check('2 wins or no event: nothing', EV.eventRunReward(T, todayEv, 2, now0 + 30 * DAY) === null && EV.eventRunReward(T, null, 9, now0 + 31 * DAY) === null);
  const f = featsOf(T);
  check('all 7 badges: the title "Every Moon Weathered" and the 7/7 badge', f.eventBadges === 7 && RK.titlesEarned(f).includes('moonEvents') && RK.badgesEarned(f).some((b) => b.id === 'events' && b.v === '7/7'));
  check('fewer badges: the n/7 badge, no title', !RK.titlesEarned({ ...f, eventBadges: 6 }).includes('moonEvents') && RK.badgesEarned({ ...f, eventBadges: 2 }).find((b) => b.id === 'events')?.v === '2/7' && !RK.badgesEarned({ ...f, eventBadges: 0 }).some((b) => b.id === 'events'));
  check('the event title comes before every rank and Tower title in TITLES (the default shown title stays a rank or Tower one)', RK.TITLES.findIndex((t) => t.id === 'moonEvents') < RK.TITLES.findIndex((t) => t.id === 'tower5'));
}

// ---------- GET /api/event?playerId= ----------
{
  const plain = EV.handleEventGet(undefined, '10.8.0.1').json as J;
  check('without a player id the answer has no player part (the same for everyone)', plain.mine === undefined && plain.event.kind === todayEv.kind);
  const mine = EV.handleEventGet(new URLSearchParams({ playerId: P }), '10.8.0.2').json as J;
  check('with one: got and the badges', mine.mine?.got === true && Array.isArray(mine.mine.kinds));
  const fresh = EV.handleEventGet(new URLSearchParams({ playerId: 'evr-nobody' }), '10.8.0.3').json as J;
  check('a player with nothing yet: not got, no badges; a look creates nothing', fresh.mine.got === false && fresh.mine.kinds.length === 0 && !Object.hasOwn(db.eventRewards, 'evr-nobody'));
  check('a bad player id is 400', EV.handleEventGet(new URLSearchParams({ playerId: 'a b<x>' }), '10.8.0.4').status === 400 && EV.handleEventGet(new URLSearchParams({ playerId: '__proto__' }), '10.8.0.4').status === 400);
}

// ---------- the store loader ----------
check('the loader keeps a good record and cleans a bad one', JSON.stringify(store.eventRewardRec({ day: 5, kinds: ['ember', 'star', 'ember', 'nope'], n: 2, t: 9 })) === JSON.stringify({ day: 5, kinds: ['star', 'ember'], n: 2, t: 9 }) && store.eventRewardRec({ day: -1, kinds: [] }) === null && store.eventRewardRec(null) === null && store.eventRewardRec({ day: 3, kinds: 'x' })?.kinds.length === 0);

console.log(fails ? `\n${fails} FAILED` : '\nall event reward checks passed');
process.exit(fails ? 1 : 0);
