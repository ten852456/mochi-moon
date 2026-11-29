// Tower (v5.1 P0, build plan tasks 5-7; design: claude.ai doc "v5.1 Core loop", "How Seals make Tower builds").
// A 3-hero relay climbs 20 floors. Each floor is one scaled ghost under the day's floor modifiers. HP carries from
// floor to floor; the enemy's HP carries from one of your heroes to the next. Seals fire on hand-offs (when the holder
// leaves by KO or by the Finisher swap), so relay order is the combo layer.
// PvE and off-chain: no Rust port. It only calls simulate() with a FightStart, which Arena fights never pass, so the
// Arena (and the TS → Rust parity) is unchanged. Deterministic: integers (ppm) and Rng only.
// Numbers marked [I] in the design are first guesses for the harness (task 9) to tune.
import { MAX_TICKS, TPS, simulate, type CarryDot, type SideStart } from './combat';
import { ONE, P, mulP } from './fixed';
import { HEROES_BY_ID } from './heroes';
import { Rng, hashSeed } from './rng';
import type { Build, DamageKind, Line } from './types';

export const TOWER_FLOORS = 20;
/** the fight day every Tower fight uses (late-run HP and fatigue): Tower floors are late-run ghosts */
export const TOWER_DAY = 9;
/** a rest every 5 floors heals every hero still standing this share of max HP [I] */
export const REST_EVERY = 5;
export const REST_HEAL = 0.25;
/** most fights per floor before it counts as lost (a stall) */
const MAX_PARTS = 6;
/** Finisher swap default: the Finisher tags in when the enemy is at or below 40% HP */
export const FINISHER_AT = 0.4;

// ---------- Seals ----------
export type SealKind = 'handoff' | 'flat' | 'luck';
export interface SealDef {
  line: Line;
  name: string;
  kind: SealKind;
}
/** One Seal per line. The numbers in sealFx are the C7 values; a Seal scales by grade × roll / 7 (sealScale). */
export const SEAL_DEFS: Record<Line, SealDef> = {
  burn: { line: 'burn', name: 'Ignite', kind: 'handoff' },
  poison: { line: 'poison', name: 'Venom', kind: 'handoff' },
  ice: { line: 'ice', name: 'Frost', kind: 'handoff' },
  hit: { line: 'hit', name: 'Charge', kind: 'handoff' },
  wind: { line: 'wind', name: 'Tailwind', kind: 'handoff' },
  shield: { line: 'shield', name: 'Shield', kind: 'flat' },
  heal: { line: 'heal', name: 'Mend', kind: 'flat' },
  time: { line: 'time', name: 'Tick', kind: 'flat' },
  dodge: { line: 'dodge', name: 'Riposte', kind: 'flat' },
  gold: { line: 'gold', name: 'Coin', kind: 'luck' },
};
/** C7 values (ppm unless noted) */
export const SEAL_C7 = {
  igniteStacks: 4, igniteTime: P(0.6),
  venomStacks: 3, venomHealCut: P(0.2),
  frostTicks: 8, // 0.8 s
  charge: P(0.4), // the next hero's first hit ×1.4
  tailwind: P(0.2), tailwindTicks: 3 * TPS,
  shield: P(0.08), // of the entering ally's max HP
  mend: P(0.02), // after each floor, the lowest-HP ally
  tick: P(0.3), // the holder's top skill starts 30% charged
  riposte: P(0.05), // of the enemy's max HP when the holder tags in
  coinStep: P(0.015), coinMax: P(0.09),
};
/** a D Seal works at this share of a C Seal [I] */
export const SEAL_D_SHARE = P(0.6);
/** an Early (F1-10) or Late (F11+) mutated Seal works ×1.5 on its floors */
export const SEAL_MUTATION = P(1.5);

export interface TowerSeal {
  line: Line;
  grade: 'D' | 'C';
  roll: number;
  timing: 'early' | 'late';
  mutated?: boolean;
}

/** the Seal's strength on a floor, ppm of its C7 value */
export function sealScale(s: TowerSeal, floor: number): number {
  let k = Math.floor((Math.max(1, Math.min(10, s.roll)) * ONE) / 7);
  if (s.grade === 'D') k = mulP(k, SEAL_D_SHARE);
  if (s.mutated && (s.timing === 'early' ? floor <= 10 : floor >= 11)) k = mulP(k, SEAL_MUTATION);
  return k;
}

// ---------- Kit and bands ----------
/** Kit T1/T2 are untagged (the free band); T3 is Attuned to a line: +9% on it, +6% off it, on top of T2 (P1) */
export const KIT_MULT: Record<1 | 2 | 3, number> = { 1: P(1.06), 2: P(1.12), 3: P(1.12) };
export const KIT_T3_ON = P(0.09);
export const KIT_T3_OFF = P(0.06);
/** Tower board columns: Pure = no Kit and no Seals; Fair clamps gear at ×1.18 (the main one); Full at ×1.30 */
export type Band = 'pure' | 'fair' | 'full';
export const BAND_CAP: Record<Band, number> = { pure: ONE, fair: P(1.18), full: P(1.3) };

export interface TowerKit {
  tier: 1 | 2 | 3;
  line?: Line;
}
export function kitMult(k: TowerKit | undefined, hero: string): number {
  if (!k) return ONE;
  let m = KIT_MULT[k.tier];
  if (k.tier === 3) m += HEROES_BY_ID[hero]?.line === k.line ? KIT_T3_ON : KIT_T3_OFF;
  return m;
}

// ---------- floors ----------
export type ModId = 'armored' | 'evasive' | 'regenerating' | 'frenzied' | 'juggernaut' | 'glass' | 'purifying' | 'crumbling';
export const MODS: ModId[] = ['armored', 'evasive', 'regenerating', 'frenzied', 'juggernaut', 'glass', 'purifying', 'crumbling'];
/** which archetype a modifier punishes (no 5-floor block holds two modifiers hostile to the same one) */
export const MOD_HOSTILE: Partial<Record<ModId, string>> = { purifying: 'rot', crumbling: 'bulwark', evasive: 'burst', juggernaut: 'burst', frenzied: 'gold', armored: 'burst' };
export const MOD_NAME: Record<ModId, { th: string; en: string }> = {
  armored: { th: 'เกราะหนา', en: 'Armored' },
  evasive: { th: 'หลบไว', en: 'Evasive' },
  regenerating: { th: 'ฟื้นตัว', en: 'Regenerating' },
  frenzied: { th: 'คลั่ง', en: 'Frenzied' },
  juggernaut: { th: 'ยักษ์', en: 'Juggernaut' },
  glass: { th: 'แก้ว', en: 'Glass' },
  purifying: { th: 'ชำระล้าง', en: 'Purifying' },
  crumbling: { th: 'พังทลาย', en: 'Crumbling' },
};
/** what each modifier does to the floor's enemy (or to the fight) [I] */
function modStart(m: ModId, s: SideStart, fight: { fatigueAt?: number }) {
  switch (m) {
    case 'armored': // direct hits deal 25% less; DoTs pass
      s.takeP = { ...s.takeP, hit: mulP(s.takeP?.hit ?? ONE, P(0.75)), ult: mulP(s.takeP?.ult ?? ONE, P(0.75)) };
      break;
    case 'evasive':
      s.dodge = (s.dodge ?? 0) + 3;
      break;
    case 'regenerating':
      s.regenP = (s.regenP ?? 0) + P(0.015);
      break;
    case 'frenzied': // fast all fight; freezes answer it
      s.hasteP = P(0.3);
      s.hasteT = MAX_TICKS;
      break;
    case 'juggernaut':
      s.hpP = mulP(s.hpP ?? ONE, P(1.5));
      s.atkP = mulP(s.atkP ?? ONE, P(0.8));
      break;
    case 'glass':
      s.hpP = mulP(s.hpP ?? ONE, P(0.65));
      s.atkP = mulP(s.atkP ?? ONE, P(1.3));
      break;
    case 'purifying': // burn and poison deal half
      s.takeP = { ...s.takeP, burn: mulP(s.takeP?.burn ?? ONE, P(0.5)), poison: mulP(s.takeP?.poison ?? ONE, P(0.5)) };
      break;
    case 'crumbling': // fatigue from 8 s: slow, safe teams run out of time
      fight.fatigueAt = 8 * TPS;
      break;
  }
}

export type BossId = 'gatekeeper' | 'hydra';
export interface Floor {
  n: number;
  mods: ModId[];
  boss?: BossId;
  enemy: Build;
  /** who made the enemy build (a player's 7+ win Ranked run, or a bot) */
  by: string;
  /** enemy HP and damage ×ppm from the floor number */
  hpP: number;
  atkP: number;
}
export interface Ghost {
  build: Build;
  by: string;
}
/** weekly Ruler on boss floors: the weak line's heroes deal +15%, last week's most-used line deals −15% */
export interface Ruler {
  weak?: Line;
  resist?: Line;
}
export const RULER_P = P(0.15);

/** enemy scaling by floor [I, tools/sim/tower.ts]: a floor's ghost is a full late-run build, so F1 starts below ×1 */
export const FLOOR_SCALE = { hp0: 0.45, hpStep: 0.035, atk0: 0.5, atkStep: 0.03 };
export const floorHpP = (n: number) => P(FLOOR_SCALE.hp0) + P(FLOOR_SCALE.hpStep) * (n - 1);
export const floorAtkP = (n: number) => P(FLOOR_SCALE.atk0) + P(FLOOR_SCALE.atkStep) * (n - 1);

/** the daily modifier draw: F11-20 get 1 each, from a public seed; within a 5-floor block every modifier differs and no two punish the same archetype */
export function drawMods(season: number | string, day: number): ModId[][] {
  const rng = new Rng(hashSeed('tower-mods', season, day));
  const out: ModId[][] = [];
  for (let n = 1; n <= TOWER_FLOORS; n++) out.push([]);
  for (let b = 10; b < TOWER_FLOORS; b += 5) {
    const used = new Set<string>();
    const pool = [...MODS];
    for (let i = 0; i < 5 && b + i < TOWER_FLOORS; i++) {
      const ok = pool.filter((m) => !MOD_HOSTILE[m] || !used.has(MOD_HOSTILE[m]!));
      const m = rng.pick(ok.length ? ok : pool);
      pool.splice(pool.indexOf(m), 1);
      if (MOD_HOSTILE[m]) used.add(MOD_HOSTILE[m]!);
      out[b + i] = [m];
    }
  }
  return out;
}

/**
 * Today's 20 floors from the ghost pool (players' 7+ win Ranked builds, then bot builds). Same season, day and pool →
 * the same floors. F1-10 use one-line ghosts first (the line wheel); F10 is the Gatekeeper (a Knight, Armored);
 * F20 the Hydra (heals 8% every time you tag).
 */
export function floorsFor(season: number | string, day: number, pool: Ghost[]): Floor[] {
  if (!pool.length) throw new Error('tower: empty ghost pool');
  const rng = new Rng(hashSeed('tower-floors', season, day));
  const mods = drawMods(season, day);
  const knights = pool.filter((g) => g.build.hero === 'knight');
  const out: Floor[] = [];
  for (let n = 1; n <= TOWER_FLOORS; n++) {
    const boss: BossId | undefined = n === 10 ? 'gatekeeper' : n === 20 ? 'hydra' : undefined;
    const g = boss === 'gatekeeper' && knights.length ? rng.pick(knights) : rng.pick(pool);
    const m = boss === 'gatekeeper' ? ['armored' as ModId, ...mods[n - 1]] : mods[n - 1];
    out.push({ n, mods: [...new Set(m)], ...(boss ? { boss } : {}), enemy: g.build, by: g.by, hpP: mulP(floorHpP(n), boss ? P(1.15) : ONE), atkP: floorAtkP(n) });
  }
  return out;
}

// ---------- the climb ----------
export type SupplyRule = 'auto' | 'heartsOnly' | 'none';
export interface TowerHero {
  build: Build;
  seal?: TowerSeal;
  kit?: TowerKit;
}
export interface TowerTeam {
  /** [Lead, second, Finisher]: 3 different heroes */
  heroes: [TowerHero, TowerHero, TowerHero];
  /** the Finisher tags in when the enemy is at or below this share of its HP (ppm); 0 = no swap */
  finisherAt: number;
  supplyRule: SupplyRule;
  /** supplies taken on this climb */
  supplies: { ration: number; spareHeart: number };
}
/** Ration: at a floor start, a hero under half HP heals 30%; Spare Heart: when the last hero falls, the one with the most max HP stands up at 40% [I] */
export const RATION_HEAL = P(0.3);
export const RATION_BELOW = P(0.5);
export const HEART_HP = P(0.4);
export const HYDRA_HEAL = P(0.08);

export type Token =
  | { k: 'carried'; what: 'burn' | 'poison'; n: number }
  | { k: 'fired'; seal: Line; n: number }
  | { k: 'countered'; mod: ModId }
  | { k: 'supply'; what: 'ration' | 'spareHeart'; hero: string }
  | { k: 'boss'; boss: BossId; n: number }
  /** a double KO: the enemy fell with your hero, so it stands again at 1 HP for the next one */
  | { k: 'standing' };
export interface Part {
  hero: string;
  /** HP and enemy HP at the start and the end, and their max (for the line "Pyro led, 72%→0") */
  hp: [number, number];
  maxHp: number;
  foe: [number, number];
  foeMax: number;
  end: 'clear' | 'ko' | 'swap' | 'time';
  tokens: Token[];
  /** everything needed to replay this fight with simulate() */
  seed: number;
  start: [SideStart, SideStart];
  fatigueAt?: number;
  stopAt?: [number, number];
}
export interface FloorLog {
  n: number;
  mods: ModId[];
  boss?: BossId;
  by: string;
  enemy: string;
  cleared: boolean;
  parts: Part[];
}
export interface Climb {
  /** highest floor cleared (0 = none) */
  reached: number;
  floors: FloorLog[];
  used: { ration: number; spareHeart: number };
  /** each hero's HP at the end (0 = down) */
  hp: number[];
}

interface Member {
  i: number;
  h: TowerHero;
  hp: number;
  maxHp: number;
  atkP: number;
  hpP: number;
}

/** max HP of a hero's Tower fighter before gear (same as simulate's start HP) */
function baseMaxHp(b: Build): number {
  const r = simulate(b, b, 1, TOWER_DAY, { start: [{}, {}], stopAt: [ONE, ONE] });
  return r.left!.maxHp[0];
}

export interface ClimbOpts {
  band: Band;
  ruler?: Ruler;
  /** stop after this floor (a practice climb of 1 floor, the taster) */
  upTo?: number;
}

/**
 * Run one climb. `seed` is the climb seed (the server's counted-climb seed, or a practice seed); every fight's seed is
 * derived from it, the floor and the part, so the climb replays exactly.
 */
export function climb(team: TowerTeam, floors: Floor[], seed: number, o: ClimbOpts): Climb {
  const ids = team.heroes.map((h) => h.build.hero);
  if (new Set(ids).size !== 3) throw new Error('tower: a team is 3 different heroes');
  const cap = BAND_CAP[o.band];
  const seals = o.band === 'pure' ? [undefined, undefined, undefined] : team.heroes.map((h) => h.seal);
  const M: Member[] = team.heroes.map((h, i) => {
    const g = o.band === 'pure' ? ONE : Math.min(cap, kitMult(h.kit, h.build.hero));
    const maxHp = Math.max(1, mulP(baseMaxHp(h.build), g));
    return { i, h, hp: maxHp, maxHp, atkP: g, hpP: g };
  });
  const sup = { ration: team.supplies.ration, spareHeart: team.supplies.spareHeart };
  const used = { ration: 0, spareHeart: 0 };
  let cleanFloors = 0;
  const logs: FloorLog[] = [];
  let reached = 0;
  const last = Math.min(o.upTo ?? TOWER_FLOORS, floors.length);
  const holder = (line: Line) => M.findIndex((_, i) => seals[i]?.line === line);
  const alive = () => M.filter((m) => m.hp > 0);

  for (const fl of floors.slice(0, last)) {
    const n = fl.n;
    const log: FloorLog = { n, mods: fl.mods, ...(fl.boss ? { boss: fl.boss } : {}), by: fl.by, enemy: fl.enemy.hero, cleared: false, parts: [] };
    logs.push(log);
    let usedSupply = false;
    // Ration at the floor start (auto): the next hero in, if under half HP
    const firstIn = () => alive()[0];
    const f0 = firstIn();
    if (team.supplyRule === 'auto' && f0 && sup.ration > 0 && f0.hp * ONE < RATION_BELOW * f0.maxHp) {
      sup.ration--;
      used.ration++;
      usedSupply = true;
      f0.hp = Math.min(f0.maxHp, f0.hp + mulP(f0.maxHp, RATION_HEAL));
    }
    const fight: { fatigueAt?: number } = {};
    const foe: SideStart = { hpP: fl.hpP, atkP: fl.atkP };
    for (const m of fl.mods) modStart(m, foe, fight);
    let foeHp = -1; // -1 = full
    let foeMax = 0;
    let carry: { burns: CarryDot[]; poisons: CarryDot[] } = { burns: [], poisons: [] };
    let healCut = ONE;
    let next: SideStart = {};
    let nextTokens: Token[] = [];
    let finisherIn = false;
    let shieldGiven = false;
    let shieldNext = false;
    let activeIdx = M.findIndex((m) => m.hp > 0);
    let cleared = false;
    let entries = 0;
    let foeFrozen = 0;

    let maxParts = MAX_PARTS;
    for (let part = 0; part < maxParts && activeIdx >= 0; part++) {
      const me = M[activeIdx];
      const seal = seals[activeIdx];
      const k = (line: Line) => {
        const i = holder(line);
        return i < 0 ? 0 : sealScale(seals[i]!, n);
      };
      const tokens: Token[] = [...nextTokens];
      nextTokens = [];
      const mine: SideStart = { ...next, hp: me.hp, hpP: me.hpP, atkP: me.atkP };
      next = {};
      // Coin: +1.5% damage per clean floor so far (no supply used), on its holder
      if (seal?.line === 'gold' && cleanFloors > 0) {
        const c = Math.min(mulP(SEAL_C7.coinMax, sealScale(seal, n)), mulP(SEAL_C7.coinStep, sealScale(seal, n)) * cleanFloors);
        mine.atkP = Math.min(cap, mulP(me.atkP, ONE + c));
        tokens.push({ k: 'fired', seal: 'gold', n: Math.round((c * 100) / ONE) });
      }
      // Tick: the holder's top skill starts charged
      if (seal?.line === 'time') {
        mine.topP = mulP(SEAL_C7.tick, sealScale(seal, n));
        tokens.push({ k: 'fired', seal: 'time', n: Math.round((mine.topP * 100) / ONE) });
      }
      // Shield: the next ally to enter after the holder leaves starts with a shield (once a floor)
      if (shieldNext && holder('shield') !== activeIdx) {
        mine.shield = (mine.shield ?? 0) + mulP(mulP(me.maxHp, SEAL_C7.shield), k('shield'));
        shieldNext = false;
        shieldGiven = true;
        tokens.push({ k: 'fired', seal: 'shield', n: mine.shield });
      }
      // Ruler on boss floors
      if (fl.boss && o.ruler) {
        const line = HEROES_BY_ID[me.h.build.hero]?.line;
        if (line && line === o.ruler.weak) mine.atkP = mulP(mine.atkP ?? ONE, ONE + RULER_P);
        if (line && line === o.ruler.resist) mine.atkP = mulP(mine.atkP ?? ONE, ONE - RULER_P);
      }
      const enemy: SideStart = { ...foe, healP: mulP(foe.healP ?? ONE, healCut), burns: carry.burns, poisons: carry.poisons };
      if (foeFrozen) {
        enemy.frozen = foeFrozen;
        foeFrozen = 0;
      }
      if (foeHp >= 0) enemy.hp = foeHp;
      // Riposte: the enemy loses 5% when the holder tags in; Hydra heals 8% on every tag after the first
      if (foeHp >= 0 && foeMax > 0) {
        let hp = foeHp;
        if (seal?.line === 'dodge') {
          const was = hp;
          hp = Math.max(1, hp - mulP(mulP(foeMax, SEAL_C7.riposte), sealScale(seal, n)));
          tokens.push({ k: 'fired', seal: 'dodge', n: was - hp });
        }
        if (fl.boss === 'hydra' && entries > 0) {
          const was = hp;
          hp = Math.min(foeMax, hp + mulP(foeMax, HYDRA_HEAL));
          if (hp > was) tokens.push({ k: 'boss', boss: 'hydra', n: hp - was });
        }
        enemy.hp = hp;
      }
      entries++;
      const fin = team.finisherAt > 0 && !finisherIn && activeIdx !== 2 && M[2].hp > 0 ? team.finisherAt : 0;
      const stopAt: [number, number] = [0, fin];
      const fseed = hashSeed(seed, 'floor', n, part);
      const start: [SideStart, SideStart] = [mine, enemy];
      const r = simulate(me.h.build, fl.enemy, fseed, TOWER_DAY, { start, stopAt, ...(fight.fatigueAt ? { fatigueAt: fight.fatigueAt } : {}) });
      const left = r.left!;
      foeMax = left.maxHp[1];
      const hp0 = Math.min(me.maxHp, mine.hp ?? me.maxHp);
      const foe0 = enemy.hp ?? foeMax;
      me.hp = left.hp[0];
      foeHp = left.hp[1];
      // what the floor's modifiers blocked
      const dealt: Partial<Record<DamageKind, number>> = {};
      let foeHealed = 0;
      for (const e of r.events) {
        if (e.type === 'damage' && e.side === 1) dealt[e.kind] = (dealt[e.kind] ?? 0) + e.amount;
        if (e.type === 'heal' && e.side === 1) foeHealed += e.amount;
      }
      for (const m of fl.mods) {
        const hit = m === 'armored' && (dealt.hit ?? 0) > 0;
        const dot = m === 'purifying' && (dealt.burn ?? 0) + (dealt.poison ?? 0) > 0;
        const dodged = m === 'evasive' && (r.sides?.[1].dodged ?? 0) > 0;
        const regen = m === 'regenerating' && foeHealed > 0;
        const slow = m === 'crumbling' && r.events.some((e) => e.type === 'fatigue');
        if (hit || dot || dodged || regen || slow || m === 'frenzied' || m === 'juggernaut') tokens.push({ k: 'countered', mod: m });
      }
      // a double KO is not a clear (as in the Arena): the next hero finishes the enemy at 1 HP
      const end: Part['end'] = foeHp <= 0 && me.hp > 0 ? 'clear' : me.hp <= 0 ? 'ko' : left.stopped === 1 ? 'swap' : 'time';
      log.parts.push({ hero: me.h.build.hero, hp: [hp0, Math.max(0, me.hp)], maxHp: me.maxHp, foe: [foe0, Math.max(0, foeHp)], foeMax, end, tokens, seed: fseed, start, ...(fight.fatigueAt ? { fatigueAt: fight.fatigueAt } : {}), ...(fin ? { stopAt } : {}) });
      if (foeHp <= 0 && end !== 'clear') {
        foeHp = 1;
        nextTokens.push({ k: 'standing' });
      }
      if (end === 'clear') {
        cleared = true;
        break;
      }
      // the holder leaves: hand-off Seals fire
      carry = { burns: [], poisons: [] };
      if (seal) {
        const s = sealScale(seal, n);
        switch (seal.line) {
          case 'burn': {
            const keep = left.burns[1].slice(-SEAL_C7.igniteStacks).map((d) => ({ dps: d.dps, t: Math.max(1, mulP(d.t, mulP(SEAL_C7.igniteTime, s))) }));
            carry.burns = keep;
            if (keep.length) nextTokens.push({ k: 'carried', what: 'burn', n: keep.length }, { k: 'fired', seal: 'burn', n: keep.length });
            break;
          }
          case 'poison': {
            const keep = left.poisons[1].slice(-SEAL_C7.venomStacks);
            carry.poisons = keep;
            healCut = mulP(healCut, ONE - mulP(SEAL_C7.venomHealCut, s));
            if (keep.length) nextTokens.push({ k: 'carried', what: 'poison', n: keep.length });
            nextTokens.push({ k: 'fired', seal: 'poison', n: Math.round((mulP(SEAL_C7.venomHealCut, s) * 100) / ONE) });
            break;
          }
          case 'ice':
            foeFrozen = Math.max(1, mulP(SEAL_C7.frostTicks, s));
            nextTokens.push({ k: 'fired', seal: 'ice', n: foeFrozen });
            break;
          case 'hit':
            next.charge = ONE + mulP(SEAL_C7.charge, s);
            nextTokens.push({ k: 'fired', seal: 'hit', n: Math.round(((next.charge - ONE) * 100) / ONE) });
            break;
          case 'wind':
            next.hasteP = mulP(SEAL_C7.tailwind, s);
            next.hasteT = SEAL_C7.tailwindTicks;
            nextTokens.push({ k: 'fired', seal: 'wind', n: Math.round((next.hasteP * 100) / ONE) });
            break;
          case 'shield':
            if (!shieldGiven) shieldNext = true;
            break;
          default:
            break;
        }
      }
      // who goes in next
      if (end === 'swap') {
        finisherIn = true;
        activeIdx = 2;
        continue;
      }
      if (me.hp <= 0 && !alive().length && sup.spareHeart > 0 && team.supplyRule !== 'none') {
        const up = [...M].sort((a, b) => b.maxHp - a.maxHp || a.i - b.i)[0];
        up.hp = Math.max(1, mulP(up.maxHp, HEART_HP));
        sup.spareHeart--;
        used.spareHeart++;
        usedSupply = true;
        nextTokens.push({ k: 'supply', what: 'spareHeart', hero: up.h.build.hero });
        maxParts = Math.max(maxParts, part + 2); // the revived hero always gets its fight
      }
      // the next hero standing in relay order; the one who just left comes last (alone after a time-out, or back up
      // after a Spare Heart)
      const order = [0, 1, 2].map((j) => (activeIdx + 1 + j) % 3);
      const nx = order.find((j) => M[j].hp > 0);
      activeIdx = nx ?? -1;
    }
    log.cleared = cleared;
    if (!cleared) break;
    reached = n;
    if (!usedSupply) cleanFloors++;
    // Mend: after each floor, the lowest-HP ally heals
    const mi = holder('heal');
    if (mi >= 0 && M[mi].hp > 0) {
      const low = alive().sort((a, b) => a.hp * b.maxHp - b.hp * a.maxHp || a.i - b.i)[0];
      if (low) low.hp = Math.min(low.maxHp, low.hp + Math.max(1, mulP(mulP(low.maxHp, SEAL_C7.mend), sealScale(seals[mi]!, n))));
    }
    if (n % REST_EVERY === 0) for (const m of alive()) m.hp = Math.min(m.maxHp, m.hp + mulP(m.maxHp, P(REST_HEAL)));
    if (!alive().length) break;
  }
  return { reached, floors: logs, used, hp: M.map((m) => Math.max(0, m.hp)) };
}
