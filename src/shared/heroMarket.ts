// The Market of the Guild's town: trained heroes for stardust, from other players and from a trader who brings three a
// day. A hero for sale stays in their player's Hero Hall (and keeps its place there) until somebody buys them; they
// cannot work, train or climb meanwhile. Rules only, shared by the server (src/server/routes/heroMarket.ts) and the client.
import { MAX_LV, TRAITS, climbing, grow, heroAt, keyOf, rollStats, rollWear, type Hero, type Roster } from './roster';
import type { Team } from '../sim/pick/board';
import { Rng, hashSeed } from '../sim/rng';

/** the Market opens with this Tower floor beaten (its first boss) */
export const MARKET_FLOOR = 5;
export const marketOpen = (r: Pick<Roster, 'tower'>) => (r.tower?.top ?? 0) >= MARKET_FLOOR;
/** heroes a player can offer at once */
export const SALES_MAX = 3;
/** the part of a price that is lost (stardust leaves the game) */
export const FEE = 0.1;
export const payout = (price: number) => price - Math.ceil(price * FEE);
/** the trader's prices, over the guide price: players can always be cheaper */
export const TRADER = 1.2;
export const TRADER_HEROES = 3;

const TRAIT_WORTH = [0, 100, 250];
const tens = (x: number) => Math.round(x / 10) * 10;
/** what a hero is about worth in stardust. First numbers: balance comes last */
export function guidePrice(h: Pick<Hero, 'st' | 'lv' | 'tr' | 'iv'>): number {
  const roll = (h.iv ?? [0, 0, 0]).reduce((a, x) => a + x, 0) / 3;
  return tens((250 * h.st + 20 * (h.lv - 1) + h.tr.reduce((a, t) => a + TRAIT_WORTH[TRAITS[t].r], 0)) * (1 + roll / 100));
}
/** a player's own price stays in this range, so a slip of the finger cannot give a hero away */
export const priceRange = (h: Parameters<typeof guidePrice>[0]) => { const g = guidePrice(h); return { min: tens(g / 2), max: g * 3 }; };

/** a hero in the shop window. `from` = the seller's name, null = the trader */
export interface Good { id: string; price: number; from: string | null; mine?: true; hero: Hero }
export interface Sold { t: string; name?: string; st: number; got: number; at: number }

/** Put a trained hero up for sale. Returns why not, or null. */
export function sell(r: Roster, key: unknown, price: unknown, id: string, now: number): string | null {
  const h = heroAt(r, key);
  if (!h) return 'hero not owned';
  if (!h.st) return 'hero not trained yet';
  if (h.sale) return 'hero is for sale';
  if (climbing(r, keyOf(h))) return 'hero is in the Tower';
  if (r.heroes.filter((x) => x.sale).length >= SALES_MAX) return 'too many heroes for sale';
  const { min, max } = priceRange(h);
  if (!Number.isInteger(price) || (price as number) < min || (price as number) > max) return 'price out of range';
  delete h.at; // they leave the Training Ground; what they learned is counted
  h.sale = { id, price: price as number, at: now };
  return null;
}
/** The hero as they come to a new player: their stars, stats, traits, build and first costume; the name tag and clothes from the old player's wardrobe stay behind. */
export function handOver(h: Hero, n: number): Hero {
  const { sale: _sale, name: _name, w: _w, at: _at, ...rest } = structuredClone(h);
  return { ...rest, n };
}
/** Hero `k` of the trader: 1 to 3 stars, the last one the best. `build` = the Arena build they come with */
export function traderHero(seed: number, k: number, types: readonly string[], build: (t: string, seed: number) => Team): Hero {
  const s = hashSeed(seed, 'trader', k);
  const rng = new Rng(s);
  const t = rng.pick(types);
  const h: Hero = { t, n: 0, st: 0, lv: 1, xp: 0, tr: [], w0: rollWear(t, s), iv: rollStats(s) };
  grow(h, Math.min(3, 1 + k - (k && rng.next() < 0.5 ? 1 : 0)), s);
  h.lv = 1 + rng.int(MAX_LV - 1);
  h.build = build(t, s);
  return h;
}
