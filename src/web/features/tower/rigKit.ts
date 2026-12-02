// Shared parts of the Tower bosses' rigs (golemBoss.ts, wraithBoss.ts, hydraBoss.ts; how they work: docs/design/RIGS.md).
// The approach: every part (body, limbs, each face mood, props, particles) is painted ONCE with Canvas 2D into a texture
// at BAKE_RES (art/rig.ts); the rig animates Images with transforms only (position, scale for squash and stretch, rotation,
// alpha, tint, texture swaps for faces and wing frames). No Graphics are redrawn per frame, and nothing is allocated per
// frame: particles come from a fixed pool. Display only: nothing here touches the fight.
import Phaser from 'phaser';
import { BAKE_RES, bake as bakeArt, type Ctx } from '../../art/rig';

/** where the anchor is this frame and how it looks */
export interface RigPose { x: number; y: number; rot: number; alpha: number; visible: boolean; tint: number | null }
export interface Pt { x: number; y: number }

/** what an ultimate's cut-scene aims at */
export interface UltCtx {
  /** the chests of the heroes it hits (standing ones) */
  targets: Pt[];
  /** the middle of those heroes' feet (x), and the floor (y) */
  teamX: number;
  floorY: number;
}

export interface BossRig {
  /** start hidden (or asleep); enter() brings it in */
  hide(): void;
  /** its entrance after the team walks in */
  enter(): void;
  roar(): void;
  /** it takes a hit (big = a big share of its HP) */
  hurt(big: boolean): void;
  /** a normal move landing on these chests */
  attack(id: string, targets: Pt[]): void;
  /** a timed ultimate's wind-up for ms */
  windup(ms: number): void;
  /** a break or an interrupt: dizzy for ms */
  dizzy(ms: number): void;
  recover(): void;
  /** the in-room half of an ultimate's cut-scene; calls onLand when it lands (at CUT[id].land of ms) */
  ult(id: string, ctx: UltCtx, ms: number, onLand: () => void): void;
  /** beaten */
  die(): void;
  /** each frame: follow the anchor; lookX = what it looks at; shielded = it has a shield up */
  update(dt: number, pose: RigPose, lookX: number, staggered: boolean, shielded: boolean): void;
  setDepth(d: number): void;
  destroy(): void;
  /** freeze on its cut-in portrait face (roaring) */
  portraitFace(): void;
  /** it dodged a hit (only monsters with dodge charges: the Moon Bat) */
  dodge?(): void;
  /** it reflects hits for ms (the Thorn Beast bristles) */
  thorns?(ms: number): void;
}

// ---------- small helpers ----------

export const TAU = Math.PI * 2;
export const GRAV = 1900;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** random in [a, b) (display only; the fight never sees it) */
export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** mix two colours (k = 0 → a, 1 → b) */
export const mix = (a: number, b: number, k: number) => {
  const q = clamp(k, 0, 1);
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - q) + ((b >> s) & 255) * q) << s;
  return ch(16) | ch(8) | ch(0);
};
export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
export const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

// ---------- baking ----------

export type { Ctx };
/** image scale for a baked texture to show at its world size */
export const S = 1 / BAKE_RES;

/** paint a texture once (w × h world units, at BAKE_RES: art/rig.ts, shared with the town); returns the key */
export function bake(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void): string {
  bakeArt(scene, key, w, h, draw);
  return key;
}

type Fill = number | string | CanvasGradient;
const fillOf = (f: Fill) => (typeof f === 'number' ? hex(f) : f);

/** a closed path through points */
export function path(c: Ctx, pts: Pt[]) {
  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
  c.closePath();
}
/** fill a closed shape, and stroke it with the thick dark outline when line is given */
export function shape(c: Ctx, pts: Pt[], fill: Fill | null, line: number | null = null, lw = 3) {
  path(c, pts);
  if (fill !== null) {
    c.fillStyle = fillOf(fill);
    c.fill();
  }
  if (line !== null) {
    c.lineWidth = lw;
    c.strokeStyle = hex(line);
    c.stroke();
  }
}
export function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number, fill: Fill | null, line: number | null = null, lw = 3) {
  c.beginPath();
  c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
  if (fill !== null) {
    c.fillStyle = fillOf(fill);
    c.fill();
  }
  if (line !== null) {
    c.lineWidth = lw;
    c.strokeStyle = hex(line);
    c.stroke();
  }
}
/** a stroked open line through points */
export function line(c: Ctx, pts: Pt[], color: number | string, lw = 3) {
  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
  c.lineWidth = lw;
  c.strokeStyle = typeof color === 'number' ? hex(color) : color;
  c.stroke();
}
/** an arc stroke (smiles, closed happy eyes) */
export function arc(c: Ctx, x: number, y: number, r: number, a0: number, a1: number, color: number | string, lw = 3) {
  c.beginPath();
  c.arc(x, y, r, a0, a1);
  c.lineWidth = lw;
  c.strokeStyle = typeof color === 'number' ? hex(color) : color;
  c.stroke();
}
/** a rounded, slightly lumpy outline (rocks, blobs); seed picks the lumps */
export function lumpy(cx: number, cy: number, rx: number, ry: number, seed: number, n = 22, ex = 0.62, lump = 0.045): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * TAU;
    const co = Math.cos(th);
    const si = Math.sin(th);
    const k = 1 + lump * Math.sin(seed * 12.9898 + i * 78.233);
    pts.push({ x: cx + Math.sign(co) * Math.abs(co) ** ex * rx * k, y: cy + Math.sign(si) * Math.abs(si) ** ex * ry * k });
  }
  return pts;
}
/** a spiral line (dizzy eyes) */
export function spiralPath(c: Ctx, x: number, y: number, r: number, color: number, lw = 2.2) {
  c.beginPath();
  for (let k = 0; k <= 40; k++) {
    const a = (k / 40) * TAU * 2.2;
    const rr = (k / 40) * r;
    if (k) c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else c.moveTo(x, y);
  }
  c.lineWidth = lw;
  c.strokeStyle = hex(color);
  c.stroke();
}
/** a four-point twinkle */
export function twinklePath(c: Ctx, x: number, y: number, r: number, color = 0xffffff) {
  c.fillStyle = hex(color);
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.quadraticCurveTo(x, y, x, y + r);
  c.quadraticCurveTo(x, y, x - r, y);
  c.quadraticCurveTo(x, y, x, y - r);
  c.fill();
}
/** a soft radial glow */
export function softGlow(c: Ctx, x: number, y: number, r: number, color: number, a = 1) {
  const gr = c.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, rgba(color, a));
  gr.addColorStop(0.45, rgba(color, a * 0.45));
  gr.addColorStop(1, rgba(color, 0));
  c.fillStyle = gr;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

/** shared soft textures: a white glow (tint it, ADD blend), a soft shadow, a dot, a puff */
export function bakeShared(scene: Phaser.Scene) {
  bake(scene, 'rig_glow', 64, 64, (c) => softGlow(c, 32, 32, 32, 0xffffff));
  bake(scene, 'rig_shadow', 64, 16, (c) => {
    c.save();
    c.scale(1, 0.25);
    softGlow(c, 32, 32, 32, 0x000000, 0.9);
    c.restore();
  });
  bake(scene, 'rig_dot', 12, 12, (c) => ellipse(c, 6, 6, 5, 5, 0xffffff));
  bake(scene, 'rig_puff', 32, 32, (c) => softGlow(c, 16, 16, 16, 0xffffff, 0.9));
  bake(scene, 'rig_star', 24, 24, (c) => twinklePath(c, 12, 12, 11));
}

/** an Image of a baked texture, at its world size */
export function part(scene: Phaser.Scene, key: string, ox = 0.5, oy = 0.5) {
  return scene.add.image(0, 0, key).setOrigin(ox, oy).setScale(S);
}

// ---------- the particle pool ----------

export interface Particle {
  img: Phaser.GameObjects.Image;
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** gravity (0 floats; < 0 rises) */
  g: number;
  life: number;
  max: number;
  rot: number;
  vr: number;
  /** size (× the texture's world size) at birth, and how much it grows by the end */
  size: number;
  grow: number;
  alpha: number;
  /** the floor it lands on; stick = it stays there (a rock, a puddle), else it dies on landing */
  ground: number;
  stick: boolean;
  /** a tag for onLand (0 = nothing) */
  land: number;
  /** squash it flat while it lies (puddles) */
  flat: number;
}
export interface SpawnOpt { g?: number; max?: number; rot?: number; vr?: number; size?: number; grow?: number; alpha?: number; ground?: number; stick?: boolean; tint?: number; land?: number; add?: boolean; flat?: number }

/**
 * A fixed pool of Images for particles (chips, dust, globs, sparks, puddles): made once up to `cap`, reused, the
 * oldest recycled when full. step() moves them; nothing is allocated once the pool is full.
 */
export class Pool {
  private items: Particle[] = [];
  private next = 0;
  /** called when a particle with land > 0 lands */
  onLand: ((p: Particle) => void) | null = null;
  constructor(private scene: Phaser.Scene, private depth: number, private cap: number) {}

  setDepth(d: number) {
    this.depth = d;
    for (const p of this.items) p.img.setDepth(d);
  }

  spawn(key: string, x: number, y: number, vx: number, vy: number, o: SpawnOpt = {}): Particle {
    let p: Particle | undefined;
    for (const q of this.items) {
      if (!q.alive) {
        p = q;
        break;
      }
    }
    if (!p) {
      if (this.items.length < this.cap) {
        p = { img: this.scene.add.image(0, 0, key).setDepth(this.depth), alive: false, x: 0, y: 0, vx: 0, vy: 0, g: 0, life: 0, max: 1, rot: 0, vr: 0, size: 1, grow: 0, alpha: 1, ground: 1e9, stick: false, land: 0, flat: 1 };
        this.items.push(p);
      } else {
        p = this.items[this.next];
        this.next = (this.next + 1) % this.items.length;
      }
    }
    p.alive = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.g = o.g ?? GRAV;
    p.life = 0;
    p.max = o.max ?? 1200;
    p.rot = o.rot ?? 0;
    p.vr = o.vr ?? 0;
    p.size = o.size ?? 1;
    p.grow = o.grow ?? 0;
    p.alpha = o.alpha ?? 1;
    p.ground = o.ground ?? 1e9;
    p.stick = o.stick ?? false;
    p.land = o.land ?? 0;
    p.flat = o.flat ?? 1;
    p.img.setTexture(key).setVisible(true).setAlpha(p.alpha).setBlendMode(o.add ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
    if (o.tint !== undefined) p.img.setTint(o.tint);
    else p.img.clearTint();
    return p;
  }

  /** physics for s seconds */
  step(s: number) {
    for (const p of this.items) {
      if (!p.alive) continue;
      p.life += s * 1000;
      if (p.g !== 0 || p.vx !== 0 || p.vy !== 0) {
        p.vy += p.g * s;
        p.x += p.vx * s;
        p.y += p.vy * s;
        p.rot += p.vr * s;
        if (p.g > 0 && p.y >= p.ground && p.vy > 0) {
          p.y = p.ground;
          if (p.land && this.onLand) this.onLand(p);
          if (!p.stick) {
            this.kill(p);
            continue;
          }
          p.vy = Math.abs(p.vy) > 160 ? -Math.abs(p.vy) * 0.3 : 0;
          p.vx *= 0.5;
          p.vr *= 0.4;
          if (p.vy === 0) {
            p.vx = 0;
            p.vr = 0;
            p.g = 0;
          }
        }
      }
      if (p.life >= p.max) this.kill(p);
    }
  }

  private kill(p: Particle) {
    p.alive = false;
    p.img.setVisible(false);
  }

  /** move the Images to the particles (once a frame) */
  draw(alpha: number) {
    for (const p of this.items) {
      if (!p.alive) continue;
      const k = p.life / p.max;
      const fade = p.stick ? 1 - clamp((k - 0.75) / 0.25, 0, 1) : 1 - k * k;
      const sc = p.size * (1 + p.grow * k) * S;
      p.img.setPosition(p.x, p.y).setRotation(p.rot).setScale(sc, sc * (p.g === 0 && p.stick ? p.flat : 1)).setAlpha(p.alpha * fade * alpha);
    }
  }

  /** the topmost resting particle with this tag (the bird lands on the rock pile) */
  top(land: number): Particle | null {
    let best: Particle | null = null;
    for (const p of this.items) if (p.alive && p.land === land && p.g === 0 && (!best || p.y < best.y)) best = p;
    return best;
  }

  setVisible(v: boolean) {
    for (const p of this.items) p.img.setVisible(v && p.alive);
  }

  destroy() {
    for (const p of this.items) p.img.destroy();
    this.items = [];
  }
}

// ---------- the base rig ----------

/**
 * What every boss rig shares: three layers (under: shadow and floor marks; body: the character, scaled for squash and
 * stretch; pets: a companion in world space) and a particle pool above everything, the pose it follows, a squash spring,
 * a hop with gravity, a face timer with blinking, the tint passed down to the parts. A rig only sets transforms here.
 */
export abstract class RigBase implements BossRig {
  protected under: Phaser.GameObjects.Container;
  protected body: Phaser.GameObjects.Container;
  protected pets: Phaser.GameObjects.Container;
  protected pool: Pool;
  /** body parts that take the hit / stagger tint */
  protected tinted: Phaser.GameObjects.Image[] = [];
  private lastTint: number | null = null;
  protected t = 0;
  protected time = 0;
  protected sq = 0;
  protected sqV = 0;
  /** how hard the squash spring pulls back, and its damping */
  protected sqK = 160;
  protected sqD = 10;
  protected lift = 0;
  protected liftV = 0;
  /** scripted moves hold the lift (no gravity) */
  protected ride = false;
  protected face = 'idle';
  protected faceUntil = 0;
  protected blinkAt = 1800;
  protected blinkUntil = 0;
  protected hidden = false;
  /** the body is gone (crumbled): only the floor layer, pets and particles stay */
  protected bodyGone = false;
  protected dead = false;
  protected dizzyUntil = 0;
  protected stag = false;
  protected shielded = false;
  protected shakeUntil = 0;
  protected shakeAmt = 2;
  protected pose: RigPose = { x: 0, y: 0, rot: 0, alpha: 1, visible: false, tint: null };
  /** -1..1: where it looks (the front hero is to its left) */
  protected look = -1;

  /** poolCap = most pooled particles (64 for a boss, fewer for a common monster) */
  constructor(protected scene: Phaser.Scene, protected h: number, depth: number, protected portrait: boolean, poolCap = 64) {
    bakeShared(scene);
    this.under = scene.add.container(0, 0).setDepth(depth - 0.2);
    this.body = scene.add.container(0, 0).setDepth(depth);
    this.pets = scene.add.container(0, 0).setDepth(depth + 0.05);
    this.pool = new Pool(scene, portrait ? depth + 0.1 : 11.2, portrait ? 8 : poolCap);
  }

  setDepth(d: number) {
    this.under.setDepth(d - 0.2);
    this.body.setDepth(d);
    this.pets.setDepth(d + 0.05);
    if (this.portrait) this.pool.setDepth(d + 0.1);
  }

  destroy() {
    this.scene.tweens.killTweensOf(this);
    this.under.destroy();
    this.body.destroy();
    this.pets.destroy();
    this.pool.destroy();
  }

  protected mood(f: string, ms: number) {
    if (this.dead) return;
    this.face = f;
    this.faceUntil = this.time + ms;
  }

  protected dizzyNow() {
    return this.stag || this.time < this.dizzyUntil;
  }

  update(dt: number, pose: RigPose, lookX: number, staggered: boolean, shielded: boolean) {
    this.pose = pose;
    this.time += dt;
    this.t += dt / 1000;
    this.stag = staggered;
    this.look = clamp((lookX - pose.x) / 160, -1, 1);
    if (shielded !== this.shielded) {
      this.shielded = shielded;
      this.onShield(shielded);
    }
    const show = pose.visible && !this.hidden;
    this.under.setVisible(show).setAlpha(pose.alpha);
    this.body.setVisible(show && !this.bodyGone).setAlpha(pose.alpha);
    this.pets.setVisible(show).setAlpha(pose.alpha);
    if (pose.tint !== this.lastTint) {
      this.lastTint = pose.tint;
      tintAll(this.tinted, pose.tint);
    }
    this.script();
    // physics in small steps
    let left = Math.min(dt, 100) / 1000;
    while (left > 0) {
      const s = Math.min(left, 1 / 120);
      left -= s;
      const rest = this.dead ? 0 : this.breath() + (staggered ? 0.04 * Math.sin(this.t * 6.5) : 0);
      this.sqV += (-this.sqK * (this.sq - rest) - this.sqD * this.sqV) * s;
      this.sq = clamp(this.sq + this.sqV * s, -0.3, 0.35);
      if (!this.ride) {
        this.liftV -= GRAV * s;
        this.lift += this.liftV * s;
        if (this.lift <= 0) {
          if (this.liftV < -200) this.land(-this.liftV);
          this.lift = 0;
          this.liftV = 0;
        }
      }
      this.pool.step(s);
      this.step(s);
    }
    if (this.time > this.faceUntil && !this.dead) this.face = this.restFace();
    if (this.time > this.blinkAt) {
      this.blinkUntil = this.time + 130;
      this.blinkAt = this.time + 2000 + Math.random() * 2600;
    }
    if (!show) {
      this.pool.setVisible(false);
      return;
    }
    const jx = this.time < this.shakeUntil ? rnd(-this.shakeAmt, this.shakeAmt) : 0;
    this.body.setPosition(pose.x + jx, pose.y - this.lift).setRotation(pose.rot).setScale(1 + this.sq * 0.7, 1 - this.sq * 0.7);
    this.render();
    this.pool.draw(pose.alpha);
  }

  /** the face it falls back to when no mood is set */
  protected restFace(): string {
    return this.dizzyNow() ? 'dizzy' : 'idle';
  }
  /** the squash it breathes around at rest */
  protected breath() {
    return 0.015 * Math.sin(this.t * 1.8);
  }
  /** local (the body container: feet at 0, 0, before the hop and squash) → world, ignoring the small anchor rotation */
  protected wx(lx: number) {
    return this.pose.x + lx * (1 + this.sq * 0.7);
  }
  protected wy(ly: number) {
    return this.pose.y - this.lift + ly * (1 - this.sq * 0.7);
  }
  protected lx(wx: number) {
    return (wx - this.pose.x) / (1 + this.sq * 0.7);
  }
  protected ly(wy: number) {
    return (wy - this.pose.y + this.lift) / (1 - this.sq * 0.7);
  }

  /** moves scripted by time (called once a frame before the physics) */
  protected script() {}
  /** extra physics per small step (springs, pets) */
  protected step(_s: number) {}
  /** landing from a hop */
  protected land(_v: number) {}
  /** its shield came up or went away */
  protected onShield(_on: boolean) {}
  /** set the parts' transforms and textures for this frame */
  protected abstract render(): void;

  abstract hide(): void;
  abstract enter(): void;
  abstract roar(): void;
  abstract hurt(big: boolean): void;
  abstract attack(id: string, targets: Pt[]): void;
  abstract windup(ms: number): void;
  abstract dizzy(ms: number): void;
  abstract recover(): void;
  abstract ult(id: string, ctx: UltCtx, ms: number, onLand: () => void): void;
  abstract die(): void;
  abstract portraitFace(): void;
}

/** set or clear a tint on a list of Images (call when the tint changed) */
export function tintAll(imgs: Phaser.GameObjects.Image[], t: number | null) {
  for (const i of imgs) {
    if (t === null || t === 0xffffff) i.clearTint();
    else i.setTint(t);
  }
}

/** a 2D spring: x/y chase a goal (k = stiffness, d = damping) */
export interface Spring2 { x: number; y: number; vx: number; vy: number }
export function spring2(sp: Spring2, gx: number, gy: number, k: number, d: number, s: number) {
  sp.vx += (k * (gx - sp.x) - d * sp.vx) * s;
  sp.vy += (k * (gy - sp.y) - d * sp.vy) * s;
  sp.x += sp.vx * s;
  sp.y += sp.vy * s;
}
