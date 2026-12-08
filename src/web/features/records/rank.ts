/**
 * Moon Points on screen: tier emblems (moon phases in CSS), titles, badges, the name card, the points table on the
 * Ranked ticket, the run-end points line and the rank-up ceremony. Numbers and names come from src/shared/rank.ts;
 * the server decides every value (routes/meta.ts). Cosmetic only.
 */
import { L } from '../../../shared/i18n';
import * as RK from '../../../shared/rank';
import { esc } from '../../ui/html';
import { displayName } from '../../i18n/lang';

type J = Record<string, any>;

// ---------- types (what the server sends) ----------
export interface RankInfo {
  /** Moon Points counting (MOON_START passed); older servers send none (= on) */
  moon?: RK.MoonGate;
  season: string;
  mult: number;
  pts: number;
  peak: number;
  runs: number;
  tier: RK.TierId;
  step: number;
  checkpoint: number;
  next: { tier: RK.TierId; step: number; at: number } | null;
  place: number | null;
  players: number;
  titles: RK.TitleId[];
  /** the picked title: '' none, null never picked (the card shows the best earned) */
  title: RK.TitleId | '' | null;
  badges: RK.Badge[];
  picked: RK.BadgeId[] | null;
  stats: { runs: number; tenWins: number; bestStreak: number; towerBest: number };
  card: RK.NameCard;
}
export interface MoonResult {
  before: number;
  after: number;
  delta: number;
  base: number;
  mult: number;
  checkpoint: number;
  up?: { from: { tier: RK.TierId; step: number }; to: { tier: RK.TierId; step: number } };
  frame?: RK.TierId;
}
const TIER_IDS = RK.TIERS.map((t) => t.id) as string[];
const isTier = (x: unknown): x is RK.TierId => typeof x === 'string' && TIER_IDS.includes(x);
/** a name card from the wire, read defensively (null when it is not one) */
export function readCard(x: unknown): RK.NameCard | null {
  const c = x as J | null;
  if (!c || typeof c !== 'object' || !isTier(c.tier)) return null;
  return {
    name: String(c.name ?? ''),
    title: RK.isTitle(c.title) ? c.title : null,
    tier: c.tier,
    step: Number(c.step) || 0,
    pts: Number(c.pts) || 0,
    place: typeof c.place === 'number' ? c.place : null,
    badges: Array.isArray(c.badges) ? c.badges.filter((b: J) => b && RK.isBadge(b.id) && typeof b.v === 'string').slice(0, RK.BADGE_SLOTS) : [],
    frame: isTier(c.frame) ? c.frame : null,
    ...(c.off === true ? { off: true as const } : {}),
  };
}

/** a Moon gate from the wire (null when the server sent none: an older server, Moon Points on) */
export function readGate(x: unknown): RK.MoonGate | null {
  const g = x as J | null;
  if (!g || typeof g !== 'object' || typeof g.on !== 'boolean') return null;
  return { on: g.on, start: typeof g.start === 'number' && Number.isFinite(g.start) ? g.start : null };
}
/** "Moon Points start next season (date)" (the date once MOON_START is set) */
export const moonOffText = (g: RK.MoonGate | null | undefined) => RK.moonOffText(g?.start ?? null, L);
/** the line as a callout box (Ranked card, leaderboard, profile) */
export const moonOffHTML = (g: RK.MoonGate | null | undefined, cls = '') =>
  `<p class="rk-off ${cls}" role="note">${moonDot('crescent', 18)}<span>${esc(moonOffText(g))}</span></p>`;

// ---------- words ----------
export const tierText = (tier: RK.TierId, step: number) => RK.rankName({ tier, step }, L);
export const titleText = (id: RK.TitleId | null | undefined) => (id ? L(RK.TITLE_BY_ID[id].name.th, RK.TITLE_BY_ID[id].name.en) : '');
export const titleHow = (id: RK.TitleId) => L(RK.TITLE_BY_ID[id].how.th, RK.TITLE_BY_ID[id].how.en);
export const pts = (n: number) => n.toLocaleString('en-US');
const signed = (n: number) => (n > 0 ? '+' + pts(n) : n < 0 ? '−' + pts(-n) : '0');

// ---------- emblem: a moon phase in a diamond, step pips under it ----------
/** `size` in px; the phase, glow and ring are CSS (styles/rank.css) */
export function emblem(tier: RK.TierId, step: number, size = 34, pips = false) {
  const t = RK.TIER_BY_ID[tier];
  const marks = pips && t.steps > 1 ? `<span class="rk-pips">${[1, 2, 3].map((i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</span>` : '';
  return `<span class="rk-em rk-${tier}" style="--s:${size}px" role="img" aria-label="${esc(tierText(tier, step))}"><span class="rk-moon"></span>${tier === 'king' ? '<span class="rk-crown" aria-hidden="true"></span>' : ''}${marks}</span>`;
}
/** a small bare moon (rows, chips) */
export const moonDot = (tier: RK.TierId, size = 22) => `<span class="rk-dot rk-${tier}" style="--s:${size}px" aria-hidden="true"><span class="rk-moon"></span></span>`;

// ---------- badges ----------
export function badgeText(b: RK.Badge) {
  if (b.id !== 'tier') return b.v;
  const [tier, step] = b.v.split('-');
  return isTier(tier) ? tierText(tier, Number(step) || 0) : b.v;
}
export function badgeHTML(b: RK.Badge, size = 30) {
  const info = RK.BADGE_INFO[b.id];
  const label = `${L(info.name.th, info.name.en)}: ${badgeText(b)}`;
  if (b.id === 'tier') {
    const [tier] = b.v.split('-');
    return `<span class="rk-bdg" style="--s:${size}px;--c:${info.color}" title="${esc(label)}" aria-label="${esc(label)}" role="img">${isTier(tier) ? moonDot(tier, size * 0.62) : ''}</span>`;
  }
  return `<span class="rk-bdg" style="--s:${size}px;--c:${info.color}" title="${esc(label)}" aria-label="${esc(label)}" role="img"><i>${esc(b.v)}</i></span>`;
}

// ---------- the name card (profile, VS) ----------
export function nameCardHTML(c: RK.NameCard, art: string, opts: { you?: boolean; note?: string } = {}) {
  const title = c.title ? `<span class="rk-ttl" style="color:${RK.TITLE_BY_ID[c.title].color}">${esc(titleText(c.title))}</span>` : `<span class="rk-ttl none">${L('ยังไม่มีฉายา', 'No title yet')}</span>`;
  return `<div class="rk-card${c.frame ? ' fr-' + c.frame : ''}">
    <span class="rk-card-art" aria-hidden="true">${art}</span>
    <div class="rk-card-info">
      ${title}
      <b class="rk-card-name${c.tier === 'king' ? ' gold' : ''}">${esc(displayName(c.name))}</b>
      ${c.off ? '' : `<span class="rk-card-tier">${moonDot(c.tier, 20)} ${esc(tierText(c.tier, c.step))}${c.place ? ` · #${c.place}` : ''}</span>`}
      ${c.badges.length ? `<span class="rk-card-bdgs">${c.badges.map((b) => badgeHTML(b, 26)).join('')}</span>` : ''}
    </div>
  </div>${opts.note ? `<p class="rk-card-note">${esc(opts.note)}</p>` : ''}`;
}

// ---------- the points table (Ranked ticket card, ladder) ----------
export function pointsTableHTML(mult: number | null, cls = '') {
  const cells = RK.MOON_TABLE.map((r) => {
    const tone = r.pts < 0 ? 'neg' : r.pts === 0 ? 'zero' : r.max >= 10 ? 'top' : 'pos';
    const wins = r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`;
    return `<div class="rk-pt ${tone}"><b>${signed(r.pts)}</b><span>${L(`ชนะ ${wins}`, `${wins} ${r.min === 1 && r.max === 1 ? 'win' : 'wins'}`)}</span></div>`;
  }).join('');
  const boost = mult && mult > 1 ? `<p class="rk-boost">${L(`ต้นซีซั่น: แต้มบวก ×${mult} (ค่อยๆ ลดเหลือ ×1)`, `Season start: positive points ×${mult} (sliding to ×1)`)}</p>` : '';
  return `<div class="rk-table ${cls}"><p class="rk-table-h">${L('รอบแรงค์ 1 ใบได้กี่แต้มจันทร์', 'Moon Points for one Ranked run')}</p><div class="rk-pts">${cells}</div>${boost}</div>`;
}

/** the same table as one line of spans (inside the Ranked mode button on the hero pick: no block elements) */
export function pointsStripHTML(mult: number | null, me: { pts: number | null; tier: RK.TierId; step: number; moon?: RK.MoonGate | null } | null) {
  // before MOON_START: no table (no points yet), just when they start
  if (me?.moon && !me.moon.on)
    return `<span class="rk-strip rk-strip-off"><span class="rk-strip-h">${moonDot('crescent', 12)}${esc(moonOffText(me.moon))}</span></span>`;
  const cells = RK.MOON_TABLE.map((r) => {
    const tone = r.pts < 0 ? 'neg' : r.pts === 0 ? 'zero' : r.max >= 10 ? 'top' : 'pos';
    return `<span class="rk-sc ${tone}"><b>${signed(r.pts)}</b><i>${r.min === r.max ? r.min : `${r.min}–${r.max}`}</i></span>`;
  }).join('');
  const now = me && me.pts !== null ? ` · <span class="rk-strip-me">${moonDot(me.tier, 12)}${esc(tierText(me.tier, me.step))} ${pts(me.pts)}</span>` : '';
  return `<span class="rk-strip" aria-label="${L('แต้มจันทร์ตามจำนวนชนะ', 'Moon Points by wins')}"><span class="rk-strip-h">${L('แต้มจันทร์', 'Moon Points')}${mult && mult > 1 ? ` <em>×${mult}</em>` : ''}${now}</span><span class="rk-strip-row">${cells}</span></span>`;
}

// ---------- ladder (profile) ----------
export function ladderHTML(r: RankInfo) {
  const next = r.next ? L(`อีก ${pts(r.next.at - r.pts)} แต้ม → ${tierText(r.next.tier, r.next.step)}`, `${pts(r.next.at - r.pts)} more → ${tierText(r.next.tier, r.next.step)}`) : r.tier === 'king' ? L('ราชันจันทรา: 30 อันดับแรก', 'Moon Sovereign: the top 30') : L(`ติด ${RK.KING_TOP} อันดับแรกเพื่อเป็นราชันจันทรา`, `Reach the top ${RK.KING_TOP} to be Moon Sovereign`);
  const lo = r.next ? RK.rankOf(r.pts).floor + (r.step > 1 ? (r.step - 1) * RK.STEP : 0) : r.checkpoint;
  const frac = r.next ? Math.max(0, Math.min(1, (r.pts - lo) / Math.max(1, r.next.at - lo))) : 1;
  return `<div class="rk-ladder">
    <div class="rk-ladder-top">${emblem(r.tier, r.step, 64, true)}
      <div><b class="rk-ladder-name">${esc(tierText(r.tier, r.step))}</b><span class="rk-ladder-pts">${L(`${pts(r.pts)} แต้มจันทร์`, `${pts(r.pts)} Moon Points`)}${r.place ? ` · #${r.place}` : ''}</span></div></div>
    <div class="rk-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}"><i style="width:${Math.round(frac * 100)}%"></i></div>
    <div class="rk-bar-l"><span class="safe">${L(`กันตก: ${tierText(RK.rankOf(r.checkpoint).tier, 1)}`, `Safe at: ${tierText(RK.rankOf(r.checkpoint).tier, 1)}`)}</span><span>${esc(next)}</span></div>
  </div>`;
}
/** every tier, low to high on screen bottom → top (the board's ladder) */
export function tiersListHTML(cur: RK.TierId) {
  return `<ol class="rk-tiers">${[...RK.TIERS].reverse().map((t) => {
    const at = t.id === 'king' ? L(`${RK.KING_TOP} อันดับแรก`, `top ${RK.KING_TOP}`) : t.at ? `${pts(t.at)}+` : L('เริ่มที่นี่', 'start');
    return `<li class="${t.id === cur ? 'on' : ''}">${moonDot(t.id, 26)}<b>${L(t.name.th, t.name.en)}${t.steps > 1 ? ' I–III' : ''}</b><span>${at}</span></li>`;
  }).join('')}</ol>`;
}

// ---------- run end ----------
export function moonReceiptHTML(m: MoonResult | undefined) {
  if (!m) return '';
  const r = RK.rankOf(m.after);
  const boost = m.mult > 1 && m.base > 0 ? ` <small>×${m.mult}</small>` : '';
  const held = m.base < 0 && m.delta > m.base ? `<small class="rk-held">${L('กันตกช่วยไว้', 'checkpoint held')}</small>` : '';
  return `<div class="rk-receipt ${m.delta > 0 ? 'up' : m.delta < 0 ? 'down' : ''}">${moonDot(r.tier, 22)}<span>${L('แต้มจันทร์', 'Moon Points')}</span><b>${signed(m.delta)}${boost}</b>${held}<span class="rk-receipt-to">${pts(m.after)} · ${esc(tierText(r.tier, r.step))}</span></div>`;
}

/** the rank-up ceremony (one overlay; closed with its button or Escape) */
export function rankUpHTML(m: MoonResult) {
  if (!m.up) return '';
  const { from, to } = m.up;
  const tierUp = from.tier !== to.tier;
  const frame = m.frame ? RK.TIER_BY_ID[m.frame] : null;
  return `<div class="rk-up" role="dialog" aria-modal="true" aria-labelledby="rkUpT">
    <div class="rk-rays" aria-hidden="true"></div>
    <span class="rk-up-k">${tierUp ? L('เลื่อนขั้น!', 'RANK UP!') : L('ขึ้นขั้น!', 'STEP UP!')}</span>
    <div class="rk-up-em">${emblem(to.tier, to.step, 150, true)}</div>
    <b id="rkUpT" class="rk-up-name rk-c-${to.tier}">${esc(tierText(to.tier, to.step))}</b>
    <span class="rk-up-sub">${esc(tierText(from.tier, from.step))} → ${esc(tierText(to.tier, to.step))} · ${L(`${pts(m.after)} แต้มจันทร์`, `${pts(m.after)} Moon Points`)}</span>
    ${tierUp ? `<span class="rk-up-safe">${L(`กันตกใหม่: ซีซั่นนี้ไม่ตกต่ำกว่า ${tierText(to.tier, to.tier === 'blood' || to.tier === 'king' ? 0 : 1)}`, `New checkpoint: this season you can't fall below ${tierText(to.tier, to.tier === 'blood' || to.tier === 'king' ? 0 : 1)}`)}</span>` : ''}
    ${frame ? `<div class="rk-up-gifts"><span>${L('ของที่ได้ (ครั้งแรกในซีซั่น)', 'Rewards (first time this season)')}</span>
      <div class="rk-gift"><i class="rk-plate fr-${frame.id}" aria-hidden="true"></i><div><b>${L(`กรอบป้ายชื่อ${frame.name.th}`, `${frame.name.en} name-plate frame`)}</b><small>${L('โชว์ใน VS และโปรไฟล์ · ของแต่ง ไม่เพิ่มพลัง', 'Shown in VS and on your profile · cosmetic, no power')}</small></div></div>
      ${RK.titlesEarned({ towerClears: [], peak: m.after, place: null, tenWins: 0, bestStreak: 0, towerBest: 0 }).filter((id) => id.startsWith('tier')).slice(-1).map((id) => `<div class="rk-gift"><i class="rk-gift-t" aria-hidden="true">✦</i><div><b>${L('ฉายาใหม่', 'New title')}: ${esc(titleText(id))}</b><small>${L('เลือกใช้ได้ที่โปรไฟล์', 'Pick it on your profile')}</small></div></div>`).join('')}
    </div>` : ''}
    <button class="rk-up-ok" data-a="rankUpOk">${L('รับ', 'Collect')}</button>
  </div>`;
}

// ---------- calls ----------
async function call(url: string, init?: RequestInit): Promise<J | null> {
  try {
    const r = await fetch(url, { ...init, headers: { 'content-type': 'application/json' } });
    const j = (await r.json().catch(() => null)) as J | null;
    return r.ok ? j : j && { error: String(j.error ?? r.status) };
  } catch {
    return null;
  }
}
/** the player's points and the table's boost (the Ranked ticket card): cached for a minute */
let rankCache: { t: number; v: { mult: number; pts: number | null; tier: RK.TierId; step: number; moon: RK.MoonGate | null } } | null = null;
export function cachedRank() {
  return rankCache?.v ?? null;
}
export async function loadRank(playerId: string, force = false) {
  if (!force && rankCache && Date.now() - rankCache.t < 60_000) return rankCache.v;
  const j = await call('/api/rank?playerId=' + encodeURIComponent(playerId));
  if (!j || j.error) return null;
  rankCache = { t: Date.now(), v: { mult: Number(j.mult) || 1, pts: typeof j.pts === 'number' ? j.pts : null, tier: isTier(j.tier) ? j.tier : 'crescent', step: Number(j.step) || 1, moon: readGate(j.moon) } };
  return rankCache.v;
}
export const dropRankCache = () => void (rankCache = null);
/** save the shown title / badges; the server answers with the new rank view or an error */
export async function setLook(playerId: string, look: { title?: RK.TitleId | ''; badges?: RK.BadgeId[] }): Promise<{ rank?: RankInfo; error?: string }> {
  const j = await call('/api/profile/look', { method: 'POST', body: JSON.stringify({ playerId, ...look }) });
  if (!j) return { error: 'offline' };
  if (j.error) return { error: j.error };
  return { rank: j.rank as RankInfo };
}
