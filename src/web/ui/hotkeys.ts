/**
 * Keyboard play (desktop). Screens mark their buttons instead of each writing a key handler:
 *
 * - `data-key="Enter Space"`: those keys press the button (a click, so it runs the same code as a tap).
 * - `data-key-focus="1 a ArrowLeft"`: those keys move the focus to it (pick first, then Enter presses it).
 * - `data-key-autofocus`: takes the focus when it appears (the branch picker highlights its first branch).
 * - `data-key-cap="⏎"`: the key cap to show (default: the first key); alone it is only a hint for a key handled
 *   elsewhere (the shop's 1-5 / R / Space, the run end's Enter).
 *
 * Every marked button gets a small key cap (`<kbd class="kb-hint">`), shown only with a mouse that can hover
 * (CSS: `(hover: hover) and (pointer: fine)`), never on touch.
 *
 * Rules: never while typing or with Ctrl / Meta / Alt, never on a held key (e.repeat), and one action per press:
 * the key that acted is swallowed until it is let go, so the next screen never sees the same press. Enter / Space on
 * a focused button are left to the browser (it presses that button). A window on top (`.modal`, the concede
 * question, `[data-key-layer]`) owns the keys: only its buttons answer. The day card is a soft layer: its keys win,
 * the rest still reach the screen under it.
 */

/** overlays outside the panel that run their own keys (story, guide, help, rule slides, release notes, sound...) */
export const OVERLAYS = '.st-root, .gd-root, .gd-help, .tut-backdrop, body > .modal, .vol-panel:not([hidden]), .fb-sheet, .rk-up, .rc-note, #demo:not([hidden]), #onboard, .ix:not(.out)';
/** a window inside the panel: only its marked buttons answer while it is open */
const LAYERS = '.modal, .concede-box, [data-key-layer]';
/** a layer whose keys win but which does not block the screen under it */
const SOFT_LAYERS = '.day-splash:not(.out)';
const TYPING = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const NATIVE = 'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"]';

/**
 * A key's name, the same on every keyboard layout: letters and digits come from the physical key (a Thai layout's
 * "พ" key is still R), Space is "Space", the rest are `KeyboardEvent.key` ("Enter", "Escape", "ArrowLeft").
 */
export function keyName(e: KeyboardEvent): string {
  const c = e.code ?? '';
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase();
  if (/^(Digit|Numpad)[0-9]$/.test(c)) return c.slice(-1);
  if (e.key === ' ' || c === 'Space') return 'Space';
  if (e.key === 'Enter' || c === 'NumpadEnter') return 'Enter';
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** true when the press should be ignored by every shortcut: a modifier, or the focus is in a text field */
export function typingOrModified(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  const t = e.target as Element | null;
  return !!t?.closest?.(TYPING);
}

const CAP: Record<string, string> = { Enter: '⏎', Space: 'Space', Escape: 'Esc', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
/** the key cap text for a key name */
export const capOf = (k: string) => CAP[k] ?? k.toUpperCase();

const keysOf = (el: Element, attr: string) => (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean);

/** on screen, enabled, and takes pointer input (a faded-out button with pointer-events: none does not count) */
function usable(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled || el.closest('[inert], [aria-hidden="true"], .out')) return false;
  if (!el.getClientRects().length) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && Number(cs.opacity) > 0.05;
}

let root: HTMLElement = document.body;
/** the key that acted, swallowed until it is let go */
let held = '';

function onKeyDown(e: KeyboardEvent) {
  const k = keyName(e);
  if (held && k === held) {
    // the press that already acted (held down, or its auto-repeat): nobody else gets it
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  if (e.defaultPrevented || typingOrModified(e) || document.querySelector(OVERLAYS)) return;
  const t = e.target as Element | null;
  const layer = [...root.querySelectorAll<HTMLElement>(LAYERS)].filter((l) => l.getClientRects().length).pop();
  // an open window (the concede question...) outranks the day card
  const soft = layer ? undefined : [...root.querySelectorAll<HTMLElement>(SOFT_LAYERS)].filter(usable).pop();
  const top = layer ?? soft;
  // a focused button is left to the browser only when nothing sits on top of it (else the window's keys answer);
  // that goes for the header's buttons too (settings, codex, help): Enter on one opens it, it is not the screen's Enter
  if ((k === 'Enter' || k === 'Space') && t?.closest?.(NATIVE) && (!top || top.contains(t))) {
    // the browser presses the focused button, once: a held key's repeats never press it (or the next screen) again
    if (e.repeat) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    held = k;
    return;
  }
  const marked = [...root.querySelectorAll<HTMLElement>('[data-key], [data-key-focus]')];
  const pick = (attr: string, inside: HTMLElement | null) =>
    marked.filter((el) => (!inside || inside.contains(el)) && keysOf(el, attr).includes(k) && usable(el)).pop();
  // the last match in page order wins (a window or a later panel sits on top)
  const scope = layer ?? null;
  const press = (soft && pick('data-key', soft)) || pick('data-key', scope);
  const focus = press ? null : pick('data-key-focus', scope);
  if (!press && !focus) {
    // under an open window, Enter / Space never reach a focused control beneath it
    if (layer && (k === 'Enter' || k === 'Space') && t && !layer.contains(t)) e.preventDefault();
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  held = k;
  if (focus) return focus.focus();
  if (e.repeat) return; // a held key never spends gold or starts a fight
  press!.click();
}

function onKeyUp(e: KeyboardEvent) {
  if (keyName(e) === held) held = '';
}

/** add the key caps to marked buttons that have none; focus a new `data-key-autofocus` button (keyboard devices) */
const KEYED = '[data-key], [data-key-focus], [data-key-cap]';
function decorate() {
  for (const el of root.querySelectorAll<HTMLElement>('[data-key]:not([data-kb]), [data-key-focus]:not([data-kb]), [data-key-cap]:not([data-kb])')) {
    el.dataset.kb = '1';
    if (el.querySelector(':scope > .kb-hint')) continue;
    const cap = el.dataset.keyCap ?? capOf(keysOf(el, 'data-key-focus')[0] ?? keysOf(el, 'data-key')[0] ?? '');
    if (!cap) continue;
    const kb = document.createElement('kbd');
    kb.className = 'kb-hint';
    // added by the page, not by the screen's HTML: the DOM patch (morph.ts) leaves it in place
    kb.dataset.deco = '1';
    kb.setAttribute('aria-hidden', 'true');
    kb.textContent = cap;
    el.appendChild(kb);
    if (el.hasAttribute('data-key-autofocus') && keyboardDevice() && !el.closest('.out')) {
      const a = document.activeElement;
      if (!a || a === document.body || !root.contains(a) || !a.closest(LAYERS)) el.focus({ preventScroll: true });
    }
  }
}

/** a mouse (or trackpad) that can hover: the keys and their caps are for this device */
export const keyboardDevice = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

let started = false;
/**
 * Start keyboard play for `panel` (the game's screens). Call before any other window key listener, so a key that
 * acts here is not seen by them as well.
 */
export function initHotkeys(panel: HTMLElement) {
  if (started) return;
  started = true;
  root = panel;
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => (held = ''));
  let queued = false;
  // the fight's HUD repaints its chips, HP text and feed many times a second: only added elements that carry (or
  // hold) a key need a look, so those repaints cost no scan of the whole panel
  const keyed = (n: Node) => n instanceof Element && (n.matches(KEYED) || !!n.querySelector(KEYED));
  new MutationObserver((recs) => {
    if (queued || !recs.some((r) => Array.prototype.some.call(r.addedNodes, keyed))) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      decorate();
    });
  }).observe(panel, { childList: true, subtree: true });
  decorate();
}
