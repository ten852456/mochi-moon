/**
 * Pick mode (survey point 1, off-chain Casual only): the board of 19 hexagons, what stands on it, Combos, and how a
 * board becomes a fight. Pure and deterministic. The rounds, cards and market are in ./run.ts.
 */
import { PICK_NUM, simulate, type PickSide } from '../combat';
import { HEROES_BY_ID } from '../heroes';
import { HASTE_BONUS, POWER_BONUS } from '../links';
import { RELICS, RELICS_BY_ID } from '../relics';
import { SKILLS, SKILL_ROLE, hits, isEngine } from '../skills';
import type { Build, CombatResult, Line } from '../types';

/** Bump when a rule, number or price of this mode changes: open runs and saved boards of another version are dropped */
export const PICK_VERSION = 4;

/** the second type each hero's type goes with (the bonus hexagon and half of the Combos ask for it) */
export const FRIEND: Record<Line, Line> = {
  hit: 'poison', dodge: 'hit', shield: 'heal', heal: 'hit', burn: 'poison', poison: 'shield', ice: 'hit', wind: 'ice', gold: 'shield', time: 'heal',
};

/** axial places: 0 = the centre, 1-6 = the inner ring, 7-18 = the outer ring, each clockwise from the upper right */
export const HEXES: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1],
  [1, -2], [2, -2], [2, -1], [2, 0], [1, 1], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-1, -1], [0, -2],
];
const AROUND = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]] as const;
/** neighbours, clockwise from the upper right: the order a Combo looks for its partner */
export const TOUCH: readonly number[][] = HEXES.map(([a, b]) =>
  AROUND.map(([x, y]) => HEXES.findIndex(([c, d]) => c === a + x && d === b + y)).filter((j) => j >= 0));

export type Special = 'corrupted' | 'cursed';
export interface Placed {
  id: string;
  kind: 'skill' | 'passive';
  v: string;
  special?: Special;
}
export type Board = readonly (Placed | null)[];

// ---------------- passive skills (the relics) by tier ----------------
/** Sigil is left out: it needs marks, which this mode does not have */
export const TIER: Record<string, 1 | 2 | 3> = {
  whetstone: 1, featherstep: 1, bastion: 1, vitality: 1, kindling: 1, virulence: 1, gale: 1, luckycoin: 1, sundial: 1, ironhide: 1,
  executioner: 2, counterstep: 2, spikedshield: 2, overflow: 2, meltdown: 2, rot: 2, permafrost: 2, brittle: 2, tailspin: 2, piggybank: 2, oldroots: 2, quickdraw: 2,
  wanderer: 3, twinline: 3, glasscannon: 3, lonewolf: 3,
};
export const PASSIVES = RELICS.filter((r) => TIER[r.id]);

/** passive skills that only this mode has: a pack trait from the market puts its three into the cards */
export type Pack = 'packBlood' | 'packStar';
export interface PassiveInfo { id: string; icon: string; name: [string, string]; desc: () => [string, string] }
export const PICK_PASSIVES: readonly (PassiveInfo & { pack: Pack })[] = [
  { id: 'scars', pack: 'packBlood', icon: '🩹', name: ['แผลเก่า', 'Old scars'], desc: () => [`ทุก skill แรงขึ้น ${PASSIVE_NUM.scar}% ต่อเลือดที่เสียไปในเกมนี้ 1 (ไม่เกิน ${PASSIVE_NUM.scarMax}%)`, `Your skills are ${PASSIVE_NUM.scar}% stronger for each HP you are missing in this game (up to ${PASSIVE_NUM.scarMax}%)`] },
  { id: 'thirst', pack: 'packBlood', icon: '🩸', name: ['กระหาย', 'Thirst'], desc: () => [`ได้เลือดคืน ${PASSIVE_NUM.leech}% ของดาเมจที่ตี`, `Your hits heal you for ${PASSIVE_NUM.leech}% of their damage`] },
  { id: 'bloodmoon', pack: 'packBlood', icon: '🌑', name: ['จันทร์สีเลือด', 'Blood moon'], desc: () => [`ทุก skill แรงขึ้น ${PASSIVE_NUM.moon}% แต่เสียเลือด ${PASSIVE_NUM.moonCost}% ทุกครั้งที่ทำงาน`, `Your skills are ${PASSIVE_NUM.moon}% stronger, but each one costs you ${PASSIVE_NUM.moonCost}% HP when it works`] },
  { id: 'starmap', pack: 'packStar', icon: '🌠', name: ['แผนที่ดาว', 'Star map'], desc: () => [`ทุก skill แรงขึ้น ${PASSIVE_NUM.star}% ต่อ Combo ที่ติดอยู่ 1 อัน`, `Your skills are ${PASSIVE_NUM.star}% stronger for each Combo that is on`] },
  { id: 'brightstar', pack: 'packStar', icon: '🌟', name: ['ดาวเด่น', 'Bright star'], desc: () => [`skill ที่มี Combo ชี้มาหา 2 อันขึ้นไป แรงขึ้น ${PASSIVE_NUM.bright}%`, `A skill that 2 or more Combos link to is ${PASSIVE_NUM.bright}% stronger`] },
  { id: 'secondwind', pack: 'packStar', icon: '🍃', name: ['ลมหายใจที่สอง', 'Second wind'], desc: () => [`เลือดต่ำกว่า ${pctOf(PICK_NUM.windAt)}% ครั้งแรก ฟื้น ${pctOf(PICK_NUM.windHeal)}%`, `The first time you fall under ${pctOf(PICK_NUM.windAt)}% HP, heal ${pctOf(PICK_NUM.windHeal)}%`] },
];
/** their numbers, in % */
export const PASSIVE_NUM = { scar: 3, scarMax: 30, leech: 10, moon: 20, moonCost: 1, star: 2, bright: 30 };
const pctOf = (ppm: number) => ppm / 10_000;
export const passiveOf = (id: string): PassiveInfo => RELICS_BY_ID[id] ?? PICK_PASSIVES.find((p) => p.id === id)!;
/** the pack a passive needs (undefined = it has a tier) */
export const packOf = (id: string): Pack | undefined => PICK_PASSIVES.find((p) => p.id === id)?.pack;
export const typeOf = (k: Pick<Placed, 'id' | 'kind'>): Line | 'none' => {
  if (k.kind === 'skill') return SKILLS[k.id].line;
  if (!RELICS_BY_ID[k.id]) return 'none';
  const g = RELICS_BY_ID[k.id].group;
  return g === 'any' || g === 'cheese' ? 'none' : g;
};

// ---------------- Combo: exactly one per skill, the same on every copy, linked to one neighbour ----------------
export type ComboEffect = 'dmg' | 'power' | 'haste' | 'fire';
export interface Combo {
  /** the type it wants to touch ('any' = every skill) */
  want: Line | 'any';
  e: ComboEffect;
}
/** + damage on every hit of a 'dmg' Combo */
export const COMBO_DMG = 2;
const canHit = (id: string) => Object.values(SKILLS[id].tree).some(hits);
export function comboOf(id: string): Combo {
  const d = SKILLS[id];
  if (isEngine(id)) return { want: 'any', e: 'fire' };
  if (d.line === 'none') return { want: 'any', e: 'haste' };
  // starters and answers look to the friend type, finishers and hero skills to their own type
  const own = !!d.hero || SKILL_ROLE[id] === 'payoff';
  return { want: own ? d.line : FRIEND[d.line], e: own ? 'power' : canHit(id) ? 'dmg' : 'haste' };
}
export interface Link { from: number; to: number }
/** the Combo of the skill on hexagon i: its one partner, or null. A cursed skill has none (unless its owner's trait says so) */
export function linkOf(board: Board, i: number, cursedToo = false): Link | null {
  const k = board[i];
  if (k?.kind !== 'skill' || (k.special === 'cursed' && !cursedToo)) return null;
  const { want } = comboOf(k.id);
  const to = TOUCH[i].find((j) => {
    const n = board[j];
    return n?.kind === 'skill' && (want === 'any' || SKILLS[n.id].line === want);
  });
  return to === undefined ? null : { from: i, to };
}
export const linksOf = (board: Board, cursedToo = false) => board.map((_, i) => linkOf(board, i, cursedToo)).filter((l): l is Link => !!l);

// ---------------- fight ----------------
/** everything a fight needs of one side: what is saved for other players to meet */
export interface Team {
  hero: string;
  /** its costume (a picture only) */
  look?: number;
  board: (Placed | null)[];
  /** the Ultimate is unlocked */
  ult: boolean;
  /** cursed skills can make a Combo (Venom Thornguard's third trait) */
  cursedToo?: true;
  /** HP missing in the game when it went to this fight (Old scars) */
  scars?: number;
}
/** the skills in hexagon order, the passives as relics (this mode's own ones are in sideOf) */
export const buildOf = (t: Team): Build => ({
  hero: t.hero,
  ...(t.look ? { look: t.look } : {}),
  skills: t.board.filter((k) => k?.kind === 'skill').map((k) => ({ id: k!.id, v: k!.v })),
  relics: t.board.filter((k) => k?.kind === 'passive' && !!RELICS_BY_ID[k.id]).map((k) => k!.id),
});
export function sideOf(t: Team): PickSide {
  const at = t.board.map((k, i) => (k?.kind === 'skill' ? i : -1)).filter((i) => i >= 0);
  const own = new Set(t.board.filter((k) => k?.kind === 'passive').map((k) => k!.id));
  const links = linksOf(t.board, t.cursedToo);
  // whole %, added up, for every skill
  const all = 100 + (own.has('scars') ? Math.min(PASSIVE_NUM.scarMax, PASSIVE_NUM.scar * (t.scars ?? 0)) : 0) + (own.has('bloodmoon') ? PASSIVE_NUM.moon : 0) + (own.has('starmap') ? PASSIVE_NUM.star * links.length : 0);
  const bright = (i: number) => own.has('brightstar') && links.filter((l) => l.to === i).length >= 2;
  return {
    ...(own.has('bloodmoon') ? { castCost: PASSIVE_NUM.moonCost * 10_000 } : {}),
    ...(own.has('thirst') ? { leech: PASSIVE_NUM.leech * 10_000 } : {}),
    ...(own.has('secondwind') ? { wind: true } : {}),
    ult: t.ult,
    corrupt: at.map((i) => t.board[i]!.special === 'corrupted'),
    combo: at.map((i) => {
      const l = linkOf(t.board, i, t.cursedToo);
      const e = l && comboOf(t.board[i]!.id).e;
      return { dmg: e === 'dmg' ? COMBO_DMG : 0, power: ((e === 'power' ? 1 + POWER_BONUS : 1) * (all + (bright(i) ? PASSIVE_NUM.bright : 0))) / 100, haste: e === 'haste' ? HASTE_BONUS : 0, to: l ? at.indexOf(l.to) : -1 };
    }),
  };
}
export const teamFight = (a: Team, b: Team, seed: number, round: number): CombatResult =>
  simulate(buildOf(a), buildOf(b), seed, round, { pick: [sideOf(a), sideOf(b)] });

export const heroLine = (hero: string): Line => HEROES_BY_ID[hero].line;
