// The playtest guide (/playtest): what a tester should try first, how to send feedback from inside the game, and the
// issues the team already knows about. A light page like the wiki: no game code runs here; the run numbers come from
// the code at build time (__SITE__, the landing page's facts). The team's side of a playtest is docs/ops/PLAYTEST.md.
// Keep "Known issues" current: add what a round turns up, remove what a release fixes.
import '../app/errors'; // first: script errors are reported from here on (admin → Errors)
import { esc } from '../ui/html';
import { followLangInUrl, setPageMeta, urlLang } from '../ui/pageMeta';
import type { SiteFacts } from '../landing/siteFacts';
import './playtest.css';

declare const __SITE__: SiteFacts;
declare const __APP_VERSION__: string;

type Lang = 'th' | 'en';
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
const S = __SITE__;

/** [Thai, English] list rows; <b> marks the thing to tap or look for */
const TRY: [string, string][] = [
  [
    '<b>ล็อกอินและขอ SOL ทดสอบ</b>: หลังไฟต์ทดลอง เลือกอีเมล Google หรือ Phantom ถ้าเกมบอกว่า SOL ไม่พอ คัดลอกที่อยู่ wallet เปิด <a href="https://faucet.solana.com/" target="_blank" rel="noopener">faucet.solana.com</a> เลือก Devnet แล้วขอตามจำนวนที่เกมบอก กลับมาที่แท็บเกม เกมตรวจยอดให้เอง ทำครั้งเดียว',
    '<b>Log in and get test SOL</b>: after the demo, pick email, Google or Phantom. If the game says you need SOL, copy your wallet address, open <a href="https://faucet.solana.com/" target="_blank" rel="noopener">faucet.solana.com</a>, choose Devnet and ask for the amount the game shows. Come back to the game tab: it checks by itself. You do this once.',
  ],
  ['<b>ดูเรื่องเปิด</b> (หรือกดข้าม) แล้วเล่น<b>บทสอนสั้นๆ</b>ให้จบ ใช้เวลาราว 2 นาที', '<b>Watch the opening story</b> (or skip it), then finish the <b>short guide</b>. About 2 minutes.'],
  [
    `<b>เล่น Arena 1 รอบ</b>: เลือกฮีโร่ 1 ใน ${S.choices} ตัว ซื้อสกิลทุกวัน แล้วกดสู้ ชนะ ${S.wins} ครั้งคือผ่าน พลังชีวิตของรอบมี ${S.hp}`,
    `<b>Play one Arena run</b>: pick 1 of ${S.choices} heroes, buy skills each day, then fight. ${S.wins} wins clears the run; a run has ${S.hp} HP.`,
  ],
  ['<b>ซ่อมสิ่งก่อสร้าง 1 แห่ง</b>ในเมือง แล้วส่งฮีโร่ไปทำงาน', '<b>Repair one ruin</b> in the town, then send your heroes to work.'],
  ['<b>กลับมาอีกครั้ง</b>ในวันถัดไป: เก็บของที่เมืองผลิตได้ แล้วลองฮีโร่ตัวอื่น', '<b>Come back</b> the next day: collect what the town made and try another hero.'],
  ['ลองทั้ง<b>มือถือ</b>และ<b>คอมพิวเตอร์</b>ถ้าทำได้ และสลับภาษา TH / EN ดู', 'Try both a <b>phone</b> and a <b>computer</b> if you can, and switch TH / EN.'],
];
const TELL: [string, string][] = [
  ['ตรงไหนที่<b>ไปต่อไม่ได้</b> หรือไม่รู้ว่าต้องกดอะไร', 'Where you got <b>stuck</b> or did not know what to tap.'],
  ['ข้อความหรือตัวเลขไหนที่<b>อ่านแล้วไม่เข้าใจ</b>', 'Any text or number you <b>did not understand</b>.'],
  ['แพ้เพราะอะไร รู้สึก<b>ยุติธรรม</b>ไหม', 'Why you lost, and whether it felt <b>fair</b>.'],
  ['อะไรที่ทำให้<b>อยากเล่นต่อ</b> และอะไรที่ทำให้อยากเลิก', 'What made you <b>want to keep playing</b>, and what made you want to stop.'],
  ['อะไรที่<b>ช้า กระตุก หรือเพี้ยน</b> บนเครื่องของคุณ (บอกรุ่นเครื่องได้จะดีมาก)', 'Anything <b>slow, jerky or broken</b> on your device (the model helps a lot).'],
];
const KNOWN: [string, string][] = [
  [
    '<b>ความคืบหน้าอยู่กับ wallet</b>: เปลี่ยนเครื่องหรือล้างข้อมูลเว็บแล้ว ล็อกอินด้วย wallet เดิมเพื่อเล่นต่อ ส่วนประวัติรอบในหน้าโปรไฟล์อยู่ในเบราว์เซอร์นี้เท่านั้น',
    '<b>Your progress is on your wallet</b>: on another device, or after clearing site data, log in with the same wallet. The run history on the profile page stays in this browser only.',
  ],
  ['<b>เป็นเกมต้นแบบ</b>: ตัวเลขสมดุลยังเปลี่ยนได้ และความคืบหน้าอาจถูกล้างระหว่างรอบทดสอบ', '<b>It is a prototype</b>: balance numbers still change, and progress may be reset between test rounds.'],
  ['<b>ไม่มีเงินจริง</b>ในรอบทดสอบ: ไม่ต้องจ่าย และไม่มีอะไรแลกเป็นเงินได้ ตลาดพระจันทร์ (ถ้าเปิด) ใช้เงินทดลอง', '<b>No real money</b> in the playtest: nothing to pay and nothing to cash out. The Moon Market, where it is open, uses play money.'],
  ['<b>เสียง</b>เริ่มหลังแตะหรือคลิกครั้งแรก (กฎของเบราว์เซอร์)', '<b>Sound</b> starts after your first tap or click (a browser rule).'],
  ['มือถือรุ่นเก่าอาจ<b>กระตุก</b>: เกมลดระดับกราฟิกเอง หรือเลือกเองได้ใน ตั้งค่า → กราฟิก', 'Older phones may <b>stutter</b>: the game lowers its graphics by itself, or pick a level in Settings → Graphics.'],
  [
    'หอคอยเวท (Magic Tower) ต้องมีฮีโร่ 3 ตัวที่มีบิลด์ในสมุดฮีโร่ (เล่น Arena ให้จบรอบแล้วเก็บบิลด์): ช่วงแรกจะยังปีนแบบนับผลไม่ได้',
    'The Magic Tower needs 3 heroes with a build in the Hero Book (finish Arena runs and keep their builds): in your first sessions its counted climbs stay closed.',
  ],
];

const list = (rows: [string, string][], tag: 'ol' | 'ul') => `<${tag}>${rows.map(([th, en]) => `<li>${t(th, en)}</li>`).join('')}</${tag}>`;
const path = (steps: string[]) => `<p class="path">${steps.map((s) => `<span>${s}</span>`).join('<i>→</i>')}</p>`;

function render() {
  setPageMeta(lang, '/playtest', t('คู่มือผู้ทดสอบ Mochi Moon', 'Mochi Moon playtest guide'), t('สำหรับผู้ทดสอบ Mochi Moon: ควรลองอะไรในรอบแรกๆ ส่งความเห็นจากในเกมยังไง และปัญหาที่เรารู้อยู่แล้ว', 'For playtesters of Mochi Moon: what to try in your first sessions, how to send feedback from inside the game, and the issues we already know about.'));
  document.getElementById('pt')!.innerHTML = `
  <header class="top">
    <a class="brand" href="/" aria-label="Mochi Moon"><img src="/assets/img/logo.webp" alt="Mochi Moon" width="110" height="38"></a>
    <span class="title">${t('คู่มือผู้ทดสอบ', 'Playtest guide')}</span>
    <div class="lang" role="group" aria-label="${t('ภาษา', 'Language')}">
      <button type="button" data-lang="th" aria-pressed="${lang === 'th'}">TH</button><button type="button" data-lang="en" aria-pressed="${lang === 'en'}">EN</button>
    </div>
    <a class="btn" href="/play">${t('เล่นเลย', 'Play')}</a>
  </header>
  <main>
    <h1>${t('ขอบคุณที่มาช่วยทดสอบ', 'Thank you for testing')}</h1>
    <p class="lead">${t(
      'Mochi Moon เป็นเกมออโต้แบทเลอร์แนวอบอุ่น มีเมืองที่ทำงานให้ตอนคุณไม่อยู่ เล่นฟรีทั้งมือถือและคอมพิวเตอร์ ล็อกอินด้วยอีเมล Google หรือ Phantom สิ่งที่คุณบอกเราในรอบนี้กำหนดว่าเราจะแก้อะไรก่อน',
      'Mochi Moon is a cozy auto-battler with a town that works while you are away. Free, on a phone or a computer; log in with email, Google or Phantom. What you tell us in this round decides what we fix first.',
    )}</p>

    <h2>${t('ลองอะไรดีใน 15 นาทีแรก', 'What to try in your first 15 minutes')}</h2>
    ${list(TRY, 'ol')}
    <p class="note">${t('ไม่ต้องทำครบ เล่นแบบที่คุณเล่นเกมใหม่ตามปกติ ตรงที่คุณเลิกเล่นก็เป็นข้อมูลสำคัญสำหรับเรา', 'You do not have to do all of it. Play the way you would play any new game: where you stop is useful to us too.')}</p>

    <h2>${t('ส่งความเห็นอย่างไร', 'How to send feedback')}</h2>
    <div class="card gold">
      <p>${t('ส่งได้จากในเกม ทุกหน้า:', 'From inside the game, on any screen:')}</p>
      ${path([t('⚙ เฟือง (มือถือ)', '⚙ the gear (phones)'), t('🎚 ตั้งค่า', '🎚 Settings'), t('💬 ส่งความเห็น / แจ้งปัญหา', '💬 Send feedback / report a problem')])}
      <p>${t('บนคอมพิวเตอร์มีปุ่มหลอดไฟ 💡 ที่แถบบนด้วย และหลังจบรอบจะมีแผ่นให้ดาวขึ้นมาเอง กดดาวเดียวก็พอ', 'On a computer there is also a 💡 button in the top bar, and after a run a star sheet comes up by itself: one tap on a star is enough.')}</p>
      <p class="note">${t(
        'สิ่งที่ส่งไปพร้อมข้อความ: หน้าที่คุณอยู่ วันของรอบและฮีโร่ (ถ้ากำลังเล่นรอบอยู่) ภาษา ประเภทเครื่อง (มือถือ / แท็บเล็ต / คอมพิวเตอร์) และเวอร์ชันของเกม ไม่มีภาพหน้าจอ ไม่มีชื่อหรือข้อมูลติดต่อ',
        'What goes with your words: the screen you are on, the run day and hero (if a run is open), the language, the device class (phone / tablet / computer) and the game version. No screenshot, no name, no contact details.',
      )}</p>
    </div>
    <p>${t('สิ่งที่ช่วยเรามากที่สุด:', 'What helps us most:')}</p>
    ${list(TELL, 'ul')}
    <p class="note">${t(
      'เมื่อเกมเจอข้อผิดพลาดของโปรแกรม เกมจะส่งรายงานสั้นๆ ให้ทีมเอง (ข้อความของข้อผิดพลาด หน้าที่เกิด เวอร์ชัน ประเภทเครื่อง) ไม่มีข้อมูลส่วนตัว คุณจึงไม่ต้องคัดลอกข้อความข้อผิดพลาดมาให้ แค่เล่าว่ากำลังทำอะไรอยู่ก็พอ',
      'When the game hits a program error it sends the team a short report by itself (the error message, the screen, the version, the device class) with no personal data. So you never need to copy an error text: just tell us what you were doing.',
    )}</p>

    <h2>${t('ปัญหาที่เรารู้แล้ว', 'Known issues')}</h2>
    ${list(KNOWN, 'ul')}

    <div class="foot">
      <span>${t(`เกมต้นแบบ v${esc(__APP_VERSION__)}`, `Prototype v${esc(__APP_VERSION__)}`)}</span>
      <a href="/wiki">${t('วิกิของเกม (กติกาและตัวเลขทั้งหมด)', 'Game wiki (every rule and number)')}</a>
      <a href="/play">${t('เข้าเกม', 'Open the game')}</a>
    </div>
  </main>`;
}

document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('[data-lang]');
  if (!b) return;
  lang = b.dataset.lang === 'th' ? 'th' : 'en';
  followLangInUrl(lang);
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* fine: the choice lasts for this page */
  }
  render();
});
render();
