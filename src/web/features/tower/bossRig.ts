// The Tower's monsters, each drawn by its own hand-animated rig: the 7 common ones (mobRig.ts) and the bosses (Big Mama Slime, Gate Golem, Lantern Wraith, Moon Hydra): the
// factory, their heights and their ultimates' cut-scene looks. The scene keeps an invisible anchor image for the monster
// (position, angle, alpha, tint, visibility); the rig follows it every frame and adds its own motion on top (rigKit.ts,
// docs/design/RIGS.md).
// Display only: nothing here touches the fight.
import type Phaser from 'phaser';
import type { BossRig, Pt, RigPose, UltCtx } from './rigKit';
import { SlimeBoss } from './slimeBoss';
import { GolemBoss } from './golemBoss';
import { WraithBoss } from './wraithBoss';
import { HydraBoss } from './hydraBoss';
import { MOB_H, makeMob } from './mobRig';

export type { BossRig, Pt, UltCtx } from './rigKit';

/** monsters drawn by their own rig, and their height (world units) */
export const RIG_H: Record<string, number> = { bigslime: 172, golem: 182, wraith: 168, hydra: 184, ...MOB_H };

/**
 * Big Mama Slime (JJ's slimeBoss.ts, drawn with Graphics every frame) behind the same interface. slimeBoss.ts itself is
 * left as it is; it could later be baked like the other bosses (docs/design/RIGS.md).
 */
class SlimeRig implements BossRig {
  private s: SlimeBoss;
  constructor(scene: Phaser.Scene, h: number, depth: number, portrait: boolean) {
    this.s = new SlimeBoss(scene, h, depth, portrait);
  }
  hide() { this.s.hide(); }
  enter() { this.s.dropIn(); }
  roar() { this.s.roar(); }
  hurt(big: boolean) { this.s.hurt(big); }
  attack(id: string, targets: Pt[]) { this.s.attack(id, targets); }
  windup(ms: number) { this.s.windup(ms); }
  dizzy(ms: number) { this.s.dizzy(ms); }
  recover() { this.s.recover(); }
  ult(_id: string, ctx: UltCtx, ms: number, onLand: () => void) { this.s.slam(ctx.teamX, ms, onLand); }
  die() { this.s.die(); }
  update(dt: number, pose: RigPose, lookX: number, staggered: boolean) { this.s.update(dt, pose, lookX, staggered); }
  setDepth(d: number) { this.s.setDepth(d); }
  destroy() { this.s.destroy(); }
  portraitFace() { this.s.portraitFace('roar'); }
}

/** h = display height; portrait = a cut-in copy (no shadow, pets or puddles); v = a common monster's look (mobLooks.ts) */
export function makeRig(id: string, scene: Phaser.Scene, h: number, depth: number, portrait = false, v = 0): BossRig | null {
  if (id === 'bigslime') return new SlimeRig(scene, h, depth, portrait);
  if (id === 'golem') return new GolemBoss(scene, h, depth, portrait);
  if (id === 'wraith') return new WraithBoss(scene, h, depth, portrait);
  if (id === 'hydra') return new HydraBoss(scene, h, depth, portrait);
  return makeMob(id, v, scene, h, depth, portrait);
}

/** an ultimate's cut-scene look: the band's colours, and what the scene adds in the room */
export interface CutLook {
  /** the room's dim colour, the band, its rim and streaks, the name text */
  dim: number;
  band: number;
  rim: number;
  text: string;
  /** in-room part: its length (ms at 1×) and when it lands (share of it) */
  ms: number;
  land: number;
  /** a shadow swells under the team while it is up (Body Slam), "!" over each hero */
  shadow?: boolean;
  /** shockwave rings on the floor where it lands, in this colour */
  rings?: number;
  /** the camera flash when it lands */
  flash: [number, number, number];
  /** how hard the camera shakes when it lands */
  shake: number;
}

export const CUT: Record<string, CutLook> = {
  bodyslam: { dim: 0x06140a, band: 0x0f2a18, rim: 0x8ff0a0, text: '#a6eaa0', ms: 1300, land: 0.8, shadow: true, rings: 0xa6eaa0, flash: [230, 255, 220], shake: 0.026 },
  quake: { dim: 0x140a04, band: 0x2a1a0e, rim: 0xffa64d, text: '#ffc98a', ms: 1500, land: 0.62, rings: 0xffa64d, flash: [255, 220, 170], shake: 0.03 },
  harden: { dim: 0x040a14, band: 0x0e1e2a, rim: 0x8fe0ff, text: '#bdeeff', ms: 1100, land: 0.7, flash: [200, 240, 255], shake: 0.01 },
  soullantern: { dim: 0x0a0414, band: 0x1e0e2a, rim: 0xffd36e, text: '#ffe3a3', ms: 1500, land: 0.72, flash: [255, 236, 180], shake: 0.012 },
  triplebite: { dim: 0x040814, band: 0x0e1630, rim: 0xc8d8ff, text: '#d8e4ff', ms: 1400, land: 0.8, flash: [220, 230, 255], shake: 0.022 },
  regrow: { dim: 0x040c14, band: 0x0e2230, rim: 0x8ff0c8, text: '#bff5e0', ms: 1300, land: 0.7, flash: [210, 255, 235], shake: 0.012 },
};
export const CUT_NONE: CutLook = { dim: 0x0b0820, band: 0x1b1236, rim: 0xffd56b, text: '#ffd56b', ms: 1000, land: 0.6, flash: [255, 255, 255], shake: 0.016 };
