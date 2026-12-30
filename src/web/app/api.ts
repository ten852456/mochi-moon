import { chainOn } from '../features/chain/chainMode';
import type { CosSlot, EggKind, Rarity, Wear } from '../../sim/cosmetics';
import type { Build, CombatResult, Line } from '../../sim/types';
import type { DailyEvent } from '../../sim/events';

/** AI opponent difficulty (same values as `BotTier` in src/sim/bot.ts). */
export type AiTier = 'easy' | 'normal' | 'hard';

export interface FightResponse {
  fightId?: string;
  seed: number;
  day: number;
  /** the name the server used for you: a unique `Mochi-1234` when you sent none / "ผู้เล่น" (store it) */
  name?: string;
  opponent: {
    name: string;
    ai: boolean;
    /** only for AI opponents */
    tier?: AiTier;
    line?: Line;
    build: Build;
    rating: number;
    /** the opponent's hero is moonlit (shiny) */
    shiny?: boolean;
  };
  /** arena mode the server recorded for this run, and whether its hero is moonlit (shiny) */
  mode?: 'casual' | 'ranked';
  shiny?: boolean;
  /** rating window the opponent was found in (null = AI) and how many player builds were in it */
  match?: { window: number | null; pool: number };
  result: CombatResult;
  /** this was the guided tutorial's training fight */
  tutorial?: boolean;
  won: boolean;
  rating: number;
  offline?: boolean;
  /** name cards for the VS intro (title, rank, badges; cosmetic); opp is null for an AI */
  cards?: { me?: unknown; opp?: unknown | null };
  /** the Daily Event the fight was fought under (src/sim/events.ts): replay it with eventFightOpts */
  event?: DailyEvent;
}

/** GET /api/defense: fights this player's saved builds fought while the player was away */
export interface DefenseView {
  /** results not shown to the player yet */
  wins: number;
  losses: number;
  /** every result so far (sent back to mark them shown) */
  total: { wins: number; losses: number };
  /** newest first: the owner's build won or lost, on which run day, with which hero, against whom (name and hero) */
  /** `n`: the entry's number (what a rematch names); `rematch`: the build that won can be fought again (POST /api/duel) */
  latest: { n: number; t: number; won: boolean; day: number; hero: string; opp: string; oppHero: string; fresh: boolean; rematch: boolean }[];
}

/** GET /api/duel: the Moon Duel (one counted fight a Bangkok day with one of my saved builds; routes/duel.ts) */
export interface DuelView {
  /** the game day (Bangkok, YYYY-MM-DD) */
  day: string;
  /** today's counted duel was fought (then `won` says how it went) */
  done: boolean;
  won?: boolean;
  /** days with a counted duel, in all (a missed day pauses it, never resets it); the card shows `streakDays` pips */
  streak: number;
  streakDays: number;
  /** what the counted duel pays into the town */
  reward: { win: { wood: number }; loss: { wood: number } };
  practiceLeft: number;
  /** my saved builds to pick from: the last day of each of my newest runs */
  builds: { id: string; day: number; hero: string; line: Line; skills: number; shiny?: boolean }[];
}
/** GET /api/daily: the Moon Gift, the daily reward (routes/daily.ts, shared/daily.ts) */
export interface DailyView {
  day: string;
  /** today's gift is claimed */
  claimed: boolean;
  /** claims in all */
  n: number;
  /** the step (0-based) the next claim pays, and its week of the track */
  step: number;
  week: number;
  steps: number;
  gifts: import('../../shared/daily').Gift[];
  /** ms until the next gift opens (Bangkok midnight) */
  turnIn: number;
}
/** POST /api/daily: what the claim added, and the view after it */
export interface DailyClaim extends DailyView {
  got: import('../../shared/daily').Gift;
  paidStep: number;
  /** a full ticket bag: the ticket came as its craft materials */
  swapped?: true;
}
/** POST /api/duel: one duel, and the view after it */
export interface DuelResult extends DuelView {
  counted: boolean;
  rematch: boolean;
  won: boolean;
  draw: boolean;
  paid: { wood: number };
  /** the fight (the browser replays it from the seed); `id` is '' for practice and rematches (not kept) */
  fight: ReplayRecord;
  opponent: { name: string; ai: boolean; tier?: AiTier; line: Line; shiny?: boolean };
}

export interface ReplayRecord {
  /** a Tower part: the start states the fight began from (src/sim/tower.ts Part) */
  tower?: { start: [import('../../sim/combat').SideStart, import('../../sim/combat').SideStart]; stopAt?: [number, number]; fatigueAt?: number; floor: number; end: 'clear' | 'ko' | 'swap' | 'time' };
  id: string;
  day: number;
  seed: number;
  a: { name: string; build: Build };
  b: { name: string; build: Build; ai: boolean; tier?: AiTier };
  winner: number;
  v: number;
  /** the Daily Event the fight was fought under (src/sim/events.ts) */
  event?: DailyEvent;
}

/** GET /api/event: today's Daily Event, when the game day ends (ms) and tomorrow's */
export interface EventView {
  event: DailyEvent;
  day: number;
  endsAt: number;
  /** the server's clock when it answered (the time left counts from it) */
  now: number;
  next: DailyEvent;
  /** asked with a player id: today's reward paid, the badges collected (shared/eventReward.ts) */
  mine?: import('../../shared/eventReward').EventMine;
}

export interface ScoutResponse {
  day: number;
  /** player builds this run could meet next */
  total: number;
  window: number | null;
  counts: Record<Line, number>;
  /** whole percents per line (0 when total is 0) */
  pct: Record<Line, number>;
  top: Line | null;
  /** set when there are no player builds: the next fight is an AI of this tier */
  ai: { tier: AiTier } | null;
}

export interface RunRow {
  runId: string;
  name: string;
  hero: string;
  /** null for runs finished before the 8 lines */
  line: Line | null;
  wins: number;
  losses: number;
  day: number;
  stardust: number;
  season: string;
  finishedAt: number;
}

export interface PlayerTotals {
  name: string;
  /** ผงดาว */
  stardust: number;
  runs: number;
  wins: number;
  losses: number;
  best: { runId: string; hero: string; wins: number; losses: number; day: number; finishedAt: number } | null;
}

export interface FinishRunRequest {
  playerId: string;
  runId: string;
  name: string;
  hero: string;
  wins: number;
  losses: number;
  day: number;
  build: Build;
}

export interface FinishRunResponse {
  /** true when this run was already recorded (same reward returned again, nothing added) */
  already: boolean;
  reward: {
    stardust: number;
    base?: number;
    flawless?: number;
    /** wins that counted (only fights the server ran) */
    wins: number;
    /** the client claimed more wins than the server saw */
    capped: boolean;
  };
  run: RunRow;
  player: PlayerTotals;
}

export interface ProfileResponse {
  known: boolean;
  player: PlayerTotals;
  /** last 20 finished runs, newest first */
  recent: RunRow[];
}

export interface LeaderboardResponse {
  period: 'season' | 'day';
  season: string;
  /** Thailand calendar date, period=day only */
  date?: string;
  rows: (RunRow & { rank: number; you?: true })[];
}

/** GET /api/farm and the answer of every farm action (src/server/routes/farm.ts farmView) */
export type FarmBuilding = 'lumber' | 'mine' | 'shrine';
export interface FarmJobView { hero: string; ready: number; fill: number; fullIn: number; fits: boolean; mastery: number; fast?: true }
export type RosterView = import('../../server/routes/roster').RosterView;
export interface RosterAnswer { roster: RosterView; farm: FarmView; got?: string; call?: string; market?: HeroMarketView; climbed?: { floor: number; loot: import('../../shared/heroTower').Loot; record: boolean; missed: number } }
export type HeroMarketView = import('../../server/routes/heroMarket').HeroMarketView;
export type HeroBoardView = import('../../server/routes/roster').HeroBoardView;
export interface FarmView {
  /** the Guild's town: the single heroes who can work ("knight#12"); none = the town of hero types */
  crew?: string[];
  now: number;
  scale: number;
  runLimit: boolean;
  owned: string[];
  usable: string[];
  rotation: string[];
  inRun: string[];
  res: { wood: number; ore: number; crystal: number };
  caps: { wood: number; ore: number; crystal: number };
  lv: Record<FarmBuilding, number>;
  slots: Record<FarmBuilding, number>;
  jobs: Record<FarmBuilding, FarmJobView[]>;
  damaged?: FarmBuilding;
  tickets: number;
  free: number;
  crafted: number;
  runsLeft: number;
  stamps: number;
  stampedToday: boolean;
  stardust: number;
  pass: boolean;
  /** the egg bag (waiting); `min` = the minutes it takes in a machine */
  eggs: { kind: EggKind; min: number }[];
  /** hatching machines (one per machine built): real ms left and in all, at `now`; null = empty */
  machines: ({ kind: EggKind; left: number; total: number } | null)[];
  /** what the next machine costs (null = all built) */
  machineCost: Partial<Record<'wood' | 'ore' | 'crystal', number>> | null;
  /** the first egg's odds per rarity (pity applied), how many of its variants are new to the player and the duplicate pay */
  odds: Record<EggKind, { rarity: Rarity; p: number; left: number; total: number; dupe: number }[]>;
  /** owned part variants ("kimono#7"); older saves also hold frame and title ids */
  cosmetics: string[];
  pity: number;
  pityLeg: number;
  /** what each owned hero wears (src/sim/cosmetics.ts) */
  wear: Record<string, Wear>;
  headStart: number;
  newbie: number;
  monument: { season: string; mine: number; points: number; goal: number; players: number; tiers: number[]; minPersonal: number };
  stored?: boolean;
  finds: Record<string, number>;
  shinies: string[];
  findRolls: number;
  casualRuns: number;
  casualTicket: boolean;
  /** what the last season rollover did (until the next action) */
  rollover?: { from: string; to: string; excess: number; tickets: number; head: number; damaged?: FarmBuilding };
  /** lucky finds of this action (POST answers only) */
  found?: string[];
  /** Overtime: working heroes who wear a Seal add these hours once a day, at the day's first collect */
  overtime?: { b: FarmBuilding; hero: string; hours: number }[];
  overtimeReady?: boolean;
  /** what Overtime added on this collect (POST answers only) */
  overtimeGot?: Partial<Record<'wood' | 'ore' | 'crystal', number>>;
}
export type FarmOpReq =
  | { op: 'send'; b: FarmBuilding; hero: string }
  | { op: 'recall'; hero: string }
  | { op: 'collect'; b?: FarmBuilding }
  | { op: 'craft'; n?: number }
  | { op: 'upgrade'; b: FarmBuilding }
  | { op: 'unlock'; hero: string }
  | { op: 'pour'; res: 'wood' | 'ore' | 'crystal'; n: number }
  | { op: 'repair' }
  | { op: 'pourFind'; id: string }
  | { op: 'wear'; hero: string; look: Partial<Record<CosSlot, string | null>> }
  | { op: 'incubate'; egg: number; slot: number }
  | { op: 'buildMachine' };
/** v5.1 account store (src/shared/vault.ts, GET/POST /api/vault): what the Hero Hall and the run-end receipt show */
export type SealGrade = 'D' | 'C';
export interface SealOfferView { id: string; line: Line; grade: SealGrade; roll: number; timing: 'early' | 'late'; hero: string; runId: string; wins: number; at: number; exp: number; cost: { stardust: number; crystal: number }; /** the run's Seal went straight into the stash: its id */ kept?: string }
export interface SealView { id: string; line: Line; grade: SealGrade; roll: number; timing: 'early' | 'late'; uses: number; bound: boolean; tradable: boolean; mutated?: boolean; on?: string; crack?: number; crackFail?: number; bright?: number; glow?: true; paid?: number }
export interface SaveView { hero: string; runId: string; build: Build; wins: number; losses: number; mode: 'casual' | 'ranked'; at: number }
export interface VaultView {
  stored: boolean;
  /** Casual runs finished on this account */
  casualRuns?: number;
  /** the Moon Market is open on this server (MOON_MARKET=on) */
  marketOpen?: boolean;
  /** the pick-and-place arena mode is open on this server (PICK_MODE=on) */
  pickOpen?: boolean;
  seals: SealView[];
  saves: Record<string, SaveView>;
  pending: Record<string, SaveView>;
  lineRank: Record<Line, number>;
  cLines: Line[];
  tray: SealOfferView[];
  /** offers that came while the tray was full: seen, not claimable; take one in once the tray has room */
  mail: SealOfferView[];
  claim: { left: boolean; freeD: number; next: number };
  /** the wallet a claim pays from: the town's crystal and the profile's stardust */
  crystal: number;
  stardust: number;
  kit: { id: string; tier: 1 | 2 | 3; line?: Line; uses: number; on?: string; tradable: boolean }[];
  /** Tower equipment, once the server opened it (TOWER_GEAR) */
  gear?: NonNullable<ReturnType<typeof import('../../shared/gear').gearView>>;
  /** the town's ore and wood (equipment on: repairs, rerolls and the lantern pay them) */
  ore?: number;
  wood?: number;
  /** runs finished on this account */
  runs?: number;
  supplies: { ration: number; spareHeart: number };
  moonstone: { bound: number; tradable: number; weekLeft: number };
}
/** v5.1 Tower (src/sim/tower.ts, GET /api/tower, POST /api/tower/climb) */
export type TowerToken = import('../../sim/tower').Token;
export interface TowerBoardLine { name: string; team: string[]; floor: number; score: number; me: boolean }
export interface TowerView {
  season: string;
  day: number;
  floors: { n: number; mods: import('../../sim/tower').ModId[]; monster: string; kind: import('../../sim/monsters').MonsterKind }[];
  left: { counted: number; practice: number; bankMax: number; crafts: number; taster: boolean };
  firstClears: number[];
  craft: { cost: Record<import('../../shared/craft').CraftId, { wood?: number; ore?: number; crystal?: number }>; perDay: number };
  board: { pure: TowerBoardLine[]; fair: TowerBoardLine[]; full: TowerBoardLine[]; mine: { pure: number; fair: number; full: number; climbs: number } | null };
  rules: { floors: number; restEvery: number; supplyMax: number; kitWear: number; sealWear: number; oreFloors: number; orePerFloor: number; moonFloor: number; firstClearMoon: number[]; /** chain: stardust a cleared floor pays (monster, boss) */ dust?: [number, number] };
}
export interface TowerClimbView {
  /** the game day the climb ran on (its floors) */
  day: number;
  counted: boolean;
  /** the onboarding 1-floor taster */
  taster?: boolean;
  seed: number;
  climb: import('../../sim/tower').Climb;
  /** the team as climbed and the floors met (replay and what-if run them again in the browser) */
  team: import('../../sim/tower').TowerTeam;
  /** lantern steps per zone the climb ran with (equipment rules) */
  light?: number[];
  floorsFull: import('../../sim/tower').Floor[];
  columns?: { pure: number; fair: number; full: number };
  rewards: {
    ore: number;
    moonstone: number;
    firstClear: number[];
    /** Tower and Boss eggs this climb dropped, and drops the full bag could not take */
    eggs?: EggKind[];
    eggsMissed?: number;
    /** equipment on: boss drops, pieces that broke in this climb, light shards */
    gear?: import('../../shared/gear').DropOut[];
    broke?: string[];
    light?: { zone: number; shards: number };
    /** chain: stardust for the floors cleared (a little a floor) */
    stardust?: number;
    /** what each cleared floor gave (the scene's loot and the floor's reward panel show it) */
    floors?: import('../../shared/towerLoot').FloorLoot[];
  };
  /** equipment on: the store after the climb (wear and drops) */
  vault?: VaultView;
  left: TowerView['left'];
  supplies: VaultView['supplies'];
  moonstone: VaultView['moonstone'];
  /** the town's resources after the climb's ore */
  res?: { wood: number; ore: number; crystal: number };
}
export type VaultOpReq =
  | { op: 'claim'; id: string }
  | { op: 'discard'; id: string }
  | { op: 'takeMail'; id: string }
  | { op: 'keepSave'; hero: string }
  | { op: 'dropPending'; hero: string }
  | { op: 'equip'; id: string; hero: string }
  | { op: 'unequip'; id: string }
  | { op: 'crack'; id: string; rid: string }
  | { op: 'glow'; id: string }
  | { op: 'merge'; ids: string[] }
  | { op: 'dissolve'; id: string }
  /** an upgrade or reroll goes alone with a request id */
  | (import('../../shared/gear').GearOp & { rid?: string });

/** v5.1 prototype Moon Market (GET/POST /api/market), prices in cents of test money */
/** a Tower equipment piece as the market shows it */
export interface MarketGear {
  slot: import('../../sim/towerGear').GearSlot;
  tier: import('../../sim/towerGear').GearTier;
  left: number;
  special?: { id: import('../../sim/towerGear').GearSpecial; step: number };
  charm?: import('../../sim/towerGear').CharmKind;
}
export interface MarketView {
  open: boolean;
  /** chain mode: prices and the balance are whole stardust (the server's prototype: cents of test money) */
  unit?: 'stardust';
  fee: number;
  balance: number;
  products: {
    key: string; ref?: number; bid?: number; botAsk?: number; listed: number; last?: number;
    /** the newest trade prices first (at most 5); the 5 cheapest listing prices; when the newest listing came (ms) */
    recent?: number[]; asks?: number[]; t?: number;
    /** what "Buy now" takes for me: the cheapest offer that is not mine */
    offer?: { from: 'bot' | 'player'; id?: string; price: number; uses?: number; timing?: 'early' | 'late'; mutated?: boolean; bright?: number; crack?: number } & Partial<MarketGear>;
  }[];
  mine: {
    moonstone: number;
    seals: { id: string; key: string; line: Line; roll: number; bright?: number; mutated?: boolean }[];
    kit: { id: string; key: string; tier: number; uses: number; line?: Line }[];
    /** Tower equipment T2+ never worn or upgraded (equipment on only) */
    gear?: ({ id: string; key: string } & MarketGear)[];
  };
  listings: { id: string; key: string; price: number; t: number }[];
}
export type MarketOpReq =
  | { op: 'sellNow'; item: string }
  | { op: 'list'; item: string; price: number }
  | { op: 'buyNow'; key: string; max: number; from: 'bot' | 'player'; id?: string }
  | { op: 'cancel'; id: string };
export interface FeedRow { t: number; name: string; kind: 'find' | 'shiny'; id: string; first?: true }

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'content-type': 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== '').map(([k, v]) => [k, String(v)])).toString();

/** chain mode (opt-in: `/play?chain=1`; the server game is the default): the town lives in the wallet's Profile on chain (features/chain/townChain.ts) */
const chainMode = chainOn;
const town = () => import('../features/chain/townChain');
/** chain mode: the Tower and the Hero Book live in the wallet's Tower account (features/chain/towerChain.ts) */
const towerC = () => import('../features/chain/towerChain');
const marketC = () => import('../features/chain/marketChain');

/** what a store op answers (chain mode has no Tower equipment yet, so never `gearRes` there) */
type VaultOpsOut = VaultView & { cracks?: { ok: boolean; from: number; to: number; odds: number; bright?: number }[]; gearRes?: import('../../shared/gear').GearOpOut['res'] };
export const api = {
  fight: (body: { runId: string; name: string; day: number; rating: number; build: Build; playerId?: string; rv?: number; tutorial?: boolean; mode?: 'casual' | 'ranked'; seed?: number; rules?: 'sprint'; event?: DailyEvent }) =>
    req<FightResponse>('/api/fight', { method: 'POST', body: JSON.stringify(body) }),
  replay: (id: string) => req<ReplayRecord>('/api/replay/' + encodeURIComponent(id)),
  /** today's Daily Event (public; the same for everyone) */
  dailyEvent: (playerId?: string) => req<EventView>('/api/event' + (playerId ? '?' + qs({ playerId }) : '')),
  /** line mix of the player builds the next fight could meet */
  scout: (q: { day: number; rating: number; runId?: string; playerId?: string }) => req<ScoutResponse>('/api/scout?' + qs(q)),
  /** record a finished run once (idempotent per runId) and get the ผงดาว reward + totals */
  finishRun: (body: FinishRunRequest) => req<FinishRunResponse>('/api/run/finish', { method: 'POST', body: JSON.stringify(body) }),
  profile: (playerId: string) => req<ProfileResponse>('/api/profile?' + qs({ playerId })),
  farm: (playerId: string) => (chainMode() ? town().then((t) => t.chainFarm()) : req<FarmView>('/api/farm?' + qs({ playerId }))),
  /** one visit: ops applied in order, all-or-nothing */
  farmOps: (playerId: string, ops: FarmOpReq[]) =>
    chainMode() ? town().then((t) => t.chainFarmOps(ops)) : req<FarmView>('/api/farm', { method: 'POST', body: JSON.stringify({ playerId, ops }) }),
  feed: () => req<{ rows: FeedRow[] }>('/api/feed'),
  vault: (playerId: string) => (chainMode() ? towerC().then((t) => t.chainVault()) : req<VaultView>('/api/vault?' + qs({ playerId }))),
  /** v5.1 account store ops, all-or-nothing (a claim pays stardust and crystal) */
  vaultOps: (playerId: string, ops: VaultOpReq[]): Promise<VaultOpsOut> => chainMode() ? towerC().then((t) => t.chainVaultOps(ops)) : req<VaultOpsOut>('/api/vault', { method: 'POST', body: JSON.stringify({ playerId, ops }) }),
  /** sim v23: the day-1 relic offer of this player's next Moon Sprint (the same one until a Sprint starts with it) */
  sprintStart: (playerId: string, hero: string) => req<{ relics: string[]; re: string[][] }>('/api/sprint/start', { method: 'POST', body: JSON.stringify({ playerId, hero }) }),
  /** the Guild's town (server switch TOWN_LOOP): the player's heroes, the Guild's offer */
  roster: (playerId: string) => req<RosterView>('/api/roster?' + qs({ playerId })),
  heroBoard: (playerId: string) => req<HeroBoardView>('/api/roster/board?' + qs({ playerId })),
  heroMarket: (playerId: string) => req<HeroMarketView>('/api/roster/market?' + qs({ playerId })),
  rosterOp: (playerId: string, op: { op: 'sell'; hero: string; price: number } | { op: 'unsell'; hero: string } | { op: 'buy'; id: string; price: number } | { op: 'ritual'; hero: string; from: string; trait: number } | { op: 'climb'; team: string[] } | { op: 'home' } | { op: 'pick'; i: number } | { op: 'hall' } | { op: 'call' } | { op: 'train' | 'rest' | 'star'; hero: string } | { op: 'name'; hero: string; name: string } | { op: 'wear'; hero: string; look: Partial<Record<CosSlot, string | null>> }) => req<RosterAnswer>('/api/roster', { method: 'POST', body: JSON.stringify({ playerId, op }) }),
  /** the Hex mode run that waits on the server (routes/pick.ts; only while vault.pickOpen) */
  pickRun: (playerId: string) => req<{ run: { run: import('../../sim/pick/run').PickRun } | null }>('/api/pick?' + qs({ playerId })),
  /** v5.1: the server's Ranked offer for this player (the same one until a Ranked run starts with it) */
  rankedOffer: (playerId: string) => req<{ seed: number; heroes: string[] }>('/api/ranked/offer', { method: 'POST', body: JSON.stringify({ playerId }) }),
  tower: (playerId: string) => (chainMode() ? towerC().then((t) => t.chainTower()) : req<TowerView>('/api/tower?' + qs({ playerId }))),
  towerClimb: (body: { playerId: string; heroes: string[]; supplyRule: 'auto' | 'heartsOnly' | 'none'; supplies: { ration: number; spareHeart: number }; counted: boolean; taster?: boolean }) =>
    chainMode() ? towerC().then((t) => t.chainTowerClimb(body)) : req<TowerClimbView>('/api/tower/climb', { method: 'POST', body: JSON.stringify(body) }),
  towerCraft: (playerId: string, item: import('../../shared/craft').CraftId) =>
    chainMode() ? towerC().then((t) => t.chainTowerCraft(item)) : req<{ item: string; left: TowerView['left']; res: { wood: number; ore: number; crystal: number }; vault: VaultView }>('/api/tower/craft', { method: 'POST', body: JSON.stringify({ playerId, item }) }),
  market: (playerId: string) => (chainMode() ? marketC().then((m) => m.chainMarket()) : req<MarketView>('/api/market?' + qs({ playerId }))),
  marketOp: (playerId: string, body: MarketOpReq) =>
    chainMode() ? marketC().then((m) => m.chainMarketOp(body)) : req<{ market: MarketView; vault: VaultView; sold?: { key: string; price: number; fee: number }; bought?: { key: string; price: number; from: string }; listed?: string; cancelled?: string }>(
      '/api/market', { method: 'POST', body: JSON.stringify({ playerId, ...body }) }),
  hatch: (playerId: string, slot: number) =>
    chainMode() ? town().then((t) => t.chainHatch(slot)) : req<{ got: string; rarity: Rarity; dupe: number; farm: FarmView }>('/api/farm/hatch', { method: 'POST', body: JSON.stringify({ playerId, slot }) }),
  /** what this player's saved builds did against other players' runs (not shown yet, and the latest few) */
  defense: (playerId: string) => req<DefenseView>('/api/defense?' + qs({ playerId })),
  /** the player read the card: results up to these totals are no longer new */
  defenseSeen: (playerId: string, total: { wins: number; losses: number }) => req<DefenseView>('/api/defense/seen', { method: 'POST', body: JSON.stringify({ playerId, ...total }) }),
  duel: (playerId: string) => req<DuelView>('/api/duel?' + qs({ playerId })),
  /** `build`: one of my saved builds (a duel); `rematch`: a lost defense entry's number (the server picks my side) */
  duelGo: (playerId: string, pick: { build: string } | { rematch: number }) => req<DuelResult>('/api/duel', { method: 'POST', body: JSON.stringify({ playerId, ...pick }) }),
  daily: (playerId: string) => req<DailyView>('/api/daily?' + qs({ playerId })),
  dailyClaim: (playerId: string) => req<DailyClaim>('/api/daily', { method: 'POST', body: JSON.stringify({ playerId }) }),
  leaderboard: (period: 'season' | 'day' = 'season', playerId?: string) =>
    req<LeaderboardResponse>('/api/leaderboard?' + qs({ period, playerId })),
};
