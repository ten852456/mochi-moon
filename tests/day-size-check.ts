// Day-sized runs (src/web/features/shop/daySize.ts, pickForMe.ts): the "about N min" estimate and its wording, the
// day clock, and "Pick for me": it only buys and places, never in Ranked, and whole runs shopped by it alone pass the
// server's build checks. Part of npm test. Pure functions, no server, no browser.
import { setLangValue as setLang } from '../src/shared/i18n';
import { CLIENT_EVENTS, EVENT_PROPS } from '../src/shared/events';
import { randomAiBuild } from '../src/sim/bot';
import { simulate } from '../src/sim/combat';
import { HEROES } from '../src/sim/heroes';
import { hashSeed } from '../src/sim/rng';
import { applyMark, chooseLastChance, newRun, pickRelic, priceOf, recordResult, slotsOf, toBuild, type RunState } from '../src/sim/run';
import { spendCheck, validateBuild, type RunRecord } from '../src/server/game/validate';
import type { Build } from '../src/sim/types';
import * as DS from '../src/web/features/shop/daySize';
import { pickScore, planPicks } from '../src/web/features/shop/pickForMe';

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
const THAI = /[฀-๿]/;

// ---------- the estimate ----------
check('no day measured yet: the default', DS.estimateMin([]) === DS.DEFAULT_DAY_MIN);
check('one day of 70 s: about 1 min', DS.estimateMin([70]) === 1);
check('the median of the newest days, not the mean (one slow day does not move it)', DS.estimateMin([100, 110, 900, 120, 130]) === 2, DS.estimateMin([100, 110, 900, 120, 130]));
check(`only the newest ${DS.ESTIMATE_DAYS} days count`, DS.estimateMin([600, 600, 600, 60, 60, 60, 60, 60]) === 1);
check('never under 1 minute, never over the cap', DS.estimateMin([8, 9, 10]) === 1 && DS.estimateMin([5000, 5000]) === DS.MAX_MIN);
check('junk in the saved list is ignored', DS.estimateMin([Number.NaN, -4, 1, 180]) === 3);
check('a finished day joins the list, capped; a day too short to be one does not', JSON.stringify(DS.addDay([60], 5000)) === JSON.stringify([60, DS.DAY_CAP_S]) && DS.addDay([60], 2).length === 1);
check(`the list keeps the newest ${DS.KEEP_DAYS}`, DS.addDay(Array.from({ length: DS.KEEP_DAYS }, (_, i) => 10 + i), 99).length === DS.KEEP_DAYS && DS.addDay(Array.from({ length: DS.KEEP_DAYS }, (_, i) => 10 + i), 99)[0] === 11);

// ---------- the wording ----------
setLang('en');
check('en: the whole line', DS.dayLine(4, 3, 2) === 'Day 4 · 3/10 wins · one fight, about 2 min', DS.dayLine(4, 3, 2));
check('en: the leave toast names the day that waits', DS.leftText(5) === 'Run saved · Day 5 waits for you');
check('en: the once-only line', DS.stopHintText() === 'You can stop after any fight; your run waits in the town.');
check('en: no Thai', !THAI.test(DS.dayLine(4, 3, 2) + DS.leftText(5) + DS.stopHintText()));
setLang('th');
check('th: the line, the toast and the hint are Thai and carry the numbers', THAI.test(DS.dayLine(4, 3, 2)) && /4/.test(DS.dayLine(4, 3, 2)) && /3\/10/.test(DS.dayLine(4, 3, 2)) && /2/.test(DS.sizeText(2)) && THAI.test(DS.leftText(5)) && /5/.test(DS.leftText(5)) && THAI.test(DS.stopHintText()));
setLang('en');

// ---------- the day clock (no localStorage here: kept in memory) ----------
{
  let t = 1000;
  const on = { id: 'run-a', day: 1 };
  DS.tickDay(null, t);
  for (let i = 0; i < 75; i++) DS.tickDay(on, (t += 1000));
  DS.closeDay('run-a', 2);
  check('closing another day changes nothing', DS.dayMinutes() === DS.DEFAULT_DAY_MIN);
  DS.closeDay('run-a', 1);
  check('75 s on day 1, closed: about 1 min from now on', DS.dayMinutes() === 1, DS.dayMinutes());
  DS.closeDay('run-a', 1);
  // day 2: 3 minutes of play with a 10-minute gap in it (a sleeping tab adds one capped tick, not the gap)
  const on2 = { id: 'run-a', day: 2 };
  for (let i = 0; i < 90; i++) DS.tickDay(on2, (t += 1000));
  DS.tickDay(on2, (t += 600_000));
  for (let i = 0; i < 90; i++) DS.tickDay(on2, (t += 1000));
  // away (not on a run screen): the clock does not run
  for (let i = 0; i < 300; i++) DS.tickDay(null, (t += 1000));
  for (let i = 0; i < 60; i++) DS.tickDay(on2, (t += 1000));
  DS.closeDay('run-a', 2);
  check('a gap and time away are not counted: days of 75 s and about 242 s → about 3 min', DS.dayMinutes() === 3, DS.dayMinutes());
  // a day never closed (the player left mid-shop and started another run) is dropped
  for (let i = 0; i < 500; i++) DS.tickDay({ id: 'run-b', day: 1 }, (t += 1000));
  for (let i = 0; i < 61; i++) DS.tickDay({ id: 'run-c', day: 1 }, (t += 1000));
  DS.closeDay('run-c', 1);
  check('a day that was never closed is not a sample', DS.dayMinutes() === 1, DS.dayMinutes());
}

// ---------- events ----------
check('the three events are on the allowlist, with their fields', (['run_leave', 'pick_for_me', 'day_card_tap'] as const).every((e) => (CLIENT_EVENTS as readonly string[]).includes(e)) && (['day', 'n', 'src'] as const).every((k) => (EVENT_PROPS as readonly string[]).includes(k)));

// ---------- Pick for me ----------
const snap = (r: RunState) => JSON.stringify(r);
/** what a pick may never touch */
const untouched = (a: RunState, b: RunState) =>
  a.day === b.day && a.hp === b.hp && a.wins === b.wins && a.rolls === b.rolls && a.seed === b.seed && a.phase === b.phase && a.bonusSlots === b.bonusSlots && a.slotBuys === b.slotBuys &&
  (a.wishes ?? 0) === (b.wishes ?? 0) && JSON.stringify(a.relics ?? []) === JSON.stringify(b.relics ?? []) && JSON.stringify(a.log) === JSON.stringify(b.log);
{
  const bad: string[] = [];
  let days = 0;
  let bought = 0;
  let upgrades = 0;
  let filledDay1 = 0;
  let runs = 0;
  for (const h of HEROES)
    for (let k = 0; k < 6; k++) {
      const tag = `${h.id} #${k}`;
      let s = newRun(h.id, hashSeed(501, h.id, k), 'pick');
      s.mode = 'casual';
      runs++;
      let prev: { build?: Build; spent?: number; paidSlots?: number } | undefined;
      for (let guard = 0; guard < 30 && s.phase !== 'won' && s.phase !== 'dead'; guard++) {
        if (s.phase === 'lastchance') chooseLastChance(s, (['awaken', 'supply', 'mark'] as const)[k % 3]);
        if (s.phase === 'mark') applyMark(s, 0);
        if (s.phase === 'relic') {
          if (planPicks(s).steps.length) bad.push(`${tag} day ${s.day}: picks while the relic choice is open`);
          pickRelic(s, k % 2 ? 0 : -1);
        }
        if (s.phase !== 'shop') continue;
        const before = snap(s);
        const tips = k % 2 ? s.shop.filter((o) => !!o).slice(0, 1).map((o) => o!.id) : [];
        const plan = planPicks(s, tips);
        days++;
        if (snap(s) !== before) bad.push(`${tag} day ${s.day}: the run passed in was changed`);
        const r = plan.run;
        if (!untouched(s, r)) bad.push(`${tag} day ${s.day}: something other than gold, skills and bought cards changed`);
        // only buys: gold down by exactly the prices, every bought place empty now, the other places as they were
        const spent = plan.steps.reduce((n, x) => n + priceOf(s.shop[x.i]!), 0);
        if (spent !== plan.spent || r.gold !== s.gold - spent || r.gold < 0) bad.push(`${tag} day ${s.day}: gold ${s.gold} → ${r.gold}, spent ${plan.spent} / ${spent}`);
        const places = new Set(plan.steps.map((x) => x.i));
        if (places.size !== plan.steps.length) bad.push(`${tag} day ${s.day}: a place bought twice`);
        s.shop.forEach((o, i) => {
          if (places.has(i) ? r.shop[i] !== null : JSON.stringify(r.shop[i]) !== JSON.stringify(o)) bad.push(`${tag} day ${s.day}: shop place ${i} is wrong after the pick`);
        });
        // nothing sold, no slot past the day's, no skill twice
        if (!s.skills.every((x) => r.skills.some((y) => y.id === x.id))) bad.push(`${tag} day ${s.day}: an owned skill is gone`);
        if (r.skills.length > slotsOf(r) || new Set(r.skills.map((x) => x.id)).size !== r.skills.length) bad.push(`${tag} day ${s.day}: too many skills or one twice`);
        if (r.skills.length !== s.skills.length + plan.steps.filter((x) => !x.upgrade).length) bad.push(`${tag} day ${s.day}: the list grew by something other than the new cards`);
        if ((r.relics ?? []).includes('lonewolf') && r.skills.length > Math.max(3, s.skills.length)) bad.push(`${tag} day ${s.day}: bought past the Lone wolf's 3 skills`);
        // done means done: a second tap finds nothing (every card left is too dear, owned, or has no slot)
        if (planPicks(r, tips).steps.length) bad.push(`${tag} day ${s.day}: a second pick still buys`);
        if (r.shop.some((o) => !!o && pickScore(r, o, tips) > 0)) bad.push(`${tag} day ${s.day}: a card it could buy is left`);
        if (s.day === 1 && r.skills.length >= 2) filledDay1++;
        bought += plan.steps.length;
        upgrades += plan.steps.filter((x) => x.upgrade).length;
        s = r;
        // the server takes every day of such a run (the build check and the day-by-day spend check of fight.ts)
        const rec = s.log.map((l) => (l.won ? 1 : l.draw ? 2 : 0)) as RunRecord;
        const b = toBuild(s);
        const v = validateBuild(b, s.day, rec);
        if (typeof v === 'string') bad.push(`${tag} day ${s.day}: the server would refuse the build (${v})`);
        const ways = spendCheck(prev, b, s.day, rec);
        if (!ways.length) bad.push(`${tag} day ${s.day}: the server's spend check fails`);
        else {
          const w = ways.reduce((a, c) => (c.spent < a.spent ? c : a));
          prev = { build: b, spent: w.spent, paidSlots: w.paidSlots };
        }
        const opp = randomAiBuild(s.day, hashSeed(502, h.id, k, s.day), 'easy');
        const res = simulate(b, opp, hashSeed(503, k, s.day), s.day);
        recordResult(s, res.winner === 0, { opp: 'bot', ai: true }, res.winner === -1);
      }
    }
  check(`${runs} whole Casual runs shopped by Pick for me alone (${days} shop days, ${bought} cards, ${upgrades} upgrades): only buys and places, and the server takes every day`, bad.length === 0, bad.slice(0, 6));
  check('day 1: it leaves a list of 2+ skills in every run (7 gold buys two cards)', filledDay1 === runs, `${filledDay1}/${runs}`);
  check('it buys upgrades too, not only new cards', upgrades > runs, upgrades);
}
// the same run, the same picks (no dice, no clock)
{
  const s = newRun('knight', 4242, 'same');
  const [one, two] = [planPicks(s).steps, planPicks(JSON.parse(JSON.stringify(s)) as RunState).steps];
  check('the same run gives the same picks every time', JSON.stringify(one) === JSON.stringify(two) && one.length > 0);
}
// Ranked stays pure
{
  const s = newRun('knight', 4242, 'ranked');
  const casual = planPicks(s).steps.length;
  s.mode = 'ranked';
  const p = planPicks(s);
  check('a Ranked run gets no picks (and the Casual twin of it does)', p.steps.length === 0 && p.spent === 0 && casual > 0 && JSON.stringify(p.run) === JSON.stringify(s));
}

if (fails) {
  console.error(`\n${fails} day-size check(s) failed`);
  process.exit(1);
}
console.log('\nday-size checks passed');
