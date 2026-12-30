/** The words of the pick screen (Thai / English), in the easier vocabulary of the survey plan. */
import { L } from '../../shared/i18n';
import { CLEANSE_MAX, cdTicks } from '../../sim/combat';
import { LINE_NAME, SKILLS, nodeOf, type Effect } from '../../sim/skills';
import type { Line } from '../../sim/types';
import { cdSecs } from '../ui/skillText';
import { STATUS, type StatusId } from '../features/fight/statusInfo';
import * as P from '../../sim/pick/run';
import { COINS_ROUND, COINS_SKIP, COMBO_DMG, COST, FIRE_CHANCE, FRIEND, PASSIVES, SAVE_MAX, SAVE_STEP, NUM, SPECIAL_CHANCE, TIER, UNIQUES, cleanCost, comboOf, lineOf, typeChance, type Rune, type RuneId, type Err, type Fx, type GiftId, type PickRun, type Placed, type Trait, type TraitId, type Kind, type Folk, type Deal, type MarketOffer } from '../../sim/pick/run';

export const typeName = (l: Line | 'none') => LINE_NAME[l];
export const nameOf = (k: Pick<Placed, 'id' | 'kind' | 'v'>) => (k.kind === 'passive' ? L(...P.passiveOf(k.id).name) : nodeOf(k).name);

// ---------------- what a skill does, in three groups: easier to scan than one long sentence ----------------
/** damage has one kind per sword: a hit, Burn and Poison (both every second, through shields) */
export type FactKind = 'dmg' | 'burn' | 'poison' | 'def' | 'util';
/** the icons' names, in the order the groups are shown */
export const FACTS: Record<FactKind, () => string> = {
  dmg: () => L('ดาเมจ', 'Damage'),
  burn: () => L('ดาเมจไฟ', 'Burn damage'),
  poison: () => L('ดาเมจพิษ', 'Poison damage'),
  def: () => L('ป้องกัน', 'Defense'),
  util: () => L('ช่วยเสริม', 'Utility'),
};
const n2 = (x: number) => String(+x.toFixed(2));
const pc = (x: number) => `${Math.round(x * 100)}%`;
const dot = (dps: number, secs: number, stacks = 1) => L(`${n2(dps)}/วิ (${n2(secs)} วิ)`, `${n2(dps)}/s (${n2(secs)}s)`) + (stacks > 1 ? ` ×${stacks}` : '');

/** One keyword in a text: its short name with the skill's own number, and what it means. The screen underlines the name (KEYWORD finds it) */
const kw = (th: string, en: string, thMean: string, enMean: string) => `{{${L(th, en)}|${L(thMean, enMean)}}}`;
export const KEYWORD = /\{\{([^|]*)\|([^}]*)\}\}/g;
/** a number that grows with the fight's seconds or the build's level */
const grows = (e: { perSec?: number; perWorth?: number }) => [
  e.perSec ? kw(`ยิ่งนาน ${n2(e.perSec)}`, `Growing ${n2(e.perSec)}`, `+${n2(e.perSec)} ทุกวินาทีของไฟต์`, `+${n2(e.perSec)} for every second of the fight`) : '',
  e.perWorth ? kw(`ยิ่งรวย ${n2(e.perWorth)}`, `Rich ${n2(e.perWorth)}`, `+${n2(e.perWorth)} ต่อระดับ build`, `+${n2(e.perWorth)} for each build level`) : '',
];
const words = (...list: (string | number | undefined)[]) => list.filter(Boolean).join(' ');

function factsOf(e: Effect): [FactKind, string][] {
  switch (e.k) {
    case 'hit': {
      // what a Burn or Poison left behind adds stands on its own line, with that sword; it is still one hit
      const boom = !!(e.burnPct || e.poisonPct), n = e.n ? n2(e.n) : '';
      const pierce = !e.pierce ? '' : e.pierce >= 1
        ? kw('ดาเมจจริง', 'True', boom && n ? `ไม่สนโล่ รวมถึง ${n} แรกด้วย` : 'ไม่สนโล่', boom && n ? `Ignores shields, and so does the ${n}` : 'Ignores shields')
        : kw(`เจาะ ${pc(e.pierce)}`, `Pierce ${pc(e.pierce)}`, `${pc(e.pierce)} ของการตีไม่สนโล่`, `${pc(e.pierce)} of the hit ignores shields`);
      const out: [FactKind, string][] = [['dmg', words(
        n, (e.times ?? 1) > 1 ? `×${e.times}` : '',
        e.ifSlowed ? kw('ไล่ล่า', 'Chase', 'ตีเฉพาะตอนศัตรูช้าอยู่', 'Only hits while the enemy is slowed') : '',
        e.shieldPct ? kw(`กระแทก ${pc(e.shieldPct)}`, `Bash ${pc(e.shieldPct)}`, `บวก ${pc(e.shieldPct)} ของโล่คุณ แล้วเสียโล่ไปส่วนหนึ่ง`, `Adds ${pc(e.shieldPct)} of your shield, and uses up part of it`) : '',
        e.thornsX ? kw(`หนามพุ่ง ${n2(e.thornsX)}`, `Spike ${n2(e.thornsX)}`, `บวก ${n2(e.thornsX)} × ค่าสะท้อนของคุณ`, `Adds ${n2(e.thornsX)} × your Reflect`) : '',
        e.perBurn ? kw(`เชื้อไฟ ${n2(e.perBurn)}`, `Fuel ${n2(e.perBurn)}`, `+${n2(e.perBurn)} ต่อไฟ 1 กองบนศัตรู`, `+${n2(e.perBurn)} for each Burn on the enemy`) : '',
        e.perDodge ? kw(`สวน ${n2(e.perDodge)}`, `Counter ${n2(e.perDodge)}`, `+${n2(e.perDodge)} ต่อแต้มหลบที่คุณมี`, `+${n2(e.perDodge)} for each Dodge you have`) : '',
        e.perRemoved ? kw(`เอาคืน ${n2(e.perRemoved)}`, `Payback ${n2(e.perRemoved)}`, `+${n2(e.perRemoved)} ต่อผลที่ skill นี้เพิ่งลบ`, `+${n2(e.perRemoved)} for each effect this skill just removed`) : '',
        ...grows(e), boom ? '' : pierce,
        e.exec ? kw(`ประหาร ×${n2(e.exec[1])}`, `Execute ×${n2(e.exec[1])}`, `แรง ×${n2(e.exec[1])} ถ้าเลือดศัตรูต่ำกว่า ${pc(e.exec[0])}`, `×${n2(e.exec[1])} if the enemy is under ${pc(e.exec[0])} HP`) : '',
        e.frozen ? kw(`ทุบน้ำแข็ง ×${n2(e.frozen)}`, `Icebreak ×${n2(e.frozen)}`, `แรง ×${n2(e.frozen)} ถ้าศัตรูถูกแช่แข็ง`, `×${n2(e.frozen)} if the enemy is frozen`) : '',
        e.noShield ? kw(`เปิดช่อง ×${n2(e.noShield)}`, `Expose ×${n2(e.noShield)}`, `แรง ×${n2(e.noShield)} ถ้าศัตรูไม่มีโล่`, `×${n2(e.noShield)} if the enemy has no shield`) : '',
        e.sure ? kw('ไม่พลาด', 'Sure Hit', 'ศัตรูหลบไม่ได้', 'Can’t be dodged') : '',
        e.leech ? kw(`ดูดเลือด ${pc(e.leech)}`, `Lifesteal ${pc(e.leech)}`, `ฟื้นเลือด ${pc(e.leech)} ของดาเมจที่ทำได้`, `Heals you for ${pc(e.leech)} of the damage`) : '')]];
      // the number stays with its word when the line breaks
      if (e.burnPct) out.push(['burn', words(pierce, kw(`ระเบิดไฟ\u00a0${pc(e.burnPct)}`, `Burn Explode\u00a0${pc(e.burnPct)}`, `บวก ${pc(e.burnPct)} ของดาเมจไฟที่ยังเหลือบนศัตรู`, `Adds ${pc(e.burnPct)} of the Burn damage still left on the enemy`))]);
      if (e.poisonPct) out.push(['poison', words(e.burnPct ? '' : pierce, kw(`ระเบิดพิษ\u00a0${pc(e.poisonPct)}`, `Poison Explode\u00a0${pc(e.poisonPct)}`, `บวก ${pc(e.poisonPct)} ของดาเมจพิษที่ยังเหลือบนศัตรู`, `Adds ${pc(e.poisonPct)} of the Poison damage still left on the enemy`))]);
      if (e.burn) out.push(['burn', dot(e.burn[0], e.burn[1])]);
      if (e.poison) out.push(['poison', dot(e.poison[0], e.poison[1])]);
      return out;
    }
    case 'burn': return [['burn', words(dot(e.dps, e.secs, e.stacks), e.growthHalf ? kw('โหมแรง', 'Stoked', 'แรงขึ้นครึ่งหนึ่งของพลังคุณ', 'Grows by half of your Power') : '')]];
    case 'poison': return [['poison', dot(e.dps, e.secs, e.stacks)]];
    case 'grow': return [['dmg', kw(`พลัง +${n2(e.n)}`, `Power +${n2(e.n)}`, `ทุกการตีแรงขึ้น ${n2(e.n)} จนจบไฟต์`, `All your hits deal +${n2(e.n)} for the whole fight`)]];
    case 'charge': return [['dmg', (e.hits ?? 1) > 1 ? kw(`ชาร์จ ×${n2(e.mult)}`, `Charge ×${n2(e.mult)}`, `การตีหนัก ${e.hits} ครั้งถัดไปแรง ×${n2(e.mult)}`, `Your next ${e.hits} big hits deal ×${n2(e.mult)}`) : kw(`ชาร์จ ×${n2(e.mult)}`, `Charge ×${n2(e.mult)}`, `การตีหนักครั้งถัดไปแรง ×${n2(e.mult)}`, `Your next big hit deals ×${n2(e.mult)}`)]];
    case 'shield': return [['def', words(L('โล่', 'Shield'), e.n ? n2(e.n) : '', ...grows(e))]];
    case 'heal': return [['def', words(L('ฟื้น', 'Heal'), e.n ? n2(e.n) : '', ...grows(e))]];
    case 'leech': return [['def', kw(`ดูดเลือดครั้งหน้า ${pc(e.pct)}`, `Next Lifesteal ${pc(e.pct)}`, `การตีครั้งถัดไปฟื้นเลือด ${pc(e.pct)} ของดาเมจ`, `Your next hit heals you for ${pc(e.pct)} of its damage`)]];
    case 'dodge': return [['def', kw(`หลบ ${e.n}`, `Dodge ${e.n}`, `หลบการตี ${e.n} ครั้งถัดไป แต่ยังโดนนิดหน่อย`, `Dodges the next ${e.n > 1 ? `${e.n} hits` : 'hit'}; a small part still lands`)]];
    case 'thorns': return [
      ['def', kw(`สะท้อน ${n2(e.n)}`, `Reflect ${n2(e.n)}`, `โดนตีแล้วสะท้อน ${n2(e.n)}${e.perm ? ' จนจบไฟต์' : ''} และศัตรูฟื้นเลือดน้อยลง${e.heal !== undefined ? 'อีก' : ''}`, `Hits on you deal ${n2(e.n)} back${e.perm ? ' until the fight ends' : ''}, and the enemy heals ${e.heal !== undefined ? 'even ' : ''}less`)]];
    case 'steadfast': return [['def', kw('ใจเหล็ก', 'Steady', `แช่แข็ง ช้า และถ่วงเวลา มีผลกับคุณน้อยลง${e.keep !== undefined && e.keep < 0.4 ? 'มาก' : ''}${e.ignoreFreeze ? ' และกันแช่แข็ง 1 ครั้ง' : ''}`, `Freeze, Slow and Delay are ${e.keep !== undefined && e.keep < 0.4 ? 'much ' : ''}weaker on you${e.ignoreFreeze ? ', and 1 Freeze is blocked' : ''}`)]];
    case 'cleanse': {
      const n = e.n >= 99 ? `${CLEANSE_MAX}` : e.lineAll ? `${e.n}–${CLEANSE_MAX}` : `${e.n}`;
      if (e.dot) return [['def', kw(`ล้าง ${n}`, `Wash ${n}`, `ลบไฟหรือพิษบนตัวคุณ ${n} กอง`, `Removes ${n} Burn or Poison from you`)]];
      return [['def', e.n >= 99 ? kw('ล้างหมด', 'Cleanse all', 'ลบผลร้ายบนตัวคุณ', 'Removes the bad effects on you') : kw(`ชำระ ${n}`, `Cleanse ${n}`, `ลบไฟหรือพิษบนตัวคุณ ${n} กอง และลบช้า แช่แข็ง แผลลึก`, `Removes ${n} Burn or Poison from you, and Slow, Freeze and Wound`)]];
    }
    case 'freeze': return [['util', kw(`แช่แข็ง ${n2(e.secs)} วิ`, `Freeze ${n2(e.secs)}s`, `skill ของศัตรูหยุดเดิน ${n2(e.secs)} วิ`, `Enemy skills stop for ${n2(e.secs)}s`)]];
    case 'slow': return [['util', kw(`ช้า ${pc(e.pct)}`, `Slow ${pc(e.pct)}`, `skill ของศัตรูช้าลง ${pc(e.pct)} นาน ${n2(e.secs)} วิ`, `Enemy skills are ${pc(e.pct)} slower for ${n2(e.secs)}s`)]];
    case 'delay': return [['util', kw(`ถ่วง ${n2(e.secs)} วิ`, `Delay ${n2(e.secs)}s`, `skill ของศัตรูถอยหลัง ${n2(e.secs)} วิ`, `Pushes enemy skills back ${n2(e.secs)}s`)]];
    case 'haste': return [['util', kw(`เร่ง ${pc(e.pct)}`, `Haste ${pc(e.pct)}`, `skill ของคุณไวขึ้น ${pc(e.pct)} นาน ${n2(e.secs)} วิ`, `Your skills are ${pc(e.pct)} faster for ${n2(e.secs)}s`)]];
    case 'wound': return [['util', kw(`แผลลึก ${pc(e.pct)}`, `Wound ${pc(e.pct)}`, `ศัตรูฟื้นเลือดน้อยลง ${pc(e.pct)} นาน ${n2(e.secs)} วิ`, `The enemy heals ${pc(e.pct)} less for ${n2(e.secs)}s`)]];
    case 'accel': return [['util', kw(`ยิ่งไว ${pc(e.pct)}`, `Speed Up ${pc(e.pct)}`, `skill นี้ไวขึ้น ${pc(e.pct)} ทุกครั้งที่ใช้`, `This skill gets ${pc(e.pct)} faster every use`)]];
    case 'dispel': {
      const n = e.n >= 99 ? L('หมด', 'all') : `${e.n}`, cut = pc(e.shield ?? 0.2);
      return [['util', kw(`${e.steal ? 'ขโมย' : 'สลาย'} ${n}`, `${e.steal ? 'Steal' : 'Dispel'} ${n}`,
        `ลบบัฟศัตรู ${n === 'หมด' ? 'ทั้งหมด' : `${n} ขั้น`} และทลายโล่ ${cut}${e.steal ? ' พลังที่ลบได้เป็นของคุณ' : ''}`,
        `Removes ${n === 'all' ? 'all enemy buffs' : `${n} of each enemy buff`} and ${cut} of its shield${e.steal ? '; you keep the Power it takes' : ''}`)]];
    }
  }
}
/** a skill's effects by group, in a fixed order; a group with nothing in it is left out */
export function facts(k: Pick<Placed, 'id' | 'v'>): { kind: FactKind; list: string[] }[] {
  const node = nodeOf(k);
  // its own hit comes first: that is the number to compare
  const all = [...node.fx.filter((e) => e.k === 'hit'), ...node.fx.filter((e) => e.k !== 'hit')].flatMap(factsOf);
  // the Arena's "above + below": on the hexagons it is the one skill its Combo links to
  if (node.engine) all.unshift(['util', kw(`สั่งยิง ${pc(node.engine.power)}`, `Trigger ${pc(node.engine.power)}`, `ใช้ skill ที่เชื่อมอยู่ด้วยพลัง ${pc(node.engine.power)}`, `Fires the linked skill at ${pc(node.engine.power)} power`)]);
  return (Object.keys(FACTS) as FactKind[]).map((kind) => ({ kind, list: all.filter((x) => x[0] === kind).map((x) => x[1]) })).filter((x) => x.list.length);
}
/** what each keyword of a skill means, in the order the card shows them; a burning or poisoned sword is explained too */
export function keywords(k: Pick<Placed, 'id' | 'v'>): [string, string][] {
  const out = new Map<string, string>();
  for (const { kind, list } of facts(k)) {
    const dots = list.some((x) => !x.startsWith('{{')); // Burn or Poison it puts on the enemy, not only what it adds up
    if (kind === 'burn' && dots) out.set(L('ไฟ', 'Burn'), L('ดาเมจทุกวินาที ไม่สนโล่และหลบไม่ได้', 'Damage every second. Ignores shields and Dodge'));
    if (kind === 'poison' && dots) out.set(L('พิษ', 'Poison'), L('ดาเมจทุกวินาที ไม่สนโล่และหลบไม่ได้ ศัตรูฟื้นเลือดน้อยลง', 'Damage every second. Ignores shields and Dodge, and the enemy heals less'));
    for (const x of list) for (const [, name, mean] of x.matchAll(KEYWORD)) out.set(name, mean);
  }
  return [...out];
}
/** how often it works, in seconds */
export const everySecs = (k: Pick<Placed, 'id' | 'v'>) => cdSecs(cdTicks(k));
export const everyText = (k: Pick<Placed, 'id' | 'v'>) => L(`ทุก ${everySecs(k)} วิ`, `Every ${everySecs(k)}s`);
/** a passive skill has one rule, so it keeps its sentence */
export const passiveText = (id: string) => cap(L(...P.passiveOf(id).desc()).replace(/💰 ?/gu, ''));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** what a Combo gives when it is on */
export const comboGain = (id: string): string =>
  ({
    dmg: L(`+${COMBO_DMG} ดาเมจ`, `+${COMBO_DMG} damage`),
    power: L('แรง +15%', '+15% power'),
    haste: L('ไว +20%', '+20% speed'),
    fire: L('สั่งให้ทำงาน', 'Trigger'),
  })[comboOf(id).e];
/** how to turn it on, in words: the meaning of the short "Combo (type)" */
export function comboMean(id: string): string {
  const { want } = comboOf(id);
  return want === 'any' ? L('วางติดกับ skill ใดก็ได้', 'Place it next to any skill') : L(`วางติดกับ skill ${typeName(want)}`, `Place it next to a ${typeName(want)} skill`);
}

/** a rune: Combos that draw its shape on the board */
export const runeName = (id: RuneId): string =>
  ({ spear: L('หอก', 'Spear'), bolt: L('สายฟ้า', 'Bolt'), crescent: L('จันทร์เสี้ยว', 'Crescent'), star: L('ดาว', 'Star'), fullmoon: L('จันทร์เต็มดวง', 'Full Moon') })[id];
export const runeGain = ({ gain, n }: Rune): string =>
  ({ power: L(`แรง +${n}%`, `+${n}% power`), haste: L(`คูลดาวน์ -${n}%`, `-${n}% cooldown`), hp: L(`เลือดสูงสุด +${n}%`, `+${n}% max HP`), leech: L(`ดูดเลือด ${n}%`, `${n}% lifesteal`) })[gain];
export const runeRule = () => L('ต่อ Combo ให้เป็นรูปรูน หมุนหรือกลับด้านก็ได้', 'Draw a shape with Combos. Any direction works');

export const specialText = (s: Placed['special']) =>
  s === 'corrupted'
    ? L('แรงขึ้น 40% แต่ทำร้ายคุณเล็กน้อยทุกครั้งที่ทำงาน', '40% stronger, but hurts you a little each time it works')
    : L('ได้เลเวลสูงขึ้น 1 แต่เปิด Combo ไม่ได้เลย', 'One level higher, but it can never make a Combo');
export const specialName = (s: Placed['special']) => (s === 'corrupted' ? L('แปดเปื้อน', 'Corrupted') : L('ต้องสาป', 'Cursed'));

/** a gift or a general trait: [name, what it does] */
export const folkName = (f: Folk) => ({ mage: L('นักเวท', 'mage'), fighter: L('นักสู้', 'fighter'), trickster: L('จอมเล่ห์', 'trickster') })[f];
export function offerText(id: GiftId | TraitId, line?: Line, folk?: Folk): [string, string] {
  const t = line ? typeName(line) : '';
  switch (id) {
    case 'blind': return [L('สุ่มห้าใบ', 'Blind Five'), L('รับ skill คว่ำหน้า 5 ใบ ช่องเต็มแล้วเลือกเองว่าจะทิ้งใบไหน', 'Take 5 skills face down. When the board is full, you choose what to discard')];
    case 'randomSkill': return [L('skill สุ่ม', 'Random skill'), L('รับ skill สุ่ม 1 ใบ ไม่เสียแต้มสกิล', 'Get 1 random skill without a skill point')];
    case 'more': return [L(`${t}มาบ่อยขึ้น`, `More ${t}`), L(`skill ${t}โผล่บ่อยขึ้น`, `${t} skills appear more often`)];
    case 'corrupted': return [L('ประตูมืด', 'Dark door'), L('เริ่มมี skill แปดเปื้อน', 'Corrupted skills can appear')];
    case 'cursed': return [L('ของต้องสาป', 'Cursed goods'), L('เริ่มมี skill ต้องสาป', 'Cursed skills can appear')];
    case 'shuffle': return [L('มือไว', 'Quick hands'), L('สับ skill ใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the 3 skills once each round')];
    case 'tier2': return [L('ปลดล็อกขั้น 2', 'Unlock Tier 2'), L('passive skill ขั้น 2 เริ่มโผล่มาให้เลือก', 'Tier 2 passive skills can appear')];
    case 'tier3': return [L('ปลดล็อกขั้น 3', 'Unlock Tier 3'), L('passive skill ขั้น 3 เริ่มโผล่มาให้เลือก', 'Tier 3 passive skills can appear')];
    case 'upMore': return [L('ครูฝึก', 'Trainer'), L('อัปเกรดมาบ่อยขึ้น', 'Upgrades appear more often')];
    case 'wide': return [L('ตาไว', 'Sharp eyes'), L('แต้มสกิลแรกของรอบเห็น skill 4 ใบ', 'The first skill point of a round shows 4 skills')];
    case 'darkPay': return [L('ค่าปิดปาก', 'Hush money'), L(`เลือก skill แปดเปื้อนหรือต้องสาป ได้ ${NUM.darkPay} เหรียญ`, `Take a corrupted or cursed skill: +${NUM.darkPay} coins`)];
    case 'packBlood': return [L('วิชาเลือด', 'Blood arts'), L('ปลดล็อก passive skill ใหม่ 3 แบบ ยิ่งเจ็บยิ่งแรง', 'Unlocks 3 new passive skills that turn lost HP into power')];
    case 'packStar': return [L('วิชาดาว', 'Star arts'), L('ปลดล็อก passive skill ใหม่ 3 แบบ เก่งขึ้นจาก Combo', 'Unlocks 3 new passive skills that grow with your Combos')];
    case 'sale': return [L('ลูกค้าคนโปรด', 'Favourite customer'), L(`ทุกอย่างในตลาดลด ${NUM.sale}%`, `Everything in the market is ${NUM.sale}% off`)];
    case 'saleDrop': return [L('คนเก็บของเก่า', 'Scrap dealer'), L(`การทิ้ง skill ลด ${NUM.saleDrop}%`, `Discards are ${NUM.saleDrop}% off`)];
    case 'firstHalf': return [L('ประเดิมร้าน', 'Early bird'), L(`ซื้อชิ้นแรกของทุกรอบลด ${NUM.firstHalf}%`, `The first thing you buy each round is ${NUM.firstHalf}% off`)];
    case 'bounty': return [L('ค่าหัว', 'Bounty'), L(`ชนะแล้วได้เพิ่ม ${NUM.bounty} เหรียญ`, `Win a fight: +${NUM.bounty} more coins`)];
    case 'bloodPay': return [L('จ่ายด้วยเลือด', 'Blood price'), L(`เหรียญขาดได้ไม่เกิน ${NUM.bloodPay} ต่อรอบ จ่ายด้วยเลือดแทน`, `Short of coins? Pay up to ${NUM.bloodPay} a round with HP instead`)];
    case 'bloodPick': return [L('แลกเลือด', 'Blood for a skill'), L(`รอบละครั้ง เสียเลือด ${NUM.bloodPick} แลกแต้มสกิล 1 แต้ม`, `Once a round: lose ${NUM.bloodPick} HP to get 1 skill point`)];
    case 'lastStand': return [L('หลังชนฝา', 'Last stand'), L(`เลือดเหลือ ${NUM.lastStand} หรือน้อยกว่า ได้แต้มสกิลเพิ่ม 1 ทุกรอบ`, `At ${NUM.lastStand} HP or less, +1 skill point each round`)];
    case 'softFall': return [L('ล้มเบาๆ', 'Soft landing'), L('แพ้แล้วเสียเลือดน้อยลง 1 (อย่างน้อย 1)', 'A lost fight costs 1 HP less (at least 1)')];
    case 'heartSale': return [L('ขายหัวใจ', 'Sell your heart'), L(`เสียเลือด ${NUM.heartLoss} ตอนนี้ ได้ ${NUM.heartCoins} เหรียญ`, `Lose ${NUM.heartLoss} HP now, get ${NUM.heartCoins} coins`)];
    case 'potion': return [L('ยาแดง', 'Red potion'), L(`ฟื้นเลือด ${NUM.potion} ทันที`, `Get ${NUM.potion} HP back now`)];
    case 'wage': return [L('ค่าขนม', 'Pocket money'), L(`ได้เพิ่ม ${NUM.wage} เหรียญทุกรอบ`, `+${NUM.wage} coins every round`)];
    case 'goldVein': return [L('สายแร่ทอง', 'Gold vein'), L('skill ทองให้เหรียญ 2 เท่าทุกรอบ', 'Your Gold skills earn double coins each round')];
    case 'comboPay': return [L('โบนัสลูกโซ่', 'Chain bonus'), L('Combo ให้เหรียญ 2 เท่าทุกรอบ', 'Your Combos earn double coins each round')];
    case 'invest': return [L('ลงทุน', 'Investment'), L(`อีก ${NUM.rounds} ไฟต์ ได้คืน ${NUM.invest} เหรียญ`, `Pays back ${NUM.invest} coins after ${NUM.rounds} fights`)];
    case 'saver': return [L('นักออม', 'Big saver'), L(`เข้าสู้โดยมีเหรียญเหลือ ${NUM.saver}`, `Start a fight with ${NUM.saver} coins left`)];
    case 'freeDrop': return [L('วันล้างบ้าน', 'Clear-out'), L('สุ่มทิ้ง skill ฟรี กี่ครั้งก็ได้', 'Random discards are free, as many as you like')];
    case 'halfOff': return [L('วันลดราคา', 'Sale days'), L(`ทุกอย่างในตลาดลด ${NUM.halfOff}%`, `Everything in the market is ${NUM.halfOff}% off`)];
    case 'extraPick': return [L('มือที่สี่', 'Extra point'), L('ได้แต้มสกิลเพิ่ม 1 ต่อรอบ', '+1 skill point each round')];
    case 'reshuffle': return [L('ไพ่สำรอง', 'Spare deck'), L(`สับ skill ใหม่ฟรี ${NUM.reshuffle} ครั้งต่อรอบ`, `${NUM.reshuffle} free shuffles each round`)];
    case 'safeNight': return [L('ตาข่ายกันตก', 'Safety net'), L('แพ้ครั้งแรกไม่เสียเลือด', 'Your first lost fight costs no HP')];
    case 'hunt': return [L(`ล่า${folk ? folkName(folk) : ''}`, `Hunt a ${folk ? folkName(folk) : ''}`), L(`ชนะ${folk ? folkName(folk) : ''} 1 ครั้ง`, `Beat a ${folk ? folkName(folk) : ''}`)];
    case 'streak': return [L('ชนะรวด', 'Winning streak'), L(`ชนะ ${NUM.rounds} ไฟต์ติดกัน`, `Win ${NUM.rounds} fights in a row`)];
    case 'quick': return [L('จบไว', 'Fast work'), L(`ชนะภายใน ${NUM.quickSecs} วินาที`, `Win in under ${NUM.quickSecs} seconds`)];
    case 'combos': return [L('นักเชื่อม', 'Link master'), L(`สู้โดยมี Combo ติด ${NUM.combos} อัน`, `Fight with ${NUM.combos} Combos on`)];
    case 'colors': return [L('นักสะสมสี', 'Colour collector'), L(`สู้โดยมี skill ${NUM.colors} ประเภท`, `Fight with skills of ${NUM.colors} types`)];
    case 'darkWin': return [L('พลังมืด', 'Dark power'), L('ชนะโดยมี skill แปดเปื้อนหรือต้องสาป', 'Win with a corrupted or cursed skill on your board')];
    case 'skillSale': return [L('รับซื้อ skill', 'Sell a skill'), L('เลือก skill 1 ใบมาแลกเหรียญ เลเวลสูงได้มาก', 'Trade a skill you choose for coins. Higher levels pay more')];
    case 'pickSale': return [L('ขายแต้มสกิล', 'Sell a point'), L(`แต้มสกิล 1 แต้มแลก ${NUM.pickCoins} เหรียญ`, `1 skill point for ${NUM.pickCoins} coins`)];
    case 'skillPick': return [L('แลกของเก่า', 'Old for new'), L(`skill สุ่ม 1 ใบแลกแต้มสกิล ${NUM.skillPicks} แต้ม`, `A random skill for ${NUM.skillPicks} skill points`)];
    case 'heartLevel': return [L('ฝึกหนัก', 'Hard training'), L(`เสียเลือด ${NUM.levelLoss} skill สุ่ม 1 ใบขึ้นเลเวล`, `Lose ${NUM.levelLoss} HP, a random skill goes up a level`)];
  }
}

/** the five kinds of goods, and the hero's own: colour in pick.css (.k-…), sign, and when they work */
export type Tag = Kind | 'hero';
export const KIND_ICON: Record<Tag, string> = { hero: '👑', luck: '🎲', perk: '🎒', timed: '⏳', quest: '📜', trade: '🤝' };
export const kindName = (k: Tag) => ({ hero: L('ประจำตัว', 'Hero'), luck: L('โชค', 'Luck'), perk: L('ติดตัว', 'Perk'), timed: L('2 รอบ', '2 rounds'), quest: L('ภารกิจ', 'Quest'), trade: L('แลก', 'Trade') })[k];
export const kindOf = (t: Pick<Trait, 'id'>): Tag => (t.id === 'unique' ? 'hero' : P.TRAITS[t.id].kind);
const whenText = (k: Kind) => ({
  luck: L('เริ่มรอบหน้า จนจบเกม', 'Starts next round, lasts all game'), perk: L('เริ่มทันที จนจบเกม', 'Starts now, lasts all game'), timed: L('รอบนี้และรอบหน้า', 'This round and the next'),
  quest: L(`ภายใน ${NUM.rounds} ไฟต์ถัดไป`, `In your next ${NUM.rounds} fights`), trade: L('ทันที', 'At once'),
})[k];
export const ICON: Record<TraitId, string> = {
  more: '🃏', shuffle: '🔀', upMore: '🎓', wide: '👁️', corrupted: '🚪', cursed: '🕯️', tier2: '🥈', tier3: '🥇', packBlood: '🩸', packStar: '🌠',
  sale: '🏷️', saleDrop: '♻️', firstHalf: '🐓', bounty: '💰', wage: '🍬', goldVein: '⛏️', comboPay: '⛓️', invest: '🌱', saver: '🐷', darkPay: '🤫', bloodPay: '💉', bloodPick: '🫀', lastStand: '🧱', softFall: '🪶',
  freeDrop: '🧹', halfOff: '🎪', extraPick: '🖐️', reshuffle: '🎴', safeNight: '🕸️', hunt: '🎯', streak: '🔥', quick: '⚡', combos: '🔗', colors: '🌈', darkWin: '🌑',
  heartSale: '💔', potion: '🧪', skillSale: '⚖️', pickSale: '🎟️', skillPick: '🔄', heartLevel: '🏋️',
};
const n1 = (n: number, th: string, one: string, many = `${one}s`) => L(`${n} ${th}`, `${n} ${n === 1 ? one : many}`);
const coins = (n: number) => n1(n, 'เหรียญ', 'coin');
/** "3 skill points": what a round gives to spend on skills (`picks` in the rules) */
export const picks = (n: number) => L(`แต้มสกิล ${n} แต้ม`, `${n} skill ${n === 1 ? 'point' : 'points'}`);
/** skill points stay in their round; Sage Turtle can take some along */
export const lostPoints = (s: PickRun) => Math.max(0, s.picks - (P.fx(s, 'carry') ? P.CARRY_MAX : 0));
export const pointRule = (s: PickRun) =>
  P.fx(s, 'carry') ? L(`เก็บแต้มไปรอบหน้าได้แค่ ${P.CARRY_MAX}`, `Only ${P.CARRY_MAX} unused point moves to next round`) : L('แต้มที่เหลือเก็บไปรอบหน้าไม่ได้นะ', 'Unused points are lost next round!');
/** what a trade takes instead of coins, short, for its price tag ('' = it costs coins) */
export const payText = (id: TraitId) =>
  id === 'heartSale' ? `♥${NUM.heartLoss}` : id === 'heartLevel' ? `♥${NUM.levelLoss}` : id === 'skillSale' || id === 'skillPick' ? L('1 skill', '1 skill') : id === 'pickSale' ? L('1 แต้ม', '1 point') : '';
/** everything that buying this takes away and gives, with what is left after it */
export interface Terms { lose: string[]; get: string[]; when: string }
/** coins (and the HP that stands in for them) for a price */
export function costLines(r: PickRun, cost: number): string[] {
  if (!cost) return [];
  const hp = P.bloodFor(r, cost);
  if (hp < 0) return [L(`${coins(cost)} (มี ${r.coins})`, `${coins(cost)} (you have ${r.coins})`)];
  return [...(cost > hp ? [`${coins(cost - hp)} (${r.coins} → ${r.coins - cost + hp})`] : []), ...(hp ? [`${hp} HP (${r.hp} → ${r.hp - hp})`] : [])];
}
const place = (r: PickRun) => L(`ช่อง trait 1 ช่อง (ว่าง ${P.MAX_TRAITS - r.traits.length} → ${Math.max(0, P.MAX_TRAITS - r.traits.length - 1)})`, `1 trait place (${P.MAX_TRAITS - r.traits.length} → ${Math.max(0, P.MAX_TRAITS - r.traits.length - 1)} free)`);
export function termsOf(r: PickRun, o: MarketOffer | 'unique'): Terms {
  if (o === 'unique') {
    const n = P.ownOnSale(r);
    return { lose: [...costLines(r, P.price(r, P.UNIQUE_COST[n])), place(r)], get: [uniqueText(r.hero, n)[1], L(`ท่าไม้ตาย ${n + 1}/3`, `Ultimate ${n + 1}/3`)], when: whenText(P.isLate(r.hero, n) ? 'luck' : 'perk') };
  }
  const { kind } = P.TRAITS[o.id];
  const lose = costLines(r, P.price(r, o.cost));
  const hp = (n: number) => `${n} HP (${r.hp} → ${Math.max(0, r.hp - n)})`;
  const text = offerText(o.id, o.line, o.folk)[1];
  let get = [text];
  if (kind === 'luck' || kind === 'perk') lose.push(place(r));
  if (P.isQuest(o.id)) get = [`${coins(P.QUEST_COINS[o.id])} · ${text}`];
  switch (o.id) {
    case 'heartSale': lose.push(hp(NUM.heartLoss)); get = [`${coins(NUM.heartCoins)} (${r.coins} → ${r.coins + NUM.heartCoins})`]; break;
    case 'heartLevel': lose.push(hp(NUM.levelLoss)); get = [L('skill สุ่ม 1 ใบ +1 เลเวล', '+1 level for a random skill')]; break;
    case 'skillSale': lose.push(L('skill 1 ใบที่คุณเลือก', '1 skill you choose')); get = [L('Lv1 5 · Lv2 7 · Lv3 9 เหรียญ', 'Lv1 5, Lv2 7, Lv3 9 coins')]; break;
    case 'skillPick': lose.push(L('skill สุ่ม 1 ใบบนกระดาน', '1 random skill from your board')); get = [`${picks(NUM.skillPicks)} (${r.picks} → ${r.picks + NUM.skillPicks})`]; break;
    case 'pickSale': lose.push(`${picks(1)} (${r.picks} → ${Math.max(0, r.picks - 1)})`); get = [`${coins(NUM.pickCoins)} (${r.coins} → ${r.coins + NUM.pickCoins})`]; break;
    case 'invest': return { lose, get, when: L(`หลัง ${NUM.rounds} ไฟต์`, `After ${NUM.rounds} fights`) };
    case 'potion': get = [`${NUM.potion} HP (${r.hp} → ${Math.min(P.MAX_HP, r.hp + NUM.potion)})`]; break;
  }
  return { lose, get, when: whenText(kind) };
}
/** where the next round's coins come from: [what, coins] */
export function incomeLines(r: PickRun): [string, number][] {
  const p = P.income(r);
  const { gold, combos, max } = P.EARN;
  return [
    [L('ทุกรอบ', 'Every round'), p.round],
    [L(`skill ทอง (ใบละ ${gold} นับได้ ${max} ใบ)`, `Gold skills (${gold} each, up to ${max})`), p.gold],
    [L(`Combo ที่ติด (ทุก ${combos} อันได้ 1 ไม่เกิน ${max})`, `Combos that are on (1 for every ${combos}, up to ${max})`), p.combo],
    ...(p.trait ? [[L('trait ของคุณ', 'Your traits'), p.trait] as [string, number]] : []),
  ];
}
/** a running quest or 2-round deal: how far it is */
export function dealLeft(r: PickRun, d: Deal): string {
  const quest = P.isQuest(d.id);
  const left = quest ? (d.left === 1 ? L('ไฟต์สุดท้าย', 'Last fight') : L(`อีก ${d.left} ไฟต์`, `${d.left} fights left`)) : d.left === 1 ? L('รอบสุดท้าย', 'Last round') : L(`อีก ${d.left} รอบ`, `${d.left} rounds left`);
  const at = d.id === 'streak' ? `${d.n ?? 0}/${NUM.rounds}` : d.id === 'combos' ? `${Math.min(NUM.combos, P.links(r).length)}/${NUM.combos}` : d.id === 'colors' ? `${Math.min(NUM.colors, P.colorsOf(r))}/${NUM.colors}` : d.id === 'saver' ? `${Math.min(NUM.saver, r.coins)}/${NUM.saver}` : '';
  return at ? `${at} · ${left}` : left;
}
export const dealText = (d: Deal): [string, string] => {
  const [a, b] = offerText(d.id, undefined, d.folk);
  return [a, P.isQuest(d.id) ? `${b} → ${coins(P.QUEST_COINS[d.id])}` : b];
};

/** [Thai name, English name, Thai, English] of each hero's three; what they do is UNIQUES in the rules */
const UNIQUE: Record<string, [string, string, string, string][]> = {
  pyro: [
    ['เชื้อไฟ', 'Tinder', 'skill เผาโผล่บ่อยขึ้นมาก', 'Burn skills appear much more often'],
    ['ไฟต้องห้าม', 'Forbidden fire', 'skill เผามาแบบแปดเปื้อนได้', 'Burn skills can come corrupted'],
    ['เถ้าถ่าน', 'Ashes', 'ทิ้ง skill เผา 1 ใบฟรีทุกรอบ', 'Discard 1 Burn skill for free each round'],
  ],
  luckycat: [
    ['กวักทรัพย์', 'Beckoning paw', 'ได้ +1 เหรียญทุกรอบ', '+1 coin each round'],
    ['ลูกค้าประจำ', 'Regular customer', 'ทิ้งแบบสุ่มถูกลง 1', 'A random discard costs 1 less'],
    ['ของหลังร้าน', 'Back room', 'ซื้อของชิ้นแรกของรอบถูกลง 1', 'The first thing you buy each round costs 1 less'],
  ],
  assassin: [
    ['ลับคม', 'Sharpen', 'แต้มสกิลแรกของรอบมีอัปเกรดให้เลือกเสมอ', 'The first skill point of a round always shows an upgrade'],
    ['ตัดทิ้ง', 'Clean cut', 'เลือกทิ้งถูกลง 2', 'A chosen discard costs 2 less'],
    ['ไร้ร่องรอย', 'No trace', 'เลือกทิ้งฟรี 1 ใบทุกรอบ', '1 free chosen discard each round'],
  ],
  duelist: [
    ['ก้าวเบา', 'Light step', 'skill หลบโผล่บ่อยขึ้นมาก', 'Dodge skills appear much more often'],
    ['พลิกข้อมือ', 'Quick wrist', 'สับ skill ใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the skills once each round'],
    ['ดาบคู่', 'Twin blades', 'ทุก 3 รอบ แต้มสกิลแรกหยิบได้ 2 จาก 3 ใบ', 'Every 3rd round, your first skill point takes 2 of the 3 skills'],
  ],
  knight: [
    ['ตราโล่', 'Crest', 'skill โล่โผล่บ่อยขึ้นมาก', 'Shield skills appear much more often'],
    ['เกียรติของอัศวิน', 'Knight’s word', 'ซื้อของชิ้นแรกของรอบถูกลง 1', 'The first thing you buy each round costs 1 less'],
    ['คำปฏิญาณ', 'Oath', 'ล้าง skill แปดเปื้อนหรือต้องสาปฟรี 1 ใบทุกรอบ', 'Clean 1 corrupted or cursed skill for free each round'],
  ],
  berserker: [
    ['ค่าเลือด', 'Blood money', 'แพ้แล้วได้ +2 เหรียญในรอบถัดไป', 'After a loss, +2 coins'],
    ['เดือดดาล', 'Rage', 'เริ่มมี skill แปดเปื้อน', 'Corrupted skills can appear'],
    ['ไม่ยอมล้ม', 'Unbroken', 'แพ้แล้วได้แต้มสกิลเพิ่ม 1 ในรอบถัดไป', 'After a loss, +1 skill point'],
  ],
  thornguard: [
    ['รากพิษ', 'Toxic root', 'skill พิษโผล่บ่อยขึ้นมาก', 'Poison skills appear much more often'],
    ['สวนต้องสาป', 'Cursed garden', 'เริ่มมี skill ต้องสาป', 'Cursed skills can appear'],
    ['หนามพันธะ', 'Binding thorns', 'skill ต้องสาปของคุณเปิด Combo ได้', 'Your cursed skills can make a Combo'],
  ],
  witch: [
    ['แช่เก็บ', 'Cold storage', 'เก็บ skill ไว้ 1 ใบสำหรับแต้มสกิลถัดไป', 'Keep 1 skill for your next skill point'],
    ['น้ำแข็งพันปี', 'Permafrost', 'skill ที่เก็บไว้อยู่ข้ามไปรอบหน้าได้', 'The kept skill can wait for the next round'],
    ['ผลึกสมบูรณ์', 'Perfect crystal', 'skill ใหม่ที่เก็บไว้มาพร้อมเลเวลสูงขึ้น 1', 'A new skill you kept arrives one level higher'],
  ],
  chrono: [
    ['ลมเปลี่ยนทิศ', 'Change of wind', 'สับ skill ใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the skills once each round'],
    ['ลมหวน', 'Second gust', 'สับได้เพิ่มอีก 1 ครั้งทุกรอบ', 'One more shuffle each round'],
    ['ลมกว้าง', 'Wide gust', 'หลังสับ เห็น skill 4 ใบ', 'After a shuffle, see 4 skills'],
  ],
  sage: [
    ['ออมทรัพย์', 'Savings', `เก็บเหรียญครบทุก ${SAVE_STEP} ได้ +1 ตอนเริ่มรอบ (ไม่เกิน ${SAVE_MAX})`, `+1 coin per ${SAVE_STEP} saved when a round starts (up to ${SAVE_MAX})`],
    ['ใจเย็น', 'Patience', 'ข้ามแต้มสกิลได้เพิ่ม 1 เหรียญ', 'A skipped skill point gives 1 more coin'],
    ['ไม่รีบ', 'No hurry', 'แต้มสกิลที่เหลือ 1 แต้มย้ายไปรอบหน้า', '1 unused skill point moves to the next round'],
  ],
};
export const uniqueText = (hero: string, n: number): [string, string] => [L(UNIQUE[hero][n][0], UNIQUE[hero][n][1]), L(UNIQUE[hero][n][2], UNIQUE[hero][n][3])];
const fxOf = (r: PickRun, t: Trait): Fx | null => (t.id === 'unique' ? UNIQUES[r.hero][t.n!] : null);
export const traitText = (hero: string, t: Trait) => (t.id === 'unique' ? uniqueText(hero, t.n!) : offerText(t.id, t.line));

/** how much of a trait is left: some are used up and come back every round, the rest just work */
export function traitLeft(r: PickRun, t: Trait): string {
  if (t.from !== undefined && r.round < t.from) return L('เริ่มรอบหน้า', 'Starts next round');
  const f = fxOf(r, t);
  const n = t.id === 'shuffle' || f === 'shuffle' || f === 'shuffleMore' ? r.shuffles : f === 'freeOwn' || f === 'freeAny' ? r.freeDiscards : f === 'freeClean' ? r.freeCleans : f === 'firstBuy' || t.id === 'firstHalf' ? +!r.bought : t.id === 'bloodPick' ? r.bleeds : null;
  if (t.id === 'bloodPay') return L(`รอบนี้ใช้ได้อีก ${r.blood} เลือด`, `${r.blood} HP left to use this round`);
  if (n === null) return L('จนจบเกม', 'Until the game ends');
  return n ? L(`รอบนี้เหลือ ${n} ครั้ง`, `${n} left this round`) : L('ใช้แล้ว กลับมารอบหน้า', 'Used. Back next round');
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** the number a trait changes, before → after ('' when there is none) */
export function traitChange(r: PickRun, t: Trait): string {
  const more = (l: Line) => { const [a, b] = typeChance(r, l, t); return L(`โอกาสที่ skill ใหม่เป็น${typeName(l)}: ${pct(a)} → ${pct(b)}`, `Chance that a new skill is ${typeName(l)}: ${pct(a)} → ${pct(b)}`); };
  const often = (x: number, what: string) => L(`${x}% ของ${what}ใบใหม่`, `${x}% of new ${what}`);
  const own = typeName(lineOf(r));
  const perRound = L(`เหรียญต่อรอบ: ${COINS_ROUND} → `, `Coins each round: ${COINS_ROUND} → `);
  switch (fxOf(r, t) ?? t.id) {
    case 'more': return more(t.line!);
    case 'moreOwn': return more(lineOf(r));
    case 'corruptOwn': return often(FIRE_CHANCE, L(` skill ${own}`, `${own} skills`));
    case 'corrupted': case 'cursed': return often(SPECIAL_CHANCE, L(' skill ', 'skills'));
    case 'tier2': case 'tier3': { const n = PASSIVES.filter((p) => TIER[p.id] === (t.id === 'tier2' ? 2 : 3)).length; return L(`เพิ่ม passive skill ${n} แบบ`, `${n} more passive skills can appear`); }
    case 'packBlood': case 'packStar': return L('เพิ่ม passive skill 3 แบบ', '3 more passive skills can appear');
    case 'upMore': return L(`โอกาสที่จะเป็นอัปเกรด: ${NUM.upChance}% → ${NUM.upMore}%`, `Chance of an upgrade: ${NUM.upChance}% → ${NUM.upMore}%`);
    case 'wide': return L('skill ให้เลือกในแต้มแรก: 3 → 4', 'Skills for the first point: 3 → 4');
    case 'sale': { const c = P.UNIQUE_COST[2]; return L(`เช่น ราคา ${c} → ${Math.floor((c * (100 - NUM.sale)) / 100)}`, `A price of ${c} → ${Math.floor((c * (100 - NUM.sale)) / 100)}`); }
    case 'saleDrop': return L(`เลือกทิ้ง: ${COST.chosen} → ${Math.floor((COST.chosen * (100 - NUM.saleDrop)) / 100)}`, `Chosen discard: ${COST.chosen} → ${Math.floor((COST.chosen * (100 - NUM.saleDrop)) / 100)} coins`);
    case 'bounty': return L(`เหรียญเมื่อชนะ: ${P.COINS_WIN} → ${P.COINS_WIN + NUM.bounty}`, `Coins for a win: ${P.COINS_WIN} → ${P.COINS_WIN + NUM.bounty}`);
    case 'lastStand': return L(`เลือดตอนนี้: ${r.hp}`, `Your HP now: ${r.hp}`);
    case 'goldVein': { const n = P.income(r).gold; return L(`ตอนนี้ skill ทองให้ ${n} → ${n * 2} ต่อรอบ`, `Gold skills now: ${n} → ${n * 2} a round`); }
    case 'comboPay': { const n = P.income(r).combo; return L(`ตอนนี้ Combo ให้ ${n} → ${n * 2} ต่อรอบ`, `Combos now: ${n} → ${n * 2} a round`); }
    case 'wage': return perRound + (COINS_ROUND + NUM.wage);
    case 'shuffle': case 'shuffleMore': return L('สับใหม่ต่อรอบ: +1', 'Shuffles each round: +1');
    case 'coin': return perRound + (COINS_ROUND + 1);
    case 'savings': return `${perRound}${COINS_ROUND + 1}–${COINS_ROUND + SAVE_MAX}`;
    case 'lossCoins': return L(`เหรียญหลังแพ้: ${COINS_ROUND} → ${COINS_ROUND + 2}`, `Coins after a loss: ${COINS_ROUND} → ${COINS_ROUND + 2}`);
    case 'lossPick': return L('แต้มสกิลหลังแพ้: 3 → 4', 'Skill points after a loss: 3 → 4');
    case 'cheapRandom': return L(`ราคาสุ่มทิ้ง: ${COST.random} → ${COST.random - 1}`, `Random discard: ${COST.random} → ${COST.random - 1} coins`);
    case 'cheapChosen': return L(`ราคาเลือกทิ้ง: ${COST.chosen} → ${COST.chosen - 2}`, `Chosen discard: ${COST.chosen} → ${COST.chosen - 2} coins`);
    case 'freeOwn': case 'freeAny': return L('ทิ้งฟรีต่อรอบ: 0 → 1', 'Free discards each round: 0 → 1');
    case 'freeClean': return L('ล้างฟรีต่อรอบ: 0 → 1', 'Free cleans each round: 0 → 1');
    case 'wideShuffle': return L('skill หลังสับ: 3 → 4', 'Skills after a shuffle: 3 → 4');
    case 'skipMore': return L(`เหรียญเมื่อข้าม: ${COINS_SKIP} → ${COINS_SKIP + 1}`, `Coins for a skip: ${COINS_SKIP} → ${COINS_SKIP + 1}`);
    default: return '';
  }
}

const LINE_STATUS: Partial<Record<Line, StatusId>> = { burn: 'burn', poison: 'poison', ice: 'freeze', wind: 'slow', dodge: 'dodge' };
/** the keyword behind a trait: [word, what it means in a fight]. Status rules come from the game's own fight cards */
export function keywordOf(r: PickRun, t: Trait): [string, string] | null {
  const f = fxOf(r, t) ?? t.id;
  if (f === 'corrupted' || f === 'corruptOwn') return [specialName('corrupted'), specialText('corrupted')];
  if (f === 'cursed' || f === 'cursedCombo') return [specialName('cursed'), specialText('cursed')];
  if (f === 'darkWin' || f === 'darkPay') return [specialName('corrupted'), specialText('corrupted')];
  if (t.id === 'tier2' || t.id === 'tier3' || t.id === 'packBlood' || t.id === 'packStar') return ['Passive', L('ใช้ 1 ช่อง และทำงานตลอดไฟต์ ไม่มีคูลดาวน์', 'Takes one hexagon and works all fight, with no timer')];
  const line = t.id === 'more' ? t.line! : f === 'moreOwn' ? lineOf(r) : null;
  if (!line) return null;
  const st = LINE_STATUS[line];
  if (st) return [STATUS[st].name(), STATUS[st].does()[0]];
  const own: Partial<Record<Line, string>> = {
    hit: L('ทำดาเมจตรงๆ โล่กันได้ และหลบได้', 'Plain damage. Shields block it and it can be dodged'),
    shield: L('รับดาเมจแทนเลือด', 'Takes damage before your HP does'),
    heal: L('เติมเลือดระหว่างสู้', 'Gives HP back during the fight'),
    gold: L('แรงขึ้นตามระดับ build ของคุณ', 'Gets stronger with your build level'),
    time: L('ยิ่งสู้นานยิ่งแรง', 'Gets stronger the longer the fight lasts'),
  };
  return [typeName(line), own[line]!];
}

/** what the Ultimate adds once it was cast, until that fight ends (combat.ts, PickSide) */
export const ultPlus = (hero: string) =>
  ({
    pyro: L('หลังใช้ท่า ศัตรูลบไฟออกไม่ได้อีก', 'After it is cast, the enemy can no longer remove Burn'),
    luckycat: L('หลังใช้ท่า skill ทองทุกใบให้โล่ด้วย', 'After it is cast, every Gold skill also gives shield'),
    assassin: L('หลังใช้ท่า ศัตรูหลบไม่ได้อีก', 'After it is cast, the enemy can no longer dodge'),
    duelist: L('หลังใช้ท่า ทุกครั้งที่หลบจะสวนกลับ', 'After it is cast, every dodge hits back'),
    knight: L('หลังใช้ท่า ไฟเผาโล่คุณไม่ได้ และศัตรูลบโล่ไม่ได้', 'After it is cast, your shield can’t be burned away or removed'),
    berserker: L('หลังใช้ท่า คุณไม่ถูกแช่แข็งหรือช้าลงอีก', 'After it is cast, you can’t be frozen or slowed'),
    thornguard: L('หลังใช้ท่า พิษของคุณไม่หมดเวลา', 'After it is cast, your Poison never runs out'),
    witch: L('หลังใช้ท่า ตีศัตรูที่ถูกแช่แข็งแรงขึ้น 25%', 'After it is cast, hits on a frozen enemy are 25% stronger'),
    chrono: L('หลังใช้ท่า ศัตรูลบอาการช้าไม่ได้อีก', 'After it is cast, your Slow can’t be removed'),
    sage: L('หลังใช้ท่า skill เวลาแรงขึ้นไม่มีเพดาน', 'After it is cast, Time skills grow without a limit'),
  })[hero] ?? '';
export const heroLine = (hero: string) =>
  ({
    pyro: L('สร้างไฟกองใหญ่ เน้นเลือก skill', 'Builds big fires from Burn skills'),
    luckycat: L('มีเหรียญมากกว่าใคร เน้นตลาด', 'Has the most coins for the market'),
    assassin: L('ทิ้งของที่ไม่ใช่ เหลือแต่ของคม', 'Throws away what does not fit'),
    duelist: L('หลบเก่ง สับ skill ไว', 'Dodges well and shuffles skills'),
    knight: L('โล่หนา ซื้อของถูก', 'Thick shields and cheaper buys'),
    berserker: L('ยิ่งแพ้ยิ่งได้ของ', 'Gets more after every loss'),
    thornguard: L('ใช้ skill ต้องสาปได้คุ้ม', 'Makes cursed skills worth it'),
    witch: L('เก็บ skill ดีไว้ใช้ทีหลัง', 'Keeps a good skill for later'),
    chrono: L('สับหา skill ที่ใช่', 'Shuffles until the right skill comes'),
    sage: L('ใจเย็น เก็บออม รอรอบหลัง', 'Saves up for the later rounds'),
  })[hero] ?? '';

export function errText(e: Err | 'net' | 'step', s: PickRun): string {
  switch (e) {
    case 'noPick': return L('ใช้แต้มสกิลหมดแล้ว ไปตลาดหรือไปสู้ได้เลย', 'No skill points left. Visit the market or fight');
    case 'full': return L('ไม่มีช่องว่าง ทิ้ง skill ก่อน หรือเลือกอัปเกรด', 'No free hexagon. Discard a skill first, or take an upgrade');
    case 'coins': return L('เหรียญไม่พอ', 'Not enough coins');
    case 'busy': return L('วาง skill ในมือก่อน', 'Finish what you are holding first');
    case 'closed': return L('ช่องนี้ยังไม่เปิด', 'That hexagon is not open yet');
    case 'deals': return L(`ภารกิจและของ 2 รอบ มีได้พร้อมกัน ${P.MAX_DEALS} อย่าง`, `Only ${P.MAX_DEALS} quests and 2-round goods at a time`);
    case 'traits': return L(`ถือ trait ได้ ${P.MAX_TRAITS} อย่าง เอาออกก่อน 1 อย่าง`, `You hold ${P.MAX_TRAITS} traits. Remove one first`);
    case 'sold': return L('ของหมด กลับมารอบหน้า', 'Out of stock. Back next round');
    case 'hp': return L('เลือดเหลือน้อยเกินไป', 'Not enough HP for that');
    case 'notOwn': return L(`ทิ้งฟรีได้เฉพาะ skill ${typeName(lineOf(s))}`, `Only a ${typeName(lineOf(s))} skill is free to discard`);
    case 'net': return L('ต่อเซิร์ฟเวอร์ไม่ได้ ลองอีกครั้ง', 'No connection. Please try again');
    case 'step': return L('เกมนี้เปิดอยู่อีกที่หนึ่ง อัปเดตให้แล้ว', 'This game moved on somewhere else. Now up to date');
    case 'empty': return s.board.some((k) => !!k) ? L('ทำแบบนี้ไม่ได้', 'That does not work here') : L('ยังไม่มี skill บนกระดาน', 'No skill on the board yet');
    default: return '';
  }
}
export const bonusRule = (s: PickRun) => {
  const own = lineOf(s);
  return L(`ช่องโบนัส: มี skill ${typeName(own)} 2 ใบ และ ${typeName(FRIEND[own])} 1 ใบ`, `Bonus hexagon: own 2 ${typeName(own)} skills and 1 ${typeName(FRIEND[own])} skill`);
};
export const tierTag = (id: string) => { const p = P.packOf(id); return p ? offerText(p)[0] : L(`passive ขั้น ${TIER[id]}`, `Passive, Tier ${TIER[id]}`); };
export const cleanLabel = (s: PickRun) => { const n = cleanCost(s); return n ? L(`ล้างให้ปกติ ${n}`, `Clean ${n}`) : L('ล้างฟรี', 'Clean free'); };
export const upName = (id: string) => SKILLS[id].name;
