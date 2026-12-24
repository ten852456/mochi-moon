// Tower rules (src/sim/tower.ts, towerFight.ts, monsters.ts; v2: docs/design/TOWER_MONSTERS.md). Part of npm test.
// The Arena side (simulate without a FightStart) is covered by determinism.ts and the Rust parity tests; this file
// checks that a FightStart changes nothing it should not, the 3-against-1 fight rules, and that a climb is deterministic.
import { simulate } from '../src/sim/combat';
import * as TW from '../src/sim/tower';
import * as TG from '../src/sim/towerGear';
import { ONE, P } from '../src/sim/fixed';
import { aiBuild } from '../src/sim/bot';
import type { Build, Line } from '../src/sim/types';
import { HEROES } from '../src/sim/heroes';
import { BOSS_OF, MONSTERS, MONSTERS_BY_ID, normalsFor } from '../src/sim/monsters';
import { STAGGER_TICKS, towerFight, type TowerFightIn, type TowerHeroIn } from '../src/sim/towerFight';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};

const hard = (hero: string, seed: number): Build => {
  const h = HEROES.find((x) => x.id === hero)!;
  const second = h.line === 'burn' ? 'poison' : 'burn';
  return aiBuild(hero, 9, [h.line, second as Line], seed, 'hard');
};

// ---------- FightStart ----------
{
  const a = hard('pyro', 1);
  const b = hard('knight', 2);
  const plain = simulate(a, b, 7, 9);
  const empty = simulate(a, b, 7, 9, { start: [{}, {}] });
  check('an empty FightStart fights exactly like the Arena', plain.winner === empty.winner && plain.ticks === empty.ticks && plain.events.length === empty.events.length && JSON.stringify(plain.stats) === JSON.stringify(empty.stats));
  check('a plain fight has no Tower fields', !('left' in plain));
  const half = simulate(a, b, 7, 9, { start: [{ hp: 100 }, {}] });
  check('start HP is used and reported', half.init.hp[0] === 100 && half.left!.hp.length === 2);
  const big = simulate(a, b, 7, 9, { start: [{ hpP: P(2) }, {}] });
  check('hpP raises max HP', big.maxHp[0] === 2 * plain.maxHp[0] || Math.abs(big.maxHp[0] - 2 * plain.maxHp[0]) <= 1, `${big.maxHp[0]} vs ${plain.maxHp[0]}`);
  const strong = simulate(a, b, 7, 9, { start: [{ atkP: P(3) }, {}] });
  const dealt = (r: ReturnType<typeof simulate>) => r.events.filter((e) => e.type === 'damage' && e.side === 1 && e.kind !== 'fatigue').reduce((n, e) => n + (e.type === 'damage' ? e.amount + e.blocked : 0), 0);
  check('atkP raises the damage dealt', dealt(strong) > dealt(plain));
  const stop = simulate(a, b, 7, 9, { start: [{}, {}], stopAt: [0, P(0.6)] });
  check('stopAt ends the fight at the share and names the side', stop.left!.stopped === 1 && stop.left!.hp[1] * ONE <= P(0.6) * stop.left!.maxHp[1] && stop.left!.hp[1] > 0);
  const burned = simulate(a, b, 7, 9, { start: [{}, { burns: [{ dps: 5, t: 30 }] }] });
  check('carried burn stacks tick on the target', burned.events.some((e) => e.type === 'damage' && e.side === 1 && e.kind === 'burn' && e.t <= 10));
  const frozen = simulate(a, b, 7, 9, { start: [{}, { frozen: 8 }] });
  check('a frozen start shows in the first snapshot', frozen.init.fx[1].fr === 8);
}

// ---------- Seals ----------
{
  check('every line has one Seal', Object.keys(TW.SEAL_DEFS).length === 10);
  const c7: TW.TowerSeal = { line: 'burn', grade: 'C', roll: 7, timing: 'early' };
  check('a C7 Seal works at its full value', TW.sealScale(c7, 12) === ONE);
  check('a roll scales the value', TW.sealScale({ ...c7, roll: 10 }, 12) > ONE && TW.sealScale({ ...c7, roll: 3 }, 12) < ONE);
  check('a D Seal is weaker than a C Seal', TW.sealScale({ ...c7, grade: 'D' }, 12) < ONE);
  check('an Early mutation works ×1.5 on F1-10 only', TW.sealScale({ ...c7, mutated: true }, 5) === P(1.5) && TW.sealScale({ ...c7, mutated: true }, 15) === ONE);
  check('a Late mutation works ×1.5 from F11', TW.sealScale({ ...c7, timing: 'late', mutated: true }, 11) === P(1.5) && TW.sealScale({ ...c7, timing: 'late', mutated: true }, 10) === ONE);
}

// ---------- Seal link (a Seal grows with its line's skills in the wearer's build) ----------
{
  const b = (hero: string, ids: string[]): Build => ({ hero, skills: ids.map((id) => ({ id, v: '' })) });
  const ice4 = b('witch', ['frost', 'icelance', 'glacier', 'frost', 'strike']);
  const ice2 = b('witch', ['frost', 'icelance', 'strike', 'jab']);
  const ice1 = b('witch', ['frost', 'strike', 'jab']);
  check('link counts every copy of the line', TW.lineSkills(ice4, 'ice') === 4 && TW.lineSkills(ice4, 'hit') === 1);
  check('link tiers: 0-1 skills none, 2-3 tier 1, 4+ tier 2', TW.sealLink(ice1, 'ice') === 0 && TW.sealLink(ice2, 'ice') === 1 && TW.sealLink(ice4, 'ice') === 2);
  check('link multipliers are ×1 / ×1.25 / ×1.5', TW.SEAL_LINK_P[0] === ONE && TW.SEAL_LINK_P[1] === P(1.25) && TW.SEAL_LINK_P[2] === P(1.5));
  // the climb hands the linked scale to the fight (a C7 Frost Seal on F1)
  const team = (w: Build, band: TW.Band = 'full') => {
    const t: TW.TowerTeam = {
      heroes: [{ build: hard('knight', 3) }, { build: w, seal: { line: 'ice', grade: 'C', roll: 7, timing: 'early' } }, { build: hard('pyro', 4) }],
      supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 },
    };
    return TW.climb(t, TW.floorsFor(1, 3), 99, { band, upTo: 1 }).floors[0].fight.seals?.[0]?.scale;
  };
  check('an unlinked Seal fights at its own scale', team(ice1) === ONE);
  check('a tier-1 link fights ×1.25', team(ice2) === P(1.25));
  check('a tier-2 link fights ×1.5', team(ice4) === P(1.5));
  check('Pure band still has no Seals', team(ice4, 'pure') === undefined);
  const chain: TW.TowerTeam = {
    heroes: [{ build: hard('knight', 3) }, { build: ice4, seal: { line: 'ice', grade: 'C', roll: 7, timing: 'early' } }, { build: hard('pyro', 4) }],
    supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 },
  };
  check('noLink (the chain game until its redeploy) fights unlinked', TW.climb(chain, TW.floorsFor(1, 3), 99, { band: 'full', upTo: 1, noLink: true }).floors[0].fight.seals?.[0]?.scale === ONE);
}


// ---------- monsters and floors ----------
{
  check('every boss floor has its monster', MONSTERS_BY_ID[BOSS_OF[5]].kind === 'mini' && MONSTERS_BY_ID[BOSS_OF[15]].kind === 'mini' && MONSTERS_BY_ID[BOSS_OF[10]].kind === 'grand' && MONSTERS_BY_ID[BOSS_OF[20]].kind === 'grand');
  check('every boss has 2 weak and 2 resisted lines, every normal monster 1 and 1', MONSTERS.every((m) => (m.kind === 'normal' ? m.weak.length === 1 && m.resist.length === 1 : m.weak.length === 2 && m.resist.length === 2) && !m.weak.some((l) => m.resist.includes(l))));
  check('every normal floor has a monster to draw', Array.from({ length: 20 }, (_, i) => i + 1).every((n) => BOSS_OF[n] || normalsFor(n).length >= 2));
  check('Hydra Regrow adds a move it owns', (MONSTERS_BY_ID.hydra.ults ?? []).every((u) => !u.addTimes || MONSTERS_BY_ID.hydra.moves.some((m) => m.id === u.addTimes!.move)));
  const f1 = TW.floorsFor(1, 3);
  check('the same season and day give the same floors', JSON.stringify(f1) === JSON.stringify(TW.floorsFor(1, 3)));
  check('another day draws other floors', JSON.stringify(TW.floorsFor(1, 4)) !== JSON.stringify(f1));
  check('20 floors: mini bosses on F5 / F15, grand bosses on F10 / F20', f1.length === 20 && f1[4].kind === 'mini' && f1[14].kind === 'mini' && f1[9].kind === 'grand' && f1[19].kind === 'grand');
  check('normal floors draw a monster allowed on that floor, never the same twice in a row', f1.every((f, i) => (f.kind !== 'normal' || (normalsFor(f.n).some((m) => m.id === f.monster))) && (i === 0 || f.monster !== f1[i - 1].monster)));
  check('F1-10 have no daily modifier, F11-20 have 1 each', f1.slice(0, 10).every((f) => f.mods.length === 0) && f1.slice(10).every((f) => f.mods.length === 1));
  let blockOk = true;
  for (let d = 0; d < 60; d++) {
    const m = TW.drawMods(1, d);
    for (const b of [10, 15]) {
      const block = m.slice(b, b + 5).flat();
      const hostile = block.map((x) => TW.MOD_HOSTILE[x]).filter(Boolean);
      if (new Set(block).size !== block.length || new Set(hostile).size !== hostile.length) blockOk = false;
    }
  }
  check('no 5-floor block repeats a modifier or holds two hostile to the same archetype (60 days)', blockOk);
  check('monsters get stronger by floor', TW.floorHpP(20) > TW.floorHpP(1) && TW.floorAtkP(20) > TW.floorAtkP(1));
  // tower balance 2026-12-10 (docs/design/TOWER_BALANCE.md): F1-5 no harder than v1, F6+ harder, F20 the top
  const v1 = TW.floorsFor(1, 3, 2, { v: 1 });
  const v2 = TW.floorsFor(1, 3, 2, { v: 2 });
  const now = TW.floorsFor(1, 3, 2);
  const v1Hp = (n: number) => ONE + P(0.05) * (n - 1);
  const v1Atk = (n: number) => ONE + P(0.035) * (n - 1);
  check('v1 floors keep the first scale (+5% HP, +3.5% damage a floor) for the chain game', v1.every((f) => f.hpP === v1Hp(f.n) && f.atkP === v1Atk(f.n)));
  check('v2 floors stay as chain season 9 has them; v3 keeps F1-5 and is harder on every floor after', v2[19].hpP === P(3.1) && v2[19].atkP === P(2.3) && now.every((f, i) => (f.n <= 5 ? f.hpP === v2[i].hpP && f.atkP === v2[i].atkP : f.hpP > v2[i].hpP && f.atkP > v2[i].atkP)));
  check('the same monsters and modifiers with either scale', now.every((f, i) => f.monster === v1[i].monster && JSON.stringify(f.mods) === JSON.stringify(v1[i].mods)));
  check('F1-5 are no harder than before (the friendly start)', now.slice(0, 5).every((f, i) => f.hpP <= v1[i].hpP && f.atkP <= v1[i].atkP));
  check('F6-20 are harder than before, and F20 is the hardest floor', now.slice(5).every((f, i) => f.hpP > v1[i + 5].hpP && f.atkP > v1[i + 5].atkP) && now.every((f) => f.hpP <= now[19].hpP && f.atkP <= now[19].atkP));
  check('the scale rises floor by floor from F5', now.slice(5).every((f, i) => f.hpP > now[i + 4].hpP && f.atkP > now[i + 4].atkP));
  check('the floor tables have 20 numbers', TW.FLOOR_HP.length === TW.TOWER_FLOORS && TW.FLOOR_ATK.length === TW.TOWER_FLOORS);
}

// ---------- the 3-against-1 fight ----------
const trio = (heroes: string[], extra: Partial<TowerHeroIn>[] = []): TowerHeroIn[] => heroes.map((h, i) => ({ build: hard(h, 100 + i), ...(extra[i] ?? {}) }));
const fightOf = (heroes: string[], monster: string, o: Partial<TowerFightIn> = {}, extra: Partial<TowerHeroIn>[] = []) =>
  towerFight({ heroes: trio(heroes, extra), monster, foe: { hpP: TW.floorHpP(10), atkP: TW.floorAtkP(10) }, day: TW.TOWER_DAY, seed: 9, ...o });
{
  // a double KO (fatigue kills the 1-HP monster and the 1-HP team on the same tick) is a clear and spends no Spare Heart
  const low = (hearts: number) =>
    towerFight({ heroes: trio(['knight', 'pyro', 'witch'], [{ start: { hp: 1 } }, { start: { hp: 1 } }, { start: { hp: 1 } }]), monster: 'golem', foe: { hp: 1 }, day: TW.TOWER_DAY, seed: 9, fatigueAt: 1, hearts }, { events: false });
  const withHeart = low(1);
  const noHeart = low(0);
  check('Tower: a double KO is a clear and spends no Spare Heart (Codex review)', withHeart.end === 'clear' && withHeart.hearts.length === 0 && noHeart.end === 'clear', `${withHeart.end}, hearts used ${withHeart.hearts.length}; no heart: ${noHeart.end}`);
}
{
  // a hero's regeneration is shared like any other heal it makes on itself (Codex review 2026-12-01)
  const shared = (r: ReturnType<typeof towerFight>) => r.events.filter((e) => e.type === 'heal' && e.share).length;
  const plain = fightOf(['knight', 'pyro', 'witch'], 'golem', {}, [{}, { start: { hp: 1 } }, { start: { hp: 1 } }]);
  const regen = fightOf(['knight', 'pyro', 'witch'], 'golem', {}, [{ start: { regenP: P(0.05), hp: 1 } }, { start: { hp: 1 } }, { start: { hp: 1 } }]);
  check('Tower: a hero’s regeneration also heals allies (shared heals)', shared(regen) > shared(plain), `${shared(plain)} → ${shared(regen)}`);
  // the regen hero at the back at full HP; only the first second counts (its first regeneration tick, before any hit)
  const early = (r: ReturnType<typeof towerFight>) => r.events.filter((e) => e.t <= 10 && e.type === 'heal' && e.share).length;
  const backPlain = fightOf(['knight', 'pyro', 'witch'], 'golem', {}, [{ start: { hp: 1 } }, { start: { hp: 1 } }, {}]);
  const backRegen = fightOf(['knight', 'pyro', 'witch'], 'golem', {}, [{ start: { hp: 1 } }, { start: { hp: 1 } }, { start: { regenP: P(0.05) } }]);
  check('Tower: regeneration is shared even while its hero is at full HP', early(backRegen) > early(backPlain), `${early(backPlain)} → ${early(backRegen)}`);
}
{
  const a = fightOf(['knight', 'pyro', 'witch'], 'golem');
  const b = fightOf(['knight', 'pyro', 'witch'], 'golem');
  check('a Tower fight is deterministic (events too)', JSON.stringify(a) === JSON.stringify(b), `${a.end} in ${a.ticks / 10}s`);
  const quiet = towerFight({ heroes: trio(['knight', 'pyro', 'witch']), monster: 'golem', foe: { hpP: TW.floorHpP(10), atkP: TW.floorAtkP(10) }, day: TW.TOWER_DAY, seed: 9 }, { events: false });
  check('a fight without events ends the same', quiet.end === a.end && quiet.ticks === a.ticks && JSON.stringify(quiet.hp) === JSON.stringify(a.hp) && quiet.foeHp === a.foeHp && quiet.events.length === 0);
  // targets: a front move lands on the front hero standing; an AoE on every hero standing
  let frontOk = true;
  let allOk = true;
  let fronts = 0;
  let alls = 0;
  for (const e of a.events) {
    if (e.type !== 'move') continue;
    const def = [...MONSTERS_BY_ID.golem.moves, ...(MONSTERS_BY_ID.golem.ults ?? [])].find((m) => m.id === e.move)!;
    const before = e.s.hp.slice(0, 3);
    if (def.target === 'front' && !def.shield) {
      fronts++;
      const first = [0, 1, 2].find((i) => before[i] > 0 || e.targets.includes(i));
      if (e.targets.length !== 1 || e.targets[0] !== first) frontOk = false;
    }
    if (def.target === 'all') {
      alls++;
      if (e.targets.length < 1) allOk = false;
    }
  }
  check('front moves hit the front hero standing', frontOk && fronts > 0, `${fronts} moves`);
  check('AoE moves hit the whole team', allOk && alls > 0 && a.events.some((e) => e.type === 'move' && e.targets.length === 3), `${alls} moves`);
  // stagger: a break stuns the monster (no moves), and it takes more damage
  let quietWhileStaggered = true;
  let breaks = 0;
  for (const e of a.events) {
    if (e.type === 'break') breaks++;
    if (e.type === 'move' && !e.ult && e.s.bar[2] > 0) quietWhileStaggered = false;
  }
  check('the stagger bar breaks and a staggered monster makes no moves', breaks > 0 && breaks === a.breaks && quietWhileStaggered, `${breaks} breaks`);
  // a timed ultimate: its wind-up is interrupted by a break somewhere in a few fights; HP ultimates fire at their share
  // (the Big Slime at its old F5 size: on today's softer F5 it often falls before its first wind-up)
  let interrupted = 0;
  let hpUlt = true;
  let hpUlts = 0;
  for (let s = 0; s < 10; s++) {
    const slime = towerFight({ heroes: trio(['knight', 'luckycat', 'chrono']), monster: 'bigslime', foe: { hpP: P(1.2), atkP: P(1.14) }, day: TW.TOWER_DAY, seed: s });
    interrupted += slime.events.filter((e) => e.type === 'interrupt').length;
    const r = fightOf(['assassin', 'witch', 'duelist'], s % 2 ? 'golem' : 'hydra', { seed: 50 + s });
    const def = MONSTERS_BY_ID[s % 2 ? 'golem' : 'hydra'];
    for (const e of r.events) {
      if (e.type !== 'move' || !e.ult) continue;
      const u = def.ults!.find((x) => x.id === e.move)!;
      if (u.kind !== 'hp') continue;
      hpUlts++;
      if (e.s.hp[3] * 100 > Math.max(...u.at!) * 100 * r.foeMax + r.foeMax) hpUlt = false;
    }
  }
  check('a break interrupts a timed ultimate in its wind-up', interrupted > 0, `${interrupted} interrupts`);
  check('HP ultimates fire only below their HP share', hpUlt && hpUlts > 0, `${hpUlts} fired`);
  // a weak line fills the bar faster than a resisted one: the golem is weak to ice, resists burn
  // first break time: the golem is weak to ice and resists burn, so an ice hero breaks it sooner than a burn hero
  const firstBreak = (heroes: string[]) => fightOf(heroes, 'golem').events.find((e) => e.type === 'break')?.t ?? Infinity;
  const ice = firstBreak(['knight', 'witch', 'chrono']);
  const burn = firstBreak(['knight', 'pyro', 'chrono']);
  check('a weak line breaks the bar sooner than a resisted line', ice < burn, `ice ${ice / 10}s vs burn ${burn / 10}s`);
  // heals and shields go to allies at 50%
  const shared = fightOf(['knight', 'berserker', 'sage'], 'golem');
  check('shields are shared with allies', shared.events.some((e) => e.type === 'shield' && e.share && e.w !== 0));
  check('heals are shared with allies', shared.events.some((e) => e.type === 'heal' && e.share));
  // a fallen hero stays down: never acts, HP stays 0
  const down = fightOf(['knight', 'pyro', 'witch'], 'slime', {}, [{}, { down: true }]);
  check('a hero down from an earlier floor never acts', down.hp[1] === 0 && !down.events.some((e) => e.w === 1 && (e.type === 'cast' || (e.type === 'damage' && e.amount > 0))));
  // the Spare Heart raises the hero with the most max HP when the last one falls
  const wipe = towerFight({ heroes: trio(['pyro', 'witch', 'assassin']), monster: 'hydra', foe: { hpP: P(3), atkP: P(3) }, day: TW.TOWER_DAY, seed: 4, hearts: 1 });
  const most = wipe.maxHp.indexOf(Math.max(...wipe.maxHp));
  check('a Spare Heart raises the sturdiest hero once', wipe.hearts.length === 1 && wipe.hearts[0] === most && wipe.events.filter((e) => e.type === 'heart').length === 1, `${wipe.end}`);
  // Seals fire on a break, from a holder standing
  const sealed = fightOf(['assassin', 'witch', 'pyro'], 'golem', { seals: [{ slot: 0, line: 'hit', scale: ONE }, { slot: 1, line: 'ice', scale: ONE }, { slot: 2, line: 'burn', scale: ONE }] });
  const breakTicks = new Set(sealed.events.filter((e) => e.type === 'break').map((e) => e.t));
  const sealEvents = sealed.events.filter((e) => e.type === 'seal');
  check('Seals fire only on a break', sealEvents.length > 0 && sealEvents.every((e) => breakTicks.has(e.t)), `${sealEvents.length} fired`);
  const frostLonger = sealed.events.find((e) => e.type === 'break');
  const frostAfter = frostLonger && sealed.events.find((e) => e.t === frostLonger.t && e.type === 'seal' && e.line === 'ice');
  check('Frost makes the stagger longer', !!frostAfter && frostAfter.s.bar[2] > STAGGER_TICKS);
}

// ---------- the climb ----------
const team = (seals: (TW.TowerSeal | undefined)[], heroes = ['thornguard', 'pyro', 'assassin'], kit?: TW.TowerKit): TW.TowerTeam => ({
  heroes: heroes.map((h, i) => ({ build: hard(h, 100 + i), ...(seals[i] ? { seal: seals[i] } : {}), ...(kit ? { kit } : {}) })) as TW.TowerTeam['heroes'],
  supplyRule: 'auto',
  supplies: { ration: 2, spareHeart: 1 },
});
const seal = (line: Line, extra: Partial<TW.TowerSeal> = {}): TW.TowerSeal => ({ line, grade: 'C', roll: 7, timing: 'early', ...extra });
const floors = TW.floorsFor(1, 1);
{
  const t = team([seal('poison'), seal('burn'), seal('hit')], ['knight', 'pyro', 'assassin']);
  const a = TW.climb(t, floors, 42, { band: 'fair' });
  const b = TW.climb(t, floors, 42, { band: 'fair' });
  check('a climb is deterministic', JSON.stringify(a) === JSON.stringify(b), `reached F${a.reached}`);
  check('a climb reaches at least F5 with a hard team', a.reached >= 5);
  check('a lost floor ends the climb', a.floors.length === a.reached + (a.reached < 20 ? 1 : 0));
  // with no supplies and no Mend, HP at a floor's start is HP at the last floor's end, except after a rest
  const dry = TW.climb({ ...t, supplies: { ration: 0, spareHeart: 0 } }, floors, 42, { band: 'fair' });
  let carried = 0;
  let carryOk = true;
  let rested = 0;
  let restOk = true;
  for (let i = 1; i < dry.floors.length; i++) {
    const prev = dry.floors[i - 1];
    const cur = dry.floors[i];
    for (let h = 0; h < 3; h++) {
      if (prev.n % TW.REST_EVERY === 0) {
        rested++;
        // standing heroes heal to full; the fallen stay down
        if (prev.hp[1][h] > 0 ? cur.hp[0][h] !== cur.maxHp[h] : cur.hp[0][h] !== 0) restOk = false;
      } else if (prev.hp[1][h] < prev.maxHp[h]) {
        carried++;
        if (cur.hp[0][h] !== prev.hp[1][h]) carryOk = false;
      }
    }
  }
  check('HP carries from floor to floor', carryOk && carried > 0, `${carried} compared`);
  check('after every 5th floor the standing heal to full and the fallen stay down', restOk && rested > 0, `${rested} compared`);
  // replay one floor with towerFight and its stored input
  let replayOk = true;
  for (const f of a.floors) {
    const re = TW.replayFloor(f);
    if (re.end !== f.end || re.foeHp !== f.foe || JSON.stringify(re.hp) !== JSON.stringify(f.hp[1])) replayOk = false;
  }
  check('every floor replays from its log', replayOk);
  const one = TW.climb(t, floors, 42, { band: 'fair', upTo: 1 });
  check('the 1-floor taster stops after F1', one.floors.length === 1);
}
{
  // break Seals fire on breaks; Shield on the front hero at each floor start; Tick on its holder
  const fired = new Set<string>();
  let frontShield = true;
  let shields = 0;
  for (let s = 0; s < 4; s++) {
    const c = TW.climb(team([seal('shield'), seal('ice'), seal('hit')], ['knight', 'witch', 'assassin']), floors, 1000 + s, { band: 'fair' });
    for (const f of c.floors) {
      for (const k of f.tokens) if (k.k === 'fired') fired.add(k.seal);
      const front = f.fight.heroes.findIndex((h) => !h.down);
      f.fight.heroes.forEach((h, i) => {
        if (h.start?.shield) {
          shields++;
          if (i !== front) frontShield = false;
        }
      });
    }
  }
  check('break Seals fire in a climb (Frost, Charge)', fired.has('ice') && fired.has('hit'), [...fired].join(','));
  check('Shield goes on the front hero standing', frontShield && shields > 0 && fired.has('shield'), `${shields} floors`);
  const tick = TW.climb(team([undefined, seal('time'), undefined], ['knight', 'sage', 'duelist']), floors, 5, { band: 'fair' });
  check('Tick charges its holder at each floor start', tick.floors.every((f) => !f.fight.heroes[1].down ? (f.fight.heroes[1].start?.topP ?? 0) > 0 : true));
}
{
  // bands: Pure ignores Kit and Seals; Fair clamps gear at ×1.18
  const kit3: TW.TowerKit = { tier: 3, line: 'poison' };
  check('T3 Kit on its line is ×1.21, off it ×1.18', TW.kitMult(kit3, 'thornguard') === P(1.21) && TW.kitMult(kit3, 'pyro') === P(1.18));
  const withKit = team([seal('poison'), seal('burn'), seal('hit')], undefined, kit3);
  const pure = TW.climb(withKit, floors, 7, { band: 'pure' });
  const bare = TW.climb(team([undefined, undefined, undefined]), floors, 7, { band: 'pure' });
  check('Pure: Kit and Seals change nothing', JSON.stringify(pure) === JSON.stringify(bare));
  const fair = TW.climb(withKit, floors, 7, { band: 'fair' });
  const st = fair.floors[0].fight.heroes[0].start!;
  check('Fair: gear is clamped at ×1.18', st.hpP! <= P(1.18) && st.atkP! <= P(1.18));
  const full = TW.climb(withKit, floors, 7, { band: 'full' });
  check('Full: gear above ×1.18 counts', full.floors[0].fight.heroes[0].start!.hpP === P(1.21));
}
{
  const bad = team([undefined, undefined, undefined], ['pyro', 'pyro', 'knight']);
  let threw = false;
  try {
    TW.climb(bad, floors, 1, { band: 'fair' });
  } catch {
    threw = true;
  }
  check('a team must be 3 different heroes', threw);
}

// ---------- equipment (rules 3, docs/design/TOWER_GEAR.md) ----------
{
  const full: TG.GearSet = { weapon: { tier: 3, special: { id: 'boss', step: 4 } }, armour: { tier: 3, special: { id: 'low', step: 4 } }, charm: { tier: 3, charm: 'bar' } };
  const t2: TG.GearSet = { weapon: { tier: 2 }, armour: { tier: 2 }, charm: { tier: 2, charm: 'bar' } };
  const geared = (g: TG.GearSet | undefined, heroes = ['knight', 'pyro', 'assassin']): TW.TowerTeam => ({ ...team([undefined, undefined, undefined], heroes), heroes: team([undefined, undefined, undefined], heroes).heroes.map((h) => (g ? { ...h, gear: g } : h)) as TW.TowerTeam['heroes'] });
  const f3 = TW.floorsFor(1, 1, 3);
  const f2 = TW.floorsFor(1, 1);
  check('rules 2 stays the default and has no rules mark', f2.every((f) => f.rules === undefined) && JSON.stringify(f2) === JSON.stringify(TW.floorsFor(1, 1, 2)));
  check('rules 3: the same monsters and modifiers, weaker by the floor curve up to F10', f3.every((f, i) => f.monster === f2[i].monster && JSON.stringify(f.mods) === JSON.stringify(f2[i].mods) && (f.n > 10 || (f.hpP < f2[i].hpP && f.atkP < f2[i].atkP))));
  check('the floor curve has 20 floors and eases F5 and F10 the most', TG.FLOOR_CURVE.length === 20 && TG.FLOOR_CURVE[4] === Math.min(...TG.FLOOR_CURVE) && TG.FLOOR_CURVE[9] < TG.FLOOR_CURVE[8]);

  const fx = TG.gearFx(full, 'full');
  check('T3 gives +38% attack and HP, +20% bar and its specials on Full', fx.atkP === P(1.38) && fx.hpP === P(1.38) && fx.fight.bar === P(0.2) && fx.fight.boss === P(0.18) && fx.fight.low === P(0.155));
  check('Fair: T3 equals T2 and no special counts', JSON.stringify(TG.gearFx(full, 'fair')) === JSON.stringify(TG.gearFx(t2, 'fair')) && TG.gearFx(full, 'fair').fight.boss === undefined);
  check('Pure: no equipment counts', JSON.stringify(TG.gearFx(full, 'pure')) === JSON.stringify(TG.gearFx(undefined, 'pure')));
  check('a special on the wrong slot does nothing', TG.gearFx({ armour: { tier: 3, special: { id: 'boss', step: 4 } } }, 'full').fight.boss === undefined);
  const ids = Object.keys(TG.SPECIAL_RANGE) as TG.GearSpecial[];
  const vs = (id: TG.GearSpecial, t: TG.GearTier) => Array.from({ length: TG.SPECIAL_STEPS }, (_, s) => TG.specialValue(id, t, s));
  check('special steps rise, end on the range, and min and max rise with the tier', ids.every((id) => TG.GEAR_TIERS.every((t) => { const v = vs(id, t); return v.every((x, i) => i === 0 || x > v[i - 1]) && v[0] === TG.SPECIAL_RANGE[id][t][0] && v[4] === TG.SPECIAL_RANGE[id][t][1]; }) && [2, 3].every((t) => TG.SPECIAL_RANGE[id][t as TG.GearTier][0] > TG.SPECIAL_RANGE[id][(t - 1) as TG.GearTier][0] && TG.SPECIAL_RANGE[id][t as TG.GearTier][1] > TG.SPECIAL_RANGE[id][(t - 1) as TG.GearTier][1])));
  check('special odds sum to 100 and a better number is rarer', TG.SPECIAL_ODDS.reduce((a, b) => a + b, 0) === 100 && TG.SPECIAL_ODDS.every((o, i) => i === 0 || o < TG.SPECIAL_ODDS[i - 1]));

  // the climb
  const bare = TW.climb(geared(undefined), f3, 11, { band: 'full' });
  const empty = TW.climb(geared({}), f3, 11, { band: 'full' });
  check('an empty set climbs like no equipment', JSON.stringify(bare) === JSON.stringify(empty));
  const withGear = TW.climb(geared(full), f3, 11, { band: 'full' });
  check('a full set goes at least as far, and HP is ×1.38', withGear.reached >= bare.reached && withGear.floors[0].fight.heroes.every((h) => h.start!.hpP === P(1.38)), `F${bare.reached} → F${withGear.reached}`);
  check('a climb with equipment is deterministic and replays from its log', JSON.stringify(withGear) === JSON.stringify(TW.climb(geared(full), f3, 11, { band: 'full' })) && withGear.floors.every((f) => { const re = TW.replayFloor(f); return re.end === f.end && re.foeHp === f.foe && JSON.stringify(re.hp) === JSON.stringify(f.hp[1]); }));
  check('Fair: the climb of a T3 team is the climb of a T2 team', JSON.stringify(TW.climb(geared(full), f3, 11, { band: 'fair' })) === JSON.stringify(TW.climb(geared(t2), f3, 11, { band: 'fair' })));
  check('Pure: the climb of a geared team is the climb of a bare team', JSON.stringify(TW.climb(geared(full), f3, 11, { band: 'pure' }).floors.map((f) => f.hp)) === JSON.stringify(TW.climb(geared(undefined), f3, 11, { band: 'pure' }).floors.map((f) => f.hp)));
  const kitted = (g?: TG.GearSet): TW.TowerTeam => ({ ...geared(g), heroes: geared(g).heroes.map((h) => ({ ...h, kit: { tier: 2 as const } })) as TW.TowerTeam['heroes'] });
  check('rules 3: a Kit counts for nothing, with or without equipment (Codex review)', JSON.stringify(TW.climb(kitted(), f3, 11, { band: 'full' })) === JSON.stringify(bare) && JSON.stringify(TW.climb(kitted(t2), f3, 11, { band: 'full' })) === JSON.stringify(TW.climb(geared(t2), f3, 11, { band: 'full' })));
  check('rules 2: equipment counts for nothing', JSON.stringify(TW.climb(geared(full), f2, 11, { band: 'full' })) === JSON.stringify(TW.climb(geared(undefined), f2, 11, { band: 'full' })));
  const coin: TW.TowerTeam = { ...geared({ weapon: { tier: 3 } }, ['knight', 'luckycat', 'pyro']) };
  coin.heroes[1].seal = seal('gold');
  const coinAtk = TW.climb(coin, f3, 11, { band: 'full' }).floors.map((f) => f.fight.heroes[1]).filter((h) => !h.down).map((h) => h.start!.atkP!);
  check('Coin works on top of a T3 weapon', Math.max(...coinAtk) > P(1.38), `up to ×${(Math.max(...coinAtk) / ONE).toFixed(3)}`);

  // the lantern: weaker monsters in its zone only
  const lit = TW.climb(geared(undefined), f3, 11, { band: 'full', light: [10, 0, 0, 0] });
  check('the lantern weakens its own zone by 6% a step (max 10) and no other', lit.floors[0].fight.foe.hpP === TG.scaleFloor(f3[0].hpP, P(0.4)) && lit.floors.filter((f) => f.n > 5).every((f) => f.fight.foe.hpP! >= f3[f.n - 1].hpP * 0.99 || f.mods.length > 0) && TG.lightP([99, 0, 0, 0], 1) === P(0.4) && TG.lightP([-3], 1) === ONE);
  check('no lantern changes nothing', JSON.stringify(TW.climb(geared(undefined), f3, 11, { band: 'full', light: [0, 0, 0, 0] })) === JSON.stringify(bare));
}
{
  // the specials inside one fight
  const gear = (g: TG.GearFight): Partial<TowerHeroIn>[] => [{ gear: g }, { gear: g }, { gear: g }];
  const firstHit = (r: ReturnType<typeof towerFight>, to: (w: number) => boolean) => r.events.find((e) => e.type === 'damage' && to(e.w) && e.by >= 0);
  const amount = (e: ReturnType<typeof firstHit>) => (e && e.type === 'damage' ? e.amount + e.blocked : 0);
  const mon = (w: number) => w === 3;
  const hero = (w: number) => w < 3;
  const heroes = ['knight', 'pyro', 'witch'];
  const plainBoss = fightOf(heroes, 'golem');
  const plainNormal = fightOf(heroes, 'boneknight');
  check('boss special: more damage to a boss, none to a normal monster', amount(firstHit(fightOf(heroes, 'golem', {}, gear({ boss: P(0.5) })), mon)) > amount(firstHit(plainBoss, mon)) && JSON.stringify(fightOf(heroes, 'boneknight', {}, gear({ boss: P(0.5) })).events) === JSON.stringify(plainNormal.events));
  check('normal special: more damage to a normal monster, none to a boss', amount(firstHit(fightOf(heroes, 'boneknight', {}, gear({ normal: P(0.5) })), mon)) > amount(firstHit(plainNormal, mon)) && JSON.stringify(fightOf(heroes, 'golem', {}, gear({ normal: P(0.5) })).events) === JSON.stringify(plainBoss.events));
  const stag = fightOf(heroes, 'golem', {}, gear({ stagger: P(0.5) }));
  const firstBreak = plainBoss.events.findIndex((e) => e.type === 'break');
  check('stagger special: nothing changes before the first break', firstBreak > 0 && JSON.stringify(stag.events.slice(0, firstBreak)) === JSON.stringify(plainBoss.events.slice(0, firstBreak)));
  const afterBreak = (r: ReturnType<typeof towerFight>) => amount(r.events.slice(firstBreak + 1).find((e) => e.type === 'damage' && mon(e.w) && e.by >= 0));
  check('stagger special: the first hit on the staggered monster is stronger', afterBreak(stag) > afterBreak(plainBoss) && afterBreak(plainBoss) > 0, `${afterBreak(plainBoss)} → ${afterBreak(stag)}`);
  const hitsOn = (r: ReturnType<typeof towerFight>) => r.events.filter((e) => e.type === 'damage' && hero(e.w) && e.by === 3 && e.kind === 'hit');
  const front = fightOf(heroes, 'golem', {}, gear({ front: P(0.5) }));
  check('front special: the front hero takes less from hits', amount(hitsOn(front)[0]) > 0 && amount(hitsOn(front)[0]) < amount(hitsOn(plainBoss)[0]) && hitsOn(front)[0].w === 0);
  const low = fightOf(heroes, 'golem', {}, gear({ low: P(0.5) }));
  check('low special: the first hit on a full-HP hero is unchanged', amount(hitsOn(low)[0]) === amount(hitsOn(plainBoss)[0]));
  const hurt = [{ start: { hp: 20 } }, { start: { hp: 20 } }, { start: { hp: 20 } }];
  const hurtHit = (g: TG.GearFight) => amount(hitsOn(fightOf(heroes, 'golem', {}, hurt.map((h) => ({ ...h, gear: g }))))[0]);
  check('low special: a hero under half HP takes less', hurtHit({ low: P(0.5) }) > 0 && hurtHit({ low: P(0.5) }) < hurtHit({}));
  const bar = fightOf(heroes, 'golem', {}, gear({ bar: P(1) }));
  // control fills the bar too: the same freeze fills twice as much with a ×2 charm (Codex review)
  const frost = (g: TG.GearFight) => {
    for (let s = 1; s < 40; s++) {
      const r = fightOf(['witch'], 'golem', { seed: s }, [{ gear: g }]);
      const i = r.events.findIndex((e) => e.type === 'status' && e.status === 'freeze' && e.w === 3 && e.value > 0);
      const next = r.events[i + 1];
      if (i > 0 && next && !r.events.slice(0, i + 1).some((e) => e.type === 'break') && next.t === r.events[i].t && next.type !== 'damage' && next.s.bar[0] > r.events[i].s.bar[0]) return { s, add: next.s.bar[0] - r.events[i].s.bar[0] };
    }
    return { s: 0, add: 0 };
  };
  const cold = frost({});
  const charmed = frost({ bar: P(1) });
  check('bar charm: control fills the bar faster too', cold.add > 0 && cold.s === charmed.s && Math.abs(charmed.add - 2 * cold.add) <= 2, `${cold.add} → ${charmed.add}`);
  const breakAt = (r: ReturnType<typeof towerFight>) => r.events.find((e) => e.type === 'break')?.t ?? Infinity;
  check('bar charm: the monster breaks sooner', breakAt(bar) < breakAt(plainBoss), `${breakAt(plainBoss) / 10}s → ${breakAt(bar) / 10}s`);
}

if (fails) {
  console.error(`${fails} tower check(s) failed`);
  process.exit(1);
}
console.log('all tower checks passed');
