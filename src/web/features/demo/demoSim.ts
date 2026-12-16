/**
 * The Knight demo's fights (the first thing a new player plays, in the browser, before any wallet): 4 floors, one
 * monster each; after floors 1-3 the player picks 1 of 3 skills for the Knight; floor 4 is Big Mama Slime, who wins.
 *
 * ISOLATED ON PURPOSE: this is not the game's combat (src/sim, ported bit-exact to Rust on chain) and shares nothing
 * with it but the monsters' names and looks. Nothing here is saved, sent or carried into the real game: no skill,
 * stat, reward or progress. Pure and seeded (no global randomness, no clock): tests/onboarding-check.ts plays every build.
 *
 * Balance rules the tests hold for every seed and every skill path:
 * - floors 1-3 are won (with any picks; the first one with no skill at all);
 * - floor 4 is lost: the slime grows every round and swallows the Knight on round SWALLOW_ROUND at the latest; her
 *   HP never reaches 0 (the scripted ending);
 * - the picks matter: different builds clear the floors with different HP left and in different rounds, and deal
 *   different damage to the boss before the end.
 */

export type DemoSkillId = 'edge' | 'fury' | 'crit' | 'lifesteal' | 'guard' | 'vigor' | 'bash' | 'second' | 'thorns';
export interface DemoSkill {
  id: DemoSkillId;
  kind: 'attack' | 'defense';
  /** the skill icon file under assets/img/skills (an existing game icon used for the look only) */
  icon: string;
  th: string;
  en: string;
  thDesc: string;
  enDesc: string;
}
export const DEMO_SKILLS: DemoSkill[] = [
  { id: 'edge', kind: 'attack', icon: 'strike', th: 'ดาบคมกริบ', en: 'Sharp Edge', thDesc: 'โจมตี +5', enDesc: '+5 attack' },
  { id: 'fury', kind: 'attack', icon: 'rampage', th: 'โทสะ', en: 'Fury', thDesc: 'ทุกรอบโจมตีแรงขึ้น +2', enDesc: '+2 attack every round of a fight' },
  { id: 'crit', kind: 'attack', icon: 'heavy', th: 'ฟันโชคดี', en: 'Lucky Strike', thDesc: 'ทุกการโจมตีที่ 3 แรงสองเท่า', enDesc: 'Every 3rd hit deals double damage' },
  { id: 'lifesteal', kind: 'attack', icon: 'feast', th: 'ดาบจันทรา', en: 'Moon Blade', thDesc: 'ฟื้นเลือด 35% ของดาเมจที่ทำ', enDesc: 'Heal 35% of the damage you deal' },
  { id: 'guard', kind: 'defense', icon: 'shield', th: 'โล่เหล็ก', en: 'Iron Guard', thDesc: 'รับดาเมจน้อยลง 3 ต่อครั้ง', enDesc: 'Take 3 less damage from each hit' },
  { id: 'vigor', kind: 'defense', icon: 'ironwill', th: 'พลังชีวิต', en: 'Vigor', thDesc: 'เลือดสูงสุด +30', enDesc: '+30 max HP' },
  { id: 'bash', kind: 'defense', icon: 'bulwark', th: 'กระแทกโล่', en: 'Shield Bash', thDesc: 'ทุกรอบที่ 3 ศัตรูมึนงง ไม่ได้โจมตี', enDesc: 'Every 3rd round the foe is stunned and skips its attack' },
  { id: 'second', kind: 'defense', icon: 'mend', th: 'ลมหายใจที่สอง', en: 'Second Wind', thDesc: 'ครั้งเดียวต่อไฟต์: เลือดต่ำกว่า 35% ฟื้น 40%', enDesc: 'Once a fight: under 35% HP, heal 40% of max HP' },
  { id: 'thorns', kind: 'defense', icon: 'thorns', th: 'หนามสะท้อน', en: 'Thorns', thDesc: 'สะท้อน 50% ของดาเมจที่ได้รับ', enDesc: 'Reflect 50% of the damage you take' },
];
export const SKILL_BY_ID: Record<DemoSkillId, DemoSkill> = Object.fromEntries(DEMO_SKILLS.map((s) => [s.id, s])) as Record<DemoSkillId, DemoSkill>;

export interface DemoFoe {
  /** a monster id of src/sim/monsters.ts (its name and look; none of its game stats) */
  mob: string;
  hp: number;
  atk: number;
  /** the boss grows: + this to its attack every round */
  grow?: number;
  boss?: boolean;
}
export const FLOORS: DemoFoe[] = [
  { mob: 'slime', hp: 32, atk: 6 },
  { mob: 'bat', hp: 46, atk: 8 },
  { mob: 'imp', hp: 60, atk: 9 },
  { mob: 'bigslime', hp: 260, atk: 10, grow: 4, boss: true },
];
export const KNIGHT = { hp: 70, atk: 9 } as const;
/** the round the slime swallows the Knight whatever the build (the scripted ending) */
export const SWALLOW_ROUND = 9;
/** a fight that lasts this long is over for the slime's sake too (never reached on floors 1-3: tests) */
const MAX_ROUNDS = 40;

export type DemoEvent =
  | { t: 'hit'; by: 'knight' | 'foe'; dmg: number; crit?: boolean; k: number; f: number }
  | { t: 'heal'; amount: number; k: number; why: 'lifesteal' | 'second' }
  | { t: 'reflect'; dmg: number; f: number }
  | { t: 'stun'; round: number }
  | { t: 'grow'; atk: number }
  | { t: 'swallow'; k: number };
export interface DemoFight {
  won: boolean;
  rounds: number;
  /** the Knight's HP at the end (0 when lost) and the max */
  hp: number;
  maxHp: number;
  /** damage the Knight dealt */
  dealt: number;
  foeHp: number;
  events: DemoEvent[];
}

/** mulberry32: the demo's own seeded generator (only the skill offers use it; the fights need none) */
export function demoRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** one floor's fight for a build (the skills picked so far). Deterministic: the same build gives the same fight. */
export function fightFloor(floor: number, skills: readonly DemoSkillId[]): DemoFight {
  const foe = FLOORS[floor];
  const has = (s: DemoSkillId) => skills.includes(s);
  const maxHp = KNIGHT.hp + (has('vigor') ? 30 : 0);
  let k = maxHp, f = foe.hp, dealt = 0, hits = 0, foeAtk = foe.atk, second = has('second');
  const ev: DemoEvent[] = [];
  let round = 0;
  for (round = 1; round <= MAX_ROUNDS; round++) {
    // the Knight strikes first
    hits++;
    const crit = has('crit') && hits % 3 === 0;
    let dmg = (KNIGHT.atk + (has('edge') ? 5 : 0) + (has('fury') ? 2 * (round - 1) : 0)) * (crit ? 2 : 1);
    // the boss is never beaten: at most down to 1 HP (the scripted ending)
    if (foe.boss) dmg = Math.min(dmg, f - 1);
    f -= dmg;
    dealt += dmg;
    ev.push({ t: 'hit', by: 'knight', dmg, ...(crit ? { crit } : {}), k, f });
    if (has('lifesteal') && dmg > 0) {
      const h = Math.min(maxHp - k, Math.round(dmg * 0.35));
      if (h > 0) { k += h; ev.push({ t: 'heal', amount: h, k, why: 'lifesteal' }); }
    }
    if (f <= 0) return { won: true, rounds: round, hp: k, maxHp, dealt, foeHp: 0, events: ev };
    if (foe.boss && round >= SWALLOW_ROUND) {
      ev.push({ t: 'swallow', k: 0 });
      return { won: false, rounds: round, hp: 0, maxHp, dealt, foeHp: f, events: ev };
    }
    // the foe answers (unless stunned)
    if (has('bash') && round % 3 === 0) ev.push({ t: 'stun', round });
    else {
      const taken = Math.max(1, foeAtk - (has('guard') ? 3 : 0));
      k = Math.max(0, k - taken);
      ev.push({ t: 'hit', by: 'foe', dmg: taken, k, f });
      if (has('thorns')) {
        const r = Math.max(1, Math.round(taken * 0.5));
        const back = foe.boss ? Math.min(r, f - 1) : r;
        f -= back;
        dealt += back;
        ev.push({ t: 'reflect', dmg: back, f });
        if (f <= 0) return { won: true, rounds: round, hp: k, maxHp, dealt, foeHp: 0, events: ev };
      }
      if (k <= 0) {
        if (foe.boss) ev.push({ t: 'swallow', k: 0 });
        return { won: false, rounds: round, hp: 0, maxHp, dealt, foeHp: f, events: ev };
      }
      if (second && k < maxHp * 0.35) {
        second = false;
        const h = Math.round(maxHp * 0.4);
        k = Math.min(maxHp, k + h);
        ev.push({ t: 'heal', amount: h, k, why: 'second' });
      }
    }
    if (foe.grow) {
      foeAtk += foe.grow;
      ev.push({ t: 'grow', atk: foeAtk });
    }
  }
  return { won: false, rounds: MAX_ROUNDS, hp: k, maxHp, dealt, foeHp: f, events: ev };
}

/**
 * The 3 skills offered after `floor` (0-2): from the skills not taken yet, always at least one attack and one
 * defense skill, drawn by the demo's seed (a different demo, different offers; the same seed, the same offers).
 */
export function offerSkills(seed: number, floor: number, taken: readonly DemoSkillId[]): DemoSkillId[] {
  const rnd = demoRng((seed ^ Math.imul(floor + 1, 0x9e3779b1)) >>> 0);
  const free = DEMO_SKILLS.filter((s) => !taken.includes(s.id));
  const pick = (from: DemoSkill[]) => from.splice(Math.floor(rnd() * from.length), 1)[0];
  const atk = free.filter((s) => s.kind === 'attack'), def = free.filter((s) => s.kind === 'defense');
  const out: DemoSkill[] = [];
  if (atk.length) out.push(pick(atk));
  if (def.length) out.push(pick(def));
  const rest = [...atk, ...def];
  while (out.length < 3 && rest.length) out.push(pick(rest));
  // shown in a stable order (attack first), not in draw order
  return out.sort((a, b) => (a.kind === b.kind ? DEMO_SKILLS.indexOf(a) - DEMO_SKILLS.indexOf(b) : a.kind === 'attack' ? -1 : 1)).map((s) => s.id);
}

/** The demo's whole state (kept in sessionStorage while it plays; never in the real game's storage). */
export interface DemoState {
  v: 1;
  seed: number;
  /** the floor being played or just played (0-3) */
  floor: number;
  skills: DemoSkillId[];
  /** the offer waiting for a pick (after a won floor 0-2) */
  offer: DemoSkillId[] | null;
  done: boolean;
}
export const newDemo = (seed: number): DemoState => ({ v: 1, seed: seed >>> 0, floor: 0, skills: [], offer: null, done: false });
/** play the current floor; a won floor 0-2 brings the next offer, floor 3 ends the demo */
export function playFloor(s: DemoState): { state: DemoState; fight: DemoFight } {
  const fight = fightFloor(s.floor, s.skills);
  const last = s.floor === FLOORS.length - 1;
  return { fight, state: { ...s, offer: fight.won && !last ? offerSkills(s.seed, s.floor, s.skills) : null, done: last } };
}
/** take one of the offered skills and go up a floor */
export function pickSkill(s: DemoState, id: DemoSkillId): DemoState {
  if (!s.offer?.includes(id)) throw new Error(`skill ${id} is not on offer`);
  return { ...s, skills: [...s.skills, id], offer: null, floor: s.floor + 1 };
}
/** a stored state is one the demo could have made (an edited or old one starts over) */
export function validDemo(x: unknown): x is DemoState {
  const s = x as DemoState;
  if (s?.v !== 1 || typeof s.seed !== 'number' || !Array.isArray(s.skills) || typeof s.floor !== 'number') return false;
  if (s.floor < 0 || s.floor >= FLOORS.length || s.skills.length !== s.floor) return false;
  if (new Set(s.skills).size !== s.skills.length || !s.skills.every((k) => k in SKILL_BY_ID)) return false;
  return s.offer === null || (Array.isArray(s.offer) && s.offer.every((k) => k in SKILL_BY_ID && !s.skills.includes(k)));
}
