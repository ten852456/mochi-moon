/**
 * Screen layout glue (styles in layout.css):
 * - The one Phaser canvas (#stage) lives in #stage-clip, which is placed over the `.stage-slot` of whatever screen
 *   is showing. `data-stage="fit"` (default) letterboxes the 640×300 arena inside the slot; `"cover"` fills the
 *   slot and crops (the town fills the whole screen); a slot's CSS can ask for it too (`--stage-fit: cover`).
 *   No slot → the canvas is hidden.
 * - body[data-view] tells the CSS which screen is up.
 * - A slot with `data-pan` (the town) can be dragged: the canvas moves inside the clip (CSS only, no Phaser camera),
 *   so a portrait phone shows part of the wide town at a readable size and the player drags to see the rest.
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
let placed: { s: number; w: number; h: number; rw: number; rh: number } | null = null;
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
const clampPan = () => {
  if (!placed) return;
  const mx = Math.max(0, (placed.w - placed.rw) / 2);
  const my = Math.max(0, (placed.h - placed.rh) / 2);
  panX = Math.max(-mx, Math.min(mx, panX));
  panY = Math.max(-my, Math.min(my, panY));
};
/** Centre the pannable map on a world point (640×300 units), as far as the edges allow. */
export function panToWorld(x: number, y: number) {
  if (!placed) return;
  panX = placed.w / 2 - x * placed.s;
  panY = placed.h / 2 - y * placed.s;
  clampPan();
  last = '';
  placeStage();
}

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
  // a screen's CSS can also ask for cover with --stage-fit: cover (the fight crops the arena's sides on upright phones)
  const css = getComputedStyle(slot);
  const cover = slot.dataset.stage === 'cover' || css.getPropertyValue('--stage-fit').trim() === 'cover';
  // --stage-zoom: 1.2 lets a fit slot grow up to 20% past letterboxing (never past cover), cropping the overflow
  // (the PC fight: a wide, short arena row trims a little sky and floor instead of leaving empty sides)
  const zoom = cover ? 1 : Math.max(1, Number.parseFloat(css.getPropertyValue('--stage-zoom')) || 1);
  const pan = cover && 'pan' in slot.dataset;
  clip.classList.toggle('pan', pan);
  // full-bleed slots (town, run-over backdrop) have no frame
  clip.classList.toggle('bleed', slot.classList.contains('bleed'));
  const coverS = Math.max(r.width / GW, r.height / GH);
  const s = cover ? coverS : Math.min(coverS, Math.min(r.width / GW, r.height / GH) * zoom);
  const w = Math.round(GW * s);
  const h = Math.round(GH * s);
  placed = { s, w, h, rw: r.width, rh: r.height };
  if (!pan) panX = panY = 0;
  clampPan();
  const key = `${r.left},${r.top + window.scrollY},${r.width},${r.height},${w},${h},${panX},${panY}`;
  if (key === last) {
    for (const fn of placedFns) fn(); // the screen's HTML may be new (a re-render): its overlays follow again
    return;
  }
  last = key;
  // cover: the clip is the slot and the canvas overflows it (cropped); fit: the clip hugs the letterboxed canvas,
  // so its gold frame sits right on the arena's edge; a zoomed fit: the clip hugs the canvas where it fits and the
  // slot where it overflows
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
  if (!dragging) refreshGame(); // Phaser re-reads the canvas bounds (taps); a drag refreshes once at its end
  for (const fn of placedFns) fn();
}

// ---------- drag to pan (pointer events: they come before Phaser's mouse / touch events) ----------
let press: { x: number; y: number; px: number; py: number; id: number } | null = null;
let dragging = false;
const DRAG_PX = 8;
function bindPan() {
  clip.addEventListener('pointerdown', (e) => {
    if (!clip.classList.contains('pan') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    press = { x: e.clientX, y: e.clientY, px: panX, py: panY, id: e.pointerId };
  });
  window.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_PX) return;
    if (!dragging) {
      dragging = true;
      panHooks.start();
      document.body.classList.add('map-dragged');
    }
    panX = press.px + dx;
    panY = press.py + dy;
    clampPan();
    placeStage();
  });
  const up = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    press = null;
    if (!dragging) return;
    // Phaser hears this release after us: keep its input off until it has passed
    setTimeout(() => {
      dragging = false;
      last = '';
      placeStage();
      panHooks.end();
    }, 60);
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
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

/** Called once after the Phaser game exists: how to make it re-read its parent size. */
export function setGameRefresh(fn: () => void) {
  refreshGame = fn;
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
