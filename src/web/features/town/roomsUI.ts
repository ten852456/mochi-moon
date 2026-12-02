// The Hatchery and Dressing Room windows (2026-12-02). Eggs: farmUI.ts eggHTML (rules in src/sim/farm.ts). The Dressing
// Room is a display-only preview: trying a look saves nothing, sends nothing to the server and changes no run or fight.
import { renderChibi, rollLook, type ChibiPose } from '../../art/chibi';
import { OUTFIT_LOOKS, dress, type OutfitLook } from '../../art/outfits';
import { L } from '../../../shared/i18n';
import { HEROES_BY_ID } from '../../../sim/heroes';
import * as F from '../../../sim/farm';
import { esc } from '../../ui/html';
import * as FU from './farmUI';

/** the hero in front of the mirror and the look it tries on ('' = its own); kept in memory only */
let hero = '';
let look = '';

const svgs = new Map<string, string>();
function art(h: string, o: OutfitLook | undefined, pose: ChibiPose = 'idle'): string {
  const k = `${h}:${o?.id ?? ''}:${pose}`;
  let s = svgs.get(k);
  if (!s) svgs.set(k, (s = renderChibi(dress(rollLook(h, 0), o), pose)));
  return s;
}

/** a tap on a hero or a look; a fresh visit (`enter`) starts from the hero's own look */
export function wardrobeAction(a: 'wrHero' | 'wrLook' | 'enter', arg = '') {
  if (a === 'wrHero') hero = arg;
  else look = a === 'wrLook' ? arg : '';
}

export const hatcheryHTML = () => FU.eggHTML(true);

const sourceText = (o: OutfitLook) =>
  o.from === 'egg' ? L('ไข่งาน', 'Work egg') : o.from === 'other' ? L('อื่นๆ', 'Other') : L(`หอเวท ชั้น ${o.from}`, `Tower floor ${o.from}`);

export function wardrobeHTML(): string {
  const f = FU.farm;
  if (!f) return `<p class="muted">${L('กำลังโหลดเมือง…', 'Loading your town…')}</p>`;
  if (!f.owned.includes(hero)) hero = f.owned[0];
  const on = OUTFIT_LOOKS.find((o) => o.id === look);
  const heroName = esc(HEROES_BY_ID[hero]?.name ?? hero);
  const lookName = (o: OutfitLook | undefined) => esc(o ? L(o.th, o.en) : L('ชุดประจำตัว', 'Own outfit'));
  const heroes = f.owned
    .map((h) => `<button class="wr-hero${h === hero ? ' sel' : ''}" data-a="wrHero" data-i="${h}" aria-pressed="${h === hero}">${art(h, undefined)}<small>${esc(HEROES_BY_ID[h]?.name ?? h)}</small></button>`)
    .join('');
  const card = (o: OutfitLook | undefined) =>
    `<button class="wr-look${o === on ? ' sel' : ''}" data-a="wrLook" data-i="${o?.id ?? ''}" aria-pressed="${o === on}">${art(hero, o)}<b>${lookName(o)}</b>${
      o ? `<span class="wr-src${typeof o.from === 'number' ? ' tower' : ''}">${sourceText(o)}</span>` : ''
    }</button>`;
  const cos = f.cosmetics.map((c) => F.EGG_POOL.find((x) => x.id === c)).filter((x) => !!x);
  return `<p class="wr-note"><b>${L('ตัวอย่าง', 'Preview')}</b> ${L('ลองดูได้อย่างเดียว ยังใส่จริงไม่ได้ ไม่มีการบันทึก · ป้ายที่มาของชุดเป็นแผน ยังไม่เปิดให้รับ', 'For looking only: nothing is worn or saved yet · the source tags are plans, not rewards you can get now')}</p>
    <div class="wr"><div class="wr-left">
      <div class="wr-mirror" role="img" aria-label="${heroName}"><div class="wr-chibi">${(['idle', 'blink', 'happy'] as const).map((p) => `<span class="wr-${p}">${art(hero, on, p)}</span>`).join('')}</div><i></i><i></i></div>
      <b class="wr-name">${heroName} · ${lookName(on)}</b>
    </div><div class="wr-right">
      <div class="wr-heroes">${heroes}</div>
      <div class="wr-looks">${card(undefined)}${OUTFIT_LOOKS.map(card).join('')}</div>
      <p class="small">${L('ของแต่งตัวจากไข่ที่มีแล้ว:', 'Egg cosmetics you have:')} ${cos.length ? cos.map((x) => esc(L(x.th, x.en))).join(' · ') : L('ยังไม่มี', 'none yet')}</p>
    </div></div>`;
}
