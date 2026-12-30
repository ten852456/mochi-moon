import { combatSfx, fightSfx, voice } from '../../art/audio';
import Phaser from 'phaser';
import { DangerVignette } from './danger';
import { confetti, drawPlate } from './winFx';
import { ZOOM } from '../../app/view';
import { stageScale } from '../../app/layout';
import { sceneFont } from '../../ui/sceneText';
import { onBigText } from '../../ui/textSize';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { SKILLS, nodeOf } from '../../../sim/skills';
import type { Team } from '../../../sim/pick/board';
import type { Build, CombatEvent, CombatResult, CooldownTrace, Fx, Side } from '../../../sim/types';
import { hashSeed } from '../../../sim/rng';
import { CHIBI_ORIGIN_Y, chibiScale, ensureChibi, lookKey, myLook } from '../../art/chibi';
import { bakeArenaSky, drawArenaBackdrop, type ArenaSky } from '../town/townArt';
import { L, getLang } from '../../../shared/i18n';
import { chainPopup } from './fightChain';
import { ArenaLife, HeroIdle } from './idle';
import { IMAGES, SKILL_ICON_IDS, skillIcon } from '../../art/assets';
import { hud } from './hud';
import { FxLayer, ULT_LAND, fxPlan, reducedMotion } from './fx';
import { artRes, capScene, perf } from '../../app/perf';
import { FighterFx, type FighterState } from './fighterFx';
import { WHOLE, fightView, type FightView } from './stageView';
import { LINE_HEX, SkillStrip, type StripState } from './skillStrip';
import { BADGE_INFO, TITLE_BY_ID, TIER_BY_ID, rankName, type NameCard, type TierId } from '../../../shared/rank';

let resolveReady!: (s: CombatScene) => void;
export const sceneReady = new Promise<CombatScene>((r) => (resolveReady = r));

export const W = 640;
export const H = 300;
const GROUND = 250;
/** the Arena's walk-in (ms): the page's gates open first, then so many hops */
const WALK_WAIT = 320;
const WALK_MS = 1100;
const WALK_HOPS = 4;
/** the fighters' places: closer together on a narrow screen (setView changes them in place) */
const POS = [...WHOLE.pos];
/** hero select: the hero stands this far forward on the floor, on a glowing platform (see setPodium) */
const PODIUM_DY = 24;
/** hero select: the camera looks this much lower (extra sand is painted below the arena), so the hero sits higher on screen */
const PODIUM_SHIFT = 42;
const FONT = 'Kanit, sans-serif';
/** KO close-up zoom (a small push-in: the fighters stay in the shot) */
const KO_ZOOM = 1.3;
/** room the KO close-up keeps beside each fighter, and beside a fallen one's feet (its whole body lies outward) */
const KO_SIDE = 60;
/** room a fallen fighter lies in, from its feet to the arena's edge: its whole body stays in the shot */
const FALLEN = 175;
/** the ultimate highlight: charge and land in real ms, the same at every fight speed */
const ULT_CHARGE = 1200;

/** width of the victory / defeat banner art in world units */
const BANNER_W = 300;
export const SPEED_KEY = 'mochi.speed';
export function savedSpeed() {
  try {
    const n = Number(localStorage.getItem(SPEED_KEY));
    return n === 1 || n === 2 || n === 4 ? n : 2;
  } catch {
    return 2;
  }
}

const SIDE_COLOR = ['#9fd3ff', '#ffaaaa'];
/** chibi height in world units, feet to the top of the art */
const HERO_H = 116;
const HERO_S = chibiScale(HERO_H);
/** a fighter's chest height, where skill effects play */
const CHEST = GROUND - Math.round(HERO_H * 0.45);

/** Look seed of a fighter: the one saved in the build, else one made from the player name (old builds, AI). */
/** seedName (the untranslated name) keeps a look stable when the language changes */
export const lookSeed = (side: { name: string; seedName?: string; build: Build }) => side.build.look ?? hashSeed(side.seedName ?? side.name, side.build.hero);

/** `team`: a Hex Arena side, with the board its skills stand on */
export interface PlayData {
  result: CombatResult;
  /** `mine`: the player's own fight (their hero shows its Dressing Room look) */
  /** label: the player's own name, shown at the battle start and over the HP bar (`name` stays "You" in the log) */
  left: { name: string; label?: string; seedName?: string; build: Build; card?: NameCard | null; mine?: boolean; team?: Team };
  right: { name: string; label?: string; seedName?: string; build: Build; card?: NameCard | null; team?: Team };
  /** the end banner instead of Victory / Defeat / Draw (a Tower part that ended in a Finisher swap or on time) */
  endLabel?: string;
  /** the Arena: the heroes walk in, and the end banner leaves the lower half to the page's box */
  arena?: boolean;
}

/** Side-view replay: our hero left, enemy right, executing skill in the center. */
export class CombatScene extends Phaser.Scene {
  /** fight speed (1, 2 or 4): the player's last choice, kept across fights and visits (ui.ts saves it) */
  speed = savedSpeed();
  private fighters!: Phaser.GameObjects.Image[];
  /** texture prefix per fighter once its chibi textures are ready (see ensureChibi) */
  private keys: (string | null)[] = [null, null];
  /** latest show() request per fighter, so a slow texture load can't overwrite a newer one */
  private want = ['', ''];
  private showSeq = 0;
  private dead = [false, false];
  private poseUntil = [0, 0];
  private poseKind: ('cast' | 'hit' | null)[] = [null, null];
  /** skill icons with cooldown wipes on the floor (skillStrip.ts) and the skill effects (fx.ts) */
  private strip!: SkillStrip;
  private fxl!: FxLayer;
  private stripState!: StripState;
  private slowed = [false, false];
  /** voice cues already played this fight (one of each, so the announcer does not chatter) */
  private said = new Set<string>();
  /** epic skills that already flashed "◆ EPIC" this fight (side:idx) */
  private epicShown = new Set<string>();
  private skillText!: Phaser.GameObjects.Text;
  private banner!: Phaser.GameObjects.Text;
  private bannerPlate!: Phaser.GameObjects.Graphics;
  /** the victory / defeat banner art (banner-victory / banner-defeat.webp); the word sits on its ribbon */
  private bannerArt?: Phaser.GameObjects.Image;
  /** big status over each fighter's head: frozen / cooldowns pushed back / never fired a skill */
  private lockTexts!: Phaser.GameObjects.Text[];
  private casts = [0, 0];
  private delayUntil = [0, 0];
  private fx: (Fx | null)[] = [null, null];
  private fxT = [0, 0];
  /** per-tick cooldown progress (re-simulated locally) for the clock-wipe */
  private trace?: CooldownTrace;
  private lastTick = 0;

  private builds: Build[] = [];
  /** block idx → clock tick until which it glows */
  private glow: Map<number, number>[] = [new Map(), new Map()];
  /** chain links flashing in each fighter's skill queue: rows a and b, until clock tick */
  private chainFlash: { a: number; b: number; until: number }[][] = [[], []];
  private maxHp: [number, number] = [40, 40];
  private hp: [number, number] = [40, 40];
  private danger!: DangerVignette;
  private sh: [number, number] = [0, 0];
  private frozenUntil = [0, 0];
  private evs: CombatEvent[] = [];
  private ei = 0;
  private clock = 0;
  private playing = false;
  private ending = false;
  private quiet = false;
  /** fight intro (VS splash) on screen: its objects and timers, gone on skip / next fight */
  private intro: Phaser.GameObjects.GameObject[] = [];
  private introTimers: Phaser.Time.TimerEvent[] = [];
  /** KO camera: zoom factor (1 = normal) and the world point it closes in on */
  private koK = 1;
  private koX = W / 2;
  private koY = H / 2;
  private koActive = false;
  private koCam = false;
  private koText?: Phaser.GameObjects.Text;
  /** extra wait before onDone: the result banner waits for the KO slow-mo */
  private endDelay = 0;
  private onEvent?: (e: CombatEvent) => void;
  private onDone?: () => void;
  /** ambient arena life (lanterns, petals, crowd) and the shop hero's idle moves (idle.ts) */
  private life!: ArenaLife;
  private heroIdle!: HeroIdle;
  private podium?: Phaser.GameObjects.Container;
  private podiumOn = false;
  private podiumGlow?: Phaser.GameObjects.Graphics;
  /** hero + look standing alone in the arena right now ('' = none) */
  private idleKey = '';

  // ---------- combat juice (see the recipe in docs/research/RESEARCH_UI.md)
  /** status looks on the fighters + damage numbers (fighterFx.ts) */
  private ffx!: FighterFx;
  private fstate: FighterState[] = [0, 1].map(() => ({ frozen: false, burning: false, slowed: false, shield: false, thorns: false, dead: false }));
  private get still() {
    return reducedMotion();
  }
  /**
   * Visual clock (ms): runs at 1x normally, ~0 during hit-stop and 0.3x during the kill slow-mo. Fighter motion,
   * particles, numbers and the skill strip's fire animations all run on it, so a hit-stop freezes the whole picture.
   */
  private vnow = 0;
  /** real-time (scene ms) marks: replay clock paused until holdUntil (a shot in flight), hit-stop until stopUntil,
   *  slow-mo until slowUntil. Events after a hold wait, so HP bars, numbers and the log stay in step. */
  private holdUntil = 0;
  private stopUntil = 0;
  private slowUntil = 0;
  /** decaying camera shake: start (scene ms), duration, amplitude (world units) */
  private shT0 = 0;
  private shDur = 0;
  private shAmp = 0;
  /** per fighter, in visual ms: breathing phase, anticipation squash, lunge, knockback */
  private bph = [0, 0];
  private anticT0 = [-1e9, -1e9];
  private anticMs = [80, 80];
  private lungeT0 = [-1e9, -1e9];
  private knockT0 = [-1e9, -1e9];
  private knockAmp = [0, 0];
  /** chain step of the cast in progress per side (0 = not a chain), tick of the last chained cast, its step */
  private castChain = [0, 0];
  private chainTick = [-1, -1];
  private chainN = [0, 0];
  /** hits landed by the cast in progress per side (the first one gets the full hit-stop) */
  private castHits = [0, 0];
  private lastStatus = [-1e9, -1e9];
  private lastWord = ['', ''];

  constructor() {
    super({ key: 'combat', active: true });
  }

  preload() {
    // round skill badges for the in-fight skill strip and the cast pop
    for (const id of SKILL_ICON_IDS) this.load.image(`sk_${id}`, skillIcon(id));
  }

  private bannersAsked = false;
  /** the end banner art (the word goes on its ribbon): not needed before the first fight is near */
  private loadBanners() {
    if (this.bannersAsked) return;
    this.bannersAsked = true;
    this.load.image('banner_win', IMAGES.bannerVictory);
    this.load.image('banner_lose', IMAGES.bannerDefeat);
    this.load.image('banner_win_th', IMAGES.bannerVictoryTh);
    this.load.image('banner_win_en', IMAGES.bannerVictoryEn);
    this.load.image('banner_lose_th', IMAGES.bannerDefeatTh);
    this.load.image('banner_lose_en', IMAGES.bannerDefeatEn);
    this.load.start();
  }

  create() {
    // 60 fps on screens that are faster (120 / 144 Hz): the same motion for half or a third of the work (perf.ts)
    capScene(this, 60);
    this.cameras.main.setOrigin(0, 0).setZoom(ZOOM);
    this.drawBackground();
    this.life = new ArenaLife(this, W, H, GROUND);
    this.fighters = [0, 1].map((i) =>
      this.add.image(POS[i], GROUND, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(HERO_S).setFlipX(i === 1).setVisible(false),
    );
    this.strip = new SkillStrip(this, GROUND + 22);
    this.fxl = new FxLayer(this);
    this.danger = new DangerVignette(this, W, H);
    this.fighters.forEach((f) => f.setDepth(2));
    this.ffx = new FighterFx(this, this.fxl, POS, GROUND, HERO_H);
    const trace = () => this.trace;
    const tickNow = () => Math.max(0, Math.min(this.lastTick, Math.floor(this.clock)));
    this.stripState = {
      clock: 0,
      ratio: (s, i) => {
        const tr = trace();
        return tr ? tr.p[s][tickNow() * tr.n[s] + i] / 255 : 0;
      },
      glow: this.glow,
      chainFlash: this.chainFlash,
      frozen: [false, false],
      slowed: this.slowed,
      dead: this.dead,
      now: 0,
    };
    const txt = (x: number, y: number, size: number, color = '#ffffff') =>
      this.add
        .text(x, y, '', { fontFamily: FONT, fontSize: size + 'px', color, stroke: '#000000', strokeThickness: 4 })
        .setOrigin(0.5);
    this.skillText = txt(W / 2, 100, 26).setDepth(20);
    this.banner = txt(W / 2, 150, 48).setDepth(22);
    this.bannerPlate = this.add.graphics().setDepth(21);
    this.lockTexts = [0, 1].map((i) =>
      this.add
        .text(POS[i], GROUND - HERO_H - 16, '', {
          fontFamily: FONT, fontSize: '15px', color: '#dff4ff', backgroundColor: '#1d3a5ccc', padding: { x: 6, y: 2 },
          stroke: '#0b1830', strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(20)
        .setVisible(false),
    );
    this.heroIdle = new HeroIdle(this);
    this.idle(null);
    // Large text switched: the standing texts are sized again (texts made later ask fs() as they are made)
    onBigText(() => this.sizeTexts());
    resolveReady(this);
  }

  /** the shot (stageView.ts) and the canvas pixels per world unit it is drawn with */
  private view: FightView = WHOLE;
  private px = ZOOM;
  /** CSS px one world unit takes on screen, and whether the canvas is over a fight screen's slot (setView) */
  private unit = 1;
  private inFight = false;
  /** font size (world px) for a text designed at `base` (sceneText.ts: the on-screen floor, Large text) */
  private fs(base: number, cap?: number) {
    return sceneFont(base, this.unit, cap);
  }

  /**
   * The canvas was placed (layout.ts): over a fight screen's slot, w × h CSS px at k canvas px each, or anywhere else
   * (null: the whole arena). Moves the camera and what depends on the shot; a turned phone calls it mid-fight.
   */
  setView(f: { w: number; h: number; k: number; slot: HTMLElement } | null) {
    let v = WHOLE;
    if (f) {
      const arena = f.slot.parentElement;
      const band = arena?.querySelector<HTMLElement>('.fh-band');
      // the canvas may start under the band (the Arena on an upright phone)
      const hudPx = band ? Math.max(0, band.offsetTop + band.offsetHeight - f.slot.offsetTop) : 0;
      arena?.style.setProperty('--fh-h', `${hudPx}px`);
      // the Arena's boards stand on the canvas's lower corners, or under it on an upright phone
      const box = arena?.querySelector<HTMLElement>('.hexb');
      const side = box && box.offsetTop < f.slot.offsetTop + f.slot.offsetHeight - 8 ? box.offsetWidth : 0;
      v = fightView(f.w, f.h, hudPx, side);
    }
    this.view = v;
    this.inFight = !!f;
    this.px = f ? v.s * f.k : ZOOM;
    this.unit = f ? v.s : (stageScale()?.s ?? 1);
    POS[0] = v.pos[0];
    POS[1] = v.pos[1];
    const cam = this.cameras.main;
    cam.setZoom(this.px * this.koK);
    if (this.shDur <= 0) {
      const [x, y] = this.koScroll();
      cam.setScroll(x, y + (this.podiumOn && !this.playing && this.idleKey ? PODIUM_SHIFT : 0));
    }
    this.danger.setView(v.x, v.y, v.w, v.h);
    const res = f ? Math.max(ZOOM, Math.min(4, Math.ceil(this.px))) : ZOOM;
    this.ffx.setView(v.x, v.x + v.w, v.hud, res, f ? 0.75 : 1);
    // an upright phone's shot is too narrow for the skill's name beside the status words: it goes on the floor there
    this.sizeTexts();
    this.skillText.setY(!f ? 100 : v.w < 340 ? Math.min(v.y + v.h - 16, GROUND + 34) : v.hud + 12);
    for (const t of [this.skillText, this.banner, ...this.lockTexts]) if (t.style.resolution !== res) t.setResolution(res);
    if (!this.idleKey) this.fighters.forEach((x, i) => x.setX(this.dead[i] ? this.fallX(i) : POS[i]));
    if (this.endWinner !== null && this.banner.text) this.paintPlate();
  }

  /** the standing texts' sizes for the shot and the Large text setting */
  private sizeTexts() {
    this.skillText.setFontSize(this.fs(this.inFight ? 18 : 26));
    for (const t of this.lockTexts) t.setFontSize(this.fs(15));
    this.ffx.setUnit(this.unit);
  }

  /** where a fallen fighter's feet end up: far enough in that its body stays in the shot */
  private fallX(i: number) {
    const v = this.view;
    return i === 0 ? Math.max(POS[0], v.x + v.side + FALLEN) : Math.min(POS[1], v.x + v.w - v.side - FALLEN);
  }

  /** the arena's sky layer and the mode it shows (setSky) */
  private skyImg: Phaser.GameObjects.Image | null = null;
  private sky: ArenaSky = 'classic';
  /** a sky crossfade running: the old sky (destroyed at the end) and the timer */
  private skyFade: { from: Phaser.GameObjects.Image; ev: Phaser.Time.TimerEvent } | null = null;
  private drawBackground() {
    this.skyFade = null; // a new scene: its timers and images went with the old one
    this.skyImg = drawArenaBackdrop(this, W, H, GROUND, artRes(), this.sky);
  }

  /**
   * The arena mode's sky and moon (Sprint teal dawn, Classic plum night, Ranked eclipse): baked the first time. The new
   * sky fades in over the old one (0.3 s; the mode switch in the sky on small screens, modeMoon.ts), at once with
   * reduced motion. A timer, not a tween: the scene's tweens are all killed when a hero starts idling.
   */
  setSky(sky: ArenaSky) {
    if (sky === this.sky) return;
    this.sky = sky;
    const old = this.skyImg;
    if (!old?.active) return; // drawn with this sky when the scene is made
    this.endSkyFade();
    const key = bakeArenaSky(this, W, sky, artRes());
    if (reducedMotion()) {
      old.setTexture(key);
      return;
    }
    const next = this.add.image(old.x, old.y, key).setOrigin(0).setScale(old.scaleX, old.scaleY).setDepth(old.depth).setAlpha(0);
    this.children.moveAbove(next, old);
    this.skyImg = next;
    const STEPS = 15;
    let n = 0;
    const ev = this.time.addEvent({
      delay: 20,
      repeat: STEPS - 1,
      callback: () => {
        n += 1;
        next.setAlpha(n / STEPS);
        if (n >= STEPS) this.endSkyFade();
      },
    });
    this.skyFade = { from: old, ev };
  }

  /** finish a sky crossfade now: the new sky fully shown, the old one gone */
  private endSkyFade() {
    if (!this.skyFade) return;
    this.skyFade.ev.remove();
    this.skyFade.from.destroy();
    this.skyImg?.setAlpha(1);
    this.skyFade = null;
  }

  /** Shop / menu: show our hero standing alone. */
  idle(hero: string | null, look = 0) {
    // the shop and hero pick show the player's own hero: in its Dressing Room look, as in its fights
    if (hero) look = myLook(hero, look);
    // the shop re-renders on every click: keep the same hero idling instead of restarting it
    const key = hero ? lookKey(hero, look) : '';
    if (!this.playing && key && key === this.idleKey && this.keys[0]) return;
    this.idleKey = key;
    this.heroIdle?.detach();
    this.playing = false;
    hud.stop();
    this.bannerArt?.setVisible(false);
    this.tweens.killAll();
    this.banner.setText('');
    this.bannerPlate.clear();
    this.endWinner = null;
    this.skillText.setText('');
    this.strip.setBuilds(null);
    this.fxl.clear();
    this.ffx.clear();
    this.resetJuice();
    this.fx = [null, null];
    this.lockTexts?.forEach((t) => t.setVisible(false));
    this.casts = [0, 0];
    this.delayUntil = [0, 0];
    this.fighters.forEach((f, i) => {
      f.setAngle(0).setAlpha(1).clearTint().setX(POS[i]).setY(GROUND).setVisible(false);
      this.keys[i] = null;
      this.want[i] = '';
      this.dead[i] = false;
      this.poseKind[i] = null;
    });
    if (hero && this.podiumOn) this.fighters[0].setY(GROUND + PODIUM_DY);
    this.cameras.main.setScroll(this.view.x, this.view.y + (this.podiumOn ? PODIUM_SHIFT : 0));
    this.podium?.setVisible(!!hero && this.podiumOn);
    if (hero && this.podiumOn && this.podiumGlow) {
      // killAll() above stopped it: breathe again
      this.podiumGlow.setAlpha(1).setScale(1);
      this.tweens.add({ targets: this.podiumGlow, alpha: 0.35, scaleX: 1.08, scaleY: 1.08, duration: 1300, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    if (hero) {
      this.loadBanners();
      this.show(0, hero, myLook(hero, look), W / 2);
    }
  }

  /**
   * Hero select: stand the idle hero forward on the arena floor, on a glowing platform, instead of on the back-wall
   * line where fighters stand in a fight. Takes effect on the next idle().
   */
  setPodium(on: boolean) {
    this.podiumOn = on;
    if (on && !this.podium) {
      const x = W / 2;
      const y = GROUND + PODIUM_DY;
      const g = this.add.graphics();
      g.fillStyle(0x1a1238, 0.28).fillEllipse(0, 6, 150, 30); // soft shadow on the floor
      g.fillStyle(0x6f5bc4, 1).fillEllipse(0, 4, 118, 26); // platform side
      g.fillStyle(0xb9a8ff, 1).fillEllipse(0, 0, 118, 24); // platform top
      g.fillStyle(0xe9e1ff, 1).fillEllipse(0, -1, 96, 17);
      g.lineStyle(2, 0xffe2a0, 0.9).strokeEllipse(0, -1, 104, 20); // gold rim
      const glow = this.add.graphics();
      glow.fillStyle(0xffe2a0, 0.35).fillEllipse(0, 0, 150, 34);
      glow.setBlendMode(Phaser.BlendModes.ADD);
      this.podium = this.add.container(x, y, [glow, g]).setDepth(1.9).setVisible(false);
      // sand below the arena's bottom edge, for the lowered camera (same colour as the bottom of the sand gradient)
      this.add.rectangle(0, H - 1, W, PODIUM_SHIFT + 24, 0xddd0ec).setOrigin(0).setDepth(-1);
      this.podiumGlow = glow;
    }
    if (!on) {
      this.podium?.setVisible(false);
      if (!this.playing) this.cameras.main.setScroll(this.view.x, this.view.y);
    }
  }

  /** Put a chibi on a fighter slot; it appears once its textures are made (first time only takes a moment). */
  private show(i: number, hero: string, seed: number, x: number) {
    const f = this.fighters[i];
    const token = `${++this.showSeq}`;
    this.want[i] = token;
    f.setX(x);
    void ensureChibi(this, hero, seed).then((prefix) => {
      if (this.want[i] !== token) return;
      this.keys[i] = prefix;
      f.setTexture(prefix + '_idle').setScale(HERO_S).setVisible(true);
      if (!this.playing && i === 0 && this.idleKey) this.heroIdle.attach(f, prefix, hero, seed, HERO_S);
    });
  }

  /** The hero in the arena reacts to the shop: buy = happy hop + sparkles (and the crowd cheers), sell = sad wobble. */
  react(kind: 'buy' | 'sell' | 'reroll' | 'pick') {
    if (this.playing) return;
    this.heroIdle.react(kind);
    if (kind === 'buy') this.life.cheer();
  }

  /** winner of the fight on screen once it ended (null = not over) */
  private endWinner: number | null = null;
  private endLabel: string | undefined;
  private bannerText() {
    const w = this.endWinner;
    if (w !== null && this.endLabel) return this.endLabel;
    return w === null ? '' : w === 0 ? L('ชนะ!', 'Victory!') : w === 1 ? L('แพ้', 'Defeat') : L('เสมอ', 'Draw');
  }

  /**
   * win / lose: the banner art with its word painted in (one picture per language, owner 2026-12-15: the word typed
   * over the empty ribbon never matched the art), or the empty ribbon with the word on it while those load; a draw or
   * a Tower end label: the drawn plate
   */
  private paintPlate() {
    const w = this.endWinner;
    this.banner.setScale(1).setVisible(true);
    // the Arena's box (arenaEnd.ts) takes the lower half: the banner fits between it and the HP bars
    const v = this.view;
    const room = this.arena ? (v.y + v.h - v.hud) * 0.46 : 1e9;
    const mid = this.arena ? v.hud + room / 2 : 150;
    this.banner.setY(mid);
    const base = w === 0 ? 'banner_win' : 'banner_lose';
    const baked = `${base}_${getLang() === 'en' ? 'en' : 'th'}`;
    const key = this.textures.exists(baked) ? baked : base;
    if ((w === 0 || w === 1) && !this.endLabel && this.textures.exists(key)) {
      this.bannerPlate.clear();
      const img = (this.bannerArt ??= this.add.image(W / 2, 0, key).setDepth(21));
      img.setTexture(key).setVisible(true).setAlpha(1);
      // the painted word is the banner: the typed one stays hidden (it still runs the slam-in tween)
      if (key === baked) this.banner.setVisible(false);
      const bw = Math.min(BANNER_W, this.view.w - 16, (room * img.width) / img.height);
      const k = bw / img.width;
      if (this.arena && w === 0) this.banner.setY(mid + 0.07 * img.height * k);
      // the ribbon's centre is 57% (victory) / 50% (defeat) down the art: the word sits there
      img.setScale(k).setPosition(W / 2, this.banner.y - ((w === 0 ? 0.57 : 0.5) - 0.5) * img.height * k);
      img.setData('k', k);
      this.banner.setData('fit', Math.min(0.78, (bw * 0.6) / Math.max(1, this.banner.width)));
    } else {
      this.bannerArt?.setVisible(false);
      drawPlate(this.bannerPlate, this.banner, w === 0 ? 'win' : w === 1 ? 'lose' : 'draw', this.view.w);
    }
    this.banner.setScale((this.banner.getData('fit') as number) ?? 1);
  }

  /** Re-label the fighters and the end banner (language change). */
  setNames(names: [string, string]) {
    hud.rename(names);
    if (this.banner?.text) {
      this.banner.setText(this.bannerText());
      this.paintPlate();
    }
    this.skillText?.setText(''); // the fading "skill used" line was drawn in the old language
  }

  play(data: PlayData, onEvent: (e: CombatEvent) => void, onDone: () => void) {
    this.idle(null);
    this.loadBanners();
    this.endLabel = data.endLabel;
    this.arena = !!data.arena;
    this.fighters.forEach((f) => f.setFlipX(f === this.fighters[1]));
    this.builds = [data.left.build, data.right.build];
    // the skill queues, HP bars, names, chips and clock are HTML around the arena now (hud.ts)
    this.strip.setBuilds(null);
    // the player's own hero wears its saved look (looks only: the fight itself never sees it)
    const seeds = [data.left.mine ? myLook(data.left.build.hero, lookSeed(data.left)) : lookSeed(data.left), lookSeed(data.right)];
    hud.begin([data.left, data.right].map((side, i) => ({ name: side.name, label: side.label, hero: side.build.hero, look: seeds[i], build: side.build, team: side.team })));
    this.said = new Set();
    this.epicShown = new Set();
    [data.left, data.right].forEach((side, i) => {
      this.show(i, side.build.hero, seeds[i], POS[i]);
    });
    this.maxHp = [...data.result.maxHp];
    this.hp = [...data.result.init.hp];
    this.sh = [...data.result.init.sh];
    this.fx = [...data.result.init.fx];
    this.fxT = [0, 0];
    this.glow = [new Map(), new Map()];
    this.chainFlash = [[], []];
    this.stripState.glow = this.glow;
    this.stripState.chainFlash = this.chainFlash;
    this.frozenUntil = [0, 0];
    this.resetJuice();
    this.ffx.clear();
    this.evs = data.result.events;
    this.trace = data.result.trace;
    this.lastTick = data.result.ticks;
    this.ei = 0;
    this.clock = 0;
    this.ending = false;
    this.onEvent = onEvent;
    this.onDone = onDone;
    this.drawQueue();
    this.playing = true;
    if (this.arena) this.startWalk();
    else this.startIntro(data);
  }

  private arena = false;
  /** the Arena's walk-in: when it starts (scene ms), 0 = nobody walks */
  private walkT0 = 0;

  /**
   * The Arena's battle start: both heroes hop in from the edges to their places while the HP bars come down and the
   * boards come up (hud.css), then "Fight!". The replay clock waits for it. Skipped with prefers-reduced-motion.
   */
  private startWalk() {
    this.endIntro();
    if (this.still) return;
    this.walkT0 = this.time.now + WALK_WAIT;
    this.hold(WALK_WAIT + WALK_MS + 420);
    const later = (ms: number, fn: () => void) => this.introTimers.push(this.time.delayedCall(ms, fn));
    for (let n = 1; n <= WALK_HOPS; n++) later(WALK_WAIT + (WALK_MS * n) / WALK_HOPS, () => fightSfx('thump', { vol: n === WALK_HOPS ? 0.6 : 0.2, pitch: 6 }));
    later(WALK_WAIT + WALK_MS, () => {
      const v = this.view;
      const go = this.add.text(W / 2, v.hud + (GROUND - v.hud) * 0.36, L('สู้!', 'FIGHT!'), { fontFamily: FONT, fontSize: '56px', fontStyle: 'bold', color: '#ffffff', stroke: '#c2304f', strokeThickness: 10 })
        .setOrigin(0.5).setDepth(44).setScale(0.4);
      this.intro.push(go);
      this.tweens.add({ targets: go, scale: 1.1, duration: 170, ease: 'Back.Out' });
      this.tweens.add({ targets: go, alpha: 0, scale: 1.4, delay: 380, duration: 200 });
      fightSfx('bell', { pitch: -4, vol: 0.7 });
      this.shake(4, 200);
    });
    later(WALK_WAIT + WALK_MS + 620, () => this.endIntro());
  }

  /** how far fighter i still has to walk (0 = in place), and how high it is in its hop */
  private walkAt(i: number): [number, number] {
    if (!this.walkT0) return [0, 0];
    const u = Math.max(0, Math.min(1, (this.time.now - this.walkT0) / WALK_MS));
    const v = this.view;
    const from = i === 0 ? v.x - HERO_H * 0.6 - POS[0] : v.x + v.w + HERO_H * 0.6 - POS[1];
    return [from * (1 - u), Math.abs(Math.sin(u * WALK_HOPS * Math.PI)) * 14];
  }

  /** intro length at the current fight speed (4x is about half) */
  private introMs(ms: number) {
    return Math.round(ms * (this.speed >= 4 ? 0.55 : this.speed >= 2 ? 0.75 : 1));
  }

  /**
   * Fight intro, fighting-game style: the two sides slam in on coloured panels (big hero, name, hero), a "VS" stamp
   * lands with a thump and a shake, then "FIGHT!" and the panels fly off. The replay clock is held meanwhile, so the
   * fight itself starts after it. Skipped with prefers-reduced-motion; Skip clears it.
   */
  private startIntro(data: PlayData) {
    this.endIntro();
    if (this.still) return;
    const T = (ms: number) => this.introMs(ms);
    const total = T(1750);
    this.hold(total + 40);
    const side = [data.left, data.right];
    const add = <O extends Phaser.GameObjects.GameObject>(o: O) => (this.intro.push(o), o);
    const later = (ms: number, fn: () => void) => this.introTimers.push(this.time.delayedCall(ms, fn));
    // dim the arena
    const shade = add(this.add.rectangle(0, 0, W, H, 0x120a2a, 0).setOrigin(0).setDepth(40));
    this.tweens.add({ targets: shade, fillAlpha: 0.62, duration: T(180) });
    const PANEL = [0x2f5f9e, 0x9e3550];
    const EDGE = [0x9fd3ff, 0xffaaaa];
    // under the HUD; names and portraits sit in the middle of each visible half
    const v = this.view;
    const top = Math.max(62, v.hud + 4);
    const bot = Math.min(top + 176, v.y + v.h - 8);
    const mid = (top + bot) / 2;
    const cx = [0.25, 0.75].map((u) => v.x + v.w * u);
    const fit = (t: Phaser.GameObjects.Text) => t.setScale(Math.min(1, (v.w / 2 - 14) / Math.max(1, t.width)));
    // the name block's sizes (larger with Large text): the lines below the title move down by what it grew
    const fTitle = this.fs(13);
    const fName = this.fs(22);
    const fSub = this.fs(14);
    const slant = 34;
    const panels = [0, 1].map((i) => {
      const g = add(this.add.graphics().setDepth(41));
      const pts = i === 0
        ? [0, top, W / 2 + slant, top, W / 2 - slant, bot, 0, bot]
        : [W / 2 + slant, top, W, top, W, bot, W / 2 - slant, bot];
      g.fillStyle(PANEL[i], 0.92);
      g.beginPath();
      g.moveTo(pts[0], pts[1]);
      for (let k = 2; k < pts.length; k += 2) g.lineTo(pts[k], pts[k + 1]);
      g.closePath();
      g.fillPath();
      g.lineStyle(3, EDGE[i], 1);
      g.strokePath();
      g.x = i === 0 ? -W : W;
      this.tweens.add({ targets: g, x: 0, duration: T(260), ease: 'Cubic.Out' });
      return g;
    });
    // the two heroes, bigger than in the fight, sliding in behind their panel
    // (a hero's art is drawn the first time it is seen: if it is not ready yet, try again a moment later)
    const portraits: (Phaser.GameObjects.Image | null)[] = [null, null];
    const portrait = (i: number, delay: number) => {
      const key = this.keys[i];
      if (portraits[i] || !key) return;
      const x = cx[i];
      const im = add(
        this.add.image(i === 0 ? -120 : W + 120, bot - 6, key + '_idle').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(HERO_S * 1.3).setFlipX(i === 1).setDepth(42),
      );
      this.tweens.add({ targets: im, x, duration: T(320), delay, ease: 'Back.Out' });
      portraits[i] = im;
    };
    [0, 1].forEach((i) => portrait(i, T(70)));
    for (const at of [T(140), T(320)]) later(at, () => [0, 1].forEach((i) => portrait(i, 0)));
    const names = [0, 1].map((i) => {
      const hero = HEROES_BY_ID[side[i].build.hero];
      const x = cx[i];
      const card = side[i].card;
      // name card (cosmetic): the title over the name, tier and badges on a strip at the panel's foot
      const extra: Phaser.GameObjects.GameObject[] = [];
      if (card?.title) {
        const t = TITLE_BY_ID[card.title];
        extra.push(fit(add(this.add.text(i === 0 ? -200 : W + 200, top + 2, L(t.name.th, t.name.en), { fontFamily: FONT, fontSize: `${fTitle}px`, color: t.color, stroke: '#1d1238', strokeThickness: 4 }).setOrigin(0.5, 0).setDepth(43))));
      }
      // Moon Points off (before MOON_START): no tier on the strip, so a card with no badges has no strip at all
      if (card && (!card.off || card.badges.some((b) => b.id !== 'tier'))) extra.push(...this.cardStrip(card, i === 0 ? -200 : W + 200, bot - 16, add));
      const nm = add(
        this.add
          .text(i === 0 ? -200 : W + 200, top + 18 + (fName - 22) * 0.5 + (card?.title ? (12 * fTitle) / 13 : 0), side[i].label ?? side[i].name, { fontFamily: FONT, fontSize: `${fName}px`, color: '#ffffff', stroke: '#1d1238', strokeThickness: 6 })
          .setOrigin(0.5)
          .setDepth(43),
      );
      const sub = add(
        this.add
          .text(i === 0 ? -200 : W + 200, top + 40 + (fName - 22) + (fSub - 14) * 0.5 + (card?.title ? (12 * fTitle) / 13 : 0), hero?.name ?? '', { fontFamily: FONT, fontSize: `${fSub}px`, color: SIDE_COLOR[i], stroke: '#1d1238', strokeThickness: 4 })
          .setOrigin(0.5)
          .setDepth(43),
      );
      fit(nm);
      this.tweens.add({ targets: [nm, sub], x, duration: T(300), delay: T(120), ease: 'Cubic.Out' });
      // the strip's parts keep their offsets from the centre while they slide in
      for (const o of extra) {
        const g = o as Phaser.GameObjects.Components.Transform & Phaser.GameObjects.GameObject;
        this.tweens.add({ targets: g, x: x + (g.getData('dx') ?? 0), duration: T(300), delay: T(140), ease: 'Cubic.Out' });
      }
      return [nm, sub, ...extra] as Phaser.GameObjects.Text[];
    });
    fightSfx('whoosh', { vol: 0.9 });
    // VS stamp
    const vs = add(
      this.add.text(W / 2, mid, 'VS', { fontFamily: FONT, fontSize: '72px', fontStyle: 'bold', color: '#ffd166', stroke: '#3a2400', strokeThickness: 10 })
        .setOrigin(0.5)
        .setDepth(44)
        .setScale(3)
        .setAlpha(0),
    );
    later(T(420), () => {
      this.tweens.add({ targets: vs, scale: 1, alpha: 1, duration: T(170), ease: 'Quad.In' });
      later(T(170), () => {
        this.shake(7, 320);
        fightSfx('thump');
        fightSfx('bell', { pitch: -4, vol: 0.7 });
        const flash = add(this.add.rectangle(0, 0, W, H, 0xffffff, 0.55).setOrigin(0).setDepth(45));
        this.tweens.add({ targets: flash, fillAlpha: 0, duration: T(260) });
        portraits.forEach((im) => im && this.tweens.add({ targets: im, y: im.y - 8, duration: T(120), yoyo: true, ease: 'Quad.Out' }));
      });
    });
    // FIGHT! and everything flies off
    later(T(1200), () => {
      this.tweens.add({ targets: vs, scale: 0.4, alpha: 0, duration: T(160) });
      panels.forEach((g, i) => this.tweens.add({ targets: g, x: i === 0 ? -W : W, duration: T(260), ease: 'Cubic.In' }));
      portraits.forEach((im, i) => im && this.tweens.add({ targets: im, x: i === 0 ? -140 : W + 140, duration: T(260), ease: 'Cubic.In' }));
      names.flat().forEach((t) => this.tweens.add({ targets: t, alpha: 0, duration: T(160) }));
      this.tweens.add({ targets: shade, fillAlpha: 0, duration: T(300) });
      const go = add(
        this.add.text(W / 2, mid, L('สู้!', 'FIGHT!'), { fontFamily: FONT, fontSize: '64px', fontStyle: 'bold', color: '#ffffff', stroke: '#c2304f', strokeThickness: 10 })
          .setOrigin(0.5)
          .setDepth(44)
          .setScale(0.4),
      );
      this.tweens.add({ targets: go, scale: 1.15, duration: T(180), ease: 'Back.Out' });
      this.tweens.add({ targets: go, alpha: 0, scale: 1.4, delay: T(380), duration: T(220) });
      fightSfx('whoosh', { pitch: 4 });
      this.shake(4, 200);
    });
    later(total, () => this.endIntro());
  }

  /**
   * The VS intro's rank strip: a dark pill with the tier's moon, the tier name and up to 3 badge diamonds. Parts are
   * placed around `x` (their offset kept in data 'dx'), so the caller can slide them in together.
   */
  private cardStrip(card: NameCard, x: number, y: number, add: <O extends Phaser.GameObjects.GameObject>(o: O) => O) {
    const out: Phaser.GameObjects.GameObject[] = [];
    const off = !!card.off;
    const label = this.add.text(0, y, off ? '' : rankName(card, L), { fontFamily: FONT, fontSize: `${this.fs(13, 17)}px`, color: card.tier === 'king' ? '#ffd572' : '#ffe3a3' }).setOrigin(0, 0.5).setDepth(44);
    // the badge diamonds grow with their number, as far as the 26-tall strip holds them
    const bk = this.fs(8, 9.5) / 8;
    const bw = 18 * bk;
    // the strip already shows the tier: its badge would only repeat it
    const badges = card.badges.filter((b) => b.id !== 'tier');
    // off: badges only (no moon, no tier name)
    const lead = off ? -8 : 26 + label.width;
    const wide = lead + (badges.length ? 8 + badges.length * (bw + 6) : 0);
    const left = -wide / 2;
    const pill = add(this.add.graphics().setDepth(43));
    pill.fillStyle(0x150e27, 0.82);
    pill.fillRoundedRect(left - 8, y - 13, wide + 16, 26, 13);
    pill.setData('dx', 0);
    out.push(pill);
    if (!off) {
      const moon = add(this.moonPhase(card.tier, 8).setDepth(44));
      moon.y = y;
      moon.setData('dx', left + 8);
      out.push(moon);
      add(label).setData('dx', left + 24);
      out.push(label);
    } else label.destroy();
    badges.forEach((b, k) => {
      const cx = left + lead + 8 + k * (bw + 6) + bw / 2;
      const d = add(this.add.rectangle(0, y, bw * 0.8, bw * 0.8, Phaser.Display.Color.HexStringToColor(BADGE_INFO[b.id].color).color).setAngle(45).setStrokeStyle(2, 0x150e27).setDepth(44));
      d.setData('dx', cx);
      out.push(d);
      const txt = b.v;
      {
        const t = add(this.add.text(0, y, txt, { fontFamily: FONT, fontSize: `${(txt.length > 3 ? 7 : 8) * bk}px`, fontStyle: 'bold', color: '#150e27' }).setOrigin(0.5).setDepth(45));
        t.setData('dx', cx);
        out.push(t);
      }
    });
    // every part starts at its offset from `x` (off screen); the pill was drawn around 0, so its x is the centre
    for (const o of out) (o as unknown as Phaser.GameObjects.Components.Transform).x = x + ((o.getData('dx') as number) ?? 0);
    return out;
  }

  /** a moon phase for a tier (the same phases as the CSS emblems): a lit disc and a dark disc over part of it */
  private moonPhase(tier: TierId, r: number) {
    const g = this.add.graphics();
    const lit = Phaser.Display.Color.HexStringToColor(TIER_BY_ID[tier].color).color;
    if (tier === 'blood' || tier === 'king') {
      g.fillStyle(lit, 0.35);
      g.fillCircle(0, 0, r + 3);
    }
    g.fillStyle(lit, 1);
    g.fillCircle(0, 0, r);
    const cut: Partial<Record<TierId, number>> = { crescent: 0.55, half: 1, waxing: 1.45 };
    const c = cut[tier];
    if (c !== undefined) {
      // the dark side: a disc shifted right (crescent: most of it dark; waxing: a thin dark rim)
      g.fillStyle(0x150e27, 1);
      if (tier === 'half') g.fillRect(0, -r, r, r * 2);
      else g.fillCircle(r * c, 0, r);
    }
    if (tier === 'king') {
      g.lineStyle(2, 0xff5f7e, 1);
      g.strokeCircle(0, 0, r + 1);
    }
    return g;
  }

  /** remove the intro (done, skipped, or a new fight) */
  private endIntro() {
    if (this.walkT0) {
      this.walkT0 = 0;
      this.fighters.forEach((f) => f.setY(GROUND));
    }
    this.introTimers.forEach((t) => t.remove(false));
    this.introTimers = [];
    this.intro.forEach((o) => {
      this.tweens.killTweensOf(o);
      o.destroy();
    });
    this.intro = [];
  }

  skip() {
    if (!this.playing) return;
    this.endIntro();
    this.koReset();
    this.quiet = true;
    hud.setQuiet(true);
    hud.skipCut();
    while (this.ei < this.evs.length) this.handle(this.evs[this.ei++]);
    this.quiet = false;
    hud.setQuiet(false);
    this.clock = this.evs.at(-1)?.t ?? 0;
    this.fxl.clear();
    this.holdUntil = this.stopUntil = this.slowUntil = 0;
    this.ffx.settle();
    const end = this.evs.at(-1);
    if (end?.type === 'end') combatSfx(end, 0); // skipped to the end: still play the KO and the result jingle
  }

  update(_t: number, delta: number) {
    const t = this.time.now;
    // hit-stop: the picture almost stops; kill slow-mo: 0.3x
    const vr = t < this.stopUntil ? 0.04 : t < this.slowUntil ? 0.3 : 1;
    const vdt = Math.min(delta, 60) * vr;
    this.vnow += vdt;
    this.life.update(t, delta);
    this.fxl.update(vdt);
    this.updateShake(t);
    this.applyKoCam();
    this.danger.update(t, delta, this.hp[0] / Math.max(1, this.maxHp[0]), this.playing);
    if (!this.playing) {
      this.heroIdle.update(t, delta);
      return;
    }
    // the replay clock waits while a shot is in flight or a hit-stop holds (events stay in step with the picture)
    const run = t >= this.holdUntil && t >= this.stopUntil;
    if (run) this.clock += (delta * vr * this.speed) / 100; // 100ms per tick at 1x
    while (this.ei < this.evs.length && this.evs[this.ei].t <= this.clock && this.time.now >= this.holdUntil && this.time.now >= this.stopUntil)
      this.handle(this.evs[this.ei++]);
    this.drawQueue();
    this.drawLocks();
    const lastT = this.evs.at(-1)?.t ?? 0;
    hud.frame({
      clock: this.clock, hp: this.hp, maxHp: this.maxHp, sh: this.sh, fx: this.fx, fxT: this.fxT,
      frozen: this.stripState.frozen, dead: this.dead, ratio: this.stripState.ratio, lastT,
    });
    const now = this.vnow;
    this.fighters.forEach((f, i) => {
      const key = this.keys[i];
      if (!key || this.dead[i]) return;
      const frozen = this.stripState.frozen[i];
      if (this.poseKind[i] && now > this.poseUntil[i] && !frozen) {
        this.poseKind[i] = null;
        f.setTexture(key + '_idle');
      }
      // soft mochi breathing (squash and stretch around the feet): stops while frozen, half speed when slowed
      this.bph[i] += (vdt * (frozen ? 0 : this.slowed[i] ? 0.5 : 1)) / 300;
      const b = Math.sin(this.bph[i] + i * 1.7);
      let sx = 1 + b * 0.012;
      let sy = 1 - b * 0.02;
      let x = POS[i];
      const dir = i === 0 ? 1 : -1;
      // anticipation: the caster squashes down (scaleY 0.9)
      const at = now - this.anticT0[i];
      if (at >= 0 && at < this.anticMs[i]) {
        const e = at / this.anticMs[i];
        sy *= 1 - 0.1 * e;
        sx *= 1 + 0.06 * e;
        x -= dir * 3 * e;
      }
      // fire: stretch up (scaleY 1.1) and lunge at the enemy
      const lt = now - this.lungeT0[i];
      if (lt >= 0 && lt < 280) {
        const u = lt / 280;
        sy *= 1 + 0.1 * (1 - u) * (1 - u);
        sx *= 1 - 0.05 * (1 - u) * (1 - u);
        x += dir * 24 * Math.sin(Math.PI * Math.min(1, lt / 200));
      }
      // knockback: squash 1.15 / 0.85 for 60ms, pushed away 6-12, springs back over 200ms
      const kt = now - this.knockT0[i];
      if (kt >= 0 && kt < 260) {
        if (kt < 60) {
          const e = kt / 60;
          sx *= 1 + 0.15 * e;
          sy *= 1 - 0.15 * e;
          x -= dir * this.knockAmp[i] * e;
        } else {
          const u = (kt - 60) / 200;
          const w = (1 - u) * Math.cos(u * Math.PI * 1.5);
          sx *= 1 + 0.15 * w;
          sy *= 1 - 0.15 * w;
          x -= dir * this.knockAmp[i] * (1 - u) * (1 - u);
        }
      }
      // frozen: a tiny shiver inside the ice
      if (frozen) x += Math.sin(now / 22) * 0.5;
      if (this.still) x = POS[i];
      const [away, hop] = this.walkAt(i);
      f.setScale(HERO_S * sx, HERO_S * sy).setX(x + away);
      if (this.walkT0) f.setY(GROUND - hop);
    });
    for (let s = 0; s < 2; s++) {
      const st = this.fstate[s];
      const fx = this.fx[s];
      st.frozen = this.stripState.frozen[s];
      st.burning = !!fx && fx.b > 0;
      st.slowed = this.slowed[s];
      st.shield = this.sh[s] > 0;
      st.thorns = !!fx && fx.th > 0;
      st.dead = this.dead[s];
    }
    this.ffx.update(vdt, this.fighters, this.fstate, this.speed);
    if (this.ei >= this.evs.length && !this.ending) {
      this.ending = true;
      this.time.delayedCall((this.arena ? 900 : 1400) + this.endDelay, () => {
        this.playing = false;
        this.onDone?.();
      });
    }
  }

  /** Short cast / hit pose, then back to the idle loop. Ignored once the fighter is down. */
  private pose(side: number, kind: 'cast' | 'hit') {
    const key = this.keys[side];
    if (!key || this.dead[side]) return;
    const now = this.vnow;
    if (kind === 'hit' && this.poseKind[side] === 'cast' && now < this.poseUntil[side]) return; // casting wins
    this.poseKind[side] = kind;
    this.poseUntil[side] = now + this.dur(kind === 'cast' ? 380 : 300);
    this.fighters[side].setTexture(`${key}_${kind}`);
  }

  private dur(ms: number) {
    return ms / Math.max(1, this.speed * 0.6);
  }

  /** status words over a fighter ("Frozen!", "Power 3"): small pooled numbers in the status colour */
  private float(side: number, text: string, color: string, force = false) {
    if (this.quiet) return;
    // at most one status word per fighter every 350–550ms (real time, longer when faster), and the same word not
    // again within a second ("ติดไฟ ติดไฟ"): words are for reading, the numbers carry the action
    const now = this.time.now;
    if (!force && now - this.lastStatus[side] < 250 + 75 * this.speed) return;
    if (!force && text === this.lastWord[side] && now - this.lastStatus[side] < 1000) return;
    this.lastStatus[side] = now;
    this.lastWord[side] = text;
    this.ffx.number(side, text, 'status', 0.72, false, color);
  }

  /** hold scale at the current speed: holds and hit-stops shrink at 2x and mostly vanish at 4x */
  private hs() {
    return this.speed >= 4 ? 0.3 : this.speed >= 2 ? 0.6 : 1;
  }

  /**
   * An ultimate as a moment of its own: the arena darkens, the camera pushes in on the caster, a glow and speed lines
   * in its line's colour charge up (the cut-in shows the ultimate's name), then the release: a flash, a shockwave
   * rolling to the foe, a shake, and the camera pulls back. Looks only: the replay clock waits for it (`hold`).
   * Returns how long the replay waits. `quick` (4x): only the release, no wait.
   */
  private ultMoment(side: number, hero: string, quick = false): number {
    const charge = quick ? 0 : this.ultCharge();
    // a highlight (owner 2026-12-03): real time at every fight speed, never shortened at 2x or 4x
    const land = quick ? 220 : ULT_LAND;
    const total = charge + land;
    if (!quick) this.hold(total);
    const line = HEROES_BY_ID[hero]?.line ?? 'none';
    const col = LINE_HEX[line] ?? 0xffd166;
    // every object of this moment, so the cleanup at the end removes them all (from the scene and from `intro`)
    const made: Phaser.GameObjects.GameObject[] = [];
    const keep = <T extends Phaser.GameObjects.GameObject>(o: T) => (this.intro.push(o), made.push(o), o);
    const later = (ms: number, fn: () => void) => this.introTimers.push(this.time.delayedCall(ms, fn));
    const v = this.view;
    const cx = POS[side];
    const cy = GROUND - HERO_H * 0.5;
    const foe = POS[1 - side];
    // the arena darkens behind the fighters (they stay lit: depth 2)
    const dim = keep(this.add.rectangle(v.x - 200, v.y - 200, v.w + 400, v.h + 400, 0x0c0620, 0).setOrigin(0).setDepth(1.5));
    this.tweens.add({ targets: dim, fillAlpha: quick ? 0.35 : 0.62, duration: quick ? 80 : 180, ease: 'Quad.Out' });
    // a glow behind the caster and speed lines streaming in to it (both in its line's colour)
    const glow = keep(this.add.graphics().setDepth(1.8).setPosition(cx, cy).setBlendMode(Phaser.BlendModes.ADD));
    for (let r = 120; r > 0; r -= 12) glow.fillStyle(col, 0.05 + (1 - r / 120) * 0.12).fillCircle(0, 0, r);
    glow.setScale(0.2).setAlpha(0);
    this.tweens.add({ targets: glow, scale: 1, alpha: 1, duration: Math.max(120, charge * 0.6), ease: 'Back.Out' });
    let pulse: Phaser.Tweens.Tween | null = null;
    if (!this.still && !quick) {
      pulse = this.tweens.add({ targets: glow, scale: 1.12, duration: 160, yoyo: true, repeat: -1, delay: charge * 0.6, ease: 'Sine.InOut' });
      const lines = keep(this.add.graphics().setDepth(1.7).setPosition(cx, cy).setBlendMode(Phaser.BlendModes.ADD));
      const n = 22;
      let rot = 0;
      const draw = () => {
        if (!lines.active) return;
        lines.clear();
        rot += 0.07;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + rot + Math.sin(i * 7.3) * 0.2;
          const r0 = 70 + ((i * 37 + rot * 300) % 90);
          lines.lineStyle(i % 3 ? 2 : 3.5, i % 2 ? col : 0xffffff, 0.55);
          lines.lineBetween(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a) * (r0 + 46), Math.sin(a) * (r0 + 46));
        }
      };
      const spin = this.time.addEvent({ delay: 33, loop: true, callback: draw });
      this.introTimers.push(spin);
      later(charge, () => {
        spin.remove(false);
        this.tweens.add({ targets: lines, alpha: 0, duration: 120 });
      });
      // no camera push-in (owner 2026-12-03: the zoom hid the fight); the banner (hud.cutIn) is the moment
      this.pose(side, 'cast');
      this.fxl.ult(hero, 'charge', cx, cy, foe, side === 0 ? 1 : -1, col, charge);
      fightSfx('whoosh', { pitch: -8 });
      later(charge * 0.5, () => fightSfx('sizzle', { pitch: 4, vol: 0.6 }));
    }
    // the release: flash, shockwave to the foe, shake, the camera back
    later(charge, () => {
      // a light flash: the ultimate's own hit stays visible under it
      const flash = keep(this.add.rectangle(v.x - 200, v.y - 200, v.w + 400, v.h + 400, 0xffffff, quick ? 0.25 : 0.38).setOrigin(0).setDepth(24));
      this.tweens.add({ targets: flash, fillAlpha: 0, duration: quick ? 160 : 320, ease: 'Quad.Out' });
      const wave = keep(this.add.graphics().setDepth(1.9).setPosition(cx, cy));
      wave.lineStyle(10, col, 0.9).strokeCircle(0, 0, 40).lineStyle(4, 0xffffff, 0.9).strokeCircle(0, 0, 40);
      this.tweens.add({ targets: wave, x: foe, scale: 3.4, alpha: 0, duration: land + 120, ease: 'Cubic.Out' });
      // the charge pulse stops first, so only the release tween moves the glow
      pulse?.remove();
      pulse = null;
      this.tweens.add({ targets: glow, scale: 1.8, alpha: 0, duration: land, ease: 'Quad.Out' });
      this.tweens.add({ targets: dim, fillAlpha: 0, duration: land, delay: land * 0.4, ease: 'Quad.In' });
      this.shake(quick ? 4 : 9, quick ? 180 : 380);
      this.fxl.ult(hero, 'land', cx, cy, foe, side === 0 ? 1 : -1, col, land);
      fightSfx('thump', { pitch: -4 });
      if (!quick) fightSfx('crack', { pitch: -10, vol: 0.8 });
    });
    later(total + 400, () => {
      pulse?.remove();
      for (const o of made) {
        this.tweens.killTweensOf(o);
        if (o.active) o.destroy();
      }
      this.intro = this.intro.filter((o) => !made.includes(o));
    });
    return total;
  }

  /** how long an ultimate charges before it lands (ms): the same at every fight speed, a highlight */
  private ultCharge() {
    return ULT_CHARGE;
  }

  /** pause the replay clock for ms (a shot in flight); the picture keeps moving */
  private hold(ms: number) {
    if (this.quiet || ms <= 0) return;
    this.holdUntil = Math.max(this.holdUntil, this.time.now + ms);
  }

  /** hit-stop: replay clock and picture freeze for ms; slow = then slow-mo 0.3x for that long (kill blow) */
  private hitStop(ms: number, slow = 0) {
    if (this.quiet || ms <= 0) return;
    const t = this.time.now;
    this.stopUntil = Math.max(this.stopUntil, t + ms);
    if (slow > 0) this.slowUntil = Math.max(this.slowUntil, this.stopUntil + slow);
  }

  /** decaying camera shake, amplitude in world units (skipped with prefers-reduced-motion) */
  private shake(amp: number, ms: number) {
    if (this.quiet || this.still) return;
    const t = this.time.now;
    const left = this.shDur > 0 ? Math.max(0, 1 - (t - this.shT0) / this.shDur) * this.shAmp : 0;
    if (amp < left) return; // a bigger shake is still running
    this.shT0 = t;
    this.shDur = ms;
    this.shAmp = amp;
  }

  private updateShake(t: number) {
    const cam = this.cameras.main;
    if (this.shDur <= 0) return;
    const p = (t - this.shT0) / this.shDur;
    const [bx, by] = this.koScroll();
    if (p >= 1 || this.still) {
      this.shDur = 0;
      cam.setScroll(bx, by);
      return;
    }
    const a = this.shAmp * (1 - p) * (1 - p);
    cam.setScroll(bx + (Math.random() * 2 - 1) * a, by + (Math.random() * 2 - 1) * a * 0.7);
  }

  /** camera scroll that keeps the KO point centred at zoom koK (the plain shot at normal zoom) */
  private koScroll(): [number, number] {
    const v = this.view;
    if (this.koK <= 1.001) return [v.x, v.y];
    const vw = v.w / this.koK;
    const vh = v.h / this.koK;
    return [Phaser.Math.Clamp(this.koX - vw / 2, v.x, v.x + v.w - vw), Phaser.Math.Clamp(this.koY - vh / 2, v.y, v.y + v.h - vh)];
  }

  /** zoom + scroll for the KO close-up (only touches the camera while it is, or was just, zoomed) */
  private applyKoCam() {
    const on = this.koK > 1.001;
    if (!on && !this.koCam) return;
    const cam = this.cameras.main;
    cam.setZoom(this.px * this.koK);
    if (this.shDur <= 0) cam.setScroll(...this.koScroll());
    this.koCam = on;
  }

  /**
   * The final blow: the camera closes in on the fighter going down (KO_ZOOM at most) while the slow-mo runs, with a "K.O."
   * stamp; the end event then waits for it before the result banner (koOut zooms back out first).
   */
  private koZoom(s: number) {
    if (this.quiet || this.still) return;
    // both went down on the same blow: one shot of the middle, one "DOUBLE K.O." (never two stamps)
    if (this.koActive) {
      this.tweens.add({ targets: this, koX: W / 2, duration: 220, ease: 'Cubic.Out' });
      const t = this.koText;
      if (t?.active) {
        this.tweens.killTweensOf(t);
        t.setText(L('น็อคคู่!', 'DOUBLE K.O.!')).setPosition(W / 2, t.y).setScale(1.5).setAlpha(0);
        this.tweens.add({ targets: t, scale: 1, alpha: 1, duration: 200, ease: 'Back.Out' });
      }
      return;
    }
    this.koActive = true;
    // as close as both fighters fit, toward the one going down
    const v = this.view;
    // (the one going down falls outward: it needs more room on its side)
    const [left, right] = s === 0 ? [FALLEN, KO_SIDE] : [KO_SIDE, FALLEN];
    const span = POS[1] - POS[0] + left + right;
    const k = Math.max(1, Math.min(KO_ZOOM, v.w / span));
    const vw = v.w / k;
    const vh = v.h / k;
    const lo = POS[1] + right - vw / 2;
    const hi = POS[0] - left + vw / 2;
    this.koX = Phaser.Math.Clamp(POS[s] + (s === 0 ? 30 : -30), Math.min(lo, hi), Math.max(lo, hi));
    this.koY = GROUND - HERO_H * 0.55;
    this.tweens.add({ targets: this, koK: k, duration: 260, ease: 'Cubic.Out' });
    // inside the close-up shot: never above the top edge or past a side
    const sx = Phaser.Math.Clamp(this.koX - vw / 2, v.x, v.x + v.w - vw);
    const sy = Phaser.Math.Clamp(this.koY - vh / 2, v.y, v.y + v.h - vh);
    const kx = Phaser.Math.Clamp(POS[s], sx + 70, sx + vw - 70);
    // under the HUD too (it covers the same part of the screen at any zoom)
    const ky = Math.max(sy + (v.hud - v.y) / k + 22, this.koY - 52);
    const ko = this.add
      .text(kx, ky, L('น็อค!', 'K.O.!'), { fontFamily: FONT, fontSize: '36px', fontStyle: 'bold', color: '#ffe066', stroke: '#8a1030', strokeThickness: 8 })
      .setOrigin(0.5)
      .setDepth(23)
      .setScale(1.7)
      .setAlpha(0);
    this.intro.push(ko); // cleared with the intro objects (next fight / skip)
    this.koText = ko;
    this.tweens.add({ targets: ko, scale: 1, alpha: 1, duration: 200, ease: 'Back.Out' });
    fightSfx('crack', { pitch: -6 });
  }

  /** back to the normal shot */
  private koOut() {
    if (!this.koActive) return;
    this.koActive = false;
    this.tweens.add({ targets: this, koK: 1, duration: 420, ease: 'Cubic.InOut' });
    // the stamp makes room for the result banner
    if (this.koText?.active) this.tweens.add({ targets: this.koText, alpha: 0, y: this.koText.y - 16, duration: 300 });
  }

  private koReset() {
    this.tweens.killTweensOf(this);
    this.koActive = false;
    this.koK = 1;
    this.endDelay = 0;
    this.koCam = true; // one more applyKoCam puts the zoom back
    this.applyKoCam();
  }

  private resetJuice() {
    this.holdUntil = this.stopUntil = this.slowUntil = 0;
    this.shDur = 0;
    this.endIntro();
    this.koReset();
    this.cameras.main.setScroll(this.view.x, this.view.y);
    this.anticT0 = [-1e9, -1e9];
    this.lungeT0 = [-1e9, -1e9];
    this.knockT0 = [-1e9, -1e9];
    this.castChain = [0, 0];
    this.chainTick = [-1, -1];
    this.chainN = [0, 0];
    this.castHits = [0, 0];
  }

  /** knock fighter i back by amp (world units) with a squash */
  private knock(i: number, amp: number) {
    this.knockT0[i] = this.vnow;
    this.knockAmp[i] = amp;
  }

  private handle(e: CombatEvent) {
    this.hp = [...e.s.hp];
    this.sh = [...e.s.sh];
    if (e.s.fx) {
      this.fx = [...e.s.fx];
      this.fxT = [e.t, e.t];
    }
    switch (e.type) {
      case 'cast': {
        const d = SKILLS[e.skill];
        if (!e.echo) this.casts[e.side]++;
        this.glow[e.side].set(e.idx, e.t + 5);
        this.castHits[e.side] = 0;
        this.castChain[e.side] = 0;
        if (!this.quiet) {
          this.pose(e.side, 'cast');
          const inst = this.builds[e.side]?.skills[e.idx];
          const label = `${e.side === 0 ? '▶ ' : ''}${inst ? nodeOf(inst).name : d.name} Lv${e.lv}${e.star3 ? L(' ★★★ ซ้ำ', ' ★★★ echo') : e.echo ? L(' (ซ้ำ)', ' (echo)') : ''}${e.epic ? L(' ◆ มหากาพย์', ' ◆ EPIC') : ''}${e.side === 1 ? ' ◀' : ''}`;
          this.skillText.setText(label).setColor(SIDE_COLOR[e.side]).setAlpha(1);
          // between the two fighters' own words
          this.skillText.setScale(Math.min(1, ((POS[1] - POS[0]) * 0.8) / Math.max(1, this.skillText.width)));
          this.tweens.killTweensOf(this.skillText);
          this.tweens.add({ targets: this.skillText, alpha: 0, delay: this.dur(500), duration: this.dur(400) });
          const lead = e.from !== undefined ? this.chain(e.side, e.from, e.idx, e.t) : 0;
          if (e.from !== undefined && e.side === 0) this.say('combo');
          this.castFx(e, lead);
          // the depth moments get their own word over the caster: the ★★★ echo (gold) and an epic branch (purple)
          if (e.star3) {
            this.ffx.number(e.side, L('★★★ ซ้ำ!', '★★★ ECHO!'), 'status', 0.8, false, '#ffd34d');
            this.fxl.starburst(this.fighters[e.side].x, CHEST - 30, 1.1);
          } else if (e.epic && !e.echo && !this.epicShown.has(`${e.side}:${e.idx}`)) {
            // an epic branch announces itself once per fight (its cast label keeps the ◆ every time)
            this.epicShown.add(`${e.side}:${e.idx}`);
            this.ffx.number(e.side, L('◆ มหากาพย์!', '◆ EPIC!'), 'status', 0.85, false, '#d9b8ff');
            this.fxl.starburst(this.fighters[e.side].x, CHEST - 30, 0.8);
          }
        }
        break;
      }
      case 'damage':
        if (!this.quiet) this.impact(e);
        break;
      case 'shield':
        if (!this.quiet) this.ffx.number(e.side, `+${e.amount} ${L('โล่', 'shield')}`, 'shield', 0.85);
        break;
      case 'heal':
        if (!this.quiet) {
          this.ffx.number(e.side, `+${e.amount}`, 'heal', 1.05);
          this.fxl.heal(this.fighters[e.side].x, CHEST);
          fightSfx('heal');
        }
        break;
      case 'status': {
        const map: Record<string, [string, string]> = {
          freeze: [e.value > 0 ? L('แช่แข็ง!', 'Frozen!') : L('ต้านได้', 'Resisted'), '#aee6ff'],
          slow: [L('ช้าลง', 'Slowed'), '#aee6ff'],
          burn: [L('ติดไฟ', 'Burning'), '#ff9933'],
          grow: [`${L('พลัง', 'Power')} ${e.value}`, '#ffd166'],
          charge: [`x${e.value}`, '#ffd166'],
          thorns: [L('หนาม', 'Thorns'), '#c9a0ff'],
          steadfast: [L('ใจเหล็ก', 'Iron Will'), '#ffffff'],
          rage: [L('คลั่ง!', 'Rage!'), '#ff4444'],
          dodge: [`${L('หลบ', 'Dodge')} ${e.value}`, '#b6f0c8'],
          evade: [L('หลบได้!', 'Dodged!'), '#b6f0c8'],
          sure: [L('👁 หลบไม่ได้!', '👁 Undodgeable!'), '#ffe08a'],
          shake: [L('สลัดการคุม!', 'Shook it off!'), '#aaffcc'],
          poison: [L('ติดพิษ', 'Poisoned'), '#c49cff'],
          haste: [`${L('เร่ง', 'Haste')} +${e.value}%`, '#ffd166'],
          wound: [L('แผลลึก', 'Wounded'), '#ff7b5c'],
          cleanse: [e.value > 0 ? `${L('ชำระล้าง', 'Cleansed')} ${e.value}` : L('ไม่มีดีบัฟ', 'No debuffs'), '#aaffcc'],
          dispel: [e.value > 0 ? `${L('สลายบัฟ', 'Dispelled')} ${e.value}!` : L('ไม่มีบัฟให้ลบ', 'Nothing to dispel'), '#c9a0ff'],
          delay: [e.value > 0 ? `${L('ถอยเวลา', 'Delayed')} ${(e.value / 10).toFixed(1)}${L(' วิ', 's')}` : L('ต้านได้', 'Resisted'), '#b8a0ff'],
        };
        const [txt, col] = map[e.status] ?? [e.status, '#ffffff'];
        this.float(e.side, txt, col);
        if (e.status === 'thorns' && !this.quiet) this.ffx.thornFlash(e.side);
        if (e.status === 'freeze' && e.value > 0) {
          this.frozenUntil[e.side] = Math.max(this.frozenUntil[e.side], e.t + e.value);
          if (e.side === 1 && e.value >= 15) this.say('frozen');
        }
        if ((e.status === 'cleanse' || e.status === 'shake') && e.value > 0) this.frozenUntil[e.side] = Math.min(this.frozenUntil[e.side], e.t);
        if (e.status === 'delay' && e.value > 0) this.delayUntil[e.side] = e.t + Math.max(8, Math.min(20, e.value));
        break;
      }
      case 'fatigue':
        if (!this.quiet) this.skillText.setText(`${L('เหนื่อยล้า', 'Fatigue')} -${e.amount}`).setColor('#cccccc').setAlpha(1);
        break;
      case 'ult': {
        const h = HEROES_BY_ID[e.hero];
        if (!this.quiet && h) {
          // the ultimate moment (ultMoment): the replay waits while it charges and lands, at normal speed even at 2x
          // and 4x (owner 2026-12-03: a highlight, not sped up)
          const ms = this.ultMoment(e.side, e.hero);
          if (ms) {
            // the name card sweeps across while it charges and is gone when the release lands
            hud.cutIn(e.side, this.ultCharge());
          } else {
            this.ultMoment(e.side, e.hero, true);
            this.skillText.setText(`★ ${h.ult.name} ★`).setColor('#ffd166').setAlpha(1).setScale(1.25);
            this.tweens.killTweensOf(this.skillText);
            this.tweens.add({ targets: this.skillText, alpha: 0, scale: 1, delay: this.dur(900), duration: this.dur(500) });
          }
          this.pose(e.side, 'cast');
          this.float(e.side, L('ท่าไม้ตาย!', 'Ultimate!'), '#ffd166', true);
        }
        break;
      }
      case 'end': {
        const w = e.winner;
        this.endWinner = w;
        const cheer = () => {
          if (w !== 0 || this.quiet) return;
          this.life.cheer();
          confetti(this, POS[0], GROUND - HERO_H - 10, Math.round(46 * perf().confetti));
          this.time.delayedCall(180, () => confetti(this, W / 2, 150, Math.round(30 * perf().confetti)));
        };
        const showBanner = () => {
          this.banner.setText(this.bannerText()).setColor(w === 0 ? '#3fbf6a' : w === 1 ? '#ff5a72' : '#8f86b8').setStroke('#3a2b48', 6);
          this.paintPlate();
          const fit = (this.banner.getData('fit') as number) ?? 1;
          const art = this.bannerArt?.visible ? this.bannerArt : null;
          if (art && !this.quiet && !this.still) {
            // the banner art slams in: from big and clear down onto the arena, then a thump
            const k = art.getData('k') as number;
            art.setScale(k * 1.8).setAlpha(0);
            this.banner.setScale(fit * 1.8).setAlpha(0);
            this.tweens.add({ targets: art, scale: k, alpha: 1, duration: 190, ease: 'Quad.In' });
            this.tweens.add({
              targets: this.banner, scale: fit, alpha: 1, duration: 190, ease: 'Quad.In',
              onComplete: () => {
                this.shake(6, 280);
                fightSfx('thump');
              },
            });
          } else {
            this.banner.setScale(0.5 * fit);
            this.bannerPlate.setScale(0.5);
          }
          cheer();
          if (!art || this.quiet || this.still) {
            this.banner.setAlpha(1);
            this.tweens.add({ targets: this.banner, scale: fit, duration: 250, ease: 'Back.Out' });
            this.tweens.add({ targets: this.bannerPlate, scale: 1, duration: 250, ease: 'Back.Out' });
          }
        };
        if (this.koActive && !this.quiet) {
          // the KO close-up: let the slow-mo play out, pull the camera back, then the result
          const wait = Math.max(0, this.slowUntil - this.time.now) + 120;
          this.endDelay = wait + 420;
          this.time.delayedCall(wait, () => {
            this.koOut();
            this.time.delayedCall(380, showBanner);
          });
        } else showBanner();
        ([0, 1] as Side[]).forEach((s) => {
          if (w !== -1 && s !== w) {
            const f = this.fighters[s];
            const key = this.keys[s];
            if (!key) return;
            this.dead[s] = true;
            f.setTexture(key + '_hit').setScale(HERO_S).setTint(0xa49cbc);
            this.tweens.add({ targets: f, x: this.fallX(s), angle: s === 0 ? -84 : 84, alpha: 0.85, duration: 380, ease: 'Bounce.easeOut' });
          }
        });
        break;
      }
    }
    hud.event(e);
    if (!this.quiet) combatSfx(e, 0, true);
    this.onEvent?.(e);
  }

  /**
   * A chain fired (cast set off by neighbour `from`): a star-thread runs along the skill strip from the source icon
   * to the chained one (120ms), a pastel ring bursts on it, and the "CHAIN ×N" popup over the fighter counts up.
   * Each step: +2 semitones on the chain note, +15% popup size, +20ms hit-stop on its hits (capped at ×5).
   * Returns the lead time (ms) before the chained skill itself goes off.
   */
  private chain(side: Side, from: number, idx: number, t: number) {
    const sk = this.builds[side]?.skills;
    const a = sk?.[from]?.id;
    const b = sk?.[idx]?.id;
    if (!a || !b || !SKILLS[a] || !SKILLS[b]) return 0;
    const n = this.chainTick[side] === t ? this.chainN[side] + 1 : 2;
    this.chainTick[side] = t;
    this.chainN[side] = n;
    this.castChain[side] = n;
    const k = Math.min(5, n);
    this.chainFlash[side] = [...this.chainFlash[side].filter((f) => f.until > t), { a: from, b: idx, until: t + 8 }];
    const beam = 120 * this.hs();
    this.strip.chain(side, from, idx, this.vnow, beam);
    chainPopup(side, a, b, (POS[side] - this.view.x) / this.view.w, (GROUND - HERO_H + 2 - this.view.y) / this.view.h, this.dur(1300), n);
    fightSfx('chain', { pitch: 2 * (k - 2), vol: 0.8 + 0.1 * (k - 2) });
    return beam;
  }

  /**
   * A hit lands (damage event, target = e.side). Hit-stop scaled by damage (40 / 70 / 120ms, kill blow 180ms + 0.3x
   * slow-mo 400ms, +20ms per chain step), decaying shake (2 / 4 / 8), knockback 6-12 + squash, white → pink flash,
   * a big popping number and a squish / thump / bell. Burn ticks sizzle, thorns prick back in pink.
   */
  private impact(e: Extract<CombatEvent, { type: 'damage' }>) {
    const s = e.side;
    const total = e.amount + e.blocked;
    if (total <= 0) return;
    const att = 1 - s;
    const hs = this.hs();
    const kill = e.s.hp[s] <= 0 && e.amount > 0;
    const x = this.fighters[s].x;
    if (e.blocked > 0) {
      this.ffx.wobble(s, e.blocked / Math.max(1, this.maxHp[s] * 0.15));
      this.ffx.number(s, `(${e.blocked})`, 'blocked', 0.8);
    }
    if (e.src === 'burn') {
      if (e.amount > 0) this.ffx.number(s, `-${e.amount}`, 'burn', 0.95);
      if (this.fxl.allow(s, 200)) this.fxl.tick('burn', x, CHEST, this.fxLife());
      fightSfx('sizzle', { vol: 0.8 });
      if (kill) this.killBlow(s);
      return;
    }
    // (Hex mode: what a corrupted skill costs its owner looks the same)
    if (e.src === 'fatigue' || e.kind === 'fatigue') {
      if (e.amount > 0) this.ffx.number(s, `-${e.amount}`, 'fatigue', 0.9);
      this.ffx.flash(s);
      fightSfx('squish', { pitch: -5, vol: 0.5 });
      if (kill) this.killBlow(s);
      return;
    }
    if (e.kind === 'thorns') {
      // the thorns owner (the one who was hit) pricks the attacker back
      this.ffx.thornFlash(att);
      if (e.amount > 0) this.ffx.number(s, `-${e.amount}`, 'thorns', 0.95);
      this.ffx.flash(s);
      this.knock(s, 5);
      this.hitStop(40 * hs);
      this.shake(2, 150);
      fightSfx('squish', { pitch: 5, vol: 0.8 });
      if (this.fxl.allow(s, 120)) this.fxl.tick('thorns', x, CHEST, this.fxLife());
      if (kill) this.killBlow(s);
      return;
    }
    const frac = total / Math.max(1, this.maxHp[s]);
    const tier = kill ? 3 : frac >= 0.25 ? 2 : frac >= 0.1 ? 1 : 0;
    const first = this.castHits[att]++ === 0;
    const chainK = this.castChain[att] ? Math.min(5, this.castChain[att]) - 1 : 0;
    const stop = (first ? [40, 70, 120, 180][tier] : Math.min(50, [40, 70, 120, 180][tier])) + 20 * chainK;
    if (kill) this.killBlow(s, stop);
    else this.hitStop(stop * hs);
    this.shake([2, 4, 8, 8][tier], [150, 250, 400, 450][tier]);
    if (e.amount > 0) {
      this.ffx.flash(s);
      this.knock(s, 6 + 6 * Math.min(1, frac / 0.3));
      this.pose(s, 'hit');
      this.ffx.number(s, `-${e.amount}`, 'dmg', [1, 1.17, 1.42, 1.67][tier], tier >= 2);
      this.fxl.hitFlash(x + (s === 0 ? 10 : -10), CHEST - 4, [0.7, 0.9, 1.2, 1.4][tier]);
    }
    if (tier >= 2) {
      fightSfx('thump', { pitch: chainK * 2 });
      fightSfx('bell', { pitch: chainK * 2 });
    } else fightSfx('squish', { pitch: (s === 0 ? -2 : 0) + chainK * 2 + tier * -2, vol: 0.8 + tier * 0.2 });
    if (e.amount >= 18 && s === 1) this.say('critical');
  }

  /** kill blow: long hit-stop then 0.3x slow-mo, big shake (the KO itself plays on the end event) */
  private killBlow(s: number, stop = 180) {
    const hs = Math.max(0.5, this.hs());
    // a full 0.25s hit-stop at every speed (the one moment that never gets cut), then the slow-mo
    this.hitStop(Math.max(250, stop * hs), 950 * hs);
    this.shake(8, 450);
    this.ffx.flash(s);
    this.koZoom(s);
  }

  /** Frozen / pushed-back label over a fighter, and "no skill fired" once the fight is over. */
  private drawLocks() {
    const tick = Math.max(0, Math.min(this.lastTick, Math.floor(this.clock)));
    const over = this.ei >= this.evs.length;
    for (const s of [0, 1]) {
      const t = this.lockTexts[s];
      const frozen = this.trace ? this.trace.fr[s][tick] === 1 : this.clock < this.frozenUntil[s];
      let label = '';
      let bg = '#1d3a5ccc';
      if (over && this.casts[s] === 0 && this.evs.length) {
        label = L('ไม่ได้ใช้ skill เลย', 'No skill fired');
        bg = '#4a1f3acc';
      } else if (frozen && !this.dead[s]) {
        // the ice cube on the fighter and the "Frozen 1.1" chip under the HP bar already say it
      } else if (this.clock < this.delayUntil[s] && !this.dead[s]) {
        label = L('⏪ คูลดาวน์ถอยหลัง', '⏪ Cooldowns pushed back');
        bg = '#33275ccc';
      }
      if (!label) {
        t.setVisible(false);
        continue;
      }
      if (t.text !== label) t.setText(label).setBackgroundColor(bg);
      // two labels side by side must fit a narrow shot
      t.setScale(Math.min(1, (this.view.w / 2 - 6) / Math.max(1, t.width)));
      t.setX(Math.max(this.view.x + t.displayWidth / 2 + 2, Math.min(this.view.x + this.view.w - t.displayWidth / 2 - 2, POS[s])));
      t.setVisible(true);
    }
  }

  /** Skill icons on the floor under each fighter (skillStrip.ts): cooldown wipe, fire pop, frozen / slowed tint. */
  private drawQueue() {
    const st = this.stripState;
    const tick = Math.max(0, Math.min(this.lastTick, Math.floor(this.clock)));
    st.clock = this.clock;
    st.now = this.vnow;
    for (let s = 0; s < 2; s++) {
      st.frozen[s] = this.trace ? this.trace.fr[s][tick] === 1 : this.clock < this.frozenUntil[s];
      const f = this.fx[s];
      this.slowed[s] = !!f && f.sl > 0 && f.slt - Math.max(0, this.clock - this.fxT[s]) > 0;
    }
    this.strip.draw(st);
  }

  /** life multiplier for effects at the current fight speed (4x plays them faster) */
  private fxLife() {
    return 1 / Math.max(1, this.speed * 0.5);
  }

  /**
   * A skill fired: its icon bursts above the caster, then the skill's effects (fx.ts table) play on the caster and
   * on the target, bigger for bigger hits. Fast forward thins the particles out.
   */
  private castFx(e: Extract<CombatEvent, { type: 'cast' }>, lead = 0) {
    const inst = this.builds[e.side]?.skills[e.idx];
    if (!inst || !SKILLS[inst.id]) return;
    const foe = (1 - e.side) as Side;
    const lm = this.fxLife();
    const line = SKILLS[inst.id].line;
    const color = LINE_HEX[line] ?? 0xffffff;
    const dir = e.side === 0 ? 1 : -1;
    const hs = this.hs();
    // at the caster's hand, on the side facing the enemy (clear of the skill name and the damage numbers)
    this.fxl.burstIcon(e.side, inst.id, POS[e.side] + dir * Math.min(66, (POS[1] - POS[0]) * 0.3), GROUND - Math.round(HERO_H * 0.62), color, this.dur(950), 40);
    // damage this cast deals and whether it reaches the enemy at all (the events right after it, same tick)
    let dmg = 0;
    let reach = false;
    for (let j = this.ei; j < this.evs.length; j++) {
      const n = this.evs[j];
      if (n.t !== e.t || n.type === 'cast' || n.type === 'end') break;
      if (n.type === 'damage' && n.side === foe) {
        reach = true;
        if (n.src === inst.id) dmg += n.amount + n.blocked;
      } else if (n.type === 'status' && n.side === foe) reach = true;
    }
    // three beats: anticipation (icon lifts, caster squashes), fire (icon dips, caster stretches + lunges, the shot
    // flies 150-250ms), impact (the damage events, held back until the shot lands)
    const antic = 80 * hs;
    const travel = reach ? (150 + 100 * Math.min(1, dmg / Math.max(1, this.maxHp[foe] * 0.3))) * hs : 0;
    const t0 = this.vnow + lead;
    this.strip.fire(e.side, e.idx, t0);
    this.anticT0[e.side] = t0;
    this.anticMs[e.side] = antic;
    this.lungeT0[e.side] = t0 + antic;
    fightSfx('whoosh', { vol: 0.7 });
    this.hold(lead + antic + (reach ? travel : 50 * hs));
    const k = dmg > 0 ? Math.max(0.75, Math.min(1.7, 0.7 + dmg / 14)) : 1;
    const ok = this.fxl.allow(e.side, this.speed >= 4 ? 150 : this.speed >= 2 ? 70 : 0);
    if (reach && (ok || this.speed < 4)) {
      const hx = POS[e.side] + dir * 30;
      this.fxl.projectile(hx, CHEST - 10, POS[foe] - dir * 16, CHEST, travel, color, Math.min(1.4, 0.85 + dmg / 30), lead + antic);
    }
    if (!ok) return;
    const cm = (this.speed >= 4 ? 0.55 : 1) * perf().fx; // graphics tier (perf.ts)
    const plan = fxPlan(inst);
    this.fxl.baseDelay = lead + antic;
    for (const kind of plan.c) this.fxl.play(kind, POS[e.side], CHEST, dir, 1, lm, cm);
    if (this.strip.isHasted(e.side, e.idx)) this.fxl.haste(POS[e.side], CHEST, dir);
    this.fxl.baseDelay = lead + antic + travel;
    for (const kind of plan.t) this.fxl.play(kind, POS[foe], CHEST, dir, k, lm, cm, color);
    this.fxl.baseDelay = 0;
  }

  /** One announcer line per kind per fight, never while skipping. */
  private say(key: 'combo' | 'critical' | 'frozen') {
    if (this.quiet || this.said.has(key)) return;
    this.said.add(key);
    voice(key);
  }
}
