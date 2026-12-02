// The Tower's 7 common monsters, painted (docs/design/TOWER_MOBS.md). Each monster is a few parts painted once with
// Canvas 2D (no Phaser here): the rig (mobRig.ts) bakes them into textures and moves them with transforms, and the HTML
// screens get a small portrait painted from the same parts in the same layout (`mobPortrait`), so the floor list and
// the climb log show the same monster as the room.
// Style: the bosses' and heroes' look: round chunky shapes, a thick dark plum outline, a few flat tones per material
// (dark rim, base, light core, a white shine), a face per mood, moon-night colours.
// Display only: nothing here touches the fight.
import { type Ctx, type Pt, TAU, arc, ellipse, line, lumpy, rgba, shape, softGlow, spiralPath, twinklePath } from './rigKit';

/** the dark plum outline every monster shares (the heroes' and bosses' line) */
export const LINE = 0x2a1838;
export const FACES = ['idle', 'blink', 'angry', 'hurt', 'happy', 'dizzy', 'dead', 'roar'] as const;
export type MobFace = (typeof FACES)[number];

export interface PartDef { w: number; h: number; draw: (c: Ctx) => void }
/** one image of the rig in its rest pose: where its origin sits (feet at 0, 0; y up is negative) */
export interface Slot {
  key: string;
  /** the image's own name when one part is used twice (default: key) */
  name?: string;
  x: number;
  y: number;
  ox?: number;
  oy?: number;
  /** drawn added (glows, flames); not tinted on a hit */
  add?: boolean;
  /** not in the rest pose (shown by a move); left out of the portrait */
  hide?: boolean;
  /** opacity in the rest pose */
  a?: number;
}
export interface MobArt {
  id: string;
  /** the art's box: w wide, h tall, feet at the bottom middle */
  w: number;
  h: number;
  parts: Record<string, PartDef>;
  face: { w: number; h: number; draw: (c: Ctx, f: MobFace) => void };
  /** back to front */
  layout: Slot[];
  /** where the dizzy stars circle */
  head: Pt;
  /** the portrait's square: centre and half size, in art units */
  crop: { x: number; y: number; r: number };
  /** colours of the bits a hit knocks off */
  bits: number[];
  /** it flies (hovers, falls when beaten) */
  fly?: boolean;
}

// ---------- shared painting ----------

/** a body with a dark rim, a base, a light core and a white shine (radial), outlined */
function jellyFill(c: Ctx, cx: number, cy: number, r: number, light: number, base: number, dark: number) {
  const g = c.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.05, cx, cy, r * 1.05);
  g.addColorStop(0, rgba(light, 1));
  g.addColorStop(0.5, rgba(base, 1));
  g.addColorStop(1, rgba(dark, 1));
  return g;
}
function outline(c: Ctx, lw = 3) {
  c.lineWidth = lw;
  c.strokeStyle = rgba(LINE, 1);
  c.stroke();
}
function shine(c: Ctx, x: number, y: number, rx: number, ry: number, rot = -0.5) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  ellipse(c, 0, 0, rx, ry, 'rgba(255,255,255,0.85)');
  c.restore();
  ellipse(c, x + rx * 1.4, y + ry * 1.6, rx * 0.28, rx * 0.28, 'rgba(255,255,255,0.8)');
}
/** a bone: a thick outlined stroke with knobby ends */
function bone(c: Ctx, a: Pt, b: Pt, w: number, col: number) {
  line(c, [a, b], LINE, w + 3);
  for (const p of [a, b]) ellipse(c, p.x, p.y, w * 0.75, w * 0.75, col, LINE, 2);
  line(c, [a, b], col, w);
}
function snowflake(c: Ctx, x: number, y: number, r: number, col: number | string, lw: number) {
  for (let i = 0; i < 6; i++) {
    const an = (i / 6) * TAU;
    const ex = x + Math.cos(an) * r;
    const ey = y + Math.sin(an) * r;
    line(c, [{ x, y }, { x: ex, y: ey }], col, lw);
    const bx = x + Math.cos(an) * r * 0.55;
    const by = y + Math.sin(an) * r * 0.55;
    for (const s of [-1, 1]) line(c, [{ x: bx, y: by }, { x: bx + Math.cos(an + s * 0.9) * r * 0.32, y: by + Math.sin(an + s * 0.9) * r * 0.32 }], col, lw);
  }
}

interface FaceOpt {
  /** eye centres ± gap from the middle, eye radius */
  gap: number;
  r: number;
  /** pupils' colour (plum by default); glow = glowing eyes (no white, a soft halo) */
  eye?: number;
  glow?: number;
  blush?: boolean;
  fang?: boolean;
  /** mouth below the eyes */
  my?: number;
  /** a little "w" cat mouth at rest */
  cat?: boolean;
}
/** one face, eyes and mouth centred in a w × h box */
function paintFace(c: Ctx, f: MobFace, w: number, h: number, o: FaceOpt) {
  const cx = w / 2;
  const cy = h * 0.42;
  const r = o.r;
  const ink = o.eye ?? LINE;
  const glow = o.glow;
  const hot = f === 'angry' || f === 'roar';
  for (const s of [-1, 1]) {
    const ex = cx + s * o.gap;
    if (f === 'dead') {
      line(c, [{ x: ex - r * 0.8, y: cy - r * 0.8 }, { x: ex + r * 0.8, y: cy + r * 0.8 }], glow ? rgba(glow, 0.5) : ink, 2.2);
      line(c, [{ x: ex + r * 0.8, y: cy - r * 0.8 }, { x: ex - r * 0.8, y: cy + r * 0.8 }], glow ? rgba(glow, 0.5) : ink, 2.2);
    } else if (f === 'dizzy') spiralPath(c, ex, cy, r * 1.05, glow ?? ink, 1.8);
    else if (f === 'blink') arc(c, ex, cy - r * 0.2, r * 0.9, Math.PI * 0.15, Math.PI * 0.85, glow ?? ink, 2.2);
    else if (f === 'happy') arc(c, ex, cy + r * 0.5, r * 0.9, Math.PI * 1.15, Math.PI * 1.85, glow ?? ink, 2.4);
    else if (f === 'hurt') line(c, [{ x: ex - s * r, y: cy - r * 0.8 }, { x: ex + s * r * 0.5, y: cy }, { x: ex - s * r, y: cy + r * 0.8 }], glow ?? ink, 2.4);
    else if (glow !== undefined) {
      softGlow(c, ex, cy, r * 2.4, glow, 0.7);
      c.save();
      c.translate(ex, cy);
      c.rotate(hot ? s * 0.4 : 0);
      ellipse(c, 0, 0, r, r * (hot ? 0.6 : 1), glow);
      ellipse(c, -r * 0.3, -r * 0.3, r * 0.35, r * 0.35, 'rgba(255,255,255,0.95)');
      c.restore();
    } else {
      ellipse(c, ex, cy, r * 0.85, r * (hot ? 0.8 : 1.08), ink);
      ellipse(c, ex - r * 0.28, cy - r * 0.38, r * 0.34, r * 0.34, 0xffffff);
      ellipse(c, ex + r * 0.28, cy + r * 0.34, r * 0.16, r * 0.16, 'rgba(255,255,255,0.8)');
    }
    if (hot) line(c, [{ x: ex - s * r * 1.2, y: cy - r * 1.7 }, { x: ex + s * r * 0.6, y: cy - r * 1.05 }], glow ?? ink, 2.2);
    if (o.blush && f !== 'dead') ellipse(c, ex + s * r * 0.9, cy + r * 1.35, r * 0.75, r * 0.4, 'rgba(255,140,170,0.55)');
  }
  const my = cy + (o.my ?? r * 1.6);
  const mc = glow ?? ink;
  if (f === 'roar' || (f === 'angry' && o.fang)) {
    const mw = r * (f === 'roar' ? 1.1 : 0.8);
    const mh = r * (f === 'roar' ? 1.1 : 0.55);
    ellipse(c, cx, my + mh * 0.4, mw, mh, LINE);
    ellipse(c, cx, my + mh * 0.85, mw * 0.55, mh * 0.35, 0xff7a9a);
    if (o.fang) for (const s of [-1, 1]) shape(c, [{ x: cx + s * mw * 0.65, y: my - mh * 0.45 }, { x: cx + s * mw * 0.2, y: my - mh * 0.45 }, { x: cx + s * mw * 0.42, y: my + mh * 0.35 }], 0xffffff, LINE, 1.2);
  } else if (f === 'angry') line(c, [{ x: cx - r * 0.7, y: my + 2 }, { x: cx, y: my - 1 }, { x: cx + r * 0.7, y: my + 2 }], mc, 2);
  else if (f === 'happy') {
    c.beginPath();
    c.arc(cx, my - 1, r * 0.75, 0, Math.PI);
    c.closePath();
    c.fillStyle = rgba(LINE, 1);
    c.fill();
    ellipse(c, cx, my + r * 0.35, r * 0.35, r * 0.2, 0xff7a9a);
  } else if (f === 'hurt' || f === 'dizzy') line(c, [{ x: cx - r * 0.8, y: my }, { x: cx - r * 0.3, y: my - 2 }, { x: cx + r * 0.2, y: my + 1 }, { x: cx + r * 0.8, y: my - 1 }], mc, 1.8);
  else if (f === 'dead') line(c, [{ x: cx - r * 0.5, y: my }, { x: cx + r * 0.5, y: my }], mc, 1.8);
  else if (o.cat) {
    arc(c, cx - r * 0.32, my - 1, r * 0.32, 0.1, Math.PI - 0.1, mc, 1.8);
    arc(c, cx + r * 0.32, my - 1, r * 0.32, 0.1, Math.PI - 0.1, mc, 1.8);
    if (o.fang) shape(c, [{ x: cx - r * 0.5, y: my }, { x: cx - r * 0.2, y: my }, { x: cx - r * 0.35, y: my + r * 0.5 }], 0xffffff, LINE, 1);
  } else arc(c, cx, my - r * 0.4, r * 0.55, Math.PI * 0.2, Math.PI * 0.8, mc, 2);
}

// ---------- Puff Slime (F1-9): a mint jelly with a cotton puff on top ----------

const SLIME = { light: 0xd4f7cf, base: 0x8fd694, dark: 0x4f9e5f, puff: 0xfff4e4, puffDark: 0xc9e8d6 };
const slime: MobArt = {
  id: 'slime', w: 100, h: 96,
  parts: {
    body: {
      w: 86, h: 68, draw: (c) => {
        c.beginPath();
        c.moveTo(7, 61);
        c.bezierCurveTo(0, 30, 18, 5, 43, 5);
        c.bezierCurveTo(68, 5, 86, 30, 79, 61);
        c.quadraticCurveTo(43, 69, 7, 61);
        c.closePath();
        c.fillStyle = jellyFill(c, 40, 32, 42, SLIME.light, SLIME.base, SLIME.dark);
        c.fill();
        outline(c, 3.5);
        // a bubble or two inside the jelly
        ellipse(c, 62, 44, 4, 4, 'rgba(255,255,255,0.35)', null);
        ellipse(c, 56, 52, 2.4, 2.4, 'rgba(255,255,255,0.3)', null);
        shine(c, 25, 21, 8, 4.5);
      },
    },
    puff: {
      w: 34, h: 26, draw: (c) => {
        // a cotton puff of four balls on a tiny stem
        line(c, [{ x: 17, y: 25 }, { x: 17, y: 18 }], LINE, 3.5);
        line(c, [{ x: 17, y: 25 }, { x: 17, y: 18 }], SLIME.dark, 1.6);
        for (const [x, y, r] of [[10, 14, 7], [24, 14, 7], [17, 9, 8], [17, 16, 6]] as const) ellipse(c, x, y, r, r, SLIME.puff, LINE, 2.2);
        for (const [x, y, r] of [[10, 14, 7], [24, 14, 7], [17, 9, 8], [17, 16, 6]] as const) ellipse(c, x, y + 1, r - 2.2, r - 2.6, SLIME.puff);
        ellipse(c, 13, 6, 3, 2, 'rgba(255,255,255,0.95)');
        ellipse(c, 22, 19, 4, 2, rgba(SLIME.puffDark, 0.9));
      },
    },
    glob: { w: 14, h: 12, draw: (c) => { ellipse(c, 7, 6.5, 5.5, 4.5, SLIME.base, LINE, 1.8); ellipse(c, 5.5, 5, 1.6, 1.2, 'rgba(255,255,255,0.9)'); } },
    fluff: { w: 10, h: 10, draw: (c) => { ellipse(c, 5, 5, 3.8, 3.8, SLIME.puff, LINE, 1.4); } },
  },
  face: { w: 46, h: 28, draw: (c, f) => paintFace(c, f, 46, 28, { gap: 11, r: 4.6, blush: true }) },
  layout: [
    { key: 'puff', x: 3, y: -63, ox: 0.5, oy: 0.95 },
    { key: 'body', x: 0, y: 0, ox: 0.5, oy: 1 },
    { key: 'face', x: -7, y: -32 },
  ],
  head: { x: -2, y: -78 },
  crop: { x: 0, y: -46, r: 50 },
  bits: [SLIME.base, SLIME.light],
};

// ---------- Moon Bat (F1-9): a round fuzzy bat with big ears and a gold crescent; it dodges ----------

const BAT = { light: 0xcbc2f2, base: 0x9b8fd6, dark: 0x5e4f9e, wing: 0x6a5aa8, membrane: 0x8f80d4, belly: 0xfff4e4, gold: 0xffd572, ear: 0xffb3c7 };
function batWing(c: Ctx) {
  // the left wing, the shoulder at its right edge
  const pts: Pt[] = [{ x: 47, y: 10 }, { x: 30, y: 2 }, { x: 3, y: 7 }, { x: 9, y: 22 }, { x: 18, y: 19 }, { x: 24, y: 33 }, { x: 33, y: 24 }, { x: 41, y: 32 }, { x: 47, y: 24 }];
  shape(c, pts, BAT.membrane, LINE, 2.6);
  for (const p of [pts[3], pts[5], pts[7]]) line(c, [pts[0], { x: p.x + (pts[0].x - p.x) * 0.15, y: p.y - 3 }], rgba(BAT.wing, 1), 2.2);
  line(c, [pts[0], pts[1], pts[2]], rgba(BAT.wing, 1), 3);
  ellipse(c, 30, 2.5, 2, 2, BAT.wing, LINE, 1.2);
}
const bat: MobArt = {
  id: 'bat', w: 112, h: 104, fly: true,
  parts: {
    wingL: { w: 50, h: 38, draw: batWing },
    wingR: { w: 50, h: 38, draw: (c) => { c.translate(50, 0); c.scale(-1, 1); batWing(c); } },
    body: {
      w: 58, h: 64, draw: (c) => {
        for (const s of [-1, 1]) {
          const ex = 29 + s * 13;
          shape(c, [{ x: ex - s * 2, y: 28 }, { x: ex + s * 6, y: 2 }, { x: ex + s * 11, y: 26 }], BAT.base, LINE, 2.6);
          shape(c, [{ x: ex + s * 1.5, y: 24 }, { x: ex + s * 6, y: 9 }, { x: ex + s * 8.5, y: 24 }], BAT.ear);
        }
        // fuzzy round body
        const pts = lumpy(29, 40, 23, 21, 3, 34, 1, 0.05);
        shape(c, pts, jellyFill(c, 27, 36, 24, BAT.light, BAT.base, BAT.dark), LINE, 3);
        // tufts on the top
        line(c, [{ x: 24, y: 20 }, { x: 27, y: 15 }, { x: 29, y: 20 }, { x: 32, y: 14 }, { x: 34, y: 20 }], LINE, 2.2);
        ellipse(c, 29, 48, 12, 9, BAT.belly, LINE, 2);
        // the gold crescent on the belly
        c.save();
        c.beginPath();
        c.arc(28, 48, 5, 0, TAU);
        c.fillStyle = rgba(BAT.gold, 1);
        c.fill();
        c.globalCompositeOperation = 'destination-out';
        c.beginPath();
        c.arc(30.5, 46.5, 4.2, 0, TAU);
        c.fill();
        c.restore();
        shine(c, 18, 30, 4.5, 2.6);
      },
    },
    feet: { w: 22, h: 10, draw: (c) => { for (const x of [7, 15]) { line(c, [{ x, y: 1 }, { x, y: 7 }], LINE, 3.2); line(c, [{ x: x - 2, y: 8 }, { x, y: 6 }, { x: x + 2, y: 8 }], LINE, 1.6); } } },
    ring: { w: 30, h: 30, draw: (c) => { c.beginPath(); c.arc(15, 15, 12, Math.PI * 0.62, Math.PI * 1.38); c.lineWidth = 3; c.strokeStyle = '#ffffff'; c.stroke(); } },
  },
  face: { w: 36, h: 24, draw: (c, f) => paintFace(c, f, 36, 24, { gap: 8, r: 3.8, blush: true, fang: true, cat: true, my: 6 }) },
  layout: [
    { key: 'wingR', x: 14, y: -64, ox: 0.04, oy: 0.26 },
    { key: 'feet', x: 0, y: -40, ox: 0.5, oy: 0 },
    { key: 'body', x: 0, y: -60, ox: 0.5, oy: 0.62 },
    { key: 'face', x: -3, y: -58 },
    { key: 'wingL', x: -14, y: -64, ox: 0.96, oy: 0.26 },
  ],
  head: { x: -2, y: -92 },
  crop: { x: 0, y: -64, r: 40 },
  bits: [BAT.base, BAT.belly],
};

// ---------- Spore Cap (F1-14): a pink mushroom that puffs spores ----------

const SPORE = { light: 0xf8c8de, base: 0xd68fb4, dark: 0x9a4f7e, spot: 0xfff4e4, stem: 0xfff0dc, stemDark: 0xe0c8b0, gill: 0xb87a9c, spore: 0xc8f08c };
const spore: MobArt = {
  id: 'spore', w: 100, h: 100,
  parts: {
    stem: {
      w: 48, h: 50, draw: (c) => {
        for (const x of [14, 34]) ellipse(c, x, 45, 8, 4.5, SPORE.stemDark, LINE, 2.4);
        c.beginPath();
        c.moveTo(10, 44);
        c.bezierCurveTo(6, 22, 12, 4, 24, 4);
        c.bezierCurveTo(36, 4, 42, 22, 38, 44);
        c.quadraticCurveTo(24, 49, 10, 44);
        c.closePath();
        const g = c.createLinearGradient(8, 0, 40, 0);
        g.addColorStop(0, rgba(0xffffff, 1));
        g.addColorStop(0.6, rgba(SPORE.stem, 1));
        g.addColorStop(1, rgba(SPORE.stemDark, 1));
        c.fillStyle = g;
        c.fill();
        outline(c, 3);
      },
    },
    cap: {
      w: 94, h: 54, draw: (c) => {
        // the underside with gills
        ellipse(c, 47, 44, 40, 7, SPORE.gill, LINE, 2.6);
        for (let i = -4; i <= 4; i++) line(c, [{ x: 47 + i * 4, y: 41 }, { x: 47 + i * 8.4, y: 47 }], rgba(SPORE.dark, 0.8), 1.2);
        c.beginPath();
        c.moveTo(4, 43);
        c.bezierCurveTo(2, 14, 26, 3, 47, 3);
        c.bezierCurveTo(68, 3, 92, 14, 90, 43);
        c.quadraticCurveTo(47, 34, 4, 43);
        c.closePath();
        c.fillStyle = jellyFill(c, 42, 20, 46, SPORE.light, SPORE.base, SPORE.dark);
        c.fill();
        outline(c, 3.2);
        for (const [x, y, r] of [[24, 24, 7], [48, 13, 6.5], [68, 26, 8], [40, 32, 4.5], [80, 36, 4]] as const) ellipse(c, x, y, r, r * 0.85, SPORE.spot, rgba(SPORE.dark, 0.7), 1.4);
        shine(c, 22, 14, 7, 3.4);
      },
    },
    spore: { w: 10, h: 10, draw: (c) => { softGlow(c, 5, 5, 5, SPORE.spore, 0.8); ellipse(c, 5, 5, 2.4, 2.4, 0xf4ffd8); } },
  },
  face: { w: 38, h: 22, draw: (c, f) => paintFace(c, f, 38, 22, { gap: 8, r: 3.8, blush: true, my: 6 }) },
  layout: [
    { key: 'stem', x: 0, y: 0, ox: 0.5, oy: 1 },
    { key: 'face', x: -4, y: -22 },
    { key: 'cap', x: 0, y: -38, ox: 0.5, oy: 0.85 },
  ],
  head: { x: 0, y: -92 },
  crop: { x: 0, y: -50, r: 50 },
  bits: [SPORE.base, SPORE.spot],
};

// ---------- Ember Imp (F1-14): a round little devil with a flame on its head; it burns ----------

const IMP = { light: 0xffc49a, base: 0xe8875c, dark: 0xa84a32, horn: 0xffe3a3, hornDark: 0xc8a060, wing: 0x7a3456, wingLight: 0xa64a6e, flame: 0xffb347, core: 0xfff1b0 };
function impWing(c: Ctx) {
  shape(c, [{ x: 26, y: 12 }, { x: 14, y: 2 }, { x: 2, y: 6 }, { x: 7, y: 13 }, { x: 4, y: 20 }, { x: 13, y: 18 }, { x: 18, y: 24 }, { x: 26, y: 18 }], IMP.wingLight, LINE, 2.2);
  line(c, [{ x: 26, y: 12 }, { x: 7, y: 13 }], rgba(IMP.wing, 1), 1.8);
  line(c, [{ x: 26, y: 12 }, { x: 13, y: 18 }], rgba(IMP.wing, 1), 1.8);
}
function flame(c: Ctx, w: number, h: number, f: number, outer: number, inner: number) {
  const lean = (f - 1) * w * 0.1;
  c.beginPath();
  c.moveTo(w / 2, h - 1);
  c.quadraticCurveTo(w * 0.05, h * 0.7, w * 0.3 + lean, h * 0.38);
  c.quadraticCurveTo(w * 0.45 + lean, h * 0.15 + f, w / 2 + lean * 1.6, 1 + f);
  c.quadraticCurveTo(w * 0.62 + lean, h * 0.3, w * 0.75, h * 0.48);
  c.quadraticCurveTo(w * 0.95, h * 0.75, w / 2, h - 1);
  c.fillStyle = rgba(outer, 0.95);
  c.fill();
  ellipse(c, w / 2, h * 0.72, w * 0.18, h * 0.18, rgba(inner, 0.95));
}
const imp: MobArt = {
  id: 'imp', w: 100, h: 100,
  parts: {
    tail: {
      w: 38, h: 34, draw: (c) => {
        const pts = [{ x: 3, y: 30 }, { x: 16, y: 30 }, { x: 26, y: 20 }, { x: 28, y: 10 }];
        line(c, pts, LINE, 6);
        line(c, pts, IMP.dark, 3);
        shape(c, [{ x: 28, y: 1 }, { x: 35, y: 11 }, { x: 28, y: 13 }, { x: 21, y: 9 }], IMP.dark, LINE, 2);
      },
    },
    wingL: { w: 28, h: 26, draw: impWing },
    wingR: { w: 28, h: 26, draw: (c) => { c.translate(28, 0); c.scale(-1, 1); impWing(c); } },
    legs: { w: 34, h: 12, draw: (c) => { for (const x of [10, 24]) ellipse(c, x, 6, 6.5, 4.5, IMP.dark, LINE, 2.2); } },
    body: {
      w: 62, h: 60, draw: (c) => {
        // little horns
        for (const s of [-1, 1]) {
          const hx = 31 + s * 13;
          shape(c, [{ x: hx - s * 5, y: 20 }, { x: hx + s * 7, y: 3 }, { x: hx + s * 6, y: 18 }], IMP.horn, LINE, 2.2);
          line(c, [{ x: hx + s * 1, y: 15 }, { x: hx + s * 5, y: 10 }], rgba(IMP.hornDark, 1), 1.5);
        }
        ellipse(c, 31, 37, 24, 22, jellyFill(c, 29, 33, 25, IMP.light, IMP.base, IMP.dark), LINE, 3);
        ellipse(c, 31, 45, 13, 10, rgba(IMP.light, 0.9));
        shine(c, 19, 27, 5, 2.8);
      },
    },
    hand: { w: 16, h: 16, draw: (c) => { ellipse(c, 9, 9, 5.5, 5.5, IMP.base, LINE, 2); for (const d of [-0.5, 0, 0.5]) line(c, [{ x: 5, y: 9 + d * 6 }, { x: 1.5, y: 8 + d * 9 }], LINE, 1.6); } },
    fl0: { w: 24, h: 30, draw: (c) => flame(c, 24, 30, 0, IMP.flame, IMP.core) },
    fl1: { w: 24, h: 30, draw: (c) => flame(c, 24, 30, 1, IMP.flame, IMP.core) },
    fl2: { w: 24, h: 30, draw: (c) => flame(c, 24, 30, 2, IMP.flame, IMP.core) },
    fireball: { w: 24, h: 24, draw: (c) => { softGlow(c, 12, 12, 12, 0xff8a3a, 0.9); ellipse(c, 12, 12, 6.5, 6.5, IMP.flame); ellipse(c, 11, 11, 3.5, 3.5, IMP.core); } },
    ember: { w: 8, h: 8, draw: (c) => { softGlow(c, 4, 4, 4, 0xffa64d, 1); ellipse(c, 4, 4, 1.5, 1.5, 0xfff1b0); } },
  },
  face: { w: 38, h: 24, draw: (c, f) => paintFace(c, f, 38, 24, { gap: 8.5, r: 4, blush: true, fang: true, cat: true, my: 6.5 }) },
  layout: [
    { key: 'tail', x: 14, y: -16, ox: 0.08, oy: 0.88 },
    { key: 'wingR', x: 16, y: -44, ox: 0.06, oy: 0.46 },
    { key: 'wingL', x: -16, y: -44, ox: 0.94, oy: 0.46 },
    { key: 'legs', x: 0, y: 0, ox: 0.5, oy: 1 },
    { key: 'body', x: 0, y: -6, ox: 0.5, oy: 1 },
    { key: 'face', x: -4, y: -34 },
    { key: 'fl0', name: 'flame', x: 1, y: -58, ox: 0.5, oy: 0.95, add: true },
    { key: 'hand', x: -24, y: -26 },
  ],
  head: { x: 0, y: -84 },
  crop: { x: 0, y: -46, r: 46 },
  bits: [IMP.base, IMP.flame],
};

// ---------- Bone Knight (F6-19): a skeleton in a dented helmet with a sword and a moon shield ----------

const BONE = { base: 0xe8e2d0, dark: 0xb8ae96, iron: 0x8a87a0, ironDark: 0x5a566e, ironLight: 0xc4c2d6, plume: 0xb084e0, plumeDark: 0x7a52b0, field: 0x5a3f8a, gold: 0xffd572, blade: 0xdde4f2, eye: 0x9cecff };
const boneknight: MobArt = {
  id: 'boneknight', w: 104, h: 118,
  parts: {
    legs: {
      w: 40, h: 30, draw: (c) => {
        bone(c, { x: 13, y: 4 }, { x: 11, y: 21 }, 4, BONE.base);
        bone(c, { x: 27, y: 4 }, { x: 29, y: 21 }, 4, BONE.base);
        for (const x of [10, 30]) shape(c, [{ x: x - 8, y: 29 }, { x: x - 6, y: 21 }, { x: x + 5, y: 21 }, { x: x + 7, y: 29 }], BONE.iron, LINE, 2.2);
      },
    },
    torso: {
      w: 46, h: 44, draw: (c) => {
        // a ragged plum tabard behind the ribs
        shape(c, [{ x: 8, y: 6 }, { x: 38, y: 6 }, { x: 42, y: 40 }, { x: 34, y: 35 }, { x: 28, y: 42 }, { x: 22, y: 36 }, { x: 15, y: 42 }, { x: 10, y: 35 }, { x: 4, y: 40 }], BONE.field, LINE, 2.6);
        line(c, [{ x: 23, y: 4 }, { x: 23, y: 32 }], LINE, 7);
        line(c, [{ x: 23, y: 4 }, { x: 23, y: 32 }], BONE.base, 3.6);
        for (const [y, w] of [[10, 14], [17, 13], [24, 11]] as const) {
          c.beginPath();
          c.ellipse(23, y, w, 4.5, 0, Math.PI * 1.02, Math.PI * 1.98, true);
          c.lineWidth = 6.5;
          c.strokeStyle = rgba(LINE, 1);
          c.stroke();
          c.lineWidth = 3.4;
          c.strokeStyle = rgba(BONE.base, 1);
          c.stroke();
        }
        shape(c, [{ x: 9, y: 31 }, { x: 37, y: 31 }, { x: 37, y: 37 }, { x: 9, y: 37 }], BONE.iron, LINE, 2.2);
        ellipse(c, 23, 34, 3, 3, BONE.gold, LINE, 1.2);
      },
    },
    plume: {
      w: 30, h: 26, draw: (c) => {
        c.beginPath();
        c.moveTo(4, 24);
        c.bezierCurveTo(2, 8, 16, 0, 28, 6);
        c.bezierCurveTo(20, 8, 16, 14, 18, 24);
        c.closePath();
        c.fillStyle = rgba(BONE.plume, 1);
        c.fill();
        outline(c, 2.4);
        line(c, [{ x: 8, y: 20 }, { x: 10, y: 10 }, { x: 20, y: 5 }], rgba(BONE.plumeDark, 1), 1.8);
      },
    },
    head: {
      w: 50, h: 48, draw: (c) => {
        // the skull
        ellipse(c, 25, 27, 18, 17, BONE.base, LINE, 3);
        ellipse(c, 21, 30, 13, 12, rgba(0xffffff, 0.35));
        // sockets (the eyes glow in them: the face)
        for (const s of [-1, 1]) ellipse(c, 22 + s * 7.5, 30, 5.5, 5, LINE);
        shape(c, [{ x: 21, y: 36 }, { x: 23, y: 39 }, { x: 19, y: 39 }], LINE);
        // the dented iron helmet
        c.beginPath();
        c.moveTo(5, 26);
        c.bezierCurveTo(4, 8, 16, 3, 26, 3);
        c.bezierCurveTo(38, 3, 47, 10, 45, 26);
        c.lineTo(39, 24);
        c.quadraticCurveTo(36, 20, 32, 22);
        c.lineTo(10, 22);
        c.closePath();
        const g = c.createLinearGradient(0, 3, 0, 26);
        g.addColorStop(0, rgba(BONE.ironLight, 1));
        g.addColorStop(1, rgba(BONE.iron, 1));
        c.fillStyle = g;
        c.fill();
        outline(c, 2.8);
        line(c, [{ x: 22, y: 21 }, { x: 22, y: 32 }], LINE, 4.5);
        line(c, [{ x: 22, y: 21 }, { x: 22, y: 31 }], BONE.iron, 2.2);
        // the dent and rivets
        arc(c, 36, 12, 4, Math.PI * 0.9, Math.PI * 1.7, BONE.ironDark, 1.6);
        for (const x of [10, 18, 30, 40]) ellipse(c, x, 19, 1.4, 1.4, BONE.ironDark);
        ellipse(c, 16, 9, 4, 2, 'rgba(255,255,255,0.7)');
      },
    },
    jaw: { w: 24, h: 12, draw: (c) => { shape(c, [{ x: 3, y: 2 }, { x: 21, y: 2 }, { x: 18, y: 10 }, { x: 6, y: 10 }], BONE.base, LINE, 2.2); for (const x of [8, 12, 16]) line(c, [{ x, y: 2 }, { x, y: 6 }], LINE, 1.2); } },
    sword: {
      w: 18, h: 68, draw: (c) => {
        shape(c, [{ x: 9, y: 2 }, { x: 14, y: 10 }, { x: 13, y: 50 }, { x: 5, y: 50 }, { x: 4, y: 10 }], BONE.blade, LINE, 2.4);
        line(c, [{ x: 9, y: 8 }, { x: 9, y: 48 }], rgba(BONE.iron, 0.8), 1.4);
        shape(c, [{ x: 1, y: 50 }, { x: 17, y: 50 }, { x: 17, y: 55 }, { x: 1, y: 55 }], BONE.gold, LINE, 2);
        shape(c, [{ x: 6.5, y: 55 }, { x: 11.5, y: 55 }, { x: 11.5, y: 63 }, { x: 6.5, y: 63 }], BONE.plumeDark, LINE, 1.8);
        ellipse(c, 9, 64.5, 3.4, 3.4, BONE.gold, LINE, 1.6);
        ellipse(c, 9, 59, 5, 4.2, BONE.base, LINE, 1.8);
      },
    },
    shield: {
      w: 42, h: 48, draw: (c) => {
        const pts: Pt[] = [{ x: 4, y: 6 }, { x: 21, y: 2 }, { x: 38, y: 6 }, { x: 37, y: 26 }, { x: 21, y: 46 }, { x: 5, y: 26 }];
        shape(c, pts, BONE.iron, LINE, 3);
        const inner: Pt[] = [{ x: 9, y: 10 }, { x: 21, y: 7 }, { x: 33, y: 10 }, { x: 32, y: 26 }, { x: 21, y: 40 }, { x: 10, y: 26 }];
        shape(c, inner, BONE.field);
        // the gold crescent moon
        c.save();
        c.beginPath();
        c.arc(20, 22, 8, 0, TAU);
        c.fillStyle = rgba(BONE.gold, 1);
        c.fill();
        c.globalCompositeOperation = 'destination-out';
        c.beginPath();
        c.arc(24, 19, 7, 0, TAU);
        c.fill();
        c.restore();
        twinklePath(c, 28, 28, 3, 0xfff4e4);
        ellipse(c, 12, 11, 3.5, 2, 'rgba(255,255,255,0.6)');
      },
    },
    bone: { w: 18, h: 8, draw: (c) => bone(c, { x: 4, y: 4 }, { x: 14, y: 4 }, 3, BONE.base) },
    skull: { w: 22, h: 20, draw: (c) => { ellipse(c, 11, 10, 8.5, 8, BONE.base, LINE, 2); for (const s of [-1, 1]) ellipse(c, 11 + s * 3.5, 10, 2.4, 2.2, LINE); } },
  },
  face: { w: 30, h: 16, draw: (c, f) => paintFace(c, f, 30, 16, { gap: 7.5, r: 2.8, glow: BONE.eye, my: 99 }) },
  layout: [
    { key: 'sword', x: 26, y: -48, ox: 0.5, oy: 0.86 },
    { key: 'legs', x: 0, y: 0, ox: 0.5, oy: 1 },
    { key: 'torso', x: 0, y: -24, ox: 0.5, oy: 1 },
    { key: 'plume', x: 8, y: -94, ox: 0.2, oy: 0.95 },
    { key: 'jaw', x: -3, y: -60, ox: 0.5, oy: 0 },
    { key: 'head', x: -2, y: -60, ox: 0.5, oy: 0.82 },
    { key: 'face', x: -5, y: -73 },
    { key: 'shield', x: -24, y: -42 },
  ],
  head: { x: -2, y: -104 },
  crop: { x: -2, y: -60, r: 54 },
  bits: [BONE.base, BONE.iron],
};

// ---------- Frost Wisp (F11-19): a floating ice flame with a snowflake crest and orbiting shards; it chills ----------

const WISP = { light: 0xffffff, base: 0xbfe8f7, mid: 0x9fd8ef, dark: 0x5aa0c8, crest: 0xffffff, shard: 0xd8f4ff, shardDark: 0x7ac0e0 };
function wispTail(c: Ctx, f: number) {
  const w = 46;
  const h = 40;
  const pts: Pt[] = [{ x: 8, y: 2 }];
  for (let i = 0; i <= 6; i++) {
    const k = i / 6;
    const wob = Math.sin(k * 5 + f * 2.1) * 5;
    pts.push({ x: 8 + k * 14 + wob, y: 4 + k * (h - 8) });
  }
  for (let i = 6; i >= 0; i--) {
    const k = i / 6;
    const wob = Math.sin(k * 5 + f * 2.1 + 1) * 5;
    pts.push({ x: w - 8 - k * 18 + wob, y: 4 + k * (h - 10) });
  }
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, rgba(WISP.mid, 0.95));
  g.addColorStop(1, rgba(WISP.base, 0));
  shape(c, pts, g);
}
const wisp: MobArt = {
  id: 'wisp', w: 108, h: 110, fly: true,
  parts: {
    aura: { w: 110, h: 110, draw: (c) => softGlow(c, 55, 55, 55, 0x9fe6ff, 0.55) },
    t0: { w: 46, h: 40, draw: (c) => wispTail(c, 0) },
    t1: { w: 46, h: 40, draw: (c) => wispTail(c, 1) },
    t2: { w: 46, h: 40, draw: (c) => wispTail(c, 2) },
    body: {
      w: 62, h: 70, draw: (c) => {
        c.beginPath();
        c.moveTo(34, 3);
        c.bezierCurveTo(40, 18, 60, 30, 57, 48);
        c.bezierCurveTo(55, 62, 44, 67, 31, 67);
        c.bezierCurveTo(16, 67, 5, 60, 5, 46);
        c.bezierCurveTo(5, 30, 22, 26, 22, 12);
        c.quadraticCurveTo(28, 16, 34, 3);
        c.closePath();
        c.fillStyle = jellyFill(c, 30, 46, 30, WISP.light, WISP.base, WISP.dark);
        c.fill();
        outline(c, 3);
        // frosty inner swirl
        arc(c, 32, 46, 12, Math.PI * 0.9, Math.PI * 1.9, 'rgba(255,255,255,0.7)', 2);
        shine(c, 17, 38, 5, 3);
      },
    },
    crest: { w: 26, h: 26, draw: (c) => { snowflake(c, 13, 13, 11, LINE, 4.6); snowflake(c, 13, 13, 11, WISP.crest, 2.2); ellipse(c, 13, 13, 3.2, 3.2, 0xbfeaff, LINE, 1.4); } },
    shard: { w: 14, h: 24, draw: (c) => { shape(c, [{ x: 7, y: 2 }, { x: 12, y: 12 }, { x: 7, y: 22 }, { x: 2, y: 12 }], WISP.shard, LINE, 2); shape(c, [{ x: 7, y: 3 }, { x: 10, y: 12 }, { x: 7, y: 12 }], 0xffffff); line(c, [{ x: 7, y: 12 }, { x: 7, y: 21 }], rgba(WISP.shardDark, 1), 1.2); } },
    flake: { w: 12, h: 12, draw: (c) => snowflake(c, 6, 6, 5, 0xffffff, 1.4) },
    hail: { w: 14, h: 14, draw: (c) => { ellipse(c, 7, 7, 5, 5, WISP.shard, LINE, 1.8); ellipse(c, 5.5, 5.5, 1.8, 1.4, 0xffffff); } },
  },
  face: { w: 38, h: 22, draw: (c, f) => paintFace(c, f, 38, 22, { gap: 8, r: 3.8, eye: 0x1f3a6a, blush: true, my: 6 }) },
  layout: [
    { key: 'aura', x: 0, y: -60, add: true, a: 0.7 },
    { key: 't0', name: 'tail', x: 2, y: -38, ox: 0.5, oy: 0.05, a: 0.9 },
    { key: 'shard', name: 'sh0', x: 30, y: -74 },
    { key: 'body', x: 0, y: -32, ox: 0.5, oy: 1 },
    { key: 'face', x: -3, y: -50 },
    { key: 'crest', x: 4, y: -100 },
    { key: 'shard', name: 'sh1', x: -34, y: -60 },
    { key: 'shard', name: 'sh2', x: 26, y: -42 },
  ],
  head: { x: 2, y: -104 },
  crop: { x: 0, y: -66, r: 46 },
  bits: [WISP.mid, WISP.shard],
};

// ---------- Thorn Beast (F11-19): a mossy hedgehog beast whose thorns bristle; it reflects ----------

const THORN = { light: 0xc0e0a0, base: 0x7fae6b, dark: 0x4a7a40, muzzle: 0xf4e6c8, muzzleDark: 0xcdb894, spike: 0x3f6a3a, tip: 0xe8f0c0, petal: 0xffb3c7, gold: 0xffd572 };
const thornbeast: MobArt = {
  id: 'thornbeast', w: 118, h: 104,
  parts: {
    spikes: {
      w: 104, h: 74, draw: (c) => {
        // thorns fanned over the back (centre near the bottom middle)
        const cx = 56;
        const cy = 70;
        const n = 11;
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < n; i++) {
            const an = Math.PI * (1.08 + (i / (n - 1)) * 0.92) + (pass ? 0.07 : 0);
            const r0 = 34 - pass * 2;
            const r1 = (pass ? 58 : 66) - (i % 2) * 6;
            const bx = cx + Math.cos(an) * r0;
            const by = cy + Math.sin(an) * r0 * 0.9;
            const tx = cx + Math.cos(an) * r1;
            const ty = cy + Math.sin(an) * r1 * 0.9;
            const px = -Math.sin(an) * 7;
            const py = Math.cos(an) * 7;
            shape(c, [{ x: bx - px, y: by - py }, { x: tx, y: ty }, { x: bx + px, y: by + py }], pass ? THORN.dark : THORN.spike, LINE, 2.4);
            shape(c, [{ x: bx + (tx - bx) * 0.62 - px * 0.32, y: by + (ty - by) * 0.62 - py * 0.32 }, { x: tx, y: ty }, { x: bx + (tx - bx) * 0.62 + px * 0.32, y: by + (ty - by) * 0.62 + py * 0.32 }], THORN.tip);
          }
        }
      },
    },
    feet: { w: 74, h: 14, draw: (c) => { for (const x of [16, 56]) ellipse(c, x, 7, 11, 5.5, THORN.dark, LINE, 2.4); } },
    body: {
      w: 92, h: 64, draw: (c) => {
        for (const s of [-1, 1]) ellipse(c, 34 + s * 12, 12, 6, 6, THORN.base, LINE, 2.4);
        c.beginPath();
        c.moveTo(14, 56);
        c.bezierCurveTo(2, 50, 4, 22, 22, 14);
        c.bezierCurveTo(40, 6, 74, 10, 84, 30);
        c.bezierCurveTo(92, 46, 82, 60, 64, 61);
        c.quadraticCurveTo(38, 63, 14, 56);
        c.closePath();
        c.fillStyle = jellyFill(c, 36, 30, 46, THORN.light, THORN.base, THORN.dark);
        c.fill();
        outline(c, 3.2);
        // the cream muzzle and belly on the front (left)
        ellipse(c, 22, 42, 17, 13, THORN.muzzle, LINE, 2.4);
        ellipse(c, 26, 46, 10, 6, rgba(0xffffff, 0.45));
        ellipse(c, 7, 39, 5, 4, LINE);
        ellipse(c, 5.5, 37.5, 1.6, 1.2, 'rgba(255,255,255,0.8)');
        ellipse(c, 40, 52, 14, 7, rgba(THORN.muzzleDark, 0.5));
        shine(c, 30, 22, 5, 2.8);
      },
    },
    paw: { w: 24, h: 20, draw: (c) => { ellipse(c, 13, 10, 9, 7.5, THORN.base, LINE, 2.4); for (const d of [-1, 0, 1]) shape(c, [{ x: 5, y: 10 + d * 4 - 1.5 }, { x: 0.5, y: 10 + d * 5 }, { x: 5, y: 10 + d * 4 + 1.5 }], THORN.muzzle, LINE, 1.2); } },
    flower: {
      w: 20, h: 20, draw: (c) => {
        for (let i = 0; i < 5; i++) {
          const an = (i / 5) * TAU - Math.PI / 2;
          ellipse(c, 10 + Math.cos(an) * 5, 10 + Math.sin(an) * 5, 4.2, 4.2, THORN.petal, LINE, 1.6);
        }
        ellipse(c, 10, 10, 3.4, 3.4, THORN.gold, LINE, 1.4);
      },
    },
    thorn: { w: 16, h: 6, draw: (c) => { shape(c, [{ x: 1, y: 3 }, { x: 15, y: 1 }, { x: 15, y: 5 }], THORN.spike, LINE, 1.2); shape(c, [{ x: 1, y: 3 }, { x: 6, y: 2.2 }, { x: 6, y: 3.8 }], THORN.tip); } },
  },
  face: { w: 40, h: 24, draw: (c, f) => paintFace(c, f, 40, 24, { gap: 8, r: 3.8, blush: true, my: 9 }) },
  layout: [
    { key: 'spikes', x: 10, y: -20, ox: 0.54, oy: 0.95 },
    { key: 'flower', x: 18, y: -74 },
    { key: 'feet', x: 2, y: 0, ox: 0.5, oy: 1 },
    { key: 'body', x: 0, y: -4, ox: 0.5, oy: 1 },
    { key: 'face', x: -18, y: -44 },
    { key: 'paw', x: -30, y: -12 },
  ],
  head: { x: -14, y: -76 },
  crop: { x: 2, y: -50, r: 56 },
  bits: [THORN.base, THORN.tip],
};

export const MOB_ART: Record<string, MobArt> = { slime, bat, spore, imp, boneknight, wisp, thornbeast };

// ---------- the whole monster in its rest pose (the dodge blur and the HTML portrait) ----------

function partOf(art: MobArt, s: Slot, face: MobFace): PartDef {
  return s.key === 'face' ? { w: art.face.w, h: art.face.h, draw: (c) => art.face.draw(c, face) } : art.parts[s.key];
}
/** paint every part at its rest place (the context's origin = the feet) */
export function paintWhole(c: Ctx, art: MobArt, face: MobFace = 'idle') {
  for (const s of art.layout) {
    if (s.hide) continue;
    const d = partOf(art, s, face);
    if (!d) continue;
    c.save();
    c.globalAlpha = s.a ?? 1;
    if (s.add) c.globalCompositeOperation = 'lighter';
    c.translate(s.x - (s.ox ?? 0.5) * d.w, s.y - (s.oy ?? 0.5) * d.h);
    d.draw(c);
    c.restore();
  }
}

const portraits = new Map<string, string>();
/** a small portrait (a PNG data URL, px square, painted once and kept), or '' where there is no canvas or no art */
export function mobPortrait(id: string, px = 96): string {
  const key = `${id}@${px}`;
  const got = portraits.get(key);
  if (got !== undefined) return got;
  const art = MOB_ART[id];
  let url = '';
  if (art && typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = cv.height = px;
    const c = cv.getContext('2d');
    if (c) {
      const k = px / (art.crop.r * 2);
      c.scale(k, k);
      c.translate(art.crop.r - art.crop.x, art.crop.r - art.crop.y);
      c.lineJoin = 'round';
      c.lineCap = 'round';
      paintWhole(c, art);
      try {
        url = cv.toDataURL('image/png');
      } catch {
        url = '';
      }
    }
  }
  portraits.set(key, url);
  return url;
}
