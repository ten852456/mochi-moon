/**
 * The Knight demo's screen (demoSim.ts has the rules): a full-screen overlay, plain DOM, the game's own art (the
 * Knight's chibi, the Tower's monster portraits, the arena background, the defeat banner). Plays with no wallet, no
 * account, no server call and no network once the page's assets are loaded. Its state lives in sessionStorage
 * (`mm.demo.run`, cleared at the end): a reload continues the demo, nothing of it ever reaches the real game.
 *
 * Ends with the scripted defeat to Big Mama Slime, then the story (the prologue, framed as the Knight waking in the
 * real world of Mochi Moon), then resolves: the caller goes on to the wallet onboarding.
 */
import { L } from '../../../shared/i18n';
import { rollLook, renderChibi } from '../../art/chibi';
import { reducedMotion } from '../../ui/calm';
import { mobPortrait } from '../tower/mobArt';
import { bossPortrait } from '../tower/bossPortrait';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { playPrologue, playStory } from '../story/story';
import type { Panel } from '../story/storyData';
import { track } from '../../app/track';
import { DEMO_SKILLS, FLOORS, KNIGHT, SKILL_BY_ID, newDemo, pickSkill, playFloor, validDemo, type DemoEvent, type DemoSkillId, type DemoState } from './demoSim';
import './demo.css';

const RUN_KEY = 'mm.demo.run';
/** the demo was played to the end (or skipped) in this browser: a UX mark only, never progress */
export const DEMO_DONE_KEY = 'mm.onboard.demoDone';
const IMG = `${import.meta.env.BASE_URL}assets/img/`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const demoDone = () => { try { return localStorage.getItem(DEMO_DONE_KEY) === '1'; } catch { return false; } };
function markDone() { try { localStorage.setItem(DEMO_DONE_KEY, '1'); sessionStorage.removeItem(RUN_KEY); } catch { /* private mode */ } }
function loadRun(): DemoState | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(RUN_KEY) ?? 'null');
    return validDemo(s) ? s : null;
  } catch { return null; }
}
function saveRun(s: DemoState) { try { sessionStorage.setItem(RUN_KEY, JSON.stringify(s)); } catch { /* private mode */ } }

/** the story's last panel: the Knight wakes in the real Mochi Moon (story art reused; no narration clip) */
const OUTRO: Panel = {
  id: 'demo-wake', img: 'story-hope', voice: '', ms: 7000,
  th: 'อัศวินลืมตาตื่น... นั่นเป็นแค่ฝันถึงหอคอย ตอนนี้คุณอยู่ในโลกจริงของโมจิมูน ที่ทุกไฟต์ ทุกฮีโร่ และทุกอย่างที่สร้าง เป็นของคุณจริงๆ',
  en: 'The Knight wakes... it was only a dream of the Tower. Now you stand in the real Mochi Moon, where every fight, every hero and everything you build is truly yours.',
  cam: [{ x: 0, y: 2, s: 1.16 }, { x: 0, y: -2, s: 1.06 }], fx: 'stars', glow: '#ffe08a',
};

type Speed = 1 | 4;
let root: HTMLElement | null = null;
let speed: Speed = 1;

/** Play the demo (resuming one in progress), then the story. Resolves 'done', or 'skipped' if the player skipped it. */
export function runKnightDemo(): Promise<'done' | 'skipped'> {
  if (root) return Promise.resolve('skipped');
  return new Promise((resolve) => {
    let state = loadRun();
    const seed = state?.seed ?? (crypto.getRandomValues(new Uint32Array(1))[0] || 1);
    state ??= newDemo(seed);
    speed = 1;
    root = document.createElement('div');
    root.id = 'demo';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', L('เดโมอัศวิน', 'Knight demo'));
    root.innerHTML = `<div class="dm-bg" style="background-image:url('${IMG}bg-game-wide.webp')"></div><div class="dm-body"></div>`;
    document.body.appendChild(root);
    document.body.classList.add('demo-on');
    const body = root.querySelector<HTMLElement>('.dm-body')!;
    const knightSvg = renderChibi(rollLook('knight', 0));
    // 1-3 pick a skill card while the offer is shown
    function onKey(ev: KeyboardEvent) {
      if (!state?.offer || !root || root.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const i = Number(ev.key) - 1;
      if (!(i >= 0 && i < state.offer.length)) return;
      ev.preventDefault();
      ev.stopPropagation();
      body.querySelector<HTMLElement>(`[data-k="${state.offer[i]}"]`)?.click();
    }
    const finish = (how: 'done' | 'skipped') => {
      markDone();
      root?.remove();
      root = null;
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('demo-on');
      track('demo', { act: 'end', kind: how, step: state!.floor + 1 });
      resolve(how);
    };
    const skipLink = `<button type="button" class="dm-skip ghost small" data-d="skip">${L('ข้ามเดโม', 'Skip the demo')}</button>`;

    const intro = () => {
      body.innerHTML = `<div class="dm-card dm-intro">
        <img class="dm-logo" src="${IMG}logo.webp" alt="Mochi Moon" width="280" height="77">
        <div class="dm-hero">${knightSvg}</div>
        <h2>${L('อัศวินผู้กล้า กับหอคอยจันทร์', 'The Knight and the Moon Tower')}</h2>
        <p>${L('ปีนหอคอย 4 ชั้น เลือกสกิลหลังทุกชั้นที่ชนะ ลองดูว่าไปได้ไกลแค่ไหน ไม่ต้องใช้กระเป๋า ไม่ต้องสมัคร (1 นาที)', 'Climb 4 floors and pick a skill after every floor you win. How far can you get? No wallet, no sign-up (1 min).')}</p>
        <button type="button" class="primary dm-go" data-d="start">▶ ${L('เริ่มเลย', 'Play')}</button>
        <button type="button" class="ghost small" data-d="have">${L('ฉันเล่นอยู่แล้ว: เชื่อมต่อกระเป๋า', 'I already play: connect my wallet')}</button>
      </div>`;
      body.querySelector<HTMLElement>('[data-d="start"]')?.focus();
    };

    const chips = (s: DemoState) => s.skills.length
      ? `<div class="dm-build" aria-label="${L('สกิลของอัศวิน', 'The Knight’s skills')}">${s.skills.map((k) => `<span class="dm-chip"><img src="${IMG}skills/${SKILL_BY_ID[k].icon}.webp" alt="">${esc(L(SKILL_BY_ID[k].th, SKILL_BY_ID[k].en))}</span>`).join('')}</div>`
      : '';

    const fightView = (s: DemoState) => {
      const foe = FLOORS[s.floor];
      const m = MONSTERS_BY_ID[foe.mob];
      const portrait = foe.boss ? bossPortrait(foe.mob, 220) : mobPortrait(foe.mob, 0, 200);
      const maxK = KNIGHT.hp + (s.skills.includes('vigor') ? 30 : 0);
      body.innerHTML = `<div class="dm-top"><span class="dm-floor${foe.boss ? ' boss' : ''}">${foe.boss ? '☠ ' : ''}${L(`ชั้น ${s.floor + 1} / 4`, `Floor ${s.floor + 1} / 4`)}</span>${skipLink}</div>
        <div class="dm-arena">
          <div class="dm-side dm-k"><div class="dm-name">${L('อัศวิน', 'Knight')}</div><div class="dm-bar"><i style="width:100%"></i><b>${maxK}</b></div><div class="dm-fig">${knightSvg}</div></div>
          <div class="dm-vs">VS</div>
          <div class="dm-side dm-f${foe.boss ? ' boss' : ''}"><div class="dm-name">${esc(m ? L(m.name.th, m.name.en) : foe.mob)}</div><div class="dm-bar"><i style="width:100%"></i><b>${foe.hp}</b></div><div class="dm-fig">${portrait ? `<img src="${portrait}" alt="">` : ''}</div></div>
        </div>
        <div class="dm-log" aria-live="polite"></div>
        ${chips(s)}
        <div class="dm-ctl"><button type="button" class="ghost small" data-d="fast">${L('▶▶ เร็วขึ้น', '▶▶ Faster')}</button></div>`;
      return { maxK, maxF: foe.hp };
    };

    const pop = (side: '.dm-k' | '.dm-f', text: string, cls: string) => {
      const host = body.querySelector<HTMLElement>(`${side} .dm-fig`);
      if (!host) return;
      const n = document.createElement('span');
      n.className = `dm-pop ${cls}`;
      n.textContent = text;
      host.appendChild(n);
      setTimeout(() => n.remove(), 900);
    };
    const setBar = (side: '.dm-k' | '.dm-f', hp: number, max: number) => {
      const bar = body.querySelector<HTMLElement>(`${side} .dm-bar`);
      if (!bar) return;
      bar.querySelector('i')!.style.width = `${Math.max(0, (hp / max) * 100)}%`;
      bar.querySelector('b')!.textContent = String(Math.max(0, hp));
    };
    const shake = (side: '.dm-k' | '.dm-f') => {
      if (reducedMotion()) return;
      const f = body.querySelector<HTMLElement>(`${side} .dm-fig`);
      f?.classList.remove('hit');
      void f?.offsetWidth;
      f?.classList.add('hit');
    };
    const say = (t: string) => {
      const log = body.querySelector<HTMLElement>('.dm-log');
      if (log) log.textContent = t;
    };

    const playEvents = async (events: DemoEvent[], maxK: number, maxF: number) => {
      for (const e of events) {
        if (!root) return;
        const wait = (ms: number) => sleep(ms / speed);
        if (e.t === 'hit' && e.by === 'knight') {
          shake('.dm-f');
          pop('.dm-f', `-${e.dmg}`, e.crit ? 'crit' : '');
          setBar('.dm-f', e.f, maxF);
          say(e.crit ? L(`ฟันโชคดี! ${e.dmg}`, `Lucky strike! ${e.dmg}`) : L(`อัศวินฟัน ${e.dmg}`, `The Knight strikes for ${e.dmg}`));
        } else if (e.t === 'hit') {
          shake('.dm-k');
          pop('.dm-k', `-${e.dmg}`, '');
          setBar('.dm-k', e.k, maxK);
          say(L(`ศัตรูโจมตี ${e.dmg}`, `The foe hits for ${e.dmg}`));
        } else if (e.t === 'heal') {
          pop('.dm-k', `+${e.amount}`, 'heal');
          setBar('.dm-k', e.k, maxK);
          say(e.why === 'second' ? L('ลมหายใจที่สอง!', 'Second Wind!') : L(`ดาบจันทราฟื้นเลือด ${e.amount}`, `Moon Blade heals ${e.amount}`));
        } else if (e.t === 'reflect') {
          pop('.dm-f', `-${e.dmg}`, 'thorn');
          setBar('.dm-f', e.f, maxF);
          say(L(`หนามสะท้อน ${e.dmg}`, `Thorns reflect ${e.dmg}`));
        } else if (e.t === 'stun') {
          pop('.dm-f', L('มึน!', 'Stunned!'), 'stun');
          say(L('กระแทกโล่! ศัตรูมึนงง', 'Shield Bash! The foe is stunned'));
        } else if (e.t === 'grow') {
          body.querySelector('.dm-f .dm-fig')?.classList.add('grow');
          say(L(`แม่สไลม์ตัวใหญ่ขึ้น! โจมตี ${e.atk}`, `Big Mama grows! Attack ${e.atk}`));
        } else if (e.t === 'swallow') {
          setBar('.dm-k', 0, maxK);
          say(L('แม่สไลม์อ้าปาก... และกลืนอัศวินทั้งตัว!', 'Big Mama opens wide... and swallows the Knight whole!'));
          root?.classList.add('swallow');
          await sleep(reducedMotion() ? 600 : 1500);
          return;
        }
        await wait(e.t === 'grow' ? 380 : 560);
      }
    };

    const offerView = (s: DemoState, hpLeft: number, maxK: number) => {
      const cards = (s.offer ?? []).map((id, i) => {
        const k = SKILL_BY_ID[id];
        return `<button type="button" class="dm-skill ${k.kind}" data-k="${id}"><img src="${IMG}skills/${k.icon}.webp" alt=""><b>${esc(L(k.th, k.en))}</b><small>${esc(L(k.thDesc, k.enDesc))}</small><kbd>${i + 1}</kbd></button>`;
      }).join('');
      body.innerHTML = `<div class="dm-top"><span class="dm-floor">${L(`ชนะชั้น ${s.floor + 1}!`, `Floor ${s.floor + 1} cleared!`)}</span>${skipLink}</div>
        <div class="dm-card dm-pick">
          <h2>${L('เลือกสกิล 1 อย่าง', 'Choose one skill')}</h2>
          <p>${L(`เลือด ${hpLeft}/${maxK} · พักที่โคมไฟแล้วเลือดเต็ม ชั้นต่อไปยากขึ้น`, `HP ${hpLeft}/${maxK} · you rest at the lantern and heal up. The next floor is harder.`)}</p>
          <div class="dm-skills">${cards}</div>
          ${chips(s)}
        </div>`;
      body.querySelector<HTMLElement>('.dm-skill')?.focus();
    };

    /** `dealt`: the boss fight's damage (null after a reload: not kept) */
    const defeatView = (dealt: number | null) => {
      root?.classList.remove('swallow');
      body.innerHTML = `<div class="dm-card dm-defeat">
        <img class="dm-banner" src="${IMG}banner-defeat-${L('th', 'en')}.webp" alt="${L('พ่ายแพ้', 'Defeat')}">
        <p>${dealt === null ? L('อัศวินถูกแม่สไลม์ยักษ์กลืนไป... แต่เรื่องยังไม่จบ', 'Big Mama Slime swallowed the Knight... but the story is not over.') : L(`อัศวินทำดาเมจใส่แม่สไลม์ได้ ${dealt} ก่อนถูกกลืน... แต่เรื่องยังไม่จบ`, `The Knight dealt ${dealt} damage to Big Mama Slime before being swallowed... but the story is not over.`)}</p>
        ${chips(state!)}
        <button type="button" class="primary dm-go" data-d="story">${L('ไปต่อ ▶', 'Continue ▶')}</button>
      </div>`;
      body.querySelector<HTMLElement>('[data-d="story"]')?.focus();
    };

    const playCurrent = async () => {
      const s = state!;
      const { maxK, maxF } = fightView(s);
      if (FLOORS[s.floor].boss) {
        say(L('ชั้นสุดท้าย: แม่สไลม์ยักษ์!', 'The last floor: Big Mama Slime!'));
        await sleep(900 / speed);
      }
      const { state: next, fight } = playFloor(s);
      await playEvents(fight.events, maxK, maxF);
      if (!root) return;
      state = next;
      saveRun(state);
      if (next.done) return defeatView(fight.dealt);
      // a normal floor is always won (demoSim's balance; tests)
      await sleep(500 / speed);
      offerView(next, fight.hp, fight.maxHp);
    };

    root.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-d],[data-k]');
      if (!b || !state) return;
      const d = b.dataset.d;
      if (b.dataset.k) {
        state = pickSkill(state, b.dataset.k as DemoSkillId);
        saveRun(state);
        track('demo', { act: 'pick', step: state.floor, kind: b.dataset.k });
        void playCurrent();
      } else if (d === 'start') {
        track('demo', { act: 'start' });
        void playCurrent();
      } else if (d === 'fast') {
        speed = speed === 1 ? 4 : 1;
        b.textContent = speed === 4 ? L('▶ ปกติ', '▶ Normal') : L('▶▶ เร็วขึ้น', '▶▶ Faster');
      } else if (d === 'skip' || d === 'have') {
        finish('skipped');
      } else if (d === 'story') {
        // the story: the prologue (the real world's tale), then the Knight wakes in it
        root!.hidden = true;
        try { sessionStorage.setItem('mm.onboard.storySeen', '1'); } catch { /* private mode */ }
        void playPrologue({ startCard: false }).then(() => playStory([OUTRO])).then(() => finish('done'));
      }
    });
    // on the document, not the overlay: the keys work wherever the focus went (the game page under it can take it)
    document.addEventListener('keydown', onKey);

    // a reload mid-demo: back where it was
    if (state.done) defeatView(null);
    else if (state.offer) offerView(state, KNIGHT.hp, KNIGHT.hp + (state.skills.includes('vigor') ? 30 : 0));
    else if (state.floor > 0) void playCurrent();
    else intro();
  });
}

/** for the tests and the wiki: the demo's skill list */
export const demoSkills = () => DEMO_SKILLS;
