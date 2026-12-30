// The showcase's spotlight: what to tap next is lit and everything else is dimmed; a tap elsewhere does nothing but say
// so (a "wrong" sound, and the light shakes). guild.ts knows what is next (`spot`), this shows and guards it.
import { fightSfx } from '../../art/audio';
import { reducedMotion } from '../../ui/calm';

/** `place`: a landmark of the map; `hot`: selectors on a page, the first one found is lit; `also`: allowed, not lit */
export interface Spot { key: string; place: string | null; hot: string[]; also: string }
interface Hooks {
  spot: () => Spot | null;
  /** a landmark on screen (CSS px) */
  rect: (place: string) => DOMRect | null;
  /** bring a landmark to the middle of the map */
  pan: (place: string) => void;
  /** a tap that was allowed */
  tapped: (action: string) => void;
}
let H: Hooks | null = null;
let now: Spot | null = null;
let lit: HTMLElement[] = [];
let askedAt = 0;
let shownKey = '';
let movedAt = 0;
let svg: SVGSVGElement | null = null;

const find = (s: Spot): HTMLElement[] => {
  for (const q of s.hot) {
    const l = [...document.querySelectorAll<HTMLElement>(q.split(',').map((x) => `#panel ${x.trim()}`).join())].filter((e) => e.getClientRects().length);
    if (l.length) return l;
  }
  return [];
};
function look() {
  askedAt = performance.now();
  now = H?.spot() ?? null;
  lit = now ? find(now) : [];
}
/** the next thing is known, so other taps are blocked. With nothing to tap (a wait) everything is free */
const strict = () => !!now && (!!now.place || lit.length > 0);

export function wrong() {
  fightSfx('wrong');
  if (reducedMotion()) return;
  for (const el of [svg?.querySelector('.spotl-r'), ...document.querySelectorAll('#panel .kn-goal')])
    el?.animate([{ transform: 'none' }, { transform: 'translateX(-9px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-5px)' }, { transform: 'none' }], { duration: 320 });
}
/** may this landmark be opened from the map? (false = it said "wrong") */
export function mayOpen(place: string): boolean {
  look();
  if (!now?.place || now.place === place) return true;
  wrong();
  return false;
}
/** may Escape or Back close the page? */
export function mayClose(): boolean {
  look();
  if (!strict() || now!.place || lit.some((e) => /^(gtBack|townClose)$/.test(e.dataset.a ?? ''))) return true;
  wrong();
  return false;
}

function guard(e: MouseEvent) {
  const t = e.target as Element;
  if (!H || !t.closest?.('#panel') || t.closest('.kn-talk, .gt-show, .toast, .tn-gear, .tn-zoom')) return;
  look();
  if (!now) return;
  const act = t.closest<HTMLElement>('[data-a]')?.dataset.a ?? '';
  if (!strict() || lit.some((x) => x.contains(t)) || (now.also && t.closest(now.also))) return H.tapped(act);
  e.preventDefault();
  e.stopImmediatePropagation();
  if (act || getComputedStyle(t).cursor === 'pointer') wrong();
}

const PAD = 8;
const box = (r: DOMRect, pad: number) => {
  const [x, y, w, h] = [r.x - pad, r.y - pad, r.width + 2 * pad, r.height + 2 * pad].map(Math.round);
  const q = Math.min(18, w / 2, h / 2);
  return `M${x + q} ${y}h${w - 2 * q}a${q} ${q} 0 0 1 ${q} ${q}v${h - 2 * q}a${q} ${q} 0 0 1 ${-q} ${q}h${2 * q - w}a${q} ${q} 0 0 1 ${-q} ${-q}v${2 * q - h}a${q} ${q} 0 0 1 ${q} ${-q}z`;
};
function draw() {
  requestAnimationFrame(draw);
  if (document.hidden) return;
  if (performance.now() - askedAt > 200) look();
  let rects: DOMRect[] = [];
  if (now?.place) {
    const r = H!.rect(now.place);
    if (r) rects = [r];
  } else rects = lit.map((e) => e.getBoundingClientRect());
  if (now && rects.length && shownKey !== now.key + now.hot.findIndex((q) => lit[0]?.matches(q))) {
    shownKey = now.key + now.hot.findIndex((q) => lit[0]?.matches(q));
    // out of sight (a small screen): bring it in
    const r = rects[0];
    if (now.place) {
      if (r.x < 20 || r.right > innerWidth - 20 || r.y < 90 || r.bottom > innerHeight - 130) H!.pan(now.place);
    } else if (r.y < 50 || r.bottom > innerHeight - 10 || r.x < 0 || r.right > innerWidth) lit[0].scrollIntoView({ block: 'center', inline: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  // something else lies over it (an egg opens): no light
  const r0 = rects[0];
  const top = r0 && !now?.place ? document.elementFromPoint(r0.x + r0.width / 2, r0.y + r0.height / 2) : null;
  const on = rects.length > 0 && !(top && !top.closest('#panel'));
  // another button of the page lies over it (one that sticks to the bottom of a list): scroll it out from under that one
  if (on && top && !lit[0].contains(top) && !top.closest('.kn-talk, .gt-show') && performance.now() - movedAt > 700) {
    movedAt = performance.now();
    lit[0].scrollIntoView({ block: 'center', behavior: 'auto' });
  }
  if (!on) {
    if (svg) svg.style.display = 'none';
    return;
  }
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'spotl');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<mask id="spotl-m"><rect width="100%" height="100%" fill="#fff"/><path fill="#000"/></mask><rect class="spotl-d" width="100%" height="100%" mask="url(#spotl-m)"/><path class="spotl-r"/>';
    document.body.append(svg);
  }
  svg.style.display = '';
  const rings = rects.map((r) => box(r, PAD)).join('');
  // clear as well: what may be tapped too, and Knight Mochi's words (the map's own card lies under an open page)
  const words = document.querySelector('#panel .gp') ? '#panel .gp .gp-hint, #panel .sc-next .kn-b' : '#panel .kn-goal .kn-b';
  const also = now!.also.split(', ').filter(Boolean).map((q) => `#panel .gp ${q}`);
  const clear = rings + [...document.querySelectorAll([words, ...also].join(', '))].map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => box(r, 3)).join('');
  const hole = svg.querySelector('mask path')!;
  const ring = svg.querySelector('.spotl-r')!;
  if (hole.getAttribute('d') !== clear) hole.setAttribute('d', clear);
  if (ring.getAttribute('d') !== rings) ring.setAttribute('d', rings);
}
/** once, when the server says this is the showcase */
export function startSpotlight(h: Hooks) {
  if (H) return;
  H = h;
  document.addEventListener('click', guard, true);
  requestAnimationFrame(draw);
}
