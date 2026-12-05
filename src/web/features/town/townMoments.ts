// Town moments (owner board "Town stages" + "Moments", 2026-12-01). Display only, transforms and opacity only, every
// object made once and reused (RIGS.md):
// - Upgrade (about 2.3 s, a tap skips it): the cost flies into the landmark, dust and hammer taps while it squashes,
//   the new look is revealed with a glow, a big "Lv15! output ×2" tag rises, the heroes working there jump.
// - Collect: resource icons fly from the landmark to its pill in the resource bar, which bumps when they land.
// Low tier: no dust and fewer icons. Reduced motion: no flight, no hammer, no squash: the look swaps and the tag shows.
import Phaser from 'phaser';
import { fightSfx, sfx } from '../../art/audio';
import { bakedScale } from '../../art/rig';
import { L } from '../../../shared/i18n';
import { TOWN_TEX as T } from './townIsoArt';
import { DEPTH, type TownLife } from './townLife';
import type { Pt } from './townIso';
import { LOOK_COLOR, lookOriginY, type Look } from './townLooks';

const FONT = 'Kanit, sans-serif';
const FLYERS = 10;
export const RES_KEY = { wood: 'resWood', ore: 'resOre', crystal: 'resCrystal' } as const;
type ResId = keyof typeof RES_KEY;

export interface UpgradeInfo {
  img: Phaser.GameObjects.Image;
  fromLv: number;
  toLv: number;
  /** the look before and after, and the texture key of the new look (already loaded) */
  from: Look;
  to: Look;
  key: string;
  /** on-map width of the sprite (the scene's WIDTH table) */
  width: number;
  /** what the level cost, for the icons that fly in */
  cost: Partial<Record<ResId, number>>;
  /** the ×2 milestone of the incremental layer */
  doubled: boolean;
  /** heroes cheer (TownLife.cheer) */
  id: string;
  /** the landmark's look key now: a newer look (a repair during the moment) wins over this moment's `key` (Codex review) */
  keyNow: () => string | null;
}

export class TownMoments {
  private flyers: Phaser.GameObjects.Image[] = [];
  /** the flight tween of each pooled icon (it tweens a progress object, so killTweensOf(img) would not find it) */
  private flights: (Phaser.Tweens.Tween | null)[] = [];
  private nextFlyer = 0;
  private hammer: Phaser.GameObjects.Image;
  private knock: Phaser.GameObjects.Text;
  private glow: Phaser.GameObjects.Image;
  /** how much larger than designed the moment's words are drawn (the town sets it from the map's zoom and Large text) */
  textK = 1;
  private tagBg: Phaser.GameObjects.Graphics;
  private tagBig: Phaser.GameObjects.Text;
  private tagSmall: Phaser.GameObjects.Text;
  private tag: Phaser.GameObjects.Container;
  /** the moment playing: its timers and the steps a skip still has to do */
  private run: { timers: Phaser.Time.TimerEvent[]; finish: (() => void)[]; info: UpgradeInfo } | null = null;
  private queue: UpgradeInfo[] = [];

  constructor(
    private scene: Phaser.Scene,
    private life: TownLife,
    /** world point of a resource's pill in the HTML bar (null: no bar on screen) */
    private barAt: (r: ResId) => Pt | null,
    /** the pill landed on: bump it */
    private bump: (r: ResId) => void,
  ) {
    for (let i = 0; i < FLYERS; i++) this.flyers.push(scene.add.image(0, 0, RES_KEY.wood).setVisible(false).setDepth(DEPTH.pop + 5));
    this.hammer = scene.add.image(0, 0, T.hammer).setOrigin(0.25, 0.8).setVisible(false).setDepth(DEPTH.pop + 4);
    this.knock = scene.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '12px', color: '#fff4e4', fontStyle: 'bold', stroke: '#3a2b48', strokeThickness: 4 })
      .setOrigin(0.5)
      .setVisible(false)
      .setDepth(DEPTH.pop + 6);
    this.glow = scene.add.image(0, 0, T.glow).setBlendMode(Phaser.BlendModes.ADD).setVisible(false).setDepth(DEPTH.pop - 1);
    this.tagBg = scene.add.graphics();
    this.tagBig = scene.add.text(0, -9, '', { fontFamily: 'Mitr, Kanit, sans-serif', fontSize: '20px', color: '#ffd572', fontStyle: 'bold', stroke: '#150e27', strokeThickness: 5 }).setOrigin(0.5);
    this.tagSmall = scene.add.text(0, 11, '', { fontFamily: FONT, fontSize: '11px', color: '#fff4e4', fontStyle: 'bold', stroke: '#150e27', strokeThickness: 4 }).setOrigin(0.5);
    this.tag = scene.add.container(0, 0, [this.tagBg, this.tagBig, this.tagSmall]).setVisible(false).setDepth(DEPTH.pop + 10);
    // a tap anywhere on the map skips the upgrade moment
    scene.input.on('pointerdown', () => this.skip());
  }

  get playing() {
    return !!this.run;
  }

  private get still() {
    return this.life.still;
  }
  private get low() {
    return this.life.tier === 'low';
  }

  /** a pooled icon flying from a to b (a quadratic arc), then `done` */
  private fly(res: ResId, a: Pt, b: Pt, delay: number, ms: number, size: number, done?: () => void) {
    const i = this.nextFlyer;
    const img = this.flyers[i];
    this.nextFlyer = (i + 1) % this.flyers.length;
    // the pool wrapped while this icon still flies (Codex review): stop that flight first, or both move it
    this.flights[i]?.stop();
    const s = bakedScale(this.scene, RES_KEY[res], size);
    img.setTexture(RES_KEY[res]).setPosition(a[0], a[1]).setScale(s).setAlpha(0).setVisible(true);
    const lift = Math.min(a[1], b[1]) - 40;
    const p = { t: 0 };
    return (this.flights[i] = this.scene.tweens.add({
      targets: p,
      t: 1,
      delay,
      duration: ms,
      ease: 'Sine.easeIn',
      onStart: () => img.setAlpha(1),
      onUpdate: () => {
        const t = p.t;
        const u = 1 - t;
        img.setPosition(u * u * a[0] + 2 * u * t * ((a[0] + b[0]) / 2) + t * t * b[0], u * u * a[1] + 2 * u * t * lift + t * t * b[1]);
        img.setScale(s * (1 - 0.35 * t));
      },
      onComplete: () => {
        img.setVisible(false);
        this.flights[i] = null;
        done?.();
      },
    }));
  }

  /** Collect: icons fly from the landmark's bubble to the bar; the pill bumps when the first lands. */
  collected(res: ResId, n: number, from: Pt) {
    const to = this.barAt(res);
    if (!to || this.still) {
      this.bump(res);
      return;
    }
    const count = Math.min(this.low ? 3 : 6, 2 + Math.floor(n / 6));
    for (let i = 0; i < count; i++) {
      const a: Pt = [from[0] + (i % 3) * 8 - 8, from[1] - (i % 2) * 6];
      this.fly(res, a, to, 220 + i * 70, 520, 14, i === 0 ? () => this.bump(res) : undefined);
    }
  }

  /** Play the upgrade moment (queued if one is playing). */
  upgrade(u: UpgradeInfo) {
    if (this.run) {
      this.queue.push(u);
      return;
    }
    const { img } = u;
    const x = img.x;
    const top = img.y - img.displayHeight * 0.86;
    const mid = img.y - img.displayHeight * 0.45;
    const timers: Phaser.Time.TimerEvent[] = [];
    const finish: (() => void)[] = [];
    this.run = { timers, finish, info: u };
    const at = (ms: number, fn: () => void) => timers.push(this.scene.time.delayedCall(ms, fn));
    const motion = !this.still;
    const baseScale = () => u.width / img.width;

    // 1. the cost flies in (from the bar, or from above the landmark)
    if (motion) {
      const res = (Object.keys(u.cost) as ResId[]).filter((r) => RES_KEY[r] && (u.cost[r] ?? 0) > 0);
      res.forEach((r, ri) => {
        const from = this.barAt(r) ?? [x + (ri - 0.5) * 60, 10];
        const n = this.low ? 1 : 3;
        for (let i = 0; i < n; i++) this.fly(r, [from[0] + i * 6, from[1]], [x + (i - 1) * 10, mid], ri * 90 + i * 80, 420, 13, i === 0 ? () => fightSfx('pop', { pitch: 2 + ri, vol: 0.6 }) : undefined);
      });
    }

    // 2. dust, hammer taps, the building squashes
    const reveal = () => {
      // 3. the new look with a glow and sparkles
      this.scene.tweens.killTweensOf(img);
      const now = u.keyNow();
      const key = now && this.scene.textures.exists(now) ? now : u.key;
      if (img.texture.key !== key) img.setTexture(key).setOrigin(0.5, lookOriginY(img.height));
      img.setScale(baseScale()).setAngle(0);
      this.hammer.setVisible(false);
      this.knock.setVisible(false);
    };
    if (motion) {
      at(450, () => {
        this.life.dust(x, img.y - 4, 7);
        this.hammer.setPosition(x + img.displayWidth * 0.32, top + img.displayHeight * 0.3).setScale(bakedScale(this.scene, T.hammer, 18)).setAngle(-30).setVisible(true);
        this.scene.tweens.add({ targets: this.hammer, angle: 25, duration: 140, yoyo: true, repeat: 2, ease: 'Quad.easeIn' });
        const s = baseScale();
        this.scene.tweens.add({ targets: img, scaleY: s * 0.94, scaleX: s * 1.03, duration: 140, yoyo: true, repeat: 2, ease: 'Quad.easeOut' });
        this.knock.setText(L('ก๊อก ก๊อก', 'tap tap')).setPosition(x, top - 2).setAlpha(1).setScale(this.textK).setVisible(true);
        for (let i = 0; i < 3; i++) at(450 + 140 + i * 280, () => fightSfx('thump', { pitch: i, vol: 0.5 }));
      });
      at(900, () => this.life.dust(x, img.y - 4, 6));
    }
    finish.push(reveal);
    at(motion ? 1300 : 0, () => {
      reveal();
      finish.splice(finish.indexOf(reveal), 1);
      if (motion) {
        const gs = bakedScale(this.scene, T.glow, 48);
        this.glow.setPosition(x, mid).setScale(gs * 1.6).setAlpha(0.95).setVisible(true);
        this.scene.tweens.add({ targets: this.glow, scale: gs * 3.4, alpha: 0, duration: 700, ease: 'Quad.easeOut', onComplete: () => this.glow.setVisible(false) });
        const s = baseScale();
        img.setScale(s * 1.12);
        this.scene.tweens.add({ targets: img, scale: s, duration: 380, ease: 'Back.easeOut' });
        this.life.sparkle(x, mid, this.low ? 4 : 10);
      }
      sfx(u.doubled || u.from !== u.to ? 'unlock' : 'buy');
      this.life.cheer(u.id);
      this.showTag(u, x, top);
    });
    const end = () => {
      this.tag.setVisible(false);
      this.glow.setVisible(false);
      this.run = null;
      const next = this.queue.shift();
      if (next) this.upgrade(next);
    };
    finish.push(end);
    at(motion ? 2500 : 1500, () => {
      this.scene.tweens.add({ targets: this.tag, alpha: 0, duration: 250, onComplete: end });
    });
  }

  private showTag(u: UpgradeInfo, x: number, top: number) {
    const repair = u.fromLv <= 0 && u.toLv >= 1;
    const big = repair ? L('ซ่อมเสร็จ!', 'Repaired!') : `Lv${u.toLv}!`;
    const small = repair
      ? L('ผลผลิตเต็มแรงแล้ว', 'full output again')
      : u.doubled
        ? L('ผลผลิต x2', 'output x2')
        : u.from !== u.to
          ? L('ร่างใหม่!', 'new look!')
          : '';
    const c = LOOK_COLOR[u.to];
    this.tagBig.setText(big).setColor(u.doubled || u.to === 'gold' ? '#ffd572' : u.to === 'moon' ? '#d9c2ff' : '#fff4e4');
    this.tagSmall.setText(small).setVisible(!!small);
    const w = Math.max(this.tagBig.width, this.tagSmall.width) + 22;
    const h = small ? 46 : 30;
    this.tagBg.clear().fillStyle(0x150e27, 0.82).fillRoundedRect(-w / 2, -21, w, h, 12).lineStyle(2, c.fill, 1).strokeRoundedRect(-w / 2, -21, w, h, 12);
    // the tag rises 10 after it lands: keep its top (−21, times its scale) on the map
    const k = this.textK;
    const y = Math.max(13 + 21 * k, top - 8);
    this.tag.setPosition(x, y).setAlpha(1).setScale(this.still ? k : 0.6 * k).setVisible(true);
    if (!this.still) this.scene.tweens.add({ targets: this.tag, scale: k, y: y - 10, duration: 360, ease: 'Back.easeOut' });
  }

  /** a tap: jump to the end of the moment playing (and any queued ones) */
  skip() {
    const r = this.run;
    if (!r) return;
    for (const t of r.timers) t.remove(false);
    this.scene.tweens.killTweensOf([r.info.img, this.hammer, this.tag, this.glow]);
    this.flights.forEach((t, i) => {
      t?.stop();
      this.flights[i] = null;
    });
    for (const f of this.flyers) f.setVisible(false);
    for (const fn of [...r.finish]) fn();
    // queued moments: straight to their end state
    while (this.run) this.skip();
  }
}
