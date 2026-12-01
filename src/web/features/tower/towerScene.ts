// Tower climb scene (v5.1, template / mock art).
//   1. Intro: the tower from the outside, ground to roof. Windows light up floor by floor up to the floor reached (red
//      on the floor that stopped the climb); floors above stay dark but still show their number, boss and modifiers.
//   2. The camera dives into the LAST floor of the climb and plays its fight, then pulls back out to the tower.
//   3. Tower view: drag or scroll up and down; tap a lit floor to zoom in and watch its fight, then back out again.
// A fight: all 3 heroes stand in the room (the active one in front), the floor's ghost on the right. Each part of the
// climb log is re-run in the browser with simulate() from its start state, exactly like the ▶ replay, so what you see
// is the server's climb. Every skill use falls like a rhythm-game note onto a ring above its caster's head, lands with
// a bang (burst, flash, shake) and fades; big hits flash, knock back, pause the fight for a moment and shake the camera.
// Art is a mock: rooms, walls and the roof are drawn shapes; heroes and ghosts reuse the chibi art, skills their icons.
// The named slots for real art are listed in docs/design/TOWER_SCENE.md.
import Phaser from 'phaser';
import { ZOOM } from '../../app/view';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { hashSeed } from '../../../sim/rng';
import { simulate } from '../../../sim/combat';
import { SKILLS, nodeOf } from '../../../sim/skills';
import { MOD_NAME, REST_EVERY, SEAL_DEFS, TOWER_DAY, TOWER_FLOORS, type ModId, type Part, type Token } from '../../../sim/tower';
import { CHIBI_ORIGIN_Y, chibiScale, ensureChibi } from '../../art/chibi';
import { LINE_COLORS, SKILL_ICON_IDS, type LineIconId } from '../../art/assets';
import { fightSfx, heroVoice, sfx } from '../../art/audio';
import { ART, ROOM, paintTowerArt } from './towerArt';
import type { Build, CombatEvent, CombatResult } from '../../../sim/types';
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
/** room layout: the floor line and the hero slots (front, middle, back) from the room's left wall */
const SLOT_X = [290, 224, 160];
const FOE_X = 440;
/** where fighters' feet stand, from the room's top (on the floor planks) */
const STAND_Y = ROOM.floorY + 12;
const HERO_H = 96;
const FOE_H = 104;
/** a skill note falls this long (real ms) before it lands on its cast */
const NOTE_MS = 420;
/** a tap moves less than this (screen px) to count as a tap, not a drag */
const TAP_PX = 8;

const roomTop = (n: number) => ROOF + (TOWER_FLOORS - n) * RH;
const roomMid = (n: number) => roomTop(n) + RH / 2;
const floorAt = (y: number) => TOWER_FLOORS - Math.floor((y - ROOF) / RH);
const heroName = (h: string) => HEROES_BY_ID[h]?.name ?? h;
const modName = (m: ModId) => L(MOD_NAME[m].th, MOD_NAME[m].en);
const bossName = (b?: string) => (b === 'gatekeeper' ? L('👑 ผู้เฝ้าประตู', '👑 Gatekeeper') : b === 'hydra' ? L('🐉 ไฮดรา', '🐉 Hydra') : '');
const lookOf = (b: Build, name: string) => b.look ?? hashSeed(name, b.hero);
const HAS_ICON = new Set<string>(SKILL_ICON_IDS);
const lineColor = (id: string) => Phaser.Display.Color.HexStringToColor(LINE_COLORS[(SKILLS[id]?.line ?? 'none') as LineIconId] ?? '#c6c1e8').color;

/** what the scene needs: the climb as the server answered it, and today's floors (for the floors above the climb) */
export interface ClimbShow {
  climb: TowerClimbView;
  info: TowerView['floors'];
}
export type TowerMode = 'intro' | 'tower' | 'room';
export interface ClimbHooks {
  /** the mode changed (intro → room → tower …) or the room being watched did; `text` describes it */
  onMode?: (mode: TowerMode, n: number, text: string) => void;
}

interface Actor {
  id: string;
  img: Phaser.GameObjects.Image;
  prefix: string | null;
  hp: number;
  max: number;
  down: boolean;
  /** hero slot in the room: 0 front … 2 back */
  slot: number;
  /** x where the actor stands (tweens return here) */
  homeX: number;
  /** scene time when the white hit flash and the cast / hit pose end (restored in update) */
  flashUntil: number;
  poseUntil: number;
  /** the tint it wears normally (boss floors) */
  tint: number | null;
  /** display scale at rest (tweens return here) */
  baseScale: number;
  /** a fallen hero's gravestone */
  grave?: Phaser.GameObjects.Image;
}

class Cancelled extends Error {}

export class TowerScene extends Phaser.Scene {
  /** playback speed: 1, 2 or 4 */
  speed = 2;
  mode: TowerMode = 'tower';
  /** the floor being watched (room mode) */
  roomN = 0;
  private gen = 0;
  private show?: ClimbShow;
  private hooks: ClimbHooks = {};
  private camY = BASE;
  private camZ = Z_TOWER;
  private tY = BASE;
  private tZ = Z_TOWER;
  private rooms: { dark: Phaser.GameObjects.Graphics; status: Phaser.GameObjects.Text; lock: Phaser.GameObjects.Text; head: Phaser.GameObjects.Text }[] = [];
  private shells: { wins: Phaser.GameObjects.Image[]; label: Phaser.GameObjects.Text; info: Phaser.GameObjects.Text }[] = [];
  private shellLayer!: Phaser.GameObjects.Container;
  private hover!: Phaser.GameObjects.Graphics;
  private hint!: Phaser.GameObjects.Text;
  private marker?: Phaser.GameObjects.Text;
  private heroes: Actor[] = [];
  private foe?: Actor;
  private bars!: Phaser.GameObjects.Graphics;
  /** the part being played */
  private cur: { res: CombatResult; builds: [Build, Build]; ei: number; ni: number; clock: number; done: () => void; part: Part } | null = null;
  private skip = false;
  /** hit-stop: the fight clock waits until this scene time */
  private holdUntil = 0;
  private down: { x: number; y: number; moved: boolean } | null = null;

  constructor() {
    super({ key: 'tower', active: true });
  }

  create() {
    this.cameras.main.setBackgroundColor('#1b1433');
    paintTowerArt(this);
    this.drawSky();
    for (let n = 1; n <= TOWER_FLOORS; n++) this.drawRoom(n);
    this.drawRoofAndGround();
    this.shellLayer = this.add.container(0, 0).setDepth(20);
    for (let n = 1; n <= TOWER_FLOORS; n++) this.drawShell(n);
    this.hover = this.add.graphics().setDepth(21);
    this.hint = this.add
      .text(CX, 0, '', { fontFamily: FONT, fontSize: '40px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 7, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(22)
      .setVisible(false);
    this.bars = this.add.graphics().setDepth(7);
    this.applyCam();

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
    resolveReady(this);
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
      const last = show.climb.climb.floors.at(-1);
      if (last) await this.playRoom(last.n, gen);
      this.toTower();
    });
  }

  /** Zoom into an entered floor and play its fight, then back to the tower view. */
  watchFloor(n: number) {
    if (!this.show || n < 1 || n > this.show.climb.climb.floors.length) return;
    this.cancel();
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
    this.tweens.killTweensOf(this.shellLayer);
    this.tweens.add({ targets: this.shellLayer, alpha: 1, duration: 500 });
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
        fontFamily: FONT, fontSize: '72px', color: '#ffd56b', stroke: '#1d1612', strokeThickness: 10, fontStyle: 'bold',
      })
      .setOrigin(0, 0.5)
      .setDepth(25);
    this.tweens.add({ targets: this.marker, scale: 1.08, duration: 420, yoyo: true, repeat: 2 });
    sfx('stardust', { force: true });
    await this.wait(1300, gen);
  }

  /** zoom into floor n, play all its parts, mark it */
  private async playRoom(n: number, gen: number) {
    const s = this.show!.climb;
    const fi = s.climb.floors.findIndex((f) => f.n === n);
    const fl = s.climb.floors[fi];
    const full = s.floorsFull[fi];
    if (!fl || !full) return;
    this.mode = 'room';
    this.roomN = n;
    this.hint.setVisible(false);
    this.hover.clear();
    this.marker?.setAlpha(0);
    this.emit(`F${n} · ${heroName(fl.enemy)}${fl.boss ? ' ' + bossName(fl.boss) : ''}`);
    this.tY = roomMid(n);
    this.tZ = Z_ROOM;
    this.tweens.killTweensOf(this.shellLayer);
    this.tweens.add({ targets: this.shellLayer, alpha: 0, duration: 600, delay: 200 });
    fightSfx('whoosh', { pitch: -6 });
    await this.makeActors(fi, gen);
    await this.wait(700, gen);
    await this.walkIn(gen);
    sfx('fight_start');
    for (const part of fl.parts) {
      const hero = s.team.heroes.find((h) => h.build.hero === part.hero);
      if (!hero) continue;
      this.tagIn(part);
      if (part.tokens.length && !this.skip) {
        this.tokens(part.tokens);
        await this.wait(this.beat(700), gen);
      }
      const res = simulate(hero.build, full.enemy, part.seed, TOWER_DAY, { start: part.start, ...(part.stopAt ? { stopAt: part.stopAt } : {}), ...(part.fatigueAt ? { fatigueAt: part.fatigueAt } : {}) });
      if (this.foe) this.foe.max = res.maxHp[1];
      const h = this.actor(part.hero);
      if (h) h.max = res.maxHp[0];
      await this.playPart(res, [hero.build, full.enemy], part, gen);
      this.applyEnd(part);
      if (!this.skip) {
        this.endFx(part);
        await this.wait(this.beat(900), gen);
      }
    }
    this.skip = false;
    if (fl.cleared && n % REST_EVERY === 0 && fi < s.climb.floors.length - 1) {
      this.float(CX, roomMid(n) - 40, L('🌙 พัก +25%', '🌙 Rest +25%'), '#cfe8ff', 18);
    }
    sfx(fl.cleared ? 'win' : 'lose', { force: true });
    this.float(CX, roomMid(n) - 10, fl.cleared ? L(`ผ่าน F${n}!`, `F${n} cleared!`) : L(`หยุดที่ F${n}`, `Stopped on F${n}`), fl.cleared ? '#8fdcb0' : '#ff8a8a', 30);
    await this.wait(1600, gen);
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
    const k = Math.min(1, dt * 0.005);
    this.camZ += (this.tZ - this.camZ) * k;
    this.camY += (this.tY - this.camY) * k;
    this.applyCam();
    this.tickFight(dt);
    this.restoreLooks();
    this.drawBars();
  }

  // ---------- drawing (painted mock art, towerArt.ts) ----------

  private drawSky() {
    const g = this.add.graphics().setDepth(0);
    g.fillGradientStyle(0x0e0a24, 0x0e0a24, 0x3a2a6a, 0x3a2a6a, 1).fillRect(-1600, -400, W + 3200, WORLD_H + 400);
    let s = 11;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 320; i++) g.fillStyle(0xffffff, 0.25 + rnd() * 0.6).fillCircle(-1200 + rnd() * 3040, rnd() * BASE, 1.5 + rnd() * 3.5);
    // soft clouds drifting past the tower
    for (let i = 0; i < 14; i++) {
      const c = this.add.ellipse(-900 + rnd() * 2440, 300 + rnd() * (BASE - 600), 260 + rnd() * 300, 60 + rnd() * 40, 0xb9a8f0, 0.08).setDepth(0.5);
      this.tweens.add({ targets: c, x: c.x + 120 + rnd() * 120, duration: 9000 + rnd() * 6000, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  private drawRoofAndGround() {
    this.add.image(CX - ART.ground.w / 2, BASE, 'tw_ground').setOrigin(0, 0).setDisplaySize(ART.ground.w, ART.ground.h).setDepth(1);
    // the roof's balcony rim sits on the top floor
    this.add.image(CX - ART.roof.w / 2, ROOF + 10 - (ART.roof.h - 30), 'tw_roof').setOrigin(0, 0).setDisplaySize(ART.roof.w, ART.roof.h).setDepth(19);
  }

  private drawRoom(n: number) {
    const y = roomTop(n);
    const boss = n === 10 || n === 20;
    this.add.image(TX, y, boss ? 'tw_room_boss' : 'tw_room').setOrigin(0, 0).setDisplaySize(ART.room.w, ART.room.h).setDepth(2);
    // lantern flames flicker
    for (const l of ROOM.lanterns) {
      const flame = this.add.circle(TX + l.x, y + l.y + 6, 4, 0xfff1c8).setDepth(3).setBlendMode(Phaser.BlendModes.ADD);
      const halo = this.add.circle(TX + l.x, y + l.y + 6, 16, 0xffa94d, 0.25).setDepth(3).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: [flame, halo], scale: 1.25, alpha: '-=0.08', duration: 360 + (n % 5) * 50, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    const head = this.add.text(TX + 30, y + 22, '', { fontFamily: FONT, fontSize: '13px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 3 }).setDepth(9);
    const dark = this.add.graphics().setDepth(8);
    const lock = this.add.text(CX, y + RH / 2, '', { fontFamily: FONT, fontSize: '16px', color: '#cfc6ff' }).setOrigin(0.5).setDepth(9);
    const status = this.add.text(TX + RW - 30, y + 22, '', { fontFamily: FONT, fontSize: '15px', color: '#8fdcb0', stroke: '#1d1612', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(1, 0).setDepth(9);
    this.rooms[n - 1] = { dark, status, lock, head };
  }

  /** the outer wall of a floor, seen in the tower view (covers the room while zoomed out) */
  private drawShell(n: number) {
    const y = roomTop(n);
    const wall = this.add.image(TX - 18, y, `tw_shell${n % 3}`).setOrigin(0, 0).setDisplaySize(ART.shell.w, ART.shell.h);
    const wins = [TX + 110, CX, TX + RW - 110].map((x) => this.add.image(x, y + 112, 'tw_win_off').setDisplaySize(ART.win.w, ART.win.h));
    const label = this.add.text(TX - 34, roomMid(n), `F${n}`, { fontFamily: FONT, fontSize: '64px', color: '#ffe3a3', stroke: '#1d1612', strokeThickness: 8 }).setOrigin(1, 0.5);
    const info = this.add.text(TX + RW + 34, roomMid(n), '', { fontFamily: FONT, fontSize: '44px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 7 }).setOrigin(0, 0.5);
    this.shellLayer.add([wall, ...wins, label, info]);
    if (n === 1) this.shellLayer.add(this.add.image(CX, BASE - 4, 'tw_door').setOrigin(0.5, 1).setDisplaySize(130, 150));
    this.shells[n - 1] = { wins, label, info };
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
      const f = s.info.find((x) => x.n === n);
      const bits = [bossName(f?.boss), ...(f?.mods ?? []).map(modName)].filter(Boolean).join(' · ');
      const r = this.rooms[n - 1];
      r.head.setText(`F${n}${f ? ` · ${heroName(f.enemy)}` : ''}${bits ? ` · ${bits}` : ''}`);
      const done = floors[n - 1];
      r.status.setText(done ? (done.cleared ? '✓' : '✗') : '').setColor(done?.cleared ? '#8fdcb0' : '#ff8a8a');
      r.dark.clear();
      if (n > tried) r.dark.fillStyle(0x0b0820, 0.62).fillRect(TX, roomTop(n), RW, RH);
      r.lock.setText(n <= tried ? '' : n === tried + 1 ? L('ยังไปไม่ถึง', 'Not reached yet') : '🔒');
      this.shells[n - 1].info.setText(bits);
      for (const w of this.shells[n - 1].wins) w.setTexture('tw_win_off').setDisplaySize(ART.win.w, ART.win.h);
    }
    this.tweens.killTweensOf(this.shellLayer);
    this.shellLayer.setAlpha(1);
    this.mode = 'intro';
    this.roomN = 0;
    this.camZ = this.tZ = Z_TOWER;
    this.camY = this.tY = this.clampY(BASE, Z_TOWER);
    this.applyCam();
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
    this.bars?.clear();
  }

  private standY() {
    return roomTop(this.roomN) + STAND_Y;
  }

  /** the team (with HP as they entered the floor) and the floor's ghost; the fallen get their graves */
  private async makeActors(fi: number, gen: number) {
    this.clearActors();
    const s = this.show!.climb;
    const fl = s.climb.floors[fi];
    const full = s.floorsFull[fi];
    const y = this.standY();
    // HP when entering: the hero's first part on this floor, else its last part before it
    const hpAt = (id: string): [number, number] => {
      const first = fl.parts.find((p) => p.hero === id);
      if (first) return [first.hp[0], first.maxHp];
      for (let i = fi - 1; i >= 0; i--) {
        const p = [...s.climb.floors[i].parts].reverse().find((x) => x.hero === id);
        if (p) return [p.hp[1], p.maxHp];
      }
      return [1, 1];
    };
    const order = [...new Set([...fl.parts.map((p) => p.hero), ...s.team.heroes.map((h) => h.build.hero)])];
    this.heroes = s.team.heroes.map((h) => {
      const id = h.build.hero;
      const [hp, max] = hpAt(id);
      const img = this.add.image(TX + ROOM.door.x, y, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(HERO_H)).setDepth(6).setVisible(false);
      return { id, img, prefix: null, hp, max, down: hp <= 0, slot: 0, homeX: TX + ROOM.door.x, flashUntil: 0, poseUntil: 0, tint: null, baseScale: chibiScale(HERO_H) };
    });
    this.reslot(order);
    for (const h of this.heroes) if (h.down) this.bury(h, false);
    const img = this.add.image(TX + FOE_X, y, '__DEFAULT').setOrigin(0.5, CHIBI_ORIGIN_Y).setScale(chibiScale(fl.boss ? FOE_H * 1.25 : FOE_H)).setFlipX(true).setDepth(6).setVisible(false);
    const tint = fl.boss ? (fl.boss === 'hydra' ? 0x9fffc0 : 0xffd0a0) : null;
    if (tint) img.setTint(tint);
    const p0 = fl.parts[0];
    this.foe = { id: full.enemy.hero, img, prefix: null, hp: p0?.foe[0] ?? 1, max: p0?.foeMax ?? 1, down: false, slot: 0, homeX: TX + FOE_X, flashUntil: 0, poseUntil: 0, tint, baseScale: img.scale };
    const all = [...this.heroes.map((a, i) => [a, s.team.heroes[i].build, heroName(a.id)] as const), [this.foe, full.enemy, full.by] as const];
    await Promise.all(
      all.map(async ([a, b, name]) => {
        const p = await ensureChibi(this, b.hero, lookOf(b, name));
        if (gen !== this.gen) return;
        a.prefix = p;
        a.img.setTexture(p + '_idle');
      }),
    );
    if (gen !== this.gen) throw new Cancelled();
    this.foe.img.setVisible(true);
  }

  /** slots in relay order for the heroes still standing (0 = front) */
  private reslot(order: string[]) {
    const alive = order.filter((id) => !this.actor(id)?.down);
    for (const h of this.heroes) {
      h.slot = Math.max(0, alive.indexOf(h.id));
      h.homeX = TX + SLOT_X[Math.min(2, h.slot)];
    }
  }

  /** the survivors walk in from the doorway one after another; the ghost answers with a roar */
  private async walkIn(gen: number) {
    const y = this.standY();
    const walkers = this.heroes.filter((h) => !h.down).sort((a, b) => a.slot - b.slot);
    const stepMs = this.beat(150);
    const durOf = (h: Actor) => Math.max(this.beat(500), Math.abs(h.homeX - (TX + ROOM.door.x)) * 9 * (2 / (this.speed + 1)));
    walkers.forEach((h, i) => {
      h.img.setPosition(TX + ROOM.door.x, y - 4).setAlpha(0).setVisible(true).setScale(h.baseScale * 0.85).setDepth(6 - h.slot * 0.1);
      const delay = i * this.beat(380);
      const dur = durOf(h);
      this.tweens.add({ targets: h.img, alpha: 1, scale: h.baseScale, duration: this.beat(220), delay });
      this.tweens.add({ targets: h.img, x: h.homeX, duration: dur, delay, ease: 'Sine.easeInOut' });
      // a bouncy step: hop and a soft footstep each time a foot lands
      this.tweens.add({
        targets: h.img, y: y - 7, duration: stepMs, delay, yoyo: true, repeat: Math.max(1, Math.round(dur / (stepMs * 2)) - 1), ease: 'Sine.easeOut',
        onYoyo: () => fightSfx('pop', { vol: 0.25 }),
        onComplete: () => h.img.setY(y),
      });
    });
    const total = Math.max(0, ...walkers.map((h, i) => i * this.beat(380) + durOf(h)));
    await this.wait(total + 150, gen);
    for (const h of walkers) h.img.setDepth(h.slot === 0 ? 6.5 : 6 - h.slot * 0.1);
    // the ghost's roar
    const foe = this.foe;
    if (foe) {
      this.tweens.add({ targets: foe.img, scale: foe.baseScale * 1.12, duration: 120, yoyo: true, repeat: 1, ease: 'Quad.easeOut' });
      this.cameras.main.shake(220, 0.006);
      fightSfx('thump');
      this.float(foe.homeX, foe.img.y - 150, '!!', '#ff8a8a', 24);
    }
    await this.wait(this.beat(500), gen);
  }

  /** move a standing hero to its slot */
  private place(a: Actor, animate: boolean) {
    if (a.down) return;
    a.img.setVisible(true).setAngle(0).setAlpha(1).setDepth(a.slot === 0 ? 6.5 : 6 - a.slot * 0.1);
    if (animate) this.tweens.add({ targets: a.img, x: a.homeX, duration: this.beat(320), ease: 'Back.easeOut' });
    else a.img.setX(a.homeX);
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
    this.tweens.add({ targets: a.img, angle: -90, alpha: 0, y: a.img.y + 4, duration: 420, ease: 'Quad.easeIn', onComplete: () => a.img.setVisible(false) });
    this.time.delayedCall(380, () => {
      this.puff(a.img.x, a.img.y - 30, 0xe6e0ff);
      const soul = this.add.text(a.img.x, a.img.y - 60, '👻', { fontSize: '22px' }).setOrigin(0.5).setDepth(12);
      this.tweens.add({ targets: soul, y: soul.y - 70, alpha: 0, duration: 1100, ease: 'Sine.easeOut', onComplete: () => soul.destroy() });
    });
    this.time.delayedCall(620, () => {
      if (!grave.active) return;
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
    this.puff(g.x, g.y - 20, 0xff9cc2);
    this.tweens.add({ targets: g, alpha: 0, scale: g.scale * 1.3, duration: 250, onComplete: () => g.destroy() });
    a.img.setVisible(true).setAlpha(0).setAngle(0).setX(g.x).setY(this.standY());
    this.tweens.add({ targets: a.img, alpha: 1, duration: 300 });
    this.float(g.x, g.y - 70, '💗', '#ff9cc2', 22);
  }

  /** a little cloud of dust */
  private puff(x: number, y: number, color: number) {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const c = this.add.circle(x, y, 5 + (i % 3) * 2, color, 0.85).setDepth(11);
      this.tweens.add({ targets: c, x: x + Math.cos(a) * 24, y: y + Math.sin(a) * 14 - 6, scale: 0.2, alpha: 0, duration: 420, ease: 'Quad.easeOut', onComplete: () => c.destroy() });
    }
  }

  private actor(id: string) {
    return this.heroes.find((h) => h.id === id);
  }

  /** the part's hero jumps to the front; the others move back in relay order */
  private tagIn(part: Part) {
    const h0 = this.actor(part.hero);
    if (h0?.down || h0?.grave) {
      h0.down = false;
      this.unbury(h0);
    }
    this.reslot([part.hero, ...this.heroes.map((h) => h.id).filter((x) => x !== part.hero)]);
    for (const h of this.heroes) {
      if (h.id === part.hero) {
        h.hp = part.hp[0];
        h.max = part.maxHp;
        if (h.prefix) h.img.setTexture(h.prefix + '_idle');
        this.tweens.add({ targets: h.img, y: this.standY() - 26, duration: this.beat(160), yoyo: true, ease: 'Quad.easeOut', onComplete: () => h.img.setY(this.standY()) });
        fightSfx('whoosh', { pitch: -3, vol: 0.7 });
      }
      this.place(h, true);
    }
    if (this.foe) {
      this.foe.hp = part.foe[0];
      this.foe.max = part.foeMax;
      this.foe.down = false;
      this.foe.img.setAngle(0).setAlpha(1);
    }
  }

  private applyEnd(part: Part) {
    const h = this.actor(part.hero);
    if (h) {
      h.hp = part.hp[1];
      if (part.hp[1] <= 0 && !h.down) {
        h.down = true;
        this.bury(h, !this.skip);
      }
    }
    if (this.foe) {
      this.foe.hp = part.foe[1];
      this.foe.down = part.foe[1] <= 0;
      if (this.foe.down) this.tweens.add({ targets: this.foe.img, angle: 80, alpha: 0.5, duration: 300 });
    }
  }

  private endFx(part: Part) {
    const y = roomMid(this.roomN) - 60;
    const t: Record<Part['end'], [string, string, string]> = {
      clear: ['ผ่าน!', 'CLEAR!', '#8fdcb0'],
      ko: ['ล้ม', 'KO', '#ff8a8a'],
      swap: ['สลับตัว!', 'TAG!', '#ffe08a'],
      time: ['หมดเวลา', 'TIME', '#cfc6ff'],
    };
    const [th, en, color] = t[part.end];
    if (part.end === 'ko' || part.end === 'clear') {
      this.cameras.main.shake(260, 0.012);
      sfx('ko', { force: true });
    } else fightSfx('chain', { pitch: 5 });
    this.float(CX, y, L(th, en), color, 30);
  }

  private tokens(ts: Token[]) {
    const y = roomTop(this.roomN) + 60;
    ts.forEach((k, i) => this.float(CX, y + i * 20, tokenText(k), '#ffe3a3', 14, i * 120));
    if (ts.some((k) => k.k === 'fired')) fightSfx('bell', { pitch: 7, vol: 0.7 });
    if (ts.some((k) => k.k === 'supply')) sfx('pickup');
  }

  // ---------- the fight ----------

  private playPart(res: CombatResult, builds: [Build, Build], part: Part, gen: number) {
    return new Promise<void>((resolve, reject) => {
      this.cur = {
        res, builds, part, ei: 0, ni: 0, clock: 0,
        done: () => {
          this.cur = null;
          if (gen === this.gen) resolve();
          else reject(new Cancelled());
        },
      };
    });
  }

  private tickFight(dt: number) {
    const c = this.cur;
    if (!c) return;
    const evs = c.res.events;
    if (this.skip) {
      const last = evs.at(-1);
      if (last) this.snap(last);
      return c.done();
    }
    if (this.time.now < this.holdUntil) return;
    const tps = 10 * this.speed;
    c.clock += (dt / 1000) * tps;
    // notes: a skill starts falling NOTE_MS before its cast, so it lands on the beat
    const lead = (NOTE_MS / 1000) * tps;
    while (c.ni < evs.length && evs[c.ni].t - lead <= c.clock) {
      const e = evs[c.ni++];
      if (e.type === 'cast' && !e.echo) this.note(e.side, e.skill, c.builds[e.side], e.idx, Math.max(60, ((e.t - c.clock) / tps) * 1000), false);
      else if (e.type === 'ult') this.note(e.side, '', c.builds[e.side], -1, Math.max(60, ((e.t - c.clock) / tps) * 1000), true);
    }
    while (c.ei < evs.length && evs[c.ei].t <= c.clock) this.onEvent(evs[c.ei++]);
    if (c.ei >= evs.length) c.done();
  }

  private who(side: number) {
    return side === 0 ? (this.cur ? this.actor(this.cur.part.hero) : undefined) : this.foe;
  }

  /** the ring above a fighter's head where notes land */
  private ringY(a: Actor) {
    return a.img.y - (a === this.foe ? 150 : 136);
  }

  /** a skill note: falls from the top of the room onto the caster's ring, then bangs */
  private note(side: number, id: string, build: Build, idx: number, ms: number, ult: boolean) {
    const a = this.who(side);
    if (!a || a.down) return;
    const x = a.homeX;
    const y = this.ringY(a);
    const top = roomTop(this.roomN) - 20;
    const color = ult ? 0xffd56b : lineColor(id);
    const key = `sk_${id}`;
    const obj: Phaser.GameObjects.Image | Phaser.GameObjects.Arc = !ult && HAS_ICON.has(id) && this.textures.exists(key)
      ? this.add.image(x, top, key).setDisplaySize(30, 30)
      : this.add.circle(x, top, 14, color).setStrokeStyle(3, 0xffffff);
    obj.setDepth(11);
    const trail = this.add.rectangle(x, top, 6, 1, color, 0.45).setOrigin(0.5, 0).setDepth(10.5);
    this.tweens.add({
      targets: obj, y, duration: ms, ease: 'Quad.easeIn',
      onUpdate: () => trail.setSize(6, Math.max(1, obj.y - top)),
      onComplete: () => {
        trail.destroy();
        const inst = idx >= 0 ? build.skills[idx] : undefined;
        const name = ult ? L('✦ ท่าไม้ตาย!', '✦ ULTIMATE!') : inst ? nodeOf(inst).name : (SKILLS[id]?.name ?? id);
        this.bang(obj, x, y, color, name, ult);
      },
    });
  }

  /** a note lands: burst ring, flash, the icon pops and fades, the name jumps out */
  private bang(obj: Phaser.GameObjects.Image | Phaser.GameObjects.Arc, x: number, y: number, color: number, name: string, ult: boolean) {
    const ring = this.add.circle(x, y, 16).setStrokeStyle(4, color).setDepth(11);
    this.tweens.add({ targets: ring, scale: ult ? 4 : 2.6, alpha: 0, duration: 380, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    const flash = this.add.circle(x, y, 18, 0xffffff, 0.9).setDepth(11.5);
    this.tweens.add({ targets: flash, scale: 2, alpha: 0, duration: 200, onComplete: () => flash.destroy() });
    const s = obj.scale;
    this.tweens.add({ targets: obj, scale: s * (ult ? 2.4 : 1.8), alpha: 0, duration: 420, ease: 'Back.easeOut', onComplete: () => obj.destroy() });
    const t = this.add
      .text(x, y - 20, name, { fontFamily: FONT, fontSize: ult ? '20px' : '14px', color: '#ffffff', stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' })
      .setOrigin(0.5)
      .setDepth(12)
      .setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 140, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 500, delay: 380, onComplete: () => t.destroy() });
    this.cameras.main.shake(ult ? 240 : 90, ult ? 0.01 : 0.0035);
    fightSfx('whoosh', { vol: 0.8 });
    if (ult) fightSfx('bell', { pitch: 3 });
  }

  private snap(e: CombatEvent) {
    const h = this.who(0);
    if (h) h.hp = e.s.hp[0];
    if (this.foe) this.foe.hp = e.s.hp[1];
  }

  private onEvent(e: CombatEvent) {
    this.snap(e);
    switch (e.type) {
      case 'cast':
      case 'ult': {
        const a = this.who(e.side);
        if (!a) break;
        if (e.type === 'ult' && e.side === 0) heroVoice(e.hero, 'ult');
        this.pose(a, 'cast', 260);
        this.tweens.add({ targets: a.img, x: a.homeX + (e.side === 0 ? 22 : -22), duration: 80, yoyo: true, ease: 'Quad.easeOut', onComplete: () => a.img.setX(a.homeX) });
        break;
      }
      case 'damage': {
        const a = this.who(e.side);
        if (!a || e.amount <= 0) break;
        this.hit(a, e.side, e.amount, e.kind);
        break;
      }
      case 'heal': {
        const a = this.who(e.side);
        if (a && e.amount > 0) {
          this.float(a.homeX, a.img.y - 100, `+${e.amount}`, '#8fdcb0', 15);
          fightSfx('heal');
        }
        break;
      }
      case 'shield': {
        const a = this.who(e.side);
        if (a && e.amount > 0) {
          this.float(a.homeX, a.img.y - 100, `🛡${e.amount}`, '#9fd3ff', 14);
          sfx('shield', { volume: 0.5 });
        }
        break;
      }
      case 'status':
        if (e.status === 'freeze' && e.value > 0) fightSfx('crack');
        else if (e.status === 'evade') fightSfx('whoosh', { pitch: 6, vol: 0.6 });
        break;
    }
  }

  /** a hit lands: white flash, knockback, a number sized by the hit, and for big hits a pause and a shake */
  private hit(a: Actor, side: number, amount: number, kind: string) {
    const share = amount / Math.max(1, a.max);
    const big = share >= 0.12;
    this.pose(a, 'hit', 180);
    a.img.setTintFill(0xffffff);
    a.flashUntil = this.time.now + 70;
    if (kind === 'burn') fightSfx('sizzle', { vol: 0.6 });
    else if (kind === 'poison') fightSfx('sizzle', { pitch: -5, vol: 0.5 });
    else if (big) {
      fightSfx('thump');
      fightSfx('bell', { pitch: -4, vol: 0.6 });
    } else fightSfx('squish');
    if (kind === 'hit' || kind === 'ult' || kind === 'thorns') {
      const dir = side === 0 ? -1 : 1;
      this.tweens.add({ targets: a.img, x: a.homeX + dir * (big ? 16 : 7), duration: 70, yoyo: true, ease: 'Quad.easeOut', onComplete: () => a.img.setX(a.homeX) });
    }
    if (big) {
      this.holdUntil = this.time.now + 70;
      this.cameras.main.shake(150, 0.008);
    }
    const color = kind === 'burn' ? '#ffa94d' : kind === 'poison' ? '#b7f06b' : kind === 'fatigue' ? '#cfc6ff' : '#ff6b6b';
    const size = Math.round(14 + Math.min(16, share * 80));
    this.float(a.homeX + (Math.random() - 0.5) * 30, a.img.y - 96, `-${amount}${big ? '!' : ''}`, color, size);
  }

  private pose(a: Actor, pose: 'cast' | 'hit', ms: number) {
    if (!a.prefix || a.down) return;
    a.img.setTexture(`${a.prefix}_${pose}`);
    a.poseUntil = this.time.now + ms;
  }

  /** end hit flashes and poses whose time is up */
  private restoreLooks() {
    const now = this.time.now;
    for (const a of [...this.heroes, ...(this.foe ? [this.foe] : [])]) {
      if (a.flashUntil && now >= a.flashUntil) {
        a.flashUntil = 0;
        if (a.tint != null) a.img.setTint(a.tint);
        else a.img.clearTint();
      }
      if (a.poseUntil && now >= a.poseUntil) {
        a.poseUntil = 0;
        if (a.prefix && !a.down) a.img.setTexture(`${a.prefix}_idle`);
      }
    }
  }

  private float(x: number, y: number, text: string, color: string, size: number, delay = 0) {
    const t = this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color, stroke: '#1d1612', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5).setDepth(12).setAlpha(0).setScale(0.6);
    this.tweens.add({ targets: t, alpha: 1, scale: 1, duration: 120, delay, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, y: y - 34, alpha: 0, duration: 800, delay: delay + 450, onComplete: () => t.destroy() });
  }

  private drawBars() {
    const g = this.bars;
    g.clear();
    if (this.mode !== 'room') return;
    const bar = (a: Actor, w: number) => {
      if (!a.img.visible || a.max <= 0) return;
      const x = a.img.x - w / 2;
      const y = a.img.y - (a === this.foe ? 128 : 112);
      const f = Math.max(0, Math.min(1, a.hp / a.max));
      g.fillStyle(0x1d1612, 0.85).fillRoundedRect(x - 1, y - 1, w + 2, 8, 3);
      g.fillStyle(a === this.foe ? 0xff6b7a : f < 0.3 ? 0xffb35c : 0x7be08f).fillRoundedRect(x, y, Math.max(1, w * f), 6, 3);
    };
    for (const h of this.heroes) bar(h, 46);
    if (this.foe) bar(this.foe, 80);
    // the landing rings over the fighting pair (the rhythm "hit line")
    const front = this.cur ? this.actor(this.cur.part.hero) : undefined;
    for (const a of [front, this.foe]) {
      if (!a || a.down || !a.img.visible) continue;
      g.lineStyle(2, 0xffffff, 0.35).strokeCircle(a.homeX, this.ringY(a), 17);
    }
  }
}

function tokenText(k: Token): string {
  switch (k.k) {
    case 'fired':
      return `✨ ${SEAL_DEFS[k.seal].name}${k.n > 1 ? ` ×${k.n}` : ''}`;
    case 'carried':
      return k.what === 'burn' ? L(`🔥 ไฟติดตัว ×${k.n}`, `🔥 Burn carried ×${k.n}`) : L(`☠ พิษติดตัว ×${k.n}`, `☠ Poison carried ×${k.n}`);
    case 'countered':
      return L(`⚠ โดนทาง ${modName(k.mod)}`, `⚠ Countered by ${modName(k.mod)}`);
    case 'supply':
      return k.what === 'ration' ? L(`🍙 ข้าวปั้น: ${heroName(k.hero)}`, `🍙 Ration: ${heroName(k.hero)}`) : L(`💗 หัวใจสำรอง: ${heroName(k.hero)}`, `💗 Spare Heart: ${heroName(k.hero)}`);
    case 'boss':
      return k.boss === 'hydra' ? L(`🐉 ไฮดราฟื้น ×${k.n}`, `🐉 Hydra heals ×${k.n}`) : L('👑 ผู้เฝ้าประตู', '👑 Gatekeeper');
    case 'standing':
      return L('ศัตรูลุกขึ้นที่ 1 HP', 'The enemy stands at 1 HP');
  }
}
