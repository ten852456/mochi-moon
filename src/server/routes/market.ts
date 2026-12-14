// Moon Market, faked for the prototype (v5.1 build plan task 14; design: claude.ai doc "v5.1 Core loop", "Fake").
// Play money only (the store's test balance, in cents; every tester starts equal, whale testers get more by admin
// grant). Players trade the power items the design allows (tradable Moonstone, unequipped Kit T2+, tradable C Seals;
// with TOWER_GEAR=on, Tower equipment T2+ never worn or upgraded, between players only: no bot sells or buys it);
// bot traders always quote a buy and a sell price around the product's reference price (the median of recent trades,
// or a seed price), so "Sell now" never fails. The seller pays a 10% fee (burned). Market items work only in the Tower.
//   GET  /api/market?playerId=…   products with bid / ask / reference, cheapest listings, recent trades, my listings,
//                                 what I can sell, my balance
//   POST /api/market {playerId, op: 'sellNow' | 'buyNow' | 'list' | 'cancel', item?, key?, price?, id?}
// Opens only with MOON_MARKET=on (the playtest server); live and staging stay closed.
import { LINES, type Line } from '../../sim/types';
import * as G from '../../shared/gear';
import * as V from '../../shared/vault';
import { ledgerAdd } from '../game/ledger';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { GEAR_ON, db, save, type MarketListing } from '../store';
import { allow } from './site';
import { ev } from './telemetry';
import { MARKET_OPEN, vaultOf, vaultViewFor } from './vault';

export const FEE = 0.1;
/** bots buy at reference × 0.85 and sell at reference × 1.15 */
export const BOT_BID = 0.85;
export const BOT_ASK = 1.15;
export const LISTINGS_PER_PLAYER = 10;
export const LISTINGS_MAX = 2000;
export const TRADES_MAX = 5000;
const REF_DAYS = 7;
const REF_TRADES = 21;
const PRICE_MAX = 100_000; // cents
const OPS_PER_MIN = 60;

/** seed reference prices in cents [I]: until players trade, the bots quote around these */
const SEED: Record<string, number> = { moonstone: 25, kit2: 60, kit3: 150 };
const sealSeed = (roll: number) => Math.round(40 * 1.5 ** Math.max(0, roll - 7));

/** product key of an item: one order book each */
export const keyOfSeal = (s: Pick<V.Seal, 'line' | 'roll' | 'bright'>) => (s.bright ? `bright:${s.line}` : `seal:${s.line}:${s.roll}`);
export const keyOfKit = (k: Pick<V.Kit, 'tier' | 'line'>) => (k.tier === 3 ? `kit3:${k.line}` : `kit${k.tier}`);
function seedOf(key: string): number | null {
  if (key === 'moonstone' || key === 'kit2') return SEED[key];
  if (key.startsWith('kit3:')) return SEED.kit3;
  const m = /^seal:(\w+):(\d+)$/.exec(key);
  if (m && LINES.includes(m[1] as Line)) return sealSeed(Number(m[2]));
  return null; // Bright Seals: one of a kind, players only
}
function validKey(key: string): boolean {
  // Tower equipment: players only (no seed price, so no bot quote), and only while equipment is on
  if (key.startsWith('gear:')) return GEAR_ON && G.validGearKey(key);
  // equipment comes from Tower drops only (owner 2026-12-03): no Kit is bought or sold; a seller can still cancel
  if (GEAR_ON && key.startsWith('kit')) return false;
  if (key === 'moonstone' || key === 'kit2') return true;
  if (/^kit3:(\w+)$/.test(key)) return LINES.includes(key.slice(5) as Line);
  const m = /^(seal|bright):(\w+)(?::(\d+))?$/.exec(key);
  if (!m || !LINES.includes(m[2] as Line)) return false;
  return m[1] === 'bright' ? m[3] === undefined : Number(m[3]) >= 1 && Number(m[3]) <= 10;
}

/**
 * Reference price: the median of the product's trades with the bots in the last 7 days (at most the last 21), kept
 * within 0.2×-5× of the seed. Trades between players do not move it, so two accounts cannot trade a price up and then
 * sell to the bots at it. Players selling pull it down 15% a trade, buying from the bots pushes it up: supply and demand.
 */
export function refOf(key: string, now: number): number | null {
  const seed = seedOf(key);
  if (seed === null) return null;
  const since = now - REF_DAYS * V.DAY_MS;
  const ps = db.market.trades
    .filter((t) => t.key === key && t.t >= since && t.bot)
    .slice(-REF_TRADES)
    .map((t) => t.price)
    .sort((a, b) => a - b);
  const ref = ps.length ? ps[Math.floor(ps.length / 2)] : seed;
  return Math.max(Math.ceil(seed * 0.2), Math.min(seed * 5, ref));
}
const quote = (key: string, now: number) => {
  const ref = refOf(key, now);
  return ref === null ? null : { ref, bid: Math.max(1, Math.floor(ref * BOT_BID)), ask: Math.max(2, Math.ceil(ref * BOT_ASK)) };
};
const feeOf = (price: number) => Math.floor(price * FEE);

/** what a bot sells: a fresh item of that product */
function botItem(key: string, now: number): { kind: 'seal'; item: Omit<V.Seal, 'id'> } | { kind: 'kit'; item: Omit<V.Kit, 'id'> } | null {
  if (key === 'kit2') return { kind: 'kit', item: { tier: 2, uses: V.KIT_USES, madeAt: now } };
  if (key.startsWith('kit3:')) return { kind: 'kit', item: { tier: 3, line: key.slice(5) as Line, uses: V.KIT_USES, madeAt: now } };
  const m = /^seal:(\w+):(\d+)$/.exec(key);
  if (m) return { kind: 'seal', item: { line: m[1] as Line, grade: 'C', roll: Number(m[2]), timing: 'early', uses: V.SEAL_USES.C, bound: false, madeAt: now } };
  return null;
}

function record(key: string, price: number, seller: string, buyer: string, bot: boolean, now: number) {
  db.market.trades.push({ key, price, seller, buyer, ...(bot ? { bot: true as const } : {}), t: now });
  if (db.market.trades.length > TRADES_MAX) db.market.trades.splice(0, db.market.trades.length - TRADES_MAX);
}

/** what a player can sell: tradable Moonstone, unworn tradable Kit and Seals */
function sellable(v: V.Vault) {
  return {
    moonstone: v.moonstone.tradable,
    seals: v.seals.filter((s) => !s.on && V.sealTradable(s)).map((s) => ({ id: s.id, key: keyOfSeal(s), line: s.line, roll: s.roll, ...(s.bright ? { bright: s.bright } : {}), ...(s.mutated ? { mutated: true } : {}) })),
    kit: (GEAR_ON ? [] : v.kit).filter((k) => V.kitTradable(k)).map((k) => ({ id: k.id, key: keyOfKit(k), tier: k.tier, uses: k.uses, ...(k.line ? { line: k.line } : {}) })),
    gear: (GEAR_ON ? (v.gear?.items ?? []) : []).filter((g) => G.gearTradable(g) && !g.next).map((g) => ({ id: g.id, key: G.keyOfGear(g), ...gearDetails(g) })),
  };
}
/** a piece as the buyer sees it: tier, the special and its step (or the charm), climbs left */
const gearDetails = (g: G.GearItem) => ({ slot: g.slot, tier: g.tier, left: g.left, ...(g.special ? { special: g.special } : {}), ...(g.charm ? { charm: g.charm } : {}) });

/** what an item is, for the buyer to see before paying */
function detailsOf(item: MarketListing['item']) {
  if (item.kind === 'seal') return { uses: item.seal.uses, timing: item.seal.timing, ...(item.seal.mutated ? { mutated: true } : {}), ...(item.seal.bright ? { bright: item.seal.bright } : {}), ...(item.seal.crack ? { crack: item.seal.crack } : {}) };
  if (item.kind === 'kit') return { uses: item.kit.uses };
  if (item.kind === 'gear') return gearDetails(item.gear);
  return {};
}
/** the offer "Buy now" takes for this player: the cheapest listing that is not theirs, or the bots' (whichever is less) */
function bestOffer(key: string, playerId: string, now: number) {
  const best = db.market.listings.filter((l) => l.key === key && l.seller !== playerId).sort((a, b) => a.price - b.price || a.t - b.t)[0];
  const q = quote(key, now);
  if (q && (!best || q.ask < best.price)) {
    const it = botItem(key, now);
    return { from: 'bot' as const, price: q.ask, ...(it ? detailsOf(it.kind === 'seal' ? { kind: 'seal', seal: { ...it.item, id: '' } } : { kind: 'kit', kit: { ...it.item, id: '' } }) : {}) };
  }
  if (best) return { from: 'player' as const, id: best.id, price: best.price, ...detailsOf(best.item) };
  return null;
}

function marketView(playerId: string, now: number) {
  const v = vaultOf(playerId, now, false);
  const mine = v ? sellable(v) : { moonstone: 0, seals: [], kit: [], gear: [] };
  // products: the staples, everything listed, and everything I could sell
  const keys = new Set<string>(['moonstone', 'kit2', ...db.market.listings.map((l) => l.key), ...mine.seals.map((s) => s.key), ...mine.kit.map((k) => k.key), ...mine.gear.map((g) => g.key)]);
  for (const l of LINES) keys.add(`seal:${l}:7`);
  const products = [...keys].filter(validKey).sort().map((key) => {
    const q = quote(key, now);
    const asks = db.market.listings.filter((l) => l.key === key).sort((a, b) => a.price - b.price || a.t - b.t);
    // the newest trades first (at most 5): the price history the item's sheet shows
    const recent: number[] = [];
    for (let i = db.market.trades.length - 1; i >= 0 && recent.length < 5; i--) if (db.market.trades[i].key === key) recent.push(db.market.trades[i].price);
    const o = bestOffer(key, playerId, now);
    return {
      key, ...(q ? { ref: q.ref, bid: q.bid, botAsk: q.ask } : {}), listed: asks.length, ...(recent.length ? { last: recent[0], recent } : {}), ...(o ? { offer: o } : {}),
      // the order book the sheet shows (5 cheapest listing prices) and when the newest listing came (sort "newest")
      ...(asks.length ? { asks: asks.slice(0, 5).map((l) => l.price), t: Math.max(...asks.map((l) => l.t)) } : {}),
    };
  });
  return {
    open: MARKET_OPEN, fee: FEE, balance: v?.testBalance ?? V.TEST_BALANCE, products, mine,
    listings: db.market.listings.filter((l) => l.seller === playerId).map((l) => ({ id: l.id, key: l.key, price: l.price, t: l.t })),
  };
}

export function handleMarketGet(q: URLSearchParams, ip: string): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  if (!allow('marketget:' + ip, OPS_PER_MIN * 2, 60_000)) return bad('too many requests, slow down', 429);
  return { status: 200, json: marketView(playerId, Date.now()) };
}

const err = (e: string) => ({ status: 409, json: { error: e } });

export function handleMarketOp(raw: unknown, ip: string): Res {
  const body = (raw ?? {}) as Record<string, unknown>;
  const playerId = cleanId(body.playerId);
  if (!playerId) return bad('bad request');
  if (!MARKET_OPEN) return err('the market is closed');
  if (!allow('marketop:' + ip, OPS_PER_MIN, 60_000)) return bad('too many requests, slow down', 429);
  const now = Date.now();
  const v = vaultOf(playerId, now, false);
  if (!v) return err('nothing stored yet: finish a run first');
  const op = body.op;
  const done = (extra: Record<string, unknown> = {}) => {
    save();
    return { status: 200, json: { ...extra, market: marketView(playerId, now), vault: vaultViewFor(playerId, now) } };
  };

  if (op === 'sellNow' || op === 'list') {
    // the item: 'moonstone' (1 tradable piece) or a Seal / Kit / equipment id
    const what = body.item;
    if (typeof what !== 'string') return bad('bad item');
    let price: number;
    if (op === 'list') {
      price = body.price as number;
      if (!Number.isInteger(price) || price < 1 || price > PRICE_MAX) return bad(`price is 1-${PRICE_MAX} cents`);
      if (db.market.listings.filter((l) => l.seller === playerId).length >= LISTINGS_PER_PLAYER) return err('too many listings');
      if (db.market.listings.length >= LISTINGS_MAX) return err('the market is full, try later');
    } else price = 0;
    let key: string;
    let item: MarketListing['item'];
    if (what === 'moonstone') {
      if (v.moonstone.tradable < 1) return err('no tradable moonstone');
      key = 'moonstone';
      item = { kind: 'moonstone' };
    } else {
      const s = v.seals.find((x) => x.id === what);
      const k = s ? undefined : v.kit.find((x) => x.id === what);
      const g = s || k || !GEAR_ON ? undefined : v.gear?.items.find((x) => x.id === what);
      if (!s && !k && !g) return err('no such item');
      if (k && GEAR_ON) return err('Kit is not traded any more');
      key = s ? keyOfSeal(s) : k ? keyOfKit(k) : G.keyOfGear(g!);
      item = { kind: 'moonstone' }; // replaced below
    }
    if (op === 'sellNow') {
      const q = quote(key, now);
      if (!q) return err('no bot buys this: list it for players');
      price = q.bid;
    }
    // take it out of the store (escrow for a listing, gone for a sale)
    if (what === 'moonstone') {
      v.moonstone.tradable--;
    } else if (key.startsWith('gear:')) {
      const got = G.takeGear(v, what, now);
      if (!got) return err('not tradable (worn, bound, T1 or waiting for a reroll pick)');
      item = { kind: 'gear', gear: got };
    } else {
      const got = V.takeTradable(v, what, now);
      if (!got) return err('not tradable (worn, bound or not a power item)');
      item = got.kind === 'seal' ? { kind: 'seal', seal: got.item } : { kind: 'kit', kit: got.item };
    }
    if (op === 'list') {
      const l: MarketListing = { id: `l${++db.market.seq}`, seller: playerId, key, price, item, t: now };
      db.market.listings.push(l);
      ev('market', playerId, { op: 'list', key, price });
      return done({ listed: l.id });
    }
    const fee = feeOf(price);
    V.moveTestBalance(v, price - fee, now);
    record(key, price, playerId, '', true, now);
    if (key === 'moonstone') ledgerAdd('moonstone', 'burn', 1); // a bot buys it out of the game
    ev('market', playerId, { op: 'sellNow', key, price });
    return done({ sold: { key, price, fee } });
  }

  if (op === 'buyNow') {
    const key = body.key;
    if (typeof key !== 'string' || !validKey(key)) return bad('bad key');
    // the buyer confirms what they saw: the highest price they accept, and (for a player's listing) which one
    const max = body.max;
    if (!Number.isInteger(max) || (max as number) < 1) return bad('buy needs the price you saw (max)');
    const offer = bestOffer(key, playerId, now);
    if (!offer) return err('nothing for sale');
    // the buyer saw a bot offer or a given listing: a different source or listing is a different item
    const from = body.from === 'bot' || body.from === 'player' ? body.from : undefined;
    if (!from) return bad('buy needs the offer you saw (from)');
    if (offer.price > (max as number) || offer.from !== from || (offer.from === 'player' && offer.id !== body.id)) return err('the offer changed: look again');
    const best = offer.from === 'player' ? db.market.listings.find((l) => l.id === offer.id) : undefined;
    const fromBot = offer.from === 'bot' ? offer.price : null;
    const price = offer.price;
    if (v.testBalance < price) return err('not enough balance');
    // the item into the buyer's store first (a full stash refuses the buy before any money moves)
    if (fromBot !== null) {
      if (key === 'moonstone') {
        v.moonstone.tradable++;
        ledgerAdd('moonstone', 'mint', 1); // bot supply: the 200 farmers the test does not have
      } else {
        const it = botItem(key, now);
        if (!it) return err('nothing for sale');
        const e = V.putItem(v, it, now);
        if (e) return err(e);
      }
      V.moveTestBalance(v, -price, now);
      record(key, price, '', playerId, true, now);
      ev('market', playerId, { op: 'buyNow', key, price, from: 'bot' });
      return done({ bought: { key, price, from: 'bot' } });
    }
    const l = best!;
    if (l.item.kind === 'moonstone') v.moonstone.tradable++;
    else if (l.item.kind === 'gear') {
      const e = G.putGear(v, l.item.gear, now);
      if (e) return err(e);
    } else {
      // a bought Seal changes owner: what the seller paid to claim it is not the buyer's to get back by dissolving
      const e = V.putItem(v, l.item.kind === 'seal' ? { kind: 'seal', item: { ...l.item.seal, paid: undefined } } : { kind: 'kit', item: l.item.kit }, now);
      if (e) return err(e);
    }
    V.moveTestBalance(v, -price, now);
    db.market.listings = db.market.listings.filter((x) => x.id !== l.id);
    const sv = vaultOf(l.seller, now, true)!;
    const fee = feeOf(price);
    V.moveTestBalance(sv, price - fee, now);
    record(key, price, l.seller, playerId, false, now);
    ev('market', playerId, { op: 'buyNow', key, price, from: 'player' });
    return done({ bought: { key, price, from: 'player' } });
  }

  if (op === 'cancel') {
    const id = body.id;
    const l = db.market.listings.find((x) => x.id === id && x.seller === playerId);
    if (!l) return err('no such listing');
    if (l.item.kind === 'moonstone') v.moonstone.tradable++;
    else if (l.item.kind === 'gear') {
      const e = G.putGear(v, l.item.gear, now);
      if (e) return err(e);
    } else {
      const e = V.putItem(v, l.item.kind === 'seal' ? { kind: 'seal', item: l.item.seal } : { kind: 'kit', item: l.item.kit }, now);
      if (e) return err(e);
    }
    db.market.listings = db.market.listings.filter((x) => x.id !== l.id);
    return done({ cancelled: l.id });
  }
  return bad('bad op');
}
