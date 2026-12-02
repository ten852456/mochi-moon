// The moon's ground, painted once into two canvases: the town's own ground texture (townIsoArt.ts) and the land round
// the town (townWorld.ts). Both call paintMoonGround() with their own rect; everything is placed in world units from
// fixed seeds, so the two pictures are the same ground and the edge between them cannot be seen.
import { DECO, H, LAYOUT, TH, W, tileAt, tkey } from './townIso';

export type C2 = CanvasRenderingContext2D;
interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** the painted land (world units; the town canvas is TOWN, in the middle): what the farthest view shows */
export const LAND: Rect = { x0: -480, y0: -240, x1: 1120, y1: 540 };
export const TOWN: Rect = { x0: 0, y0: 0, x1: W, y1: H };
/** plain dust (the land's bottom edge fades into it) */
export const DUST = '#a196cc';
const INK = '#3a2b33';

export const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** distance (world units) from a point to the town canvas rect (0 inside) */
export const outside = (x: number, y: number) => Math.hypot(Math.max(0, -x, x - W), Math.max(0, -y, y - H));
/** the moon's horizon: a wide curve behind the town, with low rolling hills */
export const horizon = (x: number) => -52 + ((x - W / 2) / 800) ** 2 * 120 - 5 * Math.sin(x / 63) - 3 * Math.sin(x / 27 + 1.3);
/** things get smaller toward the horizon */
export const depthOf = (x: number, y: number) => 0.35 + 0.65 * clamp01((y - horizon(x)) / 300);

export function ellipse(c: C2, x: number, y: number, rx: number, ry: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}
const hits = (R: Rect, x: number, y: number, r: number) => x + r > R.x0 && x - r < R.x1 && y + r > R.y0 && y - r < R.y1;

/** is there a road, plot, plaza, pool, tree, plant or rock within r units of (x, y)? */
function busy(x: number, y: number, r: number): boolean {
  if (outside(x, y) > r + TH) return false;
  for (let k = 0; k < 9; k++) {
    const a = (k * Math.PI) / 4;
    const q = k === 8 ? 0 : r;
    const [gx, gy] = tileAt(x + Math.cos(a) * q, y + Math.sin(a) * q * 0.55);
    const g = LAYOUT.ground.get(tkey(gx, gy));
    if (g && g !== 'dust') return true;
  }
  return DECO.some((d) => Math.abs(d.x - x) < r + 13 * d.scale && Math.abs(d.y - 4 - y) < r * 0.55 + 9 * d.scale);
}

/** A crater seen from the town's angle, lit from the upper left like everything else (DESIGN §5). */
function crater(c: C2, x: number, y: number, r: number) {
  const q = r * 0.52;
  // thrown-out dust round it, the raised rim, the bowl: shaded at the near-light wall, lit at the far one
  const g = c.createRadialGradient(x, y, r * 0.8, x, y, r * 1.7);
  g.addColorStop(0, 'rgba(222,214,246,0.5)');
  g.addColorStop(1, 'rgba(222,214,246,0)');
  c.save();
  c.translate(x, y);
  c.scale(1, 0.52);
  c.translate(-x, -y);
  c.fillStyle = g;
  c.fillRect(x - r * 1.8, y - r * 1.8, r * 3.6, r * 3.6);
  c.restore();
  ellipse(c, x + r * 0.05, y + q * 0.12, r * 1.1, q * 1.12);
  c.fillStyle = 'rgba(58,43,90,0.22)';
  c.fill();
  ellipse(c, x, y, r * 1.06, q * 1.08);
  c.fillStyle = '#d3caf0';
  c.fill();
  c.lineWidth = Math.max(0.8, r * 0.035);
  c.strokeStyle = 'rgba(58,43,70,0.55)';
  c.stroke();
  c.save();
  ellipse(c, x + r * 0.03, y + q * 0.06, r * 0.88, q * 0.86);
  c.fillStyle = '#6f6499';
  c.fill();
  c.clip();
  ellipse(c, x + r * 0.16, y + q * 0.26, r * 0.84, q * 0.8);
  c.fillStyle = '#8d82b6';
  c.fill();
  ellipse(c, x + r * 0.24, y + q * 0.5, r * 0.66, q * 0.6);
  c.fillStyle = '#a69bcc';
  c.fill();
  c.restore();
}

/** a little crystal cluster, feet at (x, y) */
function crystal(c: C2, x: number, y: number, k: number, pink: boolean) {
  ellipse(c, x, y, 5 * k, 1.6 * k);
  c.fillStyle = 'rgba(58,43,90,0.25)';
  c.fill();
  for (const [dx, w, h] of [[-2.2, 1.3, 4.6], [2.2, 1.2, 3.8], [0, 1.7, 7]] as const) {
    c.beginPath();
    c.moveTo(x + (dx - w) * k, y);
    c.lineTo(x + (dx * 1.35 - w) * k, y - h * 0.66 * k);
    c.lineTo(x + dx * 1.5 * k, y - h * k);
    c.lineTo(x + (dx * 1.35 + w) * k, y - h * 0.6 * k);
    c.lineTo(x + (dx + w) * k, y);
    c.closePath();
    c.fillStyle = pink ? '#ffc4e4' : '#b4f0ff';
    c.fill();
    c.lineWidth = 0.8 * k;
    c.strokeStyle = INK;
    c.stroke();
    c.beginPath();
    c.moveTo(x + (dx * 1.4 - w * 0.3) * k, y - h * 0.8 * k);
    c.lineTo(x + (dx - w * 0.3) * k, y - 0.6 * k);
    c.lineWidth = 0.6 * k;
    c.strokeStyle = 'rgba(255,255,255,0.8)';
    c.stroke();
  }
}

/** a glowing moon sprout: three thin stems with a light at the tip */
function sprout(c: C2, x: number, y: number, k: number, gold: boolean) {
  for (const [dx, h] of [[-2.4, 3.6], [0.2, 5.4], [2.6, 3]] as const) {
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + dx * 0.2 * k, y - h * 0.6 * k, x + dx * k, y - h * k);
    c.lineWidth = 0.8 * k;
    c.strokeStyle = '#5d4f92';
    c.stroke();
    ellipse(c, x + dx * k, y - h * k, 2.2 * k, 2.2 * k);
    c.fillStyle = gold ? 'rgba(255,236,170,0.35)' : 'rgba(190,255,236,0.35)';
    c.fill();
    ellipse(c, x + dx * k, y - h * k, k, k);
    c.fillStyle = gold ? '#fff0b8' : '#d8fff2';
    c.fill();
  }
}

/** a pebble or two */
function pebbles(c: C2, x: number, y: number, k: number) {
  for (const [dx, dy, r] of [[0, 0, 1.9], [3.4, 0.9, 1.2]] as const) {
    ellipse(c, x + dx * k, y + dy * k, r * k, r * 0.7 * k);
    c.fillStyle = '#c3b8e2';
    c.fill();
    c.lineWidth = 0.6 * k;
    c.strokeStyle = 'rgba(58,43,70,0.6)';
    c.stroke();
  }
}

/** the craters [x, y, r], back to front: none on anything the town built or grows, none over each other */
const CRATERS: [number, number, number][] = [];
function craters() {
  if (CRATERS.length) return CRATERS;
  const rnd = seeded(4711);
  for (let i = 0; i < 1600 && CRATERS.length < 96; i++) {
    const x = LAND.x0 + rnd() * (LAND.x1 - LAND.x0);
    const y = horizon(x) + 12 + rnd() * 640;
    // small ones in the town, bigger ones farther out
    const r = Math.min((5 + rnd() ** 2.2 * 49) * depthOf(x, y), 11 + outside(x, y) * 0.5);
    if (y - r * 0.6 < horizon(x) + 4 || busy(x, y, r * 1.3)) continue;
    if (CRATERS.some(([a, b, q]) => Math.hypot(a - x, (b - y) * 1.9) < (q + r) * 1.2)) continue;
    CRATERS.push([x, y, r]);
  }
  return CRATERS.sort((a, b) => a[1] - b[1]);
}
export const inCrater = (x: number, y: number) => craters().some(([a, b, q]) => Math.hypot(a - x, (b - y) * 1.9) < q * 1.15);

/**
 * The ground inside `R`: pale lavender dust with low hills, darker plains, specks, craters, crystals and glowing
 * sprouts. Each thing is drawn when it reaches into R, from the same random numbers whatever R is. The caller clips to
 * the horizon. A generator: each step is a few ms.
 */
export function* paintMoonGround(c: C2, R: Rect): Generator<void> {
  const rnd = seeded(2026);
  const ew = LAND.x1 - LAND.x0;
  const g = c.createLinearGradient(0, -60, 0, LAND.y1);
  g.addColorStop(0, '#8378b4');
  g.addColorStop(0.2, '#9a8fc6');
  g.addColorStop(0.5, '#aea4d6');
  g.addColorStop(1, DUST);
  c.fillStyle = g;
  c.fillRect(R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0);
  // hills just under the horizon, back to front
  for (const [off, col] of [[12, '#8c81bd'], [24, '#958ac4'], [40, '#9f94cb']] as const) {
    c.beginPath();
    c.moveTo(LAND.x0, LAND.y1);
    for (let x = LAND.x0; x <= LAND.x1; x += 8) c.lineTo(x, horizon(x) + off + 7 * Math.sin(x / (40 + off) + off) + 4 * Math.sin(x / 19 + off * 2));
    c.lineTo(LAND.x1, LAND.y1);
    c.closePath();
    c.fillStyle = col;
    c.globalAlpha = 0.7;
    c.fill();
    c.globalAlpha = 0.35;
    c.lineWidth = 1.2;
    c.strokeStyle = '#efe9ff';
    c.stroke();
    c.globalAlpha = 1;
  }
  yield;
  // darker plains and pale drifts
  for (let i = 0; i < 46; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 30 + rnd() * 620;
    const r = (50 + rnd() * 110) * depthOf(x, y);
    const dark = rnd() < 0.5;
    if (hits(R, x, y, r * 1.5)) {
      const m = c.createRadialGradient(x, y, 0, x, y, r);
      m.addColorStop(0, dark ? 'rgba(104,92,158,0.34)' : 'rgba(228,221,250,0.34)');
      m.addColorStop(1, dark ? 'rgba(104,92,158,0)' : 'rgba(228,221,250,0)');
      c.save();
      c.translate(x, y);
      c.scale(1.5, 0.55);
      c.translate(-x, -y);
      c.fillStyle = m;
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.restore();
    }
    if (i % 16 === 15) yield;
  }
  // specks of dust and pebbles
  for (let i = 0; i < 1500; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 14 + rnd() * 660;
    const k = depthOf(x, y);
    const dark = rnd() < 0.5;
    const rx = (0.8 + rnd() * 1.6) * k;
    const ry = (0.5 + rnd() * 0.9) * k;
    if (hits(R, x, y, 3)) {
      c.fillStyle = dark ? 'rgba(84,72,132,0.35)' : 'rgba(244,239,255,0.45)';
      ellipse(c, x, y, rx, ry);
      c.fill();
    }
    if (i % 400 === 399) yield;
  }
  const spots = craters();
  yield;
  for (let i = 0; i < spots.length; i++) {
    const [x, y, r] = spots[i];
    if (hits(R, x, y, r * 1.8)) crater(c, x, y, r);
    if (i % 12 === 11) yield;
  }
  // small things: crystals, sprouts, pebbles
  const bits: [number, number, number, number][] = [];
  for (let i = 0; i < 620; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 16 + rnd() * 640;
    const kind = rnd();
    const k = (0.75 + rnd() * 0.5) * depthOf(x, y);
    if (hits(R, x, y, 10) && !busy(x, y, 9) && !inCrater(x, y)) bits.push([x, y, kind, k]);
    if (i % 150 === 149) yield;
  }
  bits.sort((a, b) => a[1] - b[1]);
  for (const [x, y, kind, k] of bits) {
    if (kind < 0.3) crystal(c, x, y, k, kind < 0.12);
    else if (kind < 0.62) sprout(c, x, y, k, kind < 0.42);
    else pebbles(c, x, y, k);
  }
}
