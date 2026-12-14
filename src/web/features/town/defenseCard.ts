// "While you were away": the town's card about what the player's saved builds did against other players' runs
// (server: routes/defense.ts). Every online fight of a run saves that day's build as an opponent for others; the card
// gives the totals since the player last closed it and the best moment, and is closed with one tap (the server then
// counts those results as shown, so the card comes once). It sits inside the Today card, in the page's flow: it
// cannot cover the map, the HUD or the first-steps card. Chain mode: my seat's defense record in the public pool
// (chain/socialChain.ts; written when the attacker's run is finished), "shown" kept in this browser.
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { api, type DefenseView } from '../../app/api';
import { track } from '../../app/track';
import { displayName } from '../../i18n/lang';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import { chainOn } from '../chain/chainMode';

const ASK_EVERY_MS = 60_000;
let data: DefenseView | null = null;
let askedAt = 0;
/** bumped when the card is closed: an answer asked for before that must not bring the card back */
let gen = 0;
/** totals already reported as shown (one `defense_card` show per batch of results) */
let told = '';

/** Ask the server (at most once a minute); `onNew` runs when there is something to show. */
export function loadDefense(onNew: () => void) {
  const now = Date.now();
  if (now - askedAt < ASK_EVERY_MS) return;
  askedAt = now;
  const mine = gen;
  (chainOn() ? import('../chain/socialChain').then((S) => S.chainDefense()) : api.defense(M.playerId())).then(
    (d) => {
      if (mine !== gen) return;
      data = d;
      if (d.wins + d.losses > 0) onNew();
    },
    () => {
      /* offline or refused: no card this time, the next town visit asks again */
    },
  );
}

const hname = (id: string) => HEROES_BY_ID[id]?.name ?? id;
const nWins = (n: number) => L(`ชนะ ${n}`, `${n} ${n === 1 ? 'win' : 'wins'}`);
const nLosses = (n: number) => L(`แพ้ ${n}`, `${n} ${n === 1 ? 'loss' : 'losses'}`);

/** "4 wins, 1 loss"; a side with nothing is left out ("3 losses", not "0 wins, 3 losses") */
export const tally = (wins: number, losses: number) => [wins > 0 ? nWins(wins) : '', losses > 0 ? nLosses(losses) : ''].filter(Boolean).join(L(' · ', ', '));

/** the result worth telling: a win over the latest run day (the strongest build), else the latest loss */
function bestMoment(d: DefenseView): string {
  const fresh = d.latest.filter((e) => e.fresh);
  const win = fresh.filter((e) => e.won).sort((a, b) => b.day - a.day || b.t - a.t)[0];
  const e = win ?? fresh[0];
  if (!e) return '';
  const opp = displayName(e.opp);
  return e.won
    ? L(`build ${hname(e.hero)} ของคุณชนะ ${hname(e.oppHero)} ของ ${opp}`, `Your ${hname(e.hero)} build beat ${opp}'s ${hname(e.oppHero)}`)
    : L(`${hname(e.oppHero)} ของ ${opp} ชนะ build ${hname(e.hero)} ของคุณ`, `${opp}'s ${hname(e.oppHero)} got past your ${hname(e.hero)} build`);
}

/** "4 wins · 1 loss" of the results not shown yet ('' = none): the "Welcome back" sheet's line (welcomeBack.ts) */
export const awayTally = () => (data && data.wins + data.losses > 0 ? tally(data.wins, data.losses) : '');

/** lost results whose winner can be fought again (routes/duel.ts): the newest ones, at most this many on the card */
const REMATCH_ROWS = 2;
function rematchHTML(d: DefenseView): string {
  return d.latest
    .filter((e) => e.rematch && !e.won)
    .slice(0, REMATCH_ROWS)
    .map((e) => {
      const who = L(`${hname(e.oppHero)} ของ ${displayName(e.opp)} (วันที่ ${e.day})`, `${displayName(e.opp)}'s ${hname(e.oppHero)} (day ${e.day})`);
      return `<span class="away-re"><span>${esc(L(`แพ้ ${who}`, `Lost to ${who}`))}</span><button class="tn-act small lav" data-a="duelRematch" data-i="${e.n}" aria-label="${esc(L(`สู้แก้มือกับ ${who}`, `Rematch ${who}`))}">↺ ${L('แก้มือ', 'Rematch')}</button></span>`;
    })
    .join('');
}

/** a rematch was fought (or is no longer there): its button goes */
export function rematchUsed(n: number) {
  if (data) data = { ...data, latest: data.latest.map((e) => (e.n === n ? { ...e, rematch: false } : e)) };
}

/** The card (empty when there is nothing new). `rematch`: the player has a saved build to fight a rematch with. */
export function defenseCardHTML(rematch = false): string {
  const d = data;
  if (!d || d.wins + d.losses <= 0) return '';
  const key = `${d.total.wins}:${d.total.losses}`;
  if (told !== key) {
    told = key;
    track('defense_card', { act: 'show', wins: d.wins, losses: d.losses });
  }
  const best = bestMoment(d);
  return `<div class="away" role="status"><span class="away-t"><small>🛡 ${L('ระหว่างที่คุณไม่อยู่', 'While you were away')}</small>
    <b>${L('build ของคุณป้องกันดวงจันทร์: ', 'Your builds defended the moon: ')}${tally(d.wins, d.losses)}</b>
    ${best ? `<span class="away-best">${esc(best)}</span>` : ''}${rematch ? rematchHTML(d) : ''}</span>
    <button class="small ghost away-x" data-a="defenseClose" aria-label="${esc(L('ปิดการ์ดนี้', 'Close this card'))}" title="${esc(L('ปิด', 'Close'))}">✕</button></div>`;
}

/** The player closed the card: it goes at once, and the server counts these results as shown. */
export function closeDefenseCard() {
  const d = data;
  if (!d) return;
  gen++;
  track('defense_card', { act: 'close', wins: d.wins, losses: d.losses });
  data = { ...d, wins: 0, losses: 0, latest: d.latest.map((e) => ({ ...e, fresh: false })) };
  // not marked on the server (offline): the card comes back on a later visit, which is the honest outcome
  void (chainOn() ? import('../chain/socialChain').then((S) => S.chainDefenseSeen(d.total)) : api.defenseSeen(M.playerId(), d.total)).catch(() => {});
}

/**
 * The run-end line: this run's builds now stand as opponents for other players. Only when the server really saved
 * one, which it does after every fight it ran (a fight against the local AI while offline has no `fightId`).
 */
export function defenseLineHTML(log: readonly { fightId?: string }[]): string {
  // chain mode: finish_run saves the run's build in the pool (its ghost), which defends from then on
  if (!(chainOn() ? log.length > 0 : log.some((l) => !!l.fightId))) return '';
  return `<p class="away-line">🛡 ${L('build นี้จะป้องกันดวงจันทร์แทนคุณ · แล้วเราจะบอกผลให้', "This build now defends the moon for you · we'll tell you how it does")}</p>`;
}
