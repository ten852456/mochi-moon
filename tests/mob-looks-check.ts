// The looks of the Tower's common monsters (src/web/features/tower/mobLooks.ts): every look has both names and a full
// palette, keeps its family word, and the same tower gives the same look everywhere it is asked for. Part of npm test.
import { MONSTERS } from '../src/sim/monsters';
import { floorsFor } from '../src/sim/tower';
import { LOOKS, lookAt, mobLook, type Look } from '../src/web/features/tower/mobLooks';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const THAI = /[฀-๿]/;
const normals = MONSTERS.filter((m) => m.kind === 'normal');
const bosses = MONSTERS.filter((m) => m.kind !== 'normal');

check('every normal monster has looks, and only they do', JSON.stringify(Object.keys(LOOKS).sort()) === JSON.stringify(normals.map((m) => m.id).sort()));
const bad: string[] = [];
const names = new Set<string>();
for (const m of normals) {
  const fam = LOOKS[m.id as keyof typeof LOOKS];
  const looks = fam.looks as Look<object>[];
  if (looks.length !== 4) bad.push(`${m.id}: ${looks.length} looks`);
  if (looks[0].name.th !== m.name.th || looks[0].name.en !== m.name.en) bad.push(`${m.id}: look 0 is not the monster itself`);
  const keys = Object.keys(looks[0].pal);
  const pals = new Set<string>();
  looks.forEach((k, v) => {
    const at = `${m.id}/${v}`;
    if (!k.name.th || !THAI.test(k.name.th)) bad.push(`${at}: no Thai name`);
    if (!k.name.en || THAI.test(k.name.en)) bad.push(`${at}: no English name`);
    if (!k.name.th.includes(fam.word.th) || !k.name.en.includes(fam.word.en)) bad.push(`${at}: the family word is gone (${k.name.th} / ${k.name.en})`);
    for (const s of [k.name.th, k.name.en]) {
      if (names.has(s)) bad.push(`${at}: the name ${s} is used twice`);
      names.add(s);
    }
    const pal = k.pal as Record<string, number>;
    for (const c of keys) if (!Number.isInteger(pal[c]) || pal[c] < 0 || pal[c] > 0xffffff) bad.push(`${at}: colour ${c}`);
    pals.add(JSON.stringify(keys.map((c) => pal[c])));
    if (lookAt(m.id, v).name !== k.name) bad.push(`${at}: lookAt`);
  });
  if (pals.size !== looks.length) bad.push(`${m.id}: two looks share a palette`);
}
check('28 looks: both names, the family word, a full palette of its own', bad.length === 0, bad.slice(0, 3).join(' | '));
check('bosses keep their name and have no family', bosses.every((m) => mobLook(m.id, m.floors[0], []).name === m.name && mobLook(m.id, m.floors[0], []).family === null && mobLook(m.id, m.floors[0], []).v === 0));

let same = true;
let prefix = true;
let first4 = true;
let next = true;
const seen = new Set<string>();
for (let day = 0; day < 300; day++) {
  const tower = floorsFor(1, day);
  const before = JSON.stringify(tower);
  const last: Record<string, number> = {};
  const met: Record<string, Set<number>> = {};
  for (const f of tower) {
    const a = mobLook(f.monster, f.n, tower);
    same &&= JSON.stringify(a) === JSON.stringify(mobLook(f.monster, f.n, [...tower].reverse()));
    // a climb's log holds the floors from F1 up to where it stopped
    prefix &&= a.v === mobLook(f.monster, f.n, tower.slice(0, f.n)).v;
    if (!a.family) continue;
    seen.add(`${a.id}/${a.v}`);
    next &&= last[a.id] !== a.v;
    last[a.id] = a.v;
    met[a.id] ??= new Set();
    first4 &&= met[a.id].size === 4 || !met[a.id].has(a.v);
    met[a.id].add(a.v);
  }
  same &&= JSON.stringify(tower) === before;
}
check('the same tower gives the same look, whatever the order of its floors', same);
check('a climb log (the bottom of the tower) gives the same looks', prefix);
check('no look comes back before the other three were met', first4 && next);
check('all 28 looks are met in 300 days', seen.size === 28, String(seen.size));
check('an unknown monster or floor of an old log shows something', mobLook('gone', 3, []).name.en === 'gone' && mobLook('slime', 99, []).name.en.includes('Slime'));

if (fails) {
  console.error(`${fails} look check(s) failed`);
  process.exit(1);
}
console.log('all monster look checks passed');
