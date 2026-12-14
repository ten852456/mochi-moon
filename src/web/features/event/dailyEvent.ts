// Daily Event card (src/sim/events.ts, docs/design/daily-event.md): today's "micro season" rule, shown in the town's
// Today card, on the hero pick (Casual) and as a chip in the shop of a run that plays under one. The server says which
// day it is (GET /api/event, once and again when the day turns); the rule itself is the sim's, so the text is too.
// Chain mode: the program draws the event from the game day itself (onchain events.rs, the same rule), so this
// browser draws it from its own clock and asks nobody.
import { L } from '../../../shared/i18n';
import { EVENT_KINDS, eventFor, eventText, type DailyEvent, type EventKind } from '../../../sim/events';
import { CLOCK_EPOCH, DAY_MS, dayOf } from '../../../shared/vault';
import { EVENT_BADGES, EVENT_REWARD_STARDUST, EVENT_REWARD_WINS, type EventPaid } from '../../../shared/eventReward';
import * as M from '../records/meta';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { lineLabel } from '../../../sim/skills';
import { api, type EventView } from '../../app/api';
import { chainOn } from '../chain/chainMode';
import { esc } from '../../ui/html';
import './dailyEvent.css';

let view: EventView | null = null;
let asking = false;
/** a run paid today's reward: ask again for the player's part (the card keeps today's event meanwhile) */
let stale = false;
export const markEventStale = () => void (stale = true);
/** the redraw + ask again at the end of the day (one at a time) */
let turnTimer: ReturnType<typeof setTimeout> | null = null;
/** when the answer arrived (this device's clock) and the server's clock in it: the time left counts from those */
let gotAt = 0;
let serverNow = 0;

/** today's event as the server said it (null: not asked yet, offline, or chain mode) */
export function todayEvent(): DailyEvent | null {
  if (chainOn()) return eventFor(dayOf(Date.now()));
  if (!view) return null;
  return Date.now() < endsAtLocal() ? view.event : null;
}
const endsAtLocal = () => (chainOn() ? (dayOf(Date.now()) + 1) * DAY_MS + CLOCK_EPOCH : view ? gotAt + (view.endsAt - serverNow) : 0);

/** ask once, and again once the game day has turned; `onChange` redraws when the answer is in */
export function loadEvent(onChange: () => void) {
  if (chainOn() || asking) return;
  if (view && Date.now() < endsAtLocal() && !stale) return;
  asking = true;
  stale = false;
  api.dailyEvent(M.playerId()).then(
    (v) => {
      asking = false;
      view = v;
      gotAt = Date.now();
      // the day ends at endsAt on the server's clock: count down from the server's now, whatever this device's clock says
      serverNow = Number.isFinite(v.now) ? v.now : gotAt;
      // a page left open across midnight: when the day ends, redraw (the old card goes) and ask for the new day's event
      if (turnTimer) clearTimeout(turnTimer);
      turnTimer = setTimeout(() => {
        turnTimer = null;
        onChange();
        loadEvent(onChange);
      }, Math.min(2 ** 31 - 1, Math.max(1000, endsAtLocal() - Date.now() + 1000)));
      onChange();
    },
    () => {
      asking = false; // offline: no card, the next draw asks again
    },
  );
}

/** "5h 20m" / "12m" until the day ends */
export function timeLeft(): string {
  const ms = Math.max(0, endsAtLocal() - Date.now());
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? L(`${h} ชม. ${m} นาที`, `${h}h ${m}m`) : L(`${Math.max(1, m)} นาที`, `${Math.max(1, m)}m`);
}

/** the event's icon, name and effect in the current language */
export function eventLine(ev: DailyEvent) {
  const t = eventText(ev, (id) => HEROES_BY_ID[id]?.name ?? id, (l) => lineLabel(l));
  return { icon: t.icon, name: L(t.th.name, t.en.name), fx: L(t.th.fx, t.en.fx) };
}

/**
 * The card. `where`: 'town' (the Today card's top row: today's event and the time left), 'pick' (one line on the hero
 * pick, Casual: the run about to start plays under it), 'run' (a chip in the shop's HUD of a run with an event: the run
 * keeps its own event; a tap says the effect).
 */
export function eventCardHTML(where: 'town' | 'pick' | 'run', ev: DailyEvent | null = todayEvent()): string {
  if (!ev) return '';
  const e = eventLine(ev);
  if (where === 'run')
    return `<button class="dev-chip" data-a="eventInfo" title="${esc(`${e.name}: ${e.fx}`)}" aria-label="${esc(L(`อีเวนต์ของรอบนี้: ${e.name}: ${e.fx}`, `This run's event: ${e.name}: ${e.fx}`))}"><i aria-hidden="true">${e.icon}</i><span>${esc(e.name)}</span></button>`;
  if (where === 'pick') {
    const keep = L('รอบที่เริ่มวันนี้ใช้กฎนี้จนจบรอบ · แรงค์ไม่มีอีเวนต์', 'A run started today keeps this rule to its end · Ranked has no event');
    return `<p class="dev-pickline" title="${esc(keep)}"><i aria-hidden="true">${e.icon}</i> <b>${esc(e.name)}</b> <span>${esc(e.fx)}</span></p>`;
  }
  const today = view && ev.day === view.event.day;
  const sub = today ? L(`เหลือ ${timeLeft()} · ใช้กับรอบทั่วไปและ Sprint (ไม่ใช่แรงค์)`, `${timeLeft()} left · Casual and Sprint runs (not Ranked)`) : '';
  return `<div class="dev-card dev-${where}" role="note" aria-label="${esc(L('อีเวนต์วันนี้', "Today's event"))}">
    <span class="dev-ic" aria-hidden="true">${e.icon}</span>
    <span class="dev-t"><small>${L('อีเวนต์วันนี้', "Today's event")}</small><b>${esc(e.name)}</b><span class="dev-fx">${esc(e.fx)}</span>${sub ? `<small class="dev-sub">${sub}</small>` : ''}
    ${today && view?.mine ? rewardHTML(ev.kind, view.mine.got, view.mine.kinds) : ''}</span>
  </div>`;
}

/** a kind's badge icon and name (the kind's own, without the day's hero or line) */
const kindLine = (k: EventKind) => eventLine({ kind: k, day: 0 });

/**
 * The reward under the town card (owner 2026-12-12): today's first Casual / Sprint run with 3+ wins pays stardust, and
 * the kind's badge; the badges never reset, all 7 earn a title. Nothing exclusive: every kind comes back each week.
 */
function rewardHTML(kind: EventKind, got: boolean, kinds: readonly EventKind[]): string {
  const row = got
    ? `<span class="dev-rw done">✓ ${L(`รับรางวัลอีเวนต์วันนี้แล้ว (+${EVENT_REWARD_STARDUST} ผงดาว)`, `Today's event reward is in (+${EVENT_REWARD_STARDUST} stardust)`)}</span>`
    : `<span class="dev-rw">🎁 ${L(`จบรอบทั่วไปหรือ Sprint ที่ชนะ ${EVENT_REWARD_WINS}+ ครั้งแรกวันนี้: +${EVENT_REWARD_STARDUST} ผงดาว และตรา${kindLine(kind).name}`, `First Casual or Sprint run with ${EVENT_REWARD_WINS}+ wins today: +${EVENT_REWARD_STARDUST} stardust and the ${kindLine(kind).name} badge`)}</span>`;
  const label = L(`ตราอีเวนต์ ${kinds.length}/${EVENT_BADGES} (สะสมตลอด ไม่รีเซ็ต · ครบได้ฉายา)`, `Event badges ${kinds.length}/${EVENT_BADGES} (they never reset · all of them earn a title)`);
  const pips = EVENT_KINDS.map((k) => {
    const t = kindLine(k);
    const has = kinds.includes(k);
    return `<i class="${has ? 'on' : ''}${k === kind ? ' now' : ''}" title="${esc(`${t.name}${has ? ' ✓' : ''}`)}">${t.icon}</i>`;
  }).join('');
  return `${row}<span class="dev-badges" role="img" aria-label="${esc(label)}"><span class="dev-pips" aria-hidden="true">${pips}</span><small>${kinds.length}/${EVENT_BADGES}</small></span>`;
}

/** the run-end receipt's line for a run that paid today's event reward */
export function eventPaidHTML(p: EventPaid): string {
  const t = kindLine(p.kind);
  const badge = p.fresh
    ? L(`ได้ตราใหม่: ${t.icon} ${t.name} (${p.badges}/${EVENT_BADGES})`, `New badge: ${t.icon} ${t.name} (${p.badges}/${EVENT_BADGES})`)
    : L(`ตรา${t.name}มีแล้ว (${p.badges}/${EVENT_BADGES})`, `${t.name} badge already held (${p.badges}/${EVENT_BADGES})`);
  const title = p.fresh && p.badges >= EVENT_BADGES ? ` · ${L('ได้ฉายา "ผู้ผ่านทุกจันทร์"!', 'Title earned: "Every Moon Weathered"!')}` : '';
  return `<p class="dev-paid">🎁 ${L(`รางวัลอีเวนต์วันนี้: +${p.stardust} ผงดาว`, `Today's event reward: +${p.stardust} stardust`)} · ${esc(badge)}${esc(title)}</p>`;
}
