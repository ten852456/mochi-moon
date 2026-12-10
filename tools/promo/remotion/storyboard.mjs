// storyboard contact sheet: one still per shot (at its key frame) with timing, for a composition
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs';
const [comp, out, framesArg] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') });
const composition = await selectComposition({ serveUrl, id: comp });
const frames = framesArg.split(',').map(Number);
fs.mkdirSync(out, { recursive: true });
for (const f of frames) {
  await renderStill({ serveUrl, composition, frame: f, output: path.join(out, `${comp}-${String(f).padStart(4, '0')}.png`), chromiumOptions: { gl: 'angle' } });
  console.log('still', f);
}
// the bundle is a full copy of public/ in the temp folder: remove it
fs.rmSync(serveUrl, { recursive: true, force: true });
