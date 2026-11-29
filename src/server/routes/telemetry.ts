// v5.1 telemetry (build plan task 16; design: claude.ai doc "v5.1 Core loop", "First playable prototype → Telemetry").
// The server logs what it sees (no browser involved): Seal claims / equips, Saves replaced, Tower climbs and their
// setup, crafts, Cracks, glows and market trades. GET /api/admin/v51 turns the event log into the playtest numbers,
// plus the stock of every currency now and per day (db.stock, written every hour).
import { bkDay } from '../../sim/farm';
import { HEROES_BY_ID } from '../../sim/heroes';
import { bad, type Res } from '../http/http';
import { db, save } from '../store';
import { logEvent, readEventsFor, type EventRow } from './site';

const STOCK_DAYS = 60;
/** a Tower loss followed by an Arena fight within this long counts as "the Tower sent them back to the Arena" */
const BACK_TO_ARENA_MS = 15 * 60_000;

/** a server event: name, player, a few short props */
export function ev(e: string, p: string, props: Record<string, string | number | boolean | undefined> = {}) {
  const row: EventRow = { e, t: Date.now(), p: p.slice(0, 64) };
  for (const [k, x] of Object.entries(props)) if (x !== undefined) row[k] = typeof x === 'string' ? x.slice(0, 120) : x;
  logEvent(row);
}

/** how much of every currency exists right now (players, towns, stores) */
export function stockNow() {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + (Number(b) || 0), 0);
  const players = Object.values(db.players);
  const farms = Object.values(db.farms);
  const vaults = Object.values(db.vaults);
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
  return {
    players: players.length,
    stardust: sum(players.map((p) => p.stardust)),
    stardustMedian: med(players.map((p) => p.stardust)),
    wood: sum(farms.map((f) => f.res.wood)),
    ore: sum(farms.map((f) => f.res.ore)),
    crystal: sum(farms.map((f) => f.res.crystal)),
    crystalMedian: med(farms.map((f) => f.res.crystal)),
    tickets: sum(farms.map((f) => f.tickets)),
    moonstoneBound: sum(vaults.map((v) => v.moonstone?.bound ?? 0)),
    moonstoneTradable: sum(vaults.map((v) => v.moonstone?.tradable ?? 0)),
    seals: sum(vaults.map((v) => v.seals?.length ?? 0)),
    stashMedian: med(vaults.map((v) => v.seals?.length ?? 0)),
    kit: sum(vaults.map((v) => v.kit?.length ?? 0)),
    rations: sum(vaults.map((v) => v.supplies?.ration ?? 0)),
    spareHearts: sum(vaults.map((v) => v.supplies?.spareHeart ?? 0)),
    savesMedian: med(vaults.map((v) => Object.keys(v.saves ?? {}).length)),
    testMoney: sum(vaults.map((v) => v.testBalance ?? 0)),
    listings: db.market.listings.length,
  };
}

/** today's stock row (called every hour and by the admin page) */
export function recordStock() {
  const day = bkDay(Date.now());
  db.stock[day] = stockNow();
  const days = Object.keys(db.stock).sort();
  for (const d of days.slice(0, Math.max(0, days.length - STOCK_DAYS))) delete db.stock[d];
  save();
}

/** GET /api/admin/v51?days=14: the v5.1 playtest numbers */
export function adminV51(q: URLSearchParams): Res {
  const n = Math.max(1, Math.min(60, Number(q.get('days')) || 14));
  if (!Number.isFinite(n)) return bad('bad days');
  const evs = readEventsFor(n);
  const count = (e: string, f: (x: EventRow) => boolean = () => true) => evs.filter((x) => x.e === e && f(x)).length;
  // Tower
  const climbs = evs.filter((x) => x.e === 'tower_climb');
  const counted = climbs.filter((x) => x.counted);
  const reached = counted.map((x) => Number(x.reached) || 0).sort((a, b) => a - b);
  const fights = evs.filter((x) => x.e === 'fight' && x.p).sort((a, b) => a.t - b.t);
  // a loss counts once its 15 minutes to come back have passed
  const losses = climbs.filter((x) => (Number(x.reached) || 0) < 20 && x.t <= Date.now() - BACK_TO_ARENA_MS);
  const backToArena = losses.filter((c) => fights.some((f) => f.p === c.p && f.t > c.t && f.t - c.t <= BACK_TO_ARENA_MS)).length;
  // setup changes: a player's climb whose team, order, Finisher or supply rule differs from their climb before
  const byPlayer = new Map<string, EventRow[]>();
  for (const c of climbs) if (c.p) byPlayer.set(c.p as string, [...(byPlayer.get(c.p as string) ?? []), c]);
  let pairs = 0;
  let changed = 0;
  for (const list of byPlayer.values()) {
    list.sort((a, b) => a.t - b.t);
    for (let i = 1; i < list.length; i++) {
      pairs++;
      if (list[i].setup !== list[i - 1].setup) changed++;
    }
  }
  // hero pick share by mode (finished runs)
  const picks: Record<string, Record<string, number>> = { ranked: {}, casual: {} };
  for (const r of evs.filter((x) => x.e === 'run_end' && typeof x.hero === 'string' && HEROES_BY_ID[x.hero as string])) {
    const m = r.mode === 'ranked' ? 'ranked' : 'casual';
    picks[m][r.hero as string] = (picks[m][r.hero as string] ?? 0) + 1;
  }
  // Moonstone: sold to the market / Cracked / burned on glows (pieces)
  const moon = {
    sold: count('market', (x) => x.op === 'sellNow' && x.key === 'moonstone') + count('market', (x) => x.op === 'buyNow' && x.key === 'moonstone' && x.from === 'player'),
    cracks: count('crack'),
    glows: count('glow'),
  };
  recordStock();
  return {
    status: 200,
    json: {
      days: n,
      seals: { claims: count('seal_claim'), equips: count('seal_equip'), savesKept: count('save_keep'), savesReplaced: count('save_keep', (x) => !!x.replaced) },
      tower: {
        climbs: climbs.length, counted: counted.length, practice: climbs.length - counted.length,
        medianFloor: reached.length ? reached[Math.floor(reached.length / 2)] : 0,
        f20: counted.filter((x) => (Number(x.reached) || 0) >= 20).length,
        lossesBackToArena15min: losses.length ? Math.round((100 * backToArena) / losses.length) : null,
        setupChangedShare: pairs ? Math.round((100 * changed) / pairs) : null,
      },
      crafts: Object.fromEntries(['kit1', 'kit2', 'ration', 'spareHeart'].map((k) => [k, count('craft', (x) => x.item === k)])),
      cracks: { steps: count('crack'), ok: count('crack', (x) => !!x.ok), bright: count('crack', (x) => !!x.bright) },
      market: { trades: count('market'), sellNow: count('market', (x) => x.op === 'sellNow'), buys: count('market', (x) => x.op === 'buyNow'), listed: count('market', (x) => x.op === 'list') },
      moonstone: moon,
      picks,
      stockNow: db.stock[bkDay(Date.now())],
      stock: Object.entries(db.stock).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-n).map(([day, s]) => ({ day, ...s })),
    },
  };
}
