// Tower equipment on chain, client side (program onchain/programs/mochi-game/src/gear.rs): one public account per
// wallet (["gear", owner]), read here as the same equipment view the server sends (shared/gear.ts gearView), so the
// equipment screen works unchanged. Pure (no RPC): tests/chain-gear-check.ts. The sends live in towerChain.ts.
// Not on chain yet: the guiding lantern (its view says max 0: the screen hides it) and equipment on the Market.
import { BOSS_DROPS, CORE_FIGHTS, GEAR_BAG, LIGHT_COST, T3_WEEK, type DropOut, type GearItem, type GearOp, type GearOpOut } from '../../../shared/gear';
import { weekOf } from '../../../shared/vault';
import { HEROES } from '../../../sim/heroes';
import { ARMOUR_SPECIALS, CHARM_KINDS, GEAR_SLOTS, WEAPON_SPECIALS, type GearSet, type GearSlot, type GearSpecial, type GearTier } from '../../../sim/towerGear';
import type { VaultView } from '../../app/api';

/** gear.rs Gear offsets, the 8-byte discriminator included (program test `account_sizes_for_the_client`: 1,008 B) */
export const GEAR_AT = {
  req: 52, week: 56, climbNo: 60, parts: 68, reqKind: 76, resKind: 78, resOk: 79, resTier: 80, resTries: 81, t3: 82, gift: 83,
  tries: 84, clears: 90, nItems: 94, nChoices: 95, nDrops: 96, nBroke: 97, broke: 98, drops: 116, choices: 156, items: 220, size: 1008,
} as const;
const REC = 12;
/** GearRec.flags */
const GF = { BOUND: 1, NEXT: 2 };
/** DropRec.kind */
const DK = { ITEM: 1, PARTS: 2, CHOICE: 3 };
/** a random op's kind (gear_request) */
export const GR = { UP: 1, ROLL: 2, CHOOSE: 3 } as const;
/** gear_act ops, 4 bytes each: [op, id u16, argument] */
const GOP = { gearEquip: 1, gearOff: 2, gearRepair: 3, gearScrap: 4, gearPick: 5 } as const;
/** every Kit still in the store becomes equipment */
export const GOP_KITS = [6, 0, 0, 0];

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const special = (slot: GearSlot, kind: number, step: number) => ({ id: (slot === 'weapon' ? WEAPON_SPECIALS : ARMOUR_SPECIALS)[kind] as GearSpecial, step });

export function gearItemOf(b: Uint8Array): GearItem {
  const slot = GEAR_SLOTS[b[2]];
  const on = b[7] ? HEROES[b[7] - 1]?.id : undefined;
  return {
    id: String(dv(b).getUint16(0, true)), slot, tier: b[3] as GearTier,
    ...(slot === 'charm' ? { charm: CHARM_KINDS[b[4]] } : { special: special(slot, b[4], b[5]) }),
    left: b[6], ...(on ? { on } : {}), bound: !!(b[8] & GF.BOUND), rolls: b[9],
    ...(b[8] & GF.NEXT ? { next: special(slot, b[10], b[11]) } : {}), madeAt: 0,
  };
}
const itemsOf = (a: Uint8Array) => Array.from({ length: a[GEAR_AT.nItems] }, (_, i) => gearItemOf(a.subarray(GEAR_AT.items + i * REC, GEAR_AT.items + (i + 1) * REC)));

export type ChainGear = NonNullable<VaultView['gear']>;
/** the equipment screen's view; null = the wallet has no Gear account yet (made before its first counted climb) */
export function gearViewOf(a: Uint8Array | null, now = Date.now()): ChainGear {
  const b = a ?? new Uint8Array(GEAR_AT.size);
  const d = dv(b);
  const items = itemsOf(b);
  return {
    items,
    parts: Object.fromEntries(GEAR_SLOTS.map((s, i) => [s, d.getUint16(GEAR_AT.parts + 2 * i, true)])) as Record<GearSlot, number>,
    tries: Object.fromEntries(GEAR_SLOTS.map((s, i) => [s, [b[GEAR_AT.tries + 2 * i], b[GEAR_AT.tries + 2 * i + 1]]])) as Record<GearSlot, [number, number]>,
    t3Left: T3_WEEK - (d.getUint32(GEAR_AT.week, true) === weekOf(now) ? b[GEAR_AT.t3] : 0),
    bag: { n: items.filter((g) => !g.on).length, max: GEAR_BAG },
    clears: Object.fromEntries(Object.entries(BOSS_DROPS).map(([f, x], i) => [f, { n: b[GEAR_AT.clears + i], sure: x.sure }])),
    light: { shards: [0, 0, 0, 0], steps: [0, 0, 0, 0], cores: 0, coreDay: -1, max: 0, cost: LIGHT_COST, coreFights: CORE_FIGHTS },
    gift: !!b[GEAR_AT.gift],
    choices: Array.from({ length: b[GEAR_AT.nChoices] }, (_, i) => ({ id: String(d.getUint16(GEAR_AT.choices + 4 * i, true)), tier: b[GEAR_AT.choices + 4 * i + 2] as GearTier })),
  };
}

/** what a hero wears and works (for a practice climb): the server's gearSetOf */
export function gearSetOn(items: readonly GearItem[], hero: string): GearSet {
  const set: GearSet = {};
  for (const g of items) if (g.on === hero && g.left > 0) set[g.slot] = { tier: g.tier, ...(g.special ? { special: g.special } : {}), ...(g.charm ? { charm: g.charm } : {}) };
  return set;
}

/** what climb `no` dropped and broke (null: the account is about another climb) */
export function gearLootOf(a: Uint8Array, no: number): { gear: DropOut[]; broke: string[] } | null {
  const d = dv(a);
  if (d.getUint32(GEAR_AT.climbNo, true) !== no) return null;
  const items = itemsOf(a);
  const gear: DropOut[] = [];
  for (let i = 0; i < a[GEAR_AT.nDrops]; i++) {
    const o = GEAR_AT.drops + 8 * i;
    const id = String(d.getUint16(o, true));
    const at = { floor: a[o + 2], sure: !!a[o + 3] };
    if (a[o + 4] === DK.PARTS) gear.push({ ...at, parts: a[o + 7], slot: GEAR_SLOTS[a[o + 5]] });
    else if (a[o + 4] === DK.CHOICE) gear.push({ ...at, choice: id, tier: a[o + 6] as GearTier });
    else {
      const item = items.find((g) => g.id === id);
      if (item) gear.push({ ...at, item });
    }
  }
  return { gear, broke: Array.from({ length: a[GEAR_AT.nBroke] }, (_, i) => String(d.getUint16(GEAR_AT.broke + 2 * i, true))) };
}

/** a pending random request, and the answer of the last one as the server words it */
export function gearRequestOf(a: Uint8Array): { waiting: boolean; req: number; kind: number; ok: boolean; res: GearOpOut['res'] } {
  const kind = a[GEAR_AT.resKind];
  return {
    waiting: a[GEAR_AT.reqKind] !== 0, req: dv(a).getUint32(GEAR_AT.req, true), kind, ok: !!a[GEAR_AT.resOk],
    res: kind === GR.UP ? { kind: 'up', ok: !!a[GEAR_AT.resOk], tier: a[GEAR_AT.resTier] as GearTier, tries: a[GEAR_AT.resTries] } : undefined,
  };
}

const idBytes = (id: string) => {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1 || n > 0xffff) throw new Error('no such item');
  return [n & 0xff, n >>> 8];
};
/** gear_request's arguments of a random op, or null for an op that is not random */
export function gearRandomArgs(o: GearOp): number[] | null {
  if (o.op === 'gearUp') return [GR.UP, ...idBytes(o.id), 0];
  if (o.op === 'gearRoll') return [GR.ROLL, ...idBytes(o.id), o.keep ? 1 : 0];
  if (o.op === 'gearChoose') return [GR.CHOOSE, ...idBytes(o.id), GEAR_SLOTS.indexOf(o.slot)];
  return null;
}
/** gear_act's 4 bytes of any other op */
export function gearOpBytes(o: GearOp): number[] {
  switch (o.op) {
    case 'gearEquip': {
      const h = HEROES.findIndex((x) => x.id === o.hero);
      if (h < 0) throw new Error('bad hero');
      return [GOP.gearEquip, ...idBytes(o.id), h];
    }
    case 'gearOff': case 'gearRepair': case 'gearScrap':
      return [GOP[o.op], ...idBytes(o.id), 0];
    case 'gearPick':
      return [GOP.gearPick, ...idBytes(o.id), o.take ? 1 : 0];
    default:
      throw new Error('bad op');
  }
}
export const isGearOp = (o: { op: string }): o is GearOp => o.op.startsWith('gear') || o.op === 'lightMake';

/** the words the equipment screen knows (gearUI ERR_TH) for a refusal of the program */
export function gearRefusal(code: string | null, op: GearOp['op']): string | null {
  switch (code) {
    case 'NotEnough': return 'not enough ore';
    case 'StoreFull': return 'bag full';
    case 'NoItem': return 'no such item';
    case 'NotOwner': return 'hero not owned';
    case 'ClaimedToday': return 'weekly T3 limit';
    case 'BadStatus': return op === 'gearRepair' ? 'not worn out' : op === 'gearScrap' ? 'worn' : op === 'gearPick' ? 'nothing to pick' : op === 'gearUp' || op === 'gearRoll' ? 'pick a special first' : null;
    default: return null;
  }
}
