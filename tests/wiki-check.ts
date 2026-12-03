// Wiki page data check: the facts the wiki (/wiki) is built from have no missing numbers, every [Thai, English] pair has
// both texts, and the English side has no Thai left. Run: tsx tests/wiki-check.ts (also part of npm test).
import { wikiFacts } from '../src/web/wiki/wikiFacts';
import { search, snippet, terms } from '../src/web/wiki/wikiSearch';

const THAI = /[฀-๿]/;
const bad: string[] = [];
const f = wikiFacts();
const json = JSON.stringify(f);
// (null is allowed: the F20 boss drop has slot null = the player picks)
if (/NaN|undefined|Infinity/.test(json)) bad.push('a missing number (NaN / undefined / Infinity) in the wiki facts');
function walk(x: unknown, path: string) {
  if (Array.isArray(x)) {
    const pair = x.length === 2 && typeof x[0] === 'string' && typeof x[1] === 'string' && THAI.test(x[0]);
    if (pair) {
      if (!x[1]) bad.push(`${path}: no English`);
      else if (THAI.test(x[1])) bad.push(`${path}: Thai in the English text: ${x[1].slice(0, 60)}`);
    }
    x.forEach((y, i) => walk(y, `${path}[${i}]`));
  } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
}
walk(f, 'wiki');
if (f.heroes.length < 10 || f.seals.length !== 10 || f.tower.monsters.length < 11) bad.push('heroes, Seals or monsters missing');
if (f.rewards.dust.length !== f.run.wins + 1) bad.push(`the stardust table has ${f.rewards.dust.length} rows for ${f.run.wins} wins`);
// the wiki search: Thai matches inside words, every word must be found, a title match ranks first, one letter is too few
const docs = [
  { page: 'seals', sec: '', title: 'ตรา', text: 'ได้ตราหลังจบรอบ เกรด C และ D' },
  { page: 'gear', sec: 'slots', title: 'ช่องอุปกรณ์', text: 'อาวุธ T3 ให้พลังโจมตี +38% ตรากับอุปกรณ์ไม่ซ้อนกัน' },
  { page: 'town', sec: 'jobs', title: 'Jobs', text: 'Crystal comes from the mine' },
];
const top = (q: string) => search(docs, q).map((h) => h.doc.page).join(',');
if (top('ตรา') !== 'seals,gear') bad.push(`search "ตรา" found ${top('ตรา')}`);
if (top('t3 ตรา') !== 'gear') bad.push(`search "t3 ตรา" found ${top('t3 ตรา')}`);
if (top('CRYSTAL') !== 'town') bad.push('search is not case-blind');
if (terms('ก').length || top('x') !== '') bad.push('a one-letter search should find nothing');
const piece = snippet('a'.repeat(200) + ' crystal ' + 'b'.repeat(200), ['crystal']);
if (!piece.some((x) => x.hit && x.text === 'crystal') || piece[0].text !== '… ') bad.push('the search snippet does not hold the word');

if (bad.length) {
  console.error(`wiki-check: ${bad.length} problem(s)\n${bad.join('\n')}`);
  process.exit(1);
}
console.log(`wiki-check OK (${(json.length / 1024).toFixed(1)} KB of facts)`);
