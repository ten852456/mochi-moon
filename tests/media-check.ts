// Screen sizes come from one table (src/web/app/breakpoints.ts). A stylesheet writes a token in its media queries
// (`@media (--upright) and (--w-xl)`) and a script asks breakpoints.ts (`mq`, `matches`): this check fails on a raw
// size, an unknown token, or a token whose expansion is not a valid query. No browser needed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { LAYOUT, MEDIA, expandMedia, mq } from '../src/web/app/breakpoints';

let fails = 0;
let queries = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) {
    fails++;
    console.error(`FAIL ${what}`);
  }
};
const ROOT = join(import.meta.dirname, '..');
const WEB = join(ROOT, 'src/web');
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    if (n === 'public' || n === 'node_modules') return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const files = walk(WEB);

// ---- the table ----
for (const [k, q] of Object.entries(MEDIA)) {
  check(!q.includes(','), `token --${k} holds no comma (tokens join with "and")`);
  check(/^\([a-z-]+: [^()]+\)( and \([a-z-]+: [^()]+\))*$/.test(q), `token --${k} is a query: ${q}`);
}
for (const [k, t] of Object.entries(LAYOUT)) check(t.every((x) => x in MEDIA), `layout ${k} uses known tokens`);
check(mq('upright', 'w-xl') === '(max-aspect-ratio: 1/1) and (max-width: 640px)', 'mq joins tokens with "and"');
let threw = false;
try {
  expandMedia('(--nope)');
} catch {
  threw = true;
}
check(threw, 'an unknown token stops the build');
// the width and height steps go one way: each wider (taller) than the one before
const px = (k: keyof typeof MEDIA) => Number(/(\d+)px/.exec(MEDIA[k])?.[1]);
const steps = (ks: (keyof typeof MEDIA)[]) => ks.every((k, i) => i === 0 || px(k) > px(ks[i - 1]));
check(steps(['w-xs', 'w-sm', 'w-md', 'w-ml', 'w-lg', 'w-xl', 'w-2xl', 'w-3xl', 'w-4xl']), 'width steps grow');
check(steps(['h-xs', 'h-sm', 'h-md', 'h-lg']), 'height steps grow');
check(px('w-above-xs') === px('w-xs') + 1 && px('w-above-lg') === px('w-lg') + 1 && px('w-above-xl') === px('w-xl') + 1 && px('w-above-3xl') === px('w-3xl') + 1, 'each above- token starts 1 px past its step');
check(px('h-above-sm') === px('h-sm') + 1 && px('h-above-lg') === px('h-lg') + 1, 'each above- height starts 1 px past its step');

// ---- the stylesheets: every media query is tokens ----
for (const f of files.filter((p) => p.endsWith('.css'))) {
  const css = readFileSync(f, 'utf8');
  for (const m of css.matchAll(/@media\s+([^{]+)\{/g)) {
    queries++;
    const q = m[1].trim();
    const raw = q.replace(/\(--[a-z0-9-]+\)/g, '').replace(/\b(and|or|not|only|screen|all)\b|[\s,]/g, '');
    check(raw === '', `${relative(ROOT, f)}: a raw size in "@media ${q}" (use the tokens of src/web/app/breakpoints.ts)`);
    try {
      expandMedia(q);
    } catch (e) {
      check(false, `${relative(ROOT, f)}: ${(e as Error).message}`);
    }
  }
}

// ---- the scripts: matchMedia gets its query from breakpoints.ts ----
for (const f of files.filter((p) => p.endsWith('.ts') && !p.endsWith('breakpoints.ts'))) {
  const ts = readFileSync(f, 'utf8');
  for (const m of ts.matchAll(/matchMedia\(\s*'([^']*)'/g)) {
    // what a screen size does not decide (motion, hover) may stay written out; sizes and shapes may not
    check(!/(width|height|aspect-ratio|orientation)/.test(m[1]), `${relative(ROOT, f)}: matchMedia('${m[1]}') (use mq() / matches() from app/breakpoints.ts)`);
  }
  for (const m of ts.matchAll(/@media\s*\(([a-z-]+)\s*:\s*\d/g)) check(false, `${relative(ROOT, f)}: a raw size in injected CSS "@media (${m[1]}: …" (use mq())`);
}

if (fails) {
  console.error(`\n${fails} media checks failed`);
  process.exit(1);
}
console.log(`all media checks passed (${Object.keys(MEDIA).length} tokens, ${queries} media queries in the stylesheets)`);
