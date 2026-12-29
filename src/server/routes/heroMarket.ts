// The Market of the Guild's town (rules: src/shared/heroMarket.ts). The heroes for sale are read from the players'
// rosters, so there is no second list that could disagree. An offer is named by a random id: a player's id is their key
// to the game and never leaves the server.
import { randomBytes } from 'node:crypto';
import * as K from '../../shared/heroMarket';
import * as G from '../../shared/roster';
import * as F from '../../sim/farm';
import { HEROES } from '../../sim/heroes';
import { foeRun, teamOf } from '../../sim/pick/run';
import { hashSeed } from '../../sim/rng';
import { dustOf, moveDust, peek } from '../game/roster';
import { ledgerAdd } from '../game/ledger';
import { defaultName } from '../game/validate';
import { db } from '../store';
import { farmOf } from './farm';

export const saleId = () => randomBytes(6).toString('hex');
/** offers of other players shown at once, the newest first */
const SHOWN = 60;
const SOLD_KEPT = 10;
const TYPES = HEROES.map((h) => h.id);

/** the trader's heroes, by player and day: making their builds plays whole runs, so they are kept for a while */
const stock = new Map<string, K.Good[]>();
function traderOf(playerId: string, now: number): K.Good[] {
  const day = F.bkDay(now);
  const key = `${day} ${playerId}`;
  let out = stock.get(key);
  if (!out) {
    out = Array.from({ length: K.TRADER_HEROES }, (_, k) => {
      const hero = K.traderHero(hashSeed(playerId, day), k, TYPES, (t, s) => teamOf(foeRun(10, s, [t])));
      return { id: `${day}.${k}`, price: Math.round((K.guidePrice(hero) * K.TRADER) / 10) * 10, from: null, hero };
    });
    if (stock.size >= 200) stock.delete(stock.keys().next().value!);
    stock.set(key, out);
  }
  return out;
}
const traderLeft = (playerId: string, r: G.Roster, now: number) => {
  const got = r.trader?.day === F.bkDay(now) ? r.trader.got : [];
  return traderOf(playerId, now).filter((g) => !got.includes(g.id));
};

export function marketView(playerId: string, r: G.Roster, now: number) {
  const others = Object.entries(db.rosters).flatMap(([id, x]) => (id === playerId ? [] : x.heroes.filter((h) => h.sale).map((h) => ({ id, h }))))
    .sort((a, b) => b.h.sale!.at - a.h.sale!.at).slice(0, SHOWN);
  return {
    trader: traderLeft(playerId, r, now),
    players: others.map(({ id, h }): K.Good => ({ id: h.sale!.id, price: h.sale!.price, from: db.players[id]?.name || defaultName(id), hero: K.handOver(h, 0) })),
  };
}
export type HeroMarketView = ReturnType<typeof marketView>;

/** Buy for `r` (the buyer's roster, stored by the caller) at the price the buyer saw. Returns the hero, or why not. */
export function buyHero(playerId: string, r: G.Roster, id: unknown, price: unknown, now: number): G.Hero | string {
  if (typeof id !== 'string' || !id) return 'already sold';
  const good = traderLeft(playerId, r, now).find((g) => g.id === id);
  const seller = good ? undefined : Object.keys(db.rosters).find((k) => db.rosters[k].heroes.some((h) => h.sale?.id === id));
  if (seller === playerId) return 'your own hero';
  const s = seller ? peek(seller, [], now) : null;
  const theirs = s?.heroes.find((h) => h.sale?.id === id);
  const cost = good?.price ?? theirs?.sale?.price;
  if (cost === undefined) return 'already sold';
  if (cost !== price) return 'the price changed';
  if (r.heroes.length >= G.capOf(r)) return 'Hero Hall is full';
  if (dustOf(playerId) < cost) return 'not enough resources';
  const hero = K.handOver(good?.hero ?? theirs!, ++r.seq);
  r.heroes.push(hero);
  moveDust(playerId, -cost, now);
  if (good) {
    const day = F.bkDay(now);
    r.trader = { day, got: [...(r.trader?.day === day ? r.trader.got : []), good.id] };
    ledgerAdd('stardust', 'burn', cost);
    return hero;
  }
  const got = K.payout(cost);
  s!.heroes = s!.heroes.filter((h) => h !== theirs);
  s!.sold = [{ t: theirs!.t, st: theirs!.st, got, at: now, ...(theirs!.name ? { name: theirs!.name } : {}) }, ...(s!.sold ?? [])].slice(0, SOLD_KEPT);
  db.rosters[seller!] = s!;
  const f = farmOf(seller!, now, false);
  if (f?.mastery) for (const b of F.BUILDING_IDS) delete f.mastery[F.masteryKey(G.keyOf(theirs!), b)];
  moveDust(seller!, got, now);
  ledgerAdd('stardust', 'burn', cost - got);
  return hero;
}
