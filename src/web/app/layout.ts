/**
 * Screen layout glue (styles in layout.css):
 * - The one Phaser canvas (#stage) lives in #stage-clip, which is placed over the `.stage-slot` of whatever screen
 *   is showing. `data-stage="fit"` (default) letterboxes the 640×300 arena inside the slot; `"cover"` fills the
 *   slot and crops (the town fills the whole screen); a slot's CSS can ask for it too (`--stage-fit: cover`).
 *   `--stage-fit: fill` (the fight) makes the canvas itself the slot's size: the game picks the shot (setGameRefresh).
 *   No slot → the canvas is hidden.
 * - body[data-view] tells the CSS which screen is up.
 * - A slot with `data-pan` (the town) can be dragged: the canvas moves inside the clip (CSS only, no Phaser camera),
 *   so a portrait phone shows part of the wide town at a readable size and the player drags to see the rest.
 *   It also zooms (pinch, wheel, setPanZoom): the canvas grows or shrinks around a point, still CSS only, so no
 *   texture is redrawn. Zoomed out past the canvas, the slot's world (setPanWorld: the town's painted landscape)
 *   shows around it; the pan limits widen with the zoom, from the canvas edges at 1x to the whole world far out.
 * - A night-sky layer behind the panels (twinkling stars, drifting petals, lantern glow), CSS-only animation.
 * - Phones held upright get a friendly, dismissible "turn your phone" hint.
 * - Animations pause while the tab is hidden.
 */
import { IMAGES } from '../art/assets';
import { L } from '../../shared/i18n';
import { onLang } from '../i18n/lang';

const GW = 640;
const GH = 300;

let clip: HTMLElement;
let stageEl: HTMLElement;
let refreshGame = () => {};
let observed: Element | null = null;
let ro: ResizeObserver | null = null;
let last = '';
let raf = 0;
/** drag offset of a pannable cover slot (CSS px from centred), and the last placement's numbers */
let panX = 0;
let panY = 0;
interface Placed { s: number; w: number; h: number; rw: number; rh: number; coverS: number; fitS: number }
let placed: Placed | null = null;
/** a `fill` slot was placed (its size and element), or any other kind (null): the game sizes its canvas to match */
let stageFill: (f: { w: number; h: number; slot: HTMLElement } | null) => void = () => {};
/** zoom of a pannable slot, × its cover scale (1 = the view before zoom existed); `zTarget`: where an eased zoom heads */
let zk = 1;
let zTarget = 1;
/** clip point (CSS px) an eased zoom keeps still */
let zFocal: [number, number] | null = null;
let zRaf = 0;
let zLast = 0;
let zooming = false;
/** the pannable slot's world: how far out it may zoom and what lies around the canvas (setPanWorld) */
export interface PanWorld {
  /** world rect (640×300 units) the farthest view may show; the canvas is [0, 640] × [0, 300] inside it */
  extent: { x0: number; y0: number; x1: number; y1: number };
  /** farthest zoom = this many times farther than "the whole canvas with a small margin" */
  far: number;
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
/** the canvas fits whole inside the slot at `fitS` × this (the "whole town" view keeps a small margin) */
const WHOLE_MARGIN = 0.94;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Zoom limits of the pannable slot (× cover scale): farthest, "whole canvas with a margin", closest. */
function zoomLimits(p: Placed | null = placed) {
  if (!p || !world) return { min: 1, whole: 1, max: 1 };
  const e = world.extent;
  const whole = (p.fitS * WHOLE_MARGIN) / p.coverS;
  // never so far that the view is bigger than the world
  const fill = Math.max(p.rw / (e.x1 - e.x0), p.rh / (e.y1 - e.y0)) / p.coverS;
  const min = Math.min(1, Math.max(whole / world.far, fill));
  return { min, whole: Math.min(1, whole), max: Math.max(1, Math.min(world.near, world.maxS / p.coverS)) };
}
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
 * Keep the view inside what may be seen: at 1x or closer, the canvas edges (as before zoom existed); zoomed out, a
 * rect that widens from the canvas to the whole world as the zoom goes from 1x to the farthest. A view bigger than
 * that rect is centred on it.
 */
const clampPan = () => {
  if (!placed) return;
  const p = placed;
  const l = zoomLimits(p);
  const t = world && zk < 1 && l.min < 1 ? clamp01((1 - zk) / (1 - l.min)) : 0;
  const e = world?.extent ?? { x0: 0, y0: 0, x1: GW, y1: GH };
  const a = { x0: e.x0 * t, y0: e.y0 * t, x1: GW + (e.x1 - GW) * t, y1: GH + (e.y1 - GH) * t };
  const vw = p.rw / p.s;
  const vh = p.rh / p.s;
  let [cx, cy] = camCentre(p);
  cx = vw >= a.x1 - a.x0 ? (a.x0 + a.x1) / 2 : Math.max(a.x0 + vw / 2, Math.min(a.x1 - vw / 2, cx));
  cy = vh >= a.y1 - a.y0 ? (a.y0 + a.y1) / 2 : Math.max(a.y0 + vh / 2, Math.min(a.y1 - vh / 2, cy));
  setCamCentre(p, cx, cy);
};
/** Centre the pannable map on a world point (640×300 units), as far as the edges allow. */
export function panToWorld(x: number, y: number) {
  if (!placed) return;
  setCamCentre(placed, x, y);
  clampPan();
  last = '';
  placeStage();
}

/** Give the pannable slot a world to zoom out into (the town calls this once). Restores the kept zoom. */
export function setPanWorld(w: PanWorld) {
  world = w;
  try {
    const v = Number.parseFloat(localStorage.getItem(w.key) ?? '');
    if (Number.isFinite(v) && v > 0) zk = zTarget = v;
  } catch {
    /* private mode: the default view */
  }
  last = '';
  placeStage();
}

function keepZoom() {
  if (!world) return;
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
  zk = clampK(k);
  const s = p.coverS * zk;
  placed = { ...p, s, w: Math.round(GW * s), h: Math.round(GH * s) };
  setCamCentre(placed, wx - (fx - p.rw / 2) / s, wy - (fy - p.rh / 2) / s);
  clampPan();
  placeStage();
}

/**
 * Zoom the pannable map to `k` (× cover scale, clamped) around clip point `focal` (CSS px). Eased unless `instant`
 * or reduced motion; kept in localStorage once it settles.
 */
export function setPanZoom(k: number, focal: [number, number] | null = null, instant = false) {
  if (!placed || !world) return;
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
  if (!placed || !clip?.classList.contains('pan') || clip.classList.contains('off')) return null;
  const p = placed;
  const [cx, cy] = camCentre(p);
  return {
    /** CSS px per world unit; zoom × cover scale and its limits */
    s: p.s, k: zk, ...zoomLimits(p),
    /** world point at the slot's centre; the slot's size */
    cx, cy, rw: p.rw, rh: p.rh,
    /** the canvas's top-left inside the clip (CSS px, unrounded) */
    left: p.rw / 2 - cx * p.s, top: p.rh / 2 - cy * p.s,
    /** a drag, pinch or eased zoom is running */
    moving: dragging || zooming,
  };
}
export type StageView = NonNullable<ReturnType<typeof stageView>>;

/** Put the canvas over the current screen's slot. Cheap; safe to call often. */
export function placeStage() {
  if (!clip) return;
  const slot = document.querySelector<HTMLElement>('#panel .stage-slot');
  if (slot !== observed) {
    if (observed) ro?.unobserve(observed);
    if (slot) ro?.observe(slot);
    observed = slot;
  }
  const r = slot?.getBoundingClientRect();
  if (!slot || !r || r.width < 8 || r.height < 8) {
    clip.classList.add('off');
    return;
  }
  clip.classList.remove('off');
  // a screen's CSS can also ask with --stage-fit: cover | fill (the fight fills its slot)
  const fitCss = getComputedStyle(slot).getPropertyValue('--stage-fit').trim();
  const cover = slot.dataset.stage === 'cover' || fitCss === 'cover';
  const fill = fitCss === 'fill';
  const pan = cover && 'pan' in slot.dataset;
  clip.classList.toggle('pan', pan);
  // full-bleed slots (town, run-over backdrop) have no frame
  clip.classList.toggle('bleed', slot.classList.contains('bleed'));
  const coverS = Math.max(r.width / GW, r.height / GH);
  const fitS = Math.min(r.width / GW, r.height / GH);
  // a pannable slot keeps the world point at its centre when it resizes (rotation), and its zoom (clamped anew)
  const was = pan && placed ? camCentre(placed) : null;
  placed = { s: coverS, w: 0, h: 0, rw: r.width, rh: r.height, coverS, fitS };
  if (pan) zk = clampK(zk);
  const s = pan ? coverS * zk : cover ? coverS : fitS;
  const w = Math.round(fill ? r.width : GW * s);
  const h = Math.round(fill ? r.height : GH * s);
  placed = { ...placed, s, w, h };
  if (!pan) panX = panY = 0;
  else if (was) setCamCentre(placed, was[0], was[1]);
  clampPan();
  const key = `${r.left},${r.top + window.scrollY},${r.width},${r.height},${w},${h},${panX},${panY},${fill}`;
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
  Object.assign(stageEl.style, {
    left: `${Math.round((cw - w) / 2) + Math.round(panX)}px`,
    top: `${Math.round((ch - h) / 2) + Math.round(panY)}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
  stageFill(fill ? { w, h, slot } : null);
  clip.classList.toggle('far', pan && zk < 0.999);
  // Phaser sizes its canvas only when it refreshes: while a pinch or an eased zoom runs, size it here (the same
  // numbers Phaser's FIT gives) and let Phaser refresh once at the end, as a drag does
  const cv = dragging || zooming ? stageEl.querySelector('canvas') : null;
  if (cv) Object.assign(cv.style, { width: `${w}px`, height: `${h}px` });
  if (!dragging && !zooming) refreshGame(); // Phaser re-reads the canvas bounds (taps); a drag refreshes once at its end
  for (const fn of placedFns) fn();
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
const clipPt = (x: number, y: number): [number, number] => {
  const r = clip.getBoundingClientRect();
  return [x - r.left, y - r.top];
};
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
      clampPan();
      placeStage();
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_PX) return;
    startDrag();
    panX = press.px + dx;
    panY = press.py + dy;
    clampPan();
    placeStage();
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
// .amb-x = the half that medium graphics hides; low hides the whole sky (perf.css)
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
