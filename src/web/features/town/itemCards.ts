/**
 * Item icons, chips and the explain card (the same look as the fight HUD's status card, features/fight/hud.css).
 * Anything with `data-item="<kind>:<args>"` opens its card: hover it (mouse; a click pins it), press and hold (touch),
 * tap it when it is not a button, or Enter / Space on it. Texts: itemFacts.ts. Screens register their own kinds
 * (floors, heroes) with registerCard.
 */
import { L } from '../../../shared/i18n';
import { SEAL_USES, KIT_USES } from '../../../shared/vault';
import { IMAGES, LINE_COLORS, lineIcon } from '../../art/assets';
import { lookKey, myLook, renderChibi, rollLook } from '../../art/chibi';
import { esc } from '../../ui/html';
import { icon } from '../../ui/icons';
import { simulate } from '../../../sim/combat';
import { ONE } from '../../../sim/fixed';
import { SEAL_LINK_AT, TOWER_DAY, lineSkills, sealLink } from '../../../sim/tower';
import type { Build, Line } from '../../../sim/types';
import { gearFx, type GearSet } from '../../../sim/towerGear';
import { STAT, gearText, kitFacts, lineWord, linkX, resFacts, ruleFacts, sealFacts, sealGrade, sealName, supplyFacts, towerGear, type Facts, type ResId, type RuleId, type SealLike, type SupplyId } from './itemFacts';
import { vault } from './vaultUI';
import { sealLinkOff } from '../chain/chainMode';
import { EGG_TABLE, RARITIES, type EggKind } from '../../../sim/cosmetics';
import { TITLE_BY_ID, isTitle } from '../../../shared/rank';
import { eggFrom, eggImg, eggName } from './eggs';

// ---------- icons ----------
const img = (src: string, cls = '') => `<img class="it-ic${cls ? ` ${cls}` : ''}" src="${src}" alt="" aria-hidden="true" draggable="false">`;
/** a Seal: the empty medallion with its line's emblem in the middle */
export const sealIcon = (line: Line, cls = '') => `<span class="it-seal${cls ? ` ${cls}` : ''}" aria-hidden="true">${img(IMAGES.itemSeal)}<img class="it-line" src="${lineIcon(line)}" alt="" draggable="false"></span>`;
export const kitIcon = (tier: 1 | 2 | 3) => img(tier === 1 ? IMAGES.itemKit1 : tier === 2 ? IMAGES.itemKit2 : IMAGES.itemKit3);
export const supplyIcon = (id: SupplyId) => img(id === 'ration' ? IMAGES.itemRation : IMAGES.itemHeart);
const RES_IMG: Record<ResId, string> = { moonstone: IMAGES.itemMoonstone, wood: IMAGES.resWood, ore: IMAGES.resOre, crystal: IMAGES.resCrystal, stardust: IMAGES.stardust, ticket: IMAGES.ticket };
export const resImg = (id: ResId) => img(RES_IMG[id]).replace('<img ', `<img${itemHint(`res:${id}`)} `);

/**
 * One of the player's own heroes as a chibi portrait (inline SVG): the looks it wears (the town's wardrobe), else the
 * class's designed look. Cached by hero + worn look, so a new outfit draws a new portrait.
 */
const faces: Record<string, string> = {};
export const heroFace = (h: string) => {
  const seed = myLook(h, 0);
  return `<span class="tw-face" aria-hidden="true">${(faces[lookKey(h, seed)] ??= renderChibi(rollLook(h, seed)))}</span>`;
};

// ---------- refs ----------
type SealRef = SealLike & { uses?: number; bright?: number; on?: string };
/** data-item of a Seal (self-contained: offers in the tray and market rows have no stash id) */
export const sealRef = (s: SealRef) => `seal:${s.line}:${s.grade}:${s.roll}:${s.timing}:${s.mutated ? 1 : 0}:${s.uses ?? ''}:${s.bright ?? ''}`;
export const kitRef = (k: { tier: 1 | 2 | 3; line?: Line; uses?: number }) => `kit:${k.tier}:${k.line ?? ''}:${k.uses ?? ''}`;

/** attributes of an explained element; pass button = true when the element is already a button (it keeps its own tap) */
export const itemAttr = (ref: string, button = false) => ` data-item="${esc(ref)}"${button ? '' : ' role="button" tabindex="0"'}`;
/**
 * A picture's own card (a resource or egg icon anywhere in the game): hover, long press or tap shows it. Not a button
 * of its own: inside a button, a click still presses that button.
 */
export const itemHint = (ref: string) => ` data-item="${esc(ref)}"`;
/** a Seal chip: icon and grade ("C7") */
export const sealChip = (s: SealRef) => `<span class="it-chip"${itemAttr(sealRef(s))} aria-label="${esc(`${sealName(s)} ${sealGrade(s)}`)}" style="--c:${LINE_COLORS[s.line]}">${sealIcon(s.line)}<b>${sealGrade(s)}</b></span>`;
/**
 * The Seal link pill (src/sim/tower.ts sealLink): how many skills of the Seal's line the wearer's build holds, and the
 * multiplier it gives. Unlinked shows the count toward the first step (dimmed), so the player sees what to aim for.
 */
export function sealLinkChip(build: Build | undefined, line: Line): string {
  // a chain season made before tower fight v2 climbs without the link (towerChain.ts chainClimb)
  if (!build || sealLinkOff()) return '';
  const n = lineSkills(build, line);
  const t = sealLink(build, line);
  const [a, b] = SEAL_LINK_AT;
  const w = lineWord(line);
  const label = t ? linkX(t) : `${n}/${a}`;
  const say = t
    ? L(`ลิงก์ตรา ${linkX(t)}: build มี skill สาย${w} ${n} ใบ${t === 1 ? ` (${b} ใบได้ ${linkX(2)})` : ''}`, `Seal link ${linkX(t)}: ${n} ${w} skills in the build${t === 1 ? ` (${b} for ${linkX(2)})` : ''}`)
    : L(`ยังไม่ลิงก์: build มี skill สาย${w} ${n} ใบ (${a} ใบได้ ${linkX(1)})`, `Not linked: ${n} ${w} skills in the build (${a} for ${linkX(1)})`);
  return `<span class="it-link t${t}"${itemAttr('rule:link')} title="${esc(say)}" aria-label="${esc(say)}" style="--c:${LINE_COLORS[line]}">🔗<b>${esc(label)}</b></span>`;
}
/** a small stat: icon, word, value */
export const statHTML = (k: 'hp' | 'atk', value: string) => `<span class="it-stat"${itemAttr(`rule:${k}`)}>${icon(STAT[k].icon)}<span class="it-w">${STAT[k].word()}</span> <b>${esc(value)}</b></span>`;

// ---------- a hero in the Tower ----------
export const sealOn = (h: string) => vault?.seals.find((s) => s.on === h);
export const kitOn = (h: string) => vault?.kit?.find((k) => k.on === h);
/** a Save's max HP in the Tower before gear (as src/sim/tower.ts baseMaxHp: hero passives and relics included) */
const hpCache = new Map<string, number>();
export function baseHp(h: string): number | null {
  const s = vault?.saves[h];
  return s ? saveHp(s) : null;
}
/** the same for any kept or waiting build (the Hero Book's compare) */
export function saveHp(s: { hero: string; runId: string; at: number; build: import('../../../sim/types').Build }): number | null {
  const h = s.hero;
  const key = `${h}:${s.runId}:${s.at}`;
  let v = hpCache.get(key);
  if (v === undefined) {
    try {
      v = simulate(s.build, s.build, 1, TOWER_DAY, { start: [{}, {}], stopAt: [ONE, ONE] }).left?.maxHp[0] ?? 0;
    } catch {
      v = 0;
    }
    hpCache.set(key, v);
  }
  return v || null;
}
/** a hero's HP and attack in the Tower, base → with its Kit ("290 → 325 (+12%)") */
/** what a hero wears in the Tower (equipment servers), as the engine counts it on Full */
export function gearSetOn(h: string): GearSet {
  const set: GearSet = {};
  for (const g of vault?.gear?.items ?? []) if (g.on === h && g.left > 0) set[g.slot] = { tier: g.tier, ...(g.special ? { special: g.special } : {}), ...(g.charm ? { charm: g.charm } : {}) };
  return set;
}
/** the multiplier on a hero's HP in the Tower (equipment, else its Kit), as Full counts it */
export const hpGear = (h: string): number => (vault?.gear ? gearFx(gearSetOn(h), 'full').hpP : towerGear(kitOn(h), h));
export function towerStatsHTML(h: string): string {
  const hp = baseHp(h);
  if (vault?.gear) {
    const fx = gearFx(gearSetOn(h), 'full');
    return `<span class="tw-stats">${hp ? statHTML('hp', gearText(hp, fx.hpP)) : ''}${statHTML('atk', gearText(100, fx.atkP, '%'))}</span>`;
  }
  const k = kitOn(h);
  const g = towerGear(k, h);
  return `<span class="tw-stats">${hp ? statHTML('hp', gearText(hp, g)) : ''}${statHTML('atk', gearText(100, g, '%'))}</span>`;
}


// ---------- cards ----------
export interface Card extends Facts {
  icon?: string;
  color?: string;
  /** small line under the name */
  sub?: string;
  have?: string;
  /** extra ready-made HTML after the "does" list */
  extra?: string;
}
type Maker = (args: string[]) => Card | null;
const makers: Record<string, Maker> = {
  seal: ([line, grade, roll, timing, mut, uses, bright]) => {
    const s: SealLike & { bright?: number } = { line: line as Line, grade: grade as 'D' | 'C', roll: Number(roll), timing: timing as 'early' | 'late', mutated: mut === '1', ...(bright ? { bright: Number(bright) } : {}) };
    const n = (vault?.seals ?? []).filter((x) => x.line === line).length;
    return {
      ...sealFacts(s), icon: sealIcon(s.line), color: LINE_COLORS[s.line],
      sub: uses ? L(`ใช้ได้อีก ${uses}/${SEAL_USES[s.grade]} ครั้ง`, `${uses}/${SEAL_USES[s.grade]} uses left`) : L('ตรา', 'Seal'),
      have: L(`ตราสายนี้ ${n} ใบ`, `${n} Seal${n === 1 ? '' : 's'} of this line`),
    };
  },
  kit: ([tier, line, uses]) => {
    const k = { tier: Number(tier) as 1 | 2 | 3, ...(line ? { line: line as Line } : {}) };
    const n = (vault?.kit ?? []).filter((x) => x.tier === k.tier).length;
    return { ...kitFacts(k), icon: kitIcon(k.tier), color: '#ffd572', sub: uses ? L(`ใช้ได้อีก ${uses}/${KIT_USES}`, `${uses}/${KIT_USES} uses left`) : L('เกราะของหอเวท', 'Tower gear'), have: L(`${n} ชิ้น`, `${n}`) };
  },
  supply: ([id]) => {
    const n = vault?.supplies?.[id as SupplyId] ?? 0;
    return { ...supplyFacts(id as SupplyId), icon: supplyIcon(id as SupplyId), color: '#ffb3c7', sub: L('ของใช้ในหอเวท', 'Tower supply'), have: String(n) };
  },
  res: ([id]) => {
    const r = id as ResId;
    const m = vault?.moonstone;
    return { ...resFacts(r), icon: resImg(r), color: '#ffe3a3', ...(r === 'moonstone' && m ? { have: String(m.bound + m.tradable) } : {}) };
  },
  rule: ([id]) => ({ ...ruleFacts(id as RuleId), color: '#9ccbff' }),
  egg: ([id]) => {
    const k = (/^\d+$/.test(id) ? Number(id) : id) as EggKind;
    const odds = EGG_TABLE[k];
    if (!odds) return null;
    const RARE: Record<string, [string, string]> = { common: ['ธรรมดา', 'Common'], rare: ['หายาก', 'Rare'], epic: ['มหากาพย์', 'Epic'], legendary: ['ตำนาน', 'Legendary'] };
    return {
      name: eggName(k),
      icon: eggImg(k, 'big'),
      color: '#ff9ad0',
      sub: L('ไข่ ฟักเป็นชุดแต่งฮีโร่', 'Egg: hatches a hero look'),
      does: [L('ฟักที่โรงฟักไข่ในเมือง ได้ชิ้นส่วนชุด 1 ชิ้น · ชิ้นที่มีแล้วกลายเป็นผงดาว', 'Hatch it at the Hatchery in town for one outfit part · a part you already own turns into stardust'), RARITIES.filter((r) => odds[r] > 0).map((r) => `${L(...RARE[r])} ${Math.round(odds[r] * 100)}%`).join(' · ')],
      where: L('สวยอย่างเดียว ไม่มีผลกับพลัง', 'Looks only, never power'),
      get: [eggFrom(k)],
    };
  },
  title: ([id]) => {
    if (!isTitle(id)) return null;
    const t = TITLE_BY_ID[id];
    return { name: L(t.name.th, t.name.en), icon: icon('crown'), color: t.color, sub: L('ฉายา', 'Title'), does: [L('ใส่โชว์ในโปรไฟล์และกระดานผู้นำ', 'Wear it on your profile and the leaderboard')], get: [L(t.how.th, t.how.en)] };
  },
};
/** a screen's own kinds of card (the Tower: floors, heroes) */
export function registerCard(kind: string, make: Maker) {
  makers[kind] = make;
}

let $card: HTMLElement | null = null;
let open: { ref: string; pinned: boolean } | null = null;

function cardHTML(c: Card) {
  const list = (xs: string[] | undefined, cls: string) => (xs?.length ? `<ul class="${cls}">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const foot = [c.where ? `<p class="ix-where">${esc(c.where)}</p>` : '', c.have !== undefined ? `<p class="ix-have"><b>${L('มี', 'You have')}</b> ${esc(c.have)}</p>` : ''].join('');
  return `<button type="button" class="fc-x" data-itx aria-label="${L('ปิด', 'Close')}">✕</button>
    <div class="fc-h">${c.icon ?? ''}<div><b>${esc(c.name)}</b>${c.sub ? `<small>${esc(c.sub)}</small>` : ''}</div></div>
    ${list(c.does, 'fc-does')}${c.extra ?? ''}${foot}
    ${c.get?.length ? `<div class="fc-ans"><b>${L('หาเพิ่มยังไง', 'How to get more')}</b>${list(c.get, 'ix-get')}</div>` : ''}`;
}

/** open the card of a [data-item] element next to it */
export function openItemCard(el: HTMLElement, pinned: boolean) {
  const ref = el.dataset.item ?? '';
  const [kind, ...args] = ref.split(':');
  const c = makers[kind]?.(args);
  if (!c) return;
  if (!$card) {
    $card = document.createElement('div');
    $card.id = 'ix-card';
    $card.className = 'fh-card ix-card';
    $card.setAttribute('role', 'dialog');
    document.body.appendChild($card);
  }
  $card.innerHTML = cardHTML(c);
  $card.setAttribute('aria-label', c.name);
  $card.style.setProperty('--c', c.color ?? '#b98bff');
  $card.hidden = false;
  open = { ref, pinned };
  place(el);
}
/** under the element, else above it, else wherever it fits; never past the screen's edge */
function place(el: HTMLElement) {
  if (!$card) return;
  const a = el.getBoundingClientRect();
  const w = Math.min(330, innerWidth - 16);
  $card.style.width = `${w}px`;
  $card.style.maxHeight = `${innerHeight - 16}px`;
  const h = $card.offsetHeight;
  const below = a.bottom + 6;
  const above = a.top - h - 6;
  const top = below + h <= innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, innerHeight - h - 8);
  // no room above or below (a short landscape screen): beside the element, so the finger does not cover it
  const beside = top !== below && top !== above;
  const left = beside ? (a.right + 6 + w <= innerWidth - 8 ? a.right + 6 : a.left - w - 6) : a.left + a.width / 2 - w / 2;
  $card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, left))}px`;
  $card.style.top = `${top}px`;
}
export function closeItemCard() {
  if ($card) $card.hidden = true;
  open = null;
}
/** after a screen redraw: a pinned card stays while its item is still on the screen; a hover card closes */
export function keepItemCard(root: ParentNode) {
  if (!open) return;
  const el = open.pinned ? [...root.querySelectorAll<HTMLElement>('[data-item]')].find((e) => e.dataset.item === open!.ref) : null;
  if (!el) closeItemCard();
}

const HOLD_MS = 380;
let started = false;
/** one set of listeners for the whole page; call before initHotkeys so Esc closes the card first */
export function initItemCards() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const at = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-item]') : null);
  const inCard = (t: EventTarget | null) => !!$card && t instanceof Node && $card.contains(t);
  let hold = 0;
  let from: [number, number] = [0, 0];
  let held: HTMLElement | null = null;
  const drop = () => {
    clearTimeout(hold);
    hold = 0;
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || open?.pinned) return;
    const el = at(e.target);
    if (el && open?.ref !== el.dataset.item) openItemCard(el, false);
  });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType !== 'mouse' || !open || open.pinned) return;
    const to = e.relatedTarget;
    if (!at(e.target) || at(to) === at(e.target) || inCard(to)) return;
    closeItemCard();
  });
  document.addEventListener('pointerdown', (e) => {
    drop();
    held = null;
    const el = at(e.target);
    if (e.pointerType === 'mouse' || !el) return;
    from = [e.clientX, e.clientY];
    hold = window.setTimeout(() => {
      held = el;
      openItemCard(el, true);
    }, HOLD_MS);
  });
  document.addEventListener('pointermove', (e) => {
    if (hold && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) drop();
  });
  for (const ev of ['pointerup', 'pointercancel'] as const) document.addEventListener(ev, drop);
  document.addEventListener('contextmenu', (e) => {
    if (at(e.target) && (hold || held)) e.preventDefault();
  });
  // a scroll moves the item away from its card
  document.addEventListener('scroll', (e) => { if (open && !inCard(e.target)) closeItemCard(); drop(); }, true);
  window.addEventListener('resize', closeItemCard);
  // capture: a long press never also presses the button under the finger; a tap on a chip never reaches the window
  document.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('[data-itx]')) {
      closeItemCard();
      return;
    }
    if (inCard(e.target)) return;
    const el = at(e.target);
    if (held) {
      const same = el === held;
      held = null;
      if (same) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    // a button keeps its own action, also when the picture under the pointer has a card; anything else opens (or
    // closes) its card
    if (el && !el.matches('button') && !(!el.hasAttribute('role') && el.closest('button'))) {
      const inner = (e.target as Element).closest('button');
      if (!inner || !el.contains(inner)) {
        e.stopPropagation();
        if (open?.pinned && open.ref === el.dataset.item) closeItemCard();
        else openItemCard(el, true);
        return;
      }
    }
    closeItemCard();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) {
      closeItemCard();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const el = e.target instanceof HTMLElement && e.target.matches('[data-item][role="button"]') ? e.target : null;
    if (el && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) openItemCard(el, true);
    }
  }, true);
}
