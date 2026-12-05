/**
 * Sizes for text drawn on the Phaser canvas. The canvas is a 640×300 world scaled to fit the screen, so a 9 px label
 * is 5–6 px on an upright phone. A scene asks `sceneFont(designSize, cssPxPerWorldUnit)` when it builds a text and
 * again when the screen or the "Large text" setting changes (layout.ts `stageScale`, textSize.ts `onBigText`):
 * - no text is under TEXT_FLOOR CSS px on screen (TEXT_FLOOR_BIG with Large text), as far as `cap` allows: a caller
 *   passes the largest size its box can hold;
 * - Large text also makes the small print 25% larger; text that is a heading already (40 px and up) stays.
 */
import { isBigText } from './textSize';

/** smallest canvas text on screen, CSS px */
export const TEXT_FLOOR = 11;
const BIG = 1.25;
export const TEXT_FLOOR_BIG = TEXT_FLOOR * BIG;

/** how much Large text grows a design size: ×1.25 up to 20 px, fading to ×1 at 40 px (the order of sizes is kept) */
const grown = (base: number) => base * (1 + (BIG - 1) * Math.max(0, Math.min(1, (40 - base) / 20)));

/**
 * Font size in world px for a text designed at `base`. `perUnit`: CSS px per world unit where the text shows
 * (canvas scale × the camera's zoom over the canvas's own). `cap`: the most its place can hold (default 2.2 × base).
 */
export function sceneFont(base: number, perUnit: number, cap = base * 2.2): number {
  const big = isBigText();
  const floor = (big ? TEXT_FLOOR_BIG : TEXT_FLOOR) / Math.max(0.05, perUnit);
  const want = Math.max(big ? grown(base) : base, floor);
  // half pixels: the text is drawn at 2× or more, and a size that moves by less would redraw for nothing
  return Math.round(Math.max(base, Math.min(cap, want)) * 2) / 2;
}

/** `sceneFont` as a style value */
export const scenePx = (base: number, perUnit: number, cap?: number) => `${sceneFont(base, perUnit, cap)}px`;
