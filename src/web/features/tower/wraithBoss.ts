// Lantern Wraith (F15 mini boss): a baked-texture rig (rigKit.ts, docs/design/RIGS.md) in the style of Big Mama Slime.
// A floating ghost in a tattered violet cloak, two glowing eyes in the dark of its hood (a face texture per mood), a
// ghostly claw hand on a spring, and a red paper lantern on a crooked pole that swings on a pendulum spring, with a flame
// that flickers (frame swaps). Three little soul wisps circle the lantern: they cheer its moves, scatter when it reels,
// and fly free when it falls.
// - Enter: the lantern lights first, then the wraith fades in around it.
// - Claw: the hand stretches to the front hero and rakes three slashes. Wail: the hood opens in a howl, sound rings and a
//   green mist fly at the back hero.
// - Wind-up (it has no timed ultimate today; ready if it gets one): the lantern flares red, the cloak puffs, it trembles.
// - Break / interrupt: spiral eyes, the lantern swings wildly, the flame gutters, the wisps scatter, it sags.
// - Soul Lantern (cut-scene): it lifts the lantern high, souls stream out of the heroes into the flame, then a golden-green
//   burst heals it.
// - Hurt: it flickers and recoils. Beaten: the flame goes out, the empty cloak collapses to the floor, the lantern drops
//   and rolls, the wisps drift up and away.
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import { type Ctx, type Pt, RigBase, S, type Spring2, TAU, type UltCtx, arc, bake, clamp, ellipse, line, rgba, rnd, shape, softGlow, spiralPath, spring2 } from './rigKit';

const COL = {
  cloak: 0x6a4f9e, dark: 0x33245a, light: 0x9c84d6, line: 0x1c1430, void: 0x0c0818, eye: 0xffe07a, eyeHot: 0xff5a6a, lantern: 0xe2483c,
  lanternDark: 0x9a2a26, gold: 0xffd36e, goldDark: 0xb07a10, pole: 0x6b4a32, flame: 0xffc94a, wisp: 0x9fe6ff, mist: 0xb7a0ff, poison: 0x9be07a, white: 0xffffff,
};
const FACES = ['idle', 'blink', 'angry', 'hurt', 'roar', 'happy', 'dead', 'dizzy'] as const;
type Face = (typeof FACES)[number];
interface Act { kind: 'claw' | 'wail' | 'soul' | 'enter'; t0: number; ms: number; step: number; target?: Pt; targets?: Pt[]; onLand?: () => void }

export class WraithBoss extends RigBase {
  private W: number;
  private H: number;
  private k: string;
  private shadow: Phaser.GameObjects.Image;
  private aura: Phaser.GameObjects.Image;
  private cloak: Phaser.GameObjects.Image;
  private tail: Phaser.GameObjects.Image;
  private faceImg: Phaser.GameObjects.Image;
  private faceGlow: Phaser.GameObjects.Image;
  private spirals: Phaser.GameObjects.Image[] = [];
  private sleeve: Phaser.GameObjects.Image;
  private hand: Phaser.GameObjects.Image;
  private trail: Phaser.GameObjects.Image[] = [];
  private lanternHand: Phaser.GameObjects.Image;
  private pole: Phaser.GameObjects.Image;
  private lantern: Phaser.GameObjects.Image;
  private flame: Phaser.GameObjects.Image;
  private lglow: Phaser.GameObjects.Image;
  private wisps: { img: Phaser.GameObjects.Image; a: number; r: number; x: number; y: number; free: boolean; vy: number }[] = [];
  // state
  private hover = 0;
  /** 0..1: cloak collapsed (beaten) */
  collapse = 0;
  /** 0..1: wind-up flare */
  wind = 0;
  /** 0..1: the lantern raised (Soul Lantern) */
  raise = 0;
  /** faded in (enter) */
  fade = 1;
  private flicker = 0;
  private swing = 0;
  private swingV = 0;
  private claw: Spring2;
  private act: Act | null = null;
  /** the dropped lantern after it is beaten */
  private dropped: { x: number; y: number; vx: number; vy: number; rot: number; vr: number } | null = null;

  constructor(scene: Phaser.Scene, h: number, depth: number, portrait = false) {
    super(scene, h, depth, portrait);
    this.H = h;
    this.W = h * 0.8;
    this.k = `wra${Math.round(h)}`;
    this.ride = true;
    this.sqK = 120;
    this.sqD = 8;
    this.bakeAll();
    const W = this.W;
    const H = this.H;
    const k = this.k;
    const B = this.body;
    this.claw = { x: W * 0.36, y: -H * 0.5, vx: 0, vy: 0 };
    this.shadow = scene.add.image(0, 0, 'rig_shadow').setTint(0x000000);
    this.under.add(this.shadow);
    this.aura = scene.add.image(0, -H * 0.55, 'rig_glow').setBlendMode('ADD').setTint(COL.mist).setAlpha(0.35);
    for (let i = 0; i < 3; i++) this.trail.push(scene.add.image(0, 0, 'rig_puff').setTint(COL.mist).setAlpha(0.6));
    this.hand = scene.add.image(0, 0, `${k}_hand`).setScale(S);
    this.tail = scene.add.image(0, -H * 0.3, `${k}_tail0`).setOrigin(0.5, 0).setScale(S);
    this.cloak = scene.add.image(0, -H * 0.3, `${k}_cloak`).setOrigin(0.5, 1).setScale(S);
    this.faceGlow = scene.add.image(-W * 0.06, -H * 0.79, 'rig_glow').setBlendMode('ADD').setTint(COL.eye).setScale((W * 0.5) / 64, (H * 0.16) / 64);
    this.faceImg = scene.add.image(-W * 0.06, -H * 0.79, `${k}_face_idle`).setScale(S);
    for (const s of [-1, 1]) this.spirals.push(scene.add.image(-W * 0.06 + s * W * 0.07, -H * 0.79, `${k}_spiral`).setScale(S).setVisible(false));
    this.sleeve = scene.add.image(-W * 0.3, -H * 0.5, `${k}_sleeve`).setScale(S);
    this.lanternHand = scene.add.image(-W * 0.36, -H * 0.5, `${k}_hand`).setScale(S * 0.85);
    this.pole = scene.add.image(0, 0, `${k}_pole`).setOrigin(0.5, 1).setScale(S);
    this.lglow = scene.add.image(0, 0, 'rig_glow').setBlendMode('ADD').setTint(COL.gold);
    this.lantern = scene.add.image(0, 0, `${k}_lantern`).setOrigin(0.5, 0.08).setScale(S);
    this.flame = scene.add.image(0, 0, `${k}_flame0`).setScale(S).setBlendMode('ADD');
    B.add([this.aura, ...this.trail, this.hand, this.tail, this.cloak, this.faceGlow, this.faceImg, ...this.spirals, this.sleeve, this.pole, this.lanternHand, this.lglow, this.lantern, this.flame]);
    this.tinted.push(this.cloak, this.tail, this.hand, this.sleeve, this.lanternHand, this.lantern);
    for (let i = 0; i < 3; i++) {
      const img = scene.add.image(0, 0, `${k}_wisp`).setScale(S).setBlendMode('ADD');
      this.wisps.push({ img, a: (i / 3) * TAU, r: 1, x: 0, y: 0, free: false, vy: 0 });
      this.pets.add(img);
      if (portrait) img.setVisible(false);
    }
  }

  // ---------- baking ----------

  private bakeAll() {
    const sc = this.scene;
    const W = this.W;
    const H = this.H;
    const k = this.k;
    if (sc.textures.exists(`${k}_wisp`)) return;
    // the cloak: hood and shoulders down to the waist (origin at the bottom middle)
    const cw = W * 0.92;
    const ch = H * 0.72;
    bake(sc, `${k}_cloak`, cw, ch, (c) => {
      const cx = cw / 2 + 4;
      const pts: Pt[] = [
        { x: cx - W * 0.42, y: ch }, { x: cx - W * 0.36, y: ch * 0.55 }, { x: cx - W * 0.3, y: ch * 0.32 }, { x: cx - W * 0.22, y: ch * 0.1 },
        { x: cx - W * 0.04, y: 3 }, { x: cx + W * 0.16, y: ch * 0.06 }, { x: cx + W * 0.3, y: ch * 0.26 }, { x: cx + W * 0.38, y: ch * 0.56 }, { x: cx + W * 0.42, y: ch },
      ];
      const smooth = (p: Pt[]) => {
        c.beginPath();
        c.moveTo(p[0].x, p[0].y);
        for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
        c.lineTo(p[p.length - 1].x, p[p.length - 1].y);
        c.closePath();
      };
      const gr = c.createLinearGradient(0, 0, 0, ch);
      gr.addColorStop(0, rgba(COL.light, 1));
      gr.addColorStop(0.45, rgba(COL.cloak, 1));
      gr.addColorStop(1, rgba(COL.dark, 1));
      smooth(pts);
      c.fillStyle = gr;
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = '#1c1430';
      c.stroke();
      // the hood's dark opening
      ellipse(c, cx - W * 0.06, ch * 0.3, W * 0.2, H * 0.13, COL.void, COL.line, 2.5);
      // hood rim and folds
      c.beginPath();
      c.ellipse(cx - W * 0.06, ch * 0.3, W * 0.23, H * 0.16, 0, Math.PI * 1.05, Math.PI * 1.95);
      c.lineWidth = 4;
      c.strokeStyle = rgba(COL.light, 0.9);
      c.stroke();
      for (const fx of [-0.18, 0.06, 0.24]) line(c, [{ x: cx + fx * W, y: ch * 0.6 }, { x: cx + fx * W - 4, y: ch * 0.98 }], rgba(COL.line, 0.5), 2);
      // a little gold clasp
      ellipse(c, cx - W * 0.04, ch * 0.56, 5, 5, COL.gold, COL.goldDark, 1.5);
    });
    // the tattered bottom: three wave frames
    for (let f = 0; f < 3; f++) {
      bake(sc, `${k}_tail${f}`, cw, H * 0.3, (c) => {
        const cx = cw / 2 + 4;
        const th = H * 0.26;
        const pts: Pt[] = [{ x: cx - W * 0.42, y: 0 }];
        const n = 7;
        for (let i = 0; i <= n; i++) {
          const x = cx - W * 0.42 + (i / n) * W * 0.84;
          const wob = Math.sin(i * 1.7 + f * 2.1) * 6;
          pts.push({ x: x + wob * 0.4, y: th * (i % 2 ? 0.55 : 1) * (1 - Math.abs(i - n / 2) / (n * 1.4)) + wob });
        }
        pts.push({ x: cx + W * 0.42, y: 0 });
        const gr = c.createLinearGradient(0, 0, 0, th);
        gr.addColorStop(0, rgba(COL.dark, 1));
        gr.addColorStop(1, rgba(COL.dark, 0.35));
        shape(c, pts, gr);
        line(c, pts.slice(1, -1), rgba(COL.line, 0.8), 2.5);
        line(c, [pts[0], pts[1]], COL.line, 3);
        line(c, [pts[pts.length - 2], pts[pts.length - 1]], COL.line, 3);
      });
    }
    for (const f of FACES) bake(sc, `${k}_face_${f}`, W * 0.4, H * 0.22, (c) => this.paintFace(c, f, W * 0.2, H * 0.11));
    bake(sc, `${k}_spiral`, W * 0.1, W * 0.1, (c) => spiralPath(c, W * 0.05, W * 0.05, W * 0.04, COL.eye, 2));
    bake(sc, `${k}_hand`, 34, 30, (c) => {
      // a pale ghost hand with three long claws, reaching left
      ellipse(c, 21, 15, 10, 9, COL.light, COL.line, 2.5);
      for (const [dy, len] of [[-7, 14], [0, 17], [7, 13]]) {
        shape(c, [{ x: 14, y: 15 + dy - 2.5 }, { x: 14 - len, y: 15 + dy * 1.4 }, { x: 14, y: 15 + dy + 2.5 }], 0xf4f0ff, COL.line, 1.8);
      }
      ellipse(c, 23, 12, 4, 3, 'rgba(255,255,255,0.6)');
    });
    bake(sc, `${k}_sleeve`, 34, 30, (c) => {
      shape(c, [{ x: 30, y: 4 }, { x: 6, y: 9 }, { x: 3, y: 24 }, { x: 30, y: 27 }], COL.cloak, COL.line, 2.5);
      line(c, [{ x: 8, y: 11 }, { x: 6, y: 22 }], rgba(COL.light, 0.8), 2);
    });
    bake(sc, `${k}_pole`, 12, H * 0.44, (c) => {
      const h = H * 0.44;
      line(c, [{ x: 6, y: h }, { x: 7, y: h * 0.55 }, { x: 5, y: h * 0.2 }, { x: 6, y: 4 }], COL.line, 6);
      line(c, [{ x: 6, y: h }, { x: 7, y: h * 0.55 }, { x: 5, y: h * 0.2 }, { x: 6, y: 4 }], COL.pole, 3);
      ellipse(c, 6, 4, 3, 3, COL.gold, COL.line, 1.5);
    });
    // the paper lantern (hangs from its top)
    bake(sc, `${k}_lantern`, 40, 48, (c) => {
      line(c, [{ x: 20, y: 0 }, { x: 20, y: 6 }], COL.line, 2);
      shape(c, [{ x: 13, y: 6 }, { x: 27, y: 6 }, { x: 25, y: 11 }, { x: 15, y: 11 }], COL.gold, COL.line, 2);
      ellipse(c, 20, 25, 16, 15, COL.lantern, COL.line, 2.5);
      for (const dx of [-8, 0, 8]) {
        c.beginPath();
        c.ellipse(20, 25, Math.abs(dx) < 1 ? 1 : 16 - Math.abs(dx) * 0.9, 15, 0, 0, TAU);
        c.lineWidth = 1.2;
        c.strokeStyle = rgba(COL.lanternDark, 0.9);
        c.stroke();
      }
      ellipse(c, 15, 20, 4, 6, 'rgba(255,230,160,0.55)');
      shape(c, [{ x: 15, y: 39 }, { x: 25, y: 39 }, { x: 27, y: 44 }, { x: 13, y: 44 }], COL.gold, COL.line, 2);
      line(c, [{ x: 20, y: 44 }, { x: 20, y: 48 }], COL.gold, 2);
    });
    // three flame frames
    for (let f = 0; f < 3; f++) {
      bake(sc, `${k}_flame${f}`, 20, 26, (c) => {
        const lean = (f - 1) * 2;
        c.beginPath();
        c.moveTo(10, 24);
        c.quadraticCurveTo(2, 18, 6 + lean, 10);
        c.quadraticCurveTo(9 + lean, 4 + f, 10 + lean * 1.5, 1 + f);
        c.quadraticCurveTo(13 + lean, 8, 15, 13);
        c.quadraticCurveTo(18, 20, 10, 24);
        c.fillStyle = rgba(COL.flame, 0.95);
        c.fill();
        ellipse(c, 10, 18, 3, 4.5, 'rgba(255,255,235,0.95)');
      });
    }
    // a soul wisp: a blue flame with a tiny face
    bake(sc, `${k}_wisp`, 18, 22, (c) => {
      softGlow(c, 9, 13, 9, COL.wisp, 0.7);
      c.beginPath();
      c.moveTo(9, 2);
      c.quadraticCurveTo(15, 10, 14, 14);
      c.quadraticCurveTo(13, 20, 9, 20);
      c.quadraticCurveTo(4, 20, 4, 14);
      c.quadraticCurveTo(4, 9, 9, 2);
      c.fillStyle = rgba(0xdff8ff, 0.95);
      c.fill();
      ellipse(c, 7.3, 14, 1, 1.3, 0x1c1430);
      ellipse(c, 10.7, 14, 1, 1.3, 0x1c1430);
      arc(c, 9, 15.5, 1.4, 0.2, Math.PI - 0.2, 0x1c1430, 0.9);
    });
    bake(sc, `${k}_slash`, 44, 8, (c) => {
      c.beginPath();
      c.moveTo(1, 4);
      c.quadraticCurveTo(22, -1, 43, 4);
      c.quadraticCurveTo(22, 6, 1, 4);
      c.fillStyle = '#ffffff';
      c.fill();
    });
    bake(sc, `${k}_ring`, 32, 32, (c) => {
      c.beginPath();
      c.arc(16, 16, 13, Math.PI * 0.6, Math.PI * 1.4);
      c.lineWidth = 3;
      c.strokeStyle = '#ffffff';
      c.stroke();
    });
  }

  private paintFace(c: Ctx, f: Face, cx: number, cy: number) {
    const W = this.W;
    const H = this.H;
    const hot = f === 'angry' || f === 'roar';
    const col = hot ? COL.eyeHot : COL.eye;
    for (const s of [-1, 1]) {
      const ex = cx + s * W * 0.07;
      const ey = cy;
      const r = W * 0.035;
      if (f === 'dead') line(c, [{ x: ex - r, y: ey }, { x: ex + r, y: ey }], rgba(0x6a5a80, 0.8), 2);
      else if (f === 'dizzy') {
        /* spirals spin as their own images */
      } else if (f === 'blink') line(c, [{ x: ex - r, y: ey + 1 }, { x: ex + r, y: ey + 1 }], col, 2.5);
      else if (f === 'hurt') line(c, [{ x: ex - s * r, y: ey - r * 0.8 }, { x: ex + s * r * 0.6, y: ey }, { x: ex - s * r, y: ey + r * 0.8 }], col, 2.5);
      else if (f === 'happy') arc(c, ex, ey + r * 0.6, r, Math.PI * 1.15, Math.PI * 1.85, col, 2.5);
      else {
        // glowing eyes: slanted when angry
        c.save();
        c.translate(ex, ey);
        c.rotate(hot ? s * 0.35 : 0);
        ellipse(c, 0, 0, r * 1.1, r * (hot ? 0.7 : 1.15), col);
        ellipse(c, -r * 0.25, -r * 0.3, r * 0.35, r * 0.35, 'rgba(255,255,255,0.9)');
        c.restore();
      }
    }
    const my = cy + H * 0.06;
    if (f === 'roar') {
      // a wailing jagged mouth
      shape(c, [{ x: cx - W * 0.06, y: my - 3 }, { x: cx - W * 0.03, y: my + 2 }, { x: cx, y: my - 2 }, { x: cx + W * 0.03, y: my + 2 }, { x: cx + W * 0.06, y: my - 3 }, { x: cx + W * 0.04, y: my + 12 }, { x: cx - W * 0.04, y: my + 12 }], rgba(col, 0.9));
      ellipse(c, cx, my + 7, W * 0.025, 3, 0x0c0818);
    } else if (f === 'happy') arc(c, cx, my - 4, W * 0.04, Math.PI * 0.2, Math.PI * 0.8, col, 2);
    else if (f === 'hurt' || f === 'dizzy') line(c, [{ x: cx - W * 0.04, y: my }, { x: cx - W * 0.015, y: my - 2 }, { x: cx + W * 0.015, y: my + 1 }, { x: cx + W * 0.04, y: my - 1 }], rgba(col, 0.8), 2);
  }

  // ---------- moves ----------

  hide() {
    this.hidden = true;
    this.fade = 0;
  }

  /** the lantern lights first, then the wraith fades in around it */
  enter() {
    this.hidden = false;
    this.fade = 0;
    this.act = { kind: 'enter', t0: this.time, ms: 700, step: 0 };
    this.scene.tweens.add({ targets: this, fade: 1, duration: 600, delay: 250, ease: 'Sine.easeOut' });
  }

  roar() {
    this.mood('roar', 900);
    this.sqV -= 3;
    this.shakeUntil = this.time + 350;
    this.wispsCheer();
  }

  hurt(big: boolean) {
    if (this.dead) return;
    if (big) this.flicker = 0.6;
    this.sqV += big ? 1.8 : 0.6;
    this.swingV += big ? 3 : 1;
    if (!this.dizzyNow() && this.face !== 'roar') this.mood('hurt', big ? 380 : 200);
    for (let i = 0; i < (big ? 4 : 1); i++) this.mist(this.wx(rnd(0, 0.3) * this.W), this.wy(-this.H * rnd(0.3, 0.7)), COL.mist, 1);
  }

  attack(id: string, targets: Pt[]) {
    if (this.dead) return;
    if (id === 'wail') {
      this.mood('roar', 700);
      this.sqV -= 3;
      this.act = { kind: 'wail', t0: this.time, ms: 600, step: 0, target: targets[0] };
      this.wispsCheer();
    } else {
      this.mood('angry', 500);
      this.act = { kind: 'claw', t0: this.time, ms: 460, step: 0, target: targets[0] };
    }
  }

  windup(ms: number) {
    if (this.dead) return;
    this.mood('angry', ms + 200);
    this.scene.tweens.killTweensOf(this);
    this.fade = 1;
    this.scene.tweens.add({ targets: this, wind: 1, duration: Math.max(140, ms * 0.4), ease: 'Back.easeOut' });
    this.shakeUntil = this.time + ms;
    this.shakeAmt = 1.8;
  }

  dizzy(ms: number) {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.fade = 1;
    this.scene.tweens.add({ targets: this, wind: 0, raise: 0, duration: 200 });
    this.act = null;
    this.dizzyUntil = this.time + ms;
    this.face = 'dizzy';
    this.faceUntil = this.time + ms;
    this.swingV += 9;
    this.sqV += 2.5;
    for (const w of this.wisps) w.r = 1.8;
  }

  recover() {
    this.dizzyUntil = 0;
    this.mood('angry', 700);
    this.sqV -= 3;
    for (const w of this.wisps) w.r = 1;
  }

  /** Soul Lantern: souls stream out of the heroes into the lantern, then it heals */
  ult(_id: string, ctx: UltCtx, ms: number, onLand: () => void) {
    if (this.dead) return onLand();
    this.scene.tweens.killTweensOf(this);
    this.fade = 1;
    this.wind = 0;
    this.act = { kind: 'soul', t0: this.time, ms, step: 0, targets: ctx.targets, onLand };
    this.scene.tweens.add({ targets: this, raise: 1, duration: ms * 0.25, ease: 'Back.easeOut' });
    this.mood('roar', ms * 0.3);
    this.wispsCheer();
  }

  /** beaten: the flame goes out, the empty cloak collapses, the lantern drops and rolls, the wisps fly free */
  die() {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.dead = true;
    this.face = 'dead';
    this.act = null;
    this.wind = 0;
    this.raise = 0;
    this.fade = 1;
    this.scene.tweens.add({ targets: this, collapse: 1, duration: 1100, ease: 'Quad.easeIn' });
    const lx = this.lantern.x;
    const ly = this.lantern.y;
    this.dropped = { x: this.wx(lx), y: this.wy(ly) + 20, vx: -60, vy: -120, rot: this.swing, vr: -3 };
    for (let i = 0; i < 6; i++) this.mist(this.wx(lx) + rnd(-8, 8), this.wy(ly) + 20, 0x7a7090, 0.8);
    for (const w of this.wisps) {
      w.free = true;
      w.vy = -rnd(30, 60);
    }
  }

  portraitFace() {
    this.face = 'roar';
    this.faceUntil = 1e12;
    this.wind = 0.6;
  }

  // ---------- scripted moves and physics ----------

  protected override script() {
    const a = this.act;
    if (!a) return;
    const p = (this.time - a.t0) / a.ms;
    if (a.kind === 'claw' && a.step === 0 && p > 0.35 && a.target) {
      a.step = 1;
      for (let i = 0; i < 3; i++) {
        this.pool.spawn(`${this.k}_slash`, a.target.x + rnd(-4, 4), a.target.y - 12 + i * 10, -30, 0, { g: 0, max: 260, rot: -0.6 + i * 0.05, size: 1.1, grow: 0.4, add: true, tint: 0xe8dcff });
      }
    }
    if (a.kind === 'wail' && a.target) {
      // a sound ring every ~90 ms flies at the target, then a green mist where it lands
      const n = Math.floor(p * 6);
      if (n > a.step && n <= 5) {
        a.step = n;
        const x0 = this.wx(-this.W * 0.06);
        const y0 = this.wy(-this.H * 0.75);
        const T = 0.32;
        this.pool.spawn(`${this.k}_ring`, x0, y0, (a.target.x - x0) / T, (a.target.y - y0) / T, { g: 0, max: T * 1000, size: 0.6, grow: 1.6, tint: 0xd8c8ff, add: true });
        if (n === 5) for (let i = 0; i < 5; i++) this.mist(a.target.x + rnd(-14, 14), a.target.y + rnd(-14, 10), COL.poison, 1.1);
      }
    }
    if (a.kind === 'soul') {
      // souls stream from each hero into the lantern
      if (p > 0.18 && p < 0.66 && a.targets) {
        const n = Math.floor((p - 0.18) * 40);
        if (n > a.step) {
          a.step = n;
          const lx = this.wx(this.lantern.x);
          const ly = this.wy(this.lantern.y + 22);
          for (const t of a.targets) {
            const T = 0.38;
            this.pool.spawn(`${this.k}_wisp`, t.x + rnd(-8, 8), t.y + rnd(-10, 10), (lx - t.x) / T, (ly - t.y) / T, { g: 0, max: T * 1000, size: rnd(0.5, 0.8), alpha: 0.9, add: true });
          }
        }
      }
      if (p > 0.72 && a.onLand) {
        const x = this.wx(this.lantern.x);
        const y = this.wy(this.lantern.y + 22);
        for (let i = 0; i < 16; i++) {
          const an = rnd(0, TAU);
          this.pool.spawn('rig_star', x, y, Math.cos(an) * rnd(80, 200), Math.sin(an) * rnd(80, 200), { g: -30, max: rnd(500, 800), size: rnd(0.35, 0.7), tint: i % 2 ? COL.gold : COL.poison, add: true });
        }
        this.mood('happy', a.ms * 0.3);
        this.sqV -= 3;
        a.onLand();
        a.onLand = undefined;
        this.scene.tweens.add({ targets: this, raise: 0, duration: a.ms * 0.25, delay: a.ms * 0.05 });
      }
    }
    if (p >= 1) this.act = null;
  }

  protected override step(s: number) {
    // it floats, lower when it reels
    const dz = this.dizzyNow();
    const target = this.dead ? 0 : (dz ? 6 : 16) + Math.sin(this.t * 1.7) * (dz ? 2 : 5);
    this.hover += (target - this.hover) * Math.min(1, s * 4);
    this.lift = this.hover;
    this.flicker = Math.max(0, this.flicker - s * 3);
    // the lantern swings on a pendulum spring
    this.swingV += (-28 * Math.sin(this.swing) - 1.6 * this.swingV + (dz ? Math.sin(this.t * 5) * 6 : 0)) * s;
    this.swing += this.swingV * s;
    // the claw hand
    const W = this.W;
    const H = this.H;
    let gx = W * 0.36;
    let gy = -H * 0.5 + Math.sin(this.t * 2.1) * 3;
    const a = this.act;
    if (a?.kind === 'claw' && a.target) {
      const p = (this.time - a.t0) / a.ms;
      if (p < 0.15) {
        gx = W * 0.45;
        gy = -H * 0.66;
      } else if (p < 0.5) {
        gx = this.lx(a.target.x + 18);
        gy = this.ly(a.target.y - 8);
      }
    } else if (dz) {
      gx = W * 0.3;
      gy = -H * 0.3;
    }
    spring2(this.claw, gx, gy, a?.kind === 'claw' ? 420 : 160, 18, s);
    // the dropped lantern rolls on the floor
    const d = this.dropped;
    if (d) {
      d.vy += 1900 * s;
      d.x += d.vx * s;
      d.y += d.vy * s;
      d.rot += d.vr * s;
      const floor = this.pose.y - 14;
      if (d.y > floor) {
        d.y = floor;
        d.vy = Math.abs(d.vy) > 120 ? -Math.abs(d.vy) * 0.3 : 0;
        d.vx *= 0.92;
        d.vr = d.vx / 14;
      }
    }
    // the wisps
    for (const w of this.wisps) {
      if (w.free) {
        w.y += w.vy * s;
        w.x += Math.sin(this.t * 3 + w.a) * 20 * s;
      } else w.a += s * (dz ? 4 : 1.6) * (this.act ? 1.8 : 1);
    }
  }

  private mist(x: number, y: number, tint: number, size: number) {
    this.pool.spawn('rig_puff', x, y, rnd(-30, 30), rnd(-40, -10), { g: 0, max: rnd(500, 800), size, grow: 1.2, alpha: 0.6, tint });
  }

  private wispsCheer() {
    for (const w of this.wisps) w.r = 0.6;
    this.scene.time.delayedCall(500, () => {
      for (const w of this.wisps) if (!this.dizzyNow()) w.r = 1;
    });
  }

  // ---------- each frame: transforms only ----------

  protected render() {
    const W = this.W;
    const H = this.H;
    const k = this.k;
    const t = this.t;
    const dz = this.dizzyNow();
    const fl = this.flicker > 0 && Math.sin(this.time * 0.08) > 0 ? 0.72 : 1;
    // shadow: smaller and fainter the higher it floats
    this.shadow.setVisible(!this.portrait).setPosition(this.pose.x, this.pose.y + 2).setScale((W * (0.8 - this.lift * 0.005)) / 64, 16 / 16).setAlpha(0.32 * this.fade * (1 - this.collapse * 0.6));
    const col = this.collapse;
    const cloakA = this.fade * fl;
    // cloak: puffs with the wind-up, collapses when beaten
    const puff = 1 + this.wind * 0.08;
    this.cloak.setScale(S * puff * (1 + col * 0.2), S * puff * (1 - col * 0.85)).setY(-H * 0.3 * (1 - col * 0.9)).setAlpha(cloakA);
    this.tail.setTexture(`${k}_tail${Math.floor(t * 7) % 3}`).setScale(S * puff * (1 + col * 0.2), S * (1 - col * 0.7)).setY(-H * 0.3 * (1 - col * 0.9)).setAlpha(cloakA * (1 - col * 0.3));
    this.aura.setScale((W * 1.4) / 64, (H * 1.1) / 64).setTint(this.wind > 0.1 ? 0xff3355 : COL.mist).setAlpha((0.25 + 0.15 * Math.sin(t * 2) + this.wind * 0.4) * this.fade * (1 - col));
    // face in the hood
    let face = this.face as Face;
    if (face === 'idle' && this.time < this.blinkUntil) face = 'blink';
    const fy = -H * 0.79 * (1 - col * 0.9);
    this.faceImg.setTexture(`${k}_face_${face}`).setPosition(-W * 0.06 + this.look * 3, fy).setAlpha(this.fade * (1 - col));
    const hot = face === 'angry' || face === 'roar' || this.wind > 0.3;
    this.faceGlow.setPosition(-W * 0.06, fy).setTint(hot ? COL.eyeHot : COL.eye).setAlpha((face === 'dead' ? 0 : 0.35 + 0.1 * Math.sin(t * 5)) * this.fade);
    this.spirals.forEach((sp, i) => sp.setVisible(face === 'dizzy').setPosition(-W * 0.06 + (i ? 1 : -1) * W * 0.07, fy).setRotation(t * 9 * (i ? 1 : -1)));
    // the claw hand, with a ghostly trail back to the cloak
    const sx = W * 0.3;
    const sy = -H * 0.58;
    this.hand.setPosition(this.claw.x, this.claw.y).setRotation(Math.atan2(this.claw.y - sy, this.claw.x - sx) - Math.PI).setAlpha(cloakA * (1 - col));
    this.trail.forEach((tr, i) => {
      const f = (i + 1) / 4;
      tr.setPosition(sx + (this.claw.x - sx) * f, sy + (this.claw.y - sy) * f).setScale((10 - i * 1.5) / 16).setAlpha(0.5 * cloakA * (1 - col));
    });
    // the lantern hand, pole and lantern on its pendulum
    const hx = -W * 0.38;
    const hy = -H * (0.5 + this.raise * 0.35) + Math.sin(t * 1.7 + 1) * 2;
    this.sleeve.setPosition(hx + W * 0.08, hy + 2).setAlpha(cloakA * (1 - col));
    this.lanternHand.setPosition(hx, hy).setAlpha(cloakA * (1 - col)).setRotation(0.3);
    const poleRot = -0.42 - this.raise * 0.2 + (dz ? Math.sin(t * 4) * 0.15 : 0);
    const poleLen = H * 0.44;
    this.pole.setPosition(hx, hy + 4).setRotation(poleRot).setAlpha(this.fade * (1 - col));
    const tipX = hx + Math.sin(poleRot) * poleLen;
    const tipY = hy + 4 - Math.cos(poleRot) * poleLen;
    const lit = !this.dead;
    if (this.dropped) {
      // the dropped lantern lives in world space: draw it by un-doing the body transform
      const d = this.dropped;
      this.lantern.setPosition(this.lx(d.x), this.ly(d.y) - 24).setRotation(d.rot);
      this.flame.setVisible(false);
      this.lglow.setVisible(false);
    } else {
      this.lantern.setPosition(tipX, tipY).setRotation(this.swing * 0.9);
      const lcx = tipX - Math.sin(this.swing * 0.9) * 24;
      const lcy = tipY + Math.cos(this.swing * 0.9) * 24;
      const flare = 1 + this.wind * 0.5 + this.raise * 0.8;
      const gut = dz ? (Math.sin(t * 20) > 0 ? 0.5 : 0.9) : 1;
      this.flame.setVisible(lit).setTexture(`${k}_flame${Math.floor(t * 10) % 3}`).setPosition(lcx, lcy - 2).setScale(S * 0.75 * flare * gut).setAlpha(this.fade);
      this.lglow.setVisible(lit).setPosition(lcx, lcy).setScale((70 * flare * gut) / 64).setTint(this.wind > 0.3 ? 0xff5a4a : COL.gold).setAlpha((0.6 + 0.1 * Math.sin(t * 9)) * Math.max(0.3, this.fade));
    }
    // wisps: they circle the lantern (in world space)
    const ox = this.wx(this.lantern.x);
    const oy = this.wy(this.lantern.y + 20);
    for (const [i, w] of this.wisps.entries()) {
      if (!w.free) {
        const r = 30 * w.r;
        w.x = ox + Math.cos(w.a + (i * TAU) / 3) * r;
        w.y = oy + Math.sin(w.a + (i * TAU) / 3) * r * 0.45 - 6 + Math.sin(t * 4 + i) * 3;
      }
      const a = w.free ? clamp(1 + (w.y - oy) / 160, 0, 1) : this.fade;
      w.img.setPosition(w.x, w.y).setAlpha(a * (0.75 + 0.25 * Math.sin(t * 6 + i))).setScale(S * (0.8 + 0.1 * Math.sin(t * 5 + i)));
    }
  }
}
