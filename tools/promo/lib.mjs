// Shared helpers for the promo video tools (README.md). Playwright is not a project dependency: it is loaded from
// PROMO_DEPS (a folder with node_modules/playwright), by default ~/.cache/mochi-promo/deps.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const HOME = os.homedir();
/** generated media lives outside the repo: PROMO_OUT, default ~/mochi-promo */
export const OUT_ROOT = process.env.PROMO_OUT || path.join(HOME, 'mochi-promo');
export const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');

/** output formats: CSS viewport × device scale = the video size */
export const FORMATS = {
  '9x16': { w: 1080, h: 1920, viewport: { width: 432, height: 768 }, dpr: 2.5 },
  '4x5': { w: 1080, h: 1350, viewport: { width: 540, height: 675 }, dpr: 2 },
};

export function args(defaults = {}) {
  const out = { ...defaults, _: [] };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) {
      const k = a[i].slice(2);
      const v = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : 'true';
      out[k] = v;
    } else out._.push(a[i]);
  }
  return out;
}

export async function loadPlaywright() {
  const deps = process.env.PROMO_DEPS || path.join(HOME, '.cache', 'mochi-promo', 'deps');
  try {
    const req = createRequire(path.join(deps, 'noop.js'));
    const m = await import(pathToFileURL(req.resolve('playwright')).href);
    return m.chromium ? m : m.default;
  } catch {
    console.error(`playwright not found in ${deps}. Install it once:\n  mkdir -p "${deps}" && cd "${deps}" && npm init -y && npm i playwright && npx playwright install chromium`);
    process.exit(2);
  }
}

/** CHROME_PATH, else the newest Playwright Chromium on this machine, else Playwright's own default */
export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = path.join(HOME, 'AppData/Local/ms-playwright');
  if (!fs.existsSync(root)) return undefined;
  const dirs = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    const exe = path.join(root, d, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

export function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    if (opts.quiet) console.error(r.stderr?.slice(-2000));
    throw new Error(`${cmd} exited ${r.status}`);
  }
  return r.stdout ?? '';
}

export function probeDuration(file) {
  return Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { quiet: true }).trim());
}

export const mkdirp = (d) => (fs.mkdirSync(d, { recursive: true }), d);

/**
 * Records the page with the DevTools screencast (full device-pixel frames, sharper than Playwright's recordVideo).
 * start(name) … stop() writes <dir>/<name>.mp4 at fmt.fps (default 30) (frames held for their real on-screen time) and
 * <name>.json with the marks taken while it ran (seconds from the clip start).
 */
export async function screencast(page, dir, fmt) {
  const cdp = await page.context().newCDPSession(page);
  let cur = null;
  cdp.on('Page.screencastFrame', async (f) => {
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    if (!cur) return;
    const file = path.join(cur.tmp, `${String(cur.frames.length).padStart(6, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    cur.frames.push({ file, t: f.metadata.timestamp });
  });
  return {
    async start(name) {
      const tmp = mkdirp(path.join(dir, '.frames', name));
      for (const f of fs.readdirSync(tmp)) fs.rmSync(path.join(tmp, f));
      cur = { name, tmp, frames: [], marks: [], t0: Date.now() / 1000 };
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: fmt.w, maxHeight: fmt.h, everyNthFrame: 1 });
    },
    mark(label) {
      if (cur) cur.marks.push({ label, t: +(Date.now() / 1000 - cur.t0).toFixed(2) });
    },
    async stop() {
      await cdp.send('Page.stopScreencast').catch(() => {});
      const c = cur;
      cur = null;
      if (!c || c.frames.length < 2) return null;
      // a 30 fps image sequence: each output frame links the newest screencast frame at its time
      const seq = mkdirp(path.join(c.tmp, 'seq'));
      const first = c.frames[0].t;
      const fps = fmt.fps ?? 30;
      const total = c.frames.at(-1).t - first + 1 / fps;
      let j = 0;
      for (let k = 0; k * (1 / fps) < total; k++) {
        const t = first + k / fps;
        while (j + 1 < c.frames.length && c.frames[j + 1].t <= t) j++;
        fs.linkSync(c.frames[j].file, path.join(seq, `${String(k).padStart(6, '0')}.jpg`));
      }
      const out = path.join(dir, `${c.name}.mp4`);
      run('ffmpeg', ['-y', '-v', 'error', '-framerate', String(fps), '-i', path.join(seq, '%06d.jpg'), '-vf', `scale=${fmt.w}:${fmt.h}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-crf', String(fmt.crf ?? 14), '-preset', 'medium', '-r', String(fps), out]);
      const shift = c.frames[0].t - c.t0; // marks are wall-clock from start(); the video starts at the first frame
      fs.writeFileSync(path.join(dir, `${c.name}.json`), JSON.stringify({ frames: c.frames.length, seconds: +(c.frames.at(-1).t - first).toFixed(2), marks: c.marks.map((m) => ({ ...m, t: +(m.t - shift).toFixed(2) })) }, null, 1));
      fs.rmSync(c.tmp, { recursive: true, force: true });
      return out;
    },
  };
}
