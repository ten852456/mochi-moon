// Moon Hydra (F20 grand boss): a baked-texture rig (rigKit.ts, docs/design/RIGS.md) in the style of Big Mama Slime.
// A round blue serpent body with a pale belly and a curled tail; three long necks (each a chain of baked segments laid
// along a curve) carry horned heads with a crescent moon on the forehead (a head texture per mood), each on its own spring
// so they sway, lag and look at the front hero. A hatchling peeks out of a moon egg beside it and copies its moods.
// - Enter: the heads are tucked down; they rear up one by one with a hiss.
// - Bite: one head strikes the front hero; every head grown by Regrow joins the bite (the fight adds a hit per new head).
// - Venom Spit: the heads rear back and spit green globs in arcs at everyone; the globs splash into fizzing puddles.
// - Wind-up (Triple Bite): three heads rear high with open mouths and red eyes, the moon marks glow, it trembles.
// - Break / interrupt: the heads droop to the floor with spiral eyes, swaying.
// - Triple Bite (cut-scene): three heads strike the front hero one after another.
// - Regrow (cut-scene): it roars, a new neck bursts out of its back and a head grows (up to 5), moonlight heals it.
// - Hurt: a head recoils. Beaten: the heads flop to the floor one by one, the hatchling cries.
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import { type Ctx, type Pt, RigBase, S, type Spring2, TAU, type UltCtx, arc, bake, clamp, ellipse, line, lumpy, rgba, rnd, shape, spiralPath, spring2 } from './rigKit';

const COL = {
  base: 0x6b8fd6, dark: 0x3a568f, light: 0xa9c4f5, belly: 0xe8eefc, bellyLine: 0xb8c6e6, line: 0x18203a, horn: 0xf2e6c8, hornDark: 0xb8a67a,
  moon: 0xfff3b0, eye: 0xffe07a, eyeHot: 0xff4a5a, mouth: 0x3a1030, tongue: 0xff7a9a, venom: 0x8fe07a, venomDark: 0x4f9a40, egg: 0xf4efe0, eggSpot: 0xc8d4f0,
  white: 0xffffff, ink: 0x14101c,
};
const FACES = ['idle', 'blink', 'angry', 'hurt', 'roar', 'happy', 'dead', 'dizzy'] as const;
type Face = (typeof FACES)[number];
const SEGS = 12;
const MAX_HEADS = 5;
interface Act { kind: 'bite' | 'spit' | 'triple' | 'regrow' | 'enter'; t0: number; ms: number; step: number; target?: Pt; targets?: Pt[]; heads?: number[]; onLand?: () => void }
interface Head {
  sp: Spring2;
  segs: Phaser.GameObjects.Image[];
  /** the outline discs under the segments */
  outs: Phaser.GameObjects.Image[];
  img: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
  spirals: Phaser.GameObjects.Image[];
  /** where its neck leaves the body (local) */
  bx: number;
  by: number;
  /** its rest place (local) */
  rx: number;
  ry: number;
  /** 0..1: grown (Regrow), 0 = not there yet */
  grow: number;
  phase: number;
  face: Face;
  faceUntil: number;
  recoil: number;
  /** dead: when it flops */
  flopAt: number;
}

export class HydraBoss extends RigBase {
  private W: number;
  private H: number;
  private k: string;
  private shadow: Phaser.GameObjects.Image;
  private glow: Phaser.GameObjects.Image;
  private bodyImg: Phaser.GameObjects.Image;
  private heads: Head[] = [];
  private count = 3;
  private egg: Phaser.GameObjects.Image;
  private baby = { lift: 0, v: 0, next: 900, mood: 'idle' as 'idle' | 'cheer' | 'hide' | 'sad', until: 0 };
  /** 0..1: heads tucked down (before the entrance) */
  tuck = 0;
  /** 0..1: wind-up (three heads rear back) */
  wind = 0;
  private act: Act | null = null;
  private biter = 0;

  constructor(scene: Phaser.Scene, h: number, depth: number, portrait = false) {
    super(scene, h, depth, portrait);
    this.H = h;
    this.W = h;
    this.k = `hyd${Math.round(h)}`;
    this.sqK = 150;
    this.bakeAll();
    const W = this.W;
    const H = this.H;
    const k = this.k;
    this.shadow = scene.add.image(0, 0, 'rig_shadow').setTint(0x000000);
    this.under.add(this.shadow);
    this.glow = scene.add.image(0, -H * 0.6, 'rig_glow').setBlendMode('ADD').setTint(0xff3355).setVisible(false);
    this.bodyImg = scene.add.image(W * 0.08, 0, `${k}_body`).setOrigin(0.5, 1).setScale(S);
    this.body.add([this.glow, this.bodyImg]);
    this.tinted.push(this.bodyImg);
    // the heads: made up to 5 once; the 4th and 5th wait (grow 0) until Regrow
    const layout = this.layout(MAX_HEADS);
    for (let i = 0; i < MAX_HEADS; i++) {
      const L = layout[i];
      const segs: Phaser.GameObjects.Image[] = [];
      const outs: Phaser.GameObjects.Image[] = [];
      for (let s = 0; s < SEGS; s++) {
        outs.push(scene.add.image(0, 0, `${k}_seg_o`).setScale(S));
        segs.push(scene.add.image(0, 0, `${k}_seg`).setScale(S));
      }
      const img = scene.add.image(0, 0, `${k}_head_idle`).setOrigin(0.72, 0.55).setScale(S);
      const glow = scene.add.image(0, 0, 'rig_glow').setBlendMode('ADD').setTint(COL.moon).setVisible(false);
      const spirals = [scene.add.image(0, 0, `${k}_spiral`).setScale(S).setVisible(false), scene.add.image(0, 0, `${k}_spiral`).setScale(S).setVisible(false)];
      const hd: Head = { sp: { x: L.rx, y: L.ry, vx: 0, vy: 0 }, segs, outs, img, glow, spirals, bx: L.bx, by: L.by, rx: L.rx, ry: L.ry, grow: i < 3 ? 1 : 0, phase: i * 1.7, face: 'idle', faceUntil: 0, recoil: 0, flopAt: 0 };
      this.heads.push(hd);
      this.tinted.push(...segs, img);
    }
    // draw order: the back heads (right) first
    for (const i of [4, 2, 1, 3, 0]) {
      const hd = this.heads[i];
      this.body.add([...hd.outs, ...hd.segs, hd.glow, hd.img, ...hd.spirals]);
    }
    this.relayout();
    this.egg = scene.add.image(0, 0, `${k}_egg_idle`).setOrigin(0.5, 1).setScale(S);
    this.pets.add(this.egg);
    if (portrait) this.egg.setVisible(false);
  }

  /** where each neck starts and each head rests, for n heads (local) */
  private layout(n: number) {
    const W = this.W;
    const H = this.H;
    const out: { bx: number; by: number; rx: number; ry: number }[] = [];
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0.5 : i / (n - 1);
      out.push({ bx: -W * 0.16 + f * W * 0.34, by: -H * 0.4 - Math.sin(f * Math.PI) * H * 0.06, rx: -W * 0.44 + f * W * 0.62, ry: -H * 0.66 - f * H * 0.2 - Math.sin(f * Math.PI) * H * 0.1 });
    }
    return out;
  }

  /** spread the grown heads (the order on screen: 0 front … count-1 back) */
  private relayout() {
    const L = this.layout(this.count);
    for (let i = 0; i < this.count; i++) {
      const hd = this.heads[i];
      hd.bx = L[i].bx;
      hd.by = L[i].by;
      hd.rx = L[i].rx;
      hd.ry = L[i].ry;
    }
  }

  // ---------- baking ----------

  private bakeAll() {
    const sc = this.scene;
    const W = this.W;
    const H = this.H;
    const k = this.k;
    if (sc.textures.exists(`${k}_egg_sad`)) return;
    // body: a round belly, scales, a curled tail (origin bottom middle)
    const bw = W * 0.86;
    const bh = H * 0.56;
    bake(sc, `${k}_body`, bw, bh, (c) => {
      const cx = bw * 0.46;
      const cy = bh * 0.58;
      // tail curling behind to the right
      c.beginPath();
      c.moveTo(cx + W * 0.2, cy + H * 0.1);
      c.quadraticCurveTo(bw * 0.98, bh * 0.98, bw * 0.95, bh * 0.55);
      c.quadraticCurveTo(bw * 0.93, bh * 0.32, bw * 0.84, bh * 0.38);
      c.lineWidth = 16;
      c.strokeStyle = '#18203a';
      c.stroke();
      c.lineWidth = 11;
      c.strokeStyle = rgba(COL.base, 1);
      c.stroke();
      shape(c, [{ x: bw * 0.84, y: bh * 0.3 }, { x: bw * 0.79, y: bh * 0.43 }, { x: bw * 0.9, y: bh * 0.4 }], COL.light, COL.line, 2);
      const pts = lumpy(cx, cy, W * 0.34, H * 0.27, 4, 26, 0.85, 0.02);
      shape(c, pts, COL.dark);
      shape(c, pts.map((p) => ({ x: cx + (p.x - cx) * 0.93 - 2, y: cy + (p.y - cy) * 0.9 - 3 })), COL.base);
      // scales
      for (let r = 0; r < 3; r++) {
        for (let q = 0; q < 6; q++) {
          const x = cx - W * 0.2 + q * W * 0.075 + (r % 2) * W * 0.035;
          const y = cy - H * 0.2 + r * H * 0.06;
          arc(c, x, y, W * 0.03, 0.2, Math.PI - 0.2, rgba(COL.dark, 0.6), 1.6);
        }
      }
      // belly
      ellipse(c, cx - W * 0.06, cy + H * 0.06, W * 0.2, H * 0.17, COL.belly);
      for (let q = -2; q <= 2; q++) arc(c, cx - W * 0.06, cy + H * 0.06 + q * H * 0.045 - H * 0.08, W * 0.17 - Math.abs(q) * W * 0.025, 0.25, Math.PI - 0.25, COL.bellyLine, 1.4);
      // little moon spots on the back
      for (const [x, y] of [[0.12, -0.17], [0.2, -0.08], [0.02, -0.21]]) ellipse(c, cx + x * W, cy + y * H, 3.5, 3.5, rgba(COL.moon, 0.85));
      shape(c, pts, null, COL.line, 3);
      // stubby feet
      for (const fx of [-0.2, 0.12]) ellipse(c, cx + fx * W, bh - 6, W * 0.07, 6, COL.dark, COL.line, 2.5);
    });
    // a neck segment
    bake(sc, `${k}_seg`, 30, 30, (c) => {
      // fill only: the outline is its own disc under every segment, so the neck reads as one smooth tube
      ellipse(c, 15, 15, 12.2, 12.2, COL.base);
      ellipse(c, 11, 19, 7, 6, COL.belly);
      arc(c, 17, 11, 6, Math.PI * 1.1, Math.PI * 1.7, COL.light, 2);
    });
    bake(sc, `${k}_seg_o`, 30, 30, (c) => ellipse(c, 15, 15, 14.5, 14.5, COL.line));
    for (const f of FACES) bake(sc, `${k}_head_${f}`, W * 0.34, H * 0.26, (c) => this.paintHead(c, f));
    bake(sc, `${k}_spiral`, 12, 12, (c) => spiralPath(c, 6, 6, 4.6, COL.eye, 1.6));
    bake(sc, `${k}_glob`, 14, 14, (c) => {
      ellipse(c, 7, 7, 5.5, 5.5, COL.venom, COL.venomDark, 1.5);
      ellipse(c, 5.5, 5.5, 1.8, 1.8, 'rgba(255,255,255,0.7)');
    });
    bake(sc, `${k}_puddle`, 40, 12, (c) => {
      ellipse(c, 20, 6, 18, 4.5, rgba(COL.venomDark, 0.85));
      ellipse(c, 16, 5, 7, 1.6, rgba(COL.venom, 0.8));
      ellipse(c, 27, 6, 2, 1.5, rgba(0xffffff, 0.6));
    });
    for (const m of ['idle', 'cheer', 'hide', 'sad'] as const) bake(sc, `${k}_egg_${m}`, 34, 36, (c) => paintEgg(c, m));
  }

  /** a head facing left; the neck joins at (0.72, 0.55) of the texture */
  private paintHead(c: Ctx, f: Face) {
    const w = this.W * 0.34;
    const h = this.H * 0.26;
    const jx = w * 0.72;
    const jy = h * 0.55;
    const hot = f === 'angry' || f === 'roar';
    const open = f === 'roar' || f === 'hurt';
    // horns behind
    for (const [dx, len] of [[0.02, 0.9], [-0.1, 0.75]]) {
      shape(c, [{ x: jx + dx * w - 4, y: jy - h * 0.22 }, { x: jx + dx * w + w * 0.18, y: jy - h * 0.22 - h * 0.42 * len }, { x: jx + dx * w + 5, y: jy - h * 0.1 }], COL.horn, COL.line, 2);
    }
    // the skull and snout (lower jaw drops when it roars)
    const skull: Pt[] = [
      { x: jx + w * 0.12, y: jy - h * 0.05 }, { x: jx + w * 0.04, y: jy - h * 0.3 }, { x: jx - w * 0.22, y: jy - h * 0.34 }, { x: jx - w * 0.48, y: jy - h * 0.2 },
      { x: jx - w * 0.66, y: jy - h * 0.12 }, { x: jx - w * 0.68, y: jy + h * 0.02 }, { x: jx - w * 0.3, y: jy + h * 0.06 }, { x: jx + w * 0.1, y: jy + h * 0.14 },
    ];
    const jawDrop = open ? h * 0.18 : 0;
    const jaw: Pt[] = [{ x: jx + w * 0.08, y: jy + h * 0.1 }, { x: jx - w * 0.3, y: jy + h * 0.04 + jawDrop * 0.6 }, { x: jx - w * 0.6, y: jy + h * 0.06 + jawDrop }, { x: jx - w * 0.56, y: jy + h * 0.18 + jawDrop }, { x: jx - w * 0.2, y: jy + h * 0.26 + jawDrop * 0.4 }, { x: jx + w * 0.1, y: jy + h * 0.24 }];
    if (open) {
      shape(c, [skull[5], skull[6], jaw[1], jaw[2]], COL.mouth);
      ellipse(c, jx - w * 0.4, jy + h * 0.1 + jawDrop * 0.6, w * 0.12, h * 0.05, COL.tongue);
      for (let q = 0; q < 3; q++) shape(c, [{ x: jx - w * (0.6 - q * 0.12), y: jy + h * 0.03 }, { x: jx - w * (0.56 - q * 0.12), y: jy + h * 0.03 }, { x: jx - w * (0.58 - q * 0.12), y: jy + h * 0.11 }], COL.white);
    }
    shape(c, jaw, COL.belly, COL.line, 2.5);
    shape(c, skull, COL.base, COL.line, 3);
    ellipse(c, jx - w * 0.2, jy - h * 0.2, w * 0.12, h * 0.05, rgba(COL.light, 0.8));
    // nostril and the crescent moon on the forehead
    ellipse(c, jx - w * 0.6, jy - h * 0.08, 1.8, 1.4, COL.line);
    c.beginPath();
    c.arc(jx - w * 0.08, jy - h * 0.2, h * 0.07, 0, TAU);
    c.arc(jx - w * 0.06, jy - h * 0.22, h * 0.06, TAU, 0, true);
    c.fillStyle = rgba(COL.moon, 1);
    c.fill('evenodd');
    // the eye
    const ex = jx - w * 0.3;
    const ey = jy - h * 0.15;
    const r = h * 0.085;
    const col = hot ? COL.eyeHot : COL.eye;
    if (f === 'dead') {
      line(c, [{ x: ex - r, y: ey - r }, { x: ex + r, y: ey + r }], COL.line, 2.2);
      line(c, [{ x: ex - r, y: ey + r }, { x: ex + r, y: ey - r }], COL.line, 2.2);
    } else if (f === 'blink') line(c, [{ x: ex - r, y: ey }, { x: ex + r, y: ey }], COL.line, 2.4);
    else if (f === 'hurt') line(c, [{ x: ex + r, y: ey - r * 0.8 }, { x: ex - r * 0.6, y: ey }, { x: ex + r, y: ey + r * 0.8 }], COL.line, 2.4);
    else if (f === 'happy') arc(c, ex, ey + r * 0.5, r, Math.PI * 1.15, Math.PI * 1.85, COL.line, 2.4);
    else if (f === 'dizzy') ellipse(c, ex, ey, r * 1.1, r * 1.1, COL.white, COL.line, 1.5);
    else {
      ellipse(c, ex, ey, r * 1.15, r * 1.15, col, COL.line, 1.8);
      // a slit pupil
      ellipse(c, ex - 0.5, ey, r * 0.28, r * (hot ? 0.95 : 0.8), COL.ink);
      ellipse(c, ex - r * 0.35, ey - r * 0.4, r * 0.3, r * 0.3, 'rgba(255,255,255,0.9)');
    }
    // the brow: angry slants down to the snout
    if (hot) line(c, [{ x: ex - r * 1.6, y: ey - r * 0.9 }, { x: ex + r * 1.4, y: ey - r * 2 }], COL.line, 3);
    else line(c, [{ x: ex - r * 1.2, y: ey - r * 1.6 }, { x: ex + r * 1.2, y: ey - r * 1.8 }], rgba(COL.dark, 0.9), 2.4);
    if (f === 'happy' || f === 'idle' || f === 'blink') ellipse(c, ex + r * 0.3, ey + r * 1.6, r * 0.9, r * 0.45, 'rgba(255,143,176,0.45)');
  }

  // ---------- moves ----------

  /** the heads tucked down behind the body */
  hide() {
    this.tuck = 1;
  }

  /** the heads rear up one by one with a hiss */
  enter() {
    this.hidden = false;
    this.act = { kind: 'enter', t0: this.time, ms: 900, step: 0 };
    this.scene.tweens.add({ targets: this, tuck: 0, duration: 650, ease: 'Back.easeOut' });
  }

  roar() {
    this.allMood('roar', 900);
    this.sqV -= 3;
    this.shakeUntil = this.time + 400;
    this.babyMood('cheer', 900);
  }

  hurt(big: boolean) {
    if (this.dead) return;
    this.sqV = Math.min(this.sqV + (big ? 2 : 0.7), 3.5);
    const hd = this.heads[Math.floor(Math.random() * this.count)];
    hd.sp.vx += big ? 260 : 110;
    hd.sp.vy -= big ? 120 : 40;
    if (!this.dizzyNow()) this.headMood(hd, 'hurt', big ? 400 : 220);
    if (big) this.babyMood('hide', 700);
  }

  attack(id: string, targets: Pt[]) {
    if (this.dead) return;
    if (id === 'spit') {
      this.act = { kind: 'spit', t0: this.time, ms: 700, step: 0, targets };
      this.allMood('angry', 500);
      this.babyMood('cheer', 700);
    } else {
      // Bite: one head, plus one per head grown by Regrow
      const n = clamp(this.count - 2, 1, this.count);
      const heads: number[] = [];
      for (let i = 0; i < n; i++) heads.push((this.biter + i) % this.count);
      this.biter = (this.biter + 1) % this.count;
      this.act = { kind: 'bite', t0: this.time, ms: 420 + (n - 1) * 110, step: 0, target: targets[0], heads };
    }
  }

  windup(ms: number) {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.scene.tweens.add({ targets: this, wind: 1, duration: Math.max(140, ms * 0.3), ease: 'Back.easeOut' });
    for (let i = 0; i < Math.min(3, this.count); i++) this.headMood(this.heads[i], 'roar', ms + 200);
    this.shakeUntil = this.time + ms;
    this.shakeAmt = 1.6;
    this.babyMood('cheer', ms);
  }

  dizzy(ms: number) {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.scene.tweens.add({ targets: this, wind: 0, duration: 200 });
    this.act = null;
    this.dizzyUntil = this.time + ms;
    for (const hd of this.heads) {
      hd.face = 'dizzy';
      hd.faceUntil = this.time + ms;
      hd.sp.vy += 200;
    }
    this.sqV += 3;
    this.babyMood('hide', ms * 0.6);
  }

  recover() {
    this.dizzyUntil = 0;
    this.allMood('angry', 700);
    this.sqV -= 3;
    for (const hd of this.heads) hd.sp.vy -= 300;
  }

  /** Triple Bite (three heads strike in turn) or Regrow (a new head grows, up to 5) */
  ult(id: string, ctx: UltCtx, ms: number, onLand: () => void) {
    if (this.dead) return onLand();
    this.scene.tweens.killTweensOf(this);
    this.wind = 0;
    if (id === 'regrow') {
      this.act = { kind: 'regrow', t0: this.time, ms, step: 0, onLand };
      this.allMood('roar', ms * 0.4);
    } else {
      this.act = { kind: 'triple', t0: this.time, ms, step: 0, target: ctx.targets[0] ?? { x: ctx.teamX, y: ctx.floorY - 30 }, onLand };
      this.allMood('angry', ms);
    }
    this.babyMood('cheer', ms);
  }

  /** beaten: the heads flop to the floor one by one, the hatchling cries */
  die() {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.dead = true;
    this.act = null;
    this.wind = 0;
    for (let i = 0; i < this.count; i++) {
      const hd = this.heads[i];
      hd.face = 'dead';
      hd.faceUntil = 1e12;
      hd.flopAt = this.time + i * 220;
    }
    this.sqV += 4;
    this.baby.mood = 'sad';
    this.baby.until = 1e12;
  }

  portraitFace() {
    this.allMood('roar', 1e12);
    this.wind = 0.6;
  }

  // ---------- helpers ----------

  private headMood(hd: Head, f: Face, ms: number) {
    if (this.dead) return;
    hd.face = f;
    hd.faceUntil = this.time + ms;
  }

  private allMood(f: Face, ms: number) {
    for (const hd of this.heads) this.headMood(hd, f, ms);
  }

  private babyMood(m: 'cheer' | 'hide', ms: number) {
    const b = this.baby;
    if (b.mood === 'sad') return;
    b.mood = m;
    b.until = this.time + ms;
    if (m === 'cheer' && b.lift <= 0) b.v = 260;
  }

  /** the mouth of head i (world) */
  private mouth(i: number): Pt {
    const hd = this.heads[i];
    return { x: this.wx(hd.sp.x - this.W * 0.2), y: this.wy(hd.sp.y + this.H * 0.02) };
  }

  // ---------- scripted moves and physics ----------

  protected override restFace() {
    return 'idle';
  }

  protected override script() {
    const a = this.act;
    if (!a) return;
    const p = (this.time - a.t0) / a.ms;
    if (a.kind === 'enter') {
      const n = Math.floor(p * 4);
      if (n > a.step && n <= this.count) {
        a.step = n;
        const hd = this.heads[n - 1];
        this.headMood(hd, 'roar', 500);
        hd.sp.vy -= 300;
      }
    } else if (a.kind === 'spit' && a.targets) {
      if (a.step === 0 && p > 0.4) {
        a.step = 1;
        // every head spits globs at the targets
        for (let i = 0; i < this.count; i++) {
          const m = this.mouth(i);
          this.headMood(this.heads[i], 'roar', 300);
          for (const tg of a.targets) {
            const T = 0.42 + i * 0.04;
            const dx = tg.x + rnd(-12, 12) - m.x;
            const dy = tg.y + rnd(-10, 10) - m.y;
            this.pool.spawn(`${this.k}_glob`, m.x, m.y, dx / T, (dy - 0.5 * 1900 * T * T) / T, { max: 1500, size: rnd(0.8, 1.2), ground: this.pose.y + rnd(-4, 6), land: 1 });
          }
        }
      }
    } else if (a.kind === 'triple' && a.target) {
      for (let q = 0; q < 3; q++) {
        const at = 0.2 + q * 0.22;
        if (a.step === q && p > at + 0.1) {
          a.step = q + 1;
          for (let i = 0; i < 5; i++) {
            const an = rnd(0, TAU);
            this.pool.spawn('rig_star', a.target.x + 6, a.target.y, Math.cos(an) * 160, Math.sin(an) * 160, { g: 0, max: 280, size: rnd(0.5, 0.9), add: true, tint: 0xd8e4ff });
          }
          if (!this.portrait) this.scene.cameras.main.shake(120, 0.008);
        }
      }
      if (p > 0.8 && a.onLand) {
        a.onLand();
        a.onLand = undefined;
        this.allMood('happy', 400);
      }
    } else if (a.kind === 'regrow') {
      if (a.step === 0 && p > 0.3 && this.count < MAX_HEADS) {
        a.step = 1;
        const hd = this.heads[this.count];
        this.count++;
        this.relayout();
        hd.sp.x = hd.bx;
        hd.sp.y = hd.by;
        hd.face = 'roar';
        hd.faceUntil = this.time + 900;
        this.scene.tweens.add({ targets: hd, grow: 1, duration: a.ms * 0.35, ease: 'Back.easeOut' });
        const x = this.wx(hd.bx);
        const y = this.wy(hd.by);
        for (let i = 0; i < 12; i++) {
          const an = rnd(-Math.PI, 0);
          this.pool.spawn('rig_puff', x, y, Math.cos(an) * rnd(60, 160), Math.sin(an) * rnd(60, 200), { g: 200, max: 600, size: rnd(0.5, 0.9), tint: COL.light, alpha: 0.7 });
        }
      }
      if (p > 0.7 && a.onLand) {
        const x = this.wx(0);
        const y = this.wy(-this.H * 0.55);
        for (let i = 0; i < 16; i++) {
          const an = rnd(0, TAU);
          this.pool.spawn('rig_star', x + Math.cos(an) * this.W * 0.3, y + Math.sin(an) * this.H * 0.3, 0, -rnd(30, 80), { g: 0, max: rnd(500, 900), size: rnd(0.35, 0.7), tint: i % 2 ? 0x8ff0c8 : COL.moon, add: true });
        }
        this.allMood('happy', a.ms * 0.3);
        a.onLand();
        a.onLand = undefined;
      }
    }
    if (p >= 1) this.act = null;
  }

  protected override step(s: number) {
    const W = this.W;
    const H = this.H;
    const a = this.act;
    const p = a ? (this.time - a.t0) / a.ms : 0;
    const dz = this.dizzyNow();
    for (let i = 0; i < MAX_HEADS; i++) {
      const hd = this.heads[i];
      if (i >= this.count) continue;
      let gx = hd.rx + Math.sin(this.t * 1.3 + hd.phase) * 5 + this.look * 4;
      let gy = hd.ry + Math.sin(this.t * 1.7 + hd.phase) * 4;
      let k = 90;
      if (this.dead) {
        if (this.time > hd.flopAt) {
          gx = hd.rx * 1.1 - W * 0.05;
          gy = -H * 0.06;
        }
      } else if (dz && !(a && (a.kind === 'triple' || a.kind === 'regrow'))) {
        gx = hd.rx * 0.9 - W * 0.04;
        gy = -H * 0.14 + Math.sin(this.t * 2.5 + hd.phase) * 6;
        k = 50;
      } else if (this.tuck > 0) {
        gx = hd.bx + (gx - hd.bx) * (1 - this.tuck);
        gy = hd.by + H * 0.05 + (gy - hd.by - H * 0.05) * (1 - this.tuck);
      }
      if (!this.dead && a && (!dz || a.kind === 'triple' || a.kind === 'regrow')) {
        if (a.kind === 'bite' && a.target && a.heads?.includes(i)) {
          const off = a.heads.indexOf(i) * 110 / a.ms;
          const q = p - off;
          if (q > 0 && q < 0.12) {
            gx = hd.rx + W * 0.1;
            gy = hd.ry - H * 0.08;
            this.headMood(hd, 'roar', 200);
          } else if (q >= 0.12 && q < 0.42) {
            gx = this.lx(a.target.x + W * 0.16);
            gy = this.ly(a.target.y);
            k = 420;
            if (q > 0.3) this.headMood(hd, 'angry', 250);
          }
        } else if (a.kind === 'spit') {
          if (p < 0.4) {
            gx = hd.rx + W * 0.1;
            gy = hd.ry - H * 0.1;
          } else if (p < 0.6) {
            gx = hd.rx - W * 0.06;
            gy = hd.ry + H * 0.02;
            k = 300;
          }
        } else if (a.kind === 'triple' && a.target && i < 3) {
          const at = 0.2 + i * 0.22;
          if (p < at) {
            gx = hd.rx + W * 0.12;
            gy = hd.ry - H * 0.14;
            this.headMood(hd, 'roar', 200);
          } else if (p < at + 0.16) {
            gx = this.lx(a.target.x + W * 0.16);
            gy = this.ly(a.target.y + (i - 1) * 10);
            k = 480;
            this.headMood(hd, 'angry', 300);
          }
        } else if (a.kind === 'regrow' && p < 0.6) {
          gy -= H * 0.06;
        }
      }
      if (this.wind > 0.02 && i < 3 && !dz) {
        gx += (W * 0.14 - Math.sin(this.t * 24 + i) * 2) * this.wind;
        gy -= H * 0.14 * this.wind;
      }
      spring2(hd.sp, gx, gy, k, k > 200 ? 24 : 12, s);
      if (this.time > hd.faceUntil && !this.dead) hd.face = dz ? 'dizzy' : 'idle';
    }
    // the hatchling
    const b = this.baby;
    b.v -= 1900 * s;
    b.lift = Math.max(0, b.lift + b.v * s);
    if (b.lift === 0) b.v = 0;
    if (b.mood !== 'sad' && this.time > b.until) b.mood = 'idle';
    if (this.time > b.next && b.lift === 0 && b.mood !== 'sad' && b.mood !== 'hide') {
      b.v = b.mood === 'cheer' ? 280 : 140;
      b.next = this.time + (b.mood === 'cheer' ? 320 : 1400 + Math.random() * 1600);
    }
  }

  private pooled = false;

  // ---------- each frame: transforms only ----------

  protected render() {
    const W = this.W;
    const H = this.H;
    const k = this.k;
    const t = this.t;
    if (!this.pooled) {
      // venom globs splash into puddles
      this.pooled = true;
      this.pool.onLand = (q) => {
        if (q.land === 1) this.pool.spawn(`${this.k}_puddle`, q.x, q.ground + 2, 0, 0, { g: 0, max: rnd(1400, 2200), size: rnd(0.6, 1), stick: true });
      };
    }
    this.shadow.setVisible(!this.portrait).setPosition(this.pose.x + W * 0.06, this.pose.y + 2).setScale((W * 0.95) / 64, 20 / 16).setAlpha(0.38);
    const g = this.wind * (0.6 + 0.4 * Math.sin(t * 14));
    this.glow.setVisible(g > 0.02).setScale((W * 1.4) / 64, (H * 1.2) / 64).setAlpha(0.5 * g);
    for (let i = 0; i < MAX_HEADS; i++) {
      const hd = this.heads[i];
      const on = i < this.count && hd.grow > 0.01;
      const gr = hd.grow;
      for (const sg of hd.segs) sg.setVisible(on);
      for (const sg of hd.outs) sg.setVisible(on);
      hd.img.setVisible(on);
      hd.glow.setVisible(on && (this.wind > 0.05 || hd.face === 'roar'));
      if (!on) {
        for (const sp of hd.spirals) sp.setVisible(false);
        continue;
      }
      // the neck: a curve from its base to the head, bending up first
      const hx = hd.bx + (hd.sp.x - hd.bx) * gr;
      const hy = hd.by + (hd.sp.y - hd.by) * gr;
      const cx = hd.bx + (hx - hd.bx) * 0.15;
      const cy = Math.min(hd.by, hy) - H * 0.1 * gr;
      for (let s = 0; s < SEGS; s++) {
        const u = (s + 1) / (SEGS + 1);
        const x = (1 - u) * (1 - u) * hd.bx + 2 * (1 - u) * u * cx + u * u * hx;
        const y = (1 - u) * (1 - u) * hd.by + 2 * (1 - u) * u * cy + u * u * hy;
        const size = (1.3 - u * 0.45) * (W / 184) * (0.4 + 0.6 * gr);
        hd.segs[s].setPosition(x, y).setScale(S * size);
        hd.outs[s].setPosition(x, y).setScale(S * size);
      }
      // the head points along the end of the neck, a bit toward the front
      const ang = Math.atan2(hy - cy, hx - cx);
      const rot = clamp((ang - Math.PI) * 0.35, -0.7, 0.7) + clamp(hd.sp.vy * 0.0008, -0.3, 0.3) + (this.dead && this.time > hd.flopAt ? 0.5 : 0);
      let face = hd.face;
      if (face === 'idle' && this.time < this.blinkUntil + i * 60 && this.time > this.blinkUntil - 130 + i * 60) face = 'blink';
      hd.img.setTexture(`${k}_head_${face}`).setPosition(hx, hy).setRotation(rot).setScale(S * (W / 184) * (0.3 + 0.7 * gr));
      // eye glow, moon glow, spirals
      const ex = hx - W * 0.34 * 0.42 * Math.cos(rot);
      const ey = hy - W * 0.34 * 0.42 * Math.sin(rot) - H * 0.03;
      hd.glow.setPosition(hx - W * 0.17, hy - H * 0.05).setScale(0.6).setTint(this.wind > 0.05 ? 0xff5a6a : COL.moon).setAlpha(0.6);
      hd.spirals.forEach((sp, q) => sp.setVisible(face === 'dizzy' && q === 0).setPosition(ex, ey).setRotation(t * 9));
    }
    // the hatchling in its moon egg, beside the body
    if (!this.portrait) {
      const b = this.baby;
      this.egg.setTexture(`${k}_egg_${b.mood}`).setPosition(this.pose.x - W * 0.5, this.pose.y - b.lift).setRotation(b.mood === 'hide' ? Math.sin(t * 30) * 0.06 : Math.sin(t * 2) * 0.04);
    }
  }
}

/** the hatchling peeking out of a moon egg (34 × 36, bottom middle) */
function paintEgg(c: Ctx, m: 'idle' | 'cheer' | 'hide' | 'sad') {
  const x = 17;
  const y = 35;
  // the bottom half of the shell
  const shell = (top: number) => {
    c.beginPath();
    c.moveTo(x - 13, top);
    for (let i = 0; i <= 6; i++) c.lineTo(x - 13 + (i * 26) / 6, top + (i % 2 ? -4 : 2));
    c.lineTo(x + 13, top);
    c.bezierCurveTo(x + 14, y + 1, x - 14, y + 1, x - 13, top);
    c.fillStyle = hexStr(COL.egg);
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = hexStr(COL.line);
    c.stroke();
    ellipse(c, x - 5, y - 8, 2.5, 2, COL.eggSpot);
    ellipse(c, x + 6, y - 5, 2, 1.6, COL.eggSpot);
  };
  if (m === 'hide') {
    // closed shell, two eyes peeking through a crack
    ellipse(c, x, y - 15, 13, 15, COL.egg, COL.line, 2);
    line(c, [{ x: x - 12, y: y - 18 }, { x: x - 6, y: y - 15 }, { x: x - 1, y: y - 19 }, { x: x + 5, y: y - 15 }, { x: x + 12, y: y - 18 }], COL.line, 1.5);
    ellipse(c, x - 4, y - 16.5, 1.3, 1.3, COL.ink);
    ellipse(c, x + 3, y - 16.5, 1.3, 1.3, COL.ink);
    ellipse(c, x - 5, y - 8, 2.5, 2, COL.eggSpot);
    return;
  }
  // the hatchling's head
  const hy = y - 20 - (m === 'cheer' ? 2 : 0);
  ellipse(c, x, hy, 10, 9, COL.base, COL.line, 2);
  ellipse(c, x - 2, hy + 3, 5, 3.5, COL.belly);
  shape(c, [{ x: x - 5, y: hy - 7 }, { x: x - 3, y: hy - 13 }, { x: x - 1, y: hy - 7 }], COL.horn, COL.line, 1.2);
  shape(c, [{ x: x + 2, y: hy - 7 }, { x: x + 4, y: hy - 12 }, { x: x + 6, y: hy - 7 }], COL.horn, COL.line, 1.2);
  if (m === 'cheer') {
    arc(c, x - 4, hy, 2.2, Math.PI * 1.1, Math.PI * 1.9, COL.ink, 1.6);
    arc(c, x + 3, hy, 2.2, Math.PI * 1.1, Math.PI * 1.9, COL.ink, 1.6);
    ellipse(c, x - 1, hy + 4, 2.5, 2, COL.mouth);
  } else if (m === 'sad') {
    arc(c, x - 4, hy - 1, 2, Math.PI * 0.1, Math.PI * 0.9, COL.ink, 1.5);
    arc(c, x + 3, hy - 1, 2, Math.PI * 0.1, Math.PI * 0.9, COL.ink, 1.5);
    arc(c, x - 1, hy + 6, 2.2, Math.PI * 1.15, Math.PI * 1.85, COL.ink, 1.4);
    ellipse(c, x - 6, hy + 3, 1.2, 1.8, 'rgba(159,211,255,0.95)');
    ellipse(c, x + 5, hy + 4, 1.2, 1.8, 'rgba(159,211,255,0.95)');
  } else {
    ellipse(c, x - 4, hy, 1.7, 1.9, COL.ink);
    ellipse(c, x + 3, hy, 1.7, 1.9, COL.ink);
    ellipse(c, x - 4.5, hy - 0.7, 0.6, 0.6, COL.white);
    ellipse(c, x + 2.5, hy - 0.7, 0.6, 0.6, COL.white);
    arc(c, x - 1, hy + 3, 1.8, Math.PI * 0.2, Math.PI * 0.8, COL.ink, 1.2);
  }
  ellipse(c, x - 7, hy + 3, 2, 1.2, 'rgba(255,143,176,0.5)');
  shell(y - 14);

}

const hexStr = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
