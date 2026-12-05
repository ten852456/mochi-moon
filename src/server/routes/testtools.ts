// Test tools (owner 2026-12-03: "an admin account that can play easily and test everything"; staging and local only).
//   POST /api/admin/test-player {playerId}   admin only, and only on a server with TEST_TOOLS=on: turns that player
//   into a test player with everything to try every screen at once (all heroes owned with a Hero Book Save, landmarks at
//   Lv10 with full storages, stardust, tickets, eggs, cosmetics, Seals, supplies, Moonstone, test money, 3 counted Tower climbs, and
//   with TOWER_GEAR=on a set of equipment, parts and lantern materials). Live never sets TEST_TOOLS: it answers 403.
import * as F from '../../sim/farm';
import * as C from '../../sim/cosmetics';
import { HEROES } from '../../sim/heroes';
import { LINES } from '../../sim/types';
import * as G from '../../shared/gear';
import * as V from '../../shared/vault';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { GEAR_ON, db, save } from '../store';
import { FARM_TIME_SCALE, farmOf } from './farm';
import { fillTowerBank } from './tower';
import { adminVaultGrant, vaultOf } from './vault';

export const TEST_TOOLS = process.env.TEST_TOOLS === 'on';
/** a test player's stardust and test money at least (they are topped up, never lowered) */
const STARDUST = 5000;
const BALANCE = 10_000; // cents
const TOWN_LV = 10;
const SEALS = 6;
const MOONSTONE = 4;

export function adminTestPlayer(raw: unknown): Res {
  if (!TEST_TOOLS) return { status: 403, json: { error: 'test tools are off on this server (TEST_TOOLS=on turns them on)' } };
  const playerId = cleanId((raw as { playerId?: unknown } | null)?.playerId);
  if (!playerId) return bad('bad request');
  const now = Date.now();

  // the store: a Save for every hero, Seals of every line, supplies, Moonstone, test money; equipment when it is on
  const v0 = db.vaults[playerId];
  const room = (s: 'ration' | 'spareHeart') => Math.max(0, V.SUPPLY_MAX - (v0?.supplies?.[s] ?? 0));
  // a hero keeps the build it already has (only missing ones get a bot build); Seals up to 6, never past the stash
  const sealRoom = Math.max(0, Math.min(SEALS - (v0?.seals.length ?? 0), V.STASH_MAX - (v0?.seals.length ?? 0)));
  const grants: Record<string, unknown>[] = [
    ...HEROES.filter((h) => !v0?.saves[h.id]).map((h) => ({ kind: 'save', hero: h.id })),
    ...LINES.slice(0, sealRoom).map((line, i) => ({ kind: 'seal', line, grade: 'C', roll: 7 + (i % 3), timing: i % 2 ? 'late' : 'early' })),
    ...(room('ration') ? [{ kind: 'supply', id: 'ration', n: room('ration') }] : []),
    ...(room('spareHeart') ? [{ kind: 'supply', id: 'spareHeart', n: room('spareHeart') }] : []),
    ...(Math.max(0, BALANCE - (v0?.testBalance ?? V.TEST_BALANCE)) ? [{ kind: 'balance', cents: Math.max(0, BALANCE - (v0?.testBalance ?? V.TEST_BALANCE)) }] : []),
    // equipment: one piece of each slot and tier the player does not have yet (pressing again adds nothing new),
    // T3s first, only as many as the bag has room for (a full bag would turn them into parts)
    ...(['weapon', 'armour', 'charm'] as const)
      .flatMap((slot) => [3, 2, 1].map((tier) => ({ kind: 'gear', slot, tier })))
      .filter((x) => !v0?.gear?.items.some((it) => it.slot === x.slot && it.tier === x.tier))
      .sort((a, b) => b.tier - a.tier)
      .slice(0, GEAR_ON ? Math.max(0, G.GEAR_BAG - (v0?.gear ? G.bagCount(v0.gear) : 0)) : 0),
  ];
  const gearGiven = grants.filter((x) => x.kind === 'gear').length;
  if (grants.length) {
    const g = adminVaultGrant({ playerId, grants });
    if (g.status !== 200) return g;
  } else {
    // nothing to add to the store (a second press): it still exists, with its equipment part when that is on
    const ve = vaultOf(playerId, now, true)!;
    if (GEAR_ON && !ve.gear) G.openGear(ve, now);
  }
  const v = db.vaults[playerId];
  // Moonstone to try Crack and the market: added straight, so it never uses up the week's earned allowance
  const ms = v.moonstone.bound + v.moonstone.tradable;
  if (ms < MOONSTONE) v.moonstone[process.env.MOON_MARKET === 'on' ? 'tradable' : 'bound'] += MOONSTONE - ms;
  if (GEAR_ON && v.gear) {
    // parts to try upgrades, and what one lantern step costs in shards and cores
    for (const slot of ['weapon', 'armour', 'charm'] as const) v.gear.parts[slot] = Math.max(v.gear.parts[slot], 30);
    v.gear.light.cores = Math.max(v.gear.light.cores, 3);
    for (let z = 0; z < v.gear.light.shards.length; z++) v.gear.light.shards[z] = Math.max(v.gear.light.shards[z], G.LIGHT_COST.shards * 2);
  }

  // the town: every hero owned, storages full, tickets, the hatchery full of eggs, some cosmetics
  const f = farmOf(playerId, now)!;
  f.owned = HEROES.map((h) => h.id);
  // landmarks at Lv10 (bigger storages and a built-up town to look at), then storages full
  for (const x of F.BUILDING_IDS) f.lv[x] = Math.max(f.lv[x], TOWN_LV);
  // (crystal comes slowly even at Lv10: a test player gets enough to try heroes, Seals, merging and Crack at once)
  for (const r of ['wood', 'ore', 'crystal'] as const) f.res[r] = Math.max(f.res[r], F.capOf(f, r), r === 'crystal' ? 300 : 0);
  f.tickets = Math.max(f.tickets, F.TICKET_HOLD);
  f.machines = F.MACHINES_MAX;
  for (const kind of C.EGG_KINDS) if (f.eggs.length < F.NEST) f.eggs.push({ h: 0, need: 0, from: now, kind });
  // the machines too: one egg ready to hatch now, the others mid-way
  const slots = F.machineSlots(f);
  slots.forEach((m, i) => {
    if (!m) slots[i] = { egg: { h: 0, need: 0, from: now, kind: C.EGG_KINDS[i % C.EGG_KINDS.length] }, start: now, ms: i === 0 ? 0 : (6 + 4 * i) * 3_600_000 };
  });
  // at least one ready to hatch, even when the machines were already full of waiting eggs
  if (!slots.some((m) => m && F.incLeft(m, now, FARM_TIME_SCALE) === 0)) slots[0]!.ms = 0;
  const looks = C.PARTS.filter((p) => !p.cls).flatMap((p) => [1, 4, 9, 16].map((n) => C.variantId(p.id, n)));
  f.cosmetics = [...new Set([...f.cosmetics, ...looks])];
  f.updatedAt = now;

  // stardust lives on the player record (made here if the player never finished a run)
  const p = (db.players[playerId] ??= { id: playerId, name: '', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now });
  p.stardust = Math.max(p.stardust ?? 0, STARDUST);
  p.updatedAt = now;

  fillTowerBank(playerId, now);
  save();
  return { status: 200, json: { ok: true, playerId, heroes: f.owned.length, gear: GEAR_ON, gearGiven, ...(GEAR_ON && !gearGiven ? { note: 'the equipment bag is full: no pieces added' } : {}), market: process.env.MOON_MARKET === 'on' } };
}

/**
 * POST /api/admin/test-run-version {runId, rv, hero?}: admin only, TEST_TOOLS=on only. Writes the run version of a run's
 * server record, so a check can make "a run from before an update" without shipping a new RUN_VERSION
 * (tests/e2e/e2e-run-carry.mjs, tests/security-check.ts).
 */
export function adminTestRunVersion(raw: unknown): Res {
  if (!TEST_TOOLS) return { status: 403, json: { error: 'test tools are off on this server (TEST_TOOLS=on turns them on)' } };
  const b = raw as { runId?: unknown; rv?: unknown; hero?: unknown } | null;
  const runId = cleanId(b?.runId);
  const rv = Number(b?.rv);
  if (!runId || !Number.isInteger(rv) || rv < 0 || rv > 1e6) return bad('bad request');
  const t = Object.hasOwn(db.tracks, runId) ? db.tracks[runId] : undefined;
  if (!t) return bad('unknown run', 404);
  t.rv = rv;
  // `hero`: the run becomes one of a hero that is no longer in the game (an update removed it)
  const hero = b?.hero === undefined ? null : cleanId(b.hero);
  if (hero) {
    t.hero = hero;
    if (t.build) t.build = { ...t.build, hero };
  }
  save();
  return { status: 200, json: { ok: true, runId, rv } };
}
