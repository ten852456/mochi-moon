// Tower v2 fight: 3 heroes against one monster (docs/design/TOWER_MONSTERS.md).
//
// The hero side follows simulate() in combat.ts rule for rule (it reuses makeFighter, so a build is set up exactly as in
// the Arena: cooldowns, connect bonuses, triggers, engines, marks, relics, hero passives and ultimates). Every hero's foe
// is the monster. What is new: the monster (moves on cooldowns, timed and HP ultimates), the stagger bar, heals and
// shields shared with allies, Seals that fire on a break, and the Spare Heart inside the fight.
//
// combat.ts is unchanged (it only exports its helpers), so Arena fights, SIM_VERSION and the TS → Rust parity stay as
// they are. A fix to a shared fighter rule in simulate() must be copied here by hand (the hero half of this file).
// PvE and off-chain: no Rust port. Deterministic: integers (ppm) and Rng only, no DOM / Node.
import {
  CTL_IMMUNE, CTL_MIN_T, ENGINE_GAP, MAX_CHAIN, MAX_FREEZE_TICKS, MAX_TICKS, NO_REFLECT, REACT_MIN, SHAKE_OFF, SLOW_CAP_P, THORNS_TICKS,
  TPS, TRIGGER_GAP, TRIGGER_GAP_MAX, ULT_MIN_T, FREEZE_DR_DECAY, dodgeCap, dotLeft, drOf, dps, emptyStat, freezeCap, hpFor, makeFighter,
  PICK_NUM, mulAll, sum, type Block, type Dot, type Fighter, type PickSide, type SideStart,
} from './combat';
import { ONE, P, ceilDiv, mulP, rdiv } from './fixed';
import { HEROES_BY_ID, ULT_LV2_POW, inLine, ultPow, ultTrig, type HookFighter } from './heroes';
import { MONSTERS_BY_ID, type MonsterDef, type MonsterMove, type MonsterUlt, type MoveFx } from './monsters';
import { Rng } from './rng';
import { SKILLS, TIME_CAP_S, execNode, lvOf, nodeOf, rarityOf, type Ctx, type FighterView } from './skills';
import type { GearFight } from './towerGear';
import { T } from './tuning';
import type { BlockStat, Build, DamageKind, Fx, Line, StatusKind } from './types';

/** Bump when Tower fight rules or monster numbers change: saved climbs no longer replay the same. */
/** 2: the floor scale of 2026-12-10 (tower.ts FLOOR_HP / FLOOR_ATK; the Rust engine and the chain game still have v1) */
export const TOWER_FIGHT_VERSION = 3;

// ---------- rules [I] ----------
/** an AoE move hits each hero standing for this share of its damage */
export const AOE_SHARE = P(0.6);
/** global monster scale on top of monsters.ts (one knob for the harness): max HP and damage */
export const MONSTER_HP = P(2.2);
export const MONSTER_ATK = P(3);
/** heals and shields a hero makes also go to each ally standing at this share */
export const ALLY_SHARE = P(0.5);
/** stagger bar size: share of the monster's max HP worth of normal-line damage */
export const BAR_SHARE: Record<MonsterDef['kind'], number> = { normal: P(0.5), mini: P(0.45), grand: P(0.45) };
/** how much a weak / resisted line fills the bar */
export const BAR_WEAK = P(2);
export const BAR_RESIST = P(0.25);
/** freeze / delay that lands on the monster fills this share of the bar per second of control (× the line) */
export const BAR_CTL = P(0.03);
/** the bar drains this share of its size a second after BAR_IDLE without filling */
export const BAR_DRAIN = P(0.05);
export const BAR_IDLE = 3 * TPS;
/** a monster winding up a timed ultimate is open: hits fill the bar ×this (the window to interrupt it) */
export const BAR_WINDUP = P(2.5);
/** a broken bar's next size ×this */
export const BAR_GROW = P(1.5);
/** staggered: no moves for this long, damage taken ×(1 + STAGGER_TAKE) */
export const STAGGER_TICKS = 4 * TPS;
export const STAGGER_TAKE = P(0.3);
/** fatigue starts here in a Tower fight (a boss fight is longer than an Arena fight); the monster takes ×3 */
export const TOWER_FATIGUE = 60 * TPS;
export const FATIGUE_MONSTER = 3;
/** Spare Heart: the hero with the most max HP stands up at this share */
export const HEART_HP = P(0.4);

/** Seals on a break (C7 values, × the Seal's scale). Shield / Mend / Tick / Coin work outside the fight (tower.ts). */
export const BREAK_SEAL = {
  igniteStacks: 4, igniteDps: P(0.01), igniteSecs: 4,
  venomStacks: 3, venomDps: P(0.006), venomSecs: 6, venomHealCut: P(0.2),
  frostTicks: 8,
  charge: P(0.4),
  tailwind: P(0.2), tailwindSecs: 3,
  riposte: P(0.05),
};

// ---------- input / output ----------
export interface TowerHeroIn {
  build: Build;
  /** HP, gear (hpP / atkP), Seal start effects (shield, topP, atkP) */
  start?: SideStart;
  /** what the hero's equipment does inside the fight (towerGear.ts) */
  gear?: GearFight;
  /** fell on an earlier floor: stays down (a Spare Heart can still raise them) */
  down?: boolean;
  // ----- heroes of the new town (src/shared/heroTower.ts); the old Tower passes none of these, so its fights are unchanged -----
  /** a Hexagon build: combos, runes, passives and the lasting effect of the Ultimate, as in the Hex Arena */
  pick?: PickSide;
  /**
   * The hero's own stats. Then every number on a card grows with one of them (statScale): Hit, Burn and Poison with
   * Attack, Shield and Reflect with Defense, Heal with HP. Control, Dodge and cooldowns never grow. A part of a hit that
   * is a share of shield, reflect, burn or poison is not raised again (that already grew).
   */
  stats?: { hp: number; atk: number; def: number };
  /** traits: every skill starts half charged; stands up once in each fight */
  half?: boolean;
  revive?: boolean;
}
export interface BreakSeal {
  /** the holder's slot (index in heroes); the Seal fires only while the holder stands */
  slot: number;
  line: Line;
  /** ppm of its C7 value (tower.ts sealScale) */
  scale: number;
}
export interface TowerFightIn {
  /** front → back */
  heroes: TowerHeroIn[];
  monster: string;
  /** floor scale and modifiers (hpP, atkP, takeP, dodge, regenP, hasteP) */
  foe: SideStart;
  day: number;
  seed: number;
  fatigueAt?: number;
  seals?: BreakSeal[];
  hearts?: number;
  /** a hero's HP in stats, in place of the day's: the unit of the monster's numbers; and the monster's Defense */
  unit?: number;
  foeDef?: number;
}

/** 10 points of Attack or Defense, or 100 of HP, are worth the number on the card once */
export const STAT_UNIT = { atk: 10, def: 10, hp: 100 };
/** Defense that halves a hit; Burn and Poison meet half the Defense, a piercing hit only the share it does not pierce */
export const DEF_HALF = 500;
export const DOT_DEF = P(0.5);
/** the revive trait: HP share they stand up with */
export const REVIVE_HP = P(0.3);

export interface TSnap {
  /** heroes 0..2, then the monster (index 3) */
  hp: number[];
  sh: number[];
  fx: Fx[];
  /** stagger bar, its size, staggered ticks left */
  bar: [number, number, number];
  /** display only: each hero's ultimate progress in % (-1 = no ultimate, 101 = used), then each monster ultimate's (timed: cooldown %, 100 while winding up; hp: HP shares already fired) */
  ult: number[];
}
/** w = who the event is about: hero slot 0..2, 3 = the monster, -1 = nobody */
export type TowerEvent = { t: number; w: number; s: TSnap } & (
  | { type: 'cast'; skill: string; lv: number; idx: number; echo?: boolean; from?: number; star3?: boolean; epic?: boolean; react?: boolean }
  /** by = who dealt it (-1 = fatigue) */
  | { type: 'damage'; amount: number; blocked: number; src: string; kind: DamageKind; by: number }
  /** share = it came from an ally's heal / shield */
  | { type: 'shield'; amount: number; share?: boolean }
  | { type: 'heal'; amount: number; share?: boolean }
  | { type: 'status'; status: StatusKind; value: number }
  | { type: 'fatigue'; amount: number }
  | { type: 'ult'; hero: string; lv: number }
  /** a monster move or ultimate landed on these hero slots */
  | { type: 'move'; move: string; ult?: boolean; targets: number[] }
  | { type: 'windup'; ult: string; ticks: number }
  | { type: 'interrupt'; ult: string }
  | { type: 'break'; ticks: number; n: number }
  | { type: 'recover' }
  | { type: 'seal'; line: Line }
  | { type: 'heart' }
  | { type: 'end'; end: FightEnd }
);
export type FightEnd = 'clear' | 'wipe' | 'time';

export interface TowerFightOut {
  v: number;
  end: FightEnd;
  ticks: number;
  /** each hero's HP at the end (0 = down) and max HP */
  hp: number[];
  maxHp: number[];
  foeHp: number;
  foeMax: number;
  breaks: number;
  /** slot raised by a Spare Heart, in order */
  hearts: number[];
  /** Seals fired on breaks (line → times) */
  sealsFired: Partial<Record<Line, number>>;
  /** what the floor's modifiers saw: damage the monster took per kind, HP it healed, hits it dodged, fatigue reached */
  seen: { dealt: Partial<Record<DamageKind, number>>; foeHealed: number; foeDodged: number; fatigue: boolean };
  stats: BlockStat[][];
  init: TSnap;
  events: TowerEvent[];
}

// ---------- fighters ----------
interface TDot extends Dot {
  /** who applied it (fighter index) */
  by: number;
}
type TF = Omit<Fighter, 'burns' | 'poisons'> & { w: number; burns: TDot[]; poisons: TDot[] };

interface MoveState { m: MonsterMove; cd: number; prog: number; times: number }
interface UltState { u: MonsterUlt; cd: number; prog: number; wind: number; done: number }

/**
 * opts.digest (tests only): called at the end of every tick with the full decision state as integers, so the Rust
 * engine (onchain/engine/mochi-engine/src/tower_fight.rs) can be compared tick by tick. Layout: digestRow below.
 */
export function towerFight(input: TowerFightIn, opts: { events?: boolean; digest?: (row: number[]) => void } = {}): TowerFightOut {
  const def = MONSTERS_BY_ID[input.monster];
  if (!def) throw new Error(`tower: no monster ${input.monster}`);
  if (!input.heroes.length || input.heroes.length > 3) throw new Error('tower: 1 to 3 heroes');
  const day = input.day;
  const base = input.unit ?? hpFor(day); // a hero's base HP: the unit of monster numbers
  const mBase = mulP(base, MONSTER_ATK); // monster damage unit
  const rng = new Rng(input.seed);
  const keep = opts.events !== false;
  const events: TowerEvent[] = [];
  let t = 0;

  const H: TF[] = input.heroes.map((h, i) => ({ ...(makeFighter(h.build, 0, day, h.pick) as unknown as TF), w: i }));
  /** card number → fight number, ppm (ONE without stats) */
  const scaleOf = (f: TF, k: 'atk' | 'def' | 'hp') => { const s = f.w < 3 ? input.heroes[f.w]?.stats : undefined; return s ? rdiv(s[k] * ONE, STAT_UNIT[k]) : ONE; };
  const grow = (f: TF, k: 'atk' | 'def' | 'hp', n: number) => { const s = scaleOf(f, k); return s === ONE || n <= 0 ? n : Math.max(1, mulP(n, s)); };
  const defOf = (f: TF) => (isM(f) ? input.foeDef : input.heroes[f.w]?.stats?.def) ?? 0;
  /** max HP in card numbers, for effects that turn HP into a card number */
  const cardHp = H.map((f) => f.maxHp);
  const revives = new Set<number>(input.heroes.flatMap((h, i) => (h.revive ? [i] : [])));
  const M: TF = { ...(makeFighter({ hero: `m:${def.id}`, skills: [] }, 1, day) as unknown as TF), w: 3 };
  M.maxHp = M.hp = Math.max(1, mulP(mulP(base, P(def.hp)), MONSTER_HP));
  const ALL: TF[] = [...H, M];
  const byW = (w: number): TF | undefined => (w === 3 ? M : H[w]);
  const standing = () => H.filter((h) => h.hp > 0);
  const front = () => standing()[0];
  const back = () => { const s = standing(); return s[s.length - 1]; };
  const isM = (f: TF) => f === M;
  /** a hero's equipment; the monster has none */
  const gearOf = (f: TF): GearFight | undefined => (isM(f) ? undefined : input.heroes[f.w]?.gear);
  /** a hero's foe is the monster; the monster's foe (for hooks and views) is the front hero */
  const foeOf = (f: TF): TF => (isM(f) ? (front() ?? H[0]) : M);

  // monster state
  const moves: MoveState[] = def.moves.map((m) => {
    const cd = Math.max(1, rdiv(P(m.cd) * TPS, ONE));
    const first = m.first !== undefined ? Math.max(1, rdiv(P(m.first) * TPS, ONE)) : cd;
    return { m, cd, prog: (cd - Math.min(cd, first)) * ONE, times: m.times ?? 1 };
  });
  const ults: UltState[] = (def.ults ?? []).map((u) => ({ u, cd: Math.max(1, rdiv(P(u.cd ?? 20) * TPS, ONE)), prog: 0, wind: 0, done: 0 }));
  let bar = 0;
  let barMax = Math.max(1, mulP(M.maxHp, BAR_SHARE[def.kind]));
  let lastFill = 0;
  let staggerT = 0;
  let breaks = 0;
  let hearts = input.hearts ?? 0;
  const raised: number[] = [];
  const sealsFired: Partial<Record<Line, number>> = {};
  const seen = { dealt: {} as Partial<Record<DamageKind, number>>, foeHealed: 0, foeDodged: 0, fatigue: false };
  const weak = new Set<string>(def.weak);
  const resist = new Set<string>(def.resist);

  const fx = (f: TF): Fx => ({
    g: rdiv(sum(f.growth), ONE), c: f.charge / ONE, th: sum(f.thorns), sf: f.ctlKeep < ONE ? 1 : 0, b: dps(f.burns), fr: f.frozen,
    sl: f.slowT > 0 ? rdiv(f.slowP * 100, ONE) : 0, slt: f.slowT, dg: f.dodge, p: dps(f.poisons),
    hs: f.hasteT > 0 ? rdiv(f.hasteP * 100, ONE) : 0, hst: f.hasteT,
  });
  const snap = (): TSnap => ({
    hp: ALL.map((f) => Math.max(0, f.hp)), sh: ALL.map((f) => f.shield), fx: ALL.map(fx), bar: [bar, barMax, staggerT],
    ult: [...H.map(ultPct), ...ults.map((u) => (u.u.kind === 'hp' ? u.done : u.wind > 0 ? 100 : Math.min(99, rdiv(u.prog * 100, u.cd * ONE))))],
  });
  type Body = TowerEvent extends infer E ? (E extends unknown ? Omit<E, 't' | 'w' | 's'> : never) : never;
  const emit = (f: TF | null, e: Body) => {
    if (keep) events.push({ ...e, t, w: f ? f.w : -1, s: snap() } as TowerEvent);
  };
  const view = (x: TF): FighterView => ({
    hp: x.hp, maxHp: x.maxHp, shield: x.shield, frozen: x.frozen > 0, slowed: x.slowT > 0, hero: x.hero,
    thorns: sum(x.thorns), growthP: sum(x.growth), burnLeft: dotLeft(x.burns), burnStacks: x.burns.length,
    poisonLeft: dotLeft(x.poisons), dodge: x.dodge,
  });
  const lineOf = (f: TF): string => HEROES_BY_ID[f.hero]?.line ?? 'none';
  const hookApi = (f: TF): HookFighter => ({
    get hero() { return f.hero; },
    get hp() { return f.hp; },
    get maxHp() { return f.maxHp; },
    get shield() { return f.shield; },
    get foeSlowed() { return foeOf(f).slowT > 0; },
    get foeFrozen() { return foeOf(f).frozen > 0; },
    flags: f.flags,
    grow(n) { f.growth.push({ v: n * ONE, idx: -1 }); },
    thorns(n, permanent = false) {
      f.thorns.push({ v: grow(f, 'def', n), idx: -1, ...(permanent ? {} : { until: t + THORNS_TICKS }) });
      emit(f, { type: 'status', status: 'thorns', value: sum(f.thorns) });
    },
    addShield(n) { giveShield(f, grow(f, 'def', n), null, false); },
    status(kind: StatusKind, value: number) { emit(f, { type: 'status', status: kind, value }); },
    dodge(n) { addDodge(f, n); },
    shedPoison() {
      if (!f.poisons.length) return;
      let k = 0;
      f.poisons.forEach((x, i) => { if (x.dps > f.poisons[k].dps) k = i; });
      f.poisons.splice(k, 1);
      emit(f, { type: 'status', status: 'cleanse', value: 1 });
    },
    poisonFoe(d, secs) { addPoison(foeOf(f), grow(f, 'atk', d), P(secs), -1, f); },
    woundFoe(pct, secs) {
      const foe = foeOf(f);
      if (foe.hp <= 0) return;
      const p = P(pct);
      foe.woundP = foe.woundT > 0 ? Math.max(foe.woundP, p) : p;
      foe.woundT = Math.max(foe.woundT, rdiv(P(secs) * TPS, ONE));
    },
  });

  function applyStart(f: TF, s: SideStart) {
    if (s.hpP !== undefined) f.maxHp = Math.max(1, mulP(f.maxHp, s.hpP));
    f.hp = s.hp !== undefined ? Math.max(1, Math.min(f.maxHp, s.hp)) : f.maxHp;
    if (s.atkP !== undefined) f.atkP = s.atkP;
    if (s.takeP) f.takeP = s.takeP;
    if (s.healP !== undefined) f.healP = s.healP;
    if (s.regenP) f.regenP = s.regenP;
    if (s.shield) f.shield += s.shield;
    if (s.dodge) addDodge(f, s.dodge);
    if (s.frozen) { f.frozen = s.frozen; f.frozenTotal += s.frozen; }
    if (s.hasteP && s.hasteT) { f.hasteP = s.hasteP; f.hasteT = s.hasteT; }
    if (s.charge && s.charge > ONE) { f.charge = s.charge; f.chargeHits = 1; f.chargeIdx = -1; }
    const top = f.blocks[0];
    if (s.topP && top) top.prog = Math.max(top.prog, mulP(top.cd, s.topP) * ONE);
  }

  /**
   * owner = the attacker's block that gets credit (-1 = none); by = the attacker (null = fatigue); line = the line that
   * fills the stagger bar when the monster is hit.
   */
  function deal(target: TF, amount: number, shieldable: boolean | number, src: string, kind: DamageKind, owner = -1, bonusPart = 0, by: TF | null = null, line = 'none') {
    if (amount <= 0 || target.hp <= 0) return;
    const atk = kind === 'fatigue' || !by ? undefined : by.atkP;
    let m = mulAll(atk ?? ONE, target.takeP?.[kind] ?? ONE);
    if (isM(target) && staggerT > 0 && kind !== 'fatigue') m = mulP(m, ONE + STAGGER_TAKE);
    const gear = kind === 'fatigue' || !by ? undefined : isM(target) ? gearOf(by) : kind === 'hit' && isM(by) ? gearOf(target) : undefined;
    if (gear && isM(target)) {
      if (gear.boss && def.kind !== 'normal') m = mulP(m, ONE + gear.boss);
      if (gear.normal && def.kind === 'normal') m = mulP(m, ONE + gear.normal);
      if (gear.stagger && staggerT > 0) m = mulP(m, ONE + gear.stagger);
    } else if (gear) {
      // armour: less damage from the monster's hits (its burn and poison ticks are not reduced)
      if (gear.front && target === front()) m = mulP(m, ONE - gear.front);
      if (gear.low && target.hp * 2 < target.maxHp) m = mulP(m, ONE - gear.low);
    }
    if (m !== ONE) amount = m > 0 ? Math.max(1, mulP(amount, m)) : 0;
    if (amount <= 0) return;
    const share = shieldable === true ? ONE : shieldable === false ? 0 : shieldable;
    const armour = kind === 'fatigue' ? 0 : mulP(defOf(target), kind === 'burn' || kind === 'poison' ? DOT_DEF : share);
    if (armour > 0) amount = Math.max(1, rdiv(amount * DEF_HALF, DEF_HALF + armour));
    if (by && kind !== 'fatigue') by.dealtTotal += amount;
    let blocked = 0;
    if (share > 0 && target.shield > 0) {
      blocked = Math.min(target.shield, mulP(amount, share));
      target.shield -= blocked;
    }
    target.hp -= amount - blocked;
    if (isM(target)) seen.dealt[kind] = (seen.dealt[kind] ?? 0) + amount;
    if (blocked > 0 && by && target.relics.has('spikedshield') && !NO_REFLECT.has(kind)) {
      const back = mulP(blocked, P(T['relic.spikedshield']));
      if (back > 0) deal(by, back, true, 'thorns', 'thorns', -1, 0, target, lineOf(target));
    }
    const st = by?.stats[owner];
    if (st) {
      st.d += amount;
      st.bd += Math.min(amount, bonusPart);
    }
    const undying = target.hp <= 0 && target.hero === 'berserker' && target.ultLv > 0 && !target.ultDone;
    if (undying) target.hp = 1;
    emit(target, { type: 'damage', amount: amount - blocked, blocked, src, kind, by: by ? by.w : -1 });
    if (undying) fireUlt(target);
    target.hooks.onDamaged?.(hookApi(target), amount - blocked, kind);
    if (isM(target) && by && !isM(by) && kind !== 'fatigue') fill(amount, line, by);
    if (kind === 'hit' && by?.pick?.leech && by.hp > 0) pickHeal(by, mulP(amount, by.pick.leech));
    if (target.pick?.wind && !target.windDone && target.hp > 0 && target.hp < mulP(target.maxHp, PICK_NUM.windAt)) {
      target.windDone = true;
      pickHeal(target, mulP(target.maxHp, PICK_NUM.windHeal));
    }
  }
  /** the Hexagon passives give HP back to their owner only */
  function pickHeal(f: TF, n: number) {
    const h = Math.min(n, f.maxHp - f.hp);
    if (h <= 0) return;
    f.hp += h;
    emit(f, { type: 'heal', amount: h });
  }

  // ---------- stagger ----------
  const lineMult = (line: string) => (weak.has(line) ? BAR_WEAK : resist.has(line) ? BAR_RESIST : ONE);
  /** by = the hero who fills it (their bar charm counts), or null */
  function fill(n: number, line: string, by: TF | null) {
    if (staggerT > 0 || M.hp <= 0 || n <= 0) return;
    const charm = by ? gearOf(by)?.bar : undefined;
    if (charm) n = mulP(n, ONE + charm);
    const m = lineMult(line);
    bar += Math.max(1, mulP(n, ults.some((u) => u.wind > 0) ? mulP(m, BAR_WINDUP) : m));
    lastFill = t;
    if (bar >= barMax) breakBar();
  }
  /** control that landed on the monster fills the bar too */
  const fillCtl = (ticks: number, line: string, by: TF | null) => fill(rdiv(mulP(barMax, BAR_CTL) * ticks, TPS), line, by);
  function breakBar() {
    breaks++;
    bar = 0;
    barMax = mulP(barMax, BAR_GROW);
    staggerT = STAGGER_TICKS;
    for (const u of ults) {
      if (u.u.kind !== 'timed') continue;
      if (u.wind > 0) {
        u.wind = 0;
        emit(M, { type: 'interrupt', ult: u.u.id });
      }
      u.prog = 0;
    }
    emit(M, { type: 'break', ticks: staggerT, n: breaks });
    for (const s of input.seals ?? []) fireSeal(s);
  }
  function fireSeal(s: BreakSeal) {
    const holder = H[s.slot];
    if (!holder || holder.hp <= 0 || M.hp <= 0) return;
    const k = s.scale;
    let fired = true;
    switch (s.line) {
      case 'burn':
        for (let i = 0; i < BREAK_SEAL.igniteStacks; i++) addBurn(M, Math.max(1, mulP(mulP(base, BREAK_SEAL.igniteDps), k)), P(BREAK_SEAL.igniteSecs), -1, holder);
        break;
      case 'poison':
        for (let i = 0; i < BREAK_SEAL.venomStacks; i++) addPoison(M, Math.max(1, mulP(mulP(base, BREAK_SEAL.venomDps), k)), P(BREAK_SEAL.venomSecs), -1, holder);
        M.healP = mulP(M.healP ?? ONE, ONE - mulP(BREAK_SEAL.venomHealCut, k));
        break;
      case 'ice':
        staggerT += Math.max(1, mulP(BREAK_SEAL.frostTicks, k));
        break;
      case 'hit': {
        const c = ONE + mulP(BREAK_SEAL.charge, k);
        for (const h of standing()) if (c >= h.charge) { h.charge = c; h.chargeHits = 1; h.chargeIdx = -1; emit(h, { type: 'status', status: 'charge', value: c / ONE }); }
        break;
      }
      case 'wind':
        for (const h of standing()) addHaste(h, mulP(BREAK_SEAL.tailwind, k), P(BREAK_SEAL.tailwindSecs));
        break;
      case 'dodge':
        deal(M, Math.max(1, mulP(mulP(M.maxHp, BREAK_SEAL.riposte), k)), false, 'riposte', 'hit', -1, 0, holder);
        break;
      default:
        fired = false;
    }
    if (fired) {
      sealsFired[s.line] = (sealsFired[s.line] ?? 0) + 1;
      emit(holder, { type: 'seal', line: s.line });
    }
  }

  // ---------- heals, shields (shared with allies) ----------
  const meltShield = (f: TF, n: number) => ((f.burns.length || f.poisons.length) && n > 0 ? Math.max(1, mulP(n, P(T['burn.shield']))) : n);
  /** a shield on f; st = the block credited; share = also give ALLY_SHARE of it to each ally standing */
  function giveShield(f: TF, n: number, st: BlockStat | null, melt = true, share = true) {
    if (n <= 0 || f.hp <= 0) return;
    const got = melt ? meltShield(f, n) : n;
    f.shield += got;
    f.shieldGot += got;
    if (st) st.sh += got;
    emit(f, { type: 'shield', amount: got });
    if (share && !isM(f))
      for (const a of standing()) {
        if (a === f) continue;
        const s = meltShield(a, mulP(n, ALLY_SHARE));
        if (s <= 0) continue;
        a.shield += s;
        emit(a, { type: 'shield', amount: s, share: true });
      }
  }
  /** healing f gets (its own cuts): the monster's thorns, poison on it, wounds, the Tower heal share */
  function healCut(f: TF, n: number) {
    let m = ONE;
    const foe = foeOf(f);
    if (foe.thorns.length) m = mulP(m, foe.thornsHeal);
    if (f.poisons.length) m = mulP(m, P(T['poison.heal']));
    if (f.woundT > 0) m = mulP(m, ONE - f.woundP);
    if (f.healP !== undefined) m = mulP(m, f.healP);
    return m === ONE ? n : m > 0 ? Math.max(1, mulP(n, m)) : 0;
  }
  function shareHeal(f: TF, n: number) {
    if (isM(f)) return;
    for (const a of standing()) {
      if (a === f) continue;
      const h = Math.min(healCut(a, mulP(n, ALLY_SHARE)), a.maxHp - a.hp);
      if (h > 0) {
        a.hp += h;
        emit(a, { type: 'heal', amount: h, share: true });
      }
    }
  }

  // ---------- statuses ----------
  function addBurn(foe: TF, d: number, secsP: number, idx: number, by: TF) {
    if (foe.hp <= 0) return;
    foe.burns.push({ dps: d, t: rdiv(secsP * TPS, ONE), idx, by: by.w });
    emit(foe, { type: 'status', status: 'burn', value: dps(foe.burns) });
  }
  function addPoison(foe: TF, d: number, secsP: number, idx: number, by: TF) {
    if (foe.hp <= 0) return;
    foe.poisons.push({ dps: d, t: rdiv(secsP * TPS, ONE), idx, by: by.w });
    emit(foe, { type: 'status', status: 'poison', value: dps(foe.poisons) });
  }
  function addDodge(f: TF, n: number) {
    f.dodge = Math.min(isM(f) ? T['dodge.cap'] + 3 : dodgeCap(f.hero, [...f.relics]), f.dodge + n);
    emit(f, { type: 'status', status: 'dodge', value: f.dodge });
  }
  function addHaste(f: TF, pctP: number, secsP: number) {
    if (f.relics.has('tailspin')) [pctP, secsP] = [pctP + 100_000, secsP + P(T['relic.tailspin'])];
    f.hasteP = Math.min(P(T['haste.cap']), f.hasteT > 0 ? Math.max(f.hasteP, pctP) : pctP);
    f.hasteT = Math.max(f.hasteT, rdiv(secsP * TPS, ONE));
    emit(f, { type: 'status', status: 'haste', value: rdiv(f.hasteP * 100, ONE) });
  }
  function addWound(foe: TF, pctP: number, secsP: number) {
    foe.woundP = foe.woundT > 0 ? Math.max(foe.woundP, pctP) : pctP;
    foe.woundT = Math.max(foe.woundT, rdiv(secsP * TPS, ONE));
    emit(foe, { type: 'status', status: 'wound', value: rdiv(foe.woundP * 100, ONE) });
  }
  function removeDots(f: TF, n: number) {
    let removed = 0;
    for (let r = 0; r < n && (f.burns.length || f.poisons.length); r++) {
      const all = [...f.burns.map((x) => ({ x, list: f.burns })), ...f.poisons.map((x) => ({ x, list: f.poisons }))];
      let k = 0;
      all.forEach((y, i) => { if (y.x.dps > all[k].x.dps) k = i; });
      const { x, list } = all[k];
      list.splice(list.indexOf(x), 1);
      removed++;
    }
    return removed;
  }
  function relicHit(f: TF, foe: TF) {
    let m = ONE;
    if (f.relics.has('executioner') && foe.hp * 10 < foe.maxHp * 4) m = mulP(m, ONE + P(T['relic.executioner']));
    if (f.relics.has('rot') && foe.poisons.length) m = mulP(m, ONE + P(T['relic.rot']));
    if (f.relics.has('brittle') && foe.frozen > 0) m = mulP(m, ONE + P(T['relic.brittle']));
    if (f.relics.has('counterstep') && f.flags.counter) {
      m = mulP(m, ONE + P(T['relic.counterstep']));
      f.flags.counter = 0;
    }
    return m;
  }

  // ---------- control (shared caps, as in the Arena) ----------
  const fCap = freezeCap(day);
  const sCap = rdiv(fCap * 7, 4);
  const ctlRoom = (x: TF) => Math.min(fCap, Math.floor(Math.max(t, CTL_MIN_T) / 4)) - x.frozenTotal;
  const shaking = (x: TF) => t - x.lastFire >= SHAKE_OFF;
  function canControl(foe: TF) {
    if (foe.frozen > 0 || t < foe.immuneUntil || shaking(foe)) {
      foe.side_.resisted++;
      return false;
    }
    return true;
  }
  function controlled(foe: TF) {
    for (let bi = 0; bi < foe.blocks.length; bi++) {
      const b = foe.blocks[bi];
      if (b.reacts && t >= b.reactAt && !foe.pendingReact.includes(bi)) foe.pendingReact.push(bi);
    }
  }
  /** a freeze of tP ppm ticks (the caster's modifiers already in) lands on foe; returns the ticks added */
  function landFreeze(foe: TF, tP: number, st: BlockStat | null, line: string, by: TF | null): number {
    if (foe.after === 'berserker' || !canControl(foe)) {
      emit(foe, { type: 'status', status: 'freeze', value: 0 });
      return 0;
    }
    if (foe.ignoreFreeze) {
      foe.ignoreFreeze = false;
      foe.side_.resisted++;
      emit(foe, { type: 'status', status: 'freeze', value: 0 });
      return 0;
    }
    tP = mulP(mulP(tP, drOf(foe.freezeN)), foe.ctlKeep);
    const ticks = Math.max(0, Math.min(MAX_FREEZE_TICKS, ctlRoom(foe), rdiv(tP, ONE)));
    foe.freezeN++;
    if (ticks <= 0) foe.side_.resisted++;
    let added = 0;
    if (ticks > foe.frozen) {
      added = ticks - foe.frozen;
      foe.frozenTotal += added;
      if (st) st.fz += added;
      foe.frozen = ticks;
    }
    emit(foe, { type: 'status', status: 'freeze', value: ticks });
    if (ticks >= REACT_MIN) controlled(foe);
    if (isM(foe) && added > 0) fillCtl(added, line, by);
    return added;
  }
  /** a slow of p (ppm share) for secs (ppm seconds, the caster's modifiers already in); returns ticks added */
  function landSlow(foe: TF, pct: number, secs: number): number {
    const p = Math.min(SLOW_CAP_P, mulP(pct, foe.ctlKeep));
    foe.slowP = foe.slowT > 0 ? Math.max(foe.slowP, p) : p;
    const room = shaking(foe) || foe.after === 'berserker' ? 0 : Math.max(0, Math.min(sCap, Math.floor(Math.max(t, CTL_MIN_T) / 2)) - foe.slowTotal - foe.slowT);
    const add = Math.min(room, Math.max(0, ceilDiv(secs * TPS, ONE) - foe.slowT));
    if (add <= 0 && foe.slowT <= 0) {
      foe.side_.resisted++;
      emit(foe, { type: 'status', status: 'slow', value: 0 });
      return 0;
    }
    foe.slowT += add;
    emit(foe, { type: 'status', status: 'slow', value: rdiv(p * 100, ONE) });
    if (add >= REACT_MIN && p >= 300_000) controlled(foe);
    return add;
  }

  // ---------- hero ultimates (as in simulate, the foe is the monster) ----------
  const ultCapP = (f: TF, foe: TF) => mulP(foe.maxHp * P(T['ult.cap']), f.ultLv >= 2 ? P(ULT_LV2_POW) : ONE);
  function fireUlt(f: TF) {
    const foe = M;
    const line = lineOf(f);
    f.ultDone = true;
    f.side_.ult = t;
    emit(f, { type: 'ult', hero: f.hero, lv: f.ultLv });
    const pow = P(ultPow(f.hero, f.ultLv));
    switch (f.hero) {
      case 'assassin': {
        let nP = Math.min(pow * (foe.maxHp - foe.hp), ultCapP(f, foe));
        if (foe.dodge > 0) {
          foe.dodge--;
          foe.dodges++;
          seen.foeDodged++;
          emit(foe, { type: 'status', status: 'evade', value: foe.dodge });
          nP = Math.floor(nP / 2);
        }
        deal(foe, Math.max(1, rdiv(nP, ONE)), false, 'ult', 'ult', -1, 0, f, line);
        break;
      }
      case 'duelist':
        addHaste(f, pow, 3 * ONE);
        addDodge(f, 2);
        break;
      case 'knight': {
        const raw = pow * (f.shield * ONE + f.maxHp * P(T['ult.knight.hp']));
        deal(foe, Math.max(1, rdiv(Math.min(raw, ultCapP(f, foe) * ONE), ONE * ONE)), true, 'ult', 'ult', -1, 0, f, line);
        break;
      }
      case 'berserker': {
        const raw = mulP(f.maxHp, pow);
        const h = Math.min(f.maxHp - f.hp, raw);
        if (h > 0) {
          f.hp += h;
          emit(f, { type: 'heal', amount: h });
        }
        shareHeal(f, raw);
        const g = Math.max(2, mulP(mulP(input.heroes[f.w].stats ? cardHp[f.w] : f.maxHp, P(T['ult.berserker.grow'])), f.ultLv >= 2 ? 1_500_000 : ONE));
        f.growth.push({ v: g * ONE, idx: -1 });
        emit(f, { type: 'status', status: 'grow', value: rdiv(sum(f.growth), ONE) });
        break;
      }
      case 'pyro':
        deal(foe, Math.max(1, mulP(dotLeft(foe.burns), pow)), false, 'ult', 'ult', -1, 0, f, line);
        break;
      case 'thornguard':
        f.ultUntil = t + rdiv(pow * TPS, ONE);
        addWound(foe, ONE, pow);
        addPoison(foe, grow(f, 'atk', T['ult.thornguard.poison']), pow, -1, f);
        break;
      case 'witch': {
        let ticks = rdiv(mulP(pow * TPS, foe.ctlKeep), ONE);
        ticks = Math.max(0, Math.min(ticks, ctlRoom(foe) + foe.frozen));
        if (ticks > foe.frozen) {
          const added = ticks - foe.frozen;
          foe.frozenTotal += added;
          foe.frozen = ticks;
          emit(foe, { type: 'status', status: 'freeze', value: ticks });
          if (ticks >= REACT_MIN) controlled(foe);
          fillCtl(added, line, f);
        } else {
          foe.side_.resisted++;
          emit(foe, { type: 'status', status: 'freeze', value: 0 });
        }
        const m = f.ultLv >= 2 ? 2_400_000 : 2_000_000;
        if (m >= f.charge) {
          f.charge = m;
          f.chargeIdx = -1;
          f.chargeHits = 1;
        }
        emit(f, { type: 'status', status: 'charge', value: m / ONE });
        break;
      }
      case 'luckycat': {
        const n = Math.max(1, rdiv(Math.min(grow(f, 'atk', pow * f.worth), ultCapP(f, foe)), ONE));
        deal(foe, n, true, 'ult', 'ult', -1, 0, f, line);
        giveShield(f, rdiv(n, 2), null);
        break;
      }
      case 'sage': {
        const n = removeDots(f, 99);
        if (n) emit(f, { type: 'status', status: 'cleanse', value: n });
        for (let bi = 0; bi < f.blocks.length && foe.hp > 0 && f.hp > 0; bi++) fireOne(f, { bi, depth: MAX_CHAIN, mult: pow });
        break;
      }
      case 'chrono': {
        for (const b of f.blocks) b.prog = Math.min(b.cd * ONE, b.prog + mulP(b.cd, pow) * ONE);
        let n = removeDots(f, 99);
        if (f.slowT > 0) { f.slowT = 0; f.slowP = 0; n++; }
        if (f.frozen > 0) { f.frozen = 0; f.immuneUntil = t + CTL_IMMUNE; n++; }
        if (f.woundT > 0) { f.woundT = 0; n++; }
        emit(f, { type: 'status', status: 'cleanse', value: n });
        break;
      }
    }
    if (!f.pick) return;
    f.after = f.hero; // the Hexagon Ultimate's lasting effect (combat.ts)
    if (f.hero === 'assassin' && foe.dodge > 0) {
      foe.dodge = 0;
      emit(foe, { type: 'status', status: 'dodge', value: 0 });
    }
    if (f.hero === 'berserker') f.frozen = f.slowT = f.slowP = 0;
  }
  /** display only: how close a hero is to its ultimate's trigger, % */
  function ultPct(f: TF): number {
    if (f.ultLv <= 0) return -1;
    if (f.ultDone) return 101;
    if (f.hp <= 0) return 0;
    const need = ultTrig(f.hero, f.ultLv);
    const pc = (a: number, b: number) => (b <= 0 ? 100 : Math.max(0, Math.min(100, rdiv(a * 100, b))));
    switch (f.hero) {
      case 'assassin': return pc(M.maxHp - M.hp, M.maxHp - mulP(M.maxHp, P(need)));
      case 'duelist': return pc(f.dodges, need);
      case 'knight': return pc(f.shieldGot, mulP(f.maxHp, P(need)));
      case 'berserker': return pc(f.maxHp - f.hp, f.maxHp - mulP(f.maxHp, P(need)));
      case 'pyro': return pc(M.burns.length, need);
      case 'thornguard': return pc(f.hitsTaken, need);
      case 'witch':
      case 'luckycat': return pc(f.lineCasts, need);
      case 'chrono': return pc(f.ctlLanded, need);
      case 'sage': return pc(t, need * TPS);
      default: return 0;
    }
  }
  function ultReady(f: TF): boolean {
    if (f.ultLv <= 0 || f.ultDone || f.hp <= 0) return false;
    const foe = M;
    if (foe.hp <= 0) return false;
    const need = ultTrig(f.hero, f.ultLv);
    const needP = P(need);
    switch (f.hero) {
      case 'assassin': return f.bigHit > 0 && foe.hp * ONE < foe.maxHp * needP;
      case 'duelist': return f.dodges >= need;
      case 'knight': return f.shieldGot * ONE >= f.maxHp * needP && f.shield > 0;
      case 'berserker': return f.hp * ONE < f.maxHp * needP;
      case 'pyro': return foe.burns.length >= need;
      case 'thornguard': return f.hitsTaken >= need;
      case 'witch': return f.lineCasts >= need;
      case 'chrono': return f.ctlLanded >= need;
      case 'luckycat': return f.lineCasts >= need;
      case 'sage': return t >= need * TPS;
      default: return false;
    }
  }
  function ultCheck() {
    if (t >= ULT_MIN_T) for (const f of H) if (ultReady(f)) fireUlt(f);
    monsterHpUlts();
  }

  // ---------- hero skills (as in simulate, the foe is the monster) ----------
  function runSkill(f: TF, blk: Block, power: number, bonusDmg: number) {
    const foe = M;
    const inst = blk.inst;
    const line = SKILLS[inst.id]?.line ?? 'none';
    const st = f.stats[blk.idx];
    const ctl = Math.min(ONE, power);
    const thornsUntil = () => t + (f.hooks.thornsSecs ? f.hooks.thornsSecs * TPS : THORNS_TICKS);
    /** a heal in fight numbers (a skill's own heal grows with HP first) */
    const healBy = (n: number) => {
      let m = f.relics.has('vitality') ? ONE + P(T['relic.vitality']) : ONE;
      if (foe.thorns.length) m = mulP(m, foe.thornsHeal);
      if (f.poisons.length) m = mulP(m, P(T['poison.heal']));
      if (f.woundT > 0) m = mulP(m, ONE - f.woundP);
      if (f.healP !== undefined) m = mulP(m, f.healP);
      const raw = n;
      if (m !== ONE) n = m > 0 ? Math.max(1, mulP(n, m)) : 0;
      const h = Math.min(n, f.maxHp - f.hp);
      if (h > 0) {
        f.hp += h;
        st.h += h;
        emit(f, { type: 'heal', amount: h });
      }
      shareHeal(f, raw);
      const over = mulP(n - Math.max(0, h), P(T['relic.overflow']));
      if (over > 0 && f.relics.has('overflow')) giveShield(f, over, st, true, false);
    };
    const ctx: Ctx = {
      inLine: inLine(f.hero, inst.id),
      power,
      secsP: Math.min(f.after === 'sage' ? MAX_TICKS * ONE : TIME_CAP_S * ONE, mulP(t * (ONE / TPS), f.relics.has('sundial') ? ONE + P(T['relic.sundial']) : ONE)),
      worth: f.worth,
      accel(pct, min) { blk.cd = Math.max(mulP(blk.cd0, P(min)), blk.cd - mulP(blk.cd0, P(pct))); },
      v: (n) => Math.max(1, rdiv(P(n) * power, ONE * ONE)),
      vP: (nP) => Math.max(1, rdiv(nP * power, ONE * ONE)),
      get me() { return view(f); },
      get foe() { return view(foe); },
      hit(n, o = {}) {
        if (foe.hp <= 0 || f.hp <= 0) return 0;
        const useCharge = f.charge > ONE && n + bonusDmg >= T['charge.min'];
        const mult = useCharge ? f.charge : ONE;
        const atk = scaleOf(f, 'atk');
        const own = atk === ONE ? 0 : mulP(n, o.grown ?? 0);
        let dmg = atk === ONE
          ? rdiv(((n + bonusDmg) * ONE + sum(f.growth)) * mult, ONE * ONE)
          : mulP(own + rdiv(mulP((n - own + bonusDmg) * ONE + sum(f.growth), atk), ONE), mult);
        if (f.hooks.onHit) dmg = Math.max(0, f.hooks.onHit(hookApi(f), dmg));
        if (f.relics.size) dmg = mulP(dmg, relicHit(f, foe));
        if (f.after === 'witch' && foe.frozen > 0) dmg = mulP(dmg, PICK_NUM.shatter);
        if (f.relics.has('glasscannon')) dmg = Math.min(mulP(dmg, ONE + P(T['relic.glassDmg'])), Math.max(dmg, dmg + mulP(foe.maxHp, P(T['relic.glassCap']))));
        const spend = () => {
          if (!useCharge) return;
          if (f.chargeHits > 1) f.chargeHits--;
          else { f.charge = ONE; f.chargeIdx = -1; f.chargeHits = 0; }
        };
        if (!o.sure && foe.dodge > 0) {
          spend();
          foe.dodge--;
          foe.dodges++;
          seen.foeDodged++;
          emit(foe, { type: 'status', status: 'evade', value: foe.dodge });
          const graze = mulP(dmg, P(f.hero === 'chrono' && foe.slowT > 0 ? T['chrono.graze'] : T['dodge.graze']));
          if (graze > 0) deal(foe, graze, ONE - P(o.pierce ?? 0), inst.id, 'hit', blk.idx, 0, f, line);
          return -1;
        }
        if (o.sure && foe.dodge > 0) emit(foe, { type: 'status', status: 'sure', value: foe.dodge });
        f.bigHit = Math.max(f.bigHit, dmg);
        foe.hitsTaken++;
        f.hooks.onLanded?.(hookApi(f));
        const m = mult / ONE;
        const fromPower = blk.power > ONE ? n - (n * ONE) / blk.power : 0;
        const bonusPart = Math.round((bonusDmg + fromPower) * m);
        for (const g of f.growth) if (f.stats[g.idx]) f.stats[g.idx].bf += Math.round((g.v / ONE) * m);
        if (mult > ONE && f.stats[f.chargeIdx]) f.stats[f.chargeIdx].bf += dmg - Math.round(dmg / m);
        spend();
        const pierce = P(o.pierce ?? 0);
        if (foe.shield > 0 && pierce < ONE) dmg = Math.max(1, mulP(dmg, ONE - P(T['shield.guard'])));
        const hpBefore = foe.hp;
        deal(foe, dmg, ONE - pierce, inst.id, 'hit', blk.idx, bonusPart, f, line);
        const dealt = Math.max(0, hpBefore - Math.max(0, foe.hp));
        const leech = P(o.leech ?? 0) + f.leechNext;
        f.leechNext = 0;
        if (leech > 0 && dealt > 0) healBy(Math.max(1, mulP(dealt, leech)));
        let th = Math.min(sum(foe.thorns), ceilDiv(dmg * 3, 4));
        if (foe.hooks.thornsReflect) th = foe.hooks.thornsReflect(th, sum(foe.thorns), dmg);
        if (th > 0 && f.hp > 0) deal(f, th, true, 'thorns', 'thorns', -1, 0, foe);
        return dealt;
      },
      spendShield(n) { f.shield = Math.max(0, f.shield - n); },
      shield(n) { giveShield(f, grow(f, 'def', n), st); },
      heal(n) { healBy(grow(f, 'hp', n)); },
      burn(d, secs) {
        const s2 = P(secs) + (f.relics.has('kindling') ? P(T['relic.kindling']) : 0);
        addBurn(foe, grow(f, 'atk', d), f.hooks.burnSecs ? f.hooks.burnSecs(s2) : s2, blk.idx, f);
      },
      poison(d, secs) { addPoison(foe, grow(f, 'atk', d + (f.relics.has('virulence') ? T['relic.virulence'] : 0)), P(secs), blk.idx, f); },
      dodge(n) { addDodge(f, n); },
      haste(pct, secs) { addHaste(f, mulP(P(pct), Math.min(ONE, power)), P(secs)); },
      wound(pct, secs) { addWound(foe, P(pct), mulP(P(secs), ctl)); },
      freeze(secs) {
        let tP = mulP((P(secs) + (f.relics.has('permafrost') ? P(T['relic.permafrost']) : 0)) * TPS, ctl);
        if (f.hooks.freezeTicks) tP = f.hooks.freezeTicks(tP);
        landFreeze(foe, tP, st, line, f);
      },
      slow(pct0, secs0) {
        let p0 = P(pct0);
        let s0 = P(secs0);
        if (f.relics.has('gale')) [p0, s0] = [p0 + P(T['relic.gale']), s0 + ONE];
        const s1 = mulP(s0, ctl);
        const [pct, secs] = f.hooks.slow ? f.hooks.slow(p0, s1) : [p0, s1];
        if (landSlow(foe, pct, secs) > 0) f.ctlLanded++;
      },
      delay(secs) {
        // the monster's move and timed-ultimate cooldowns go back (not a wind-up already started)
        if (!canControl(foe)) {
          emit(foe, { type: 'status', status: 'delay', value: 0 });
          return;
        }
        const tP = mulP(mulP(mulP(P(secs) * TPS, ctl), drOf(foe.delayN)), foe.ctlKeep);
        const ticks = Math.max(0, Math.min(ctlRoom(foe), rdiv(tP, ONE)));
        foe.delayN++;
        if (ticks > 0) {
          foe.frozenTotal += ticks;
          foe.side_.dl += ticks;
          st.fz += ticks;
          for (const mv of moves) mv.prog = Math.max(0, mv.prog - ticks * ONE);
          for (const u of ults) if (u.u.kind === 'timed' && u.wind === 0) u.prog = Math.max(0, u.prog - ticks * ONE);
          foe.immuneUntil = t + CTL_IMMUNE;
          f.ctlLanded++;
          fillCtl(ticks, line, f);
        } else foe.side_.resisted++;
        emit(foe, { type: 'status', status: 'delay', value: ticks });
      },
      growP(nP) {
        f.growth.push({ v: nP, idx: blk.idx });
        emit(f, { type: 'status', status: 'grow', value: rdiv(sum(f.growth), ONE) });
      },
      charge(m, hits) {
        const mult = f.hooks.chargeMult ? f.hooks.chargeMult(P(m)) : P(m);
        if (mult >= f.charge) {
          f.charge = mult;
          f.chargeIdx = blk.idx;
          f.chargeHits = Math.max(1, hits);
        }
        emit(f, { type: 'status', status: 'charge', value: mult / ONE });
      },
      thorns(n, perm, heal) {
        f.thorns.push({ v: grow(f, 'def', n), idx: blk.idx, ...(perm ? {} : { until: thornsUntil() }) });
        if (heal !== undefined) f.thornsHeal = Math.min(f.thornsHeal, P(heal));
        emit(f, { type: 'status', status: 'thorns', value: sum(f.thorns) });
      },
      steadfast(keepShare, ignoreFreeze) {
        f.ctlKeep = Math.min(f.ctlKeep, P(keepShare));
        if (ignoreFreeze) f.ignoreFreeze = true;
        if (f.frozen > 0) f.frozen = Math.max(1, mulP(f.frozen, P(keepShare)));
        emit(f, { type: 'status', status: 'steadfast', value: 1 });
      },
      cleanse(stacks, dotOnly) {
        let n = removeDots(f, Math.min(stacks, 4));
        if (dotOnly) {
          emit(f, { type: 'status', status: 'cleanse', value: n });
          return n;
        }
        if (f.woundT > 0) { f.woundT = 0; f.woundP = 0; n++; }
        if (f.slowT > 0) { f.slowT = 0; f.slowP = 0; n++; }
        if (f.frozen > 0) { f.frozen = 0; f.immuneUntil = t + CTL_IMMUNE; n++; }
        emit(f, { type: 'status', status: 'cleanse', value: n });
        return n;
      },
      dispel(times, shieldShare) {
        // the monster has no พลัง, thorns-hero stacks or charge to steal: its thorns and shield go
        let n = 0;
        for (let r = 0; r < times && foe.thorns.length; r++) { foe.thorns.pop(); n++; }
        const cut = Math.floor((foe.shield * P(shieldShare)) / ONE);
        if (cut > 0) { foe.shield -= cut; n++; }
        emit(foe, { type: 'status', status: 'dispel', value: n });
        return n;
      },
      leech(pct) { f.leechNext = Math.max(f.leechNext, P(pct)); },
    };
    execNode(nodeOf(inst), ctx);
  }

  interface Fire { bi: number; depth: number; from?: number; mult: number; restart?: boolean; react?: boolean }
  function fireOne(f: TF, q: Fire): Fire[] {
    const foe = M;
    const blk = f.blocks[q.bi];
    const inst = blk.inst;
    const st = f.stats[blk.idx];
    const firstCast = st.c + st.tc === 0 && f.relics.has('whetstone');
    if (q.from === undefined) st.c++;
    else {
      st.tc++;
      const byEngine = !!nodeOf(f.blocks[q.from].inst).engine;
      blk.trigAt = t + Math.min(TRIGGER_GAP_MAX, Math.max(byEngine ? ENGINE_GAP : TRIGGER_GAP, blk.cd));
      if (q.restart) blk.prog = 0;
    }
    f.side_.casts++;
    f.lastFire = t;
    if (SKILLS[inst.id].line === HEROES_BY_ID[f.hero]?.line) f.lineCasts++;
    emit(f, {
      type: 'cast', skill: inst.id, lv: lvOf(inst.v), idx: blk.idx,
      ...(rarityOf(inst.id, inst.v) === 'epic' ? { epic: true } : {}),
      ...(q.from !== undefined ? { from: f.blocks[q.from].idx } : {}),
      ...(q.react ? { react: true } : {}),
    });
    const power = mulAll(blk.power, q.mult, firstCast ? ONE + P(T['relic.whetstone']) : ONE);
    const dealtBefore = f.dealtTotal;
    const line = SKILLS[inst.id]?.line ?? 'none';
    runSkill(f, blk, power, mulP(blk.dmg, q.mult));
    if (blk.shieldOnFire > 0 && f.hp > 0) giveShield(f, Math.max(1, mulP(blk.shieldOnFire, q.mult)), st);
    if (inst.mark === 'echo' && foe.hp > 0 && f.hp > 0) {
      emit(f, { type: 'cast', skill: inst.id, lv: lvOf(inst.v), idx: blk.idx, echo: true });
      runSkill(f, blk, rdiv(power, 2), mulP(blk.dmg, rdiv(q.mult, 2)));
    }
    if (f.after === 'luckycat' && f.hp > 0 && line === 'gold') giveShield(f, mulP(f.maxHp, PICK_NUM.goldShield), st);
    if (f.pick?.corrupt[blk.idx] && f.hp > 1 && foe.hp > 0) deal(f, Math.min(f.hp - 1, Math.max(1, mulP(f.maxHp, PICK_NUM.corruptHurt))), false, 'corrupted', 'fatigue');
    if (f.pick?.castCost && f.hp > 1 && foe.hp > 0) deal(f, Math.min(f.hp - 1, Math.max(1, mulP(f.maxHp, f.pick.castCost))), false, 'bloodmoon', 'fatigue');
    if (inst.mark === 'burn' && foe.hp > 0 && q.from === undefined) addBurn(foe, 1 + Math.floor(day / 3), 4 * ONE, blk.idx, f);
    if ((inst.star ?? 0) >= 3 && lvOf(inst.v) >= 3 && foe.hp > 0 && f.hp > 0) {
      const extra = Math.floor(((f.dealtTotal - dealtBefore) * P(T['star.echo'])) / ONE);
      if (extra > 0) {
        emit(f, { type: 'cast', skill: inst.id, lv: lvOf(inst.v), idx: blk.idx, echo: true, star3: true });
        deal(foe, extra, true, inst.id, 'hit', blk.idx, 0, f, line);
      }
    }
    const tm = q.depth >= 1 ? mulP(q.mult, P(T.chainDecay)) : q.mult;
    const next: Fire[] = blk.triggers.map((bi) => ({ bi, depth: q.depth + 1, from: q.bi, mult: tm }));
    const en = nodeOf(inst).engine;
    const ep = en ? mulAll(P(en.power), blk.power, Math.min(ONE, q.mult)) : 0;
    if (en?.kind === 'gear' && blk.adj.length) {
      for (let i = 0; i < Math.min(en.n ?? 1, blk.adj.length); i++) next.push({ bi: blk.adj[blk.rr++ % blk.adj.length], depth: q.depth + 1, from: q.bi, mult: ep });
    } else if (en?.kind === 'overclock') {
      for (const bi of blk.adj) next.push({ bi, depth: q.depth + 1, from: q.bi, mult: ep, restart: !en.keep });
    }
    return next;
  }
  function fire(f: TF, start: number, react = false) {
    const seenB = new Set<number>([start]);
    const queue: Fire[] = [{ bi: start, depth: 0, mult: ONE, react }];
    while (queue.length) {
      const q = queue.shift()!;
      if (f.hp <= 0 || M.hp <= 0) return;
      const next = fireOne(f, q);
      if (q.depth >= MAX_CHAIN) continue;
      for (const n of next) {
        if (seenB.has(n.bi) || t < f.blocks[n.bi].trigAt) continue;
        seenB.add(n.bi);
        queue.push(n);
      }
    }
  }
  function reactAll(f: TF) {
    while (f.pendingReact.length) {
      const bi = f.pendingReact.shift()!;
      const blk = f.blocks[bi];
      if (f.hp <= 0 || M.hp <= 0 || t < blk.reactAt) continue;
      blk.reactAt = t + blk.cd;
      blk.prog = 0;
      fire(f, bi, true);
    }
  }
  /** shake-off and freeze countdown; returns whether f is frozen this tick */
  function controlTick(f: TF): boolean {
    if (shaking(f) && (f.frozen > 0 || f.slowT > 0)) {
      f.frozen = 0;
      f.slowT = 0;
      f.slowP = 0;
      emit(f, { type: 'status', status: 'shake', value: 1 });
    }
    const frozen = f.frozen > 0;
    if (frozen) {
      f.frozen--;
      f.side_.fr++;
      if (f.frozen === 0) f.immuneUntil = t + CTL_IMMUNE;
    }
    return frozen;
  }
  const rateOf = (f: TF) => mulP(f.slowT > 0 ? ONE - f.slowP : ONE, f.hasteT > 0 ? ONE + f.hasteP : ONE);
  function act(f: TF) {
    if (f.hp <= 0 || f.blocks.length === 0) return;
    const frozen = controlTick(f);
    const rate = rateOf(f);
    if (f.slowT > 0) f.side_.ctl += f.slowP / ONE;
    const ready: number[] = [];
    f.blocks.forEach((blk, bi) => {
      if (frozen && blk.inst.mark !== 'steadfast') return;
      blk.prog += rate;
      if (blk.prog >= blk.cd * ONE) {
        blk.prog -= blk.cd * ONE;
        ready.push(bi);
      }
    });
    for (const bi of ready) fire(f, bi);
  }

  // ---------- the monster ----------
  /** a direct monster hit on a hero (dodge, shield guard, thorns back, thornguard's poison thorns) */
  function monsterHit(target: TF, dmg: number, src: string) {
    if (target.hp <= 0 || M.hp <= 0) return;
    if (target.dodge > 0) {
      target.dodge--;
      target.dodges++;
      target.side_.dodged = (target.side_.dodged ?? 0) + 1;
      emit(target, { type: 'status', status: 'evade', value: target.dodge });
      target.hooks.onDodge?.(hookApi(target));
      if (target.relics.has('counterstep')) target.flags.counter = 1;
      const graze = mulP(dmg, P(T['dodge.graze']));
      if (graze > 0) deal(target, graze, true, src, 'hit', -1, 0, M);
      if (target.after === 'duelist' && target.hp > 0) deal(M, mulP(dmg, PICK_NUM.riposte), true, 'thorns', 'thorns', -1, 0, target, lineOf(target));
      return;
    }
    target.hitsTaken++;
    if (target.shield > 0) dmg = Math.max(1, mulP(dmg, ONE - P(T['shield.guard'])));
    deal(target, dmg, true, src, 'hit', -1, 0, M);
    let th = Math.min(sum(target.thorns), ceilDiv(dmg * 3, 4));
    if (target.hooks.thornsReflect) th = target.hooks.thornsReflect(th, sum(target.thorns), dmg);
    if (th > 0) deal(M, th, true, 'thorns', 'thorns', target.thorns[0]?.idx ?? -1, 0, target, lineOf(target));
    if (target.ultUntil > t) for (let i = 0; i < 2; i++) addPoison(M, grow(target, 'atk', 1), 4 * ONE, -1, target);
  }
  function doMove(id: string, e: MoveFx, times: number, ult: boolean) {
    if (M.hp <= 0) return;
    const targets = e.target === 'front' ? [front()] : e.target === 'back' ? [back()] : standing();
    const live = targets.filter((x): x is TF => !!x && x.hp > 0);
    M.lastFire = t;
    emit(M, { type: 'move', move: id, ...(ult ? { ult: true } : {}), targets: live.map((x) => x.w) });
    const aoe = e.target === 'all';
    for (const x of live) {
      // thorns can kill the monster mid-move: the rest of the move does not land (Codex review 2026-12-01)
      if (M.hp <= 0) return;
      if (e.hit) {
        const one = Math.max(1, mulP(mulP(mBase, P(e.hit)), aoe ? AOE_SHARE : ONE));
        for (let i = 0; i < times && x.hp > 0 && M.hp > 0; i++) monsterHit(x, one, id);
      }
      if (M.hp <= 0) return;
      if (e.burn && x.hp > 0) addBurn(x, Math.max(1, mulP(mBase, P(e.burn[0]))), P(e.burn[1]), -1, M);
      if (e.poison && x.hp > 0) addPoison(x, Math.max(1, mulP(mBase, P(e.poison[0]))), P(e.poison[1]), -1, M);
      if (e.freeze && x.hp > 0) landFreeze(x, P(e.freeze) * TPS, null, 'none', null);
      if (e.slow && x.hp > 0) landSlow(x, P(e.slow[0]), P(e.slow[1]));
    }
    // a fallen monster neither shields nor heals itself (a heal would stand it back up)
    if (M.hp <= 0) return;
    if (e.shield) giveShield(M, Math.max(1, mulP(M.maxHp, P(e.shield))), null, true, false);
    if (e.heal) {
      const h = Math.min(healCut(M, Math.max(1, mulP(M.maxHp, P(e.heal)))), M.maxHp - M.hp);
      if (h > 0) {
        M.hp += h;
        seen.foeHealed += h;
        emit(M, { type: 'heal', amount: h });
      }
    }
    if (e.thorns) {
      M.thorns.push({ v: Math.max(1, mulP(mBase, P(e.thorns[0]))), idx: -1, until: t + rdiv(P(e.thorns[1]) * TPS, ONE) });
      emit(M, { type: 'status', status: 'thorns', value: sum(M.thorns) });
    }
    if (e.addTimes) for (const mv of moves) if (mv.m.id === e.addTimes.move) mv.times += e.addTimes.n;
  }
  function monsterAct() {
    if (M.hp <= 0) return;
    const frozen = controlTick(M);
    // a wind-up keeps going while frozen? no: frozen and staggered monsters do nothing (a stagger already cancelled it)
    if (frozen || staggerT > 0) return;
    const rate = rateOf(M);
    for (const u of ults) {
      if (u.u.kind !== 'timed') continue;
      if (u.wind > 0) {
        if (--u.wind === 0) doMove(u.u.id, u.u, u.u.times ?? 1, true);
        continue;
      }
      u.prog += rate;
      if (u.prog >= u.cd * ONE) {
        u.prog = 0;
        u.wind = Math.max(1, rdiv(P(u.u.windup ?? 2) * TPS, ONE));
        emit(M, { type: 'windup', ult: u.u.id, ticks: u.wind });
      }
    }
    if (ults.some((u) => u.wind > 0)) return; // winding up: no other moves
    for (const mv of moves) {
      mv.prog += rate;
      if (mv.prog >= mv.cd * ONE) {
        mv.prog -= mv.cd * ONE;
        doMove(mv.m.id, mv.m, mv.times, false);
        if (standing().length === 0) return;
      }
    }
  }
  /** HP ultimates: once per threshold, at once, staggered or not */
  function monsterHpUlts() {
    if (M.hp <= 0) return;
    for (const u of ults) {
      if (u.u.kind !== 'hp') continue;
      const at = u.u.at ?? [];
      while (u.done < at.length && M.hp * ONE <= P(at[u.done]) * M.maxHp) {
        u.done++;
        doMove(u.u.id, u.u, u.u.times ?? 1, true);
      }
    }
  }

  /** test-only state row: per fighter (heroes, then the monster) 47 fields and 6 per block, then the monster's state */
  function digestRow(): number[] {
    const row = [t];
    for (const f of ALL) {
      row.push(
        f.hp, f.shield, f.frozen, f.frozenTotal, f.slowT, f.slowP, f.slowTotal, f.charge, f.chargeHits,
        sum(f.growth), f.growth.length, sum(f.thorns), f.thorns.length,
        dps(f.burns), f.burns.length, dotLeft(f.burns), dps(f.poisons), f.poisons.length, dotLeft(f.poisons),
        f.dodge, f.dodges, f.dealtTotal, f.hasteP, f.hasteT, f.woundP, f.woundT, f.ultDone ? 1 : 0,
        f.shieldGot, f.hitsTaken, f.lineCasts, f.ctlLanded, f.bigHit, f.ultUntil, f.freezeN, f.delayN, f.ctlKeep,
        f.ignoreFreeze ? 1 : 0, f.leechNext, f.thornsHeal, f.immuneUntil, f.lastFire,
        f.flags.hits ?? 0, f.flags.counter ?? 0, f.flags.hitsTaken ?? 0, f.flags.raged ?? 0, f.healP ?? ONE, f.maxHp,
      );
      for (const b of f.blocks) row.push(b.prog, b.cd, b.trigAt, b.reactAt, b.rr, f.stats[b.idx].c + f.stats[b.idx].tc);
    }
    row.push(bar, barMax, lastFill, staggerT, breaks, hearts, raised.length, seen.foeHealed, seen.foeDodged);
    for (const m of moves) row.push(m.prog, m.times);
    for (const u of ults) row.push(u.prog, u.wind, u.done);
    return row;
  }

  // ---------- start ----------
  input.heroes.forEach((h, i) => {
    const f = H[i];
    if (h.stats) {
      // the type's HP is in the stats already; what passives and runes add to it stays
      const k = rdiv(h.stats.hp * ONE, f.hooks.maxHp ? f.hooks.maxHp(hpFor(day)) : hpFor(day));
      f.maxHp = f.hp = Math.max(1, mulP(f.maxHp, k));
      f.shield = mulP(f.shield, k);
    }
    if (h.half) for (const b of f.blocks) b.prog = Math.max(b.prog, rdiv(b.cd * ONE, 2));
    if (h.start) applyStart(f, h.start);
    if (h.down) f.hp = 0;
  });
  applyStart(M, input.foe);
  if (def.dodge) addDodge(M, def.dodge);
  for (const f of H)
    for (const blk of f.blocks)
      for (const e of nodeOf(blk.inst).fx) if (e.k === 'steadfast') f.ctlKeep = Math.min(f.ctlKeep, P(e.keep ?? 0.4));
  for (const f of H) if (f.hp > 0) f.hooks.onStart?.(hookApi(f));
  const init = snap();
  const first = rng.int(2);
  const fStart = input.fatigueAt ?? TOWER_FATIGUE;
  const fStep = Math.max(1, Math.ceil(base / 30));

  let end: FightEnd = 'time';
  for (t = 1; t <= MAX_TICKS; t++) {
    const order: TF[] = (t + first) % 2 === 0 ? [...H, M] : [M, ...H];
    for (const f of order) {
      if (isM(f)) monsterAct();
      else act(f);
      for (const g of ALL) reactAll(g);
      ultCheck();
    }
    for (const f of ALL) {
      if (f.slowT > 0) { f.slowT--; f.slowTotal++; f.side_.sl++; }
      if (f.hasteT > 0) f.hasteT--;
      if (f.woundT > 0) f.woundT--;
      if (t % FREEZE_DR_DECAY === 0 && f.freezeN > 0) f.freezeN--;
      if (t % FREEZE_DR_DECAY === 0 && f.delayN > 0) f.delayN--;
      if (f.thorns.some((x) => x.until !== undefined && x.until <= t)) {
        f.thorns = f.thorns.filter((x) => x.until === undefined || x.until > t);
        emit(f, { type: 'status', status: 'thorns', value: sum(f.thorns) });
      }
    }
    if (staggerT > 0) {
      if (--staggerT === 0) {
        lastFill = t;
        emit(M, { type: 'recover' });
      }
    }

    if (t % TPS === 0) {
      for (const f of H) if (f.hp > 0) f.hooks.onSecond?.(hookApi(f), t / TPS);
      for (const f of ALL) {
        if (!f.regenP || f.hp <= 0) continue;
        const raw = mulP(f.maxHp, f.regenP);
        const h = Math.min(Math.max(0, healCut(f, raw)), f.maxHp - f.hp);
        if (h > 0) {
          f.hp += h;
          if (isM(f)) seen.foeHealed += h;
          emit(f, { type: 'heal', amount: h });
        }
        // a hero's regeneration is a heal it makes on itself: allies get ALLY_SHARE of the raw amount, even when the
        // hero is full, like every other heal (Codex review 2026-12-01; shareHeal skips the monster)
        shareHeal(f, raw);
      }
      for (const f of H) if (f.hp > 0 && f.relics.has('oldroots') && (t / TPS) % T['relic.oldroots'] === 0) hookApi(f).grow(1);
      // DoTs: each stack hurts from the one who applied it (their gear, their stats, the burn / poison line on the bar)
      for (const f of ALL) {
        for (const kind of ['burn', 'poison'] as const) {
          const list = kind === 'burn' ? f.burns : f.poisons;
          if (!list.length || f.hp <= 0) continue;
          const owners = [...new Set(list.map((x) => x.by))].sort((a, b) => a - b);
          for (const w of owners) {
            const by = byW(w);
            const mine = list.filter((x) => x.by === w);
            const d = dps(mine);
            if (by) for (const x of mine) if (by.stats[x.idx]) by.stats[x.idx].d += x.dps;
            if (kind === 'burn' && f.after !== 'knight') f.shield -= Math.min(f.shield, mulP(mulP(d, P(T['burn.scorch'])), by?.relics.has('meltdown') ? P(T['relic.meltdown']) : ONE));
            deal(f, d, false, kind, kind, -1, 0, by ?? null, kind);
          }
          const left = list.map((x) => ({ ...x, t: kind === 'poison' && byW(x.by)?.after === 'thornguard' ? x.t : x.t - TPS })).filter((x) => x.t > 0);
          if (kind === 'burn') f.burns = left;
          else f.poisons = left;
        }
      }
      // the bar drains when the team stops filling it
      if (staggerT === 0 && bar > 0 && t - lastFill >= BAR_IDLE) bar = Math.max(0, bar - mulP(barMax, BAR_DRAIN));
      ultCheck();
    }

    if (t >= fStart && (t - fStart) % TPS === 0) {
      const n = ((t - fStart) / TPS + 1) * fStep;
      seen.fatigue = true;
      emit(null, { type: 'fatigue', amount: n });
      for (const f of H) deal(f, n, false, 'fatigue', 'fatigue');
      deal(M, n * FATIGUE_MONSTER, false, 'fatigue', 'fatigue');
    }

    // the monster falling wins the floor even if the last hero fell on the same tick (fatigue, thorns): a double KO is
    // the team's, and no Spare Heart is spent on a fight that is already over (Codex review 2026-12-01)
    if (M.hp <= 0) {
      end = 'clear';
      if (opts.digest) opts.digest(digestRow());
      break;
    }
    if (revives.size)
      for (const f of H) {
        if (f.hp > 0 || !revives.has(f.w) || input.heroes[f.w].down) continue;
        revives.delete(f.w);
        f.hp = Math.max(1, mulP(f.maxHp, REVIVE_HP));
        f.burns = [];
        f.poisons = [];
        f.frozen = 0;
        emit(f, { type: 'heart' });
      }
    if (standing().length === 0 && hearts > 0) {
      // Spare Heart: the hero with the most max HP stands up (the earliest slot on a tie)
      const up = [...H].sort((a, b) => b.maxHp - a.maxHp || a.w - b.w)[0];
      up.hp = Math.max(1, mulP(up.maxHp, HEART_HP));
      up.burns = [];
      up.poisons = [];
      up.frozen = 0;
      hearts--;
      raised.push(up.w);
      emit(up, { type: 'heart' });
    }
    if (standing().length === 0) {
      end = 'wipe';
      if (opts.digest) opts.digest(digestRow());
      break;
    }
    if (opts.digest) opts.digest(digestRow());
  }
  if (t > MAX_TICKS) t = MAX_TICKS;
  emit(null, { type: 'end', end });
  return {
    v: TOWER_FIGHT_VERSION, end, ticks: t,
    hp: H.map((f) => Math.max(0, f.hp)), maxHp: H.map((f) => f.maxHp), foeHp: Math.max(0, M.hp), foeMax: M.maxHp,
    breaks, hearts: raised, sealsFired, seen,
    stats: H.map((f) => f.stats.length ? f.stats : input.heroes[f.w].build.skills.map(emptyStat)), init, events,
  };
}
