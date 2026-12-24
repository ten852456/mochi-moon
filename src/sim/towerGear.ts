// Tower equipment (rules 3; docs/design/TOWER_GEAR.md): 3 slots per hero, weapon = attack, armour = HP, charm = utility.
// Works only in the Tower: nothing here enters RunState, a Build, the Arena or Ranked. Numbers come from the owner's
// 2026-12-02 / 12-03 decisions and the simulations behind them; values are ppm. Pure and deterministic: no DOM, no Node.
import { ONE, P, mulP } from './fixed';
import type { Band } from './tower';

export type GearSlot = 'weapon' | 'armour' | 'charm';
export const GEAR_SLOTS: GearSlot[] = ['weapon', 'armour', 'charm'];
export type GearTier = 1 | 2 | 3;
export const GEAR_TIERS: GearTier[] = [1, 2, 3];

/** weapon: damage against bosses / a staggered monster / normal monsters; armour: less hit damage in front / under half HP */
export type WeaponSpecial = 'boss' | 'stagger' | 'normal';
export type ArmourSpecial = 'front' | 'low';
export type GearSpecial = WeaponSpecial | ArmourSpecial;
export const WEAPON_SPECIALS: WeaponSpecial[] = ['boss', 'stagger', 'normal'];
export const ARMOUR_SPECIALS: ArmourSpecial[] = ['front', 'low'];
export const specialsOf = (slot: GearSlot): GearSpecial[] => (slot === 'weapon' ? WEAPON_SPECIALS : slot === 'armour' ? ARMOUR_SPECIALS : []);

/** charm: fills the stagger bar faster / Rations heal more (the team's best Ration charm counts) */
export type CharmKind = 'bar' | 'ration';
export const CHARM_KINDS: CharmKind[] = ['bar', 'ration'];

export interface GearPiece {
  tier: GearTier;
  /** weapon and armour only: the special and its step (0-4: a higher step is rarer) */
  special?: { id: GearSpecial; step: number };
  /** charm only */
  charm?: CharmKind;
}
/** what one hero wears; a broken piece is left out by the caller */
export type GearSet = Partial<Record<GearSlot, GearPiece>>;

/** weapon: +attack; armour: +HP */
export const GEAR_BASE: Record<GearTier, number> = { 1: P(0.12), 2: P(0.24), 3: P(0.38) };
export const CHARM_FX: Record<CharmKind, Record<GearTier, number>> = {
  bar: { 1: P(0.1), 2: P(0.15), 3: P(0.2) },
  ration: { 1: P(0.15), 2: P(0.24), 3: P(0.33) },
};
/** [lowest, highest] value of a special at each tier; both rise with the tier */
export const SPECIAL_RANGE: Record<GearSpecial, Record<GearTier, [number, number]>> = {
  boss: { 1: [P(0.03), P(0.06)], 2: [P(0.05), P(0.12)], 3: [P(0.07), P(0.18)] },
  stagger: { 1: [P(0.05), P(0.1)], 2: [P(0.08), P(0.2)], 3: [P(0.12), P(0.3)] },
  normal: { 1: [P(0.06), P(0.12)], 2: [P(0.1), P(0.24)], 3: [P(0.14), P(0.36)] },
  low: { 1: [P(0.025), P(0.05)], 2: [P(0.045), P(0.1)], 3: [P(0.06), P(0.155)] },
  front: { 1: [P(0.01), P(0.023)], 2: [P(0.02), P(0.045)], 3: [P(0.027), P(0.068)] },
};
export const SPECIAL_STEPS = 5;
/** chance of each step in %: the better the number, the rarer */
export const SPECIAL_ODDS = [40, 28, 18, 10, 4];
export function specialValue(id: GearSpecial, tier: GearTier, step: number): number {
  const [lo, hi] = SPECIAL_RANGE[id][tier];
  const s = Math.max(0, Math.min(SPECIAL_STEPS - 1, Math.trunc(step)));
  return lo + Math.floor(((hi - lo) * s) / (SPECIAL_STEPS - 1));
}

/** the highest tier whose numbers count on the Fair board */
export const FAIR_TIER: GearTier = 2;

/** in-fight effects of one hero's equipment (ppm; a missing field = none) */
export interface GearFight {
  boss?: number;
  stagger?: number;
  normal?: number;
  front?: number;
  low?: number;
  bar?: number;
}
export interface GearFx {
  hpP: number;
  atkP: number;
  /** added share of a Ration's heal */
  ration: number;
  fight: GearFight;
}

/** what a hero's equipment gives on a board column: Pure nothing; Fair base values up to T2 and no specials; Full everything */
export function gearFx(set: GearSet | undefined, band: Band): GearFx {
  const out: GearFx = { hpP: ONE, atkP: ONE, ration: 0, fight: {} };
  if (!set || band === 'pure') return out;
  const tierOf = (p: GearPiece): GearTier => (band === 'fair' && p.tier > FAIR_TIER ? FAIR_TIER : p.tier);
  if (set.weapon) out.atkP = ONE + GEAR_BASE[tierOf(set.weapon)];
  if (set.armour) out.hpP = ONE + GEAR_BASE[tierOf(set.armour)];
  if (set.charm?.charm === 'bar') out.fight.bar = CHARM_FX.bar[tierOf(set.charm)];
  if (set.charm?.charm === 'ration') out.ration = CHARM_FX.ration[tierOf(set.charm)];
  if (band === 'full') {
    for (const slot of ['weapon', 'armour'] as const) {
      const p = set[slot];
      if (p?.special && specialsOf(slot).includes(p.special.id)) out.fight[p.special.id] = specialValue(p.special.id, p.tier, p.special.step);
    }
  }
  return out;
}

/**
 * A hero's working set as 16 bits (0 = nothing worn), as the chain keeps it for a climb (tower.rs GearSet): weapon tier
 * (2), special (2), step (3); armour tier (2), special (1), step (3); charm tier (2), kind (1).
 */
export function packGear(s: GearSet | undefined): number {
  let n = 0;
  if (s?.weapon) n |= s.weapon.tier | (WEAPON_SPECIALS.indexOf((s.weapon.special?.id ?? 'boss') as WeaponSpecial) << 2) | ((s.weapon.special?.step ?? 0) << 4);
  if (s?.armour) n |= (s.armour.tier << 7) | (ARMOUR_SPECIALS.indexOf((s.armour.special?.id ?? 'front') as ArmourSpecial) << 9) | ((s.armour.special?.step ?? 0) << 10);
  if (s?.charm) n |= (s.charm.tier << 13) | (CHARM_KINDS.indexOf(s.charm.charm ?? 'bar') << 15);
  return n;
}
export function unpackGear(n: number): GearSet {
  const out: GearSet = {};
  const w = n & 3, a = (n >> 7) & 3, c = (n >> 13) & 3;
  if (w) out.weapon = { tier: w as GearTier, special: { id: WEAPON_SPECIALS[(n >> 2) & 3], step: (n >> 4) & 7 } };
  if (a) out.armour = { tier: a as GearTier, special: { id: ARMOUR_SPECIALS[(n >> 9) & 1], step: (n >> 10) & 7 } };
  if (c) out.charm = { tier: c as GearTier, charm: CHARM_KINDS[(n >> 15) & 1] };
  return out;
}

// ---------- floors (rules 3) ----------
/**
 * Monster HP and damage × this on each floor, on top of the first floor scale. Tuned 2026-12-24 with
 * `tools/sim/tower-curve.ts --gear` (the first curve let 77% of strong teams clear F20): bosses still ease in, F16+ needs
 * T2, F20 is for T3 teams.
 */
export const FLOOR_CURVE: number[] = [
  0.64, 0.68, 0.72, 0.76, 0.58, 0.82, 0.87, 0.92, 0.97, 0.78, 1.16, 1.23, 1.3, 1.37, 1.25, 1.55, 1.64, 1.73, 1.82, 2.1,
].map(P);

// ---------- the guiding lantern ----------
/** one step weakens the monsters of its 5-floor zone (HP and damage) by this; never on a board column */
export const LIGHT_STEP = P(0.06);
export const LIGHT_MAX = 10;
export const ZONE_FLOORS = 5;
export const zoneOf = (floor: number) => Math.floor((floor - 1) / ZONE_FLOORS);
/** monster multiplier on a floor with these lantern steps per zone */
export function lightP(light: readonly number[] | undefined, floor: number): number {
  const s = Math.max(0, Math.min(LIGHT_MAX, Math.trunc(light?.[zoneOf(floor)] ?? 0)));
  return ONE - LIGHT_STEP * s;
}
/** a monster number × floor multipliers, at least 1 ppm */
export const scaleFloor = (v: number, ...ms: number[]) => Math.max(1, ms.reduce((a, m) => mulP(a, m), v));
