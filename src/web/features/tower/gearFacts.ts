// Words of Tower equipment (docs/design/TOWER_GEAR.md): every number comes from src/sim/towerGear.ts and
// src/shared/gear.ts. No DOM, so tests/item-check.ts can read all of it in both languages.
import { GEAR_RUNS, REPAIR_ORE, SCRAP_PARTS, type GearItem } from '../../../shared/gear';
import { L } from '../../../shared/i18n';
import { ONE } from '../../../sim/fixed';
import { CHARM_FX, GEAR_BASE, specialValue, type CharmKind, type GearPiece, type GearSlot, type GearSpecial, type GearTier } from '../../../sim/towerGear';
import type { Arm } from '../../art/chibi';

export const pctOf = (ppm: number) => +((ppm * 100) / ONE).toFixed(1);
export const SLOT_WORD: Record<GearSlot, () => string> = {
  weapon: () => L('อาวุธ', 'Weapon'),
  armour: () => L('ชุดเกราะ', 'Armour'),
  charm: () => L('เครื่องราง', 'Charm'),
};
export const TIER_COL: Record<GearTier, string> = { 1: '#b8c1cf', 2: '#9ccbff', 3: '#ffd572' };

/** what each hero's weapon is (the chibi's own weapon): a worn weapon core takes this look and name */
const WEAPON: Record<string, [string, string]> = {
  knight: ['ดาบ', 'Sword'], thornguard: ['กระบอง', 'Club'], assassin: ['มีดคู่', 'Daggers'], duelist: ['เรเปียร์', 'Rapier'], berserker: ['ขวาน', 'Axe'],
  pyro: ['ไม้เท้าไฟ', 'Flame Staff'], witch: ['คทาน้ำแข็ง', 'Ice Wand'], luckycat: ['เหรียญโคบัง', 'Koban'], sage: ['ไม้เท้าน้ำเต้า', 'Gourd Staff'], chrono: ['นาฬิกาทราย', 'Hourglass'],
};
const TIER_NAME: Record<GearTier, [string, string]> = { 1: ['ฝึก', 'Training'], 2: ['จันทร์', 'Moon'], 3: ['รุ่งสาง', 'Dawn'] };
const CHARM_NAME: Record<CharmKind, [string, string]> = { bar: ['จี้ทุบ', 'Crush Charm'], ration: ['จี้เสบียง', 'Ration Charm'] };

type Piece = Pick<GearItem, 'slot' | 'tier' | 'special' | 'charm' | 'on'>;
export function gearName(g: Piece): string {
  if (g.slot === 'armour') return L('แผ่นจันทร์', 'Moon Plate');
  if (g.slot === 'charm') return g.charm ? L(CHARM_NAME[g.charm][0], CHARM_NAME[g.charm][1]) : SLOT_WORD.charm();
  const w = g.on ? WEAPON[g.on] : undefined;
  return w ? L(`${w[0]}${TIER_NAME[g.tier][0]}`, `${TIER_NAME[g.tier][1]} ${w[1]}`) : L('แกนอาวุธ', 'Weapon Core');
}
/** "Attack +24%" */
export function baseFx(g: Pick<Piece, 'slot' | 'tier' | 'charm'>): string {
  if (g.slot === 'weapon') return L(`พลังโจมตี +${pctOf(GEAR_BASE[g.tier])}%`, `Attack +${pctOf(GEAR_BASE[g.tier])}%`);
  if (g.slot === 'armour') return L(`พลังชีวิต +${pctOf(GEAR_BASE[g.tier])}%`, `HP +${pctOf(GEAR_BASE[g.tier])}%`);
  if (g.charm === 'ration') return L(`ข้าวปั้นฟื้นมากขึ้น ${pctOf(CHARM_FX.ration[g.tier])}%`, `Rations heal ${pctOf(CHARM_FX.ration[g.tier])}% more`);
  return L(`เติมแถบเสียหลักไวขึ้น ${pctOf(CHARM_FX.bar[g.tier])}%`, `Fills the stagger bar ${pctOf(CHARM_FX.bar[g.tier])}% faster`);
}
export const SPECIAL_WORD: Record<GearSpecial, () => string> = {
  boss: () => L('แรงกับบอส', 'Damage to bosses'),
  stagger: () => L('แรงกับตัวที่เสียหลัก', 'Damage to staggered monsters'),
  normal: () => L('แรงกับตัวธรรมดา', 'Damage to normal monsters'),
  front: () => L('เจ็บน้อยตอนยืนหน้า', 'Less damage in front'),
  low: () => L('เจ็บน้อยตอนเลือดต่ำ', 'Less damage under half HP'),
};
export const SPECIAL_COL: Record<GearSpecial, string> = { boss: '#ff8a8a', stagger: '#c4a3ff', normal: '#7be08f', front: '#9ccbff', low: '#ff9bbd' };
/** how a worn weapon shows on the hero: the tier's ornament and the special's glow (none without a weapon) */
export const armOf = (w: Pick<GearPiece, 'tier' | 'special'> | undefined): Arm | undefined =>
  w ? { tier: w.tier, ...(w.special ? { glow: SPECIAL_COL[w.special.id], step: w.special.step } : {}) } : undefined;
export const specialFx = (s: { id: GearSpecial; step: number }, tier: GearTier) => {
  const v = pctOf(specialValue(s.id, tier, s.step));
  return s.id === 'front' || s.id === 'low' ? `${SPECIAL_WORD[s.id]()} −${v}%` : `${SPECIAL_WORD[s.id]()} +${v}%`;
};
export const leftText = (left: number) => (left > 0 ? L(`เหลือ ${left}/${GEAR_RUNS} รัน`, `${left}/${GEAR_RUNS} climbs left`) : L('พัง', 'Broken'));
/** "10/10", for a small cell */
export const leftShort = (left: number) => (left > 0 ? `${left}/${GEAR_RUNS}` : L('พัง', 'Broken'));
export const repairText = (tier: GearTier) => L(`ซ่อม · ${REPAIR_ORE[tier]} แร่`, `Repair · ${REPAIR_ORE[tier]} ore`);
export const scrapText = (g: Pick<Piece, 'slot' | 'tier'>) => L(`แยก · ได้วัตถุดิบ ${SCRAP_PARTS[g.tier]}`, `Take apart · ${SCRAP_PARTS[g.tier]} part${SCRAP_PARTS[g.tier] > 1 ? 's' : ''}`);
