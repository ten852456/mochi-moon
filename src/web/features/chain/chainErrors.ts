/**
 * Player-facing text for a chain failure. The raw text (program logs, RPC errors) stays in the console; the player
 * reads what happened and what to do. Pure (no DOM, no chain): tests/chain-errors-check.ts.
 */
import { L } from '../../../shared/i18n';

/** mochi-game GameError, in its order: custom error 6000 + index (onchain/programs/mochi-game/src/lib.rs) */
export const GAME_ERRORS = [
  'BadStatus', 'BadPhase', 'Rejected', 'BatchSize', 'SeasonOver', 'SeasonRunning', 'PoolFull', 'BadLayout', 'SimVersion', 'NotOwner',
  'BadAccount', 'BadTime', 'NotRanked', 'BadProof', 'NotPrivate', 'BadCommit', 'Pending', 'NeedsRequest', 'BadAction', 'StaleCallback',
  'LogFull', 'NoRuns', 'FightInProgress', 'StaleChunk', 'BadArgs', 'NoSave', 'NoClimbLeft', 'StoreFull', 'NoItem', 'ClaimedToday',
  'NotEnough', 'SlotTaken', 'NotTradable', 'ListingGone',
  // the season lifecycle (season.rs)
  'NotAdmin', 'BadSeasonState', 'SeasonPaused', 'NotCurrentSeason', 'NotNextSeason', 'TooEarly', 'CurrentSeasonRunning',
  'NoticeTooShort', 'NextSeasonTaken', 'BadSeasonId', 'SeasonNotSetUp', 'NotUpgradeAuthority',
  // the guided first run (begin_guided)
  'GuidedUsed',
  // cross-shard matchmaking (layout 8)
  'WrongShard', 'DefensePending',
] as const;
export type GameErrorName = (typeof GAME_ERRORS)[number];

const BY_NAME: Partial<Record<GameErrorName, () => string>> = {
  BadStatus: () => L('สถานะบนเชนเปลี่ยนไปแล้ว ลองใหม่อีกครั้ง', 'Your game moved on meanwhile: try again'),
  BadPhase: () => L('ตอนนี้ทำแบบนี้ไม่ได้', 'You cannot do that right now'),
  Rejected: () => L('กติกาของเกมไม่อนุญาตการกระทำนี้', 'The game rules do not allow that'),
  SeasonOver: () => L('ซีซันนี้จบแล้ว', 'This season has ended'),
  SeasonRunning: () => L('ซีซันยังไม่จบ', 'The season is still running'),
  PoolFull: () => L('สนามของซีซันเต็มแล้ว', 'This season’s arena is full'),
  WrongShard: () => L('สนามของซีซันเปลี่ยนไปแล้ว ลองใหม่อีกครั้ง', 'The season’s arena moved on meanwhile: try again'),
  DefensePending: () => L('กำลังบันทึกผลรอบก่อนให้ผู้เล่นคนอื่น ลองใหม่อีกครั้ง', 'Your last run’s results are still being recorded for other players: try again'),
  SimVersion: () => L('เกมบนเชนเป็นเวอร์ชันใหม่กว่า: โหลดหน้าใหม่', 'The game on chain is newer: reload the page'),
  BadLayout: () => L('เกมบนเชนเป็นเวอร์ชันใหม่กว่า: โหลดหน้าใหม่', 'The game on chain is newer: reload the page'),
  NotOwner: () => L('กระเป๋านี้ไม่ใช่เจ้าของบัญชีนี้', 'This wallet does not own that account'),
  Pending: () => L('การกระทำก่อนหน้ายังรอผลสุ่มอยู่ รอสักครู่', 'Your last action is still waiting for its roll: wait a moment'),
  StaleCallback: () => L('ผลสุ่มนี้มาช้าเกินไป ลองใหม่', 'That roll came back too late: try again'),
  NoRuns: () => L('วันนี้ใช้รอบฟรีไปแล้ว และไม่มีตั๋ว (คราฟตั๋วได้ในเมือง)', 'No runs left today and no ticket (craft one in the town)'),
  FightInProgress: () => L('ยังปีนหอคอยค้างอยู่', 'A Tower climb is still running'),
  StaleChunk: () => L('ส่วนนี้ของการปีนส่งไปแล้ว กำลังไปต่อ', 'That part of the climb was already played: going on'),
  NoSave: () => L('ฮีโร่ตัวนี้ยังไม่มี build ในสมุดฮีโร่', 'That hero has no Save in the Hero Book'),
  NoClimbLeft: () => L('วันนี้ไม่เหลือรอบปีนแบบนับคะแนน', 'No counted climb left today'),
  StoreFull: () => L('คลังเต็มแล้ว', 'Your store is full'),
  NoItem: () => L('ไม่มีของชิ้นนี้แล้ว', 'That item is gone'),
  ClaimedToday: () => L('วันนี้รับตราไปแล้ว', 'You already claimed a Seal today'),
  NotEnough: () => L('ไม่พอ', 'Not enough'),
  SlotTaken: () => L('ช่องนี้มีของแล้ว', 'That slot is taken'),
  NotTradable: () => L('ของชิ้นนี้ขายไม่ได้', 'That item cannot be traded'),
  ListingGone: () => L('รายการนี้ขายไปแล้วหรือราคาสูงขึ้น', 'That listing is gone or costs more now'),
  SeasonPaused: () => L('ซีซันหยุดชั่วคราว ลองใหม่ภายหลัง', 'The season is paused: try again later'),
  NotCurrentSeason: () => L('ซีซันเปลี่ยนแล้ว: โหลดหน้าใหม่', 'The season changed: reload the page'),
};

/**
 * A VRF wait's retry (retry_vrf / retry_request / retry_farm_request / retry_crack / retry_tower_seed) that failed:
 * null when the program only said "not timed out yet" (BadTime, expected until VRF_TIMEOUT_SLOTS), else what went
 * wrong, short. The waits keep the last one and show it if they give up: a callback that fails every time (the town's
 * season turn on an old Monument, 2026-12-21) then reads as its cause, not only as "waited too long".
 */
export function vrfRetryFailure(e: unknown): string | null {
  const raw = (e as { raw?: string })?.raw ?? (e instanceof Error ? e.message : String(e));
  const g = gameErrorOf(raw);
  if (g === 'BadTime') return null;
  return g ?? raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}
/** the give-up message of a VRF wait, with the last failed retry when there was one */
export const noRandomness = (what: string, secs: number, lastRetry: string | null, tail = '') =>
  `${what}: no randomness answer after ${secs} s${lastRetry ? ` (last retry: ${lastRetry})` : ''}${tail}`;

/** the GameError a raw message names: "Error Code: NoRuns" (program log) or {"Custom":6021} (status) */
export function gameErrorOf(raw: string): GameErrorName | null {
  const named = /Error Code: (\w+)/.exec(raw)?.[1];
  if (named && (GAME_ERRORS as readonly string[]).includes(named)) return named as GameErrorName;
  const dec = /"Custom":\s*(\d+)/.exec(raw)?.[1];
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(raw)?.[1];
  const n = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : null;
  return n === null ? null : (GAME_ERRORS[n - 6000] ?? null);
}

/** The player's text for a raw chain error message (unchanged when it is not a chain error) */
export function friendlyChainError(raw: string): string {
  const g = gameErrorOf(raw);
  if (g) return BY_NAME[g]?.() ?? L('การกระทำนี้ไม่ผ่าน ลองใหม่อีกครั้ง', 'That did not go through: try again');
  if (/insufficient (funds|lamports)|no record of a prior credit/i.test(raw)) return L('SOL ไม่พอจ่ายค่าธรรมเนียม', 'Not enough SOL to pay the fee');
  if (/blockhash not found|block height exceeded/i.test(raw)) return L('ธุรกรรมหมดเวลา ลองใหม่อีกครั้ง', 'The transaction expired: try again');
  if (/^transaction timeout$/.test(raw.trim())) return L('เครือข่ายยืนยันไม่ทัน การกระทำอาจยังเข้าเชน: ตรวจอีกครั้งในอีกครู่', 'The network did not confirm in time. Your action may still land: check again in a moment');
  if (/no randomness answer/i.test(raw)) {
    const why = /\(last retry: ([^)]+)\)/.exec(raw)?.[1];
    return L('ระบบสุ่ม (VRF) ยังไม่ตอบ กดอีกครั้งเพื่อรอต่อ', 'The randomness oracle (VRF) has not answered yet: press again to keep waiting') + (why ? ` (${why})` : '');
  }
  if (/^offline:/.test(raw.trim())) return L('ออฟไลน์อยู่: ความคืบหน้าของคุณปลอดภัยบนเชน ลองอีกครั้งเมื่อกลับมาออนไลน์', 'You are offline: your progress is safe on chain. Try again when you are back online');
  if (/failed to fetch|networkerror|fetch failed|ECONNREFUSED/i.test(raw)) return L('ติดต่อเครือข่ายไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่', 'Cannot reach the network: check your connection and try again');
  if (/User rejected|rejected the request/i.test(raw)) return L('ยกเลิกใน wallet แล้ว', 'Cancelled in your wallet');
  if (/\b429\b|too many requests|rate limit/i.test(raw)) return L('เครือข่ายมีคนใช้มาก รอสักครู่แล้วลองใหม่', 'The network is busy: wait a moment and try again');
  if (/TEE login: no answer|TEE auth|devnet-tee/i.test(raw)) return L('เข้าสู่ระบบ MagicBlock TEE ไม่ได้ตอนนี้ ลองใหม่อีกครั้ง', 'Could not log in to the MagicBlock TEE right now: try again');
  if (/: no answer after \d+ s$/.test(raw.trim())) return L('เครือข่ายตอบช้า ลองใหม่อีกครั้ง', 'The network is slow to answer: try again');
  if (/\b50[0-4]\b|bad gateway|service unavailable/i.test(raw)) return L('เครือข่ายขัดข้องชั่วคราว ลองใหม่อีกครั้ง', 'The network is having a problem: try again');
  return raw;
}
