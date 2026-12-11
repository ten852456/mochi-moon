// "Play again" and the nearest goal (src/web/features/run-end/replay.ts): what the button does for the last hero and
// mode, and which one goal the run-end screen shows. Part of npm test. Pure functions, no server.
import { setLangValue as setLang } from '../src/shared/i18n';
import * as RK from '../src/shared/rank';
import { nearestGoal, replayPlan, type GoalInput, type ReplayInput } from '../src/web/features/run-end/replay';

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};
const THAI = /[฀-๿]/;

// ---------- play again ----------
const base: ReplayInput = { hero: 'witch', heroName: 'Witch', mode: 'casual', chain: false, casualOk: true, noTicket: false, rankedOffer: null };
for (const lang of ['en', 'th'] as const) {
  setLang(lang);
  const en = lang === 'en';
  let p = replayPlan(base);
  check(`${lang}: Casual, hero playable: the same hero starts at once, free`, p.go === 'start' && p.mode === 'casual' && p.same && p.label.includes('Witch') && (en ? /Casual · free/.test(p.note) : THAI.test(p.note)), p);
  p = replayPlan({ ...base, casualOk: false });
  check(`${lang}: Casual, hero gone (trial over): the hero pick opens and the button says why`, p.go === 'pick' && p.mode === 'casual' && !p.same && p.note.includes('Witch') && (en ? /choose a hero/.test(p.label) : THAI.test(p.label)), p);
  p = replayPlan({ ...base, mode: 'ranked', rankedOffer: ['knight', 'witch', 'sage'] });
  check(`${lang}: Ranked, the offer deals the hero again: starts at once and names the ticket`, p.go === 'start' && p.mode === 'ranked' && p.same && (en ? /uses 1 ticket/.test(p.note) : /ตั๋ว 1 ใบ/.test(p.note)), p);
  p = replayPlan({ ...base, mode: 'ranked', rankedOffer: ['knight', 'duelist', 'sage'] });
  check(`${lang}: Ranked, another offer: the Ranked hero pick, the ticket still named`, p.go === 'pick' && p.mode === 'ranked' && !p.same && (en ? /uses 1 ticket/.test(p.note) : /ตั๋ว 1 ใบ/.test(p.note)), p);
  p = replayPlan({ ...base, mode: 'ranked', rankedOffer: null });
  check(`${lang}: Ranked, offer not here yet: the Ranked hero pick (no start without the server's offer)`, p.go === 'pick' && p.mode === 'ranked' && (en ? /uses 1 ticket/.test(p.note) : /ตั๋ว 1 ใบ/.test(p.note)), p);
  p = replayPlan({ ...base, mode: 'ranked', noTicket: true, rankedOffer: ['witch'] });
  check(`${lang}: Ranked, no ticket: a Casual run with the same hero, said on the button, nothing spent`, p.go === 'start' && p.mode === 'casual' && !p.same && (en ? /\(Casual\)/.test(p.label) && /no Ranked ticket/.test(p.note) : /ทั่วไป/.test(p.label) && /ไม่มีตั๋ว/.test(p.note)), p);
  p = replayPlan({ ...base, mode: 'ranked', noTicket: true, casualOk: false });
  check(`${lang}: Ranked, no ticket, hero not playable in Casual: the Casual hero pick`, p.go === 'pick' && p.mode === 'casual' && !p.same, p);
  p = replayPlan({ ...base, chain: true });
  check(`${lang}: on chain the program deals the heroes: always the hero pick`, p.go === 'pick' && !p.same, p);
  p = replayPlan({ ...base, chain: true, rules: 'sprint' });
  check(`${lang}: on chain a Sprint is played again as a Sprint (its hero pick)`, p.go === 'pick' && p.rules === 'sprint', p);
  p = replayPlan({ ...base, chain: true, mode: 'ranked', rules: 'sprint' });
  check(`${lang}: on chain Ranked again is Classic`, p.rules === 'classic', p);
  for (const q of [base, { ...base, casualOk: false }, { ...base, mode: 'ranked' as const }, { ...base, mode: 'ranked' as const, noTicket: true }])
    check(`${lang}: a label and a note, in the language (${q.mode}${q.casualOk ? '' : ', hero gone'}${q.noTicket ? ', no ticket' : ''})`, !!replayPlan(q).label && !!replayPlan(q).note && (en ? !THAI.test(replayPlan(q).label + replayPlan(q).note) : THAI.test(replayPlan(q).label)));
}
// a ticket is only ever spent by a plan whose mode is Ranked, and every such plan says so
{
  setLang('en');
  const all: ReplayInput[] = [];
  for (const mode of ['casual', 'ranked'] as const) for (const casualOk of [true, false]) for (const noTicket of [true, false]) for (const rankedOffer of [null, ['witch'], ['knight']]) all.push({ ...base, mode, casualOk, noTicket, rankedOffer });
  check('every Ranked plan names the ticket; no Ranked plan without a ticket', all.every((i) => { const p = replayPlan(i); return p.mode !== 'ranked' || (/uses 1 ticket/.test(p.note) && !i.noTicket && i.mode === 'ranked'); }));
  check('`same` only when the run starts at once in the last mode', all.every((i) => { const p = replayPlan(i); return !p.same || (p.go === 'start' && p.mode === i.mode); }));
}

// ---------- the nearest goal ----------
const g: GoalInput = {
  heroName: 'Witch', won: false, wins: 4, losses: 5, winTarget: 10, crowned: false, flawless: false, bestWins: 4,
  moonPts: null, seals: 1, sealWins: 3, line: null, team: null, towerBest: null,
};
setLang('en');
check('a lost run with 4 wins: the crown, the whole target and how short this run fell (wins do not carry over)', nearestGoal(g)?.kind === 'crown' && /^The moon crown for Witch: 10 wins in one run \(this run: 4, 6 short\)$/.test(nearestGoal(g)!.text), nearestGoal(g));
check('no per-run goal reads as if the wins of this run carried over ("n more wins")', [g, { ...g, wins: 2, bestWins: 2, seals: 0 }, { ...g, wins: 5, crowned: true, bestWins: 7 }].every((x) => !/more win/.test(nearestGoal(x)!.text)));
check('no wins at all and nothing else known: no goal (nothing in reach)', nearestGoal({ ...g, wins: 0, bestWins: 0 }) === null);
check('2 wins and no Seal yet: the first Seal (1 short of 3 in one run) beats the crown (8 short)', nearestGoal({ ...g, wins: 2, bestWins: 2, seals: 0 })?.kind === 'seal' && /^Your first Seal: win 3 fights in one run \(this run: 2, 1 short\)$/.test(nearestGoal({ ...g, wins: 2, bestWins: 2, seals: 0 })!.text), nearestGoal({ ...g, wins: 2, bestWins: 2, seals: 0 }));
check('the store not loaded: no Seal goal', nearestGoal({ ...g, wins: 2, bestWins: 2, seals: null })?.kind === 'crown');
check('under your best, hero already crowned: beat your best', nearestGoal({ ...g, wins: 5, crowned: true, bestWins: 7 })?.kind === 'best' && /^Beat your best of 7 wins in one run \(this run: 5\)$/.test(nearestGoal({ ...g, wins: 5, crowned: true, bestWins: 7 })!.text));
check('a crown with 2 losses, never flawless: the flawless crown', nearestGoal({ ...g, won: true, wins: 10, losses: 2, crowned: true, bestWins: 10 })?.kind === 'flawless');
check('a flawless crown, all done: no goal', nearestGoal({ ...g, won: true, wins: 10, losses: 0, crowned: true, flawless: true, bestWins: 10 }) === null);
{
  const m = nearestGoal({ ...g, moonPts: 560 })!;
  check('Ranked at 560 points: 40 to Half Moon I and its title (nearer than the crown)', m.kind === 'moon' && /40 more Moon Points to Half Moon I · title «Moonlight Seeker»/.test(m.text) && Math.abs(m.done - 0.8) < 1e-9, m);
  const s = nearestGoal({ ...g, moonPts: 150 })!;
  check('at 150 points: 50 to Crescent II, no title for a step', s.kind === 'moon' && /50 more Moon Points to Crescent II$/.test(s.text), s);
  check('Blood Moon has no next step: no Moon goal', nearestGoal({ ...g, moonPts: RK.TIER_BY_ID.blood.at + 10, crowned: true, bestWins: 4 }) === null);
  check('0 points (a whole step to go) is not a goal in reach', nearestGoal({ ...g, moonPts: 0, crowned: true })?.kind !== 'moon');
}
check('Tower team 2/3 beats a crown 6 wins away', nearestGoal({ ...g, team: 2 })?.kind === 'team' && /Tower team 2\/3: finish a run with 1 more of your heroes/.test(nearestGoal({ ...g, team: 2 })!.text));
check('line rank 27/30: 3 more unlocks C Seals', nearestGoal({ ...g, line: { name: 'Shield', rank: 27, need: 30 } })?.kind === 'line' && /Shield line rank 27\/30: 3 more unlocks C Seals/.test(nearestGoal({ ...g, line: { name: 'Shield', rank: 27, need: 30 } })!.text));
check('line rank at 30: no line goal', nearestGoal({ ...g, line: { name: 'Shield', rank: 30, need: 30 } })?.kind === 'crown');
{
  const t = nearestGoal({ ...g, crowned: true, team: 3, towerBest: 4 })!;
  check('Tower best floor 4: 1 floor to the floor-5 title', t.kind === 'tower' && /1 more floor to floor 5 · title «Slime Slayer»/.test(t.text), t);
  check('the Tower goal needs a team of 3 and a climb behind it', nearestGoal({ ...g, crowned: true, team: 2, towerBest: 4 })?.kind === 'team' && nearestGoal({ ...g, crowned: true, team: 3, towerBest: 0 }) === null);
  check('past the last Tower title: no Tower goal', nearestGoal({ ...g, crowned: true, team: 3, towerBest: 20 }) === null);
}
check('the bar is the share already done (0..1)', [g, { ...g, wins: 9 }, { ...g, moonPts: 599 }].every((x) => { const d = nearestGoal(x)!.done; return d > 0 && d < 1; }));
setLang('th');
check('Thai texts', [g, { ...g, wins: 2, bestWins: 2, seals: 0 }, { ...g, moonPts: 560 }, { ...g, team: 2 }, { ...g, line: { name: 'โล่', rank: 27, need: 30 } }, { ...g, crowned: true, team: 3, towerBest: 4 }, { ...g, wins: 5, crowned: true, bestWins: 7 }, { ...g, won: true, wins: 10, losses: 2, crowned: true }].every((x) => THAI.test(nearestGoal(x)!.text)));

console.log(fails ? `\n${fails} check(s) failed` : '\nreplay-check: all passed');
process.exit(fails ? 1 : 0);
