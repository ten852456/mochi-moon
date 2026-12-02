// The looks the Dressing Room previews (2026-12-02, owner: wearing comes later). Each is made of parts and colours
// chibi.ts already draws, put over the hero's own look; the weapon, off-hand, ears, face and magic colour stay, so the
// hero still reads as itself. Nothing is owned, saved or worn: `from` only says where a look is planned to come from.
import type { Look, Pal } from './chibi';

export interface OutfitLook {
  id: string;
  th: string;
  en: string;
  /** planned source: work egg, a Tower boss floor, or something else */
  from: 'egg' | 'other' | number;
  outfit: string;
  /** replaces the headgear; left out = the hero keeps its own */
  headgear?: string;
  /** put on only where the hero's back is free or a cape (shells, thorns, halos are part of the hero) */
  cape?: true;
  fx?: string;
  pal: Partial<Pick<Pal, 'outfit' | 'trim' | 'metal'>>;
}
export const OUTFIT_LOOKS: OutfitLook[] = [
  { id: 'sakura', th: 'ชุดซากุระ', en: 'Sakura tunic', from: 'egg', outfit: 'tunic', headgear: 'beret', fx: 'sparkles', pal: { outfit: '#ff9dbb', trim: '#fff1f4' } },
  { id: 'cozy', th: 'ผ้าพันคอขนนุ่ม', en: 'Cozy scarf', from: 'egg', outfit: 'scarf', pal: { outfit: '#d9a06a', trim: '#fff1f4' } },
  { id: 'moonrobe', th: 'ชุดคลุมดาว', en: 'Starry robe', from: 'egg', outfit: 'robe', headgear: 'starcap', fx: 'sparkles', pal: { outfit: '#3f3a86', trim: '#ffd36e' } },
  { id: 'slime', th: 'ชุดสวนสไลม์', en: 'Slime Garden vest', from: 5, outfit: 'vest', headgear: 'leaf', pal: { outfit: '#5fb98f', trim: '#d8fff2' } },
  { id: 'cliff', th: 'เกราะหินผา', en: 'Cliffstone plate', from: 10, outfit: 'plate', headgear: 'horned', pal: { outfit: '#6d6a86', trim: '#c9b79a', metal: '#a7a3bd' } },
  { id: 'spirit', th: 'ชุดคลุมโคมวิญญาณ', en: 'Spirit Lantern robe', from: 15, outfit: 'robe', headgear: 'hood', fx: 'embers', pal: { outfit: '#2f6f86', trim: '#ffd36e' } },
  { id: 'summit', th: 'ผ้าคลุมยอดจันทร์', en: 'Moon Summit cape', from: 20, outfit: 'plate', cape: true, headgear: 'helmet', fx: 'frost', pal: { outfit: '#c8b6ff', trim: '#8fe8ff', metal: '#e8dcff' } },
  { id: 'gold', th: 'เกราะทองจันทร์', en: 'Golden moon plate', from: 'other', outfit: 'plate', cape: true, fx: 'shine', pal: { outfit: '#8a4fb8', trim: '#fff1d0', metal: '#ffd95e' } },
];

/** The hero's look in an outfit (no outfit: the look as it is). */
export function dress(look: Look, o: OutfitLook | undefined): Look {
  if (!o) return look;
  const back = o.cape && (look.parts.back === 'none' || look.parts.back === 'cape') ? 'cape' : look.parts.back;
  return { ...look, parts: { ...look.parts, outfit: o.outfit, headgear: o.headgear ?? look.parts.headgear, back, fx: o.fx ?? look.parts.fx }, pal: { ...look.pal, ...o.pal } };
}
