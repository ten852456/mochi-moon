// Tower equipment in the account store (docs/design/TOWER_GEAR.md; fight numbers: src/sim/towerGear.ts).
// Equipment is made by the server only (Tower drops, the old-Kit conversion, the admin grant). Nothing here ever enters
// RunState or a Build (Arena equality). Pure functions: the caller passes the time, the dice and the ore it may spend.
import { hashSeed } from '../sim/rng';
import { CHARM_KINDS, GEAR_SLOTS, LIGHT_MAX, SPECIAL_ODDS, SPECIAL_STEPS, ZONE_FLOORS, specialsOf, type CharmKind, type GearSet, type GearSlot, type GearSpecial, type GearTier } from '../sim/towerGear';
import type { Kit, Vault } from './vault';

/** climbs before a piece breaks; a broken piece stays worn but gives nothing until repaired */
export const GEAR_RUNS = 10;
/** pieces in the bag (worn pieces and parts take no room) */
export const GEAR_BAG = 30;
/** ore to repair a piece to full, and to reroll its special */
export const REPAIR_ORE: Record<GearTier, number> = { 1: 14, 2: 40, 3: 60 };
export const REROLL_ORE: Record<GearTier, number> = { 1: 5, 2: 10, 3: 20 };
/** the best step is certain on this reroll of a piece (counted since its last best step) */
export const REROLL_SURE = 30;
/** taking a piece apart gives this many T1 parts of its slot type */
export const SCRAP_PARTS: Record<GearTier, number> = { 1: 1, 2: 3, 3: 9 };
/** upgrade: the main piece is never lost; a try burns 1 part of its slot type and ore; certain on the `sure`-th try */
export const UPGRADE: Record<1 | 2, { odds: number; sure: number; ore: number }> = {
  1: { odds: 0.5, sure: 5, ore: 10 },
  2: { odds: 0.15, sure: 20, ore: 20 },
};
/** successful T2 → T3 upgrades a week */
export const T3_WEEK = 3;

/** a boss cleared in a counted climb drops a piece this often (owner 2026-12-03); slot null = the player picks the slot */
export const DROP_ODDS = 0.5;
export interface BossDrop {
  slot: GearSlot | null;
  /** [lower tier, higher tier] and the chance of the higher one */
  tiers: [GearTier, GearTier];
  high: number;
  /** every `sure`-th clear of this floor drops `sureTier` for certain (counted per floor on the account) */
  sure: number;
  sureTier: GearTier;
}
export const BOSS_DROPS: Record<number, BossDrop> = {
  5: { slot: 'weapon', tiers: [1, 2], high: 0.2, sure: 10, sureTier: 1 },
  10: { slot: 'armour', tiers: [1, 2], high: 0.5, sure: 10, sureTier: 2 },
  15: { slot: 'charm', tiers: [2, 3], high: 0.2, sure: 10, sureTier: 2 },
  20: { slot: null, tiers: [2, 3], high: 0.5, sure: 3, sureTier: 3 },
};
/** one step of the guiding lantern (crafted, never given for losing; owner 2026-12-02): light shards of the zone, a core, wood, ore */
export const LIGHT_COST = { shards: 3, core: 1, wood: 20, ore: 20 };
export const LIGHT_ZONES = 4;
/** the floor that stopped the team adds up to this many shards, by the share of its monster's HP taken */
export const SHARDS_BY_DAMAGE = 2;
/** the first counted clear of this floor gives one T1 piece of a slot the player picks (once per account) */
export const GIFT_FLOOR = 3;

export interface GearItem {
  id: string;
  slot: GearSlot;
  tier: GearTier;
  /** weapon / armour */
  special?: { id: GearSpecial; step: number };
  /** charm */
  charm?: CharmKind;
  /** climbs left (0 = broken) */
  left: number;
  on?: string;
  /** never reaches the market: T1, worn once, upgraded, or converted from a worn Kit */
  bound: boolean;
  /** rerolls since the last best step */
  rolls: number;
  /** a rerolled special waiting for "keep old or take new" */
  next?: { id: GearSpecial; step: number };
  madeAt: number;
}
export interface GearStore {
  items: GearItem[];
  parts: Record<GearSlot, number>;
  /** failed upgrade tries in a row per slot type: [T1 → T2, T2 → T3] */
  tries: Record<GearSlot, [number, number]>;
  week: number;
  /** T2 → T3 upgrades done in `week` */
  t3: number;
  /** the last random request (its id and answer): a retry gets the same answer, not another roll */
  last?: { rid: string; res: unknown };
  /** the Kits this account had before equipment (kept so the conversion can be checked) */
  oldKit: Kit[];
  /** boss floor → counted clears since its last certain drop */
  clears: Record<number, number>;
  /** pieces waiting for the player to pick the slot; the dice were rolled with the drop, so a retry never re-rolls */
  choices: { id: string; tier: GearTier; dice: [number, number] }[];
  /** the F3 gift was given */
  gift?: true;
  /** the guiding lantern: shards and steps per 5-floor zone, cores, the game day of the last core */
  light: { shards: number[]; steps: number[]; cores: number; coreDay: number };
}

const newLight = () => ({ shards: [0, 0, 0, 0], steps: [0, 0, 0, 0], cores: 0, coreDay: -1 });
export const newGear = (): GearStore => ({
  items: [],
  parts: { weapon: 0, armour: 0, charm: 0 },
  tries: { weapon: [0, 0], armour: [0, 0], charm: [0, 0] },
  week: 0,
  t3: 0,
  oldKit: [],
  clears: {},
  choices: [],
  light: newLight(),
});

const newId = (v: Vault) => `g${v.nextId++}`;
const touch = (v: Vault, now: number) => {
  v.updatedAt = now;
};
/** may be listed once the market takes equipment (the market PR); not shown to players before that */
export const gearTradable = (g: GearItem) => g.tier >= 2 && !g.bound && !g.on;

// ---------- the market (player to player only: the house sells and buys no equipment, owner 2026-12-03) ----------
/** a market product: slot, tier and the special (or charm kind); the step and climbs left show per listing */
export const keyOfGear = (g: Pick<GearItem, 'slot' | 'tier' | 'special' | 'charm'>) => `gear:${g.slot}:${g.tier}:${g.special?.id ?? g.charm ?? ''}`;
export function validGearKey(key: string): boolean {
  const m = /^gear:(weapon|armour|charm):([23]):(\w+)$/.exec(key);
  if (!m) return false;
  const slot = m[1] as GearSlot;
  return slot === 'charm' ? CHARM_KINDS.includes(m[3] as CharmKind) : specialsOf(slot).includes(m[3] as GearSpecial);
}
/** take a tradable piece out of the bag (escrow for a listing); a piece waiting for a reroll pick stays */
export function takeGear(v: Vault, id: string, now: number): GearItem | null {
  const s = v.gear;
  const g = s?.items.find((x) => x.id === id);
  if (!s || !g || !gearTradable(g) || g.next) return null;
  s.items = s.items.filter((x) => x.id !== id);
  touch(v, now);
  return g;
}
/** a piece into the bag (bought, or a listing taken back): it gets a new id here; a full bag refuses it */
export function putGear(v: Vault, g: GearItem, now: number): string | null {
  const s = v.gear;
  if (!s) return 'no equipment yet';
  if (bagCount(s) >= GEAR_BAG) return 'bag full';
  const { on: _on, next: _next, ...rest } = g;
  s.items.push({ ...rest, id: newId(v) });
  touch(v, now);
  return null;
}
export const bagCount = (s: GearStore) => s.items.filter((g) => !g.on).length;
const addParts = (s: GearStore, slot: GearSlot, n: number) => {
  s.parts[slot] += n;
};

/** one roll (0 ≤ r < 1) → a special's step: the better, the rarer */
export function rollStep(r: number): number {
  let x = r * 100;
  for (let i = 0; i < SPECIAL_STEPS - 1; i++) {
    if (x < SPECIAL_ODDS[i]) return i;
    x -= SPECIAL_ODDS[i];
  }
  return SPECIAL_STEPS - 1;
}
const pick = <T>(xs: T[], r: number): T => xs[Math.min(xs.length - 1, Math.floor(r * xs.length))];

/** a new piece: `dice` = [which special or charm, its step] */
function makePiece(v: Vault, slot: GearSlot, tier: GearTier, dice: [number, number], now: number): GearItem {
  return {
    id: newId(v), slot, tier,
    ...(slot === 'charm' ? { charm: pick(CHARM_KINDS, dice[0]) } : { special: { id: pick(specialsOf(slot), dice[0]), step: rollStep(dice[1]) } }),
    left: GEAR_RUNS, bound: tier === 1, rolls: 0, madeAt: now,
  };
}

/** a Tower drop; with a full bag it becomes parts instead (nothing is lost) */
export function dropGear(v: Vault, slot: GearSlot, tier: GearTier, dice: [number, number], now: number): { item: GearItem } | { parts: number; slot: GearSlot } | string {
  const s = v.gear;
  if (!s) return 'no equipment yet';
  if (!GEAR_SLOTS.includes(slot) || !(tier === 1 || tier === 2 || tier === 3)) return 'bad gear';
  touch(v, now);
  if (bagCount(s) >= GEAR_BAG) {
    addParts(s, slot, SCRAP_PARTS[tier]);
    return { parts: SCRAP_PARTS[tier], slot };
  }
  const item = makePiece(v, slot, tier, dice, now);
  s.items.push(item);
  return { item };
}

export type DropOut = { floor: number; sure: boolean } & ({ item: GearItem } | { parts: number; slot: GearSlot } | { choice: string; tier: GearTier });
/** what a counted climb that reached `reached` drops (server dice) */
export function climbDrops(v: Vault, reached: number, dice: () => number, now: number): DropOut[] {
  const s = v.gear;
  if (!s) return [];
  const out: DropOut[] = [];
  const choice = (floor: number, sure: boolean, tier: GearTier) => {
    const c = { id: `c${v.nextId++}`, tier, dice: [dice(), dice()] as [number, number] };
    s.choices.push(c);
    out.push({ floor, sure, choice: c.id, tier });
  };
  if (reached >= GIFT_FLOOR && !s.gift) {
    s.gift = true;
    choice(GIFT_FLOOR, true, 1);
  }
  for (const [f, d] of Object.entries(BOSS_DROPS)) {
    const floor = Number(f);
    if (reached < floor) continue;
    const n = (s.clears[floor] ?? 0) + 1;
    const sure = n >= d.sure;
    s.clears[floor] = sure ? 0 : n;
    const hit = dice();
    if (!sure && hit >= DROP_ODDS) continue;
    const tier = sure ? d.sureTier : dice() < d.high ? d.tiers[1] : d.tiers[0];
    if (!d.slot) choice(floor, sure, tier);
    else {
      const r = dropGear(v, d.slot, tier, [dice(), dice()], now);
      if (typeof r !== 'string') out.push({ floor, sure, ...r });
    }
  }
  touch(v, now);
  return out;
}

/** lantern steps the engine uses (`light` of a climb); undefined when none */
export const lightOf = (v: Vault): number[] | undefined => (v.gear && v.gear.light.steps.some((x) => x > 0) ? [...v.gear.light.steps] : undefined);
/**
 * The lantern after a counted climb. Shards come from the zone the team stopped in: one per floor cleared there, and up
 * to SHARDS_BY_DAMAGE for the HP taken off the monster that stopped it (nothing taken = none). Clearing a zone's boss
 * burns one step of that zone.
 */
export function lightAfterClimb(v: Vault, c: { reached: number; stop?: { foe: number; foeMax: number } }, now: number): { zone: number; shards: number } | null {
  const s = v.gear;
  if (!s) return null;
  for (let z = 0; z < LIGHT_ZONES; z++) if (c.reached >= ZONE_FLOORS * (z + 1) && s.light.steps[z] > 0) s.light.steps[z]--;
  touch(v, now);
  if (c.reached >= ZONE_FLOORS * LIGHT_ZONES) return null;
  const zone = Math.floor(c.reached / ZONE_FLOORS);
  const taken = c.stop && c.stop.foeMax > 0 ? Math.max(0, Math.min(c.stop.foeMax, c.stop.foeMax - c.stop.foe)) : 0;
  const shards = c.reached - zone * ZONE_FLOORS + (taken > 0 ? Math.floor((SHARDS_BY_DAMAGE * taken) / c.stop!.foeMax) : 0);
  s.light.shards[zone] += shards;
  return { zone, shards };
}
/** a light core needs a finished Arena run of at least this many fights (owner 2026-12-03: no core for giving up at once) */
export const CORE_FIGHTS = 3;
/** a finished Arena run of CORE_FIGHTS fights or more: one core a game day */
export function lightCore(v: Vault, day: number, fights: number, now: number): boolean {
  const s = v.gear;
  if (!s || fights < CORE_FIGHTS || s.light.coreDay === day) return false;
  s.light.coreDay = day;
  s.light.cores++;
  touch(v, now);
  return true;
}

/** Kit T1 / T2 → weapon + armour of the tier, Kit T3 → weapon T3 + armour T2 (owner 2026-12-03); worn stays worn */
const KIT_TO: Record<1 | 2 | 3, [GearTier, GearTier]> = { 1: [1, 1], 2: [2, 2], 3: [3, 2] };
/**
 * Opens the equipment store and turns every Kit into equipment (also one that arrives later, e.g. a Kit listing that
 * comes back). Deterministic (dice from the Kit's id), so the same store always converts the same way. Worn Kits go
 * first; a Kit whose pieces do not fit the bag stays a Kit and is converted once there is room (nothing is lost).
 */
export function openGear(v: Vault, now: number): void {
  const s = (v.gear ??= newGear());
  // a store saved by an earlier build
  s.clears ??= {};
  s.choices ??= [];
  s.light ??= newLight();
  const done: Kit[] = [];
  for (const k of [...v.kit].sort((a, b) => Number(!!b.on) - Number(!!a.on))) {
    const wears = (slot: GearSlot) => !!k.on && !s.items.some((x) => x.on === k.on && x.slot === slot);
    const room = (['weapon', 'armour'] as const).filter((slot) => !wears(slot)).length;
    if (bagCount(s) + room > GEAR_BAG) continue;
    const left = Math.max(1, Math.min(GEAR_RUNS, Math.ceil(k.uses / 2)));
    (['weapon', 'armour'] as const).forEach((slot, i) => {
      const dice: [number, number] = [hashSeed('kit', k.id, slot, 'id') / 2 ** 32, hashSeed('kit', k.id, slot, 'step') / 2 ** 32];
      const g = makePiece(v, slot, KIT_TO[k.tier][i], dice, k.madeAt);
      g.left = left;
      if (wears(slot)) {
        g.on = k.on;
        g.bound = true;
      }
      s.items.push(g);
    });
    done.push(k);
  }
  if (!done.length) return;
  s.oldKit.push(...done);
  v.kit = v.kit.filter((k) => !done.includes(k));
  touch(v, now);
}

/** what a hero wears, for the Tower engine (broken pieces left out) */
export function gearSetOf(v: Vault, hero: string): GearSet {
  const set: GearSet = {};
  for (const g of v.gear?.items ?? []) {
    if (g.on !== hero || g.left < 1) continue;
    set[g.slot] = { tier: g.tier, ...(g.special ? { special: { ...g.special } } : {}), ...(g.charm ? { charm: g.charm } : {}) };
  }
  return set;
}
/** a counted climb: every working piece these heroes wear loses one */
export function wearGear(v: Vault, heroes: string[], now: number): string[] {
  const broke: string[] = [];
  for (const g of v.gear?.items ?? []) {
    if (!g.on || !heroes.includes(g.on) || g.left < 1) continue;
    g.left--;
    if (g.left === 0) broke.push(g.id);
  }
  touch(v, now);
  return broke;
}

// ---------- player ops ----------
export type GearOp =
  | { op: 'gearEquip'; id: string; hero: string }
  /** synthesise back to a core: always free, nothing changes but the hero */
  | { op: 'gearOff'; id: string }
  | { op: 'gearRepair'; id: string }
  | { op: 'gearScrap'; id: string }
  /** pick the slot of a waiting piece (id = the choice) */
  | { op: 'gearChoose'; id: string; slot: GearSlot }
  /** one lantern step for a zone (0-3) */
  | { op: 'lightMake'; zone: number }
  /** random: alone in its request, with a request id */
  | { op: 'gearUp'; id: string }
  | { op: 'gearRoll'; id: string; keep?: boolean }
  /** keep the old special or take the new one */
  | { op: 'gearPick'; id: string; take: boolean };
export const GEAR_OPS = ['gearEquip', 'gearOff', 'gearRepair', 'gearScrap', 'gearChoose', 'lightMake', 'gearUp', 'gearRoll', 'gearPick'];
export const GEAR_RANDOM = ['gearUp', 'gearRoll'];

export interface GearOpOut {
  ore: number;
  wood?: number;
  /** upgrade or reroll answer */
  res?: { kind: 'up'; ok: boolean; tier: GearTier; tries: number } | { kind: 'roll'; next: { id: GearSpecial; step: number } };
}

/** One player op: an error string, or the ore it costs. `dice` is read only by the random ops. */
export function applyGearOp(v: Vault, o: GearOp, owned: string[], wallet: { ore: number; wood: number }, dice: () => number, now: number, week: number): GearOpOut | string {
  const s = v.gear;
  if (!s) return 'no equipment yet';
  if (o?.op === 'lightMake') {
    const z = o.zone;
    if (!Number.isInteger(z) || z < 0 || z >= LIGHT_ZONES) return 'bad op';
    if (s.light.steps[z] >= LIGHT_MAX) return 'lantern full';
    if (s.light.shards[z] < LIGHT_COST.shards) return 'not enough light shards';
    if (s.light.cores < LIGHT_COST.core) return 'no light core';
    if (wallet.wood < LIGHT_COST.wood) return 'not enough wood';
    if (wallet.ore < LIGHT_COST.ore) return 'not enough ore';
    s.light.shards[z] -= LIGHT_COST.shards;
    s.light.cores -= LIGHT_COST.core;
    s.light.steps[z]++;
    touch(v, now);
    return { ore: LIGHT_COST.ore, wood: LIGHT_COST.wood };
  }
  if (!o || typeof o.id !== 'string') return 'bad op';
  if (o.op === 'gearChoose') {
    const c = s.choices.find((x) => x.id === o.id);
    if (!c) return 'no such item';
    if (!GEAR_SLOTS.includes(o.slot)) return 'bad op';
    s.choices = s.choices.filter((x) => x !== c);
    const r = dropGear(v, o.slot, c.tier, c.dice, now);
    return typeof r === 'string' ? r : { ore: 0 };
  }
  const g = s.items.find((x) => x.id === o.id);
  if (!g) return 'no such item';
  touch(v, now);
  switch (o.op) {
    case 'gearEquip': {
      if (typeof o.hero !== 'string' || !owned.includes(o.hero)) return 'hero not owned';
      if (g.on === o.hero) return { ore: 0 };
      const worn = s.items.find((x) => x.on === o.hero && x.slot === g.slot);
      // a piece from the bag swaps places with the worn one; a piece from another hero sends the worn one to the bag
      if (worn && g.on && bagCount(s) >= GEAR_BAG) return 'bag full';
      if (worn) delete worn.on;
      g.on = o.hero;
      g.bound = true;
      return { ore: 0 };
    }
    case 'gearOff': {
      if (!g.on) return { ore: 0 };
      if (bagCount(s) >= GEAR_BAG) return 'bag full';
      delete g.on;
      return { ore: 0 };
    }
    case 'gearRepair': {
      if (g.left >= GEAR_RUNS) return 'not worn out';
      const ore = REPAIR_ORE[g.tier];
      if (wallet.ore < ore) return 'not enough ore';
      g.left = GEAR_RUNS;
      return { ore };
    }
    case 'gearScrap': {
      if (g.on) return 'worn';
      s.items = s.items.filter((x) => x !== g);
      addParts(s, g.slot, SCRAP_PARTS[g.tier]);
      return { ore: 0 };
    }
    case 'gearUp': {
      if (g.tier === 3) return 'top tier';
      if (g.next) return 'pick a special first';
      const rule = UPGRADE[g.tier];
      const i = g.tier === 1 ? 0 : 1;
      if (s.week !== week) {
        s.week = week;
        s.t3 = 0;
      }
      if (g.tier === 2 && s.t3 >= T3_WEEK) return 'weekly T3 limit';
      if (s.parts[g.slot] < 1) return 'not enough parts';
      if (wallet.ore < rule.ore) return 'not enough ore';
      s.parts[g.slot]--;
      const tries = s.tries[g.slot][i] + 1;
      const ok = tries >= rule.sure || dice() < rule.odds;
      s.tries[g.slot][i] = ok ? 0 : tries;
      if (ok) {
        if (g.tier === 2) s.t3++;
        g.tier = (g.tier + 1) as GearTier;
        g.bound = true;
      }
      return { ore: rule.ore, res: { kind: 'up', ok, tier: g.tier, tries: s.tries[g.slot][i] } };
    }
    case 'gearRoll': {
      if (!g.special) return 'no special';
      if (g.next) return 'pick a special first';
      const ore = REROLL_ORE[g.tier];
      if (wallet.ore < ore) return 'not enough ore';
      const id = o.keep === true ? g.special.id : pick(specialsOf(g.slot), dice());
      g.rolls++;
      const step = g.rolls >= REROLL_SURE ? SPECIAL_STEPS - 1 : rollStep(dice());
      if (step === SPECIAL_STEPS - 1) g.rolls = 0;
      g.next = { id, step };
      return { ore, res: { kind: 'roll', next: { ...g.next } } };
    }
    case 'gearPick': {
      if (!g.next) return 'nothing to pick';
      if (typeof o.take !== 'boolean') return 'bad op';
      if (o.take) g.special = g.next;
      delete g.next;
      return { ore: 0 };
    }
    default:
      return 'bad op';
  }
}

/** what the client sees */
export function gearView(v: Vault, week: number) {
  const s = v.gear;
  if (!s) return null;
  return {
    items: s.items,
    parts: s.parts,
    tries: s.tries,
    t3Left: T3_WEEK - (s.week === week ? s.t3 : 0),
    bag: { n: bagCount(s), max: GEAR_BAG },
    clears: Object.fromEntries(Object.entries(BOSS_DROPS).map(([f, d]) => [f, { n: s.clears[Number(f)] ?? 0, sure: d.sure }])),
    light: { ...s.light, max: LIGHT_MAX, cost: LIGHT_COST, coreFights: CORE_FIGHTS },
    /** the F3 gift was given */
    gift: !!s.gift,
    /** the dice stay on the server */
    choices: s.choices.map((c) => ({ id: c.id, tier: c.tier })),
  };
}

/** a stored equipment part: fill what is missing, drop what is not a piece (never throws) */
export function loadGear(x: unknown): GearStore | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const base = newGear();
  const s = x as Partial<GearStore>;
  const items = (Array.isArray(s.items) ? s.items : []).filter((g) => !!g && typeof g.id === 'string' && GEAR_SLOTS.includes(g.slot) && (g.tier === 1 || g.tier === 2 || g.tier === 3));
  return {
    ...base,
    ...s,
    items,
    parts: { ...base.parts, ...(s.parts ?? {}) },
    tries: { ...base.tries, ...(s.tries ?? {}) },
    oldKit: Array.isArray(s.oldKit) ? s.oldKit : [],
    clears: { ...(s.clears ?? {}) },
    choices: Array.isArray(s.choices) ? s.choices : [],
    light: { ...base.light, ...(s.light ?? {}) },
  };
}
