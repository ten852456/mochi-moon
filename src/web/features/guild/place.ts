// A place of the Guild's town as a full page: one frame for all of them (scene, heroes, actions, Knight Mochi's line), a
// theme for each (place.css). Also Knight Mochi, who teaches in speech bubbles, the star show, and the motion between
// pages. Pictures and motion only: what a place does is in guild.ts.
import { L } from '../../../shared/i18n';
import type { Res } from '../../../sim/farm';
import { renderChibi, rollLook, type ChibiPose } from '../../art/chibi';
import { sfx } from '../../art/audio';
import { reducedMotion } from '../../ui/calm';
import { esc } from '../../ui/html';
import * as FU from '../town/farmUI';
import './place.css';
import './hall.css';

const img = (f: string) => `${import.meta.env.BASE_URL}assets/img/${f}.webp`;
/** the painting behind each place (blurred: the heroes in front are the player's own) */
const SCENE: Record<string, string> = {
  guild: 'story/story-hope', hall: 'story/story-festival', lumber: 'story/story-rebuild', mine: 'story/story-rebuild', shrine: 'story/story-rebuild',
  arena: 'story/story-arena', tower: 'bg-title', board: 'story/story-festival', training: 'bg-game-wide', hatch: 'bg-title', wardrobe: 'bg-shop', market: 'bg-shop', ritual: 'story/story-tower',
};

// ---------- what heroes work on: ink lines like the town's buildings ----------
const ink = (w: number, h: number, d: string) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><g stroke="#3a2b48" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${d}</g></svg>`;
export const PROP: Record<string, string> = {
  lumber: ink(120, 90, '<path d="M28 84l14-34M52 84L38 50M78 84l14-34M102 84L88 50" stroke-width="8" stroke="#8a5a3c"/><path d="M14 30h88v24H14z" fill="#b87b4d"/><path d="M34 38h30M52 46h34" stroke="#8a5a3c" stroke-width="3"/><ellipse cx="102" cy="42" rx="9" ry="12" fill="#f0cf9c"/><path d="M102 38a4 4 0 0 1 0 8" fill="none" stroke-width="2.5"/>'),
  mine: ink(120, 90, '<path d="M10 82q-4-34 24-44 12-26 38-18 36 6 38 62z" fill="#7d7ba3"/><path d="M34 38l12 18-8 26M72 20l-4 24 18 14" fill="none" stroke-width="3"/><path d="M46 60l10-14 12 12-6 16H50z" fill="#ffcf6e"/><path d="M84 66l6-12 11 7-2 13H87z" fill="#8fd6ff"/>'),
  shrine: ink(120, 90, '<path d="M18 82h84l-8-20H26z" fill="#8f86c9"/><path d="M60 6l18 24-8 32H50l-8-32z" fill="#b9e6ff"/><path d="M60 6l-4 26 4 30M42 30h36" fill="none" stroke-width="2.5"/><path d="M30 62l4-16 9 16M90 62l-4-16-9 16" fill="#d7c4ff"/>'),
  training: ink(120, 150, '<ellipse cx="60" cy="138" rx="36" ry="9" fill="#8a6a4c"/><path d="M60 136V84M14 70h92" stroke-width="16"/><path d="M60 136V84M14 70h92" stroke="#b98755" stroke-width="8"/><path d="M36 54h48l6 48q-30 11-60 0z" fill="#f3d9a4"/><path d="M34 88h54" stroke="#c9566b" stroke-width="6"/><circle cx="60" cy="30" r="25" fill="#fbe7c4"/><path d="M50 26v5M70 26v5M54 39q6 4 12 0" fill="none"/><path d="M36 22q24-16 48 0" fill="none" stroke="#c9566b" stroke-width="6"/><circle cx="60" cy="74" r="10" fill="#fff"/><circle cx="60" cy="74" r="3.5" fill="#e65a5a" stroke="none"/>'),
};

// ---------- Knight Mochi, the teacher ----------
const poses: Partial<Record<ChibiPose, string>> = {};
const knight = (pose: ChibiPose = 'happy') => `<span class="kn-me" aria-hidden="true">${(poses[pose] ??= renderChibi(rollLook('knight', 0), pose))}</span>`;
export const knightName = () => L('อัศวินโมจิ', 'Knight Mochi');
/** one short line on a page (keyed by its words: a new line pops in) */
const key = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
export const hintHTML = (t: string) => `<div class="gp-hint" role="note" aria-label="${esc(knightName())}">${knight()}<p class="kn-b" id="kn-${key(t)}">${esc(t)}</p></div>`;
/** the next goal, over the map */
export const goalHTML = (g: { t: string; btn: string; go: string; at?: number; of?: number; tip?: string }) =>
  `<section class="kn-goal" aria-label="${esc(L('เป้าหมาย', 'Goal'))}">${knight('idle')}<div class="kn-b" id="kn-${key(g.t)}">${g.of ? `<span class="sc-bar" role="img" aria-label="${esc(L(`${g.at} จาก ${g.of} ขั้น`, `${g.at} of ${g.of} steps`))}"><i style="width:${Math.round((100 * g.at!) / g.of)}%"></i></span>` : ''}<b>${esc(g.t)}</b>${g.tip ? `<small class="sc-tip">${esc(g.tip)}</small>` : ''}${g.btn ? `<button data-a="gtGo" data-i="${g.go}">${esc(g.btn)}</button>` : ''}</div></section>`;
/** Knight Mochi stops the player to say something: a line at a time */
export const talkHTML = (lines: string[], at: number, last: string) => `<div class="kn-talk" data-a="gtTalk" role="dialog" aria-modal="true" aria-label="${esc(knightName())}">
  ${knight(at % 2 ? 'cast' : 'happy')}<div class="kn-b" id="kt-${key(lines[at])}"><small>${esc(knightName())}</small><p aria-live="polite">${esc(lines[at])}</p>
    <div class="kn-f"><span class="kn-dots" aria-hidden="true">${lines.length > 1 ? lines.map((_, i) => `<i${i <= at ? ' class="on"' : ''}></i>`).join('') : ''}</span><button class="primary" data-a="gtTalk">${esc(at < lines.length - 1 ? L('ต่อไป', 'Next') : last)}</button></div></div></div>`;

// ---------- the frame ----------
export interface Page {
  title: string;
  /** Knight Mochi's line */
  hint?: string;
  stage: string;
  /** the row of heroes under the scene */
  tray?: { t: string; cards: string[]; none: string };
  /** numbers and buttons */
  side?: string;
  /** one level up inside the place, instead of the town */
  back?: string;
  cls?: string;
}
let entered: string | null = null;
/** `patched`: the page is patched in place, so its entrance never plays twice; else only the first drawing has it */
export function pageHTML(id: string, p: Page, patched = true): string {
  const fresh = entered !== id;
  entered = id;
  return `<section class="gp gp-${id} ${p.cls ?? ''}${patched || fresh ? ' in' : ''}${reducedMotion() ? ' still' : ''}" data-b="${id}" role="dialog" aria-modal="true" aria-label="${esc(p.title)}" style="--img:url('${img(SCENE[id] ?? 'bg-title')}')">
    <div class="gp-bg" aria-hidden="true"></div><div class="gp-fx" aria-hidden="true">${'<i></i>'.repeat(12)}</div>
    <div class="gp-h"><button data-a="${p.back ? 'gtBack' : 'townClose'}" data-key="Escape"><span aria-hidden="true">‹</span> ${p.back ?? L('เมือง', 'Town')}</button><h2>${p.title}</h2><div class="tn-res">${FU.townResHTML()}</div></div>
    <div class="gp-b">
      ${p.hint ? hintHTML(p.hint) : ''}
      <div class="gp-stage">${p.stage}</div>
      ${p.tray ? `<div class="gp-tray"><h3>${p.tray.t}</h3>${p.tray.cards.length ? `<div class="gp-row">${p.tray.cards.join('')}</div>` : `<p>${p.tray.none}</p>`}</div>` : ''}
      ${p.side ? `<div class="gp-side">${p.side}</div>` : ''}
    </div>
  </section>`;
}

// ---------- the star show: a hero's new star and trait, or a new hero type ----------
export const starRow = (n: number, cls = '') => `<span class="st5 ${cls}" role="img" aria-label="${esc(L(`${n} จาก 5 ดาว`, `${n} of 5 stars`))}">${[1, 2, 3, 4, 5].map((i) => `<i${i <= n ? ' class="on"' : ''}></i>`).join('')}</span>`;
export interface Show { id: string; art: string; t: string; stars?: number; card?: string; note?: string; btn: string }
export const showHTML = (s: Show) => `<div class="gt-show${reducedMotion() ? ' still' : ''}" id="sh-${s.id}" role="dialog" aria-modal="true" aria-label="${esc(s.t)}">
  <div class="sh-rays" aria-hidden="true"></div><div class="sh-in">${s.stars ? starRow(s.stars, `big n${s.stars}`) : ''}<div class="sh-hero">${s.art}</div><h2>${esc(s.t)}</h2>${s.card ? `<div class="sh-card">${s.card}</div>` : ''}${s.note ? `<p>${esc(s.note)}</p>` : ''}<button class="primary" data-a="gtShown">${esc(s.btn)}</button></div></div>`;

// ---------- motion between pages, and what a tap did ----------
/** Before a redraw: the page that closes stays a moment and leaves by itself. */
export function leavePage(panel: HTMLElement, next: string | null) {
  const old = panel.querySelector<HTMLElement>(':scope > .gp');
  if (!next) entered = null;
  if (!old || old.dataset.b === next || reducedMotion()) return;
  document.querySelector('.gp-gone')?.remove();
  const g = document.createElement('div');
  g.className = `gp-gone${next ? ' swap' : ''}`;
  g.inert = true;
  old.classList.remove('in');
  g.append(old);
  document.body.append(g);
  setTimeout(() => g.remove(), 360);
}
/** A picture flies from one place to another (cosmetic). */
export function fly(el: HTMLElement, from: DOMRect, to: DOMRect, ms: number, delay = 0) {
  Object.assign(el.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, zIndex: '70', pointerEvents: 'none', margin: '0' });
  document.body.append(el);
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const a = el.animate(
    [{ transform: 'none', opacity: 1 }, { transform: `translate(${x * 0.35}px, ${Math.min(0, y) * 0.35 - 70}px) scale(1.1)`, opacity: 1, offset: 0.4 }, { transform: `translate(${x}px, ${y}px) scale(0.35)`, opacity: 0.5 }],
    { duration: ms, delay, easing: 'cubic-bezier(0.45, 0, 0.6, 1)', fill: 'backwards' },
  );
  a.onfinish = a.oncancel = () => el.remove();
}
/** the picked poster comes off the board and goes to the hall row; call the result when the server said yes */
export function liftPoster(i: string): () => void {
  const p = document.querySelector<HTMLElement>(`#panel .pst[data-i="${i}"]`);
  const row = document.querySelector<HTMLElement>('#panel .gp-tray');
  if (!p || !row || reducedMotion()) return () => {};
  const from = p.getBoundingClientRect();
  const to = row.getBoundingClientRect();
  const c = p.cloneNode(true) as HTMLElement;
  c.className = 'pst gone';
  c.style.width = `${from.width}px`;
  return () => fly(c, from, to, 620);
}
let last: { page: string | null; res: Record<Res, number>; lv: Record<string, number> } | null = null;
/** After a redraw: collected goods fly to the bar, a repaired or upgraded building bounces. */
export function afterTown(panel: HTMLElement) {
  const f = FU.farm;
  const page = panel.querySelector<HTMLElement>(':scope > .gp');
  const b = page?.dataset.b ?? null;
  const was = last;
  last = f ? { page: b, res: { ...f.res }, lv: { ...f.lv } } : null;
  if (!f || !page || !b || !was || was.page !== b || !(b in f.lv) || reducedMotion()) return;
  for (const r of ['wood', 'ore', 'crystal'] as const) {
    const bar = page.querySelector<HTMLElement>(`.gp-h .tres[data-res="${r}"]`);
    const got = f.res[r] - was.res[r];
    if (got <= 0 || !bar) continue;
    const to = bar.getBoundingClientRect();
    page.querySelectorAll<HTMLElement>('.ws[data-k] .ws-h').forEach((w, k) => {
      const from = w.getBoundingClientRect();
      for (let n = 0; n < Math.min(5, got); n++) {
        const e = document.createElement('span');
        e.className = 'gp-fly';
        e.innerHTML = FU.resIcon(r);
        fly(e, new DOMRect(from.left + from.width * (0.2 + ((n * 37) % 60) / 100), from.top + from.height * (0.3 + ((n * 23) % 40) / 100), 34, 34), to, 640, k * 60 + n * 70);
      }
    });
    bar.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }], { duration: 320, delay: 620 });
  }
  if (f.lv[b as 'lumber'] > was.lv[b]) {
    sfx('unlock');
    page.querySelector('.gp-house')?.animate([{ transform: 'scale(1.12, 0.82)' }, { transform: 'scale(0.92, 1.14)', offset: 0.35 }, { transform: 'scale(1.04, 0.96)', offset: 0.65 }, { transform: 'none' }], { duration: 620, easing: 'ease-out' });
    const d = document.createElement('div');
    d.className = 'gp-dust kb-hint';
    d.dataset.deco = '';
    d.innerHTML = '<i></i>'.repeat(9);
    page.querySelector('.gp-stage')?.append(d);
    setTimeout(() => d.remove(), 900);
  }
}
