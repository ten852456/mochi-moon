/**
 * Post-fight explanation ("why you won / lost") as scannable HTML: an icon per line by topic, coloured key words
 * (skill names with their icon and archetype colour, numbers, status words, win / loss), and the main reason with
 * its "what to try" as a callout. The text itself comes unchanged from sim/explain.ts; this only marks spans in it.
 */
import { L } from '../../../shared/i18n';
import { SKILLS, nodeOf } from '../../../sim/skills';
import type { Explanation, LineKind } from '../../../sim/explain';
import type { BlockStat, Build, CombatResult } from '../../../sim/types';
import { statusIcon as statusIconSrc } from './statusInfo';
import { SKILL_ICON_IDS, skillIcon } from '../../art/assets';
import './explain.css';
import { esc } from '../../ui/html';

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const KIND_ICON: Record<LineKind, string> = {
  damage: '⚔️', hit: '💥', defence: '🛡️', burn: '🔥', control: '❄️', chain: '🔗', speed: '⏱️',
  thorns: '🌵', heal: '💚', growth: '📈', fatigue: '⏳', ko: '💀', idle: '💤', poison: '☠', dodge: '💨', ult: '★',
};

/** status word → css class; Thai words match anywhere, English ones on letter boundaries, any case */
const STATUS: [string, string][] = [
  ['ไม่หวั่นไหว', 'mark'], ['ร่ายไว', 'mark'], ['Unshaken', 'mark'], ['Quickcast', 'mark'],
  ['ความเหนื่อยล้า', 'fatigue'], ['เหนื่อยล้า', 'fatigue'], ['fatigue', 'fatigue'],
  ['แช่แข็ง', 'freeze'], ['ถ่วงเวลา', 'freeze'], ['ควบคุม', 'freeze'], ['frozen', 'freeze'], ['freezes', 'freeze'], ['freeze', 'freeze'],
  ['delayed', 'freeze'], ['delay', 'freeze'], ['controlled', 'freeze'], ['control', 'freeze'],
  ['ช้าลง', 'slow'], ['slowed', 'slow'], ['slows', 'slow'], ['slow', 'slow'],
  ['ไฟ', 'burn'], ['burns', 'burn'], ['burn', 'burn'],
  ['โล่', 'shield'], ['shields', 'shield'], ['shield', 'shield'],
  ['หนาม', 'thorns'], ['thorns', 'thorns'],
  ['ฟื้นเลือด', 'heal'], ['ฟื้น', 'heal'], ['healing', 'heal'], ['healed', 'heal'], ['heals', 'heal'],
  ['พลังโจมตี', 'growth'], ['attack power', 'growth'],
  ['ชนะ', 'win'], ['Victory', 'win'], ['Won', 'win'], ['won', 'win'], ['wins', 'win'], ['win', 'win'],
  ['แพ้', 'loss'], ['Lost', 'loss'], ['lost', 'loss'], ['เสมอ', 'draw'], ['draw', 'draw'],
];
const THAI = /[฀-๿]/;
/** Thai: anywhere; English: on letter boundaries, first letter in either case ("Burn dealt", "burn ignores") */
const word = (w: string) => {
  if (THAI.test(w)) return reEsc(w);
  const c = w[0];
  return `(?<![A-Za-z])[${c.toUpperCase()}${c.toLowerCase()}]${reEsc(w.slice(1))}(?![A-Za-z])`;
};
/** exact case (skill and player names: "your" is not "You", "train" is not "Train") */
const exact = (w: string) => (THAI.test(w) ? reEsc(w) : `(?<![A-Za-z])${reEsc(w)}(?![A-Za-z])`);
const NUM = String.raw`[+\-]?\d+(?:\.\d+)?(?:\/\d+|%|\s?วิ(?!นาที)|s(?![A-Za-z]))?`;

type Tok = { re: string; html: (m: string) => string };

/** All skill names of the current language (every tree variant) → skill id, longest first. */
function skillTokens(): Tok[] {
  const byName = new Map<string, string>();
  for (const d of Object.values(SKILLS)) for (const n of Object.values(d.tree)) if (n.name && !byName.has(n.name)) byName.set(n.name, d.id);
  const icons = new Set<string>(SKILL_ICON_IDS);
  return [...byName.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([name, id]) => ({
      re: exact(name),
      html: (m: string) =>
        `<span class="xv-sk xv-a-${SKILLS[id].line}">${icons.has(id) ? `<img src="${skillIcon(id)}" alt="">` : ''}${esc(m)}</span>`,
    }));
}

/** Text → HTML with key words wrapped. names = [me, foe] get the side colours (who s0 / s1). */
function marker(names: [string, string]) {
  const toks: Tok[] = [
    ...names
      .map((n, i) => ({ n: n.trim(), i }))
      .filter((x) => x.n)
      .sort((a, b) => b.n.length - a.n.length)
      .map(({ n, i }) => ({ re: exact(n), html: (m: string) => `<b class="who s${i}">${esc(m)}</b>` })),
    ...skillTokens(),
    ...[...STATUS].sort((a, b) => b[0].length - a[0].length).map(([w, c]) => ({ re: word(w), html: (m: string) => `<span class="xv-st xv-${c}">${esc(m)}</span>` })),
    { re: NUM, html: (m: string) => `<b class="xv-num">${esc(m)}</b>` },
  ];
  const re = new RegExp(toks.map((t) => `(${t.re})`).join('|'), 'g');
  return (text: string) => {
    let out = '';
    let at = 0;
    for (const m of text.matchAll(re)) {
      const tok = toks[m.slice(1).findIndex((x) => x !== undefined)];
      out += esc(text.slice(at, m.index)) + tok.html(m[0]);
      at = m.index! + m[0].length;
    }
    return out + esc(text.slice(at));
  };
}

/** " → " splits what happened from what to try next */
const split = (t: string): [string, string] => {
  const i = t.indexOf(' → ');
  return i < 0 ? [t, ''] : [t.slice(0, i), t.slice(i + 3)];
};

/** The explanation block of the result / replay screens. won = `me` won (a draw counts as not won). */
export function explainView(x: Explanation, won: boolean): string {
  const mk = marker(x.names);
  const [how, ...rest] = x.headline.split(' · ');
  const line = (kind: LineKind, body: string, cls = '') =>
    `<li class="xv-line xv-k-${kind} ${cls}"><span class="xv-ico" aria-hidden="true">${KIND_ICON[kind] ?? '•'}</span><div>${body}</div></li>`;
  const tipHTML = (tip: string, cls: string) => (tip ? `<div class="${cls}"><span class="xv-ico" aria-hidden="true">💡</span><span>${mk(tip)}</span></div>` : '');

  const [main, ...others] = x.reasons;
  const mainKind = x.reasonKinds?.[0] ?? 'damage';
  let callout = '';
  if (main) {
    const [cause, tip] = split(main);
    callout = `<div class="xv-callout ${won ? 'xv-ok' : 'xv-bad'}">
      <div class="xv-cl-h">${won ? L('🏆 กุญแจสู่ชัยชนะ', '🏆 Key to the win') : L('🎯 สาเหตุหลัก', '🎯 Main reason')}</div>
      <div class="xv-cl-body"><span class="xv-ico" aria-hidden="true">${KIND_ICON[mainKind]}</span><div>${mk(cause)}</div></div>
      ${tip ? `<div class="xv-tipbox"><b>${L('💡 ครั้งหน้าลอง', '💡 Next time')}</b><div>${mk(tip)}</div></div>` : ''}
    </div>`;
  }
  const otherHTML = others
    .map((t, i) => {
      const [cause, tip] = split(t);
      return line(x.reasonKinds?.[i + 1] ?? 'damage', `${mk(cause)}${tipHTML(tip, 'xv-tip')}`);
    })
    .join('');

  return `<div class="explain xv ${won ? 'xv-won' : 'xv-lost'}">
    <div class="xv-head"><span class="xv-res ${won ? 'xv-ok' : 'xv-bad'}">${won ? '🏆' : '💔'} ${esc(how)}</span>${rest.length ? `<span class="xv-meta">${mk(rest.join(' · '))}</span>` : ''}</div>
    ${main ? `<h4>${won ? L('ทำไมชนะ', 'Why you won') : L('ทำไมแพ้ และลองอะไรต่อ', 'Why you lost, and what to try next')}</h4>${callout}` : ''}
    ${otherHTML ? `<ul class="xv-list reasons">${otherHTML}</ul>` : ''}
    <ul class="xv-list xv-facts facts">${x.facts.map((f, i) => line(x.factKinds?.[i] ?? 'damage', mk(f))).join('')}</ul>
  </div>`;
}

// ---------- result card (design board "Result", 2026-12-01) ----------

export interface ResultCardOpts {
  /** did side 0 win (a draw counts as a loss) */
  won: boolean;
  /** sim/explain suggestions (skill ids), first ones first */
  suggest: string[];
  /** the shop day the fixes are for (the next day), when the run goes on */
  nextDay?: number;
  /** run hearts before → after this fight, and how many more losses at the next day's cost the run survives */
  hearts?: { before: number; after: number; lossesLeft: number };
}

type Kind = 'control' | 'poison' | 'burn' | 'thorns' | 'heal' | 'shield' | 'dodge' | 'damage';
type Why = { kind: Kind; icon: string; text: string; sub: string; big: string; color: string; score: number };

/** skills that answer a kind of trouble (used when sim/explain has no suggestion of its own) */
const ANSWERS: Record<Kind, string[]> = {
  control: ['ironwill', 'cleanse'],
  poison: ['cleanse', 'sidestep'],
  burn: ['cleanse', 'tailwind'],
  thorns: ['ignite', 'venom'],
  heal: ['dispel', 'scorch'],
  shield: ['glacier', 'plague'],
  dodge: ['ignite', 'venom'],
  damage: ['shield', 'mend'],
};

const DOT_COLOR = { poison: '#c49cff', burn: '#ffb070', thorns: '#ff9ed2' } as const;

/**
 * "Why you lost / won" read from the fight log: the 2 biggest concrete reasons (time frozen, damage from poison /
 * burn / thorns, enemy heals, shields and dodges) plus total damage vs theirs, what to try in tomorrow's shop, the
 * MVP skill and the run hearts before → after.
 */
export function resultCardHTML(r: CombatResult, builds: [Build, Build], names: [string, string], o: ResultCardOpts): string {
  const me = 0;
  const foe = 1;
  const maxFoe = Math.max(1, r.maxHp[foe]);
  const maxMe = Math.max(1, r.maxHp[me]);
  const took = { burn: 0, poison: 0, thorns: 0 };
  const gave = { burn: 0, poison: 0, thorns: 0 };
  const dealt = [0, 0];
  let foeBlocked = 0;
  for (const e of r.events) {
    if (e.type !== 'damage' || e.src === 'fatigue') continue;
    const n = e.amount + e.blocked;
    dealt[1 - e.side] += n;
    if (e.side === foe) foeBlocked += e.blocked;
    const k = e.src === 'burn' || e.src === 'poison' ? e.src : e.kind === 'thorns' ? 'thorns' : null;
    if (k) (e.side === me ? took : gave)[k] += n;
  }
  const total = (s: 0 | 1, key: 'h' | 'sh' | 'd') => r.stats[s].reduce((a, b) => a + (b?.[key] ?? 0), 0);
  const sd = r.sides;
  const ticks = Math.max(1, r.ticks);
  const sec = (t: number) => (t / 10).toFixed(1);
  const S = L(' วิ', 's');
  const why: Why[] = [];
  const add = (w: Why) => {
    if (w.score > 0) why.push(w);
  };
  if (!o.won) {
    const ctl = sd ? sd[me].fr + sd[me].dl : 0;
    const share = Math.round((100 * ctl) / ticks);
    add({
      kind: 'control', icon: statusIconSrc('freeze'), color: '#8fd8ff', big: `${sec(ctl)}${S}`, score: ctl >= 15 ? ctl / ticks : 0,
      text: L(`โดนแช่แข็ง/ถอยเวลารวม ${sec(ctl)} วิ`, `Frozen / delayed for ${sec(ctl)}s`),
      sub: L(`skill ของคุณหยุด ${share}% ของการสู้`, `your skills stood still ${share}% of the fight`),
    });
    const sl = sd ? sd[me].sl : 0;
    add({
      kind: 'control', icon: statusIconSrc('slow'), color: '#d8f5a2', big: `${sec(sl)}${S}`, score: sl >= 30 ? (0.5 * sl) / ticks : 0,
      text: L(`โดนทำให้ช้า ${sec(sl)} วิ`, `Slowed for ${sec(sl)}s`), sub: L('คูลดาวน์ทุกอันเดินช้าลง', 'every cooldown ran slower'),
    });
    for (const k of ['poison', 'burn', 'thorns'] as const) {
      const n = took[k];
      add({
        kind: k, icon: statusIconSrc(k), color: DOT_COLOR[k], big: `−${n}`, score: n / maxMe >= 0.12 ? n / maxMe : 0,
        text: k === 'poison' ? L(`พิษกินเลือด ${n}`, `Poison took ${n} HP`) : k === 'burn' ? L(`ไฟเผาเลือด ${n}`, `Burn took ${n} HP`) : L(`หนามสะท้อนใส่คุณ ${n}`, `Thorns bounced ${n} back at you`),
        sub: k === 'thorns' ? L('ทุกการตีของคุณเจ็บตัวเองด้วย', 'every hit you landed hurt you too') : L('ทะลุโล่ของคุณ หลบไม่ได้', 'straight through your shield, no dodging it'),
      });
    }
    const fh = total(foe, 'h');
    add({
      kind: 'heal', icon: skillIcon('mend'), color: '#7ee68f', big: `+${fh}`, score: fh / maxFoe >= 0.2 ? (0.8 * fh) / maxFoe : 0,
      text: L(`${names[foe]} ฮีลรวม ${fh}`, `${names[foe]} healed ${fh}`), sub: L('ดาเมจของคุณถูกฟื้นคืน', 'your damage was healed back'),
    });
    add({
      kind: 'shield', icon: skillIcon('shield'), color: '#9ccbff', big: `${foeBlocked}`, score: foeBlocked / maxFoe >= 0.2 ? (0.8 * foeBlocked) / maxFoe : 0,
      text: L(`โล่ของ ${names[foe]} กันไว้ ${foeBlocked}`, `Shields of ${names[foe]} blocked ${foeBlocked}`),
      sub: L('ไฟ พิษ และการตีทะลวง ผ่านโล่ได้', 'burn, poison and piercing hits go through shields'),
    });
    const dg = sd?.[foe].dodged ?? 0;
    add({
      kind: 'dodge', icon: statusIconSrc('dodge'), color: '#b6f0c8', big: `${dg}×`, score: dg >= 3 ? dg / 12 : 0,
      text: L(`${names[foe]} หลบได้ ${dg} ครั้ง`, `${names[foe]} dodged ${dg} hits`), sub: L('ไฟและพิษหลบไม่ได้', 'burn and poison cannot be dodged'),
    });
  } else {
    const ctl = sd ? sd[foe].fr + sd[foe].dl : 0;
    add({
      kind: 'control', icon: statusIconSrc('freeze'), color: '#8fd8ff', big: `${sec(ctl)}${S}`, score: ctl >= 15 ? ctl / ticks : 0,
      text: L(`คุณแช่แข็งศัตรูรวม ${sec(ctl)} วิ`, `You froze them for ${sec(ctl)}s`), sub: L('skill ของเขาหยุดเดิน', 'their skills stood still'),
    });
    for (const k of ['poison', 'burn', 'thorns'] as const) {
      const n = gave[k];
      add({
        kind: k, icon: statusIconSrc(k), color: DOT_COLOR[k], big: `−${n}`, score: n / maxFoe >= 0.15 ? n / maxFoe : 0,
        text: k === 'poison' ? L(`พิษของคุณกิน ${n}`, `Your poison took ${n}`) : k === 'burn' ? L(`ไฟของคุณเผา ${n}`, `Your burn took ${n}`) : L(`หนามของคุณสะท้อน ${n}`, `Your thorns bounced back ${n}`),
        sub: k === 'thorns' ? L('ทุกการตีของเขาเจ็บตัวเอง', 'every hit they landed hurt them') : L('ทะลุโล่ หลบไม่ได้', 'through shields, no dodging it'),
      });
    }
    const mh = total(me, 'h');
    add({
      kind: 'heal', icon: skillIcon('mend'), color: '#7ee68f', big: `+${mh}`, score: mh / maxMe >= 0.2 ? (0.8 * mh) / maxMe : 0,
      text: L(`คุณฮีลรวม ${mh}`, `You healed ${mh}`), sub: L('อยู่รอดได้นานกว่า', 'you outlasted them'),
    });
  }
  why.sort((a, b) => b.score - a.score);
  // always at least two concrete lines: their hardest-hitting skill (a loss) / the HP you kept (a win)
  if (why.length < 2) {
    if (!o.won) {
      const dmg = r.stats[foe].map((b) => b?.d ?? 0);
      const i = dmg.indexOf(Math.max(0, ...dmg));
      const k = i >= 0 && dmg[i] > 0 ? builds[foe].skills[i] : undefined;
      if (k)
        why.push({
          kind: 'damage', icon: skillIcon(k.id), color: '#ffb3c7', big: `${dmg[i]}`, score: 0.01,
          text: L(`${nodeOf(k).name} ของ ${names[foe]} ทำดาเมจ ${dmg[i]}`, `${names[foe]}'s ${nodeOf(k).name} dealt ${dmg[i]}`),
          sub: L(`${Math.round((100 * dmg[i]) / Math.max(1, dealt[foe]))}% ของดาเมจที่คุณโดน`, `${Math.round((100 * dmg[i]) / Math.max(1, dealt[foe]))}% of the damage you took`),
        });
    } else {
      const end = r.events.at(-1)?.s.hp[me] ?? 0;
      why.push({
        kind: 'damage', icon: statusIconSrc('ironwill'), color: '#7ee68f', big: `${Math.max(0, end)}/${maxMe}`, score: 0.01,
        text: L(`ยืนจนจบด้วยเลือด ${Math.max(0, end)}`, `Still standing with ${Math.max(0, end)} HP`),
        sub: L('ล้มเขาได้ก่อน', 'you took them down first'),
      });
    }
  }
  const top = why.slice(0, 2);
  const tot = Math.max(1, dealt[0] + dealt[1]);
  const whyHTML = top
    .map((w) => `<div class="rc-why"><img src="${w.icon}" alt=""><span>${esc(w.text)}<small>${esc(w.sub)}</small></span><b style="color:${w.color}">${esc(w.big)}</b></div>`)
    .join('');
  const bar = `<div class="rc-why rc-tot"><div class="rc-toth"><span>${L('ดาเมจรวม', 'Total damage')}</span><span><b class="s0">${dealt[0]}</b> <small>vs</small> <b class="s1">${dealt[1]}</b></span></div>
    <div class="rc-bar"><i class="s0" style="width:${((100 * dealt[0]) / tot).toFixed(1)}%"></i><i class="s1" style="width:${((100 * dealt[1]) / tot).toFixed(1)}%"></i></div></div>`;
  // what to try tomorrow: explain's own suggestions first, then the answers to the top reason
  const icons = new Set<string>(SKILL_ICON_IDS);
  // never a skill you already own (it was suggesting your own MVP); a named trouble (poison, control…) puts its counters first
  const owned = new Set(builds[me].skills.map((k) => k.id));
  const kind = top[0]?.kind ?? 'damage';
  const order = kind === 'damage' ? [...o.suggest, ...ANSWERS.damage] : [...ANSWERS[kind], ...o.suggest, ...ANSWERS.damage];
  const fixIds = order.filter((id, i, a) => SKILLS[id] && !owned.has(id) && a.indexOf(id) === i).slice(0, 2);
  const fixes = !o.won && fixIds.length
    ? `<div class="rc-fix"><b>${o.nextDay ? L(`ลองแก้ในร้านวันที่ ${o.nextDay}`, `Try in the day ${o.nextDay} shop`) : L('ลองแก้ในร้านรอบหน้า', 'Try in the next shop')}</b><div class="rc-fixes">${fixIds
      .map((id) => `<span class="rc-fx">${icons.has(id) ? `<img src="${skillIcon(id)}" alt="">` : ''}${esc(SKILLS[id].name)}</span>`)
      .join('')}</div></div>`
    : '';
  // MVP: your skill that did the most (damage, buffs it added, heals, shields)
  let mvp = -1;
  let mv = 0;
  r.stats[me].forEach((b, i) => {
    const v = (b?.d ?? 0) + (b?.bf ?? 0) + (b?.h ?? 0) + (b?.sh ?? 0);
    if (v > mv) [mvp, mv] = [i, v];
  });
  const mk = mvp >= 0 ? builds[me].skills[mvp] : undefined;
  const mvpHTML = mk
    ? `<div class="rc-mvp">${icons.has(mk.id) ? `<img src="${skillIcon(mk.id)}" alt="">` : ''}<span>${L('ตัวเด่นของคุณ', 'Your MVP')}: <b>${esc(nodeOf(mk).name)}</b> ${esc(mvpText(r.stats[me][mvp]))}</span></div>`
    : '';
  const h = o.hearts;
  const hearts = h && h.before !== h.after
    ? `<div class="rc-hearts" role="img" aria-label="${esc(L(`หัวใจของรอบ ${h.before} เหลือ ${h.after}`, `Run hearts ${h.before} to ${h.after}`))}"><span class="rc-h">❤ ${h.before}</span><span class="rc-arrow" aria-hidden="true">→</span><b>${h.after}</b><small>${
      h.after <= 0 ? L('(หมดแล้ว)', '(none left)') : h.lossesLeft > 0 ? L(`(แพ้ได้อีก ${h.lossesLeft} ครั้ง)`, `(${h.lossesLeft} more ${h.lossesLeft === 1 ? 'loss' : 'losses'} allowed)`) : L('(แพ้อีกครั้งจบรอบ)', '(the next loss ends the run)')
    }</small></div>`
    : '';
  return `<div class="rc ${o.won ? 'rc-won' : 'rc-lost'}">
    ${hearts}
    <div class="rc-box"><b class="rc-t">${o.won ? L('ทำไมชนะ', 'Why you won') : L('ทำไมแพ้', 'Why you lost')}</b>${whyHTML}${bar}</div>
    ${fixes}${mvpHTML}
  </div>`;
}

function mvpText(b: BlockStat | undefined) {
  if (!b) return '';
  if (b.d >= Math.max(b.h, b.sh, b.bf)) return L(`${b.d} ดาเมจ`, `${b.d} damage`);
  if (b.bf >= Math.max(b.h, b.sh)) return L(`บัฟเพิ่ม ${b.bf} ดาเมจ`, `buffs added ${b.bf} damage`);
  if (b.h >= b.sh) return L(`ฮีล ${b.h}`, `${b.h} healed`);
  return L(`โล่ ${b.sh}`, `${b.sh} shield`);
}
