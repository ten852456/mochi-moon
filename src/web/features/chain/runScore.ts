/**
 * A Ranked run's board score on chain (program lib.rs run_score), read back. Pure, no wallet code: the profile, the
 * leaderboard and the wallet panel all show a score through here, so they can never disagree.
 */
import { L } from '../../../shared/i18n';

/**
 * wins × 10,000 + (100 − losses) × 100 + (100 − end day), back in its parts (0 = no finished Ranked run).
 * With 0 losses the middle part is a full 10,000 and carries into the wins: no run has 100 losses, so a remainder
 * under 100 is that case.
 */
export function runOfScore(score: number) {
  const carry = score % 10_000 < 100;
  return {
    wins: Math.floor(score / 10_000) - (carry ? 1 : 0),
    losses: carry ? 0 : 100 - Math.floor((score % 10_000) / 100),
    day: 100 - (score % 100),
  };
}
/** "8W · 7L · day 15" */
export function bestRunText(score: number): string {
  if (!score) return L('ยังไม่มี', 'none yet');
  const { wins, losses, day } = runOfScore(score);
  return L(`ชนะ ${wins} · แพ้ ${losses} · วัน ${day}`, `${wins}W · ${losses}L · day ${day}`);
}
