// A hero looked at in full, over any screen: tap a build's hexagons and it opens with that skill picked. The hero with
// their stats and traits, the whole board, and the picked skill with its paths, before the galaxy of the Arena's skill tree. A
// screen offers it with inspectable(), which gives the name for hexBoard(); it is the same page everywhere.
import { L } from '../../../shared/i18n';
import { HEXES, linksOf, passiveOf, runesOf, type Placed, type Team } from '../../../sim/pick/board';
import { SKILLS, lvOf } from '../../../sim/skills';
import { iconify } from '../../ui/icons';
import { esc } from '../../ui/html';
import { openLayer } from '../../ui/layers';
import { everyHTML, factsHTML, kwHTML } from '../../pick/facts';
import { color, hexBoard, hexPos, hexSums, picOf } from '../../pick/hexView';
import { mockIcon } from '../../pick/mockIcons';
import { SkillTree } from '../../pick/tree';
import { perfTier } from '../../app/perf';
import { reducedMotion } from '../../ui/calm';
import * as T from '../../pick/pickText';
import './inspect.css';

export interface Subject {
  name: string;
  /** under the name: type, level, whose it is */
  sub: string;
  /** the hero's type colour */
  c: string;
  art: string;
  /** the hero's type ("knight"): their tree is behind the page */
  hero: string;
  team: Pick<Team, 'board' | 'cursedToo' | 'ult'>;
  /** the sections under the hero, in reading order (HTML) */
  about: { t: string; html: string }[];
}
const known = new Map<string, () => Subject>();
/** Name a build that is on screen. The newest one under a name counts. */
export function inspectable(id: string, get: () => Subject): string {
  known.set(id, get);
  // a hero's own page: their galaxy is drawn while the player reads it (in a fight the frames belong to the fight)
  if (id === 'hero') {
    clearTimeout(soon);
    soon = window.setTimeout(() => !el && known.get(id) === get && openSky(get()), 500);
  }
  return id;
}
let soon = 0;
/** what the game does around it: a fight waits while it is open */
let around = { open: () => {}, close: () => {} };
export const setInspectHooks = (h: typeof around) => (around = h);

let el: HTMLElement | null = null;
let done: (() => void) | null = null;
let subject: Subject | null = null;
let picked = 0;
/** the step of the picked skill that is read ('' = the skill as it is learned first) */
let step = '';

// ---------- the space behind it: the galaxy of the Arena's skill tree, without the tree; one for the whole visit ----------
let sky: { box: HTMLElement; tree: SkillTree; hero: string } | null = null;
function openSky({ hero }: Subject) {
  if (!sky) {
    const box = document.createElement('div');
    box.className = 'ix-sky';
    box.setAttribute('aria-hidden', 'true');
    sky = { box, tree: new SkillTree(box), hero: '' };
  }
  sky.tree.space = perfTier() === 'low' ? 'still' : 'live';
  if (sky.hero !== hero) sky.tree.build(hero, '');
  sky.hero = hero;
  return sky;
}
/** the galaxy lies behind the board and turns until the arm in the picked skill's colour points to its paths */
function aim(smooth = true) {
  const id = subject?.team.board[picked]?.id;
  const board = el?.querySelector('.ix-x')?.getBoundingClientRect();
  const at = id && sky?.tree.placeOf(id);
  if (!id || !board || !at) return;
  const k = Math.hypot(innerWidth, innerHeight) / 1500;
  sky!.tree.look(id, board.left + board.width / 2 + at.r * k, board.top + board.height / 2, k, 'right', smooth);
}

// ---------- the skill's branch: it, its 2 paths and their 4 ends, as in the Arena ----------
const STEPS = ['', 'a', 'b', 'a1', 'a2', 'b1', 'b2'];
/** where they stand: how far across, how far down (parts of the map) */
const SPOT: Record<string, [number, number]> = { '': [0, 0.5], a: [0.36, 0.25], b: [0.36, 0.75], a1: [0.66, 0.1], a2: [0.66, 0.37], b1: [0.66, 0.63], b2: [0.66, 0.9] };
/** a name on at most two lines */
const lines = (t: string) => {
  if (t.length < 12 || !t.includes(' ')) return [t];
  const cut = [...t.matchAll(/ /g)].map((m) => m.index).sort((a, b) => Math.abs(a - t.length / 2) - Math.abs(b - t.length / 2))[0];
  return [t.slice(0, cut), t.slice(cut + 1)];
};
function mapHTML(k: Placed, w: number, h: number): string {
  const one = k.kind === 'passive';
  const [r0, r1, r2] = h < 190 ? [26, 17, 14] : [34, 22, 18];
  const at = (v: string) => (one ? [w / 2, h / 2] : [r0 + 14 + SPOT[v][0] * (w < 400 && v.length > 1 ? 0.88 : 1) * (w - r0 - 14), 24 + SPOT[v][1] * (h - 48)]);
  const has = (v: string) => k.v.startsWith(v);
  const edges = one ? '' : STEPS.slice(1).map((v) => {
    const [[ax, ay], [bx, by]] = [at(v.slice(0, -1)), at(v)];
    const d = `M${ax} ${ay}C${(ax + bx) / 2} ${ay} ${(ax + bx) / 2} ${by} ${bx} ${by}`;
    return `<g class="e${has(v) ? ' on' : ''}">${has(v) ? `<path class="gl" d="${d}"/>` : ''}<path d="${d}"/>${has(v) ? `<path class="run" pathLength="100" d="${d}"/>` : ''}</g>`;
  }).join('');
  const nodes = (one ? [''] : STEPS).map((v, i) => {
    const [x, y] = at(v);
    const r = [r0, r1, r2][v.length];
    const name = T.nameOf({ ...k, v });
    const under = v.length < 2;
    const text = h < 190 && v.length === 1 ? [name] : lines(name); // a low map has no room under a path for two
    const label = one ? '' : `<text class="nm" ${under ? `y="${r + 17}" text-anchor="middle"` : `x="${r + 8}" y="${text.length > 1 ? -3 : 5}"`}>${text.map((q, n) => `<tspan ${under ? 'x="0"' : `x="${r + 8}"`} ${n ? 'dy="15"' : ''}>${esc(q)}</tspan>`).join('')}</text>`;
    const face = one ? `<text class="em" font-size="${r * 1.2}" dy=".36em">${passiveOf(k.id).icon}</text>` : v ? `<text class="em" font-size="${r}" dy=".36em">${mockIcon(k.id, v)}</text>` : `<image href="${picOf({ id: k.id, v: '' })}" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}"/>`;
    return `<g class="n${v ? '' : ' root'}${has(v) ? ' on' : ''}${!one && step === v ? ' sel' : ''}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" data-x="${x}" ${one ? '' : `data-step="${v}" role="button" tabindex="0" aria-pressed="${step === v}" aria-label="${esc(name)}"`}><g class="p" style="--i:${i}">${has(v) ? `<circle class="halo" r="${r + 9}"/>` : ''}<circle class="ball" r="${r}"/>${face}${has(v) ? `<circle class="own" r="${r + 5}"/>` : ''}</g>${label}</g>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${edges}${nodes}</svg>`;
}

/** everything about the skill on hexagon i */
function skillHTML({ team }: Subject, i: number): string {
  const own = team.board[i] as Placed;
  const k = { ...own, v: own.kind === 'skill' ? (step as Placed['v']) : own.v };
  const mine = own.v.startsWith(k.v);
  const links = linksOf(team.board, team.cursedToo);
  const at = (j: number) => esc(T.nameOf(team.board[j]!));
  const to = links.find((l) => l.from === i);
  const from = links.filter((l) => l.to === i);
  const runes = runesOf(links).filter((x) => x.hexes.includes(i));
  const row = (t: string, v: string, cls = '') => `<li class="${cls}"><b>${t}</b><span>${v}</span></li>`;
  const more: string[] = [];
  if (k.kind === 'skill') {
    const none = k.special === 'cursed' && !team.cursedToo;
    more.push(none
      ? row('Combo', L('ต้องสาป: ไม่มี Combo', 'Cursed: no Combo'), 'off')
      : to
        ? row('Combo', `<strong>${esc(T.comboGain(k.id))}</strong> ${L(`คู่กับ ${at(to.to)}`, `with ${at(to.to)}`)}`, 'on')
        : row('Combo', `${esc(T.comboGain(k.id))}<small>${esc(T.comboMean(k.id))}</small>`, 'off'));
    if (from.length) more.push(row(L('ช่วยเสริม', 'Helps'), from.map((l) => `${at(l.from)}: ${esc(T.comboGain(team.board[l.from]!.id))}`).join('<br>'), 'on'));
  }
  for (const { rune } of runes) more.push(row(L('รูน', 'Rune'), `<strong>${esc(T.runeName(rune.id))}</strong> ${L(`ทุก skill ได้ ${T.runeGain(rune)}`, `gives the whole build ${T.runeGain(rune)}`)}`, 'ru'));
  if (k.special) more.push(row(esc(T.specialName(k.special)), esc(T.specialText(k.special) ?? '')));
  const type = k.kind === 'skill' ? `${esc(T.typeName(SKILLS[k.id].line))}${SKILLS[k.id].hero ? ` · ${L('skill ประจำตัว', 'Hero skill')}` : ''}` : L('passive ทำงานตลอดไฟต์', 'Passive, works all fight');
  return `<div class="ab ix-k" style="--c:${color(k)}">
    <div class="ix-kh">
      <div><h3>${esc(T.nameOf(k))}</h3><small>${type}</small>${k.kind === 'skill' ? `<p><span class="ix-lv">Lv ${lvOf(k.v)}</span> ${everyHTML(k)}<span class="ix-own${mine ? ' on' : ''}">${k.v === own.v ? L('ใช้อยู่', 'In this build') : mine ? L('ผ่านมาแล้ว', 'Passed') : L('ไม่ได้เลือก', 'Not taken')}</span></p>` : ''}</div></div>
    <div class="ix-f">${factsHTML(k, 'card')}</div>${kwHTML(k)}
    ${more.length ? `<ul class="ix-m">${more.join('')}</ul>` : ''}</div>`;
}

const still = () => reducedMotion();
function draw(all: boolean) {
  if (!el || !subject) return;
  const s = subject;
  if (all) {
    el.innerHTML = `<div class="ix-h"><button data-ix-close><span aria-hidden="true">‹</span> ${L('กลับ', 'Back')}</button><h2>${L('รายละเอียดฮีโร่', 'Hero details')}</h2></div>
      <div class="ix-b">
        <section class="ix-hero" style="--c:${s.c}"><div class="ix-who"><div class="ix-art">${s.art}</div><div><b>${esc(s.name)}</b>${s.sub}</div></div></section>
        <section class="ix-board"><div class="ix-x">${hexBoard(s.team, { sel: picked })}</div>${hexSums(s.team)}</section>
        <section class="ix-skill"><div class="ix-map"></div><div class="ix-t" aria-live="polite"></div></section>
        <section class="ix-about" style="--c:${s.c}">${s.about.map((a) => `<div>${a.t ? `<h3>${a.t}</h3>` : ''}${a.html}</div>`).join('')}</section>
      </div>`;
    iconify(el);
  }
  drawSkill();
}
/** the picked skill: its map (only when it is another skill or size), and the step that is read */
function drawSkill(map = true) {
  if (!el || !subject) return;
  const k = subject.team.board[picked]!;
  const box = el.querySelector<HTMLElement>('.ix-map')!;
  box.style.setProperty('--c', color(k));
  if (map) {
    box.innerHTML = mapHTML(k, box.clientWidth, box.clientHeight);
    // a long name of an end gets smaller, never cut
    for (const t of box.querySelectorAll<SVGTextElement>('.nm:not([text-anchor])')) {
      const room = box.clientWidth - Number(t.closest<HTMLElement>('.n')!.dataset.x) - Number(t.getAttribute('x'));
      const { width } = t.getBBox();
      if (width > room) t.style.fontSize = `${(parseFloat(getComputedStyle(t).fontSize) * room) / width}px`;
    }
  } else
    for (const n of box.querySelectorAll('.n')) {
      const on = n.getAttribute('data-step') === step;
      n.classList.toggle('sel', on);
      n.setAttribute('aria-pressed', String(on));
    }
  const t = el.querySelector('.ix-t')!;
  t.innerHTML = skillHTML(subject, picked);
  t.scrollTop = 0;
  iconify(t);
}
function pick(i: number) {
  if (!el || i === picked || !subject?.team.board[i]) return;
  picked = i;
  step = subject.team.board[i]!.v;
  for (const c of el.querySelectorAll('.hxb [data-hex]')) {
    const on = Number(c.getAttribute('data-hex')) === i;
    c.classList.toggle('sel', on);
    c.setAttribute('aria-pressed', String(on));
  }
  ripple(i, 26, 1.07);
  drawSkill();
  aim();
}
/** a wave runs over the board from hexagon i */
function ripple(i: number, ms: number, size: number, wait = 0) {
  if (still()) return;
  const [x, y] = hexPos(i);
  for (const c of el!.querySelectorAll('.hxb [data-hex]')) {
    const [a, b] = hexPos(Number(c.getAttribute('data-hex')));
    const far = Math.hypot(a - x, b - y) / 86;
    c.firstElementChild!.animate([{ transform: 'none' }, { transform: `scale(${size})`, offset: 0.35 }, { transform: 'none' }], { duration: 340, delay: wait + far * ms * 2, easing: 'ease-out' });
  }
}
export function closeInspect() {
  if (!el) return;
  const old = el;
  el = subject = null;
  sky?.tree.setMode('off', false);
  removeEventListener('resize', resized);
  // it stays a moment and shrinks away; it takes no taps any more
  old.classList.add('out');
  old.inert = true;
  if (still()) old.remove();
  else setTimeout(() => old.remove(), 220);
  done?.();
  done = null;
  around.close();
}
function resized() {
  drawSkill();
  aim(false);
}
function open(id: string, i: number, from: DOMRect | null) {
  const get = known.get(id);
  if (!get || el) return;
  document.querySelector('.ix.out')?.remove();
  subject = get();
  picked = subject.team.board[i] ? i : HEXES.findIndex((_, j) => subject!.team.board[j]);
  if (picked < 0) return void (subject = null);
  step = subject.team.board[picked]!.v;
  const page = document.createElement('div');
  el = page;
  page.className = `ix${still() ? ' still' : ''}`;
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', L(`รายละเอียดของ ${subject.name}`, `All about ${subject.name}`));
  around.open();
  document.body.append(page);
  draw(true);
  const { box, tree } = openSky(subject);
  page.prepend(box);
  tree.setMode('rest', false);
  aim(false);
  // the board grows out of the one that was tapped, a wave runs over it, and the galaxy unwinds behind it
  const to = page.querySelector<HTMLElement>('.ix-x .hxb')!;
  if (!still()) {
    tree.burst('out');
    const r = to.getBoundingClientRect();
    if (from?.width)
      to.animate([{ transform: `translate(${from.left + from.width / 2 - r.left - r.width / 2}px, ${from.top + from.height / 2 - r.top - r.height / 2}px) scale(${Math.min(from.width / r.width, from.height / r.height)})` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(0.2, 1.15, 0.35, 1)' });
    ripple(picked, 38, 1.14, 330);
  }
  addEventListener('resize', resized);
  done = openLayer(page, closeInspect);
}
const cellAt = (t: EventTarget | null) => {
  const c = (t as Element | null)?.closest?.('.hxb [data-hex]');
  return c ? Number(c.getAttribute('data-hex')) : -1;
};
function press(t: EventTarget | null): boolean {
  const e = t as Element | null;
  if (el?.contains(e)) {
    const at = e!.closest('[data-step]');
    if (e!.closest('[data-ix-close]')) closeInspect();
    else if (at) {
      step = at.getAttribute('data-step')!;
      drawSkill(false);
    } else {
      const i = cellAt(e);
      if (i < 0) return false;
      pick(i);
    }
    return true;
  }
  const b = e?.closest?.('[data-ix]');
  if (!b) return false;
  open(b.getAttribute('data-ix')!, cellAt(e), b.getBoundingClientRect());
  return true;
}
document.addEventListener('click', (e) => void press(e.target));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const t = e.target as Element;
  if (!t.matches?.('.hxb[data-ix], .hxb [data-hex], .ix [data-step]')) return;
  if (!press(t)) return;
  e.preventDefault();
  e.stopPropagation();
}, true);
