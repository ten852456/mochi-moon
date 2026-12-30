/**
 * The fight's camera: which part of the 640×300 arena a fight screen of w × h CSS px shows, and how far apart the
 * fighters stand. The canvas takes the whole slot (no letterbox); the shot is as close as it can be while it holds
 * both fighters, the room for numbers over their heads, and the HUD lying on the arena's top edge.
 */

/** the arena's world size */
const W = 640;
const H = 300;
/** world y the HUD's lower edge may come down to (status words rise to just under it), and the lowest floor shown */
const HEAD_ROOM = 86;
const FLOOR = 284;
/** fighters' distance: as wide as in the old shot, closer on a narrow (upright) screen so both can be drawn big */
const GAP = 230;
const GAP_MIN = 150;
/** room on the outer side of a fighter (its art, a knockback) */
const SIDE = 66;

export interface FightView {
  /** CSS px per world unit */
  s: number;
  /** visible world rect */
  x: number;
  y: number;
  w: number;
  h: number;
  /** world y of the HUD's lower edge */
  hud: number;
  /** how far the boards reach in from the left and the right edge (world units) */
  side: number;
  /** x of the two fighters */
  pos: [number, number];
}

/** the plain view (shop, hero pick, results): the whole arena, no HUD over it */
export const WHOLE: FightView = { s: 1, x: 0, y: 0, w: W, h: H, hud: 0, side: 0, pos: [(W - GAP) / 2, (W + GAP) / 2] };

/**
 * w, h: the slot; hud: how far the HUD reaches down from its top edge; side: what lies over its left and its right
 * edge (the Arena's boards), so the fighters stand between them (all CSS px)
 */
export function fightView(w: number, h: number, hud: number, side = 0): FightView {
  const free = w - 2 * side;
  const close = Math.min((h - hud) / (FLOOR - HEAD_ROOM), free / (GAP_MIN + 2 * SIDE));
  // never wider than the painted arena
  const s = Math.max(close, w / W, h / H);
  const vw = w / s;
  const vh = h / s;
  const gap = Math.max(GAP_MIN, Math.min(GAP, free / s - 2 * SIDE));
  const y = Math.max(0, Math.min(H, Math.max(FLOOR, vh)) - vh);
  return { s, x: (W - vw) / 2, y, w: vw, h: vh, hud: y + hud / s, side: side / s, pos: [(W - gap) / 2, (W + gap) / 2] };
}
