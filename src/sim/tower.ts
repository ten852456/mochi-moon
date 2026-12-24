// Tower (v5.1; v2 rules since 2026-12-01, docs/design/TOWER_MONSTERS.md).
// The team of 3 climbs 20 floors together: each floor is one designed monster (monsters.ts), fought 3 against 1 in the
// order the player sets (front, middle, back) by towerFight.ts. Mini bosses on F5 / F15, grand bosses on F10 / F20.
// HP carries from floor to floor; after every 5th floor the heroes still standing heal to full (the fallen stay down).
// Seals fire when the monster's stagger bar breaks (towerFight.ts BREAK_SEAL); Shield, Mend, Tick and Coin work
// around the fight as before. A Seal links with its line's skills in the wearer's build (sealLink: ×1.25 / ×1.5).
// PvE and off-chain: no Rust port, and combat.ts / the Arena are unchanged. Deterministic: integers (ppm) and Rng only.
// Numbers marked [I] are first guesses for the harness (tools/sim/tower.ts) to tune.
import { MAX_TICKS, TPS, simulate, type SideStart } from './combat';
import { ONE, P, mulP } from './fixed';
import { HEROES_BY_ID } from './heroes';
import { BOSS_OF, MONSTERS_BY_ID, normalsFor, type MonsterKind } from './monsters';
import { Rng, hashSeed } from './rng';
import { towerFight, type BreakSeal, type FightEnd, type TowerFightIn } from './towerFight';
import { FLOOR_CURVE, gearFx, lightP, scaleFloor, type GearFx, type GearSet } from './towerGear';
import { SKILLS } from './skills';
import type { Build, Line } from './types';

export const TOWER_FLOORS = 20;
/** the fight day every Tower fight uses (late-run HP): Tower teams are finished builds */
export const TOWER_DAY = 9;
/** after every REST_EVERY-th floor, the heroes still standing heal to full */
export const REST_EVERY = 5;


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

// ---------- Seal link (owner 2026-12-10, "Seals as synergy") ----------
/**
 * A Seal links with the skills of its own line in the wearer's build: SEAL_LINK_AT[0]+ skills of that line = tier 1,
 * SEAL_LINK_AT[1]+ = tier 2. A linked Seal works × SEAL_LINK_P[tier] on top of sealScale. Tower only (Arena equality).
 */
export const SEAL_LINK_AT = [2, 4] as const;
export const SEAL_LINK_P = [ONE, P(1.25), P(1.5)] as const;
export type SealLinkTier = 0 | 1 | 2;
/** skills of `line` in the build (every copy counts) */
export const lineSkills = (b: Build, line: Line) => b.skills.filter((k) => SKILLS[k.id]?.line === line).length;
export function sealLink(b: Build, line: Line): SealLinkTier {
  const n = lineSkills(b, line);
  return n >= SEAL_LINK_AT[1] ? 2 : n >= SEAL_LINK_AT[0] ? 1 : 0;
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
/** what each modifier does to the floor's enemy (or to the fight) [I]; soft = rules 3 (the three hardest are lighter) */
export function modStart(m: ModId, s: SideStart, fight: { fatigueAt?: number }, soft = false) {
  switch (m) {
    case 'armored': // direct hits deal 25% less; DoTs pass
      s.takeP = { ...s.takeP, hit: mulP(s.takeP?.hit ?? ONE, P(0.75)), ult: mulP(s.takeP?.ult ?? ONE, P(0.75)) };
      break;
    case 'evasive':
      s.dodge = (s.dodge ?? 0) + 3;
      break;
    case 'regenerating':
      s.regenP = (s.regenP ?? 0) + (soft ? P(0.01) : P(0.015));
      break;
    case 'frenzied': // fast all fight; freezes answer it
      s.hasteP = soft ? P(0.2) : P(0.3);
      s.hasteT = MAX_TICKS;
      break;
    case 'juggernaut':
      s.hpP = mulP(s.hpP ?? ONE, P(1.5));
      s.atkP = mulP(s.atkP ?? ONE, P(0.8));
      break;
    case 'glass':
      s.hpP = mulP(s.hpP ?? ONE, P(0.65));
      s.atkP = mulP(s.atkP ?? ONE, soft ? P(1.2) : P(1.3));
      break;
    case 'purifying': // burn and poison deal half
      s.takeP = { ...s.takeP, burn: mulP(s.takeP?.burn ?? ONE, P(0.5)), poison: mulP(s.takeP?.poison ?? ONE, P(0.5)) };
      break;
    case 'crumbling': // fatigue from 8 s: slow, safe teams run out of time
      fight.fatigueAt = 8 * TPS;
      break;
  }
}


export interface Floor {
  n: number;
  mods: ModId[];
  monster: string;
  kind: MonsterKind;
  /** monster HP and damage ×ppm from the floor number */
  hpP: number;
  atkP: number;
  /** 3 = equipment rules (floor curve, softer modifiers); missing = rules 2 */
  rules?: 3;
}
/** 2 = Kit rules (live); 3 = equipment rules (nothing asks for them until every part is merged) */
export type TowerRules = 2 | 3;

/**
 * Monster HP and damage × by floor, rules 2 (tower fight v3, 2026-12-24, docs/design/TOWER_BALANCE.md): F1-5 as in v2
 * (the first climbs stay friendly), F6+ harder and steeper, F20 (×4.4) a wall for the best teams. Tuned with
 * tools/sim/tower-curve.ts.
 */
export const FLOOR_HP: number[] = [1, 1.05, 1.1, 1.15, 0.9, 1.4, 1.5, 1.6, 1.7, 1.85, 2.12, 2.28, 2.44, 2.6, 2.75, 3.15, 3.4, 3.65, 3.9, 4.4];
export const FLOOR_ATK: number[] = [1, 1.035, 1.07, 1.105, 0.95, 1.28, 1.34, 1.41, 1.48, 1.55, 1.7, 1.79, 1.88, 1.98, 2.08, 2.3, 2.42, 2.54, 2.66, 2.85];
/** tower fight v2 (2026-12-10 to 12-24): kept for chain seasons made by a v2 program (`floorsFor(…, { v: 2 })`) */
export const FLOOR_HP_V2: readonly number[] = [1, 1.05, 1.1, 1.15, 0.9, 1.3, 1.36, 1.42, 1.48, 1.55, 1.75, 1.85, 1.95, 2.05, 2.15, 2.4, 2.55, 2.7, 2.85, 3.1];
export const FLOOR_ATK_V2: readonly number[] = [1, 1.035, 1.07, 1.105, 0.95, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.57, 1.64, 1.71, 1.78, 1.95, 2.03, 2.11, 2.19, 2.3];
export const floorHpP = (n: number) => P(FLOOR_HP[Math.max(1, Math.min(TOWER_FLOORS, n)) - 1]);
export const floorAtkP = (n: number) => P(FLOOR_ATK[Math.max(1, Math.min(TOWER_FLOORS, n)) - 1]);
/**
 * The first scale (tower fight v1), kept for two users: rules 3 (equipment, off), whose FLOOR_CURVE (towerGear.ts) was
 * tuned on top of it, and chain seasons made by a program from before tower fight v2 (`floorsFor(…, { v: 1 })`).
 */
export const V1_FLOOR_SCALE = { hpStep: 0.05, atkStep: 0.035 };
const v1HpP = (n: number) => ONE + P(V1_FLOOR_SCALE.hpStep) * (n - 1);
const v1AtkP = (n: number) => ONE + P(V1_FLOOR_SCALE.atkStep) * (n - 1);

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
 * Today's 20 floors: bosses on F5 / F10 / F15 / F20, a normal monster drawn from the floor's pool on the others (never
 * the same one twice in a row). Same season and day → the same floors, for everyone.
 * `v`: the rules 2 floor scale of an older tower fight version, for a chain season made by an older program
 * (GameSeason.tower_version; the program refuses a climb in a season of other rules, the browser shows and replays an
 * old season's climbs with these).
 */
export function floorsFor(season: number | string, day: number, rules: TowerRules = 2, o: { v?: 1 | 2 } = {}): Floor[] {
  const rng = new Rng(hashSeed('tower-floors-v2', season, day));
  const mods = drawMods(season, day);
  const out: Floor[] = [];
  let prev = '';
  for (let n = 1; n <= TOWER_FLOORS; n++) {
    let id = BOSS_OF[n];
    if (!id) {
      const pool = normalsFor(n).map((m) => m.id);
      const ok = pool.filter((x) => x !== prev);
      id = rng.pick(ok.length ? ok : pool);
    }
    prev = id;
    const c = FLOOR_CURVE[n - 1];
    out.push({
      n, mods: mods[n - 1], monster: id, kind: MONSTERS_BY_ID[id].kind,
      ...(rules === 3
        ? { hpP: scaleFloor(v1HpP(n), c), atkP: scaleFloor(v1AtkP(n), c), rules }
        : o.v === 1 ? { hpP: v1HpP(n), atkP: v1AtkP(n) } : o.v === 2 ? { hpP: P(FLOOR_HP_V2[n - 1]), atkP: P(FLOOR_ATK_V2[n - 1]) } : { hpP: floorHpP(n), atkP: floorAtkP(n) }),
    });
  }
  return out;
}

// ---------- the climb ----------
export type SupplyRule = 'auto' | 'heartsOnly' | 'none';
export interface TowerHero {
  build: Build;
  seal?: TowerSeal;
  kit?: TowerKit;
  /** the equipment worn: counts on rules 3 floors only (a Kit counts on rules 2 floors only) */
  gear?: GearSet;
}
export interface TowerTeam {
  /** [front, middle, back]: 3 different heroes; monsters hit the front hero first */
  heroes: [TowerHero, TowerHero, TowerHero];
  supplyRule: SupplyRule;
  /** supplies taken on this climb */
  supplies: { ration: number; spareHeart: number };
}
/** Ration: at a floor start, every hero standing under half HP heals 30% (one Ration); Spare Heart: inside a fight, when the last hero falls, the one with the most max HP stands up at 40% [I] */
export const RATION_HEAL = P(0.3);
export const RATION_BELOW = P(0.5);

export type Token =
  /** link = the Seal's link tier (sealLink) when it is linked */
  | { k: 'fired'; seal: Line; n: number; link?: 1 | 2 }
  | { k: 'countered'; mod: ModId }
  | { k: 'supply'; what: 'ration' | 'spareHeart'; hero: string }
  /** the monster's stagger bar broke n times */
  | { k: 'break'; n: number };

export interface FloorLog {
  n: number;
  mods: ModId[];
  monster: string;
  kind: MonsterKind;
  cleared: boolean;
  end: FightEnd;
  /** length of the fight in ticks */
  ticks: number;
  /** each hero's HP at the start and the end of the floor (0 = down), and their max HP */
  hp: [number[], number[]];
  maxHp: number[];
  /** monster HP at the end and its max */
  foe: number;
  foeMax: number;
  tokens: Token[];
  /** everything needed to replay this fight with towerFight() */
  fight: TowerFightIn;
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
  /** gear multipliers on HP and attack */
  hpP: number;
  atkP: number;
  /** equipment (rules 3), or null on rules 2 (Kit) */
  fx: GearFx | null;
}

/** max HP of a hero's Tower fighter before gear (same as the fight's start HP: hero passives and relics included) */
function baseMaxHp(b: Build): number {
  const r = simulate(b, b, 1, TOWER_DAY, { start: [{}, {}], stopAt: [ONE, ONE] });
  return r.left!.maxHp[0];
}

export interface ClimbOpts {
  band: Band;
  /** stop after this floor (a practice climb of 1 floor, the taster) */
  upTo?: number;
  /** guiding lantern steps per 5-floor zone (towerGear.ts): weaker monsters; never passed for a board column */
  light?: readonly number[];
  /**
   * no Seal link: the chain game, until the devnet program is rebuilt with tower.rs `seal_link` (the program checks a
   * climb with its own engine; the browser replays it with this). Drop it with that redeploy.
   */
  noLink?: boolean;
}

/** Seals that fire on a break (the others work around the fight) */
export const BREAK_LINES = new Set<Line>(['burn', 'poison', 'ice', 'hit', 'wind', 'dodge']);

/**
 * Run one climb. `seed` is the climb seed (the server's counted-climb seed, or a practice seed); every fight's seed is
 * derived from it and the floor, so the climb replays exactly.
 */
export function climb(team: TowerTeam, floors: Floor[], seed: number, o: ClimbOpts): Climb {
  const ids = team.heroes.map((h) => h.build.hero);
  if (new Set(ids).size !== 3) throw new Error('tower: a team is 3 different heroes');
  const cap = BAND_CAP[o.band];
  // the floors decide: rules 3 = equipment, rules 2 = Kit (never both)
  const rules3 = floors[0]?.rules === 3;
  const seals = o.band === 'pure' ? [undefined, undefined, undefined] : team.heroes.map((h) => h.seal);
  const M: Member[] = team.heroes.map((h, i) => {
    const fx = rules3 ? gearFx(h.gear, o.band) : null;
    const g = o.band === 'pure' ? ONE : Math.min(cap, kitMult(h.kit, h.build.hero));
    const hpP = fx ? fx.hpP : g;
    const atkP = fx ? fx.atkP : g;
    const maxHp = Math.max(1, mulP(baseMaxHp(h.build), hpP));
    return { i, h, hp: maxHp, maxHp, hpP, atkP, fx };
  });
  // the team's best Ration charm counts
  const rationP = Math.max(0, ...M.map((m) => m.fx?.ration ?? 0));
  const sup = {
    ration: team.supplyRule === 'auto' ? team.supplies.ration : 0,
    spareHeart: team.supplyRule === 'none' ? 0 : team.supplies.spareHeart,
  };
  const used = { ration: 0, spareHeart: 0 };
  let cleanFloors = 0;
  const logs: FloorLog[] = [];
  let reached = 0;
  const last = Math.min(o.upTo ?? TOWER_FLOORS, floors.length);
  const holder = (line: Line) => M.findIndex((_, i) => seals[i]?.line === line);
  // Seal link: each Seal × its tier's multiplier (from the wearer's build, fixed for the climb)
  const tier = M.map((m, i): SealLinkTier => (seals[i] && !o.noLink ? sealLink(m.h.build, seals[i]!.line) : 0));
  const link = tier.map((t) => SEAL_LINK_P[t]);
  /** the token's link mark: the best tier among the Seals of that line */
  const linked = (line: Line) => {
    const t = Math.max(0, ...M.map((_, i) => (seals[i]?.line === line ? tier[i] : 0)));
    return t ? { link: t as 1 | 2 } : {};
  };
  const alive = () => M.filter((m) => m.hp > 0);

  for (const fl of floors.slice(0, last)) {
    const n = fl.n;
    const tokens: Token[] = [];
    let usedSupply = false;
    // Ration at the floor start: one Ration heals every hero standing under half HP
    const low = alive().filter((m) => m.hp * ONE < RATION_BELOW * m.maxHp);
    if (low.length && sup.ration > 0) {
      sup.ration--;
      used.ration++;
      usedSupply = true;
      for (const m of low) {
        m.hp = Math.min(m.maxHp, m.hp + mulP(m.maxHp, mulP(RATION_HEAL, ONE + rationP)));
        tokens.push({ k: 'supply', what: 'ration', hero: m.h.build.hero });
      }
    }
    const k = (i: number) => mulP(sealScale(seals[i]!, n), link[i]);
    const frontI = M.findIndex((m) => m.hp > 0);
    const heroes = M.map((m, i) => {
      const s = seals[i];
      const start: SideStart = { hp: Math.max(1, m.hp), hpP: m.hpP, atkP: m.atkP };
      // Coin: +1.5% damage per clean floor so far (no supply used)
      if (s?.line === 'gold' && cleanFloors > 0 && m.hp > 0) {
        const c = Math.min(mulP(SEAL_C7.coinMax, k(i)), mulP(SEAL_C7.coinStep, k(i)) * cleanFloors);
        // rules 2 clamps Kit and Coin together; with equipment the Seal works on top of it
        start.atkP = m.fx ? mulP(m.atkP, ONE + c) : Math.min(cap, mulP(m.atkP, ONE + c));
        tokens.push({ k: 'fired', seal: 'gold', n: Math.round((c * 100) / ONE), ...(tier[i] ? { link: tier[i] as 1 | 2 } : {}) });
      }
      // Tick: the holder's top skill starts charged
      if (s?.line === 'time' && m.hp > 0) {
        start.topP = mulP(SEAL_C7.tick, k(i));
        tokens.push({ k: 'fired', seal: 'time', n: Math.round((start.topP * 100) / ONE), ...(tier[i] ? { link: tier[i] as 1 | 2 } : {}) });
      }
      return { build: m.h.build, start, ...(m.fx && Object.keys(m.fx.fight).length ? { gear: m.fx.fight } : {}), ...(m.hp <= 0 ? { down: true } : {}) };
    });
    // Shield: the front hero starts every floor with a shield (while its holder stands)
    const si = holder('shield');
    if (si >= 0 && M[si].hp > 0 && frontI >= 0) {
      const sh = Math.max(1, mulP(mulP(M[frontI].maxHp, SEAL_C7.shield), k(si)));
      heroes[frontI].start.shield = sh;
      tokens.push({ k: 'fired', seal: 'shield', n: sh, ...(tier[si] ? { link: tier[si] as 1 | 2 } : {}) });
    }
    const fight: { fatigueAt?: number } = {};
    const light = lightP(o.light, n);
    const foe: SideStart = light === ONE ? { hpP: fl.hpP, atkP: fl.atkP } : { hpP: scaleFloor(fl.hpP, light), atkP: scaleFloor(fl.atkP, light) };
    for (const m of fl.mods) modStart(m, foe, fight, fl.rules === 3);
    const breakSeals: BreakSeal[] = M.flatMap((_, i) => {
      const s = seals[i];
      return s && BREAK_LINES.has(s.line) ? [{ slot: i, line: s.line, scale: k(i) }] : [];
    });
    const input: TowerFightIn = {
      heroes, monster: fl.monster, foe, day: TOWER_DAY, seed: hashSeed(seed, 'floor', n),
      ...(fight.fatigueAt ? { fatigueAt: fight.fatigueAt } : {}),
      ...(breakSeals.length ? { seals: breakSeals } : {}),
      ...(sup.spareHeart > 0 ? { hearts: sup.spareHeart } : {}),
    };
    const hp0 = M.map((m) => Math.max(0, m.hp));
    const r = towerFight(input, { events: false });
    M.forEach((m, i) => {
      m.hp = r.hp[i];
      m.maxHp = r.maxHp[i];
    });
    for (const w of r.hearts) {
      sup.spareHeart--;
      used.spareHeart++;
      usedSupply = true;
      tokens.push({ k: 'supply', what: 'spareHeart', hero: M[w].h.build.hero });
    }
    if (r.breaks) tokens.push({ k: 'break', n: r.breaks });
    for (const [line, times] of Object.entries(r.sealsFired)) tokens.push({ k: 'fired', seal: line as Line, n: times, ...linked(line as Line) });
    // what the floor's modifiers blocked
    const s = r.seen;
    for (const m of fl.mods) {
      const hit = m === 'armored' && (s.dealt.hit ?? 0) > 0;
      const dot = m === 'purifying' && (s.dealt.burn ?? 0) + (s.dealt.poison ?? 0) > 0;
      const dodged = m === 'evasive' && s.foeDodged > 0;
      const regen = m === 'regenerating' && s.foeHealed > 0;
      const slow = m === 'crumbling' && s.fatigue;
      if (hit || dot || dodged || regen || slow || m === 'frenzied' || m === 'juggernaut') tokens.push({ k: 'countered', mod: m });
    }
    const cleared = r.end === 'clear';
    logs.push({
      n, mods: fl.mods, monster: fl.monster, kind: fl.kind, cleared, end: r.end, ticks: r.ticks,
      hp: [hp0, M.map((m) => Math.max(0, m.hp))], maxHp: M.map((m) => m.maxHp), foe: r.foeHp, foeMax: r.foeMax, tokens, fight: input,
    });
    if (!cleared) break;
    reached = n;
    if (!usedSupply) cleanFloors++;
    // Mend: after each floor, the lowest-HP ally heals
    const mi = holder('heal');
    if (mi >= 0 && M[mi].hp > 0) {
      const lowest = alive().sort((a, b) => a.hp * b.maxHp - b.hp * a.maxHp || a.i - b.i)[0];
      if (lowest) lowest.hp = Math.min(lowest.maxHp, lowest.hp + Math.max(1, mulP(mulP(lowest.maxHp, SEAL_C7.mend), k(mi))));
    }
    // every 5th floor: the heroes still standing heal to full; the fallen stay down
    if (n % REST_EVERY === 0) for (const m of alive()) m.hp = m.maxHp;
    if (!alive().length) break;
  }
  return { reached, floors: logs, used, hp: M.map((m) => Math.max(0, m.hp)) };
}

/** re-run one floor of a climb log in full (with events) for the replay and the scene */
export const replayFloor = (f: FloorLog) => towerFight(f.fight);
/** the fight's length in seconds, one decimal */
export const fightSecs = (f: FloorLog) => Math.round((Math.min(f.ticks, MAX_TICKS) * 10) / TPS) / 10;
