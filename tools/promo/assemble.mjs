// Cuts a promo video from an edit list (tools/promo/edits/<name>.json): real gameplay clips (record.mjs), tela shots
// (tela.mjs), Thai text drawn as HTML (real font shaping, the game's Mitr font) and the game's own music.
//
//   node tools/promo/assemble.mjs --edit trailer [--format 9x16,4x5]
//
// Writes <PROMO_OUT>/out/<name>-<format>.mp4 (H.264 + AAC, 30 fps, faststart: ready for Reels / feed upload).
import fs from 'node:fs';
import path from 'node:path';
import { FORMATS, OUT_ROOT, REPO, args, chromePath, loadPlaywright, mkdirp, probeDuration, run } from './lib.mjs';

const A = args({ edit: 'trailer', format: '9x16,4x5' });
const editFile = fs.existsSync(A.edit) ? A.edit : path.join(REPO, 'tools/promo/edits', `${A.edit}.json`);
const E = JSON.parse(fs.readFileSync(editFile, 'utf8'));
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true, executablePath: chromePath() });
/** an image as a data URI (a page set with setContent cannot load file:// URLs) */
const fileUrl = (f) => `data:image/${path.extname(f).slice(1)};base64,${fs.readFileSync(path.resolve(REPO, f)).toString('base64')}`;

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Mitr:wght@500;600&display=block');
html,body{margin:0;background:transparent;width:100%;height:100%;overflow:hidden}
body{font-family:Mitr,'Leelawadee UI',Tahoma,sans-serif;color:#fff}
.t{position:absolute;left:6%;right:6%;text-align:center;font-weight:600;line-height:1.18;letter-spacing:.5px;
  -webkit-text-stroke:0.12em #2a1748;paint-order:stroke fill;text-shadow:0 .06em 0 #2a1748,0 .12em .35em rgba(20,8,40,.55)}
.t span{background:rgba(27,16,53,.62);border-radius:.4em;padding:.08em .38em .14em;-webkit-box-decoration-break:clone;box-decoration-break:clone;line-height:1.5}
.t b{color:#ffd166}
.bd{position:absolute;right:4%;padding:.2em .6em;border-radius:.5em;background:rgba(27,16,53,.7);color:#fff;font-weight:500}
`;

/** a transparent full-frame PNG with the segment's text */
async function textPng(page, fmt, text, pos, out, badge) {
  const size = Math.round(fmt.w * (fmt.h / fmt.w > 1.5 ? 0.083 : 0.075));
  const top = { top: fmt.h > 1600 ? 0.15 : 0.08, middle: 0.4, bottom: fmt.h > 1600 ? 0.68 : 0.7 }[pos ?? 'top'];
  await page.setViewportSize({ width: fmt.w, height: fmt.h });
  await page.setContent(`<style>${CSS}</style><div class="t" style="top:${top * 100}%;font-size:${size}px"><span>${text}</span></div>${badge ? `<div class="bd" style="font-size:${Math.round(size * 0.36)}px;top:${fmt.h > 1600 ? 76 : 91}%">${badge}</div>` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out, omitBackground: true });
}

/** the end card: the game's title art behind the logo and the call to action */
async function endCard(page, fmt, out) {
  await page.setViewportSize({ width: fmt.w, height: fmt.h });
  const u = Math.round(fmt.w / 18);
  await page.setContent(`<style>${CSS}
    body{background:#1b1035 url('${fileUrl('src/web/public/assets/img/bg-title.webp')}') center/cover}
    .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(27,16,53,.35),rgba(27,16,53,.8))}
    .logo{position:absolute;left:10%;width:80%;top:${fmt.h > 1600 ? 24 : 12}%}
    .cta{position:absolute;left:5%;right:5%;top:${fmt.h > 1600 ? 52 : 56}%;text-align:center}
    .cta .a{font-size:${u * 1.45}px;font-weight:600;-webkit-text-stroke:.12em #2a1748;paint-order:stroke fill}
    .cta .b{margin-top:${u * 0.6}px;display:inline-block;background:#ffd166;color:#2a1748;border-radius:999px;padding:${u * 0.35}px ${u * 1.1}px;font-size:${u * 1.05}px;font-weight:600;box-shadow:0 ${u * 0.12}px 0 #b07a1a}
    .cta .c{margin-top:${u * 0.7}px;font-size:${u * 0.85}px;opacity:.95;-webkit-text-stroke:.1em #2a1748;paint-order:stroke fill}
  </style><div class="shade"></div><img class="logo" src="${fileUrl('src/web/public/assets/img/logo.webp')}">
  <div class="cta"><div class="a">${E.endTitle ?? 'จัดบิลด์ของคุณเอง'}</div><div class="b">${E.endButton ?? 'เล่นฟรีบนเว็บ'}</div><div class="c">${E.endNote ?? 'ไม่ต้องโหลด · มือถือและคอม'}</div></div>`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out });
}

function startOf(seg, srcFile) {
  if (typeof seg.start === 'number') return seg.start;
  // '<mark><±seconds>' from the clip's .json: 'ult' (the player's ultimate), 'ult-foe', 'any-ult', 'result'
  const m = /^([a-z-]+?)([+-][\d.]+)?$/.exec(seg.start ?? '');
  if (!m) return 0;
  const meta = JSON.parse(fs.readFileSync(srcFile.replace(/\.mp4$/, '.json'), 'utf8'));
  const hit = meta.marks.find((k) => (m[1] === 'any-ult' ? k.label.startsWith('ult') : k.label === m[1]));
  if (!hit) throw new Error(`${srcFile}: no ${m[1]} mark`);
  return Math.max(0, hit.t + Number(m[2] ?? 0));
}

const page = await browser.newPage();
for (const fmtName of A.format.split(',')) {
  const fmt = FORMATS[fmtName];
  const { w: W, h: H } = fmt;
  const work = mkdirp(path.join(OUT_ROOT, 'work', `${E.name}-${fmtName}`));
  const segs = [];
  for (const [i, seg] of E.segments.entries()) {
    const out = path.join(work, `seg${String(i).padStart(2, '0')}.mp4`);
    const enc = ['-r', '30', '-c:v', 'libx264', '-crf', '15', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-an', out];
    if (seg.fit === 'card') {
      const png = path.join(work, `card${i}.png`);
      await endCard(page, fmt, png);
      // a slow push in on the card
      run('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-t', String(seg.dur), '-i', png, '-vf', `scale=${W * 2}:${H * 2},zoompan=z='1+0.04*on/${Math.round(seg.dur * 30)}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${W}x${H}:fps=30,fade=in:st=0:d=0.25`, ...enc]);
    } else if (seg.image) {
      // a painting from the game with a slow push in (no AI: the cut for places tela output may not go)
      const n = Math.round(seg.dur * 30);
      const inputs = ['-loop', '1', '-t', String(seg.dur), '-i', path.resolve(REPO, seg.image)];
      let vf = `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},zoompan=z='1+0.08*on/${n}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${W}x${H}:fps=30[v0]`;
      let last = '[v0]';
      if (seg.text) {
        const png = path.join(work, `text${i}.png`);
        await textPng(page, fmt, seg.text, seg.pos, png, seg.badge);
        inputs.push('-loop', '1', '-t', String(seg.dur), '-i', png);
        vf += `;[1:v]format=rgba,fade=in:st=0.05:d=0.2:alpha=1[tx];${last}[tx]overlay=0:0:shortest=1[vt]`;
        last = '[vt]';
      }
      vf += `;${last}trim=duration=${seg.dur}[out]`;
      run('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', vf, '-map', '[out]', ...enc]);
    } else {
      const srcName = typeof seg.src === 'object' ? seg.src[fmtName] : seg.src; // per format when the takes differ
      const src = path.join(OUT_ROOT, srcName.replace(/^(rec|tela)\//, `$1/${fmtName}/`));
      if (!fs.existsSync(src)) throw new Error(`missing ${src}`);
      const ss = startOf(seg, src);
      const inputs = ['-ss', String(ss), '-t', String(seg.dur), '-i', src];
      let vf;
      const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
      if (seg.fit === 'arena') {
        const [x, y, cw, ch] = E.arena[fmtName];
        vf = `[0:v]split[a][b];[a]${cover},boxblur=24:2,eq=brightness=-0.18:saturation=1.1[bg];` +
          `[b]crop=iw*${cw}:ih*${ch}:iw*${x}:ih*${y},scale=${W}:-2:flags=lanczos[fg];[bg][fg]overlay=0:(H-h)/2+${Math.round(H * 0.05)}[v0]`;
      } else vf = `[0:v]${cover}[v0]`;
      if (seg.speed) vf += `;[v0]setpts=PTS/${seg.speed}[v0s]`;
      let last = seg.speed ? '[v0s]' : '[v0]';
      if (seg.text) {
        const png = path.join(work, `text${i}.png`);
        await textPng(page, fmt, seg.text, seg.pos, png, seg.badge);
        inputs.push('-loop', '1', '-t', String(seg.dur), '-i', png);
        vf += `;[1:v]format=rgba,fade=in:st=0.05:d=0.2:alpha=1[tx];${last}[tx]overlay=0:0:shortest=1[vt]`;
        last = '[vt]';
      }
      vf += `;${last}fps=30,trim=duration=${seg.dur}[out]`;
      run('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', vf, '-map', '[out]', ...enc]);
    }
    segs.push(out);
  }
  // join the cuts, then the music (and sound effects) under them
  const list = path.join(work, 'list.txt');
  fs.writeFileSync(list, segs.map((s) => `file '${s.replace(/\\/g, '/')}'`).join('\n'));
  const video = path.join(work, 'video.mp4');
  run('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', video]);
  const dur = probeDuration(video);
  const ain = ['-ss', String(E.musicStart ?? 0), '-i', path.join(REPO, E.music)];
  let af = `[1:a]atrim=duration=${dur},afade=t=in:d=0.05,afade=t=out:st=${(dur - 0.9).toFixed(2)}:d=0.9,volume=${E.musicGain ?? 0.9}[m]`;
  const mix = ['[m]'];
  (E.sfx ?? []).forEach((s, k) => {
    // file may name {hero}: the player's hero of a recorded clip (heroFrom: its src, e.g. rec/fight-d5.mp4)
    let file = s.file;
    if (file.includes('{hero}')) {
      const from = typeof s.heroFrom === 'object' ? s.heroFrom[fmtName] : s.heroFrom;
      const meta = path.join(OUT_ROOT, from.replace(/^rec\//, `rec/${fmtName}/`)).replace(/\.mp4$/, '.json');
      file = file.replace('{hero}', JSON.parse(fs.readFileSync(meta, 'utf8')).hero);
    }
    ain.push('-i', path.join(REPO, file));
    const ms = Math.round(s.at * 1000);
    af += `;[${k + 2}:a]adelay=${ms}|${ms},volume=${s.gain ?? 1}[s${k}]`;
    mix.push(`[s${k}]`);
  });
  af += `;${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11[a]`;
  const outDir = mkdirp(path.join(OUT_ROOT, 'out'));
  const final = path.join(outDir, `${E.name}-${fmtName}.mp4`);
  run('ffmpeg', ['-y', '-v', 'error', '-i', video, ...ain, '-filter_complex', af, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', final]);
  console.log(`${fmtName}: ${final} (${probeDuration(final).toFixed(2)} s)`);
}
await browser.close();
