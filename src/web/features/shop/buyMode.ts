/**
 * How a shop card is bought: one tap (default) or the old press-and-hold (a setting for players who buy by mistake).
 * Saved in localStorage; the 🎚 settings panel has the checkbox (soundPanel.ts), ui.ts reads holdToBuy().
 */
import { L } from '../../../shared/i18n';

const KEY = 'mochi.holdBuy';
let hold = read();
const subs: (() => void)[] = [];

function read() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export const holdToBuy = () => hold;
export function setHoldToBuy(on: boolean) {
  hold = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* private mode: this visit only */
  }
  subs.forEach((f) => f());
}
export const onBuyMode = (f: () => void) => subs.push(f);

/** checkbox row for the 🎚 settings panel */
export const holdRowHTML = () =>
  `<div class="info-set"><div class="info-set-h">${L('ร้านค้า', 'Shop')}</div>
    <label class="vol-mute"><input type="checkbox" data-holdbuy ${hold ? 'checked' : ''}> ${L('กดค้างเพื่อซื้อ', 'Hold to buy')}</label>
    <div class="info-set-note">${L('ปิด: แตะการ์ดครั้งเดียว = ซื้อ (มีปุ่มเลิกทำ 4 วิ) · เปิด: ต้องกดค้างจนเต็มถึงจะซื้อ', 'Off: one tap on a card buys it (with a 4 s undo) · On: hold the card until it fills to buy')}</div></div>`;
