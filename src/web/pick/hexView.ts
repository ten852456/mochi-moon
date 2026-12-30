// The hexagon board as a picture: one drawing for every place that shows a build. The Arena's own board (pick.ts) takes
// its shapes and bonds from here; the Hero Hall, the Market and both kinds of battle show hexBoard().
import { L } from '../../shared/i18n';
import { HEXES, linksOf, passiveOf, runesOf, typeOf, type Awake, type Board, type Link, type Placed, type Team } from '../../sim/pick/board';
import { hashSeed } from '../../sim/rng';
import { SKILLS, lvOf } from '../../sim/skills';
import { LINE_COLORS, skillIcon } from '../art/assets';
import { esc } from '../ui/html';
import { factsHTML } from './facts';
import { mockIcon } from './mockIcons';
import * as T from './pickText';
import { reducedMotion } from '../ui/calm';
import { skyUrl } from './tree';
import './hexView.css';

const HW = 86;
const HH = 100;
export const hexPos = (i: number) => {
  const [a, b] = HEXES[i];
  return [HW * (a + b / 2), HH * 0.75 * b] as const;
};
export const HEX_PATH = `M0 ${-HH / 2 + 3}L${HW / 2 - 2.5} ${-HH / 4 + 1}V${HH / 4 - 1}L0 ${HH / 2 - 3}L${-HW / 2 + 2.5} ${HH / 4 - 1}V${-HH / 4 + 1}Z`;

/** an upgraded skill shows its step's own picture: the same little planet as in the skill tree */
const stepPics = new Map<string, string>();
export function picOf(k: Pick<Placed, 'id' | 'v'>): string {
  const icon = k.v && mockIcon(k.id, k.v);
  if (!icon) return skillIcon(k.id);
  const key = `${k.id}:${k.v}`;
  let pic = stepPics.get(key);
  if (!pic) {
    pic = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="-36 -36 72 72"><defs><radialGradient id="g" cx=".33" cy=".28" r=".8"><stop offset="0" stop-color="#453579"/><stop offset=".55" stop-color="#1e1542"/><stop offset="1" stop-color="#0d0824"/></radialGradient></defs><circle r="33" fill="url(#g)" stroke="${LINE_COLORS[SKILLS[k.id].line]}" stroke-width="4"/><text y="3" font-size="35" text-anchor="middle" dominant-baseline="middle" font-family="'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif">${icon}</text></svg>`)}`;
    stepPics.set(key, pic);
  }
  return pic;
}
export const color = (k: Pick<Placed, 'id' | 'kind'>) => LINE_COLORS[typeOf(k)];

/**
 * Combos look like a molecule's bonds: from picture to picture, never over them. One line = one skill gets its Combo
 * (in that skill's colour), a double bond = both do. The bonds that draw a rune are golden.
 * `r`, `y`: how big a picture is, and how far from the middle of its hexagon.
 */
export function bondsHTML(board: Board, links: readonly Link[], runes: readonly Awake[], r: number, y: number): string {
  const golden = new Set(runes.flatMap((x) => x.rune.bonds.flatMap(([i, j]) => [`${x.hexes[i]}-${x.hexes[j]}`, `${x.hexes[j]}-${x.hexes[i]}`])));
  return links.map(({ from, to }) => {
    const [a, b] = [hexPos(from), hexPos(to)];
    const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [ux, uy] = [(b[0] - a[0]) / far, (b[1] - a[1]) / far];
    const o = links.some((l) => l.from === to && l.to === from) ? 3.6 : 0;
    const p = (f: number) => `${(a[0] + ux * f - uy * o).toFixed(1)} ${(a[1] + y + uy * f + ux * o).toFixed(1)}`;
    const d = `M${p(r + 1)}L${p(far - r - 1)}`;
    return `<g class="bond${golden.has(`${from}-${to}`) ? ' golden' : ''}" data-from="${from}"><path class="bond-b" d="${d}"/><path d="${d}" style="stroke:${color(board[from]!)}"/><path class="spark" d="${d}"/></g>`;
  }).join('');
}

const tipOf = (k: Placed) => `<div class="tt-h"><b>${esc(T.nameOf(k))}</b>${k.kind === 'skill' ? ` Lv${lvOf(k.v)}` : ''}</div><div class="hxb-tip">${factsHTML(k)}</div>`;

/** the galaxy behind the boards is drawn once, when the page has time */
let skyAsked = false;
function askSky() {
  if (skyAsked) return;
  skyAsked = true;
  setTimeout(() => void skyUrl().then((u) => u && document.documentElement.style.setProperty('--hx-sky', `url("${u}")`)), 300);
}
/** A skill works in a fight: its hexagon jumps, a wave leaves it and a spark runs along its Combo. */
export function fireCell(el: Element | null | undefined) {
  if (!el) return;
  const all = [el, el.closest('.hxb')?.querySelector(`.bond[data-from="${el.getAttribute('data-hex')}"]`)].filter((x): x is Element => !!x);
  for (const x of all) x.classList.remove('fire');
  el.getBoundingClientRect();
  for (const x of all) x.classList.add('fire');
}
/** where a hexagon starts from when its board comes in: near the middle, a part of a turn back, like the tree's burst */
const comeFrom = (x: number, y: number) => {
  const [c, s] = [Math.cos(-1.25) * 0.25, Math.sin(-1.25) * 0.25];
  return `--x:${(x * c - y * s - x).toFixed(0)}px;--y:${(x * s + y * c - y).toFixed(0)}px;--d:${Math.round(Math.hypot(x, y) * 1.7)}ms`;
};

/**
 * A finished build on its hexagons, as large as its place allows: only the part of the board it stands on is shown.
 * Point at a hexagon (or tap it) to read it. Skills carry data-i, their number in the fight's build.
 * `live`: in a battle, with a cooldown ring around each skill (--p, 0 to 1) instead of the level dots.
 * `full`: the whole board with its empty hexagons, as in the skill tree.
 * `ix`: a tap opens the full page of this build (inspectable() in features/guild/inspect.ts). `sel`: on that page, the
 * picked hexagon; each one is a button there.
 */
export function hexBoard(t: Pick<Team, 'board' | 'cursedToo'>, { live = false, full = false, ix, sel }: { live?: boolean; full?: boolean; ix?: string; sel?: number } = {}): string {
  const on = HEXES.map((_, i) => i).filter((i) => t.board[i]);
  if (!on.length) return '';
  const links = linksOf(t.board, t.cursedToo);
  const runes = runesOf(links);
  const inRune = new Set(runes.flatMap((x) => x.hexes));
  const shown = full ? HEXES.map((_, i) => i) : on;
  const [xs, ys] = [shown.map((i) => hexPos(i)[0]), shown.map((i) => hexPos(i)[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs) - HW / 2, Math.max(...xs) + HW / 2, Math.min(...ys) - HH / 2, Math.max(...ys) + HH / 2];
  const [r, y] = live ? [31, 0] : [27, -8];
  askSky();
  let n = 0;
  const cells = HEXES.map((_, i) => {
    const k = t.board[i];
    const [cx, cy] = hexPos(i);
    const at = `transform="translate(${cx} ${cy})"`;
    if (!k) return cx - HW / 2 < x0 || cx + HW / 2 > x1 || cy - HH / 2 < y0 || cy + HH / 2 > y1 ? '' : `<path class="none" ${at} d="${HEX_PATH}"/>`;
    const skill = k.kind === 'skill';
    const pic = skill
      ? `${links.some((l) => l.from === i) && !live ? `<circle class="lit" cy="${y}" r="42" fill="url(#hx-${typeOf(k)})"/>` : ''}<circle class="wave" cy="${y}" r="${r}"/><image href="${picOf(k)}" x="${-r}" y="${y - r}" width="${2 * r}" height="${2 * r}"/>${inRune.has(i) && !live ? `<circle class="rune" cy="${y}" r="${r + 4}"/>` : ''}${live ? `<circle class="ring0" r="${r + 2}"/><circle class="ring" r="${r + 2}" pathLength="100" transform="rotate(-90)"/>` : `<g class="pips">${[0, 1, 2].map((d) => `<circle cx="${(d - 1) * 8.5}" cy="29" r="3.2" class="${d < lvOf(k.v) ? 'on' : ''}"/>`).join('')}</g>`}`
      : `<text y="12">${passiveOf(k.id).icon}</text>`;
    return `<g class="cell${skill ? '' : ' passive'}${k.special ? ` ${k.special}` : ''}${links.some((l) => l.from === i) ? ' linked' : ''}${sel === i ? ' sel' : ''}" ${at} data-hex="${i}" ${skill ? `data-i="${n++}"` : ''} ${sel === undefined ? `data-ttxt="${esc(tipOf(k))}"` : `role="button" tabindex="0" aria-pressed="${sel === i}" aria-label="${esc(T.nameOf(k))}"`} style="--c:${color(k)};${comeFrom(cx, cy)}"><g class="in"><path d="${HEX_PATH}"/>${pic}</g></g>`;
  });
  const names = on.map((i) => T.nameOf(t.board[i]!)).join(', ');
  const beat = `--beat:${-Math.round(performance.now() % 1600)}ms`;
  const types = [...new Set(on.map((i) => typeOf(t.board[i]!)))];
  const glows = live ? '' : `<defs>${types.map((l) => `<radialGradient id="hx-${l}"><stop offset=".55" stop-color="${LINE_COLORS[l]}" stop-opacity=".85"/><stop offset=".75" stop-color="${LINE_COLORS[l]}" stop-opacity=".32"/><stop offset="1" stop-color="${LINE_COLORS[l]}" stop-opacity="0"/></radialGradient>`).join('')}</defs>`;
  const what = ix ? `data-ix="${ix}" role="button" tabindex="0" aria-label="${esc(L(`ดู build เต็ม: ${names}`, `Open the build: ${names}`))}"` : `role="${sel === undefined ? 'img' : 'group'}" aria-label="${esc(names)}"`;
  // another build is another element, so it comes in with its own motion when a page is only patched
  const id = `hx-${ix ?? 'full'}-${hashSeed(...t.board.map((k) => (k ? `${k.id}${k.v}` : '-')))}`;
  return `<div class="hxb${live ? ' live' : ''}${reducedMotion() ? ' still' : ''}" id="${id}" ${what} style="${beat}"><i class="sky" aria-hidden="true"></i><svg viewBox="${x0 - 3} ${y0 - 3} ${x1 - x0 + 6} ${y1 - y0 + 6}" aria-hidden="${sel === undefined}">${glows}${cells.join('')}<g class="bonds">${bondsHTML(t.board, links, runes, r + (live ? 4 : 0), y)}</g></svg></div>`;
}
/** under the board: how many Combos it has, and the runes they draw */
export function hexSums(t: Pick<Team, 'board' | 'cursedToo'>): string {
  const links = linksOf(t.board, t.cursedToo);
  return `<p class="hxb-s"><span>Combo <b>${links.length}</b></span>${runesOf(links).map(({ rune }) => `<span class="ru">${esc(L(`รูน${T.runeName(rune.id)}`, T.runeName(rune.id)))} <b>${esc(T.runeGain(rune))}</b></span>`).join('')}</p>`;
}
