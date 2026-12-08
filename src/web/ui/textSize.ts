/**
 * "Large text" (settings panel): html.big-text raises the small print (skill pills, tags, notes, tooltips,
 * fight summary, log) to a readable size without changing the one-screen layout. Saved per device.
 * The canvas text follows it too (sceneText.ts): the scenes ask for their font sizes there and hear `onBigText`.
 * Asked for by the retiree persona in the Nov 2026 playtests (11–13px text was unreadable for him).
 */
import { L } from '../../shared/i18n';
import './textsize.css';

const KEY = 'mochi.bigText';
let on = false;
try {
  on = localStorage.getItem(KEY) === '1';
} catch {
  /* private mode */
}

function apply() {
  document.documentElement.classList.toggle('big-text', on);
}
apply();

export const isBigText = () => on;
const heard: (() => void)[] = [];
/** Called when the setting changes (the scenes redraw their text at the new size). */
export function onBigText(fn: () => void) {
  heard.push(fn);
}
export function setBigText(v: boolean) {
  if (v === on) return;
  on = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* private mode: this visit only */
  }
  apply();
  for (const fn of heard) fn();
}

/** checkbox row for the 🎚 settings panel */
export const bigTextRowHTML = () =>
  `<label class="vol-mute big-text-row"><input type="checkbox" data-bigtext ${on ? 'checked' : ''}> 🔍 ${L('ตัวหนังสือใหญ่', 'Large text')}</label>`;
