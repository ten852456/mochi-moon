// JSON-file store (data/db.json). Fine for one Railway replica; swap for Postgres/Redis later.
// Every collection has a cap so the file cannot grow without bound, and a failed write never stops the server.
import type { Roster } from '../shared/roster';
import type { EggKind } from '../sim/cosmetics';
import { readFileSync } from 'node:fs';
import { type FileHandle, mkdir, open, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { simCarries } from '../sim/combat';
import type { Build, Line } from '../sim/types';
import { EVENT_KINDS, type DailyEvent, type EventKind } from '../sim/events';
import { isEventKind, type EventPaid } from '../shared/eventReward';
import { PICK_VERSION, type Team } from '../sim/pick/board';
import type { PickRun } from '../sim/pick/run';
import type { LastChoice } from './game/validate';
import type { FarmState } from '../sim/farm';
import type { Kit, Seal, SealOffer, Vault } from '../shared/vault';
import type { BadgeId, TierId, TitleId } from '../shared/rank';

export const ROOT = resolve(import.meta.dirname, '../..');
export const DATA_DIR = process.env.DATA_DIR ?? join(ROOT, 'data');
const DB_FILE = join(DATA_DIR, 'db.json');

/** Caps (oldest entries go first). */
export const PER_DAY_CAP = 300;
/** Moon Sprint builds have their own opponent pool, so their own cap per day (never evicting a Classic build) */
export const SPRINT_PER_DAY_CAP = 150;
export const FIGHT_CAP = 2000;
export const TRACK_CAP = 5000;
export const RUN_CAP = 5000;
export const PLAYER_CAP = 20000;
/** Pick mode (routes/pick.ts): open runs, one per player, and saved boards per round */
export const PICK_RUN_CAP = 2000;
export const PICK_TEAMS_PER_ROUND = 60;

/** Leaderboard season; bump the env var to start a new season (old runs stay in profiles). */
export const SEASON = (process.env.SEASON ?? 's1').slice(0, 16);
/**
 * The Tower board's key in db.towerBoard: Tower v2 (the team against monsters) scores on its own board, so v1 relay
 * scores from the same season never mix with it (Codex review 2026-12-01). Bump the suffix when the climb rules change.
 */
/** Tower equipment replaces Kit (docs/design/TOWER_GEAR.md). Off until every part of it is merged. */
export const GEAR_ON = process.env.TOWER_GEAR === 'on';
/** rules 3 floors score on their own board: their results do not compare with rules 2 */
/** tower fight v3 (2026-12-24: harder floors) scores on fresh boards: `@v2.2` with Kit, `@v3.1` with equipment */
export const TOWER_BOARD = `${SEASON}@v${GEAR_ON ? '3.1' : '2.2'}`;

export type BotTier = 'easy' | 'normal' | 'hard';

export interface Snapshot {
  id: string;
  runId: string;
  /** owner's player id when the client sent one (never returned by the API) */
  playerId?: string;
  name: string;
  day: number;
  build: Build;
  rating: number;
  v: number;
  defWins: number;
  defLosses: number;
  createdAt: number;
  /** the build's hero is moonlit (shiny): opponents see it */
  shiny?: true;
}
/**
 * One fight a player's saved build fought for them while they were away (routes/defense.ts). Display only: the
 * other side's display name and hero (what a leaderboard row shows), never its player id or build.
 */
export interface DefenseEntry {
  /** the owner's count of results when this one was added (results after the owner's `seen` count are new) */
  n: number;
  t: number;
  /** the owner's build won (the attacker lost) */
  won: boolean;
  /** run day of the fight, and the hero of the owner's build */
  day: number;
  hero: string;
  /** the attacker: display name and hero */
  opp: string;
  oppHero: string;
  /**
   * the attacker's saved build of that day (its snapshot id), kept for a rematch (routes/duel.ts). Server-only: never
   * sent. The build itself can be evicted any time; then there is no rematch.
   */
  snap?: string;
  /** the owner used this entry's one rematch */
  re?: true;
}
/**
 * A player's Moon Duel record (routes/duel.ts): one counted duel per Bangkok day, the count of duel days, and
 * the day's practice count. Outside the Arena: nothing here enters a run or a Ranked fight.
 */
export interface DuelRec {
  /** Bangkok day (YYYY-MM-DD) of the last counted duel ('' = none yet: only rematches so far), and whether it was won */
  day: string;
  won: boolean;
  /** days with a counted duel, in all (a missed day pauses it; records from before 2026-12-12 counted days in a row) */
  streak: number;
  /** counted duels won / not won, all time */
  wins: number;
  losses: number;
  /** practice duels and rematches run on `pDay` (PRACTICE_PER_DAY a day) */
  pDay: string;
  practice: number;
  t: number;
}
/**
 * A player's Moon Gift record (routes/daily.ts, src/shared/daily.ts): the Bangkok day of the last claim and how many
 * claims in all (the track's step). Town economy only: nothing here enters a run or a Ranked fight.
 */
export interface DailyRec {
  /** Bangkok day (YYYY-MM-DD) of the last claim */
  day: string;
  /** claims in all (never reset: a missed day only pauses the track) */
  n: number;
  t: number;
}
/**
 * A player's Daily Event reward record (routes/event.ts, src/shared/eventReward.ts): the game day of the last reward
 * and the event kinds collected (badges, never reset). Outside the Arena: nothing here enters a fight.
 */
export interface EventRewardRec {
  /** game day (shared/vault.ts dayOf) of the last paid reward */
  day: number;
  kinds: EventKind[];
  /** rewards paid in all */
  n: number;
  t: number;
}
/** A player's defense record. Kept per owner: the saved build itself can be evicted (PER_DAY_CAP) or replaced. */
export interface DefenseRec {
  /** every win / loss recorded for this owner, and how many of them the owner has been shown */
  wins: number;
  losses: number;
  seenWins: number;
  seenLosses: number;
  /** the latest results, oldest first (at most DEFENSE_LOG_CAP) */
  log: DefenseEntry[];
  /** when it last changed (the cap drops the longest-untouched records first) */
  t: number;
}
export const DEFENSE_LOG_CAP = 20;
export interface FightRec {
  id: string;
  day: number;
  seed: number;
  a: { name: string; build: Build };
  b: { name: string; build: Build; ai: boolean; tier?: BotTier };
  winner: number;
  /** combat version the fight was simulated with */
  v: number;
  createdAt: number;
  /** the Daily Event the fight was fought under (src/sim/events.ts): replays apply it the same way */
  event?: DailyEvent;
}
/** What the server saw of a run while it was being played: opponents met and result per day. */
export interface RunTrack {
  playerId?: string;
  /** the run's hero, bound on its first fight (sim v15) */
  hero?: string;
  /** the build of the last day fought, the day, and the least net gold the run has spent on builds so far (sim v15) */
  build?: Build;
  spent?: number;
  /** extra skill slots the run has paid for so far */
  paidSlots?: number;
  /** marks paid as moon wishes so far, and the last chance's free mark if used (sim v18 ledger) */
  wishMarks?: number;
  freeMarks?: number;
  /** per last-chance way (validate.ts wayKey): its own running spend, paid slots and marks */
  ledger?: Record<string, { spent: number; paidSlots: number; wishMarks: number; freeMarks: number }>;
  /** the last chance's choice, once the builds have shown which one it was */
  lastChoice?: LastChoice;
  name: string;
  /** opponent snapshot ids and opponent run ids already met in this run (no repeats) */
  snaps: string[];
  opps: string[];
  /** day → 1 won, 0 lost/draw (a retried fight on the same day overwrites) */
  days: Record<string, 0 | 1 | 2>;
  /** 'casual' (free) or 'ranked' (a ticket); runs from before the modes have none and count as ranked */
  mode?: 'casual' | 'ranked';
  /**
   * the run rules (src/sim/rules.ts), written on the run's first fight and never read from the client again: only a
   * Moon Sprint run has the mark (Casual only); none = Classic
   */
  rules?: 'sprint';
  /** the Daily Event of the day the run started (src/sim/events.ts), written on its first fight: Casual runs only */
  event?: DailyEvent;
  /** when the run's first fight was (ms): the run_end event carries the run's length from it */
  t0?: number;
  /** this run's hero is moonlit (shiny): rolled by the server when the run started */
  shiny?: true;
  /** which casual run of the day this was (stardust tapers) */
  casualNth?: number;
  /** day 1 was the guided-tutorial fight (a training bot): it counts for the run, but earns no stardust or rating */
  tutorial?: true;
  /** run state mirrored on the server with the game's own rules (run.ts): HP, last chance used, run over */
  hp?: number;
  ghost?: boolean;
  over?: boolean;
  /** the run's rating, kept on the server (the client's value is never trusted) */
  rating?: number;
  /** set when POST /api/run/finish recorded this run */
  finished?: number;
  /**
   * RUN_VERSION of the server that last ran a fight of this run (none: a record from before this field, read as
   * the version recordRunVersion works out from its date). When the game moves to a run version that does not carry it (src/shared/runVersion.ts)
   * the run takes no more fights and is closed with POST /api/run/finish { outdated: true }.
   */
  rv?: number;
  /**
   * Server-only seed of the run's relic offers (sim v17, security review): crypto random, made on the run's first fight,
   * never sent. Each relic day's 3 offers are rollRelicOffer(relicSeed, hero, day, owned); the client only gets the
   * offer itself (fight response `nextRelics`). First step of docs/ops/SERVER_RUN.md (the server owns the run's seed).
   */
  relicSeed?: number;
  t: number;
}
export interface FinishedRun {
  runId: string;
  playerId: string;
  name: string;
  hero: string;
  /** main line of the build (runs finished before sim v12 have an old `arch` field instead and no line) */
  line?: Line;
  wins: number;
  losses: number;
  day: number;
  build: Build;
  stardust: number;
  /** wins the client claimed were more than the server saw */
  capped?: boolean;
  /** casual runs stay off the leaderboard; none = ranked (runs from before the modes) */
  mode?: 'casual' | 'ranked';
  /** a Moon Sprint run (none = Classic) */
  rules?: 'sprint';
  season: string;
  finishedAt: number;
  /** v5.1 run-end receipt, kept so a retried /finish shows it again: line rank gained, Save kept, the Seal offer */
  /** and the eggs the run laid (types), and the ones the full bag could not take; a light core (Tower equipment) */
  receipt?: { lineRank?: number; saved?: true; seal?: SealOffer; lightCore?: true; eggKinds?: EggKind[]; eggsMissed?: number; outdated?: true; refund?: true; eggs?: number; ticket?: true; eventReward?: EventPaid };
  /** Moon Points this Ranked run moved (game/rank.ts MoonResult), kept for a retried /finish */
  moon?: { before: number; after: number; delta: number; base: number; mult: number; checkpoint: number; up?: unknown; frame?: TierId };
}
export interface Player {
  id: string;
  name: string;
  stardust: number;
  runs: number;
  wins: number;
  losses: number;
  /** copy of the best finished run (kept even when the run itself is evicted) */
  best?: Pick<FinishedRun, 'runId' | 'hero' | 'wins' | 'losses' | 'day' | 'finishedAt'>;
  /** runs that reached the win target, and the longest win streak inside one run (profile stats; any mode) */
  tenWins?: number;
  bestStreak?: number;
  /** Moon Points this season (game/rank.ts, src/shared/rank.ts); another season's record counts as none */
  moon?: MoonRec;
  /** name card look: the title picked ('' = none, missing = the best earned) and up to 3 badges (missing = the first earned) */
  title?: TitleId | '';
  badges?: BadgeId[];
  createdAt: number;
  updatedAt: number;
}
export interface MoonRec {
  season: string;
  pts: number;
  /** the season's best points: its tier start is the checkpoint */
  peak: number;
  /** Ranked runs counted this season */
  runs: number;
  /** name-plate frames won this season (a tier's first time) */
  frames: TierId[];
  /** when pts last changed (board tie-break: who got there first) */
  t: number;
  /** the MOON_START it was made under; a record without one (or from before MOON_START) does not count */
  since?: number;
}
/** One player's pick mode run (routes/pick.ts). The server holds all of it; the player only gets a view without the seed */
export interface PickRec {
  id: string;
  /** PICK_VERSION it was started with */
  v: number;
  /** actions done so far: every request names it, so a repeated or late one changes nothing */
  n: number;
  run: PickRun;
  /** the player's own hero who fights it (game/roster.ts), "knight#12" */
  hero?: string;
  /** saved boards already met */
  met: string[];
  t: number;
}
/** A board that fought its round, for other players to meet. The player id is server-only. */
export interface PickTeam {
  id: string;
  v: number;
  playerId: string;
  name: string;
  round: number;
  wins: number;
  team: Team;
  t: number;
}
export interface Db {
  /** playerId → pick mode run (routes/pick.ts) */
  pickRuns: Record<string, PickRec>;
  /** playerId → their heroes, Hero Hall and Guild picks (routes/roster.ts) */
  rosters: Record<string, Roster>;
  /** pick mode boards other players can meet, oldest first */
  pickTeams: PickTeam[];
  snapshots: Snapshot[];
  fights: FightRec[];
  tracks: Record<string, RunTrack>;
  runs: FinishedRun[];
  players: Record<string, Player>;
  /** playerId → time it used its one guided-tutorial fight (day 1 vs a training AI) */
  tutorials: Record<string, number>;
  /** playerId → idle town (src/sim/farm.ts, docs/design/FARM.md) */
  farms: Record<string, FarmState>;
  /** playerId → account store for idle items: Seals, Saves, Kit, supplies, Moonstone, line rank (src/shared/vault.ts) */
  vaults: Record<string, Vault>;
  /** playerId → the Ranked offer seed the server issued, kept until a Ranked run starts with it (routes/ranked.ts) */
  rankedOffers: Record<string, { seed: number; t: number }>;
  /**
   * playerId → the secret relic seed of this player's next Moon Sprint (routes/sprint.ts): a Sprint offers a relic on
   * day 1, before the run's first fight, so the server deals that offer first and keeps the seed until the run starts
   */
  sprintStarts: Record<string, { seed: number; t: number }>;
  /** playerId → Tower climbs left and first clears (routes/tower.ts) */
  tower: Record<string, TowerRec>;
  /** season → playerId → Tower board row (Pure / Fair / Full columns) */
  towerBoard: Record<string, Record<string, TowerRow>>;
  /** "season:week" → hero line → heroes of that line in counted climbs (the next week's Ruler resists the top one) */
  towerUse: Record<string, Partial<Record<Line, number>>>;
  /** today's Tower ghost pool, kept so a restart cannot change the day's floors ("season:day" → builds) */
  towerPool: { key: string; pool: { build: Build; by: string }[] } | null;
  /** the prototype Moon Market (routes/market.ts): player listings (items held in escrow) and trades */
  market: { listings: MarketListing[]; trades: MarketTrade[]; seq: number };
  /** Bangkok day → the stock of every currency that day (routes/telemetry.ts, written every hour) */
  stock: Record<string, Record<string, number>>;
  /** season → the last Bright serial given (a Seal Cracked to roll 10) */
  brights: Record<string, number>;
  /** season → monument totals */
  monuments: Record<string, MonumentRec>;
  /** town feed: rare finds and moonlit heroes, newest last (capped) */
  feed: FeedItem[];
  /** mint/burn ledger: Bangkok day → "<resource>:mint|burn" → amount (ledger.ts) */
  ledger: Record<string, Record<string, number>>;
  /** season → when its first Ranked run finished (no longer written: the boost runs from MOON_START; kept so old files load) */
  seasons: Record<string, { start: number }>;
  /** playerId → what that player's saved builds did against other players' runs (routes/defense.ts) */
  defense: Record<string, DefenseRec>;
  /** playerId → Moon Duel record: the day's counted duel and the streak (routes/duel.ts) */
  duels: Record<string, DuelRec>;
  /** playerId → Moon Gift record: the day of the last daily claim and the claim count (routes/daily.ts) */
  daily: Record<string, DailyRec>;
  /** playerId → Daily Event reward record: the day of the last reward and the badges (routes/event.ts) */
  eventRewards: Record<string, EventRewardRec>;
}
export interface TowerRec {
  season: string;
  /** game day the bank was last topped up; counted climbs banked (1 a day, at most 3) */
  day: number;
  bank: number;
  /** practice climbs used on `day` */
  practice: number;
  /** first-clear milestones reached this season (F5, F10, F15, F20) */
  firstClears: number[];
  /** town crafts (Kit, supplies) made on `day` */
  crafts?: number;
  /** the one free 1-floor taster climb was used (onboarding) */
  taster?: true;
  t: number;
}
/** one board score: floor × 1e6 + the tie-break (routes/tower.ts score), the team and when it was set */
export interface TowerScore {
  s: number;
  team: string[];
  t: number;
}
/** one player's Tower board row */
export interface TowerRow {
  name: string;
  pure: TowerScore | null;
  fair: TowerScore | null;
  /** Full scores of counted climbs, best first (the column shows the average of the best 7) */
  full: TowerScore[];
  t: number;
}
export interface MarketListing {
  id: string;
  seller: string;
  key: string;
  /** cents of play money */
  price: number;
  item: { kind: 'moonstone' } | { kind: 'seal'; seal: Seal } | { kind: 'kit'; kit: Kit } | { kind: 'gear'; gear: import('../shared/gear').GearItem };
  t: number;
}
export interface MarketTrade {
  key: string;
  price: number;
  /** player ids ('' for the bot side) */
  seller: string;
  buyer: string;
  /** set by the server: a trade with the bot traders (only these move the bots' reference price) */
  bot?: true;
  t: number;
}
export interface FeedItem {
  t: number;
  name: string;
  kind: 'find' | 'shiny';
  id: string;
  season: string;
  /** the first of this find this season */
  first?: true;
}
export const FEED_CAP = 200;
export interface MonumentRec {
  points: number;
  players: number;
}

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);

/** board rows from a store file: a score saved as a bare number (an early prototype format) becomes {s, team, t} */
function towerRows(b: Record<string, any>): Record<string, TowerRow> {
  const out: Record<string, TowerRow> = {};
  for (const [id, r] of Object.entries(b)) {
    if (!isObj(r)) continue;
    const t = Number(r.t) || 0;
    const team: string[] = Array.isArray(r.team) ? r.team : [];
    const one = (x: unknown): TowerScore | null => (typeof x === 'number' ? (x > 0 ? { s: x, team, t } : null) : isObj(x) && typeof x.s === 'number' ? (x as TowerScore) : null);
    const full = Array.isArray(r.full) ? r.full.map(one).filter((x: TowerScore | null): x is TowerScore => !!x) : [];
    out[id] = { name: String(r.name ?? 'player'), pure: one(r.pure), fair: one(r.fair), full, t };
  }
  return out;
}

/** a defense record from a store file: counts are whole numbers ≥ 0, seen never over the total, the log capped */
function defenseRec(r: unknown): DefenseRec | null {
  if (!isObj(r)) return null;
  const int = (x: unknown) => (Number.isInteger(x) && (x as number) > 0 ? (x as number) : 0);
  const wins = int(r.wins);
  const losses = int(r.losses);
  const log = (Array.isArray(r.log) ? r.log : []).filter(
    (e: unknown): e is DefenseEntry => isObj(e) && Number.isInteger(e.n) && typeof e.t === 'number' && typeof e.won === 'boolean' && Number.isInteger(e.day) && typeof e.hero === 'string' && typeof e.opp === 'string' && typeof e.oppHero === 'string',
  );
  for (const e of log as { snap?: unknown; re?: unknown }[]) {
    if (typeof e.snap !== 'string') delete e.snap;
    if (e.re !== true) delete e.re;
  }
  return { wins, losses, seenWins: Math.min(wins, int(r.seenWins)), seenLosses: Math.min(losses, int(r.seenLosses)), log: log.slice(-DEFENSE_LOG_CAP), t: Number(r.t) || 0 };
}

/**
 * A Moon Duel record from a store file: day strings, whole counts ≥ 0. A record with no counted duel yet (`day` '':
 * the player only fought rematches) is kept too: it holds the day's practice count.
 */
export function duelRec(r: unknown): DuelRec | null {
  if (!isObj(r)) return null;
  const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
  const int = (x: unknown) => (Number.isInteger(x) && (x as number) > 0 ? (x as number) : 0);
  const day = isDay(r.day) ? r.day : '';
  const pDay = isDay(r.pDay) ? r.pDay : '';
  if (!day && !pDay) return null; // nothing it could still say
  return {
    day, won: !!day && r.won === true, streak: day ? Math.max(1, int(r.streak)) : 0, wins: int(r.wins), losses: int(r.losses),
    pDay, practice: pDay ? int(r.practice) : 0, t: Number(r.t) || 0,
  };
}

/** A Moon Gift record from a store file: a day string and a whole claim count ≥ 1, else nothing. */
export function dailyRec(r: unknown): DailyRec | null {
  if (!isObj(r) || typeof r.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.day)) return null;
  if (!Number.isInteger(r.n) || (r.n as number) < 1) return null;
  return { day: r.day, n: r.n as number, t: Number(r.t) || 0 };
}

/** A Daily Event reward record from a store file: a whole day ≥ 0 and the known kinds (no repeats), else nothing. */
export function eventRewardRec(r: unknown): EventRewardRec | null {
  if (!isObj(r) || !Number.isInteger(r.day) || (r.day as number) < 0) return null;
  const kinds = Array.isArray(r.kinds) ? [...new Set(r.kinds.filter(isEventKind))] : [];
  return { day: r.day as number, kinds: EVENT_KINDS.filter((k) => kinds.includes(k)), n: Number.isInteger(r.n) && (r.n as number) > 0 ? (r.n as number) : Math.max(1, kinds.length), t: Number(r.t) || 0 };
}

function loadDb(): Db {
  let d: Partial<Db> = {};
  try {
    d = JSON.parse(readFileSync(DB_FILE, 'utf8')) as Partial<Db>;
  } catch {
    /* no file yet, or unreadable: start empty */
  }
  return {
    // pick mode: another rules version cannot go on, so its runs and boards are dropped
    pickRuns: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.pickRuns) ? d.pickRuns : {}).filter(([, r]) => isObj(r) && r.v === PICK_VERSION && isObj(r.run)))),
    rosters: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.rosters) ? d.rosters : {}).filter(([, r]) => isObj(r) && Array.isArray(r.heroes) && Array.isArray(r.offer)))),
    pickTeams: (Array.isArray(d.pickTeams) ? d.pickTeams : []).filter((x) => x?.v === PICK_VERSION && isObj(x.team)),
    // builds from an older combat version have another format: they can't fight or replay any more (a version the
    // sim says it carries, combat.ts SIM_CARRY, fights the same and stays)
    snapshots: (Array.isArray(d.snapshots) ? d.snapshots : []).filter((x) => simCarries(x?.v)),
    fights: (Array.isArray(d.fights) ? d.fights : []).filter((x) => simCarries(x?.v)),
    // prototype-less maps: a key like "__proto__" can never reach Object.prototype
    tracks: Object.assign(Object.create(null), isObj(d.tracks) ? d.tracks : {}),
    runs: Array.isArray(d.runs) ? d.runs : [],
    players: Object.assign(Object.create(null), isObj(d.players) ? d.players : {}),
    tutorials: Object.assign(Object.create(null), isObj(d.tutorials) ? d.tutorials : {}),
    farms: Object.assign(Object.create(null), isObj(d.farms) ? d.farms : {}),
    vaults: Object.assign(Object.create(null), isObj(d.vaults) ? d.vaults : {}),
    rankedOffers: Object.assign(Object.create(null), isObj(d.rankedOffers) ? d.rankedOffers : {}),
    sprintStarts: Object.assign(Object.create(null), isObj(d.sprintStarts) ? d.sprintStarts : {}),
    tower: Object.assign(Object.create(null), isObj(d.tower) ? d.tower : {}),
    // every season's board is a prototype-less map too (a player id like "__proto__" stays a plain key)
    towerBoard: Object.assign(
      Object.create(null),
      Object.fromEntries(Object.entries(isObj(d.towerBoard) ? d.towerBoard : {}).filter(([, b]) => isObj(b)).map(([k, b]) => [k, Object.assign(Object.create(null), towerRows(b))])),
    ),
    towerUse: Object.assign(Object.create(null), isObj(d.towerUse) ? d.towerUse : {}),
    towerPool: isObj(d.towerPool) && typeof d.towerPool.key === 'string' && Array.isArray(d.towerPool.pool) ? (d.towerPool as Db['towerPool']) : null,
    brights: Object.assign(Object.create(null), isObj(d.brights) ? d.brights : {}),
    stock: Object.assign(Object.create(null), isObj(d.stock) ? d.stock : {}),
    market: isObj(d.market) && Array.isArray(d.market.listings) && Array.isArray(d.market.trades)
      ? { listings: d.market.listings, trades: d.market.trades, seq: Number(d.market.seq) || 0 }
      : { listings: [], trades: [], seq: 0 },
    monuments: Object.assign(Object.create(null), isObj(d.monuments) ? d.monuments : {}),
    feed: Array.isArray(d.feed) ? d.feed.slice(-FEED_CAP) : [],
    ledger: Object.assign(Object.create(null), isObj(d.ledger) ? d.ledger : {}),
    seasons: Object.assign(Object.create(null), isObj(d.seasons) ? d.seasons : {}),
    defense: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.defense) ? d.defense : {}).flatMap(([k, r]) => (defenseRec(r) ? [[k, defenseRec(r)!]] : [])))),
    duels: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.duels) ? d.duels : {}).flatMap(([k, r]) => (duelRec(r) ? [[k, duelRec(r)!]] : [])))),
    daily: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.daily) ? d.daily : {}).flatMap(([k, r]) => (dailyRec(r) ? [[k, dailyRec(r)!]] : [])))),
    eventRewards: Object.assign(Object.create(null), Object.fromEntries(Object.entries(isObj(d.eventRewards) ? d.eventRewards : {}).flatMap(([k, r]) => (eventRewardRec(r) ? [[k, eventRewardRec(r)!]] : [])))),
  };
}

export const db = loadDb();

/** Drop the oldest keys of a record until it fits the cap. */
function capRecord<T>(rec: Record<string, T>, cap: number, time: (x: T) => number) {
  const keys = Object.keys(rec);
  if (keys.length <= cap) return;
  keys.sort((a, b) => time(rec[a]) - time(rec[b]));
  for (const k of keys.slice(0, keys.length - cap)) delete rec[k];
}

/**
 * A hard cap on towns. Over it, the least valuable towns go first, oldest first: value counts real investment
 * (unlocked heroes, cosmetics, tickets, eggs, upgrades, a pour past the personal minimum), so a flood of new ids
 * evicts each other long before a played town; a trivial pour buys no protection (security review).
 */
const MONUMENT_MIN = 300; // src/sim/farm.ts MONUMENT_MIN_PERSONAL (store.ts stays free of sim imports)
const farmValue = (f: FarmState) =>
  Math.max(0, f.owned.length - 4) * 10 + f.cosmetics.length * 5 + f.tickets + f.eggs.length * 3 +
  Object.values(f.lv).reduce((a, l) => a + Math.max(0, l - 1) * 2, 0) + (f.poured >= MONUMENT_MIN ? 5 : 0);
function capFarms() {
  const keys = Object.keys(db.farms);
  if (keys.length <= PLAYER_CAP) return;
  keys.sort((a, b) => farmValue(db.farms[a]) - farmValue(db.farms[b]) || db.farms[a].updatedAt - db.farms[b].updatedAt);
  for (const k of keys.slice(0, keys.length - PLAYER_CAP)) delete db.farms[k];
}

/**
 * Vaults over the cap: the least played go first, oldest first. Line rank counts point for point (it is the slowest
 * progress to rebuild), then Saves, items, Moonstone and play money moved, so a flood of fresh ids with one Save
 * each evicts each other long before a store with real progress (Codex review).
 */
const vaultValue = (v: Vault) =>
  Object.values(v.lineRank ?? {}).reduce((a, x) => a + (Number(x) || 0), 0) + Object.keys(v.saves ?? {}).length * 5 +
  ((v.seals?.length ?? 0) + (v.kit?.length ?? 0) + (v.gear?.items?.length ?? 0)) * 3 + (v.moonstone ? v.moonstone.bound + v.moonstone.tradable : 0) * 5 +
  (v.testBalance !== undefined && v.testBalance !== 1000 ? 5 : 0) +
  (v.supplies ? (Number(v.supplies.ration) || 0) + (Number(v.supplies.spareHeart) || 0) : 0);
function capVaults() {
  const keys = Object.keys(db.vaults);
  if (keys.length <= PLAYER_CAP) return;
  // a store whose town is kept goes last: crafted items were paid from that town; a seller with market listings
  // is kept too (the escrowed item and the sale money land in it) (Codex review)
  const sellers = new Set(db.market.listings.map((l) => l.seller));
  const town = (k: string) => (Object.hasOwn(db.farms, k) ? 1 : 0);
  // a seller is never evicted while a listing is open (their escrowed item and the sale money land in this store)
  const over = keys.length - PLAYER_CAP;
  const pool = keys.filter((k) => !sellers.has(k));
  pool.sort((a, b) => town(a) - town(b) || vaultValue(db.vaults[a]) - vaultValue(db.vaults[b]) || db.vaults[a].updatedAt - db.vaults[b].updatedAt);
  for (const k of pool.slice(0, over)) delete db.vaults[k];
}

/**
 * Ranked offers over the cap (2 per player cap): only offers of ids with no town go, oldest first. An offer must not
 * be re-rolled by a flood of new ids pushing it out (Codex review); an id with no town gets a fresh offer anyway by
 * being a new id. A town's offer goes only with its town.
 */
const OFFER_CAP = PLAYER_CAP * 2;
function capOffers(rec: Record<string, { seed: number; t: number }>) {
  const keys = Object.keys(rec);
  if (keys.length <= OFFER_CAP) return;
  const loose = keys.filter((k) => !Object.hasOwn(db.farms, k)).sort((a, b) => rec[a].t - rec[b].t);
  for (const k of loose.slice(0, keys.length - OFFER_CAP)) delete rec[k];
}
const capRankedOffers = () => capOffers(db.rankedOffers);
/** Moon Sprint starts (the day-1 relic seed) follow the same rule: a flood of new ids can't push one out to re-roll it */
const capSprintStarts = () => capOffers(db.sprintStarts);

/**
 * Moon Duel records over the cap: the longest-untouched go first, but never one whose counted duel was today or
 * yesterday (Bangkok), or whose practice count is today's: dropping today's would give the day's reward or its
 * practice duels again (yesterday's is kept too, as before).
 * Those are bounded by who can duel at all (a duel needs a saved build of your own, and saved builds are capped).
 */
function capDuels() {
  const keys = Object.keys(db.duels);
  if (keys.length <= PLAYER_CAP) return;
  const day = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10); // src/sim/farm.ts bkDay
  const now = Date.now();
  const live = new Set([day(now), day(now - 864e5)]);
  const old = keys.filter((k) => !live.has(db.duels[k].day) && db.duels[k].pDay !== day(now)).sort((a, b) => db.duels[a].t - db.duels[b].t);
  for (const k of old.slice(0, keys.length - PLAYER_CAP)) delete db.duels[k];
}

/** bumped when the caps remove player records: the Moon board's cached order checks it (game/rank.ts) */
export let playersRev = 0;
/** bumped when the caps remove board rows: the Tower route's cached top 20 checks it */
export let towerBoardRev = 0;
const boardT = (b: Record<string, TowerRow>) => Object.values(b).reduce((m, r) => Math.max(m, r.t ?? 0), 0);

export function enforceCaps() {
  if (db.fights.length > FIGHT_CAP) db.fights.splice(0, db.fights.length - FIGHT_CAP);
  if (db.runs.length > RUN_CAP) db.runs.splice(0, db.runs.length - RUN_CAP);
  capRecord(db.tracks, TRACK_CAP, (x) => x.t);
  capRecord(db.pickRuns, PICK_RUN_CAP, (x) => x.t);
  const nPlayers = Object.keys(db.players).length;
  capRecord(db.players, PLAYER_CAP, (x) => x.updatedAt);
  if (Object.keys(db.players).length !== nPlayers) playersRev++;
  capRecord(db.tutorials, PLAYER_CAP, (x) => (typeof x === 'number' ? x : 0));
  capFarms();
  for (const k of Object.keys(db.rosters)) if (!Object.hasOwn(db.farms, k)) delete db.rosters[k]; // the heroes live in the town
  capVaults();
  capRankedOffers(); // after capFarms: an evicted town's offer is loose
  capSprintStarts();
  // a Tower record (climbs left, first clears) goes only with its account's store, never by age: a fresh record
  // would give the day's climb and the first-clear Moonstone again (Codex review)
  for (const k of Object.keys(db.tower)) if (!Object.hasOwn(db.vaults, k)) delete db.tower[k];
  // boards: this season and the last one only (the next season's F40 boss reads last season's Fair #1)
  const older = Object.keys(db.towerBoard).filter((k) => k !== TOWER_BOARD).sort((a, b) => boardT(db.towerBoard[b]) - boardT(db.towerBoard[a]));
  for (const k of older.slice(1)) delete db.towerBoard[k];
  for (const b of Object.values(db.towerBoard)) {
    const n = Object.keys(b).length;
    capRecord(b, PLAYER_CAP, (x) => x.t);
    if (Object.keys(b).length !== n) towerBoardRev++;
  }
  const useKeys = Object.keys(db.towerUse);
  if (useKeys.length > 60) for (const k of useKeys.slice(0, useKeys.length - 60)) delete db.towerUse[k];
  if (db.feed.length > FEED_CAP) db.feed.splice(0, db.feed.length - FEED_CAP);
  // defense records: one per owner, each with a short log (DEFENSE_LOG_CAP); the longest-untouched go first
  capRecord(db.defense, PLAYER_CAP, (x) => x.t);
  capDuels();
  // a Moon Gift record goes only once both records its gift paid into (the town, and the player's stardust) are gone:
  // dropped by age, it would give the day's gift again and send the track back to day 1
  for (const k of Object.keys(db.daily)) if (!Object.hasOwn(db.farms, k) && !Object.hasOwn(db.players, k)) delete db.daily[k];
  // a Daily Event reward record goes with its player (its stardust and badges are the player's)
  for (const k of Object.keys(db.eventRewards)) if (!Object.hasOwn(db.players, k)) delete db.eventRewards[k];
}

/**
 * Saving. The db is one JSON file; at the caps it is ~17 MB and its stringify blocks the server for ~70-100 ms
 * (npm run bench), so saves are throttled: at most one timed save every SAVE_EVERY_MS.
 *
 * ONE writer (requestSave): the timed save, a roll that must be on disk before its reply (routes/vault.ts) and
 * shutdown all go through it. Never two writes at once (they would share the tmp file), the file itself is written
 * without blocking, and callers that arrive while a write runs share the NEXT write, which starts after it: a
 * caller's promise settles only for a snapshot taken after its request, so its change is in the file.
 * tmp file + rename: a crash mid-write never leaves a half-written db.json. The tmp file is flushed (fsync) before
 * the rename and the folder after it, so "on disk" also holds through a power cut or a killed container, not only a
 * crash of this process; measured cost: docs/FACTS.md change log, 2026-12-06 (npm run bench-save).
 */
const SAVE_EVERY_MS = Math.max(50, Number(process.env.SAVE_EVERY_MS ?? 2000) || 2000);
let saveTimer: NodeJS.Timeout | null = null;
type Waiters = { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
/** callers waiting for the next write to start */
let waiting: Waiters | null = null;
let writing = false;

function snapshot(): string {
  enforceCaps();
  return JSON.stringify(db);
}

/**
 * The folder's own entry for the renamed file is flushed too (a rename is only safe from a power cut once its folder
 * is). Not every system can flush a folder (Windows cannot open one): there it is skipped after the first try, and
 * said once. A real write error (EIO, a full disk) still fails the save.
 */
let dirSync = true;
const NO_DIR_SYNC = new Set(['EPERM', 'EISDIR', 'EACCES', 'EINVAL', 'ENOTSUP', 'EBADF']);
async function syncDir(): Promise<void> {
  if (!dirSync) return;
  let dir: FileHandle | undefined;
  try {
    dir = await open(DATA_DIR, 'r');
    await dir.sync();
  } catch (e) {
    if (!NO_DIR_SYNC.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
    dirSync = false;
    console.log('store: this system cannot flush a folder (' + (e as NodeJS.ErrnoException).code + '): saves flush the file only');
  } finally {
    await dir?.close();
  }
}

async function writeSnapshot(): Promise<void> {
  const json = snapshot();
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  // flushed to the disk before the rename: without it a power cut soon after could leave db.json empty or half
  // written under its final name (the rename can reach the disk before the file's data does)
  const file = await open(tmp, 'w');
  try {
    await file.writeFile(json);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(tmp, DB_FILE);
  await syncDir();
}

async function pump(): Promise<void> {
  writing = true;
  while (waiting) {
    const batch = waiting;
    waiting = null; // a request from here on is not in this snapshot: it waits for the next one
    try {
      await writeSnapshot();
      batch.resolve();
    } catch (e) {
      batch.reject(e as Error);
    }
  }
  writing = false;
}

/**
 * Write the db; resolves once a snapshot taken after this call is on disk, rejects if that write failed (the
 * caller decides: a roll answers 503, the timed save logs and the next change tries again).
 */
export function requestSave(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!waiting) {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    waiting = { promise, resolve, reject };
  }
  const mine = waiting.promise;
  if (!writing) void pump();
  return mine;
}

/** Shutdown has started its last write (index.ts): a handler that waited for something must not change the db now. */
let closed = false;
export const storeClosed = () => closed;
export function closeStore() {
  closed = true;
}

/** Save soon (throttled). A failed write (no volume, no permission, disk full) must not take the server down. */
export function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void requestSave().catch((e: Error) => console.error('could not save', DB_FILE, e.message));
  }, SAVE_EVERY_MS);
}
