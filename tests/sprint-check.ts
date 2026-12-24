// Run rules (sim v23, src/sim/rules.ts): Classic is untouched, Moon Sprint plays by its own table, the server keeps
// the two apart, and a minute of Sprint never pays more than a minute of Classic. Part of npm test; the server part
// runs on an empty temporary store through the real handlers.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOT_TIERS, aiBuild, botDay, botRules, randomAiBuild } from '../src/sim/bot';
import { SIM_CARRY, SIM_VERSION, simCarries, simulate } from '../src/sim/combat';
import { HEROES, HEROES_BY_ID, ultLevel, ultProgressText } from '../src/sim/heroes';
import { RELIC_DAYS, relicsAllowed, rollRelicOffer } from '../src/sim/relics';
import { Rng, hashSeed } from '../src/sim/rng';
import * as R from '../src/sim/run';
import { RULES, rulesOf, type RulesId } from '../src/sim/rules';
import { SKILL_LIST } from '../src/sim/skills';
import type { Build } from '../src/sim/types';
import { RUN_CARRY, runCarries } from '../src/shared/runVersion';
import { DAY_MINUTES, FLAWLESS_BONUS, SPRINT_FLAWLESS_BONUS, SPRINT_SEAL_MAX_LOSSES, SPRINT_STARDUST_BY_WINS, STARDUST_BY_WINS, lineRankFor, runStardust, sealWinsFor } from '../src/shared/rewards';
import { EVENT_PROPS } from '../src/shared/events';

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${ok ? '' : JSON.stringify(info)}`);
};

// ---------- Classic is byte for byte what it was ----------
// Whole bot runs (every run state before and after each shop, each build, each fight with all its events) hashed per
// hero. The numbers below were printed by this same code on main at sim v22 / run v14, before run rules existed
// (commit a86cbe4); the version stamps `v` are left out of the hash, they are the only thing that moved.
const GOLDEN: Record<string, number> = {
  assassin: 1681147076, duelist: 2230329565, knight: 1761552744, berserker: 2723193867, pyro: 3888959708,
  thornguard: 3877911328, witch: 888681393, chrono: 3602059711, luckycat: 203023135, sage: 1667538645,
};
const fnv = (h: number, s: string) => {
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
};
const strip = (x: object) => JSON.stringify({ ...x, v: 0 });
function classicDigest(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const h of HEROES) {
    let d = 2166136261;
    for (let r = 0; r < 3; r++) {
      const tier = BOT_TIERS[r % BOT_TIERS.length];
      const s = R.newRun(h.id, hashSeed('golden', h.id, r), `g-${r}`);
      const rules = botRules([h.line], tier);
      for (let guard = 0; guard < 40; guard++) {
        if (s.phase === 'lastchance') R.chooseLastChance(s, (['awaken', 'supply', 'mark'] as const)[r % 3]);
        if (s.phase === 'mark') R.applyMark(s, 0);
        if (s.phase !== 'shop' && s.phase !== 'relic') break;
        d = fnv(d, strip(s));
        botDay(s, rules);
        d = fnv(d, strip(s));
        const me = R.toBuild(s);
        const opp = randomAiBuild(s.day, hashSeed('golden-opp', h.id, r, s.day), BOT_TIERS[(r + s.day) % BOT_TIERS.length]);
        d = fnv(d, JSON.stringify(me) + JSON.stringify(opp));
        const f = simulate(me, opp, hashSeed('golden-f', h.id, r, s.day), s.day);
        d = fnv(d, strip(f));
        R.recordResult(s, f.winner === 0, { opp: 'bot', ai: true }, f.winner === -1);
      }
      d = fnv(d, strip(s));
    }
    out[h.id] = d;
  }
  return out;
}
const digest = classicDigest();
check('Classic runs and fights are byte for byte what they were at sim v22 (10 heroes, whole bot runs, every fight event)', JSON.stringify(digest) === JSON.stringify(GOLDEN), digest);
const c0 = R.newRun('knight', 7, 'c');
check('a Classic run and its build carry no rules mark (the saved shape is the old one)', !('rules' in c0) && !('rules' in R.toBuild(c0)) && c0.hp === 16 && c0.gold === 7 && c0.phase === 'shop');
check("newRun(…, 'classic') is the same run as newRun(…)", JSON.stringify(R.newRun('knight', 7, 'c', undefined, 'classic')) === JSON.stringify(c0));
check('the constants pages read are still Classic: 10 wins, 16 HP, 7 gold, relic days 2/4/6, Lv3 day 4, stars day 7, late day 9',
  R.WIN_TARGET === 10 && R.START_HP === 16 && R.DAY1_GOLD === 7 && RELIC_DAYS.join() === '2,4,6' && R.LV3_DAY === 4 && R.STAR_DAY === 7 && R.LATE_DAY === 9);
check('versions: sim v23, run v15; a v14 save goes on as the Classic run it is; v22 builds and replays stay',
  SIM_VERSION === 23 && R.RUN_VERSION === 15 && RUN_CARRY.includes(14) && runCarries(14) && runCarries(15) && !runCarries(13) && SIM_CARRY.includes(22) && simCarries(22) && simCarries(23) && !simCarries(21));

// ---------- Sprint rules ----------
const S = RULES.sprint;
check('the Sprint table: 5 wins, 8 HP, 9 gold on day 1, relic days 1/3/5, Lv3 day 3, stars day 4, late day 5, ult Lv2 with 1 Lv3',
  S.winTarget === 5 && S.startHp === 8 && S.day1Gold === 9 && S.relicDays.join() === '1,3,5' && S.lv3Day === 3 && S.starDay === 4 && S.lateDay === 5 && S.ultLv2Lv3 === 1 && RULES.classic.ultLv2Lv3 === 3);
const s0 = R.newRun('knight', 7, 's', undefined, 'sprint');
check('a Sprint run starts with 8 HP, 9 gold and a relic offer on day 1, and carries the mark', s0.rules === 'sprint' && s0.hp === 8 && s0.gold === 9 && s0.phase === 'relic' && s0.relicOffer?.length === 3 && R.winTargetOf(s0) === 5 && R.startHpOf(s0) === 8 && R.winTargetOf(c0) === 10);
check('the same seed gives the same day-1 shop in both (only the rules differ)', JSON.stringify(s0.shop) === JSON.stringify(c0.shop));
check('its build carries the mark', R.toBuild(s0).rules === 'sprint' && rulesOf(R.toBuild(s0)).id === 'sprint' && rulesOf(R.toBuild(c0)).id === 'classic' && rulesOf(undefined).id === 'classic' && rulesOf({ rules: 'x' }).id === 'classic');
check('everything else is shared: income after day 1 is the same, only day 1 differs (9 against 7)',
  [2, 3, 4, 5, 6].every((d) => JSON.stringify(R.incomeFor(d, 0, 'knight', S)) === JSON.stringify(R.incomeFor(d, 0, 'knight'))) && R.incomeFor(1, 0, 'knight', S).base === 9 && R.incomeFor(1, 0).base === 7);
check('Lv3 from day 3, stars from day 4 (Classic: 4 and 7)', R.canUpgrade('a', 3, S) && !R.canUpgrade('a', 2, S) && !R.canUpgrade('a', 3) && R.canStar({ id: 'strike', v: 'a1' }, 4, S) && !R.canStar({ id: 'strike', v: 'a1' }, 3, S) && !R.canStar({ id: 'strike', v: 'a1' }, 6));
check('relics by day: one per relic day reached (Sprint 1/3/5, Classic 2/4/6)', [1, 2, 3, 5].map((d) => relicsAllowed(d, S)).join() === '1,1,2,3' && [1, 2, 3, 6].map((d) => relicsAllowed(d)).join() === '0,1,1,3');
check('the lone wolf relic waits for the second relic day (Sprint day 3, Classic day 4)',
  !Array.from({ length: 300 }, (_, i) => rollRelicOffer(i, 'knight', 1, [], [], 0, undefined, S)).flat().includes('lonewolf') && Array.from({ length: 300 }, (_, i) => rollRelicOffer(i, 'knight', 3, [], [], 0, undefined, S)).flat().includes('lonewolf'));
{
  const s = R.newRun('knight', 11, 'w', undefined, 'sprint');
  R.pickRelic(s, -1);
  for (let i = 0; i < 4; i++) {
    R.recordResult(s, true, { opp: 'x', ai: true });
    if (s.phase === 'relic') R.pickRelic(s, -1);
  }
  const at4 = s.phase;
  R.recordResult(s, true, { opp: 'x', ai: true });
  check('a Sprint is won at 5 wins', at4 !== 'won' && s.phase === 'won' && s.wins === 5, { at4, phase: s.phase });
  const d = R.newRun('knight', 11, 'l', undefined, 'sprint');
  let days = 0;
  while (d.phase === 'shop' || d.phase === 'relic') {
    if (d.phase === 'relic') R.pickRelic(d, -1);
    R.recordResult(d, false, { opp: 'x', ai: true });
    days++;
  }
  check('8 HP: losses of 1, 1, 2, 2, 3 reach the last chance on day 5', days === 5 && d.phase === 'lastchance' && d.ghost && d.hp === 1, { days, phase: d.phase });
}
{
  // the ult: 4 line pieces and ONE of them at Lv3 is Lv2 in a Sprint build, Lv1 in the same build without the mark
  const hero = HEROES_BY_ID.knight;
  const line = SKILL_LIST.filter((k) => k.line === hero.line && (!k.hero || k.hero === hero.id)).slice(0, 4).map((k) => k.id);
  const skills = line.map((id, i) => ({ id, v: i === 0 ? 'a1' : '' }));
  const classic: Build = { hero: hero.id, skills };
  const sprint: Build = { hero: hero.id, skills, rules: 'sprint' };
  check('ult Lv2: a Sprint build needs 1 line skill at Lv3, a Classic build 3', line.length === 4 && ultLevel(sprint) === 2 && ultLevel(classic) === 1 && ultLevel({ ...classic, skills: line.map((id) => ({ id, v: 'a1' })) }) === 2);
  const three = skills.slice(0, 3).map((k) => ({ ...k, v: '' }));
  check("the ult progress text says the build's own need", ultProgressText({ hero: hero.id, skills: three, rules: 'sprint' }, false).includes('1 at Lv3') && ultProgressText({ hero: hero.id, skills: three }, false).includes('3 at Lv3'));
  const opp = aiBuild('pyro', 6, ['burn'], 5);
  const a = simulate(sprint, opp, 99, 6);
  const b = simulate(classic, opp, 99, 6);
  check("combat reads the build's rules: the two builds enter the fight with different ult levels", a.sides![0].ultLv === 2 && b.sides![0].ultLv === 1);
  check('each side fights by its own rules (a Sprint build against a Classic one)', simulate(classic, sprint, 5, 6).sides!.map((x) => x.ultLv).join() === '1,2');
  check('the fight is deterministic for a Sprint build too', JSON.stringify(simulate(sprint, opp, 99, 6)) === JSON.stringify(a));
}

// ---------- rewards: a minute of Sprint never pays more than a minute of Classic ----------
// A run day is one shop and one fight (about DAY_MINUTES minutes either way), so "per minute" is "per day played".
// The same bots play both rules (a tier mix, each against a same-day pool of bots of its own rules).
function botRuns(rules: RulesId, perHero: number) {
  const MAX = 25;
  const pool: Build[][] = [];
  for (let d = 1; d <= MAX; d++) pool[d] = Array.from({ length: 12 }, (_, i) => aiBuild(HEROES[i % HEROES.length].id, d, [HEROES[i % HEROES.length].line], hashSeed('rw-pool', d, i), BOT_TIERS[i % 3], undefined, rules));
  const t = { runs: 0, days: 0, dust: 0, rank: 0, seals: 0 };
  for (const h of HEROES) for (let r = 0; r < perHero; r++) {
    const s = R.newRun(h.id, hashSeed('rw', h.id, r), 'rw', undefined, rules);
    const rng = new Rng(hashSeed('rw-opp', h.id, r));
    const bot = botRules([h.line], BOT_TIERS[(r + h.id.length) % 3]);
    while (s.day <= MAX) {
      if (s.phase === 'lastchance') R.chooseLastChance(s, (['awaken', 'supply', 'mark'] as const)[r % 3]);
      if (s.phase === 'mark') R.applyMark(s, 0);
      if (s.phase !== 'shop' && s.phase !== 'relic') break;
      botDay(s, bot);
      const f = simulate(R.toBuild(s), rng.pick(pool[Math.min(s.day, MAX)]), rng.int(2 ** 31), s.day);
      R.recordResult(s, f.winner === 0, { opp: 'bot', ai: true }, f.winner === -1);
    }
    t.runs++;
    t.days += s.log.length;
    t.dust += runStardust(rules, s.wins, s.losses).stardust;
    t.rank += lineRankFor(rules, s.wins);
    t.seals += sealWinsFor(rules, s.wins, s.losses) >= 3 ? 1 : 0;
  }
  return { days: t.days / t.runs, dust: t.dust / t.days, rank: t.rank / t.days, seals: t.seals / t.days };
}
// 80 runs a hero (800 a rules), so that no check here is decided by the sample: at 12 a hero the stardust of the
// halved table with a flawless bonus was within 1% of Classic's, at 40 the Seals were (1.003; 0.92-0.94 at 12, 80, 120)
const cl = botRuns('classic', 80);
const sp = botRuns('sprint', 80);
const f3 = (x: number) => x.toFixed(3);
console.log(`  bots, per day played (a day ≈ ${DAY_MINUTES} min): Classic ${cl.days.toFixed(1)} days a run · stardust ${f3(cl.dust)} · line rank ${f3(cl.rank)} · Seals ${f3(cl.seals)}`);
console.log(`                                           Sprint  ${sp.days.toFixed(1)} days a run · stardust ${f3(sp.dust)} · line rank ${f3(sp.rank)} · Seals ${f3(sp.seals)}`);
check('a Sprint is the shorter run (about 7 days against about 13)', sp.days < cl.days * 0.7 && sp.days > 5 && sp.days < 9, { sp: sp.days, cl: cl.days });
check('stardust per minute: Sprint is not above Classic', sp.dust <= cl.dust, { sp: sp.dust, cl: cl.dust });
check('line rank per minute: Sprint is not above Classic', sp.rank <= cl.rank, { sp: sp.rank, cl: cl.rank });
check('Seals per minute: Sprint is not above Classic', sp.seals <= cl.seals, { sp: sp.seals, cl: cl.seals });
check('the best possible run: 5 wins in 5 days pay less a day than 10 wins in 10', (SPRINT_STARDUST_BY_WINS[5] + SPRINT_FLAWLESS_BONUS) / 5 <= (STARDUST_BY_WINS[10] + FLAWLESS_BONUS) / 10);
check('the worst run: 0 wins (6 days in a Sprint, 9 in Classic) pay less a day too', SPRINT_STARDUST_BY_WINS[0] / 6 <= STARDUST_BY_WINS[0] / 9);
check('win for win a Sprint never pays more than Classic pays for twice the wins', SPRINT_STARDUST_BY_WINS.every((x, w) => x <= STARDUST_BY_WINS[2 * w]));
check('the Sprint table is half of Classic at the same progress, rounded up: 3 / 8 / 18 / 33 / 50 / 80; no flawless bonus', SPRINT_STARDUST_BY_WINS.join() === '3,8,18,33,50,80' && SPRINT_STARDUST_BY_WINS.every((x, w) => x === Math.ceil(STARDUST_BY_WINS[2 * w] / 2)) && SPRINT_FLAWLESS_BONUS === 0 && runStardust('sprint', 5, 0).stardust === 80);
check('the tables: Sprint 6 entries (0–5 wins), rising; flawless only for a clear with no loss',
  SPRINT_STARDUST_BY_WINS.length === 6 && SPRINT_STARDUST_BY_WINS.every((x, i, a) => i === 0 || x > a[i - 1]) && runStardust('sprint', 5, 0).stardust === SPRINT_STARDUST_BY_WINS[5] + SPRINT_FLAWLESS_BONUS && runStardust('sprint', 5, 1).flawless === 0 && runStardust('sprint', 4, 0).flawless === 0 && runStardust('sprint', 9, 0).base === SPRINT_STARDUST_BY_WINS[5]);
check('Classic rewards are what they were', runStardust('classic', 10, 0).stardust === 230 && runStardust('classic', 3, 5).stardust === 25 && lineRankFor('classic', 10) === 3 && lineRankFor('classic', 5) === 2 && lineRankFor('classic', 4) === 1 && sealWinsFor('classic', 4, 9) === 4);
check(`Sprint: 1 line rank a run; a Seal (D) only for a clear with ${SPRINT_SEAL_MAX_LOSSES} losses or fewer`,
  lineRankFor('sprint', 5) === 1 && lineRankFor('sprint', 0) === 1 && sealWinsFor('sprint', 5, 2) === 3 && sealWinsFor('sprint', 5, 3) === 0 && sealWinsFor('sprint', 4, 0) === 0);
check('the usage events may carry the rules', (EVENT_PROPS as readonly string[]).includes('rules'));

// ---------- the server ----------
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'sprint-check-'));
const { handleFight, handleScout } = await import('../src/server/routes/fight');
const { handleFinish } = await import('../src/server/routes/meta');
const { handleSprintStart } = await import('../src/server/routes/sprint');
const { handleRankedOffer } = await import('../src/server/routes/ranked');
const U = await import('../src/server/routes/duel');
const V = await import('../src/server/game/validate');
const { candidates } = await import('../src/server/game/match');
const { db } = await import('../src/server/store');
const { stardustMult } = await import('../src/sim/farm');
let ipN = 0;
const ip = () => `10.9.${(ipN >> 8) & 255}.${ipN++ & 255}`;
// biome-ignore lint/suspicious/noExplicitAny: the handlers answer loose JSON, read here field by field
type J = Record<string, any>;

/** a bot plays one whole run through the real handlers, like the browser does (the server's relic offers, in order) */
function playRun(playerId: string, runId: string, hero: string, rules: RulesId, opts: { stopAfter?: number; tier?: 'easy' | 'normal' | 'hard' } = {}) {
  const s = R.newRun(hero, hashSeed('srv', runId), runId, undefined, rules);
  if (rules === 'sprint') {
    const j = handleSprintStart({ playerId, hero }, ip()).json as J;
    R.setRelicOffer(s, j.relics, j.re);
  }
  const bot = botRules([HEROES_BY_ID[hero].line], opts.tier ?? 'hard');
  const answers: J[] = [];
  let guard = 0;
  while (s.phase !== 'won' && s.phase !== 'dead' && guard++ < 40) {
    if (s.phase === 'lastchance') { R.chooseLastChance(s, 'supply'); continue; }
    if (s.phase === 'mark') { R.applyMark(s, 0); continue; }
    botDay(s, bot);
    const res = handleFight({ runId, playerId, name: 'Bot', day: s.day, rating: s.rating, build: R.toBuild(s), rv: R.RUN_VERSION, ...(s.day === 1 ? { mode: 'casual', seed: s.seed, ...(rules === 'sprint' ? { rules } : {}) } : {}) }, ip());
    const j = res.json as J;
    if (res.status !== 200) return { s, answers, error: `${res.status} ${j.error} (day ${s.day})` };
    answers.push(j);
    s.rating = j.rating;
    s.online = true;
    if (Array.isArray(j.nextRelics)) s.relicNext = { day: s.day + 1, ids: j.nextRelics, ...(Array.isArray(j.nextRelicsRe) ? { re: j.nextRelicsRe } : {}) };
    R.recordResult(s, j.won, { opp: j.opponent.name, ai: j.opponent.ai, fightId: j.fightId }, j.result.winner === -1);
    if (opts.stopAfter && answers.length >= opts.stopAfter) break;
  }
  return { s, answers, error: '' };
}
const finish = (playerId: string, s: R.RunState) => handleFinish({ runId: s.id, playerId, name: 'Bot', hero: s.hero, wins: s.wins, losses: s.losses, day: s.log.length, build: R.toBuild(s) });

// a Classic run first: its saved builds are the Classic pool
const pc = playRun('sp-classic-1', 'sp-run-c1', 'knight', 'classic');
check('a Classic run plays through the server as before', !pc.error && (pc.s.phase === 'won' || pc.s.phase === 'dead') && !db.tracks['sp-run-c1'].rules && pc.answers.every((a) => a.rules === undefined), pc.error);
const ps = playRun('sp-sprint-1', 'sp-run-s1', 'knight', 'sprint');
check("a Sprint run plays through the server: every day's build passes validation and the spend ledger", !ps.error && (ps.s.phase === 'won' || ps.s.phase === 'dead'), ps.error);
check('the server recorded the rules on day 1 and says so in every answer', db.tracks['sp-run-s1'].rules === 'sprint' && db.tracks['sp-run-s1'].mode === 'casual' && ps.answers.every((a) => a.rules === 'sprint' && a.mode === 'casual'));
check('the server ends the run by Sprint rules (5 wins, or 8 HP and the last chance)', db.tracks['sp-run-s1'].over === true && ps.s.wins <= 5 && (ps.s.wins === 5 || ps.s.phase === 'dead'), { wins: ps.s.wins, phase: ps.s.phase });
check('the day-1 relic the server dealt was accepted, and the seed is used up', (db.tracks['sp-run-s1'].build?.relics?.length ?? 0) >= 1 && !Object.hasOwn(db.sprintStarts, 'sp-sprint-1'));
check('every saved Sprint build carries the mark; no Classic one does',
  db.snapshots.filter((x) => x.runId === 'sp-run-s1').length === ps.answers.length && db.snapshots.every((x) => (x.runId === 'sp-run-s1') === (x.build.rules === 'sprint')));
check('a Sprint run only met Sprint builds or a Sprint AI', ps.answers.every((a) => a.opponent.build.rules === 'sprint'), ps.answers.map((a) => a.opponent.build.rules));
check('a Classic run only met Classic builds', pc.answers.every((a) => a.opponent.build.rules === undefined));
// more runs of both kinds: now each pool has other players' builds in it
const more = [playRun('sp-sprint-2', 'sp-run-s2', 'pyro', 'sprint', { tier: 'normal' }), playRun('sp-classic-2', 'sp-run-c2', 'pyro', 'classic', { tier: 'normal' }), playRun('sp-sprint-3', 'sp-run-s3', 'knight', 'sprint'), playRun('sp-classic-3', 'sp-run-c3', 'knight', 'classic', { tier: 'normal' })];
check('more runs of both kinds play through', more.every((m) => !m.error), more.map((m) => m.error));
const metPlayers = (m: ReturnType<typeof playRun>) => m.answers.filter((a) => !a.opponent.ai);
check("with both pools filled: Sprint runs met players' Sprint builds only, Classic runs Classic builds only",
  metPlayers(more[0]).length + metPlayers(more[2]).length > 0 && metPlayers(more[1]).length + metPlayers(more[3]).length > 0 &&
  [more[0], more[2]].every((m) => m.answers.every((a) => a.opponent.build.rules === 'sprint')) && [more[1], more[3]].every((m) => m.answers.every((a) => a.opponent.build.rules === undefined)));
for (const day of [1, 2, 3]) {
  const q = { day, rating: 1000, runId: 'nobody', playerId: 'nobody' };
  const cPool = candidates({ ...q }).pool;
  const sPool = candidates({ ...q, rules: 'sprint' }).pool;
  check(`day ${day}: the two pools are apart (Classic ${cPool.length} builds, Sprint ${sPool.length})`, cPool.length > 0 && sPool.length > 0 && cPool.every((x) => !x.build.rules) && sPool.every((x) => x.build.rules === 'sprint'));
}
check('scout counts the pool of the asked rules',
  (handleScout(new URLSearchParams({ day: '1', rating: '1000', rules: 'sprint' })).json as J).total === candidates({ day: 1, rating: 1000, runId: '', rules: 'sprint' }).pool.length &&
  (handleScout(new URLSearchParams({ day: '1', rating: '1000' })).json as J).total === candidates({ day: 1, rating: 1000, runId: '' }).pool.length);

// refused starts
const day1 = (hero: string, rules?: RulesId) => {
  const s = R.newRun(hero, 5, 'x', undefined, rules);
  if (s.phase === 'relic') R.pickRelic(s, -1);
  botDay(s, botRules([HEROES_BY_ID[hero].line], 'easy'));
  return R.toBuild(s);
};
const offer = handleRankedOffer({ playerId: 'sp-ranked' }, ip()).json as J;
const state = () => JSON.stringify([db.tracks, db.snapshots.length, db.farms['sp-ranked'] ?? null, db.rankedOffers]);
const before = state();
const rr = handleFight({ runId: 'sp-run-r', playerId: 'sp-ranked', day: 1, build: day1(offer.heroes[0], 'sprint'), rv: R.RUN_VERSION, mode: 'ranked', seed: offer.seed, rules: 'sprint' }, ip());
check('Sprint + Ranked is refused (400, code sprint_casual_only) and nothing is spent or recorded', rr.status === 400 && (rr.json as J).code === 'sprint_casual_only' && state() === before, rr.json);
const rk = handleFight({ runId: 'sp-run-r2', playerId: 'sp-ranked', day: 1, build: day1(offer.heroes[0], 'sprint'), rv: R.RUN_VERSION, mode: 'ranked', seed: offer.seed }, ip());
check('a Ranked run cannot carry a Sprint build (the mark does not match the run)', rk.status === 400 && /rules/.test((rk.json as J).error) && state() === before, rk.json);
const rkOk = handleFight({ runId: 'sp-run-r3', playerId: 'sp-ranked', day: 1, build: day1(offer.heroes[0]), rv: R.RUN_VERSION, mode: 'ranked', seed: offer.seed }, ip());
check('the same Ranked start with a Classic build is taken, and plays Classic rules against Classic builds', rkOk.status === 200 && !db.tracks['sp-run-r3'].rules && (rkOk.json as J).mode === 'ranked' && (rkOk.json as J).opponent.build.rules === undefined && (rkOk.json as J).rules === undefined, rkOk.json);
check('a Classic Casual run cannot carry a Sprint build', handleFight({ runId: 'sp-run-x1', playerId: 'sp-x', day: 1, build: day1('knight', 'sprint'), rv: R.RUN_VERSION, mode: 'casual' }, ip()).status === 400);
check('a Sprint run cannot carry an unmarked build', handleFight({ runId: 'sp-run-x2', playerId: 'sp-x', day: 1, build: day1('knight'), rv: R.RUN_VERSION, mode: 'casual', rules: 'sprint' }, ip()).status === 400);
check('unknown rules are refused', handleFight({ runId: 'sp-run-x3', playerId: 'sp-x', day: 1, build: day1('knight'), rv: R.RUN_VERSION, mode: 'casual', rules: 'turbo' }, ip()).status === 400);
check('the guided first run cannot be a Sprint', handleFight({ runId: 'sp-run-x4', playerId: 'sp-newbie', day: 1, build: day1('knight', 'sprint'), rv: R.RUN_VERSION, mode: 'casual', rules: 'sprint', tutorial: true }, ip()).status === 400 && !Object.hasOwn(db.tutorials, 'sp-newbie') && !Object.hasOwn(db.tracks, 'sp-run-x4'));
{
  // the rules are the server's record: a run that started Classic stays Classic whatever later requests say
  const m = playRun('sp-switch', 'sp-run-sw', 'knight', 'classic', { stopAfter: 1 });
  if (m.s.phase === 'relic') R.pickRelic(m.s, -1);
  const b2 = { ...R.toBuild(m.s), rules: 'sprint' as const };
  const r2 = handleFight({ runId: 'sp-run-sw', playerId: 'sp-switch', day: 2, build: b2, rv: R.RUN_VERSION, rules: 'sprint' }, ip());
  check('a Classic run cannot turn into a Sprint on a later day', !m.error && r2.status === 400 && !db.tracks['sp-run-sw'].rules, r2.json);
  const r3 = handleFight({ runId: 'sp-run-sw', playerId: 'sp-switch', day: 2, build: R.toBuild(m.s), rv: R.RUN_VERSION, rules: 'sprint' }, ip());
  check('…and its day 2 with its own Classic build is taken as Classic', r3.status === 200 && (r3.json as J).rules === undefined && !db.tracks['sp-run-sw'].rules, r3.json);
}
{
  // a day-1 relic the server did not deal, and one with no deal at all
  const s = R.newRun('knight', 3, 'sp-run-f1', undefined, 'sprint');
  const dealt = handleSprintStart({ playerId: 'sp-forge', hero: 'knight' }, ip()).json as J;
  const again = handleSprintStart({ playerId: 'sp-forge', hero: 'knight' }, ip()).json as J;
  check('asking for the day-1 offer again returns the same offer (no re-roll by asking)', JSON.stringify(dealt) === JSON.stringify(again) && dealt.relics.length === 3 && dealt.re.length === 1);
  const all: string[] = [...dealt.relics, ...dealt.re.flat()];
  const other = ['whetstone', 'rot', 'gale', 'kindling', 'vitality', 'featherstep', 'piggybank'].find((x) => !all.includes(x))!;
  R.setRelicOffer(s, [other, ...dealt.relics.slice(0, 2)]);
  R.pickRelic(s, 0);
  botDay(s, botRules(['shield'], 'easy'));
  const forged = handleFight({ runId: s.id, playerId: 'sp-forge', day: 1, build: R.toBuild(s), rv: R.RUN_VERSION, mode: 'casual', rules: 'sprint' }, ip());
  check("a day-1 relic that was not in the server's offer is refused", forged.status === 400 && (forged.json as J).error === V.BAD_RELIC && Object.hasOwn(db.sprintStarts, 'sp-forge'), forged.json);
  const s2 = R.newRun('knight', 4, 'sp-run-f2', undefined, 'sprint');
  R.pickRelic(s2, 0);
  botDay(s2, botRules(['shield'], 'easy'));
  const noDeal = handleFight({ runId: s2.id, playerId: 'sp-nodeal', day: 1, build: R.toBuild(s2), rv: R.RUN_VERSION, mode: 'casual', rules: 'sprint' }, ip());
  check('a day-1 relic with no offer dealt (a locally rolled one) is refused', noDeal.status === 400 && (noDeal.json as J).error === V.BAD_RELIC, noDeal.json);
  const s3 = R.newRun('knight', 4, 'sp-run-f3', undefined, 'sprint');
  R.setRelicOffer(s3, []);
  const noOfferPhase = s3.phase;
  botDay(s3, botRules(['shield'], 'easy'));
  const noRelic = handleFight({ runId: s3.id, playerId: 'sp-nodeal', day: 1, build: R.toBuild(s3), rv: R.RUN_VERSION, mode: 'casual', rules: 'sprint' }, ip());
  check('a Sprint with no day-1 relic (the server could not be asked) starts fine', noOfferPhase === 'shop' && noRelic.status === 200 && db.tracks['sp-run-f3'].rules === 'sprint', noRelic.json);
  check('bad input to the Sprint start → 400', handleSprintStart({ playerId: 'a b', hero: 'knight' }, ip()).status === 400 && handleSprintStart({ playerId: 'ok', hero: 'nobody' }, ip()).status === 400 && handleSprintStart(null, ip()).status === 400 && handleSprintStart({ playerId: 'ok', hero: 'constructor' }, ip()).status === 400);
}
{
  // Sprint-only content in a Classic run: Lv3 on day 3, a relic on day 1
  const lv3: Build = { hero: 'knight', skills: [{ id: 'strike', v: 'a1' }] };
  check('Lv3 on day 3 passes Sprint validation and fails Classic', typeof V.validateBuild({ ...lv3, rules: 'sprint' }, 3, undefined, undefined, RULES.sprint) !== 'string' && typeof V.validateBuild(lv3, 3) === 'string');
  check('a relic on day 1 passes Sprint validation and fails Classic', typeof V.validateBuild({ hero: 'knight', skills: [], relics: ['whetstone'], rules: 'sprint' }, 1, undefined, undefined, RULES.sprint) !== 'string' && typeof V.validateBuild({ hero: 'knight', skills: [], relics: ['whetstone'] }, 1) === 'string');
  check('gold: day 1 allows 9 in a Sprint, 7 in Classic', V.goldCap(1, undefined, 'knight', RULES.sprint) === 9 && V.goldCap(1) === 7 && V.goldCap(3, undefined, 'knight', RULES.sprint) === V.goldCap(3, undefined, 'knight') + 2);
  check("the checked build is stamped by the server's rules, never by the client's field", (V.validateBuild({ ...lv3, rules: 'sprint' }, 3, undefined, undefined, RULES.sprint) as Build).rules === 'sprint' && !('rules' in (V.validateBuild({ hero: 'knight', skills: [] }, 1) as Build)));
}

// run end: the Sprint table, no Save, 1 line rank, the Seal rule
const fs = finish('sp-sprint-1', ps.s);
const jf = fs.json as J;
const wantDust = Math.round(runStardust('sprint', ps.s.wins, ps.s.losses).stardust * stardustMult('casual', 1));
check('a Sprint run end pays the Sprint table (times the Casual multiplier)', fs.status === 200 && jf.reward.stardust === wantDust && jf.reward.rules === 'sprint' && jf.reward.target === 5 && jf.run.rules === 'sprint' && db.runs.at(-1)!.rules === 'sprint', { got: jf.reward, wantDust });
check('a Sprint build is not kept as a Hero Book Save (it never reaches the Tower)', !db.vaults['sp-sprint-1'].saves.knight && !db.vaults['sp-sprint-1'].pending.knight && jf.reward.saved === undefined);
check('a Sprint adds 1 line rank', jf.reward.lineRank === 1, jf.reward);
check('the Seal follows the Sprint rule (a clear with 2 losses or fewer)', !!jf.reward.seal === (ps.s.wins === 5 && ps.s.losses <= 2), { seal: jf.reward.seal, wins: ps.s.wins, losses: ps.s.losses });
// owner 2026-12-24: the day's first Casual run with 3+ wins lays a 3-win egg, a Sprint too
check('a Sprint with 3+ wins lays the day\'s 3-win egg; no ticket, no 10-win count', (jf.reward.eggs ?? 0) === (ps.s.wins >= 3 ? 1 : 0) && (ps.s.wins < 3 || jf.reward.eggKinds.join() === '3') && !jf.reward.ticket && !db.players['sp-sprint-1'].tenWins && db.players['sp-sprint-1'].best === undefined);
const fc = finish('sp-classic-1', pc.s);
const jc = fc.json as J;
check('a Classic run end is as before: the Classic table, the Save kept', fc.status === 200 && jc.reward.stardust === Math.round(runStardust('classic', pc.s.wins, pc.s.losses).stardust * stardustMult('casual', 1)) && jc.reward.rules === 'classic' && jc.reward.target === 10 && jc.run.rules === undefined && !!db.vaults['sp-classic-1'].saves.knight && jc.reward.saved === true, jc.reward);
// refused when the claim's days do not match the record; a run that did last 6 days is paid for the wins the server saw
// (never 6), marked `capped`. The plain "refused" this check had on main failed whenever that knight's run lasted 6 days.
const over = handleFinish({ runId: 'sp-run-s3', playerId: 'sp-sprint-3', name: 'Bot', hero: 'knight', wins: 6, losses: 0, day: 6, build: R.toBuild(more[2].s) });
check('a claim of more wins than a Sprint has is refused, or paid by the fights on record', over.status !== 200 || ((over.json as J).reward.capped === true && (over.json as J).reward.wins === more[2].s.wins && more[2].s.wins <= 5), { status: over.status, reward: (over.json as J).reward });

// Moon Duel: a saved Sprint build duels by its own rules, against Sprint builds or a Sprint AI
{
  const mine = U.duelView('sp-sprint-2').builds as J[];
  check('my saved Sprint build is offered for the duel, marked', mine.length === 1 && mine[0].rules === 'sprint' && (U.duelView('sp-classic-2').builds as J[])[0].rules === undefined);
  const d = U.handleDuel({ playerId: 'sp-sprint-2', build: mine[0].id }, ip());
  const jd = d.json as J;
  check("a Sprint build's duel: both sides are Sprint builds", d.status === 200 && jd.fight.a.build.rules === 'sprint' && jd.fight.b.build.rules === 'sprint', jd.fight?.b);
  const dc = U.handleDuel({ playerId: 'sp-classic-2', build: (U.duelView('sp-classic-2').builds as J[])[0].id }, ip());
  check("a Classic build's duel: both sides are Classic builds", dc.status === 200 && (dc.json as J).fight.a.build.rules === undefined && (dc.json as J).fight.b.build.rules === undefined);
}

console.log(fails ? `\n✘ ${fails} check(s) failed` : '\n✔ run rules: Classic unchanged, Sprint applied, pools apart, rewards per minute hold');
process.exit(fails ? 1 : 0);
