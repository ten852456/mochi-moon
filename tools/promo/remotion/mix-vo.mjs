// Round 5 mix: the rendered cut (its audio = the game's sound effects only, rendered with props-nobgm.json), the
// game's music, and the Thai voiceover lines (Gemini TTS, see the v5 folder's lines.json) placed at their times.
// Writes three versions: full (music ducked under the voice), -nobgm (voice + sound effects), -novoice (music +
// sound effects). Each is loudness-normalised to -14 LUFS with true peak under -1.5 dBTP.
//
//   node mix-vo.mjs <video-with-sfx.mp4> <music.mp3> <music-start-s> <lines.json> <voice-dir> <out-base>
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const [video, music, musicFrom, linesFile, voiceDir, outBase] = process.argv.slice(2);
const L = JSON.parse(readFileSync(linesFile, 'utf8'));
const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).toString());
const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });

const inputs = ['-i', video, '-ss', String(musicFrom), '-t', dur.toFixed(3), '-i', music];
L.lines.forEach((l) => inputs.push('-i', path.join(voiceDir, `${l.id}.wav`)));
const n = L.lines.length;
const delays = L.lines.map((l, i) => `[${i + 2}:a]adelay=${Math.round(l.at * 1000)}:all=1,volume=1.15[v${i}]`).join(';');
const voice = `${delays};${L.lines.map((_, i) => `[v${i}]`).join('')}amix=inputs=${n}:normalize=0:duration=longest,apad=whole_dur=${dur.toFixed(3)}[vo]`;
const musicChain = `[1:a]afade=t=out:st=${(dur - 0.9).toFixed(2)}:d=0.9,volume=0.85[mu]`;
const finish = 'aresample=48000';
const graphs = {
  // music ducked under the voice (sidechain: the voice keys the compressor on the music)
  '': `${voice};${musicChain};[vo]asplit[vk][vm];[mu][vk]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=280:makeup=1[md];[md][0:a][vm]amix=inputs=3:normalize=0:duration=first,${finish}[a]`,
  '-nobgm': `${voice};[0:a][vo]amix=inputs=2:normalize=0:duration=first,${finish}[a]`,
  '-novoice': `${musicChain};[mu][0:a]amix=inputs=2:normalize=0:duration=first,${finish}[a]`,
};
/** two-pass loudnorm (measure, then a linear gain to -14 LUFS / -1.5 dBTP) so the integrated level lands on target */
function normalize(wav, outVideo, out) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', wav, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
  const j = JSON.parse(r.stderr.slice(r.stderr.lastIndexOf('{'), r.stderr.lastIndexOf('}') + 1));
  const af = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true,aresample=48000`;
  ff(['-i', outVideo, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', af, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', dur.toFixed(3), out]);
}

for (const [suffix, graph] of Object.entries(graphs)) {
  const out = `${outBase}${suffix}.mp4`;
  const wav = `${outBase}${suffix}.mix.wav`;
  ff([...inputs, '-filter_complex', graph, '-map', '[a]', '-ar', '48000', '-t', dur.toFixed(3), wav]);
  normalize(wav, video, out);
  rmSync(wav);
  console.log(out);
}
