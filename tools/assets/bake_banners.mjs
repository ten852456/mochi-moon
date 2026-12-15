// The fight's win / lose ribbons with the word painted in (owner 2026-12-15, option C: the word typed over the art
// never matched it: too big for the band, flat on a curved ribbon, green / red with a black outline on pastel art).
// The word follows the ribbon's curve, in the art's colours: a plum outline (the art's line colour), a cream rim, a
// gold (win) or rose (lose) fill. One picture per language: banner-victory-th.webp, banner-victory-en.webp,
// banner-defeat-th.webp, banner-defeat-en.webp in public/assets/img. combatScene.ts shows them with no text on top.
// Needs a scratch install of Playwright (tests/e2e/README.md) and any server of the game (it reads the empty ribbons):
//   PORT=18xxx DATA_DIR=$(mktemp -d) npm start
//   node bake_banners.mjs http://localhost:18xxx <repo folder>      (run from the scratch folder)
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:18130';
const REPO = process.argv[3] ?? '.';
const OUT = path.join(REPO, 'src/web/public/assets/img');
const pinned = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const exe = process.env.CHROME_PATH || (fs.existsSync(pinned) ? pinned : undefined);

/**
 * Where the word goes on each ribbon, in parts of the picture (measured on the art): its centre, its height (the band's
 * clear height above the bow), the widest it may be, and how much the band arches (its middle is this much higher than
 * its ends, over 60% of the width).
 */
const RIBBONS = {
  victory: { cx: 0.5, cy: 0.57, h: 0.125, maxW: 0.48, arch: 0.03, fill: ['#fff6c4', '#ffd45c', '#f3a12e'] },
  defeat: { cx: 0.5, cy: 0.48, h: 0.125, maxW: 0.46, arch: 0.02, fill: ['#ffe0ea', '#f793b4', '#d9577f'] },
};
const WORDS = {
  victory: { th: 'ชนะ!', en: 'Victory!' },
  defeat: { th: 'แพ้', en: 'Defeat' },
};
/** a nudge up (parts of the picture) for a word that reads low by its ink centre (owner 2026-12-15: ชนะ! sat low) */
const LIFT = { 'victory-th': 0.04 };

const browser = await chromium.launch({ executablePath: exe, headless: true });
const p = await browser.newPage();
await p.goto(`${BASE}/assets/img/banner-victory.webp`);
// the game's rounded Thai / Latin display face
await p.addStyleTag({ url: 'https://fonts.googleapis.com/css2?family=Mitr:wght@600&display=block' });

for (const [kind, rb] of Object.entries(RIBBONS)) {
  for (const [lang, word] of Object.entries(WORDS[kind])) {
    const url = await p.evaluate(
      async ({ kind, rb, word, lift }) => {
        const FONT = 'Mitr';
        await document.fonts.load(`600 100px ${FONT}`, word);
        const img = new Image();
        img.src = `/assets/img/banner-${kind}.webp`;
        await img.decode();
        const W = img.width;
        const H = img.height;
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const font = (px) => `600 ${px}px ${FONT}`;
        // the size: the word's ink as tall as the band allows, and never wider than maxW
        g.font = font(100);
        const m = g.measureText(word);
        const ink = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        let px = (100 * rb.h * H) / ink;
        px = Math.min(px, (100 * rb.maxW * W) / m.width);
        g.font = font(px);
        const mm = g.measureText(word);
        // the letters, each a whole grapheme (Thai marks stay on their letter), along an arc like the band's
        const segs = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(word)].map((s) => s.segment);
        const widths = segs.map((s) => g.measureText(s).width);
        const scale = mm.width / widths.reduce((a, b) => a + b, 0); // kerning of the whole word
        const chord = 0.6 * W;
        const sag = rb.arch * H;
        const R = (chord * chord) / 4 / (2 * sag) + sag / 2;
        const cx = rb.cx * W;
        // the baseline that centres the ink on cy
        const base = (rb.cy - lift) * H + (mm.actualBoundingBoxAscent - mm.actualBoundingBoxDescent) / 2;
        const place = () => {
          const out = [];
          let at = -mm.width / 2;
          segs.forEach((s, i) => {
            const w = widths[i] * scale;
            const a = (at + w / 2) / R;
            out.push({ s, x: cx + R * Math.sin(a), y: base + R * (1 - Math.cos(a)), a });
            at += w;
          });
          return out;
        };
        const letters = place();
        const each = (fn) =>
          letters.forEach(({ s, x, y, a }) => {
            g.save();
            g.translate(x, y);
            g.rotate(a);
            fn(s);
            g.restore();
          });
        g.font = font(px);
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.lineJoin = 'round';
        g.miterLimit = 2;
        const plum = '#4a2a5c';
        // 1 a soft plum shadow under it, 2 the plum outline, 3 the cream rim, 4 the fill (light at the top)
        g.save();
        g.shadowColor = 'rgba(58, 30, 80, 0.45)';
        g.shadowBlur = px * 0.12;
        g.shadowOffsetY = px * 0.07;
        g.strokeStyle = plum;
        g.lineWidth = px * 0.26;
        each((s) => g.strokeText(s, 0, 0));
        g.restore();
        g.strokeStyle = plum;
        g.lineWidth = px * 0.26;
        each((s) => g.strokeText(s, 0, 0));
        g.strokeStyle = '#fff8ea';
        g.lineWidth = px * 0.1;
        each((s) => g.strokeText(s, 0, 0));
        each((s) => {
          const grad = g.createLinearGradient(0, -mm.actualBoundingBoxAscent, 0, mm.actualBoundingBoxDescent);
          grad.addColorStop(0, rb.fill[0]);
          grad.addColorStop(0.45, rb.fill[1]);
          grad.addColorStop(1, rb.fill[2]);
          g.fillStyle = grad;
          g.fillText(s, 0, 0);
        });
        return c.toDataURL('image/webp', 0.92);
      },
      { kind, rb, word, lift: LIFT[`${kind}-${lang}`] ?? 0 },
    );
    const file = path.join(OUT, `banner-${kind}-${lang}.webp`);
    fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    console.log('wrote', file, Math.round(fs.statSync(file).size / 1024), 'KB');
  }
}
await browser.close();
