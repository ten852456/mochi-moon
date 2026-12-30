// The Guild's town: every hero is one hero of their own. They come from the Guild untrained ("rookie"), can do town
// work, and can enter the Arena once: a won run trains them for good with the build it made (1 star, a first trait), a
// lost run takes them away forever. Trained heroes gain EXP at the Training Ground: level 10 gives the next star, up to 5.
// Rules only (no clock, no dice of its own), shared by the server (src/server/routes/roster.ts) and the client.
import { STARTERS, type Res } from '../sim/farm';
import type { Sold } from './heroMarket';
import type { TowerRec } from './heroTower';
import { Rng, hashSeed } from '../sim/rng';
import type { Team } from '../sim/pick/board';
import * as C from '../sim/cosmetics';
import { L } from './i18n';

/** picks the Guild holds for a player, and how long one takes to come back */
export const PICKS_MAX = 5;
export const PICK_MS = 3 * 3_600_000;
export const OFFER = 3;
/** Hero Hall sizes and what each next one costs */
export const HALL: { cap: number; cost: Partial<Record<Res, number>> }[] = [
  { cap: 5, cost: {} },
  { cap: 8, cost: { wood: 120 } },
  { cap: 12, cost: { wood: 300, ore: 150 } },
  { cap: 16, cost: { wood: 700, ore: 400, crystal: 5 } },
  { cap: 20, cost: { wood: 1500, ore: 900, crystal: 15 } },
];
/** a new hero type: the first call is free, each one after costs this much more stardust */
export const CALL_STEP = 300;
/** today's hero comes this many times as often as each other type */
export const FEATURED = 3;
/** the Tower opens with this many trained heroes */
export const TOWER_TEAM = 3;

export type TraitId = 'fast' | 'learner' | 'thick' | 'boss' | 'early' | 'team' | 'wind' | 'paws';
/** r: 0 common, 1 rare, 2 epic */
export const TRAITS: Record<TraitId, { r: 0 | 1 | 2; name: () => string; what: () => string }> = {
  fast: { r: 0, name: () => L('มือไว', 'Fast Hands'), what: () => L('ทำงานในเมืองเร็วขึ้น 20%', 'Town work 20% faster') },
  learner: { r: 0, name: () => L('หัวไว', 'Quick Learner'), what: () => L('ได้ EXP จากการฝึกเพิ่ม 25%', '25% more training EXP') },
  thick: { r: 0, name: () => L('ขนหนา', 'Thick Fur'), what: () => L('เลือดในหอคอยเพิ่ม 15%', '15% more HP in the Tower') },
  boss: { r: 1, name: () => L('นักล่าบอส', 'Boss Hunter'), what: () => L('ดาเมจใส่บอสเพิ่ม 20%', '20% more damage to bosses') },
  early: { r: 1, name: () => L('ตื่นเช้า', 'Early Bird'), what: () => L('เริ่มไฟต์ในหอคอยด้วยพลังครึ่งหลอด', 'Starts Tower fights half charged') },
  team: { r: 1, name: () => L('หัวใจทีม', 'Team Heart'), what: () => L('ฟื้นเลือดให้ทีมหลังผ่านชั้น', 'Heals the team after a floor') },
  wind: { r: 2, name: () => L('ลมหายใจที่สอง', 'Second Wind'), what: () => L('ฟื้นคืนชีพ 1 ครั้งต่อไฟต์ในหอคอย', 'Revives once in each Tower fight') },
  paws: { r: 2, name: () => L('อุ้งเท้าทองคำ', 'Golden Paws'), what: () => L('ทำงานในเมืองมีโอกาสเจอไข่', 'Town work can find an egg') },
};
const BY_RARITY = [0, 1, 2].map((r) => (Object.keys(TRAITS) as TraitId[]).filter((t) => TRAITS[t].r === r));
/** the stars at which a hero's 1st, 2nd and 3rd trait open */
export const TRAIT_STARS = [1, 3, 5];
export const MAX_STARS = 5;
/** the level at which a hero is ready for the next star (and starts again at level 1) */
export const MAX_LV = 10;
/**
 * What stars 2 to 5 cost (the first is won in the Arena). Each fits the warehouse a player can have by then: up to star 4
 * a Lv1 yard's, star 5 a Lv2 yard's (tests/roster-check.ts).
 */
export const STAR_COST: Record<number, Partial<Record<Res, number>>> = {
  2: { wood: 100, ore: 60 },
  3: { wood: 240, ore: 160, crystal: 3 },
  4: { wood: 450, ore: 300, crystal: 8 },
  5: { wood: 900, ore: 600, crystal: 15 },
};
/** heroes who can train at once */
export const TRAIN_PLACES = 3;
/** EXP from level `lv` to the next one at `st` stars. A minute at the Training Ground gives 1 EXP */
export const expNeed = (st: number, lv: number) => st * (10 + 5 * lv);
export const LEARNER = 1.25;

// ---------- stats: for the Tower. The Arena never reads them (every run there starts equal) ----------
export type Stat = 'hp' | 'atk' | 'def';
export const STATS: Stat[] = ['hp', 'atk', 'def'];
/**
 * A hero's own roll: percent above or below the type's stats, in the order of STATS. Fixed for life, seen on the Guild's
 * poster. Each is two dice, so the ends of the range are rare.
 */
export type Roll = [number, number, number];
export const SPREAD = 20;
export function rollStats(seed: number): Roll {
  const rng = new Rng(hashSeed(seed, 'stats'));
  const one = () => rng.int(SPREAD + 1) + rng.int(SPREAD + 1) - SPREAD;
  return [one(), one(), one()];
}
/** a rookie's stats by type (the middle of the range), in the spirit of how they fight in the Arena */
const BASE: Record<string, Record<Stat, number>> = {
  assassin: { hp: 500, atk: 120, def: 40 },
  duelist: { hp: 475, atk: 105, def: 60 },
  knight: { hp: 625, atk: 70, def: 100 },
  berserker: { hp: 650, atk: 100, def: 55 },
  pyro: { hp: 525, atk: 110, def: 40 },
  thornguard: { hp: 600, atk: 80, def: 80 },
  witch: { hp: 500, atk: 95, def: 55 },
  chrono: { hp: 550, atk: 75, def: 70 },
  luckycat: { hp: 550, atk: 90, def: 55 },
  sage: { hp: 625, atk: 65, def: 85 },
};
/** a star gives 80% of the rookie's stats, a level 5%: every step adds to all three, and a new star at level 1 beats the old one at level 10 */
export const STAR_GAIN = 0.8;
export const LV_GAIN = 0.05;
type Grown = Pick<Hero, 't' | 'st' | 'lv' | 'iv'>;
export function statsOf(h: Grown): Record<Stat, number> {
  const k = 1 + STAR_GAIN * h.st + LV_GAIN * (h.lv - 1);
  const b = BASE[h.t] ?? BASE.knight;
  const [hp, atk, def] = STATS.map((s, i) => Math.round((b[s] * (100 + (h.iv?.[i] ?? 0)) * k) / 100));
  return { hp, atk, def };
}
/** the lowest and highest stats a hero of this type can have at this star and level */
export const rangeOf = (h: Grown) => ({ lo: statsOf({ ...h, iv: [-SPREAD, -SPREAD, -SPREAD] }), hi: statsOf({ ...h, iv: [SPREAD, SPREAD, SPREAD] }) });
/** one number to compare heroes */
export const powerOf = (h: Grown) => { const s = statsOf(h); return Math.round(s.hp / 10 + s.atk * 0.6 + s.def * 0.5); };

/** a hero the Guild offers: 0 stars, no trait yet, in the first costume they own (looks only), with their own stat roll */
export interface Offer { t: string; w0?: C.Wear; iv?: Roll }
export interface Hero extends Offer {
  /** this player's hero number, never used twice */
  n: number;
  /** 0 = rookie, 1 to 5 = trained */
  st: number;
  /** level at this star (1 to MAX_LV) and the EXP toward the next one */
  lv: number;
  xp: number;
  /** the traits open so far, one for each of TRAIT_STARS reached */
  tr: TraitId[];
  /** what they wear now, once changed in the Dressing Room (none = their first costume) */
  w?: C.Wear;
  /** the name tag their player gave them (from the first star on) */
  name?: string;
  /** at the Training Ground: when their EXP was last counted */
  at?: number;
  /** the build of the run that trained them */
  build?: Team;
  /** offered at the Market (heroMarket.ts); `id` names the offer, never its player */
  sale?: { id: string; price: number; at: number };
}
export interface Roster {
  heroes: Hero[];
  seq: number;
  /** Hero Hall size (index of HALL) */
  hall: number;
  /** Guild picks left, and since when the next one is on its way */
  picks: number;
  picksAt: number;
  offer: Offer[];
  /** heroes ever taken in, Arena runs finished, runs won */
  got: number;
  runs: number;
  wins: number;
  t: number;
  /** the Tower: the climb under way, the best one (heroTower.ts) */
  tower?: TowerRec;
  /** a hero of theirs once had 5 stars: the Ritual is open (heroRitual.ts) */
  five?: true;
  /** the Market: the last heroes sold, newest first; the trader's heroes bought today */
  sold?: Sold[];
  trader?: { day: string; got: string[] };
}
/** the hero is up in the Tower */
export const climbing = (r: Pick<Roster, 'tower'>, key: string) => !!r.tower?.climb?.team.some((h) => keyOf(h) === key);
/** the hero's name in town jobs and requests */
export const keyOf = (h: Pick<Hero, 't' | 'n'>) => `${h.t}#${h.n}`;
export const heroAt = (r: Roster, key: unknown) => r.heroes.find((h) => keyOf(h) === key);
export const capOf = (r: Pick<Roster, 'hall'>) => HALL[r.hall].cap;

/** one more star, back to level 1; at 1, 3 and 5 stars a trait they do not have yet */
function addStar(h: Hero, seed: number) {
  h.st++;
  h.lv = 1;
  h.xp = 0;
  if (!TRAIT_STARS.includes(h.st)) return;
  const rng = new Rng(hashSeed(seed, 'trait'));
  for (;;) {
    const x = rng.next();
    const t = rng.pick(BY_RARITY[x < 0.6 ? 0 : x < 0.9 ? 1 : 2]);
    if (!h.tr.includes(t)) return void h.tr.push(t);
  }
}
/** a rookie grown to `st` stars (the trader's heroes) */
export function grow(h: Hero, st: number, seed: number) {
  while (h.st < st) addStar(h, hashSeed(seed, 'star', h.st));
}
export const NAME_MAX = 14;
export const wearOf = (h: Pick<Hero, 'w' | 'w0'>): C.Wear => h.w ?? h.w0 ?? {};
/** how often a first costume has something in each slot; the rarity of its colour */
const FIRST: Record<C.CosSlot, number> = { outfit: 1, fur: 0.55, ears: 0.45, face: 0.45, back: 0.35, charm: 0.35, headgear: 0.4, weapon: 0.4, aura: 0.1 };
const FIRST_RARITY: [C.Rarity, number][] = [['legendary', 0.01], ['epic', 0.07], ['rare', 0.25], ['common', 1]];
/** A random first costume for a hero type. Looks only: it never reaches a fight. */
export function rollWear(t: string, seed: number): C.Wear {
  const rng = new Rng(hashSeed(seed, 'costume'));
  const out: C.Wear = {};
  for (const slot of C.COS_SLOTS) {
    const own = C.CLASS_LOCKS[t]?.includes(slot);
    if (rng.next() >= FIRST[slot] || C.BARE[t]?.includes(slot)) continue;
    const part = own ? C.classPartId(t, slot) : rng.pick(C.PARTS.filter((p) => p.slot === slot)).id;
    const x = rng.next();
    const r = FIRST_RARITY.find(([, p]) => x < p)![0];
    const n = rng.pick(C.COLOUR_RARITY.flatMap((c, i) => (c === r ? [i + 1] : [])));
    if (!own || n > 1) out[slot] = C.variantId(part, n); // colour 1 of a class part is the class look
  }
  return out;
}
/** 3 heroes of different types the player has */
export function rollOffer(types: readonly string[], seed: number): Offer[] {
  const rng = new Rng(hashSeed(seed, 'guild'));
  const left = [...types];
  const out: Offer[] = [];
  while (out.length < OFFER && left.length) {
    const t = left.splice(rng.int(left.length), 1)[0];
    out.push({ t, w0: rollWear(t, hashSeed(seed, `look${out.length}`)), iv: rollStats(hashSeed(seed, `iv${out.length}`)) });
  }
  return out;
}
export const newRoster = (types: readonly string[], seed: number, now: number): Roster =>
  ({ heroes: [], seq: 0, hall: 0, picks: PICKS_MAX, picksAt: now, offer: rollOffer(types, seed), got: 0, runs: 0, wins: 0, t: now });

/** the picks that came back since the last look (`scale`: test clock) */
export function refill(r: Roster, now: number, scale = 1) {
  const every = PICK_MS / scale;
  if (r.picks >= PICKS_MAX) return void (r.picksAt = now);
  const n = Math.max(0, Math.floor((now - r.picksAt) / every));
  r.picks = Math.min(PICKS_MAX, r.picks + n);
  r.picksAt = r.picks >= PICKS_MAX ? now : r.picksAt + n * every;
}
/** real ms until the next pick (0 = the Guild holds all of them) */
export const nextPickIn = (r: Roster, now: number, scale = 1) => (r.picks >= PICKS_MAX ? 0 : Math.max(0, Math.ceil(r.picksAt + PICK_MS / scale - now)));

/** Take hero `i` of the offer in. Returns the hero, or why not. */
export function takeOffer(r: Roster, i: unknown, types: readonly string[], seed: number, now: number, scale = 1): Hero | string {
  refill(r, now, scale);
  const o = Number.isInteger(i) ? r.offer[i as number] : undefined;
  if (!o) return 'bad op';
  if (r.picks <= 0) return 'no Guild picks left';
  if (r.heroes.length >= capOf(r)) return 'Hero Hall is full';
  if (r.picks === PICKS_MAX) r.picksAt = now; // the clock starts with the first pick used
  r.picks--;
  r.got++;
  const h: Hero = { ...o, n: ++r.seq, st: 0, lv: 1, xp: 0, tr: [] };
  r.heroes.push(h);
  r.offer = rollOffer(types, seed);
  return h;
}
/** The hero's Arena run is over: trained for good with its build, or gone forever. */
export function endRun(r: Roster, key: string, won: boolean, build: Team, seed: number): boolean {
  const h = heroAt(r, key);
  if (!h || h.st) return false;
  r.runs++;
  if (won) {
    r.wins++;
    addStar(h, seed);
    h.build = build;
  } else r.heroes = r.heroes.filter((x) => x !== h);
  return true;
}

// ---------- one job at a time ----------
/** What keeps a hero from doing anything else, until the player calls them back. */
export type Doing = 'arena' | 'tower' | 'sale' | 'training' | 'work';
/** `at`: what the roster does not know (their place in the Arena and in the yards) */
export const doing = (r: Pick<Roster, 'tower'>, h: Hero, at: { arena: boolean; work: boolean }): Doing | null =>
  at.arena ? 'arena' : climbing(r, keyOf(h)) ? 'tower' : h.sale ? 'sale' : h.at !== undefined ? 'training' : at.work ? 'work' : null;
export const BUSY: Record<Doing, string> = { arena: 'hero is in the Arena', tower: 'hero is in the Tower', sale: 'hero is for sale', training: 'hero already in training', work: 'hero is at work' };

// ---------- the Training Ground ----------
export const training = (r: Pick<Roster, 'heroes'>) => r.heroes.filter((h) => h.at !== undefined);
export const starReady = (h: Hero) => h.st > 0 && h.st < MAX_STARS && h.lv >= MAX_LV;
/** Count the EXP trained since the last look (`scale`: test clock). At level 10 they wait for their star. */
export function train(r: Pick<Roster, 'heroes'>, now: number, scale = 1) {
  for (const h of training(r)) {
    if (h.lv < MAX_LV) h.xp += (Math.max(0, now - h.at!) * scale * (h.tr.includes('learner') ? LEARNER : 1)) / 60_000;
    h.at = now;
    while (h.lv < MAX_LV && h.xp >= expNeed(h.st, h.lv)) h.xp -= expNeed(h.st, h.lv++);
    if (h.lv >= MAX_LV) h.xp = 0;
  }
}
/** real ms until level 10 */
export function trainLeft(h: Hero, scale = 1): number {
  let xp = -h.xp;
  for (let lv = h.lv; lv < MAX_LV; lv++) xp += expNeed(h.st, lv);
  return h.lv >= MAX_LV ? 0 : Math.ceil((xp * 60_000) / (h.tr.includes('learner') ? LEARNER : 1) / scale);
}
/** Send a trained hero to a dummy. Returns why not, or null. */
export function startTraining(r: Roster, key: unknown, now: number): string | null {
  const h = heroAt(r, key);
  if (!h) return 'hero not owned';
  if (!h.st) return 'hero not trained yet';
  if (h.st >= MAX_STARS) return 'max level';
  if (h.at !== undefined) return 'hero already in training';
  if (climbing(r, keyOf(h))) return 'hero is in the Tower';
  if (h.sale) return 'hero is for sale';
  if (training(r).length >= TRAIN_PLACES) return 'no free training place';
  h.at = now;
  return null;
}
/** Level 10 → the next star. At 5 stars they are done and leave the Training Ground. */
export function starUp(r: Roster, key: unknown, seed: number): string | null {
  const h = heroAt(r, key);
  if (!h) return 'hero not owned';
  if (h.sale) return 'hero is for sale';
  if (!starReady(h)) return 'not level 10 yet';
  addStar(h, seed);
  if (h.st >= MAX_STARS) delete h.at;
  return null;
}

// ---------- calling a new hero type ----------
export const callCost = (owned: number) => Math.max(0, owned - STARTERS.length) * CALL_STEP;
/** the types not in the player's Guild yet with their chance; today's hero first */
export function callOdds(all: readonly string[], owned: readonly string[], day: string): { t: string; p: number }[] {
  const left = all.filter((t) => !owned.includes(t));
  if (!left.length) return [];
  const star = left[hashSeed(day, 'call') % left.length];
  const sum = left.length - 1 + FEATURED;
  return [star, ...left.filter((t) => t !== star)].map((t) => ({ t, p: (t === star ? FEATURED : 1) / sum }));
}
export function rollCall(odds: { t: string; p: number }[], roll: number): string {
  let x = roll;
  for (const o of odds) if ((x -= o.p) < 0) return o.t;
  return odds[0].t;
}

// ---------- the first trained hero is easier ----------
/**
 * Which round's opponent a player meets. Until their first trained hero it is a weaker one from an earlier round, so a
 * new player can win a run and see what training gives.
 */
export const foeRound = (round: number, wins: number) => (wins > 0 ? round : Math.max(1, Math.ceil(round * EASY)));
export const EASY = 0.7;
/** stardust for a finished run, per win in it */
export const DUST_PER_WIN = 15;
