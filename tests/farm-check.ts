// Farm rules (src/sim/farm.ts): production, caps, tickets, unlocks, eggs, monument maths. npm test runs it.
import * as F from '../src/sim/farm';

const H = 3_600_000;
let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const T0 = Date.parse('2026-12-01T08:00:00+07:00');
const ctx = (now: number, stardust = 0): F.OpCtx => ({ now, scale: 1, stardust, season: 's1' });
const op = (f: F.FarmState, o: F.FarmOp, now: number, stardust = 0) => F.applyOp(f, o, ctx(now, stardust));
/** an old farm (past the newbie boost and the day-1 hook) */
const veteran = () => {
  const f = F.newFarm(T0 - 30 * 24 * H);
  f.firstShift = true;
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
{
  const f = F.newFarm(T0);
  op(f, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
  op(f, { op: 'recall', hero: 'assassin' }, T0 + 20_000);
  op(f, { op: 'send', b: 'lumber', hero: 'assassin' }, T0 + 30_000);
  check('first shift: a recall and resend inside the window gets no second fast shift (Codex review)', !f.jobs.lumber[0]?.fast);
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

// a free-rotation hero works its shift, then goes home at the first collect after the rotation is over
{
  const f = veteran();
  f.lv.lumber = 3;
  const rot = F.todaysRotation(f, T0)[0];
  check('a rotation hero can be sent to work', typeof op(f, { op: 'send', b: 'lumber', hero: rot }, T0) !== 'string');
  F.collect(f, 'lumber', T0 + 3 * H);
  check('it keeps working on its rotation day', f.jobs.lumber.some((j) => j.hero === rot));
  // the first day the hero is not in today's or yesterday's rotation (the draw can repeat it)
  let later = T0 + 2 * 24 * H;
  while (F.usableHeroes(f, later).includes(rot)) later += 24 * H;
  const before = f.res.wood;
  F.collect(f, 'lumber', later);
  check('after the rotation it is paid for its shift and goes home', f.res.wood > before && !f.jobs.lumber.some((j) => j.hero === rot), `${rot}`);
  {
    // adopting another hero redraws the rotation (it is drawn from the owned list): find an adoption that drops the
    // working rotation hero, and check the worker stays to its day's end anyway
    let hit = '';
    for (let d = 0; d < 30 && !hit; d++) {
      const t = T0 + d * 24 * H;
      for (const r0 of F.todaysRotation(veteran(), t))
        for (const adopt of ['berserker', 'thornguard', 'witch', 'chrono', 'luckycat', 'sage'].filter((h) => h !== r0)) {
          const g = veteran();
          g.lv.lumber = 3;
          if (typeof op(g, { op: 'send', b: 'lumber', hero: r0 }, t) === 'string') continue;
          g.owned.push(adopt);
          if (F.usableHeroes(g, t).includes(r0)) continue; // this adoption does not drop it
          F.collect(g, 'lumber', t + 2 * H);
          hit = `${r0} after adopting ${adopt}: ${g.jobs.lumber.some((j) => j.hero === r0) ? 'stays' : 'sent home'}`;
          break;
        }
    }
    check('a rotation worker stays after an adoption redraws the rotation (Codex review)', hit.endsWith('stays'), hit || 'no case found');
  }
  {
    // paid only to the end of its last day: a hero in yesterday's rotation only (not today's or tomorrow's), sent at
    // 23:00, works 1 h
    const day = (d: number) => F.bkDay(T0 + d * 24 * H);
    let found = '';
    for (let d = 1; d < 60 && !found; d++) {
      const g = veteran();
      g.lv.lumber = 3;
      const h = F.rotationOf(day(d - 1), g.owned).find((x) => !F.rotationOf(day(d), g.owned).includes(x) && !F.rotationOf(day(d + 1), g.owned).includes(x));
      if (!h) continue;
      const t = Date.parse(`${day(d)}T23:00:00+07:00`);
      if (typeof op(g, { op: 'send', b: 'lumber', hero: h }, t) === 'string') continue;
      const rate = F.rateOf(g, 'lumber', h, t);
      F.collect(g, 'lumber', t + 13 * H);
      found = `${h}: ${g.res.wood} wood for 1 h at ${rate.toFixed(1)}/h`;
      check('a rotation worker is paid only to the end of its last day (Codex review)', g.res.wood <= Math.ceil(rate) && !g.jobs.lumber.length, found);
    }
    if (!found) check('a rotation worker is paid only to the end of its last day (Codex review)', false, 'no case found');
  }
  {
    // drawn again with no gap: a hero in the rotation on day d and d+2 may work d..d+3 and is not sent home on d+3
    const day = (d: number) => F.bkDay(T0 + d * 24 * H);
    let found = '';
    for (let d = 0; d < 120 && !found; d++) {
      const g = veteran();
      g.lv.lumber = 3;
      const h = F.rotationOf(day(d), g.owned).find((x) => F.rotationOf(day(d + 2), g.owned).includes(x));
      if (!h) continue;
      op(g, { op: 'send', b: 'lumber', hero: h }, T0 + d * 24 * H);
      F.collect(g, 'lumber', T0 + (d + 3) * 24 * H);
      found = `${h} on ${day(d)}: ${g.jobs.lumber.some((j) => j.hero === h) ? 'still working' : 'sent home'}`;
      check('a rotation worker drawn again with no gap keeps working (Codex review)', found.endsWith('still working'), found);
    }
    if (!found) check('a rotation worker drawn again with no gap keeps working (Codex review)', false, 'no case found');
  }
  {
    // round 4 (Codex review): the view's pending matches what collect pays for a rotation worker drawn again; a job saved
    // before `until` existed still ends; adopting an expired rotation worker does not back-pay the gap
    const day = (d: number) => F.bkDay(T0 + d * 24 * H);
    const lastDayCase = () => {
      for (let d = 1; d < 60; d++) {
        const g = veteran();
        g.lv.lumber = 3;
        const h = F.rotationOf(day(d - 1), g.owned).find((x) => !F.rotationOf(day(d), g.owned).includes(x) && !F.rotationOf(day(d + 1), g.owned).includes(x));
        if (h) return { g, h, t: Date.parse(`${day(d)}T23:00:00+07:00`) };
      }
      return null;
    };
    let found4 = '';
    for (let d = 0; d < 120; d++) {
      const g = veteran();
      g.lv.lumber = 3;
      // drawn on d and d + 2, not d + 1: sent at 20:00 on d + 1 its stored last day is d + 1 (4 h), but the redraw on
      // d + 2 lets it work on; at 08:00 on d + 2 it has worked 12 h, under the 16 h storage
      const h = F.rotationOf(day(d), g.owned).find((x) => !F.rotationOf(day(d + 1), g.owned).includes(x) && F.rotationOf(day(d + 2), g.owned).includes(x));
      if (!h) continue;
      op(g, { op: 'send', b: 'lumber', hero: h }, Date.parse(`${day(d + 1)}T20:00:00+07:00`));
      const t = Date.parse(`${day(d + 2)}T08:00:00+07:00`);
      const shown = F.pending(g, 'lumber', g.jobs.lumber[0], t).n;
      const got = F.collect(g, 'lumber', t);
      found4 = `${shown} shown, ${got} paid`;
      check('round 4: the town view shows what collect pays for a rotation worker drawn again', shown === got && got > 0, found4);
      break;
    }
    if (!found4) check('round 4: the town view shows what collect pays for a rotation worker drawn again', false, 'no case found');
    const legacy = lastDayCase();
    if (legacy) {
      const { g, h, t } = legacy;
      g.jobs.lumber.push({ hero: h, since: t }); // saved before `until` existed
      const rate = F.rateOf(g, 'lumber', h, t);
      F.collect(g, 'lumber', t + 3 * 24 * H);
      check('round 4: a rotation job saved without `until` ends at its last day', g.res.wood <= Math.ceil(rate) && !g.jobs.lumber.length, `${g.res.wood} wood`);
    } else check('round 4: a rotation job saved without `until` ends at its last day', false, 'no case found');
    const adopt = lastDayCase();
    if (adopt) {
      const { g, h, t } = adopt;
      op(g, { op: 'send', b: 'lumber', hero: h }, t);
      const rate = F.rateOf(g, 'lumber', h, t);
      g.res.crystal = 10;
      const r = op(g, { op: 'unlock', hero: h }, t + 2 * 24 * H, 99_999);
      F.collect(g, 'lumber', t + 3 * 24 * H);
      check('round 4: adopting an expired rotation worker does not back-pay the gap', typeof r !== 'string' && g.res.wood <= Math.ceil(rate), `${g.res.wood} wood, ${typeof r === 'string' ? r : 'adopted'}`);
    } else check('round 4: adopting an expired rotation worker does not back-pay the gap', false, 'no case found');
  }
  {
    // round 5 (Codex review): adopting any hero stores every rotation worker's last day under the pool that applied.
    // Case: drawn on d and d + 2 (sent on d, stored last day d + 1); at d + 2 the old pool extends it to d + 3; the
    // adoption must store that before the pool changes
    const day = (d: number) => F.bkDay(T0 + d * 24 * H);
    let found5 = '';
    for (let d = 0; d < 120 && !found5; d++) {
      const g = veteran();
      g.lv.lumber = 3;
      const h = F.rotationOf(day(d), g.owned).find((x) => F.rotationOf(day(d + 2), g.owned).includes(x));
      if (!h) continue;
      op(g, { op: 'send', b: 'lumber', hero: h }, T0 + d * 24 * H);
      const t = T0 + (d + 2) * 24 * H + 2 * H;
      const before = F.rotationEnd(g, g.jobs.lumber[0], t);
      const other = ['berserker', 'thornguard', 'witch', 'chrono', 'luckycat', 'sage'].find((x) => x !== h)!;
      g.res.crystal = 10;
      op(g, { op: 'unlock', hero: other }, t, 99_999);
      const j = g.jobs.lumber.find((x) => x.hero === h);
      found5 = `${h}: stored ${j?.until}, expected ${before}`;
      check('round 5: an adoption stores the last day of other rotation workers', !!j && j.until === before && before !== day(d + 1), found5);
    }
    if (!found5) check('round 5: an adoption stores the last day of other rotation workers', false, 'no case found');
  }
  {
    // round 6 (Codex review): an adoption does not cut short another worker's fast first shift
    const g = F.newFarm(T0);
    g.lv.lumber = 3;
    op(g, { op: 'send', b: 'lumber', hero: 'assassin' }, T0);
    const [r0, other] = F.todaysRotation(g, T0);
    op(g, { op: 'send', b: 'lumber', hero: r0 }, T0 + 30_000);
    g.res.crystal = 10;
    op(g, { op: 'unlock', hero: other }, T0 + 60_000, 99_999);
    check('round 6: an adoption leaves a fast first shift running', !!g.jobs.lumber.find((x) => x.hero === 'assassin')?.fast);
  }
  check('an owned hero keeps working', typeof op(f, { op: 'send', b: 'lumber', hero: 'knight' }, later) !== 'string' && (F.collect(f, 'lumber', later + 5 * 24 * H), f.jobs.lumber.some((j) => j.hero === 'knight')));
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
  check('casual: the first 10-win run of the day earns a ticket and an egg, the second nothing', c1.ticket && c1.eggs === 1 && !c2.ticket && !c2.eggs);
  check('casual 9 wins: nothing', !F.runEnded(g, 'casual', 9, T0 + 24 * H).ticket);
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

// eggs: hatch by work-hours, odds shown, no duplicates, pity
{
  const f = veteran();
  check('a 10-win run lays 2 eggs (3 and 10 win marks)', F.eggsFor(f, 10, T0) === 2 && f.eggs[0].need === 48);
  check('not ready → error', F.hatch(f, 0.5) === 'egg not ready');
  f.eggs[0].h = 48;
  const odds = F.eggOdds(f);
  check('odds add up to 1', Math.abs(odds.reduce((a, o) => a + o.p, 0) - 1) < 1e-9);
  const g = F.hatch(f, 0.99);
  check('hatch gives a cosmetic', typeof g !== 'string' && !!g.got && f.cosmetics.includes(g.got));
  const seen = new Set<string>();
  let rare = false;
  for (let i = 0; i < F.EGG_POOL.length + 2; i++) {
    f.eggs = [{ h: 999, need: 1, from: T0 }];
    const r = F.hatch(f, 0.99); // a roll that never picks a rare by chance
    if (typeof r !== 'string' && r.got) {
      if (seen.has(r.got)) check('no duplicates', false, r.got);
      seen.add(r.got);
      if (F.EGG_POOL.find((x) => x.id === r.got)?.rare) rare = true;
    }
  }
  check('no duplicates, the whole pool collected', f.cosmetics.length === F.EGG_POOL.length);
  check('pity gives a rare even with bad rolls', rare);
  // work-hours from collects hatch the egg
  const e = veteran();
  F.eggsFor(e, 3, T0);
  op(e, { op: 'send', b: 'lumber', hero: 'duelist' }, T0);
  op(e, { op: 'send', b: 'mine', hero: 'knight' }, T0);
  for (let h = 12; h <= 24; h += 12) for (const b of ['lumber', 'mine'] as const) F.collect(e, b, T0 + h * H);
  check('2 heroes × 24 h = 48 work-hours: the egg is ready', e.eggs[0].h >= 48, `h ${e.eggs[0].h}`);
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
