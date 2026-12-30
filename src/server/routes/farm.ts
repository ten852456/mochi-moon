// Farm (idle town) API. Rules and numbers: src/sim/farm.ts; design: docs/design/FARM.md.
//   GET  /api/farm?playerId=…        the farm as of now (pending output, runs left, rotation, egg odds)
//   POST /api/farm {playerId, ops}    one visit: a batch of ops, applied in order, all-or-nothing
//   POST /api/farm/hatch {playerId}   hatch the first egg if it has its work-hours
// The server's clock is the only clock. FARM_TIME_SCALE (playtests only) speeds production up.
import { randomInt } from 'node:crypto';
import * as F from '../../sim/farm';
import type { EggKind } from '../../sim/cosmetics';
import { HEROES_BY_ID } from '../../sim/heroes';
import { cleanId, cleanName } from '../game/validate';
import { FEED_CAP, SEASON, db, save, type MonumentRec } from '../store';
import { rankedStartCheck, takeRankedOffer } from './ranked';
import { TOWN_LOOP, crewOf, notInTown, wearsOf } from '../game/roster';
import { allow } from './site';
import { bad, type Res } from '../http/http';
import { ledgerAdd } from '../game/ledger';
import * as V from '../../shared/vault';
import { ev } from './telemetry';

export const FARM_TIME_SCALE = Math.max(1, Math.min(3600, Number(process.env.FARM_TIME_SCALE ?? 1) || 1));
/**
 * FARM_GATE=off turns the arena gate off: any hero may start a run and runs are not counted (the farm itself still
 * works). For a playtest that should not change how the arena plays, and for the legacy security checks.
 */
export const RUN_LIMIT = process.env.FARM_GATE !== 'off';
/** Players the server knew before the farm existed own every hero (owner 2026-11-26). */
const FARM_LAUNCH = Number(process.env.FARM_LAUNCH ?? Date.parse('2026-11-27T00:00:00+07:00'));
const MAX_OPS = 32;
/** new towns per IP per hour (a shared school or home network still fits) */
// Allow a class or office on one Wi-Fi.
const NEW_TOWNS_PER_IP = 100;
export const newTownAllowed = (ip: string) => allow('farmnew:' + ip, NEW_TOWNS_PER_IP, 3_600_000);


export function knownBeforeLaunch(playerId: string): boolean {
  const p = db.players[playerId];
  if (p && p.createdAt < FARM_LAUNCH) return true;
  return Object.values(db.tracks).some((t) => t.playerId === playerId && t.t < FARM_LAUNCH);
}

/** A player's farm; `create` makes one (callers rate-limit creation by IP). */
export function farmOf(playerId: string, now: number, create = true): F.FarmState | null {
  let f = Object.hasOwn(db.farms, playerId) ? db.farms[playerId] : undefined;
  if (!f) {
    if (!create) return null;
    f = db.farms[playerId] = F.newFarm(now, knownBeforeLaunch(playerId));
  }
  seasonTurn(f, now);
  F.rollDay(f, now);
  return f;
}

function monument(season: string): MonumentRec {
  return (db.monuments[season] ??= { points: 0, players: 0 });
}
export const monumentGoal = (m: MonumentRec) => Math.max(F.MONUMENT_GOAL_PER_PLAYER * 10, m.players * F.MONUMENT_GOAL_PER_PLAYER);
/** points counted toward the goal: the ruler's gift (20% of the goal) plus what players poured */
export const monumentPoints = (m: MonumentRec) => Math.round(m.points + F.MONUMENT_SEED * monumentGoal(m));

/**
 * First visit in a new season: last season's pour becomes a fading head start (√-scaled); if the community missed
 * last season's monument goal, the calamity damages one landmark (half output until repaired) — but never the town
 * of a player who poured at least MONUMENT_MIN_PERSONAL. Nothing is wiped.
 */
function seasonTurn(f: F.FarmState, now: number) {
  const from = f.season ?? f.pouredSeason;
  const last = from ? db.monuments[from] : undefined;
  const goalMet = last ? monumentPoints(last) >= monumentGoal(last) : null;
  F.seasonRollover(f, SEASON, goalMet, now, () => F.BUILDING_IDS[randomInt(0, F.BUILDING_IDS.length)]);
}

/** Heroes in this player's unfinished runs (display only: they keep working, owner 2026-12-01). */
function heroesInRun(playerId: string): string[] {
  const out = new Set<string>();
  for (const t of Object.values(db.tracks)) if (t.playerId === playerId && !t.finished && !t.over && t.hero) out.add(t.hero);
  return [...out];
}

/** The farm as the client sees it: stored state plus what is ready to collect right now. */
/** working heroes who wear a Seal: their landmark and Overtime hours */
function overtimeOf(f: F.FarmState, v: V.Vault): [F.Building, { hero: string; hours: number }][] {
  const out: [F.Building, { hero: string; hours: number }][] = [];
  for (const b of F.BUILDING_IDS)
    for (const j of f.jobs[b]) {
      const s = v.seals.find((x) => x.on === j.hero);
      if (s) out.push([b, { hero: j.hero, hours: V.overtimeHours(s) }]);
    }
  return out;
}

export function farmView(f: F.FarmState, playerId: string, now: number) {
  const jobs = Object.fromEntries(
    F.BUILDING_IDS.map((b) => [
      b,
      f.jobs[b].map((j) => {
        const p = F.pending(f, b, j, now, FARM_TIME_SCALE);
        // ms of real time until this job's storage is full (0 = full now)
        const fullIn = p.full ? 0 : Math.ceil((F.storageMs(f, b) - p.used) / p.speed);
        return { hero: j.hero, ready: p.n, fill: Math.round(p.fill * 1000) / 1000, fullIn, fits: F.fits(j.hero, b), mastery: F.masteryOf(f, j.hero, b), ...(j.fast ? { fast: true } : {}) };
      }),
    ]),
  );
  const m = monument(SEASON);
  // Overtime: who adds morning hours, and whether today's are still to come
  const vlt = Object.hasOwn(db.vaults, playerId) ? db.vaults[playerId] : undefined;
  const overtime = vlt ? overtimeOf(f, vlt).map(([b, h]) => ({ b, ...h })) : [];
  return {
    overtime, overtimeReady: !!vlt && vlt.overtimeDay !== f.day && overtime.length > 0,
    v: f.v, now, scale: FARM_TIME_SCALE, runLimit: RUN_LIMIT,
    // the Guild's town: who can work is each hero of the Hero Hall, not each hero type
    ...(TOWN_LOOP ? { crew: crewOf(playerId) } : {}),
    owned: f.owned, usable: F.usableHeroes(f, now), rotation: F.todaysRotation(f, now), inRun: heroesInRun(playerId),
    res: f.res, caps: { wood: F.capOf(f, 'wood'), ore: F.capOf(f, 'ore'), crystal: F.capOf(f, 'crystal') },
    lv: f.lv, slots: Object.fromEntries(F.BUILDING_IDS.map((b) => [b, F.slotsOf(f, b)])), jobs,
    ...(f.damaged ? { damaged: f.damaged } : {}),
    tickets: f.tickets, free: f.free, crafted: f.crafted, runsLeft: F.runsLeft(f), stamps: f.stamps, stampedToday: f.stampDay === F.bkDay(now),
    stardust: db.players[playerId]?.stardust ?? 0, pass: !!f.pass,
    finds: f.finds ?? {}, shinies: f.shinies ?? [], findRolls: f.findRolls ?? 0,
    casualRuns: f.casualRuns ?? 0, casualTicket: !!f.casualTicket,
    eggs: f.eggs.map((e) => ({ kind: F.eggKind(e), min: Math.ceil(F.incMs(e) / 60_000) })), cosmetics: f.cosmetics,
    odds: { 3: F.eggOdds(f, 3), 10: F.eggOdds(f, 10), tower: F.eggOdds(f, 'tower'), boss: F.eggOdds(f, 'boss') },
    // hatching machines: real ms left and in all (the client counts down from `now`)
    machines: F.machineSlots(f).map((m) => (m ? { kind: F.eggKind(m.egg), left: Math.ceil(F.incLeft(m, now, FARM_TIME_SCALE) / FARM_TIME_SCALE), total: Math.ceil(m.ms / FARM_TIME_SCALE) } : null)),
    machineCost: F.machinesOf(f) < F.MACHINES_MAX ? F.MACHINE_COST[F.machinesOf(f)] : null,
    pity: f.pity, pityLeg: f.pityLeg ?? 0, wear: TOWN_LOOP ? wearsOf(playerId) : (f.wear ?? {}),
    headStart: Math.round(F.headStart(f, now) * 1000) / 1000,
    newbie: Math.round(F.newbieBoost(f, now) * 100) / 100,
    ...(f.rollover ? { rollover: f.rollover } : {}),
    monument: {
      season: SEASON, mine: f.pouredSeason === SEASON ? f.poured : 0, points: monumentPoints(m), goal: monumentGoal(m), players: m.players,
      tiers: F.MONUMENT_TIERS.map((x) => Math.round(x * monumentGoal(m))), minPersonal: F.MONUMENT_MIN_PERSONAL,
    },
  };
}

export function handleFarmGet(q: URLSearchParams): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const now = Date.now();
  // a look never creates a record: an unknown player sees the farm they would start with
  const f = farmOf(playerId, now, false) ?? F.newFarm(now, knownBeforeLaunch(playerId));
  return { status: 200, json: { ...farmView(f, playerId, now), stored: Object.hasOwn(db.farms, playerId) } };
}

export function handleFarmOps(body: any, ip: string): Res {
  const playerId = cleanId(body?.playerId);
  const ops = body?.ops;
  if (!playerId || !Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) return bad('bad request');
  if (!allow('farm:' + playerId, 120, 3_600_000)) return bad('too many farm actions, try again later', 429);
  // a new farm record: the IP limit first, so random ids from one IP cannot flood the db
  if (!Object.hasOwn(db.farms, playerId) && !newTownAllowed(ip)) return bad('too many new towns from here, try again later', 429);
  const now = Date.now();
  const f = farmOf(playerId, now)!;
  // all-or-nothing: run the batch on a copy, keep it only if every op worked
  const copy: F.FarmState = structuredClone(f);
  const player = db.players[playerId];
  const stardust0 = player?.stardust ?? 0;
  let stardust = stardust0;
  const ctx: F.OpCtx = { now, scale: FARM_TIME_SCALE, stardust, season: SEASON, rng };
  const poured0 = copy.pouredSeason === SEASON ? copy.poured : 0;
  // mint/burn of this visit (ledger.ts): what collects made, what everything else spent
  const flow: Record<'wood' | 'ore' | 'crystal' | 'tickets', { mint: number; burn: number }> = {
    wood: { mint: 0, burn: 0 }, ore: { mint: 0, burn: 0 }, crystal: { mint: 0, burn: 0 }, tickets: { mint: 0, burn: 0 },
  };
  // Overtime counts the heroes working at the batch's first collect (a hero sent or recalled after it does not change it)
  const vlt = Object.hasOwn(db.vaults, playerId) ? db.vaults[playerId] : undefined;
  let otAt: ReturnType<typeof overtimeOf> | null = null;
  const collected = { wood: 0, ore: 0, crystal: 0 };
  const told: [string, Record<string, string | number>][] = [];
  for (let i = 0; i < ops.length; i++) {
    // only heroes who were already working before this request (a hero sent in the same request earns no morning bonus)
    if (!otAt && vlt && (ops[i] as { op?: unknown })?.op === 'collect') {
      const before = new Set(overtimeOf(f, vlt).map(([b, h]) => `${b}:${h.hero}`));
      otAt = overtimeOf(copy, vlt).filter(([b, h]) => before.has(`${b}:${h.hero}`));
    }
    const before = { ...copy.res, tickets: copy.tickets };
    // the Guild's town sends single heroes ("knight#12"); everything else still goes by hero type
    const crew = TOWN_LOOP && (ops[i] as { op?: unknown })?.op === 'send';
    const types = copy.owned;
    const away = crew ? notInTown(playerId, (ops[i] as { hero?: unknown }).hero) : null;
    if (away) return { status: 409, json: { error: away, at: i } };
    if (crew) copy.owned = crewOf(playerId);
    const r = F.applyOp(copy, ops[i], { ...ctx, stardust });
    copy.owned = types;
    if (typeof r === 'string') return { status: 409, json: { error: r, at: i } };
    stardust -= r.stardust;
    const after = { ...copy.res, tickets: copy.tickets };
    // telemetry (sent only once the whole batch is kept): what this op did, as the server saw it
    const o = ops[i] as F.FarmOp;
    if (o.op === 'collect') for (const k of ['wood', 'ore', 'crystal'] as const) collected[k] += Math.max(0, after[k] - before[k]);
    else if (o.op === 'upgrade') told.push(['town_upgrade', { building: o.b, level: copy.lv[o.b] }]);
    else if (o.op === 'unlock') told.push(['hero_adopt', { n: copy.owned.length, hero: o.hero }]);
    else if (o.op === 'wear') told.push(['dress_save', { hero: o.hero, stardust: r.stardust }]);
    else if (o.op === 'craft') told.push(['ticket_craft', { n: after.tickets - before.tickets }]);
    for (const k of ['wood', 'ore', 'crystal', 'tickets'] as const) {
      const d = after[k] - before[k];
      if (d > 0) flow[k].mint += d;
      else flow[k].burn -= d;
    }
  }
  if (stardust !== (player?.stardust ?? 0)) {
    if (!player) return bad('not enough resources', 409);
    player.stardust = stardust;
    player.updatedAt = now;
  }
  // season monument totals
  const poured = (copy.pouredSeason === SEASON ? copy.poured : 0) - poured0;
  if (poured > 0) {
    const m = monument(SEASON);
    // a player counts toward the goal only once they reach the personal minimum: fake ids pouring 1 wood each
    // cannot raise the goal (security review)
    const total = poured0 + poured;
    if (poured0 < F.MONUMENT_MIN_PERSONAL && total >= F.MONUMENT_MIN_PERSONAL) m.players++;
    m.points += poured;
  }
  for (const k of ['wood', 'ore', 'crystal', 'tickets'] as const) {
    ledgerAdd(k, 'mint', flow[k].mint);
    ledgerAdd(k, 'burn', flow[k].burn);
  }
  ledgerAdd('stardust', 'burn', stardust0 - stardust); // (player.stardust is already the new value here)
  copy.updatedAt = now;
  delete copy.rollover; // the "season ended" note is shown until the player's next action
  // lucky finds of this visit: to the town feed, and back to the client once
  const found = copy.newFinds ?? [];
  delete copy.newFinds;
  for (const id of found) feedPush(playerId, 'find', id);
  // Overtime: on the day's first collect, each working hero who wears a Seal adds its morning hours
  let overtime: Partial<Record<'wood' | 'ore' | 'crystal', number>> | undefined;
  const v = vlt;
  if (otAt && v && v.overtimeDay !== copy.day) {
    for (const [b, h] of otAt) {
      const res = F.RES_OF[b];
      // whole units only (resources are whole numbers): an hour of shrine work is less than 1 crystal, so the shrine
      // gives nothing extra (crystal stays the scarce key)
      // never past the warehouse cap
      const n = Math.max(0, Math.min(Math.floor(h.hours * F.RATE[res] * F.outputMult(b, copy.lv[b])), F.capOf(copy, res) - copy.res[res]));
      if (n <= 0) continue;
      copy.res[res] += n;
      (overtime ??= {})[res] = (overtime[res] ?? 0) + n;
    }
    v.overtimeDay = copy.day;
    if (overtime) {
      for (const [k, n] of Object.entries(overtime)) ledgerAdd(k as 'wood', 'mint', n ?? 0);
      ev('overtime', playerId, { n: Object.values(overtime).reduce((a, b) => a + (b ?? 0), 0) });
    }
  }
  db.farms[playerId] = copy;
  save();
  // a collect that brought something in (the game also sends empty ones before other actions: those say nothing)
  if (collected.wood + collected.ore + collected.crystal > 0) ev('town_collect', playerId, collected);
  for (const [e, props] of told) ev(e, playerId, props);
  return { status: 200, json: { ...farmView(copy, playerId, now), ...(found.length ? { found } : {}), ...(overtime ? { overtimeGot: overtime } : {}) } };
}

export function handleHatch(body: any): Res {
  const playerId = cleanId(body?.playerId);
  if (!playerId) return bad('bad request');
  if (!allow('hatch:' + playerId, 30, 3_600_000)) return bad('too many requests', 429);
  const now = Date.now();
  const slot = body?.slot;
  if (!Number.isInteger(slot) || slot < 0 || slot >= F.MACHINES_MAX) return bad('bad request');
  const f = farmOf(playerId, now, false);
  if (!f) return bad('no egg', 409);
  const inMachine = F.machineSlots(f)[slot];
  const kind = inMachine ? F.eggKind(inMachine.egg) : undefined;
  const r = F.hatch(f, slot, now, FARM_TIME_SCALE, randomInt(0, 1_000_000) / 1_000_000, randomInt(0, 1_000_000) / 1_000_000);
  if (typeof r === 'string') return bad(r, 409);
  ev('egg_hatch', playerId, { kind, rarity: r.rarity, dupe: r.dupe > 0 });
  // a variant already owned pays stardust (it lives on the player record: made now if the player never finished a run,
  // e.g. a Tower egg, so the reward is never lost)
  if (r.dupe) {
    const player = (db.players[playerId] ??= { id: playerId, name: '', stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now });
    player.stardust = (player.stardust ?? 0) + r.dupe;
    player.updatedAt = now;
    ledgerAdd('stardust', 'mint', r.dupe);
  }
  save();
  return { status: 200, json: { got: r.got, rarity: r.rarity, dupe: r.dupe, farm: farmView(f, playerId, now) } };
}

const rng = () => randomInt(0, 2 ** 31) / 2 ** 31;

/** Town feed: rare finds and moonlit heroes (newest last). A find is a "world first" the first time this season. */
export function feedPush(playerId: string, kind: 'find' | 'shiny', id: string) {
  const name = db.players[playerId]?.name ?? cleanName('', playerId);
  const first = kind === 'find' && !db.feed.some((x) => x.kind === 'find' && x.id === id && x.season === SEASON);
  db.feed.push({ t: Date.now(), name, kind, id, season: SEASON, ...(first ? { first: true as const } : {}) });
  if (db.feed.length > FEED_CAP) db.feed.splice(0, db.feed.length - FEED_CAP);
}

export function handleFeed(): Res {
  return { status: 200, json: { rows: db.feed.slice(-30).reverse() } };
}

/** what a new run gets from the gate */
export interface RunStart { mode: F.Mode; shiny: boolean; casualNth?: number }

/**
 * Day 1 of a new run (the server first sees it then). Casual is free; Ranked costs a ticket (the day's free one
 * first). Casual: the hero must be one this player may use today. Ranked (v5.1): any hero offered by the seed the
 * server issued this player (POST /api/ranked/offer), owned or not; the offer is used up once the run starts. A hero at work is called back (it keeps what it made).
 * The run rolls once for a moonlit (shiny) hero. The tutorial run is free. Returns an error response or the start.
 */
export function startRunGate(playerId: string, hero: string, tutorial: boolean, ip: string, asked: F.Mode, seed?: unknown): Res | RunStart {
  if (!HEROES_BY_ID[hero]) return bad('bad hero');
  // the free tutorial run is always casual: the recorded mode is the one actually paid for (security review)
  const mode: F.Mode = tutorial ? 'casual' : asked;
  if (mode === 'ranked') {
    const err = rankedStartCheck(playerId, hero, seed);
    if (err) return { status: 400, json: { error: err, code: 'not_offered' } };
  }
  // gate off: nothing to count (and no town to cap shiny rolls on), so no town record and no shiny roll
  if (!RUN_LIMIT) {
    if (mode === 'ranked') {
      takeRankedOffer(playerId);
      save();
    }
    return { mode, shiny: false };
  }
  const now = Date.now();
  // same per-IP limit as POST /api/farm before a new town record is made (security review: sibling-path parity)
  if (!Object.hasOwn(db.farms, playerId) && !newTownAllowed(ip)) return bad('too many new players from here, try again later', 429);
  const f = farmOf(playerId, now)!;
  if (mode === 'casual' && !F.usableHeroes(f, now).includes(hero)) return { status: 409, json: { error: 'hero locked: unlock it in the Hero Hall or wait for the free rotation', code: 'hero_locked' } };
  let casualNth: number | undefined;
  if (mode === 'ranked') {
    // the day's free ticket is minted as it is used, so mint and burn stay comparable
    const free = f.free > 0;
    if (free) ledgerAdd('tickets', 'mint', 1);
    const err = F.spendRun(f, now);
    if (err) return { status: 409, json: { error: err, code: 'no_tickets' } };
    ledgerAdd('tickets', 'burn', 1);
    ev('ticket_spend', playerId, { mode, free });
  } else {
    F.startCasual(f, now);
    casualNth = f.casualRuns;
  }
  // a working hero keeps working through the run (owner, 2026-12-01: the Arena hero is a build, not a body; the old
  // recall left the slot empty until the next visit and fought the server-drawn Ranked offer and Overtime)
  // one shiny roll per run, at most SHINY_ROLLS_PER_DAY a day (casual runs are free: no unlimited rolls)
  const canRoll = (f.shinyRolls ?? 0) < F.SHINY_ROLLS_PER_DAY;
  if (canRoll) f.shinyRolls = (f.shinyRolls ?? 0) + 1;
  const shiny = canRoll && rng() < F.SHINY_ODDS;
  if (shiny) {
    if (!(f.shinies ??= []).includes(hero)) f.shinies.push(hero);
    feedPush(playerId, 'shiny', hero);
  }
  if (mode === 'ranked') takeRankedOffer(playerId);
  save();
  return { mode, shiny, ...(casualNth ? { casualNth } : {}) };
}

/**
 * The ticket of a Ranked run that a game update closed goes back to the player (POST /api/run/finish, outdated).
 * It lands with the crafted tickets and is never lost to a full bag: it was already paid for.
 */
export function refundRankedTicket(playerId: string): boolean {
  if (!RUN_LIMIT) return false; // gate off: nothing was charged
  const f = farmOf(playerId, Date.now(), false);
  if (!f) return false;
  f.tickets++;
  ledgerAdd('tickets', 'mint', 1);
  save();
  return true;
}

/** A run ended: eggs and tickets by mode. */
export function onRunFinished(playerId: string, wins: number, mode: F.Mode): { eggs: number; kinds: EggKind[]; missed: number; ticket: boolean } {
  const now = Date.now();
  const f = farmOf(playerId, now, false);
  if (!f) return { eggs: 0, kinds: [], missed: 0, ticket: false };
  const r = F.runEnded(f, mode, wins, now);
  if (r.ticket) ledgerAdd('tickets', 'mint', 1);
  if (r.eggs || r.ticket) save();
  return r;
}
