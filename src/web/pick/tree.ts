/**
 * The skill tree behind the pick screen: a small galaxy, and its camera. The hero is the sun in the centre, one arm of
 * coloured stars per type, every skill splitting into its 2 paths and 4 ends (the real skill data).
 *
 * Drawn on one canvas. As SVG it was ~450 elements whose classes and names changed each time the pointer crossed a
 * skill, which stopped the page for up to 0.2 s while the wheel was turned. Here a frame is a few hundred picture
 * copies, off-screen stars are skipped, and nothing is drawn while nothing moves.
 */
import { HEROES_BY_ID } from '../../sim/heroes';
import { SKILLS, SKILL_LIST, VARIANTS } from '../../sim/skills';
import { LINES, type Line } from '../../sim/types';
import { LINE_COLORS, lineIcon, skillIcon } from '../art/assets';
import { mockIcon } from './mockIcons';
import { FRIEND, PASSIVES, PICK_PASSIVES, TIER, packOf, has, typeOf, type PickRun, type Placed } from '../../sim/pick/run';
import { nameOf } from './pickText';

/** the radius of a skill's round icon, in units (1 unit = 1 px at zoom 1) */
export const ROOT_R = 34;
/** how far out the last steps of the skills stand */
export const TREE_R = 865;
/** how far out the tree goes, and the galaxy's dust around it */
const EDGE = 960;
const DUST = 1180;
const TAU = Math.PI * 2;
type Pt = readonly [number, number];
const at = (deg: number, r: number): Pt => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const BRANCH: (Line | 'none')[] = [...LINES, 'none'];

type Pic = HTMLCanvasElement;
interface Star {
  key: string;
  /** the skill or passive it belongs to */
  id: string;
  kind: 'n1' | 'n2' | 'n3' | 'np';
  x: number;
  y: number;
  r: number;
  color: string;
  label: string;
  icon: string;
  /** the trait that unlocks it (a passive of a higher tier or a pack) */
  lock: 'tier2' | 'tier3' | 'packBlood' | 'packStar' | null;
  on: boolean;
  next: boolean;
  named: boolean;
  /** how bright it is now (it fades towards what its state asks for), and its name */
  a: number;
  la: number;
}
interface Path {
  key: string;
  /** the skill it belongs to ('' = the way to it) */
  id: string;
  a: Pt;
  b: Pt;
  /** the bend, so the arms sweep like a galaxy's */
  c: Pt;
  color: string;
  w: number;
  on: boolean;
  next: boolean;
  named: boolean;
  alpha: number;
}

// ---------------- pictures, each drawn once ----------------
const canvas = (w: number, h = w): [Pic, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return [c, c.getContext('2d')!];
};
const rgba = (hex: string, a: number) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
const pics = new Map<string, Pic>();
const keep = (key: string, make: () => Pic) => {
  let p = pics.get(key);
  if (!p) pics.set(key, (p = make()));
  return p;
};
/** a soft round light */
const glow = (color: string) =>
  keep(`g${color}`, () => {
    const [c, g] = canvas(128);
    const l = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    l.addColorStop(0, rgba(color, 0.95));
    l.addColorStop(0.25, rgba(color, 0.42));
    l.addColorStop(0.6, rgba(color, 0.1));
    l.addColorStop(1, rgba(color, 0));
    g.fillStyle = l;
    g.fillRect(0, 0, 128, 128);
    return c;
  });
/** a star with four rays */
const sparkle = () =>
  keep('spark', () => {
    const [c, g] = canvas(64);
    g.drawImage(glow('#ffffff'), 14, 14, 36, 36);
    g.fillStyle = 'rgba(255, 255, 255, 0.9)';
    for (const [x, y] of [[32, 2], [2, 32]]) {
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(32, 32, 64 - x, 64 - y);
      g.quadraticCurveTo(x === 32 ? 34.5 : 32, x === 32 ? 32 : 34.5, x, y);
      g.fill();
    }
    return c;
  });
/** picture pixels per unit: close up on a phone, and for the whole tree */
const SHARP = 3;
const SMALL = 1.1;
/** half a planet's picture, its light around it included */
const halfOf = (r: number) => r * 1.9;
/** a little planet, drawn around 0,0: dark glass with a coloured rim, what stands on it, and its light */
function planet(g: CanvasRenderingContext2D, s: Star, img: HTMLImageElement | null) {
  const { r, color } = s;
  const [hex, size] = [s.kind === 'np', s.kind === 'n3' ? 17 : 22];
  const h = halfOf(r);
  g.globalAlpha = 0.45;
  g.drawImage(glow(color), -h, -h, 2 * h, 2 * h);
  g.globalAlpha = 1;
  g.beginPath();
  if (hex) for (let i = 0; i < 6; i++) g.lineTo(...at(i * 60, r));
  else g.arc(0, 0, r, 0, TAU);
  g.closePath();
  const f = g.createRadialGradient(-r * 0.35, -r * 0.45, r * 0.1, 0, 0, r);
  f.addColorStop(0, '#453579');
  f.addColorStop(0.55, '#1e1542');
  f.addColorStop(1, '#0d0824');
  g.fillStyle = f;
  g.fill();
  g.save();
  g.clip();
  g.globalAlpha = 0.5;
  g.drawImage(glow(color), -r * 1.3, r * 0.1, r * 2.6, r * 2.2); // the arm's light from below
  g.restore();
  if (img) g.drawImage(img, -r * 0.84, -r * 0.84, r * 1.68, r * 1.68);
  else {
    g.font = `${size}px Kanit, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff4e4';
    g.fillText(s.icon, 0, size * 0.07);
  }
  g.strokeStyle = color;
  g.lineWidth = r > 30 ? 3.5 : 2.5;
  g.lineJoin = 'round';
  g.stroke();
}
const LABEL_PX = 32;
const label = (text: string) =>
  keep(`t${text}`, () => {
    const font = `500 ${LABEL_PX}px Kanit, system-ui, sans-serif`;
    const [m, mg] = canvas(4);
    mg.font = font;
    const w = mg.measureText(text).width + 20;
    m.width = 0;
    const [c, g] = canvas(w, LABEL_PX * 1.7);
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(13, 8, 36, 0.85)';
    g.strokeText(text, c.width / 2, c.height / 2);
    g.fillStyle = '#fff4e4';
    g.fillText(text, c.width / 2, c.height / 2);
    return c;
  });

/** where a star's name is drawn, from the star's middle, at zoom k: an end's name beside it, the others' under it (a path's first step over it, where its twin is below) */
function nameBox(s: Star, k: number) {
  const pic = label(s.label);
  const z = Math.max(11.5, Math.min(24, 19 * k)) / LABEL_PX;
  const [w, h] = [pic.width * z, pic.height * z];
  if (s.kind === 'n3') return { x: s.r * k + 2, y: -h / 2, w, h };
  return { x: -w / 2, y: s.key.endsWith(':a') ? -s.r * k - h + 4 : s.r * k - 1, w, h };
}

/** the same stars every time (only a picture: nothing of the game reads it) */
function dice(seed: number) {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
/** the galaxy itself, one arm of light per type in its colour; it turns and grows with the tree */
function galaxy(arms: string[]): Pic {
  const size = 1200;
  const [c, g] = canvas(size);
  const rnd = dice(7);
  const bell = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  g.scale(size / (2 * DUST), size / (2 * DUST));
  g.translate(DUST, DUST);
  g.globalCompositeOperation = 'lighter';
  const step = 360 / arms.length;
  // the arms trail a little behind their skills, as if it all turned
  const lean = (r: number) => (r / DUST) * 16 - 8;
  arms.forEach((color, i) => {
    const cloud = glow(color);
    for (let n = 0; n < 34; n++) {
      const r = 120 + rnd() * 900;
      const [x, y] = at(i * step + lean(r) + bell() * step * 0.38, r);
      const s = 130 + rnd() * 230;
      g.globalAlpha = 0.05 + 0.1 * rnd() * (1 - r / 1300);
      g.drawImage(cloud, x - s, y - s, 2 * s, 2 * s);
    }
    for (let n = 0; n < 420; n++) {
      const r = 90 + rnd() ** 0.8 * 1040;
      const [x, y] = at(i * step + lean(r) + bell() * step * 0.55, r);
      const s = 0.7 + rnd() ** 4 * 3;
      g.globalAlpha = (0.25 + rnd() * 0.6) * (1 - (r / DUST) ** 4);
      g.fillStyle = rnd() < 0.45 ? '#ffffff' : color;
      g.beginPath();
      g.arc(x, y, s, 0, TAU);
      g.fill();
    }
  });
  g.globalAlpha = 1;
  for (const [r, color, a] of [[520, '#7a5cff', 0.35], [330, '#ff9fd0', 0.4], [230, '#ffd98a', 0.6], [120, '#fff6dc', 0.45]] as const) {
    g.globalAlpha = a;
    g.drawImage(glow(color), -r, -r, 2 * r, 2 * r);
  }
  // it fades out before the picture's edge
  g.globalCompositeOperation = 'destination-in';
  const l = g.createRadialGradient(0, 0, DUST * 0.72, 0, 0, DUST);
  l.addColorStop(0, '#000');
  l.addColorStop(1, 'transparent');
  g.globalAlpha = 1;
  g.fillStyle = l;
  g.fillRect(-DUST, -DUST, 2 * DUST, 2 * DUST);
  return c;
}
/** the galaxy as one picture for the small boards, made once: its address, for CSS */
let skyAt: Promise<string> | null = null;
export const skyUrl = () =>
  (skyAt ??= new Promise((ok) => {
    const [c, g] = canvas(640);
    g.drawImage(galaxy(LINES.map((l) => LINE_COLORS[l])), 0, 0, 640, 640);
    c.toBlob((b) => ok(b ? URL.createObjectURL(b) : ''), 'image/webp', 0.8);
  }));
const TILE = 512;
/** far stars, one tile that repeats */
const far = (seed: number, n: number, big: number) =>
  keep(`far${seed}`, () => {
    const [c, g] = canvas(TILE);
    const rnd = dice(seed);
    for (let i = 0; i < n; i++) {
      const s = 0.4 + rnd() ** 3 * big;
      g.globalAlpha = 0.25 + rnd() * 0.6;
      g.fillStyle = ['#ffffff', '#cfc6ff', '#ffe9c9', '#bfe6ff'][Math.floor(rnd() * 4)];
      g.beginPath();
      g.arc(4 + rnd() * (TILE - 8), 4 + rnd() * (TILE - 8), s, 0, TAU);
      g.fill();
    }
    return c;
  });

// ---------------- the tree ----------------
/** every step of the tree that a skill at this level has walked */
const treeKeys = (k: Pick<Placed, 'id' | 'kind' | 'v'>): string[] =>
  k.kind === 'passive' ? [`p:${k.id}:`] : [`t:${SKILLS[k.id].line}`, ...VARIANTS.filter((v) => k.v.startsWith(v)).map((v) => `s:${k.id}:${v}`)];

export interface Camera { x: number; y: number; k: number; rot: number }
/** rest: dim, behind the cards · free: the tree is switched on · focus: one skill's paths lie over it · off: the market covers it */
export type Mode = 'rest' | 'free' | 'focus' | 'off';
const MIN = 0.3;
const MAX = 2.4;
const ease = (t: number) => 1 - (1 - t) ** 3;
/** the same, a little too far and back */
const spring = (t: number) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
/** a burst: how long one star takes, how much later one that stands further out starts (ms per unit), how far the tree is wound up (radians) */
const BURST = { ms: 480, late: 0.38, wind: 1.25, streaks: 750 };

export class SkillTree {
  /** where each skill / passive sits: its direction from the hero (0 = up, clockwise) and how far out */
  private place = new Map<string, { deg: number; r: number }>();
  placeOf(id: string) {
    return this.place.get(id);
  }
  /** only its space, no tree: the background of the inspect page ('still' = nothing twinkles, for a weak device) */
  space: false | 'live' | 'still' = false;
  private el: Pic;
  private g: CanvasRenderingContext2D;
  private stars: Star[] = [];
  private paths: Path[] = [];
  private hubs: { x: number; y: number; color: string; src: string }[] = [];
  private hero = '';
  private face = '';
  /** the hero's own traits (0-3): its aura grows with them */
  private level = 0;
  private sky: Pic | null = null;
  private mode: Mode = 'rest';
  /** an upright phone behind the cards: no names, a bit dimmer (the cards lie over the lit skill) */
  private quiet = false;
  /** where the camera is, where it glides to, and the wheel's zoom still to come */
  private now: Camera = { x: 0, y: 0, k: 0.5, rot: 0 };
  private fly: { from: Camera; to: Camera; t0: number; ms: number } | null = null;
  /** the tree unwinds out of the hero: when it began, and which way the stars rush past */
  private burstAt: { t0: number; way: 'out' | 'up' } | null = null;
  private pull: { k: number; x: number; y: number } | null = null;
  private raf = 0;
  private last = 0;
  private drawn = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private still = matchMedia('(prefers-reduced-motion: reduce)');
  private imgs = new Map<string, HTMLImageElement>();

  constructor(box: HTMLElement) {
    this.el = document.createElement('canvas');
    box.append(this.el);
    this.g = this.el.getContext('2d')!;
    // names drawn before the font arrived are drawn again
    document.fonts?.addEventListener('loadingdone', () => {
      for (const k of [...pics.keys()]) if (k[0] === 't') pics.delete(k);
      this.wake();
    });
  }
  private img(src: string): HTMLImageElement | null {
    let i = this.imgs.get(src);
    if (!i) {
      i = new Image();
      i.onload = () => this.wake();
      i.src = src;
      this.imgs.set(src, i);
    }
    return i.complete && i.naturalWidth ? i : null;
  }

  clear() {
    this.hero = '';
    this.stars = [];
    this.paths = [];
    this.hubs = [];
    this.wake();
  }
  /** `face` = a picture of the hero's head, in the costume it wears */
  build(hero: string, face: string) {
    this.clear();
    this.hero = hero;
    this.face = face;
    this.cells.clear();
    this.pen = { x: 0, y: 0, h: 0 };
    this.sheet.getContext('2d')!.clearRect(0, 0, this.sheet.width, this.sheet.height);
    const own = HEROES_BY_ID[hero].line;
    // the hero's own type points up, its friend type sits beside it
    const order = [own, ...BRANCH.filter((l) => l !== own && l !== FRIEND[own]), FRIEND[own]];
    const step = 360 / order.length;
    this.place.clear();
    const edge = (a: Pt, b: Pt, w: number, key: string, color: string, id = '', bend = 0.07) =>
      this.paths.push({ key, id, a, b, c: [(a[0] + b[0]) / 2 + (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 - (b[0] - a[0]) * bend], color, w, on: false, next: false, named: false, alpha: 0 });
    const star = (o: Pick<Star, 'key' | 'id' | 'kind' | 'r' | 'color' | 'label' | 'icon'>, [x, y]: Pt, lock: Star['lock'] = null) =>
      this.stars.push({ ...o, x, y, lock, on: false, next: false, named: false, a: 0, la: 0 });
    order.forEach((l, i) => {
      const mid = i * step;
      const color = LINE_COLORS[l];
      const hub = at(mid, 210);
      edge([0, 0], hub, 5, `t:${l}`, color);
      this.hubs.push({ x: hub[0], y: hub[1], color, src: lineIcon(l) });
      const skills = SKILL_LIST.filter((d) => d.line === l && (!d.hero || d.hero === hero));
      const sector = (step * 0.94) / skills.length;
      skills.forEach((d, j) => {
        const a = mid + (j - (skills.length - 1) / 2) * sector;
        // every second skill sits further out, so the names have room
        const r = 400 + (j % 2) * 105;
        this.place.set(d.id, { deg: a, r });
        const root = at(a, r);
        edge(hub, root, 3, `s:${d.id}:`, color);
        (['a', 'b'] as const).forEach((p, pi) => {
          const pa = a + (pi ? 1 : -1) * (sector / 4);
          const mids = at(pa, 665);
          edge(root, mids, 2.5, `s:${d.id}:${p}`, color, d.id, pi ? -0.05 : 0.05);
          star({ key: `s:${d.id}:${p}`, id: d.id, kind: 'n2', r: 20, color, label: nameOf({ id: d.id, kind: 'skill', v: p }), icon: mockIcon(d.id, p) }, mids);
          ([1, 2] as const).forEach((e, ei) => {
            // the second end sits further out, so both pictures have room
            const end = at(pa + (ei ? 1 : -1) * (sector / 8), 795 + ei * 42);
            const v = `${p}${e}` as const;
            edge(mids, end, 2, `s:${d.id}:${v}`, color, d.id, ei ? -0.05 : 0.05);
            star({ key: `s:${d.id}:${v}`, id: d.id, kind: 'n3', r: 16, color, label: nameOf({ id: d.id, kind: 'skill', v }), icon: mockIcon(d.id, v) }, end);
          });
        });
        star({ key: `s:${d.id}:`, id: d.id, kind: 'n1', r: ROOT_R, color, label: d.name, icon: skillIcon(d.id) }, root);
      });
      const passives = [...PASSIVES, ...PICK_PASSIVES].filter((p) => typeOf({ id: p.id, kind: 'passive' }) === l);
      passives.forEach((p, j) => {
        const a = mid + (j - (passives.length - 1) / 2) * (step / Math.max(3, passives.length));
        const r = 895 + (j % 2) * 48;
        this.place.set(p.id, { deg: a, r });
        const lock = packOf(p.id) ?? (TIER[p.id] === 1 ? null : (`tier${TIER[p.id]}` as 'tier2' | 'tier3'));
        star({ key: `p:${p.id}:`, id: p.id, kind: 'np', r: 24, color, label: nameOf({ id: p.id, kind: 'passive', v: '' }), icon: p.icon }, at(a, r), lock);
      });
    });
    const arms = order.map((l) => LINE_COLORS[l]);
    this.sky = keep(`sky${arms.join()}`, () => galaxy(arms));
    // the big ones on top
    const rank = { n3: 0, n2: 1, np: 2, n1: 3 };
    this.stars.sort((a, b) => rank[a.kind] - rank[b.kind]);
    clearTimeout(this.warming);
    if (this.space) return;
    this.img(face);
    this.warming = window.setTimeout(this.warm, 400);
  }
  private warming = 0;
  /** draw the planets a few at a time while the player reads the cards, so the first look at the tree does not wait for all of them */
  private warm = () => {
    let n = 5;
    for (const s of this.stars) if (n && !this.cells.has(s.key) && this.cell(s)) n--;
    if (!n) this.warming = window.setTimeout(this.warm, 40);
  };

  /** light what the board owns; `look` = where the looked-at skill can go next; `named` = the skill whose steps show names */
  light(s: Pick<PickRun, 'hero' | 'board' | 'uniques' | 'traits'>, look: Pick<Placed, 'id' | 'kind' | 'v'>[] = [], named = '') {
    const on = new Set(s.board.filter((k) => !!k).flatMap((k) => treeKeys(k!)));
    const next = new Set(look.flatMap(treeKeys));
    this.level = s.uniques;
    on.add(`t:${HEROES_BY_ID[s.hero].line}`);
    for (const e of [...this.stars, ...this.paths]) {
      e.on = on.has(e.key);
      e.next = !e.on && next.has(e.key);
      e.named = !!named && e.id === named;
    }
    this.open = new Set((['tier2', 'tier3', 'packBlood', 'packStar'] as const).filter((t) => has(s as PickRun, t)));
    this.wake();
  }
  private open = new Set<string>();
  setMode(mode: Mode, quiet: boolean) {
    this.mode = mode;
    this.quiet = quiet;
    this.wake();
  }

  // ---------------- camera ----------------
  /** where the camera is, or is on its way to */
  get cam(): Camera {
    return { ...(this.fly?.to ?? this.now) };
  }
  private go2(c: Camera, smooth: boolean) {
    this.pull = null;
    this.fly = smooth && !this.still.matches && this.drawn ? { from: { ...this.now }, to: c, t0: performance.now(), ms: this.space ? 1100 : 550 } : null;
    if (!this.fly) this.now = c;
    this.wake();
  }
  /** put skill `id` (null = the hero) at a screen point, its branch growing to the right or down (null = as drawn) */
  look(id: string | null, sx: number, sy: number, k: number, grow: 'right' | 'down' | null, smooth = true) {
    const p = id ? this.place.get(id) : null;
    const from = this.cam.rot;
    let rot = p && grow ? (grow === 'right' ? 90 : 180) - p.deg : 0;
    // the short way round
    rot = from + ((((rot - from) % 360) + 540) % 360) - 180;
    const [px, py] = p ? at(p.deg + rot, p.r * k) : [0, 0];
    this.go2({ x: sx - px, y: sy - py, k, rot }, smooth);
  }
  /**
   * Show skill `id` with every step and name of it inside a screen box, as large as fits (at most `max`). Branches are not
   * equally wide, so one zoom for all of them left some steps outside.
   */
  fit(id: string, box: { x: number; y: number; w: number; h: number }, max: number, grow: 'right' | 'down' | null, smooth = true) {
    const p = this.place.get(id);
    if (!p) return;
    const rot = grow ? (grow === 'right' ? 90 : 180) - p.deg : 0;
    const a = (rot * Math.PI) / 180;
    const [px, py] = at(p.deg + rot, p.r);
    const mine = this.stars.filter((s) => s.id === id).map((s) => ({ s, x: s.x * Math.cos(a) - s.y * Math.sin(a) - px, y: s.x * Math.sin(a) + s.y * Math.cos(a) - py }));
    /** what it covers around the skill, at zoom k: left, top, right, bottom */
    const reach = (k: number) => {
      const e = [0, 0, 0, 0];
      for (const { s, x, y } of mine) {
        const [r, n] = [(s.r + 4) * k, nameBox(s, k)];
        const [l, t] = [Math.min(-r, n.x), Math.min(-r, n.y)];
        e[0] = Math.min(e[0], x * k + l);
        e[1] = Math.min(e[1], y * k + t);
        e[2] = Math.max(e[2], x * k + Math.max(r, n.x + n.w));
        e[3] = Math.max(e[3], y * k + Math.max(r, n.y + n.h));
      }
      return e;
    };
    let k = max;
    let e = reach(k);
    while (k > MIN && (e[2] - e[0] > box.w || e[3] - e[1] > box.h)) e = reach((k = Math.max(MIN, k - 0.03)));
    // growing right it starts at the box's left edge, else it stands in the middle
    const sx = grow === 'right' ? box.x - e[0] : box.x + (box.w - e[0] - e[2]) / 2;
    this.look(id, sx, box.y + (box.h - e[1] - e[3]) / 2, k, grow, smooth);
  }
  /** the view changes: the tree grows out of the hero in a spiral, the camera turning with it. `out` = into the tree, `up` = out of the town */
  burst(way: 'out' | 'up') {
    if (this.still.matches || !this.hero) return;
    const t0 = 0; // set by the first frame: drawing the new page takes a moment, and that would eat the start
    const to = this.cam;
    this.burstAt = { t0, way };
    this.fly = { from: way === 'up' ? { ...to, rot: to.rot - 35 } : { ...this.now }, to, t0, ms: 900 };
    if (way === 'up') this.now = { ...this.fly.from };
    this.wake();
  }
  /** how far a point of the tree has unwound: its place now (all of it once the burst is over) */
  private grown(t: number, x: number, y: number): readonly [number, number, number] {
    if (!this.burstAt) return [x, y, 1];
    const p = Math.max(0, Math.min(1, (t - this.burstAt.t0 - Math.hypot(x, y) * BURST.late) / BURST.ms));
    if (p === 1) return [x, y, 1];
    const [far, a] = [spring(p), -(1 - ease(p)) * BURST.wind];
    const [c, s] = [Math.cos(a) * far, Math.sin(a) * far];
    return [x * c - y * s, x * s + y * c, p];
  }
  /** stars rushing past: from the middle outwards, or downwards as you rise */
  private streaks(t: number) {
    const { g, w, h } = this;
    const p = this.burstAt ? (t - this.burstAt.t0) / BURST.streaks : 1;
    if (p <= 0 || p >= 1) return;
    const up = this.burstAt!.way === 'up';
    const rnd = dice(23);
    const size = Math.hypot(w, h);
    const fast = Math.sin(p * Math.PI);
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      const [q, d, v] = [rnd(), rnd(), 0.5 + rnd()];
      const long = fast * v * (up ? h * 0.2 : size * 0.13);
      let [x, y, dx, dy] = [q * w, ((d + ease(p) * v * 1.1) % 1.2) * h - h * 0.1, 0, 1];
      if (!up) {
        const a = q * TAU;
        [dx, dy] = [Math.cos(a), Math.sin(a)];
        const far = (0.08 + ((d + ease(p) * v * 0.7) % 1) * 0.6) * size;
        [x, y] = [this.now.x + dx * far, this.now.y + dy * far];
      }
      g.globalAlpha = fast * (0.2 + 0.5 * d);
      g.strokeStyle = i % 3 ? '#e9ddff' : '#ffe3a3';
      g.lineWidth = 0.8 + v;
      g.beginPath();
      g.moveTo(x - dx * long, y - dy * long);
      g.lineTo(x, y);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }
  /** back to a view the player had */
  go(c: Camera) {
    this.go2({ ...c }, true);
  }
  /** the tree never leaves the screen: its rim stays in the middle part of it */
  private hold() {
    const c = this.now;
    const far = EDGE * c.k;
    c.x = Math.max(this.w * 0.5 - far, Math.min(this.w * 0.5 + far, c.x));
    c.y = Math.max(this.h * 0.5 - far, Math.min(this.h * 0.5 + far, c.y));
  }
  /** the player takes the camera: it stops gliding where it is */
  grab() {
    this.fly = null;
    this.pull = null;
  }
  pan(dx: number, dy: number) {
    this.grab();
    this.now.x += dx;
    this.now.y += dy;
    this.hold();
    this.wake();
  }
  private scale(k: number, sx: number, sy: number) {
    const c = this.now;
    const r = k / c.k;
    c.x = sx - (sx - c.x) * r;
    c.y = sy - (sy - c.y) * r;
    c.k = k;
    this.hold();
  }
  /** zoom around a screen point: at once (two fingers), or gliding there (wheel, buttons), where more turns add up */
  zoom(f: number, sx: number, sy: number, smooth = false) {
    this.fly = null;
    const k = Math.max(MIN, Math.min(MAX, (this.pull?.k ?? this.now.k) * f));
    if (smooth && !this.still.matches) this.pull = { k, x: sx, y: sy };
    else {
      this.pull = null;
      this.scale(k, sx, sy);
    }
    this.wake();
  }
  /** a wheel zoom is still gliding */
  get zooming() {
    return !!this.pull;
  }

  // ---------------- what is where ----------------
  private put(x: number, y: number): Pt {
    const { x: ox, y: oy, k, rot } = this.now;
    const a = (rot * Math.PI) / 180;
    const [c, s] = [Math.cos(a) * k, Math.sin(a) * k];
    return [ox + x * c - y * s, oy + x * s + y * c];
  }
  /** the star at a screen point; `slack` = how far beside it still counts, in px */
  hit(x: number, y: number, slack = 4): Star | null {
    let best: Star | null = null;
    let near = 1e9;
    for (const s of this.stars) {
      const [px, py] = this.put(s.x, s.y);
      const d = Math.hypot(px - x, py - y) - s.r * this.now.k;
      if (d < slack && d < near) [best, near] = [s, d];
    }
    return best;
  }
  spot(s: Pick<Star, 'x' | 'y' | 'r'>): { x: number; y: number; r: number } {
    const [x, y] = this.put(s.x, s.y);
    return { x, y, r: s.r * this.now.k };
  }
  /** every star's place on the screen (browser tests) */
  spots() {
    return this.stars.map((s) => ({ key: s.key, id: s.id, kind: s.kind, ...this.spot(s) }));
  }

  // ---------------- frames ----------------
  /** something changed: draw until it is calm again */
  wake() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }
  private frame = (t: number) => {
    this.raf = 0;
    const dt = Math.min(50, t - this.last || 16);
    this.last = t;
    if (this.mode === 'off' && this.drawn) return; // the market's own picture covers it; the next mode wakes it
    const box = this.el.parentElement!;
    const [w, h] = [box.clientWidth, box.clientHeight];
    if (!w || !h) return; // the screen is hidden; showing it wakes the tree
    const dpr = Math.min(this.space ? 1.5 : 2, devicePixelRatio || 1); // soft light needs no more
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      [this.w, this.h, this.dpr] = [w, h, dpr];
      this.el.width = Math.round(w * dpr);
      this.el.height = Math.round(h * dpr);
    }
    let busy = false;
    if (this.burstAt) {
      busy = true;
      if (!this.burstAt.t0) {
        this.burstAt.t0 = t;
        if (this.fly) this.fly.t0 = t;
      }
      if (t - this.burstAt.t0 > BURST.ms + EDGE * BURST.late) this.burstAt = null;
    }
    if (this.fly) {
      const { from, to, t0, ms } = this.fly;
      const p = Math.max(0, Math.min(1, (t - t0) / ms));
      const e = ease(p);
      for (const q of ['x', 'y', 'k', 'rot'] as const) this.now[q] = from[q] + (to[q] - from[q]) * e;
      if (p === 1) {
        this.now = { ...to }; // exactly there, not a rounding away
        this.fly = null;
      }
      busy = true;
    }
    if (this.pull) {
      const { k, x, y } = this.pull;
      const left = Math.log(k / this.now.k);
      if (Math.abs(left) < 0.002) {
        this.scale(k, x, y);
        this.pull = null;
      } else this.scale(this.now.k * Math.exp(left * (1 - Math.exp(-dt / 70))), x, y);
      busy = true;
    }
    const free = (this.space ? this.space === 'live' : this.mode === 'free') && !this.still.matches;
    // it lives (twinkling, light running along the paths) only while it is switched on, at half the frames when nothing moves
    if (!busy && free && !this.fading && t - this.drawn < 30) return this.wake();
    this.drawn = t;
    this.fading = this.draw(t, this.still.matches ? 1 : 1 - Math.exp(-dt / 90));
    if (busy || free || this.fading) this.wake();
  };
  private fading = false;

  /** `f` = how much of a fade happens in this frame. True while something still fades */
  private draw(t: number, f: number): boolean {
    const { g, w, h, dpr, now } = this;
    const free = this.mode === 'free';
    const live = (this.space ? this.space === 'live' : free) && !this.still.matches;
    const full = this.mode !== 'rest';
    let fading = false;
    this.budget = this.pull || this.fly ? 0 : 2; // sharp pictures and new names wait until the camera is calm
    this.more = false;
    const fade = (from: number, to: number) => {
      const v = from + (to - from) * f;
      if (Math.abs(to - v) < 0.01) return to;
      fading = true;
      return v;
    };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    if (!this.hero) return false;
    this.air = fade(this.air, free ? 1 : full ? 0.7 : 0.5);
    // far stars move less than the tree, so it has depth
    for (const [pic, part] of [[far(3, 150, 0.9), 0.06], [far(11, 46, 1.7), 0.16]] as const) {
      g.globalAlpha = this.air * 0.9;
      const ox = (((now.x * part) % TILE) + TILE) % TILE;
      const oy = (((now.y * part) % TILE) + TILE) % TILE;
      for (let x = ox - TILE; x < w; x += TILE) for (let y = oy - TILE; y < h; y += TILE) g.drawImage(pic, x, y);
    }
    g.save();
    g.translate(now.x, now.y);
    g.rotate((now.rot * Math.PI) / 180 + (live ? Math.sin(t / 9000) * 0.02 : 0));
    g.scale(now.k, now.k);
    // close up its light would wash the names out
    const near = Math.max(0, Math.min(1, (now.k - 0.7) / 1.1));
    g.globalAlpha = this.air * (full ? 0.95 : 0.75) * (1 - 0.62 * near);
    if (this.sky) g.drawImage(this.sky, -DUST, -DUST, 2 * DUST, 2 * DUST);
    g.restore();
    if (live) {
      // a few near stars twinkle
      g.globalCompositeOperation = 'lighter';
      const rnd = dice(5);
      for (let i = 0; i < 26; i++) {
        const [bx, by, sp, sz] = [rnd(), rnd(), rnd(), rnd()];
        const x = (((bx * w * 1.2 + now.x * 0.22) % (w * 1.2)) + w * 1.2) % (w * 1.2) - w * 0.1;
        const y = (((by * h * 1.2 + now.y * 0.22) % (h * 1.2)) + h * 1.2) % (h * 1.2) - h * 0.1;
        g.globalAlpha = 0.15 + 0.6 * Math.max(0, Math.sin(t / (700 + sp * 900) + sp * 40));
        const s = 8 + sz * 14;
        g.drawImage(sparkle(), x - s / 2, y - s / 2, s, s);
      }
      // now and then one falls
      const c = (t % 7000) / 900;
      if (c < 1) {
        const q = dice(Math.floor(t / 7000));
        const [x, y] = [q() * w * 0.8 + c * 340, q() * h * 0.45 + c * 150];
        const l = g.createLinearGradient(x - 110, y - 48, x, y);
        l.addColorStop(0, 'rgba(255, 255, 255, 0)');
        l.addColorStop(1, 'rgba(255, 246, 220, 0.9)');
        g.globalAlpha = Math.sin(c * Math.PI);
        g.strokeStyle = l;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x - 110, y - 48);
        g.lineTo(x, y);
        g.stroke();
      }
    }

    this.streaks(t);
    if (this.space) return fading;

    // ---- the paths
    const focus = this.mode === 'focus';
    const off = (x: number, y: number, r: number) => x < -r || y < -r || x > w + r || y > h + r;
    g.lineCap = 'round';
    for (const e of this.paths) {
      const want = focus && e.named ? 0 : e.named ? (e.on || e.next ? 1 : this.quiet ? 0.45 : 0.6) : e.on ? (free ? 1 : 0.45) : free ? 0.42 : this.burstAt ? 0.35 : 0.07;
      e.alpha = fade(e.alpha, want);
      if (e.alpha < 0.02) continue;
      const [gax, gay] = this.grown(t, ...e.a);
      const [gbx, gby, out] = this.grown(t, ...e.b);
      if (out === 0) continue;
      const [ax, ay] = this.put(gax, gay);
      const [bx, by] = this.put(gbx, gby);
      if ((ax < 0 && bx < 0) || (ay < 0 && by < 0) || (ax > w && bx > w) || (ay > h && by > h)) continue;
      const [gcx, gcy] = this.grown(t, ...e.c);
      const [cx, cy] = this.put(gcx, gcy);
      const lit = e.on || e.next || e.named;
      g.beginPath();
      g.moveTo(ax, ay);
      g.quadraticCurveTo(cx, cy, bx, by);
      g.strokeStyle = e.color;
      const lw = Math.max(0.8, e.w * now.k * (e.on ? 1.9 : e.next ? 1.7 : 1));
      if (lit) {
        g.globalCompositeOperation = 'lighter';
        for (const [more, a] of [[5, 0.2], [12, 0.1], [22, 0.05]]) {
          g.globalAlpha = e.alpha * a;
          g.lineWidth = lw + more * Math.min(1, now.k + 0.3);
          g.stroke();
        }
      }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = e.alpha;
      g.lineWidth = lw;
      if (e.next) g.setLineDash([12 * now.k, 9 * now.k]);
      g.stroke();
      if (e.next) g.setLineDash([]);
      if (live && (lit || e.key[0] === 't')) {
        // light runs out from the sun
        const p = (t / 1500 + (e.a[0] * 7 + e.b[1] * 3) / 1000 + 100) % 1;
        const q = 1 - p;
        const s = Math.max(5, (e.on ? 15 : 10) * Math.min(1.1, now.k));
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = Math.sin(p * Math.PI) * 0.9;
        g.drawImage(glow('#ffffff'), q * q * ax + 2 * q * p * cx + p * p * bx - s, q * q * ay + 2 * q * p * cy + p * p * by - s, 2 * s, 2 * s);
      }
    }
    g.globalCompositeOperation = 'source-over';

    // ---- the arms' own signs, and the sun
    this.hubA = fade(this.hubA, free ? 1 : 0.14);
    this.coreA = fade(this.coreA, free ? 1 : 0.3);
    const light = (color: string, x: number, y: number, r: number, a: number) => {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = a;
      g.drawImage(glow(color), x - r, y - r, 2 * r, 2 * r);
      g.globalCompositeOperation = 'source-over';
    };
    for (const u of this.hubs) {
      const [ux, uy, out] = this.grown(t, u.x, u.y);
      if (out === 0) continue;
      const [x, y] = this.put(ux, uy);
      const r = 36 * now.k * Math.min(1, spring(out));
      if (off(x, y, r * 2.5)) continue;
      light(u.color, x, y, r * 2.4, this.hubA * 0.6);
      const i = this.img(u.src);
      g.globalAlpha = this.hubA;
      if (i) g.drawImage(i, x - r, y - r, 2 * r, 2 * r);
    }
    {
      const [x, y] = [now.x, now.y];
      const r = 82 * now.k;
      if (!off(x, y, r * 4)) {
        const beat = live ? 1 + Math.sin(t / 900) * 0.05 : 1;
        const [lv, own] = [this.level, LINE_COLORS[HEROES_BY_ID[this.hero].line]];
        light(lv >= 3 ? '#ffd05e' : own, x, y, r * (2.4 + lv * 0.45) * beat, this.coreA * (0.35 + lv * 0.18));
        light('#fff6dc', x, y, r * 1.6, this.coreA * 0.4);
        if (lv >= 3) {
          // the Ultimate is open: rays turn behind the head
          g.fillStyle = '#ffe3a3';
          g.globalAlpha = this.coreA * 0.4;
          for (let n = 0; n < 12; n++) {
            const a = (n * TAU) / 12 + (live ? t / 5200 : 0);
            const far = r * (n % 2 ? 1.75 : 2.05) * beat;
            g.beginPath();
            g.moveTo(x + Math.cos(a - 0.09) * r, y + Math.sin(a - 0.09) * r);
            g.lineTo(x + Math.cos(a) * far, y + Math.sin(a) * far);
            g.lineTo(x + Math.cos(a + 0.09) * r, y + Math.sin(a + 0.09) * r);
            g.fill();
          }
        }
        // the head on a dark disc
        g.globalAlpha = this.coreA;
        g.fillStyle = '#1e1542';
        g.beginPath();
        g.arc(x, y, r, 0, TAU);
        g.fill();
        const i = this.img(this.face);
        const [z, up] = [r * 1.06, live ? Math.sin(t / 900) * r * 0.025 : 0];
        if (i) g.drawImage(i, x - z, y - z - r * 0.08 + up, 2 * z, 2 * z);
        // the ring's three parts are the hero's three own traits; a second ring from the second one on
        for (const [q, turn, wide] of [[1.06, t / 5200, 7], [1.3, -t / 4200, 3]] as const) {
          if (q > 1.1 && lv < 2) continue;
          const from = (live ? turn : 0) - TAU / 4;
          for (let n = 0; n < 3; n++) {
            const on = q > 1.1 || n < lv;
            g.strokeStyle = !on ? '#6a5d9c' : lv >= 3 ? '#ffd05e' : own;
            g.lineWidth = Math.max(1, wide * now.k);
            g.beginPath();
            g.arc(x, y, r * q, from + (n * TAU) / 3 + 0.12, from + ((n + 1) * TAU) / 3 - 0.12);
            g.stroke();
          }
        }
      }
    }

    // ---- the skills
    for (const s of this.stars) {
      const locked = !!s.lock && !this.open.has(s.lock);
      const lit = s.on || s.next || s.named;
      const want = focus && s.named ? 0 : s.named ? (s.on || s.next ? 1 : this.quiet ? 0.5 : 0.92) : s.on ? (free ? 1 : 0.45) : free ? (locked ? 0.38 : 0.92) : this.burstAt ? 0.7 : 0.1;
      s.a = fade(s.a, want);
      const shows = s.named ? !this.quiet : free && (s.kind === 'n1' || (s.kind === 'np' ? !locked || now.k > 0.75 : now.k > (s.kind === 'n2' ? 0.95 : 1.3)));
      s.la = fade(s.la, shows && !(focus && s.named) ? 1 : 0);
      if (s.a < 0.02) continue;
      const [sx, sy, out] = this.grown(t, s.x, s.y);
      if (out === 0) continue;
      const [x, y] = this.put(sx, sy);
      const grow = out < 1 ? Math.max(0.05, spring(out)) : 1;
      const r = s.r * now.k * grow;
      if (off(x, y, r * 3 + 60)) continue;
      const pulse = live && s.on ? 1 + Math.sin(t / 420 + s.x) * 0.12 : 1;
      if (lit) light(s.on ? '#ffe9b0' : s.color, x, y, r * 2.7 * pulse, s.a * 0.8);
      g.globalAlpha = s.a;
      const half = halfOf(s.r) * now.k * grow * (s.named && !focus ? 1.06 : 1);
      const big = now.k * dpr > SMALL * 1.15 ? this.close(s) : null;
      if (big) g.drawImage(big, x - half, y - half, 2 * half, 2 * half);
      else {
        const c = this.cell(s); // null = its picture still loads, and wakes the tree when it is there
        if (c) g.drawImage(this.sheet, c.x, c.y, c.w, c.w, x - half, y - half, 2 * half, 2 * half);
      }
      if (s.on) {
        g.strokeStyle = '#ffe3a3';
        g.lineWidth = Math.max(1.2, 2.5 * now.k);
        g.beginPath();
        g.arc(x, y, r + 5 * now.k, 0, TAU);
        g.stroke();
      }
    }
    // ---- the names, over everything
    // (they wait for the burst to end)
    for (const s of this.burstAt ? [] : this.stars) {
      if (s.la < 0.02 || s.a < 0.02) continue;
      const [x, y] = this.put(s.x, s.y);
      if (off(x, y, 160)) continue;
      if (!pics.has(`t${s.label}`) && this.budget-- <= 0) {
        this.more = true;
        continue;
      }
      const pic = label(s.label);
      const n = nameBox(s, now.k);
      g.globalAlpha = s.la * Math.min(1, s.a * 1.1);
      g.drawImage(pic, x + n.x, y + n.y, n.w, n.h);
    }
    return fading || this.more;
  }
  private air = 0;
  private hubA = 0;
  private coreA = 0;
  /** new pictures this frame may still draw: a burst of them (zooming in shows 60 names at once) would stop the page */
  private budget = 0;
  /** the whole tree's planets on one sheet: copying from one picture is much faster than from hundreds */
  private sheet: Pic = canvas(2048, 1536)[0];
  private cells = new Map<string, { x: number; y: number; w: number }>();
  private pen = { x: 0, y: 0, h: 0 };
  private image(s: Star) {
    return s.kind === 'n1' ? this.img(s.icon) : null;
  }
  private cell(s: Star) {
    const old = this.cells.get(s.key);
    if (old) return old;
    const img = this.image(s);
    if (s.kind === 'n1' && !img) return null;
    const w = Math.ceil(halfOf(s.r) * 2 * SMALL);
    const pen = this.pen;
    if (pen.x + w > this.sheet.width) this.pen = { x: 0, y: pen.y + pen.h + 2, h: 0 };
    const c = { x: this.pen.x, y: this.pen.y, w };
    this.pen.x += w + 2;
    this.pen.h = Math.max(this.pen.h, w);
    const g = this.sheet.getContext('2d')!;
    g.save();
    g.translate(c.x + w / 2, c.y + w / 2);
    g.scale(SMALL, SMALL);
    planet(g, s, img);
    g.restore();
    this.cells.set(s.key, c);
    return c;
  }
  /** one planet sharp enough for a close look (until it is drawn, the small one stands in) */
  private close(s: Star): Pic | null {
    const key = `p${s.kind}${s.color}${s.icon}`;
    const img = this.image(s);
    if (pics.has(key)) return pics.get(key)!;
    if (s.kind === 'n1' && !img) return null;
    this.more = true;
    if (this.budget-- <= 0) return null;
    return keep(key, () => {
      const [c, g] = canvas(halfOf(s.r) * 2 * SHARP);
      g.translate(c.width / 2, c.height / 2);
      g.scale(SHARP, SHARP);
      planet(g, s, img);
      return c;
    });
  }
  /** pictures are still missing: draw again */
  private more = false;
}
