// "Welcome back" (retention design 2026-12-12, docs/design/retention.md): a player who was away a while opens the town
// to one sheet that says what the town made for them: how long they were gone, what waits to be collected, an egg
// that hatched, the free Ranked tickets, today's Moon Gift and what their saved builds did. One button collects it
// all (and claims the gift, whose own window then plays its stamp); "Later" closes it. Once per session.
// Offline earnings read as a gift, so the sheet never says what was lost to a full storage: only, small, how long the
// storage holds and what holds longer. Numbers come from the server's farm view (it owns the clock); the time away
// is this browser's (app/retention.ts). Server game only (chain mode has no Moon Gift or defense log yet).
import { L } from '../../../shared/i18n';
import * as F from '../../../sim/farm';
import { sessionAway } from '../../app/retention';
import { track } from '../../app/track';
import { esc } from '../../ui/html';
import * as DC from './defenseCard';
import * as DG from './dailyGift';
import * as FU from './farmUI';
import { BUILDING_BY_ID } from './townData';

/** away at least this long: shorter is the same visit (a session already starts again after 30 minutes) */
export const WELCOME_AWAY_MS = 2 * 3_600_000;
/** the session the sheet was shown in (or dismissed for: nothing to say) */
let doneFor = 0;
let open = false;
/** what the sheet says, fixed when it opens (a redraw while it is open must not change its numbers) */
let shown: { hours: number; html: string } | null = null;

export const welcomeOpen = () => open;

const H = 3_600_000;
/** "14 h" / "2 days 3 h" */
function awayText(ms: number): string {
  const h = Math.floor(ms / H);
  if (h < 48) return L(`${h} ชม.`, `${h} h`);
  const d = Math.floor(h / 24);
  const r = h % 24;
  return L(`${d} วัน${r ? ` ${r} ชม.` : ''}`, `${d} days${r ? ` ${r} h` : ''}`);
}

/** the landmark whose storage fills first, and the next level that holds longer (the sheet's small tip) */
function storageTip(): string {
  const f = FU.farm;
  if (!f) return '';
  const working = F.BUILDING_IDS.filter((b) => f.jobs[b].length > 0);
  if (!working.length) return '';
  const b = working.reduce((x, y) => (F.storageHOf(f.lv[y]) < F.storageHOf(f.lv[x]) ? y : x));
  const lv = f.lv[b];
  const h = F.storageHOf(lv);
  const up = [...Array(F.TABLE_LV).keys()].map((i) => i + 1).find((x) => x > lv && F.storageHOf(x) > h);
  const name = BUILDING_BY_ID[b]?.name ?? b;
  return up
    ? L(`${name}เก็บของได้ ${h} ชม. · Lv${up} เก็บได้ ${F.storageHOf(up)} ชม.`, `The ${name} holds ${h} h of work · Lv${up} holds ${F.storageHOf(up)} h`)
    : L(`${name}เก็บของได้ ${h} ชม. (กลับมาวันละครั้งก็พอ)`, `The ${name} holds ${h} h of work (once a day is enough)`);
}

/** the sheet's body, or '' when there is nothing to tell */
function bodyHTML(awayMs: number): string {
  const f = FU.farm;
  if (!f) return '';
  const ready = FU.readyTotal();
  const kinds = (['wood', 'ore', 'crystal'] as const).filter((k) => ready[k] > 0);
  const lines: string[] = [];
  const line = (ic: string, t: string, note = '') => `<li><span class="wb-ic" aria-hidden="true">${ic}</span><span>${t}</span>${note ? `<small>${note}</small>` : ''}</li>`;
  const hatched = f.machines.filter((m) => m && m.left <= 0).length;
  if (hatched) lines.push(line('🐣', L(`ไข่ฟักเสร็จ ${hatched} ฟอง`, `${hatched} egg${hatched > 1 ? 's' : ''} hatched`), L('รอเปิดที่ห้องฟักไข่', 'open it in the Hatchery')));
  if (f.runLimit && f.free > 0) lines.push(line('🎟️', L(`ตั๋วแรงค์ฟรี ${f.free} ใบรออยู่`, `${f.free} free Ranked ticket${f.free > 1 ? 's' : ''} waiting`), L('ได้วันละใบ เก็บได้ 3', 'one a day, up to 3')));
  const d = DG.daily();
  if (d && DG.giftWaiting()) lines.push(line('🎁', L(`ของขวัญจันทรา วันที่ ${d.step + 1}/${d.steps} รอรับ`, `Moon Gift day ${d.step + 1}/${d.steps} waits`), DG.giftIcons(d.gifts[d.step])));
  const def = DC.awayTally();
  if (def) lines.push(line('🛡', L(`build ของคุณ ${def}`, `Your builds: ${def}`), L('การ์ดในวันนี้', 'see Today')));
  if (!kinds.length && !lines.length) return '';
  const working = f.owned.length - FU.idleHeroes(f).length;
  const tiles = kinds.map((k) => `<div class="wb-get">${FU.resIcon(k, true)}<b>+${ready[k]}</b><small>${FU.resName(k)}</small></div>`).join('');
  const tip = kinds.length ? storageTip() : '';
  return `<p class="wb-sub">${L(`คุณไม่อยู่ ${awayText(awayMs)}`, `You were away ${awayText(awayMs)}`)}${working ? L(` · ฮีโร่ ${working} ตัวทำงานให้ตลอด`, ` · ${working} hero${working > 1 ? 'es' : ''} kept working`) : ''}</p>
    ${tiles ? `<div class="wb-gets">${tiles}</div>` : ''}
    ${lines.length ? `<ul class="wb-lines">${lines.join('')}</ul>` : ''}
    <div class="actions wb-acts"><button class="primary" data-a="welcomeCollect" data-key="Enter">${kinds.length ? (d && DG.giftWaiting() ? L('เก็บทั้งหมด + รับของขวัญ', 'Collect all + claim the gift') : L('เก็บทั้งหมด', 'Collect all')) : d && DG.giftWaiting() ? L('รับของขวัญ', 'Claim the gift') : L('เยี่ยม!', 'Nice!')}</button>
    <button class="ghost" data-a="welcomeClose">${L('ไว้ทีหลัง', 'Later')}</button></div>
    ${tip ? `<p class="wb-tip">${esc(tip)}</p>` : ''}`;
}

/**
 * Open the sheet when this session follows a long enough time away, once. `fresh`: the farm view was fetched in this
 * session (the numbers are the server's of now); `blocked`: something else holds the screen (a window, the first
 * steps of a new player), so ask again on a later draw.
 */
export function maybeOpen(fresh: boolean, blocked: boolean) {
  const a = sessionAway();
  if (!a || doneFor === a.n || open || blocked || !fresh || !FU.farm) return;
  if (a.ms < WELCOME_AWAY_MS) {
    doneFor = a.n;
    return;
  }
  doneFor = a.n;
  const html = bodyHTML(a.ms);
  if (!html) return; // nothing to tell: no sheet
  shown = { hours: Math.floor(a.ms / H), html };
  open = true;
  track('welcome_back', { act: 'show', n: shown.hours });
}

/** the sheet ('' while closed) */
export function welcomeHTML(): string {
  if (!open || !shown) return '';
  return `<div class="modal town-modal pop" data-a="welcomeClose" role="dialog" aria-modal="true" aria-label="${esc(L('ยินดีต้อนรับกลับ', 'Welcome back'))}">
    <div class="town-box wb-box"><div class="town-box-h"><h3>${L('ยินดีต้อนรับกลับ! 🌙', 'Welcome back! 🌙')}</h3>
    <button class="ghost small" data-a="welcomeClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>
    ${shown.html}</div></div>`;
}

/** close it; `act`: what closed it (collect = the main button) */
export function closeWelcome(act: 'collect' | 'close') {
  if (!open) return;
  open = false;
  track('welcome_back', { act, n: shown?.hours ?? 0 });
  shown = null;
}
