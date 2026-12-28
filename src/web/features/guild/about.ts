// About a hero, for choosing one: play style (with the six strengths of the first Arena's radar), main skill, ultimate. The same card at
// the Guild, in the Arena, on a hero's page and at the hero call. Skill numbers come from the sim; the words are here.
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_NAME, SKILLS } from '../../../sim/skills';
import { LINE_COLORS, skillIcon } from '../../art/assets';
import { everyHTML, factsHTML, kwHTML } from '../../pick/facts';
import { statBarsHTML } from '../../ui/heroStats';
import { esc } from '../../ui/html';
import './about.css';

/** play style in a few words, then one short line; what the ultimate does (no numbers here: those change with balance) */
const WORDS: Record<string, () => [string, string, string]> = {
  assassin: () => [L('ตีทีเดียวจบ', 'One big hit'), L('รวมพลัง แล้วปิดฉากศัตรูที่เลือดน้อย', 'Charges up, then finishes a weak enemy.'), L('ฟันทะลุโล่ ยิ่งศัตรูเสียเลือดมากยิ่งแรง', 'A strike through shields. Stronger the more HP the enemy lost.')],
  duelist: () => [L('หลบแล้วสวน', 'Dodge and counter'), L('ตีเร็วหลายครั้ง หลบแล้วสวนกลับแรง', 'Many fast hits. Dodges, then hits back harder.'), L('skill ทุกใบไวขึ้น และได้แต้มหลบเพิ่ม', 'All skills run faster, with more dodges.')],
  knight: () => [L('กำแพงโล่', 'Shield wall'), L('สะสมโล่ให้หนา แล้วใช้โล่กระแทก', 'Builds a thick shield, then hits with it.'), L('ตีแรงตามโล่ที่มี ศัตรูหลบไม่ได้', 'Hits as hard as the shield is thick. No dodging it.')],
  berserker: () => [L('ยิ่งสู้ยิ่งแรง', 'Never stops'), L('ดูดเลือดจากการตี เก่งเมื่อสู้นาน', 'Heals from hits. Best in long fights.'), L('ไม่ตาย ฟื้นเลือด แล้วตีแรงขึ้น', 'Stays alive, heals, and hits harder.')],
  pyro: () => [L('ไฟซ้อนไฟ', 'Fire on fire'), L('จุดไฟหลายกอง แล้วระเบิดทีเดียว', 'Stacks Burn, then blows it up.'), L('ระเบิดไฟทะลุโล่ และไฟยังไหม้ต่อ', 'The fire explodes through shields and keeps burning.')],
  thornguard: () => [L('หนามพิษ', 'Poison thorns'), L('ใครตีก็ติดพิษ พิษไม่สนโล่', 'Whoever hits them is poisoned. Poison ignores shields.'), L('พิษแรงขึ้นทุกครั้งที่โดนตี ศัตรูฟื้นเลือดไม่ได้', 'Every hit taken adds Poison. The enemy can’t heal.')],
  witch: () => [L('แช่แข็งแล้วทุบ', 'Freeze and smash'), L('หยุดศัตรูไว้ แล้วตีแรงมาก', 'Stops the enemy, then hits very hard.'), L('แช่แข็งศัตรู และการตีครั้งถัดไปแรงมาก', 'Freezes the enemy. The next hit is much stronger.')],
  chrono: () => [L('คุมจังหวะ', 'Controls the pace'), L('ทำให้ศัตรูช้า และตัวเองไวขึ้น', 'Slows the enemy and speeds up their own skills.'), L('skill ทุกใบพร้อมเร็วขึ้น และล้างผลร้าย', 'All skills jump ahead, and bad effects are gone.')],
  luckycat: () => [L('เงินคือพลัง', 'Money is power'), L('ช่วงแรกเบา ยิ่งอัปเกรดยิ่งแรง', 'Weak at first, very strong after upgrades.'), L('ตีแรงตามมูลค่า build และได้โล่', 'Hits as hard as the build is worth, and gives shield.')],
  sage: () => [L('ช้าแต่ชัวร์', 'Slow but strong'), L('ทุกวินาทีที่ผ่านไปยิ่งเก่งขึ้น', 'Every second makes them stronger.'), L('ล้างไฟและพิษ แล้ว skill ทุกใบทำงานพร้อมกัน', 'Clears Burn and Poison, then fires every skill at once.')],
};
/** the ultimate's own rule at its first level, without the small print */
const when = (t: string) => { const s = t.split(' · Lv2')[0].replace(/\s*\([^)]*\)/g, ''); return s.charAt(0).toUpperCase() + s.slice(1); };

/** `own`: this hero's real stats, which replace the type's HP, Attack and Defense bars. `card`: stands in the scene by itself; `bare`: inside a page that already names the hero; else part of the side panel */
export function aboutHTML(t: string, as: '' | 'card' | 'bare' = '', own = ''): string {
  const h = HEROES_BY_ID[t];
  const [style, how, ult] = WORDS[t]();
  const k = { id: h.unique, kind: 'skill' as const, v: '' as const };
  return `<section class="ab ${as}" id="ab-${t}" style="--c:${LINE_COLORS[h.line]}" aria-label="${esc(L(`เกี่ยวกับ${h.name}`, `About ${h.name}`))}">
    ${as === 'bare' ? '' : `<div class="ab-h"><b>${esc(h.name)}</b><span class="hc-t">${esc(LINE_NAME[h.line])}</span></div>`}
    <div class="ab-s"><div class="ab-t"><b>${esc(style)}</b><small>${L('วิธีเล่น', 'Play style')}</small></div><p>${esc(how)}</p>${own}${statBarsHTML(t, !!own)}</div>
    <div class="ab-k"><img src="${skillIcon(h.unique)}" alt=""><div><div class="ab-t"><b>${esc(SKILLS[h.unique].name)} ${everyHTML(k)}</b><small>${L('skill หลัก', 'Main skill')}</small></div>${factsHTML(k, 'card')}${kwHTML(k)}</div></div>
    <div class="ab-k u"><i aria-hidden="true">★</i><div><div class="ab-t"><b>${esc(h.ult.name)}</b><small>${L('ท่าไม้ตาย', 'Ultimate')}</small></div><p>${esc(ult)}</p><p class="ab-w"><span>${L('ใช้เมื่อ', 'When')}</span> ${esc(when(h.ult.trigger))}</p></div></div>
  </section>`;
}
