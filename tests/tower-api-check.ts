import { climb as climbAgain } from '../src/sim/tower';
// Tower API checks (src/server/routes/tower.ts), against a fresh server with an admin token:
//   ADMIN_TOKEN=t DATA_DIR=<fresh dir> PORT=18xxx npm start   then   ADMIN_TOKEN=t BASE=http://localhost:18xxx npm run tower-api
// With TOWER_GEAR=on (the playtest server) the Kit checks become equipment checks: the granted Kit turns into
// equipment, a worn piece loses 1 climb on a counted climb, and Kit cannot be crafted. Run it once in each mode.
const BASE = process.env.BASE ?? 'http://localhost:8787';
/** the server's mode, read from the first store grant: Tower equipment (TOWER_GEAR=on) or Kit */
let GEAR = false;
let piece = '';
let pieceLeft = 0;
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error('tower-api needs ADMIN_TOKEN (the same one the server has)');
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
const P = 'tower-' + Date.now();
const TEAM = ['knight', 'pyro', 'assassin'];
const climb = (b: Record<string, unknown> = {}) => post('/api/tower/climb', { playerId: P, heroes: TEAM, ...b });

{
  const [s, j] = await get('/api/tower?playerId=' + P);
  check('GET: 20 floors, 1 counted climb and 30 practice, no Ruler', s === 200 && j.floors.length === 20 && !('ruler' in j) && j.left.counted === 1 && j.left.practice === 30, JSON.stringify(j.left));
  check('GET: monsters on every floor, bosses on F5 / F10 / F15 / F20, F11+ have a modifier', j.floors.every((f: { monster: string }) => typeof f.monster === 'string') && j.floors[4].kind === 'mini' && j.floors[9].kind === 'grand' && j.floors[14].kind === 'mini' && j.floors[19].kind === 'grand' && j.floors.slice(10).every((f: { mods: string[] }) => f.mods.length >= 1));
  const [, j2] = await get('/api/tower?playerId=someone-else');
  check('GET: everyone sees the same floors today', JSON.stringify(j2.floors) === JSON.stringify(j.floors));
  check('GET creates nothing', (await climb())[0] === 409);
}
// a tester's Hero Book from the admin grant, plus a Seal, a Kit and supplies
{
  const [s, j] = await post('/api/admin/vault/grant', {
    playerId: P,
    grants: [
      ...TEAM.map((hero, i) => ({ kind: 'save', hero, seed: 10 + i })),
      { kind: 'seal', line: 'shield', grade: 'C', roll: 7, timing: 'early' },
      { kind: 'kit', tier: 2 },
      { kind: 'supply', id: 'ration', n: 2 },
      { kind: 'supply', id: 'spareHeart', n: 1 },
    ],
  }, true);
  check('admin grant: 3 Saves, a Seal, a Kit and supplies', s === 200, JSON.stringify(j.error ?? ''));
  const seal = j.vault?.seals?.[0]?.id;
  GEAR = !!j.vault?.gear;
  console.log(GEAR ? '(equipment mode: TOWER_GEAR=on)' : '(Kit mode)');
  if (GEAR) {
    // the grant adds the Kit after the bag opened: the next read of the store turns it into a weapon and an armour
    const [, v0] = await get('/api/vault?playerId=' + P);
    piece = v0.gear?.items?.find((g: { slot: string }) => g.slot === 'weapon')?.id;
    check('equipment on: the granted Kit became equipment', v0.kit.length === 0 && !!piece, JSON.stringify({ kit: v0.kit.length, gear: v0.gear?.items?.length }));
    const [se, je] = await post('/api/vault', { playerId: P, ops: [{ op: 'equip', id: seal, hero: 'knight' }, { op: 'gearEquip', id: piece, hero: 'pyro' }] });
    pieceLeft = je.gear?.items?.find((g: { id: string }) => g.id === piece)?.left;
    check('equip the Seal on the Knight and a weapon on the Pyro', se === 200 && typeof pieceLeft === 'number', JSON.stringify(je.error ?? pieceLeft));
  } else {
    const kit = j.vault?.kit?.[0]?.id;
    const [se] = await post('/api/vault', { playerId: P, ops: [{ op: 'equip', id: seal, hero: 'knight' }, { op: 'equip', id: kit, hero: 'pyro' }] });
    check('equip the Seal on the Knight and the Kit on the Pyro', se === 200);
  }
  check('a Save grant needs the token', (await post('/api/admin/vault/grant', { playerId: P, grants: [{ kind: 'save', hero: 'witch' }] }))[0] !== 200);
}
// bad teams
check('3 different heroes', (await climb({ heroes: ['knight', 'knight', 'pyro'] }))[0] === 400);
check('only owned heroes', (await climb({ heroes: ['knight', 'pyro', 'witch'] }))[1].error?.includes('own') === true);
check('at most 2 of each supply', (await climb({ supplies: { ration: 3 } }))[0] === 400);
check('not more supplies than you have', (await climb({ supplies: { spareHeart: 2 } }))[1].error === 'not enough supplies');
check('a bad supply rule', (await climb({ supplyRule: 'always' }))[0] === 400);
// practice
{
  const [s, j] = await climb({ supplies: { ration: 2, spareHeart: 1 } });
  check('practice: a climb log, no rewards, nothing used', s === 200 && j.counted === false && j.climb.floors.length >= 1 && j.rewards.ore === 0 && j.rewards.moonstone === 0 && j.supplies.ration === 2 && j.left.practice === 29 && j.left.counted === 1, JSON.stringify({ s, left: j.left, err: j.error }));
  const f = j.climb.floors[0];
  check('practice: the log has tokens and a replayable fight', Array.isArray(f.tokens) && typeof f.fight?.seed === 'number' && f.fight.heroes.length === 3);
  const again = climbAgain(j.team, j.floorsFull, j.seed, { band: 'full' });
  check('the team, floors and seed sent back replay the climb exactly (replay and what-if)', JSON.stringify(again) === JSON.stringify(j.climb), `F${again.reached} vs F${j.climb.reached}`);
}
// counted
{
  const [s, j] = await climb({ counted: true, supplies: { ration: 2, spareHeart: 1 } });
  check('counted: runs, fills the 3 columns, uses the bank', s === 200 && j.counted && j.left.counted === 0 && j.columns.full > 0 && j.columns.pure >= 0 && j.columns.fair >= 0, JSON.stringify({ s, columns: j.columns, err: j.error }));
  const reached = j.climb.reached;
  check('counted: supplies the climb used are gone', j.supplies.ration === 2 - j.climb.used.ration && j.supplies.spareHeart === 1 - j.climb.used.spareHeart);
  check('counted: first clears at F5 / F10 / F15 / F20', JSON.stringify(j.rewards.firstClear) === JSON.stringify([5, 10, 15, 20].filter((n) => reached >= n)), `F${reached}`);
  {
    // each cleared floor's rewards (the scene's loot and the floor panel): they add up to the climb's rewards
    type FL = { n: number; ore: number; stardust: number; eggs: string[]; missed: number; gear: number; shards: number; moonstone: number; first: boolean };
    const fl: FL[] = j.rewards.floors ?? [];
    const sum = (f: (e: FL) => number) => fl.reduce((a, e) => a + f(e), 0);
    check('counted: rewards per cleared floor add up (ore, eggs, lost eggs, gear, light, Moonstone, first clears)',
      fl.length === reached && fl.every((e, i) => e.n === i + 1) && sum((e) => e.ore) === j.rewards.ore && sum((e) => e.eggs.length) === j.rewards.eggs.length && sum((e) => e.missed) === j.rewards.eggsMissed && sum((e) => e.gear) === (j.rewards.gear?.length ?? 0) && sum((e) => e.shards) === (j.rewards.light?.shards ?? 0) && sum((e) => e.moonstone) === j.rewards.moonstone && sum((e) => +e.first) === j.rewards.firstClear.length && sum((e) => e.stardust) === 0,
      JSON.stringify({ floors: fl.length, reached, ore: [sum((e) => e.ore), j.rewards.ore], eggs: [sum((e) => e.eggs.length), j.rewards.eggs?.length], light: j.rewards.light }));
  }
  const [, v] = await get('/api/vault?playerId=' + P);
  if (GEAR) {
    const left = v.gear?.items?.find((g: { id: string }) => g.id === piece)?.left;
    check('counted: the Seal wore 1 use and the worn weapon 1 climb', v.seals[0].uses === 44 && left === pieceLeft - 1, `${v.seals[0]?.uses} ${pieceLeft} → ${left}`);
  } else check('counted: the Seal wore 1 use and the Kit 2', v.seals[0].uses === 44 && v.kit[0].uses === 18, `${v.seals[0]?.uses} ${v.kit[0]?.uses}`);
  check('counted: no second counted climb today', (await climb({ counted: true }))[1].error === 'no counted climb left today');
  const [, g] = await get('/api/tower?playerId=' + P);
  check('the board shows me in all three columns', g.board.mine?.climbs === 1 && g.board.fair.some((r: { me: boolean }) => r.me) && g.board.full.some((r: { me: boolean }) => r.me), JSON.stringify(g.board.mine));
}

// the onboarding taster: 1 floor, free, once; a hero with no Save borrows a bot build
{
  const [, g] = await get('/api/tower?playerId=' + P);
  check('taster: offered once', g.left.taster === true);
  const [s1, j1] = await post('/api/tower/climb', { playerId: P, heroes: ['knight', 'pyro', 'duelist'], taster: true });
  check('taster: a hero with no Save (duelist) borrows a build; only F1; nothing used', s1 === 200 && j1.taster === true && j1.climb.floors.length === 1 && j1.left.taster === false && j1.rewards.ore === 0, JSON.stringify(j1.error ?? j1.left));
  check('taster: only once', (await post('/api/tower/climb', { playerId: P, heroes: TEAM, taster: true }))[1].error === 'the taster was used');
}
// town crafting (needs FARM_TIME_SCALE=3600 on the server: one game hour a second)
{
  check('craft: no town → 409', (await post('/api/tower/craft', { playerId: P, item: 'ration' }))[1].error === 'no town yet');
  // a new town starts in ruins (half output): the town gift repairs the shrine, so its first shift makes a whole crystal
  const [s0] = await post('/api/farm', { playerId: P, ops: [{ op: 'upgrade', b: 'shrine' }, { op: 'send', b: 'lumber', hero: 'duelist' }, { op: 'send', b: 'mine', hero: 'assassin' }, { op: 'send', b: 'shrine', hero: 'knight' }] });
  check('craft: a town with two workers', s0 === 200);
  await new Promise((r) => setTimeout(r, 16_000));
  const [s1, f] = await post('/api/farm', { playerId: P, ops: [{ op: 'collect' }] });
  check('craft: collected wood and ore', s1 === 200 && f.res.wood >= 65 && f.res.ore >= 40, JSON.stringify(f.res));
  check('craft: a bad item → 400', (await post('/api/tower/craft', { playerId: P, item: 'kit3' }))[0] === 400);
  if (GEAR) {
    check('craft: equipment on, Kit cannot be made', (await post('/api/tower/craft', { playerId: P, item: 'kit1' }))[0] === 400);
    const [s2, k] = await post('/api/tower/craft', { playerId: P, item: 'ration' });
    check('craft: a Ration is paid from the town and lands in the store', s2 === 200 && (k.res.wood < f.res.wood || k.res.ore < f.res.ore || k.res.crystal < f.res.crystal) && k.left.crafts === 3, JSON.stringify(k.error ?? k.left));
  } else {
    const [s2, k] = await post('/api/tower/craft', { playerId: P, item: 'kit1' });
    check('craft: Kit T1 costs 40 ore + 20 wood and lands in the store', s2 === 200 && k.res.ore === f.res.ore - 40 && k.res.wood === f.res.wood - 20 && k.vault.kit.some((x: { tier: number }) => x.tier === 1) && k.left.crafts === 3, JSON.stringify(k.error ?? k.left));
  }
  for (let i = 0; i < 3; i++) await post('/api/tower/craft', { playerId: P, item: 'ration' });
  const [s3, j3] = await post('/api/tower/craft', { playerId: P, item: 'ration' });
  check('craft: 4 a day', s3 === 409 && j3.error === 'no crafts left today');
  const [, v] = await get('/api/vault?playerId=' + P);
  check('craft: 3 Rations added', v.supplies.ration >= 3, JSON.stringify(v.supplies));
}

// Crack (needs the town's crystal from the shrine above, and Moonstone)
{
  const [gs, g] = await post('/api/admin/vault/grant', { playerId: P, grants: [{ kind: 'seal', line: 'ice', grade: 'C', roll: 3, timing: 'late' }, { kind: 'moonstone', n: 3, source: 'firstClear' }] }, true);
  const seal = g.vault?.seals?.find((x: { line: string; roll: number }) => x.line === 'ice' && x.roll === 3);
  check('crack: a C3 Seal and 3 Moonstone granted', gs === 200 && !!seal);
  const [b2, j2] = await post('/api/vault', { playerId: P, ops: [{ op: 'crack', id: seal.id, rid: 'test-rid-0001' }, { op: 'crack', id: seal.id, rid: 'test-rid-0002' }] });
  check('crack: two in one request are refused (no re-roll by rollback)', b2 === 409 && j2.error === 'a crack goes alone');
  const before = g.vault.moonstone.bound + g.vault.moonstone.tradable;
  check('crack: needs a request id', (await post('/api/vault', { playerId: P, ops: [{ op: 'crack', id: seal.id }] }))[0] === 400);
  const [s1, j1] = await post('/api/vault', { playerId: P, ops: [{ op: 'crack', id: seal.id, rid: 'test-rid-0003' }] });
  const after = j1.moonstone ? j1.moonstone.bound + j1.moonstone.tradable : -1;
  const c = j1.cracks?.[0];
  check('crack: one step pays 1 Moonstone and reports the roll', s1 === 200 && !!c && after === before - 1 && c.from === 3 && (c.ok ? c.to === 4 : c.to === 3), JSON.stringify(j1.error ?? c));
  const [s2, j2r] = await post('/api/vault', { playerId: P, ops: [{ op: 'crack', id: seal.id, rid: 'test-rid-0003' }] });
  const again = j2r.moonstone ? j2r.moonstone.bound + j2r.moonstone.tradable : -1;
  check('crack: a retried request gets the same answer and pays nothing more', s2 === 200 && JSON.stringify(j2r.cracks?.[0]) === JSON.stringify(c) && again === after);
}

// Overtime: a worker who wears a Seal adds its morning hours at the day's first collect, once a day
{
  const O = 'ot-' + Date.now();
  const [, g] = await post('/api/admin/vault/grant', { playerId: O, grants: [{ kind: 'seal', line: 'hit', grade: 'C', roll: 7, timing: 'early' }] }, true);
  await post('/api/vault', { playerId: O, ops: [{ op: 'equip', id: g.vault.seals[0].id, hero: 'assassin' }] });
  const [, f0] = await post('/api/farm', { playerId: O, ops: [{ op: 'send', b: 'lumber', hero: 'assassin' }] });
  check('Overtime: the worker shows its +1.2 h', f0.overtime?.[0]?.hours === 1.2 && f0.overtime[0].b === 'lumber' && f0.overtimeReady === true, JSON.stringify(f0.overtime));
  await new Promise((r) => setTimeout(r, 2_000));
  const [, f1] = await post('/api/farm', { playerId: O, ops: [{ op: 'collect' }] });
  check('Overtime: the first collect of the day adds 1.2 h of wood (7)', f1.overtimeGot?.wood === 7 && f1.overtimeReady === false, JSON.stringify(f1.overtimeGot));
  const [, f2] = await post('/api/farm', { playerId: O, ops: [{ op: 'collect' }] });
  check('Overtime: only once a day', !f2.overtimeGot);
  const O2 = 'ot2-' + Date.now();
  const [, g2] = await post('/api/admin/vault/grant', { playerId: O2, grants: [{ kind: 'seal', line: 'hit', grade: 'C', roll: 7, timing: 'early' }] }, true);
  await post('/api/vault', { playerId: O2, ops: [{ op: 'equip', id: g2.vault.seals[0].id, hero: 'assassin' }] });
  const [, f3] = await post('/api/farm', { playerId: O2, ops: [{ op: 'send', b: 'lumber', hero: 'assassin' }, { op: 'collect' }] });
  check('Overtime: a hero sent in the same request earns no bonus', !f3.overtimeGot);
}

// telemetry: the admin v5.1 numbers see what this test did
{
  const r = await fetch(BASE + '/api/admin/v51?days=2', { headers: { authorization: 'Bearer ' + TOKEN } });
  const j = await r.json();
  check('telemetry: climbs, crafts, Cracks and the stock show in /api/admin/v51', r.status === 200 && j.tower.climbs >= 2 && j.tower.counted >= 1 && j.crafts.ration >= 3 && (GEAR || j.crafts.kit1 >= 1) && j.cracks.steps >= 1 && j.seals.equips >= 1 && typeof j.stockNow?.moonstoneBound === 'number', JSON.stringify({ t: j.tower, c: j.crafts, k: j.cracks }));
  check('telemetry: needs the admin token', (await fetch(BASE + '/api/admin/v51')).status === 401);
}

if (fails) {
  console.error(`${fails} tower API check(s) failed`);
  process.exit(1);
}
console.log('all tower API checks passed');
