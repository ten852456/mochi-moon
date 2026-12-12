// Thai voiceover for the promo: Gemini TTS per line (scripts/gemini.mjs, the customer-video setup), trimmed, sped up
// without a pitch change, loudness-matched; then Gemini ASR listens to every line back.
// Usage (in a work folder outside the repo, with an audio/ folder): node vo.mjs --lines lines-v5.json [--only id,id] [--speed 1.12] [--asr-only]
// The Gemini key comes from GEMINI_API_KEY or the file named by GEMINI_ENV_FILE (gemini.mjs, from the customer-video skill); it is never printed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { speak, transcribe } from './gemini.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const speed = Number(opt('--speed', '1.12'));
const only = opt('--only', '').split(',').filter(Boolean);
const L = JSON.parse(readFileSync(opt('--lines', 'lines.json'), 'utf8'));
mkdirSync('audio/raw', { recursive: true });
const report = {};
for (const l of L.lines) {
  if (only.length && !only.includes(l.id)) continue;
  const raw = `audio/raw/${l.id}.wav`, out = `audio/${l.id}.wav`;
  if (!args.includes('--asr-only')) {
    writeFileSync(raw, await speak(L.style + l.say, L.voice));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-af', `silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,atempo=${l.speed ?? speed},loudnorm=I=-16:TP=-1.5:LRA=11`, '-ar', '48000', '-ac', '1', out]);
  }
  const d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString());
  let asr;
  try { asr = await transcribe(out, undefined, L.asrPrompt); } catch (e) { asr = { error: String(e).slice(0, 200) }; }
  report[l.id] = { say: l.say, seconds: +d.toFixed(2), max: l.max, fits: d <= l.max, ...asr };
  console.log(JSON.stringify(report[l.id]));
}
const prev = existsSync('asr.json') ? JSON.parse(readFileSync('asr.json', 'utf8')) : {};
writeFileSync('asr.json', JSON.stringify({ ...prev, ...report }, null, 1));
