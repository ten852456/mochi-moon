// Painted-in-code art for the isometric town. Every texture is baked ONCE (rig.ts bake) and only moved by transforms.
// TOWN_TEX is the texture-key table: to swap in real art, load an image under the same key in TownScene.preload()
// (bake() skips any key that already exists). Sizes in the table are the world size the scene shows them at.
// Style: DESIGN.md §5 (plum outline, flat pastel, one cel step, glow only round lights) and JJ's Tower v2 jelly
// monsters (round jelly bodies, dark rim + light core, thick outline, a face per mood).
import type Phaser from 'phaser';
import { bake, type Ctx } from '../../art/rig';
import { DECO, LAYOUT, TH, TW, W, H, iso, tkey, visibleTiles } from './townIso';
import { BUILDINGS } from './townData';

const INK = '#3a2b33';

/** Texture keys (and world sizes) of everything the town shows. Real art replaces a key 1:1. */
export const TOWN_TEX = {
  /** the whole tile map, 640×300 (re-paint it when the layout changes) */
  ground: 'iso_ground',
  /** decorations, feet at the bottom centre */
  tree: 'iso_tree', // 48×60
  bush: 'iso_bush', // 26×18
  rock: 'iso_rock', // 20×14
  /** lantern post (feet at the bottom), its hanging lantern (pivot at the hook) and the warm light (ADD) */
  post: 'iso_post', // 18×46
  lantern: 'iso_lantern', // 10×15
  glow: 'iso_glow', // 48×48
  /** particles (one pool): chimney smoke, star sparkle, firefly, heart, sweat drop */
  puff: 'iso_puff', // 16×16
  spark: 'iso_spark', // 12×12
  firefly: 'iso_firefly', // 8×8
  heart: 'iso_heart', // 10×9
  sweat: 'iso_sweat', // 6×8
  shadow: 'iso_shadow', // 22×8
  /** ⚔ badge over a worker spot while that hero is in a run */
  sword: 'iso_sword', // 16×16
  /** the builder's hammer of the upgrade moment (townMoments.ts), pivot near the grip end */
  hammer: 'iso_hammer', // 18×18
  /** mochi townsfolk rig: body per palette, ears per palette, one face per mood, one prop per personality */
  folkBody: (pal: number) => `iso_folk_body_${pal}`, // 24×21
  folkEars: (pal: number) => `iso_folk_ears_${pal}`, // 18×14
  face: (mood: Mood) => `iso_face_${mood}`, // 20×12
  prop: (id: PropId) => `iso_prop_${id}`, // 16×16
  /** a waving hand per palette, and the chat bubbles (dots, a music note) */
  folkHand: (pal: number) => `iso_folk_hand_${pal}`, // 7×7
  chat: 'iso_emote_chat', // 14×12
  note: 'iso_emote_note', // 14×12
  /** the moon pups (baby jelly critters) */
  pupBody: 'iso_pup_body', // 16×13
  /** landmarks and the nest: the generated webp sprites (docs/ops/ASSETS.md "Set 3: farm") */
  landmark: {
    mine: 'tdMine', shrine: 'tdShrine', lumber: 'tdLumber', hall: 'tdHall', arena: 'tdArena', board: 'tdBoard', tower: 'tdTower', market: 'tdMarket',
  } as Record<string, string>,
  nest: 'tdNest',
} as const;

export const MOODS = ['idle', 'blink', 'happy', 'surprised', 'sleepy'] as const;
export type Mood = (typeof MOODS)[number];
export const PROPS = ['basket', 'lantern', 'parcel', 'leaf', 'wood', 'flower', 'bow'] as const;
export type PropId = (typeof PROPS)[number];

/** jelly palettes: rim (dark), base, core (light) */
export const FOLK_PAL: [string, string, string][] = [
  ['#e2cfe0', '#fffaf3', '#ffffff'], // plain mochi
  ['#ec98b4', '#ffc4d6', '#ffe6ee'], // sakura
  ['#86c9a5', '#bff0d4', '#e6fff1'], // mint
  ['#a998e0', '#d9ccff', '#f1ebff'], // lavender
  ['#e3a77a', '#ffd6b0', '#fff0de'], // peach
];

// ---------------------------------------------------------------- drawing kit

function ell(c: Ctx, x: number, y: number, rx: number, ry: number, rot = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
}
function fillInk(c: Ctx, fill: string | CanvasGradient, lw = 1.6) {
  c.fillStyle = fill;
  c.fill();
  if (lw > 0) {
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.stroke();
  }
}
function glow(c: Ctx, x: number, y: number, r: number, rgb: string, a: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${a})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}
function diamond(c: Ctx, x: number, y: number, hw = TW / 2, hh = TH / 2) {
  c.beginPath();
  c.moveTo(x, y - hh);
  c.lineTo(x + hw, y);
  c.lineTo(x, y + hh);
  c.lineTo(x - hw, y);
  c.closePath();
}
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** A jelly blob like JJ's slimes: dark rim, base, light core, highlight, thick outline. Feet at (cx, base). */
function jelly(c: Ctx, cx: number, base: number, w: number, h: number, pal: [string, string, string], lw = 1.8) {
  const cy = base - h / 2;
  const shape = () => {
    c.beginPath();
    // a mochi: round top, slightly flat bottom
    c.moveTo(cx - w / 2, cy + h * 0.1);
    c.bezierCurveTo(cx - w / 2, cy - h * 0.62, cx + w / 2, cy - h * 0.62, cx + w / 2, cy + h * 0.1);
    c.bezierCurveTo(cx + w / 2, base + 0.5, cx - w / 2, base + 0.5, cx - w / 2, cy + h * 0.1);
    c.closePath();
  };
  shape();
  c.fillStyle = pal[0];
  c.fill();
  c.save();
  shape();
  c.clip();
  ell(c, cx - w * 0.04, cy - h * 0.05, w * 0.44, h * 0.44);
  c.fillStyle = pal[1];
  c.fill();
  ell(c, cx - w * 0.12, cy - h * 0.16, w * 0.26, h * 0.24);
  c.fillStyle = pal[2];
  c.globalAlpha = 0.7;
  c.fill();
  c.globalAlpha = 1;
  c.restore();
  // shine
  ell(c, cx - w * 0.22, cy - h * 0.3, w * 0.1, h * 0.06, -0.5);
  c.fillStyle = 'rgba(255,255,255,0.9)';
  c.fill();
  shape();
  c.lineWidth = lw;
  c.strokeStyle = INK;
  c.stroke();
}

// ---------------------------------------------------------------- the ground

const GRASS = ['#6a9c7b', '#659677', '#70a380', '#68997a'];
const ROAD = ['#dcc0a0', '#d6b996', '#e0c6a6'];
const PLAZA = ['#cdc1e8', '#c4b7e1'];
const SOIL = ['#c9ab8f', '#c3a488'];
const WATER = ['#5a7fc4', '#5479bf'];

const DECO_PAINT = { tree: [paintTree, 48, 60], bush: [paintBush, 26, 18], rock: [paintRock, 20, 14] } as const;

function paintGround(c: Ctx) {
  const rnd = seeded(77);
  c.fillStyle = GRASS[0];
  c.fillRect(0, 0, W, H);
  const tiles = visibleTiles().sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  const kind = (gx: number, gy: number) => LAYOUT.ground.get(tkey(gx, gy)) ?? 'grass';
  for (const [gx, gy] of tiles) {
    const [x, y] = iso(gx, gy);
    const g0 = kind(gx, gy);
    // roads and plots are painted on top of the grass afterwards (winding paths, one rimmed yard per plot)
    const g = g0 === 'road' || g0 === 'plot' ? 'grass' : g0;
    const odd = (gx + gy) & 1;
    const col = g === 'plaza' ? PLAZA[odd] : g === 'water' ? WATER[odd] : GRASS[Math.floor(rnd() * GRASS.length)];
    diamond(c, x, y, TW / 2 + 0.4, TH / 2 + 0.4);
    c.fillStyle = col;
    c.fill();
    if (g !== 'water') {
      // the grid: a faint edge, lighter on the top-left (light from the upper left, DESIGN §5)
      diamond(c, x, y, TW / 2 - 0.5, TH / 2 - 0.5);
      c.lineWidth = 0.8;
      c.strokeStyle = g === 'grass' ? 'rgba(30,50,45,0.16)' : g === 'plaza' ? 'rgba(110,95,160,0.45)' : 'rgba(110,80,60,0.25)';
      c.stroke();
      c.beginPath();
      c.moveTo(x - TW / 2 + 3, y);
      c.lineTo(x, y - TH / 2 + 1.5);
      c.lineTo(x + TW / 2 - 3, y);
      c.lineWidth = 0.8;
      c.strokeStyle = 'rgba(255,255,255,0.16)';
      c.stroke();
    }
    if (g === 'grass' && g0 === 'grass') {
      // flowers and tufts
      const n = rnd() < 0.45 ? 1 + Math.floor(rnd() * 3) : 0;
      for (let i = 0; i < n; i++) {
        const fx = x + (rnd() - 0.5) * TW * 0.6;
        const fy = y + (rnd() - 0.5) * TH * 0.5;
        const fc = ['#fff3f8', '#ffc4d6', '#ffe7a3', '#d9ccff'][Math.floor(rnd() * 4)];
        for (let k = 0; k < 4; k++) {
          ell(c, fx + Math.cos((k * Math.PI) / 2) * 1.2, fy + Math.sin((k * Math.PI) / 2) * 0.8, 1, 0.8);
          c.fillStyle = fc;
          c.fill();
        }
        ell(c, fx, fy, 0.6, 0.5);
        c.fillStyle = '#ffd56b';
        c.fill();
      }
      if (rnd() < 0.5) {
        const tx = x + (rnd() - 0.5) * TW * 0.5;
        const ty = y + (rnd() - 0.5) * TH * 0.4;
        c.beginPath();
        c.moveTo(tx - 2, ty);
        c.lineTo(tx - 1, ty - 3);
        c.moveTo(tx, ty);
        c.lineTo(tx, ty - 4);
        c.moveTo(tx + 2, ty);
        c.lineTo(tx + 1, ty - 3);
        c.lineWidth = 0.9;
        c.strokeStyle = 'rgba(40,80,60,0.55)';
        c.stroke();
      }
    } else if (g === 'plaza') {
      // cobbles: a small inner diamond highlight
      diamond(c, x - 2, y - 1, TW / 4, TH / 4);
      c.fillStyle = 'rgba(255,255,255,0.12)';
      c.fill();
    } else if (g === 'water' && rnd() < 0.5) {
      // lily pad
      const lx = x + (rnd() - 0.5) * 20;
      const ly = y + (rnd() - 0.5) * 8;
      c.beginPath();
      c.ellipse(lx, ly, 5, 2.6, 0, 0.3, Math.PI * 2 - 0.1);
      c.lineTo(lx, ly);
      c.closePath();
      fillInk(c, '#7fc79a', 0.8);
      if (rnd() < 0.5) {
        ell(c, lx + 1, ly - 1, 1.6, 1.2);
        c.fillStyle = '#ffc4d6';
        c.fill();
      }
    }
  }
  // roads: a sandy path along the tile centres, plaza → plot, with an ink edge and pebbles
  for (const b of BUILDINGS) {
    const path = LAYOUT.paths[b.id] ?? [];
    let from = 0;
    path.forEach(([gx, gy], i) => {
      if (kind(gx, gy) === 'plaza') from = i;
    });
    const pts = path.slice(Math.max(0, from)).map(([gx, gy]) => iso(gx, gy));
    if (pts.length < 2) continue;
    const stroke = (lw: number, col: string) => {
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) c.lineTo(x, y);
      c.lineWidth = lw;
      c.strokeStyle = col;
      c.stroke();
    };
    stroke(17, INK);
    stroke(14, ROAD[0]);
    stroke(6, ROAD[2]);
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      for (let k = 0; k < 3; k++) {
        const f = rnd();
        ell(c, x0 + (x1 - x0) * f + (rnd() - 0.5) * 8, y0 + (y1 - y0) * f + (rnd() - 0.5) * 4, 1.3, 0.8);
        c.fillStyle = 'rgba(150,115,90,0.45)';
        c.fill();
      }
    }
  }
  // plots: one yard per landmark, a soft diamond with a stone rim (the arena's is paved)
  for (const b of BUILDINGS) {
    const [x, y] = iso(b.pos[0], b.pos[1]);
    const hw = TW * 1.25;
    const hh = TH * 1.25;
    c.beginPath();
    c.moveTo(x, y - hh);
    c.quadraticCurveTo(x + hw * 0.55, y - hh * 0.55, x + hw, y);
    c.quadraticCurveTo(x + hw * 0.55, y + hh * 0.55, x, y + hh);
    c.quadraticCurveTo(x - hw * 0.55, y + hh * 0.55, x - hw, y);
    c.quadraticCurveTo(x - hw * 0.55, y - hh * 0.55, x, y - hh);
    c.closePath();
    const fill = c.createLinearGradient(x - hw, y - hh, x + hw, y + hh);
    const [a, d] = b.id === 'arena' ? PLAZA : SOIL;
    fill.addColorStop(0, a);
    fill.addColorStop(1, d);
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = 4.5;
    c.strokeStyle = INK;
    c.stroke();
    c.lineWidth = 3;
    c.strokeStyle = '#ddd3f2';
    c.stroke();
  }
  // edges: a stone rim round the pond and the plaza
  const edges: [number, number, number, number, number, number][] = [
    [-1, 0, -1, 0, 0, -1], // top-left edge: left corner → top corner
    [0, -1, 0, -1, 1, 0], // top-right
    [1, 0, 1, 0, 0, 1], // bottom-right
    [0, 1, 0, 1, -1, 0], // bottom-left
  ];
  const corner = (x: number, y: number, k: number): [number, number] =>
    k === 0 ? [x - TW / 2, y] : k === 1 ? [x, y - TH / 2] : k === 2 ? [x + TW / 2, y] : [x, y + TH / 2];
  // corner index pairs per edge: tl = left(0)→top(1), tr = top(1)→right(2), br = right(2)→bottom(3), bl = bottom(3)→left(0)
  const pairs = [[0, 1], [1, 2], [2, 3], [3, 0]];
  for (const [gx, gy] of tiles) {
    const k = kind(gx, gy);
    if (k !== 'water' && k !== 'plaza') continue;
    const me = LAYOUT.plotOf.get(tkey(gx, gy)) ?? k;
    const [x, y] = iso(gx, gy);
    edges.forEach(([dx, dy], i) => {
      const nk = kind(gx + dx, gy + dy);
      const other = LAYOUT.plotOf.get(tkey(gx + dx, gy + dy)) ?? nk;
      if (other === me) return;
      if (k === 'plaza' && (nk === 'road' || nk === 'plot')) return; // roads and yards run straight onto the plaza
      const [a, b] = pairs[i];
      const p = corner(x, y, a);
      const q = corner(x, y, b);
      c.beginPath();
      c.moveTo(p[0], p[1]);
      c.lineTo(q[0], q[1]);
      c.lineWidth = k === 'plaza' ? 3 : 4;
      c.strokeStyle = INK;
      c.stroke();
      c.lineWidth = k === 'plaza' ? 1.6 : 2.6;
      c.strokeStyle = k === 'water' ? '#d3c8ea' : k === 'plaza' ? '#e6ddf7' : '#ddd3f2';
      c.stroke();
    });
  }
  // decorations nothing walks behind are painted right into the ground (back to front): no sprites, no sorting
  for (const d of DECO) {
    if (!d.baked) continue;
    const [draw, w, h] = DECO_PAINT[d.kind];
    c.save();
    c.translate(d.x - (w / 2) * d.scale, d.y - h * 0.95 * d.scale);
    c.scale(d.scale, d.scale);
    draw(c);
    c.restore();
  }
  // the plaza's moon ring round the nest
  const [px, py] = iso(0, 0);
  ell(c, px, py, 46, 23);
  c.lineWidth = 2;
  c.strokeStyle = 'rgba(255,244,228,0.55)';
  c.stroke();
  // a moon reflection in the pond
  const pond = [...LAYOUT.ground].filter(([, g]) => g === 'water').map(([k]) => k.split(',').map(Number));
  if (pond.length) {
    const mx = pond.reduce((a, t) => a + iso(t[0], t[1])[0], 0) / pond.length;
    const my = pond.reduce((a, t) => a + iso(t[0], t[1])[1], 0) / pond.length;
    glow(c, mx, my, 22, '255,240,200', 0.35);
    ell(c, mx, my, 7, 3);
    c.fillStyle = 'rgba(255,246,220,0.8)';
    c.fill();
  }
}

/**
 * The town's ground carried on past the canvas, for the land painted under its edge (townWorld.ts): the same tiles
 * and the same half-cut trees, so the edge of the canvas cannot be seen. The caller fades it out.
 */
export function paintGroundBeyond(c: Ctx, pad: number) {
  const rnd = seeded(31);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const own = new Set(visibleTiles().map(([x, y]) => tkey(x, y)));
  for (let gx = -22; gx <= 22; gx++)
    for (let gy = -22; gy <= 22; gy++) {
      const [x, y] = iso(gx, gy);
      if (own.has(tkey(gx, gy)) || x < -pad - TW || x > W + pad + TW || y < -pad - TH || y > H + pad + TH) continue;
      diamond(c, x, y, TW / 2 + 0.4, TH / 2 + 0.4);
      c.fillStyle = GRASS[Math.floor(rnd() * GRASS.length)];
      c.fill();
      diamond(c, x, y, TW / 2 - 0.5, TH / 2 - 0.5);
      c.lineWidth = 0.8;
      c.strokeStyle = 'rgba(30,50,45,0.16)';
      c.stroke();
    }
  paintGround(c);
}
/** the decorations that stand across the canvas edge (feet on either side), whole */
export function paintEdgeDeco(c: Ctx) {
  for (const d of DECO) {
    const [draw, w, h] = DECO_PAINT[d.kind];
    const hw = (w / 2) * d.scale;
    if (d.x - hw > 2 && d.x + hw < W - 2 && d.y - h * d.scale > 2 && d.y + 4 < H) continue;
    c.save();
    c.translate(d.x - hw, d.y - h * 0.95 * d.scale);
    c.scale(d.scale, d.scale);
    draw(c);
    c.restore();
  }
}

// ---------------------------------------------------------------- props on the map

function paintTree(c: Ctx) {
  ell(c, 24, 56, 15, 4);
  c.fillStyle = 'rgba(25,20,45,0.3)';
  c.fill();
  c.beginPath();
  c.moveTo(21, 57);
  c.quadraticCurveTo(22, 44, 19, 34);
  c.lineTo(27, 33);
  c.quadraticCurveTo(26, 45, 28, 57);
  c.closePath();
  fillInk(c, '#9a6a58');
  const blobs: [number, number, number][] = [[14, 28, 10], [34, 27, 10], [24, 18, 12], [16, 16, 8], [32, 14, 8], [24, 31, 9]];
  for (const [x, y, r] of blobs) {
    ell(c, x, y, r, r * 0.9);
    fillInk(c, '#f3a5c0', 1.8);
  }
  // fill over the inner outlines so only the silhouette stays inked
  for (const [x, y, r] of blobs) {
    ell(c, x, y, r - 1.3, r * 0.9 - 1.3);
    c.fillStyle = '#ffb8cf';
    c.fill();
  }
  for (const [x, y, r] of blobs.slice(2, 5)) {
    ell(c, x - r * 0.3, y - r * 0.3, r * 0.45, r * 0.35);
    c.fillStyle = '#ffd6e3';
    c.fill();
  }
  const rnd = seeded(5);
  for (let i = 0; i < 9; i++) {
    ell(c, 8 + rnd() * 32, 8 + rnd() * 26, 1.1, 1.1);
    c.fillStyle = '#fff4f8';
    c.fill();
  }
}

function paintBush(c: Ctx) {
  ell(c, 13, 16, 11, 2.6);
  c.fillStyle = 'rgba(25,20,45,0.28)';
  c.fill();
  for (const [x, y, r] of [[8, 11, 6], [18, 11, 6], [13, 7, 6]] as const) {
    ell(c, x, y, r, r * 0.85);
    fillInk(c, '#4f8a72', 1.5);
  }
  for (const [x, y, r] of [[8, 11, 6], [18, 11, 6], [13, 7, 6]] as const) {
    ell(c, x, y, r - 1.2, r * 0.85 - 1.2);
    c.fillStyle = '#5c9a7f';
    c.fill();
  }
  for (const [x, y] of [[9, 8], [15, 6], [18, 11], [11, 12]]) {
    ell(c, x, y, 1.3, 1.1);
    c.fillStyle = '#ffd1e0';
    c.fill();
  }
}

export function paintRock(c: Ctx) {
  ell(c, 10, 12, 8, 2);
  c.fillStyle = 'rgba(25,20,45,0.25)';
  c.fill();
  c.beginPath();
  c.moveTo(3, 11);
  c.quadraticCurveTo(2, 4, 9, 3);
  c.quadraticCurveTo(17, 2, 17, 9);
  c.quadraticCurveTo(17, 12, 10, 12);
  c.quadraticCurveTo(4, 12.5, 3, 11);
  fillInk(c, '#b8acd8', 1.4);
  ell(c, 11, 7, 2.2, 1.4);
  c.fillStyle = '#9d90c4';
  c.fill();
  ell(c, 7, 5.5, 2, 0.9, -0.3);
  c.fillStyle = 'rgba(255,255,255,0.5)';
  c.fill();
}

function paintPost(c: Ctx) {
  ell(c, 6, 44, 6, 1.8);
  c.fillStyle = 'rgba(25,20,45,0.3)';
  c.fill();
  c.beginPath();
  c.roundRect(4, 6, 4, 39, 1.5);
  fillInk(c, '#8d5d3e', 1.3);
  c.beginPath();
  c.roundRect(3, 6, 14, 3, 1.2);
  fillInk(c, '#a8734f', 1.3);
}

function paintLantern(c: Ctx) {
  // pivot at (5, 0): a string, then a round bunny-ear paper lantern
  c.beginPath();
  c.moveTo(5, 0);
  c.lineTo(5, 3);
  c.lineWidth = 1;
  c.strokeStyle = INK;
  c.stroke();
  for (const ex of [3, 7]) {
    ell(c, ex, 4, 1.2, 2.4, ex < 5 ? -0.3 : 0.3);
    fillInk(c, '#fff4e4', 0.9);
  }
  ell(c, 5, 9, 4.2, 4.6);
  fillInk(c, '#ffe7a3', 1.2);
  ell(c, 4, 8, 2, 2.2);
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fill();
  c.fillStyle = INK;
  c.fillRect(3.4, 9, 0.8, 0.9);
  c.fillRect(5.8, 9, 0.8, 0.9);
}

// ---------------------------------------------------------------- the mochi folk rig parts

function paintFace(c: Ctx, mood: Mood) {
  // 20×12, centre (10, 6); eyes at ±4
  const eye = (x: number) => {
    if (mood === 'blink' || mood === 'sleepy') {
      c.beginPath();
      if (mood === 'blink') c.arc(x, 5, 1.8, Math.PI * 0.15, Math.PI * 0.85);
      else {
        c.moveTo(x - 1.8, 6);
        c.lineTo(x + 1.8, 6);
      }
      c.lineWidth = 1.3;
      c.strokeStyle = INK;
      c.stroke();
    } else if (mood === 'happy') {
      c.beginPath();
      c.arc(x, 6.2, 1.8, Math.PI * 1.1, Math.PI * 1.9);
      c.lineWidth = 1.3;
      c.strokeStyle = INK;
      c.stroke();
    } else if (mood === 'surprised') {
      ell(c, x, 5, 2.3, 2.6);
      fillInk(c, '#ffffff', 0.9);
      ell(c, x, 5.3, 0.9, 1);
      c.fillStyle = INK;
      c.fill();
    } else {
      ell(c, x, 5, 1.4, 1.8);
      c.fillStyle = INK;
      c.fill();
      ell(c, x - 0.5, 4.3, 0.55, 0.55);
      c.fillStyle = '#ffffff';
      c.fill();
    }
  };
  eye(6);
  eye(14);
  // cheeks
  for (const x of [3, 17]) {
    ell(c, x, 8, 2, 1.1);
    c.fillStyle = mood === 'happy' ? 'rgba(255,120,160,0.65)' : 'rgba(255,140,170,0.45)';
    c.fill();
  }
  c.lineWidth = 1.1;
  c.strokeStyle = INK;
  if (mood === 'happy') {
    c.beginPath();
    c.arc(10, 8, 2, 0, Math.PI);
    c.closePath();
    c.fillStyle = '#7a2b44';
    c.fill();
    c.stroke();
    ell(c, 10, 9.4, 1, 0.5);
    c.fillStyle = '#ff8fb0';
    c.fill();
  } else if (mood === 'surprised' || mood === 'sleepy') {
    ell(c, 10, 9, mood === 'sleepy' ? 0.8 : 1.1, mood === 'sleepy' ? 0.7 : 1.3);
    c.stroke();
  } else {
    // a ":3" mochi mouth
    c.beginPath();
    c.arc(9, 8, 1, 0.1, Math.PI - 0.1);
    c.arc(11, 8, 1, 0.1, Math.PI - 0.1);
    c.stroke();
  }
}

function paintEars(c: Ctx, pal: [string, string, string]) {
  // 18×14, roots at the bottom centre (9, 14)
  for (const [x, rot] of [[5.5, -0.28], [12.5, 0.28]] as const) {
    ell(c, x, 7.5, 2.6, 6.6, rot);
    fillInk(c, pal[1], 1.4);
    ell(c, x, 8.2, 1.1, 4.4, rot);
    c.fillStyle = '#ffb3c7';
    c.fill();
  }
}

function paintProp(c: Ctx, id: PropId) {
  // 16×16; each one sits on the head or at the side (townLife.ts PROP_AT)
  if (id === 'leaf') {
    c.beginPath();
    c.moveTo(2, 12);
    c.quadraticCurveTo(4, 2, 14, 3);
    c.quadraticCurveTo(12, 12, 2, 12);
    fillInk(c, '#8fd19e', 1.3);
    c.beginPath();
    c.moveTo(3, 11);
    c.quadraticCurveTo(8, 7, 13, 4);
    c.lineWidth = 0.9;
    c.strokeStyle = '#4f8a72';
    c.stroke();
  } else if (id === 'lantern') {
    c.beginPath();
    c.moveTo(3, 16);
    c.lineTo(9, 3);
    c.lineWidth = 1.4;
    c.strokeStyle = '#8d5d3e';
    c.stroke();
    c.beginPath();
    c.moveTo(9, 3);
    c.lineTo(12, 4);
    c.lineTo(12, 6);
    c.lineWidth = 0.9;
    c.strokeStyle = INK;
    c.stroke();
    ell(c, 12, 9, 3, 3.4);
    fillInk(c, '#ffb3c7', 1.1);
    ell(c, 11.3, 8.3, 1.2, 1.5);
    c.fillStyle = 'rgba(255,255,255,0.6)';
    c.fill();
  } else if (id === 'basket') {
    for (const [x, y] of [[5, 7], [11, 7], [8, 4.5]]) {
      ell(c, x, y, 3, 2.6);
      fillInk(c, '#fffaf3', 1.1);
    }
    c.beginPath();
    c.moveTo(2, 8);
    c.lineTo(14, 8);
    c.lineTo(12.5, 13);
    c.lineTo(3.5, 13);
    c.closePath();
    fillInk(c, '#d29a6a', 1.2);
    c.beginPath();
    c.moveTo(3, 10.5);
    c.lineTo(13, 10.5);
    c.lineWidth = 0.7;
    c.strokeStyle = '#8d5d3e';
    c.stroke();
  } else if (id === 'flower') {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      ell(c, 8 + Math.cos(a) * 3, 8 + Math.sin(a) * 3, 2.4, 2.4);
      fillInk(c, '#ffc4d6', 1);
    }
    ell(c, 8, 8, 1.8, 1.8);
    fillInk(c, '#ffd56b', 0.9);
  } else if (id === 'parcel') {
    // a wrapped parcel with a ribbon
    c.beginPath();
    c.roundRect(2.5, 5, 11, 8, 1.5);
    fillInk(c, '#ffd6b0', 1.2);
    c.fillStyle = '#ff8fb0';
    c.fillRect(7.2, 5, 1.6, 8);
    c.fillRect(2.5, 8.2, 11, 1.4);
    for (const s of [-1, 1]) {
      ell(c, 8 + s * 2, 4.2, 2, 1.3, s * 0.5);
      fillInk(c, '#ff8fb0', 0.8);
    }
  } else if (id === 'wood') {
    // a bundle of three logs
    for (const [x, y] of [[5, 10], [11, 10], [8, 6.5]]) {
      c.beginPath();
      c.roundRect(x - 4.5, y - 2, 9, 4, 2);
      fillInk(c, '#c98f60', 1);
      ell(c, x + 3.6, y, 1.3, 1.6);
      fillInk(c, '#e6b588', 0.7);
    }
  } else {
    // a ribbon bow
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(8, 8);
      c.quadraticCurveTo(8 + s * 7, 2, 8 + s * 6.5, 9);
      c.quadraticCurveTo(8 + s * 5, 12, 8, 8);
      fillInk(c, '#9d7fd8', 1.1);
    }
    ell(c, 8, 8, 1.6, 1.6);
    fillInk(c, '#c9b4ff', 1);
  }
}

// ---------------------------------------------------------------- bake everything

/** Paint every town texture once (fast: a few dozen small canvases + one ground canvas). */
export function bakeTownArt(scene: Phaser.Scene) {
  const T = TOWN_TEX;
  bake(scene, T.ground, W, H, paintGround);
  bake(scene, T.tree, 48, 60, paintTree);
  bake(scene, T.bush, 26, 18, paintBush);
  bake(scene, T.rock, 20, 14, paintRock);
  bake(scene, T.post, 18, 46, paintPost);
  bake(scene, T.lantern, 10, 15, paintLantern);
  bake(scene, T.glow, 48, 48, (c) => glow(c, 24, 24, 24, '255,214,140', 0.8));
  bake(scene, T.puff, 16, 16, (c) => {
    const g = c.createRadialGradient(8, 8, 1, 8, 8, 8);
    g.addColorStop(0, 'rgba(244,238,255,0.95)');
    g.addColorStop(0.6, 'rgba(226,218,245,0.7)');
    g.addColorStop(1, 'rgba(226,218,245,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 16, 16);
  });
  bake(scene, T.spark, 12, 12, (c) => {
    glow(c, 6, 6, 6, '255,240,190', 0.9);
    c.beginPath();
    c.moveTo(6, 0.5);
    c.quadraticCurveTo(6, 6, 11.5, 6);
    c.quadraticCurveTo(6, 6, 6, 11.5);
    c.quadraticCurveTo(6, 6, 0.5, 6);
    c.quadraticCurveTo(6, 6, 6, 0.5);
    c.fillStyle = '#fff7d6';
    c.fill();
  });
  bake(scene, T.firefly, 8, 8, (c) => {
    glow(c, 4, 4, 4, '220,255,170', 0.95);
    ell(c, 4, 4, 1, 1);
    c.fillStyle = '#f8ffe0';
    c.fill();
  });
  bake(scene, T.heart, 10, 9, (c) => {
    c.beginPath();
    c.moveTo(5, 8.2);
    c.bezierCurveTo(-1.5, 3.5, 2, -1.2, 5, 2.4);
    c.bezierCurveTo(8, -1.2, 11.5, 3.5, 5, 8.2);
    fillInk(c, '#ff8fb0', 1.1);
  });
  bake(scene, T.sweat, 6, 8, (c) => {
    c.beginPath();
    c.moveTo(3, 0.6);
    c.quadraticCurveTo(5.6, 4.6, 3, 7.4);
    c.quadraticCurveTo(0.4, 4.6, 3, 0.6);
    fillInk(c, '#a6e4ff', 0.9);
  });
  bake(scene, T.sword, 16, 16, (c) => {
    ell(c, 8, 8, 7, 7);
    fillInk(c, '#fff4e4', 1.4);
    // two crossed swords: blade, guard, grip
    for (const s of [-1, 1]) {
      c.save();
      c.translate(8, 8);
      c.rotate(s * 0.78);
      c.beginPath();
      c.roundRect(-0.9, -5.2, 1.8, 7.2, 0.8);
      fillInk(c, '#c7e4ff', 0.8);
      c.beginPath();
      c.roundRect(-2.6, 1.6, 5.2, 1.3, 0.6);
      fillInk(c, '#ffd572', 0.7);
      c.beginPath();
      c.roundRect(-0.7, 2.9, 1.4, 2.4, 0.6);
      fillInk(c, '#9a6a58', 0.6);
      c.restore();
    }
  });
  bake(scene, T.hammer, 18, 18, (c) => {
    // handle (wood) from the bottom-left, head (moon-silver with a gold band) at the top-right
    c.save();
    c.translate(9, 9);
    c.rotate(-0.75);
    c.beginPath();
    c.roundRect(-1.4, -2, 2.8, 10.5, 1.2);
    fillInk(c, '#c99a72', 1);
    c.beginPath();
    c.roundRect(-5.6, -7.6, 11.2, 5.6, 1.8);
    fillInk(c, '#e6e1f5', 1.1);
    c.beginPath();
    c.rect(-1.4, -7.2, 2.8, 4.8);
    c.fillStyle = '#ffd572';
    c.fill();
    c.restore();
  });
  bake(scene, T.shadow, 22, 8, (c) => {
    ell(c, 11, 4, 10, 3);
    c.fillStyle = 'rgba(25,18,45,0.32)';
    c.fill();
  });
  FOLK_PAL.forEach((pal, i) => {
    bake(scene, T.folkBody(i), 24, 21, (c) => jelly(c, 12, 20, 20, 17, pal));
    bake(scene, T.folkEars(i), 18, 14, (c) => paintEars(c, pal));
  });
  FOLK_PAL.forEach((pal, i) =>
    bake(scene, T.folkHand(i), 7, 7, (c) => {
      ell(c, 3.5, 3.5, 2.6, 2.6);
      fillInk(c, pal[1], 1.1);
    }),
  );
  const bubble = (c: Ctx) => {
    c.beginPath();
    c.roundRect(1, 1, 12, 8, 4);
    c.moveTo(4, 8.5);
    c.lineTo(3, 11.5);
    c.lineTo(7, 8.5);
    fillInk(c, '#fff4e4', 1.1);
  };
  bake(scene, T.chat, 14, 12, (c) => {
    bubble(c);
    for (const x of [4.5, 7, 9.5]) {
      ell(c, x, 5, 0.9, 0.9);
      c.fillStyle = INK;
      c.fill();
    }
  });
  bake(scene, T.note, 14, 12, (c) => {
    bubble(c);
    ell(c, 6, 6.6, 1.5, 1.1, -0.4);
    c.fillStyle = '#9d7fd8';
    c.fill();
    c.beginPath();
    c.moveTo(7.3, 6.4);
    c.lineTo(7.3, 2.6);
    c.lineTo(9.6, 3.6);
    c.lineWidth = 1;
    c.strokeStyle = '#9d7fd8';
    c.stroke();
  });
  for (const m of MOODS) bake(scene, T.face(m), 20, 12, (c) => paintFace(c, m));
  for (const p of PROPS) bake(scene, T.prop(p), 16, 16, (c) => paintProp(c, p));
  bake(scene, T.pupBody, 16, 13, (c) => jelly(c, 8, 12.4, 14, 10.5, ['#6fb9a8', '#a6ead8', '#e1fff6'], 1.4));
}
