// Story check (src/web/features/story): every panel has Thai and English text (no Thai left in the English), an image
// on disk under the 100 KB budget, a unique voice key, the zone intros name real bosses on their real floors, and the
// narration file tools/assets/story-voice-lines.json says exactly what the subtitles say, and the score
// (tools/assets/story_music.py) is cut to the same panel times.
// Run: npx tsx tests/story-check.ts   (part of npm test) · `--write` rewrites the voice-lines file from storyData.ts.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { PROLOGUE, ZONES } from '../src/web/features/story/storyData';
import { MONSTERS_BY_ID } from '../src/sim/monsters';

const THAI = /[฀-๿]/;
const VOICE_FILE = 'tools/assets/story-voice-lines.json';
const bad: string[] = [];
const all = [...PROLOGUE, ...ZONES];
const lines = all.map((p) => ({ key: p.voice, th: p.th, en: p.en }));

if (process.argv.includes('--write')) {
  const prev = existsSync(VOICE_FILE) ? JSON.parse(readFileSync(VOICE_FILE, 'utf8')) : {};
  writeFileSync(VOICE_FILE, JSON.stringify({ voices: prev.voices ?? { th: 'Zephyr', en: 'Zephyr' }, lines }, null, 2) + '\n');
  console.log(`wrote ${VOICE_FILE} (${lines.length} lines)`);
}

if (PROLOGUE.length < 6 || PROLOGUE.length > 8) bad.push(`prologue has ${PROLOGUE.length} panels (want 6-8)`);
const secs = PROLOGUE.reduce((t, p) => t + p.ms, 0) / 1000;
if (secs < 45 || secs > 75) bad.push(`prologue lasts ${secs} s (want about 60)`);
const keys = new Set<string>();
for (const p of all) {
  if (!p.th || !THAI.test(p.th)) bad.push(`${p.id}: no Thai text`);
  if (!p.en || THAI.test(p.en)) bad.push(`${p.id}: English missing or has Thai`);
  if (keys.has(p.voice)) bad.push(`${p.id}: voice key ${p.voice} used twice`);
  keys.add(p.voice);
  const f = `src/web/public/assets/img/story/${p.img}.webp`;
  if (!existsSync(f)) bad.push(`${p.id}: missing ${f}`);
  else if (statSync(f).size > 100 * 1024) bad.push(`${p.id}: ${f} is over 100 KB`);
}
for (const z of ZONES) {
  const m = MONSTERS_BY_ID[z.boss];
  if (!m) bad.push(`zone ${z.id}: no monster ${z.boss}`);
  else {
    if (m.kind === 'normal') bad.push(`zone ${z.id}: ${z.boss} is not a boss`);
    if (m.floors[0] !== z.bossFloor) bad.push(`zone ${z.id}: ${z.boss} stands on F${m.floors[0]}, not F${z.bossFloor}`);
    if (!z.th.includes(m.name.th) || !z.en.includes(m.name.en)) bad.push(`zone ${z.id}: the line does not name ${m.name.en}`);
  }
  if (z.bossFloor < z.floor || z.bossFloor > z.floor + 4) bad.push(`zone ${z.id}: boss floor outside the zone`);
  if (THAI.test(z.name.en) || THAI.test(z.tag.en)) bad.push(`zone ${z.id}: Thai in the English name`);
}
if (ZONES.map((z) => z.floor).join() !== '1,6,11,16') bad.push('zones must start on F1, F6, F11, F16');

// the story music: the score's sections are cut to the panel times, so the two lists must match; every file exists
const musicPy = readFileSync('tools/assets/story_music.py', 'utf8');
const panelMs = /PANEL_MS = \[([\d, ]+)\]/.exec(musicPy)?.[1].split(',').map((x) => Number(x.trim()));
if (JSON.stringify(panelMs) !== JSON.stringify(PROLOGUE.map((p) => p.ms)))
  bad.push(`tools/assets/story_music.py PANEL_MS (${panelMs}) differs from the prologue panel times: re-time the score`);
for (const n of ['prologue', ...ZONES.map((z) => z.id)])
  for (const ext of ['ogg', 'mp3']) {
    const f = `src/web/public/assets/music/story/${n}.${ext}`;
    if (!existsSync(f)) bad.push(`missing ${f}`);
    else if (statSync(f).size > (n === 'prologue' ? 500 : 80) * 1024) bad.push(`${f} is too big`);
  }

const file = existsSync(VOICE_FILE) ? JSON.parse(readFileSync(VOICE_FILE, 'utf8')) : null;
if (!file) bad.push(`missing ${VOICE_FILE} (run with --write)`);
else if (JSON.stringify(file.lines) !== JSON.stringify(lines)) bad.push(`${VOICE_FILE} differs from storyData.ts (run npx tsx tests/story-check.ts --write)`);

if (bad.length) {
  console.error('story check FAILED:\n  ' + bad.join('\n  '));
  process.exit(1);
}
console.log(`story check OK: ${PROLOGUE.length} prologue panels (${secs} s), ${ZONES.length} zone intros, ${lines.length} narration lines`);
