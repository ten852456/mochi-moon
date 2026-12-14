// First steps (v5.1 build plan task 15): after the guided first fight, a small card in the town shows the next step of
// session 1, in the design's order: repair one ruin (new towns start in ruins, owner 2026-12-01: the first town quest;
// the town gift pays it; any landmark counts, the lumber yard is only the suggested pick) → send a hero to work → finish the first run → the
// 1-floor Tower taster (owner 2026-12-03: right after the first run, so a new player sees the Tower at once; a team of owned
// heroes, each with its build or a borrowed bot build) → collect and raise a landmark to Lv2 → a second run → claim the first Seal. Each step has a "Go" button; done steps stay done
// (kept in this browser). The glossary (one noun, one thing) opens from the card and from the Tower and Market.
import { GLOSSARY } from '../../../shared/glossary';
import * as F from '../../../sim/farm';
import { L, getLang } from '../../../shared/i18n';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import { farm } from '../town/farmUI';
import { vault } from '../town/vaultUI';
import { tower } from '../tower/towerUI';
import { openLayer } from '../../ui/layers';
import { track } from '../../app/track';
import type { FirstStepId } from '../../../shared/events';

// per player: another account in the same browser starts its own path
const KEY = () => 'mm.steps.v1:' + M.playerId();
const HIDE_KEY = () => 'mm.steps.hidden:' + M.playerId();
/** runs this account finished: the server's count (any device), else this browser's history */
const runsDone = () => Math.max(vault?.runs ?? 0, M.localHistory().length);
/** a brand-new player (no finished run yet): the town shows the first steps only, no other news card */
export const beforeFirstRun = () => runsDone() < 1;

interface StepDef {
  /** also the `first_step` event's step: the admin funnel lists them in shared/events.ts order */
  id: FirstStepId;
  th: string;
  en: string;
  done: () => boolean;
  /** the button: an action (data-a), its argument (data-i) and its label, worked out when the card is drawn */
  go: () => Go;
}
interface Go { a: string; i: string; th: string; en: string }
const go = (a: string, i: string, th: string, en: string) => (): Go => ({ a, i, th, en });

const PLACE: Record<F.Building, [string, string]> = { lumber: ['ไปลานตัดไม้', 'To the lumber yard'], mine: ['ไปเหมือง', 'To the mine'], shrine: ['ไปศาลเจ้า', 'To the shrine'] };
/** the landmark to raise to Lv2: the highest one (a player who repaired the mine first goes to the mine), lumber on ties */
function lv2Target(): Go {
  const b = farm ? F.BUILDING_IDS.reduce((best, x) => (farm!.lv[x] > farm!.lv[best] ? x : best), 'lumber' as F.Building) : 'lumber';
  return { a: 'goto', i: b, th: PLACE[b][0], en: PLACE[b][1] };
}

const STEPS: StepDef[] = [
  // any repaired landmark counts (owner 2026-12-01: the 30 starting wood may go to the mine or shrine first; the step
  // must not wait hours for the lumber ruin); the button still suggests the lumber yard, the best first pick. A town
  // from before the ruins has every landmark at Lv1+: this step is done on its own
  {
    id: 'repair',
    th: `ซ่อมซากในเมือง 1 แห่ง (แนะนำลานตัดไม้ · ใช้ไม้ ${F.RUIN_REPAIR_COST.wood} ที่เมืองให้มา)`,
    en: `Repair one ruined landmark (the lumber yard is a good first pick · the town's gift of ${F.RUIN_REPAIR_COST.wood} wood pays for it)`,
    done: () => !!farm && F.BUILDING_IDS.some((b) => farm!.lv[b] > F.RUIN_LV),
    go: go('farmUpgrade', 'lumber', 'ซ่อมลานตัดไม้', 'Repair lumber yard'),
  },
  { id: 'work', th: 'ส่งฮีโร่ว่างไปทำงานในเมือง', en: 'Send your idle heroes to work in town', done: () => !!farm && Object.values(farm.jobs).some((j) => j.length > 0), go: go('farmFill', '', 'ส่งไปทำงาน', 'Fill jobs') },
  { id: 'run1', th: 'เล่นรอบแรกให้จบ', en: 'Finish your first run', done: () => runsDone() >= 1, go: go('enterArena', '', 'ไปสนามประลอง', 'To the Arena') },
  {
    id: 'taster',
    th: 'ลองปีนหอเวทฟรี 1 ชั้น: ทีมจากฮีโร่ของเรา ตัวที่มี build ใช้ของตัวเอง ที่เหลือยืมของบอท',
    en: 'Try 1 free floor of the Tower: a team of your heroes, their own builds where they have one, bot builds for the rest',
    done: () => tower?.left.taster === false,
    go: go('goto', 'tower', 'ไปหอเวท', 'To the Tower'),
  },
  { id: 'lv2', th: 'เก็บของแล้วอัปเกรดอาคารเป็นเลเวล 2', en: 'Collect, then raise a building to Lv2', done: () => !!farm && Object.values(farm.lv).some((x) => x >= 2), go: lv2Target },
  { id: 'run2', th: 'เล่นรอบที่ 2', en: 'Play a second run', done: () => runsDone() >= 2, go: go('enterArena', '', 'ไปสนามประลอง', 'To the Arena') },
  // owner 2026-12-03: Seals come in on their own; the step is putting the first one on a hero
  { id: 'seal', th: 'ติดตราใบแรกให้ฮีโร่ (ชนะ 3+ ในรอบเดียว ตราเข้าคลังเอง)', en: 'Put your first Seal on a hero (3+ wins in a run; it comes in on its own)', done: () => !!vault?.seals.some((s) => s.on), go: go('goto', 'hall', 'ไปหอฮีโร่', 'To the Hero Hall') },
];

function doneSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY()) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function saveDone(s: Set<string>) {
  try {
    localStorage.setItem(KEY(), JSON.stringify([...s]));
  } catch {
    /* storage blocked: steps are worked out again from the game state */
  }
}
const hidden = () => {
  try {
    return localStorage.getItem(HIDE_KEY()) === '1';
  } catch {
    return false;
  }
};

const told = new Set<string>();
/** the next step not done yet (steps done once stay done, even if a hero is recalled later) */
function progress() {
  const done = doneSet();
  let changed = false;
  for (const s of STEPS)
    if (!done.has(s.id) && s.done()) {
      done.add(s.id);
      changed = true;
      // once per step and browser (the done set is kept; `told` covers a browser that blocks storage)
      const key = `${M.playerId()}:${s.id}`; // per player, like the done set
      if (!told.has(key)) track('first_step', { step: s.id });
      told.add(key);
    }
  if (changed) saveDone(done);
  return { done, next: STEPS.find((s) => !done.has(s.id)) ?? null };
}

/** every first step is done (the town's first week comes next: firstWeek.ts) */
export const stepsDone = () => !!farm && !progress().next;

/** the card in the town (empty when every step is done or the player hid it) */
export function firstStepsHTML(): string {
  if (!farm) return '';
  const { done, next } = progress();
  if (!next || hidden()) return '';
  const n = STEPS.indexOf(next) + 1;
  const g = next.go();
  return `<div class="fsteps glass" role="status"><small>${L('ก้าวแรก', 'First steps')} ${n}/${STEPS.length}</small>
    <b>${esc(L(next.th, next.en))}</b>
    <span class="fsteps-b"><button class="small primary" data-a="${g.a}" data-i="${esc(g.i)}">${esc(L(g.th, g.en))}</button>
    <button class="small ghost" data-a="glossary" aria-label="${esc(L('คำศัพท์', 'Words'))}" title="${esc(L('คำศัพท์', 'Words'))}">📖<span class="fsteps-w"> ${L('คำศัพท์', 'Words')}</span></button>
    <button class="small ghost" data-a="stepsHide" title="${esc(L('ซ่อน', 'Hide'))}" aria-label="${esc(L('ซ่อนการ์ดก้าวแรก', 'Hide the first-steps card'))}">✕</button></span>
    <span class="fsteps-dots">${STEPS.map((s) => `<i class="${done.has(s.id) ? 'on' : s === next ? 'now' : ''}"></i>`).join('')}</span></div>`;
}

export function hideSteps(show = false) {
  try {
    if (show) localStorage.removeItem(HIDE_KEY());
    else localStorage.setItem(HIDE_KEY(), '1');
  } catch {
    /* storage blocked */
  }
}

// ---------- glossary ----------
let box: HTMLDivElement | null = null;
export function openGlossary() {
  box?.querySelector<HTMLElement>('.rn-x')?.click();
  box = document.createElement('div');
  box.className = 'modal rn-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', L('คำศัพท์', 'Words'));
  const th = getLang() === 'th';
  const row = (t: (typeof GLOSSARY)[number]) => `<li><b>${esc(th ? t.th : t.en)}</b> ${esc(th ? t.defTh : t.defEn)}</li>`;
  box.innerHTML = `<div class="rn-box"><div class="rn-head"><b>${L('📖 คำศัพท์', '📖 Words')}</b><small>${L('1 คำ 1 ความหมาย', 'one word, one thing')}</small><button class="rn-x small ghost">${L('ปิด ✕', 'Close ✕')}</button></div>
    <div class="rn-body"><section><h3>${L('เริ่มต้น', 'To start')}</h3><ul>${GLOSSARY.filter((t) => t.s1).map(row).join('')}</ul></section>
    <section><h3>${L('หอเวทและตลาด', 'Tower and market')}</h3><ul>${GLOSSARY.filter((t) => !t.s1).map(row).join('')}</ul></section></div></div>`;
  // closes on ✕, a tap outside the box, or Esc (a modal dialog must close with Esc)
  const el = box;
  const close = () => {
    if (!el.isConnected) return;
    el.remove();
    if (box === el) box = null;
    done();
  };
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === box || t.closest('.rn-x')) close();
  });
  document.body.appendChild(box);
  const done = openLayer(box, close, { focus: box.querySelector<HTMLButtonElement>('.rn-x') ?? undefined });
}
