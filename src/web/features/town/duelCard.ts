// Moon Duel: the town's two-minute daily fight (server: routes/duel.ts). One row in the Today card: today's duel
// (pick one of your saved builds, fight a matched saved build, a little wood for the town) and the count of duel days
// (a missed day pauses it); after the day's duel the row offers practice (no reward). No saved build yet: the row says how to get one.
// The fight itself plays in the normal fight scene as a replay (app/ui.ts). Nothing here enters a run or Ranked.
// Chain mode: the program's `duel` (chain/socialChain.ts; saved builds = my ghosts in the pool).
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { lineLabel } from '../../../sim/skills';
import { api, type DuelView } from '../../app/api';
import { track } from '../../app/track';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import * as FU from './farmUI';
import { chainOn } from '../chain/chainMode';

const ASK_EVERY_MS = 60_000;
let data: DuelView | null = null;
let askedAt = 0;
/** the build list is open under the row */
let picking = false;
/** the day whose row was reported as shown (one `duel_card` show a day per page) */
let told = '';
/** bumped when a duel's answer set the view: an answer asked for before that is older and must not replace it */
let gen = 0;

export const duel = () => data;

/** Ask the server (at most once a minute); `onChange` runs when the answer is in. */
export function loadDuel(onChange: () => void) {
  const now = Date.now();
  if (now - askedAt < ASK_EVERY_MS) return;
  askedAt = now;
  const mine = gen;
  (chainOn() ? import('../chain/socialChain').then((S) => S.chainDuelView()) : api.duel(M.playerId())).then(
    (d) => {
      if (mine !== gen) return;
      data = d;
      if (!d.builds.length) picking = false;
      onChange();
    },
    () => {
      /* offline or refused: no row this time, the next town visit asks again */
    },
  );
}
/** the answer of a duel carries the view after it */
export function setDuel(d: DuelView) {
  gen++;
  data = d;
  askedAt = Date.now();
  picking = false;
}
/** something changed on the server side (a build is gone, the day turned): ask again on the next town draw */
export function staleDuel() {
  askedAt = 0;
  picking = false;
}
/** the row's button: one build → that build's id (fight at once); more → the list opens or closes (null) */
export function tapDuel(): string | null {
  const d = data;
  if (!d?.builds.length) return null;
  if (d.builds.length === 1) return d.builds[0].id;
  picking = !picking;
  if (picking) track('duel_card', { act: 'open' });
  return null;
}

const CHECK = `<svg class="tn-check" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg>`;

/**
 * "⭐ 3/7" with its pips: the days with a counted duel, in all. A missed day pauses the count and never resets it
 * (retention design 2026-12-12: a streak that breaks reads as a debt). The pips are the current week of duel days
 * (day 8 lights 1 of the next 7); past the first week the count says the total in words. Nothing before the first duel.
 */
export function streakHTML(d: Pick<DuelView, 'streak' | 'streakDays'>): string {
  if (d.streak <= 0) return '';
  const label = L(`ดวลแล้ว ${d.streak} วัน (ขาดวันไหนก็ไม่เริ่มนับใหม่)`, `${d.streak} duel day${d.streak === 1 ? '' : 's'} (a missed day never resets it)`);
  const lit = ((d.streak - 1) % d.streakDays) + 1;
  const pips = Array.from({ length: d.streakDays }, (_, i) => `<i${i < lit ? ' class="on"' : ''}></i>`).join('');
  const n = d.streak > d.streakDays ? L(`${d.streak} วัน`, `${d.streak} days`) : `${d.streak}/${d.streakDays}`;
  return `<span class="dl-streak" role="img" aria-label="${esc(label)}" title="${esc(label)}">⭐ <span class="dl-pips">${pips}</span> ${n}</span>`;
}

function pickHTML(d: DuelView, heroArt: (id: string) => string): string {
  return `<div class="dl-pick" role="group" aria-label="${esc(L('เลือก build ที่จะสู้', 'Pick the build that fights'))}">
    <small>${d.done ? L('ฝึกซ้อม: ไม่มีรางวัล · เลือก build', 'Practice: no reward · pick a build') : L('เลือก build ที่จะสู้ · เจอ build ของผู้เล่นอื่นในวันเดียวกัน', "Pick a build · it meets another player's build of the same run day")}</small>
    ${d.builds
      .map((b) => {
        const name = HEROES_BY_ID[b.hero]?.name ?? b.hero;
        return `<button class="dl-b" data-a="duelGo" data-i="${esc(b.id)}">${heroArt(b.hero)}<span class="dl-bt"><b>${esc(name)}${b.shiny ? ' ✨' : ''}</b><small>${L(`วันที่ ${b.day} · ${b.skills} skill · สาย${lineLabel(b.line)}`, `day ${b.day} · ${b.skills} skill${b.skills === 1 ? '' : 's'} · ${lineLabel(b.line)}`)}</small></span></button>`;
      })
      .join('')}
  </div>`;
}

/**
 * The Today card's Moon Duel row ('' until the server answered). `done`: the day's duel is fought (the row sinks
 * under the open rows).
 */
export function duelRowHTML(ctx: { heroArt: (id: string) => string; running: boolean }): { html: string; done: boolean } {
  const d = data;
  if (!d) return { html: '', done: false };
  const state = d.done ? 'done' : d.builds.length ? 'ready' : 'nobuild';
  if (told !== `${d.day}:${state}`) {
    told = `${d.day}:${state}`;
    track('duel_card', { act: 'show' });
  }
  const streak = streakHTML(d);
  const wood = FU.resIcon('wood');
  if (state === 'nobuild')
    return {
      done: false,
      html: `<div class="tn-row tn-duel"><span class="tn-ri">🌙</span><span class="tn-rt">${L('Moon Duel: สู้วันละ 1 ไฟต์', 'Moon Duel: one fight a day')}<small>${L('เล่นให้จบ 1 วันในสนามประลอง เพื่อได้ build ไว้ duel', 'Finish a run day to get a build for duels')}</small></span>
        <button class="tn-act pink" data-today="duel_play" data-a="duelPlay">${ctx.running ? L('เล่นต่อ', 'Continue') : L('เล่น', 'Play')}</button></div>`,
    };
  if (state === 'ready')
    return {
      done: false,
      html: `<div class="tn-row tn-duel"><span class="tn-ri">🌙</span><span class="tn-rt">${L('Moon Duel: ไฟต์ของวันนี้', "Moon Duel: today's fight")}<small>${L(`ชนะ ${wood}+${d.reward.win.wood} · แพ้ ${wood}+${d.reward.loss.wood}`, `win ${wood}+${d.reward.win.wood} · loss ${wood}+${d.reward.loss.wood}`)}${streak ? ` · ${streak}` : ''}</small></span>
        <button class="tn-act pink" data-today="duel" data-a="duelOpen" aria-expanded="${picking}">${L('สู้เลย', 'Duel')}</button></div>${picking ? pickHTML(d, ctx.heroArt) : ''}`,
    };
  const how = d.won ? L('ชนะ', 'won') : L('ไม่ชนะ', 'not won');
  return {
    done: true,
    html: `<div class="tn-row tn-duel dl-done">${CHECK}<span class="tn-rt">${L(`Moon Duel วันนี้เสร็จแล้ว: ${how}`, `Moon Duel done today: ${how}`)}<small>${streak ? `${streak} · ` : ''}${L('ไฟต์ใหม่พรุ่งนี้', 'a new one tomorrow')}</small></span>
      ${d.builds.length && d.practiceLeft > 0 ? `<button class="tn-act small" data-today="duel_practice" data-a="duelOpen" aria-expanded="${picking}">${L('ฝึกซ้อม', 'Practice')}</button>` : ''}</div>${picking && d.builds.length ? pickHTML(d, ctx.heroArt) : ''}`,
  };
}
