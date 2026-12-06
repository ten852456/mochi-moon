// The public landing page (/). The game itself lives at /play.
// A light page (docs/design/LANDING.md): still pictures of the game's own art over a slow night pattern, no game code.
// Numbers and names come from the game code at build time (siteFacts.ts, __SITE__), so they are never stale.
// Roadmap items say whether they are built or planned (docs/FACTS.md rules).
import { setLangValue, type Lang } from '../../shared/i18n';
import { track, visitorId } from '../app/track';
import { esc } from '../ui/html';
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

// old share links (/?replay=…, /?chain=1 …) belong to the game: send them there untouched
if (location.search) location.replace('/play' + location.search + location.hash);

const LANG_KEY = 'mochi.lang';
// the saved choice, else the browser's language, like the game (i18n/lang.ts initLang): a Thai browser gets Thai
let lang: Lang = (() => {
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
const { wins: WIN_TARGET, hp: START_HP, slots: MAX_SLOTS, choices: HERO_CHOICES, sealWins: SEAL_D_WINS, floors: TOWER_FLOORS } = S;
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
    <picture class="group"><source media="(max-width: 640px) and (orientation: portrait), (max-height: 520px)" srcset="${IMG}group-compact.webp" width="780" height="520"><source media="(min-width: 1500px)" srcset="${IMG}group-wide-l.webp" width="1920" height="624"><img src="${IMG}group-wide.webp" alt="" width="1600" height="520" fetchpriority="high"></picture>
    <div class="hero-in">
      <img class="hero-logo" src="${IMG}logo.webp" alt="Mochi Moon" width="560" height="153">
      <h1>${t('<span>Draft the build.</span> <span>It fights for you.</span>', '<span>จัดบิลด์ให้เทพ</span> <span>แล้วปล่อยให้มันสู้แทน</span>')}</h1>
      <p class="lead">${t('A cozy auto-battler with an idle town on the moon.', 'auto-battler สุดน่ารัก กับเมือง idle บนดวงจันทร์')}</p>
      <a class="btn btn-gold btn-xl" href="/play" data-play="hero">${t('Play free', 'เล่นฟรี')}</a>
      <p class="fine">${t('In your browser. No login, no wallet.', 'เล่นในเบราว์เซอร์ ไม่ต้องล็อกอิน ไม่ต้องมี wallet')}</p>
    </div>
  </header>`;
}

/** a real picture of the game (recorded on a local server) */
function pic(id: string, h: string, p: string) {
  return `<figure class="clip c-${id}">
    <div class="screen"><img src="${IMG}game-${id}-${lang}.webp" alt="" width="768" height="432" loading="lazy" decoding="async"></div>
    <figcaption><h3>${h}</h3><p>${p}</p></figcaption>
  </figure>`;
}

const sheet = () => `<img src="${IMG}monsters.webp" alt="" width="2240" height="224" loading="lazy" decoding="async">`;

function castHTML() {
  return `<section id="cast" class="sec cast">
    <h2>${t('Meet the heroes', 'รู้จักฮีโร่')}</h2>
    <p class="sub">${t('Each has a line of skills and an ultimate of its own.', 'แต่ละตัวมีสายสกิลและท่าไม้ตายของตัวเอง')}</p>
    <ul class="roster">
      ${S.heroes.map((h, i) => `<li><span class="face" style="--i:${i}"><img src="${IMG}heroes.webp" alt="" width="1680" height="195" loading="lazy" decoding="async"></span><b>${tr(h.name)}</b><small>${tr(h.lineName)}</small></li>`).join('')}
    </ul>
    <dl class="stats" aria-label="${t('In the game today', 'ในเกมตอนนี้')}">
      ${([[nHeroes, t('heroes', 'ฮีโร่')], [nSkills, t('skills', 'สกิล')], [nRelics, t('relics', 'เรลิก')], [WIN_TARGET, t('wins to clear a run', 'ชนะเพื่อจบรอบ')]] as const).map(([n, l]) => `<div><dt>${l}</dt><dd><b>${n}</b></dd></div>`).join('')}
    </dl>
  </section>
  <section id="tower" class="tower">
    <div class="sec">
      <h2>${t('And who waits in the Tower', 'แล้วใครรออยู่ในหอเวท')}</h2>
      <ul class="bosses">${bosses.map((m, i) => `<li><span class="mon big" style="--x:${i * 280}">${sheet()}</span><b>${tr(m.name)}</b><small>${t(`Floor ${m.floor} boss`, `บอสชั้น ${m.floor}`)}</small></li>`).join('')}</ul>
      <ul class="mobs">${mobs.map((m, i) => `<li><span class="mon" style="--x:${4 * 280 + i * 160}">${sheet()}</span><b>${tr(m.name)}</b></li>`).join('')}</ul>
    </div>
  </section>`;
}

function render() {
  document.documentElement.lang = lang;
  const root = document.getElementById('site')!;
  root.innerHTML = `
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
      <a class="btn btn-gold btn-sm" href="/play" data-play="nav">${t('Play free', 'เล่นฟรี')}</a>
    </div>
  </nav>
  ${heroHTML()}

  <section id="how" class="sec how">
    <h2>${t('One round of Mochi Moon', 'หนึ่งรอบของ Mochi Moon')}</h2>
    <p class="sub">${t('Pictures from the game, as it plays today.', 'ภาพจากเกมจริง ตามที่เล่นได้วันนี้')}</p>
    <div class="clips">
      ${pic('town', t('Your town works while you sleep', 'เมืองทำงานตอนคุณนอน'), t('Heroes bring wood, ore and crystal, even with the game closed. Collect and build.', 'ฮีโร่หาไม้ แร่ และคริสตัลให้ แม้ตอนปิดเกม กลับมาเก็บแล้วสร้างต่อ'))}
      ${pic('shop', t('Draft skills that combo', 'จัดสกิลที่คอมโบกัน'), t(`${nSkills} skills, up to ${MAX_SLOTS} slots. Neighbours chain, so order is power.`, `สกิล ${nSkills} แบบ สูงสุด ${MAX_SLOTS} ช่อง วางติดกันแล้วต่อคอมโบ ลำดับคือพลัง`))}
      ${pic('fight', t('It fights for you', 'มันสู้แทนคุณ'), t(`Meet another player’s saved build, or a bot’s. Win ${WIN_TARGET} before your ${START_HP} HP run out.`, `เจอบิลด์ที่ผู้เล่นคนอื่นบันทึกไว้ หรือบิลด์ของบอต ชนะให้ครบ ${WIN_TARGET} ก่อนเลือด ${START_HP} หมด`))}
      ${pic('tower', t('Take three up the Tower', 'พาสามตัวขึ้นหอเวท'), t(`${TOWER_FLOORS} floors, a monster on each. Break its stagger bar to stop its ultimate.`, `${TOWER_FLOORS} ชั้น ชั้นละตัว เติมแถบสะดุดให้เต็มเพื่อหยุดท่าไม้ตายของมัน`))}
      ${pic('reward', t('Come home with a Seal', 'กลับบ้านพร้อมตรา'), t(`${SEAL_D_WINS} wins or more earn a Seal of your hero’s line, for the Tower.`, `ชนะ ${SEAL_D_WINS} ครั้งขึ้นไป ได้ตราของสายฮีโร่ ไว้ใช้ในหอเวท`))}
      <div class="again"><p>${t('Then the next hero steps in.', 'แล้วฮีโร่ตัวต่อไปก็ก้าวเข้าสนาม')}</p><a class="btn btn-gold" href="/play" data-play="how">${t('Play free', 'เล่นฟรี')}</a></div>
    </div>
  </section>
  ${castHTML()}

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

  <section class="sec watch">
    <button type="button" class="short" data-video="${SHORT[lang]}" aria-label="${t('Play the 14-second video (loads from YouTube)', 'เล่นวิดีโอ 14 วินาที (โหลดจาก YouTube)')}"><img src="${IMG}game-tower-${lang}.webp" alt="" width="768" height="432" loading="lazy" decoding="async"><span aria-hidden="true">▶</span></button>
    <div>
      <h2>${t('See it in 14 seconds', 'ดูเกมใน 14 วินาที')}</h2>
      <p class="sub">${t('We post build updates on the channel.', 'เราลงอัปเดตการพัฒนาในช่อง')}</p>
      <p><a href="${LINKS.week1}" target="_blank" rel="noopener">${t('Week 1 update', 'อัปเดต week 1')}</a></p>
      <a class="btn btn-ghost" href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube @mochimoongame</a>
    </div>
  </section>

  <section id="roadmap" class="sec">
    <h2>${t('Roadmap', 'แผนงาน')}</h2>
    <div class="road">
      <article class="done"><h3>${t('Built', 'ทำแล้ว')}</h3>${list(DONE)}</article>
      <article class="now"><h3>${t('Now', 'ตอนนี้')}</h3>${list(NOW)}</article>
      <article class="next"><h3>${t('Planned, not live yet', 'แผน ยังไม่เปิด')}</h3>${list(NEXT)}</article>
    </div>
  </section>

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

  <section id="faq" class="sec faq">
    <h2>FAQ</h2>
    ${[
      [t('Is it free?', 'เล่นฟรีไหม?'), t('Yes. Casual runs are free and unlimited, and every day brings a free Ranked ticket.', 'ฟรี โหมดทั่วไปเล่นได้ไม่จำกัด และได้ตั๋วแรงค์ฟรีทุกวัน')],
      [t('Does it work on my phone?', 'เล่นบนมือถือได้ไหม?'), t('Yes, in the browser on phone and desktop. Your progress is tied to that browser.', 'ได้ เล่นผ่านเบราว์เซอร์ทั้งมือถือและคอม ความคืบหน้าผูกกับเบราว์เซอร์นั้น')],
      [t('Can money buy power?', 'เงินซื้อพลังได้ไหม?'), t('The game never sells power, and nothing from outside a run enters a Ranked fight. In the Tower gear matters, and it comes from play.', 'เกมไม่ขายพลัง และของนอกรอบไม่เข้าไปในไฟต์แรงค์ ในหอเวทอุปกรณ์มีผล และได้จากการเล่น')],
      [t('How can I earn?', 'สร้างรายได้ได้ยังไง?'), t('Not yet. Two ways are planned: Ranked season prizes in USDC from the Moon Fund, and trading Moonstone and Tower gear with other players on the Moon Market.', 'ยังไม่เปิด มีแผนสองทาง: รางวัลแรงค์ประจำซีซั่นเป็น USDC จาก Moon Fund และการซื้อขายหินจันทร์กับอุปกรณ์หอเวทกับผู้เล่นคนอื่นใน Moon Market')],
      [t('Do I need a crypto wallet? Is there a token?', 'ต้องมี wallet ไหม? มีเหรียญไหม?'), t('No wallet to play, and there is no token.', 'เล่นได้โดยไม่ต้องมี wallet และไม่มีเหรียญ')],
    ].map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
  </section>

  <section class="sec final">
    <h2>${t('The moon is up. Who do you pick?', 'พระจันทร์ขึ้นแล้ว จะเลือกใคร?')}</h2>
    <a class="btn btn-gold btn-xl" href="/play" data-play="final">${t('Play free', 'เล่นฟรี')}</a>
  </section>

  <div class="mbar"><a class="btn btn-gold" href="/play" data-play="mbar">${t('Play free', 'เล่นฟรี')}</a></div>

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
  </footer>`;
  bind(root);
}

let ends: (() => void)[] = [];

/** the night pattern only drifts while it is on screen and the tab is in front, and never for reduced motion or save-data */
function drift(root: HTMLElement) {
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

function bind(root: HTMLElement) {
  for (const fn of ends) fn();
  ends = [];
  drift(root);
  // the phone's Play bar only shows once the big button has left the screen
  const bar = new IntersectionObserver((es) => root.querySelector('.mbar')!.classList.toggle('on', !es[es.length - 1].isIntersecting));
  bar.observe(root.querySelector('.hero [data-play]')!);
  ends.push(() => bar.disconnect());
  // nothing comes from YouTube before this tap
  const video = root.querySelector<HTMLButtonElement>('[data-video]')!;
  video.addEventListener('click', () => {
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
  });
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
    b.addEventListener('click', () => {
      lang = b.dataset.lang === 'th' ? 'th' : 'en';
      setLangValue(lang);
      try {
        localStorage.setItem(LANG_KEY, lang); // the game follows the same choice
      } catch {
        /* fine */
      }
      render();
    });
  }
  for (const a of root.querySelectorAll<HTMLAnchorElement>('[data-play]')) {
    a.addEventListener('click', () => track('play_click', { src: a.dataset.play, lang }));
  }
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-feedback]')) {
    b.addEventListener('click', () => void import('../app/feedback').then((m) => m.openFeedback({ screen: 'landing' })));
  }
  const form = root.querySelector<HTMLFormElement>('form.wait')!;
  form.addEventListener('submit', async (e) => {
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
      form.innerHTML = `<div class="joined"><b>${t('You are on the list! 🌙', 'ลงชื่อเรียบร้อย! 🌙')}</b><span>${t('We will message you at each milestone.', 'เราจะแจ้งเมื่อมีความคืบหน้าสำคัญ')}</span><a class="btn btn-gold btn-sm" href="/play" data-play="joined">${t('Play while you wait', 'เล่นระหว่างรอ')}</a></div>`;
    } catch (err) {
      btn.disabled = false;
      msg.textContent = t('Could not sign you up: ', 'ลงชื่อไม่สำเร็จ: ') + (err as Error).message;
    }
  });
}

if (!location.search) {
  setLangValue(lang);
  render();
  track('landing_view', { lang });
}
