// The 7 common Tower monsters, alive (the art: mobArt.ts; the rules: docs/design/RIGS.md). One small base on RigBase does
// what they share: the parts as Images, the face, the idle breath, a recoil and a lean spring, a move with a wind-back
// and a strike, a leap, the dodge blur, dizzy stars, the fall. Each monster adds its signature.
// Parts are baked once; a frame only sets transforms. Particles come from a fixed pool (24). Low graphics tier and
// prefers-reduced-motion: no particles (reduced motion also stops the bobbing and the leaps).
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import { perf } from '../../app/perf';
import { reducedMotion } from '../fight/fx';
import { type MobArt, type MobFace, FACES, type Slot, mobArt, paintWhole } from './mobArt';
import { LOOKS } from './mobLooks';
import { GRAV, type Pt, RigBase, S, type SpawnOpt, TAU, type UltCtx, bake, clamp, rnd } from './rigKit';

type Img = Phaser.GameObjects.Image;
/** how a move plays: its length, when it strikes (share), the face, a leap (height, share of the way to the target) */
interface Style { ms: number; hit: number; face: MobFace; squash?: number; leap?: { h: number; far: number } }
interface Act extends Style { id: string; t0: number; done: boolean; targets: Pt[] }

function bakeMob(scene: Phaser.Scene, art: MobArt) {
  const k = `mob_${art.key}`;
  if (scene.textures.exists(`${k}_whole`)) return;
  for (const [n, d] of Object.entries(art.parts)) bake(scene, `${k}_${n}`, d.w, d.h, d.draw);
  for (const f of FACES) bake(scene, `mob_${art.faceKey}_face_${f}`, art.face.w, art.face.h, (c) => art.face.draw(c, f));
  bake(scene, 'mob_slash', 44, 8, (c) => {
    c.beginPath();
    c.moveTo(1, 4);
    c.quadraticCurveTo(22, -1, 43, 4);
    c.quadraticCurveTo(22, 6, 1, 4);
    c.fillStyle = '#ffffff';
    c.fill();
  });
  bake(scene, `${k}_whole`, art.w, art.h, (c) => {
    c.translate(art.w / 2, art.h);
    paintWhole(c, art);
  });
}

abstract class MobRig extends RigBase {
  /** texture keys: the look's parts, its faces */
  protected k: string;
  private fk: string;
  protected p: Record<string, Img> = {};
  protected rest: Record<string, Slot> = {};
  private shadow: Img;
  private faceImg!: Img;
  private lastFace = '';
  private stars: Img[] = [];
  private ghosts: { img: Img; a: number }[] = [];
  protected act: Act | null = null;
  /** springs: sideways recoil (+ = away from the team), body lean, a slow lag for tufts and plumes */
  private dx = 0;
  private dxV = 0;
  private tilt = 0;
  private tiltV = 0;
  protected lag = 0;
  private lagV = 0;
  /** 0..1 faded in; 0..1 beaten (tweened) */
  fade = 1;
  gone = 0;
  private leapX = 0;
  /** a flyer's extra height while it comes in */
  private drop = 0;
  private ambAt = 0;
  protected ambEvery = 600;
  private get calm() {
    return reducedMotion();
  }
  private readonly pt: Pt = { x: 0, y: 0 };

  constructor(scene: Phaser.Scene, protected art: MobArt, h: number, depth: number, portrait: boolean) {
    super(scene, h, depth, portrait, 24);
    this.k = `mob_${art.key}`;
    this.fk = `mob_${art.faceKey}_face_`;
    this.ride = !!art.fly;
    bakeMob(scene, art);
    this.shadow = scene.add.image(0, 0, 'rig_shadow');
    this.under.add(this.shadow);
    for (let i = 0; i < 2; i++) {
      const img = scene.add.image(0, 0, `${this.k}_whole`).setOrigin(0.5, 1).setScale(S).setTint(0xcfe8ff).setVisible(false);
      this.ghosts.push({ img, a: 0 });
      this.under.add(img);
    }
    for (const s of art.layout) {
      const n = s.name ?? s.key;
      const img = scene.add
        .image(s.x, s.y, s.key === 'face' ? `${this.fk}idle` : `${this.k}_${s.key}`)
        .setOrigin(s.ox ?? 0.5, s.oy ?? 0.5)
        .setScale(S)
        .setAlpha(s.a ?? 1);
      if (s.add) img.setBlendMode('ADD');
      else this.tinted.push(img);
      if (s.key === 'face') this.faceImg = img;
      this.p[n] = img;
      this.rest[n] = s;
      this.body.add(img);
    }
    for (let i = 0; i < 2; i++) {
      const st = scene.add.image(0, 0, 'rig_star').setTint(0xffe3a3).setScale(S * 0.6).setVisible(false);
      this.stars.push(st);
      this.body.add(st);
    }
  }

  // ---------- what a monster adds ----------

  protected abstract style(id: string): Style;
  /** the move lands */
  protected strike(_a: Act) {}
  /** particles that always drift off it */
  protected ambient() {}
  /** the parts' transforms this frame (p = the move's progress, -1 when idle) */
  protected abstract animate(t: number, p: number): void;
  protected onDie() {}

  // ---------- helpers ----------

  /** particles allowed now? (read live: the watchdog can drop the tier mid-climb) */
  private get fx() {
    return !this.calm && perf().tier !== 'low';
  }
  protected wobble(v: number) {
    return this.calm ? 0 : v;
  }
  /** an animation frame number of n, at fps (the first one with reduced motion) */
  protected frame(n: number, fps: number) {
    return this.calm ? 0 : Math.floor(this.t * fps) % n;
  }
  protected spawn(key: string, x: number, y: number, vx: number, vy: number, o: SpawnOpt = {}) {
    if (this.fx) this.pool.spawn(key, x, y, vx, vy, o);
  }
  /** a world point of the body (art coordinates); one shared object, use it before the next call */
  protected at(lx: number, ly: number): Pt {
    this.pt.x = this.wx(lx) + this.dx + this.leapX;
    this.pt.y = this.wy(ly);
    return this.pt;
  }
  /** throw a particle from a point, at the target in T seconds */
  protected shoot(key: string, from: Pt, tx: number, ty: number, T: number, o: SpawnOpt = {}) {
    this.spawn(key, from.x, from.y, (tx - from.x) / T, (ty - from.y) / T, { g: 0, max: T * 1000, ...o });
  }
  /** claw / blade marks over a target */
  protected slashes(t: Pt | undefined, n: number, tint: number) {
    if (t) for (let i = 0; i < n; i++) this.spawn('mob_slash', t.x + i * 3, t.y - 8 + i * 9, -30, 0, { g: 0, max: 260, rot: -0.6, size: 1, grow: 0.4, add: true, tint });
  }
  protected puffs(n: number, tint: number, y: number, size: number) {
    for (let i = 0; i < n; i++) {
      const a = this.at(rnd(-0.35, 0.35) * this.art.w, y);
      this.spawn('rig_puff', a.x, a.y, rnd(-50, 50), rnd(-40, -10), { g: 0, max: rnd(400, 700), size, grow: 1, alpha: 0.55, tint });
    }
  }
  private endAct() {
    this.act = null;
    this.leapX = 0;
    this.ride = !!this.art.fly && !this.dead;
    this.liftV = 0;
  }

  // ---------- what the scene calls ----------

  hide() {
    this.hidden = true;
  }
  enter() {
    this.hidden = false;
    this.fade = 0;
    this.scene.tweens.add({ targets: this, fade: 1, duration: 260 });
    if (this.calm) return;
    if (this.art.fly) this.drop = 60;
    else this.lift = 70;
  }
  roar() {
    this.mood('roar', 700);
    this.sqV -= 2;
    this.lagV += 4;
  }
  hurt(big: boolean) {
    if (this.dead) return;
    this.sqV += big ? 1.8 : 0.7;
    this.dxV += big ? 170 : 70;
    this.tiltV += big ? 2.4 : 0.9;
    this.lagV += big ? 8 : 3;
    if (!this.dizzyNow()) this.mood('hurt', big ? 380 : 200);
    const bits = this.art.bits;
    for (let i = 0; i < (big ? 4 : 1); i++) {
      const a = this.at(rnd(-0.2, 0.2) * this.art.w, -this.art.h * rnd(0.3, 0.6));
      this.spawn('rig_dot', a.x, a.y, rnd(10, 130), rnd(-220, -90), { max: 650, size: rnd(0.4, 0.8), tint: bits[i % bits.length], ground: this.pose.y });
    }
  }
  attack(id: string, targets: Pt[]) {
    if (this.dead) return;
    this.endAct();
    const st = this.style(id);
    this.act = { ...st, id, t0: this.time, done: false, targets };
    this.mood(st.face, st.ms + 120);
    this.sqV += st.squash ?? 1.2;
    this.tiltV += 1.6;
  }
  windup(ms: number) {
    if (this.dead) return;
    this.mood('angry', ms + 200);
    this.shakeUntil = this.time + ms;
    this.shakeAmt = 1.4;
  }
  dizzy(ms: number) {
    if (this.dead) return;
    this.endAct();
    this.dizzyUntil = this.time + ms;
    this.mood('dizzy', ms);
    this.sqV += 2;
    this.tiltV += 3;
    this.lagV += 8;
  }
  recover() {
    if (this.dead) return;
    this.dizzyUntil = 0;
    this.mood('angry', 500);
    this.sqV -= 2;
    if (!this.ride && !this.calm) this.liftV = 260;
  }
  /** common monsters have no ultimates; safe if one is ever added */
  ult(_id: string, _ctx: UltCtx, _ms: number, onLand: () => void) {
    this.roar();
    onLand();
  }
  dodge() {
    if (this.dead || this.calm) return;
    this.dxV += 420;
    this.mood('happy', 350);
    this.ghosts.forEach((g, i) => {
      g.a = 0.6 - i * 0.22;
      g.img.setPosition(this.body.x - i * 9, this.body.y);
    });
  }
  die() {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.fade = 1;
    this.onDie();
    this.dead = true;
    this.face = 'dead';
    this.endAct();
    this.puffs(6, 0xffe3a3, -14, 0.9);
    this.scene.tweens.add({ targets: this, gone: 1, duration: 800, ease: 'Quad.easeIn' });
  }
  portraitFace() {
    this.face = 'roar';
    this.faceUntil = 1e12;
  }

  // ---------- physics and frame ----------

  protected override breath() {
    return this.wobble(0.03 * Math.sin(this.t * 2.6));
  }
  protected override land(v: number) {
    this.sqV += Math.min(3, v / 220);
    this.lagV += 5;
    this.puffs(3, 0xd8c8ff, -2, 0.5);
  }
  protected override script() {
    const a = this.act;
    if (!a) return;
    const p = (this.time - a.t0) / a.ms;
    if (!a.done && p >= a.hit) {
      a.done = true;
      this.sqV -= 2.4;
      this.tiltV -= 4;
      this.lagV -= 7;
      this.strike(a);
    }
    if (p >= 1) return this.endAct();
    if (a.leap && !this.calm && a.targets.length) {
      // out to the target, back home: an arc each way
      const out = p < a.hit;
      const q = out ? p / a.hit : (p - a.hit) / (1 - a.hit);
      this.leapX = (a.targets[0].x + 34 - this.pose.x) * a.leap.far * (out ? q : 1 - q);
      this.ride = true;
      this.lift = Math.sin(q * Math.PI) * a.leap.h * (out ? 1 : 0.6) + this.restLift();
    }
  }
  /** a flyer's hover around its rest place */
  private restLift() {
    if (!this.art.fly) return 0;
    return this.wobble(this.dizzyNow() ? -8 + 2 * Math.sin(this.t * 6) : 4 + 4 * Math.sin(this.t * 2.2));
  }
  protected override step(s: number) {
    this.dxV += (-260 * this.dx - 18 * this.dxV) * s;
    this.tiltV += (-150 * this.tilt - 11 * this.tiltV) * s;
    this.lagV += (-120 * this.lag - 6 * this.lagV) * s;
    // hits pile up at fast playback: keep them readable
    this.dx = clamp(this.dx + this.dxV * s, -26, 34);
    this.tilt = clamp(this.tilt + this.tiltV * s, -0.4, 0.4);
    this.lag = clamp(this.lag + this.lagV * s, -0.6, 0.6);
    this.drop = Math.max(0, this.drop - 160 * s);
    if (this.art.fly && !this.dead && !this.act?.leap) this.lift = this.restLift() + this.drop;
  }

  protected render() {
    const t = this.t;
    const g = this.gone;
    const b = this.body;
    const p = this.act ? clamp((this.time - this.act.t0) / this.act.ms, 0, 1) : -1;
    const dz = this.dizzyNow() && !this.dead;
    b.x += this.dx + this.leapX;
    b.rotation += this.wobble(this.tilt + (dz ? 0.07 * Math.sin(t * 5) : 0)) + g * 0.5;
    b.scaleX *= 1 + g * 0.25;
    b.scaleY *= 1 - g * 0.6;
    // a beaten flyer drops to the floor as it goes
    if (this.art.fly) b.y += g * 34;
    b.setAlpha(this.pose.alpha * this.fade * (1 - clamp((g - 0.55) / 0.45, 0, 1)));
    const high = Math.max(0, this.lift) + (this.art.fly ? 40 * (1 - g) : 0);
    this.shadow
      .setVisible(!this.portrait)
      .setPosition(b.x, this.pose.y + 2)
      .setScale((this.art.w * (0.85 - high * 0.0035)) / 64, 1)
      .setAlpha(0.32 * this.fade * (1 - g) * (1 - high * 0.004));
    let face = this.face as MobFace;
    if (face === 'idle' && this.time < this.blinkUntil) face = 'blink';
    if (face !== this.lastFace) {
      this.lastFace = face;
      this.faceImg.setTexture(this.fk + face);
    }
    const f = this.rest.face;
    this.faceImg.setPosition(f.x + this.look * 1.5, f.y);
    for (let i = 0; i < 2; i++) {
      const a = t * 5 + i * Math.PI;
      this.stars[i].setVisible(dz).setPosition(this.art.head.x + Math.cos(a) * 20, this.art.head.y + Math.sin(a) * 6).setRotation(a);
    }
    for (const gh of this.ghosts) {
      if (gh.a > 0) gh.a = Math.max(0, gh.a - this.scene.game.loop.delta / 420);
      gh.img.setVisible(gh.a > 0).setAlpha(gh.a);
    }
    this.animate(t, p);
    if (!this.dead && !this.portrait && this.time > this.ambAt) {
      this.ambAt = this.time + this.ambEvery * rnd(0.7, 1.3);
      if (this.fx) this.ambient();
    }
  }
}

/** a move as a bump: 0 at rest, 1 at the strike */
const bump = (p: number, hit: number) => (p < 0 ? 0 : p < hit ? p / hit : Math.max(0, 1 - (p - hit) / (1 - hit)));

// ---------- the monsters ----------

/** bounces on the front hero; splats jelly on everyone; its cotton puff sways behind every move */
class Slime extends MobRig {
  protected override ambEvery = 1800;
  protected style(id: string): Style {
    return id === 'splat' ? { ms: 560, hit: 0.35, face: 'roar', squash: 3 } : { ms: 480, hit: 0.4, face: 'angry', squash: 1.6, leap: { h: 44, far: 0.45 } };
  }
  protected override strike(a: Act) {
    if (a.id !== 'splat') return;
    for (const t of a.targets) for (let i = 0; i < 3; i++) this.shoot(`${this.k}_glob`, this.at(rnd(-20, 10), -50), t.x + rnd(-12, 12), t.y + rnd(-10, 10), 0.3, { vr: 6 });
  }
  protected override ambient() {
    const a = this.at(6, -78);
    this.spawn(`${this.k}_fluff`, a.x, a.y, rnd(-14, 14), -18, { g: 0, max: 1500, size: 0.7, alpha: 0.8 });
  }
  protected animate(t: number) {
    this.p.puff.setRotation(this.lag + this.wobble(0.1 * Math.sin(t * 2.1))).setY(this.rest.puff.y + this.sq * 10);
    this.p.face.setY(this.rest.face.y + this.sq * 8);
  }
  protected override onDie() {
    const a = this.at(0, -30);
    for (let i = 0; i < 6; i++) this.spawn(`${this.k}_glob`, a.x + rnd(-30, 30), a.y, rnd(-120, 120), rnd(-260, -120), { ground: this.pose.y, stick: true, max: 1400 });
  }
}

/** flaps all the time; bites with a dive; screeches rings; zips aside in a blur when it dodges */
class Bat extends MobRig {
  protected style(id: string): Style {
    return id === 'screech' ? { ms: 640, hit: 0.3, face: 'roar' } : { ms: 380, hit: 0.4, face: 'roar', leap: { h: -18, far: 0.5 } };
  }
  protected override strike(a: Act) {
    if (a.id !== 'screech') return this.slashes(a.targets[0], 2, 0xe8dcff);
    for (const t of a.targets) for (let i = 0; i < 2; i++) this.shoot(`${this.k}_ring`, this.at(-14, -56), t.x, t.y, 0.34 + i * 0.12, { size: 0.6, grow: 1.4, tint: 0xd8c8ff, add: true });
  }
  protected animate(t: number, p: number) {
    const rate = this.dizzyNow() ? 7 : p >= 0 ? 22 : 13;
    const f = this.dead ? -1 : this.wobble(Math.sin(t * rate));
    this.p.wingL.setRotation(f * 0.55 - 0.05).setScale(S, S * (0.85 + 0.15 * f));
    this.p.wingR.setRotation(-f * 0.55 + 0.05).setScale(S, S * (0.85 + 0.15 * f));
    this.p.feet.setRotation(this.lag * 0.5);
  }
}

/** bonks with its cap; puffs poison spores on everyone; spores always drift off the cap */
class Spore extends MobRig {
  protected override ambEvery = 700;
  protected style(id: string): Style {
    return id === 'spores' ? { ms: 700, hit: 0.35, face: 'happy', squash: 3.2 } : { ms: 480, hit: 0.4, face: 'angry', leap: { h: 30, far: 0.4 } };
  }
  protected override strike(a: Act) {
    if (a.id !== 'spores') return;
    this.puffs(4, 0xc8f08c, -76, 1);
    for (const t of a.targets) for (let i = 0; i < 4; i++) this.shoot(`${this.k}_spore`, this.at(rnd(-34, 34), -70), t.x + rnd(-16, 16), t.y + rnd(-16, 12), rnd(0.4, 0.6), { size: rnd(0.8, 1.3), add: true });
  }
  protected override ambient() {
    const a = this.at(rnd(-36, 36), -70);
    this.spawn(`${this.k}_spore`, a.x, a.y, rnd(-10, 10), rnd(-26, -12), { g: 0, max: 1500, size: rnd(0.6, 1), add: true });
  }
  protected animate(t: number, p: number) {
    const puff = this.act?.id === 'spores' ? bump(p, this.act.hit) : 0;
    const q = puff * 0.16 + this.sq * 0.4;
    this.p.cap
      .setRotation(this.lag * 0.5 + this.wobble(0.04 * Math.sin(t * 1.9)))
      .setScale(S * (1 + q), S * (1 - q))
      .setY(this.rest.cap.y - this.lag * 6);
  }
}

/** throws fireballs; leaps over the team to the back hero; the flame on its head goes out when it falls */
class Imp extends MobRig {
  protected override ambEvery = 320;
  protected style(id: string): Style {
    return id === 'hop' ? { ms: 620, hit: 0.5, face: 'happy', leap: { h: 96, far: 0.9 } } : { ms: 520, hit: 0.35, face: 'roar' };
  }
  protected override strike(a: Act) {
    const t = a.targets[0];
    if (!t) return;
    if (a.id === 'hop') {
      for (let i = 0; i < 5; i++) this.spawn(`${this.k}_ember`, t.x, t.y, rnd(-110, 110), rnd(-160, -40), { max: 600, add: true, size: 1.2 });
      return;
    }
    this.shoot(`${this.k}_fireball`, this.at(-28, -40), t.x, t.y, 0.22, { size: 1.1, add: true });
    for (let i = 1; i < 5; i++) this.shoot(`${this.k}_ember`, this.at(-28 + i * 4, -40), t.x, t.y, 0.22 + i * 0.05, { size: 1.2, add: true });
  }
  protected override ambient() {
    const a = this.at(rnd(-8, 10), -80);
    this.spawn(`${this.k}_ember`, a.x, a.y, rnd(-14, 14), rnd(-50, -25), { g: 0, max: 900, size: rnd(0.7, 1.2), add: true });
  }
  protected animate(t: number, p: number) {
    const cast = this.act?.id === 'fireball' ? bump(p, this.act.hit) : 0;
    const fl = this.p.flame;
    const key = `${this.k}_fl${this.frame(3, 9)}`;
    if (fl.texture.key !== key) fl.setTexture(key);
    fl.setScale(S * (1 + cast * 0.5), S * (1 + cast * 0.6) * (this.dizzyNow() ? 0.6 : 1)).setVisible(!this.dead).setRotation(this.lag * 0.5);
    this.p.tail.setRotation(this.lag * 0.6 + this.wobble(0.2 * Math.sin(t * 2.4)));
    const w = this.wobble(0.25 * Math.sin(t * 8));
    this.p.wingL.setRotation(w);
    this.p.wingR.setRotation(-w);
    this.p.hand.setPosition(this.rest.hand.x - cast * 8, this.rest.hand.y - cast * 16);
  }
}

/** swings its sword; raises its moon shield (and keeps it up while the shield holds); falls apart into bones */
class BoneKnight extends MobRig {
  private up = 0;
  protected style(id: string): Style {
    return id === 'guard' ? { ms: 640, hit: 0.4, face: 'idle' } : { ms: 460, hit: 0.38, face: 'angry' };
  }
  protected override strike(a: Act) {
    if (a.id === 'guard') this.glint();
    else this.slashes(a.targets[0], 1, 0xe8f0ff);
  }
  private glint() {
    const a = this.at(-30, -60);
    for (let i = 0; i < 4; i++) this.spawn('rig_star', a.x, a.y, rnd(-50, 50), rnd(-60, 20), { g: 0, max: 450, size: rnd(0.4, 0.8), tint: 0xffe3a3, add: true });
  }
  protected override step(s: number) {
    super.step(s);
    const want = !this.dead && !this.dizzyNow() && (this.shielded || this.act?.id === 'guard') ? 1 : 0;
    this.up += (want - this.up) * Math.min(1, s * 12);
  }
  protected animate(t: number, p: number) {
    const a = this.act;
    const u = this.up;
    const dz = this.dizzyNow();
    const bob = this.wobble(Math.sin(t * 2.6));
    // the sword cocks back, then swings over toward the team
    const swing = a?.id !== 'slash' ? 0 : p < a.hit ? (p / a.hit) * 0.5 : 0.5 - 2.3 * bump((p - a.hit) / (1 - a.hit), 0.25);
    this.p.sword.setRotation(0.25 + swing + (dz ? 0.7 : 0)).setY(this.rest.sword.y + bob);
    this.p.shield.setPosition(this.rest.shield.x - u * 9, this.rest.shield.y - u * 14 + bob).setScale(S * (1 + u * 0.14)).setRotation(-u * 0.1 - (dz ? 0.3 : 0));
    const hr = this.lag * 0.3;
    this.p.head.setRotation(hr).setY(this.rest.head.y + bob);
    // the eyes sit ~13 above the neck the head turns on
    this.p.face.setRotation(hr).setPosition(this.p.face.x + hr * 13, this.rest.face.y + bob);
    this.p.plume.setRotation(this.lag + this.wobble(0.08 * Math.sin(t * 2))).setY(this.rest.plume.y + bob);
    const open = this.face === 'idle' ? this.wobble(Math.sin(t * 0.9) > 0.93 ? 2 * Math.abs(Math.sin(t * 22)) : 0) : 3;
    this.p.jaw.setRotation(hr).setY(this.rest.jaw.y + bob + open);
  }
  protected override onDie() {
    const a = this.at(0, -60);
    this.spawn(`${this.k}_skull`, a.x, a.y, -50, -260, { ground: this.pose.y - 6, stick: true, max: 1800, vr: -5 });
    for (let i = 0; i < 6; i++) this.spawn(`${this.k}_bone`, a.x + rnd(-14, 14), a.y + rnd(0, 30), rnd(-120, 120), rnd(-240, -80), { ground: this.pose.y - 3, stick: true, max: 1800, vr: rnd(-9, 9) });
  }
}

/** breathes frost; drops hail on everyone; its ice shards circle it and frost mist drifts off it */
class Wisp extends MobRig {
  protected override ambEvery = 420;
  protected style(id: string): Style {
    return id === 'hail' ? { ms: 720, hit: 0.35, face: 'roar' } : { ms: 520, hit: 0.3, face: 'roar' };
  }
  protected override strike(a: Act) {
    if (a.id === 'hail') {
      for (const t of a.targets) for (let i = 0; i < 3; i++) this.shoot(`${this.k}_hail`, { x: t.x + rnd(0, 40), y: t.y - 110 }, t.x + rnd(-12, 12), t.y + 8, 0.2 + i * 0.09, { vr: 5 });
      return;
    }
    const t = a.targets[0];
    if (t) for (let i = 0; i < 6; i++) this.shoot(i % 2 ? `${this.k}_flake` : 'rig_puff', this.at(-12, -48), t.x + rnd(-10, 10), t.y + rnd(-14, 14), 0.24 + i * 0.03, { tint: 0xcdf2ff, alpha: 0.8, size: 0.7, grow: 0.8 });
  }
  protected override ambient() {
    const a = this.at(rnd(-22, 22), -26);
    if (Math.random() < 0.5) this.spawn('rig_puff', a.x, a.y, rnd(-12, 12), rnd(6, 16), { g: 0, max: 1200, size: 0.6, grow: 1.2, alpha: 0.4, tint: 0xbfeaff });
    else this.spawn(`${this.k}_flake`, a.x, a.y, rnd(-12, 12), rnd(8, 22), { g: 0, max: 1300, size: 0.8, vr: 1.5 });
  }
  protected animate(t: number, p: number) {
    const cast = this.act ? bump(p, this.act.hit) : 0;
    const key = `${this.k}_t${this.frame(3, 7)}`;
    if (this.p.tail.texture.key !== key) this.p.tail.setTexture(key);
    this.p.tail.setRotation(this.lag * 0.5);
    this.p.crest.setRotation(this.wobble(t * 0.7)).setY(this.rest.crest.y - cast * 6).setScale(S * (1 + cast * 0.25));
    this.p.aura.setAlpha(0.6 + this.wobble(0.12 * Math.sin(t * 2.3)) + cast * 0.3);
    const spin = this.wobble(t * (this.dizzyNow() ? 0.5 : 1.4));
    for (let i = 0; i < 3; i++) {
      const a = spin + (i * TAU) / 3 + 0.4;
      const im = i === 0 ? this.p.sh0 : i === 1 ? this.p.sh1 : this.p.sh2;
      im.setPosition(Math.cos(a) * (40 + cast * 8), -58 + Math.sin(a) * 14 - (this.act?.id === 'hail' ? cast * 34 : 0)).setRotation(Math.cos(a) * 0.3);
    }
  }
}

/** mauls with its paw; bristles its thorns for as long as it reflects; a flower grows between them */
class ThornBeast extends MobRig {
  private bristle = 0;
  private bristleUntil = 0;
  protected style(id: string): Style {
    return id === 'bristle' ? { ms: 560, hit: 0.35, face: 'angry', squash: 2 } : { ms: 520, hit: 0.45, face: 'roar' };
  }
  thorns(ms: number) {
    this.bristleUntil = this.time + ms;
  }
  protected override strike(a: Act) {
    if (a.id !== 'bristle') return this.slashes(a.targets[0], 3, 0xfff0d0);
    this.shakeUntil = this.time + 260;
    for (let i = 0; i < 7; i++) {
      const an = Math.PI * (1.1 + (i / 6) * 0.8);
      const from = this.at(10 + Math.cos(an) * 40, -30 + Math.sin(an) * 36);
      this.spawn(`${this.k}_thorn`, from.x, from.y, Math.cos(an) * 150, Math.sin(an) * 150, { g: GRAV * 0.2, max: 420, rot: an + Math.PI });
    }
  }
  protected override step(s: number) {
    super.step(s);
    const want = !this.dead && this.time < this.bristleUntil ? 1 : 0;
    this.bristle += (want - this.bristle) * Math.min(1, s * 14);
  }
  protected animate(t: number, p: number) {
    const b = this.bristle;
    const jit = b > 0.1 ? this.wobble(0.02 * Math.sin(t * 40)) : 0;
    this.p.spikes
      .setScale(S * (1 + b * 0.18), S * (1 + b * 0.24 + this.wobble(0.02 * Math.sin(t * 2.6))))
      .setRotation(jit + this.lag * 0.15);
    this.p.flower.setY(this.rest.flower.y - b * 12).setRotation(this.lag * 0.8 + this.wobble(0.08 * Math.sin(t * 1.7)));
    const maul = this.act?.id === 'maul' ? bump(p, this.act.hit) : 0;
    this.p.paw.setPosition(this.rest.paw.x - maul * 16, this.rest.paw.y - maul * 22).setRotation(maul * 0.9);
    this.p.face.setY(this.rest.face.y + this.sq * 6);
  }
}

type Ctor = new (scene: Phaser.Scene, art: MobArt, h: number, depth: number, portrait: boolean) => MobRig;
const RIGS: Record<string, Ctor> = { slime: Slime, bat: Bat, spore: Spore, imp: Imp, boneknight: BoneKnight, wisp: Wisp, thornbeast: ThornBeast };
/** the monsters' display heights (world units): the art's own size */
export const MOB_H: Record<string, number> = Object.fromEntries(Object.keys(LOOKS).map((id) => [id, mobArt(id)!.h]));
/** v = which look (mobLooks.ts); its textures are baked the first time it is shown */
export function makeMob(id: string, v: number, scene: Phaser.Scene, h: number, depth: number, portrait: boolean) {
  const R = RIGS[id];
  const art = mobArt(id, v);
  return R && art ? new R(scene, art, h, depth, portrait) : null;
}
