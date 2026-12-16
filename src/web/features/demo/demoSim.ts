/**
 * The Knight demo's rules (features/demo): a new player's first minute, played in the browser only. The Knight climbs
 * 4 Tower floors ALONE with the real Tower fight (sim/towerFight.ts, untouched): Puff Slime, Moon Bat, Ember Imp, then
 * Big Mama Slime. He starts with one skill (Raise Shield) and picks one more after each cleared floor, from 3 offered
 * out of a fixed pool of real skills. Floors 1-3 are always cleared and Big Mama Slime always wins (the story goes on
 * from there): the monster scales below are tuned for that and tests/onboarding-check.ts plays every pick order.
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
  { n: 3, monster: 'imp', hpP: P(0.035), atkP: P(0.25) },
  { n: 4, monster: 'bigslime', hpP: P(0.12), atkP: P(0.5) },
];
export const BOSS_FLOOR = FLOORS.length - 1;

export const demoBuild = (picks: readonly string[]): Build => ({ hero: 'knight', skills: [STARTER.id, ...picks].map((id) => ({ id, v: '' })) });

/** the fight's input: the Knight at full HP (he rests at the lantern between floors), a fixed seed per floor */
export function floorInput(f: number, picks: readonly string[]): TowerFightIn {
  const fl = FLOORS[f];
  return { heroes: [{ build: demoBuild(picks) }], monster: fl.monster, foe: { hpP: fl.hpP, atkP: fl.atkP }, day: TOWER_DAY, seed: hashSeed('mm-knight-demo', fl.n) };
}
export function fightFloor(f: number, picks: readonly string[]): TowerFightOut {
  return towerFight(floorInput(f, picks), { events: false });
}
/** the floor as the Tower scene replays it (towerScene.ts playRoom: replayFloor(log) runs the fight again) */
export function floorLog(f: number, picks: readonly string[]): FloorLog {
  const fl = FLOORS[f];
  const input = floorInput(f, picks);
  const r = towerFight(input, { events: false });
  return {
    n: fl.n, mods: [], monster: fl.monster, kind: MONSTERS_BY_ID[fl.monster].kind, cleared: r.end === 'clear', end: r.end, ticks: r.ticks,
    hp: [[r.maxHp[0]], [r.hp[0]]], maxHp: r.maxHp, foe: r.foeHp, foeMax: r.foeMax, tokens: r.breaks ? [{ k: 'break', n: r.breaks }] : [], fight: input,
  };
}

// ---------- the demo's state (sessionStorage while it plays; never anywhere else) ----------
export interface DemoState {
  v: 2;
  seed: number;
  /** the floor being played, or the floor just cleared while `offer` is open (0-3) */
  floor: number;
  /** skills picked after floors 1, 2, 3 (the starter is not in it) */
  picks: string[];
  /** 3 skills offered after the floor just cleared (null: none open) */
  offer: string[] | null;
  /** the boss fight was played (the Knight lost) */
  done: boolean;
}
export const newDemo = (seed: number): DemoState => ({ v: 2, seed: seed >>> 0, floor: 0, picks: [], offer: null, done: false });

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

/** the floor was played: a normal floor opens the offer; the boss ends the demo */
export function afterFloor(s: DemoState): DemoState {
  if (s.floor >= BOSS_FLOOR) return { ...s, done: true, offer: null };
  return { ...s, offer: offerSkills(s.seed, s.floor, s.picks) };
}
/** a skill from the offer: on to the next floor */
export function pickSkill(s: DemoState, id: string): DemoState {
  if (!s.offer?.includes(id)) throw new Error(`demo: ${id} is not on offer`);
  return { ...s, picks: [...s.picks, id], offer: null, floor: s.floor + 1 };
}
/** a stored state that adds up (sessionStorage can be edited: anything else starts over) */
export function validDemo(x: unknown): x is DemoState {
  const s = x as DemoState;
  if (s?.v !== 2 || typeof s.seed !== 'number' || !Array.isArray(s.picks) || typeof s.floor !== 'number' || typeof s.done !== 'boolean') return false;
  if (!Number.isInteger(s.floor) || s.floor < 0 || s.floor > BOSS_FLOOR) return false;
  if (new Set(s.picks).size !== s.picks.length || !s.picks.every((k) => DEMO_SKILLS.some((d) => d.id === k))) return false;
  if (s.picks.length !== s.floor) return false;
  if (s.offer !== null && (!Array.isArray(s.offer) || s.offer.join() !== offerSkills(s.seed, s.floor, s.picks).join())) return false;
  if (s.done && (s.floor !== BOSS_FLOOR || s.offer !== null)) return false;
  return true;
}
