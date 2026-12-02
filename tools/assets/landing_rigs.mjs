// Records the Tower's own monster rigs (features/tower) as sprite strips for the landing page, so the page shows the
// real characters without loading Phaser. Needs a scratch install of Playwright (tests/e2e/README.md) and the dev client:
//   npx vite --port 18295 --strictPort            (the dev client, no game server needed)
//   node landing_rigs.mjs http://localhost:18295 <frames dir>     (run from the scratch folder)
//   python tools/assets/landing_rigs.py <frames dir>              (packs the strips into public/assets/img/site/rigs)
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:18295';
const OUT = process.argv[3] ?? './rig-frames';
fs.mkdirSync(OUT, { recursive: true });
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);

// id: box in world units (w × h), feet x, capture scale, the move to show, frames of it
const FEET = 14;
const RIGS = {
  slime: { w: 150, h: 148, x: 92, k: 1.2, move: 'bounce' },
  bat: { w: 150, h: 148, x: 92, k: 1.2, move: 'bite' },
  spore: { w: 150, h: 148, x: 92, k: 1.2, move: 'bonk' },
  imp: { w: 150, h: 148, x: 92, k: 1.2, move: 'fireball' },
  boneknight: { w: 150, h: 148, x: 92, k: 1.2, move: 'slash' },
  wisp: { w: 150, h: 148, x: 92, k: 1.2, move: 'chill' },
  thornbeast: { w: 160, h: 148, x: 98, k: 1.2, move: 'maul' },
  bigslime: { w: 320, h: 246, x: 180, k: 1.1, move: 'splat' },
  golem: { w: 320, h: 246, x: 180, k: 1.1, move: 'stomp' },
  wraith: { w: 320, h: 246, x: 180, k: 1.1, move: 'wail' },
  hydra: { w: 320, h: 246, x: 180, k: 1.1, move: 'spit' },
};

const browser = await chromium.launch({ executablePath: exe, headless: true });
const p = await browser.newPage({ viewport: { width: 900, height: 600 } });
p.on('pageerror', (e) => console.log('page error', String(e).slice(0, 300)));
await p.goto(BASE + '/rigs/', { waitUntil: 'load' });
await p.waitForTimeout(1500);
const only = process.argv[4]?.split(',');
for (const [id, r] of Object.entries(RIGS)) {
  if (only && !only.includes(id)) continue;
  const frames = await p.evaluate(async ({ id, r, FEET }) => {
    const { makeRig, RIG_H } = await import('/features/tower/bossRig.ts');
    const { default: Phaser } = await import('/@id/phaser');
    return await new Promise((done) => {
      class S extends Phaser.Scene {
        create() {
          this.cameras.main.setZoom(r.k).centerOn(r.w / 2, r.h / 2);
          const rig = makeRig(id, this, RIG_H[id] ?? 80, 5);
          rig.hide();
          rig.enter();
          this.rig = rig;
          this.ready = true;
        }
        update(_t, dt) {
          this.rig?.update(dt, { x: r.x, y: r.h - FEET, rot: 0, alpha: 1, visible: true, tint: null }, r.x - 120, false, false);
        }
      }
      const game = new Phaser.Game({ type: Phaser.WEBGL, width: Math.round(r.w * r.k), height: Math.round(r.h * r.k), transparent: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true, scene: [S], audio: { noAudio: true }, banner: false });
      game.events.once('ready', async () => {
        const sc = game.scene.scenes[0];
        game.loop.stop();
        let t = performance.now();
        // real time too: Phaser's tweens (the entrances) read the clock, not the step
        const step = async (ms) => { for (let m = 0; m < ms; m += 16) { t += 16; game.step(t, 16); await new Promise((r) => setTimeout(r, 12)); } };
        const grab = () => { const c = document.createElement('canvas'); c.width = game.canvas.width; c.height = game.canvas.height; c.getContext('2d').drawImage(game.canvas, 0, 0); return c.toDataURL('image/png'); };
        let guard = 0;
        while (!sc.ready && guard++ < 100) await step(16);
        await step(4200);
        const idle = [];
        for (let i = 0; i < 10; i++) { idle.push(grab()); await step(96); }
        await step(400);
        const act = [];
        sc.rig.attack(r.move, [{ x: 24, y: r.h - FEET - 34 }]);
        for (let i = 0; i < 16; i++) { act.push(grab()); await step(80); }
        game.destroy(true);
        done({ idle, act });
      });
    });
  }, { id, r, FEET });
  for (const k of ['idle', 'act']) frames[k].forEach((u, i) => fs.writeFileSync(path.join(OUT, `${id}-${k}-${String(i).padStart(2, '0')}.png`), Buffer.from(u.split(',')[1], 'base64')));
  console.log(id, frames.idle.length, frames.act.length);
}
await browser.close();
