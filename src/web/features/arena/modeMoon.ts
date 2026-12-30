/**
 * Hero select: the mode moon. The heroes come first; the moon in the sky above them shows the arena mode (Moon Sprint,
 * Classic, Ranked), each with its own sky and moon in the arena (townArt.ts bakeArenaSky). Tap the moon: the arena zooms into
 * it (the HTML and the Phaser canvas both, CSS only), the moon's face holds one card per mode; pick one and the camera
 * zooms back out into that mode's sky, the heroes dealt again.
 *
 * ui.ts keeps the state (`phase`) and renders; this file builds the HTML and runs the timed class swaps, so a
 * re-render in the middle of a zoom keeps the right look (the phase is in the markup) and only restarts the motion.
 */
import { L } from '../../../shared/i18n';
import { LAYOUT, matches } from '../../app/breakpoints';
import { rulesOf } from '../../../sim/rules';
import { esc } from '../../ui/html';
import { rulesName } from '../shop/daySize';

export type MoonMode = 'hex' | 'sprint' | 'classic' | 'ranked';
export const isMoonMode = (x: unknown): x is MoonMode => x === 'hex' || x === 'sprint' || x === 'classic' || x === 'ranked';
/** off: the hero select · in: zooming into the moon · open: on the moon · out: zooming back out to the heroes */
export type MoonPhase = 'off' | 'in' | 'open' | 'out';

/** one mode card on the moon (texts are the caller's, already localised; html parts are trusted markup) */
export type ModeCard = { id: MoonMode; tag: string; name: string; meta: string; desc: string; extraHTML?: string };

/** zoom in / out times (ms): modemoon.css uses the same */
export const ZOOM_IN_MS = 750;
export const ZOOM_OUT_MS = 900;

let phase: MoonPhase = 'off';
let timer: ReturnType<typeof setTimeout> | null = null;
/** where the moon is on screen (px, in the panel), the zoom's centre */
let origin = { x: 0, y: 0 };

export const moonPhase = () => phase;

/** the classes on `.pickv` for the current phase, and the zoom centre as CSS variables */
export const pickvAttrs = (mode: MoonMode) =>
  ` data-mode="${mode}" data-moon="${phase}" style="--zx:${origin.x}px;--zy:${origin.y}px"`;

const ICON: Record<MoonMode, string> = {
  hex: '<path d="M12 2l8.6 5v10L12 22l-8.6-5V7z"/><path d="M12 8v8M8.5 10l7 4M15.5 10l-7 4"/>',
  sprint: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  classic: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  ranked: '<path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z"/><path d="M4 21h16"/>',
};
const modeIcon = (m: MoonMode) =>
  `<svg class="amm-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICON[m]}</svg>`;

/** a run's mode: Ranked, or the Casual run's size */
export const runModeOf = (r: { mode?: string; rules?: unknown }): MoonMode => (r.mode === 'ranked' ? 'ranked' : rulesOf(r).id);
/** a mode's name: Sprint / Classic / Ranked */
export const modeName = (m: MoonMode) => (m === 'ranked' ? L('แรงค์', 'Ranked') : m === 'hex' ? L('เฮกซ์', 'Hex') : rulesName(m));
/**
 * The mode badge in a run (shop HUD, fight bar): the mode's icon and name in its colour, so a glance at any run screen
 * says Sprint, Classic or Ranked. The arena's sky and moon follow the mode too (combatScene setSky).
 */
export const modeBadgeHTML = (m: MoonMode) =>
  `<span class="amm-badge amm-${m}" title="${esc(L('โหมดของรอบนี้', 'This run\'s mode'))}">${modeIcon(m)}<b>${esc(modeName(m))}</b></span>`;

/**
 * Small screens (an upright phone, a phone on its side) change the mode in the sky itself: a three-way switch beside
 * the moon, and a tap on the moon steps to the next mode. Only the sky changes (a crossfade, combatScene setSky) and the
 * heroes are dealt again: no zoom. Zooming the whole arena and its canvas into the moon was too heavy to run smoothly
 * on a phone. Bigger screens keep the zoom. CSS shows the switch at the same sizes (modemoon.css).
 */
export const skySwitch = () => matches(...LAYOUT.phoneUp) || matches(...LAYOUT.phoneSide);

/** the moon in the sky (a button), the pill naming the mode, and (small screens) the mode switch with its numbers */
export function moonButtonHTML(mode: MoonMode, name: string, meta: string, modes: MoonMode[]) {
  const label = L(`เปลี่ยนโหมด (ตอนนี้: ${name})`, `Change mode (now: ${name})`);
  const seg = (m: MoonMode) =>
    `<button class="amm-seg-b amm-${m}${m === mode ? ' on' : ''}" role="radio" aria-checked="${m === mode}" aria-label="${esc(modeName(m))}" title="${esc(modeName(m))}" data-a="moonSet" data-i="${m}">${modeIcon(m)}<b>${esc(modeName(m))}</b></button>`;
  return `<div class="amm-sky">
    <button class="amm-moon amm-${mode}" data-a="moonOpen" data-key="m" aria-label="${esc(label)}" title="${esc(label)}">
      <span class="amm-crater c1"></span><span class="amm-crater c2"></span><span class="amm-crater c3"></span>
    </button>
    <button class="amm-chip" data-a="moonOpen" aria-label="${esc(label)}">${modeIcon(mode)}<b>${esc(name)}</b><span>${esc(meta)}</span><small>${L('แตะดวงจันทร์เพื่อเปลี่ยน', 'tap the moon to change')}</small></button>
    <div class="amm-seg" role="radiogroup" aria-label="${esc(L('โหมดสนามประลอง', 'Arena mode'))}">${modes.map(seg).join('')}</div>
    <p class="amm-seg-meta">${esc(meta)}</p>
  </div>`;
}

/** the moon's face: one card per mode the player can pick here, and "keep" (the current mode) */
export function moonViewHTML(cards: ModeCard[], current: MoonMode) {
  if (phase === 'off') return '';
  const cur = cards.find((c) => c.id === current);
  const card = (c: ModeCard) => `<button class="amm-card amm-${c.id}${c.id === current ? ' on' : ''}" data-a="moonPick" data-i="${c.id}" data-key="${c.id[0]}" aria-pressed="${c.id === current}">
      <span class="amm-tag">${esc(c.tag)}</span>
      <span class="amm-medal">${modeIcon(c.id)}</span>
      <b class="amm-name">${esc(c.name)}</b>
      <span class="amm-meta">${esc(c.meta)}</span>
      <span class="amm-desc">${esc(c.desc)}</span>${c.extraHTML ?? ''}
    </button>`;
  return `<div class="amm-view" data-moon="${phase}" data-key-layer style="--zx:${origin.x}px;--zy:${origin.y}px" role="dialog" aria-modal="true" aria-label="${esc(L('เลือกโหมดสนามประลอง', 'Choose the arena mode'))}">
    <div class="amm-face" aria-hidden="true"><span class="amm-crater c1"></span><span class="amm-crater c2"></span><span class="amm-crater c3"></span></div>
    <div class="amm-body">
      <p class="amm-kicker">${L('บนดวงจันทร์', 'On the moon')}</p>
      <h2 class="amm-h">${L('คืนนี้สู้ที่สนามไหน?', 'Which arena tonight?')}</h2>
      <div class="amm-cards">${cards.map(card).join('')}</div>
      <button class="amm-keep" data-a="moonClose" data-key="Escape">${cur ? esc(L(`ใช้ ${cur.name} ต่อ`, `Keep ${cur.name}`)) : L('กลับ', 'Back')}</button>
    </div>
  </div>`;
}

/** the phase shows on the panel's elements without a re-render (the timed steps) */
function showPhase(panel: HTMLElement) {
  panel.querySelector('.pickv')?.setAttribute('data-moon', phase);
  panel.querySelector('.amm-view')?.setAttribute('data-moon', phase);
  document.body.dataset.moon = phase;
}

/** the arena canvas zooms with the HTML: same centre, inside its frame (the canvas zooms, #stage-clip clips it). Its
 *  origin is measured from the canvas's own corner, before the zoom starts */
function aimCanvas(panel: HTMLElement) {
  const cv = document.querySelector<HTMLElement>('#stage canvas');
  if (!cv) return;
  const c = cv.getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  cv.style.transformOrigin = `${origin.x + p.left - c.left}px ${origin.y + p.top - c.top}px`;
}

/** Tap on the moon: zoom in (then `render` shows the moon's face). Returns false if a zoom is already running. */
export function openMoon(panel: HTMLElement, render: () => void): boolean {
  if (phase !== 'off') return false;
  const moon = panel.querySelector<HTMLElement>('.amm-moon');
  const p = panel.getBoundingClientRect();
  const r = moon?.getBoundingClientRect();
  origin = r ? { x: Math.round(r.left + r.width / 2 - p.left), y: Math.round(r.top + r.height / 2 - p.top) } : { x: Math.round(p.width / 2), y: 60 };
  aimCanvas(panel);
  phase = reduced() ? 'open' : 'in';
  render();
  document.body.dataset.moon = phase;
  if (phase === 'in') {
    timer = setTimeout(() => {
      phase = 'open';
      showPhase(panel);
      panel.querySelector<HTMLElement>('.amm-card.on, .amm-card')?.focus({ preventScroll: true });
    }, ZOOM_IN_MS);
  } else panel.querySelector<HTMLElement>('.amm-card.on, .amm-card')?.focus({ preventScroll: true });
  return true;
}

/** A mode picked (or kept) on the moon: `apply` sets it, then zoom back out into its sky. */
export function closeMoon(panel: HTMLElement, apply: () => void, render: () => void): boolean {
  if (phase !== 'open') return false;
  apply();
  phase = reduced() ? 'off' : 'out';
  render();
  document.body.dataset.moon = phase;
  if (phase === 'out') {
    timer = setTimeout(() => {
      phase = 'off';
      panel.querySelector('.amm-view')?.remove();
      showPhase(panel);
      clearCanvas();
    }, ZOOM_OUT_MS);
  } else clearCanvas();
  return true;
}

function clearCanvas() {
  delete document.body.dataset.moon;
  const cv = document.querySelector<HTMLElement>('#stage canvas');
  if (cv) cv.style.transformOrigin = '';
}

/** leaving the hero select (or any reset): no zoom, nothing left over */
export function resetMoon() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (phase === 'off' && !document.body.dataset.moon) return;
  phase = 'off';
  clearCanvas();
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
