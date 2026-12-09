// Dev-only preview of every hero's ultimate effect (fx.ts FxLayer.ult) and the line-coloured hits (not part of the
// build). `npm run dev:client`, then open /rigs/ults.html; a button per hero plays charge + land; ?auto=hero plays one.
import Phaser from 'phaser';
import { ZOOM } from '../app/view';
import { HEROES } from '../../sim/heroes';
import { chibiScale, ensureChibi } from '../art/chibi';
import { FxLayer, type FxKind } from '../features/fight/fx';
import { LINE_HEX } from '../features/fight/skillStrip';

const W = 640;
const H = 300;
const POS = [200, 440];
const CHEST = 170;
const CHARGE = 1200;
const LAND = 480;

class UltPreview extends Phaser.Scene {
  fxl!: FxLayer;
  me: Phaser.GameObjects.Image | null = null;

  constructor() {
    super('ults');
  }

  create() {
    const cam = this.cameras.main;
    cam.setZoom(ZOOM);
    cam.centerOn(W / 2, H / 2);
    cam.setBackgroundColor('#5b4c8a');
    this.add.rectangle(0, 220, W, 80, 0xe7dccb).setOrigin(0);
    this.fxl = new FxLayer(this);
    this.show('knight');
    const auto = new URLSearchParams(location.search).get('auto');
    if (auto) this.time.delayedCall(600, () => this.play(auto));
  }

  async show(hero: string) {
    const key = await ensureChibi(this, hero, 0);
    this.me?.destroy();
    this.me = this.add.image(POS[0], 222, `${key}_idle`).setOrigin(0.5, 0.92).setScale(chibiScale(110)).setDepth(2);
    if (!this.children.getByName('foe')) {
      const fk = await ensureChibi(this, 'duelist', 7);
      this.add.image(POS[1], 222, `${fk}_idle`).setOrigin(0.5, 0.92).setScale(chibiScale(110)).setFlipX(true).setDepth(2).setName('foe');
    }
  }

  async play(hero: string) {
    await this.show(hero);
    const line = HEROES.find((h) => h.id === hero)?.line ?? 'none';
    const col = LINE_HEX[line] ?? 0xffd166;
    const dim = this.add.rectangle(-200, -200, W + 400, H + 400, 0x0c0620, 0.6).setOrigin(0).setDepth(1.5);
    this.fxl.ult(hero, 'charge', POS[0], CHEST, POS[1], 1, col, CHARGE);
    this.time.delayedCall(CHARGE, () => {
      this.cameras.main.shake(380, 0.006);
      this.fxl.ult(hero, 'land', POS[0], CHEST, POS[1], 1, col, LAND);
    });
    this.time.delayedCall(CHARGE + LAND + 500, () => dim.destroy());
  }

  /** one ordinary hit of each line, to compare the colours */
  hits() {
    const lines = Object.keys(LINE_HEX);
    lines.forEach((l, i) =>
      this.time.delayedCall(i * 450, () => {
        const kind: FxKind = i % 3 === 0 ? 'slash' : i % 3 === 1 ? 'multi' : 'impact';
        this.fxl.play(kind, POS[1], CHEST, 1, 1.3, 1, 1, LINE_HEX[l]);
      }),
    );
  }

  update(_t: number, dt: number) {
    this.fxl.update(dt);
  }
}

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'stage',
  width: W * ZOOM,
  height: H * ZOOM,
  scale: { mode: Phaser.Scale.FIT },
  scene: UltPreview,
});
const bar = document.getElementById('bar')!;
const btn = (label: string, fn: (s: UltPreview) => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => fn(game.scene.getScene('ults') as UltPreview);
  bar.appendChild(b);
};
for (const h of HEROES) btn(h.id, (s) => s.play(h.id));
btn('hits by line', (s) => s.hits());
