/**
 * The Tower darkens as it rises: its own colours on the low floors, dark emerald through the middle, crimson at the top.
 * One tone per floor (and in between, for the sky): the outer wall and the roof are tinted with it, and the sky behind
 * the tower and its clouds and stars take its colours. The rooms inside (the fights) keep their own colours.
 * Display only: nothing here changes a climb.
 */

export interface FloorTone {
  /** tint of the outer wall seen in the tower view */
  shell: number;
  /** the sky behind this height */
  sky: number;
  /** clouds drifting past this height */
  cloud: number;
  /** stars at this height */
  star: number;
}

/** the tone at a floor, by stops: as drawn (F1-4), into dark emerald (F9-13), into crimson (F17), deep crimson at F20 */
const STOPS: [number, FloorTone][] = [
  [1, { shell: 0xffffff, sky: 0x3a2a6a, cloud: 0xb9a8f0, star: 0xffffff }],
  [4, { shell: 0xffffff, sky: 0x2c2058, cloud: 0xb9a8f0, star: 0xffffff }],
  [9, { shell: 0x8fd8bc, sky: 0x0f3a30, cloud: 0x7fd8b0, star: 0xd8fff0 }],
  [13, { shell: 0x7cd0b0, sky: 0x08261e, cloud: 0x6cc8a0, star: 0xd0ffe8 }],
  [17, { shell: 0xf08a96, sky: 0x4a1028, cloud: 0xf08a9a, star: 0xffd0d6 }],
  [20, { shell: 0xe8707e, sky: 0x2a0614, cloud: 0xff7a8a, star: 0xffc0c8 }],
];

const mix = (a: number, b: number, t: number) => {
  const ch = (s: number) => {
    const x = (a >> s) & 255;
    const y = (b >> s) & 255;
    return Math.round(x + (y - x) * t) << s;
  };
  return ch(16) | ch(8) | ch(0);
};

/** the tone at floor position f (1 = the ground floor, 20 = the top; fractions blend, outside the tower holds the end) */
export function floorTone(f: number): FloorTone {
  if (f <= STOPS[0][0]) return STOPS[0][1];
  for (let i = 1; i < STOPS.length; i++) {
    const [n1, a] = STOPS[i - 1];
    const [n2, b] = STOPS[i];
    if (f <= n2) {
      const t = (f - n1) / (n2 - n1);
      return {
        shell: mix(a.shell, b.shell, t),
        sky: mix(a.sky, b.sky, t),
        cloud: mix(a.cloud, b.cloud, t),
        star: mix(a.star, b.star, t),
      };
    }
  }
  return STOPS[STOPS.length - 1][1];
}
