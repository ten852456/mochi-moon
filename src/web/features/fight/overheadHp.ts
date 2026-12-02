import type Phaser from 'phaser';

/**
 * A small HP bar over each fighter's head in the arena (owner 2026-12-02: the HUD band at the top is too far from the
 * action to watch both). It reads the same HP / shield values the HUD gets in the same frame (CombatScene.update hands
 * both the state after the held events), so it stays in step with the HUD bar and the damage numbers.
 *
 * Looks like the HUD bar: green HP that turns amber at 35% or less, a red "recent damage" segment that trails behind,
 * the shield on the bar right after the HP (a thin strip on top when HP is full), the enemy's bar drains toward the
 * outside like the HUD's mirrored bar. Side colours on the frame (sky for us, pink for the enemy, as the HUD names).
 * Under 25% HP the frame pulses red, the HUD's near-death cue.
 *
 * Cheap: a handful of rectangles per fighter made once; a frame only moves them (x follows the fighter) and changes a
 * scaleX while a bar is still easing toward its value. Nothing is redrawn.
 */

const BAR_W = 62;
const BAR_H = 8;
const FRAME = 0x150e27;
const SIDE = [0x9ccbff, 0xffb3c7];
const HP = 0x5fd884;
const HP_LOW = 0xf0b84a;
const LAG = 0xff6b6b;
const SHIELD = 0x9fd3ff;
const NEAR = 0xff5f7e;
/** the HUD's thresholds: amber at 35% or less (hud.ts .low), near-death under 25% (hud.ts .near, danger.ts) */
const LOW = 0.35;
const NEAR_AT = 0.25;
/** HP eases over about this long (the HUD's 0.12s transition); the trail waits, then catches up (0.15s + 0.5s) */
const HP_MS = 45;
const LAG_WAIT = 150;
const LAG_MS = 170;

interface Bar {
  root: Phaser.GameObjects.Container;
  near: Phaser.GameObjects.Rectangle;
  lag: Phaser.GameObjects.Rectangle;
  hp: Phaser.GameObjects.Rectangle;
  shine: Phaser.GameObjects.Rectangle;
  sh: Phaser.GameObjects.Rectangle;
  shTop: Phaser.GameObjects.Rectangle;
  /** targets (0..1 of max HP) */
  tHp: number;
  tSh: number;
  /** shown values */
  dHp: number;
  dLag: number;
  /** scene time of the last drop (the trail waits LAG_WAIT after it) */
  hitAt: number;
  low: boolean;
  dead: boolean;
  /** alpha while fading out after a KO */
  a: number;
}

export class OverheadHp {
  private bars: Bar[];
  private on = false;
  private readonly still: boolean;

  /** y: the bar's centre line in world units (over the fighters' heads) */
  constructor(
    private scene: Phaser.Scene,
    pos: number[],
    y: number,
    depth: number,
    still: boolean,
  ) {
    this.still = still;
    const x0 = -BAR_W / 2;
    this.bars = pos.map((x, i) => {
      const rect = (x: number, w: number, h: number, c: number, a = 1) => scene.add.rectangle(x, 0, w, h, c, a).setOrigin(0, 0.5);
      const near = scene.add.rectangle(0, 0, BAR_W + 9, BAR_H + 9).setStrokeStyle(2, NEAR, 1).setAlpha(0);
      const frame = scene.add.rectangle(0, 0, BAR_W + 4, BAR_H + 4, FRAME, 0.92).setStrokeStyle(1.5, SIDE[i], 1);
      const lag = rect(x0, BAR_W, BAR_H, LAG, 0.8);
      const hp = rect(x0, BAR_W, BAR_H, HP);
      const shine = rect(x0, BAR_W, 2, 0xffffff, 0.35).setY(-BAR_H / 2 + 1.5);
      const sh = rect(x0, BAR_W, BAR_H, SHIELD, 0.95).setScale(0, 1);
      const shTop = rect(x0, BAR_W, 3, SHIELD).setY(-BAR_H / 2 - 1).setScale(0, 1);
      // the enemy's bar is mirrored like the HUD's (it drains toward the outside)
      const root = scene.add.container(x, y, [near, frame, lag, hp, shine, sh, shTop]).setDepth(depth).setScale(i === 1 ? -1 : 1, 1).setVisible(false);
      return { root, near, lag, hp, shine, sh, shTop, tHp: 1, tSh: 0, dHp: 1, dLag: 1, hitAt: 0, low: false, dead: false, a: 1 };
    });
  }

  /** a new fight: full bars from the fight's first state, no easing */
  begin(hp: readonly number[], maxHp: readonly number[], sh: readonly number[]) {
    this.on = true;
    this.bars.forEach((b) => {
      b.dead = false;
      b.a = 1;
      b.root.setVisible(true).setAlpha(1);
    });
    this.set(hp, maxHp, sh, [false, false]);
    this.snap();
  }

  hide() {
    this.on = false;
    for (const b of this.bars) b.root.setVisible(false);
  }

  /** the state this frame (the same values the HUD gets); only a change does anything */
  set(hp: readonly number[], maxHp: readonly number[], sh: readonly number[], dead: readonly boolean[]) {
    if (!this.on) return;
    for (let i = 0; i < this.bars.length; i++) {
      const b = this.bars[i];
      const max = Math.max(1, maxHp[i]);
      const h = Math.max(0, Math.min(1, hp[i] / max));
      const s = Math.max(0, sh[i]) / max;
      if (h < b.tHp - 1e-6) b.hitAt = this.scene.time.now;
      if (h !== b.tHp || s !== b.tSh) {
        b.tHp = h;
        b.tSh = s;
        this.paintShield(b);
        const low = h <= LOW;
        if (low !== b.low) {
          b.low = low;
          b.hp.setFillStyle(low ? HP_LOW : HP);
        }
      }
      b.dead = dead[i];
    }
  }

  /** after a skip: jump to the values, no trail */
  snap() {
    for (const b of this.bars) {
      b.dHp = b.dLag = b.tHp;
      b.hp.setScale(b.dHp, 1);
      b.shine.setScale(b.dHp, 1);
      b.lag.setScale(b.dLag, 1);
      this.paintShield(b);
    }
  }

  /** once per frame: follow the fighters (knockback, lunge, dodge) and ease the bars that are still moving. dt = real ms */
  update(dt: number, fighters: readonly { x: number }[]) {
    if (!this.on) return;
    const now = this.scene.time.now;
    const kHp = this.still ? 1 : Math.min(1, dt / HP_MS);
    const kLag = this.still ? 1 : Math.min(1, dt / LAG_MS);
    for (let i = 0; i < this.bars.length; i++) {
      const b = this.bars[i];
      const x = fighters[i].x;
      if (b.root.x !== x) b.root.x = x;
      if (b.dHp !== b.tHp) {
        b.dHp += (b.tHp - b.dHp) * kHp;
        if (Math.abs(b.tHp - b.dHp) < 0.002) b.dHp = b.tHp;
        b.hp.setScale(b.dHp, 1);
        b.shine.setScale(b.dHp, 1);
        if (b.tSh > 0) this.paintShield(b);
      }
      // the trail: a heal pulls it along at once; damage leaves it behind for a moment, then it catches up
      const lagTo = Math.max(b.dHp, b.tHp);
      if (b.dLag < lagTo) b.dLag = lagTo;
      else if (b.dLag > lagTo && (this.still || now - b.hitAt > LAG_WAIT)) {
        b.dLag += (lagTo - b.dLag) * kLag;
        if (b.dLag - lagTo < 0.002) b.dLag = lagTo;
      }
      if (b.lag.scaleX !== b.dLag) b.lag.setScale(b.dLag, 1);
      // near death: the frame pulses red (a steady ring with reduced motion)
      const near = !b.dead && b.tHp > 0 && b.tHp < NEAR_AT;
      const na = near ? (this.still ? 0.9 : 0.45 + 0.45 * Math.abs(Math.sin(now / 170))) : 0;
      if (b.near.alpha !== na) b.near.setAlpha(na);
      // KO: the bar fades out with the fighter
      if (b.dead && b.a > 0) {
        b.a = this.still ? 0 : Math.max(0, b.a - dt / 450);
        b.root.setAlpha(b.a);
      } else if (!b.dead && b.a < 1) {
        b.a = 1;
        b.root.setAlpha(1);
      }
    }
  }

  /** the shield sits right after the shown HP; with no room left (HP full) all of it shows as a strip on top (the HUD's way) */
  private paintShield(b: Bar) {
    const room = Math.max(0, 1 - b.dHp);
    const on = Math.min(room, b.tSh);
    if (on > 0.001) {
      b.sh.setPosition(-BAR_W / 2 + b.dHp * BAR_W, 0).setScale(on, 1);
      b.shTop.setScale(0, 1);
    } else {
      b.sh.setScale(0, 1);
      b.shTop.setScale(Math.min(1, b.tSh), 1);
    }
  }
}
