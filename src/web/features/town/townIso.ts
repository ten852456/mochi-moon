// Isometric town layout (2026-12-01): the diamond tile grid, which tile is dust / road / plaza / plot / water, the
// road network (ROADS), and the spots where heroes work and rest. Pure maths, no Phaser and no DOM,
// so the painter (townIsoArt.ts), the life layer (townLife.ts) and the scene all read the same map.
import { BUILDINGS } from './townData';

/** world size (view.ts: the canvas is 640×300 units) */
export const W = 640;
export const H = 300;
/** one tile: a 2:1 diamond */
export const TW = 64;
export const TH = 32;
/** screen position of tile (0, 0): the plaza centre */
export const OX = 320;
export const OY = 160;

export type Tile = [number, number];
export type Pt = [number, number];
export type Ground = 'dust' | 'road' | 'plaza' | 'plot' | 'water';

/** Screen position (world units) of a tile's centre; fractions give points between tiles. */
export const iso = (gx: number, gy: number): Pt => [OX + ((gx - gy) * TW) / 2, OY + ((gx + gy) * TH) / 2];
/** The tile under a screen point. */
export const tileAt = (x: number, y: number): Tile => {
  const a = (x - OX) / (TW / 2);
  const b = (y - OY) / (TH / 2);
  return [Math.round((a + b) / 2), Math.round((b - a) / 2)];
};
export const tkey = (gx: number, gy: number) => `${gx},${gy}`;
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** plaza: the 3×3 tiles round the centre */
export const PLAZA_R = 1;
/** the egg nest stands in the Hatchery's yard (tile fractions: right of the house) */
export const NEST: Pt = [-0.15, 6.55];
/** lantern posts at the plaza corners and by the arena gate (tile fractions) */
export const LANTERNS: Pt[] = [
  [-1.5, 1.5], [1.5, -1.5], [-1.5, -1.5], [2.2, 1.2],
];
/** the moon fountain stands on the plaza's centre tile: nobody walks through it (heroes already rest round it) */
export const FOUNTAIN: Tile = [0, 0];
const isFountain = (gx: number, gy: number) => gx === FOUNTAIN[0] && gy === FOUNTAIN[1];
/**
 * Painted props (2026-12-10, prompts/town-decor.txt): where each stands (feet, tile fractions) and how wide it shows
 * (world units). On dust clear of the yards, the roads (ROADS) and the landmark labels, or the fountain's own tile.
 */
export const PROPS_AT: { id: 'fountain' | 'sakura' | 'bench' | 'sign'; at: Pt; w: number }[] = [
  { id: 'fountain', at: [0, 0], w: 54 },
  // a sakura by the pool (the yards leave no room for more without hiding a landmark)
  { id: 'sakura', at: [7.1, -3.1], w: 48 },
  // a bench beside the east loop, looking at the pool
  { id: 'bench', at: [6, -2.85], w: 36 },
  // the signpost on the plaza's west corner, where the plaza lane and the west loop meet
  { id: 'sign', at: [-1.1, 1.15], w: 28 },
];
/** the moonlit pool: 2×2 tiles at the right edge, a tile clear of the board's and the Dressing Room's plots */
const POOL: Tile[] = [[6, -5], [7, -5], [6, -4], [7, -4]];
const inPool = (gx: number, gy: number) => POOL.some(([x, y]) => x === gx && y === gy);

/**
 * The road network (2026-12-10), drawn by hand rather than searched: the yards touch corner to corner, so a tile
 * search made detours that vanished under them. Mirror-symmetric left/right (gx ↔ gy):
 * - a lane round the plaza's top half, in front of the Mine, the Shrine (its yard corner) and the Lumber Yard;
 * - a loop on each side: out between the Mine and the Magic Tower, past the Hero Hall, along the Hatchery's front and
 *   back up beside the Arena (mirrored: Lumber Yard / Market, Notice Board, Dressing Room);
 * - a short spur into each outer yard and the Arena (the Magic Tower and the Market open onto the plaza).
 * Polylines in tile coordinates (the painter clips them off the plaza); every integer tile they pass is a road tile (walk graph), and the two diagonal
 * steps through the gaps between yard corners are walk links too (PINCH).
 */
export const ROADS: Pt[][] = [
  // the plaza lane, shrine yard → Mine front → plaza corner, and its mirror past the Lumber Yard
  [[-2, -1.6], [-2, 1]],
  [[-1.6, -2], [1, -2]],
  // west loop: plaza corner → between Mine and Magic Tower → past the Hero Hall → the Hatchery's front → up by the Arena
  [[-2, 1], [-3, 2], [-3, 5], [1, 5], [1, 1]],
  // east loop (mirror)
  [[1, -2], [2, -3], [5, -3], [5, 1], [1, 1]],
  // spurs into the yards
  [[-3, 3], [-3.6, 3]], // Hero Hall
  [[-1, 5], [-1, 5.6]], // Hatchery
  [[3, -3], [3, -3.6]], // Notice Board
  [[5, -1], [5.6, -1]], // Dressing Room
  [[1, 3], [1.6, 3]], // Arena (west side)
  [[3, 1], [3, 1.6]], // Arena (east side)
];
/** diagonal walk links through the gaps between two yard corners (each in ROADS) */
const PINCH: [Tile, Tile][] = [
  [[-2, 1], [-3, 2]],
  [[1, -2], [2, -3]],
];
/** the integer tiles a road polyline passes (ends rounded toward the line, so spurs that poke into a yard add nothing) */
function roadTiles(line: Pt[]): Tile[] {
  const out: Tile[] = [];
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1];
    const [x1, y1] = line[i];
    // step along the longer axis, one whole tile at a time; keep the points where the other axis is whole too
    const alongX = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
    const [a0, a1] = alongX ? [x0, x1] : [y0, y1];
    for (let v = Math.ceil(Math.min(a0, a1)); v <= Math.floor(Math.max(a0, a1)); v++) {
      const f = a1 === a0 ? 0 : (v - a0) / (a1 - a0);
      const o = alongX ? y0 + (y1 - y0) * f : x0 + (x1 - x0) * f;
      if (Math.abs(o - Math.round(o)) < 1e-6) out.push(alongX ? [v, Math.round(o)] : [Math.round(o), v]);
    }
  }
  return out;
}

export interface Layout {
  ground: Map<string, Ground>;
  /** tile → landmark id for plot tiles */
  plotOf: Map<string, string>;
  /** the painted roads: polylines in tile coordinates (ROADS) */
  lines: Pt[][];
  /** tiles townsfolk may walk on (roads + plaza) */
  walk: Tile[];
  /** plaza and near-road tiles where idle heroes and folk stand around (not the plaza's centre, not hidden behind the arena) */
  rest: Tile[];
  /** decoration tiles: trees, plants and rocks (stable, seeded) */
  trees: Tile[];
  plants: Tile[];
  rocks: Tile[];
}

/** tile range that covers the screen, with a margin (and the whole pool, which reaches past it) */
export function visibleTiles(): Tile[] {
  const out: Tile[] = [];
  for (let gx = -14; gx <= 14; gx++)
    for (let gy = -14; gy <= 14; gy++) {
      const [x, y] = iso(gx, gy);
      if (x > -TW && x < W + TW && y > -TH && y < H + TH) out.push([gx, gy]);
    }
  // last, so every other tile keeps its place in the decorations' seeded rolls
  for (const t of POOL) if (!out.some((o) => o[0] === t[0] && o[1] === t[1])) out.push(t);
  return out;
}

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const STEPS: Tile[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Breadth-first path over tiles `ok` allows, from a to b (both included). Null when there is none. */
export function findPath(a: Tile, b: Tile, ok: (t: Tile) => boolean, links: [Tile, Tile][] = []): Tile[] | null {
  const prev = new Map<string, string | null>([[tkey(a[0], a[1]), null]]);
  const queue: Tile[] = [a];
  const goal = tkey(b[0], b[1]);
  while (queue.length) {
    const t = queue.shift()!;
    const k = tkey(t[0], t[1]);
    if (k === goal) {
      const out: Tile[] = [];
      for (let c: string | null = k; c; c = prev.get(c) ?? null) out.unshift(c.split(',').map(Number) as Tile);
      return out;
    }
    // keep going straight first: roads come out as long legs with one bend, not staircases
    const extra = links.flatMap(([p, q]) => (tkey(p[0], p[1]) === k ? [q] : tkey(q[0], q[1]) === k ? [p] : []));
    for (const n of [...STEPS.map(([dx, dy]): Tile => [t[0] + dx, t[1] + dy]), ...extra]) {
      const nk = tkey(n[0], n[1]);
      if (prev.has(nk) || (nk !== goal && !ok(n))) continue;
      prev.set(nk, k);
      queue.push(n);
    }
  }
  return null;
}

function build(): Layout {
  const ground = new Map<string, Ground>();
  const plotOf = new Map<string, string>();
  const tiles = visibleTiles();
  for (const [gx, gy] of tiles) ground.set(tkey(gx, gy), inPool(gx, gy) ? 'water' : 'dust');
  for (const [gx, gy] of tiles) if (cheb([gx, gy], [0, 0]) <= PLAZA_R) ground.set(tkey(gx, gy), 'plaza');
  for (const b of BUILDINGS)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const k = tkey(b.pos[0] + dx, b.pos[1] + dy);
        ground.set(k, 'plot');
        plotOf.set(k, b.id);
      }
  for (const line of ROADS)
    for (const [gx, gy] of roadTiles(line)) if (ground.get(tkey(gx, gy)) === 'dust') ground.set(tkey(gx, gy), 'road');
  const walk = tiles.filter(([gx, gy]) => {
    const g = ground.get(tkey(gx, gy));
    return (g === 'road' || g === 'plaza') && !isFountain(gx, gy);
  });
  const arena = BUILDINGS.find((b) => b.id === 'arena');
  const behindArena = ([gx, gy]: Tile) => {
    if (!arena) return false;
    const [x, y] = iso(gx, gy);
    const [ax, ay] = iso(arena.pos[0], arena.pos[1]);
    return Math.abs(x - ax) < 52 && y < ay && y > ay - 84;
  };
  // the plaza and the first stretch of each road: room for every idle hero to run about
  const rest = walk.filter(([gx, gy]) => cheb([gx, gy], [0, 0]) <= PLAZA_R + 2 && !(gx === 0 && gy === 0) && !behindArena([gx, gy]));
  // decorations: on dust, clear of plots, roads and the labels under each landmark
  const rnd = seeded(20261201);
  const nearRoad = (t: Tile) => walk.some((w) => cheb(w, t) <= 1);
  const labelZone = ([gx, gy]: Tile) => {
    const [x, y] = iso(gx, gy);
    return BUILDINGS.some((b) => {
      const [bx, by] = iso(b.pos[0], b.pos[1]);
      return Math.abs(x - bx) < 70 && y > by - 6 && y < by + 44;
    });
  };
  const trees: Tile[] = [];
  const plants: Tile[] = [];
  const rocks: Tile[] = [];
  for (const t of tiles) {
    const roll = rnd();
    if (ground.get(tkey(t[0], t[1])) !== 'dust' || labelZone(t) || PROPS_AT.some((p) => cheb(t, [Math.round(p.at[0]), Math.round(p.at[1])]) === 0)) continue;
    const [x, y] = iso(t[0], t[1]);
    const nearPlot = BUILDINGS.some((b) => cheb(t, b.pos) <= 2);
    if (nearPlot || nearRoad(t) || y > H - 10) {
      if (roll < 0.2) (roll < 0.11 ? plants : rocks).push(t);
      continue;
    }
    // trees mostly round the edges, so they frame the town and never hide a landmark
    const edge = x < 70 || x > W - 70 || y < 40 || y > H - 50;
    if (roll < (edge ? 0.55 : 0.3)) trees.push(t);
    else if (roll < 0.7) plants.push(t);
    else if (roll < 0.78) rocks.push(t);
  }
  return { ground, plotOf, lines: ROADS, walk, rest, trees, plants, rocks };
}

export const LAYOUT: Layout = build();

/** the tree a moon pup lives under (it hops round it, so the tree stays a sorted sprite) */
export const PUP_TREE: Tile | null =
  LAYOUT.trees.find(([gx, gy]) => {
    const [x, y] = iso(gx, gy);
    return x > 40 && x < W - 40 && y > 60 && y < H - 30;
  }) ?? null;
/** where the other moon pup hops: the near bank of the pool */
export const POOL_HOME: Pt = iso(5.3, -3.1);

/** One decoration: where it stands (feet), its scale against its texture's world size, and whether it is painted
 * into the ground texture. Baked ones are where nothing can ever walk behind them, so they need no depth sort and
 * cost nothing per frame (the rest stay sprites sorted by their feet). */
export interface Deco {
  kind: 'tree' | 'plant' | 'rock';
  x: number;
  y: number;
  /** size against the texture's own world size (tree 48×60, plant 26×18, rock 20×14) */
  scale: number;
  baked: boolean;
}
const TEX_W = { tree: 48, plant: 26, rock: 20 };
const SHOW_W = { tree: 48, plant: 24, rock: 18 };
function decos(): Deco[] {
  const out: Deco[] = [];
  const movers = [...LAYOUT.walk, ...BUILDINGS.map((b) => b.pos), ...(PUP_TREE ? [PUP_TREE] : []), tileAt(POOL_HOME[0], POOL_HOME[1])];
  const add = (kind: Deco['kind'], tiles: Tile[]) =>
    tiles.forEach((t, i) => {
      const [x, y] = iso(t[0], t[1]);
      const ox = ((i * 37) % 11) - 5;
      const oy = ((i * 53) % 7) - 3;
      const far = movers.every((m, j) => cheb(m, t) >= (j < LAYOUT.walk.length ? 2 : 3));
      out.push({ kind, x: x + ox * 2, y: y + oy, scale: (SHOW_W[kind] / TEX_W[kind]) * (0.9 + ((i * 13) % 5) * 0.05), baked: far });
    });
  add('tree', LAYOUT.trees);
  add('plant', LAYOUT.plants);
  add('rock', LAYOUT.rocks);
  return out.sort((a, b) => a.y - b.y);
}
export const DECO: Deco[] = decos();

/** where a landmark's working heroes stand: in front of the sprite, on its plot (up to 5 slots) */
export function workSpot(id: string, slot: number): Pt {
  const b = BUILDINGS.find((x) => x.id === id);
  const [x, y] = b ? iso(b.pos[0], b.pos[1]) : [OX, OY];
  const OFF: Pt[] = [[-28, 13], [28, 13], [-46, 3], [46, 3], [0, 20]];
  const [ox, oy] = OFF[slot % OFF.length];
  return [x + ox, y + oy];
}

/** where heroes in a run wait: either side of the arena gate (they keep their job; display only) */
export function arenaSpot(slot: number): Pt {
  const b = BUILDINGS.find((x) => x.id === 'arena');
  const [x, y] = b ? iso(b.pos[0], b.pos[1]) : [OX, OY];
  const OFF: Pt[] = [[-64, -2], [64, -2], [-80, -14], [80, -14], [-50, 10]];
  const [ox, oy] = OFF[slot % OFF.length];
  return [x + ox, y + oy];
}

/**
 * Screen waypoints from one point to another over the roads and the plaza, entering the plots of `plots` only
 * (the landmark a hero walks from or to). Falls back to a straight line when the map has no way.
 */
export function walkPath(from: Pt, to: Pt, plots: string[] = []): Pt[] {
  const ok = (t: Tile) => {
    const k = tkey(t[0], t[1]);
    const g = LAYOUT.ground.get(k);
    return ((g === 'road' || g === 'plaza') && !isFountain(t[0], t[1])) || plots.includes(LAYOUT.plotOf.get(k) ?? '');
  };
  const p = findPath(tileAt(from[0], from[1]), tileAt(to[0], to[1]), ok, PINCH);
  if (!p) return [to];
  // the first and last tiles are replaced by the exact points
  const mid = p.slice(1, -1).map(([gx, gy]) => iso(gx, gy));
  return [...mid, to];
}

/** Neighbour walk tiles (4-way) of a walk tile. */
export function walkNeighbours(t: Tile): Tile[] {
  const out: Tile[] = [];
  for (const [dx, dy] of STEPS) {
    const g = LAYOUT.ground.get(tkey(t[0] + dx, t[1] + dy));
    if (g === 'road' || g === 'plaza') out.push([t[0] + dx, t[1] + dy]);
  }
  for (const [p, q] of PINCH) {
    if (p[0] === t[0] && p[1] === t[1]) out.push(q);
    else if (q[0] === t[0] && q[1] === t[1]) out.push(p);
  }
  return out;
}
