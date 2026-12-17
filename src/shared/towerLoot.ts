// What each cleared floor of a counted Tower climb gave: the scene's loot burst and the floor's reward panel show
// exactly this (no picture loot). Built by the server (routes/tower.ts) and by the chain client (towerChain.ts) from
// the climb's real rewards.

/** stardust a cleared floor pays on chain (climb.rs DUST_FLOOR / DUST_BOSS, owner 2026-12-17: "a little bit") */
export const CHAIN_DUST_FLOOR = 1;
export const CHAIN_DUST_BOSS = 3;

export interface FloorLoot {
  n: number;
  ore: number;
  stardust: number;
  /** eggs this floor dropped into the bag, and drops the full bag could not take */
  eggs: ('tower' | 'boss')[];
  missed: number;
  /** equipment drops (a piece, parts or a pick) and light shards */
  gear: number;
  shards: number;
  moonstone: number;
  /** a first clear this season */
  first: boolean;
}

export type LootFloor = { n: number; kind: string; cleared: boolean };

/** the stardust a chain climb pays for its cleared floors (climb.rs climb_dust) */
export const chainFloorDust = (kind: string) => (kind !== 'normal' ? CHAIN_DUST_BOSS : CHAIN_DUST_FLOOR);

/** an empty entry per cleared floor, ore and stardust filled in */
export function floorLootBase(floors: readonly LootFloor[], o: { ore: number; oreFloors: number; dust: boolean }): FloorLoot[] {
  return floors
    .filter((f) => f.cleared)
    .map((f) => ({ n: f.n, ore: f.n <= o.oreFloors ? o.ore : 0, stardust: o.dust ? chainFloorDust(f.kind) : 0, eggs: [], missed: 0, gear: 0, shards: 0, moonstone: 0, first: false }));
}

/** first clears and the Moonstone they (and the weekly top floor) gave, onto their floors */
export function addClears(out: FloorLoot[], firstClear: readonly number[], moon: { firstMoon: readonly number[]; top: number; total: number }) {
  let left = moon.total;
  for (const e of out) {
    if (!firstClear.includes(e.n)) continue;
    e.first = true;
    if (moon.firstMoon.includes(e.n) && left > 0) (e.moonstone++, left--);
  }
  // what is left is the weekly clear of the top floor
  const top = out.find((e) => e.n === moon.top);
  if (top && left > 0) top.moonstone += left;
}

/**
 * The game server's climb (routes/tower.ts): ore, eggs (as they rolled, floor by floor), equipment drops (on their
 * floor), the light shards of the zone the climb stopped in (one a floor cleared there, the damage share and a stop on
 * a zone's first floor on the last floor cleared), first clears and their Moonstone.
 */
export function serverFloorLoot(
  floors: readonly LootFloor[],
  r: { moonstone: number; firstClear: readonly number[]; gear?: readonly { floor: number }[]; light?: { zone: number; shards: number } },
  eggsAt: ReadonlyMap<number, { got: ('tower' | 'boss')[]; missed: number }>,
  o: { ore: number; oreFloors: number; firstMoon: readonly number[]; top: number; zoneFloors: number },
): FloorLoot[] {
  const out = floorLootBase(floors, { ore: o.ore, oreFloors: o.oreFloors, dust: false });
  const at = (n: number) => out.find((e) => e.n === n);
  for (const [n, e] of eggsAt) {
    const f = at(n);
    if (f) (f.eggs = [...e.got], f.missed = e.missed);
  }
  for (const d of r.gear ?? []) {
    const f = at(d.floor);
    if (f) f.gear++;
  }
  if (r.light) {
    const zone = out.filter((e) => Math.floor((e.n - 1) / o.zoneFloors) === r.light!.zone);
    let left = r.light.shards;
    for (const e of zone) if (left > 0) (e.shards++, left--);
    const last = zone.at(-1) ?? out.at(-1);
    if (last && left > 0) last.shards += left;
  }
  addClears(out, r.firstClear, { firstMoon: o.firstMoon, top: o.top, total: r.moonstone });
  return out;
}

/** the sum over the floors (what the end card shows) */
export function lootTotal(fl: readonly FloorLoot[]) {
  return fl.reduce((a, e) => ({ ore: a.ore + e.ore, stardust: a.stardust + e.stardust, eggs: a.eggs + e.eggs.length, missed: a.missed + e.missed, gear: a.gear + e.gear, shards: a.shards + e.shards, moonstone: a.moonstone + e.moonstone }), { ore: 0, stardust: 0, eggs: 0, missed: 0, gear: 0, shards: 0, moonstone: 0 });
}
