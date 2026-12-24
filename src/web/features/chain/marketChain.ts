// The Moon Market on chain, client side (chain mode; program onchain/programs/mochi-game/src/market.rs). Players trade
// tradable items (Moonstone, C Seals that may trade, unworn Kit T2+) with each other for stardust; the seller pays a
// 10% fee (burned). No bots: no "Sell now". Listings live in MARKET_SHARDS public shard accounts; this file builds the
// same MarketView the server's market sends, with `unit: 'stardust'` (prices are whole stardust, not cents).
import { PublicKey } from '@solana/web3.js';
import type { Line } from '../../../sim/types';
import type { MarketOpReq, MarketView, VaultView } from '../../app/api';
import { chainGearOn, chainParts, townSettled } from './chain';
import { chainFarm } from './townChain';
import { chainVault, itemNo, kitOf, le16, le32, readTower, sealOf, storeOf } from './towerChain';

const MARKET_SHARDS = 4, SLOTS = 150, FEE = 0.1;
/** shard offsets: 8-byte discriminator, magic, shard, _r, next, _r2, then 150 listings of 64 B */
const M = { slots: 8 + 16, size: 64 };
const LK = { MOON: 1, SEAL: 2, KIT: 3 } as const;

function parts() {
  const p = chainParts();
  if (!p) throw new Error('connect your wallet first (chain mode)');
  return p;
}
export const marketPda = (shard: number) => parts().pda([parts().enc('market'), Uint8Array.from(le16(shard))]);

interface Row { shard: number; slot: number; nonce: number; t: number; price: number; kind: number; seller: string; item: Uint8Array }
const rowId = (r: Row) => `${r.shard}:${r.slot}:${r.nonce}`;

/** whether the market's shards exist on this network (made once by the Game Admin, then delegated to the TEE) */
let shardsMade = true;
async function readListings(): Promise<Row[]> {
  const c = parts();
  const keys = Array.from({ length: MARKET_SHARDS }, (_, i) => marketPda(i));
  const accs = await c.game.getMultipleAccountsInfo(keys, 'confirmed');
  shardsMade = accs.some((a) => !!a);
  const out: Row[] = [];
  accs.forEach((a, shard) => {
    if (!a) return;
    const b = new Uint8Array(a.data);
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let slot = 0; slot < SLOTS; slot++) {
      const o = M.slots + slot * M.size;
      if (o + M.size > b.length || !b[o + 12]) continue;
      out.push({
        shard, slot, t: d.getUint32(o, true) * 1000, nonce: d.getUint32(o + 4, true), price: d.getUint32(o + 8, true), kind: b[o + 12],
        seller: new PublicKey(b.subarray(o + 16, o + 48)).toBase58(), item: b.slice(o + 48, o + 64),
      });
    }
  });
  return out;
}
/** the product key of an item (routes/market.ts keys) */
function keyOf(kind: number, item: Uint8Array): string {
  if (kind === LK.MOON) return 'moonstone';
  if (kind === LK.KIT) {
    const k = kitOf(item.subarray(0, 8));
    return k.tier === 3 && k.line ? `kit3:${k.line}` : 'kit2';
  }
  const s = sealOf(item);
  return s.bright ? `bright:${s.line}` : `seal:${s.line}:${s.roll}`;
}

async function view(): Promise<MarketView> {
  const c = parts();
  const me = c.owner.toBase58();
  const [list, t, farm] = await Promise.all([readListings(), readTower(), chainFarm()]);
  const st = storeOf(t);
  const others = list.filter((r) => r.seller !== me);
  const keys = [...new Set(list.map((r) => keyOf(r.kind, r.item)))].sort();
  const products: MarketView['products'] = keys.map((key) => {
    const all = list.filter((r) => keyOf(r.kind, r.item) === key);
    const best = others.filter((r) => keyOf(r.kind, r.item) === key).sort((x, y) => x.price - y.price || x.t - y.t)[0];
    let offer: MarketView['products'][number]['offer'];
    if (best) {
      offer = { from: 'player', id: rowId(best), price: best.price };
      if (best.kind === LK.SEAL) {
        const s = sealOf(best.item);
        Object.assign(offer, { uses: s.uses, timing: s.timing, ...(s.mutated ? { mutated: true } : {}), ...(s.bright ? { bright: s.bright } : {}), ...(s.crack ? { crack: s.crack } : {}) });
      } else if (best.kind === LK.KIT) offer.uses = kitOf(best.item.subarray(0, 8)).uses;
    }
    // the order book the item's sheet shows (5 cheapest prices) and the newest listing's time (sort "newest")
    const asks = all.map((r) => r.price).sort((x, y) => x - y).slice(0, 5);
    return { key, listed: all.length, ...(offer ? { offer } : {}), ...(all.length ? { asks, t: Math.max(...all.map((r) => r.t)) } : {}) };
  });
  return {
    // no shard on this network yet: the market is shown closed (listing or buying would fail)
    open: shardsMade, fee: FEE, balance: farm.stardust, unit: 'stardust',
    products,
    mine: {
      moonstone: st.moon.tradable,
      seals: st.seals.filter((s) => s.tradable && !s.on).map((s) => ({
        id: s.id, key: s.bright ? `bright:${s.line}` : `seal:${s.line}:${s.roll}`, line: s.line as Line, roll: s.roll,
        ...(s.bright ? { bright: s.bright } : {}), ...(s.mutated ? { mutated: true } : {}),
      })),
      // equipment replaced the Kit: the program takes no new Kit listing
      kit: (chainGearOn() ? [] : st.kit).filter((k) => k.tradable).map((k) => ({ id: k.id, key: k.tier === 3 && k.line ? `kit3:${k.line}` : 'kit2', tier: k.tier, uses: k.uses, ...(k.line ? { line: k.line } : {}) })),
    },
    listings: list.filter((r) => r.seller === me).map((r) => ({ id: rowId(r), key: keyOf(r.kind, r.item), price: r.price, t: r.t })),
  };
}
export const chainMarket = () => view();

type OpOut = { market: MarketView; vault: VaultView; sold?: { key: string; price: number; fee: number }; bought?: { key: string; price: number; from: string }; listed?: string; cancelled?: string };
const parseId = (id: string) => {
  const [shard, slot, nonce] = id.split(':').map(Number);
  if (![shard, slot, nonce].every(Number.isInteger) || shard < 0 || shard >= MARKET_SHARDS || slot < 0 || slot >= SLOTS) throw new Error('no such listing');
  return { shard, slot, nonce };
};

export async function chainMarketOp(body: MarketOpReq): Promise<OpOut> {
  await townSettled();
  const c = parts();
  const signer = c.Rd(c.session.publicKey, true);
  const done = async (extra: Partial<OpOut>): Promise<OpOut> => {
    const [market, vault] = await Promise.all([view(), chainVault()]);
    return { market, vault, ...extra };
  };
  switch (body.op) {
    case 'sellNow':
      throw new Error('no bot buys this: list it for players');
    case 'list': {
      const price = body.price;
      if (!Number.isInteger(price) || price < 1 || price > 100_000) throw new Error('price is 1-100000 stardust');
      let kind: number = LK.MOON, id = 0;
      if (body.item !== 'moonstone') {
        const st = storeOf(await readTower());
        id = itemNo(body.item);
        if (st.seals.some((s) => s.id === body.item)) kind = LK.SEAL;
        else if (st.kit.some((k) => k.id === body.item)) kind = LK.KIT;
        else throw new Error('no such item');
      }
      // the shard with the most room (spreads the listings, fewer write clashes)
      const rows = await readListings();
      const used = Array.from({ length: MARKET_SHARDS }, (_, i) => rows.filter((r) => r.shard === i).length);
      const shard = used.indexOf(Math.min(...used));
      if (used[shard] >= SLOTS) throw new Error('the market is full, try later');
      await c.sendSession([c.ix('market_list', [kind, ...le16(id), ...le32(price)], [signer, c.W(c.towerPda()), c.W(marketPda(shard))])]);
      return done({ listed: body.item });
    }
    case 'cancel': {
      const { shard, slot, nonce } = parseId(body.id);
      await c.sendSession([c.ix('market_cancel', [...le16(slot), ...le32(nonce)], [signer, c.W(c.towerPda()), c.W(marketPda(shard))])]);
      return done({ cancelled: body.id });
    }
    case 'buyNow': {
      if (!body.id) throw new Error('no such listing');
      const { shard, slot, nonce } = parseId(body.id);
      const row = (await readListings()).find((r) => r.shard === shard && r.slot === slot && r.nonce === nonce);
      if (!row || row.price > body.max) throw new Error('the offer changed: look again');
      const sellerProfile = c.pda([c.enc('profile'), new PublicKey(row.seller).toBytes()]);
      // a buy pays stardust out of the Profile: the wallet signs it (program market.rs do_buy), not the session key
      await c.sendOwner(c.game, [c.ix('market_buy', [...le16(slot), ...le32(nonce), ...le32(body.max)], [
        c.Rd(c.owner, true), c.W(c.towerPda()), c.W(c.profilePda()), c.W(marketPda(shard)), c.W(sellerProfile),
      ])]);
      return done({ bought: { key: keyOf(row.kind, row.item), price: row.price, from: 'player' } });
    }
  }
}
