import Phaser from 'phaser';
import { BUILDINGS } from './townData';
import { IMAGES } from '../../art/assets';
import { ZOOM } from '../../app/view';
import { capScene } from '../../app/perf';
import { onStagePlaced, stageScale } from '../../app/layout';
import { sceneFont } from '../../ui/sceneText';
import { isBigText, onBigText } from '../../ui/textSize';
import { L } from '../../../shared/i18n';
import type { FarmView } from '../../app/api';
import { reducedMotion } from '../fight/fx';
import { DECO, NEST, PROPS_AT, TH, TW, W, H, iso, LAYOUT } from './townIso';
import { TOWN_TEX, bakeTownArt } from './townIsoArt';
import { DEPTH, TownLife } from './townLife';
import { BAKE_RES, bakedScale } from '../../art/rig';
import * as F from '../../../sim/farm';
import { LOOK_COLOR, canUpgrade, doublings, lookKey, lookOf, lookOriginY, lookUrl, type Look, type Producer } from './townLooks';
import { TownMoments } from './townMoments';
import { initTownWorld } from './townWorld';

let resolveTown!: (s: TownScene) => void;
export const townReady = new Promise<TownScene>((r) => (resolveTown = r));

const FONT = 'Kanit, sans-serif';
/** on-map width per landmark sprite (world units) */
const WIDTH: Record<string, number> = { mine: 92, shrine: 86, lumber: 92, hall: 92, arena: 118, board: 88, tower: 38, market: 90, hatch: 108, wardrobe: 92 };
const PRODUCER: Record<string, 'wood' | 'ore' | 'crystal'> = { lumber: 'wood', mine: 'ore', shrine: 'crystal' };
const RES_KEY = { wood: 'resWood', ore: 'resOre', crystal: 'resCrystal' } as const;
const PRODUCERS: Producer[] = ['lumber', 'mine', 'shrine'];
/** a producer sprite waits this long for the farm (its look) before it shows the complete one (server down) */
/** texture pixels per world unit for the map's baked pills (the map's text goes up to 4 at its closest zoom) */
const PILL_RES = 4;
/** the two front-corner rooms' names stand a little towards the plaza: clear of the zoom buttons and the screen's
 * edge at the default view (world units) */
const LABEL_DX: Record<string, number> = { hatch: 20, wardrobe: -20 };
/**
 * The most the map's text grows (sceneText.ts): names up to LABEL_MAX world px, bubbles and tags up to TAG_GROW times
 * their design size. Zoomed all the way out, an upright phone shows the whole town about 350 px wide; this is what
 * fits between two landmarks there and still reads at 11 CSS px.
 */
const LABEL_MAX = 21;
const TAG_GROW = 2.05;
const LOOK_WAIT_MS = 2500;
/** the town runs at 30 fps while it is on screen: its motion is slow (perf.ts capScene) */
const TOWN_FPS = 30;

/**
 * A tap counts on the map only when it landed on the canvas itself: Phaser also hears pointer-ups over HTML laid on
 * top (a building window), and a click on its Upgrade button would otherwise tap the arena underneath.
 */
const onCanvas = (p: Phaser.Input.Pointer) => (p.event?.target as Element | null)?.tagName === 'CANVAS';

/**
 * Isometric town (2026-12-01): a diamond tile map (townIso.ts) with every landmark on its 3×3 plot, all on one screen.
 * Everything that stands up sorts by its feet (depth = y). Over each producer a bubble shows what is ready (tap =
 * collect); badges mark an egg to hatch or a hero to unlock; tapping the arena goes straight to battle. The life
 * layer (townLife.ts) walks the working heroes, townsfolk and critters and tints the night by the local clock.
 */
/** the places only the Guild's town has: the plaza, the clearing past the Lumber Yard, and the one behind the Shrine */
const GUILD_AT: Record<'guild' | 'training' | 'ritual', [number, number]> = { guild: [0, 0], training: [0, -7], ritual: [-3, -5.6] };

export class TownScene extends Phaser.Scene {
  onSelect?: (id: string) => void;
  /** the arena was tapped */
  onEnter?: (id: string) => void;
  /** a ready bubble over a producer was tapped */
  onCollect?: (id: string) => void;
  private images = new Map<string, Phaser.GameObjects.Image>();
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private subs = new Map<string, Phaser.GameObjects.Text>();
  private bubbles = new Map<string, { box: Phaser.GameObjects.Container; bg: Phaser.GameObjects.Image; icon: Phaser.GameObjects.Image; text: Phaser.GameObjects.Text; ready: number; workers: number }>();
  private badges = new Map<string, Phaser.GameObjects.Container>();
  private ring!: Phaser.GameObjects.Graphics;
  private nest!: Phaser.GameObjects.Image;
  /** the Hatchery's big egg */
  private egg!: Phaser.GameObjects.Image;
  private life!: TownLife;
  private moments!: TownMoments;
  /** per producer: the look on screen, its level tag and the "can upgrade" tag */
  private looks = new Map<Producer, { look: Look; key: string; lv: number }>();
  private lvTags = new Map<Producer, { box: Phaser.GameObjects.Container; bg: Phaser.GameObjects.Image; text: Phaser.GameObjects.Text; up: Phaser.GameObjects.Container; upText: Phaser.GameObjects.Text; upBg: Phaser.GameObjects.Image }>();
  private loading = new Map<string, Promise<void>>();
  private lastFarm: FarmView | null = null;
  private lastUnlock = false;
  /** what the map's text was last sized for (CSS px per world unit | Large text) and the badges' pulse */
  private textKey = '';
  private badgeTweens: Phaser.Tweens.Tween[] = [];

  constructor() {
    super({ key: 'town', active: true });
  }

  preload() {
    const img = IMAGES as unknown as Record<string, string>;
    for (const k of Object.values(TOWN_TEX.landmark)) this.load.image(k, img[k]);
    this.load.image(TOWN_TEX.nest, img.tdNest);
    this.load.image(TOWN_TEX.hatchEgg, img.tdHatchEgg);
    this.load.svg('tdGuild', img.tdGuild, { width: 400, height: 380 });
    this.load.image('tdRitual', img.monument);
    this.load.svg('tdTraining', img.tdTraining, { width: 400, height: 340 });
    for (const k of Object.values(RES_KEY)) this.load.image(k, img[k]);
    for (const id of new Set(PROPS_AT.map((p) => p.id))) this.load.image(`deco_${id}`, img[`deco${id[0].toUpperCase()}${id.slice(1)}`]);
    // real art for any other TOWN_TEX key goes here (load it under the same key and the painted one is skipped)
  }

  create() {
    const cam = this.cameras.main;
    cam.setOrigin(0, 0).setZoom(ZOOM).setBackgroundColor('#1b1433');
    bakeTownArt(this);
    this.add.image(0, 0, TOWN_TEX.ground).setOrigin(0, 0).setDisplaySize(W, H).setDepth(0);
    this.ring = this.add.graphics().setDepth(1);

    // decorations near roads and plots stand up and sort by their feet; the rest are painted into the ground
    const DECO_KEY = { tree: TOWN_TEX.tree, plant: TOWN_TEX.plant, rock: TOWN_TEX.rock } as const;
    for (const d of DECO) {
      if (d.baked) continue;
      const key = DECO_KEY[d.kind];
      this.add.image(d.x, d.y, key).setOrigin(0.5, 0.95).setScale(bakedScale(this, key, d.scale * (this.textures.getFrame(key).width / BAKE_RES))).setDepth(DEPTH.world + d.y);
    }

    // painted props between the landmarks: sorted by their feet like the other decorations
    for (const p of PROPS_AT) {
      const [x, y] = iso(p.at[0], p.at[1]);
      const key = `deco_${p.id}`;
      if (!this.textures.exists(key)) continue;
      const img = this.add.image(x, y + 6, key).setOrigin(0.5, 0.9).setDepth(DEPTH.world + y + 6);
      img.setScale(p.w / img.width);
      if (p.id === 'fountain') this.fountain = img;
    }
    this.makeGuild();

    for (const b of BUILDINGS) {
      const key = TOWN_TEX.landmark[b.id] ?? TOWN_TEX.landmark.hall;
      const [x, y] = iso(b.pos[0], b.pos[1]);
      // the sprite's round base sits on the plot; its feet (y + 12) set the depth
      const img = this.add.image(x, y + 12, key).setOrigin(0.5, 0.86).setDepth(DEPTH.world + y + 12);
      img.setScale((WIDTH[b.id] ?? 86) / img.width).setInteractive({ useHandCursor: true });
      if (!b.open) img.setAlpha(0.55);
      // a producer shows its look by level (townLooks.ts): hidden until the farm says which one (no flash of the
      // complete building before a new player's ruin)
      if (PRODUCERS.includes(b.id as Producer)) img.setAlpha(0);
      img.on('pointerover', () => img.setTint(0xfff1c8));
      img.on('pointerout', () => img.clearTint());
      img.on('pointerup', (p: Phaser.Input.Pointer) => onCanvas(p) && this.tapBuilding(b.id));
      const label = this.add
        .text(x + (LABEL_DX[b.id] ?? 0), y + 17, b.name, { fontFamily: FONT, fontSize: '11px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 4 })
        .setOrigin(0.5, 0)
        .setDepth(DEPTH.ui);
      // workers sit on the label's line ("Mine 1/2"), so nothing reaches into the row below
      const sub = this.add
        .text(x, y + 18, '', { fontFamily: FONT, fontSize: '9px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 3 })
        .setOrigin(0, 0)
        .setDepth(DEPTH.ui);
      this.images.set(b.id, img);
      this.labels.set(b.id, label);
      this.subs.set(b.id, sub);
      // the ready bubble sits on the roof, low enough that the top row never clips it
      if (PRODUCER[b.id]) this.makeBubble(b.id, x, Math.max(14, img.y - img.displayHeight * 0.62));
      if (PRODUCER[b.id]) this.makeLvTag(b.id as Producer, x - img.displayWidth * 0.5, Math.max(30, img.y - img.displayHeight * 0.5)); // the left shoulder, clear of the ready bubble on the roof
    }
    this.time.delayedCall(LOOK_WAIT_MS, () => {
      for (const p of PRODUCERS) if (!this.looks.has(p)) this.images.get(p)?.setAlpha(1);
    });
    const [nx, ny] = iso(NEST[0], NEST[1]);
    this.nest = this.add.image(nx, ny + 4, TOWN_TEX.nest).setOrigin(0.5, 0.7).setDepth(DEPTH.world + ny + 4).setInteractive({ useHandCursor: true });
    this.nest.setScale(30 / this.nest.width);
    this.nest.on('pointerup', (p: Phaser.Input.Pointer) => onCanvas(p) && this.tapBuilding('hatch'));
    this.makeRoomLife();
    const hall = this.images.get('hall')!;
    this.makeBadge('hall', hall.x + 30, hall.y - hall.displayHeight * 0.8, '↑', 0x8fdcb0);

    this.life = new TownLife(
      this,
      (id, fx, fy) => {
        const im = this.images.get(id);
        if (!im) return null;
        const b = im.getBounds();
        return [b.x + b.width * fx, b.y + b.height * fy];
      },
      onCanvas,
      reducedMotion(),
    );
    this.life.onHeroTap = (id) => this.onSelect?.(id);
    this.moments = new TownMoments(this, this.life, (r) => this.barAt(r), (r) => this.bumpPill(r));

    // 30 fps while the town is on screen (main.ts sleeps one scene and wakes the other; the cap follows)
    capScene(this, TOWN_FPS);
    this.refreshLabels();
    // the map's text follows the zoom and the Large text setting; a drag or pinch in flight is left alone
    onStagePlaced(() => this.syncText());
    onBigText(() => this.syncText());
    this.events.on(Phaser.Scenes.Events.WAKE, () => this.syncText());
    // for checks and the console: what the living town runs (counts, tier, night)
    (window as unknown as { __town?: () => unknown }).__town = () => ({ ...this.lifeStats(), objects: this.children.length, looks: Object.fromEntries(this.looks) });
    // for checks: show a landmark at another level (display only, the next farm refresh puts it back): plays the moment
    (window as unknown as { __townLv?: (b: Producer, lv: number) => void }).__townLv = (b, lv) => {
      const f = this.lastFarm;
      if (f) this.setFarm({ ...f, lv: { ...f.lv, [b]: lv } }, this.lastUnlock);
    };
    initTownWorld(() => this.life.nightTint());
    resolveTown(this);
  }

  update(_t: number, dt: number) {
    this.life.update(dt);
  }

  /** The Hatchery's egg wobbles behind its straw roof, the Dressing Room's mirror glints (transforms and alpha only). */
  private makeRoomLife() {
    const h = this.images.get('hatch')!;
    const k = h.scaleX;
    // td-hatch-egg.webp is the 120×120 piece of the 360 px sprite at (119, 0); it turns round the egg's foot
    const left = h.x - h.displayWidth * h.originX;
    const top = h.y - h.displayHeight * h.originY;
    this.egg = this.add.image(left + 179 * k, top + 97 * k, TOWN_TEX.hatchEgg).setOrigin(60 / 120, 97 / 120).setScale(k).setDepth(h.depth - 0.1).setInteractive({ useHandCursor: true });
    const tint = (on: boolean) => {
      for (const o of [this.egg, h]) if (on) o.setTint(0xfff1c8); else o.clearTint();
    };
    for (const o of [this.egg, h]) o.on('pointerover', () => tint(true)).on('pointerout', () => tint(false));
    this.egg.on('pointerup', (p: Phaser.Input.Pointer) => onCanvas(p) && this.tapBuilding('hatch'));
    this.makeBadge('nest', this.egg.x + 22, this.egg.y - 22, '!', 0xff7a93);
    if (reducedMotion()) return;
    this.tweens.chain({
      targets: this.egg, loop: -1, loopDelay: 2200,
      tweens: [
        { rotation: 0.05, duration: 130, ease: 'Sine.easeOut' },
        { rotation: -0.05, duration: 220, ease: 'Sine.easeInOut' },
        { rotation: 0.03, duration: 180, ease: 'Sine.easeInOut' },
        { rotation: 0, duration: 150, ease: 'Sine.easeInOut' },
      ],
    });
    const b = this.images.get('wardrobe')!.getBounds();
    for (const [fx, fy, delay] of [[0.44, 0.46, 0], [0.55, 0.6, 1300]]) {
      const s = bakedScale(this, TOWN_TEX.spark, 13);
      const glint = this.add.image(b.x + b.width * fx, b.y + b.height * fy, TOWN_TEX.spark).setScale(s * 0.2).setAlpha(0).setDepth(DEPTH.light);
      this.tweens.add({ targets: glint, alpha: 1, scale: s, rotation: 0.8, duration: 450, yoyo: true, repeat: -1, delay, repeatDelay: 1900, ease: 'Sine.easeInOut' });
    }
  }

  /**
   * A rounded pill (fill + outline) baked once into a texture and shown as an image. As a Graphics it was turned into
   * triangles again every frame (Phaser 3 keeps Graphics as commands: ~117 commands a tag, three tags on screen, 30
   * times a second). Drawn at PILL_RES texture pixels per world unit, like the map's text at its closest zoom.
   */
  private bakePill(img: Phaser.GameObjects.Image, cx: number, w: number, h: number, fill: number, line: number) {
    const lw = 1.5;
    w = Math.round(w * 2) / 2; // half-unit widths: a few textures for all the labels
    const key = `pill:${w}x${h}:${fill}:${line}`;
    if (!this.textures.exists(key)) {
      const R = PILL_RES;
      const pad = Math.ceil(lw);
      const g = this.make.graphics({}, false);
      g.fillStyle(fill).fillRoundedRect(pad * R, pad * R, w * R, h * R, (h / 2) * R).lineStyle(lw * R, line).strokeRoundedRect(pad * R, pad * R, w * R, h * R, (h / 2) * R);
      g.generateTexture(key, Math.ceil((w + pad * 2) * R), Math.ceil((h + pad * 2) * R));
      g.destroy();
    }
    img.setTexture(key).setOrigin(0.5).setScale(1 / PILL_RES).setPosition(cx, 0);
  }

  private makeBubble(id: string, x: number, y: number) {
    const bg = this.add.image(0, 0, '__DEFAULT');
    const icon = this.add.image(-12, 0, RES_KEY[PRODUCER[id]]);
    icon.setScale(14 / Math.max(icon.width, icon.height));
    const text = this.add.text(-3, 0, '', { fontFamily: FONT, fontSize: '11px', color: '#3a2b48', fontStyle: 'bold' }).setOrigin(0, 0.5);
    const box = this.add.container(x, y, [bg, icon, text]).setDepth(DEPTH.ui + 10).setVisible(false);
    box.setSize(56, 20).setInteractive({ useHandCursor: true });
    box.on('pointerup', (p: Phaser.Input.Pointer) => onCanvas(p) && this.onCollect?.(id));
    if (!reducedMotion()) this.tweens.add({ targets: box, y: y - 3, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.bubbles.set(id, { box, bg, icon, text, ready: 0, workers: 0 });
  }

  private makeBadge(id: string, x: number, y: number, mark: string, color: number) {
    const g = this.add.graphics().fillStyle(color).fillCircle(0, 0, 7).lineStyle(1.5, 0x1d1612).strokeCircle(0, 0, 7);
    const t = this.add.text(0, 0, mark, { fontFamily: FONT, fontSize: '10px', color: '#1d1612', fontStyle: 'bold' }).setOrigin(0.5);
    const c = this.add.container(x, y, [g, t]).setDepth(DEPTH.ui + 20).setVisible(false);
    this.badges.set(id, c);
  }

  /**
   * Size the map's text for the zoom the map stands at (and Large text): names and worker counts get a font size,
   * the bubbles, level tags and badges are scaled whole (their text is redrawn at that scale, so it stays sharp).
   * Runs when the canvas is placed at rest; a size that did not change costs one string compare.
   */
  private syncText() {
    if (!this.sys.isActive()) return;
    const st = stageScale();
    if (!st || st.moving) return;
    const key = `${st.s.toFixed(2)}|${isBigText()}`;
    if (key === this.textKey) return;
    this.textKey = key;
    for (const b of BUILDINGS) {
      this.labels.get(b.id)?.setFontSize(sceneFont(11, st.s, LABEL_MAX));
      this.subs.get(b.id)?.setFontSize(sceneFont(9, st.s, LABEL_MAX));
      this.placeLabel(b.id);
    }
    for (const id of Object.keys(GUILD_AT)) this.labels.get(id)?.setFontSize(sceneFont(11, st.s, LABEL_MAX));
    const k = sceneFont(10, st.s, 10 * TAG_GROW) / 10;
    const res = Math.min(4, Math.ceil(ZOOM * k * 2) / 2);
    const sharp = (t: Phaser.GameObjects.Text) => t.style.resolution !== res && t.setResolution(res);
    for (const b of this.bubbles.values()) {
      b.box.setScale(k);
      sharp(b.text);
    }
    for (const t of this.lvTags.values()) {
      t.box.setScale(k);
      t.up.setScale(k);
      sharp(t.text);
      sharp(t.upText);
    }
    for (const tw of this.badgeTweens) tw.stop();
    this.badgeTweens = [];
    for (const c of this.badges.values()) {
      c.setScale(k);
      sharp(c.list[1] as Phaser.GameObjects.Text);
      if (!reducedMotion()) this.badgeTweens.push(this.tweens.add({ targets: c, scale: 1.15 * k, duration: 600, yoyo: true, repeat: -1 }));
    }
    this.life.textK = k;
    this.moments.textK = k;
  }

  /** a landmark's name and its worker count ("Mine 1/2"), centred together on the plot */
  private placeLabel(id: string) {
    const label = this.labels.get(id);
    const sub = this.subs.get(id);
    const img = this.images.get(id);
    if (!label || !sub || !img || !sub.text) return;
    const total = label.width + sub.width;
    label.setOrigin(0, 0).setX(img.x - total / 2);
    sub.setX(label.x + label.width);
  }

  // ---------- the Guild's town (features/guild): the Guild on the plaza, and landmarks that open later ----------
  private fountain: Phaser.GameObjects.Image | null = null;
  private guildKey = '';
  private arrow!: Phaser.GameObjects.Text;
  private makeGuild() {
    for (const [id, tex, w] of [['guild', 'tdGuild', 78], ['training', 'tdTraining', 84], ['ritual', 'tdRitual', 74]] as const) {
      const [x, y] = iso(...GUILD_AT[id]);
      const img = this.add.image(x, y + 12, tex).setOrigin(0.5, 0.86).setDepth(DEPTH.world + y + 12).setVisible(false);
      img.setScale(w / img.width).setInteractive({ useHandCursor: true });
      img.on('pointerover', () => img.setTint(0xfff1c8)).on('pointerout', () => img.clearTint());
      img.on('pointerup', (p: Phaser.Input.Pointer) => onCanvas(p) && this.tapBuilding(id));
      this.images.set(id, img);
      this.labels.set(id, this.add.text(x, y + 17, '', { fontFamily: FONT, fontSize: '11px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 4 }).setOrigin(0.5, 0).setDepth(DEPTH.ui).setVisible(false));
    }
    this.arrow = this.add.text(0, 0, '▼', { fontFamily: FONT, fontSize: '16px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 4 }).setOrigin(0.5, 1).setDepth(DEPTH.ui + 30).setVisible(false);
  }
  /** `on`: the Guild stands on the plaza; `locks`: landmark → what opens it; `goal`: the landmark to point at */
  setGuildTown(on: boolean, locks: Record<string, string> = {}, goal: string | null = null) {
    const key = JSON.stringify([on, locks, goal, L('ไทย', 'English')]);
    if (key === this.guildKey) return;
    this.guildKey = key;
    this.fountain?.setVisible(!on);
    for (const [id, name] of [['guild', L('กิลด์', 'Guild')], ['training', L('ลานฝึก', 'Training')], ['ritual', L('แท่นพิธี', 'Ritual')]]) {
      this.images.get(id)!.setVisible(on).setAlpha(locks[id] ? 0.4 : 1);
      this.labels.get(id)!.setVisible(on).setText(locks[id] ?? name).setAlpha(locks[id] ? 0.8 : 1);
    }
    for (const b of BUILDINGS) {
      if (PRODUCER[b.id]) continue;
      const lock = locks[b.id];
      this.images.get(b.id)!.setAlpha(lock ? 0.4 : 1);
      this.labels.get(b.id)!.setText(lock ?? (on && b.id === 'tower' ? L('หอคอย', 'Tower') : on && b.id === 'board' ? L('กระดานผู้นำ', 'Leaderboard') : b.name)).setAlpha(lock ? 0.8 : 1);
    }
    this.egg.setAlpha(locks.hatch ? 0.4 : 1);
    this.tweens.killTweensOf(this.arrow);
    const at = goal ? this.images.get(goal) : null;
    this.arrow.setVisible(on && !!at);
    if (!at) return;
    const top = at.y - at.displayHeight * at.originY - 2;
    this.arrow.setPosition(at.x, top);
    if (!reducedMotion()) this.tweens.add({ targets: this.arrow, y: top - 7, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  private tapBuilding(id: string) {
    if (id === 'arena') return this.onEnter?.('arena');
    this.onSelect?.(id);
  }

  /** Show the farm on the map: ready bubbles, worker counts, badges, the heroes at work. Null hides them. */
  setFarm(f: FarmView | null, canUnlock = false) {
    this.lastFarm = f;
    this.lastUnlock = canUnlock;
    for (const [id, b] of this.bubbles) {
      const jobs = f?.jobs[id as 'lumber'] ?? [];
      const ready = jobs.reduce((a, j) => a + j.ready, 0);
      const full = jobs.some((j) => j.fill >= 1);
      // ready went down while the same number of heroes still work there: it was collected (a tap or "Collect all")
      if (f && b.ready > 0 && ready < b.ready && jobs.length && jobs.length === b.workers) {
        this.life.collected(id, b.ready - ready, [b.box.x, b.box.y]);
        this.moments.collected(PRODUCER[id], b.ready - ready, [b.box.x, b.box.y]);
      }
      b.ready = ready;
      b.workers = jobs.length;
      b.box.setVisible(ready > 0);
      if (ready > 0) {
        b.text.setText(`+${ready}${full ? ' ' + L('เต็ม', 'FULL') : ''}`);
        const w = 24 + b.text.width;
        this.bakePill(b.bg, -20 + w / 2, w, 20, full ? 0xffe3a3 : 0xfff4e4, 0x3a2b48);
        b.box.setSize(w, 20);
      }
      const sub = this.subs.get(id);
      const label = this.labels.get(id);
      if (sub && label) {
        sub.setText(f ? ` ${jobs.length}/${f.slots[id as 'lumber']}` : '');
        // no farm: the name alone, centred as it was made
        if (!f) label.setOrigin(0.5, 0).setX(this.images.get(id)!.x + (LABEL_DX[id] ?? 0));
        this.placeLabel(id);
      }
    }
    // the "!" on the Hatchery: an egg is ready to hatch, or one waits in the bag while a machine stands empty
    this.badges.get('nest')?.setVisible(!!f && (f.machines.some((m) => m && m.left <= 0) || (f.eggs.length > 0 && f.machines.some((m) => !m))));
    this.nest.setVisible(!!f && (f.eggs.length > 0 || f.machines.some(Boolean)));
    this.badges.get('hall')?.setVisible(canUnlock);
    this.life.setFarm(f);
    if (f) for (const p of PRODUCERS) this.showLook(p, f);
    for (const [p, t] of this.lvTags) {
      // one bubble per roof: the "repair / upgrade" call replaces the level tag (two stacked bubbles hid the names)
      const up = !!f && canUpgrade(f, p);
      t.box.setVisible(!!f && !up);
      t.up.setVisible(up);
    }
  }

  // ---------- looks by level, level tags, the upgrade moment ----------

  /** Load a look's texture once (only the looks in use are ever fetched). */
  private ensureTex(key: string): Promise<void> {
    if (this.textures.exists(key)) return Promise.resolve();
    let p = this.loading.get(key);
    if (!p) {
      p = new Promise<void>((done) => {
        const url = lookUrl(key);
        if (!url) return done();
        this.load.image(key, url);
        this.load.once(`filecomplete-image-${key}`, () => done());
        this.load.on('loaderror', (file: { key: string }) => file.key === key && done());
        this.load.start();
      });
      this.loading.set(key, p);
    }
    return p;
  }

  private showLook(p: Producer, f: FarmView) {
    const lv = f.lv[p];
    const look = lookOf(p, lv, f.damaged);
    const was = this.looks.get(p);
    this.drawLvTag(p, f, look);
    if (was && was.lv === lv && was.look === look) return;
    const key = lookKey(p, look);
    this.looks.set(p, { look, key, lv });
    const img = this.images.get(p)!;
    const width = WIDTH[p] ?? 86;
    void this.ensureTex(key).then(() => {
      const k = this.textures.exists(key) ? key : (TOWN_TEX.landmark[p] ?? key);
      if (this.looks.get(p)?.key !== key) return; // a newer look arrived meanwhile
      // a level gained while the town was watching: the upgrade moment (not on the first load)
      if (was && lv > was.lv && img.alpha > 0) {
        this.moments.upgrade({
          img, fromLv: was.lv, toLv: lv, from: was.look, to: look, key: k, width, id: p,
          cost: F.upgradeCost(was.lv) as Partial<Record<'wood' | 'ore' | 'crystal', number>>,
          doubled: doublings(p, lv) > doublings(p, was.lv),
          keyNow: () => this.looks.get(p)?.key ?? null,
        });
        return;
      }
      img.setTexture(k).setOrigin(0.5, lookOriginY(img.height)).setScale(width / img.width);
      if (img.alpha < 1) {
        if (reducedMotion()) img.setAlpha(1);
        else this.tweens.add({ targets: img, alpha: 1, duration: 250 });
      }
    });
  }

  private makeLvTag(p: Producer, x: number, y: number) {
    const bg = this.add.image(0, 0, '__DEFAULT');
    const text = this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '10px', color: '#3a2b48', fontStyle: 'bold' }).setOrigin(0.5);
    const box = this.add.container(x, y, [bg, text]).setDepth(DEPTH.ui + 8).setVisible(false);
    const upBg = this.add.image(0, 0, '__DEFAULT');
    const upText = this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '10px', color: '#150e27', fontStyle: 'bold' }).setOrigin(0.5);
    const up = this.add.container(x, y, [upBg, upText]).setDepth(DEPTH.ui + 9).setVisible(false);
    for (const c of [box, up]) {
      c.setSize(44, 16).setInteractive({ useHandCursor: true });
      c.on('pointerup', (ptr: Phaser.Input.Pointer) => onCanvas(ptr) && this.tapBuilding(p));
    }
    // the "can upgrade" tag bounces (board: an arrow that bounces when there is enough)
    if (!reducedMotion()) this.tweens.add({ targets: up, y: y - 4, duration: 420, yoyo: true, repeat: -1, ease: 'Quad.easeOut' });
    this.lvTags.set(p, { box, bg, text, up, upText, upBg });
  }

  private drawLvTag(p: Producer, f: FarmView, look: Look) {
    const t = this.lvTags.get(p);
    if (!t) return;
    const lv = f.lv[p];
    const c = LOOK_COLOR[look];
    t.text.setText(look === 'ruin' ? L('ซาก', 'Ruin') : `Lv${lv}`).setColor(c.text);
    const w = t.text.width + 12;
    this.bakePill(t.bg, 0, w, 16, c.fill, 0x150e27);
    t.box.setSize(w, 16);
    t.upText.setText(look === 'ruin' ? (lv <= F.RUIN_LV ? L('ซาก · ซ่อมได้!', 'Ruin · repair!') : L('ซาก · อัปได้!', 'Ruin · upgrade!')) : L(`Lv${lv} · อัปได้!`, `Lv${lv} · upgrade!`));
    const uw = t.upText.width + 14;
    this.bakePill(t.upBg, 0, uw, 16, 0xb2ebcb, 0x150e27);
    t.up.setSize(uw, 16);
  }

  /** world point of a resource's pill in the HTML resource bar (the collect icons fly there) */
  private barAt(r: 'wood' | 'ore' | 'crystal'): [number, number] | null {
    const el = this.pill(r);
    const cr = this.game.canvas.getBoundingClientRect();
    if (!el || !cr.width) return null;
    const b = el.getBoundingClientRect();
    const cam = this.cameras.main;
    const k = (cr.width / this.scale.width) * cam.zoom;
    const x = cam.scrollX + (b.left + b.width / 2 - cr.left) / k;
    const y = cam.scrollY + (b.top + b.height / 2 - cr.top) / k;
    // a bar off the canvas (above it): fly to the canvas edge under it
    return [Math.max(0, Math.min(W, x)), Math.max(-10, Math.min(H, y))];
  }
  private pill(r: 'wood' | 'ore' | 'crystal'): HTMLElement | null {
    const file = { wood: 'res-wood', ore: 'res-ore', crystal: 'res-crystal' }[r];
    // the town HUD marks each resource pill with data-res; the older bar is found by its icon
    return (
      document.querySelector<HTMLElement>(`[data-res="${r}"]`) ??
      document.querySelector<HTMLImageElement>(`.farm-bar img[src*="${file}"]`)?.closest<HTMLElement>('.fpill') ??
      null
    );
  }
  /** the pill bumps when the first icon lands (Web Animations: no stylesheet needed) */
  private bumpPill(r: 'wood' | 'ore' | 'crystal') {
    const el = this.pill(r);
    if (!el || reducedMotion() || typeof el.animate !== 'function') return;
    el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)', filter: 'brightness(1.3)' }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' });
  }

  /**
   * Screen rectangle (CSS px) of a landmark, for the guided tutorial's spotlight. 'bubble' = the arena too
   * (the side-view town had an "Enter" bubble over it). Null when not on screen.
   */
  screenRect(id: string): DOMRect | null {
    const img = this.images.get(id === 'bubble' ? 'arena' : id);
    const b = img?.getBounds();
    if (!b || !this.sys.isActive()) return null;
    const cr = this.game.canvas.getBoundingClientRect();
    if (!cr.width) return null;
    const k = cr.width / this.scale.width;
    const cam = this.cameras.main;
    return new DOMRect(cr.left + (b.x - cam.scrollX) * cam.zoom * k, cr.top + (b.y - cam.scrollY) * cam.zoom * k, b.width * cam.zoom * k, b.height * cam.zoom * k);
  }

  /** A landmark's rectangle in world units (HTML that follows the map while it moves: no page reads). */
  worldRect(id: string): { x: number; y: number; w: number; h: number } | null {
    const b = this.images.get(id)?.getBounds();
    return b && this.sys.isActive() ? { x: b.x, y: b.y, w: b.width, h: b.height } : null;
  }

  /** Re-draw the building labels after a language change. */
  refreshLabels() {
    this.guildKey = '';
    for (const b of BUILDINGS) this.labels.get(b.id)?.setText(b.open ? b.name : `${b.name} · ${L('เร็วๆ นี้', 'soon')}`);
  }

  /** Outline the selected landmark's plot (a gold diamond on the ground; drawn once per selection, not per frame). */
  setSelected(id: string | null) {
    this.ring.clear();
    const pos = id && id in GUILD_AT ? GUILD_AT[id as 'guild'] : BUILDINGS.find((x) => x.id === id)?.pos;
    if (!pos) return;
    const [x, y] = iso(pos[0], pos[1]);
    const hw = TW * 1.5;
    const hh = TH * 1.5;
    const pts = [new Phaser.Math.Vector2(x, y - hh), new Phaser.Math.Vector2(x + hw, y), new Phaser.Math.Vector2(x, y + hh), new Phaser.Math.Vector2(x - hw, y)];
    this.ring.fillStyle(0xffd56b, 0.18).fillPoints(pts, true);
    this.ring.lineStyle(2.5, 0xffd56b, 0.95).strokePoints(pts, true);
  }

  /** The whole town is on screen: nothing to scroll to. Kept for callers of the side-view town. */
  focus(id: string) {
    this.setSelected(id);
  }

  /** for checks and the console: what the living town runs */
  lifeStats() {
    return { ...this.life.stats(), tiles: LAYOUT.ground.size, plots: [...LAYOUT.plotOf.keys()].length, nest: `${NEST[0]},${NEST[1]}` };
  }
}
