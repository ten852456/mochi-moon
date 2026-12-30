// Tower climb scene (v5.1 Tower v2, template / mock art).
//   1. Intro: the tower from the outside, ground to roof. Windows light up floor by floor up to the floor reached (red
//      on the floor that stopped the climb); floors above stay dark but still show their number, monster and modifiers.
//   2. The camera dives into the LAST floor of the climb and plays its fight, then pulls back out to the tower.
//   3. Tower view: drag or scroll up and down; tap a lit floor to zoom in and watch its fight, then back out again.
// A fight: the 3 heroes stand in the room front → back, the floor's monster on the right. The floor's fight is re-run in
// the browser with replayFloor() (towerFight with events) from the climb log, so what you see is the server's climb.
// Every skill use falls like a rhythm-game note onto a ring above its caster's head and lands with a bang; monster moves
// lunge at their targets; the stagger bar under the monster fills, wind-ups glow red, breaks knock the monster dizzy.
// Art is a mock: rooms, walls and the roof are drawn shapes; heroes reuse the chibi art, monsters have hand-animated
// rigs (bossRig.ts: the 4 bosses; mobRig.ts: the 7 common ones); one without a rig would be an emoji on a blob
// (MonsterDef.look). The named slots for real art are listed in docs/design/TOWER_SCENE.md.
import Phaser from 'phaser';
import { ZOOM } from '../../app/view';
import { capScene, whenIdle } from '../../app/perf';
import { onStagePlaced, stageScale } from '../../app/layout';
import { sceneFont } from '../../ui/sceneText';
import { isBigText, onBigText } from '../../ui/textSize';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { hashSeed } from '../../../sim/rng';
import { TPS } from '../../../sim/combat';
import { music } from '../../art/audio';
import { towerMusic, type MusicTrack } from '../../art/assets';
import { SKILLS, nodeOf } from '../../../sim/skills';
import { MONSTERS_BY_ID, type MonsterKind } from '../../../sim/monsters';
import { MOD_NAME, REST_EVERY, SEAL_DEFS, SEAL_LINK_P, TOWER_FLOORS, fightSecs, replayFloor, type FloorLog, type ModId, type Token } from '../../../sim/tower';
import { ONE } from '../../../sim/fixed';
import type { TowerEvent, TowerFightOut } from '../../../sim/towerFight';
import { CHIBI_ORIGIN_Y, chibiScale, ensureChibi, myLook } from '../../art/chibi';
import { armOf } from './gearFacts';
import type { FloorLoot } from '../../../shared/towerLoot';
import { demoCoins } from '../demo/demoSim';
import { LINE_COLORS, LINE_ICON_IDS, SKILL_ICON_IDS, lineIcon, type LineIconId } from '../../art/assets';
import { floorTone } from './towerTone';
import { FxLayer, calmCamera, fxPlan, type FxKind } from '../fight/fx';
import { fightSfx, heroVoice, monsterVoice, sfx } from '../../art/audio';
import { ART, ROOM, ROOM_LOOKS, paintTowerArt, roomKey, zoneOf } from './towerArt';
import { CUT, CUT_NONE, RIG_H, makeRig, type BossRig } from './bossRig';
import { type MobLook, mobLook } from './mobLooks';
import { zoneIntro } from '../story/story';
import type { Build } from '../../../sim/types';
import type { TowerClimbView, TowerView } from '../../app/api';

let resolveReady!: (s: TowerScene) => void;
export const towerReady = new Promise<TowerScene>((r) => (resolveReady = r));

const W = 640;
const H = 300;
const FONT = 'Kanit, sans-serif';
/** tower geometry in world units: rooms stacked from F1 (bottom) to F20 */
const RW = 560;
const RH = 250;
const TX = (W - RW) / 2;
const CX = W / 2;
const ROOF = 420;
const GROUND_H = 260;
const BASE = ROOF + TOWER_FLOORS * RH;
const WORLD_H = BASE + GROUND_H;
/** camera zoom (× ZOOM): the tower view and inside a room */
const Z_TOWER = 0.3;
const Z_ROOM = 1;
/** the team's formation (front, middle, back): x from the room's left wall, feet offset (+ = nearer the camera), scale */
const SLOTS = [
  { x: 300, dy: 6, s: 1 },
  { x: 258, dy: -12, s: 0.9 },
  { x: 218, dy: 12, s: 1.03 },
];
/** the same inside a page's room (stand): the whole room is small there, so the heroes are bigger and further apart */
const PAGE_SLOTS = [
  { x: 310, dy: 6, s: 1 },
  { x: 242, dy: -12, s: 0.92 },
  { x: 176, dy: 12, s: 1.03 },
];
const PAGE_HERO_H = 86;
/** the monster stands on the right half of the room */
const FOE_X = 446;
/** where fighters' feet stand, from the room's top (on the floor planks) */
const STAND_Y = ROOM.floorY + 12;
const HERO_H = 64;
/** monster height by kind (world units): every monster towers over the heroes, bosses most */
const FOE_H: Record<MonsterKind, number> = { normal: 124, mini: 150, grand: 178 };
/** inside a room the camera sits this much lower, leaving room for the team panel under the floor */
const CAM_DY = 26;
/** team panel cards */
const CARD_W = 168;
const CARD_GAP = 8;
/** the monster's next move shows this many ticks before it lands */
const INTENT_TICKS = 30;
/** a skill note falls this long (real ms) before it lands on its cast */
const NOTE_MS = 420;
/** a tap moves less than this (screen px) to count as a tap, not a drag */
const TAP_PX = 8;
/** the monster slot in fight events */
const MON = 3;

const roomTop = (n: number) => ROOF + (TOWER_FLOORS - n) * RH;
const roomMid = (n: number) => roomTop(n) + RH / 2;
const floorAt = (y: number) => TOWER_FLOORS - Math.floor((y - ROOF) / RH);
/** the floor position at a height, with fractions (a floor's middle is its number): the Tower's tone there (towerTone.ts) */
const toneAt = (y: number) => floorTone(TOWER_FLOORS + 0.5 - (y - ROOF) / RH);
const heroName = (h: string) => HEROES_BY_ID[h]?.name ?? h;
const modName = (m: ModId) => L(MOD_NAME[m].th, MOD_NAME[m].en);
const monName = (k: MobLook) => (MONSTERS_BY_ID[k.id] ? L(k.name.th, k.name.en) : '');
const kindTag = (k?: MonsterKind) => (k === 'grand' ? L('👑 บอสใหญ่', '👑 Grand boss') : k === 'mini' ? L('⭐ บอสย่อย', '⭐ Mini boss') : '');
/** a monster move's or ultimate's name */
const moveName = (mon: string, id: string) => {
  const m = MONSTERS_BY_ID[mon];
  const mv = m?.moves.find((x) => x.id === id) ?? m?.ults?.find((x) => x.id === id);
  return mv ? L(mv.name.th, mv.name.en) : id;
};
const lookOf = (b: Build, name: string) => b.look ?? hashSeed(name, b.hero);
const HAS_ICON = new Set<string>(SKILL_ICON_IDS);
const lineColor = (id: string) => Phaser.Display.Color.HexStringToColor(LINE_COLORS[(SKILLS[id]?.line ?? 'none') as LineIconId] ?? '#c6c1e8').color;

/** each hero's ultimate cut-in look: theme colour, the banner's fill, the dim's tint, a glyph, the band's tilt and the
 *  bell's pitch (the signature effect itself is TowerScene.ultSig) */
interface UltLook { color: number; band: number; dim: number; glyph: string; tilt: number; pitch: number }
const ULT_LOOK_NONE: UltLook = { color: 0xffd56b, band: 0x1b1236, dim: 0x0b0820, glyph: '✦', tilt: -6, pitch: 3 };
const ULT_LOOK: Record<string, UltLook> = {
  assassin: { color: 0xe8e4ff, band: 0x0d0a1e, dim: 0x02010a, glyph: '🌙', tilt: -10, pitch: -2 },
  duelist: { color: 0x8ff0b0, band: 0x0f2a22, dim: 0x061410, glyph: '⚔', tilt: 8, pitch: 9 },
  knight: { color: 0x9ccbff, band: 0x10223f, dim: 0x060d1c, glyph: '🛡', tilt: 0, pitch: -5 },
  berserker: { color: 0xff6b8a, band: 0x3a0f1c, dim: 0x1c0408, glyph: '❤', tilt: -8, pitch: -9 },
  pyro: { color: 0xffa040, band: 0x3a1608, dim: 0x1c0802, glyph: '🔥', tilt: -6, pitch: 1 },
  thornguard: { color: 0xc49cff, band: 0x24123a, dim: 0x10061c, glyph: '🌵', tilt: 6, pitch: -3 },
  witch: { color: 0x9df0ff, band: 0x0c2a36, dim: 0x04141c, glyph: '❄', tilt: -4, pitch: 12 },
  chrono: { color: 0xd8f5a2, band: 0x1e2a10, dim: 0x0c1406, glyph: '🌀', tilt: 10, pitch: 7 },
  luckycat: { color: 0xffd36e, band: 0x3a2a08, dim: 0x1a1202, glyph: '🪙', tilt: -6, pitch: 14 },
  sage: { color: 0xb4b8ff, band: 0x16183a, dim: 0x08091c, glyph: '⏳', tilt: 0, pitch: -12 },
};

/** what the scene needs: the climb as the server answered it, and today's floors (for the floors above the climb) */
export interface ClimbShow {
  climb: TowerClimbView;
  info: TowerView['floors'];
  /** the Guild's town: which hero each one is ("knight#12"), so each wears their own clothes */
  keys?: string[];
}
export type TowerMode = 'intro' | 'tower' | 'room';
export interface ClimbHooks {
  /** the mode changed (intro → room → tower …) or the room being watched did; `text` describes it */
  onMode?: (mode: TowerMode, n: number, text: string) => void;
  /** a floor was won: what it gave (null: no rewards, e.g. Practice) */
  onLoot?: (n: number, loot: FloorLoot | null) => void;
}

interface Actor {
  id: string;
  img: Phaser.GameObjects.Image;
  /** chibi texture prefix (heroes) */
  prefix: string | null;
  hp: number;
  max: number;
  sh: number;
  /** ultimate progress % from the snapshots (-1 none, 101 used) */
  ult: number;
  down: boolean;
  /** hero slot in the line: 0 front … 2 back */
  slot: number;
  /** where the actor stands (tweens return here) */
  homeX: number;
  homeY: number;
  /** scene time when the white hit flash and the cast / hit pose end (restored in update) */
  flashUntil: number;
  poseUntil: number;
  /** display scale at rest (tweens return here) */
  baseScale: number;
  /** display height (world units), for bars and rings */
  h: number;
  /** a fallen hero's gravestone */
  grave?: Phaser.GameObjects.Image;
  /** its over-head UI (HP line, note ring, target marker): fades in once it stands in its place, out as it walks off */
  ui: number;
}

/** the monster's stagger state on screen (from the event snapshots) */
interface Bar {
  v: number;
  max: number;
  /** staggered ticks left at the last snapshot, and the stagger's length */
  stag: number;
  stagLen: number;
  /** a timed ultimate winding up: its name, scene time it started, real ms it lasts */
  wind: { name: string; start: number; ms: number } | null;
}

class Cancelled extends Error {}

export class TowerScene extends Phaser.Scene {
  /** the Knight demo: heroes in their class's default look (look 0), never a saved Dressing Room look */
  plainLook = false;
  /** the Knight demo's music in place of the floors' zone pieces */
  demoMusic?: MusicTrack;
  /** playback speed: 1, 2 or 4 */
  speed = 2;
  mode: TowerMode = 'tower';
  /** the floor being watched (room mode) */
  roomN = 0;
  private gen = 0;
  /** the team's places and height (stand() has its own) */
  private slots = SLOTS;
  private heroH = HERO_H;
  /** the scene stands in a page's room (stand()) */
  private standing = false;
  private show?: ClimbShow;
  private hooks: ClimbHooks = {};
  private camY = BASE;
  private camZ = Z_TOWER;
  private tY = BASE;
  private tZ = Z_TOWER;
  private rooms: { dark: Phaser.GameObjects.Graphics; status: Phaser.GameObjects.Text; lock: Phaser.GameObjects.Text; head: Phaser.GameObjects.Text }[] = [];
  private shells: { wins: Phaser.GameObjects.Image[]; label: Phaser.GameObjects.Text; info: Phaser.GameObjects.Text; fell: Phaser.GameObjects.Text; ring: Phaser.GameObjects.Graphics }[] = [];
  private shellLayer!: Phaser.GameObjects.Container;
  /** the roof hides inside rooms (its rim covers the top of F20) */
  private roof!: Phaser.GameObjects.Image;
  private hover!: Phaser.GameObjects.Graphics;
  private hint!: Phaser.GameObjects.Text;
  private marker?: Phaser.GameObjects.Text;
  /** heroes in fight order (the team's front, middle, back as climbed) */
  private heroes: Actor[] = [];
  private foe?: Actor;
  private foeId = '';
  private bar: Bar = { v: 0, max: 1, stag: 0, stagLen: 1, wind: null };
  private dizzy?: Phaser.GameObjects.Text;
  /** the monster's next move (intent) and its badge */
  private intent: { move: string; ult: boolean; targets: number[] } | null = null;
  private intentImg?: Phaser.GameObjects.Image;
  /** objects that live as long as the room's fight (weak icons, panel texts, result card) */
  private roomObjs: Phaser.GameObjects.GameObject[] = [];
  private weakObjs: Phaser.GameObjects.GameObject[] = [];
  private cards: { x: number; y: number; portrait: Phaser.GameObjects.Image; name: Phaser.GameObjects.Text; tag: Phaser.GameObjects.Text; hpT: Phaser.GameObjects.Text; tagText: string; hpText: string }[] = [];
  /** CSS px one world unit takes on screen in a room (layout.ts stageScale), and what the texts were last sized for */
  private ts = 1;
  private textKey = '';
  /** the team cards use the large layout: the HP number sits on a taller bar (small screens, Large text) */
  private cardBig = false;
  /** the team panel under the room; the game's climb view turns it off (the heroes keep their HP lines over their heads) */
  teamPanel = true;
  private fxl!: FxLayer;
  /** floor-level drawing under the fighters (shadows, target rings) and the team panel */
  private under!: Phaser.GameObjects.Graphics;
  private panelG!: Phaser.GameObjects.Graphics;
  /** slow motion (breaks) and the stagger bar's white flash (weak hits) until these scene times */
  private slowUntil = 0;
  /** a cut-in is on screen until this scene time (the result card waits for it) */
  private busyUntil = 0;
  /** gravestones left in the rooms where heroes fell on this climb (floor → stones) */
  private staticGraves = new Map<number, Phaser.GameObjects.Image[]>();
  private barFlashUntil = 0;
  private popAt: Record<string, number> = {};
  /** the hero whose own heal / shield came last (the 50% share beams start there) */
  private lastOwn: { w: number; t: number } | null = null;
  /** monster ultimates' progress from the snapshots, and the boss HUD's texts */
  private mult: number[] = [];
  private bossRoom = false;
  private bars!: Phaser.GameObjects.Graphics;
  /** the fight being played */
  private cur: { res: TowerFightOut; builds: Build[]; ei: number; ni: number; mi: number; clock: number; done: () => void; cutAt?: number } | null = null;
  /** the monster's own animated rig (the bosses, bossRig.ts), if it has one */
  private rig: BossRig | null = null;
  private skip = false;
  /** the demo's own fight for the next room (playDemoFloor), in place of replaying its floor */
  private given?: TowerFightOut;
  /** hit-stop: the fight clock waits until this scene time */
  private holdUntil = 0;
  private down: { x: number; y: number; moved: boolean } | null = null;
  /** heals and shields waiting to float as one number per fighter */
  private pend = new Map<Actor, { heal: number; shield: number; at: number }>();

  constructor() {
    super({ key: 'tower', active: true });
  }

  private todo: Generator<void> | null = null;

  /** lazy: the caller builds it in idle steps (buildIdle) or all at once when it is needed (finishBuild) */
  create(data?: { lazy?: boolean }) {
    capScene(this, 60); // as a fight: 60 fps on faster screens (perf.ts)
    calmCamera(this.cameras.main); // its shakes and flashes (and the bosses') follow reduced motion / Calm screen
    this.todo = this.build();
    if (!data?.lazy) this.finishBuild();
    // text sizes follow the screen and the Large text setting (sceneText.ts)
    onStagePlaced(() => this.sys.isActive() && this.syncText());
    onBigText(() => this.syncText());
    this.events.on('wake', () => this.syncText());
    resolveReady(this);
  }

  /** font size (world px) of a text read in a room, designed at `base`; `cap`: the most its place holds */
  private fs(base: number, cap?: number) {
    return sceneFont(base, this.ts, cap);
  }
  /** the same for a text read in the tower view (the camera is zoomed out to Z_TOWER) */
  private fsTower(base: number, cap?: number) {
    return sceneFont(base, this.ts * Z_TOWER, cap);
  }
  /** a pop-up number or word: at least the floor, and a bigger hit still reads bigger */
  private popSize(size: number) {
    return Math.max(this.fs(size), this.fs(11) + (size - 11) * 0.5);
  }

  /**
   * Size every standing text for the screen as it is now: called when the canvas is placed, when the Large text
   * setting changes and before a room is entered. Texts made later ask fs() as they are made.
   */
  private syncText() {
    const st = this.sys.isActive() ? stageScale() : null;
    if (st && !st.moving) this.ts = st.s;
    // a page's room shows none of the 20 floors' labels: they are sized when the tower itself is on screen again
    if (this.standing) {
      this.textKey = '';
      return;
    }
    const key = `${this.ts.toFixed(2)}|${isBigText()}`;
    // (before the build's last step there is nothing to size yet: it calls this again)
    if (key === this.textKey || !this.hint) return;
    this.textKey = key;
    for (let n = 1; n <= TOWER_FLOORS; n++) {
      const r = this.rooms[n - 1];
      const sh = this.shells[n - 1];
      if (!r || !sh) continue;
      r.head.setFontSize(this.fs(13));
      r.status.setFontSize(this.fs(15));
      r.lock.setFontSize(this.fs(16));
      sh.label.setFontSize(this.fsTower(64));
      sh.info.setFontSize(this.fsTower(44));
      sh.fell.setFontSize(this.fsTower(38));
      this.fitShell(n);
    }
    this.hint?.setFontSize(this.fsTower(40));
    this.layoutCards();
  }

  /** a floor's lines beside the tower: the fallen under the monster's line, both inside what the tower view shows */
  private fitShell(n: number) {
    const sh = this.shells[n - 1];
    if (!sh) return;
    // the tower view is H / Z_TOWER world units tall and W / Z_TOWER wide, centred on the tower
    const room = W / Z_TOWER / 2 - (TX + RW + 34 - CX) - 20;
    for (const t of [sh.info, sh.fell]) t.setScale(Math.min(1, room / Math.max(1, t.width)));
    sh.fell.setY(roomMid(n) + Math.max(56, this.fsTower(44) * 0.62 + this.fsTower(38) * 0.62));
    const head = this.rooms[n - 1]?.head;
    head?.setScale(Math.min(1, (RW - 110) / Math.max(1, head.width)));
  }

  finishBuild() {
    while (this.todo && !this.todo.next().done);
    this.todo = null;
  }

  private idling = false;
  buildIdle() {
    if (this.idling || !this.todo) return;
    this.idling = true;
    const step = (d?: { timeRemaining(): number }) => {
      do {
        if (!this.todo || this.todo.next().done) {
          this.todo = null;
          return;
        }
      } while (d && d.timeRemaining() > 8);
      whenIdle(step);
    };
    whenIdle(step);
  }

  /** everything the scene draws once, one small step at a time */
  private *build(): Generator<void> {
    this.cameras.main.setBackgroundColor('#1b1433');
    yield* paintTowerArt(this);
    this.drawSky();
    yield;
    for (let n = 1; n <= TOWER_FLOORS; n++) {
      this.drawRoom(n);
      yield;
    }
    this.drawRoofAndGround();
    yield;
    this.shellLayer = this.add.container(0, 0).setDepth(20);
    for (let n = 1; n <= TOWER_FLOORS; n++) {
      this.drawShell(n);
      yield;
    }
    this.hover = this.add.graphics().setDepth(21);
    this.hint = this.add
      .text(CX, 0, '', { fontFamily: FONT, fontSize: '40px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 7, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(22)
      .setVisible(false);
    this.bars = this.add.graphics().setDepth(7);
    this.under = this.add.graphics().setDepth(5.4);
    this.panelG = this.add.graphics().setDepth(30);
    this.fxl = new FxLayer(this, 12);
    // line icons for the monsters' weak / resisted lines
    for (const id of LINE_ICON_IDS) if (!this.textures.exists(`ln_${id}`)) this.load.image(`ln_${id}`, lineIcon(id));
    this.load.start();
    this.applyCam();
    this.syncText();

    // tower view: drag or wheel to scroll, tap a lit floor to watch it
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => this.mode === 'tower' && this.scrollBy(dy * 0.8 / this.camZ));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => (this.down = { x: p.x, y: p.y, moved: false }));
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.paintHover(p);
      const d = this.down;
      if (!d || !p.isDown || this.mode !== 'tower') return;
      if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < TAP_PX) return;
      d.moved = true;
      this.scrollBy(-(p.y - d.y) / (ZOOM * this.camZ));
      d.x = p.x;
      d.y = p.y;
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const d = this.down;
      this.down = null;
      if (!d || d.moved || this.mode !== 'tower' || (p.event?.target as Element | null)?.tagName !== 'CANVAS') return;
      const n = this.floorUnder(p);
      if (n && n <= (this.show?.climb.climb.floors.length ?? 0)) {
        sfx('click');
        this.watchFloor(n);
      }
    });
  }

  // ---------- public controls ----------

  /** Show a climb: the intro, then the last floor's fight, then the tower view. */
  play(show: ClimbShow, hooks: ClimbHooks = {}) {
    this.stop();
    this.show = show;
    this.hooks = hooks;
    this.resetRooms();
    const gen = this.gen;
    void this.guard(async () => {
      await this.intro(gen);
      // every floor from F1: the team walks out through the door after a clear and the camera climbs to the next
      const floors = show.climb.climb.floors;
      for (let i = 0; i < floors.length; i++) {
        // each zone has its own music; the first climb into a new zone (F1, F6, F11, F16) shows its intro first
        // (story/story.ts: the loop waits during the intro and the zone's piece starts after it)
        music(towerMusic(floors[i].n));
        await zoneIntro(floors[i].n);
        if (gen !== this.gen) return;
        await this.playRoom(floors[i].n, gen, i < floors.length - 1);
      }
      this.toTower();
    });
  }

  /**
   * The Knight demo (features/demo), its opening: the Tower from the ground, and the hero (alone) walking up the path
   * to its door. Resolves true at the door, false if stopped.
   */
  async demoApproach(show: ClimbShow, build: Build): Promise<boolean> {
    this.stop();
    this.show = show;
    this.hooks = {};
    this.resetRooms();
    music(this.demoMusic ?? towerMusic(1));
    const z = 0.75;
    this.camZ = this.tZ = z;
    this.camY = this.tY = this.clampY(BASE - 70, z);
    this.applyCam();
    const gen = this.gen;
    // the floors' big wall labels are for the far view: from the path they would only be cut off
    for (const sh of this.shells) sh.label.setVisible(false), sh.info.setVisible(false), sh.fell.setVisible(false);
    const y = BASE + 30;
    const img = this.add.image(CX - 330, y, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(this.heroH)).setDepth(21).setVisible(false);
    this.roomObjs.push(img);
    try {
      const p = await ensureChibi(this, build.hero, this.lookFor(build, heroName(build.hero)));
      if (gen !== this.gen) return false;
      img.setTexture(p + '_idle').setVisible(true);
      const dur = this.beat(2600);
      const stepMs = this.beat(150);
      this.tweens.add({ targets: img, x: CX, duration: dur, ease: 'Sine.easeInOut' });
      this.tweens.add({
        targets: img, y: y - 7, duration: stepMs, yoyo: true, repeat: Math.max(1, Math.round(dur / (stepMs * 2)) - 1), ease: 'Sine.easeOut',
        onYoyo: () => fightSfx('pop', { vol: 0.25 }),
        onComplete: () => img.setY(y),
      });
      await this.wait(dur + 200, gen);
      // up the steps and in through the door
      this.tweens.add({ targets: img, y: y - 34, scale: img.scale * 0.82, alpha: 0, duration: this.beat(700), ease: 'Quad.easeIn' });
      fightSfx('whoosh', { pitch: -4 });
      await this.wait(this.beat(750), gen);
      return true;
    } catch (e) {
      if (e instanceof Cancelled) return false;
      throw e;
    }
  }

  /**
   * The Knight demo: play floor `n` of `show` with the fight `res` (the demo's own: its boss fight has a scripted
   * finish) and stay in the room on its result. No tower intro and no zone story; `fresh` starts the camera from where
   * it is (the tower door), else the hero still standing in the last room walks out first and the camera climbs on.
   * Resolves true once the result is on screen, false if stopped.
   */
  async playDemoFloor(show: ClimbShow, n: number, res: TowerFightOut, fresh: boolean, hooks: ClimbHooks = {}): Promise<boolean> {
    if (!fresh && this.heroes.some((h) => !h.down && h.img.visible)) {
      try {
        await this.walkOut(this.gen);
      } catch (e) {
        if (e instanceof Cancelled) return false;
        throw e;
      }
    }
    const cam = { camY: this.camY, camZ: this.camZ, tY: this.tY, tZ: this.tZ };
    this.stop();
    this.show = show;
    this.hooks = hooks;
    this.resetRooms();
    Object.assign(this, cam);
    if (!fresh) {
      this.shellLayer.setAlpha(0);
      this.roof.setAlpha(0);
    }
    this.applyCam();
    music(this.demoMusic ?? towerMusic(n));
    this.given = res;
    const gen = this.gen;
    let done = false;
    await this.guard(async () => {
      await this.playRoom(n, gen, false);
      done = true;
    });
    this.given = undefined;
    return done && gen === this.gen;
  }

  /** a hero's look: the player's own (Dressing Room) or its build's; the class's default in the demo */
  private lookFor(b: Build, name: string) {
    return this.plainLook ? 0 : myLook(b.hero, lookOf(b, name));
  }

  /** the fight on screen: its replay clock (ticks) and how many of its events have played (null: no fight playing) */
  get fightAt(): { clock: number; played: number } | null {
    return this.cur ? { clock: this.cur.clock, played: this.cur.ei } : null;
  }

  /**
   * Floor `n` of a climb inside a page's own painting of that room (the Guild's Tower): the camera stands still. `from` =
   * the ticks of the fight that are over already (undefined: they walk in now). True once its result was shown; false =
   * something else was shown instead.
   */
  async stand(show: ClimbShow, n: number, from: number | undefined, hooks: ClimbHooks = {}): Promise<boolean> {
    this.stop();
    this.show = show;
    this.hooks = hooks;
    this.resetRooms();
    for (const r of this.rooms) r.head.setVisible(false); // the page names the floor
    this.standing = true;
    this.slots = PAGE_SLOTS;
    this.heroH = PAGE_HERO_H;
    const gen = this.gen;
    this.camZ = this.tZ = Z_ROOM;
    this.camY = this.tY = roomMid(n);
    this.applyCam();
    this.shellLayer.setAlpha(0);
    this.roof.setAlpha(0);
    music(towerMusic(n));
    let ok = false;
    await this.guard(async () => {
      await this.playRoom(n, gen, false, from);
      ok = true;
    });
    return ok;
  }

  /** Zoom into an entered floor and play its fight, then back to the tower view. */
  watchFloor(n: number) {
    if (!this.show || n < 1 || n > this.show.climb.climb.floors.length) return;
    this.cancel();
    music(towerMusic(n));
    const gen = this.gen;
    void this.guard(async () => {
      await this.playRoom(n, gen);
      this.toTower();
    });
  }

  /** Leave the room (or the intro) for the tower view. */
  toTower() {
    if (this.mode !== 'tower') this.cancel();
    this.mode = 'tower';
    this.clearActors();
    this.tZ = Z_TOWER;
    this.tY = this.clampY(this.roomN ? roomMid(this.roomN) : this.tY, Z_TOWER);
    this.tweens.killTweensOf([this.shellLayer, this.roof]);
    this.tweens.add({ targets: [this.shellLayer, this.roof], alpha: 1, duration: 500 });
    this.marker?.setAlpha(1);
    this.showHint();
    this.emit(L('แตะชั้นที่มีไฟเพื่อดูไฟต์ · ลากเพื่อเลื่อน', 'Tap a lit floor to watch its fight · drag to scroll'));
  }

  /** Finish the fight being watched at once. */
  skipFight() {
    this.skip = true;
  }

  /** Stop everything (leaving the screen). */
  stop() {
    this.cancel();
    this.clearActors();
    this.standing = false;
    this.slots = SLOTS;
    this.heroH = HERO_H;
    if (this.marker) this.tweens.killTweensOf(this.marker);
    this.marker?.destroy();
    this.marker = undefined;
    this.hint?.setVisible(false);
  }

  // ---------- flow ----------

  private cancel() {
    this.gen++;
    this.cur = null;
    this.skip = false;
    this.time.removeAllEvents();
  }

  private async guard(f: () => Promise<void>) {
    try {
      await f();
    } catch (e) {
      if (!(e instanceof Cancelled)) throw e;
    }
  }

  private emit(text: string) {
    this.hooks.onMode?.(this.mode, this.roomN, text);
  }

  private wait(ms: number, gen: number) {
    return new Promise<void>((resolve, reject) => {
      this.time.delayedCall(ms, () => (gen === this.gen ? resolve() : reject(new Cancelled())));
    });
  }

  /** real-time pause scaled by the speed */
  private beat(ms: number) {
    return (ms * 2) / (this.speed + 1);
  }

  private async intro(gen: number) {
    const c = this.show!.climb.climb;
    this.mode = 'intro';
    this.emit(L('มองหอเวทจากข้างนอก', 'The Tower from outside'));
    await this.wait(400, gen);
    for (let n = 1; n <= c.floors.length; n++) {
      this.paintShell(n, c.floors[n - 1].cleared ? 'on' : 'lost');
      if (c.floors[n - 1].cleared) fightSfx('chain', { pitch: Math.min(24, n) });
      else fightSfx('thump', { vol: 0.8 });
      this.tY = this.clampY(roomMid(n), Z_TOWER);
      await this.wait(150, gen);
    }
    const top = Math.max(1, c.reached);
    this.marker = this.add
      .text(TX + RW + 34, roomMid(top) - 90, c.reached ? L(`ถึงชั้น ${c.reached}!`, `Reached F${c.reached}!`) : L('ยังไม่ผ่านชั้นแรก', 'F1 not cleared'), {
        fontFamily: FONT, fontSize: `${this.fsTower(72)}px`, color: '#ffd56b', stroke: '#1d1612', strokeThickness: 10, fontStyle: 'bold',
      })
      .setOrigin(0, 0.5)
      .setDepth(25);
    this.tweens.add({ targets: this.marker, scale: 1.08, duration: 420, yoyo: true, repeat: 2 });
    sfx('stardust', { force: true });
    await this.wait(1300, gen);
  }

  /** zoom into floor n, play its fight, mark it */
  private async playRoom(n: number, gen: number, next = false, from?: number) {
    const s = this.show!.climb;
    const fi = s.climb.floors.findIndex((f) => f.n === n);
    const fl = s.climb.floors[fi];
    if (!fl?.fight) return;
    this.mode = 'room';
    this.roomN = n;
    this.hint.setVisible(false);
    this.hover.clear();
    this.marker?.setAlpha(0);
    this.emit(`F${n} · ${monName(this.lookOn(fl))}${fl.kind !== 'normal' ? ' · ' + kindTag(fl.kind) : ''}`);
    this.tY = roomMid(n) + (this.teamPanel ? CAM_DY : 0);
    this.tZ = Z_ROOM;
    this.tweens.killTweensOf([this.shellLayer, this.roof]);
    this.tweens.add({ targets: [this.shellLayer, this.roof], alpha: 0, duration: 600, delay: 200 });
    fightSfx('whoosh', { pitch: -6 });
    const res = this.given ?? replayFloor(fl);
    await this.makeActors(fl, res, gen);
    if (from === undefined) {
      await this.wait(700, gen);
      await this.walkIn(fl, gen);
    } else this.standIn();
    const pre = fl.tokens.filter((k) => k.k === 'supply' && k.what === 'ration');
    if (pre.length) {
      this.tokens(pre);
      await this.wait(this.beat(700), gen);
    }
    if (!from) sfx('fight_start');
    await this.playFight(res, fl.fight.heroes.map((h) => h.build), gen, from);
    this.skip = false;
    this.snap(res.events.at(-1)?.s ?? res.init, true);
    if (fl.cleared) {
      monsterVoice(this.foeId, 'die');
      if (this.rig) this.rig.die();
      else this.tweens.add({ targets: this.foe?.img, angle: 80, alpha: 0, y: '+=10', duration: 500, ease: 'Quad.easeIn' });
      this.dizzy?.setVisible(false);
      if (this.foe) this.foe.down = true;
      this.intentImg?.setVisible(false);
      this.tweens.add({ targets: this.weakObjs, alpha: 0, duration: 300 });
      if (this.foe) this.puff(this.foe.homeX, this.foe.img.y - 40, 0xffe3a3);
    }
    // the loot bursts out of the monster and flies to the team before the result
    if (fl.cleared && !this.skip) await this.loot(n, gen);
    if (fl.cleared && !this.demoMusic) this.hooks.onLoot?.(n, this.floorLoot(n));
    const counter = fl.tokens.filter((k) => k.k === 'countered');
    if (counter.length) this.tokens(counter);
    const restNext = fl.cleared && n % REST_EVERY === 0 && fi < s.climb.floors.length - 1;
    if (restNext) this.float(CX, roomTop(n) + 170, L('🌙 พัก: คนที่ยืนอยู่ HP เต็ม', '🌙 Rest: the standing heal to full'), '#cfe8ff', 16, 400);
    this.cameras.main.shake(260, 0.012);
    // the Knight demo's fall has its own music (the defeat sting, demoUi.ts)
    if (fl.cleared || !this.demoMusic) sfx(fl.cleared ? 'win' : 'lose', { force: true });
    // an ultimate's cut-in finishes before the result card
    const busy = this.busyUntil - this.time.now;
    if (busy > 0) await this.wait(busy, gen);
    // the Knight demo's fall has its own words over the scene (demoUi.ts): no result card under them
    const demoFall = !fl.cleared && !!this.demoMusic;
    const card = demoFall ? null : this.resultCard(fl, res);
    await this.wait(this.beat(demoFall ? 600 : 2200), gen);
    if (next && fl.cleared) {
      this.tweens.add({ targets: card, alpha: 0, duration: 200 });
      await this.walkOut(gen);
    }
  }

  // ---------- camera ----------

  private scrollBy(dy: number) {
    this.tY = this.clampY(this.tY + dy, this.tZ);
    this.camY = this.clampY(this.camY + dy, this.camZ);
    this.applyCam();
    this.showHint();
  }

  private clampY(y: number, z: number) {
    const half = H / z / 2;
    return Math.max(half - 160, Math.min(WORLD_H - half, y));
  }

  private applyCam() {
    const cam = this.cameras.main;
    cam.setZoom(ZOOM * this.camZ);
    cam.centerOn(CX, this.clampY(this.camY, this.camZ));
  }

  private floorUnder(p: Phaser.Input.Pointer): number {
    const w = this.cameras.main.getWorldPoint(p.x, p.y);
    if (w.x < TX - 200 || w.x > TX + RW + 200) return 0;
    const n = floorAt(w.y);
    return n >= 1 && n <= TOWER_FLOORS ? n : 0;
  }

  private paintHover(p: Phaser.Input.Pointer) {
    this.hover.clear();
    if (this.mode !== 'tower' || !this.show) return;
    const n = this.floorUnder(p);
    if (!n || n > this.show.climb.climb.floors.length) return;
    this.hover.lineStyle(10, 0xffe08a, 0.9).strokeRoundedRect(TX - 26, roomTop(n) + 4, RW + 52, RH - 8, 18);
  }

  /** the "tap a floor" hint sits on the lit floor nearest the screen centre */
  private showHint() {
    if (this.mode !== 'tower' || !this.show) return this.hint.setVisible(false);
    const tried = this.show.climb.climb.floors.length;
    const n = Math.max(1, Math.min(tried, floorAt(this.tY)));
    this.hint.setText(L('👆 แตะเพื่อดูไฟต์', '👆 Tap to watch')).setPosition(CX, roomMid(n)).setVisible(true);
  }

  update(_t: number, dt: number) {
    // still building in idle time (buildIdle): the effects layer and the bars do not exist yet (Phaser ran update
    // before them: "Cannot read properties of undefined (reading 'update')" on opening the Tower, audit 2026-12-14)
    if (this.todo) return;
    const k = Math.min(1, dt * 0.005);
    this.camZ += (this.tZ - this.camZ) * k;
    this.camY += (this.tY - this.camY) * k;
    this.applyCam();
    this.fxl.update(dt);
    this.tickFight(dt);
    this.restoreLooks();
    this.updateRig(dt);
    this.flushPend();
    this.drawBars();
  }

  // ---------- drawing (painted mock art, towerArt.ts) ----------

  private drawSky() {
    // the sky darkens as the tower rises: its own night low down, dark emerald in the middle, crimson at the top
    // (bands a quarter floor high, each a gradient between the tones at its edges)
    const g = this.add.graphics().setDepth(0);
    const step = RH / 4;
    const x0 = -1600;
    const sw = W + 3200;
    g.fillStyle(toneAt(BASE).sky, 1).fillRect(x0, BASE, sw, WORLD_H - BASE);
    for (let y = -400; y < BASE; y += step) {
      const top = toneAt(y).sky;
      const bottom = toneAt(Math.min(BASE, y + step)).sky;
      g.fillGradientStyle(top, top, bottom, bottom, 1).fillRect(x0, y, sw, Math.min(step, BASE - y) + 1);
    }
    let s = 11;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    // stars: one baked dot as Images (a Graphics with 320 circles is re-triangulated every frame in WebGL)
    if (!this.textures.exists('tw_star')) {
      const tex = this.textures.createCanvas('tw_star', 16, 16);
      const c = tex?.getContext();
      if (tex && c) {
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(8, 8, 7.5, 0, Math.PI * 2);
        c.fill();
        tex.refresh();
      }
    }
    for (let i = 0; i < 320; i++) {
      const a = 0.25 + rnd() * 0.6;
      const x = -1200 + rnd() * 3040;
      const y = rnd() * BASE;
      this.add.image(x, y, 'tw_star').setDisplaySize(1, 1).setScale(((1.5 + rnd() * 3.5) * 2) / 16).setAlpha(a).setDepth(0).setTint(toneAt(y).star);
    }
    // soft clouds drifting past the tower
    for (let i = 0; i < 14; i++) {
      const cy = 300 + rnd() * (BASE - 600);
      const c = this.add.ellipse(-900 + rnd() * 2440, cy, 260 + rnd() * 300, 60 + rnd() * 40, toneAt(cy).cloud, 0.08).setDepth(0.5);
      this.tweens.add({ targets: c, x: c.x + 120 + rnd() * 120, duration: 9000 + rnd() * 6000, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  private drawRoofAndGround() {
    this.add.image(CX - ART.ground.w / 2, BASE, 'tw_ground').setOrigin(0, 0).setDisplaySize(ART.ground.w, ART.ground.h).setDepth(1);
    // the roof's balcony rim sits on the top floor
    this.roof = this.add.image(CX - ART.roof.w / 2, ROOF + 10 - (ART.roof.h - 30), 'tw_roof').setOrigin(0, 0).setDisplaySize(ART.roof.w, ART.roof.h).setDepth(19).setTint(floorTone(TOWER_FLOORS).shell);
  }

  private drawRoom(n: number) {
    const y = roomTop(n);
    const boss = n % 5 === 0;
    const look = ROOM_LOOKS[zoneOf(n)]; // each 5-floor zone has its own room look (towerArt ROOM_LOOKS)
    this.add.image(TX, y, roomKey(zoneOf(n), boss)).setOrigin(0, 0).setDisplaySize(ART.room.w, ART.room.h).setDepth(2);
    // lantern flames flicker
    for (const l of ROOM.lanterns) {
      const flame = this.add.circle(TX + l.x, y + l.y + 6, 4, look.flame).setDepth(3).setBlendMode(Phaser.BlendModes.ADD);
      const halo = this.add.circle(TX + l.x, y + l.y + 6, 16, look.halo, 0.25).setDepth(3).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: [flame, halo], scale: 1.25, alpha: '-=0.08', duration: 360 + (n % 5) * 50, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    const head = this.add.text(TX + 30, y + 22, '', { fontFamily: FONT, fontSize: '13px', color: look.head, stroke: '#1d1612', strokeThickness: 3 }).setDepth(9);
    const dark = this.add.graphics().setDepth(8);
    const lock = this.add.text(CX, y + RH / 2, '', { fontFamily: FONT, fontSize: '16px', color: '#cfc6ff' }).setOrigin(0.5).setDepth(9);
    const status = this.add.text(TX + RW - 30, y + 22, '', { fontFamily: FONT, fontSize: '15px', color: '#8fdcb0', stroke: '#1d1612', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(1, 0).setDepth(9);
    this.rooms[n - 1] = { dark, status, lock, head };
  }

  /** the outer wall of a floor, seen in the tower view (covers the room while zoomed out) */
  private drawShell(n: number) {
    const y = roomTop(n);
    const wall = this.add.image(TX - 18, y, `tw_shell${n % 3}`).setOrigin(0, 0).setDisplaySize(ART.shell.w, ART.shell.h).setTint(floorTone(n).shell);
    const wins = [TX + 110, CX, TX + RW - 110].map((x) => this.add.image(x, y + 112, 'tw_win_off').setDisplaySize(ART.win.w, ART.win.h));
    const label = this.add.text(TX - 34, roomMid(n), `F${n}`, { fontFamily: FONT, fontSize: '64px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 8 }).setOrigin(1, 0.5);
    const info = this.add.text(TX + RW + 34, roomMid(n), '', { fontFamily: FONT, fontSize: '44px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 7 }).setOrigin(0, 0.5);
    const fell = this.add.text(TX + RW + 34, roomMid(n) + 56, '', { fontFamily: FONT, fontSize: '38px', color: '#ff9aa8', stroke: '#1d1612', strokeThickness: 7, fontStyle: 'bold' }).setOrigin(0, 0.5);
    const ring = this.add.graphics();
    this.shellLayer.add([wall, ...wins, label, info, ring, fell]);
    if (n === 1) this.shellLayer.add(this.add.image(CX, BASE - 4, 'tw_door').setOrigin(0.5, 1).setDisplaySize(130, 150));
    this.shells[n - 1] = { wins, label, info, fell, ring };
  }

  private paintShell(n: number, light: 'off' | 'on' | 'lost') {
    for (const w of this.shells[n - 1].wins) w.setTexture(`tw_win_${light}`).setDisplaySize(ART.win.w, ART.win.h);
    if (light !== 'off') {
      for (const w of this.shells[n - 1].wins) {
        w.setScale(w.scaleX * 0.6, w.scaleY * 0.6);
        this.tweens.add({ targets: w, scaleX: w.scaleX / 0.6, scaleY: w.scaleY / 0.6, duration: 260, ease: 'Back.easeOut' });
      }
    }
  }

  private resetRooms() {
    const s = this.show!;
    const floors = s.climb.climb.floors;
    const tried = floors.length;
    for (let n = 1; n <= TOWER_FLOORS; n++) {
      const f = floors[n - 1] ?? s.info.find((x) => x.n === n);
      const bits = [f ? monName(this.lookOn(f)) : '', kindTag(f?.kind), ...(f?.mods ?? []).map(modName)].filter(Boolean).join(' · ');
      const r = this.rooms[n - 1];
      r.head.setVisible(true).setText(`F${n}${bits ? ` · ${bits}` : ''}`);
      const done = floors[n - 1];
      r.status.setText(done ? (done.cleared ? '✓' : '✗') : '').setColor(done?.cleared ? '#8fdcb0' : '#ff8a8a');
      r.dark.clear();
      if (n > tried) r.dark.fillStyle(0x0b0820, 0.62).fillRect(TX, roomTop(n), RW, RH);
      r.lock.setText(n <= tried ? '' : n === tried + 1 ? L('ยังไปไม่ถึง', 'Not reached yet') : '🔒');
      this.shells[n - 1].info.setText(bits).setVisible(true);
      this.shells[n - 1].label.setVisible(true);
      this.shells[n - 1].fell.setVisible(true);
      // (the lines are fitted below, after the fallen are written)
      // who fell on this floor: a red outline and their names on the wall, a gravestone in the room
      const lost = done ? this.fellOn(done) : [];
      const sh = this.shells[n - 1];
      sh.fell.setText(lost.length ? `🪦 ${lost.map(heroName).join(', ')}` : '');
      this.fitShell(n);
      sh.ring.clear();
      if (lost.length) sh.ring.lineStyle(10, 0xff6b7a, 0.85).strokeRoundedRect(TX - 24, roomTop(n) + 6, RW + 48, RH - 12, 18);
      for (const g of this.staticGraves.get(n) ?? []) g.destroy();
      this.staticGraves.set(n, lost.map((_, k) => this.add.image(TX + ROOM.graves[Math.min(2, k)], roomTop(n) + STAND_Y + 2, 'tw_grave').setOrigin(0.5, 1).setDisplaySize(ART.grave.w, ART.grave.h).setDepth(5.5)));
      for (const w of this.shells[n - 1].wins) w.setTexture('tw_win_off').setDisplaySize(ART.win.w, ART.win.h);
    }
    this.tweens.killTweensOf([this.shellLayer, this.roof]);
    this.shellLayer.setAlpha(1);
    this.roof.setAlpha(1);
    this.mode = 'intro';
    this.roomN = 0;
    this.camZ = this.tZ = Z_TOWER;
    this.camY = this.tY = this.clampY(BASE, Z_TOWER);
    this.applyCam();
  }

  /** the look and name of a floor's monster: the climb's own floors, then the tower's above them */
  private lookOn(f: { n: number; monster: string }): MobLook {
    const log = this.show?.climb.climb.floors ?? [];
    return mobLook(f.monster, f.n, [...log, ...(this.show?.info ?? []).filter((x) => !log.some((y) => y.n === x.n))]);
  }

  /** the heroes who fell on this floor (standing when it began, down when it ended) */
  private fellOn(f: FloorLog): string[] {
    const team = this.show?.climb.team.heroes ?? [];
    return team.filter((_, i) => f.hp[0][i] > 0 && f.hp[1][i] <= 0).map((h) => h.build.hero);
  }

  /** the art of a monster without a rig: its emoji on a glowing blob in its colour (texture `mon_<id>`, 160 × 160 world units) */
  private monsterTexture(id: string) {
    const key = `mon_${id}`;
    if (this.textures.exists(key)) return key;
    const def = MONSTERS_BY_ID[id];
    const S = 160 * ZOOM;
    const tex = this.textures.createCanvas(key, S, S);
    if (!tex || !def) return '__DEFAULT';
    const g = tex.getContext();
    const c = def.look.color;
    // shadow
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.beginPath();
    g.ellipse(S / 2, S * 0.93, S * 0.34, S * 0.06, 0, 0, Math.PI * 2);
    g.fill();
    // glow and body
    const glow = g.createRadialGradient(S / 2, S * 0.55, S * 0.1, S / 2, S * 0.55, S * 0.5);
    glow.addColorStop(0, c + 'cc');
    glow.addColorStop(0.6, c + '55');
    glow.addColorStop(1, c + '00');
    g.fillStyle = glow;
    g.fillRect(0, 0, S, S);
    const body = g.createRadialGradient(S * 0.42, S * 0.42, S * 0.04, S / 2, S * 0.56, S * 0.36);
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.35, c);
    body.addColorStop(1, '#2a1d4a');
    g.fillStyle = body;
    g.beginPath();
    g.ellipse(S / 2, S * 0.58, S * 0.34, S * 0.33, 0, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = S * 0.02;
    g.strokeStyle = 'rgba(29,22,18,0.8)';
    g.stroke();
    // the emoji
    g.font = `${Math.round(S * 0.42)}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(def.look.icon, S / 2, S * 0.58);
    tex.refresh();
    return key;
  }

  /** an empty texture: the anchor of a monster drawn by its own rig */
  private blankTexture() {
    const key = 'mon__blank';
    if (!this.textures.exists(key)) this.textures.createCanvas(key, 8, 8)?.refresh();
    return key;
  }

  /** the rig follows its anchor image every frame */
  private updateRig(dt: number) {
    const foe = this.foe;
    if (!this.rig || !foe) return;
    const i = foe.img;
    const front = this.heroes.find((h) => !h.down && h.img.visible);
    this.rig.update(
      dt * (this.time.now < this.slowUntil ? 0.35 : 1),
      { x: i.x, y: i.y, rot: i.rotation, alpha: i.alpha, visible: i.visible, tint: i.isTinted ? i.tintTopLeft : null },
      front ? front.homeX : i.x - 100,
      this.bar.stag > 0,
      foe.sh > 0,
    );
  }

  // ---------- actors ----------

  private clearActors() {
    for (const a of [...this.heroes, ...(this.foe ? [this.foe] : [])]) {
      this.tweens.killTweensOf(a.img);
      a.img.destroy();
      if (a.grave) {
        this.tweens.killTweensOf(a.grave);
        a.grave.destroy();
      }
    }
    this.heroes = [];
    this.foe = undefined;
    this.rig?.destroy();
    this.rig = null;
    this.dizzy?.destroy();
    this.dizzy = undefined;
    this.intentImg?.destroy();
    this.intentImg = undefined;
    for (const o of this.roomObjs) o.destroy();
    for (const gs of this.staticGraves.values()) for (const g of gs) g.setVisible(true);
    for (const r of this.rooms) r.status.setVisible(true);
    this.roomObjs = [];
    this.weakObjs = [];
    this.cards = [];
    this.bar = { v: 0, max: 1, stag: 0, stagLen: 1, wind: null };
    this.mult = [];
    this.pend.clear();
    this.intent = null;
    this.lastOwn = null;
    this.fxl?.clear();
    this.bars?.clear();
    this.under?.clear();
    this.panelG?.clear();
  }

  private standY() {
    return roomTop(this.roomN) + STAND_Y;
  }

  /** the team (with HP as they entered the floor), the floor's monster, its weakness icons and the team panel */
  private async makeActors(fl: FloorLog, res: TowerFightOut, gen: number) {
    this.clearActors();
    const y = this.standY();
    const init = res.init;
    this.heroes = fl.fight.heroes.map((h, i) => {
      const hp = init.hp[i];
      const img = this.add.image(TX + ROOM.door.x, y, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(this.heroH)).setDepth(6).setVisible(false);
      return {
        id: h.build.hero, img, prefix: null, hp, max: res.maxHp[i] || 1, sh: init.sh[i], ult: init.ult?.[i] ?? -1, down: hp <= 0, slot: i,
        homeX: TX + this.slots[i].x, homeY: y, flashUntil: 0, poseUntil: 0, baseScale: chibiScale(this.heroH), h: this.heroH, ui: 0,
      };
    });
    this.reslot();
    // heroes who fell on an earlier floor stay there (their stone is in that room); this room's own stones hide while it replays
    for (const h of this.heroes) if (h.down) h.img.setVisible(false);
    for (const g of this.staticGraves.get(this.roomN) ?? []) g.setVisible(false);
    this.foeId = fl.monster;
    this.bossRoom = fl.kind !== 'normal';
    const fh = RIG_H[fl.monster] ?? FOE_H[fl.kind] ?? FOE_H.normal;
    const rigged = fl.monster in RIG_H;
    const img = this.add.image(TX + FOE_X, y + 8, rigged ? this.blankTexture() : this.monsterTexture(fl.monster)).setOrigin(0.5, 1).setDisplaySize(fh, fh).setDepth(5.5).setVisible(false);
    if (rigged) {
      this.rig = makeRig(fl.monster, this, fh, 5.5, false, this.lookOn(fl).v);
      this.rig?.hide();
    }
    this.foe = {
      id: fl.monster, img, prefix: null, hp: init.hp[this.heroes.length], max: res.foeMax, sh: init.sh[this.heroes.length], ult: -1, down: false, slot: 0,
      homeX: TX + FOE_X, homeY: y + 8, flashUntil: 0, poseUntil: 0, baseScale: img.scale, h: fh, ui: 1,
    };
    this.bar = { v: init.bar[0], max: init.bar[1] || 1, stag: 0, stagLen: 1, wind: null };
    this.mult = init.ult?.slice(this.heroes.length) ?? [];
    this.dizzy = this.add.text(img.x + fh * 0.2, y - fh * 0.82, '💫', { fontSize: '24px' }).setOrigin(0.5).setDepth(11).setVisible(false);
    this.tweens.add({ targets: this.dizzy, angle: 360, duration: 900, repeat: -1 });
    this.makeWeakIcons(fl.monster);
    this.rooms[this.roomN - 1]?.status.setVisible(false);
    this.makePanel();
    await Promise.all(
      this.heroes.map(async (a, i) => {
        const b = fl.fight.heroes[i].build;
        // the player's own Tower team: each hero in its Dressing Room look
        // a rules 3 climb: the worn weapon's tier ornament and special glow (looks only)
        const arm = armOf(this.show?.climb.team.heroes.find((h) => h.build.hero === b.hero)?.gear?.weapon);
        const key = this.show?.keys?.[i];
        const p = await ensureChibi(this, key ?? b.hero, key ? myLook(key, 0) : this.lookFor(b, heroName(a.id)), arm);
        if (gen !== this.gen) return;
        a.prefix = p;
        a.img.setTexture(p + '_idle');
        this.cards[i]?.portrait.setTexture(p + '_idle');
      }),
    );
    if (gen !== this.gen) throw new Cancelled();
    // the monster bobs while it waits
    img.setVisible(true);
    if (this.rig) return;
    this.tweens.add({ targets: img, scaleY: img.scaleY * 0.96, scaleX: img.scaleX * 1.02, duration: 800, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  /** where the monster's bars sit: left edge, width, top */
  private foeBars() {
    const foe = this.foe!;
    const w = this.bossRoom ? 124 : 104;
    return { x: foe.homeX - w / 2, w, top: this.standY() - foe.h - 16 };
  }

  /** the monster's weak lines (gold rim) and resisted lines (dim) as icons under its stagger bar */
  private makeWeakIcons(id: string) {
    const m = MONSTERS_BY_ID[id];
    if (!m || !this.foe) return;
    const { x, top } = this.foeBars();
    const y = top + 23;
    const add = (line: string, i: number, weak: boolean) => {
      const cx = x + 6 + i * 17;
      const rim = this.add.circle(cx, y, 7.5, 0x1d1612, 0.9).setStrokeStyle(1.5, weak ? 0xffd56b : 0x7a7290).setDepth(7.5);
      const key = `ln_${line}`;
      const icon = this.textures.exists(key)
        ? this.add.image(cx, y, key).setDisplaySize(12, 12).setDepth(7.6)
        : this.add.text(cx, y, line.slice(0, 1), { fontFamily: FONT, fontSize: `${this.fs(9, 12)}px`, color: '#fff' }).setOrigin(0.5).setDepth(7.6);
      if (!weak) {
        icon.setAlpha(0.45);
        const slash = this.add.rectangle(cx, y, 14, 1.6, 0xff8a8a).setAngle(-45).setDepth(7.7);
        this.roomObjs.push(slash);
        this.weakObjs.push(slash);
      }
      this.roomObjs.push(rim, icon);
      this.weakObjs.push(rim, icon);
    };
    m.weak.forEach((l, i) => add(l, i, true));
    m.resist.forEach((l, i) => add(l, m.weak.length + i, false));
  }

  /** the team panel under the room: a card per hero with its portrait, HP, shield and ultimate */
  private makePanel() {
    if (!this.teamPanel) {
      this.cards = [];
      return;
    }
    const py = roomTop(this.roomN) + RH + 4;
    const x0 = CX - (3 * CARD_W + 2 * CARD_GAP) / 2;
    this.cards = this.heroes.map((h, i) => {
      const x = x0 + i * (CARD_W + CARD_GAP);
      const portrait = this.add.image(x + 20, py + 42, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(38)).setDepth(31);
      const name = this.add.text(x + 40, py + 3, heroName(h.id), { fontFamily: FONT, fontSize: '11px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 3, fontStyle: 'bold' }).setDepth(31);
      const tag = this.add.text(x + CARD_W - 28, py + 4, '', { fontFamily: FONT, fontSize: '9px', color: '#cfc6ff' }).setOrigin(1, 0).setDepth(31);
      const hpT = this.add.text(x + 40, py + 30, '', { fontFamily: FONT, fontSize: '9px', color: '#ffffff' }).setDepth(31);
      this.roomObjs.push(portrait, name, tag, hpT);
      return { x, y: py, portrait, name, tag, hpT, tagText: '', hpText: '' };
    });
    this.syncText();
    this.layoutCards();
  }

  /**
   * The team cards' text for the screen as it is. Where the design sizes (11 / 9 px) are readable the card keeps its
   * look: name, bar, the HP number under it. Where they are not (a phone: one world unit is well under a CSS px, or
   * Large text) the card has two rows: name and place, then a taller bar with the HP number on it.
   */
  private layoutCards() {
    const fh = this.fs(9, 19);
    this.cardBig = fh > 10.5;
    const big = this.cardBig;
    for (const c of this.cards) {
      c.name.setFontSize(this.fs(11, 19)).setOrigin(0, big ? 0.5 : 0).setPosition(c.x + 40, c.y + (big ? 12 : 3));
      c.tag.setFontSize(this.fs(9, 19)).setOrigin(1, big ? 0.5 : 0).setPosition(c.x + CARD_W - (big ? 6 : 28), c.y + (big ? 12 : 4));
      c.hpT.setFontSize(fh).setOrigin(big ? 0.5 : 0, big ? 0.5 : 0).setPosition(big ? c.x + 40 + (CARD_W - 70) / 2 : c.x + 40, c.y + (big ? 32.5 : 30));
      c.hpT.setStroke('#1d1612', big ? 3 : 0);
      this.fitCard(c);
    }
  }

  /** a card's texts inside their places: a long name shrinks first, then gives way to the place tag's room */
  private fitCard(c: TowerScene['cards'][number]) {
    // (large layout: the number may reach a little past the bar's ends, up to the ultimate's dot)
    c.hpT.setScale(Math.min(1, (CARD_W - (this.cardBig ? 66 : 44)) / Math.max(1, c.hpT.width)));
    const room = this.cardBig ? CARD_W - 46 - (c.tag.text ? c.tag.width + 6 : 0) : CARD_W - 40 - 30 - (c.tag.text ? c.tag.width + 4 : 0);
    c.name.setScale(Math.min(1, room / Math.max(1, c.name.width)));
  }

  /** the heroes still standing take the formation in fight order (0 = front, nearest the monster) */
  private reslot() {
    let k = 0;
    for (const h of this.heroes) {
      if (h.down) continue;
      h.slot = k++;
      const sl = this.slots[Math.min(2, h.slot)];
      h.homeX = TX + sl.x;
      h.homeY = this.standY() + sl.dy;
      h.baseScale = chibiScale(this.heroH) * sl.s;
      h.h = this.heroH * sl.s;
    }
  }

  /** heroes nearer the camera (lower feet) draw on top */
  private depthOf(a: Actor) {
    return 6 + (a.homeY - this.standY()) * 0.01;
  }

  /** the survivors walk in from the doorway; the monster answers with a roar (a boss with its intro card) */
  private async walkIn(fl: FloorLog, gen: number) {
    const walkers = this.heroes.filter((h) => !h.down).sort((a, b) => a.slot - b.slot);
    const stepMs = this.beat(150);
    const durOf = (h: Actor) => Math.max(this.beat(500), Math.abs(h.homeX - (TX + ROOM.door.x)) * 9 * (2 / (this.speed + 1)));
    walkers.forEach((h, i) => {
      h.img.setPosition(TX + ROOM.door.x, h.homeY).setFlipX(false).setAlpha(0).setVisible(true).setScale(h.baseScale * 0.85).setDepth(this.depthOf(h));
      const delay = i * this.beat(380);
      const dur = durOf(h);
      this.tweens.add({ targets: h.img, alpha: 1, scale: h.baseScale, duration: this.beat(220), delay });
      this.tweens.add({ targets: h.img, x: h.homeX, duration: dur, delay, ease: 'Sine.easeInOut' });
      // a bouncy step: hop and a soft footstep each time a foot lands
      this.tweens.add({
        targets: h.img, y: h.homeY - 7, duration: stepMs, delay, yoyo: true, repeat: Math.max(1, Math.round(dur / (stepMs * 2)) - 1), ease: 'Sine.easeOut',
        onYoyo: () => fightSfx('pop', { vol: 0.25 }),
        onComplete: () => h.img.setY(h.homeY),
      });
    });
    walkers.forEach((h, i) => this.tweens.add({ targets: h, ui: 1, duration: this.beat(260), delay: i * this.beat(380) + durOf(h) }));
    const total = Math.max(0, ...walkers.map((h, i) => i * this.beat(380) + durOf(h)));
    await this.wait(total + 150, gen);
    for (const h of walkers) h.img.setDepth(this.depthOf(h));
    const foe = this.foe;
    if (!foe) return;
    const boss = fl.kind !== 'normal';
    if (this.rig) {
      // its entrance (the slime drops from the ceiling, the golem rises, the wraith fades in, the hydra's heads rear up)
      this.rig.enter();
      await this.wait(this.skip ? 0 : 420, gen);
    }
    if (!this.rig) this.tweens.add({ targets: foe.img, angle: boss ? 6 : 3, duration: 90, yoyo: true, repeat: boss ? 3 : 1, ease: 'Quad.easeOut', onComplete: () => foe.img.setAngle(0) });
    this.cameras.main.shake(boss ? 420 : 220, boss ? 0.012 : 0.006);
    fightSfx('thump');
    monsterVoice(this.foeId, boss ? 'ult' : 'appear');
    if (boss) {
      fightSfx('bell', { pitch: -8 });
      await this.introCard(fl, gen);
    } else {
      this.float(foe.homeX, foe.img.y - foe.h - 34, '!!', '#ff8a8a', 24);
      await this.wait(this.beat(500), gen);
    }
  }

  /** the fight is on already: everybody stands in their place */
  private standIn() {
    for (const h of this.heroes) {
      if (h.down) continue;
      h.img.setPosition(h.homeX, h.homeY).setFlipX(false).setAlpha(1).setVisible(true).setScale(h.baseScale).setDepth(this.depthOf(h));
      h.ui = 1;
    }
    this.rig?.enter();
  }

  /** a boss's intro card: the room dims, its name and title slam in with its weak and resisted lines */
  private async introCard(fl: FloorLog, gen: number) {
    const m = MONSTERS_BY_ID[fl.monster];
    if (!m) return;
    const rt = roomTop(this.roomN);
    const objs: Phaser.GameObjects.GameObject[] = [];
    const dim = this.add.rectangle(TX, rt, RW, RH, 0x0b0820, 0).setOrigin(0, 0).setDepth(25);
    const band = this.add.rectangle(CX, rt + 110, RW + 120, 86, 0x1b1236, 0.92).setStrokeStyle(2, 0xffd56b, 0.8).setAngle(-3).setDepth(26).setScale(1, 0);
    const title = this.add.text(CX, rt + 84, kindTag(fl.kind), { fontFamily: FONT, fontSize: `${this.fs(13, 18)}px`, color: '#ffd56b', stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5).setDepth(27).setAlpha(0);
    const name = this.add
      .text(CX, rt + 108, L(m.name.th, m.name.en), { fontFamily: FONT, fontSize: '30px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 7, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(27)
      .setScale(1.6)
      .setAlpha(0);
    // "Weak" + its line icons, then "Resists" + its icons: laid out in a row, so a larger font moves what follows
    const labStyle = { fontFamily: FONT, fontSize: `${this.fs(11, 18)}px`, color: '#cfc6ff', stroke: '#1d1612', strokeThickness: 3 };
    const row: (Phaser.GameObjects.Text | Phaser.GameObjects.Image)[] = [];
    let cur = CX - 150;
    const part = (word: string, lines: readonly string[]) => {
      if (!lines.length) return;
      const lab = this.add.text(cur, rt + 140, word, labStyle).setOrigin(0, 0.5);
      row.push(lab);
      cur += lab.width + 6;
      for (const l of lines) {
        const key = `ln_${l}`;
        const ic = this.textures.exists(key) ? this.add.image(cur + 11, rt + 140, key).setDisplaySize(18, 18) : this.add.text(cur + 11, rt + 140, l, { fontSize: `${this.fs(10, 12)}px` }).setOrigin(0.5);
        row.push(ic);
        cur += 22;
      }
      cur += 14;
    };
    part(L('จุดอ่อน', 'Weak'), m.weak);
    part(L('ต้าน', 'Resists'), m.resist);
    // a row too long for its place under the name (large text) moves left to stay centred on the band
    const over = Math.max(0, cur - 14 - (CX + 150));
    for (const o of row) o.setX(o.x - over / 2).setDepth(27).setAlpha(0);
    objs.push(dim, band, title, name, ...row);
    this.tweens.add({ targets: dim, fillAlpha: 0.55, duration: 180 });
    this.tweens.add({ targets: band, scaleY: 1, duration: 200, ease: 'Back.easeOut' });
    this.tweens.add({ targets: name, scale: 1, alpha: 1, duration: 260, delay: 120, ease: 'Back.easeOut', onComplete: () => this.cameras.main.shake(160, 0.008) });
    this.tweens.add({ targets: objs.filter((o) => o !== dim && o !== band && o !== name), alpha: 1, duration: 220, delay: 320 });
    await this.wait(this.skip ? 0 : this.beat(1500), gen);
    this.tweens.add({ targets: objs, alpha: 0, duration: 220, onComplete: () => objs.forEach((o) => o.destroy()) });
    await this.wait(this.beat(250), gen);
  }

  /** the floor's result card: cleared or not, the time, breaks and the MVP (most damage to the monster) */
  private resultCard(fl: FloorLog, res: TowerFightOut) {
    const rt = roomTop(this.roomN);
    const dealt = [0, 0, 0];
    for (const e of res.events) if (e.type === 'damage' && e.w === MON && e.by >= 0 && e.by < 3) dealt[e.by] += e.amount;
    const mvp = dealt.indexOf(Math.max(...dealt));
    const ok = fl.cleared;
    const head = ok ? L(`ผ่าน F${fl.n}!`, `F${fl.n} cleared!`) : fl.end === 'time' ? L(`หมดเวลาที่ F${fl.n}`, `Time ran out on F${fl.n}`) : L(`ทีมล้มที่ F${fl.n}`, `Team down on F${fl.n}`);
    const objs: Phaser.GameObjects.GameObject[] = [];
    const card = this.add.rectangle(CX, rt + 100, 280, 100, 0x140e26, 0.92).setStrokeStyle(2, ok ? 0x8fdcb0 : 0xff8a8a).setDepth(26).setScale(0.6).setAlpha(0);
    const t1 = this.add.text(CX, rt + 68, head, { fontFamily: FONT, fontSize: '22px', color: ok ? '#8fdcb0' : '#ff8a8a', stroke: '#1d1612', strokeThickness: 5, fontStyle: 'bold' }).setOrigin(0.5).setDepth(27);
    const t2 = this.add.text(CX, rt + 95, `⏱ ${fightSecs(fl)}s  ·  💫 ${res.breaks} ${L('สะดุด', 'breaks')}`, { fontFamily: FONT, fontSize: `${this.fs(12, 19)}px`, color: '#ffffff', stroke: '#1d1612', strokeThickness: 3 }).setOrigin(0.5).setDepth(27);
    const hero = this.heroes[mvp];
    const t3 = this.add.text(CX + 12, rt + 124, `MVP ${hero ? heroName(hero.id) : ''} · ${dealt[mvp] ?? 0}`, { fontFamily: FONT, fontSize: `${this.fs(13, 19)}px`, color: '#ffd56b', stroke: '#1d1612', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5).setDepth(27);
    const face = hero?.prefix ? this.add.image(t3.x - t3.width / 2 - 13, rt + 136, hero.prefix + '_idle').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(22)).setDepth(27) : null;
    objs.push(card, t1, t2, t3, ...(face ? [face] : []));
    for (const o of objs.slice(1)) (o as unknown as Phaser.GameObjects.Components.Alpha).setAlpha(0);
    this.tweens.add({ targets: card, scale: 1, alpha: 1, duration: 220, ease: 'Back.easeOut' });
    this.tweens.add({ targets: objs.slice(1), alpha: 1, duration: 200, delay: 140 });
    this.roomObjs.push(...objs);
    return objs;
  }

  /** after a clear the team still standing turns and walks back out through the door */
  private async walkOut(gen: number) {
    const door = TX + ROOM.door.x;
    const walkers = this.heroes.filter((h) => !h.down && h.img.visible).sort((a, b) => a.homeX - b.homeX);
    const stepMs = this.beat(140);
    let total = 0;
    walkers.forEach((h, i) => {
      const delay = i * this.beat(200);
      this.tweens.add({ targets: h, ui: 0, duration: this.beat(200), delay });
      const dur = Math.max(this.beat(450), Math.abs(h.img.x - door) * 7 * (2 / (this.speed + 1)));
      total = Math.max(total, delay + dur);
      this.tweens.killTweensOf(h.img);
      h.img.setFlipX(true).setScale(h.baseScale).setY(h.homeY);
      this.tweens.add({ targets: h.img, x: door, duration: dur, delay, ease: 'Sine.easeInOut' });
      this.tweens.add({
        targets: h.img, y: h.homeY - 6, duration: stepMs, delay, yoyo: true, repeat: Math.max(1, Math.round(dur / (stepMs * 2)) - 1),
        onYoyo: () => fightSfx('pop', { vol: 0.2 }),
      });
      this.tweens.add({ targets: h.img, alpha: 0, duration: this.beat(200), delay: delay + Math.max(0, dur - this.beat(150)) });
    });
    // they are leaving: the room's bars and panel stay quiet
    this.intent = null;
    await this.wait(total + this.beat(150), gen);
  }

  /** move a standing hero to its spot */
  private place(a: Actor, animate: boolean) {
    if (a.down) return;
    a.img.setVisible(true).setAngle(0).setAlpha(1).setDepth(this.depthOf(a));
    if (animate) this.tweens.add({ targets: a.img, x: a.homeX, y: a.homeY, scale: a.baseScale, duration: this.beat(320), ease: 'Back.easeOut' });
    else a.img.setPosition(a.homeX, a.homeY).setScale(a.baseScale);
  }

  /** a fallen hero: (animated) falls and vanishes in a puff, then a gravestone drops into the graveyard corner */
  private bury(a: Actor, animate: boolean) {
    if (a.grave) return;
    const used = this.heroes.filter((h) => h.grave).length;
    const gx = TX + ROOM.graves[Math.min(2, used)];
    const gy = this.standY() + 2;
    const grave = this.add.image(gx, gy, 'tw_grave').setOrigin(0.5, 1).setDisplaySize(ART.grave.w, ART.grave.h).setDepth(5.5);
    a.grave = grave;
    if (!animate) {
      a.img.setVisible(false);
      return;
    }
    grave.setVisible(false);
    this.tweens.killTweensOf(a.img);
    this.tweens.add({ targets: a.img, angle: -90, alpha: 0, y: a.img.y + 4, duration: 420, ease: 'Quad.easeIn', onComplete: () => a.img.setVisible(false) });
    sfx('ko', { force: true });
    // a Spare Heart can raise the hero in the same tick: then the soul and the stone never come
    this.time.delayedCall(380, () => {
      if (a.grave !== grave) return;
      this.puff(a.img.x, a.img.y - 30, 0xe6e0ff);
      const soul = this.add.text(a.img.x, a.img.y - 60, '👻', { fontSize: '22px' }).setOrigin(0.5).setDepth(12);
      this.tweens.add({ targets: soul, y: soul.y - 70, alpha: 0, duration: 1100, ease: 'Sine.easeOut', onComplete: () => soul.destroy() });
    });
    this.time.delayedCall(620, () => {
      if (!grave.active || a.grave !== grave) return;
      const sy = grave.y;
      grave.setVisible(true).setY(sy - 90);
      this.tweens.add({ targets: grave, y: sy, duration: 420, ease: 'Bounce.easeOut' });
      this.time.delayedCall(180, () => {
        fightSfx('thump', { vol: 0.8 });
        this.puff(gx, sy - 4, 0xb9a27c);
      });
    });
  }

  /** a Spare Heart: the grave crumbles and the hero stands up */
  private unbury(a: Actor) {
    const g = a.grave;
    if (!g) return;
    a.grave = undefined;
    // stop the fall still playing if the hero fell this very tick (it would hide the raised hero when it ends)
    this.tweens.killTweensOf(a.img);
    this.puff(g.x, g.y - 20, 0xff9cc2);
    this.tweens.add({ targets: g, alpha: 0, scale: g.scale * 1.3, duration: 250, onComplete: () => g.destroy() });
    a.img.setVisible(true).setAlpha(0).setAngle(0).setScale(a.baseScale).setX(g.x).setY(this.standY());
    if (a.prefix) a.img.setTexture(a.prefix + '_idle');
    this.tweens.add({ targets: a.img, alpha: 1, duration: 300 });
    this.float(g.x, g.y - 70, L('💗 หัวใจสำรอง!', '💗 Spare Heart!'), '#ff9cc2', 18);
    a.ui = 0;
    this.tweens.add({ targets: a, ui: 1, duration: 300, delay: 300 });
    sfx('pickup');
  }

  /** a little cloud of dust */
  /** what floor n of the climb being shown gave (shared/towerLoot.ts; none on Practice) */
  private floorLoot(n: number): FloorLoot | null {
    return this.show?.climb.rewards.floors?.find((e) => e.n === n) ?? null;
  }

  /**
   * What a cleared floor drops, as pieces: exactly what it gave (one piece per ore, stardust, Moonstone, egg, equipment
   * drop and light shard; capped so a big floor stays readable). Practice gives nothing, so nothing drops. The Knight
   * demo: its own coins (demoSim demoCoins).
   */
  private lootOf(n: number): { shape: 'shard' | 'coin' | 'gem'; color: number }[] {
    const out: { shape: 'shard' | 'coin' | 'gem'; color: number }[] = [];
    const add = (k: number, shape: 'shard' | 'coin' | 'gem', color: number) => { for (let i = 0; i < k; i++) out.push({ shape, color }); };
    if (this.demoMusic) {
      add(demoCoins(n), 'coin', 0xffd56b);
      return out;
    }
    const e = this.floorLoot(n);
    if (!e) return out;
    add(Math.min(e.ore, 8), 'coin', 0xb9a58c);
    add(Math.min(e.stardust, 8), 'shard', 0xffe27a);
    add(Math.min(e.shards, 8), 'shard', 0xbfe6ff);
    add(e.moonstone, 'gem', 0xbfd4ff);
    for (const k of e.eggs) add(1, 'gem', k === 'boss' ? 0xff9cc2 : 0xfff1c9);
    add(e.gear, 'gem', 0xff9a4a);
    return out;
  }

  /** the loot: pieces burst from the fallen monster, bounce on the floor, then fly one by one into the front hero */
  private async loot(n: number, gen: number) {
    const foe = this.foe;
    const to = this.heroes.find((h) => !h.down);
    if (!foe || !to) return;
    const items = this.lootOf(n);
    if (!items.length) return;
    const from = { x: foe.homeX, y: foe.img.y - foe.h * 0.45 };
    const floorY = this.standY() - 6;
    const burst = this.beat(520);
    const rest = this.beat(260);
    const gap = this.beat(55);
    const fly = this.beat(340);
    fightSfx('pop', { pitch: 4 });
    fightSfx('bell', { pitch: 12, vol: 0.5 });
    items.forEach((it, i) => {
      const big = it.shape === 'gem';
      const glow = this.add.circle(0, 0, big ? 13 : 7, it.color, 0.35).setBlendMode(Phaser.BlendModes.ADD);
      const body =
        it.shape === 'coin'
          ? this.add.circle(0, 0, 5, it.color).setStrokeStyle(1.5, 0xb07a10)
          : this.add.star(0, 0, it.shape === 'gem' ? 6 : 4, big ? 4 : 2, big ? 10 : 6, it.color).setStrokeStyle(1, 0xffffff, 0.9);
      const p = this.add.container(from.x, from.y, [glow, body]).setDepth(12).setScale(0.2);
      // out of the monster: a spread towards the team's side, falling to the floor with a bounce
      const lx = from.x - 20 - ((i * 37) % 120) + (i % 2 ? 14 : -8);
      this.tweens.add({ targets: p, scale: big ? 1.3 : 1, duration: this.beat(160), ease: 'Back.easeOut' });
      this.tweens.add({ targets: p, x: { value: lx, ease: 'Quad.easeOut' }, y: { value: floorY - (big ? 6 : 0), ease: 'Bounce.easeOut' }, angle: (i % 2 ? 1 : -1) * 220, duration: burst });
      this.tweens.add({ targets: glow, alpha: 0.12, duration: 260, yoyo: true, repeat: -1, delay: (i * 70) % 260 });
      // then into the hero, one after another, each with a rising pickup note
      const target = this.chest(to);
      this.tweens.add({
        targets: p, x: target.x, y: target.y, scale: 0.35, duration: fly, ease: 'Quad.easeIn', delay: burst + rest + i * gap,
        onComplete: () => {
          p.destroy();
          if (gen !== this.gen) return;
          fightSfx('coin', { pitch: Math.min(14, Math.floor(i * 0.8)) + (big ? -5 : 0), vol: big ? 1 : 0.8 });
          const ring = this.add.circle(target.x, target.y, big ? 10 : 5, it.color, 0.6).setDepth(12).setBlendMode(Phaser.BlendModes.ADD);
          this.tweens.add({ targets: ring, scale: big ? 3.2 : 2, alpha: 0, duration: 260, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
          if (big) fightSfx('bell', { pitch: 9, vol: 0.7 });
        },
      });
    });
    await this.wait(burst + rest + items.length * gap + fly + this.beat(120), gen);
    // all in: the hero glows for a moment
    to.img.setTintFill(0xfff2c0);
    this.time.delayedCall(90, () => to.img.clearTint());
    fightSfx('heal', { pitch: 7, vol: 0.7 });
  }

  private puff(x: number, y: number, color: number) {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const c = this.add.circle(x, y, 5 + (i % 3) * 2, color, 0.85).setDepth(11);
      this.tweens.add({ targets: c, x: x + Math.cos(a) * 24, y: y + Math.sin(a) * 14 - 6, scale: 0.2, alpha: 0, duration: 420, ease: 'Quad.easeOut', onComplete: () => c.destroy() });
    }
  }

  private tokens(ts: Token[]) {
    const y = roomTop(this.roomN) + 60;
    ts.forEach((k, i) => this.float(CX, y + i * 20, tokenText(k), '#ffe3a3', 14, i * 120));
    if (ts.some((k) => k.k === 'supply')) sfx('pickup');
  }

  // ---------- the fight ----------

  private playFight(res: TowerFightOut, builds: Build[], gen: number, from = 0) {
    return new Promise<void>((resolve, reject) => {
      this.cur = {
        res, builds, ei: 0, ni: 0, mi: 0, clock: 0,
        done: () => {
          this.cur = null;
          this.intent = null;
          if (gen === this.gen) resolve();
          else reject(new Cancelled());
        },
      };
      if (!from) return;
      // the part that is over already: only how it left everybody
      const c = this.cur;
      const evs = res.events;
      for (; c.ei < evs.length && evs[c.ei].t <= from; c.ei++) if (evs[c.ei].type === 'heart') this.onHeart((evs[c.ei] as { w: number }).w);
      if (c.ei) this.snap(evs[c.ei - 1].s, true);
      c.ni = c.mi = c.ei;
      c.clock = from;
    });
  }

  private tickFight(dt: number) {
    const c = this.cur;
    if (!c) return;
    const evs = c.res.events;
    if (this.skip) {
      // jump to the end: bury whoever fell, raise the hearts' heroes
      for (; c.ei < evs.length; c.ei++) if (evs[c.ei].type === 'heart') this.onHeart(evs[c.ei].w);
      const last = evs.at(-1);
      if (last) this.snap(last.s, true);
      this.bar.wind = null;
      return c.done();
    }
    if (this.time.now < this.holdUntil) return;
    const tps = TPS * this.speed;
    // a break plays in slow motion for a moment
    c.clock += (dt / 1000) * tps * (this.time.now < this.slowUntil ? 0.25 : 1);
    // notes: a skill starts falling NOTE_MS before its cast, so it lands on the beat
    const lead = (NOTE_MS / 1000) * tps;
    while (c.ni < evs.length && evs[c.ni].t - lead <= c.clock) {
      const e = evs[c.ni++];
      const ms = Math.max(60, ((e.t - c.clock) / tps) * 1000);
      if (e.type === 'cast' && !e.echo && e.w < MON) this.note(e.w, e.skill, c.builds[e.w], e.idx, ms, false);
      else if (e.type === 'ult' && e.w < MON) this.note(e.w, '', c.builds[e.w], -1, ms, true);
      else if (e.type === 'move') this.monNote(e.move, !!e.ult, ms);
    }
    while (c.ei < evs.length && evs[c.ei].t <= c.clock) {
      const e = evs[c.ei];
      // a rigged monster's ultimate plays its cut-scene first; the fight waits for it
      if (this.rig && e.type === 'move' && e.ult && c.cutAt !== c.ei) {
        c.cutAt = c.ei;
        this.monsterCut(e.move, e.targets);
        return;
      }
      this.onEvent(e, c.builds);
      c.ei++;
    }
    // the monster's intent: its next move (and who it hits) shows up to INTENT_TICKS before it lands
    while (c.mi < evs.length && (evs[c.mi].type !== 'move' || evs[c.mi].t < c.clock)) c.mi++;
    const nx = evs[c.mi];
    this.intent = nx && nx.type === 'move' && nx.t - c.clock <= INTENT_TICKS && this.bar.stag <= 0 ? { move: nx.move, ult: !!nx.ult, targets: nx.targets } : null;
    this.paintIntent();
    if (c.ei >= evs.length) c.done();
  }

  private who(w: number): Actor | undefined {
    return w === MON ? this.foe : w >= 0 ? this.heroes[w] : undefined;
  }

  /** a fighter's chest (effects land here) */
  private chest(a: Actor) {
    return { x: a.img.x, y: a.img.y - a.h * 0.45 };
  }

  /** the ring above a fighter's head where notes land */
  private ringY(a: Actor) {
    if (a === this.foe) return this.standY() - a.h - 44;
    return a.img.y - a.h - 22;
  }

  /** the move's effect glyph (intent icon, move notes) */
  private moveGlyph(id: string) {
    const m = MONSTERS_BY_ID[this.foeId];
    const mv = m?.moves.find((x) => x.id === id) ?? m?.ults?.find((x) => x.id === id);
    return !mv ? '⚔' : mv.heal ? '💚' : mv.shield ? '🛡' : mv.thorns ? '🌵' : mv.freeze ? '❄' : mv.burn ? '🔥' : mv.poison ? '☠' : mv.slow ? '🐌' : mv.addTimes ? '🐍' : mv.target === 'all' ? '💥' : '⚔';
  }

  /** the intent badge next to the monster's bars */
  private paintIntent() {
    const it = this.intent;
    const foe = this.foe;
    if (!it || !foe || foe.down) {
      this.intentImg?.setVisible(false);
      return;
    }
    const { x, w, top } = this.foeBars();
    const key = this.badge(this.moveGlyph(it.move), it.ult);
    if (!this.intentImg) this.intentImg = this.add.image(0, 0, key).setDepth(8);
    const s = 1 + 0.08 * Math.sin(this.time.now / 120);
    this.intentImg.setTexture(key).setPosition(x + w + 14, top + 6).setDisplaySize(20 * s, 20 * s).setVisible(true);
  }

  /** a skill note: falls from the top of the room onto the caster's ring, then bangs */
  private note(w: number, id: string, build: Build, idx: number, ms: number, ult: boolean) {
    const a = this.who(w);
    if (!a || a.down || a.ui < 0.5) return;
    const x = a.homeX;
    const y = this.ringY(a);
    const top = roomTop(this.roomN) - 20;
    const color = ult ? 0xffd56b : lineColor(id);
    const key = `sk_${id}`;
    const obj: Phaser.GameObjects.Image | Phaser.GameObjects.Arc = !ult && HAS_ICON.has(id) && this.textures.exists(key)
      ? this.add.image(x, top, key).setDisplaySize(22, 22)
      : this.add.circle(x, top, 10, color).setStrokeStyle(3, 0xffffff);
    obj.setDepth(11);
    const trail = this.add.rectangle(x, top, 4, 1, color, 0.4).setOrigin(0.5, 0).setDepth(10.5);
    this.tweens.add({
      targets: obj, y, duration: ms, ease: 'Quad.easeIn',
      onUpdate: () => trail.setSize(4, Math.max(1, obj.y - top)),
      onComplete: () => {
        trail.destroy();
        const inst = idx >= 0 ? build.skills[idx] : undefined;
        const name = ult ? L('✦ ท่าไม้ตาย!', '✦ ULTIMATE!') : inst ? nodeOf(inst).name : (SKILLS[id]?.name ?? id);
        this.bang(obj, x, y, color, name, ult);
      },
    });
  }

  /** a monster move's note: a badge with the move's effect falls onto the monster's ring and bangs with the move's name */
  private monNote(id: string, ult: boolean, ms: number) {
    const a = this.foe;
    if (!a || a.down) return;
    const x = a.homeX;
    const y = this.ringY(a);
    const top = roomTop(this.roomN) - 20;
    const color = ult ? 0xffd56b : 0xff6b7a;
    const obj = this.add.image(x, top, this.badge(this.moveGlyph(id), ult)).setDisplaySize(ult ? 36 : 28, ult ? 36 : 28).setDepth(11);
    const trail = this.add.rectangle(x, top, 5, 1, color, 0.45).setOrigin(0.5, 0).setDepth(10.5);
    this.tweens.add({
      targets: obj, y, duration: ms, ease: 'Quad.easeIn',
      onUpdate: () => trail.setSize(5, Math.max(1, obj.y - top)),
      onComplete: () => {
        trail.destroy();
        this.bang(obj, x, y, color, (ult ? '✦ ' : '') + moveName(this.foeId, id), ult);
      },
    });
  }

  /** a round move badge (texture mvb_*): red for a move, gold for an ultimate */
  private badge(glyph: string, ult: boolean) {
    const key = `mvb_${ult ? 'u' : 'm'}_${glyph}`;
    if (this.textures.exists(key)) return key;
    const S = 40 * ZOOM;
    const tex = this.textures.createCanvas(key, S, S);
    if (!tex) return '__DEFAULT';
    const g = tex.getContext();
    const grd = g.createRadialGradient(S * 0.4, S * 0.35, S * 0.05, S / 2, S / 2, S / 2);
    grd.addColorStop(0, ult ? '#fff4c2' : '#ffd0d6');
    grd.addColorStop(1, ult ? '#d99a1e' : '#b8304a');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(S / 2, S / 2, S * 0.46, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = S * 0.07;
    g.strokeStyle = '#ffffff';
    g.stroke();
    g.font = `${Math.round(S * 0.5)}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(glyph, S / 2, S * 0.54);
    tex.refresh();
    return key;
  }

  /** a note lands: burst ring, flash, the icon pops and fades, the name jumps out */
  private bang(obj: Phaser.GameObjects.Image | Phaser.GameObjects.Arc, x: number, y: number, color: number, name: string, ult: boolean) {
    const ring = this.add.circle(x, y, 12).setStrokeStyle(3, color).setDepth(11);
    this.tweens.add({ targets: ring, scale: ult ? 3.6 : 2.2, alpha: 0, duration: 360, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    const flash = this.add.circle(x, y, 13, 0xffffff, 0.85).setDepth(11.5);
    this.tweens.add({ targets: flash, scale: 1.8, alpha: 0, duration: 180, onComplete: () => flash.destroy() });
    const s = obj.scale;
    this.tweens.add({ targets: obj, scale: s * (ult ? 2.2 : 1.7), alpha: 0, duration: 400, ease: 'Back.easeOut', onComplete: () => obj.destroy() });
    const t = this.add
      .text(x, y - 16, name, { fontFamily: FONT, fontSize: `${this.fs(ult ? 15 : 10)}px`, color: '#ffffff', stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(12)
      .setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 140, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, y: y - 32, alpha: 0, duration: 460, delay: 340, onComplete: () => t.destroy() });
    fightSfx('whoosh', { vol: 0.5 });
  }

  /** HP, shields, ultimates and the stagger bar from an event snapshot; heroes who fell are buried (no animation when quiet or skipping) */
  private snap(s: TowerEvent['s'], quiet = false) {
    this.heroes.forEach((h, i) => {
      h.hp = s.hp[i];
      h.sh = s.sh[i];
      h.ult = s.ult?.[i] ?? -1;
      if (h.hp <= 0 && !h.down) {
        h.down = true;
        this.bury(h, !quiet && !this.skip);
        this.reslot();
        for (const x of this.heroes) this.place(x, !quiet);
      }
    });
    if (this.foe) {
      // the snapshot lists the heroes, then the monster (index 1-3 with 1-3 heroes; events name it MON)
      this.foe.hp = s.hp[this.heroes.length];
      this.foe.sh = s.sh[this.heroes.length];
    }
    if (s.ult) this.mult = s.ult.slice(this.heroes.length);
    this.bar.v = s.bar[0];
    this.bar.max = s.bar[1] || 1;
    this.bar.stag = s.bar[2];
    this.dizzy?.setVisible(s.bar[2] > 0 && (this.foe?.hp ?? 0) > 0);
  }

  private onHeart(w: number) {
    const h = this.heroes[w];
    if (!h) return;
    h.down = false;
    this.unbury(h);
    this.reslot();
    for (const x of this.heroes) this.place(x, true);
  }

  private onEvent(e: TowerEvent, builds: Build[]) {
    if (e.type === 'heart') this.onHeart(e.w);
    this.snap(e.s);
    switch (e.type) {
      case 'cast': {
        const a = this.who(e.w);
        if (!a || a.down || e.w === MON) break;
        this.pose(a, 'cast', 260);
        this.castFx(a, e.skill, builds[e.w]?.skills[e.idx]);
        break;
      }
      case 'ult': {
        const a = this.who(e.w);
        if (!a || a.down || e.w === MON) break;
        heroVoice(e.hero, 'ult');
        this.pose(a, 'cast', 600);
        this.cutIn(a);
        break;
      }
      case 'move':
        this.onMove(e.move, !!e.ult, e.targets);
        break;
      case 'windup': {
        const name = moveName(this.foeId, e.ult);
        this.bar.wind = { name, start: this.time.now, ms: ((e.ticks / TPS) * 1000) / this.speed };
        this.rig?.windup(this.bar.wind.ms);
        this.banner(L(`⚠ ${name} กำลังมา! ตีให้สะดุด!`, `⚠ ${name} incoming! Break it!`), '#ff8a8a');
        fightSfx('bell', { pitch: -10, vol: 0.8 });
        monsterVoice(this.foeId, 'windup');
        break;
      }
      case 'interrupt':
        this.bar.wind = null;
        this.banner(L('✋ ขัดจังหวะ!', '✋ INTERRUPTED!'), '#8fdcb0');
        this.rig?.dizzy(600);
        this.crack();
        fightSfx('crack');
        break;
      case 'break':
        this.bar.wind = null;
        this.bar.stagLen = e.ticks;
        this.onBreak();
        this.rig?.dizzy(((e.ticks / TPS) * 1000) / this.speed);
        break;
      case 'recover': {
        const foe = this.foe;
        if (foe) {
          this.rig?.recover();
          this.tweens.add({ targets: foe.img, angle: 0, duration: 200 });
          foe.img.clearTint();
          this.float(foe.homeX, foe.img.y - foe.h * 0.7, L('ลุกแล้ว', 'Recovered'), '#cfc6ff', 12);
        }
        break;
      }
      case 'seal': {
        const a = this.who(e.w);
        if (a) {
          this.float(a.homeX, a.img.y - a.h - 44, `✨ ${SEAL_DEFS[e.line]?.name ?? e.line}`, '#ffe3a3', 12);
          fightSfx('bell', { pitch: 7, vol: 0.6 });
        }
        break;
      }
      case 'damage': {
        const a = this.who(e.w);
        if (!a || e.amount <= 0) break;
        this.hit(a, e.amount, e.kind);
        if (e.w === MON && e.by >= 0 && e.by < MON) this.weakPop(e.kind === 'burn' ? 'burn' : e.kind === 'poison' ? 'poison' : SKILLS[e.src]?.line);
        break;
      }
      case 'heal':
      case 'shield': {
        const a = this.who(e.w);
        if (!a || e.amount <= 0 || a.down) break;
        if (e.share) {
          // an ally's 50% share: a beam from the hero who healed / shielded this tick
          const from = this.lastOwn && this.lastOwn.t === e.t ? this.heroes[this.lastOwn.w] : undefined;
          this.beam(from, a, e.type === 'heal' ? 0x8fdcb0 : 0x9fd3ff);
        } else {
          if (e.w < MON) this.lastOwn = { w: e.w, t: e.t };
          this.add2(a, e.type, e.amount);
          if (e.type === 'heal') fightSfx('heal');
          else sfx('shield', { volume: 0.5 });
        }
        break;
      }
      case 'fatigue':
        if (this.foe) this.banner(L('⏳ เหนื่อยล้า: มอนสเตอร์รับดาเมจ ×3', '⏳ Fatigue: the monster takes ×3'), '#cfc6ff');
        break;
      case 'status':
        if (e.status === 'freeze' && e.value > 0) fightSfx('crack');
        else if (e.status === 'evade') {
          const a = this.who(e.w);
          if (a && a === this.foe) this.rig?.dodge?.();
          if (a) this.float(a.homeX, a.img.y - a.h, L('หลบ!', 'Dodge!'), '#cfe8ff', 12);
          fightSfx('whoosh', { pitch: 6, vol: 0.6 });
        }
        break;
    }
  }

  /** a hero's skill: melee lines dash to the monster and back, others throw a bolt; the skill's effects play (fx.ts) */
  private castFx(a: Actor, skill: string, inst: Build['skills'][number] | undefined) {
    const foe = this.foe;
    const line = SKILLS[skill]?.line ?? 'none';
    const lm = 2 / (this.speed + 1);
    const plan = inst ? fxPlan(inst) : { c: [], t: [] };
    const c = this.chest(a);
    for (const k of plan.c) if (k !== 'bubble') this.fxl.play(k, c.x, c.y, 1, 0.5, lm, 0.45);
    if (!foe || foe.down || line === 'shield' || line === 'heal') return;
    const f = this.chest(foe);
    const fx = f.x - foe.h * 0.25;
    let delay = 0;
    if (line === 'hit' || line === 'dodge') {
      // dash in, strike, dash back
      const to = foe.homeX - foe.h * 0.38 - 6;
      a.img.setDepth(7);
      delay = this.beat(110);
      this.tweens.add({
        targets: a.img, x: to, duration: delay, ease: 'Quad.easeOut', yoyo: true, hold: this.beat(60),
        onComplete: () => a.img.setX(a.homeX).setDepth(this.depthOf(a)),
      });
    } else {
      // a bolt in the line's colour
      delay = this.beat(160);
      const orb = this.add.circle(c.x + 10, c.y, 5, lineColor(skill)).setStrokeStyle(2, 0xffffff, 0.9).setDepth(11).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: orb, x: fx, y: f.y, duration: delay, ease: 'Quad.easeIn', onComplete: () => orb.destroy() });
      this.lunge(a, 10);
    }
    this.fxl.baseDelay = delay;
    for (const k of plan.t) this.fxl.play(k, fx, f.y, 1, 1, lm, 0.7);
    this.fxl.baseDelay = 0;
  }

  /** a hero's ultimate: the room dims and a banner in the hero's own look (ULT_LOOK) sweeps across with the ultimate's
   *  name, then the hero's signature effect plays in the room (ultSig); the fight holds for a moment */
  private cutIn(a: Actor) {
    if (this.skip) return;
    const rt = roomTop(this.roomN);
    const hold = this.beat(980);
    this.busyUntil = this.time.now + hold * 1.05;
    this.holdUntil = this.time.now + hold;
    const look = ULT_LOOK[a.id] ?? ULT_LOOK_NONE;
    const col = look.color;
    const dim = this.add.rectangle(TX, rt, RW, RH, look.dim, 0).setOrigin(0, 0).setDepth(25);
    const band = this.add.rectangle(CX - RW, rt + 112, RW + 160, 74, look.band, 0.94).setStrokeStyle(4, col, 1).setAngle(look.tilt).setDepth(26);
    const streak = this.add.rectangle(CX - RW, rt + 112, RW + 160, 6, col, 0.9).setAngle(look.tilt).setDepth(26.5);
    const glyph = this.add.text(CX + RW, rt + 112, look.glyph, { fontFamily: FONT, fontSize: '54px' }).setOrigin(0.5).setAngle(look.tilt).setAlpha(0.35).setDepth(26.2);
    const face = this.add.image(CX - RW, rt + 150, a.prefix ? a.prefix + '_cast' : '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(120)).setDepth(27);
    const t = this.add
      .text(CX + 70, rt + 100, `${look.glyph} ${heroName(a.id)}`, { fontFamily: FONT, fontSize: '24px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 6, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(27)
      .setAlpha(0);
    const ultName = HEROES_BY_ID[a.id]?.ult.name;
    const hex = '#' + col.toString(16).padStart(6, '0');
    const t2 = this.add
      .text(CX + 70, rt + 126, ultName ? `★ ${ultName} ★` : L('ท่าไม้ตาย!', 'ULTIMATE!'), { fontFamily: FONT, fontSize: `${this.fs(15)}px`, color: hex, stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(27)
      .setAlpha(0);
    const objs = [dim, band, streak, glyph, face, t, t2];
    this.tweens.add({ targets: dim, fillAlpha: 0.5, duration: hold * 0.2 });
    this.tweens.add({ targets: [band, streak], x: CX, duration: hold * 0.25, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: glyph, x: CX + 210, duration: hold * 0.35, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: face, x: CX - 110, duration: hold * 0.3, ease: 'Back.easeOut' });
    this.tweens.add({ targets: [t, t2], alpha: 1, duration: hold * 0.2, delay: hold * 0.2 });
    this.tweens.add({ targets: streak, scaleX: 1.3, alpha: 0, duration: hold * 0.5, delay: hold * 0.25 });
    this.time.delayedCall(hold * 0.55, () => this.tweens.add({ targets: objs, alpha: 0, duration: hold * 0.15, onComplete: () => objs.forEach((o) => o.destroy()) }));
    this.time.delayedCall(hold * 0.6, () => this.ultSig(a, hold * 0.45));
    this.cameras.main.shake(220, 0.008);
    fightSfx('bell', { pitch: look.pitch });
  }

  /**
   * A rigged monster's ultimate as a cut-scene; the fight holds until it lands (bossRig.ts CUT has each one's look).
   * 1. The room goes dark, a band in the boss's colours slams in with its roaring portrait, its name and the move's name.
   * 2. The rig plays the move in the room (Body Slam: she leaps out of the room and crashes on the team; Earthquake: the
   *    golem pounds the floor; Soul Lantern: the wraith drinks the team's souls; Triple Bite: three heads strike; ...).
   *    When it lands: a flash, a shake, rings on the floor, and heroes it hits are squashed.
   */
  private monsterCut(move: string, targets: number[]) {
    const rig = this.rig;
    const foe = this.foe;
    if (!rig || !foe) return;
    monsterVoice(this.foeId, 'ult');
    const look = CUT[move] ?? CUT_NONE;
    const now = this.time.now;
    const rt = roomTop(this.roomN);
    const cutMs = this.beat(900);
    const moveMs = this.beat(look.ms);
    // the fight waits until the rig says the move landed (its callback); the cap only matters if it never does
    this.holdUntil = now + cutMs + moveMs + this.beat(400);
    this.busyUntil = Math.max(this.busyUntil, now + cutMs + moveMs);
    this.bar.wind = null;
    this.intentImg?.setVisible(false);
    const m = MONSTERS_BY_ID[this.foeId];
    const def = m?.ults?.find((u) => u.id === move);
    // 1. the cut-in
    const dim = this.add.rectangle(TX, rt, RW, RH, look.dim, 0).setOrigin(0, 0).setDepth(25);
    const band = this.add.rectangle(CX + RW, rt + 112, RW + 160, 92, look.band, 0.96).setStrokeStyle(4, look.rim, 1).setAngle(5).setDepth(26);
    const streak = this.add.rectangle(CX + RW, rt + 70, RW + 160, 5, look.rim, 0.9).setAngle(5).setDepth(26.5);
    const streak2 = this.add.rectangle(CX + RW, rt + 154, RW + 160, 5, look.rim, 0.9).setAngle(5).setDepth(26.5);
    const face = makeRig(this.foeId, this, 120, 27, true);
    face?.portraitFace();
    const fp = { x: CX + RW, y: rt + 168 };
    // the portrait is destroyed by a tween during the scene's update event, which still calls this listener once after
    let faceOn = true;
    const onUpdate = (_: number, dt: number) => faceOn && face?.update(dt, { x: fp.x, y: fp.y, rot: 0.06, alpha: 1, visible: true, tint: null }, CX - 200, false, false);
    this.events.on('update', onUpdate);
    const t1 = this.add
      .text(CX - 60, rt + 96, m ? L(m.name.th, m.name.en) : '', { fontFamily: FONT, fontSize: `${this.fs(16)}px`, color: look.text, stroke: '#06140a', strokeThickness: 5, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(27)
      .setAlpha(0);
    const t2 = this.add
      .text(CX - 60, rt + 124, `${moveName(this.foeId, move)}!`, { fontFamily: FONT, fontSize: '30px', color: '#ffffff', stroke: '#06140a', strokeThickness: 7, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(27)
      .setScale(1.8)
      .setAlpha(0);
    const objs = [dim, band, streak, streak2, t1, t2];
    this.tweens.add({ targets: dim, fillAlpha: 0.55, duration: cutMs * 0.15 });
    this.tweens.add({ targets: [band, streak, streak2], x: CX, duration: cutMs * 0.22, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: fp, x: CX + 140, duration: cutMs * 0.3, ease: 'Back.easeOut', onComplete: () => face?.roar() });
    this.tweens.add({ targets: t1, alpha: 1, duration: cutMs * 0.15, delay: cutMs * 0.18 });
    this.tweens.add({
      targets: t2, alpha: 1, scale: 1, duration: cutMs * 0.18, delay: cutMs * 0.24, ease: 'Back.easeOut',
      onComplete: () => {
        this.cameras.main.shake(180, 0.01);
        fightSfx('thump', { pitch: -6 });
      },
    });
    this.tweens.add({ targets: [streak, streak2], scaleX: 1.4, alpha: 0, duration: cutMs * 0.5, delay: cutMs * 0.25 });
    fightSfx('bell', { pitch: -10 });
    fightSfx('squish', { pitch: -8 });
    this.time.delayedCall(cutMs * 0.85, () => {
      this.tweens.add({
        targets: objs, alpha: 0, duration: cutMs * 0.15,
        onComplete: () => {
          objs.forEach((o) => o.destroy());
          faceOn = false;
          this.events.off('update', onUpdate);
          face?.destroy();
        },
      });
      this.tweens.add({ targets: fp, x: CX + RW, duration: cutMs * 0.15 });
    });
    // 2. the move in the room
    const team = targets.map((w) => this.heroes[w]).filter((h) => h && !h.down);
    const tx = team.length ? team.reduce((s2, h) => s2 + h.homeX, 0) / team.length : foe.homeX - 160;
    this.time.delayedCall(cutMs, () => {
      if (this.rig !== rig) return;
      fightSfx('whoosh', { pitch: -10 });
      const y = this.standY();
      // Body Slam: her shadow swells over the team while she is up there
      const shadow = look.shadow ? this.add.ellipse(tx, y + 2, 30, 8, 0x000000, 0.0).setDepth(5.2) : null;
      if (shadow) {
        this.tweens.add({ targets: shadow, width: 200, height: 26, fillAlpha: 0.45, duration: moveMs * 0.6, delay: moveMs * 0.15, ease: 'Quad.easeIn' });
        for (const h of team) this.time.delayedCall(moveMs * 0.5, () => this.float(h.homeX, h.img.y - h.h - 10, '!', '#ff8a8a', 18));
      }
      rig.ult(move, { targets: team.map((h) => this.chest(h)), teamX: tx, floorY: y }, moveMs, () => {
        if (this.rig === rig) this.holdUntil = this.time.now;
        shadow?.destroy();
        const cam = this.cameras.main;
        cam.shake(look.shake > 0.02 ? 520 : 300, look.shake);
        cam.flash(140, ...look.flash);
        fightSfx('thump');
        if (def?.hit) {
          fightSfx('crack', { pitch: -10 });
          sfx('ko', { force: true });
        } else fightSfx('bell', { pitch: 4 });
        if (look.rings !== undefined) {
          for (let i = 0; i < 3; i++) {
            const ring = this.add.ellipse(tx, y, 40, 12, 0x000000, 0).setStrokeStyle(5 - i, i ? look.rings : 0xffffff, 0.95).setDepth(5.9);
            this.tweens.add({ targets: ring, scaleX: 9 + i * 3, scaleY: 5 + i * 2, alpha: 0, duration: 520 + i * 160, delay: i * 90, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
          }
        }
        // heroes it hits are squashed flat for a moment
        if (def?.hit) {
          for (const h of team) {
            this.tweens.add({ targets: h.img, scaleY: h.baseScale * 0.55, scaleX: h.baseScale * 1.3, duration: 90, yoyo: true, hold: 220, ease: 'Quad.easeOut', onComplete: () => h.img.setScale(h.baseScale) });
          }
        }
      });
    });
  }

  /** each hero's own ultimate highlight, played in the room after the banner (ms = how long it has, real time) */
  private ultSig(a: Actor, ms: number) {
    if (this.skip || a.down) return;
    const foe = this.foe;
    const rt = roomTop(this.roomN);
    const col = (ULT_LOOK[a.id] ?? ULT_LOOK_NONE).color;
    const me = this.chest(a);
    const f = foe ? this.chest(foe) : { x: TX + FOE_X, y: this.standY() - 60 };
    const fh = foe?.h ?? 120;
    const lm = 2 / (this.speed + 1);
    const cam = this.cameras.main;
    /** tween an object, destroy it when done */
    const live = (o: Phaser.GameObjects.GameObject, cfg: object) => this.tweens.add({ targets: o, ...cfg, onComplete: () => o.destroy() });
    const later = (d: number, fn: () => void) => this.time.delayedCall(d, fn);
    const tintFoe = (c: number, d: number) => {
      if (!foe || foe.down) return;
      foe.img.setTint(c);
      later(d, () => (this.bar.stag > 0 ? foe.img.setTint(0xc9b6ff) : foe.img.clearTint()));
    };
    switch (a.id) {
      case 'assassin': {
        // เงาจันทร์: the room goes dark, a crescent moon rises over the monster and two moonlit cuts cross it
        const dark = this.add.rectangle(TX, rt, RW, RH, 0x05030f, 0).setOrigin(0, 0).setDepth(9.5);
        live(dark, { fillAlpha: 0.6, duration: ms * 0.2, yoyo: true, hold: ms * 0.5 });
        const moon = this.add.graphics().setDepth(10).setPosition(f.x + 30, f.y - fh * 0.55).setAlpha(0);
        moon.fillStyle(0xf4f0ff, 1).fillCircle(0, 0, 22).fillStyle(0x05030f, 1).fillCircle(9, -6, 19);
        live(moon, { alpha: 1, y: moon.y - 10, duration: ms * 0.3, yoyo: true, hold: ms * 0.4 });
        [-1, 1].forEach((d, i) => {
          const cut = this.add.rectangle(f.x, f.y, fh * 1.4, 4, 0xffffff, 1).setAngle(d * 38).setDepth(10.5).setScale(0, 1).setBlendMode(Phaser.BlendModes.ADD);
          later(ms * (0.25 + i * 0.15), () => {
            live(cut, { scaleX: 1, alpha: 0, duration: ms * 0.35, ease: 'Expo.easeOut' });
            fightSfx('whoosh', { pitch: 4 + i * 4 });
            if (i) {
              tintFoe(0xffffff, 120);
              cam.flash(90, 230, 225, 255);
            }
          });
        });
        this.fxl.play('moon', f.x, f.y, -1, 1.3, lm, 1);
        break;
      }
      case 'duelist': {
        // a flurry: green afterimages streak to the monster, a storm of cuts
        for (let i = 0; i < 4; i++) {
          const ghost = this.add.image(me.x, a.img.y, a.img.texture.key).setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(a.img.scaleX).setTint(col).setAlpha(0).setDepth(9).setBlendMode(Phaser.BlendModes.ADD);
          later(ms * i * 0.12, () => {
            live(ghost, { alpha: { from: 0.7, to: 0 }, x: f.x - fh * 0.45 + (i - 1.5) * 16, duration: ms * 0.4, ease: 'Quad.easeOut' });
            this.fxl.play('multi', f.x + (i - 1.5) * 8, f.y + (i % 2 ? -12 : 10), -1, 0.9, lm, 0.6);
            fightSfx('whoosh', { pitch: 8 + i * 3, vol: 0.7 });
          });
        }
        this.fxl.play('speed', me.x, me.y, 1, 1, lm, 1);
        break;
      }
      case 'knight': {
        // a shield dome over the team, then a slab of shield slams down on the monster
        const team = this.heroes.filter((h) => !h.down);
        const cx = team.reduce((s, h) => s + h.homeX, 0) / Math.max(1, team.length);
        const dome = this.add.ellipse(cx, this.standY() - 30, 190, 110, col, 0.18).setStrokeStyle(3, col, 0.95).setDepth(8.5).setScale(0.2);
        live(dome, { scale: 1, duration: ms * 0.3, ease: 'Back.easeOut', yoyo: true, hold: ms * 0.35 });
        sfx('shield', { volume: 0.7 });
        later(ms * 0.4, () => {
          const slab = this.add.rectangle(f.x, f.y - fh, fh * 0.7, 16, col, 0.95).setStrokeStyle(2, 0xffffff, 1).setDepth(10.5);
          live(slab, { y: f.y, alpha: { from: 1, to: 0.2 }, duration: ms * 0.18, ease: 'Quad.easeIn' });
          later(ms * 0.18, () => {
            this.fxl.play('impact', f.x, f.y, -1, 1.5, lm, 1);
            cam.shake(260, 0.016);
            fightSfx('thump');
          });
        });
        break;
      }
      case 'berserker': {
        // a blood-red rage: rings burst off the hero, the hero swells, hearts rise
        for (let i = 0; i < 3; i++) {
          const ring = this.add.circle(me.x, me.y, 14, col, 0).setStrokeStyle(4, 0xff4d6a, 0.9).setDepth(9);
          later(ms * i * 0.15, () => live(ring, { scale: 4.5, alpha: 0, duration: ms * 0.45, ease: 'Cubic.easeOut' }));
        }
        const s = a.img.scaleX;
        this.tweens.add({ targets: a.img, scale: s * 1.25, duration: ms * 0.2, yoyo: true, hold: ms * 0.25, ease: 'Back.easeOut', onComplete: () => a.img.setScale(s) });
        a.img.setTint(0xff8a9a);
        later(ms * 0.7, () => a.img.clearTint());
        cam.flash(140, 255, 70, 90);
        this.fxl.play('heart', me.x, me.y, 1, 1.4, lm, 1);
        this.fxl.play('power', me.x, me.y, 1, 1.2, lm, 1);
        fightSfx('heal', { pitch: -6 });
        fightSfx('thump', { pitch: -4 });
        break;
      }
      case 'pyro': {
        // the burns explode: a pillar of fire on the monster
        const base = this.standY();
        const pillar = this.add.rectangle(f.x, base, fh * 0.75, fh * 1.5, 0xff7a2a, 0.75).setOrigin(0.5, 1).setDepth(10.5).setScale(0.3, 0).setBlendMode(Phaser.BlendModes.ADD);
        const core = this.add.rectangle(f.x, base, fh * 0.32, fh * 1.5, 0xffe08a, 0.9).setOrigin(0.5, 1).setDepth(10.6).setScale(0.3, 0).setBlendMode(Phaser.BlendModes.ADD);
        for (const o of [pillar, core]) live(o, { scaleX: 1, scaleY: 1, duration: ms * 0.25, ease: 'Expo.easeOut', yoyo: true, hold: ms * 0.3 });
        for (let i = 0; i < 3; i++) later(ms * i * 0.12, () => this.fxl.play('flame', f.x + (i - 1) * 14, f.y - i * 16, -1, 1.3, lm, 1));
        tintFoe(0xffa060, ms * 0.7);
        cam.flash(160, 255, 150, 60);
        cam.shake(240, 0.012);
        fightSfx('sizzle');
        break;
      }
      case 'thornguard': {
        // poison spikes burst out of the floor around the monster, purple bubbles boil up
        const base = this.standY() + 4;
        for (let i = 0; i < 9; i++) {
          const hgt = 26 + (i % 3) * 12 + (4 - Math.abs(i - 4)) * 4;
          const sp = this.add
            .triangle(f.x + (i - 4) * fh * 0.13, base, 0, 0, 7, -hgt, 14, 0, i % 2 ? col : 0x7a3fd0, 1)
            .setOrigin(0.5, 1)
            .setStrokeStyle(1.5, 0x2a1440, 1)
            .setDepth(10.5)
            .setScale(1, 0);
          later(ms * Math.abs(i - 4) * 0.05, () => live(sp, { scaleY: 1, duration: ms * 0.18, ease: 'Back.easeOut', yoyo: true, hold: ms * 0.4 }));
        }
        this.fxl.play('spike', f.x, f.y, -1, 1.3, lm, 1);
        later(ms * 0.3, () => this.fxl.play('bubble', f.x, f.y, -1, 1.3, lm, 1));
        tintFoe(0xc49cff, ms * 0.7);
        fightSfx('crack', { pitch: -6 });
        break;
      }
      case 'witch': {
        // the room frosts over, shards rain down, the monster freezes solid
        const frost = this.add.rectangle(TX, rt, RW, RH, 0xbff4ff, 0).setOrigin(0, 0).setDepth(9.5).setBlendMode(Phaser.BlendModes.ADD);
        live(frost, { fillAlpha: 0.28, duration: ms * 0.2, yoyo: true, hold: ms * 0.45 });
        for (let i = 0; i < 12; i++) {
          const sh = this.add.polygon(f.x + (Math.random() - 0.5) * fh * 1.2, rt + 20, [0, -9, 4, 0, 0, 9, -4, 0], i % 2 ? 0xffffff : col, 0.95).setDepth(10.5);
          later(ms * Math.random() * 0.35, () => live(sh, { y: f.y + (Math.random() - 0.5) * fh * 0.6, angle: 180, alpha: { from: 1, to: 0 }, duration: ms * 0.45, ease: 'Quad.easeIn' }));
        }
        this.fxl.play('ice', f.x, f.y, -1, 1.5, lm, 1);
        this.fxl.play('snow', f.x, f.y, -1, 1.2, lm, 1);
        tintFoe(0x9df0ff, ms * 0.9);
        fightSfx('shatter');
        break;
      }
      case 'chrono': {
        // a gale sweeps the room left to right, the team's clocks spin forward
        for (let i = 0; i < 9; i++) {
          const len = 70 + Math.random() * 90;
          const ln = this.add.rectangle(TX - len, rt + 50 + i * 20 + (Math.random() - 0.5) * 8, len, 3, i % 3 ? col : 0xffffff, 0.85).setOrigin(0, 0.5).setDepth(10.5).setBlendMode(Phaser.BlendModes.ADD);
          later(ms * i * 0.04, () => live(ln, { x: TX + RW, alpha: { from: 0.9, to: 0 }, duration: ms * 0.5, ease: 'Sine.easeIn' }));
        }
        for (const h of this.heroes) {
          if (h.down) continue;
          const c = this.chest(h);
          this.fxl.play('speed', c.x, c.y, 1, 1, lm, 0.8);
        }
        this.fxl.play('dispel', me.x, me.y, 1, 1.2, lm, 1);
        fightSfx('whoosh', { pitch: -4 });
        later(ms * 0.2, () => fightSfx('whoosh', { pitch: 6 }));
        break;
      }
      case 'luckycat': {
        // a rain of gold coins pours onto the monster
        for (let i = 0; i < 16; i++) {
          const coin = this.add.ellipse(f.x + (Math.random() - 0.5) * fh * 0.9, rt + 10, 13, 13, 0xffd36e, 1).setStrokeStyle(2, 0xb07a10, 1).setDepth(10.5);
          later(ms * Math.random() * 0.4, () => {
            this.tweens.add({ targets: coin, scaleX: { from: 1, to: 0.2 }, duration: 120, yoyo: true, repeat: 3 });
            live(coin, { y: f.y + (Math.random() - 0.3) * fh * 0.5, alpha: { from: 1, to: 0 }, duration: ms * 0.45, ease: 'Bounce.easeOut' });
          });
          if (i % 4 === 0) later(ms * (0.1 + i * 0.03), () => fightSfx('chain', { pitch: 10 + i }));
        }
        this.fxl.play('power', f.x, f.y, -1, 1.3, lm, 1);
        cam.flash(120, 255, 220, 120);
        break;
      }
      case 'sage': {
        // a great clock face over the room, its hand sweeps a full turn: every skill fires at once
        const cy = rt + 100;
        const r = 56;
        const dial = this.add.graphics().setDepth(9.6).setPosition(CX, cy).setAlpha(0);
        dial.fillStyle(0x1b1640, 0.55).fillCircle(0, 0, r).lineStyle(3, col, 1).strokeCircle(0, 0, r);
        for (let i = 0; i < 12; i++) {
          const an = (i / 12) * Math.PI * 2;
          dial.lineStyle(i % 3 ? 2 : 3, 0xffffff, 0.9).lineBetween(Math.cos(an) * r * 0.78, Math.sin(an) * r * 0.78, Math.cos(an) * r * 0.92, Math.sin(an) * r * 0.92);
        }
        const hand = this.add.rectangle(CX, cy, 4, r * 0.8, 0xffffff, 1).setOrigin(0.5, 1).setDepth(9.7);
        live(dial, { alpha: 1, duration: ms * 0.2, yoyo: true, hold: ms * 0.5 });
        this.tweens.add({ targets: hand, angle: 360, duration: ms * 0.7, ease: 'Cubic.easeInOut' });
        live(hand, { alpha: 0, delay: ms * 0.7, duration: ms * 0.2 });
        this.fxl.play('time', me.x, me.y, 1, 1.3, lm, 1);
        later(ms * 0.6, () => this.fxl.play('gear', f.x, f.y, -1, 1.3, lm, 1));
        fightSfx('bell', { pitch: -8 });
        later(ms * 0.65, () => fightSfx('bell', { pitch: 4 }));
        break;
      }
      default:
        this.fxl.play('impact', f.x, f.y, -1, 1.3, lm, 1);
    }
  }

  /** the bar breaks: slow motion, the bar shatters, the monster reels; hits stay gold while it is staggered */
  private onBreak() {
    const foe = this.foe;
    if (!foe) return;
    this.banner(L('💥 สะดุด!', '💥 BREAK!'), '#ffd56b', true);
    this.slowUntil = this.time.now + this.beat(520);
    this.cameras.main.shake(320, 0.014);
    this.cameras.main.flash(120, 255, 240, 200);
    sfx('ko', { force: true });
    fightSfx('crack');
    this.tweens.add({ targets: foe.img, angle: -10, duration: 160, ease: 'Back.easeOut' });
    foe.img.setTint(0xc9b6ff);
    const { x, w, top } = this.foeBars();
    for (let i = 0; i < 14; i++) {
      const sx = x + (w * i) / 13;
      const shard = this.add.rectangle(sx, top + 11, 6, 4, i % 2 ? 0xffe08a : 0xffb35c).setDepth(12).setAngle(Math.random() * 90);
      this.tweens.add({
        targets: shard, x: sx + (Math.random() - 0.5) * 70, y: top + 11 + (Math.random() - 0.3) * 60, angle: shard.angle + 200, alpha: 0, duration: 520, ease: 'Quad.easeOut',
        onComplete: () => shard.destroy(),
      });
    }
    this.puff(foe.homeX, foe.img.y - foe.h * 0.6, 0xffe3a3);
  }

  /** an interrupted wind-up: the red ring cracks apart */
  private crack() {
    const foe = this.foe;
    if (!foe) return;
    const cx = foe.homeX;
    const cy = foe.img.y - foe.h * 0.5;
    const r = foe.h * 0.6;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const g = this.add.graphics().setDepth(12);
      g.lineStyle(3, 0xffffff, 0.95).beginPath().moveTo(cx + Math.cos(a) * r * 0.75, cy + Math.sin(a) * r * 0.75);
      g.lineTo(cx + Math.cos(a + 0.12) * r * 0.95, cy + Math.sin(a + 0.12) * r * 0.95).lineTo(cx + Math.cos(a - 0.05) * r * 1.15, cy + Math.sin(a - 0.05) * r * 1.15).strokePath();
      this.tweens.add({ targets: g, alpha: 0, duration: 450, delay: 80, onComplete: () => g.destroy() });
    }
  }

  /** a hit on the monster from one of its weak lines pops WEAK!, a resisted one RESIST (at most every 0.45 s each) */
  private weakPop(line?: string) {
    const m = MONSTERS_BY_ID[this.foeId];
    if (!line || !m || !this.foe) return;
    const weak = m.weak.includes(line as never);
    const res = m.resist.includes(line as never);
    if (!weak && !res) return;
    const now = this.time.now;
    const k = weak ? 'w' : 'r';
    if (now - (this.popAt[k] ?? -1e9) < 450) return;
    this.popAt[k] = now;
    if (weak) this.barFlashUntil = now + 160;
    const foe = this.foe;
    this.float(foe.homeX + (weak ? -1 : 1) * foe.h * 0.42, foe.img.y - foe.h * 0.62, weak ? L('จุดอ่อน!', 'WEAK!') : L('ต้าน', 'RESIST'), weak ? '#ffd56b' : '#9a93b8', weak ? 13 : 11);
  }

  /** a monster move: it lunges at its targets (front / back / everyone); an ultimate flashes the room red and pushes the camera in */
  private onMove(id: string, ult: boolean, targets: number[]) {
    const foe = this.foe;
    if (!foe) return;
    if (ult) {
      this.bar.wind = null;
      if (!this.rig) this.banner(`✦ ${moveName(this.foeId, id)}!`, '#ff6b7a', true);
      this.cameras.main.shake(380, 0.016);
      const rt = roomTop(this.roomN);
      const red = this.add.rectangle(TX, rt, RW, RH, 0xff2244, 0.32).setOrigin(0, 0).setDepth(24).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: red, alpha: 0, duration: 650, onComplete: () => red.destroy() });
      this.tZ = Z_ROOM * 1.08;
      this.time.delayedCall(this.beat(500), () => this.mode === 'room' && (this.tZ = Z_ROOM));
      fightSfx('thump');
      fightSfx('bell', { pitch: -6 });
      // a rigged monster roared at its cut-in (monsterCut): here it lands
      monsterVoice(this.foeId, this.rig ? 'big' : 'ult');
    } else {
      fightSfx('whoosh', { pitch: -4, vol: 0.45 });
      monsterVoice(this.foeId, targets.length > 1 ? 'big' : 'attack');
    }
    const glyph = this.moveGlyph(id);
    const aoe = targets.length > 1;
    const t0 = targets.length ? this.heroes[targets[0]] : undefined;
    const reach = aoe ? 40 : t0 ? Math.min(90, Math.max(30, foe.homeX - t0.homeX - foe.h * 0.45)) : 30;
    if (this.rig && !ult) this.rig.attack(id, targets.map((w) => this.heroes[w]).filter((h) => h && !h.down).map((h) => this.chest(h)));
    const th = MONSTERS_BY_ID[this.foeId]?.moves.find((m) => m.id === id)?.thorns;
    if (th) this.rig?.thorns?.((th[1] * 1000) / this.speed);
    if (!(this.rig && ult)) this.tweens.add({ targets: foe.img, x: foe.homeX - reach, duration: 110, yoyo: true, ease: 'Quad.easeOut', onComplete: () => foe.img.setX(foe.homeX) });
    const lm = 2 / (this.speed + 1);
    const kind: FxKind = glyph === '🔥' ? 'flame' : glyph === '❄' ? 'ice' : glyph === '☠' ? 'bubble' : ult || aoe ? 'impact' : 'slash';
    for (const w of targets) {
      const h = this.heroes[w];
      if (!h || h.down) continue;
      const c = this.chest(h);
      this.fxl.baseDelay = 90;
      this.fxl.play(kind, c.x, c.y, -1, ult ? 1 : 0.65, lm, 0.6);
      this.fxl.baseDelay = 0;
    }
    if (glyph === '🛡' || glyph === '💚' || glyph === '🌵') {
      const c = this.chest(foe);
      this.fxl.play(glyph === '🛡' ? 'bubble' : glyph === '💚' ? 'heart' : 'spike', c.x, c.y, -1, 1.2, lm, 1);
    }
    if (aoe) {
      const wave = this.add.ellipse(foe.homeX, this.standY(), 40, 14, ult ? 0xff6b7a : 0xffd0a0, 0.5).setDepth(5.8);
      this.tweens.add({ targets: wave, x: TX + this.slots[1].x, scaleX: 9, alpha: 0, duration: 420, ease: 'Quad.easeOut', onComplete: () => wave.destroy() });
    }
  }

  /** a big centred line over the room (wind-ups, breaks, ultimates) */
  private banner(text: string, color: string, big = false) {
    const y = roomTop(this.roomN) + 92;
    const t = this.add
      .text(CX, y, text, { fontFamily: FONT, fontSize: `${this.fs(big ? 28 : 17)}px`, color, stroke: '#1d1612', strokeThickness: 6, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(13)
      .setScale(0.3);
    this.tweens.add({ targets: t, scale: 1, duration: 180, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, alpha: 0, y: y - 16, duration: 400, delay: big ? 900 : 1100, onComplete: () => t.destroy() });
  }

  /** a shared heal / shield: a beam from the giver to the ally, and a soft glow on the ally */
  private beam(from: Actor | undefined, to: Actor, color: number) {
    const b = this.chest(to);
    if (from && from !== to && !from.down) {
      const a = this.chest(from);
      const g = this.add.graphics().setDepth(6.9).setBlendMode(Phaser.BlendModes.ADD);
      g.lineStyle(3, color, 0.8).lineBetween(a.x, a.y, b.x, b.y);
      this.tweens.add({ targets: g, alpha: 0, duration: 360, onComplete: () => g.destroy() });
    }
    const c = this.add.circle(b.x, b.y, 7, color, 0.35).setDepth(6.8).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: c, scale: 2, alpha: 0, duration: 320, ease: 'Quad.easeOut', onComplete: () => c.destroy() });
  }

  /** add a heal or shield to the fighter's pending number */
  private add2(a: Actor, k: 'heal' | 'shield', n: number) {
    const p = this.pend.get(a) ?? { heal: 0, shield: 0, at: this.time.now };
    p[k] += n;
    this.pend.set(a, p);
  }

  /** float the pending heals and shields (one number each) every ~0.4 s */
  private flushPend() {
    const now = this.time.now;
    for (const [a, p] of this.pend) {
      if (now - p.at < 400) continue;
      this.pend.delete(a);
      if (a.down || a.ui < 0.5) continue;
      const y = a === this.foe ? a.img.y - a.h * 0.7 : a.img.y - a.h - 14;
      if (p.heal) this.float(a.homeX + 12, y, `+${p.heal}`, '#8fdcb0', 12);
      if (p.shield) this.float(a.homeX - 12, y, `🛡${p.shield}`, '#9fd3ff', 11);
    }
  }

  private lunge(a: Actor, dx: number) {
    const dir = a === this.foe ? -1 : 1;
    this.tweens.add({ targets: a.img, x: a.homeX + dir * dx, duration: 80, yoyo: true, ease: 'Quad.easeOut', onComplete: () => a.img.setX(a.homeX) });
  }

  /** a hit lands: a flash, knockback, a number sized by the hit (gold on a staggered monster), and for big hits a pause and a shake */
  private hit(a: Actor, amount: number, kind: string) {
    const share = amount / Math.max(1, a.max);
    const onFoe = a === this.foe;
    const big = onFoe ? share >= 0.05 : share >= 0.12;
    if (!onFoe) this.pose(a, 'hit', 180);
    if (onFoe) a.img.setTint(0xffb0b0);
    if (onFoe) this.rig?.hurt(big);
    if (onFoe && big && a.hp > 0) monsterVoice(this.foeId, 'hurt');
    else a.img.setTintFill(0xffffff);
    a.flashUntil = this.time.now + 70;
    if (kind === 'burn') fightSfx('sizzle', { vol: 0.5 });
    else if (kind === 'poison') fightSfx('sizzle', { pitch: -5, vol: 0.4 });
    else if (big) {
      fightSfx('thump');
      fightSfx('bell', { pitch: -4, vol: 0.6 });
    } else fightSfx('squish', { vol: 0.7 });
    if (kind === 'hit' || kind === 'ult' || kind === 'thorns') {
      const dir = onFoe ? 1 : -1;
      this.tweens.add({ targets: a.img, x: a.homeX + dir * (big ? 12 : 5), duration: 70, yoyo: true, ease: 'Quad.easeOut', onComplete: () => a.img.setX(a.homeX) });
    }
    if (big) {
      this.holdUntil = Math.max(this.holdUntil, this.time.now + 60);
      this.cameras.main.shake(140, 0.007);
    }
    const stag = onFoe && this.bar.stag > 0;
    const color = kind === 'burn' ? '#ffa94d' : kind === 'poison' ? '#b7f06b' : kind === 'fatigue' ? '#cfc6ff' : stag ? '#ffd56b' : onFoe ? '#ffffff' : '#ff6b6b';
    const size = Math.round((stag ? 14 : 12) + Math.min(14, share * (onFoe ? 200 : 80)));
    this.float(a.homeX + (Math.random() - 0.5) * (onFoe ? 70 : 30), a.img.y - a.h * (onFoe ? 0.6 : 0.8) + (Math.random() - 0.5) * (onFoe ? 30 : 10), `-${amount}${big ? '!' : ''}`, color, size);
  }

  private pose(a: Actor, pose: 'cast' | 'hit', ms: number) {
    if (!a.prefix || a.down) return;
    a.img.setTexture(`${a.prefix}_${pose}`);
    a.poseUntil = this.time.now + ms;
  }

  /** end hit flashes and poses whose time is up; standing heroes breathe */
  private restoreLooks() {
    const now = this.time.now;
    for (const a of [...this.heroes, ...(this.foe ? [this.foe] : [])]) {
      if (a.flashUntil && now >= a.flashUntil) {
        a.flashUntil = 0;
        if (a === this.foe && this.bar.stag > 0) a.img.setTint(0xc9b6ff);
        else if (a === this.foe && this.bar.wind) a.img.setTint(0xff9a9a);
        else a.img.clearTint();
      }
      if (a.poseUntil && now >= a.poseUntil) {
        a.poseUntil = 0;
        if (a.prefix && !a.down) a.img.setTexture(`${a.prefix}_idle`);
      }
    }
    if (this.mode !== 'room') return;
    for (const h of this.heroes) {
      // safety net: a standing hero in place (not walking in or out) is never left hidden, faded or tipped over by an
      // animation that was cut short (e.g. a fall still playing when a Spare Heart raised the hero)
      if (!h.down && h.ui >= 1 && this.cur && !this.tweens.isTweening(h.img) && (!h.img.visible || h.img.alpha < 1 || h.img.angle !== 0)) {
        h.img.setVisible(true).setAlpha(1).setAngle(0);
      }
      if (h.down || !h.img.visible || this.tweens.isTweening(h.img)) continue;
      h.img.setScale(h.baseScale, h.baseScale * (1 + 0.025 * Math.sin(now / 380 + h.slot * 1.7)));
    }
  }

  private float(x: number, y: number, text: string, color: string, size: number, delay = 0) {
    const t = this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${this.popSize(size)}px`, color, stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5).setDepth(12).setAlpha(0).setScale(0.6);
    this.tweens.add({ targets: t, alpha: 1, scale: 1, duration: 120, delay, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, y: y - 34, alpha: 0, duration: 800, delay: delay + 450, onComplete: () => t.destroy() });
  }

  /** a round ultimate icon: dark disc, a pie that fills to `f` (0..1; -1 = used, grey), a glow when full or `hot` */
  private ultDot(g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number, f: number, color: number, hot = false) {
    g.fillStyle(0x1d1612, 0.9).fillCircle(cx, cy, r + 1.5);
    if (f < 0) {
      g.fillStyle(0x7a7290).fillCircle(cx, cy, r);
      return;
    }
    if (f >= 1) g.fillStyle(color).fillCircle(cx, cy, r);
    else if (f > 0) {
      g.fillStyle(color);
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2, false);
      g.closePath();
      g.fillPath();
    }
    g.lineStyle(1.5, 0xffffff, 0.8).strokeCircle(cx, cy, r);
    if (f >= 1 || hot) g.lineStyle(2, 0xffffff, 0.4 + 0.5 * Math.abs(Math.sin(this.time.now / 110))).strokeCircle(cx, cy, r + 3);
  }

  private drawBars() {
    const g = this.bars;
    const u = this.under;
    const pg = this.panelG;
    g.clear();
    u.clear();
    pg.clear();
    if (this.mode !== 'room') return;
    const it = this.intent;
    // shadows under the heroes; the intent's targets get a red ring on the floor and a marker over the head
    for (const h of this.heroes) {
      if (h.down || !h.img.visible) continue;
      const hot = !!it && it.targets.includes(this.heroes.indexOf(h));
      u.fillStyle(0x000000, 0.28).fillEllipse(h.img.x, h.homeY + 1, h.h * 0.62, 8);
      if (hot) {
        const p = 0.55 + 0.45 * Math.abs(Math.sin(this.time.now / 130));
        u.lineStyle(2, it.ult ? 0xffd56b : 0xff4d6a, p * h.ui).strokeEllipse(h.homeX, h.homeY + 1, h.h * 0.85, 13);
        const my = h.img.y - h.h - 30 + 2 * Math.sin(this.time.now / 110);
        g.fillStyle(it.ult ? 0xffd56b : 0xff4d6a, p * h.ui).fillTriangle(h.homeX - 6, my - 6, h.homeX + 6, my - 6, h.homeX, my + 2);
      }
      // a thin HP line over the head (the full card is in the team panel)
      const y = h.img.y - h.h - 6;
      const f = Math.max(0, Math.min(1, h.hp / h.max));
      if (h.ui <= 0.01) continue;
      const bx = h.img.x;
      g.fillStyle(0x1d1612, 0.8 * h.ui).fillRect(bx - 16, y - 1, 32, 5);
      g.fillStyle(f < 0.3 ? 0xffb35c : 0x7be08f, h.ui).fillRect(bx - 15, y, Math.max(1, 30 * f), 3);
      if (h.sh > 0) g.fillStyle(0x9fd3ff, h.ui).fillRect(bx - 15, y - 2, Math.max(1, 30 * Math.min(1, h.sh / h.max)), 1.5);
    }
    this.drawPanel(pg);
    const foe = this.foe;
    if (!foe?.img.visible || foe.down) return;
    const { x, w, top } = this.foeBars();
    const fHp = Math.max(0, Math.min(1, foe.hp / foe.max));
    g.fillStyle(0x1d1612, 0.88).fillRoundedRect(x - 1, top - 1, w + 2, 9, 3);
    g.fillStyle(0xff6b7a).fillRoundedRect(x, top, Math.max(1, w * fHp), 7, 3);
    if (foe.sh > 0) g.fillStyle(0x9fd3ff, 0.9).fillRect(x, top - 3, Math.max(1, w * Math.min(1, foe.sh / foe.max)), 2);
    const ults = MONSTERS_BY_ID[this.foeId]?.ults ?? [];
    // HP-threshold ultimates: a thin tick at each share (grey once it fired)
    ults.forEach((ul, i) => {
      if (ul.kind !== 'hp') return;
      (ul.at ?? []).forEach((a, j) => g.fillStyle((this.mult[i] ?? 0) > j ? 0x7a7290 : 0xffffff, 0.95).fillRect(x + w * a - 1, top - 2, 2, 11));
    });
    // the stagger bar: gold while filling (white flash on a weak hit), violet while staggered (counts down)
    const y = top + 10;
    g.fillStyle(0x1d1612, 0.85).fillRoundedRect(x - 1, y - 1, w + 2, 6, 2);
    if (this.bar.stag > 0) g.fillStyle(0xb48cff).fillRoundedRect(x, y, Math.max(1, (w * this.bar.stag) / Math.max(1, this.bar.stagLen)), 4, 2);
    else {
      const f = Math.max(0, Math.min(1, this.bar.v / this.bar.max));
      g.fillStyle(this.time.now < this.barFlashUntil ? 0xffffff : f > 0.8 ? 0xffe08a : 0xffb35c).fillRoundedRect(x, y, Math.max(1, w * f), 4, 2);
    }
    // monster ultimates: round icons left of its bars. Timed: fills with its cooldown (red, pulses while winding up).
    // HP: fills as HP falls toward its next share (gold); grey when every share fired.
    ults.forEach((ul, i) => {
      const cx = x - 12 - i * 19;
      const cy = top + 5;
      const v = this.mult[i] ?? 0;
      if (ul.kind === 'timed') this.ultDot(g, cx, cy, 7.5, Math.min(100, v) / 100, v >= 100 ? 0xff3355 : 0xff8a9a, v >= 100);
      else {
        const at = ul.at ?? [];
        const next = at[v];
        const prev = v > 0 ? at[v - 1] : 1;
        this.ultDot(g, cx, cy, 7.5, next === undefined ? -1 : Math.max(0, Math.min(1, (prev - fHp) / Math.max(0.01, prev - next))), 0xffd56b);
      }
    });
    // a wind-up: a red ring that closes around the monster
    const wd = this.bar.wind;
    if (wd) {
      const p = Math.min(1, (this.time.now - wd.start) / Math.max(1, wd.ms));
      const cy = foe.img.y - foe.h * 0.5;
      g.lineStyle(4, 0xff6b7a, 0.35 + 0.4 * Math.abs(Math.sin(this.time.now / 90))).strokeCircle(foe.homeX, cy, foe.h * 0.6);
      g.lineStyle(5, 0xffd56b, 0.95).beginPath().arc(foe.homeX, cy, foe.h * 0.6, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2).strokePath();
      if (!foe.flashUntil && this.bar.stag <= 0) foe.img.setTint(0xff9a9a);
    }
    // landing rings (the rhythm "hit line")
    for (const a of [...this.heroes, foe]) if (!a.down && a.img.visible && a.ui > 0.01) g.lineStyle(2, a === foe ? 0xff8a9a : 0xffffff, 0.28 * a.ui).strokeCircle(a.homeX, this.ringY(a), a === foe ? 15 : 12);
  }

  /** the team panel: a dark strip under the room, a card per hero */
  private drawPanel(g: Phaser.GameObjects.Graphics) {
    if (!this.cards.length) return;
    const rt = roomTop(this.roomN);
    const look = ROOM_LOOKS[zoneOf(this.roomN)];
    g.fillStyle(look.panel, 0.94).fillRect(TX - 40, rt + RH, RW + 80, 52);
    g.lineStyle(1, look.panelLine, 0.5).lineBetween(TX - 40, rt + RH, TX + RW + 40, rt + RH);
    const tags = [L('หน้า', 'Front'), L('กลาง', 'Mid'), L('หลัง', 'Back')];
    const it = this.intent;
    this.cards.forEach((c, i) => {
      const h = this.heroes[i];
      if (!h) return;
      const hot = !!it && it.targets.includes(i) && !h.down;
      const ready = h.ult >= 100 && h.ult <= 100;
      g.fillStyle(h.down ? 0x1a1626 : look.card, 0.95).fillRoundedRect(c.x, c.y, CARD_W, 44, 7);
      g.lineStyle(hot ? 2 : 1.5, hot ? 0xff4d6a : ready ? 0xffd56b : h.down ? 0x4a4560 : look.cardLine, hot ? 0.6 + 0.4 * Math.abs(Math.sin(this.time.now / 130)) : 0.9).strokeRoundedRect(c.x, c.y, CARD_W, 44, 7);
      c.portrait.setAlpha(h.down ? 0.35 : 1);
      if (h.down) c.portrait.setTint(0x777777);
      else c.portrait.clearTint();
      c.name.setColor(h.down ? '#7a7290' : '#ffe3a3');
      const big = this.cardBig;
      const tag = h.down ? '🪦' : tags[Math.min(2, h.slot)];
      // the large layout has no room for spaces round the slash
      const hp = h.down ? '' : big ? `${Math.max(0, h.hp)}/${h.max}${h.sh > 0 ? ` 🛡${h.sh}` : ''}` : `${Math.max(0, h.hp)} / ${h.max}${h.sh > 0 ? `  🛡${h.sh}` : ''}`;
      if (tag !== c.tagText || hp !== c.hpText) {
        c.tagText = tag;
        c.hpText = hp;
        c.tag.setText(tag);
        c.hpT.setText(hp);
        this.fitCard(c);
      }
      const bx = c.x + 40;
      const bw = CARD_W - 40 - 30;
      const f = h.down ? 0 : Math.max(0, Math.min(1, h.hp / h.max));
      // bar: 9 tall under the name, or (large layout) 17 tall with the number on it
      const [by, bh] = big ? [c.y + 24, 17] : [c.y + 19, 9];
      g.fillStyle(0x1d1612, 0.9).fillRoundedRect(bx - 1, by, bw + 2, bh, 3);
      g.fillStyle(f < 0.3 ? (big ? 0xc9822f : 0xffb35c) : big ? 0x3f9e5a : 0x7be08f).fillRoundedRect(bx, by + 1, Math.max(1, bw * f), bh - 2, 3);
      if (h.sh > 0 && !h.down) g.fillStyle(0x9fd3ff, 0.95).fillRect(bx, by - 2, Math.max(1, bw * Math.min(1, h.sh / h.max)), 2);
      if (h.ult >= 0) this.ultDot(g, c.x + CARD_W - 15, c.y + (big ? 32.5 : 24), 9, h.down || h.ult > 100 ? -1 : h.ult / 100, 0xffd56b);
    });
  }
}

function tokenText(k: Token): string {
  switch (k.k) {
    case 'fired':
      return `✨ ${SEAL_DEFS[k.seal].name}${k.n > 1 ? ` ×${k.n}` : ''}${k.link ? ` 🔗×${SEAL_LINK_P[k.link] / ONE}` : ''}`;
    case 'countered':
      return L(`⚠ โดนทาง ${modName(k.mod)}`, `⚠ Countered by ${modName(k.mod)}`);
    case 'supply':
      return k.what === 'ration' ? L(`🍙 ข้าวปั้น: ${heroName(k.hero)}`, `🍙 Ration: ${heroName(k.hero)}`) : L(`💗 หัวใจสำรอง: ${heroName(k.hero)}`, `💗 Spare Heart: ${heroName(k.hero)}`);
    case 'break':
      return L(`💫 สะดุด ×${k.n}`, `💫 Break ×${k.n}`);
  }
}
