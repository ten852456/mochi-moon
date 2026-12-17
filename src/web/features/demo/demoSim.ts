/**
 * The Knight demo's rules (features/demo): a new player's first minute, played in the browser only. The Knight walks up
 * to the Tower ALONE with one skill (Raise Shield), picks one more before each of floors 1-4 (3 offered from a fixed
 * pool of real skills), clears them with the real Tower fight (sim/towerFight.ts, untouched), then meets Big Mama
 * Slime on floor 5, her floor in the real Tower. That fight is real too until her ultimate, Body Slam, first lands:
 * the demo's script makes that blow the one that knocks the Knight out (the story goes on from there). The monster
 * scales below are tuned for it and tests/onboarding-check.ts plays every pick order: floors 1-4 are always cleared,
 * the Knight always stands and she always lives until the Slam.
 * Nothing here is saved, sent or carried into the game: no wallet, no server, no chain, no reward.
 * Pure: the fights use fixed seeds and the offers a seeded generator (no global randomness, no clock).
 */
import { TOWER_DAY, type FloorLog } from '../../../sim/tower';
import { towerFight, type TowerFightIn, type TowerFightOut } from '../../../sim/towerFight';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { P } from '../../../sim/fixed';
import { hashSeed } from '../../../sim/rng';
import type { Build } from '../../../sim/types';

export interface DemoSkill {
  id: string;
  kind: 'atk' | 'def';
  th: string;
  en: string;
  thDesc: string;
  enDesc: string;
}
/** the skill the Knight starts with */
export const STARTER: DemoSkill = { id: 'shield', kind: 'def', th: 'ยกโล่', en: 'Raise Shield', thDesc: 'ได้โล่ แล้วตีเบาๆ', enDesc: 'A shield, then a light hit' };
/** the controlled pool (real skills of the game, Lv1) */
export const DEMO_SKILLS: DemoSkill[] = [
  { id: 'strike', kind: 'atk', th: 'ฟัน', en: 'Strike', thDesc: 'ฟันเร็ว ใช้บ่อย', enDesc: 'A quick, frequent hit' },
  { id: 'heavy', kind: 'atk', th: 'ทุบหนัก', en: 'Heavy Blow', thDesc: 'ตีแรง ทะลุโล่ครึ่งหนึ่ง', enDesc: 'A big hit, half of it through shields' },
  { id: 'bulwark', kind: 'atk', th: 'โล่กระแทก', en: 'Shield Bash', thDesc: 'ตีแรงขึ้นตามโล่ที่มี', enDesc: 'Hits harder the more shield you have' },
  { id: 'rampage', kind: 'atk', th: 'คลั่ง', en: 'Rampage', thDesc: 'ตี 2 ครั้ง ดูดเลือดกลับ', enDesc: 'Two hits that heal you a little' },
  { id: 'frost', kind: 'atk', th: 'ลูกน้ำแข็ง', en: 'Frost Bolt', thDesc: 'ตีแรงและแช่แข็งศัตรู 1 วิ', enDesc: 'A strong hit that freezes the foe for 1 s' },
  { id: 'ignite', kind: 'atk', th: 'จุดไฟ', en: 'Ignite', thDesc: 'เผาศัตรูต่อเนื่อง', enDesc: 'Sets the foe on fire' },
  { id: 'stoneskin', kind: 'def', th: 'ผิวหิน', en: 'Stoneskin', thDesc: 'ได้โล่ แล้วตีตามโล่', enDesc: 'A shield, then a hit from it' },
  { id: 'mend', kind: 'def', th: 'ฟื้นฟู', en: 'Mend', thDesc: 'ฟื้นเลือด และยืนหยัดได้นานขึ้น', enDesc: 'Heals, and helps you hold on' },
  { id: 'ironwill', kind: 'def', th: 'ใจเหล็ก', en: 'Iron Will', thDesc: 'รอดจากการโดนตีที่ควรล้ม', enDesc: 'Survives a blow that would knock you down' },
];
export const SKILL_BY_ID: Record<string, DemoSkill> = Object.fromEntries([STARTER, ...DEMO_SKILLS].map((s) => [s.id, s]));
export type DemoSkillId = string;

export interface DemoFloor {
  n: number;
  monster: string;
  /** the monster's HP and damage ×ppm (the Knight fights alone: the Tower's numbers are made for 3 heroes) */
  hpP: number;
  atkP: number;
}
export const FLOORS: DemoFloor[] = [
  { n: 1, monster: 'slime', hpP: P(0.012), atkP: P(0.4) },
  { n: 2, monster: 'bat', hpP: P(0.02), atkP: P(0.4) },
  { n: 3, monster: 'spore', hpP: P(0.03), atkP: P(0.7) },
  { n: 4, monster: 'imp', hpP: P(0.05), atkP: P(0.5) },
  { n: 5, monster: 'bigslime', hpP: P(0.06), atkP: P(0.5) },
];
export const BOSS_FLOOR = FLOORS.length - 1;
/** the boss's ultimate that ends the demo */
export const FINISHER = 'bodyslam';

export const demoBuild = (picks: readonly string[]): Build => ({ hero: 'knight', skills: [STARTER.id, ...picks].map((id) => ({ id, v: '' })) });

/** the fight's input: the Knight at full HP (he rests at the lantern between floors), a fixed seed per floor */
export function floorInput(f: number, picks: readonly string[]): TowerFightIn {
  const fl = FLOORS[f];
  return { heroes: [{ build: demoBuild(picks) }], monster: fl.monster, foe: { hpP: fl.hpP, atkP: fl.atkP }, day: TOWER_DAY, seed: hashSeed('mm-knight-demo', fl.n) };
}

/**
 * The boss fight's script: the real fight up to Body Slam's first landing, which takes all the Knight has left (HP
 * and shield) and ends it. Null when the fight never gets there standing (the tests make sure it always does).
 */
export function scriptFinish(r: TowerFightOut): TowerFightOut | null {
  const i = r.events.findIndex((e) => e.type === 'move' && e.ult && e.move === FINISHER);
  if (i < 0) return null;
  const before = r.events[i].s;
  if (before.hp[0] <= 0 || before.hp[1] <= 0) return null;
  const t = r.events[i].t;
  const s = { ...before, hp: [0, before.hp[1]], sh: [0, before.sh[1]] };
  const events: TowerFightOut['events'] = [
    ...r.events.slice(0, i + 1),
    { type: 'damage', amount: before.hp[0], blocked: before.sh[0], src: FINISHER, kind: 'hit', by: 3, t, w: 0, s },
    { type: 'end', end: 'wipe', t, w: -1, s },
  ];
  return { ...r, events, end: 'wipe', ticks: t, hp: [0], foeHp: before.hp[1] };
}

/** a floor's fight as the scene plays it (with its events): the real fight, the boss's with its scripted finish */
export function fightOut(f: number, picks: readonly string[]): TowerFightOut {
  const r = towerFight(floorInput(f, picks), { events: true });
  if (f !== BOSS_FLOOR) return r;
  const end = scriptFinish(r);
  if (!end) throw new Error('demo: the boss fight never reached Body Slam');
  return end;
}
/** the result only (the tests' sweep): normal floors without events */
export function fightFloor(f: number, picks: readonly string[]): TowerFightOut {
  return f === BOSS_FLOOR ? fightOut(f, picks) : towerFight(floorInput(f, picks), { events: false });
}
/** the floor as the Tower scene shows it (its rooms, the result card); the fight itself comes from fightOut */
export function floorLog(f: number, picks: readonly string[], r: TowerFightOut = fightFloor(f, picks)): FloorLog {
  const fl = FLOORS[f];
  return {
    n: fl.n, mods: [], monster: fl.monster, kind: MONSTERS_BY_ID[fl.monster].kind, cleared: r.end === 'clear', end: r.end, ticks: r.ticks,
    hp: [[r.maxHp[0]], [r.hp[0]]], maxHp: r.maxHp, foe: r.foeHp, foeMax: r.foeMax, tokens: r.breaks ? [{ k: 'break', n: r.breaks }] : [], fight: floorInput(f, picks),
  };
}
/** the skills the Knight has on floor f: the starter, then one pick before each floor up to f (none before the boss) */
export const picksFor = (f: number, picks: readonly string[]) => picks.slice(0, Math.min(f + 1, BOSS_FLOOR));

/** coins a cleared demo floor drops: the Tower scene's loot burst shows exactly this many (towerScene lootOf) */
export const demoCoins = (n: number) => 7 + Math.min(4, n);

// ---------- the demo's state (sessionStorage while it plays; never anywhere else) ----------
export interface DemoState {
  v: 3;
  seed: number;
  /** the floor to play next (0-4: floors 1-5) */
  floor: number;
  /** skills picked before floors 1-4 (the starter is not in it) */
  picks: string[];
  /** 3 skills offered before this floor (null: picked already, or the boss floor) */
  offer: string[] | null;
  /** the boss fight was played (the Knight fell) */
  done: boolean;
}
export const newDemo = (seed: number): DemoState => ({ v: 3, seed: seed >>> 0, floor: 0, picks: [], offer: offerSkills(seed >>> 0, 0, []), done: false });

/** small seeded generator (mulberry32) for the offers */
export function demoRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 3 different skills not taken yet, at least one attack and one defense skill while both remain */
export function offerSkills(seed: number, floor: number, taken: readonly string[]): string[] {
  const rnd = demoRng(hashSeed('mm-demo-offer', seed, floor));
  const left = DEMO_SKILLS.filter((s) => !taken.includes(s.id));
  const atk = left.filter((s) => s.kind === 'atk'), def = left.filter((s) => s.kind === 'def');
  const take = (from: DemoSkill[]) => from.splice(Math.floor(rnd() * from.length), 1)[0];
  const out: DemoSkill[] = [];
  if (atk.length) out.push(take(atk));
  if (def.length) out.push(take(def));
  const rest = [...atk, ...def];
  while (out.length < 3 && rest.length) out.push(take(rest));
  // shuffle the 3 so the attack skill is not always first
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.map((s) => s.id);
}

/** the floor was played: on to the next one (its offer opens), or after the boss the demo ends */
export function afterFloor(s: DemoState): DemoState {
  if (s.floor >= BOSS_FLOOR) return { ...s, done: true, offer: null };
  const floor = s.floor + 1;
  return { ...s, floor, offer: floor < BOSS_FLOOR ? offerSkills(s.seed, floor, s.picks) : null };
}
/** a skill from the offer: the floor can be played */
export function pickSkill(s: DemoState, id: string): DemoState {
  if (!s.offer?.includes(id)) throw new Error(`demo: ${id} is not on offer`);
  return { ...s, picks: [...s.picks, id], offer: null };
}
/**
 * What this demo run earned, for its last screen: the floors it cleared (the same fights the scene played), the coins
 * their loot dropped, and the skills the Knight learned. Demo only: none of it carries into the game.
 */
export function demoRewards(s: DemoState): { cleared: number[]; coins: number; skills: string[] } {
  const last = s.done ? s.floor : s.floor - 1;
  const cleared: number[] = [];
  for (let f = 0; f <= Math.min(last, BOSS_FLOOR); f++) if (fightOut(f, picksFor(f, s.picks)).end === 'clear') cleared.push(FLOORS[f].n);
  return { cleared, coins: cleared.reduce((a, n) => a + demoCoins(n), 0), skills: [STARTER.id, ...s.picks] };
}
/** a stored state that adds up (sessionStorage can be edited: anything else starts over) */
export function validDemo(x: unknown): x is DemoState {
  const s = x as DemoState;
  if (s?.v !== 3 || typeof s.seed !== 'number' || !Array.isArray(s.picks) || typeof s.floor !== 'number' || typeof s.done !== 'boolean') return false;
  if (!Number.isInteger(s.floor) || s.floor < 0 || s.floor > BOSS_FLOOR) return false;
  if (new Set(s.picks).size !== s.picks.length || !s.picks.every((k) => DEMO_SKILLS.some((d) => d.id === k))) return false;
  const open = s.floor < BOSS_FLOOR && s.picks.length === s.floor;
  if (s.picks.length !== Math.min(s.floor + (open ? 0 : 1), BOSS_FLOOR)) return false;
  if (open !== (s.offer !== null)) return false;
  if (s.offer !== null && (!Array.isArray(s.offer) || s.offer.join() !== offerSkills(s.seed, s.floor, s.picks).join())) return false;
  if (s.done && s.floor !== BOSS_FLOOR) return false;
  return true;
}
