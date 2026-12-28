// What a skill does, as icons and short words: the Hex screen's cards and the hero details in town use the same picture.
import { L } from '../../shared/i18n';
import type * as P from '../../sim/pick/run';
import { esc } from '../ui/html';
import * as T from './pickText';

const FLAME_PATH = 'M12 1.5c.6 4-5.5 6.3-5.5 12.5a6.5 6.5 0 0 0 13 0c0-3-1.4-4.8-2.5-6-.2 1.7-.9 2.6-1.9 3 .5-3.5-.6-7.3-3.1-9.5z';
const DROP_PATH = 'M12 2c3.5 4.8 6.5 8.3 6.5 12.3a6.5 6.5 0 0 1-13 0c0-4 3-7.5 6.5-12.3z';
/** the sword of each kind of damage: plain steel, or in the element's colour with its flame or drop */
const swordHTML = (kind: 'dmg' | 'burn' | 'poison') => `<svg class="sw" viewBox="0 0 24 24" aria-hidden="true"><path class="bl" d="M21.5 2.5l-1.2 5.5L10.5 17.8 6.2 13.5 16 3.7z"/><path class="gr" d="M4.3 12.2l7.5 7.5M7.5 16.5l-4.3 4.3"/>${kind === 'dmg' ? '' : `<g transform="translate(11.5 10.5) scale(.56)"><path class="em" d="${kind === 'burn' ? FLAME_PATH : DROP_PATH}"/></g>`}</svg>`;
const factIcon = (kind: T.FactKind) => (kind === 'def' ? '🛡️' : kind === 'util' ? '✨' : swordHTML(kind));
/** numbers stand out in a fact, and its keywords are underlined */
const bigNum = (s: string) => esc(s.replace(T.KEYWORD, '\u0001$1\u0002')).replace(/(?:×|\+|−)?\d[\d.–]*(?:%|\/s|s\b|\/วิ)?/g, '<strong>$&</strong>').replaceAll('\u0001', '<span class="kw">').replaceAll('\u0002', '</span>');
/** what a skill's keywords mean, one line each */
export const kwHTML = (k: Pick<P.Placed, 'id' | 'kind' | 'v'>) => {
  const list = k.kind === 'skill' ? T.keywords(k) : [];
  return list.length ? `<span class="kws">${list.map(([name, mean]) => `<span><b>${esc(name)}</b> ${esc(mean)}</span>`).join('')}</span>` : '';
};
/** how often a skill works: a clock and the seconds */
export const everyHTML = (k: Pick<P.Placed, 'id' | 'v'>) => `<span class="fact every" title="${esc(T.everyText(k))}"><i role="img" aria-label="${L('ใช้ทุก', 'Every')}">⏱️</i><span class="v"><strong>${T.everySecs(k)}${L(' วิ', 's')}</strong></span></span>`;
/**
 * What a skill does: Damage, Defense, Utility, then how often. An icon in front of each group and all words in one column
 * behind it (the icon's name is for screen readers). A card shows how often beside its type. `line` = one running text for small places. A passive has one rule and stays a sentence.
 */
export function factsHTML(k: Pick<P.Placed, 'id' | 'kind' | 'v'>, line: boolean | 'card' = false) {
  if (k.kind === 'passive') return esc(T.passiveText(k.id));
  const row = (cls: string, icon: string, name: string, list: string[]) => `<span class="fact ${cls}"><i role="img" aria-label="${esc(name)}" title="${esc(name)}">${icon}</i><span class="v">${list.map((x) => `<span>${bigNum(x)}</span>`).join('')}</span></span>`;
  return `<span class="facts${line === true ? ' line' : ''}">${T.facts(k).map(({ kind, list }) => row(kind, factIcon(kind), T.FACTS[kind](), list)).join('')}${line === 'card' ? '' : everyHTML(k)}</span>`;
}
