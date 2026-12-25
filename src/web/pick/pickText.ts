/** The words of the pick screen (Thai / English), in the easier vocabulary of the survey plan. */
import { L } from '../../shared/i18n';
import { LINE_NAME, SKILLS, nodeOf } from '../../sim/skills';
import type { Line } from '../../sim/types';
import { simpleParts } from '../ui/skillText';
import { STATUS, type StatusId } from '../features/fight/statusInfo';
import * as P from '../../sim/pick/run';
import { COINS_ROUND, COINS_SKIP, COMBO_DMG, COST, FIRE_CHANCE, FRIEND, PASSIVES, SAVE_MAX, SAVE_STEP, NUM, SPECIAL_CHANCE, TIER, UNIQUES, cleanCost, comboOf, lineOf, typeChance, type Err, type Fx, type GiftId, type PickRun, type Placed, type Trait, type TraitId, type Kind, type Folk, type Deal, type MarketOffer } from '../../sim/pick/run';

export const typeName = (l: Line | 'none') => LINE_NAME[l];
export const nameOf = (k: Pick<Placed, 'id' | 'kind' | 'v'>) => (k.kind === 'passive' ? L(...P.passiveOf(k.id).name) : nodeOf(k).name);

const EASY: [RegExp, string][] = [
  [/ [⏳💰]/gu, ''],
  [/×worth/g, '× build level'],
  [/×มูลค่า/g, '× ระดับ build'],
  [/drains HP/g, 'heals you'],
  [/−1 burn\/poison/g, 'clears 1 Burn/Poison'],
  [/for good/g, 'until the fight ends'],
  [/Haste (\d+%) ([\d.]+s)/g, 'you are $1 faster for $2'],
  [/Slows (\d+%) ([\d.]+s)/g, 'slows the enemy $1 for $2'],
];
/** one plain sentence: "Hits 6, freezes 1s, every 5s" */
export function sentence(k: Pick<Placed, 'id' | 'kind' | 'v'>): string {
  if (k.kind === 'passive') return cap(L(...P.passiveOf(k.id).desc()).replace(/💰 ?/gu, ''));
  const en = nodeOf(k).engine;
  const parts = simpleParts(k).map(([, t]) => t);
  // the old text says "above + below": on the hexagons it is the one skill its Combo links to
  if (en) parts[0] = L(`สั่ง skill ที่เชื่อมอยู่ให้ทำงาน (แรง ${Math.round(en.power * 100)}%)`, `Fires the skill it is linked to (${Math.round(en.power * 100)}% power)`);
  const s = parts.map((p, i) => (i && /^[A-Z][a-z]/.test(p) ? p[0].toLowerCase() + p.slice(1) : p)).join(', ');
  return cap(EASY.reduce((a, [re, to]) => a.replace(re, to), s));
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function comboText(id: string): string {
  const c = comboOf(id);
  const what = {
    dmg: L(`ตีแรงขึ้น +${COMBO_DMG}`, `+${COMBO_DMG} damage`),
    power: L('แรงขึ้น 15%', '15% stronger'),
    haste: L('ไวขึ้น 20%', '20% faster'),
    fire: L('สั่งให้ทำงาน', 'fires it'),
  }[c.e];
  return c.want === 'any' ? L(`แตะ skill ใดก็ได้: ${what}`, `Touching any skill: ${what}`) : L(`แตะ skill ${typeName(c.want)}: ${what}`, `Touching a ${typeName(c.want)} skill: ${what}`);
}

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
    case 'randomSkill': return [L('skill สุ่ม', 'Random skill'), L('รับ skill สุ่ม 1 ใบ ไม่เสียสิทธิ์เลือก', 'Get 1 random skill without using a pick')];
    case 'more': return [L(`${t}มาบ่อยขึ้น`, `More ${t}`), L(`การ์ด${t}โผล่บ่อยขึ้น`, `${t} cards appear more often`)];
    case 'corrupted': return [L('ประตูมืด', 'Dark door'), L('เริ่มมีการ์ดแปดเปื้อน', 'Corrupted cards can appear')];
    case 'cursed': return [L('ของต้องสาป', 'Cursed goods'), L('เริ่มมีการ์ดต้องสาป', 'Cursed cards can appear')];
    case 'shuffle': return [L('มือไว', 'Quick hands'), L('สับการ์ดใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the 3 cards once each round')];
    case 'tier2': return [L('ปลดล็อกขั้น 2', 'Unlock Tier 2'), L('passive skill ขั้น 2 เข้ากองการ์ด', 'Tier 2 passive skills join your cards')];
    case 'tier3': return [L('ปลดล็อกขั้น 3', 'Unlock Tier 3'), L('passive skill ขั้น 3 เข้ากองการ์ด', 'Tier 3 passive skills join your cards')];
    case 'upMore': return [L('ครูฝึก', 'Trainer'), L('การ์ดอัปเกรดมาบ่อยขึ้น', 'Upgrade cards appear more often')];
    case 'wide': return [L('ตาไว', 'Sharp eyes'), L('สิทธิ์เลือกแรกของรอบเห็นการ์ด 4 ใบ', 'The first pick of a round shows 4 cards')];
    case 'darkPay': return [L('ค่าปิดปาก', 'Hush money'), L(`เลือกการ์ดแปดเปื้อนหรือต้องสาป ได้ ${NUM.darkPay} เหรียญ`, `Pick a corrupted or cursed card: +${NUM.darkPay} coins`)];
    case 'packBlood': return [L('วิชาเลือด', 'Blood arts'), L('ปลดล็อก passive skill ใหม่ 3 แบบ ยิ่งเจ็บยิ่งแรง', 'Unlocks 3 new passive skills that turn lost HP into power')];
    case 'packStar': return [L('วิชาดาว', 'Star arts'), L('ปลดล็อก passive skill ใหม่ 3 แบบ เก่งขึ้นจาก Combo', 'Unlocks 3 new passive skills that grow with your Combos')];
    case 'sale': return [L('ลูกค้าคนโปรด', 'Favourite customer'), L(`ทุกอย่างในตลาดลด ${NUM.sale}%`, `Everything in the market is ${NUM.sale}% off`)];
    case 'saleDrop': return [L('คนเก็บของเก่า', 'Scrap dealer'), L(`การทิ้ง skill ลด ${NUM.saleDrop}%`, `Discards are ${NUM.saleDrop}% off`)];
    case 'firstHalf': return [L('ประเดิมร้าน', 'Early bird'), L(`ซื้อชิ้นแรกของทุกรอบลด ${NUM.firstHalf}%`, `The first thing you buy each round is ${NUM.firstHalf}% off`)];
    case 'bounty': return [L('ค่าหัว', 'Bounty'), L(`ชนะแล้วได้เพิ่ม ${NUM.bounty} เหรียญ`, `Win a fight: +${NUM.bounty} more coins`)];
    case 'bloodPay': return [L('จ่ายด้วยเลือด', 'Blood price'), L(`เหรียญขาดได้ไม่เกิน ${NUM.bloodPay} ต่อรอบ จ่ายด้วยเลือดแทน`, `Short of coins? Pay up to ${NUM.bloodPay} a round with HP instead`)];
    case 'bloodPick': return [L('แลกเลือด', 'Blood for a card'), L(`รอบละครั้ง เสียเลือด ${NUM.bloodPick} เพื่อเลือกเพิ่ม 1 ใบ`, `Once a round: lose ${NUM.bloodPick} HP to get 1 more pick`)];
    case 'lastStand': return [L('หลังชนฝา', 'Last stand'), L(`เลือดเหลือ ${NUM.lastStand} หรือน้อยกว่า ได้เลือกเพิ่ม 1 ใบทุกรอบ`, `At ${NUM.lastStand} HP or less, 1 more pick each round`)];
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
    case 'extraPick': return [L('มือที่สี่', 'Extra pick'), L('ได้เลือกเพิ่ม 1 ใบต่อรอบ', '1 more pick each round')];
    case 'reshuffle': return [L('ไพ่สำรอง', 'Spare deck'), L(`สับการ์ดใหม่ฟรี ${NUM.reshuffle} ครั้งต่อรอบ`, `${NUM.reshuffle} free shuffles each round`)];
    case 'safeNight': return [L('ตาข่ายกันตก', 'Safety net'), L('แพ้ครั้งแรกไม่เสียเลือด', 'Your first lost fight costs no HP')];
    case 'hunt': return [L(`ล่า${folk ? folkName(folk) : ''}`, `Hunt a ${folk ? folkName(folk) : ''}`), L(`ชนะ${folk ? folkName(folk) : ''} 1 ครั้ง`, `Beat a ${folk ? folkName(folk) : ''}`)];
    case 'streak': return [L('ชนะรวด', 'Winning streak'), L(`ชนะ ${NUM.rounds} ไฟต์ติดกัน`, `Win ${NUM.rounds} fights in a row`)];
    case 'quick': return [L('จบไว', 'Fast work'), L(`ชนะภายใน ${NUM.quickSecs} วินาที`, `Win in under ${NUM.quickSecs} seconds`)];
    case 'combos': return [L('นักเชื่อม', 'Link master'), L(`สู้โดยมี Combo ติด ${NUM.combos} อัน`, `Fight with ${NUM.combos} Combos on`)];
    case 'colors': return [L('นักสะสมสี', 'Colour collector'), L(`สู้โดยมี skill ${NUM.colors} ประเภท`, `Fight with skills of ${NUM.colors} types`)];
    case 'darkWin': return [L('พลังมืด', 'Dark power'), L('ชนะโดยมี skill แปดเปื้อนหรือต้องสาป', 'Win with a corrupted or cursed skill on your board')];
    case 'skillSale': return [L('รับซื้อ skill', 'Sell a skill'), L('เลือก skill 1 ใบมาแลกเหรียญ เลเวลสูงได้มาก', 'Trade a skill you choose for coins. Higher levels pay more')];
    case 'pickSale': return [L('ขายสิทธิ์เลือก', 'Sell a pick'), L(`สิทธิ์เลือก 1 ครั้งแลก ${NUM.pickCoins} เหรียญ`, `1 pick for ${NUM.pickCoins} coins`)];
    case 'skillPick': return [L('แลกของเก่า', 'Old for new'), L(`skill สุ่ม 1 ใบแลกสิทธิ์เลือก ${NUM.skillPicks} ครั้ง`, `A random skill for ${NUM.skillPicks} picks`)];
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
const picks = (n: number) => L(`สิทธิ์เลือก ${n} ครั้ง`, `${n} ${n === 1 ? 'pick' : 'picks'}`);
/** what a trade takes instead of coins, short, for its price tag ('' = it costs coins) */
export const payText = (id: TraitId) =>
  id === 'heartSale' ? `♥${NUM.heartLoss}` : id === 'heartLevel' ? `♥${NUM.levelLoss}` : id === 'skillSale' || id === 'skillPick' ? L('1 skill', '1 skill') : id === 'pickSale' ? L('1 สิทธิ์', '1 pick') : '';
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
    ['เชื้อไฟ', 'Tinder', 'การ์ดเผาโผล่บ่อยขึ้นมาก', 'Burn cards appear much more often'],
    ['ไฟต้องห้าม', 'Forbidden fire', 'การ์ดเผามาแบบแปดเปื้อนได้', 'Burn cards can come corrupted'],
    ['เถ้าถ่าน', 'Ashes', 'ทิ้ง skill เผา 1 ใบฟรีทุกรอบ', 'Discard 1 Burn skill for free each round'],
  ],
  luckycat: [
    ['กวักทรัพย์', 'Beckoning paw', 'ได้ +1 เหรียญทุกรอบ', '+1 coin each round'],
    ['ลูกค้าประจำ', 'Regular customer', 'ทิ้งแบบสุ่มถูกลง 1', 'A random discard costs 1 less'],
    ['ของหลังร้าน', 'Back room', 'เปลี่ยนของในตลาดครั้งแรกของรอบฟรี', 'The first new stock each round is free'],
  ],
  assassin: [
    ['ลับคม', 'Sharpen', 'สิทธิ์เลือกแรกของรอบมีการ์ดอัปเกรดเสมอ', 'The first pick of a round always has an upgrade'],
    ['ตัดทิ้ง', 'Clean cut', 'เลือกทิ้งถูกลง 2', 'A chosen discard costs 2 less'],
    ['ไร้ร่องรอย', 'No trace', 'เลือกทิ้งฟรี 1 ใบทุกรอบ', '1 free chosen discard each round'],
  ],
  duelist: [
    ['ก้าวเบา', 'Light step', 'การ์ดหลบโผล่บ่อยขึ้นมาก', 'Dodge cards appear much more often'],
    ['พลิกข้อมือ', 'Quick wrist', 'สับการ์ดใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the cards once each round'],
    ['ดาบคู่', 'Twin blades', 'ทุก 3 รอบ สิทธิ์เลือกแรกหยิบได้ 2 จาก 3 ใบ', 'Every 3rd round, your first pick takes 2 of the 3 cards'],
  ],
  knight: [
    ['ตราโล่', 'Crest', 'การ์ดโล่โผล่บ่อยขึ้นมาก', 'Shield cards appear much more often'],
    ['เกียรติของอัศวิน', 'Knight’s word', 'ซื้อของชิ้นแรกของรอบถูกลง 1', 'The first thing you buy each round costs 1 less'],
    ['คำปฏิญาณ', 'Oath', 'ล้าง skill แปดเปื้อนหรือต้องสาปฟรี 1 ใบทุกรอบ', 'Clean 1 corrupted or cursed skill for free each round'],
  ],
  berserker: [
    ['ค่าเลือด', 'Blood money', 'แพ้แล้วได้ +2 เหรียญในรอบถัดไป', 'After a loss, +2 coins'],
    ['เดือดดาล', 'Rage', 'เริ่มมีการ์ดแปดเปื้อน', 'Corrupted cards can appear'],
    ['ไม่ยอมล้ม', 'Unbroken', 'แพ้แล้วได้เลือกเพิ่ม 1 ครั้งในรอบถัดไป', 'After a loss, +1 pick'],
  ],
  thornguard: [
    ['รากพิษ', 'Toxic root', 'การ์ดพิษโผล่บ่อยขึ้นมาก', 'Poison cards appear much more often'],
    ['สวนต้องสาป', 'Cursed garden', 'เริ่มมีการ์ดต้องสาป', 'Cursed cards can appear'],
    ['หนามพันธะ', 'Binding thorns', 'skill ต้องสาปของคุณเปิด Combo ได้', 'Your cursed skills can make a Combo'],
  ],
  witch: [
    ['แช่เก็บ', 'Cold storage', 'เก็บการ์ดไว้ 1 ใบสำหรับสิทธิ์เลือกถัดไป', 'Keep 1 card for the next pick'],
    ['น้ำแข็งพันปี', 'Permafrost', 'การ์ดที่เก็บไว้อยู่ข้ามไปรอบหน้าได้', 'The kept card can wait for the next round'],
    ['ผลึกสมบูรณ์', 'Perfect crystal', 'skill ใหม่ที่เก็บไว้มาพร้อมเลเวลสูงขึ้น 1', 'A new skill you kept arrives one level higher'],
  ],
  chrono: [
    ['ลมเปลี่ยนทิศ', 'Change of wind', 'สับการ์ดใหม่ฟรี 1 ครั้งทุกรอบ', 'Shuffle the cards once each round'],
    ['ลมหวน', 'Second gust', 'สับได้เพิ่มอีก 1 ครั้งทุกรอบ', 'One more shuffle each round'],
    ['ลมกว้าง', 'Wide gust', 'หลังสับ เห็นการ์ด 4 ใบ', 'After a shuffle, see 4 cards'],
  ],
  sage: [
    ['ออมทรัพย์', 'Savings', `เก็บเหรียญครบทุก ${SAVE_STEP} ได้ +1 ตอนเริ่มรอบ (ไม่เกิน ${SAVE_MAX})`, `+1 coin per ${SAVE_STEP} saved when a round starts (up to ${SAVE_MAX})`],
    ['ใจเย็น', 'Patience', 'ข้ามสิทธิ์เลือกได้เพิ่ม 1 เหรียญ', 'A skipped pick gives 1 more coin'],
    ['ไม่รีบ', 'No hurry', 'สิทธิ์เลือกที่เหลือ 1 ครั้งย้ายไปรอบหน้า', '1 unused pick moves to the next round'],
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
  const more = (l: Line) => { const [a, b] = typeChance(r, l, t); return L(`โอกาสที่การ์ดใหม่เป็น${typeName(l)}: ${pct(a)} → ${pct(b)}`, `Chance that a new card is ${typeName(l)}: ${pct(a)} → ${pct(b)}`); };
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
    case 'upMore': return L(`โอกาสที่การ์ดเป็นอัปเกรด: ${NUM.upChance}% → ${NUM.upMore}%`, `Chance that a card is an upgrade: ${NUM.upChance}% → ${NUM.upMore}%`);
    case 'wide': return L('การ์ดของสิทธิ์แรก: 3 → 4', 'Cards for the first pick: 3 → 4');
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
    case 'lossPick': return L('สิทธิ์เลือกหลังแพ้: 3 → 4', 'Picks after a loss: 3 → 4');
    case 'cheapRandom': return L(`ราคาสุ่มทิ้ง: ${COST.random} → ${COST.random - 1}`, `Random discard: ${COST.random} → ${COST.random - 1} coins`);
    case 'freeStock': return L(`ของใหม่ครั้งแรก: ${NUM.stock} → 0`, `First new stock: ${NUM.stock} → 0 coins`);
    case 'cheapChosen': return L(`ราคาเลือกทิ้ง: ${COST.chosen} → ${COST.chosen - 2}`, `Chosen discard: ${COST.chosen} → ${COST.chosen - 2} coins`);
    case 'freeOwn': case 'freeAny': return L('ทิ้งฟรีต่อรอบ: 0 → 1', 'Free discards each round: 0 → 1');
    case 'freeClean': return L('ล้างฟรีต่อรอบ: 0 → 1', 'Free cleans each round: 0 → 1');
    case 'wideShuffle': return L('การ์ดหลังสับ: 3 → 4', 'Cards after a shuffle: 3 → 4');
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
    pyro: L('สร้างไฟกองใหญ่ เน้นเลือก skill', 'Builds big fires through the cards'),
    luckycat: L('มีเหรียญมากกว่าใคร เน้นตลาด', 'Has the most coins for the market'),
    assassin: L('ทิ้งของที่ไม่ใช่ เหลือแต่ของคม', 'Throws away what does not fit'),
    duelist: L('หลบเก่ง สับการ์ดไว', 'Dodges well and shuffles cards'),
    knight: L('โล่หนา ซื้อของถูก', 'Thick shields and cheaper buys'),
    berserker: L('ยิ่งแพ้ยิ่งได้ของ', 'Gets more after every loss'),
    thornguard: L('ใช้ skill ต้องสาปได้คุ้ม', 'Makes cursed skills worth it'),
    witch: L('เก็บการ์ดดีไว้ใช้ทีหลัง', 'Keeps a good card for later'),
    chrono: L('สับการ์ดหาใบที่ใช่', 'Shuffles until the right card comes'),
    sage: L('ใจเย็น เก็บออม รอรอบหลัง', 'Saves up for the later rounds'),
  })[hero] ?? '';

export function errText(e: Err | 'net' | 'step', s: PickRun): string {
  switch (e) {
    case 'noPick': return L('ใช้สิทธิ์เลือกครบแล้ว ไปตลาดหรือไปสู้ได้เลย', 'No picks left. Visit the market or fight');
    case 'full': return L('ไม่มีช่องว่าง ทิ้ง skill ก่อน หรือเลือกการ์ดอัปเกรด', 'No free hexagon. Discard a skill first, or pick an upgrade');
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
