import Phaser from 'phaser';
import { SKILLS, nodeOf } from '../../../sim/skills';
import type { SkillInstance } from '../../../sim/types';
import { reducedMotion } from '../../ui/calm';

/**
 * Skill effects in the fight arena, cute moon style.
 * - SKILL_FX: one table, skill id → what plays on the caster and on the target (by archetype + keywords).
 *   fxPlan() adds effects for the keywords of the skill's actual level (a Lv2 branch that burns also flames).
 * - FxLayer: a fixed pool of images moved by hand in update() (no tweens, no allocation per frame), plus one big
 *   skill icon per fighter that pops above the caster. Textures are drawn once with the Canvas 2D API.
 * prefers-reduced-motion: no particles, the big icon just fades in place.
 */

export type FxKind =
  | 'slash' | 'multi' | 'impact' | 'flame' | 'ice' | 'snow' | 'bubble' | 'heart' | 'power' | 'spike' | 'gear' | 'speed'
  | 'moon' | 'dispel' | 'time';

export interface SkillFx {
  /** plays on the fighter who used the skill */
  c?: FxKind[];
  /** plays on the other fighter */
  t?: FxKind[];
}

/** All 35 skills. burst = slashes and stars, burn = flames, control = ice / snow / time, tank = bubble / spikes,
 *  scaling = golden arrows / hearts, engines = gears and speed lines, none = moon sparkles. */
export const SKILL_FX: Record<string, SkillFx> = {
  strike: { t: ['slash'] },
  jab: { t: ['slash'] },
  heavy: { t: ['impact', 'slash'] },
  charge: { c: ['power', 'speed'] },
  shield: { c: ['bubble'], t: ['slash'] },
  thorns: { c: ['spike'], t: ['slash'] },
  stoneskin: { c: ['bubble', 'heart'], t: ['slash'] },
  cleanse: { c: ['moon', 'bubble'], t: ['slash'] },
  train: { c: ['power'], t: ['slash'] },
  ignite: { t: ['flame'] },
  feast: { c: ['heart', 'power'], t: ['slash'] },
  riposte: { t: ['slash', 'speed'] },
  sidestep: { c: ['speed', 'moon'], t: ['slash'] },
  mend: { c: ['heart', 'moon'] },
  blaze: { t: ['flame', 'impact'] },
  scorch: { t: ['flame'] },
  venom: { t: ['spike', 'slash'] },
  plague: { t: ['spike', 'impact'] },
  icelance: { t: ['ice', 'slash'] },
  glacier: { t: ['ice', 'impact'] },
  tailwind: { c: ['speed', 'moon'], t: ['slash'] },
  frost: { t: ['ice'] },
  chill: { t: ['snow', 'slash'] },
  dispel: { t: ['dispel', 'slash'] },
  ironwill: { c: ['bubble', 'moon'] },
  gear: { c: ['gear'] },
  overclock: { c: ['gear', 'speed'] },
  bulwark: { c: ['bubble'], t: ['impact'] },
  spikewall: { c: ['spike'], t: ['impact'] },
  execute: { t: ['impact', 'slash'] },
  flurry: { t: ['multi'] },
  rampage: { c: ['power'], t: ['multi'] },
  inferno: { t: ['flame', 'impact'] },
  shatter: { t: ['ice', 'impact'] },
  timewarp: { t: ['time', 'slash'] },
};

const LINE_FX: Record<string, SkillFx> = {
  hit: { t: ['slash'] }, dodge: { t: ['multi'] }, shield: { c: ['bubble'] }, heal: { c: ['heart'] }, burn: { t: ['flame'] },
  poison: { t: ['spike'] }, ice: { t: ['ice'] }, wind: { t: ['snow', 'slash'] }, none: { c: ['moon'] },
};

const planCache = new Map<string, Required<SkillFx>>();
/** Effects for one equipped skill (cached per id + level variant): the table, plus its level's keywords. */
export function fxPlan(k: Pick<SkillInstance, 'id' | 'v'>): Required<SkillFx> {
  const key = `${k.id}:${k.v}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const base = SKILL_FX[k.id] ?? LINE_FX[SKILLS[k.id]?.line ?? 'none'] ?? {};
  const c = [...(base.c ?? [])];
  const t = [...(base.t ?? [])];
  const add = (list: FxKind[], x: FxKind) => list.length < 3 && !list.includes(x) && list.push(x);
  if (SKILLS[k.id]) {
    for (const e of nodeOf(k).fx) {
      if (e.k === 'burn' || (e.k === 'hit' && (e.burn || e.burnPct))) add(t, 'flame');
      else if (e.k === 'freeze') add(t, 'ice');
      else if (e.k === 'slow') add(t, 'snow');
      else if (e.k === 'delay') add(t, 'time');
      else if (e.k === 'heal' || e.k === 'leech') add(c, 'heart');
      else if (e.k === 'shield') add(c, 'bubble');
      else if (e.k === 'grow' || e.k === 'charge' || e.k === 'haste') add(c, 'power');
      else if (e.k === 'thorns') add(c, 'spike');
      else if (e.k === 'dispel') add(t, 'dispel');
    }
  }
  const plan = { c, t };
  planCache.set(key, plan);
  return plan;
}

// ------------------------------------------------------------------ textures

/** how long an ultimate's landing lasts at normal speeds (ms); FxLayer.ult times its 'land' effects for it */
export const ULT_LAND = 480;

const TR = 4; // texture pixels per world unit (the camera zooms ×2; ×4 keeps them crisp when scaled up)
/** every particle is drawn this much bigger than its texture's world size */
const PS = 1.35;
type Ctx = CanvasRenderingContext2D;

function art(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, Math.ceil(w * TR), Math.ceil(h * TR));
  if (!tex) return;
  const c = tex.getContext();
  c.scale(TR, TR);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  draw(c);
  tex.refresh();
}

function starPath(c: Ctx, cx: number, cy: number, n: number, ro: number, ri: number) {
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? ri : ro;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  c.closePath();
}

function makeFxArt(scene: Phaser.Scene) {
  art(scene, 'fx_star', 14, 14, (c) => {
    starPath(c, 7, 7.4, 5, 6.2, 2.9);
    const g = c.createRadialGradient(6, 6, 0.5, 7, 7, 7);
    g.addColorStop(0, '#fffbe6');
    g.addColorStop(1, '#ffd56b');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = '#c98a2c';
    c.stroke();
  });
  art(scene, 'fx_spark', 14, 14, (c) => {
    const g = c.createRadialGradient(7, 7, 0, 7, 7, 7);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 14, 14);
    starPath(c, 7, 7, 4, 6.8, 1.4);
    c.fillStyle = '#ffffff';
    c.fill();
  });
  art(scene, 'fx_glow', 32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
  art(scene, 'fx_ring', 32, 32, (c) => {
    c.beginPath();
    c.arc(16, 16, 13, 0, Math.PI * 2);
    c.lineWidth = 3;
    c.strokeStyle = '#ffffff';
    c.stroke();
    c.beginPath();
    c.arc(16, 16, 13, 0, Math.PI * 2);
    c.lineWidth = 6;
    c.strokeStyle = 'rgba(255,255,255,0.3)';
    c.stroke();
  });
  // crescent slash: thick in the middle, thin tips, opens to the right
  art(scene, 'fx_slash', 40, 40, (c) => {
    const moon = (ox: number, ro: number, ix: number, ri: number, a: number, mid: string) => {
      c.beginPath();
      c.arc(ox, 20, ro, -a, a, false);
      c.arc(ix, 20, ri, a - 0.1, -(a - 0.1), true);
      c.closePath();
      const g = c.createLinearGradient(14, 1, 14, 39);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, mid);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fill();
    };
    moon(13, 18.5, 5, 16, 1.2, 'rgba(255,120,170,0.95)'); // pink glow edge
    moon(13, 17, 8, 15, 1.12, 'rgba(255,255,255,1)'); // white core
  });
  art(scene, 'fx_flame', 12, 16, (c) => {
    c.beginPath();
    c.moveTo(6, 0.6);
    c.bezierCurveTo(9.5, 5, 11.4, 8, 11.4, 10.4);
    c.arc(6, 10.4, 5.4, 0, Math.PI, false);
    c.bezierCurveTo(0.6, 8, 2.5, 5, 6, 0.6);
    const g = c.createRadialGradient(6, 11.5, 0.5, 6, 9, 8);
    g.addColorStop(0, '#fff7c2');
    g.addColorStop(0.35, '#ffc94a');
    g.addColorStop(0.75, '#ff7b3a');
    g.addColorStop(1, '#f2506a');
    c.fillStyle = g;
    c.fill();
  });
  art(scene, 'fx_flake', 14, 14, (c) => {
    c.translate(7, 7);
    for (let i = 0; i < 6; i++) {
      c.rotate(Math.PI / 3);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, -6);
      c.moveTo(0, -3.6);
      c.lineTo(-1.8, -5);
      c.moveTo(0, -3.6);
      c.lineTo(1.8, -5);
      c.lineWidth = 2.6;
      c.strokeStyle = '#6fb6ea';
      c.stroke();
      c.lineWidth = 1.3;
      c.strokeStyle = '#ffffff';
      c.stroke();
    }
  });
  art(scene, 'fx_ice', 8, 16, (c) => {
    c.beginPath();
    c.moveTo(4, 0.5);
    c.lineTo(7.4, 6);
    c.lineTo(4, 15.5);
    c.lineTo(0.6, 6);
    c.closePath();
    const g = c.createLinearGradient(0, 0, 8, 16);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#bff3ff');
    g.addColorStop(1, '#6cc8f0');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 0.8;
    c.strokeStyle = '#3f8fc4';
    c.stroke();
  });
  art(scene, 'fx_heart', 14, 13, (c) => {
    c.beginPath();
    c.moveTo(7, 12);
    c.bezierCurveTo(1, 8, 0.6, 4.2, 2.2, 2.4);
    c.bezierCurveTo(4, 0.6, 6.2, 1.4, 7, 3.4);
    c.bezierCurveTo(7.8, 1.4, 10, 0.6, 11.8, 2.4);
    c.bezierCurveTo(13.4, 4.2, 13, 8, 7, 12);
    c.fillStyle = '#86e39a';
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = '#2f8a55';
    c.stroke();
    c.beginPath();
    c.ellipse(4.3, 4.3, 1.4, 0.9, -0.6, 0, Math.PI * 2);
    c.fillStyle = '#ffffff';
    c.fill();
  });
  art(scene, 'fx_arrow', 12, 16, (c) => {
    c.beginPath();
    c.moveTo(6, 0.8);
    c.lineTo(11.2, 7);
    c.lineTo(8, 7);
    c.lineTo(8, 15.2);
    c.lineTo(4, 15.2);
    c.lineTo(4, 7);
    c.lineTo(0.8, 7);
    c.closePath();
    const g = c.createLinearGradient(0, 0, 0, 16);
    g.addColorStop(0, '#fff4c2');
    g.addColorStop(1, '#ffb93a');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = '#b8751e';
    c.stroke();
  });
  art(scene, 'fx_spike', 7, 16, (c) => {
    c.beginPath();
    c.moveTo(3.5, 0.6);
    c.lineTo(6.4, 15.4);
    c.lineTo(0.6, 15.4);
    c.closePath();
    const g = c.createLinearGradient(0, 0, 0, 16);
    g.addColorStop(0, '#f4e8ff');
    g.addColorStop(1, '#a07ce6');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 0.9;
    c.strokeStyle = '#5b3f9a';
    c.stroke();
  });
  art(scene, 'fx_gear', 20, 20, (c) => {
    c.translate(10, 10);
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      c.lineTo(Math.cos(a - 0.2) * 9.4, Math.sin(a - 0.2) * 9.4);
      c.lineTo(Math.cos(a + 0.2) * 9.4, Math.sin(a + 0.2) * 9.4);
      c.lineTo(Math.cos(a + 0.42) * 7, Math.sin(a + 0.42) * 7);
      c.lineTo(Math.cos(a + Math.PI / 4 - 0.42) * 7, Math.sin(a + Math.PI / 4 - 0.42) * 7);
    }
    c.closePath();
    c.arc(0, 0, 3, 0, Math.PI * 2, true);
    const g = c.createRadialGradient(-2, -2, 1, 0, 0, 10);
    g.addColorStop(0, '#fff6d8');
    g.addColorStop(1, '#d8b25a');
    c.fillStyle = g;
    c.fill('evenodd');
    c.lineWidth = 1;
    c.strokeStyle = '#7d5a22';
    c.stroke();
  });
  art(scene, 'fx_line', 26, 4, (c) => {
    const g = c.createLinearGradient(0, 0, 26, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,1)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, 2);
    c.lineTo(24, 0.6);
    c.arc(24, 2, 1.4, -Math.PI / 2, Math.PI / 2);
    c.closePath();
    c.fill();
  });
  art(scene, 'fx_bubble', 48, 48, (c) => {
    const g = c.createRadialGradient(24, 24, 12, 24, 24, 23);
    g.addColorStop(0, 'rgba(170,220,255,0.08)');
    g.addColorStop(0.8, 'rgba(150,205,255,0.28)');
    g.addColorStop(1, 'rgba(120,190,255,0.55)');
    c.beginPath();
    c.arc(24, 24, 22.5, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1.4;
    c.strokeStyle = 'rgba(214,240,255,0.95)';
    c.stroke();
    c.beginPath();
    c.arc(24, 24, 17, -2.6, -1.7);
    c.lineWidth = 2.6;
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.stroke();
    c.beginPath();
    c.arc(13.5, 16, 1.6, 0, Math.PI * 2);
    c.fillStyle = '#ffffff';
    c.fill();
  });
  // a gold koban coin (the lucky cat's ultimate rains them)
  art(scene, 'fx_coin', 14, 16, (c) => {
    c.beginPath();
    c.ellipse(7, 8, 6, 7.2, 0, 0, Math.PI * 2);
    const g = c.createLinearGradient(2, 1, 12, 15);
    g.addColorStop(0, '#fff3b0');
    g.addColorStop(0.5, '#ffd24a');
    g.addColorStop(1, '#e09a1e');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = '#a8681a';
    c.stroke();
    c.beginPath();
    c.ellipse(7, 8, 3.6, 4.8, 0, 0, Math.PI * 2);
    c.strokeStyle = 'rgba(168,104,26,0.7)';
    c.stroke();
    c.beginPath();
    c.ellipse(5.2, 5, 1.2, 2.2, -0.4, 0, Math.PI * 2);
    c.fillStyle = 'rgba(255,255,255,0.8)';
    c.fill();
  });
  art(scene, 'fx_moon', 14, 14, (c) => {
    c.beginPath();
    c.arc(7, 7, 6, 0, Math.PI * 2);
    c.arc(9.6, 5.4, 5, 0, Math.PI * 2, true);
    const g = c.createLinearGradient(0, 0, 14, 14);
    g.addColorStop(0, '#fffbe0');
    g.addColorStop(1, '#ffd56b');
    c.fillStyle = g;
    c.fill('evenodd');
  });
}

/** Status overlays and impact art (fighterFx.ts uses these keys too). */
export function makeJuiceArt(scene: Phaser.Scene) {
  // starburst behind big damage numbers
  art(scene, 'fx_burst', 40, 40, (c) => {
    starPath(c, 20, 20, 12, 19, 10);
    const g = c.createRadialGradient(20, 20, 2, 20, 20, 19);
    g.addColorStop(0, '#fffbe0');
    g.addColorStop(0.5, '#ffd65a');
    g.addColorStop(1, '#ff9f43');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1.4;
    c.strokeStyle = '#ffffff';
    c.stroke();
  });
  // translucent ice cube that covers a frozen chibi (feet at the bottom edge)
  art(scene, 'fx_icecube', 92, 104, (c) => {
    const rr = (x: number, y: number, w: number, h: number, r: number) => {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    };
    rr(3, 3, 86, 98, 12);
    const g = c.createLinearGradient(0, 0, 92, 104);
    g.addColorStop(0, 'rgba(235,250,255,0.62)');
    g.addColorStop(0.45, 'rgba(160,220,255,0.34)');
    g.addColorStop(1, 'rgba(110,185,245,0.5)');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 2.4;
    c.strokeStyle = 'rgba(255,255,255,0.95)';
    c.stroke();
    rr(7, 7, 78, 90, 9);
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(120,200,255,0.8)';
    c.stroke();
    // facets + cracks
    c.strokeStyle = 'rgba(255,255,255,0.65)';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(3, 30); c.lineTo(22, 22); c.lineTo(30, 3);
    c.moveTo(89, 70); c.lineTo(70, 80); c.lineTo(64, 101);
    c.moveTo(60, 40); c.lineTo(68, 52); c.lineTo(78, 50); c.moveTo(68, 52); c.lineTo(66, 63);
    c.stroke();
    // shine streaks
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(14, 64); c.lineTo(14, 20); c.quadraticCurveTo(14, 14, 20, 13);
    c.stroke();
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(22, 76); c.lineTo(22, 70);
    c.stroke();
  });
  // purple swirl under a slowed fighter's feet
  art(scene, 'fx_swirl', 80, 22, (c) => {
    for (let k = 0; k < 3; k++) {
      c.beginPath();
      c.ellipse(40, 11, 36 - k * 9, 9 - k * 2.2, 0, k * 1.9, k * 1.9 + 4.2);
      c.lineWidth = 3 - k * 0.6;
      c.strokeStyle = k === 1 ? 'rgba(230,210,255,0.9)' : 'rgba(170,120,255,0.85)';
      c.stroke();
    }
  });
  // pink spiky outline for thorns
  art(scene, 'fx_thornring', 64, 64, (c) => {
    starPath(c, 32, 32, 16, 31, 24);
    c.lineWidth = 2.6;
    c.strokeStyle = '#ff7ab8';
    c.stroke();
    c.lineWidth = 1;
    c.strokeStyle = '#ffe3f0';
    c.stroke();
  });
  // soft round orb (projectile core)
  art(scene, 'fx_orb', 20, 20, (c) => {
    const g = c.createRadialGradient(8, 8, 0.5, 10, 10, 10);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 20, 20);
  });
}

// ------------------------------------------------------------------ particle pool

const MAX = 200;
// per-particle fields
const X = 0, Y = 1, VX = 2, VY = 3, G = 4, VR = 5, S0 = 6, S1 = 7, A = 8, T0 = 9, LIFE = 10, SWAY = 11, PH = 12, FADEIN = 13;
const NF = 14;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** blend colour a toward b by t (0..1), 0xRRGGBB */
const mix = (a: number, b: number, t: number) =>
  [16, 8, 0].reduce((o: number, sh) => o | (Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t) << sh), 0);
const TAU = Math.PI * 2;

export { reducedMotion };

/**
 * Camera shake and flash only when motion is allowed. Wraps the camera's own methods, so every caller (scene code,
 * bosses) follows the setting without its own check.
 */
export function calmCamera(cam: Phaser.Cameras.Scene2D.Camera) {
  const shake = cam.shake.bind(cam);
  const flash = cam.flash.bind(cam);
  cam.shake = ((...a: Parameters<typeof shake>) => (reducedMotion() ? cam : shake(...a))) as typeof cam.shake;
  cam.flash = ((...a: Parameters<typeof flash>) => (reducedMotion() ? cam : flash(...a))) as typeof cam.flash;
}

export class FxLayer {
  private imgs: Phaser.GameObjects.Image[] = [];
  private f = new Float32Array(MAX * NF);
  private live = new Uint8Array(MAX);
  private next = 0;
  /** big skill icon + halo above each fighter: start time, duration, x, y */
  private icons: Phaser.GameObjects.Image[] = [];
  private halos: Phaser.GameObjects.Image[] = [];
  private iv = new Float32Array(2 * 4).fill(-1);
  private lastBurst = [0, 0];
  get still() {
    return reducedMotion();
  }
  /** the layer's own clock (ms): advanced by update(dt), so hit-stop and slow-mo freeze / slow every particle */
  private now = 0;
  /** extra start delay (ms) added to every particle spawned while it is set (e.g. target effects wait for the projectile) */
  baseDelay = 0;

  constructor(private scene: Phaser.Scene, depth = 14) {
    makeFxArt(scene);
    makeJuiceArt(scene);
    for (let i = 0; i < MAX; i++) this.imgs.push(scene.add.image(0, 0, 'fx_star').setVisible(false).setDepth(depth));
    for (let s = 0; s < 2; s++) {
      this.halos.push(scene.add.image(0, 0, 'fx_glow').setVisible(false).setDepth(depth + 1));
      this.icons.push(scene.add.image(0, 0, 'fx_star').setVisible(false).setDepth(depth + 2));
    }
  }

  clear() {
    this.live.fill(0);
    this.imgs.forEach((m) => m.setVisible(false));
    this.icons.forEach((m) => m.setVisible(false));
    this.halos.forEach((m) => m.setVisible(false));
    this.iv.fill(-1);
  }

  /** One particle. Speeds in world units per ms, g = gravity (units/ms²), vr = spin (rad/ms). */
  private p(key: string, x: number, y: number, vx: number, vy: number, life: number, s0: number, s1: number,
    o: { g?: number; rot?: number; vr?: number; a?: number; delay?: number; sway?: number; tint?: number; add?: boolean; solid?: boolean } = NO) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const m = this.imgs[i];
    const b = i * NF;
    const f = this.f;
    f[b + X] = x; f[b + Y] = y; f[b + VX] = vx; f[b + VY] = vy; f[b + G] = o.g ?? 0; f[b + VR] = o.vr ?? 0;
    f[b + S0] = (s0 * PS) / TR; f[b + S1] = (s1 * PS) / TR; f[b + A] = o.a ?? 1; f[b + T0] = this.now + this.baseDelay + (o.delay ?? 0);
    f[b + LIFE] = life; f[b + SWAY] = o.sway ?? 0; f[b + PH] = Math.random() * TAU; f[b + FADEIN] = o.solid ? -1 : key === 'fx_slash' || key === 'fx_ring' ? 0 : 0.12;
    this.live[i] = 1;
    m.setTexture(key).setPosition(x, y).setRotation(o.rot ?? 0).setScale((s0 * PS) / TR).setAlpha(0).setVisible(false);
    if (o.tint !== undefined) m.setTint(o.tint);
    else m.clearTint();
    m.setBlendMode(o.add ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
  }

  /** dt = elapsed ms, already scaled by hit-stop / slow-mo */
  update(delta: number) {
    this.now += delta;
    const now = this.now;
    const f = this.f;
    const dt = Math.min(delta, 50);
    for (let i = 0; i < MAX; i++) {
      if (!this.live[i]) continue;
      const b = i * NF;
      const m = this.imgs[i];
      const age = now - f[b + T0];
      if (age < 0) continue;
      const t = age / f[b + LIFE];
      if (t >= 1) {
        this.live[i] = 0;
        m.setVisible(false);
        continue;
      }
      f[b + VY] += f[b + G] * dt;
      f[b + X] += f[b + VX] * dt;
      f[b + Y] += f[b + VY] * dt;
      const e = 1 - (1 - t) * (1 - t); // ease out
      const fi = f[b + FADEIN];
      const a = fi < 0 ? (t < 0.85 ? 1 : 1 - (t - 0.85) / 0.15) : fi > 0 && t < fi ? t / fi : t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      m.setVisible(true)
        .setPosition(f[b + X] + (f[b + SWAY] ? Math.sin(age * 0.008 + f[b + PH]) * f[b + SWAY] : 0), f[b + Y])
        .setScale(f[b + S0] + (f[b + S1] - f[b + S0]) * e)
        .setAlpha(f[b + A] * a);
      if (f[b + VR]) m.rotation += f[b + VR] * dt;
    }
    // big icons: pop in (overshoot), hold, float up and fade
    for (let s = 0; s < 2; s++) {
      const t0 = this.iv[s * 4];
      if (t0 < 0) continue;
      const t = (now - t0) / this.iv[s * 4 + 1];
      const ic = this.icons[s];
      const ha = this.halos[s];
      if (t >= 1) {
        this.iv[s * 4] = -1;
        ic.setVisible(false);
        ha.setVisible(false);
        continue;
      }
      const base = ic.getData('s') as number;
      let sc = 1;
      let dy = 0;
      let a = 1;
      if (this.still) a = t < 0.15 ? t / 0.15 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      else {
        sc = t < 0.12 ? 0.35 + (t / 0.12) * 0.85 : t < 0.22 ? 1.2 - ((t - 0.12) / 0.1) * 0.2 : 1;
        dy = t > 0.6 ? -((t - 0.6) / 0.4) * 14 : 0;
        a = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
      }
      const y = this.iv[s * 4 + 3] + dy;
      ic.setVisible(true).setY(y).setScale(base * sc).setAlpha(a);
      ha.setVisible(true).setY(y).setScale((base * sc * ic.frame.width * 1.7) / (32 * TR)).setAlpha(a * 0.75).setRotation(ha.rotation + 0.002 * dt);
    }
  }

  /** The skill's icon pops above the caster's head with a soft glow in its archetype colour. */
  burstIcon(side: number, id: string, x: number, y: number, color: number, life: number, size = 40) {
    const key = `sk_${id}`;
    const ic = this.icons[side];
    if (!this.scene.textures.exists(key)) return;
    ic.setTexture(key).setPosition(x, y).setData('s', size / (ic.frame.width || 128));
    this.halos[side].setPosition(x, y).setTint(color).setBlendMode(Phaser.BlendModes.SCREEN);
    this.iv[side * 4] = this.now;
    this.iv[side * 4 + 1] = life;
    this.iv[side * 4 + 2] = x;
    this.iv[side * 4 + 3] = y;
  }

  /**
   * One effect. x, y = the fighter's chest; dir = +1 if the effect should lean right (caster on the left).
   * k = intensity (0.7 small hit … 1.7 huge hit). lm = life multiplier (fast forward), cm = count multiplier.
   */
  play(kind: FxKind, x: number, y: number, dir: number, k: number, lm: number, cm: number, col?: number) {
    if (this.still) return;
    const n = (base: number) => Math.max(1, Math.round(base * k * cm));
    const L = (ms: number) => ms * lm;
    // the skill's line colour on the hit itself (owner 2026-12-10: attacks change colour by skill); kept light so
    // the slash still reads as a bright cut
    const lt = col === undefined ? undefined : mix(col, 0xffffff, 0.35);
    switch (kind) {
      case 'slash': {
        if (col !== undefined) this.p('fx_glow', x, y, 0, 0, L(240), 0.8 * k, 1.8 * k, { tint: col, a: 0.6, add: true });
        this.p('fx_slash', x - dir * 6, y - 4, dir * 0.02, 0, L(260), 0.7 * k, 1.35 * k, { rot: dir > 0 ? Math.PI - 0.5 : -0.5, tint: lt });
        this.stars(x, y, n(4), k, L);
        break;
      }
      case 'multi': {
        if (col !== undefined) this.p('fx_glow', x, y, 0, 0, L(320), 0.8 * k, 2 * k, { tint: col, a: 0.55, add: true });
        for (let j = 0; j < 3; j++)
          this.p('fx_slash', x + rnd(-8, 8), y + (j - 1) * 14, dir * 0.02, 0, L(220), 0.6 * k, 1.1 * k, {
            rot: (dir > 0 ? Math.PI : 0) + (j - 1) * 0.5, delay: L(j * 90), tint: lt,
          });
        this.stars(x, y, n(5), k, L);
        break;
      }
      case 'impact': {
        this.p('fx_ring', x, y, 0, 0, L(340), 0.4, 2.2 * k, { tint: lt ?? 0xfff0b8, a: 0.95 });
        this.p('fx_glow', x, y, 0, 0, L(200), 0.6 * k, 1.2 * k, { tint: col ?? 0xffe6a8, a: 0.45 });
        this.stars(x, y, n(7), k * 1.15, L);
        break;
      }
      case 'flame': {
        const m = n(7);
        for (let j = 0; j < m; j++)
          this.p('fx_flame', x + rnd(-22, 22), y + rnd(0, 34), rnd(-0.005, 0.005), rnd(-0.07, -0.04), L(rnd(520, 760)), rnd(1.1, 1.6) * k, 0.3, {
            delay: L(rnd(0, 220)), sway: 2.5,
          });
        this.p('fx_glow', x, y + 14, 0, 0, L(500), 1.6, 2.4 * k, { tint: 0xff9a4a, a: 0.55 });
        break;
      }
      case 'ice': {
        const m = n(6);
        for (let j = 0; j < m; j++) {
          const a = (j / m) * TAU + rnd(-0.2, 0.2);
          const v = rnd(0.07, 0.12);
          this.p('fx_ice', x + Math.cos(a) * 8, y + Math.sin(a) * 8, Math.cos(a) * v, Math.sin(a) * v, L(420), 1.4 * k, 0.8, { rot: a + Math.PI / 2 });
        }
        this.p('fx_ring', x, y, 0, 0, L(360), 0.5, 2 * k, { tint: 0x9fe6ff });
        this.flakes(x, y, n(3), L);
        break;
      }
      case 'snow': {
        this.flakes(x, y, n(7), L);
        this.p('fx_glow', x, y, 0, 0, L(600), 1.8, 2.6, { tint: 0xa8dcff, a: 0.5 });
        break;
      }
      case 'bubble': {
        this.p('fx_bubble', x, y + 6, 0, 0, L(820), 1.3, 1.6, { a: 0.95 });
        for (let j = 0; j < 4; j++) {
          const a = rnd(0, TAU);
          this.p('fx_spark', x + Math.cos(a) * 40, y + 6 + Math.sin(a) * 40, 0, 0, L(420), 0.4, 1.1, { delay: L(rnd(80, 420)), tint: 0xd8f0ff });
        }
        break;
      }
      case 'heart': {
        const m = n(4);
        for (let j = 0; j < m; j++)
          this.p('fx_heart', x + rnd(-24, 24), y + rnd(-6, 18), 0, rnd(-0.055, -0.035), L(rnd(800, 1000)), 0.7, 1.3, {
            delay: L(rnd(0, 320)), sway: 4,
          });
        break;
      }
      case 'power': {
        const m = n(4);
        for (let j = 0; j < m; j++)
          this.p('fx_arrow', x + rnd(-26, 26), y + rnd(10, 40), 0, rnd(-0.09, -0.06), L(rnd(560, 700)), 1.1, 0.8, { delay: L(rnd(0, 260)) });
        this.p('fx_glow', x, y + 10, 0, 0, L(520), 1.8, 2.8, { tint: 0xffd56b, a: 0.55 });
        break;
      }
      case 'spike': {
        const m = 8;
        for (let j = 0; j < m; j++) {
          const a = (j / m) * TAU;
          this.p('fx_spike', x + Math.cos(a) * 30, y + 8 + Math.sin(a) * 36, Math.cos(a) * 0.04, Math.sin(a) * 0.04, L(380), 0.3, 1.25 * Math.min(k, 1.3), {
            rot: a + Math.PI / 2, delay: L(j * 18),
          });
        }
        break;
      }
      case 'gear': {
        this.p('fx_gear', x - dir * 28, y - 34, 0, -0.01, L(760), 0.6, 1.25, { vr: 0.012 * dir });
        this.p('fx_gear', x - dir * 10, y - 46, 0, -0.01, L(760), 0.4, 0.8, { vr: -0.018 * dir, delay: L(60) });
        break;
      }
      case 'speed': {
        const m = n(5);
        for (let j = 0; j < m; j++)
          this.p('fx_line', x - dir * rnd(30, 50), y + rnd(-34, 34), -dir * 0.18, 0, L(rnd(220, 300)), 1, 1.1, {
            rot: dir > 0 ? Math.PI : 0, delay: L(rnd(0, 150)), a: 0.9, tint: 0xfff6e0,
          });
        break;
      }
      case 'moon': {
        this.p('fx_moon', x - dir * 30, y - 40, 0, -0.02, L(800), 0.6, 1.5, { vr: 0.002 });
        const m = n(5);
        for (let j = 0; j < m; j++)
          this.p('fx_spark', x + rnd(-36, 36), y + rnd(-44, 30), 0, -0.01, L(rnd(380, 520)), 0.3, 1.1, { delay: L(rnd(0, 360)), tint: 0xfff1b8 });
        break;
      }
      case 'dispel': {
        this.p('fx_ring', x, y, 0, 0, L(380), 0.4, 2.1, { tint: 0xc9a0ff });
        const m = n(7);
        for (let j = 0; j < m; j++) {
          const a = rnd(0, TAU);
          const v = rnd(0.05, 0.1);
          this.p('fx_spark', x, y, Math.cos(a) * v, Math.sin(a) * v, L(460), 1.1, 0.3, { tint: 0xd9b8ff });
        }
        break;
      }
      case 'time': {
        this.p('fx_gear', x, y - 8, 0, 0, L(700), 1, 2, { vr: -0.02, tint: 0xd2bcff, a: 0.85 });
        this.p('fx_ring', x, y - 8, 0, 0, L(420), 2, 0.6, { tint: 0xb8a0ff });
        break;
      }
    }
  }

  /** Small flame puff for a burn tick, spikes for a thorns hit. */
  tick(kind: 'burn' | 'thorns', x: number, y: number, lm: number) {
    if (this.still) return;
    if (kind === 'burn')
      for (let j = 0; j < 2; j++)
        this.p('fx_flame', x + rnd(-16, 16), y + rnd(4, 26), 0, -0.05, 480 * lm, 1, 0.3, { sway: 2, delay: j * 80 * lm });
    else
      for (let j = 0; j < 4; j++) {
        const a = -Math.PI / 2 + (j - 1.5) * 0.5;
        this.p('fx_spike', x + Math.cos(a) * 20, y + Math.sin(a) * 20, Math.cos(a) * 0.05, Math.sin(a) * 0.05, 300 * lm, 0.4, 1, { rot: a + Math.PI / 2 });
      }
  }

  /**
   * A glowing shot from the caster to the target: an archetype-coloured orb with a white core flies in a small arc
   * for `ms`, leaving a trail of sparks. delay = when it leaves (ms from now).
   */
  projectile(x0: number, y0: number, x1: number, y1: number, ms: number, color: number, k: number, delay: number) {
    if (this.still || ms <= 0) return;
    const g = -0.00055; // units/ms² pulled upward-negative: a soft lob
    const vx = (x1 - x0) / ms;
    const vy = (y1 - y0) / ms - 0.5 * -g * ms; // so that y(ms) = y1 with gravity +(-g)
    const o = { delay, g: -g, add: true, tint: color, a: 0.95, solid: true };
    this.p('fx_glow', x0, y0, vx, vy, ms, 0.9 * k, 1.1 * k, o);
    this.p('fx_orb', x0, y0, vx, vy, ms, 1.1 * k, 1.2 * k, { delay, g: -g, solid: true });
    this.p('fx_star', x0, y0, vx, vy, ms, 0.7 * k, 0.9 * k, { delay, g: -g, vr: 0.02, solid: true });
    const n = 5;
    for (let j = 1; j <= n; j++) {
      const t = (j / (n + 1)) * ms;
      const x = x0 + vx * t;
      const y = y0 + vy * t + 0.5 * -g * t * t;
      this.p('fx_spark', x, y, 0, 0.01, 260, 0.9 * k, 0.2, { delay: delay + t, tint: color, add: true });
    }
  }

  /** Ice breaking off a fighter when a freeze ends: shards fly out and fall, a cold ring, a few flakes. */
  shatter(x: number, y: number) {
    if (this.still) return;
    const m = 9;
    for (let j = 0; j < m; j++) {
      const a = -Math.PI * 0.95 + (j / (m - 1)) * Math.PI * 0.9 + rnd(-0.15, 0.15);
      const v = rnd(0.09, 0.17);
      this.p('fx_ice', x + rnd(-20, 20), y + rnd(-26, 20), Math.cos(a) * v, Math.sin(a) * v, rnd(480, 640), rnd(1.1, 1.7), 0.7, {
        g: 0.0005, rot: rnd(0, TAU), vr: rnd(-0.02, 0.02),
      });
    }
    this.p('fx_ring', x, y, 0, 0, 360, 1.2, 3.2, { tint: 0xbfeaff });
    this.p('fx_glow', x, y, 0, 0, 260, 2, 3, { tint: 0xd8f4ff, a: 0.7, add: true });
    this.flakes(x, y + 30, 3, (ms) => ms * 0.7);
  }

  /** One frost flake drifting off a frozen fighter. */
  frost(x: number, y: number) {
    if (this.still) return;
    this.p('fx_flake', x + rnd(-34, 34), y + rnd(-40, 30), rnd(-0.01, 0.01), rnd(0.008, 0.02), rnd(700, 900), rnd(0.5, 0.8), 0.3, {
      vr: rnd(-0.004, 0.004), sway: 3,
    });
    if (Math.random() < 0.5) this.p('fx_spark', x + rnd(-36, 36), y + rnd(-44, 36), 0, 0, 380, 0.3, 0.9, { tint: 0xd8f4ff });
  }

  /** Small flame + rising ember on a burning fighter. */
  ember(x: number, y: number) {
    if (this.still) return;
    this.p('fx_flame', x + rnd(-26, 26), y + rnd(10, 36), 0, rnd(-0.06, -0.035), rnd(420, 560), rnd(0.7, 1.05), 0.25, { sway: 2 });
    this.p('fx_spark', x + rnd(-24, 24), y + rnd(0, 30), rnd(-0.01, 0.01), rnd(-0.08, -0.05), rnd(500, 700), 0.45, 0.15, {
      tint: 0xff9a4a, add: true, sway: 3,
    });
  }

  /** Cyan speed lines streaming behind a hasted fighter. */
  haste(x: number, y: number, dir: number) {
    if (this.still) return;
    for (let j = 0; j < 3; j++)
      this.p('fx_line', x - dir * rnd(26, 46), y + rnd(-40, 30), -dir * 0.22, 0, rnd(200, 260), 1.1, 1.2, {
        rot: dir > 0 ? Math.PI : 0, delay: j * 50, a: 0.95, tint: 0x7ff0ff, add: true,
      });
  }

  /** A shield bubble pops: blue ring and sparkles flying out. */
  pop(x: number, y: number) {
    if (this.still) return;
    this.p('fx_ring', x, y, 0, 0, 300, 2.6, 4.2, { tint: 0xbfe2ff });
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * TAU;
      const v = rnd(0.1, 0.16);
      this.p('fx_spark', x + Math.cos(a) * 46, y + Math.sin(a) * 50, Math.cos(a) * v, Math.sin(a) * v, 360, 0.8, 0.2, { tint: 0xd8f0ff });
    }
  }

  /** Spinning gold starburst behind a big damage number. */
  starburst(x: number, y: number, k: number) {
    if (this.still) return;
    this.p('fx_burst', x, y, 0, -0.03, 520, 0.6 * k, 1.5 * k, { vr: 0.004, a: 0.95 });
    this.p('fx_glow', x, y, 0, -0.03, 380, 1.5 * k, 2.6 * k, { tint: 0xffd56b, a: 0.6, add: true });
  }

  /** Soft green glow + sparkles for a heal. */
  heal(x: number, y: number) {
    if (this.still) return;
    this.p('fx_glow', x, y + 6, 0, 0, 520, 2.2, 3.4, { tint: 0x7dffa0, a: 0.55, add: true });
    for (let j = 0; j < 5; j++)
      this.p('fx_spark', x + rnd(-30, 30), y + rnd(-30, 40), 0, -0.03, rnd(420, 560), 0.4, 1, { delay: rnd(0, 200), tint: 0xb8ffc8 });
  }

  /** A sharp white impact flash at the point of contact (scaled by hit size). */
  hitFlash(x: number, y: number, k: number) {
    if (this.still) return;
    this.p('fx_glow', x, y, 0, 0, 140, 1.2 * k, 2.4 * k, { a: 0.9, add: true });
    this.p('fx_spark', x, y, 0, 0, 160, 1.4 * k, 2.6 * k, { rot: rnd(0, TAU) });
  }

  /** at most one particle burst per fighter every `gap` ms (fast forward), so 4× doesn't flood the pool */
  allow(side: number, gap: number) {
    const now = this.scene.time.now;
    if (now - this.lastBurst[side] < gap) return false;
    this.lastBurst[side] = now;
    return true;
  }

  private stars(x: number, y: number, m: number, k: number, L: (ms: number) => number) {
    for (let j = 0; j < m; j++) {
      const a = rnd(0, TAU);
      const v = rnd(0.06, 0.13);
      this.p('fx_star', x + Math.cos(a) * 6, y + Math.sin(a) * 6, Math.cos(a) * v, Math.sin(a) * v - 0.03, L(rnd(380, 480)), rnd(0.8, 1.1) * Math.min(k, 1.4), 0.3, {
        g: 0.00022, vr: rnd(-0.012, 0.012),
      });
    }
  }

  /**
   * A hero's own ultimate effect (owner 2026-12-10: each ultimate has its own look). 'charge' plays on the caster
   * while the cut-in shows (over `ms`), 'land' on the foe at the release. x, y = caster chest; fx = foe x; dir = +1
   * if the foe is to the right. col = the hero's line colour.
   */
  ult(hero: string, phase: 'charge' | 'land', x: number, y: number, fx: number, dir: number, col: number, ms: number) {
    if (this.still) return;
    // an ultimate is bigger than any skill: every particle of it is drawn U times its skill size
    const U = phase === 'land' ? 1.6 : 1.3;
    // the landing is timed for ULT_LAND ms; at 4x the release is shorter and the replay does not wait, so every
    // particle is retimed to fit inside `ms` (delay + life ≤ ms; one that would start after it is dropped) and
    // nothing spills over the next events (the charge already runs on `ms`)
    const T = phase === 'land' ? Math.min(1, ms / ULT_LAND) : 1;
    const P = (key: string, px: number, py: number, vx: number, vy: number, life: number, s0: number, s1: number, o: Parameters<FxLayer['p']>[8] = NO) => {
      if (T >= 1) return this.p(key, px, py, vx, vy, life, s0 * U, s1 * U, o);
      const d = (o.delay ?? 0) * T;
      if (d >= ms - 40) return;
      const l = Math.min(life * T, ms - d);
      this.p(key, px, py, (vx * life) / l, (vy * life) / l, l, s0 * U, s1 * U, { ...o, delay: d });
    };
    const top = y - 120;
    const ring = (cx: number, cy: number, s1: number, tint: number, life = 420, delay = 0) =>
      P('fx_ring', cx, cy, 0, 0, life, 0.5, s1, { tint, a: 0.95, delay });
    const glow = (cx: number, cy: number, s1: number, tint: number, life = 500, delay = 0) =>
      P('fx_glow', cx, cy, 0, 0, life, s1 * 0.4, s1, { tint, a: 0.7, add: true, delay });
    if (phase === 'charge') {
      switch (hero) {
        case 'assassin': // a dark moon rises behind the caster, shadows gather
          P('fx_moon', x - dir * 10, y - 60, 0, -0.01, ms, 1.2, 3.4, { tint: 0x7a4d9e, a: 0.9, solid: true });
          for (let j = 0; j < 8; j++) {
            const a = rnd(0, TAU);
            P('fx_spark', x + Math.cos(a) * 70, y + Math.sin(a) * 60, -Math.cos(a) * 0.08, -Math.sin(a) * 0.07, ms * 0.7, 1.2, 0.3, { tint: 0x9b6bd1, delay: rnd(0, ms * 0.3) });
          }
          break;
        case 'duelist': // the blade traces a ring of petals around the caster
          for (let j = 0; j < 10; j++) {
            const a = (j / 10) * TAU;
            P('fx_spark', x + Math.cos(a) * 54, y + Math.sin(a) * 46, -Math.sin(a) * 0.05, Math.cos(a) * 0.04, ms * 0.8, 0.8, 1.3, { tint: 0x9effc0, delay: j * (ms / 20), vr: 0.01, add: true });
          }
          break;
        case 'knight': // a shield dome forms
          P('fx_bubble', x, y + 4, 0, 0, ms, 1.2, 2.6, { a: 0.9, solid: true, tint: 0xcfe4ff });
          P('fx_moon', x, y - 90, 0, 0, ms, 0.4, 2.2, { solid: true });
          break;
        case 'berserker': // a red-pink aura of rising arrows: refusing to fall
          for (let j = 0; j < 9; j++)
            P('fx_arrow', x + rnd(-40, 40), y + rnd(20, 50), 0, rnd(-0.12, -0.08), ms * 0.6, 1.2, 0.8, { tint: 0xff7aa8, delay: rnd(0, ms * 0.5) });
          glow(x, y + 10, 4, 0xff5a8a, ms);
          break;
        case 'pyro': // a sun swells above the caster
          P('fx_orb', x, top, 0, 0, ms, 0.6, 3.4, { tint: 0xffa040, solid: true });
          glow(x, top, 6, 0xff8a30, ms);
          for (let j = 0; j < 6; j++)
            P('fx_flame', x + rnd(-30, 30), y + rnd(10, 40), 0, -0.08, ms * 0.6, 1.4, 0.4, { delay: rnd(0, ms * 0.5), sway: 3 });
          break;
        case 'thornguard': // a thorn ring grows around the caster
          P('fx_thornring', x, y + 8, 0, 0, ms, 0.5, 1.3, { tint: 0xc49cff, solid: true, vr: 0.003 });
          break;
        case 'witch': // frost gathers into a crown of shards
          for (let j = 0; j < 8; j++) {
            const a = -Math.PI / 2 + (j - 3.5) * 0.32;
            P('fx_ice', x + Math.cos(a) * 60, y - 30 + Math.sin(a) * 50, 0, 0, ms, 0.4, 1.4, { rot: a + Math.PI / 2, delay: j * (ms / 24), solid: true });
          }
          this.flakes(x, y, 6, () => ms);
          break;
        case 'chrono': // a whirlwind spins up around the caster
          for (let j = 0; j < 4; j++)
            P('fx_swirl', x, y + 44 - j * 18, 0, 0, ms, 0.5 + j * 0.15, 0.9 + j * 0.2, { tint: 0xe4ffb8, a: 0.75, delay: j * 60 });
          break;
        case 'luckycat': // the paw beckons: coins spin up around the cat
          for (let j = 0; j < 8; j++) {
            const a = (j / 8) * TAU;
            P('fx_coin', x + Math.cos(a) * 50, y + Math.sin(a) * 40, -Math.sin(a) * 0.06, Math.cos(a) * 0.05 - 0.02, ms * 0.8, 1.1, 1.4, { delay: j * (ms / 16), vr: 0.01 });
          }
          break;
        case 'sage': // a great clock turns behind the turtle, slower and slower
          P('fx_gear', x, y - 86, 0, 0, ms, 0.8, 2, { tint: 0xe0dcff, a: 0.85, vr: -0.004, solid: true });
          ring(x, y + 6, 3.4, 0xb4b8ff, ms);
          break;
      }
      return;
    }
    // ---- land: on the foe
    const fy = y;
    switch (hero) {
      case 'assassin': // the shadow strikes: a giant X and a flurry of dark cuts
        for (const r of [Math.PI / 4, -Math.PI / 4])
          P('fx_slash', fx, fy, 0, 0, 380, 1.4, 3.4, { rot: r, tint: 0xd8a8ff, solid: true });
        for (let j = 0; j < 6; j++)
          P('fx_slash', fx + rnd(-20, 20), fy + rnd(-30, 30), 0, 0, 200, 0.8, 1.6, { rot: rnd(0, TAU), tint: 0xff9ac0, delay: 120 + j * 45 });
        glow(fx, fy, 5, 0x6a3d9a);
        break;
      case 'duelist': // a dance of thrusts from every side
        for (let j = 0; j < 9; j++) {
          const a = (j / 9) * TAU;
          P('fx_slash', fx + Math.cos(a) * 14, fy + Math.sin(a) * 12, 0, 0, 240, 0.8, 1.6, { rot: a, tint: 0xc8ffd8, delay: j * 55 });
          P('fx_spark', fx + rnd(-34, 34), fy + rnd(-34, 24), rnd(-0.05, 0.05), rnd(-0.06, -0.02), 700, 1, 0.3, { tint: 0x9effc0, add: true, delay: 200 + j * 30, sway: 3 });
        }
        break;
      case 'knight': // the fortress slams down: a shockwave of shields and falling stars
        glow(fx, fy, 4, 0x9ccbff, 600);
        ring(fx, fy, 4, 0x9ccbff, 620);
        ring(fx, fy, 3, 0xffffff, 520, 80);
        P('fx_burst', fx, fy, 0, 0, 520, 0.6, 1.6, { tint: 0xd8ecff, vr: 0.004, a: 0.85 });
        for (let j = 0; j < 8; j++)
          P('fx_star', fx + rnd(-50, 50), fy - 100 - rnd(0, 40), 0, rnd(0.25, 0.35), 380, 1.4, 1, { delay: j * 35, vr: 0.02 });
        break;
      case 'berserker': // a roar: a pink shockwave and hearts sucked back into the berserker
        ring(x, y, 5.5, 0xff7aa8, 480);
        for (let j = 0; j < 8; j++) {
          const sx = fx + rnd(-30, 30);
          const sy = fy + rnd(-30, 30);
          P('fx_heart', sx, sy, (x - sx) / 500, (y - sy) / 500, 500, 1, 0.6, { delay: j * 40 });
        }
        P('fx_burst', x, y, 0, 0, 500, 1, 3, { tint: 0xff9ab8, vr: 0.004, a: 0.9 });
        break;
      case 'pyro': { // the sun falls on the foe: impact, a pillar of fire
        P('fx_orb', x, top, (fx - x) / 220, (fy - top) / 220, 220, 3.4, 2.4, { tint: 0xffa040, solid: true });
        for (let j = 0; j < 14; j++)
          P('fx_flame', fx + rnd(-30, 30), fy + rnd(0, 40), rnd(-0.01, 0.01), rnd(-0.16, -0.08), rnd(600, 900), rnd(1.6, 2.4), 0.4, { delay: 200 + rnd(0, 250), sway: 3 });
        glow(fx, fy, 7, 0xff7a30, 700, 200);
        ring(fx, fy, 5, 0xffc070, 420, 200);
        break;
      }
      case 'thornguard': // a line of poison thorns bursts from the ground up to the foe
        for (let j = 0; j < 7; j++) {
          const sx = x + ((fx - x) * (j + 1)) / 7;
          P('fx_spike', sx, fy + 40, 0, -0.02, 420, 0.4, 1.8 + j * 0.1, { rot: 0, tint: 0xc49cff, delay: j * 45 });
        }
        P('fx_thornring', fx, fy + 8, 0, 0, 600, 0.8, 1.5, { tint: 0xa77cf0, vr: -0.004, delay: 300 });
        break;
      case 'witch': // an ice age: shards rain on the foe, a freezing burst
        for (let j = 0; j < 10; j++)
          P('fx_ice', fx + rnd(-50, 50), fy - 140 - rnd(0, 40), 0, rnd(0.4, 0.5), 320, 1.6, 1.4, { rot: Math.PI, delay: j * 30 });
        ring(fx, fy, 5, 0x9df0ff, 480, 260);
        glow(fx, fy, 6, 0xbff4ff, 600, 260);
        if (T >= 1) this.flakes(fx, fy, 8, (v) => v); // slow drifting flakes: skipped in a quick release
        break;
      case 'chrono': // a storm: a whirlwind travels to the foe and lifts it
        for (let j = 0; j < 4; j++) {
          P('fx_swirl', x, fy + 44 - j * 18, (fx - x) / 300, 0, 300, 0.9 + j * 0.2, 1.1 + j * 0.2, { tint: 0xe4ffb8, a: 0.85 });
          P('fx_swirl', fx, fy + 44 - j * 18, 0, -0.03, 520, 1.1 + j * 0.2, 1.4 + j * 0.25, { tint: 0xe4ffb8, a: 0.9, delay: 280 + j * 30 });
        }
        for (let j = 0; j < 8; j++)
          P('fx_line', fx + rnd(-40, 40), fy + rnd(-40, 40), 0, -0.2, 260, 1, 1.2, { rot: -Math.PI / 2, tint: 0xd8f5a2, add: true, delay: 300 + j * 30 });
        break;
      case 'luckycat': // a rain of coins on the foe and a golden starburst
        for (let j = 0; j < 16; j++)
          P('fx_coin', fx + rnd(-60, 60), fy - 120 - rnd(0, 60), rnd(-0.02, 0.02), rnd(0.3, 0.42), 420, 1.2, 1.2, { delay: j * 28, vr: rnd(-0.03, 0.03) });
        P('fx_burst', fx, fy, 0, 0, 500, 0.6, 1.8, { vr: 0.004, a: 0.8, delay: 480 });
        glow(fx, fy, 4, 0xffd66b, 600, 480);
        break;
      case 'sage': // time stops: the clock closes on the foe, a frozen ring
        P('fx_gear', fx, fy - 86, 0, 0, 800, 2.2, 1.6, { tint: 0xe0dcff, a: 0.9, vr: 0.006 });
        glow(fx, fy, 5, 0xb4b8ff, 700);
        P('fx_ring', fx, fy, 0, 0, 520, 4.4, 1.4, { tint: 0xe0e0ff, a: 0.95 });
        P('fx_ring', fx, fy, 0, 0, 520, 3.4, 1, { tint: 0xb4b8ff, a: 0.95, delay: 120 });
        break;
      default:
        ring(fx, fy, 5, col, 480);
        glow(fx, fy, 6, col);
    }
  }

  private flakes(x: number, y: number, m: number, L: (ms: number) => number) {
    for (let j = 0; j < m; j++)
      this.p('fx_flake', x + rnd(-32, 32), y + rnd(-50, -10), 0, rnd(0.02, 0.04), L(rnd(800, 1050)), rnd(0.8, 1.2), 0.6, {
        vr: rnd(-0.004, 0.004), sway: 4, delay: L(rnd(0, 250)),
      });
  }
}
const NO = {};
