/**
 * Pick mode's runes: Combos are bonds between touching skills, and bonds that draw one of these shapes wake its rune.
 * A shape counts in any place, turned or mirrored, and may have more bonds around it. Each rune works once.
 * Pure and deterministic, like ./board.ts.
 */
import { HEXES } from './hexes';

export type RuneId = 'spear' | 'bolt' | 'crescent' | 'star' | 'fullmoon';
export type RuneGain = 'power' | 'haste' | 'hp' | 'leech';
type Spot = readonly [number, number];
export interface Rune {
  id: RuneId;
  /** what it gives the whole team, in % */
  gain: RuneGain;
  n: number;
  /** its skills, in the axial places of HEXES, and the bonds between them */
  at: readonly Spot[];
  bonds: readonly (readonly [number, number])[];
}
/** from the easiest shape to the hardest. No triangle: three skills almost never bond in a ring, by the types their Combos ask for */
export const RUNES: readonly Rune[] = [
  { id: 'spear', gain: 'power', n: 8, at: [[-1, 0], [0, 0], [1, 0]], bonds: [[0, 1], [1, 2]] },
  { id: 'bolt', gain: 'haste', n: 10, at: [[-1, 0], [0, 0], [0, 1], [1, 1]], bonds: [[0, 1], [1, 2], [2, 3]] },
  { id: 'crescent', gain: 'hp', n: 15, at: [[0, -1], [-1, 0], [-1, 1], [0, 1]], bonds: [[0, 1], [1, 2], [2, 3]] },
  { id: 'star', gain: 'leech', n: 10, at: [[0, 0], [1, -1], [0, 1], [-1, 0]], bonds: [[0, 1], [0, 2], [0, 3]] },
  { id: 'fullmoon', gain: 'power', n: 25, at: [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]], bonds: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]] },
];

/** one bond as a number, the same from both ends */
const bond = (i: number, j: number) => Math.min(i, j) * HEXES.length + Math.max(i, j);
const turn = ([a, b]: Spot): Spot => [-b, a + b];
const flip = ([a, b]: Spot): Spot => [b, a];
/** every way each shape can lie on the board: the hexagons it stands on and its bonds */
const WAYS = RUNES.map((r) => {
  const ways = new Map<string, { hexes: number[]; bonds: number[] }>();
  for (let side = 0; side < 2; side++) {
    let at = side ? r.at.map(flip) : [...r.at];
    for (let t = 0; t < 6; t++, at = at.map(turn)) {
      for (const [x, y] of HEXES) {
        // its first skill stands on this hexagon
        const hexes = at.map(([a, b]) => HEXES.findIndex(([c, d]) => c === a - at[0][0] + x && d === b - at[0][1] + y));
        if (hexes.includes(-1)) continue;
        const bonds = r.bonds.map(([i, j]) => bond(hexes[i], hexes[j]));
        ways.set([...bonds].sort((p, q) => p - q).join(), { hexes, bonds });
      }
    }
  }
  return [...ways.values()];
});

/** a rune that is awake, and the hexagons that draw it, in the order of its shape */
export interface Awake { rune: Rune; hexes: number[] }
export function runesOf(links: readonly { from: number; to: number }[]): Awake[] {
  const on = new Set(links.map((l) => bond(l.from, l.to)));
  if (on.size < 2) return [];
  return RUNES.flatMap((rune, i) => {
    const way = WAYS[i].find((w) => w.bonds.every((b) => on.has(b)));
    return way ? [{ rune, hexes: way.hexes }] : [];
  });
}
/** what the runes give together, in % */
export function runeGains(awake: readonly Awake[]): Record<RuneGain, number> {
  const sum = { power: 0, haste: 0, hp: 0, leech: 0 };
  for (const { rune } of awake) sum[rune.gain] += rune.n;
  return sum;
}
