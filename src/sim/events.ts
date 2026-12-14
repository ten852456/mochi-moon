// Daily Event, the "micro season" (owner 2026-12-09, docs/design/daily-event.md): every game day has one simple rule
// for everybody, drawn from the day number like the Tower's daily floors. Same day → same event, on the server and in
// every browser. Pure and deterministic: integers (ppm) and Rng only; the day comes in as input.
//
// How an event enters a fight: through combat.ts SideStart (the start state the Tower already uses), applied to BOTH
// sides of the fight by the same rule. A fight with no event passes no start state and is exactly the fight it was, so
// SIM_VERSION and the Rust engine are unchanged: events live off chain (Casual and Moon Sprint runs on the server).
// Ranked, the Tower, Moon Duel, the tutorial and chain mode never get one (see the design note for why).
//
// A run takes the event of the day it started (RunState.event and the server's RunTrack.event) and keeps it to its end,
// so a run that crosses midnight never changes rules mid-run. The fight record keeps it too, so replays match.
import type { SideStart } from './combat';
import { ONE, P } from './fixed';
import { HEROES, HEROES_BY_ID } from './heroes';
import { Rng, hashSeed } from './rng';
import { SKILLS } from './skills';
import { LINES, type Build, type Line } from './types';

/** the kinds of event (the pool) */
export type EventKind = 'star' | 'shield' | 'ember' | 'bloom' | 'giant' | 'fury' | 'closed';
export const EVENT_KINDS: readonly EventKind[] = ['star', 'shield', 'ember', 'bloom', 'giant', 'fury', 'closed'];

/** one day's event: the kind, plus the hero ('star') or the line ('closed') it is about */
export interface DailyEvent {
  kind: EventKind;
  /** the game day it belongs to (shared/vault.ts dayOf) */
  day: number;
  hero?: string;
  line?: Line;
}

/** the numbers (ppm), one place to tune them */
export const EVENT_NUM = {
  /** Hero of the Day: that hero's max HP and damage */
  starHp: P(1.1),
  starAtk: P(1.05),
  /** Shield Day: every shield a skill (or an ultimate) gives */
  shield: P(1.3),
  /** Ember Night: burn and poison damage */
  dot: P(1.35),
  /** Healing Moon: every heal */
  heal: P(1.4),
  /** Giant Day: everyone's max HP (longer fights) */
  giantHp: P(1.35),
  /** Sharp Moon: everyone's damage (shorter fights) */
  furyAtk: P(1.2),
};

/** in ±% for the text */
const pct = (p: number) => Math.round(((p - ONE) * 100) / ONE);

/**
 * The event of a game day. Each 7-day block is a shuffle of the 7 kinds (every kind once a week), and a block never
 * starts with the kind the block before ended on, so the same kind never runs two days in a row.
 */
export function eventFor(day: number): DailyEvent {
  const d = Math.floor(day);
  const n = EVENT_KINDS.length;
  const block = Math.floor(d / n);
  const at = d - block * n;
  const order = weekOrder(block);
  if (order[0] === weekOrder(block - 1)[n - 1]) [order[0], order[1]] = [order[1], order[0]];
  const kind = order[at];
  const rng = new Rng(hashSeed('daily-event', d));
  if (kind === 'star') return { kind, day: d, hero: rng.pick(HEROES).id };
  if (kind === 'closed') return { kind, day: d, line: rng.pick(LINES) };
  return { kind, day: d };
}
/** the raw shuffle of a 7-day block (the boundary fix is in eventFor) */
function weekOrder(block: number): EventKind[] {
  const rng = new Rng(hashSeed('daily-event-week', block));
  const a = [...EVENT_KINDS];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** a stored event (a run's, a fight record's, a client's claim) read back safely: null when it is not a real event of its day */
export function cleanEvent(x: unknown): DailyEvent | null {
  if (!x || typeof x !== 'object') return null;
  const day = (x as { day?: unknown }).day;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 1e6) return null;
  const e = eventFor(day);
  // the record must be the event of that day (a client cannot pick its own rule)
  const o = x as Partial<DailyEvent>;
  return o.kind === e.kind && o.hero === e.hero && o.line === e.line ? e : null;
}

/**
 * The line a run may not buy (Closed Line). The hero's own line is never closed for it: a Burn hero on a "no Burn" day
 * plays as normal (otherwise it could never reach its ultimate), the day only closes the line to the other heroes.
 */
export function closedLineFor(ev: DailyEvent | null | undefined, hero: string): Line | null {
  if (ev?.kind !== 'closed' || !ev.line) return null;
  return HEROES_BY_ID[hero]?.line === ev.line ? null : ev.line;
}
/** the skills of a build that a closed line forbids (server re-validation and the shop agree on this) */
export function closedSkills(ev: DailyEvent | null | undefined, b: Pick<Build, 'hero' | 'skills'>): string[] {
  const line = closedLineFor(ev, b.hero);
  return line ? b.skills.filter((k) => SKILLS[k.id]?.line === line).map((k) => k.id) : [];
}

/** the start state the event gives one side (undefined = nothing for this side) */
function sideStart(ev: DailyEvent, b: Build): SideStart | undefined {
  switch (ev.kind) {
    case 'star':
      return b.hero === ev.hero ? { hpP: EVENT_NUM.starHp, atkP: EVENT_NUM.starAtk } : undefined;
    case 'shield':
      return { shieldP: EVENT_NUM.shield };
    case 'ember':
      return { takeP: { burn: EVENT_NUM.dot, poison: EVENT_NUM.dot } };
    case 'bloom':
      return { healP: EVENT_NUM.heal };
    case 'giant':
      return { hpP: EVENT_NUM.giantHp };
    case 'fury':
      return { atkP: EVENT_NUM.furyAtk };
    case 'closed':
      return undefined; // a shop rule, not a fight rule
  }
}

/**
 * The simulate() options of a fight under this event: the same rule for both sides. `{}` when the event changes
 * nothing in the fight (no event, a shop-only event, a Hero of the Day nobody in this fight plays), so the fight is
 * then the plain one, bit for bit.
 */
export function eventFightOpts(ev: DailyEvent | null | undefined, a: Build, b: Build): { start?: [SideStart | undefined, SideStart | undefined] } {
  if (!ev) return {};
  const s: [SideStart | undefined, SideStart | undefined] = [sideStart(ev, a), sideStart(ev, b)];
  return s[0] || s[1] ? { start: s } : {};
}

/** the event's one-line effect, Thai and English (the client wraps it in L()) */
export function eventText(ev: DailyEvent, heroName = (id: string) => HEROES_BY_ID[id]?.name ?? id, lineName = (l: Line): string => l): {
  icon: string; th: { name: string; fx: string }; en: { name: string; fx: string };
} {
  switch (ev.kind) {
    case 'star': {
      const h = heroName(ev.hero ?? '');
      return {
        icon: '⭐',
        th: { name: 'ฮีโร่ประจำวัน', fx: `${h}: HP +${pct(EVENT_NUM.starHp)}% และดาเมจ +${pct(EVENT_NUM.starAtk)}% (ทั้งของคุณและของคู่ต่อสู้)` },
        en: { name: 'Hero of the Day', fx: `${h}: +${pct(EVENT_NUM.starHp)}% HP and +${pct(EVENT_NUM.starAtk)}% damage (yours and your opponent's)` },
      };
    }
    case 'shield':
      return { icon: '🛡', th: { name: 'วันโล่', fx: `โล่ทุกชนิดหนาขึ้น +${pct(EVENT_NUM.shield)}% ทั้งสองฝั่ง` }, en: { name: 'Shield Day', fx: `Every shield is +${pct(EVENT_NUM.shield)}% stronger, both sides` } };
    case 'ember':
      return { icon: '🔥', th: { name: 'คืนถ่านแดง', fx: `ไฟและพิษแรงขึ้น +${pct(EVENT_NUM.dot)}% ทั้งสองฝั่ง` }, en: { name: 'Ember Night', fx: `Burn and poison deal +${pct(EVENT_NUM.dot)}%, both sides` } };
    case 'bloom':
      return { icon: '❤', th: { name: 'จันทร์ชุบชีวิต', fx: `ฮีลทุกอย่าง +${pct(EVENT_NUM.heal)}% ทั้งสองฝั่ง` }, en: { name: 'Healing Moon', fx: `Every heal is +${pct(EVENT_NUM.heal)}%, both sides` } };
    case 'giant':
      return { icon: '🗿', th: { name: 'วันยักษ์', fx: `HP สูงสุด +${pct(EVENT_NUM.giantHp)}% ทั้งสองฝั่ง: ไฟต์ยาวขึ้น` }, en: { name: 'Giant Day', fx: `+${pct(EVENT_NUM.giantHp)}% max HP, both sides: longer fights` } };
    case 'fury':
      return { icon: '🗡', th: { name: 'จันทร์คม', fx: `ดาเมจทุกอย่าง +${pct(EVENT_NUM.furyAtk)}% ทั้งสองฝั่ง: ไฟต์สั้นลง` }, en: { name: 'Sharp Moon', fx: `+${pct(EVENT_NUM.furyAtk)}% damage, both sides: shorter fights` } };
    case 'closed': {
      const l = lineName(ev.line ?? 'hit');
      return {
        icon: '🚫',
        th: { name: 'สายปิด', fx: `ร้านไม่ขายสกิลสาย ${l} (ฮีโร่สาย ${l} เล่นได้ตามปกติ)` },
        en: { name: 'Closed Line', fx: `No ${l} skills in the shop (${l} heroes play as normal)` },
      };
    }
  }
}
