// The moon round the town (2026-12-02, owner: "zoom out only a little, enough to see the whole map and what is around
// it", "keep the theme of being on the moon", "panning must be seamless"): the zoom buttons and keys, how much of the
// screen the town screen's UI leaves free (the farthest zoom fits the town in it), and the moon surface painted once
// round the 640×300 town canvas. Design note: docs/design/TOWN_ZOOM.md.
//
// The land is one canvas under the town's own (layout.ts places that one; stageView() says where). It is painted in
// small steps while the page is idle, before anyone zooms out, and then only moved by a transform. Its
// ground is the town's own (moonGround.ts paints both from the same numbers), so the canvas edge cannot be seen.
import { homeZoom, onStagePlaced, panZoomBy, setPanWorld, setPanZoom, stageView, type FreeRect, type StageView } from '../../app/layout';
import { bootProfile } from '../../app/perf';
import { reducedMotion } from '../fight/fx';
import { typingOrModified } from '../../ui/hotkeys';
import { DUST, LAND, depthOf, ellipse, horizon, inCrater, outside, paintMoonGround, seeded, type C2 } from './moonGround';
import { H, W } from './townIso';
import { paintBuilt, paintEdgeDeco, paintRock } from './townIsoArt';

/** plain sky over it and plain dust under it (the layer's own background): only tall, narrow free areas get there */
const EXTENT = { ...LAND, y0: -460, y1: 760 };
const SKY = '#150e27';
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
    if (document.querySelector('.modal, .town-box, .gp, .kn-talk, .gt-show, .st-root, .gd-root, .tut-backdrop, .vol-panel:not([hidden])')) return;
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
  if (k === 'reset') setPanZoom(homeZoom());
  else panZoomBy(k === 'in' ? STEP : 1 / STEP);
}

function el(tag: string, cls: string) {
  const e = document.createElement(tag);
  e.className = cls;
  e.setAttribute('aria-hidden', 'true');
  return e;
}
const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a.toFixed(3)})`;

// ---------------------------------------------------------------- the screen

/** what lies over the map: its boxes are never over the town at the farthest zoom */
/** (Today open as a phone's sheet lies over the map for a moment: the map keeps its zoom under it) */
const UI = '.tn-top, .tn-card:not(.sheet), .tn-nav > *, .tn-zoom, .tn-tip, .tn-fold';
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
  // zoomed out, or dragged past the canvas's bottom edge (out from under the buttons there)
  const out = !!v && (v.k < 0.999 || v.top + H * v.s < v.rh - 0.5);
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

function rock(c: C2, x: number, y: number, k: number) {
  c.save();
  c.translate(x - 10 * k, y - 12 * k);
  c.scale(k, k);
  paintRock(c);
  c.restore();
}

/**
 * The moon the town stands on: a starry sky over a curved horizon, the moon's ground (the same as the town's) and rocks.
 * A generator: each step is a few ms, so the idle painting never holds a frame.
 */
function* paintLand(c: C2): Generator<void> {
  const rnd = seeded(2026);
  const ew = LAND.x1 - LAND.x0;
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
  c.save();
  land();
  c.clip();
  yield;
  yield* paintMoonGround(c, LAND);
  land();
  c.lineWidth = 1.6;
  c.strokeStyle = 'rgba(58,43,90,0.8)';
  c.stroke();
  // moon rocks, alone and in little heaps
  for (let i = 0; i < 70; i++) {
    const x = LAND.x0 + rnd() * ew;
    const y = horizon(x) + 18 + rnd() * 620;
    if (outside(x, y) < 24 || inCrater(x, y)) continue;
    const k = (0.7 + rnd() * 1.5) * depthOf(x, y);
    if (rnd() < 0.5) rock(c, x - 15 * k, y - 3 * k, k * 0.6);
    rock(c, x, y, k);
    if (rnd() < 0.4) rock(c, x + 13 * k, y + 4 * k, k * 0.45);
  }
  yield;
  // what the town built where the canvas edge would cut it (plots, roads, the pool)
  paintBuilt(c);
  c.restore(); // off the ground: trees may stand against the sky
  // craters and rocks fade out into plain dust at the land's bottom edge (rgba of DUST)
  const fade = c.createLinearGradient(0, LAND.y1 - 60, 0, LAND.y1);
  fade.addColorStop(0, 'rgba(161,150,204,0)');
  fade.addColorStop(1, DUST);
  c.fillStyle = fade;
  c.fillRect(LAND.x0, LAND.y1 - 60, ew, 60);
  // the trees and rocks the canvas edge would cut, whole
  paintEdgeDeco(c);
}
