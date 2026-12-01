// Big Mama Slime (F5 boss), drawn and animated by hand: the first monster with its own art instead of the emoji blob.
// A jelly body redrawn every frame (springs for squash and stretch, a wobbling outline, ripples after a hit), a face with
// moods (idle, angry, hurt, dizzy, roar, happy, dead), a crown on a lagging spring, bubbles and swallowed loot inside,
// a baby slime at her side, goo drops that splash into puddles. The scene keeps an invisible anchor image for the
// monster (its position, angle, alpha, tint and visibility); the rig follows it and adds its own motion on top.
// Display only: nothing here touches the fight.
import Phaser from 'phaser';

type Face = 'idle' | 'angry' | 'hurt' | 'dizzy' | 'roar' | 'happy' | 'dead';
interface Drop { x: number; y: number; vx: number; vy: number; r: number; c: number; ground: number }
interface Puddle { x: number; y: number; r: number; life: number; max: number }
interface Bubble { x: number; p: number; r: number; s: number }
/** where the anchor is this frame and how it looks */
export interface SlimePose { x: number; y: number; rot: number; alpha: number; visible: boolean; tint: number | null }

const COL = {
  base: 0x5fbf6a, dark: 0x2f7a45, light: 0xa6eaa0, line: 0x163020, gold: 0xffd36e, goldDark: 0xb07a10, gem: 0xff6b9a, gem2: 0x6bd0ff,
  blush: 0xff8fb0, mouth: 0x3a1020, tongue: 0xff7a9a, white: 0xffffff, ink: 0x1d1612,
};
const GRAV = 1900;
const N = 56;
const TAU = Math.PI * 2;
const mulc = (c: number, t: number | null) => {
  if (t === null || t === 0xffffff) return c;
  const r = (((c >> 16) & 255) * ((t >> 16) & 255)) / 255;
  const g = (((c >> 8) & 255) * ((t >> 8) & 255)) / 255;
  const b = ((c & 255) * (t & 255)) / 255;
  return (r << 16) | (g << 8) | b;
};

export class SlimeBoss {
  private g: Phaser.GameObjects.Graphics;
  private aura: Phaser.GameObjects.Graphics;
  private under: Phaser.GameObjects.Graphics;
  private fx: Phaser.GameObjects.Graphics;
  private babyG: Phaser.GameObjects.Graphics | null;
  private t = 0;
  // squash spring (> 0 wider and shorter) and the hop
  private sq = 0;
  private sqV = 0;
  lift = 0;
  private liftV = 0;
  /** tween-driven moves (the body slam) switch gravity off */
  ride = false;
  /** offset from the anchor (the slam leaps across the room) */
  ox = 0;
  private ripple = 0;
  private face: Face = 'idle';
  private faceUntil = 0;
  private blinkAt = 1800;
  private blinkUntil = 0;
  /** 0..1: puffed up for a wind-up */
  inflate = 0;
  private glow = 0;
  private shakeUntil = 0;
  private dizzyUntil = 0;
  private dead = false;
  melt = 0;
  private crownY = 0;
  private crownV = 0;
  private crown: { x: number; y: number; vx: number; vy: number; rot: number; vr: number; off: boolean; ground: number } = { x: 0, y: 0, vx: 0, vy: 0, rot: 0, vr: 0, off: false, ground: 0 };
  private drops: Drop[] = [];
  private puddles: Puddle[] = [];
  private bubbles: Bubble[] = [];
  private baby = { lift: 0, v: 0, next: 900, mood: 'idle' as 'idle' | 'scared' | 'cheer' | 'sad', moodUntil: 0, tear: 0 };
  private hidden = false;
  private pose: SlimePose = { x: 0, y: 0, rot: 0, alpha: 1, visible: false, tint: null };
  /** body size at rest */
  private W0: number;
  private H0: number;
  private look = -1;
  private time = 0;

  /** h = display height; portrait = a cut-in copy (no shadow, baby or puddles) */
  constructor(private scene: Phaser.Scene, h: number, depth: number, private portrait = false) {
    this.W0 = h * 1.02;
    this.H0 = h * 0.74;
    this.under = scene.add.graphics().setDepth(depth - 0.2);
    this.babyG = portrait ? null : scene.add.graphics().setDepth(depth + 0.05);
    this.aura = scene.add.graphics().setDepth(depth - 0.05).setBlendMode(Phaser.BlendModes.ADD);
    this.g = scene.add.graphics().setDepth(depth);
    this.fx = scene.add.graphics().setDepth(portrait ? depth + 0.1 : 11.2);
    for (let i = 0; i < 9; i++) this.bubbles.push({ x: Math.random() * 2 - 1, p: Math.random(), r: 2 + Math.random() * 4.5, s: 0.08 + Math.random() * 0.12 });
  }

  setDepth(d: number) {
    this.under.setDepth(d - 0.2);
    this.babyG?.setDepth(d + 0.05);
    this.aura.setDepth(d - 0.05);
    this.g.setDepth(d);
    if (this.portrait) this.fx.setDepth(d + 0.1);
  }

  destroy() {
    for (const o of [this.g, this.aura, this.under, this.fx, this.babyG]) o?.destroy();
  }

  // ---------- moves (the scene calls these on fight events) ----------

  private mood(f: Face, ms: number) {
    if (this.dead) return;
    this.face = f;
    this.faceUntil = this.time + ms;
  }

  /** start hidden above the room; dropIn() brings her down */
  hide() {
    this.hidden = true;
  }

  /** she drops from the ceiling, lands with a splat and roars */
  dropIn() {
    this.hidden = false;
    this.lift = 170;
    this.liftV = -100;
    this.mood('roar', 1100);
    this.scene.time.delayedCall(420, () => {
      this.shakeUntil = this.time + 500;
      this.sqV -= 3;
    });
  }

  /** a roar (no drop) */
  roar() {
    this.mood('roar', 900);
    this.sqV -= 4;
    this.shakeUntil = this.time + 400;
    this.babyHop(360, 'cheer', 900);
  }

  /** she takes a hit: squash, ripple, goo flies off her back */
  hurt(big: boolean) {
    if (this.dead) return;
    this.sqV = Math.min(this.sqV + (big ? 2.6 : 1), 4);
    this.ripple = Math.min(1.4, this.ripple + (big ? 1 : 0.45));
    if (this.dizzyUntil <= this.time && this.face !== 'roar') this.mood('hurt', big ? 380 : 200);
    const n = big ? 7 : 2;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.15) * 1.6;
      const sp = 160 + Math.random() * (big ? 260 : 140);
      this.spawn(this.pose.x + this.ox + this.W0 * 0.25, this.pose.y - this.lift - this.H0 * 0.55, Math.cos(a) * sp, Math.sin(a) * sp, 3 + Math.random() * (big ? 5 : 3));
    }
    if (big) this.babyHop(120, 'scared', 700);
  }

  /** a normal move: Bounce (a hop at the front hero) or Splat (globs at every target) */
  attack(id: string, targets: { x: number; y: number }[]) {
    if (this.dead) return;
    if (id === 'splat') {
      this.mood('roar', 520);
      this.sqV -= 4;
      const mx = this.pose.x + this.ox - this.W0 * 0.05;
      const my = this.pose.y - this.H0 * 0.42;
      for (const tg of targets) {
        for (let k = 0; k < 3; k++) {
          const T = 0.42 + k * 0.06;
          const dx = tg.x + (Math.random() - 0.5) * 20 - mx;
          const dy = tg.y + (Math.random() - 0.5) * 16 - my;
          this.spawn(mx, my, dx / T, (dy - 0.5 * GRAV * T * T) / T, 5 + Math.random() * 3);
        }
      }
      this.babyHop(260, 'cheer', 600);
    } else {
      this.mood('angry', 420);
      this.sqV += 3.5;
      this.scene.time.delayedCall(70, () => {
        if (!this.ride) this.liftV = 430;
      });
    }
  }

  /** a wind-up: she puffs up, glows red and trembles for ms */
  windup(ms: number) {
    if (this.dead) return;
    this.mood('angry', ms + 200);
    this.scene.tweens.killTweensOf(this);
    this.scene.tweens.add({ targets: this, inflate: 1, duration: Math.max(120, ms * 0.8), ease: 'Back.easeOut' });
    this.shakeUntil = this.time + ms;
    this.babyHop(200, 'cheer', ms);
  }

  /** a break or an interrupt: the air whooshes out, she spins dizzy for ms */
  dizzy(ms: number) {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    if (this.inflate > 0.05) {
      // the air rushes out of her top
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.2;
        this.spawn(this.pose.x + this.ox, this.pose.y - this.H0 * (1 + 0.16 * this.inflate), Math.cos(a) * 260, Math.sin(a) * 340, 2.5 + Math.random() * 2, COL.light);
      }
    }
    this.scene.tweens.add({ targets: this, inflate: 0, duration: 260, ease: 'Quad.easeIn' });
    this.dizzyUntil = this.time + ms;
    this.face = 'dizzy';
    this.faceUntil = this.time + ms;
    this.sqV += 4;
    this.ripple = 1.2;
    this.babyHop(140, 'scared', ms * 0.5);
  }

  recover() {
    this.dizzyUntil = 0;
    this.mood('angry', 700);
    this.sqV -= 3;
    if (!this.ride) this.liftV = 280;
  }

  /**
   * Body Slam, as a cut-scene the scene holds the fight for: she crouches, leaps out of the top of the room, her shadow
   * swells over the team, she crashes down on them (shockwave, goo everywhere) and hops back home. Lands at 80% of ms.
   */
  slam(targetX: number, ms: number, onLand: () => void) {
    if (this.dead) return;
    const tw = this.scene.tweens;
    tw.killTweensOf(this);
    this.ride = true;
    this.mood('roar', ms * 0.3);
    this.sqV += 7;
    const dx = targetX - this.pose.x;
    tw.chain({
      targets: this,
      tweens: [
        { inflate: 1, duration: ms * 0.18, ease: 'Quad.easeOut' },
        { lift: 420, ox: dx * 0.5, duration: ms * 0.17, ease: 'Cubic.easeOut', onStart: () => (this.sqV -= 8) },
        { ox: dx, duration: ms * 0.3, ease: 'Sine.easeInOut', onStart: () => this.mood('angry', ms * 0.5) },
        {
          lift: 0, duration: ms * 0.15, ease: 'Cubic.easeIn',
          onComplete: () => {
            this.sqV += 12;
            this.ripple = 1.6;
            this.inflate = 0.4;
            this.mood('happy', ms * 0.4);
            for (let i = 0; i < 26; i++) {
              const a = -Math.PI * (0.05 + Math.random() * 0.9);
              const sp = 220 + Math.random() * 420;
              this.spawn(targetX + (Math.random() - 0.5) * this.W0, this.pose.y - 6, Math.cos(a) * sp, Math.sin(a) * sp, 3 + Math.random() * 6);
            }
            for (let i = 0; i < 5; i++) this.puddles.push({ x: targetX + (i - 2) * this.W0 * 0.32, y: this.pose.y, r: 16 + Math.random() * 18, life: 0, max: 2600 });
            onLand();
          },
        },
        { lift: 80, ox: dx * 0.5, inflate: 0, duration: ms * 0.12, ease: 'Quad.easeOut', delay: ms * 0.05 },
        { lift: 0, ox: 0, duration: ms * 0.12, ease: 'Quad.easeIn', onComplete: () => { this.ride = false; this.sqV += 5; } },
      ],
    });
  }

  /** she is beaten: melts into a puddle, the crown pops off, the baby cries */
  die() {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.dead = true;
    this.face = 'dead';
    this.ride = true;
    this.inflate = 0;
    this.sqV += 6;
    this.ripple = 1.5;
    this.scene.tweens.add({ targets: this, melt: 1, lift: 0, ox: 0, duration: 1100, ease: 'Quad.easeIn' });
    const p = this.pose;
    const cr = this.crown;
    cr.off = true;
    cr.x = p.x + this.ox + this.W0 * 0.08;
    cr.y = p.y - this.lift - this.H0;
    cr.vx = -120;
    cr.vy = -480;
    cr.vr = -8;
    cr.rot = 0.2;
    cr.ground = p.y - 4;
    this.baby.mood = 'sad';
    this.baby.moodUntil = 1e12;
  }

  // ---------- each frame ----------

  /** follow the anchor; lookX = what she looks at (world x) */
  update(dt: number, pose: SlimePose, lookX: number, staggered: boolean) {
    this.pose = pose;
    this.time += dt;
    this.t += dt / 1000;
    this.look = Math.max(-1, Math.min(1, (lookX - pose.x) / 160));
    const show = pose.visible && !this.hidden;
    for (const o of [this.g, this.aura, this.under, this.fx, this.babyG]) o?.setVisible(show).setAlpha(pose.alpha);
    // physics in small steps
    let left = Math.min(dt, 100) / 1000;
    while (left > 0) {
      const s = Math.min(left, 1 / 120);
      left -= s;
      const target = this.dead ? 0 : 0.03 * Math.sin(this.t * 2.4) + (staggered ? 0.05 * Math.sin(this.t * 7) : 0);
      this.sqV += (-150 * (this.sq - target) - 9 * this.sqV) * s;
      this.sq = Math.max(-0.3, Math.min(this.ride ? 0.45 : 0.3, this.sq + this.sqV * s));
      if (!this.ride) {
        this.liftV -= GRAV * s;
        this.lift += this.liftV * s;
        if (this.lift <= 0) {
          if (this.liftV < -180) this.land(-this.liftV);
          this.lift = 0;
          this.liftV = 0;
        }
      }
      this.crownV += (-260 * (this.crownY - -this.sqV * 2.2) - 10 * this.crownV) * s;
      this.crownY += this.crownV * s;
      this.ripple = Math.max(0, this.ripple - s * 1.6);
      this.stepDrops(s);
      this.stepBaby(s);
      const cr = this.crown;
      if (cr.off) {
        cr.vy += GRAV * s;
        cr.x += cr.vx * s;
        cr.y += cr.vy * s;
        cr.rot += cr.vr * s;
        if (cr.y >= cr.ground) {
          cr.y = cr.ground;
          cr.vy = Math.abs(cr.vy) > 120 ? -Math.abs(cr.vy) * 0.35 : 0;
          cr.vx *= 0.6;
          cr.vr *= 0.5;
          if (cr.vy === 0) cr.vr = 0;
        }
      }
    }
    this.glow = this.inflate > 0.05 && !this.dead ? this.inflate : Math.max(0, this.glow - dt / 300);
    if (this.time > this.faceUntil && !this.dead) this.face = staggered || this.time < this.dizzyUntil ? 'dizzy' : 'idle';
    if (this.time > this.blinkAt) {
      this.blinkUntil = this.time + 120;
      this.blinkAt = this.time + 1800 + Math.random() * 2600;
    }
    if (!show) return;
    this.draw();
  }

  private land(v: number) {
    this.sqV += Math.min(9, v * 0.012);
    this.ripple = Math.min(1.4, this.ripple + v / 900);
    for (let i = 0; i < Math.min(10, Math.round(v / 90)); i++) {
      const side = i % 2 ? 1 : -1;
      this.spawn(this.pose.x + this.ox + side * this.W0 * 0.42, this.pose.y - 4, side * (80 + Math.random() * 160), -120 - Math.random() * 220, 2.5 + Math.random() * 3);
    }
    if (!this.portrait && v > 500) this.scene.cameras.main.shake(160, 0.006);
  }

  private spawn(x: number, y: number, vx: number, vy: number, r: number, c = COL.base) {
    if (this.drops.length > 80) this.drops.shift();
    this.drops.push({ x, y, vx, vy, r, c, ground: this.pose.y - 2 + Math.random() * 10 });
  }

  private stepDrops(s: number) {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.vy += GRAV * s;
      d.x += d.vx * s;
      d.y += d.vy * s;
      if (d.y >= d.ground && d.vy > 0) {
        this.drops.splice(i, 1);
        if (!this.portrait && this.puddles.length < 40) this.puddles.push({ x: d.x, y: d.ground, r: d.r * 1.8, life: 0, max: 1400 + Math.random() * 900 });
      }
    }
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const p = this.puddles[i];
      p.life += s * 1000;
      if (p.life >= p.max) this.puddles.splice(i, 1);
    }
  }

  private babyHop(v: number, mood: 'scared' | 'cheer', ms: number) {
    const b = this.baby;
    if (b.mood === 'sad') return;
    if (b.lift <= 0) b.v = v;
    b.mood = mood;
    b.moodUntil = this.time + ms;
  }

  private stepBaby(s: number) {
    const b = this.baby;
    b.v -= GRAV * s;
    b.lift += b.v * s;
    if (b.lift <= 0) {
      b.lift = 0;
      b.v = 0;
    }
    if (b.mood !== 'sad' && this.time > b.moodUntil) b.mood = 'idle';
    if (this.time > b.next && b.lift === 0 && b.mood !== 'sad') {
      b.v = b.mood === 'cheer' ? 320 : 170;
      b.next = this.time + (b.mood === 'cheer' ? 300 : 1300 + Math.random() * 1600);
    }
    if (b.mood === 'sad') b.tear = (b.tear + s * 1.4) % 1;
  }

  // ---------- drawing ----------

  /** the outline of the body (local, feet at 0,0) */
  private outline(w: number, hh: number, base: number): { x: number; y: number }[] {
    const pts: { x: number; y: number }[] = [];
    const cy = base - hh / 2;
    const t = this.t;
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TAU;
      const s = Math.sin(th);
      const c = Math.cos(th);
      const wob = 0.022 * Math.sin(3 * th + t * 1.8) + 0.016 * Math.sin(5 * th - t * 2.6) + this.ripple * 0.055 * Math.sin(7 * th + t * 16);
      const x = c * (w / 2) * (1 + wob);
      const y = s < 0 ? cy + s * (hh / 2) * (1 + wob) : cy + (hh / 2) * Math.pow(s, 0.32);
      pts.push({ x, y });
    }
    return pts;
  }

  private draw() {
    const { g, aura, under, fx } = this;
    const tint = this.pose.tint;
    const C = (c: number) => mulc(c, tint);
    g.clear();
    aura.clear();
    under.clear();
    fx.clear();
    const shake = this.time < this.shakeUntil ? 2.2 + this.inflate * 2 : 0;
    const jx = shake ? (Math.random() - 0.5) * shake * 2 : 0;
    const px = this.pose.x + this.ox + jx;
    const py = this.pose.y;
    g.setPosition(px, py).setRotation(this.pose.rot);
    aura.setPosition(px, py).setRotation(this.pose.rot);
    const sc = 1 + 0.18 * this.inflate;
    const w = this.W0 * sc * (1 + this.sq) * (1 + 0.28 * this.melt);
    const hh = Math.max(8, this.H0 * sc * (1 - this.sq * 0.85) * (1 - 0.86 * this.melt));
    const base = -this.lift;
    const cy = base - hh / 2;

    // under: shadow, puddles, the fallen crown
    if (!this.portrait) {
      const lf = Math.min(1, this.lift / 460);
      under.fillStyle(0x000000, 0.32 * (1 - lf * 0.5)).fillEllipse(px, py + 2, w * (0.95 - lf * 0.35) + lf * 60, 18 * (1 - lf * 0.4));
      for (const p of this.puddles) {
        const f = Math.min(1, p.life / 120);
        const a = 0.75 * (1 - Math.max(0, (p.life - p.max * 0.6) / (p.max * 0.4)));
        under.fillStyle(C(COL.dark), a).fillEllipse(p.x, p.y, p.r * 2 * f, p.r * 0.55 * f);
        under.fillStyle(C(COL.light), a * 0.6).fillEllipse(p.x - p.r * 0.25, p.y - p.r * 0.08, p.r * 0.7 * f, p.r * 0.16 * f);
      }
      this.drawBaby(C);
      if (this.crown.off) this.drawCrown(under, this.crown.x, this.crown.y, this.W0 * 0.3, this.crown.rot, C);
    }

    const pts = this.outline(w, hh, base);
    // the wind-up's red aura
    if (this.glow > 0.02) {
      const k = this.glow * (0.6 + 0.4 * Math.sin(this.t * 14));
      aura.fillStyle(0xff3355, 0.32 * k).fillPoints(pts.map((p) => ({ x: p.x * 1.14, y: cy + (p.y - cy) * 1.14 })), true);
      aura.fillStyle(0xff8a3a, 0.22 * k).fillPoints(pts.map((p) => ({ x: p.x * 1.06, y: cy + (p.y - cy) * 1.06 })), true);
    }
    // body: dark rim, body, lighter core, outline
    const inset = (k: number, ox: number, oy: number) => pts.map((p) => ({ x: ox + p.x * k, y: cy + oy + (p.y - cy) * k }));
    g.fillStyle(C(COL.dark), 0.96).fillPoints(pts, true);
    g.fillStyle(C(COL.base), 0.95).fillPoints(inset(0.9, -w * 0.02, -hh * 0.05), true);
    g.fillStyle(C(COL.light), 0.5).fillPoints(inset(0.58, -w * 0.1, -hh * 0.17), true);
    // swallowed loot and bubbles inside
    if (this.melt < 0.6) this.drawInside(w, hh, cy, C);
    g.lineStyle(3, COL.line, 0.95).strokePoints(pts, true);
    // drips hanging off the sides
    for (const side of [-1, 1]) {
      const dx = side * w * 0.36;
      const len = 7 + 4 * Math.sin(this.t * 2 + side);
      g.fillStyle(C(COL.dark), 1).fillEllipse(dx, base - 2 + len * 0.4, 9, len + 6);
      g.fillStyle(C(COL.light), 0.6).fillCircle(dx - 1.5, base + len * 0.2, 1.6);
    }
    // shine
    g.fillStyle(COL.white, 0.75).fillEllipse(-w * 0.22, cy - hh * 0.27, w * 0.17, hh * 0.1);
    g.fillStyle(COL.white, 0.9).fillCircle(-w * 0.1, cy - hh * 0.33, Math.max(1.5, w * 0.018));
    g.fillStyle(COL.white, 0.35).fillEllipse(w * 0.28, cy + hh * 0.12, w * 0.05, hh * 0.12);
    // crown
    if (!this.crown.off) this.drawCrown(g, w * 0.08, cy - hh / 2 + 4 + this.crownY, this.W0 * 0.3 * sc, 0.12 + this.sq * 0.2, C, true);
    // face
    this.drawFace(w, hh, cy);
    // drops in the air
    for (const d of this.drops) {
      fx.fillStyle(mulc(d.c, tint), 0.95).fillCircle(d.x, d.y, d.r);
      fx.fillStyle(COL.white, 0.6).fillCircle(d.x - d.r * 0.35, d.y - d.r * 0.35, d.r * 0.3);
    }
  }

  private drawInside(w: number, hh: number, cy: number, C: (c: number) => number) {
    const g = this.g;
    // a swallowed coin and a little bone, drifting
    const a = this.t * 0.6;
    const cx = w * 0.18 + Math.sin(a) * 4;
    const ccy = cy + hh * 0.22 + Math.cos(a * 1.3) * 3;
    g.fillStyle(C(COL.gold), 0.42).fillEllipse(cx, ccy, 15 * (0.6 + 0.4 * Math.abs(Math.cos(a))), 15);
    g.lineStyle(1.5, C(COL.goldDark), 0.4).strokeEllipse(cx, ccy, 15 * (0.6 + 0.4 * Math.abs(Math.cos(a))), 15);
    const bx = -w * 0.2 + Math.cos(a * 0.8) * 4;
    const by = cy + hh * 0.3;
    g.fillStyle(0xf4ecd8, 0.35).fillRect(bx - 9, by - 2, 18, 4);
    for (const s of [-1, 1]) g.fillCircle(bx + s * 9, by - 2.5, 3).fillCircle(bx + s * 9, by + 2.5, 3);
    // bubbles rise and pop at the top
    for (const b of this.bubbles) {
      b.p = (b.p + b.s / 60) % 1;
      const y = cy + hh * 0.42 - b.p * hh * 0.78;
      const x = b.x * w * 0.34 * Math.sqrt(1 - Math.min(0.95, Math.abs(b.p - 0.5) * 1.2));
      const r = b.r * (0.6 + b.p * 0.6);
      g.fillStyle(C(COL.light), 0.35 * (1 - b.p)).fillCircle(x, y, r);
      g.lineStyle(1, COL.white, 0.45 * (1 - b.p)).strokeCircle(x, y, r);
    }
  }

  private drawCrown(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, rot: number, C: (c: number) => number, onHead = false) {
    const h = w * 0.55;
    const pt = (lx: number, ly: number) => ({ x: x + lx * Math.cos(rot) - ly * Math.sin(rot), y: y + lx * Math.sin(rot) + ly * Math.cos(rot) });
    const shape = [pt(-w / 2, 0), pt(-w / 2, -h * 0.7), pt(-w * 0.28, -h * 0.35), pt(0, -h), pt(w * 0.28, -h * 0.35), pt(w / 2, -h * 0.7), pt(w / 2, 0)];
    g.fillStyle(C(COL.gold), 1).fillPoints(shape, true);
    g.lineStyle(2, C(COL.goldDark), 1).strokePoints(shape, true);
    const band = [pt(-w / 2, 0), pt(w / 2, 0), pt(w / 2, -h * 0.2), pt(-w / 2, -h * 0.2)];
    g.fillStyle(C(COL.goldDark), 0.6).fillPoints(band, true);
    const gem = (lx: number, ly: number, c: number, r: number) => {
      const p = pt(lx, ly);
      g.fillStyle(C(c), 1).fillCircle(p.x, p.y, r);
      g.fillStyle(COL.white, 0.8).fillCircle(p.x - r * 0.35, p.y - r * 0.35, r * 0.35);
    };
    gem(0, -h * 0.42, COL.gem, w * 0.09);
    gem(-w * 0.3, -h * 0.1, COL.gem2, w * 0.06);
    gem(w * 0.3, -h * 0.1, COL.gem2, w * 0.06);
    for (const [lx, ly] of [[-w / 2, -h * 0.7], [0, -h], [w / 2, -h * 0.7]]) {
      const p = pt(lx, ly);
      g.fillStyle(C(COL.gold), 1).fillCircle(p.x, p.y, w * 0.06);
    }
    if (onHead && Math.sin(this.t * 3) > 0.92) {
      // a twinkle on the top point
      const p = pt(0, -h);
      g.fillStyle(COL.white, 0.9).fillTriangle(p.x - 1.5, p.y, p.x + 1.5, p.y, p.x, p.y - 9).fillTriangle(p.x - 1.5, p.y, p.x + 1.5, p.y, p.x, p.y + 9);
      g.fillTriangle(p.x, p.y - 1.5, p.x, p.y + 1.5, p.x - 9, p.y).fillTriangle(p.x, p.y - 1.5, p.x, p.y + 1.5, p.x + 9, p.y);
    }
  }

  private drawFace(w: number, hh: number, cy: number) {
    const g = this.g;
    const f = this.face;
    const ey = cy - hh * 0.04;
    const ex = w * 0.17;
    const rx = w * 0.078;
    const ry = Math.max(3, hh * 0.13 * (f === 'roar' ? 1.2 : 1));
    const blink = this.time < this.blinkUntil && (f === 'idle' || f === 'angry');
    const lx = this.look * rx * 0.35;
    // cheeks
    if (f !== 'dead') {
      g.fillStyle(COL.blush, f === 'angry' || f === 'roar' ? 0.25 : 0.45).fillEllipse(-w * 0.28, ey + hh * 0.13, w * 0.1, hh * 0.06).fillEllipse(w * 0.28, ey + hh * 0.13, w * 0.1, hh * 0.06);
    }
    for (const s of [-1, 1]) {
      const x = s * ex;
      if (f === 'hurt') {
        g.lineStyle(3.5, COL.ink, 1).beginPath().moveTo(x - s * rx * 0.7, ey - ry * 0.6).lineTo(x + s * rx * 0.5, ey).lineTo(x - s * rx * 0.7, ey + ry * 0.6).strokePath();
      } else if (f === 'happy') {
        g.lineStyle(3.5, COL.ink, 1).beginPath().arc(x, ey + ry * 0.3, rx * 0.8, Math.PI * 1.1, Math.PI * 1.9).strokePath();
      } else if (f === 'dead') {
        g.lineStyle(3.5, COL.ink, 1).lineBetween(x - rx * 0.6, ey - ry * 0.5, x + rx * 0.6, ey + ry * 0.5).lineBetween(x - rx * 0.6, ey + ry * 0.5, x + rx * 0.6, ey - ry * 0.5);
      } else if (f === 'dizzy') {
        g.fillStyle(COL.white, 1).fillEllipse(x, ey, rx * 2, ry * 2);
        g.lineStyle(2, COL.ink, 1).strokeEllipse(x, ey, rx * 2, ry * 2);
        g.lineStyle(2.2, COL.ink, 1).beginPath();
        for (let k = 0; k <= 30; k++) {
          const a = (k / 30) * TAU * 2.2 + this.t * 9 * s;
          const r = (k / 30) * rx * 0.85;
          const p = { x: x + Math.cos(a) * r, y: ey + Math.sin(a) * r * (ry / rx) };
          if (k) g.lineTo(p.x, p.y);
          else g.moveTo(p.x, p.y);
        }
        g.strokePath();
      } else if (blink) {
        g.lineStyle(3.5, COL.ink, 1).lineBetween(x - rx * 0.8, ey, x + rx * 0.8, ey);
      } else {
        g.fillStyle(COL.white, 1).fillEllipse(x, ey, rx * 2, ry * 2);
        g.lineStyle(2, COL.ink, 1).strokeEllipse(x, ey, rx * 2, ry * 2);
        const pr = f === 'roar' ? rx * 0.38 : f === 'angry' ? rx * 0.5 : rx * 0.62;
        g.fillStyle(COL.ink, 1).fillEllipse(x + lx, ey + ry * 0.12, pr * 2, pr * 2.3);
        if (f === 'angry') g.fillStyle(0xff4d6a, 0.9).fillCircle(x + lx, ey + ry * 0.12, pr * 0.35);
        g.fillStyle(COL.white, 1).fillCircle(x + lx - pr * 0.35, ey - pr * 0.3, pr * 0.38);
        g.fillStyle(COL.white, 0.8).fillCircle(x + lx + pr * 0.3, ey + pr * 0.45, pr * 0.16);
      }
      if (f === 'angry' || f === 'roar') {
        // brows slant down to the middle
        g.lineStyle(4.5, COL.line, 1).lineBetween(x + s * rx * 1.1, ey - ry * 1.35, x - s * rx * 0.6, ey - ry * 0.85);
      }
    }
    // mouth
    const my = ey + hh * 0.19;
    const mw = w * 0.12;
    g.lineStyle(3, COL.ink, 1);
    if (f === 'roar') {
      const mh = hh * 0.2;
      g.fillStyle(COL.mouth, 1).fillEllipse(0, my + mh * 0.2, mw * 2, mh * 1.6);
      g.fillStyle(COL.tongue, 1).fillEllipse(0, my + mh * 0.6, mw * 1.1, mh * 0.6);
      g.fillStyle(COL.white, 1).fillTriangle(-mw * 0.6, my - mh * 0.5, -mw * 0.3, my - mh * 0.5, -mw * 0.45, my - mh * 0.05).fillTriangle(mw * 0.3, my - mh * 0.5, mw * 0.6, my - mh * 0.5, mw * 0.45, my - mh * 0.05);
      g.strokeEllipse(0, my + mh * 0.2, mw * 2, mh * 1.6);
    } else if (f === 'angry') {
      g.beginPath().moveTo(-mw, my + 3).lineTo(-mw * 0.4, my - 2).lineTo(0, my + 2).lineTo(mw * 0.4, my - 2).lineTo(mw, my + 3).strokePath();
      g.fillStyle(COL.white, 1).fillTriangle(-mw * 0.5, my - 1, -mw * 0.25, my - 1, -mw * 0.38, my + 6).fillTriangle(mw * 0.25, my - 1, mw * 0.5, my - 1, mw * 0.38, my + 6);
    } else if (f === 'hurt' || f === 'dizzy') {
      g.beginPath();
      for (let k = 0; k <= 12; k++) {
        const x = -mw + (k / 12) * mw * 2;
        const y = my + Math.sin(k * 1.3 + this.t * 10) * 2.5;
        if (k) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.strokePath();
      if (f === 'dizzy') g.fillStyle(COL.tongue, 1).fillEllipse(mw * 0.35, my + 5, mw * 0.5, 8);
    } else if (f === 'dead') {
      g.strokeEllipse(0, my + 2, mw * 0.6, 7);
    } else {
      // a sweet smile with one fang
      g.beginPath().arc(0, my - mw * 0.55, mw, Math.PI * 0.2, Math.PI * 0.8).strokePath();
      g.fillStyle(COL.white, 1).fillTriangle(mw * 0.2, my + mw * 0.22, mw * 0.46, my + mw * 0.16, mw * 0.36, my + mw * 0.45);
    }
  }

  private drawBaby(C: (c: number) => number) {
    const g = this.babyG;
    if (!g) return;
    g.clear();
    const b = this.baby;
    const x = this.pose.x - this.W0 * 0.56;
    const y = this.pose.y - b.lift;
    const sq = b.lift > 0 ? -0.12 : 0.04 * Math.sin(this.t * 4);
    const w = 30 * (1 + sq);
    const h = 24 * (1 - sq);
    this.under.fillStyle(0x000000, 0.25).fillEllipse(x, this.pose.y + 1, 26, 6);
    g.fillStyle(C(COL.dark), 1).fillEllipse(x, y - h / 2, w, h);
    g.fillStyle(C(COL.base), 1).fillEllipse(x - 1, y - h / 2 - 1.5, w * 0.86, h * 0.8);
    g.lineStyle(2, COL.line, 1).strokeEllipse(x, y - h / 2, w, h);
    g.fillStyle(COL.white, 0.8).fillEllipse(x - w * 0.2, y - h * 0.72, 6, 3);
    const ey = y - h * 0.5;
    const look = -1.5;
    if (b.mood === 'cheer') {
      g.lineStyle(2, COL.ink, 1).beginPath().arc(x - 5, ey + 2, 3, Math.PI * 1.1, Math.PI * 1.9).strokePath();
      g.beginPath().arc(x + 5, ey + 2, 3, Math.PI * 1.1, Math.PI * 1.9).strokePath();
      g.fillStyle(COL.mouth, 1).fillEllipse(x, ey + 6, 6, 5);
    } else if (b.mood === 'scared') {
      g.fillStyle(COL.white, 1).fillCircle(x - 5, ey, 3.6).fillCircle(x + 5, ey, 3.6);
      g.fillStyle(COL.ink, 1).fillCircle(x - 5 + look * 0.5, ey, 1.4).fillCircle(x + 5 + look * 0.5, ey, 1.4);
      g.lineStyle(1.5, COL.ink, 1).strokeEllipse(x, ey + 7, 4, 4);
    } else if (b.mood === 'sad') {
      g.lineStyle(2, COL.ink, 1).beginPath().arc(x - 5, ey - 1, 3, Math.PI * 0.1, Math.PI * 0.9).strokePath();
      g.beginPath().arc(x + 5, ey - 1, 3, Math.PI * 0.1, Math.PI * 0.9).strokePath();
      g.beginPath().arc(x, ey + 9, 3, Math.PI * 1.15, Math.PI * 1.85).strokePath();
      g.fillStyle(0x9fd3ff, 0.9 * (1 - b.tear)).fillCircle(x - 7, ey + 3 + b.tear * 10, 1.8).fillCircle(x + 7, ey + 3 + ((b.tear + 0.5) % 1) * 10, 1.8);
    } else {
      g.fillStyle(COL.ink, 1).fillCircle(x - 5 + look, ey, 2.2).fillCircle(x + 5 + look, ey, 2.2);
      g.fillStyle(COL.white, 1).fillCircle(x - 5.6 + look, ey - 0.8, 0.8).fillCircle(x + 4.4 + look, ey - 0.8, 0.8);
      g.lineStyle(1.5, COL.ink, 1).beginPath().arc(x, ey + 2, 2.5, Math.PI * 0.2, Math.PI * 0.8).strokePath();
    }
    g.fillStyle(COL.blush, 0.5).fillEllipse(x - 9, ey + 4, 5, 2.5).fillEllipse(x + 9, ey + 4, 5, 2.5);
  }

  /** a still frame for a cut-in portrait */
  portraitFace(f: Face) {
    this.face = f;
    this.faceUntil = 1e12;
  }
}
