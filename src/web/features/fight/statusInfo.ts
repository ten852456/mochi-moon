/**
 * The fight's status effects for the HUD chips and their explain cards: name, icon, colour, buff or debuff, what it
 * does and what answers it. Every rule and number here is read from the sim (src/sim/combat.ts, tuning.ts), so the
 * cards stay true when the numbers are tuned.
 */
import { L } from '../../../shared/i18n';
import { CLEANSE_MAX, CTL_IMMUNE, FREEZE_DR_DECAY, SHAKE_OFF, SLOW_CAP_P, THORNS_HEAL, THORNS_MAX, THORNS_TICKS, TPS } from '../../../sim/combat';
import { ONE } from '../../../sim/fixed';
import { SKILLS } from '../../../sim/skills';
import { T } from '../../../sim/tuning';

export type StatusId = 'poison' | 'burn' | 'freeze' | 'slow' | 'wound' | 'delay' | 'power' | 'charge' | 'thorns' | 'ironwill' | 'dodge' | 'haste';

export const STATUS_IDS: StatusId[] = ['poison', 'burn', 'freeze', 'slow', 'wound', 'delay', 'power', 'charge', 'thorns', 'ironwill', 'dodge', 'haste'];

/** round status badge, transparent 64 px webp (tools/assets/fight_icons.py), readable at 16-28 px */
export const statusIcon = (id: StatusId) => `${import.meta.env.BASE_URL}assets/img/status/${id}.webp`;

export interface StatusDef {
  id: StatusId;
  buff: boolean;
  /** chip / ring colour (debuffs: the colour of the line that applies it) */
  color: string;
  name: () => string;
  /** what it does, one short line each */
  does: () => string[];
  /** what answers it: a skill id (its icon + name are shown) and why */
  counters: () => { skill?: string; text: string }[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (ticks: number) => `${+(ticks / TPS).toFixed(1)}`;
const skillName = (id: string) => SKILLS[id]?.name ?? id;

export const STATUS: Record<StatusId, StatusDef> = {
  poison: {
    id: 'poison', buff: false, color: '#c49cff',
    name: () => L('พิษ', 'Poison'),
    does: () => [
      L('เสียเลือดทุกวินาที ทะลุโล่ หลบไม่ได้', 'Lose HP every second; goes through shields, cannot be dodged'),
      L(`ฟื้นเลือดได้แค่ ${pct(T['poison.heal'])} · ได้โล่น้อยลง`, `Healing is cut to ${pct(T['poison.heal'])} · shields you gain are smaller`),
      L('โดนซ้ำ = ซ้อนชั้น แรงขึ้น', 'Each new dose stacks on top'),
    ],
    counters: () => [
      { skill: 'cleanse', text: L(`ลบทีละชั้น (สูงสุด ${CLEANSE_MAX} ชั้นต่อครั้ง)`, `removes stacks, strongest first (up to ${CLEANSE_MAX} a cast)`) },
      { skill: 'sidestep', text: L('ลบไฟและพิษทุกชั้น', 'clears every burn and poison stack') },
      { skill: 'mend', text: L('ฮีลแรงๆ ชนะพิษที่เบาได้', 'big heals outlast a light poison') },
    ],
  },
  burn: {
    id: 'burn', buff: false, color: '#ffb070',
    name: () => L('ไฟ', 'Burn'),
    does: () => [
      L('เสียเลือดทุกวินาที ทะลุโล่ หลบไม่ได้', 'Lose HP every second; goes through shields, cannot be dodged'),
      L(`ทุกวินาทีเผาโล่ทิ้ง ${pct(T['burn.scorch'])} ของไฟ · ได้โล่น้อยลง`, `Each second it also burns away shield (${pct(T['burn.scorch'])} of the burn) · shields you gain are smaller`),
      L('โดนซ้ำ = ซ้อนชั้น แรงขึ้น', 'Each new burn stacks on top'),
    ],
    counters: () => [
      { skill: 'cleanse', text: L(`ลบทีละชั้น (สูงสุด ${CLEANSE_MAX} ชั้นต่อครั้ง)`, `removes stacks, strongest first (up to ${CLEANSE_MAX} a cast)`) },
      { skill: 'tailwind', text: L('ลมส่ง: ลบไฟ/พิษ แล้วเร่ง', 'clears burn / poison and speeds you up') },
      { skill: 'mend', text: L('ฮีลกลับ', 'heal it back') },
    ],
  },
  freeze: {
    id: 'freeze', buff: false, color: '#9df0ff',
    name: () => L('แช่แข็ง', 'Frozen'),
    does: () => [
      L('skill ทุกอันหยุดนับคูลดาวน์จนกว่าน้ำแข็งละลาย', 'Every skill stops counting its cooldown until the ice melts'),
      L(`ละลายแล้วกันแช่แข็ง/ถอยเวลา ${secs(CTL_IMMUNE)} วิ · แช่ซ้ำจะสั้นลงครึ่งหนึ่ง (หาย 1 ขั้นทุก ${secs(FREEZE_DR_DECAY)} วิ)`, `After it melts: immune to freeze / delay for ${secs(CTL_IMMUNE)}s · each new freeze is half as long (one step wears off every ${secs(FREEZE_DR_DECAY)}s)`),
      L(`ไม่ได้ใช้ skill ${secs(SHAKE_OFF)} วิ = สลัดการคุมออกเอง`, `No skill fired for ${secs(SHAKE_OFF)}s = you shake all control off`),
    ],
    counters: () => [
      { skill: 'ironwill', text: L('แช่สั้นลง และใช้ได้ตั้งแต่เริ่มไฟต์', 'shorter freezes, from the start of the fight') },
      { skill: 'cleanse', text: L('ละลายทันที และตอบโต้ทันทีที่โดน', 'melts it at once and fires the moment you are frozen') },
    ],
  },
  slow: {
    id: 'slow', buff: false, color: '#d8f5a2',
    name: () => L('ช้า', 'Slow'),
    does: () => [
      L('คูลดาวน์ทุกอันเดินช้าลงตามเปอร์เซ็นต์', 'Every cooldown runs slower by that much'),
      L(`ช้าสุด ${pct(SLOW_CAP_P / ONE)} · เวลาช้ารวมทั้งไฟต์มีเพดาน`, `At most ${pct(SLOW_CAP_P / ONE)} · total slowed time per fight is capped`),
    ],
    counters: () => [
      { skill: 'ironwill', text: L('ช้าน้อยลง', 'weaker slows') },
      { skill: 'cleanse', text: L('ลบช้าออก', 'removes the slow') },
      { skill: 'tailwind', text: L('เร่งหักล้างความช้า', 'haste cancels it out') },
    ],
  },
  wound: {
    id: 'wound', buff: false, color: '#ff7b5c',
    name: () => L('แผลลึก', 'Wound'),
    does: () => [L('ฟื้นเลือดได้น้อยลงตามเปอร์เซ็นต์ จนกว่าแผลจะหาย', 'Healing is cut by that much until it wears off')],
    counters: () => [
      { skill: 'cleanse', text: L('ลบแผลลึก', 'removes the wound') },
      { text: L('ตีให้ไวกว่าที่เขาฮีลไม่ได้', 'win on damage while they cannot heal you back') },
    ],
  },
  delay: {
    id: 'delay', buff: false, color: '#b8a0ff',
    name: () => L('ถอยเวลา', 'Delayed'),
    does: () => [
      L('คูลดาวน์ทุกอันถูกดันถอยหลังทันที', 'Every cooldown is pushed back at once'),
      L(`ใช้โควตาการคุมร่วมกับแช่แข็ง · โดนแล้วกัน ${secs(CTL_IMMUNE)} วิ`, `Shares the control cap with freeze · then immune for ${secs(CTL_IMMUNE)}s`),
    ],
    counters: () => [
      { skill: 'ironwill', text: L('ถอยน้อยลง', 'smaller delays') },
      { skill: 'tailwind', text: L('เร่งไล่เวลาคืน', 'haste wins the time back') },
    ],
  },
  power: {
    id: 'power', buff: true, color: '#ffd98f',
    name: () => L('พลัง', 'Power'),
    does: () => [L('ทุกการตีของทุก skill แรงขึ้นเท่านี้ ตลอดไฟต์', 'Every hit of every skill deals this much more, for the whole fight')],
    counters: () => [{ skill: 'dispel', text: L('สลายเวท: ลดชั้นล่าสุดลงครึ่งหนึ่ง', 'halves the newest stack') }],
  },
  charge: {
    id: 'charge', buff: true, color: '#ffd98f',
    name: () => L('รวมพลัง', 'Charge'),
    does: () => [
      L(`การตีครั้งถัดไป (ตั้งแต่ ${T['charge.min']} ดาเมจ) แรงคูณเท่านี้`, `The next hit (of ${T['charge.min']}+ damage) is multiplied by this`),
      L('ถ้าการตีนั้นโดนหลบ รวมพลังก็หายไป', 'If that hit is dodged, the charge is spent anyway'),
    ],
    counters: () => [
      { skill: 'sidestep', text: L('หลบการตีที่ชาร์จไว้', 'dodge the charged hit') },
      { skill: 'dispel', text: L('ลบรวมพลัง', 'removes the charge') },
    ],
  },
  thorns: {
    id: 'thorns', buff: true, color: '#ff9ed2',
    name: () => L('หนาม', 'Thorns'),
    does: () => [
      L(`โดนตีแล้วสะท้อนกลับ (ไม่เกิน ${pct(THORNS_MAX)} ของการตีนั้น)`, `Hits on it bounce damage back (at most ${pct(THORNS_MAX)} of that hit)`),
      L(`อีกฝ่ายฟื้นเลือดได้แค่ ${pct(THORNS_HEAL)} · หนามแต่ละชั้นอยู่ ${secs(THORNS_TICKS)} วิ`, `The other side heals only ${pct(THORNS_HEAL)} · each stack lasts ${secs(THORNS_TICKS)}s`),
    ],
    counters: () => [
      { skill: 'ignite', text: L('ไฟ / พิษ ไม่โดนสะท้อน', 'burn / poison are never reflected') },
      { skill: 'dispel', text: L('ลบหนามทีละชั้น', 'removes a stack') },
    ],
  },
  ironwill: {
    id: 'ironwill', buff: true, color: '#c6c1e8',
    name: () => L('ใจเหล็ก', 'Iron Will'),
    does: () => [L('แช่แข็ง ช้า และถอยเวลา ที่โดน อ่อนลงมาก', 'Freeze, slow and delay on this fighter are much weaker')],
    counters: () => [
      { skill: 'dispel', text: L('ลบใจเหล็ก', 'removes Iron Will') },
      { skill: 'strike', text: L('ตีตรงๆ แทนการคุม', 'deal damage instead of control') },
    ],
  },
  dodge: {
    id: 'dodge', buff: true, color: '#b6f0c8',
    name: () => L('หลบ', 'Dodge'),
    does: () => [
      L(`หลบการตีได้เท่าจำนวนนี้ (ยังโดน ${pct(T['dodge.graze'])} ของการตี)`, `Dodges this many hits (${pct(T['dodge.graze'])} of the hit still lands)`),
      L('หลบไม่ได้: ไฟ พิษ หนาม ความเหนื่อยล้า', 'Cannot dodge: burn, poison, thorns, fatigue'),
    ],
    counters: () => [
      { skill: 'ignite', text: L('ไฟ / พิษ หลบไม่ได้', 'burn / poison cannot be dodged') },
      { skill: 'heavy', text: L('การตี 👁 (เช่น ทุบแม่น) หลบไม่ได้', '👁 hits (like the sure-hit hammer) cannot be dodged') },
    ],
  },
  haste: {
    id: 'haste', buff: true, color: '#ffd36e',
    name: () => L('เร่ง', 'Haste'),
    does: () => [L(`คูลดาวน์ทุกอันเร็วขึ้นชั่วคราว (สูงสุด ${pct(T['haste.cap'])})`, `Every cooldown runs faster for a while (at most ${pct(T['haste.cap'])})`)],
    counters: () => [
      { skill: 'chill', text: L('ช้าหักล้างเร่ง', 'slow cancels it out') },
      { skill: 'frost', text: L('แช่แข็งหยุดทุกอย่าง', 'freeze stops everything') },
    ],
  },
};

export { skillName };
