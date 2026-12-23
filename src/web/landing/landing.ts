// The public landing page (/). The game itself lives at /play.
// A light page (docs/design/LANDING.md): still pictures of the game's own art over a slow night pattern, no game code.
// Numbers and names come from the game code at build time (siteFacts.ts, __SITE__), so they are never stale.
// Roadmap items say whether they are built or planned (docs/FACTS.md rules).
import { setLangValue, type Lang } from '../../shared/i18n';
import { track, visitorId } from '../app/track';
import { esc } from '../ui/html';
import { followLangInUrl, setPageMeta, urlLang } from '../ui/pageMeta';
import './landing.css';
import type { SiteFacts } from './siteFacts';

declare const __SITE__: SiteFacts;
declare const __APP_VERSION__: string;

// Error reports (admin → Errors) at no cost to a healthy visit (this page has a measured budget, docs/design/LANDING.md):
// two listeners hold what goes wrong from this line on, and the reporter (app/errors.ts, its own small file) is only
// fetched when something did go wrong. It then takes over and reports what was held.
{
  const held: Event[] = [];
  let asked = false;
  const hold = (ev: Event) => {
    if (held.length < 8) held.push(ev);
    if (asked) return;
    asked = true;
    void import('../app/errors')
      .then((m) => {
        removeEventListener('error', hold, true);
        removeEventListener('unhandledrejection', hold);
        m.replayErrors(held);
      })
      .catch(() => {});
  };
  addEventListener('error', hold, true);
  addEventListener('unhandledrejection', hold);
}

// old share links (/?replay=…, /?chain=1 …) belong to the game: send them there untouched. ?lang=en|th alone is the
// landing page in that language (the address search engines list, sitemap.xml)
const toGame = [...new URLSearchParams(location.search).keys()].some((k) => k !== 'lang');
if (toGame) location.replace('/play' + location.search + location.hash);

/** every Play button: the on-chain game (owner 2026-12-17), with the Knight demo first for a new player */
const PLAY_URL = '/play/?chain=1';
const LANG_KEY = 'mochi.lang';
// the saved choice, else the browser's language, like the game (i18n/lang.ts initLang): a Thai browser gets Thai
let lang: Lang = (() => {
  const inUrl = urlLang();
  if (inUrl) return inUrl;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LANG_KEY);
  } catch {
    /* private mode */
  }
  return saved === 'th' || (saved !== 'en' && navigator.language?.toLowerCase().startsWith('th')) ? 'th' : 'en';
})();
const t = (en: string, th: string) => (lang === 'th' ? th : en);

const IMG = '/assets/img/site/';
const LINKS = {
  youtube: 'https://www.youtube.com/@mochimoongame',
  week1: 'https://youtu.be/CUtJ5TXZFv8',
  x: 'https://x.com/tenny2201',
  telegram: 'https://t.me/ten852456',
};
const SHORT = { en: 'Xw72OiZNcM4', th: 'Mz-VDsYAC4U' };

const S = __SITE__;
const VERSION = __APP_VERSION__;
const nHeroes = S.heroes.length;
const nSkills = S.skills;
const nRelics = S.relics;
const { wins: WIN_TARGET, slots: MAX_SLOTS, choices: HERO_CHOICES, sealWins: SEAL_D_WINS, floors: TOWER_FLOORS } = S;
/** the time promise, as the game's own hero pick says it (siteFacts.ts) */
const { sprintWins: SPRINT_WINS, sprintMin: SPRINT_MIN, classicMin: CLASSIC_MIN, dayMin: DAY_MIN } = S;
/** people who played before the public test: docs/FACTS.md, Status → Playtesters (2026-11-23). Update it there first. */
const PLAYTESTERS = 20;
const playLabel = () => t('Play now', 'เล่นเลย');
/** the sheet's order: bosses first, then the commons (tools/assets/landing_stills.py) */
const bosses = ['bigslime', 'golem', 'wraith', 'hydra'].map((id) => S.monsters.find((m) => m.id === id)!);
const mobs = ['slime', 'bat', 'spore', 'imp', 'boneknight', 'wisp', 'thornbeast'].map((id) => S.monsters.find((m) => m.id === id)!);
/** an [English, Thai] pair from the game */
const tr = (pair: string[]) => esc(t(pair[0], pair[1]));

type Item = [en: string, th: string];
const DONE: Item[] = [
  ['The full run on web and phone, in Thai and English', 'เล่นได้ครบทั้งรอบบนเว็บและมือถือ ทั้งไทยและอังกฤษ'],
  [`${nHeroes} heroes, ${nSkills} skills, ${nRelics} relics`, `ฮีโร่ ${nHeroes} ตัว สกิล ${nSkills} แบบ เรลิก ${nRelics} ชิ้น`],
  ['The idle town, Seals and the Hero Book', 'เมือง idle ตรา และสมุดฮีโร่'],
  [`The Tower: ${TOWER_FLOORS} floors, ${S.monsters.length} animated monsters, ${bosses.length} of them bosses`, `หอเวท ${TOWER_FLOORS} ชั้น มอนสเตอร์ขยับได้ ${S.monsters.length} ตัว เป็นบอส ${bosses.length} ตัว`],
  ['Onchain version on Solana devnet: end-to-end test 19/19', 'เวอร์ชัน onchain บน Solana devnet: ทดสอบครบ 19/19'],
];
const NOW: Item[] = [
  [`Prototype v${VERSION}, free to play`, `ต้นแบบ v${VERSION} เล่นฟรี`],
  ['Tuning the Tower from real climbs', 'จูนหอเวทจากการปีนจริง'],
];
const NEXT: Item[] = [
  ['More Tower monsters', 'มอนสเตอร์ในหอเวทเพิ่มขึ้น'],
  ['Moon Market: players trade Moonstone and Tower gear', 'Moon Market: ผู้เล่นซื้อขายหินจันทร์และอุปกรณ์หอเวทกันเอง'],
  ['Ranked season prizes in USDC from the Moon Fund, never from player stakes', 'รางวัลแรงค์ประจำซีซั่นเป็น USDC จาก Moon Fund ไม่ใช่เงินเดิมพันของผู้เล่น'],
  ['Looks, status and a season pass: never power', 'ของแต่งตัว สถานะ และ season pass: ไม่ขายพลัง'],
];
const list = (items: Item[]) => `<ul>${items.map(([en, th]) => `<li>${esc(t(en, th))}</li>`).join('')}</ul>`;

function heroHTML() {
  return `<header class="hero" id="top">
    <div class="night" data-drift aria-hidden="true"><i></i></div>
    <div class="moon" aria-hidden="true"></div>
    <picture class="group"><source media="(max-width: 640px) and (orientation: portrait), (max-height: 520px)" srcset="${IMG}group-compact.webp" width="780" height="520"><source media="(min-width: 1500px)" srcset="${IMG}group-wide-l.webp" width="1920" height="624"><img src="${IMG}group-wide.webp" alt="${t('The Mochi Moon heroes under the full moon', 'เหล่าฮีโร่ Mochi Moon ใต้พระจันทร์เต็มดวง')}" width="1600" height="520" fetchpriority="high"></picture>
    <div class="hero-in">
      <img class="hero-logo" src="${IMG}logo.webp" alt="Mochi Moon" width="560" height="153">
      <h1>${t('<span>Draft the build.</span> <span>It fights for you.</span>', '<span>จัดบิลด์ให้เทพ</span> <span>แล้วปล่อยให้มันสู้แทน</span>')}</h1>
      <p class="lead">${t('A cozy auto-battler with an idle town on the moon.', 'auto-battler สุดน่ารัก กับเมือง idle บนดวงจันทร์')}</p>
      <a class="btn btn-gold btn-xl" href="${PLAY_URL}" data-play="hero"><b>${playLabel()}</b><small>${t('free · try a fight first · then log in', 'ฟรี · ลองสู้ก่อน · แล้วค่อยล็อกอิน')}</small></a>
      <ul class="facts">
        <li><b>${t(`~${SPRINT_MIN} min`, `~${SPRINT_MIN} นาที`)}</b> <span>${t(`a ${SPRINT_WINS}-win Moon Sprint`, `สปรินต์ ชนะ ${SPRINT_WINS} ครั้ง`)}</span></li>
        <li><b>${t(`~${DAY_MIN} min`, `~${DAY_MIN} นาที`)}</b> <span>${t('a day: one shop, one fight', 'ต่อวัน: ร้านค้า แล้วสู้ 1 ไฟต์')}</span></li>
        <li><b>${nHeroes}</b> <span>${t('heroes to try', 'ฮีโร่ให้ลอง')}</span></li>
      </ul>
    </div>
  </header>`;
}

/** a real picture of the game (recorded on a local server); `about` = its caption, as the alt text for search */
const shot = (id: string, about: string) =>
  `<div class="screen"><img src="${IMG}game-${id}-${lang}.webp" alt="${esc(t('In the game: ', 'ในเกม: ') + about.replace(/<[^>]+>/g, ''))}" width="768" height="432" loading="lazy" decoding="async"></div>`;
function pic(id: string, h: string, p: string) {
  return `<figure class="clip c-${id}">${shot(id, h)}<figcaption><h3>${h}</h3><p>${p}</p></figcaption></figure>`;
}
/** one step of a run: its number, a real picture, one line */
function step(n: number, id: string, h: string, p: string) {
  return `<li class="step"><span class="num" aria-hidden="true">${n}</span>${shot(id, h)}<h3>${h}</h3><p>${p}</p></li>`;
}
/** one size of play: its name, what it takes, one line */
function size(name: string, takes: string, p: string, tag = '') {
  return `<li class="size"><h3>${name}${tag ? ` <em>${tag}</em>` : ''}</h3><b>${takes}</b><p>${p}</p></li>`;
}
/** where parts() cuts the page into pieces */
const CUT = '<!--cut-->';
/** the hero the visitor tapped (kept when the language changes) */
let heroSel = 0;
const heroLine = (i: number) => {
  const h = S.heroes[i];
  return `<b>${tr(h.name)} · ${tr(h.lineName)}</b><span>${tr(h.style)}</span>`;
};

const sheet = () => `<img src="${IMG}monsters.webp" alt="" width="2240" height="224" loading="lazy" decoding="async">`;

function castHTML() {
  return `<section id="cast" class="sec cast">
    <h2>${t('Meet the heroes', 'รู้จักฮีโร่')}</h2>
    <p class="sub">${t('Each has a line of skills and an ultimate of its own. Tap one to see how it plays.', 'แต่ละตัวมีสายสกิลและท่าไม้ตายของตัวเอง แตะดูว่าแต่ละตัวเล่นยังไง')}</p>
    <ul class="roster">
      ${S.heroes.map((h, i) => `<li><button type="button" data-h="${i}" aria-pressed="${i === heroSel}"><span class="face" style="--i:${i}"><img src="${IMG}heroes.webp" alt="" width="1680" height="195" loading="lazy" decoding="async"></span><b>${tr(h.name)}</b><small>${tr(h.lineName)}</small></button></li>`).join('')}
    </ul>
    <p class="hero-line" aria-live="polite">${heroLine(heroSel)}</p>
    <dl class="stats" aria-label="${t('In the game today', 'ในเกมตอนนี้')}">
      ${([[nHeroes, t('heroes', 'ฮีโร่')], [nSkills, t('skills', 'สกิล')], [nRelics, t('relics', 'เรลิก')], [WIN_TARGET, t('wins clear a Classic run', 'ชนะเพื่อจบรอบคลาสสิก')]] as const).map(([n, l]) => `<div><dt>${l}</dt><dd><b>${n}</b></dd></div>`).join('')}
    </dl>
  </section>
  ${CUT}
  <section id="tower" class="tower">
    <div class="sec">
      <h2>${t('And who waits in the Tower', 'แล้วใครรออยู่ในหอเวท')}</h2>
      <ul class="bosses">${bosses.map((m, i) => `<li><span class="mon big" style="--x:${i * 280}">${sheet()}</span><b>${tr(m.name)}</b><small>${t(`Floor ${m.floor} boss`, `บอสชั้น ${m.floor}`)}</small></li>`).join('')}</ul>
      <ul class="mobs">${mobs.map((m, i) => `<li><span class="mon" style="--x:${4 * 280 + i * 160}">${sheet()}</span><b>${tr(m.name)}</b></li>`).join('')}</ul>
    </div>
  </section>`;
}

/** the page in pieces, top to bottom: the first is the first screen */
function parts(): string[] {
  return `
  <nav class="nav">
    <a class="brand" href="/"><img src="${IMG}logo.webp" alt="Mochi Moon" width="560" height="153"></a>
    <div class="nav-links">
      <a href="#how">${t('How it plays', 'เล่นยังไง')}</a>
      <a href="#cast">${t('Heroes', 'ฮีโร่')}</a>
      <a href="#fair">${t('Fair play', 'เล่นอย่างแฟร์')}</a>
      <a href="#roadmap">${t('Roadmap', 'แผนงาน')}</a>
      <a href="#faq">FAQ</a>
      <a href="/wiki">${t('Wiki', 'วิกิ')}</a>
    </div>
    <div class="nav-end">
      <div class="lang" role="group" aria-label="Language">
        <button type="button" data-lang="en" aria-pressed="${lang === 'en'}">EN</button>
        <button type="button" data-lang="th" aria-pressed="${lang === 'th'}">TH</button>
      </div>
      <a class="btn btn-gold btn-sm" href="${PLAY_URL}" data-play="nav">${playLabel()}</a>
    </div>
  </nav>
  ${heroHTML()}
  ${CUT}
  <section id="how" class="sec how">
    <h2>${t('How a run goes', 'หนึ่งรอบเล่นยังไง')}</h2>
    <p class="sub">${t(`Three steps a day, about ${DAY_MIN} minutes. Pictures from the game today.`, `วันละสามขั้นตอน ราว ${DAY_MIN} นาที ภาพจากเกมจริงวันนี้`)}</p>
    <ol class="steps">
      ${step(1, 'pick', t('Pick a hero', 'เลือกฮีโร่'), t(`Each of the ${nHeroes} has its own line of skills and an ultimate.`, `ทั้ง ${nHeroes} ตัวมีสายสกิลและท่าไม้ตายของตัวเอง`))}
      ${step(2, 'shop', t('Shop skills that combo', 'ซื้อสกิลที่คอมโบกัน'), t(`${nSkills} skills, up to ${MAX_SLOTS} slots. Neighbours chain, so order is power.`, `สกิล ${nSkills} แบบ สูงสุด ${MAX_SLOTS} ช่อง วางติดกันแล้วต่อคอมโบ ลำดับคือพลัง`))}
      ${step(3, 'fight', t('Watch it fight', 'ดูมันสู้'), t('Your build meets another player’s saved build, or a bot’s. Nothing to tap.', 'บิลด์ของคุณเจอบิลด์ที่ผู้เล่นคนอื่นบันทึกไว้ หรือบิลด์ของบอต ไม่ต้องกดอะไร'))}
    </ol>
  </section>
  ${CUT}
  <section class="sec sizes-sec">
    <h3 class="sizes-h">${t('Pick your size', 'เลือกขนาดที่พอดี')}</h3>
    <ul class="sizes">
      ${size('Moon Sprint', t(`${SPRINT_WINS} wins · ~${SPRINT_MIN} min`, `ชนะ ${SPRINT_WINS} · ~${SPRINT_MIN} นาที`), t('The short run, for a break.', 'รอบสั้น เล่นช่วงพัก'), t('start here', 'เริ่มที่นี่'))}
      ${size(t('Classic', 'คลาสสิก'), t(`${WIN_TARGET} wins · ~${CLASSIC_MIN} min`, `ชนะ ${WIN_TARGET} · ~${CLASSIC_MIN} นาที`), t('The full run. Its builds climb the Tower; Ranked plays it.', 'รอบเต็ม บิลด์จากรอบนี้ใช้ขึ้นหอเวท แรงค์เล่นแบบนี้'))}
      ${size('Moon Duel', t(`daily · ~${DAY_MIN} min`, `ทุกวัน · ~${DAY_MIN} นาที`), t('One fight a day: a build you saved meets another player’s.', 'วันละ 1 ไฟต์: บิลด์ที่คุณบันทึกไว้ เจอกับบิลด์ของผู้เล่นอื่น'))}
      <li class="again"><p>${t('Stop after any fight. Your run waits in the town.', 'หยุดหลังไฟต์ไหนก็ได้ รอบของคุณรออยู่ในเมือง')}</p><a class="btn btn-gold" href="${PLAY_URL}" data-play="how">${playLabel()}</a></li>
    </ul>
  </section>
  ${CUT}
  <section id="town" class="sec">
    <h2>${t('Between runs, your town keeps working', 'ระหว่างรอบ เมืองของคุณทำงานต่อ')}</h2>
    <div class="home">
      ${pic('town', t('It works while you sleep', 'เมืองทำงานตอนคุณนอน'), t('Heroes bring wood, ore and crystal, even with the game closed. Collect and build.', 'ฮีโร่หาไม้ แร่ และคริสตัลให้ แม้ตอนปิดเกม กลับมาเก็บแล้วสร้างต่อ'))}
      <div class="home-side">
        ${pic('tower', t('Take three up the Tower', 'พาสามตัวขึ้นหอเวท'), t(`${TOWER_FLOORS} floors, a monster on each. Break its stagger bar to stop its ultimate.`, `${TOWER_FLOORS} ชั้น ชั้นละตัว เติมแถบสะดุดให้เต็มเพื่อหยุดท่าไม้ตายของมัน`))}
        <div class="note"><h3>${t('Come home with a Seal', 'กลับบ้านพร้อมตรา')}</h3><p>${t(`A Classic run with ${SEAL_D_WINS} wins or more, or a Sprint cleared with ${S.sprintSealLosses} losses or fewer, earns a Seal of your hero’s line, for the Tower.`, `รอบคลาสสิกที่ชนะ ${SEAL_D_WINS} ครั้งขึ้นไป หรือสปรินต์ที่จบโดยแพ้ไม่เกิน ${S.sprintSealLosses} ครั้ง ได้ตราของสายฮีโร่ ไว้ใช้ในหอเวท`)}</p></div>
      </div>
    </div>
  </section>
  ${CUT}
  ${castHTML()}
  ${CUT}

  <section id="fair" class="sec fair">
    <h2>${t('Fair by design', 'แฟร์ตั้งแต่ออกแบบ')}</h2>
    <div class="fair-in">
      <ul class="promises">
        <li><b>${t('Same hero, same strength', 'ฮีโร่เดียวกัน แรงเท่ากัน')}</b> ${t('Nothing you own enters a Ranked fight.', 'ของที่คุณมีไม่เข้าไปในไฟต์แรงค์')}</li>
        <li><b>${t('The same odds for everyone', 'โอกาสเท่ากันทุกคน')}</b> ${t(`Ranked offers ${HERO_CHOICES} of all ${nHeroes} heroes, drawn by the server. No re-rolls.`, `แรงค์สุ่มฮีโร่ ${HERO_CHOICES} จาก ${nHeroes} ตัวโดยเซิร์ฟเวอร์ สุ่มใหม่ไม่ได้`)}</li>
        <li><b>${t('The game never sells power', 'เกมไม่ขายพลัง')}</b> ${t('No token, no loot boxes, no wagering.', 'ไม่มีเหรียญ ไม่มีกล่องสุ่ม ไม่มีการพนัน')}</li>
        <li><b>${t('Fights you can replay', 'ไฟต์ที่เล่นซ้ำได้')}</b> ${t('The same builds and seed always give the same fight.', 'บิลด์และ seed เดิม ได้ไฟต์เดิมเสมอ')}</li>
      </ul>
      <div class="chain">
        <h3>${t('Onchain, in testing', 'Onchain กำลังทดสอบ')}</h3>
        <p>${t('A Solana devnet version runs the whole run in a MagicBlock private rollup, with VRF randomness. It passes its end-to-end test (19/19). It is not on this public server.', 'เวอร์ชันบน Solana devnet รันทั้งรอบใน MagicBlock private rollup สุ่มด้วย VRF ผ่านการทดสอบครบ (19/19) ยังไม่อยู่บนเซิร์ฟเวอร์สาธารณะนี้')}</p>
      </div>
    </div>
  </section>
  ${CUT}
  <section class="sec watch">
    <button type="button" class="short" data-video="${SHORT[lang]}" aria-label="${t('Play the 14-second video (loads from YouTube)', 'เล่นวิดีโอ 14 วินาที (โหลดจาก YouTube)')}"><img src="${IMG}game-tower-${lang}.webp" alt="" width="768" height="432" loading="lazy" decoding="async"><span aria-hidden="true"></span></button>
    <div>
      <h2>${t('See it in 14 seconds', 'ดูเกมใน 14 วินาที')}</h2>
      <p class="sub">${t('We post build updates on the channel.', 'เราลงอัปเดตการพัฒนาในช่อง')}</p>
      <p><a href="${LINKS.week1}" target="_blank" rel="noopener">${t('Week 1 update', 'อัปเดต week 1')}</a></p>
      <a class="btn btn-ghost" href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube @mochimoongame</a>
    </div>
  </section>
  ${CUT}
  <section id="roadmap" class="sec">
    <h2>${t('Roadmap', 'แผนงาน')}</h2>
    <div class="road">
      <article class="done"><h3>${t('Built', 'ทำแล้ว')}</h3>${list(DONE)}</article>
      <article class="now"><h3>${t('Now', 'ตอนนี้')}</h3>${list(NOW)}</article>
      <article class="next"><h3>${t('Planned, not live yet', 'แผน ยังไม่เปิด')}</h3>${list(NEXT)}</article>
    </div>
  </section>
  ${CUT}
  <section id="join" class="sec join">
    <div>
      <h2>${t('Join the waitlist', 'ลงชื่อรอข่าว')}</h2>
      <p class="sub">${t('News of the public playtest, the onchain launch and season start. One message per milestone.', 'ข่าวการเปิดทดสอบ เวอร์ชัน onchain และการเริ่มซีซั่น แจ้งเฉพาะตอนมีความคืบหน้า')}</p>
      <p class="fine">${t('Or just', 'หรือ')} <button type="button" class="linkish" data-feedback>${t('send us feedback', 'ส่งความเห็นถึงเรา')}</button>.</p>
    </div>
    <form class="wait" novalidate>
      <label>Telegram<input name="telegram" autocomplete="off" placeholder="@username" maxlength="40"></label>
      <label>X<input name="x" autocomplete="off" placeholder="@handle" maxlength="20"></label>
      <label>${t('Email (optional)', 'อีเมล (ไม่บังคับ)')}<input name="email" type="email" autocomplete="email" placeholder="you@mail.com" maxlength="254"></label>
      <label>${t('Solana wallet (optional)', 'Solana wallet (ไม่บังคับ)')}<input name="wallet" autocomplete="off" placeholder="${t('for future drops', 'ไว้รับของในอนาคต')}" maxlength="50"></label>
      <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <label class="check"><input type="checkbox" name="consent"> ${t('Contact me about Mochi Moon. I can ask to be removed any time.', 'ติดต่อฉันเรื่อง Mochi Moon ได้ ขอให้ลบออกได้ทุกเมื่อ')}</label>
      <button class="btn btn-gold" type="submit">${t('Count me in', 'ลงชื่อเลย')}</button>
      <p class="msg" role="status"></p>
    </form>
  </section>
  ${CUT}
  <section id="faq" class="sec faq">
    <h2>FAQ</h2>
    ${[
      [t('Is it free?', 'เล่นฟรีไหม?'), t('Yes. Casual runs are free and unlimited, and every day brings a free Ranked ticket.', 'ฟรี โหมดทั่วไปเล่นได้ไม่จำกัด และได้ตั๋วแรงค์ฟรีทุกวัน')],
      [t('Does it work on my phone?', 'เล่นบนมือถือได้ไหม?'), t('Yes, in the browser on phone and desktop. Your progress is saved to your wallet: log in with the same one on another device.', 'ได้ เล่นผ่านเบราว์เซอร์ทั้งมือถือและคอม ความคืบหน้าเก็บไว้กับ wallet ของคุณ ล็อกอินด้วยอันเดิมบนเครื่องอื่นได้')],
      [t('Can money buy power?', 'เงินซื้อพลังได้ไหม?'), t('The game never sells power, and nothing from outside a run enters a Ranked fight. In the Tower gear matters, and it comes from play.', 'เกมไม่ขายพลัง และของนอกรอบไม่เข้าไปในไฟต์แรงค์ ในหอเวทอุปกรณ์มีผล และได้จากการเล่น')],
      [t('How can I earn?', 'สร้างรายได้ได้ยังไง?'), t('Not yet. Two ways are planned: Ranked season prizes in USDC from the Moon Fund, and trading Moonstone and Tower gear with other players on the Moon Market.', 'ยังไม่เปิด มีแผนสองทาง: รางวัลแรงค์ประจำซีซั่นเป็น USDC จาก Moon Fund และการซื้อขายหินจันทร์กับอุปกรณ์หอเวทกับผู้เล่นคนอื่นใน Moon Market')],
      [t('Do I need a crypto wallet? Is there a token?', 'ต้องมี wallet ไหม? มีเหรียญไหม?'), t('The first demo fights need no wallet. To keep playing, log in with email or Google (a wallet is made for you) or connect Phantom. The game runs on a Solana test network: setup needs a little free test SOL from a faucet, no real money. There is no token.', 'ไฟต์ทดลองแรกไม่ต้องมี wallet ถ้าจะเล่นต่อ ล็อกอินด้วยอีเมลหรือ Google (ระบบสร้าง wallet ให้) หรือเชื่อม Phantom เกมอยู่บนเครือข่ายทดสอบของ Solana ตอนเริ่มต้องใช้ SOL ทดสอบเล็กน้อย ขอฟรีได้จาก faucet ไม่ใช้เงินจริง และไม่มีเหรียญ')],
    ].map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
  </section>
  ${CUT}
  <section class="sec final">
    <h2>${t('The moon is up. Who do you pick?', 'พระจันทร์ขึ้นแล้ว จะเลือกใคร?')}</h2>
    <a class="btn btn-gold btn-xl" href="${PLAY_URL}" data-play="final">${playLabel()}</a>
    <p class="early">${t(`You are early: this is a prototype, and about ${PLAYTESTERS} invited playtesters have played it so far. Play a run, then`, `คุณมาเร็วมาก: นี่คือเกมต้นแบบ มีผู้ทดสอบรับเชิญเล่นมาแล้วราว ${PLAYTESTERS} คน ลองเล่นสักรอบ แล้ว`)} <button type="button" class="linkish" data-feedback>${t('tell us what to fix', 'บอกเราว่าควรแก้อะไร')}</button>.</p>
  </section>

  <div class="mbar"><a class="btn btn-gold" href="${PLAY_URL}" data-play="mbar">${t('Play now · free', 'เล่นเลย · ฟรี')}</a></div>

  <footer class="foot">
    <div class="foot-links">
      <a href="/wiki">${t('Game wiki', 'วิกิของเกม')}</a>
      <a href="/playtest">${t('Playtest guide', 'คู่มือผู้ทดสอบ')}</a>
      <a href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube</a>
      <a href="${LINKS.x}" target="_blank" rel="noopener">X @tenny2201</a>
      <a href="${LINKS.telegram}" target="_blank" rel="noopener">Telegram @ten852456</a>
      <button type="button" class="linkish" data-feedback>${t('Feedback', 'ส่งความเห็น')}</button>
    </div>
    <p class="fine">${t(`Prototype v${VERSION}. Numbers come straight from the game code.`, `ต้นแบบ v${VERSION} ตัวเลขทุกตัวมาจากโค้ดเกมโดยตรง`)}</p>
  </footer>`.split(CUT);
}

const root = document.getElementById('site')!;
let ends: (() => void)[] = [];
/** the build in progress (a newer one stops it) */
let build = 0;

/**
 * Puts the page on the screen. The first time, the first screen goes in alone and is painted; the sections below
 * follow one at a time, each in its own short step, so no single step is long work (docs/design/LANDING.md, the
 * measure). A language switch replaces everything at once.
 */
function render(first = false) {
  setPageMeta(
    lang,
    '/',
    t('Mochi Moon: draft the build, it fights for you', 'Mochi Moon: จัดบิลด์ให้เทพ แล้วปล่อยให้มันสู้แทน'),
    t(
      "Mochi Moon is a cozy auto-battler. Pick a hero, stack skills that combo, and your build battles other players' builds. Free prototype on web and phone.",
      'Mochi Moon เกม auto-battler สุดน่ารัก เลือกฮีโร่ ซื้อสกิลให้คอมโบกัน แล้วบิลด์ของคุณจะสู้กับบิลด์ของผู้เล่นคนอื่น ต้นแบบเล่นฟรีบนเว็บและมือถือ',
    ),
  );
  for (const fn of ends) fn();
  ends = [];
  const mine = ++build;
  const ps = parts();
  const done = () => {
    // the phone's Play bar only shows once the big button has left the screen
    const bar = new IntersectionObserver((es) => root.querySelector('.mbar')!.classList.toggle('on', !es[es.length - 1].isIntersecting));
    bar.observe(root.querySelector('.hero [data-play]')!);
    ends.push(() => bar.disconnect());
    // a link to a section (/#faq) lands on it once it is there
    if (first && location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  };
  if (!first) {
    root.innerHTML = ps.join('');
    drift();
    done();
    return;
  }
  root.innerHTML = ps[0];
  drift();
  let i = 1;
  const next = () => {
    if (mine !== build) return;
    const piece = ps[i++];
    root.insertAdjacentHTML('beforeend', piece);
    // lay this piece out now, in its own short step (nothing of it is on the screen yet, so there is nothing to paint)
    void root.offsetHeight;
    if (i >= ps.length) done();
    // after a piece with pictures a frame goes by first: the pictures' own layout work is not added to the next piece's
    else if (piece.includes('<img')) later(next);
    else setTimeout(next, 0);
  };
  // the sections wait for Kanit and Mitr (at most FONT_WAIT_MS), so each is laid out once, in its real font
  later(() => void Promise.race([document.fonts.ready, new Promise((f) => setTimeout(f, FONT_WAIT_MS))]).then(next));
}
/** how long the sections below the first screen wait for the web fonts */
const FONT_WAIT_MS = 800;
/** after the next frame is on the screen */
const later = (fn: () => void) => requestAnimationFrame(() => setTimeout(fn, 0));

/** the night pattern only drifts while it is on screen and the tab is in front, and never for reduced motion or save-data */
function drift() {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  if (saveData || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = root.querySelector('[data-drift]')!;
  let seen = false;
  const sync = () => el.classList.toggle('on', seen && !document.hidden);
  const io = new IntersectionObserver((es) => {
    seen = es[es.length - 1].isIntersecting;
    sync();
  });
  io.observe(el);
  document.addEventListener('visibilitychange', sync);
  ends.push(() => {
    io.disconnect();
    document.removeEventListener('visibilitychange', sync);
  });
}

// one listener for every tap, so a button works whenever its section arrives
root.addEventListener('click', (e) => {
  const at = e.target as Element;
  const play = at.closest<HTMLElement>('[data-play]');
  if (play) return track('play_click', { src: play.dataset.play, lang });
  const lng = at.closest<HTMLElement>('[data-lang]');
  if (lng) {
    lang = lng.dataset.lang === 'th' ? 'th' : 'en';
    setLangValue(lang);
    followLangInUrl(lang);
    try {
      localStorage.setItem(LANG_KEY, lang); // the game follows the same choice
    } catch {
      /* fine */
    }
    return render();
  }
  if (at.closest('[data-feedback]')) return void import('../app/feedback').then((m) => m.openFeedback({ screen: 'landing' }));
  // a tap on a hero says how it plays, in the one line under the row
  const face = at.closest<HTMLElement>('.roster [data-h]');
  if (face) {
    heroSel = Number(face.dataset.h);
    for (const o of root.querySelectorAll('.roster [data-h]')) o.setAttribute('aria-pressed', String(o === face));
    root.querySelector('.hero-line')!.innerHTML = heroLine(heroSel);
    return;
  }
  // nothing comes from YouTube before this tap
  const video = at.closest<HTMLElement>('button[data-video]');
  if (video) {
    const f = document.createElement('iframe');
    f.src = `https://www.youtube-nocookie.com/embed/${video.dataset.video}?autoplay=1`;
    f.title = 'Mochi Moon in 14 seconds';
    f.allow = 'autoplay; encrypted-media; picture-in-picture';
    f.allowFullscreen = true;
    const box = document.createElement('div');
    box.className = 'short';
    box.append(f);
    video.replaceWith(box);
    f.focus();
  }
});
root.addEventListener('submit', async (e) => {
  const form = e.target as HTMLFormElement;
  if (!form.matches('form.wait')) return;
  e.preventDefault();
  const f = new FormData(form);
  const msg = form.querySelector<HTMLElement>('.msg')!;
  const val = (k: string) => String(f.get(k) ?? '').trim();
  if (!val('telegram') && !val('x') && !val('email')) {
    msg.textContent = t('Add your Telegram, X or email.', 'ใส่ Telegram, X หรืออีเมลอย่างน้อยหนึ่งช่อง');
    return;
  }
  if (!f.get('consent')) {
    msg.textContent = t('Tick the box so we can contact you.', 'ติ๊กช่องยินยอมก่อนนะ');
    return;
  }
  const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  btn.disabled = true;
  msg.textContent = '';
  try {
    const r = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        telegram: val('telegram'), x: val('x'), email: val('email'), wallet: val('wallet'), hp: val('website'),
        consent: true, lang, src: 'landing', v: visitorId(),
      }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || 'error');
    form.innerHTML = `<div class="joined"><b>${t('You are on the list! 🌙', 'ลงชื่อเรียบร้อย! 🌙')}</b><span>${t('We will message you at each milestone.', 'เราจะแจ้งเมื่อมีความคืบหน้าสำคัญ')}</span><a class="btn btn-gold btn-sm" href="${PLAY_URL}" data-play="joined">${t('Play while you wait', 'เล่นระหว่างรอ')}</a></div>`;
  } catch (err) {
    btn.disabled = false;
    msg.textContent = t('Could not sign you up: ', 'ลงชื่อไม่สำเร็จ: ') + (err as Error).message;
  }
});

if (!toGame) {
  setLangValue(lang);
  render(true);
  track('landing_view', { lang });
}
