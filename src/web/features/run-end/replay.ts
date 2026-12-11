/**
 * The next run, one tap away, and the one goal nearest to the player.
 * - `replayPlan`: what "Play again" does for the last hero and mode (the run-end screen and the town's shortcut):
 *   the same hero in the same mode when that is possible right now, else what it does instead, said on the button.
 *   A Ranked ticket is never spent without the button saying so.
 * - `nearestGoal`: of the goals the browser already has the numbers for, the one with the smallest share of its way
 *   left. Only things that exist in the game (Moon tiers and their titles, the crown, Seals, line rank, the Tower).
 * Pure: ui.ts hands in the state and acts on the result.
 */
import { L } from '../../../shared/i18n';
import * as RK from '../../../shared/rank';

export type ArenaMode = 'casual' | 'ranked';

// ---------- play again ----------

export interface ReplayInput {
  hero: string;
  heroName: string;
  mode: ArenaMode;
  /** the last run's rules (a Casual run only: Ranked is always Classic) */
  rules?: 'classic' | 'sprint';
  /** on chain the program deals the heroes: always the hero pick */
  chain: boolean;
  /** this hero can start a Casual run now (owned or on today's free rotation) */
  casualOk: boolean;
  /** Ranked needs a ticket and none is left */
  noTicket: boolean;
  /** the server's Ranked offer: its heroes, or null while it is on its way / could not be fetched */
  rankedOffer: string[] | null;
}
export interface ReplayPlan {
  /** start = the run starts at once in the day-1 shop; pick = the hero pick opens */
  go: 'start' | 'pick';
  mode: ArenaMode;
  /** the rules the next run starts with: the last Casual run's, Classic for anything else */
  rules: 'classic' | 'sprint';
  /** the same hero and the same mode as the last run */
  same: boolean;
  label: string;
  /** the small line on the button: the mode and what it costs, or why it is not the same run again */
  note: string;
}

export function replayPlan(i: ReplayInput): ReplayPlan {
  const p = plan(i);
  // a Sprint is repeated as a Sprint and says so on the button (on chain too: begin_sprint); after Ranked the next run
  // is Classic
  const sprint = i.mode === 'casual' && i.rules === 'sprint';
  const note = !sprint ? p.note : p.go === 'start' ? L('สปรินต์ · ชนะ 5 · ฟรี', 'Sprint · 5 wins · free') : i.chain ? L('สปรินต์ · เลือกฮีโร่', 'Sprint · choose a hero') : p.note;
  return { ...p, rules: sprint ? 'sprint' : 'classic', note };
}
function plan(i: ReplayInput): Omit<ReplayPlan, 'rules'> {
  const again = L('เล่นอีกรอบ', 'Play again');
  if (i.chain) return { go: 'pick', mode: i.mode, same: false, label: again, note: L('เลือกฮีโร่', 'choose a hero') };
  const away = L(`วันนี้เล่น ${i.heroName} ไม่ได้`, `${i.heroName} is not playable today`);
  if (i.mode === 'casual') {
    return i.casualOk
      ? { go: 'start', mode: 'casual', same: true, label: `${again} · ${i.heroName}`, note: L('ทั่วไป · ฟรี', 'Casual · free') }
      : { go: 'pick', mode: 'casual', same: false, label: L('เล่นอีกรอบ: เลือกฮีโร่', 'Play again: choose a hero'), note: away };
  }
  if (i.noTicket) {
    const none = L('ไม่มีตั๋วแรงค์', 'no Ranked ticket');
    return i.casualOk
      ? { go: 'start', mode: 'casual', same: false, label: `${L('เล่นอีกรอบ (ทั่วไป)', 'Play again (Casual)')} · ${i.heroName}`, note: `${none} · ${L('ทั่วไปฟรี', 'Casual is free')}` }
      : { go: 'pick', mode: 'casual', same: false, label: L('เล่นอีกรอบ (ทั่วไป): เลือกฮีโร่', 'Play again (Casual): choose a hero'), note: `${none} · ${away}` };
  }
  const ticket = L('แรงค์ · ใช้ตั๋ว 1 ใบ', 'Ranked · uses 1 ticket');
  if (i.rankedOffer?.includes(i.hero)) return { go: 'start', mode: 'ranked', same: true, label: `${again} · ${i.heroName}`, note: ticket };
  return {
    go: 'pick', mode: 'ranked', same: false, label: L('เล่นแรงค์อีกรอบ: เลือกฮีโร่', 'Play Ranked again: choose a hero'),
    note: i.rankedOffer ? L(`แรงค์สุ่มฮีโร่ชุดใหม่ (ไม่มี ${i.heroName}) · ใช้ตั๋ว 1 ใบ`, `Ranked dealt new heroes (no ${i.heroName}) · uses 1 ticket`) : ticket,
  };
}

// ---------- the nearest goal ----------

export type GoalKind = 'moon' | 'crown' | 'seal' | 'flawless' | 'best' | 'team' | 'line' | 'tower';
export interface Goal {
  kind: GoalKind;
  text: string;
  /** share of the way already done, 0..1 (the card's bar) */
  done: number;
}
export interface GoalInput {
  heroName: string;
  won: boolean;
  wins: number;
  losses: number;
  winTarget: number;
  /** a Moon Sprint: the goals of one Classic run (crown, flawless crown, first Seal, best wins) are not said after it */
  sprint?: boolean;
  /** this hero has worn the crown / a flawless crown was ever won / best wins in one run (after this run) */
  crowned: boolean;
  flawless: boolean;
  bestWins: number;
  /** Moon Points after this run (a Ranked run, Moon Points counting), else null */
  moonPts: number | null;
  /** Seals owned or waiting (null = the store is not loaded) and the wins one run needs for a Seal */
  seals: number | null;
  sealWins: number;
  /** this hero's line: its name, its rank now and the rank that unlocks C Seals (null = unknown) */
  line: { name: string; rank: number; need: number } | null;
  /** owned heroes with a Hero Book build, of the 3 a Tower climb needs (null = unknown) */
  team: number | null;
  /** best Tower floor first-cleared this season (null = the Tower is not open to this player or not loaded) */
  towerBest: number | null;
}

const titleName = (id: RK.TitleId) => L(RK.TITLE_BY_ID[id].name.th, RK.TITLE_BY_ID[id].name.en);
const TIER_TITLE: Partial<Record<RK.TierId, RK.TitleId>> = { half: 'tierHalf', waxing: 'tierWaxing', full: 'tierFull', blood: 'tierBlood' };
const wins = (n: number) => (n === 1 ? 'win' : 'wins');

/** every goal with numbers behind it, each with the share of its way still to go (`left`, 0..1) */
function goals(i: GoalInput): (Goal & { left: number })[] {
  const out: (Goal & { left: number })[] = [];
  const add = (kind: GoalKind, left: number, text: string) => out.push({ kind, left, done: Math.max(0, Math.min(1, 1 - left)), text });
  // the next Moon step or tier (a new tier brings its title)
  if (i.moonPts !== null) {
    const r = RK.rankOf(i.moonPts);
    if (r.next) {
      const need = r.next.at - i.moonPts; // every step, and the last step up to the next tier, is RK.STEP points
      const name = RK.rankName(r.next, L);
      const title = r.next.tier !== r.tier ? TIER_TITLE[r.next.tier] : undefined;
      add('moon', need / RK.STEP, title
        ? L(`อีก ${need} แต้มจันทร์ถึง${name} · ได้ฉายา «${titleName(title)}»`, `${need} more Moon Points to ${name} · title «${titleName(title)}»`)
        : L(`อีก ${need} แต้มจันทร์ถึง${name}`, `${need} more Moon Points to ${name}`));
    }
  }
  // goals of one run: a run's wins do not carry over, so each says the whole target and how short this run fell
  const toGo = i.winTarget - i.wins;
  if (!i.sprint && !i.won && !i.crowned)
    add('crown', toGo / i.winTarget, L(`มงกุฎดวงจันทร์ของ ${i.heroName}: ชนะ ${i.winTarget} ในรอบเดียว (รอบนี้ ${i.wins} ขาดอีก ${toGo})`, `The moon crown for ${i.heroName}: ${i.winTarget} wins in one run (this run: ${i.wins}, ${toGo} short)`));
  if (!i.sprint && i.seals === 0 && i.wins < i.sealWins) {
    const n = i.sealWins - i.wins;
    add('seal', n / i.sealWins, L(`ตราใบแรก: ชนะ ${i.sealWins} ครั้งในรอบเดียว (รอบนี้ ${i.wins} ขาดอีก ${n})`, `Your first Seal: win ${i.sealWins} fights in one run (this run: ${i.wins}, ${n} short)`));
  }
  if (!i.sprint && i.won && i.losses > 0 && !i.flawless)
    add('flawless', i.losses / i.winTarget, L(`มงกุฎไร้พ่าย: ชนะ ${i.winTarget} แพ้ 0 (รอบนี้แพ้ ${i.losses})`, `A flawless crown: ${i.winTarget} wins, 0 losses (this run: ${i.losses})`));
  if (!i.sprint && !i.won && i.wins < i.bestWins) {
    const n = i.bestWins + 1 - i.wins;
    add('best', n / i.winTarget, L(`ชนะให้เกินสถิติ ${i.bestWins} ครั้งในรอบเดียวของคุณ (รอบนี้ ${i.wins})`, `Beat your best of ${i.bestWins} ${wins(i.bestWins)} in one run (this run: ${i.wins})`));
  }
  if (i.team !== null && i.team < 3) {
    const n = 3 - i.team;
    add('team', n / 3, L(`ทีมหอเวท ${i.team}/3: จบรอบด้วยฮีโร่ของคุณอีก ${n} ตัว`, `Tower team ${i.team}/3: finish a run with ${n} more of your heroes`));
  }
  if (i.line && i.line.rank > 0 && i.line.rank < i.line.need) {
    const n = i.line.need - i.line.rank;
    add('line', n / i.line.need, L(`แรงค์สาย${i.line.name} ${i.line.rank}/${i.line.need}: อีก ${n} ปลดตรา C`, `${i.line.name} line rank ${i.line.rank}/${i.line.need}: ${n} more unlocks C Seals`));
  }
  if (i.towerBest !== null && i.towerBest > 0 && (i.team ?? 0) >= 3) {
    const t = RK.TOWER_TITLES.find(([floor]) => floor > i.towerBest!);
    if (t) {
      const prev = [...RK.TOWER_TITLES].reverse().find(([floor]) => floor <= i.towerBest!)?.[0] ?? 0;
      const n = t[0] - i.towerBest;
      add('tower', n / (t[0] - prev), L(`หอเวท: อีก ${n} ชั้นถึงชั้น ${t[0]} ได้ฉายา «${titleName(t[1])}»`, `Tower: ${n} more ${n === 1 ? 'floor' : 'floors'} to floor ${t[0]} · title «${titleName(t[1])}»`));
    }
  }
  return out;
}

/** The one goal with the smallest share of its way left (earlier in the list wins a tie); null when none is in reach. */
export function nearestGoal(i: GoalInput): Goal | null {
  let best: (Goal & { left: number }) | null = null;
  for (const g of goals(i)) if (g.left > 0 && g.left < 1 && (!best || g.left < best.left)) best = g;
  return best ? { kind: best.kind, text: best.text, done: best.done } : null;
}
