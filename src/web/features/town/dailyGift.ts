// Moon Gift, the daily reward (server: routes/daily.ts; table: shared/daily.ts; design: docs/design/daily-reward.md).
// One row in the Today card (a dot while today's gift waits; Claim takes it at once) and a window with the 7-step
// track: what each day pays, the days taken, today's tile, and on a claim the tile is stamped and what it paid floats
// up. A missed day pauses the track; the window says so. Chain mode: the same track in the wallet's Profile
// (town.rs daily_claim, chain/townChain.ts chainDaily / chainDailyClaim).
import { L } from '../../../shared/i18n';
import { GIFT_ORDER, type Gift } from '../../../shared/daily';
import { IMAGES } from '../../art/assets';
import { api, type DailyClaim, type DailyView } from '../../app/api';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import * as FU from './farmUI';
import { chainOn } from '../chain/chainMode';

const ASK_EVERY_MS = 60_000;
/** how long the claim's stamp and the paid line take to play (farm.css dg-tile / dg-stamp / dg-fly) */
const STAMP_MS = 1500;
let data: DailyView | null = null;
let askedAt = 0;
/** local time the view arrived (the countdown to the next gift runs from it) */
let gotAt = 0;
/** the track window is open */
let open = false;
/** the window opened by a claim plays its stamp once (re-renders while open carry no animation) */
let fresh = false;
/** what the last claim paid, shown in the window until it closes */
let last: { step: number; got: Gift; swapped: boolean } | null = null;
let claiming = false;

export const daily = () => data;
export const giftOpen = () => open;
/** today's gift waits (the row's dot, the nav's dot) */
export const giftWaiting = () => !!data && !data.claimed && !nextDayPassed();
/** the Bangkok day turned since the view arrived: ask again */
const nextDayPassed = () => !!data && Date.now() - gotAt >= data.turnIn;

let turnTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * A town left open across Bangkok midnight: when the day turns, draw again (the draw asks for the new day's view, so
 * the new gift can be claimed without another tap). One timer at a time; a little after the turn, so the server's day
 * has turned too.
 */
function turnAt(onChange: () => void) {
  if (turnTimer) clearTimeout(turnTimer);
  if (!data) return;
  turnTimer = setTimeout(() => {
    turnTimer = null;
    askedAt = 0;
    onChange();
  }, Math.min(data.turnIn + 2_000, 2 ** 31 - 1));
}

/** Ask the server (at most once a minute, or at once when the day turned); `onChange` runs when the answer is in. */
export function loadDaily(onChange: () => void) {
  const now = Date.now();
  if (now - askedAt < ASK_EVERY_MS && !nextDayPassed()) return;
  askedAt = now;
  (chainOn() ? import('../chain/townChain').then((T) => T.chainDaily()) : api.daily(M.playerId())).then(
    (d) => {
      data = d;
      gotAt = Date.now();
      turnAt(onChange);
      onChange();
    },
    () => {
      /* offline or refused: no row this time, the next town visit asks again */
    },
  );
}

const NAME: Record<string, [string, string]> = { wood: ['ไม้', 'wood'], ore: ['แร่', 'ore'], crystal: ['คริสตัล', 'crystal'], stardust: ['ผงดาว', 'stardust'], ticket: ['ตั๋วแรงค์', 'Ranked ticket'] };
const parts = (g: Gift) => GIFT_ORDER.filter((k) => (g[k] ?? 0) > 0).map((k) => [k, g[k]!] as const);
/** "🪵+40 🪨+30" with the game's resource icons */
export const giftIcons = (g: Gift) => parts(g).map(([k, n]) => `<span class="dg-p">${FU.resIcon(k)}+${n}</span>`).join(' ');
/** "40 wood, 30 ore" for a screen reader or a toast */
export const giftWords = (g: Gift) => parts(g).map(([k, n]) => `${n} ${L(...(NAME[k] ?? [k, k]))}`).join(', ');

/**
 * The Today card's row ('' until the server answered). `done`: today's gift is taken (the row sinks with the other
 * done rows). `dayCard`: the stamp card's words (sim/farm.ts stamp), kept as the done row's second line.
 */
export function giftRow(): { icon: string; t: string; sub: string; btn?: string; done?: boolean } | null {
  const d = data;
  if (!d) return null;
  const step = d.step + 1;
  if (giftWaiting()) {
    const g = d.gifts[d.step];
    return {
      icon: `<span class="dg-ri"><img src="${IMAGES.chest}" alt="" aria-hidden="true"><i class="dg-dot" aria-hidden="true"></i></span>`,
      t: L(`ของขวัญจันทรา: วันที่ ${step}/${d.steps}`, `Moon Gift: day ${step}/${d.steps}`),
      sub: `${giftIcons(g)} · ${L('รับได้วันละครั้ง', 'one a day')}`,
      btn: `<button class="tn-act pink" data-today="gift" data-a="giftClaim" aria-label="${esc(L(`รับของขวัญวันนี้: ${giftWords(g)}`, `Claim today's gift: ${giftWords(g)}`))}">${L('รับ', 'Claim')}</button>`,
    };
  }
  // taken today (or the day turned and the next view is on its way): what tomorrow brings
  const next = d.claimed ? d.gifts[d.step] : null;
  return {
    icon: '',
    done: true,
    t: L('รับของขวัญจันทราวันนี้แล้ว', "Today's Moon Gift claimed"),
    sub: next ? `${L('พรุ่งนี้', 'tomorrow')}: ${giftIcons(next)} · <button class="dg-link" data-a="giftOpen">${L('ดูทั้งสัปดาห์', 'see the week')}</button>` : '',
  };
}

/** Claim today's gift (the row's button and the window's): the window opens with the stamp. Returns a toast or ''. */
export async function claimGift(onChange: () => void): Promise<string> {
  if (claiming) return '';
  claiming = true;
  try {
    const r: DailyClaim = await (chainOn() ? import('../chain/townChain').then((T) => T.chainDailyClaim()) : api.dailyClaim(M.playerId()));
    data = r;
    gotAt = Date.now();
    askedAt = gotAt;
    turnAt(onChange);
    last = { step: r.paidStep, got: r.got, swapped: !!r.swapped };
    open = true;
    fresh = true;
    // the town's resources changed on the server: take them (the top bar and the cards count them) once the stamp
    // has played (a redraw replaces the window, which would cut its animation short)
    setTimeout(() => void FU.reloadFarm(onChange), STAMP_MS);
    return '';
  } catch (e) {
    const msg = String((e as Error)?.message ?? '');
    askedAt = 0; // ask again: the state on screen is old
    if (msg.startsWith('409')) {
      open = true;
      return L('รับของขวัญวันนี้ไปแล้ว', "Today's gift is already claimed");
    }
    return L('รับของขวัญไม่ได้ ลองใหม่อีกครั้ง', 'Could not claim the gift: try again');
  } finally {
    claiming = false;
  }
}
export function openGift() {
  open = true;
  fresh = true;
}
export function closeGift() {
  open = false;
  last = null;
}

function tileHTML(d: DailyView, i: number, pop: boolean): string {
  // claims made this week of the track: the steps before `step` (all 7 when the chest was the last one taken)
  const taken = d.claimed && d.step === 0 && d.n > 0 ? d.steps : d.step;
  const got = i < taken;
  const today = !d.claimed && i === d.step;
  const just = !!last && last.step === i && got;
  const chest = i === d.steps - 1;
  const cls = ['dg-t', got ? 'got' : '', today ? 'today' : '', just && pop ? 'just' : '', chest ? 'chest' : ''].filter(Boolean).join(' ');
  const g = d.gifts[i];
  const state = got ? L('รับแล้ว', 'claimed') : today ? L('วันนี้', 'today') : '';
  return `<li class="${cls}" aria-label="${esc(`${L(`วันที่ ${i + 1}`, `Day ${i + 1}`)}: ${giftWords(g)}${state ? ` (${state})` : ''}`)}">
    <span class="dg-d">${L(`วัน ${i + 1}`, `Day ${i + 1}`)}</span>
    ${chest ? `<img class="dg-chest" src="${IMAGES.chest}" alt="" aria-hidden="true">` : ''}
    <span class="dg-g">${parts(g).map(([k, n]) => `<span class="dg-p">${FU.resIcon(k, chest)}<b>${n}</b></span>`).join('')}</span>
    ${got ? `<svg class="dg-stamp" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg>` : ''}
  </li>`;
}

/** The track window ('' while closed). */
export function giftModalHTML(): string {
  const d = data;
  if (!open || !d) return '';
  const pop = fresh;
  fresh = false;
  const waiting = giftWaiting();
  const turnAt = gotAt + d.turnIn;
  const left = Math.max(0, turnAt - Date.now());
  const paid = last
    ? `<div class="dg-paid${pop ? ' fly' : ''}" role="status">${parts(last.got).map(([k, n], j) => `<span style="--j:${j}">${FU.resIcon(k, true)}+${n}</span>`).join('')}</div>
       ${last.swapped ? `<p class="small muted">${L('ถุงตั๋วเต็ม (8 ใบ): ได้วัตถุดิบทำตั๋วแทน', 'Your ticket bag is full (8): you got its craft materials instead')}</p>` : ''}`
    : '';
  const f = FU.farm;
  const stamp = f ? L(`การ์ดสะสมวันยังนับเหมือนเดิม: ${f.stamps}/7 (เก็บของหรือเล่น 1 รอบ)`, `The day card still counts too: ${f.stamps}/7 (collect or play once)`) : '';
  return `<div class="modal town-modal${pop ? ' pop' : ''}" data-a="giftClose" role="dialog" aria-modal="true" aria-label="${esc(L('ของขวัญจันทรา', 'Moon Gift'))}">
    <div class="town-box dg-box"><div class="town-box-h"><h3>${L('ของขวัญจันทรา', 'Moon Gift')} <small class="dg-week">${L(`สัปดาห์ที่ ${d.week}`, `week ${d.week}`)}</small></h3>
    <button class="ghost small" data-a="giftClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>
    ${paid}
    <ol class="dg-track">${Array.from({ length: d.steps }, (_, i) => tileHTML(d, i, pop)).join('')}</ol>
    <p class="dg-note">${L('ขาดไปวันไหนก็ไม่เป็นไร: แถบรอคุณอยู่ที่เดิม ไม่เริ่มใหม่', 'Missed a day? No problem: the track waits for you, it never starts over')}</p>
    <div class="actions">${
      waiting
        ? `<button class="primary" data-a="giftClaim" data-key="Enter">${L('รับของขวัญวันนี้', "Claim today's gift")}</button>`
        : `<span class="dg-next">${L('ของขวัญถัดไปใน', 'Next gift in')} <b data-left-at="${turnAt}" data-left-done="${esc(L('ตอนนี้', 'now'))}">${FU.fmtDur(left)}</b></span><button class="primary" data-a="giftClose" data-key="Enter">${L('เยี่ยม!', 'Nice!')}</button>`
    }</div>
    ${stamp ? `<p class="small muted dg-foot">${stamp}</p>` : ''}
    </div></div>`;
}
