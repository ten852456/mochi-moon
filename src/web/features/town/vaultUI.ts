// Account store screens (v5.1 build plan task 4): the Seal tray, the Seal stash, the Hero Book (Saves) in the Hero
// Hall, and the run-end receipt (line rank, the Seal offer, "Replace <hero>'s Save?"). Rules: src/shared/vault.ts;
// the server decides everything (src/server/routes/vault.ts) and this file only shows its answer and sends actions.
// Nothing here ever enters a run or a Ranked build (Arena equality).
import { api, type SealOfferView, type SealView, type VaultOpReq, type VaultView } from '../../app/api';
import { LINE_COLORS } from '../../art/assets';
import * as DE from '../event/dailyEvent';
import { L } from '../../../shared/i18n';
import { CRACK_ODDS, DISSOLVE_SHARE, GLOW_MOON, LINE_RANK_C, MAIL_MAX, MERGE_CRYSTAL, MERGE_MAX_ROLL, MERGE_N, SEAL_D_WINS, SEAL_C_WINS, TRAY_HOURS, TRAY_MAX, crackCost } from '../../../shared/vault';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { lineLabel } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { nWins } from '../records/records';
import { esc } from '../../ui/html';
import { costHTML, farm } from './farmUI';
import { autoCompare, buildBtn, compareBtn } from './buildView';
import { heroFace, itemAttr, kitIcon, kitOn, kitRef, resImg, sealChip, sealIcon, sealLinkChip, sealOn, sealRef, towerStatsHTML } from './itemCards';
import { sealLink } from '../../../sim/tower';
import { sealLinkOff } from '../chain/chainMode';
import { setGearOn, setMarketOpen } from './itemFacts';
import { ACTION, linkX, resFacts, sealFx, sealGrade, sealName, sealWhen, type SealLike } from './itemFacts';

export let vault: VaultView | null = null;
/** the Tower screen's craft and Kit buttons answer with a fresh store */
export function setVault(v: VaultView) {
  vault = v;
  setGearOn(!!v.gear);
  setMarketOpen(!!v.marketOpen);
}
let loading: Promise<void> | null = null;

const name = (h: string) => HEROES_BY_ID[h]?.name ?? h;
/** the wallet the server sent with the store (the farm screens keep it in step: syncWallet) */
const have = () => ({ stardust: vault?.stardust ?? 0, crystal: vault?.crystal ?? 0 });
/** a farm answer is newer than the store's wallet (an unlock, an upgrade, a pour): take its stardust and crystal */
export function syncWallet(f: { stardust: number; res: { crystal: number } } | null) {
  if (vault && f) vault = { ...vault, stardust: f.stardust, crystal: f.res.crystal };
}

/** Fetch the store (the Hero Hall and the run-end receipt call this). */
export function loadVault(onDone?: () => void): Promise<void> {
  loading ??= api
    .vault(M.playerId())
    .then((v) => {
      setVault(v);
    })
    .catch(() => {
      /* server down: the hall still shows the heroes */
    })
    .finally(() => {
      loading = null;
      onDone?.();
    });
  return loading;
}

const hoursLeft = (t: number) => {
  const h = Math.max(0, (t - Date.now()) / 3_600_000);
  return h >= 1 ? L(`${Math.floor(h)} ชม.`, `${Math.floor(h)} h`) : L(`${Math.max(1, Math.round(h * 60))} นาที`, `${Math.max(1, Math.round(h * 60))} min`);
};
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
/** one Seal, the same on every screen: icon (tap / hold for its card), name and grade, what it does with real numbers */
const sealCell = (s: SealLike & { uses?: number; bright?: number }, note: string) =>
  `<span class="it-big"${itemAttr(sealRef(s))} aria-label="${esc(`${sealName(s)} ${sealGrade(s)}`)}">${sealIcon(s.line)}</span><div class="it-txt"><b>${esc(sealName(s))} <span class="vgrade g-${s.grade}">${sealGrade(s)}</span></b><span>${esc(`${cap(sealWhen(s.line))}: ${sealFx(s)}`)}</span><small>${note}</small></div>`;

/** a tray offer waits only because the stash was full: taking it in is free (owner 2026-12-03) */
function claimBtn(o: SealOfferView, v: VaultView) {
  const room = v.seals.length < 30;
  return `<button class="small primary" data-a="vaultClaim" data-i="${esc(o.id)}" ${room ? '' : 'disabled'}>${room ? L('เข้าคลัง', 'Take in') : L('คลังเต็ม', 'Stash full')}</button>`;
}
/** a new Seal not worn yet: put it on a hero, the run's hero first when it has none (the suggested one is highlighted) */
/** the Seal link a hero's kept build would give this Seal (0 = none or no build) */
const linkTier = (h: string, line: Line) => {
  const b = sealLinkOff() ? undefined : vault?.saves[h]?.build;
  return b ? sealLink(b, line) : 0;
};
/** a small "🔗×1.5" on a hero button when the Seal would link with that hero's build */
const linkBadge = (h: string, line: Line) => {
  const t = linkTier(h, line);
  return t ? `<i class="it-face-link" style="--c:${LINE_COLORS[line]}">🔗${linkX(t)}</i>` : '';
};
function equipSuggest(s: SealView, runHero: string): string {
  const owned = farm?.owned ?? [];
  const seals = vault?.seals ?? [];
  const free = owned.filter((h) => !seals.some((x) => x.on === h));
  // the hero whose build links best comes first (the run's hero first among equals)
  const order = [...free.filter((h) => h === runHero), ...free.filter((h) => h !== runHero)]
    .map((h, i) => ({ h, i, t: linkTier(h, s.line) }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.h)
    .slice(0, 3);
  if (!order.length) return `<small class="muted">${L('ฮีโร่ทุกตัวมีตราแล้ว · สลับได้ที่หอฮีโร่', 'every hero wears one · swap in the Hero Hall')}</small>`;
  return `<span class="it-pick re-equip">${order
    .map((h, i) => `<button class="small${i === 0 ? ' primary re-suggest' : ''}" data-a="vaultEquip" data-i="${esc(s.id)}" data-h="${esc(h)}">${heroFace(h)} ${L(`ติดให้${name(h)}`, `Put on ${name(h)}`)}${linkBadge(h, s.line)}</button>`)
    .join('')}</span>`;
}

// ---------- Hero Hall ----------
export function trayHTML(): string {
  const v = vault;
  if (!v) return '';
  const head = `<h4>${L('ถาดตรา', 'Seal tray')} <small class="muted">${L(
    `ตราใหม่เข้าคลังเองจนครบ 30 · คลังเต็มแล้วตรารอที่นี่ ${TRAY_HOURS} ชม. · รับฟรี`,
    `new Seals go straight into your stash up to 30 · with a full stash they wait here ${TRAY_HOURS} h · free to take in`,
  )}</small></h4>`;
  const wait = '';
  const from = (o: SealOfferView) =>
    `<span>${L(`จาก ${esc(name(o.hero))} ชนะ ${o.wins} · หมดใน ${hoursLeft(o.exp)}`, `from ${esc(name(o.hero))}, ${nWins(o.wins)} · expires in ${hoursLeft(o.exp)}`)}</span>`;
  const del = (o: SealOfferView) => `<button class="small ghost" data-a="vaultDiscard" data-i="${esc(o.id)}" title="${esc(L('ทิ้งข้อเสนอนี้ (กู้คืนไม่ได้)', 'Delete this offer (cannot be undone)'))}">${L('ทิ้ง', 'Delete')}</button>`;
  const rows = v.tray.length
    ? v.tray.map((o) => `<div class="it-row line-${o.line}">${sealCell(o, from(o))}<div class="it-act">${claimBtn(o, v)}${del(o)}</div></div>`).join('')
    : `<p class="muted small">${L(
        `ชนะ ${SEAL_D_WINS}+ ในรอบเดียว ได้ตรา D ของสายฮีโร่ตัวนั้น · ชนะ ${SEAL_C_WINS}+ และสายนั้นแรงค์ ${LINE_RANK_C} ได้ตรา C`,
        `Win ${SEAL_D_WINS}+ fights in a run for a D Seal of that hero's line · ${SEAL_C_WINS}+ wins with line rank ${LINE_RANK_C} for a C`,
      )}</p>`;
  return `<div class="fvault vtray">${head}${wait}${rows}${mailHTML(v, from, del)}</div>`;
}
/** Mailbox: offers that came while the tray was full. Seen, not claimable; take one in once the tray has room. */
function mailHTML(v: VaultView, from: (o: SealOfferView) => string, del: (o: SealOfferView) => string) {
  if (!v.mail.length) return '';
  const room = v.tray.length < TRAY_MAX;
  const take = (o: SealOfferView) =>
    `<button class="small${room ? ' primary' : ''}" data-a="vaultTakeMail" data-i="${esc(o.id)}" ${room ? '' : 'disabled'}>${L('ใส่ถาด', 'To tray')}</button>`;
  return `<div class="vmail"><h4>✉ ${L('จดหมายตรา', 'Seal mailbox')} <small class="muted">${v.mail.length}/${MAIL_MAX} · ${
    room
      ? L('ถาดมีที่ว่าง: เลือกใส่ถาดได้ 1 ฉบับต่อช่อง', 'the tray has room: move one in per free spot')
      : L(`ถาดเต็ม (${TRAY_MAX}) · ทิ้งข้อเสนอในถาดก่อน จึงจะรับจากจดหมายได้`, `the tray is full (${TRAY_MAX}) · delete an offer there to take one from here`)
  }</small></h4>${v.mail.map((o) => `<div class="it-row mail line-${o.line}">${sealCell(o, from(o))}<div class="it-act">${take(o)}${del(o)}</div></div>`).join('')}</div>`;
}

function stashRow(s: SealView, owned: string[], seals: SealView[]) {
  const free = owned.filter((h) => !seals.some((x) => x.on === h));
  // owner 2026-12-03: who wears it, with the hero's picture
  const action = s.on
    ? `<span class="it-on v-wearer" style="--c:${LINE_COLORS[s.line]}">${heroFace(s.on)}<span><small>${L('ติดอยู่กับ', 'worn by')}</small><b>${esc(name(s.on))}</b></span></span>${sealLinkChip(vault?.saves[s.on]?.build, s.line)}<button class="small" data-a="vaultUnequip" data-i="${esc(s.id)}">${L('ถอด', 'Take off')}</button>`
    : free.length
      ? `<span class="it-pick"><small>${L('ใส่ให้ (แล้วผูกบัญชี)', 'Put on (then bound)')}</small>${free.map((h) => `<button class="it-face" data-a="vaultEquip" data-i="${esc(s.id)}" data-h="${esc(h)}" aria-label="${esc(L(`ใส่ให้ ${name(h)}`, `Put on ${name(h)}`))}">${heroFace(h)}<span>${esc(name(h))}</span>${linkBadge(h, s.line)}</button>`).join('')}</span>`
      : `<span class="muted small">${L('ฮีโร่ทุกตัวมีตราแล้ว', 'every hero wears one')}</span>`;
  const note = [
    s.bright ? `<span class="vbright">Bright #${s.bright}</span>` : '',
    s.glow ? `<span class="vglow">${L('เรืองแสง', 'glowing')}</span>` : '',
    L(`ใช้ได้อีก ${s.uses}`, `${s.uses} uses left`),
    s.tradable ? `<span class="ffit">${L('ขายได้', 'tradable')}</span>` : L('ผูกบัญชี', 'bound'),
  ]
    .filter(Boolean)
    .join(' · ');
  // the value out of 10 as pips, in the line's colour
  const pips = `<span class="v-pips" aria-label="${esc(L(`ค่า ${s.roll} จาก 10`, `value ${s.roll} of 10`))}">${Array.from({ length: 10 }, (_, i) => `<i${i < s.roll ? ' class="on"' : ''}></i>`).join('')}</span>`;
  return `<div class="it-row v-card line-${s.line}${s.glow ? ' glow' : ''}${s.on ? ' worn' : ''}" style="--c:${LINE_COLORS[s.line]}"><span class="v-grade">${s.grade}</span>${sealCell(s, note)}${pips}<div class="it-act">${action}</div>${crackHTML(s)}</div>`;
}
/** owner 2026-12-03: the heroes and their Seal at a glance (an empty slot is a hero with none; the first one is suggested) */
function wearersHTML(v: VaultView, owned: string[]): string {
  if (!owned.length) return '';
  let suggested = false;
  const chips = owned.map((h) => {
    const s = v.seals.find((x) => x.on === h);
    const mark = !s && !suggested && v.seals.some((x) => !x.on);
    if (mark) suggested = true;
    return `<span class="v-who${s ? '' : ' empty'}${mark ? ' suggest' : ''}" style="--c:${s ? LINE_COLORS[s.line] : '#6b6390'}">${heroFace(h)}<i>${s ? s.grade : '+'}</i><span><b>${esc(name(h))}</b><small>${s ? `${L('ตรา', 'Seal')} ${esc(lineLabel(s.line))} ${s.grade}` : mark ? L('ว่าง · แนะนำ', 'empty · suggested') : L('ว่าง', 'empty')}</small></span></span>`;
  });
  return `<div class="v-whos"><b>${L('ฮีโร่ที่ติดตรา', 'Who wears a Seal')}</b>${chips.join('')}</div>`;
}
/** Crack (C Seals, roll 3-9: the odds and the price before you pay), glow and dissolve, folded under the Seal */
function crackHTML(s: SealView): string {
  const v = vault;
  if (!v) return '';
  const moon = v.moonstone ? v.moonstone.bound + v.moonstone.tradable : 0;
  const rows: string[] = [];
  const row = (btn: string, why: string) => rows.push(`<p>${btn}<small>${esc(why)}</small></p>`);
  if (s.grade === 'C' && s.roll >= 3 && s.roll < 10) {
    const c = crackCost(s);
    const odds = Math.round((CRACK_ODDS[s.roll] ?? 0) * 100);
    const can = moon >= c.moonstone && v.crystal >= c.crystal;
    row(`<button class="small" data-a="vaultCrack" data-i="${esc(s.id)}" ${can ? '' : 'disabled'}>Crack ${s.roll}→${s.roll + 1} · ${odds}% · ${resImg('moonstone')}${c.moonstone} ${costHTML({ crystal: c.crystal }, have())}</button>`, ACTION.crack());
  }
  if (!s.glow) row(`<button class="small ghost" data-a="vaultGlow" data-i="${esc(s.id)}" ${moon >= GLOW_MOON ? '' : 'disabled'}>${L('ทำให้เรืองแสง', 'Glow')} ${resImg('moonstone')}${GLOW_MOON}</button>`, ACTION.glow());
  if (!s.on) row(`<button class="small ghost" data-a="vaultDissolve" data-i="${esc(s.id)}">${L('ย่อย', 'Dissolve')} ${s.paid ? `+${Math.floor(s.paid * DISSOLVE_SHARE)} ${resImg('stardust')}` : L('(ไม่คืนผงดาว)', '(no stardust back)')}</button>`, ACTION.melt());
  return rows.length ? `<details class="it-more"><summary>${L('อัปเกรดและย่อย', 'Improve or dissolve')}</summary>${rows.join('')}</details>` : '';
}
/** merge: per line with 3+ free Seals, keep the best and use the 2 lowest (result: the best roll +1, at most 9) */
function mergeHTML(v: VaultView): string {
  const rows: string[] = [];
  for (const line of [...new Set(v.seals.map((s) => s.line))]) {
    const free = v.seals.filter((s) => s.line === line && !s.on && !s.bright && s.roll < 10);
    if (free.length < MERGE_N) continue;
    const sorted = [...free].sort((a, b) => (b.grade === 'C' ? 1 : 0) - (a.grade === 'C' ? 1 : 0) || b.roll - a.roll);
    const best = sorted[0];
    const use = [best, ...sorted.slice(-(MERGE_N - 1))];
    const to = Math.max(best.roll, Math.min(MERGE_MAX_ROLL, best.roll + 1));
    rows.push(`<button class="small" data-a="vaultMerge" data-i="${esc(use.map((s) => s.id).join(','))}" ${v.crystal >= MERGE_CRYSTAL ? '' : 'disabled'}>${esc(lineLabel(line))} ${L(`รวม ${MERGE_N} → ${best.grade}${to}`, `merge ${MERGE_N} → ${best.grade}${to}`)} ${costHTML({ crystal: MERGE_CRYSTAL }, have())}</button>`);
  }
  return rows.length ? `<div class="it-merge"><small>${esc(ACTION.merge())}</small>${rows.join(' ')}</div>` : '';
}
export function stashHTML(): string {
  const v = vault;
  if (!v?.seals.length) return '';
  const owned = farm?.owned ?? [];
  const m = v.moonstone;
  const moon = m ? `<span class="it-res"${itemAttr('res:moonstone')} aria-label="${esc(resFacts('moonstone').name)}">${resImg('moonstone')}<b>${m.bound + m.tradable}</b></span>` : '';
  return `<div class="fvault it-list"><h4>${L('ตราที่มี', 'Your Seals')} <small class="muted">${v.seals.length}/30</small>${moon}</h4>
    <p class="muted small">${L('ฮีโร่ 1 ตัวใส่ได้ 1 ใบ · ใช้ในหอเวทและงานในเมือง ไม่เข้าสนามประลองและแรงค์', '1 per hero · for the Tower and town jobs, never in the Arena or Ranked')}</p>
    ${wearersHTML(v, owned)}${mergeHTML(v)}${v.seals.map((s) => stashRow(s, owned, v.seals)).join('')}</div>`;
}
export function bookHTML(): string {
  const v = vault;
  if (!v) return '';
  const owned = farm?.owned ?? [];
  const heroes = [...new Set([...Object.keys(v.saves), ...Object.keys(v.pending)])];
  if (!heroes.length) return '';
  const row = (h: string) => {
    const s = v.saves[h];
    const p = v.pending[h];
    const [seal, kit] = [sealOn(h), kitOn(h)];
    const cur = s ? L(`ชนะ ${s.wins} แพ้ ${s.losses} (${s.mode === 'ranked' ? 'แรงค์' : 'ทั่วไป'})`, `${s.wins} W ${s.losses} L (${s.mode})`) : L('ยังไม่มี', 'none yet');
    const ask = p ? replaceAsk(h, s, p, owned.includes(h)) : '';
    return `<div class="vsave">${heroFace(h)}<b>${esc(name(h))}</b> ${s ? buildBtn(h) : `<span class="small">${cur}</span>`}${s ? `${towerStatsHTML(h)}<span class="tw-gear">${seal ? sealChip(seal) + sealLinkChip(s.build, seal.line) : ''}${kit ? `<span class="it-chip"${itemAttr(kitRef(kit))} style="--c:#ffd572">${kitIcon(kit.tier)}<b>T${kit.tier}</b></span>` : ''}</span>` : ''}${ask}</div>`;
  };
  return `<div class="fvault"><h4>${L('สมุดฮีโร่', 'Hero Book')} <small class="muted">${L('build ที่เก็บไว้ของฮีโร่แต่ละตัว ใช้เป็นทีมในหอเวท', 'one kept build per hero: your Tower roster')}</small></h4>${heroes.map(row).join('')}</div>`;
}
/** "Replace Witch's Save (4 wins) with this run (6 wins)?" (or: adopt the hero first) */
function replaceAsk(h: string, s: VaultView['saves'][string] | undefined, p: VaultView['pending'][string], owned: boolean) {
  if (!owned)
    return `<p class="small">${L(`รอบล่าสุด (ชนะ ${p.wins}) รอไว้ · รับ ${esc(name(h))} ที่หอฮีโร่ก่อนจึงจะเก็บได้`, `The last run (${nWins(p.wins)}) is waiting · adopt ${esc(name(h))} in the Hero Hall to keep it`)}</p>`;
  // a kept build is replaced only through the compare popup (2 steps: compare, then confirm)
  if (s)
    return `<p class="vask small">${L(`มี build ใหม่ (ชนะ ${p.wins}) รอเทียบกับ build ที่เก็บไว้ (ชนะ ${s.wins})`, `A new build (${nWins(p.wins)}) waits to be compared with the kept one (${nWins(s.wins)})`)} ${compareBtn(h)}<button class="small" data-a="vaultDrop" data-i="${esc(h)}">${L('เก็บของเดิม', 'Keep the old one')}</button></p>`;
  const q = L(`เก็บรอบนี้ (ชนะ ${p.wins}) เป็น build ของ ${esc(name(h))}?`, `Keep this run (${nWins(p.wins)}) as ${esc(name(h))}'s Save?`);
  return `<p class="vask small">${q} <button class="small primary" data-a="vaultKeep" data-i="${esc(h)}">${L('เก็บ', 'Keep')}</button><button class="small" data-a="vaultDrop" data-i="${esc(h)}">${L('ไม่เก็บ', 'Skip')}</button></p>`;
}
export const hallVaultHTML = () => trayHTML() + stashHTML() + bookHTML();

// ---------- run-end receipt ----------
/**
 * The run-end receipt's v5.1 lines: line rank gained, the Seal offer (now in the tray, claim it here), and the Save
 * ("Replace <hero>'s Save?"). `r`: the finish result of this run; empty when there is nothing to show.
 */
export function receiptHTML(hero: string, runId: string, r: M.FinishRunResult | null | undefined): string {
  if (!r) return '';
  const v = vault;
  const line = HEROES_BY_ID[hero]?.line as Line | undefined;
  const parts: string[] = [];
  if (r.lineRank && line) {
    const now = v?.lineRank[line];
    parts.push(`<p>${esc(lineLabel(line))} ${L('แรงค์สาย', 'line rank')} <b>+${r.lineRank}</b>${now !== undefined ? ` · ${now}/${LINE_RANK_C}${now >= LINE_RANK_C ? ` ${L('(ปลดตรา C แล้ว)', '(C Seals unlocked)')}` : ''}` : ''}</p>`);
  }
  const keptSeal = r.seal?.kept ? v?.seals.find((s) => s.id === r.seal!.kept) : undefined;
  if (r.seal?.kept) {
    // owner 2026-12-03: the Seal is already in the stash; the receipt suggests who wears it
    const act = !v ? '' : keptSeal?.on ? `<small>✓ ${L(`ติดให้${esc(name(keptSeal.on))}แล้ว`, `worn by ${esc(name(keptSeal.on))}`)}</small>` : keptSeal ? equipSuggest(keptSeal, hero) : '';
    parts.push(`<div class="it-row line-${r.seal.line}">${sealCell(r.seal, L('ได้ตราใหม่ เข้าคลังแล้ว · ใช้ในหอเวท', 'New Seal, in your stash · works in the Tower'))}<div class="it-act">${act}</div></div>`);
  } else if (r.seal) {
    const o = v?.tray.find((x) => x.id === r.seal!.id);
    const mailed = v?.mail.find((x) => x.id === r.seal!.id);
    const act = !v
      ? ''
      : mailed
        ? `<small class="muted">${L('ถาดเต็ม: อยู่ในจดหมายตราที่หอฮีโร่ · ทิ้งข้อเสนอในถาดก่อนจึงจะรับได้', 'Tray full: it is in your Seal mailbox in the Hero Hall · delete an offer in the tray to take it')}</small>`
        : o
        ? claimBtn(o, v)
        : v.seals.some((s) => s.line === r.seal!.line && s.roll === r.seal!.roll && s.grade === r.seal!.grade)
          ? `<small>✓ ${L('รับแล้ว', 'claimed')}</small>`
          : '';
    const where = mailed || (!v && r.seal.mailed)
      ? L('คลังและถาดเต็ม: ไปอยู่ในจดหมายตรา', 'stash and tray full: sent to your Seal mailbox')
      : L('คลังตราเต็ม (30): รออยู่ในถาดตราที่หอฮีโร่', 'your stash is full (30): it waits in the Seal tray in the Hero Hall');
    parts.push(`<div class="it-row line-${r.seal.line}">${sealCell(r.seal, where)}<div class="it-act">${act}</div></div>`);
  }
  if (r.eventReward) parts.push(DE.eventPaidHTML(r.eventReward));
  if (r.lightCore) parts.push(`<p>✓ ${L('ได้แกนแสง 1 อัน: ใช้ทำโคมนำทางที่หอคอย', 'Got 1 light core: it makes a guiding lantern in the Tower')}</p>`);
  if (r.saved) parts.push(`<p>✓ ${L(`เก็บ build นี้ลงสมุดฮีโร่ของ ${esc(name(hero))} แล้ว`, `Saved to ${esc(name(hero))}'s Hero Book page`)}</p>`);
  else if (v?.pending[hero]?.runId === runId) {
    autoCompare(hero, runId);
    parts.push(replaceAsk(hero, v.saves[hero], v.pending[hero], (farm?.owned ?? []).includes(hero)));
  }
  return parts.length ? `<div class="re-vault fvault">${parts.join('')}</div>` : '';
}

// ---------- actions ----------
const ERR_TH: Record<string, string> = {
  'claimed today': 'วันนี้รับตราไปแล้ว', 'tray full': 'ถาดตราเต็ม: ทิ้งข้อเสนอในถาดก่อน', 'not enough stardust': 'ผงดาวไม่พอ', 'not enough crystal': 'คริสตัลไม่พอ',
  'stash full': 'ช่องเก็บตราเต็ม', 'no such offer': 'ข้อเสนอนี้หมดเวลาแล้ว', 'slot taken': 'ฮีโร่ตัวนี้มีตราแล้ว',
  'hero not owned': 'ยังไม่มีฮีโร่ตัวนี้', 'nothing stored yet: finish a run first': 'ยังไม่มีของ: เล่นให้จบสักรอบก่อน',
  'could not save, try again': 'บันทึกไม่สำเร็จ ลองอีกครั้งนะ', 'the last roll is still being saved': 'กำลังบันทึกครั้งก่อนอยู่ รอสักครู่นะ',
  'not enough moonstone': 'หินจันทร์ไม่พอ', 'take the Seals off first': 'ถอดตราออกก่อน', 'take the Seal off first': 'ถอดตราออกก่อน',
  'Seals of one line only': 'รวมได้เฉพาะตราสายเดียวกัน', 'a Bright Seal does not merge': 'ตรา Bright รวมไม่ได้', 'pick 3 different Seals': 'เลือกตรา 3 ใบไม่ซ้ำกัน', 'a roll-10 Seal does not merge': 'ตราค่า 10 รวมไม่ได้', 'already roll 10': 'ค่าสูงสุดแล้ว', 'already glowing': 'เรืองแสงอยู่แล้ว', 'only C Seals of roll 3+ crack': 'Crack ได้เฉพาะตรา C ค่า 3 ขึ้นไป',
};
const errText = (e: unknown) => {
  const m = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = m ? m[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  return L(ERR_TH[why] ?? why, why);
};

/**
 * A Crack keeps its request id until the server has answered it: after a lost answer or a failed save (the roll may
 * be made and paid already) the next press on the same Seal sends the same id, so the server gives back that roll
 * instead of making, and charging, another one.
 */
let pendingCrack: { seal: string; rid: string } | null = null;
/** a Crack is on its way: another press waits for its answer (one roll at a time, as on the server) */
let cracking = false;
const newRid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Run a store button (data-a="vault…"). Returns a toast (error or result) or ''. */
export async function vaultAction(a: string, el: HTMLElement): Promise<string> {
  const i = el.dataset.i ?? '';
  let op: VaultOpReq;
  let earlier = false;
  switch (a) {
    case 'vaultClaim': op = { op: 'claim', id: i }; break;
    case 'vaultDiscard': op = { op: 'discard', id: i }; break;
    case 'vaultTakeMail': op = { op: 'takeMail', id: i }; break;
    case 'vaultEquip': op = { op: 'equip', id: i, hero: el.dataset.h ?? '' }; break;
    case 'vaultUnequip': op = { op: 'unequip', id: i }; break;
    case 'vaultKeep': op = { op: 'keepSave', hero: i }; break;
    case 'vaultDrop': op = { op: 'dropPending', hero: i }; break;
    case 'vaultCrack':
      if (cracking) return '';
      // the server remembers only the last roll: an earlier Crack that got no clear answer is sent again first
      // (same id: the server gives back its result) before another Seal's Crack may go
      earlier = !!pendingCrack && pendingCrack.seal !== i;
      if (!pendingCrack) pendingCrack = { seal: i, rid: newRid() };
      op = { op: 'crack', id: pendingCrack.seal, rid: pendingCrack.rid };
      break;
    case 'vaultGlow': op = { op: 'glow', id: i }; break;
    case 'vaultMerge': op = { op: 'merge', ids: i.split(',') }; break;
    case 'vaultDissolve': op = { op: 'dissolve', id: i }; break;
    default: return '';
  }
  const crackRid = op.op === 'crack' ? op.rid : '';
  // only the answer to this very request settles it
  const settle = () => {
    if (crackRid && pendingCrack?.rid === crackRid) pendingCrack = null;
  };
  if (crackRid) cracking = true;
  try {
    const before = vault;
    const res = await api.vaultOps(M.playerId(), [op]);
    vault = res;
    if (farm) {
      farm.stardust = vault.stardust;
      farm.res.crystal = vault.crystal;
    }
    if (a === 'vaultClaim') {
      const got = vault.seals.find((s) => !before?.seals.some((x) => x.id === s.id));
      return got ? L(`ได้ตรา ${got.grade} ${lineLabel(got.line)} แล้ว!`, `${lineLabel(got.line)} ${got.grade} Seal claimed!`) : '';
    }
    if (a === 'vaultTakeMail') return L('ย้ายจดหมายเข้าถาดแล้ว', 'Moved into the tray');
    if (a === 'vaultCrack') {
      settle();
      if (earlier) return L('ได้ผลของ Crack ครั้งก่อนที่ค้างไว้แล้ว ลองกดอีกครั้ง', 'The earlier Crack is settled now: press again');
      const c = res.cracks?.[0];
      if (!c) return '';
      if (c.bright) return L(`✨ Bright #${c.bright}! ค่า 10`, `✨ Bright #${c.bright}! Roll 10`);
      return c.ok ? L(`Crack สำเร็จ: ค่า ${c.from} → ${c.to}`, `Crack worked: roll ${c.from} → ${c.to}`) : L(`Crack ไม่สำเร็จ: ค่ายังเป็น ${c.to} (ครั้งถัดไปใช้หินจันทร์ ×2)`, `Crack failed: still roll ${c.to} (the next step costs double Moonstone)`);
    }
    if (a === 'vaultGlow') return L('ตราเรืองแสงแล้ว', 'The Seal glows');
    if (a === 'vaultMerge') return L('รวมตราแล้ว', 'Seals merged');
    if (a === 'vaultDissolve') return L('ย่อยตราแล้ว', 'Seal dissolved');
    if (a === 'vaultKeep') return L(`เก็บลงสมุดฮีโร่ของ ${name(i)} แล้ว`, `Saved to ${name(i)}'s Hero Book page`);
    return '';
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // a clear refusal (4xx, except "still saving the last roll") settles the Crack; anything else keeps its id
    if (a === 'vaultCrack' && /^4\d\d /.test(msg) && !/^409 .*"code":"busy"/.test(msg)) settle();
    // a roll the server could not save (503 save_failed) may still be in its memory: show what the store holds now
    if (a === 'vaultCrack' && /^503 /.test(msg)) {
      await api.vault(M.playerId()).then(
        (v) => {
          vault = v;
          if (farm) {
            farm.stardust = v.stardust;
            farm.res.crystal = v.crystal;
          }
        },
        () => {},
      );
    }
    return errText(e);
  } finally {
    if (crackRid) cracking = false;
  }
}
