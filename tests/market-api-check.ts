// Moon Market (prototype) API checks (src/server/routes/market.ts), against a fresh server with the market open:
//   MOON_MARKET=on ADMIN_TOKEN=<32+ chars> DATA_DIR=<fresh dir> PORT=18xxx npm start
//   then  ADMIN_TOKEN=<same> BASE=http://localhost:18xxx npm run market-api
// With TOWER_GEAR=on as well (the playtest server), Kit is not traded and Tower equipment is: the Kit checks become
// equipment checks (T2+ never worn, players only), so run it once in each mode.
export {};
const BASE = process.env.BASE ?? 'http://localhost:8787';
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error('market-api needs ADMIN_TOKEN (the same one the server has)');
  process.exit(1);
}
const post = async (u: string, b: unknown, admin = false) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json', ...(admin ? { authorization: 'Bearer ' + TOKEN } : {}) }, body: JSON.stringify(b) });
  return [r.status, await r.json()] as const;
};
const get = async (u: string) => {
  const r = await fetch(BASE + u);
  return [r.status, await r.json()] as const;
};
let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const A = 'mkt-a-' + Date.now();
const B = 'mkt-b-' + Date.now();
const op = (pid: string, b: Record<string, unknown>) => post('/api/market', { playerId: pid, ...b });

const [, ga] = await post('/api/admin/vault/grant', {
  playerId: A,
  grants: [
    { kind: 'moonstone', n: 2, source: 'weekly' },
    { kind: 'seal', line: 'burn', grade: 'C', roll: 7, timing: 'early' },
    { kind: 'seal', line: 'ice', grade: 'C', roll: 8, timing: 'late' },
    { kind: 'kit', tier: 2 },
    { kind: 'kit', tier: 2 },
  ],
}, true);
await post('/api/admin/vault/grant', { playerId: B, grants: [{ kind: 'balance', cents: 15_000 }] }, true);
const sealBurn = ga.vault.seals.find((s: { line: string }) => s.line === 'burn').id;
const sealIce = ga.vault.seals.find((s: { line: string }) => s.line === 'ice').id;
const [kitA, kitB] = ga.vault.kit.map((k: { id: string }) => k.id);
// equipment mode: the store opens its equipment bag on any write (src/server/routes/vault.ts)
const GEAR = !!ga.vault.gear;
console.log(GEAR ? '(equipment mode: TOWER_GEAR=on)' : '(Kit mode)');
check('grant: the open market makes weekly Moonstone tradable', ga.vault.moonstone.tradable === 2, JSON.stringify(ga.vault.moonstone));

const [s0, m0] = await get('/api/market?playerId=' + A);
const moon0 = m0.products.find((p: { key: string }) => p.key === 'moonstone');
check('GET: open, equal balance, Moonstone has a bot bid and ask', s0 === 200 && m0.open && m0.balance === 1000 && moon0.bid > 0 && moon0.botAsk > moon0.bid, JSON.stringify(moon0));
check(GEAR ? 'GET: what I can sell (2 Moonstone, 2 Seals, no Kit with equipment on)' : 'GET: what I can sell (2 Moonstone, 2 Seals, 2 Kit)', m0.mine.moonstone === 2 && m0.mine.seals.length === 2 && m0.mine.kit.length === (GEAR ? 0 : 2), JSON.stringify({ kit: m0.mine.kit.length, gear: m0.mine.gear?.length }));

// Sell now (to the bots, never fails)
{
  const [s, j] = await op(A, { op: 'sellNow', item: 'moonstone' });
  check('sell now: Moonstone sells at the bid minus 10%', s === 200 && j.sold.price === moon0.bid && j.market.balance === 1000 + moon0.bid - Math.floor(moon0.bid * 0.1) && j.vault.moonstone.tradable === 1, JSON.stringify(j.sold ?? j.error));
  const moon1 = j.market.products.find((p: { key: string }) => p.key === 'moonstone');
  check('sell now: a sale to the bots pulls the price down', moon1.ref < moon0.ref, `${moon0.ref} → ${moon1.ref}`);
  const [s2, j2] = await op(A, { op: 'sellNow', item: sealBurn });
  check('sell now: a tradable C7 Seal sells', s2 === 200 && j2.sold.key === 'seal:burn:7' && !j2.vault.seals.some((x: { id: string }) => x.id === sealBurn));
}
if (!GEAR) {
// Worn items cannot be sold
{
  await post('/api/vault', { playerId: A, ops: [{ op: 'equip', id: kitB, hero: 'knight' }] });
  const [s, j] = await op(A, { op: 'sellNow', item: kitB });
  check('a worn Kit cannot be sold', s === 409 && /not tradable/.test(j.error));
  check('a bad op / item / price is refused', (await op(A, { op: 'steal' }))[0] === 400 && (await op(A, { op: 'list', item: kitA, price: 0 }))[0] === 400 && (await op(A, { op: 'list', item: kitA, price: 1.5 }))[0] === 400);
}
// List → another player buys it
{
  const [s, j] = await op(A, { op: 'list', item: kitA, price: 50 });
  check('list: the Kit leaves the store into escrow', s === 200 && !j.vault.kit.some((k: { id: string }) => k.id === kitA) && j.market.listings.length === 1);
  const [, mb] = await get('/api/market?playerId=' + B);
  const kit2 = mb.products.find((p: { key: string }) => p.key === 'kit2');
  check('the listing shows as the offer, with its uses', kit2.offer?.from === 'player' && kit2.offer.price === 50 && kit2.offer.uses === 20 && kit2.listed === 1, JSON.stringify(kit2.offer));
  const [, ma0] = await get('/api/market?playerId=' + A);
  check("the seller's own listing is not their offer", ma0.products.find((p: { key: string }) => p.key === 'kit2').offer?.from === 'bot');
  check('buy needs the price you saw', (await op(B, { op: 'buyNow', key: 'kit2' }))[0] === 400);
  check('a lower max than the offer is refused', (await op(B, { op: 'buyNow', key: 'kit2', max: 49, from: 'player', id: kit2.offer?.id }))[1].error === 'the offer changed: look again');
  check('a bot offer seen, a player listing now: refused', (await op(B, { op: 'buyNow', key: 'kit2', max: 100_000, from: 'bot' }))[1].error === 'the offer changed: look again');
  check('a stale listing id is refused', (await op(B, { op: 'buyNow', key: 'kit2', max: 100_000, from: 'player', id: 'l999' }))[1].error === 'the offer changed: look again');
  const [sb, jb] = await op(B, { op: 'buyNow', key: 'kit2', max: 100_000, from: 'player', id: kit2.offer?.id });
  check('buy now: the cheaper player listing wins; the buyer pays 50', sb === 200 && jb.bought.from === 'player' && jb.market.balance === 16_000 - 50 && jb.vault.kit.some((k: { tier: number }) => k.tier === 2), JSON.stringify(jb.bought ?? jb.error));
  const [, ma] = await get('/api/market?playerId=' + A);
  check('the seller gets 50 minus the 10% fee', ma.listings.length === 0, `balance ${ma.balance}`);
  const [sbs] = await op(A, { op: 'buyNow', key: 'kit2', max: 100_000, from: 'bot' });
  check('with no listing, buy now comes from the bots', sbs === 200);
}
} else {
// Equipment mode: Kit is not traded; Tower equipment T2+ is, between players only
{
  // the store's Kit turns into equipment when the bag opens (src/shared/gear.ts openGear): 2 Kit T2 → 4 pieces
  // (the grant adds Kit after the bag opened, so the next read of the store turns it into equipment)
  const [, va] = await get('/api/vault?playerId=' + A);
  check('equipment on: the granted Kit became equipment (no Kit left to sell)', va.kit.length === 0 && va.gear.items.length === 4, JSON.stringify({ kit: va.kit.length, gear: va.gear.items.length }));
  check('equipment on: Kit cannot be bought', (await op(B, { op: 'buyNow', key: 'kit2', max: 100_000, from: 'bot' }))[0] >= 400);
  check('a bad op / item / price is refused', (await op(A, { op: 'steal' }))[0] === 400 && (await op(A, { op: 'list', item: sealIce, price: 0 }))[0] === 400 && (await op(A, { op: 'list', item: sealIce, price: 1.5 }))[0] === 400);
  const [, gg] = await post('/api/admin/vault/grant', { playerId: A, grants: [{ kind: 'gear', slot: 'weapon', tier: 1 }, { kind: 'gear', slot: 'weapon', tier: 2 }] }, true);
  const before = new Set((va.gear.items as { id: string }[]).map((g) => g.id));
  const fresh = ((gg.vault?.gear?.items ?? []) as { id: string; tier: number }[]).filter((g) => !before.has(g.id));
  check('grant: two equipment drops (T1 and T2)', fresh.length === 2, JSON.stringify(gg.error ?? fresh));
  const t1 = fresh.find((g) => g.tier === 1)!.id;
  const t2id = fresh.find((g) => g.tier === 2)!.id;
  const [, mg] = await get('/api/market?playerId=' + A);
  const mine = mg.mine.gear as { id: string; key: string; tier: number }[];
  const t2 = mine.find((g) => g.id === t2id)!;
  check('what I can sell: the new T2 piece, not the T1', !!t2 && /^gear:weapon:2:/.test(t2.key) && !mine.some((g) => g.id === t1), JSON.stringify(mine.map((g) => g.id)));
  check('a T1 piece cannot be listed', (await op(A, { op: 'list', item: t1, price: 50 }))[0] >= 400);
  const [s3, j3] = await op(A, { op: 'sellNow', item: t2.id });
  check('equipment has no bot price: sell now is refused', s3 >= 400 && /no bot buys this/.test(j3.error), JSON.stringify(j3.error));
  const [s4, j4] = await op(A, { op: 'list', item: t2.id, price: 50 });
  check('list: the piece leaves the bag into escrow', s4 === 200 && !j4.vault.gear.items.some((g: { id: string }) => g.id === t2.id) && j4.market.listings.length === 1, JSON.stringify(j4.error ?? ''));
  const [, mb] = await get('/api/market?playerId=' + B);
  const prod = mb.products.find((p: { key: string }) => p.key === t2.key);
  check('the listing shows as a player offer at 50', prod?.offer?.from === 'player' && prod.offer.price === 50 && prod.listed === 1, JSON.stringify(prod?.offer));
  check('a stale listing id is refused', (await op(B, { op: 'buyNow', key: t2.key, max: 100_000, from: 'player', id: 'l999' }))[1].error === 'the offer changed: look again');
  const [sb, jb] = await op(B, { op: 'buyNow', key: t2.key, max: 100_000, from: 'player', id: prod?.offer?.id });
  check('buy now: the buyer pays 50 and gets the piece, unbound', sb === 200 && jb.bought.from === 'player' && jb.market.balance === 16_000 - 50 && jb.vault.gear?.items?.some((g: { tier: number; slot: string }) => g.tier === 2 && g.slot === 'weapon'), JSON.stringify(jb.error ?? jb.bought));
  const [, ma] = await get('/api/market?playerId=' + A);
  check('the listing is gone after the sale', ma.listings.length === 0);
  check('with no listing, equipment is not for sale (no bots)', (await op(A, { op: 'buyNow', key: t2.key, max: 100_000, from: 'bot' }))[1].error === 'nothing for sale');
}
}
// Cancel returns the item
{
  const [, j] = await op(A, { op: 'list', item: 'moonstone', price: 999 });
  check('list Moonstone', j.vault.moonstone.tradable === 0);
  const id = j.market.listings[0].id;
  check('only the seller can cancel', (await op(B, { op: 'cancel', id }))[0] === 409);
  const [s, jc] = await op(A, { op: 'cancel', id });
  check('cancel: the Moonstone comes back', s === 200 && jc.vault.moonstone.tradable === 1 && jc.market.listings.length === 0);
}
// Bot side and limits
{
  const [s, j] = await op(B, { op: 'buyNow', key: 'moonstone', max: 100_000, from: 'bot' });
  check('buy now: Moonstone from the bots (tradable)', s === 200 && j.bought.from === 'bot' && j.vault.moonstone.tradable === 1);
  const [s2, j2] = await op(B, { op: 'buyNow', key: 'seal:ice:9', max: 100_000, from: 'bot' });
  check('buy now: a C9 Seal from the bots, unbound, no line rank', s2 === 200 && j2.vault.seals[0]?.roll === 9 && j2.vault.seals[0]?.bound === false && j2.vault.lineRank.ice === 0, JSON.stringify(j2.error ?? j2.vault?.lineRank?.ice));
  const C = 'mkt-c-' + Date.now();
  await post('/api/admin/vault/grant', { playerId: C, grants: [{ kind: 'balance', cents: -1000 }] }, true);
  check('no money → refused', (await op(C, { op: 'buyNow', key: 'moonstone', max: 100_000, from: 'bot' }))[1].error === 'not enough balance');
  const [s3, j3] = await op('mkt-poor-' + Date.now(), { op: 'buyNow', key: 'moonstone', max: 100_000, from: 'bot' });
  check('no store yet → refused', s3 === 409 && /nothing stored/.test(j3.error));
  check('Bright Seals have no bot price', (await op(B, { op: 'buyNow', key: 'bright:ice', max: 100_000, from: 'bot' }))[1].error === 'nothing for sale');
  const [s4] = await op(A, { op: 'list', item: sealIce, price: 1 });
  const [s5, j5] = await op(A, { op: 'buyNow', key: 'seal:ice:8', max: 100_000, from: 'bot' });
  check('my own cheap listing is skipped: buy now comes from the bots', s4 === 200 && s5 === 200 && j5.bought.from === 'bot' && j5.market.listings.length === 1);
}

if (fails) {
  console.error(`${fails} market API check(s) failed`);
  process.exit(1);
}
console.log('all market API checks passed');
