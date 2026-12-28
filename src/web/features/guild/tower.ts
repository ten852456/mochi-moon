// The Tower of the Guild's town: one tall tower of 20 floors to scroll, three trained heroes who climb it by themselves,
// and the Leaderboard of the best teams. Rules: src/shared/heroTower.ts; the server runs the climb and tells only the
// floors that are over. Pages only: the buttons are in guild.ts, the fights are shown by tower/towerScene.ts.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import * as T from '../../../shared/heroTower';
import type { FloorLoot } from '../../../shared/towerLoot';
import { TPS } from '../../../sim/combat';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { LINE_NAME } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import { towerFight } from '../../../sim/towerFight';
import { api, type HeroBoardView, type RosterView, type TowerClimbView } from '../../app/api';
import { LINE_COLORS, lineIcon } from '../../art/assets';
import { icon } from '../../ui/icons';
import { esc } from '../../ui/html';
import * as M from '../records/meta';
import { ZONES } from '../story/storyData';
import { bossPortrait } from '../tower/bossPortrait';
import { mobPortrait } from '../tower/mobArt';
import { mobLook } from '../tower/mobLooks';
import { TOWER_ZONES, towerPicture, zoneOf } from '../tower/towerArt';
import { floorTone } from '../tower/towerTone';
import type { ClimbShow } from '../tower/towerScene';
import { eggImg } from '../town/eggs';
import * as FU from '../town/farmUI';
import * as P from './place';
import './tower.css';

/** what guild.ts lends: the heroes as they are now, and how it draws them */
export interface Env {
  r: RosterView;
  gotAt: number;
  heroes: G.Hero[];
  nm: (h: { t: string; name?: string }) => string;
  art: (hero: string, wear?: G.Hero['w']) => string;
  card: (h: G.Hero, attr: string, foot?: string, on?: boolean) => string;
  status: (h: G.Hero) => string;
}
type Now = NonNullable<RosterView['tower']['climb']>;

// ---------- the team being chosen: front, middle, back ----------
const PLACE = () => [L('หน้า', 'Front'), L('กลาง', 'Middle'), L('หลัง', 'Back')];
/** as they stand in the fight, left to right: back, middle, front, then the monster */
const ORDER = [2, 1, 0];
const KEY = () => `mochi.twr.${M.playerId()}`;
let team: (string | null)[] | null = null;
/** the place tapped: the next hero goes there, or it changes with the next place */
let slot: number | null = null;
/** "come home" was tapped once */
let sure = false;
const save = () => { try { localStorage.setItem(KEY(), JSON.stringify(team)); } catch { /* storage off */ } };
const trained = (e: Env) => e.heroes.filter((h) => h.st > 0);
/** the last team, without heroes who are gone; the first time the three strongest, the toughest in front */
function mine(e: Env): (string | null)[] {
  if (!team) {
    try { team = JSON.parse(localStorage.getItem(KEY()) ?? 'null'); } catch { team = null; }
    if (!Array.isArray(team) || team.length !== T.TEAM) {
      const tough = (h: G.Hero) => G.statsOf(h).hp + 5 * G.statsOf(h).def;
      const best = trained(e).sort((a, b) => G.powerOf(b) - G.powerOf(a)).slice(0, T.TEAM).sort((a, b) => tough(b) - tough(a));
      team = Array.from({ length: T.TEAM }, (_, i) => (best[i] ? G.keyOf(best[i]) : null));
    }
  }
  const have = new Set(trained(e).map(G.keyOf));
  team = team.map((k) => (k && have.has(k) ? k : null));
  return team;
}
export function tapHero(e: Env, key: string) {
  const t = mine(e);
  const at = t.indexOf(key);
  if (at >= 0) t[at] = null;
  else {
    const free = t.indexOf(null);
    t[slot ?? (free < 0 ? T.TEAM - 1 : free)] = key;
  }
  slot = null;
  save();
}
export function tapSlot(e: Env, i: number) {
  const t = mine(e);
  if (slot === null) slot = i;
  else {
    [t[slot], t[i]] = [t[i], t[slot]];
    slot = null;
    save();
  }
}
/** a hero dropped on a place: the two change places, or the hero takes it */
function dropHero(e: Env, key: string, i: number) {
  const t = mine(e);
  const from = t.indexOf(key);
  if (from >= 0) t[from] = t[i];
  t[i] = key;
  slot = null;
  save();
}
/** the three to send, or null when a place is empty */
export const ready = (e: Env): string[] | null => { const t = mine(e); return t.every(Boolean) ? (t as string[]) : null; };
export const leave = () => { slot = null; sure = false; };
/** two taps to bring a team home that is still climbing */
export const askHome = (over: boolean) => over || sure || !(sure = true);

// ---------- words and pictures ----------
const monster = (n: number, px = 96) => {
  const f = T.TOWER_FLOORS_NOW[n - 1];
  const k = mobLook(f.monster, n, T.TOWER_FLOORS_NOW);
  return { name: L(k.name.th, k.name.en), src: mobPortrait(k.id, k.v, px) || bossPortrait(k.id, px), def: MONSTERS_BY_ID[f.monster] };
};
const lines = (ls: readonly Line[]) => ls.map((l) => `<span class="ln" style="--c:${LINE_COLORS[l]}"><img src="${lineIcon(l)}" alt="">${esc(LINE_NAME[l])}</span>`).join('');
export const lootHTML = (l: T.Loot) => `<span class="tw-loot">${(['stardust', 'wood', 'ore', 'crystal'] as const).filter((k) => l[k]).map((k) => `<span>${FU.resIcon(k)} ${l[k]}</span>`).join('')}${(l.eggs ?? []).map((k) => eggImg(k, 'twr-egg')).join('')}</span>`;
const clock = (ticks: number) => { const s = Math.round(ticks / TPS); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** ms left on the floor the team is on */
export const leftNow = (r: RosterView, gotAt: number) => (r.tower.climb && !r.tower.climb.over ? r.tower.climb.left - (Date.now() - gotAt) : 0);
const leftText = (ms: number) => (ms > 0 ? L(`อีก ${FU.fmtDur(ms)}`, `${FU.fmtDur(ms)} left`) : L('ใกล้จบแล้ว', 'Almost done'));

// ---------- the tower: the Tower scene's own paintings, once, as a style sheet ----------
let painted = false;
/** `n` = the floor in view: its zone is painted first. Called on the town map too, so the page opens with its pictures. */
export function paintTower(n: number) {
  if (painted) return;
  painted = true;
  const css = document.head.appendChild(document.createElement('style'));
  const zone = (i: number): [string, () => HTMLCanvasElement][] => [
    [`.rm-${TOWER_ZONES[i]}`, () => towerPicture({ room: TOWER_ZONES[i], boss: false })],
    [`.rm-${TOWER_ZONES[i]}.boss`, () => towerPicture({ room: TOWER_ZONES[i], boss: true })],
  ];
  const first = Math.floor((n - 1) / 5);
  const shell = (v: number): [string, () => HTMLCanvasElement] => [`.sh-${v}`, () => towerPicture({ shell: v })];
  const jobs = [shell(0), ...zone(first), shell(1), shell(2), ['.tw-foot', () => towerPicture('ground')], ['.tw-roof', () => towerPicture('roof')], ...[0, 1, 2, 3].filter((i) => i !== first).flatMap(zone)] as [string, () => HTMLCanvasElement][];
  const next = () => {
    const j = jobs.shift();
    if (!j) return;
    j[1]().toBlob((b) => { if (b) css.append(`${j[0]}{${j[0].startsWith('.sh-') ? '--shell' : 'background-image'}:url(${URL.createObjectURL(b)})}`); setTimeout(next); }, 'image/png');
  };
  next();
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
/** the wall's colour from the floor's top to its bottom: each floor goes on where the one under it stops */
const wall = (n: number) => `sh-${n % 3}" style="--t1:${hex(floorTone(n + 0.5).shell)};--t2:${hex(floorTone(n - 0.5).shell)}`;

function floorHTML(e: Env, n: number, at: number | null): string {
  const c = e.r.tower.climb;
  const done = c?.floors.find((f) => f.n === n);
  const m = monster(n, 224);
  const boss = T.isBoss(n);
  const zone = Math.floor((n - 1) / 5);
  const here = at === n;
  const fight = here && !c!.over;
  const up = c?.floors[n - 2];
  const hp = up ? T.rested(c!.team, up) : null;
  const crew = here ? ORDER.map((i) => ((done ? done.hp[i] : hp ? hp[i] : 1) > 0 ? `<span class="fl-h p${i}">${e.art(G.keyOf(c!.team[i] as G.Hero))}</span>` : '')).join('') : '';
  const watch = done && c!.show ? `<button data-a="twWatch" data-i="${n}" aria-label="${esc(L(`ดูไฟต์ชั้น ${n}`, `Watch the fight on floor ${n}`))}">${L('ดูไฟต์', 'Watch')}</button>` : '';
  const right = done ? `<b class="${done.ok ? 'ok' : 'no'}">${done.ok ? L('ผ่าน', 'Cleared') : L('ทีมล้ม', 'Team fell')}</b>`
    : fight ? `<b id="tw-left">${leftText(leftNow(e.r, e.gotAt))}</b>`
    : n > e.r.tower.top ? `<small>${L('ครั้งแรกได้', 'First time')}</small>${lootHTML(T.firstLoot(n))}`
    : `<b class="ok">${L('เคยผ่าน', 'Beaten')}</b>`;
  return `<li class="fl${done ? (done.ok ? ' won' : ' lost') : ''}${fight ? ' now' : here ? ' here' : ''} ${wall(n)}" id="fl-${n}"><div class="fl-room rm-${zoneOf(n)}${boss ? ' boss' : ''}">
    ${m.src ? `<img class="fl-m" src="${m.src}" alt="">` : ''}${crew}
    <div class="fl-top"><b class="fl-n">${n}</b><span><b>${esc(m.name)}</b><span class="fl-w"><small>${L('แพ้', 'Weak to')}</small>${lines(m.def.weak)}</span></span><div class="fl-r">${right}</div></div>
    ${watch}${e.r.tower.best?.floor === n && !done ? `<span class="fl-best">${L('สถิติของคุณ', 'Your best')}</span>` : ''}
    </div>${(n - 1) % 5 === 0 ? `<em class="fl-z"><b>${esc(L(ZONES[zone].name.th, ZONES[zone].name.en))}</b></em>` : ''}
  </li>`;
}
/** the sky behind the tower: stars, the moon and two depths of clouds, all adrift. Its colours and heights follow the scroll (moveSky). */
const SKY = `<div class="tw-sky" aria-hidden="true"><i class="sk-glow"></i><i class="sk-st"></i><i class="sk-st b"></i><i class="sk-shot"></i><i class="sk-shot b"></i><div class="sk-far"><i class="sk-moon"></i>${Array.from({ length: 7 }, (_, i) => `<i class="cl" style="top:${6 + i * 14}%;--w:${190 + ((i * 67) % 130)}px;--d:${120 + ((i * 41) % 60)}s;--at:-${(i * 53) % 120}s"></i>`).join('')}</div><div class="sk-near">${Array.from({ length: 8 }, (_, i) => `<i class="cl" style="top:${3 + i * 13}%;--w:${330 + ((i * 97) % 210)}px;--d:${66 + ((i * 29) % 40)}s;--at:-${(i * 37) % 66}s"></i>`).join('')}</div></div>`;

/** the whole tower, small: where the team is, what is cleared; a tap goes to that floor */
const mapHTML = (e: Env, at: number | null) => `<nav class="twr-map" aria-label="${esc(L('ทั้งหอคอย', 'The whole tower'))}"><i class="tw-roof" aria-hidden="true"></i>${T.TOWER_FLOORS_NOW.map(({ n }) => {
  const c = e.r.tower.climb;
  const lit = c ? c.floors.some((f) => f.n === n && f.ok) : n <= e.r.tower.top;
  return `<button class="tw-w${lit ? ' lit' : ''}${T.isBoss(n) ? ' boss' : ''}${at === n ? ' at' : ''} ${wall(n)}" data-a="twFloor" data-i="${n}" aria-label="${esc(L(`ไปชั้น ${n}`, `Go to floor ${n}`))}"><b>${n}</b></button>`;
}).reverse().join('')}</nav>`;

/**
 * The team as it stands in the fight, left to right: back, middle, front, then the monster of floor `n`. `cell` = what is
 * under each hero. Choosing: every place is a button, and heroes can be dragged onto it.
 */
function lineupHTML(n: number, cell: (i: number) => { cls: string; art: string; foot: string; key?: string | null; button: boolean }): string {
  const m = monster(n, 224);
  const tag = [L('โดนตีก่อน', 'Hit first'), '', L('ปลอดภัยสุด', 'Safest')];
  return `<div class="twr-form rm-${zoneOf(n)}${T.isBoss(n) ? ' boss' : ''}">${ORDER.map((i) => {
    const x = cell(i);
    const body = `<span class="lu-p">${PLACE()[i]}${tag[i] ? `<small>${tag[i]}</small>` : ''}</span><span class="lu-a">${x.art}</span>${x.foot}`;
    return x.button ? `<button class="lu ${x.cls}" data-a="twSlot" data-i="${i}" data-place="${i}" aria-pressed="${slot === i}"${x.key ? ` draggable="true" data-drag="${x.key}"` : ''}>${body}</button>` : `<div class="lu ${x.cls}">${body}</div>`;
  }).join('')}<div class="lu foe"><span class="lu-p">${L(`ชั้น ${n}`, `Floor ${n}`)}</span><span class="lu-a">${m.src ? `<img src="${m.src}" alt="">` : ''}</span><b>${esc(m.name)}</b></div></div>`;
}
const crewHTML = (e: Env, c: Now, n: number) => {
  const last = c.floors[c.floors.length - 1];
  const hp = last && (c.over ? last.hp : T.rested(c.team, last));
  return lineupHTML(n, (i) => {
    const h = c.team[i];
    const p = hp ? Math.round((100 * hp[i]) / last.max[i]) : 100;
    return { cls: p ? '' : 'down', art: e.art(G.keyOf(h as G.Hero)), button: false, foot: `<b>${esc(e.nm(h))}</b><span class="bar hp" role="img" aria-label="HP ${p}%"><i style="width:${p}%"></i></span><small>${p ? `${p}%` : L('ล้ม', 'Down')}</small>` };
  });
};
const slotsHTML = (e: Env, n: number) => lineupHTML(n, (i) => {
  const k = mine(e)[i];
  const h = k ? e.heroes.find((x) => G.keyOf(x) === k) : undefined;
  return { cls: `${slot === i ? 'on' : ''}${h ? '' : ' none'}`, key: k, button: true, art: h ? e.art(k!) : '<i>+</i>', foot: h ? `<b>${esc(e.nm(h))}</b><small>${L('พลัง', 'Power')} ${G.powerOf(h)}</small>` : `<b>${L('ว่าง', 'Empty')}</b>` };
});

export function towerPage(e: Env, title: string): P.Page {
  const t = e.r.tower;
  const c = t.climb;
  const at = c ? (c.over ? c.floors[c.floors.length - 1].n : c.floors.length + 1) : null;
  const bossN = Math.min(T.FLOORS, Math.ceil((t.top + 1) / 5) * 5);
  const boss = monster(bossN);
  const won = c ? c.floors.filter((f) => f.ok).length : 0;
  const names = boss.def.weak.map((l) => LINE_NAME[l]);
  const full = !c && !!ready(e);
  paintTower(at ?? Math.min(T.FLOORS, t.top + 1));
  bindDrag(e);
  return {
    title: `${title}${t.best ? ` <small>${L(`สถิติ ชั้น ${t.best.floor}`, `Best: floor ${t.best.floor}`)}</small>` : ''}`,
    cls: c ? 'climbing' : '',
    hint: c ? (c.over ? (won >= T.FLOORS ? L('ถึงยอดหอแล้ว! เก่งมาก!', 'They reached the top! Amazing!') : won ? L(`ถึงชั้น ${won}! รับทีมกลับบ้านกัน`, `Floor ${won}! Let us bring them home.`) : L('ชั้นแรกยากไปหน่อย ฝึกเพิ่มกัน', 'That was hard. Let us train more.'))
      : L('พวกเขาปีนเอง แม้คุณปิดเกม', 'They climb by themselves, even while the game is closed.'))
      : slot !== null ? L('แตะฮีโร่ หรือแตะอีกที่เพื่อสลับ', 'Tap a hero, or another place to swap.')
      : !full ? L('เลือกฮีโร่ 3 ตัว ตัวขวาสุดโดนตีก่อน', 'Choose 3 heroes. The one next to the monster is hit first.')
      : t.top >= T.FLOORS ? L('พิชิตแล้ว! คราวนี้ลองให้เร็วขึ้น', 'You beat it all! Now try to be faster.')
      : L(`บอสชั้น ${bossN} แพ้${names.join(' และ ')}`, `The boss on floor ${bossN} is weak to ${names.join(' and ')}.`),
    stage: `${SKY}${mapHTML(e, at)}<div class="tw-scr" id="tw-scr" data-at="${at ?? Math.min(T.FLOORS, t.top + 1)}" tabindex="0" aria-label="${esc(L('ชั้นของหอคอย', 'Floors of the Tower'))}"><div class="twr"><div class="tw-roof" aria-hidden="true"></div><ol reversed>${T.TOWER_FLOORS_NOW.map((f) => floorHTML(e, f.n, at)).reverse().join('')}</ol><div class="tw-foot" aria-hidden="true"></div></div></div>`,
    tray: c ? undefined : {
      t: L('ฮีโร่มีดาว', 'Trained heroes'),
      cards: trained(e).sort((a, b) => G.powerOf(b) - G.powerOf(a)).map((h) => { const k = G.keyOf(h); const on = mine(e).includes(k); return e.card(h, `data-a="twHero" data-i="${k}" draggable="true" data-drag="${k}" aria-pressed="${on}"`, `<small class="hc-s pw">${L('พลัง', 'Power')} ${G.powerOf(h)}</small>`, on); }),
      none: L('ยังไม่มีฮีโร่มีดาว', 'No trained heroes yet'),
    },
    side: c ? `${crewHTML(e, c, at!)}<div class="twr-got"><h3>${L('ของที่ได้แล้ว', 'Found so far')}</h3>${won ? lootHTML(c.loot) : `<small>${L('ผ่านชั้นแรกก่อน', 'Clear a floor first')}</small>`}</div>
        ${c.over ? '' : `<small class="nx">${L('ล้มแล้วไม่หาย กลับบ้านได้ทุกตัว', 'A hero who falls here still comes home.')}</small>`}
        <button class="${c.over ? 'primary big' : ''}" data-a="twHome">${c.over ? L('รับกลับบ้าน', 'Bring them home') : sure ? L('หยุดปีนตรงนี้เลย?', 'Stop the climb here?') : L('กลับบ้านตอนนี้', 'Come home now')}</button>`
      : `${slotsHTML(e, bossN)}<div class="tw-go"><button data-a="goto" data-i="board">${L('กระดานผู้นำ', 'Leaderboard')}</button>
        <button class="primary big" data-a="twGo" ${full ? '' : 'disabled'}>${L('เริ่มปีน', 'Start the climb')}</button></div>`,
  };
}
/** the team is home: what they bring */
export function homeShow(e: Env, team: Now['team'], got: { floor: number; loot: T.Loot; record: boolean; missed: number }): P.Show {
  return {
    id: `home-${e.r.tower.runs}`, art: `<span class="sh-team">${team.map((h) => e.art(G.keyOf(h as G.Hero))).join('')}</span>`,
    t: got.floor ? L(`ผ่านชั้น ${got.floor}!`, `Floor ${got.floor} cleared!`) : L('กลับบ้านปลอดภัย', 'Home safe'),
    card: got.floor ? `${got.record ? `<b>${L('สถิติใหม่!', 'New record!')}</b>` : ''}${lootHTML(got.loot)}` : undefined,
    note: got.missed ? L('ช่องไข่เต็ม ไข่บางใบเก็บไม่ได้', 'Your egg bag was full, so an egg was left behind.') : got.floor ? undefined : L('ฝึกเพิ่มแล้วลองใหม่', 'Train more, then try again.'),
    btn: L('เยี่ยม!', 'Great!'),
  };
}

/** Once the page is drawn: a page just opened, and a team that moved up, bring their floor into view. */
let seenAt = '';
/** the floor just watched: the page opens there again */
let backTo = '';
export function afterTower(panel: HTMLElement, still: boolean) {
  const s = panel.querySelector<HTMLElement>(':scope > .gp #tw-scr');
  if (!s) { seenAt = ''; return; }
  layout(s);
  const at = s.dataset.at!;
  if (at !== seenAt) {
    const first = !seenAt;
    seenAt = at;
    if (!first) jump(at, still);
    else if (backTo) jump(backTo, true);
    else {
      // the camera comes up from a floor below
      jump(at, true);
      if (!still) {
        s.scrollTop += 360;
        requestAnimationFrame(() => jump(at, false));
      }
    }
    backTo = '';
  }
  moveSky(s);
}
/** The tower fills the page behind the panels; its paddings keep it, and every floor, inside the free part (the stage's cell). */
function layout(s: HTMLElement) {
  const cell = s.parentElement!.getBoundingClientRect();
  const all = s.getBoundingClientRect();
  s.style.paddingLeft = `${cell.left - all.left}px`;
  s.style.paddingRight = `${all.right - cell.right}px`;
  s.style.setProperty('--pt', `${cell.top - all.top}px`);
  s.style.setProperty('--pb', `${all.bottom - cell.bottom}px`);
}
/** floor `n` into the middle of the free part */
export function jump(n: string, still: boolean) {
  const s = document.querySelector<HTMLElement>('#tw-scr');
  const li = s?.querySelector<HTMLElement>(`#fl-${n}`);
  if (!s || !li) return;
  const cell = s.parentElement!.getBoundingClientRect();
  const top = s.scrollTop + li.getBoundingClientRect().top - cell.top - (cell.height - li.offsetHeight) / 2;
  s.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
}
/** the sky at this height: its colours blend floor by floor (towerTone.ts), what is far moves less than what is near */
function moveSky(s: HTMLElement) {
  const sky = s.parentElement!.querySelector<HTMLElement>('.tw-sky');
  const top = s.querySelector('#fl-20');
  const low = s.querySelector('#fl-1');
  if (!sky || !top || !low) return;
  const a = top.getBoundingClientRect().top;
  const h = (low.getBoundingClientRect().bottom - a) / T.FLOORS;
  const box = s.getBoundingClientRect();
  const floorAt = (y: number) => T.FLOORS + 0.5 - (y - a) / h;
  const up = floorTone(floorAt(box.top));
  const down = floorTone(floorAt(box.bottom));
  const mid = floorTone(floorAt((box.top + box.bottom) / 2));
  const set = (k: string, v: string) => sky.style.setProperty(k, v);
  set('--s1', hex(up.sky));
  set('--s2', hex(down.sky));
  set('--cl', hex(mid.cloud));
  set('--st', hex(mid.star));
  set('--gl', String(Math.max(0, Math.min(1, 1 - (floorAt(box.bottom) - 0.5) / 5))));
  const p = s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight);
  set('--p', p.toFixed(4));
}
/** into the room before its fight is shown */
export async function zoomTo(n: string, still: boolean) {
  backTo = n;
  const s = document.querySelector<HTMLElement>('#tw-scr');
  const li = s?.querySelector<HTMLElement>(`#fl-${n}`);
  if (!s || !li || still) return;
  const r = li.getBoundingClientRect();
  const b = s.getBoundingClientRect();
  s.style.transformOrigin = `${r.left + r.width / 2 - b.left}px ${r.top + r.height / 2 - b.top}px`;
  for (const el of s.closest('.gp')!.querySelectorAll('.gp-side, .gp-tray, .gp-hint, .twr-map')) el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
  await s.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(1.5)', opacity: 1, offset: 0.7 }, { transform: 'scale(1.7)', opacity: 0 }], { duration: 480, easing: 'cubic-bezier(0.5, 0, 0.3, 1)', fill: 'forwards' }).finished.catch(() => {});
}
/** a mouse can drag heroes onto a place; everywhere a tap on two places swaps them */
let env: Env | null = null;
let bound = false;
let redraw = () => {};
export const onDrop = (f: () => void) => (redraw = f);
function bindDrag(e: Env) {
  env = e;
  if (bound) return;
  bound = true;
  let key = '';
  const place = (ev: Event) => (key ? ((ev.target as Element | null)?.closest?.<HTMLElement>('.twr-form [data-place]') ?? null) : null);
  const mark = (el: Element | null) => { for (const x of document.querySelectorAll('.lu.over')) if (x !== el) x.classList.remove('over'); el?.classList.add('over'); };
  document.addEventListener('dragstart', (ev) => {
    key = (ev.target as Element | null)?.closest?.<HTMLElement>('.gp-tower [data-drag]')?.dataset.drag ?? '';
    if (key) ev.dataTransfer?.setData('text/plain', key);
  });
  document.addEventListener('dragover', (ev) => { const el = place(ev); if (key) mark(el); if (el) ev.preventDefault(); });
  document.addEventListener('drop', (ev) => {
    const el = place(ev);
    if (!el || !env) return;
    ev.preventDefault();
    dropHero(env, key, Number(el.dataset.place));
    redraw();
  });
  let asked = 0;
  const follow = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      const s = document.querySelector<HTMLElement>('#tw-scr');
      if (s) moveSky(s);
    });
  };
  document.addEventListener('scroll', (ev) => { if ((ev.target as Element).id === 'tw-scr') follow(); }, { capture: true, passive: true });
  addEventListener('resize', () => { const s = document.querySelector<HTMLElement>('#tw-scr'); if (s) { layout(s); follow(); } });
  // the wheel turns the tower wherever the mouse is, except over something that scrolls by itself
  document.addEventListener('wheel', (ev) => {
    const el = ev.target as Element;
    const s = el.closest?.('.gp-tower') && !el.closest('#tw-scr') ? document.querySelector<HTMLElement>('#tw-scr') : null;
    const side = el.closest?.('.gp-side');
    if (s && !(side && side.scrollHeight > side.clientHeight + 1)) s.scrollTop += ev.deltaY;
  }, { passive: true });
  document.addEventListener('dragend', () => { key = ''; mark(null); });
}

// ---------- a fight of this climb, for the scene ----------
export function showOf(r: RosterView): ClimbShow & { keys: string[] } {
  const c = r.tower.climb!;
  const floors = c.floors.map((f, i) => {
    const fight = T.floorFight(c.team, f.n, f.s, c.floors[i - 1]);
    const out = towerFight(fight, { events: false });
    return { n: f.n, mods: [], monster: fight.monster, kind: T.TOWER_FLOORS_NOW[f.n - 1].kind, cleared: f.ok, end: out.end, ticks: f.t, hp: [i ? T.rested(c.team, c.floors[i - 1]) : f.max, f.hp] as [number[], number[]], maxHp: f.max, foe: out.foeHp, foeMax: out.foeMax, tokens: [], fight };
  });
  const loot = c.floors.filter((f) => f.ok).map((f): FloorLoot => {
    const l = T.lootOf([f], 1, r.tower.top);
    return { n: f.n, ore: l.ore ?? 0, stardust: l.stardust ?? 0, eggs: l.eggs ?? [], missed: 0, gear: 0, shards: 0, moonstone: 0, first: f.n > r.tower.top };
  });
  const last = c.floors[c.floors.length - 1];
  const climb = {
    day: 9, counted: true, seed: 0, floorsFull: [],
    climb: { reached: c.floors.filter((f) => f.ok).length, floors, used: { ration: 0, spareHeart: 0 }, hp: last.hp },
    team: { heroes: floors[0].fight.heroes.map((h) => ({ build: h.build })) as unknown as TowerClimbView['team']['heroes'], supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 } },
    rewards: { ore: 0, moonstone: 0, firstClear: [], floors: loot },
  } as Partial<TowerClimbView> as TowerClimbView;
  return { climb, info: T.TOWER_FLOORS_NOW.map((f) => ({ ...f, mods: [] })), keys: c.team.map((h) => G.keyOf(h as G.Hero)) };
}

// ---------- the Leaderboard: the best team of every player ----------
let board: HeroBoardView | null = null;
let boardBad = false;
let boardAt = 0;
export function loadBoard(then: () => void) {
  if (Date.now() - boardAt < 5000) return;
  boardAt = Date.now();
  void api.heroBoard(M.playerId()).then((b) => { board = b; boardBad = false; }, () => { boardBad = true; }).finally(then);
}
export const staleBoard = () => (boardAt = 0);
function rowHTML(e: Env, x: HeroBoardView['rows'][number]): string {
  const b = x.best;
  return `<li class="lb${x.me ? ' me' : ''}${x.rank < 4 ? ` r${x.rank}` : ''}"><b class="lb-n">${x.rank}</b><span class="lb-t">${b.team.map((h) => `<span>${e.art(h.t, h.w ?? {})}${P.starRow(h.st)}</span>`).join('')}</span>
    <span class="lb-p"><b>${esc(x.name)}${x.me ? ` <small>${L('คุณ', 'You')}</small>` : ''}</b><small>${esc(b.team.map((h) => e.nm(h)).join(' · '))}</small></span>
    <span class="lb-f"><b>${L(`ชั้น ${b.floor}`, `Floor ${b.floor}`)}</b><span>${clock(b.t)}</span><span>${icon('heart', 18)} ${b.alive}/${T.TEAM}</span></span></li>`;
}
export function boardPage(e: Env, title: string): P.Page {
  const rows = board?.rows ?? [];
  return {
    title, cls: 'wide',
    hint: L('ชั้นสูงสุดก่อน แล้วดูเวลา แล้วดูฮีโร่ที่ยังยืน', 'Highest floor first, then time, then heroes still standing.'),
    stage: !board ? `<p class="lb-0">${boardBad ? `${L('โหลดไม่ได้', 'Could not load it')} <button data-a="twBoard">${L('ลองใหม่', 'Retry')}</button>` : L('กำลังโหลด', 'Loading')}</p>`
      : !rows.length ? `<p class="lb-0">${L('ยังไม่มีทีมไหนปีน เป็นทีมแรกเลย!', 'No team has climbed yet. Be the first!')}</p>`
      : `<ol class="lbs">${rows.map((x) => rowHTML(e, x)).join('')}${board.mine && !rows.some((x) => x.me) ? rowHTML(e, board.mine) : ''}</ol>`,
  };
}
