// Glossary rules (src/shared/glossary.ts, v5.1 onboarding): one noun, one thing. Part of npm test.
import { GLOSSARY, S1_MAX } from '../src/shared/glossary';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const s1 = GLOSSARY.filter((t) => t.s1);
check(`session 1 meets ${S1_MAX} or fewer nouns`, s1.length <= S1_MAX, `${s1.length}`);
check('every term has Thai and English words and meanings', GLOSSARY.every((t) => t.th && t.en && t.defTh && t.defEn));
check('no word means two things (Thai)', new Set(GLOSSARY.map((t) => t.th)).size === GLOSSARY.length);
check('no word means two things (English)', new Set(GLOSSARY.map((t) => t.en.toLowerCase())).size === GLOSSARY.length);
check('ids are unique', new Set(GLOSSARY.map((t) => t.id)).size === GLOSSARY.length);
if (fails) {
  console.error(`${fails} glossary check(s) failed`);
  process.exit(1);
}
console.log('all glossary checks passed');
