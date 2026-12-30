/**
 * The fight HUD in HTML on and around the arena canvas (design board "Fight" / "Fight-desk", 2026-12-01; the HP bars
 * lie on the arena's top edge, just over the fighters, since 2026-12-02):
 * - per fighter: portrait, name, HP bar with the shield on the bar, HP text, status chips (icon + word + value +
 *   countdown ring; buffs in a gold frame, debuffs in the line colour with ▼). Tap / hover a chip for its explain card.
 * - the clock between them, a beating heart when our fighter is under 25% HP
 * - both skill queues (cooldown rings, the next skill to fire glows gold)
 * - a live "what happened" feed: the last few casts with what they did, DoT ticks, ultimates
 * - the ultimate cut-in over the arena
 *
 * The scene (combatScene.ts) feeds it: begin() once per fight, event() for every event, frame() every frame.
 * Nothing here decides anything: it only shows the replay. Painting is throttled (bars on change, rings ~15 Hz)
 * and only touches transforms, opacity and a few CSS variables, so it stays cheap on low-end phones.
 * The DOM comes from fightHudHTML() inside the fight screen; render() may rebuild it any time, so every paint
 * looks its elements up again when they were replaced.
 */
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID, ultPow } from '../../../sim/heroes';
import { SKILLS, nodeOf } from '../../../sim/skills';
import type { Team } from '../../../sim/pick/board';
import { fireCell, hexBoard } from '../../pick/hexView';
import type { Build, CombatEvent, Fx, Side } from '../../../sim/types';
import { lookKey, renderChibi, rollLook } from '../../art/chibi';
import { skillIcon, SKILL_ICON_IDS } from '../../art/assets';
import { esc } from '../../ui/html';
import { STATUS, statusIcon, skillName, type StatusId } from './statusInfo';
import { LINE_HEX } from './skillStrip';
import './hud.css';

const ICONS = new Set<string>(SKILL_ICON_IDS);
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const lineColor = (id: string) => hex(LINE_HEX[SKILLS[id]?.line ?? 'none'] ?? 0xc6c1e8);
const sIcon = (id: string) => (ICONS.has(id) ? skillIcon(id) : '');
const secs = (ticks: number) => (Math.max(0, ticks) / 10).toFixed(1);

export interface HudFighter {
  /** in the log's sentences; 'You' for the player (verb() writes "You use…") */
  name: string;
  /** over the HP bar, when it is not `name`: the player's own name */
  label?: string;
  hero: string;
  look: number;
  build: Build;
  /** the Hex Arena: the board its skills stand on, shown instead of the row */
  team?: Team;
}

/** what the scene knows each frame */
export interface HudFrame {
  /** replay clock in ticks */
  clock: number;
  hp: [number, number];
  maxHp: [number, number];
  sh: [number, number];
  fx: (Fx | null)[];
  /** tick of the last snapshot (fx timers count down from it) */
  fxT: number[];
  frozen: boolean[];
  dead: boolean[];
  /** cooldown progress 0..1 of skill i of side s (from the replay trace) */
  ratio: (s: number, i: number) => number;
  /** last event tick (the clock stops there) */
  lastT: number;
}

type Part = { st: StatusId | 'shield' | 'heal' | 'evade' | 'cleanse' | 'dispel' | 'resist' | 'thorns-back'; v: string };
interface Item {
  k: 'cast' | 'dot' | 'ult' | 'fatigue';
  side: number;
  t: number;
  skill?: string;
  name?: string;
  dmg: number;
  blocked: number;
  parts: Part[];
  dot?: 'burn' | 'poison';
}

/** timed debuffs the snapshot does not carry: wound (from its event) and delay */
interface Timed {
  v: number;
  until: number;
  total: number;
}

const castCache = new Map<string, string>();
/** the whole hero in its casting pose (the ultimate banner) */
function castSVG(hero: string, look: number) {
  const key = lookKey(hero, look);
  let s = castCache.get(key);
  if (!s) castCache.set(key, (s = renderChibi(rollLook(hero, look), 'cast')));
  return s;
}
const portraitCache = new Map<string, string>();
/** the hero's head, cropped from the chibi SVG */
export function portraitSVG(hero: string, look: number) {
  const key = lookKey(hero, look);
  let s = portraitCache.get(key);
  if (!s) {
    s = renderChibi(rollLook(hero, look), 'idle').replace(/viewBox="[^"]*"/, 'viewBox="30 26 140 140"');
    portraitCache.set(key, s);
  }
  return s;
}

/** The HUD markup of the fight screen: band (on the arena's top edge), overlay (cut-in), queues + feed (below). */
export function fightHudHTML(boards = false) {
  const fighter = (s: number) => `<div class="fh-f s${s}" id="fh-f${s}">
      <div class="fh-por" id="fh-por${s}"></div>
      <div class="fh-main">
        <div class="fh-nm" id="fh-nm${s}"></div>
        <div class="fh-barw"><div class="fh-bar"><i class="fh-lag" id="fh-lag${s}"></i><i class="fh-hp" id="fh-hp${s}"></i><i class="fh-sh" id="fh-sh${s}"></i></div><div class="fh-hpt" id="fh-hpt${s}"></div></div>
      </div>
      ${s === 0 ? '<span class="fh-beat" id="fh-beat" aria-hidden="true">♥</span>' : ''}
    </div>`;
  return {
    band: `<div class="fh-band" id="fh-band">
      ${fighter(0)}
      <div class="fh-clock" title="${L('วินาที', 'sec')}"><b id="fh-clock">0.0</b></div>
      ${fighter(1)}
      <div class="fh-chips s0" id="fh-chips0"></div>
      <div class="fh-chips s1" id="fh-chips1"></div>
    </div>`,
    over: `<div class="fh-over" id="fh-over" aria-hidden="true"><div class="fh-cut" id="fh-cut"></div></div>`,
    queues: `<div class="fh-qs">
      <div class="fh-qw s0${boards ? ' hexb' : ''}"><span class="fh-ql" id="fh-ql0"></span><div class="fh-q" id="fh-q0"></div></div>
      <div class="fh-qw s1${boards ? ' hexb' : ''}"><span class="fh-ql" id="fh-ql1"></span><div class="fh-q" id="fh-q1"></div></div>
    </div>`,
    feed: `<div class="fh-feedw"><span class="fh-fh">${L('เกิดอะไรขึ้น', 'What happened')}</span><ol class="fh-feed" id="fh-feed" aria-live="off"></ol></div>`,
    card: `<div class="fh-card" id="fh-card" role="dialog" hidden></div>`,
  };
}

const $ = (id: string) => document.getElementById(id);

class FightHud {
  private f: HudFighter[] = [];
  private items: Item[] = [];
  private cur: Item | null = null;
  private lastCast: { t: number; side: number; idx: number; ult: boolean }[] = [];
  private wound: (Timed | null)[] = [null, null];
  private delay: (Timed | null)[] = [null, null];
  /** longest seen time of a timed status (for the countdown ring) */
  private tot = new Map<string, number>();
  private st: HudFrame | null = null;
  private dirty = { bars: true, feed: true, names: true };
  private lastPaint = 0;
  private chipKey = ['', ''];
  private feedKey = '';
  private qKey = ['', ''];
  private nextIdx = [-1, -1];
  /** the skills on screen, in the build's order */
  private cells: Element[][] = [[], []];
  private hpShown = ['', ''];
  private root: Element | null = null;
  private cardFor: { st: StatusId; s: number; pinned: boolean } | null = null;
  private quiet = false;
  private cutT = 0;
  active = false;

  begin(f: HudFighter[]) {
    this.f = f;
    this.items = [];
    this.cur = null;
    this.lastCast = [];
    this.wound = [null, null];
    this.delay = [null, null];
    this.tot.clear();
    this.st = null;
    this.active = true;
    this.chipKey = ['', ''];
    this.qKey = ['', ''];
    this.feedKey = '';
    this.hpShown = ['', ''];
    this.dirty = { bars: true, feed: true, names: true };
    this.closeCard();
    this.root = null;
  }

  /** language change: the fighters' names */
  rename(names: [string, string]) {
    names.forEach((n, i) => this.f[i] && (this.f[i].name = n));
    this.dirty.names = this.dirty.feed = true;
    this.feedKey = '';
    this.qKey = ['', ''];
    this.chipKey = ['', ''];
  }

  stop() {
    this.active = false;
    this.closeCard();
  }

  /** skip: the events after this are handled without painting until unquiet */
  setQuiet(q: boolean) {
    this.quiet = q;
    if (!q) this.dirty = { bars: true, feed: true, names: this.dirty.names };
  }

  event(e: CombatEvent) {
    if (!this.active) return;
    this.dirty.bars = true;
    switch (e.type) {
      case 'cast': {
        this.lastCast[e.side] = { t: e.t, side: e.side, idx: e.idx, ult: false };
        const inst = this.f[e.side]?.build.skills[e.idx];
        const it: Item = {
          k: 'cast', side: e.side, t: e.t, skill: inst?.id ?? e.skill, name: inst ? nodeOf(inst).name : SKILLS[e.skill]?.name ?? e.skill,
          dmg: 0, blocked: 0, parts: [],
        };
        if (e.echo) it.parts.push({ st: 'evade', v: e.star3 ? L('★★★ ซ้ำ', '★★★ echo') : L('ซ้ำ', 'echo') });
        this.push(it);
        this.flashQueue(e.side, e.idx);
        if (e.from !== undefined) this.flashQueue(e.side, e.from);
        break;
      }
      case 'ult': {
        this.lastCast[e.side] = { t: e.t, side: e.side, idx: -1, ult: true };
        const h = HEROES_BY_ID[e.hero];
        this.push({ k: 'ult', side: e.side, t: e.t, name: h?.ult.name ?? '', dmg: 0, blocked: 0, parts: [] });
        break;
      }
      case 'damage': {
        if (e.src === 'burn' || e.src === 'poison') {
          // one line per DoT and target, moved to the top on every tick (a burn ticks every second)
          const old = this.items.find((x) => x.k === 'dot' && x.dot === e.src && x.side === e.side);
          if (old) this.items.splice(this.items.indexOf(old), 1);
          this.items.unshift({ k: 'dot', side: e.side, t: e.t, dot: e.src, dmg: e.amount, blocked: 0, parts: [] });
          this.cut();
          this.dirty.feed = true;
          break;
        }
        // Hex mode: a corrupted skill or the Blood moon hurts its own side; it is not a hit of the other one
        if (e.kind === 'fatigue' && e.src !== 'fatigue') break;
        if (e.src === 'fatigue') {
          const old = this.items.find((x) => x.k === 'fatigue');
          if (old && old.t === e.t) break; // both sides take it in the same tick: one line
          if (old) this.items.splice(this.items.indexOf(old), 1);
          this.items.unshift({ k: 'fatigue', side: e.side, t: e.t, dmg: e.amount, blocked: 0, parts: [] });
          this.cut();
          this.dirty.feed = true;
          break;
        }
        const c = this.cur;
        if (!c || c.t !== e.t) break;
        if (e.kind === 'thorns') c.parts.push({ st: 'thorns-back', v: `−${e.amount + e.blocked}` });
        else if (e.side !== c.side) {
          c.dmg += e.amount;
          c.blocked += e.blocked;
        }
        this.dirty.feed = true;
        break;
      }
      case 'shield':
      case 'heal': {
        const c = this.cur;
        if (c && c.t === e.t && c.side === e.side) {
          c.parts.push({ st: e.type, v: `+${e.amount}` });
          this.dirty.feed = true;
        }
        break;
      }
      case 'status':
        this.status(e);
        break;
      case 'fatigue':
        break;
      case 'end':
        this.dirty.feed = true;
        break;
    }
  }

  private status(e: Extract<CombatEvent, { type: 'status' }>) {
    const s = e.side;
    const caster = 1 - s;
    const lc = this.lastCast[caster];
    if (e.status === 'wound') {
      // the event has the share, not the time: read the time from the skill (or ultimate) that applied it
      let sec = 5;
      if (lc && lc.t === e.t) {
        if (lc.ult) sec = ultPow(this.f[caster].build.hero, 1);
        else {
          const inst = this.f[caster]?.build.skills[lc.idx];
          const w = inst ? nodeOf(inst).fx.find((x) => x.k === 'wound') : undefined;
          if (w && 'secs' in w) sec = w.secs as number;
        }
      }
      const total = Math.round(sec * 10);
      this.wound[s] = { v: e.value, until: e.t + total, total };
    }
    if (e.status === 'delay' && e.value > 0) {
      const total = Math.max(8, Math.min(30, e.value));
      this.delay[s] = { v: e.value, until: e.t + total, total };
    }
    if (e.status === 'cleanse' && e.value > 0) {
      const me = this.lastCast[s];
      const inst = me && me.t === e.t && !me.ult ? this.f[s]?.build.skills[me.idx] : undefined;
      const full = me?.ult || (inst && nodeOf(inst).fx.some((x) => x.k === 'cleanse' && !('dot' in x && x.dot)));
      if (full) this.wound[s] = null;
    }
    // the feed: what the cast did
    const c = this.cur;
    if (!c || c.t !== e.t) return;
    const v = e.value;
    const part: Part | null =
      e.status === 'freeze' ? (v > 0 ? { st: 'freeze', v: `${secs(v)}${L(' วิ', 's')}` } : { st: 'resist', v: L('ต้านแช่แข็ง', 'resisted freeze') })
      : e.status === 'slow' ? (v > 0 ? { st: 'slow', v: `${v}%` } : null)
      : e.status === 'burn' ? { st: 'burn', v: `${v}${L('/วิ', '/s')}` }
      : e.status === 'poison' ? { st: 'poison', v: `${v}${L('/วิ', '/s')}` }
      : e.status === 'grow' ? { st: 'power', v: `+${v}` }
      : e.status === 'charge' ? { st: 'charge', v: `x${+v.toFixed(2)}` }
      : e.status === 'thorns' ? { st: 'thorns', v: `${v}` }
      : e.status === 'steadfast' ? { st: 'ironwill', v: '' }
      : e.status === 'dodge' ? { st: 'dodge', v: `${v}` }
      : e.status === 'haste' ? { st: 'haste', v: `+${v}%` }
      : e.status === 'wound' ? { st: 'wound', v: `−${v}%` }
      : e.status === 'delay' ? (v > 0 ? { st: 'delay', v: `${secs(v)}${L(' วิ', 's')}` } : null)
      : e.status === 'evade' ? { st: 'evade', v: `${this.f[s]?.name ?? ''} ${L('หลบได้!', 'dodged!')}` }
      : e.status === 'cleanse' && v > 0 ? { st: 'cleanse', v: `${v}` }
      : e.status === 'dispel' && v > 0 ? { st: 'dispel', v: `${v}` }
      : null;
    if (part) {
      c.parts.push(part);
      this.dirty.feed = true;
    }
  }

  private push(it: Item) {
    this.items.unshift(it);
    this.cur = it;
    this.cut();
    this.dirty.feed = true;
  }

  private cut() {
    if (this.items.length > 6) this.items.length = 6;
  }

  /** the ultimate cut-in over the arena: portrait + name, slides through; ms = how long it shows */
  cutIn(side: number, ms: number) {
    if (!this.active || this.quiet) return;
    const el = $('fh-cut');
    const h = HEROES_BY_ID[this.f[side]?.build.hero ?? ''];
    if (!el || !h) return;
    el.className = `fh-cut s${side}`;
    // the hero itself in its casting pose, big (owner 2026-12-03: like the Tower's ultimate banner)
    el.innerHTML = `<span class="fh-cfull">${castSVG(this.f[side].hero, this.f[side].look)}</span><span class="fh-ctxt"><small>${L('ท่าไม้ตาย', 'Ultimate')}</small><b>${esc(h.ult.name)}</b></span>`;
    el.style.setProperty('--ms', `${ms}ms`);
    void el.offsetWidth; // restart the animation
    el.classList.add('on');
    this.cutT = performance.now() + ms;
  }

  /** a tap on the arena during a cut-in hides it */
  skipCut() {
    $('fh-cut')?.classList.remove('on');
    this.cutT = 0;
  }

  frame(st: HudFrame) {
    if (!this.active) return;
    this.st = st;
    if (this.quiet) return;
    const root = $('fh-band');
    if (!root) return;
    if (root !== this.root) {
      // the fight screen was re-rendered: everything is new
      this.root = root;
      this.dirty = { bars: true, feed: true, names: true };
      this.chipKey = ['', ''];
      this.qKey = ['', ''];
      this.feedKey = '';
      this.hpShown = ['', ''];
      this.nextIdx = [-1, -1];
    }
    if (this.dirty.names) this.paintNames();
    if (this.dirty.bars) this.paintBars(st);
    const now = performance.now();
    if (now - this.lastPaint < 66 && !this.dirty.feed) return;
    this.lastPaint = now;
    $('fh-clock')!.textContent = (Math.min(st.clock, st.lastT) / 10).toFixed(1);
    for (const s of [0, 1]) {
      this.paintChips(s, st);
      this.paintQueue(s, st);
    }
    if (this.dirty.feed) this.paintFeed();
    if (this.cutT && now > this.cutT) this.skipCut();
  }

  private paintNames() {
    this.dirty.names = false;
    for (const s of [0, 1]) {
      const f = this.f[s];
      if (!f) continue;
      const por = $(`fh-por${s}`);
      if (por) por.innerHTML = portraitSVG(f.hero, f.look);
      const nm = $(`fh-nm${s}`);
      if (nm) nm.innerHTML = `${esc(f.label ?? f.name)}<small> · ${esc(HEROES_BY_ID[f.hero]?.name ?? '')}</small>`;
      const q = $(`fh-q${s}`);
      // Hex mode boards hold up to 19 skills: smaller icons, so the arena keeps its height
      q?.classList.toggle('many', !f.team && f.build.skills.length > 8);
      if (!q) continue;
      q.innerHTML = f.team ? hexBoard(f.team, { live: true, full: true, ix: `f${s}` }) : f.build.skills
          .map((k, i) => `<span class="fq" data-i="${i}" style="--c:${lineColor(k.id)}" title="${esc(nodeOf(k).name)}"><img src="${sIcon(k.id)}" alt="${esc(nodeOf(k).name)}"></span>`)
          .join('');
      this.cells[s] = [...q.querySelectorAll('[data-i]')];
    }
  }

  private paintBars(st: HudFrame) {
    this.dirty.bars = false;
    for (const s of [0, 1]) {
      const max = Math.max(1, st.maxHp[s]);
      const hp = Math.max(0, st.hp[s]) / max;
      const sh = Math.min(1 - Math.min(1, hp), st.sh[s] / max);
      const shAll = st.sh[s] / max;
      const hpEl = $(`fh-hp${s}`);
      if (!hpEl) continue;
      hpEl.style.transform = `scaleX(${hp})`;
      hpEl.classList.toggle('low', hp <= 0.35);
      ($(`fh-lag${s}`) as HTMLElement).style.transform = `scaleX(${hp})`;
      // the shield sits on the bar right after the HP (all of it shows as a strip on top when HP is full)
      const shEl = $(`fh-sh${s}`) as HTMLElement;
      shEl.style.transform = sh > 0.001 ? `translateX(${hp * 100}%) scaleX(${sh})` : `scaleX(${Math.min(1, shAll)})`;
      shEl.classList.toggle('top', sh <= 0.001 && shAll > 0);
      shEl.style.opacity = shAll > 0 ? '1' : '0';
      const txt = `${Math.max(0, st.hp[s])}/${st.maxHp[s]}${st.sh[s] ? ` <span class="fh-sht"><i>${L('โล่', 'shield')} </i>+${st.sh[s]}</span>` : ''}`;
      if (txt !== this.hpShown[s]) {
        this.hpShown[s] = txt;
        $(`fh-hpt${s}`)!.innerHTML = txt;
      }
      $(`fh-f${s}`)?.classList.toggle('dead', st.dead[s]);
    }
    const beat = $('fh-beat');
    const low = st.hp[0] > 0 && st.hp[0] / Math.max(1, st.maxHp[0]) < 0.25;
    beat?.classList.toggle('on', low);
    // near death: the bar's frame pulses red on either side (the heart is ours alone)
    for (const s of [0, 1]) $(`fh-f${s}`)?.classList.toggle('near', st.hp[s] > 0 && st.hp[s] / Math.max(1, st.maxHp[s]) < 0.25);
  }

  /** chips now for side s: [id, value text, left 0..1 (−1 = no timer)] */
  private chips(s: number, st: HudFrame): [StatusId, string, number][] {
    const f = st.fx[s];
    const out: [StatusId, string, number][] = [];
    const t = st.clock;
    const ring = (key: string, left: number) => {
      const k = `${s}:${key}`;
      const tot = Math.max(this.tot.get(k) ?? 0, left);
      this.tot.set(k, left > 0 ? tot : 0);
      return tot > 0 ? left / tot : -1;
    };
    if (f) {
      const since = Math.max(0, t - st.fxT[s]);
      const fr = Math.max(0, f.fr - since);
      const slt = Math.max(0, f.slt - since);
      if (f.b > 0) out.push(['burn', `${f.b}${L('/วิ', '/s')}`, -1]);
      if (f.p > 0) out.push(['poison', `${f.p}${L('/วิ', '/s')}`, -1]);
      if (fr > 0 || st.frozen[s]) out.push(['freeze', secs(fr), ring('fr', fr)]);
      else ring('fr', 0);
      if (f.sl > 0 && slt > 0) out.push(['slow', `${f.sl}%`, ring('sl', slt)]);
      else ring('sl', 0);
    }
    const w = this.wound[s];
    if (w && w.until > t) out.push(['wound', `−${w.v}%`, (w.until - t) / w.total]);
    const d = this.delay[s];
    if (d && d.until > t) out.push(['delay', `${secs(d.v)}${L(' วิ', 's')}`, (d.until - t) / d.total]);
    if (f) {
      const since = Math.max(0, t - st.fxT[s]);
      const hst = Math.max(0, f.hst - since);
      if (f.g > 0) out.push(['power', `+${f.g}`, -1]);
      if (f.c > 1) out.push(['charge', `x${+f.c.toFixed(2)}`, -1]);
      if (f.th > 0) out.push(['thorns', `${f.th}`, -1]);
      if (f.dg > 0) out.push(['dodge', `${f.dg}`, -1]);
      if (f.hs > 0 && hst > 0) out.push(['haste', `+${f.hs}%`, ring('hs', hst)]);
      else ring('hs', 0);
      if (f.sf) out.push(['ironwill', '', -1]);
    }
    return out;
  }

  private paintChips(s: number, st: HudFrame) {
    const el = $(`fh-chips${s}`);
    if (!el) return;
    const list = this.chips(s, st);
    // rebuilt only when the set of statuses changes (a chip under the finger stays the same element);
    // values and countdown rings are updated in place
    const key = list.map(([id]) => id).join('|');
    const rebuilt = key !== this.chipKey[s];
    if (rebuilt) {
      this.chipKey[s] = key;
      el.innerHTML = list
        .map(([id]) => {
          const d = STATUS[id];
          return `<span role="button" tabindex="0" class="fh-chip ${d.buff ? 'buff' : 'debuff'}" data-st="${id}" data-s="${s}" style="--c:${d.color}"><span class="fh-ring"><img src="${statusIcon(id)}" alt=""></span><span class="fh-w">${esc(d.name())}</span><b></b>${d.buff ? '' : '<i class="fh-dn" aria-hidden="true">▼</i>'}</span>`;
        })
        .join('');
    }
    const kids = el.children;
    // a value whose text gets longer or shorter (9 → 10) changes the chip's width: fold the row again
    let resized = false;
    list.forEach(([id, v, left], i) => {
      const c = kids[i] as HTMLElement | undefined;
      if (!c) return;
      const b = c.children[2] as HTMLElement;
      if (b.textContent !== v) {
        if ((b.textContent ?? '').length !== v.length) resized = true;
        b.textContent = v;
        c.setAttribute('aria-label', `${STATUS[id].name()} ${v}`);
      }
      (c.firstElementChild as HTMLElement).style.setProperty('--p', left < 0 ? '1' : left.toFixed(3));
    });
    if (rebuilt || resized) fitChips(el);
    if (this.cardFor && this.cardFor.s === s && !list.some(([id]) => id === this.cardFor!.st) && !this.cardFor.pinned) this.closeCard();
  }

  private paintQueue(s: number, st: HudFrame) {
    const q = $(`fh-q${s}`);
    const f = this.f[s];
    if (!q || !f) return;
    const n = f.build.skills.length;
    let next = -1;
    let best = Infinity;
    const ps: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = Math.max(0, Math.min(1, st.ratio(s, i)));
      ps.push(p);
      const left = (1 - p) * nodeOf(f.build.skills[i]).cd;
      if (left < best) {
        best = left;
        next = i;
      }
    }
    const kids = this.cells[s];
    for (let i = 0; i < n; i++) (kids[i] as HTMLElement | undefined)?.style.setProperty('--p', ps[i].toFixed(3));
    const frozen = st.frozen[s] && !st.dead[s];
    const key = `${next}:${frozen}:${st.dead[s]}`;
    if (key !== this.qKey[s]) {
      this.qKey[s] = key;
      q.classList.toggle('frozen', frozen);
      q.classList.toggle('dead', st.dead[s]);
      if (this.nextIdx[s] >= 0) kids[this.nextIdx[s]]?.classList.remove('next');
      if (next >= 0 && !st.dead[s]) kids[next]?.classList.add('next');
      this.nextIdx[s] = st.dead[s] ? -1 : next;
      const lab = $(`fh-ql${s}`);
      const who = s === 0 ? L('skill ของคุณ', 'Your skills') : L('ศัตรู', 'Enemy');
      const nx = next >= 0 && !st.dead[s] ? nodeOf(f.build.skills[next]).name : '';
      if (lab)
        lab.innerHTML = `${who}${frozen ? ` · <span class="fh-qfz">${L('หยุดอยู่', 'frozen')}</span>` : nx ? ` · <b>${L('ถัดไป', 'next')}: ${esc(nx)}</b>` : ''}`;
    }
  }

  private flashQueue(s: number, i: number) {
    if (this.quiet) return;
    fireCell(this.cells[s][i]);
  }

  private who(s: number) {
    return `<b class="who s${s}">${esc(this.f[s]?.name ?? '')}</b>`;
  }

  /** English verb for side s ("You use" / "Mochi-12 uses"); Thai has one form */
  private verb(s: number, th: string, he: string, you: string) {
    return L(th, this.f[s]?.name === 'You' ? you : he);
  }

  private partHTML(p: Part) {
    if (p.st === 'shield') return `<span class="fp fp-sh">🛡 ${esc(p.v)}</span>`;
    if (p.st === 'heal') return `<span class="fp fp-heal">💚 ${esc(p.v)}</span>`;
    if (p.st === 'evade') return `<span class="fp fp-ev">${esc(p.v)}</span>`;
    if (p.st === 'resist') return `<span class="fp fp-ev">${esc(p.v)}</span>`;
    if (p.st === 'cleanse') return `<span class="fp fp-heal">✨ ${L('ชำระ', 'cleansed')} ${esc(p.v)}</span>`;
    if (p.st === 'dispel') return `<span class="fp fp-dis">${L('สลายบัฟ', 'dispelled')} ${esc(p.v)}</span>`;
    if (p.st === 'thorns-back') return `<span class="fp" style="--c:${STATUS.thorns.color}"><img src="${statusIcon('thorns')}" alt="">${L('หนามสะท้อน', 'thorns back')} ${esc(p.v)}</span>`;
    const d = STATUS[p.st];
    return `<span class="fp" style="--c:${d.color}"><img src="${statusIcon(p.st)}" alt="">${esc(d.name())}${p.v ? ` ${esc(p.v)}` : ''}</span>`;
  }

  private itemHTML(it: Item) {
    const foe = 1 - it.side;
    if (it.k === 'dot') {
      const d = STATUS[it.dot!];
      return `<li class="fi"><img src="${statusIcon(it.dot!)}" alt=""><span><b style="color:${d.color}">${esc(d.name())}</b> ${L('กินเลือด', 'hits')} ${this.who(it.side)} <b class="fdmg">−${it.dmg}</b> <small>${L('(ทะลุโล่)', '(through shield)')}</small></span></li>`;
    }
    if (it.k === 'fatigue')
      return `<li class="fi"><span class="fi-e" aria-hidden="true">⏳</span><span><b class="fi-fat">${L('เหนื่อยล้า', 'Fatigue')}</b> ${L('ทั้งคู่', 'both')} <b class="fdmg">−${it.dmg}</b></span></li>`;
    if (it.k === 'ult')
      return `<li class="fi fi-ult"><span class="fi-por">${portraitSVG(this.f[it.side].hero, this.f[it.side].look)}</span><span>${this.who(it.side)} ${this.verb(it.side, 'ปล่อยท่าไม้ตาย', 'unleashes', 'unleash')} <b class="fi-u">★ ${esc(it.name ?? '')}</b></span></li>`;
    const hit = it.dmg + it.blocked > 0
      ? ` → ${this.who(foe)} <b class="fdmg">−${it.dmg}</b>${it.blocked ? ` <small>${L(`โล่กันไว้ ${it.blocked}`, `shield blocked ${it.blocked}`)}</small>` : ''}`
      : '';
    const parts = it.parts.map((p) => this.partHTML(p)).join(' ');
    const icon = it.skill ? sIcon(it.skill) : '';
    return `<li class="fi">${icon ? `<img src="${icon}" alt="">` : '<span class="fi-e">•</span>'}<span>${this.who(it.side)} ${this.verb(it.side, 'ใช้', 'uses', 'use')} <b class="fsk" style="--c:${lineColor(it.skill ?? '')}">${esc(it.name ?? '')}</b>${hit}${parts ? ` ${parts}` : ''}</span></li>`;
  }

  private paintFeed() {
    this.dirty.feed = false;
    const el = $('fh-feed');
    if (!el) return;
    const html = this.items.slice(0, 6).map((x) => this.itemHTML(x)).join('');
    if (html === this.feedKey) return;
    this.feedKey = html;
    el.innerHTML = html;
  }

  // ---------- explain card ----------
  openCard(st: StatusId, s: number, anchor: Element, pinned: boolean) {
    const card = $('fh-card');
    const wrap = card?.parentElement;
    if (!card || !wrap) return;
    const d = STATUS[st];
    const chip = this.st ? this.chips(s, this.st).find(([id]) => id === st) : undefined;
    const v = chip?.[1] ?? '';
    const who = s === 0 ? L('คุณ', 'You') : this.f[s]?.name ?? '';
    const tl = chip && chip[2] >= 0 && this.st ? this.timeLeft(st, s, this.st) : 0;
    const counters = d.counters()
      .map((c) => `<li>${c.skill && sIcon(c.skill) ? `<img src="${sIcon(c.skill)}" alt="">` : '<span class="fc-dot">•</span>'}<span>${c.skill ? `<b>${esc(skillName(c.skill))}</b>: ` : ''}${esc(c.text)}</span></li>`)
      .join('');
    card.innerHTML = `<button type="button" class="fc-x" data-fhx aria-label="${L('ปิด', 'Close')}">✕</button>
      <div class="fc-h" style="--c:${d.color}"><img src="${statusIcon(st)}" alt=""><div><b>${esc(d.name())}${v ? ` ${esc(v)}` : ''}</b><small>${esc(who)} · ${d.buff ? L('บัฟ', 'buff') : L('ดีบัฟ', 'debuff')}${tl > 0 ? ` · ${L(`หมดใน ${secs(tl)} วิ`, `ends in ${secs(tl)}s`)}` : ''}</small></div></div>
      <ul class="fc-does">${d.does().map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="fc-ans"><b>${d.buff ? L('ศัตรูแก้ยังไง', 'How to answer it') : L('ทำอะไรได้', 'What helps')}</b><ul>${counters}</ul></div>`;
    card.hidden = false;
    card.style.setProperty('--c', d.color);
    // place it under the chip, inside the fight screen
    const wr = wrap.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const cw = Math.min(320, wr.width - 16);
    card.style.width = `${cw}px`;
    const left = Math.max(8, Math.min(wr.width - cw - 8, ar.left - wr.left + ar.width / 2 - cw / 2));
    card.style.left = `${left}px`;
    card.style.top = `${ar.bottom - wr.top + 6}px`;
    this.cardFor = { st, s, pinned };
  }

  /** ticks left on a timed status (0 = not timed) */
  private timeLeft(st: StatusId, s: number, f: HudFrame) {
    const fx = f.fx[s];
    const since = fx ? Math.max(0, f.clock - f.fxT[s]) : 0;
    if (st === 'freeze') return fx ? fx.fr - since : 0;
    if (st === 'slow') return fx ? fx.slt - since : 0;
    if (st === 'haste') return fx ? fx.hst - since : 0;
    if (st === 'wound') return (this.wound[s]?.until ?? 0) - f.clock;
    if (st === 'delay') return (this.delay[s]?.until ?? 0) - f.clock;
    return 0;
  }

  isPinned() {
    return !!this.cardFor?.pinned;
  }

  closeCard() {
    const card = $('fh-card');
    if (card) card.hidden = true;
    this.cardFor = null;
  }

  isCardOpen(st: string, s: number, pinned = false) {
    return !!this.cardFor && this.cardFor.st === st && this.cardFor.s === s && (!pinned || this.cardFor.pinned);
  }
}

export const hud = new FightHud();

/**
 * One row of chips per side, always inside the band: a second row used to spill below it onto the arena (the canvas
 * is placed once and does not follow a taller band). Chips that do not fit fold into a "+N" chip; tapping it opens
 * the whole list over the arena (the chip turns into a close control) until it or anything else is tapped. Measured
 * when the set of statuses changes and when the window is resized or turned (wireHud).
 */
function fitChips(el: HTMLElement) {
  const chips = [...el.querySelectorAll<HTMLElement>('.fh-chip')];
  for (const c of chips) c.classList.remove('fh-hid');
  // one control, kept across re-fits (removing it would drop keyboard focus)
  let more = el.querySelector<HTMLElement>('.fh-more');
  const ensure = () => {
    if (!more) {
      more = document.createElement('span');
      more.className = 'fh-more';
      more.setAttribute('role', 'button');
      more.tabIndex = 0;
    }
    el.append(more); // always last
    return more;
  };
  if (el.classList.contains('open')) {
    const m = ensure();
    m.textContent = '✕';
    m.setAttribute('aria-expanded', 'true');
    m.setAttribute('aria-label', L('ย่อรายการสถานะ', 'Fold the status list'));
    return;
  }
  // the row's content width (scrollWidth never reads below clientWidth); a little slack: values change width in
  // place (2/5 → 12/5) without a re-fit
  const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
  const over = () => {
    const vis = [...el.children].filter((c) => !c.classList.contains('fh-hid')) as HTMLElement[];
    return vis.reduce((a, c) => a + c.offsetWidth, 0) + gap * (vis.length - 1) > el.clientWidth - 6;
  };
  more?.remove();
  if (!chips.length || !el.clientWidth || !over()) {
    more = null;
    return;
  }
  const m = ensure();
  m.setAttribute('aria-expanded', 'false');
  let hid = 0;
  // down to the first chip if need be: the control itself must always fit
  for (let i = chips.length - 1; i >= 0; i--) {
    chips[i].classList.add('fh-hid');
    hid++;
    m.textContent = `+${hid}`;
    if (!over()) break;
  }
  m.setAttribute('aria-label', L(`สถานะอีก ${hid} อย่าง: แตะเพื่อดูทั้งหมด`, `${hid} more status${hid > 1 ? 'es' : ''}: tap to see them all`));
}
/** open / close a side's folded chips (null: close every open list) */
function toggleChips(el: HTMLElement | null) {
  for (const o of document.querySelectorAll<HTMLElement>('.fh-chips.open')) {
    if (o === el) continue;
    o.classList.remove('open');
    fitChips(o);
  }
  if (!el) return;
  el.classList.toggle('open');
  fitChips(el);
}

// one set of listeners for the whole page (the HUD DOM is replaced on every render)
let wired = false;
export function wireHud() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  // a turned phone or a resized window: the rows have a new width, fold them again
  let rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = window.setTimeout(() => {
      for (const el of document.querySelectorAll<HTMLElement>('.fh-chips')) fitChips(el);
    }, 120);
  });
  const chipOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('.fh-chip') : null);
  document.addEventListener('click', (ev) => {
    const t = ev.target as Element;
    if (t.closest?.('[data-fhx]')) {
      hud.closeCard();
      return;
    }
    const more = t.closest?.<HTMLElement>('.fh-more');
    if (more) {
      toggleChips(more.closest<HTMLElement>('.fh-chips'));
      return;
    }
    if (!t.closest?.('.fh-chips.open')) toggleChips(null);
    const c = chipOf(ev.target);
    if (c) {
      const st = c.dataset.st as StatusId;
      const s = Number(c.dataset.s);
      // a hover-opened card (mouse) is pinned by the click; a pinned one closes
      if (hud.isCardOpen(st, s, true)) hud.closeCard();
      else hud.openCard(st, s, c, true);
      return;
    }
    if (t.closest?.('.fh-over, .fv-arena')) hud.skipCut();
    if (!t.closest?.('#fh-card')) hud.closeCard();
  });
  document.addEventListener('pointerover', (ev) => {
    if ((ev as PointerEvent).pointerType !== 'mouse') return;
    const c = chipOf(ev.target);
    if (c && !hud.isPinned()) hud.openCard(c.dataset.st as StatusId, Number(c.dataset.s), c, false);
  });
  document.addEventListener('pointerout', (ev) => {
    if ((ev as PointerEvent).pointerType !== 'mouse') return;
    const c = chipOf(ev.target);
    if (!c || chipOf((ev as PointerEvent).relatedTarget) || hud.isPinned()) return;
    const card = document.getElementById('fh-card');
    if (card && (ev as PointerEvent).relatedTarget instanceof Node && card.contains((ev as PointerEvent).relatedTarget as Node)) return;
    hud.closeCard();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      hud.closeCard();
      toggleChips(null);
    }
    const m = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.fh-more') : null;
    if (m && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      toggleChips(m.closest<HTMLElement>('.fh-chips'));
      return;
    }
    // a chip is a role=button span: Enter / Space open its card
    const c = chipOf(ev.target);
    if (c && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      hud.openCard(c.dataset.st as StatusId, Number(c.dataset.s), c, true);
    }
  });
}

export type { Side };
