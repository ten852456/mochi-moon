/**
 * The Hero Book's builds, shown (owner 2026-12-10: "hero book and tower show their build that use in game, have pop up
 * to inspect, and when player get new build show pop up to 2 step ask … with compare stat and build").
 *
 * - `buildBtn(hero)`: a chip on a Hero Book row and a Tower team card, "Build 6W 2L · Ranked ▸", that opens the build.
 * - The inspect popup: the kept build the Tower climbs with (record, Tower HP, ultimate, skills, relics).
 * - The compare popup, in 2 steps, for a run that waits to replace the kept build:
 *   1. the two builds side by side: their numbers with the difference, practice duels between them, and the skills
 *      each has that the other lacks; "Keep the old one" ends it here, "Next" goes on;
 *   2. "Replace for good?": what is lost and what changes, then the replace.
 *   It opens by itself on the run-end screen when a finished run waits to replace a kept build.
 */
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID, ultLevel } from '../../../sim/heroes';
import { LINE_NAME, lvOf, rarityOf } from '../../../sim/skills';
import { simulate } from '../../../sim/combat';
import { TOWER_DAY } from '../../../sim/tower';
import type { Build, SkillInstance } from '../../../sim/types';
import type { SaveView } from '../../app/api';
import { buildRelicsHTML, buildSkillTiles } from '../../ui/depthUI';
import { esc } from '../../ui/html';
import { heroFace, saveHp } from './itemCards';
import { farm } from './farmUI';
import { vault } from './vaultUI';

type Pop = { hero: string; kind: 'view' } | { hero: string; kind: 'compare'; step: 1 | 2 };
let pop: Pop | null = null;
/** the runs whose compare already opened by itself (once per run) */
const autoShown = new Set<string>();

const name = (h: string) => HEROES_BY_ID[h]?.name ?? h;
const modeWord = (m: SaveView['mode']) => (m === 'ranked' ? L('แรงค์', 'Ranked') : L('ทั่วไป', 'Casual'));
const record = (s: SaveView) => L(`ชนะ ${s.wins} แพ้ ${s.losses}`, `${s.wins}W ${s.losses}L`);
const dateOf = (at: number) => new Date(at).toLocaleDateString(L('th-TH', 'en-GB'), { day: 'numeric', month: 'short' });

/** the chip that opens a hero's kept build ('' when it has none) */
export function buildBtn(h: string): string {
  const s = vault?.saves[h];
  if (!s) return '';
  return `<button class="bv-btn" data-a="bookView" data-i="${esc(h)}" aria-label="${esc(L(`ดู build ของ ${name(h)}`, `Inspect ${name(h)}'s build`))}"><b>Build</b> ${record(s)} · ${modeWord(s.mode)} <span aria-hidden="true">▸</span></button>`;
}
/** the button that opens the compare for a waiting run */
export const compareBtn = (h: string, primary = true) =>
  `<button class="small${primary ? ' primary' : ''}" data-a="bookCompare" data-i="${esc(h)}">${L('เทียบแล้วตัดสินใจ', 'Compare and decide')} ▸</button>`;

/** the run-end screen: open the compare by itself once, when this finished run waits to replace a kept build */
export function autoCompare(hero: string, runId: string) {
  const v = vault;
  if (!v || autoShown.has(runId) || v.pending[hero]?.runId !== runId || !v.saves[hero]) return;
  if (!(farm?.owned ?? []).includes(hero)) return;
  autoShown.add(runId);
  pop = { hero, kind: 'compare', step: 1 };
}

export const closeBuildPop = () => {
  pop = null;
};

/** `book*` actions; true when it handled one */
export function bookAction(a: string, h: string): boolean {
  switch (a) {
    case 'bookView':
      pop = { hero: h, kind: 'view' };
      return true;
    case 'bookCompare':
      pop = { hero: h, kind: 'compare', step: 1 };
      return true;
    case 'bookNext':
      if (pop?.kind === 'compare') pop = { ...pop, step: 2 };
      return true;
    case 'bookBack':
      if (pop?.kind === 'compare') pop = { ...pop, step: 1 };
      return true;
    case 'bookClose':
      pop = null;
      return true;
  }
  return false;
}

// ---------- numbers ----------
interface Nums {
  hp: number | null;
  ult: number;
  skills: number;
  levels: number;
  stars: number;
  epics: number;
  relics: number;
}
function numsOf(s: SaveView): Nums {
  const b = s.build;
  return {
    hp: saveHp(s),
    ult: ultLevel(b),
    skills: b.skills.length,
    levels: b.skills.reduce((n, k) => n + lvOf(k.v), 0),
    stars: b.skills.reduce((n, k) => n + (k.star ?? 0), 0),
    epics: b.skills.filter((k) => rarityOf(k.id, k.v) === 'epic').length,
    relics: b.relics?.length ?? 0,
  };
}
const ROWS: { k: keyof Nums; label: () => string; tip: () => string; codex?: string }[] = [
  { k: 'hp', label: () => L('HP ในหอเวท', 'HP in the Tower'), tip: () => L('เลือดสูงสุดของ build นี้ในหอเวท ก่อนบวกอุปกรณ์หรือ Kit (รวมพาสซีฟฮีโร่และของวิเศษแล้ว)', "This build's max HP in a Tower fight, before equipment or Kit (hero passives and relics counted)") },
  { k: 'ult', label: () => L('ท่าไม้ตาย Lv', 'Ultimate Lv'), tip: () => L('เลเวลท่าไม้ตายของฮีโร่ (0 = ยังล็อก): ได้จาก skill สายของฮีโร่ใน build', "The hero's ultimate level (0 = locked): it comes from the hero's own line skills in the build"), codex: 'heroes' },
  { k: 'skills', label: () => L('จำนวน skill', 'Skills'), tip: () => L('จำนวน skill ใน build', 'How many skills the build has'), codex: 'skills' },
  { k: 'levels', label: () => L('เลเวล skill รวม', 'Skill levels, total'), tip: () => L('เลเวลของทุก skill รวมกัน (Lv1–3 ต่อ skill)', "Every skill's level added up (Lv1–3 each)"), codex: 'skills' },
  { k: 'stars', label: () => L('★ รวม', '★ total'), tip: () => L('ดาวรวมของทุก skill: การ์ดซ้ำของ skill Lv3 ทำให้แรงขึ้น', "Stars on all skills: duplicate cards of a Lv3 skill make it stronger"), codex: 'stars' },
  { k: 'epics', label: () => L('skill มหากาพย์', 'Epic skills'), tip: () => L('skill ระดับมหากาพย์ใน build', 'Epic-rarity skills in the build'), codex: 'rarity' },
  { k: 'relics', label: () => L('ของวิเศษ', 'Relics'), tip: () => L('ของวิเศษที่เลือกระหว่างรอบ (สูงสุด 3): เปลี่ยนกฎให้ทั้ง build', 'Relics picked during the run (up to 3): rule tweaks for the whole build'), codex: 'relics' },
];
/** a number's label with its hover / tap explanation (and its codex entry on click) */
const rowLabel = (r: (typeof ROWS)[number]) =>
  `<span class="bv-tip" data-ttxt="${esc(`<div class="tt-h"><b>${esc(r.label())}</b></div><div class="desc">${esc(r.tip())}</div>`)}"${r.codex ? ` data-codex="${r.codex}"` : ''}>${r.label()}</span>`;

/** practice duels, the new build against the kept one: 3 seeds on each side, at the Tower's day (cached per pair) */
const duelCache = new Map<string, { won: number; lost: number; n: number } | null>();
function duels(old: SaveView, neu: SaveView) {
  const key = `${old.runId}:${old.at}|${neu.runId}:${neu.at}`;
  if (duelCache.has(key)) return duelCache.get(key)!;
  let out: { won: number; lost: number; n: number } | null = { won: 0, lost: 0, n: 0 };
  try {
    for (let i = 0; i < 6; i++) {
      const newLeft = i % 2 === 0;
      const r = simulate(newLeft ? neu.build : old.build, newLeft ? old.build : neu.build, 9001 + i, TOWER_DAY);
      out.n++;
      if (r.winner === -1) continue;
      if ((r.winner === 0) === newLeft) out.won++;
      else out.lost++;
    }
  } catch {
    out = null;
  }
  duelCache.set(key, out);
  return out;
}

// ---------- popups ----------
const head = (b: Build) => {
  const h = HEROES_BY_ID[b.hero];
  const lv = ultLevel(b);
  return h ? `${esc(LINE_NAME[h.line])} · ★ ${esc(h.ult.name)} ${lv ? `Lv${lv}` : L('ล็อก', 'locked')}` : '';
};
const card = (s: SaveView, title: string, cls: string, diff?: (k: SkillInstance) => 'new' | 'up' | 'gone' | '', w: 'k' | 'p' = 'k') =>
  `<section class="bv-col ${cls}">
    <h5>${title}</h5>
    <p class="bv-meta"><b>${record(s)}</b> · ${modeWord(s.mode)} · ${dateOf(s.at)}</p>
    <p class="bv-meta small">${head(s.build)}</p>
    <ol class="bc-skills bv-skills">${buildSkillTiles(s.build.skills, diff, (i) => `b:${s.hero}:${w}:${i}`)}</ol>
    <div class="bc-relics">${buildRelicsHTML(s.build.relics ?? [])}</div>
  </section>`;

function viewHTML(h: string): string {
  const s = vault?.saves[h];
  if (!s) return '';
  const n = numsOf(s);
  const waiting = vault?.pending[h] && (farm?.owned ?? []).includes(h);
  return `<div class="bv-one">
      <div class="bv-who">${heroFace(h)}<div><b>${esc(name(h))}</b><small>${L('build ที่หอเวทใช้ตอนนี้ ทุกครั้งที่ปีน', 'the build the Tower climbs with, every climb')}</small></div></div>
      <dl class="bv-nums">${ROWS.map((r) => `<div><dt>${rowLabel(r)}</dt><dd>${n[r.k] ?? '–'}</dd></div>`).join('')}</dl>
      ${card(s, L('build ที่เก็บไว้', 'Kept build'), 'old')}
    </div>
    <div class="bv-foot">${waiting ? `<span class="small">${L('มีรอบใหม่รอเทียบอยู่', 'A newer run is waiting')}</span>${compareBtn(h)}` : `<span class="small muted">${L('เล่นสนามประลองให้จบรอบ แล้วจะได้เทียบกับ build นี้', 'Finish an Arena run with this hero to compare a new build against it')}</span>`}
      <button class="small" data-a="bookClose">${L('ปิด', 'Close')}</button></div>`;
}

function compareHTML(h: string, step: 1 | 2): string {
  const s = vault?.saves[h];
  const p = vault?.pending[h];
  if (!p) return '';
  // no kept build yet: one step, keep it or not
  if (!s)
    return `<div class="bv-one">${card(p, L('รอบใหม่', 'New run'), 'new', undefined, 'p')}</div>
      <div class="bv-foot"><button class="small" data-a="vaultDrop" data-i="${esc(h)}">${L('ไม่เก็บ', 'Skip')}</button><button class="small primary" data-a="vaultKeep" data-i="${esc(h)}">${L('เก็บเป็น build', 'Keep as the build')}</button></div>`;
  const a = numsOf(s);
  const b = numsOf(p);
  if (step === 2) {
    const better = ROWS.filter((r) => (b[r.k] ?? 0) > (a[r.k] ?? 0)).map((r) => r.label());
    const worse = ROWS.filter((r) => (b[r.k] ?? 0) < (a[r.k] ?? 0)).map((r) => r.label());
    return `<div class="bv-confirm">
        <div class="bv-steps"><i>1 ${L('เทียบ', 'Compare')}</i><i class="on">2 ${L('ยืนยัน', 'Confirm')}</i></div>
        <h5>${L(`แทน build ของ ${esc(name(h))} ถาวร?`, `Replace ${esc(name(h))}'s build for good?`)}</h5>
        <ul>
          <li>${L(`build เดิม (${record(s)}, ${dateOf(s.at)}) จะหายไปถาวร ย้อนคืนไม่ได้`, `The kept build (${record(s)}, ${dateOf(s.at)}) is gone for good: it cannot be brought back.`)}</li>
          <li>${L('หอเวทจะใช้ build ใหม่ตั้งแต่การปีนครั้งถัดไป ตรา Kit และอุปกรณ์ยังใส่อยู่เหมือนเดิม', 'The Tower uses the new build from the next climb; the Seal, Kit and equipment stay on the hero.')}</li>
          ${better.length ? `<li class="up">${L('ดีขึ้น', 'Better')}: ${better.join(', ')}</li>` : ''}
          ${worse.length ? `<li class="down">${L('ลดลง', 'Lower')}: ${worse.join(', ')}</li>` : ''}
        </ul>
      </div>
      <div class="bv-foot"><button class="small" data-a="bookBack">◂ ${L('กลับไปเทียบ', 'Back to compare')}</button><button class="small" data-a="vaultDrop" data-i="${esc(h)}">${L('เก็บของเดิม', 'Keep the old one')}</button><button class="small danger" data-a="vaultKeep" data-i="${esc(h)}">${L('แทนที่', 'Replace')}</button></div>`;
  }
  const best = (k: SkillInstance, other: SkillInstance[]) => Math.max(-1, ...other.filter((o) => o.id === k.id).map((o) => lvOf(o.v) * 10 + (o.star ?? 0)));
  const score = (k: SkillInstance) => lvOf(k.v) * 10 + (k.star ?? 0);
  const diffNew = (k: SkillInstance) => (best(k, s.build.skills) < 0 ? 'new' : score(k) > best(k, s.build.skills) ? 'up' : '');
  const diffOld = (k: SkillInstance) => (best(k, p.build.skills) < 0 ? 'gone' : score(k) > best(k, p.build.skills) ? 'up' : '');
  const row = (r: (typeof ROWS)[number]) => {
    const x = a[r.k];
    const y = b[r.k];
    const d = (y ?? 0) - (x ?? 0);
    return `<tr><th>${rowLabel(r)}</th><td>${x ?? '–'}</td><td>${y ?? '–'}</td><td class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? `▲ +${d}` : d < 0 ? `▼ ${d}` : '='}</td></tr>`;
  };
  const du = duels(s, p);
  const duel = du
    ? `<p class="bv-duel">${L(`ลองให้สู้กันเอง ${du.n} รอบ: build ใหม่ชนะ <b>${du.won}</b> แพ้ <b>${du.lost}</b>`, `Practice duels, new vs kept, ${du.n} fights: the new build wins <b>${du.won}</b>, loses <b>${du.lost}</b>`)} <small class="muted">${L('(แค่ไกด์ ไม่ใช่ผลในหอเวท)', '(a guide, not a Tower result)')}</small></p>`
    : '';
  return `<div class="bv-steps"><i class="on">1 ${L('เทียบ', 'Compare')}</i><i>2 ${L('ยืนยัน', 'Confirm')}</i></div>
    <table class="bv-table"><thead><tr><th></th><th>${L('เก็บไว้', 'Kept')}</th><th>${L('รอบใหม่', 'New')}</th><th></th></tr></thead><tbody>
      <tr><th>${L('ผล', 'Record')}</th><td>${record(s)}</td><td>${record(p)}</td><td class="${p.wins > s.wins ? 'up' : p.wins < s.wins ? 'down' : ''}">${p.wins > s.wins ? '▲' : p.wins < s.wins ? '▼' : '='}</td></tr>
      ${ROWS.map(row).join('')}
    </tbody></table>
    ${duel}
    <div class="bv-two">${card(s, L('build ที่เก็บไว้ (หอเวทใช้อยู่)', 'Kept build (the Tower uses it)'), 'old', diffOld)}${card(p, L('build จากรอบใหม่', 'New run’s build'), 'new', diffNew, 'p')}</div>
    <div class="bv-foot"><span class="small muted">${L('“ใหม่” = อีกฝั่งไม่มี · “จะหายไป” = build ใหม่ไม่มี', '“new” = the other lacks it · “goes” = the new build lacks it')}</span>
      <button class="small" data-a="vaultDrop" data-i="${esc(h)}">${L('เก็บของเดิม', 'Keep the old one')}</button><button class="small primary" data-a="bookNext">${L('ถัดไป: แทนที่', 'Next: replace')} ▸</button></div>`;
}

/** the open popup ('' when none) */
export function buildPopHTML(): string {
  if (!pop || !vault) return '';
  const h = pop.hero;
  const body = pop.kind === 'view' ? viewHTML(h) : compareHTML(h, pop.step);
  if (!body) {
    pop = null;
    return '';
  }
  const title = pop.kind === 'view' ? L(`build ของ ${name(h)}`, `${name(h)}'s build`) : L(`build ใหม่ของ ${name(h)}`, `A new build for ${name(h)}`);
  return `<div class="modal bv-modal" data-a="bookClose"><div class="modal-box bv-box" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-h"><b>${esc(title)}</b><button class="small ghost" data-a="bookClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>
    ${body}</div></div>`;
}
