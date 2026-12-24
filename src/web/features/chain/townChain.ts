// The town on chain, client side (chain mode, opt-in with /play?chain=1): the wallet's lasting Profile holds the town; the season's
// Monument holds the community total. Reads decode the Profile (farmBytes.ts) into a FarmState and build the same
// FarmView the server sends (routes/farm.ts farmView), so the town UI works unchanged. Writes:
//   farm_act     ops without a roll, one transaction
//   farm_request ops with a roll (collect / recall / upgrade, hatch) and the season turn: fixed now, applied by the
//                program's VRF callback (`farm_apply`); the client waits for it
import type { PublicKey, TransactionInstruction } from '@solana/web3.js';
import * as F from '../../../sim/farm';
import * as C from '../../../sim/cosmetics';
import type { DailyClaim, DailyView, FarmOpReq, FarmView } from '../../app/api';
import { DAILY_GIFTS, DAILY_STEPS, giftStep, giftWeek, type Gift } from '../../../shared/daily';
import * as V from '../../../shared/vault';
import { chainFound, chainParts, chainQuietRoll, chainSeason, chainSyncFail, chainTownConfirmed, chainTrack, seasonTowerV, setTownTail, townSettled, vrfRetry } from './chain';
import { noRandomness } from './chainErrors';
import { chainOvertime, chainOvertimeSeals } from './towerChain';
import { encodeTownOps, farmOfBytes, FARM_SIZE, ROLLING_OPS, variantOf } from './farmBytes';

/** Profile offsets (8-byte discriminator + town.rs Profile) */
const P = { stardust: 8 + 8, pendReq: 8 + 100, lastReq: 8 + 104, lastHatch: 8 + 112, lastDupe: 8 + 114, pendState: 8 + 116, lastOk: 8 + 118, lastAt: 8 + 119, lastRarity: 8 + 120, farm: 8 + 377 };
/** Monument offsets */
const M = { points: 8, players: 8 + 16 };

function parts() {
  const p = chainParts();
  if (!p) throw new Error('connect your wallet first (chain mode)');
  return p;
}
const profilePda = () => { const p = parts(); return p.pda([p.enc('profile'), p.owner.toBytes()]); };
const monumentPda = (season: number) => { const p = parts(); return p.pda([p.enc('monument'), p.u32(season)]); };

async function readProfile(): Promise<Uint8Array> {
  const a = await parts().game.getAccountInfo(profilePda(), 'confirmed');
  if (!a) throw new Error('no town on chain yet: reconnect your wallet to create it');
  return new Uint8Array(a.data);
}
async function readMonument(season: number): Promise<{ points: number; players: number }> {
  const a = await parts().game.getAccountInfo(monumentPda(season), 'confirmed');
  if (!a) return { points: 0, players: 0 };
  const dv = new DataView(a.data.buffer, a.data.byteOffset, a.data.byteLength);
  return { points: dv.getFloat64(M.points, true), players: dv.getUint32(M.players, true) };
}
const farmOf = (p: Uint8Array) => farmOfBytes(p.subarray(P.farm, P.farm + FARM_SIZE));
const dv = (p: Uint8Array) => new DataView(p.buffer, p.byteOffset, p.byteLength);
const stardustOf = (p: Uint8Array) => Number(dv(p).getBigInt64(P.stardust, true));

/** a season turn that reads last season's monument (and may roll a damaged landmark): only through farm_request */
function turnNeedsRoll(f: F.FarmState, season: number) {
  const from = f.season ?? f.pouredSeason;
  return f.season !== String(season) && !!from && from !== String(season);
}

type OvertimeSeals = Awaited<ReturnType<typeof chainOvertimeSeals>>;
/** routes/farm.ts overtimeOf: working heroes who wear a Seal, their landmark and Overtime hours */
function overtimeOf(f: F.FarmState, ot: OvertimeSeals) {
  const out: { b: F.Building; hero: string; hours: number }[] = [];
  if (!ot) return out;
  for (const b of F.BUILDING_IDS)
    for (const j of f.jobs[b]) {
      const s = ot.seals.find((x) => x.on === j.hero);
      if (s) out.push({ b, hero: j.hero, hours: V.overtimeHours(s) });
    }
  return out;
}

/** routes/farm.ts farmView, from the chain's state (Overtime from the Tower account's store) */
function viewOf(f: F.FarmState, stardust: number, mon: { points: number; players: number }, season: number, ot: OvertimeSeals = null): FarmView {
  const now = Date.now();
  F.rollDay(f, now);
  const S = String(season);
  const goal = Math.max(F.MONUMENT_GOAL_PER_PLAYER * 10, mon.players * F.MONUMENT_GOAL_PER_PLAYER);
  const jobs = Object.fromEntries(F.BUILDING_IDS.map((b) => [b, f.jobs[b].map((j) => {
    const p = F.pending(f, b, j, now, 1);
    const fullIn = p.full ? 0 : Math.ceil((F.storageMs(f, b) - p.used) / p.speed);
    return { hero: j.hero, ready: p.n, fill: Math.round(p.fill * 1000) / 1000, fullIn, fits: F.fits(j.hero, b), mastery: F.masteryOf(f, j.hero, b), ...(j.fast ? { fast: true as const } : {}) };
  })])) as FarmView['jobs'];
  const overtime = overtimeOf(f, ot);
  return {
    overtime, overtimeReady: !!ot?.ready && overtime.length > 0,
    now, scale: 1, runLimit: true,
    owned: f.owned, usable: F.usableHeroes(f, now), rotation: F.todaysRotation(f, now), inRun: [],
    res: f.res, caps: { wood: F.capOf(f, 'wood'), ore: F.capOf(f, 'ore'), crystal: F.capOf(f, 'crystal') },
    lv: f.lv, slots: Object.fromEntries(F.BUILDING_IDS.map((b) => [b, F.slotsOf(f, b)])) as FarmView['slots'], jobs,
    ...(f.damaged ? { damaged: f.damaged } : {}),
    tickets: f.tickets, free: f.free, crafted: f.crafted, runsLeft: F.runsLeft(f), stamps: f.stamps, stampedToday: f.stampDay === F.bkDay(now),
    stardust, pass: !!f.pass,
    finds: f.finds ?? {}, shinies: f.shinies ?? [], findRolls: f.findRolls ?? 0,
    casualRuns: f.casualRuns ?? 0, casualTicket: !!f.casualTicket,
    eggs: f.eggs.map((e) => ({ kind: F.eggKind(e), min: F.eggKind(e) === 3 && seasonTowerV(chainSeason()?.tower ?? 0) ? F.INC_MIN_OLD_3 : F.INC_MIN[F.eggKind(e)] })), cosmetics: f.cosmetics,
    odds: { 3: F.eggOdds(f, 3), 10: F.eggOdds(f, 10), tower: F.eggOdds(f, 'tower'), boss: F.eggOdds(f, 'boss') },
    machines: F.machineSlots(f).map((m) => (m ? { kind: F.eggKind(m.egg), left: Math.ceil(F.incLeft(m, now, 1)), total: Math.ceil(m.ms) } : null)),
    machineCost: F.machinesOf(f) < F.MACHINES_MAX ? F.MACHINE_COST[F.machinesOf(f)] : null,
    pity: f.pity, pityLeg: f.pityLeg ?? 0, wear: f.wear ?? {},
    headStart: Math.round(F.headStart(f, now) * 1000) / 1000,
    newbie: Math.round(F.newbieBoost(f, now) * 100) / 100,
    ...(f.rollover ? { rollover: f.rollover } : {}),
    monument: {
      season: S, mine: f.pouredSeason === S ? f.poured : 0, points: Math.round(mon.points + F.MONUMENT_SEED * goal), goal, players: mon.players,
      tiers: F.MONUMENT_TIERS.map((x) => Math.round(x * goal)), minPersonal: F.MONUMENT_MIN_PERSONAL,
    },
    stored: true,
  };
}

export async function chainFarm(): Promise<FarmView> {
  await townSettled(); // a refresh never shows the town from before an action still on its way
  const season = parts().cfg.season;
  const [p, mon, ot] = await Promise.all([readProfile(), readMonument(season), chainOvertimeSeals()]);
  return viewOf(farmOf(p), stardustOf(p), mon, season, ot);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** send a batch; a roll (or a due season turn) goes through farm_request and waits for the VRF callback */
async function sendTown(ops: (FarmOpReq | { op: 'hatch'; slot: number })[], quiet = false): Promise<Uint8Array> {
  const c = parts();
  const season = c.cfg.season;
  const before = await readProfile();
  const f = farmOf(before);
  const data = encodeTownOps(ops);
  const rolls = ops.some((o) => o.op === 'hatch' || ROLLING_OPS.has(o.op)) || turnNeedsRoll(f, season);
  const profile = profilePda(), mon = monumentPda(season);
  if (!rolls) {
    await c.sendSession([c.ix('farm_act', [...u32le(data.length), ...data], [c.Rd(c.session.publicKey, true), c.W(profile), c.Rd(c.seasonPda()), c.W(mon), c.Rd(c.configPda())])], undefined, { quiet });
    return readProfile();
  }
  const from = Number(f.season ?? f.pouredSeason ?? 0);
  const prev = turnNeedsRoll(f, season) ? monumentPda(from) : mon;
  const keys = () => [c.W(c.session.publicKey, true), c.W(profile), c.Rd(c.seasonPda()), c.Rd(mon), c.Rd(prev), ...c.vrfTail(), c.Rd(c.configPda())];
  const req = dv(before).getUint32(P.pendReq, true) + 1;
  const pending = before[P.pendState] === 1;
  // one wait on screen: the request and its VRF answer (chainUi's busy layer); `quiet`: in the background (the town
  // already shows the result), only its receipt when the roll lands
  const wait = async () => {
  const t0 = Date.now();
  let sig = '';
  if (!pending) sig = await c.sendSession([c.ix('farm_request', [...u32le(data.length), ...data], keys())], undefined, { quiet });
  // the VRF callback applies it; ask again for the SAME request if it takes long (refused by the program until its timeout)
  let nextRetry = t0 + 20_000;
  let lastRetry: string | null = null;
  for (;;) {
    const p = await readProfile();
    if (p[P.pendState] === 0 && dv(p).getUint32(P.lastReq, true) >= (pending ? req - 1 : req)) {
      if (!p[P.lastOk]) throw new Error(`town: action ${p[P.lastAt] + 1} no longer applied when the roll came back`);
      if (pending) throw new Error('an earlier town action was still waiting for its roll: it is done now, try again');
      if (quiet && sig) chainQuietRoll(sig, Date.now() - t0);
      return p;
    }
    if (Date.now() > t0 + 120_000) throw new Error(noRandomness('town', 120, lastRetry));
    if (Date.now() > nextRetry) {
      nextRetry = Date.now() + 20_000;
      lastRetry = (await vrfRetry(() => c.sendSession([c.ix('retry_farm_request', [], keys()) as TransactionInstruction], undefined, { quiet }), 'town')) ?? lastRetry;
    }
    await sleep(300);
  }
  };
  return quiet ? wait() : chainTrack('random', wait, 'town roll');
}
const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

// ---------- plain actions at once: the town shows the result, the chain confirms behind it ----------
/** background town sends still on their way (the queue itself: chain.ts townSettled) */
let townPending = 0;

/**
 * The game's own rules (sim/farm.ts applyOp, which the program ports) on a copy of the town: the reason a refused
 * action gets (the program only says "rejected"), and the town after the batch, the stardust it costs.
 */
export function predictTown(f: F.FarmState, stardust: number, ops: FarmOpReq[], now: number, season: number): { farm: F.FarmState; stardust: number } | { error: string } {
  const farm = structuredClone(f);
  let sd = stardust;
  for (const o of ops) {
    const r = F.applyOp(farm, o as F.FarmOp, { now, scale: 1, stardust: sd, season: String(season) });
    if (typeof r === 'string') return { error: r };
    sd -= r.stardust;
  }
  return { farm, stardust: sd };
}

export async function chainFarmOps(ops: FarmOpReq[]): Promise<FarmView> {
  // an earlier action still on its way: this one is built on the state after it
  if (townPending) await chainTrack('send', townSettled, 'earlier town action');
  const season = parts().cfg.season;
  let p0 = await readProfile();
  let before = farmOf(p0);
  const first = predictTown(before, stardustOf(p0), ops, Date.now(), season);
  if ('error' in first) throw new Error(first.error);
  // a season turn due: its roll may damage a landmark (the town changes by luck), so that batch waits for its roll
  const turnDue = turnNeedsRoll(before, season);
  const rolling = ops.some((o) => ROLLING_OPS.has(o.op));
  if (!turnDue) {
    // Overtime first (the day's first collect, heroes wearing a Seal): a plain send, waited for, then the town again
    let overtimeGot: FarmView['overtimeGot'];
    if (ops.some((o) => o.op === 'collect')) {
      const ot = await chainOvertimeSeals();
      if (ot?.ready && overtimeOf(before, ot).length) {
        await chainOvertime();
        p0 = await readProfile();
        const after = farmOf(p0);
        for (const k of ['wood', 'ore', 'crystal'] as const) if (after.res[k] > before.res[k]) (overtimeGot ??= {})[k] = after.res[k] - before.res[k];
        before = after;
      }
    }
    // show it now, send it behind. Collect / recall / upgrade: what they give is not random, only their lucky finds
    // are (the VRF roll): those land later, with a toast
    const guess = predictTown(before, stardustOf(p0), ops, Date.now(), season);
    if ('error' in guess) throw new Error(guess.error);
    const view = viewOf(guess.farm, guess.stardust, await readMonument(season), season, await chainOvertimeSeals());
    const findsBefore = { ...(before.finds ?? {}) };
    townPending++;
    let ok = true;
    setTownTail(townSettled()
      .then(() => sendTown(ops, true))
      .then((p) => {
        if (!rolling) return;
        const f = farmOf(p);
        const found: string[] = [];
        for (const x of F.FINDS) for (let k = findsBefore[x.id] ?? 0; k < (f.finds?.[x.id] ?? 0); k++) found.push(x.id);
        if (found.length) chainFound(found);
      })
      .catch((e) => { ok = false; chainSyncFail((e as Error).message); })
      .finally(() => {
        townPending--;
        // the town on screen was a prediction: once the last send behind it lands, show what the chain holds
        if (ok && !townPending) chainTownConfirmed();
      }));
    return { ...view, ...(overtimeGot ? { overtimeGot } : {}) };
  }
  // Overtime: on the day's first collect, each working hero who wears a Seal adds its morning hours (sent first: the
  // heroes already working before this request)
  let overtimeGot: FarmView['overtimeGot'];
  if (ops.some((o) => o.op === 'collect')) {
    const ot = await chainOvertimeSeals();
    if (ot?.ready && overtimeOf(before, ot).length) {
      await chainOvertime();
      const after = farmOf(await readProfile());
      for (const k of ['wood', 'ore', 'crystal'] as const) if (after.res[k] > before.res[k]) (overtimeGot ??= {})[k] = after.res[k] - before.res[k];
      before = after;
    }
  }
  const p = await sendTown(ops);
  const f = farmOf(p);
  // lucky finds of this visit (the server's `found`)
  const found: string[] = [];
  for (const x of F.FINDS) for (let k = (before.finds?.[x.id] ?? 0); k < (f.finds?.[x.id] ?? 0); k++) found.push(x.id);
  const v = viewOf(f, stardustOf(p), await readMonument(season), season, await chainOvertimeSeals());
  return { ...v, ...(found.length ? { found } : {}), ...(overtimeGot ? { overtimeGot } : {}) };
}

export async function chainHatch(slot: number): Promise<{ got: string; rarity: C.Rarity; dupe: number; farm: FarmView }> {
  if (townPending) await chainTrack('send', townSettled, 'earlier town action');
  const season = parts().cfg.season;
  const p = await sendTown([{ op: 'hatch', slot }]);
  const d = dv(p);
  const v = d.getUint16(P.lastHatch, true);
  if (!v) throw new Error('town: the hatch did not happen');
  return { got: variantOf(v - 1), rarity: C.RARITIES[p[P.lastRarity]], dupe: d.getUint16(P.lastDupe, true), farm: viewOf(farmOf(p), stardustOf(p), await readMonument(season), season) };
}

/** for the settings panel: the Profile's address */
export const chainProfileKey = (): PublicKey | null => (chainParts() ? profilePda() : null);

// ---------------- Moon Gift (the daily track) on chain: town.rs do_daily_claim, the same table as the server ----------------
/** Profile: the game day of the last claim + 1 (0 = never) and the claims in all, u16 LE each (after the farm) */
const GIFT = { day: P.farm + FARM_SIZE, n: P.farm + FARM_SIZE + 2 };
/** ms until the next game day (Bangkok midnight), the server's msToTurn */
const msToTurn = (now: number) => V.DAY_MS - ((now - V.CLOCK_EPOCH) % V.DAY_MS);
function giftView(p: Uint8Array, now = Date.now()): DailyView {
  const d = dv(p);
  const n = d.getUint16(GIFT.n, true);
  return {
    day: F.bkDay(now), claimed: d.getUint16(GIFT.day, true) === V.dayOf(now) + 1, n,
    step: giftStep(n), week: giftWeek(n), steps: DAILY_STEPS, gifts: [...DAILY_GIFTS], turnIn: msToTurn(now),
  };
}
/** today's Moon Gift as the wallet's Profile has it */
export async function chainDaily(): Promise<DailyView> {
  return giftView(await readProfile());
}
/** claim it (daily_claim, owner or session key): what it paid, and the view after it. Errors like the server's: "409 …" */
export async function chainDailyClaim(): Promise<DailyClaim> {
  const before = await readProfile();
  const v = giftView(before);
  if (v.claimed) throw new Error("409 today's gift is already claimed");
  const c = parts();
  await c.sendSession([c.ix('daily_claim', [], [c.Rd(c.session.publicKey, true), c.W(profilePda())])]);
  const after = await readProfile();
  const fb = farmOf(before), fa = farmOf(after);
  const got: Gift = {};
  for (const k of ['wood', 'ore', 'crystal'] as const) if (fa.res[k] > fb.res[k]) got[k] = fa.res[k] - fb.res[k];
  if (fa.tickets > fb.tickets) got.ticket = fa.tickets - fb.tickets;
  const sd = stardustOf(after) - stardustOf(before);
  if (sd > 0) got.stardust = sd;
  const swapped = (DAILY_GIFTS[v.step].ticket ?? 0) > 0 && !got.ticket;
  return { ...giftView(after), got, paidStep: v.step, ...(swapped ? { swapped: true as const } : {}) };
}
