/** The Arena battle's texts: what a win and a loss mean (the list on the left), and where its coins came from. */
import { L } from '../../shared/i18n';
import * as P from '../../sim/pick/run';
import { damageFor } from '../../sim/run';
import { esc } from '../ui/html';
import type { FightResult } from './game';
import * as T from './pickText';

/** What this battle is about: what a win and a loss do, and the run's traits and quests that wait for one of them. */
export function battleTerms(r: P.PickRun, foe: string): string {
  type Term = [when: 'win' | 'lose' | 'any', icon: string, text: string, gain: string, off?: boolean];
  const has = (id: P.TraitId) => P.has(r, id);
  const own = (f: P.Fx) => T.traitText(r.hero, { id: 'unique', n: P.UNIQUES[r.hero].indexOf(f) })[0];
  const harm = damageFor(r.round);
  const rows: Term[] = [
    ['win', '★', L('ชนะ', 'Win'), `+1 ★ +${P.winCoins(r) - (has('bounty') ? P.NUM.bounty : 0)} 🪙`],
    ['lose', '♥', L('แพ้', 'Lose'), `−${harm} ♥`],
  ];
  if (has('bounty')) rows.push(['win', T.ICON.bounty, T.offerText('bounty')[0], `+${P.NUM.bounty} 🪙`]);
  for (const d of r.deals) {
    if (P.isQuest(d.id)) {
      const win = d.id === 'hunt' || d.id === 'streak' || d.id === 'quick' || d.id === 'darkWin';
      rows.push([win ? 'win' : 'any', T.ICON[d.id], T.offerText(d.id, undefined, d.folk)[1], `+${P.QUEST_COINS[d.id]} 🪙`, !!d.folk && !P.FOLK[d.folk].includes(foe)]);
    } else if (d.id === 'safeNight') rows.push(['lose', T.ICON.safeNight, T.offerText('safeNight')[0], '0 ♥']);
    else if (d.id === 'invest' && d.left <= 1) rows.push(['any', T.ICON.invest, T.offerText('invest')[0], `+${P.NUM.invest} 🪙`]);
  }
  if (has('softFall')) rows.push(['lose', T.ICON.softFall, T.offerText('softFall')[0], '+1 ♥', harm <= 1]);
  if (P.fx(r, 'lossCoins')) rows.push(['lose', T.KIND_ICON.hero, own('lossCoins'), '+2 🪙']);
  if (P.fx(r, 'lossPick')) rows.push(['lose', T.KIND_ICON.hero, own('lossPick'), L('+1 แต้มสกิล', '+1 skill point')]);
  return `<ul class="hexf-terms">${rows.map(([when, icon, text, gain, off]) => `<li class="t-${when}${off ? ' off' : ''}"><i aria-hidden="true">${icon}</i><span>${esc(text)}</span><b>${gain}</b></li>`).join('')}</ul>`;
}

export interface CoinRow { icon: string; name: string; n: number }
/**
 * Every coin between the fight and the next round, by where it came from: together exactly what the run gained. A quest
 * that ran out has 0. `before` and `after`: the run around the fight.
 */
export function coinRows(before: P.PickRun, after: P.PickRun, f: FightResult): CoinRow[] {
  const quest = (q: NonNullable<FightResult['quests']>[number]): CoinRow => ({ icon: T.ICON[q.id], name: T.offerText(q.id, undefined, q.folk)[0], n: q.coins });
  const rows: CoinRow[] = [f.won ? { icon: '⚔️', name: L('ชนะไฟต์นี้', 'Won the fight'), n: P.COINS_WIN } : { icon: '⚔️', name: L('สู้จบไฟต์', 'Fought to the end'), n: P.COINS_LOSS }];
  if (f.won && P.has(before, 'bounty')) rows.push({ icon: T.ICON.bounty, name: T.offerText('bounty')[0], n: P.NUM.bounty });
  if (before.deals.some((d) => d.id === 'invest' && d.left <= 1)) rows.push({ icon: T.ICON.invest, name: T.offerText('invest')[0], n: P.NUM.invest });
  rows.push(...(f.quests ?? []).map(quest));
  // the next round pays too (not after the last fight)
  if (after.phase === 'pick') {
    const pay = P.income({ ...after, coins: before.coins + rows.reduce((n, r) => n + r.n, 0) });
    const own = after.lastLost && P.fx(after, 'lossCoins') ? 2 : 0;
    rows.push(...[
      { icon: '🌙', name: L('เริ่มรอบใหม่', 'New round'), n: pay.round },
      { icon: '⛏️', name: L('skill ทอง', 'Gold skills'), n: pay.gold },
      { icon: '🔗', name: 'Combo', n: pay.combo },
      { icon: T.KIND_ICON.perk, name: 'Trait', n: pay.trait + own },
    ].filter((r) => r.n));
  }
  return rows;
}
