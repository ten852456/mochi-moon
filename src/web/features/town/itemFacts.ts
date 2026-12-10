/**
 * What every item outside a run does, in one plain line with the real numbers: Seals, Kit, supplies, Moonstone and the
 * town's resources, plus the words for the Tower's stats and rules. Every number is read from the sim and the shared
 * rules (src/sim/tower.ts, towerFight.ts, src/shared/vault.ts, craft.ts), so the texts stay true when they are tuned.
 * Pure text (no DOM, no images): tests/item-check.ts runs it in both languages. Cards and icons: itemCards.ts.
 */
import { CRAFT_COST } from '../../../shared/craft';
import { L } from '../../../shared/i18n';
import { CRACK_ODDS, DISSOLVE_SHARE, GLOW_MOON, KIT_USES, LINE_RANK_C, MERGE_CRYSTAL, MERGE_MAX_ROLL, MERGE_N, MOONSTONE_WEEK_CAP, SEAL_C_WINS, SEAL_D_WINS, SEAL_USES, overtimeHours } from '../../../shared/vault';
import { MAX_TICKS, TPS, hpFor } from '../../../sim/combat';
import { ONE, mulP } from '../../../sim/fixed';
import { lineLabel } from '../../../sim/skills';
import { CASUAL_TICKET_WINS, FREE_BANK, FREE_RUNS, RANKED_REFUND_WINS, TICKET_COST, TICKET_CRAFT_CAP, TICKET_HOLD } from '../../../sim/farm';
import { BAND_CAP, KIT_MULT, KIT_T3_OFF, KIT_T3_ON, RATION_BELOW, RATION_HEAL, SEAL_C7, SEAL_LINK_AT, SEAL_LINK_P, SEAL_MUTATION, TOWER_DAY, kitMult, sealScale, type TowerKit, type TowerSeal } from '../../../sim/tower';
import { ALLY_SHARE, BAR_RESIST, BAR_WEAK, BAR_WINDUP, BREAK_SEAL, FATIGUE_MONSTER, HEART_HP, STAGGER_TAKE, STAGGER_TICKS, TOWER_FATIGUE } from '../../../sim/towerFight';
import type { Line } from '../../../sim/types';

export const lineWord = (l: Line | 'none') => lineLabel(l).split(' ').slice(1).join(' ');
/** ppm → "8%" / "3.2%" */
const pp = (p: number) => `${+((p * 100) / ONE).toFixed(1)}%`;
const n1 = (x: number) => `${+x.toFixed(1)}`;

/** where a Tower item works: the question every player asks (Arena equality) */
export const ONLY_TOWER = () => L('ใช้ในหอเวทเท่านั้น · ไม่มีผลในสนามประลองและแรงค์ (ทุกคนเท่ากัน)', 'Works in the Tower only · never in the Arena or Ranked (equal for everyone)');

// ---------- stats: the same words and icons everywhere ----------
export const STAT = {
  hp: { icon: 'heart', word: () => L('พลังชีวิต', 'HP') },
  atk: { icon: 'sword', word: () => L('พลังโจมตี', 'Attack') },
} as const;
/** gear multiplier (ppm) → percent: 12 (or 10.5) */
export const gearPct = (g: number) => +(((g - ONE) * 100) / ONE).toFixed(1);
/** "325 → 364 (+12%)", or just "325" with no gear */
export const gearText = (base: number, g: number, unit = '') => (g === ONE ? `${base}${unit}` : `${base}${unit} → ${mulP(base, g)}${unit} (+${gearPct(g)}%)`);

// ---------- Seals ----------
export type SealLike = Pick<TowerSeal, 'line' | 'grade' | 'roll' | 'timing'> & { mutated?: boolean };
export const sealName = (s: { line: Line }) => L(`ตรา${lineWord(s.line)}`, `${lineWord(s.line)} Seal`);
/** "C7" */
export const sealGrade = (s: { grade: 'D' | 'C'; roll: number }) => `${s.grade}${s.roll}`;
/** the Seal's scale: on one floor, or before a mutation's ×1.5 */
const scaleOf = (s: SealLike, floor?: number) => sealScale(floor ? s : { ...s, mutated: false }, floor ?? 1);
/** how strong the Seal is next to a C7 one (1 = C7) */
export const sealPower = (s: SealLike, floor?: number) => scaleOf(s, floor) / ONE;

/** when it fires, one short line */
export function sealWhen(line: Line): string {
  switch (line) {
    case 'shield':
    case 'time':
      return L('ต้นทุกชั้น', 'at the start of every floor');
    case 'heal':
      return L('จบแต่ละชั้น', 'after every floor');
    case 'gold':
      return L('ทุกชั้นที่ผ่านโดยไม่ใช้ของ', 'for every floor cleared without supplies');
    default:
      return L('เมื่อมอนสเตอร์เสียหลัก', 'when the monster is staggered');
  }
}
/** what it does with this grade and roll, numbers included (before a mutation's ×1.5, unless a floor is given) */
export function sealFx(s: SealLike, floor?: number): string {
  const k = scaleOf(s, floor);
  const base = hpFor(TOWER_DAY);
  const sh = (p: number) => pp(mulP(p, k));
  switch (s.line) {
    case 'burn': {
      const d = Math.max(1, mulP(mulP(base, BREAK_SEAL.igniteDps), k));
      const all = d * BREAK_SEAL.igniteStacks * BREAK_SEAL.igniteSecs;
      return L(`ติดไฟ ${BREAK_SEAL.igniteStacks} กอง กองละ ${d}/วิ นาน ${BREAK_SEAL.igniteSecs} วิ (รวม ${all})`, `${BREAK_SEAL.igniteStacks} burns of ${d}/s for ${BREAK_SEAL.igniteSecs} s (${all} in all)`);
    }
    case 'poison': {
      const d = Math.max(1, mulP(mulP(base, BREAK_SEAL.venomDps), k));
      return L(
        `พิษ ${BREAK_SEAL.venomStacks} กอง กองละ ${d}/วิ นาน ${BREAK_SEAL.venomSecs} วิ · มอนสเตอร์ฟื้นเลือดน้อยลง ${sh(BREAK_SEAL.venomHealCut)}`,
        `${BREAK_SEAL.venomStacks} poisons of ${d}/s for ${BREAK_SEAL.venomSecs} s · the monster heals ${sh(BREAK_SEAL.venomHealCut)} less`,
      );
    }
    case 'ice': {
      const t = n1(Math.max(1, mulP(BREAK_SEAL.frostTicks, k)) / TPS);
      return L(`เสียหลักนานขึ้น ${t} วิ`, `the stagger lasts ${t} s longer`);
    }
    case 'hit':
      return L(`การตีครั้งถัดไปของทุกคนแรงขึ้น ${sh(BREAK_SEAL.charge)}`, `everyone's next hit deals +${sh(BREAK_SEAL.charge)}`);
    case 'wind':
      return L(`ทั้งทีมเร็วขึ้น ${sh(BREAK_SEAL.tailwind)} นาน ${BREAK_SEAL.tailwindSecs} วิ`, `the team is ${sh(BREAK_SEAL.tailwind)} faster for ${BREAK_SEAL.tailwindSecs} s`);
    case 'dodge':
      return L(`มอนสเตอร์เสียเลือด ${sh(BREAK_SEAL.riposte)} ของเลือดเต็ม`, `the monster loses ${sh(BREAK_SEAL.riposte)} of its max HP`);
    case 'shield':
      return L(`ตัวหน้าได้โล่ ${sh(SEAL_C7.shield)} ของเลือดเต็ม`, `the front hero gets a shield of ${sh(SEAL_C7.shield)} of their max HP`);
    case 'heal':
      return L(`ตัวที่เลือดน้อยสุดฟื้น ${sh(SEAL_C7.mend)} ของเลือดเต็ม`, `the lowest hero heals ${sh(SEAL_C7.mend)} of their max HP`);
    case 'time':
      return L(`skill บนสุดของคนใส่เริ่มชาร์จแล้ว ${sh(SEAL_C7.tick)}`, `the wearer's top skill starts ${sh(SEAL_C7.tick)} charged`);
    case 'gold':
      return L(`คนใส่ตีแรงขึ้น ${sh(SEAL_C7.coinStep)} ต่อชั้น (สูงสุด ${sh(SEAL_C7.coinMax)})`, `the wearer deals +${sh(SEAL_C7.coinStep)} per floor (max ${sh(SEAL_C7.coinMax)})`);
  }
}

// ---------- Kit ----------
export const kitName = (k: { tier: 1 | 2 | 3 }) => `Kit T${k.tier}`;
/** gear multiplier of a hero in the Tower (the Full band: what a climb really uses), ppm */
export const towerGear = (kit: TowerKit | undefined, hero: string) => Math.min(BAND_CAP.full, kitMult(kit, hero));
/** "HP and attack +12%" (T3 without a hero: both cases) */
export function kitFx(k: TowerKit, hero?: string): string {
  if (k.tier === 3 && !hero) {
    const on = gearPct(KIT_MULT[3] + KIT_T3_ON);
    const off = gearPct(KIT_MULT[3] + KIT_T3_OFF);
    const l = k.line ? lineWord(k.line) : '';
    return L(`พลังชีวิตและพลังโจมตี +${on}% ถ้าเป็นฮีโร่สาย${l} · +${off}% ถ้าสายอื่น`, `HP and attack +${on}% on a ${l} hero · +${off}% on others`);
  }
  const g = gearPct(hero ? kitMult(k, hero) : KIT_MULT[k.tier]);
  return L(`พลังชีวิตและพลังโจมตี +${g}%`, `HP and attack +${g}%`);
}

// ---------- supplies ----------
export type SupplyId = 'ration' | 'spareHeart';
export const SUPPLY_NAME: Record<SupplyId, () => string> = { ration: () => L('ข้าวปั้น', 'Ration'), spareHeart: () => L('หัวใจสำรอง', 'Spare Heart') };
export const supplyFx = (id: SupplyId) =>
  id === 'ration'
    ? L(`ก่อนเข้าชั้น: ทุกตัวที่เลือดต่ำกว่า ${pp(RATION_BELOW)} ฟื้น ${pp(RATION_HEAL)}`, `before a floor: every hero under ${pp(RATION_BELOW)} HP heals ${pp(RATION_HEAL)}`)
    : L(`เมื่อทีมล้มหมด: ตัวที่เลือดเต็มมากสุดลุกขึ้นที่ ${pp(HEART_HP)}`, `when the whole team falls: the hero with the most max HP stands up at ${pp(HEART_HP)}`);

// ---------- one card per item ----------
export interface Facts {
  name: string;
  /** what it does, one line each, real numbers */
  does: string[];
  /** where it works (and where it never does) */
  where?: string;
  /** how to get more */
  get?: string[];
}
const cost = (id: keyof typeof CRAFT_COST) => {
  const c = CRAFT_COST[id];
  return [c.wood ? L(`ไม้ ${c.wood}`, `${c.wood} wood`) : '', c.ore ? L(`แร่ ${c.ore}`, `${c.ore} ore`) : '', c.crystal ? L(`คริสตัล ${c.crystal}`, `${c.crystal} crystal`) : ''].filter(Boolean).join(' + ');
};
const inWorkshop = (id: keyof typeof CRAFT_COST) => L(`ทำที่โรงช่างในหอเวท: ${cost(id)}`, `Make it in the Tower's workshop: ${cost(id)}`);

export function sealFacts(s: SealLike & { bright?: number }): Facts {
  const early = s.timing === 'early';
  const p = Math.round(sealPower(s) * 100);
  return {
    name: `${sealName(s)} ${sealGrade(s)}${s.bright ? ` · Bright #${s.bright}` : ''}`,
    does: [
      L(`ทำงาน${sealWhen(s.line)}: ${sealFx(s)}`, `Fires ${sealWhen(s.line)}: ${sealFx(s)}`),
      L(`แรง ${p}% ของตรา C ค่า 7 (ค่า 1-10 ยิ่งสูงยิ่งแรง · เกรด D แรง 60% ของ C)`, `${p}% as strong as a C Seal of roll 7 (a higher roll, 1-10, is stronger · a D works at 60% of a C)`),
      ...(s.mutated
        ? [L(`กลายพันธุ์: แรงขึ้น ×${SEAL_MUTATION / ONE} บน${early ? 'ชั้น 1-10' : 'ชั้น 11-20'}`, `Mutated: ×${SEAL_MUTATION / ONE} on floors ${early ? '1-10' : '11-20'}`)]
        : []),
      sealLinkLine(s.line),
      L(`ในเมือง: ฮีโร่ที่ใส่และทำงานอยู่ ได้ผลผลิตเพิ่ม ${overtimeHours(s)} ชม. ทุกเช้า`, `In the town: a working hero who wears it brings ${overtimeHours(s)} h more output each morning`),
      L(`ปีนนับผลสึก 1 ครั้ง (ใหม่ใช้ได้ ${SEAL_USES[s.grade]}) · ฝึกไม่สึก`, `A counted climb wears 1 use (${SEAL_USES[s.grade]} when new) · practice wears nothing`),
    ],
    where: L('ใช้ในหอเวทและงานในเมือง · ไม่มีผลในสนามประลองและแรงค์ (ทุกคนเท่ากัน)', 'Works in the Tower and at town jobs · never in the Arena or Ranked (equal for everyone)'),
    get: [
      L(`ชนะ ${SEAL_D_WINS}+ ในรอบเดียว: ตรา D ของสายฮีโร่ตัวนั้น`, `Win ${SEAL_D_WINS}+ fights in one run: a D Seal of that hero's line`),
      L(`ชนะ ${SEAL_C_WINS}+ และแรงค์สาย ${LINE_RANK_C}: ตรา C`, `${SEAL_C_WINS}+ wins with line rank ${LINE_RANK_C}: a C Seal`),
      L('เข้าคลังตราเองทันที ฟรี (คลังครบ 30 แล้วรอในถาด)', 'Goes straight into your Seal stash, free (with 30 it waits in the tray)'),
    ],
  };
}
/** "Link: 2+ Ice skills in the wearer's build ×1.25 · 4+ ×1.5" (src/sim/tower.ts sealLink) */
export const linkX = (tier: 1 | 2) => `×${SEAL_LINK_P[tier] / ONE}`;
export function sealLinkLine(line?: Line): string {
  const w = line ? lineWord(line) : '';
  const [a, b] = SEAL_LINK_AT;
  return line
    ? L(`ลิงก์: build ของคนใส่มี skill สาย${w} ${a}+ ใบ ตราแรง ${linkX(1)} · ${b}+ ใบ ${linkX(2)}`, `Link: ${a}+ ${w} skills in the wearer's build make it ${linkX(1)} · ${b}+ make it ${linkX(2)}`)
    : L(`ลิงก์: build ของคนใส่มี skill สายเดียวกับตรา ${a}+ ใบ ตราแรง ${linkX(1)} · ${b}+ ใบ ${linkX(2)}`, `Link: ${a}+ skills of the Seal's line in the wearer's build make it ${linkX(1)} · ${b}+ make it ${linkX(2)}`);
}
export function kitFacts(k: TowerKit): Facts {
  return {
    name: `${kitName(k)}${k.line ? ` · ${lineWord(k.line)}` : ''}`,
    does: [kitFx(k), L('ฮีโร่ 1 ตัวใส่ได้ 1 ชิ้น', '1 per hero'), L(`ปีนนับผลสึก 2 ครั้ง (ใหม่ใช้ได้ ${KIT_USES}) · ฝึกไม่สึก`, `A counted climb wears 2 uses (${KIT_USES} when new) · practice wears nothing`)],
    where: ONLY_TOWER(),
    get:
      k.tier === 3
        ? [L('ยังทำเองไม่ได้: มาจากตลาด', 'Cannot be made yet: from the Market')]
        : [inWorkshop(k.tier === 1 ? 'kit1' : 'kit2'), ...(k.tier === 2 && marketOpen ? [L('หรือซื้อในตลาด (ตอนตลาดเปิด)', 'Or buy it in the Market (when it is open)')] : [])],
  };
}
export const supplyFacts = (id: SupplyId): Facts => ({
  name: SUPPLY_NAME[id](),
  does: [supplyFx(id), L('ปีนนับผลใช้แล้วหมดไป · ฝึกไม่เสีย', 'A counted climb uses it up · practice does not')],
  where: ONLY_TOWER(),
  get: [inWorkshop(id)],
});
export type ResId = 'moonstone' | 'wood' | 'ore' | 'crystal' | 'stardust' | 'ticket';
/** Tower equipment is on for this server (the store came with an equipment part): Kit words give way to equipment */
let marketOpen = false;
export const setMarketOpen = (open: boolean) => { marketOpen = open; };

let gearOn = false;
export const setGearOn = (on: boolean) => {
  gearOn = on;
};
export function resFacts(id: ResId): Facts {
  const odds = (r: number) => `${Math.round(CRACK_ODDS[r] * 100)}%`;
  switch (id) {
    case 'moonstone':
      return {
        name: L('หินจันทร์', 'Moonstone'),
        does: [
          L(`Crack: ลองเพิ่มค่าตรา C ทีละ 1 (โอกาส ${odds(3)} ที่ค่า 3 · ${odds(9)} ที่ค่า 9)`, `Crack: try a C Seal's roll +1 (odds ${odds(3)} at roll 3 · ${odds(9)} at roll 9)`),
          L(`ทำให้ตราเรืองแสง ใช้ ${GLOW_MOON} (สวยอย่างเดียว)`, `Make a Seal glow for ${GLOW_MOON} (looks only)`),
        ],
        where: L('ใช้กับตราที่หอฮีโร่ · ไม่มีผลในสนามประลองและแรงค์', 'Spent on Seals in the Hero Hall · never in the Arena or Ranked'),
        get: [
          L(`ปีนนับผลผ่านชั้น 20 (ไม่เกิน ${MOONSTONE_WEEK_CAP} ต่อสัปดาห์)`, `Clear floor 20 in a counted climb (at most ${MOONSTONE_WEEK_CAP} a week)`),
          L('ผ่านชั้น 10 และ 20 ครั้งแรกของซีซั่น', 'First clear of floors 10 and 20 each season'),
        ],
      };
    case 'wood':
      return { name: L('ไม้', 'Wood'), does: [gearOn ? L('อัปเกรดเมือง ทำตั๋วแรงค์ ของใช้ และโคมนำทาง', 'Town upgrades, Ranked tickets, supplies and the guiding lantern') : L('อัปเกรดเมือง ทำตั๋วแรงค์ Kit และของใช้', 'Town upgrades, Ranked tickets, Kit and supplies')], where: L('ใช้ในเมืองและโรงช่าง', 'Spent in the town and the workshop'), get: [L('ส่งฮีโร่ไปลานตัดไม้', 'Send heroes to the lumber yard')] };
    case 'ore':
      return { name: L('แร่', 'Ore'), does: [gearOn ? L('อัปเกรดเมือง ซ่อม ตีบวก และสุ่มค่าพิเศษของอุปกรณ์ หัวใจสำรอง และโคมนำทาง', 'Town upgrades, repairing, upgrading and rerolling equipment, Spare Hearts and the guiding lantern') : L('อัปเกรดเมือง ทำ Kit และหัวใจสำรอง', 'Town upgrades, Kit and Spare Hearts')], where: L('ใช้ในเมืองและโรงช่าง', 'Spent in the town and the workshop'), get: [L('ส่งฮีโร่ไปเหมือง', 'Send heroes to the mine'), L('ปีนนับผลในหอเวท', 'Counted Tower climbs')] };
    case 'crystal':
      return { name: L('คริสตัล', 'Crystal'), does: [gearOn ? L('รับฮีโร่ รับตรา C รวมตรา และ Crack', 'Heroes, C Seals, merging and Crack') : L('รับฮีโร่ ทำ Kit T2 รับตรา C รวมตรา และ Crack', 'Heroes, Kit T2, C Seals, merging and Crack')], where: L('ใช้ในเมือง โรงช่าง และหอฮีโร่', 'Spent in the town, the workshop and the Hero Hall'), get: [L('ส่งฮีโร่ไปศาลเจ้า', 'Send heroes to the shrine')] };
    case 'stardust':
      return { name: L('ผงดาว', 'Stardust'), does: [L('ปลดฮีโร่ใหม่ และบันทึกชุดในห้องเปลี่ยนชุด', 'New heroes, and saving looks in the Dressing Room')], where: L('ใช้ที่หอฮีโร่และห้องเปลี่ยนชุด · ขายไม่ได้', 'Spent in the Hero Hall and the Dressing Room · cannot be sold'), get: [L('เล่นรอบในสนามประลองให้จบ', 'Finish Arena runs')] };
    // owner 2026-12-03: tap the ticket in the top bar to see what it is for and where it comes from
    case 'ticket':
      return {
        name: L('ตั๋วแรงค์', 'Ranked ticket'),
        does: [L('ใช้ 1 ใบต่อการเล่นแรงค์ 1 รอบ · โหมดทั่วไปเล่นฟรีไม่ใช้ตั๋ว', 'One per Ranked run · Casual is free and needs none')],
        where: L(`ใช้ที่หน้าเลือกฮีโร่ โหมดแรงค์ · ถือได้สูงสุด ${TICKET_HOLD} ใบ`, `On the hero pick, Ranked mode · you hold at most ${TICKET_HOLD}`),
        get: [
          L(`ฟรีวันละ ${FREE_RUNS} ใบ (เก็บได้ ${FREE_BANK} วัน)`, `${FREE_RUNS} free a day (kept up to ${FREE_BANK} days)`),
          L(`แรงค์ชนะ ${RANKED_REFUND_WINS}+ ได้ตั๋วคืน`, `${RANKED_REFUND_WINS}+ wins in Ranked gives it back`),
          L(`โหมดทั่วไปชนะ ${CASUAL_TICKET_WINS} ครั้งแรกของวัน ได้ 1 ใบ`, `The day's first ${CASUAL_TICKET_WINS}-win Casual run gives one`),
          L(`ทำเองในเมือง: ไม้ ${TICKET_COST.wood} + แร่ ${TICKET_COST.ore} (วันละ ${TICKET_CRAFT_CAP})`, `Make one in town: ${TICKET_COST.wood} wood + ${TICKET_COST.ore} ore (${TICKET_CRAFT_CAP} a day)`),
        ],
      };
  }
}

// ---------- what the Seal actions do ----------
export const ACTION = {
  merge: () => L(`รวมตราสายเดียวกัน ${MERGE_N} ใบเป็น 1 ใบ: ค่าของใบที่ดีที่สุด +1 (สูงสุด ${MERGE_MAX_ROLL}) ใช้คริสตัล ${MERGE_CRYSTAL}`, `Merge ${MERGE_N} Seals of one line into 1: the best one's roll +1 (max ${MERGE_MAX_ROLL}) for ${MERGE_CRYSTAL} crystal`),
  melt: () => L(`ย่อย: ตราหายไป ได้ผงดาวคืน ${Math.round(DISSOLVE_SHARE * 100)}% ของที่จ่าย`, `Dissolve: the Seal is gone, ${Math.round(DISSOLVE_SHARE * 100)}% of the stardust it cost comes back`),
  crack: () => L('Crack: ลองเพิ่มค่าตรา C ทีละ 1 · พลาดแล้วค่าเท่าเดิม แต่ครั้งถัดไปใช้หินจันทร์ ×2 · ถึง 10 เป็น Bright', 'Crack: try a C Seal +1 roll · a fail keeps the roll and doubles the next Moonstone price · roll 10 makes it Bright'),
  glow: () => L('เรืองแสง: สวยอย่างเดียว ไม่เพิ่มพลัง', 'Glow: looks only, no power'),
};

// ---------- the Tower's rules, one card each ----------
export type RuleId = 'stagger' | 'weak' | 'front' | 'middle' | 'back' | 'carry' | 'fatigue' | 'share' | 'counted' | 'practice' | 'pure' | 'fair' | 'full' | 'hp' | 'atk' | 'link';
export const RULE_IDS: RuleId[] = ['stagger', 'weak', 'front', 'middle', 'back', 'carry', 'fatigue', 'share', 'counted', 'practice', 'pure', 'fair', 'full', 'hp', 'atk', 'link'];
export function ruleFacts(id: RuleId, restEvery = 5): Facts {
  switch (id) {
    case 'hp':
      return { name: STAT.hp.word(), does: [L('พลังชีวิตในหอเวท คิดจาก build ในสมุดฮีโร่ แล้วบวก Kit', 'HP in the Tower: from the Hero Book build, then the Kit on top'), L('ล้มเมื่อเหลือ 0', 'At 0 the hero falls')], where: ONLY_TOWER() };
    case 'atk':
      return { name: STAT.atk.word(), does: [L('คูณดาเมจทุกอย่างของฮีโร่ 100% คือ build เปล่าๆ', "Multiplies all of the hero's damage; 100% is the build alone"), L('Kit เพิ่มได้ รวมแล้วไม่เกิน 130%', 'Kit raises it, up to 130% in all')], where: ONLY_TOWER() };
    case 'link':
      return {
        name: L('ลิงก์ตรา', 'Seal link'),
        does: [
          sealLinkLine(),
          L('นับทุกใบใน build ที่เก็บไว้ในสมุดฮีโร่ (ใบซ้ำก็นับ)', 'Every copy in the Hero Book build counts'),
          L('ใส่ตราให้ฮีโร่ที่ build เล่นสายเดียวกัน เช่น ตราน้ำแข็งกับ build น้ำแข็ง', 'Give a Seal to the hero whose build plays its line, e.g. the Ice Seal to an ice build'),
        ],
        where: ONLY_TOWER(),
      };
    case 'stagger':
      return {
        name: L('เสียหลัก', 'Stagger'),
        does: [
          L('ดาเมจของทีมเติมแถบสีทองใต้เลือดมอนสเตอร์', "Your damage fills the gold bar under the monster's HP"),
          L(`แถบเต็ม = มอนสเตอร์หยุด ${STAGGER_TICKS / TPS} วิ และโดนแรงขึ้น ${pp(STAGGER_TAKE)}`, `Full = the monster stops for ${STAGGER_TICKS / TPS} s and takes +${pp(STAGGER_TAKE)} damage`),
          L('ตราของทีมทำงานตอนนี้ และขัดท่าไม้ตายที่กำลังชาร์จ', 'Your Seals fire now, and an ultimate it is charging is stopped'),
          L(`ตอนมันชาร์จท่าไม้ตาย แถบเต็มเร็วขึ้น ×${BAR_WINDUP / ONE}`, `While it charges an ultimate the bar fills ×${BAR_WINDUP / ONE} faster`),
        ],
      };
    case 'weak':
      return {
        name: L('จุดอ่อนและต้าน', 'Weak and resists'),
        does: [
          L(`สายที่มันแพ้ทาง: เติมแถบเสียหลักเร็วขึ้น ×${BAR_WEAK / ONE}`, `A weak line fills the stagger bar ×${BAR_WEAK / ONE} faster`),
          L(`สายที่มันต้าน: เติมแถบได้แค่ ×${BAR_RESIST / ONE}`, `A resisted line fills it at only ×${BAR_RESIST / ONE}`),
          L('ดาเมจไม่เปลี่ยน', 'Damage does not change'),
        ],
      };
    case 'front':
      return { name: L('ตัวหน้า', 'Front'), does: [L('ท่าส่วนใหญ่ของมอนสเตอร์ตีตัวหน้า', "Most of the monster's moves hit the front hero"), L('ใส่ตัวถึก: สายโล่ ฮีล พิษ หรือหลบ', 'Put a tough one here: shield, heal, poison or dodge lines'), L('ถ้าล้ม ตัวถัดไปขึ้นมาแทน', 'When it falls the next hero moves up')] };
    case 'middle':
      return { name: L('ตัวกลาง', 'Middle'), does: [L('ปลอดภัยที่สุด: โดนเฉพาะท่าที่ตีทุกตัว', 'The safest place: only moves on everyone reach it'), L('ใส่ตัวทำดาเมจที่บาง', 'Put a fragile damage dealer here')] };
    case 'back':
      return { name: L('ตัวหลัง', 'Back'), does: [L('โดนท่าที่ตีทุกตัว และท่าที่กระโดดตีตัวหลัง', 'Hit by moves on everyone and by moves that jump to the back'), L('เหลือ 2 ตัว ตัวกลางกลายเป็นตัวหลัง', 'With 2 heroes left the middle one becomes the back')] };
    case 'carry':
      return { name: L('เลือดติดตัว', 'HP carries'), does: [L('เลือดที่เหลือใช้ต่อในชั้นถัดไป', 'The HP you have left goes on to the next floor'), L(`ผ่านทุก ${restEvery} ชั้น ตัวที่ยังยืนอยู่ฟื้นเต็ม`, `After every ${restEvery}th floor the heroes still standing heal to full`), L('ตัวที่ล้มแล้วล้มจนจบการปีน', 'A fallen hero stays down for the rest of the climb')] };
    case 'fatigue':
      return { name: L('ความล้า', 'Fatigue'), does: [L(`สู้นานเกิน ${TOWER_FATIGUE / TPS} วิ ทุกคนเริ่มเสียเลือดเรื่อยๆ (มอนสเตอร์โดน ×${FATIGUE_MONSTER})`, `After ${TOWER_FATIGUE / TPS} s everyone starts losing HP (the monster ×${FATIGUE_MONSTER})`), L(`ครบ ${MAX_TICKS / TPS} วิยังไม่ชนะ = แพ้ชั้นนั้น`, `No win by ${MAX_TICKS / TPS} s = the floor is lost`)] };
    case 'share':
      return { name: L('แบ่งฮีลและโล่', 'Shared heals and shields'), does: [L(`ฮีลและโล่ที่ฮีโร่ได้จาก skill เพื่อนที่ยืนอยู่ได้ด้วย ${pp(ALLY_SHARE)}`, `A heal or shield from a hero's skills also gives each standing ally ${pp(ALLY_SHARE)}`)] };
    case 'counted':
      return { name: L('ปีนนับผล', 'Counted climb'), does: [L('ได้รางวัลและขึ้นกระดาน', 'Pays rewards and counts on the board'), L('ได้เพิ่มวันละ 1 ครั้ง สะสมได้ 3', '1 more every day, up to 3 kept'), L('Kit สึก 2 · ตราสึก 1 · ของที่ใช้หมดไป', 'Kit wears 2 · each Seal 1 · used supplies are gone')] };
    case 'practice':
      return { name: L('ฝึก', 'Practice'), does: [L('สู้เหมือนกันทุกอย่าง แต่ไม่มีรางวัลและไม่เสียอะไร', 'The same fights, but no rewards and nothing is spent')] };
    case 'pure':
      return { name: 'Pure', does: [L('คิดผลโดยไม่ใช้ Kit และตรา', 'Scored with no Kit and no Seals')] };
    case 'fair':
      return { name: 'Fair', does: [L(`กระดานหลัก: Kit และตราทำงาน แต่โบนัสพลังชีวิตและพลังโจมตีไม่เกิน +${gearPct(BAND_CAP.fair)}%`, `The main board: Kit and Seals work, but the HP and attack bonus stops at +${gearPct(BAND_CAP.fair)}%`)] };
    case 'full':
      return { name: 'Full', does: [L(`โบนัสไม่เกิน +${gearPct(BAND_CAP.full)}% · คิดค่าเฉลี่ยของ 7 ครั้งที่ดีที่สุด`, `The bonus stops at +${gearPct(BAND_CAP.full)}% · the average of your best 7 climbs`)] };
  }
}
