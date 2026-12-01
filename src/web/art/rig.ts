// Cheap character rigs (docs/design/RIGS.md): every part is painted ONCE into a texture at load (Canvas 2D at the
// canvas resolution), then animated with transforms only: scale for squash and stretch, rotation, offsets, alpha and
// frame swaps for faces and moods. Springs give the squash, the lag and the overshoot. Nothing here allocates per frame:
// particles come from a fixed pool, rigs keep their numbers in plain fields.
import type Phaser from 'phaser';
import { ZOOM } from '../app/view';

/** texture pixels per world unit: the canvas resolution, never above 2 (no point painting finer than the canvas) */
export const BAKE_RES = Math.min(2, ZOOM);
export type Ctx = CanvasRenderingContext2D;

/**
 * Paint a texture once (skipped when the key exists: load real art under the same key in preload and it wins).
 * w, h in world units; the canvas is BAKE_RES× that. Show it with `setScale(1 / BAKE_RES)` (or `bakedScale`).
 */
export function bake(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, Math.ceil(w * BAKE_RES), Math.ceil(h * BAKE_RES));
  if (!tex) return;
  const c = tex.getContext();
  c.scale(BAKE_RES, BAKE_RES);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  draw(c);
  tex.refresh();
}
/** display scale that shows a texture at its world size: 1/BAKE_RES for baked art, `w / width` for a loaded image */
export const bakedScale = (scene: Phaser.Scene, key: string, worldW: number) => {
  const f = scene.textures.getFrame(key);
  return f ? worldW / f.width : 1 / BAKE_RES;
};

/** A damped spring toward a target: x moves, v is its speed. step() in seconds; kick() adds speed. */
export class Spring {
  x = 0;
  v = 0;
  constructor(public k = 160, public damp = 10) {}
  step(s: number, target = 0) {
    this.v += (-this.k * (this.x - target) - this.damp * this.v) * s;
    this.x += this.v * s;
  }
  kick(v: number) {
    this.v += v;
  }
}

/** One particle: a pooled image moved by plain numbers (no tween objects). */
interface Part {
  img: Phaser.GameObjects.Image;
  live: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  max: number;
  s0: number;
  s1: number;
  a0: number;
  spin: number;
}

/**
 * A fixed set of images reused for every small effect (smoke, chips, sparkles, pops). spawn() takes the oldest when
 * all are busy, so the count never grows. update() moves the live ones; idle ones stay hidden.
 */
export class ParticlePool {
  private parts: Part[] = [];
  private next = 0;
  constructor(scene: Phaser.Scene, size: number, key: string, depth: number) {
    for (let i = 0; i < size; i++) {
      const img = scene.add.image(0, 0, key).setVisible(false).setDepth(depth);
      this.parts.push({ img, live: false, x: 0, y: 0, vx: 0, vy: 0, g: 0, life: 0, max: 1, s0: 1, s1: 1, a0: 1, spin: 0 });
    }
  }
  get size() {
    return this.parts.length;
  }
  /** s0 → s1 = display scale over the life; a0 = start alpha (fades to 0); ms = life */
  spawn(key: string, x: number, y: number, vx: number, vy: number, g: number, ms: number, s0: number, s1: number, a0 = 1, spin = 0, depth?: number, add = false) {
    const p = this.parts[this.next];
    this.next = (this.next + 1) % this.parts.length;
    p.live = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.g = g;
    p.life = 0;
    p.max = ms;
    p.s0 = s0;
    p.s1 = s1;
    p.a0 = a0;
    p.spin = spin;
    const img = p.img;
    if (img.texture.key !== key) img.setTexture(key);
    img.setPosition(x, y).setScale(s0).setAlpha(a0).setRotation(0).setVisible(true).setBlendMode(add ? 1 : 0);
    if (depth !== undefined) img.setDepth(depth);
    return img;
  }
  update(dt: number) {
    const s = dt / 1000;
    for (const p of this.parts) {
      if (!p.live) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.live = false;
        p.img.setVisible(false);
        continue;
      }
      p.vy += p.g * s;
      p.x += p.vx * s;
      p.y += p.vy * s;
      const k = p.life / p.max;
      p.img.x = p.x;
      p.img.y = p.y;
      p.img.setScale(p.s0 + (p.s1 - p.s0) * k);
      // hold, then fade out over the last 60%
      p.img.alpha = p.a0 * (k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6);
      if (p.spin) p.img.rotation += p.spin * s;
    }
  }
  clear() {
    for (const p of this.parts) {
      p.live = false;
      p.img.setVisible(false);
    }
  }
}
