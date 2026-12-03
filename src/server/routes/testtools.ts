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
import { farmOf } from './farm';
import { fillTowerBank } from './tower';
import { adminVaultGrant } from './vault';

export const TEST_TOOLS = process.env.TEST_TOOLS === 'on';
/** a test player's stardust and test money at least (they are topped up, never lowered) */
const STARDUST = 5000;
const BALANCE = 10_000; // cents
const TOWN_LV = 10;
const SEALS = 6;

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
    { kind: 'moonstone', n: 2, source: 'weekly' },
    ...(Math.max(0, BALANCE - (v0?.testBalance ?? 0)) ? [{ kind: 'balance', cents: Math.max(0, BALANCE - (v0?.testBalance ?? 0)) }] : []),
    ...(GEAR_ON ? (['weapon', 'armour', 'charm'] as const).flatMap((slot) => [{ kind: 'gear', slot, tier: 3 }, { kind: 'gear', slot, tier: 2 }, { kind: 'gear', slot, tier: 1 }]) : []),
  ];
  const g = adminVaultGrant({ playerId, grants });
  if (g.status !== 200) return g;
  const v = db.vaults[playerId];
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
  F.machineSlots(f).forEach((m, i, slots) => {
    if (!m) slots[i] = { egg: { h: 0, need: 0, from: now, kind: C.EGG_KINDS[i % C.EGG_KINDS.length] }, start: now, ms: i === 0 ? 0 : (6 + 4 * i) * 3_600_000 };
  });
  const looks = C.PARTS.filter((p) => !p.cls).flatMap((p) => [1, 4, 9, 16].map((n) => C.variantId(p.id, n)));
  f.cosmetics = [...new Set([...f.cosmetics, ...looks])];
  f.updatedAt = now;

  // stardust lives on the player record (made here if the player never finished a run)
  const p = (db.players[playerId] ??= { id: playerId, name: '', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now });
  p.stardust = Math.max(p.stardust ?? 0, STARDUST);
  p.updatedAt = now;

  fillTowerBank(playerId, now);
  save();
  return { status: 200, json: { ok: true, playerId, heroes: f.owned.length, gear: GEAR_ON, market: process.env.MOON_MARKET === 'on' } };
}
