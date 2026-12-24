// Egg names, pictures and the "eggs you got" block (the Hatchery, the arena run end and the Tower result use them).
// Egg types and their odds: src/sim/cosmetics.ts. Every type shares one egg picture, tinted by type.
import { L } from '../../../shared/i18n';
import { IMAGES } from '../../art/assets';
import type { EggKind } from '../../../sim/cosmetics';

export const eggName = (k: EggKind) =>
  k === 'tower' ? L('ไข่หอคอย', 'Tower egg') : k === 'boss' ? L('ไข่บอส', 'Boss egg') : L(`ไข่ชนะ ${k}`, `${k}-win egg`);
/** how long an egg takes in a machine: "15 min", "16 h" */
export const eggTime = (min: number) => (min < 60 ? L(`${min} นาที`, `${min} min`) : L(`${Math.ceil(min / 60)} ชม.`, `${Math.ceil(min / 60)} h`));
/** where an egg type comes from (the odds tabs and tooltips) */
export const eggFrom = (k: EggKind) =>
  k === 'tower'
    ? L('ดรอปจากมอนสเตอร์ในหอคอย', 'Dropped by Tower monsters')
    : k === 'boss'
      ? L('ดรอปจากบอสในหอคอย (F5/10/15/20)', 'Dropped by Tower bosses (F5/10/15/20)')
      : L(`ชนะ ${k} ครั้งในอารีน่า`, `Win ${k} fights in a run`);
/** the egg picture in its type's tint (`ready` = the cracking one) */
export const eggImg = (k: EggKind, cls = '', ready = false) =>
  `<img class="eggimg egg-k${k} ${cls}" data-item="egg:${k}" src="${ready ? IMAGES.eggCracking : IMAGES.egg}" alt="" aria-hidden="true">`;

/** "+2 eggs" with each egg's picture and name; `missed` = eggs that did not fit the full bag */
export function eggsGotHTML(kinds: EggKind[], missed = 0, cls = ''): string {
  if (!kinds.length && !missed) return '';
  const chips = kinds.map((k, i) => `<span class="egot-egg" style="--i:${i}">${eggImg(k)}<small>${eggName(k)}</small></span>`).join('');
  return `<div class="egot ${cls}"><b class="egot-n">${kinds.length ? L(`ได้ไข่ ${kinds.length} ฟอง!`, `+${kinds.length} egg${kinds.length > 1 ? 's' : ''}!`) : ''}</b>
    <div class="egot-row">${chips}</div>
    ${missed ? `<small class="egot-miss">${L(`ถุงไข่เต็ม: หาย ${missed} ฟอง · ฟักไข่เพื่อให้มีที่ว่าง`, `Egg bag full: ${missed} lost · hatch some to make room`)}</small>` : ''}
    ${kinds.length ? `<small class="muted">${L('ไปฟักได้ที่โรงฟักไข่ในเมือง', 'Hatch them at the Hatchery in town')}</small>` : ''}</div>`;
}
