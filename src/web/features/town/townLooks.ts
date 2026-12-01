// The look of a producing landmark by its level (owner board "Town stages", 2026-12-01): ruin → repaired (Lv1-4) →
// complete (Lv5, the original td-*.webp) → gold → moon. Gold and moon follow the real ×2 steps of the incremental layer
// in src/sim/farm.ts (levelMult: ×2 at Lv15, ×4 at Lv25), so a new look always means "output ×2". The shrine stops at
// Lv5 (v5.1), so it never gets past complete. A landmark damaged by the season calamity shows the ruin look too.
// Each look is one webp; the scene loads only the looks in use (townScene.ts).
import * as F from '../../../sim/farm';
import { IMAGES } from '../../art/assets';
import type { FarmView } from '../../app/api';

export type Look = 'ruin' | 'repaired' | 'complete' | 'gold' | 'moon';
export const LOOKS: Look[] = ['ruin', 'repaired', 'complete', 'gold', 'moon'];
export type Producer = F.Building;

/** how many ×2 steps of the incremental layer this level has passed (matches levelMult's 2 ** floor((lv − 5) / 10)) */
export const doublings = (b: Producer, lv: number) => (b === 'shrine' ? 0 : Math.max(0, Math.floor((lv - F.TABLE_LV) / 10)));
/** the first level of each ×2 look */
export const GOLD_LV = F.TABLE_LV + 10;
export const MOON_LV = F.TABLE_LV + 20;

export function lookOf(b: Producer, lv: number, damaged?: string | null): Look {
  if (lv <= F.RUIN_LV || damaged === b) return 'ruin';
  if (lv < F.TABLE_LV) return 'repaired';
  const d = doublings(b, lv);
  return d === 0 ? 'complete' : d === 1 ? 'gold' : 'moon';
}

/** the level where the next look starts (null: none left for this landmark) */
export function nextLookAt(b: Producer, lv: number): number | null {
  if (lv <= F.RUIN_LV) return 1;
  if (lv < F.TABLE_LV) return F.TABLE_LV;
  if (b === 'shrine' || lv >= MOON_LV) return null;
  return lv < GOLD_LV ? GOLD_LV : MOON_LV;
}

const IMG = IMAGES as unknown as Record<string, string | undefined>;
const CAP: Record<Producer, string> = { lumber: 'Lumber', mine: 'Mine', shrine: 'Shrine' };
const SUFFIX: Record<Look, string> = { ruin: 'Ruin', repaired: 'Repaired', complete: '', gold: 'Gold', moon: 'Moon' };
/** asset key of a look (IMAGES); a look without art falls back to the complete sprite */
export function lookKey(b: Producer, look: Look): string {
  const k = `td${CAP[b]}${SUFFIX[look]}`;
  return IMG[k] ? k : `td${CAP[b]}`;
}
export const lookUrl = (key: string) => IMG[key] ?? '';
/**
 * Every look is 360 px wide and its round base ends ~42 px above the image bottom (like the complete sprites, which
 * the scene anchors at 0.86 of ~300 px), whatever sits on top (a broken roof, moon sparkles): anchor by the base.
 */
export const lookOriginY = (texH: number) => 1 - 42 / texH;

/** tag colours per look: fill, text, CSS (board: grey ruin, lilac repaired, cream complete, gold, moon violet) */
export const LOOK_COLOR: Record<Look, { fill: number; text: string }> = {
  ruin: { fill: 0x9a92ba, text: '#150e27' },
  repaired: { fill: 0xd4c8f7, text: '#3a2b48' },
  complete: { fill: 0xfff4e4, text: '#3a2b48' },
  gold: { fill: 0xffd572, text: '#3a2b48' },
  moon: { fill: 0xc49cff, text: '#150e27' },
};

/** the next level (or the repair) is affordable and allowed */
export function canUpgrade(f: FarmView, b: Producer): boolean {
  const lv = f.lv[b];
  if (lv >= F.maxLvOf(b)) return false;
  const have: Record<string, number> = { ...f.res, stardust: f.stardust };
  return Object.entries(F.upgradeCost(lv)).every(([k, v]) => (have[k] ?? 0) >= (v ?? 0));
}
