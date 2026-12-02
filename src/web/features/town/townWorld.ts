// The moon round the town (2026-12-02, owner: "zoom out only a little, enough to see the whole map and what is around
// it", "keep the theme of being on the moon", "panning must be seamless"): the zoom buttons and keys, how much of the
// screen the town screen's UI leaves free (the farthest zoom fits the town in it), and the moon surface painted once
// round the 640×300 town canvas. Design note: docs/design/TOWN_ZOOM.md.
//
// The land is one canvas under the town's own (layout.ts places that one; stageView() says where). It is painted in
// small steps while the page is idle, before anyone zooms out, and then only moved by a transform. It carries the
// town's ground on past the canvas edge, so the edge needs no mask and cannot be seen.
import { onStagePlaced, panZoomBy, setPanWorld, setPanZoom, stageView, type FreeRect, type StageView } from '../../app/layout';
import { bootProfile } from '../../app/perf';
import { reducedMotion } from '../fight/fx';
import { typingOrModified } from '../../ui/hotkeys';
import { H, W } from './townIso';
import { paintEdgeDeco, paintGroundBeyond, paintRock } from './townIsoArt';

/** the painted land (world units; the town canvas is [0, W] × [0, H] in the middle): what the farthest view shows */
const LAND = { x0: -480, y0: -240, x1: 1120, y1: 540 };
/** plain sky over it and plain dust under it (the layer's own background): only tall, narrow free areas get there */
const EXTENT = { ...LAND, y0: -460, y1: 760 };
const SKY = '#150e27';
const DUST = '#a196cc';
/** the farthest view keeps this much round the town (above it more: the horizon and some sky); a drag may move it this
 * far off its place (world units) */
const MARGIN = { side: 20, top: 70 };
const SLACK = 40;
/** the closest zoom (× the default view): a little closer. The canvas holds 2 px per world unit (1.5 on low), so past
 * MAX_S CSS px per unit text and art turn soft: big screens (already near that at 1×) get less or no extra zoom */
const NEAR = 1.3;
const MAX_S = 3.6;
/** land pixels per world unit */
const BS = bootProfile.tier === 'low' ? 0.75 : 1;
/** zoom step for the buttons and the keys */
const STEP = 1.45;
const KEY = 'mochi.townZoom';

type Night = () => { color: number; alpha: number };
let nightOf: Night | null = null;
let back: HTMLElement;
let land: HTMLCanvasElement;
let night: HTMLElement;
let lastNight = '';
/** what is left to paint (null = done) */
let todo: Generator<void> | null = null;

/** Mount the land, give the slot its world, bind the buttons and keys. Once, from TownScene.create(). */
export function initTownWorld(n: Night) {
  nightOf = n;
  const clip = document.getElementById('stage-clip');
  const stage = document.getElementById('stage');
  if (!clip || !stage || document.querySelector('.tw-back')) return;
  back = el('div', 'tw-back');
  back.style.background = `linear-gradient(${SKY} 50%, ${DUST} 50%)`;
  night = el('div', 'tw-night');
  land = document.createElement('canvas');
  land.className = 'tw-land';
  land.width = Math.ceil((LAND.x1 - LAND.x0) * BS);
  land.height = Math.ceil((LAND.y1 - LAND.y0) * BS);
  back.append(land, night);
  clip.insertBefore(back, stage);
  const c = land.getContext('2d');
  todo = c ? paintLand(c) : null;
  paintIdle();
  setPanWorld({ extent: EXTENT, free: freeArea, margin: MARGIN, slack: SLACK, near: NEAR, maxS: MAX_S, key: KEY, instant: reducedMotion });
  onStagePlaced(place);
  // the town clock moves while the view stands still: follow its tint (cheap: a string compare when unchanged)
  setInterval(() => back.classList.contains('on') && paintNight(), 30_000);
  // for checks and the console: what the map shows (zoom, limits, scale) and a way to set the zoom
  Object.assign(window as unknown as Record<string, unknown>, { __townView: stageView, __townZoom: (k: number) => setPanZoom(k, null, true) });
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-zoom]');
    if (b) zoomStep(b.dataset.zoom as 'in' | 'out' | 'reset');
  });
  // keys (desktop): + / − step, 0 = the default view. By physical key, so a Thai layout works too; the buttons show
  // the caps (data-key-cap, ui/hotkeys.ts). Same rules as hotkeys.ts: not while typing, with a modifier, on a held
  // key, or under a window
  window.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'town' || e.repeat || e.defaultPrevented || typingOrModified(e)) return;
    if (document.querySelector('.modal, .town-box, .st-root, .gd-root, .tut-backdrop, .vol-panel:not([hidden])')) return;
    const c = e.code;
    const k =
      c === 'Equal' || c === 'NumpadAdd' || e.key === '+' ? 'in' : c === 'Minus' || c === 'NumpadSubtract' || e.key === '-' ? 'out' : c === 'Digit0' || c === 'Numpad0' ? 'reset' : null;
    if (!k || !stageView()) return;
    e.preventDefault();
    zoomStep(k);
  });
  place();
}

/** the buttons and keys: a step in or out around the middle; reset = the default view */
export function zoomStep(k: 'in' | 'out' | 'reset') {
  if (k === 'reset') setPanZoom(1);
  else panZoomBy(k === 'in' ? STEP : 1 / STEP);
}

function el(tag: string, cls: string) {
  const e = document.createElement(tag);
  e.className = cls;
  e.setAttribute('aria-hidden', 'true');
  return e;
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a.toFixed(3)})`;

// ---------------------------------------------------------------- the screen

/** what lies over the map: its boxes are never over the town at the farthest zoom */
const UI = '.tn-top, .tn-card, .tn-nav > *, .tn-zoom, .tn-tip, .tn-fold';
let freeKey = '';
let freeWas: FreeRect = { x: 0, y: 0, w: 1, h: 1 };

/** The empty part of the slot where the town fits biggest (layout.ts asks on a full placement, never mid-drag). */
function freeArea(slot: DOMRect): FreeRect {
  const boxes: number[][] = [];
  for (const e of document.querySelectorAll<HTMLElement>('.tn')) {
    for (const u of e.querySelectorAll<HTMLElement>(UI)) {
      const r = u.getBoundingClientRect();
      const b = [r.left - slot.left, r.top - slot.top, r.right - slot.left, r.bottom - slot.top].map(Math.round);
      if (r.width > 0 && r.height > 0 && b[2] > 0 && b[3] > 0 && b[0] < slot.width && b[1] < slot.height) boxes.push(b);
    }
  }
  const key = `${slot.width},${slot.height},${boxes.join(';')}`;
  if (key === freeKey) return freeWas;
  freeKey = key;
  // every rectangle between two box edges, the one that shows the town biggest (a tie: nearest the middle)
  const xs = [0, slot.width, ...boxes.flatMap((b) => [b[0], b[2]])].filter((v) => v >= 0 && v <= slot.width).sort((a, b) => a - b);
  const ys = [0, slot.height, ...boxes.flatMap((b) => [b[1], b[3]])].filter((v) => v >= 0 && v <= slot.height).sort((a, b) => a - b);
  let best: FreeRect = { x: 0, y: 0, w: slot.width, h: slot.height };
  let bestV = -1;
  for (const x0 of xs)
    for (const x1 of xs) {
      if (x1 - x0 < 40) continue;
      for (const y0 of ys)
        for (const y1 of ys) {
          if (y1 - y0 < 40) continue;
          const s = Math.min((x1 - x0) / (W + 2 * MARGIN.side), (y1 - y0) / (H + MARGIN.side + MARGIN.top));
          const off = Math.hypot((x0 + x1) / 2 - slot.width / 2, (y0 + y1) / 2 - slot.height / 2);
          const v = s * 1000 - off * 0.01;
          if (v <= bestV || boxes.some((b) => b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0)) continue;
          bestV = v;
          best = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }
    }
  freeWas = best;
  return best;
}

/** Follow the canvas: called on every placement (drag, pinch, eased zoom, resize). A transform, nothing else. */
function place() {
  if (!back) return;
  const v = stageView();
  const out = !!v && v.k < 0.999;
  if (back.classList.contains('on') !== out) {
    back.classList.toggle('on', out);
    if (out) {
      // zoomed out before the idle painting got there: finish it now rather than show a bare ground
      while (todo && !todo.next().done);
      todo = null;
      paintNight();
    }
  }
  if (v && out) placeLand(v);
}
function placeLand(v: StageView) {
  land.style.transform = `translate3d(${(v.left + LAND.x0 * v.s).toFixed(2)}px,${(v.top + LAND.y0 * v.s).toFixed(2)}px,0) scale(${(v.s / BS).toFixed(5)})`;
}

/** the land wears the town's night tint (the town checks its clock once a minute) */
function paintNight() {
  const n = nightOf?.();
  const key = n ? `${n.color},${n.alpha.toFixed(3)}` : '';
  if (n && key !== lastNight) {
    lastNight = key;
    night.style.background = rgba(n.color, n.alpha);
  }
}

// ---------------------------------------------------------------- painting (once, in idle time)

/** paint the next steps while the page has nothing to do */
function paintIdle() {
  const w = window as unknown as { requestIdleCallback?: (f: (d?: { timeRemaining(): number }) => void, o?: { timeout: number }) => void };
  const next = (f: (d?: { timeRemaining(): number }) => void) => (w.requestIdleCallback ? w.requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 60));
  const step = (d?: { timeRemaining(): number }) => {
    const t0 = performance.now();
    do {
      if (!todo || todo.next().done) {
        todo = null;
        return;
      }
    } while (d && d.timeRemaining() > 6 && performance.now() - t0 < 6);
    next(step);
  };
  next(step);
}

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** smooth value noise in [0, 1] */
function noise(x: number, y: number) {
  const h = (i: number, j: number) => {
    const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = h(i, j) + (h(i + 1, j) - h(i, j)) * u;
  const b = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * u;
  return a + (b - a) * v;
}

/** distance (world units) from a point to the town canvas rect (0 inside) */
const outside = (x: number, y: number) => Math.hypot(Math.max(0, -x, x - W), Math.max(0, -y, y - H));
/** the moon's horizon: a wide curve behind the town, with low rolling hills */
const horizon = (x: number) => -52 + ((x - W / 2) / 800) ** 2 * 120 - 5 * Math.sin(x / 63) - 3 * Math.sin(x / 27 + 1.3);
/** things get smaller toward the horizon */
const depthOf = (x: number, y: number) => 0.35 + 0.65 * clamp01((y - horizon(x)) / 300);

type C2 = CanvasRenderingContext2D;
function ellipse(c: C2, x: number, y: number, rx: number, ry: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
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

function rock(c: C2, x: number, y: number, k: number) {
  c.save();
  c.translate(x - 10 * k, y - 12 * k);
  c.scale(k, k);
  paintRock(c);
  c.restore();
}

/** the edge of the town's grass: ragged, up to 80 units out (less toward the horizon), one small alpha picture */
const PAD = 110;
const MS = 0.5;
function* grassMask(): Generator<void, HTMLCanvasElement> {
  const m = document.createElement('canvas');
  m.width = Math.ceil((W + PAD * 2) * MS);
  m.height = Math.ceil((H + PAD * 2) * MS);
  const c = m.getContext('2d');
  if (!c) return m;
  const img = c.createImageData(m.width, m.height);
  for (let j = 0; j < m.height; j++) {
    for (let i = 0; i < m.width; i++) {
      const x = i / MS - PAD;
      const y = j / MS - PAD;
      const d = outside(x, y);
      let a = 1;
      if (d > 8) {
        const edge = (24 + 44 * noise(x / 58 + 3, y / 44) + 14 * noise(x / 15, y / 12 + 9)) * (y < 0 ? 0.55 : 1);
        a = clamp01((edge - d) / 12);
      }
      img.data[(j * m.width + i) * 4 + 3] = Math.round(a * 255);
    }
    if (j % 24 === 23) yield;
  }
  c.putImageData(img, 0, 0);
  return m;
}

/**
 * The moon the town stands on: a starry sky over a curved horizon, pale lavender dust with craters, rocks and darker
 * plains, and the town's own ground carried on past the canvas until its ragged edge fades into the dust.
 * A generator: each step is a few ms, so the idle painting never holds a frame.
 */
function* paintLand(c: C2): Generator<void> {
  const rnd = seeded(2026);
  const ew = LAND.x1 - LAND.x0;
  const eh = LAND.y1 - LAND.y0;
  c.scale(BS, BS);
  c.translate(-LAND.x0, -LAND.y0);
  c.lineJoin = 'round';
  c.lineCap = 'round';

  // ---- the sky
  const sky = c.createLinearGradient(0, LAND.y0, 0, 20);
  sky.addColorStop(0, SKY);
  sky.addColorStop(0.55, '#211a40');
  sky.addColorStop(1, '#453a7e');
  c.fillStyle = sky;
  c.fillRect(LAND.x0, LAND.y0, ew, 420);
  for (let i = 0; i < 260; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = LAND.y0 + rnd() ** 0.8 * 310;
    const r = 0.5 + rnd() ** 3 * 1.3;
    c.fillStyle = ['#fff4e4', '#ffe3a3', '#cbbcf5', '#9ccbff'][Math.floor(rnd() * 4)];
    c.globalAlpha = 0.45 + rnd() * 0.55;
    ellipse(c, x, y, r, r);
    c.fill();
  }
  c.globalAlpha = 1;
  // a few four-point sparkles
  for (let i = 0; i < 16; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = LAND.y0 + 8 + rnd() * 200;
    const r = 2.4 + rnd() * 2.6;
    c.fillStyle = '#fff4e4';
    c.beginPath();
    c.moveTo(x, y - r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.quadraticCurveTo(x, y, x, y + r);
    c.quadraticCurveTo(x, y, x - r, y);
    c.quadraticCurveTo(x, y, x, y - r);
    c.fill();
  }
  // the blue world this moon goes round, low over the horizon
  for (const [px, py, pr] of [[104, -112, 25]] as const) {
    const g = c.createRadialGradient(px, py, pr * 0.9, px, py, pr * 2.1);
    g.addColorStop(0, 'rgba(156,203,255,0.4)');
    g.addColorStop(1, 'rgba(156,203,255,0)');
    c.fillStyle = g;
    c.fillRect(px - pr * 2.2, py - pr * 2.2, pr * 4.4, pr * 4.4);
    c.save();
    ellipse(c, px, py, pr, pr);
    c.fillStyle = '#7fb2ee';
    c.fill();
    c.clip();
    c.fillStyle = '#b2ebcb';
    for (const [x, y, rx, ry] of [[-10, -8, 11, 7], [2, -15, 8, 4], [9, 7, 10, 8], [-13, 14, 8, 5]] as const) {
      ellipse(c, px + x, py + y, rx, ry);
      c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.75)';
    for (const [x, y, rx, ry] of [[6, -6, 12, 2.4], [-8, 4, 11, 2.2], [4, 18, 9, 2]] as const) {
      ellipse(c, px + x, py + y, rx, ry);
      c.fill();
    }
    const sh = c.createRadialGradient(px - pr * 0.4, py - pr * 0.4, pr * 0.5, px, py, pr * 1.25);
    sh.addColorStop(0, 'rgba(33,26,64,0)');
    sh.addColorStop(1, 'rgba(33,26,64,0.62)');
    c.fillStyle = sh;
    c.fillRect(px - pr, py - pr, pr * 2, pr * 2);
    c.restore();
    ellipse(c, px, py, pr, pr);
    c.lineWidth = 1.6;
    c.strokeStyle = '#2a2150';
    c.stroke();
  }
  yield;

  // ---- the ground, up to the horizon
  const land = () => {
    c.beginPath();
    c.moveTo(LAND.x0, LAND.y1);
    for (let x = LAND.x0; x <= LAND.x1; x += 8) c.lineTo(x, horizon(x));
    c.lineTo(LAND.x1, LAND.y1);
    c.closePath();
  };
  // a soft glow of dust light over the edge of the world
  c.save();
  c.translate(0, -5);
  land();
  c.shadowColor = 'rgba(203,188,245,0.9)';
  c.shadowBlur = 26 * BS;
  c.fillStyle = '#8378b4';
  c.fill();
  c.restore();
  land();
  const g = c.createLinearGradient(0, -60, 0, LAND.y1);
  g.addColorStop(0, '#8378b4');
  g.addColorStop(0.2, '#9a8fc6');
  g.addColorStop(0.5, '#aea4d6');
  g.addColorStop(1, DUST);
  c.fillStyle = g;
  c.fill();
  c.lineWidth = 1.6;
  c.strokeStyle = 'rgba(58,43,90,0.8)';
  c.stroke();
  c.save();
  land();
  c.clip();
  yield;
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
  // darker plains and pale drifts
  for (let i = 0; i < 46; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 30 + rnd() * 620;
    const k = depthOf(x, y);
    const r = (50 + rnd() * 110) * k;
    const dark = rnd() < 0.5;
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
    if (i % 16 === 15) yield;
  }
  // specks of dust and pebbles
  for (let i = 0; i < 1500; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 14 + rnd() * 660;
    const k = depthOf(x, y);
    c.fillStyle = rnd() < 0.5 ? 'rgba(84,72,132,0.35)' : 'rgba(244,239,255,0.45)';
    ellipse(c, x, y, (0.8 + rnd() * 1.6) * k, (0.5 + rnd() * 0.9) * k);
    c.fill();
    if (i % 400 === 399) yield;
  }
  // craters: none over the town's grass, none over each other
  const spots: [number, number, number][] = [];
  for (let i = 0; i < 900 && spots.length < 74; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 12 + rnd() * 640;
    const r = (6 + rnd() ** 2.2 * 48) * depthOf(x, y);
    if (outside(x, y) < 74 + r * 1.2 || y - r * 0.6 < horizon(x) + 4) continue;
    if (spots.some(([a, b, q]) => Math.hypot(a - x, (b - y) * 1.9) < (q + r) * 1.2)) continue;
    spots.push([x, y, r]);
  }
  spots.sort((a, b) => a[1] - b[1]);
  yield;
  for (let i = 0; i < spots.length; i++) {
    crater(c, ...spots[i]);
    if (i % 12 === 11) yield;
  }
  // moon rocks, alone and in little heaps
  for (let i = 0; i < 70; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 18 + rnd() * 620;
    if (outside(x, y) < 96 || spots.some(([a, b, q]) => Math.hypot(a - x, (b - y) * 1.9) < q * 1.15)) continue;
    const k = (0.7 + rnd() * 1.5) * depthOf(x, y);
    if (rnd() < 0.5) rock(c, x - 15 * k, y - 3 * k, k * 0.6);
    rock(c, x, y, k);
    if (rnd() < 0.4) rock(c, x + 13 * k, y + 4 * k, k * 0.45);
  }
  yield;

  // ---- the town's ground, past the canvas, cut to its ragged edge
  const mask = yield* grassMask();
  const patch = document.createElement('canvas');
  patch.width = Math.ceil((W + PAD * 2) * BS);
  patch.height = Math.ceil((H + PAD * 2) * BS);
  const p = patch.getContext('2d');
  if (!p) return;
  // mossy dust first: the same shape, a little bigger
  p.drawImage(mask, 0, 0, patch.width, patch.height);
  p.globalCompositeOperation = 'source-in';
  p.fillStyle = '#7c8fa3';
  p.fillRect(0, 0, patch.width, patch.height);
  for (const [grow, a] of [[30, 0.3], [18, 0.4], [8, 0.5]] as const) {
    c.globalAlpha = a;
    c.drawImage(patch, -PAD - grow, -PAD - grow * 0.7, W + (PAD + grow) * 2, H + PAD * 2 + grow * 1.4);
  }
  c.globalAlpha = 1;
  yield;
  p.globalCompositeOperation = 'source-over';
  p.clearRect(0, 0, patch.width, patch.height);
  p.save();
  p.scale(BS, BS);
  p.translate(PAD, PAD);
  paintGroundBeyond(p, PAD);
  p.restore();
  yield;
  p.globalCompositeOperation = 'destination-in';
  p.drawImage(mask, 0, 0, patch.width, patch.height);
  c.drawImage(patch, -PAD, -PAD, W + PAD * 2, H + PAD * 2);
  c.restore(); // off the ground: trees may stand against the sky
  // craters and rocks fade out into plain dust at the land's bottom edge (rgba of DUST)
  const fade = c.createLinearGradient(0, LAND.y1 - 60, 0, LAND.y1);
  fade.addColorStop(0, 'rgba(161,150,204,0)');
  fade.addColorStop(1, DUST);
  c.fillStyle = fade;
  c.fillRect(LAND.x0, LAND.y1 - 60, ew, 60);
  // the trees and rocks the canvas edge would cut, whole
  paintEdgeDeco(c);
  patch.width = patch.height = mask.width = mask.height = 0;
}
