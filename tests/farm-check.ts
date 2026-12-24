// Farm rules (src/sim/farm.ts): production, caps, tickets, unlocks, eggs, monument maths. npm test runs it.
import * as F from '../src/sim/farm';
import * as CS from '../src/sim/cosmetics';

const H = 3_600_000;
let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const T0 = Date.parse('2026-12-01T08:00:00+07:00');
const ctx = (now: number, stardust = 0): F.OpCtx => ({ now, scale: 1, stardust, season: 's1' });
const op = (f: F.FarmState, o: F.FarmOp, now: number, stardust = 0) => F.applyOp(f, o, ctx(now, stardust));
/** an old farm (past the newbie boost and the day-1 hook, from before the ruins: every landmark Lv1, no gift) */
const veteran = () => {
  const f = F.newFarm(T0 - 30 * 24 * H);
  f.firstShift = true;
  f.lv = { lumber: 1, mine: 1, shrine: 1 };
  f.res = { wood: 0, ore: 0, crystal: 0 };
  return f;
};

// starters, rotation
{
  const f = F.newFarm(T0);
  check('new player owns the 4 starters', f.owned.join() === F.STARTERS.join());
  const rot = F.todaysRotation(f, T0);
  check('rotation: 2 heroes, none of them owned', rot.length === 2 && rot.every((h) => !f.owned.includes(h)), rot.join());
  // biome-ignore lint/suspicious/noSelfCompare: two calls must give the same rotation (determinism)
  check('rotation is the same for the same day', F.rotationOf('2026-12-01').join() === F.rotationOf('2026-12-01').join());
  check('grandfathered player owns all 10', F.newFarm(T0, true).owned.length === 10);
}

// production: 12 h storage, partial collects keep part-units, affinity +25%
{
  const f = veteran();
  check('send knight to the mine', typeof op(f, { op: 'send', b: 'mine', hero: 'knight' }, T0) !== 'string');
  F.collect(f, 'mine', T0 + 1.5 * H);
  check('mine 1.5 h: knight (shield, fits the mine) makes 4 × 1.25 × 1.5 = 7 ore', f.res.ore === 7, `ore ${f.res.ore}`);
  F.collect(f, 'mine', T0 + 3 * H);
  check('the part-unit carries over: 3 h total = 15 ore', f.res.ore === 15, `ore ${f.res.ore}`);
  const rate = F.rateOf(f, 'mine', 'knight', T0 + 40 * H); // includes the mastery the knight earned so far
  F.collect(f, 'mine', T0 + 40 * H);
  check('storage stops at 12 h of output', f.res.ore === 15 + Math.floor(12 * rate + 1e-9), `ore ${f.res.ore}, rate ${rate.toFixed(2)}/h`);
  check('send the same hero twice → error', op(f, { op: 'send', b: 'lumber', hero: 'knight' }, T0) === 'hero already working');
  check('a second hero at Lv1 (1 slot) → no free slot', op(f, { op: 'send', b: 'mine', hero: 'pyro' }, T0) === 'no free slot');
  check('a locked hero cannot work', op(f, { op: 'send', b: 'lumber', hero: 'sage' }, T0) !== null && typeof op(f, { op: 'send', b: 'lumber', hero: 'luckycat' }, T0) === 'string');
}

// day-1 hook: the first job ever fills its storage in 5 minutes; newbie boost ×2 fading
{
  const f = F.newFarm(T0);
  check('first town quest: the gift pays the lumber yard repair', typeof op(f, { op: 'upgrade', b: 'lumber' }, T0) !== 'string' && f.lv.lumber === 1 && f.res.wood === 0);
  op(f, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
  F.collect(f, 'lumber', T0 + 5 * 60_000);
  // 12 h × 6/h × 1.25 (hit fits the lumber yard) × ~2 (newbie boost, a hair under 2 after 5 min) ≈ 180
  check('first shift: full storage after 5 min', f.res.wood >= 178 && f.res.wood <= 180, `wood ${f.res.wood}`);
  check('Lv2 lumber is affordable in the first session (needs 60 wood + 40 ore)', f.res.wood >= 60);
  check('newbie boost fades to 0 after 7 days', F.newbieBoost(f, T0 + 8 * 24 * H) === 0 && F.newbieBoost(f, T0) === 1);
}

// day-1 hook covers the whole starting team: every job sent within FIRST_SHIFT_WINDOW_MS is fast, later ones are not
{
  const f = F.newFarm(T0);
  f.lv = { lumber: 2, mine: 2, shrine: 1 };
  for (const s of F.fillPlan(f, f.owned)) op(f, { op: 'send', b: s.b, hero: s.hero }, T0 + 30_000);
  const fast = F.BUILDING_IDS.flatMap((b) => f.jobs[b]).filter((j) => j.fast).length;
  check('first shift: all 4 starters sent with "Fill jobs" are fast', fast === 4, `fast ${fast}`);
  op(f, { op: 'collect' }, T0 + 30_000 + 5 * 60_000);
  check('first session pays for lumber Lv2 and mine Lv2 (120 wood + 80 ore)', f.res.wood >= 120 && f.res.ore >= 80, `wood ${f.res.wood} ore ${f.res.ore}`);
  op(f, { op: 'recall', hero: 'pyro' }, T0 + 10 * 60_000);
  op(f, { op: 'send', b: 'lumber', hero: 'pyro' }, T0 + 10 * 60_000);
  check('a job sent after the window is a normal shift', !f.jobs.lumber.find((j) => j.hero === 'pyro')?.fast);
}

// "Fill jobs" spread: lumber and mine 1:1, the shrine a little less
{
  const f = veteran();
  f.lv = { lumber: 5, mine: 5, shrine: 5 };
  const spread = (heroes: string[]) => {
    const c = { lumber: 0, mine: 0, shrine: 0 };
    for (const s of F.fillPlan(f, heroes)) c[s.b]++;
    return `${c.lumber}/${c.mine}/${c.shrine}`;
  };
  check('fill: 5 heroes → lumber 2 / mine 2 / shrine 1', spread(['knight', 'assassin', 'pyro', 'duelist', 'berserker']) === '2/2/1', spread(['knight', 'assassin', 'pyro', 'duelist', 'berserker']));
  check('fill: 6 heroes → 2 / 2 / 2', spread(['knight', 'assassin', 'pyro', 'duelist', 'berserker', 'witch']) === '2/2/2');
}

// only adopted heroes work (owner, 2026-12-01); a rotation worker from an older save is paid and goes home
{
  const f = veteran();
  f.lv.lumber = 3;
  const rot = F.todaysRotation(f, T0)[0];
  check('a free-rotation hero cannot be sent to work', op(f, { op: 'send', b: 'lumber', hero: rot }, T0) === 'hero not owned', rot);
  f.jobs.lumber.push({ hero: rot, since: T0 }); // an older save, from before this rule
  op(f, { op: 'send', b: 'lumber', hero: 'knight' }, T0);
  F.collect(f, 'lumber', T0 + 3 * H);
  check('an old rotation worker is paid for its shift and goes home; owned heroes stay', f.res.wood > 0 && !f.jobs.lumber.some((j) => j.hero === rot) && f.jobs.lumber.some((j) => j.hero === 'knight'), `${f.res.wood} wood`);
}
{
  // one fast first shift per hero: a recall and resend inside the window earns no second one (Codex review)
  const f = F.newFarm(T0);
  op(f, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
  op(f, { op: 'recall', hero: 'assassin' }, T0 + 20_000);
  op(f, { op: 'send', b: 'lumber', hero: 'assassin' }, T0 + 30_000);
  check('first shift: a recall and resend inside the window gets no second fast shift', !f.jobs.lumber[0]?.fast);
}

// warehouse cap
{
  const f = veteran();
  f.res.wood = F.capOf(f, 'wood') - 3;
  op(f, { op: 'send', b: 'lumber', hero: 'duelist' }, T0);
  F.collect(f, 'lumber', T0 + 12 * H);
  check('warehouse cap holds', f.res.wood === F.capOf(f, 'wood'), `${f.res.wood}/${F.capOf(f, 'wood')}`);
}

// ranked tickets: 1 free a day banked up to 3, crafted tickets, refunds; casual is free
{
  const f = veteran();
  f.day = F.bkDay(T0);
  f.free = 1;
  check('1 free ranked ticket, then none', F.spendRun(f, T0) === null && F.spendRun(f, T0) !== null && f.free === 0);
  F.rollDay(f, T0 + 24 * H);
  check('next day: +1 free ranked ticket', f.free === 1);
  F.rollDay(f, T0 + 6 * 24 * H);
  check('missed days bank up to 3', f.free === F.FREE_BANK, `free ${f.free}`);
  f.res.wood = 1000;
  f.res.ore = 1000;
  check('craft 4 tickets', typeof op(f, { op: 'craft', n: 4 }, T0 + 6 * 24 * H) !== 'string' && f.tickets === 4);
  check('5th craft today → limit', op(f, { op: 'craft' }, T0 + 6 * 24 * H) === 'craft limit reached today');
  op(f, { op: 'craft', n: 4 }, T0 + 7 * 24 * H);
  check('ticket bag holds 8 at most', op(f, { op: 'craft' }, T0 + 8 * 24 * H) === 'ticket bag full' && f.tickets === 8);
  check('ticket cost paid', f.res.wood === 1000 - 8 * 30 && f.res.ore === 1000 - 8 * 20);
  const g = veteran();
  F.startCasual(g, T0);
  F.startCasual(g, T0);
  check('casual runs are free and counted', g.casualRuns === 2 && g.tickets === 0);
  check('casual stardust: half for the first 3 a day, then a quarter; ranked +20%', F.stardustMult('casual', 3) === 0.5 && F.stardustMult('casual', 4) === 0.25 && F.stardustMult('ranked', 1) === 1.2);
  const r7 = F.runEnded(g, 'ranked', 7, T0);
  check('ranked 7+ wins: ticket back, an egg at 3 wins', r7.ticket && r7.eggs === 1 && g.tickets === 1);
  check('ranked 6 wins: no ticket back', !F.runEnded(g, 'ranked', 6, T0).ticket);
  const c1 = F.runEnded(g, 'casual', 10, T0);
  const c2 = F.runEnded(g, 'casual', 10, T0);
  check('casual: the first 10-win run of the day earns a ticket, a 3-win and a 10-win egg, the second nothing', c1.ticket && c1.kinds.join() === '3,10' && !c2.ticket && !c2.eggs);
  const d1 = T0 + 24 * H;
  g.eggs = [];
  check('casual 2 wins: nothing', !F.runEnded(g, 'casual', 2, d1).eggs);
  const e1 = F.runEnded(g, 'casual', 3, d1), e2 = F.runEnded(g, 'casual', 9, d1), e3 = F.runEnded(g, 'casual', 10, d1);
  check('casual: the first 3+ win run of the day lays a 3-win egg, once a day; the 10-win egg still comes', e1.kinds.join() === '3' && !e1.ticket && !e2.eggs && !e2.missed && e3.kinds.join() === '10' && e3.ticket);
  check('casual: a new day lays the 3-win egg again', F.runEnded(g, 'casual', 5, d1 + 24 * H).kinds.join() === '3');
}

// lucky finds: one roll per whole hero-hour, capped per day
{
  const f = veteran();
  const always = () => 0; // every roll hits
  const got = F.rollFinds(f, 'mine', 3.5, always);
  check('3.5 hours at the mine: 3 rolls, the half hour carries', f.findRolls === 3 && Math.abs((f.findCarry ?? 0) - 0.5) < 1e-9 && got.length === 6, got.join());
  F.rollFinds(f, 'shrine', 100, () => 0.999);
  check('daily roll cap', f.findRolls === F.FIND_ROLLS_PER_DAY);
  f.res.ore = 0;
  op(f, { op: 'pourFind', id: 'moon_pearl' }, T0);
  check('a find poured into the monument', f.poured === F.FIND_POINTS.moon_pearl && f.finds!.moon_pearl === 2);
  check('pourFind: a prototype key is not a find', op(f, { op: 'pourFind', id: '__proto__' }, T0) === 'bad op' && op(f, { op: 'pourFind', id: 'constructor' }, T0) === 'bad op');
}

// unlock and upgrade
{
  const f = veteran();
  f.res.crystal = 3;
  check('unlock without stardust → error', op(f, { op: 'unlock', hero: 'sage' }, T0, 100) === 'not enough resources');
  const r = op(f, { op: 'unlock', hero: 'sage' }, T0, 300);
  check('unlock sage: 300 stardust + 3 crystal', typeof r !== 'string' && r.stardust === 300 && f.res.crystal === 0 && f.owned.includes('sage'));
  check('unlock twice → error', op(f, { op: 'unlock', hero: 'sage' }, T0, 999) === 'already owned');
  f.res.crystal = 30;
  check('v5.1: the next adoption costs 700', F.adoptCost(f).stardust === 700 && op(f, { op: 'unlock', hero: 'witch' }, T0, 699) === 'not enough resources');
  const r2 = op(f, { op: 'unlock', hero: 'witch' }, T0, 700);
  check('…and the one after 1,400 (rising 300 → 5,000)', typeof r2 !== 'string' && r2.stardust === 700 && F.adoptCost(f).stardust === 1400 && F.ADOPT_STARDUST.at(-1) === 5000);
  check('the 6th adoption and beyond cost 5,000', F.adoptCost({ owned: [...F.STARTERS, 'a', 'b', 'c', 'd', 'e', 'f'] }).stardust === 5000);
  f.res.crystal = 0;
  f.res.wood = 60;
  f.res.ore = 40;
  check('upgrade lumber to Lv2', typeof op(f, { op: 'upgrade', b: 'lumber' }, T0) !== 'string' && f.lv.lumber === 2 && F.slotsOf(f, 'lumber') === 2);
  f.pass = true;
  check('v5.1: the pass adds no work slot', F.slotsOf(f, 'lumber') === 2);
  check('v5.1: the pass does not hatch eggs faster', F.EGG_PASS_SPEED === 1);
  const extra = veteran();
  extra.lv.lumber = 2;
  for (const hero of ['knight', 'assassin', 'pyro']) extra.jobs.lumber.push({ hero, since: T0 }); // a 3rd worker from the old pass slot
  const got = F.collect(extra, 'lumber', T0 + 2 * H);
  check('v5.1: an old pass-slot worker is paid, then goes home', got > 0 && extra.jobs.lumber.length === 2 && !extra.jobs.lumber.some((j) => j.hero === 'pyro'), `jobs ${extra.jobs.lumber.length}`);
}

// incremental layer: endless levels past Lv5, worker mastery
{
  const f = veteran();
  f.lv.lumber = 5;
  f.res.wood = 1e6;
  f.res.ore = 1e6;
  f.res.crystal = 100;
  check('Lv5 → Lv6 costs 400 wood + 267 ore', JSON.stringify(F.upgradeCost(5)) === JSON.stringify({ wood: 400, ore: 267 }));
  for (let i = 0; i < 20; i++) op(f, { op: 'upgrade', b: 'lumber' }, T0);
  check('levels never end: Lv25 reached', f.lv.lumber === 25, `lv ${f.lv.lumber}`);
  check('Lv15 = ×(1 + 0.15·10)·2 = ×5 output; Lv25 = ×4·4 = ×16', F.levelMult(15) === 5 && F.levelMult(25) === 16);
  check('slots and storage stay at the Lv5 values', F.slotsOf(f, 'lumber') === F.SLOTS[4] && F.storageMs(f, 'lumber') === F.STORAGE_H[4] * H);
  check('the warehouse grows with the level', F.capOf(f, 'wood') > 16 * 6 * 4 * 72);
  const s5 = veteran();
  s5.lv.shrine = 5;
  s5.res.wood = 1e6;
  s5.res.ore = 1e6;
  s5.res.crystal = 100;
  check('v5.1: the shrine stops at Lv5', op(s5, { op: 'upgrade', b: 'shrine' }, T0) === 'max level' && s5.lv.shrine === 5);
  s5.lv.shrine = 30; // an old save past Lv5 makes crystal at the base rate
  check('v5.1: shrine crystal has no level multiplier', F.rateOf(s5, 'shrine', 'knight', T0 + 30 * 24 * H) === F.rateOf({ ...s5, lv: { ...s5.lv, shrine: 1 } }, 'shrine', 'knight', T0 + 30 * 24 * H));
  check('mastery curve: Lv50 = 10,133 XP, Lv99 = 1,303,443 XP', F.XP_TABLE[50] === 10133 && F.XP_TABLE[99] === 1303443);
  const g = veteran();
  op(g, { op: 'send', b: 'mine', hero: 'knight' }, T0);
  F.collect(g, 'mine', T0 + 12 * H);
  const ml = F.masteryOf(g, 'knight', 'mine');
  check('12 work-hours = 1,200 mastery XP: early levels come fast (28)', Math.round(g.mastery![F.masteryKey('knight', 'mine')]) === 1200 && ml === 28, `lv ${ml}`);
  check('mastery raises output +1% per level above 1', Math.abs(F.rateOf(g, 'mine', 'knight', T0 + 40 * 24 * H) / (4 * 1.25) - (1 + 0.01 * (ml - 1))) < 1e-9);
}

// season rollover: the town stays, the hoard and tickets do not
{
  const f = veteran();
  F.seasonRollover(f, 's1', null, T0, () => 'mine');
  check('a farm first seen in s1: no rollover', !f.rollover && f.season === 's1');
  f.lv.mine = 7; // before the cap: the warehouse grows with the next level's cost
  f.res.wood = F.capOf(f, 'wood') + 500;
  f.tickets = 3;
  f.poured = 100;
  f.pouredSeason = 's1';
  const r = F.seasonRollover(f, 's2', false, T0, () => 'mine');
  check('rollover: wood over the cap pours (500 points)', !!r && r.excess === 500 && f.res.wood === F.capOf(f, 'wood'));
  check('rollover: tickets expire, buildings stay', f.tickets === 0 && r!.tickets === 3 && f.lv.mine === 7);
  check('rollover: pour + excess (600) became a head start', !!f.head && Math.abs(f.head.mult - F.headStartFor(600)) < 1e-9);
  check('rollover: 600 points ≥ the personal minimum, so no calamity', !f.damaged);
  check('rollover runs once per season', F.seasonRollover(f, 's2', false, T0, () => 'mine') === null);
  const g = veteran();
  g.season = 's1';
  F.seasonRollover(g, 's2', false, T0, () => 'shrine');
  check('a missed goal damages a non-contributor', g.damaged === 'shrine' && !g.head);
}

// eggs (cosmetics design 2026-12-02): a bag of eggs, hatching machines on a real-time timer, rarity, pity, duplicates
{
  const f = veteran();
  check('a 10-win run lays 2 eggs in the bag (3 and 10 win marks)', F.eggsFor(f, 10, T0) === 2 && f.eggs[0].kind === 3 && f.eggs[1].kind === 10);
  check('one machine to start, empty', F.machineSlots(f).length === 1 && F.machineSlots(f)[0] === null);
  check('hatch an empty machine → error', F.hatch(f, 0, T0, 1, 0.5) === 'no egg');
  const r1 = op(f, { op: 'incubate', egg: 1, slot: 0 }, T0);
  check('incubate: the egg leaves the bag for the machine', typeof r1 !== 'string' && f.eggs.length === 1 && f.eggs[0].kind === 3 && F.machineSlots(f)[0]?.egg.kind === 10);
  check('incubate: a busy machine refuses another egg', op(f, { op: 'incubate', egg: 0, slot: 0 }, T0) === 'machine busy');
  check('incubate: no machine 2 yet', op(f, { op: 'incubate', egg: 0, slot: 1 }, T0) === 'bad op');
  check('incubate: no such egg', op(f, { op: 'incubate', egg: 5, slot: 0 }, T0) === 'no egg');
  const m = F.machineSlots(f)[0]!;
  check('a 10-win egg takes 24 h on the clock', F.incLeft(m, T0) === 24 * H && F.incLeft(m, T0 + 23 * H) === H && F.incLeft(m, T0 + 24 * H) === 0);
  check('the time scale speeds the clock (test servers)', F.incLeft(m, T0 + 1000, 3600) === 24 * H - 3600 * 1000);
  check('not ready → error', F.hatch(f, 0, T0 + 23 * H, 1, 0.5) === 'egg not ready');
  // collecting no longer hatches eggs (owner 2026-12-02: real clock, not work-hours)
  op(f, { op: 'send', b: 'lumber', hero: 'duelist' }, T0);
  F.collect(f, 'lumber', T0 + 12 * H);
  check('work-hours do not move the timer', F.incLeft(F.machineSlots(f)[0]!, T0 + 12 * H) === 12 * H);
  const odds = F.eggOdds(f, 10);
  check('odds add up to 1', Math.abs(odds.reduce((a, o) => a + o.p, 0) - 1) < 1e-9);
  check('a 3-win egg never gives a Legendary', F.eggOdds(f, 3).find((o) => o.rarity === 'legendary')!.p === 0);
  const g = F.hatch(f, 0, T0 + 24 * H, 1, 0.01, 0.5);
  check('hatch gives a part in a colour, Common on a low roll, and frees the machine', typeof g !== 'string' && !!CS.parseVariant(g.got) && g.rarity === 'common' && f.cosmetics.includes(g.got) && !g.dupe && F.machineSlots(f)[0] === null);
  check('an old egg keeps its work-hours as a share of the timer: half done = half, ready = none', F.incMs({ h: 60, need: 120, from: T0 }) === 12 * H && F.incMs({ h: 120, need: 120, from: T0 }) === 0 && F.incMs({ h: 0, need: 48, from: T0 }) === 15 * 60_000);
  check('a new egg takes the full timer', F.incMs({ h: 0, need: 0, from: T0, kind: 'boss' }) === 24 * H && F.incMs({ h: 0, need: 48, from: T0, kind: 3 }) === 15 * 60_000);
  {
    const o = veteran();
    o.eggs = [{ h: 10, need: 120, from: T0 }];
    op(o, { op: 'send', b: 'lumber', hero: 'duelist' }, T0);
    F.collect(o, 'lumber', T0 + 4 * H);
    check('an old egg still takes work-hours from a collect until it goes in a machine', o.eggs[0].h > 10 && o.eggs[0].h <= 14, String(o.eggs[0].h));
    const h1 = o.eggs[0].h;
    // the game sends [collect, incubate]: the collect gives the old egg the work since the last one, once
    op(o, { op: 'collect' }, T0 + 8 * H);
    const h2 = o.eggs[0].h;
    op(o, { op: 'collect' }, T0 + 8 * H);
    const r = op(o, { op: 'incubate', egg: 0, slot: 0 }, T0 + 8 * H);
    const m = F.machineSlots(o)[0];
    check('collect then incubate: the old egg gets the last work once, then its timer', h2 > h1 && typeof r !== 'string' && !!m && m.ms === F.incMs({ h: h2, need: 120, from: T0 }), JSON.stringify([h1, h2, m && m.ms]));
  }
  check('an old egg (no kind) reads its table from its hours', F.eggKind({ h: 0, need: 120, from: T0 }) === 10 && F.eggKind({ h: 0, need: 48, from: T0 }) === 3);
  // machines 2 and 3 cost town resources
  f.res = { wood: 299, ore: 200, crystal: 0 };
  check('build machine 2: not enough wood → refused', op(f, { op: 'buildMachine' }, T0) === 'not enough resources');
  f.res = { wood: 2000, ore: 2000, crystal: 50 };
  const b2 = op(f, { op: 'buildMachine' }, T0);
  check('build machine 2: costs 300 wood + 200 ore', typeof b2 !== 'string' && F.machinesOf(f) === 2 && f.res.wood === 1700 && f.res.ore === 1800 && F.machineSlots(f).length === 2);
  op(f, { op: 'buildMachine' }, T0);
  check('build machine 3: 800 wood + 600 ore + 20 crystal, then no more', F.machinesOf(f) === 3 && f.res.crystal === 30 && op(f, { op: 'buildMachine' }, T0) === 'max level');
  // two eggs at once in two machines
  F.eggsFor(f, 3, T0);
  op(f, { op: 'incubate', egg: 0, slot: 1 }, T0);
  op(f, { op: 'incubate', egg: 0, slot: 2 }, T0);
  check('two machines hatch side by side (15 min each for 3-win eggs)', [1, 2].every((i) => F.incLeft(F.machineSlots(f)[i]!, T0 + 15 * 60_000) === 0 && F.incLeft(F.machineSlots(f)[i]!, T0 + 14 * 60_000) === 60_000));
  // the stamp card's egg reward takes 24 h off every hatching egg
  const s = veteran();
  F.eggsFor(s, 10, T0);
  op(s, { op: 'incubate', egg: 1, slot: 0 }, T0);
  s.stamps = F.STAMPS - 1;
  F.stamp(s, T0);
  check('a full stamp card hatches the egg in a machine 24 h sooner', F.incLeft(F.machineSlots(s)[0]!, T0) === 0);
  // pity: 9 bad rolls, then the 10th egg is Epic or better
  const p = veteran();
  const put = (kind: 3 | 10) => (p.inc = [{ egg: { h: 0, need: 0, from: T0, kind }, start: T0, ms: 0 }]);
  let top = '';
  for (let i = 0; i < CS.PITY_EPIC; i++) {
    put(3);
    const r = F.hatch(p, 0, T0, 1, 0, i / CS.PITY_EPIC);
    if (typeof r !== 'string') top = r.rarity;
  }
  check('pity: the 10th egg without one is Epic or better', top === 'epic' || top === 'legendary', top);
  p.pityLeg = CS.PITY_LEGEND - 1;
  put(3);
  const leg = F.hatch(p, 0, T0, 1, 0, 0);
  check('pity: Legendary by the 40th egg, even from a 3-win egg', typeof leg !== 'string' && leg.rarity === 'legendary' && p.pityLeg === 0);
  // duplicates: the same variant again pays stardust and is not added twice
  const d = veteran();
  d.inc = [{ egg: { h: 0, need: 0, from: T0, kind: 3 }, start: T0, ms: 0 }];
  const a1 = F.hatch(d, 0, T0, 1, 0, 0);
  d.inc = [{ egg: { h: 0, need: 0, from: T0, kind: 3 }, start: T0, ms: 0 }];
  const a2 = F.hatch(d, 0, T0, 1, 0, 0);
  check('a duplicate pays stardust by rarity', typeof a1 !== 'string' && typeof a2 !== 'string' && a1.got === a2.got && a2.dupe === CS.DUPE_STARDUST.common && d.cosmetics.filter((x) => x === a1.got).length === 1);
  check('class colours only for owned heroes', !CS.eggPool(d.owned).some((id) => id.startsWith('cls_witch_')) && CS.eggPool(d.owned).some((id) => id.startsWith('cls_knight_')));
}

// Tower eggs (owner 2026-12-02): cleared floors may drop a Tower egg (monster) or a Boss egg (boss), more often higher up
{
  check('tower drop: 2% on F1, rising each floor', CS.towerDropChance(1, false) === 0.02 && CS.towerDropChance(19, false) > CS.towerDropChance(9, false));
  check('tower drop: a boss drops more often than a monster on the same floor', CS.towerDropChance(10, true) > CS.towerDropChance(10, false));
  check('tower drop: never above 25%', [1, 5, 10, 15, 19, 20, 40].every((n) => CS.towerDropChance(n, true) <= 0.25 && CS.towerDropChance(n, false) <= 0.25) && CS.towerDropChance(20, true) === 0.25);
  const floors = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, boss: (i + 1) % 5 === 0, cleared: i + 1 <= 12 }));
  const f = veteran();
  const all = F.towerEggs(f, floors, () => 0, T0);
  check('tower drop: a lucky climb to F12 drops on every cleared floor, a Boss egg on F5 and F10', all.got.length + all.missed === 12 && all.got[4] === 'boss' && all.got.filter((k) => k === 'tower').length === 7);
  check('tower drop: the bag holds 8, the rest are reported lost', f.eggs.length === F.NEST && F.NEST === 8 && all.missed === 4);
  const g = veteran();
  check('tower drop: an unlucky climb gets none', F.towerEggs(g, floors, () => 0.99, T0).got.length === 0 && g.eggs.length === 0);
  check('tower and boss eggs hatch in 16 h and 24 h', F.INC_MIN.tower === 16 * 60 && F.INC_MIN.boss === 24 * 60);
  check('a Boss egg is luckier than a Tower egg', CS.EGG_TABLE.boss.legendary > CS.EGG_TABLE.tower.legendary && CS.EGG_TABLE.boss.common < CS.EGG_TABLE.tower.common);
  // the run end reports the eggs it laid and the ones a full bag lost
  const h = veteran();
  const r = F.runEnded(h, 'ranked', 10, T0);
  check('run end: a 10-win ranked run lays a 3-win and a 10-win egg', r.eggs === 2 && r.kinds.join() === '3,10' && r.missed === 0);
  h.eggs = Array.from({ length: F.NEST }, () => ({ h: 0, need: 0, from: T0, kind: 3 as const }));
  const full = F.runEnded(h, 'ranked', 10, T0);
  check('run end: a full bag loses them, and says so', full.eggs === 0 && full.kinds.length === 0 && full.missed === 2);
  const lost = F.runEnded(h, 'casual', 10, T0);
  h.eggs.pop();
  const again = F.runEnded(h, 'casual', 10, T0);
  check('casual: a full bag loses that day\'s eggs, a later run that day gets none', lost.missed === 2 && lost.eggs === 0 && again.eggs === 0 && again.missed === 0 && h.eggs.length === F.NEST - 1);
}

// the Dressing Room: wearing parts costs stardust, only owned pieces on owned heroes, class shapes locked
{
  const f = veteran();
  f.cosmetics.push('kimono#3', 'kimono#8', 'cls_knight_headgear#16', 'wings#2');
  const wear = (hero: string, look: Record<string, string | null>, sd = 1000) => op(f, { op: 'wear', hero, look }, T0, sd);
  check('wear: a hero not owned → refused', wear('witch', { outfit: 'kimono#3' }) === 'hero not owned');
  check('wear: a part not owned → refused', wear('knight', { outfit: 'kimono#4' }) === 'not owned');
  check('wear: a locked slot keeps the class shape', wear('knight', { headgear: 'kimono#3' }) === 'does not fit' && wear('duelist', { back: 'wings#2' }) === 'does not fit');
  check('wear: another class part → refused', wear('duelist', { headgear: 'cls_knight_headgear#16' }) === 'does not fit');
  check('wear: not enough stardust → refused', wear('knight', { outfit: 'kimono#3' }, 5) === 'not enough resources');
  const r1 = wear('knight', { outfit: 'kimono#3', headgear: 'cls_knight_headgear#16' });
  check('wear: a new part 30 + a class colour 10 = 40 stardust', typeof r1 !== 'string' && r1.stardust === CS.WEAR_COST.part + CS.WEAR_COST.colour && f.wear?.knight.outfit === 'kimono#3');
  const r2 = wear('knight', { outfit: 'kimono#8' });
  check('wear: another colour of the same part = 10', typeof r2 !== 'string' && r2.stardust === CS.WEAR_COST.colour);
  check('wear: the same look again → nothing changed', wear('knight', { outfit: 'kimono#8' }) === 'nothing changed');
  const r3 = wear('knight', { outfit: null, headgear: 'cls_knight_headgear#1' });
  check('wear: back to class default is a change too, and leaves nothing stored', typeof r3 !== 'string' && r3.stardust === CS.WEAR_COST.part + CS.WEAR_COST.colour && !f.wear?.knight);
  check('wear: class colour 1 is owned by everyone', CS.owns([], 'cls_pyro_weapon#1') && !CS.owns([], 'cls_pyro_weapon#2') && !CS.owns([], 'kimono#1'));
  check('cosmetics: 16 colours, 7 / 5 / 3 / 1 by rarity', CS.COLOUR_RARITY.length === CS.COLOURS && ['common', 'rare', 'epic', 'legendary'].map((r) => CS.COLOUR_RARITY.filter((x) => x === r).length).join() === '7,5,3,1');
  check('cosmetics: egg tables add up to 1 (all 4 egg types)', CS.EGG_KINDS.every((k) => Math.abs(Object.values(CS.EGG_TABLE[k]).reduce((a, b) => a + b, 0) - 1) < 1e-9));
  check('cosmetics: every class locks headgear and weapon', Object.values(CS.CLASS_LOCKS).every((s) => s.includes('headgear') && s.includes('weapon')));
}

// new-player ruins (owner 2026-12-01): a new farm starts at Lv0, the repair is the upgrade to Lv1
{
  const f = F.newFarm(T0);
  check('a new farm starts with every landmark a ruin (Lv0) and the town gift', F.BUILDING_IDS.every((b) => f.lv[b] === 0 && F.isRuin(f, b)) && f.res.wood === F.START_RES.wood);
  check('a ruin works like Lv1: same slots and storage', F.BUILDING_IDS.every((b) => F.slotsOf(f, b) === F.SLOTS[0] && F.storageMs(f, b) === F.STORAGE_H[0] * H && F.storageHOf(0) === F.STORAGE_H[0]));
  check('a ruin makes half', F.rateOf(f, 'mine', 'duelist', T0 + 30 * 24 * H) === F.RATE.ore / 2);
  check('repair cost = upgradeCost(0)', JSON.stringify(F.upgradeCost(0)) === JSON.stringify(F.RUIN_REPAIR_COST));
  op(f, { op: 'upgrade', b: 'lumber' }, T0);
  check('no wood left: the mine repair waits', op(f, { op: 'upgrade', b: 'mine' }, T0) === 'not enough resources' && f.lv.mine === 0);
  check('a repaired landmark makes full output', !F.isRuin(f, 'lumber') && F.rateOf(f, 'lumber', 'duelist', T0 + 30 * 24 * H) === 2 * F.rateOf({ ...f, lv: { ...f.lv, lumber: 0 } }, 'lumber', 'duelist', T0 + 30 * 24 * H));
  // the day-1 hook still covers the whole team on ruins
  for (const s of F.fillPlan(f, f.owned)) op(f, { op: 'send', b: s.b, hero: s.hero }, T0 + 10_000);
  check('ruins still take workers ("Fill jobs" sends 3 of 4)', F.BUILDING_IDS.reduce((a, b) => a + f.jobs[b].length, 0) === 3);
  op(f, { op: 'collect' }, T0 + 10_000 + 5 * 60_000);
  check('the first session pays both other repairs and lumber Lv2', f.res.wood >= 2 * 30 + 60, `wood ${f.res.wood} ore ${f.res.ore}`);
  check('repair the mine and the shrine', typeof op(f, { op: 'upgrade', b: 'mine' }, T0 + 6 * 60_000) !== 'string' && typeof op(f, { op: 'upgrade', b: 'shrine' }, T0 + 6 * 60_000) !== 'string' && F.BUILDING_IDS.every((b) => f.lv[b] === 1));
  {
    // send first, repair a moment later: the repair's collect takes nothing and keeps the fast first shift
    const g = F.newFarm(T0);
    op(g, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
    op(g, { op: 'upgrade', b: 'lumber' }, T0 + 1000);
    check('a repair right after sending keeps the fast first shift', !!g.jobs.lumber[0]?.fast);
    F.collect(g, 'lumber', T0 + 5 * 60_000);
    check('…which then fills in 5 min at the repaired rate', g.res.wood >= 175, `wood ${g.res.wood}`);
  }
  {
    // Codex review: an upgrade a minute in (a partial collect) keeps the fast shift; the shift is one storage in all
    const g = F.newFarm(T0);
    op(g, { op: 'upgrade', b: 'lumber' }, T0);
    op(g, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
    F.collect(g, 'lumber', T0 + 60_000);
    const early = g.res.wood;
    check('a partial collect a minute in keeps the fast shift', !!g.jobs.lumber[0]?.fast && early > 0, `wood ${early}`);
    for (let k = 2; k <= 9; k++) F.collect(g, 'lumber', T0 + k * 60_000);
    const total = g.res.wood;
    // collecting often banks mastery mid-shift (+1% a level), so bound it by 12 h at the end-of-shift rate
    const max = 12 * F.rateOf(g, 'lumber', 'assassin', T0 + 9 * 60_000);
    check('…and the whole fast shift still makes one storage (12 h), however often it is collected', total >= 175 && total <= max + 1 && !g.jobs.lumber[0]?.fast, `wood ${total}, at most ${max.toFixed(0)}`);
    F.collect(g, 'lumber', T0 + 20 * 60_000);
    // 11 min at the normal speed: about 11/60 h × ~19/h ≈ 3.5
    check('…then the job works at the normal speed', g.res.wood - total <= 5, `+${g.res.wood - total}`);
  }
  {
    // Codex review: an upgrade during the fast shift (12 h storage → 14 h) must not stretch it
    const g = F.newFarm(T0);
    op(g, { op: 'upgrade', b: 'lumber' }, T0);
    op(g, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
    g.res.wood += 60;
    g.res.ore += 40;
    op(g, { op: 'upgrade', b: 'lumber' }, T0 + 60_000);
    const j = g.jobs.lumber[0];
    check('an upgrade mid-shift keeps the fast shift on its first storage (12 h, not 14 h)', g.lv.lumber === 2 && !!j?.fast && j.fastCap === 12 * H);
    F.collect(g, 'lumber', T0 + 30 * 60_000);
    check('…and it ends after 12 game hours in all', !g.jobs.lumber[0]?.fast);
  }
  const old = veteran();
  check('an old save keeps its landmarks (no ruins)', F.BUILDING_IDS.every((b) => !F.isRuin(old, b)));
  old.damaged = 'shrine';
  check('the calamity shows as a ruin too (half, not stacked)', F.isRuin(old, 'shrine') && F.rateOf({ ...old, lv: { ...old.lv, shrine: 0 } }, 'shrine', 'knight', T0) === F.rateOf(old, 'shrine', 'knight', T0));
}

// stamp card: total days, not consecutive
{
  const f = F.newFarm(T0);
  check('a new card starts with 2 stamps', f.stamps === 2);
  F.stamp(f, T0);
  F.stamp(f, T0 + H);
  check('one stamp a day', f.stamps === 3);
  F.stamp(f, T0 + 10 * 24 * H);
  check('a break does not reset the card', f.stamps === 4);
}

// monument maths
{
  check('head start: 0 points → 0', F.headStartFor(0) === 0);
  check('head start: √-scaled (¼ of the full points → half the boost)', Math.abs(F.headStartFor(F.HEADSTART_FULL_AT / 4) - F.HEADSTART_MAX / 2) < 1e-9);
  check('head start capped at +30%', F.headStartFor(1e9) === F.HEADSTART_MAX);
  const f = veteran();
  f.head = { mult: 0.3, from: T0 };
  check('head start fades to 0 after 14 days', F.headStart(f, T0 + 7 * 24 * H) === 0.15 && F.headStart(f, T0 + 15 * 24 * H) === 0);
  f.res.wood = 500;
  op(f, { op: 'pour', res: 'wood', n: 200 }, T0);
  check('pour: resources become points', f.poured === 200 && f.res.wood === 300);
  check('pour more than owned → error', op(f, { op: 'pour', res: 'wood', n: 999 }, T0) === 'not enough resources');
  f.damaged = 'mine';
  check('a damaged landmark makes half', F.rateOf(f, 'mine', 'duelist', T0 + 30 * 24 * H) === F.RATE.ore / 2);
  f.res.ore = 100;
  check('repair', typeof op(f, { op: 'repair' }, T0) !== 'string' && !f.damaged);
}

console.log(fails ? `\n${fails} farm check(s) failed` : '\nall farm checks passed');
if (fails) process.exit(1);
