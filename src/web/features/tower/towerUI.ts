// Tower screen (v5.1; v2 rules, docs/design/TOWER_MONSTERS.md): today's floors (one monster each), the team in its
// order (front, middle, back, or Auto), the supply rule, counted and practice climbs, the climb log (one fight per
// floor) and the Pure / Fair / Full board. The server runs every climb (src/server/routes/tower.ts); this file shows
// its answer and sends the team.
// Nothing here enters the Arena: Tower teams use Hero Book Saves, Seals and Kit, which never reach a Ranked fight.
import { api, type TowerClimbView, type TowerView, type TowerToken } from '../../app/api';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { MONSTERS_BY_ID, type MonsterDef } from '../../../sim/monsters';
import { lineLabel } from '../../../sim/skills';
import { MOD_NAME, climb as runClimb, fightSecs, type ModId, type TowerTeam } from '../../../sim/tower';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { costHTML, farm } from '../town/farmUI';
import { setVault, vault } from '../town/vaultUI';
import { CRAFT_IDS, type CraftId } from '../../../shared/craft';
import { renderChibi, rollLook } from '../../art/chibi';
import { lineIcon, type LineIconId } from '../../art/assets';
import { mobPortrait } from './mobArt';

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
const monName = (id: string) => {
  const m = mon(id);
  return m ? L(m.name.th, m.name.en) : id;
};
/** the monster's small portrait (the bosses keep their emoji) */
const monIcon = (id: string) => {
  const src = mobPortrait(id);
  return src ? `<img class="tw-mimg" src="${src}" alt="">` : esc(mon(id)?.look.icon ?? '?');
};
const KIND: Record<MonsterDef['kind'], [string, string]> = { normal: ['', ''], mini: ['บอสย่อย', 'mini boss'], grand: ['บอสใหญ่', 'grand boss'] };
const TARGET: Record<string, [string, string]> = { front: ['ตัวหน้า', 'front'], back: ['ตัวหลัง', 'back'], all: ['ทุกตัว', 'all'] };
/** a monster's moves and ultimates in one line each (the floor card's tooltip and the log) */
function monsterTip(m: MonsterDef): string {
  const mv = m.moves.map((x) => `${L(x.name.th, x.name.en)} (${L(TARGET[x.target][0], TARGET[x.target][1])}, ${x.cd}${L(' วิ', ' s')})`);
  const ult = (m.ults ?? []).map((u) =>
    u.kind === 'timed'
      ? `⚡ ${L(u.name.th, u.name.en)}: ${L(`ทุก ${u.cd} วิ (ทำให้เสียหลักเพื่อขัด)`, `every ${u.cd} s (stagger to interrupt)`)}`
      : `⚡ ${L(u.name.th, u.name.en)}: ${L(`เมื่อเลือดเหลือ ${(u.at ?? []).map((a) => Math.round(a * 100) + '%').join(', ')} (ขัดไม่ได้)`, `at ${(u.at ?? []).map((a) => Math.round(a * 100) + '%').join(', ')} HP (cannot be stopped)`)}`,
  );
  return [...mv, ...ult].join('\n');
}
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
    .catch(() => {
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
const sealOn = (h: string) => vault?.seals.find((s) => s.on === h);
const kitOn = (h: string) => vault?.kit?.find((k) => k.on === h);

/** lines that hold the front well (shields, heals, thorns, dodge): Auto puts one of them in front */
const FRONT_LINES = new Set<string>(['shield', 'heal', 'poison', 'dodge']);
/** Auto preset: the 3 best Saves (most wins), a sturdy hero in front, auto supplies */
function autoTeam() {
  const r = roster().sort((a, b) => (vault!.saves[b].wins - vault!.saves[a].wins) || (a < b ? -1 : 1)).slice(0, 3);
  const tank = r.findIndex((h) => FRONT_LINES.has(HEROES_BY_ID[h]?.line ?? ''));
  pick = tank > 0 ? [r[tank], ...r.filter((_, i) => i !== tank)] : r;
  rule = 'auto';
  take.ration = Math.min(2, vault?.supplies?.ration ?? 0);
  take.spareHeart = Math.min(2, vault?.supplies?.spareHeart ?? 0);
}

// ---------- look (a game-style panel, styles/tower.css) ----------

/** a hero's chibi portrait (inline SVG, the class's designed look), cached */
const faces: Record<string, string> = {};
const face = (h: string) => `<span class="tw-face" aria-hidden="true">${(faces[h] ??= renderChibi(rollLook(h, 0)))}</span>`;
const lineOf = (h: string) => (HEROES_BY_ID[h]?.line ?? 'none') as Line;
const lineImg = (l: string) => `<img class="tw-lic" src="${lineIcon(l as LineIconId)}" alt="">`;
const lineWord = (l: Line) => lineLabel(l).split(' ').slice(1).join(' ');

function headHTML(t: TowerView) {
  const rule = (icon: string, th: string, en: string) => `<span class="tw-rule"><i>${icon}</i>${L(th, en)}</span>`;
  return `<div class="tw-head">
    <div class="tw-title"><span class="tw-crest">🗼</span><div><b>${L('หอเวท', 'Magic Tower')}</b><small>${L(`${t.rules.floors} ชั้น · มอนสเตอร์ชุดเดียวกันทุกคนในวันนี้`, `${t.rules.floors} floors · the same monsters for everyone today`)}</small></div></div>
    <div class="tw-tickets">
      <span class="tw-ticket gold" title="${esc(L('ได้รางวัลและขึ้นกระดาน', 'pays rewards and counts on the board'))}"><i>🎟</i><span><small>${L('ปีนนับผล', 'Counted')}</small><b>${t.left.counted}<small>/${t.left.bankMax}</small></b></span></span>
      <span class="tw-ticket" title="${esc(L('ฟรี ไม่ได้และไม่เสียอะไร', 'free: no rewards, no cost'))}"><i>🏋</i><span><small>${L('ฝึก', 'Practice')}</small><b>${t.left.practice}</b></span></span>
    </div>
    <div class="tw-rules">
      ${rule('👥', '3 ฮีโร่สู้พร้อมกัน', '3 heroes fight together')}
      ${rule('🛡', 'มอนสเตอร์ตีตัวหน้าก่อน', 'monsters hit the front first')}
      ${rule('❤', `เลือดติดตัว · ฟื้นเต็มทุก ${t.rules.restEvery} ชั้น`, `HP carries · full again every ${t.rules.restEvery} floors`)}
      ${rule('💫', 'ทำให้เสียหลัก = ตราทำงาน + ขัดท่าไม้ตาย', 'stagger it = Seals fire + its ultimate stops')}
    </div>
  </div>`;
}

/** today's floors as a little tower: F1 at the bottom, bosses in gold, the last climb's progress marked */
function floorsHTML(t: TowerView) {
  const tile = (f: TowerView['floors'][number]) => {
    const m = mon(f.monster);
    const done = last?.climb.floors.find((x) => x.n === f.n);
    const st = done ? (done.cleared ? ' t-clear' : ' t-lost') : '';
    const boss = f.kind !== 'normal';
    const mods = f.mods.map((x) => `<span class="tw-mod" title="${esc(`${modName(x)}: ${L(MOD_TIP[x][0], MOD_TIP[x][1])}`)}">${esc(modName(x))}</span>`).join('');
    const weak = m ? `<span class="tw-wk" title="${esc(L('เสียหลักง่ายกับสายนี้', 'staggers fast to these lines'))}">${m.weak.map(lineImg).join('')}</span>` : '';
    const tip = m
      ? `${L(m.name.th, m.name.en)}${boss ? ` (${L(KIND[f.kind][0], KIND[f.kind][1])})` : ''}\n${L('จุดอ่อน', 'weak')}: ${m.weak.map((l) => lineLabel(l)).join(' ')} · ${L('ต้าน', 'resists')}: ${m.resist.map((l) => lineLabel(l)).join(' ')}\n${monsterTip(m)}`
      : '';
    return `<div class="tw-floor${boss ? ` t-boss t-${f.kind}` : ''}${st}" title="${esc(tip)}">
      <span class="tw-fn">F${f.n}</span>${boss ? '<span class="tw-crown">👑</span>' : ''}
      <span class="tw-mon">${monIcon(f.monster)}</span>
      <span class="tw-mname">${esc(m ? L(m.name.th, m.name.en) : f.monster)}</span>
      ${weak}${mods ? `<span class="tw-mods">${mods}</span>` : ''}
      ${done ? `<span class="tw-st">${done.cleared ? '✓' : '✗'}</span>` : ''}
    </div>`;
  };
  // rows of 5 from the top floor down, so the tower reads bottom-up like the climb
  const rows: string[] = [];
  for (let top = t.floors.length; top > 0; top -= 5) rows.push(`<div class="tw-row">${t.floors.filter((f) => f.n <= top && f.n > top - 5).map(tile).join('')}</div>`);
  return `<details class="tw-box tw-map" open><summary><b>🗺 ${L('ชั้นของวันนี้', "Today's floors")}</b> <small>${L('ชี้ที่ชั้นเพื่อดูท่ามอนสเตอร์ · 👑 บอส · ไอคอนสาย = จุดอ่อน · ป้ายแดง = ตัวปรับ', 'hover a floor for its moves · 👑 boss · line icons = weak to · red tags = modifiers')}</small></summary>
    <div class="tw-tower">${rows.join('')}<div class="tw-base">${L('ทางเข้า', 'Entrance')}</div></div></details>`;
}

const POS: [string, string, string, string][] = [
  ['หน้า', 'FRONT', 'โดนตีก่อน: ใส่ตัวถึก', 'takes the hits: put a tough one here'],
  ['กลาง', 'MIDDLE', 'ปลอดภัยที่สุด', 'the safest spot'],
  ['หลัง', 'BACK', 'บางท่ากระโดดตีตัวหลัง', 'some moves jump to the back'],
];

function teamHTML() {
  if (!vault || !farm) return `<div class="tw-box"><p class="muted">${L('กำลังโหลดสมุดฮีโร่…', 'Loading your Hero Book…')}</p></div>`;
  const r = roster();
  if (r.length < 3)
    return `<div class="tw-box tw-lock"><b>🔒 ${L('ต้องมีฮีโร่ 3 ตัวที่มี build ในสมุดฮีโร่', 'You need 3 heroes with a Hero Book Save')}</b>
      <p class="small">${L(`ตอนนี้มี ${r.length}/3 · เล่นรอบในสนามประลองให้จบแล้วเก็บ build`, `You have ${r.length}/3 · finish Arena runs and keep their builds`)}</p>
      <div class="actions"><button class="primary" data-a="enterArena">${L('ไปสนามประลอง', 'To the Arena')}</button></div></div>`;
  if (!pick.length) autoTeam();
  const cards = [0, 1, 2]
    .map((i) => {
      const [pth, pen, hth, hen] = POS[i];
      const h = pick[i];
      if (!h) return `<div class="tw-card empty"><span class="tw-pos">${L(pth, pen)}</span><span class="tw-plus">＋</span><small>${L('เลือกฮีโร่จากด้านล่าง', 'pick a hero below')}</small></div>`;
      const s = sealOn(h);
      const k = kitOn(h);
      const l = lineOf(h);
      const move = (d: number, label: string, title: string) =>
        `<button class="tw-ib" data-a="towerMove" data-h="${esc(h)}" data-n="${d}" title="${esc(title)}" aria-label="${esc(title)}" ${i + d < 0 || i + d >= pick.length ? 'disabled' : ''}>${label}</button>`;
      return `<div class="tw-card" style="--pa:var(--p-${l})">
        <span class="tw-pos" title="${esc(L(hth, hen))}">${L(pth, pen)}</span>
        ${face(h)}
        <b class="tw-name">${esc(name(h))}</b>
        <span class="tw-line">${lineImg(l)}${esc(lineWord(l))}</span>
        <span class="tw-gear">
          <span class="tw-badge${s ? ' on' : ''}" title="${esc(L('ตรา: ทำงานเมื่อมอนสเตอร์เสียหลัก', 'Seal: fires when the monster is staggered'))}">✦ ${s ? `${esc(lineWord(s.line))} ${s.grade}${s.roll}` : L('ไม่มีตรา', 'no Seal')}</span>
          <span class="tw-badge${k ? ' on' : ''}" title="${esc(L('Kit: เลือดและพลังโจมตีเพิ่มในหอเวท', 'Kit: more HP and damage in the Tower'))}">🛠 ${k ? `Kit T${k.tier}` : L('ไม่มี Kit', 'no Kit')}</span>
        </span>
        <small class="tw-hint">${L(hth, hen)}</small>
        <span class="tw-ctl">${move(-1, '◀', L('ไปข้างหน้า', 'Move forward'))}${move(1, '▶', L('ไปข้างหลัง', 'Move back'))}<button class="tw-ib x" data-a="towerPick" data-h="${esc(h)}" title="${esc(L('เอาออก', 'Remove'))}" aria-label="${esc(L('เอาออก', 'Remove'))}">✕</button></span>
      </div>`;
    })
    .join('');
  const bench = r
    .filter((h) => !pick.includes(h))
    .map((h) => {
      const l = lineOf(h);
      return `<button class="tw-bench-h" style="--pa:var(--p-${l})" data-a="towerPick" data-h="${esc(h)}" ${pick.length >= 3 ? 'disabled' : ''}>${face(h)}<b>${esc(name(h))}</b><small>${lineImg(l)} ${L(`ชนะ ${vault!.saves[h].wins}`, `${vault!.saves[h].wins} W`)}</small></button>`;
    })
    .join('');
  return `<section class="tw-box tw-step"><h4><span class="tw-num">1</span>${L('จัดทีม 3 ตัวและลำดับ', 'Pick 3 heroes and their order')} <button class="small" data-a="towerAuto" data-key="a" title="${esc(L('3 ตัวที่ชนะเยอะสุด ตัวถึกอยู่หน้า', 'your 3 best Saves, a tough one in front'))}">✨ Auto</button></h4>
    <div class="tw-cards">${cards}</div>
    ${bench ? `<p class="tw-sub">${L('ฮีโร่ในสมุด: แตะเพื่อใส่ทีม', 'Your Hero Book: tap one to add it')}</p><div class="tw-bench">${bench}</div>` : ''}
  </section>`;
}

const RULE_HELP: Record<'auto' | 'heartsOnly' | 'none', [string, string]> = {
  auto: ['ข้าวปั้นให้คนเลือดน้อยก่อนเข้าชั้น · หัวใจเมื่อทีมล้มหมด', 'Rations go to a low-HP hero before a floor · a Heart when the whole team falls'],
  heartsOnly: ['เก็บข้าวปั้นไว้ · ใช้หัวใจเมื่อทีมล้มหมดเท่านั้น', 'keep the Rations · a Heart only when the whole team falls'],
  none: ['ไม่ใช้ของเลย (ชั้นที่ไม่ใช้ของนับเป็นชั้นสะอาดของตราทอง)', 'use nothing (floors without supplies count as clean for the Coin Seal)'],
};

function suppliesHTML(t: TowerView) {
  if (!vault || !farm || roster().length < 3) return '';
  const have = vault.supplies ?? { ration: 0, spareHeart: 0 };
  const item = (k: 'ration' | 'spareHeart', icon: string, th: string, en: string, dth: string, den: string) =>
    `<div class="tw-item"><span class="tw-icon">${icon}</span><span class="tw-itxt"><b>${L(th, en)}</b><small>${L(dth, den)}</small></span>
      <span class="tw-count"><button class="tw-ib" data-a="towerTake" data-i="${k}" data-n="-1" aria-label="−" ${take[k] ? '' : 'disabled'}>−</button><b>${take[k]}</b><button class="tw-ib" data-a="towerTake" data-i="${k}" data-n="1" aria-label="+" ${take[k] < Math.min(t.rules.supplyMax, have[k]) ? '' : 'disabled'}>+</button></span>
      <small class="tw-have">${L(`มี ${have[k]}`, `have ${have[k]}`)}</small></div>`;
  const seg = (v: 'auto' | 'heartsOnly' | 'none', th: string, en: string) => `<button class="${v === rule ? 'on' : ''}" data-a="towerRule" data-i="${v}">${L(th, en)}</button>`;
  return `<section class="tw-box tw-step"><h4><span class="tw-num">2</span>${L('ของใช้ระหว่างปีน', 'Supplies for the climb')} <small>${L(`สูงสุดอย่างละ ${t.rules.supplyMax}`, `up to ${t.rules.supplyMax} each`)}</small></h4>
    <div class="tw-items">${item('ration', '🍙', 'ข้าวปั้น', 'Ration', 'ฟื้นเลือดก่อนเข้าชั้น', 'heals before a floor')}${item('spareHeart', '💗', 'หัวใจสำรอง', 'Spare Heart', 'ชุบตัวเมื่อทีมล้มหมด', 'revives when the team falls')}</div>
    <div class="tw-seg" role="group">${seg('auto', 'ใช้อัตโนมัติ', 'Auto')}${seg('heartsOnly', 'เฉพาะหัวใจ', 'Hearts only')}${seg('none', 'ไม่ใช้', 'None')}</div>
    <p class="tw-sub">${L(RULE_HELP[rule][0], RULE_HELP[rule][1])}</p>
  </section>`;
}

function climbHTML(t: TowerView) {
  if (!vault || !farm) return '';
  const r = roster();
  if (r.length < 3) return '';
  const ready = pick.length === 3 && pick.every((h) => r.includes(h)) && !busy && !stale && !loading;
  const more = 3 - pick.length;
  const need = more > 0 ? `<p class="tw-warn">${L(`เลือกฮีโร่อีก ${more} ตัว`, `pick ${more} more hero${more > 1 ? 'es' : ''}`)}</p>` : '';
  return `<section class="tw-box tw-step tw-go"><h4><span class="tw-num">3</span>${L('ปีน!', 'Climb!')}</h4>${need}
    <div class="tw-gos">
      <button class="tw-cta" data-a="towerClimb" data-i="counted" data-key="Enter" ${ready && t.left.counted > 0 ? '' : 'disabled'}>
        <b>⚔ ${L('ปีนนับผล', 'Counted climb')}</b><small>${L(`เหลือ ${t.left.counted}`, `${t.left.counted} left`)} · ⛏ ${L(`แร่ ${t.rules.orePerFloor}/ชั้น`, `${t.rules.orePerFloor} ore/floor`)} · 🌙 F${t.rules.moonFloor}</small></button>
      <button class="tw-cta alt" data-a="towerClimb" data-i="practice" data-key="p" ${ready && t.left.practice > 0 ? '' : 'disabled'}>
        <b>🏋 ${L('ฝึก', 'Practice')}</b><small>${L(`เหลือ ${t.left.practice} · ฟรี ไม่มีรางวัล`, `${t.left.practice} left · free, no rewards`)}</small></button>
    </div>
    <p class="tw-sub">${L(`ปีนนับผลทำให้ Kit สึก ${t.rules.kitWear} และตราสึก ${t.rules.sealWear} · ฝึกไม่เสียอะไร`, `A counted climb wears Kit by ${t.rules.kitWear} and each Seal by ${t.rules.sealWear} · practice costs nothing`)}</p>
  </section>`;
}

const pct = (a: number, b: number) => `${Math.round((100 * Math.max(0, a)) / Math.max(1, b))}%`;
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
      return `✦ ${esc(s)}: ${L(w[0], w[1])}`;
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
      const r = runClimb({ ...c.team, heroes }, c.floorsFull, c.seed, { band: 'full' });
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

function resultHTML() {
  const c = last;
  if (!c) return '';
  const lost = c.climb.floors.find((f) => !f.cleared);
  const counter = lost ? [...new Set(lost.tokens.filter((k) => k.k === 'countered').map((k) => (k as { mod: ModId }).mod))] : [];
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
      return `<details ${f.cleared ? '' : 'open'}><summary>${f.cleared ? '✓' : '✗'} F${f.n} · ${monIcon(f.monster)} ${esc(monName(f.monster))}${f.mods.length ? ` · ${f.mods.map((m) => esc(modName(m))).join(', ')}` : ''} <small class="muted">${fightSecs(f)}${L(' วิ', ' s')}</small></summary><ul class="tlog"><li>${team}${foe} · ${L(endWord[f.end][0], endWord[f.end][1])}${tok}</li></ul></details>`;
    })
    .join('');
  // a double KO below the top ends the climb with no lost floor: the team ran out of heroes (Codex review)
  const top = c.climb.reached >= (tower?.floors.length ?? 20);
  const why = lost
    ? `<span class="tw-why">${L(`หยุดที่ F${lost.n}`, `Stopped on F${lost.n}`)}${counter.length ? ` · ${L('โดนทาง', 'countered by')} ${counter.map((m) => `<b>${esc(modName(m))}</b> <small class="muted">(${esc(L(MOD_TIP[m][0], MOD_TIP[m][1]))})</small>`).join(', ')}` : ''}</span>`
    : c.taster
      ? `<span class="tw-why">🏆 ${L('ผ่านชั้น 1! ปีนนับผลได้เมื่อมี build ในสมุดฮีโร่ 3 ตัว', 'Floor 1 cleared! Counted climbs open with 3 Hero Book Saves')}</span>`
      : top
        ? `<span class="tw-why">🏆 ${L('ผ่านครบทุกชั้น!', 'Every floor cleared!')}</span>`
        : `<span class="tw-why">${L(`หยุดหลัง F${c.climb.reached}: ไม่มีฮีโร่เหลือ`, `Stopped after F${c.climb.reached}: no heroes left`)}</span>`;
  const rw = c.rewards;
  const got = [rw.ore ? `⛏ ${rw.ore}` : '', rw.moonstone ? `🌙 ${rw.moonstone}` : '', rw.firstClear.length ? L(`ผ่านครั้งแรก ${rw.firstClear.map((n) => 'F' + n).join(' ')}`, `first clear ${rw.firstClear.map((n) => 'F' + n).join(' ')}`) : '']
    .filter(Boolean)
    .join(' · ');
  const cols = c.columns ? `<p class="small">Pure F${Math.floor(c.columns.pure / 1e6)} · Fair F${Math.floor(c.columns.fair / 1e6)} · Full F${Math.floor(c.columns.full / 1e6)}</p>` : '';
  // the hero to train: the first one who fell on the floor that stopped the climb
  const fell = lost ? heroes.findIndex((_, i) => lost.hp[0][i] > 0 && lost.hp[1][i] <= 0) : -1;
  const loser = fell >= 0 ? heroes[fell] : undefined;
  // the Arena trains the hero: a better run there replaces its Save (the Ranked offer still decides who you get)
  const again = loser
    ? `<div class="actions"><button data-a="enterArena">${L(`ไปสนามประลอง · หา build ใหม่ให้ ${esc(name(loser))}`, `To the Arena · find ${esc(name(loser))} a better Save`)}</button></div>`
    : '';
  const watch = c.floorsFull ? `<div class="actions"><button class="tw-watch" data-a="climbShow">🎬 ${L('ดูการปีน', 'Watch the climb')}</button></div>` : '';
  // a strip of pips: one per floor tried, green cleared, red where it stopped, grey the rest of today's tower
  const total = tower?.floors.length ?? 20;
  const pips = Array.from({ length: total }, (_, i) => {
    const f = c.climb.floors.find((x) => x.n === i + 1);
    const boss = tower?.floors[i]?.kind !== 'normal' && tower?.floors[i] ? ' boss' : '';
    return `<span class="tw-pip${f ? (f.cleared ? ' ok' : ' bad') : ''}${boss}" title="F${i + 1}"></span>`;
  }).join('');
  const kind = c.taster ? L('ลองปีน', 'Taster') : c.counted ? L('ปีนนับผล', 'Counted climb') : L('ฝึก', 'Practice');
  const all = !lost && !c.taster && top;
  return `<div class="tw-box tw-result${lost ? '' : ' win'}">
    <div class="tw-rhead"><span class="tw-big"><small>${L('ถึงชั้น', 'Reached')}</small>F${c.climb.reached}</span>
      <span class="tw-rinfo"><span class="tw-kind">${kind}</span>${why}${got ? `<span class="tw-got">${got}</span>` : ''}</span>${all ? '<span class="tw-trophy">🏆</span>' : ''}</div>
    <div class="tw-pips">${pips}</div>
    ${watch}${cols}${again}${whatIfHTML()}
    <details class="tw-log"><summary>${L('บันทึกทีละชั้น', 'Floor by floor')}</summary>${lines}</details></div>`;
}

const CRAFT_NAME: Record<CraftId, [string, string]> = {
  kit1: ['Kit T1 (ผูกบัญชี)', 'Kit T1 (bound)'],
  kit2: ['Kit T2', 'Kit T2'],
  ration: ['🍙 ข้าวปั้น', '🍙 Ration'],
  spareHeart: ['💗 หัวใจสำรอง', '💗 Spare Heart'],
};
/** Workshop: craft Kit and supplies from town resources; put a Kit on a hero (+6% / +12% HP and damage in the Tower) */
function workshopHTML(t: TowerView) {
  const res = farm?.res ?? { wood: 0, ore: 0, crystal: 0 };
  const left = t.left.crafts;
  const btn = (id: CraftId) => {
    const c = t.craft.cost[id];
    const short = (['wood', 'ore', 'crystal'] as const).some((k) => (c[k] ?? 0) > res[k]);
    return `<button class="small" data-a="towerCraft" data-i="${id}" ${left > 0 && !short && !busy ? '' : 'disabled'}>${L(CRAFT_NAME[id][0], CRAFT_NAME[id][1])} ${costHTML(c, res)}</button>`;
  };
  const r = roster();
  const kits = (vault?.kit ?? [])
    .map((k) => {
      const where = k.on
        ? `<span class="small">${L('ใส่ให้', 'on')} <b>${esc(name(k.on))}</b></span> <button class="small" data-a="towerKitOff" data-i="${esc(k.id)}">${L('ถอด', 'Take off')}</button>`
        : r
            .filter((h) => !vault?.kit.some((x) => x.on === h))
            .map((h) => `<button class="small" data-a="towerKitOn" data-i="${esc(k.id)}" data-h="${esc(h)}">${esc(name(h))}</button>`)
            .join('');
      return `<div class="voffer"><span><b>Kit T${k.tier}</b> <small class="muted">${L(`ใช้ได้อีก ${k.uses}`, `${k.uses} uses`)}${k.tradable ? ` · ${L('ขายได้', 'tradable')}` : ''}</small></span><span class="vbtns">${where}</span></div>`;
    })
    .join('');
  return `<details class="tw-box"><summary><b>🛠 ${L('โรงช่าง', 'Workshop')}</b> <small class="muted">${L(`ทำได้อีก ${left}/${t.craft.perDay} วันนี้`, `${left}/${t.craft.perDay} crafts left today`)}</small></summary>
    <p class="small muted">${L('Kit เพิ่มเลือดและพลังโจมตีในหอเวท (T1 +6%, T2 +12%) · สึก 2 ครั้งต่อการปีนนับผล', 'Kit adds HP and damage in the Tower (T1 +6%, T2 +12%) · wears 2 uses a counted climb')}</p>
    <div class="tbench">${CRAFT_IDS.map(btn).join('')}</div>${kits}</details>`;
}

function boardHTML(t: TowerView) {
  const col = (title: string, tip: string, rows: TowerView['board']['fair']) =>
    `<div class="tcol"><b>${title}</b> <small class="muted">${tip}</small><ol>${rows.slice(0, 10).map((r) => `<li class="${r.me ? 'me' : ''}">${esc(r.name)} · F${r.floor} <small class="muted">${r.team.map((h) => esc(name(h))).join(' ')}</small></li>`).join('') || `<li class="muted">—</li>`}</ol></div>`;
  return `<details class="tw-box"><summary><b>🏆 ${L('กระดานหอเวท', 'Tower board')}</b></summary><div class="tboard">
    ${col('Pure', L('ไม่มี Kit ไม่มีตรา', 'no Kit, no Seals'), t.board.pure)}
    ${col('Fair', L('ของ ≤ ×1.18 (กระดานหลัก)', 'gear ≤ ×1.18 (the main one)'), t.board.fair)}
    ${col('Full', L('ของ ≤ ×1.30 · เฉลี่ย 7 ครั้งที่ดีที่สุด', 'gear ≤ ×1.30 · average of the best 7'), t.board.full)}</div></details>`;
}

/** reveal flag: the Tower opens with the first Seal, or with 3 Hero Book Saves */
export const towerRevealed = () => (vault?.seals.length ?? 0) > 0 || Object.keys(vault?.saves ?? {}).length >= 3;

/** the onboarding taster: 1 free floor, once; heroes without a Save borrow a bot build */
function tasterHTML(t: TowerView) {
  if (!t.left.taster) return '';
  return `<div class="tw-box tw-taster"><b>${L('🗼 ลองปีน 1 ชั้นฟรี', '🗼 Try 1 floor for free')}</b>
    <p class="small">${L('ทีม 3 ตัวสู้มอนสเตอร์พร้อมกัน ฮีโร่ที่ยังไม่มี build ในสมุดฮีโร่จะยืม build ของบอทมาลอง ไม่นับผล ไม่เสียอะไร', 'Three heroes fight a monster together. A hero with no Hero Book Save borrows a bot build. It does not count and costs nothing.')}</p>
    <div class="actions"><button class="primary" data-a="towerTaster" ${busy || loading ? 'disabled' : ''}>${L('ลองเลย', 'Try it')}</button></div></div>`;
}

export function towerHTML(): string {
  const t = tower;
  const retry = `<button class="small" data-a="towerRetry">${L('ลองใหม่', 'Retry')}</button>`;
  if (!t) return `<p class="muted">${loading ? L('กำลังโหลด…', 'Loading…') : `${L('ต่อเซิร์ฟเวอร์ไม่ได้', 'Cannot reach the server')} ${retry}`}</p>`;
  if (vault && !towerRevealed())
    return `<p class="muted">🔒 ${L(
      'หอเวทเปิดเมื่อได้ตราใบแรก: ชนะ 3 ครั้งขึ้นไปในรอบเดียว แล้วรับตราที่หอฮีโร่',
      'The Tower opens with your first Seal: win 3+ fights in one run, then claim the Seal in the Hero Hall',
    )}</p>`;
  reconcile();
  const warn = stale && !loading ? `<p class="small">⚠ ${L('ข้อมูลอาจไม่ล่าสุด: ปีนได้เมื่อโหลดใหม่สำเร็จ', 'This may be out of date: climbing opens after a good refresh')} ${retry}</p>` : '';
  return `<div class="tw">${warn}${headHTML(t)}${tasterHTML(t)}${resultHTML()}<div class="tw-main"><div class="tw-col">${teamHTML()}${suppliesHTML(t)}${climbHTML(t)}</div><div class="tw-col">${floorsHTML(t)}</div></div>${workshopHTML(t)}${boardHTML(t)}</div>`;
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
  switch (a) {
    case 'towerAuto':
      autoTeam();
      return '';
    case 'towerPick': {
      const h = el.dataset.h ?? '';
      pick = pick.includes(h) ? pick.filter((x) => x !== h) : pick.length < 3 ? [...pick, h] : pick;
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
        return L(`ทำ ${CRAFT_NAME[i as CraftId][0]} แล้ว`, `${CRAFT_NAME[i as CraftId][1]} made`);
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
        if (tower) tower = { ...tower, left: res.left };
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
