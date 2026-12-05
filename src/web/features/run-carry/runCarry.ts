/**
 * A saved run from another run version (RUN_VERSION moved on while the player was mid-run).
 *
 * The run is never dropped without a word. `carryRun` decides: a version the current one carries
 * (src/shared/runVersion.ts) simply goes on; any other is set aside here, closed with the server (it settles the run
 * like one the player gave up and gives a Ranked ticket back, see handleFinish) and the player gets one friendly note
 * saying what happened and what they keep. The old save is only read for its id and a few numbers for the note:
 * its shape may be anything.
 */
import { L } from '../../../shared/i18n';
import { runCarries } from '../../../shared/runVersion';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { RUN_VERSION, type RunState } from '../../../sim/run';
import * as M from '../records/meta';
import './runCarry.css';

const KEY = 'mochi.run.outdated.v1';

/** what is kept of an old save until the server has closed it */
interface OldRun {
  id: string;
  hero: string;
  wins: number;
  losses: number;
  days: number;
  mode: 'casual' | 'ranked';
  /** false only when the save clearly shows no fight yet: the server never saw such a run, so it is not asked */
  fought: boolean;
  /** the player has already been told once (the server could not be reached then) */
  told?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const int = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
function read(): OldRun | null {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as OldRun | null;
    return o && typeof o.id === 'string' ? o : null;
  } catch {
    return null;
  }
}
function write(o: OldRun | null) {
  try {
    if (o) localStorage.setItem(KEY, JSON.stringify(o));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode etc. */
  }
}

/**
 * The saved run as this build can use it: the run itself when its version is the current one or one that carries
 * over (then it is stamped with the current version), else null and the run is set aside to be closed by `settle`.
 */
export function carryRun(saved: unknown): RunState | null {
  const r = saved as (Partial<RunState> & { v?: unknown }) | null;
  if (!r || typeof r !== 'object') return null;
  if (runCarries(r.v)) return { ...(r as RunState), v: RUN_VERSION };
  const id = typeof r.id === 'string' ? r.id.slice(0, 80) : '';
  // a run that already ended and was paid (its results page was seen) has nothing left to close or to say
  if (id && M.claimed(id)) return null;
  // one old run at a time: a run still waiting for the server is not replaced
  if (!read()) {
    write({
      id, hero: typeof r.hero === 'string' ? r.hero : '', wins: int(r.wins), losses: int(r.losses),
      days: Array.isArray(r.log) ? r.log.length : 0, mode: r.mode === 'ranked' ? 'ranked' : 'casual',
      fought: !(Array.isArray(r.log) && r.log.length === 0),
    });
  }
  return null;
}

let settling = false;
/**
 * Close the old run that was set aside (if any) with the server and tell the player. `onSettled` runs when the server
 * answered (fresh stardust, tickets, rank), `onClosed` when the note is closed (with the Moon Points it moved).
 */
export async function settle(name: string, onSettled: () => void, onClosed: (moon?: M.FinishRunResult['moon']) => void) {
  const old = read();
  if (!old || settling) return;
  settling = true;
  // no id (a broken save) or no fight yet (the server first sees a run at its day-1 fight, and a Ranked ticket is
  // only spent there): there is nothing to ask the server about
  const res = old.id && old.fought !== false ? await M.closeOutdatedRun(old.id, M.playerId(), name) : 'none';
  settling = false;
  if (res === null) {
    // the server could not be reached: say so once, try again on the next visit
    if (!old.told) {
      write({ ...old, told: true });
      show(old, null, onClosed);
    }
    return;
  }
  write(null);
  if (res === 'none') {
    // the server has nothing on this run (it never fought, or its record is gone): nothing was spent
    if (!old.told) show(old, 'none', onClosed);
    return;
  }
  M.saveLocalRun({ runId: old.id, hero: res.hero || old.hero, wins: res.wins, losses: res.losses, days: res.days, stardust: res.stardust, updated: true, at: Date.now(), mode: res.mode });
  onSettled();
  show({ ...old, hero: res.hero || old.hero, wins: res.wins, losses: res.losses, days: res.days, mode: res.mode }, res, onClosed);
}

/** the note's HTML (exported for the checks) */
export function noteHTML(old: OldRun, res: M.OutdatedClose | 'none' | null): string {
  const hero = HEROES_BY_ID[old.hero]?.name;
  const who = hero ? L(`รอบของ ${hero}`, `Your ${hero} run`) : L('รอบที่คุณเล่นค้างไว้', 'Your run in progress');
  const score = old.days ? L(` (ชนะ ${old.wins} แพ้ ${old.losses})`, ` (${old.wins} ${old.wins === 1 ? 'win' : 'wins'}, ${old.losses} ${old.losses === 1 ? 'loss' : 'losses'})`) : '';
  const why = L(
    `${esc(who)}${score} เริ่มไว้ก่อนอัปเดต กติกาของรอบเปลี่ยนไปแล้ว จึงเล่นต่อไม่ได้`,
    `${esc(who)}${score} was started before this update. The rules of a run changed, so it could not go on.`,
  );
  let what: string;
  let keeps: string[] = [];
  if (res === null) {
    what = L(
      'ตอนนี้ติดต่อเซิร์ฟเวอร์ไม่ได้ เราจะปิดรอบให้เมื่อคุณเปิดเกมครั้งหน้า ของที่รอบนี้ได้ยังเป็นของคุณ',
      'We could not reach the server just now. The run will be closed the next time you open the game, and what it earned is still yours.',
    );
  } else if (res === 'none') {
    what = old.days
      ? L('รอบนี้ไม่มีอะไรค้างอยู่ที่เซิร์ฟเวอร์ จึงไม่มีอะไรต้องคืน', 'Nothing of this run was left open on the server, so there is nothing to give back.')
      : L('รอบนี้ยังไม่ได้สู้เลย จึงยังไม่ได้ใช้ตั๋วหรืออะไรไป', 'It had not fought yet, so no ticket or anything else was spent.');
  } else {
    what = L('เราปิดรอบให้แล้ว นับเหมือนรอบที่เล่นจบ คุณได้:', 'We closed it for you, counted like a finished run. You keep:');
    keeps = [
      res.wins
        ? L(`<b>ผงดาว +${res.stardust}</b> จากชัยชนะ ${res.wins} ครั้ง`, `<b>+${res.stardust} stardust</b> for its ${res.wins} ${res.wins === 1 ? 'win' : 'wins'}`)
        : L(`<b>ผงดาว +${res.stardust}</b> จากรอบนี้`, `<b>+${res.stardust} stardust</b> for the run`),
      ...(res.moon?.delta ? [L(`<b>แต้มจันทร์ ${res.moon.delta > 0 ? '+' : ''}${res.moon.delta}</b>`, `<b>${res.moon.delta > 0 ? '+' : ''}${res.moon.delta} Moon Points</b>`)] : []),
      ...(res.refund ? [L('<b>ตั๋วแรงค์คืน 1 ใบ</b> เพราะรอบยังไม่จบ', '<b>Your Ranked ticket back</b>, because the run was not over')] : []),
      ...(res.ticket ? [L('<b>ตั๋วแรงค์คืน 1 ใบ</b> จากชัยชนะของรอบ', '<b>Your Ranked ticket back</b> for the run’s wins')] : []),
      ...(res.eggs ? [L(`<b>ไข่ ${res.eggs} ฟอง</b>`, `<b>${res.eggs} ${res.eggs === 1 ? 'egg' : 'eggs'}</b>`)] : []),
    ];
  }
  return `<div class="rc-note" role="dialog" aria-modal="true" aria-labelledby="rcNoteT" data-rc="${res === null ? 'later' : res === 'none' ? 'none' : 'closed'}">
    <div class="rc-box">
      <span class="rc-k">${L('มีอัปเดตใหม่', 'NEW UPDATE')}</span>
      <h2 id="rcNoteT">${L('เกมอัปเดตแล้ว', 'The game was updated')}</h2>
      <p class="rc-why">${why}</p>
      <p class="rc-what">${what}</p>
      ${keeps.length ? `<ul class="rc-keeps">${keeps.map((k) => `<li>${k}</li>`).join('')}</ul>` : ''}
      <p class="rc-rest">${L('เมือง ฮีโร่ และของอื่นๆ ทั้งหมดยังอยู่ครบ เริ่มรอบใหม่ได้เลย', 'Your town, heroes and everything else are untouched. A new run is one tap away.')}</p>
      <button class="rc-ok" data-a="rcOk">${L('เข้าใจแล้ว', 'Got it')}</button>
    </div>
  </div>`;
}

function show(old: OldRun, res: M.OutdatedClose | 'none' | null, onClosed: (moon?: M.FinishRunResult['moon']) => void) {
  document.querySelector('.rc-note')?.remove();
  const box = document.createElement('div');
  box.innerHTML = noteHTML(old, res);
  const el = box.firstElementChild as HTMLElement;
  const back = document.activeElement as HTMLElement | null;
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    el.remove();
    back?.focus?.();
    onClosed(res && res !== 'none' ? res.moon : undefined);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      // one button: the focus stays on it
      e.preventDefault();
      (el.querySelector('.rc-ok') as HTMLButtonElement | null)?.focus();
    }
  };
  el.querySelector('.rc-ok')?.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(el);
  (el.querySelector('.rc-ok') as HTMLButtonElement | null)?.focus();
}
