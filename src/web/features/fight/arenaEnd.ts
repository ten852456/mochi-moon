/** The end of an Arena battle: a box under the Victory banner with the hearts left, the wins so far and the coins. */
import { L } from '../../../shared/i18n';
import type { CoinRow } from '../../pick/terms';
import { esc } from '../../ui/html';

export interface EndPop {
  result: 'w' | 'l' | 'd';
  hp: number; lost: number; maxHp: number;
  wins: number; target: number;
  coins: CoinRow[];
  /** the button's text */
  next: string;
}

export function endPopHTML(o: EndPop): string {
  const pct = (n: number) => `${((100 * n) / o.maxHp).toFixed(1)}%`;
  const total = o.coins.reduce((n, c) => n + c.n, 0);
  const stars = Array.from({ length: o.target }, (_, i) => `<i class="${i < o.wins ? 'on' : ''}${o.result === 'w' && i === o.wins - 1 ? ' new' : ''}">★</i>`).join('');
  return `<div class="hexf-pop ${o.result}" role="dialog" aria-label="${esc(L('ผลการสู้', 'Battle result'))}">
    <div class="run">
      <p class="hp"><span>♥ <b>${o.hp}</b>/${o.maxHp}</span>${o.lost ? `<em>−${o.lost}</em>` : ''}</p>
      <div class="bar"><i style="width:${pct(o.hp)}"></i>${o.lost ? `<i class="lost" style="width:${pct(o.lost)}"></i>` : ''}</div>
      <p class="wins"><span>${L('ชนะ', 'Wins')} <b>${o.wins}</b>/${o.target}</span><span class="stars" aria-hidden="true">${stars}</span></p>
    </div>
    <ul>${o.coins.map((c) => `<li${c.n ? '' : ' class="no"'}><i aria-hidden="true">${c.icon}</i><span>${esc(c.name)}</span><b>${c.n ? `+${c.n}` : '✕'}</b></li>`).join('')}<li class="sum"><i aria-hidden="true">🪙</i><span>${L('รวม', 'Total')}</span><b>+${total}</b></li></ul>
    <button class="primary" data-a="hexNext" data-key="Enter">${esc(o.next)} ▶</button>
  </div>`;
}
