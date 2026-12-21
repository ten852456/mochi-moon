// Tower screen (v5.1; v2 rules, docs/design/TOWER_MONSTERS.md): today's floors (one monster each), the team in its
// order (front, middle, back, or Auto), the supply rule, counted and practice climbs, the climb log (one fight per
// floor) and the Pure / Fair / Full board. The server runs every climb (src/server/routes/tower.ts); this file shows
// its answer and sends the team.
// Nothing here enters the Arena: Tower teams use Hero Book Saves, Seals and Kit, which never reach a Ranked fight.
import { eggImg, eggName } from '../town/eggs';
import { api, type TowerClimbView, type TowerView, type TowerToken } from '../../app/api';
import type { FloorLoot } from '../../../shared/towerLoot';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { MONSTERS_BY_ID, type MonsterDef, type MoveFx } from '../../../sim/monsters';
import { SKILLS, lineLabel } from '../../../sim/skills';
import { KIT_MULT, MOD_NAME, climb as runClimb, fightSecs, type ModId, type TowerTeam } from '../../../sim/tower';
import type { Build, Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { costHTML, farm } from '../town/farmUI';
import { buildBtn } from '../town/buildView';
import { baseHp, heroFace, hpGear, itemAttr, kitOn, sealOn, towerStatsHTML, kitIcon, kitRef, registerCard, resImg, sealChip, sealIcon, sealLinkChip, supplyIcon, type Card } from '../town/itemCards';
import { ONLY_TOWER, STAT, SUPPLY_NAME, gearPct, gearText, kitFx, kitName, lineWord, linkX, resFacts, ruleFacts, supplyFx, towerGear, type SupplyId } from '../town/itemFacts';
import { setVault, stashHTML, vault } from '../town/vaultUI';
import { ZONES } from '../story/storyData';
import { CRAFT_IDS, type CraftId } from '../../../shared/craft';
import { IMAGES, LINE_COLORS, lineIcon, type LineIconId } from '../../art/assets';
import { icon } from '../../ui/icons';
import { bossPortrait } from './bossPortrait';
import { SLOT_WORD, TIER_COL } from './gearFacts';
import { SLOT_ICON, climbGearHTML, gearRewardChips, gearAction, gearHome, gearOpen, gearScreenHTML, wornOn } from './gearUI';
import { mobPortrait } from './mobArt';
import { towerDropChance } from '../../../sim/cosmetics';
import { TITLE_BY_ID, TOWER_TITLES } from '../../../shared/rank';
import { BOSS_DROPS, DROP_ODDS } from '../../../shared/gear';
import { type MobLook, mobLook } from './mobLooks';

export let tower: TowerView | null = null;
/** the last climb, for this player and game day only */
let last: (TowerClimbView & { pid: string }) | null = null;
let loading: Promise<void> | null = null;
/** the last refresh failed: climbs left may be out of date, so climbing waits for a good refresh */
let stale = false;
/** the team being set up: hero ids front → back (monsters hit the front hero first) */
let pick: string[] = [];
let rule: 'auto' | 'heartsOnly' | 'none' = 'auto';
const take = { ration: 0, spareHeart: 0 };
let busy = false;

const name = (h: string) => HEROES_BY_ID[h]?.name ?? h;
const modName = (m: ModId) => L(MOD_NAME[m].th, MOD_NAME[m].en);
const mon = (id: string): MonsterDef | undefined => MONSTERS_BY_ID[id];
/** the look of a floor's monster: on one of today's floors, or on a floor of a climb (`of`: its log) */
const lookOn = (f: { n: number; monster: string }, of?: TowerClimbView): MobLook => mobLook(f.monster, f.n, of ? of.climb.floors : (tower?.floors ?? []));
const monName = (k: MobLook) => L(k.name.th, k.name.en);
/** the monster's small portrait, a boss's too (the emoji is only for a monster without art) */
const monIcon = (k: MobLook) => {
  const src = mobPortrait(k.id, k.v) || bossPortrait(k.id);
  return src ? `<img class="tw-mimg" src="${src}" alt="">` : esc(mon(k.id)?.look.icon ?? '?');
};
/** whose family it is: what a player learned about one look holds for the others (bosses: none) */
const familyText = (k: MobLook) => (k.family ? L(`ตระกูล${k.family.th}`, `${k.family.en} family`) : '');
const KIND: Record<MonsterDef['kind'], [string, string]> = { normal: ['', ''], mini: ['บอสย่อย', 'mini boss'], grand: ['บอสใหญ่', 'grand boss'] };
const TARGET: Record<string, [string, string]> = { front: ['ตัวหน้า', 'front'], back: ['ตัวหลัง', 'back'], all: ['ทุกตัว', 'all'] };
const MOD_TIP: Record<ModId, [string, string]> = {
  armored: ['ตีตรงเบาลง 25% · ไฟ/พิษเข้าเต็ม', 'direct hits deal 25% less · burn and poison pass'],
  evasive: ['หลบได้ 3 ครั้งแรก · ไฟ/พิษหลบไม่ได้', 'dodges the first 3 hits · burn and poison cannot be dodged'],
  regenerating: ['ฟื้นเลือด 1.5% ทุกวินาที · พิษลดการฟื้น', 'heals 1.5% a second · poison cuts it'],
  frenzied: ['เร็วขึ้น 30% ทั้งไฟต์ · แช่แข็งหยุดได้', '30% faster all fight · freezes answer it'],
  juggernaut: ['เลือด ×1.5 ตีเบาลง', 'HP ×1.5, hits softer'],
  glass: ['เลือด ×0.65 ตีแรงขึ้น', 'HP ×0.65, hits harder'],
  purifying: ['ไฟและพิษเข้าครึ่งเดียว', 'burn and poison deal half'],
  crumbling: ['ความล้าเริ่มที่ 8 วิ · ทีมช้าหมดเวลา', 'fatigue from 8 s · slow teams run out of time'],
};

/**
 * Fetch the Tower page. A call while one is in flight waits for it; `fresh` (after a climb) then asks again, so the
 * answer is never older than the climb.
 */
export function loadTower(onDone?: () => void, fresh = false): Promise<void> {
  if (loading) return loading.then(() => (fresh ? loadTower(onDone) : onDone?.()));
  const pid = M.playerId();
  loading = api
    .tower(pid)
    .then((t) => {
      if (pid !== M.playerId()) return; // another player now: drop the answer
      tower = t;
      stale = false;
    })
    .catch((e) => {
      console.warn('[tower] the Tower page could not be read:', e);
      stale = true; // the panel offers a retry and keeps climbing off
    })
    .finally(() => {
      loading = null;
      onDone?.();
    });
  return loading;
}

/** drop picks and supply counts the latest farm / store data no longer allows, and an old player's or day's result */
function reconcile() {
  if (!vault || !farm) return; // not loaded yet: keep the picks until the real data is here
  const r = roster();
  pick = pick.filter((h) => r.includes(h));
  const have = vault?.supplies ?? { ration: 0, spareHeart: 0 };
  const max = tower?.rules.supplyMax ?? 2;
  take.ration = Math.max(0, Math.min(take.ration, have.ration, max));
  take.spareHeart = Math.max(0, Math.min(take.spareHeart, have.spareHeart, max));
  if (last && (last.pid !== M.playerId() || (tower && last.day !== tower.day))) last = null;
}

/** owned heroes with a Hero Book Save: the Tower roster */
function roster(): string[] {
  const owned = farm?.owned ?? [];
  return Object.keys(vault?.saves ?? {}).filter((h) => owned.includes(h));
}
/** how many heroes can climb now (a counted or practice climb needs 3); null while the store or the farm is not in */
export const towerTeamSize = (): number | null => (vault && farm ? roster().length : null);
/** heroes with a Save the player does not own (played from the free rotation or a Ranked offer): not in the Tower */
function unownedSaves(): string[] {
  const owned = farm?.owned ?? [];
  return farm ? Object.keys(vault?.saves ?? {}).filter((h) => !owned.includes(h)) : [];
}
/** those heroes greyed out, and why: without this they just vanish from the Tower (owner 2026-12-03) */
function unownedHTML(): string {
  const u = unownedSaves();
  if (!u.length) return '';
  const why = L('มี build แล้ว แต่ยังไม่ได้รับเป็นฮีโร่ของเรา (เล่นจากฮีโร่หมุนเวียนหรือข้อเสนอแรงค์): รับที่หอฮีโร่ก่อน แล้วจะใช้ในหอเวทได้', 'Has a build, but you do not own this hero yet (played from the free rotation or a Ranked offer): adopt it in the Hero Hall to use it in the Tower');
  const heroes = u
    .map((h) => `<button class="tw-bench-h tw-unowned" disabled title="${esc(why)}" aria-label="${esc(`${name(h)}: ${why}`)}">${heroFace(h)}<span><b>${esc(name(h))}</b><small>🔒 ${L('ยังไม่ได้รับ', 'not owned yet')}</small></span></button>`)
    .join('');
  return `<p class="tw-sub">${why}</p><div class="tw-bench">${heroes}</div>`;
}

/** lines that hold the front well (shields, heals, thorns, dodge): Auto puts one of them in front */
const FRONT_LINES = new Set<string>(['shield', 'heal', 'poison', 'dodge']);
/** Auto preset: the 3 best Saves (most wins), a sturdy hero in front, auto supplies */
function autoTeam() {
  autoDone = true;
  const r = roster().sort((a, b) => (vault!.saves[b].wins - vault!.saves[a].wins) || (a < b ? -1 : 1)).slice(0, 3);
  const tank = r.findIndex((h) => FRONT_LINES.has(HEROES_BY_ID[h]?.line ?? ''));
  pick = tank > 0 ? [r[tank], ...r.filter((_, i) => i !== tank)] : r;
  rule = 'auto';
  take.ration = Math.min(2, vault?.supplies?.ration ?? 0);
  take.spareHeart = Math.min(2, vault?.supplies?.spareHeart ?? 0);
}

// ---------- look (a game-style panel, styles/tower.css; design notes: docs/design/TOWER_UX.md) ----------

type TowerTab = 'climb' | 'floors' | 'gear' | 'board';
let tab: TowerTab = 'climb';
/** the result of the last climb is on the screen (step 4) instead of the team (steps 1-3) */
let showResult = false;
/** the team slot a tap on a bench hero replaces (a full team) */
let slot = -1;
/** Auto filled the team once: after that an empty team stays empty (Remove all, or ✕ on each) */
let autoDone = false;

// ---------- drag and drop (mouse): a hero onto a team slot (swap / put in), or a team hero onto the bench (out) ----------
let redraw: () => void = () => {};
/** ui.ts gives its render, for the changes made by a drop (they come from drag events, not an action) */
export const onTeamChange = (fn: () => void) => {
  redraw = fn;
};
let dragH = '';
/** a hero dropped on team slot `n` (0 front): a team hero swaps places, a bench hero goes in (replacing whoever is there) */
function dropOnSlot(h: string, n: number) {
  const at = pick.indexOf(h);
  const next = [...pick];
  if (at >= 0) {
    if (n >= next.length) next.push(...next.splice(at, 1));
    else [next[at], next[n]] = [next[n], next[at]];
  } else if (n < next.length) next[n] = h;
  else if (next.length < 3) next.push(h);
  pick = next;
  slot = -1;
}
let dragBound = false;
function bindTeamDrag() {
  if (dragBound) return;
  dragBound = true;
  const zone = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('.tw [data-drop-slot], .tw [data-drop-bench]') ?? null;
  const clear = () => document.querySelectorAll('.tw .drop-on, .tw .drag-src').forEach((x) => x.classList.remove('drop-on', 'drag-src'));
  document.addEventListener('dragstart', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('.tw [data-drag-h]');
    if (!el) return;
    dragH = el.dataset.dragH ?? '';
    e.dataTransfer?.setData('text/plain', dragH);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    el.classList.add('drag-src');
    el.closest('.tw')?.classList.add('tw-dragging');
  });
  document.addEventListener('dragover', (e) => {
    const z = dragH ? zone(e) : null;
    if (!z) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (!z.classList.contains('drop-on')) {
      document.querySelectorAll('.tw .drop-on').forEach((x) => x.classList.remove('drop-on'));
      z.classList.add('drop-on');
    }
  });
  document.addEventListener('drop', (e) => {
    const z = dragH ? zone(e) : null;
    if (!z) return;
    e.preventDefault();
    if (z.dataset.dropSlot !== undefined) dropOnSlot(dragH, Number(z.dataset.dropSlot));
    else pick = pick.filter((x) => x !== dragH);
    dragH = '';
    redraw();
  });
  document.addEventListener('dragend', () => {
    dragH = '';
    clear();
    document.querySelectorAll('.tw-dragging').forEach((x) => x.classList.remove('tw-dragging'));
  });
}

const lineOf = (h: string) => (HEROES_BY_ID[h]?.line ?? 'none') as Line;
const lineImg = (l: string) => `<img class="tw-lic" src="${lineIcon(l as LineIconId)}" alt="">`;
const lineChip = (l: Line, cls = '') => `<span class="tw-ln${cls ? ` ${cls}` : ''}" style="--c:${LINE_COLORS[l]}">${lineImg(l)}${esc(lineWord(l))}</span>`;
const pct = (a: number, b: number) => `${Math.round((100 * Math.max(0, a)) / Math.max(1, b))}%`;
const zoneOf = (n: number) => ZONES[Math.min(ZONES.length - 1, Math.floor((n - 1) / 5))];

/** the lines a team's builds deal with: each hero's own line and its skills' lines */
function linesOf(builds: (Build | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const b of builds) {
    if (!b) continue;
    out.add(lineOf(b.hero));
    for (const s of b.skills) out.add(SKILLS[s.id]?.line ?? 'none');
  }
  return out;
}
const pickLines = () => linesOf(pick.map((h) => vault?.saves[h]?.build));

function headHTML(t: TowerView) {
  const r = (id: string, ic: string, th: string, en: string) => `<span class="tw-rule"${itemAttr(`rule:${id}`)}><i>${icon(ic)}</i>${L(th, en)}</span>`;
  const best = t.board.mine ? Math.floor(Math.max(t.board.mine.pure, t.board.mine.fair) / 1e6) : 0;
  return `<div class="tw-head">
    <div class="tw-title"><img class="tw-crest" src="${IMAGES.tdTower}" alt=""><div><small>${L(`${t.rules.floors} ชั้น · มอนสเตอร์ชุดเดียวกันทุกคนในวันนี้`, `${t.rules.floors} floors · the same monsters for everyone today`)}</small>${best ? `<b>${L(`สูงสุดของคุณ F${best}`, `Your best F${best}`)}</b>` : `<b>${L('ปีนให้สูงที่สุด', 'Climb as high as you can')}</b>`}</div></div>
    <div class="tw-tickets">
      <span class="tw-ticket gold"${itemAttr('rule:counted')}><img src="${IMAGES.ticket}" alt=""><span><small>${L('ปีนนับผล', 'Counted')}</small><b>${t.left.counted}<small>/${t.left.bankMax}</small></b></span></span>
      <span class="tw-ticket"${itemAttr('rule:practice')}><span><small>${L('ฝึก', 'Practice')}</small><b>${t.left.practice}</b></span></span>
    </div>
    <div class="tw-rules" aria-label="${esc(L('กติกา', 'Rules'))}">
      ${r('front', 'shield', 'ตัวหน้าโดนก่อน', 'Front is hit first')}
      ${r('weak', 'target', 'จุดอ่อน', 'Weak lines')}
      ${r('stagger', 'boom', 'เสียหลัก', 'Stagger')}
      ${r('carry', 'heart', 'เลือดติดตัว', 'HP carries')}
      ${r('share', 'heal', 'แบ่งฮีล', 'Shared heals')}
      ${r('fatigue', 'clock', 'ความล้า', 'Fatigue')}
    </div>
  </div>`;
}

function tabsHTML() {
  const tb = (id: TowerTab, ic: string, th: string, en: string) =>
    `<button class="tw-tab tw-t-${id}${tab === id ? ' on' : ''}" role="tab" aria-selected="${tab === id}" data-a="towerTab" data-i="${id}">${icon(ic)}<span>${L(th, en)}</span></button>`;
  return `<div class="tw-tabs" role="tablist">${tb('climb', 'swords', 'ปีน', 'Climb')}${tb('floors', 'flag', 'ชั้นวันนี้', 'Floors')}${tb('gear', 'shield', 'ของ', 'Gear')}${tb('board', 'trophy', 'กระดาน', 'Board')}</div>`;
}

// ---------- today's floors ----------
/** effects of a move, in words */
function moveWords(x: MoveFx): string {
  const w = [
    x.hit ? (x.times && x.times > 1 ? L(`ตี ×${x.times}`, `hits ×${x.times}`) : L('ตี', 'hits')) : '',
    x.burn ? L('ติดไฟ', 'burns') : '', x.poison ? L('พิษ', 'poisons') : '', x.freeze ? L('แช่แข็ง', 'freezes') : '', x.slow ? L('ช้าลง', 'slows') : '',
    x.shield ? L('ได้โล่', 'gains a shield') : '', x.heal ? L('ฟื้นเลือด', 'heals') : '', x.thorns ? L('หนาม', 'thorns') : '', x.addTimes ? L('ตีหลายครั้งขึ้น', 'more hits') : '',
  ];
  return w.filter(Boolean).join(L(' + ', ' + '));
}
/** a move that only helps the monster has no one to hit */
const selfOnly = (x: MoveFx) => !x.hit && !x.burn && !x.poison && !x.freeze && !x.slow;
const targetWord = (x: MoveFx) => (selfOnly(x) ? L('ตัวเอง', 'itself') : L(TARGET[x.target][0], TARGET[x.target][1]));

/** weak lines with ✓ / ✗ for what the team brings, then the resisted lines */
function matchHTML(m: MonsterDef, have: Set<string> | null): string {
  const weak = m.weak.map((l) => `${lineChip(l, have ? (have.has(l) ? 'ok' : 'no') : '')}`).join('');
  const res = m.resist.map((l) => lineChip(l, 'res')).join('');
  return `<div class="tw-match"><span>${L('จุดอ่อน', 'Weak to')}</span>${weak}</div><div class="tw-match"><span>${L('ต้าน', 'Resists')}</span>${res}</div>`;
}
registerCard('floor', ([n]): Card | null => {
  const f = tower?.floors.find((x) => x.n === Number(n));
  const m = f && mon(f.monster);
  if (!f || !m) return null;
  const k = lookOn(f);
  const z = zoneOf(f.n);
  const have = pick.length ? pickLines() : null;
  const hit = have && m.weak.some((l) => have.has(l));
  const moves = [
    ...m.moves.map((x) => `${L(x.name.th, x.name.en)}: ${moveWords(x)} → ${targetWord(x)} (${L(`ทุก ${x.cd} วิ`, `every ${x.cd} s`)})`),
    ...(m.ults ?? []).map((u) => {
      const when = u.kind === 'timed' ? L(`ทุก ${u.cd} วิ · ทำให้เสียหลักตอนชาร์จ = ขัดได้`, `every ${u.cd} s · stagger it while it charges to stop it`) : L(`เมื่อเลือดเหลือ ${(u.at ?? []).map((a) => `${Math.round(a * 100)}%`).join(', ')} · ขัดไม่ได้`, `at ${(u.at ?? []).map((a) => `${Math.round(a * 100)}%`).join(', ')} HP · cannot be stopped`);
      return `⚡ ${L(u.name.th, u.name.en)}: ${moveWords(u)} → ${targetWord(u)} (${when})`;
    }),
  ];
  return {
    name: monName(k),
    icon: `<span class="tw-cmon" aria-hidden="true">${monIcon(k)}</span>`,
    color: z.accent,
    sub: `F${f.n} · ${L(z.name.th, z.name.en)} · ${f.kind === 'normal' ? familyText(k) : L(KIND[f.kind][0], KIND[f.kind][1])}`,
    does: moves,
    extra: `${matchHTML(m, have)}${have ? `<p class="tw-cover ${hit ? 'ok' : 'no'}">${hit ? L('ทีมนี้มีสายที่มันแพ้ทาง', 'This team has a line it is weak to') : L('ทีมนี้ไม่มีสายที่มันแพ้ทาง', 'This team has no line it is weak to')}</p>` : ''}${f.mods.map((x) => `<p class="tw-modline"><b>${esc(modName(x))}</b> ${esc(L(MOD_TIP[x][0], MOD_TIP[x][1]))}</p>`).join('')}`,
  };
});

/**
 * What beating a zone's boss pays, at the top of its zone: the season's first clear (a title, Moonstone on F10 and F20)
 * and every counted climb (a chance at a Boss egg, the zone's ore, equipment when it is on, F20's weekly Moonstone).
 * The lowest boss not beaten this season is the next goal; a beaten one shows its first-clear prizes as taken.
 */
function prizeHTML(t: TowerView, z: (typeof ZONES)[number], next: boolean) {
  const n = z.bossFloor;
  const got = t.firstClears.includes(n);
  const boss = MONSTERS_BY_ID[z.boss];
  // a chip opens its item's card (ref) or, without one, shows a plain tooltip
  const chip = (ic: string, text: string, tip: string, cls = '', color = '', ref = '') =>
    `<span class="tw-pz-chip${cls ? ` ${cls}` : ''}"${color ? ` style="--c:${color}"` : ''}${ref ? itemAttr(ref) : ` title="${esc(tip)}"`}>${ic}<b>${text}</b></span>`;
  // the season's first clear
  const first: string[] = [];
  const title = TOWER_TITLES.find(([f]) => f === n)?.[1];
  const td = title ? TITLE_BY_ID[title] : null;
  if (td) first.push(chip(icon('crown'), esc(L(td.name.th, td.name.en)), L('ฉายาใหม่ ใส่โชว์ในโปรไฟล์และกระดานได้', 'a new title to wear on your profile and the board'), 'title', td.color, `title:${title}`));
  if (t.rules.firstClearMoon.includes(n)) first.push(chip(resImg('moonstone'), L('หินจันทร์ ×1', 'Moonstone ×1'), L('ครั้งแรกในซีซั่นนี้ ไม่นับเพดานรายสัปดาห์', 'first time this season, outside the weekly cap'), 'moon', '', 'res:moonstone'));
  // every counted climb that beats it
  const every: string[] = [];
  if (n === t.rules.moonFloor) every.push(chip(resImg('moonstone'), L('หินจันทร์ทุกสัปดาห์', 'Moonstone every week'), L(`ผ่าน F${n} ในการปีนนับผล ได้ 1 ก้อนต่อสัปดาห์`, `clear F${n} in a counted climb: 1 a week`), 'moon', '', 'res:moonstone'));
  const egg = Math.round(towerDropChance(n, true) * 100);
  every.push(chip(eggImg('boss', 'tw-pz-egg'), L(`ไข่บอส ${egg}%`, `Boss egg ${egg}%`), L('ไข่บอสออกชุดหายากบ่อยกว่าไข่อื่น', 'Boss eggs hatch rare looks more often than other eggs'), 'egg', '', 'egg:boss'));
  const ore = Math.max(0, Math.min(n, t.rules.oreFloors) - (z.floor - 1)) * t.rules.orePerFloor;
  if (ore) every.push(chip(resImg('ore'), L(`แร่ +${ore}`, `Ore +${ore}`), L(`แร่ ${t.rules.orePerFloor} ต่อชั้น ชั้น ${z.floor}-${Math.min(n, t.rules.oreFloors)}`, `${t.rules.orePerFloor} ore a floor, F${z.floor}-${Math.min(n, t.rules.oreFloors)}`), 'ore', '', 'res:ore'));
  // chain: a little stardust for every floor of the zone (its monsters, then the boss)
  if (t.rules.dust) {
    const [per, boss] = t.rules.dust;
    const dust = (n - z.floor) * per + boss;
    every.push(chip(resImg('stardust'), L(`ผงดาว +${dust}`, `Stardust +${dust}`), L(`ผงดาว ${per} ต่อชั้น บอส ${boss} ชั้น ${z.floor}-${n}`, `${per} stardust a floor, ${boss} for the boss, F${z.floor}-${n}`), 'ore', '', 'res:stardust'));
  }
  const d = BOSS_DROPS[n];
  if (gearOpen() && d) {
    const what = d.slot ? SLOT_WORD[d.slot]() : L('อุปกรณ์เลือกเอง', 'gear of your choice');
    every.push(chip(d.slot ? SLOT_ICON[d.slot] : icon('shield'), `${what} T${d.tiers[0]}-T${d.tiers[1]}`, L(`โอกาส ${Math.round(DROP_ODDS * 100)}% · ได้แน่ทุก ${d.sure} ครั้งที่ผ่าน`, `${Math.round(DROP_ODDS * 100)}% chance · sure every ${d.sure} clears`), 'gear', TIER_COL[d.tiers[1]]));
  }
  const tag = got
    ? `<span class="tw-pz-tag got">${icon('check')} ${L('ผ่านแล้วซีซั่นนี้', 'cleared this season')}</span>`
    : next
      ? `<span class="tw-pz-tag next">${icon('target')} ${L('เป้าหมายต่อไป', 'next goal')}</span>`
      : '';
  return `<div class="tw-prize${got ? ' got' : ''}${next ? ' next' : ''}">
    <span class="tw-pz-boss"><img src="${bossPortrait(z.boss, 112)}" alt="" draggable="false"></span>
    <div class="tw-pz-body">
      <div class="tw-pz-head"><b>${L(`ชนะ ${boss ? esc(L(boss.name.th, boss.name.en)) : 'บอส'} · F${n}`, `Beat ${boss ? esc(L(boss.name.th, boss.name.en)) : 'the boss'} · F${n}`)}</b>${tag}</div>
      ${first.length ? `<div class="tw-pz-row first"><small>${L('ครั้งแรกในซีซั่น', 'First clear')}</small>${first.join('')}</div>` : ''}
      <div class="tw-pz-row"><small>${L('ทุกครั้งที่ผ่าน', 'Every clear')}</small>${every.join('')}</div>
    </div>
  </div>`;
}

/** today's floors by zone, the top zone first: F1 at the bottom, the boss at the end of each zone */
function floorsHTML(t: TowerView) {
  const tile = (f: TowerView['floors'][number]) => {
    const m = mon(f.monster);
    const done = last?.climb.floors.find((x) => x.n === f.n);
    const st = done ? (done.cleared ? ' t-clear' : ' t-lost') : '';
    const boss = f.kind !== 'normal';
    const k = lookOn(f);
    const label = `F${f.n} ${monName(k)}`;
    return `<div class="tw-floor${boss ? ` t-boss t-${f.kind}` : ''}${st}"${itemAttr(`floor:${f.n}`)} aria-label="${esc(label)}">
      <span class="tw-fn">F${f.n}</span>${boss ? `<span class="tw-crown">${icon('crown')}</span>` : ''}
      <span class="tw-mon">${monIcon(k)}</span>
      <span class="tw-mname">${esc(monName(k))}</span>
      ${m ? `<span class="tw-wk">${m.weak.map(lineImg).join('')}</span>` : ''}
      ${f.mods.length ? `<span class="tw-mods">${f.mods.map((x) => `<span class="tw-mod">${esc(modName(x))}</span>`).join('')}</span>` : ''}
      ${done ? `<span class="tw-st">${done.cleared ? '✓' : '✗'}</span>` : ''}
    </div>`;
  };
  const nextGoal = ZONES.find((z) => !t.firstClears.includes(z.bossFloor))?.bossFloor;
  const zones = [...ZONES].reverse().map((z) => {
    const fs = t.floors.filter((f) => f.n >= z.floor && f.n < z.floor + 5);
    return `<div class="tw-zone" style="--z:${z.accent}"><div class="tw-zh"><b>${esc(L(z.name.th, z.name.en))}</b><small>${esc(L(z.tag.th, z.tag.en))}</small></div>${prizeHTML(t, z, z.bossFloor === nextGoal)}<div class="tw-row">${fs.map(tile).join('')}</div></div>`;
  });
  return `<section class="tw-box tw-map"><h4>${L('ชั้นของวันนี้', "Today's floors")} <small>${L('แตะชั้นเพื่อดูท่าและจุดอ่อน', 'tap a floor for its moves and weak lines')}</small></h4>
    <div class="tw-tower">${zones.join('')}</div></section>`;
}

// ---------- step 1: the team ----------
const POS: ['front' | 'middle' | 'back', string, string][] = [
  ['front', 'หน้า', 'FRONT'],
  ['middle', 'กลาง', 'MIDDLE'],
  ['back', 'หลัง', 'BACK'],
];
/** who gets hit in this place today, with numbers from today's monsters */
function posHint(i: number, t: TowerView): string {
  const on = (tg: 'front' | 'back' | 'all') => t.floors.filter((f) => [...(mon(f.monster)?.moves ?? []), ...(mon(f.monster)?.ults ?? [])].some((x) => x.target === tg && !selfOnly(x))).length;
  if (i === 0) return L('โดนตีก่อนทุกชั้น', 'hit first on every floor');
  if (i === 1) return L(`โดนเฉพาะท่าตีทุกตัว (${on('all')} ชั้น)`, `only moves on all (${on('all')} floors)`);
  return L(`โดนท่าตีหลัง ${on('back')} ชั้น`, `back attacks on ${on('back')} floors`);
}

/** no team of 3 yet: what the Tower needs and how to get it */
function needHTML(): string {
  const r = roster();
  const dots = [0, 1, 2].map((i) => `<span class="tw-need${r[i] ? ' on' : ''}">${r[i] ? heroFace(r[i]) : '<b>?</b>'}<small>${r[i] ? esc(name(r[i])) : L('ยังไม่มี', 'empty')}</small></span>`).join('');
  return `<div class="tw-box tw-lock"><b>${L(`ทีมหอเวท ${r.length}/3`, `Tower team ${r.length}/3`)}</b><div class="tw-needs">${dots}</div>
    <p class="small">${L('ต้องมีฮีโร่ 3 ตัวที่มี build ในสมุดฮีโร่: เล่นรอบในสนามประลองให้จบ แล้วกดเก็บ build', 'You need 3 heroes with a Hero Book Save: finish Arena runs and keep their builds')}</p>${unownedHTML()}</div>`;
}

function teamHTML(t: TowerView) {
  if (!vault || !farm) return `<div class="tw-box"><p class="muted">${L('กำลังโหลดสมุดฮีโร่…', 'Loading your Hero Book…')}</p></div>`;
  const r = roster();
  if (r.length < 3) return needHTML();
  if (!pick.length && !autoDone) autoTeam();
  bindTeamDrag();
  const cards = [0, 1, 2]
    .map((i) => {
      const [pid, pth, pen] = POS[i];
      const h = pick[i];
      const pos = `<span class="tw-pos"${itemAttr(`rule:${pid}`)}>${L(pth, pen)}</span>`;
      if (!h) return `<div class="tw-card empty" data-drop-slot="${i}">${pos}<span class="tw-plus">＋</span><small>${L('เลือกหรือลากฮีโร่จากด้านล่าง', 'pick or drag a hero from below')}</small></div>`;
      const s = sealOn(h);
      const k = kitOn(h);
      const l = lineOf(h);
      const move = (d: number, label: string, title: string) =>
        `<button class="tw-ib" data-a="towerMove" data-h="${esc(h)}" data-n="${d}" aria-label="${esc(title)}" ${i + d < 0 || i + d >= pick.length ? 'disabled' : ''}>${label}</button>`;
      return `<div class="tw-card${slot === i ? ' sel' : ''}" style="--pa:var(--p-${l})" draggable="true" data-drag-h="${esc(h)}" data-drop-slot="${i}">
        ${pos}
        <button class="tw-ib x" data-a="towerPick" data-h="${esc(h)}" aria-label="${esc(L(`เอา${name(h)}ออก`, `Remove ${name(h)}`))}">✕</button>
        <button class="tw-who" data-a="towerSlot" data-n="${i}" aria-pressed="${slot === i}" aria-label="${esc(L(`เปลี่ยน${name(h)}`, `Swap ${name(h)}`))}">${heroFace(h)}<b class="tw-name">${esc(name(h))}</b><span class="tw-line">${lineImg(l)}${esc(lineWord(l))}</span></button>
        ${buildBtn(h)}
        ${towerStatsHTML(h)}
        <span class="tw-gear">${s ? sealChip(s) + sealLinkChip(vault?.saves[h]?.build, s.line) : `<button class="tw-slot" data-a="towerTab" data-i="gear" data-h="${h}">＋ ${L('ตรา', 'Seal')}</button>`}${gearOpen() ? (['weapon', 'armour', 'charm'] as const).map((sl) => { const g = wornOn(h, sl); return g ? `<span class="it-chip" style="--c:${TIER_COL[g.tier]}">${SLOT_ICON[sl]}<b>T${g.tier}</b></span>` : `<button class="tw-slot" data-a="towerTab" data-i="gear" data-h="${h}" data-s="${sl}">＋ ${SLOT_WORD[sl]()}</button>`; }).join('') : k ? `<span class="it-chip"${itemAttr(kitRef(k))} style="--c:#ffd572">${kitIcon(k.tier)}<b>T${k.tier}</b></span>` : `<button class="tw-slot" data-a="towerTab" data-i="gear" data-h="${h}">＋ Kit</button>`}</span>
        <small class="tw-hint">${posHint(i, t)}</small>
        <span class="tw-ctl">${move(-1, '◀', L('ไปข้างหน้า', 'Move forward'))}${move(1, '▶', L('ไปข้างหลัง', 'Move back'))}</span>
      </div>`;
    })
    .join('');
  const bench = r
    .filter((h) => !pick.includes(h))
    .map((h) => {
      const l = lineOf(h);
      const hp = baseHp(h);
      return `<button class="tw-bench-h" style="--pa:var(--p-${l})" data-a="towerPick" data-h="${esc(h)}" draggable="true" data-drag-h="${esc(h)}">${heroFace(h)}<span><b>${esc(name(h))}</b><small>${lineImg(l)}${esc(lineWord(l))}${hp ? ` · ${icon('heart')}${gearText(hp, hpGear(h))}` : ''}</small></span></button>`;
    })
    .join('');
  const tip = slot >= 0 ? L(`แตะฮีโร่ด้านล่างเพื่อใส่แทน${name(pick[slot] ?? '')}`, `Tap a hero below to replace ${name(pick[slot] ?? '')}`) : pick.length < 3 ? L('แตะฮีโร่เพื่อใส่ทีม', 'Tap a hero to add it') : L('ตัวสำรอง: แตะตัวในทีมก่อน แล้วแตะตัวที่จะใส่แทน', 'Bench: tap a team hero, then the one to put in its place');
  return `<section class="tw-box tw-step"><h4><span class="tw-num">1</span>${L('จัดทีมและลำดับ', 'Team and order')} <span class="tw-hbtns"><button class="small danger" data-a="towerClear" ${pick.length ? '' : 'disabled'}>✕ ${L('เอาออกทั้งหมด', 'Remove all')}</button><button class="small" data-a="towerAuto" data-key="a">${icon('sparkle')} ${L('จัดให้', 'Auto')}</button></span></h4>
    <div class="tw-cards">${cards}</div>
    ${pick.length < 3 ? `<p class="tw-need3" role="status">${L(`ต้องมีฮีโร่อย่างน้อย 3 ตัวจึงจะปีนต่อได้ (ตอนนี้ ${pick.length}/3)`, `You need at least 3 heroes to continue (${pick.length}/3 now)`)}</p>` : ''}
    ${bench ? `<p class="tw-sub">${tip} · ${L('ลากวางได้: ลากสลับที่ในทีม หรือลากลงตัวสำรองเพื่อเอาออก', 'Drag and drop works too: swap places in the team, or drag a team hero to the bench to take it out')}</p><div class="tw-bench" data-drop-bench>${bench}</div>` : ''}
    ${unownedHTML()}
  </section>`;
}

// ---------- step 2: supplies ----------
const RULE_HELP: Record<'auto' | 'heartsOnly' | 'none', [string, string]> = {
  auto: ['ใช้ข้าวปั้นและหัวใจเองเมื่อจำเป็น', 'Rations and Hearts are used when needed'],
  heartsOnly: ['เก็บข้าวปั้นไว้ ใช้หัวใจเมื่อทีมล้มหมดเท่านั้น', 'Keep the Rations; a Heart only when the whole team falls'],
  none: ['ไม่ใช้ของเลย (ชั้นที่ไม่ใช้ของนับให้ตราทอง)', 'Use nothing (floors without supplies count for the Gold Seal)'],
};

function suppliesHTML(t: TowerView) {
  if (!vault || !farm || roster().length < 3) return '';
  const have = vault.supplies ?? { ration: 0, spareHeart: 0 };
  const item = (k: SupplyId) => {
    const max = Math.min(t.rules.supplyMax, have[k]);
    return `<div class="tw-item"><span class="tw-icon"${itemAttr(`supply:${k}`)}>${supplyIcon(k)}</span><span class="tw-itxt"><b>${SUPPLY_NAME[k]()} <small>${L(`มี ${have[k]}`, `have ${have[k]}`)}</small></b><small>${supplyFx(k)}</small></span>
      ${have[k] ? `<span class="tw-count"><button class="tw-ib" data-a="towerTake" data-i="${k}" data-n="-1" aria-label="−" ${take[k] ? '' : 'disabled'}>−</button><b>${take[k]}</b><button class="tw-ib" data-a="towerTake" data-i="${k}" data-n="1" aria-label="+" ${take[k] < max ? '' : 'disabled'}>+</button></span>` : `<button class="small" data-a="towerTab" data-i="gear">${L('ทำเพิ่ม', 'Make one')}</button>`}</div>`;
  };
  const seg = (v: 'auto' | 'heartsOnly' | 'none', th: string, en: string) => `<button class="${v === rule ? 'on' : ''}" aria-pressed="${v === rule}" data-a="towerRule" data-i="${v}">${L(th, en)}</button>`;
  return `<section class="tw-box tw-step"><h4><span class="tw-num">2</span>${L('พกของไปด้วย', 'Bring supplies')} <small>${L(`สูงสุดอย่างละ ${t.rules.supplyMax}`, `up to ${t.rules.supplyMax} each`)}</small></h4>
    <div class="tw-items">${item('ration')}${item('spareHeart')}</div>
    ${have.ration + have.spareHeart ? `<div class="tw-seg" role="group">${seg('auto', 'ใช้อัตโนมัติ', 'Auto')}${seg('heartsOnly', 'เฉพาะหัวใจ', 'Hearts only')}${seg('none', 'ไม่ใช้', 'None')}</div><p class="tw-sub">${L(RULE_HELP[rule][0], RULE_HELP[rule][1])}</p>` : ''}
  </section>`;
}

// ---------- step 3: the climb bar (pinned to the bottom of the window) ----------
function climbHTML(t: TowerView) {
  if (!vault || !farm) return '';
  const r = roster();
  if (r.length < 3)
    return `<div class="tw-bar"><div class="tw-gos">${t.left.taster ? `<button class="tw-cta alt" data-a="enterArena"><b>${L('ไปสนามประลอง', 'To the Arena')}</b><small>${L('เก็บ build เพิ่ม', 'keep more builds')}</small></button>` : ''}
      ${t.left.taster ? `<button class="tw-cta" data-a="towerTaster" data-key="Enter" ${busy || loading ? 'disabled' : ''}><b>${L('ลองปีน 1 ชั้นฟรี', 'Try 1 floor free')}</b><small>${L('ไม่เสียอะไร ยืม build ของบอทได้', 'costs nothing, borrows bot builds')}</small></button>` : `<button class="tw-cta" data-a="enterArena" data-key="Enter"><b>${L('ไปสนามประลอง', 'To the Arena')}</b><small>${L('เก็บ build ให้ครบ 3 ตัว', 'keep 3 builds')}</small></button>`}</div></div>`;
  const ready = pick.length === 3 && pick.every((h) => r.includes(h)) && !busy && !stale && !loading;
  const more = 3 - pick.length;
  const warn = more > 0 ? L(`ต้องมีฮีโร่ 3 ตัวจึงจะเริ่มได้: เลือกอีก ${more} ตัว`, `You need 3 heroes to start: pick ${more} more`) : '';
  const worn = [gearOpen() ? (pick.some((h) => (['weapon', 'armour', 'charm'] as const).some((s) => wornOn(h, s))) ? L('อุปกรณ์ −1', 'equipment −1') : '') : pick.some((h) => kitOn(h)) ? `Kit −${t.rules.kitWear}` : '', pick.some((h) => sealOn(h)) ? L(`ตรา −${t.rules.sealWear}`, `Seal −${t.rules.sealWear}`) : ''].filter(Boolean).join(' · ');
  const cost = t.left.counted ? L(`นับผล: ใช้ 1 จาก ${t.left.counted} ครั้ง${worn ? ` · สึก ${worn}` : ''} · ได้แร่ ${t.rules.orePerFloor} ต่อชั้น (ถึง F${t.rules.oreFloors}) · ผ่าน F${t.rules.moonFloor} ได้หินจันทร์`, `Counted: uses 1 of ${t.left.counted}${worn ? ` · wear ${worn}` : ''} · ${t.rules.orePerFloor} ore a floor (to F${t.rules.oreFloors}) · Moonstone for F${t.rules.moonFloor}`) : L('ปีนนับผลหมดแล้ววันนี้ ได้เพิ่มพรุ่งนี้ 1 ครั้ง · ฝึกได้ฟรี', 'No counted climbs left today, 1 more tomorrow · practice is free');
  return `<div class="tw-bar">${warn ? `<p class="tw-warn">${warn}</p>` : `<p class="tw-costline">${cost}</p>`}
    <div class="tw-gos">
      <button class="tw-cta alt" data-a="towerClimb" data-i="practice" data-key="p" ${ready && t.left.practice > 0 ? '' : 'disabled'}>
        <b>${L('ฝึก', 'Practice')}</b><small>${L(`ฟรี ไม่นับผล · เหลือ ${t.left.practice}`, `free, not counted · ${t.left.practice} left`)}</small></button>
      <button class="tw-cta" data-a="towerClimb" data-i="counted" data-key="Enter" ${ready && t.left.counted > 0 ? '' : 'disabled'}>
        <b>${L('ปีนนับผล', 'Counted climb')}</b><small>${L(`มีรางวัล · เหลือ ${t.left.counted}/${t.left.bankMax}`, `pays rewards · ${t.left.counted}/${t.left.bankMax} left`)}</small></button>
    </div></div>`;
}

function tokenText(k: TowerToken): string {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check
  switch (k.k) {
    case 'fired': {
      const s = lineLabel(k.seal as Line);
      // break Seals report how many breaks they fired on; the others their size this floor
      const what: Record<string, [string, string]> = {
        burn: [`ไฟ 4 กอง × ${k.n}`, `4 burns × ${k.n}`],
        poison: [`พิษ 3 กอง ฟื้นลด × ${k.n}`, `3 poisons, less healing × ${k.n}`],
        ice: [`เสียหลักนานขึ้น × ${k.n}`, `longer stagger × ${k.n}`],
        hit: [`ทีมตีแรงขึ้น × ${k.n}`, `team's next hit harder × ${k.n}`],
        wind: [`ทีมเร็วขึ้น × ${k.n}`, `team haste × ${k.n}`],
        dodge: [`มอนสเตอร์เสียเลือด × ${k.n}`, `monster loses HP × ${k.n}`],
        shield: [`โล่ตัวหน้า ${k.n}`, `${k.n} shield on the front hero`],
        time: [`สกิลบนสุดชาร์จ ${k.n}%`, `top skill ${k.n}% charged`],
        gold: [`ดาเมจ +${k.n}%`, `+${k.n}% damage`],
      };
      const w = what[k.seal] ?? ['', ''];
      return `✦ ${esc(s)}: ${L(w[0], w[1])}${k.link ? ` <span class="tw-linked">🔗${linkX(k.link)}</span>` : ''}`;
    }
    case 'break':
      return L(`💫 เสียหลัก ${k.n} ครั้ง`, `💫 staggered ${k.n}×`);
    case 'countered':
      return `⛔ ${esc(modName(k.mod))}`;
    case 'supply':
      return k.what === 'spareHeart' ? L(`💗 ${esc(name(k.hero))} ลุกขึ้นใหม่`, `💗 ${esc(name(k.hero))} stands up again`) : L(`🍙 ข้าวปั้น: ${esc(name(k.hero))}`, `🍙 Ration: ${esc(name(k.hero))}`);
  }
  return '';
}
/** what-if of the last climb: each Seal moved one slot (left / right), the same seed and floors */
let whatIf: { seal: Line; other?: Line; from: string; to: string; reached: number; more: boolean }[] | null = null;
function runWhatIf() {
  const c = last;
  if (!c?.team || !c.floorsFull?.length) return;
  const out: NonNullable<typeof whatIf> = [];
  const hs = c.team.heroes;
  for (let i = 0; i < 3; i++) {
    const s = hs[i].seal;
    if (!s) continue;
    for (const j of [i - 1, i + 1]) {
      if (j < 0 || j > 2) continue;
      const heroes = hs.map((h) => ({ ...h })) as TowerTeam['heroes'];
      // swap the two heroes' Seals (a Seal moves one slot; the other one, if any, takes its place)
      const a = heroes[i].seal;
      const b = heroes[j].seal;
      if (b) heroes[i] = { ...heroes[i], seal: b };
      else {
        const { seal: _drop, ...rest } = heroes[i];
        heroes[i] = rest;
      }
      heroes[j] = { ...heroes[j], seal: a };
      const r = runClimb({ ...c.team, heroes }, c.floorsFull, c.seed, { band: 'full', ...(c.light ? { light: c.light } : {}) });
      // the floors after the one that stopped the climb were not sent: a variant that clears them all reached "at least"
      // when both heroes had a Seal they trade places: name both, so a gain is not pinned on the wrong one
      out.push({ seal: s.line, ...(b ? { other: b.line } : {}), from: hs[i].build.hero, to: hs[j].build.hero, reached: r.reached, more: r.reached >= c.floorsFull.length && c.floorsFull.length < 20 });
    }
  }
  whatIf = out;
}
function whatIfHTML() {
  const c = last;
  if (!c?.team || !c.climb.floors.some((f) => !f.cleared) || !c.team.heroes.some((h) => h.seal)) return '';
  if (!whatIf) return `<div class="actions"><button class="small" data-a="towerWhatIf">${L('🔀 ถ้าย้ายตรา…', '🔀 What if a Seal moved…')}</button></div>`;
  if (!whatIf.length) return '';
  const rows = whatIf
    .map((w) => {
      const d = w.reached - c.climb.reached;
      const tag = d > 0 ? `<b class="ffit">+${d}${w.more ? '+' : ''}</b>` : d < 0 ? `<span class="muted">${d}</span>` : `<span class="muted">±0</span>`;
      const swap = w.other ? ` ⇄ ${esc(lineLabel(w.other))}: ${esc(name(w.to))} → ${esc(name(w.from))}` : '';
      return `<li>${esc(lineLabel(w.seal))}: ${esc(name(w.from))} → ${esc(name(w.to))}${swap} · F${w.reached}${w.more ? '+' : ''} ${tag}</li>`;
    })
    .join('');
  return `<p class="small"><b>${L('ถ้าย้ายตรา 1 ช่อง (ชั้นเดิม seed เดิม):', 'If a Seal moved one slot (same floors, same seed):')}</b></p><ul class="tlog">${rows}</ul>`;
}

/** the last climb (this player, this game day), for the Tower scene */
export const lastClimb = () => last;

const endWord: Record<string, [string, string]> = { clear: ['ผ่าน', 'clear'], wipe: ['ทีมล้มหมด', 'team down'], time: ['หมดเวลา', 'time'] };

/** what to try next after a stop, most useful first (at most 3) */
function tips(c: TowerClimbView): string[] {
  const lost = c.climb.floors.find((f) => !f.cleared);
  const m = lost && mon(lost.monster);
  if (!lost || !m || c.taster) return [];
  const out: string[] = [];
  const heroes = c.team.heroes.map((h) => h.build.hero);
  const have = linesOf(c.team.heroes.map((h) => h.build));
  if (!m.weak.some((l) => have.has(l))) {
    const sub = roster().find((h) => !heroes.includes(h) && [...linesOf([vault?.saves[h]?.build])].some((l) => m.weak.includes(l as Line)));
    const words = m.weak.map((l) => lineWord(l)).join(L(' หรือ ', ' or '));
    out.push(sub ? L(`ใส่ ${name(sub)} ในทีม: มีสาย${words} ที่มันแพ้ทาง`, `Put ${name(sub)} in the team: it brings ${words}, which it is weak to`) : L(`หา build ที่มี skill สาย${words}: เติมแถบเสียหลักเร็วขึ้น ×2`, `Find a build with ${words} skills: they fill its stagger bar ×2`));
  }
  // the first hero who fell in the whole climb, and whether it stood in front
  const first = c.climb.floors.flatMap((f) => heroes.map((h, i) => ({ h, i, n: f.n, down: f.hp[0][i] > 0 && f.hp[1][i] <= 0 }))).find((x) => x.down);
  if (first && first.i === 0 && !FRONT_LINES.has(lineOf(first.h))) {
    const tank = heroes.find((h, i) => i > 0 && FRONT_LINES.has(lineOf(h)));
    if (tank) out.push(L(`ให้ ${name(tank)} ยืนหน้า: ${name(first.h)} ล้มที่ F${first.n} เพราะโดนตีก่อน`, `Put ${name(tank)} in front: ${name(first.h)} is hit first and fell on F${first.n}`));
  }
  const noKit = c.team.heroes.filter((h) => !h.kit).map((h) => name(h.build.hero));
  const noSeal = c.team.heroes.filter((h) => !h.seal).map((h) => name(h.build.hero));
  if (noKit.length && !gearOpen()) out.push(L(`ใส่ Kit ให้ ${noKit.join(', ')}: T1 พลังชีวิตและพลังโจมตี +${gearPct(KIT_MULT[1])}%`, `Give ${noKit.join(', ')} a Kit: T1 is HP and attack +${gearPct(KIT_MULT[1])}%`));
  if (noSeal.length) out.push(L(`ใส่ตราให้ ${noSeal.join(', ')}`, `Give ${noSeal.join(', ')} a Seal`));
  const s = c.team.supplies;
  if (s.ration + s.spareHeart === 0) out.push(L('พกข้าวปั้นหรือหัวใจสำรองไปด้วย', 'Bring a Ration or a Spare Heart'));
  if (first && !out.length) out.push(L(`หา build ที่ดีกว่าให้ ${name(first.h)} (ล้มคนแรกที่ F${first.n}) จากสนามประลอง`, `Find ${name(first.h)} (first to fall, on F${first.n}) a better Save in the Arena`));
  return out.slice(0, 3);
}

/** what this climb earned (the server's answer, c.rewards), as chips: ore, moonstone, eggs, first clears; with `gear`
 * also the equipment drops and light shards (the result page shows those in its own equipment block) */
export function rewardChips(c: TowerClimbView, gear = false): string[] {
  const rw = c.rewards;
  return [
    rw.ore ? `<span class="tw-rw"${itemAttr('res:ore')}>${resImg('ore')}<b>+${rw.ore}</b></span>` : '',
    rw.stardust ? `<span class="tw-rw"${itemAttr('res:stardust')}>${resImg('stardust')}<b>+${rw.stardust}</b></span>` : '',
    rw.moonstone ? `<span class="tw-rw"${itemAttr('res:moonstone')}>${resImg('moonstone')}<b>+${rw.moonstone}</b></span>` : '',
    ...(rw.eggs ?? []).map((k) => `<span class="tw-rw tw-egg">${eggImg(k)}<b>${eggName(k)}</b></span>`),
    rw.eggsMissed ? `<span class="tw-rw tw-egg-miss">${L(`ถุงไข่เต็ม: หาย ${rw.eggsMissed}`, `bag full: ${rw.eggsMissed} egg(s) lost`)}</span>` : '',
    rw.firstClear.length ? `<span class="tw-rw">${icon('crown')}${L(`ผ่านครั้งแรก ${rw.firstClear.map((n) => 'F' + n).join(' ')}`, `first clear ${rw.firstClear.map((n) => 'F' + n).join(' ')}`)}</span>` : '',
    ...(gear ? gearRewardChips(c) : []),
  ].filter(Boolean);
}

/** what one cleared floor gave, as chips (the floor's reward panel on the scene) */
export function floorGotChips(e: FloorLoot): string[] {
  const chip = (ic: string, text: string, ref = '') => `<span class="tw-rw"${ref ? itemAttr(ref) : ''}>${ic}<b>${text}</b></span>`;
  return [
    e.ore ? chip(resImg('ore'), `+${e.ore}`, 'res:ore') : '',
    e.stardust ? chip(resImg('stardust'), `+${e.stardust}`, 'res:stardust') : '',
    e.moonstone ? chip(resImg('moonstone'), `+${e.moonstone}`, 'res:moonstone') : '',
    ...e.eggs.map((k) => `<span class="tw-rw tw-egg">${eggImg(k)}<b>${eggName(k)}</b></span>`),
    e.missed ? `<span class="tw-rw tw-egg-miss">${L(`ถุงไข่เต็ม: หาย ${e.missed}`, `bag full: ${e.missed} lost`)}</span>` : '',
    e.gear ? chip(icon('shield'), L(`อุปกรณ์ ×${e.gear}`, `equipment ×${e.gear}`)) : '',
    e.shards ? chip(icon('star'), L(`เศษแสง +${e.shards}`, `light shards +${e.shards}`)) : '',
    e.first ? chip(icon('crown'), L('ผ่านครั้งแรก', 'first clear')) : '',
  ].filter(Boolean);
}

/** the panel on the scene after a floor is won: what that floor gave (the counted climb's real rewards) */
export function floorGotHTML(n: number, e: FloorLoot | null): string {
  const chips = e ? floorGotChips(e) : [];
  return `<section class="tc-got" aria-live="polite" aria-label="${esc(L(`รางวัลชั้น ${n}`, `Floor ${n} rewards`))}">
    <b>${L(`ชนะ F${n}`, `F${n} won`)}</b>
    ${chips.length ? `<div class="tw-got">${chips.join('')}</div>` : `<small class="muted">${L('ชั้นนี้ไม่มีรางวัล', 'No reward on this floor')}</small>`}
  </section>`;
}

/** the card over the finished climb (the Tower scene's last view): how far, and what the climb earned */
export function climbDoneHTML(c: TowerClimbView): string {
  const chips = rewardChips(c, true);
  const lost = c.climb.floors.find((f) => !f.cleared);
  const kind = c.taster ? L('ลองปีน', 'Taster') : c.counted ? L('ปีนนับผล', 'Counted climb') : L('ฝึก (ไม่นับผล)', 'Practice (not counted)');
  const none = c.counted || c.taster ? L('ไม่ได้รางวัลจากการปีนนี้', 'No rewards from this climb') : L('ฝึกไม่มีรางวัล ไม่เสียอะไร', 'Practice: no rewards, nothing spent');
  return `<section class="tc-done${lost ? '' : ' win'}" aria-label="${esc(L('ผลการปีนและรางวัล', 'Climb result and rewards'))}">
    <div class="tc-done-head"><span class="tw-big"><small>${L('ถึงชั้น', 'Reached')}</small>F${c.climb.reached}</span><span><span class="tw-kind">${kind}</span><b>${L('รางวัลที่ได้', 'Rewards earned')}</b></span></div>
    ${chips.length ? `<div class="tw-got tc-done-got">${chips.join('')}</div>` : `<p class="small muted">${none}</p>`}
    <button class="small" data-a="tcBack">${L('ดูผลทั้งหมด', 'Full result')}</button>
  </section>`;
}

/** step 4: how far, why it stopped, what to try */
function resultHTML() {
  const c = last;
  if (!c) return '';
  const lost = c.climb.floors.find((f) => !f.cleared);
  const heroes = c.team.heroes.map((h) => h.build.hero);
  const lines = c.climb.floors
    .map((f) => {
      const team = heroes
        .map((h, i) => {
          const [a, b] = [f.hp[0][i], f.hp[1][i]];
          if (a <= 0 && b <= 0) return `<span class="muted">${esc(name(h))} 🪦</span>`;
          return `<b>${esc(name(h))}</b> ${pct(a, f.maxHp[i])}→${b > 0 ? pct(b, f.maxHp[i]) : '🪦'}`;
        })
        .join(' · ');
      const foe = f.cleared ? '' : ` · ${L('มอนสเตอร์เหลือ', 'monster at')} ${pct(f.foe, f.foeMax)}`;
      const tok = f.tokens.length ? `<br><small>${f.tokens.map(tokenText).join(' · ')}</small>` : '';
      return `<details ${f.cleared ? '' : 'open'}><summary>${f.cleared ? '✓' : '✗'} F${f.n} · ${monIcon(lookOn(f, c))} ${esc(monName(lookOn(f, c)))}${f.mods.length ? ` · ${f.mods.map((m) => esc(modName(m))).join(', ')}` : ''} <small class="muted">${fightSecs(f)}${L(' วิ', ' s')}</small></summary><ul class="tlog"><li>${team}${foe} · ${L(endWord[f.end][0], endWord[f.end][1])}${tok}</li></ul></details>`;
    })
    .join('');
  // a double KO below the top ends the climb with no lost floor: the team ran out of heroes (Codex review)
  const top = c.climb.reached >= (tower?.floors.length ?? 20);
  const head = lost
    ? L(`หยุดที่ F${lost.n}`, `Stopped on F${lost.n}`)
    : c.taster
      ? L('ผ่านชั้น 1! ปีนนับผลได้เมื่อมี build ในสมุดฮีโร่ 3 ตัว', 'Floor 1 cleared! Counted climbs open with 3 Hero Book Saves')
      : top
        ? L('ผ่านครบทุกชั้น!', 'Every floor cleared!')
        : L(`หยุดหลัง F${c.climb.reached}: ไม่มีฮีโร่เหลือ`, `Stopped after F${c.climb.reached}: no heroes left`);
  // why: the monster, how close it was, who was already down, the weak lines the team lacked, the modifiers in the way
  let why = '';
  if (lost) {
    const m = mon(lost.monster);
    const k = lookOn(lost, c);
    const have = linesOf(c.team.heroes.map((h) => h.build));
    const countered = [...new Set(lost.tokens.filter((k) => k.k === 'countered').map((k) => (k as { mod: ModId }).mod))];
    const gone = heroes.filter((_, i) => lost.hp[0][i] <= 0).map(name);
    why = `<div class="tw-stop"><span class="tw-smon"${itemAttr(`floor:${lost.n}`)} aria-label="${esc(monName(k))}">${monIcon(k)}</span><div>
      <b>${esc(monName(k))}</b><small>${L(endWord[lost.end][0], endWord[lost.end][1])} · ${L('มอนสเตอร์เหลือเลือด', 'monster HP left')} ${pct(lost.foe, lost.foeMax)} · ${fightSecs(lost)}${L(' วิ', ' s')}</small>
      <span class="tw-foe"><i style="width:${pct(lost.foe, lost.foeMax)}"></i></span></div></div>
      ${m ? matchHTML(m, have) : ''}
      ${gone.length ? `<p class="tw-modline">${L(`เข้าชั้นนี้โดยไม่มี ${esc(gone.join(', '))} (ล้มไปก่อนแล้ว)`, `Came in without ${esc(gone.join(', '))} (already down)`)}</p>` : ''}
      ${countered.map((x) => `<p class="tw-modline"><b>${esc(modName(x))}</b> ${esc(L(MOD_TIP[x][0], MOD_TIP[x][1]))}</p>`).join('')}`;
  }
  const tp = tips(c);
  const rows = rewardChips(c).join('');
  const cols = c.columns
    ? `<div class="tw-cols">${(['pure', 'fair', 'full'] as const).map((k) => `<span${itemAttr(`rule:${k}`)}>${k === 'pure' ? 'Pure' : k === 'fair' ? 'Fair' : 'Full'} <b>F${Math.floor(c.columns![k] / 1e6)}</b></span>`).join('')}</div>`
    : '';
  // a strip of pips: one per floor tried, green cleared, red where it stopped, grey the rest of today's tower
  const kind = c.taster ? L('ลองปีน', 'Taster') : c.counted ? L('ปีนนับผล', 'Counted climb') : L('ฝึก (ไม่นับผล)', 'Practice (not counted)');
  const all = !lost && !c.taster && top;
  return `<section class="tw-box tw-result${lost ? '' : ' win'}">
    <div class="tw-rhead"><span class="tw-big"><small>${L('ถึงชั้น', 'Reached')}</small>F${c.climb.reached}</span>
      <span class="tw-rinfo"><span class="tw-kind">${kind}</span><span class="tw-why">${head}</span>${rows ? `<span class="tw-got">${rows}</span>` : c.counted ? '' : `<small class="muted">${L('ไม่มีรางวัล ไม่เสียอะไร', 'no rewards, nothing spent')}</small>`}</span>${all ? `<span class="tw-trophy">${icon('trophy')}</span>` : ''}</div>
    ${pipsHTML(c, 20)}${cols}
    ${climbGearHTML(c)}
    ${why ? `<h4>${L('ทำไมถึงหยุด', 'Why it stopped')}</h4>${why}` : ''}
    ${tp.length ? `<h4>${L('ลองแบบนี้', 'What to try')}</h4><ul class="tw-tips">${tp.map((x) => `<li>${icon('bulb')}<span>${esc(x)}</span></li>`).join('')}</ul>` : ''}
    <div class="actions">${c.floorsFull ? `<button class="small" data-a="climbShow">${icon('telescope')} ${L('ดูการปีน', 'Watch the climb')}</button>` : ''}<button class="small" data-a="towerTab" data-i="gear">${icon('shield')} ${L('เปลี่ยนของ', 'Change gear')}</button>${lost ? `<button class="small" data-a="enterArena">${icon('swords')} ${L('หา build ใหม่', 'Find new builds')}</button>` : ''}</div>
    ${whatIfHTML()}
    <details class="tw-log"><summary>${L('บันทึกทีละชั้น', 'Floor by floor')}</summary>${lines}</details></section>`;
}
function resultBarHTML() {
  return `<div class="tw-bar"><div class="tw-gos one"><button class="tw-cta" data-a="towerNext" data-key="Enter"><b>${L('จัดทีมแล้วปีนต่อ', 'Set the team and climb again')}</b></button></div></div>`;
}
/** one pip per floor: cleared, stopped, not reached; `upto` hides floors the player has not watched yet */
function pipsHTML(c: TowerClimbView, upto: number, now = 0) {
  const total = tower?.floors.length ?? 20;
  const pips = Array.from({ length: total }, (_, i) => {
    const n = i + 1;
    const f = n <= upto ? c.climb.floors.find((x) => x.n === n) : undefined;
    const boss = tower?.floors[i] && tower.floors[i].kind !== 'normal' ? ' boss' : '';
    return `<span class="tw-pip${f ? (f.cleared ? ' ok' : ' bad') : ''}${boss}${n === now ? ' now' : ''}"></span>`;
  }).join('');
  return `<div class="tw-pips" aria-hidden="true">${pips}</div>`;
}

/** beside the climb scene: where the climb is, the floor's monster and its lines, the team's order */
/** the climb drawer's peek tab: the floor being watched (or how high it got) and its monster */
export function climbPeekHTML(mode: string, n: number): string {
  const c = last;
  if (!c) return '';
  const f = mode === 'room' ? c.climb.floors.find((x) => x.n === n) : undefined;
  const k = f && lookOn(f, c);
  const top = f ? `F${f.n}` : mode === 'tower' ? `F${c.climb.reached}` : '';
  return `${top ? `<b class="tc-pk-n">${top}</b>` : ''}${k ? `<span class="tc-pk-mon">${monIcon(k)}</span>` : `<span class="tc-pk-mon">${icon('flag')}</span>`}`;
}

export function climbInfoHTML(mode: 'intro' | 'room' | 'tower' | string, n: number): string {
  const c = last;
  if (!c) return '';
  const kind = c.taster ? L('ลองปีน', 'Taster') : c.counted ? L('ปีนนับผล', 'Counted climb') : L('ฝึก', 'Practice');
  const f = mode === 'room' ? c.climb.floors.find((x) => x.n === n) : undefined;
  const m = f && mon(f.monster);
  const k = f && lookOn(f, c);
  const done = mode === 'tower';
  const z = zoneOf(f ? f.n : Math.max(1, c.climb.reached));
  const monBox = m && k
    ? `<div class="tw-now" style="--z:${z.accent}"><span class="tw-smon"${itemAttr(`floor:${f.n}`)} aria-label="${esc(monName(k))}">${monIcon(k)}</span><div><b>F${f.n} ${esc(monName(k))}</b><small>${esc(L(z.name.th, z.name.en))} · ${f.kind === 'normal' ? esc(familyText(k)) : L(KIND[f.kind][0], KIND[f.kind][1])}</small></div></div>${matchHTML(m, linesOf(c.team.heroes.map((h) => h.build)))}${f.mods.map((x) => `<p class="tw-modline"><b>${esc(modName(x))}</b> ${esc(L(MOD_TIP[x][0], MOD_TIP[x][1]))}</p>`).join('')}`
    : done
      ? `<p class="tw-why">${c.climb.reached ? L(`ถึง F${c.climb.reached}`, `Reached F${c.climb.reached}`) : L('ยังไม่ผ่านชั้นแรก', 'Floor 1 not cleared')}</p>`
      : '';
  const team = c.team.heroes
    .map((h, i) => `<span class="tw-mate"><small>${L(POS[i][1], POS[i][2])}</small>${heroFace(h.build.hero)}<b>${esc(name(h.build.hero))}</b><span class="tw-gear">${h.seal ? sealChip(h.seal) + sealLinkChip(h.build, h.seal.line) : ''}${h.kit ? `<span class="it-chip"${itemAttr(kitRef(h.kit))} style="--c:#ffd572">${kitIcon(h.kit.tier)}<b>T${h.kit.tier}</b></span>` : ''}</span></span>`)
    .join('');
  return `<p class="mm-versus"><b>${L('หอเวท', 'Tower')}</b> · ${kind}</p>${pipsHTML(c, done ? 20 : Math.max(0, n - 1), f ? n : 0)}${monBox}<div class="tw-mates">${team}</div>`;
}

// ---------- gear: Seals, Kit and the workshop ----------
const CRAFT_NAME: Record<CraftId, () => string> = { kit1: () => 'Kit T1', kit2: () => 'Kit T2', ration: () => SUPPLY_NAME.ration(), spareHeart: () => SUPPLY_NAME.spareHeart() };
function kitsHTML() {
  const r = roster();
  const kits = vault?.kit ?? [];
  if (!kits.length) return `<p class="tw-sub">${L('ยังไม่มี Kit: ทำได้ที่โรงช่างด้านล่าง', 'No Kit yet: make one in the workshop below')}</p>`;
  return kits
    .map((k) => {
      const free = r.filter((h) => !kits.some((x) => x.on === h));
      const gain = k.on ? (() => { const hp = baseHp(k.on!); return hp ? `${STAT.hp.word()} ${gearText(hp, towerGear(k, k.on!))}` : ''; })() : '';
      const act = k.on
        ? `<span class="it-on">${heroFace(k.on)}<b>${esc(name(k.on))}</b></span><button class="small" data-a="towerKitOff" data-i="${esc(k.id)}">${L('ถอด', 'Take off')}</button>`
        : free.length
          ? `<span class="it-pick"><small>${L('ใส่ให้', 'Put on')}</small>${free.map((h) => `<button class="it-face" data-a="towerKitOn" data-i="${esc(k.id)}" data-h="${esc(h)}" aria-label="${esc(L(`ใส่ให้ ${name(h)}`, `Put on ${name(h)}`))}">${heroFace(h)}<span>${esc(name(h))}</span></button>`).join('')}</span>`
          : `<small class="muted">${L('ทุกตัวมี Kit แล้ว', 'everyone has one')}</small>`;
      return `<div class="it-row"><span class="it-big"${itemAttr(kitRef(k))}>${kitIcon(k.tier)}</span><div class="it-txt"><b>${kitName(k)}${k.line ? ` · ${esc(lineWord(k.line))}` : ''}</b><span>${kitFx(k, k.on)}${gain ? ` · ${gain}` : ''}</span><small>${L(`ใช้ได้อีก ${k.uses}`, `${k.uses} uses left`)}${k.tradable ? ` · ${L('ขายได้', 'tradable')}` : k.tier === 1 ? ` · ${L('ผูกบัญชี', 'bound')}` : ''}</small></div><div class="it-act">${act}</div></div>`;
    })
    .join('');
}
/** Workshop: craft Kit and supplies from town resources */
function workshopHTML(t: TowerView) {
  const res = farm?.res ?? { wood: 0, ore: 0, crystal: 0 };
  const left = t.left.crafts;
  const row = (id: CraftId) => {
    const c = t.craft.cost[id];
    const short = (['wood', 'ore', 'crystal'] as const).filter((k) => (c[k] ?? 0) > res[k]);
    const kit = id === 'kit1' || id === 'kit2';
    const tier = id === 'kit1' ? 1 : 2;
    const ref = kit ? `kit:${tier}::` : `supply:${id}`;
    const n = kit ? (vault?.kit ?? []).filter((k) => k.tier === tier).length : (vault?.supplies?.[id as SupplyId] ?? 0);
    return `<div class="it-row"><span class="it-big"${itemAttr(ref)}>${kit ? kitIcon(tier) : supplyIcon(id as SupplyId)}</span><div class="it-txt"><b>${CRAFT_NAME[id]()} <small>${L(`มี ${n}`, `have ${n}`)}</small></b><span>${kit ? kitFx({ tier }) : supplyFx(id as SupplyId)}</span>${short.length ? `<small class="it-short">${L('ขาด', 'short of')} ${short.map((k) => resFacts(k).name).join(', ')}</small>` : ''}</div>
      <div class="it-act"><button class="small" data-a="towerCraft" data-i="${id}" ${left > 0 && !short.length && !busy ? '' : 'disabled'}>${L('ทำ', 'Make')} ${costHTML(c, res)}</button></div></div>`;
  };
  return `<section class="tw-box"><h4>${L('โรงช่าง', 'Workshop')} <small>${left > 0 ? L(`ทำได้อีก ${left}/${t.craft.perDay} วันนี้`, `${left}/${t.craft.perDay} crafts left today`) : L('วันนี้ทำครบแล้ว', 'no crafts left today')}</small></h4>${CRAFT_IDS.filter((id) => !gearOpen() || (id !== 'kit1' && id !== 'kit2')).map(row).join('')}</section>`;
}
/** inside the Gear tab on an equipment server: the pieces, or Seals and supplies */
let gearPage: 'gear' | 'seals' = 'gear';
function gearHTML(t: TowerView) {
  if (!vault || !farm) return `<div class="tw-box"><p class="muted">${L('กำลังโหลด…', 'Loading…')}</p></div>`;
  if (gearOpen()) {
    const tb = (k: typeof gearPage, word: string) => `<button class="${gearPage === k ? 'on' : ''}" aria-pressed="${gearPage === k}" data-a="towerGearPage" data-i="${k}">${word}</button>`;
    const top = `<div class="gw-sub">${tb('gear', L('อุปกรณ์', 'Equipment'))}${tb('seals', L('ตราและของใช้', 'Seals and supplies'))}</div>`;
    if (gearPage === 'gear') return top + gearScreenHTML(t);
    const seals = stashHTML() || `<p class="tw-sub">${L('ยังไม่มีตรา: ชนะ 3 ครั้งขึ้นไปในรอบเดียวที่สนามประลอง ตราเข้าคลังเอง', 'No Seals yet: win 3+ fights in one Arena run and the Seal comes in on its own')}</p>`;
    return `${top}<div class="tw-main tw-gearv"><div class="tw-col">${seals}</div><div class="tw-col">${workshopHTML(t)}</div></div>`;
  }
  const stash = stashHTML() || `<p class="tw-sub">${L('ยังไม่มีตรา: ชนะ 3 ครั้งขึ้นไปในรอบเดียวที่สนามประลอง ตราเข้าคลังเอง', 'No Seals yet: win 3+ fights in one Arena run and the Seal comes in on its own')}</p>`;
  return `<p class="tw-equal">${icon('scale')} ${ONLY_TOWER()}</p><div class="tw-main tw-gearv"><div class="tw-col">${stash}</div><div class="tw-col"><section class="tw-box"><h4>Kit</h4>${kitsHTML()}</section>${workshopHTML(t)}</div></div>`;
}

function boardHTML(t: TowerView) {
  const col = (k: 'pure' | 'fair' | 'full', title: string, rows: TowerView['board']['fair']) =>
    `<section class="tw-box tw-bcol"><h4${itemAttr(`rule:${k}`)}>${title} ${icon('info')}</h4><p class="tw-sub">${esc(ruleFacts(k).does[0])}</p><ol>${rows.slice(0, 10).map((r, i) => `<li class="${r.me ? 'me' : ''}"><i>${i + 1}</i><b>${esc(r.name)}</b><span class="tw-bteam">${r.team.map((h) => heroFace(h)).join('')}</span><em>F${r.floor}</em></li>`).join('') || `<li class="none">${L('ยังไม่มีใครปีน', 'nobody yet')}</li>`}</ol></section>`;
  return `<div class="tw-board">${col('fair', 'Fair', t.board.fair)}${col('pure', 'Pure', t.board.pure)}${col('full', 'Full', t.board.full)}</div>`;
}

/** reveal flag: the Tower opens with the first Seal, or with 3 Hero Book Saves */
export const towerRevealed = () => (vault?.seals.length ?? 0) > 0 || Object.keys(vault?.saves ?? {}).length >= 3;

/** the onboarding taster for a player who can already climb: one line (a player who cannot yet gets it as the big button) */
function tasterHTML(t: TowerView) {
  if (!t.left.taster || !vault || !farm || roster().length < 3) return '';
  return `<div class="tw-strip"><span>${L('ลองปีน 1 ชั้นฟรี (ครั้งเดียว ไม่นับผล)', 'Try 1 floor for free (once, not counted)')}</span><button class="small" data-a="towerTaster" ${busy || loading ? 'disabled' : ''}>${L('ลองเลย', 'Try it')}</button></div>`;
}
/** the last climb in one line, above the team */
function lastHTML() {
  if (!last || showResult) return '';
  const lost = last.climb.floors.find((f) => !f.cleared);
  return `<div class="tw-strip"><span>${L('ครั้งล่าสุด', 'Last climb')} <b>F${last.climb.reached}</b>${lost ? ` · ${L(`หยุดที่ ${monName(lookOn(lost, last))}`, `stopped by ${monName(lookOn(lost, last))}`)}` : ''}</span><button class="small" data-a="towerResult">${L('ดูผล', 'See result')}</button></div>`;
}

/** the Tower is still closed: what opens it, with the player's progress */
function lockedHTML(): string {
  const n = Math.min(3, Object.keys(vault?.saves ?? {}).length);
  return `<div class="tw tw-locked"><img src="${IMAGES.tdTower}" alt=""><h4>${L('หอเวทยังไม่เปิด', 'The Tower is still closed')}</h4>
    <p>${L('ทีมฮีโร่ 3 ตัวปีน 20 ชั้น สู้มอนสเตอร์ด้วย build ที่คุณทำในสนามประลอง', 'A team of 3 heroes climbs 20 floors of monsters with the builds you made in the Arena')}</p>
    <ul class="tw-opens"><li>${sealIcon('hit')}<span><b>${L('ได้ตราใบแรก', 'Get your first Seal')}</b><small>${L('ชนะ 3 ครั้งขึ้นไปในรอบเดียว ตราเข้าคลังเอง', 'win 3+ fights in one run: the Seal comes in on its own')}</small></span></li>
    <li><span class="tw-or">${L('หรือ', 'or')}</span><span><b>${L(`เก็บ build ฮีโร่ 3 ตัว (${n}/3)`, `Keep 3 heroes' builds (${n}/3)`)}</b><small>${L('เล่นรอบให้จบ แล้วกดเก็บลงสมุดฮีโร่', 'finish runs and keep them in the Hero Book')}</small></span></li></ul>
    <div class="actions"><button class="primary" data-a="enterArena" data-key="Enter">${L('ไปสนามประลอง', 'To the Arena')}</button></div></div>`;
}

/** the page of the Tower window on the screen: a new page starts at its top (ui.ts keeps the scroll within one) */
export const towerPage = () => `tower ${tab}${showResult ? ' result' : ''}`;

export function towerHTML(): string {
  const t = tower;
  const retry = `<button class="small" data-a="towerRetry">${L('ลองใหม่', 'Retry')}</button>`;
  if (!t) return `<p class="muted">${loading ? L('กำลังโหลด…', 'Loading…') : `${L('ต่อเซิร์ฟเวอร์ไม่ได้', 'Cannot reach the server')} ${retry}`}</p>`;
  // still closed (no Seal, under 3 Saves): the page that says what opens it. Not while the free taster is unused:
  // First steps sends a new player here right after the first run, whatever its wins, and the taster borrows bot
  // builds (owner 2026-12-03); and not over the taster's own result
  if (vault && !towerRevealed() && !t.left.taster && !showResult) return lockedHTML();
  reconcile();
  if (!last) showResult = false;
  const warn = stale && !loading ? `<p class="small">⚠ ${L('ข้อมูลอาจไม่ล่าสุด: ปีนได้เมื่อโหลดใหม่สำเร็จ', 'This may be out of date: climbing opens after a good refresh')} ${retry}</p>` : '';
  let body = '';
  let bar = '';
  if (tab === 'gear') body = gearHTML(t);
  else if (tab === 'board') body = boardHTML(t);
  else if (tab === 'floors') body = floorsHTML(t);
  else {
    const left = showResult ? resultHTML() : `${lastHTML()}${teamHTML(t)}${suppliesHTML(t)}${tasterHTML(t)}`;
    body = `<div class="tw-main"><div class="tw-col">${left}</div><div class="tw-col tw-wide">${floorsHTML(t)}</div></div>`;
    bar = showResult ? resultBarHTML() : climbHTML(t);
  }
  return `<div class="tw">${warn}${showResult || tab !== 'climb' ? '' : headHTML(t)}${tabsHTML()}${body}${bar}</div>`;
}

const ERR_TH: Record<string, string> = {
  'no counted climb left today': 'วันนี้ปีนนับผลครบแล้ว', 'no practice climbs left today': 'วันนี้ฝึกครบแล้ว', 'not enough supplies': 'ของใช้ไม่พอ',
  'no Hero Book yet: finish a run first': 'ยังไม่มีสมุดฮีโร่: เล่นให้จบสักรอบก่อน', 'pick 3 different heroes': 'เลือกฮีโร่ 3 ตัวไม่ซ้ำกัน',
  'no crafts left today': 'วันนี้ทำของครบแล้ว', 'the taster was used': 'ลองปีนฟรีไปแล้ว', 'not enough resources': 'ทรัพยากรไม่พอ', 'no town yet': 'ยังไม่มีเมือง', 'kit full': 'ช่องเก็บ Kit เต็ม', 'supplies full': 'ของใช้เต็ม', 'slot taken': 'ฮีโร่ตัวนี้ใส่ Kit แล้ว',
};
const errText = (e: unknown) => {
  const m = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = m ? m[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  const own = /^you do not own (\w+)$/.exec(why);
  if (own) return L(`ยังไม่มี ${name(own[1])}`, why);
  const book = /^(\w+) has no Save in the Hero Book$/.exec(why);
  if (book) return L(`${name(book[1])} ยังไม่มี build ในสมุดฮีโร่`, why);
  if (why.startsWith('too many')) return L('ช้าลงหน่อย ลองใหม่อีกครู่', why);
  return L(ERR_TH[why] ?? why, why);
};

/** Run a Tower button (data-a="tower…"). Returns a toast or ''. */
export async function towerAction(a: string, el: HTMLElement): Promise<string> {
  const i = el.dataset.i ?? '';
  if (a === 'towerGearPage') {
    if (i === 'gear' || i === 'seals') gearPage = i;
    return '';
  }
  if (a === 'towerGearGo') {
    // from the climb result to a page of the Gear tab
    tab = 'gear';
    gearPage = 'gear';
    slot = -1;
  }
  if (a.startsWith('towerGear')) return gearAction(a, el);
  switch (a) {
    case 'towerTab':
      if (i === 'climb' || i === 'floors' || i === 'gear' || i === 'board') tab = i;
      if (i === 'gear') gearHome(el.dataset.h, el.dataset.s);
      slot = -1;
      return '';
    case 'towerNext':
    case 'towerResult':
      showResult = a === 'towerResult';
      tab = 'climb';
      return '';
    case 'towerSlot': {
      const n = Number(el.dataset.n);
      slot = slot === n ? -1 : n;
      return '';
    }
    case 'towerClear':
      pick = [];
      autoDone = true;
      slot = -1;
      return '';
    case 'towerAuto':
      autoTeam();
      slot = -1;
      return '';
    case 'towerPick': {
      const h = el.dataset.h ?? '';
      if (pick.includes(h)) pick = pick.filter((x) => x !== h);
      else if (pick.length < 3) pick = [...pick, h];
      else if (pick[slot]) pick = pick.map((x, k) => (k === slot ? h : x));
      else return L('แตะตัวในทีมที่จะเปลี่ยนก่อน', 'Tap the team hero to replace first');
      slot = -1;
      return '';
    }
    case 'towerMove': {
      // move a hero one place forward (-1) or back (+1) in the order
      const h = el.dataset.h ?? '';
      const at = pick.indexOf(h);
      const to = at + (Number(el.dataset.n) || 0);
      if (at < 0 || to < 0 || to >= pick.length) return '';
      const next = [...pick];
      [next[at], next[to]] = [next[to], next[at]];
      pick = next;
      slot = -1;
      return '';
    }
    case 'towerRule':
      if (i === 'auto' || i === 'heartsOnly' || i === 'none') rule = i;
      return '';
    case 'towerTake': {
      const k = i === 'ration' ? 'ration' : 'spareHeart';
      take[k] = Math.max(0, Math.min(2, take[k] + (Number(el.dataset.n) || 0)));
      return '';
    }
    case 'towerCraft': {
      if (busy || !CRAFT_IDS.includes(i as CraftId)) return '';
      busy = true;
      try {
        const res = await api.towerCraft(M.playerId(), i as CraftId);
        if (farm) farm.res = { ...farm.res, ...res.res };
        setVault(res.vault);
        if (tower) tower = { ...tower, left: res.left };
        return L(`ทำ ${CRAFT_NAME[i as CraftId]()} แล้ว`, `${CRAFT_NAME[i as CraftId]()} made`);
      } catch (e) {
        return errText(e);
      } finally {
        busy = false;
      }
    }
    case 'towerKitOn':
    case 'towerKitOff': {
      try {
        const op = a === 'towerKitOn' ? ({ op: 'equip', id: i, hero: el.dataset.h ?? '' } as const) : ({ op: 'unequip', id: i } as const);
        setVault(await api.vaultOps(M.playerId(), [op]));
        return '';
      } catch (e) {
        return errText(e);
      }
    }
    case 'towerWhatIf':
      runWhatIf();
      return '';
    case 'towerTaster': {
      if (busy || !tower?.left.taster) return '';
      // the team: owned heroes with a Save first, then any owned hero (it borrows a bot build)
      const owned = farm?.owned ?? [];
      const team = [...roster(), ...owned.filter((h) => !roster().includes(h))].slice(0, 3);
      if (team.length < 3) return L('ต้องมีฮีโร่ 3 ตัว', 'You need 3 heroes');
      busy = true;
      const pid = M.playerId();
      try {
        const res = await api.towerClimb({ playerId: pid, heroes: team, supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 }, counted: false, taster: true });
        if (pid !== M.playerId()) return '';
        last = { ...res, pid };
        whatIf = null;
        showResult = true;
        tab = 'climb';
        if (tower) tower = { ...tower, left: res.left };
        return res.climb.reached >= 1 ? L('ผ่านชั้น 1 แล้ว! ยิ่งมี build ดีในสมุดฮีโร่ ยิ่งปีนได้สูง', 'Floor 1 cleared! Better Hero Book builds climb higher') : L('ยังไม่ผ่าน: build จากสนามประลองช่วยได้', 'Not yet: builds from the Arena will help');
      } catch (e) {
        // already used (another tab, or a lost answer): the step is done either way
        if (/the taster was used/.test(String(e)) && tower) tower = { ...tower, left: { ...tower.left, taster: false } };
        return errText(e);
      } finally {
        busy = false;
      }
    }
    case 'towerRetry':
      return ''; // ui.ts reloads; climbing stays off until that refresh succeeds
    case 'towerClimb': {
      if (busy || pick.length !== 3 || stale) return '';
      busy = true;
      const pid = M.playerId();
      try {
        const res = await api.towerClimb({ playerId: pid, heroes: pick, supplyRule: rule, supplies: { ...take }, counted: i === 'counted' });
        if (pid !== M.playerId()) return '';
        last = { ...res, pid };
        whatIf = null;
        showResult = true;
        tab = 'climb';
        if (tower) tower = { ...tower, left: res.left };
        if (res.vault) setVault(res.vault);
        if (vault) {
          vault.supplies = last.supplies;
          vault.moonstone = last.moonstone;
        }
        if (farm && res.res) farm.res = { ...farm.res, ...res.res };
        take.ration = Math.min(take.ration, last.supplies.ration);
        take.spareHeart = Math.min(take.spareHeart, last.supplies.spareHeart);
        return last.counted ? L(`ปีนถึง F${last.climb.reached}`, `Reached F${last.climb.reached}`) : '';
      } catch (e) {
        return errText(e);
      } finally {
        busy = false;
      }
    }
  }
  return '';
}
