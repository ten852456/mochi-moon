// The town's first week (owner 2026-12-12, docs/design/retention.md "First week"): after the First steps card
// (firstSteps.ts), the same card shows 5 goals that make the town's first week, one at a time with a Go button. When
// all 5 are done the player gets one moment, "The town is restored!", with the title the server now holds for them
// (shared/rank.ts 'townRestored', from the same records) and "play at your own pace from here": the long tail is
// optional. The near-goal bar (townHud.ts, goalPick.ts) takes these goals first while the week is open.
// The newbie boost (sim/farm.ts NEWBIE_DAYS) ends as "welcome gift complete", said once, not a silent drop.
// Display only: every goal is read from records the town already has; nothing here changes a rule or a number.
import { L } from '../../../shared/i18n';
import * as F from '../../../sim/farm';
import { track } from '../../app/track';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import * as DG from '../town/dailyGift';
import { farm } from '../town/farmUI';
import type { Goal } from '../town/goalPick';
import { BUILDING_BY_ID } from '../town/townData';

/** the run goal: a Moon Sprint with all 5 wins, or a Classic run with this many */
export const WEEK_CLASSIC_WINS = 7;
/** the landmark level goal */
export const WEEK_LV = 3;

const KEY = () => 'mm.week.v1:' + M.playerId();
const DONE_KEY = () => 'mm.week.done:' + M.playerId();
const GIFT_KEY = () => 'mm.newbie:' + M.playerId();
const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked: worked out again from the records */
  }
};

export type WeekId = 'repair' | 'lv3' | 'egg' | 'run' | 'chest';
interface WeekGoal {
  id: WeekId;
  /** how far, 0..1 (1 = done) */
  p: number;
  th: string;
  en: string;
  /** the short line on the bar's chip */
  sub: string;
  a: string;
  i: string;
}
const bname = (b: F.Building) => BUILDING_BY_ID[b]?.name ?? b;

/** the 5 goals as they stand now (null before the town and the Moon Gift are in) */
export function weekGoals(): WeekGoal[] | null {
  const f = farm;
  const d = DG.daily();
  if (!f || !d) return null;
  const fixed = F.BUILDING_IDS.filter((b) => f.lv[b] > F.RUIN_LV);
  const ruin = F.BUILDING_IDS.find((b) => f.lv[b] <= F.RUIN_LV) ?? 'lumber';
  const top = F.BUILDING_IDS.reduce((x, y) => (f.lv[y] > f.lv[x] ? y : x), 'lumber' as F.Building);
  const hatching = f.machines.filter((m): m is NonNullable<typeof m> => !!m && m.total > 0);
  const eggP = f.cosmetics.length > 0 ? 1 : hatching.length ? Math.min(0.95, Math.max(...hatching.map((m) => 0.5 + 0.5 * (1 - m.left / m.total)))) : f.eggs.length ? 0.3 : 0;
  const best = M.localHistory().reduce((x, r) => Math.max(x, r.rules === 'sprint' ? r.wins / 5 : r.wins / WEEK_CLASSIC_WINS), 0);
  const runBest = M.localHistory().reduce((x, r) => Math.max(x, r.wins), 0);
  return [
    { id: 'repair', p: fixed.length / 3, th: 'ซ่อมอาคารครบทั้ง 3 แห่ง', en: 'Repair all 3 landmarks', sub: `${fixed.length}/3`, a: 'goto', i: ruin },
    { id: 'lv3', p: Math.min(1, f.lv[top] / WEEK_LV), th: `อัปเกรดอาคารให้ถึง Lv${WEEK_LV}`, en: `Raise a landmark to Lv${WEEK_LV}`, sub: `${bname(top)} Lv${f.lv[top]}/${WEEK_LV}`, a: 'goto', i: top },
    { id: 'egg', p: eggP, th: 'ฟักไข่ใบแรก (ชนะ 3+ ในรอบเดียวได้ไข่)', en: 'Hatch your first egg (3+ wins in a run lay one)', sub: eggP >= 1 ? '✓' : hatching.length ? L('กำลังฟัก', 'hatching') : f.eggs.length ? L('ใส่เครื่องฟัก', 'put it in') : L('ชนะ 3+', '3+ wins'), a: 'goto', i: 'hatch' },
    { id: 'run', p: Math.min(1, best), th: `จบ Sprint ชนะครบ 5 หรือรอบปกติชนะ ${WEEK_CLASSIC_WINS}+`, en: `Win all 5 in a Sprint, or ${WEEK_CLASSIC_WINS}+ in a Classic run`, sub: L(`ดีสุด ชนะ ${runBest}`, `best: ${runBest} wins`), a: 'enterArena', i: '' },
    { id: 'chest', p: Math.min(1, d.n / d.steps), th: 'เปิดหีบของขวัญจันทราใบแรก (วันที่ 7)', en: 'Open your first Moon Gift chest (day 7)', sub: `${Math.min(d.n, d.steps)}/${d.steps}`, a: 'giftOpen', i: '' },
  ];
}

/** goals done once stay done (a landmark a calamity damages later does not undo the week) */
function progress() {
  const gs = weekGoals();
  if (!gs) return null;
  let done: Set<string>;
  try {
    done = new Set(JSON.parse(get(KEY()) ?? '[]') as string[]);
  } catch {
    done = new Set();
  }
  let changed = false;
  for (const g of gs)
    if (g.p >= 1 && !done.has(g.id)) {
      done.add(g.id);
      changed = true;
    }
  if (changed) set(KEY(), JSON.stringify([...done]));
  return { gs, done, next: gs.find((g) => !done.has(g.id)) ?? null };
}

/** the week is open: the First steps are over (the caller says) and a goal is left */
let stepsOver = false;
export function weekOpen(firstStepsDone: boolean): boolean {
  stepsOver = firstStepsDone;
  const p = firstStepsDone ? progress() : null;
  return !!p?.next;
}

/** the card in the Today card ('' while the First steps run, before the data is in, or once the week is done) */
export function firstWeekHTML(): string {
  if (!stepsOver) return '';
  const p = progress();
  if (!p?.next) return '';
  const n = p.gs.filter((g) => p.done.has(g.id)).length;
  const g = p.next;
  return `<div class="fsteps fweek glass" role="status"><small>${L('สัปดาห์แรกของเมือง', "The town's first week")} ${n}/${p.gs.length}</small>
    <b>${esc(L(g.th, g.en))}</b>
    <span class="fsteps-b"><button class="small primary" data-a="${g.a}"${g.i ? ` data-i="${esc(g.i)}"` : ''} data-week="${g.id}">${L('ไปเลย', 'Go')}</button></span>
    <span class="fsteps-dots">${p.gs.map((x) => `<i class="${p.done.has(x.id) ? 'on' : x === g ? 'now' : ''}" title="${esc(L(x.th, x.en))}"></i>`).join('')}</span></div>`;
}

/** the bar's goals while the week is open: the ones not done yet, the closest first (goalPick.ts puts them first) */
export function weekBarGoals(): Goal[] {
  if (!stepsOver) return [];
  const p = progress();
  if (!p?.next) return [];
  return p.gs
    .filter((g) => !p.done.has(g.id))
    .sort((a, b) => b.p - a.p)
    .map((g) => ({ kind: 'week', p: g.p, ready: false, week: { id: g.id, t: L(g.th, g.en), sub: g.sub, a: g.a, i: g.i } }));
}

// ---------- the moment ----------
let open = false;
export const weekDoneOpen = () => open;
/** every goal done and the moment not shown yet in this browser: show it (once) */
export function maybeWeekDone(blocked: boolean) {
  if (open || blocked || !stepsOver || get(DONE_KEY())) return;
  const p = progress();
  if (!p || p.next) return;
  set(DONE_KEY(), '1');
  open = true;
  track('first_week', { act: 'done' });
}
export function closeWeekDone() {
  open = false;
}
export function weekDoneHTML(): string {
  if (!open) return '';
  const f = farm;
  const boost = f && f.newbie > 0 ? Math.round(f.newbie * 100) : 0;
  const gift = boost
    ? L(`ของขวัญต้อนรับ (ผลผลิต +${boost}%) ยังอยู่อีกไม่กี่วัน แล้วเมืองจะเดินตามจังหวะของมันเอง`, `Your welcome gift (+${boost}% output) runs a few more days, then the town keeps its own pace`)
    : L('ของขวัญต้อนรับครบแล้ว: เมืองเดินตามจังหวะของมันเอง', 'Your welcome gift is complete: the town keeps its own pace');
  return `<div class="modal town-modal pop" data-a="weekClose" role="dialog" aria-modal="true" aria-label="${esc(L('เมืองฟื้นแล้ว', 'The town is restored'))}">
    <div class="town-box fw-box"><div class="fw-moon" aria-hidden="true">🌕</div>
    <h3>${L('เมืองฟื้นแล้ว!', 'The town is restored!')}</h3>
    <p>${L('คุณทำสัปดาห์แรกของเมืองครบทั้ง 5 ข้อ', "You finished all 5 of the town's first-week goals")}</p>
    <p class="fw-title">✦ ${L('ฉายาใหม่: ผู้ฟื้นฟูเมืองจันทรา', 'New title: Moon Town Restorer')} <small>${L('เลือกใช้ได้ที่โปรไฟล์', 'pick it on your profile')}</small></p>
    <p class="fw-gift">${esc(gift)}</p>
    <p class="fw-pace">${L('จากนี้เล่นตามสบาย: เมืองทำงานแม้ปิดเกม ของขวัญรายวันไม่หาย และเป้าใหม่จะอยู่บนแถบด้านบนเสมอ', 'From here, play at your own pace: the town works while you are away, the daily gift never runs away, and the next goals stay in the bar on top')}</p>
    <div class="actions"><button class="primary" data-a="weekClose" data-key="Enter">${L('เยี่ยม!', 'Lovely!')}</button></div></div></div>`;
}

// ---------- the welcome gift ends ----------
/**
 * The newbie boost fades to nothing over the first days. Said once when it is over (in a town that had it), so the
 * town getting slower reads as a gift completed, not as a loss. Returns the toast, or ''.
 */
export function welcomeGiftNote(): string {
  const f = farm;
  if (!f) return '';
  const was = get(GIFT_KEY());
  if (f.newbie > 0) {
    if (!was) set(GIFT_KEY(), 'on');
    return '';
  }
  if (was !== 'on') return '';
  set(GIFT_KEY(), 'told');
  return L('🎁 ของขวัญต้อนรับครบแล้ว: ผลผลิตพิเศษของเมืองใหม่จบลง เมืองเดินตามจังหวะของมันเอง', "🎁 Your welcome gift is complete: the new-town output boost is over, the town keeps its own pace");
}
