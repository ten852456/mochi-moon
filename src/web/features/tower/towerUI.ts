// Tower screen (v5.1 build plan task 10): today's floors, the team pick (Lead → second → Finisher, or Auto), the
// Finisher and supply rules, counted and practice climbs, the climb log with its tokens and the Pure / Fair / Full
// board. The server runs every climb (src/server/routes/tower.ts); this file shows its answer and sends the team.
// Nothing here enters the Arena: Tower teams use Hero Book Saves, Seals and Kit, which never reach a Ranked fight.
import { api, type TowerClimbView, type TowerView, type TowerToken } from '../../app/api';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { lineLabel } from '../../../sim/skills';
import { MOD_NAME, TOWER_DAY, climb as runClimb, type ModId, type TowerTeam } from '../../../sim/tower';
import { SIM_VERSION } from '../../../sim/combat';
import type { ReplayRecord } from '../../app/api';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { costHTML, farm } from '../town/farmUI';
import { setVault, vault } from '../town/vaultUI';
import { CRAFT_IDS, type CraftId } from '../../../shared/craft';

export let tower: TowerView | null = null;
/** the last climb, for this player and game day only */
let last: (TowerClimbView & { pid: string }) | null = null;
let loading: Promise<void> | null = null;
/** the last refresh failed: climbs left may be out of date, so climbing waits for a good refresh */
let stale = false;
/** the team being set up: hero ids in relay order (Lead, second, Finisher) */
let pick: string[] = [];
let finisherAt = 40;
let rule: 'auto' | 'heartsOnly' | 'none' = 'auto';
const take = { ration: 0, spareHeart: 0 };
let busy = false;

const name = (h: string) => HEROES_BY_ID[h]?.name ?? h;
const modName = (m: ModId) => L(MOD_NAME[m].th, MOD_NAME[m].en);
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

/** Auto preset: the 3 best Saves (most wins), a Seal holder on hand-off first, Finisher at 40%, auto supplies */
function autoTeam() {
  const r = roster().sort((a, b) => (vault!.saves[b].wins - vault!.saves[a].wins) || (a < b ? -1 : 1)).slice(0, 3);
  pick = r;
  finisherAt = 40;
  rule = 'auto';
  take.ration = Math.min(2, vault?.supplies?.ration ?? 0);
  take.spareHeart = Math.min(2, vault?.supplies?.spareHeart ?? 0);
}

function headHTML(t: TowerView) {
  const r = t.ruler;
  const ruler = `${L('ผู้คุมสัปดาห์นี้ (ชั้นบอส):', "This week's Ruler (boss floors):")} ${r.weak ? `${esc(lineLabel(r.weak))} +15%` : ''}${r.resist ? ` · ${esc(lineLabel(r.resist))} −15%` : ''}`;
  return `<p class="small">${L('เลือดติดตัวจากชั้นหนึ่งไปอีกชั้น · ตราทำงานตอนสลับตัว · พักทุก 5 ชั้น', 'HP carries from floor to floor · Seals fire on a tag · a rest every 5 floors')}</p>
  <p class="small">${L('ปีนนับผล', 'Counted climbs')} <b>${t.left.counted}/${t.left.bankMax}</b> · ${L('ฝึก', 'practice')} <b>${t.left.practice}</b> · ${ruler}</p>`;
}

function floorsHTML(t: TowerView) {
  const cell = (f: TowerView['floors'][number]) => {
    const boss = f.boss === 'gatekeeper' ? L('👑 ผู้เฝ้าประตู', '👑 Gatekeeper') : f.boss === 'hydra' ? L('🐉 ไฮดรา (ฟื้น 8% ทุกครั้งที่สลับ)', '🐉 Hydra (heals 8% on every tag)') : '';
    const mods = f.mods.map((m) => `<span class="tmod" title="${esc(L(MOD_TIP[m][0], MOD_TIP[m][1]))}">${esc(modName(m))}</span>`).join('');
    const cleared = last?.climb.floors.find((x) => x.n === f.n);
    const cls = cleared ? (cleared.cleared ? ' t-clear' : ' t-lost') : '';
    return `<div class="tfloor${f.boss ? ' t-boss' : ''}${cls}"><b>F${f.n}</b> <small>${esc(name(f.enemy))} · ${esc(f.by)}</small> ${boss ? `<small>${boss}</small>` : ''}${mods}</div>`;
  };
  return `<details class="fvault" ${last ? '' : 'open'}><summary><b>${L('ชั้นของวันนี้', "Today's floors")}</b> <small class="muted">${L('ทุกคนเจอชุดเดียวกัน', 'the same for everyone')}</small></summary><div class="tfloors">${t.floors.map(cell).join('')}</div></details>`;
}

function teamHTML(t: TowerView) {
  if (!vault || !farm) return `<p class="muted">${L('กำลังโหลดสมุดฮีโร่…', 'Loading your Hero Book…')}</p>`;
  const r = roster();
  if (r.length < 3)
    return `<p class="muted">${L(
      `ต้องมีฮีโร่ที่มี build ในสมุดฮีโร่ 3 ตัว (ตอนนี้ ${r.length}) · เล่นรอบในสนามประลองให้จบแล้วเก็บ build`,
      `You need 3 heroes with a Hero Book Save (you have ${r.length}) · finish Arena runs and keep their builds`,
    )}</p><div class="actions"><button class="primary" data-a="enterArena">${L('ไปสนามประลอง', 'To the Arena')}</button></div>`;
  if (!pick.length) autoTeam();
  const slot = ['Lead', L('ตัวที่ 2', 'Second'), 'Finisher'];
  const slots = [0, 1, 2]
    .map((i) => {
      const h = pick[i];
      if (!h) return `<div class="tslot empty"><small>${slot[i]}</small><span class="muted">—</span></div>`;
      const s = sealOn(h);
      const k = kitOn(h);
      return `<div class="tslot line-${HEROES_BY_ID[h]?.line}"><small>${slot[i]}</small><b>${esc(name(h))}</b>
        <small>${s ? `${esc(lineLabel(s.line))} ${s.grade}${s.roll}` : L('ไม่มีตรา', 'no Seal')} · ${k ? `Kit T${k.tier}` : L('ไม่มี Kit', 'no Kit')}</small>
        <button class="small ghost" data-a="towerPick" data-h="${esc(h)}">${L('เอาออก', 'Remove')}</button></div>`;
    })
    .join('');
  const bench = r
    .filter((h) => !pick.includes(h))
    .map((h) => `<button class="small" data-a="towerPick" data-h="${esc(h)}" ${pick.length >= 3 ? 'disabled' : ''}>${esc(name(h))} <small>${L(`ชนะ ${vault!.saves[h].wins}`, `${vault!.saves[h].wins} W`)}</small></button>`)
    .join('');
  const opt = (a: string, v: string | number, cur: string | number, label: string) => `<button class="small${v === cur ? ' primary' : ''}" data-a="${a}" data-i="${v}">${label}</button>`;
  const have = vault?.supplies ?? { ration: 0, spareHeart: 0 };
  const sup = (k: 'ration' | 'spareHeart', label: string) =>
    `<span class="tsup">${label} <button class="small ghost" data-a="towerTake" data-i="${k}" data-n="-1" ${take[k] ? '' : 'disabled'}>−</button><b>${take[k]}</b><button class="small ghost" data-a="towerTake" data-i="${k}" data-n="1" ${take[k] < Math.min(t.rules.supplyMax, have[k]) ? '' : 'disabled'}>+</button><small class="muted">/${have[k]}</small></span>`;
  const ready = pick.length === 3 && pick.every((h) => r.includes(h)) && !busy && !stale && !loading;
  return `<div class="fvault"><h4>${L('ทีม', 'Team')} <button class="small" data-a="towerAuto">Auto</button></h4>
    <div class="tslots">${slots}</div>
    <div class="tbench">${bench}</div>
    <p class="small">${L('Finisher สลับเข้าเมื่อศัตรูเหลือเลือด', 'The Finisher tags in when the enemy is at')} ${[0, 30, 40, 50, 60].map((v) => opt('towerFin', v, finisherAt, v ? `${v}%` : L('ไม่สลับ', 'never'))).join('')}</p>
    <p class="small">${L('ของใช้', 'Supplies')} ${sup('ration', L('🍙 ข้าวปั้น', '🍙 Ration'))} ${sup('spareHeart', L('💗 หัวใจสำรอง', '💗 Spare Heart'))}
      ${opt('towerRule', 'auto', rule, L('ใช้อัตโนมัติ', 'auto'))}${opt('towerRule', 'heartsOnly', rule, L('เฉพาะหัวใจ', 'hearts only'))}${opt('towerRule', 'none', rule, L('ไม่ใช้', 'none'))}</p>
    <div class="actions"><button class="primary" data-a="towerClimb" data-i="counted" ${ready && t.left.counted > 0 ? '' : 'disabled'}>${L(`ปีนนับผล (${t.left.counted})`, `Counted climb (${t.left.counted})`)}</button>
    <button data-a="towerClimb" data-i="practice" ${ready && t.left.practice > 0 ? '' : 'disabled'}>${L(`ฝึก (${t.left.practice})`, `Practice (${t.left.practice})`)}</button></div>
    <p class="muted small">${L(
      `ปีนนับผล: แร่ ${t.rules.orePerFloor} ต่อชั้น F1-${t.rules.oreFloors} · ผ่าน F${t.rules.moonFloor} ได้หินจันทร์ · Kit สึก ${t.rules.kitWear} ตราสึก ${t.rules.sealWear} · ฝึกไม่ได้และไม่เสียอะไร`,
      `Counted: ${t.rules.orePerFloor} ore a floor on F1-${t.rules.oreFloors} · clearing F${t.rules.moonFloor} gives Moonstone · Kit wears ${t.rules.kitWear}, a Seal ${t.rules.sealWear} · practice pays and costs nothing`,
    )}</p></div>`;
}

const pct = (a: number, b: number) => `${Math.round((100 * Math.max(0, a)) / Math.max(1, b))}%`;
function tokenText(k: TowerToken): string {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check
  switch (k.k) {
    case 'carried':
      return k.what === 'burn' ? L(`🔥 ไฟติดต่อ ${k.n} ชั้น`, `🔥 ${k.n} burn stacks carried`) : L(`☠ พิษติดต่อ ${k.n} ชั้น`, `☠ ${k.n} poison stacks carried`);
    case 'fired': {
      const s = lineLabel(k.seal as Line);
      const what: Record<string, [string, string]> = {
        poison: [`ศัตรูฟื้นลด ${k.n}%`, `enemy heals ${k.n}% less`],
        ice: [`แช่แข็ง ${(k.n / 10).toFixed(1)} วิ`, `frozen ${(k.n / 10).toFixed(1)} s`],
        hit: [`ตีแรกแรงขึ้น ${k.n}%`, `first hit +${k.n}%`],
        wind: [`เร็วขึ้น ${k.n}%`, `+${k.n}% haste`],
        shield: [`โล่ ${k.n}`, `${k.n} shield`],
        time: [`สกิลบนสุดชาร์จ ${k.n}%`, `top skill ${k.n}% charged`],
        dodge: [`ศัตรูเสีย ${k.n}`, `enemy loses ${k.n}`],
        gold: [`ดาเมจ +${k.n}%`, `+${k.n}% damage`],
        burn: [`ไฟ ${k.n} ชั้นติดไป`, `${k.n} burns carried`],
      };
      const w = what[k.seal] ?? ['', ''];
      return `✦ ${esc(s)}: ${L(w[0], w[1])}`;
    }
    case 'countered':
      return `⛔ ${esc(modName(k.mod))}`;
    case 'supply':
      return k.what === 'spareHeart' ? L(`💗 ${esc(name(k.hero))} ลุกขึ้นใหม่`, `💗 ${esc(name(k.hero))} stands up again`) : L('🍙 ข้าวปั้น', '🍙 Ration');
    case 'boss':
      return L(`🐉 ไฮดราฟื้น ${k.n}`, `🐉 Hydra heals ${k.n}`);
    case 'standing':
      return L('ศัตรูล้มพร้อมกันแล้วลุกที่ 1 เลือด', 'a double KO: the enemy stands again at 1 HP');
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
      const r = runClimb({ ...c.team, heroes }, c.floorsFull, c.seed, { band: 'full', ruler: c.ruler });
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

/** a part of the last climb as a replay (the browser re-runs it from its start state) */
export function partReplay(fi: number, pi: number): ReplayRecord | null {
  const c = last;
  const fl = c?.floorsFull?.[fi];
  const part = c?.climb.floors[fi]?.parts[pi];
  const hero = part && c?.team.heroes.find((h) => h.build.hero === part.hero);
  if (!c || !fl || !part || !hero) return null;
  return {
    id: `tower-${c.seed}-${fi}-${pi}`, day: TOWER_DAY, seed: part.seed, v: SIM_VERSION, winner: -1,
    a: { name: name(part.hero), build: hero.build },
    b: { name: fl.by, build: fl.enemy, ai: fl.by === 'Mochi bot' },
    tower: { start: part.start, ...(part.stopAt ? { stopAt: part.stopAt } : {}), ...(part.fatigueAt ? { fatigueAt: part.fatigueAt } : {}), floor: fl.n, end: part.end },
  };
}

const endWord: Record<string, [string, string]> = { clear: ['ผ่าน', 'clear'], ko: ['ล้ม', 'KO'], swap: ['สลับ', 'swap'], time: ['หมดเวลา', 'time'] };

function resultHTML() {
  const c = last;
  if (!c) return '';
  const lost = c.climb.floors.find((f) => !f.cleared);
  const counter = lost ? [...new Set(lost.parts.flatMap((p) => p.tokens.filter((k) => k.k === 'countered').map((k) => (k as { mod: ModId }).mod)))] : [];
  const lines = c.climb.floors
    .map((f, fi) => {
      const parts = f.parts
        .map((p, pi) => `<li>${c.floorsFull ? `<button class="small ghost" data-a="towerWatch" data-i="${fi}:${pi}" title="${esc(L('ดูไฟต์นี้', 'Watch this fight'))}">▶</button> ` : ''}<b>${esc(name(p.hero))}</b> ${pct(p.hp[0], p.maxHp)}→${pct(p.hp[1], p.maxHp)} · ${L('ศัตรู', 'enemy')} ${pct(p.foe[0], p.foeMax)}→${pct(p.foe[1], p.foeMax)} · ${L(endWord[p.end][0], endWord[p.end][1])}${
          p.tokens.length ? `<br><small>${p.tokens.map(tokenText).join(' · ')}</small>` : ''
        }</li>`)
        .join('');
      return `<details ${f.cleared ? '' : 'open'}><summary>${f.cleared ? '✓' : '✗'} F${f.n} · ${esc(name(f.enemy))}${f.mods.length ? ` · ${f.mods.map((m) => esc(modName(m))).join(', ')}` : ''}</summary><ul class="tlog">${parts}</ul></details>`;
    })
    .join('');
  const why = lost
    ? `<p>${L(`หยุดที่ F${lost.n}`, `Stopped on F${lost.n}`)}${counter.length ? ` · ${L('โดนทาง', 'countered by')} ${counter.map((m) => `<b>${esc(modName(m))}</b> <small class="muted">(${esc(L(MOD_TIP[m][0], MOD_TIP[m][1]))})</small>`).join(', ')}` : ''}</p>`
    : c.taster
      ? `<p>🏆 ${L('ผ่านชั้น 1! ปีนนับผลได้เมื่อมี build ในสมุดฮีโร่ 3 ตัว', 'Floor 1 cleared! Counted climbs open with 3 Hero Book Saves')}</p>`
      : `<p>🏆 ${L('ผ่านครบทุกชั้น!', 'Every floor cleared!')}</p>`;
  const rw = c.rewards;
  const got = [rw.ore ? `⛏ ${rw.ore}` : '', rw.moonstone ? `🌙 ${rw.moonstone}` : '', rw.firstClear.length ? L(`ผ่านครั้งแรก ${rw.firstClear.map((n) => 'F' + n).join(' ')}`, `first clear ${rw.firstClear.map((n) => 'F' + n).join(' ')}`) : '']
    .filter(Boolean)
    .join(' · ');
  const cols = c.columns ? `<p class="small">Pure F${Math.floor(c.columns.pure / 1e6)} · Fair F${Math.floor(c.columns.fair / 1e6)} · Full F${Math.floor(c.columns.full / 1e6)}</p>` : '';
  const loser = lost?.parts.at(-1)?.hero;
  // the Arena trains the hero: a better run there replaces its Save (the Ranked offer still decides who you get)
  const again = loser
    ? `<div class="actions"><button data-a="enterArena">${L(`ไปสนามประลอง · หา build ใหม่ให้ ${esc(name(loser))}`, `To the Arena · find ${esc(name(loser))} a better Save`)}</button></div>`
    : '';
  const watch = c.floorsFull ? `<div class="actions"><button class="small" data-a="climbShow">${L('🎬 ดูการปีน', '🎬 Watch the climb')}</button></div>` : '';
  return `<div class="fvault tresult"><h4>${c.taster ? L('ลองปีน', 'Taster') : c.counted ? L('ผลปีนนับผล', 'Counted climb') : L('ผลการฝึก', 'Practice climb')}: F${c.climb.reached}</h4>${why}${watch}${got ? `<p>${got}</p>` : ''}${cols}${again}${whatIfHTML()}${lines}</div>`;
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
  return `<details class="fvault"><summary><b>${L('โรงช่าง', 'Workshop')}</b> <small class="muted">${L(`ทำได้อีก ${left}/${t.craft.perDay} วันนี้`, `${left}/${t.craft.perDay} crafts left today`)}</small></summary>
    <p class="small muted">${L('Kit เพิ่มเลือดและพลังโจมตีในหอเวท (T1 +6%, T2 +12%) · สึก 2 ครั้งต่อการปีนนับผล', 'Kit adds HP and damage in the Tower (T1 +6%, T2 +12%) · wears 2 uses a counted climb')}</p>
    <div class="tbench">${CRAFT_IDS.map(btn).join('')}</div>${kits}</details>`;
}

function boardHTML(t: TowerView) {
  const col = (title: string, tip: string, rows: TowerView['board']['fair']) =>
    `<div class="tcol"><b>${title}</b> <small class="muted">${tip}</small><ol>${rows.slice(0, 10).map((r) => `<li class="${r.me ? 'me' : ''}">${esc(r.name)} · F${r.floor} <small class="muted">${r.team.map((h) => esc(name(h))).join(' ')}</small></li>`).join('') || `<li class="muted">—</li>`}</ol></div>`;
  return `<details class="fvault"><summary><b>${L('กระดานหอเวท', 'Tower board')}</b></summary><div class="tboard">
    ${col('Pure', L('ไม่มี Kit ไม่มีตรา', 'no Kit, no Seals'), t.board.pure)}
    ${col('Fair', L('ของ ≤ ×1.18 (กระดานหลัก)', 'gear ≤ ×1.18 (the main one)'), t.board.fair)}
    ${col('Full', L('ของ ≤ ×1.30 · เฉลี่ย 7 ครั้งที่ดีที่สุด', 'gear ≤ ×1.30 · average of the best 7'), t.board.full)}</div></details>`;
}

/** reveal flag: the Tower opens with the first Seal, or with 3 Hero Book Saves */
export const towerRevealed = () => (vault?.seals.length ?? 0) > 0 || Object.keys(vault?.saves ?? {}).length >= 3;

/** the onboarding taster: 1 free floor, once; heroes without a Save borrow a bot build */
function tasterHTML(t: TowerView) {
  if (!t.left.taster) return '';
  return `<div class="fvault ttaster"><b>${L('🗼 ลองปีน 1 ชั้นฟรี', '🗼 Try 1 floor for free')}</b>
    <p class="small">${L('ทีม 3 ตัวผลัดกันสู้ ฮีโร่ที่ยังไม่มี build ในสมุดฮีโร่จะยืม build ของบอทมาลอง ไม่นับผล ไม่เสียอะไร', 'Three heroes take turns. A hero with no Hero Book Save borrows a bot build. It does not count and costs nothing.')}</p>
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
  return warn + headHTML(t) + tasterHTML(t) + resultHTML() + teamHTML(t) + workshopHTML(t) + floorsHTML(t) + boardHTML(t);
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
    case 'towerFin':
      finisherAt = Number(i) || 0;
      return '';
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
        const res = await api.towerClimb({ playerId: pid, heroes: team, finisherAt: 40, supplyRule: 'none', supplies: { ration: 0, spareHeart: 0 }, counted: false, taster: true });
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
        const res = await api.towerClimb({ playerId: pid, heroes: pick, finisherAt, supplyRule: rule, supplies: { ...take }, counted: i === 'counted' });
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
