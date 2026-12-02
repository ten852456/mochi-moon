// The landing page's first screen: real fights. The game's own engine (src/sim/combat.ts) runs bot builds in the browser
// and this file plays the events back with the heroes' own chibi art. DOM only: transforms and opacity, a fixed pool of
// pop-ups, no Phaser. It stops while the first screen is out of view or the tab is hidden.
// Display only: nothing here is saved or sent.
import { aiBuild } from '../../sim/bot';
import { simulate } from '../../sim/combat';
import { HEROES, HEROES_BY_ID } from '../../sim/heroes';
import { LINES, type Build, type CombatEvent, type CombatResult, type Line, type Side } from '../../sim/types';
import { LINE_COLORS, skillIcon } from '../art/assets';
import { reduced } from './motion';

/** the run day the bots build for: long enough for links, relics and ultimates to show */
const DAY = 7;
const TICK_MS = 100;
const SPEED = 1.15;

export interface ArenaText {
  skill(id: string, v: string): string;
  hero(id: string): string;
  ult(id: string): string;
  won: string;
}
export type Pose = 'idle' | 'cast' | 'hit';
interface FighterEls {
  root: HTMLElement;
  body: HTMLElement;
  hp: HTMLElement;
  sh: HTMLElement;
  name: HTMLElement;
  say: HTMLElement;
  pops: HTMLElement[];
  next: number;
  pose: Pose;
  poseUntil: number;
  maxHp: number;
}

const rand = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];
/** a bot's build for a hero: its own line and a random second one */
const buildFor = (hero: string, seed: number): Build => {
  const line = HEROES_BY_ID[hero].line as Line;
  return aiBuild(hero, DAY, [line, rand(LINES.filter((l) => l !== line))], seed, 'hard');
};

export class Arena {
  private f: [FighterEls, FighterEls];
  private builds: [Build, Build] | null = null;
  private fight: CombatResult | null = null;
  private i = 0;
  private clock = 0;
  private last = 0;
  private raf = 0;
  private visible = false;
  private ending = false;
  private over = 0;
  private timer = 0;
  private shots: HTMLImageElement[];
  private shot = 0;
  private band: HTMLElement;
  private io: IntersectionObserver;
  /** where the two fighters' chests are, measured when the size changes (never in the middle of a fight's frame) */
  private at: [number, number] = [0, 0];
  private atY = 0;
  private ro: ResizeObserver;
  private sync = () => this.run();

  /** poses(hero) gives the picture of each pose; the page's HTML already shows both fighters standing */
  constructor(private root: HTMLElement, private heroes: [string, string], private text: ArenaText, private poses: (hero: string) => Record<Pose, string>) {
    const el = (side: Side): FighterEls => {
      const r = root.querySelector<HTMLElement>(`.ar-f[data-side="${side}"]`)!;
      const q = (s: string) => r.querySelector<HTMLElement>(s)!;
      return {
        root: r, body: q('.ar-body'), hp: q('.ar-hp i'), sh: q('.ar-hp u'), name: q('.ar-name'), say: q('.ar-say'),
        pops: [...r.querySelectorAll<HTMLElement>('.ar-pop')], next: 0, pose: 'idle', poseUntil: 0, maxHp: 1,
      };
    };
    this.f = [el(0), el(1)];
    this.shots = [...root.querySelectorAll<HTMLImageElement>('.ar-shot')];
    this.band = root.querySelector<HTMLElement>('.ar-band')!;
    this.io = new IntersectionObserver((es) => {
      this.visible = es[es.length - 1].isIntersecting;
      this.run();
    });
    this.io.observe(root);
    this.ro = new ResizeObserver(() => {
      const mid = (r: HTMLElement) => r.offsetLeft + r.offsetWidth / 2;
      this.at = [mid(this.f[0].root), mid(this.f[1].root)];
      this.atY = this.f[0].root.offsetTop + this.f[0].root.offsetHeight * 0.62;
    });
    this.ro.observe(root);
    document.addEventListener('visibilitychange', this.sync);
    if (reduced()) this.dress();
    else this.queue(heroes[0], heroes[1]);
  }

  /** the visitor picks who fights on the left: a new fight starts at once (reduced motion: only the picture changes) */
  pick(hero: string) {
    const foe = this.heroes[1] !== hero ? this.heroes[1] : this.foeFor(hero);
    if (reduced()) {
      this.heroes = [hero, foe];
      this.dress();
    } else this.queue(hero, foe);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.io.disconnect();
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.sync);
  }

  private foeFor(hero: string) {
    return rand(HEROES.map((h) => h.id).filter((h) => h !== hero && h !== this.heroes[1]));
  }

  /** two builds and the fight, each in its own short task so none of them holds the page */
  private queue(a: string, b: string) {
    clearTimeout(this.timer);
    this.fight = null;
    this.heroes = [a, b];
    this.dress();
    const seed = Math.floor(Math.random() * 2 ** 31);
    const later = (fn: () => void, ms = 60) => (this.timer = window.setTimeout(fn, ms));
    later(() => {
      const A = buildFor(a, seed);
      later(() => {
        const B = buildFor(b, seed ^ 0x5bd1e995);
        later(() => {
          this.builds = [A, B];
          this.fight = simulate(A, B, seed, DAY);
          this.i = 0;
          // the first seconds of a fight are only cooldowns: start just before the first blow
          const first = this.fight.events.find((e) => e.type === 'cast' || e.type === 'damage' || e.type === 'ult');
          this.clock = (first?.t ?? 0) * TICK_MS - 350;
          this.ending = false;
          this.f[0].maxHp = this.fight.maxHp[0];
          this.f[1].maxHp = this.fight.maxHp[1];
          this.bars(this.fight.init);
          this.run();
        });
      });
    }, 250);
  }

  private dress() {
    // nothing of the fight before stays on the new fighters
    for (const el of [...this.f.flatMap((f) => [f.say, f.body, ...f.pops]), ...this.shots, this.band]) for (const a of el.getAnimations()) a.cancel();
    for (const s of [0, 1] as Side[]) {
      const f = this.f[s];
      const h = this.heroes[s];
      const pics = this.poses(h);
      for (const img of f.body.querySelectorAll<HTMLImageElement>('img')) {
        const src = pics[img.dataset.pose as Pose];
        if (img.getAttribute('src') !== src) img.src = src;
      }
      f.name.textContent = this.text.hero(h);
      f.root.classList.remove('ko', 'won');
      f.root.style.setProperty('--line', LINE_COLORS[HEROES_BY_ID[h].line as keyof typeof LINE_COLORS]);
      this.setPose(f, 'idle');
      f.hp.style.transform = 'scaleX(1)';
      f.sh.style.transform = 'scaleX(0)';
    }
    this.root.dispatchEvent(new CustomEvent('arena-heroes', { detail: this.heroes }));
  }

  /** play only while the fight is on screen */
  private run() {
    cancelAnimationFrame(this.raf);
    const seen = this.visible && !document.hidden;
    this.root.classList.toggle('paused', !seen);
    if (!seen || !this.fight || reduced()) return;
    this.last = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.max(0, Math.min(100, t - this.last));
      this.last = t;
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frame(dt: number) {
    const fight = this.fight;
    if (!fight) return;
    this.clock += dt * SPEED;
    for (const f of this.f) if (f.pose !== 'idle' && this.clock > f.poseUntil) this.setPose(f, 'idle');
    while (this.i < fight.events.length && fight.events[this.i].t * TICK_MS <= this.clock) this.show(fight.events[this.i++]);
    if (this.ending && this.clock > this.over) {
      // the left hero stays; a new opponent walks in
      this.ending = false;
      this.queue(this.heroes[0], this.foeFor(this.heroes[0]));
    }
  }

  private show(e: CombatEvent) {
    this.bars(e.s);
    if (e.type === 'cast') {
      const f = this.f[e.side];
      const dir = e.side ? -1 : 1;
      this.say(f, this.text.skill(e.skill, this.builds![e.side].skills[e.idx]?.v ?? ''));
      this.setPose(f, 'cast', 420);
      f.body.animate([{ transform: 'none' }, { transform: `translateX(${dir * 12}%) rotate(${dir * 4}deg)`, offset: 0.35 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
      this.fly(e.skill, e.side);
    } else if (e.type === 'damage') {
      const f = this.f[e.side];
      if (e.amount + e.blocked <= 0) return;
      this.pop(f, `-${e.amount + e.blocked}`, e.amount <= 0 ? 'sh' : e.kind === 'burn' || e.kind === 'poison' ? e.kind : 'dmg');
      if (e.amount > f.maxHp * 0.04) {
        const dir = e.side ? 1 : -1;
        this.setPose(f, 'hit', 260);
        f.body.animate([{ transform: 'none' }, { transform: `translateX(${dir * 7}%) rotate(${dir * 4}deg)`, offset: 0.3 }, { transform: 'none' }], { duration: 280, easing: 'ease-out' });
      }
    } else if (e.type === 'heal') {
      if (e.amount > 0) this.pop(this.f[e.side], `+${e.amount}`, 'heal');
    } else if (e.type === 'shield') {
      if (e.amount > 0) this.pop(this.f[e.side], `+${e.amount}`, 'sh');
    } else if (e.type === 'ult') {
      this.band.textContent = this.text.ult(e.hero);
      this.band.style.setProperty('--line', LINE_COLORS[HEROES_BY_ID[e.hero].line as keyof typeof LINE_COLORS]);
      this.band.animate(
        [{ opacity: 0, transform: 'translateX(-30%) skewX(-12deg)' }, { opacity: 1, transform: 'translateX(0) skewX(-12deg)', offset: 0.15 }, { opacity: 1, transform: 'translateX(2%) skewX(-12deg)', offset: 0.8 }, { opacity: 0, transform: 'translateX(25%) skewX(-12deg)' }],
        { duration: 1200, easing: 'ease-out' },
      );
      const f = this.f[e.side];
      this.setPose(f, 'cast', 900);
      f.body.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)', offset: 0.3 }, { transform: 'scale(1)' }], { duration: 900, easing: 'ease-out' });
    } else if (e.type === 'end') {
      if (e.winner !== -1) {
        this.f[1 - e.winner].root.classList.add('ko');
        this.f[e.winner].root.classList.add('won');
        this.say(this.f[e.winner], this.text.won);
      }
      this.ending = true;
      this.over = this.clock + 2600;
    }
  }

  private bars(s: { hp: [number, number]; sh: [number, number] }) {
    const part = (n: number, max: number) => `scaleX(${Math.max(0, Math.min(1, n / max)).toFixed(3)})`;
    for (const n of [0, 1] as Side[]) {
      const f = this.f[n];
      f.hp.style.transform = part(s.hp[n], f.maxHp);
      f.sh.style.transform = part(s.sh[n], f.maxHp);
    }
  }

  private setPose(f: FighterEls, pose: Pose, ms = 0) {
    f.poseUntil = this.clock + ms;
    if (f.pose === pose) return;
    f.pose = pose;
    f.body.dataset.pose = pose;
  }

  private say(f: FighterEls, text: string) {
    f.say.textContent = text;
    f.say.animate(
      [{ opacity: 0, transform: 'translate(-50%, 8px) scale(0.9)' }, { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.15 }, { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.75 }, { opacity: 0, transform: 'translate(-50%, -6px)' }],
      { duration: 1100 },
    );
  }

  private pop(f: FighterEls, text: string, cls: string) {
    const p = f.pops[f.next];
    f.next = (f.next + 1) % f.pops.length;
    p.textContent = text;
    p.className = `ar-pop ${cls}`;
    const x = Math.round(Math.random() * 60 - 30);
    p.animate(
      [{ opacity: 0, transform: `translate(${x}px, 10px) scale(0.7)` }, { opacity: 1, transform: `translate(${x}px, -14px) scale(1.15)`, offset: 0.18 }, { opacity: 1, transform: `translate(${x}px, -30px)`, offset: 0.65 }, { opacity: 0, transform: `translate(${x}px, -52px)` }],
      { duration: 950, easing: 'ease-out' },
    );
  }

  /** the skill's badge flies from its caster to the other side */
  private fly(id: string, side: Side) {
    const img = this.shots[this.shot];
    this.shot = (this.shot + 1) % this.shots.length;
    img.src = skillIcon(id);
    const a = this.at[side];
    const b = this.at[1 - side];
    const y = this.atY;
    img.animate(
      [{ opacity: 0, transform: `translate(${a}px, ${y}px) scale(0.5)` }, { opacity: 1, transform: `translate(${a + (b - a) * 0.15}px, ${y - 18}px)`, offset: 0.2 }, { opacity: 1, transform: `translate(${(a + b) / 2}px, ${y - 34}px)`, offset: 0.6 }, { opacity: 0, transform: `translate(${b}px, ${y}px) scale(0.7)` }],
      { duration: 560 },
    );
  }
}
