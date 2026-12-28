// Town life (2026-12-01): every hero the player owns lives in the town as its own chibi (working at its job, idling
// on the plaza: wander, run, look around, sit, play together; walking to the arena while it is in a run), plus
// ordinary mochi townsfolk who stroll between the buildings, carry things, chat in pairs and wave, moon pups,
// lantern light, chimney smoke, moon motes, a gentle night tint from the local clock, and the pops when a job is
// collected. Display only: it reads the farm the server sent and never changes it.
//
// Cost rules (docs/design/RIGS.md): every part is a texture baked once (townIsoArt.ts; the heroes are small copies of
// chibi.ts's poses made at load), animated by transforms only. Particles come from one fixed pool. Nothing is created
// per frame. Townsfolk count follows the graphics tier and drops when the tier drops. The scene sleeping (a fight on
// screen) or a hidden tab stops all of it (Phaser does not step a sleeping scene or a hidden page).
import Phaser from 'phaser';
import { CHIBI_ORIGIN_Y, ensureChibi, ensureChibiExtras, lookKey, myLook } from '../../art/chibi';
import { fightSfx } from '../../art/audio';
import { BAKE_RES, ParticlePool, Spring, bakedScale } from '../../art/rig';
import { onPerf, perf, type Tier } from '../../app/perf';
import type { FarmView } from '../../app/api';
import { BUILDINGS } from './townData';
import { FOLK_PAL, PROPS, TOWN_TEX as T, type Mood, type PropId } from './townIsoArt';
import { LANTERNS, LAYOUT, POOL_HOME, PUP_TREE, W, arenaSpot, iso, walkPath, workSpot, type Pt } from './townIso';

/** depth bands: world objects sort by their feet (y); lights and UI float above */
export const DEPTH = { world: 10, night: 900, light: 950, ui: 1000, pop: 1100 } as const;
const PRODUCERS = ['lumber', 'mine', 'shrine'] as const;
type Producer = (typeof PRODUCERS)[number];
const RES_KEY: Record<Producer, string> = { lumber: 'resWood', mine: 'resOre', shrine: 'resCrystal' };
const HERO_H = 30;
/** generic townsfolk per graphics tier (pups come on top: 1–3) */
const FOLK_N: Record<Tier, number> = { high: 12, medium: 8, low: 4 };
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <X>(xs: readonly X[]): X => xs[Math.floor(Math.random() * xs.length)];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------------------------------------------------------------- the clock

/** Night keyframes over the local day: overlay colour, overlay alpha, light strength (moon night always, DESIGN §1). */
const NIGHT: [number, number, number, number][] = [
  // hour, colour, alpha, lights
  [0, 0x150c3a, 0.3, 1],
  [5, 0x150c3a, 0.28, 1],
  [6.5, 0xff9f8a, 0.1, 0.45],
  [8, 0x2a2150, 0, 0.25],
  [16, 0x2a2150, 0, 0.25],
  [18, 0xff8f9a, 0.12, 0.6],
  [20, 0x1c1450, 0.2, 0.85],
  [24, 0x150c3a, 0.3, 1],
];
const mix = (a: number, b: number, k: number) => {
  const ch = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
/** Tint for an hour of the day (0–24): overlay colour and alpha, and how strong lanterns and windows glow (0–1). */
export function nightAt(hour: number): { color: number; alpha: number; light: number } {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < NIGHT.length - 2 && NIGHT[i + 1][0] <= h) i++;
  const [h0, c0, a0, l0] = NIGHT[i];
  const [h1, c1, a1, l1] = NIGHT[i + 1];
  const k = (h - h0) / (h1 - h0 || 1);
  return { color: mix(c0, c1, k), alpha: a0 + (a1 - a0) * k, light: l0 + (l1 - l0) * k };
}
/** local hour; `?townHour=21.5` in the URL pins it (screenshots, checks) */
function localHour(): number {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('townHour') : null;
  if (q !== null && q !== '' && Number.isFinite(Number(q))) return Number(q);
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}

/**
 * Depth by the feet, set only when the foot moves a whole unit: Phaser re-sorts the whole display list on every
 * setDepth call (even an unchanged value), so setting it each frame would sort ~150 objects 30 times a second.
 */
function sortByFeet(o: Phaser.GameObjects.Container, y: number) {
  const d = DEPTH.world + Math.round(y);
  if (o.depth !== d) o.setDepth(d);
}

// ---------------------------------------------------------------- hero looks (small copies of chibi.ts poses)

const POSES = ['idle', 'cast', 'hit'] as const;
const EXTRA = ['blink', 'happy'] as const;
type Pose = (typeof POSES)[number] | (typeof EXTRA)[number];
/** `lk` = chibi.ts lookKey: a hero's worn look gets its own small textures */
const townKey = (lk: string, pose: Pose) => `town_chibi_${lk}_${pose}`;

/**
 * chibi.ts paints each pose at ~300×350 px; the town shows heroes 30 units tall. Drawing that big texture small
 * every frame wastes GPU fill and aliases, so each pose is copied once into a texture at the town's size (halving
 * step by step for a clean result). chibi.ts itself is only called, never changed.
 */
function shrinkPose(scene: Phaser.Scene, src: string, dst: string) {
  if (scene.textures.exists(dst) || !scene.textures.exists(src)) return;
  const img = scene.textures.get(src).getSourceImage() as HTMLCanvasElement | HTMLImageElement;
  const th = Math.ceil(HERO_H * BAKE_RES);
  const tw = Math.ceil((img.width * th) / img.height);
  let cur: HTMLCanvasElement | HTMLImageElement = img;
  let cw = img.width;
  let ch = img.height;
  while (ch / 2 > th) {
    const half = document.createElement('canvas');
    half.width = Math.ceil(cw / 2);
    half.height = Math.ceil(ch / 2);
    const hc = half.getContext('2d')!;
    hc.imageSmoothingQuality = 'high';
    hc.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
    cw = half.width;
    ch = half.height;
  }
  const tex = scene.textures.createCanvas(dst, tw, th);
  if (!tex) return;
  const c = tex.getContext();
  c.imageSmoothingQuality = 'high';
  c.drawImage(cur, 0, 0, tw, th);
  tex.refresh();
}

// ---------------------------------------------------------------- a walker (shared by heroes and folk)

/** Position, a waypoint list and a hop gait. Plain numbers; the path array is only replaced when a walk is planned. */
class Walk {
  x: number;
  y: number;
  path: Pt[] = [];
  i = 0;
  dir = 1;
  constructor(p: Pt, public speed: number) {
    this.x = p[0];
    this.y = p[1];
  }
  go(path: Pt[], speed?: number) {
    this.path = path;
    this.i = 0;
    if (speed) this.speed = speed;
  }
  stop() {
    this.i = this.path.length;
  }
  get moving() {
    return this.i < this.path.length;
  }
  get pos(): Pt {
    return [this.x, this.y];
  }
  /** move toward the next waypoint; true on arrival at the last one */
  step(s: number): boolean {
    if (!this.moving) return false;
    const [tx, ty] = this.path[this.i];
    const dx = tx - this.x;
    const dy = ty - this.y;
    const d = Math.hypot(dx, dy);
    const stepLen = this.speed * s;
    if (Math.abs(dx) > 0.5) this.dir = dx < 0 ? -1 : 1;
    if (d <= stepLen) {
      this.x = tx;
      this.y = ty;
      this.i++;
      return !this.moving;
    }
    this.x += (dx / d) * stepLen;
    this.y += (dy / d) * stepLen;
    return false;
  }
}

// ---------------------------------------------------------------- hero rig

/** work: at its job · walk · rest: standing (deciding) · look: looking round · sit · play: hopping with a friend */
type HeroState = 'work' | 'walk' | 'rest' | 'look' | 'sit' | 'play';
const WALK = 24;
const RUN = 50;

class HeroRig {
  readonly c: Phaser.GameObjects.Container;
  private img: Phaser.GameObjects.Image;
  private shadow: Phaser.GameObjects.Image;
  private shS: number;
  private ready = false;
  private extras = false;
  private pose: Pose | '' = '';
  /** the look it is drawn with (chibi.ts lookKey): the player's worn look when the hero has one */
  private lk = '';
  private tappable = false;
  readonly walk: Walk;
  private sq = new Spring(170, 11);
  private lean = new Spring(60, 9);
  private lift = 0;
  private liftV = 0;
  state: HeroState = 'rest';
  /** the landmark it works at (null = idle) */
  job: Producer | null;
  slot: number;
  /** where it stands now: a landmark id, 'arena' or 'plaza' */
  at: string;
  /** in a run (FarmView.inRun): it walks to the arena gate; its job keeps producing (owner, 2026-12-01) */
  fight: boolean;
  private timer = rand(1, 4);
  private beat = 0;
  private castUntil = 0;
  private blinkAt = rand(1.5, 4);
  private poseUntil = 0;
  private held: Pose = 'idle';
  private t = 0;
  /** the friend it plays with, and what to do when this walk ends */
  partner: HeroRig | null = null;
  private afterWalk: HeroState | null = null;
  /** the ⚔ badge over its worker spot while it is away fighting (made on first use) */
  private badge: Phaser.GameObjects.Image | null = null;
  private badgeAt: Pt = [0, 0];

  constructor(private life: TownLife, readonly hero: string, job: Producer | null, slot: number, fight: boolean) {
    const sc = life.scene;
    this.job = job;
    this.slot = slot;
    this.fight = fight;
    this.at = job ?? 'plaza';
    this.state = job ? 'work' : 'rest';
    const start = job ? workSpot(job, slot) : life.restSpot();
    this.walk = new Walk(start, WALK);
    this.shS = bakedScale(sc, T.shadow, 18);
    this.shadow = sc.add.image(0, 0, T.shadow).setScale(this.shS);
    this.img = sc.add.image(0, 0, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setVisible(false);
    if (life.still) this.snap();
    this.c = sc.add.container(start[0], start[1], [this.shadow, this.img]).setDepth(DEPTH.world + Math.round(start[1]));
    this.c.setAlpha(0);
    sc.tweens.add({ targets: this.c, alpha: 1, duration: 400 });
    this.redress();
  }

  /** Draw the hero with its current look (the player's worn look, else the class look); a new look swaps in once made. */
  redress() {
    const sc = this.life.scene;
    const seed = myLook(this.hero, 0);
    const lk = lookKey(this.hero, seed);
    if (lk === this.lk) return;
    this.lk = lk;
    void ensureChibi(sc, this.hero, seed).then((prefix) => {
      if (!this.c.active || this.lk !== lk) return;
      for (const p of POSES) shrinkPose(sc, `${prefix}_${p}`, townKey(lk, p));
      this.ready = true;
      this.extras = false;
      const was = this.pose || 'idle';
      this.pose = '';
      this.setPose(was === 'blink' || was === 'happy' ? 'idle' : was);
      this.img.setScale(1 / BAKE_RES).setVisible(true);
      if (!this.tappable) {
        this.tappable = true;
        // a tap on a hero: a startled hop, a happy face, and its job's window opens
        const fw = this.img.frame.width;
        const fh = this.img.frame.height;
        this.img.setInteractive({ hitArea: new Phaser.Geom.Rectangle(fw * 0.15, fh * 0.1, fw * 0.7, fh * 0.85), hitAreaCallback: Phaser.Geom.Rectangle.Contains, useHandCursor: true });
        this.img.on('pointerup', (p: Phaser.Input.Pointer) => this.life.tapped(p) && this.poke());
      }
      if (this.life.tier !== 'low')
        void ensureChibiExtras(sc, this.hero, seed).then(() => {
          if (!this.c.active || this.lk !== lk) return;
          for (const p of EXTRA) shrinkPose(sc, `${prefix}_${p}`, townKey(lk, p));
          this.extras = true;
        });
    });
  }

  private setPose(p: Pose) {
    if (!this.ready || p === this.pose) return;
    if ((p === 'blink' || p === 'happy') && !this.extras) p = p === 'happy' ? 'hit' : 'idle';
    this.pose = p;
    this.img.setTexture(townKey(this.lk, p));
  }
  /** a pose for a while (happy after a collect, hit when poked) */
  mood(p: 'happy' | 'hit', secs: number) {
    this.held = p;
    this.poseUntil = this.t + secs;
  }
  hop(v = 120) {
    if (this.lift <= 0) this.liftV = v;
    this.sq.kick(-3);
  }
  poke() {
    this.mood('hit', 0.5);
    this.hop(150);
    this.sq.kick(5);
    fightSfx('squish', { vol: 0.5, pitch: 3 });
    this.life.puff(T.sweat, this.walk.x + 8 * this.walk.dir, this.walk.y - HERO_H, 1);
    this.life.scene.time.delayedCall(500, () => this.c.active && this.mood('happy', 0.9));
    if (this.job) this.life.onHeroTap?.(this.job);
  }

  /** the server moved this hero (sent to a job, recalled, a new slot, a run started or ended) */
  reassign(job: Producer | null, slot: number, fight: boolean) {
    const changed = job !== this.job || slot !== this.slot || fight !== this.fight;
    this.job = job;
    this.slot = slot;
    this.fight = fight;
    if (!changed) return;
    this.endPlay();
    if (this.life.still) return this.snap();
    if (this.state !== 'walk') this.timer = 0;
    if (this.state !== 'walk' && this.state !== 'work') this.state = 'rest';
  }

  /**
   * prefers-reduced-motion: nobody walks, so put the hero straight where it belongs (its job, the arena gate while in
   * a run, or the plaza). Called on creation and on every reassignment.
   */
  snap() {
    const to = this.fight ? arenaSpot(this.slot) : this.job ? workSpot(this.job, this.slot) : this.life.restSpot();
    this.walk.stop();
    this.walk.x = to[0];
    this.walk.y = to[1];
    this.at = this.fight ? 'arena' : this.job ?? 'plaza';
    this.state = this.job && !this.fight ? 'work' : 'rest';
    this.afterWalk = null;
  }

  /** free for a game: an idle hero standing on the plaza */
  get playable() {
    return !this.job && !this.fight && !this.partner && this.at === 'plaza' && (this.state === 'rest' || this.state === 'look' || this.state === 'sit');
  }
  /** a friend asked to play: walk over to the meeting point */
  joinPlay(friend: HeroRig, to: Pt) {
    this.partner = friend;
    this.walk.go(walkPath(this.walk.pos, to), WALK);
    this.state = 'walk';
    this.afterWalk = 'play';
  }
  private endPlay() {
    const p = this.partner;
    this.partner = null;
    if (p && p.partner === this) {
      p.partner = null;
      if (p.state === 'play' || p.afterWalk === 'play') {
        p.afterWalk = null;
        p.state = 'rest';
        p.timer = rand(0.5, 2);
      }
    }
    if (this.afterWalk === 'play') this.afterWalk = null;
  }

  private plan() {
    const w = this.walk;
    if (this.fight) {
      if (this.at === 'arena') {
        // waiting at the gate between fights: a practice swing now and then
        this.castUntil = this.t + 0.35;
        this.sq.kick(-2.5);
        this.state = 'rest';
        this.timer = rand(2.5, 5);
        return;
      }
      w.go(walkPath(w.pos, arenaSpot(this.slot), [this.at, 'arena']), WALK);
      this.at = 'arena';
      this.state = 'walk';
      return;
    }
    if (this.job && this.at === this.job) {
      // back to work at the right slot (it may have changed)
      const spot = workSpot(this.job, this.slot);
      if (dist(w.pos, spot) > 2) {
        w.go([spot], WALK);
        this.state = 'walk';
      } else this.state = 'work';
      this.timer = rand(10, 22);
      return;
    }
    if (this.at !== 'plaza') {
      // leave the old job, the arena gate (or take a break) for the plaza
      w.go(walkPath(w.pos, this.life.restSpot(), [this.at]), WALK);
      this.at = 'plaza';
      this.state = 'walk';
      return;
    }
    if (this.job) {
      w.go(walkPath(w.pos, workSpot(this.job, this.slot), [this.job]), WALK);
      this.at = this.job;
      this.state = 'walk';
      return;
    }
    // an idle hero on the plaza: pick something to do
    const r = Math.random();
    if (r < 0.26) {
      w.go(walkPath(w.pos, this.life.restSpot()), WALK);
      this.state = 'walk';
    } else if (r < 0.4) {
      // a run to the far side
      const spots = [this.life.restSpot(), this.life.restSpot(), this.life.restSpot()];
      spots.sort((a, b) => dist(b, w.pos) - dist(a, w.pos));
      w.go(walkPath(w.pos, spots[0]), RUN);
      this.state = 'walk';
    } else if (r < 0.56) {
      this.state = 'look';
      this.timer = rand(1.8, 3);
      this.beat = 0;
    } else if (r < 0.76) {
      this.state = 'sit';
      this.timer = rand(3, 6);
    } else {
      const friend = this.life.playmate(this);
      if (!friend) {
        w.go(walkPath(w.pos, this.life.restSpot()), WALK);
        this.state = 'walk';
        return;
      }
      const m: Pt = [(w.x + friend.walk.x) / 2, (w.y + friend.walk.y) / 2];
      this.partner = friend;
      friend.joinPlay(this, [m[0] + 9, m[1]]);
      w.go(walkPath(w.pos, [m[0] - 9, m[1]]), WALK);
      this.state = 'walk';
      this.afterWalk = 'play';
    }
  }

  update(s: number, t: number) {
    this.t = t;
    const w = this.walk;
    let sqTarget = 0;
    if (this.state === 'walk') {
      if (w.step(s)) {
        this.sq.kick(3);
        w.speed = WALK;
        if (this.afterWalk === 'play' && this.partner) {
          this.state = 'play';
          this.timer = rand(3, 4.5);
          this.beat = this.partner.state === 'play' ? 0.25 : 0;
        } else if (this.job && this.at === this.job && !this.fight) {
          this.state = 'work';
          this.timer = rand(10, 22);
        } else {
          this.state = 'rest';
          this.timer = this.job || this.fight ? rand(2, 4) : rand(1.5, 4);
        }
        this.afterWalk = null;
      } else if (this.lift <= 0) {
        // the walk is a string of little hops (bigger, faster ones when running)
        this.liftV = w.speed > WALK ? 85 : 55;
        this.sq.kick(w.speed > WALK ? 3 : 2.2);
      }
    } else if (this.state !== 'work') {
      this.timer -= s;
      if (this.state === 'look') {
        // look one way, then the other
        this.beat -= s;
        if (this.beat <= 0) {
          this.beat = rand(0.5, 0.8);
          w.dir = -w.dir;
          this.sq.kick(-1);
        }
      } else if (this.state === 'sit') sqTarget = 0.2;
      else if (this.state === 'play' && this.partner) {
        w.dir = this.partner.walk.x < w.x ? -1 : 1;
        this.beat -= s;
        if (this.beat <= 0) {
          this.beat = 0.5;
          this.hop(110);
          this.mood('happy', 0.4);
          if (Math.random() < 0.35) this.life.puff(T.heart, w.x, w.y - HERO_H - 4, 1);
        }
      }
      if (this.timer <= 0) {
        if (this.state === 'play') this.endPlay();
        if (this.state === 'play' || this.state === 'look' || this.state === 'sit') {
          this.state = 'rest';
          this.timer = rand(0.5, 2);
        } else this.plan();
      }
    }
    // working: a beat every ~0.9 s, a cast pose with a squash and a chip off the job
    if (this.state === 'work' && this.job) {
      this.beat -= s;
      if (this.beat <= 0) {
        this.beat = rand(0.75, 1.05);
        this.castUntil = t + 0.32;
        this.sq.kick(-2.4);
        this.life.chip(this.job, w.x + 9 * w.dir, w.y - HERO_H * 0.55);
      }
      w.dir = this.slot % 2 ? -1 : 1; // face the building
      this.timer -= s;
      if (this.timer <= 0) {
        // a short break on the plaza now and then
        w.go(walkPath(w.pos, this.life.restSpot(), [this.job]), WALK);
        this.at = 'plaza';
        this.state = 'walk';
      }
    }
    // gravity for the hops
    if (this.lift > 0 || this.liftV > 0) {
      this.liftV -= 900 * s;
      this.lift += this.liftV * s;
      if (this.lift <= 0) {
        this.lift = 0;
        if (this.liftV < -60) this.sq.kick(Math.min(4, -this.liftV / 40));
        this.liftV = 0;
      }
    }
    this.sq.step(s, sqTarget);
    this.sq.x = Math.max(-0.25, Math.min(0.25, this.sq.x));
    this.lean.step(s, this.state === 'walk' ? (w.speed > WALK ? 0.16 : 0.08) * w.dir : 0);
    // pose: held mood, else cast on the beat, sitting = eyes closed, else idle with a blink now and then
    if (t < this.poseUntil) this.setPose(this.held);
    else if (t < this.castUntil) this.setPose('cast');
    else if (this.state === 'sit') this.setPose('blink');
    else if (t > this.blinkAt) {
      this.setPose('blink');
      if (t > this.blinkAt + 0.13) {
        this.blinkAt = t + rand(2, 4.5);
        this.setPose('idle');
      }
    } else this.setPose('idle');
    // transforms only
    const k = 1 / BAKE_RES;
    this.img.setScale(k * (1 + this.sq.x) * w.dir, k * (1 - 0.8 * this.sq.x));
    this.img.y = -this.lift;
    this.img.rotation = this.lean.x;
    this.shadow.setScale(this.shS * (1 - Math.min(0.5, this.lift / 40)));
    this.c.setPosition(w.x, w.y);
    sortByFeet(this.c, w.y);
    // the ⚔ badge stays over the job while the hero is away: the job keeps producing
    const away = this.fight && !!this.job;
    if (away && !this.badge) this.badge = this.life.scene.add.image(0, 0, T.sword).setScale(bakedScale(this.life.scene, T.sword, 15)).setDepth(DEPTH.ui + 5);
    if (this.badge) {
      this.badge.setVisible(away);
      if (away && this.job) {
        if (this.badgeAt[0] === 0) this.badgeAt = workSpot(this.job, this.slot);
        this.badge.setPosition(this.badgeAt[0], this.badgeAt[1] - HERO_H * 0.75 + Math.sin(t * 3 + this.slot) * 1.5);
      } else this.badgeAt = [0, 0];
    }
  }

  get pos(): Pt {
    return this.walk.pos;
  }
  /** it left the town (no longer owned): fade out; the ⚔ badge lives outside the container, so it goes too */
  leave() {
    this.endPlay();
    this.badge?.destroy();
    this.badge = null;
    this.life.scene.tweens.add({ targets: this.c, alpha: 0, duration: 400, onComplete: () => this.c.destroy(true) });
  }
}

// ---------------------------------------------------------------- jelly rig (mochi townsfolk and moon pups)

/** where each prop sits (offset, world units) and whether it rides the head (a hat / a load) or is held at the side */
const PROP_AT: Record<PropId, [number, number, number]> = {
  leaf: [1, -1, 1], lantern: [10, 9, 0], basket: [0, 1, 1], flower: [-6, 2, 1], bow: [5, 3, 1], parcel: [0, 1, 1], wood: [0, 1, 1],
};
/** walking: strolling between buildings · stop: standing at a door or on the plaza · chat: talking with a friend */
type FolkState = 'walk' | 'stop' | 'chat';

class JellyRig {
  readonly c: Phaser.GameObjects.Container;
  private body: Phaser.GameObjects.Image;
  private face: Phaser.GameObjects.Image;
  private ears: Phaser.GameObjects.Image | null;
  private prop: Phaser.GameObjects.Image | null;
  private hand: Phaser.GameObjects.Image | null;
  private emote: Phaser.GameObjects.Image | null;
  private shadow: Phaser.GameObjects.Image;
  private bs: number;
  private fs: number;
  private shS: number;
  private earS: number;
  private sq = new Spring(150, 9);
  private faceLag = new Spring(220, 14);
  private earLag = new Spring(70, 5);
  private propLag = new Spring(110, 7);
  private lift = 0;
  private liftV = 0;
  private look = 0;
  private moodKey: Mood = 'idle';
  private mood: Mood = 'idle';
  private moodUntil = 0;
  private blinkAt = rand(1, 4);
  readonly walk: Walk;
  state: FolkState = 'stop';
  private timer = rand(0.5, 3);
  private t = 0;
  /** the pup trots after this folk (a companion) */
  follow: JellyRig | null = null;
  /** generic folk stroll the roads; pups hop round a home spot */
  readonly pup: boolean;
  private homePt: Pt;
  readonly propId: PropId | null;
  /** body height at rest */
  private h: number;
  /** where it stands: a landmark id or 'plaza' */
  private at = 'plaza';
  /** the friend it is chatting with */
  friend: JellyRig | null = null;
  private waveUntil = 0;
  private waveCool = rand(2, 6);
  private emoteAt = 0;
  active = true;

  constructor(private life: TownLife, at: Pt, opts: { pal?: number; prop?: PropId | null; pup?: boolean; ears?: boolean; size?: number }) {
    const sc = life.scene;
    this.pup = !!opts.pup;
    this.homePt = at;
    this.walk = new Walk(at, this.pup ? 20 : rand(13, 17));
    const pal = opts.pal ?? 0;
    const bodyKey = this.pup ? T.pupBody : T.folkBody(pal);
    this.h = this.pup ? 10 : 15;
    this.bs = bakedScale(sc, bodyKey, this.pup ? 13.7 : 21.6);
    this.fs = bakedScale(sc, T.face('idle'), this.pup ? 13 : 17);
    this.shS = bakedScale(sc, T.shadow, this.pup ? 13 : 19);
    this.earS = bakedScale(sc, T.folkEars(pal), 15);
    this.shadow = sc.add.image(0, 0, T.shadow).setScale(this.shS);
    this.ears = !this.pup && opts.ears ? sc.add.image(0, 0, T.folkEars(pal)).setOrigin(0.5, 1).setScale(this.earS) : null;
    this.body = sc.add.image(0, 0, bodyKey).setOrigin(0.5, 0.96).setScale(this.bs);
    this.face = sc.add.image(0, 0, T.face('idle')).setScale(this.fs);
    this.hand = this.pup ? null : sc.add.image(0, 0, T.folkHand(pal)).setOrigin(0.5, 0.9).setScale(bakedScale(sc, T.folkHand(pal), 6)).setVisible(false);
    this.propId = opts.prop ?? null;
    this.prop = this.propId ? sc.add.image(0, 0, T.prop(this.propId)).setOrigin(0.5, 0.9).setScale(bakedScale(sc, T.prop(this.propId), this.pup ? 9 : 12)) : null;
    this.emote = this.pup ? null : sc.add.image(0, 0, T.chat).setOrigin(0.3, 1).setScale(bakedScale(sc, T.chat, 13)).setVisible(false);
    const parts: Phaser.GameObjects.GameObject[] = [this.shadow];
    for (const p of [this.ears, this.body, this.face, this.hand, this.prop, this.emote]) if (p) parts.push(p);
    this.c = sc.add.container(at[0], at[1], parts).setDepth(DEPTH.world + Math.round(at[1])).setScale(opts.size ?? 1);
    this.body.setInteractive({ useHandCursor: true });
    this.body.on('pointerup', (p: Phaser.Input.Pointer) => this.life.tapped(p) && this.poke());
  }

  setActive(on: boolean) {
    this.active = on;
    this.c.setVisible(on);
    if (!on) this.endChat();
  }
  setMood(m: Mood, secs: number) {
    this.mood = m;
    this.moodUntil = this.t + secs;
  }
  hop(v: number) {
    if (this.lift <= 0) this.liftV = v;
  }
  /** a tap: squish, surprise, a hop, then a happy heart */
  poke() {
    this.sq.kick(6);
    this.setMood('surprised', 0.45);
    this.hop(140);
    this.life.puff(T.sweat, this.walk.x + 7, this.walk.y - this.h - 4, 1);
    fightSfx('squish', { vol: 0.45, pitch: this.pup ? 8 : 4 });
    this.life.scene.time.delayedCall(450, () => {
      if (!this.c.active) return;
      this.setMood('happy', 1.1);
      this.hop(90);
      this.life.puff(T.heart, this.walk.x, this.walk.y - this.h - 6, 1);
    });
    this.follow?.react('happy');
  }
  /** a reaction from nearby events (a collect pop, the pup's friend was poked) */
  react(m: Mood) {
    this.setMood(m, 1);
    this.hop(m === 'happy' ? 110 : 70);
  }
  /** wave at someone passing by */
  wave(at: Pt) {
    if (this.pup || this.t < this.waveCool) return;
    this.waveCool = this.t + rand(6, 12);
    this.waveUntil = this.t + 1.3;
    this.walk.dir = at[0] < this.walk.x ? -1 : 1;
    this.setMood('happy', 1.3);
  }
  get free() {
    return this.active && !this.pup && this.state !== 'chat' && !this.friend;
  }
  /** start a chat with a friend standing close by */
  chat(friend: JellyRig) {
    this.friend = friend;
    this.state = 'chat';
    this.walk.stop();
    this.timer = rand(3, 5);
    this.emoteAt = this.t + (friend.friend === this ? 0.5 : 0);
  }
  private endChat() {
    const f = this.friend;
    this.friend = null;
    this.emote?.setVisible(false);
    if (this.state === 'chat') {
      this.state = 'stop';
      this.timer = rand(0.5, 2);
    }
    if (f && f.friend === this) f.endChat();
  }

  private plan() {
    const w = this.walk;
    if (this.follow) {
      // trot after the friend, a step behind
      const f = this.follow.walk;
      const to: Pt = [f.x - f.dir * 12, f.y + 3];
      if (dist(w.pos, to) > 6) w.go([to]);
      this.state = w.moving ? 'walk' : 'stop';
      this.timer = rand(0.4, 0.9);
      return;
    }
    if (this.pup) {
      w.go([[this.homePt[0] + rand(-22, 22), this.homePt[1] + rand(-9, 9)]]);
      this.state = 'walk';
      this.timer = rand(2, 6);
      return;
    }
    // townsfolk: off to a building's door (or the plaza) along the roads
    const r = Math.random();
    if (r < 0.7) {
      const b = pick(BUILDINGS);
      const [bx, by] = iso(b.pos[0], b.pos[1]);
      const door: Pt = [bx + rand(-16, 16), by + 26 + rand(-3, 3)];
      w.go(walkPath(w.pos, door, [this.at, b.id]));
      this.at = b.id;
    } else {
      w.go(walkPath(w.pos, this.life.restSpot(), [this.at]));
      this.at = 'plaza';
    }
    this.state = 'walk';
  }

  update(s: number, t: number, sleepy: boolean, lookX: number) {
    this.t = t;
    const w = this.walk;
    if (this.state === 'walk') {
      if (w.step(s)) {
        this.state = 'stop';
        this.timer = this.follow ? rand(0.3, 0.8) : this.pup ? rand(1, 4) : rand(2, 5);
        this.sq.kick(2);
        // face the building it came to
        if (this.at !== 'plaza') {
          const b = BUILDINGS.find((x) => x.id === this.at);
          if (b) w.dir = iso(b.pos[0], b.pos[1])[0] < w.x ? -1 : 1;
        }
      } else if (this.lift <= 0) {
        this.liftV = this.pup ? 70 : 50;
        this.sq.kick(-2);
      }
    } else {
      this.timer -= s;
      if (this.state === 'chat' && this.friend) {
        w.dir = this.friend.walk.x < w.x ? -1 : 1;
        // take turns: a bubble, a nod, then the friend's turn
        if (t > this.emoteAt) {
          this.emoteAt = t + 1.8;
          this.emote?.setVisible(true).setTexture(Math.random() < 0.7 ? T.chat : T.note);
          this.hop(60);
          this.setMood('happy', 0.8);
        } else if (t > this.emoteAt - 0.9) this.emote?.setVisible(false);
      }
      if (this.timer <= 0) {
        if (this.state === 'chat') this.endChat();
        else this.plan();
      }
    }
    if (this.lift > 0 || this.liftV > 0) {
      this.liftV -= 700 * s;
      this.lift += this.liftV * s;
      if (this.lift <= 0) {
        this.lift = 0;
        if (this.liftV < -40) this.sq.kick(Math.min(5, -this.liftV / 30));
        this.liftV = 0;
      }
    }
    // springs: squash (with a slow breathing target), the face lags behind the body, ears and loads swing late
    this.sq.step(s, 0.025 * Math.sin(t * 2.2 + this.homePt[0]));
    this.sq.x = Math.max(-0.3, Math.min(0.3, this.sq.x));
    this.faceLag.step(s, -this.liftV * 0.006);
    this.earLag.step(s, (w.moving ? -0.25 * w.dir : 0) + this.sq.v * 0.03);
    this.propLag.step(s, this.liftV * 0.0016 + (w.moving ? -0.12 * w.dir : 0));
    // mood: held, else sleepy late at night, else idle with blinks
    let m: Mood = t < this.moodUntil ? this.mood : sleepy && !w.moving && this.state !== 'chat' ? 'sleepy' : 'idle';
    if (m === 'idle' && t > this.blinkAt) {
      m = 'blink';
      if (t > this.blinkAt + 0.12) this.blinkAt = t + rand(1.8, 4.5);
    }
    if (m !== this.moodKey) {
      this.moodKey = m;
      this.face.setTexture(T.face(m));
    }
    // eyes slide toward what is going on
    const want = w.moving ? w.dir : this.state === 'chat' ? w.dir : Math.max(-1, Math.min(1, (lookX - w.x) / 120));
    this.look += (want - this.look) * Math.min(1, s * 4);
    // transforms only
    const sx = 1 + this.sq.x;
    const sy = 1 - 0.85 * this.sq.x;
    const top = -this.lift - this.h * sy;
    this.body.setScale(this.bs * sx, this.bs * sy);
    this.body.y = -this.lift;
    this.face.setPosition(this.look * 1.8, top + this.h * 0.52 + this.faceLag.x);
    this.face.setScale(this.fs * (1 + this.sq.x * 0.5), this.fs * (1 - this.sq.x * 0.4));
    if (this.ears) this.ears.setPosition(0, top + 3).setRotation(this.earLag.x).setScale(this.earS, this.earS * (1 - this.sq.x * 0.6));
    if (this.prop && this.propId) {
      const [px, py, onHead] = PROP_AT[this.propId];
      this.prop.setPosition(px * (onHead ? sx : 1), onHead ? top + py + this.faceLag.x * 0.5 : -this.lift - this.h * 0.5 + py);
      this.prop.rotation = this.propLag.x;
    }
    if (this.hand) {
      const waving = t < this.waveUntil;
      if (this.hand.visible !== waving) this.hand.setVisible(waving);
      if (waving) this.hand.setPosition(w.dir * 9 * sx, top + this.h * 0.45).setRotation(w.dir * (0.5 + 0.5 * Math.sin(t * 16)));
    }
    if (this.emote?.visible) this.emote.setPosition(w.dir * 4, top - 2);
    this.shadow.setScale(this.shS * (1 - Math.min(0.5, this.lift / 40)));
    this.c.setPosition(w.x, w.y);
    sortByFeet(this.c, w.y);
  }
  get pos(): Pt {
    return this.walk.pos;
  }
}

// ---------------------------------------------------------------- the life layer

interface LightSrc {
  glow: Phaser.GameObjects.Image;
  lamp: Phaser.GameObjects.Image | null;
  base: number;
  ph: number;
}
interface Fly {
  img: Phaser.GameObjects.Image;
  bx: number;
  by: number;
  ph: number;
  sp: number;
}
interface Emitter {
  id: string;
  x: number;
  y: number;
  kind: 'smoke' | 'incense' | 'sparks';
  every: number;
  next: number;
  /** only while the landmark has workers */
  needsWork: boolean;
}

export class TownLife {
  tier: Tier = perf().tier;
  /** prefers-reduced-motion: no particles, nobody moves (the town still shows who works where) */
  readonly still: boolean;
  private heroes = new Map<string, HeroRig>();
  /** generic townsfolk (pooled: made once for the boot tier, the extra ones hidden when the tier drops) */
  private folk: JellyRig[] = [];
  private pups: JellyRig[] = [];
  private pool: ParticlePool;
  private lights: LightSrc[] = [];
  private flies: Fly[] = [];
  private emitters: Emitter[] = [];
  private overlay: Phaser.GameObjects.Rectangle;
  private night = nightAt(localHour());
  private clockAt = 0;
  private meetAt = 0;
  private t = 0;
  private busy = new Set<string>();
  private popTexts: { txt: Phaser.GameObjects.Text; life: number; y0: number }[] = [];
  /** how much larger than designed the "+N" pops are drawn (the town sets it from the map's zoom and Large text) */
  textK = 1;
  private popNext = 0;
  /** a hero was tapped: show its job's window */
  onHeroTap?: (id: string) => void;

  constructor(
    readonly scene: Phaser.Scene,
    /** screen point of a landmark's door / chimney, from its sprite (fx, fy = fractions of the sprite box) */
    spot: (id: string, fx: number, fy: number) => Pt | null,
    /** the same check the map uses: the pointer-up landed on the canvas */
    readonly tapped: (p: Phaser.Input.Pointer) => boolean,
    still: boolean,
  ) {
    this.still = still;
    const tier = this.tier;
    this.pool = new ParticlePool(scene, still ? 4 : tier === 'high' ? 48 : tier === 'medium' ? 32 : 16, T.puff, DEPTH.world);
    // lantern posts: the post sorts with the world, the light floats above the night tint
    for (const [fx, fy] of LANTERNS) {
      const [x, y] = iso(fx, fy);
      scene.add.image(x, y, T.post).setOrigin(0.33, 0.97).setScale(bakedScale(scene, T.post, 18)).setDepth(DEPTH.world + y);
      const lamp = scene.add.image(x + 9.5, y - 38, T.lantern).setOrigin(0.5, 0).setScale(bakedScale(scene, T.lantern, 10)).setDepth(DEPTH.world + y + 0.1);
      const glow = scene.add.image(x + 9.5, y - 30, T.glow).setScale(bakedScale(scene, T.glow, 48)).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH.light);
      this.lights.push({ glow, lamp, base: 0.8, ph: Math.random() * 6 });
    }
    // warm windows and doors
    const WIN: [string, number, number, number][] = [
      ['hall', 0.5, 0.72, 0.7], ['lumber', 0.48, 0.66, 0.6], ['mine', 0.5, 0.66, 0.8], ['shrine', 0.5, 0.62, 0.6],
      ['market', 0.5, 0.55, 0.6], ['tower', 0.5, 0.78, 0.7], ['board', 0.5, 0.6, 0.5], ['arena', 0.5, 0.78, 0.5],
      ['hatch', 0.5, 0.68, 0.8], ['wardrobe', 0.5, 0.56, 0.6],
    ];
    for (const [id, fx, fy, a] of WIN) {
      const p = spot(id, fx, fy);
      if (!p) continue;
      const glow = scene.add.image(p[0], p[1], T.glow).setScale(bakedScale(scene, T.glow, 40)).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH.light);
      this.lights.push({ glow, lamp: null, base: a, ph: Math.random() * 6 });
    }
    // chimneys and work effects
    const EM: [string, number, number, Emitter['kind'], number, boolean][] = [
      ['lumber', 0.6, 0.12, 'smoke', 0.7, false], ['hall', 0.3, 0.2, 'smoke', 1.1, false], ['market', 0.3, 0.2, 'smoke', 1.6, false],
      ['shrine', 0.5, 0.7, 'incense', 0.9, true], ['mine', 0.5, 0.68, 'sparks', 1.3, true],
    ];
    for (const [id, fx, fy, kind, every, needsWork] of EM) {
      const p = spot(id, fx, fy);
      if (p) this.emitters.push({ id, x: p[0], y: p[1], kind, every: every * (tier === 'low' ? 2 : 1), next: Math.random() * every, needsWork });
    }
    // moon motes over the trees and plants, brighter at night
    const nFly = still ? 0 : tier === 'high' ? 12 : tier === 'medium' ? 6 : 0;
    const growth = [...LAYOUT.trees, ...LAYOUT.plants];
    for (let i = 0; i < nFly && growth.length; i++) {
      const [gx, gy] = pick(growth);
      const [x, y] = iso(gx, gy);
      const img = scene.add.image(x, y - 10, T.mote).setScale(bakedScale(scene, T.mote, 8)).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH.light);
      this.flies.push({ img, bx: x, by: y - 14, ph: Math.random() * 6, sp: rand(0.6, 1.3) });
    }
    // ordinary townsfolk: plain round mochi in a few pastel colours and sizes, some carrying things
    const roads = LAYOUT.walk;
    for (let i = 0; i < FOLK_N[tier]; i++) {
      const tile = roads[(i * 7 + 3) % roads.length];
      const [x, y] = iso(tile[0], tile[1]);
      const prop = i % 3 === 2 ? null : PROPS[i % PROPS.length];
      this.folk.push(new JellyRig(this, [x + rand(-6, 6), y], { pal: i % FOLK_PAL.length, prop, ears: i % 4 === 1, size: [1, 0.85, 1.12, 0.92, 1.05][i % 5] }));
    }
    // moon pups: one trots after a folk, one by the pool, one under a tree
    if (this.folk[1]) {
      const f = this.folk[1];
      const pup = new JellyRig(this, [f.pos[0] - 12, f.pos[1] + 3], { pup: true, prop: 'bow' });
      pup.follow = f;
      this.pups.push(pup);
    }
    this.pups.push(new JellyRig(this, POOL_HOME, { pup: true, prop: 'leaf' }));
    if (tier !== 'low' && PUP_TREE) this.pups.push(new JellyRig(this, iso(PUP_TREE[0] + 0.6, PUP_TREE[1] + 0.6), { pup: true }));
    // pooled "+N" labels for collects
    for (let i = 0; i < 3; i++) {
      const txt = scene.add
        .text(0, 0, '', { fontFamily: 'Kanit, sans-serif', fontSize: '13px', color: '#fff4e4', fontStyle: 'bold', stroke: '#3a2b48', strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(DEPTH.pop + 1)
        .setVisible(false);
      this.popTexts.push({ txt, life: -1, y0: 0 });
    }
    this.overlay = scene.add.rectangle(0, 0, W, 300, 0x000000, 0).setOrigin(0).setDepth(DEPTH.night);
    this.applyNight();
    // the watchdog dropped a tier (or the player picked one): fewer townsfolk walk
    onPerf((p) => {
      this.tier = p.tier;
      this.folk.forEach((f, i) => f.setActive(i < FOLK_N[p.tier]));
    });
  }

  // ---------- farm ----------

  /** Every owned hero in the town: working ones at their job, ones in a run at the arena, the rest on the plaza. */
  setFarm(f: FarmView | null) {
    const want = new Map<string, { job: Producer | null; slot: number; fight: boolean }>();
    this.busy.clear();
    if (f) {
      for (const b of PRODUCERS) {
        f.jobs[b].forEach((j, i) => want.set(j.hero, { job: b, slot: i, fight: f.inRun.includes(j.hero) }));
        if (f.jobs[b].length) this.busy.add(b);
      }
      let gate = 0;
      for (const h of f.crew ?? f.owned) if (!want.has(h)) want.set(h, { job: null, slot: f.inRun.includes(h) ? 2 + gate++ : 0, fight: f.inRun.includes(h) });
    }
    for (const [h, rig] of this.heroes)
      if (!want.has(h)) {
        this.heroes.delete(h);
        rig.leave();
      }
    for (const [h, w] of want) {
      const rig = this.heroes.get(h);
      if (rig) {
        rig.reassign(w.job, w.slot, w.fight);
        rig.redress(); // a look saved in the Dressing Room shows on the map
      } else this.heroes.set(h, new HeroRig(this, h, w.job, w.slot, w.fight));
    }
  }

  restSpot(): Pt {
    const t = pick(LAYOUT.rest);
    const [x, y] = iso(t[0], t[1]);
    return [x + rand(-12, 12), y + rand(-5, 5)];
  }
  /** an idle hero free to play, nearest first */
  playmate(me: HeroRig): HeroRig | null {
    let best: HeroRig | null = null;
    let bd = 1e9;
    for (const h of this.heroes.values()) {
      if (h === me || !h.playable) continue;
      const d = dist(h.pos, me.pos);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  // ---------- effects ----------

  /** a work chip flying off a job (wood chips, ore sparks, crystal glints) */
  chip(job: Producer, x: number, y: number) {
    if (this.still || this.tier === 'low') return;
    const key = job === 'mine' ? T.spark : RES_KEY[job];
    const s = bakedScale(this.scene, key, job === 'mine' ? 7 : 6);
    this.pool.spawn(key, x, y, rand(-25, 25), rand(-70, -45), 260, 550, s, s * 0.6, 1, rand(-6, 6), DEPTH.world + y + 20, job !== 'lumber');
  }
  /** one small sprite floating up (heart, sweat drop) */
  puff(key: string, x: number, y: number, n: number) {
    if (this.still) return;
    const s = bakedScale(this.scene, key, key === T.heart ? 9 : 5);
    for (let i = 0; i < n; i++) this.pool.spawn(key, x, y, rand(-6, 6), -26, 0, 900, s, s * 1.1, 1, 0, DEPTH.pop);
  }

  /**
   * A job was collected: its resource pops out of the bubble and flies up toward the bar, a "+N" rises, three soft
   * pops play, the workers there cheer and the folk nearby look round happily.
   */
  collected(id: string, n: number, at: Pt) {
    const res = RES_KEY[id as Producer];
    if (!res) return;
    const [x, y] = at;
    if (!this.still) {
      const s = bakedScale(this.scene, res, 15);
      const count = Math.min(7, 3 + Math.floor(n / 4));
      for (let i = 0; i < count; i++) this.pool.spawn(res, x, y, rand(-70, 70), rand(-170, -110), 330, rand(800, 1050), s, s * 0.8, 1, rand(-4, 4), DEPTH.pop);
      const ss = bakedScale(this.scene, T.spark, 12);
      for (let i = 0; i < 4; i++) this.pool.spawn(T.spark, x + rand(-14, 14), y + rand(-8, 8), rand(-30, 30), rand(-50, -20), 0, 600, ss, ss * 0.2, 1, 3, DEPTH.pop, true);
    }
    const p = this.popTexts[this.popNext];
    this.popNext = (this.popNext + 1) % this.popTexts.length;
    p.txt.setText(`+${n}`).setPosition(x, y - 8).setAlpha(1).setScale(this.textK).setVisible(true);
    p.life = 0;
    p.y0 = y - 8;
    fightSfx('pop', { vol: 0.8 });
    this.scene.time.delayedCall(110, () => fightSfx('pop', { pitch: 4, vol: 0.7 }));
    this.scene.time.delayedCall(240, () => fightSfx('chain', { pitch: 7, vol: 0.55 }));
    for (const h of this.heroes.values())
      if (h.job === id) {
        h.mood('happy', 1.2);
        h.hop(140);
      }
    for (const f of [...this.folk, ...this.pups]) if (f.active && dist(f.pos, at) < 140) f.react('happy');
  }

  /** a landmark levelled up: its workers jump for joy (townMoments.ts) */
  cheer(id: string) {
    for (const h of this.heroes.values())
      if (h.job === id) {
        h.mood('happy', 1.6);
        h.hop(190);
      }
    for (const f of [...this.folk, ...this.pups]) if (f.active && this.spotNear(f.pos, id)) f.react('happy');
  }
  private spotNear(p: Pt, id: string) {
    const b = BUILDINGS.find((x) => x.id === id);
    return !!b && dist(p, iso(b.pos[0], b.pos[1])) < 150;
  }
  /** building dust round a landmark's base (the low tier and reduced motion skip it) */
  dust(x: number, y: number, n: number) {
    if (this.still || this.tier === 'low') return;
    for (let i = 0; i < n; i++) {
      const s = bakedScale(this.scene, T.puff, rand(14, 22));
      this.pool.spawn(T.puff, x + rand(-34, 34), y + rand(-6, 6), rand(-30, 30), rand(-34, -14), 10, rand(650, 950), s, s * 1.9, 0.85, 0, DEPTH.pop - 2);
    }
  }
  /** a sparkle burst (the new look's reveal) */
  sparkle(x: number, y: number, n: number) {
    if (this.still) return;
    const s = bakedScale(this.scene, T.spark, 12);
    for (let i = 0; i < n; i++) this.pool.spawn(T.spark, x + rand(-30, 30), y + rand(-30, 10), rand(-50, 50), rand(-80, -30), 40, rand(600, 900), s, s * 0.2, 1, 3, DEPTH.pop, true);
  }

  // ---------- each frame ----------

  update(dt: number) {
    const ms = Math.min(dt, 66);
    const s = ms / 1000;
    this.t += s;
    const t = this.t;
    // the clock changes slowly: check it once a minute
    this.clockAt -= ms;
    if (this.clockAt <= 0) {
      this.clockAt = 60_000;
      this.night = nightAt(localHour());
      this.applyNight();
    }
    const L = this.night.light;
    const move = this.still ? 0 : s;
    for (const h of this.heroes.values()) h.update(move, t);
    const sleepy = L > 0.9;
    const lookX = W / 2;
    for (const f of this.folk) if (f.active) f.update(move, t, sleepy, lookX);
    for (const p of this.pups) p.update(move, t, sleepy, lookX);
    // twice a second: folk standing close start a chat, folk passing a hero or a friend wave
    if (!this.still && t > this.meetAt) {
      this.meetAt = t + 0.5;
      this.meet();
    }
    if (!this.still) {
      for (const l of this.lights) {
        const flick = 0.85 + 0.1 * Math.sin(t * 3.1 + l.ph) + 0.05 * Math.sin(t * 7.3 + l.ph * 2);
        l.glow.alpha = l.base * flick * (0.3 + 0.7 * L);
        if (l.lamp) l.lamp.rotation = 0.12 * Math.sin(t * 1.3 + l.ph);
      }
      for (const f of this.flies) {
        f.img.x = f.bx + Math.sin(t * 0.7 * f.sp + f.ph) * 14;
        f.img.y = f.by + Math.sin(t * 1.1 * f.sp + f.ph * 1.7) * 7;
        f.img.alpha = L * (0.45 + 0.55 * Math.max(0, Math.sin(t * 2.3 * f.sp + f.ph)));
      }
      for (const e of this.emitters) {
        e.next -= s;
        if (e.next > 0) continue;
        e.next = e.every * rand(0.8, 1.2);
        if (e.needsWork && !this.busy.has(e.id)) continue;
        if (e.kind === 'smoke') {
          const k = bakedScale(this.scene, T.puff, 9);
          this.pool.spawn(T.puff, e.x + rand(-1, 1), e.y, rand(3, 8), rand(-16, -11), -2, 2600, k, k * 2.2, 0.6, 0, DEPTH.world + e.y + 40);
        } else if (e.kind === 'incense') {
          const k = bakedScale(this.scene, T.puff, 5);
          this.pool.spawn(T.puff, e.x + rand(-6, 6), e.y, rand(-2, 2), -12, 0, 2000, k, k * 1.8, 0.4, 0, DEPTH.light);
        } else {
          const k = bakedScale(this.scene, T.spark, 7);
          for (let i = 0; i < 2; i++) this.pool.spawn(T.spark, e.x + rand(-5, 5), e.y, rand(-30, 30), rand(-60, -30), 200, 500, k, k * 0.4, 1, 4, DEPTH.light, true);
        }
      }
    }
    this.pool.update(ms);
    for (const p of this.popTexts) {
      if (p.life < 0) continue;
      p.life += ms;
      const k = p.life / 1100;
      if (k >= 1) {
        p.life = -1;
        p.txt.setVisible(false);
        continue;
      }
      p.txt.y = p.y0 - 26 * Math.sin(Math.min(1, k * 1.6) * (Math.PI / 2));
      p.txt.alpha = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
    }
  }

  /** chats and waves (at most 12 folk: a handful of distance checks, twice a second) */
  private meet() {
    const n = this.folk.length;
    for (let i = 0; i < n; i++) {
      const a = this.folk[i];
      if (!a.active) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.folk[j];
        if (!b.active) continue;
        const d = dist(a.pos, b.pos);
        if (d > 40) continue;
        if (a.free && b.free && a.state === 'stop' && b.state === 'stop' && d > 8 && Math.random() < 0.5) {
          a.chat(b);
          b.chat(a);
        } else if (d < 30 && (a.state === 'walk' || b.state === 'walk')) {
          a.wave(b.pos);
          b.wave(a.pos);
        }
      }
      if (a.state === 'walk')
        for (const h of this.heroes.values())
          if (dist(a.pos, h.pos) < 26) {
            a.wave(h.pos);
            break;
          }
    }
  }

  private applyNight() {
    const n = this.night;
    this.overlay.setFillStyle(n.color, n.alpha);
    if (this.still) for (const l of this.lights) l.glow.alpha = l.base * (0.3 + 0.7 * n.light);
  }

  /** the night tint over the town now (the moon round it wears the same, townWorld.ts) */
  nightTint() {
    return { color: this.night.color, alpha: this.night.alpha };
  }

  /** how much the town runs (checks, the console, the RIGS.md budget) */
  stats() {
    return {
      heroes: this.heroes.size, folk: this.folk.filter((f) => f.active).length, pups: this.pups.length, flies: this.flies.length,
      particles: this.pool.size, lights: this.lights.length, tier: this.tier, night: this.night,
    };
  }
}
