/**
 * "Calm screen" (settings panel): the game scenes drop screen shake, flashes and particles, as they already do for
 * the operating system's reduce-motion setting. Saved per device. fx.ts reducedMotion() reads it, so every scene that
 * checks reducedMotion() follows it; calmCamera() covers the cameras of scenes that shake without asking (Tower).
 * The page's CSS animations still follow only the operating-system setting.
 */
import { L } from '../../shared/i18n';

const KEY = 'mochi.calm';
let on = false;
try {
  on = localStorage.getItem(KEY) === '1';
} catch {
  /* private mode */
}

export const isCalm = () => on;

const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
// the fight reads this for every particle every frame: keep the system setting in a variable (reading .matches each
// time goes into the browser's style code)
let osReduced = !!motionQuery?.matches;
motionQuery?.addEventListener?.('change', (e) => (osReduced = e.matches));
/** less motion: the operating-system setting or this one. Cheap enough to read every frame. */
export const reducedMotion = () => osReduced || on;
export function setCalm(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* private mode: this visit only */
  }
}

/** checkbox row for the 🎚 settings panel */
export const calmRowHTML = () =>
  `<label class="vol-mute calm-row"><input type="checkbox" data-calm ${on ? 'checked' : ''}> 🌙 ${L('ลดจอสั่นและแสงแฟลช', 'Less screen shake and flashing')}</label>`;
