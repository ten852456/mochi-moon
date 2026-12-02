// The world around the town (2026-12-02, owner: "make the map zoom out too", then "higher up and farther"): the
// zoom gestures and buttons, the moonlit landscape painted around the 640×300 town canvas, and the overview look
// as the player zooms out (a soft vignette, low cloud wisps passing under the camera, the landscape moving a little
// slower than the town, landmark names turning into small pins, heroes hidden). Design note: docs/design/TOWN_ZOOM.md.
//
// All of it is HTML laid around and over the canvas (layout.ts places the canvas; stageView() says where): the
// Phaser camera never changes, so zooming redraws no texture. The landscape is painted once, the first time the
// player zooms out past the canvas, into one low-resolution canvas; clouds are one baked tile moved by transforms.
import { L } from '../../../shared/i18n';
import { onStagePlaced, panZoomBy, setPanWorld, setPanZoom, stageView, type StageView } from '../../app/layout';
import { onPerf, type Tier } from '../../app/perf';
import { reducedMotion } from '../fight/fx';
import { typingOrModified } from '../../ui/hotkeys';
import { BUILDINGS } from './townData';
import { H, W, iso } from './townIso';

/** what the scene does when the overview look turns on / off (TownScene implements it) */
export interface TownWorldHost {
  /** names, level tags and ready bubbles on the map (off = pins instead); heroes and townsfolk walking */
  setOverview(labels: boolean, life: boolean): void;
  /** a pin was tapped: what a tap on the landmark does */
  pick(id: string): void;
  /** the night tint the town canvas wears now (the landscape wears the same) */
  nightTint(): { color: number; alpha: number };
  /** a landmark has something to collect or can be upgraded (its pin gets a dot) */
  pinState(id: string): 'ready' | 'up' | null;
}

/** the world rect the farthest view may show (world units, the town canvas is [0, W] × [0, H] in the middle) */
export const EXTENT = { x0: W / 2 - 1700, y0: H / 2 - 1450, x1: W / 2 + 1700, y1: H / 2 + 1450 };
/** the farthest zoom is this many times farther than "the whole town with a small margin" */
const FAR = 2.5;
/** the closest zoom (× the default view): a little closer. The canvas holds 2 px per world unit (1.5 on low), so past
 * MAX_S CSS px per unit text and art turn soft: big screens (already near that at 1×) get less or no extra zoom */
const NEAR = 1.3;
const MAX_S = 3.6;
/** landscape pixels per world unit (low-res on purpose: it is far away and soft) */
const BS = 0.4;
/** below this many CSS px per world unit the 11 px names cannot be read: pins instead; also past PIN_FAR of the way
 * to the farthest zoom on any screen (the overview look) */
const PIN_S = 1.0;
const PIN_FAR = 0.7;
/** below this the chibis are a few px tall: hide them (and stop walking them); also past LIFE_FAR of the way out */
const LIFE_S = 0.8;
const LIFE_FAR = 0.85;
/** the landscape moves this share of a pan (less than the town: it reads as farther below) */
const PARALLAX = 0.92;
/** the clouds move faster than the town (they pass under the camera) */
const CLOUD_PARALLAX = 1.35;
/** zoom step for the buttons and the keys */
const STEP = 1.45;
const KEY = 'mochi.townZoom';

const PIN_ICON: Record<string, string> = { mine: '⛏️', shrine: '⛩️', lumber: '🪵', tower: '🗼', hall: '🏯', board: '📜', market: '🏪', arena: '⚔️' };

let host: TownWorldHost | null = null;
let back: HTMLElement;
let land: HTMLCanvasElement | null = null;
let night: HTMLElement;
let over: HTMLElement;
let clouds: HTMLElement;
let cloudsIn: HTMLElement;
let vig: HTMLElement;
let pinsEl: HTMLElement;
const pins = new Map<string, HTMLButtonElement>();
let tier: Tier = 'medium';
let labelsOn = true;
let lifeOn = true;
let lastNight = '';
let lastPins = '';
const CLOUD_TILE = 640;

/** pins are up (the names are too small to read): the HTML "send a hero" bubbles stand down too */
export const townPinsOn = () => !labelsOn && !!stageView();
/** share of the way from the default view (0) to the farthest zoom (1) */
const farOf = (v: StageView) => clamp01((1 - v.k) / Math.max(0.001, 1 - v.min));

/** Mount the layers, give the slot its world, bind the buttons and keys. Once, from TownScene.create(). */
export function initTownWorld(h: TownWorldHost) {
  host = h;
  const clip = document.getElementById('stage-clip');
  const stage = document.getElementById('stage');
  if (!clip || !stage || document.querySelector('.tw-back')) return;
  back = el('div', 'tw-back');
  night = el('div', 'tw-night');
  back.append(night);
  over = el('div', 'tw-over');
  clouds = el('div', 'tw-clouds');
  cloudsIn = el('div', 'tw-clouds-in');
  clouds.append(cloudsIn);
  vig = el('div', 'tw-vig');
  pinsEl = el('div', 'tw-pins');
  // the layer and its pins are controls (screen readers reach them while they show); clouds and vignette stay hidden
  over.removeAttribute('aria-hidden');
  pinsEl.removeAttribute('aria-hidden');
  pinsEl.setAttribute('role', 'group');
  pinsEl.setAttribute('aria-label', L('อาคารในเมือง', 'Town landmarks'));
  over.append(clouds, vig, pinsEl);
  clip.insertBefore(back, stage);
  stage.after(over);
  for (const b of BUILDINGS) {
    const p = document.createElement('button');
    p.type = 'button';
    p.className = 'tw-pin';
    p.dataset.pin = b.id;
    p.innerHTML = `<span aria-hidden="true">${PIN_ICON[b.id] ?? '•'}</span>`;
    p.addEventListener('click', () => pickPin(b.id));
    pins.set(b.id, p);
    pinsEl.append(p);
  }
  paintPinNames();
  onPerf((p) => {
    tier = p.tier;
    over.dataset.tier = tier;
    place();
  });
  if (reducedMotion()) over.classList.add('still');
  setPanWorld({ extent: EXTENT, far: FAR, near: NEAR, maxS: MAX_S, key: KEY, instant: reducedMotion });
  onStagePlaced(place);
  // the town clock moves while the view stands still: follow its tint (cheap: a string compare when unchanged)
  setInterval(() => land && back.classList.contains('on') && paintNight(), 30_000);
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

/** a pin: zoom back to the default view around it, then do what a tap on the landmark does */
function pickPin(id: string) {
  const v = stageView();
  if (v?.moving) return; // the end of a drag that started on the pin
  const p = pins.get(id);
  if (v && p) {
    const [x, y] = pinWorld(id);
    setPanZoom(Math.max(1, v.k), [v.left + x * v.s, v.top + y * v.s]);
  }
  host?.pick(id);
}

export function paintPinNames() {
  pinsEl?.setAttribute('aria-label', L('อาคารในเมือง', 'Town landmarks'));
  for (const b of BUILDINGS) {
    const p = pins.get(b.id);
    if (!p) continue;
    const name = b.name;
    p.title = name;
    p.setAttribute('aria-label', L(`${name} · แตะเพื่อซูมเข้า`, `${name} · tap to zoom in`));
  }
}

function pinWorld(id: string): [number, number] {
  const b = BUILDINGS.find((x) => x.id === id);
  if (!b) return [W / 2, H / 2];
  const [x, y] = iso(b.pos[0], b.pos[1]);
  return [x, y - 22];
}

function el(tag: string, cls: string) {
  const e = document.createElement(tag);
  e.className = cls;
  e.setAttribute('aria-hidden', 'true');
  return e;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a.toFixed(3)})`;

/** Follow the canvas: called on every placement (drag, pinch, eased zoom, resize). Transforms and opacity only. */
function place() {
  if (!host || !back) return;
  const v = stageView();
  // the overview look: from 1× (none) to the farthest zoom (full)
  const far = v ? farOf(v) : 0;
  const out = !!v && v.k < 0.999;
  back.classList.toggle('on', out);
  over.classList.toggle('on', !!v);
  if (!v) return setLook(true, true);
  if (out) placeLand(v);
  placeClouds(v, far);
  vig.style.opacity = (far * 0.9).toFixed(3);
  setLook(v.s >= PIN_S && far < PIN_FAR, v.s >= LIFE_S && far < LIFE_FAR);
  placePins(v);
}

function setLook(labels: boolean, life: boolean) {
  if (labels === labelsOn && life === lifeOn) return;
  labelsOn = labels;
  lifeOn = life;
  host?.setOverview(labels, life);
  pinsEl?.classList.toggle('on', !labels);
}

function placeLand(v: StageView) {
  if (!land) {
    land = paintLand();
    back.prepend(land);
  }
  // the landscape slides a little less than the town (parallax); the low tier keeps it locked to the town
  const p = tier === 'low' ? 1 : PARALLAX;
  const dx = (v.cx - W / 2) * (1 - p);
  const dy = (v.cy - H / 2) * (1 - p);
  const x = v.left + (EXTENT.x0 + dx) * v.s;
  const y = v.top + (EXTENT.y0 + dy) * v.s;
  land.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${(v.s / BS).toFixed(4)})`;
  paintNight();
}

/** the landscape wears the town's night tint (the town checks its clock once a minute) */
function paintNight() {
  const n = host?.nightTint();
  const key = n ? `${n.color},${n.alpha.toFixed(3)}` : '';
  if (n && key !== lastNight) {
    lastNight = key;
    night.style.background = rgba(n.color, n.alpha);
  }
}

function placeClouds(v: StageView, far: number) {
  // clouds come in past a quarter of the way out; the low tier has none (perf.css hides the layer too)
  const a = tier === 'low' ? 0 : clamp01((far - 0.25) / 0.6) * 0.85;
  clouds.style.opacity = a.toFixed(3);
  clouds.classList.toggle('on', a > 0.01);
  if (a <= 0.01) return;
  if (!cloudsIn.style.backgroundImage) cloudsIn.style.backgroundImage = `url(${cloudTile()})`;
  // the tile repeats: move it by the pan (faster than the town), wrapped to one tile
  const ox = -((v.cx - W / 2) * v.s * (CLOUD_PARALLAX - 1));
  const oy = -((v.cy - H / 2) * v.s * (CLOUD_PARALLAX - 1));
  const m = (n: number) => ((n % CLOUD_TILE) + CLOUD_TILE) % CLOUD_TILE;
  clouds.style.transform = `translate(${(m(ox) - CLOUD_TILE).toFixed(1)}px,${(m(oy) - CLOUD_TILE).toFixed(1)}px)`;
}

function placePins(v: StageView) {
  if (labelsOn) return;
  let key = '';
  // pins shrink with the town far out (neighbours stay apart), never below about 17 px
  const ps = Math.max(0.56, Math.min(1, v.s / 0.55)).toFixed(3);
  for (const [id, p] of pins) {
    const [x, y] = pinWorld(id);
    const sx = v.left + x * v.s;
    const sy = v.top + y * v.s;
    p.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) scale(${ps})`;
    const st = host?.pinState(id) ?? '';
    key += st;
    if ((p.dataset.st ?? '') !== st) p.dataset.st = st;
  }
  lastPins = key;
}

/** re-read the pins' dots (the farm changed) */
export function refreshPins() {
  const v = stageView();
  if (v && !labelsOn) placePins(v);
  return lastPins;
}

// ---------------------------------------------------------------- painting (once)

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** smooth value noise in [0, 1] (forest clumps and clearings) */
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

/** the river: from the hills (top left) round the north of the town, down the east side into the sea */
const RIVER: [number, number][] = [
  [-1500, -900], [-1000, -640], [-560, -420], [-160, -300], [260, -280], [660, -230], [900, -60], [960, 200], [900, 420], [980, 640], [1100, 900],
];
/** the coast: the sea fills the bottom right below this line */
const COAST: [number, number][] = [
  [-1500, 1150], [-1000, 1000], [-560, 880], [-160, 760], [240, 640], [620, 600], [960, 540], [1300, 380], [1700, 220], [2200, 120],
];
const coastY = (x: number) => {
  for (let i = 0; i < COAST.length - 1; i++) {
    const [x0, y0] = COAST[i];
    const [x1, y1] = COAST[i + 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return COAST[COAST.length - 1][1];
};
const riverD = (x: number, y: number) => {
  let d = Infinity;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [ax, ay] = RIVER[i];
    const [bx, by] = RIVER[i + 1];
    const t = clamp01(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2));
    d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
  }
  return d;
};

function smooth(c: CanvasRenderingContext2D, pts: [number, number][]) {
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const e = pts[pts.length - 1];
  c.lineTo(e[0], e[1]);
}

/**
 * The landscape, seen from high above in the town's colours with no ink outline (far layers read as distant,
 * townArt.ts): the meadow the town stands on, forest all round, lavender hills behind, a river, a moonlit sea in
 * front, low mist. The meadow next to the canvas is the town's own grass, so the canvas edge (feathered in CSS) melts in.
 */
function paintLand(): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.className = 'tw-land';
  const ew = EXTENT.x1 - EXTENT.x0;
  const eh = EXTENT.y1 - EXTENT.y0;
  cv.width = Math.ceil(ew * BS);
  cv.height = Math.ceil(eh * BS);
  const c = cv.getContext('2d');
  if (!c) return cv;
  const rnd = seeded(2026);
  c.scale(BS, BS);
  c.translate(-EXTENT.x0, -EXTENT.y0);
  const cx = W / 2;
  const cy = H / 2;

  // ground: the town's grass, darker and bluer farther out
  const g = c.createRadialGradient(cx, cy, 200, cx, cy, 1900);
  g.addColorStop(0, '#6a9c7b');
  g.addColorStop(0.35, '#5f9173');
  g.addColorStop(0.7, '#4d7a66');
  g.addColorStop(1, '#3d5f5a');
  c.fillStyle = g;
  c.fillRect(EXTENT.x0, EXTENT.y0, ew, eh);
  // the meadow under and round the canvas: exactly the town's grass, fading out
  for (let i = 10; i >= 0; i--) {
    const m = 40 + i * 22;
    c.fillStyle = `rgba(106,156,123,${(0.16 + (10 - i) * 0.06).toFixed(3)})`;
    c.beginPath();
    c.roundRect(-m, -m * 0.7, W + m * 2, H + m * 1.4, m);
    c.fill();
  }
  // field patches west of the town (soft stripes, a farming valley)
  for (let i = 0; i < 9; i++) {
    const fx = -760 + rnd() * 380;
    const fy = -120 + rnd() * 520;
    const fw = 90 + rnd() * 90;
    const fh = 50 + rnd() * 50;
    const col = ['#8fb47a', '#a9bf7f', '#c7c08a', '#7fa877'][Math.floor(rnd() * 4)];
    c.save();
    c.translate(fx, fy);
    c.transform(1, 0.5, -1, 0.5, 0, 0); // iso diamond, like the town's tiles
    c.fillStyle = col;
    c.fillRect(-fw / 2, -fh / 2, fw, fh);
    c.strokeStyle = 'rgba(60,80,60,0.18)';
    c.lineWidth = 3;
    for (let k = -fh / 2 + 8; k < fh / 2; k += 10) {
      c.beginPath();
      c.moveTo(-fw / 2, k);
      c.lineTo(fw / 2, k);
      c.stroke();
    }
    c.restore();
  }

  // the sea in front (bottom right), with a sandy shore
  c.beginPath();
  smooth(c, COAST);
  c.lineTo(EXTENT.x1 + 10, EXTENT.y1 + 10);
  c.lineTo(EXTENT.x0 - 10, EXTENT.y1 + 10);
  c.closePath();
  c.strokeStyle = '#e0c6a6';
  c.lineWidth = 40;
  c.stroke();
  const sea = c.createLinearGradient(0, 700, 400, 1700);
  sea.addColorStop(0, '#5a7fc4');
  sea.addColorStop(0.5, '#3f5ea8');
  sea.addColorStop(1, '#2b3c7c');
  c.fillStyle = sea;
  c.fill();
  // moonlight on the water: a broken path of cream glints, and small star glints all over
  for (let i = 0; i < 70; i++) {
    const t = rnd();
    const x = 700 + t * 1000 + (rnd() - 0.5) * 160;
    const y = coastY(x) + 50 + t * 800 + (rnd() - 0.5) * 80;
    if (y < coastY(x) + 30) continue;
    c.fillStyle = `rgba(255,244,228,${(0.25 + rnd() * 0.45).toFixed(2)})`;
    c.beginPath();
    c.ellipse(x, y, 10 + rnd() * 26, 2 + rnd() * 2, 0, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < 160; i++) {
    const x = EXTENT.x0 + rnd() * ew;
    const y = coastY(x) + 40 + rnd() * 1400;
    if (y > EXTENT.y1) continue;
    c.fillStyle = rnd() < 0.3 ? 'rgba(255,227,163,0.8)' : 'rgba(255,255,255,0.55)';
    c.beginPath();
    c.arc(x, y, 1.5 + rnd() * 2.5, 0, Math.PI * 2);
    c.fill();
  }

  // the river: banks, water, a light middle
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const [w, col] of [[70, 'rgba(201,171,143,0.55)'], [52, '#5a7fc4'], [18, 'rgba(156,203,255,0.55)']] as const) {
    c.beginPath();
    smooth(c, RIVER);
    c.lineWidth = w;
    c.strokeStyle = col;
    c.stroke();
  }

  // lavender hills behind (top), back to front, lit from the upper left; no outline
  const HILLS = ['#5d5097', '#6c5fa8', '#7d6ec8', '#8c7fd0'];
  for (let row = 0; row < 4; row++) {
    const yb = -1150 + row * 200;
    for (let x = EXTENT.x0 - 200; x < EXTENT.x1 + 200; x += 200 + rnd() * 160) {
      const r = 200 + rnd() * 200 - row * 20;
      const y = yb + rnd() * 90;
      if (riverD(x, y) < 60) continue;
      const hg = c.createRadialGradient(x - r * 0.35, y - r * 0.3, r * 0.1, x, y, r);
      hg.addColorStop(0, '#b9adec');
      hg.addColorStop(0.45, HILLS[row]);
      hg.addColorStop(1, 'rgba(61,79,90,0)');
      c.fillStyle = hg;
      c.beginPath();
      c.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
      c.fill();
    }
  }

  // forest all round (not on the meadow, the river or the sea): clumps of small round crowns that overlap into
  // woods, with clearings; mostly green, some sakura and lilac
  const trees: [number, number, number, number][] = [];
  for (let i = 0; i < 26000; i++) {
    const x = EXTENT.x0 + rnd() * ew;
    const y = EXTENT.y0 + rnd() * eh;
    const d = outside(x, y);
    if (d < 110 || y > coastY(x) - 24 || riverD(x, y) < 44) continue;
    const clump = noise(x / 260, y / 260) * 0.7 + noise(x / 90 + 7, y / 90) * 0.3;
    const near = clamp01((d - 110) / 260);
    if (rnd() > near * clamp01((clump - 0.32) * 2.6)) continue;
    trees.push([x, y, 8 + rnd() * 6, rnd()]);
  }
  trees.sort((p, q) => p[1] - q[1]);
  const GREEN = [['#4f8a72', '#629c82'], ['#558f77', '#6aa58a'], ['#4a826c', '#5d957d'], ['#447a66', '#578d77']];
  // shadows first (one pass), then the crowns back to front
  c.fillStyle = 'rgba(28,38,48,0.30)';
  for (const [x, y, r] of trees) {
    c.beginPath();
    c.ellipse(x + r * 0.35, y + r * 0.5, r, r * 0.55, 0, 0, Math.PI * 2);
    c.fill();
  }
  for (const [x, y, r, k] of trees) {
    const [base, lite] = k < 0.06 ? ['#e3a0b9', '#f6c2d4'] : k < 0.08 ? ['#a397d6', '#c4b8ef'] : GREEN[Math.floor(k * 40) % 4];
    c.fillStyle = base;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = lite;
    c.beginPath();
    c.arc(x - r * 0.28, y - r * 0.3, r * 0.55, 0, Math.PI * 2);
    c.fill();
  }

  // low mist: soft lavender banks over the hills and the far forest, thicker at the world's edge
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = 900 + rnd() * 700;
    const x = cx + Math.cos(a) * rr * 1.1;
    const y = cy + Math.sin(a) * rr * 0.85;
    const r = 260 + rnd() * 260;
    const mg = c.createRadialGradient(x, y, 0, x, y, r);
    mg.addColorStop(0, 'rgba(214,204,246,0.30)');
    mg.addColorStop(1, 'rgba(214,204,246,0)');
    c.fillStyle = mg;
    c.beginPath();
    c.ellipse(x, y, r * 1.6, r * 0.6, 0, 0, Math.PI * 2);
    c.fill();
  }
  // the night closes in at the world's edge (the farthest view only just reaches it)
  const edge = c.createRadialGradient(cx, cy, 1100, cx, cy, 2300);
  edge.addColorStop(0, 'rgba(42,33,80,0)');
  edge.addColorStop(1, 'rgba(42,33,80,0.85)');
  c.fillStyle = edge;
  c.fillRect(EXTENT.x0, EXTENT.y0, ew, eh);
  return cv;
}

/** one repeating tile of thin cloud wisps (white, soft), baked once */
function cloudTile(): string {
  const cv = document.createElement('canvas');
  cv.width = cv.height = CLOUD_TILE;
  const c = cv.getContext('2d');
  if (!c) return '';
  const rnd = seeded(91);
  const T = CLOUD_TILE;
  for (let i = 0; i < 5; i++) {
    const x0 = rnd() * T;
    const y0 = rnd() * T;
    const n = 6 + Math.floor(rnd() * 6);
    for (let k = 0; k < n; k++) {
      const x = x0 + (k - n / 2) * 26 + rnd() * 20;
      const y = y0 + (rnd() - 0.5) * 30;
      const r = 30 + rnd() * 40;
      // drawn 9 times round the tile so a wisp across an edge wraps
      for (const ox of [-T, 0, T])
        for (const oy of [-T, 0, T]) {
          const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          g.addColorStop(0, 'rgba(255,250,255,0.42)');
          g.addColorStop(1, 'rgba(255,250,255,0)');
          c.fillStyle = g;
          c.beginPath();
          c.ellipse(x + ox, y + oy, r * 1.8, r * 0.7, 0, 0, Math.PI * 2);
          c.fill();
        }
    }
  }
  return cv.toDataURL('image/png');
}
