// The bosses' small portraits for the HTML screens (floor list, floor card, climb log, result, the panel beside the
// scene): the boss's own rig, built once on a little paper stage, posed at rest and painted into one small picture, as
// `mobPortrait` does for the common monsters. The stage stands in for the Phaser scene: it keeps the rig's images and
// Graphics calls as plain data and paints them with Canvas 2D, so the portrait always shows what the room shows and no
// boss is drawn twice in the code. The rig's textures live only while the portrait is painted.
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import { RIG_H, makeRig } from './bossRig';
import { type Ctx, type Pt, TAU, hex, rgba } from './rigKit';

/** the portrait's square on each boss: centre and half size (world units, feet at 0, 0; y up is negative) */
const CROP: Record<string, { x: number; y: number; r: number }> = {
  bigslime: { x: 0, y: -72, r: 96 },
  golem: { x: 0, y: -100, r: 106 },
  wraith: { x: -30, y: -108, r: 96 },
  hydra: { x: -16, y: -98, r: 106 },
};

/** painted once and read back once: no trip to the graphics card */
const CPU: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/** what every thing on the stage shares; the setters chain, as Phaser's do */
class Node {
  x = 0;
  y = 0;
  depth = 0;
  rot = 0;
  sx = 1;
  sy = 1;
  alpha = 1;
  visible = true;
  add_ = false;
  setPosition(x = 0, y = x) { this.x = x; this.y = y; return this; }
  setX(x: number) { this.x = x; return this; }
  setY(y: number) { this.y = y; return this; }
  setDepth(d: number) { this.depth = d; return this; }
  setRotation(r: number) { this.rot = r; return this; }
  setScale(x: number, y = x) { this.sx = x; this.sy = y; return this; }
  setAlpha(a: number) { this.alpha = a; return this; }
  setVisible(v: boolean) { this.visible = v; return this; }
  setBlendMode(m: string | number) { this.add_ = m === 'ADD' || m === 1; return this; }
  destroy() {}
  paint(c: Ctx) {
    if (!this.visible || this.alpha <= 0) return;
    c.save();
    c.translate(this.x, this.y);
    c.rotate(this.rot);
    c.scale(this.sx, this.sy);
    c.globalAlpha *= this.alpha;
    if (this.add_) c.globalCompositeOperation = 'lighter';
    this.draw(c);
    c.restore();
  }
  protected draw(_c: Ctx) {}
}

/** the widest glow a portrait keeps (world units) */
const ROOM_GLOW = 160;

class Img extends Node {
  private ox = 0.5;
  private oy = 0.5;
  private flip = false;
  private tint: number | null = null;
  private data = new Map<string, unknown>();
  constructor(private texs: Map<string, HTMLCanvasElement>, x: number, y: number, private key: string) {
    super();
    this.setPosition(x, y);
  }
  setOrigin(x: number, y = x) { this.ox = x; this.oy = y; return this; }
  setFlipX(f: boolean) { this.flip = f; return this; }
  setTexture(k: string) { this.key = k; return this; }
  setTint(t: number) { this.tint = t; return this; }
  clearTint() { this.tint = null; return this; }
  setData(k: string, v: unknown) { this.data.set(k, v); return this; }
  getData(k: string) { return this.data.get(k); }
  protected override draw(c: Ctx) {
    let src = this.texs.get(this.key);
    if (!src) return;
    // a glow as big as the boss lights its room; in a small square it is only a hazy box
    if (this.add_ && src.width * this.sx > ROOM_GLOW) return;
    if (this.tint !== null && this.tint !== 0xffffff) src = tinted(src, this.tint);
    if (this.flip) c.scale(-1, 1);
    // a flipped image keeps its origin: Phaser mirrors the frame inside its own box
    c.drawImage(src, -(this.flip ? 1 - this.ox : this.ox) * src.width, -this.oy * src.height);
  }
}
/** a copy of a texture multiplied by a colour */
function tinted(src: HTMLCanvasElement, t: number) {
  const cv = document.createElement('canvas');
  cv.width = src.width;
  cv.height = src.height;
  const c = cv.getContext('2d', CPU);
  if (!c) return src;
  c.drawImage(src, 0, 0);
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = hex(t);
  c.fillRect(0, 0, cv.width, cv.height);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(src, 0, 0);
  return cv;
}

class Box extends Node {
  private kids: Node[] = [];
  add(k: Node | Node[]) {
    this.kids.push(...(Array.isArray(k) ? k : [k]));
    return this;
  }
  protected override draw(c: Ctx) {
    for (const k of this.kids) k.paint(c);
  }
}

/** the Graphics calls Big Mama Slime makes, kept and replayed */
class Gfx extends Node {
  private ops: ((c: Ctx) => void)[] = [];
  private op(f: (c: Ctx) => void) {
    this.ops.push(f);
    return this;
  }
  clear() { this.ops = []; return this; }
  fillStyle(col: number, a = 1) { return this.op((c) => { c.fillStyle = rgba(col, a); }); }
  lineStyle(w: number, col: number, a = 1) { return this.op((c) => { c.lineWidth = w; c.strokeStyle = rgba(col, a); }); }
  private poly(pts: Pt[], close: boolean, fill: boolean) {
    return this.op((c) => {
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      if (close) c.closePath();
      if (fill) c.fill();
      else c.stroke();
    });
  }
  private oval(x: number, y: number, rx: number, ry: number, fill: boolean) {
    return this.op((c) => {
      c.beginPath();
      c.ellipse(x, y, Math.abs(rx), Math.abs(ry), 0, 0, TAU);
      if (fill) c.fill();
      else c.stroke();
    });
  }
  fillPoints(pts: Pt[], close = false) { return this.poly(pts, close, true); }
  strokePoints(pts: Pt[], close = false) { return this.poly(pts, close, false); }
  fillEllipse(x: number, y: number, w: number, h: number) { return this.oval(x, y, w / 2, h / 2, true); }
  strokeEllipse(x: number, y: number, w: number, h: number) { return this.oval(x, y, w / 2, h / 2, false); }
  fillCircle(x: number, y: number, r: number) { return this.oval(x, y, r, r, true); }
  strokeCircle(x: number, y: number, r: number) { return this.oval(x, y, r, r, false); }
  fillRect(x: number, y: number, w: number, h: number) { return this.op((c) => c.fillRect(x, y, w, h)); }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) { return this.poly([{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }], true, true); }
  lineBetween(x0: number, y0: number, x1: number, y1: number) { return this.poly([{ x: x0, y: y0 }, { x: x1, y: y1 }], false, false); }
  beginPath() { return this.op((c) => c.beginPath()); }
  moveTo(x: number, y: number) { return this.op((c) => c.moveTo(x, y)); }
  lineTo(x: number, y: number) { return this.op((c) => c.lineTo(x, y)); }
  arc(x: number, y: number, r: number, a0: number, a1: number) { return this.op((c) => c.arc(x, y, r, a0, a1)); }
  strokePath() { return this.op((c) => c.stroke()); }
  protected override draw(c: Ctx) {
    for (const f of this.ops) f(c);
  }
}

/** moods, props and effects the resting pose never shows: their textures are not painted */
const SKIP = /_(face|head)_(?!idle$)|_(bird|crack|spike|chunk|chunkhead|crystal|chip|shard|spiral|slash|ring|wisp|egg|puddle|glob)(_|$)/;

/** the stand-in scene, and how to paint what is on it */
function stage() {
  const texs = new Map<string, HTMLCanvasElement>();
  const roots: Node[] = [];
  const put = <T extends Node>(n: T) => {
    roots.push(n);
    return n;
  };
  const scene = {
    textures: {
      exists: (k: string) => texs.has(k),
      createCanvas: (k: string, w: number, h: number) => {
        if (SKIP.test(k)) return null;
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const c = cv.getContext('2d', CPU);
        if (!c) return null;
        texs.set(k, cv);
        return { getContext: () => c, refresh: () => {} };
      },
    },
    add: {
      container: (x: number, y: number) => put(new Box()).setPosition(x, y),
      image: (x: number, y: number, k: string) => put(new Img(texs, x, y, k)),
      graphics: () => put(new Gfx()),
    },
    tweens: { killTweensOf: () => {}, add: () => {} },
    time: { delayedCall: () => {} },
  };
  const paint = (c: Ctx) => {
    // an image stands on the stage itself until a container takes it: paint the containers and Graphics
    for (const n of roots.filter((r) => !(r instanceof Img)).sort((a, b) => a.depth - b.depth)) n.paint(c);
  };
  return { scene: scene as unknown as Phaser.Scene, texs, paint };
}

const portraits = new Map<string, string>();
/** a boss's portrait (a data URL, px × px), painted the first time it is asked for; '' when it is not a boss */
export function bossPortrait(id: string, px = 96): string {
  const key = `${id}@${px}`;
  const got = portraits.get(key);
  if (got !== undefined) return got;
  const crop = CROP[id];
  let url = '';
  if (crop && typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = cv.height = px;
    const c = cv.getContext('2d', CPU);
    const st = stage();
    const rig = makeRig(id, st.scene, RIG_H[id], 1, true);
    if (c && rig) {
      // half a second at rest, so every spring has settled (before the first blink)
      for (let i = 0; i < 30; i++) rig.update(1000 / 60, { x: 0, y: 0, rot: 0, alpha: 1, visible: true, tint: null }, -160, false, false);
      const k = px / (crop.r * 2);
      c.scale(k, k);
      c.translate(crop.r - crop.x, crop.r - crop.y);
      c.lineJoin = 'round';
      c.lineCap = 'round';
      st.paint(c);
      try {
        url = cv.toDataURL('image/png');
      } catch {
        url = '';
      }
      rig.destroy();
    }
  }
  portraits.set(key, url);
  return url;
}
