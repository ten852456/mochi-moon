// Dev-only preview of the Tower boss rigs (not part of the build: vite.config.ts lists the pages it builds).
// `npm run dev:client`, then open /rigs/?boss=golem (or any monster id; &look=0..3 for a common one). Buttons play every move;
// ?auto=1 loops a scripted fight (used for the performance numbers in docs/design/RIGS.md).
import Phaser from 'phaser';
import { ZOOM } from '../app/view';
import { MONSTERS_BY_ID } from '../../sim/monsters';
import { CUT, CUT_NONE, RIG_H, makeRig, type BossRig } from '../features/tower/bossRig';
import { ROOM, paintTowerArt, roomKey } from '../features/tower/towerArt';

const W = 640;
const H = 300;
const TX = 40;
const FLOOR = ROOM.floorY + 12;
const q = new URLSearchParams(location.search);
const bossId = q.get('boss') ?? 'golem';
const auto = q.get('auto') === '1';
// ?look=0..3: a common monster's look (features/tower/mobLooks.ts)
const look = Number(q.get('look') ?? 0);

class RigPreview extends Phaser.Scene {
  rig: BossRig | null = null;
  anchor!: Phaser.GameObjects.Image;
  heroes: Phaser.GameObjects.Arc[] = [];
  stag = false;
  shield = false;
  frameMs: number[] = [];

  constructor() {
    super('rigs');
  }

  create() {
    const cam = this.cameras.main;
    cam.setZoom(ZOOM);
    cam.centerOn(W / 2, H / 2 - 10);
    cam.setBackgroundColor('#1b1433');
    for (const step = paintTowerArt(this); !step.next().done; );
    this.add.image(TX, 0, roomKey('garden', true)).setOrigin(0).setScale(1 / ZOOM);
    for (const [i, x] of [300, 258, 218].entries()) this.heroes.push(this.add.circle(TX + x, FLOOR - 30, 16, [0xffb0c8, 0xb0e0ff, 0xffe3a3][i]).setDepth(6).setStrokeStyle(3, 0x1d1612));
    this.anchor = this.add.image(TX + 446, FLOOR + 8, '__DEFAULT').setVisible(true).setAlpha(1);
    this.anchor.setDisplaySize(1, 1).setAlpha(0.001);
    this.spawn();
    if (auto) this.autoLoop();
  }

  spawn() {
    this.rig?.destroy();
    this.rig = makeRig(bossId, this, RIG_H[bossId] ?? 170, 5.5, false, look);
    this.rig?.hide();
    this.time.delayedCall(500, () => this.rig?.enter());
  }

  targets(n: number) {
    return this.heroes.slice(0, n).map((h) => ({ x: h.x, y: h.y }));
  }

  ult(id: string) {
    const look = CUT[id] ?? CUT_NONE;
    const tg = MONSTERS_BY_ID[bossId]?.ults?.find((u) => u.id === id)?.target === 'all' ? this.targets(3) : this.targets(1);
    this.rig?.ult(id, { targets: tg, teamX: tg.reduce((s, t) => s + t.x, 0) / tg.length, floorY: FLOOR }, look.ms, () => this.cameras.main.flash(120, ...look.flash));
  }

  move(id: string) {
    const mv = MONSTERS_BY_ID[bossId]?.moves.find((m) => m.id === id);
    this.rig?.attack(id, mv?.target === 'all' ? this.targets(3) : mv?.target === 'back' ? [this.targets(3)[2]] : this.targets(1));
  }

  /** a scripted fight on a loop: moves, hits, a wind-up and break, both ultimates, then beaten and back in */
  autoLoop() {
    const m = MONSTERS_BY_ID[bossId];
    const steps: [number, () => void][] = [];
    let t = 2000;
    const at = (dt: number, fn: () => void) => steps.push([(t += dt), fn]);
    for (let r = 0; r < 2; r++) {
      for (const mv of m?.moves ?? []) {
        at(900, () => this.move(mv.id));
        for (let i = 0; i < 4; i++) at(200, () => this.rig?.hurt(i === 3));
      }
    }
    at(600, () => this.rig?.windup(2000));
    at(1600, () => this.rig?.dizzy(2000));
    at(2200, () => this.rig?.recover());
    for (const u of m?.ults ?? []) at(1200, () => this.ult(u.id));
    at(2500, () => this.rig?.die());
    at(3000, () => this.spawn());
    const total = t + 600;
    const run = () => {
      for (const [d, fn] of steps) this.time.delayedCall(d, fn);
      this.time.delayedCall(total, run);
    };
    run();
  }

  update(_t: number, dt: number) {
    const t0 = performance.now();
    const a = this.anchor;
    this.rig?.update(dt, { x: a.x, y: a.y, rot: 0, alpha: 1, visible: true, tint: null }, this.heroes[0].x, this.stag, this.shield);
    this.frameMs.push(performance.now() - t0);
    if (this.frameMs.length > 120) this.frameMs.shift();
  }
}

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'stage',
  width: W * ZOOM,
  height: H * ZOOM,
  backgroundColor: '#231c48',
  antialias: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.NO_CENTER },
  scene: [RigPreview],
});

const bar = document.getElementById('bar')!;
const btn = (label: string, fn: (s: RigPreview) => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => fn(game.scene.getScene('rigs') as RigPreview);
  bar.append(b);
};
for (const id of Object.keys(RIG_H)) btn(id, () => (location.search = `?boss=${id}`));
btn('enter', (s) => s.spawn());
btn('roar', (s) => s.rig?.roar());
for (const mv of MONSTERS_BY_ID[bossId]?.moves ?? []) btn(mv.name.en, (s) => s.move(mv.id));
btn('hurt', (s) => s.rig?.hurt(false));
btn('big hurt', (s) => s.rig?.hurt(true));
btn('wind-up', (s) => s.rig?.windup(2500));
btn('dizzy', (s) => s.rig?.dizzy(2500));
btn('recover', (s) => s.rig?.recover());
btn('stagger on/off', (s) => (s.stag = !s.stag));
btn('shield on/off', (s) => (s.shield = !s.shield));
for (const u of MONSTERS_BY_ID[bossId]?.ults ?? []) btn(`ULT ${u.name.en}`, (s) => s.ult(u.id));
btn('beaten', (s) => s.rig?.die());

const stats = document.getElementById('stats')!;
setInterval(() => {
  const s = game.scene.getScene('rigs') as RigPreview | null;
  if (!s) return;
  const ms = s.frameMs.reduce((a, b) => a + b, 0) / Math.max(1, s.frameMs.length);
  stats.textContent = `${bossId} · ${Math.round(game.loop.actualFps)} fps · rig update ${ms.toFixed(3)} ms/frame · objects ${s.children.length}`;
  (window as unknown as { __rigStats: unknown }).__rigStats = { fps: game.loop.actualFps, rigMs: ms, objects: s.children.length };
}, 500);
