/**
 * The stack of open windows (a building's window, the skill sheet, the codex, settings...) and the browser's Back.
 *
 * One rule for every window: opening it adds a history entry and moves the focus inside; Escape, Back (the phone's
 * button or gesture), ✕ and the backdrop all close the top window, drop its history entry and give the focus back
 * to what opened it. While a window is open, Tab stays inside it.
 *
 * Screens: every screen but the town counts as one more step, so Back from the hero pick, the shop, a fight's result
 * or the records goes to the town (`onBack`), and Back in the town leaves the page as usual.
 *
 * History holds only a depth (`history.state.mmDepth`): the number of steps Back has to undo before it leaves. After
 * any change `fix()` makes the depth match what is open, and a `popstate` closes things until they match the depth.
 * Nothing is keyed to a single entry, so a missed or doubled event corrects itself on the next one.
 *
 * Two ways to register:
 * - `openLayer(el, close)` for a window that builds its own DOM; call the returned function when it has closed.
 * - `syncLayers(list)` for windows drawn from state by a re-render: pass what is open now, after every render.
 */
import { OVERLAYS } from './hotkeys';

export interface LayerOpts {
  /** trap Tab inside and mark it `aria-modal` (default true); false = a light panel: only Escape, Back and focus */
  modal?: boolean;
  /** what takes the focus on open: an element, or false when the window focuses something itself */
  focus?: HTMLElement | false;
  /**
   * give the focus back on close: 'always', or 'safe' = not after a mouse opened it on a desktop (there a focused
   * button would take Enter / Space from the screen's own keys, see hotkeys.ts)
   */
  restore?: 'always' | 'safe';
}
export interface LayerSpec extends LayerOpts {
  /** stable name of the window while it stays open across re-renders */
  key: string;
  el: HTMLElement;
  /** close it (change the state and re-render); the next `syncLayers` drops it from the stack */
  close: () => void;
}

/** where the focus was: the element, and how to find its twin after a re-render replaced it */
interface Spot {
  el: HTMLElement;
  sel: string;
  n: number;
}
interface Layer {
  key: string | null;
  el: HTMLElement;
  close: () => void;
  modal: boolean;
  restore: 'always' | 'safe';
  opener: Spot | null;
  /** opened from the keyboard (not a mouse or a finger) */
  byKey: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
/** attributes that name a control across re-renders */
const NAMING = ['data-a', 'data-i', 'data-b', 'data-id', 'data-t', 'data-h', 'data-tip', 'data-codex', 'data-key-focus'];

const stack: Layer[] = [];
let screenDepth: () => number = () => 0;
let onBack: () => void = () => {};
/** history steps asked for with history.go() whose popstate has not come yet */
let pending = 0;
/** the last control used (focused, or pressed with a pointer); null after a press on something that is no control */
let lastSpot: Spot | null = null;
let lastInput: 'key' | 'pointer' = 'pointer';
let started = false;

const finePointer = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

function spotOf(el: HTMLElement): Spot {
  let sel = el.tagName.toLowerCase();
  if (el.id) sel = `#${CSS.escape(el.id)}`;
  else for (const a of NAMING) if (el.hasAttribute(a)) sel += `[${a}="${CSS.escape(el.getAttribute(a) ?? '')}"]`;
  return { el, sel, n: [...document.querySelectorAll(sel)].indexOf(el) };
}
/** the element of a spot: itself while it is on the page, else the control that took its place */
function find(s: Spot | null): HTMLElement | null {
  if (!s) return null;
  if (s.el.isConnected) return s.el;
  if (!/[#[]/.test(s.sel) || s.n < 0) return null; // a bare tag names nothing
  return document.querySelectorAll<HTMLElement>(s.sel)[s.n] ?? null;
}

const shown = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert], [hidden]');
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(shown);
/** the dialog itself: the element with the role (a backdrop wraps some of them) */
const boxOf = (el: HTMLElement) => (el.matches('[role="dialog"]') ? el : (el.querySelector<HTMLElement>('[role="dialog"]') ?? el));

/** an overlay that runs its own keys (the story, the guided tutorial) and is not on the stack sits over everything */
const foreignOverlay = () => [...document.querySelectorAll(OVERLAYS)].some((o) => !stack.some((l) => l.el === o || l.el.contains(o) || o.contains(l.el)));

const depth = () => Number((history.state as { mmDepth?: number } | null)?.mmDepth) || 0;
const want = () => Math.max(0, screenDepth()) + stack.length;

/** a window that left the page without saying so (its module replaced it) is closed */
function prune() {
  for (const l of stack.filter((x) => x.key === null && !x.el.isConnected)) drop(l);
}

/** make the history depth match what is open */
function fix() {
  prune();
  if (!started || pending) return; // a step back is on its way: its popstate calls this again
  let have = depth();
  const w = want();
  for (; have < w; have++) history.pushState({ ...(history.state as object | null), mmDepth: have + 1 }, '');
  if (have > w) {
    pending = have - w;
    history.go(w - have);
  }
}

function onPop() {
  if (pending) {
    // our own step back landed
    pending = 0;
    fix();
    return;
  }
  // the player's Back: close from the top until the depth fits
  prune();
  const d = depth();
  for (let guard = 0; guard < 20 && want() > d && stack.length; guard++) {
    const before = stack.length;
    closeTop('back');
    if (stack.length >= before) break; // it closes later (or not at all): fix() below settles the history
  }
  if (want() > d && !stack.length) onBack();
  fix();
}

function prepare(l: Layer) {
  const box = boxOf(l.el);
  if (l.modal) box.setAttribute('aria-modal', 'true');
  if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
  box.classList.add('layer-box');
}

function add(key: string | null, el: HTMLElement, close: () => void, opts: LayerOpts): Layer {
  const a = document.activeElement as HTMLElement | null;
  const from = a && a !== document.body && !el.contains(a) ? spotOf(a) : lastSpot && !el.contains(lastSpot.el) ? lastSpot : null;
  const l: Layer = { key, el, close, modal: opts.modal !== false, restore: opts.restore ?? 'always', opener: from, byKey: lastInput === 'key' };
  stack.push(l);
  prepare(l);
  if (opts.focus !== false) (opts.focus ?? boxOf(el).querySelector<HTMLElement>('[data-key-autofocus], [autofocus]') ?? boxOf(el)).focus({ preventScroll: true });
  return l;
}

function drop(l: Layer) {
  const i = stack.indexOf(l);
  if (i < 0) return;
  stack.splice(i, 1);
  const a = document.activeElement as HTMLElement | null;
  const free = !a || a === document.body || !a.isConnected || l.el.contains(a);
  if (free && (l.restore === 'always' || l.byKey || !finePointer())) {
    const to = find(l.opener);
    if (to && shown(to)) to.focus({ preventScroll: true });
  }
}

function closeTop(how: 'key' | 'back') {
  const l = stack[stack.length - 1];
  if (!l) return;
  if (how === 'key') lastInput = 'key';
  l.close();
}

/**
 * Register an open window. `close` closes it (it is called for Escape and Back); call the returned function once the
 * window has closed, however it closed.
 */
export function openLayer(el: HTMLElement, close: () => void, opts: LayerOpts = {}): () => void {
  const l = add(null, el, close, opts);
  fix();
  return () => {
    drop(l);
    fix();
  };
}

/** The windows a re-render left open, bottom first. New ones are opened, missing ones closed, the rest re-bound. */
export function syncLayers(list: LayerSpec[]) {
  for (const l of stack.filter((x) => x.key !== null && !list.some((s) => s.key === x.key))) drop(l);
  for (const s of list) {
    const l = stack.find((x) => x.key === s.key);
    if (!l) {
      add(s.key, s.el, s.close, { restore: 'safe', ...s });
      continue;
    }
    const redrawn = l.el !== s.el;
    l.el = s.el;
    l.close = s.close;
    prepare(l);
    // the re-render took the focused control away: a keyboard player goes on from its twin, else from the window
    const a = document.activeElement;
    if (redrawn && l.modal && l === stack[stack.length - 1] && (!a || a === document.body) && s.focus !== false) {
      const twin = lastInput === 'key' ? find(lastSpot) : null;
      (twin && s.el.contains(twin) && shown(twin) ? twin : boxOf(s.el)).focus({ preventScroll: true });
    }
  }
  fix();
}

/** true while a window is open */
export const layerOpen = () => stack.length > 0;

function onKeyDown(e: KeyboardEvent) {
  lastInput = 'key';
  prune();
  const top = stack[stack.length - 1];
  if (!top || e.defaultPrevented || e.isComposing || foreignOverlay()) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) closeTop('key'); // a held Escape closes one window, not the whole stack
    return;
  }
  if (e.key !== 'Tab' || !top.modal || e.ctrlKey || e.metaKey || e.altKey) return;
  const box = boxOf(top.el);
  const f = focusables(top.el);
  const a = document.activeElement as HTMLElement | null;
  const inside = !!a && top.el.contains(a) && a !== box;
  const to = !f.length ? box : e.shiftKey ? (!inside || a === f[0] ? f[f.length - 1] : null) : !inside || a === f[f.length - 1] ? f[0] : null;
  if (!to) return; // the browser moves to the next control inside
  e.preventDefault();
  to.focus();
}

/**
 * Start the layer stack. `screenDepth` says how many steps the screen itself is from the place Back should leave
 * from (0 in the town); `onBack` goes one screen back. Call `syncHistory()` (or `syncLayers`) after a screen change.
 */
export function initLayers(o: { screenDepth: () => number; onBack: () => void }) {
  screenDepth = o.screenDepth;
  onBack = o.onBack;
  if (started) return;
  started = true;
  window.addEventListener('popstate', onPop);
  // before the game's own keys: Escape closes the top window, Tab stays in it
  window.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusin', (e) => (lastSpot = e.target instanceof HTMLElement && e.target !== document.body ? spotOf(e.target) : lastSpot), true);
  document.addEventListener(
    'pointerdown',
    (e) => {
      lastInput = 'pointer';
      const c = (e.target as Element | null)?.closest?.<HTMLElement>(FOCUSABLE);
      lastSpot = c ? spotOf(c) : null;
    },
    true,
  );
  fix();
}

/** the screen changed: make the history match */
export const syncHistory = fix;
