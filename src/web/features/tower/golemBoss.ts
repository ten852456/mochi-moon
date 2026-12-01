// Gate Golem (F10 grand boss): a baked-texture rig (rigKit.ts, docs/design/RIGS.md) in the style of Big Mama Slime.
// A mossy boulder body on stubby legs, a block head with glowing rune eyes (a face texture per mood), two big floating
// fists on springs linked to the shoulders by floating pebbles, a rune on the chest, and a little bluebird nesting on
// its head that flies up when things get loud.
// - Enter: it stands as a dark statue while the team walks in, then wakes (eyes light, dust falls off, a hop and a roar).
// - Punch: the front fist flies at the front hero. Stomp: a heavy hop that shakes the floor.
// - Wind-up (Earthquake): both fists rise overhead, the runes turn hot orange, it trembles.
// - Break / interrupt: the fists drop to the floor, the head wobbles with spiral eyes, the runes flicker.
// - Earthquake (cut-scene): fists high, then a pound; cracks race along the floor to the heroes and rock spikes erupt.
// - Harden (cut-scene): it hunches and crystal armour grows on it; the crystals stay while its shield is up and burst off
//   when the shield breaks.
// - Hurt: stone chips fly, the head knocks back. Beaten: it crumbles into a pile of rocks; the bird lands on top with a
//   flower.
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import {
  type Ctx, type Pt, RigBase, S, type Spring2, TAU, type UltCtx, arc, bake, clamp, ellipse, line, lumpy, part, rnd, shape, spiralPath, spring2, twinklePath,
} from './rigKit';

const COL = {
  base: 0xa89c8a, dark: 0x6e6354, light: 0xd8cdb8, line: 0x2b231d, moss: 0x7fae6b, mossDark: 0x4f7a43, rune: 0x7fe8ff, hot: 0xff7a2a,
  crystal: 0x9fe6ff, crystalDeep: 0x4fa8e0, flower: 0xff8fb0, bird: 0x6bb6ff, birdDark: 0x2f6fb0, belly: 0xfff1d6, beak: 0xffc14d,
  ink: 0x1d1612, white: 0xffffff, mouth: 0x1a1210, dust: 0xcbbfa8, deadEye: 0x4a433c,
};
const FACES = ['idle', 'blink', 'angry', 'hurt', 'roar', 'happy', 'dead', 'sleep', 'dizzy'] as const;
type Face = (typeof FACES)[number];
interface Act { kind: 'punch' | 'stomp' | 'quake' | 'harden' | 'wake'; t0: number; ms: number; target?: Pt; targets?: Pt[]; teamX: number; floorY: number; step: number; onLand?: () => void }

/** particle tags */
const ROCK = 1;

export class GolemBoss extends RigBase {
  private W: number;
  private H: number;
  private k: string;
  // parts
  private shadow: Phaser.GameObjects.Image;
  private glow: Phaser.GameObjects.Image;
  private legs: Phaser.GameObjects.Image[] = [];
  private torso: Phaser.GameObjects.Image;
  private rune: Phaser.GameObjects.Image;
  private runeGlow: Phaser.GameObjects.Image;
  private headC: Phaser.GameObjects.Container;
  private head: Phaser.GameObjects.Image;
  private faceImg: Phaser.GameObjects.Image;
  private eyeGlow: Phaser.GameObjects.Image[] = [];
  private spirals: Phaser.GameObjects.Image[] = [];
  private armor: Phaser.GameObjects.Image[] = [];
  private arms: { shoulder: Phaser.GameObjects.Image; pebbles: Phaser.GameObjects.Image[]; fist: Phaser.GameObjects.Image; dot: Phaser.GameObjects.Image; sp: Spring2 }[] = [];
  private cracks: { img: Phaser.GameObjects.Image; born: number; grow: number; len: number }[] = [];
  private spikes: { img: Phaser.GameObjects.Image; born: number; h: number }[] = [];
  private bird: Phaser.GameObjects.Image;
  // state
  private asleep = false;
  /** 0..1: fists up for a wind-up */
  wind = 0;
  /** 0..1: crystal armour */
  armorK = 0;
  private headTilt = 0;
  private headV = 0;
  private act: Act | null = null;
  private hardenEnd = -1e9;
  private gx = 0;
  private gy = 0;
  private bd = { mode: 'perch' as 'perch' | 'fly' | 'pile', x: 0, y: 0, a: 0, until: 0, flap: 0, hop: 0 };

  constructor(scene: Phaser.Scene, h: number, depth: number, portrait = false) {
    super(scene, h, depth, portrait);
    this.H = h;
    this.W = h * 0.92;
    this.k = `gol${Math.round(h)}`;
    this.sqK = 190;
    this.sqD = 12;
    this.bakeAll();
    const W = this.W;
    const H = this.H;
    const k = this.k;
    const B = this.body;
    this.shadow = part(scene, 'rig_shadow').setTint(0x000000).setAlpha(0.4);
    this.under.add(this.shadow);
    this.glow = part(scene, 'rig_glow').setTint(0xff4a3a).setBlendMode('ADD').setPosition(0, -H * 0.5).setVisible(false);
    B.add(this.glow);
    // back arm, legs, torso, head, front arm (back to front)
    const arm = (i: number) => {
      const s = i === 0 ? -1 : 1;
      const pebbles = [part(scene, `${k}_peb`), part(scene, `${k}_peb`)];
      const shoulder = part(scene, `${k}_shoulder`).setFlipX(s > 0);
      const fist = part(scene, `${k}_fist`).setFlipX(s > 0);
      const dot = part(scene, 'rig_glow').setBlendMode('ADD').setTint(COL.rune).setScale(0.22);
      this.tinted.push(...pebbles, shoulder, fist);
      return { shoulder, pebbles, fist, dot, sp: { x: s * W * 0.47, y: -H * 0.3, vx: 0, vy: 0 } };
    };
    this.arms = [arm(0), arm(1)];
    const back = this.arms[1];
    B.add([...back.pebbles, back.shoulder, back.fist, back.dot]);
    for (const s of [-1, 1]) {
      const leg = part(scene, `${k}_leg`).setPosition(s * W * 0.17, -H * 0.1).setFlipX(s > 0);
      this.legs.push(leg);
      B.add(leg);
    }
    this.torso = part(scene, `${k}_torso`).setPosition(0, -H * 0.43);
    this.runeGlow = part(scene, 'rig_glow').setBlendMode('ADD').setPosition(0, -H * 0.41).setScale(0.7);
    this.rune = part(scene, `${k}_rune`).setPosition(0, -H * 0.41);
    B.add([this.torso, this.runeGlow, this.rune]);
    for (const [x, y, sc] of [[-W * 0.27, -H * 0.62, 1], [W * 0.25, -H * 0.62, 0.9]] as const) {
      const c = part(scene, `${k}_crystal`, 0.5, 1).setPosition(x, y).setScale(0).setData('s', sc);
      this.armor.push(c);
      B.add(c);
    }
    // the head
    this.headC = scene.add.container(-W * 0.05, -H * 0.75);
    this.head = part(scene, `${k}_head`);
    this.faceImg = part(scene, `${k}_face_idle`);
    for (const s of [-1, 1]) {
      const x = s * W * 0.085 - W * 0.02;
      this.eyeGlow.push(part(scene, 'rig_glow').setBlendMode('ADD').setPosition(x, H * 0.005).setScale(0.36));
      this.spirals.push(part(scene, `${k}_spiral`).setPosition(x, H * 0.005).setVisible(false));
    }
    const hc = part(scene, `${k}_crystal`, 0.5, 1).setPosition(W * 0.1, -H * 0.1).setScale(0).setData('s', 0.7);
    this.armor.push(hc);
    this.headC.add([this.head, this.faceImg, ...this.eyeGlow, ...this.spirals, hc]);
    B.add(this.headC);
    const front = this.arms[0];
    B.add([...front.pebbles, front.shoulder, front.fist, front.dot]);
    this.tinted.push(...this.legs, this.torso, this.head, this.faceImg);
    // floor marks: cracks and spikes, made once
    for (let i = 0; i < 3; i++) {
      const img = part(scene, `${k}_crack`, 0, 0.5).setVisible(false);
      this.cracks.push({ img, born: -1e9, grow: 1, len: 1 });
      this.under.add(img);
    }
    for (let i = 0; i < 9; i++) {
      const img = part(scene, `${k}_spike`, 0.5, 1).setVisible(false);
      this.spikes.push({ img, born: -1e9, h: 1 });
      this.under.add(img);
    }
    this.bird = part(scene, `${k}_bird_perch`, 0.5, 1);
    this.pets.add(this.bird);
    if (portrait) this.bird.setVisible(false);
  }

  // ---------- baking (once per size) ----------

  private bakeAll() {
    const sc = this.scene;
    const W = this.W;
    const H = this.H;
    const k = this.k;
    if (sc.textures.exists(`${k}_bird_flower`)) return;
    const rock = (c: Ctx, pts: Pt[], cx: number, cy: number, sx: number, sy: number) => {
      shape(c, pts, COL.dark);
      shape(c, pts.map((p) => ({ x: cx + (p.x - cx) * sx - 1.5, y: cy + (p.y - cy) * sy - 2 })), COL.base);
    };
    // torso: boulder, light patch, spots, cracks, moss, a flower, the rune socket
    bake(sc, `${k}_torso`, W * 0.8, H * 0.62, (c) => {
      const cx = W * 0.4;
      const cy = H * 0.33;
      const pts = lumpy(cx, cy, W * 0.34, H * 0.26, 1);
      rock(c, pts, cx, cy, 0.9, 0.88);
      shape(c, lumpy(cx - W * 0.1, cy - H * 0.09, W * 0.17, H * 0.11, 2, 16, 0.7), 'rgba(216,205,184,0.55)');
      for (const [x, y, r] of [[0.17, 0.12, 4], [-0.22, 0.08, 3], [0.05, 0.18, 2.5], [0.24, -0.04, 2]]) ellipse(c, cx + x * W, cy + y * H, r, r, 'rgba(110,99,84,0.55)');
      line(c, [{ x: cx + W * 0.24, y: cy - H * 0.16 }, { x: cx + W * 0.18, y: cy - H * 0.08 }, { x: cx + W * 0.22, y: cy - H * 0.02 }], 'rgba(43,35,29,0.6)', 2);
      line(c, [{ x: cx - W * 0.28, y: cy + H * 0.02 }, { x: cx - W * 0.2, y: cy + H * 0.06 }, { x: cx - W * 0.24, y: cy + H * 0.14 }], 'rgba(43,35,29,0.6)', 2);
      shape(c, pts, null, COL.line, 3);
      ellipse(c, cx, cy + H * 0.02, W * 0.105, W * 0.105, 0x2b231d);
      for (const s of [-1, 1]) {
        const mx = cx + s * W * 0.22;
        const my = cy - H * 0.22;
        ellipse(c, mx, my + 2, W * 0.1, H * 0.035, COL.mossDark);
        ellipse(c, mx - 1, my, W * 0.085, H * 0.028, COL.moss);
        for (let q = -2; q <= 2; q++) ellipse(c, mx + q * W * 0.035, my + H * 0.03 + (q % 2 ? 3 : 5), 3, 3, COL.moss);
      }
      for (const [x, y] of [[0.27, -0.25], [0.29, -0.235], [0.255, -0.23]]) ellipse(c, cx + x * W, cy + y * H, 3, 3, COL.flower);
      ellipse(c, cx + 0.272 * W, cy - 0.238 * H, 1.8, 1.8, COL.beak);
    });
    // the chest rune (white, tinted cyan or hot)
    bake(sc, `${k}_rune`, W * 0.24, W * 0.24, (c) => {
      const r = W * 0.1;
      const o = W * 0.12;
      c.lineWidth = 2.5;
      c.strokeStyle = '#ffffff';
      c.beginPath();
      c.arc(o, o, r * 0.8, 0, TAU);
      c.stroke();
      shape(c, [{ x: o, y: o - r * 0.6 }, { x: o - r * 0.45, y: o + r * 0.35 }, { x: o + r * 0.45, y: o + r * 0.35 }], null);
      c.stroke();
      ellipse(c, o, o + r * 0.05, r * 0.16, r * 0.16, 0xffffff);
    });
    bake(sc, `${k}_leg`, W * 0.26, H * 0.26, (c) => {
      const cx = W * 0.13;
      const cy = H * 0.13;
      const pts = lumpy(cx, cy, W * 0.11, H * 0.11, 3, 14, 0.55);
      rock(c, pts, cx, cy, 0.82, 0.86);
      shape(c, pts, null, COL.line);
      line(c, [{ x: cx - W * 0.08, y: cy + H * 0.065 }, { x: cx + W * 0.08, y: cy + H * 0.065 }], 'rgba(110,99,84,0.8)', 2);
    });
    bake(sc, `${k}_shoulder`, W * 0.24, H * 0.18, (c) => {
      const cx = W * 0.12;
      const cy = H * 0.09;
      const pts = lumpy(cx, cy, W * 0.1, H * 0.075, 5, 14, 0.6);
      rock(c, pts, cx, cy, 0.82, 0.8);
      ellipse(c, cx - 2, cy - H * 0.04, W * 0.05, H * 0.018, COL.moss);
      shape(c, pts, null, COL.line);
    });
    bake(sc, `${k}_peb`, W * 0.13, W * 0.13, (c) => {
      const o = W * 0.065;
      ellipse(c, o, o, W * 0.05, W * 0.05, COL.dark);
      ellipse(c, o - 1, o - 1, W * 0.04, W * 0.04, COL.base);
      ellipse(c, o, o, W * 0.05, W * 0.05, null, COL.line, 2);
    });
    bake(sc, `${k}_fist`, W * 0.36, W * 0.34, (c) => {
      const r = W * 0.15;
      const cx = W * 0.18;
      const cy = W * 0.17;
      const pts = lumpy(cx, cy, r, r * 0.88, 7, 16, 0.55);
      rock(c, pts, cx, cy, 0.86, 0.84);
      ellipse(c, cx - r * 0.25, cy - r * 0.35, r * 0.35, r * 0.15, 'rgba(216,205,184,0.5)');
      for (let q = -1; q <= 1; q++) line(c, [{ x: cx + q * r * 0.4 - r * 0.1, y: cy - r * 0.15 }, { x: cx + q * r * 0.4 - r * 0.1, y: cy + r * 0.35 }], 'rgba(110,99,84,0.9)', 2);
      shape(c, pts, null, COL.line);
    });
    bake(sc, `${k}_head`, W * 0.46, H * 0.34, (c) => {
      const cx = W * 0.23;
      const cy = H * 0.17;
      const pts = lumpy(cx, cy, W * 0.2, H * 0.13, 11, 18, 0.5);
      rock(c, pts, cx, cy, 0.9, 0.85);
      shape(c, lumpy(cx - W * 0.05, cy - H * 0.05, W * 0.09, H * 0.04, 5, 12, 0.7), 'rgba(216,205,184,0.5)');
      shape(c, pts, null, COL.line);
      // moss tuft and a sprout on top
      const tx = cx + W * 0.04;
      const ty = cy - H * 0.125;
      ellipse(c, tx, ty, W * 0.06, H * 0.018, COL.moss);
      line(c, [{ x: tx - 4, y: ty }, { x: tx - 6, y: ty - 8 }], COL.mossDark, 2);
      ellipse(c, tx - 9, ty - 9, 3.5, 2, COL.moss);
      ellipse(c, tx - 3, ty - 10, 3.5, 2, COL.moss);
    });
    // a face per mood: brow ridge, eye sockets, eyes, mouth (on the head's centre)
    for (const f of FACES) {
      bake(sc, `${k}_face_${f}`, W * 0.46, H * 0.34, (c) => this.paintFace(c, f, W * 0.23, H * 0.17));
    }
    bake(sc, `${k}_spiral`, W * 0.1, W * 0.1, (c) => spiralPath(c, W * 0.05, W * 0.05, W * 0.036, COL.rune, 2));
    bake(sc, `${k}_crystal`, W * 0.3, W * 0.3, (c) => {
      const x = W * 0.15;
      const y = W * 0.3;
      const size = W * 0.16;
      for (let q = 0; q < 3; q++) {
        const off = (q - 1) * size * 0.45;
        const h = size * (q === 1 ? 1.25 : 0.85);
        const w = size * 0.32;
        const ang = (q - 1) * 0.35;
        const tip = { x: x + off + Math.sin(ang) * h, y: y - Math.cos(ang) * h };
        const pts = [{ x: x + off - w, y }, { x: x + off - w * 0.7, y: y - h * 0.55 }, tip, { x: x + off + w * 0.7, y: y - h * 0.55 }, { x: x + off + w, y }];
        shape(c, pts, COL.crystalDeep);
        shape(c, [pts[0], pts[1], tip, { x: x + off, y }], COL.crystal);
        shape(c, pts, null, COL.white, 1.5);
      }
      twinklePath(c, x + 4, y - size * 0.9, 5);
    });
    bake(sc, `${k}_chip`, 10, 10, (c) => {
      shape(c, [{ x: 1, y: 4 }, { x: 5, y: 1 }, { x: 9, y: 5 }, { x: 4, y: 9 }], COL.base, COL.line, 1.2);
    });
    bake(sc, `${k}_shard`, 10, 10, (c) => {
      shape(c, [{ x: 5, y: 0.5 }, { x: 8, y: 5 }, { x: 5, y: 9.5 }, { x: 2, y: 5 }], COL.crystal, COL.white, 1.2);
    });
    bake(sc, `${k}_chunk`, 40, 32, (c) => {
      const pts = lumpy(20, 17, 17, 13, 9, 12, 0.7, 0.08);
      rock(c, pts, 20, 17, 0.8, 0.78);
      shape(c, pts, null, COL.line, 2.5);
    });
    bake(sc, `${k}_chunkhead`, W * 0.46, H * 0.34, (c) => {
      const cx = W * 0.23;
      const cy = H * 0.17;
      const pts = lumpy(cx, cy, W * 0.2, H * 0.13, 11, 18, 0.5);
      rock(c, pts, cx, cy, 0.9, 0.85);
      shape(c, pts, null, COL.line);
      this.paintFace(c, 'dead', cx, cy);
    });
    bake(sc, `${k}_crack`, 140, 16, (c) => {
      const pts: Pt[] = [];
      for (let i = 0; i <= 12; i++) pts.push({ x: (i / 12) * 138 + 1, y: 8 + (i && i < 12 ? Math.sin(i * 2.7) * 4 : 0) });
      line(c, pts, '#1a120c', 5);
      line(c, pts, hexA(COL.hot), 2);
      // little side cracks
      for (const i of [3, 6, 9]) line(c, [pts[i], { x: pts[i].x + 6, y: pts[i].y + (i % 2 ? 6 : -6) }], '#1a120c', 2);
    });
    bake(sc, `${k}_spike`, 18, 52, (c) => {
      const pts = [{ x: 1, y: 52 }, { x: 7, y: 1 }, { x: 11, y: 4 }, { x: 17, y: 52 }];
      shape(c, pts, COL.dark);
      shape(c, [pts[0], pts[1], { x: 9, y: 52 }], COL.base);
      shape(c, pts, null, COL.line, 2);
    });
    // the bird: perched, two wing frames, sad (on the pile with a flower)
    for (const f of ['perch', 'up', 'down', 'sad', 'flower'] as const) bake(sc, `${k}_bird_${f}`, 30, 24, (c) => paintBird(c, f));
  }

  private paintFace(c: Ctx, f: Face, cx: number, cy: number) {
    const W = this.W;
    const H = this.H;
    const angry = f === 'angry' || f === 'roar';
    const eyeCol = angry ? COL.hot : COL.rune;
    const ey = cy + H * 0.005;
    for (const s of [-1, 1]) {
      const ex = cx + s * W * 0.085 - W * 0.02;
      const r = W * 0.034;
      // brow ridge
      line(c, [{ x: ex - s * W * 0.06, y: ey - H * (angry ? 0.035 : 0.055) }, { x: ex + s * W * 0.065, y: ey - H * (angry ? 0.075 : 0.06) }], COL.dark, 6);
      line(c, [{ x: ex - s * W * 0.06, y: ey - H * (angry ? 0.035 : 0.055) - 3 }, { x: ex + s * W * 0.065, y: ey - H * (angry ? 0.075 : 0.06) - 3 }], COL.line, 2);
      ellipse(c, ex, ey, r * 1.4, r * 1.1, COL.mouth);
      if (f === 'sleep') line(c, [{ x: ex - r, y: ey }, { x: ex + r, y: ey }], 'rgba(127,232,255,0.35)', 2.5);
      else if (f === 'dead') {
        line(c, [{ x: ex - r * 0.8, y: ey - r * 0.8 }, { x: ex + r * 0.8, y: ey + r * 0.8 }], COL.deadEye, 2.5);
        line(c, [{ x: ex - r * 0.8, y: ey + r * 0.8 }, { x: ex + r * 0.8, y: ey - r * 0.8 }], COL.deadEye, 2.5);
      } else if (f === 'dizzy') {
        /* spirals are their own images (they spin) */
      } else if (f === 'hurt') line(c, [{ x: ex - s * r, y: ey - r * 0.7 }, { x: ex + s * r * 0.6, y: ey }, { x: ex - s * r, y: ey + r * 0.7 }], eyeCol, 3);
      else if (f === 'happy') arc(c, ex, ey + r * 0.5, r * 0.9, Math.PI * 1.15, Math.PI * 1.85, eyeCol, 3);
      else if (f === 'blink') line(c, [{ x: ex - r, y: ey }, { x: ex + r, y: ey }], eyeCol, 3);
      else {
        const rr = f === 'roar' ? r * 1.15 : r;
        ellipse(c, ex, ey, rr, rr, eyeCol);
        ellipse(c, ex - rr * 0.2, ey - rr * 0.2, rr * 0.45, rr * 0.45, 'rgba(255,255,255,0.95)');
      }
    }
    // the mouth: a crack that opens to roar
    const mx = cx - W * 0.02;
    const my = cy + H * 0.075;
    if (f === 'roar') {
      ellipse(c, mx, my + 2, W * 0.065, H * 0.03, COL.mouth, COL.line, 2.5);
      ellipse(c, mx, my + 4, W * 0.035, H * 0.012, hexA(COL.hot, 0.6));
      shape(c, [{ x: mx - W * 0.05, y: my - 2 }, { x: mx - W * 0.03, y: my - 2 }, { x: mx - W * 0.04, y: my + 4 }], COL.light);
      shape(c, [{ x: mx + W * 0.03, y: my - 2 }, { x: mx + W * 0.05, y: my - 2 }, { x: mx + W * 0.04, y: my + 4 }], COL.light);
    } else if (f === 'angry' || f === 'hurt' || f === 'dizzy') {
      line(c, [{ x: mx - W * 0.05, y: my + 1 }, { x: mx - W * 0.02, y: my - 2 }, { x: mx + W * 0.01, y: my + 2 }, { x: mx + W * 0.05, y: my - 1 }], COL.line, 2.5);
    } else if (f === 'happy') arc(c, mx, my - 5, W * 0.045, Math.PI * 0.2, Math.PI * 0.8, COL.line, 2.5);
    else if (f === 'dead') ellipse(c, mx, my + 1, W * 0.025, 3, null, COL.line, 2.5);
    else line(c, [{ x: mx - W * 0.035, y: my }, { x: mx + W * 0.035, y: my }], COL.line, 2.5);
  }

  // ---------- moves ----------

  /** it stands still as a dark statue while the team walks in */
  hide() {
    this.asleep = true;
    this.face = 'sleep';
    this.faceUntil = 1e12;
  }

  /** it wakes: the eyes flicker on, dust falls off, it hops and roars */
  enter() {
    this.hidden = false;
    this.act = { kind: 'wake', t0: this.time, ms: 900, step: 0, teamX: 0, floorY: 0 };
  }

  roar() {
    this.asleep = false;
    this.mood('roar', 900);
    this.sqV -= 3;
    this.shakeUntil = this.time + 400;
    this.birdFly(900);
  }

  hurt(big: boolean) {
    if (this.dead) return;
    this.sqV = Math.min(this.sqV + (big ? 2.2 : 0.8), 3.5);
    this.headV += big ? 9 : 3;
    if (!this.dizzyNow() && this.face !== 'roar') this.mood('hurt', big ? 380 : 200);
    const x = this.wx(this.W * 0.15);
    const y = this.wy(-this.H * 0.5);
    for (let i = 0; i < (big ? 6 : 2); i++) this.chip(x + rnd(-10, 20), y + rnd(-30, 30), rnd(40, 220), rnd(-360, -120));
    if (big) this.birdFly(700);
  }

  attack(id: string, targets: Pt[]) {
    if (this.dead) return;
    if (id === 'stomp') {
      this.mood('angry', 600);
      this.sqV += 3;
      this.act = { kind: 'stomp', t0: this.time, ms: 520, step: 0, teamX: 0, floorY: 0 };
      this.scene.time.delayedCall(80, () => {
        if (!this.dead) this.liftV = 420;
      });
    } else {
      this.mood('angry', 450);
      this.act = { kind: 'punch', t0: this.time, ms: 420, step: 0, target: targets[0], teamX: 0, floorY: 0 };
      this.headV -= 4;
    }
  }

  windup(ms: number) {
    if (this.dead) return;
    this.mood('angry', ms + 200);
    this.scene.tweens.killTweensOf(this);
    this.scene.tweens.add({ targets: this, wind: 1, duration: Math.max(140, ms * 0.35), ease: 'Back.easeOut' });
    this.shakeUntil = this.time + ms;
    this.shakeAmt = 2.5;
    this.birdFly(ms + 400);
  }

  dizzy(ms: number) {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    if (this.wind > 0.3) {
      for (const a of this.arms) {
        const x = this.wx(a.sp.x);
        const y = this.wy(a.sp.y);
        for (let i = 0; i < 4; i++) this.chip(x + rnd(-12, 12), y, rnd(-120, 120), rnd(-260, -80));
      }
    }
    this.scene.tweens.add({ targets: this, wind: 0, duration: 200, ease: 'Quad.easeIn' });
    this.act = null;
    this.ride = false;
    this.dizzyUntil = this.time + ms;
    this.face = 'dizzy';
    this.faceUntil = this.time + ms;
    this.sqV += 3;
    this.headV += 14;
    this.birdFly(ms);
  }

  recover() {
    this.dizzyUntil = 0;
    this.mood('angry', 700);
    this.sqV -= 3;
    this.headV -= 6;
    if (!this.act) this.liftV = 200;
  }

  /** Earthquake (pound the floor, cracks run to the team, rock spikes) or Harden (crystal armour) */
  ult(id: string, ctx: UltCtx, ms: number, onLand: () => void) {
    if (this.dead) return onLand();
    this.scene.tweens.killTweensOf(this);
    this.wind = 0;
    this.ride = true;
    this.lift = 0;
    this.act = { kind: id === 'harden' ? 'harden' : 'quake', t0: this.time, ms, step: 0, targets: ctx.targets, teamX: ctx.teamX, floorY: ctx.floorY, onLand };
    this.mood('roar', ms * 0.4);
    this.birdFly(ms + 300);
  }

  /** beaten: it crumbles into a pile of rocks; the bird lands on top with a flower */
  die() {
    if (this.dead) return;
    this.scene.tweens.killTweensOf(this);
    this.dead = true;
    this.face = 'dead';
    this.act = null;
    this.wind = 0;
    this.armorK = 0;
    const ground = this.pose.y - 2;
    const pieces: [number, number, number][] = [
      [-0.18, -0.5, 1.1], [0.16, -0.48, 1.05], [0, -0.35, 1.2], [-0.46, -0.3, 0.9], [0.46, -0.3, 0.9], [-0.17, -0.1, 0.8], [0.17, -0.1, 0.8], [0.05, -0.6, 0.85],
    ];
    pieces.forEach(([lx, ly, sz], i) => {
      this.pool.spawn(`${this.k}_chunk`, this.wx(lx * this.W), this.wy(ly * this.H), rnd(-140, 140) + lx * 160, rnd(-260, -60), {
        max: 1e12, size: sz * this.W / 120, rot: rnd(-0.6, 0.6), vr: rnd(-5, 5), ground: ground - 8 - (i % 3) * 9, stick: true, land: ROCK,
      });
    });
    this.pool.spawn(`${this.k}_chunkhead`, this.wx(-this.W * 0.05), this.wy(-this.H * 0.75), -90, -320, { max: 1e12, rot: 0.3, vr: -4, ground: ground - this.H * 0.12, stick: true, land: ROCK });
    for (let i = 0; i < 14; i++) this.dust(this.pose.x + rnd(-this.W * 0.5, this.W * 0.5), this.pose.y - rnd(0, 40), rnd(1, 1.6));
    if (!this.portrait) this.scene.cameras.main.shake(300, 0.012);
    this.bd.mode = 'fly';
    this.bd.until = this.time + 1500;
    this.bodyGone = true;
  }

  portraitFace() {
    this.asleep = false;
    this.face = 'roar';
    this.faceUntil = 1e12;
    this.wind = 0.7;
  }

  // ---------- scripted moves and physics ----------

  protected override restFace() {
    return this.asleep ? 'sleep' : super.restFace();
  }

  protected override onShield(on: boolean) {
    if (!on && this.armorK > 0.3 && !this.dead) {
      // the crystals burst off
      const x = this.wx(0);
      const y = this.wy(-this.H * 0.55);
      for (let i = 0; i < 14; i++) {
        const an = rnd(-Math.PI, 0);
        this.pool.spawn(`${this.k}_shard`, x + rnd(-30, 30), y + rnd(-40, 30), Math.cos(an) * rnd(120, 300), Math.sin(an) * rnd(160, 360), { max: 1300, vr: rnd(-12, 12), size: rnd(0.8, 1.4), ground: this.pose.y + rnd(-2, 8) });
      }
      this.scene.tweens.add({ targets: this, armorK: 0, duration: 120 });
    }
  }

  protected override script() {
    // no shield came with the armour (or it is gone): the crystals burst off
    if (!this.act && this.armorK > 0.5 && !this.shielded && this.time > this.hardenEnd + 1200) this.onShield(false);
    const a = this.act;
    if (!a) return;
    const p = (this.time - a.t0) / a.ms;
    if (a.kind === 'wake') {
      if (a.step === 0 && p > 0.25) {
        a.step = 1;
        this.asleep = false;
        this.face = 'blink';
        this.faceUntil = this.time + 90;
        for (let i = 0; i < 10; i++) this.dust(this.wx(rnd(-0.4, 0.4) * this.W), this.wy(-rnd(0.2, 0.9) * this.H), rnd(0.5, 0.9));
      }
      if (a.step === 1 && p > 0.55) {
        a.step = 2;
        this.roar();
        this.sqV += 4;
        this.liftV = 260;
      }
    } else if (a.kind === 'quake') {
      if (a.step === 0 && p > 0.5) {
        a.step = 1;
        this.sqV += 6;
        this.headV += 10;
        this.mood('angry', a.ms * 0.4);
        const x = this.wx(-this.W * 0.42);
        const y = this.pose.y - 2;
        if (!this.portrait) this.scene.cameras.main.shake(160, 0.012);
        for (let i = 0; i < 14; i++) this.chip(x + rnd(-30, 30), y - 2, rnd(-260, 160), rnd(-520, -180));
        for (let i = 0; i < 8; i++) this.dust(x + rnd(-40, 40), y - 2, rnd(0.8, 1.4));
        const tg = a.targets?.length ? a.targets : [{ x: a.teamX, y: a.floorY }];
        tg.slice(0, this.cracks.length).forEach((t, i) => this.crack(i, x, y, t.x, a.floorY + 2, a.ms * 0.12));
      }
      if (a.step === 1 && p > 0.62) {
        a.step = 2;
        let n = 0;
        for (const t of a.targets ?? []) {
          for (const dx of [-16, 0, 16]) {
            const sp = this.spikes[n++ % this.spikes.length];
            sp.born = this.time + Math.abs(dx) * 3;
            sp.h = dx ? rnd(0.5, 0.7) : rnd(0.85, 1.05);
            sp.img.setPosition(t.x + dx + rnd(-4, 4), a.floorY + 4).setFlipX(dx > 0);
          }
          for (let i = 0; i < 6; i++) this.chip(t.x + rnd(-14, 14), a.floorY - 2, rnd(-160, 160), rnd(-480, -200));
          this.dust(t.x, a.floorY - 4, 1.4);
        }
        this.mood('happy', a.ms * 0.35);
        a.onLand?.();
        a.onLand = undefined;
      }
    } else if (a.kind === 'harden') {
      if (a.step === 0 && p > 0.25) {
        a.step = 1;
        this.scene.tweens.add({ targets: this, armorK: 1, duration: a.ms * 0.4, ease: 'Back.easeOut' });
      }
      if (a.step === 1 && p > 0.7) {
        a.step = 2;
        this.sqV -= 4;
        this.mood('roar', a.ms * 0.3);
        const x = this.wx(0);
        const y = this.wy(-this.H * 0.5);
        for (let i = 0; i < 14; i++) {
          const an = rnd(0, TAU);
          this.pool.spawn('rig_star', x + Math.cos(an) * this.W * 0.3, y + Math.sin(an) * this.H * 0.35, Math.cos(an) * 90, Math.sin(an) * 90, { g: -40, max: rnd(400, 700), size: rnd(0.3, 0.6), tint: COL.crystal, add: true });
        }
        a.onLand?.();
        a.onLand = undefined;
      }
    } else if (a.kind === 'punch' && a.step === 0 && p > 0.3) {
      a.step = 1;
      if (a.target) {
        for (let i = 0; i < 5; i++) this.chip(a.target.x + 8, a.target.y, rnd(-80, 60), rnd(-260, -80));
        this.dust(a.target.x + 6, a.target.y, 0.8);
      }
    }
    if (p >= 1) {
      if (a.kind === 'harden') this.hardenEnd = this.time;
      this.act = null;
      this.ride = false;
    }
  }

  protected override step(s: number) {
    this.headV += (-160 * this.headTilt - 8 * this.headV) * s;
    this.headTilt = clamp(this.headTilt + this.headV * s * 0.01, -0.5, 0.5);
    for (let i = 0; i < 2; i++) {
      this.fistGoal(i);
      spring2(this.arms[i].sp, this.gx, this.gy, this.act?.kind === 'punch' && i === 0 ? 520 : 240, 20, s);
    }
    this.stepBird(s);
  }

  protected override land(v: number) {
    this.sqV += Math.min(8, v * 0.012);
    this.headV += 6;
    for (let i = 0; i < Math.min(12, Math.round(v / 60)); i++) this.dust(this.pose.x + (i % 2 ? 1 : -1) * this.W * rnd(0.1, 0.4), this.pose.y - 4, rnd(0.6, 1.1));
    for (let i = 0; i < 5; i++) this.chip(this.pose.x + rnd(-this.W * 0.4, this.W * 0.4), this.pose.y - 4, rnd(-160, 160), rnd(-360, -140));
    if (!this.portrait && v > 400) this.scene.cameras.main.shake(200, 0.009);
  }

  /** where fist i wants to be (local; 0 = the front fist): sets gx, gy */
  private fistGoal(i: number) {
    const s = i === 0 ? -1 : 1;
    const W = this.W;
    const H = this.H;
    const rx = s * W * 0.47;
    const ry = -H * 0.3 + Math.sin(this.t * 1.6 + (s > 0 ? 1.4 : 0)) * 3;
    this.gx = rx;
    this.gy = ry;
    if (this.dead) return;
    if (this.asleep) {
      this.gx = s * W * 0.44;
      this.gy = -H * 0.15;
      return;
    }
    if (this.dizzyNow()) {
      this.gx = s * W * 0.47;
      this.gy = -H * 0.15 + Math.sin(this.t * 3 + i) * 2;
      return;
    }
    const a = this.act;
    if (a) {
      const p = (this.time - a.t0) / a.ms;
      if (a.kind === 'punch' && i === 0 && a.target) {
        if (p < 0.12) {
          this.gx = rx + W * 0.12;
          this.gy = ry - H * 0.05;
          return;
        }
        if (p < 0.45) {
          this.gx = this.lx(a.target.x + 10);
          this.gy = this.ly(a.target.y);
          return;
        }
      }
      if (a.kind === 'stomp') {
        this.gy = ry - H * 0.12;
        return;
      }
      if (a.kind === 'quake') {
        if (p < 0.4) {
          this.gx = s * W * 0.18;
          this.gy = -H * 1.08 - Math.sin(p * 30) * 3;
          return;
        }
        if (p < 0.82) {
          this.gx = -W * 0.42 + s * W * 0.1;
          this.gy = -H * 0.06;
          return;
        }
      }
      if (a.kind === 'harden' && p < 0.85) {
        this.gx = s * W * 0.08 - W * 0.12;
        this.gy = -H * 0.46;
        return;
      }
    }
    if (this.wind > 0.02) {
      const ux = s * W * 0.2;
      const uy = -H * 1.02 + Math.sin(this.t * 22 + i) * 2.5;
      this.gx = rx + (ux - rx) * this.wind;
      this.gy = ry + (uy - ry) * this.wind;
    }
  }

  // ---------- particles and floor marks ----------

  private chip(x: number, y: number, vx: number, vy: number) {
    this.pool.spawn(`${this.k}_chip`, x, y, vx, vy, { max: 1400, vr: rnd(-14, 14), rot: rnd(0, TAU), size: rnd(0.7, 1.3), ground: this.pose.y + rnd(-2, 8) });
  }

  private dust(x: number, y: number, size: number) {
    this.pool.spawn('rig_puff', x, y, rnd(-40, 40), rnd(-50, -10), { g: 0, max: rnd(500, 800), size: size * 0.9, grow: 1.4, alpha: 0.55, tint: COL.dust });
  }

  /** crack i runs along the floor from (x0, y0) to (x1, y1) over grow ms */
  private crack(i: number, x0: number, y0: number, x1: number, y1: number, grow: number) {
    const c = this.cracks[i];
    c.born = this.time;
    c.grow = Math.max(60, grow);
    c.len = Math.hypot(x1 - x0, y1 - y0) / 140;
    c.img.setPosition(x0, y0).setRotation(Math.atan2(y1 - y0, x1 - x0)).setVisible(true);
  }

  // ---------- the bird ----------

  private birdFly(ms: number) {
    const b = this.bd;
    if (b.mode === 'pile' || this.portrait) return;
    b.mode = 'fly';
    b.until = this.time + ms;
  }

  private stepBird(s: number) {
    const b = this.bd;
    b.flap += s * 22;
    if (b.mode === 'perch') {
      b.hop = Math.max(0, b.hop - s);
      if (Math.random() < s * 0.3) b.hop = 0.25;
      return;
    }
    if (b.mode === 'pile') return;
    b.a += s * 3.2;
    const cx = this.dead ? this.pose.x : this.wx(-this.W * 0.05);
    const cy = this.dead ? this.pose.y - 80 : this.wy(-this.H * 1.05);
    b.x += (cx + Math.cos(b.a) * 38 - b.x) * Math.min(1, s * 6);
    b.y += (cy + Math.sin(b.a) * 12 - b.y) * Math.min(1, s * 6);
    if (this.time > b.until) {
      if (this.dead) b.mode = 'pile';
      else if (!this.dizzyNow() && this.wind < 0.05 && !this.act) b.mode = 'perch';
    }
  }

  // ---------- each frame: transforms only ----------

  protected render() {
    const W = this.W;
    const H = this.H;
    const k = this.k;
    const t = this.t;
    // shadow
    const lf = Math.min(1, this.lift / 300);
    this.shadow.setVisible(!this.dead && !this.portrait).setPosition(this.pose.x, this.pose.y + 2).setScale((W * (1.05 - lf * 0.3)) / 64, (20 * (1 - lf * 0.4)) / 16).setAlpha(0.4 * (1 - lf * 0.5));
    // floor marks
    for (const c of this.cracks) {
      const age = this.time - c.born;
      if (age > 1500) {
        if (c.img.visible) c.img.setVisible(false);
        continue;
      }
      c.img.setScale(clamp(age / c.grow, 0.001, 1) * c.len * S, S);
      c.img.setAlpha(1 - clamp((age - 900) / 600, 0, 1));
    }
    for (const sp of this.spikes) {
      const age = this.time - sp.born;
      if (age < 0 || age > 900) {
        if (sp.img.visible) sp.img.setVisible(false);
        continue;
      }
      const up = age < 90 ? age / 90 : age > 650 ? Math.max(0, (900 - age) / 250) : 1;
      sp.img.setVisible(true).setScale(S, S * sp.h * up + 0.0001);
    }
    if (this.dead) {
      this.renderBird();
      return;
    }
    const dz = this.dizzyNow();
    const angry = this.face === 'angry' || this.face === 'roar';
    const hot = Math.max(this.wind, angry ? 0.6 : 0);
    const runeCol = hot > 0.3 ? COL.hot : COL.rune;
    const runeOn = this.asleep ? 0.1 : dz ? (Math.sin(t * 25) > 0 ? 0.7 : 0.25) : 1;
    // wind-up glow
    const g = this.wind * (0.6 + 0.4 * Math.sin(t * 14));
    this.glow.setVisible(g > 0.02).setScale((W * 1.4) / 64, (H * 1.2) / 64).setAlpha(0.55 * g);
    // legs, torso, rune
    this.torso.setScale(S * (1 + this.wind * 0.04), S);
    this.rune.setTint(runeCol).setAlpha(0.35 + 0.65 * runeOn);
    this.runeGlow.setTint(runeCol).setAlpha(0.5 * runeOn * (0.75 + 0.25 * Math.sin(t * 3)));
    // armour
    for (const c of this.armor) c.setScale(S * this.armorK * (c.getData('s') as number)).setVisible(this.armorK > 0.02);
    // head: bob, tilt, face
    const sleepDrop = this.asleep ? H * 0.04 : 0;
    this.headC.setPosition(-W * 0.05, -H * 0.75 + Math.sin(t * 1.6 + 0.6) * 1.5 + sleepDrop);
    this.headC.setRotation(this.headTilt + (dz ? Math.sin(t * 5) * 0.12 : 0) + (this.asleep ? 0.08 : 0));
    let face = this.face as Face;
    if (face === 'idle' && this.time < this.blinkUntil) face = 'blink';
    this.faceImg.setTexture(`${k}_face_${face}`).setX(this.look * 2.5);
    const eyesLit = face === 'idle' || face === 'angry' || face === 'roar' || face === 'dizzy';
    for (const e of this.eyeGlow) e.setVisible(eyesLit).setTint(face === 'dizzy' ? COL.rune : runeCol).setAlpha(0.6 * runeOn).setX((e === this.eyeGlow[0] ? -1 : 1) * W * 0.085 - W * 0.02 + this.look * 2.5);
    for (const [i, sp] of this.spirals.entries()) sp.setVisible(face === 'dizzy').setRotation(t * 9 * (i ? 1 : -1));
    // arms
    for (const [i, a] of this.arms.entries()) {
      const s = i === 0 ? -1 : 1;
      const shx = s * W * 0.33;
      const shy = -H * 0.6;
      a.shoulder.setPosition(shx, shy);
      a.pebbles.forEach((pb, q) => {
        const f = (q + 1) / 3;
        pb.setPosition(shx + (a.sp.x - shx) * f + Math.sin(t * 2 + q + i) * 1.5, shy + (a.sp.y - shy) * f + Math.cos(t * 2.4 + q) * 1.5).setScale(S * (1 - q * 0.12));
      });
      a.fist.setPosition(a.sp.x, a.sp.y).setRotation(clamp(a.sp.vx * 0.0006, -0.3, 0.3));
      a.dot.setPosition(a.sp.x - s * W * 0.05, a.sp.y).setTint(runeCol).setAlpha(0.7 * runeOn);
    }
    this.renderBird();
  }

  private renderBird() {
    const b = this.bd;
    const k = this.k;
    if (this.portrait) return;
    if (b.mode === 'perch') {
      b.x = this.wx(-this.W * 0.05 + this.W * 0.08) + this.headTilt * 10;
      b.y = this.wy(-this.H * 0.75 - this.H * 0.13) - (b.hop > 0 ? 3 * Math.sin((b.hop / 0.25) * Math.PI) : 0);
      this.bird.setTexture(`${k}_bird_perch`).setFlipX(false).setPosition(b.x, b.y).setRotation(0);
    } else if (b.mode === 'pile') {
      const top = this.pool.top(ROCK);
      const x = top ? top.x : this.pose.x;
      const y = top ? top.y - 10 : this.pose.y - 20;
      this.bird.setTexture(`${k}_bird_flower`).setFlipX(false).setPosition(x, y).setRotation(0);
    } else {
      this.bird.setTexture(`${k}_bird_${Math.sin(b.flap) > 0 ? 'up' : 'down'}`).setFlipX(Math.sin(b.a) < 0).setPosition(b.x, b.y).setRotation(Math.sin(b.flap * 0.5) * 0.1);
    }
  }
}

function hexA(c: number, a = 1) {
  return `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
}

/** the bluebird, facing left (30 × 24 world units, feet at the bottom middle) */
function paintBird(c: Ctx, f: 'perch' | 'up' | 'down' | 'sad' | 'flower') {
  const x = 15;
  const y = 22;
  // tail
  shape(c, [{ x: x + 7, y: y - 7 }, { x: x + 13, y: y - 11 }, { x: x + 12, y: y - 4 }], COL.birdDark);
  ellipse(c, x, y - 7, 8.5, 6.5, COL.birdDark);
  ellipse(c, x - 0.5, y - 8, 7.5, 5.5, COL.bird);
  ellipse(c, x - 3, y - 5.5, 4, 3, COL.belly);
  // wing
  const wy = f === 'up' ? -8 : f === 'down' ? 5 : 1;
  shape(c, [{ x: x + 1, y: y - 9 }, { x: x + 8, y: y - 9 + wy }, { x: x + 6, y: y - 4 }], COL.birdDark);
  // beak and eye
  shape(c, [{ x: x - 7, y: y - 9.5 }, { x: x - 7, y: y - 6.5 }, { x: x - 11, y: y - 8 }], COL.beak);
  if (f === 'sad' || f === 'flower') {
    arc(c, x - 3, y - 11, 2, Math.PI * 0.15, Math.PI * 0.85, COL.ink, 1.5);
    if (f === 'sad') ellipse(c, x - 4, y - 6, 1.3, 1.6, 'rgba(159,211,255,0.9)');
  } else if (f === 'up' || f === 'down') {
    ellipse(c, x - 3, y - 10, 2.6, 2.6, COL.white);
    ellipse(c, x - 3.4, y - 10, 1.2, 1.2, COL.ink);
  } else {
    ellipse(c, x - 3, y - 10, 1.6, 1.6, COL.ink);
    ellipse(c, x - 2.6, y - 10.6, 0.6, 0.6, COL.white);
  }
  ellipse(c, x - 1.5, y - 6.5, 1.6, 1.6, 'rgba(255,143,176,0.6)');
  // feet
  line(c, [{ x: x - 2, y: y - 1.5 }, { x: x - 2, y: y }], COL.beak, 1.2);
  line(c, [{ x: x + 2, y: y - 1.5 }, { x: x + 2, y: y }], COL.beak, 1.2);
  if (f === 'flower') {
    line(c, [{ x: x - 10, y: y - 7 }, { x: x - 12, y: y + 1 }], COL.mossDark, 1.2);
    for (const [dx, dy] of [[-10, -8.5], [-12, -7], [-9, -6.5]]) ellipse(c, x + dx, y + dy, 2.2, 2.2, COL.flower);
  }
}
