// The landing page's still pictures, from the game's own art: the first screen's group (wide and compact), the sheet of
// heroes and the sheet of monsters. Needs a scratch install of Playwright (tests/e2e/README.md) and the dev client:
//   npx vite --port 18295 --strictPort                          (the dev client, no game server needed)
//   node landing_stills.mjs http://localhost:18295 <out dir> <repo folder>    (run from the scratch folder)
//   python tools/assets/landing_stills.py <out dir>             (webp files into public/assets/img/site)
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:18295';
const OUT = process.argv[3] ?? './stills';
fs.mkdirSync(OUT, { recursive: true });
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);

const FEET = 14;
const small = { w: 150, h: 148, x: 92, k: 1.7 };
const big = { w: 320, h: 246, x: 180, k: 2 };
const RIGS = {
  slime: small, bat: small, spore: small, imp: small, boneknight: small, wisp: small, thornbeast: { ...small, w: 160, x: 98 },
  bigslime: big, golem: big, wraith: big, hydra: big,
};

const browser = await chromium.launch({ executablePath: exe, headless: true });
const p = await browser.newPage({ viewport: { width: 1000, height: 700 } });
p.on('pageerror', (e) => console.log('page error', String(e).slice(0, 300)));
await p.goto(BASE + '/rigs/', { waitUntil: 'load' });
await p.waitForTimeout(1500);

// heroes: the designed look (seed 0), standing and casting
const heroes = await p.evaluate(async (FS) => {
  const { HEROES } = await import('/@fs/' + FS + '/src/sim/heroes.ts');
  const { renderChibi, rollLook } = await import('/art/chibi.ts');
  const ids = HEROES.map((h) => h.id);
  return Object.fromEntries(ids.map((id) => [id, { idle: renderChibi(rollLook(id, 0), 'idle', 600), cast: renderChibi(rollLook(id, 0), 'cast', 600) }]));
}, process.argv[4]);
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

// monsters: one standing frame of each real rig
const mons = {};
for (const [id, r] of Object.entries(RIGS)) {
  mons[id] = await p.evaluate(async ({ id, r, FEET }) => {
    const { makeRig, RIG_H } = await import('/features/tower/bossRig.ts');
    const { default: Phaser } = await import('/@id/phaser');
    return await new Promise((done) => {
      class S extends Phaser.Scene {
        create() {
          this.cameras.main.setZoom(r.k).centerOn(r.w / 2, r.h / 2);
          this.rig = makeRig(id, this, RIG_H[id] ?? 80, 5);
          this.rig.hide();
          this.rig.enter();
          this.ready = true;
        }
        update(_t, dt) {
          this.rig?.update(dt, { x: r.x, y: r.h - FEET, rot: 0, alpha: 1, visible: true, tint: null }, r.x - 120, false, false);
        }
      }
      const game = new Phaser.Game({ type: Phaser.WEBGL, width: Math.round(r.w * r.k), height: Math.round(r.h * r.k), transparent: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true, scene: [S], audio: { noAudio: true }, banner: false });
      game.events.once('ready', async () => {
        game.loop.stop();
        const sc = game.scene.scenes[0];
        let t = performance.now();
        // real time too: Phaser's tweens (the entrances) read the clock, not the step
        const step = async (ms) => { for (let m = 0; m < ms; m += 16) { t += 16; game.step(t, 16); await new Promise((f) => setTimeout(f, 12)); } };
        for (let n = 0; !sc.ready && n < 100; n++) await step(16);
        await step(4200);
        const c = document.createElement('canvas');
        c.width = game.canvas.width;
        c.height = game.canvas.height;
        c.getContext('2d').drawImage(game.canvas, 0, 0);
        game.destroy(true);
        done(c.toDataURL('image/png'));
      });
    });
  }, { id, r, FEET });
  fs.writeFileSync(path.join(OUT, `mon-${id}.png`), Buffer.from(mons[id].split(',')[1], 'base64'));
}

// pictures put together in a page and shot with a transparent background
const shot = async (name, w, h, dpr, body) => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const q = await c.newPage();
  await q.setContent(`<style>*{margin:0}body{width:${w}px;height:${h}px;position:relative;overflow:hidden;background:transparent}img,svg,i{position:absolute}</style>${body}`, { waitUntil: 'load' });
  await q.screenshot({ path: path.join(OUT, name + '.png'), omitBackground: true });
  await c.close();
};
const FEET_UP = 0.056; // both chibis and rigs stand this far above the picture's bottom
/** x = middle, y = feet, h = height */
const who = (src, x, y, h, flip = 0, aspect = 200 / 232) =>
  `<i style="left:${x - h * 0.3}px;top:${y - h * 0.035}px;width:${h * 0.6}px;height:${h * 0.08}px;border-radius:50%;background:rgba(58,43,83,.38)"></i>` +
  `<img src="${src}" style="left:${x - (h * aspect) / 2}px;top:${y - h * (1 - FEET_UP)}px;height:${h}px;${flip ? 'transform:scaleX(-1)' : ''}">`;
const hero = (id, pose, x, y, h, flip) => who(uri(heroes[id][pose]), x, y, h, flip);
const boss = (id, x, y, h, flip) => who(mons[id], x, y, h, flip, 320 / 246);
const ground = (w, h, top, rx, ry) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0cf"/><stop offset=".3" stop-color="#e9cfe6"/><stop offset="1" stop-color="#8f79c9"/></linearGradient></defs>
  <ellipse cx="${w / 2}" cy="${top + ry}" rx="${rx}" ry="${ry}" fill="url(#g)" stroke="#3a2b33" stroke-width="5"/>
  ${[[0.2, 0.9, 34], [0.42, 0.93, 22], [0.7, 0.94, 40], [0.86, 0.9, 20], [0.55, 0.985, 30]].map(([x, y, r]) => `<ellipse cx="${w * x}" cy="${h * y}" rx="${r}" ry="${r * 0.34}" fill="#c9aede" stroke="#a98fcb" stroke-width="3"/>`).join('')}</svg>`;

await shot('group-wide', 1600, 520, 1.2, ground(1600, 520, 400, 1300, 130) +
  boss('golem', 250, 428, 380, 1) + boss('hydra', 1350, 428, 380, 0) +
  hero('berserker', 'idle', 445, 432, 225, 0) + hero('chrono', 'idle', 630, 428, 225, 0) +
  hero('sage', 'idle', 970, 428, 225, 1) + hero('thornguard', 'idle', 1155, 432, 225, 1) +
  hero('duelist', 'cast', 350, 494, 235, 0) + hero('assassin', 'idle', 540, 498, 235, 0) +
  hero('luckycat', 'idle', 1060, 498, 235, 1) + hero('witch', 'cast', 1250, 494, 235, 1) +
  hero('knight', 'cast', 725, 502, 250, 0) + hero('pyro', 'cast', 885, 502, 250, 1));

await shot('group-compact', 780, 520, 1.35, ground(780, 520, 290, 600, 220) +
  boss('golem', 212, 335, 318, 1) + boss('hydra', 575, 335, 318, 0) +
  hero('sage', 'idle', 392, 330, 190, 0) +
  hero('berserker', 'idle', 120, 430, 205, 0) + hero('witch', 'cast', 660, 430, 205, 1) +
  hero('knight', 'cast', 285, 475, 255, 0) + hero('pyro', 'cast', 500, 475, 255, 1));

const ids = Object.keys(heroes);
await shot('heroes', ids.length * 112, 130, 2, ids.map((id, i) => `<img src="${uri(heroes[id].idle)}" style="left:${i * 112}px;top:0;width:112px;height:130px">`).join(''));
console.log('heroes', ids.join(','), 'monsters', Object.keys(mons).join(','));
await browser.close();
