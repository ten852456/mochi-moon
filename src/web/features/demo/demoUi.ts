/**
 * The Knight demo's screen (demoSim.ts has the rules): the game's real Tower scene (towerScene.ts) with the Knight
 * alone, his skills on a strip at the top, the game's controls (speed, skip) and two pop-ups: the skill pick after a
 * cleared floor, and the defeat after Big Mama Slime. The page that hosts it (ui.ts) puts the Tower scene on screen
 * (`DemoHost`). Starts at once for a new player (no question first); "Skip" and "I already play" are always there.
 * Plays with no wallet, no account, no server call and no transaction. Its state lives in sessionStorage
 * (`mm.demo.run`, cleared at the end): a reload continues the demo, nothing of it ever reaches the real game.
 *
 * Ends with the defeat, then the story (the prologue, framed as the Knight waking in the real world of Mochi Moon),
 * then resolves: the caller goes on to the wallet onboarding.
 */
import { L } from '../../../shared/i18n';
import { playPrologue, playStory } from '../story/story';
import type { Panel } from '../story/storyData';
import type { TowerScene, ClimbShow } from '../tower/towerScene';
import type { TowerClimbView } from '../../app/api';
import { skillIcon } from '../../art/assets';
import { track } from '../../app/track';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { TOWER_DAY } from '../../../sim/tower';
import { BOSS_FLOOR, FLOORS, SKILL_BY_ID, STARTER, afterFloor, demoBuild, floorLog, newDemo, pickSkill, validDemo, type DemoState } from './demoSim';
import './demo.css';

const RUN_KEY = 'mm.demo.run';
/** the demo was played to the end (or skipped) in this browser: a UX mark only, never progress */
export const DEMO_DONE_KEY = 'mm.onboard.demoDone';
const IMG = `${import.meta.env.BASE_URL}assets/img/`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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

/** what the game page gives the demo: the Tower scene on screen, and the way back */
export interface DemoHost {
  enter(): Promise<TowerScene>;
  leave(): void;
}

const skillName = (id: string) => { const k = SKILL_BY_ID[id]; return k ? L(k.th, k.en) : id; };
const monName = (id: string) => { const m = MONSTERS_BY_ID[id]; return m ? L(m.name.th, m.name.en) : id; };

/** the climb as the Tower scene replays it: floors 1 … `upTo`+1, each with the skills the Knight had then */
function showOf(s: DemoState, upTo: number): ClimbShow {
  const floors = Array.from({ length: upTo + 1 }, (_, i) => floorLog(i, s.picks.slice(0, i)));
  const reached = floors.filter((f) => f.cleared).length;
  const climb = {
    day: TOWER_DAY, counted: false, seed: s.seed,
    climb: { reached, floors, used: { ration: 0, spareHeart: 0 }, hp: floors.at(-1)!.hp[1] },
    team: { heroes: [{ build: demoBuild(s.picks) }], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } },
    floorsFull: [], rewards: { ore: 0, moonstone: 0, firstClear: [] },
  } as unknown as TowerClimbView;
  return { climb, info: FLOORS.map((f) => ({ n: f.n, mods: [], monster: f.monster, kind: MONSTERS_BY_ID[f.monster].kind })) };
}

let hud: HTMLElement | null = null;

/** Play the demo (resuming one in progress), then the story. Resolves 'done', or 'skipped' if the player skipped it. */
export async function runKnightDemo(host: DemoHost): Promise<'done' | 'skipped'> {
  if (hud) return 'skipped';
  let state = loadRun() ?? newDemo(crypto.getRandomValues(new Uint32Array(1))[0] || 1);
  saveRun(state);
  document.body.classList.add('demo-on');
  const box = document.createElement('div');
  hud = box;
  box.id = 'demo';
  box.setAttribute('aria-label', L('เดโมอัศวิน', 'Knight demo'));
  document.body.appendChild(box);
  const scene = await host.enter();
  scene.teamPanel = false;
  scene.speed = 2;
  track('demo', { act: 'start', step: state.floor + 1 });

  let ended: (how: 'done' | 'skipped') => void = () => {};
  const end = new Promise<'done' | 'skipped'>((r) => (ended = r));
  let pick: ((id: string) => void) | null = null;
  let stopped = false;

  const bar = () => {
    const skills = [STARTER.id, ...state.picks];
    const fl = Math.min(state.floor, BOSS_FLOOR) + 1;
    box.querySelector('.dm-bar')?.remove();
    box.insertAdjacentHTML('afterbegin', `<div class="dm-bar">
      <div class="dm-who"><b>${L('อัศวิน', 'The Knight')}</b> <span class="dm-floor">${L(`ชั้น ${fl}/${FLOORS.length}`, `Floor ${fl}/${FLOORS.length}`)}</span>
        <span class="dm-sk">${skills.map((id) => `<img src="${skillIcon(id)}" alt="${esc(skillName(id))}" title="${esc(skillName(id))}">`).join('')}</span></div>
      <div class="dm-ctl">
        <button type="button" class="small" data-d="speed">▶ ${scene.speed}x</button>
        <button type="button" class="small" data-d="skipfight">⏭ ${L('ข้ามไฟต์', 'Skip fight')}</button>
        <button type="button" class="small ghost" data-d="skip">${L('ข้ามเดโม', 'Skip demo')}</button>
      </div>
      <button type="button" class="dm-have" data-d="have">${L('เล่นอยู่แล้ว? เชื่อมต่อกระเป๋า', 'Already playing? Connect your wallet')}</button>
    </div>`);
  };
  const pop = (html: string) => {
    box.querySelector('.dm-pop')?.remove();
    if (html) box.insertAdjacentHTML('beforeend', `<div class="dm-pop" role="dialog" aria-modal="true">${html}</div>`);
    box.querySelector<HTMLElement>('.dm-pop button')?.focus();
  };

  const finish = (how: 'done' | 'skipped') => {
    if (stopped) return;
    stopped = true;
    markDone();
    scene.stop();
    box.remove();
    hud = null;
    document.removeEventListener('keydown', onKey, true);
    host.leave();
    track('demo', { act: 'end', kind: how, step: state.floor + 1 });
    if (how === 'skipped') {
      document.body.classList.remove('demo-on');
      ended(how);
      return;
    }
    // the story: the prologue (the real world's tale), then the Knight wakes in it; the wallet screen waits (demo-on)
    try { sessionStorage.setItem('mm.onboard.storySeen', '1'); } catch { /* private mode */ }
    void playPrologue({ startCard: false }).then(() => playStory([OUTRO])).finally(() => {
      document.body.classList.remove('demo-on');
      ended('done');
    });
  };

  // on the document: the keys work wherever the focus is (1-3 pick a skill, Space skips the fight)
  function onKey(ev: KeyboardEvent) {
    if (stopped || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const i = Number(ev.key) - 1;
    if (pick && state.offer && i >= 0 && i < state.offer.length) {
      ev.preventDefault();
      ev.stopPropagation();
      pick(state.offer[i]);
    } else if (ev.key === ' ' && !pick && !state.done) {
      ev.preventDefault();
      ev.stopPropagation();
      scene.skipFight();
    }
  }
  document.addEventListener('keydown', onKey, true);
  box.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-d],[data-k]');
    if (!b) return;
    if (b.dataset.k) {
      pick?.(b.dataset.k);
      return;
    }
    const d = b.dataset.d;
    if (d === 'speed') {
      scene.speed = scene.speed === 1 ? 2 : scene.speed === 2 ? 4 : 1;
      bar();
    } else if (d === 'skipfight') scene.skipFight();
    else if (d === 'skip' || d === 'have') finish('skipped');
    else if (d === 'story') finish('done');
  });

  void (async () => {
    let fresh = true;
    while (!stopped) {
      bar();
      if (state.done) {
        pop(`<div class="dm-card dm-defeat">
          <img class="dm-banner" src="${IMG}banner-defeat-${L('th', 'en')}.webp" alt="${L('พ่ายแพ้', 'Defeat')}">
          <p>${L(`${monName('bigslime')} กลืนอัศวินไปทั้งตัว... แต่เรื่องยังไม่จบ`, `${monName('bigslime')} swallowed the Knight whole... but the story is not over.`)}</p>
          <button type="button" class="primary dm-go" data-d="story">${L('ไปต่อ ▶', 'Continue ▶')}</button>
        </div>`);
        return;
      }
      if (state.offer) {
        const offer = state.offer;
        const cleared = state.floor + 1;
        const id = await new Promise<string>((resolve) => {
          pick = resolve;
          pop(`<div class="dm-card dm-pick">
            <h2>${L(`ผ่านชั้น ${cleared}! เลือกสกิลเพิ่ม 1 อย่าง`, `Floor ${cleared} cleared! Pick one more skill`)}</h2>
            <p>${L('อัศวินพักที่โคมไฟ เลือดเต็ม ชั้นต่อไปยากขึ้น', 'The Knight rests at the lantern and heals up. The next floor is harder.')}</p>
            <div class="dm-skills">${offer.map((k, i) => { const s = SKILL_BY_ID[k]; return `<button type="button" class="dm-skill ${s.kind}" data-k="${k}"><img src="${skillIcon(k)}" alt=""><b>${esc(L(s.th, s.en))}</b><small>${esc(L(s.thDesc, s.enDesc))}</small><kbd>${i + 1}</kbd></button>`; }).join('')}</div>
          </div>`);
        });
        pick = null;
        if (stopped) return;
        pop('');
        state = pickSkill(state, id);
        saveRun(state);
        track('demo', { act: 'pick', step: state.floor, kind: id });
        continue;
      }
      // the floor, in the Tower scene
      const ok = await scene.playDemoFloor(showOf(state, state.floor), FLOORS[state.floor].n, fresh);
      fresh = false;
      if (!ok || stopped) return;
      state = afterFloor(state);
      saveRun(state);
    }
  })();
  return end;
}
