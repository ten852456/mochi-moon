/**
 * Pick mode (survey point 1): the rounds, cards, market and traits of the "pick, place, market" game. Off-chain Casual
 * only: the Arena's own run rules (src/sim/run.ts), Ranked and the chain do not know it.
 *
 * One rule: skills work in the fight, traits work outside it (cards, market, coins).
 * A round: 3 picks + coins; pick, place, move and buy in any order until Fight.
 *
 * Pure and deterministic: a run is a plain value, applyOp changes it, and every roll comes from its `seed` and `roll`.
 * The server holds the run and gives it a new secret seed before every action, so nobody can work out the next cards.
 */
import { HEROES_BY_ID } from '../heroes';
import { Rng, hashSeed } from '../rng';
import { START_HP, WIN_TARGET, damageFor } from '../run';
import { SKILLS, SKILL_LIST, isEngine, lvOf, nextVariants } from '../skills';
import { LINES, type Line } from '../types';
import { FRIEND, HEXES, PASSIVES, PICK_PASSIVES, TIER, linkOf, linksOf, teamFight, typeOf, type Placed, type Team } from './board';

export * from './board';

export const MAX_HP = START_HP;
export const PICKS = 3;
export const OFFER = 3;
export const COINS_ROUND = 6;
export const COINS_WIN = 3;
export const COINS_SKIP = 2;
/** for a fight that was not won */
export const COINS_LOSS = 1;
/** the board earns too, when a round starts: 1 coin per Gold skill, and 1 per 2 Combos that are on; each up to 3 */
export const EARN = { gold: 1, combos: 2, max: 3 } as const;
export const MAX_TRAITS = 8;
/** quests and 2-round deals running at once (they take no trait place) */
export const MAX_DEALS = 3;
/** random goods on sale beside the hero's own trait: 2 of luck, 1 of each other kind, 1 of any */
export const SHELF = 7;
export const TIER_ROUND = 3;
export const LV3_ROUND = 4;
/** Sage Turtle: unused picks that move to the next round, and the coins its savings earn (1 per SAVE_STEP, up to SAVE_MAX) */
export const CARRY_MAX = 1;
export const SAVE_STEP = 5;
export const SAVE_MAX = 2;
export const COST = { random: 3, chosen: 5, again: 7, clean: 4, removeTrait: 2 } as const;
export const UNIQUE_COST = [4, 6, 8] as const;

export const BONUS_HEX = HEXES.length - 1;
export const START_OPEN = 3;
export const OPEN_A_ROUND = 2;
/** hexagons opened by the round (the bonus one opens by the hero's condition) */
export const openByRound = (round: number) => Math.min(BONUS_HEX, START_OPEN + OPEN_A_ROUND * (round - 1));

export interface Card extends Placed {
  /** an upgrade of the skill on this hexagon; `v` is what is owned now, `paths` what it can become */
  up?: number;
  paths?: string[];
}

// ---------------- the 3 unique traits of each hero ----------------
/** what a unique trait does. Each hero's three, in the order they are sold; all three bought = the Ultimate */
export type Fx =
  | 'moreOwn' | 'corruptOwn' | 'freeOwn' | 'coin' | 'cheapRandom' | 'freeStock' | 'firstUp' | 'cheapChosen' | 'freeAny' | 'shuffle' | 'twoOfThree'
  | 'firstBuy' | 'freeClean' | 'lossCoins' | 'corrupted' | 'lossPick' | 'cursed' | 'cursedCombo' | 'keep' | 'keepRound' | 'keepUp' | 'shuffleMore' | 'wideShuffle'
  | 'savings' | 'skipMore' | 'carry';
export const UNIQUES: Record<string, readonly [Fx, Fx, Fx]> = {
  assassin: ['firstUp', 'cheapChosen', 'freeAny'],
  duelist: ['moreOwn', 'shuffle', 'twoOfThree'],
  knight: ['moreOwn', 'firstBuy', 'freeClean'],
  berserker: ['lossCoins', 'corrupted', 'lossPick'],
  pyro: ['moreOwn', 'corruptOwn', 'freeOwn'],
  thornguard: ['moreOwn', 'cursed', 'cursedCombo'],
  witch: ['keep', 'keepRound', 'keepUp'],
  chrono: ['shuffle', 'shuffleMore', 'wideShuffle'],
  luckycat: ['coin', 'cheapRandom', 'freeStock'],
  sage: ['savings', 'skipMore', 'carry'],
};
export const PICK_HEROES = Object.keys(UNIQUES);
/** own traits that change which cards come: like every trait of luck they start with the next round */
const LATE_FX: readonly Fx[] = ['moreOwn', 'corruptOwn', 'corrupted', 'cursed', 'firstUp'];
export const isLate = (hero: string, n: number) => LATE_FX.includes(UNIQUES[hero][n]);
/** who a hunt quest is after */
export type Folk = 'mage' | 'fighter' | 'trickster';
export const FOLK: Record<Folk, readonly string[]> = {
  mage: ['pyro', 'witch', 'chrono', 'sage'], fighter: ['knight', 'berserker', 'duelist'], trickster: ['assassin', 'thornguard', 'luckycat'],
};

// ---------------- market ----------------
/** on sale in every round, one of each a round (the discards have no limit) */
export type GiftId = 'randomSkill' | 'blind';
/** everything a market can offer to every hero, by kind */
export type TraitId =
  /** luck: which cards come. Starts with the next round, lasts until the game ends */
  | 'more' | 'shuffle' | 'upMore' | 'wide' | 'corrupted' | 'cursed' | 'tier2' | 'tier3' | 'packBlood' | 'packStar'
  /** perk: coins and HP. Starts now, lasts until the game ends */
  | 'sale' | 'saleDrop' | 'firstHalf' | 'bounty' | 'wage' | 'goldVein' | 'comboPay' | 'darkPay' | 'bloodPay' | 'bloodPick' | 'lastStand' | 'softFall'
  /** timed: this round and the next */
  | 'freeDrop' | 'halfOff' | 'extraPick' | 'reshuffle' | 'safeNight' | 'invest'
  /** quest: coins for something done in the next 2 fights */
  | 'hunt' | 'streak' | 'quick' | 'combos' | 'colors' | 'darkWin' | 'saver'
  /** trade: one thing for another, at once */
  | 'heartSale' | 'potion' | 'skillSale' | 'pickSale' | 'skillPick' | 'heartLevel';
export type Kind = 'luck' | 'perk' | 'timed' | 'quest' | 'trade';
export const KINDS: readonly Kind[] = ['luck', 'perk', 'timed', 'quest', 'trade'];
export const TRAITS: Record<TraitId, { cost: number; kind: Kind }> = {
  more: { cost: 4, kind: 'luck' }, shuffle: { cost: 5, kind: 'luck' }, upMore: { cost: 4, kind: 'luck' }, wide: { cost: 5, kind: 'luck' },
  corrupted: { cost: 3, kind: 'luck' }, cursed: { cost: 3, kind: 'luck' }, tier2: { cost: 5, kind: 'luck' }, tier3: { cost: 8, kind: 'luck' }, packBlood: { cost: 5, kind: 'luck' }, packStar: { cost: 5, kind: 'luck' },
  sale: { cost: 7, kind: 'perk' }, saleDrop: { cost: 4, kind: 'perk' }, firstHalf: { cost: 6, kind: 'perk' }, bounty: { cost: 5, kind: 'perk' }, wage: { cost: 6, kind: 'perk' }, goldVein: { cost: 5, kind: 'perk' }, comboPay: { cost: 6, kind: 'perk' }, darkPay: { cost: 3, kind: 'perk' },
  bloodPay: { cost: 2, kind: 'perk' }, bloodPick: { cost: 3, kind: 'perk' }, lastStand: { cost: 3, kind: 'perk' }, softFall: { cost: 5, kind: 'perk' },
  freeDrop: { cost: 3, kind: 'timed' }, halfOff: { cost: 4, kind: 'timed' }, extraPick: { cost: 6, kind: 'timed' }, reshuffle: { cost: 3, kind: 'timed' }, safeNight: { cost: 4, kind: 'timed' }, invest: { cost: 6, kind: 'timed' },
  hunt: { cost: 4, kind: 'quest' }, streak: { cost: 4, kind: 'quest' }, quick: { cost: 3, kind: 'quest' }, combos: { cost: 3, kind: 'quest' }, colors: { cost: 3, kind: 'quest' }, darkWin: { cost: 3, kind: 'quest' }, saver: { cost: 2, kind: 'quest' },
  heartSale: { cost: 0, kind: 'trade' }, potion: { cost: 4, kind: 'trade' }, skillSale: { cost: 0, kind: 'trade' }, pickSale: { cost: 0, kind: 'trade' }, skillPick: { cost: 0, kind: 'trade' }, heartLevel: { cost: 0, kind: 'trade' },
};
/** the numbers of the traits above: % off, HP and coins */
export const NUM = {
  sale: 25, saleDrop: 50, firstHalf: 50, halfOff: 50, bounty: 2, wage: 2, invest: 14, saver: 12, darkPay: 2, upChance: 40, upMore: 65,
  /** Blood price: HP that can stand in for coins each round · Blood for a card: HP for one more pick · Last stand works at this HP or less */
  bloodPay: 2, bloodPick: 1, lastStand: 6,
  heartLoss: 3, heartCoins: 8, heartFrom: 6, potion: 2, levelLoss: 3, pickCoins: 4, skillPicks: 2, reshuffle: 2,
  /** a deal lasts this round and the next, a quest the next two fights */
  rounds: 2,
  quickSecs: 10, combos: 5, colors: 6,
  /** new stock: its first price in a round, and how much more every time */
  stock: 2, stockMore: 1,
} as const;
export const QUEST_COINS = { hunt: 20, streak: 14, quick: 9, combos: 9, colors: 9, darkWin: 10, saver: 8 } as const;
type QuestId = keyof typeof QUEST_COINS;
export const isQuest = (id: TraitId): id is QuestId => id in QUEST_COINS;
/** coins for a skill sold: more for a higher level */
export const sellCoins = (k: Placed) => (k.kind === 'passive' ? 5 : 3 + 2 * lvOf(k.v));
/** a quest or a 2-round deal that is running */
export interface Deal { id: TraitId; /** rounds or fights to go, this one included */ left: number; folk?: Folk; /** wins so far (streak) */ n?: number }
export interface MarketOffer {
  id: TraitId;
  cost: number;
  line?: Line;
  folk?: Folk;
  sold?: boolean;
}
export const GIFT_COST: Record<GiftId, number> = { randomSkill: 3, blind: 6 };
/** how often (%) a new skill comes as a special one, once its trait is owned */
export const SPECIAL_CHANCE = 25;
export const FIRE_CHANCE = 40;
export interface Trait { id: TraitId | 'unique'; line?: Line; /** unique trait number, 0-2 */ n?: number; /** works from this round on */ from?: number }

export type Hand =
  /** a card that waits for a hexagon */
  | { do: 'place'; card: Placed; from: 'pick' | 'gift' }
  /** the next tap on a skill discards it */
  | { do: 'discard'; pay: number; free?: 'own' | 'any'; /** sold for coins: the offer on the shelf */ sell?: number }
  /** Blind Five: skills still face down */
  | { do: 'blind'; queue: Placed[]; now: Placed };

export interface PickRun {
  hero: string;
  /** the costume it was chosen in: a picture only, no rule reads it (types.ts Build.look) */
  look?: number;
  seed: number;
  /** counts every roll, so the same seed and the same choices give the same game */
  roll: number;
  round: number;
  hp: number;
  wins: number;
  coins: number;
  picks: number;
  /** picks used or skipped this round (Assassin's first trait looks at the first one) */
  picked: number;
  offer: Card[];
  board: (Placed | null)[];
  bonusOpen: boolean;
  traits: Trait[];
  deals: Deal[];
  /** new stock bought this round */
  stocked: number;
  /** unique traits bought (they stay counted when one is removed) */
  uniques: number;
  shuffles: number;
  freeDiscards: number;
  freeCleans: number;
  /** Blood price: HP that can still stand in for coins this round · Blood for a card: times left this round */
  blood: number;
  bleeds: number;
  /** coins were spent this round (Knight's second trait looks at the first time) */
  bought: boolean;
  /** Duelist: this pick takes 2 of the 3 cards, and the first one is still to come */
  two: boolean;
  /** Ice Witch: the card (its id) that stays when the others change */
  keep: string | null;
  /** the last fight was lost */
  lastLost: boolean;
  market: MarketOffer[];
  /** bought this round, so out of stock until the next one */
  out: (GiftId | 'unique')[];
  hand: Hand | null;
  phase: 'pick' | 'won' | 'dead';
}
export interface FightInfo { won: boolean; draw: boolean; secs: number; foe: string; lost: number; /** quests that ended with this fight */ quests?: { id: TraitId; folk?: Folk; done: boolean; coins: number }[]; /** all that is needed to watch the fight again */ replay: Replay }
export interface Replay { a: Team; b: Team; seed: number; round: number }

const rngOf = (s: PickRun, tag: string) => new Rng(hashSeed(s.seed, tag, s.roll++));
export const lineOf = (s: PickRun): Line => HEROES_BY_ID[s.hero].line;
/** does this trait work already? (luck waits for the next round) */
const live = (s: PickRun, t: Trait) => t.from === undefined || s.round >= t.from;
export const has = (s: PickRun, id: TraitId) => s.traits.some((t) => t.id === id && live(s, t));
/** is this quest or 2-round deal running? */
export const deal = (s: PickRun, id: TraitId) => s.deals.find((d) => d.id === id);
/** does a held unique trait do this? */
export const fx = (s: PickRun, f: Fx) => s.traits.some((t) => t.id === 'unique' && UNIQUES[s.hero][t.n!] === f && live(s, t));
export const nextFx = (s: PickRun, n: number): Fx => UNIQUES[s.hero][n];
export const links = (s: PickRun) => linksOf(s.board, fx(s, 'cursedCombo'));
export const link = (s: PickRun, i: number) => linkOf(s.board, i, fx(s, 'cursedCombo'));
/** what something costs now: the % traits one after the other, rounded down, then Knight's 1 less on the first buy of a round. Never under 1 */
export function price(s: PickRun, base: number, drop = false): number {
  if (base <= 0) return base;
  let n = base, d = 1;
  for (const off of [has(s, 'sale') ? NUM.sale : 0, drop && has(s, 'saleDrop') ? NUM.saleDrop : 0, !s.bought && has(s, 'firstHalf') ? NUM.firstHalf : 0, deal(s, 'halfOff') ? NUM.halfOff : 0]) {
    if (off) [n, d] = [n * (100 - off), d * 100];
  }
  return Math.max(1, Math.floor(n / d) - (!s.bought && fx(s, 'firstBuy') ? 1 : 0));
}
/** HP that would stand in for the missing coins (Blood price); -1 = it cannot be paid. HP never falls to 0 this way */
export function bloodFor(s: PickRun, cost: number): number {
  const miss = Math.max(0, cost - s.coins);
  return miss <= 0 ? 0 : miss <= s.blood && s.hp > miss ? miss : -1;
}
const poor = (s: PickRun, cost: number) => bloodFor(s, cost) < 0;
const spend = (s: PickRun, n: number) => {
  const hp = bloodFor(s, n);
  s.coins -= n - hp;
  s.hp -= hp;
  s.blood -= hp;
  if (n > 0) s.bought = true;
};
/** which of the hero's 3 own traits stands in the market: the next one, or the one just bought (out of stock) */
export const ownOnSale = (s: PickRun) => s.uniques - (s.out.includes('unique') ? 1 : 0);
export const ultOpen = (s: PickRun) => s.uniques >= UNIQUE_COST.length;
export const isOpen = (s: PickRun, i: number) => (i === BONUS_HEX ? s.bonusOpen : i < openByRound(s.round));
export const freeHexes = (s: PickRun) => s.board.map((k, i) => (!k && isOpen(s, i) ? i : -1)).filter((i) => i >= 0);

export function newPickRun(hero: string, seed: number): PickRun {
  const s: PickRun = {
    hero, seed, roll: 0, round: 0, hp: START_HP, wins: 0, coins: 0, picks: 0, picked: 0, offer: [], board: HEXES.map(() => null), bonusOpen: false,
    traits: [], deals: [], stocked: 0, uniques: 0, shuffles: 0, freeDiscards: 0, freeCleans: 0, blood: 0, bleeds: 0, bought: false, two: false, keep: null, lastLost: false, market: [], out: [], hand: null, phase: 'pick',
  };
  beginRound(s);
  return s;
}

/** the traits that give something back every round */
function refill(s: PickRun) {
  s.shuffles = (has(s, 'shuffle') ? 1 : 0) + (fx(s, 'shuffle') ? 1 : 0) + (fx(s, 'shuffleMore') ? 1 : 0) + (deal(s, 'reshuffle') ? NUM.reshuffle : 0);
  s.freeDiscards = fx(s, 'freeOwn') || fx(s, 'freeAny') ? 1 : 0;
  s.freeCleans = fx(s, 'freeClean') ? 1 : 0;
  s.blood = has(s, 'bloodPay') ? NUM.bloodPay : 0;
  s.bleeds = has(s, 'bloodPick') ? 1 : 0;
}

/** what the next round pays, part by part. A round that was lost can add to it (Berserker) */
export function income(s: PickRun): { round: number; gold: number; combo: number; trait: number } {
  const gold = s.board.filter((k) => k && typeOf(k) === 'gold').length;
  const on = links(s).length;
  return {
    round: COINS_ROUND,
    gold: Math.min(EARN.max, gold) * EARN.gold * (has(s, 'goldVein') ? 2 : 1),
    combo: Math.min(EARN.max, Math.floor(on / EARN.combos)) * (has(s, 'comboPay') ? 2 : 1),
    trait: (has(s, 'wage') ? NUM.wage : 0) + (fx(s, 'coin') ? 1 : 0) + (fx(s, 'savings') ? Math.min(SAVE_MAX, Math.floor(s.coins / SAVE_STEP)) : 0),
  };
}

export function beginRound(s: PickRun) {
  s.round++;
  const pay = income(s);
  s.coins += pay.round + pay.gold + pay.combo + pay.trait + (s.lastLost && fx(s, 'lossCoins') ? 2 : 0);
  s.picks = PICKS + (fx(s, 'carry') ? Math.min(CARRY_MAX, s.picks) : 0) + (s.lastLost && fx(s, 'lossPick') ? 1 : 0) + (has(s, 'lastStand') && s.hp <= NUM.lastStand ? 1 : 0) + (deal(s, 'extraPick') ? 1 : 0);
  s.picked = 0;
  s.out = [];
  s.stocked = 0;
  s.bought = false;
  s.two = s.round % 3 === 0 && fx(s, 'twoOfThree');
  s.hand = null;
  refill(s);
  if (!fx(s, 'keepRound')) s.keep = null;
  nextCards(s, OFFER + (has(s, 'wide') ? 1 : 0));
  rollMarket(s);
}

// ---------------- the 3 cards ----------------
/** weights are whole numbers, so a roll never depends on how fractions add up */
const takeWeighted = <T,>(rng: Rng, items: { x: T; w: number }[]): T | null => {
  const sum = items.reduce((a, b) => a + b.w, 0);
  if (sum <= 0) return null;
  let n = rng.int(sum);
  let i = 0;
  while (n >= items[i].w) n -= items[i++].w;
  return items.splice(i, 1)[0].x;
};
const chance = (rng: Rng, pct: number) => rng.int(100) < pct;

/** new cards that can still appear, with how likely each one is */
function pile(s: PickRun): { x: Placed; w: number }[] {
  const owned = new Set(s.board.filter((k) => !!k).map((k) => k!.id));
  const own = lineOf(s);
  const more = s.traits.filter((t) => t.id === 'more').map((t) => t.line);
  const weight = (l: Line | 'none') => (l === own || l === FRIEND[own] ? 2 : 1) + (more.includes(l as Line) ? 2 : 0) + (l === own && fx(s, 'moreOwn') ? 2 : 0);
  const out: { x: Placed; w: number }[] = [];
  for (const d of SKILL_LIST) if (!owned.has(d.id) && (!d.hero || d.hero === s.hero)) out.push({ x: { id: d.id, kind: 'skill', v: '' }, w: 10 * weight(d.line) });
  for (const p of PASSIVES) {
    const tier = TIER[p.id];
    if (owned.has(p.id) || (tier === 2 && !has(s, 'tier2')) || (tier === 3 && !has(s, 'tier3'))) continue;
    const x: Placed = { id: p.id, kind: 'passive', v: '' };
    // a passive is a spice, not the meal; one that the player paid to unlock shows up more
    out.push({ x, w: weight(typeOf(x)) * (tier === 1 ? 4 : 8) });
  }
  for (const p of PICK_PASSIVES) if (!owned.has(p.id) && has(s, p.pack)) out.push({ x: { id: p.id, kind: 'passive', v: '' }, w: 14 });
  return out;
}

function special(s: PickRun, rng: Rng, k: Placed): Placed {
  if (k.kind !== 'skill') return k;
  const own = fx(s, 'corruptOwn') && SKILLS[k.id].line === lineOf(s);
  if ((has(s, 'corrupted') || fx(s, 'corrupted') || own) && chance(rng, own ? FIRE_CHANCE : SPECIAL_CHANCE)) return { ...k, special: 'corrupted' };
  // a cursed skill arrives one level higher; one that only works through its link would be dead without a Combo
  if ((has(s, 'cursed') || fx(s, 'cursed')) && !isEngine(k.id) && chance(rng, SPECIAL_CHANCE)) return { ...k, special: 'cursed', v: rng.int(2) ? 'b' : 'a' };
  return k;
}

const canUp = (s: PickRun, k: Placed) => k.kind === 'skill' && lvOf(k.v) < 3 && (lvOf(k.v) < 2 || s.round >= LV3_ROUND);

/** Deal `n` cards; `keep` = cards that stay on the table (only the empty places are dealt). */
function rollOffer(s: PickRun, keep: Card[] = [], n = OFFER) {
  const rng = rngOf(s, 'offer');
  const kept = new Set(keep.map((c) => c.id));
  const news = pile(s).filter((p) => !kept.has(p.x.id));
  const ups = s.board.map((k, i) => ({ k, i })).filter(({ k }) => k && canUp(s, k) && !kept.has(k.id)).map(({ k, i }) => ({ x: { ...k!, up: i, paths: nextVariants(k!.v) as string[] } as Card, w: 1 }));
  const full = !freeHexes(s).length;
  const out: Card[] = [...keep];
  if (fx(s, 'firstUp') && s.picked === 0 && !keep.length) {
    const u = takeWeighted(rng, ups);
    if (u) out.push(u);
  }
  // a full board shows upgrades first, and still one new card to dream about
  while (out.length < n) {
    const wantUp = ups.length > 0 && (full ? out.filter((c) => c.up === undefined).length > 0 || chance(rng, has(s, 'upMore') ? 90 : 70) : chance(rng, has(s, 'upMore') ? NUM.upMore : NUM.upChance));
    const c = wantUp ? takeWeighted(rng, ups) : takeWeighted(rng, news);
    if (!c) {
      if (!ups.length && !news.length) break;
      continue;
    }
    out.push((c as Card).up === undefined ? special(s, rng, c) : c);
  }
  // no card to use at all is a dead round: while a hexagon is free, one new card is always there
  if (!full && out.every((c) => c.up !== undefined)) {
    const c = takeWeighted(rng, news);
    if (c) out[out.length - 1] = special(s, rng, c);
  }
  s.offer = out;
}
/** does this card on the table still fit the board? */
const fits = (s: PickRun, c: Card) => (c.up === undefined ? !s.board.some((k) => k?.id === c.id) : s.board[c.up]?.id === c.id && s.board[c.up]?.v === c.v);
/** New cards. The one an Ice Witch kept stays once, and may arrive a level higher. */
function nextCards(s: PickRun, n = OFFER) {
  const kept = s.offer.find((c) => c.id === s.keep && fits(s, c));
  s.keep = null;
  if (kept && fx(s, 'keepUp') && kept.kind === 'skill' && kept.up === undefined && !kept.v) kept.v = rngOf(s, 'keep').int(2) ? 'b' : 'a';
  rollOffer(s, kept ? [kept] : [], n);
}
/**
 * The board changed without a pick (a discard, a gift, a blind skill): only the cards that no longer fit are dealt
 * again. The rest stay, so a discard is never a hidden shuffle.
 */
function fixOffer(s: PickRun) {
  const keep = s.offer.filter((c) => fits(s, c));
  if (keep.length < s.offer.length) rollOffer(s, keep, s.two ? Math.max(OFFER, s.offer.length) : s.offer.length);
}

function openBonus(s: PickRun) {
  if (s.bonusOpen) return;
  const own = lineOf(s);
  const n = (l: Line) => s.board.filter((k) => k?.kind === 'skill' && SKILLS[k.id].line === l).length;
  if (n(own) >= 2 && n(FRIEND[own]) >= 1) s.bonusOpen = true;
}
/** progress of the bonus hexagon: [own type, friend type] */
export function bonusProgress(s: PickRun): [number, number] {
  const own = lineOf(s);
  const n = (l: Line) => s.board.filter((k) => k?.kind === 'skill' && SKILLS[k.id].line === l).length;
  return [Math.min(2, n(own)), Math.min(1, n(FRIEND[own]))];
}

function usePick(s: PickRun) {
  // Duelist, every third round: the first card is free and the other two stay
  if (s.two) {
    s.two = false;
    s.offer = s.offer.filter((c) => fits(s, c));
    if (s.offer.length) return;
  }
  s.picks--;
  s.picked++;
  const kept = s.keep;
  nextCards(s);
  // the round's last pick: with her second trait the kept card waits for the next round
  if (s.picks <= 0 && fx(s, 'keepRound') && s.offer.some((c) => c.id === kept)) s.keep = kept;
}

export type Err = 'noPick' | 'full' | 'coins' | 'busy' | 'closed' | 'traits' | 'empty' | 'sold' | 'notOwn' | 'hp' | 'deals' | null;

/** Take card i. An upgrade needs its path; a new card goes to the hand and waits for a hexagon. */
export function takeCard(s: PickRun, i: number, path?: string): Err {
  const c = s.offer[i];
  if (s.phase !== 'pick' || !c) return 'empty';
  if (s.hand && s.hand.do !== 'place') return 'busy';
  if (s.hand?.do === 'place' && s.hand.from === 'gift') return 'busy';
  if (s.picks <= 0) return 'noPick';
  if (c.up !== undefined) {
    if (!path || !c.paths?.includes(path)) return 'empty';
    s.board[c.up]!.v = path;
    s.hand = null;
    usePick(s);
    return null;
  }
  if (!freeHexes(s).length) return 'full';
  s.hand = { do: 'place', card: { id: c.id, kind: c.kind, v: c.v, ...(c.special ? { special: c.special } : {}) }, from: 'pick' };
  return null;
}

export function placeAt(s: PickRun, hex: number): Err {
  const h = s.hand;
  if (!h || h.do === 'discard') return 'empty';
  if (s.board[hex] || !isOpen(s, hex)) return 'full';
  s.board[hex] = h.do === 'blind' ? h.now : h.card;
  s.hand = null;
  openBonus(s);
  if (h.do === 'blind') nextBlind(s, h.queue);
  else if (h.from === 'pick') {
    if (h.card.special && has(s, 'darkPay')) s.coins += NUM.darkPay;
    usePick(s);
  }
  else fixOffer(s);
  return null;
}

/** Put the hand down again (a picked card goes back to the offer, a paid discard is not paid yet). */
export function cancelHand(s: PickRun): boolean {
  if (!s.hand || s.hand.do === 'blind' || (s.hand.do === 'place' && s.hand.from === 'gift')) return false;
  s.hand = null;
  return true;
}

/** Move a skill, or swap two. Always free. */
export function moveSkill(s: PickRun, from: number, to: number): Err {
  if (from === to || !s.board[from]) return 'empty';
  if (!isOpen(s, to)) return 'closed';
  [s.board[from], s.board[to]] = [s.board[to], s.board[from]];
  // an upgrade card on the table follows its skill
  for (const c of s.offer) c.up = c.up === from ? to : c.up === to ? from : c.up;
  return null;
}

export const skipCoins = (s: PickRun) => COINS_SKIP + (fx(s, 'skipMore') ? 1 : 0);
export function skipPick(s: PickRun): Err {
  if (s.picks <= 0) return 'noPick';
  if (s.hand) return 'busy';
  s.two = false;
  s.coins += skipCoins(s);
  usePick(s);
  return null;
}

/** Blood for a card: lose HP, get one more pick (once a round) */
export function bleed(s: PickRun): Err {
  if (s.bleeds <= 0) return 'empty';
  if (s.hand) return 'busy';
  if (s.hp <= NUM.bloodPick) return 'hp';
  s.bleeds--;
  s.hp -= NUM.bloodPick;
  s.picks++;
  return null;
}

export function shuffle(s: PickRun): Err {
  if (s.shuffles <= 0 || s.picks <= 0) return 'noPick';
  if (s.hand) return 'busy';
  s.shuffles--;
  nextCards(s, OFFER + (fx(s, 'wideShuffle') ? 1 : 0));
  return null;
}

/** Ice Witch: this card stays when the others change (a second time on the same card lets it go). */
export function keepCard(s: PickRun, i: number): Err {
  if (!s.offer[i] || !fx(s, 'keep')) return 'empty';
  if (s.hand) return 'busy';
  s.keep = s.keep === s.offer[i].id ? null : s.offer[i].id;
  return null;
}

/** The best free hexagon for a card: the one that makes the most Combos (its own and its neighbours'). */
export function bestHex(s: PickRun, card: Placed): { hex: number; gain: number } | null {
  const curse = fx(s, 'cursedCombo');
  const now = linksOf(s.board, curse).length;
  let best: { hex: number; gain: number } | null = null;
  for (const hex of freeHexes(s)) {
    const board = [...s.board];
    board[hex] = card;
    const gain = linksOf(board, curse).length - now;
    if (!best || gain > best.gain) best = { hex, gain };
  }
  return best;
}

// ---------------- discard ----------------
export const discardCost = (s: PickRun, how: 'random' | 'chosen' | 'again') =>
  how === 'random' && deal(s, 'freeDrop') ? 0 : price(s, COST[how] - (how === 'random' && fx(s, 'cheapRandom') ? 1 : 0) - (how === 'chosen' && fx(s, 'cheapChosen') ? 2 : 0), true);

function drop(s: PickRun, i: number): Placed {
  const k = s.board[i]!;
  s.board[i] = null;
  fixOffer(s);
  return k;
}

/** Discard a random skill. `again` costs more and gives one pick back. */
export function discardRandom(s: PickRun, again = false): Placed | Err {
  const cost = discardCost(s, again ? 'again' : 'random');
  const full = s.board.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  if (s.hand) return 'busy';
  if (!full.length) return 'empty';
  if (poor(s, cost)) return 'coins';
  spend(s, cost);
  if (again) s.picks++;
  return drop(s, rngOf(s, 'discard').pick(full));
}
export function startDiscard(s: PickRun, free = false): Err {
  const cost = free ? 0 : discardCost(s, 'chosen');
  if (s.hand) return 'busy';
  if (free && s.freeDiscards <= 0) return 'empty';
  const own = fx(s, 'freeOwn');
  if (!s.board.some((k) => !!k && (!free || !own || typeOf(k) === lineOf(s)))) return 'empty';
  if (poor(s, cost)) return 'coins';
  s.hand = { do: 'discard', pay: cost, ...(free ? { free: own ? 'own' as const : 'any' as const } : {}) };
  return null;
}
export function discardAt(s: PickRun, i: number): Placed | Err {
  const h = s.hand;
  const k = s.board[i];
  if (!h || h.do === 'place' || !k) return 'empty';
  // Blind Five on a full board: the discard makes room for the skill that just opened
  if (h.do === 'blind') {
    s.board[i] = h.now;
    s.hand = null;
    openBonus(s);
    nextBlind(s, h.queue);
    return k;
  }
  if (h.free === 'own' && typeOf(k) !== lineOf(s)) return 'notOwn';
  if (h.free) s.freeDiscards--;
  if (h.sell !== undefined) {
    s.market[h.sell].sold = true;
    s.coins += sellCoins(k);
  }
  spend(s, h.pay);
  s.hand = null;
  return drop(s, i);
}

/** Blind Five: open the next skill; it goes to a free hexagon by itself, or waits while the board is full. */
function nextBlind(s: PickRun, queue: Placed[]) {
  const q = [...queue];
  while (q.length) {
    const now = q.shift()!;
    const at = bestHex(s, now);
    if (!at) {
      s.hand = { do: 'blind', queue: q, now };
      fixOffer(s);
      return;
    }
    s.board[at.hex] = now;
    openBonus(s);
  }
  fixOffer(s);
}
/** Blind Five on a full board: throw away the skill that just opened instead of one of yours. */
export function passBlind(s: PickRun) {
  if (s.hand?.do !== 'blind') return;
  const q = s.hand.queue;
  s.hand = null;
  nextBlind(s, q);
}

// ---------------- traits ----------------
/** The goods of this round, some of every kind. The hero's next own trait is always on sale beside them (buyUnique). */
export function rollMarket(s: PickRun) {
  const rng = rngOf(s, 'market');
  const dark = ['corrupted', 'cursed'].some((id) => s.traits.some((t) => t.id === id)) || fx(s, 'corrupted') || fx(s, 'corruptOwn') || fx(s, 'cursed');
  const skills = s.board.filter((k) => k?.kind === 'skill').length;
  // what would do nothing for this player now is not offered, nor what they already have
  const useful: Partial<Record<TraitId, boolean>> = {
    corrupted: !fx(s, 'corrupted'), cursed: !fx(s, 'cursed'), darkPay: dark, darkWin: dark,
    tier2: s.round >= TIER_ROUND, tier3: s.round >= TIER_ROUND && has(s, 'tier2'),
    heartSale: s.hp >= NUM.heartFrom, potion: s.hp < START_HP, skillSale: skills > 1, skillPick: skills > 1,
    heartLevel: s.hp >= NUM.heartFrom && s.board.some((k) => k && canUp(s, k)),
    combos: links(s).length < NUM.combos, colors: colorsOf(s) < NUM.colors,
    goldVein: s.board.some((k) => k && typeOf(k) === 'gold'), comboPay: links(s).length > 0,
  };
  const left = new Map<Kind, TraitId[]>(KINDS.map((k) => [k, []]));
  for (const id of Object.keys(TRAITS) as TraitId[]) {
    if (id === 'more' || useful[id] === false || deal(s, id) || s.traits.some((t) => t.id === id)) continue;
    left.get(TRAITS[id].kind)!.push(id);
  }
  // "more of a type" is as likely as two other traits of luck
  left.get('luck')!.push('more', 'more');
  const taken = s.traits.map((t) => t.line);
  s.market = [];
  const show = (kind: Kind) => {
    const pool = left.get(kind)!;
    // the player owns all the rest of a kind: "more of a type" fills its place
    const id = pool.length ? pool.splice(rng.int(pool.length), 1)[0] : 'more';
    const o: MarketOffer = { id, cost: TRAITS[id].cost };
    if (id === 'hunt') o.folk = rng.pick(Object.keys(FOLK) as Folk[]);
    if (id === 'more') {
      const lines = LINES.filter((l) => !taken.includes(l));
      o.line = chance(rng, 50) && lines.includes(lineOf(s)) ? lineOf(s) : rng.pick(lines);
      taken.push(o.line);
    }
    s.market.push(o);
  };
  for (const k of ['luck', ...KINDS, rng.pick(KINDS.slice(1))] as Kind[]) show(k);
  s.market.sort((a, b) => KINDS.indexOf(TRAITS[a.id].kind) - KINDS.indexOf(TRAITS[b.id].kind));
}
/** new goods on the shelf before the next round; dearer every time */
export const stockCost = (s: PickRun) => (fx(s, 'freeStock') && !s.stocked ? 0 : price(s, NUM.stock + NUM.stockMore * s.stocked));
export function restock(s: PickRun): Err {
  if (s.hand) return 'busy';
  const cost = stockCost(s);
  if (poor(s, cost)) return 'coins';
  spend(s, cost);
  s.stocked++;
  rollMarket(s);
  return null;
}
/** different types among the skills on the board */
export const colorsOf = (s: PickRun) => new Set(s.board.filter((k) => k?.kind === 'skill').map((k) => typeOf(k!))).size;

/** Buy from the shelf. A trade that throws a skill away gives that skill back as the answer. */
export function buyOffer(s: PickRun, i: number): Placed | Err {
  const o = s.market[i];
  if (!o || o.sold) return 'sold';
  if (s.hand) return 'busy';
  const cost = price(s, o.cost);
  if (poor(s, cost)) return 'coins';
  const { kind } = TRAITS[o.id];
  const full = s.board.map((k, j) => (k?.kind === 'skill' ? j : -1)).filter((j) => j >= 0);
  if ((kind === 'luck' || kind === 'perk') && s.traits.length >= MAX_TRAITS) return 'traits';
  if ((kind === 'timed' || kind === 'quest') && s.deals.length >= MAX_DEALS) return 'deals';
  if ((o.id === 'heartSale' && s.hp <= NUM.heartLoss) || (o.id === 'heartLevel' && s.hp <= NUM.levelLoss)) return 'hp';
  if ((o.id === 'skillSale' || o.id === 'skillPick') && !full.length) return 'empty';
  if (o.id === 'pickSale' && s.picks <= 0) return 'noPick';
  const ups = full.filter((j) => canUp(s, s.board[j]!));
  if (o.id === 'heartLevel' && !ups.length) return 'empty';
  if (o.id === 'skillSale') {
    // the player chooses the skill; until then nothing is sold
    s.hand = { do: 'discard', pay: 0, sell: i };
    return null;
  }
  spend(s, cost);
  o.sold = true;
  if (kind === 'luck' || kind === 'perk') s.traits.push({ id: o.id, ...(o.line ? { line: o.line } : {}), ...(kind === 'luck' ? { from: s.round + 1 } : {}) });
  if (kind === 'timed' || kind === 'quest') s.deals.push({ id: o.id, left: NUM.rounds, ...(o.folk ? { folk: o.folk } : {}) });
  switch (o.id) {
    // what a perk or a deal gives each round, it gives now too
    case 'bloodPay': s.blood = NUM.bloodPay; break;
    case 'bloodPick': s.bleeds = 1; break;
    case 'extraPick': s.picks++; break;
    case 'reshuffle': s.shuffles += NUM.reshuffle; break;
    case 'potion': s.hp = Math.min(START_HP, s.hp + NUM.potion); break;
    case 'heartSale':
      s.hp -= NUM.heartLoss;
      s.coins += NUM.heartCoins;
      break;
    case 'pickSale':
      s.two = false;
      s.coins += NUM.pickCoins;
      usePick(s);
      break;
    case 'skillPick':
      s.picks += NUM.skillPicks;
      return drop(s, rngOf(s, 'discard').pick(full));
    case 'heartLevel': {
      const rng = rngOf(s, 'level');
      const k = s.board[rng.pick(ups)]!;
      s.hp -= NUM.levelLoss;
      k.v = rng.pick(nextVariants(k.v) as string[]);
      fixOffer(s);
    }
  }
  return null;
}

/** Skills for coins, without a pick: one random skill, or Blind Five. */
export function buyGift(s: PickRun, id: GiftId): Err {
  if (s.out.includes(id)) return 'sold';
  if (s.hand) return 'busy';
  const cost = price(s, GIFT_COST[id]);
  if (poor(s, cost)) return 'coins';
  if (id === 'randomSkill' && !freeHexes(s).length) return 'full';
  spend(s, cost);
  s.out.push(id);
  const rng = rngOf(s, 'gift');
  const news = pile(s).filter((p) => p.x.kind === 'skill');
  const got: Placed[] = [];
  while (got.length < (id === 'blind' ? 5 : 1) && news.length) got.push(special(s, rng, takeWeighted(rng, news)!));
  if (id === 'blind') nextBlind(s, got);
  else s.hand = { do: 'place', card: got[0], from: 'gift' };
  return null;
}

// ---------------- examples for the market (nothing here changes the game) ----------------
/** how likely a new card is of this type, now and with one more trait */
export function typeChance(s: PickRun, line: Line, t: Trait): [number, number] {
  const part = (x: PickRun) => {
    const all = pile(x);
    const sum = (l: typeof all) => l.reduce((a, b) => a + b.w, 0);
    return sum(all.filter((p) => typeOf(p.x) === line)) / sum(all);
  };
  return [part(s), part({ ...s, traits: [...s.traits, t] })];
}
/** three cards this trait would bring */
export function samples(s: PickRun, t: Trait): Placed[] {
  const own = lineOf(s);
  const f = t.id === 'unique' ? UNIQUES[s.hero][t.n!] : null;
  const mine = f === 'moreOwn' || f === 'corruptOwn';
  if (t.id === 'tier2' || t.id === 'tier3') {
    const fit = (id: string) => { const l = typeOf({ id, kind: 'passive' }); return l === own ? 0 : l === FRIEND[own] || l === 'none' ? 1 : 2; };
    return PASSIVES.filter((p) => TIER[p.id] === (t.id === 'tier2' ? 2 : 3)).sort((a, b) => fit(a.id) - fit(b.id)).slice(0, 3).map((p) => ({ id: p.id, kind: 'passive', v: '' }));
  }
  if (t.id === 'packBlood' || t.id === 'packStar') return PICK_PASSIVES.filter((p) => p.pack === t.id).map((p) => ({ id: p.id, kind: 'passive', v: '' }));
  const corrupt = t.id === 'corrupted' || f === 'corrupted' || f === 'corruptOwn';
  const curse = t.id === 'cursed' || f === 'cursed' || f === 'cursedCombo';
  if (!mine && t.id !== 'more' && !corrupt && !curse) return [];
  const line = mine ? own : t.id === 'more' ? t.line : undefined;
  const special = corrupt ? 'corrupted' : curse ? 'cursed' : undefined;
  const all = pile(s).filter((p) => p.x.kind === 'skill' && (!line || typeOf(p.x) === line) && !(curse && isEngine(p.x.id))).sort((a, b) => b.w - a.w);
  return all.slice(0, 3).map(({ x }) => ({ ...x, v: special === 'cursed' ? 'a' : '', ...(special ? { special } : {}) }));
}

/** Buy the hero's next unique trait (in order, one a round). All three open the Ultimate. */
export function buyUnique(s: PickRun): Err {
  if (s.hand) return 'busy';
  if (ultOpen(s) || s.out.includes('unique')) return 'sold';
  const cost = price(s, UNIQUE_COST[s.uniques]);
  if (poor(s, cost)) return 'coins';
  if (s.traits.length >= MAX_TRAITS) return 'traits';
  spend(s, cost);
  const f = UNIQUES[s.hero][s.uniques];
  s.traits.push({ id: 'unique', n: s.uniques, ...(LATE_FX.includes(f) ? { from: s.round + 1 } : {}) });
  s.uniques++;
  s.out.push('unique');
  if (f === 'freeOwn' || f === 'freeAny') s.freeDiscards = 1;
  if (f === 'freeClean') s.freeCleans = 1;
  if (f === 'shuffle' || f === 'shuffleMore') s.shuffles++;
  return null;
}

export function removeTrait(s: PickRun, i: number): Err {
  if (s.hand) return 'busy';
  if (!s.traits[i]) return 'empty';
  if (s.coins < COST.removeTrait) return 'coins';
  s.coins -= COST.removeTrait;
  const [t] = s.traits.splice(i, 1);
  // what it still had to give this round goes with it
  const f = t.id === 'unique' ? UNIQUES[s.hero][t.n!] : null;
  if ((t.id === 'shuffle' && live(s, t)) || f === 'shuffle' || f === 'shuffleMore') s.shuffles = Math.max(0, s.shuffles - 1);
  if (f === 'freeOwn' || f === 'freeAny') s.freeDiscards = 0;
  if (f === 'freeClean') s.freeCleans = 0;
  if (t.id === 'bloodPay') s.blood = 0;
  if (t.id === 'bloodPick') s.bleeds = 0;
  if (f === 'keep') s.keep = null;
  return null;
}

export const cleanCost = (s: PickRun) => (s.freeCleans > 0 ? 0 : price(s, COST.clean));
/** Make a corrupted or cursed skill a normal one (it keeps its level). */
export function clean(s: PickRun, i: number): Err {
  const k = s.board[i];
  if (s.hand) return 'busy';
  if (!k?.special) return 'empty';
  const cost = cleanCost(s);
  if (poor(s, cost)) return 'coins';
  if (s.freeCleans > 0) s.freeCleans--;
  spend(s, cost);
  delete k.special;
  return null;
}

// ---------------- fight ----------------
export const teamOf = (s: PickRun): Team => ({
  hero: s.hero, ...(s.look ? { look: s.look } : {}), board: s.board.map((k) => (k ? { ...k } : null)), ult: ultOpen(s), ...(fx(s, 'cursedCombo') ? { cursedToo: true as const } : {}),
  ...(s.hp < START_HP ? { scars: START_HP - s.hp } : {}),
});

/** A sensible player for one round: own type first, then the friend type, upgrades when they beat a new skill. */
export function botPicks(s: PickRun) {
  const own = lineOf(s);
  const rate = (c: Card) => {
    const t = typeOf(c);
    const fit = t === own ? 3 : t === FRIEND[own] ? 2 : 1;
    if (c.up !== undefined) return fit + 1.2 + lvOf(c.v) * 0.3;
    return freeHexes(s).length ? fit + (c.kind === 'passive' ? 0.3 : 1.5) + (bestHex(s, c)?.gain ?? 0) * 0.3 : -1;
  };
  while (s.picks > 0) {
    let i = 0;
    s.offer.forEach((c, j) => { if (rate(c) > rate(s.offer[i])) i = j; });
    const c = s.offer[i];
    if (!c || rate(c) < 0) skipPick(s);
    else if (takeCard(s, i, c.paths?.[s.roll % c.paths.length]) === null && s.hand?.do === 'place') placeAt(s, bestHex(s, s.hand.card)!.hex);
  }
  buyUnique(s);
  // its Ultimate is open: the coins buy skills
  if (ultOpen(s) && buyGift(s, 'randomSkill') === null && s.hand?.do === 'place') placeAt(s, bestHex(s, s.hand.card)!.hex);
}
/** An opponent that played the same rules up to this round (today's bots stop at 8 skills, so they no longer fit). */
export function foeRun(round: number, seed: number, heroes: readonly string[] = PICK_HEROES): PickRun {
  const f = newPickRun(new Rng(hashSeed(seed, 'foe')).pick(heroes), hashSeed(seed, 'foe-run'));
  botPicks(f);
  while (f.round < round) {
    beginRound(f);
    botPicks(f);
  }
  return f;
}

export const winCoins = (s: PickRun) => COINS_WIN + (has(s, 'bounty') ? NUM.bounty : 0);
/** without a skill and without a pick there is no other way on: the fight is open, and probably lost */
export const canFight = (s: PickRun) => s.picks <= 0 || s.board.some((k) => k?.kind === 'skill');

function questDone(s: PickRun, d: Deal, won: boolean, foe: string, ticks: number, saved: number): boolean {
  switch (d.id) {
    case 'hunt': return won && FOLK[d.folk!].includes(foe);
    case 'streak': return (d.n ?? 0) >= NUM.rounds;
    case 'quick': return won && ticks < NUM.quickSecs * 10;
    case 'combos': return links(s).length >= NUM.combos;
    case 'colors': return colorsOf(s) >= NUM.colors;
    case 'saver': return saved >= NUM.saver;
    case 'darkWin': return won && s.board.some((k) => !!k?.special);
    default: return false;
  }
}

/**
 * Fight this round's opponent and go on: HP, wins, coins, the next round or the end. `foe` is another player's saved
 * board of the same round; without one a bot that played the same rules stands in.
 */
export function fight(s: PickRun, foe: Team = teamOf(foeRun(s.round, hashSeed(s.seed, 'foe', s.round)))): FightInfo | Err {
  if (s.phase !== 'pick') return 'empty';
  if (s.hand) return 'busy';
  if (!canFight(s)) return 'empty';
  const replay: Replay = { a: teamOf(s), b: foe, seed: hashSeed(s.seed, 'fight', s.round), round: s.round };
  const r = teamFight(replay.a, foe, replay.seed, s.round);
  const won = r.winner === 0;
  const safe = r.winner === 1 ? deal(s, 'safeNight') : undefined;
  const lost = r.winner === 1 && !safe ? Math.max(1, damageFor(s.round) - (has(s, 'softFall') ? 1 : 0)) : 0;
  s.hp = Math.max(0, s.hp - lost);
  s.lastLost = r.winner === 1;
  const saved = s.coins;
  if (won) {
    s.wins++;
    s.coins += winCoins(s);
  } else s.coins += COINS_LOSS;
  // quests and 2-round deals: one fight less to go. The coins that were saved are counted before anything pays
  const quests: NonNullable<FightInfo['quests']> = [];
  s.deals = s.deals.filter((d) => {
    d.left--;
    if (d.id === 'invest' && d.left <= 0) s.coins += NUM.invest;
    if (!isQuest(d.id)) return d.left > 0 && d !== safe;
    if (d.id === 'streak' && won) d.n = (d.n ?? 0) + 1;
    const done = questDone(s, d, won, foe.hero, r.ticks, saved);
    // a streak is over with the first fight that is not won
    if (!done && d.left > 0 && (d.id !== 'streak' || won)) return true;
    const coins = done ? QUEST_COINS[d.id] : 0;
    s.coins += coins;
    quests.push({ id: d.id, ...(d.folk ? { folk: d.folk } : {}), done, coins });
    return false;
  });
  const info: FightInfo = { won, draw: r.winner === -1, secs: Math.round(r.ticks / 10), foe: foe.hero, lost, ...(quests.length ? { quests } : {}), replay };
  if (s.wins >= WIN_TARGET) s.phase = 'won';
  else if (s.hp <= 0) s.phase = 'dead';
  else beginRound(s);
  return info;
}

// ---------------- actions: the only way a player changes a run ----------------
/** one action as it is sent to the server; Fight is not here (the server chooses the opponent) */
export type Op =
  | { op: 'take'; i: number; path?: string } | { op: 'place'; hex: number } | { op: 'cancel' } | { op: 'move'; from: number; to: number }
  | { op: 'skip' } | { op: 'shuffle' } | { op: 'bleed' } | { op: 'restock' } | { op: 'keep'; i: number } | { op: 'discard'; how: 'random' | 'again' | 'chosen' | 'free' } | { op: 'discardAt'; hex: number }
  | { op: 'passBlind' } | { op: 'buy'; i: number } | { op: 'gift'; id: GiftId } | { op: 'unique' } | { op: 'removeTrait'; i: number } | { op: 'clean'; hex: number };
const at = (x: unknown, n: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n;

/** Do one action. `o` may be anything a client sent: every field is checked here. A skill that was discarded comes back. */
export function applyOp(s: PickRun, o: Op): Placed | Err {
  if (s.phase !== 'pick') return 'empty';
  switch (o.op) {
    case 'take': return at(o.i, s.offer.length) ? takeCard(s, o.i, o.path) : 'empty';
    case 'place': return at(o.hex, HEXES.length) ? placeAt(s, o.hex) : 'empty';
    case 'cancel': return cancelHand(s) ? null : 'empty';
    case 'move': return s.hand ? 'busy' : at(o.from, HEXES.length) && at(o.to, HEXES.length) ? moveSkill(s, o.from, o.to) : 'empty';
    case 'skip': return skipPick(s);
    case 'shuffle': return shuffle(s);
    case 'bleed': return bleed(s);
    case 'restock': return restock(s);
    case 'keep': return at(o.i, s.offer.length) ? keepCard(s, o.i) : 'empty';
    case 'discard':
      return o.how === 'random' ? discardRandom(s) : o.how === 'again' ? discardRandom(s, true) : o.how === 'chosen' ? startDiscard(s) : o.how === 'free' ? startDiscard(s, true) : 'empty';
    case 'discardAt': return at(o.hex, HEXES.length) ? discardAt(s, o.hex) : 'empty';
    case 'passBlind':
      if (s.hand?.do !== 'blind') return 'empty';
      passBlind(s);
      return null;
    case 'buy': return at(o.i, s.market.length) ? buyOffer(s, o.i) : 'sold';
    case 'gift': return o.id === 'randomSkill' || o.id === 'blind' ? buyGift(s, o.id) : 'empty';
    case 'unique': return buyUnique(s);
    case 'removeTrait': return at(o.i, s.traits.length) ? removeTrait(s, o.i) : 'empty';
    case 'clean': return at(o.hex, HEXES.length) ? clean(s, o.hex) : 'empty';
    default: return 'empty';
  }
}
