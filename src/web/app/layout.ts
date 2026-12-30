/**
 * Screen layout glue (styles in layout.css):
 * - The one Phaser canvas (#stage) lives in #stage-clip, which is placed over the `.stage-slot` of whatever screen
 *   is showing. `data-stage="fit"` (default) letterboxes the 640×300 arena inside the slot; `"cover"` fills the
 *   slot and crops (the town fills the whole screen); a slot's CSS can ask for it too (`--stage-fit: cover`).
 *   `--stage-fit: fill` (the fight) makes the canvas itself the slot's size: the game picks the shot (setGameRefresh).
 *   No slot → the canvas is hidden.
 *   `data-stage="room"` (the Guild's Tower, a slot over a painted 560×250 room of a page that scrolls): the canvas moves
 *   into the slot and scrolls with the page; it shows exactly that room, so the page's painting goes on in it.
 * - body[data-view] tells the CSS which screen is up.
 * - A slot with `data-pan` (the town) can be dragged: the canvas moves inside the clip (CSS only, no Phaser camera),
 *   so a portrait phone shows part of the wide town at a readable size and the player drags to see the rest.
 *   It also zooms (pinch, wheel, setPanZoom): the canvas grows or shrinks around a point, still CSS only, so no
 *   texture is redrawn. Farthest = the whole canvas and a margin inside the part of the slot the screen's UI leaves
 *   free (setPanWorld `free`); the slot's world (the moon round the town) shows around it.
 *   While a finger moves, only transforms are written and nothing is read from the page (moveStage): a drag must not
 *   cost a layout per frame. placeStage() is the full placement (reads the slot, sizes the canvas).
 * - A night-sky layer behind the panels (twinkling stars, drifting petals, lantern glow), CSS-only animation.
 * - Phones held upright get a friendly, dismissible "turn your phone" hint.
 * - Animations pause while the tab is hidden.
 */
import { setStageShown } from './perf';
import { IMAGES } from '../art/assets';
import { L } from '../../shared/i18n';
import { onLang } from '../i18n/lang';

const GW = 640;
const GH = 300;

let clip: HTMLElement;
/** where the clip lives when no room holds it */
let home: HTMLElement;
let stageEl: HTMLElement;
let refreshGame = () => {};
let observed: Element | null = null;
let ro: ResizeObserver | null = null;
let last = '';
let raf = 0;
/** drag offset of a pannable cover slot (CSS px from centred), and the last placement's numbers */
let panX = 0;
let panY = 0;
interface Placed { s: number; w: number; h: number; rw: number; rh: number; coverS: number; free: FreeRect }
let placed: Placed | null = null;
/** a `fill` slot was placed (its size and element), or any other kind (null): the game sizes its canvas to match */
let stageFill: (f: { w: number; h: number; slot: HTMLElement } | null) => void = () => {};
/** the slot on screen pans (the town) */
let panOn = false;
/** the slot on screen is a `fill` one (the fight) */
let fillOn = false;
/** the scale the canvas is laid out at; while a pinch or an eased zoom runs, a CSS scale shows the rest (moveStage) */
let laidS = 0;
/** the clip's corner on screen (CSS px), read once per placement */
let clipX = 0;
let clipY = 0;
/** the view stands at the farthest zoom: it stays there when that limit moves (a card opens, the phone turns) */
let atFar = false;
/** the free area (and its limit) the farthest view was last placed for */
let farFor = '';
/** zoom of a pannable slot, × its cover scale (1 = the view before zoom existed); `zTarget`: where an eased zoom heads */
let zk = 1;
let zTarget = 1;
/** the player chose a zoom (kept in localStorage): until then the map stands at its home view (homeZoom) */
let zChosen = false;
/** clip point (CSS px) an eased zoom keeps still */
let zFocal: [number, number] | null = null;
let zRaf = 0;
let zLast = 0;
let zooming = false;
/** a part of the slot (CSS px from its corner) */
export interface FreeRect { x: number; y: number; w: number; h: number }
/** the pannable slot's world: how far out it may zoom and what lies around the canvas (setPanWorld) */
export interface PanWorld {
  /** world rect (640×300 units) every view stays inside; the canvas is [0, 640] × [0, 300] inside it */
  extent: { x0: number; y0: number; x1: number; y1: number };
  /** the part of the slot the screen's UI leaves free (the farthest view fits the whole canvas in it) */
  free: (slot: DOMRect) => FreeRect;
  /** world units kept clear round the canvas at the farthest zoom (`top`: above it, more: the horizon) */
  margin: { side: number; top: number };
  /** how far (world units) a drag may move the farthest view off its place */
  slack: number;
  /** closest zoom, × the cover scale; never past `maxS` CSS px per world unit (the canvas would turn soft) */
  near: number;
  maxS: number;
  /** localStorage key the zoom is kept under */
  key: string;
  /** no easing (reduced motion) */
  instant: () => boolean;
}
let world: PanWorld | null = null;
let panHooks: { start: () => void; end: () => void } = { start: () => {}, end: () => {} };
const placedFns: (() => void)[] = [];
/** Called after the canvas moved or resized (HTML laid over the map follows it). */
export function onStagePlaced(fn: () => void) {
  placedFns.push(fn);
}
/** What a drag does to the game: `start` when a press turns into a drag (stop map taps), `end` after it. */
export function setPanHooks(h: { start: () => void; end: () => void }) {
  panHooks = h;
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clampTo = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v)));
/** whole device pixels: the canvas and the land round it move by the same steps */
const snap = (v: number) => {
  const d = window.devicePixelRatio || 1;
  return Math.round(v * d) / d;
};

/** Zoom limits of the pannable slot (× cover scale): farthest (the whole canvas in the free area) and closest. */
function zoomLimits(p: Placed | null = placed) {
  if (!p || !world) return { min: 1, max: 1 };
  const e = world.extent;
  const free = Math.min(p.free.w / (GW + 2 * world.margin.side), p.free.h / (GH + world.margin.side + world.margin.top));
  // never so far that the view is bigger than the world
  const fill = Math.max(p.rw / (e.x1 - e.x0), p.rh / (e.y1 - e.y0));
  return { min: Math.min(1, Math.max(free, fill) / p.coverS), max: Math.max(1, Math.min(world.near, world.maxS / p.coverS)) };
}
/**
 * The view a map opens at (× cover scale): on a wide slot the town's whole width (cover cropped the buildings at the
 * left and right edges and their names on a 1440×900 screen, playtest 2026-12-11); on an upright screen (phones) the
 * cover view, where a drag looks round.
 */
function homeK(p: Placed | null = placed) {
  // the screen's shape, not the slot's: on an upright phone the map's slot is a wide strip above the Today card, and
  // the whole width there would be a tiny town
  if (!p || window.innerWidth < window.innerHeight) return 1;
  return Math.min(1, p.rw / GW / p.coverS);
}
/** the home view's zoom, clamped to the limits (the zoom buttons' reset, `0`) */
export const homeZoom = () => clampK(homeK());
const clampK = (k: number) => {
  const l = zoomLimits();
  return Math.max(l.min, Math.min(l.max, k));
};

/** world point (640×300 units) at the slot's centre */
const camCentre = (p: Placed): [number, number] => [GW / 2 - panX / p.s, GH / 2 - panY / p.s];
function setCamCentre(p: Placed, cx: number, cy: number) {
  panX = (GW / 2 - cx) * p.s;
  panY = (GH / 2 - cy) * p.s;
}
/**
 * The camera that puts the canvas and its margins in the middle of the free area. Across, an upright screen centres
 * on the slot itself: what narrows its free area there is small corner chips (the zoom buttons, the idle tip), and
 * centring on what they left pushed the zoomed-out town to one side, with more to drag one way than the other
 * (owner, phone, 2026-12-14). A wide screen's Today card covers a real part of the map: it keeps the free area.
 */
const homeCentre = (p: Placed): [number, number] => [
  GW / 2 - (window.innerWidth < window.innerHeight ? 0 : (p.free.x + p.free.w / 2 - p.rw / 2) / p.s),
  GH / 2 - ((world?.margin.top ?? 0) - (world?.margin.side ?? 0)) / 2 - (p.free.y + p.free.h / 2 - p.rh / 2) / p.s,
];

/** Keep one axis of the camera inside what may be seen (`t`: 0 = 1x or closer, 1 = the farthest zoom). */
function clampAxis(c: number, size: number, margins: number, view: number, free: number, home: number, e0: number, e1: number, t: number, under = 0) {
  // 1x: the canvas edges (as before zoom existed); its far edge can also be dragged out from `under` the UI there
  const lo0 = Math.min(size / 2, view / 2);
  const hi0 = size - lo0 + under;
  // zoomed out: every edge of the canvas (and its margin) can be brought into the free area, or a little slack
  const over = Math.max(world?.slack ?? 0, (size + margins - free) / 2);
  const at = clampTo(c, lerp(lo0, home - over, t), lerp(hi0, home + over, t));
  return t > 0 || under > 0 ? clampTo(at, e0 + view / 2, e1 - view / 2) : at;
}
const clampPan = () => {
  if (!placed) return;
  const p = placed;
  const l = zoomLimits(p);
  const t = world && zk < 1 && l.min < 1 ? clamp01((1 - zk) / (1 - l.min)) : 0;
  const e = world?.extent ?? { x0: 0, y0: 0, x1: GW, y1: GH };
  const [cx, cy] = camCentre(p);
  const [hx, hy] = homeCentre(p);
  const m = world?.margin ?? { side: 0, top: 0 };
  // what the buttons along the bottom cover (world units)
  const under = world ? Math.min(p.rh * 0.35, Math.max(0, p.rh - p.free.y - p.free.h)) / p.s : 0;
  setCamCentre(
    p,
    clampAxis(cx, GW, 2 * m.side, p.rw / p.s, p.free.w / p.s, hx, e.x0, e.x1, t),
    clampAxis(cy, GH, m.side + m.top, p.rh / p.s, p.free.h / p.s, hy, e.y0, e.y1, t, under),
  );
};
/** Zooming out from `k0` to `zk`: the view drifts to its place at the farthest zoom, and is there when it arrives. */
function driftHome(p: Placed, k0: number) {
  const { min } = zoomLimits(p);
  const from = Math.min(1, k0);
  const to = Math.min(1, zk);
  if (to >= from || from - min < 1e-6) return;
  const f = clamp01((from - to) / (from - min));
  const [cx, cy] = camCentre(p);
  const [hx, hy] = homeCentre(p);
  setCamCentre(p, lerp(cx, hx, f), lerp(cy, hy, f));
}
const isFar = (k: number, min: number) => min < 0.999 && k <= min * 1.002;
/** Centre the pannable map on a world point (640×300 units), as far as the edges allow. */
export function panToWorld(x: number, y: number) {
  if (!placed) return;
  setCamCentre(placed, x, y);
  clampPan();
  last = '';
  placeStage();
}

const stageLeft = (p: Placed) => snap((p.rw - GW * p.s) / 2 + panX);
const stageTop = (p: Placed) => snap((p.rh - GH * p.s) / 2 + panY);
/** Move (and, mid-zoom, scale) the canvas: transforms only, nothing read from the page. Every frame of a drag. */
function moveStage() {
  const p = placed;
  if (!p || !panOn) return;
  stageEl.style.transform = `translate3d(${stageLeft(p)}px,${stageTop(p)}px,0)`;
  // #stage keeps its laid-out size (Phaser watches it and would resize the canvas); only the canvas inside scales
  const cv = stageEl.firstElementChild as HTMLElement | null;
  const t = Math.abs(p.s - laidS) < 1e-6 ? '' : `scale(${(p.s / laidS).toFixed(5)})`;
  if (cv && cv.style.transform !== t) cv.style.transform = t;
  for (const fn of placedFns) fn();
}

/** Give the pannable slot a world to zoom out into (the town calls this once). Restores the kept zoom. */
export function setPanWorld(w: PanWorld) {
  world = w;
  try {
    const v = Number.parseFloat(localStorage.getItem(w.key) ?? '');
    if (Number.isFinite(v) && v > 0) {
      zk = zTarget = v;
      zChosen = true;
    }
  } catch {
    /* private mode: the default view */
  }
  last = '';
  placeStage();
}

function keepZoom() {
  if (!world) return;
  zChosen = true;
  try {
    localStorage.setItem(world.key, zk.toFixed(4));
  } catch {
    /* private mode: kept for this page only */
  }
}

/** Set the zoom now, keeping the world point under clip point `f` (CSS px; null = the centre) where it is. */
function applyZoom(k: number, f: [number, number] | null) {
  const p = placed;
  if (!p) return;
  const fx = f ? f[0] : p.rw / 2;
  const fy = f ? f[1] : p.rh / 2;
  const [cx, cy] = camCentre(p);
  const wx = cx + (fx - p.rw / 2) / p.s;
  const wy = cy + (fy - p.rh / 2) / p.s;
  const k0 = zk;
  zk = clampK(k);
  const s = p.coverS * zk;
  placed = { ...p, s, w: Math.round(GW * s), h: Math.round(GH * s) };
  setCamCentre(placed, wx - (fx - p.rw / 2) / s, wy - (fy - p.rh / 2) / s);
  driftHome(placed, k0);
  clampPan();
  atFar = isFar(zk, zoomLimits().min);
  moveStage();
}

/**
 * Zoom the pannable map to `k` (× cover scale, clamped) around clip point `focal` (CSS px). Eased unless `instant`
 * or reduced motion; kept in localStorage once it settles.
 */
export function setPanZoom(k: number, focal: [number, number] | null = null, instant = false) {
  if (!placed || !world || !panOn) return;
  zTarget = clampK(k);
  zFocal = focal;
  if (instant || world.instant()) {
    cancelAnimationFrame(zRaf);
    zRaf = 0;
    zooming = true;
    applyZoom(zTarget, focal);
    endZoom();
    return;
  }
  if (zRaf) return; // the running ease picks the new target up
  zooming = true;
  zLast = performance.now();
  const step = (now: number) => {
    if (!panOn) {
      // another screen came up mid-ease: stop where it is
      zRaf = 0;
      zooming = false;
      return;
    }
    const dt = Math.min(64, Math.max(0, now - zLast));
    zLast = now;
    // the limits move when the slot resizes (rotation) mid-ease: re-clamp the target, or the ease never arrives
    zTarget = clampK(zTarget);
    // eased in log space: each frame closes the same share of the gap at any zoom
    const a = Math.log(zk);
    const b = Math.log(zTarget);
    const next = Math.abs(b - a) < 0.004 ? zTarget : Math.exp(a + (b - a) * (1 - Math.exp(-dt / 70)));
    applyZoom(next, zFocal);
    if (next === zTarget || Math.abs(zk - zTarget) < 1e-6) {
      zRaf = 0;
      endZoom();
      return;
    }
    zRaf = requestAnimationFrame(step);
  };
  zRaf = requestAnimationFrame(step);
}
function endZoom() {
  zooming = false;
  keepZoom();
  last = '';
  placeStage();
}
/** Zoom the pannable map by a factor (buttons, keys, the wheel), from where a running ease is heading. */
export function panZoomBy(f: number, focal: [number, number] | null = null, instant = false) {
  setPanZoom((zRaf ? zTarget : zk) * f, focal, instant);
}

/** What the pannable map shows now (null when the screen has none): for HTML laid over and around it. */
export function stageView() {
  if (!placed || !panOn) return null;
  const p = placed;
  const [cx, cy] = camCentre(p);
  return {
    /** CSS px per world unit; zoom × cover scale and its limits */
    s: p.s, k: zk, ...zoomLimits(p), home: clampK(homeK(p)),
    /** world point at the slot's centre; the slot's size */
    cx, cy, rw: p.rw, rh: p.rh,
    /** the canvas's top-left inside the clip (CSS px, as drawn); the clip's corner on screen; its part free of UI */
    left: stageLeft(p), top: stageTop(p), clipX, clipY, free: p.free,
    /** a drag, pinch or eased zoom is running */
    moving: dragging || zooming,
  };
}
export type StageView = NonNullable<ReturnType<typeof stageView>>;

/**
 * CSS px one world unit of the 640×300 canvas takes on screen now (fit, cover and pan slots; null for a `fill` slot,
 * where the scene picks its own shot, and while no slot shows). `moving`: a drag, pinch or eased zoom runs.
 * The scenes size their text from it (sceneText.ts), so small print never falls under a readable size.
 */
export function stageScale(): { s: number; moving: boolean } | null {
  if (!placed || fillOn || clip?.classList.contains('off')) return null;
  return { s: placed.s, moving: dragging || zooming };
}

/** the canvas inside a page's room (data-stage="room"): the page's own scroll moves it */
function rideStage(slot: HTMLElement) {
  const w0 = slot.clientWidth;
  const h0 = slot.clientHeight;
  if (clip.parentElement !== slot) {
    slot.append(clip);
    last = '';
  }
  clip.className = 'stage-ride';
  panOn = fillOn = false;
  setStageShown(true);
  if (w0 < 8 || h0 < 8) return;
  const s = w0 / 560;
  const w = Math.round(GW * s);
  const h = Math.round(GH * s);
  placed = { s, w, h, rw: w0, rh: h0, coverS: s, free: { x: 0, y: 0, w: w0, h: h0 } };
  const key = `room,${w0},${h0}`;
  if (key !== last) {
    last = key;
    laidS = s;
    Object.assign(clip.style, { left: '0', top: '0', width: '100%', height: '100%' });
    Object.assign(stageEl.style, { left: `${(w0 - w) / 2}px`, top: `${(h0 - h) / 2}px`, width: `${w}px`, height: `${h}px`, overflow: '', transform: '' });
    const cv = stageEl.firstElementChild as HTMLElement | null;
    if (cv?.style.transform) cv.style.transform = '';
    stageFill(null);
    refreshGame();
  }
  for (const fn of placedFns) fn();
}

/** Put the canvas over the current screen's slot. Cheap; safe to call often. */
export function placeStage() {
  if (!clip) return;
  // (the town's map stays under an open page: a room of that page goes first)
  const slot = document.querySelector<HTMLElement>('#panel .stage-slot[data-stage="room"]') ?? document.querySelector<HTMLElement>('#panel .stage-slot');
  if (slot !== observed) {
    if (observed) ro?.unobserve(observed);
    if (slot) ro?.observe(slot);
    observed = slot;
  }
  if (slot?.dataset.stage === 'room') return rideStage(slot);
  if (clip.parentElement !== home) {
    clip.classList.remove('stage-ride');
    home.insertBefore(clip, document.getElementById('panel'));
    last = '';
  }
  const r = slot?.getBoundingClientRect();
  if (!slot || !r || r.width < 8 || r.height < 8) {
    clip.classList.add('off');
    panOn = false;
    // the shop with no arena on screen (a phone): the arena stops drawing until it is back (the shop's heavy part,
    // a drag, shared every frame with it). Only the shop: other screens may still wait on the arena's timers
    setStageShown(document.body.dataset.view !== 'shop');
    return;
  }
  clip.classList.remove('off');
  setStageShown(true);
  // a screen's CSS can also ask with --stage-fit: cover | fill (the fight fills its slot)
  const fitCss = getComputedStyle(slot).getPropertyValue('--stage-fit').trim();
  const cover = slot.dataset.stage === 'cover' || fitCss === 'cover';
  const fill = fitCss === 'fill';
  const pan = cover && 'pan' in slot.dataset;
  clip.classList.toggle('pan', pan);
  panOn = pan;
  fillOn = fill;
  // full-bleed slots (town, run-over backdrop) have no frame
  clip.classList.toggle('bleed', slot.classList.contains('bleed'));
  const coverS = Math.max(r.width / GW, r.height / GH);
  const fitS = Math.min(r.width / GW, r.height / GH);
  // a pannable slot keeps the world point at its centre when it resizes (rotation), and its zoom (clamped anew)
  const was = pan && placed ? camCentre(placed) : null;
  const free = pan && world ? world.free(r) : { x: 0, y: 0, w: r.width, h: r.height };
  placed = { s: coverS, w: 0, h: 0, rw: r.width, rh: r.height, coverS, free };
  clipX = r.left;
  clipY = r.top;
  // at the farthest zoom the view follows that limit (and its place); a kept zoom past it is brought in
  let rehome = false;
  if (pan && world) {
    const { min } = zoomLimits(placed);
    if (!dragging && !zooming && (atFar || isFar(zk, min))) {
      atFar = min < 0.999;
      // the free area may move without its limit changing (a card beside the town grows): its place moves with it
      const now = `${min.toFixed(4)},${free.x},${free.y},${free.w},${free.h},${r.width},${r.height}`;
      rehome = now !== farFor;
      farFor = now;
      zk = min;
    } else zk = clampK(zChosen || dragging || zooming ? zk : homeK(placed));
  }
  const s = pan ? coverS * zk : cover ? coverS : fitS;
  const w = Math.round(fill ? r.width : GW * s);
  const h = Math.round(fill ? r.height : GH * s);
  placed = { ...placed, s, w, h };
  if (!pan) panX = panY = 0;
  else if (rehome) setCamCentre(placed, ...homeCentre(placed));
  else if (was) setCamCentre(placed, was[0], was[1]);
  clampPan();
  const key = `${pan},${r.left},${r.top + window.scrollY},${r.width},${r.height},${w},${h},${panX},${panY},${fill}`;
  if (key === last) {
    for (const fn of placedFns) fn(); // the screen's HTML may be new (a re-render): its overlays follow again
    return;
  }
  last = key;
  // cover: the clip is the slot and the canvas overflows it (cropped); fit: the clip hugs the letterboxed canvas,
  // so its gold frame sits right on the arena's edge; fill: canvas, clip and slot are one size
  const cw = cover ? r.width : Math.min(w, Math.round(r.width));
  const ch = cover ? r.height : Math.min(h, Math.round(r.height));
  const dx = Math.round((r.width - cw) / 2);
  const dy = Math.round((r.height - ch) / 2);
  Object.assign(clip.style, {
    left: `${r.left + window.scrollX + dx}px`,
    top: `${r.top + window.scrollY + dy}px`,
    width: `${cw}px`,
    height: `${ch}px`,
  });
  // mid-gesture the canvas keeps the size it was laid out at (a layout and a Phaser refresh per frame would stutter):
  // a transform shows the new scale, and the end of the gesture lays it out once
  if (!pan || !laidS || !(dragging || zooming)) {
    laidS = s;
    const left = Math.round((cw - w) / 2);
    const top = Math.round((ch - h) / 2);
    Object.assign(stageEl.style, {
      left: pan ? '0' : `${left}px`,
      top: pan ? '0' : `${top}px`,
      width: `${w}px`,
      height: `${h}px`,
      // Phaser writes overflow: hidden here when #stage has no height at boot; the pannable map needs farm.css's
      // overflow: visible, or a zoom in clips the scaled canvas to its old box until the gesture ends
      overflow: '',
      transform: pan ? `translate3d(${stageLeft(placed)}px,${stageTop(placed)}px,0)` : '',
    });
    const cv = stageEl.firstElementChild as HTMLElement | null;
    if (cv?.style.transform) cv.style.transform = '';
    stageFill(fill ? { w, h, slot } : null);
    refreshGame(); // Phaser re-reads the canvas bounds (taps); a drag refreshes once at its end
  }
  if (pan) moveStage();
  else for (const fn of placedFns) fn();
}

// ---------- drag to pan (pointer events: they come before Phaser's mouse / touch events) ----------
let press: { x: number; y: number; px: number; py: number; id: number } | null = null;
let dragging = false;
const DRAG_PX = 8;
/** fingers down on a pannable map (pinch = two of them) */
const fingers = new Map<number, [number, number]>();
/** a pinch: the start distance and zoom, and the world point under the fingers' midpoint */
let pinch: { d0: number; k0: number; wx: number; wy: number } | null = null;
/** clip point (CSS px) of a page point */
const clipPt = (x: number, y: number): [number, number] => [x - clipX, y - clipY];
function startDrag() {
  if (dragging) return;
  dragging = true;
  panHooks.start();
  document.body.classList.add('map-dragged');
}
function pinchMid(): { mid: [number, number]; d: number } {
  const [a, b] = [...fingers.values()];
  return { mid: clipPt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
}
function bindPan() {
  clip.addEventListener('pointerdown', (e) => {
    if (!clip.classList.contains('pan') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // the first pointer of a new gesture: forget any finger whose release never arrived (it would turn a tap into a pinch)
    if (e.isPrimary) {
      fingers.clear();
      pinch = null;
    }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2 && placed && world) {
      // a second finger: a pinch from here on (and never a tap: map input stays off until every finger is up)
      cancelAnimationFrame(zRaf);
      zRaf = 0;
      zooming = false;
      press = null;
      startDrag();
      const { mid, d } = pinchMid();
      const [cx, cy] = camCentre(placed);
      pinch = { d0: d, k0: zk, wx: cx + (mid[0] - placed.rw / 2) / placed.s, wy: cy + (mid[1] - placed.rh / 2) / placed.s };
      return;
    }
    if (fingers.size === 1) press = { x: e.clientX, y: e.clientY, px: panX, py: panY, id: e.pointerId };
  });
  window.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && fingers.size >= 2 && placed) {
      // zoom by the fingers' spread; the world point that was under their midpoint stays under it (pinch-pan too)
      const { mid, d } = pinchMid();
      zk = clampK(pinch.k0 * (d / pinch.d0));
      const s = placed.coverS * zk;
      placed = { ...placed, s, w: Math.round(GW * s), h: Math.round(GH * s) };
      setCamCentre(placed, pinch.wx - (mid[0] - placed.rw / 2) / s, pinch.wy - (mid[1] - placed.rh / 2) / s);
      driftHome(placed, pinch.k0);
      clampPan();
      atFar = isFar(zk, zoomLimits().min);
      moveStage();
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_PX) return;
    if (zRaf) {
      // a drag that starts during an eased zoom takes over from where the view is (both moving it would jump)
      cancelAnimationFrame(zRaf);
      zRaf = 0;
      zooming = false;
      keepZoom();
      press.px = panX - dx;
      press.py = panY - dy;
    }
    startDrag();
    panX = press.px + dx;
    panY = press.py + dy;
    clampPan();
    moveStage();
  });
  const up = (e: PointerEvent) => {
    const had = fingers.delete(e.pointerId);
    if (pinch) {
      // the pinch ends when every finger is up (one finger left does not turn into a drag)
      if (fingers.size) return;
      pinch = null;
      keepZoom();
    } else {
      if (!press || e.pointerId !== press.id) {
        if (had && !fingers.size) press = null;
        return;
      }
      press = null;
    }
    if (!dragging) return;
    // Phaser hears this release after us: keep its input off until it has passed
    setTimeout(() => {
      if (pinch || press) return; // a new gesture began meanwhile: it ends the drag itself
      dragging = false;
      last = '';
      placeStage();
      panHooks.end();
    }, 60);
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  // the wheel zooms around the pointer: a mouse wheel eases by steps, a trackpad pinch (ctrl + wheel) follows the
  // fingers directly
  clip.addEventListener(
    'wheel',
    (e) => {
      if (!clip.classList.contains('pan') || !world || !e.deltaY) return;
      e.preventDefault();
      if (dragging) return; // the pointer holds the map
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const f = Math.exp(-Math.max(-300, Math.min(300, dy)) * (e.ctrlKey ? 0.01 : 0.0018));
      panZoomBy(f, clipPt(e.clientX, e.clientY), e.ctrlKey);
    },
    { passive: false },
  );
}

/** placeStage on the next frame (after the browser has laid the new HTML out). */
export function schedulePlace() {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => placeStage());
}

/** Tell the CSS which screen is up, then re-place the canvas. */
export function setView(view: string) {
  document.body.dataset.view = view;
  placeStage();
  schedulePlace();
}

/** Called once after the Phaser game exists: how to make it re-read its parent size and size its canvas for a fill slot. */
export function setGameRefresh(fn: () => void, fill: typeof stageFill) {
  refreshGame = fn;
  stageFill = fill;
  last = '';
  placeStage();
}

// ---------- night sky behind the panels ----------
// .amb-x = the half that medium graphics hides; low shows the stars still (perf.css)
function mountAmbient() {
  if (document.getElementById('ambient')) return;
  const sky = document.createElement('div');
  sky.id = 'ambient';
  sky.setAttribute('aria-hidden', 'true');
  const bits: string[] = [];
  // fixed pseudo-random spread so the sky looks the same each visit
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 22; i++)
    bits.push(`<i class="amb-star${i % 2 ? ' amb-x' : ''}" style="left:${(rnd() * 100).toFixed(1)}%;top:${(rnd() * 70).toFixed(1)}%;--d:${(2 + rnd() * 4).toFixed(1)}s;--o:${(-rnd() * 6).toFixed(1)}s;--s:${(1 + rnd() * 2.2).toFixed(1)}px"></i>`);
  for (let i = 0; i < 9; i++)
    bits.push(`<i class="amb-petal${i % 2 ? ' amb-x' : ''}" style="left:${(rnd() * 100).toFixed(1)}%;--d:${(14 + rnd() * 14).toFixed(1)}s;--o:${(-rnd() * 28).toFixed(1)}s;--x:${(40 + rnd() * 120).toFixed(0)}px;--r:${(rnd() * 360).toFixed(0)}deg"></i>`);
  for (let i = 0; i < 4; i++)
    bits.push(`<i class="amb-lantern" style="left:${(8 + i * 27 + rnd() * 8).toFixed(1)}%;--d:${(4 + rnd() * 3).toFixed(1)}s;--o:${(-rnd() * 4).toFixed(1)}s"></i>`);
  sky.innerHTML = bits.join('');
  document.body.prepend(sky);
}

// ---------- "turn your phone" hint ----------
const HINT_KEY = 'mochi.rotateHint';
function hintDismissed() {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}
function mountRotateHint() {
  if (hintDismissed() || document.querySelector('.rotate-tip')) return;
  const tip = document.createElement('div');
  tip.className = 'rotate-tip';
  tip.setAttribute('role', 'status');
  // a small chip in the corner (it used to be a banner over the top half of the town and the hero pick)
  const paint = () => {
    const more = L('แนวนอนเห็นสนามกว้างขึ้น (แนวตั้งก็เล่นได้)', 'Sideways shows a wider arena (upright works too)');
    tip.title = more;
    tip.innerHTML = `<img src="${IMAGES.rotatePhone}" alt="" width="24" height="24"><span>${L('หมุนจอ', 'Turn sideways')}</span><span class="sr-only">${more}</span><button type="button" class="rotate-x" aria-label="${L('ไม่ต้องบอกอีก', 'Don’t show again')}">✕</button>`;
  };
  paint();
  onLang(paint);
  tip.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('.rotate-x')) return;
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* private mode: it just shows again next visit */
    }
    tip.remove();
  });
  document.body.appendChild(tip);
  // it goes away by itself after a while (and for good once closed)
  setTimeout(() => {
    tip.classList.add('gone');
    setTimeout(() => tip.remove(), 1000); // out of the page once faded (screen readers kept reading it)
  }, 9000);
}

export function initLayout() {
  clip = document.getElementById('stage-clip') as HTMLElement;
  home = clip.parentElement!;
  stageEl = document.getElementById('stage') as HTMLElement;
  if (typeof ResizeObserver === 'function') ro = new ResizeObserver(() => schedulePlace());
  bindPan();
  window.addEventListener('resize', schedulePlace);
  window.addEventListener('orientationchange', () => setTimeout(placeStage, 250));
  document.fonts?.ready.then(schedulePlace).catch(() => {});
  const hidden = () => document.body.classList.toggle('tab-hidden', document.hidden);
  document.addEventListener('visibilitychange', hidden);
  hidden();
  mountAmbient();
  mountRotateHint();
}
