// Tower equipment screen (docs/design/TOWER_GEAR.md; look: styles/gear.css): the hero and its slots, the stats with a
// preview, the bag by type, and the pages behind it: upgrade, special reroll, what each floor gives, the guiding
// lantern. Shown in the Tower's Gear tab once the server opened equipment (vault.gear). The server owns every piece and
// rolls every die; this file shows its answer and sends the ops.
import { api, type TowerClimbView, type TowerView, type VaultOpReq } from '../../app/api';
import { L } from '../../../shared/i18n';
import { BOSS_DROPS, DROP_ODDS, GEAR_RUNS, GIFT_FLOOR, REPAIR_ORE, REROLL_ORE, REROLL_SURE, UPGRADE, type DropOut, type GearItem } from '../../../shared/gear';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { TOWER_FLOORS, climb as runClimb } from '../../../sim/tower';
import { GEAR_SLOTS, LIGHT_STEP, SPECIAL_ODDS, SPECIAL_STEPS, ZONE_FLOORS, gearFx, specialValue, type GearSet, type GearSlot, type GearSpecial, type GearTier } from '../../../sim/towerGear';
import { mulP, ONE } from '../../../sim/fixed';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { icon } from '../../ui/icons';
import { farm } from '../town/farmUI';
import { baseHp, heroFace, itemAttr, resImg, sealChip, sealOn } from '../town/itemCards';
import { STAT } from '../town/itemFacts';
import { setVault, vault } from '../town/vaultUI';
import { chainOn } from '../chain/chainMode';
import { ZONES } from '../story/storyData';
import { armKey, lookKey, myLook, renderChibi, rollLook, type Arm } from '../../art/chibi';
import { armOf, baseFx, gearName, leftShort, leftText, pctOf, repairText, scrapText, SLOT_WORD, SPECIAL_COL, SPECIAL_WORD, specialFx, TIER_COL } from './gearFacts';

type View = 'main' | 'up' | 'roll' | 'floors' | 'light';
let view: View = 'main';
let hero = '';
let sel = '';
let filter: 'all' | GearSlot = 'all';
let busy = false;
/** the answer of the last upgrade or reroll, shown on its page: [good, words] */
let msg: [boolean, string] | null = null;
/** reroll: keep the special's kind and roll only its number */
let keepKind = true;
let floorSel = 10;
let zoneSel = -1;

const svg = (body: string) => `<svg class="gw-svg" viewBox="0 0 64 64" aria-hidden="true"><g stroke="#3a2b33" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
export const SLOT_ICON: Record<GearSlot, string> = {
  weapon: svg('<path d="M50 6 L58 14 L28 46 L18 36 Z" fill="#d5ddea"/><path d="M54 10 L24 42" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M12 34 L30 52 L26 56 L8 38 Z" fill="#f2c14e"/><path d="M18 46 L8 56" stroke-width="9" fill="none"/><path d="M18 46 L8 56" stroke="#a8774c" stroke-width="4.5" fill="none"/><circle cx="7" cy="57" r="4.5" fill="#ffd572"/>'),
  armour: svg('<path d="M20 8 Q32 18 44 8 L58 16 L54 32 L48 30 L48 52 Q32 62 16 52 L16 30 L10 32 L6 16 Z" fill="#9fb6e6"/><path d="M24 24 Q32 30 40 24 L40 44 Q32 50 24 44 Z" fill="#d5ddea"/><path d="M32 29 L35 35 L41 36 L36.5 40 L38 46 L32 43 L26 46 L27.5 40 L23 36 L29 35 Z" fill="#ffd572" stroke-width="2"/>'),
  charm: svg('<path d="M14 6 Q18 26 32 28 Q46 26 50 6" fill="none" stroke-width="7"/><path d="M14 6 Q18 26 32 28 Q46 26 50 6" fill="none" stroke="#f2c14e" stroke-width="3"/><circle cx="32" cy="43" r="16" fill="#b4b8ff"/><path d="M38 32 A12 12 0 1 0 41 51 A13 13 0 0 1 38 32 Z" fill="#fff3c9" stroke-width="2"/>'),
};
const LANTERN = svg('<path d="M24 10 H40 L44 18 H20 Z" fill="#a8774c"/><path d="M20 18 H44 L42 50 H22 Z" fill="#ffe7a0"/><circle cx="32" cy="34" r="7" fill="#ffd572" stroke-width="2"/><path d="M18 50 H46 V56 H18 Z" fill="#a8774c"/><path d="M32 4 V10" fill="none"/>');

/** equipment is open on this server (the account store has it) */
export const gearOpen = () => !!vault?.gear;
const items = (): GearItem[] => vault?.gear?.items ?? [];
const owned = () => farm?.owned ?? [];
const oreNow = () => Math.floor(farm?.res.ore ?? 0);
const woodNow = () => Math.floor(farm?.res.wood ?? 0);
/** every owned hero, the ones that can climb (a Hero Book Save) first */
function heroes(): string[] {
  const withSave = Object.keys(vault?.saves ?? {}).filter((h) => owned().includes(h));
  return [...withSave, ...owned().filter((h) => !withSave.includes(h))];
}
const heroName = (h: string) => HEROES_BY_ID[h]?.name ?? h;
export const wornOn = (h: string, slot: GearSlot) => items().find((g) => g.on === h && g.slot === slot);
/** a worn weapon as the hero shows it (a broken one gives nothing, so it shows nothing) */
const wornArm = (h: string) => {
  const w = wornOn(h, 'weapon');
  return w && w.left > 0 ? armOf(w) : undefined;
};
/** the hero in its Dressing Room look, with a Tower weapon's ornament and glow (cached per look) */
const faces: Record<string, string> = {};
function gearFace(h: string, arm?: Arm) {
  const seed = myLook(h, 0);
  const k = lookKey(h, seed) + armKey(arm);
  faces[k] ??= renderChibi({ ...rollLook(h, seed), ...(arm ? { arm } : {}) });
  return `<span class="tw-face" aria-hidden="true">${faces[k]}</span>`;
}
/** what a hero wears for the engine's own numbers (broken pieces give nothing) */
export function setOf(h: string, swap?: GearItem): GearSet {
  const set: GearSet = {};
  for (const slot of GEAR_SLOTS) {
    const g = swap?.slot === slot ? swap : wornOn(h, slot);
    if (g && g.left > 0) set[slot] = { tier: g.tier, ...(g.special ? { special: g.special } : {}), ...(g.charm ? { charm: g.charm } : {}) };
  }
  return set;
}
/** tier first, then the special's step */
const score = (g: GearItem) => g.tier * 10 + (g.special?.step ?? 0);
const zoneName = (z: number) => L(ZONES[z].name.th, ZONES[z].name.en);
const bossName = (z: number) => {
  const m = MONSTERS_BY_ID[ZONES[z].boss];
  return m ? L(m.name.th, m.name.en) : '';
};
const floorsWord = (z: number) => L(`ชั้น ${z * ZONE_FLOORS + 1}-${(z + 1) * ZONE_FLOORS}`, `Floors ${z * ZONE_FLOORS + 1}-${(z + 1) * ZONE_FLOORS}`);
const tierPair = (d: { tiers: [GearTier, GearTier]; high: number }) => `T${d.tiers[0]} ${Math.round((1 - d.high) * 100)}% · T${d.tiers[1]} ${Math.round(d.high * 100)}%`;
const dropWord = (f: number) => {
  const d = BOSS_DROPS[f];
  return d.slot ? `${SLOT_WORD[d.slot]()} T${d.tiers[0]} / T${d.tiers[1]}` : L(`T${d.tiers[0]} / T${d.tiers[1]} เลือกประเภทเอง`, `T${d.tiers[0]} / T${d.tiers[1]}, you pick the type`);
};
const sureWord = (f: number) => {
  const d = BOSS_DROPS[f];
  return d.slot ? `${SLOT_WORD[d.slot]()} T${d.sureTier}` : L(`T${d.sureTier} เลือกประเภทเอง`, `T${d.sureTier}, you pick the type`);
};

// ---------- small parts ----------
const cell = (g: GearItem | undefined, slot: GearSlot, cls = '', still = false) => {
  if (!g) return `<span class="gw-cell none ${cls}"><small>${SLOT_WORD[slot]()}</small>${SLOT_ICON[slot]}<small class="muted">${L('ว่าง', 'empty')}</small></span>`;
  const gem = g.special ? `<i class="gw-gem" style="--g:${SPECIAL_COL[g.special.id]}"></i>` : '';
  const body = `${gem}${SLOT_ICON[g.slot]}<b>${esc(gearName(g))}</b><small class="${g.left < 3 ? 'gw-low' : 'gw-ok'}"><em>T${g.tier}</em> ${leftShort(g.left)}</small>`;
  if (still) return `<span class="gw-cell ${cls}${g.left < 1 ? ' broken' : ''}" style="--t:${TIER_COL[g.tier]}">${body}</span>`;
  return `<button class="gw-cell ${cls}${sel === g.id ? ' sel' : ''}${g.left < 1 ? ' broken' : ''}" style="--t:${TIER_COL[g.tier]}" data-a="towerGearSel" data-i="${esc(g.id)}" aria-pressed="${sel === g.id}" aria-label="${esc(`${gearName(g)} T${g.tier} · ${leftText(g.left)}`)}">${body}</button>`;
};
const pips = (n: number, max: number) => `<span class="gw-pips" aria-hidden="true">${Array.from({ length: max }, (_, i) => `<i class="${i < n ? 'on' : i === max - 1 ? 'sure' : ''}"></i>`).join('')}</span>`;
const bar = (n: number, max: number) => `<i class="gw-meter" aria-hidden="true"><u style="width:${Math.min(100, (100 * n) / max)}%"></u></i>`;
const head = (title: string, sub: string) => `<h4 class="gw-head">${title}<small>${sub}</small><button class="small gw-back" data-a="towerGearView" data-i="main">${L('กลับหน้าอุปกรณ์', 'Back to equipment')}</button></h4>`;
const fact = (word: string, value: string, cls = '') => `<div class="gw-fact${cls ? ` ${cls}` : ''}"><small>${word}</small><b>${value}</b></div>`;
const msgHTML = () => (msg ? `<p class="gw-msg ${msg[0] ? 'ok' : 'bad'}" role="status">${esc(msg[1])}</p>` : '');
const oreChip = () => `<span class="gw-ore"${itemAttr('res:ore')}>${resImg('ore')}<b>${oreNow()}</b></span>`;
const where = (g: GearItem) => (g.on ? L(`${heroName(g.on)}ใส่อยู่`, `${heroName(g.on)} wears it`) : L('อยู่ในกระเป๋า ใส่ให้ใครก็ได้', 'In the bag: anyone can wear it'));

// ---------- the main page ----------
function reconcileGear() {
  const hs = heroes();
  if (!hs.includes(hero)) hero = hs[0] ?? '';
  if (!items().some((g) => g.id === sel)) sel = '';
}
function statsHTML(): string {
  const now = gearFx(setOf(hero), 'full');
  const cand = items().find((g) => g.id === sel);
  const preview = cand && cand.on !== hero && cand.left > 0 ? gearFx(setOf(hero, cand), 'full') : now;
  const hp = baseHp(hero) ?? 0;
  const row = (word: string, base: string, value: string, a: number, b: number, color: string) => {
    const d = pctOf(b - a);
    return `<div class="gw-stat"><div><b>${word}</b><span>${base} →</span><b class="gw-now">${value}</b><em class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? `▲${d}%` : d < 0 ? `▼${-d}%` : `+${pctOf(b)}%`}</em></div><i><u style="width:${Math.min(100, 40 + pctOf(b) * 1.3)}%;background:${color}"></u></i></div>`;
  };
  const stag = preview.fight.bar ?? 0;
  const stagNow = now.fight.bar ?? 0;
  const extra = [preview.ration ? L(`ข้าวปั้นฟื้นมากขึ้น ${pctOf(preview.ration)}%`, `Rations heal ${pctOf(preview.ration)}% more`) : '', ...(['weapon', 'armour'] as const).map((s) => { const g = cand && cand.on !== hero && cand.slot === s && cand.left > 0 ? cand : wornOn(hero, s); return g?.special && g.left > 0 ? specialFx(g.special, g.tier) : ''; })].filter(Boolean);
  return `${row(STAT.hp.word(), hp ? String(hp) : '100%', hp ? String(mulP(hp, preview.hpP)) : `${pctOf(preview.hpP)}%`, now.hpP - ONE, preview.hpP - ONE, '#ff6f9a')}
    ${row(STAT.atk.word(), '100%', `${pctOf(preview.atkP)}%`, now.atkP - ONE, preview.atkP - ONE, '#ffd572')}
    ${row(L('แถบเสียหลัก', 'Stagger bar'), '100%', `${100 + pctOf(stag)}%`, stagNow, stag, '#b4b8ff')}
    ${extra.length ? `<ul class="gw-extra">${extra.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
}
const btn = (a: string, i: string, text: string, primary: boolean, disabled = false) => `<button class="${primary ? 'gw-go' : 'small'}" data-a="${a}" data-i="${i}" ${disabled || busy ? 'disabled' : ''}>${text}</button>`;
function selHTML(): string {
  const g = items().find((x) => x.id === sel);
  if (!g) return `<p class="muted">${L('แตะชิ้นเพื่อดูผลก่อนใส่', 'Tap a piece to see what it does')}</p>`;
  const ore = oreNow();
  const wearing = g.on === hero;
  const other = g.on && !wearing ? g.on : '';
  const acts: string[] = [];
  if (g.left < GEAR_RUNS) acts.push(btn('towerGearDo', 'gearRepair', repairText(g.tier), g.left < 1, ore < REPAIR_ORE[g.tier]));
  if (!wearing) acts.push(btn('towerGearDo', 'gearEquip', other ? L(`ย้ายมาให้${heroName(hero)}`, `Move to ${heroName(hero)}`) : L('ใส่ชิ้นนี้', 'Wear this'), g.left > 0, g.left < 1));
  if (g.tier < 3) acts.push(btn('towerGearView', 'up', L('ตีบวก', 'Upgrade'), false));
  if (g.special) acts.push(btn('towerGearView', 'roll', g.next ? L('เลือกค่าพิเศษ', 'Pick a special') : L('สุ่มค่าพิเศษ', 'Reroll special'), false));
  if (g.on) acts.push(btn('towerGearDo', 'gearOff', L('สังเคราะห์กลับเป็นแกน (ฟรี)', 'Synthesise back (free)'), false));
  if (!g.on) acts.push(btn('towerGearDo', 'gearScrap', scrapText(g), false));
  const worn = other ? `<small>${L(`${heroName(other)}ใส่อยู่`, `${heroName(other)} wears it`)}</small>` : '';
  return `<b class="gw-name" style="--t:${TIER_COL[g.tier]}">${esc(gearName(g))} <em>${SLOT_WORD[g.slot]()} T${g.tier}</em></b><span>${esc(baseFx(g))}</span>${g.special ? `<span style="color:${SPECIAL_COL[g.special.id]}">${esc(specialFx(g.special, g.tier))}</span>` : ''}<small class="${g.left < 3 ? 'gw-low' : 'gw-ok'}">${leftText(g.left)}${g.bound ? ` · ${L('ผูกบัญชี', 'bound')}` : vault?.marketOpen && !chainOn() && g.tier >= 2 && !g.on && !g.next ? ` · ${L('ขายในตลาดได้ (ยังไม่เคยใส่)', 'tradable in the market (never worn)')}` : ''}</small>${worn}${g.left < GEAR_RUNS && ore < REPAIR_ORE[g.tier] ? `<small class="gw-low">${L(`แร่ไม่พอซ่อม (มี ${ore})`, `Not enough ore to repair (you have ${ore})`)}</small>` : ''}<div class="gw-acts">${acts.join('')}</div>`;
}
function choicesHTML(): string {
  const cs = vault?.gear?.choices ?? [];
  if (!cs.length) return '';
  const c = cs[0];
  return `<div class="gw-choice"><b>${L(`เลือกช่องของชิ้น T${c.tier}${cs.length > 1 ? ` (รออีก ${cs.length - 1})` : ''}`, `Pick the slot of a T${c.tier} piece${cs.length > 1 ? ` (${cs.length - 1} more)` : ''}`)}</b>${GEAR_SLOTS.map((s) => `<button class="small" data-a="towerGearChoose" data-i="${esc(c.id)}" data-h="${s}" ${busy ? 'disabled' : ''}>${SLOT_ICON[s]}${SLOT_WORD[s]()}</button>`).join('')}</div>`;
}
function mainHTML(): string {
  const gear = vault!.gear!;
  const hs = heroes();
  const seal = hero ? sealOn(hero) : undefined;
  const bag = items().filter((g) => !g.on && (filter === 'all' || g.slot === filter)).sort((a, b) => b.tier - a.tier || (b.special?.step ?? 0) - (a.special?.step ?? 0) || (a.id < b.id ? -1 : 1));
  const tab = (k: 'all' | GearSlot, word: string) => `<button class="gw-tab${filter === k ? ' on' : ''}" aria-pressed="${filter === k}" data-a="towerGearFilter" data-i="${k}">${word} ${items().filter((g) => !g.on && (k === 'all' || g.slot === k)).length}</button>`;
  const parts = GEAR_SLOTS.map((s) => `<span title="${esc(SLOT_WORD[s]())}">${SLOT_ICON[s]}<b>${gear.parts[s]}</b></span>`).join('');
  const lit = gear.light.steps.some((x) => x > 0) || gear.light.cores > 0;
  return `<div class="gw">
    <section class="gw-box gw-hero">
      <div class="gw-slots"><div>${cell(wornOn(hero, 'weapon'), 'weapon')}${cell(wornOn(hero, 'armour'), 'armour')}</div><div class="gw-face">${hero ? gearFace(hero, wornArm(hero)) : ''}<b>${esc(hero ? heroName(hero) : '')}</b></div><div>${cell(wornOn(hero, 'charm'), 'charm')}<span class="gw-cell seal">${seal ? sealChip(seal) : `<small>${L('ตรา', 'Seal')}</small><small class="muted">${L('ว่าง', 'empty')}</small>`}</span></div></div>
      <div class="gw-row"><div class="gw-heroes${hs.length > 3 ? ' many' : ''}">${hs.map((h) => `<button class="gw-h${h === hero ? ' on' : ''}" aria-pressed="${h === hero}" data-a="towerGearHero" data-h="${esc(h)}" aria-label="${esc(heroName(h))}">${heroFace(h)}<span class="gw-hn">${esc(heroName(h))}</span></button>`).join('')}</div>
      <button class="gw-go gw-best" data-a="towerGearBest" ${busy || !hero ? 'disabled' : ''}>${L('ใส่ดีสุด', 'Wear the best')}</button></div>
    </section>
    <section class="gw-box gw-mid">${statsHTML()}<div class="gw-sel">${selHTML()}</div></section>
    <section class="gw-box gw-bag"><h4>${L('กระเป๋า', 'Bag')} <small>${gear.bag.n}/${gear.bag.max}</small>${oreChip()}</h4>${choicesHTML()}
      <div class="gw-tabs">${tab('all', L('ทั้งหมด', 'All'))}${GEAR_SLOTS.map((s) => tab(s, SLOT_WORD[s]())).join('')}</div>
      <div class="gw-grid">${bag.length ? bag.map((g) => cell(g, g.slot, 'mini')).join('') : `<p class="muted">${L('ยังไม่มีของ: ชนะบอสในการปีนนับผล', 'Nothing yet: beat a boss in a counted climb')}</p>`}</div>
      <div class="gw-foot"><p class="gw-parts">${L('วัตถุดิบ', 'Parts')} ${parts}</p><span class="gw-links"><button class="small" data-a="towerGearView" data-i="floors" title="${L('ของแต่ละชั้น', 'What floors give')}">${icon('flag')}${L('ชั้น', 'Floors')}</button>${gear.light.max ? `<button class="small${lit ? ' lit' : ''}" data-a="towerGearView" data-i="light" title="${L('โคมนำทาง', 'Guiding lantern')}">${LANTERN}${L('โคม', 'Lantern')}</button>` : ''}</span></div>
    </section></div>`;
}

// ---------- upgrade ----------
function upHTML(g: GearItem): string {
  const gear = vault!.gear!;
  const top = g.tier === 3;
  const rule = top ? UPGRADE[2] : UPGRADE[g.tier as 1 | 2];
  const cnt = top ? 0 : gear.tries[g.slot][g.tier - 1];
  const sure = cnt + 1 >= rule.sure;
  const parts = gear.parts[g.slot];
  const ore = oreNow();
  const capped = g.tier === 2 && gear.t3Left < 1;
  const why = top ? L('ถึงขั้นสูงสุดแล้ว', 'Already the top tier') : g.next ? L('เลือกค่าพิเศษก่อน', 'Pick a special first') : capped ? L('ใช้สิทธิ์ T3 สัปดาห์นี้ครบแล้ว', 'No T3 upgrades left this week') : parts < 1 ? L('วัตถุดิบไม่พอ', 'Not enough parts') : ore < rule.ore ? L('แร่ไม่พอ', 'Not enough ore') : '';
  const to: GearItem = { ...g, tier: (top ? 3 : g.tier + 1) as GearTier, left: g.left };
  const partCell = `<span class="gw-cell gw-part" style="--t:${TIER_COL[1]}">${SLOT_ICON[g.slot]}<b>${L('วัตถุดิบ 1', '1 part')}</b><small class="gw-low">${L('พลาดแล้วแตก', 'lost on a miss')}</small></span>`;
  const capWord = g.tier === 2 ? L(`T3 เหลือสิทธิ์สัปดาห์นี้ ${gear.t3Left} จาก 3 ชิ้น`, `${gear.t3Left} of 3 T3 upgrades left this week`) : L('T1 → T2 ไม่จำกัดต่อสัปดาห์', 'T1 → T2 has no weekly limit');
  return `<div class="gw gw-page">
    <section class="gw-box">${head(L('ตีบวก', 'Upgrade'), '')}
      ${g.slot === 'weapon' && g.on && g.left > 0 && !top ? `<div class="gw-big gw-looks" title="${esc(L('อาวุธบนตัวฮีโร่ ตอนนี้ → หลังตีบวก', 'The weapon on the hero: now → after'))}">${gearFace(g.on, armOf(g))}<b class="gw-arrow">→</b>${gearFace(g.on, armOf(to))}</div>` : `<div class="gw-big">${cell(g, g.slot, '', true)}</div>`}
      <b class="gw-name" style="--t:${TIER_COL[g.tier]}">${esc(gearName(g))} <em>${SLOT_WORD[g.slot]()} T${g.tier}</em></b>
      <span>${esc(baseFx(g))}</span>${g.special ? `<span style="color:${SPECIAL_COL[g.special.id]}">${esc(specialFx(g.special, g.tier))}</span>` : ''}
      <small>${esc(where(g))}</small>
      <p class="gw-note">${L('ชิ้นหลักไม่หาย ถ้าพลาดเสียแค่วัตถุดิบ 1 ชิ้นของประเภทนี้', 'The piece is never lost: a miss only burns 1 part of its type')}</p>
    </section>
    <section class="gw-box gw-forge">
      <div class="gw-flow">${cell(g, g.slot, 'gw-from', true)}<b class="gw-plus">+</b>${partCell}<b class="gw-arrow">→</b>${cell(to, g.slot, `gw-to${msg?.[0] ? ' won' : ''}`, true)}</div>
      ${top ? '' : `<div class="gw-toFx"><span>${esc(baseFx(to))}</span>${to.special ? `<span style="color:${SPECIAL_COL[to.special.id]}">${esc(specialFx(to.special, to.tier))}</span>` : ''}</div>`}
      ${top ? '' : `<div class="gw-sure"><span>${L('การันตี', 'Sure on')}</span><span>${L(`ตีแล้ว ${cnt}/${rule.sure}`, `${cnt}/${rule.sure} tries`)}</span></div>${pips(cnt, rule.sure)}`}
      ${msgHTML()}
      <button class="gw-go gw-hit" data-a="towerGearUp" ${why || busy ? 'disabled' : ''}>${why || L(`ตีบวก · แร่ ${rule.ore}`, `Upgrade · ${rule.ore} ore`)}</button>
    </section>
    <section class="gw-box gw-facts"><h4>${L('ก่อนกด', 'Before you press')}${oreChip()}</h4>
      ${top ? '' : fact(L('โอกาสสำเร็จครั้งนี้', 'Chance this time'), sure ? L('100% (การันตี)', '100% (sure)') : `${Math.round(rule.odds * 100)}%`, sure ? 'gold' : '')}
      ${top ? '' : fact(L('ใช้ครั้งละ', 'Each try'), L(`วัตถุดิบ 1 · แร่ ${rule.ore}`, `1 part · ${rule.ore} ore`))}
      ${fact(L(`วัตถุดิบ${SLOT_WORD[g.slot]()}ที่มี`, `${SLOT_WORD[g.slot]()} parts`), String(parts), parts < 1 ? 'low' : '')}
      ${fact(capWord, L('ตัวนับอยู่กับบัญชี แยกตามประเภท ปิดเกมไม่หาย', 'The count stays on your account, per type'))}
      <p class="gw-note">${L('ได้วัตถุดิบจากการแยกชิ้นซ้ำ: T1 = 1, T2 = 3, T3 = 9', 'Parts come from taking spare pieces apart: T1 = 1, T2 = 3, T3 = 9')}</p>
    </section></div>`;
}

// ---------- special reroll ----------
function rollHTML(g: GearItem): string {
  const s = g.special!;
  const ore = oreNow();
  const cost = REROLL_ORE[g.tier];
  const ladder = (id: GearSpecial) =>
    `<div class="gw-ladder">${Array.from({ length: SPECIAL_STEPS }, (_, i) => `<span class="${id === s.id && i === s.step ? 'cur' : ''}${i === SPECIAL_STEPS - 1 ? ' top' : ''}"><b>${id === 'front' || id === 'low' ? '−' : '+'}${pctOf(specialValue(id, g.tier, i))}%</b><small>${L(`โอกาส ${SPECIAL_ODDS[i]}%`, `${SPECIAL_ODDS[i]}%`)}</small></span>`).join('')}</div>`;
  const n = g.next;
  const better = n ? specialValue(n.id, g.tier, n.step) > specialValue(s.id, g.tier, s.step) || (n.id !== s.id && n.step > s.step) : false;
  const why = ore < cost ? L('แร่ไม่พอ', 'Not enough ore') : '';
  return `<div class="gw gw-page two">
    <section class="gw-box">${head(L('สุ่มค่าพิเศษ', 'Reroll special'), '')}
      <div class="gw-big">${cell(g, g.slot, '', true)}</div>
      <b class="gw-name" style="--t:${TIER_COL[g.tier]}">${esc(gearName(g))} <em>${SLOT_WORD[g.slot]()} T${g.tier}</em></b>
      <small>${esc(where(g))}</small>
      <span>${esc(baseFx(g))}</span>
      <span style="color:${SPECIAL_COL[s.id]}">${esc(specialFx(s, g.tier))}</span>
      <p class="gw-note">${L('ค่าพื้นฐานไม่เปลี่ยน สุ่มแค่ค่าพิเศษ ตัวเลขยิ่งดียิ่งหายาก', 'The base never changes: only the special is rolled, and the better the rarer')}</p>
    </section>
    <section class="gw-box gw-roll"><h4>${esc(SPECIAL_WORD[s.id]())} T${g.tier}${oreChip()}</h4>
      ${ladder(s.id)}
      <div class="gw-vs"><div><small>${L('ค่าเดิม', 'Now')}</small><b style="color:${SPECIAL_COL[s.id]}">${esc(specialFx(s, g.tier))}</b></div><div class="${n ? (better ? 'up' : 'down') : ''}"><small>${L('ค่าใหม่', 'New')}${n ? (better ? ` · ▲ ${L('ดีกว่า', 'better')}` : ` · ▼ ${L('ไม่ดีกว่า', 'not better')}`) : ''}</small><b>${n ? esc(specialFx(n, g.tier)) : L('ยังไม่ได้สุ่ม', 'not rolled yet')}</b></div></div>
      ${n ? `<div class="gw-acts gw-hit"><button class="small" data-a="towerGearPick" data-i="keep" ${busy ? 'disabled' : ''}>${L('เก็บค่าเดิม', 'Keep the old')}</button><button class="gw-go" data-a="towerGearPick" data-i="take" ${busy ? 'disabled' : ''}>${L('เอาค่าใหม่', 'Take the new')}</button></div>` : ''}
      ${msgHTML()}
      <button class="gw-keep${keepKind ? ' on' : ''}" data-a="towerGearKeep" aria-pressed="${keepKind}">${keepKind ? L('✓ คงแบบเดิม สุ่มแค่เลข', '✓ Keep the kind, roll the number') : L('สุ่มทั้งแบบและเลข (แตะเพื่อคงแบบเดิม)', 'Rolls the kind and the number (tap to keep the kind)')}</button>
      <div class="gw-sure"><span>${L('การันตีเลขสูงสุด', 'Best number sure on')}</span><span>${g.rolls}/${REROLL_SURE}</span></div>${bar(g.rolls, REROLL_SURE)}
      ${n ? '' : `<button class="gw-go gw-hit" data-a="towerGearRoll" ${why || busy ? 'disabled' : ''}>${why || L(`สุ่ม · ${cost} แร่`, `Roll · ${cost} ore`)}</button>`}
    </section></div>`;
}

// ---------- what each floor gives ----------
function floorsHTML(t: TowerView | null): string {
  const gear = vault!.gear!;
  const oreFloors = t?.rules.oreFloors ?? 19;
  const orePer = t?.rules.orePerFloor ?? 2;
  const look = (n: number) => `${floorSel === n ? ' on' : ''}" aria-pressed="${floorSel === n}" data-a="towerGearFloor" data-i="${n}`;
  const zones = [3, 2, 1, 0].map((z) => {
    const s = z * ZONE_FLOORS + 1;
    const bn = s + ZONE_FLOORS - 1;
    const c = gear.clears[bn] ?? { n: 0, sure: BOSS_DROPS[bn].sure };
    const fl = [0, 1, 2, 3].map((i) => `<button class="gw-f${look(s + i)}"><b>${L(`ชั้น ${s + i}`, `F${s + i}`)}</b><small>${s + i <= oreFloors ? `${resImg('ore')}+${orePer}` : ''}${s + i === GIFT_FLOOR && !gear.gift ? ' 🎁' : ''}</small></button>`).join('');
    const slot = BOSS_DROPS[bn].slot;
    return `<div class="gw-zrow">${fl}<button class="gw-f gw-fboss${look(bn)}">${slot ? SLOT_ICON[slot] : SLOT_ICON.weapon}<span><b>${L(`ชั้น ${bn}`, `F${bn}`)} · ${esc(bossName(z))}</b><small>${esc(dropWord(bn))}</small><span class="gw-sure"><span>${L('การันตี', 'Sure')}</span><span>${c.n}/${c.sure}</span></span>${bar(c.n, c.sure)}</span></button></div>`;
  }).join('');
  const n = floorSel;
  const z = Math.floor((n - 1) / ZONE_FLOORS);
  const rows: [string, string][] = [];
  if (n <= oreFloors) rows.push([L(`แร่ +${orePer}`, `Ore +${orePer}`), L('ทุกครั้งที่ผ่านชั้นนี้ในการไต่นับผล', 'every time a counted climb clears this floor')]);
  const d = BOSS_DROPS[n];
  if (d) {
    const c = gear.clears[n] ?? { n: 0, sure: d.sure };
    rows.push([dropWord(n), L(`ชนะบอสในการไต่นับผล ดรอป ${DROP_ODDS * 100}% · ถ้าดรอป: ${tierPair(d)}`, `a counted climb that beats the boss drops ${DROP_ODDS * 100}% of the time · if it drops: ${tierPair(d)}`)]);
    rows.push([L(`การันตีชั้น ${n}: ${c.n}/${c.sure}`, `Sure on F${n}: ${c.n}/${c.sure}`), L(`ชนะชั้นนี้ครบ ${c.sure} ครั้งได้ ${sureWord(n)} แน่นอน แล้วเริ่มนับใหม่`, `beat it ${c.sure} times for a certain ${sureWord(n)}, then the count starts again`)]);
  }
  if (n === GIFT_FLOOR) rows.push([L('เลือกอุปกรณ์ T1 1 ชิ้น', 'Pick 1 T1 piece'), gear.gift ? L('ได้ไปแล้ว (ครั้งเดียวต่อบัญชี)', 'already taken (once per account)') : L('ผ่านครั้งแรก ครั้งเดียวต่อบัญชี ได้ก่อนเจอบอสตัวแรก', 'the first clear, once per account, before the first boss')]);
  if (t?.rules.firstClearMoon.includes(n)) rows.push([L('หินจันทร์ 1 ก้อน', '1 Moonstone'), L('ผ่านครั้งแรกของซีซั่น', 'the first clear of the season')]);
  if (n === (t?.rules.moonFloor ?? 20)) rows.push([L('หินจันทร์รายสัปดาห์', 'Weekly Moonstone'), L('ผ่านชั้นนี้ในการไต่นับผล คิดจากมอนสเตอร์เต็มแรง (ไม่นับโคม)', 'a counted climb that clears it at full strength (the lantern does not count)')]);
  const steps = gear.light.steps[z];
  if (steps) rows.push([L(`โคม ${steps}/${gear.light.max}`, `Lantern ${steps}/${gear.light.max}`), L(`มอนสเตอร์${floorsWord(z)}อ่อนลง ${pctOf(LIGHT_STEP * steps)}%`, `monsters on ${floorsWord(z).toLowerCase()} are ${pctOf(LIGHT_STEP * steps)}% weaker`)]);
  return `<div class="gw gw-page two">
    <section class="gw-box gw-map">${head(L('ของแต่ละชั้น', 'What floors give'), L('แตะชั้นเพื่อดูว่าได้อะไร', 'tap a floor'))}<div class="gw-zones">${zones}</div></section>
    <section class="gw-box gw-facts"><h4>${L(`ชั้น ${n}`, `Floor ${n}`)} <small>${d ? esc(bossName(z)) : `${esc(zoneName(z))} · ${L('มอนสเตอร์เปลี่ยนทุกวัน', 'monsters change every day')}`}</small></h4>
      ${rows.map(([a, b]) => fact(b, a)).join('')}
      ${rows.length ? '' : `<p class="muted">${L('ชั้นนี้ไม่มีรางวัลเพิ่ม', 'No extra reward on this floor')}</p>`}
    </section></div>`;
}

// ---------- the guiding lantern ----------
function lightHTML(): string {
  const gear = vault!.gear!;
  const lt = gear.light;
  if (zoneSel < 0) zoneSel = Math.max(0, lt.shards.indexOf(Math.max(...lt.shards)));
  const z = zoneSel;
  const n = lt.steps[z];
  const need: [string, number, number, string][] = [
    [L('เศษแสง', 'Light shards'), lt.shards[z], lt.cost.shards, L('ผ่านชั้นในโซนที่หยุด และตีมอนสเตอร์ที่หยุดคุณให้เลือดลด', 'clear floors in the zone you stop in and hurt the monster that stops you')],
    [L('แกนแสง', 'Light core'), lt.cores, lt.cost.core, L(`จบรันสนาม สู้อย่างน้อย ${lt.coreFights} ไฟต์ ไม่ต้องชนะ (วันละ 1)`, `finish an Arena run of ${lt.coreFights}+ fights, win or lose (1 a day)`)],
    [L('ไม้', 'Wood'), woodNow(), lt.cost.wood, L('เมือง', 'the town')],
    [L('แร่', 'Ore'), oreNow(), lt.cost.ore, L('เมือง', 'the town')],
  ];
  const full = n >= lt.max;
  const ok = !full && need.every((x) => x[1] >= x[2]);
  const zb = (i: number) => `<button class="gw-zone${i === z ? ' on' : ''}" aria-pressed="${i === z}" data-a="towerGearZone" data-i="${i}"><b>${floorsWord(i)} <small>${esc(bossName(i))}</small></b><span class="${lt.steps[i] ? 'gw-ok' : 'muted'}">${lt.steps[i] ? L(`โคม ${lt.steps[i]}/${lt.max}`, `Lantern ${lt.steps[i]}/${lt.max}`) : L('ยังไม่มีโคม', 'no lantern')}</span></button>`;
  return `<div class="gw gw-page">
    <section class="gw-box">${head(`${LANTERN}${L('โคมนำทาง', 'Guiding lantern')}`, '')}
      <p class="gw-lead">${L('ทำโคมเอง ให้มอนสเตอร์โซนที่ติดอ่อนลงทีละขั้น', 'Make a lantern to weaken the monsters of a zone you are stuck in, one step at a time')}</p>
      <div class="gw-zlist">${[0, 1, 2, 3].map(zb).join('')}</div>
    </section>
    <section class="gw-box gw-forge"><h4>${floorsWord(z)} · ${esc(bossName(z))}</h4>
      ${fact(L('มอนสเตอร์โซนนี้อ่อนลง (เลือดและโจมตี)', 'Monsters of this zone weaker (HP and attack)'), `${pctOf(LIGHT_STEP * n)}%`, 'gold')}
      <div class="gw-sure"><span>${L('ขั้นโคม · ชนะบอสโซนนี้ในการไต่นับผลใช้ไป 1 ขั้น', 'Steps · beating this zone boss in a counted climb burns one')}</span><span>${n}/${lt.max}</span></div>${pips(n, lt.max)}
      <div class="gw-need">${need.map(([w, have, max, from]) => `<div><span>${w}</span><b class="${have >= max ? 'gw-ok' : 'gw-low'}">${have}/${max}</b><small>${from}</small></div>`).join('')}</div>
      ${msgHTML()}
      <button class="gw-go gw-hit" data-a="towerGearLight" data-i="${z}" ${ok && !busy ? '' : 'disabled'}>${full ? L('โคมเต็มแล้ว', 'The lantern is full') : ok ? L('ทำโคมหนึ่งขั้น', 'Make one step') : L('ของยังไม่ครบ', 'Not everything yet')}</button>
    </section>
    <section class="gw-box gw-facts"><h4>${L('กระดานนับอะไร', 'What the boards count')}</h4>
      ${fact(L('ไม่นับอุปกรณ์และตรา', 'no equipment, no Seals'), 'Pure')}
      ${fact(L('นับค่าพื้นฐานไม่เกิน T2 ไม่นับค่าพิเศษ', 'base up to T2, no specials'), L('Fair (กระดานหลัก)', 'Fair (main board)'))}
      ${fact(L('นับทุกอย่างที่ใส่', 'everything worn'), 'Full')}
      ${fact(L('ผ่านชั้นและดรอปนับตามปกติ แต่คะแนนทุกช่องและหินจันทร์รายสัปดาห์คิดจากมอนสเตอร์เต็มแรง', 'floors and drops count as usual, but every board column and the weekly Moonstone use full-strength monsters'), L('ใช้โคม', 'With a lantern'))}
    </section></div>`;
}

export function gearScreenHTML(t: TowerView | null = null): string {
  reconcileGear();
  const g = items().find((x) => x.id === sel);
  if ((view === 'up' && !g) || (view === 'roll' && !g?.special)) view = 'main';
  if (view === 'up') return upHTML(g!);
  if (view === 'roll') return rollHTML(g!);
  if (view === 'floors') return floorsHTML(t);
  // (no lantern on chain: max 0)
  if (view === 'light' && vault?.gear?.light.max) return lightHTML();
  return mainHTML();
}
/** back to the equipment page (the Gear tab opened again) */
/**
 * Open the equipment screen. From a hero card's empty slot ("+ Weapon") it opens on that hero, showing that slot's
 * pieces, so the piece goes on the hero the player meant (not the one picked last time).
 */
export function gearHome(forHero?: string, slot?: string): void {
  view = 'main';
  msg = null;
  if (forHero) {
    hero = forHero;
    sel = '';
  }
  if (slot && GEAR_SLOTS.includes(slot as GearSlot)) filter = slot as GearSlot;
  else if (forHero) filter = 'all';
}

// ---------- after a counted climb ----------
let bareFor = '';
let bareReached = -1;
/** how far the same team would have climbed without its equipment (the browser runs it again: deterministic) */
function bareReach(c: TowerClimbView): number {
  const key = `${c.day}:${c.seed}:${c.climb.reached}`;
  if (bareFor === key) return bareReached;
  bareFor = key;
  bareReached = -1;
  if (!c.floorsFull?.length || !c.team.heroes.some((h) => h.gear && Object.keys(h.gear).length)) return -1;
  try {
    const heroes = c.team.heroes.map((h) => ({ ...h, gear: {} })) as typeof c.team.heroes;
    bareReached = runClimb({ ...c.team, heroes }, c.floorsFull, c.seed, { band: 'full', ...(c.light ? { light: c.light } : {}) }).reached;
  } catch {
    bareReached = -1;
  }
  return bareReached;
}
/** the team hero this piece helps most (an empty or broken slot first, then the biggest step up) */
function bestFor(g: GearItem, team: string[]): string {
  let best = '';
  let gain = 0;
  for (const h of team) {
    const w = wornOn(h, g.slot);
    const d = !w || w.left < 1 ? 100 + score(g) : score(g) - score(w);
    if (d > gain) [best, gain] = [h, d];
  }
  return best;
}
/** the climb's equipment rewards as short chips (boss drops, gift, light shards) for the end-of-climb card */
export function gearRewardChips(c: TowerClimbView): string[] {
  const out: string[] = [];
  for (const d of c.rewards.gear ?? []) {
    if ('item' in d) {
      const g = items().find((x) => x.id === d.item.id) ?? d.item;
      out.push(`<span class="tw-rw tw-gear">${cell(g, g.slot, 'mini', true)}<b style="color:${TIER_COL[g.tier]}">${esc(gearName(g))} · T${g.tier}</b></span>`);
    } else if ('parts' in d) out.push(`<span class="tw-rw">${SLOT_ICON[d.slot]}<b>${L(`วัตถุดิบ${SLOT_WORD[d.slot]()} +${d.parts}`, `${SLOT_WORD[d.slot]()} parts +${d.parts}`)}</b></span>`);
    else out.push(`<span class="tw-rw">${SLOT_ICON.weapon}<b>${L(`อุปกรณ์ T${d.tier} (เลือกประเภทเอง)`, `T${d.tier} equipment (you pick the type)`)}</b></span>`);
  }
  const lit = c.rewards.light;
  if (lit?.shards) out.push(`<span class="tw-rw">${LANTERN}<b>${L(`เศษแสง +${lit.shards}`, `Light shards +${lit.shards}`)}</b></span>`);
  return out;
}
export function climbGearHTML(c: TowerClimbView): string {
  if (!gearOpen() || !c.counted) return '';
  const gear = vault!.gear!;
  const team = c.team.heroes.map((h) => h.build.hero);
  const out: string[] = [];
  const bare = bareReach(c);
  // the browser only has the floors the climb met: a team that gets past them without equipment may go further still
  const more = bare >= 0 && bare >= c.floorsFull.length && c.floorsFull.length < TOWER_FLOORS;
  const bareWord = more ? L(`ชั้น ${bare} ขึ้นไป`, `F${bare}+`) : L(`ชั้น ${bare}`, `F${bare}`);
  if (bare >= 0) out.push(`<div class="gw-rhelp"><h5>${L('อุปกรณ์ช่วยเท่าไร', 'What the equipment did')}</h5><span><small>${L('ไม่ใส่อุปกรณ์', 'Without it')}</small><b>${bareWord}</b></span><b class="gw-arrow">→</b><span class="${c.climb.reached > bare ? 'up' : ''}"><small>${L('ใส่อุปกรณ์', 'With it')}</small><b>${L(`ชั้น ${c.climb.reached}`, `F${c.climb.reached}`)}</b></span></div>`);
  const drops = c.rewards.gear ?? [];
  const rows = drops.map((d: DropOut) => {
    const from = d.floor === GIFT_FLOOR && !BOSS_DROPS[d.floor] ? L(`ผ่านชั้น ${d.floor} ครั้งแรก`, `First F${d.floor} clear`) : L(`บอสชั้น ${d.floor} ดรอป`, `F${d.floor} boss dropped`);
    const sure = d.sure && BOSS_DROPS[d.floor] ? ` · ${L('การันตี', 'sure')}` : '';
    if ('item' in d) {
      const g = items().find((x) => x.id === d.item.id) ?? d.item;
      const to = g.on ? '' : bestFor(g, team);
      const act = g.on ? `<small class="gw-ok">✓ ${L(`${heroName(g.on)}ใส่แล้ว`, `${heroName(g.on)} wears it`)}</small>` : to ? `<button class="gw-go" data-a="towerGearWear" data-i="${esc(g.id)}" data-h="${esc(to)}" ${busy ? 'disabled' : ''}>${L(`ใส่ให้${heroName(to)}`, `Give it to ${heroName(to)}`)}</button>` : `<small class="muted">${L('อยู่ในกระเป๋า', 'In the bag')}</small>`;
      return `<div class="gw-rdrop">${cell(g, g.slot, 'mini', true)}<span><small>${from}${sure}</small><b style="color:${TIER_COL[g.tier]}">${esc(gearName(g))} · ${SLOT_WORD[g.slot]()} T${g.tier}</b><small>${esc(baseFx(g))}${g.special ? ` · ${esc(specialFx(g.special, g.tier))}` : ''}</small></span>${act}</div>`;
    }
    if ('parts' in d) return `<div class="gw-rdrop">${SLOT_ICON[d.slot]}<span><small>${from}${sure}</small><b>${L(`กระเป๋าเต็ม: ได้วัตถุดิบ${SLOT_WORD[d.slot]()} +${d.parts}`, `Bag full: ${SLOT_WORD[d.slot]()} parts +${d.parts}`)}</b></span></div>`;
    const waiting = gear.choices.some((x) => x.id === d.choice);
    return `<div class="gw-rdrop">${SLOT_ICON.weapon}<span><small>${from}${sure}</small><b>${L(`T${d.tier} เลือกประเภทเอง`, `T${d.tier}: you pick the type`)}</b></span>${waiting ? `<button class="gw-go" data-a="towerGearGo" data-i="main">${L('เลือกประเภท', 'Pick the type')}</button>` : `<small class="gw-ok">✓</small>`}</div>`;
  });
  // bosses beaten without a drop: how close the sure drop is now
  const missed = Object.keys(BOSS_DROPS).map(Number).filter((f) => c.climb.reached >= f && !drops.some((d) => d.floor === f));
  const near = missed.map((f) => { const k = gear.clears[f]; return k ? L(`บอสชั้น ${f} ไม่ดรอป · การันตีชั้น ${f} เป็น ${k.n}/${k.sure}`, `F${f} boss dropped nothing · F${f} sure count ${k.n}/${k.sure}`) : ''; }).filter(Boolean);
  if (rows.length || near.length) out.push(`<div class="gw-rdrops">${rows.join('')}${near.map((x) => `<small class="muted">${x}</small>`).join('')}</div>`);
  // the team's pieces after the climb
  const broken = items().filter((g) => g.on && team.includes(g.on) && g.left < 1);
  const repair = broken.reduce((a, g) => a + REPAIR_ORE[g.tier], 0);
  const state = team.map((h) => {
    const worn = GEAR_SLOTS.map((s) => wornOn(h, s)).filter((g): g is GearItem => !!g);
    if (!worn.length) return `<div><b>${esc(heroName(h))}</b><small class="muted">${L('ไม่ได้ใส่อุปกรณ์', 'no equipment')}</small></div>`;
    const down = worn.filter((g) => g.left < 1);
    const min = Math.min(...worn.map((g) => g.left));
    return `<div><b>${esc(heroName(h))}</b>${down.length ? `<small class="gw-low">${esc(down.map((g) => gearName(g)).join(', '))} ${L('พัง · ต้องซ่อม', 'broken · needs a repair')}</small>` : `<small class="${min < 3 ? 'gw-low' : 'gw-ok'}">${L(`เหลือน้อยสุด ${min}/${GEAR_RUNS} รัน · พร้อม`, `lowest ${min}/${GEAR_RUNS} climbs · ready`)}</small>`}</div>`;
  });
  out.push(`<div class="gw-rstate"><h5>${L('สภาพหลังไต่', 'After the climb')}</h5>${state.join('')}${broken.length ? `<button class="small" data-a="towerGearFix" data-h="${esc(team.join(','))}" ${busy || oreNow() < repair ? 'disabled' : ''}>${L(`ซ่อมที่พัง · ${repair} แร่`, `Repair the broken · ${repair} ore`)}</button>` : ''}</div>`);
  const lit = c.rewards.light;
  if (lit) out.push(`<div class="gw-rlight">${LANTERN}<span><b>${L(`เศษแสง +${lit.shards}`, `Light shards +${lit.shards}`)}</b><small>${floorsWord(lit.zone)} · ${L(`มี ${gear.light.shards[lit.zone]}/${gear.light.cost.shards} สำหรับโคมขั้นต่อไป`, `${gear.light.shards[lit.zone]}/${gear.light.cost.shards} for the next lantern step`)}</small></span><button class="small" data-a="towerGearGo" data-i="light" data-z="${lit.zone}">${L('โคมนำทาง', 'Lantern')}</button></div>`);
  return `<div class="gw-result">${out.join('')}</div>`;
}

// ---------- actions ----------
const ERR_TH: Record<string, string> = {
  'could not save, try again': 'บันทึกไม่สำเร็จ ลองอีกครั้งนะ', 'the last roll is still being saved': 'กำลังบันทึกครั้งก่อนอยู่ รอสักครู่นะ',
  'bag full': 'กระเป๋าเต็ม', 'not enough ore': 'แร่ไม่พอ', 'not worn out': 'ยังไม่สึก', 'worn': 'ใส่อยู่ ถอดก่อน', 'hero not owned': 'ยังไม่มีฮีโร่ตัวนี้', 'no such item': 'ไม่พบชิ้นนี้', 'pick a special first': 'เลือกค่าพิเศษก่อน',
  'not enough parts': 'วัตถุดิบไม่พอ', 'weekly T3 limit': 'ใช้สิทธิ์ T3 สัปดาห์นี้ครบแล้ว', 'top tier': 'ขั้นสูงสุดแล้ว', 'no special': 'ชิ้นนี้ไม่มีค่าพิเศษ', 'nothing to pick': 'ยังไม่ได้สุ่ม',
  'lantern full': 'โคมเต็มแล้ว', 'not enough light shards': 'เศษแสงไม่พอ', 'no light core': 'ไม่มีแกนแสง', 'not enough wood': 'ไม้ไม่พอ',
};
const gearErr = (e: unknown) => {
  const m = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = m ? m[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  return L(ERR_TH[why] ?? why, why);
};
const newRid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
/**
 * An upgrade or reroll keeps its request id until the server has answered it: a retry after a lost answer sends the
 * same id, so the server gives back the first result instead of rolling (and charging) again.
 */
let pendingRoll: { key: string; op: VaultOpReq } | null = null;
/** the last request got no clear answer (network, 5xx): its id stays pending */
let noAnswer = false;
let lastRes: Awaited<ReturnType<typeof api.vaultOps>>['gearRes'];
async function send(ops: VaultOpReq[]): Promise<string> {
  if (busy) return '';
  busy = true;
  lastRes = undefined;
  noAnswer = false;
  const pid = M.playerId();
  try {
    const before = vault?.gear?.parts;
    const v = await api.vaultOps(pid, ops);
    if (pid !== M.playerId()) return '';
    setVault(v);
    lastRes = v.gearRes;
    if (farm && typeof v.ore === 'number') farm.res.ore = v.ore;
    if (farm && typeof v.wood === 'number') farm.res.wood = v.wood;
    const scrapped = ops.some((o) => o.op === 'gearScrap');
    return scrapped && before && v.gear && GEAR_SLOTS.some((s) => v.gear!.parts[s] > before[s]) ? L('แยกเป็นวัตถุดิบแล้ว', 'Taken apart into parts') : '';
  } catch (e) {
    // no answer, or a server / gateway error that may come after the roll was saved: the retry keeps the id
    // (409 busy: the server is still saving this account's last roll, so that one is not settled either)
    const msg = e instanceof Error ? e.message : String(e);
    noAnswer = !/^4\d\d /.test(msg) || /^409 .*"code":"busy"/.test(msg);
    return gearErr(e);
  } finally {
    busy = false;
  }
}
/**
 * Send an upgrade / reroll. The server remembers only its last roll, so an earlier roll that got no answer is sent
 * again first (same id: the server gives back its result or makes it once) before a different one may go.
 */
async function sendRoll(key: string, op: VaultOpReq): Promise<string> {
  if (busy) return '';
  if (pendingRoll && pendingRoll.key !== key) {
    const err = await send([pendingRoll.op]);
    if (noAnswer) return err;
    pendingRoll = null;
    return L('ได้ผลของครั้งก่อนที่ค้างไว้แล้ว ลองกดอีกครั้ง', 'The earlier roll is settled now: press again');
  }
  if (!pendingRoll) pendingRoll = { key, op: { ...op, rid: newRid() } as VaultOpReq };
  const err = await send([pendingRoll.op]);
  // a server answer (good or refused) frees the id; a lost one keeps it for the retry
  if (!noAnswer) pendingRoll = null;
  return err;
}
/** the best working piece per slot for the hero (never takes another hero's piece) */
function bestOps(h: string): VaultOpReq[] {
  const ops: VaultOpReq[] = [];
  for (const slot of GEAR_SLOTS) {
    const worn = wornOn(h, slot);
    const best = items().filter((g) => g.slot === slot && !g.on && g.left > 0).sort((a, b) => score(b) - score(a))[0];
    if (best && (!worn || worn.left < 1 || score(best) > score(worn))) ops.push({ op: 'gearEquip', id: best.id, hero: h });
  }
  return ops;
}

/** Run an equipment button (data-a="towerGear…"). Returns a toast or ''. */
export async function gearAction(a: string, el: HTMLElement): Promise<string> {
  const i = el.dataset.i ?? '';
  const g = items().find((x) => x.id === sel);
  switch (a) {
    case 'towerGearHero':
      hero = el.dataset.h ?? hero;
      return '';
    case 'towerGearSel':
      sel = sel === i ? '' : i;
      return '';
    case 'towerGearFilter':
      if (i === 'all' || GEAR_SLOTS.includes(i as GearSlot)) filter = i as typeof filter;
      return '';
    case 'towerGearView':
    case 'towerGearGo':
      if (i === 'main' || i === 'up' || i === 'roll' || i === 'floors' || i === 'light') view = i;
      if (el.dataset.z !== undefined) zoneSel = Number(el.dataset.z) || 0;
      msg = null;
      return '';
    case 'towerGearFloor':
      floorSel = Math.max(1, Math.min(20, Number(i) || 1));
      return '';
    case 'towerGearZone':
      zoneSel = Math.max(0, Math.min(3, Number(i) || 0));
      msg = null;
      return '';
    case 'towerGearKeep':
      keepKind = !keepKind;
      return '';
    case 'towerGearChoose':
      return send([{ op: 'gearChoose', id: i, slot: (el.dataset.h ?? 'weapon') as GearSlot }]);
    case 'towerGearBest': {
      const ops = bestOps(hero);
      return ops.length ? (await send(ops)) || L('ใส่ดีสุดแล้ว', 'The best is worn') : L('ใส่ดีสุดอยู่แล้ว', 'Already the best');
    }
    case 'towerGearWear':
      return (await send([{ op: 'gearEquip', id: i, hero: el.dataset.h ?? '' }])) || L(`${heroName(el.dataset.h ?? '')}ใส่แล้ว`, `${heroName(el.dataset.h ?? '')} wears it`);
    case 'towerGearFix': {
      // only the heroes the button priced (the climbing team)
      const who = (el.dataset.h ?? '').split(',').filter(Boolean);
      const ops: VaultOpReq[] = items().filter((x) => x.on && x.left < 1 && who.includes(x.on)).map((x) => ({ op: 'gearRepair', id: x.id }));
      return ops.length ? (await send(ops)) || L('ซ่อมแล้ว', 'Repaired') : '';
    }
    case 'towerGearDo':
      if (!g) return '';
      if (i === 'gearEquip') return send([{ op: 'gearEquip', id: g.id, hero }]);
      if (i === 'gearOff' || i === 'gearRepair' || i === 'gearScrap') return send([{ op: i, id: g.id }]);
      return '';
    case 'towerGearUp': {
      if (!g || g.tier === 3) return '';
      const from = g.tier;
      const err = await sendRoll(`up:${g.id}:${g.tier}`, { op: 'gearUp', id: g.id });
      if (err) return err;
      const r = lastRes;
      if (r?.kind === 'up') {
        const after = vault?.gear?.tries[g.slot][r.tier - 1] ?? 0;
        msg = r.ok ? [true, L(`สำเร็จ! ได้${SLOT_WORD[g.slot]()} T${r.tier}`, `Success! ${SLOT_WORD[g.slot]()} T${r.tier}`)] : [false, L(`พลาด วัตถุดิบแตก 1 ชิ้น · ใกล้การันตีขึ้นอีกก้าว (${after}/${UPGRADE[from as 1 | 2].sure})`, `Missed: 1 part lost · one step nearer the sure try (${after}/${UPGRADE[from as 1 | 2].sure})`)];
      }
      return '';
    }
    case 'towerGearRoll': {
      if (!g?.special) return '';
      const err = await sendRoll(`roll:${g.id}:${keepKind}:${g.rolls}`, { op: 'gearRoll', id: g.id, ...(keepKind ? { keep: true } : {}) });
      if (err) return err;
      msg = null;
      return '';
    }
    case 'towerGearPick': {
      if (!g?.next) return '';
      const take = i === 'take';
      const err = await send([{ op: 'gearPick', id: g.id, take }]);
      if (err) return err;
      msg = [true, take ? L('ใช้ค่าใหม่แล้ว', 'The new special is on') : L('เก็บค่าเดิมไว้', 'Kept the old special')];
      return '';
    }
    case 'towerGearLight': {
      const z = Number(i);
      const err = await send([{ op: 'lightMake', zone: z }]);
      if (err) return err;
      const n = vault?.gear?.light.steps[z] ?? 0;
      msg = [true, L(`โคมสว่างขึ้น มอนสเตอร์${floorsWord(z)}อ่อนลง ${pctOf(LIGHT_STEP * n)}%`, `The lantern is brighter: monsters on ${floorsWord(z).toLowerCase()} are ${pctOf(LIGHT_STEP * n)}% weaker`)];
      return '';
    }
  }
  return '';
}
