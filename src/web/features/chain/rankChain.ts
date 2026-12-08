/**
 * The leaderboard's Tower tab in chain mode: the season's Tower board (Fair column), read from the chain as the Tower
 * screen reads it. (The Ranked tab reads the chain in boardChain.ts.)
 */
import { L } from '../../../shared/i18n';
import type { Leaderboard } from '../records/meta';
import { chainParts } from './chain';
import { readBoard } from './towerChain';

export async function chainTowerLeaderboard(): Promise<Leaderboard> {
  const c = chainParts();
  if (!c) return { entries: [], chain: { note: L('ยังไม่ได้เชื่อมต่อเชน', 'Not connected to the chain yet') } };
  const fair = (await readBoard(c.cfg.season)).fair;
  return {
    entries: fair.map((r, i) => ({ rank: i + 1, name: r.me ? L('คุณ', 'You') : r.name, score: r.score, floor: r.floor, hero: r.team[0], me: r.me })),
    chain: { note: L('กระดาน Fair ของหอคอย อ่านจากเชน', 'The Tower’s Fair board, read from the chain') },
  };
}
