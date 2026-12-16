/**
 * The Knight demo's screen (demoSim.ts has the rules): the game's real Tower scene (towerScene.ts), full screen, with
 * the Knight alone. He walks up to the Tower, a pop-up offers a skill before each of floors 1-4, then Big Mama Slime's
 * cut-scene (the garden zone's intro) and her fight, which ends with her Body Slam. Under the scene, the arena's skill
 * queue (hud.css: cooldown rings, the next skill glows, a used skill pops) with his portrait and HP. The page that
 * hosts it (ui.ts) puts the Tower scene on screen (`DemoHost`). Starts at once for a new player (no question first);
 * "I already play: connect my wallet" is always there.
 * Plays with no wallet, no account, no server call and no transaction. Its state lives in sessionStorage
 * (`mm.demo.run`, cleared at the end): a reload continues the demo, nothing of it ever reaches the real game.
 *
 * Ends with the defeat, then the story (the prologue, framed as the Knight waking in the real world of Mochi Moon),
 * then resolves: the caller goes on to the wallet onboarding.
 */
import { L } from '../../../shared/i18n';
import { playPrologue, playStory, replayZone } from '../story/story';
import type { Panel } from '../story/storyData';
import type { TowerScene, ClimbShow } from '../tower/towerScene';
import type { TowerClimbView } from '../../app/api';
import { skillIcon, LINE_COLORS, type LineIconId } from '../../art/assets';
import { myLook } from '../../art/chibi';
import { portraitSVG } from '../fight/hud';
import { track } from '../../app/track';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { SKILLS, nodeOf } from '../../../sim/skills';
import { hashSeed } from '../../../sim/rng';
import { TOWER_DAY } from '../../../sim/tower';
import type { TowerFightOut } from '../../../sim/towerFight';
import { BOSS_FLOOR, FLOORS, SKILL_BY_ID, STARTER, afterFloor, demoBuild, fightFloor, fightOut, floorLog, newDemo, pickSkill, picksFor, validDemo, type DemoState } from './demoSim';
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
const lineColor = (id: string) => LINE_COLORS[(SKILLS[id]?.line ?? 'none') as LineIconId] ?? '#c6c1e8';
const knightLook = () => myLook('knight', hashSeed(HEROES_BY_ID.knight?.name ?? 'knight', 'knight'));

/** the climb as the Tower scene shows it: floors 1 … f+1, each with the skills the Knight had then */
function showOf(s: DemoState, f: number, last?: TowerFightOut): ClimbShow {
  const floors = Array.from({ length: f + 1 }, (_, i) => floorLog(i, picksFor(i, s.picks), i === f ? last : undefined));
  const reached = floors.filter((x) => x.cleared).length;
  const climb = {
    day: TOWER_DAY, counted: false, seed: s.seed,
    climb: { reached, floors, used: { ration: 0, spareHeart: 0 }, hp: floors.at(-1)!.hp[1] },
    team: { heroes: [{ build: demoBuild(picksFor(f, s.picks)) }], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } },
    floorsFull: [], rewards: { ore: 0, moonstone: 0, firstClear: [] },
  } as unknown as TowerClimbView;
  return { climb, info: FLOORS.map((x) => ({ n: x.n, mods: [], monster: x.monster, kind: MONSTERS_BY_ID[x.monster].kind })) };
}
/** before any floor: the Tower from outside, nothing played */
function emptyShow(s: DemoState): ClimbShow {
  const sh = showOf(s, 0);
  sh.climb = { ...sh.climb, climb: { ...sh.climb.climb, floors: [], reached: 0 } };
  return sh;
}

/** the Knight's card under the scene: the arena's skill queue (cooldown rings) with his portrait and HP */
class KnightBar {
  private el: HTMLElement;
  private res: TowerFightOut | null = null;
  private skills: string[] = [];
  /** per skill: the ticks it is cast at in this fight */
  private casts: number[][] = [];
  private ei = 0;
  private started = false;
  private next = -1;
  private raf = 0;
  constructor(box: HTMLElement, private scene: TowerScene) {
    box.insertAdjacentHTML('beforeend', `<div class="dm-knight">
      <div class="dm-por">${portraitSVG('knight', knightLook())}</div>
      <div class="dm-kmain">
        <div class="dm-kname"><b>${L('อัศวิน', 'The Knight')}</b><span class="dm-used" aria-live="polite"></span></div>
        <div class="dm-hpw"><i class="dm-hp"></i><i class="dm-sh"></i><span class="dm-hpt"></span></div>
        <div class="fh-qw s0"><span class="fh-ql"></span><div class="fh-q"></div></div>
      </div>
    </div>`);
    this.el = box.querySelector('.dm-knight')!;
  }
  /** the skills he has now (between fights: full rings, nothing next) */
  setSkills(skills: string[], hp?: { hp: number; max: number }) {
    this.skills = skills;
    this.el.querySelector('.fh-q')!.innerHTML = skills
      .map((id) => `<span class="fq" style="--c:${lineColor(id)};--p:1" title="${esc(skillName(id))}"><img src="${skillIcon(id)}" alt="${esc(skillName(id))}"></span>`)
      .join('');
    this.el.querySelector('.fh-ql')!.textContent = L('สกิลของอัศวิน', "The Knight's skills");
    if (hp) this.paintHp(hp.hp, 0, hp.max);
  }
  /** a fight starts: its casts drive the rings */
  watch(res: TowerFightOut, skills: string[]) {
    this.setSkills(skills, { hp: res.maxHp[0], max: res.maxHp[0] });
    this.res = res;
    this.casts = skills.map((_, i) => res.events.filter((e) => e.type === 'cast' && e.w === 0 && e.idx === i && !e.echo).map((e) => e.t));
    this.ei = 0;
    this.started = false;
    this.next = -1;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      this.paint();
      if (this.res) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop() {
    this.res = null;
    cancelAnimationFrame(this.raf);
  }
  private paintHp(hp: number, sh: number, max: number) {
    const m = Math.max(1, max);
    (this.el.querySelector('.dm-hp') as HTMLElement).style.width = `${Math.max(0, Math.min(100, (100 * hp) / m))}%`;
    (this.el.querySelector('.dm-sh') as HTMLElement).style.width = `${Math.max(0, Math.min(100, (100 * sh) / m))}%`;
    this.el.querySelector('.dm-hpt')!.textContent = `${Math.max(0, hp)} / ${m}${sh > 0 ? ` · 🛡${sh}` : ''}`;
    this.el.classList.toggle('low', hp > 0 && hp < m * 0.25);
  }
  private paint() {
    const res = this.res;
    if (!res) return;
    const at = this.scene.fightAt;
    const evs = res.events;
    if (!at) {
      // not started yet (the walk-in), or over: its last state stays
      if (this.started) {
        const last = evs.at(-1);
        if (last) this.paintHp(last.s.hp[0], last.s.sh[0], res.maxHp[0]);
        this.stop();
      }
      return;
    }
    this.started = true;
    const clock = at.clock;
    const q = this.el.querySelector('.fh-q')!;
    let fired = -1;
    // as far as the scene has played (it holds on a boss's ultimate cut-scene while its clock stands past it)
    while (this.ei < Math.min(evs.length, at.played)) {
      const e = evs[this.ei++];
      if (e.type === 'cast' && e.w === 0 && !e.echo) fired = e.idx;
    }
    const now = evs[Math.max(0, this.ei - 1)];
    if (now) this.paintHp(now.s.hp[0], now.s.sh[0], res.maxHp[0]);
    let next = -1;
    let best = Infinity;
    this.skills.forEach((id, i) => {
      const ts = this.casts[i];
      const prev = [...ts].reverse().find((t) => t <= clock) ?? 0;
      const nx = ts.find((t) => t > clock);
      const span = nx !== undefined ? nx - prev : Math.max(1, nodeOf({ id, v: '' }).cd * 10);
      const p = Math.max(0, Math.min(1, (clock - prev) / Math.max(1, span)));
      (q.children[i] as HTMLElement | undefined)?.style.setProperty('--p', p.toFixed(3));
      const left = nx !== undefined ? nx - clock : Infinity;
      if (left < best) { best = left; next = i; }
    });
    if (next !== this.next) {
      if (this.next >= 0) q.children[this.next]?.classList.remove('next');
      if (next >= 0) q.children[next]?.classList.add('next');
      this.next = next;
      this.el.querySelector('.fh-ql')!.innerHTML = next >= 0 ? `${L('สกิลของอัศวิน', "The Knight's skills")} · <b>${L('ถัดไป', 'next')}: ${esc(skillName(this.skills[next]))}</b>` : L('สกิลของอัศวิน', "The Knight's skills");
    }
    if (fired >= 0) {
      const el = q.children[fired] as HTMLElement | undefined;
      if (el) {
        el.classList.remove('fire');
        void el.offsetWidth;
        el.classList.add('fire');
      }
      const used = this.el.querySelector<HTMLElement>('.dm-used')!;
      used.textContent = L(`ใช้ ${skillName(this.skills[fired])}!`, `Uses ${skillName(this.skills[fired])}!`);
      used.classList.remove('on');
      void used.offsetWidth;
      used.classList.add('on');
    }
  }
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
  track('demo', { act: 'start', step: state.floor + 1 });

  let ended: (how: 'done' | 'skipped') => void = () => {};
  const end = new Promise<'done' | 'skipped'>((r) => (ended = r));
  let pick: ((id: string) => void) | null = null;
  let stopped = false;

  box.insertAdjacentHTML('afterbegin', `<div class="dm-top"><span class="dm-floor"></span>
    <button type="button" class="dm-have" data-d="have">${L('เล่นอยู่แล้ว? เชื่อมต่อกระเป๋า', 'Already playing? Connect your wallet')}</button></div>`);
  const bar = new KnightBar(box, scene);
  const floorTag = () => {
    const f = FLOORS[state.floor];
    box.querySelector('.dm-floor')!.textContent = state.floor === 0 && !state.picks.length
      ? L('หอคอยแห่งจันทร์', 'The Moon Tower')
      : L(`ชั้น ${f.n}/${FLOORS.length} · ${monName(f.monster)}`, `Floor ${f.n}/${FLOORS.length} · ${monName(f.monster)}`);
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
    bar.stop();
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

  // on the document: the keys work wherever the focus is (1-3 pick a skill)
  function onKey(ev: KeyboardEvent) {
    if (stopped || !pick || !state.offer || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const i = Number(ev.key) - 1;
    if (i >= 0 && i < state.offer.length) {
      ev.preventDefault();
      ev.stopPropagation();
      pick(state.offer[i]);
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
    if (b.dataset.d === 'have') finish('skipped');
    else if (b.dataset.d === 'story') finish('done');
  });

  void (async () => {
    // a new demo: the Knight walks up to the Tower first
    let fresh = true;
    floorTag();
    const maxHp = fightFloor(0, []).maxHp[0];
    bar.setSkills([STARTER.id, ...state.picks], { hp: maxHp, max: maxHp });
    if (state.floor === 0 && !state.picks.length) {
      if (!(await scene.demoApproach(emptyShow(state), demoBuild([]))) || stopped) return;
    }
    while (!stopped) {
      floorTag();
      if (state.done) {
        pop(`<div class="dm-card dm-defeat">
          <img class="dm-banner" src="${IMG}banner-defeat-${L('th', 'en')}.webp" alt="${L('พ่ายแพ้', 'Defeat')}">
          <p>${L(`${monName('bigslime')} ทับอัศวินทั้งตัว... แต่เรื่องยังไม่จบ`, `${monName('bigslime')} flattened the Knight with her Body Slam... but the story is not over.`)}</p>
          <button type="button" class="primary dm-go" data-d="story">${L('ไปต่อ ▶', 'Continue ▶')}</button>
        </div>`);
        return;
      }
      if (state.offer) {
        const offer = state.offer;
        const first = state.floor === 0;
        const id = await new Promise<string>((resolve) => {
          pick = resolve;
          pop(`<div class="dm-card dm-pick">
            <h2>${first ? L('ก่อนเข้าหอคอย เลือกสกิลเพิ่ม 1 อย่าง', 'Before the Tower: pick one more skill') : L(`ผ่านชั้น ${state.floor}! เลือกสกิลเพิ่ม 1 อย่าง`, `Floor ${state.floor} cleared! Pick one more skill`)}</h2>
            <p>${first ? L(`อัศวินมี "${skillName(STARTER.id)}" อยู่แล้ว`, `The Knight already has ${skillName(STARTER.id)}.`) : L('อัศวินพักที่โคมไฟ เลือดเต็ม ชั้นต่อไปยากขึ้น', 'The Knight rests at the lantern and heals up. The next floor is harder.')}</p>
            <div class="dm-skills">${offer.map((k, i) => { const s = SKILL_BY_ID[k]; return `<button type="button" class="dm-skill ${s.kind}" data-k="${k}"><img src="${skillIcon(k)}" alt=""><b>${esc(L(s.th, s.en))}</b><small>${esc(L(s.thDesc, s.enDesc))}</small><kbd>${i + 1}</kbd></button>`; }).join('')}</div>
          </div>`);
        });
        pick = null;
        if (stopped) return;
        pop('');
        state = pickSkill(state, id);
        saveRun(state);
        bar.setSkills([STARTER.id, ...state.picks]);
        track('demo', { act: 'pick', step: state.floor + 1, kind: id });
        continue;
      }
      const f = state.floor;
      const picks = picksFor(f, state.picks);
      const res = fightOut(f, picks);
      if (f === BOSS_FLOOR) {
        // her cut-scene: the garden zone's intro (Big Mama Slime rules it); the demo's own bar waits under it
        box.classList.add('dm-quiet');
        await replayZone('garden');
        box.classList.remove('dm-quiet');
        if (stopped) return;
      }
      const skills = [STARTER.id, ...picks];
      const watching = scene.playDemoFloor(showOf(state, f, res), FLOORS[f].n, res, fresh);
      bar.watch(res, skills);
      const ok = await watching;
      fresh = false;
      if (!ok || stopped) return;
      state = afterFloor(state);
      saveRun(state);
    }
  })();
  return end;
}
