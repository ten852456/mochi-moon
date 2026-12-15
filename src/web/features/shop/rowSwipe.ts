/**
 * Phones held upright, the skill list (owner 2026-12-15): slide a row to the left to sell it. A short slide leaves its
 * "Sell +n" button showing (tap it; a tap anywhere else closes it), a long one sells at once. Up and down stays a
 * scroll (the row is touch-action: pan-y); its left edge (⠿ and the picture) drags it to a new place (drag.ts); a tap
 * opens the skill tree and its ⓘ the description (ui.ts).
 */
import { L } from '../../../shared/i18n';

export interface SwipeHooks {
  /** true where rows slide (a phone held upright, in the shop) */
  on(): boolean;
  /** a slide began (hide the tooltip) */
  onStart(): void;
  onSell(i: number, at: DOMRect | null): void;
}

const DECIDE_PX = 8;
/** a slide this far stays open on its Sell button */
const OPEN_PX = 56;
/** the open row stops here */
const OPEN_AT = 104;
/** a slide this far sells (or 55% of the row, whichever is longer) */
const SELL_PX = 170;

let open: { row: HTMLElement; pad: HTMLElement } | null = null;

const sellAt = (row: HTMLElement) => Math.max(SELL_PX, row.offsetWidth * 0.55);

function swallowClick() {
  const stop = (c: Event) => {
    c.stopPropagation();
    c.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 60);
}

function closeOpen(anim = true) {
  if (!open) return;
  const { row, pad } = open;
  open = null;
  row.style.transition = anim ? 'transform 0.18s ease-out' : '';
  row.style.transform = '';
  setTimeout(
    () => {
      pad.remove();
      row.style.transition = '';
      row.classList.remove('swiped');
    },
    anim ? 200 : 0,
  );
}

/** the Sell button behind the row, in the list */
function makePad(row: HTMLElement) {
  const pad = document.createElement('div');
  pad.className = 'swipe-sell';
  pad.style.top = `${row.offsetTop}px`;
  pad.style.height = `${row.offsetHeight}px`;
  pad.style.width = `${OPEN_AT}px`;
  pad.innerHTML = `<button class="swipe-sell-b" data-a="sell" data-i="${row.dataset.i}"><i class="coin-ico" aria-hidden="true"></i><b>${L('ขาย', 'Sell')} +${row.dataset.sell ?? ''}</b></button>`;
  row.parentElement!.appendChild(pad);
  row.classList.add('swiped');
  return pad;
}

export function initRowSwipe(root: HTMLElement, hooks: SwipeHooks) {
  root.addEventListener('pointerdown', (ev) => {
    const t = ev.target as HTMLElement;
    // an open row closes on any press but its own Sell button (a press on a row then only closes it)
    if (open && !t.closest('.swipe-sell')) {
      const onRow = !!t.closest('.skillrow');
      closeOpen();
      if (onRow) {
        swallowClick();
        return;
      }
    }
    if (ev.pointerType !== 'touch' || ev.button !== 0 || !hooks.on()) return;
    const row = t.closest<HTMLElement>('.sv-drawer .skillrow[data-i]');
    if (!row || t.closest('button, a, [data-drag]')) return;
    const pid = ev.pointerId;
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    let mode: 0 | 1 = 0;
    let pad: HTMLElement | null = null;
    let dx = 0;
    let far = 0;
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      const mx = e.clientX - x0;
      const my = e.clientY - y0;
      if (!mode) {
        if (Math.abs(mx) < DECIDE_PX && Math.abs(my) < DECIDE_PX) return;
        // up / down (or to the right): a scroll, not a slide
        if (mx >= 0 || Math.abs(mx) <= Math.abs(my)) return finish();
        mode = 1;
        hooks.onStart();
        far = sellAt(row);
        pad = makePad(row);
        row.style.transition = 'none';
      }
      dx = Math.min(0, mx);
      row.style.transform = `translate3d(${dx}px, 0, 0)`;
      pad!.style.width = `${Math.max(OPEN_AT, -dx)}px`;
      const go = -dx >= far;
      if (go !== pad!.classList.contains('go')) {
        pad!.classList.toggle('go', go);
        if (go) navigator.vibrate?.(12);
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      finish();
      if (!mode || !pad) return;
      swallowClick();
      row.style.transition = 'transform 0.18s ease-out';
      if (e.type !== 'pointercancel' && -dx >= far) {
        // far enough: it sells (the row slides out, then the shop renders without it)
        row.style.transform = 'translate3d(-110%, 0, 0)';
        const at = pad.getBoundingClientRect();
        setTimeout(() => hooks.onSell(Number(row.dataset.i), at), 160);
        return;
      }
      if (e.type !== 'pointercancel' && -dx >= OPEN_PX) {
        row.style.transform = `translate3d(${-OPEN_AT}px, 0, 0)`;
        pad.style.transition = 'width 0.18s ease-out';
        pad.style.width = `${OPEN_AT}px`;
        open = { row, pad };
        return;
      }
      open = { row, pad };
      closeOpen();
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

/** a re-render drops the open row (its elements are gone) */
export function forgetOpenRow() {
  open = null;
}
