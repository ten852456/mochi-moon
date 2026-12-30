// The Ritual of the Guild's town: the hero who gets a trait stands left, the one who is given up right, their traits
// between them. Rules: src/shared/heroRitual.ts; the server decides. Page and motion only: the buttons are in guild.ts.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import * as R from '../../../shared/heroRitual';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_COLORS, IMAGES } from '../../art/assets';
import { esc } from '../../ui/html';
import * as FU from '../town/farmUI';
import type { Env } from './market';
import * as P from './place';
import './ritual.css';

let to: string | null = null;
let from: string | null = null;
let slot: number | null = null;
/** the button was tapped once: the next tap is for real */
let sure = false;
export const leave = () => { to = from = slot = null; sure = false; };
const by = (e: Env, k: string | null) => e.heroes.find((h) => G.keyOf(h) === k && h.st > 0 && e.free(h));
/** a hero from the row: first the one who gets the trait, then the one given up; again = off the circle */
export function tap(k: string) {
  sure = false;
  if (k === to) to = null;
  else if (k === from) from = null;
  else if (!to) to = k;
  else from = k;
  slot = null;
}
export function tapPlace(i: string) { sure = false; slot = null; if (i === 'to') to = null; else from = null; }
export function tapTrait(i: number) { sure = false; slot = slot === i ? null : i; }
/** what to send, once the player tapped twice */
export function ready(e: Env): { hero: string; from: string; trait: number } | null {
  const a = by(e, to), b = by(e, from);
  if (!a || !b || slot === null || R.swapBlock(a, b, slot)) return null;
  if (!sure) { sure = true; return null; }
  return { hero: to!, from: from!, trait: slot };
}

const WHY = (why: string, i: number) => (why === 'trait not open yet' ? L(`ทั้งคู่ต้องมี ${G.TRAIT_STARS[i]} ดาว`, `Both need ${G.TRAIT_STARS[i]} ${G.TRAIT_STARS[i] > 1 ? 'stars' : 'star'}`) : L('มีอยู่แล้ว', 'Has it already'));
function swapHTML(e: Env, a: G.Hero | undefined, b: G.Hero | undefined, i: number): string {
  const chip = (h: G.Hero | undefined) => (h?.tr[i] ? `${e.trait(h.tr[i])}<small>${esc(G.TRAITS[h.tr[i]].what())}</small>` : a && b && !h?.tr[i] ? `<small>${esc(WHY('trait not open yet', i))}</small>` : '<span class="gt-tr off">–</span>');
  const no = a && b ? R.swapBlock(a, b, i) : null;
  const on = slot === i;
  const foot = no && a?.tr[i] && b?.tr[i] ? WHY(no, i) : '';
  return `<button class="rt-x${on ? ' on' : ''}" data-a="rtTrait" data-i="${i}" aria-pressed="${on}" ${a && b && !no ? '' : 'disabled'}><span class="rt-l">${P.starRow(G.TRAIT_STARS[i])}</span><span class="rt-a">${chip(a)}</span><i aria-hidden="true">◀</i><span class="rt-b">${chip(b)}</span>${foot ? `<small class="rt-why">${esc(foot)}</small>` : ''}</button>`;
}
const stand = (e: Env, h: G.Hero | undefined, side: 'to' | 'from') => {
  const label = side === 'to' ? L('ได้พรสวรรค์', 'Gets the trait') : L('หายไปตลอดกาล', 'Gone forever');
  return `<div class="podium rt-${side}" id="rt-${side}-${h ? `${h.t}-${h.n}` : 'none'}" style="--c:${h ? LINE_COLORS[HEROES_BY_ID[h.t]?.line ?? 'none'] : '#8d83c4'}"><span class="rt-t">${label}</span><div class="pd-h">${h ? e.art(G.keyOf(h)) : '<span class="who">?</span>'}</div><div class="pd-b"></div>${h ? `<button class="rt-n" data-a="rtPlace" data-i="${side}" aria-label="${esc(L(`เอา ${e.nm(h)} ออก`, `Take ${e.nm(h)} off`))}"><b>${esc(e.nm(h))}</b><span aria-hidden="true">✕</span></button>${P.starRow(h.st)}` : ''}</div>`;
};

/** every trait your heroes have, and what it does: the rarest first */
const traitList = (e: Env, list: G.Hero[]) => {
  const all = [...new Set(list.flatMap((h) => h.tr))].sort((x, y) => G.TRAITS[y].r - G.TRAITS[x].r);
  return `<dl class="rt-ds" aria-label="${esc(L('พรสวรรค์ทำอะไร', 'What the traits do'))}">${all.map((t) => `<div><dt>${e.trait(t)}</dt><dd>${esc(G.TRAITS[t].what())}</dd></div>`).join('')}</dl>`;
};

export function ritualPage(e: Env, title: string): P.Page {
  const a = by(e, to), b = by(e, from);
  if (!a) to = null;
  if (!b) from = null;
  const list = e.heroes.filter((h) => h.st > 0).sort((x, y) => Number(!e.free(x)) - Number(!e.free(y)) || y.st - x.st || G.powerOf(y) - G.powerOf(x));
  const pick = a && b && slot !== null && !R.swapBlock(a, b, slot) ? slot : null;
  const poor = (FU.farm?.stardust ?? 0) < R.RITUAL_COST;
  const none = a && b && [0, 1, 2].every((i) => R.swapBlock(a, b, i));
  return {
    title,
    hint: !a ? L('ใครจะได้พรสวรรค์ใหม่ แตะเลย', 'Who gets a new trait? Tap them.')
      : !b ? L(`ใครจะสละตัวเองให้ ${e.nm(a)}`, `Who will be given up for ${e.nm(a)}?`)
      : none ? L('คู่นี้แลกกันไม่ได้ ลองตัวอื่น', 'These two have nothing to swap. Try another hero.')
      : pick === null ? L('เลือกพรสวรรค์ที่จะย้าย', 'Choose the trait that moves.')
      : L(`${e.nm(b)} จะไม่กลับมาอีกนะ แน่ใจไหม`, `${e.nm(b)} will never come back. Are you sure?`),
    stage: `<img class="rt-m" src="${IMAGES.monument}" alt=""><div class="rt-c${pick !== null ? ' lit' : ''}">${stand(e, a, 'to')}<div class="rt-s">${[0, 1, 2].map((i) => swapHTML(e, a, b, i)).join('')}</div>${stand(e, b, 'from')}</div>`,
    tray: {
      t: L('ฮีโร่มีดาว', 'Trained heroes'), none: L('ยังไม่มีฮีโร่มีดาว', 'No trained heroes yet'),
      cards: list.map((h) => { const k = G.keyOf(h); const on = k === to || k === from; return e.card(h, `data-a="rtHero" data-i="${k}" aria-pressed="${on}"`, `<span class="rt-tr">${h.tr.map((t) => e.trait(t)).join('')}</span>`, on); }),
    },
    side: `${pick !== null ? `<div class="rt-r"><small>${esc(e.nm(a!))}</small><s>${e.trait(a!.tr[pick])}</s><i aria-hidden="true">▼</i>${e.trait(b!.tr[pick])}<p>${esc(G.TRAITS[b!.tr[pick]].what())}</p></div>`
        : traitList(e, list)}
      <button class="big rt-go${sure ? ' sure' : ''}" data-a="rtGo" ${pick === null || poor ? 'disabled' : ''}>${sure && pick !== null ? L(`สละ ${esc(e.nm(b!))} ตลอดกาล`, `Give up ${esc(e.nm(b!))} forever`) : L('เริ่มพิธี', 'Begin the Ritual')}<span>${FU.costHTML({ stardust: R.RITUAL_COST }, { stardust: FU.farm?.stardust ?? 0 })}</span></button>`,
  };
}
/** the given up hero turns into light, and the light goes to the other one */
export async function play(still: boolean): Promise<void> {
  const b = document.querySelector<HTMLElement>('#panel .rt-from .pd-h');
  const a = document.querySelector<HTMLElement>('#panel .rt-to .pd-h');
  if (!a || !b || still) return;
  const f = b.getBoundingClientRect(), t = a.getBoundingClientRect();
  const goal = new DOMRect(t.left + t.width / 2 - 9, t.top + t.height * 0.55, 18, 18);
  for (let i = 0; i < 22; i++) {
    const m = document.createElement('i');
    m.className = 'rt-mote';
    P.fly(m, new DOMRect(f.left + f.width * (0.15 + ((i * 37) % 70) / 100), f.top + f.height * (0.15 + ((i * 53) % 75) / 100), 18, 18), goal, 900, 260 + i * 38);
  }
  a.animate([{ filter: 'none' }, { filter: 'brightness(1.1)', offset: 0.6 }, { filter: 'brightness(2) drop-shadow(0 0 30px #ffe9b0)' }], { duration: 1900, fill: 'forwards' });
  await b.animate([{ filter: 'none', opacity: 1, transform: 'none' }, { filter: 'brightness(3) saturate(0)', opacity: 1, transform: 'translateY(-14px)', offset: 0.35 }, { filter: 'brightness(4) saturate(0) blur(5px)', opacity: 0, transform: 'translateY(-60px) scale(0.85)' }], { duration: 1900, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {});
}
export const doneShow = (e: Env, h: G.Hero, trait: number, gone: string): P.Show => ({
  id: `rite-${h.n}-${e.r.now}`, art: e.art(G.keyOf(h)), t: L(`${e.nm(h)} ได้พรสวรรค์ใหม่!`, `${e.nm(h)} has a new trait!`),
  card: `${e.trait(h.tr[trait])}<span>${esc(G.TRAITS[h.tr[trait]].what())}</span>`, note: L(`ขอบคุณนะ ${gone}`, `Thank you, ${gone}.`), btn: L('จะไม่ลืมเลย', 'We will remember'),
});
