// The game wiki (/wiki): every system of Mochi Moon by category, with its numbers and the thinking behind them.
// A light page like the landing page: no game code runs here. Numbers and the game's own texts come from the code at
// build time (wikiFacts.ts, __WIKI__), so the wiki changes with the rules. Each part says whether it is on today or
// waits behind a server switch (docs/FACTS.md: built vs planned).
import '../app/errors'; // first: script errors are reported from here on (admin → Errors)
import { matches } from '../app/breakpoints';
import { setLangValue, type Lang } from '../../shared/i18n';
import { esc } from '../ui/html';
import { followLangInUrl, setPageMeta, urlLang } from '../ui/pageMeta';
import './wiki.css';
import type { Pair, WikiFacts } from './wikiFacts';
import { search, snippet, split, terms, type Piece, type SearchDoc } from './wikiSearch';

declare const __WIKI__: WikiFacts;
declare const __APP_VERSION__: string;

const W = __WIKI__;
const LANG_KEY = 'mochi.lang';
let lang: Lang = (() => {
  const inUrl = urlLang();
  if (inUrl) return inUrl;
  try {
    const s = localStorage.getItem(LANG_KEY);
    if (s === 'th' || s === 'en') return s;
  } catch {
    /* no storage: fall back to the browser's language */
  }
  return /^th\b/i.test(navigator.language || '') ? 'th' : 'en';
})();
/** Thai first, as in the game's L() */
const t = (th: string, en: string) => (lang === 'th' ? th : en);
const p = (x: Pair) => esc(lang === 'th' ? x[0] : x[1]);
const n = (x: number) => x.toLocaleString('en-US');
/** 1st, 2nd, 3rd, 4th, 11th, 21st */
const nth = (x: number) => `${x}${x % 100 >= 11 && x % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[x % 10] ?? 'th'}`;
const IMG = '/assets/img/';
const icon = (src: string, alt = '') => `<img class="ic" src="${IMG}${src}" alt="${esc(alt)}" width="28" height="28" loading="lazy" decoding="async">`;
const lineOf = (id: string) => W.lines.find((l) => l.id === id)!;
const lineChip = (id: string) => `<span class="chip line-${id}">${icon(`line/${id}.webp`)}${p(lineOf(id).name)}</span>`;
const resWord = (r: string) => ({ wood: t('ไม้', 'wood'), ore: t('แร่', 'ore'), crystal: t('คริสตัล', 'crystal'), stardust: t('ผงดาว', 'stardust') })[r] ?? r;
const costText = (c: Partial<Record<string, number>>) =>
  Object.entries(c)
    .filter(([, v]) => v)
    .map(([k, v]) => `${n(v as number)} ${resWord(k)}`)
    .join(' + ') || t('ฟรี', 'free');

// ---------- building blocks ----------
type Status = 'on' | 'switch' | 'season';
function status(s: Status, note = '') {
  const word = { on: t('เปิดแล้วในเกม', 'In the game today'), switch: t('ยังทดสอบ: เปิดเมื่อเซิร์ฟเวอร์เปิดระบบนี้', 'In testing: on when the server turns it on'), season: t('เริ่มเมื่อเปิดซีซั่น', 'Starts with a season') }[s];
  return `<p class="status st-${s}"><b>${word}</b>${note ? ` · ${note}` : ''}</p>`;
}
/** the thinking behind a rule: the core of the wiki */
const why = (title: string, items: string[]) => `<aside class="why"><h3>${t('หลักคิด', 'Why it works this way')} · ${title}</h3><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></aside>`;
const table = (head: string[], rows: (string | number)[][], cls = '') =>
  `<div class="tw"><table class="${cls}"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
const facts = (items: [string, string][]) => `<dl class="facts">${items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const h2 = (id: string, s: string) => `<h2 id="${id}">${s}</h2>`;

// ---------- the categories ----------
interface Page {
  id: string;
  icon: string;
  name: () => string;
  blurb: () => string;
  body: () => string;
}

const R = W.rewards;
const RUN = W.run;

function overview() {
  return `
  ${h2('loop', t('เกมนี้วนยังไง', 'How the game loops'))}
  <ol class="loop">
    <li><b>${t('สนามประลอง', 'Arena')}</b> ${t(`เลือกฮีโร่ 1 ใน ${RUN.choices} ซื้อ skill ในร้าน แล้วให้ build สู้แทน ชนะ ${RUN.wins} ครั้งจบรอบ`, `Pick 1 of ${RUN.choices} heroes, buy skills in the shop, and let the build fight. ${RUN.wins} wins clear a run.`)}</li>
    <li><b>${t('ได้ของกลับมา', 'Bring things home')}</b> ${t('ผงดาว ตรา build ที่เก็บไว้ในสมุดฮีโร่ ไข่ และตั๋ว', 'Stardust, Seals, the build kept in the Hero Book, eggs and tickets.')}</li>
    <li><b>${t('เมือง', 'Town')}</b> ${t('ฮีโร่ที่มีแล้วทำงานหาไม้ แร่ คริสตัล แม้ปิดเกม เอาไปอัปเกรดเมือง ทำตั๋ว และปลดฮีโร่', 'Owned heroes work for wood, ore and crystal, even with the game closed. Spend them on the town, tickets and new heroes.')}</li>
    <li><b>${t('หอเวท', 'Tower')}</b> ${t(`ทีม 3 ตัวจาก build ในสมุดฮีโร่ ปีน ${W.tower.floors} ชั้น ตราทำงานที่นี่ ได้แร่ หินจันทร์ และไข่`, `A team of 3 from Hero Book builds climbs ${W.tower.floors} floors. Seals work here. Pays ore, Moonstone and eggs.`)}</li>
  </ol>
  ${why(t('ทั้งเกม', 'the whole game'), [
    t('<b>สนามประลองเท่ากันทุกคน</b> ของนอกรอบ (เมือง ตรา Kit อุปกรณ์ ชุด) ไม่เข้าการสู้ในสนามเลย เซิร์ฟเวอร์ตรวจ build ซ้ำทุกครั้ง ชนะเพราะจัด build เก่ง ไม่ใช่เพราะเล่นนานกว่า', '<b>The Arena is equal for everyone.</b> Nothing from outside a run (town, Seals, Kit, equipment, looks) enters an Arena fight, and the server re-checks every build. You win by drafting well, not by playing longer.'),
    t('<b>ความคืบหน้าอยู่นอกสนาม</b> ของที่สะสมได้ไปใช้ในหอเวทกับเมือง ที่นั่นของดีกว่าช่วยได้จริง แต่กระดานหลักของหอเวท (Fair) ยังจำกัดโบนัสไว้', '<b>Progress lives outside the Arena.</b> What you collect works in the Tower and the town, where better things really help, but the Tower\'s main board (Fair) still caps the bonus.'),
    t('<b>เกมไม่ขายพลัง</b> พลังได้จากการเล่นเท่านั้น สิ่งที่จะขายได้ในอนาคตคือของแต่งตัวและสถานะ', '<b>The game never sells power.</b> Power comes from play only; what may be sold later is looks and status.'),
    t('<b>สุ่มได้ แต่มีเพดาน</b> ของสุ่มทุกอย่างมีครั้งที่การันตี (ตีบวก สุ่มค่าพิเศษ ดรอปบอส ไข่) เล่นต่อไปยังไงก็ได้', '<b>Random, with a ceiling.</b> Every random roll has a sure count (upgrades, special rerolls, boss drops, eggs), so playing on always gets there.'),
    t('<b>ตัวเลขเป็นค่าเริ่มต้น</b> หลายตัวเป็นการเดาครั้งแรกจากการจำลองด้วยบอท จะจูนใหม่จากการเล่นจริง หน้านี้สร้างจากโค้ดของเกม ตัวเลขจึงตรงกับเกมเสมอ', '<b>Numbers are a starting point.</b> Many are first guesses from bot simulations, to be tuned from real play. This page is built from the game\'s code, so its numbers always match the game.'),
  ])}
  ${h2('where', t('อะไรใช้ที่ไหน', 'What works where'))}
  ${table(
    [t('ของ', 'Thing'), t('สนามประลอง', 'Arena'), t('หอเวท', 'Tower'), t('เมือง', 'Town')],
    [
      [t('skill และ build ในรอบ', 'Skills and the run\'s build'), '✓', t('✓ (build ที่เก็บไว้)', '✓ (kept builds)'), '–'],
      [t('ตรา', 'Seals'), '–', '✓', t('✓ (ทำงานล่วงเวลา)', '✓ (Overtime)')],
      [t('Kit / อุปกรณ์', 'Kit / equipment'), '–', '✓', '–'],
      [t('ของแต่งตัว', 'Looks'), t('เห็นได้ ไม่มีผล', 'shown, no effect'), t('เห็นได้ ไม่มีผล', 'shown, no effect'), t('เห็นได้', 'shown')],
      [t('ไม้ แร่ คริสตัล', 'Wood, ore, crystal'), '–', t('ทำของใช้ Kit ดูแลอุปกรณ์', 'supplies, Kit, equipment care'), '✓'],
    ],
  )}`;
}

function arena() {
  const mult = (m: number) => R.dust.map((d) => Math.round(d * m));
  const extra = (w: number) => {
    const x: string[] = [];
    if (w >= R.sealD) x.push(t(`ตรา${w >= R.sealC ? ' (C ถ้าแรงค์สายถึง ' + R.lineRankC + ')' : ' D'}`, `a Seal${w >= R.sealC ? ` (C at line rank ${R.lineRankC})` : ' (D)'}`));
    if (R.eggWins.includes(w)) x.push(t('แรงค์: ไข่', 'Ranked: an egg'));
    if (w === R.refund) x.push(t('แรงค์: คืนตั๋ว', 'Ranked: ticket back'));
    if (w === R.eggWins[0]) x.push(t('ทั่วไป: ไข่ (ครั้งแรกของวัน)', 'Casual: an egg (first of the day)'));
    if (w === R.casualTicket) x.push(t('ทั่วไป: ไข่ + ตั๋ว (ครั้งแรกของวัน)', 'Casual: egg + ticket (first of the day)'));
    return x.join(' · ');
  };
  const c1 = mult(R.casual[0]);
  const c2 = mult(R.casual[1]);
  const rk = mult(R.ranked);
  return `
  ${status('on')}
  ${h2('run', t('หนึ่งรอบ', 'One run'))}
  ${facts([
    [t('เลือกฮีโร่', 'Hero pick'), t(`1 ใน ${RUN.choices}`, `1 of ${RUN.choices}`)],
    [t('เลือด', 'HP'), t(`${RUN.hp} · แพ้แล้วเสียเลือด เลือดหมดจบรอบ`, `${RUN.hp} · a loss costs HP; at 0 the run ends`)],
    [t('จบรอบ', 'Clear'), t(`ชนะ ${RUN.wins}`, `${RUN.wins} wins`)],
    [t('ร้าน', 'Shop'), t(`${RUN.shop} ใบ · ราคา ${RUN.prices.join(' / ')} · สุ่มใหม่ ${RUN.reroll}`, `${RUN.shop} cards · price ${RUN.prices.join(' / ')} · reroll ${RUN.reroll}`)],
    [t('เงินวันแรก', 'Day-1 gold'), `${RUN.day1Gold}`],
    [t('ช่อง skill', 'Skill slots'), t(`สูงสุด ${RUN.slots}`, `up to ${RUN.slots}`)],
    [t('เลเวล skill', 'Skill level'), t(`Lv1 → Lv${RUN.maxLv} · Lv3 ได้ตั้งแต่วันที่ ${RUN.lv3Day}`, `Lv1 → Lv${RUN.maxLv} · Lv3 from day ${RUN.lv3Day}`)],
    [t('เรลิก', 'Relics'), t(`วันที่ ${RUN.relicDays.join(', ')} · เลือก 1 ใน ${RUN.relicOffer} · มีทั้งหมด ${RUN.relics}`, `days ${RUN.relicDays.join(', ')} · pick 1 of ${RUN.relicOffer} · ${RUN.relics} in all`)],
  ])}
  ${why(t('รอบ', 'the run'), [
    t('ฮีโร่ทุกตัวเริ่มที่จุดเดียวกัน ทุกอย่างที่ทำให้แข็งมาจากการเลือกในรอบนั้น นี่คือเหตุผลที่สนามเท่ากัน', 'Every hero starts at the same point; all strength comes from choices inside the run. That is what keeps the Arena equal.'),
    t('Lv3 รอถึงวันที่ ' + RUN.lv3Day + ' ทำให้ช่วงแรกเป็นการวางแผน ไม่ใช่ใครเจอการ์ดดีก่อนชนะ', `Lv3 waits until day ${RUN.lv3Day}, so the early days are about planning, not about who sees a strong card first.`),
    t('เรลิกเปลี่ยนกติกาทั้งรอบ ทำให้รอบเดียวกันเล่นไม่ซ้ำกัน', 'Relics change a rule for the whole run, so runs of the same hero play differently.'),
  ])}
  ${h2('modes', t('ทั่วไป และ แรงค์', 'Casual and Ranked'))}
  ${table(
    ['', t('ทั่วไป', 'Casual'), t('แรงค์', 'Ranked')],
    [
      [t('ค่าเข้า', 'Entry'), t('ฟรี ไม่จำกัด', 'free, unlimited'), t(`ตั๋ว 1 (ฟรีวันละ ${R.freeRuns} เก็บได้ ${R.freeBank})`, `1 ticket (${R.freeRuns} free a day, banked up to ${R.freeBank})`)],
      [t('ผงดาว', 'Stardust'), t(`×${R.casual[0]} ใน ${R.casualFull} รอบแรกของวัน แล้ว ×${R.casual[1]}`, `×${R.casual[0]} for the first ${R.casualFull} runs a day, then ×${R.casual[1]}`), `×${R.ranked}`],
      [t('ไข่', 'Eggs'), t(`ชนะ ${R.eggWins.join(' และ ')} (อย่างละครั้งแรกของวัน)`, `${R.eggWins.join(' and ')} wins (the first of each a day)`), t(`ชนะ ${R.eggWins.join(' และ ')}`, `${R.eggWins.join(' and ')} wins`)],
      [t('ตั๋ว', 'Tickets'), t(`ชนะ ${R.casualTicket} ได้ 1 (ครั้งแรกของวัน)`, `1 for ${R.casualTicket} wins (first of the day)`), t(`ชนะ ${R.refund}+ คืนตั๋ว`, `${R.refund}+ wins give it back`)],
      [t('ฮีโร่ที่เลือกได้', 'Heroes on offer'), t(`ของเรา + ทดลองเล่น · ${RUN.guarantee} รอบแรกมีฮีโร่ของเราที่ยังไม่มีตราเสมอ`, `yours + trial · the first ${RUN.guarantee} runs always offer an owned hero with no Seal`), t('เซิร์ฟเวอร์สุ่ม เหมือนกันทุกคน', 'drawn by the server, the same for everyone')],
    ],
  )}
  ${h2('ladder', t('ชนะเท่าไหร่ได้อะไร', 'What each win count pays'))}
  ${table(
    [t('ชนะ', 'Wins'), t('ทั่วไป รอบ 1–3', 'Casual 1–3'), t('ทั่วไป หลังจากนั้น', 'Casual after'), t('แรงค์', 'Ranked'), t('ของเพิ่ม', 'Extras')],
    R.dust.map((_, w) => [w, c1[w], c2[w], rk[w], extra(w)]),
    'ladder',
  )}
  <p class="note">${t(`ผงดาวก่อนคูณ: ${R.dust.join(', ')} · ชนะครบโดยไม่แพ้เลย +${R.flawless}`, `Stardust before the multiplier: ${R.dust.join(', ')} · a flawless clear adds ${R.flawless}`)}</p>
  <p class="note">${t(`สปรินต์ดวงจันทร์ (รอบทั่วไป ชนะ ${R.sprintDust.length - 1}): ผงดาวก่อนคูณ ${R.sprintDust.join(', ')} คือครึ่งหนึ่งของคลาสสิกที่ชนะเป็น 2 เท่า (ปัดขึ้น) · ไม่มีโบนัสไร้พ่าย · แรงค์สาย +1 ต่อรอบ · จบสปรินต์โดยแพ้ไม่เกิน ${R.sprintSealLosses} ครั้งได้ตรา D · สมุดฮีโร่ มงกุฎ และหอคอย: คลาสสิกเท่านั้น`, `Moon Sprint (a Casual run of ${R.sprintDust.length - 1} wins): stardust before the multiplier ${R.sprintDust.join(', ')}, half of what Classic pays for twice the wins (rounded up) · no flawless bonus · line rank +1 a run · a clear with ${R.sprintSealLosses} losses or fewer earns a D Seal · Hero Book, crowns and Tower: Classic only`)}</p>
  ${why(t('รางวัล', 'rewards'), [
    t('ผงดาวโตเร็วช่วงท้าย (ชนะ 10 ได้ 32 เท่าของชนะ 0) ให้ทุกการชนะเพิ่มมีความหมาย แต่แพ้เร็วก็ยังได้อะไร', 'Stardust grows fastest near the end (10 wins pay 32× 0 wins), so every extra win matters, yet an early loss still pays something.'),
    t(`ทั่วไปฟรีไม่จำกัด จึงลดผงดาวหลัง ${R.casualFull} รอบแรกของวัน กันการฟาร์มไม่หยุด แรงค์ต้องใช้ตั๋วจึงได้ ×${R.ranked}`, `Casual is free and unlimited, so stardust drops after the first ${R.casualFull} runs of the day; Ranked costs a ticket, so it pays ×${R.ranked}.`),
    t(`ตราเริ่มที่ชนะ ${R.sealD}: ผู้เล่นใหม่ได้ตราตั้งแต่วันแรก`, `Seals start at ${R.sealD} wins: a new player earns one on day one.`),
  ])}
  ${h2('linerank', t('แรงค์สาย', 'Line rank'))}
  <p>${t(`เล่นฮีโร่สายไหน แรงค์สายนั้นขึ้น: +1 ต่อรอบ +1 ที่ชนะ 5 +1 ที่ชนะ 10 +2 ต่อตรา (นับ ${R.lineRankRuns} รอบแรกของวัน) ถึง ${R.lineRankC} แล้วรอบที่ชนะ ${R.sealC}+ ให้ตรา C แทน D`, `Playing a hero raises its line's rank: +1 a run, +1 at 5 wins, +1 at 10 wins, +2 a Seal (the first ${R.lineRankRuns} runs a day count). At ${R.lineRankC}, runs with ${R.sealC}+ wins give a C Seal instead of a D.`)}</p>`;
}

function heroes() {
  return `
  ${status('on')}
  <ul class="roster">${W.heroes
    .map(
      (h, i) => `<li>
      <span class="face" style="--i:${i}"><img src="${IMG}site/heroes.webp" alt="" width="1680" height="195" loading="lazy" decoding="async"></span>
      <div><b>${p(h.name)}</b>${h.starter ? `<span class="tag">${t('ฮีโร่เริ่มต้น', 'Starter')}</span>` : ''}</div>
      ${lineChip(h.line)}
      <small>${t('เลือด', 'HP')} ${h.hp >= 0 ? '+' : ''}${h.hp}% · ${t('ท่าไม้ตาย', 'Ultimate')}: ${p(h.ult)}</small>
      <p>${p(h.style)}</p>
    </li>`,
    )
    .join('')}</ul>
  <p class="note">${t('เลือด +% คือเทียบกับเลือดพื้นฐานของการสู้ ฮีโร่ที่ตีแรงหรือหลบเก่งเลือดน้อยกว่า', 'HP +% is against the fight\'s base HP. Heroes that hit hard or dodge well have less.')}</p>
  ${h2('own', t('มีแล้ว ทดลองเล่น ยังไม่มี', 'Owned, trial, not yet'))}
  ${facts([
    [t('ฮีโร่เริ่มต้น', 'Starters'), t(`${W.own.starters} ตัว มีตั้งแต่แรก`, `${W.own.starters}, yours from the start`)],
    [t('ทดลองเล่น', 'Trial'), t(`${W.own.rotation} ตัวต่อวัน เล่นได้ในสนามประลองเท่านั้น`, `${W.own.rotation} a day, Arena only`)],
    [t('ปลดฮีโร่', 'Adopt'), t(`ที่หอฮีโร่ · ผงดาว ${W.own.adopt.map(n).join(' → ')} + คริสตัล ${W.own.adoptCrystal}`, `in the Hero Hall · stardust ${W.own.adopt.map(n).join(' → ')} + ${W.own.adoptCrystal} crystal`)],
  ])}
  ${why(t('ฮีโร่', 'heroes'), [
    t('ราคาปลดขึ้นตามจำนวนที่ปลดไปแล้ว ไม่ได้ขึ้นกับว่าเป็นตัวไหน จึงไม่มีตัวที่ "ต้องปลดก่อน"', 'The adopt price rises with how many you adopted, not with which hero, so no hero is a "must buy first".'),
    t('ฮีโร่ทดลองเล่นให้ลองทุกสายในสนามประลองได้ฟรี แต่เมือง หอเวท และตรา ใช้ได้กับฮีโร่ที่มีแล้วเท่านั้น', 'Trial heroes let you try every line in the Arena for free; the town, the Tower and Seals take owned heroes only.'),
    t('เลือดกับความแรงแลกกัน: ตัวตีแรงเลือดน้อย ตัวถึกเลือดมาก การจูนดูจากอัตราชนะ 10 ครั้งของบอทให้อยู่ในช่วงเดียวกัน', 'HP trades against power: hard hitters get less, tanks more. Tuning aims to keep every hero\'s bot clear rate in the same band.'),
  ])}`;
}

function skills() {
  const S = W.skills;
  return `
  ${status('on')}
  ${facts([
    [t('skill ทั้งหมด', 'Skills'), t(`${S.total} · สายละ ${S.perLine[0].n} (รวมสกิลประจำตัวฮีโร่ 1) · ทั่วไป ${S.general}`, `${S.total} · ${S.perLine[0].n} per line (one is a hero's own) · ${S.general} general`)],
    [t('แบบทั้งหมด', 'Versions'), t(`${S.versions} (Lv1 1 แบบ · Lv2 2 ทาง · Lv3 4 ทาง)`, `${S.versions} (Lv1 one · Lv2 two paths · Lv3 four)`)],
    [t('ความหายาก', 'Rarity'), t(`เฉพาะทาง Lv3: epic ${S.epic} · rare ${S.rare} · ที่เหลือ common`, `Lv3 branches only: ${S.epic} epic · ${S.rare} rare · the rest common`)],
  ])}
  ${h2('lines', t('สาย', 'Lines'))}
  <p class="lines">${W.lines.map((l) => lineChip(l.id)).join('')}</p>
  ${h2('roles', t('บทบาทในสาย', 'Roles in a line'))}
  ${table(
    [t('บทบาท', 'Role'), t('ทำอะไร', 'What it does')],
    [
      [t('แกน', 'Core'), t('ใส่ธาตุของสาย (เช่น ติดไฟ พิษ หลบ)', 'Adds the line\'s element (burn, poison, dodge…)')],
      [t('จบ', 'Payoff'), t('เอาธาตุที่สะสมมาแปลงเป็นดาเมจหรือผล', 'Cashes the element in for damage or effect')],
      [t('แก้ทาง', 'Tech'), t('ตอบสายที่เราแพ้ทาง', 'Answers the lines you lose to')],
    ],
  )}
  ${why('skill', [
    t('ความหายากเป็นป้าย ไม่ใช่กติกา: epic คือทางที่เปลี่ยนวิธีเล่นของ skill ไม่ใช่แค่ตัวเลขใหญ่ขึ้น', 'Rarity is a label, not a rule: an epic branch changes how the skill plays, not just its numbers.'),
    t('2 ทางที่ Lv2 ให้ skill เดียวกันพาไปได้ 2 แบบ เลือกตาม build ที่กำลังสร้าง', 'Two paths at Lv2 let one skill lead two ways; pick the one your build needs.'),
    t('สกิลประจำตัวขายเฉพาะในร้านของฮีโร่ตัวนั้น ทำให้แต่ละตัวมีทางเล่นของตัวเอง', 'A hero\'s unique skill is only in that hero\'s shop, so each hero has its own way to play.'),
  ])}`;
}

function seals() {
  const S = W.seal;
  return `
  ${status('on')}
  ${h2('get', t('ได้มายังไง', 'How you get them'))}
  ${facts([
    [t('ได้เมื่อ', 'From'), t(`รอบที่ชนะ ${R.sealD}+ ได้ตราของสายฮีโร่ (C เมื่อชนะ ${R.sealC}+ และแรงค์สาย ${R.lineRankC})`, `a run with ${R.sealD}+ wins gives its hero's line Seal (C at ${R.sealC}+ wins and line rank ${R.lineRankC})`)],
    [t('เข้าคลัง', 'Stash'), t(`เข้าเองทันที ฟรี ไม่จำกัด จนคลังเต็ม ${S.stash}`, `goes in by itself, free and unlimited, until the stash holds ${S.stash}`)],
    [t('ค่า', 'Roll'), t('1–10 สุ่มเท่ากัน · ค่า 7 คือค่ามาตรฐาน (ผลตามตารางด้านล่าง)', '1–10, each as likely · roll 7 is the reference (the table below)')],
    [t('ความแรง', 'Strength'), t(`ค่า ÷ 7 · ตรา D แรง ${S.dShare}% ของ C`, `roll ÷ 7 · a D Seal works at ${S.dShare}% of a C`)],
    [t('ใช้ได้', 'Uses'), t(`D ${S.uses.D} · C ${S.uses.C} ครั้ง`, `D ${S.uses.D} · C ${S.uses.C}`)],
    [t('ใส่ได้', 'Slots'), t(`ฮีโร่ละ ${S.perHero}`, `${S.perHero} per hero`)],
  ])}
  ${h2('fx', t('ตราแต่ละสายทำอะไร (C ค่า 7)', 'What each line\'s Seal does (C, roll 7)'))}
  ${table(
    [t('สาย', 'Line'), t('ทำงานเมื่อ', 'When'), 'C7', 'D7'],
    W.seals.map((s) => [lineChip(s.line), p(s.when), p(s.fx), p(s.fxD)]),
  )}
  <p class="note">${t(`ตราที่กลายพันธุ์ แรง ×${S.mutation} ในชั้นของมัน (ต้น F1–10 หรือ ปลาย F11+) · ในเมือง ฮีโร่ที่ใส่ตราทำงานล่วงเวลา +${S.overtimeC7} ชม. ต่อวัน (C7)`, `A mutated Seal works ×${S.mutation} on its floors (early F1–10 or late F11+) · in the town a hero wearing a Seal adds ${S.overtimeC7} h of output a day (C7)`)}</p>
  ${h2('more', t('รวม Crack และขาย', 'Merge, Crack and trade'))}
  ${table(
    ['', t('กติกา', 'Rule')],
    [
      [t('รวม', 'Merge'), t(`ตราสายเดียวกัน ${S.merge.n} อัน → 1 อันที่เกรดและค่าดีที่สุด +1 (ไม่เกิน ${S.merge.max}) · คริสตัล ${S.merge.crystal}`, `${S.merge.n} Seals of one line → 1 with the best grade and roll +1 (max ${S.merge.max}) · ${S.merge.crystal} crystal`)],
      ['Crack', t(`ตรา C ค่า ${S.crackMin}+ ลองขึ้นค่า +1 · โอกาส ${Object.entries(S.crack).map(([r, o]) => `${r}→${+r + 1}: ${Math.round(o * 100)}%`).join(' · ')} · หินจันทร์ ${S.crackMoon} (พลาดแล้วเป็น 2 เท่า สูงสุด ×${2 ** S.crackFailMax}) · ค่า 10 = Bright`, `C Seals of roll ${S.crackMin}+ try roll +1 · odds ${Object.entries(S.crack).map(([r, o]) => `${r}→${+r + 1}: ${Math.round(o * 100)}%`).join(' · ')} · ${S.crackMoon} Moonstone (doubles after a miss, up to ×${2 ** S.crackFailMax}) · roll 10 = Bright`)],
      [t('ขาย', 'Trade'), t('ตรา C ค่า 7+ หรือกลายพันธุ์หรือ Crack แล้ว และไม่เคยใส่ · ผ่านตลาดจันทร์ (ยังทดสอบ)', 'C Seals of roll 7+, mutated or Cracked, never worn · on the Moon Market (in testing)')],
    ],
  )}
  ${why(t('ตรา', 'Seals'), [
    t('ตราไม่เข้าสนามประลอง (สนามเท่ากัน) แต่ทำให้ทีมในหอเวทแข็งขึ้น เป็นรางวัลที่จับต้องได้ของการชนะในสนาม', 'Seals never enter the Arena (it stays equal); they make the Tower team stronger, a reward you can feel for winning in the Arena.'),
    t('ค่า 7 เป็นจุดอ้างอิง: ค่า 10 แรงกว่า ~43% ค่า 1 เหลือ ~14% ทุกค่าเท่ากันจึงไม่มี "ตราขยะ" ทุกอันใช้ได้ หรือเอาไปรวม', 'Roll 7 is the reference: roll 10 is ~43% stronger, roll 1 ~14% of it. All rolls are equally likely and every Seal is usable or mergeable: no junk.'),
    t('D แรง 60% ของ C: ผู้เล่นใหม่ได้ D ก่อน พอเล่นสายเดิมจนแรงค์สายถึง 30 ก็ได้ C ให้รู้สึกว่าเก่งขึ้นในสายนั้น', 'D works at 60% of C: new players get D first; playing a line up to rank 30 unlocks C, so mastering a line feels real.'),
    t('รับตราเองฟรีไม่จำกัด เพราะการกดรับและจ่ายผงดาวทำให้ผู้เล่นงง (ตัดสินใจ 2026-12-03)', 'Seals come in by themselves, free and unlimited, because claiming and paying stardust confused players (decided 2026-12-03).'),
  ])}`;
}

function tower() {
  const T = W.tower;
  const growth = T.growth.map((g) => `F${g.n} ×${g.hp} / ×${g.atk}`).join(' · ');
  const mobs = T.monsters.filter((m) => m.kind === 'normal');
  const bosses = T.monsters.filter((m) => m.kind !== 'normal').sort((a, b) => a.floors[0] - b.floors[0]);
  const lines = (ls: string[]) => ls.map(lineChip).join(' ');
  const rule = (id: string) => T.rules.find((r) => r.id === id)!;
  const ruleRow = (id: string) => {
    const r = rule(id);
    return [p(r.name), r.does.map(p).join('<br>')];
  };
  return `
  ${status('on', t('Kit ใช้อยู่ตอนนี้ อุปกรณ์หอเวท (หน้าถัดไป) จะมาแทนเมื่อเปิด', 'Kit is used today; Tower equipment (next page) replaces it when it opens'))}
  ${facts([
    [t('ชั้น', 'Floors'), t(`${T.floors} · โซนละ ${T.zone} ชั้น · บอสทุกชั้นที่ ${T.zone}`, `${T.floors} · ${T.zone}-floor zones · a boss every ${nth(T.zone)} floor`)],
    [t('ทีม', 'Team'), t('3 ตัว จากฮีโร่ที่มีแล้วและมี build ในสมุดฮีโร่', '3 owned heroes with a Hero Book build')],
    [t('มอนสเตอร์โตต่อชั้น', 'Monster growth'), t(`เลือด / พลังโจมตี เทียบกับ F1: ${growth}`, `HP / attack against F1: ${growth}`) + '<br>' + t('5 ชั้นแรกเป็นมิตร ยิ่งสูงยิ่งโตเร็ว F20 คือกำแพงของทีมที่เก่งที่สุด', 'the first 5 floors are friendly; higher up they grow faster, and F20 is a wall for the strongest teams') + '<br>' + t(`เกมออนเชนยังใช้แบบเดิมไปก่อน: เลือด +${T.chainStep.hp}% · พลังโจมตี +${T.chainStep.atk}% ต่อชั้น`, `the on-chain game keeps the old scale for now: HP +${T.chainStep.hp}% · attack +${T.chainStep.atk}% a floor`)],
    [t('ตัวปรับรายวัน', 'Daily modifiers'), t(`F11–20 ชั้นละ 1: ${T.mods.map(p).join(', ')}`, `F11–20 get one each: ${T.mods.map(p).join(', ')}`)],
    [t('หินจันทร์', 'Moonstone'), t(`จากการปีนนับผลถึง F20 · สูงสุด ${T.moonWeek} ต่อสัปดาห์`, `from counted climbs reaching F20 · at most ${T.moonWeek} a week`)],
  ])}
  ${h2('rules', t('กติกาการสู้', 'Fight rules'))}
  ${table([t('กติกา', 'Rule'), t('ทำงานยังไง', 'How it works')], ['stagger', 'weak', 'front', 'middle', 'back', 'carry', 'fatigue', 'share'].map(ruleRow))}
  ${h2('monsters', t('มอนสเตอร์', 'Monsters'))}
  ${table(
    [t('ชื่อ', 'Name'), t('ชั้น', 'Floors'), t('แพ้ทาง', 'Weak to'), t('ต้าน', 'Resists')],
    [...bosses.map((m) => [`<b>${p(m.name)}</b> <span class="tag">${t('บอส', 'Boss')}</span>`, `F${m.floors[0]}`, lines(m.weak), lines(m.resist)]), ...mobs.map((m) => [p(m.name), `F${m.floors[0]}–${m.floors[1]}`, lines(m.weak), lines(m.resist)])],
  )}
  <p class="note">${t('มอนสเตอร์ธรรมดาแต่ละตัวมี 4 สี/ชื่อ ท่าและค่าเหมือนกัน', 'Each normal monster comes in 4 looks; moves and numbers are the same.')}</p>
  ${h2('supplies', t('ของใช้และ Kit', 'Supplies and Kit'))}
  ${table(
    [t('ของ', 'Item'), t('ทำอะไร', 'What it does'), t('ทำจาก', 'Made from')],
    [
      [t('ข้าวปั้น', 'Ration'), p(T.supplies.ration), costText(T.craft.ration)],
      [t('หัวใจสำรอง', 'Spare Heart'), p(T.supplies.heart), costText(T.craft.spareHeart)],
      ['Kit T1', t(`เลือดและพลังโจมตี +${T.kit.t1}% · ใช้ได้ ${T.kit.uses} (ปีนละ 2)`, `HP and attack +${T.kit.t1}% · ${T.kit.uses} uses (2 a climb)`), costText(T.craft.kit1)],
      ['Kit T2', t(`+${T.kit.t2}%`, `+${T.kit.t2}%`), costText(T.craft.kit2)],
      ['Kit T3', t(`+${T.kit.t2}% และอีก +${T.kit.on}% ถ้าสายตรง (+${T.kit.off}% ถ้าไม่ตรง)`, `+${T.kit.t2}% plus +${T.kit.on}% on its line (+${T.kit.off}% off it)`), t('ยังไม่มีทางได้', 'not obtainable yet')],
    ],
  )}
  <p class="note">${t(`ทำได้วันละ ${T.craftsPerDay} ครั้ง · ของใช้เก็บได้ชนิดละ ${T.supplyMax}`, `${T.craftsPerDay} crafts a day · up to ${T.supplyMax} of each supply`)}</p>
  ${h2('boards', t('กระดาน', 'Boards'))}
  ${table([t('กระดาน', 'Board'), t('คิดยังไง', 'How it scores')], ['pure', 'fair', 'full'].map(ruleRow))}
  ${why(t('หอเวท', 'the Tower'), [
    t('จุดอ่อน/ต้านไม่เปลี่ยนดาเมจ เปลี่ยนแค่ความเร็วเติมแถบเสียหลัก จึงไม่มีทีมที่ "ตีไม่เข้า" แต่ทีมที่จัดตรงทางจะได้ตราทำงานบ่อยกว่า', 'Weak and resist lines change only how fast the stagger bar fills, never damage, so no team is shut out, but a team built for the floor fires its Seals more often.'),
    t('ตัวปรับรายวันในโซนเดียวกันไม่ซ้ำกัน และไม่ลงโทษแบบเดียวกันสองครั้ง ทีมแบบไหนก็มีวันที่ดี', 'Within a zone the daily modifiers all differ and never punish the same kind of team twice: every team has good days.'),
    t('กระดาน Fair (หลัก) จำกัดโบนัส จึงแข่งกันที่การจัดทีมและตรา ไม่ใช่ใครมีของมากกว่า Full มีไว้ให้คนที่อยากเห็นทีมเต็มพลัง', 'The main Fair board caps the bonus, so it compares team building and Seals, not who owns more. Full is there for teams at full power.'),
  ])}`;
}

function gear() {
  const G = W.gear;
  const tiers = [1, 2, 3] as const;
  const slot = (s: string) => p(G.slotName.find((x) => x.slot === s)!.name);
  const drops = Object.entries(G.bossDrops).map(([f, d]) => [
    `F${f}`,
    d.slot ? slot(d.slot) : t('เลือกเอง', 'you pick'),
    `T${d.tiers[0]} ${Math.round((1 - d.high) * 100)}% · T${d.tiers[1]} ${Math.round(d.high * 100)}%`,
    t(`ครั้งที่ ${d.sure} ได้ T${d.sureTier} แน่นอน`, `T${d.sureTier} sure on the ${nth(d.sure)} clear`),
  ]);
  return `
  ${status('switch', t('ตอนนี้หอเวทยังใช้ Kit', 'the Tower uses Kit today'))}
  ${h2('slots', t('3 ช่องต่อฮีโร่ และ 3 ขั้น', '3 slots per hero, 3 tiers'))}
  ${table(
    [t('ขั้น', 'Tier'), `${slot('weapon')} (${t('พลังโจมตี', 'attack')})`, `${slot('armour')} (${t('เลือด', 'HP')})`, `${slot('charm')}: ${t('แถบเสียหลัก', 'stagger bar')}`, `${slot('charm')}: ${t('ข้าวปั้น', 'Rations')}`],
    tiers.map((tr, i) => [`T${tr}`, `+${G.base[i]}%`, `+${G.base[i]}%`, `+${G.bar[i]}%`, `+${G.ration[i]}%`]),
    'tiers',
  )}
  ${h2('specials', t('ค่าพิเศษ', 'Specials'))}
  <p>${t(`อาวุธและเกราะมีค่าพิเศษ 1 อย่าง สุ่มได้ ${G.steps} ระดับ ระดับดีกว่าหายากกว่า: ${G.odds.join(' / ')}%`, `Weapons and armour carry one special in ${G.steps} steps; a better step is rarer: ${G.odds.join(' / ')}%`)}</p>
  ${table(
    [t('ค่าพิเศษ', 'Special'), t('ช่อง', 'Slot'), 'T1', 'T2', 'T3'],
    G.specials.map((s) => [p(s.name), slot(s.slot), ...s.range.map(([a, b]) => `${a}–${b}%`)]),
  )}
  ${h2('drops', t('ได้มาจากไหน', 'Where pieces come from'))}
  ${table([t('บอส', 'Boss'), t('ช่อง', 'Slot'), t('ขั้น', 'Tier'), t('การันตี', 'Sure')], drops)}
  <p class="note">${t(`ชนะบอสในการปีนนับผลดรอป ${Math.round(G.drop * 100)}% · ผ่าน F${G.gift} ครั้งแรกได้ T1 1 ชิ้น · ไม่มีขายในร้าน ไม่มีคราฟต์`, `A boss beaten in a counted climb drops ${Math.round(G.drop * 100)}% of the time · the first F${G.gift} clear gives one T1 · never sold, never crafted`)}</p>
  ${h2('keep', t('ดูแลและพัฒนา', 'Care and growth'))}
  ${table(
    ['', t('กติกา', 'Rule')],
    [
      [t('ความทน', 'Wear'), t(`${G.runs} การปีนแล้วพัง (ยังใส่อยู่แต่ไม่มีผล) · ซ่อม ${tiers.map((x) => `T${x} ${G.repair[x]}`).join(' / ')} แร่`, `${G.runs} climbs, then it breaks (still worn, no effect) · repair ${tiers.map((x) => `T${x} ${G.repair[x]}`).join(' / ')} ore`)],
      [t('ตีบวก', 'Upgrade'), t(`T1→T2 ${G.upgrade[1].odds * 100}% (ครั้งที่ ${G.upgrade[1].sure} แน่นอน, แร่ ${G.upgrade[1].ore}) · T2→T3 ${G.upgrade[2].odds * 100}% (ครั้งที่ ${G.upgrade[2].sure}, แร่ ${G.upgrade[2].ore}) · ใช้วัตถุดิบ 1 ต่อครั้ง · ชิ้นหลักไม่หาย · T3 สัปดาห์ละ ${G.t3Week}`, `T1→T2 ${G.upgrade[1].odds * 100}% (sure on try ${G.upgrade[1].sure}, ${G.upgrade[1].ore} ore) · T2→T3 ${G.upgrade[2].odds * 100}% (try ${G.upgrade[2].sure}, ${G.upgrade[2].ore} ore) · 1 part a try · the piece is never lost · ${G.t3Week} T3 a week`)],
      [t('สุ่มค่าพิเศษ', 'Reroll'), t(`${tiers.map((x) => `T${x} ${G.reroll[x]}`).join(' / ')} แร่ · เลือกเก็บของเดิมได้ · ครั้งที่ ${G.rerollSure} ได้ระดับสูงสุดแน่นอน`, `${tiers.map((x) => `T${x} ${G.reroll[x]}`).join(' / ')} ore · keep the old one if you like · the best step is sure on the ${nth(G.rerollSure)}`)],
      [t('แยกชิ้น', 'Take apart'), t(`ได้วัตถุดิบ ${tiers.map((x) => `T${x} ${G.scrap[x]}`).join(' / ')}`, `gives parts ${tiers.map((x) => `T${x} ${G.scrap[x]}`).join(' / ')}`)],
      [t('กระเป๋า', 'Bag'), t(`${G.bag} ชิ้น (ที่ใส่อยู่ไม่นับ)`, `${G.bag} pieces (worn ones don't count)`)],
      [t('โคมนำทาง', 'Guiding lantern'), t(`เศษแสง ${G.light.shards} + แกนแสง ${G.light.core} + ไม้ ${G.light.wood} + แร่ ${G.light.ore} → มอนสเตอร์ในโซนอ่อนลง ${G.light.step}% (สูงสุด ${G.light.max} ขั้น) · ไม่นับบนกระดาน`, `${G.light.shards} light shards + ${G.light.core} core + ${G.light.wood} wood + ${G.light.ore} ore → the zone's monsters ${G.light.step}% weaker (max ${G.light.max}) · never on a board`)],
      [t('ซื้อขาย', 'Trade'), t('T2+ ที่ไม่เคยใส่หรือตีบวก ระหว่างผู้เล่นเท่านั้น', 'T2+ never worn or upgraded, between players only')],
    ],
  )}
  ${why(t('ขั้นและค่าพลัง', 'tiers and stats'), [
    t(`<b>ขั้นละประมาณ +12–14%</b> (T1 +${G.base[0]}%, T2 +${G.base[1]}%, T3 +${G.base[2]}%) ขั้นใหม่รู้สึกได้ แต่ไม่กระโดดจนของเก่าไร้ค่า`, `<b>About +12–14% a tier</b> (T1 +${G.base[0]}%, T2 +${G.base[1]}%, T3 +${G.base[2]}%): a new tier is felt, but never so big that older pieces become worthless.`),
    t(`<b>กระดานหลัก (Fair) นับแค่ค่าพื้นฐานถึง T${G.fairTier} ไม่นับค่าพิเศษ</b> จากการจำลอง ทีม T3 บน Fair เท่ากับทีม T2 คนที่ดรอปน้อยกว่าจึงยังแข่งได้`, `<b>The main (Fair) board counts base values up to T${G.fairTier} and no specials.</b> In simulations a T3 team on Fair equals a T2 team, so players with fewer drops can still compete.`),
    t('<b>ค่าพิเศษ 5 แบบตั้งให้มีค่าพอๆ กัน</b> ขนาดแต่ละแบบปรับจากโมเดลที่ฟิตกับทีมบอท 600 ทีม จึงเลือกตามสไตล์ทีม ไม่ใช่มีตัวเดียวที่ดีสุด', '<b>The five specials are sized to be worth about the same</b>, from a model fitted on 600 bot teams, so you pick by team style; there is no single best.'),
    t('<b>ระดับดียิ่งหายาก แต่มีการันตี</b> ตีบวกครั้งที่ 5 / 20 สุ่มค่าพิเศษครั้งที่ 30 ดรอปบอสครั้งที่ 10 (F20 ครั้งที่ 3) โชคร้ายแค่ไหนก็ไปถึง', '<b>Better is rarer, with a ceiling:</b> upgrade sure on try 5 / 20, reroll on 30, boss drops on the 10th clear (F20 the 3rd). Bad luck still gets there.'),
    t('<b>ได้จากดรอปเท่านั้น เกมไม่ขาย</b> ของซื้อขายได้แค่ระหว่างผู้เล่น และชิ้นที่ใส่หรือตีบวกแล้วผูกกับบัญชี', '<b>From drops only; the game never sells them.</b> Trading is between players, and a piece worn or upgraded is bound to the account.'),
    t('<b>พังหลัง 10 การปีน</b> ทำให้แร่จากเมืองยังมีค่าเสมอ (ซ่อม ตีบวก สุ่ม) เมืองกับหอเวทจึงผูกกัน', '<b>Breaking after 10 climbs</b> keeps the town\'s ore useful (repair, upgrade, reroll), tying the town to the Tower.'),
  ])}
  <p class="note">${t('การจำลองด้วยบอท 600 ทีม (ไม่ใช่ผู้เล่นจริง): ผ่าน F20 ไม่มีอุปกรณ์ 40% · T2 84% · T3 96–99% · จะวัดใหม่หลังเพลย์เทสต์', 'Bot simulation, 600 teams (not players): F20 cleared with no equipment 40% · T2 84% · T3 96–99% · to be measured again after the playtest')}</p>`;
}

function town() {
  const T = W.town;
  const bName = (id: string) => ({ lumber: t('ลานตัดไม้', 'Lumber yard'), mine: t('เหมือง', 'Mine'), shrine: t('ศาลเจ้า', 'Shrine') })[id] ?? id;
  const rate = (r: string) => {
    const v = T.rate[r as keyof typeof T.rate];
    return v >= 1 ? t(`${v}/ชม.`, `${v}/h`) : t(`1 ทุก ${Math.round(1 / v)} ชม.`, `1 every ${Math.round(1 / v)} h`);
  };
  return `
  ${status('on')}
  ${h2('jobs', t('งานในเมือง', 'Town jobs'))}
  ${table(
    [t('ที่', 'Place'), t('ได้', 'Gives'), t('ต่อฮีโร่', 'Per hero'), t(`สายที่ถนัด (+${T.affinity}%)`, `Suited lines (+${T.affinity}%)`)],
    T.buildings.map((b) => [bName(b.id), `${icon(`res-${b.res}.webp`)} ${resWord(b.res)}`, rate(b.res), b.lines.map(lineChip).join(' ')]),
  )}
  ${h2('levels', t('เลเวลสิ่งก่อสร้าง', 'Landmark levels'))}
  ${table(
    [t('เลเวล', 'Level'), t('ช่องฮีโร่', 'Hero slots'), t('เก็บได้', 'Storage'), t('ค่าอัปเกรดไปเลเวลนี้', 'Cost to reach it')],
    T.slots.map((s, i) => [`Lv${i + 1}`, s, t(`${T.storage[i]} ชม.`, `${T.storage[i]} h`), i === 0 ? t(`ซ่อมซาก: ${costText(T.reach[0])}`, `repair the ruin: ${costText(T.reach[0])}`) : costText(T.reach[i])]),
  )}
  <p class="note">${t(`${T.capped.map(bName).join(', ')} สูงสุด Lv5 · ที่เหลือหลัง Lv5 เลเวลไม่จำกัด: ผลผลิต +${T.levelStep}% ต่อเลเวล และเท่าตัวทุก 10 เลเวล · เมืองให้ไม้ ${T.start.wood} ตอนเริ่ม พอซ่อมซากแรก`, `${T.capped.map(bName).join(', ')} stops at Lv5 · the others go on past Lv5 without end: +${T.levelStep}% output each, doubled every 10 levels · the town starts you with ${T.start.wood} wood, enough for the first repair`)}</p>
  ${h2('tickets', t('ตั๋วแรงค์', 'Ranked tickets'))}
  ${facts([
    [t('ฟรี', 'Free'), t(`วันละ ${R.freeRuns} เก็บได้ ${R.freeBank}`, `${R.freeRuns} a day, banked up to ${R.freeBank}`)],
    [t('ทำเอง', 'Craft'), t(`${costText(R.ticketCost)} · วันละ ${R.ticketCap} · ถือได้ ${R.ticketHold}`, `${costText(R.ticketCost)} · ${R.ticketCap} a day · hold up to ${R.ticketHold}`)],
    [t('ได้คืน', 'Back'), t(`แรงค์ชนะ ${R.refund}+ · ทั่วไปชนะ ${R.casualTicket} ครั้งแรกของวัน`, `Ranked ${R.refund}+ wins · Casual ${R.casualTicket} wins, first of the day`)],
  ])}
  ${why(t('เมือง', 'the town'), [
    t(`ที่เก็บ Lv1 ${T.storage[0]} ชม. พอสำหรับคนที่เข้าเกมวันละ 2 ครั้ง Lv5 ${T.storage[4]} ชม. เข้าวันละครั้งก็ได้เต็ม`, `Lv1 storage of ${T.storage[0]} h covers a player who visits twice a day; Lv5's ${T.storage[4]} h makes one visit a day enough.`),
    t('Lv2 ราคาถูกตั้งใจ: กะแรกจ่ายได้ ให้รู้สึกว่าเมืองโตตั้งแต่วันแรก', 'Lv2 is cheap on purpose: the first shift pays for it, so the town grows on day one.'),
    t('ฮีโร่ที่สายตรงกับงานได้ +25% ทำให้การมีฮีโร่หลายสายมีค่าในเมืองด้วย ไม่ใช่แค่ในสนาม', 'A hero whose line suits the job gets +25%, so owning many lines pays in the town too, not only in the Arena.'),
    t('สนามแบบทั่วไปฟรีไม่จำกัด ตั๋วจึงจำกัดแค่แรงค์ (ที่มีรางวัลจริง)', 'Casual is free and unlimited; tickets only gate Ranked, where the real rewards are.'),
  ])}`;
}

function eggs() {
  const E = W.eggs;
  const kind = (k: string) => ({ '3': t('ไข่ชนะ 3', '3-win egg'), '10': t('ไข่ชนะ 10', '10-win egg'), tower: t('ไข่หอเวท', 'Tower egg'), boss: t('ไข่บอส', 'Boss egg') })[k] ?? k;
  const from = (k: string) => ({ '3': t('แรงค์ชนะ 3', 'Ranked, 3 wins'), '10': t('ชนะ 10 (แรงค์ หรือทั่วไปครั้งแรกของวัน)', '10 wins (Ranked, or Casual first of the day)'), tower: t('มอนสเตอร์ในการปีนนับผล', 'monsters in counted climbs'), boss: t('บอส F5/10/15/20', 'bosses F5/10/15/20') })[k] ?? k;
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  const hatchTime = (m: number) => (m < 60 ? t(`${m} นาที`, `${m} min`) : t(`${m / 60} ชม.`, `${m / 60} h`));
  return `
  ${status('on')}
  ${table(
    [t('ไข่', 'Egg'), t('ได้จาก', 'From'), t('ฟัก', 'Hatch'), 'Common', 'Rare', 'Epic', 'Legendary'],
    E.kinds.map((k) => {
      const tb = E.table[k as keyof typeof E.table];
      return [`${icon('egg.webp')} ${kind(k)}`, from(k), hatchTime(E.mins[k as keyof typeof E.mins]), pc(tb.common), pc(tb.rare), pc(tb.epic), pc(tb.legendary)];
    }),
  )}
  ${facts([
    [t('เครื่องฟัก', 'Hatchers'), E.machines.map((c, i) => `${i + 1}: ${costText(c)}`).join(' · ')],
    [t('กระเป๋าไข่', 'Egg bag'), t(`${E.nest} ใบ (ดรอปตอนเต็มหาย)`, `${E.nest} (drops into a full bag are lost)`)],
    [t('การันตี', 'Pity'), t(`Epic ขึ้นไปภายใน ${E.pityEpic} ใบ · Legendary ภายใน ${E.pityLegend}`, `Epic+ by the ${nth(E.pityEpic)} egg · Legendary by the ${nth(E.pityLegend)}`)],
    [t('ได้ซ้ำ', 'Duplicate'), t(`ได้ผงดาว ${Object.values(E.dupe).join(' / ')}`, `pays ${Object.values(E.dupe).join(' / ')} stardust`)],
    [t('แต่งตัว', 'Dressing'), t(`เปลี่ยนชิ้นละ ${E.wear.part} · เปลี่ยนสี ${E.wear.colour} ผงดาว`, `${E.wear.part} stardust a part · ${E.wear.colour} a colour`)],
    [t('ไข่จากหอเวท', 'Tower eggs'), t(`โอกาสโตตามชั้น ไม่เกิน ${E.towerMax}%`, `chance grows with the floor, max ${E.towerMax}%`)],
  ])}
  ${why(t('ไข่และชุด', 'eggs and looks'), [
    t('ชุดเป็นของสวยอย่างเดียว ไม่มีพลัง และไม่เข้า build จึงสุ่มได้โดยไม่กระทบความแฟร์', 'Looks are looks only: no power, never in a build, so they can be random without touching fairness.'),
    t('ไข่ฟักตามเวลาจริง ให้เหตุผลกลับมาเกม แต่มีการันตีให้ไม่ต้องลุ้นไม่รู้จบ', 'Eggs hatch in real time, a reason to come back, with pity so the luck never runs forever.'),
    t('ได้ซ้ำแปลงเป็นผงดาว ไม่มีไข่ที่เสียเปล่า', 'Duplicates turn into stardust: no egg is wasted.'),
  ])}`;
}

function rank() {
  const K = W.rank;
  return `
  ${status('season')}
  ${h2('points', t('แต้มจันทร์จากรอบแรงค์', 'Moon points from Ranked runs'))}
  ${table([t('ชนะ', 'Wins'), t('แต้ม', 'Points')], K.table.map((r) => [r.min === r.max ? r.min : `${r.min}–${r.max}`, r.pts > 0 ? `+${r.pts}` : r.pts]))}
  <p class="note">${t(`ต้นซีซั่นแต้มบวก ×${K.boostStart} แล้วค่อยๆ ลดเหลือ ×1 ใน ${K.boostDays} วัน (แต้มลบไม่คูณ)`, `At the season start positive points are ×${K.boostStart}, sliding to ×1 over ${K.boostDays} days (losses never boosted)`)}</p>
  ${h2('tiers', t('ขั้น', 'Tiers'))}
  ${table(
    [t('ขั้น', 'Tier'), t('เริ่มที่', 'From'), t('ขั้นย่อย', 'Steps')],
    K.tiers.map((tr) => [`<span class="dot" style="--c:${tr.color}"></span>${p(tr.name)}`, tr.id === 'king' ? t(`${n(tr.at)} และอยู่ท็อป ${K.kingTop}`, `${n(tr.at)} and in the top ${K.kingTop}`) : n(tr.at), tr.steps > 1 ? t(`I–III ขั้นละ ${K.step}`, `I–III, ${K.step} each`) : '–']),
  )}
  ${why(t('แรงค์', 'rank'), [
    t('แพ้เร็ว (ชนะ 0–2) เสียแต้ม ชนะ 3–4 เสมอตัว จึงต้องเล่นให้ดีจริงถึงจะขึ้น ไม่ใช่แค่เล่นเยอะ', 'An early loss (0–2 wins) costs points and 3–4 wins break even, so you climb by playing well, not just playing a lot.'),
    t('ต้นซีซั่นคูณแต้มบวก ให้คนที่เริ่มช้าตามทันได้', 'The season-start boost lets late starters catch up.'),
  ])}`;
}

const PAGES: Page[] = [
  { id: 'start', icon: 'site/icon.webp', name: () => t('ภาพรวม', 'Overview'), blurb: () => t('เกมวนยังไง และหลักคิดของทั้งเกม', 'How the game loops, and the ideas behind it'), body: overview },
  { id: 'arena', icon: 'td-arena.webp', name: () => t('สนามประลอง', 'Arena'), blurb: () => t('หนึ่งรอบ โหมด และชนะเท่าไหร่ได้อะไร', 'A run, the modes, and what each win count pays'), body: arena },
  { id: 'heroes', icon: 'td-hall.webp', name: () => t('ฮีโร่', 'Heroes'), blurb: () => t('ฮีโร่ทั้งหมด สาย ค่าพลัง และการปลด', 'Every hero, line, stats and adopting'), body: heroes },
  { id: 'skills', icon: 'line/none.webp', name: () => t('สกิลและสาย', 'Skills and lines'), blurb: () => t('เลเวล ทาง ความหายาก และบทบาท', 'Levels, paths, rarity and roles'), body: skills },
  { id: 'seals', icon: 'items/seal.webp', name: () => t('ตรา', 'Seals'), blurb: () => t('ได้มายังไง ค่า เกรด และแต่ละสายทำอะไร', 'How you get them, rolls, grades and what each does'), body: seals },
  { id: 'tower', icon: 'items/kit2.webp', name: () => t('หอเวท', 'Tower'), blurb: () => t('ชั้น มอนสเตอร์ กติกา ของใช้ และกระดาน', 'Floors, monsters, rules, supplies and boards'), body: tower },
  { id: 'gear', icon: 'items/kit3.webp', name: () => t('อุปกรณ์หอเวท', 'Tower equipment'), blurb: () => t('ขั้น T1–T3 ค่าพิเศษ ดรอป และหลักคิดของค่าพลัง', 'Tiers T1–T3, specials, drops and the thinking behind the stats'), body: gear },
  { id: 'town', icon: 'res-wood.webp', name: () => t('เมือง', 'Town'), blurb: () => t('งาน เลเวล และตั๋ว', 'Jobs, levels and tickets'), body: town },
  { id: 'eggs', icon: 'egg.webp', name: () => t('ไข่และชุด', 'Eggs and looks'), blurb: () => t('ไข่ 4 แบบ โอกาส และการแต่งตัว', 'The 4 eggs, odds and dressing up'), body: eggs },
  { id: 'rank', icon: 'items/moonstone.webp', name: () => t('แรงค์', 'Rank'), blurb: () => t('แต้มจันทร์และขั้น', 'Moon points and tiers'), body: rank },
];

const pageById = (id: string) => PAGES.find((pg) => pg.id === id);
/** #gear or #gear/specials: a category, and a part of it to land on */
const hashParts = () => location.hash.replace(/^#/, '').split('/');
const pageOf = (): Page => pageById(hashParts()[0]) ?? PAGES[0];
const secOf = () => hashParts()[1] ?? '';

// ---------- search ----------
let query = '';
/** the words to mark on the page a search result opens */
let pendingMarks: string[] = [];
let index: { lang: Lang; docs: SearchDoc[] } | null = null;
const BLOCK = /^(P|LI|TD|TH|DT|DD|H3|DIV|TR|ASIDE|UL|OL|TABLE|SMALL|DL)$/;

/** every category's text, one entry per part (parsed off the page, so images do not load) */
function searchIndex(): SearchDoc[] {
  if (index?.lang === lang) return index.docs;
  const docs: SearchDoc[] = [];
  const parser = new DOMParser();
  for (const pg of PAGES) {
    let cur: SearchDoc = { page: pg.id, sec: '', title: pg.name(), text: `${pg.blurb()} ` };
    docs.push(cur);
    const walk = (node: Node) => {
      for (const c of Array.from(node.childNodes)) {
        if (c.nodeType === Node.TEXT_NODE) cur.text += c.nodeValue ?? '';
        else if (c.nodeType === Node.ELEMENT_NODE) {
          const el = c as Element;
          if (el.tagName === 'H2') {
            cur = { page: pg.id, sec: el.id, title: el.textContent ?? '', text: '' };
            docs.push(cur);
            continue;
          }
          const block = BLOCK.test(el.tagName);
          if (block) cur.text += ' ';
          walk(el);
          if (block) cur.text += el.tagName === 'TR' || el.tagName === 'LI' ? ' · ' : ' ';
        }
      }
    };
    walk(parser.parseFromString(pg.body(), 'text/html').body);
  }
  index = { lang, docs };
  return docs;
}

const marked = (ps: Piece[]) => ps.map((x) => (x.hit ? `<mark>${esc(x.text)}</mark>` : esc(x.text))).join('');
const hrefOf = (d: SearchDoc) => (d.sec ? `#${d.page}/${d.sec}` : `#${d.page}`);

function results(q: string) {
  const ws = terms(q);
  const hits = search(searchIndex(), q);
  const head = `<h1>${t('ค้นหา', 'Search')}</h1>`;
  if (!ws.length) return `${head}<p class="lead">${t('พิมพ์อย่างน้อย 2 ตัวอักษร', 'Type at least 2 letters.')}</p>`;
  if (!hits.length)
    return `${head}<p class="lead">${t(`ไม่พบ “${esc(q.trim())}”`, `Nothing found for “${esc(q.trim())}”`)}</p><p class="note">${t('ลองคำที่สั้นลง หรือเลือกหมวดจากรายการ', 'Try a shorter word, or pick a category from the list.')}</p>`;
  const many = hits.length >= 30;
  return `${head}<p class="lead">${t(`${many ? '30 ที่แรก' : `พบ ${hits.length} ที่`}สำหรับ “${esc(q.trim())}”`, `${many ? 'The first 30 places' : `${hits.length} place${hits.length > 1 ? 's' : ''}`} for “${esc(q.trim())}”`)}</p>
    <ol class="hits">${hits
      .map(({ doc }) => {
        const pg = pageById(doc.page)!;
        return `<li><a href="${hrefOf(doc)}"><span class="where"><img src="${IMG}${pg.icon}" alt="" width="24" height="24" loading="lazy">${esc(pg.name())}${doc.sec ? ` <span aria-hidden="true">›</span> ${marked(split(doc.title, ws))}` : ''}</span><span class="snip">${marked(snippet(doc.text, ws))}</span></a></li>`;
      })
      .join('')}</ol>`;
}

/** mark the found words on the opened page, then bring the first one in the chosen part into view */
function land(sec: string, ws: string[]) {
  const main = document.getElementById('main');
  if (!main) return;
  if (ws.length) {
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      const ps = split(node.data, ws);
      if (!ps.some((x) => x.hit)) continue;
      const frag = document.createDocumentFragment();
      for (const x of ps) {
        if (!x.hit) frag.append(x.text);
        else {
          const m = document.createElement('mark');
          m.textContent = x.text;
          frag.append(m);
        }
      }
      node.replaceWith(frag);
    }
  }
  const h = sec ? document.getElementById(sec) : null;
  const mark = Array.from(main.querySelectorAll('mark')).find((m) => !h || h.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (mark) mark.scrollIntoView({ block: 'center' });
  else if (h) h.scrollIntoView();
  else window.scrollTo(0, 0);
}

/** the sticky bars change height (the search drops to its own row on a phone): keep the side list and jumps clear of them */
function measure() {
  const top = document.querySelector<HTMLElement>('.top');
  const side = document.querySelector<HTMLElement>('.side');
  const h = top?.offsetHeight ?? 58;
  const narrow = matches('w-3xl');
  document.documentElement.style.setProperty('--toph', `${h}px`);
  document.documentElement.style.scrollPaddingTop = `${h + (narrow ? (side?.offsetHeight ?? 0) : 0) + 12}px`;
}

const pageMain = (pg: Page) => `
      <h1><img src="${IMG}${pg.icon}" alt="" width="44" height="44">${esc(pg.name())}</h1>
      <p class="lead">${esc(pg.blurb())}</p>
      ${pg.body()}
      <footer class="foot">${t(`ตัวเลขทุกตัวอ่านจากโค้ดของเกม เวอร์ชัน ${__APP_VERSION__} ตอนสร้างหน้านี้`, `Every number is read from the game's code, version ${__APP_VERSION__}, when this page is built.`)}</footer>`;

function showMain() {
  const main = document.getElementById('main')!;
  main.innerHTML = query.trim() ? results(query) : pageMain(pageOf());
}

/** open a result: the same address as now does not fire hashchange, so land by hand */
function openResult(href: string) {
  pendingMarks = terms(query);
  if (location.hash === href) {
    query = '';
    render();
    land(secOf(), pendingMarks);
    pendingMarks = [];
  } else location.hash = href;
}

function render() {
  setLangValue(lang);
  const pg = pageOf();
  setPageMeta(lang, '/wiki', `${pg.name()} · ${t('วิกิ Mochi Moon', 'Mochi Moon wiki')}`, t('ทุกระบบของ Mochi Moon แยกตามหมวด: สนามประลอง ฮีโร่ สกิล ตรา หอเวท อุปกรณ์ เมือง ไข่ และแรงค์ พร้อมตัวเลขจากเกมและเหตุผลเบื้องหลัง', 'Every system of Mochi Moon by category: the Arena, heroes, skills, Seals, the Tower, equipment, the town, eggs and rank, with the numbers from the game and the thinking behind them.'));
  const root = document.getElementById('wiki')!;
  root.innerHTML = `
  <header class="top">
    <a class="brand" href="/"><img src="${IMG}site/logo.webp" alt="Mochi Moon" width="560" height="153"></a>
    <b class="title">${t('วิกิ', 'Wiki')}</b>
    <form class="search" role="search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>
      <input type="search" id="q" value="${esc(query)}" placeholder="${t('ค้นหา เช่น ตรา, T3, คริสตัล', 'Search, e.g. Seal, T3, crystal')}" aria-label="${t('ค้นหาในวิกิ', 'Search the wiki')}" autocomplete="off" enterkeyhint="search">
    </form>
    <div class="lang" role="group" aria-label="Language">
      <button type="button" data-lang="th" aria-pressed="${lang === 'th'}">TH</button>
      <button type="button" data-lang="en" aria-pressed="${lang === 'en'}">EN</button>
    </div>
    <a class="btn" href="/play">${t('เล่นเลย', 'Play')}</a>
  </header>
  <div class="layout">
    <nav class="side" aria-label="${t('หมวด', 'Categories')}">
      ${PAGES.map((x) => `<a href="#${x.id}"${x === pg ? ' aria-current="page"' : ''}><img src="${IMG}${x.icon}" alt="" width="32" height="32" loading="lazy">${esc(x.name())}</a>`).join('')}
    </nav>
    <main id="main" aria-live="polite"></main>
  </div>`;
  showMain();
  root.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) =>
    b.addEventListener('click', () => {
      lang = b.dataset.lang === 'th' ? 'th' : 'en';
      followLangInUrl(lang);
      try {
        localStorage.setItem(LANG_KEY, lang);
      } catch {
        /* the choice just is not remembered */
      }
      render();
    }),
  );
  const input = root.querySelector<HTMLInputElement>('#q')!;
  input.addEventListener('input', () => {
    query = input.value;
    showMain();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = query = '';
      showMain();
    }
  });
  root.querySelector('form.search')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const first = search(searchIndex(), query)[0];
    if (first) openResult(hrefOf(first.doc));
  });
  root.querySelector('#main')!.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('.hits a');
    if (!a) return;
    e.preventDefault();
    openResult(a.getAttribute('href')!);
  });
  const side = root.querySelector<HTMLElement>('.side')!;
  const cur = side.querySelector<HTMLElement>('[aria-current]');
  if (cur && side.scrollWidth > side.clientWidth) side.scrollLeft = cur.offsetLeft - (side.clientWidth - cur.offsetWidth) / 2;
  measure();
}

window.addEventListener('hashchange', () => {
  const ws = pendingMarks;
  pendingMarks = [];
  query = '';
  render();
  land(secOf(), ws);
});
window.addEventListener('resize', measure);
// "/" jumps to the search, as on many reference sites
document.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || el.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  document.querySelector<HTMLInputElement>('#q')?.focus();
});
render();
if (secOf()) land(secOf(), []);
