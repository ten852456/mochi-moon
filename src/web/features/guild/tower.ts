// The Tower of the Guild's town: one tall tower of 20 floors to scroll. Start is a button inside the room of floor 1, and the
// fight that is on shows live inside its own room (the game canvas stands in the page, layout.ts data-stage="room"). While a
// team is chosen the tower stands at the right and at the left is a stage with three spots, back to front, on the
// grass beside floor 1: it scrolls with the tower. A spot opens the Hero Hall to pick who stands there (guild.ts hallPage).
// Start: they walk off the stage into the tower while the camera goes to it (walkIn): during the climb the tower is in the middle
// and bigger. The room they are in shows the floor, the wait and the rewards; after a won fight they rest there and walk back out
// through the door to the next floor (goOut). There is nothing to press until the
// climb is over. Upright phones: the tower above, the stage below. Also the Leaderboard of the best teams. Rules: src/shared/heroTower.ts; the server runs the climb and tells
// the floors that are over and the fight that is on. The buttons are in guild.ts.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import * as T from '../../../shared/heroTower';
import type { FloorLoot } from '../../../shared/towerLoot';
import { TPS } from '../../../sim/combat';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { LINE_NAME } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import { towerFight } from '../../../sim/towerFight';
import { api, type HeroBoardView, type RosterView, type TowerClimbView } from '../../app/api';
import { LINE_COLORS, lineIcon } from '../../art/assets';
import { once } from '../../ui/morph';
import { icon } from '../../ui/icons';
import { esc } from '../../ui/html';
import { music } from '../../art/audio';
import { placeStage } from '../../app/layout';
import { reducedMotion } from '../../ui/calm';
import * as M from '../records/meta';
import { ZONES } from '../story/storyData';
import { bossPortrait } from '../tower/bossPortrait';
import { mobPortrait } from '../tower/mobArt';
import { mobLook } from '../tower/mobLooks';
import { TOWER_ZONES, towerPicture, zoneOf } from '../tower/towerArt';
import { floorTone } from '../tower/towerTone';
import type { ClimbShow, TowerScene } from '../tower/towerScene';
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
  /** a hero to choose: one who is busy is dimmed, closed, and says with what */
  card: (h: G.Hero, attr: string, foot?: string, on?: boolean) => string;
  free: (h: G.Hero) => boolean;
  /** the Tower scene, built when it is first needed */
  scene: () => Promise<TowerScene>;
  redraw: () => void;
}
type Now = NonNullable<RosterView['tower']['climb']>;

// ---------- the team being chosen: front, middle, back ----------
const PLACE = () => [L('หน้า', 'Front'), L('กลาง', 'Middle'), L('หลัง', 'Back')];
/** as they stand in the fight, left to right: back, middle, front, then the monster */
const ORDER = [2, 1, 0];
const KEY = () => `mochi.twr.${M.playerId()}`;
let team: (string | null)[] | null = null;
/** the spot a hero is being picked for */
let slot: number | null = null;
const save = () => { try { localStorage.setItem(KEY(), JSON.stringify(team)); } catch { /* storage off */ } };
const able = (e: Env) => e.heroes.filter((h) => h.st > 0 && e.free(h));
/** the last team, without heroes who are gone or busy with something else; the first time nobody */
function mine(e: Env): (string | null)[] {
  if (!team) {
    try { team = JSON.parse(localStorage.getItem(KEY()) ?? 'null'); } catch { team = null; }
    if (!Array.isArray(team) || team.length !== T.TEAM) team = Array.from({ length: T.TEAM }, () => null);
  }
  // while they climb they are busy too: the team is kept for the next time
  if (e.r.tower.climb) return team;
  const have = new Set(able(e).map(G.keyOf));
  team = team.map((k) => (k && have.has(k) ? k : null));
  return team;
}
/** the spot being filled: its name, who stands there and who is on the stage; null = the page shows the stage */
export const placing = (e: Env) => (slot === null || e.r.tower.climb ? null : { place: PLACE()[slot], now: mine(e)[slot], team: mine(e) });
/** a tap on a spot; returns the hero the Hall opens with: who stands there, else the strongest who is not on the stage */
export function openSlot(e: Env, i: number): string | null {
  slot = i;
  const t = mine(e);
  const best = able(e).filter((h) => !t.includes(G.keyOf(h))).sort((a, b) => G.powerOf(b) - G.powerOf(a))[0];
  return t[i] ?? (best ? G.keyOf(best) : null);
}
export const closeSlot = () => { const was = slot !== null; slot = null; return was; };
/** the hero takes the spot (two on the stage change places), or leaves it when they stand there already */
export function putHero(e: Env, key: string) {
  if (slot === null) return;
  const t = mine(e);
  if (t[slot] === key) {
    t[slot] = null;
    slot = null;
    save();
  } else dropHero(e, key, slot);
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
export const leave = () => { slot = null; };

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
export const leftText = (ms: number) => (ms > 0 ? L(`ชั้นต่อไป ${clock((ms / 1000) * TPS)}`, `Next floor ${clock((ms / 1000) * TPS)}`) : L('กำลังขึ้นชั้นต่อไป', 'Going up'));

// ---------- the fight on screen ----------
/** what the scene plays now: the fight that is on */
let play: { key: string; n: number } | null = null;
/** the live fight that was shown to its end (the server may need a moment to say so) */
let ended = '';
const liveKey = (r: RosterView) => `${r.tower.runs}:${r.tower.climb!.at}:${r.tower.climb!.now!.n}`;
/** the room where the team rests after a won fight, until they are out of its door (the player sees them go before the next fight shows) */
let room: { run: string; n: number; out: '' | 'walk' | 'gone' } | null = null;
const runKey = (r: RosterView) => `${r.tower.runs}:${r.tower.climb?.at}`;
/** the next fight is on already, but they have not left the last room yet */
const lingers = (r: RosterView) => !!room && room.out !== 'gone' && room.run === runKey(r) && r.tower.climb?.now?.n === room.n + 1;
/** the fight the page should show */
function wanted(r: RosterView): typeof play {
  const c = r.tower.climb;
  if (!c?.show) return null;
  // the fight on screen may end a little after its clock (cut-scenes, slow motion): it is seen to its end
  if (play?.key.startsWith(`${runKey(r)}:`) && (!c.now || c.now.n <= play.n + 1)) return play;
  if (lingers(r)) return null;
  return c.now ? { key: liveKey(r), n: c.now.n } : null;
}
/** the page holds the scene: ui.ts shows the Tower scene and lets it play. Also while they rest: the town map waking up behind the page for that moment cost seconds on a slow phone. */
export const stageOn = (r: RosterView | null) => !!r?.tower.climb?.show;
/** the climb as far as the player has seen it: nothing about a fight that is still on screen */
function seen(r: RosterView): Now | null {
  const c = r.tower.climb;
  const p = c && wanted(r);
  if (c && lingers(r)) return { ...c, now: null, rest: true };
  if (!c || !p || ended === p.key) return c;
  const floors = c.floors.filter((f) => f.n < p.n);
  return { ...c, floors, over: false, rest: false, loot: T.lootOf(floors, floors.length, r.tower.top) };
}
/** Once the page is drawn: the scene plays what the page shows. */
async function follow(e: Env) {
  const want = wanted(e.r);
  if (!want || play?.key === want.key || ended === want.key) {
    if (!want) play = null;
    return;
  }
  play = want;
  const c = e.r.tower.climb!;
  const scene = await e.scene();
  if (play !== want) return;
  scene.teamPanel = false;
  scene.speed = c.now!.speed;
  const gone = c.now!.gone + Date.now() - e.gotAt - T.WALK_MS;
  const from = gone > 0 ? (gone / 1000) * TPS * scene.speed : undefined;
  const what = showOf(e.r, want.n);
  const done = await scene.stand(what, want.n, from);
  if (!done || play !== want) return;
  if (what.climb.climb.floors[want.n - 1]?.cleared) room = { run: want.key.slice(0, want.key.lastIndexOf(':')), n: want.n, out: '' };
  ended = want.key;
  play = null;
  e.redraw();
}

/** the walk to the door, ms: it ends as the rest does */
const OUT_MS = 1700;
let outAt: ReturnType<typeof setTimeout> | undefined;
/** Once the page is drawn: a team that rests leaves in time for the next floor. */
function leaveInTime(e: Env, still: boolean) {
  clearTimeout(outAt);
  const c = e.r.tower.climb;
  if (!c || c.over || play) return;
  const n = c.floors[c.floors.length - 1]?.n;
  if (c.rest && (room?.run !== runKey(e.r) || room.n !== n)) room = { run: runKey(e.r), n, out: '' };
  if (!room || room.out || (!c.rest && !lingers(e.r))) return;
  outAt = setTimeout(() => void goOut(e, still), c.rest ? Math.max(0, leftNow(e.r, e.gotAt) - OUT_MS) : 0);
}
/** They turn round and walk out of the door, the nearest one first. */
async function goOut(e: Env, still: boolean) {
  const at = room;
  if (!at || at.out) return;
  at.out = 'walk';
  const box = document.querySelector<HTMLElement>(`#panel #fl-${at.n} .fl-room`);
  if (box && !still) {
    const r = box.getBoundingClientRect();
    const all = [...box.querySelectorAll<HTMLElement>('.fl-h')].reverse().map((el, k) => {
      const b = el.getBoundingClientRect();
      const x = r.left + r.width * DOOR.x - b.left - b.width / 2;
      const y = r.top + r.height * DOOR.y - b.bottom;
      const steps = Math.max(2, Math.round((-x / r.width) * 16));
      const frames = Array.from({ length: 25 }, (_, i) => {
        const p = i / 24;
        return { transform: `translate(${x * p}px, ${y * p - Math.abs(Math.sin(p * steps * Math.PI)) * b.height * 0.08}px) scaleX(-1)`, opacity: p > 0.8 ? (1 - p) / 0.2 : 1 };
      });
      el.querySelector('.bar')?.animate({ opacity: 0 }, { duration: 150, fill: 'both' });
      return el.animate(frames, { duration: 250 + (-x / r.width) * 2600, delay: k * 170, fill: 'both', easing: 'linear' }).finished;
    });
    // a hidden tab does not play animations: never wait for longer than they take
    await Promise.race([Promise.allSettled(all), new Promise((ok) => setTimeout(ok, OUT_MS + 300))]);
  }
  at.out = 'gone';
  e.redraw();
}

// ---------- the tower: the Tower scene's own paintings, once, as a style sheet ----------
let painted = false;
/** `n` = the floor in view: its zone is painted first, before it the `grass` when the team is still chosen there. Called on the town map too, so the page opens with its pictures. */
export function paintTower(n: number, grass: boolean) {
  if (painted) return;
  painted = true;
  const css = document.head.appendChild(document.createElement('style'));
  const zone = (i: number): [string, () => HTMLCanvasElement][] => [
    [`.rm-${TOWER_ZONES[i]}`, () => towerPicture({ room: TOWER_ZONES[i], boss: false })],
    [`.rm-${TOWER_ZONES[i]}.boss`, () => towerPicture({ room: TOWER_ZONES[i], boss: true })],
  ];
  const first = Math.floor((n - 1) / 5);
  const shell = (v: number): [string, () => HTMLCanvasElement] => [`.sh-${v}`, () => towerPicture({ shell: v })];
  const foot: [string, () => HTMLCanvasElement] = ['.tw-foot', () => towerPicture('ground')];
  const jobs = [...(grass ? [foot] : []), shell(0), ...zone(first), shell(1), shell(2), ...(grass ? [] : [foot]), ['.tw-roof', () => towerPicture('roof')], ...[0, 1, 2, 3].filter((i) => i !== first).flatMap(zone)] as [string, () => HTMLCanvasElement][];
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

function floorHTML(e: Env, c: Now | null, n: number, at: number | null): string {
  const done = c?.floors.find((f) => f.n === n);
  const m = monster(n, 224);
  const boss = T.isBoss(n);
  const zone = Math.floor((n - 1) / 5);
  const here = at === n;
  const on = wanted(e.r)?.n === n;
  const crew = c && here && !on && !(room?.out === 'gone' && room.n === n && room.run === runKey(e.r)) ? ORDER.map((i) => {
    const hp = done ? (c!.over ? done.hp : T.rested(c!.team, done))[i] : 1;
    const part = done ? Math.round((100 * hp) / done.max[i]) : 100;
    return hp > 0 ? `<span class="fl-h p${i}"><span class="bar hp" role="img" aria-label="HP ${part}%"><i style="width:${part}%"></i></span>${e.art(G.keyOf(c!.team[i] as G.Hero))}</span>` : '';
  }).join('') : '';
  // the room they are in: the wait and all they carry so far
  const state = !c || !here || on ? '' : c.over ? `<b class="fl-s">${c.floors.length >= T.FLOORS && done?.ok ? L('ถึงยอดแล้ว!', 'They reached the top!') : L('ปีนจบแล้ว', 'The climb is over')}</b>`
    : lingers(e.r) ? `<b class="fl-s">${leftText(0)}</b>` : c.rest ? `<b class="fl-s" id="tw-left">${leftText(leftNow(e.r, e.gotAt))}</b>` : '';
  const right = c && here ? poolHTML(c.loot) : done ? `<b class="${done.ok ? 'ok' : 'no'}">${done.ok ? L('ผ่าน', 'Cleared') : L('ทีมล้ม', 'Team fell')}</b>`
    : n > e.r.tower.top ? `<small>${L('ครั้งแรกได้', 'First time')}</small>${lootHTML(T.firstLoot(n))}`
    : `<b class="ok">${L('เคยผ่าน', 'Beaten')}</b>`;
  const plate = `${m.src ? `<img class="fl-m" src="${m.src}" alt="">` : ''}${crew}
    <div class="fl-top"><b class="fl-n">${n}</b><span><b>${esc(m.name)}</b>${state || `<span class="fl-w"><small>${L('แพ้', 'Weak to')}</small>${lines(m.def.weak)}</span>`}</span><div class="fl-r">${right}</div></div>
    ${e.r.tower.best?.floor === n && !done ? `<span class="fl-best">${L('สถิติของคุณ', 'Your best')}</span>` : ''}`;
  const go = !c && n === 1 && walking ? '' : !c && n === 1 ? `<button class="fl-go" data-a="twGo" ${ready(e) ? '' : 'disabled'}>${ready(e) ? L('เริ่มปีน', 'Start the climb') : L('เลือกฮีโร่ 3 ตัวก่อน', 'Choose 3 heroes first')}</button>`
    : c?.over && here ? `<button class="fl-go" data-a="twHome">${L('รับกลับบ้าน', 'Bring them home')}</button>` : '';
  const stage = `<div class="stage-slot" data-stage="room" aria-hidden="true"></div><div class="fl-top live"><b class="fl-n">${n}</b><div class="fl-r">${right}</div></div>`;
  return `<li class="fl${done ? (done.ok ? ' won' : ' lost') : ''}${here && c ? ' here' : ''}${on ? ' on' : ''} ${wall(n)}" id="fl-${n}"><div class="fl-room rm-${zoneOf(n)}${boss ? ' boss' : ''}">${on ? stage : plate + go}</div>${(n - 1) % 5 === 0 ? `<em class="fl-z"><b>${esc(L(ZONES[zone].name.th, ZONES[zone].name.en))}</b></em>` : ''}
  </li>`;
}
/** the sky behind the tower: stars, the moon and two depths of clouds, all adrift. Its colours and heights follow the scroll (moveSky). */
const SKY = `<div class="tw-sky" aria-hidden="true"><i class="sk-glow"></i><i class="sk-st"></i><i class="sk-st b"></i><i class="sk-shot"></i><i class="sk-shot b"></i><div class="sk-far"><i class="sk-moon"></i>${Array.from({ length: 7 }, (_, i) => `<i class="cl" style="top:${6 + i * 14}%;--w:${190 + ((i * 67) % 130)}px;--d:${120 + ((i * 41) % 60)}s;--at:-${(i * 53) % 120}s"></i>`).join('')}</div><div class="sk-near">${Array.from({ length: 8 }, (_, i) => `<i class="cl" style="top:${3 + i * 13}%;--w:${330 + ((i * 97) % 210)}px;--d:${66 + ((i * 29) % 40)}s;--at:-${(i * 37) % 66}s"></i>`).join('')}</div></div>`;

// ---------- the left half: the party ----------
const colorOf = (t: string) => LINE_COLORS[HEROES_BY_ID[t]?.line ?? 'none'];
/** the stage: back, middle, front; the front stands next to the tower */
function stageHTML(e: Env, c: Now | null): string {
  const t = mine(e);
  // they are in the tower: bare boards
  const spots = c ? '' : `<div class="stg-3" role="group" aria-label="${esc(L('ทีม', 'Your team'))}">${ORDER.map((i) => {
    const h = t[i] ? e.heroes.find((x) => G.keyOf(x) === t[i]) : undefined;
    const key = h ? G.keyOf(h) : '';
    const what = h ? `${PLACE()[i]}: ${e.nm(h)}` : L(`เลือกฮีโร่${PLACE()[i]}`, `Pick a hero for the ${PLACE()[i].toLowerCase()}`);
    return `<button class="sp" id="sp-${i}" data-a="twSlot" data-i="${i}" data-place="${i}" aria-label="${esc(what)}" ${walking ? 'disabled' : h ? `draggable="true" data-drag="${key}"` : ''}${h ? ` style="--c:${colorOf(h.t)}"` : ''}>
      <span class="sp-a" id="sa-${i}-${key}">${h ? e.art(key) : '<i>+</i>'}</span><span class="sp-t"><b>${PLACE()[i]}</b>${h ? `<small>${esc(e.nm(h))}</small>` : ''}</span></button>`;
  }).join('')}</div>`;
  return `<div class="stg${walking ? ' off' : ''}"><div class="stg-w" aria-hidden="true"></div>${spots}</div>`;
}
/** they are on their way from the stage to the door of floor 1 */
let walking = false;
/** the doorway in the room's painting, in parts of the room: the fight's heroes come out of it too */
const DOOR = { x: 0.229, y: 0.84, h: 0.34 };
/**
 * Start: the camera goes to the tower while they walk. The front hero first, they hop off the stage, walk to the door of floor 1, smaller the further they are, and go in.
 * The climb is asked for when they are inside, so the fight's clock loses nothing. False = they are walking already.
 * Call `walked` once the server has answered.
 */
export async function walkIn(e: Env, still: boolean): Promise<boolean> {
  if (walking) return false;
  const roomNow = () => document.querySelector('#panel #fl-1 .fl-room')?.getBoundingClientRect();
  const far = roomNow();
  walking = true;
  // the page is laid out for the climb at once; the camera starts from the view of before
  e.redraw();
  jump('1', true);
  const s = document.querySelector<HTMLElement>('#panel #tw-scr');
  const twr = s?.querySelector<HTMLElement>('.twr');
  const room = roomNow();
  const grass = s?.querySelector('.tw-foot')?.getBoundingClientRect().top;
  if (still || !s || !twr || !far || !room || grass === undefined) return true;
  const K = zoom;
  const world = twr.getBoundingClientRect();
  const N = 48;
  const all = [...ORDER].reverse().flatMap((w, k) => {
    const el = document.querySelector<HTMLElement>(`#panel #sp-${w} .sp-a`);
    if (!el) return [];
    const r = el.getBoundingClientRect();
    // over the grass to the spot under the door, a big hop up into the room, and in
    const x = room.left + room.width * DOOR.x - r.left - r.width / 2;
    const y1 = grass + room.height * 0.1 - r.bottom;
    const y2 = room.top + room.height * DOOR.y - r.bottom;
    const end = (room.height * DOOR.h) / r.height;
    const frames = Array.from({ length: N + 1 }, (_, n) => {
      const p = n / N;
      const way = Math.min(1, p / 0.75);
      const up = Math.max(0, Math.min(1, (p - 0.75) / 0.17));
      const size = 1 + (end * 1.15 - 1) * way - end * 0.15 * up;
      // eight steps, the first one a high hop off the boards
      const step = way < 1 ? Math.abs(Math.sin(way * 8 * Math.PI)) * (way < 1 / 8 ? 0.3 : 0.08) : Math.sin(up * Math.PI) * 0.4;
      const tilt = way < 1 ? Math.sin(way * 8 * Math.PI) * 5 : 0;
      return { transform: `translate(${(x * way) / K}px, ${(y1 * way + (y2 - y1) * up - step * r.height * size) / K}px) rotate(${tilt}deg) scale(${size})`, opacity: p > 0.92 ? (1 - p) / 0.08 : 1 };
    });
    // nearer heroes walk in front of the ones behind them
    el.parentElement!.style.zIndex = String(3 - k);
    return [el.animate(frames, { duration: 2100, delay: k * 330, fill: 'forwards', easing: 'linear' })];
  });
  // the page keeps its length while the world is small: else the browser would pull the scroll up
  s.style.setProperty('--hold', `${s.scrollHeight}px`);
  const size = far.width / room.width;
  const cam = twr.animate([{ transformOrigin: '0 0', transform: `translate(${far.left - world.left - (room.left - world.left) * size}px, ${far.top - world.top - (room.top - world.top) * size}px) scale(${size})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 2400, easing: 'cubic-bezier(0.45, 0, 0.25, 1)' });
  all.push(cam);
  // a hidden tab does not play animations: never wait for longer than they take
  await Promise.race([Promise.allSettled(all.map((a) => a.finished)), new Promise((ok) => setTimeout(ok, 3100))]);
  stopWalk = () => { all.forEach((a) => a.cancel()); s.style.removeProperty('--hold'); };
  return true;
}
let stopWalk = () => {};
/** the climb is on, or the server said no: then they stand on the stage again */
export function walked(e: Env) {
  walking = false;
  stopWalk();
  stopWalk = () => {};
  e.redraw();
  if (!e.r.tower.climb) jump('1', true);
}
/** what they carry so far: a number jumps when it grows */
function poolHTML(l: T.Loot): string {
  const eggs = l.eggs ?? [];
  const rows = (['stardust', 'wood', 'ore', 'crystal'] as const).filter((k) => l[k]).map((k) => `<li id="po-${k}-${l[k]}">${FU.resIcon(k)}<b>${l[k]}</b></li>`);
  if (eggs.length) rows.push(`<li id="po-egg-${eggs.length}">${eggs.map((k) => eggImg(k, 'twr-egg')).join('')}</li>`);
  return `<ul class="fl-po" aria-label="${esc(L('ของที่ได้ตอนนี้', 'Rewards so far'))}">${rows.join('')}</ul>`;
}
export function towerPage(e: Env, title: string): P.Page {
  const t = e.r.tower;
  const c = seen(e.r);
  const p = wanted(e.r);
  // the fight on screen, else the room they are in
  const at = p?.n ?? c?.floors[c.floors.length - 1]?.n ?? 1;
  paintTower(at, !c);
  bindDrag(e);
  return {
    title: `${title}${t.best ? ` <small>${L(`สถิติ ชั้น ${t.best.floor}`, `Best: floor ${t.best.floor}`)}</small>` : ''}`,
    cls: c || walking ? 'climbing' : 'choosing',
    stage: `${SKY}
      <div class="tw-scr" id="tw-scr" style="${fit}" data-at="${at}" tabindex="0" aria-label="${esc(L('ชั้นของหอคอย', 'Floors of the Tower'))}"><div class="twr"><div class="tw-roof" aria-hidden="true"></div><ol reversed>${T.TOWER_FLOORS_NOW.map((f) => floorHTML(e, c, f.n, at)).reverse().join('')}</ol><div class="tw-foot"></div>${stageHTML(e, c)}</div><i class="tw-hold"></i></div>
      <div class="tw-ms" aria-hidden="true"><i></i><i></i></div>
      <div class="tv-cell"></div>`,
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
let shown = false;
export function afterTower(panel: HTMLElement, still: boolean) {
  const s = panel.querySelector<HTMLElement>(':scope > .gp #tw-scr');
  if (!s) {
    if (shown) {
      // the page is closed: the town has its own music
      if (play) music('town');
      play = null;
      shown = false;
    }
    seenAt = '';
    return;
  }
  shown = true;
  layout(s);
  const at = s.dataset.at!;
  if (at !== seenAt) {
    const first = !seenAt;
    seenAt = at;
    if (!first) jump(at, still);
    else {
      // the camera comes to its place from a floor away
      jump(at, true);
      if (!still) {
        s.scrollTop -= 420;
        requestAnimationFrame(() => jump(at, false));
      }
    }
  }
  moveSky(s);
  placeStage();
  if (!env) return;
  void follow(env);
  leaveInTime(env, still);
}
const cellOf = (s: HTMLElement) => s.parentElement!.querySelector('.tv-cell')!.getBoundingClientRect();
/** how much bigger the tower is than while a team is chosen: the camera of the climb */
let zoom = 1;
/** those sizes, written into the page too: without them a redraw makes the page shorter for a moment and the browser pulls the scroll up */
let fit = '';
/** The sky fills the page and the tower scrolls over it; its paddings keep it, and every floor, inside the free part (.tv-cell). */
function layout(s: HTMLElement) {
  const cell = cellOf(s);
  const all = s.getBoundingClientRect();
  // where the stage's half and the tower's half are while a team is chosen, also during a climb (.tw-ms)
  const [left, right] = [...s.parentElement!.querySelectorAll('.tw-ms i')].map((i) => i.getBoundingClientRect());
  const upright = Math.abs(left.left - right.left) < 2;
  s.style.paddingLeft = `${cell.left - all.left}px`;
  s.style.paddingRight = `${all.right - cell.right}px`;
  s.style.setProperty('--pt', `${cell.top - all.top}px`);
  // upright: the grass keeps its height when the party's half closes, so floor 1 and the stage stay where they are
  s.style.setProperty('--pb', `${upright ? Math.round(all.height * 0.61) : all.bottom - cell.bottom}px`);
  // the stage stands on the grass under the left half, in the tower's own world: it grows with the tower
  const wide = Math.min(right.width, upright ? right.width : 780);
  zoom = s.querySelector<HTMLElement>('.twr')!.offsetWidth / wide;
  s.style.setProperty('--k', zoom.toFixed(4));
  s.style.setProperty('--sl', `${(left.left - right.left - (right.width - wide) / 2) * zoom}px`);
  s.style.setProperty('--sw', `${left.width}px`);
  fit = s.style.cssText;
}
/** the camera's move that is on; a touch or the wheel stops it */
let glide = 0;
/** Floor `n` into the middle of the free part. Moved by hand: the browser's own smooth scroll stops when the page is redrawn on its way. */
export function jump(n: string, still: boolean) {
  const s = document.querySelector<HTMLElement>('#panel #tw-scr');
  if (!s) return;
  cancelAnimationFrame(glide);
  const target = () => {
    const end = s.scrollHeight - s.clientHeight;
    // floor 1 from afar: all the way down, with the stage on the grass
    const li = n === '1' && zoom < 1.05 ? null : s.querySelector<HTMLElement>(`#fl-${n}`);
    if (!li) return end;
    const cell = cellOf(s);
    return Math.max(0, Math.min(end, s.scrollTop + li.getBoundingClientRect().top - cell.top - (cell.height - li.offsetHeight) / 2));
  };
  if (still) {
    s.scrollTop = target();
    return;
  }
  if (once(s, 'glide')) for (const ev of ['wheel', 'pointerdown', 'touchstart']) s.addEventListener(ev, () => cancelAnimationFrame(glide), { passive: true });
  const from = s.scrollTop;
  const t0 = performance.now();
  const step = (now: number) => {
    if (!s.isConnected) return;
    const k = Math.max(0, Math.min(1, (now - t0) / 550));
    s.scrollTop = from + (target() - from) * (1 - (1 - k) ** 3);
    if (k < 1) glide = requestAnimationFrame(step);
  };
  glide = requestAnimationFrame(step);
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
  set('--st', hex(mid.star));
  set('--gl', String(Math.max(0, Math.min(1, 1 - (floorAt(box.bottom) - 0.5) / 5))));
  const p = s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight);
  set('--p', p.toFixed(4));
}
/** a mouse can drag heroes onto a place; everywhere a tap on two places swaps them */
let env: Env | null = null;
let bound = false;
function bindDrag(e: Env) {
  env = e;
  if (bound) return;
  bound = true;
  let key = '';
  const place = (ev: Event) => (key ? ((ev.target as Element | null)?.closest?.<HTMLElement>('.stg [data-place]') ?? null) : null);
  const mark = (el: Element | null) => { for (const x of document.querySelectorAll('.sp.over')) if (x !== el) x.classList.remove('over'); el?.classList.add('over'); };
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
    env.redraw();
  });
  let asked = 0;
  const turn = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      const s = document.querySelector<HTMLElement>('#tw-scr');
      if (s) moveSky(s);
    });
  };
  document.addEventListener('scroll', (ev) => { if ((ev.target as Element).id === 'tw-scr') turn(); }, { capture: true, passive: true });
  addEventListener('resize', () => { const s = document.querySelector<HTMLElement>('#tw-scr'); if (s) { layout(s); turn(); } });
  // the wheel turns the tower wherever the mouse is, except over something that scrolls by itself
  document.addEventListener('wheel', (ev) => {
    const el = ev.target as Element;
    const s = el.closest?.('.gp-tower') && !el.closest('#tw-scr') ? document.querySelector<HTMLElement>('#tw-scr') : null;
    if (s) s.scrollTop += ev.deltaY;
  }, { passive: true });
  document.addEventListener('dragend', () => { key = ''; mark(null); });
}

// ---------- a fight of this climb, for the scene ----------
/** the climb with the fight of floor `n` ready to play; the fight that is on is run here once, from its seed */
function showOf(r: RosterView, n: number): ClimbShow {
  const c = r.tower.climb!;
  const all = c.floors.slice();
  if (c.now && c.now.n > all.length) {
    const out = towerFight(T.floorFight(c.team, c.now.n, c.now.s, all[all.length - 1]), { events: false });
    all.push({ n: c.now.n, ok: out.end === 'clear', s: c.now.s, t: out.ticks, hp: out.hp, max: out.maxHp });
  }
  const floors = all.map((f, i) => {
    const fight = T.floorFight(c.team, f.n, f.s, all[i - 1]);
    const out = f.n === n ? towerFight(fight, { events: false }) : null;
    return { n: f.n, mods: [], monster: fight.monster, kind: T.TOWER_FLOORS_NOW[f.n - 1].kind, cleared: f.ok, end: out?.end ?? (f.ok ? 'clear' as const : 'ko' as const), ticks: f.t, hp: [i ? T.rested(c.team, all[i - 1]) : f.max, f.hp] as [number[], number[]], maxHp: f.max, foe: out?.foeHp ?? 0, foeMax: out?.foeMax ?? 1, tokens: [], fight };
  });
  const loot = all.filter((f) => f.ok).map((f): FloorLoot => {
    const l = T.lootOf([f], 1, r.tower.top);
    return { n: f.n, ore: l.ore ?? 0, stardust: l.stardust ?? 0, eggs: l.eggs ?? [], missed: 0, gear: 0, shards: 0, moonstone: 0, first: f.n > r.tower.top };
  });
  const last = all[all.length - 1];
  const climb = {
    day: 9, counted: true, seed: 0, floorsFull: [],
    climb: { reached: all.filter((f) => f.ok).length, floors, used: { ration: 0, spareHeart: 0 }, hp: last.hp },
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
