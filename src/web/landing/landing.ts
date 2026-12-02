// The public landing page (/). The game itself lives at /play.
// The first screen plays real fights (arena.ts: the game's own engine, loaded after the page is up); the clips further
// down are recordings of the real game and the monsters are its own rigs (docs/design/LANDING.md).
// Numbers (heroes, skills, relics, floors) come from the game code, so this page can never quote stale figures.
// Roadmap items say whether they are built or planned (docs/FACTS.md rules).
import { setLangValue, type Lang } from '../../shared/i18n';
import { SEAL_D_WINS } from '../../shared/vault';
import { HEROES, HEROES_BY_ID } from '../../sim/heroes';
import { MONSTERS } from '../../sim/monsters';
import { RELICS } from '../../sim/relics';
import { HERO_CHOICES, MAX_SLOTS, START_HP, WIN_TARGET } from '../../sim/run';
import { LINE_NAME, SKILLS, nodeOf } from '../../sim/skills';
import { TOWER_FLOORS } from '../../sim/tower';
import { openFeedback } from '../app/feedback';
import { VERSION } from '../app/releaseNotes';
import { track, visitorId } from '../app/track';
import { LINE_COLORS, lineIcon } from '../art/assets';
import { renderChibi, rollLook } from '../art/chibi';
import { HEROES_EN, LINE_EN, SKILLS_EN } from '../i18n/i18n_en';
import { esc } from '../ui/html';
import type { Arena, Pose } from './arena';
import './landing.css';
import { type Life, clips, monsters, parallax, pauseOffscreen } from './motion';

// old share links (/?replay=…, /?chain=1 …) belong to the game: send them there untouched
if (location.search) location.replace('/play' + location.search + location.hash);

const LANG_KEY = 'mochi.lang';
let lang: Lang = (() => {
  try {
    return localStorage.getItem(LANG_KEY) === 'th' ? 'th' : 'en';
  } catch {
    return 'en';
  }
})();
const t = (en: string, th: string) => (lang === 'th' ? th : en);

const IMG = '/assets/img/site/';
const LINKS = {
  youtube: 'https://www.youtube.com/@mochimoongame',
  x: 'https://x.com/tenny2201',
  telegram: 'https://t.me/ten852456',
};
const SHORT = { en: 'Xw72OiZNcM4', th: 'Mz-VDsYAC4U' };

const nHeroes = HEROES.length;
const nSkills = Object.keys(SKILLS).length;
const nRelics = RELICS.length;
const bosses = MONSTERS.filter((m) => m.kind !== 'normal').sort((a, b) => a.floors[0] - b.floors[0]);
const mobs = MONSTERS.filter((m) => m.kind === 'normal');

const heroName = (id: string) => t(HEROES_EN[id]?.name ?? HEROES_BY_ID[id].name, HEROES_BY_ID[id].name);
const heroStyle = (id: string) => t(HEROES_EN[id]?.style ?? '', HEROES_BY_ID[id].style);
const ultName = (id: string) => t(HEROES_EN[id]?.ult.name ?? HEROES_BY_ID[id].ult.name, HEROES_BY_ID[id].ult.name);
const lineName = (l: string) => t(LINE_EN[l] ?? l, LINE_NAME[l as 'hit'] ?? l);
const skillName = (id: string, v: string) => t((SKILLS_EN[id]?.[v || '_'] ?? '').split(' | ')[0] || id, nodeOf({ id, v }).name);

/** the heroes' own art (the designed look), as pictures the browser keeps */
const pics = new Map<string, string>();
const pose = (hero: string, p: Pose) => {
  const key = hero + p;
  let url = pics.get(key);
  if (!url) pics.set(key, (url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderChibi(rollLook(hero, 0), p, 300))));
  return url;
};
const poses = (hero: string): Record<Pose, string> => ({ idle: pose(hero, 'idle'), cast: pose(hero, 'cast'), hit: pose(hero, 'hit') });

type Item = [en: string, th: string];
const DONE: Item[] = [
  ['The full run on web and phone, in Thai and English', 'เล่นได้ครบทั้งรอบบนเว็บและมือถือ ทั้งไทยและอังกฤษ'],
  [`${nHeroes} heroes, ${nSkills} skills, ${nRelics} relics`, `ฮีโร่ ${nHeroes} ตัว สกิล ${nSkills} แบบ เรลิก ${nRelics} ชิ้น`],
  ['The idle town, Seals and the Hero Book', 'เมือง idle ตรา และสมุดฮีโร่'],
  [`The Tower: ${TOWER_FLOORS} floors, ${MONSTERS.length} animated monsters, ${bosses.length} of them bosses`, `หอเวท ${TOWER_FLOORS} ชั้น มอนสเตอร์ขยับได้ ${MONSTERS.length} ตัว เป็นบอส ${bosses.length} ตัว`],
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

// ---------- the first screen ----------

let team: [string, string] = ['pyro', 'luckycat'];

function fighter(side: 0 | 1) {
  const h = team[side];
  const p = poses(h);
  return `<div class="ar-f" data-side="${side}" style="--line:${LINE_COLORS[HEROES_BY_ID[h].line as 'hit']}">
    <div class="ar-say" aria-hidden="true"></div>
    <div class="ar-plate"><b class="ar-name">${esc(heroName(h))}</b><span class="ar-hp"><i></i><u></u></span></div>
    <div class="ar-body" data-pose="idle"><div class="ar-breath">
      ${(['idle', 'cast', 'hit'] as const).map((k) => `<img data-pose="${k}" src="${p[k]}" alt="" width="259" height="300">`).join('')}
    </div></div>
    <span class="ar-pops" aria-hidden="true">${'<span class="ar-pop"></span>'.repeat(6)}</span>
  </div>`;
}

function heroHTML() {
  return `<header class="hero" id="top">
    <div class="sky" aria-hidden="true"><img src="/assets/img/bg-title.webp" alt="" width="1536" height="1024" fetchpriority="high"></div>
    <div class="stars" aria-hidden="true" data-loop>${'<i></i>'.repeat(12)}</div>
    <div class="petals" aria-hidden="true" data-loop>${'<i></i>'.repeat(9)}</div>
    <div class="arena" aria-hidden="true">
      ${fighter(0)}${fighter(1)}
      ${'<img class="ar-shot" alt="" width="56" height="56">'.repeat(6)}
      <div class="ar-band"></div>
    </div>
    <div class="hero-in">
      <img class="hero-logo" src="/assets/img/logo.webp" alt="Mochi Moon" width="300" height="148">
      <h1>${t('Draft the build. It fights for you.', 'จัดบิลด์ให้เทพ แล้วปล่อยให้มันสู้แทน')}</h1>
      <p class="lead">${t('A cozy auto-battler with an idle town on the moon.', 'auto-battler สุดน่ารัก กับเมือง idle บนดวงจันทร์')}</p>
      <a class="btn btn-gold btn-xl" href="/play" data-play="hero">${t('Play free', 'เล่นฟรี')}</a>
      <p class="fine">${t('In your browser. No login, no wallet.', 'เล่นในเบราว์เซอร์ ไม่ต้องล็อกอิน ไม่ต้องมี wallet')}</p>
    </div>
    <div class="pick">
      <p class="pick-cap">${t('A live fight from the game’s engine, with bot builds. Tap a hero to send them in.', 'ไฟต์สดจากเอนจินของเกม ใช้บิลด์ของบอต แตะฮีโร่เพื่อส่งลงสนาม')}</p>
      <div class="pick-row" role="group" aria-label="${t('Pick who fights', 'เลือกฮีโร่ที่จะสู้')}">
        ${HEROES.map((h) => `<button type="button" data-fight="${h.id}" aria-pressed="${team[0] === h.id}" aria-label="${esc(heroName(h.id))}" title="${esc(heroName(h.id))}"><img src="${pose(h.id, 'idle')}" alt="" width="52" height="60"></button>`).join('')}
      </div>
    </div>
  </header>`;
}

// ---------- the sections below ----------

function clip(id: string, h: string, p: string) {
  return `<figure class="clip c-${id}">
    <div class="screen"><img src="${IMG}clips/${id}-${lang}.webp" alt="" width="768" height="432" loading="lazy" decoding="async"><video data-clip="${IMG}clips/${id}-${lang}.webm" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video></div>
    <figcaption><h3>${h}</h3><p>${p}</p></figcaption>
  </figure>`;
}

function monster(m: (typeof MONSTERS)[number]) {
  const boss = m.kind !== 'normal';
  const where = boss ? t(`Floor ${m.floors[0]} boss`, `บอสชั้น ${m.floors[0]}`) : '';
  return `<button type="button" class="mon${boss ? ' boss' : ''}" aria-label="${esc(t(`${m.name.en}: see its attack`, `${m.name.th}: ดูท่าโจมตี`))}">
    <span class="rig ${boss ? 'r-boss' : m.id === 'thornbeast' ? 'r-wide' : 'r-mob'}"><img class="idle" src="${IMG}rigs/${m.id}-idle.webp" alt="" loading="lazy" decoding="async"><img class="act" data-src="${IMG}rigs/${m.id}-act.webp" alt=""></span>
    <b>${esc(t(m.name.en, m.name.th))}</b>${where ? `<small>${where}</small>` : ''}
  </button>`;
}

function castHTML() {
  return `<section id="cast" class="sec cast">
    <h2>${t('Meet the heroes', 'รู้จักฮีโร่')}</h2>
    <p class="sub">${t('Tap one to see how they fight.', 'แตะเพื่อดูว่าแต่ละตัวสู้ยังไง')}</p>
    <div class="roster" data-loop>
      ${HEROES.map((h) => `<button type="button" class="card" data-hero="${h.id}" aria-pressed="false" style="--line:${LINE_COLORS[h.line as 'hit']}">
        <span class="card-art"><img class="i" src="${pose(h.id, 'idle')}" alt="" width="112" height="130"><img class="c" src="${pose(h.id, 'cast')}" alt="" width="112" height="130"></span>
        <b>${esc(heroName(h.id))}</b><small><img src="${lineIcon(h.line as 'hit')}" alt="" width="20" height="20" loading="lazy">${esc(lineName(h.line))}</small>
      </button>`).join('')}
    </div>
    <p class="about" role="status"></p>
    <dl class="stats" aria-label="${t('In the game today', 'ในเกมตอนนี้')}">
      ${([[nHeroes, t('heroes', 'ฮีโร่')], [nSkills, t('skills', 'สกิล')], [nRelics, t('relics', 'เรลิก')], [WIN_TARGET, t('wins to clear a run', 'ชนะเพื่อจบรอบ')]] as const).map(([n, l]) => `<div><dt>${l}</dt><dd><b>${n}</b></dd></div>`).join('')}
    </dl>
  </section>
  <section id="tower" class="tower">
    <div class="sec">
      <h2>${t('And who waits in the Tower', 'แล้วใครรออยู่ในหอเวท')}</h2>
      <p class="sub">${t('Poke them. They hit back.', 'ลองจิ้มดู มันสู้กลับ')}</p>
      <div class="bosses" data-loop>${bosses.map(monster).join('')}</div>
      <div class="mobs" data-loop>${mobs.map(monster).join('')}</div>
    </div>
  </section>`;
}

function render() {
  document.documentElement.lang = lang;
  const root = document.getElementById('site')!;
  root.innerHTML = `
  <nav class="nav">
    <a class="brand" href="/"><img src="/assets/img/logo.webp" alt="Mochi Moon" width="110" height="54"></a>
    <div class="nav-links">
      <a href="#how">${t('How it plays', 'เล่นยังไง')}</a>
      <a href="#cast">${t('Heroes', 'ฮีโร่')}</a>
      <a href="#fair">${t('Fair play', 'เล่นอย่างแฟร์')}</a>
      <a href="#roadmap">${t('Roadmap', 'แผนงาน')}</a>
      <a href="#faq">FAQ</a>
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
    <p class="sub">${t('Recorded in the game, as it plays today.', 'บันทึกจากเกมจริง ตามที่เล่นได้วันนี้')}</p>
    <div class="clips">
      ${clip('town', t('Your town works while you sleep', 'เมืองทำงานตอนคุณนอน'), t('Heroes bring wood, ore and crystal, even with the game closed. Collect and build.', 'ฮีโร่หาไม้ แร่ และคริสตัลให้ แม้ตอนปิดเกม กลับมาเก็บแล้วสร้างต่อ'))}
      ${clip('shop', t('Draft skills that combo', 'จัดสกิลที่คอมโบกัน'), t(`${nSkills} skills, up to ${MAX_SLOTS} slots. Neighbours chain, so order is power.`, `สกิล ${nSkills} แบบ สูงสุด ${MAX_SLOTS} ช่อง วางติดกันแล้วต่อคอมโบ ลำดับคือพลัง`))}
      ${clip('fight', t('It fights for you', 'มันสู้แทนคุณ'), t(`Meet another player’s saved build, or a bot’s. Win ${WIN_TARGET} before your ${START_HP} HP run out.`, `เจอบิลด์ที่ผู้เล่นคนอื่นบันทึกไว้ หรือบิลด์ของบอต ชนะให้ครบ ${WIN_TARGET} ก่อนเลือด ${START_HP} หมด`))}
      ${clip('tower', t('Take three up the Tower', 'พาสามตัวขึ้นหอเวท'), t(`${TOWER_FLOORS} floors, a monster on each. Break its stagger bar to stop its ultimate.`, `${TOWER_FLOORS} ชั้น ชั้นละตัว เติมแถบสะดุดให้เต็มเพื่อหยุดท่าไม้ตายของมัน`))}
      ${clip('reward', t('Come home with a Seal', 'กลับบ้านพร้อมตรา'), t(`${SEAL_D_WINS} wins or more earn a Seal of your hero’s line, for the Tower.`, `ชนะ ${SEAL_D_WINS} ครั้งขึ้นไป ได้ตราของสายฮีโร่ ไว้ใช้ในหอเวท`))}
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
    <div class="short"><iframe src="https://www.youtube-nocookie.com/embed/${SHORT[lang]}" title="Mochi Moon in 14 seconds" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
    <div>
      <h2>${t('See it in 14 seconds', 'ดูเกมใน 14 วินาที')}</h2>
      <p class="sub">${t('We post build updates on the channel.', 'เราลงอัปเดตการพัฒนาในช่อง')}</p>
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
      <a href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube</a>
      <a href="${LINKS.x}" target="_blank" rel="noopener">X @tenny2201</a>
      <a href="${LINKS.telegram}" target="_blank" rel="noopener">Telegram @ten852456</a>
      <button type="button" class="linkish" data-feedback>${t('Feedback', 'ส่งความเห็น')}</button>
    </div>
    <p class="fine">${t(`Prototype v${VERSION}. Numbers come straight from the game code.`, `ต้นแบบ v${VERSION} ตัวเลขทุกตัวมาจากโค้ดเกมโดยตรง`)}</p>
  </footer>`;
  bind(root);
}

let arena: Arena | null = null;
let arenaTimer = 0;
let ends: (() => void)[] = [];
let abort = new AbortController();

/** the fight's code (the engine, the bots) comes after the page is up and the first picture is painted */
function startArena(root: HTMLElement, life: Life) {
  const el = root.querySelector<HTMLElement>('.arena')!;
  el.addEventListener(
    'arena-heroes',
    (e) => {
      team = [...(e as CustomEvent<[string, string]>).detail];
      for (const b of root.querySelectorAll<HTMLElement>('[data-fight]')) b.setAttribute('aria-pressed', String(b.dataset.fight === team[0]));
    },
    { signal: life.signal },
  );
  let wanted = '';
  for (const b of root.querySelectorAll<HTMLElement>('[data-fight]')) {
    b.addEventListener(
      'click',
      () => {
        wanted = b.dataset.fight!;
        arena?.pick(wanted);
      },
      { signal: life.signal },
    );
  }
  const go = async () => {
    const { Arena } = await import('./arena');
    if (life.signal.aborted) return;
    arena = new Arena(el, team, { skill: skillName, hero: heroName, ult: ultName, won: t('Win!', 'ชนะ!') }, poses);
    if (wanted) arena.pick(wanted);
  };
  const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => void }).requestIdleCallback;
  const start = () => (ric ? ric(() => void go(), { timeout: 1200 }) : (arenaTimer = window.setTimeout(() => void go(), 300)));
  if (document.readyState === 'complete') start();
  else addEventListener('load', start, { once: true, signal: life.signal });
}

function bind(root: HTMLElement) {
  abort.abort();
  for (const fn of ends) fn();
  clearTimeout(arenaTimer);
  arena?.destroy();
  arena = null;
  abort = new AbortController();
  ends = [];
  const life: Life = { signal: abort.signal, onEnd: (fn) => ends.push(fn) };
  startArena(root, life);
  clips(root, life);
  monsters(root, life);
  pauseOffscreen(root, life);
  const hero = root.querySelector<HTMLElement>('.hero')!;
  parallax(hero, life);
  // the phone's Play bar only shows once the big button has left the screen
  const bar = new IntersectionObserver((es) => root.querySelector('.mbar')!.classList.toggle('on', !es[es.length - 1].isIntersecting));
  bar.observe(root.querySelector('.hero [data-play]')!);
  life.onEnd(() => bar.disconnect());

  const about = root.querySelector<HTMLElement>('.about')!;
  const cards = [...root.querySelectorAll<HTMLElement>('[data-hero]')];
  for (const b of cards) {
    b.addEventListener('click', () => {
      const id = b.dataset.hero!;
      for (const o of cards) o.setAttribute('aria-pressed', String(o === b));
      about.innerHTML = `<b>${esc(heroName(id))}</b> ${esc(heroStyle(id))} <span>★ ${t('Ultimate', 'ท่าไม้ตาย')}: ${esc(ultName(id))}</span>`;
    });
  }
  cards[0].click();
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
    b.addEventListener('click', () => openFeedback({ screen: 'landing' }));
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
