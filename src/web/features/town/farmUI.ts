// Farm (idle town) screens: the resource bar, the lumber yard / mine / shrine cards, the arena gate (runs left,
// tickets), hero unlocks, the work egg and the season monument. Rules live in src/sim/farm.ts; the server decides
// everything (src/server/routes/farm.ts) and this file only shows its answer and sends actions.
import { api, type FarmBuilding, type FarmOpReq, type FarmView, type FeedRow } from '../../app/api';
import { chainOn } from '../chain/chainMode';
import { IMAGES } from '../../art/assets';
import { COLOUR_SETS, RARITY_COLOUR, setMyWear } from '../../art/chibi';
import * as C from '../../../sim/cosmetics';
import { eggFrom, eggImg, eggName, eggTime } from './eggs';
import * as HS from './hatchShow';
import { L } from '../../../shared/i18n';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import { LINE_ICON, LINE_NAME } from '../../../sim/skills';
import * as F from '../../../sim/farm';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { GOLD_LV, MOON_LV, nextLookAt } from './townLooks';
import { BUILDING_BY_ID } from './townData';

export let farm: FarmView | null = null;
/** the hatch that was just shown (the Hatchery's reveal card), until the next egg action */
let lastHatch: { got: string; rarity: C.Rarity; dupe: number } | null = null;
/** Take a new farm view (also the player's worn looks, which every screen draws with). */
export function setFarm(f: FarmView) {
  farm = f;
  gotAt = Date.now();
  setMyWear(f.wear);
}
/** Send farm ops from another window (the Dressing Room) and take the answer; a fetch that started before it is dropped. */
export async function sendFarmOps(ops: Parameters<typeof api.farmOps>[1]): Promise<FarmView> {
  actionGen++;
  const next = await api.farmOps(M.playerId(), ops);
  actionGen++;
  setFarm(next);
  return next;
}
export let feed: FeedRow[] = [];
/** local time when `farm` arrived (the countdowns run from it) */
let gotAt = 0;
/** local time the farm view on screen arrived (the "Welcome back" sheet waits for one of this session) */
export const farmGotAt = () => gotAt;
let loading: Promise<void> | null = null;
/** bumped by every farm action: a fetch that started before the latest action must not overwrite its answer */
let actionGen = 0;

const name = (h: string) => HEROES_BY_ID[F.heroType(h)]?.name ?? h;
/** who can work: each hero of the Hero Hall in the Guild's town, else each hero type owned */
const crew = (f: FarmView) => f.crew ?? f.owned;

/** Fetch the farm (the town calls this on entry and the timer refreshes it). */
export function loadFarm(onDone?: () => void): Promise<void> {
  const gen = actionGen;
  if (!loading) loadFailed = null; // a new try: the cards say "Loading…" again
  const p = (loading ??= Promise.all([api.farm(M.playerId()), (chainOn() ? import('../chain/socialChain').then((S) => S.chainFeed()) : api.feed()).catch(() => ({ rows: [] as FeedRow[] }))])
    .then(([f, fd]) => {
      feed = fd.rows;
      loadFailed = null;
      if (gen !== actionGen) return; // an action answered meanwhile: its farm is newer than this one
      setFarm(f);
    })
    .catch((e: unknown) => {
      // server down: the game still works without the farm, and the town says so with a Retry (loadStateHTML). A town
      // that is already on screen stays as it is (the next refresh tries again)
      if (!farm) loadFailed = e ?? 'failed';
    })
    .finally(() => {
      loading = null;
    }));
  // every caller hears the end, also one that joined a fetch already on its way
  if (onDone) void p.then(onDone);
  return p;
}

/** why the last town fetch failed while there is no town to show (null: loaded, or still loading) */
let loadFailed: unknown = null;
export const farmLoadFailed = () => !farm && loadFailed !== null;
/**
 * What the town shows in place of its numbers while there is no farm: "Loading your town…", or, once the fetch
 * failed, "Could not reach the town" with a Retry button (it used to say Loading forever; playtest audit 2026-12-06).
 * A refusal the server explained (too many new towns from one address) is shown in its own words.
 */
export function loadStateHTML(tag: 'p' | 'span' = 'p'): string {
  if (!farmLoadFailed()) return `<${tag} class="${tag === 'span' ? 'tres-load ' : ''}muted">${L('กำลังโหลดเมือง…', 'Loading your town…')}</${tag}>`;
  const told = /^4\d\d /.test(loadFailed instanceof Error ? loadFailed.message : '');
  const why = told ? errText(loadFailed) : L('ติดต่อเมืองไม่ได้', 'Could not reach the town');
  return `<${tag} class="tn-fail" role="alert"><span>${esc(why)}</span> <button class="tn-retry" data-a="farmRetry">${L('ลองใหม่', 'Retry')}</button></${tag}>`;
}

/** Load the farm again after something changed on the server: a request already on its way is from before the change, so it is waited out first. */
export const reloadFarm = (onDone?: () => void): Promise<void> => (loading ?? Promise.resolve()).then(() => loadFarm(onDone));

/** Heroes the hero pick may offer (null: no farm data or the gate is off → every hero). */
// owned + today's rotation (the server also accepts yesterday's rotation, for a run picked just before midnight)
export const usablePool = (): string[] | null => (farm && farm.runLimit ? [...new Set([...farm.owned, ...farm.rotation])] : null);
/** ranked needs a ticket (casual is always free) */
export const outOfRuns = () => !!farm && farm.runLimit && farm.runsLeft <= 0;
export const rankedTickets = () => (farm ? farm.runsLeft : 0);

// ---------- icons ----------
const IMG = IMAGES as unknown as Record<string, string | undefined>;
const ICON: Record<string, [string, string]> = {
  wood: ['resWood', '🪵'], ore: ['resOre', '🪨'], crystal: ['resCrystal', '💎'], ticket: ['ticket', '🎟️'],
  stardust: ['stardust', '✨'], moonstone: ['itemMoonstone', '🌙'], egg: ['egg', '🥚'], eggReady: ['eggCracking', '🐣'], monument: ['monument', '🗿'],
};
const CARD_RES = new Set(['wood', 'ore', 'crystal', 'ticket', 'stardust', 'moonstone']);
export function resIcon(k: string, big = false) {
  const [key, emoji] = ICON[k] ?? ['', '•'];
  const src = IMG[key];
  // a resource's picture opens its card anywhere (hover, long press, tap)
  const card = CARD_RES.has(k) ? ` data-item="res:${k}"` : '';
  return src ? `<img class="ficon${big ? ' big' : ''}"${card} src="${src}" alt="" aria-hidden="true">` : `<span class="ficon e${big ? ' big' : ''}"${card} aria-hidden="true">${emoji}</span>`;
}
const RES_NAME: Record<string, [string, string]> = {
  wood: ['ไม้', 'wood'], ore: ['แร่', 'ore'], crystal: ['คริสตัล', 'crystal'], stardust: ['ผงดาว', 'stardust'], ticket: ['ตั๋ว', 'tickets'],
};
export const resName = (k: string) => L(...(RES_NAME[k] ?? [k, k]));
export const costHTML = (c: Partial<Record<string, number>>, have?: Record<string, number>) =>
  Object.entries(c)
    .filter(([, v]) => v)
    .map(([k, v]) => `<span class="fcost${have && (have[k] ?? 0) < (v ?? 0) ? ' short' : ''}">${resIcon(k)}${v}</span>`)
    .join(' ');
const have = (f: FarmView) => ({ ...f.res, stardust: f.stardust });

// ---------- landmarks ----------
const fmtLeft = (ms: number) => {
  if (ms <= 0) return L('เต็มแล้ว', 'full');
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? L(`เต็มใน ${Math.floor(m / 60)} ชม. ${m % 60} น.`, `full in ${Math.floor(m / 60)}h ${m % 60}m`) : L(`เต็มใน ${m} น.`, `full in ${m}m`);
};

/** Ticks the "full in …" countdowns between server refreshes. */
export function tickFarm(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('[data-full-at]').forEach((el) => {
    el.textContent = fmtLeft(Number(el.dataset.fullAt) - Date.now());
  });
}

/** "⏰ +1.2 h" on a worker who wears a Seal (Overtime: that many more hours of output each morning) */
function overtimeTag(b: FarmBuilding, hero: string): string {
  const o = farm?.overtime?.find((x) => x.b === b && x.hero === hero);
  if (!o) return '';
  const res = resIcon(F.RES_OF[b]);
  return ` <span class="ffit" title="${esc(L(`ตราของฮีโร่ตัวนี้: +${o.hours} ชม. ของงานนี้ทุกเช้า (ได้ตอนเก็บครั้งแรกของวัน)`, `This hero's Seal: +${o.hours} h of this job every morning (paid at the day's first collect)`))}">⏰ +${o.hours} ${L('ชม.', 'h')} ${res}${farm?.overtimeReady ? ' ✓' : ''}</span>`;
}
// ---------- worker mastery (display: one ✦ per 10 levels; the rule stays +1% a level, sim/farm.ts) ----------
/** a ✦ badge every this many mastery levels (each one is +10% at that job) */
export const MASTERY_BADGE_EVERY = 10;
/** "✦2 · mastery 23" with what it means in its title */
export function masteryHTML(lv: number): string {
  const k = Math.floor(lv / MASTERY_BADGE_EVERY);
  const nextAt = (k + 1) * MASTERY_BADGE_EVERY;
  const tip = L(
    `ความชำนาญงานนี้ Lv${lv}: ผลผลิตที่นี่ +${lv}% · ทุก ${MASTERY_BADGE_EVERY} เลเวลได้ ✦ (+${MASTERY_BADGE_EVERY}%)${lv < F.MASTERY_MAX ? ` · ✦ ถัดไปที่ Lv${Math.min(nextAt, F.MASTERY_MAX)}` : ''}`,
    `Mastery here Lv${lv}: +${lv}% output at this job · a ✦ every ${MASTERY_BADGE_EVERY} levels (+${MASTERY_BADGE_EVERY}%)${lv < F.MASTERY_MAX ? ` · next ✦ at Lv${Math.min(nextAt, F.MASTERY_MAX)}` : ''}`,
  );
  return `<span class="fmastery" title="${esc(tip)}">${k ? `<b>✦${k}</b> ` : ''}${L('ชำนาญ', 'mastery')} ${lv}</span>`;
}
/** heroes who reached a new ✦ between two farm views (a collect adds mastery): the toast, or '' */
export function masteryUps(before: FarmView | null, after: FarmView | null): string {
  if (!before || !after) return '';
  const out: string[] = [];
  for (const b of F.BUILDING_IDS)
    for (const j of after.jobs[b]) {
      const was = before.jobs[b].find((x) => x.hero === j.hero)?.mastery;
      if (was === undefined) continue;
      const k = Math.floor(j.mastery / MASTERY_BADGE_EVERY);
      if (k > Math.floor(was / MASTERY_BADGE_EVERY)) {
        const where = BUILDING_BY_ID[b]?.name ?? b;
        out.push(L(`✦${k} ${name(j.hero)} ชำนาญ${where}ถึง Lv${j.mastery}! ผลผลิตที่นี่ +${j.mastery}%`, `✦${k} ${name(j.hero)} reached mastery ${j.mastery} at the ${where}! +${j.mastery}% output there`));
      }
    }
  return out.join(' · ');
}

export function landmarkHTML(b: FarmBuilding, heroArt: (id: string) => string): string {
  const f = farm;
  if (!f) return loadStateHTML();
  const res = F.RES_OF[b];
  const lv = f.lv[b];
  const jobs = f.jobs[b];
  const ready = jobs.reduce((a, j) => a + j.ready, 0);
  const fitsLines = F.AFFINITY[b].map((l) => LINE_ICON[l]).join(' ');
  const rows = jobs
    .map((j) => {
      const fullAt = gotAt + j.fullIn;
      return `<div class="fjob${j.fill >= 1 ? ' full' : ''}">${heroArt(j.hero)}<div class="fjob-main">
        <b>${esc(name(j.hero))}</b>${overtimeTag(b, j.hero)} ${masteryHTML(j.mastery)}${j.fits ? ` <span class="ffit" title="${L('ถนัดงานนี้ +25%', 'fits this job +25%')}">★ +25%</span>` : ''}${j.fast ? ` <span class="ffit">${L('กะแรกเร็วพิเศษ!', 'speedy first shift!')}</span>` : ''}
        <div class="fbar"><i style="width:${Math.round(j.fill * 100)}%"></i></div>
        <small>${resIcon(res)} ${j.ready} · <span data-full-at="${fullAt}">${fmtLeft(j.fullIn)}</span></small></div>
        <button class="ghost small" data-a="farmRecall" data-i="${j.hero}">${L('เรียกกลับ', 'Recall')}</button></div>`;
    })
    .join('');
  const free = f.slots[b] - jobs.length;
  const idle = crew(f).filter((h) => !F.BUILDING_IDS.some((x) => f.jobs[x].some((j) => j.hero === h)));
  // heroes whose line fits this landmark first
  idle.sort((a, c) => Number(F.fits(c, b)) - Number(F.fits(a, b)));
  const send = free > 0 && idle.length
    ? `<div class="fsend"><span class="muted">${L(`ส่งฮีโร่มาทำงาน (ว่าง ${free} ช่อง):`, `Send a hero (${free} free slot${free > 1 ? 's' : ''}):`)}</span>${idle
        .map((h) => `<button class="chip" data-a="farmSend" data-i="${b}" data-h="${h}">${F.fits(h, b) ? '★ ' : ''}${esc(name(h))}</button>`)
        .join('')}</div>`
    : free > 0
      ? `<p class="muted">${L('ไม่มีฮีโร่ว่าง', 'No free hero')}</p>`
      : '';
  // levels never end (incremental layer): Lv2–5 add slots and storage, Lv6+ add +15% output, ×2 every 10th level
  const cost = F.upgradeCost(lv);
  const multNow = F.outputMult(b, lv);
  const multNext = F.outputMult(b, lv + 1);
  const maxed = lv >= F.maxLvOf(b);
  const next = maxed
    ? L('เลเวลสูงสุดแล้ว', 'Max level')
    : lv < F.TABLE_LV
    ? L(`Lv${lv + 1}: ${F.SLOTS[lv]} ช่อง · เก็บได้ ${F.STORAGE_H[lv]} ชม.`, `Lv${lv + 1}: ${F.SLOTS[lv]} slots · holds ${F.STORAGE_H[lv]} h`)
    : nextStepText(b, lv, multNow, multNext);
  // a new town's ruin (Lv0, town-progression): half output; the upgrade to Lv1 is its repair
  const ruin = lv <= F.RUIN_LV;
  const dmg = ruin
    ? `<p class="fwarn">${L('ซากอาคาร: ผลิตได้ครึ่งเดียวจนกว่าจะซ่อม', 'Ruined: half output until repaired')}</p>`
    : f.damaged === b
    ? `<p class="fwarn">${L('ภัยพิบัติจากซีซั่นก่อน: ผลิตได้ครึ่งเดียวจนกว่าจะซ่อม', "Last season's calamity: half output until repaired")} <button class="small" data-a="farmRepair">${L('ซ่อม', 'Repair')} ${costHTML(F.REPAIR_COST, have(f))}</button></p>`
    : '';
  return `<div class="flandmark">
    <p class="muted">Lv${lv}${multNow > 1 ? ` · ×${multNow.toFixed(2)}` : ''} · ${L(`${f.slots[b]} ช่อง · เก็บได้ ${F.storageHOf(lv)} ชม. · ถนัด`, `${f.slots[b]} slot${f.slots[b] > 1 ? 's' : ''} · holds ${F.storageHOf(lv)} h · suits`)} ${fitsLines} · ${L('คลัง', 'warehouse')} ${f.res[res]}/${f.caps[res]}</p>
    ${dmg}${rows}${send}
    <div class="actions">
      <button class="primary" data-a="farmCollect" data-i="${b}" ${ready ? '' : 'disabled'}>${L('เก็บ', 'Collect')} ${resIcon(res)} ${ready}</button>
      <button data-a="farmUpgrade" data-i="${b}" title="${next}" ${maxed ? 'disabled' : ''}>${maxed ? L('เลเวลสูงสุด', 'Max level') : `${ruin ? L('ซ่อม', 'Repair') : L('อัปเกรด', 'Upgrade')} ${costHTML(cost, have(f))}`}</button>
    </div>
    <p class="muted small">${next}</p>
  </div>`;
}

/**
 * What the next level brings past Lv5 (the incremental layer: +15% a level, ×2 every 10th): the big step it leads to
 * ("4 more levels to ×2 + the gold look") rather than the +15% of one level (owner 2026-12-12: upgrades must feel like
 * steps). The numbers are sim/farm.ts's; this only says them.
 */
function nextStepText(b: FarmBuilding, lv: number, now: number, next: number): string {
  const n = lv + 1;
  if ((n - F.TABLE_LV) % 10 === 0) {
    const look = nextLookAt(b, lv) === n ? (n === GOLD_LV ? L(' + หน้าตาทอง', ' + the gold look') : n === MOON_LV ? L(' + หน้าตาจันทรา', ' + the moon look') : '') : '';
    return L(`Lv${n}: ผลผลิต ×2${look}! (×${now.toFixed(2)} → ×${next.toFixed(2)})`, `Lv${n}: output ×2${look}! (×${now.toFixed(2)} → ×${next.toFixed(2)})`);
  }
  const to = F.TABLE_LV + Math.ceil((n - F.TABLE_LV) / 10) * 10;
  const left = to - lv;
  const look = nextLookAt(b, lv) === to ? (to === GOLD_LV ? L(' + หน้าตาทอง', ' + the gold look') : L(' + หน้าตาจันทรา', ' + the moon look')) : '';
  return L(
    `อีก ${left} เลเวลถึง ×2${look} (Lv${to}) · ตอนนี้ ×${now.toFixed(2)}`,
    `${left} more level${left > 1 ? 's' : ''} to ×2${look} (Lv${to}) · now ×${now.toFixed(2)}`,
  );
}

// ---------- arena gate ----------
export function arenaGateHTML(): string {
  const f = farm;
  if (!f || !f.runLimit) return '';
  const canCraft = f.crafted < F.TICKET_CRAFT_CAP && f.tickets < F.TICKET_HOLD;
  return `<div class="fgate">
    <p>${L(`ทั่วไป: ฟรี ไม่จำกัด · แรงค์: ตั๋วฟรี <b>${f.free}</b> (วันละ ${F.FREE_RUNS} สะสมได้ ${F.FREE_BANK}) + ตั๋วที่ทำ <b>${f.tickets}</b>/${F.TICKET_HOLD} · ชนะ ${F.RANKED_REFUND_WINS}+ ได้ตั๋วคืน`, `Casual: free, unlimited · Ranked: free tickets <b>${f.free}</b> (${F.FREE_RUNS} a day, bank ${F.FREE_BANK}) + crafted <b>${f.tickets}</b>/${F.TICKET_HOLD} · ${F.RANKED_REFUND_WINS}+ wins refunds the ticket`)}</p>
    <div class="actions"><button data-a="farmCraft" ${canCraft ? '' : 'disabled'}>${L('ทำตั๋ว', 'Craft a ticket')} ${costHTML(F.TICKET_COST, have(f))}</button>
    <span class="muted">${L(`วันนี้ทำแล้ว ${f.crafted}/${F.TICKET_CRAFT_CAP}`, `crafted today ${f.crafted}/${F.TICKET_CRAFT_CAP}`)}</span></div>
  </div>`;
}

// ---------- hero hall: unlocks, rotation ----------
/**
 * The Hero Hall's heroes (owner 2026-12-03: what you have and what is left to unlock): every hero as a card in the
 * same words and colours as the hero pick (มีแล้ว / ทดลองเล่น / ยังไม่มี), whether its Hero Book build is in (the
 * Tower needs 3), and the next unlock's price with whether you have enough. `saves`: the store's Hero Book.
 */
export function hallFarmHTML(saves: Record<string, unknown> = {}, art: (id: string) => string = () => ''): string {
  const f = farm;
  if (!f) return '';
  const cost = F.adoptCost(f);
  const w = have(f);
  const enough = (w.stardust ?? 0) >= (cost.stardust ?? 0) && (w.crystal ?? 0) >= (cost.crystal ?? 0);
  const bar = (label: string, n: number, need: number, col: string) => {
    const ok = n >= need;
    return `<div class="hh-need"><span>${label} ${n} / ${need} · <b class="${ok ? 'ok' : 'no'}">${ok ? L('พอแล้ว', 'enough') : L('ยังไม่พอ', 'not enough')}</b></span><i><u style="width:${Math.min(100, Math.round((n / Math.max(1, need)) * 100))}%;background:${col}"></u></i></div>`;
  };
  const owned = f.owned.length;
  const built = f.owned.filter((h) => saves[h]).length;
  const all = owned >= HEROES.length;
  const head = `<div class="hh-head">
    <span class="hh-sum own-have"><b>${owned} / ${HEROES.length}</b><small>${L('มีแล้ว', 'yours')}</small></span>
    <span class="hh-sum own-trial"><b>${f.rotation.filter((h) => !f.owned.includes(h)).length}</b><small>${L('ทดลองเล่นวันนี้', 'trial today')}</small></span>
    <span class="hh-sum hh-build"><b>${Math.min(built, 3)} / 3</b><small>${L('build พร้อมปีนหอเวท', 'builds for the Tower')}</small></span>
    ${all ? '' : `<div class="hh-next"><b>${L(`ปลดฮีโร่ตัวต่อไป: ${cost.stardust} ผงดาว + ${cost.crystal} คริสตัล`, `Next unlock: ${cost.stardust} stardust + ${cost.crystal} crystal`)}</b>${bar(L('ผงดาว', 'Stardust'), w.stardust ?? 0, cost.stardust ?? 0, '#ffd572')}${bar(L('คริสตัล', 'Crystal'), w.crystal ?? 0, cost.crystal ?? 0, '#c49cff')}</div>`}
  </div>`;
  const order = (h: string) => (f.owned.includes(h) ? 0 : f.rotation.includes(h) ? 1 : 2);
  const cards = [...HEROES]
    .sort((a, b) => order(a.id) - order(b.id))
    .map((h) => {
      const st = f.owned.includes(h.id) ? 'have' : f.rotation.includes(h.id) ? 'trial' : 'none';
      const badge = st === 'have' ? L('มีแล้ว', 'Yours') : st === 'trial' ? L('ทดลองเล่น', 'Trial') : L('ยังไม่มี', 'Not yours');
      const note =
        st === 'have'
          ? saves[h.id] ? `<small class="hh-ok">${L('มี build ✓', 'build ✓')}</small>` : `<small>${L('ยังไม่มี build', 'no build yet')}</small>`
          : st === 'trial'
            ? `<small>${L('สนามได้วันนี้ · งานเมืองและหอเวทไม่ได้', 'Arena today · not town jobs or the Tower')}</small>`
            : `<small>${saves[h.id] ? L('มี build แล้ว: ปลดแล้วใช้หอเวทได้เลย', 'has a build: unlock it for the Tower') : L('อาจมาให้ทดลองเล่นวันอื่น', 'may come as a trial another day')}</small>`;
      const act = st === 'have' ? '' : `<button class="small${enough ? ' primary' : ''}" data-a="farmUnlock" data-i="${h.id}" ${enough ? '' : 'disabled'}>${enough ? L('ปลด · มีพอ', 'Unlock · enough') : L('ปลด · ยังไม่พอ', 'Unlock · not enough')}</button>`;
      return `<div class="hh-card own-${st}"><span class="hh-badge">${badge}</span>${art(h.id)}<b>${esc(h.name)}</b><span class="hh-line">${LINE_ICON[h.line]} ${L(`สาย${LINE_NAME[h.line]}`, LINE_NAME[h.line])}</span>${note}${act}</div>`;
    })
    .join('');
  return `<div class="hh">${head}<div class="hh-grid">${cards}</div>
    <p class="muted small">${L('ราคาปลดขึ้นทีละตัว · ผงดาวได้จากการเล่นรอบในสนามให้จบ · ทุกตัวแรงเท่ากันสำหรับทุกคน', 'Each unlock costs more than the last · stardust comes from finished Arena runs · every hero is equally strong for everyone')}</p></div>`;
}

// ---------- work egg ----------
export const rarityName = (r: C.Rarity) => ({ common: L('ธรรมดา', 'Common'), rare: L('หายาก', 'Rare'), epic: L('มหากาพย์', 'Epic'), legendary: L('ตำนาน', 'Legendary') })[r];
/** "Kimono · Sakura" */
export function variantName(id: string) {
  const v = C.parseVariant(id);
  if (!v) return id;
  const part = v.part.cls ? `${L(...C.slotName(v.part.slot))} ${name(v.part.cls)}` : L(v.part.th, v.part.en);
  return `${part} · ${L(COLOUR_SETS[v.n - 1].th, COLOUR_SETS[v.n - 1].en)}`;
}

export function eggHTML(_open = false): string {
  const f = farm;
  if (!f) return '';
  const pct = (p: number) => (p * 100).toFixed(p > 0 && p < 0.1 ? 1 : 0) + '%';
  // the machines: busy ones count down (tickHatch), empty ones take a dragged egg, unbuilt ones show their price
  const built = f.machines.length;
  const machines = Array.from({ length: F.MACHINES_MAX }, (_, i) => {
    if (i >= built) {
      const next = i === built && f.machineCost;
      const cost = next ? Object.entries(f.machineCost!).map(([k, n]) => `${resIcon(k)} ${n}`).join(' ') : '';
      const can = next && Object.entries(f.machineCost!).every(([k, n]) => f.res[k as 'wood'] >= (n ?? 0));
      return `<div class="hm hm-off"><div class="hm-glass">🔒</div><b>${L(`เครื่องที่ ${i + 1}`, `Machine ${i + 1}`)}</b>${
        next
          ? `<small>${cost}</small><button class="small" data-a="farmBuildMachine" ${can ? '' : 'disabled'}>${L('สร้าง', 'Build')}</button>`
          : `<small class="muted">${L(`สร้างเครื่องที่ ${i} ก่อน`, `Build machine ${i} first`)}</small>`
      }</div>`;
    }
    const m = f.machines[i];
    if (!m)
      return `<div class="hm hm-empty${pickEgg != null ? ' hm-want' : ''}" data-a="farmIncubate" data-n="${i}" data-drop="${i}" role="button" tabindex="0" aria-label="${L(`ใส่ไข่ในเครื่องที่ ${i + 1}`, `Put an egg in machine ${i + 1}`)}">
        <div class="hm-glass"><span class="hm-plus">＋</span></div><b>${L(`เครื่องที่ ${i + 1}`, `Machine ${i + 1}`)}</b><small class="muted">${pickEgg != null ? L('แตะเพื่อใส่ไข่', 'Tap to put the egg in') : L('ลากไข่มาวางที่นี่', 'Drag an egg here')}</small></div>`;
    const end = gotAt + m.left;
    const ready = m.left <= 0;
    return `<div class="hm hm-busy${ready ? ' hm-ready' : ''}" data-hatch-at="${end}" data-hatch-total="${m.total}">
      <div class="hm-glass">${eggImg(m.kind, 'big', ready)}</div><b>${eggName(m.kind)}</b>
      <div class="fbar"><i style="width:${m.total ? Math.round((1 - m.left / m.total) * 100) : 100}%"></i></div>
      <small class="hm-left">${fmtHatch(m.left)}</small>
      <button class="primary small" data-a="farmHatch" data-i="${i}" ${ready ? '' : 'disabled'}>${L('ฟัก!', 'Hatch!')}</button></div>`;
  }).join('');
  const bag = f.eggs.length
    ? f.eggs
        .map(
          (e, i) => `<button class="hegg${pickEgg === i ? ' sel' : ''}" data-a="farmEggPick" data-i="${i}" data-egg="${i}" aria-pressed="${pickEgg === i}" aria-label="${eggName(e.kind)}" title="${L('ลากไปใส่เครื่อง หรือแตะแล้วแตะเครื่อง', 'Drag it into a machine, or tap it then tap a machine')}">
          ${eggImg(e.kind, 'big')}<b>${eggName(e.kind)}</b><small>${L(`ฟัก ${eggTime(e.min)}`, `${eggTime(e.min)} to hatch`)}</small></button>`,
        )
        .join('')
    : `<p class="muted small">${L(`ยังไม่มีไข่ · ชนะ ${F.EGG_WINS.join(' และ ')} ครั้งในรอบเดียวเพื่อได้ไข่`, `No eggs yet · win ${F.EGG_WINS.join(' and ')} fights in a run for an egg`)}</p>`;
  const k: C.EggKind = pickEgg != null && f.eggs[pickEgg] ? f.eggs[pickEgg].kind : oddsKind;
  const odds = `<div class="hodds"><div class="hodds-tabs">${C.EGG_KINDS
    .map((x) => `<button class="small${x === k ? ' sel' : ''}" data-a="farmOddsKind" data-i="${x}" title="${esc(eggFrom(x))}">${eggImg(x)} ${eggName(x)}</button>`)
    .join('')}</div><p class="muted small">${eggFrom(k)}${k === 'tower' || k === 'boss' ? L(` · โอกาสดรอปสูงขึ้นตามชั้น สูงสุด ${C.TOWER_DROP_MAX * 100}%`, ` · the drop chance rises with the floor, up to ${C.TOWER_DROP_MAX * 100}%`) : ''}</p>
      <table class="fodds"><tr><th>${L('ระดับ', 'Rarity')}</th><th>${L('โอกาส', 'Chance')}</th><th>${L('ยังไม่มี', 'New to you')}</th><th>${L('ถ้าซ้ำ', 'If owned')}</th></tr>${f.odds[k]
        .map((o) => `<tr><td><b style="color:${RARITY_COLOUR[o.rarity]}">${rarityName(o.rarity)}</b></td><td>${pct(o.p)}</td><td>${o.left}/${o.total}</td><td>+${o.dupe} ✦</td></tr>`)
        .join('')}</table>
      <p class="muted small">${L(
        `ได้ชิ้นส่วน 1 ชิ้นใน 1 สี · การันตีมหากาพย์ขึ้นไปภายใน ${C.PITY_EPIC} ฟอง (ตอนนี้ ${f.pity}) และตำนานภายใน ${C.PITY_LEGEND} ฟอง (ตอนนี้ ${f.pityLeg}) · ไข่ได้จากการเล่นเท่านั้น ไม่ขาย ไม่แลก`,
        `One part in one colour · Epic or better within ${C.PITY_EPIC} eggs (now ${f.pity}), Legendary within ${C.PITY_LEGEND} (now ${f.pityLeg}) · eggs come from play only, never sold or traded`,
      )}</p></div>`;
  const h = lastHatch;
  const reveal = h
    ? `<div class="fhatch" style="--r:${RARITY_COLOUR[h.rarity]}"><b>${rarityName(h.rarity)}</b> ${esc(variantName(h.got))}${h.dupe ? ` · ${L(`มีแล้ว → +${h.dupe} ผงดาว`, `owned → +${h.dupe} stardust`)}` : ''}
       <button class="small" data-a="goto" data-i="wardrobe">${L('ไปห้องแต่งตัว', 'Dressing Room')}</button></div>`
    : '';
  const parts = f.cosmetics.filter((c) => C.parseVariant(c)).length;
  return `<div class="fnest">${reveal}
    <h4>${L('เครื่องฟักไข่', 'Hatching machines')} <small class="muted">${built}/${F.MACHINES_MAX}</small></h4>
    <div class="hms">${machines}</div>
    <h4>${L('ไข่ของฉัน', 'My eggs')} <small class="muted">${f.eggs.length}/${F.NEST}</small></h4>
    <div class="hbag">${bag}</div>
    ${odds}
    <p class="small">${L(`ชิ้นส่วนและสีที่มี: ${parts}`, `Parts and colours collected: ${parts}`)}</p></div>`;
}

/** "3h 12m left" / "Ready!" */
function fmtHatch(ms: number) {
  if (ms <= 0) return L('พร้อมฟัก!', 'Ready to hatch!');
  const s = Math.ceil(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const t = hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
  return L(`เหลือ ${t}`, `${t} left`);
}

/** the egg picked by a tap (then a tap on a machine puts it in), and which egg's odds show */
let pickEgg: number | null = null;
let oddsKind: C.EggKind = 3;

/** Every second: the machines' timers and bars; a finished one lights up its Hatch button. */
function tickHatch() {
  document.querySelectorAll<HTMLElement>('[data-hatch-at]').forEach((el) => {
    const left = Number(el.dataset.hatchAt) - Date.now();
    const total = Number(el.dataset.hatchTotal) || 1;
    const t = el.querySelector('.hm-left');
    if (t) t.textContent = fmtHatch(left);
    const bar = el.querySelector<HTMLElement>('.fbar i');
    if (bar) bar.style.width = `${Math.min(100, Math.round((1 - Math.max(0, left) / total) * 100))}%`;
    if (left <= 0 && !el.classList.contains('hm-ready')) {
      el.classList.add('hm-ready');
      const b = el.querySelector<HTMLButtonElement>('[data-a="farmHatch"]');
      if (b) b.disabled = false;
    }
  });
}

/**
 * Drag an egg from the bag onto an empty machine (mouse or touch). The drop "clicks" the machine with the egg's index,
 * so it goes through the same action path as a tap.
 */
function installHatchery() {
  setInterval(tickHatch, 1000);
  let drag: { egg: number; ghost: HTMLElement; x0: number; y0: number; on: boolean } | null = null;
  const machineAt = (x: number, y: number) => document.elementsFromPoint(x, y).map((e) => (e as HTMLElement).closest<HTMLElement>('[data-drop]')).find(Boolean) ?? null;
  document.addEventListener('pointerdown', (ev) => {
    const src = (ev.target as HTMLElement).closest<HTMLElement>('[data-egg]');
    if (!src || ev.button > 0) return;
    const ghost = src.cloneNode(true) as HTMLElement;
    ghost.classList.add('hegg-ghost');
    drag = { egg: Number(src.dataset.egg), ghost, x0: ev.clientX, y0: ev.clientY, on: false };
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (!drag.on) {
      if (Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 8) return; // a tap, not a drag
      drag.on = true;
      document.body.appendChild(drag.ghost);
      document.body.classList.add('hdragging');
    }
    drag.ghost.style.transform = `translate(${ev.clientX - 40}px, ${ev.clientY - 40}px) rotate(-8deg)`;
    document.querySelectorAll('.hm-over').forEach((e) => e.classList.remove('hm-over'));
    machineAt(ev.clientX, ev.clientY)?.classList.add('hm-over');
  });
  const end = (ev: PointerEvent) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.ghost.remove();
    document.body.classList.remove('hdragging');
    document.querySelectorAll('.hm-over').forEach((e) => e.classList.remove('hm-over'));
    if (!d.on) return; // a tap: the click selects the egg
    const m = ev.type === 'pointerup' ? machineAt(ev.clientX, ev.clientY) : null;
    if (!m) return;
    pickEgg = d.egg;
    m.click();
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}
if (typeof document !== 'undefined') installHatchery();

// ---------- season monument ----------
export function monumentHTML(): string {
  const f = farm;
  if (!f) return '';
  const m = f.monument;
  const pct = (x: number) => Math.min(100, Math.round((x / m.tiers[m.tiers.length - 1]) * 100));
  const tier = m.tiers.filter((t) => m.points >= t).length;
  const pour = (r: 'wood' | 'ore' | 'crystal', n: number) =>
    `<button class="small" data-a="farmPour" data-i="${r}" data-n="${n}" ${f.res[r] >= n ? '' : 'disabled'}>${resIcon(r)} ${n}</button>`;
  return `<div class="fmonument"><h4>${resIcon('monument')} ${L('อนุสาวรีย์ประจำซีซั่น', 'Season monument')}</h4>
    <p class="muted">${L(
      'ร่วมกันเติมทรัพยากรให้ถึงเป้า ก่อนสิ้นซีซั่น เพื่อปกป้องเมืองจากภัยพิบัติ · ยิ่งเติมมาก ซีซั่นหน้าเริ่มผลิตได้มากขึ้น (สูงสุด +30% และค่อยๆ ลดลงใน 2 สัปดาห์)',
      'Fill the monument together before the season ends to protect the towns from the calamity · the more you pour, the bigger your head start next season (up to +30%, fading over 2 weeks)',
    )}</p>
    <div class="fbar mono"><i style="width:${pct(m.points)}%"></i>${m.tiers.map((t, i) => `<em style="left:${pct(t)}%" title="${['🥉', '🥈', '🥇'][i]}">${['🥉', '🥈', '🥇'][i]}</em>`).join('')}</div>
    <small>${m.points.toLocaleString()} / ${m.goal.toLocaleString()} · ${L(`${m.players} คนร่วมเติม · รวมของขวัญผู้ปกครอง 20%`, `${m.players} players poured · includes the ruler's 20% gift`)}${tier ? ` · ${['🥉', '🥈', '🥇'][tier - 1]}` : ''}</small>
    <p>${L(`ของคุณ ${m.mine.toLocaleString()} แต้ม`, `Yours: ${m.mine.toLocaleString()} points`)}${m.mine >= m.minPersonal ? ` ✓ ${L('ได้ของรางวัลผู้ร่วมเติม และเมืองของคุณปลอดภัย', 'contributor reward earned, your town is safe')}` : ` · ${L(`เติมครบ ${m.minPersonal} แต้มเพื่อรับของรางวัลและกันเมืองเสียหาย`, `pour ${m.minPersonal} points for the contributor reward and to keep your town safe`)}`}</p>
    <div class="actions">${pour('wood', 50)}${pour('ore', 50)}${pour('crystal', 1)}</div></div>`;
}

// ---------- actions ----------
const ERR_TH: Record<string, string> = {
  'not enough resources': 'ทรัพยากรไม่พอ', 'no free slot': 'ไม่มีช่องว่าง', 'hero already working': 'ฮีโร่ทำงานอยู่แล้ว',
'craft limit reached today': 'วันนี้ทำตั๋วครบแล้ว', 'ticket bag full': 'ถุงตั๋วเต็ม',
  'max level': 'เลเวลสูงสุดแล้ว', 'already owned': 'มีแล้ว', 'egg not ready': 'ไข่ยังไม่พร้อม', 'no egg': 'ไม่มีไข่', 'machine busy': 'เครื่องนี้มีไข่อยู่แล้ว',
  // the server's rate limits (routes/farm.ts) and the rest of the farm's refusals (sim/farm.ts applyOp): Thai mode never shows the raw English
  'too many farm actions, try again later': 'กดในเมืองถี่เกินไป รอสักครู่แล้วลองใหม่',
  'too many new towns from here, try again later': 'มีเมืองใหม่จากเครือข่ายนี้มากเกินไป รอสักครู่แล้วลองใหม่',
  'too many new players from here, try again later': 'มีผู้เล่นใหม่จากเครือข่ายนี้มากเกินไป รอสักครู่แล้วลองใหม่',
  'too many requests': 'กดถี่เกินไป รอสักครู่แล้วลองใหม่', 'too many requests, slow down': 'กดถี่เกินไป รอสักครู่แล้วลองใหม่',
  'too many changes, try again later': 'เปลี่ยนถี่เกินไป รอสักครู่แล้วลองใหม่',
  'bad request': 'คำขอไม่ถูกต้อง ลองรีโหลดหน้านี้', 'bad op': 'คำสั่งไม่ถูกต้อง ลองรีโหลดหน้านี้', 'bad hero': 'ไม่รู้จักฮีโร่ตัวนี้',
  'hero not owned': 'ยังไม่มีฮีโร่ตัวนี้', 'hero not working': 'ฮีโร่ตัวนี้ไม่ได้ทำงานอยู่', 'does not fit': 'ชิ้นนี้ใส่กับฮีโร่ตัวนี้ไม่ได้', 'not owned': 'ยังไม่มีของชิ้นนี้',
  'nothing changed': 'ไม่มีอะไรเปลี่ยน', 'nothing to repair': 'ไม่มีอะไรต้องซ่อม',
};
/** what a failed request says to the player (never the raw exception: "TypeError: Failed to fetch") */
export const errText = (e: unknown) => {
  const m = /^(\d+) (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  // no answer at all, or the server broke (5xx: its body is not for players)
  if (!m || m[1][0] === '5') return L('ติดต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง', 'Could not reach the server, try again');
  let why = m[2];
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  if (m[1] === '429' && !ERR_TH[why]) return L('กดถี่เกินไป รอสักครู่แล้วลองใหม่', 'Too many requests, wait a moment and try again');
  return L(ERR_TH[why] ?? why, why);
};

/** Run a farm button. Returns a toast (error or result) or '' . */
export async function farmAction(a: string, el: HTMLElement): Promise<string> {
  const i = el.dataset.i ?? '';
  let ops: FarmOpReq[] | null = null;
  switch (a) {
    case 'farmSend': ops = [{ op: 'send', b: i as FarmBuilding, hero: el.dataset.h ?? '' }]; break;
    case 'farmRecall': ops = [{ op: 'recall', hero: i }]; break;
    case 'farmCollect': ops = [{ op: 'collect', b: i as FarmBuilding }]; break;
    case 'farmCraft': ops = [{ op: 'collect' }, { op: 'craft', n: 1 }]; break;
    case 'farmUpgrade': ops = [{ op: 'upgrade', b: i as FarmBuilding }]; break;
    case 'farmUnlock': ops = [{ op: 'unlock', hero: i }]; break;
    case 'farmPour': ops = [{ op: 'pour', res: i as 'wood' | 'ore' | 'crystal', n: Number(el.dataset.n) || 0 }]; break;
    case 'farmRepair': ops = [{ op: 'repair' }]; break;
    case 'farmCollectAll': ops = [{ op: 'collect' }]; break;
    case 'farmFill': ops = fillOps(); if (!ops.length) return L('ไม่มีฮีโร่ว่างหรือช่องว่าง', 'No idle hero or free slot'); break;
    case 'farmPourFind': ops = [{ op: 'pourFind', id: i }]; break;
    case 'farmEggPick':
      pickEgg = pickEgg === Number(i) ? null : Number(i);
      if (pickEgg != null && farm?.eggs[pickEgg]) oddsKind = farm.eggs[pickEgg].kind;
      return '';
    case 'farmOddsKind':
      oddsKind = C.EGG_KINDS.find((x) => String(x) === i) ?? 3;
      pickEgg = null;
      return '';
    case 'farmIncubate':
      if (pickEgg == null) return L('เลือกไข่ก่อน: ลากไข่มาวาง หรือแตะไข่แล้วแตะเครื่อง', 'Pick an egg first: drag it here, or tap it then tap the machine');
      // a collect first (the usual one, with the day's Seal Overtime): an egg laid before the timer change gets the
      // work-hours the town made since the last collect before they turn into its timer
      ops = [{ op: 'collect' }, { op: 'incubate', egg: pickEgg, slot: Number(el.dataset.n) }];
      pickEgg = null;
      break;
    case 'farmBuildMachine': ops = [{ op: 'buildMachine' }]; break;
    case 'farmHatch':
      try {
        actionGen++;
        const kind = farm?.machines[Number(i)]?.kind ?? 3;
        const ask = api.hatch(M.playerId(), Number(i));
        // the hatching show plays while the server rolls the egg
        await HS.playHatch(kind, ask, farm?.owned ?? [], farm?.wear ?? {}, () => {
          const b = document.createElement('button');
          b.dataset.a = 'goto';
          b.dataset.i = 'wardrobe';
          b.hidden = true;
          (document.getElementById('panel') ?? document.body).appendChild(b);
          b.click();
          b.remove();
        });
        const r = await ask;
        actionGen++;
        setFarm(r.farm);
        lastHatch = { got: r.got, rarity: r.rarity, dupe: r.dupe };
        const what = variantName(r.got);
        return r.dupe
          ? L(`ไข่ฟักแล้ว! ${what} (มีแล้ว → ผงดาว +${r.dupe})`, `The egg hatched: ${what} (owned → +${r.dupe} stardust)`)
          : L(`ไข่ฟักแล้ว! ได้ ${what} (${rarityName(r.rarity)})`, `The egg hatched: ${what} (${rarityName(r.rarity)})!`);
      } catch (e) {
        return errText(e);
      }
    default:
      return '';
  }
  try {
    const before = farm;
    actionGen++;
    const next = await api.farmOps(M.playerId(), ops);
    actionGen++; // also drops a fetch that started while this action was on its way
    farm = next; // (narrows `farm` for the lines below)
    setFarm(next);
    const ot = farm.overtimeGot
      ? L(`⏰ ล่วงเวลาจากตรา: `, `⏰ Seal Overtime: `) + Object.entries(farm.overtimeGot).map(([k, n]) => `${resIcon(k)}+${Math.round(n ?? 0)}`).join(' ')
      : '';
    if (farm.found?.length) {
      void (chainOn() ? import('../chain/socialChain').then((S) => S.chainFeed()) : api.feed()).then((fd) => (feed = fd.rows)).catch(() => {});
      return [...farm.found.map((id) => {
        const x = F.FINDS.find((y) => y.id === id);
        return x ? L(`✨ ของหายาก! ${x.th} (โอกาส 1 ใน ${Math.round(1 / x.odds)})`, `✨ Lucky find! ${x.en} (1 in ${Math.round(1 / x.odds)})`) : id;
      }), ...(ot ? [ot] : [])].join(' · ');
    }
    if (ot) return ot;
    if (a === 'farmCollect' && before) {
      const r = F.RES_OF[i as FarmBuilding];
      return L(`ได้${resName(r)} +${farm.res[r] - before.res[r]}`, `+${farm.res[r] - before.res[r]} ${resName(r)}`);
    }
    if (a === 'farmUnlock') return L(`ปลดล็อก ${name(i)} แล้ว!`, `${name(i)} unlocked!`);
    if (a === 'farmIncubate') return L('ใส่ไข่ในเครื่องแล้ว เริ่มนับเวลา!', 'The egg is in the machine: the timer has started!');
    if (a === 'farmBuildMachine') return L('สร้างเครื่องฟักไข่ใหม่แล้ว!', 'A new hatching machine is built!');
    return '';
  } catch (e) {
    return errText(e);
  }
}

// ---------- one-tap helpers ----------
/** "Fill jobs": every idle hero to its best free slot (a landmark its line suits first). */
export function fillOps(): FarmOpReq[] {
  const f = farm;
  if (!f) return [];
  const idle = crew(f).filter((h) => !F.BUILDING_IDS.some((x) => f.jobs[x].some((j) => j.hero === h)));
  // the same spread as the farm sim: every landmark works (sim/farm.ts fillPlan)
  const plan = F.fillPlan({ ...(F.newFarm(Date.now())), lv: f.lv, pass: f.pass, jobs: f.jobs as unknown as F.FarmState['jobs'] }, idle);
  return plan.map((p) => ({ op: 'send' as const, b: p.b, hero: p.hero }));
}
export const readyTotal = () => {
  const f = farm;
  const out = { wood: 0, ore: 0, crystal: 0 };
  if (f) for (const b of F.BUILDING_IDS) out[F.RES_OF[b]] += f.jobs[b].reduce((a, j) => a + j.ready, 0);
  return out;
};
export const idleCount = () => fillOps().length;

// ---------- lucky finds, moonlit heroes, town feed ----------
export function findsHTML(): string {
  const f = farm;
  if (!f) return '';
  const have = F.FINDS.filter((x) => (f.finds[x.id] ?? 0) > 0);
  const shinies = f.shinies.map(name).join(', ');
  return `<div class="ffinds"><h4>${L('ของหายากที่พบ', 'Lucky finds')}</h4>
    <p class="muted small">${L(`ฮีโร่ที่ทำงานมีโอกาสเจอของหายากทุกชั่วโมงทำงาน (วันละ ${F.FIND_ROLLS_PER_DAY} ครั้ง) · ใช้ทำของแต่ง หรือเติมอนุสาวรีย์ · ไม่เพิ่มพลังในการสู้`, `Working heroes roll for a rare find every work-hour (${F.FIND_ROLLS_PER_DAY} rolls a day) · craft looks or pour into the monument · never a fight bonus`)}</p>
    ${have.length ? have.map((x) => `<div class="funl"><b>${x.golden ? '🌟' : '✨'} ${esc(L(x.th, x.en))} ×${f.finds[x.id]}</b><button class="small" data-a="farmPourFind" data-i="${x.id}">${L('เติมอนุสาวรีย์', 'Pour')} +${F.FIND_POINTS[x.id]}</button></div>`).join('') : `<p class="muted small">${L('ยังไม่เจอ · โอกาส: ไข่มุกจันทร์ 1/400 (เหมือง ลานตัดไม้) · เศษวัตถุ 1/600 (ศาลเจ้า) · ไข่มุกทอง 1/8000', 'None yet · odds: Moon Pearl 1/400 (mine, lumber) · Relic Shard 1/600 (shrine) · Golden Pearl 1/8000')}</p>`}
    <p class="small">${L('ฮีโร่แสงจันทร์ (โอกาส 1/1024 ต่อรอบ):', 'Moonlit heroes (1 in 1024 per run):')} ${shinies || L('ยังไม่มี', 'none yet')}</p></div>`;
}

export function feedHTML(): string {
  if (!feed.length) return `<div class="ffeed"><h4>${L('ข่าวในเมือง', 'Town feed')}</h4><p class="muted small">${L('ยังไม่มีใครเจอของหายาก', 'No rare finds yet')}</p></div>`;
  const what = (r: FeedRow) => {
    if (r.kind === 'shiny') return L(`ได้ ${name(r.id)} แสงจันทร์ ✦`, `rolled a moonlit ${name(r.id)} ✦`);
    const x = F.FINDS.find((y) => y.id === r.id);
    return L(`เจอ ${x?.th ?? r.id}`, `found a ${x?.en ?? r.id}`);
  };
  return `<div class="ffeed"><h4>${L('ข่าวในเมือง', 'Town feed')}</h4><ul>${feed
    .slice(0, 8)
    .map((r) => `<li class="${r.first ? 'first' : ''}">${r.first ? `<b>${L('คนแรกของซีซั่น!', 'WORLD FIRST')}</b> · ` : ''}${esc(r.name)} ${what(r)}</li>`)
    .join('')}</ul></div>`;
}

/** a locked hero can be unlocked right now (the Hero Hall badge on the map) */
export const canUnlockAny = () =>
  !!farm && farm.owned.length < HEROES.length && farm.stardust >= F.adoptCost(farm).stardust && farm.res.crystal >= F.adoptCost(farm).crystal;

// ---------- town screen (2026-12-01 redesign): compact bar, restore %, free-slot bubbles, idle list ----------
/** the hero working at a landmark, or null */
const workplace = (f: FarmView, h: string): FarmBuilding | null => F.BUILDING_IDS.find((b) => f.jobs[b].some((j) => j.hero === h)) ?? null;
export const idleHeroes = (f: FarmView) => crew(f).filter((h) => !workplace(f, h));

/** The compact resource bar of the town screen: wood, ore, crystal, stardust, Ranked tickets (no labels; titles say). */
/** an item card on tap (itemCards.ts reads data-item; kept local: itemCards imports this file) */
const itemAttr = (ref: string) => ` data-item="${esc(ref)}" role="button" tabindex="0"`;
export function townResHTML(): string {
  const f = farm;
  if (!f) return loadStateHTML('span');
  // owner 2026-12-03: every number says what it is, and a tap opens its card (what it is for, where it comes from)
  const lab = (k: string) => `<small class="tres-n">${esc(resName(k))}</small>`;
  const pill = (k: 'wood' | 'ore' | 'crystal') =>
    `<span class="tres${f.res[k] >= f.caps[k] ? ' full' : ''}" data-res="${k}"${itemAttr(`res:${k}`)} title="${esc(`${resName(k)} ${f.res[k]}/${f.caps[k]}`)}">${resIcon(k)}<b>${f.res[k]}</b>${lab(k)}</span>`;
  const tickets = f.runLimit && !f.crew
    ? `<span class="tres tres-ticket"${itemAttr('res:ticket')} title="${esc(L(`ตั๋วแรงค์: ฟรี ${f.free} + ที่ทำ ${f.tickets} · ทั่วไปเล่นฟรีเสมอ`, `Ranked tickets: ${f.free} free + ${f.tickets} crafted · Casual is always free`))}">${resIcon('ticket')}<b>${f.runsLeft}</b><small class="tres-n">${L('ตั๋วแรงค์', 'Ranked')}</small></span>`
    : '';
  return `${pill('wood')}${pill('ore')}${pill('crystal')}<span class="tres"${itemAttr('res:stardust')} title="${esc(resName('stardust'))}">${resIcon('stardust')}<b>${f.stardust}</b>${lab('stardust')}</span>${tickets}`;
}

/**
 * Town restore % (docs/design/FARM.md, "Town restore"): the producing landmarks' levels, each counted up to its
 * moon look (MOON_LV = Lv25; the shrine stops at its max level), over the sum of those targets. A ruin (Lv0) counts 0.
 * The gold / moon levels come from the map's looks (townLooks.ts), where output really doubles.
 */
export { GOLD_LV, MOON_LV };
const restoreTarget = (b: FarmBuilding) => Math.min(F.maxLvOf(b), MOON_LV);
export function townRestore(f: Pick<FarmView, 'lv'>): number {
  let got = 0;
  let need = 0;
  for (const b of F.BUILDING_IDS) {
    got += Math.max(0, Math.min(f.lv[b] ?? 0, restoreTarget(b)));
    need += restoreTarget(b);
  }
  return need ? Math.floor((got / need) * 100) : 0;
}
export interface Milestone { id: string; th: string; en: string; thWhy: string; enWhy: string; done: boolean }
/** the restore milestones, in order (FARM.md) */
export function milestones(f: FarmView): Milestone[] {
  const lvs = F.BUILDING_IDS.map((b) => f.lv[b] ?? 0);
  const m = f.monument;
  return [
    { id: 'repair', th: 'ซ่อมครบทุกอาคาร', en: 'Every landmark repaired', thWhy: 'ไม่มีซากเหลือ ผลิตเต็มกำลัง', enWhy: 'no ruins left, full output', done: !F.BUILDING_IDS.some((b) => F.isRuin(f, b)) },
    { id: 'lv5', th: 'ทุกอาคาร Lv5', en: 'Every landmark Lv5', thWhy: 'ช่องงานและคลังเต็มขั้น', enWhy: 'all job slots and storage', done: F.BUILDING_IDS.every((b) => (f.lv[b] ?? 0) >= Math.min(5, F.maxLvOf(b))) },
    { id: 'gold', th: 'อาคารทองแห่งแรก', en: 'First gold landmark', thWhy: `Lv${GOLD_LV}: ผลผลิต ×2`, enWhy: `Lv${GOLD_LV}: output ×2`, done: lvs.some((x) => x >= GOLD_LV) },
    { id: 'moon', th: 'อาคารจันทราแห่งแรก', en: 'First moon landmark', thWhy: `Lv${MOON_LV}: ผลผลิต ×2 อีกครั้ง`, enWhy: `Lv${MOON_LV}: output ×2 again`, done: lvs.some((x) => x >= MOON_LV) },
    { id: 'monument', th: 'อนุสาวรีย์ครบเป้า', en: 'Monument goal reached', thWhy: 'ทุกเมืองรอดภัยพิบัติท้ายซีซั่น', enWhy: "every town survives the season's calamity", done: m.points >= m.goal },
  ];
}

/** Landmarks with a free job slot while an idle hero waits: [landmark, the hero who fits it best]. */
export function freeSlots(): [FarmBuilding, string][] {
  const f = farm;
  if (!f) return [];
  const idle = idleHeroes(f);
  if (!idle.length) return [];
  // a ruin shows its Repair tag instead (the map would stack two calls to action on one roof)
  return F.BUILDING_IDS.filter((b) => f.slots[b] > f.jobs[b].length && !F.isRuin(f, b)).map((b) => [b, [...idle].sort((a, c) => Number(F.fits(c, b)) - Number(F.fits(a, b)))[0]] as [FarmBuilding, string]);
}

/** "1 h 20 m" / "20 m" */
export const fmtDur = (ms: number) => {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m >= 60 ? L(`${Math.floor(m / 60)} ชม. ${m % 60} น.`, `${Math.floor(m / 60)}h ${m % 60}m`) : L(`${m} น.`, `${m}m`);
};
/** every owned hero: where it works (progress, time to full) or idle (the landmark "send" would pick) */
export function workRows(): { hero: string; b: FarmBuilding | null; fill: number; fullAt: number; ready: number; sendTo: FarmBuilding | null }[] {
  const f = farm;
  if (!f) return [];
  const plan = fillOps();
  return crew(f).map((h) => {
    const b = workplace(f, h);
    const j = b ? f.jobs[b].find((x) => x.hero === h) : undefined;
    const p = plan.find((x) => x.op === 'send' && x.hero === h) as { b: FarmBuilding } | undefined;
    return { hero: h, b, fill: j?.fill ?? 0, fullAt: j ? gotAt + j.fullIn : 0, ready: j?.ready ?? 0, sendTo: p?.b ?? null };
  });
}
/** the soonest a working hero's storage fills (ms from now), or null */
export function nextFullIn(): number | null {
  const rows = workRows().filter((r) => r.b && r.fill < 1);
  return rows.length ? Math.min(...rows.map((r) => r.fullAt)) - Date.now() : null;
}
/** time-left labels of the idle panel tick with the "full in" ones */
export function tickWork(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('[data-left-at]').forEach((el) => {
    const ms = Number(el.dataset.leftAt) - Date.now();
    el.textContent = ms > 0 ? fmtDur(ms) : (el.dataset.leftDone ?? L('ครบแล้ว', 'full'));
  });
}
