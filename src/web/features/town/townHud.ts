// The town screen around the map (2026-12-01 redesign, design board "Town" / "Town-desk" / "Town-season"):
// a compact top bar (resources, the restore strip, settings), the "Today" card of one-tap actions, the idle panel
// (who works where, how long until full), the navigation (phones: a bottom bar with a big round Play on the centre line, Tower and Heroes beside it; wide screens:
// Play · Arena in the bottom centre with the Tower and the Heroes beside it), the restore window with its milestones
// and the "free slot · send a hero" bubbles laid over the map. Rules stay in src/sim/farm.ts; this file only shows.
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import * as F from '../../../sim/farm';
import { esc } from '../../ui/html';
import { icon } from '../../ui/icons';
import { BUILDING_BY_ID } from './townData';
import { iso } from './townIso';
import { IMAGES } from '../../art/assets';
import * as DG from './dailyGift';
import { pickGoals, type Goal } from './goalPick';
import * as FW from '../tutorial/firstWeek';
import * as FU from './farmUI';
import { tower, towerRevealed, towerTeamSize } from '../tower/towerUI';
import { stageView } from '../../app/layout';
import { dayLine, dayText, sizeText } from '../shop/daySize';

export type TownTab = 'today' | 'idle';
export interface TownHudCtx {
  heroArt: (id: string) => string;
  /** a run is in progress (Play says Continue) */
  running: boolean;
  /** the open run's day (null = no run open): the day that waits, the wins so far, the minutes one day takes this player */
  runDay: { day: number; wins: number; target: number; mins: number; hero: string; art: string } | null;
  marketOpen: boolean;
  /** phones: which card shows under the map; short landscape screens: which card is open (null = both folded) */
  tab: TownTab | null;
  /** wide screens: Today opened by itself (first steps), not by the player: it stays clear of the Hall's label */
  autoTab?: boolean;
  restoreOpen: boolean;
  /** the first-steps card (firstSteps.ts), shown inside Today */
  steps: string;
  /** the "While you were away" card (defenseCard.ts), shown inside Today above the first steps ('' = none) */
  away: string;
  /** the Moon Duel row (duelCard.ts): after the first steps while open, under the open rows once done (null = none) */
  duel: { html: string; done: boolean } | null;
  /** the Moon Gift row (dailyGift.ts; server game only): it takes the day card's place in Today (null = the day card) */
  gift: Row | null;
  /** today's Moon Gift waits: a dot on the phone nav's town button while Today is not the open card */
  giftDot: boolean;
  /** the rank pill (tier, Moon Points; a button to the leaderboard), in the top bar */
  rank: string;
  /** "play again" beside Play: the last hero and mode in one tap (null = no finished run, or one tap cannot start it) */
  again: { art: string; hero: string; label: string; note: string } | null;
  /** today's Daily Event card (features/event/dailyEvent.ts), the Today card's first row ('' = none) */
  event: string;
  /** a short upright phone shows Today as a slim bar (its next step); true = its whole list is open as a sheet */
  todayOpen?: boolean;
}

const bname = (b: string) => BUILDING_BY_ID[b]?.name ?? b;
const hname = (h: string) => HEROES_BY_ID[F.heroType(h)]?.name ?? h;
const CHECK = `<svg class="tn-check" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg>`;
export const ICON = {
  gear: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>`,
  home: `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="f" d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>`,
  hero: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="f" cx="12" cy="8" r="4"/><path class="f" d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="f" d="M7 4l13 8-13 8z"/></svg>`,
  tower: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21V7l4-4 4 4v14zM5 21h14"/></svg>`,
  market: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9l2-5h12l2 5M4 9h16v11H4zM9 20v-6h6v6"/></svg>`,
};

// ---------- top bar ----------
/** a resource's picture without its item card (a chip is one button: a tap on its picture must do the chip's action) */
const plainIcon = (k: string) => FU.resIcon(k).replace(/ data-item="[^"]*"/, '');

/** the first-week goals' pictures on the bar */
const WEEK_IC: Record<string, string> = { repair: '🔨', lv3: '⬆', egg: '🥚', run: '⚔', chest: '🎁' };

/** one goal of the near-goal bar: what it is, how far, and what a tap does */
function goalChip(g: Goal): string {
  const pct = Math.round(g.p * 100);
  let ic = '';
  let t = '';
  let sub = '';
  let a = '';
  let i = '';
  const part = () => (g.res ? `${FU.resName(g.res)} ${g.have}/${g.need}` : '');
  if (g.kind === 'build' && g.b) {
    const name = bname(g.b);
    ic = g.ready || g.collect ? '⬆' : plainIcon(g.res ?? 'wood');
    t = g.ruin ? L(`ซ่อม${name}`, `Repair ${name}`) : `${esc(name)} Lv${g.lv}`;
    sub = g.ready ? L('พร้อมแล้ว! แตะ', 'Ready! Tap') : g.collect ? L('เก็บของก่อน แล้วพร้อม', 'Collect, then ready') : part();
    [a, i] = g.collect ? ['farmCollectAll', ''] : ['goto', g.b];
  } else if (g.kind === 'gift') {
    ic = `<img src="${IMAGES.chest}" alt="" aria-hidden="true">`;
    t = g.ready ? L('ของขวัญวันนี้', "Today's gift") : L('หีบสัปดาห์', 'Weekly chest');
    sub = g.ready ? L('รอรับอยู่! แตะ', 'Waiting! Tap') : L(`${g.taken}/${g.steps} วัน`, `${g.taken}/${g.steps} days`);
    a = 'giftOpen';
  } else if (g.kind === 'hero') {
    ic = plainIcon('stardust');
    t = L('ฮีโร่ตัวใหม่', 'A new hero');
    sub = g.ready ? L('รับได้แล้ว! แตะ', 'Ready! Tap') : part();
    [a, i] = ['goto', 'hall'];
  } else if (g.kind === 'week' && g.week) {
    ic = WEEK_IC[g.week.id] ?? '🌙';
    t = esc(g.week.t);
    sub = `${L('สัปดาห์แรก', 'Week 1')} · ${esc(g.week.sub)}`;
    [a, i] = [g.week.a, g.week.i];
  } else if (g.kind === 'egg') {
    ic = `<img src="${g.ready ? IMAGES.eggCracking : IMAGES.egg}" alt="" aria-hidden="true">`;
    t = g.ready ? L('ไข่ฟักแล้ว', 'An egg hatched') : L('ไข่กำลังฟัก', 'An egg hatching');
    sub = g.ready ? L('เปิดได้! แตะ', 'Open it! Tap') : L(`อีก ${FU.fmtDur(g.left ?? 0)}`, `${FU.fmtDur(g.left ?? 0)} left`);
    [a, i] = ['goto', 'hatch'];
  }
  const label = `${t.replace(/<[^>]+>/g, '')}: ${sub} (${pct}%)`;
  return `<button class="tn-goal${g.ready || g.collect ? ' ready' : ''}" data-a="${a}"${i ? ` data-i="${esc(i)}"` : ''} data-goal="${g.week ? `week_${g.week.id}` : g.kind}" style="--p:${pct}" aria-label="${esc(label)}" title="${esc(label)}">
    <span class="tn-ring" aria-hidden="true"><i>${ic}</i></span><span class="tn-goal-t"><b>${t}</b><small>${sub}</small></span></button>`;
}

/**
 * The near-goal bar (retention design 2026-12-12, owner: it takes the restore strip's place): the 1-3 goals closest
 * to done (goalPick.ts), and the town's restore % as a small button that opens its milestones.
 */
function stripHTML(): string {
  const f = FU.farm;
  if (!f) return '';
  const pct = FU.townRestore(f);
  const next = FU.milestones(f).find((m) => !m.done);
  const d = DG.daily();
  // the town's first week (tutorial/firstWeek.ts) comes first while it is open
  const goals = pickGoals(f, d ? { claimed: d.claimed, n: d.n, step: d.step, steps: d.steps, waiting: DG.giftWaiting() } : null, undefined, FW.weekBarGoals());
  const rst = L(`ฟื้นฟูเมือง ${pct}%`, `Town ${pct}% restored`) + (next ? ` · ${L(`ถัดไป: ${next.th}`, `Next: ${next.en}`)}` : '');
  return `<div class="tn-strip"><div class="tn-goals" role="group" aria-label="${esc(L('เป้าที่ใกล้สำเร็จ', 'Goals close to done'))}">${goals.map(goalChip).join('')}</div>
    <button class="tn-rst" data-a="townRestore" aria-label="${esc(`${rst} · ${L('ดูเป้าหมาย', 'see the milestones')}`)}" title="${esc(rst)}"><small>${L('เมือง', 'Town')}</small><b>${pct}%</b><span class="tn-bar"><i style="width:${pct}%"></i></span></button></div>`;
}

function topHTML(ctx: TownHudCtx): string {
  return `<div class="tn-top">
    <a class="tn-logo" href="/" title="${esc(L('หน้าแรกของ Mochi Moon', 'Mochi Moon home page'))}" aria-label="${esc(L('Mochi Moon · หน้าแรก', 'Mochi Moon · home page'))}">${icon('moon', 26)}<span class="tn-logo-t">Mochi Moon</span></a>
    <div class="tn-res">${FU.townResHTML()}</div>
    <span class="tn-rank">${ctx.rank}</span>
    ${stripHTML()}
    <button class="tn-gear" data-a="townSettings" aria-label="${esc(L('ตั้งค่า ภาษา เสียง และคู่มือ', 'Settings, language, sound and help'))}" aria-expanded="${document.body.classList.contains('hdr-open')}">${ICON.gear}</button>
  </div>`;
}

// ---------- Today ----------
export interface Row { icon: string; t: string; sub: string; btn?: string; done?: boolean }
const rowHTML = (r: Row) =>
  `<div class="tn-row${r.done ? ' done' : ''}">${r.done ? CHECK : `<span class="tn-ri">${r.icon}</span>`}<span class="tn-rt">${r.t}<small>${r.sub}</small></span>${r.done ? '' : (r.btn ?? '')}</div>`;
/** a row's button; `row` names the row for the today_tap event (app/retention.ts) */
const act = (row: string, a: string, label: string, cls = '', i = '') => `<button class="tn-act ${cls}" data-today="${row}" data-a="${a}"${i ? ` data-i="${esc(i)}"` : ''}>${label}</button>`;

function todayRows(ctx: TownHudCtx): Row[] {
  const f = FU.farm;
  if (!f) return [];
  const rows: Row[] = [];
  // a run is open: its next day comes first, in day-sized words (one shop + one fight, then it waits here again)
  const rd = ctx.runDay;
  if (rd)
    rows.push({
      icon: rd.art || '⚔️',
      t: `${esc(rd.hero)} · ${dayText(rd.day, rd.wins, rd.target)}`,
      sub: `${sizeText(rd.mins)} · ${L('หยุดหลังไฟต์ไหนก็ได้', 'stop after any fight')}`,
      btn: `<button class="tn-act pink" data-today="run" data-daycard="today" data-a="enterArena">${L('เล่นต่อ', 'Continue')}</button>`,
    });
  if (ctx.gift) rows.push(ctx.gift);
  // collect
  const ready = FU.readyTotal();
  const readyKinds = (['wood', 'ore', 'crystal'] as const).filter((k) => ready[k] > 0);
  const nReady = F.BUILDING_IDS.filter((b) => f.jobs[b].some((j) => j.ready > 0)).length;
  const soon = FU.nextFullIn();
  rows.push(
    readyKinds.length
      ? { icon: FU.resIcon(readyKinds[0]), t: L(`เก็บของ ${nReady} อาคาร`, `Collect from ${nReady} landmark${nReady > 1 ? 's' : ''}`), sub: readyKinds.map((k) => `${FU.resIcon(k)}+${ready[k]}`).join(' '), btn: act('collect', 'farmCollectAll', L('เก็บทั้งหมด', 'Collect all')) }
      : { icon: '', done: true, t: L('เก็บของหมดแล้ว', 'All collected'), sub: soon !== null && soon > 0 ? L(`คลังเต็มอีกใน ${FU.fmtDur(soon)}`, `storage full in ${FU.fmtDur(soon)}`) : L('รอฮีโร่ทำงาน', 'heroes are working') },
  );
  // idle heroes
  const idle = FU.idleHeroes(f);
  const plan = FU.fillOps();
  if (!idle.length) rows.push({ icon: '', done: true, t: L('ฮีโร่ทำงานครบทุกตัว', 'Every hero is working'), sub: L(`${f.owned.length} ตัวในเมือง`, `${f.owned.length} in town`) });
  else if (plan.length) {
    // a ruin takes workers too (it works like Lv1 at half output, sim/farm.ts isRuin): say so, so the line does not read as if it were repaired
    const bs = [...new Set(plan.map((p) => (p as { b: F.Building }).b))];
    const to = bs.map(bname).join(', ');
    const half = bs.some((b) => F.isRuin(f, b)) ? L(' · ซากผลิตได้ครึ่งเดียว', ' · ruins make half') : '';
    rows.push({ icon: ctx.heroArt(idle[0]), t: L(`ฮีโร่ว่าง ${idle.length} ตัว`, `${idle.length} idle hero${idle.length > 1 ? 'es' : ''}`), sub: esc(L(`ส่งไป${to}`, `send to ${to}`) + half), btn: act('work', 'farmFill', L('ส่งไปทำงาน', 'Send to work'), 'lav') });
  } else rows.push({ icon: ctx.heroArt(idle[0]), t: L(`ฮีโร่ว่าง ${idle.length} ตัว · ช่องงานเต็ม`, `${idle.length} idle · every job slot taken`), sub: L('อัปเกรดอาคารเพื่อเพิ่มช่อง', 'upgrade a landmark for more slots'), btn: act('slots', 'goto', L('อัปเกรด', 'Upgrade'), 'lav', 'lumber') });
  // the arena: Ranked tickets (a run in progress has the first row)
  if (!rd && f.runLimit)
    rows.push(
      f.runsLeft > 0
        ? { icon: FU.resIcon('ticket'), t: L(`แรงค์: ตั๋ว ${f.runsLeft} ใบ`, `Ranked: ${f.runsLeft} ticket${f.runsLeft > 1 ? 's' : ''}`), sub: L(`ชนะ ${F.RANKED_REFUND_WINS}+ ได้ตั๋วคืน · ขึ้นกระดานผู้นำ`, `${F.RANKED_REFUND_WINS}+ wins refunds it · counts on the leaderboard`), btn: act('ranked', 'enterArena', L('เล่น', 'Play'), 'pink', 'ranked') }
        : { icon: '', done: true, t: L('ใช้ตั๋วแรงค์หมดแล้ว', 'Ranked tickets used'), sub: L('ทั่วไปเล่นฟรีได้เสมอ · ได้ตั๋วฟรีใหม่พรุ่งนี้', 'Casual is always free · a free ticket tomorrow') },
    );
  // the Tower (once it is open to this player). A first Seal opens it before the player has a team: a climb needs 3
  // owned heroes with a Hero Book build, so until then the row says what is missing and leads to it (the free
  // 1-floor taster while it is unused, else the Arena, where builds are made)
  const team = towerTeamSize();
  if (tower && towerRevealed() && team !== null && team < 3)
    rows.push({
      icon: '🗼',
      t: L(`หอเวท: ต้องมี build ฮีโร่ 3 ตัว (${team}/3)`, `Tower: needs 3 hero builds (${team}/3)`),
      sub: tower.left.taster ? L('ลองปีน 1 ชั้นฟรีได้ก่อน', 'try 1 floor free meanwhile') : L('เล่นรอบให้จบ แล้วเก็บ build', 'finish Arena runs and keep the builds'),
      btn: tower.left.taster ? act('tower_taster', 'goto', L('ลองปีน', 'Try it'), 'lav', 'tower') : act('tower_builds', 'enterArena', ctx.running ? L('เล่นต่อ', 'Continue') : L('เล่น', 'Play'), 'pink'),
    });
  else if (tower && towerRevealed())
    rows.push(
      tower.left.counted > 0
        ? { icon: '🗼', t: L(`หอเวท: ปีนได้อีก ${tower.left.counted} ครั้ง`, `Tower: ${tower.left.counted} climb${tower.left.counted > 1 ? 's' : ''} left`), sub: L('ได้แร่และขึ้นกระดานหอ', 'pays ore, counts on the Tower board'), btn: act('tower', 'goto', L('ปีน', 'Climb'), 'lav', 'tower') }
        : { icon: '', done: true, t: L('ปีนหอเวทครบแล้ว', 'Tower climbs done'), sub: L(`ฝึกได้อีก ${tower.left.practice} ครั้ง`, `${tower.left.practice} practice left`) },
    );
  // the daily gift (server game) is the second row (one tap, then it sinks with the done rows); it takes the day
  // card's place (its window tells the day card's count too)
  if (ctx.gift) return rows;
  // the day card: any collect or run stamps today
  rows.push(
    f.stampedToday
      ? { icon: '', done: true, t: L(`การ์ดสะสมวัน ${f.stamps}/${F.STAMPS}`, `Day card ${f.stamps}/${F.STAMPS}`), sub: L('ประทับวันนี้แล้ว', 'stamped today') }
      : { icon: icon('calendar'), t: L(`การ์ดสะสมวัน ${f.stamps}/${F.STAMPS}`, `Day card ${f.stamps}/${F.STAMPS}`), sub: L(`เก็บของหรือเล่น 1 รอบเพื่อประทับ · ครบได้คริสตัล ${F.STAMP_REWARD.crystal}`, `collect or play once to stamp · full card: ${F.STAMP_REWARD.crystal} crystal`) },
  );
  return rows;
}

/**
 * "Play again" as the Today card's first row: upright phones (the card sits right under the map; wide screens have
 * the button beside Play instead, farm.css). Not one of the card's counted rows.
 */
function againRowHTML(ctx: TownHudCtx): string {
  const a = ctx.again;
  if (!a || ctx.running) return '';
  return `<div class="tn-row tn-row-again"><span class="tn-ri">${a.art}</span><span class="tn-rt">${L('เล่นอีกรอบ', 'Play again')}: ${esc(a.hero)}<small>${esc(a.note)}</small></span>${act('again', 'replay', L('เล่นเลย', 'Play now'), 'pink', 'town')}</div>`;
}

function todayHTML(ctx: TownHudCtx): string {
  const f = FU.farm;
  const rows = todayRows(ctx);
  const done = rows.filter((r) => r.done).length;
  const ro = f?.rollover;
  const note = ro
    ? `<p class="fwarn">${L(
        `ซีซั่น ${esc(ro.from)} จบแล้ว: ของเกินคลังกลายเป็นแต้มอนุสาวรีย์ ${ro.excess} · ตั๋วหมดอายุ ${ro.tickets} ใบ${ro.head ? ` · เริ่มซีซั่นใหม่ผลผลิต +${Math.round(ro.head * 100)}%` : ''}${ro.damaged ? ' · ภัยพิบัติทำให้อาคารเสียหาย 1 แห่ง' : ''}`,
        `Season ${esc(ro.from)} ended: resources over the warehouse became ${ro.excess} monument points · ${ro.tickets} tickets expired${ro.head ? ` · head start +${Math.round(ro.head * 100)}% output` : ''}${ro.damaged ? ' · the calamity damaged one landmark' : ''}`,
      )}</p>`
    : '';
  // done rows sink to the bottom, the rest keep their order
  const open = rows.filter((r) => !r.done);
  const duel = ctx.duel?.html ? ctx.duel : null;
  // the bar's See all / Close (farm.css shows it only on a short upright phone, where Today is a slim bar)
  const more = `<button class="tn-more" data-a="todaySheet" aria-expanded="${!!ctx.todayOpen}">${ctx.todayOpen ? L('▼ ย่อ', '▼ Close') : L('▲ ดูทั้งหมด', '▲ See all')}</button>`;
  return `${ctx.todayOpen ? `<button class="tn-sheet-bg" data-a="todaySheet" aria-label="${esc(L('ปิด', 'Close'))}"></button>` : ''}<section class="tn-card tn-today${ctx.todayOpen ? ' sheet' : ''}" aria-label="${esc(L('วันนี้ทำอะไรได้บ้าง', 'Today'))}">
    <div class="tn-card-h"><b>${L('วันนี้ทำอะไรได้บ้าง', 'Today')}</b><span>${f ? L(`${done}/${rows.length} เสร็จ`, `${done}/${rows.length} done`) : ''}</span>${more}</div>
    ${note}${ctx.event}${ctx.away}${ctx.steps}${againRowHTML(ctx)}${f ? `${duel && !duel.done ? duel.html : ''}${open.map(rowHTML).join('')}${duel?.done ? duel.html : ''}${rows.filter((r) => r.done).map(rowHTML).join('')}` : FU.loadStateHTML()}
  </section>`;
}

// ---------- idle panel ----------
function idleHTML(ctx: TownHudCtx): string {
  const rows = FU.workRows();
  const body = rows
    .map((r) => {
      if (r.b) {
        const full = r.fill >= 1;
        return `<div class="tn-job${full ? ' full' : ''}"><span class="tn-av">${ctx.heroArt(r.hero)}</span><div class="tn-job-m">
          <div class="tn-job-t"><span>${esc(bname(r.b))} <small>${esc(hname(r.hero))}</small></span><span class="tn-left"${full ? '' : ` data-left-at="${r.fullAt}"`}>${full ? L('ครบแล้ว', 'full') : FU.fmtDur(r.fullAt - Date.now())}</span></div>
          <div class="tn-bar"><i style="width:${Math.round(r.fill * 100)}%"></i></div></div>
          ${r.ready ? `<button class="tn-act small" data-a="farmCollect" data-i="${r.b}" aria-label="${esc(L(`เก็บที่${bname(r.b)}`, `Collect at the ${bname(r.b)}`))}">+${r.ready}</button>` : ''}</div>`;
      }
      return `<div class="tn-job idle"><span class="tn-av">${ctx.heroArt(r.hero)}</span><div class="tn-job-m">
        <div class="tn-job-t"><span>${esc(hname(r.hero))}</span><span class="tn-free">${L('ว่างอยู่', 'idle')}</span></div>
        <small>${r.sendTo ? esc(L(`ส่งไป${bname(r.sendTo)}ได้`, `can go to the ${bname(r.sendTo)}`)) : L('ช่องงานเต็ม', 'no free job slot')}</small></div>
        ${r.sendTo ? `<button class="tn-act small lav" data-a="farmSend" data-i="${r.sendTo}" data-h="${r.hero}">${L('ส่ง', 'Send')}</button>` : ''}</div>`;
    })
    .join('');
  return `<section class="tn-card tn-idle" aria-label="${esc(L('งาน idle', 'Idle work'))}">
    <div class="tn-card-h"><b>${L('งาน idle', 'Idle work')}</b><span>${L('ทำงานแม้ปิดเกม', 'works while you are away')}</span></div>
    ${FU.farm ? body || `<p class="muted">${L('ยังไม่มีฮีโร่', 'No heroes yet')}</p>` : FU.loadStateHTML()}
  </section>`;
}

/** the line over the phone nav: heroes at work and the soonest full storage */
function tipHTML(): string {
  const f = FU.farm;
  if (!f) return '';
  const working = f.owned.length - FU.idleHeroes(f).length;
  const soon = FU.nextFullIn();
  const text = working
    ? L(`ฮีโร่ ${working} ตัวกำลังทำงาน${soon !== null && soon > 0 ? ` · เต็มใน ${FU.fmtDur(soon)}` : ' · ของพร้อมเก็บ'}`, `${working} hero${working > 1 ? 'es' : ''} working${soon !== null && soon > 0 ? ` · full in ${FU.fmtDur(soon)}` : ' · ready to collect'}`)
    : L('ยังไม่มีฮีโร่ทำงาน · แตะเพื่อส่ง', 'No hero at work · tap to send');
  // two short lines (split at " · "): the phone shows it small in the map's corner
  return `<button class="tn-tip" data-a="townTab" data-i="idle">${text.split(' · ').map((t) => `<span>${t}</span>`).join(' ')}</button>`;
}

// ---------- navigation ----------
function navHTML(ctx: TownHudCtx): string {
  const f = FU.farm;
  const tickets = f?.runLimit ? f.runsLeft : 0;
  const idleOn = ctx.tab === 'idle';
  const rd = ctx.runDay;
  return `<nav class="tn-nav" aria-label="${esc(L('เมนูเมือง', 'Town menu'))}">
    <button class="tn-nav-i tn-n-town${idleOn ? ' cur' : ''}" data-a="townTab" data-i="${idleOn ? 'today' : 'idle'}" aria-pressed="${idleOn}">${ICON.home}<span>${L('เมือง · idle', 'Town · idle')}</span>${ctx.giftDot && idleOn ? `<i class="dg-dot" aria-label="${esc(L('มีของขวัญรอรับ', 'a gift waits'))}"></i>` : ''}</button>
    <button class="tn-nav-i tn-n-hero" data-a="goto" data-i="hall" data-key="h">${ICON.hero}<span>${L('ฮีโร่', 'Heroes')}</span></button>
    <button class="tn-play" data-a="enterArena"${rd ? ' data-daycard="play"' : ''} data-key="Enter" aria-label="${esc(rd ? `${L('เล่นต่อ', 'Continue')}: ${dayLine(rd.day, rd.wins, rd.mins, rd.target)}` : ctx.running ? L('เล่นต่อ', 'Continue') : L('เล่น: สนามประลอง', 'Play: the Arena'))}">${ICON.play}
      <span class="tn-play-s">${ctx.running ? L('เล่นต่อ', 'Resume') : L('เล่น', 'Play')}</span>
      <span class="tn-play-u">${rd ? `${L('วันที่', 'Day')} ${rd.day}` : L('สนามประลอง', 'Arena')}</span>
      <span class="tn-play-l"><b>${rd ? `${L('เล่นต่อ', 'Continue')} · ${L('วันที่', 'Day')} ${rd.day}` : ctx.running ? L('เล่นต่อ', 'Continue') : L('เล่น · สนามประลอง', 'Play · Arena')}</b><small>${rd ? sizeText(rd.mins) : f?.runLimit ? L(`ทั่วไปฟรี · แรงค์ตั๋ว ${tickets}`, `Casual free · Ranked ${tickets} ticket${tickets === 1 ? '' : 's'}`) : L('ทั่วไปฟรี', 'Casual is free')}</small></span></button>
    ${ctx.again && !ctx.running ? `<button class="tn-again" data-a="replay" data-i="town" aria-label="${esc(`${ctx.again.label} · ${ctx.again.note}`)}" title="${esc(`${ctx.again.label} · ${ctx.again.note}`)}">${ctx.again.art}<span class="tn-again-t"><b>↻ ${L('เล่นอีกรอบ', 'Play again')}</b><small>${esc(ctx.again.hero)} · ${esc(ctx.again.note)}</small></span></button>` : ''}
    <button class="tn-nav-i tn-n-tower" data-a="goto" data-i="tower" data-key="t">${ICON.tower}<span>${L('หอคอย', 'Tower')}</span></button>
    ${ctx.marketOpen ? `<button class="tn-nav-i tn-n-market" data-a="goto" data-i="market" data-key="m">${ICON.market}<span>${L('ตลาด', 'Market')}</span></button>` : ''}
  </nav>`;
}

// ---------- restore window ----------
function restoreHTML(): string {
  const f = FU.farm;
  if (!f) return '';
  const pct = FU.townRestore(f);
  const ms = FU.milestones(f);
  const nextAt = ms.findIndex((m) => !m.done);
  const lv = F.BUILDING_IDS.map((b) => `${esc(bname(b))} Lv${f.lv[b]}`).join(' · ');
  return `<div class="modal town-modal pop" data-a="townClose" role="dialog" aria-modal="true" aria-label="${esc(L('ฟื้นฟูเมือง', 'Town restore'))}">
    <div class="town-box tn-restore"><div class="town-box-h"><h3>${L(`ฟื้นฟูเมือง ${pct}%`, `Town ${pct}% restored`)}</h3><button class="ghost small" data-a="townClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>
    <p class="muted">${L(`คิดจากเลเวลรวมของอาคารผลิต (นับถึงร่างจันทรา Lv${FU.MOON_LV}; ศาลเจ้าถึงเลเวลสูงสุด) · ตอนนี้: ${lv}`, `From the producing landmarks' levels (each counted up to its moon look, Lv${FU.MOON_LV}; the shrine to its max level) · now: ${lv}`)}</p>
    <div class="tn-bar big"><i style="width:${pct}%"></i></div>
    ${f.newbie + f.headStart > 0 ? `<p class="tn-boost">⬆ ${L(`ตอนนี้ผลผลิตเพิ่ม +${Math.round((f.newbie + f.headStart) * 100)}% (ของขวัญต้อนรับ${f.headStart > 0 ? ' และโบนัสซีซั่น' : ''})`, `Output is +${Math.round((f.newbie + f.headStart) * 100)}% for now (a welcome gift${f.headStart > 0 ? ' and the season head start' : ''})`)}</p>` : ''}
    <ol class="tn-ms">${ms
      .map((m, i) => `<li class="${m.done ? 'done' : i === nextAt ? 'next' : ''}"><span class="tn-dot">${m.done ? '✓' : i === nextAt ? '!' : i + 1}</span><span><b>${esc(L(m.th, m.en))}</b><small>${esc(L(m.thWhy, m.enWhy))}</small></span></li>`)
      .join('')}</ol>
    <p class="muted small">${L(`อนุสาวรีย์: ${f.monument.points.toLocaleString()} / ${f.monument.goal.toLocaleString()} แต้ม · เติมได้ที่ป้ายประกาศ`, `Monument: ${f.monument.points.toLocaleString()} / ${f.monument.goal.toLocaleString()} points · pour at the notice board`)}</p>
    <div class="actions"><button class="primary" data-a="goto" data-i="lumber">${L('ไปอัปเกรดอาคาร', 'Upgrade a landmark')}</button><button data-a="goto" data-i="board">${L('ไปอนุสาวรีย์', 'To the monument')}</button></div>
    </div></div>`;
}

/** The whole town screen; `slot` is the map's stage slot, `detail` a building window (or ''). */
export function townScreenHTML(ctx: TownHudCtx, slot: string, detail: string): string {
  const open = ctx.tab ?? 'none';
  const todo = todayRows(ctx).filter((r) => !r.done).length;
  const idle = FU.farm ? FU.idleHeroes(FU.farm).length : 0;
  return `<div class="tn${ctx.autoTab ? ' tn-auto' : ''}" data-tab="${open}">
    ${topHTML(ctx)}
    ${navHTML(ctx)}
    ${slot}
    ${tipHTML()}
    <div class="tn-bubbles"></div>
    <span class="tn-drag">${L('ลากเพื่อดูทั้งเมือง · จีบนิ้วเพื่อซูม', 'Drag to look around · pinch to zoom')}</span>
    <div class="tn-zoom" role="group" aria-label="${esc(L('ซูมแผนที่', 'Map zoom'))}">
      <button type="button" data-zoom="in" data-key-cap="+" aria-label="${esc(L('ซูมเข้า', 'Zoom in'))}" title="${esc(L('ซูมเข้า (+)', 'Zoom in (+)'))}">+</button>
      <button type="button" data-zoom="out" data-key-cap="−" aria-label="${esc(L('ซูมออก', 'Zoom out'))}" title="${esc(L('ซูมออก (−)', 'Zoom out (−)'))}">−</button>
    </div>
    <div class="tn-fold">
      <button class="tn-fold-b${ctx.tab === 'today' ? ' on' : ''}" data-a="townTab" data-i="${ctx.tab === 'today' ? '' : 'today'}" aria-expanded="${ctx.tab === 'today'}">📋 ${L('วันนี้', 'Today')}${todo ? ` <span class="tn-count">${todo}</span>` : ''}</button>
      <button class="tn-fold-b${ctx.tab === 'idle' ? ' on' : ''}" data-a="townTab" data-i="${ctx.tab === 'idle' ? '' : 'idle'}" aria-expanded="${ctx.tab === 'idle'}">⛏ ${L('งาน idle', 'Idle')}${idle ? ` <span class="tn-count lav" title="${esc(L(`ฮีโร่ว่าง ${idle} ตัว`, `${idle} idle hero${idle > 1 ? 'es' : ''}`))}">${idle}</span>` : ''}</button>
    </div>
    ${todayHTML(ctx)}${idleHTML(ctx)}
  </div>${ctx.restoreOpen ? restoreHTML() : ''}${detail}`;
}

// ---------- bubbles over the map ----------
/** below this many CSS px per world unit the bubbles (about 140 px wide) would pile up over the landmarks */
const BUBBLE_MIN_S = 1;
let bubbleLayer: HTMLElement | null = null;
/** `drop`: rows a bubble moved down to clear the zoom buttons or another bubble, `out`: left out (decided at rest) */
let bubbleEls: { el: HTMLElement; b: string; w: number; drop: number; out: boolean }[] = [];
let bubbleLang = '';
/**
 * "Free · send a hero" over each landmark with an empty job slot while a hero idles (tap = send the hero who fits
 * best). HTML over the canvas, placed from the map's numbers again whenever it moves: while it moves nothing is read
 * from the page and nothing is rebuilt, the bubbles only get a new `translate`.
 */
let zoomBox: { x0: number; x1: number; y0: number; y1: number } | null = null;
export function placeBubbles(layer: HTMLElement | null, rect: (id: string) => { x: number; y: number; w: number; h: number } | null) {
  const v = stageView();
  if (!layer || !v) return;
  if (layer !== bubbleLayer || !v.moving) {
    const free = FU.freeSlots();
    const key = JSON.stringify(free.map(([b, hero]) => [b, hero, L('ไทย', 'English')]));
    if (layer !== bubbleLayer || key !== bubbleLang) {
      bubbleLayer = layer;
      bubbleLang = key;
      layer.innerHTML = free
        .map(([b, hero]) => `<button class="tn-bub" data-a="farmSend" data-i="${b}" data-h="${hero}" title="${esc(L(`ส่ง ${hname(hero)} ไป${bname(b)}`, `Send ${hname(hero)} to the ${bname(b)}`))}">${L('ว่าง · ส่งฮีโร่', 'Free · send a hero')}</button>`)
        .join('');
      bubbleEls = [...layer.children].map((el, i) => ({ el: el as HTMLElement, b: free[i][0], w: 140, drop: 0, out: false }));
    }
    Object.assign(layer.style, { left: `${v.clipX}px`, top: `${v.clipY}px`, width: `${v.rw}px`, height: `${v.rh}px` });
    // where the zoom buttons sit over the map, in the bubble layer's frame (both stay put while the map pans)
    const z = document.querySelector<HTMLElement>('.tn-zoom');
    const zr = z?.getBoundingClientRect();
    const lr = layer.getBoundingClientRect();
    zoomBox = zr?.width ? { x0: zr.left - lr.left, x1: zr.right - lr.left, y0: zr.top - lr.top, y1: zr.bottom - lr.top } : null;
    for (const e of bubbleEls) e.w = e.el.offsetWidth || e.w;
  }
  // bubbles keep clear of the zoom buttons and of each other (three landmarks along the top of an upright phone's map
  // all get pulled to the same edge): a bubble that would land on one drops a row, and is left out if still in the way.
  // That is decided while the map stands still: mid-drag or mid-pinch a bubble keeps its row (deciding every frame made
  // bubbles blink in and out as they slid past the buttons and each other)
  const still = !v.moving;
  const zb = zoomBox;
  const placed: { x: number; y: number; w: number }[] = [];
  const BH = 40; // a bubble is about 40 px tall, above its point
  const blocked = (x: number, y: number, w: number) =>
    (!!zb && y > zb.y0 && y - BH < zb.y1 && x + w / 2 > zb.x0 && x - w / 2 < zb.x1) || placed.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 + 4 && Math.abs(o.y - y) < BH + 2);
  for (const e of bubbleEls) {
    const { el, b, w } = e;
    const r = v.s >= BUBBLE_MIN_S ? rect(b) : null;
    const cx = r ? v.left + (r.x + r.w / 2) * v.s : 0;
    const cy = r ? v.top + (r.y + r.h * 0.12) * v.s : 0;
    // a landmark scrolled off the map gets no bubble; one near an edge gets its bubble pulled inside (it hangs above
    // its point and is about 140 px wide)
    let on = !!r && cx >= 0 && cx <= v.rw && v.top + (r.y + r.h) * v.s >= 0 && cy <= v.rh;
    const half = Math.min(w / 2 + 2, v.rw / 2);
    const x = Math.max(half, Math.min(v.rw - half, cx));
    let y = Math.max(48, cy);
    if (still && on) {
      let k = 0;
      for (; blocked(x, y, w) && k < 3; k++) y += BH + 4;
      e.drop = k;
      e.out = blocked(x, y, w);
    } else y += e.drop * (BH + 4);
    if (on && (e.out || y > v.rh)) on = false;
    if (el.hidden === on) el.hidden = !on;
    if (!on) continue;
    placed.push({ x, y, w });
    el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
  }
}

/** world point of a landmark (for centring the pannable map on it) */
export function landmarkWorld(id: string): [number, number] | null {
  const b = BUILDING_BY_ID[id];
  if (!b) return null;
  const [x, y] = iso(b.pos[0], b.pos[1]);
  return [x, y - 20];
}
