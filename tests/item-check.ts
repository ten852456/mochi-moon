// Item texts (src/web/features/town/itemFacts.ts): every Seal, Kit, supply, resource and Tower rule has a text in both
// languages with no hole in it, and the numbers are the sim's. Part of npm test.
import { setLangValue } from '../src/shared/i18n';
import { BAND_CAP } from '../src/sim/tower';
import * as GF from '../src/web/features/tower/gearFacts';
import { WEAPON_TIP, armKey, renderChibi, rollLook } from '../src/web/art/chibi';
import { HEROES } from '../src/sim/heroes';
import { GEAR_SLOTS, GEAR_TIERS, SPECIAL_RANGE, specialsOf } from '../src/sim/towerGear';
import { LINES } from '../src/sim/types';
import { withLang } from '../src/web/i18n/lang';
import * as F from '../src/web/features/town/itemFacts';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const THAI = /[฀-๿]/;
const run = (lang: 'th' | 'en') => {
  const texts: string[] = [];
  const add = (f: F.Facts) => texts.push(f.name, ...f.does, ...(f.get ?? []), ...(f.where ? [f.where] : []));
  for (const line of LINES)
    for (const grade of ['D', 'C'] as const)
      for (const roll of [1, 7, 10]) for (const mutated of [false, true]) add(F.sealFacts({ line, grade, roll, timing: 'late', mutated }));
  for (const tier of [1, 2] as const) add(F.kitFacts({ tier }));
  add(F.kitFacts({ tier: 3, line: 'burn' }));
  for (const s of ['ration', 'spareHeart'] as const) add(F.supplyFacts(s));
  for (const r of ['moonstone', 'wood', 'ore', 'crystal', 'stardust'] as const) add(F.resFacts(r));
  for (const r of F.RULE_IDS) add(F.ruleFacts(r));
  texts.push(...Object.values(F.ACTION).map((f) => f()));
  // equipment: every piece, on every hero, with every special
  for (const slot of GEAR_SLOTS)
    for (const tier of GEAR_TIERS) {
      for (const charm of slot === 'charm' ? (['bar', 'ration'] as const) : [undefined]) {
        texts.push(GF.gearName({ slot, tier, charm }), GF.baseFx({ slot, tier, charm }), GF.scrapText({ slot, tier }), GF.repairText(tier));
        for (const h of HEROES) texts.push(GF.gearName({ slot, tier, charm, on: h.id }));
      }
      for (const id of specialsOf(slot)) for (const step of [0, 4]) texts.push(GF.specialFx({ id, step }, tier));
    }
  texts.push(GF.leftText(0), GF.leftText(4), GF.leftShort(0), GF.leftShort(4), ...GEAR_SLOTS.map((s) => GF.SLOT_WORD[s]()));
  const holes = texts.filter((t) => !t.trim() || /undefined|NaN|Infinity|\[object/.test(t));
  check(`${lang}: no empty or broken text (${texts.length})`, holes.length === 0, holes.slice(0, 2).join(' | '));
  if (lang === 'en') check('en: no Thai left', !texts.some((t) => THAI.test(t)), texts.find((t) => THAI.test(t)) ?? '');
};
run('th');
withLang('en', () => {
  setLangValue('en');
  run('en');
});
setLangValue('th');
const shield = F.sealFx({ line: 'shield', grade: 'C', roll: 7, timing: 'early' });
check('a C7 Shield Seal gives the 8% of the sim', shield.includes('8%'), shield);
check('a D7 works at 60% of a C7', Math.abs(F.sealPower({ line: 'hit', grade: 'D', roll: 7, timing: 'early' }) - 0.6) < 0.001);
check('Kit T2 is +12%', F.kitFx({ tier: 2 }).includes('12%'), F.kitFx({ tier: 2 }));
check('gear never passes the Full band', F.towerGear({ tier: 3, line: 'hit' }, 'assassin') <= BAND_CAP.full);
const gear = F.gearText(300, 1_120_000);
check('geared stats read "base → geared (+%)"', gear === '300 → 336 (+12%)', gear);
check('every hero has its own weapon name at every tier', HEROES.every((h) => GEAR_TIERS.every((tier) => GF.gearName({ slot: 'weapon', tier, on: h.id }) !== GF.gearName({ slot: 'weapon', tier }))));
check('T3 weapon reads +38%, best boss special +18%, front special −6.8%', GF.baseFx({ slot: 'weapon', tier: 3 }).includes('38%') && GF.specialFx({ id: 'boss', step: 4 }, 3).includes('+18%') && GF.specialFx({ id: 'front', step: 4 }, 3).includes('−6.8%'));
check('every special has words and a colour', (Object.keys(SPECIAL_RANGE) as (keyof typeof SPECIAL_RANGE)[]).every((id) => !!GF.SPECIAL_COL[id]));
check('no gear shows the plain number', F.gearText(290, 1_000_000) === '290');
// PR 6: a worn Tower weapon on the hero (looks only): tier ornament, special glow
{
  const plain = rollLook('knight', 0);
  const svg = (arm?: Parameters<typeof armKey>[0]) => renderChibi({ ...plain, ...(arm ? { arm } : {}) });
  check('weapon looks: every class weapon has a tip for the ornament', HEROES.every((h) => !!WEAPON_TIP[rollLook(h.id, 0).parts.weapon]));
  check('weapon looks: no weapon draws exactly as before', svg(undefined) === renderChibi(plain));
  const t = [1, 2, 3].map((tier) => svg({ tier: tier as 1 | 2 | 3 }));
  check('weapon looks: each tier draws its own ornament, without a glow', new Set([svg(), ...t]).size === 4 && t.every((s) => !s.includes('<filter')));
  const a = GF.armOf({ tier: 2, special: { id: 'boss', step: 3 } });
  check('weapon looks: the special glows in its colour, a rarer step brighter', !!a && a.glow === GF.SPECIAL_COL.boss && svg(a).includes('flood-color="#ff8a8a" flood-opacity="0.94"') && svg({ ...a!, step: 0 }).includes('flood-opacity="0.75"'));
  check('weapon looks: texture keys differ by tier, colour and step, none without a weapon', armKey() === '' && new Set([armKey({ tier: 1 }), armKey({ tier: 2 }), armKey(a), armKey({ ...a!, step: 1 })]).size === 4);
}
if (fails) {
  console.error(`${fails} item check(s) failed`);
  process.exit(1);
}
console.log('all item checks passed');
