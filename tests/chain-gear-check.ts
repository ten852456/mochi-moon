// Tower equipment on chain, the client's half (src/web/features/chain/gearChain.ts): the byte offsets it reads against
// the program's own struct (onchain/programs/mochi-game/src/gear.rs), the view the equipment screen gets, what a climb
// dropped, and the bytes of every op. Part of npm test. End to end: onchain/engine/bench/game-e2e.mts.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { BOSS_DROPS, GEAR_BAG, T3_WEEK } from '../src/shared/gear';
import { weekOf } from '../src/shared/vault';
import { HEROES } from '../src/sim/heroes';
import * as G from '../src/web/features/chain/gearChain';

// ---------- offsets = the Rust struct (repr(C), no implicit padding: bytemuck checks that in the program) ----------
const rs = fs.readFileSync(new URL('../onchain/programs/mochi-game/src/gear.rs', import.meta.url), 'utf8');
const LEN: Record<string, number> = { ITEMS_MAX: GEAR_BAG + 3 * HEROES.length, CHOICES_MAX: 16, DROPS_MAX: 1 + Object.keys(BOSS_DROPS).length, RESERVED: 68 };
const SIZE: Record<string, number> = { u8: 1, u16: 2, u32: 4, u64: 8, Pubkey: 32, GearRec: 12, ChoiceRec: 4, DropRec: 8 };
const sizeOf = (t: string): number => {
  const a = /^\[(.+); (\w+)\]$/.exec(t.trim());
  return a ? sizeOf(a[1]) * (/^\d+$/.test(a[2]) ? +a[2] : LEN[a[2]]) : SIZE[t.trim()];
};
const at: Record<string, number> = {};
let end = 8;
for (const m of rs.slice(rs.indexOf('pub struct Gear {')).split('\n}')[0].matchAll(/^ {4}pub (\w+): (.+),$/gm)) { at[m[1]] = end; end += sizeOf(m[2]); }
const A = G.GEAR_AT;
const pairs: [keyof typeof A, string][] = [['req', 'req'], ['week', 'week'], ['climbNo', 'climb_no'], ['parts', 'parts'], ['reqKind', 'req_kind'], ['resKind', 'res_kind'], ['resOk', 'res_ok'], ['resTier', 'res_tier'], ['resTries', 'res_tries'], ['gift', 'gift'], ['tries', 'tries'], ['clears', 'clears'], ['nItems', 'n_items'], ['nChoices', 'n_choices'], ['nDrops', 'n_drops'], ['nBroke', 'n_broke'], ['broke', 'broke'], ['drops', 'drops'], ['choices', 'choices'], ['items', 'items']];
for (const [ts, r] of pairs) assert.equal(A[ts], at[r], `offset of ${r}`);
assert.equal(end, A.size, 'account size');

// ---------- a wallet with no account yet ----------
const now = Date.UTC(2026, 11, 24);
const none = G.gearViewOf(null, now);
assert.deepEqual([none.items, none.choices, none.t3Left, none.gift, none.light.max, none.bag], [[], [], T3_WEEK, false, 0, { n: 0, max: GEAR_BAG }]);

// ---------- an account written byte by byte ----------
const b = new Uint8Array(A.size);
const d = new DataView(b.buffer);
const item = (i: number, x: number[]) => b.set(x, A.items + 12 * i);
//          id     slot tier kind step left on flags rolls next
item(0, [0x2c, 1, 0, 3, 1, 4, 7, 2, 1 | 2, 9, 0, 3]);
item(1, [2, 0, 2, 1, 1, 0, 10, 0, 0, 0, 0, 0]);
item(2, [3, 0, 1, 2, 0, 2, 0, 2, 1, 0, 0, 0]);
b[A.nItems] = 3;
d.setUint16(A.parts + 2, 500, true);
d.setUint32(A.week, weekOf(now), true);
b[A.t3] = 2;
b[A.gift] = 1;
b.set([3, 0, 4, 9, 0, 1], A.tries);
b.set([4, 3, 2, 1], A.clears);
b.set([77, 0, 2, 0], A.choices);
b[A.nChoices] = 1;
const v = G.gearViewOf(b, now);
const hero = HEROES[1].id;
assert.deepEqual({ ...v.items[0] }, { id: '300', slot: 'weapon', tier: 3, special: { id: 'stagger', step: 4 }, left: 7, on: hero, bound: true, rolls: 9, next: { id: v.items[0].next!.id, step: 3 }, madeAt: 0 });
assert.equal(v.items[1].charm, 'ration');
assert.equal(v.items[1].bound, false);
assert.deepEqual([v.parts, v.tries, v.t3Left, v.gift, v.bag.n], [{ weapon: 0, armour: 500, charm: 0 }, { weapon: [3, 0], armour: [4, 9], charm: [0, 1] }, T3_WEEK - 2, true, 1]);
assert.deepEqual(Object.values(v.clears).map((x) => x.n), [4, 3, 2, 1]);
assert.deepEqual(v.choices, [{ id: '77', tier: 2 }]);
assert.equal(G.gearViewOf(b, now + 8 * 86_400_000).t3Left, T3_WEEK, 'the weekly T3 limit starts again');
// a broken piece stays worn and gives nothing
assert.deepEqual(G.gearSetOn(v.items, hero), { weapon: { tier: 3, special: { id: 'stagger', step: 4 } } });

// ---------- what a climb dropped ----------
d.setUint32(A.climbNo, 12, true);
b.set([77, 0, 3, 0, 3, 0, 2, 0], A.drops);
b.set([0, 0, 5, 1, 2, 0, 1, 3], A.drops + 8);
b.set([2, 0, 15, 0, 1, 2, 1, 0], A.drops + 16);
b[A.nDrops] = 3;
b.set([3, 0], A.broke);
b[A.nBroke] = 1;
assert.equal(G.gearLootOf(b, 11), null, 'another climb');
assert.deepEqual(G.gearLootOf(b, 12), { gear: [{ floor: 3, sure: false, choice: '77', tier: 2 }, { floor: 5, sure: true, parts: 3, slot: 'weapon' }, { floor: 15, sure: false, item: v.items[1] }], broke: ['3'] });

// ---------- op bytes ----------
assert.deepEqual(G.gearOpBytes({ op: 'gearEquip', id: '300', hero }), [1, 44, 1, 1]);
assert.deepEqual(G.gearOpBytes({ op: 'gearOff', id: '2' }), [2, 2, 0, 0]);
assert.deepEqual(G.gearOpBytes({ op: 'gearRepair', id: '2' }), [3, 2, 0, 0]);
assert.deepEqual(G.gearOpBytes({ op: 'gearScrap', id: '2' }), [4, 2, 0, 0]);
assert.deepEqual(G.gearOpBytes({ op: 'gearPick', id: '2', take: true }), [5, 2, 0, 1]);
assert.throws(() => G.gearOpBytes({ op: 'lightMake', zone: 0 } as never), /bad op/);
for (const id of ['0', '65536', '1.5', 'x']) assert.throws(() => G.gearOpBytes({ op: 'gearOff', id }), /no such item/);
assert.deepEqual(G.gearRandomArgs({ op: 'gearUp', id: '300' }), [1, 44, 1, 0]);
assert.deepEqual(G.gearRandomArgs({ op: 'gearRoll', id: '300', keep: true }), [2, 44, 1, 1]);
assert.deepEqual(G.gearRandomArgs({ op: 'gearChoose', id: '77', slot: 'charm' }), [3, 77, 0, 2]);
assert.equal(G.gearRandomArgs({ op: 'gearOff', id: '2' }), null);
console.log(`chain gear: ${pairs.length} offsets match the program, the view, drops and op bytes behave`);
