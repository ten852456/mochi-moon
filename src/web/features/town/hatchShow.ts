// The hatching show: the egg shakes harder and harder, cracks in a flash of its rarity's colour, and a hero steps out
// wearing the new part. It plays over everything while the server rolls the egg; a tap (or Esc) closes it.
import { L } from '../../../shared/i18n';
import { COLOUR_SETS, RARITY_COLOUR, renderChibi, wearLook } from '../../art/chibi';
import * as C from '../../../sim/cosmetics';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { esc } from '../../ui/html';
import { eggImg, eggName } from './eggs';
import { openLayer } from '../../ui/layers';

export interface HatchResult {
  got: string;
  rarity: C.Rarity;
  dupe: number;
}
const RARITY_NAME: Record<C.Rarity, [string, string]> = { common: ['ธรรมดา', 'Common'], rare: ['หายาก', 'Rare'], epic: ['มหากาพย์', 'Epic'], legendary: ['ตำนาน', 'Legendary'] };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** the hero who shows the part: its class for a class part, else the first owned hero that may wear that slot */
function modelFor(id: string, owned: string[]): string {
  const v = C.parseVariant(id);
  if (!v) return owned[0] ?? 'knight';
  if (v.part.cls) return v.part.cls;
  return owned.find((h) => C.fits(h, v.part.slot, id)) ?? owned[0] ?? 'knight';
}

/**
 * Play the show for an egg of `kind` while `result` comes back from the server. Resolves with the result once the
 * part is shown (the window under it can redraw), and rejects (closing the show) if the hatch failed.
 */
export async function playHatch(kind: C.EggKind, result: Promise<HatchResult>, owned: string[], wear: Record<string, C.Wear>, onDressingRoom: () => void): Promise<HatchResult> {
  const fast = reduced();
  const el = document.createElement('div');
  el.className = 'hshow';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', L('ฟักไข่', 'Hatching'));
  el.innerHTML = `<div class="hs-rays"></div><div class="hs-flash"></div>
    <div class="hs-egg">${eggImg(kind, 'hs-eggimg')}<svg class="hs-cracks" viewBox="0 0 100 120" aria-hidden="true"><path d="M50 18 L44 36 L56 46 L46 62 L58 74" /><path d="M30 50 L40 58 L34 70" /><path d="M70 44 L62 56 L72 66" /></svg></div>
    <div class="hs-shell hs-l">${eggImg(kind)}</div><div class="hs-shell hs-r">${eggImg(kind)}</div>
    <p class="hs-say">${L(`${eggName(kind)} กำลังฟัก…`, `Your ${eggName(kind)} is hatching…`)}</p>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  let r: HatchResult;
  try {
    // at least the shake (shorter with reduced motion), and the server's answer
    [r] = await Promise.all([result, wait(fast ? 300 : 1900)]);
  } catch (e) {
    el.remove();
    throw e;
  }
  const v = C.parseVariant(r.got);
  const col = RARITY_COLOUR[r.rarity];
  el.style.setProperty('--r', col);
  el.classList.add('crack', `r-${r.rarity}`);
  await wait(fast ? 50 : r.rarity === 'legendary' ? 1100 : r.rarity === 'epic' ? 800 : 550);
  const hero = modelFor(r.got, owned);
  const look = v ? { ...(wear[hero] ?? {}), [v.part.slot]: r.got } : wear[hero] ?? {};
  const part = v ? (v.part.cls ? `${L(...C.slotName(v.part.slot))} · ${HEROES_BY_ID[v.part.cls]?.name ?? v.part.cls}` : L(v.part.th, v.part.en)) : r.got;
  const colour = v ? L(COLOUR_SETS[v.n - 1].th, COLOUR_SETS[v.n - 1].en) : '';
  const card = document.createElement('div');
  card.className = 'hs-card';
  card.innerHTML = `<div class="hs-hero">${renderChibi(wearLook(hero, look), 'happy')}</div>
    <b class="hs-rarity">${L(...RARITY_NAME[r.rarity])}</b>
    <h3 class="hs-name">${esc(part)}</h3><p class="hs-col"><i style="background:${COLOUR_SETS[(v?.n ?? 1) - 1].c?.[0] ?? '#ccc'}"></i>${esc(colour)}</p>
    ${r.dupe ? `<p class="hs-dupe">${L(`มีแล้ว → ได้ผงดาว +${r.dupe}`, `Already yours → +${r.dupe} stardust`)}</p>` : `<p class="hs-new">${L('ชิ้นใหม่!', 'New!')}</p>`}
    <div class="hs-acts"><button class="primary" data-hs="ok">${L('เยี่ยม!', 'Nice!')}</button>${r.dupe ? '' : `<button data-hs="wear">${L('ไปห้องแต่งตัว', 'Dressing Room')}</button>`}</div>`;
  el.appendChild(card);
  el.classList.add('reveal');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    el.classList.add('out');
    setTimeout(() => el.remove(), fast ? 0 : 250);
    done();
  };
  // Escape and Back close the card through the layer stack; Enter closes it too
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') close();
  };
  document.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hs]');
    if (b?.dataset.hs === 'wear') onDressingRoom();
    close();
  });
  const done = openLayer(el, close, { focus: card.querySelector<HTMLButtonElement>('[data-hs="ok"]') ?? undefined });
  return r;
}
