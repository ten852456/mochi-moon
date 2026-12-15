/**
 * The top of the shop on a phone (design board "Shop"): the run as a path of days (won / lost dots, today big,
 * relic days marked, the crown at 10 wins, a bolt at a Moon Sprint's 5) and one "ทำต่อ: …" next-step line instead of the long hint boxes.
 * Pure HTML strings from the run state; nothing here changes the run.
 */
import { L } from '../../../shared/i18n';
import { sizeText } from './daySize';
import { rulesOf } from '../../../sim/rules';
import { priceOf, slotsFor, slotsOf, upgradeOf, type RunState } from '../../../sim/run';

const GIFT =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16v10H4zM2 7h20v3H2zM12 7v13M12 7c-2-4-6-4-6-1s6 1 6 1c0 0 6 2 6-1s-4-3-6 1" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
/** won / lost marks in the Thai UI: a lone "พ" in Kanit reads as a "W" (owner play-through 2026-12-02) */
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/></svg>';
/** the end of a Moon Sprint's path: a bolt, not a crown (a Sprint clear is not a crown) */
const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.6 2 5 13.4h5.6L9 22l9.6-12.2h-5.8z" fill="currentColor"/></svg>';
const CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="currentColor"/></svg>';
/** most day dots on the path (older days fold into "…") */
const MAX_DOTS = 9;

/** A relic day still ahead (picked or skipped ones are gone). */
const relicAhead = (r: RunState, d: number) => rulesOf(r).relicDays.includes(d) && !(r.relicDays ?? []).includes(d);

/**
 * Everything special about day d, most important first: relic, slot, then the shop's milestones (Lv3 upgrades,
 * star cards, the late shop), so the middle of a run has things to look forward to too.
 */
export function dayNewsList(r: RunState, d: number): string[] {
  const { lv3Day: LV3_DAY, starDay: STAR_DAY, lateDay: LATE_DAY } = rulesOf(r);
  return [
    relicAhead(r, d) ? L('เลือกของวิเศษ', 'pick a relic') : '',
    d > 1 && slotsFor(d) > slotsFor(d - 1) ? L('ช่อง skill +1', '+1 skill slot') : '',
    d === LV3_DAY ? L('อัปเกรด Lv3 ได้แล้ว', 'Lv3 upgrades open') : '',
    d === STAR_DAY ? L('การ์ดดาว ★ เริ่มมา', '★ star cards start') : '',
    d === LATE_DAY ? L('ร้านเน้นอัปเกรดของที่มี', 'the shop leans to upgrades') : '',
  ].filter(Boolean);
}

/** The most important news of day d (the path's caption, one line), '' = nothing. */
export const dayNews = (r: RunState, d: number) => dayNewsList(r, d)[0] ?? '';

/**
 * The run path: one dot per day (✓ won, ✕ lost, = draw), today big, gift on relic days, crown at the end.
 * `mins` (0 = leave it out): how long one day takes this player, said under the path ("Today: one fight, about 2 min").
 */
export function runPathHTML(r: RunState, mins = 0) {
  const end = Math.max(r.day + 3, 7);
  const start = Math.max(1, end - MAX_DOTS + 1);
  const byDay = new Map(r.log.map((e) => [e.day, e]));
  const dots: string[] = [];
  if (start > 1) dots.push('<i class="rp-more" aria-hidden="true">…</i>');
  for (let d = start; d <= end; d++) {
    const e = byDay.get(d);
    let cls = 'rp-d';
    let txt = String(d);
    let label = L(`วันที่ ${d}`, `Day ${d}`);
    if (d < r.day && e) {
      cls += e.won ? ' won' : e.draw ? ' draw' : ' lost';
      txt = e.won ? L(TICK, 'W') : e.draw ? '=' : L(CROSS, 'L');
      label += `: ${e.won ? L('ชนะ', 'won') : e.draw ? L('เสมอ', 'draw') : L('แพ้', 'lost')}`;
    } else if (d === r.day) {
      cls += ' now';
      label += ` (${L('วันนี้', 'today')})`;
    } else if (relicAhead(r, d)) {
      cls += ' relic';
      txt = GIFT;
      label += `: ${L('ของวิเศษ', 'relic')}`;
    } else cls += ' later';
    dots.push(`<i class="${cls}" title="${label}" aria-label="${label}">${txt}</i>`);
  }
  // caption: the next special day ahead, and the goal
  let news = '';
  for (let d = r.day + 1; d <= r.day + 6 && !news; d++) {
    const n = dayNews(r, d);
    if (n) news = L(`วันที่ ${d}: ${n}`, `Day ${d}: ${n}`);
  }
  const WIN_TARGET = rulesOf(r).winTarget;
  const sprint = rulesOf(r).id === 'sprint';
  const goal = sprint ? L('จบสปรินต์', 'Sprint clear') : L('มงกุฎ', 'the crown');
  return `<div class="run-path" role="group" aria-label="${L('เส้นทางรอบนี้', 'This run’s path')}">
    <div class="rp-line">${dots.join('<b class="rp-link" aria-hidden="true"></b>')}<b class="rp-link rp-fill" aria-hidden="true"></b><i class="${sprint ? 'rp-goal rp-sprint' : 'rp-goal rp-crown'}" title="${L(`ชนะ ${WIN_TARGET} = ${goal}`, `${WIN_TARGET} wins = ${goal}`)}">${sprint ? BOLT : CROWN}</i></div>
    <div class="rp-cap">${mins ? `<span class="rp-size">${L('วันนี้', 'Today')}: ${sizeText(mins)}</span>` : ''}<span class="rp-news">${news}</span><span>${L(`ชนะ ${r.wins}/${WIN_TARGET} = ${goal}`, `${r.wins}/${WIN_TARGET} wins = ${goal}`)}</span></div>
  </div>`;
}

/** How many of today's cards the gold could buy (cheapest first, new skills only while a slot is free). */
function affordable(r: RunState) {
  let gold = r.gold;
  let free = slotsOf(r) - r.skills.length;
  let n = 0;
  const offers = r.shop
    .filter((o): o is NonNullable<typeof o> => !!o && (o.v === '' ? !r.skills.some((k) => k.id === o.id) : !!upgradeOf(r, o)))
    .sort((a, b) => priceOf(a) - priceOf(b));
  for (const o of offers) {
    if (priceOf(o) > gold) break;
    if (o.v === '') {
      if (free <= 0) continue;
      free--;
    }
    gold -= priceOf(o);
    n++;
  }
  return n;
}

/** The one next-step line ("ทำต่อ: …"): what to do now, in a few words. */
export function nextStepHTML(r: RunState, tipped: boolean) {
  const free = slotsOf(r) - r.skills.length;
  const can = affordable(r);
  let t: string;
  if (!r.skills.length) t = L('กด "ซื้อ" บนการ์ดเพื่อซื้อ skill ใบแรก', 'tap Buy on a card to get your first skill');
  else if (free > 0 && can > 0)
    t = L(`ซื้ออีก ${Math.min(free, can)} ใบ (เงินพอ ${can} ใบ) แล้วกด สู้!`, `buy ${Math.min(free, can)} more (gold for ${can}), then FIGHT!`);
  else if (can > 0) t = L(`อัปเกรดได้อีก ${can} ใบ (การ์ด ▲) หรือกด สู้!`, `${can} upgrade${can > 1 ? 's' : ''} you can afford (▲ cards), or FIGHT!`);
  else t = L('พร้อมแล้ว กด สู้!', 'all set: FIGHT!');
  const tip = tipped ? ` · 💡 ${L('= ไฟต์ที่แล้วแนะนำ', '= last fight’s tip')}` : '';
  return `<p class="next-step" aria-live="polite"><b>${L('ทำต่อ:', 'Next:')}</b> ${t}${tip}</p>`;
}
