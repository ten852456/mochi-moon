// Tower equipment screen (docs/design/TOWER_GEAR.md; look: styles/gear.css): the hero and its slots, the stats with a
// preview, the bag by type. Shown in the Tower's Gear tab once the server opened equipment (vault.gear). The server
// owns every piece; this file shows its answer and sends the ops.
import { api, type VaultOpReq } from '../../app/api';
import { L } from '../../../shared/i18n';
import { GEAR_RUNS, REPAIR_ORE, type GearItem } from '../../../shared/gear';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { GEAR_SLOTS, gearFx, type GearSet, type GearSlot } from '../../../sim/towerGear';
import { mulP, ONE } from '../../../sim/fixed';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { farm } from '../town/farmUI';
import { baseHp, heroFace, itemAttr, resImg, sealChip, sealOn } from '../town/itemCards';
import { STAT } from '../town/itemFacts';
import { setVault, vault } from '../town/vaultUI';
import { baseFx, gearName, leftShort, leftText, pctOf, repairText, scrapText, SLOT_WORD, SPECIAL_COL, specialFx, TIER_COL } from './gearFacts';

let hero = '';
let sel = '';
let filter: 'all' | GearSlot = 'all';
let busy = false;

const svg = (body: string) => `<svg class="gw-svg" viewBox="0 0 64 64" aria-hidden="true"><g stroke="#3a2b33" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
export const SLOT_ICON: Record<GearSlot, string> = {
  weapon: svg('<path d="M50 6 L58 14 L28 46 L18 36 Z" fill="#d5ddea"/><path d="M54 10 L24 42" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M12 34 L30 52 L26 56 L8 38 Z" fill="#f2c14e"/><path d="M18 46 L8 56" stroke-width="9" fill="none"/><path d="M18 46 L8 56" stroke="#a8774c" stroke-width="4.5" fill="none"/><circle cx="7" cy="57" r="4.5" fill="#ffd572"/>'),
  armour: svg('<path d="M20 8 Q32 18 44 8 L58 16 L54 32 L48 30 L48 52 Q32 62 16 52 L16 30 L10 32 L6 16 Z" fill="#9fb6e6"/><path d="M24 24 Q32 30 40 24 L40 44 Q32 50 24 44 Z" fill="#d5ddea"/><path d="M32 29 L35 35 L41 36 L36.5 40 L38 46 L32 43 L26 46 L27.5 40 L23 36 L29 35 Z" fill="#ffd572" stroke-width="2"/>'),
  charm: svg('<path d="M14 6 Q18 26 32 28 Q46 26 50 6" fill="none" stroke-width="7"/><path d="M14 6 Q18 26 32 28 Q46 26 50 6" fill="none" stroke="#f2c14e" stroke-width="3"/><circle cx="32" cy="43" r="16" fill="#b4b8ff"/><path d="M38 32 A12 12 0 1 0 41 51 A13 13 0 0 1 38 32 Z" fill="#fff3c9" stroke-width="2"/>'),
};

/** equipment is open on this server (the account store has it) */
export const gearOpen = () => !!vault?.gear;
const items = (): GearItem[] => vault?.gear?.items ?? [];
const owned = () => farm?.owned ?? [];
/** every owned hero, the ones that can climb (a Hero Book Save) first */
function heroes(): string[] {
  const withSave = Object.keys(vault?.saves ?? {}).filter((h) => owned().includes(h));
  return [...withSave, ...owned().filter((h) => !withSave.includes(h))];
}
const heroName = (h: string) => HEROES_BY_ID[h]?.name ?? h;
export const wornOn = (h: string, slot: GearSlot) => items().find((g) => g.on === h && g.slot === slot);
/** what a hero wears for the engine's own numbers (broken pieces give nothing) */
export function setOf(h: string, swap?: GearItem): GearSet {
  const set: GearSet = {};
  for (const slot of GEAR_SLOTS) {
    const g = swap?.slot === slot ? swap : wornOn(h, slot);
    if (g && g.left > 0) set[slot] = { tier: g.tier, ...(g.special ? { special: g.special } : {}), ...(g.charm ? { charm: g.charm } : {}) };
  }
  return set;
}

// ---------- the screen ----------
function reconcileGear() {
  const hs = heroes();
  if (!hs.includes(hero)) hero = hs[0] ?? '';
  if (!items().some((g) => g.id === sel)) sel = '';
}
const cell = (g: GearItem | undefined, slot: GearSlot, cls = '') => {
  if (!g) return `<span class="gw-cell none ${cls}"><small>${SLOT_WORD[slot]()}</small>${SLOT_ICON[slot]}<small class="muted">${L('ว่าง', 'empty')}</small></span>`;
  const gem = g.special ? `<i class="gw-gem" style="--g:${SPECIAL_COL[g.special.id]}"></i>` : '';
  return `<button class="gw-cell ${cls}${sel === g.id ? ' sel' : ''}${g.left < 1 ? ' broken' : ''}" style="--t:${TIER_COL[g.tier]}" data-a="towerGearSel" data-i="${esc(g.id)}" aria-pressed="${sel === g.id}" aria-label="${esc(`${gearName(g)} T${g.tier} · ${leftText(g.left)}`)}">${gem}${SLOT_ICON[g.slot]}<b>${esc(gearName(g))}</b><small class="${g.left < 3 ? 'gw-low' : 'gw-ok'}"><em>T${g.tier}</em> ${leftShort(g.left)}</small></button>`;
};
function statsHTML(): string {
  const now = gearFx(setOf(hero), 'full');
  const cand = items().find((g) => g.id === sel);
  const preview = cand && cand.on !== hero && cand.left > 0 ? gearFx(setOf(hero, cand), 'full') : now;
  const hp = baseHp(hero) ?? 0;
  const row = (word: string, base: string, value: string, a: number, b: number, color: string) => {
    const d = pctOf(b - a);
    return `<div class="gw-stat"><div><b>${word}</b><span>${base} →</span><b class="gw-now">${value}</b><em class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? `▲${d}%` : d < 0 ? `▼${-d}%` : `+${pctOf(b)}%`}</em></div><i><u style="width:${Math.min(100, 40 + pctOf(b) * 1.3)}%;background:${color}"></u></i></div>`;
  };
  const bar = preview.fight.bar ?? 0;
  const barNow = now.fight.bar ?? 0;
  const extra = [preview.ration ? L(`ข้าวปั้นฟื้นมากขึ้น ${pctOf(preview.ration)}%`, `Rations heal ${pctOf(preview.ration)}% more`) : '', ...(['weapon', 'armour'] as const).map((s) => { const g = cand && cand.on !== hero && cand.slot === s && cand.left > 0 ? cand : wornOn(hero, s); return g?.special && g.left > 0 ? specialFx(g.special, g.tier) : ''; })].filter(Boolean);
  return `${row(STAT.hp.word(), hp ? String(hp) : '100%', hp ? String(mulP(hp, preview.hpP)) : `${pctOf(preview.hpP)}%`, now.hpP - ONE, preview.hpP - ONE, '#ff6f9a')}
    ${row(STAT.atk.word(), '100%', `${pctOf(preview.atkP)}%`, now.atkP - ONE, preview.atkP - ONE, '#ffd572')}
    ${row(L('แถบเสียหลัก', 'Stagger bar'), '100%', `${100 + pctOf(bar)}%`, barNow, bar, '#b4b8ff')}
    ${extra.length ? `<ul class="gw-extra">${extra.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
}
function selHTML(): string {
  const g = items().find((x) => x.id === sel);
  if (!g) return `<p class="muted">${L('แตะชิ้นเพื่อดูผลก่อนใส่', 'Tap a piece to see what it does')}</p>`;
  const ore = farm?.res.ore ?? 0;
  const wearing = g.on === hero;
  const other = g.on && !wearing ? g.on : '';
  const acts: string[] = [];
  const btn = (op: string, text: string, primary: boolean, disabled = false) => `<button class="${primary ? 'gw-go' : 'small'}" data-a="towerGearDo" data-i="${op}" ${disabled || busy ? 'disabled' : ''}>${text}</button>`;
  if (g.left < GEAR_RUNS) acts.push(btn('gearRepair', repairText(g.tier), g.left < 1, ore < REPAIR_ORE[g.tier]));
  if (!wearing) acts.push(btn('gearEquip', other ? L(`ย้ายมาให้${heroName(hero)}`, `Move to ${heroName(hero)}`) : L('ใส่ชิ้นนี้', 'Wear this'), g.left > 0, g.left < 1));
  if (g.on) acts.push(btn('gearOff', L('สังเคราะห์กลับเป็นแกน (ฟรี)', 'Synthesise back (free)'), false));
  if (!g.on) acts.push(btn('gearScrap', scrapText(g), false));
  const worn = other ? `<small>${L(`${heroName(other)}ใส่อยู่`, `${heroName(other)} wears it`)}</small>` : '';
  return `<b class="gw-name" style="--t:${TIER_COL[g.tier]}">${esc(gearName(g))} <em>${SLOT_WORD[g.slot]()} T${g.tier}</em></b><span>${esc(baseFx(g))}</span>${g.special ? `<span style="color:${SPECIAL_COL[g.special.id]}">${esc(specialFx(g.special, g.tier))}</span>` : ''}<small class="${g.left < 3 ? 'gw-low' : 'gw-ok'}">${leftText(g.left)}${g.bound ? ` · ${L('ผูกบัญชี', 'bound')}` : ''}</small>${worn}${g.left < GEAR_RUNS && ore < REPAIR_ORE[g.tier] ? `<small class="gw-low">${L(`แร่ไม่พอซ่อม (มี ${Math.floor(ore)})`, `Not enough ore to repair (you have ${Math.floor(ore)})`)}</small>` : ''}<div class="gw-acts">${acts.join('')}</div>`;
}
function choicesHTML(): string {
  const cs = vault?.gear?.choices ?? [];
  if (!cs.length) return '';
  const c = cs[0];
  return `<div class="gw-choice"><b>${L(`เลือกช่องของชิ้น T${c.tier}${cs.length > 1 ? ` (รออีก ${cs.length - 1})` : ''}`, `Pick the slot of a T${c.tier} piece${cs.length > 1 ? ` (${cs.length - 1} more)` : ''}`)}</b>${GEAR_SLOTS.map((s) => `<button class="small" data-a="towerGearChoose" data-i="${esc(c.id)}" data-h="${s}" ${busy ? 'disabled' : ''}>${SLOT_ICON[s]}${SLOT_WORD[s]()}</button>`).join('')}</div>`;
}
export function gearScreenHTML(): string {
  reconcileGear();
  const gear = vault!.gear!;
  const hs = heroes();
  const seal = hero ? sealOn(hero) : undefined;
  const bag = items().filter((g) => !g.on && (filter === 'all' || g.slot === filter)).sort((a, b) => b.tier - a.tier || (b.special?.step ?? 0) - (a.special?.step ?? 0) || (a.id < b.id ? -1 : 1));
  const tab = (k: 'all' | GearSlot, word: string) => `<button class="gw-tab${filter === k ? ' on' : ''}" aria-pressed="${filter === k}" data-a="towerGearFilter" data-i="${k}">${word} ${items().filter((g) => !g.on && (k === 'all' || g.slot === k)).length}</button>`;
  const parts = GEAR_SLOTS.map((s) => `<span title="${esc(SLOT_WORD[s]())}">${SLOT_ICON[s]}<b>${gear.parts[s]}</b></span>`).join('');
  return `<div class="gw">
    <section class="gw-box gw-hero">
      <div class="gw-slots"><div>${cell(wornOn(hero, 'weapon'), 'weapon')}${cell(wornOn(hero, 'armour'), 'armour')}</div><div class="gw-face">${hero ? heroFace(hero) : ''}<b>${esc(hero ? heroName(hero) : '')}</b></div><div>${cell(wornOn(hero, 'charm'), 'charm')}<span class="gw-cell seal">${seal ? sealChip(seal) : `<small>${L('ตรา', 'Seal')}</small><small class="muted">${L('ว่าง', 'empty')}</small>`}</span></div></div>
      <div class="gw-row"><div class="gw-heroes">${hs.map((h) => `<button class="gw-h${h === hero ? ' on' : ''}" aria-pressed="${h === hero}" data-a="towerGearHero" data-h="${esc(h)}" aria-label="${esc(heroName(h))}">${heroFace(h)}<span class="gw-hn">${esc(heroName(h))}</span></button>`).join('')}</div>
      <button class="gw-go gw-best" data-a="towerGearBest" ${busy || !hero ? 'disabled' : ''}>${L('ใส่ดีสุด', 'Wear the best')}</button></div>
    </section>
    <section class="gw-box gw-mid">${statsHTML()}<div class="gw-sel">${selHTML()}</div></section>
    <section class="gw-box gw-bag"><h4>${L('กระเป๋า', 'Bag')} <small>${gear.bag.n}/${gear.bag.max}</small><span class="gw-ore"${itemAttr('res:ore')}>${resImg('ore')}<b>${Math.floor(farm?.res.ore ?? 0)}</b></span></h4>${choicesHTML()}
      <div class="gw-tabs">${tab('all', L('ทั้งหมด', 'All'))}${GEAR_SLOTS.map((s) => tab(s, SLOT_WORD[s]())).join('')}</div>
      <div class="gw-grid">${bag.length ? bag.map((g) => cell(g, g.slot, 'mini')).join('') : `<p class="muted">${L('ยังไม่มีของ: ชนะบอสในการปีนนับผล', 'Nothing yet: beat a boss in a counted climb')}</p>`}</div>
      <p class="gw-parts">${L('วัตถุดิบ', 'Parts')} ${parts}</p>
    </section></div>`;
}

// ---------- actions ----------
const ERR_TH: Record<string, string> = {
  'bag full': 'กระเป๋าเต็ม', 'not enough ore': 'แร่ไม่พอ', 'not worn out': 'ยังไม่สึก', 'worn': 'ใส่อยู่ ถอดก่อน', 'hero not owned': 'ยังไม่มีฮีโร่ตัวนี้', 'no such item': 'ไม่พบชิ้นนี้', 'pick a special first': 'เลือกค่าพิเศษก่อน',
};
const gearErr = (e: unknown) => {
  const m = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = m ? m[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  return L(ERR_TH[why] ?? why, why);
};
async function send(ops: VaultOpReq[]): Promise<string> {
  if (busy) return '';
  busy = true;
  const pid = M.playerId();
  try {
    const before = vault?.gear?.parts;
    const v = await api.vaultOps(pid, ops);
    if (pid !== M.playerId()) return '';
    setVault(v);
    if (farm && typeof v.ore === 'number') farm.res.ore = v.ore;
    return before && v.gear && GEAR_SLOTS.some((s) => v.gear!.parts[s] > before[s]) ? L('แยกเป็นวัตถุดิบแล้ว', 'Taken apart into parts') : '';
  } catch (e) {
    return gearErr(e);
  } finally {
    busy = false;
  }
}
/** the best working piece per slot for the hero: tier first, then the special's step (never takes another hero's piece) */
function bestOps(h: string): VaultOpReq[] {
  const ops: VaultOpReq[] = [];
  const score = (g: GearItem) => g.tier * 10 + (g.special?.step ?? 0);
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
    case 'towerGearChoose':
      return send([{ op: 'gearChoose', id: i, slot: (el.dataset.h ?? 'weapon') as GearSlot }]);
    case 'towerGearBest': {
      const ops = bestOps(hero);
      return ops.length ? (await send(ops)) || L('ใส่ดีสุดแล้ว', 'The best is worn') : L('ใส่ดีสุดอยู่แล้ว', 'Already the best');
    }
    case 'towerGearDo': {
      const g = items().find((x) => x.id === sel);
      if (!g) return '';
      if (i === 'gearEquip') return send([{ op: 'gearEquip', id: g.id, hero }]);
      if (i === 'gearOff' || i === 'gearRepair' || i === 'gearScrap') return send([{ op: i, id: g.id }]);
      return '';
    }
  }
  return '';
}
