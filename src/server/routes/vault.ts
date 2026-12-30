// Account store API (v5.1 build plan task 3). Rules: src/shared/vault.ts.
//   GET  /api/vault?playerId=…           the store as of now (plus the town's crystal); nothing is created
//   POST /api/vault {playerId, ops}       player ops (keep a Save, claim a tray Seal, equip / unequip a Seal or Kit),
//                                         all-or-nothing; a claim pays stardust (profile) and crystal (town)
//   POST /api/admin/vault/grant {…}       admin only: give items to a tester or a bot (prototype, until the Seal
//                                         tray, crafting and the Tower make them)
// Items are only ever created by the server: a finished run (line rank, Saves, the Seal tray offer) or the admin grant.
// TEST_CLOCK_SCALE (playtests only) speeds up the day and week the store counts (2 = the 3.5-day test week).
import { randomInt } from 'node:crypto';
import * as F from '../../sim/farm';
import { HEROES_BY_ID } from '../../sim/heroes';
import { LINES, type Line } from '../../sim/types';
import { aiBuild } from '../../sim/bot';
import * as G from '../../shared/gear';
import * as V from '../../shared/vault';
import { cleanId } from '../game/validate';
import { bad, type Res } from '../http/http';
import { ledgerAdd } from '../game/ledger';
import { GEAR_ON, SEASON, db, save, requestSave, storeClosed } from '../store';
import { ev } from './telemetry';

export const TEST_CLOCK_SCALE = Math.max(1, Math.min(3600, Number(process.env.TEST_CLOCK_SCALE ?? 1) || 1));
/** Moon Market open: weekly Moonstone is tradable (before that every piece is bound). Off for the prototype. */
export const MARKET_OPEN = process.env.MOON_MARKET === 'on';
/** the client shows the Hex arena mode only then (routes/pick.ts) */
const PICK_OPEN = process.env.PICK_MODE === 'on';
const MAX_OPS = 16;

/** A player's store; `create` makes one (only server-side callers: run end and the admin grant). */
export function vaultOf(playerId: string, now: number, create = true): V.Vault | null {
  const v = storedVault(playerId, now, create);
  // equipment on: the store opens once and every Kit (also a later one) becomes equipment
  if (v && GEAR_ON) G.openGear(v, now);
  return v;
}
function storedVault(playerId: string, now: number, create: boolean): V.Vault | null {
  if (Object.hasOwn(db.vaults, playerId)) {
    const v = db.vaults[playerId];
    return v.v === V.VAULT_V ? v : (db.vaults[playerId] = V.loadVault(v, now, TEST_CLOCK_SCALE));
  }
  if (!create) return null;
  return (db.vaults[playerId] = V.newVault(now, TEST_CLOCK_SCALE));
}

/** heroes this account owns (a player who never opened the town has the starters) */
const ownedOf = (playerId: string): string[] => (Object.hasOwn(db.farms, playerId) ? db.farms[playerId].owned : F.STARTERS);

/** the store as GET /api/vault answers it (with the wallet): other routes return this after changing the store */
export function vaultViewFor(playerId: string, now: number) {
  return view(vaultOf(playerId, now, false), playerId, now);
}
function view(v: V.Vault | null, playerId: string, now: number) {
  // the wallet a Seal claim pays from: the profile's stardust and the town's crystal
  const crystal = Object.hasOwn(db.farms, playerId) ? db.farms[playerId].res.crystal : 0;
  // equipment ops pay ore: the client's town shows what is left
  const ore = GEAR_ON && Object.hasOwn(db.farms, playerId) ? db.farms[playerId].res.ore : undefined;
  const stardust = Object.hasOwn(db.players, playerId) ? db.players[playerId].stardust : 0;
  // runs finished on this account (the first-steps card counts them; the browser's own history is per device)
  const runs = Object.hasOwn(db.players, playerId) ? db.players[playerId].runs : 0;
  return { stored: !!v, ...V.vaultView(v ?? V.newVault(now, TEST_CLOCK_SCALE), now, TEST_CLOCK_SCALE), crystal, stardust, runs, marketOpen: MARKET_OPEN, ...(PICK_OPEN ? { pickOpen: true } : {}), ...(ore !== undefined ? { ore, wood: db.farms[playerId].res.wood } : {}) };
}

export function handleVaultGet(q: URLSearchParams): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const now = Date.now();
  return { status: 200, json: view(vaultOf(playerId, now, false), playerId, now) };
}

/**
 * Rolls (a Crack, an equipment upgrade or reroll) and the disk. The promise: a roll's SUCCESS REPLY is sent only
 * after the write that holds the roll is on disk, so a crash after the reply cannot undo a bad roll. The write does
 * not block the server (store.ts requestSave), so three rules keep the promise honest:
 * - one roll per account at a time: a second roll request while the first is being saved gets 409 `busy`
 *   (otherwise it could read, or get replayed, a roll that is not on disk yet);
 * - a failed write answers 503 `save_failed` and keeps the roll in memory (the next save writes it). Nothing is put
 *   back: restoring the old objects would undo what other requests did meanwhile. Until a save worked the account
 *   makes no other roll (the store remembers only the last one, so a new roll would make the unsaved one's retry
 *   roll and pay again), and a retry with the same request id gets the roll's answer only then;
 * - what is NOT promised (owner decision 2026-12-06): other routes, such as GET /api/vault, read the roll from
 *   memory while its write is pending (milliseconds) or failed. A crash in that window loses at most that one roll.
 */
const rolling = new Set<string>();
/** accounts whose last roll is in memory but not known to be on disk (its write is pending or failed) */
const unsavedRoll = new Set<string>();
const BUSY: Res = { status: 409, json: { code: 'busy', error: 'the last roll is still being saved' } };
const SAVE_FAILED: Res = { status: 503, json: { code: 'save_failed', error: 'could not save, try again' } };

/** wait until the account's roll is on disk; false = the write failed (it is tried again with the next save) */
async function rollSaved(playerId: string): Promise<boolean> {
  try {
    await requestSave();
    unsavedRoll.delete(playerId);
    return true;
  } catch (e) {
    console.error('could not save a roll', (e as Error).message);
    save();
    return false;
  }
}

export async function handleVaultOps(raw: unknown): Promise<Res> {
  const body = raw as { playerId?: unknown; ops?: unknown } | null;
  const playerId = cleanId(body?.playerId);
  const ops = body?.ops;
  const random = Array.isArray(ops) && ops.some((o) => {
    const op = (o as { op?: unknown } | null)?.op;
    return op === 'crack' || G.GEAR_RANDOM.includes(op as string);
  });
  if (!playerId || !random) return handleVaultOpsInner(raw);
  if (rolling.has(playerId)) return BUSY;
  rolling.add(playerId);
  try {
    // An earlier roll of this account is not on disk yet (its write failed): that first, or nothing.
    // Once it is on disk a DIFFERENT roll may go, and it replaces the remembered last roll, as it always has (one
    // remembered roll per kind, also on a lost answer). Both pages therefore send an unanswered roll again before
    // any other (gearUI sendRoll, vaultUI pendingCrack). Refusing other rolls until the first one was answered
    // would lock out an account whose page lost the id (a reload) until the server restarts, so it is not done.
    if (unsavedRoll.has(playerId)) {
      if (!(await rollSaved(playerId))) return SAVE_FAILED;
      // the server began its last write of a shutdown while this waited: nothing new is made now
      if (storeClosed()) return { status: 503, json: { error: 'restarting, try again in a moment' } };
    }
    return await handleVaultOpsInner(raw);
  } finally {
    rolling.delete(playerId); // always: an exception must not lock the account
  }
}

async function handleVaultOpsInner(raw: unknown): Promise<Res> {
  const body = raw as { playerId?: unknown; ops?: unknown } | null;
  const playerId = cleanId(body?.playerId);
  if (!playerId) return bad('bad request');
  const ops = body?.ops;
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) return bad('bad ops');
  const now = Date.now();
  const v = vaultOf(playerId, now, false);
  if (!v) return { status: 409, json: { error: 'nothing stored yet: finish a run first', at: 0 } };
  // all-or-nothing: apply to a copy, keep it only if every op passed
  // a Crack is random: it must be the only op of its request, or a later op that fails only after a bad roll would
  // roll the whole request back and give a free re-roll (security review)
  const isCrack = ops.some((o) => (o as { op?: unknown } | null)?.op === 'crack');
  if (isCrack && ops.length > 1) return { status: 409, json: { error: 'a crack goes alone', at: 0 } };
  // a Crack carries a request id: a retry (lost answer) gets the same answer instead of another paid roll
  const rid = isCrack ? (ops[0] as { rid?: unknown }).rid : undefined;
  if (isCrack && (typeof rid !== 'string' || !/^[\w-]{8,64}$/.test(rid))) return { status: 400, json: { error: 'a crack needs a request id', at: 0 } };
  if (isCrack && v.lastCrack && v.lastCrack.rid === rid) {
    return { status: 200, json: { ...view(v, playerId, now), cracks: [v.lastCrack.res] } };
  }
  // an equipment upgrade or reroll is random too: the same rules as a Crack
  const gearRandom = ops.some((o) => G.GEAR_RANDOM.includes((o as { op?: unknown } | null)?.op as string));
  if (gearRandom && ops.length > 1) return { status: 409, json: { error: 'a roll goes alone', at: 0 } };
  const gearRid = gearRandom ? (ops[0] as { rid?: unknown }).rid : undefined;
  if (gearRandom && (typeof gearRid !== 'string' || !/^[\w-]{8,64}$/.test(gearRid))) return { status: 400, json: { error: 'a roll needs a request id', at: 0 } };
  if (gearRandom && v.gear?.last && v.gear.last.rid === gearRid) {
    return { status: 200, json: { ...view(v, playerId, now), gearRes: v.gear.last.res } };
  }
  const copy = structuredClone(v);
  const owned = ownedOf(playerId);
  // a Seal claim pays from the profile's stardust and the town's crystal: counted here, taken once every op passed
  const player = Object.hasOwn(db.players, playerId) ? db.players[playerId] : undefined;
  const farm = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
  const wallet = { stardust: player?.stardust ?? 0, crystal: farm?.res.crystal ?? 0, ore: farm?.res.ore ?? 0, wood: farm?.res.wood ?? 0 };
  const spent = { stardust: 0, crystal: 0, ore: 0, wood: 0 };
  let gearRes: G.GearOpOut['res'];
  let refund = 0;
  const moonBefore = copy.moonstone.bound + copy.moonstone.tradable;
  // Bright serials handed out by this request (kept only if every op passes)
  let serial = db.brights[SEASON] ?? 0;
  const cracks: unknown[] = [];
  const keeps: { hero: string; replaced: boolean }[] = [];
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i] as { op?: unknown; id?: unknown } | null;
    if (o?.op === 'crack') {
      if (typeof o.id !== 'string') return { status: 409, json: { error: 'bad op', at: i } };
      const r = V.crackSeal(copy, o.id, rnd(), { crystal: wallet.crystal - spent.crystal }, () => ++serial, now);
      if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
      spent.crystal += r.cost.crystal;
      cracks.push(r);
      copy.lastCrack = { rid: rid as string, res: r };
      continue;
    }
    if (G.GEAR_OPS.includes(o?.op as string)) {
      if (!GEAR_ON) return { status: 409, json: { error: 'bad op', at: i } };
      const r = G.applyGearOp(copy, o as G.GearOp, owned, { ore: wallet.ore - spent.ore, wood: wallet.wood - spent.wood }, rnd, now, V.weekOf(now, TEST_CLOCK_SCALE));
      if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
      spent.ore += r.ore;
      spent.wood += r.wood ?? 0;
      if (r.res) {
        gearRes = r.res;
        copy.gear!.last = { rid: gearRid as string, res: r.res };
      }
      continue;
    }
    if (o?.op === 'glow') {
      if (typeof o.id !== 'string') return { status: 409, json: { error: 'bad op', at: i } };
      const err = V.glowSeal(copy, o.id, now);
      if (err) return { status: 409, json: { error: err, at: i } };
      continue;
    }
    if (o?.op === 'merge') {
      const r = V.mergeSeals(copy, (o as { ids?: unknown }).ids as string[], { crystal: wallet.crystal - spent.crystal }, now);
      if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
      spent.crystal += V.MERGE_CRYSTAL;
      continue;
    }
    if (o?.op === 'dissolve') {
      if (typeof o.id !== 'string') return { status: 409, json: { error: 'bad op', at: i } };
      const r = V.dissolveSeal(copy, o.id, now);
      if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
      refund += r;
      continue;
    }
    if (o?.op === 'claim') {
      if (typeof o.id !== 'string') return { status: 409, json: { error: 'bad op', at: i } };
      const r = V.claimSeal(copy, o.id, { stardust: wallet.stardust - spent.stardust, crystal: wallet.crystal - spent.crystal }, now, TEST_CLOCK_SCALE);
      if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
      spent.stardust += r.cost.stardust;
      spent.crystal += r.cost.crystal;
      continue;
    }
    const kept = (ops[i] as { op?: unknown; hero?: unknown })?.op === 'keepSave' ? (ops[i] as { hero?: unknown }).hero : undefined;
    // telemetry: whether this keep replaces a Save, as the batch stands at this op
    if (typeof kept === 'string') keeps.push({ hero: kept, replaced: Object.hasOwn(copy.saves, kept) });
    const err = V.applyVaultOp(copy, ops[i] as V.VaultOp, owned, now);
    if (err) return { status: 409, json: { error: err, at: i } };
  }
  db.vaults[playerId] = copy;
  const serialBefore = db.brights[SEASON];
  if (serial !== (serialBefore ?? 0)) db.brights[SEASON] = serial;
  if (player && spent.stardust) player.stardust -= spent.stardust;
  if (refund && player) {
    player.stardust += refund;
    ledgerAdd('stardust', 'mint', refund);
  }
  if (farm && spent.crystal) farm.res.crystal -= spent.crystal;
  if (farm && spent.ore) farm.res.ore -= spent.ore;
  if (farm && spent.wood) farm.res.wood -= spent.wood;
  const moonSpent = moonBefore - (copy.moonstone.bound + copy.moonstone.tradable);
  if (moonSpent > 0) ledgerAdd('moonstone', 'burn', moonSpent);
  if (spent.stardust) ledgerAdd('stardust', 'burn', spent.stardust);
  if (spent.crystal) ledgerAdd('crystal', 'burn', spent.crystal);
  if (spent.ore) ledgerAdd('ore', 'burn', spent.ore);
  if (spent.wood) ledgerAdd('wood', 'burn', spent.wood);
  // telemetry: what the player did (it is kept in memory from here; a roll's telemetry goes into the same write as the roll)
  for (const o of ops as { op?: string; hero?: string }[]) {
    if (o?.op === 'claim') ev('seal_claim', playerId);
    else if (o?.op === 'equip') ev('seal_equip', playerId);
    else if (o?.op === 'glow') ev('glow', playerId);
    else if (o?.op === 'merge') ev('seal_merge', playerId);
    else if (o?.op === 'dissolve') ev('seal_dissolve', playerId);
  }
  if (gearRes) ev(gearRes.kind === 'up' ? 'gear_up' : 'gear_roll', playerId, gearRes.kind === 'up' ? { ok: gearRes.ok, tier: gearRes.tier } : { step: gearRes.next.step });
  for (const k of keeps) ev('save_keep', playerId, k);
  for (const c of cracks as { ok: boolean; to: number; bright?: number }[]) ev('crack', playerId, { ok: c.ok, roll: c.to, ...(c.bright ? { bright: c.bright } : {}) });
  const reply: Res = { status: 200, json: { ...view(copy, playerId, now), ...(cracks.length ? { cracks } : {}), ...(gearRes ? { gearRes } : {}) } };
  if (isCrack || gearRandom) {
    // the roll is shown only once it is on disk (see `rolling` above)
    unsavedRoll.add(playerId);
    return (await rollSaved(playerId)) ? reply : SAVE_FAILED;
  }
  save();
  return reply;
}

export const rnd = () => randomInt(0, 2 ** 31) / 2 ** 31;
/** Run end (meta.ts /finish): line rank, the Hero Book and the Seal tray offer (`sealWins`: wins the Seal counts). */
export function onVaultRunEnd(playerId: string, r: Omit<V.RunEnd, 'line'>, sealWins = r.wins): { rank: number; saved: boolean; offer?: V.SealOffer; core?: true } {
  const line = HEROES_BY_ID[r.hero]?.line as Line | undefined;
  if (!line) return { rank: 0, saved: false };
  const now = Date.now();
  const v = vaultOf(playerId, now)!;
  const out = V.onRunEnd(v, { ...r, line }, ownedOf(playerId).includes(r.hero), now, TEST_CLOCK_SCALE, [rnd(), rnd()], sealWins);
  const core = GEAR_ON && G.lightCore(v, V.dayOf(now, TEST_CLOCK_SCALE), r.wins + r.losses, now);
  save();
  return core ? { ...out, core } : out;
}

/**
 * Admin grant (prototype): { playerId, grants: [{ kind: 'seal', line, grade, roll, timing } | { kind: 'kit', tier, line? }
 * | { kind: 'supply', id, n } | { kind: 'moonstone', n, source: 'weekly' | 'firstClear' } | { kind: 'balance', cents }
 * | { kind: 'offer', hero, grade, roll, timing } (a Seal tray offer, as if a run earned it)] }.
 * All-or-nothing like the player ops.
 */
export function adminVaultGrant(raw: unknown): Res {
  const body = raw as { playerId?: unknown; grants?: unknown } | null;
  const playerId = cleanId(body?.playerId);
  const grants = body?.grants;
  if (!playerId || !Array.isArray(grants) || !grants.length || grants.length > 50) return bad('bad request');
  const now = Date.now();
  const v = structuredClone(vaultOf(playerId, now, false) ?? V.newVault(now, TEST_CLOCK_SCALE));
  if (GEAR_ON && !v.gear) G.openGear(v, now);
  const given: unknown[] = [];
  for (let i = 0; i < grants.length; i++) {
    const g = (grants[i] ?? {}) as Record<string, unknown>;
    let r: unknown;
    switch (g.kind) {
      case 'seal':
        r = V.addSeal(v, { line: g.line as Line, grade: g.grade as V.SealGrade, roll: g.roll as number, timing: g.timing as 'early' | 'late', mutated: g.mutated === true }, now);
        break;
      case 'kit':
        r = V.addKit(v, { tier: g.tier as V.KitTier, ...(g.line !== undefined ? { line: g.line as Line } : {}) }, now);
        break;
      case 'gear':
        // an equipment drop (testers and bots), as the Tower would make it
        r = GEAR_ON ? G.dropGear(v, g.slot as 'weapon', g.tier as 1, [rnd(), rnd()], now) : 'bad grant';
        break;
      case 'supply':
        r = V.addSupply(v, g.id as V.Supply, g.n as number, now) ?? { supply: g.id, n: g.n };
        break;
      case 'moonstone': {
        const n = V.grantMoonstone(v, g.n as number, g.source === 'firstClear' ? 'firstClear' : 'weekly', MARKET_OPEN, now, TEST_CLOCK_SCALE);
        r = { moonstone: n };
        break;
      }
      case 'offer': {
        const hero = String(g.hero ?? '');
        const line = HEROES_BY_ID[hero]?.line as Line | undefined;
        const roll = g.roll as number;
        if (!line || !(g.grade === 'D' || g.grade === 'C') || !Number.isInteger(roll) || roll < 1 || roll > 10 || !(g.timing === 'early' || g.timing === 'late')) {
          r = 'bad offer';
          break;
        }
        // a tray offer (testers): it waits in the tray, as when the stash is full
        r = V.offerSeal(v, { line, grade: g.grade, hero, runId: 'admin', wins: 0 }, [(roll - 0.5) / 10, g.timing === 'early' ? 0 : 0.9], now, TEST_CLOCK_SCALE, false);
        break;
      }
      case 'save': {
        // a bot build as a hero's Hero Book Save (testers and bots: the Tower needs 3 Saves)
        const hero = String(g.hero ?? '');
        const h = HEROES_BY_ID[hero];
        if (!h) {
          r = 'bad hero';
          break;
        }
        const second = LINES.find((l) => l !== h.line && l === g.second) ?? LINES.find((l) => l !== h.line)!;
        const build = aiBuild(hero, 9, [h.line, second], Number.isInteger(g.seed) ? (g.seed as number) : 1, 'hard');
        v.saves[hero] = { hero, runId: 'admin', build, wins: 10, losses: 0, mode: 'casual', at: now };
        r = { save: hero };
        break;
      }
      case 'balance':
        r = V.moveTestBalance(v, g.cents as number, now) ?? { balance: v.testBalance };
        break;
      default:
        r = 'bad grant';
    }
    if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
    given.push(r);
  }
  db.vaults[playerId] = v;
  save();
  return { status: 200, json: { given, vault: view(v, playerId, now) } };
}
