/** axial places: 0 = the centre, 1-6 = the inner ring, 7-18 = the outer ring, each clockwise from the upper right */
export const HEXES: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1],
  [1, -2], [2, -2], [2, -1], [2, 0], [1, 1], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-1, -1], [0, -2],
];
