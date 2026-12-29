// The Market of the Guild's town: a stall with the trader's three heroes of today and the heroes other players sell, and
// the player's own offers. Rules: src/shared/heroMarket.ts; the server decides. Pages only: the buttons are in guild.ts.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import * as K from '../../../shared/heroMarket';
import { LINE_NAME } from '../../../sim/skills';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_COLORS } from '../../art/assets';
import { api, type HeroMarketView } from '../../app/api';
import { reducedMotion } from '../../ui/calm';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import * as FU from '../town/farmUI';
import type { Env as Base } from './tower';
import * as P from './place';
import './market.css';

/** what guild.ts lends besides the Tower's needs: the parts of a hero's page */
export interface Env extends Base {
  stats: (h: G.Hero) => string;
  traits: (h: G.Hero) => string;
  trait: (t: G.TraitId) => string;
  skills: (h: G.Hero) => string;
}

let view: HeroMarketView | null = null;
let askedAt = 0;
let failed = false;
export let tab: 'buy' | 'sell' = 'buy';
/** the good looked at (buy) and the hero being priced (sell) */
let look: string | null = null;
let mine: string | null = null;
let price = 0;

export const take = (v?: HeroMarketView) => { if (v) { view = v; askedAt = Date.now(); } };
/** fresh offers at every visit, and once a minute while it is open */
export function load(render: () => void, again = false) {
  if (!again && Date.now() - askedAt < 60_000) return;
  askedAt = Date.now();
  void api.heroMarket(M.playerId()).then((v) => { view = v; failed = false; }, () => { failed = true; }).finally(render);
}
export const leave = () => { askedAt = 0; look = mine = null; tab = 'buy'; };
export const setTab = (t: string) => { tab = t === 'sell' ? 'sell' : 'buy'; };
export const setLook = (id: string) => {
  look = id;
  // an upright phone has the details under the shelves: bring them up
  setTimeout(() => {
    const s = document.querySelector<HTMLElement>('#panel .gp-market .gp-side');
    if (s && s.getBoundingClientRect().bottom > innerHeight + 40) s.scrollIntoView({ block: 'end', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, 60);
};
const goods = () => (view ? [...view.trader, ...view.players] : []);
export const good = (id: string) => goods().find((g) => g.id === id);
/** put this hero on the price table (again = off it) */
export function choose(h: G.Hero | undefined) {
  const k = h && G.keyOf(h);
  mine = k && k !== mine ? k : null;
  if (h) price = K.guidePrice(h);
}
/** one step is a tenth of the guide price */
export function step(h: G.Hero | undefined, up: boolean) {
  if (!h) return;
  const { min, max } = K.priceRange(h);
  const by = Math.max(10, Math.round(K.guidePrice(h) / 100) * 10);
  price = Math.max(min, Math.min(max, price + (up ? by : -by)));
}
export const asked = () => price;
export const pricing = () => mine;

const dust = (n: number) => `<span class="dust">${FU.resIcon('stardust')}${n}</span>`;
const typeName = (t: string) => HEROES_BY_ID[t]?.name ?? t;
const colour = (h: G.Hero) => LINE_COLORS[HEROES_BY_ID[h.t]?.line ?? 'none'];
/** the rarest trait: what makes a buyer look twice */
const topTrait = (h: G.Hero) => [...h.tr].sort((a, b) => G.TRAITS[b].r - G.TRAITS[a].r)[0];

function goodCard(e: Env, g: K.Good, on: boolean): string {
  const h = g.hero;
  const t = topTrait(h);
  return `<button class="hc hm-c${on ? ' on' : ''}" id="mk-${g.id.replace(/\W/g, '-')}" style="--c:${colour(h)}" data-a="hmLook" data-i="${g.id}" aria-pressed="${on}"><span class="hc-t">${esc(LINE_NAME[HEROES_BY_ID[h.t]?.line ?? 'none'])}</span>${e.art(h.t, G.wearOf(h))}<b>${esc(typeName(h.t))}</b>${P.starRow(h.st)}${t ? e.trait(t) : ''}<span class="hm-tag">${dust(g.price)}</span></button>`;
}
/** everything a buyer or seller wants to know, always in the same order as in the Hero Hall */
const aboutHero = (e: Env, h: G.Hero, sub: string) => `<div class="hm-h" style="--c:${colour(h)}"><b>${esc(e.nm(h))}</b><small>${sub}</small></div>
  <div class="hm-p"><b>${L('พลัง', 'Power')} ${G.powerOf(h)}</b><small>Lv ${h.lv}</small></div>${e.stats(h)}${e.traits(h)}${e.skills(h)}`;

const tabs = (sale: number) => `<div class="hm-tabs" role="tablist">${(['buy', 'sell'] as const).map((t) => `<button role="tab" data-a="hmTab" data-i="${t}" aria-selected="${tab === t}">${t === 'buy' ? L('ซื้อ', 'Buy') : `${L('ขาย', 'Sell')}${sale ? ` ${sale}/${K.SALES_MAX}` : ''}`}</button>`).join('')}</div>`;

export function marketPage(e: Env, title: string): P.Page {
  const sale = e.heroes.filter((h) => h.sale);
  return tab === 'sell' ? sellPage(e, title, sale) : buyPage(e, title, sale.length);
}
function buyPage(e: Env, title: string, sale: number): P.Page {
  const all = goods();
  const g = all.find((x) => x.id === look) ?? all[0];
  const purse = FU.farm?.stardust ?? 0;
  const full = e.r.heroes.length >= e.r.cap;
  const shelf = (t: string, list: K.Good[], none: string) => `<section class="hm-s"><h3>${t}</h3>${list.length ? `<div class="hm-row">${list.map((x) => goodCard(e, x, x === g)).join('')}</div>` : `<p>${none}</p>`}</section>`;
  return {
    title,
    hint: !view ? (failed ? L('ตลาดยังไม่ตอบ ลองใหม่อีกครั้ง', 'The Market does not answer. Try again soon.') : L('กำลังดูว่าใครมาบ้าง', 'Let me see who is here.'))
      : full ? L('หอฮีโร่เต็มแล้ว ขยายหอก่อนซื้อ', 'The Hero Hall is full. Make room before you buy.')
      : g && purse < g.price ? L('ผงดาวยังไม่พอ ชนะในสนามประลองได้เพิ่ม', 'Not enough stardust yet. Arena wins give more.')
      : L('พ่อค้าพาฮีโร่ใหม่มาทุกวัน', 'The trader brings new heroes every day.'),
    stage: `${tabs(sale)}<div class="hm-stall">${view ? shelf(L('พ่อค้าวันนี้', 'Trader, today'), view.trader, L('ขายหมดแล้ว พรุ่งนี้มาใหม่', 'All sold. New heroes tomorrow.')) + shelf(L('จากผู้เล่นอื่น', 'From other players'), view.players, L('ยังไม่มีใครขาย', 'Nobody is selling now.')) : failed ? `<button data-a="hmRetry">${L('ลองใหม่', 'Retry')}</button>` : ''}</div>`,
    side: g ? `${aboutHero(e, g.hero, g.from ? L(`ขายโดย ${esc(g.from)}`, `Sold by ${esc(g.from)}`) : L('จากพ่อค้า', 'From the trader'))}
      ${full ? `<button data-a="goto" data-i="hall">${L('ไปหอฮีโร่', 'Open the Hero Hall')}</button>` : ''}
      <button class="primary big" data-a="hmBuy" data-i="${g.id}" ${full || purse < g.price ? 'disabled' : ''}>${L('ซื้อ', 'Buy')} ${dust(g.price)}</button>` : undefined,
  };
}
function sellPage(e: Env, title: string, sale: G.Hero[]): P.Page {
  const can = e.heroes.filter((h) => h.st > 0 && !h.sale).sort((a, b) => G.powerOf(a) - G.powerOf(b));
  const climbing = (h: G.Hero) => !!e.r.tower.climb?.team.some((x) => G.keyOf(x as G.Hero) === G.keyOf(h));
  const h = can.find((x) => G.keyOf(x) === mine && !climbing(x));
  const full = sale.length >= K.SALES_MAX;
  const range = h && K.priceRange(h);
  const places = Array.from({ length: K.SALES_MAX }, (_, i) => {
    const s = sale[i];
    if (s) return `<div class="hm-o" id="mo-${s.n}" style="--c:${colour(s)}">${e.art(G.keyOf(s))}<b>${esc(e.nm(s))}</b>${P.starRow(s.st)}<span class="hm-tag">${dust(s.sale!.price)}</span><button data-a="hmBack" data-i="${G.keyOf(s)}">${L('เอากลับ', 'Take back')}</button></div>`;
    if (h && i === sale.length) return `<div class="hm-o new" id="mo-${h.n}" style="--c:${colour(h)}">${e.art(G.keyOf(h))}<b>${esc(e.nm(h))}</b>${P.starRow(h.st)}<div class="hm-price"><button data-a="hmStep" data-i="-" aria-label="${esc(L('ลดราคา', 'Lower the price'))}" ${price <= range!.min ? 'disabled' : ''}>−</button><b aria-live="polite">${dust(price)}</b><button data-a="hmStep" data-i="+" aria-label="${esc(L('เพิ่มราคา', 'Raise the price'))}" ${price >= range!.max ? 'disabled' : ''}>+</button></div></div>`;
    return `<div class="hm-o none" id="mo-free-${i}" aria-hidden="true"><i>+</i></div>`;
  }).join('');
  const sold = e.r.sold;
  return {
    title, cls: 'selling',
    hint: h ? L('ตั้งราคาเลย ถูกกว่าขายไวกว่า', 'Name your price. A lower one sells faster.') : full ? L('ที่ขายเต็มแล้ว รอผู้ซื้อกัน', 'All places are taken. Now we wait for buyers.') : can.length ? L('แตะฮีโร่ที่อยากขาย', 'Tap the hero you want to sell.') : L('ขายได้เฉพาะฮีโร่ที่มีดาว', 'Only heroes with a star can be sold.'),
    stage: `${tabs(sale.length)}<div class="hm-counter">${places}</div>`,
    tray: { t: L('ฮีโร่มีดาว', 'Trained heroes'), cards: can.map((x) => { const k = G.keyOf(x); return e.card(x, `data-a="hmMine" data-i="${k}" aria-pressed="${x === h}" ${full || climbing(x) ? 'disabled' : ''}`, `<small class="hc-s">${esc(e.status(x))}</small>`, x === h); }), none: L('ยังไม่มีฮีโร่มีดาว', 'No trained heroes yet') },
    side: h ? `${aboutHero(e, h, L('ชื่อและชุดที่เปลี่ยนให้จะอยู่กับคุณ', 'The name tag and changed clothes stay with you.'))}
        <p class="hm-get"><span>${L('ราคาแนะนำ', 'Guide price')}</span>${dust(K.guidePrice(h))}<span>${L(`คุณจะได้ (หัก ${K.FEE * 100}%)`, `You get (${K.FEE * 100}% fee)`)}</span>${dust(K.payout(price))}</p>
        <button class="primary big" data-a="hmSell" data-i="${G.keyOf(h)}">${L('วางขาย', 'Put up for sale')}</button>`
      : `<h3 class="hm-sh">${L('ขายแล้ว', 'Sold')}</h3>${sold.length ? `<ul class="hm-sold">${sold.map((s) => `<li><b>${esc(s.name ?? typeName(s.t))}</b>${P.starRow(s.st)}${dust(s.got)}</li>`).join('')}</ul>` : `<p class="nx">${L('ยังไม่มี', 'Nothing yet')}</p>`}`,
  };
}
/** the bought hero comes home */
export const boughtShow = (e: Env, h: G.Hero): P.Show => ({
  id: `buy-${h.n}`, art: e.art(G.keyOf(h)), stars: h.st, t: L(`${e.nm(h)} มาอยู่กับคุณแล้ว!`, `${e.nm(h)} joins your town!`),
  card: h.tr.map((t) => e.trait(t)).join(''), btn: L('ยินดีต้อนรับ!', 'Welcome!'),
});

// ---------- news: what sold while the player was away ----------
const KEY = () => `mochi.sold.${M.playerId()}`;
/** the sales not told yet, told now */
export function soldNews(e: Pick<Base, 'r'>): string[] | null {
  const last = e.r.sold[0]?.at ?? 0;
  if (!last) return null;
  let was = 0;
  try { was = Number(localStorage.getItem(KEY()) ?? 0); localStorage.setItem(KEY(), String(last)); } catch { return null; /* storage off */ }
  const list = e.r.sold.filter((s) => s.at > was);
  if (!list.length) return null;
  const sum = list.reduce((a, s) => a + s.got, 0);
  const s = list[0];
  return [list.length === 1 ? L(`${s.name ?? typeName(s.t)} มีบ้านใหม่แล้ว! คุณได้ผงดาว ${sum}`, `${s.name ?? typeName(s.t)} has a new home! You got ${sum} stardust.`)
    : L(`ขายฮีโร่ได้ ${list.length} ตัว! คุณได้ผงดาว ${sum}`, `${list.length} heroes were sold! You got ${sum} stardust.`)];
}
