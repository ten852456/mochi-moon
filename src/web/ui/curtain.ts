/**
 * The change between getting ready and the battle (the Arena): two gates close over everything, the page behind them
 * is swapped, and they open again. With reduced motion the page is swapped at once.
 */
import { reducedMotion } from './calm';
import { esc } from './html';
import './curtain.css';

/** the gates' times (ms), the same as in curtain.css: closing with a short stop, then opening */
const SHUT = 430;
const OPEN = 380;
let on = false;
/** the gates are moving: no key or button may start something now */
export const curtainOn = () => on;

export function curtain(swap: () => void, icon: string, text = '') {
  if (on) return;
  if (reducedMotion()) return swap();
  on = true;
  const el = document.createElement('div');
  el.className = 'curt';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<i class="gate l"></i><i class="gate r"></i><div class="seal"><b>${icon}</b>${text ? `<span>${esc(text)}</span>` : ''}</div>`;
  document.body.append(el);
  setTimeout(() => {
    try {
      swap();
    } finally {
      // the new page is laid out first, so the gates open without a stutter
      setTimeout(() => {
        el.classList.add('open');
        on = false;
        setTimeout(() => el.remove(), OPEN);
      }, 50);
    }
  }, SHUT);
}
