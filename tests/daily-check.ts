// Moon Gift, the daily reward (src/server/routes/daily.ts, src/shared/daily.ts): one claim per Bangkok day by the
// server's clock, the 7-step track that a missed day pauses (never resets), what each step pays and where it lands,
// the ticket bag rule, the store loader and cap, and that a claim changes nothing a run or a Ranked fight reads.
// Part of npm test; runs on an empty temporary store.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'daily-check-'));
const U = await import('../src/server/routes/daily');
const S = await import('../src/shared/daily');
const store = await import('../src/server/store');
const F = await import('../src/sim/farm');
const { db } = store;

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
type View = ReturnType<typeof U.dailyView>;
type Out = View & { got: Record<string, number>; paidStep: number; swapped?: true; code?: string };
let ipN = 0;
const ip = () => `10.3.${(ipN >> 8) & 255}.${ipN++ & 255}`;
const get = (playerId: string) => U.handleDailyGet(new URLSearchParams({ playerId }), ip());
const claim = (body: unknown, now: number) => U.handleDailyClaim(body, ip(), now);
const H = 3_600_000;
const DAY = 24 * H;
/** Bangkok midnight of some day (17:00 UTC the day before), well clear of any other test's "now" */
const T0 = Date.parse('2027-03-01T00:00:00+07:00');
/** what a run or a Ranked fight can read, and the other account records: a claim must leave all of it as it was */
const arena = () => JSON.stringify({ tracks: db.tracks, snapshots: db.snapshots, vaults: db.vaults, rankedOffers: db.rankedOffers, tower: db.tower, tutorials: db.tutorials, runs: db.runs, fights: db.fights, duels: db.duels, defense: db.defense });

// ---------- the table ----------
check('7 steps, the last is the biggest (the week chest)', S.DAILY_STEPS === 7 && S.DAILY_GIFTS.length === 7);
const worth = (g: Record<string, number | undefined>) => (g.wood ?? 0) + (g.ore ?? 0) * 1.5 + (g.crystal ?? 0) * 40 + (g.stardust ?? 0) * 1 + (g.ticket ?? 0) * 60;
check('day 7 is worth more than any other day', S.DAILY_GIFTS.slice(0, 6).every((g) => worth(g) < worth(S.DAILY_GIFTS[6])));
check('only town kinds', S.DAILY_GIFTS.every((g) => Object.keys(g).every((k) => ['wood', 'ore', 'crystal', 'stardust', 'ticket'].includes(k)) && Object.values(g).every((x) => Number.isInteger(x) && (x as number) > 0)));
check('step and week of a claim count', S.giftStep(0) === 0 && S.giftStep(6) === 6 && S.giftStep(7) === 0 && S.giftStep(15) === 1 && S.giftWeek(0) === 1 && S.giftWeek(6) === 1 && S.giftWeek(7) === 2);

// ---------- bad input, a look ----------
const P = 'daily-player-1';
check('bad input → 400', claim({}, T0).status === 400 && claim({ playerId: 'a b' }, T0).status === 400 && claim(null, T0).status === 400 && claim('x', T0).status === 400 && get('').status === 400);
const v0 = get(P).json as View;
check('an unknown player: not claimed, step 0, week 1', v0.claimed === false && v0.n === 0 && v0.step === 0 && v0.week === 1 && v0.gifts.length === 7, v0);
check('a look creates nothing', Object.keys(db.daily).length === 0 && !Object.hasOwn(db.farms, P) && !Object.hasOwn(db.players, P));
check('turnIn: ms to the next Bangkok midnight', U.msToTurn(T0) === DAY && U.msToTurn(T0 + 1) === DAY - 1 && U.msToTurn(T0 + DAY - 1) === 1);

// ---------- the first claim ----------
const before = arena();
const r1 = claim({ playerId: P }, T0 + 9 * H);
const o1 = r1.json as Out;
check('first claim → 200, paid step 0 (40 wood)', r1.status === 200 && o1.paidStep === 0 && o1.got.wood === 40 && Object.keys(o1.got).length === 1, r1);
check('it made the town and put the wood in it (30 start + 40)', Object.hasOwn(db.farms, P) && db.farms[P].res.wood === F.START_RES.wood + 40, db.farms[P]?.res);
check('after it: claimed, n 1, next step 1', o1.claimed && o1.n === 1 && o1.step === 1 && db.daily[P].day === F.bkDay(T0));
check('the ledger counts the mint', (db.ledger[F.bkDay(Date.now())]?.['wood:mint'] ?? 0) >= 40);

// ---------- no double claim, no clock tricks ----------
const res1 = JSON.stringify(db.farms[P].res);
const r1b = claim({ playerId: P }, T0 + 9 * H + 1000);
check('a second claim the same day → 409 claimed, with the view', r1b.status === 409 && (r1b.json as Out).code === 'claimed' && (r1b.json as Out).claimed === true);
const r1c = claim({ playerId: P }, T0 + DAY - 1);
check('… still 409 one ms before Bangkok midnight', r1c.status === 409);
check('nothing changed by the refused claims', JSON.stringify(db.farms[P].res) === res1 && db.daily[P].n === 1);
check('the body cannot pick the day or the step (extra fields are ignored)', claim({ playerId: P, day: '2099-01-01', step: 6, now: T0 + 5 * DAY }, T0 + 10 * H).status === 409 && db.daily[P].n === 1);

// ---------- the next day, the day boundary ----------
const r2 = claim({ playerId: P }, T0 + DAY);
check('at Bangkok midnight a new gift opens: step 1 (30 ore)', r2.status === 200 && (r2.json as Out).paidStep === 1 && (r2.json as Out).got.ore === 30 && db.farms[P].res.ore === 30, r2);

// ---------- a missed day pauses, never resets ----------
const r3 = claim({ playerId: P }, T0 + 5 * DAY + 3 * H);
check('3 days missed: the next claim pays step 2 (the track waited)', r3.status === 200 && (r3.json as Out).paidStep === 2 && (r3.json as Out).got.stardust === 20, r3);
check('stardust goes on the player record (made for it)', db.players[P]?.stardust === 20);
for (let d = 6; d <= 8; d++) claim({ playerId: P }, T0 + d * DAY + H);
check('steps 4-6 paid (wood+ore, crystal, stardust)', db.daily[P].n === 6 && db.farms[P].res.crystal === 1 && db.players[P].stardust === 50, { n: db.daily[P].n, res: db.farms[P].res, sd: db.players[P].stardust });
const tickets0 = db.farms[P].tickets;
const r7 = claim({ playerId: P }, T0 + 9 * DAY + H);
const o7 = r7.json as Out;
check('day 7: the week chest (ticket, 2 crystal, 50 stardust)', r7.status === 200 && o7.paidStep === 6 && o7.got.ticket === 1 && o7.got.crystal === 2 && o7.got.stardust === 50 && db.farms[P].tickets === tickets0 + 1, o7);
check('then week 2 starts at step 0', o7.step === 0 && o7.week === 2 && o7.n === 7);
const r8 = claim({ playerId: P }, T0 + 10 * DAY + H);
check('week 2, first claim pays step 0 again', r8.status === 200 && (r8.json as Out).paidStep === 0);

// ---------- the ticket bag ----------
const Q = 'daily-player-2';
claim({ playerId: Q }, T0);
db.daily[Q].n = 6; // the next claim is the chest
db.farms[Q].tickets = F.TICKET_HOLD;
const w0 = db.farms[Q].res.wood;
const o0 = db.farms[Q].res.ore;
const rq = claim({ playerId: Q }, T0 + DAY);
const oq = rq.json as Out;
check('a full ticket bag: the ticket comes as its craft materials, the bag stays at the hold', rq.status === 200 && oq.swapped === true && db.farms[Q].tickets === F.TICKET_HOLD && db.farms[Q].res.wood === w0 + (F.TICKET_COST.wood ?? 0) && db.farms[Q].res.ore === o0 + (F.TICKET_COST.ore ?? 0) && !oq.got.ticket, oq);

// ---------- arena equality ----------
check('claims changed nothing a run or a Ranked fight reads', arena() === before);

// ---------- the store loader and the cap ----------
check('the loader keeps a good record', JSON.stringify(store.dailyRec({ day: '2027-03-01', n: 3, t: 5 })) === JSON.stringify({ day: '2027-03-01', n: 3, t: 5 }));
check('the loader drops bad ones', [null, 1, {}, { day: 'x', n: 1 }, { day: '2027-03-01', n: 0 }, { day: '2027-03-01', n: 1.5 }, { day: '2027-03-01', n: '2' }].every((r) => store.dailyRec(r) === null));
store.enforceCaps();
check('the cap keeps a record while its town or player record is there', Object.hasOwn(db.daily, P) && Object.hasOwn(db.daily, Q));
db.daily['daily-ghost'] = { day: '2027-03-01', n: 2, t: 0 };
store.enforceCaps();
check('… and drops one with neither', !Object.hasOwn(db.daily, 'daily-ghost'));

// ---------- the rate limit ----------
let limited = false;
for (let i = 0; i < 40 && !limited; i++) limited = U.handleDailyClaim({ playerId: P }, '10.9.9.9', T0 + 10 * DAY + H).status === 429;
check('claims per address are limited (30 a minute)', limited);

console.log(fails ? `\n${fails} failed` : '\nall daily checks passed');
process.exit(fails ? 1 : 0);
