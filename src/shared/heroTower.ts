// The Tower of the new town: one Tower, 20 floors, three trained heroes who climb by themselves (idle). The fight is
// src/sim/towerFight.ts with the heroes' Hexagon builds, their own stats and their traits; here are the floors, the
// climb, how long it takes, and what it gives. Shared: the server runs the climb once and keeps its floors, the browser
// runs the same climb again to show a fight.
import { P } from '../sim/fixed';
import { MONSTERS_BY_ID, BOSS_OF, normalsFor, type MonsterKind } from '../sim/monsters';
import { buildOf, sideOf } from '../sim/pick/board';
import { Rng, hashSeed } from '../sim/rng';
import { TPS } from '../sim/combat';
import { TOWER_FIGHT_VERSION, towerFight, type TowerFightIn, type TowerHeroIn } from '../sim/towerFight';
import type { Res } from '../sim/farm';
import { statsOf, wearOf, type Hero } from './roster';

export const FLOORS = 20;
export const TEAM = 3;
/** bump when these rules or numbers change (a climb of other rules cannot be watched again) */
export const HERO_TOWER_V = `${TOWER_FIGHT_VERSION}.1`;
/** a floor takes this many times its fight's length, so a fast team is home sooner: first the fight, as long as it is, then a rest before the next */
export const IDLE = 12;
/** after every 5th floor (a boss) the heroes standing heal to full */
export const REST_EVERY = 5;
/** Tower traits */
export const THICK_HP = 1.15;
export const BOSS_DMG = P(0.2);
export const TEAM_HEAL = 0.15;

/**
 * The unit of the monsters' numbers: about the HP of a 1-star hero; then × by floor. First numbers (balance comes last), from tools/hero-tower.ts: a team
 * of 1 star gets to about floor 6, 2 stars 10, 3 stars 14, 5 stars 18 */
const UNIT = 1000;
const FOE_HP = [16.0, 17.7, 19.6, 21.7, 19.2, 26.6, 29.4, 32.6, 36.0, 31.9, 44.1, 48.8, 54.1, 59.8, 53.0, 73.3, 81.1, 89.8, 99.4, 88.0];
const FOE_ATK = [4.0, 4.38, 4.79, 5.24, 4.58, 6.26, 6.85, 7.5, 8.2, 7.18, 9.81, 10.73, 11.74, 12.84, 11.24, 15.37, 16.81, 18.39, 20.11, 17.6];
const foeDef = (n: number) => 40 + 18 * n;

export interface TowerFloor { n: number; monster: string; kind: MonsterKind }
/** the same monsters for everybody, always: a player can learn them and build a team for them */
export const TOWER_FLOORS_NOW: readonly TowerFloor[] = (() => {
  const rng = new Rng(hashSeed('hero-tower', 1));
  const out: TowerFloor[] = [];
  for (let n = 1; n <= FLOORS; n++) {
    const last = out.slice(-2).map((x) => x.monster);
    const monster = BOSS_OF[n] ?? rng.pick(normalsFor(n).filter((m) => !last.includes(m.id))).id;
    out.push({ n, monster, kind: MONSTERS_BY_ID[monster].kind });
  }
  return out;
})();
export const isBoss = (n: number) => !!BOSS_OF[n];

/** what a climb needs of a hero, kept as they were when they left */
export type Climber = Pick<Hero, 't' | 'n' | 'st' | 'lv' | 'iv' | 'tr' | 'build' | 'name' | 'w' | 'w0'>;
export const climberOf = (h: Hero): Climber => structuredClone({
  t: h.t, n: h.n, st: h.st, lv: h.lv, tr: h.tr, ...(h.iv ? { iv: h.iv } : {}), ...(h.build ? { build: h.build } : {}), ...(h.name ? { name: h.name } : {}), w: wearOf(h),
});
/** the stats a hero brings into the Tower, traits included */
export const towerStats = (h: Climber) => {
  const s = statsOf(h);
  return h.tr.includes('thick') ? { ...s, hp: Math.round(s.hp * THICK_HP) } : s;
};
const fighter = (h: Climber, hp: number | null): TowerHeroIn => {
  const team = h.build ?? { hero: h.t, board: [], ult: false };
  return {
    build: buildOf(team), pick: sideOf(team), stats: towerStats(h),
    ...(h.tr.includes('boss') ? { gear: { boss: BOSS_DMG } } : {}),
    ...(h.tr.includes('early') ? { half: true } : {}),
    ...(h.tr.includes('wind') ? { revive: true } : {}),
    ...(hp === 0 ? { down: true } : hp !== null ? { start: { hp } } : {}),
  };
};

/** one floor of a climb. s = the fight's seed, t = ticks; hp and max per hero when it ended (0 = down) */
export interface FloorEnd { n: number; ok: boolean; s: number; t: number; hp: number[]; max: number[] }

/** the fight of floor `n`: `prev` = how the floor before ended */
export function floorFight(team: readonly Climber[], n: number, seed: number, prev?: FloorEnd): TowerFightIn {
  const hp = prev && rested(team, prev);
  return {
    heroes: team.map((h, i) => fighter(h, hp ? hp[i] : null)),
    monster: TOWER_FLOORS_NOW[n - 1].monster, foe: { hpP: P(FOE_HP[n - 1]), atkP: P(FOE_ATK[n - 1]) }, foeDef: foeDef(n), unit: UNIT,
    day: 9, seed,
  };
}
/** HP after the break behind a floor: a boss floor heals the heroes standing to full, Team Heart heals a part; the fallen stay down */
export function rested(team: readonly Climber[], f: FloorEnd): number[] {
  const heal = team.some((h, i) => h.tr.includes('team') && f.hp[i] > 0) ? TEAM_HEAL : 0;
  return f.hp.map((x, i) => (x <= 0 ? 0 : f.n % REST_EVERY === 0 ? f.max[i] : Math.min(f.max[i], x + Math.round(f.max[i] * heal))));
}
/** Run one climb: floor after floor until the team falls or the top is theirs. The same team and seed, the same climb. */
export function climb(team: readonly Climber[], seed: number): FloorEnd[] {
  const out: FloorEnd[] = [];
  for (const { n } of TOWER_FLOORS_NOW) {
    const s = hashSeed(seed, 'floor', n);
    const r = towerFight(floorFight(team, n, s, out[out.length - 1]), { events: false });
    const f: FloorEnd = { n, ok: r.end === 'clear', s, t: r.ticks, hp: r.hp, max: r.maxHp };
    out.push(f);
    if (!f.ok || !f.hp.some((x) => x > 0)) break;
  }
  return out;
}

// ---------- the climb in the town ----------
/** a climb under way, or done and waiting for the player */
export interface Climb { v: string; at: number; team: Climber[]; floors: FloorEnd[] }
/** the best climb: highest floor, then the shortest time, then most heroes standing */
export interface Best { floor: number; alive: number; t: number; at: number; team: Pick<Climber, 't' | 'n' | 'st' | 'name' | 'w'>[] }
export interface TowerRec { /** highest floor ever cleared: its first-time gifts are given */ top: number; runs: number; climb?: Climb; best?: Best }

/** the walk into a room, before the fight's first tick */
export const WALK_MS = 3000;
/** how fast a fight goes: as it is; a test clock at most doubles it, so it can still be watched */
export const fightSpeed = (scale = 1) => Math.min(2, Math.max(1, scale));
/** real ms of a floor's fight, the walk in included (`scale`: test clock) */
export const fightMs = (f: Pick<FloorEnd, 't'>, scale = 1) => WALK_MS + ((f.t / TPS) * 1000) / fightSpeed(scale);
/** real ms a floor takes: its fight, then the rest */
export const floorMs = (f: Pick<FloorEnd, 't'>, scale = 1) => fightMs(f, scale) + Math.max(0, (f.t / TPS) * 1000 * IDLE - fightMs(f)) / scale;
/**
 * Where a climb is by now. done = the floors whose fight is over; rest = they wait on the last of those for the next one;
 * gone / left = ms since this fight or rest began, and until it ends; all = until the last fight is over (nobody rests after it).
 */
export function progress(c: Pick<Climb, 'at' | 'floors'>, now: number, scale = 1): { done: number; rest: boolean; gone: number; left: number; all: number; over: boolean } {
  let t = now - c.at;
  const n = c.floors.length;
  const all = Math.max(0, c.floors.reduce((a, f, i) => a + (i < n - 1 ? floorMs(f, scale) : fightMs(f, scale)), 0) - t);
  for (let i = 0; i < n; i++) {
    const fight = fightMs(c.floors[i], scale);
    if (t < fight) return { done: i, rest: false, gone: t, left: fight - t, all, over: false };
    const ms = floorMs(c.floors[i], scale);
    if (i < n - 1 && t < ms) return { done: i + 1, rest: true, gone: t - fight, left: ms - t, all, over: false };
    t -= ms;
  }
  return { done: n, rest: false, gone: 0, left: 0, all: 0, over: true };
}
/** order of the board, the better one first */
export const byBest = (a: Best, b: Best) => b.floor - a.floor || a.t - b.t || b.alive - a.alive || a.at - b.at;
/** what the floors they finished amount to */
export function bestOf(c: Climb, done: number): Best | null {
  const won = c.floors.slice(0, done).filter((f) => f.ok);
  const last = won[won.length - 1];
  if (!last) return null;
  return { floor: last.n, alive: last.hp.filter((x) => x > 0).length, t: won.reduce((a, f) => a + f.t, 0), at: c.at, team: c.team.map(({ t, n, st, name, w }) => ({ t, n, st, ...(name ? { name } : {}), ...(w ? { w } : {}) })) };
}

export type Loot = Partial<Record<Res | 'stardust', number>> & { eggs?: ('tower' | 'boss')[] };
/** every cleared floor gives this at every climb */
export const floorLoot = (n: number): Loot => ({ wood: 8 + 2 * n, ore: 5 + n, ...(isBoss(n) ? { crystal: n / 5 } : {}) });
/** and this the first time */
export const firstLoot = (n: number): Loot => ({ stardust: isBoss(n) ? 20 * n : 10 + 2 * n, ...(isBoss(n) ? { eggs: [n % 10 ? 'tower' : 'boss'] as ('tower' | 'boss')[] } : {}) });
export function addLoot(a: Loot, b: Loot): Loot {
  const out: Loot = { ...a };
  for (const k of ['wood', 'ore', 'crystal', 'stardust'] as const) if (b[k]) out[k] = (out[k] ?? 0) + b[k]!;
  if (b.eggs) out.eggs = [...(out.eggs ?? []), ...b.eggs];
  return out;
}
/** everything the first `done` floors of a climb give a player whose record is `top` */
export function lootOf(floors: readonly FloorEnd[], done: number, top: number): Loot {
  let out: Loot = {};
  for (const f of floors.slice(0, done)) if (f.ok) out = addLoot(addLoot(out, floorLoot(f.n)), f.n > top ? firstLoot(f.n) : {});
  return out;
}
