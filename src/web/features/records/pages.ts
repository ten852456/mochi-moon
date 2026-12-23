/**
 * HTML for the fight summary extras, the end-of-run results page, profile, leaderboard and the scouting chip.
 * Pure string builders; ui.ts owns state, events and rendering.
 */
import { L } from '../../../shared/i18n';
import { IMAGES } from '../../art/assets';
import { icon } from '../../ui/icons';
import { nWins, stardustLadder, titleFor, type Fresh, type Recap, type RevealPlan } from './records';
import type { Goal } from '../run-end/replay';
import { displayName } from '../../i18n/lang';
import type { Explanation, Lock } from '../../../sim/explain';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_NAME, lineLabel } from '../../../sim/skills';
import { LINES } from '../../../sim/types';
import { mq } from '../../app/breakpoints';
import { noteText, runBestText, type FinishRunResult, type FightNote, type LbEntry, type Leaderboard, type Period, type Profile, type RunSummary, type Scout } from './meta';
import { esc } from '../../ui/html';
import { buildCardHTML } from '../../ui/depthUI';
import { WIN_TARGET } from '../../../sim/run';
import { feedbackBtnHTML } from '../../app/feedback';
import { eggsGotHTML } from '../town/eggs';
import * as RK from '../../../shared/rank';
import * as RU from './rank';

export { esc } from '../../ui/html';

const heroName = (id: string) => HEROES_BY_ID[id]?.name ?? id;
const replayHref = (id: string) => `?replay=${encodeURIComponent(id)}`;
/** chain mode: the final build of the player's best finished run (public on chain once that run is over) */
const lbWatch = (e: LbEntry) => (e.build ? ` <button class="lb-watch small ghost" data-a="lbBuild" data-i="${e.rank}">${L('▶ ดู build', '▶ Build')}</button>` : '');
/** The build card of a board row (chain mode): the final build of that player's best finished Ranked run. */
export function lbBuildModal(e: LbEntry, art: (hero: string, cls?: string) => string): string {
  const b = e.build;
  if (!b) return '';
  const card = buildCardHTML({
    hero: b.hero, heroArt: art(b.hero, ''), player: displayName(e.name), won: (e.wins ?? 0) >= WIN_TARGET, wins: e.wins ?? 0, losses: e.losses ?? 0,
    winTarget: WIN_TARGET, skills: b.skills, relics: b.relics ?? [], log: [],
  });
  return `<div class="modal" data-a="lbBuildClose"><div class="modal-box" role="dialog" aria-label="${esc(L('build ที่เปิดเผย', 'Disclosed build'))}">
    <div class="modal-h"><b>#${e.rank} ${esc(displayName(e.name))}</b> <span class="muted small">${L('build สุดท้ายของรอบที่ดีที่สุด (เปิดเผยหลังจบรอบ)', 'final build of the best run (public once the run is over)')}</span>
      <button class="small ghost" data-a="lbBuildClose">${L('ปิด ✕', 'Close ✕')}</button></div>
    ${card}</div></div>`;
}

/** Tiny decorative stars + moon for page headers (pure CSS shapes, aria-hidden). */
const sky = () => `<div class="mm-sky" aria-hidden="true"><i class="mm-moon"></i><i class="s1"></i><i class="s2"></i><i class="s3"></i><i class="s4"></i><i class="s5"></i></div>`;

// ---------- fight result extras ----------

/** "close!" banner, tiebreak rule, lock callouts and big-moment cards for one fight. */
export function fightHighlights(x: Explanation, opts: { replayHref?: string; replayAction?: string } = {}) {
  const parts: string[] = [];
  if (x.close) {
    const watch = opts.replayHref
      ? `<a class="mm-btn ghost" href="${esc(opts.replayHref)}">${L('▶ ดู replay อีกครั้ง', '▶ Watch the replay again')}</a>`
      : opts.replayAction
        ? `<button class="mm-btn ghost" data-a="${opts.replayAction}">${L('▶ ดูอีกครั้ง', '▶ Watch again')}</button>`
        : '';
    parts.push(`<div class="mm-close" role="status"><b>${L('สูสี!', 'Close fight!')}</b><span>${L('ผู้ชนะเหลือเลือดไม่ถึง 10% · ดู replay เพื่อหาจังหวะที่ตัดสินเกม', 'The winner ended below 10% HP · watch the replay to find the moment that decided it')}</span>${watch}</div>`);
  }
  if (x.tiebreak) parts.push(`<div class="mm-rule"><span aria-hidden="true">⚖</span><span>${esc(x.tiebreak)}</span></div>`);
  for (const l of x.locks) parts.push(lockCallout(l));
  if (x.moments.length)
    parts.push(`<div class="mm-moments">${x.moments
      .map((m) => `<div class="mm-moment k-${m.kind} side-${m.side}"><span class="mm-mi" aria-hidden="true">${m.icon}</span><div><b>${esc(m.title)}</b><span>${esc(m.text)}</span></div></div>`)
      .join('')}</div>`);
  return parts.join('');
}

function lockCallout(l: Lock) {
  return `<div class="mm-lock side-${l.side}"><span aria-hidden="true">❄</span><span>${esc(l.text)}</span></div>`;
}

// ---------- end of run ----------

export interface OverData {
  won: boolean;
  conceded: boolean;
  hero: string;
  heroArt: string;
  wins: number;
  losses: number;
  winTarget: number;
  /** a Moon Sprint (5 wins): cleared, not crowned */
  sprint?: boolean;
  days: number;
  rating: number;
  /** longest win streak of the run */
  streak: number;
  buildHTML: string;
  historyHTML: string;
  best: FightNote | null;
  /** undefined = still asking the server, null = no reward available */
  reward: FinishRunResult | null | undefined;
  /** stardust in total after this run (server, or this browser's runs), null = unknown */
  total: number | null;
  recap: Recap;
  fresh: Fresh[];
  /** the one nearest goal (features/run-end/replay.ts), null = none in reach: no card */
  goal: Goal | null;
  /** the fight that ended a lost run */
  ended: { day: number; why?: string; tip?: string; close: boolean } | null;
  /** "Play again": its label, the small line saying the mode and what it costs, and whether it starts the run at once */
  again: { label: string; note: string; start: boolean };
  /** the Details fold (the four numbers, best moment, final build, every fight) is open */
  details: boolean;
  /** v5.1 receipt lines (line rank, the Seal offer, "Replace the Save?"), ready HTML (vaultUI.ts) */
  receiptHTML?: string;
  plan: RevealPlan;
  /** reveal clock: ms elapsed, staged animation on, when the reward shows */
  el: number;
  on: boolean;
  rewardAt: number;
}

const ms = (n: number) => `${Math.max(0, Math.round(n))}ms`;
/** a piece of the staged reveal: pops in `n` ms after the screen opened */
const at = (n: number) => `style="--at:${ms(n)}"`;

function overTitle(d: OverData) {
  if (d.won && d.sprint) return d.losses === 0 ? L('สปรินต์ไร้พ่าย!', 'Flawless Sprint!') : L('จบสปรินต์ดวงจันทร์!', 'Moon Sprint cleared!');
  if (d.won) return d.losses === 0 ? L('มงกุฎไร้พ่าย!', 'Flawless crown!') : L('มงกุฎดวงจันทร์!', 'Moon crown!');
  return d.conceded ? L('ยอมแพ้รอบนี้', 'Run ended (gave up)') : L('จบรอบแล้ว', 'Run over');
}

/** Win: pride. Loss: how close it was, said kindly (never more than the truth). */
function overSub(d: OverData) {
  const toGo = d.winTarget - d.wins;
  if (d.sprint && d.won) return L(`ชนะครบ ${d.winTarget} · จบทั้งรอบได้ในช่วงพักสั้นๆ`, `${d.winTarget} wins · a whole run in one short break`);
  if (d.sprint && d.wins > 0) return L(`ชนะ ${d.wins} ครั้ง · อีก ${toGo} ชนะจบสปรินต์`, `${nWins(d.wins)} · ${toGo} more to clear the Sprint`);
  if (d.won) return L(`ชนะครบ ${d.winTarget} · โมจิของคุณสวมมงกุฎดวงจันทร์คืนนี้`, `${d.winTarget} wins · your mochi wears the moon crown tonight`);
  if (d.wins === 0)
    return d.conceded ? L('รอบใหม่เริ่มสดใสได้ทุกเมื่อ', 'A fresh run is always one tap away') : L('ทุกรอบสอนอะไรใหม่ ลองอีกครั้งนะ', 'Every run teaches something: have another go');
  if (toGo <= 3) return L(`อีกแค่ ${toGo} ชนะก็ได้มงกุฎแล้ว!`, `Only ${toGo} ${toGo === 1 ? 'win' : 'wins'} from the moon crown!`);
  return L(`ชนะ ${d.wins} ครั้ง · อีก ${toGo} ชนะถึงมงกุฎ`, `${nWins(d.wins)} · ${toGo} more for the crown`);
}

function statCell(v: number, label: string, t: number, from = 0, dur = 450) {
  return `<div><b data-count="${v}" data-from="${from}" data-at="${Math.round(t)}" data-dur="${dur}">${v}</b><span>${label}</span></div>`;
}

const CONFETTI = Array.from({ length: 18 }, (_, i) => `<i class="c${i % 5}" style="--x:${(i * 37) % 100}%;--d:${(i * 173) % 900}ms;--r:${(i * 61) % 360}deg"></i>`).join('');

function rewardBlock(d: OverData) {
  if (d.reward === undefined)
    return `<div class="re-dust pending"><img class="mm-dust-img" data-item="res:stardust" src="${IMAGES.stardust}" alt="" aria-hidden="true"><span>${L('กำลังนับผงดาว…', 'Counting stardust…')}</span></div>`;
  const got = d.reward?.stardust ?? 0;
  if (!d.reward && d.total === null) return '';
  const t = d.rewardAt;
  const total = d.total ?? got;
  const before = titleFor(total - got);
  const now = titleFor(total);
  const from = before.index === now.index ? before.frac : 0;
  const next = now.next
    ? L(`อีก ${now.next.at - total} ผงดาว ได้ฉายา «${now.next.name}»`, `${now.next.at - total} more stardust to «${now.next.name}»`)
    : L('ได้ฉายาสูงสุดแล้ว!', 'Top title reached!');
  return `<div class="re-dust re-in" ${at(t)}>
    <img class="mm-dust-img" data-item="res:stardust" src="${IMAGES.stardust}" alt="" aria-hidden="true">
    <div class="re-dust-main">
      ${d.reward ? `<div class="mm-reward-n">+<b data-count="${got}" data-at="${t}" data-dur="700">${got}</b> <small>${L('ผงดาว', 'stardust')}</small></div>` : ''}
      <div class="re-title-row"><span class="re-title">${esc(now.name)}</span><span class="re-total">${L('รวม', 'total')} <b data-count="${total}" data-from="${total - got}" data-at="${t + 250}" data-dur="800">${total}</b></span></div>
      <div class="re-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(now.frac * 100)}" aria-label="${esc(next)}"><i style="--from:${(from * 100).toFixed(1)}%;--to:${(now.frac * 100).toFixed(1)}%;--at:${ms(t + 250)}"></i></div>
      <div class="re-next">${next}</div>
    </div>
  </div>${d.reward ? `<div class="re-in" ${at(t + 400)}>${eggsGotHTML(d.reward.eggKinds ?? [], d.reward.eggsMissed ?? 0, 're-eggs')}</div>` : ''}`;
}

function recordChips(d: OverData) {
  const chips = d.fresh.map((f) => `<span class="re-chip re-fresh k-${f.kind}">${icon(f.icon)} ${esc(f.text)}</span>`);
  const p = d.recap.prev;
  if (!d.won && !d.fresh.some((f) => f.kind === 'wins') && p.runs > 0)
    chips.push(`<span class="re-chip">${icon('trophy')} ${L(`สถิติของคุณ: ชนะ ${Math.max(p.bestWins, d.wins)}`, `Your best: ${nWins(Math.max(p.bestWins, d.wins))}`)}</span>`);
  if (d.won && d.recap.cur.crowns > 1) chips.push(`<span class="re-chip">${icon('crown')} ${L(`มงกุฎใบที่ ${d.recap.cur.crowns}`, `Crown #${d.recap.cur.crowns}`)}</span>`);
  if (d.streak >= 3 && !d.fresh.some((f) => f.kind === 'streak'))
    chips.push(`<span class="re-chip">${icon('fire')} ${L(`ชนะติด ${d.streak}`, `${d.streak} wins in a row`)}</span>`);
  return chips.length ? `<div class="re-chips re-in" ${at(d.plan.records)}>${chips.join('')}</div>` : '';
}

function endedBlock(d: OverData) {
  if (d.won) return '';
  if (d.conceded)
    return `<div class="re-ended re-in" ${at(d.plan.records)}><p>${L(
      `คุณยอมแพ้รอบนี้ในวันที่ ${d.days + 1} ไม่เป็นไรเลย รอบหน้าเริ่มใหม่สดใส`,
      `You gave up this run on day ${d.days + 1}. No worries: the next one starts fresh`,
    )}</p></div>`;
  const e = d.ended;
  if (!e || (!e.why && !e.close)) return '';
  return `<div class="re-ended re-in" ${at(d.plan.records)}>
    <h4>${icon('scroll')} ${L(`ไฟต์สุดท้าย · วันที่ ${e.day}`, `The last fight · day ${e.day}`)}</h4>
    ${e.close ? `<p class="re-close">${L('สูสีมาก! ผู้ชนะเหลือเลือดไม่ถึง 10%', 'So close! The winner had under 10% HP left')}</p>` : ''}
    ${e.why ? `<p>${esc(e.why)}</p>` : ''}
    ${e.tip ? `<p class="re-tip">${icon('bulb')} <span><b>${L('ลองดู:', 'Try:')}</b> ${esc(e.tip)}</span></p>` : ''}
  </div>`;
}

function defendBlock(d: OverData) {
  if (!d.won) return '';
  return `<div class="re-defend re-in" ${at(d.plan.records)}>
    <div class="re-defend-t">${icon('shield', 28)}<div><b>${L('build ของคุณเฝ้าดวงจันทร์แล้ว', 'Your build now defends the moon')}</b>
      <span>${L(`ผู้เล่นคนอื่นในวันที่ 1–${d.days} อาจเจอ build ของคุณในสนาม`, `Other players on days 1–${d.days} may meet your builds in the arena`)}</span></div></div>
    <div class="re-share">
      <div class="re-card" data-card><span class="muted small">${L('กำลังวาดการ์ด…', 'Drawing your card…')}</span></div>
      <div class="actions re-share-a"><button class="primary" data-a="shareCard">${d.sprint ? L('แชร์การ์ดรอบนี้', 'Share your card') : L('แชร์การ์ดมงกุฎ', 'Share your crown card')}</button><button class="ghost" data-a="saveCard">${L('บันทึกรูป', 'Save image')}</button></div>
    </div>
  </div>`;
}

/** the run-end screen is one column (layout.css stacks .over-box under this same query); ui.ts redraws when it flips */
export const UPRIGHT_Q = mq('upright');
const uprightOver = () => typeof matchMedia === 'function' && matchMedia(UPRIGHT_Q).matches;

export function runOverPage(d: OverData) {
  const title = overTitle(d);
  const p = d.plan;
  const stars = Array.from({ length: d.winTarget }, (_, i) => {
    const on = i < d.wins;
    return `<i class="re-star${on ? ' on' : ''}"><span class="e">${icon('star')}</span>${on ? `<span class="f" ${at(p.star0 + i * p.starGap)}>${icon('star')}</span>` : ''}</i>`;
  }).join('');
  const best = d.best
    ? `<div class="mm-best"><div class="mm-best-h">🌟 ${L('ช่วงเวลาที่ดีที่สุด · วันที่', 'Best moment · day')} ${d.best.day}</div><p>${esc(noteText(d.best))}</p>${
        d.best.fightId ? `<a class="mm-btn" href="${replayHref(d.best.fightId)}">${L('▶ ดู replay ไฟต์นี้', '▶ Watch this fight')}</a>` : ''
      }</div>`
    : '';
  const banner = d.won ? IMAGES.bannerVictory : IMAGES.bannerDefeat;
  // The screen reads: result → what the run earned → the one next goal → Play again. Wide screens: the result, the
  // goal and the buttons in the left card, the earnings at the top of the right panel. An upright screen is one
  // column: the earnings and the goal come before the buttons, and "Play again" stays in reach at the bottom edge
  // while the card scrolls (runend.css .re-stick). The four numbers, the best moment, the final build and the fight
  // list sit behind "Details".
  const top = uprightOver();
  // "Other hero" only beside a button that starts a run: when the button itself opens the hero pick it would do the same
  const again = `<div class="re-play"><button class="primary re-again" data-a="replay" data-i="end" data-go="${d.again.start ? 'start' : 'pick'}"><span class="re-again-t"><b>${esc(d.again.label)}</b><small>${esc(d.again.note)}</small></span><kbd class="re-kbd" aria-hidden="true">Enter</kbd></button>
    ${d.again.start ? `<button class="re-other" data-a="home">${L('ฮีโร่ตัวอื่น', 'Other hero')}</button>` : ''}</div>`;
  const goal = d.goal
    ? `<div class="re-goal re-in k-${d.goal.kind}" ${at(p.records + 100)}>${icon('target')}<div class="re-goal-m"><small>${L('เป้าต่อไป', 'Next goal')}</small><b>${esc(d.goal.text)}</b>
        <span class="re-goal-bar" aria-hidden="true"><i style="width:${Math.round(d.goal.done * 100)}%"></i></span></div></div>`
    : '';
  const recap = `<div class="re-recap${top ? ' re-recap-top' : ''}">
    ${rewardBlock(d)}
    ${d.receiptHTML ? `<div class="re-in" ${at(d.plan.records)}>${d.receiptHTML}</div>` : ''}
    ${recordChips(d)}
  </div>`;
  // profile / town: under "play again"; phones held sideways have them at the end of the right panel instead
  const sec = `<button class="ghost" data-a="profile">${L('โปรไฟล์ของฉัน', 'My profile')}</button><button class="ghost" data-a="town">${L('กลับเมือง', 'Back to town')}</button>${feedbackBtnHTML('ghost', true)}`;
  const fold = `<button class="re-fold" data-a="overDetails" aria-expanded="${d.details}" aria-controls="reDetails"><span>${L('รายละเอียด', 'Details')}</span><small>${L('สถิติ · build · ทุกไฟต์', 'stats · build · every fight')}</small><i aria-hidden="true">${d.details ? '▴' : '▾'}</i></button>`;
  const details = d.details
    ? `<div class="re-details" id="reDetails">
  <div class="mm-statgrid">
    ${statCell(d.wins, L('ชนะ', 'Wins'), 0)}
    ${statCell(d.losses, L('แพ้', 'Losses'), 0)}
    ${statCell(d.streak, L('ชนะติดสูงสุด', 'Best streak'), 0)}
    ${statCell(d.rating, L('คะแนน build', 'Build rating'), 0, 1000, 600)}
  </div>
  ${best}
  <h3>${L('build สุดท้าย', 'Final build')} · ${esc(heroName(d.hero))}</h3>
  ${d.buildHTML}
  <h3>${L('ทุกไฟต์ในรอบนี้', 'Every fight of this run')}</h3>
  ${d.historyHTML}
  </div>`
    : '';
  return `<div class="over-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="over-box re-wrap${d.on ? ' re-on' : ''}" style="--el:${ms(d.el)}">
  <section class="mm-over ${d.won ? 'won' : 'lost'}">
    ${sky()}
    ${d.won ? `<div class="re-confetti" aria-hidden="true">${CONFETTI}</div>` : ''}
    <div class="mm-banner re-in" style="--at:0ms;background-image:url('${banner}')"><h2 class="mm-over-title${title.length > 14 ? ' long' : ''}">${title}</h2></div>
    <div class="mm-over-hero re-in" ${at(p.hero)}>${d.won ? `<span class="re-spot" aria-hidden="true"></span>${d.sprint ? `<span class="re-crown re-sprint" aria-hidden="true">${icon('bolt')}</span>` : `<span class="re-crown" aria-hidden="true">${icon('crown')}</span>`}` : ''}${d.heroArt}</div>
    <p class="mm-over-sub re-in" ${at(p.hero + 120)}>${overSub(d)}</p>
    <div class="mm-pips re-stars" role="img" aria-label="${L(`ชนะ ${d.wins} จาก ${d.winTarget}`, `${d.wins} of ${d.winTarget} wins`)}">${stars}</div>
    ${top ? recap : ''}
    ${goal}
    ${top ? `<div class="re-stick re-in" ${at(p.actions)}>${again}</div>` : ''}
    <div class="mm-actions re-actions re-in" ${at(p.actions)}>
      ${top ? '' : again}
      <div class="re-sec">${sec}</div>
    </div>
  </section>
  <div class="over-detail">
  ${top ? '' : recap}
  ${endedBlock(d)}
  ${defendBlock(d)}
  <div class="re-more re-in" ${at(p.actions)}>
  ${fold}
  ${details}
  <div class="re-sec re-sec-alt">${sec}</div>
  </div>
  </div>
  </div></div>`;
}

/** Fights of a run as tappable rows (replay links), phone friendly. */
export function historyList(log: { day: number; won: boolean; opp: string; ai: boolean; fightId?: string }[], notes: FightNote[]) {
  if (!log.length) return `<p class="muted">${L('ยังไม่มีไฟต์', 'No fights yet')}</p>`;
  return `<ol class="mm-hist">${log
    .map((l) => {
      const n = notes.find((x) => x.day === l.day);
      const tag = n?.close ? `<span class="mm-tag close">${L('สูสี', 'Close')}</span>` : '';
      const body = `<span class="mm-hd">${L('วัน', 'Day')} ${l.day}</span><span class="mm-hr ${l.won ? 'win' : 'lose'}">${l.won ? L('ชนะ', 'Won') : L('แพ้', 'Lost')}</span>
        <span class="mm-ho">${esc(displayName(l.opp))}${l.ai && !/^AI /.test(l.opp) ? ' <small class="muted">AI</small>' : ''} ${tag}</span>`;
      return l.fightId
        ? `<li><a href="${replayHref(l.fightId)}" aria-label="${L('ดู replay วันที่', 'Watch the replay of day')} ${l.day}">${body}<span class="mm-go" aria-hidden="true">▶</span></a></li>`
        : `<li><div>${body}</div></li>`;
    })
    .join('')}</ol>`;
}

// ---------- profile ----------

/** the hero on the name card: the one played most in the recent runs (else the best run's) */
function cardHero(p: Profile): string | null {
  const n: Record<string, number> = {};
  for (const r of p.last) if (HEROES_BY_ID[r.hero]) n[r.hero] = (n[r.hero] ?? 0) + 1;
  const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ?? (p.best && HEROES_BY_ID[p.best.hero] ? p.best.hero : null);
}
/** heroes played most in the recent runs, with their win share */
function heroUse(p: Profile) {
  const m = new Map<string, { runs: number; wins: number; fights: number }>();
  for (const r of p.last) {
    if (!HEROES_BY_ID[r.hero]) continue;
    const x = m.get(r.hero) ?? { runs: 0, wins: 0, fights: 0 };
    x.runs++;
    x.wins += r.wins;
    x.fights += r.wins + r.losses;
    m.set(r.hero, x);
  }
  return [...m.entries()].sort((a, b) => b[1].runs - a[1].runs).slice(0, 3);
}

export function profilePage(p: Profile | null, name: string, loading: boolean, art: (hero: string, cls?: string) => string = () => '', extra = '', naming: 'rename' | 'choose' | 'fixed' = 'rename') {
  // `extra`: a card under the buttons (chain mode: what the chain holds for this player)
  // `naming`: the server game renames freely; on chain a wallet chooses its name once ('choose'), then it is 'fixed'
  const head = `<div class="actions page-nav"><button class="ghost" data-a="town">${L('← กลับเมือง', '← Back to town')}</button><button class="ghost" data-a="leaderboard">${icon('trophy')} ${L('กระดานผู้นำ', 'Leaderboard')}</button></div>${extra}`;
  if (!p) return `<div class="page page-profile"><div class="page-side">${head}<section class="mm-card">${sky()}<h2>${L('โปรไฟล์', 'Profile')}</h2><p class="muted">${loading ? L('กำลังโหลด…', 'Loading…') : L('ยังไม่มีข้อมูล', 'No data yet')}</p></section></div></div>`;
  const runRow = (r: RunSummary) => `<li>
      <div class="mm-run-main"><b>${esc(heroName(r.hero))}</b> <span class="${r.wins >= 8 ? 'win' : ''}">${L('ชนะ', 'Wins')} ${r.wins}</span> <span class="muted">${L('แพ้', 'losses')} ${r.losses} · ${r.days} ${L('วัน', 'days')}${r.conceded ? L(' · ยอมแพ้', ' · gave up') : r.updated ? L(' · ปิดเพราะอัปเดต', ' · closed by an update') : ''}</span>
        ${r.stardust !== undefined ? `<span class="mm-chipdust"><img data-item="res:stardust" src="${IMAGES.stardust}" alt="${L('ผงดาว', 'stardust')}" width="18" height="18"> ${r.stardust}</span>` : ''}</div>
      ${runBestText(r) ? `<div class="muted small">${esc(runBestText(r)!)}</div>` : ''}
      ${r.bestFightId ? `<a class="mm-btn ghost small" href="${replayHref(r.bestFightId)}">${L('▶ replay ไฟต์เด่น', '▶ Best fight replay')}</a>` : ''}
    </li>`;
  const rk = p.rank;
  const hero = cardHero(p);
  const shownName = displayName(p.name ?? name);
  const card = rk
    ? RU.nameCardHTML({ ...rk.card, name: shownName }, hero ? art(hero, 'rk-card-hero') : '', { note: L('ป้ายนี้คือที่คนอื่นเห็นใน VS', 'Others see this card in VS') })
    : `<p class="pf-label">${L('ชื่อของคุณ', 'Your name')}</p><h2 class="pf-name">${esc(shownName)}</h2>`;
  const rename = naming === 'fixed' ? '' : naming === 'choose'
    ? `<button class="primary small" data-a="chainName">${L('ตั้งชื่อของคุณ', 'Choose your name')}</button>
    <p class="muted small pf-hint">${L('ชื่อนี้ขึ้นกระดานผู้นำแทนกระเป๋าของคุณ ตั้งได้ครั้งเดียว', 'Shown on the leaderboard in place of your wallet. You choose it once.')}</p>`
    : `<details class="pf-renamebox"><summary>${L('เปลี่ยนชื่อ', 'Change name')}</summary><div class="pf-rename">
      <label class="sr-only" for="pname">${L('ตั้งชื่อใหม่', 'New name')}</label>
      <input id="pname" maxlength="24" autocomplete="nickname" value="${esc(shownName)}" placeholder="${L('ชื่อใหม่', 'New name')}">
      <button class="primary small" data-a="rename">${L('บันทึกชื่อ', 'Save name')}</button>
    </div><p class="muted small pf-hint">${L('ชื่อนี้แสดงบนกระดานผู้นำและให้คู่ต่อสู้เห็น (ไม่เกิน 24 ตัว)', 'Shown on the leaderboard and to your rivals (up to 24 characters)')}</p></details>`;
  // title picker: every title with how it is earned (TitleDef.how), the earned ones tappable; "none" first
  const shownTitle = rk?.card.title ?? null;
  const titles = rk
    ? `<section class="mm-card rk-box"><h3>${L('ฉายา (เลือกได้ 1)', 'Title (pick 1)')}</h3><p class="muted small rk-tt-help">${L(`ได้แล้ว ${rk.titles.length}/${RK.TITLES.length} · ใต้ชื่อคือเงื่อนไขที่ได้ฉายานั้น`, `${rk.titles.length}/${RK.TITLES.length} earned · under each name: how to earn it`)}</p><div class="rk-titles" role="group" aria-label="${L('ฉายา', 'Titles')}">
        <button class="rk-tt${shownTitle === null ? ' on' : ''}" data-a="pickTitle" data-i="" aria-pressed="${shownTitle === null}">${L('ไม่ใช้ฉายา', 'No title')}</button>
        ${RK.TITLES.map((t) => {
          const got = rk.titles.includes(t.id);
          const on = shownTitle === t.id;
          const how = esc(RU.titleHow(t.id));
          return got
            ? `<button class="rk-tt got${on ? ' on' : ''}" style="--c:${t.color}" data-a="pickTitle" data-i="${t.id}" aria-pressed="${on}"><b>${esc(RU.titleText(t.id))}</b><small class="rk-how">✓ ${how}</small></button>`
            : `<span class="rk-tt locked" aria-label="${esc(`${RU.titleText(t.id)}: ${L('ยังไม่ได้', 'locked')} · ${RU.titleHow(t.id)}`)}"><b>${esc(RU.titleText(t.id))}</b><small class="rk-how">🔒 ${how}</small></span>`;
        }).join('')}</div></section>`
    : '';
  // the stardust titles (records.ts TITLES): each name and the stardust it takes, the one held now marked
  const ladder = stardustLadder(p.stardust);
  const nextDust = ladder.find((x) => !x.got);
  const dustTitles = `<section class="mm-card rk-box"><h3>${L('ฉายาผงดาว', 'Stardust titles')}</h3><p class="muted small rk-tt-help">${nextDust ? L(`อีก ${nextDust.at - p.stardust} ผงดาว ได้ «${nextDust.name}» · ผงดาวได้จากจบรอบในสนามประลอง`, `${nextDust.at - p.stardust} more stardust to «${nextDust.name}» · stardust comes from finishing Arena runs`) : L('ได้ครบทุกฉายาผงดาวแล้ว!', 'Every stardust title reached!')}</p><ol class="rk-dust">${ladder
    .map((x) => `<li class="${x.got ? 'got' : 'locked'}${x.now ? ' now' : ''}"><b>${esc(x.name)}</b><small>${x.got ? '✓' : '🔒'} ${x.at ? L(`ผงดาวรวม ${x.at}`, `${x.at} stardust total`) : L('เริ่มต้น', 'from the start')}</small>${x.now ? `<i>${L('ตอนนี้', 'now')}</i>` : ''}</li>`)
    .join('')}</ol></section>`;
  const picked = new Set(rk?.card.badges.map((b) => b.id) ?? []);
  const badges = rk
    ? `<section class="mm-card rk-box"><h3>${L(`ตราที่โชว์ (${picked.size}/${RK.BADGE_SLOTS})`, `Badges shown (${picked.size}/${RK.BADGE_SLOTS})`)}</h3>${
        rk.badges.length
          ? `<div class="rk-bdgs" role="group" aria-label="${L('ตรา', 'Badges')}">${rk.badges.map((b) => {
              const on = picked.has(b.id);
              const info = RK.BADGE_INFO[b.id];
              return `<button class="rk-bdg-pick${on ? ' on' : ''}" data-a="pickBadge" data-i="${b.id}" aria-pressed="${on}" ${!on && picked.size >= RK.BADGE_SLOTS ? 'disabled' : ''}>${RU.badgeHTML(b, 40)}<span>${esc(L(info.name.th, info.name.en))}<br><b>${esc(RU.badgeText(b))}</b></span></button>`;
            }).join('')}</div>`
          : `<p class="muted small">${L('เล่นแรงค์ ปีนหอคอย หรือชนะ 10 ครั้งในรอบเดียวเพื่อรับตรา', 'Play Ranked, climb the Tower or win a 10-win run to earn badges')}</p>`
      }</section>`
    : '';
  const st = rk?.stats;
  const stats = `<div class="mm-statgrid rk-stats">
      <div><b>${st?.runs ?? p.runs}</b><span>${L('รอบ', 'Runs')}</span></div>
      <div><b class="gold">${st?.tenWins ?? (p.bestWins >= 10 ? '1+' : 0)}</b><span>${L('รอบ 10 ชนะ', '10-win runs')}</span></div>
      <div><b>${st?.bestStreak ?? p.bestWins}</b><span>${L('ชนะติดสูงสุด', 'Best streak')}</span></div>
      <div><b class="sky">${st?.towerBest ? 'F' + st.towerBest : '–'}</b><span>${L('หอคอย', 'Tower')}</span></div>
    </div>`;
  const use = heroUse(p);
  const heroes = use.length
    ? `<h3>${L('ฮีโร่ที่ใช้บ่อย', 'Most played')}</h3><ul class="rk-heroes">${use.map(([h, x]) => `<li>${art(h, 'tiny')}<span class="rk-hn">${esc(heroName(h))}</span><b>${L(`${x.runs} รอบ · ชนะ ${Math.round((100 * x.wins) / Math.max(1, x.fights))}%`, `${x.runs} runs · ${Math.round((100 * x.wins) / Math.max(1, x.fights))}% wins`)}</b></li>`).join('')}</ul>`
    : '';
  return `<div class="page page-profile"><div class="page-side">${head}
  <section class="mm-card mm-profile">
    ${sky()}
    ${card}
    ${rename}
    ${p.local ? `<p class="muted small">${L('ข้อมูลจากเครื่องนี้ (เซิร์ฟเวอร์ยังไม่มีโปรไฟล์)', 'From this device (the server has no profile yet)')}</p>` : ''}
    ${stats}
    <p class="pf-dust"><img data-item="res:stardust" src="${IMAGES.stardust}" alt="" aria-hidden="true" width="18" height="18"> ${L(`ผงดาว ${p.stardust}`, `Stardust ${p.stardust}`)} · ${L(`ชนะรวม ${p.wins}`, `${p.wins} total wins`)}</p>
  </section>
  ${profileLadder(rk)}
  ${titles}
  ${dustTitles}
  ${badges}
  </div>
  <section class="page-main glass">
  ${heroes}
  ${p.best ? `<h3>${L('รอบที่ดีที่สุด', 'Best run')}</h3><ul class="mm-runs best">${runRow(p.best)}</ul>` : ''}
  <h3>${L('รอบล่าสุด', 'Recent runs')}</h3>
  ${p.last.length ? `<ul class="mm-runs">${p.last.slice(0, 10).map(runRow).join('')}</ul>` : `<p class="muted">${L('ยังไม่มีรอบที่จบ ลองเข้าสนามประลองดูสิ', 'No finished runs yet: try the Arena!')}</p>`}
  </section></div>`;
}

// ---------- leaderboard ----------

const TABS: [Period, () => string][] = [
  ['moon', () => L('แรงค์', 'Ranked')],
  ['day', () => L('วันนี้', 'Today')],
  ['tower', () => L('หอคอย', 'Tower')],
];
/** what a row scores on each tab */
function scoreOf(period: Period, e: LbEntry, onChain = false) {
  if (period === 'moon') return `<b>${RU.pts(e.pts ?? e.score)}</b>`;
  if (period === 'tower') return `<b>F${e.floor ?? e.score}</b>`;
  return `<b>${e.wins ?? e.score}</b><span>${L('ชนะ', 'W')}</span>${e.losses !== undefined ? `<em>${e.losses}</em><span>${L('แพ้', 'L')}</span>` : ''}${onChain && e.day ? `<span>${L(`วัน ${e.day}`, `day ${e.day}`)}</span>` : ''}`;
}
const titleLine = (e: LbEntry) => (e.card?.title ? `<small style="color:${RK.TITLE_BY_ID[e.card.title].color}">${esc(RU.titleText(e.card.title))}</small>` : '');

/** the profile's ladder, or "Moon Points start next season" before MOON_START (also for a player with no server
 * profile yet: the gate then comes from /api/rank, which the town's rank pill already asked) */
function profileLadder(rk: Profile['rank']) {
  const gate = rk?.moon ?? RU.cachedRank()?.moon ?? null;
  if (gate && !gate.on) return `<section class="mm-card rk-box">${RU.moonOffHTML(gate)}</section>`;
  return rk ? `<section class="mm-card rk-box">${RU.ladderHTML(rk)}</section>` : '';
}

export function leaderboardPage(period: Period, lb: Leaderboard | null, loading: boolean, local: RunSummary[], art: (hero: string, cls?: string) => string = () => '') {
  const tabs = TABS.map(([p, t]) => `<button class="mm-tab ${p === period ? 'on' : ''}" data-a="lbPeriod" data-i="${p}" aria-pressed="${p === period}">${t()}</button>`).join('');
  const you = `<span class="lb-you">${L('คุณ', 'You')}</span>`;
  // Moon Points off (before MOON_START): the Ranked tab lists the season's best Ranked runs (wins / losses) and
  // says when the points start; no tier marks
  const gate = lb?.moon ?? RU.cachedRank()?.moon ?? null;
  const onChain = !!lb?.chain;
  const off = !onChain && period === 'moon' && gate?.on === false;
  // the chain's Ranked board is wins / losses / end day too: its score is no Moon Points
  const winLoss = off || (onChain && period !== 'tower');
  const sp: Period = winLoss ? 'day' : period;
  const dot = (e: LbEntry, size: number) => (e.card && !e.card.off ? RU.moonDot(e.card.tier, size) : '');
  let body: string;
  let mine = '';
  if (lb && (lb.entries.length || (onChain && lb.me))) {
    const top = lb.entries.slice(0, 3);
    const podium = `<div class="lb-podium rk-podium">${[top[1], top[0], top[2]]
      .map((e) =>
        e
          ? `<div class="lb-pod p${e.rank}${e.me ? ' me' : ''}">${e.rank === 1 ? `<span class="lb-medal">${icon('crown')}</span>` : ''}
              <span class="rk-av${e.card?.frame ? ' fr-' + e.card.frame : ''}">${e.hero && HEROES_BY_ID[e.hero] ? art(e.hero, 'tiny') : ''}${dot(e, 22)}</span>
              <span class="lb-pname${e.card?.tier === 'king' ? ' gold' : ''}">${esc(displayName(e.name))}${e.me ? you : ''}</span>
              ${titleLine(e)}
              <span class="lb-pwins">${scoreOf(sp, e, onChain)}</span>${lbWatch(e)}<i class="lb-step">${e.rank}</i></div>`
          : '<div class="lb-pod empty"></div>',
      )
      .join('')}</div>`;
    const rest = lb.entries.slice(3, 50);
    const table = rest.length
      ? `<div class="lb-table rk-rows" role="list" aria-label="${L('อันดับ', 'Rankings')}">${rest
          .map(
            (e) => `<div class="lb-row${e.me ? ' me' : ''}" role="listitem"><span class="lb-rank">${e.rank}</span>${dot(e, 22) || '<span></span>'}
              <span class="lb-name"><b>${esc(displayName(e.name))}${e.me ? you : ''}</b>${titleLine(e) || (e.hero ? `<small>${esc(heroName(e.hero))}</small>` : '')}</span>
              <span class="lb-wl">${scoreOf(sp, e, onChain)}${lbWatch(e)}</span></div>`,
          )
          .join('')}</div>`
      : '';
    body = lb.entries.length ? podium + table : `<p class="muted">${lb.chain?.private ? '🔒 ' : ''}${esc(lb.chain?.note ?? '')}</p>`;
    const me = lb.entries.find((e) => e.me) ?? lb.me;
    if (me) {
      const goal = me.goal ? `<div class="rk-goal">${L(`อีก ${RU.pts(me.goal.need)} แต้มติด ${me.goal.place} อันดับแรก → ฉายา "${RU.titleText(me.goal.title)}"`, `${RU.pts(me.goal.need)} more points to reach the top ${me.goal.place} → title "${RU.titleText(me.goal.title)}"`)}</div>` : '';
      const tier = me.card && !me.card.off ? ` · ${esc(RU.tierText(me.card.tier, me.card.step))}` : '';
      mine = `<div class="lb-mine rk-mine"><div class="rk-mine-row"><b class="lb-mine-r">${me.rank ? `#${me.rank}` : '–'}</b>${dot(me, 24)}
        <span class="rk-mine-who"><b>${L('คุณ', 'You')}${tier}</b>${titleLine(me)}</span><span class="lb-wl">${scoreOf(sp, me, onChain)}</span></div>${goal}</div>`;
    } else
      mine = `<div class="lb-mine rk-mine none"><span class="lb-mine-s">${
        period === 'day' && !onChain ? L('ยังไม่มีรอบที่จบวันนี้: จบสักรอบเพื่อติดอันดับ', 'No finished run today yet: finish one to get ranked')
        : period === 'tower' ? L('ปีนหอคอยแบบนับคะแนนเพื่อติดอันดับ', 'Make a counted Tower climb to get ranked')
        : winLoss ? L('จบรอบแรงค์สักรอบเพื่อติดอันดับ', 'Finish a Ranked run to get ranked')
        : L('จบรอบแรงค์สักรอบเพื่อรับแต้มจันทร์', 'Finish a Ranked run to earn Moon Points')
      }</span></div>`;
  } else if (loading) body = `<p class="muted">${L('กำลังโหลด…', 'Loading…')}</p>`;
  else {
    const runs = [...local].sort((a, b) => b.wins - a.wins).slice(0, 5);
    body = `<p class="muted">${L('ยังไม่มีใครติดอันดับในแท็บนี้', 'Nobody is ranked on this tab yet')}</p>${
      runs.length && period !== 'tower'
        ? `<h4>${L('สถิติของคุณในเครื่องนี้', 'Your runs on this device')}</h4><div class="lb-table rk-rows">${runs
            .map((r, i) => `<div class="lb-row"><span class="lb-rank">${i + 1}</span><span></span><span class="lb-name"><b>${esc(heroName(r.hero))}</b></span><span class="lb-wl">${scoreOf('day', { rank: i + 1, name: '', score: r.wins, wins: r.wins, losses: r.losses })}</span></div>`)
            .join('')}</div>`
        : ''
    }`;
  }
  const rule = lb?.chain
    ? `⛓ ${esc(lb.chain.note)}`
    : off
    ? L('รอบแรงค์ที่ดีที่สุดของแต่ละคนในซีซั่นนี้: ชนะมากก่อน แพ้น้อยกว่าชนะเสมอ', "Each player's best Ranked run this season: most wins first, then fewest losses")
    : period === 'moon'
    ? L('แต้มจันทร์ของซีซั่นนี้ · 30 อันดับแรกที่ถึงจันทราสีเลือดคือราชันจันทรา', "This season's Moon Points · the top 30 with Blood Moon points are Moon Sovereigns")
    : period === 'tower' ? L('ชั้นสูงสุดของกระดาน Fair (กระดานหลัก) ซีซั่นนี้', "Best floor on this season's Fair board (the main one)")
    : L('รอบที่ดีที่สุดของแต่ละคนวันนี้: ชนะมากก่อน แพ้น้อยกว่าชนะเสมอ', 'Each player’s best run today: most wins first, then fewest losses');
  const count = lb?.players ? L(`${lb.players} ผู้เล่นติดอันดับ`, `${lb.players} players ranked`) : '';
  return `<div class="page page-lb"><div class="page-side">
  <div class="actions page-nav"><button class="ghost" data-a="town">${L('← กลับเมือง', '← Back to town')}</button><button class="ghost" data-a="profile">${L('โปรไฟล์', 'Profile')}</button></div>
  <section class="mm-card">${sky()}<h2>${icon('trophy')} ${L('กระดานผู้นำ', 'Leaderboard')}</h2>
    <div class="mm-tabs" role="group" aria-label="${L('กระดาน', 'Board')}">${tabs}</div>
    <p class="muted small lb-rule">${rule}${count ? ' · ' + count : ''}</p>
    ${onChain ? '' : off ? RU.moonOffHTML(gate) : period === 'moon' ? RU.pointsTableHTML(lb?.mult ?? null, 'compact') : ''}
  </section>
  </div>
  <section class="page-main glass lb-main">${body}${mine}</section></div>`;
}

// ---------- scouting chip (shop, above the fight button) ----------

const ARCH_ORDER = LINES;
export function scoutChip(s: Scout | null, day: number) {
  if (!s) return '';
  const list = ARCH_ORDER.filter((a) => s.mix[a] !== undefined).sort((a, b) => (s.mix[b] ?? 0) - (s.mix[a] ?? 0));
  const bar = list.map((a) => `<i class="a-${a}" style="flex:${Math.max(0.02, s.mix[a] ?? 0)}"></i>`).join('');
  const top = list[0];
  const rows = list
    .map((a) => `<li><i class="dot a-${a}" aria-hidden="true"></i>${lineLabel(a)}<b>${Math.round((s.mix[a] ?? 0) * 100)}%</b></li>`)
    .join('');
  return `<details class="mm-scout">
    <summary><span class="mm-scout-ic" aria-hidden="true">🔭</span><span class="mm-scout-t">${L(`สนามวันที่ ${day}: ส่วนมากเป็น`, `Day ${day} arena: mostly `)}<b>${top ? LINE_NAME[top] : '?'}</b></span><span class="mm-scout-bar" aria-hidden="true">${bar}</span></summary>
    <ul>${rows}</ul>
    <p class="muted small">${L('สัดส่วนแนว build ของคู่ต่อสู้ที่อาจเจอวันนี้', 'Build styles of the opponents you may meet today')}${s.total ? L(` (จาก ${s.total} build)`, ` (from ${s.total} builds)`) : ''}${s.ai !== undefined ? ` · AI ${Math.round(s.ai * 100)}%` : ''}</p>
  </details>`;
}
