// Town crafting for the Tower (v5.1 build plan task 11; design: claude.ai doc "v5.1 Core loop").
// Kit is ore-heavy (it competes with town upgrades: "the Kit-or-growth choice"); supplies cost lumber-hours
// (wood ≈ 6 an hour per worker, src/sim/farm.ts RATE). 4 crafts a day. Kit T1 is bound; T2 can be sold once the market
// opens; T3 (Attuned, needs Moonstone) is P1. Numbers are [I] first guesses for the economy check (task 17).
export type CraftId = 'kit1' | 'kit2' | 'ration' | 'spareHeart';
export const CRAFT_IDS: CraftId[] = ['kit1', 'kit2', 'ration', 'spareHeart'];
export const CRAFT_COST: Record<CraftId, { wood?: number; ore?: number; crystal?: number }> = {
  kit1: { ore: 40, wood: 20 },
  kit2: { ore: 120, wood: 60, crystal: 1 },
  ration: { wood: 15 }, // ~2.5 lumber-hours
  spareHeart: { wood: 25, ore: 5 }, // ~4 lumber-hours
};
export const CRAFTS_PER_DAY = 4;
