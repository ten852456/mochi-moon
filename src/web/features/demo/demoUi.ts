/**
 * The Knight demo's screen (demoSim.ts has the rules): the game's real Tower scene (towerScene.ts), full screen, with
 * the Knight alone. He walks up to the Tower, a pop-up offers a skill before each of floors 1-4, then Big Mama Slime's
 * cut-scene (the garden zone's intro) and her fight, which ends with her Body Slam. Under the scene, the arena's skill
 * queue (hud.css: cooldown rings, the next skill glows, a used skill pops) with his portrait and HP. The page that
 * hosts it (ui.ts) puts the Tower scene on screen (`DemoHost`). Starts at once for a new player (no question first);
 * "I already play: connect my wallet" is always there. Every skill shows the game's tooltip (ui.ts tipFor `k:<id>`).
 * The fights play to the arena's battle music, Big Mama Slime's to the Tower's summit piece (its hardest). When the Knight falls the screen fades to black and the story starts.
 * Plays with no wallet, no account, no server call and no transaction. Its state lives in sessionStorage
 * (`mm.demo.run`, cleared at the end): a reload continues the demo, nothing of it ever reaches the real game.
 *
 * Ends with the Knight's fall, a fade to black, then the story (the prologue), then resolves: the caller goes on to the
 * wallet onboarding.
 */
import { L } from '../../../shared/i18n';
import { playPrologue, replayZone } from '../story/story';
import type { TowerScene, ClimbShow } from '../tower/towerScene';
import type { TowerClimbView } from '../../app/api';
import { skillIcon, LINE_COLORS, type LineIconId } from '../../art/assets';
import { portraitSVG } from '../fight/hud';
import { track } from '../../app/track';
import { music, musicSting } from '../../art/audio';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { SKILLS, nodeOf } from '../../../sim/skills';
import { TOWER_DAY, TOWER_FLOORS } from '../../../sim/tower';
import type { TowerFightOut } from '../../../sim/towerFight';
import { BOSS_FLOOR, FLOORS, SKILL_BY_ID, STARTER, afterFloor, demoBuild, demoRewards, fightFloor, fightOut, floorLog, newDemo, pickSkill, picksFor, validDemo, type DemoState } from './demoSim';
import './demo.css';

const RUN_KEY = 'mm.demo.run';
/** the demo was played to the end (or skipped) in this browser: a UX mark only, never progress */
export const DEMO_DONE_KEY = 'mm.onboard.demoDone';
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

/** what the game page gives the demo: the Tower scene on screen, and the way back */
export interface DemoHost {
  enter(): Promise<TowerScene>;
  leave(): void;
}

const skillName = (id: string) => { const k = SKILL_BY_ID[id]; return k ? L(k.th, k.en) : id; };
const monName = (id: string) => { const m = MONSTERS_BY_ID[id]; return m ? L(m.name.th, m.name.en) : id; };
const lineColor = (id: string) => LINE_COLORS[(SKILLS[id]?.line ?? 'none') as LineIconId] ?? '#c6c1e8';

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
  private koDone = false;
  /** the red danger layers over the scene: a vignette that deepens as his HP drops, and a flash on every hit */
  private danger: HTMLElement;
  private flash: HTMLElement;
  /** the Knight's HP has just hit 0 (the demo's defeat begins) */
  onKo: () => void = () => {};
  constructor(box: HTMLElement, private scene: TowerScene) {
    // on the page, not in the demo's box: they stay through the fall's words (the box hides then), under the black
    this.danger = document.createElement('div');
    this.danger.className = 'dm-danger';
    this.flash = document.createElement('div');
    this.flash.className = 'dm-flash';
    for (const el of [this.danger, this.flash]) { el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
    box.insertAdjacentHTML('beforeend', `<div class="dm-knight">
      <div class="dm-por">${portraitSVG('knight', 0)}</div>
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
      .map((id) => `<span class="fq" style="--c:${lineColor(id)};--p:1" data-tip="k:${id}"><img src="${skillIcon(id)}" alt="${esc(skillName(id))}"></span>`)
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
    this.koDone = false;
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
  /** the demo is over: the red layers go too */
  dispose() {
    this.stop();
    this.danger.remove();
    this.flash.remove();
  }
  private paintHp(hp: number, sh: number, max: number) {
    const m = Math.max(1, max);
    (this.el.querySelector('.dm-hp') as HTMLElement).style.width = `${Math.max(0, Math.min(100, (100 * hp) / m))}%`;
    (this.el.querySelector('.dm-sh') as HTMLElement).style.width = `${Math.max(0, Math.min(100, (100 * sh) / m))}%`;
    this.el.querySelector('.dm-hpt')!.textContent = `${Math.max(0, hp)} / ${m}${sh > 0 ? ` · 🛡${sh}` : ''}`;
    this.el.classList.toggle('low', hp > 0 && hp < m * 0.25);
    // the vignette: nothing at full HP, deep red near 0 (and a heartbeat under 25 %)
    const lost = 1 - Math.max(0, Math.min(1, hp / m));
    this.danger.style.setProperty('--d', (lost * lost * 0.85).toFixed(3));
    this.danger.classList.toggle('beat', hp > 0 && hp < m * 0.25);
  }
  /** a hit on the Knight: a red flash as strong as the hit (his fall: the strongest, and it stays) */
  private hurt(share: number, ko: boolean) {
    const f = this.flash;
    f.style.setProperty('--f', (ko ? 0.75 : Math.min(0.5, 0.12 + share * 2.2)).toFixed(3));
    f.classList.remove('on', 'ko');
    void f.offsetWidth;
    f.classList.add(ko ? 'ko' : 'on');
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
      if (e.type === 'damage' && e.w === 0 && e.amount > 0) {
        const ko = e.s.hp[0] <= 0;
        this.hurt(e.amount / Math.max(1, res.maxHp[0]), ko);
        if (ko && !this.koDone) { this.koDone = true; this.onKo(); }
      }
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
  scene.plainLook = true;
  scene.demoMusic = 'battle';
  track('demo', { act: 'start', step: state.floor + 1 });

  let ended: (how: 'done' | 'skipped') => void = () => {};
  const end = new Promise<'done' | 'skipped'>((r) => (ended = r));
  let pick: ((id: string) => void) | null = null;
  let stopped = false;

  box.insertAdjacentHTML('afterbegin', `<div class="dm-top"><span class="dm-floor"></span>
    <button type="button" class="dm-have" data-d="have">${L('เล่นอยู่แล้ว? เชื่อมต่อกระเป๋า', 'Already playing? Connect your wallet')}</button></div>`);
  const bar = new KnightBar(box, scene);
  // his fall: the music stops for the defeat sting (no loop after it: the story follows) and the scene drains of colour
  bar.onKo = () => {
    musicSting('defeat', { over: scene.demoMusic ?? 'tower_summit', resume: false });
    document.body.classList.add('dm-lost');
  };
  const floorTag = () => {
    const f = FLOORS[state.floor];
    box.querySelector('.dm-floor')!.textContent = state.floor === 0 && !state.picks.length
      ? L('หอคอยแห่งจันทร์', 'The Moon Tower')
      : L(`ชั้น ${f.n}/${TOWER_FLOORS} · ${monName(f.monster)}`, `Floor ${f.n}/${TOWER_FLOORS} · ${monName(f.monster)}`);
  };
  const pop = (html: string) => {
    box.querySelector('.dm-pop')?.remove();
    if (html) box.insertAdjacentHTML('beforeend', `<div class="dm-pop" role="dialog" aria-modal="true">${html}</div>`);
    // the pick card itself takes the focus, not its first skill: no skill looks chosen before a tap (owner 2026-12-17:
    // no keyboard highlight or selection of skills in the demo); other cards focus their button
    const card = box.querySelector<HTMLElement>('.dm-pop .dm-pick');
    if (card) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    } else box.querySelector<HTMLElement>('.dm-pop button')?.focus();
  };

  // the demo's last screen: what this run earned (demoRewards), and that it stays in the demo
const rewardsHTML = (r: { cleared: number[]; coins: number; skills: string[] }) => `<div class="dm-got" aria-label="${L('รางวัลจากเดโม', 'Demo rewards')}">
  <h3>${L('รางวัลจากการผจญภัยนี้', 'Rewards from this run')}</h3>
  <div class="dm-got-row"><span class="dm-got-coin"><i aria-hidden="true">🪙</i><b>${r.coins}</b> ${L('เหรียญ', 'coins')}</span><span>${r.cleared.length ? L(`ผ่าน ${r.cleared.length} ชั้น (F${r.cleared[0]}–F${r.cleared[r.cleared.length - 1]})`, `${r.cleared.length} floor${r.cleared.length > 1 ? 's' : ''} cleared (F${r.cleared[0]}–F${r.cleared[r.cleared.length - 1]})`) : L('ยังไม่ผ่านชั้นไหน', 'No floor cleared')}</span></div>
  <div class="dm-got-skills">${r.skills.map((k) => `<span><img src="${skillIcon(k)}" alt="">${esc(skillName(k))}</span>`).join('')}</div>
  <em>${L('ของในเดโมอยู่ในเดโมเท่านั้น เกมจริงเริ่มใหม่ของคุณเอง', 'Demo rewards stay in the demo: your own game starts fresh.')}</em>
</div>`;

// the fall: black over the scene (under the story's layer), kept until the story ends
  const dark = document.createElement('div');
  dark.className = 'dm-dark';
  const finish = (how: 'done' | 'skipped') => {
    if (stopped) return;
    stopped = true;
    markDone();
    bar.dispose();
    scene.stop();
    scene.demoMusic = undefined;
    scene.plainLook = false;
    box.remove();
    hud = null;
    document.removeEventListener('keydown', onKey, true);
    host.leave();
    track('demo', { act: 'end', kind: how, step: state.floor + 1 });
    document.body.classList.remove('dm-lost');
    if (how === 'skipped') {
      document.body.classList.remove('demo-on');
      ended(how);
      return;
    }
    // the story: the prologue (the real world's tale) over the black; the wallet screen waits (demo-on)
    try { sessionStorage.setItem('mm.onboard.storySeen', '1'); } catch { /* private mode */ }
    void playPrologue({ startCard: false }).finally(() => {
      dark.classList.add('out');
      setTimeout(() => dark.remove(), 600);
      document.body.classList.remove('demo-on');
      ended('done');
    });
  };

  // skills are picked by tap or click only (owner 2026-12-17): the number keys select nothing and highlight nothing.
  // While the pick card is up they are still kept from the game underneath (its own shortcuts).
  function onKey(ev: KeyboardEvent) {
    if (stopped || !pick || !state.offer || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (/^[0-9]$/.test(ev.key)) {
      ev.preventDefault();
      ev.stopPropagation();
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
        // the Knight fell: a moment on his stone, then the words, then a slow fade to black, then the story
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        document.body.classList.add('dm-lost');
        await wait(1200);
        if (stopped) return;
        const fall = document.createElement('div');
        fall.className = 'dm-fall';
        fall.setAttribute('role', 'status');
        fall.innerHTML = `<b>${L('อัศวินล้มลงแล้ว…', 'The Knight has fallen…')}</b>
          <span>${L('แม่สไลม์ยักษ์แข็งแกร่งเกินกว่าที่ใครคนเดียวจะรับไหว', 'Big Mama Slime was too strong for one hero alone.')}</span>
          ${rewardsHTML(demoRewards(state))}
          <small>${L('แต่เรื่องราวของหอคอยแห่งจันทร์ เพิ่งเริ่มต้นเท่านั้น', 'But the story of the Moon Tower is only beginning.')}</small>`;
        document.body.appendChild(fall);
        box.classList.add('dm-quiet');
        await wait(4500); // long enough to read what the run earned
        if (stopped) { fall.remove(); return; }
        document.body.appendChild(dark);
        await wait(3600);
        fall.classList.add('out');
        await wait(1000);
        fall.remove();
        document.body.classList.remove('dm-lost');
        finish('done');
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
            <div class="dm-skills">${offer.map((k) => { const s = SKILL_BY_ID[k]; return `<button type="button" class="dm-skill ${s.kind}" data-k="${k}" data-tip="k:${k}" tabindex="-1"><img src="${skillIcon(k)}" alt=""><b>${esc(L(s.th, s.en))}</b><small>${esc(L(s.thDesc, s.enDesc))}</small></button>`; }).join('')}</div>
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
      // her fight: the Tower's summit piece (brass, choir, distorted guitars, war drums) in place of the arena's battle;
      // asked for before her cut-scene, so the music the story hands back to is already hers
      scene.demoMusic = f === BOSS_FLOOR ? 'tower_summit' : 'battle';
      music(scene.demoMusic);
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
