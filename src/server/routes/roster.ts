// The Guild, the Hero Hall and the Training Ground (rules: src/shared/roster.ts). Off unless TOWN_LOOP=on and PICK_MODE=on.
//   GET  /api/roster?playerId=        → RosterView
//   POST /api/roster {playerId, op}   → { roster, farm, got?, call? }
//        op: { op: 'pick', i } | { op: 'hall' } | { op: 'call' } | { op: 'train' | 'rest' | 'star', hero }
//          | { op: 'name', hero, name } | { op: 'wear', hero, look } | { op: 'climb', team } | { op: 'home' }
//          | { op: 'sell', hero, price } | { op: 'unsell', hero } | { op: 'buy', id, price } | { op: 'ritual', hero, from, trait }
import { randomInt } from 'node:crypto';
import * as F from '../../sim/farm';
import { HEROES } from '../../sim/heroes';
import { hashSeed } from '../../sim/rng';
import * as H from '../../shared/heroTower';
import * as G from '../../shared/roster';
import { ritual, RITUAL_COST } from '../../shared/heroRitual';
import { marketOpen, sell } from '../../shared/heroMarket';
import { SHOW_DUST, SHOW_LATER, SHOW_GIFT, keepGoing, showClimb, welcomeFriends } from '../../shared/showcase';
import { SHOWCASE, TOWN_LOOP, dustOf, inArena, moveDust, peek, rosterRec } from '../game/roster';
import { ledgerAdd } from '../game/ledger';
import { cleanId, cleanText, defaultName } from '../game/validate';
import { bad, type Res } from '../http/http';
import { db, save } from '../store';
import { buyHero, marketView, saleId } from './heroMarket';
import { FARM_TIME_SCALE, farmOf, farmView, knownBeforeLaunch, newTownAllowed } from './farm';
import { allow } from './site';

/** the hero types on the Guild's posters: in the showcase's first run only those whose Ultimate is sure to be seen */
const posters = (playerId: string, owned: readonly string[]) => (SHOWCASE && !rosterRec(playerId)?.wins ? owned.filter((t) => !SHOW_LATER.includes(t)) : owned);

const ALL = HEROES.map((h) => h.id);
/** a hero stops their town work (what they made is kept) */
const recall = (f: F.FarmState, hero: string, now: number) =>
  F.applyOp(f, { op: 'recall', hero }, { now, scale: FARM_TIME_SCALE, stardust: 0, season: '', rng: () => randomInt(0, 2 ** 31) / 2 ** 31 });
/** a hero who left for good: what the town remembered of their work */
export function forget(f: F.FarmState, hero: string) {
  if (f.mastery) for (const b of F.BUILDING_IDS) delete f.mastery[F.masteryKey(hero, b)];
}
const newSeed = () => randomInt(0, 2 ** 32 - 1);

/** Pay from the town's resources (false = not enough, nothing taken). */
function pay(f: F.FarmState, cost: Partial<Record<F.Res, number>>): boolean {
  const list = Object.entries(cost) as [F.Res, number][];
  if (list.some(([k, n]) => f.res[k] < n)) return false;
  for (const [k, n] of list) {
    f.res[k] -= n;
    ledgerAdd(k, 'burn', n);
  }
  return true;
}

// ---------- the Tower (src/shared/heroTower.ts) ----------
/** What the player may see of their Tower: the floors whose fight is over, and the fight that is on now (its seed: the browser shows it live). */
function towerView(r: G.Roster, now: number) {
  const c = r.tower?.climb;
  const p = c && H.progress(c, now, FARM_TIME_SCALE);
  return {
    top: r.tower?.top ?? 0, best: r.tower?.best ?? null, runs: r.tower?.runs ?? 0,
    climb: c && p ? {
      at: c.at, team: c.team, floors: c.floors.slice(0, p.done), over: p.over, left: Math.ceil(p.left), loot: H.lootOf(c.floors, p.done, r.tower!.top),
      rest: p.rest,
      now: !p.over && !p.rest ? { n: c.floors[p.done].n, s: c.floors[p.done].s, gone: Math.floor(p.gone), speed: H.fightSpeed(FARM_TIME_SCALE) } : null,
      /** its fights can still be shown (same rules as today's) */
      show: c.v === H.HERO_TOWER_V,
    } : null,
  };
}
/** One job at a time: why this hero cannot start something new now, or null. (The Arena takes rookies only, everything else here trained heroes.) */
function busy(r: G.Roster, f: F.FarmState, h: G.Hero | undefined): string | null {
  const d = h && G.doing(r, h, { arena: false, work: !!F.heroBusy(f, G.keyOf(h)) });
  return d ? G.BUSY[d] : null;
}
/** Three trained heroes set off. Returns why not, or null. */
function startClimb(r: G.Roster, f: F.FarmState, keys: unknown, now: number): string | null {
  if (!Array.isArray(keys) || keys.length !== H.TEAM || new Set(keys).size !== H.TEAM) return 'bad op';
  if (r.tower?.climb) return 'a team is in the Tower';
  const team = keys.map((k) => G.heroAt(r, k));
  if (team.some((h) => !h)) return 'hero not owned';
  if (team.some((h) => !h!.st)) return 'hero not trained yet';
  for (const h of team as G.Hero[]) {
    const no = busy(r, f, h);
    if (no) return no;
  }
  const climbers = (team as G.Hero[]).map(H.climberOf);
  r.tower = { top: 0, runs: 0, ...r.tower, climb: { v: H.HERO_TOWER_V, at: now, team: climbers, floors: (SHOWCASE ? showClimb : H.climb)(climbers, newSeed()) } };
  r.tower.runs++;
  return null;
}
/** The team comes home (early or done) with what the finished floors gave. */
function endClimb(r: G.Roster, f: F.FarmState, playerId: string, now: number): { floor: number; loot: H.Loot; record: boolean; missed: number } | string {
  const c = r.tower?.climb;
  if (!c) return 'no team in the Tower';
  const { done } = H.progress(c, now, FARM_TIME_SCALE);
  const loot = H.lootOf(c.floors, done, r.tower!.top);
  for (const k of ['wood', 'ore', 'crystal'] as const) {
    const n = Math.max(0, Math.min(loot[k] ?? 0, F.capOf(f, k) - f.res[k]));
    f.res[k] += n;
    if (n) ledgerAdd(k, 'mint', n);
  }
  if (loot.stardust) {
    moveDust(playerId, loot.stardust, now);
    ledgerAdd('stardust', 'mint', loot.stardust);
  }
  let missed = 0;
  for (const kind of loot.eggs ?? []) {
    if (f.eggs.length < F.NEST) f.eggs.push({ h: 0, need: 0, from: now, kind });
    else missed++;
  }
  const best = H.bestOf(c, done);
  const record = !!best && (!r.tower!.best || H.byBest(best, r.tower!.best) < 0);
  if (best && record) r.tower!.best = best;
  r.tower!.top = Math.max(r.tower!.top, best?.floor ?? 0);
  delete r.tower!.climb;
  return { floor: best?.floor ?? 0, loot, record, missed };
}
const BOARD = 50;
/** The best team of every player: highest floor, then the shortest time, then most heroes standing. */
export function handleHeroBoard(q: URLSearchParams): Res {
  if (!TOWN_LOOP) return bad('not found', 404);
  const me = cleanId(q.get('playerId'));
  const all = Object.entries(db.rosters).flatMap(([id, r]) => (r.tower?.best ? [{ id, best: r.tower.best }] : []))
    .sort((a, b) => H.byBest(a.best, b.best));
  const row = (x: (typeof all)[number], i: number) => ({ rank: i + 1, name: db.players[x.id]?.name || defaultName(x.id), best: x.best, ...(x.id === me ? { me: true as const } : {}) });
  const at = all.findIndex((x) => x.id === me);
  return { status: 200, json: { total: all.length, rows: all.slice(0, BOARD).map(row), mine: at >= 0 ? row(all[at], at) : null } };
}
export type HeroBoardView = { total: number; rows: { rank: number; name: string; best: H.Best; me?: true }[]; mine: { rank: number; name: string; best: H.Best; me?: true } | null };

function view(playerId: string, f: F.FarmState, now: number) {
  const r = peek(playerId, posters(playerId, f.owned), now);
  G.refill(r, now, FARM_TIME_SCALE);
  G.train(r, now, FARM_TIME_SCALE);
  const away = inArena(playerId);
  const run = away ? db.pickRuns[playerId].run : null;
  return {
    heroes: r.heroes, now, speed: FARM_TIME_SCALE, cap: G.capOf(r), next: G.HALL[r.hall + 1] ?? null,
    picks: r.picks, nextPickIn: G.nextPickIn(r, now, FARM_TIME_SCALE), offer: r.offer,
    got: r.got, runs: r.runs, wins: r.wins, tower: towerView(r, now), five: !!r.five, sold: r.sold ?? [], ...(SHOWCASE ? { showcase: true as const } : {}),
    arena: run ? { hero: away!, round: run.round, wins: run.wins } : null,
    call: { cost: G.callCost(f.owned.length), odds: G.callOdds(ALL, f.owned, F.bkDay(now)) },
  };
}
export type RosterView = ReturnType<typeof view>;

export function handleRosterGet(q: URLSearchParams): Res {
  if (!TOWN_LOOP) return bad('not found', 404);
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const now = Date.now();
  return { status: 200, json: view(playerId, farmOf(playerId, now, false) ?? F.newFarm(now, knownBeforeLaunch(playerId)), now) };
}

/** GET /api/roster/market: the trader's heroes of today and what other players sell */
export function handleHeroMarket(q: URLSearchParams): Res {
  if (!TOWN_LOOP) return bad('not found', 404);
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const now = Date.now();
  const r = peek(playerId, [], now);
  return marketOpen(r) ? { status: 200, json: marketView(playerId, r, now) } : bad('the Market is closed', 409);
}

export function handleRosterOp(raw: unknown, ip: string): Res {
  if (!TOWN_LOOP) return bad('not found', 404);
  const body = (raw && typeof raw === 'object' ? raw : {}) as { playerId?: unknown; op?: { op?: unknown; i?: unknown; hero?: unknown; name?: unknown; look?: unknown; team?: unknown; price?: unknown; id?: unknown; from?: unknown; trait?: unknown } | null };
  const playerId = cleanId(body.playerId);
  const op = body.op;
  if (!playerId || !op || typeof op !== 'object') return bad('bad request');
  if (!allow('roster:' + playerId, 120, 3_600_000)) return bad('too many farm actions, try again later', 429);
  if (!Object.hasOwn(db.farms, playerId) && !newTownAllowed(ip)) return bad('too many new towns from here, try again later', 429);
  const now = Date.now();
  const f = farmOf(playerId, now)!;
  const r = peek(playerId, posters(playerId, f.owned), now);
  G.train(r, now, FARM_TIME_SCALE);
  const extra: { got?: string; call?: string; market?: ReturnType<typeof marketView>; climbed?: Exclude<ReturnType<typeof endClimb>, string> } = {};
  if (op.op === 'pick') {
    const h = G.takeOffer(r, op.i, posters(playerId, f.owned), newSeed(), now, FARM_TIME_SCALE);
    if (typeof h === 'string') return bad(h, h === 'bad op' ? 400 : 409);
    extra.got = G.keyOf(h);
    // a town from before the Guild: its workers were hero types; they go home and keep what they made
    for (const j of F.BUILDING_IDS.flatMap((b) => f.jobs[b]))
      if (!j.hero.includes('#')) recall(f, j.hero, now);
  } else if (op.op === 'hall') {
    const next = G.HALL[r.hall + 1];
    if (!next) return bad('max level', 409);
    if (!pay(f, next.cost)) return bad('not enough resources', 409);
    r.hall++;
  } else if (op.op === 'call') {
    if (!r.runs) return bad('finish an Arena run first', 409);
    const odds = G.callOdds(ALL, f.owned, F.bkDay(now));
    if (!odds.length) return bad('already owned', 409);
    const cost = G.callCost(f.owned.length);
    const player = db.players[playerId];
    if (cost > (player?.stardust ?? 0)) return bad('not enough resources', 409);
    if (cost) {
      player.stardust = (player.stardust ?? 0) - cost;
      player.updatedAt = now;
      ledgerAdd('stardust', 'burn', cost);
    }
    extra.call = G.rollCall(odds, randomInt(0, 2 ** 31) / 2 ** 31);
    f.owned.push(extra.call);
  } else if (op.op === 'train') {
    const no = busy(r, f, G.heroAt(r, op.hero)) ?? G.startTraining(r, op.hero, now);
    if (no) return bad(no, 409);
  } else if (op.op === 'rest') {
    const h = G.heroAt(r, op.hero);
    if (h?.at === undefined) return bad('hero not in training', 409);
    delete h.at;
  } else if (op.op === 'star') {
    const h = G.heroAt(r, op.hero);
    if (h && G.starReady(h) && !pay(f, G.STAR_COST[h.st + 1])) return bad('not enough resources', 409);
    const no = G.starUp(r, op.hero, newSeed());
    if (no) return bad(no, 409);
  } else if (op.op === 'climb') {
    const no = startClimb(r, f, op.team, now);
    if (no) return bad(no, no === 'bad op' ? 400 : 409);
  } else if (op.op === 'home') {
    const done = endClimb(r, f, playerId, now);
    if (typeof done === 'string') return bad(done, 409);
    extra.climbed = done;
  } else if (op.op === 'name') {
    const h = G.heroAt(r, op.hero);
    if (!h) return bad('hero not owned', 409);
    if (!h.st) return bad('hero not trained yet', 409);
    const name = cleanText(op.name, G.NAME_MAX);
    if (name) h.name = name;
    else delete h.name;
  } else if (op.op === 'wear') {
    // the Dressing Room's own rules (sim/farm.ts), on a copy of the town where this one hero stands for their type
    const h = G.heroAt(r, op.hero);
    if (!h) return bad('hero not owned', 409);
    const player = db.players[playerId];
    const room: F.FarmState = { ...structuredClone(f), owned: [h.t], wear: { [h.t]: G.wearOf(h) }, cosmetics: [...f.cosmetics, ...Object.values(h.w0 ?? {})] };
    const done = F.applyOp(room, { op: 'wear', hero: h.t, look: op.look as Record<string, never> }, { now, scale: FARM_TIME_SCALE, stardust: player?.stardust ?? 0, season: '', rng: () => 0 });
    if (typeof done === 'string') return bad(done, 409);
    h.w = room.wear?.[h.t] ?? {};
    if (done.stardust) {
      player.stardust = (player.stardust ?? 0) - done.stardust;
      player.updatedAt = now;
      ledgerAdd('stardust', 'burn', done.stardust);
    }
  } else if (op.op === 'sell' || op.op === 'unsell' || op.op === 'buy') {
    if (!marketOpen(r)) return bad('the Market is closed', 409);
    if (op.op === 'buy') {
      const got = buyHero(playerId, r, op.id, op.price, now);
      if (typeof got === 'string') return bad(got, 409);
      extra.got = G.keyOf(got);
    } else if (op.op === 'sell') {
      const no = busy(r, f, G.heroAt(r, op.hero)) ?? sell(r, op.hero, op.price, saleId(), now);
      if (no) return bad(no, 409);
    } else {
      const h = G.heroAt(r, op.hero);
      if (!h?.sale) return bad('hero is not for sale', 409);
      delete h.sale;
    }
  } else if (op.op === 'ritual') {
    if (!r.five) return bad('the Ritual is closed', 409);
    if (dustOf(playerId) < RITUAL_COST) return bad('not enough resources', 409);
    const from = op.from as string;
    const no = busy(r, f, G.heroAt(r, op.hero)) ?? busy(r, f, G.heroAt(r, from)) ?? ritual(r, op.hero, from, op.trait);
    if (no) return bad(no, no === 'bad op' ? 400 : 409);
    forget(f, from);
    moveDust(playerId, -RITUAL_COST, now);
    ledgerAdd('stardust', 'burn', RITUAL_COST);
  } else return bad('bad request');
  if (SHOWCASE && keepGoing(r, f)) moveDust(playerId, Math.max(0, SHOW_DUST - dustOf(playerId)), now);
  r.t = f.updatedAt = now;
  db.rosters[playerId] = r;
  save();
  if (op.op === 'sell' || op.op === 'unsell' || op.op === 'buy') extra.market = marketView(playerId, r, now);
  return { status: 200, json: { roster: view(playerId, f, now), farm: farmView(f, playerId, now), ...extra } };
}

/** The hero goes into the Arena: only a rookie, and not one who works in town now. Returns why not, or null. */
export function enterArena(playerId: string, key: string): string | null {
  const now = Date.now();
  const r = rosterRec(playerId);
  const h = r && G.heroAt(r, key);
  const f = farmOf(playerId, now, false);
  if (!h || !f) return 'hero not owned';
  if (h.st) return 'hero already trained';
  return busy(r, f, h);
}

/** The hero's run is over (server only): trained or gone, and the run's stardust and egg. */
export function leaveArena(playerId: string, key: string, won: boolean, wins: number, build: Parameters<typeof G.endRun>[3]): { stardust: number; eggs: number } {
  const now = Date.now();
  const r = rosterRec(playerId);
  const f = farmOf(playerId, now, false);
  if (!r || !f || !G.endRun(r, key, won, build, newSeed())) return { stardust: 0, eggs: 0 };
  r.t = now;
  if (!won) forget(f, key);
  if (SHOWCASE && won && r.wins === 1) {
    welcomeFriends(r);
    for (const k of ['wood', 'ore', 'crystal'] as const) f.res[k] += SHOW_GIFT[k];
    moveDust(playerId, SHOW_GIFT.stardust, now);
  }
  const stardust = wins * G.DUST_PER_WIN;
  if (stardust) {
    moveDust(playerId, stardust, now);
    ledgerAdd('stardust', 'mint', stardust);
  }
  return { stardust, eggs: F.eggsFor(f, wins, now) };
}
