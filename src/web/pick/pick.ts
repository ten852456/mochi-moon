/**
 * The Hex arena mode's screen (survey point 1): pick 1 of 3, place it on a hexagon, visit the market, fight.
 * The Arena opens it over the game (app/ui.ts openHex, loaded on the first use) and plays its fights in the real fight
 * scene; /pick/ on the dev server opens it alone, for tests. The run lives on the server (./game.ts).
 * Reading order, left to right (top to bottom on a phone): where am I → choose → what I have → Fight.
 */
import { L, getLang } from '../../shared/i18n';
import { HEROES_BY_ID } from '../../sim/heroes';
import { START_HP } from '../../sim/run';
import { SKILLS, VARIANTS, lvOf, nodeOf, upgradeDiff } from '../../sim/skills';
import { lineIcon, LINE_COLORS, skillIcon } from '../art/assets';
import { myLook, renderChibi, rollLook } from '../art/chibi';
import { onLang, setLang } from '../i18n/lang';
import { esc } from '../ui/html';
import * as P from '../../sim/pick/run';
import { PickGame, type Answer, type FightResult } from './game';
import * as T from './pickText';
import { battleTerms, coinRows, type CoinRow } from './terms';
import { everyHTML, factsHTML, kwHTML } from './facts';
import { HEX_PATH, bondsHTML, color, hexPos, picOf } from './hexView';
import { mockIcon } from './mockIcons';
import { ROOT_R, TREE_R, SkillTree, type Camera } from './tree';
import { MEDIA } from '../app/breakpoints';
import { fightSfx, sfx } from '../art/audio';
import { curtainOn } from '../ui/curtain';
import css from './pick.css?inline';

const host = document.createElement('div');
host.id = 'pick-host';
host.hidden = true;
const shadow = host.attachShadow({ mode: 'open' });
shadow.innerHTML = `<style>${css}</style><div class="body">
  <div id="tree" aria-hidden="true"></div><div id="shop" aria-hidden="true"></div><div id="gone" aria-hidden="true" inert></div><div id="pick"></div><div id="layer"></div>
  <div id="tip" role="tooltip" hidden></div><div id="lvl" aria-hidden="true" inert></div><div id="over"></div></div>`;
document.body.append(host);
const frame = shadow.querySelector<HTMLElement>('.body')!;
const $ = (id: string) => shadow.getElementById(id)!;
const root = $('pick');
const over = $('over');
const tree = $('tree');
const layer = $('layer');
const gone = $('gone');
const tip = $('tip');
const lvl = $('lvl');
const cam = new SkillTree(tree);
if (import.meta.env.DEV) Object.assign(tree, { sky: cam }); // browser tests ask it where a skill is

/** what the game around this screen does for it. On its own (/pick/) it has neither */
export interface PickHooks {
  /** play the fight in the arena, then call `back` */
  fight?: (f: FightResult, run: P.PickRun, round: number, back: () => void, about: { terms: string; coins: CoinRow[] }) => void;
  /** back to the Arena (the run waits on the server) */
  leave?: (failed?: boolean) => void;
  /** the Guild's town: a won run trains the hero for good, a lost one takes them away; there is no "play again" */
  own?: boolean;
}
let hooks: PickHooks = {};
let game = new PickGame(null, (quiet) => sync(quiet));
let s: P.PickRun | null = null;
/** a fight is on in the arena: this screen waits behind it as it was */
let fighting = false;
/** back from a fight: the cards and the board come in once */
let arrive = false;
/** the server did not answer when the page opened */
let offline = false;
let view: 'cards' | 'market' = 'cards';
/** hexagon whose skill is read in the panel, or dragged to another place */
let held: number | null = null;
/** the tree in front: one skill's paths (choosing an upgrade, or only reading), over the whole tree or the cards */
let focus: { id: string; /** owned now ('none' = not owned) */ v: string; sel: string | null; /** the upgrade card it came from */ card: number | null; back: 'cards' | 'explore' } | null = null;
/** the Skill tree button is on: the camera is free, every skill can be read. Off: the camera follows the skill you look at */
let explore = false;
/** where the player left the free camera while they read one skill's paths */
let leftAt: Camera | null = null;
/** a passive skill tapped in the tree */
let readPassive: string | null = null;
/** the market offer under the mouse, and the one tapped to read */
let lookOver: string | null = null;
let lookAt: string | null = null;
let say = '';
let mood: '' | 'happy' | 'sad' = '';
let sureFight = false;
let menu = false;
/** "Give up" was tapped once: the next tap does it */
let sureGiveUp = false;
let overlay: 'heroes' | 'ult' | { fight: FightResult; round: number } | null = 'heroes';
/** a card already dealt does not fly in again on a re-render */
let dealt = '';
/** the hero's own trait was bought just now: its aura bursts once */
let leveled = false;
let auraWas = -1;
/** the runes awake at the last render: a new one is told by the hero */
let runesWas: Set<P.RuneId> | null = null;

const coin = '<i class="coin" aria-hidden="true"></i>';
const lv = (v: string) => `Lv${lvOf(v)}`;
const iconHTML = (k: Pick<P.Placed, 'id' | 'kind' | 'v'>) =>
  k.kind === 'passive' ? `<span class="pico" aria-hidden="true">${P.passiveOf(k.id).icon}</span>` : `<img src="${picOf(k)}" alt="" draggable="false">`;

// ---------------- left: who talks to you. Your hero while you pick, the merchant in the market ----------------
const RABBIT = `<svg viewBox="0 0 120 122" aria-hidden="true">
  <g class="ear"><ellipse cx="44" cy="30" rx="11" ry="27" fill="#fffaf4" stroke="#3a2b48" stroke-width="3"/><ellipse cx="44" cy="32" rx="5" ry="18" fill="#ffc2d3"/></g>
  <g class="ear r"><ellipse cx="76" cy="32" rx="11" ry="25" fill="#fffaf4" stroke="#3a2b48" stroke-width="3" transform="rotate(18 76 52)"/><ellipse cx="77" cy="34" rx="5" ry="16" fill="#ffc2d3" transform="rotate(18 76 52)"/></g>
  <path d="M30 120 C30 96 42 86 60 86 C78 86 90 96 90 120 Z" fill="#8fc7ff" stroke="#3a2b48" stroke-width="3"/>
  <path d="M44 92 L76 92 L72 120 L48 120 Z" fill="#fff3e2" stroke="#3a2b48" stroke-width="2.5"/>
  <circle cx="60" cy="106" r="6" fill="#ffd166" stroke="#3a2b48" stroke-width="2"/>
  <ellipse cx="60" cy="66" rx="30" ry="25" fill="#fffaf4" stroke="#3a2b48" stroke-width="3"/>
  <path d="M36 50 Q60 30 84 50 L84 54 Q60 44 36 54 Z" fill="#6b5ec4" stroke="#3a2b48" stroke-width="2.5"/>
  <path d="M80 52 Q94 52 96 58 Q86 58 80 56 Z" fill="#6b5ec4" stroke="#3a2b48" stroke-width="2"/>
  <ellipse cx="50" cy="66" rx="3.4" ry="4.4" fill="#3a2b48"/><ellipse cx="70" cy="66" rx="3.4" ry="4.4" fill="#3a2b48"/>
  <circle cx="51.2" cy="64.4" r="1.2" fill="#fff"/><circle cx="71.2" cy="64.4" r="1.2" fill="#fff"/>
  <ellipse cx="43" cy="74" rx="5" ry="3" fill="#ffb3c8" opacity="0.8"/><ellipse cx="77" cy="74" rx="5" ry="3" fill="#ffb3c8" opacity="0.8"/>
  <path d="M55 74 Q57.5 77 60 74 Q62.5 77 65 74" fill="none" stroke="#3a2b48" stroke-width="2" stroke-linecap="round"/>
</svg>`;

/** in the costume it was chosen in, which it also wears in the fight (or the player's own, from the Dressing Room) */
const lookOf = (r: P.PickRun) => rollLook(r.hero, myLook(r.hero, r.look ?? 0));
const heroHTML = (r: P.PickRun) => renderChibi(lookOf(r), mood === 'happy' ? 'happy' : mood === 'sad' ? 'hit' : 'idle');
const headHTML = (r: P.PickRun, size?: number) => renderChibi(lookOf(r), 'idle', size, 'head');
/** the Ultimate's progress as light around the hero: nothing, a glow, a turning ring, golden rays. It turns on across renders */
const auraHTML = (r: P.PickRun) => `<i class="aura l${r.uniques}" style="--at:${-Math.round(performance.now() % 24000)}ms" aria-hidden="true"><i></i><i></i></i>`;

/** the showcase: the hero's own thing on sale can be bought now */
const ownNow = (r: P.PickRun) => !P.ultOpen(r) && !r.out.includes('unique') && r.coins >= P.price(r, P.UNIQUE_COST[r.uniques]);
const ultWhen = (r: P.PickRun) => HEROES_BY_ID[r.hero].ult.trigger.split(' · Lv2 ')[0];
/** the showcase's short run teaches: one thing at a time, in the hero's own bubble (null = the usual line) */
function coach(r: P.PickRun): string | null {
  const market = view === 'market';
  if (market && ownNow(r)) {
    return r.uniques === 0 ? L('นี่คือตลาด! ของฮีโร่ 3 ชิ้น ปลดล็อกท่าไม้ตาย ซื้อชิ้นแรกกัน', 'This is the Market! My 3 hero items unlock my Ultimate. Buy the first.')
      : r.uniques === 1 ? L('ของฮีโร่ชิ้นที่ 2 ซื้อเลย อีกชิ้นเดียวก็ได้ท่าไม้ตาย', 'My second hero item. After it, only one more for my Ultimate.')
      : L('ชิ้นสุดท้าย! ซื้อแล้วใช้ท่าไม้ตายได้เลย', 'The last one! With it my Ultimate is ready.');
  }
  if (market && !P.ultOpen(r) && r.uniques === r.round) return L(`${r.uniques}/3 แล้ว! ซื้อได้รอบละ 1 ชิ้น กลับไปสู้กัน`, `${r.uniques} of 3! One a round. Back to the fight.`);
  if (P.ultOpen(r) && r.picks === 0) return L(`ท่าไม้ตายพร้อม! ฉันใช้เองเมื่อ: ${ultWhen(r)}`, `My Ultimate is ready! I cast it myself when: ${ultWhen(r)}`);
  if (market) return null;
  if (r.picks === 0 && ownNow(r)) return r.uniques ? L('แวะตลาด ซื้อของฮีโร่ชิ้นต่อไป', 'To the Market, for my next hero item.') : L('เรามีเหรียญ! แวะตลาดก่อนสู้', 'We have coins! Visit the Market before the fight.');
  if (r.round === 1) {
    if (r.picks >= 3) return L(`แตะการ์ด 1 ใบ ฉันเก่งเรื่อง${T.typeName(P.lineOf(r))}ที่สุด`, `Tap a card. I am best with ${T.typeName(P.lineOf(r))} skills.`);
    if (r.picks === 2) return L('ดี! หยิบอีกใบ วางติดกันเพื่อทำ Combo', 'Nice! One more. Put it beside the first for a Combo.');
    if (r.picks === 1) return L('ใบสุดท้ายของรอบนี้!', 'Last card of this round!');
    return L('พร้อมแล้ว! กดสู้ ไฟต์จะเล่นเอง', 'Ready! Press Fight. The fight plays by itself.');
  }
  if (r.round === 2 && r.picks > 0) return L('รอบใหม่ มีช่องเปิดเพิ่ม! หยิบการ์ดต่อ', 'New round, more open hexagons! Take cards.');
  return null;
}
/** the showcase: what to tap now (null = free). Two rounds step by step, then only the way to the Ultimate. Lit in render, guarded in the click below */
function hotNow(): string | null {
  const r = s;
  if (!r?.target || overlay || focus || explore) return null;
  const early = r.round <= 2;
  if (r.hand) return early && r.hand.do === 'place' ? '.hex.target' : null;
  const market = view === 'market';
  if (r.picks > 0) return early ? (market ? '[data-a="market"]' : '[data-a="card"]:not(.blocked)') : null;
  if (ownNow(r)) return market ? '[data-f="b-unique"]' : '[data-a="market"]';
  return early ? (market ? '[data-a="market"]' : '[data-a="fight"]') : null;
}
/** allowed beside it: reading, putting a card back, the menu */
const FREE_TAPS = '[data-a="cancel"], [data-a="card"], [data-a="menu"], [data-a="lang"], [data-a="look"], [data-a="unlook"]';
function wrongTap(t: Element): boolean {
  const q = hotNow();
  // nothing to light (a full board and no upgrade among the cards): everything is free
  if (!q || !root.querySelector(q) || t.closest(q) || t.closest(FREE_TAPS) || !t.closest('[data-a], [data-hex]')) return false;
  fightSfx('wrong');
  if (!calm.matches)
    for (const el of root.querySelectorAll(q)) el.animate([{ translate: '0' }, { translate: '-7px' }, { translate: '7px' }, { translate: '-4px' }, { translate: '0' }], { duration: 300 });
  return true;
}
/** the one line of advice: what to do now */
function advice(r: P.PickRun): string {
  if (say) return say;
  const c = r.target && !r.hand && held === null ? coach(r) : null;
  if (c) return c;
  if (r.hand?.do === 'place') return L('แตะช่องหกเหลี่ยมที่สว่าง เพื่อวาง skill', 'Tap a bright hexagon to place it');
  if (r.hand?.do === 'discard' && r.hand.sell !== undefined) return L('แตะ skill ที่จะขาย', 'Tap the skill to sell');
  if (r.hand?.do === 'discard') return r.hand.free === 'own' ? L(`แตะ skill ${T.typeName(P.lineOf(r))}ที่จะทิ้ง`, `Tap the ${T.typeName(P.lineOf(r))} skill to discard`) : L('แตะ skill ที่จะทิ้ง', 'Tap the skill to discard');
  if (r.hand?.do === 'blind') return L(`เปิดได้ ${T.nameOf(r.hand.now)}! แตะ skill ที่จะทิ้งเพื่อแลกที่`, `You opened ${T.nameOf(r.hand.now)}! Tap a skill to discard for it`);
  if (held !== null && view !== 'market') return L('ลาก skill เพื่อย้ายหรือสลับที่', 'Drag a skill to move or swap it');
  if (view === 'market' && r.picks > 0) return T.pointRule(r);
  if (view === 'market') return r.coins < 3 && !r.blood ? L('เหรียญน้อยไปนิด ดูของไว้ก่อนได้นะ', 'Short on coins? Feel free to look around') : L('เชิญเลือกดูก่อนได้เลยจ้า!', 'Welcome! Have a look around');
  if (r.two) return L('ดาบคู่! แต้มนี้หยิบได้ 2 ใบ', 'Twin blades! This skill point takes 2 skills');
  if (r.picks > 0 && r.offer.length === 2) return L('หยิบอีก 1 ใบจากที่เหลือ', 'Now take 1 of the other two');
  if (r.picks > 0) return T.pointRule(r);
  return r.coins >= 3 ? L('แวะตลาด หรือไปสู้เลย!', 'Visit the market, or fight!') : L('พร้อมแล้ว ไปสู้เลย!', 'All set. Fight!');
}

/** a skill point, beside a number */
const pointDot = '<i class="pt" aria-hidden="true"></i>';
/** phones: the keywords of the card in the hand, or (on its side) of the skill tapped on the board, over the hero */
function learnHTML(r: P.PickRun) {
  const placing = r.hand?.do === 'place' ? r.hand.card : null;
  const k = placing ?? (held === null ? null : r.board[held]);
  const html = k && kwHTML(k);
  return html ? `<div class="learn${placing ? '' : ' of-held'}">${html}</div>` : '';
}
function leftHTML(r: P.PickRun) {
  const open = P.ultOpen(r);
  const inMarket = view === 'market';
  return `<aside class="left">
    <div class="talk ${mood}"><span class="who ${inMarket ? 'merchant' : 'me'}" aria-hidden="true">${inMarket ? RABBIT : auraHTML(r) + heroHTML(r)}</span><p class="say" aria-live="polite">${esc(advice(r))}</p></div>
    <button class="mkt${inMarket ? ' on' : ''}" data-a="market" data-f="market">
      ${inMarket
        ? `<span>${L('กลับไปผังสกิล', 'Back to skill tree')}<small>${L('แต้มสกิลที่เหลือ', 'Skill points left')}</small></span><b class="purse">${pointDot}${r.picks}</b>`
        : `<span>${L('ตลาด', 'Market')}<small>${L('เหรียญที่ใช้ได้', 'Coins to spend')}</small></span><b class="purse">${coin}${r.coins}</b>`}</button>
    <button class="ult l${r.uniques}" data-a="ult" data-f="ult" aria-label="${esc(L(`ท่าไม้ตาย: ปลดล็อก ${r.uniques} จาก 3`, `Ultimate: ${r.uniques} of 3 unlocked`))}">
      <span class="uh" aria-hidden="true">${auraHTML(r)}${headHTML(r)}</span>
      <span class="ult-l">${L('ท่าไม้ตาย', 'Ultimate')} <b>${open ? L('พร้อม!', 'Ready!') : `${r.uniques}/3`}</b></span>
      <span class="keys" aria-hidden="true">${[0, 1, 2].map((n) => `<i class="${n < r.uniques ? 'on' : ''}"></i>`).join('')}</span>
      <small class="nx">${open ? esc(HEROES_BY_ID[r.hero].ult.name) : `${L('ต่อไป', 'Next')}: ${esc(T.uniqueText(r.hero, r.uniques)[0])} ${coin}${P.price(r, P.UNIQUE_COST[r.uniques])}`}</small>
    </button>
    ${learnHTML(r)}
  </aside>`;
}

// ---------------- centre: the 3 cards, or the market ----------------
/** at most one tag a card: the strongest reason to look at it */
function tagHTML(r: P.PickRun, c: P.Card) {
  if (c.special) return `<span class="tag ${c.special}" title="${esc(T.specialText(c.special))}">${T.specialName(c.special)}</span>`;
  if (c.up !== undefined) return `<span class="tag up">${L('อัปเกรด', 'Upgrade')} ${lv(c.v)} → ${lvOf(c.v) + 1}</span>`;
  if (c.kind === 'passive') return `<span class="tag passive">${T.tierTag(c.id)}</span>`;
  const best = P.bestHex(r, c);
  if (best && best.gain > 0) return `<span class="tag combo">Combo${best.gain > 1 ? ` ×${best.gain}` : ''}</span>`;
  if (SKILLS[c.id].hero) return `<span class="tag own-s">${L('skill ประจำตัว', 'Hero skill')}</span>`;
  return '';
}

/** a Combo in short: "Combo (the type it wants beside it): what it gives" */
function comboLine(id: string) {
  const { want } = P.comboOf(id);
  const icon = want === 'any' ? L('ใดก็ได้', 'any') : `<img class="ci" src="${lineIcon(want)}" alt="${esc(T.typeName(want))}">`;
  return `<span class="kw">Combo ${icon}</span>: <strong>${esc(T.comboGain(id))}</strong>`;
}
/** what "Combo (type)" means, for a card that is not on the board yet */
const comboMeanHTML = (k: P.Placed | P.Card) => (k.kind === 'skill' && !(s && noCombo(s, k)) ? `<span class="kws"><span><b>Combo</b> ${esc(T.comboMean(k.id))}</span></span>` : '');
/** a cursed skill makes no Combo, unless its owner's trait says so */
const noCombo = (r: P.PickRun, k: P.Placed) => k.special === 'cursed' && !P.fx(r, 'cursedCombo');
/** a new skill says which type its Combo wants to touch, in that type's colour, before it is picked */
function wantHTML(r: P.PickRun, c: P.Card) {
  if (c.kind !== 'skill' || c.up !== undefined || noCombo(r, c)) return '';
  const { want } = P.comboOf(c.id);
  return `<span class="want" style="--w:${want === 'any' ? 'var(--moon)' : LINE_COLORS[want]}">${comboLine(c.id)}</span>`;
}

function cardHTML(r: P.PickRun, c: P.Card, i: number) {
  const inHand = r.hand?.do === 'place' && r.hand.from === 'pick' && r.hand.card.id === c.id;
  const blocked = c.up === undefined && !P.freeHexes(r).length;
  const type = P.typeOf(c);
  const cls = `card${inHand ? ' hand' : ''}${blocked ? ' blocked' : ''}${c.special ? ` ${c.special}` : ''}${c.up !== undefined ? ' is-up' : ''}`;
  const card = `<button class="${cls}" style="--c:${color(c)};--i:${i}" data-a="card" data-i="${i}" data-card="${i}" data-f="c${i}" aria-pressed="${inHand}">
    <span class="art">${iconHTML(c)}</span>
    <b class="nm">${esc(T.nameOf(c))}</b>
    <span class="tyl"><span class="ty">${esc(T.typeName(type))}</span>${c.kind === 'skill' ? everyHTML(c) : ''}</span>
    <span class="tx">${factsHTML(c, 'card')}</span>${wantHTML(r, c)}
    <span class="ft">${blocked ? `<span class="tag need">${L('ต้องมีช่องว่าง', 'Needs a free hexagon')}</span>` : tagHTML(r, c)}</span>
  </button>`;
  // Ice Witch: a pin beside the card keeps it on the table
  if (!P.fx(r, 'keep')) return card;
  const kept = r.keep === c.id;
  return `<div class="slot">${card}<button class="pin${kept ? ' on' : ''}" data-a="keep" data-i="${i}" data-f="k${i}" aria-pressed="${kept}" ${r.hand ? 'disabled' : ''} aria-label="${esc(L(`เก็บ ${T.nameOf(c)}`, `Keep ${T.nameOf(c)}`))}">${kept ? L('เก็บไว้', 'Kept') : L('เก็บ', 'Keep')}</button></div>`;
}

function cardsHTML(r: P.PickRun) {
  const key = `${r.roll}`;
  const fresh = key !== dealt;
  dealt = key;
  const done = r.picks <= 0;
  const busy = !!r.hand;
  return `<section class="mid cards-view" aria-label="${L('ผังสกิล', 'Skill tree')}">
    <div class="stage" aria-hidden="true"></div>
    <div class="mid-h"><h2>${done ? L('แต้มสกิลหมดแล้ว', 'No skill points left') : L(`เหลือ${T.picks(r.picks)}`, `${T.picks(r.picks)} left`)}</h2>
      <span class="left-n" aria-hidden="true">${Array.from({ length: Math.max(P.PICKS, r.picks) }, (_, i) => `<i class="${i < r.picks ? 'on' : ''}"></i>`).join('')}</span></div>
    ${done ? combosHTML(r) : `<div class="cards n${r.offer.length}${fresh ? ' deal' : ''}">${r.offer.map((c, i) => cardHTML(r, c, i)).join('')}</div>`}
    <div class="mid-f">
      ${r.hand && r.hand.do !== 'blind' && !(r.hand.do === 'place' && r.hand.from === 'gift') ? `<button class="plain" data-a="cancel" data-f="cancel">${L('ยกเลิก', 'Cancel')}</button>` : ''}
      ${r.hand?.do === 'blind' ? `<button class="plain" data-a="passBlind" data-f="pass">${L(`ทิ้ง ${T.nameOf(r.hand.now)} แทน`, `Discard ${T.nameOf(r.hand.now)} instead`)}</button>` : ''}
      ${!busy && !done && r.shuffles > 0 ? `<button class="plain" data-a="shuffle" data-f="shuffle">${L('สับใหม่', 'Shuffle')} (${r.shuffles})</button>` : ''}
      ${!busy && !done ? `<button class="plain" data-a="skip" data-f="skip">${L('ข้าม', 'Skip')} +${P.skipCoins(r)} ${coin}</button>` : ''}
      ${!busy && r.bleeds > 0 ? `<button class="plain" data-a="bleed" data-f="bleed" ${r.hp > P.NUM.bloodPick ? '' : 'disabled'} aria-label="${esc(L(`เสียเลือด ${P.NUM.bloodPick} แลกแต้มสกิล 1 แต้ม`, `Lose ${P.NUM.bloodPick} HP for 1 skill point`))}">${L('+1 แต้ม', '+1 point')} ${heart(P.NUM.bloodPick)}</button>` : ''}
    </div>
  </section>`;
}

/** no picks left: the time to arrange the board, so every skill's Combo and what it still needs */
function combosHTML(r: P.PickRun) {
  /** is a skill of the type it wants on the board at all? */
  const partner = (i: number) => {
    const { want } = P.comboOf(r.board[i]!.id);
    return r.board.some((n, j) => j !== i && n?.kind === 'skill' && (want === 'any' || SKILLS[n.id].line === want));
  };
  const rows = r.board.flatMap((k, i) => {
    if (k?.kind !== 'skill') return [];
    const never = noCombo(r, k);
    const on = !!P.link(r, i);
    const { want } = P.comboOf(k.id);
    // off for one of two reasons: its partner stands somewhere else, or there is none yet
    const state = on ? L('ทำงาน', 'On') : never ? '' : partner(i) ? L('ย้ายได้', 'Move it') : want === 'any' ? L('ยังไม่มีคู่', 'No partner yet') : L(`ยังไม่มี ${T.typeName(want)}`, `No ${T.typeName(want)} yet`);
    return [{ rank: on ? 2 : never ? 3 : partner(i) ? 0 : 1, html: `<li class="${on ? 'on' : ''}"><img src="${picOf(k)}" alt=""><span><b>${esc(T.nameOf(k))}</b><small>${never ? L('ต้องสาป: ไม่มี Combo', 'Cursed: no Combo') : comboLine(k.id)}</small></span><i>${esc(state)}</i></li>` }];
  });
  const has = (rank: number) => rows.some((x) => x.rank === rank);
  const hint = has(0)
    ? L('ย้าย skill บนกระดานให้ Combo ติดมากขึ้น แล้วกดสู้', 'Move skills on the board to turn on more Combos, then fight')
    : has(1)
      ? L('รอบหน้ามองหาชนิดที่ยังขาด เพื่อให้ Combo ติด', 'Look for the missing types next round to turn on more Combos')
      : has(2) ? L('Combo ติดครบแล้ว พร้อมสู้!', 'Every Combo is on. Ready to fight!') : L('พร้อมแล้วกดสู้ได้เลย', 'Fight when you are ready');
  return `<div class="done"><p>${hint}</p><ul>${rows.sort((a, b) => a.rank - b.rank).map((x) => x.html).join('')}</ul></div>`;
}

const heart = (n: number) => `<i class="bl">♥${n}</i>`;
/** the price now: the full one struck out beside it, and the HP that stands in for missing coins (Blood price) */
function priceHTML(r: P.PickRun, n: number, full = n, life = 0) {
  if (life) return `<b class="price">${heart(life)}</b>`;
  const hp = P.bloodFor(r, n);
  return `<b class="price${hp < 0 ? ' poor' : ''}">${full > n && n ? `<s>${full}</s>` : ''}${!n ? L('ฟรี', 'Free') : hp > 0 ? `${n > hp ? `${coin}${n - hp} ` : ''}${heart(hp)}` : `${coin}${n}`}</b>`;
}

/** one thing on sale: the tile shows what it takes and gives when pointed at or tapped, the price tag buys it */
function offerHTML(r: P.PickRun, o: { key: string; kind?: T.Tag; icon?: string; sign?: string; name: string; text: string; cost: number; full?: number; pay?: string; buy: string; off?: boolean; sold?: boolean }) {
  const cost = o.pay || (o.cost ? L(`${o.cost} เหรียญ`, `${o.cost} coins`) : L('ฟรี', 'free'));
  return `<div class="offer${o.kind ? ` k-${o.kind}` : ''}${o.sold ? ' sold' : ''}${lookAt === o.key ? ' read' : ''}" data-look="${o.key}">
    <button class="rd-b" data-a="look" data-v="${o.key}" data-f="l-${o.key}" aria-pressed="${lookAt === o.key}" aria-label="${esc(L(`อ่าน ${o.name}`, `Read ${o.name}`))}"></button>
    ${o.kind ? `<em><i aria-hidden="true">${T.KIND_ICON[o.kind]}</i> ${esc(o.sign ?? T.kindName(o.kind))}</em>` : ''}${o.icon ? `<span class="pic" aria-hidden="true">${o.icon}</span>` : ''}<b>${esc(o.name)}</b><small>${esc(o.text)}</small>
    ${o.sold ? `<span class="price out">${L('หมด', 'Sold')}</span>` : `<button class="buy" ${o.buy} data-f="b-${o.key}" ${r.hand || o.off ? 'disabled' : ''} aria-label="${esc(L(`ซื้อ ${o.name} จ่าย ${cost}`, `Buy ${o.name} for ${cost}`))}">${o.pay ? `<b class="price">${esc(o.pay)}</b>` : priceHTML(r, o.cost, o.full)}</button>`}</div>`;
}

/** the free discard only takes the hero's own type */
const ownOnly = (r: P.PickRun) => P.fx(r, 'freeOwn');
function marketHTML(r: P.PickRun) {
  const none = !r.board.some((k) => !!k);
  const open = P.ultOpen(r);
  const nth = P.ownOnSale(r);
  const [un, ut] = open ? ['', ''] : T.uniqueText(r.hero, nth);
  const gift = (id: P.GiftId, short: string) => offerHTML(r, { key: id, name: T.offerText(id)[0], text: short, cost: P.price(r, P.GIFT_COST[id]), full: P.GIFT_COST[id], sold: r.out.includes(id), buy: `data-a="gift" data-v="${id}"` });
  const drop = (key: string, name: string, text: string, how: 'random' | 'chosen' | 'again' | null, off = none) => offerHTML(r, { key, name, text, cost: how ? P.discardCost(r, how) : 0, full: how ? P.COST[how] : 0, off, buy: `data-a="${key}"` });
  return `<section class="mid market-view" aria-label="${L('ตลาด', 'Market')}">
    <div class="shelves">
      <div class="awning" aria-hidden="true"></div>
      <div class="sh-h"><b class="purse" aria-label="${esc(L(`มี ${r.coins} เหรียญ`, `You have ${r.coins} coins`))}">${coin}${r.coins}</b><h2>${L('ของวันนี้', 'Today’s goods')}</h2><button class="plain stock earn" data-a="look" data-v="income" data-look="income" data-f="income">+${T.incomeLines(r).reduce((a, [, n]) => a + n, 0)} ${coin}<span> ${L('รอบหน้า', 'next round')}</span></button><button class="plain stock bag" data-a="look" data-v="bag" data-f="bag">${L('ถุง', 'Bag')} ${r.traits.length + r.deals.length}</button></div>
      <div class="offers goods">
        ${open
          ? `<div class="offer k-hero done-u"><em><i aria-hidden="true">👑</i> 3/3</em><b>${L('ท่าไม้ตายพร้อม', 'Ultimate ready')}</b><small>${esc(T.ultPlus(r.hero))}</small></div>`
          : offerHTML(r, { key: 'unique', kind: 'hero', sign: L(`ฮีโร่ ${nth + 1}/3`, `Hero ${nth + 1}/3`), icon: `<img src="${skillIcon(HEROES_BY_ID[r.hero].unique)}" alt="">`, name: un, text: ut, cost: P.price(r, P.UNIQUE_COST[nth]), full: P.UNIQUE_COST[nth], sold: r.out.includes('unique'), buy: 'data-a="unique"' })}
        ${r.market.map((o, i) => { const [name, text] = T.offerText(o.id, o.line, o.folk); return offerHTML(r, { key: `m${i}`, kind: T.kindOf(o), icon: T.ICON[o.id], name, text: P.isQuest(o.id) ? `${text} → ${P.QUEST_COINS[o.id]} 🪙` : text, cost: P.price(r, o.cost), full: o.cost, pay: T.payText(o.id), sold: o.sold, buy: `data-a="buy" data-i="${i}" data-v="${o.id}"` }); }).join('')}
      </div>
      <div class="sh-h second"><h2>${L('มีขายเสมอ', 'Always here')}</h2></div>
      <div class="offers always">
        ${gift('randomSkill', L('ได้ 1 ใบ', 'Get 1'))}
        ${gift('blind', L('คว่ำหน้า 5 ใบ', '5 face down'))}
        ${drop('dRandom', L('สุ่มทิ้ง', 'Random discard'), L('หาย 1 ใบ', 'Lose 1'), 'random')}
        ${drop('dChosen', L('เลือกทิ้ง', 'Chosen discard'), L('คุณเลือกใบ', 'You choose'), 'chosen')}
        ${drop('dAgain', L('ทิ้ง + แต้มสกิล', 'Discard + point'), L('ได้แต้มสกิล 1', '+1 skill point'), 'again')}
        ${r.freeDiscards > 0 ? drop('freeDiscard', ownOnly(r) ? L(`ทิ้ง${T.typeName(P.lineOf(r))}ฟรี`, `Free ${T.typeName(P.lineOf(r))} discard`) : L('ทิ้งฟรี', 'Free discard'), L('รอบละครั้ง', 'Once a round'), null, !r.board.some((k) => k && (!ownOnly(r) || P.typeOf(k) === P.lineOf(r)))) : ''}
      </div>
    </div>
    <div class="peek${lookAt || openTrait !== null || r.hand ? ' open' : ''}" aria-live="polite">${peekHTML(r)}</div>
  </section>`;
}

// ---------------- under the shelves: an example of what you point at, or the traits you own ----------------
const miniHTML = (k: P.Placed) => `<li class="${k.special ?? ''}" style="--c:${color(k)}">${iconHTML(k)}<span><b>${esc(T.nameOf(k))}</b><small>${factsHTML(k, true)}</small></span></li>`;
const traitHTML = (r: P.PickRun, t: P.Trait) => {
  const kw = T.keywordOf(r, t);
  const change = T.traitChange(r, t);
  const ex = P.samples(r, t);
  return `${change ? `<p class="chg">${esc(change)}</p>` : ''}${kw ? `<p class="kw"><b>${esc(kw[0])}</b> ${esc(kw[1])}</p>` : ''}
    ${ex.length ? `<ul class="ex" aria-label="${L('ตัวอย่าง', 'Examples')}">${ex.map(miniHTML).join('')}</ul>` : ''}`;
};
/** what a buy takes and what it gives, side by side */
const termsHTML = (t: T.Terms) => `<div class="terms"><p class="lose"><b>${L('คุณเสีย', 'You lose')}</b>${(t.lose.length ? t.lose : [L('ไม่เสียอะไร', 'Nothing')]).map((x) => `<span>${esc(x)}</span>`).join('')}</p>
    <p class="get"><b>${L('คุณได้', 'You get')}</b>${t.get.map((x) => `<span>${esc(x)}</span>`).join('')}</p></div>`;
/** traits, then quests and 2-round deals: one list, so one tap opens any of them */
const ownedHTML = (r: P.PickRun, sub: boolean) => [
  ...r.deals.map((d, i) => ({ i: r.traits.length + i, k: T.kindOf(d), n: T.dealText(d)[0], s: T.dealLeft(r, d), always: true })),
  ...r.traits.map((t, i) => ({ i, k: T.kindOf(t), n: T.traitText(r.hero, t)[0], s: T.traitLeft(r, t), always: false })),
].map((x) => `<button class="trait k-${x.k}${openTrait === x.i ? ' sel' : ''}" data-a="trait" data-i="${x.i}" data-f="t${x.i}" aria-pressed="${openTrait === x.i}"><b><i aria-hidden="true">${T.KIND_ICON[x.k]}</i> ${esc(x.n)}</b>${sub || x.always ? `<small>${esc(x.s)}</small>` : ''}</button>`).join('');
/** all about owned thing i (ownedHTML's numbers): what it does, how long it stays, the number it changes */
function ownedTip(r: P.PickRun, i: number) {
  const t = r.traits[i];
  const d = r.deals[i - r.traits.length];
  if (!t && !d) return '';
  const [name, text] = t ? T.traitText(r.hero, t) : T.dealText(d);
  const k = T.kindOf(t ?? d);
  // before → after: the run without it, then with it
  const change = t && T.traitChange({ ...r, traits: r.traits.filter((_, j) => j !== i) }, t);
  const kw = t && T.keywordOf(r, t);
  return `<b>${esc(name)}</b> <small>${T.KIND_ICON[k]} ${esc(T.kindName(k))}</small><p>${esc(text)}</p>${change ? `<p class="chg">${esc(change)}</p>` : ''}${kw ? `<p class="kws"><span><b>${esc(kw[0])}</b> ${esc(kw[1])}</span></p>` : ''}<p class="go-in">⏱ ${esc(t ? T.traitLeft(r, t) : T.dealLeft(r, d))}</p>`;
}
/** the words of the owned thing that is open; only a trait can be removed */
function openText(r: P.PickRun): { text: [string, string]; trait: boolean } | null {
  if (openTrait === null) return null;
  const t = r.traits[openTrait];
  const d = r.deals[openTrait - r.traits.length];
  return t ? { text: T.traitText(r.hero, t), trait: true } : d ? { text: T.dealText(d), trait: false } : null;
}
/** on a phone the box lies over the shelves: a way out of it, and the buy again */
const boxHTML = (key: string) => `<div class="box-b"><button class="plain" data-a="unlook" data-f="unlook">${L('ปิด', 'Close')}</button>${key ? `<button class="go" data-a="buyLook" data-v="${key}" data-f="buyLook">${L('ซื้อ', 'Buy')}</button>` : ''}</div>`;
const removeHTML = () => `<button class="plain" data-a="removeTrait" data-f="rt">${L('เอาออก', 'Remove')} ${P.COST.removeTrait} ${coin}</button>`;
function peekHTML(r: P.PickRun): string {
  const key = lookOver ?? lookAt;
  const head = (n: string, d: string) => `<div class="pk-h"><b>${esc(n)}</b> <span>${esc(d)}</span></div>`;
  if (r.hand?.do === 'discard') return `<div class="own-t"><div class="pk-h"><b>${L('ทิ้ง skill', 'Discard a skill')}</b> <span>${esc(advice(r))}</span></div><button class="plain" data-a="cancel" data-f="cancel">${L('ยกเลิก', 'Cancel')}</button></div>`;
  if (key === 'income') {
    const lines = T.incomeLines(r);
    return `${head(L('เหรียญรอบหน้า', 'Coins next round'), '')}<ul class="pay">${lines.map(([a, n]) => `<li class="${n ? '' : 'no'}"><span>${esc(a)}</span><b>+${n} ${coin}</b></li>`).join('')}</ul>
      <p class="kw">${L(`ชนะได้อีก ${P.winCoins(r)} แพ้หรือเสมอได้ ${P.COINS_LOSS}`, `A win adds ${P.winCoins(r)} more, a loss or a draw ${P.COINS_LOSS}`)}</p>${boxHTML('')}`;
  }
  if (key) {
    const o = /^m\d$/.test(key) ? r.market[Number(key[1])] : null;
    const t: P.Trait | null = o ? { id: o.id, line: o.line } : key === 'unique' && !P.ultOpen(r) ? { id: 'unique', n: P.ownOnSale(r) } : null;
    const name = o ? T.offerText(o.id, o.line, o.folk)[0] : t ? T.traitText(r.hero, t)[0] : '';
    const title = (n: string, k: T.Tag, when = '') => `<div class="pk-h k-${k}"><b>${esc(n)}</b> <em>${T.KIND_ICON[k]} ${T.kindName(k)}</em>${when ? ` <span class="when">⏱ ${esc(when)}</span>` : ''}</div>`;
    if (o?.sold || r.out.includes(key as P.GiftId | 'unique')) return `${t ? title(name, T.kindOf(t)) : head(...T.offerText(key as P.GiftId))}<p class="kw">${L('ขายแล้ว รอบหน้ามีของใหม่', 'Sold. New goods next round')}</p>`;
    if (t) {
      const terms = T.termsOf(r, o ?? 'unique');
      const who = o?.folk ? `<p class="kw"><b>${esc(T.folkName(o.folk))}</b> ${P.FOLK[o.folk].map((h) => esc(HEROES_BY_ID[h].name)).join(', ')}</p>` : '';
      return title(name, T.kindOf(t), terms.when) + termsHTML(terms) + who + traitHTML(r, t) + boxHTML(key);
    }
    if (key === 'blind' || key === 'randomSkill') {
      const [n, d] = T.offerText(key);
      return `${head(n, '')}${termsHTML({ lose: T.costLines(r, P.price(r, P.GIFT_COST[key])), get: [d], when: '' })}<div class="backs" aria-hidden="true">${'<i>?</i>'.repeat(key === 'blind' ? 5 : 1)}</div>${boxHTML(key)}`;
    }
    const rule: Record<string, [string, string]> = {
      dRandom: [L('สุ่มทิ้ง', 'Random discard'), L('skill 1 ใบในนี้จะหายไป ช่องจะว่าง', 'One of these goes away and frees its hexagon')],
      dAgain: [L('สุ่มทิ้ง + แต้มสกิล', 'Discard + point'), L('skill 1 ใบในนี้จะหายไป แล้วได้แต้มสกิล 1 แต้ม', 'One of these goes away, and you get 1 skill point')],
      dChosen: [L('เลือกทิ้ง', 'Chosen discard'), L('แตะ skill บนกระดานที่ไม่ต้องการ ช่องจะว่าง', 'Tap the skill you do not want on the board. Its hexagon is free again')],
      freeDiscard: [L('ทิ้งฟรี', 'Free discard'), ownOnly(r) ? L(`แตะ skill ${T.typeName(P.lineOf(r))}ที่ไม่ต้องการ`, `Tap the ${T.typeName(P.lineOf(r))} skill you do not want`) : L('แตะ skill ที่ไม่ต้องการ', 'Tap the skill you do not want')],
    };
    if (rule[key]) {
      const mine = r.board.filter((k): k is P.Placed => !!k && (key !== 'freeDiscard' || !ownOnly(r) || P.typeOf(k) === P.lineOf(r)));
      const how = ({ dRandom: 'random', dAgain: 'again', dChosen: 'chosen' } as const)[key as 'dRandom'];
      return `${head(rule[key][0], '')}${termsHTML({ lose: [...T.costLines(r, how ? P.discardCost(r, how) : 0), key === 'dRandom' || key === 'dAgain' ? L('skill สุ่ม 1 ใบ', '1 random skill') : L('skill 1 ใบที่คุณเลือก', '1 skill you choose')], get: [key === 'dAgain' ? L('ช่องว่าง 1 ช่อง และแต้มสกิล 1 แต้ม', 'A free hexagon and 1 skill point') : L('ช่องว่าง 1 ช่อง', 'A free hexagon')], when: '' })}${mine.length ? `<div class="own">${mine.map((k) => `<span title="${esc(T.nameOf(k))}">${iconHTML(k)}</span>`).join('')}</div>` : `<p class="kw">${L('ยังไม่มี skill บนกระดาน', 'No skill on the board yet')}</p>`}${boxHTML(key)}`;
    }
  }
  const t = openText(r);
  return `<div class="pk-h"><b>${L('ของของคุณ', 'Your bag')}</b> <span>Trait ${r.traits.length}/${P.MAX_TRAITS} · ${L('ภารกิจและของ 2 รอบ', 'Quests and 2-round goods')} ${r.deals.length}/${P.MAX_DEALS}</span></div>
    ${r.traits.length + r.deals.length ? `<div class="inv">${ownedHTML(r, true)}</div>` : `<p class="kw">${L('ยังว่าง ชี้หรือแตะของในร้านเพื่อดูว่าเสียอะไรและได้อะไร', 'Empty. Point at or tap any goods to see what you lose and what you get')}</p>`}
    ${t ? `<div class="own-t"><p>${esc(t.text[1])}</p>${t.trait ? removeHTML() : ''}</div>` : ''}${boxHTML('')}`;
}

// ---------------- right: the hexagon board ----------------
/** a skill's round picture on its hexagon: how big, and how far above the middle (the level dots are under it) */
const PIC_R = 27;
const PIC_Y = -8;
/** one heartbeat of the skills whose Combo is active (`heartbeat` in pick.css). The board is drawn anew on every tap: the beat goes on from where it was */
const BEAT_MS = 1600;

/** a rune's shape as a small sign: its skills as dots, its Combos as lines */
function runeSign(u: P.Rune) {
  const at = u.at.map(([a, b]) => [a + b / 2, b * 0.866]);
  const [xs, ys] = [at.map((q) => q[0]), at.map((q) => q[1])];
  const [mx, my] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const p = at.map(([x, y]) => [((x - mx) * 9).toFixed(1), ((y - my) * 9).toFixed(1)]);
  return `<svg class="rs" viewBox="-13 -13 26 26" aria-hidden="true"><path d="${u.bonds.map(([i, j]) => `M${p[i].join(' ')}L${p[j].join(' ')}`).join('')}"/>${p.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6"/>`).join('')}</svg>`;
}
/** every rune with its shape and what it gives, the awake ones lit */
function runesHTML(r: P.PickRun) {
  const on = new Set(P.runes(r).map((x) => x.rune.id));
  return `<div class="runes-l"><p>${esc(T.runeRule())}</p><ul>${P.RUNES.map((u) => `<li class="${on.has(u.id) ? 'on' : ''}">${runeSign(u)}<b>${esc(T.runeName(u.id))}</b> <span>${esc(T.runeGain(u))}</span></li>`).join('')}</ul></div>`;
}

function boardHTML(r: P.PickRun) {
  const h = r.hand;
  const placing = h?.do === 'place' ? h.card : null;
  const best = placing ? P.bestHex(r, placing) : null;
  const dropping = h?.do === 'discard' || h?.do === 'blind';
  const links = P.links(r);
  // the bonds and skills that draw a rune shine in gold
  const runes = P.runes(r);
  const inRune = new Set(runes.flatMap((x) => x.hexes));
  const hexes = P.HEXES.map((_, i) => {
    const k = r.board[i];
    const [x, y] = hexPos(i);
    const open = P.isOpen(r, i);
    const canDrop = dropping && k && (h?.do !== 'discard' || h.free !== 'own' || P.typeOf(k) === P.lineOf(r));
    const target = placing ? open && !k : drag?.kind === 'hex' && drag.i !== i && open;
    const cls = `hex${open ? '' : ' shut'}${k ? ' full' : ''}${target ? ' target' : ''}${best?.hex === i && best.gain > 0 ? ' best' : ''}${held === i ? ' held' : ''}${canDrop ? ' drop' : ''}${k?.special ? ` ${k.special}` : ''}${k?.kind === 'passive' ? ' passive' : ''}${links.some((l) => l.from === i) ? ' pulses' : ''}`;
    const label = k ? `${T.nameOf(k)} ${k.kind === 'skill' ? lv(k.v) : ''}` : open ? L('ช่องว่าง', 'Free hexagon') : i === P.BONUS_HEX ? T.bonusRule(r) : L('ยังไม่เปิด', 'Closed');
    const inner = k
      ? `${k.kind === 'skill' ? `${links.some((l) => l.from === i) ? `<radialGradient id="lit${i}"><stop offset=".55" stop-color="${color(k)}" stop-opacity=".85"/><stop offset=".75" stop-color="${color(k)}" stop-opacity=".32"/><stop offset="1" stop-color="${color(k)}" stop-opacity="0"/></radialGradient><circle class="lit" cy="${PIC_Y}" r="44" fill="url(#lit${i})"/><circle class="wave" cy="${PIC_Y}" r="${PIC_R}"/>` : ''}<image href="${picOf(k)}" x="${-PIC_R}" y="${PIC_Y - PIC_R}" width="${2 * PIC_R}" height="${2 * PIC_R}"/>${inRune.has(i) ? `<circle class="rune-c" cy="${PIC_Y}" r="${PIC_R + 4}"/>` : ''}` : `<text class="hx-p" y="6">${P.passiveOf(k.id).icon}</text>`}
         ${k.kind === 'skill' ? `<g class="pips">${[0, 1, 2].map((n) => `<circle cx="${(n - 1) * 8.5}" cy="29" r="3.2" class="${n < lvOf(k.v) ? 'on' : ''}"/>`).join('')}</g>` : ''}`
      : open
        ? '<text class="hx-plus" y="9">+</text>'
        : i === P.BONUS_HEX
          ? (() => { const [a, b] = P.bonusProgress(r); return `<text class="hx-lock" y="-3">${L('โบนัส', 'Bonus')}</text><text class="hx-lock n" y="17">${a + b}/3</text>`; })()
          : i < P.openByRound(r.round + 1)
            ? `<text class="hx-lock" y="6">${L('รอบ', 'Round')} ${r.round + 1}</text>`
            : '';
    return `<g class="${cls}" transform="translate(${x} ${y})" data-hex="${i}" data-f="h${i}" tabindex="0" role="button" aria-label="${esc(label)}" style="--c:${k ? color(k) : '#8d82b8'}"><path d="${HEX_PATH}"/>${inner}</g>`;
  });
  return `<svg class="board${placing ? ' placing' : ''}${dropping ? ' dropping' : ''}" viewBox="-218 -204 436 408" style="--beat:${-Math.round(performance.now() % BEAT_MS)}ms;--turn:${-Math.round(performance.now() % 14_000)}ms" role="group" aria-label="${L('กระดาน', 'Board')}">${hexes.join('')}${bondsHTML(r.board, links, runes, PIC_R, PIC_Y)}</svg>`;
}

/** what the Combo of the skill on hexagon i asks for, lit when it is active */
function comboHTML(r: P.PickRun, i: number) {
  const k = r.board[i];
  if (k?.kind !== 'skill' || (k.special === 'cursed' && !P.fx(r, 'cursedCombo'))) return '';
  const on = !!P.link(r, i);
  return `<p class="cb${on ? ' on' : ''}">${comboLine(k.id)}${on ? ' ✓' : ''}</p>`;
}

/** under the board: the skill you tapped, or your traits */
function infoHTML(r: P.PickRun) {
  const k = held === null ? null : r.board[held];
  if (k && held !== null) {
    return `<div class="info held-i"><div><b>${esc(T.nameOf(k))} ${k.kind === 'skill' ? `<small>${lv(k.v)}</small>` : ''}</b>
      <p>${factsHTML(k, true)}</p>${kwHTML(k)}
      ${k.special ? `<p class="${k.special}">${T.specialName(k.special)}: ${esc(T.specialText(k.special))}</p>` : ''}
      ${comboHTML(r, held)}</div><div class="info-b">
      ${k.kind === 'skill' ? `<button class="plain" data-a="see" data-f="see">${L('ดูเส้นทาง', 'See its paths')}</button>` : ''}
      ${k.special ? `<button class="plain" data-a="clean" data-f="clean">${T.cleanLabel(r)}${P.cleanCost(r) ? ` ${coin}` : ''}</button>` : ''}
    </div></div>`;
  }
  // a card in the hand: its keywords (on a phone they lie over the hero, see leftHTML)
  if (r.hand?.do === 'place' && kwHTML(r.hand.card)) return `<div class="info hold">${kwHTML(r.hand.card)}</div>`;
  // in the market they are listed under the shelves
  if (!(r.traits.length + r.deals.length) || view === 'market') return `<div class="info quiet"><p>${esc(r.bonusOpen ? L('แตะ skill เพื่อดู ลากเพื่อย้าย', 'Tap a skill to read it, drag to move it') : T.bonusRule(r))}</p></div>`;
  return `<div class="traits" role="group" aria-label="Traits">${ownedHTML(r, false)}</div>`;
}

let openTrait: number | null = null;
/** the list of runes is open under the board */
let openRunes = false;
function traitPop(r: P.PickRun) {
  const t = openText(r);
  if (!t) return infoHTML(r);
  return `<div class="info held-i pop"><div><b>${esc(t.text[0])}</b><p>${esc(t.text[1])}</p></div><div class="info-b"><button class="plain" data-a="closeTrait" data-f="ct">${L('ปิด', 'Close')}</button>${t.trait ? removeHTML() : ''}</div></div>`;
}

function rightHTML(r: P.PickRun) {
  const n = P.links(r).length;
  const awake = new Set(P.runes(r).map((x) => x.rune.id));
  return `<aside class="right">
    <div class="r-h"><b>${esc(HEROES_BY_ID[r.hero].name)}</b><button class="runes${openRunes ? ' sel' : ''}" data-a="runes" data-f="runes" aria-expanded="${openRunes}" aria-label="${L('รูน', 'Runes')}">${P.RUNES.map((u) => `<i class="${awake.has(u.id) ? 'on' : ''}">${runeSign(u)}</i>`).join('')}</button><span class="cn${n ? ' on' : ''}">Combo ${n}</span></div>
    ${boardHTML(r)}
    <div class="under">${openRunes ? `<div class="info held-i runes-p">${runesHTML(r)}</div>` : openTrait !== null && view !== 'market' ? traitPop(r) : infoHTML(r)}</div>
    <button class="fight${r.picks > 0 ? ' wait' : ''}${sureFight ? ' sure' : ''}" data-a="fight" data-f="fight" ${!P.canFight(r) || r.hand ? 'disabled' : ''}>${sureFight ? (T.lostPoints(r) ? L(`${T.picks(T.lostPoints(r))}จะหายไป สู้เลย?`, `Lose ${T.picks(T.lostPoints(r))} and fight?`) : L(`ยังเหลือ${T.picks(r.picks)} สู้เลย?`, `${T.picks(r.picks)} left. Fight anyway?`)) : L('สู้!', 'Fight!')}</button>
  </aside>`;
}

/** one button, always at the same place: tree on, tree off */
const treeToggle = (on: boolean) => `<button class="plain tgl" data-a="${on ? 'unexplore' : 'tree'}" data-f="${on ? 'untree' : 'tree'}" aria-pressed="${on}"><i aria-hidden="true"></i>${L('สกิลทั้งหมด', 'All skills')}</button>`;

function topHTML(r: P.PickRun) {
  return `<header class="top">
    <span class="hp" aria-label="HP ${r.hp}/${START_HP}"><i aria-hidden="true">♥</i><b>${r.hp}</b><small>/${START_HP}</small></span>
    <span class="rd">${L('รอบที่', 'Round')} <b>${r.round}</b></span>
    <span class="wn" aria-label="${esc(L(`ชนะ ${r.wins} จาก ${P.winsNeeded(r)}`, `${r.wins} of ${P.winsNeeded(r)} wins`))}"><i aria-hidden="true">★</i><b>${r.wins}</b><small>/${P.winsNeeded(r)}</small></span>
    <span class="grow"></span>
    <span class="menu"><button class="plain" data-a="menu" data-f="menu" aria-expanded="${menu}" aria-label="${L('เมนู', 'Menu')}">☰</button>
      ${menu ? `<span class="menu-p"><button data-a="lang" data-f="lang">${getLang() === 'th' ? 'English' : 'ภาษาไทย'}</button>${hooks.own ? `<button data-a="giveUp" data-f="giveUp">${sureGiveUp ? L('ฮีโร่จะหายไปตลอดกาล แน่ใจไหม', 'The hero is gone forever. Sure?') : L('ยอมแพ้', 'Give up')}</button>` : `<button data-a="restart" data-f="restart">${L('เริ่มเกมใหม่', 'New game')}</button>`}${hooks.leave ? `<button data-a="leave" data-f="leave">${L('พักไว้ก่อน', 'Leave for now')}</button>` : ''}</span>` : ''}</span>
    ${treeToggle(false)}
  </header>`;
}

/** the quests that ended with a fight: paid, or out of time (the Arena's result shows them too) */
export const questHTML = (f: FightResult) => (f.quests ?? []).map((q) => `<p class="quest-r ${q.done ? 'on' : ''}">📜 ${esc(T.offerText(q.id, undefined, q.folk)[0])}: ${q.done ? `<b>+${q.coins} 🪙</b>` : L('ไม่สำเร็จ', 'not done')}</p>`).join('');

// ---------------- overlays ----------------
function overHTML(): string {
  if (overlay === 'heroes')
    return `<div class="sheet heroes"><h1>${L('เลือกฮีโร่', 'Choose a hero')}</h1><p class="sub">${offline ? T.errText('net', s!) : L('โหมดทดลอง · ยังไม่ให้รางวัล', 'Test mode. No rewards yet')}</p>
      <div class="hero-row">${P.PICK_HEROES.map((h) => { const d = HEROES_BY_ID[h]; return `<button class="hero" data-a="hero" data-v="${h}" style="--c:${LINE_COLORS[d.line]}"><img src="${skillIcon(d.unique)}" alt=""><b>${esc(d.name)}</b><span class="ty">${esc(T.typeName(d.line))}</span><small>${esc(T.heroLine(h))}</small></button>`; }).join('')}</div>
      <button class="plain" data-a="lang">${getLang() === 'th' ? 'English' : 'ภาษาไทย'}</button>${hooks.leave ? ` <button class="plain" data-a="leave">${L('กลับสนามประลอง', 'Back to the Arena')}</button>` : ''}</div>`;
  if (!s || !overlay) return '';
  if (overlay === 'ult') {
    const u = HEROES_BY_ID[s.hero].ult;
    const one = (t: string) => t.split(' · Lv2 ')[0];
    return `<div class="sheet small"><p class="sub">${L('ท่าไม้ตาย', 'Ultimate')} ${s.uniques}/3</p><h2>${esc(u.name)}</h2>
      <ol class="ulist">${[0, 1, 2].map((n) => { const [a, b] = T.uniqueText(s!.hero, n); return `<li class="${n < s!.uniques ? 'on' : ''}"><b>${esc(a)}</b> <span class="pr">${coin}${P.UNIQUE_COST[n]}</span><small>${esc(b)}</small></li>`; }).join('')}</ol>
      <p>${L('ซื้อครบ 3 อย่างในตลาด จึงใช้ท่าไม้ตายในไฟต์ได้', 'Buy all 3 in the market and your hero can use this in a fight.')}</p>
      <dl><dt>${L('ใช้เมื่อ', 'Cast when')}</dt><dd>${esc(one(u.trigger))}</dd><dt>${L('ผล', 'Effect')}</dt><dd>${esc(one(u.effect))}</dd><dt>${L('ใหม่', 'New')}</dt><dd>${esc(T.ultPlus(s.hero))}</dd></dl>
      <button class="go" data-a="close">${L('ปิด', 'Close')}</button></div>`;
  }
  const { fight: f, round } = overlay;
  const end = s.phase !== 'pick';
  if (end && hooks.own) {
    const n = HEROES_BY_ID[s.hero].name;
    const won = s.phase === 'won';
    const paid = [f.paid?.stardust ? L(`+${f.paid.stardust} ผงดาว`, `+${f.paid.stardust} stardust`) : '', f.paid?.eggs ? L(`+${f.paid.eggs} ไข่`, `+${f.paid.eggs} egg${f.paid.eggs > 1 ? 's' : ''}`) : ''].filter(Boolean).join(' · ');
    return `<div class="sheet small result ${won ? 'w' : 'l'}"><h1>${esc(won ? L(`${n} ฝึกสำเร็จแล้ว!`, `${n} is trained!`) : L(`${n} จากไปแล้ว`, `${n} is gone`))}</h1>
      <p>${won ? L('build จากเกมนี้จะอยู่กับพวกเขาตลอดไป', 'The build from this run stays with them for good.') : L(`ชนะไป ${s.wins} จาก ${P.winsNeeded(s)} ไฟต์ ฮีโร่ที่แพ้จะไม่กลับมาอีก`, `They won ${s.wins} of ${P.winsNeeded(s)} fights. A hero who loses does not come back.`)}</p>${paid ? `<p class="gain">${paid}</p>` : ''}
      <button class="go" data-a="leave" data-f="go">${L('กลับเมือง', 'Back to town')}</button></div>`;
  }
  return `<div class="sheet small result ${f.won ? 'w' : f.draw ? 'd' : 'l'}">
    <h1>${s.phase === 'won' ? L('ชนะทั้งเกม!', 'You cleared the game!') : s.phase === 'dead' ? L('จบเกม', 'Game over') : f.won ? L('ชนะ!', 'You won!') : f.draw ? L('เสมอ', 'Draw') : L('แพ้', 'You lost')}</h1>
    <p>${esc(L(`รอบที่ ${round} · สู้กับ ${HEROES_BY_ID[f.foe].name}${f.name ? ` ของ ${f.name}` : ''} · ${f.secs} วิ`, `Round ${round} against ${f.name ? `${f.name}’s ` : ''}${HEROES_BY_ID[f.foe].name}, ${f.secs}s`))}</p>
    <p class="gain">${f.won ? `+1 ★ · +${P.winCoins(s)} ${coin}` : `${f.lost ? `−${f.lost} ♥ · ` : ''}+${P.COINS_LOSS} ${coin}`}</p>${questHTML(f)}
    <button class="go" data-a="${end ? 'restart' : 'close'}" data-f="go">${end ? L('เล่นใหม่', 'Play again') : L(`ไปรอบที่ ${s.round}`, `Go to round ${s.round}`)}</button>${end && hooks.leave ? `<button class="plain" data-a="leave">${L('กลับสนามประลอง', 'Back to the Arena')}</button>` : ''}</div>`;
}

// ---------------- the tree in front ----------------
const upright = () => matchMedia(MEDIA.upright).matches;
/** the map of one skill, in % of its box: the skill, 2 paths, 4 ends. It grows right, or down on an upright phone */
const SPOT: Record<string, [number, number]> = { '': [0, 50], a: [33, 24], b: [33, 76], a1: [64, 9], a2: [64, 36.5], b1: [64, 63.5], b2: [64, 91] };
const spot = (v: string): [number, number] => {
  const [far, side] = SPOT[v];
  return upright() ? [side, 9 + far * 1.18] : [8 + far, side];
};
const canTake = (v: string) => focus?.card != null && !!s?.offer[focus.card]?.paths?.includes(v);

function focusHTML(r: P.PickRun): string {
  const f = focus!;
  const color = LINE_COLORS[SKILLS[f.id].line];
  const own = f.v !== 'none';
  const state = (v: string) => (own && f.v.startsWith(v) ? 'on' : own && !v.startsWith(f.v) ? 'gone' : canTake(v) ? 'can' : 'later');
  const lines = VARIANTS.filter((v) => v).map((v) => {
    const [a, b] = [spot(v.slice(0, -1)), spot(v)];
    return `<path class="${state(v)}" d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}"/>`;
  });
  const nodes = VARIANTS.map((v) => {
    const [x, y] = spot(v);
    const k = { id: f.id, kind: 'skill' as const, v };
    return `<button class="node lv${lvOf(v)} ${state(v)}${f.sel === v ? ' sel' : ''}" style="left:${x}%;top:${y}%" data-a="node" data-v="${v}" data-f="n${v}" aria-pressed="${f.sel === v}">
      <span class="ball">${v ? `<em aria-hidden="true">${mockIcon(f.id, v)}</em><i>${lvOf(v)}</i>` : `<img src="${skillIcon(f.id)}" alt="">`}</span>
      <span class="nt"><b>${esc(T.nameOf(k))}</b>${everyHTML(k)}<small>${factsHTML(k, 'card')}</small></span></button>`;
  });
  return `<section class="focus" style="--c:${color}">
    <div class="ly-h"><button class="plain" data-a="unfocus" data-f="unfocus">← ${L('กลับ', 'Back')}</button><h2>${f.card !== null ? L('เลือกเส้นทาง', 'Choose a path') : esc(SKILLS[f.id].name)}</h2></div>
    <div class="map"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>${nodes.join('')}</div>
    ${detailHTML(r)}
  </section>`;
}

function detailHTML(r: P.PickRun): string {
  const f = focus!;
  if (f.sel === null)
    return `<div class="detail empty"><p>${f.card !== null ? L('แตะเส้นทางเพื่ออ่าน ดูได้ถึงปลายทาง แล้วค่อยเลือก', 'Tap any step to read it, all the way to the end. Then choose') : L('แตะแต่ละขั้นเพื่ออ่าน', 'Tap any step to read it')}</p></div>`;
  const k = { id: f.id, kind: 'skill' as const, v: f.sel };
  const from = f.v === 'none' ? '' : f.v;
  const diff = f.sel !== from && f.sel.startsWith(from) ? upgradeDiff(nodeOf({ id: f.id, v: from }), nodeOf({ id: f.id, v: f.sel }), getLang() === 'th').slice(0, 6) : [];
  const parent = f.sel.slice(0, -1);
  const why = canTake(f.sel)
    ? ''
    : f.v !== 'none' && f.v.startsWith(f.sel)
      ? L('คุณมีขั้นนี้แล้ว', 'You own this step')
      : f.v !== 'none' && !f.sel.startsWith(f.v)
        ? L('คุณเลือกอีกทางไปแล้ว', 'You took the other path')
        : lvOf(f.sel) === 3
          ? L(`ต่อจาก ${T.nameOf({ ...k, v: parent })}${r.round < P.LV3_ROUND ? ` · เปิดรอบ ${P.LV3_ROUND}` : ''}`, `Comes after ${T.nameOf({ ...k, v: parent })}${r.round < P.LV3_ROUND ? `, from round ${P.LV3_ROUND}` : ''}`)
          : f.sel ? L('ต้องได้อัปเกรดก่อน', 'Needs an upgrade first') : L('ต้องได้ skill นี้ก่อน', 'You need this skill first');
  return `<div class="detail"><div class="d-t"><b>${esc(T.nameOf(k))} <small>${lv(f.sel)}</small></b><p>${factsHTML(k)}</p>${kwHTML(k)}
      ${diff.length ? `<p class="diff">${diff.map((d) => `<span class="${d.worse ? 'bad' : ''}">${esc(d.text)}</span>`).join('')}</p>` : ''}</div>
    ${why ? `<p class="why">${esc(why)}</p>` : `<button class="go" data-a="take" data-f="take">${L('เลือกทางนี้', 'Choose this path')}</button>`}</div>`;
}

function exploreHTML(): string {
  const p = readPassive ? { id: readPassive, kind: 'passive' as const, v: '' } : null;
  return `<section class="explore">
    <div class="ly-h"><span class="grow"></span>
      <button class="plain" data-a="zoom" data-v="-1" data-f="z-" aria-label="${L('ย่อ', 'Zoom out')}">−</button><button class="plain" data-a="zoom" data-v="1" data-f="z+" aria-label="${L('ขยาย', 'Zoom in')}">+</button>${treeToggle(true)}</div>
    <div class="detail${p ? '' : ' empty'}">${p ? `<div class="d-t"><b>${esc(T.nameOf(p))} <small>${esc(T.tierTag(p.id))}</small></b><p>${factsHTML(p)}</p></div>` : `<p>${L('ลากเพื่อเลื่อนดู แตะ skill เพื่ออ่าน', 'Drag to look around. Tap a skill to read it')}</p>`}</div>
  </section>`;
}

// ---------------- camera: the tree goes where the player looks ----------------
type Look = Pick<P.Placed, 'id' | 'kind' | 'v'> & { paths?: string[] };
/** the skill under the mouse or the keyboard focus */
let hover: Look | null = null;
let camKey = '';
/** the board keeps its place in front of the tree: the middle of what is left beside it (or above it) */
let boardAt = { right: 0, bottom: 0 };
const middle = () => [(innerWidth - boardAt.right) / 2, (innerHeight - boardAt.bottom) / 2] as const;
function aim(smooth = true) {
  if (!s) return;
  const [w, h] = [innerWidth, innerHeight];
  const [cx, cy] = middle();
  if (focus) {
    const ball = layer.querySelector('.node.lv1 .ball')?.getBoundingClientRect();
    if (!ball) return;
    cam.light(s, [], focus.id);
    camKey = '';
    return cam.look(focus.id, ball.left + ball.width / 2, ball.top + ball.height / 2, ball.width / 2 / ROOT_R, upright() ? 'down' : 'right', smooth);
  }
  if (explore) {
    cam.light(s);
    // a skill tapped on the board: the free camera flies to it
    const at = held === null ? null : s.board[held];
    const key = at ? `explore:${at.id}` : 'explore';
    if (at && camKey !== key && cam.placeOf(at.id)) cam.fit(at.id, { x: 12, y: 60, w: w - boardAt.right - 24, h: h - boardAt.bottom - 130 }, 1.1, null, smooth);
    else if (!camKey.startsWith('explore') && leftAt) cam.go(leftAt);
    else if (!camKey.startsWith('explore')) cam.look(null, cx, cy, Math.max(upright() ? 0.42 : 0.3, Math.min(w - boardAt.right, h - boardAt.bottom) / 2 / TREE_R), null, smooth);
    camKey = key;
    leftAt = null;
    return;
  }
  const hand = s.hand?.do === 'place' ? s.hand.card : s.hand?.do === 'blind' ? s.hand.now : null;
  const k: Look | null = hand ?? (held !== null ? s.board[held] : null) ?? hover;
  cam.light(s, k ? (k.paths?.length ? k.paths.map((v) => ({ ...k, v })) : [k]) : [], k?.id ?? '');
  const stage = root.querySelector('.stage')?.getBoundingClientRect();
  const seen = stage && stage.height > 90 ? stage : null;
  // the box with the keywords stands over the foot of the stage: the paths stay above it
  const foot = seen && !tip.hidden && hover === k ? Math.min(seen.bottom, tip.getBoundingClientRect().top - 6) : (seen?.bottom ?? 0);
  const key = `${k?.id ?? ''}|${w}|${h}|${Math.round(foot)}|${Math.round(seen?.height ?? 0)}|${Math.round(seen?.left ?? 0)}`;
  if (key === camKey) return;
  camKey = key;
  if (!k || !cam.placeOf(k.id)) return cam.look(null, seen ? seen.left + seen.width / 2 : w / 2, h / 2, (Math.max(w, h) * 1.25) / 2000, null, smooth);
  if (!seen) return cam.look(k.id, w / 2, h * 0.32, 0.9, 'down', smooth);
  // the skill stands at the left of the stage and its paths grow to the right
  if (k.kind === 'passive') return cam.look(k.id, seen.left + seen.width / 2, seen.top + seen.height / 2, 1.5, 'right', smooth);
  cam.fit(k.id, { x: seen.left, y: seen.top, w: seen.width, h: Math.max(80, foot - seen.top) }, 1.35, 'right', smooth);
}

// ---------------- render ----------------
let overKey = '';
let layerKey = '';
/** what is in front now: the cards, the stall or the tree. A change of it moves: the old panels leave, the new ones come in */
let scene = '';
const calm = matchMedia(MEDIA['reduced-motion']);
/** the old panels, taken off the page, play their way out over it. The board is never one of them: it stays */
function leave(from: string, to: string) {
  for (const x of gone.children) x.remove();
  const box = document.createElement('div');
  box.className = `play go-${from}-${to}${from === 'market' ? ' shop in-market' : ''}`;
  const spots = [...root.querySelectorAll<HTMLElement>('.left, .mid')].map((e) => [e, e.getBoundingClientRect()] as const);
  for (const [e, q] of spots) {
    Object.assign(e.style, { position: 'fixed', left: `${q.left}px`, top: `${q.top}px`, width: `${q.width}px`, height: `${q.height}px`, margin: '0' });
    for (const x of e.querySelectorAll('[data-f]')) x.removeAttribute('data-f');
    box.append(e);
  }
  gone.append(box);
  setTimeout(() => box.remove(), 640);
}
function render() {
  const f = (shadow.activeElement as HTMLElement | null)?.dataset?.f;
  const front = !!s && (!!focus || explore);
  frame.classList.toggle('tree-front', front);
  frame.classList.toggle('exploring', front && !focus);
  frame.classList.toggle('focusing', front && !!focus);
  frame.classList.toggle('in-market', !!s && view === 'market' && !front);
  cam.setMode(!front ? (view === 'market' ? 'off' : 'rest') : focus ? 'focus' : 'free', upright() && !front);
  hideTip();
  const now = !s ? '' : front ? 'tree' : view;
  const moves = !!scene && !!now && scene !== now && !calm.matches;
  const come = moves ? ` in-${scene}-${now}` : arrive && now && !calm.matches ? ' in-market-cards from-fight' : '';
  arrive = false;
  const came = scene;
  if (moves && scene !== 'tree') leave(scene, now);
  scene = now;
  leveled = !!s && auraWas >= 0 && s.uniques > auraWas;
  auraWas = s?.uniques ?? -1;
  if (leveled) {
    sfx('unlock');
    if (s) cheer(s);
  }
  if (s) {
    const now = P.runes(s).map((x) => x.rune);
    const woke = runesWas && now.filter((u) => !runesWas!.has(u.id)).pop();
    if (woke) {
      say = L(`รูน${T.runeName(woke.id)}ตื่นแล้ว! ${T.runeGain(woke)}`, `${T.runeName(woke.id)} rune! ${T.runeGain(woke)}`);
      mood = 'happy';
      if (!leveled) sfx('unlock');
    }
    runesWas = new Set(now.map((u) => u.id));
  }
  if (s) frame.style.setProperty('--own', LINE_COLORS[P.lineOf(s)]);
  if (s) {
    root.innerHTML = `${topHTML(s)}<main class="play${come}${view === 'market' ? ' shop' : ''}${s.hand || held !== null ? ' hands' : ''}">${leftHTML(s)}${view === 'market' ? marketHTML(s) : cardsHTML(s)}${rightHTML(s)}</main>`;
    root.toggleAttribute('inert', !!overlay || !!focus);
    // with the tree on, only the board stays in reach
    for (const el of root.querySelectorAll('.top, .left, .mid')) el.toggleAttribute('inert', front);
    const q = root.querySelector('.right')!.getBoundingClientRect();
    boardAt = upright() ? { right: 0, bottom: innerHeight - q.top } : { right: innerWidth - q.left, bottom: 0 };
    frame.style.setProperty('--board-r', `${boardAt.right}px`);
    frame.style.setProperty('--board-b', `${boardAt.bottom}px`);
  } else root.innerHTML = '';
  const which = !front ? '' : focus ? `f:${focus.id}` : 'explore';
  layer.innerHTML = !front || !s ? '' : focus ? focusHTML(s) : exploreHTML();
  // the paths unfold once, not again on every tap
  if (which !== layerKey) layer.firstElementChild?.classList.add('fresh');
  const opened = which !== layerKey;
  layerKey = which;
  const html = overHTML();
  if (html !== overKey) {
    over.innerHTML = html;
    overKey = html;
    if (html) over.querySelector<HTMLElement>('.go, .hero, [data-a="close"]')?.focus({ preventScroll: true });
  }
  if (!overlay) {
    const el = f ? shadow.querySelector<HTMLElement>(`[data-f="${f}"]`) : null;
    if (el && !(front && root.contains(el))) el.focus({ preventScroll: true });
    else if (front && opened) layer.querySelector<HTMLElement>('[data-f^="un"]')?.focus({ preventScroll: true });
    else if (f === 'untree') root.querySelector<HTMLElement>('[data-f="tree"]')?.focus({ preventScroll: true });
  }
  markRisk();
  aim();
  const next = hotNow();
  root.toggleAttribute('data-guide', !!next && !!root.querySelector(next));
  if (next) for (const el of root.querySelectorAll(next)) el.classList.add('hot');
  if (moves && now === 'tree' && !focus) cam.burst('out');
  else if (moves && came === 'market') cam.burst('up');
  say = '';
  mood = '';
}

/** how long the page celebrates a hero item, the flight to the Ultimate's button included (pick.css .lvl) */
const CHEER_MS = 2300;
/**
 * A hero item was bought: the hero comes to the front with the three steps to the Ultimate, the new one drops into its
 * place, and all of it flies to the Ultimate's button. It takes no tap away from the page.
 */
function cheer(r: P.PickRun) {
  if (calm.matches) return;
  const n = r.uniques;
  const h = HEROES_BY_ID[r.hero];
  const all = P.ultOpen(r);
  lvl.innerHTML = `<div class="lvl l${n}"><div class="lvl-in"><i class="rays"></i><img class="face" src="${faceOf(r)}" alt="">
    <div class="steps">${[0, 1, 2].map((i) => `<span class="${i < n ? 'on' : ''}${i === n - 1 ? ' new' : ''}"><img src="${skillIcon(h.unique)}" alt=""></span>`).join('')}</div>
    <p>${all ? L('ปลดล็อกท่าไม้ตาย!', 'Ultimate unlocked!') : `${L('ท่าไม้ตาย', 'Ultimate')} ${n}/3`}</p><b>${esc(all ? h.ult.name : T.uniqueText(r.hero, n - 1)[0])}</b></div></div>`;
  const box = lvl.firstElementChild as HTMLElement;
  setTimeout(() => fightSfx('thump', { pitch: n * 3 }), 480);
  if (all) setTimeout(() => fightSfx('bell', { pitch: 5 }), 700);
  setTimeout(() => {
    const to = root.querySelector('.ult')?.getBoundingClientRect();
    const card = box.querySelector<HTMLElement>('.lvl-in')!;
    const q = card.getBoundingClientRect();
    // a phone's market has no such button: there it only fades
    if (to?.width) card.style.transform = `translate(${to.left + to.width / 2 - q.left - q.width / 2}px, ${to.top + to.height / 2 - q.top - q.height / 2}px) scale(0.12)`;
    box.classList.add('go');
  }, CHEER_MS - 420);
  setTimeout(() => {
    box.remove();
    if (host.hidden) return;
    root.querySelector('.ult')?.classList.add('land');
    fightSfx('pop');
  }, CHEER_MS);
}
/** the showcase: what the Ultimate is, once the first item's party is over */
function tellUlt() {
  if (!s || fighting || host.hidden || overlay) return;
  overlay = 'ult';
  render();
}

const faceOf = (r: P.PickRun) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(headHTML(r, 420))}`;
/** the server's answer is in: show the run it holds. `quiet`: only take it over, or the next swap would change a run nobody sees */
function sync(quiet = false) {
  if (fighting) return; // what the fight changed is shown after it
  if (quiet && !s) return;
  if (game.run) s = game.run;
  if (quiet) return;
  render();
}
function begin() {
  s = game.run!;
  view = 'cards';
  held = openTrait = focus = hover = readPassive = lookOver = lookAt = null;
  openRunes = false;
  runesWas = null;
  sureFight = menu = explore = offline = false;
  overlay = null;
  camKey = scene = '';
  auraWas = -1;
  cam.build(s.hero, faceOf(s));
  render();
}
async function start(hero: string, look = 0, own?: string) {
  if (await game.start(hero, look, own)) return begin();
  if (hooks.own) return hooks.leave?.(true);
  offline = true;
  render();
}
const fail = (e: Answer['err']) => {
  if (!e || !s) return false;
  say = T.errText(e, s);
  mood = 'sad';
  return true;
};
const lost = (a: Answer) => {
  if (a.gone) {
    say = L(`ทิ้ง ${T.nameOf(a.gone)} แล้ว`, `${T.nameOf(a.gone)} is gone`);
    mood = 'happy';
  } else fail(a.err);
};
/** ask the server, then say what came of it (render() follows the answer) */
const ask = (op: P.Op, then: (a: Answer) => void = (a) => void fail(a.err)) => game.ask(op, then);

function tapHex(i: number) {
  const r = s!;
  openTrait = null;
  openRunes = false;
  if (r.hand?.do === 'place' || (r.hand?.do === 'blind' && !r.board[i])) {
    ask({ op: 'place', hex: i });
  } else if (r.hand) ask({ op: 'discardAt', hex: i }, lost);
  // a tap only reads the skill (the same one again closes it); it moves by dragging
  else if (r.board[i]) held = held === i ? null : i;
  else {
    held = null;
    if (!P.isOpen(r, i)) say = i === P.BONUS_HEX ? T.bonusRule(r) : L('ช่องนี้เปิดเองในรอบหลัง', 'This one opens by itself in a later round');
  }
}
function tapCard(i: number) {
  const r = s!;
  held = null;
  const c = r.offer[i];
  if (c.up !== undefined && !r.hand) {
    focus = { id: c.id, v: c.v, sel: null, card: i, back: 'cards' };
    return;
  }
  // the card in the hand, tapped again, goes back
  if (r.hand?.do === 'place' && r.hand.from === 'pick' && r.hand.card.id === c.id) return void game.now({ op: 'cancel' });
  if (c.up !== undefined && game.now({ op: 'cancel' }) === null) {
    focus = { id: c.id, v: c.v, sel: null, card: i, back: 'cards' };
    return;
  }
  if (fail(game.now({ op: 'take', i }))) return;
  // one free hexagon: there is nothing to choose
  const free = P.freeHexes(r);
  if (free.length === 1) ask({ op: 'place', hex: free[0] });
}

function act(a: string, d: DOMStringMap) {
  if (a === 'hero') return void start(d.v!);
  if (a === 'lang') {
    menu = false;
    return setLang(getLang() === 'th' ? 'en' : 'th');
  }
  if (a === 'restart') {
    s = null;
    cam.clear();
    overlay = 'heroes';
    menu = false;
    return render();
  }
  if (a === 'leave') {
    menu = false;
    return hooks.leave?.();
  }
  if (a === 'close') {
    overlay = null;
    return render();
  }
  if (a === 'zoom') return cam.zoom(d.v === '1' ? 1.4 : 1 / 1.4, ...middle(), true);
  if (a === 'buyLook') {
    const b = root.querySelector<HTMLButtonElement>(`[data-look="${d.v}"] .buy`);
    if (b && !b.disabled) act(b.dataset.a!, b.dataset);
    return;
  }
  const r = s!;
  const i = Number(d.i);
  if (a !== 'fight') sureFight = false;
  if (a !== 'menu') menu = false;
  hover = lookOver = null;
  if (a !== 'look') lookAt = null;
  if (!['clean', 'trait', 'closeTrait', 'removeTrait', 'see'].includes(a)) held = null;
  if (a !== 'removeTrait' && a !== 'trait') openTrait = null;
  if (a !== 'runes') openRunes = false;
  switch (a) {
    case 'card': tapCard(i); break;
    case 'node': if (focus) focus.sel = focus.sel === d.v ? null : d.v!; break;
    case 'take':
      if (focus?.card != null && focus.sel !== null) {
        const got = T.nameOf({ id: focus.id, kind: 'skill', v: focus.sel });
        ask({ op: 'take', i: focus.card, path: focus.sel }, (x) => {
          if (fail(x.err)) return;
          say = L(`ได้ ${got}!`, `You got ${got}!`);
          mood = 'happy';
        });
      }
      focus = null;
      break;
    case 'see': if (held !== null && r.board[held]) focus = { id: r.board[held]!.id, v: r.board[held]!.v, sel: null, card: null, back: explore ? 'explore' : 'cards' }; if (explore) leftAt = cam.cam; break;
    case 'unfocus':
      explore = focus?.back === 'explore';
      focus = null;
      held = null;
      break;
    case 'tree': explore = true; readPassive = leftAt = null; break;
    // off again: the camera goes back to the skill in focus
    case 'unexplore': explore = false; readPassive = leftAt = null; break;
    case 'skip': ask({ op: 'skip' }); break;
    case 'shuffle': ask({ op: 'shuffle' }); break;
    case 'bleed': ask({ op: 'bleed' }, (x) => { if (!fail(x.err)) { mood = 'sad'; say = L('โอ๊ย! แต่ได้แต้มสกิล 1 แต้ม', 'Ouch! But you get 1 skill point'); } }); break;
    case 'keep': fail(game.now({ op: 'keep', i })); break;
    case 'cancel': game.now({ op: 'cancel' }); break;
    case 'passBlind': ask({ op: 'passBlind' }); break;
    // a skill still in the hand goes back to its place: skills are taken in the skill tree only
    case 'market': if (view === 'cards') game.now({ op: 'cancel' }); view = view === 'market' ? 'cards' : 'market'; break;
    case 'unlook': break; // lookAt and openTrait are already cleared above
    case 'look': lookAt = lookAt === d.v ? null : d.v!; break;
    case 'buy': ask({ op: 'buy', i }, (x) => { if (x.gone) return lost(x); if (!fail(x.err)) { if (d.v === 'skillSale') return; sfx('buy'); mood = 'happy'; say = d.v === 'heartSale' ? L('ขอบคุณสำหรับหัวใจนะ...', 'Thank you for your heart…') : L('ขอบคุณจ้า!', 'Thank you!'); } }); break;
    // new skills land on the board: back to it, to place them or to see them
    case 'gift': ask({ op: 'gift', id: d.v as P.GiftId }, (x) => { if (!fail(x.err)) { mood = 'happy'; view = 'cards'; if (!game.run!.hand) say = L('ได้ skill ใหม่ 5 ใบ!', '5 new skills!'); } }); break;
    case 'unique': ask({ op: 'unique' }, (x) => { if (!fail(x.err)) { mood = 'happy'; if (game.run!.target) { if (game.run!.uniques === 1) setTimeout(tellUlt, calm.matches ? 0 : CHEER_MS); return; } say = P.ultOpen(game.run!) ? L('ท่าไม้ตายปลดล็อกแล้ว!', 'Your Ultimate is unlocked!') : L('ใกล้ท่าไม้ตายแล้ว!', 'One step closer to your Ultimate!'); } }); break;
    case 'dRandom': ask({ op: 'discard', how: 'random' }, lost); break;
    case 'dAgain': ask({ op: 'discard', how: 'again' }, (x) => { lost(x); if (x.gone) view = 'cards'; }); break;
    case 'dChosen': fail(game.now({ op: 'discard', how: 'chosen' })); break;
    case 'freeDiscard': fail(game.now({ op: 'discard', how: 'free' })); break;
    case 'clean': if (held !== null) ask({ op: 'clean', hex: held }); break;
    case 'runes': openRunes = !openRunes; break;
    case 'trait': openTrait = openTrait === i ? null : i; held = null; break;
    case 'removeTrait': if (openTrait !== null) ask({ op: 'removeTrait', i: openTrait }, (x) => { if (!fail(x.err)) openTrait = null; }); break;
    case 'ult': overlay = 'ult'; break;
    case 'menu': menu = !menu; sureGiveUp = false; break;
    case 'giveUp':
      menu = true;
      if (!sureGiveUp) {
        sureGiveUp = true;
        break;
      }
      menu = sureGiveUp = false;
      game.ask({ op: 'giveUp' }, (x) => {
        if (!fail(x.err)) overlay = { fight: { won: false, draw: false, secs: 0, foe: r.hero, lost: 0, replay: null as never }, round: r.round };
      });
      break;
    case 'fight': {
      if (r.picks > 0 && !sureFight) {
        sureFight = true;
        break;
      }
      sureFight = false;
      const round = r.round;
      const before = structuredClone(r);
      game.ask({ op: 'fight' }, (x) => {
        if (fail(x.err) || !x.fight) return;
        const f = x.fight;
        const over = game.run!.phase !== 'pick' || !hooks.fight;
        view = 'cards';
        explore = false;
        overlay = over ? { fight: f, round } : null;
        fighting = !!hooks.fight;
        hooks.fight?.(f, game.run!, round, () => {
          camKey = '';
          fighting = false;
          arrive = true;
          sync();
        }, { terms: battleTerms(before, f.foe), coins: coinRows(before, game.run!, f) });
      });
    }
  }
  render();
}

// ---------------- input: tap, or drag a card / a skill onto a hexagon ----------------
let drag: { kind: 'card' | 'hex'; i: number; x: number; y: number; id: number; ghost: HTMLElement | null } | null = null;
let dragged = false;
const hexAt = (x: number, y: number) => {
  const el = shadow.elementFromPoint(x, y)?.closest<SVGElement>('[data-hex]');
  return el ? Number(el.dataset.hex) : null;
};
root.addEventListener('pointerdown', (e) => {
  dragged = false;
  if (!s || game.waiting || e.button || (s.hand && s.hand.do !== 'place')) return;
  const el = e.target as Element;
  const card = el.closest<HTMLElement>('button[data-card]');
  const hex = el.closest<SVGElement>('[data-hex]');
  if (card && s.offer[Number(card.dataset.card)]?.up === undefined) drag = { kind: 'card', i: Number(card.dataset.card), x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null };
  else if (hex && s.board[Number(hex.dataset.hex)] && !s.hand && view !== 'market') drag = { kind: 'hex', i: Number(hex.dataset.hex), x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null };
});
addEventListener('pointermove', (e) => {
  if (!drag || !s || e.pointerId !== drag.id) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
    dragged = true;
    const k = drag.kind === 'card' ? s.offer[drag.i] : s.board[drag.i]!;
    if (drag.kind === 'card') {
      game.now({ op: 'cancel' });
      if (fail(game.now({ op: 'take', i: drag.i }))) {
        drag = null;
        return render();
      }
      held = null;
    } else held = drag.i;
    render();
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'ghost';
    drag.ghost.innerHTML = iconHTML(k);
    frame.append(drag.ghost);
  }
  drag.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
  const at = hexAt(e.clientX, e.clientY);
  for (const h of root.querySelectorAll<SVGElement>('[data-hex]')) h.classList.toggle('over', Number(h.dataset.hex) === at);
});
// A drag redraws the page, which takes the touched element away; the browser then took the finger for a scroll and
// ended the drag. Its touch events still go to that element, so it is the one that has to say no
root.addEventListener('touchstart', (e) => {
  if (drag) e.target?.addEventListener('touchmove', (m) => drag?.ghost && m.cancelable && m.preventDefault(), { passive: false });
}, { passive: true });
const endDrag = (e: PointerEvent, ok: boolean) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  if (!d.ghost || !s) return;
  d.ghost.remove();
  const at = ok ? hexAt(e.clientX, e.clientY) : null;
  if (d.kind === 'card') {
    // dropped anywhere else: the card goes back
    if (at === null || s.board[at] || !P.isOpen(s, at)) game.now({ op: 'cancel' });
    else ask({ op: 'place', hex: at });
  } else {
    if (at !== null && at !== d.i) fail(game.now({ op: 'move', from: d.i, to: at }));
    held = null;
  }
  render();
};
addEventListener('pointerup', (e) => endDrag(e, true));
addEventListener('pointercancel', (e) => endDrag(e, false));

function press(target: Element) {
  if (game.waiting) return;
  const b = target.closest<HTMLElement>('[data-a]');
  if (b) {
    if (!(b as HTMLButtonElement).disabled) act(b.dataset.a!, b.dataset);
    return;
  }
  const h = target.closest<SVGElement>('[data-hex]');
  if (h && s) {
    sureFight = menu = false;
    tapHex(Number(h.dataset.hex));
    return render();
  }
  if (held !== null || menu || openTrait !== null || openRunes) {
    held = openTrait = null;
    openRunes = false;
    menu = false;
    render();
  }
}
frame.addEventListener('click', (e) => {
  // the click that ends a drag is not a tap
  if (dragged) {
    dragged = false;
    return;
  }
  if (wrongTap(e.target as Element)) return;
  press(e.target as Element);
  // the page was drawn anew under the mouse: what it points at is read again at once
  const at = (e as PointerEvent).pointerType === 'mouse' ? shadow.elementFromPoint(e.clientX, e.clientY) : null;
  if (at?.closest('[data-hex]')) peek(at);
});
document.addEventListener('keydown', (e) => {
  if (host.hidden || fighting || curtainOn()) return;
  const el = e.composedPath()[0] as Element;
  if ((e.key === 'Enter' || e.key === ' ') && el instanceof Element && el.matches('[data-hex]')) {
    e.preventDefault();
    if (!wrongTap(el)) press(el);
  } else if (e.key === 'Escape' && s) {
    if (overlay && overlay !== 'heroes' && s.phase === 'pick') overlay = null;
    else if (focus) return act('unfocus', {});
    else if (explore) return act('unexplore', {});
    else if (!overlay) {
      if (!game.waiting) game.now({ op: 'cancel' });
      held = openTrait = lookAt = lookOver = null;
      openRunes = false;
      menu = sureFight = false;
    }
    render();
  }
});
/** all about the skill on hexagon i. While the panel under the board shows it, only its keywords */
function hexTip(r: P.PickRun, i: number) {
  const k = r.board[i]!;
  if (held === i) return kwHTML(k);
  return `<b>${esc(T.nameOf(k))}</b> <small>${k.kind === 'passive' ? esc(T.tierTag(k.id)) : `${esc(T.typeName(P.typeOf(k)))} · ${lv(k.v)}`}</small><p>${factsHTML(k)}</p>${kwHTML(k)}${comboHTML(r, i)}`;
}
/** the meaning of its keywords above a card, or a skill's details beside its hexagon */
function tipAt(k: Look, at: Element, html: string) {
  if (!html) return hideTip();
  tip.style.setProperty('--c', color(k));
  tip.innerHTML = html;
  tip.hidden = false;
  const q = at.getBoundingClientRect();
  const board = at.matches('[data-hex]');
  const [x, y] = board ? [q.left - tip.offsetWidth - 10, q.top + (q.height - tip.offsetHeight) / 2] : [q.left + (q.width - tip.offsetWidth) / 2, q.top - tip.offsetHeight - 12];
  tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, x))}px`;
  tip.style.top = `${Math.max(8, Math.min(innerHeight - tip.offsetHeight - 8, y))}px`;
}
// pointing at a card or a skill: the tree behind turns to it, and the board shows where a card would go
let peekTimer = 0;
const peek = (el: Element) => {
  if (!s || drag?.ghost || focus) return;
  const card = el.closest<HTMLElement>('[data-card]');
  const hex = el.closest<SVGElement>('[data-hex]');
  const runes = el.closest('.runes');
  if (runes && !openRunes) {
    hover = null;
    tip.style.setProperty('--c', 'var(--moon)');
    tip.innerHTML = runesHTML(s);
    tip.hidden = false;
    const q = runes.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, q.left + (q.width - tip.offsetWidth) / 2))}px`;
    tip.style.top = `${q.bottom + 8}px`;
    return;
  }
  // something you own, in the bag or under the board
  const mine = el.closest<HTMLElement>('[data-a="trait"]');
  if (mine && openTrait !== Number(mine.dataset.i)) {
    hover = null;
    tip.style.setProperty('--c', getComputedStyle(mine).borderTopColor);
    tip.innerHTML = ownedTip(s, Number(mine.dataset.i));
    tip.hidden = false;
    const q = mine.getBoundingClientRect();
    const over = q.top - tip.offsetHeight - 8;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, q.left))}px`;
    tip.style.top = `${over >= 8 ? over : q.bottom + 8}px`;
    return;
  }
  const c = card ? s.offer[Number(card.dataset.card)] : null;
  const now: Look | null = c ?? (hex ? s.board[Number(hex.dataset.hex)] : null);
  if (now?.id === hover?.id && !now === tip.hidden) return;
  hover = now;
  // with a card in the hand its keywords already stand in a panel
  if (now && hex && s.hand?.do !== 'place') tipAt(now, hex, hexTip(s, Number(hex.dataset.hex)));
  else if (now && card && !s.hand) tipAt(now, card, kwHTML(now) + (c && c.up === undefined ? comboMeanHTML(c) : ''));
  else hideTip();
  if (explore) {
    // the open tree stays where the player put it, and only lights the skill
    cancelAnimationFrame(pointing);
    pointing = 0;
    return cam.light(s, [], now?.id);
  }
  const best = s.hand ? undefined : c && c.up === undefined ? P.bestHex(s, c)?.hex : c?.up;
  for (const h of root.querySelectorAll<SVGElement>('[data-hex]')) h.classList.toggle('hint', Number(h.dataset.hex) === best);
  // a mouse that only passes by does not throw the tree around; leaving waits longer, so the way to the next card is calm
  clearTimeout(peekTimer);
  peekTimer = window.setTimeout(aim, now ? 90 : 500);
};
frame.addEventListener('pointerover', (e) => e.pointerType === 'mouse' && peek(e.target as Element));
/** the goods in question take a random skill: the board shows which ones could go */
function markRisk() {
  const key = lookOver ?? lookAt;
  const id = key?.startsWith('m') ? s?.market[Number(key[1])]?.id : key;
  const on = view === 'market' && !s?.hand && (id === 'dRandom' || id === 'dAgain' || id === 'skillPick');
  root.querySelector('.board')?.classList.toggle('risk', on);
}
// pointing at something on sale shows what it takes and gives; only that box changes
const peekOffer = (e: Event) => {
  const key = (e.target as Element).closest<HTMLElement>('[data-look]')?.dataset.look ?? null;
  const box = root.querySelector('.peek');
  if (!s || !box || key === lookOver) return;
  lookOver = key;
  box.innerHTML = peekHTML(s);
  markRisk();
};
frame.addEventListener('pointerover', (e) => e.pointerType === 'mouse' && peekOffer(e));
root.addEventListener('focusin', (e) => (e.target as Element).matches(':focus-visible') && peekOffer(e));
root.addEventListener('focusin', (e) => (e.target as Element).matches(':focus-visible') && peek(e.target as Element));
let sized = 0;
addEventListener('resize', () => {
  clearTimeout(sized);
  sized = window.setTimeout(() => {
    camKey = '';
    if (s && !host.hidden) render();
  }, 120);
});

// ---------------- the tree switched on: point at any skill to read it, drag to look around, wheel or pinch to zoom ----------------
let read = '';
function hideTip() {
  tip.hidden = true;
  read = '';
}
function showTip(node: NonNullable<ReturnType<typeof cam.hit>>) {
  const [kind, id, v] = node.key.split(':');
  const k = { id, kind: kind === 'p' ? ('passive' as const) : ('skill' as const), v };
  tip.style.setProperty('--c', color(k));
  tip.innerHTML = `<b>${esc(T.nameOf(k))}</b> <small>${kind === 'p' ? esc(T.tierTag(id)) : `${esc(T.typeName(P.typeOf(k)))} · ${lv(v)}`}</small><p>${factsHTML(k)}</p>${kwHTML(k)}${kind === 's' && !v ? `<p class="cb on">${comboLine(id)}</p>` : ''}${kind === 's' ? `<p class="go-in">${L('คลิกเพื่อดูเส้นทาง', 'Click to see its paths')}</p>` : ''}`;
  tip.hidden = false;
  const n = cam.spot(node);
  const x = n.x + n.r + 12 + tip.offsetWidth < innerWidth ? n.x + n.r + 12 : n.x - n.r - 12 - tip.offsetWidth;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, Math.min(innerHeight - tip.offsetHeight - 8, n.y - tip.offsetHeight / 2))}px`;
}
/** the mouse over the tree: read what it points at, once a frame, and not while a drag or the wheel moves the skills under it */
let mouse: [number, number] | null = null;
let pointing = 0;
function point() {
  pointing = 0;
  if (!s || !explore || focus) return;
  if (mouse && cam.zooming) {
    pointing = requestAnimationFrame(point);
    return;
  }
  const node = mouse && !fingers.size ? cam.hit(...mouse) : null;
  const key = node?.key ?? '';
  if (key === read) return;
  tree.style.cursor = node ? 'pointer' : '';
  if (node) {
    cam.light(s, [], node.id);
    showTip(node);
  } else {
    hideTip();
    cam.light(s);
  }
  read = key;
}
const aimMouse = (at: [number, number] | null) => {
  mouse = at;
  pointing ||= requestAnimationFrame(point);
};
tree.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && !fingers.size && aimMouse([e.clientX, e.clientY]));
tree.addEventListener('pointerleave', () => aimMouse(null));
const fingers = new Map<number, [number, number]>();
let moved = 0;
tree.addEventListener('pointerdown', (e) => {
  if (!explore || focus || e.button) return;
  if (!fingers.size) moved = 0;
  cam.grab();
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  tree.setPointerCapture(e.pointerId);
});
tree.addEventListener('pointermove', (e) => {
  const was = fingers.get(e.pointerId);
  if (!was) return;
  const now: [number, number] = [e.clientX, e.clientY];
  const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  if (other) {
    const d = (p: [number, number]) => Math.hypot(p[0] - other[0], p[1] - other[1]) || 1;
    cam.zoom(d(now) / d(was), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    moved = 99;
  }
  moved += Math.hypot(now[0] - was[0], now[1] - was[1]);
  if (moved > 6) hideTip();
  if (moved > 6) cam.pan((now[0] - was[0]) / fingers.size, (now[1] - was[1]) / fingers.size);
  fingers.set(e.pointerId, now);
});
const lift = (e: PointerEvent) => {
  if (!fingers.delete(e.pointerId) || fingers.size || moved > 6 || e.type === 'pointercancel' || !s) return;
  // a finger covers more than a small star
  const id = cam.hit(e.clientX, e.clientY, e.pointerType === 'mouse' ? 4 : 14)?.id;
  if (!id) return;
  if (SKILLS[id]) {
    readPassive = null;
    leftAt = cam.cam;
    focus = { id, v: s.board.find((k) => k?.id === id)?.v ?? 'none', sel: null, card: null, back: 'explore' };
  } else readPassive = id;
  render();
};
tree.addEventListener('pointerup', lift);
tree.addEventListener('pointercancel', lift);
frame.addEventListener('wheel', (e) => {
  if (!explore) return;
  e.preventDefault();
  // a mouse counts lines or pages in some browsers; a pinch on a touchpad arrives as a small wheel with Ctrl
  const by = Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 240 : 1)));
  if (focus) {
    // out of one skill's paths, back to the whole tree
    if (by > 0) act('unfocus', {});
    return;
  }
  if (read) {
    hideTip();
    if (s) cam.light(s);
  }
  cam.zoom(Math.exp(-by * (e.ctrlKey ? 0.01 : 0.0024)), e.clientX, e.clientY, true);
  if (mouse) aimMouse([e.clientX, e.clientY]);
}, { passive: false });

onLang(() => {
  if (s) cam.build(s.hero, faceOf(s));
  overKey = camKey = '';
  if (!host.hidden) render();
});

export { COINS_LOSS, buildOf, sideOf, winCoins } from '../../sim/pick/run';
export { traitText } from './pickText';
/** the game shows or hides this screen (a fight plays in the arena, or the player went to the town) */
export const showPick = (on: boolean) => {
  if (host.hidden === on) cam.wake();
  host.hidden = !on;
};
/** Open the screen: a new run with this hero, or the one that is waiting. `seed`: played in the browser only (tests) */
export async function openPick(h: PickHooks, o: { hero?: string; own?: string; look?: number; seed?: number } = {}) {
  hooks = h;
  if (o.seed !== undefined) game = new PickGame(o.seed, (quiet) => sync(quiet));
  host.hidden = false;
  fighting = false;
  s = null;
  overlay = null; // the render below takes the last run's window away (overKey says what is on the page: never reset it here)
  cam.clear();
  render();
  if (o.hero && P.PICK_HEROES.includes(o.hero)) {
    overlay = 'heroes'; // stays, with its message, only if the server does not answer
    return start(o.hero, o.look, o.own);
  }
  offline = !(await game.resume());
  if (game.run?.phase === 'pick' && !offline) return begin();
  if (hooks.own) return hooks.leave?.(offline); // no open run: heroes are chosen in the town
  overlay = 'heroes';
  render();
}
