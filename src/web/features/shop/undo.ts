/**
 * Shop undo: a buy or a sell can be taken back for a few seconds ("ซื้อ X −4 · เลิกทำ").
 * Undo puts back the whole run state from just before the action (a JSON copy), so the price comes back in full and
 * the shop card / the sold skill return exactly as they were. Nothing in the sim changes: buying and selling roll no
 * dice, and the server only checks the build when a fight starts (src/server/game/validate.ts), so a state the
 * player could have had without the buy is always a valid state.
 * It only works while nothing else has happened since: the run must still be exactly the state the action left.
 * Chain mode: every action is queued for the on-chain program (runChain.ts) and leaves with the next chain
 * transaction (a roll or a fight). Until then the undo also takes the queued actions back (setUndoQueue); once they
 * are sent, the queue no longer matches and the undo is refused.
 */
import { L } from '../../../shared/i18n';
import type { RunState } from '../../../sim/run';
import { esc } from '../../ui/html';

export const UNDO_MS = 4000;

interface Snap {
  before: string;
  after: string;
  timer: number;
  /** when the undo runs out (performance.now()), or, while held, how long it still has */
  until: number;
  held: boolean;
  qBefore: number;
  qAfter: number;
}
let snap: Snap | null = null;

/** chain mode: the queue of unsent actions (its length, and a trim that only works while it is exactly `after`) */
interface UndoQueue {
  mark(): number;
  trim(n: number, after: number): boolean;
}
let uq: UndoQueue | null = null;
export const setUndoQueue = (q: UndoQueue | null) => { uq = q; };
/** the queue length when the last snapshot was taken, and when its action went through */
let qAtSnap = 0;
let $toast: HTMLElement | null = null;

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Copy of the run right before a buy / sell (call it before changing anything). */
export const snapshot = (r: RunState) => {
  qAtSnap = uq?.mark() ?? 0;
  return JSON.stringify(r);
};

/**
 * The action went through: show the toast with an undo button for UNDO_MS. `text` is the toast line,
 * `onUndo` runs when the player presses เลิกทำ (ui.ts calls takeUndo on its current run, swaps it in, re-renders).
 */
export function offerUndo(before: string, r: RunState, text: string, onUndo: () => void) {
  dropUndo();
  const s: Snap = { before, after: JSON.stringify(r), timer: 0, until: performance.now() + UNDO_MS, held: false, qBefore: qAtSnap, qAfter: uq?.mark() ?? 0 };
  snap = s;
  if (!$toast) {
    $toast = document.createElement('div');
    $toast.className = 'undo-toast';
    $toast.setAttribute('role', 'status');
    $toast.setAttribute('aria-live', 'polite');
    document.body.appendChild($toast);
  }
  const el = $toast;
  el.innerHTML = `<span class="ut-t">${esc(text)}</span><button type="button" class="ut-undo" data-sfx="none">${L('เลิกทำ', 'Undo')}</button><i class="ut-bar" aria-hidden="true"></i>`;
  el.style.setProperty('--undo-ms', `${UNDO_MS}ms`);
  el.classList.remove('on', 'out');
  void el.offsetWidth;
  el.classList.add('on');
  el.querySelector('.ut-undo')!.addEventListener('click', onUndo);
  s.timer = window.setTimeout(() => dropUndo(), UNDO_MS);
}

/**
 * Hold the undo while something covers the shop (a skill tree opened right after a buy): the toast steps aside and
 * its time stops, then it comes back with the seconds it had left.
 */
export function holdUndo(hold: boolean) {
  const s = snap;
  if (!s || s.held === hold) return;
  s.held = hold;
  $toast?.classList.toggle('held', hold);
  if (hold) {
    clearTimeout(s.timer);
    s.until = Math.max(0, s.until - performance.now());
  } else {
    s.timer = window.setTimeout(() => dropUndo(), s.until);
    s.until += performance.now();
  }
}

/** The run as it was before the last buy / sell, if `r` is still exactly what that action left (else null). */
export function takeUndo(r: RunState): RunState | null {
  const s = snap;
  if (!s || JSON.stringify(r) !== s.after || (uq && !uq.trim(s.qBefore, s.qAfter))) {
    dropUndo();
    return null;
  }
  dropUndo();
  return JSON.parse(s.before) as RunState;
}

/** After a render: once the run is no longer what the buy / sell left (another action), the undo is gone. */
export function checkUndo(r: RunState | null) {
  if (snap && (!r || JSON.stringify(r) !== snap.after)) dropUndo();
}

/** Forget the undo (another action, a fight, a new day) and hide the toast. */
export function dropUndo() {
  if (snap) clearTimeout(snap.timer);
  snap = null;
  hideToast();
}

function hideToast() {
  const el = $toast;
  if (!el) return;
  el.classList.remove('held');
  if (!el.classList.contains('on')) return;
  el.classList.add('out');
  el.classList.remove('on');
  setTimeout(() => el.classList.remove('out'), reduced() ? 0 : 260);
}
