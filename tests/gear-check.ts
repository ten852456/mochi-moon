// Tower equipment in the account store (src/shared/gear.ts, docs/design/TOWER_GEAR.md). Part of npm test.
import * as G from '../src/shared/gear';
import * as V from '../src/shared/vault';
import { SPECIAL_ODDS, SPECIAL_STEPS, specialsOf, type GearSlot, type GearTier } from '../src/sim/towerGear';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const T0 = Date.parse('2026-12-01T08:00:00+07:00');
const W = V.weekOf(T0);
const OWNED = ['knight', 'pyro', 'witch'];
const open = () => {
  const v = V.newVault(T0);
  G.openGear(v, T0);
  return v;
};
const RICH = { ore: 1e9, wood: 1e9 };
const no = () => 0.999;
const yes = () => 0;
const give = (v: V.Vault, slot: GearSlot, tier: GearTier, dice: [number, number] = [0, 0]) => (G.dropGear(v, slot, tier, dice, T0) as { item: G.GearItem }).item;
const op = (v: V.Vault, o: G.GearOp, dice = no, ore = RICH.ore, week = W, wood = RICH.wood) => G.applyGearOp(v, o, OWNED, { ore, wood }, dice, T0, week);

// the switch: nothing exists until the server opens it
{
  const v = V.newVault(T0);
  check('a store has no equipment until the server opens it', v.gear === undefined && !('gear' in V.vaultView(v, T0)) && op(v, { op: 'gearOff', id: 'g1' }) === 'no equipment yet' && G.dropGear(v, 'weapon', 1, [0, 0], T0) === 'no equipment yet');
}
// drops
{
  const v = open();
  const w = give(v, 'weapon', 2, [0.99, 0.99]);
  check('a drop: full, special of its slot, best step on the best roll', w.left === G.GEAR_RUNS && specialsOf('weapon').includes(w.special!.id as never) && w.special!.step === SPECIAL_STEPS - 1);
  check('T1 is bound; a T2 drop can be traded while never worn', give(v, 'armour', 1).bound && !G.gearTradable(give(v, 'armour', 1)) && G.gearTradable(w));
  const c = give(v, 'charm', 1);
  check('a charm has a kind and no special', !!c.charm && !c.special);
  check('bad drops are refused', G.dropGear(v, 'ring' as never, 1, [0, 0], T0) === 'bad gear' && G.dropGear(v, 'weapon', 4 as never, [0, 0], T0) === 'bad gear');
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) n[G.rollStep((i + 0.5) / 10000)]++;
  check('special steps follow the shown odds exactly', n.every((x, i) => x === SPECIAL_ODDS[i] * 100), n.join('/'));
  const full = open();
  for (let i = 0; i < G.GEAR_BAG; i++) give(full, 'weapon', 1);
  const over = G.dropGear(full, 'armour', 3, [0, 0], T0);
  check('a full bag turns the drop into parts of its slot (T3 = 9)', typeof over !== 'string' && 'parts' in over && over.parts === 9 && full.gear!.parts.armour === 9 && G.bagCount(full.gear!) === G.GEAR_BAG);
}
// what climbs drop
{
  const v = open();
  check('no boss cleared: nothing drops', G.climbDrops(v, 2, yes, T0).length === 0 && v.gear!.choices.length === 0);
  const first = G.climbDrops(v, 3, no, T0);
  check('the first F3 clear gives one T1 to pick, once per account', first.length === 1 && 'choice' in first[0] && first[0].tier === 1 && G.climbDrops(v, 4, no, T0).length === 0);
  const c = v.gear!.choices[0];
  check('the choice is not shown with its dice, and needs a real slot', !JSON.stringify(G.gearView(v, W)!.choices).includes('dice') && op(v, { op: 'gearChoose', id: c.id, slot: 'ring' as never }) === 'bad op' && v.gear!.choices.length === 1);
  check('pick the slot: one T1 armour, only once', JSON.stringify(op(v, { op: 'gearChoose', id: c.id, slot: 'armour' })) === '{"ore":0}' && v.gear!.items.length === 1 && v.gear!.items[0].slot === 'armour' && v.gear!.items[0].tier === 1 && op(v, { op: 'gearChoose', id: c.id, slot: 'weapon' }) === 'no such item');
  const all = G.climbDrops(v, 20, yes, T0);
  check('a full clear with every roll hitting: F5 weapon, F10 armour, F15 charm, F20 a choice', all.map((d) => d.floor + ('item' in d ? d.item.slot + d.item.tier : 'choice' in d ? 'choice' + d.tier : 'parts')).join(' ') === '5weapon2 10armour2 15charm3 20choice3');
}
{
  // guarantee: every roll fails, each floor counts its own clears
  const v = open();
  v.gear!.gift = true;
  const got: string[] = [];
  for (let i = 1; i <= 20; i++) for (const d of G.climbDrops(v, 20, no, T0)) got.push(`${i}:${d.floor}:${'item' in d ? d.item.tier : 'choice' in d ? d.tier : 'parts'}`);
  const at = (f: number) => got.filter((x) => x.split(':')[1] === String(f)).map((x) => x.split(':')[0] + 't' + x.split(':')[2]).join(' ');
  check('F5 / F10 / F15 are certain on the 10th and 20th clear, F20 on every 3rd', at(5) === '10t1 20t1' && at(10) === '10t2 20t2' && at(15) === '10t2 20t2' && at(20) === '3t3 6t3 9t3 12t3 15t3 18t3', `${at(5)} | ${at(20)}`);
  check('a climb to F10 counts F5 and F10 only', (() => { const x = open(); G.climbDrops(x, 10, no, T0); return x.gear!.clears[5] === 1 && x.gear!.clears[10] === 1 && !x.gear!.clears[15] && !x.gear!.clears[20]; })());
}
{
  let seed = 12345;
  const d = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
  const v = open();
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    v.gear!.clears = {};
    v.gear!.items = [];
    n += G.climbDrops(v, 5, d, T0).filter((x) => x.floor === 5).length;
  }
  check('a boss drops about half the time', n > 1880 && n < 2120, `${n} of 4000`);
}
// wear, equip, synthesise back
{
  const v = open();
  const a = give(v, 'weapon', 2);
  const b = give(v, 'weapon', 2);
  check('equip needs an owned hero and an existing piece', op(v, { op: 'gearEquip', id: a.id, hero: 'sage' }) === 'hero not owned' && op(v, { op: 'gearEquip', id: 'nope', hero: 'knight' }) === 'no such item');
  check('equip: free, worn, bound', JSON.stringify(op(v, { op: 'gearEquip', id: a.id, hero: 'knight' })) === '{"ore":0}' && a.on === 'knight' && a.bound);
  op(v, { op: 'gearEquip', id: b.id, hero: 'knight' });
  check('a second weapon swaps the first back to the bag', b.on === 'knight' && a.on === undefined);
  const before = JSON.stringify({ ...b, on: undefined });
  check('synthesise back is free and changes nothing but the hero', JSON.stringify(op(v, { op: 'gearOff', id: b.id })) === '{"ore":0}' && JSON.stringify({ ...b, on: undefined }) === before && b.on === undefined && b.bound);
  op(v, { op: 'gearEquip', id: b.id, hero: 'knight' });
  op(v, { op: 'gearEquip', id: give(v, 'armour', 1).id, hero: 'knight' });
  check('the engine gets what the hero wears', G.gearSetOf(v, 'knight').weapon?.tier === 2 && G.gearSetOf(v, 'knight').armour?.tier === 1 && !G.gearSetOf(v, 'knight').charm && JSON.stringify(G.gearSetOf(v, 'pyro')) === '{}');
  let broke: string[] = [];
  for (let i = 0; i < G.GEAR_RUNS; i++) broke = G.wearGear(v, ['knight'], T0);
  check('after 10 climbs it breaks: still worn, gives nothing', broke.length === 2 && b.left === 0 && b.on === 'knight' && JSON.stringify(G.gearSetOf(v, 'knight')) === '{}' && G.wearGear(v, ['knight'], T0).length === 0 && b.left === 0);
  check('repair needs the ore of its tier', op(v, { op: 'gearRepair', id: b.id }, no, 39) === 'not enough ore' && (op(v, { op: 'gearRepair', id: b.id }, no, 40) as G.GearOpOut).ore === 40 && b.left === 10 && op(v, { op: 'gearRepair', id: b.id }) === 'not worn out');
  check('the piece works again after a repair', G.gearSetOf(v, 'knight').weapon?.tier === 2);
}
{
  const v = open();
  const x = give(v, 'weapon', 1);
  const y = give(v, 'weapon', 1);
  op(v, { op: 'gearEquip', id: x.id, hero: 'knight' });
  op(v, { op: 'gearEquip', id: y.id, hero: 'pyro' });
  for (let i = 0; i < G.GEAR_BAG; i++) give(v, 'armour', 1);
  check('a full bag blocks taking off and a move that sends a piece to it', op(v, { op: 'gearOff', id: x.id }) === 'bag full' && op(v, { op: 'gearEquip', id: x.id, hero: 'pyro' }) === 'bag full' && x.on === 'knight' && y.on === 'pyro');
}
// taking apart
{
  const v = open();
  const w = give(v, 'weapon', 3);
  op(v, { op: 'gearEquip', id: w.id, hero: 'knight' });
  check('a worn piece cannot be taken apart', op(v, { op: 'gearScrap', id: w.id }) === 'worn');
  op(v, { op: 'gearOff', id: w.id });
  op(v, { op: 'gearScrap', id: w.id });
  op(v, { op: 'gearScrap', id: give(v, 'weapon', 2).id });
  op(v, { op: 'gearScrap', id: give(v, 'weapon', 1).id });
  check('parts: T3 9, T2 3, T1 1, same slot only', v.gear!.parts.weapon === 13 && v.gear!.parts.armour === 0 && v.gear!.items.length === 0);
  // parts have no cap: a drop into a full bag never loses any (Codex review)
  const many = open();
  many.gear!.parts.armour = 998;
  for (let i = 0; i < G.GEAR_BAG; i++) give(many, 'weapon', 1);
  const late = G.dropGear(many, 'armour', 3, [0, 0], T0);
  check('a drop into a full bag credits every part it reports', typeof late !== 'string' && 'parts' in late && many.gear!.parts.armour === 998 + late.parts && late.parts === 9);
}
// upgrade
{
  const v = open();
  const w = give(v, 'weapon', 1, [0, 0.5]);
  check('an upgrade needs a part of its slot and ore', op(v, { op: 'gearUp', id: w.id }) === 'not enough parts' && ((v.gear!.parts.weapon = 50), op(v, { op: 'gearUp', id: w.id }, no, 9)) === 'not enough ore' && v.gear!.parts.weapon === 50);
  const fails4 = [1, 2, 3, 4].map(() => (op(v, { op: 'gearUp', id: w.id }) as G.GearOpOut).res as { ok: boolean; tries: number });
  check('4 failed tries: the piece stays, parts burn, the counter climbs', fails4.every((r) => !r.ok) && fails4[3].tries === 4 && w.tier === 1 && v.gear!.parts.weapon === 46 && v.gear!.items.includes(w));
  const step = w.special!.step;
  const fifth = op(v, { op: 'gearUp', id: w.id }) as G.GearOpOut;
  check('the 5th is certain, costs 10 ore, keeps the special step, binds and resets the counter', fifth.ore === 10 && w.tier === 2 && w.special!.step === step && w.bound && v.gear!.tries.weapon[0] === 0);
  let n = 0;
  while ((w.tier as number) < 3 && n < 25) { op(v, { op: 'gearUp', id: w.id }); n++; }
  check('T2 → T3 with every roll failing: certain on the 20th', n === 20 && (w.tier as number) === 3 && v.gear!.t3 === 1);
  check('T3 is the top', op(v, { op: 'gearUp', id: w.id }) === 'top tier');
  check('counters are per slot type', v.gear!.tries.armour[0] === 0 && v.gear!.tries.weapon[1] === 0);
}
{
  const v = open();
  v.gear!.parts.weapon = 20;
  for (let i = 0; i < 3; i++) op(v, { op: 'gearUp', id: give(v, 'weapon', 2).id }, yes);
  const last = give(v, 'weapon', 2);
  check('3 T3 upgrades a week, then the limit', v.gear!.t3 === 3 && op(v, { op: 'gearUp', id: last.id }, yes) === 'weekly T3 limit' && v.gear!.parts.weapon === 17 && G.gearView(v, W)!.t3Left === 0);
  check('a new week counts again', (op(v, { op: 'gearUp', id: last.id }, yes, RICH.ore, W + 1) as G.GearOpOut).res !== undefined && last.tier === 3);
  check('T1 → T2 has no weekly limit', (op(v, { op: 'gearUp', id: give(v, 'weapon', 1).id }, yes, RICH.ore, W + 1) as G.GearOpOut).res !== undefined);
}
// reroll
{
  const v = open();
  const w = give(v, 'weapon', 2, [0, 0]);
  const charm = give(v, 'charm', 2);
  check('a charm has no special to reroll', op(v, { op: 'gearRoll', id: charm.id }) === 'no special');
  const r = op(v, { op: 'gearRoll', id: w.id, keep: true }, () => 0.5) as G.GearOpOut;
  check('a reroll costs 10 ore at T2 and waits for a choice', r.ore === 10 && w.next?.id === 'boss' && w.special!.step === 0 && op(v, { op: 'gearRoll', id: w.id }) === 'pick a special first' && op(v, { op: 'gearUp', id: w.id }) === 'pick a special first');
  op(v, { op: 'gearPick', id: w.id, take: false });
  check('keep the old one', !w.next && w.special!.step === 0 && op(v, { op: 'gearPick', id: w.id, take: true }) === 'nothing to pick');
  for (let i = 1; i < G.REROLL_SURE; i++) {
    op(v, { op: 'gearRoll', id: w.id, keep: true }, yes);
    if (i < G.REROLL_SURE - 1) op(v, { op: 'gearPick', id: w.id, take: false });
  }
  check('the 30th reroll is the best step, and the count restarts', w.next?.step === SPECIAL_STEPS - 1 && w.rolls === 0);
  op(v, { op: 'gearPick', id: w.id, take: true });
  check('take the new one', w.special?.step === SPECIAL_STEPS - 1 && !w.next);
}
// the guiding lantern
{
  const v = open();
  const L = () => v.gear!.light;
  const stop = (foe: number, foeMax = 100) => ({ foe, foeMax });
  check('no lantern: the engine gets none', G.lightOf(v) === undefined);
  check('shards: floors cleared in the zone that stopped you', JSON.stringify(G.lightAfterClimb(v, { reached: 8 }, T0)) === '{"zone":1,"shards":3}' && L().shards.join() === '0,3,0,0');
  check('…plus up to 2 by damage to the monster that stopped you', G.lightAfterClimb(v, { reached: 5, stop: stop(40) }, T0)!.shards === 1 && G.lightAfterClimb(v, { reached: 5, stop: stop(1) }, T0)!.shards === 1 && G.lightAfterClimb(v, { reached: 5, stop: stop(0) }, T0)!.shards === 2);
  check('giving up at once gives nothing', G.lightAfterClimb(v, { reached: 10, stop: stop(100) }, T0)!.shards === 0 && G.lightAfterClimb(v, { reached: 10, stop: stop(51) }, T0)!.shards === 0);
  check('a full clear gives no shards', G.lightAfterClimb(v, { reached: 20 }, T0) === null);
  check('a run core: one a game day', G.lightCore(v, 7, 3, T0) && !G.lightCore(v, 7, 9, T0) && L().cores === 1 && G.lightCore(v, 8, 5, T0) && L().cores === 2);
  check('a run core: none for giving up before 3 fights (and the day stays open)', !G.lightCore(v, 9, 0, T0) && !G.lightCore(v, 9, G.CORE_FIGHTS - 1, T0) && L().cores === 2 && G.lightCore(v, 9, G.CORE_FIGHTS, T0) && L().cores === 3);
}
{
  const v = open();
  const L = v.gear!.light;
  const make = (zone: number, ore = RICH.ore, wood = RICH.wood) => op(v, { op: 'lightMake', zone }, no, ore, W, wood);
  check('a step needs shards of its own zone', make(0) === 'not enough light shards' && ((L.shards = [0, 9, 0, 0]), make(0)) === 'not enough light shards');
  L.shards = [9, 0, 0, 0];
  check('…a core', make(0) === 'no light core');
  L.cores = 3;
  check('…20 wood and 20 ore', make(0, 20, 19) === 'not enough wood' && make(0, 19, 20) === 'not enough ore' && L.shards[0] === 9 && L.cores === 3);
  const r = make(0, 20, 20);
  check('a step: 3 shards, 1 core, 20 wood, 20 ore', JSON.stringify(r) === '{"ore":20,"wood":20}' && L.shards[0] === 6 && L.cores === 2 && L.steps.join() === '1,0,0,0' && G.lightOf(v)!.join() === '1,0,0,0');
  check('bad zones are refused', make(4) === 'bad op' && make(-1) === 'bad op' && make(0.5) === 'bad op' && make('0' as never) === 'bad op');
  L.steps = [10, 0, 0, 0];
  check('the lantern stops at 10', make(0) === 'lantern full');
  L.steps = [3, 2, 0, 1];
  G.lightAfterClimb(v, { reached: 10 }, T0);
  check('beating a zone boss burns one step of that zone only', L.steps.join() === '2,1,0,1');
}
// the old Kits
{
  const v = V.newVault(T0);
  V.addKit(v, { tier: 1 }, T0);
  V.addKit(v, { tier: 2 }, T0);
  V.addKit(v, { tier: 3, line: 'hit' }, T0);
  v.kit[1].on = 'knight';
  v.kit[1].uses = 7;
  const again = structuredClone(v);
  G.openGear(v, T0);
  G.openGear(again, T0);
  const items = v.gear!.items;
  check('Kit T1 → T1 + T1, T2 → T2 + T2, T3 → weapon T3 + armour T2', items.map((g) => g.slot[0] + g.tier).sort().join(' ') === 'a1 a2 a2 w1 w2 w3');
  check('worn stays worn, the uses left become climbs left (7 of 20 → 4 of 10)', (() => { const on = items.filter((g) => g.on === 'knight'); const off = items.filter((g) => !g.on); return on.length === 2 && on.every((g) => g.tier === 2 && g.left === 4 && g.bound) && on[0].slot !== on[1].slot && off.length === 4 && off.every((g) => g.left === 10); })());
  check('no Kit is left, the old ones are kept on record, and it converts the same way again', v.kit.length === 0 && v.gear!.oldKit.length === 3 && JSON.stringify(v.gear) === JSON.stringify(again.gear));
  G.openGear(v, T0);
  {
    // 18 unworn Kits and a worn one: 15 fit the bag, the rest wait as Kits and convert once there is room (Codex review)
    const w = V.newVault(T0);
    for (let i = 0; i < 19; i++) V.addKit(w, { tier: 2 }, T0);
    w.kit[18].on = 'knight';
    G.openGear(w, T0);
    const worn = w.gear!.items.filter((g) => g.on === 'knight').length;
    check('Kits that do not fit the bag stay Kits (worn first, the bag is never overfull)', worn === 2 && G.bagCount(w.gear!) === G.GEAR_BAG && w.kit.length === 3 && w.gear!.oldKit.length === 16);
    for (const g of w.gear!.items.filter((x) => !x.on).slice(0, 6)) op(w, { op: 'gearScrap', id: g.id });
    G.openGear(w, T0);
    check('…and convert when there is room', w.kit.length === 0 && G.bagCount(w.gear!) === G.GEAR_BAG && w.gear!.oldKit.length === 19);
  }
  {
    const old = open();
    delete (old.gear as Partial<G.GearStore>).light;
    delete (old.gear as Partial<G.GearStore>).choices;
    G.openGear(old, T0);
    check('an earlier store without a lantern is filled in on open', old.gear!.light.steps.length === 4 && old.gear!.choices.length === 0);
  }
  check('opening twice changes nothing', v.gear!.items.length === 6);
  V.addKit(v, { tier: 2 }, T0);
  G.openGear(v, T0);
  check('a Kit that arrives later is converted too', v.kit.length === 0 && v.gear!.items.length === 8);
  const loaded = V.loadVault(JSON.parse(JSON.stringify(v)), T0);
  check('a saved store loads the same equipment', JSON.stringify(loaded.gear) === JSON.stringify(v.gear));
  check('a broken stored part never throws', G.loadGear({ items: [null, { id: 'g1', slot: 'ring', tier: 9 }], parts: null })!.items.length === 0 && G.loadGear(7) === undefined);
  check('the view shows the bag and the weekly limit', G.gearView(v, W)!.bag.max === G.GEAR_BAG && G.gearView(v, W)!.t3Left === G.T3_WEEK);
  check('a store saved before the lantern loads with an empty one', G.loadGear({ items: [] })!.light.steps.length === 4 && G.loadGear({ items: [] })!.light.cores === 0);
}

// the market (PR 7): T2+ never worn or upgraded, between players; the step and climbs left travel with the piece
{
  const v = open();
  const w2 = give(v, 'weapon', 2, [0, 0.99]);
  const w1 = give(v, 'weapon', 1);
  const c3 = give(v, 'charm', 3);
  check('market: a product key is slot, tier and the special (or charm)', G.keyOfGear(w2) === `gear:weapon:2:${w2.special!.id}` && G.keyOfGear(c3) === `gear:charm:3:${c3.charm}`);
  check('market: keys are checked (no T1, the special must fit the slot)', G.validGearKey(G.keyOfGear(w2)) && G.validGearKey(G.keyOfGear(c3)) && !G.validGearKey('gear:weapon:1:boss') && !G.validGearKey('gear:armour:2:boss') && !G.validGearKey('gear:charm:2:boss') && !G.validGearKey('gear:ring:2:x'));
  check('market: a T1 cannot be taken out', G.takeGear(v, w1.id, T0) === null);
  const worn = give(v, 'armour', 2);
  op(v, { op: 'gearEquip', id: worn.id, hero: 'knight' });
  check('market: a worn piece cannot, nor one bound by wearing', G.takeGear(v, worn.id, T0) === null && (op(v, { op: 'gearOff', id: worn.id }), G.takeGear(v, worn.id, T0) === null));
  const got = G.takeGear(v, w2.id, T0);
  check('market: a T2 never worn leaves the bag with its special', !!got && got.special!.step === w2.special!.step && !v.gear!.items.some((g) => g.id === w2.id));
  const b = open();
  check('market: the buyer gets it with a new id, unbound, its step and climbs kept', G.putGear(b, got!, T0) === null && b.gear!.items.length === 1 && b.gear!.items[0].id !== '' && !b.gear!.items[0].bound && b.gear!.items[0].special!.step === got!.special!.step && b.gear!.items[0].left === got!.left);
  const full = open();
  for (let i = 0; i < G.GEAR_BAG; i++) give(full, 'weapon', 1);
  check('market: a full bag refuses a bought piece', G.putGear(full, got!, T0) === 'bag full');
  const p = open();
  const w = give(p, 'weapon', 2);
  w.next = { id: 'boss', step: 1 };
  check('market: a piece waiting for a reroll pick stays', G.takeGear(p, w.id, T0) === null);
}

if (fails) {
  console.error(`${fails} gear check(s) failed`);
  process.exit(1);
}
console.log('all gear checks passed');
