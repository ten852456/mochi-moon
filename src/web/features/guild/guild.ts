// The Guild's town (server switch TOWN_LOOP): its screen, its places (full pages, frame in place.ts) and the lessons of
// Knight Mochi. Heroes are single heroes here: pick them at the Guild (0 stars, no trait), keep them in the Hero Hall, let
// them work, win an Arena run (1 star and a first trait; lose = gone forever), then level them up at the Training Ground.
// Rules: src/shared/roster.ts; the server decides everything (src/server/routes/roster.ts), this shows its answer.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import * as F from '../../../sim/farm';
import * as C from '../../../sim/cosmetics';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_NAME, SKILLS } from '../../../sim/skills';
import { LINE_COLORS, skillIcon } from '../../art/assets';
import { COLOUR_SETS, RARITY_COLOUR } from '../../art/chibi';
import { api, type FarmBuilding, type RosterView } from '../../app/api';
import { chainOn } from '../chain/chainMode';
import * as M from '../records/meta';
import * as FU from '../town/farmUI';
import { ICON } from '../town/townHud';
import { BUILDING_BY_ID } from '../town/townData';
import { icon } from '../../ui/icons';
import { sfx } from '../../art/audio';
import { lookKey, lookOf, lookUrl } from '../town/townLooks';
import { reducedMotion } from '../../ui/calm';
import { esc } from '../../ui/html';
import { inspectable, type Subject } from './inspect';
import * as P from './place';
import * as W from './tower';
import * as MK from './market';
import * as RT from './ritual';
import * as SC from './showcase';
import type { Spot } from './spotlight';
import { SHOW_PICKS, SHOW_WINS } from '../../../shared/showcase';
import { MARKET_FLOOR } from '../../../shared/heroMarket';
import { hexBoard, hexSums } from '../../pick/hexView';
import type { TowerScene } from '../tower/towerScene';
import { aboutHTML } from './about';
import './guild.css';

/** `art`: a hero ("knight#12", in their own clothes) or a hero type, `wear` = a costume to show on it */
interface Hooks { art: (hero: string, wear?: C.Wear) => string; render: () => void; startRun: (key?: string) => void; /** the Tower scene, for the fights inside the Tower's page */ tower: () => Promise<TowerScene> }
let H: Hooks;
export const setGuildHooks = (h: Hooks) => (H = h);

export { leavePage } from './place';
export function afterTown(panel: HTMLElement) {
  P.afterTown(panel);
  W.afterTower(panel, reducedMotion());
}

export let roster: RosterView | null = null;
let gotAt = 0;
let asking = false;
let failed = false;

// ---------- is this town on? ----------
// known for sure once the farm has answered; until then what this browser saw last, so the old town never flashes up
const KEY = 'mochi.guildTown';
const mem = (k: string) => {
  try { return localStorage.getItem(k); } catch { return null; }
};
const keep = (k: string, v: string) => {
  try { localStorage.setItem(k, v); } catch { /* storage off */ }
};
export function guildTown(): boolean {
  if (chainOn()) return false;
  if (!FU.farm) return mem(KEY) === '1';
  const on = !!FU.farm.crew;
  if ((mem(KEY) === '1') !== on) keep(KEY, on ? '1' : '0');
  return on;
}

/** ask the server for the heroes (again) */
export function loadRoster(then?: () => void) {
  if (asking) return;
  asking = true;
  void api.roster(M.playerId()).then(
    (r) => { take(r); failed = false; },
    () => { failed = true; },
  ).finally(() => {
    asking = false;
    then?.();
  });
}
const take = (r: RosterView) => {
  roster = r;
  gotAt = Date.now();
};
let askedAt = 0;
/** the town is on screen: heroes at first sight, and again when a Guild pick comes back */
function refresh() {
  const floor = roster?.tower.climb && !roster.tower.climb.over ? gotAt + roster.tower.climb.left + 300 : Number.POSITIVE_INFINITY;
  const due = Math.min(floor, roster?.nextPickIn ? gotAt + roster.nextPickIn : Number.POSITIVE_INFINITY);
  if ((roster && Date.now() < due) || asking || Date.now() - askedAt < 5000) return;
  askedAt = Date.now();
  loadRoster(H.render);
}

// ---------- small words ----------
const heroName = (t: string) => HEROES_BY_ID[t]?.name ?? t;
/** a hero's name tag, else what they are */
const nm = (h: G.Hero) => h.name ?? heroName(h.t);
const typeOf = (t: string) => HEROES_BY_ID[t]?.line ?? 'none';
export const bname = (b: string) => (b === 'guild' ? L('กิลด์', 'Guild') : b === 'training' ? L('ลานฝึก', 'Training Ground') : b === 'tower' ? L('หอคอย', 'Tower') : b === 'board' ? L('กระดานผู้นำ', 'Leaderboard') : b === 'ritual' ? L('แท่นพิธี', 'Ritual') : (BUILDING_BY_ID[b]?.name ?? b));
const YARDS = F.BUILDING_IDS;
const isYard = (b: string): b is FarmBuilding => (YARDS as string[]).includes(b);
const ruined = (b: FarmBuilding) => (FU.farm?.lv[b] ?? 0) <= F.RUIN_LV;
const jobOf = (key: string): FarmBuilding | null => YARDS.find((b) => FU.farm?.jobs[b].some((j) => j.hero === key)) ?? null;
const away = (key: string) => roster?.arena?.hero === key;
const climbs = (key: string) => !!roster?.tower.climb?.team.some((h) => `${h.t}#${h.n}` === key);
/** what they do now, one job at a time (the server's own rule); null = free */
const doing = (h: G.Hero): G.Doing | null => (climbs(G.keyOf(h)) ? 'tower' : G.doing({}, h, { arena: away(G.keyOf(h)), work: !!jobOf(G.keyOf(h)) }));
const free = (h: G.Hero) => !doing(h);
const rookies = () => (roster?.heroes ?? []).filter((h) => !h.st);
/** the heroes as they are now: training goes on since the server's answer (the server counts for real) */
function live(): G.Hero[] {
  if (!roster) return [];
  const heroes = structuredClone(roster.heroes);
  G.train({ heroes }, roster.now + Date.now() - gotAt, roster.speed);
  return heroes;
}
const heroBy = (key: string) => live().find((h) => G.keyOf(h) === key);
/** trained and below 5 stars, and free to start */
const canTrain = () => live().filter((h) => h.st > 0 && h.st < G.MAX_STARS && free(h));
const wait = () => FU.fmtDur(gotAt + (roster?.nextPickIn ?? 0) - Date.now());
const SEEN = () => `mochi.gt2.${M.playerId()}`;
const once = (k: string) => (mem(SEEN()) ?? '').split(' ').includes(k);
const mark = (k: string) => { if (!once(k)) keep(SEEN(), `${mem(SEEN()) ?? ''} ${k}`.trim()); };

// ---------- what is open ----------
/** a locked place: what opens it. null = open */
export function lockOf(b: string): string | null {
  const f = FU.farm;
  const r = roster;
  if (b === 'board') return r?.runs ? null : L('จบเกมในสนามประลอง 1 ครั้ง', 'Finish an Arena run');
  if (b === 'hatch') return f && (f.eggs.length || f.machines.some(Boolean) || f.cosmetics.length) ? null : L('หาไข่ใบแรก', 'Get an egg');
  if (b === 'wardrobe') return f?.cosmetics.length ? null : L('ฟักไข่ใบแรก', 'Hatch an egg');
  if (b === 'tower') return (r?.showcase ? r.heroes.filter((h) => h.st).length : (r?.wins ?? 0)) >= G.TOWER_TEAM || r?.tower.runs ? null : L(`ฝึกฮีโร่ให้ครบ ${G.TOWER_TEAM} ตัว`, `Train ${G.TOWER_TEAM} heroes`);
  if (b === 'training') return r?.wins ? null : L('ฝึกฮีโร่ตัวแรก', 'Train a first hero');
  if (b === 'market') return (r?.tower.top ?? 0) >= MARKET_FLOOR ? null : L(`ชนะบอสชั้น ${MARKET_FLOOR} ในหอคอย`, `Beat the boss on Tower floor ${MARKET_FLOOR}`);
  if (b === 'ritual') return r?.five ? null : L('ฮีโร่ 5 ดาวตัวแรก', 'Raise a hero to 5 stars');
  return null;
}
/** for the map: the note under every locked landmark (none until both answers are in: no flash of locks) */
export const locks = (): Record<string, string> =>
  Object.fromEntries(['board', 'hatch', 'wardrobe', 'tower', 'market', 'training', 'ritual'].flatMap((b) => { const l = lockOf(b); return l ? [[b, l]] : []; }));

// ---------- the goal card: one thing at a time ----------
interface Goal { t: string; btn: string; go: string; /** the showcase: steps done, and all of them */ at?: number; of?: number; tip?: string }
/** the showcase's current step (null = the usual town, or not loaded yet) */
const showStep = () => (roster?.showcase && FU.farm ? SC.step({ r: roster, f: FU.farm, heroes: live(), did: once, nm, page: shownPage, free }) : null);
/** the page on screen (null = the map) */
let shownPage: string | null = null;
/** the showcase: where to tap next (null = anything goes) */
export function nextSpot(): Spot | null {
  if (!roster?.showcase || !FU.farm || talk || show || !document.querySelector('#panel > .gt')) return null;
  const sc = showStep()!;
  const go = roster.arena ? 'arena' : sc.go;
  if (go === SC.RESTART) return null;
  const page = shownPage;
  if (!page) return { key: `map-${go}`, place: go, hot: [], also: `[data-a="goto"][data-i="${go}"]${go === 'arena' ? ', [data-a="enterArena"]' : ''}` };
  if (naming) return { key: 'name', place: null, hot: ['[data-a="gtNameOk"]'], also: '.tag-in' };
  if (page !== go) return { key: `out-${page}`, place: null, hot: ['.gp-h [data-a="gtBack"]', '.gp-h [data-a="townClose"]'], also: '' };
  const slot = page === 'tower' ? W.placing(env()) : null;
  return { key: `${page}-${sc.id}`, place: null, ...SC.hot(roster.arena ? 'arena' : sc.id, live(), slot && { team: slot.team, open }) };
}
/** the showcase saw a tap: trying on clothes is its Dressing Room step */
export const spotTapped = (a: string) => { if (/^wr(Random|Part|Col)$/.test(a)) mark('did-dress'); };
function goal(): Goal | null {
  const f = FU.farm;
  const r = roster;
  if (!f || !r) return null;
  const sc = showStep();
  if (sc) {
    // no button that goes there: the player finds the way, the spotlight shows it
    const go = r.arena ? 'arena' : sc.go;
    if (go === SC.RESTART) return sc;
    const t = r.arena ? L('ไปแข่งต่อ', 'Go on with the run') : sc.t;
    return { ...sc, go, t, btn: '', tip: shownPage ? L('แตะ ‹ เมือง', 'Tap ‹ Town') : L(`แตะ${bname(go)}`, `Tap: ${bname(go)}`) };
  }
  const toGuild = L('ไปที่กิลด์', 'Go to the Guild');
  const toArena = L('ไปสนามประลอง', 'Go to the Arena');
  const toTraining = L('ไปลานฝึก', 'Go to training');
  const show = L('พาไป', 'Show me');
  if (r.arena) { const n = heroName(F.heroType(r.arena.hero)); return { t: L(`${n} รออยู่ที่รอบ ${r.arena.round}`, `${n} waits in round ${r.arena.round}`), btn: L('แข่งต่อ', 'Continue'), go: 'arena' }; }
  if (r.got < G.PICKS_MAX && !r.runs && r.picks > 0) return { t: L(`เลือกฮีโร่ ${r.got}/${G.PICKS_MAX}`, `Pick your heroes, ${r.got} of ${G.PICKS_MAX}`), btn: toGuild, go: 'guild' };
  if (!r.heroes.length) return { t: r.picks ? L('เราต้องการฮีโร่ใหม่', 'We need new heroes') : L(`ฮีโร่ใหม่จะมาใน ${wait()}`, `A new hero comes in ${wait()}`), btn: toGuild, go: 'guild' };
  if (ruined('lumber') && !r.runs) return { t: L(`ซ่อม${bname('lumber')}`, `Repair the ${bname('lumber')}`), btn: show, go: 'lumber' };
  if (!r.runs && !YARDS.some((b) => f.jobs[b].length)) return { t: L('ส่งฮีโร่ไปตัดไม้', 'Send a hero to cut wood'), btn: show, go: 'lumber' };
  if (!r.runs) return { t: L('ชิงดาวดวงแรก', 'Win a first star'), btn: toArena, go: 'arena' };
  const heroes = live();
  const star = heroes.find((h) => G.starReady(h) && !h.sale);
  const lack = star && (Object.entries(G.STAR_COST[star.st + 1]) as [F.Res, number][]).find(([k, v]) => f.res[k] < v);
  if (star && lack) {
    const b = YARDS.find((y) => F.RES_OF[y] === lack[0])!;
    return { t: L(`ดาวใหม่ของ ${nm(star)} ต้องใช้ของจาก${bname(b)}เพิ่ม`, `${nm(star)}’s new star needs more from the ${bname(b)}`), btn: show, go: b };
  }
  if (star) return { t: L(`${nm(star)} พร้อมขึ้นดาวใหม่`, `${nm(star)} is ready for a new star`), btn: toTraining, go: 'training' };
  if (r.tower.climb?.over) return { t: L('ทีมปีนหอคอยเสร็จแล้ว', 'Your team is done in the Tower'), btn: L('รับกลับบ้าน', 'Bring them home'), go: 'tower' };
  if (f.eggs.length && f.machines.some((m) => !m)) return { t: L('ฟักไข่ของคุณ', 'Hatch your egg'), btn: L('ไปห้องฟักไข่', 'Open the Hatchery'), go: 'hatch' };
  const idle = canTrain()[0];
  if (idle && G.training({ heroes }).length < G.TRAIN_PLACES) return { t: L(`ส่ง ${nm(idle)} ไปฝึก`, `Send ${nm(idle)} to training`), btn: toTraining, go: 'training' };
  const can = rookies().length > 0;
  if (r.wins < G.TOWER_TEAM) return { t: L(`ได้ฮีโร่มีดาวแล้ว ${r.wins}/${G.TOWER_TEAM}`, `Win stars for ${G.TOWER_TEAM} heroes, ${r.wins} of ${G.TOWER_TEAM}`), btn: can ? toArena : toGuild, go: can ? 'arena' : 'guild' };
  if (!r.tower.climb) return { t: r.tower.top ? L('ส่งทีมปีนหอคอยอีกครั้ง', 'Send a team up the Tower again') : L('ส่งทีมแรกขึ้นหอคอย', 'Send a first team up the Tower'), btn: L('ไปหอคอย', 'Open the Tower'), go: 'tower' };
  if (r.next) return { t: L(`ขยายหอฮีโร่เป็น ${r.next.cap} ตัว`, `Make room for ${r.next.cap} heroes`), btn: L('ไปหอฮีโร่', 'Open the Hero Hall'), go: 'hall' };
  return { t: L('พาฮีโร่ไปชิงดาวเพิ่ม', 'Win stars for more heroes'), btn: can ? toArena : toGuild, go: can ? 'arena' : 'guild' };
}
/** the landmark the goal card points at (the map marks it) */
export const goalPlace = () => goal()?.go ?? null;

// ---------- the town screen ----------
export function townHTML(slot: string, detail: string): string {
  refresh();
  // the Tower's pictures, a moment after the town is up
  if (roster && !lockOf('tower')) setTimeout(W.paintTower, 1500, (roster.tower.climb?.floors.length ?? 0) + 1, !roster.tower.climb);
  const page = detail ? lastPage : null;
  shownPage = page;
  if (page && roster?.showcase) mark(`v-${page}`);
  const g = goal();
  const r = roster;
  const run = r?.arena;
  const lost = !r && failed;
  return `<div class="tn gt${r?.showcase ? ' sc' : ''}" data-tab="none">
    <div class="tn-top">
      <a class="tn-logo" href="/" title="${esc(L('หน้าแรกของ Mochi Moon', 'Mochi Moon home page'))}" aria-label="${esc(L('Mochi Moon · หน้าแรก', 'Mochi Moon · home page'))}">${icon('moon', 26)}<span class="tn-logo-t">Mochi Moon</span></a>
      <div class="tn-res">${FU.townResHTML()}</div>
      <button class="tn-gear" data-a="townSettings" aria-label="${esc(L('ตั้งค่า ภาษา เสียง และคู่มือ', 'Settings, language, sound and help'))}" aria-expanded="${document.body.classList.contains('hdr-open')}">${ICON.gear}</button>
    </div>
    <nav class="tn-nav" aria-label="${esc(L('เมนูเมือง', 'Town menu'))}">
      <button class="tn-nav-i tn-n-hero" data-a="goto" data-i="hall" data-key="h">${ICON.hero}<span>${L('ฮีโร่', 'Heroes')}${r ? ` ${r.heroes.length}/${r.cap}` : ''}</span></button>
      <button class="tn-play" data-a="enterArena" data-key="Enter">${ICON.play}
        <span class="tn-play-s">${run ? L('แข่งต่อ', 'Resume') : L('เล่น', 'Play')}</span>
        <span class="tn-play-u">${run ? L(`รอบที่ ${run.round}`, `Round ${run.round}`) : L('สนามประลอง', 'Arena')}</span>
        <span class="tn-play-l"><b>${run ? L('แข่งต่อ', 'Continue') : L('สนามประลอง', 'Arena')}</b></span></button>
      <button class="tn-nav-i tn-n-tower" data-a="goto" data-i="guild" data-key="g">${ICON.home}<span>${L('กิลด์', 'Guild')}${r ? ` ${r.picks}/${G.PICKS_MAX}` : ''}</span></button>
    </nav>
    ${slot}
    <div class="tn-bubbles"></div>
    <span class="tn-drag">${L('ลากเพื่อดูทั้งเมือง · จีบนิ้วเพื่อซูม', 'Drag to look around · pinch to zoom')}</span>
    <div class="tn-zoom" role="group" aria-label="${esc(L('ซูมแผนที่', 'Map zoom'))}">
      <button type="button" data-zoom="in" data-key-cap="+" aria-label="${esc(L('ซูมเข้า', 'Zoom in'))}">+</button>
      <button type="button" data-zoom="out" data-key-cap="−" aria-label="${esc(L('ซูมออก', 'Zoom out'))}">−</button>
    </div>
    ${g ? P.goalHTML(g) : ''}
    ${lost ? `<section class="gt-goal"><b>${L('ติดต่อเมืองไม่ได้', 'Could not reach the town')}</b><button data-a="gtRetry">${L('ลองใหม่', 'Retry')}</button></section>` : ''}
  </div>${detail}${page && r?.showcase && g && g.go !== page ? `<div class="sc-next">${P.goalHTML(g)}</div>` : ''}${overHTML(!detail)}`;
}

// ---------- hero cards: colour = type, stars, 3 pictures = the build ----------
/** the board they won with, on its hexagons */
const buildHTML = (h: G.Hero, head = '') =>
  h.build?.board.some(Boolean) ? `<section class="bd">${head}<div class="bd-x">${hexBoard(h.build, { ix: inspectable('hero', () => fullOf(h)) })}</div>${hexSums(h.build)}</section>` : '';
/** the full page of a trained hero: their own numbers, traits and play style beside the whole board */
const fullOf = (h: G.Hero): Subject => ({
  name: nm(h), c: LINE_COLORS[typeOf(h.t)], art: H.art(h.t, G.wearOf(h)), hero: h.t, team: h.build!,
  sub: `<small>${esc(h.name ? `${heroName(h.t)} · ${LINE_NAME[typeOf(h.t)]}` : LINE_NAME[typeOf(h.t)])}</small>${P.starRow(h.st, 'big')}<small>${levelText(h)}</small>`,
  about: [
    { t: `${L('พลัง', 'Power')} ${G.powerOf(h)}`, html: statsHTML(h) },
    { t: L('พรสวรรค์', 'Traits'), html: traitsHTML(h) },
    { t: '', html: aboutHTML(h.t, 'bare', ' ') },
  ],
});
const traitHTML = (t: G.TraitId) => `<span class="gt-tr r${G.TRAITS[t].r}">${esc(G.TRAITS[t].name())}</span>`;
const WORK: Record<FarmBuilding, () => string> = { lumber: () => L('ตัดไม้', 'chopping wood'), mine: () => L('ขุดแร่', 'mining ore'), shrine: () => L('เก็บคริสตัล', 'at the Shrine') };
/** "Currently in the Tower", or "Free" */
function status(h: G.Hero): string {
  const d = doing(h);
  if (!d) return L('ว่าง', 'Free');
  const what = { arena: () => L('สู้ในสนามประลอง', 'in the Arena'), tower: () => L('ปีนหอคอย', 'in the Tower'), sale: () => L('วางขาย', 'for sale'), training: () => L('ฝึก', 'in training'), work: () => WORK[jobOf(G.keyOf(h))!]() }[d]();
  return L(`กำลัง${what}`, `Currently ${what}`);
}
/** the button that frees them from what they do now (from the Arena and the Tower they come back by themselves) */
function freeBtn(h: G.Hero): string {
  const k = G.keyOf(h);
  const d = doing(h);
  return d === 'work' ? `<button class="primary" data-a="farmRecall" data-i="${k}">${L('เรียกกลับจากงาน', 'Call back from work')}</button>`
    : d === 'training' ? `<button class="primary" data-a="gtRest" data-i="${k}">${L('หยุดฝึก', 'Stop training')}</button>`
    : d === 'sale' ? `<button class="primary" data-a="gtSell">${L('ดูที่ตลาด', 'See it at the Market')}</button>` : '';
}
const levelText = (h: G.Hero) => (h.st >= G.MAX_STARS ? L('สูงสุด', 'Max') : h.st ? `Lv ${h.lv}` : '');
/** a hero as a button: the same card on every page (`foot`: what this page adds) */
function card(h: G.Hero, attr: string, foot = '', on = false): string {
  return `<button class="hc${h.st ? '' : ' rk'}${on ? ' on' : ''}" id="hc-${h.t}-${h.n}" style="--c:${LINE_COLORS[typeOf(h.t)]}" ${attr}><span class="hc-t">${esc(LINE_NAME[typeOf(h.t)])}</span>${H.art(G.keyOf(h))}<b>${esc(nm(h))}</b>${P.starRow(h.st)}${h.st ? `<small class="hc-lv">${levelText(h)}</small>` : ''}${foot}</button>`;
}
/** the same card where a hero is chosen for something: one who is busy is dimmed and says with what. `look`: they can still be looked at */
const pick = (h: G.Hero, attr: string, foot = '', on = false, look = false): string =>
  free(h) ? card(h, attr, foot, on) : card(h, `${attr} data-busy ${look ? '' : 'disabled'}`, `<small class="hc-s">${esc(status(h))}</small>`, on);
/** free heroes first */
const freeFirst = (a: G.Hero, b: G.Hero) => Number(!free(a)) - Number(!free(b));
const byPower = (a: G.Hero, b: G.Hero) => b.st - a.st || G.powerOf(b) - G.powerOf(a) || a.n - b.n;
const statName = (k: G.Stat) => ({ hp: L('เลือด', 'HP'), atk: L('โจมตี', 'Attack'), def: L('ป้องกัน', 'Defense') })[k];
const STAT_ICON: Record<G.Stat, string> = { hp: '❤️', atk: '⚔️', def: '🛡️' };
/** the hero after the next step: a level, or the new star at level 10; null = nothing left */
const nextOf = (h: G.Hero) => (!h.st || G.starReady(h) ? { ...h, st: h.st + 1, lv: 1 } : h.st >= G.MAX_STARS ? null : { ...h, lv: h.lv + 1 });
const rookie = (o: G.Offer) => ({ ...o, st: 0, lv: 1 });
/** the three stats: where each one lies between the lowest and highest of the type, and what the next step adds */
function statsHTML(h: Parameters<typeof G.statsOf>[0], n: Parameters<typeof G.statsOf>[0] | null = null): string {
  const now = G.statsOf(h);
  const { lo, hi } = G.rangeOf(h);
  const then = n && G.statsOf(n);
  return `<div class="sts">${G.STATS.map((k) => `<div class="sx"><i aria-hidden="true">${STAT_ICON[k]}</i><span>${statName(k)}</span><b>${now[k]}</b>${then ? `<em>+${then[k] - now[k]}</em>` : ''}${rangeHTML(k, h.iv?.[G.STATS.indexOf(k)] ?? 0, lo[k], hi[k])}</div>`).join('')}</div>`;
}
/** the type's range as a bar: gold = a great roll */
const rangeHTML = (k: G.Stat, roll: number, lo: number, hi: number) =>
  `<span class="rg${roll >= 10 ? ' hi' : roll <= -10 ? ' lo' : ''}" title="${esc(L(`${statName(k)}ของฮีโร่แบบนี้: ${lo}–${hi}`, `${statName(k)} of this hero type: ${lo}–${hi}`))}"><i style="width:${Math.max(4, Math.round((50 * (roll + G.SPREAD)) / G.SPREAD))}%"></i><small>${lo}–${hi}</small></span>`;
/** a rookie's stats on the details card, instead of the type's general HP, Attack and Defense bars */
const ownStats = (o: G.Offer) => `<div class="ab-t"><b>${L('พลัง', 'Power')} ${G.powerOf(rookie(o))}</b><small>${L('ใช้ในหอคอย', 'For the Tower')}</small></div>${statsHTML(rookie(o))}`;
/** the three numbers in one line, for a poster */
const statLine = (o: G.Offer) => { const s = G.statsOf(rookie(o)); return `<span class="sl">${G.STATS.map((k, i) => `<span class="${(o.iv?.[i] ?? 0) >= 10 ? 'hi' : ''}" title="${statName(k)}">${STAT_ICON[k]}${s[k]}</span>`).join('')}</span>`; };
const purse = () => ({ ...FU.farm!.res, stardust: FU.farm!.stardust }) as Record<string, number>;
const canPay = (c: object) => Object.entries(c).every(([k, v]) => purse()[k] >= v);
/** Star up with its price; closed until the town can pay */
const starBtn = (h: G.Hero, label: string) => {
  const cost = G.STAR_COST[h.st + 1];
  return `<button class="primary star" data-a="gtStar" data-i="${G.keyOf(h)}" ${canPay(cost) ? '' : 'disabled'}>${label}<span class="cst">${FU.costHTML(cost, purse())}</span></button>`;
};

// ---------- the places ----------
let tab: 'pick' | 'call' = 'pick';
/** the hero whose page is open in the Hero Hall */
let open: string | null = null;
let chosen: string | null = null;
/** the name tag is being written */
let naming = false;
let dressing: string | null = null;
/** the poster (Guild) and the hero type (call) being looked at */
let look = 0;
let lookCall: string | null = null;
let lastPage: string | null = null;
const PLACES = ['guild', 'hall', 'arena', 'training', 'tower', 'board', 'market', 'ritual'];
const env = (): W.Env => ({ r: roster!, gotAt, heroes: live(), nm: (h) => h.name ?? heroName(h.t), art: H.art, card: pick, free, scene: H.tower, redraw: H.render });
const menv = (): MK.Env => ({ ...env(), stats: (h) => statsHTML(h), traits: traitsHTML, trait: traitHTML, skills: buildHTML });

/** A landmark was tapped that has no page yet: Knight Mochi says why (true = handled). */
export function sayLocked(b: string): boolean {
  if (!roster || !FU.farm) return false;
  const lock = lockOf(b);
  if (!lock) return false;
  say(`lock-${b}`, [L(`${bname(b)}ยังไม่เปิด เปิดเมื่อ: ${lock}`, `The ${bname(b)} is closed. To open it: ${lock}.`)], L('ตกลง', 'OK'));
  return true;
}

/** The page of a landmark, or null when this town has nothing of its own there. */
export function pageOf(b: string): string | null {
  if (b !== lastPage) {
    lastPage = b;
    const star = roster?.showcase && b === 'hall' ? SC.readyHero({ r: roster, heroes: live() }) : null;
    tab = 'pick';
    open = star ? G.keyOf(star) : null;
    if (b !== 'arena') chosen = null;
    naming = false;
    look = 0;
    lookCall = null;
  }
  if (b !== 'tower') W.leave();
  if (b !== 'market') MK.leave();
  if (b !== 'ritual') RT.leave();
  if (b === 'market' && roster) MK.load(H.render);
  if (b === 'board') W.loadBoard(H.render);
  if (!PLACES.includes(b) && !isYard(b)) return null;
  if (!roster || !FU.farm) return P.pageHTML(b, { title: bname(b), stage: FU.loadStateHTML() });
  if (isYard(b)) return P.pageHTML(b, yardPage(b));
  if (b === 'guild') return P.pageHTML(b, tab === 'call' && roster.runs ? callPage() : guildPage());
  if (b === 'arena') return P.pageHTML(b, arenaPage());
  if (b === 'training') return P.pageHTML(b, trainingPage());
  if (b === 'market') return P.pageHTML(b, MK.marketPage(menv(), bname(b)));
  if (b === 'ritual') return P.pageHTML(b, RT.ritualPage(menv(), bname(b)));
  if (b === 'tower') {
    const spot = W.placing(env());
    return spot ? P.pageHTML('hall', hallPage(spot)) : P.pageHTML(b, W.towerPage(env(), bname(b)));
  }
  if (b === 'board') return P.pageHTML(b, W.boardPage(env(), bname(b)));
  return P.pageHTML(b, hallPage());
}
/** the page that is really drawn for a place: picking a hero for the Tower's stage is the Hero Hall */
export const pageId = (b: string | null) => (b === 'tower' && roster && W.placing(env()) ? 'hall' : b);
/** Escape or Back inside a place: one level up (false = already at its first screen) */
export function pageBack(): boolean {
  if (naming) return !(naming = false);
  if (W.closeSlot()) return true;
  if (tab === 'pick') return false;
  tab = 'pick';
  return true;
}
/** The Hatchery and the Dressing Room: the usual screens in this town's frame. */
export const oldPage = (b: string, body: string) =>
  P.pageHTML(b, { title: bname(b), cls: 'wide', hint: b === 'hatch' ? L('ลากไข่ใส่เครื่อง แล้วรอ', 'Put an egg in a machine, then wait.') : L('แต่งตัวเล่น ไม่มีผลกับพลัง', 'Dress up! It changes looks only.'), stage: `<div class="town-box" data-b="${b}">${body}</div>` }, false);

function guildPage(): P.Page {
  const r = roster!;
  const full = r.heroes.length >= r.cap;
  const left = (r.showcase ? SHOW_PICKS : G.PICKS_MAX) - r.got;
  const hint = full ? L('หอฮีโร่เต็มแล้ว ขยายหอ หรือไปสนามประลอง', 'The Hero Hall is full. Make it bigger, or visit the Arena.')
    : !r.picks ? L(`ฮีโร่ชุดใหม่จะมาใน ${wait()}`, `New heroes come in ${wait()}.`)
    : !r.runs && left > 0 ? (r.got ? L(`เยี่ยม! เลือกอีก ${left} ตัว`, `Great! ${left} more to go.`) : L('แตะดูฮีโร่ทีละตัว แล้วเลือกตัวที่ชอบ ฟรี!', 'Tap a hero to see how they fight. Then choose one, free!'))
    : L(`เลือก 1 จาก 3 ตัว เหลือสิทธิ์ ${r.picks}/${G.PICKS_MAX}`, `Choose 1 of 3. Picks left: ${r.picks}/${G.PICKS_MAX}.`);
  const shut = full || !r.picks;
  const at = r.offer[look] ? look : 0;
  const seen = r.offer[at];
  return {
    title: bname('guild'), hint,
    stage: `<div class="board${shut ? ' shut' : ''}">${r.offer.map((o, i) => `<button class="pst" id="ps-${r.got}-${i}" data-a="gtLook" data-i="${i}" aria-pressed="${i === at}" style="--c:${LINE_COLORS[typeOf(o.t)]};--n:${i}"><span class="hc-t">${esc(LINE_NAME[typeOf(o.t)])}</span>${H.art(o.t, o.w0 ?? {})}<b>${esc(heroName(o.t))}</b><span class="wcs">${wearHTML(o.w0 ?? {}, false)}</span>${statLine(o)}</button>`).join('')}</div>`,
    tray: { t: L(`หอฮีโร่ ${r.heroes.length}/${r.cap}`, `Hero Hall ${r.heroes.length}/${r.cap}`), cards: live().map((h) => card(h, `data-a="gtSee" data-i="${G.keyOf(h)}"`)).reverse(), none: L('ยังไม่มีใคร', 'Nobody yet') },
    side: `${seen ? aboutHTML(seen.t, '', ownStats(seen)) : ''}<div class="picks"><b>${L('สิทธิ์เลือก', 'Picks')} ${r.picks}/${G.PICKS_MAX}</b><span aria-hidden="true">${[1, 2, 3, 4, 5].map((i) => `<i${i <= r.picks ? ' class="on"' : ''}></i>`).join('')}</span>${r.picks < G.PICKS_MAX ? `<small>${L(`+1 ใน ${wait()}`, `+1 in ${wait()}`)}</small>` : ''}</div>
      ${!shut && seen ? `<button class="primary big" data-a="gtPick" data-i="${at}">${L(`เลือก${heroName(seen.t)}`, `Choose ${heroName(seen.t)}`)}</button>` : ''}
      ${full ? `<button class="primary" data-a="goto" data-i="hall">${L('ไปหอฮีโร่', 'Open the Hero Hall')}</button>` : ''}
      ${r.runs ? `<button data-a="gtTab" data-i="call">${L('เรียกฮีโร่แบบใหม่', 'Call a new hero type')}</button>` : ''}`,
  };
}

function callPage(): P.Page {
  const { odds, cost } = roster!.call;
  const back = bname('guild');
  if (!odds.length) return { title: L('ฮีโร่แบบใหม่', 'New hero types'), back, hint: L('คุณมีฮีโร่ครบทุกแบบแล้ว!', 'You have every hero type!'), stage: '' };
  const pc = (p: number) => `${Math.round(p * 1000) / 10}%`;
  const now = odds.find((o) => o.t === lookCall) ?? odds[0];
  const dust = FU.farm?.stardust ?? 0;
  return {
    title: L('ฮีโร่แบบใหม่', 'New hero types'), back, cls: 'call',
    hint: L('ฮีโร่แบบใหม่จะมาให้เลือกที่กิลด์ ไม่ซ้ำแน่นอน', 'A new type joins your Guild. Never one you have.'),
    stage: `<div class="ban" id="ban-${now.t}" style="--c:${LINE_COLORS[typeOf(now.t)]}"><div class="ban-r" aria-hidden="true"></div>${H.art(now.t)}<div class="ban-t">${now === odds[0] ? `<small>${L('ฮีโร่ของวันนี้', "Today's hero")}</small>` : ''}<b>${esc(heroName(now.t))}</b><span class="fit">${pc(now.p)}</span></div></div>${aboutHTML(now.t, 'card')}`,
    side: `<ul class="odds">${odds.map((o) => `<li><button data-a="gtLookCall" data-i="${o.t}" aria-pressed="${o === now}" style="--c:${LINE_COLORS[typeOf(o.t)]}">${H.art(o.t)}<b>${esc(heroName(o.t))}</b><span>${pc(o.p)}</span></button></li>`).join('')}</ul>
      <button class="primary" data-a="gtCall" ${dust >= cost ? '' : 'disabled'}>${cost ? `${L('เรียก', 'Call')} ${FU.costHTML({ stardust: cost }, { stardust: dust })}` : L('เรียกฟรี', 'Call, free')}</button>`,
  };
}

/** clothes as small chips: the colour, the piece, and a rim in its rarity */
const wearHTML = (w: C.Wear, words = true) => C.COS_SLOTS.flatMap((slot) => {
  const v = w[slot] ? C.parseVariant(w[slot]) : null;
  if (!v) return [];
  const set = COLOUR_SETS[v.n - 1];
  const name = `${v.part.cls ? L(...C.slotName(slot)) : L(v.part.th, v.part.en)} · ${L(set.th, set.en)}`;
  const bg = set.c ? `linear-gradient(135deg, ${set.c[0]} 0 58%, ${set.c[1]} 58%)` : 'conic-gradient(#ff9dbb, #ffe27a, #7fd8b4, #7fb8ff, #c49bff, #ff9dbb)';
  return [`<span class="wc" style="--r:${RARITY_COLOUR[C.rarityOf(v.n)]}" title="${esc(name)}"><i style="background:${bg}"></i>${words ? `<span>${esc(v.part.cls ? L(...C.slotName(slot)) : L(v.part.th, v.part.en))}<small>${esc(L(set.th, set.en))}</small></span>` : ''}</span>`];
}).join('');
/** the three traits; one that is not open yet says what opens it */
const traitsHTML = (h: G.Hero) => `<div class="trs">${G.TRAIT_STARS.map((s, k) => {
  const t = h.tr[k];
  return t ? `<div class="trx r${G.TRAITS[t].r}"><b>${esc(G.TRAITS[t].name())}</b><small>${esc(G.TRAITS[t].what())}</small></div>`
    : `<div class="trx off">${P.starRow(s)}<small>${s === 1 ? L('ชนะในสนามประลอง', 'Win an Arena run') : L(`เปิดที่ ${s} ดาว`, `Opens at ${s} stars`)}</small></div>`;
}).join('')}</div>`;

/** the Hero Hall: the book of all heroes on the left, everything about the open one on the right. `spot`: opened from
 * the Tower's stage to pick who stands there: trained heroes only, and one button */
function hallPage(spot?: NonNullable<ReturnType<typeof W.placing>>): P.Page {
  const r = roster!;
  const f = FU.farm!;
  const list = live().filter((x) => !spot || x.st > 0).sort((a, b) => (spot ? freeFirst(a, b) : 0) || byPower(a, b));
  const h = list.find((x) => G.keyOf(x) === open) ?? list[0];
  const n = r.next;
  /** where a hero stands on the stage already, else what they do now */
  const now = (x: G.Hero) => (spot?.team.includes(G.keyOf(x)) ? L('อยู่ในทีม', 'In the team') : status(x));
  const book = `<div class="picks"><b>${L('สมุดฮีโร่', 'Hero book')}</b>${spot ? '' : `<span class="bk-n">${list.length}/${r.cap}</span>`}</div>
    <div class="shelf">${list.map((x) => (spot ? pick : card)(x, `data-a="gtHero" data-i="${G.keyOf(x)}" aria-pressed="${x === h}"`, `<small class="hc-s">${esc(now(x))}</small>`, x === h, true)).join('')}${'<span class="hc no" aria-hidden="true"></span>'.repeat(spot ? 0 : Math.max(0, r.cap - list.length))}</div>
    ${n && !spot ? `<button data-a="gtHall" ${Object.entries(n.cost).every(([k, v]) => f.res[k as F.Res] >= v) ? '' : 'disabled'}>${L(`ขยายเป็น ${n.cap}`, `Room for ${n.cap}`)}<span>${FU.costHTML(n.cost, f.res)}</span></button>` : ''}`;
  if (!h) return { title: bname('hall'), hint: L('เงียบจัง ไปหาฮีโร่ที่กิลด์กัน', 'So quiet. Let us find heroes at the Guild.'), side: book, stage: `<div class="hd none"><button class="primary" data-a="goto" data-i="guild">${L('ไปที่กิลด์', 'Go to the Guild')}</button></div>` };
  const key = G.keyOf(h);
  const ready = G.starReady(h);
  const work = spot || !free(h) ? [] : YARDS.filter((b) => !ruined(b) && f.jobs[b].length < f.slots[b]);
  const main = spot ? !free(h) ? freeBtn(h) : `<button class="${key === spot.now ? '' : 'primary'}" data-a="twHero" data-i="${key}">${key === spot.now ? L('ออกจากเวที', 'Take off the stage') : L(`วางตำแหน่ง${spot.place}`, `Put in the ${spot.place.toLowerCase()}`)}</button>`
    : h.sale ? freeBtn(h)
    : ready ? starBtn(h, L('รับดาวใหม่', 'Take the new star'))
    : away(key) ? `<button class="primary" data-a="gtRun">${L('แข่งต่อ', 'Continue the run')}</button>`
    : jobOf(key) ? freeBtn(h)
    : !h.st ? `<button class="primary" data-a="gtArena" data-i="${key}">${L('ไปสนามประลอง', 'Take to the Arena')}</button>`
    : climbs(key) ? `<button class="primary" data-a="goto" data-i="tower">${L('ไปที่หอคอย', 'Open the Tower')}</button>`
    : h.st < G.MAX_STARS && h.at === undefined ? `<button class="primary" data-a="gtTrain" data-i="${key}">${L('ส่งไปฝึก', 'Send to training')}</button>` : '';
  const tag = !h.st || spot ? `<b>${esc(nm(h))}</b>`
    : naming ? `<span class="tag-in"><input id="gt-name" maxlength="${G.NAME_MAX}" value="${esc(h.name ?? '')}" placeholder="${esc(heroName(h.t))}" aria-label="${esc(L('ชื่อบนป้าย', 'Name on the tag'))}" autocomplete="off"><button class="primary" data-a="gtNameOk" data-i="${key}">${L('ตกลง', 'OK')}</button></span>`
    : `<button class="tag" data-a="gtName" title="${esc(L('ตั้งชื่อ', 'Set a name'))}"><b>${esc(nm(h))}</b><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20l1.2-5L16 4.2a2 2 0 0 1 2.8 0l1 1a2 2 0 0 1 0 2.8L9 18.8z" fill="#c98a4e" stroke="#4a2c1c" stroke-width="2.2" stroke-linejoin="round"/></svg></button>`;
  return {
    title: spot ? L(`ฮีโร่${spot.place}`, `${spot.place} hero`) : bname('hall'), side: book, back: spot ? bname('tower') : undefined, cls: spot ? 'picking' : undefined,
    hint: spot ? undefined : !h.st ? L('ชนะในสนามประลองเพื่อดาวแรก พรสวรรค์แรก และป้ายชื่อ', 'An Arena win gives the first star, a trait and a name tag.')
      : h.st >= G.MAX_STARS ? L('5 ดาวเต็ม ภูมิใจมาก!', 'All 5 stars. I am so proud!')
      : ready ? (canPay(G.STAR_COST[h.st + 1]) ? L('เลเวล 10 แล้ว! รับดาวใหม่ได้เลย', 'Level 10! Take the new star.') : L('เลเวล 10 แล้ว! เก็บของให้ครบเพื่อรับดาว', 'Level 10! Collect what the star costs.'))
      : !h.name ? L('แตะป้ายเพื่อตั้งชื่อให้พวกเขา', 'Tap the tag to give them a name.') : L('ฝึกถึงเลเวล 10 เพื่อดาวดวงต่อไป', 'Level 10 gives the next star.'),
    stage: `<div class="hd" id="hd-${h.t}-${h.n}" style="--c:${LINE_COLORS[typeOf(h.t)]}">
      <div class="hd-l"><div class="podium"><div class="pd-h">${H.art(key)}</div><div class="pd-b"></div></div>
        <div class="hd-t">${tag}<span class="hc-t">${esc(h.name ? `${heroName(h.t)} · ${LINE_NAME[typeOf(h.t)]}` : LINE_NAME[typeOf(h.t)])}</span></div>
        ${P.starRow(h.st, 'big')}${h.st ? xpBar(h) : ''}<small>${esc(status(h))}</small>
        <div class="hd-a">${main}
          ${!spot && (h.at !== undefined || (ready && jobOf(key))) ? freeBtn(h).replace(' class="primary"', '') : ''}
          ${!spot && h.st && free(h) && !lockOf('market') ? `<button data-a="gtSell" data-i="${key}">${L('ขายที่ตลาด', 'Sell at the Market')}</button>` : ''}
          ${work.length ? `<div class="to"><small>${L('ส่งไปทำงาน', 'Send to work')}</small>${work.map((b) => `<button data-a="farmSend" data-i="${b}" data-h="${key}" title="${esc(bname(b))}" aria-label="${esc(L(`ส่งไป${bname(b)}`, `Send to the ${bname(b)}`))}">${FU.resIcon(F.RES_OF[b])}</button>`).join('')}</div>` : ''}</div>
      </div>
      <div class="hd-r">
        <section><h3>${L('พลัง', 'Power')} ${G.powerOf(h)}<small>${!nextOf(h) ? L('สูงสุดแล้ว', 'At the top') : !h.st || ready ? L('ดาวถัดไปได้เพิ่ม', 'Green: with the next star') : L('เลเวลถัดไปได้เพิ่ม', 'Green: with the next level')}</small></h3>${statsHTML(h, nextOf(h))}</section>
        <section><h3>${L('พรสวรรค์', 'Traits')}</h3>${traitsHTML(h)}</section>
        ${spot ? '' : `<section><h3>${L('ชุดที่ใส่', 'Costume')}${lockOf('wardrobe') ? '' : `<button data-a="gtDress" data-i="${key}">${L('เปลี่ยนชุด', 'Change')}</button>`}</h3><div class="wcs">${wearHTML(G.wearOf(h)) || `<small>${L('ชุดประจำคลาส', 'Class costume')}</small>`}</div></section>`}
        ${buildHTML(h, `<h3>${L('build ประจำตัว', 'Their build')}</h3>`)}
        ${aboutHTML(h.t, 'bare', ' ')}
      </div></div>`,
  };
}

/** the five stars and what each one gives: the same picture on the hero's page and at the Training Ground */
const pathHTML = (h: G.Hero | null) => `<ol class="path">${[1, 2, 3, 4, 5].map((s) => {
  const k = G.TRAIT_STARS.indexOf(s);
  const t = k >= 0 ? h?.tr[k] : undefined;
  return `<li class="${h && h.st >= s ? 'on' : ''}${h && h.st + 1 === s ? ' next' : ''}"><i aria-hidden="true"></i><b>${s}</b><div>${t ? `${traitHTML(t)}<small>${esc(G.TRAITS[t].what())}</small>` : k >= 0 ? `<span class="gt-tr off">${L('พรสวรรค์ใหม่', 'New trait')}</span>` : ''}<small>${s === 1 ? L('ชนะในสนามประลอง', 'Win an Arena run') : FU.costHTML(G.STAR_COST[s], purse())}</small></div></li>`;
}).join('')}</ol>`;
const xpBar = (h: G.Hero) => `<span class="xp"><b>${levelText(h)}</b><span class="bar"><i style="width:${h.st >= G.MAX_STARS || h.lv >= G.MAX_LV ? 100 : Math.floor((100 * h.xp) / G.expNeed(h.st || 1, h.lv))}%"></i></span></span>`;

const MAKES: Record<FarmBuilding, () => string> = {
  lumber: () => L('ไม้ใช้ซ่อมและขยายเมือง', 'Wood repairs and grows the town.'),
  mine: () => L('แร่ใช้กับอัปเกรดที่ใหญ่ขึ้น', 'Ore pays for bigger upgrades.'),
  shrine: () => L('คริสตัลมาช้า แต่มีค่ามาก', 'Crystal comes slowly, but it is precious.'),
};
/** a place in the scene where a hero works or trains; without a hero, a free place */
const spot = (key: string, art: string, prop: string, top: string, foot: string, cls = '', over = '') =>
  `<div class="ws ${cls}" data-k="${key}" id="ws-${key.replace('#', '-')}"><div class="ws-top">${top}</div><div class="ws-a"><div class="ws-h">${art}</div><div class="ws-p">${prop}</div></div><div class="ws-f">${foot}</div>${over}</div>`;
const freeSpot = (i: number, prop = '') => `<div class="ws none" id="ws-free-${i}"><div class="ws-a">${prop ? `<div class="ws-p">${prop}</div>` : ''}<span>+</span></div></div>`;

function yardPage(b: FarmBuilding): P.Page {
  const f = FU.farm!;
  const lv = f.lv[b];
  const jobs = f.jobs[b];
  const res = F.RES_OF[b];
  const cost = F.upgradeCost(lv);
  const have = { ...f.res, stardust: f.stardust };
  const can = Object.entries(cost).every(([k, v]) => have[k as 'wood'] >= (v ?? 0));
  const house = `<img class="gp-house" src="${lookUrl(lookKey(b, lookOf(b, lv, f.damaged)))}" alt="">`;
  const up = (label: string, first: boolean) => `<button ${first ? 'class="primary"' : ''} data-a="farmUpgrade" data-i="${b}" ${can ? '' : 'disabled'}>${label}<span>${FU.costHTML(cost, have)}</span></button>`;
  if (ruined(b)) return { title: bname(b), cls: 'ruin', hint: can ? L('พังหมดเลย! มาซ่อมกัน', 'What a mess! Let us repair it.') : L('ต้องมีไม้ก่อน ให้ฮีโร่ไปตัดไม้', 'We need wood first. Heroes at the Lumber Yard can get it.'), stage: house, side: `<p class="mk">${FU.resIcon(res)} ${MAKES[b]()}</p>${up(L('ซ่อม', 'Repair'), true)}` };
  const ready = jobs.reduce((a, j) => a + j.ready, 0);
  const others = live().filter((h) => jobOf(G.keyOf(h)) !== b).sort((x, y) => freeFirst(x, y) || byPower(x, y));
  const idle = others.filter(free);
  const room = f.slots[b] - jobs.length;
  return {
    title: `${bname(b)} <small>Lv ${lv}</small>`,
    hint: !jobs.length ? (idle.length ? L('แตะฮีโร่ข้างล่าง ให้มาทำงาน', 'Tap a hero below. They will work here.') : L('ตอนนี้ไม่มีฮีโร่ว่าง', 'No hero is free right now.'))
      : jobs.every((j) => j.fill >= 1) ? L('เต็มแล้ว! เก็บเลย', 'It is full. Collect it!') : ready ? L('เก็บได้แล้ว!', 'Something is ready!') : L('พวกเขาทำงานต่อ แม้คุณไม่อยู่', 'They keep working while you are away.'),
    stage: `${house}<div class="ws-row">${jobs.map((j) => spot(j.hero, H.art(j.hero), P.PROP[b], `<b>${FU.resIcon(res)} ${j.ready}</b><span class="bar"><i style="width:${Math.round(j.fill * 100)}%"></i></span><small>${j.fill >= 1 ? L('เต็ม', 'Full') : FU.fmtDur(j.fullIn)}</small>`,
      `<button data-a="farmRecall" data-i="${j.hero}" aria-label="${esc(L(`เรียก ${heroName(F.heroType(j.hero))} กลับ`, `Call ${heroName(F.heroType(j.hero))} back`))}">${L('เรียกกลับ', 'Call back')}</button>`, j.fill >= 1 ? 'full' : '')).join('')}${Array.from({ length: Math.max(0, room) }, (_, i) => freeSpot(i)).join('')}</div>`,
    tray: { t: L('ส่งไปทำงาน', 'Send to work'), cards: others.map((h) => pick(h, `data-a="farmSend" data-i="${b}" data-h="${G.keyOf(h)}" ${room > 0 ? '' : 'disabled'}`)), none: L('ไม่มีฮีโร่ว่าง', 'No free hero') },
    side: `<p class="mk">${FU.resIcon(res)} ${MAKES[b]()}</p>
      <button class="primary big" data-a="farmCollect" data-i="${b}" ${ready ? '' : 'disabled'}>${L('เก็บ', 'Collect')}<span>${FU.resIcon(res)} ${ready}</span></button>
      ${lv < F.maxLvOf(b) ? up(L(`อัปเป็น Lv ${lv + 1}`, `Upgrade to Lv ${lv + 1}`), false) : ''}
      ${lv < F.TABLE_LV ? `<small class="nx">${F.SLOTS[lv] > f.slots[b] ? L(`Lv ${lv + 1}: ที่ทำงาน ${F.SLOTS[lv]} ที่`, `Lv ${lv + 1}: ${F.SLOTS[lv]} places to work`) : L(`Lv ${lv + 1}: เก็บของได้ ${F.STORAGE_H[lv]} ชม.`, `Lv ${lv + 1}: holds ${F.STORAGE_H[lv]} hours of work`)}</small>` : ''}`,
  };
}

function trainingPage(): P.Page {
  const heroes = live();
  const here = G.training({ heroes });
  const others = heroes.filter((h) => h.st > 0 && h.st < G.MAX_STARS && h.at === undefined).sort((a, b) => freeFirst(a, b) || byPower(a, b));
  const idle = others.filter(free);
  const room = G.TRAIN_PLACES - here.length;
  const ready = here.find(G.starReady);
  return {
    title: bname('training'),
    hint: ready ? L(`${nm(ready)} พร้อมแล้ว! แตะเพื่อรับดาว`, `${nm(ready)} is ready. Give them the star!`) : here.length ? L('เลเวล 10 ได้ดาวใหม่ แล้วเริ่มเลเวล 1 อีกครั้ง', 'Level 10 gives a new star. Then it starts again at level 1.') : idle.length ? L('แตะฮีโร่ ให้ไปซ้อมกับหุ่น', 'Tap a hero to train on a dummy.') : others.length ? L('ตอนนี้ไม่มีฮีโร่ว่าง', 'No hero is free right now.') : L('ที่นี่รับฮีโร่ที่มีดาวแล้ว ไปชิงดาวที่สนามประลอง', 'Heroes with a star train here. Win one in the Arena!'),
    stage: `<div class="ws-row">${here.map((h) => {
      const k = G.keyOf(h);
      const up = G.starReady(h);
      return spot(k, H.art(k), P.PROP.training, `${P.starRow(h.st)}${xpBar(h)}<small>${up ? L('พร้อมขึ้นดาว!', 'Star ready!') : L(`ดาวใหม่ใน ${FU.fmtDur(G.trainLeft(h, roster!.speed))}`, `New star in ${FU.fmtDur(G.trainLeft(h, roster!.speed))}`)}</small>`,
        up ? starBtn(h, L('ขึ้นดาว', 'Star up')) : `<button data-a="gtRest" data-i="${k}" aria-label="${esc(L(`ให้ ${nm(h)} หยุดฝึก`, `Stop training ${nm(h)}`))}">${L('หยุด', 'Stop')}</button>`, up ? 'done' : '', levelUp(h));
    }).join('')}${Array.from({ length: room }, (_, i) => freeSpot(i, P.PROP.training)).join('')}</div>`,
    tray: { t: L('ฮีโร่มีดาว', 'Trained heroes'), cards: others.map((h) => pick(h, `data-a="gtTrain" data-i="${G.keyOf(h)}" ${room > 0 ? '' : 'disabled'}`)), none: L('ไม่มีฮีโร่ที่ฝึกได้ตอนนี้', 'No other hero can train now') },
    side: pathHTML(null),
  };
}

function arenaPage(): P.Page {
  const r = roster!;
  const list = rookies().filter((h) => !away(G.keyOf(h))).sort((a, b) => freeFirst(a, b) || a.n - b.n);
  if (chosen && !list.some((h) => G.keyOf(h) === chosen)) chosen = null;
  const run = r.arena;
  const h = run ? r.heroes.find((x) => G.keyOf(x) === run.hero) : list.find((x) => G.keyOf(x) === chosen);
  const name = h ? heroName(h.t) : '';
  return {
    title: bname('arena'),
    hint: run ? L(`${name} รออยู่ สู้ต่อกัน!`, `${name} is waiting. Back to the fight!`) : !list.length ? L('ต้องมีมือใหม่ก่อน ไปที่กิลด์กัน', 'We need a rookie. Let us visit the Guild.') : !h ? L('แตะฮีโร่เพื่อดูวิธีสู้ ใครจะชิงดาวแรก', 'Tap a hero to see how they fight. Who will go?') : !free(h) ? L(`${name} ${status(h)} เรียกกลับก่อนนะ`, `${name} is ${status(h).toLowerCase()}. Call them back first.`) : r.wins ? L(`เอาเลย ${name}!`, `Go, ${name}!`) : L('ครั้งแรกคู่แข่งจะอ่อนกว่าปกติ', 'The first opponents are easier. Good luck!'),
    stage: `<div class="stake w"><b>${L(`ชนะ ${r.showcase ? SHOW_WINS : 10} ไฟต์`, `Win ${r.showcase ? SHOW_WINS : 10} fights`)}</b>${P.starRow(1)}<span>${L('ดาวแรก', 'First star')}</span><span>${L('พรสวรรค์แรก', 'First trait')}</span><span>${L('เก็บ build ไว้ตลอด', 'Keeps the build')}</span></div>
      <div class="podium" id="pd-${h ? `${h.t}-${h.n}` : 'none'}" style="--c:${h ? LINE_COLORS[typeOf(h.t)] : '#8d83c4'}"><div class="pd-h">${h ? H.art(G.keyOf(h)) : '<span class="who">?</span>'}</div><div class="pd-b"></div>${h ? `<b>${esc(name)}</b>` : ''}${run ? `<small>${L(`รอบ ${run.round} · ชนะ ${run.wins}/10`, `Round ${run.round} · ${run.wins}/10 wins`)}</small>` : ''}</div>
      <div class="stake l"><b>${L('หัวใจหมด', 'No hearts left')}</b><i aria-hidden="true">${icon('heart', 30)}</i><span>${L('ฮีโร่หายไปตลอดกาล', 'Gone forever')}</span></div>`,
    tray: run ? undefined : { t: L('มือใหม่', 'Rookies'), cards: list.map((x) => pick(x, `data-a="gtChoose" data-i="${G.keyOf(x)}" aria-pressed="${G.keyOf(x) === chosen}"`, '', G.keyOf(x) === chosen, true)), none: L('ไม่มีมือใหม่', 'No rookies') },
    side: (h ? aboutHTML(h.t, '', ownStats(h)) : '') + (run ? `<button class="primary big" data-a="gtRun">${L('แข่งต่อ', 'Continue')}</button>` : h && !free(h) ? freeBtn(h).replace('"primary"', '"primary big"') : list.length ? `<button class="primary big" data-a="gtStart" ${h ? '' : 'disabled'}>${h ? L(`${name} เข้าแข่ง`, `Enter with ${name}`) : L('เลือกฮีโร่', 'Choose a hero')}</button>` : `<button class="primary big" data-a="goto" data-i="guild">${L('ไปที่กิลด์', 'Go to the Guild')}</button>`),
  };
}

const gainText = (a: Record<G.Stat, number>, b: Record<G.Stat, number>) => G.STATS.map((k) => `${statName(k)} ${a[k]} → ${b[k]}`).join(' · ');
/** the levels last drawn at the Training Ground: a hero who gained one since shows what it gave */
const drawn = new Map<string, { st: number; lv: number }>();
function levelUp(h: G.Hero): string {
  const k = G.keyOf(h);
  const was = drawn.get(k);
  drawn.set(k, { st: h.st, lv: h.lv });
  if (!was || was.st !== h.st || was.lv >= h.lv) return '';
  const a = G.statsOf({ ...h, lv: was.lv });
  const b = G.statsOf(h);
  sfx('pickup');
  return `<div class="lvu" id="lvu-${h.n}-${h.st}-${h.lv}"><b>Lv ${h.lv}!</b>${G.STATS.map((x) => `<span>${STAT_ICON[x]} +${b[x] - a[x]}</span>`).join('')}</div>`;
}

// ---------- the star show ----------
let show: (P.Show & { then?: string }) | null = null;
function starShow(h: G.Hero, then?: string) {
  const t = G.TRAIT_STARS.includes(h.st) ? h.tr[h.tr.length - 1] : null;
  show = {
    id: `${h.t}-${h.n}-${h.st}`, art: H.art(G.keyOf(h)), stars: h.st, then,
    t: h.st === 1 ? L(`${nm(h)} ได้ดาวดวงแรก!`, `${nm(h)} won a first star!`) : L(`${nm(h)} ${h.st} ดาวแล้ว!`, `${nm(h)} has ${h.st} stars!`),
    card: t ? `<small>${L('พรสวรรค์ใหม่', 'New trait')}</small>${traitHTML(t)}<span>${esc(G.TRAITS[t].what())}</span>` : undefined,
    note: gainText(G.statsOf(h.st === 1 ? { ...h, st: 0 } : { ...h, st: h.st - 1, lv: G.MAX_LV }), G.statsOf(h)),
    btn: L('เยี่ยม!', 'Great!'),
  };
  if (then) {
    // the next stop is their page in the Hero Hall, where they get a name
    open = G.keyOf(h);
    lastPage = 'hall';
    naming = true;
  }
  sfx('champion');
}

// ---------- Knight Mochi's lessons: small ones, each at its moment ----------
interface Talk { id: string; lines: string[]; at: number; btn: string; go?: string }
let talk: Talk | null = null;
const say = (id: string, lines: string[], btn: string, go?: string) => { talk = { id, lines, at: 0, btn, go }; };
/** what has just opened, in the order it is told */
const OPENED: [string, () => string[], string][] = [
  ['training', () => [L('ลานฝึกเปิดแล้ว! ฮีโร่ที่มีดาวไปซ้อมกับหุ่นได้', 'The Training Ground is open! Heroes with a star train on dummies there.'), L('เลเวล 10 ได้ดาวใหม่ และดาว 1, 3, 5 ให้พรสวรรค์', 'Level 10 gives a new star. Stars 1, 3 and 5 bring a trait.')], 'training'],
  ['tower', () => [L('หอคอยเปิดแล้ว! ส่งฮีโร่มีดาว 3 ตัวขึ้นไปได้', 'The Tower is open! Send three trained heroes up.'), L('พวกเขาปีนเอง มีบอสทุก 5 ชั้น', 'They climb by themselves. A boss waits on every 5th floor.')], 'tower'],
  ['board', () => [L('กระดานผู้นำเปิดแล้ว ไปดูผู้เล่นคนอื่นได้', 'The Leaderboard is open. See how other players do.')], ''],
  ['hatch', () => [L('คุณได้ไข่! ใส่เครื่องฟักแล้วรอนะ', 'You got an egg! Put it in a machine at the Hatchery.')], 'hatch'],
  ['wardrobe', () => [L('ในไข่มีชุด! แต่งตัวฮีโร่ได้ที่ห้องเปลี่ยนชุด', 'Eggs hold clothes! Try them on in the Dressing Room.')], 'wardrobe'],
  ['market', () => [L('ตลาดเปิดแล้ว! ซื้อและขายฮีโร่ที่มีดาวได้ที่นี่', 'The Market is open! Buy and sell trained heroes there.')], 'market'],
  ['ritual', () => [L('5 ดาว! แท่นพิธีตื่นขึ้นแล้ว', 'Five stars! The Ritual circle woke up.'), L('ที่นั่น ฮีโร่ตัวหนึ่งสละตัวเอง เพื่อมอบพรสวรรค์ให้อีกตัว', 'There, one hero gives up everything to pass a trait to another.')], 'ritual'],
];
/** `map`: no page is open. What opened is told on the map only, never over something the player is doing */
function lesson(map: boolean) {
  const r = roster;
  const f = FU.farm;
  if (talk || show || !r || !f || document.querySelector('.st-root')) return;
  const go = L('ไปกัน', 'Let’s go');
  const sc = showStep();
  if (sc) {
    // a step is told on the map, or at its own place when the player went there first
    if (r.arena) return;
    if (r.runs && !r.wins && !once('lost')) return say('lost', [L('พวกเขาจากไปแล้ว เสียใจด้วยนะ', 'They are gone. I am sorry.'), L('ลองอีกครั้งกับฮีโร่ตัวอื่น', 'Try again with another hero.')], L('ตกลง', 'OK'));
    const here = !map && lastPage === sc.go;
    if (sc.say.length && (map || here) && !once(`s-${sc.id}`)) say(`s-${sc.id}`, sc.say, L('ตกลง', 'OK'));
    return;
  }
  if (!r.got && !once('hello')) return say('hello', [L('สวัสดี! เราคืออัศวินโมจิ', 'Hi! I am Knight Mochi.'), L('คราสมืดทำเมืองเราพัง', 'The Dark Eclipse broke our town.'), L('เราต้องการฮีโร่มาช่วย ไปหาที่กิลด์กัน!', 'We need heroes to fix it. Let us find some at the Guild!')], go, 'guild');
  if (r.runs || r.arena) {
    if (r.arena) return;
    if (!r.wins && !once('lost')) return say('lost', [L('พวกเขาจากไปแล้ว เสียใจด้วยนะ', 'They are gone. I am sorry.'), L('ไม่เป็นไร กิลด์มีฮีโร่ใหม่มาเรื่อยๆ ลองอีกครั้งนะ', 'New heroes keep coming to the Guild. Let us try again.')], L('ตกลง', 'OK'));
    if (!map) return;
    const news = MK.soldNews({ r });
    if (news) return say('sold', news, L('เยี่ยม!', 'Great!'));
    const o = OPENED.find(([b]) => !lockOf(b) && !once(b));
    if (o) say(o[0], o[1](), o[2] ? L('ไปดู', 'Show me') : L('ตกลง', 'OK'), o[2] || undefined);
    return;
  }
  if (r.got >= G.PICKS_MAX && ruined('lumber') && !once('five')) return say('five', [L('ครบ 5 ตัวแล้ว! ตอนนี้ยังมี 0 ดาว', 'Five heroes! They all have 0 stars for now.'), L('แต่ทำงานในเมืองได้แล้ว ไปซ่อมลานตัดไม้กัน', 'They can work already. Let us repair the Lumber Yard.')], go, 'lumber');
  if (f.jobs.lumber.length && !once('yards')) return say('yards', [L('เยี่ยม! พวกเขาตัดไม้ให้ แม้ตอนคุณปิดเกม', 'Good! They cut wood, even while the game is closed.'), L('เหมืองให้แร่ ศาลเจ้าให้คริสตัล มีไม้แล้วค่อยซ่อม', 'The Mine gives ore. The Shrine gives crystal. Repair them when you have wood.'), L('ทีนี้ไปสนามประลองกัน!', 'And now, the Arena!')], go, 'arena');
  if (lastPage === 'arena' && !once('arena')) return say('arena', [L('ฮีโร่ได้ดาวดวงแรกที่นี่', 'Heroes win their first star here.'), L('เลือก skill วางบนช่องหกเหลี่ยม แล้วชนะ 10 ไฟต์', 'Pick skills, place them on hexagons, and win 10 fights.'), L('แต่ถ้าหัวใจหมด ฮีโร่จะหายไปตลอดกาล เลือกให้ดีนะ', 'But if the hearts run out, the hero is gone forever. Choose well!')], L('เข้าใจแล้ว', 'Got it'));
}
/** what lies over the town or a page: the star show first, then Knight Mochi */
function overHTML(map: boolean): string {
  lesson(map);
  return show ? P.showHTML(show) : talk ? P.talkHTML(talk.lines, talk.at, talk.btn) : '';
}
/** the open lesson or show, for the layer stack (Escape and Back go on, like its button) */
export const overKey = () => (show ? `show:${show.id}` : talk ? `talk:${talk.id}` : null);
/** its button. Returns the place to go to, if any */
export function overNext(): string | undefined {
  if (show) {
    const go = show.then;
    show = null;
    return go;
  }
  if (!talk) return;
  if (++talk.at < talk.lines.length) return;
  const { id, go } = talk;
  if (id !== 'sold') mark(id);
  talk = null;
  return go;
}

/** Back from the Arena: fresh heroes and town; a hero who won gets the star show. */
export function backFromArena(then: (page: string | null) => void) {
  const was = roster;
  loadRoster(() => {
    const now = was && roster?.heroes.find((h) => h.st && !was.heroes.some((x) => x.n === h.n && x.st));
    if (now) starShow(now, 'hall');
    then(null);
  });
}

// ---------- buttons ----------
const ERR_TH: Record<string, string> = {
  'no free training place': 'ที่ฝึกเต็มแล้ว', 'not level 10 yet': 'ยังไม่ถึงเลเวล 10', 'no Guild picks left': 'ใช้สิทธิ์เลือกครบแล้ว', 'Hero Hall is full': 'หอฮีโร่เต็มแล้ว', 'finish an Arena run first': 'จบเกมในสนามประลองก่อน 1 ครั้ง',
  'already sold': 'ขายไปแล้ว', 'the price changed': 'ราคาเปลี่ยนแล้ว', 'too many heroes for sale': 'ที่ขายเต็มแล้ว', 'hero is for sale': 'ฮีโร่ตัวนี้วางขายอยู่', 'hero is not for sale': 'ฮีโร่ตัวนี้ไม่ได้วางขาย', 'hero is in the Tower': 'ฮีโร่อยู่ในหอคอย', 'price out of range': 'ตั้งราคานี้ไม่ได้', 'hero already in training': 'ฮีโร่กำลังฝึกอยู่', 'hero is at work': 'ฮีโร่กำลังทำงานอยู่', 'hero already working': 'ฮีโร่กำลังทำงานอยู่', 'hero is in the Arena': 'ฮีโร่อยู่ในสนามประลอง',
};
const errText = (e: unknown) => {
  const m = FU.errText(e);
  return L(ERR_TH[m] ?? m, m);
};
async function op(o: Parameters<typeof api.rosterOp>[1]) {
  const r = await api.rosterOp(M.playerId(), o);
  take(r.roster);
  FU.setFarm(r.farm);
  return r;
}
// ---------- for the Dressing Room (town/roomsUI.ts), which dresses single heroes here ----------
export const nameTag = (key: string): string | undefined => roster?.heroes.find((h) => G.keyOf(h) === key)?.name;
export const firstWear = (key: string): string[] => Object.values(roster?.heroes.find((h) => G.keyOf(h) === key)?.w0 ?? {});
/** the hero to put in front of the mirror, once */
export function toDress(): string | null {
  const k = dressing;
  dressing = null;
  return k;
}
/** a fight stands in the Tower's page: the game shows the Tower scene */
export const towerStage = () => W.stageOn(roster);
export const dress = (hero: string, look: Partial<Record<C.CosSlot, string | null>>) => op({ op: 'wear', hero, look });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || (e.target as HTMLElement).id !== 'gt-name') return;
  e.preventDefault();
  e.stopPropagation();
  document.querySelector<HTMLElement>('[data-a="gtNameOk"]')?.click();
}, true);

/** A button of this town. `goto` = open this place; the string = a toast. */
export async function guildAction(a: string, i: string): Promise<{ goto?: string | null; toast?: string }> {
  switch (a) {
    case 'gtRetry': loadRoster(H.render); void FU.loadFarm(H.render); return {};
    case 'gtTalk': case 'gtShown': return { goto: overNext() };
    case 'gtGo': if (i === SC.RESTART) { location.assign('/showcase'); return {}; } if (i === 'arena' && roster?.arena) { H.startRun(); return {}; } return { goto: i };
    case 'gtTab': tab = i === 'call' ? 'call' : 'pick'; return {};
    case 'gtHero': open = i; naming = false; sfx('pickup'); return {};
    case 'gtName': naming = true; setTimeout(() => document.querySelector<HTMLInputElement>('#gt-name')?.focus(), 60); return {};
    case 'gtDress': dressing = i; return { goto: 'wardrobe' };
    case 'gtSee': lastPage = 'hall'; open = i; naming = false; return { goto: 'hall' };
    case 'gtBack': if (!W.closeSlot()) tab = 'pick'; return {};
    case 'gtArena': chosen = i; return { goto: 'arena' };
    case 'gtChoose': chosen = i; sfx('pickup'); return {};
    case 'gtLook': look = Number(i); sfx('pickup'); return {};
    case 'gtLookCall': lookCall = i; sfx('pickup'); return {};
    case 'gtRun': H.startRun(); return {};
    case 'gtStart': if (chosen) H.startRun(chosen); return {};
    case 'gtSell': MK.setTab('sell'); if (i && MK.pricing() !== i) MK.choose(heroBy(i)); return { goto: 'market' };
    case 'hmTab': MK.setTab(i); return {};
    case 'hmLook': MK.setLook(i); sfx('pickup'); return {};
    case 'hmMine': MK.choose(heroBy(i)); sfx('pickup'); return {};
    case 'hmStep': MK.step(heroBy(MK.pricing() ?? ''), i === '+'); return {};
    case 'hmRetry': MK.load(H.render, true); return {};
    case 'rtHero': RT.tap(i); sfx('pickup'); return {};
    case 'rtPlace': RT.tapPlace(i); return {};
    case 'rtTrait': RT.tapTrait(Number(i)); sfx('pickup'); return {};
    case 'twHero': W.putHero(env(), i); sfx('buy'); return {};
    case 'twSlot': open = W.openSlot(env(), Number(i)); naming = false; sfx('pickup'); return {};
    case 'twBoard': W.staleBoard(); return {};
  }
  try {
    switch (a) {
      case 'gtPick': {
        const lift = P.liftPoster(i);
        await op({ op: 'pick', i: Number(i) });
        look = 0;
        lift();
        sfx('buy');
        return {};
      }
      case 'gtNameOk': {
        await op({ op: 'name', hero: i, name: document.querySelector<HTMLInputElement>('#gt-name')?.value ?? '' });
        naming = false;
        sfx('unlock');
        return {};
      }
      case 'twGo': {
        const team = W.ready(env());
        if (!team) return {};
        sfx('pickup');
        if (!(await W.walkIn(env(), reducedMotion()))) return {};
        try {
          await op({ op: 'climb', team });
          sfx('fight_start');
        } finally {
          W.leave();
          W.walked(env());
        }
        return {};
      }
      case 'twHome': {
        const c = roster?.tower.climb;
        if (!c?.over) return {};
        const { climbed } = await op({ op: 'home' });
        W.leave();
        W.staleBoard();
        if (climbed) show = W.homeShow(env(), c.team, climbed);
        sfx(climbed?.floor ? 'champion' : 'pickup');
        return {};
      }
      case 'hmBuy': {
        const g = MK.good(i);
        if (!g) return {};
        const r = await op({ op: 'buy', id: i, price: g.price });
        MK.take(r.market);
        mark('did-buy');
        const h = heroBy(r.got ?? '');
        if (h) show = MK.boughtShow(menv(), h);
        sfx('champion');
        return {};
      }
      case 'hmSell': MK.take((await op({ op: 'sell', hero: i, price: MK.asked() })).market); MK.choose(undefined); sfx('buy'); return {};
      case 'hmBack': MK.take((await op({ op: 'unsell', hero: i })).market); sfx('drop'); return {};
      case 'rtGo': {
        const o = RT.ready(menv());
        if (!o) return {};
        const gone = nm(heroBy(o.from)!);
        await op({ op: 'ritual', ...o });
        mark('did-ritual');
        sfx('unlock');
        await RT.play(reducedMotion());
        const h = heroBy(o.hero);
        if (h) show = RT.doneShow(menv(), h, o.trait, gone);
        RT.leave();
        sfx('champion');
        return {};
      }
      case 'gtHall': await op({ op: 'hall' }); sfx('unlock'); return {};
      case 'gtTrain': await op({ op: 'train', hero: i }); sfx('drop'); return { goto: 'training' };
      case 'gtRest': await op({ op: 'rest', hero: i }); return {};
      case 'gtStar': {
        await op({ op: 'star', hero: i });
        const h = heroBy(i);
        if (h) starShow(h);
        return {};
      }
      case 'gtCall': {
        const t = (await op({ op: 'call' })).call ?? '';
        show = { id: `call-${t}`, art: H.art(t), t: L(`${heroName(t)} มาที่กิลด์แล้ว!`, `${heroName(t)} came to the Guild!`), note: L('ตอนนี้มีโอกาสเจอพวกเขาเวลาเลือกฮีโร่', 'You can now find them when you pick a hero.'), btn: L('เยี่ยม!', 'Great!') };
        tab = 'pick';
        sfx('champion');
        return {};
      }
    }
  } catch (e) {
    loadRoster(H.render);
    if (a.startsWith('hm')) MK.load(H.render, true);
    return { toast: errText(e) };
  }
  return {};
}
// the climb counts on while its page is open; a floor that is over is asked for at once
setInterval(() => {
  if (document.hidden || !roster?.tower.climb || roster.tower.climb.over || !document.querySelector('#panel > .gp-tower')) return;
  const el = document.querySelector('#tw-left');
  const ms = W.leftNow(roster, gotAt);
  if (ms > 0) { if (el) el.textContent = W.leftText(ms); }
  else if (Date.now() - askedAt > 1500) {
    askedAt = Date.now();
    loadRoster(H.render);
  }
}, 1000);
// the showcase's clock is fast: yards fill and stars get ready while the player looks (a town of hours needs no such tick)
setInterval(() => {
  if (document.hidden || !roster?.showcase || talk || show || naming || !document.querySelector('#panel > .gt') || document.querySelector('#panel .toast, #panel > .gp-hatch, #panel > .gp-wardrobe, .gp-gone')) return;
  if (document.querySelector('#panel > .gp') && lastPage && isYard(lastPage)) void FU.loadFarm(H.render);
  else H.render();
}, 2500);
// training counts on while its page is open
setInterval(() => {
  if (document.hidden || !document.querySelector('#panel > .gp-training') || document.querySelector('#panel .toast')) return;
  if (roster && live().some((h) => h.at !== undefined)) H.render();
}, 4000);
