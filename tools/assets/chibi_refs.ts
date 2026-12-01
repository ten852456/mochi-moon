// The real hero chibis (src/web/art/chibi.ts, look 0) as SVG files, to attach as references when Codex draws heroes
// (docs/ops/ASSETS.md "Set 4"). Writes tools/assets/.cache/chibi/<hero>.svg (ignored); turn them into PNGs in any
// browser (a headless page screenshot, as done for the story panels) before `codex exec ... -i <png> ...`.
//   npx tsx tools/assets/chibi_refs.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renderChibi, rollLook } from '../../src/web/art/chibi';
import { HEROES } from '../../src/sim/heroes';

const out = path.join(import.meta.dirname, '.cache', 'chibi');
mkdirSync(out, { recursive: true });
for (const h of HEROES) writeFileSync(path.join(out, `${h.id}.svg`), renderChibi(rollLook(h.id, 0), 'idle', 512));
console.log(`wrote ${HEROES.length} chibis to ${out}`);
