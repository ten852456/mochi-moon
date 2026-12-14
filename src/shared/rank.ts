/**
 * Moon Points (แต้มจันทร์), rank tiers and titles (ฉายา): the visible season ladder on top of the hidden rating.
 * Owner decision 2026-12-01 (design board "Rank-ladder"): numbers are a first proposal, tuned later, and live ONLY
 * in this file. Shared by the server (it decides) and the browser (it explains). Cosmetic only: nothing here ever
 * reaches a fight (arena equality); matchmaking keeps the hidden per-run rating (routes/fight.ts).
 */
import { EVENT_BADGES } from './eventReward';

export interface Text {
  th: string;
  en: string;
}

// ---------- points ----------

/**
 * Moon Points start with the next season (owner decision 2026-12-01): they count from `MOON_START` (an ISO date in
 * the server's environment, set by the owner at the season switch). Unset, or still ahead, = off everywhere: no
 * points, tiers, checkpoints, rank-ups or tier / place titles, and the screens say when they start.
 */
export interface MoonGate {
  on: boolean;
  /** ms timestamp of MOON_START, null = not set yet */
  start: number | null;
}
/** "Moon Points start next season (date)": the date only once MOON_START is set; shown in Thailand's time zone */
export function moonOffText(start: number | null, L: (th: string, en: string) => string): string {
  if (start === null || !Number.isFinite(start)) return L('แต้มจันทร์เริ่มนับซีซั่นหน้า', 'Moon Points start next season');
  const day = (loc: string) => new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(start);
  return L(`แต้มจันทร์เริ่มนับซีซั่นหน้า (${day('th-TH')})`, `Moon Points start next season (${day('en-GB')})`);
}

/** points a Ranked run pays by its wins (one row per band; the bands cover 0..10 wins with no gaps) */
export const MOON_TABLE: readonly { min: number; max: number; pts: number }[] = [
  { min: 0, max: 2, pts: -30 },
  { min: 3, max: 4, pts: 0 },
  { min: 5, max: 6, pts: 40 },
  { min: 7, max: 9, pts: 80 },
  { min: 10, max: 10, pts: 150 },
];
/** the table's points for a run with `wins` wins (past the table = its last row) */
export function basePoints(wins: number): number {
  const w = Math.max(0, Math.floor(wins));
  return (MOON_TABLE.find((r) => w >= r.min && w <= r.max) ?? MOON_TABLE[MOON_TABLE.length - 1]).pts;
}

/** season start boost: positive points ×2 on the first day, sliding to ×1 over this many days */
export const BOOST_DAYS = 14;
export const BOOST_START = 2;
/** the multiplier for positive points `ms` after the season started (1 after BOOST_DAYS; 2 dp) */
export function seasonMult(ms: number): number {
  const days = Math.max(0, ms) / 86_400_000;
  const m = BOOST_START - (BOOST_START - 1) * Math.min(1, days / BOOST_DAYS);
  return Math.round(m * 100) / 100;
}
/** what a run pays: the table's points, positive ones boosted (losses are never boosted) */
export function runPoints(wins: number, mult: number): number {
  const b = basePoints(wins);
  return b > 0 ? Math.round(b * Math.max(1, mult)) : b;
}

// ---------- tiers ----------

export type TierId = 'crescent' | 'half' | 'waxing' | 'full' | 'blood' | 'king';
export interface Tier {
  id: TierId;
  name: Text;
  /** points where the tier starts (its checkpoint); the king tier has the blood moon's and a place in the top KING_TOP */
  at: number;
  /** steps inside the tier (I..III), each STEP points; 1 = no steps */
  steps: number;
  /** emblem colour (CSS) */
  color: string;
}
/** points per step (I → II → III) */
export const STEP = 200;
/** the season's top this many (with blood-moon points) hold the king tier */
export const KING_TOP = 30;
export const TIERS: readonly Tier[] = [
  { id: 'crescent', name: { th: 'เสี้ยวจันทร์', en: 'Crescent' }, at: 0, steps: 3, color: '#ffe3a3' },
  { id: 'half', name: { th: 'ครึ่งดวง', en: 'Half Moon' }, at: 600, steps: 3, color: '#ffe3a3' },
  { id: 'waxing', name: { th: 'ข้างขึ้น', en: 'Waxing Moon' }, at: 1200, steps: 3, color: '#ffe3a3' },
  { id: 'full', name: { th: 'เต็มดวง', en: 'Full Moon' }, at: 1800, steps: 3, color: '#fff4e4' },
  { id: 'blood', name: { th: 'จันทราสีเลือด', en: 'Blood Moon' }, at: 2400, steps: 1, color: '#ff5f7e' },
  { id: 'king', name: { th: 'ราชันจันทรา', en: 'Moon Sovereign' }, at: 2400, steps: 1, color: '#ffd572' },
];
export const TIER_BY_ID = Object.fromEntries(TIERS.map((t) => [t.id, t])) as Record<TierId, Tier>;
const ROMAN = ['', 'I', 'II', 'III'];

export interface RankView {
  tier: TierId;
  /** 1..3 inside a stepped tier, 0 for blood / king */
  step: number;
  /** the points where this tier starts: the checkpoint you can't fall below once reached */
  floor: number;
  /** the next step or tier: its points and how many are missing (null at the top of the points ladder) */
  next: { tier: TierId; step: number; at: number } | null;
}
/** a stepped key ordered low → high: crescent I = 0 … full III = 11, blood = 12, king = 13 */
export const rankOrder = (r: Pick<RankView, 'tier' | 'step'>) => {
  const i = TIERS.findIndex((t) => t.id === r.tier);
  return i <= 3 ? i * 3 + Math.max(0, r.step - 1) : 12 + (i - 4);
};
/** the tier and step for `pts` points; `place` = 1-based place on the season board (for the king tier) */
export function rankOf(pts: number, place?: number | null): RankView {
  const p = Math.max(0, Math.floor(pts));
  if (p >= TIER_BY_ID.blood.at) {
    const king = !!place && place <= KING_TOP;
    return { tier: king ? 'king' : 'blood', step: 0, floor: TIER_BY_ID.blood.at, next: null };
  }
  let i = 0;
  while (i + 1 < 5 && p >= TIERS[i + 1].at) i++;
  const t = TIERS[i];
  const step = Math.min(t.steps, Math.floor((p - t.at) / STEP) + 1);
  const next = step < t.steps ? { tier: t.id, step: step + 1, at: t.at + step * STEP } : { tier: TIERS[i + 1].id, step: TIERS[i + 1].steps > 1 ? 1 : 0, at: TIERS[i + 1].at };
  return { tier: t.id, step, floor: t.at, next };
}
/** "ข้างขึ้น II" / "Waxing Moon II" (pass the picker, e.g. L from shared/i18n) */
export const rankName = (r: Pick<RankView, 'tier' | 'step'>, pick: (th: string, en: string) => string) => {
  const t = TIER_BY_ID[r.tier];
  return pick(t.name.th, t.name.en) + (t.steps > 1 && r.step ? ' ' + ROMAN[r.step] : '');
};
/** the checkpoint (a tier start) for a season peak: points never fall below it this season */
export const checkpointOf = (peak: number) => rankOf(peak).floor;
/** a run's new points: never below the checkpoint of the season's best (peak) */
export function applyRun(pts: number, peak: number, delta: number): { pts: number; peak: number } {
  const next = Math.max(checkpointOf(Math.max(pts, peak)), pts + delta, 0);
  return { pts: next, peak: Math.max(peak, next) };
}

// ---------- titles ----------

export type TitleId =
  | 'tower5' | 'tower10' | 'tower15' | 'tower20'
  | 'tierHalf' | 'tierWaxing' | 'tierFull' | 'tierBlood' | 'tierKing'
  | 'top1000' | 'top100' | 'top10'
  | 'moonEvents'
  | 'townRestored';
export interface TitleDef {
  id: TitleId;
  name: Text;
  /** how it is earned, shown on a locked title */
  how: Text;
  color: string;
}
export const TITLES: readonly TitleDef[] = [
  // first (these two): the title shown by default is the last earned in this order, and these must not hide a rank or Tower title
  { id: 'moonEvents', name: { th: 'ผู้ผ่านทุกจันทร์', en: 'Every Moon Weathered' }, how: { th: 'ได้ตราอีเวนต์ประจำวันครบ 7 แบบ', en: 'Collect all 7 Daily Event badges' }, color: '#b2ebcb' },
  { id: 'townRestored', name: { th: 'ผู้ฟื้นฟูเมืองจันทรา', en: 'Moon Town Restorer' }, how: { th: 'ทำเป้าสัปดาห์แรกของเมืองครบ 5 ข้อ', en: "Finish the town's 5 first-week goals" }, color: '#ffe3a3' },
  { id: 'tower5', name: { th: 'ผู้ปราบเมือก', en: 'Slime Slayer' }, how: { th: 'ผ่านหอคอยชั้น 5', en: 'Clear Tower floor 5' }, color: '#b2ebcb' },
  { id: 'tower10', name: { th: 'ผู้ทลายประตูหิน', en: 'Gatebreaker' }, how: { th: 'ผ่านหอคอยชั้น 10', en: 'Clear Tower floor 10' }, color: '#9ccbff' },
  { id: 'tower15', name: { th: 'ผู้ดับโคมวิญญาณ', en: 'Lantern Snuffer' }, how: { th: 'ผ่านหอคอยชั้น 15', en: 'Clear Tower floor 15' }, color: '#c49cff' },
  { id: 'tower20', name: { th: 'ราชันยอดจันทรา', en: 'King of the Moon Peak' }, how: { th: 'ผ่านหอคอยชั้น 20', en: 'Clear Tower floor 20' }, color: '#ffd572' },
  { id: 'tierHalf', name: { th: 'ผู้ตามแสงจันทร์', en: 'Moonlight Seeker' }, how: { th: 'ถึงแรงค์ครึ่งดวง', en: 'Reach Half Moon' }, color: '#ffe3a3' },
  { id: 'tierWaxing', name: { th: 'ผู้ไต่ข้างขึ้น', en: 'Waxing Climber' }, how: { th: 'ถึงแรงค์ข้างขึ้น', en: 'Reach Waxing Moon' }, color: '#ffe3a3' },
  { id: 'tierFull', name: { th: 'ผู้เห็นจันทร์เต็มดวง', en: 'Full Moon Witness' }, how: { th: 'ถึงแรงค์เต็มดวง', en: 'Reach Full Moon' }, color: '#fff4e4' },
  { id: 'tierBlood', name: { th: 'ผู้ล่าจันทราสีเลือด', en: 'Blood Moon Hunter' }, how: { th: 'ถึงแรงค์จันทราสีเลือด', en: 'Reach Blood Moon' }, color: '#ff9ab0' },
  { id: 'tierKing', name: { th: 'ราชันจันทรา', en: 'Moon Sovereign' }, how: { th: `อยู่ใน ${KING_TOP} อันดับแรกของซีซั่น`, en: `Be in the season's top ${KING_TOP}` }, color: '#ffd572' },
  { id: 'top1000', name: { th: 'ดาวพันดวง', en: 'One of a Thousand Stars' }, how: { th: 'ติด 1000 อันดับแรก', en: 'Reach the top 1000' }, color: '#d4c8f7' },
  { id: 'top100', name: { th: 'ยอดฝีมือร้อยจันทร์', en: 'Hundred Moons Ace' }, how: { th: 'ติด 100 อันดับแรก', en: 'Reach the top 100' }, color: '#ffb3c7' },
  { id: 'top10', name: { th: 'สิบดาวเหนือจันทร์', en: 'Top Ten Under the Moon' }, how: { th: 'ติด 10 อันดับแรก', en: 'Reach the top 10' }, color: '#ffd572' },
];
export const TITLE_BY_ID = Object.fromEntries(TITLES.map((t) => [t.id, t])) as Record<TitleId, TitleDef>;
export const isTitle = (x: unknown): x is TitleId => typeof x === 'string' && Object.hasOwn(TITLE_BY_ID, x);
/** Tower first clears (floor) → title */
export const TOWER_TITLES: readonly [number, TitleId][] = [[5, 'tower5'], [10, 'tower10'], [15, 'tower15'], [20, 'tower20']];
/** season board places → title (the best one held) */
export const TOP_TITLES: readonly [number, TitleId][] = [[10, 'top10'], [100, 'top100'], [1000, 'top1000']];
const TIER_TITLE: Partial<Record<TierId, TitleId>> = { half: 'tierHalf', waxing: 'tierWaxing', full: 'tierFull', blood: 'tierBlood', king: 'tierKing' };

/** what a player has done this season, the input to every title and badge */
export interface Feats {
  /** Tower first clears this season (floors) */
  towerClears: number[];
  /** season peak points and current place on the season board (null = not on it) */
  peak: number;
  place: number | null;
  /** lifetime stats */
  tenWins: number;
  bestStreak: number;
  /** best Tower floor this season (0 = none) */
  towerBest: number;
  /** Daily Event badges collected, lifetime (shared/eventReward.ts; absent = 0) */
  eventBadges?: number;
  /** the town's 5 first-week goals are done (web/features/tutorial/firstWeek.ts; absent = no) */
  townWeek?: boolean;
}
/** every title the feats earn, in TITLES order */
export function titlesEarned(f: Feats): TitleId[] {
  const got = new Set<TitleId>();
  for (const [floor, id] of TOWER_TITLES) if (f.towerClears.some((c) => c >= floor)) got.add(id);
  const peakRank = rankOf(f.peak, f.place);
  for (const t of TIERS.slice(1, 5)) if (f.peak >= t.at) got.add(TIER_TITLE[t.id]!);
  if (peakRank.tier === 'king') got.add('tierKing');
  if (f.place && f.peak > 0) for (const [n, id] of TOP_TITLES) if (f.place <= n) got.add(id);
  if ((f.eventBadges ?? 0) >= EVENT_BADGES) got.add('moonEvents');
  if (f.townWeek) got.add('townRestored');
  return TITLES.map((t) => t.id).filter((id) => got.has(id));
}

// ---------- badges (3 slots on the name card) ----------

export type BadgeId = 'tier' | 'tower' | 'tenwin' | 'streak' | 'top' | 'events';
export const BADGE_SLOTS = 3;
export const BADGE_IDS: readonly BadgeId[] = ['tier', 'tower', 'tenwin', 'streak', 'top', 'events'];
export const isBadge = (x: unknown): x is BadgeId => typeof x === 'string' && (BADGE_IDS as readonly string[]).includes(x);
export const BADGE_INFO: Record<BadgeId, { name: Text; color: string }> = {
  tier: { name: { th: 'แรงค์สูงสุดซีซั่นนี้', en: 'Season best rank' }, color: '#4b3c8a' },
  tower: { name: { th: 'หอคอยสูงสุด', en: 'Tower best' }, color: '#9ccbff' },
  tenwin: { name: { th: 'รอบ 10 ชนะ', en: '10-win runs' }, color: '#ffd572' },
  streak: { name: { th: 'ชนะติดกันสูงสุด', en: 'Best win streak' }, color: '#b2ebcb' },
  top: { name: { th: 'อันดับซีซั่น', en: 'Season place' }, color: '#ff9ec4' },
  events: { name: { th: 'ตราอีเวนต์ประจำวัน', en: 'Daily Event badges' }, color: '#9be0c0' },
};
/** one shown badge: its id and the value on it ("F10", "x3", "#10", a rank key) */
export interface Badge {
  id: BadgeId;
  v: string;
}
/** the badges the feats can show (only ones with something to show), in BADGE_IDS order */
export function badgesEarned(f: Feats): Badge[] {
  const out: Badge[] = [];
  const peak = rankOf(f.peak, f.place);
  if (f.peak > 0) out.push({ id: 'tier', v: `${peak.tier}${peak.step ? '-' + peak.step : ''}` });
  if (f.towerBest > 0) out.push({ id: 'tower', v: `F${f.towerBest}` });
  if (f.tenWins > 0) out.push({ id: 'tenwin', v: `x${f.tenWins}` });
  if (f.bestStreak > 0) out.push({ id: 'streak', v: `${f.bestStreak}` });
  if (f.place && f.place <= 1000 && f.peak > 0) out.push({ id: 'top', v: `#${f.place}` });
  if ((f.eventBadges ?? 0) > 0) out.push({ id: 'events', v: `${f.eventBadges}/${EVENT_BADGES}` });
  return out;
}

/** the name card others see (VS intro, leaderboard, profile) */
export interface NameCard {
  name: string;
  title: TitleId | null;
  tier: TierId;
  step: number;
  pts: number;
  place: number | null;
  badges: Badge[];
  /** name-plate frame: the best tier reached this season (a first-time reward), null = plain */
  frame: TierId | null;
  /** Moon Points are off (before MOON_START): screens show no tier for it */
  off?: true;
}
