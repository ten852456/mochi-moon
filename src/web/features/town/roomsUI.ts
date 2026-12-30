// The Hatchery and Dressing Room windows. Eggs: farmUI.ts eggHTML (rules in src/sim/farm.ts). The Dressing Room dresses
// the heroes the player owns, part by part (src/sim/cosmetics.ts): trying a look on the mirror is free, Save sends one
// `wear` op and pays its stardust. Looks only: nothing here reaches a run, a fight or the Tower engine.
import { COLOUR_SETS, RARITY_COLOUR, renderChibi, setMyWear, wearLook, type ChibiPose } from '../../art/chibi';
import { L } from '../../../shared/i18n';
import * as C from '../../../sim/cosmetics';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { heroType } from '../../../sim/farm';
import { esc } from '../../ui/html';
import * as GT from '../guild/guild';
import * as FU from './farmUI';

/** the hero in front of the mirror, the open slot tab, and the look being tried (not saved until Save) */
let hero = '';
let slot: C.CosSlot = 'outfit';
let draft: C.Wear = {};
let draftHero = '';

const svgs = new Map<string, string>();
function art(h: string, w: C.Wear, pose: ChibiPose = 'idle'): string {
  const k = `${h}:${JSON.stringify(w)}:${pose}`;
  let s = svgs.get(k);
  if (!s) {
    if (svgs.size > 400) svgs.clear();
    svgs.set(k, (s = renderChibi(wearLook(heroType(h), w), pose)));
  }
  return s;
}

const saved = (h: string): C.Wear => FU.farm?.wear?.[h] ?? {};
/** who can dress up: each single hero in the Guild's town, else each hero type owned */
const cast = () => (FU.farm?.crew ? Object.keys(FU.farm.wear).filter((k) => k.includes('#')) : (FU.farm?.owned ?? []));
/** what the hero in front of the mirror may wear: the player's pieces, and the costume they came with */
const owned = () => [...(FU.farm?.cosmetics ?? []), ...GT.firstWear(hero)];
const name = (h: string) => GT.nameTag(h) ?? HEROES_BY_ID[heroType(h)]?.name ?? h;
const slotLabel = (s: C.CosSlot) => L(...C.slotName(s));
const rarityLabel = (r: C.Rarity) => ({ common: L('ธรรมดา', 'Common'), rare: L('หายาก', 'Rare'), epic: L('มหากาพย์', 'Epic'), legendary: L('ตำนาน', 'Legendary') })[r];
const colourName = (n: number) => L(COLOUR_SETS[n - 1].th, COLOUR_SETS[n - 1].en);
const partName = (p: C.CosPart) => (p.cls ? `${L(C.slotName(p.slot)[0], C.slotName(p.slot)[1])} · ${esc(name(p.cls))}` : L(p.th, p.en));
const locked = (h: string, s: C.CosSlot) => C.CLASS_LOCKS[heroType(h)]?.includes(s) ?? false;
const bare = (h: string, s: C.CosSlot) => C.BARE[heroType(h)]?.includes(s) ?? false;
/** the parts a hero may put in a slot: the class part on a locked slot, every egg part of that slot otherwise */
const partsFor = (h: string, s: C.CosSlot): C.CosPart[] =>
  locked(h, s) ? (bare(h, s) ? [] : [C.partById(C.classPartId(heroType(h), s))!]) : C.PARTS.filter((p) => p.slot === s);
const coloursOwned = (p: C.CosPart) => Array.from({ length: C.COLOURS }, (_, i) => i + 1).filter((n) => C.owns(owned(), C.variantId(p.id, n)));

function syncDraft() {
  const f = FU.farm;
  if (!f) return;
  if (!cast().includes(hero)) hero = cast()[0] ?? 'knight';
  if (draftHero !== hero) {
    draft = { ...saved(hero) };
    draftHero = hero;
  }
}

/** Dressing Room taps. Returns a message for the toast (Save) or ''. */
export async function wardrobeAction(a: string, arg = ''): Promise<string> {
  const f = FU.farm;
  if (a === 'enter') {
    draftHero = '';
    hero = GT.toDress() ?? hero;
    return '';
  }
  if (!f) return '';
  syncDraft();
  switch (a) {
    case 'wrHero':
      if (cast().includes(arg)) hero = arg;
      syncDraft();
      return '';
    case 'wrSlot':
      if (C.COS_SLOTS.includes(arg as C.CosSlot)) slot = arg as C.CosSlot;
      return '';
    case 'wrPart': {
      if (!arg) {
        delete draft[slot];
        return '';
      }
      const p = C.partById(arg);
      if (!p || !partsFor(hero, slot).includes(p)) return '';
      // the colour the hero already wears in this part, else its first owned colour, else colour 1 (preview)
      const cur = draft[slot] ? C.parseVariant(draft[slot]) : null;
      const n = cur?.part.id === p.id ? cur.n : (coloursOwned(p)[0] ?? 1);
      draft[slot] = C.variantId(p.id, n);
      return '';
    }
    case 'wrCol': {
      const cur = draft[slot] ? C.parseVariant(draft[slot]) : null;
      const p = cur?.part ?? (locked(hero, slot) && !bare(hero, slot) ? C.partById(C.classPartId(heroType(hero), slot)) : undefined);
      const n = Number(arg);
      if (!p || !(n >= 1 && n <= C.COLOURS)) return '';
      if (p.cls && n === 1) delete draft[slot]; // a class part in its class colour is the default
      else draft[slot] = C.variantId(p.id, n);
      return '';
    }
    case 'wrReset':
      draft = {};
      return '';
    case 'wrRandom': {
      // a random mix of what the player owns (mirror only until saved)
      const next: C.Wear = {};
      for (const s of C.COS_SLOTS) {
        const ids = partsFor(hero, s).flatMap((p) => coloursOwned(p).map((n) => C.variantId(p.id, n)));
        if (ids.length && Math.random() < 0.8) next[s] = ids[Math.floor(Math.random() * ids.length)];
      }
      draft = next;
      return '';
    }
    case 'wrSave': {
      const missing = Object.values(draft).filter((id) => id && !C.owns(owned(), id));
      if (missing.length) return L('ยังไม่มีบางชิ้นที่ลองอยู่ ได้จากไข่งาน', 'Some pieces you are trying are not yours yet: they come from work eggs');
      const look: Partial<Record<C.CosSlot, string | null>> = {};
      const before = saved(hero);
      for (const s of C.COS_SLOTS) if ((before[s] ?? null) !== (draft[s] ?? null)) look[s] = draft[s] ?? null;
      if (!Object.keys(look).length) return L('ไม่มีอะไรเปลี่ยน', 'Nothing changed');
      try {
        if (f.crew) await GT.dress(hero, look);
        else await FU.sendFarmOps([{ op: 'wear', hero, look }]);
        draftHero = '';
        syncDraft();
        return L(`บันทึกชุดของ ${name(hero)} แล้ว ✨`, `${name(hero)}'s look is saved ✨`);
      } catch (e) {
        return FU.errText(e);
      }
    }
  }
  return '';
}

export const hatcheryHTML = () => FU.eggHTML(true);

export function wardrobeHTML(): string {
  const f = FU.farm;
  if (!f) return FU.loadStateHTML();
  syncDraft();
  if (!cast().length) return `<p class="wr-note">${L('ยังไม่มีฮีโร่ให้แต่งตัว ไปที่กิลด์ก่อน', 'Nobody to dress yet. Visit the Guild first.')}</p>`;
  setMyWear(f.wear);
  const heroName = esc(name(hero));
  const cost = C.wearCost(saved(hero), draft);
  const notMine = Object.values(draft).filter((id) => id && !C.owns(owned(), id)).length;
  const heroes = cast()
    .map((h) => `<button class="wr-hero${h === hero ? ' sel' : ''}" data-a="wrHero" data-i="${h}" aria-pressed="${h === hero}">${art(h, saved(h))}<small>${esc(name(h))}</small></button>`)
    .join('');
  const tabs = C.COS_SLOTS.map((s) => {
    const lk = locked(hero, s);
    const on = draft[s] ? ' •' : '';
    return `<button class="wr-tab${s === slot ? ' sel' : ''}${lk ? ' lk' : ''}" data-a="wrSlot" data-i="${s}" aria-pressed="${s === slot}" title="${lk ? L('รูปทรงประจำคลาส เปลี่ยนได้แค่สี', 'Class shape: colour only') : ''}">${lk ? '🔒 ' : ''}${slotLabel(s)}${on}</button>`;
  }).join('');
  // parts of the open slot
  const cur = draft[slot] ? C.parseVariant(draft[slot]) : null;
  const lk = locked(hero, slot);
  const parts = partsFor(hero, slot);
  const partCard = (p: C.CosPart | null) => {
    const sel = p ? cur?.part.id === p.id : !cur;
    const have = p ? coloursOwned(p).length : 1;
    const w: C.Wear = { ...draft };
    if (p) w[slot] = C.variantId(p.id, cur?.part.id === p.id ? cur.n : (coloursOwned(p)[0] ?? 1));
    else delete w[slot];
    return `<button class="wr-look${sel ? ' sel' : ''}${have ? '' : ' no'}" data-a="wrPart" data-i="${p?.id ?? ''}" aria-pressed="${sel}">${art(hero, w)}<b>${p ? partName(p) : L('แบบประจำคลาส', 'Class default')}</b>${
      p ? `<span class="wr-src">${have ? L(`มี ${have}/${C.COLOURS} สี`, `${have}/${C.COLOURS} colours`) : L('ได้จากไข่งาน', 'From work eggs')}</span>` : ''
    }</button>`;
  };
  const partsHTML = bare(hero, slot)
    ? `<p class="muted">${L(`${heroName} ไม่มี${slotLabel(slot)} (เป็นเอกลักษณ์ของคลาส)`, `${heroName} has no ${slotLabel(slot).toLowerCase()} (part of the class look)`)}</p>`
    : `<div class="wr-looks">${lk ? '' : partCard(null)}${parts.map(partCard).join('')}</div>`;
  // colours of the chosen part (on a locked slot: the class part)
  const colPart = cur?.part ?? (lk && parts[0] ? parts[0] : null);
  const colN = cur?.n ?? 1;
  const swatches = colPart
    ? `<h4 class="wr-h">${L('สี', 'Colour')} · ${esc(partName(colPart))} · <span style="color:${RARITY_COLOUR[C.rarityOf(colN)]}">${colourName(colN)} (${rarityLabel(C.rarityOf(colN))})</span></h4><div class="wr-cols">${COLOUR_SETS.map((cs, i) => {
        const n = i + 1;
        const r = C.rarityOf(n);
        const mine = C.owns(owned(), C.variantId(colPart.id, n));
        const bg = cs.c ? `linear-gradient(135deg, ${cs.c[0]} 0 55%, ${cs.c[1]} 55% 78%, ${cs.c[3]} 78%)` : 'conic-gradient(#ff9dbb, #ffe27a, #7fd8b4, #7fb8ff, #c49bff, #ff9dbb)';
        return `<button class="wr-col${n === colN ? ' sel' : ''}${mine ? '' : ' no'}" data-a="wrCol" data-i="${n}" style="--r:${RARITY_COLOUR[r]}" title="${esc(colourName(n))} · ${rarityLabel(r)}${mine ? '' : ' · ' + L('ยังไม่มี', 'not owned')}" aria-label="${esc(colourName(n))}"><i style="background:${bg}"></i>${mine ? '' : '<em>🔒</em>'}</button>`;
      }).join('')}</div>`
    : '';
  const canSave = cost > 0 && !notMine && f.stardust >= cost;
  return `<p class="wr-note"><b>${L('ห้องแต่งตัว', 'Dressing Room')}</b> ${L(
    'ลองชุดได้ฟรี · บันทึกใช้ผงดาว · หมวกและอาวุธเป็นรูปทรงประจำคลาส เปลี่ยนได้แค่สี · ชิ้นส่วนและสีใหม่ได้จากไข่งาน',
    'Trying is free · saving costs stardust · headgear and weapon keep the class shape, only their colour changes · new parts and colours come from work eggs',
  )}</p>
    <div class="wr"><div class="wr-left">
      <div class="wr-mirror" role="img" aria-label="${heroName}"><div class="wr-chibi">${(['idle', 'blink', 'happy'] as const).map((p) => `<span class="wr-${p}">${art(hero, draft, p)}</span>`).join('')}</div><i></i><i></i></div>
      <b class="wr-name">${heroName}</b>
      <p class="wr-cost">${cost ? L(`ราคา ${cost} ผงดาว`, `Price: ${cost} stardust`) : L('ยังไม่มีอะไรเปลี่ยน', 'No changes yet')} · ${L(`มี ${f.stardust}`, `you have ${f.stardust}`)}</p>
      ${notMine ? `<p class="wr-warn">${L(`ลองชิ้นที่ยังไม่มีอยู่ ${notMine} ชิ้น: บันทึกไม่ได้`, `${notMine} piece(s) on the mirror are not yours yet: cannot save`)}</p>` : ''}
      <div class="wr-acts"><button class="primary" data-a="wrSave" ${canSave ? '' : 'disabled'}>${L('บันทึก', 'Save')}${cost ? ` · ${cost} ✦` : ''}</button>
      <button data-a="wrReset">${L('แบบประจำคลาส', 'Reset')}</button><button data-a="wrRandom">${L('สุ่มจากที่มี', 'Try random')}</button></div>
    </div><div class="wr-right">
      <div class="wr-heroes">${heroes}</div>
      <div class="wr-tabs">${tabs}</div>
      ${partsHTML}
      ${swatches}
    </div></div>`;
}
