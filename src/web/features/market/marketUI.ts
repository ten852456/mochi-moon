// Moon Market screen (v5.1 build plan task 14, prototype): play money only. Sell now to the bot traders (never fails),
// list for other players, buy the cheapest offer. The server decides prices and moves items (src/server/routes/market.ts).
// Market items (Moonstone, Kit, Seals, Tower equipment) work only in the Tower, never in the Arena. Equipment is traded
// between players only: no bot sells or buys it (owner 2026-12-03), so it is listed, never sold now.
import { api, type MarketGear, type MarketView } from '../../app/api';
import { baseFx, gearName, leftShort, SLOT_WORD, SPECIAL_COL, specialFx, TIER_COL } from '../tower/gearFacts';
import { SLOT_ICON } from '../tower/gearUI';
import type { CharmKind, GearSlot, GearSpecial, GearTier } from '../../../sim/towerGear';
import { L } from '../../../shared/i18n';
import { lineLabel } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { itemAttr, kitIcon, kitRef, resImg, sealIcon, sealRef } from '../town/itemCards';
import { kitFx, resFacts, sealFx, sealWhen } from '../town/itemFacts';
import { setVault, vault } from '../town/vaultUI';

export let market: MarketView | null = null;
let loading: Promise<void> | null = null;
let busy = false;

export function loadMarket(onDone?: () => void): Promise<void> {
  if (loading) return loading.then(() => onDone?.());
  const pid = M.playerId();
  loading = api
    .market(pid)
    .then((m) => {
      if (pid === M.playerId()) market = m;
    })
    .catch(() => {
      /* the panel says it cannot reach the server */
    })
    .finally(() => {
      loading = null;
      onDone?.();
    });
  return loading;
}

/** chain mode: whole stardust; the server's prototype: cents of test money */
const inStardust = () => market?.unit === 'stardust';
const money = (c: number) => (inStardust() ? `${c} ${L('ผงดาว', 'stardust')}` : `$${(c / 100).toFixed(2)}`);
/** "Moonstone", "Kit T2", "🔥 Burn C8", "✨ Ice Bright" */
/** a Tower equipment product key `gear:slot:tier:special-or-charm` as a piece (step and climbs left come per listing) */
function gearOfKey(key: string): (Pick<MarketGear, 'slot' | 'tier' | 'charm'> & { sp?: GearSpecial }) | null {
  const [kind, slot, tier, x] = key.split(':');
  if (kind !== 'gear') return null;
  return { slot: slot as GearSlot, tier: Number(tier) as GearTier, ...(slot === 'charm' ? { charm: x as CharmKind } : { sp: x as GearSpecial }) };
}
export function productName(key: string): string {
  if (key === 'moonstone') return resFacts('moonstone').name;
  const g = gearOfKey(key);
  if (g) return `${esc(gearName(g))} ${esc(SLOT_WORD[g.slot]())} T${g.tier}`;
  if (key === 'kit2') return 'Kit T2';
  const [kind, line, roll] = key.split(':');
  if (kind === 'kit3') return `Kit T3 ${esc(lineLabel(line as Line))}`;
  if (kind === 'bright') return `✨ ${esc(lineLabel(line as Line))} Bright`;
  if (kind === 'seal') return `${esc(lineLabel(line as Line))} ${L('ตรา', 'Seal')} C${esc(roll ?? '')}`;
  return esc(key);
}

interface What { uses?: number; timing?: 'early' | 'late'; mutated?: boolean; bright?: number; gear?: Partial<MarketGear> }
/** icon (its card on hover / hold), name, one line of what it does */
function productCell(key: string, o: What = {}, note = ''): string {
  const [kind, line, roll] = key.split(':');
  const ln = line as Line;
  let ic = '';
  let ref = '';
  let fx = '';
  const gk = gearOfKey(key);
  if (gk) {
    // equipment: its slot icon framed in the tier colour; the base effect, and the special's number when the listing has one
    const sp = o.gear?.special;
    const fxs = [baseFx(gk), sp ? specialFx(sp, gk.tier) : ''].filter(Boolean).join(' · ');
    const col = sp ? SPECIAL_COL[sp.id] : '';
    return `<span class="it-big mgear" style="--t:${TIER_COL[gk.tier]}" aria-hidden="true">${SLOT_ICON[gk.slot]}</span><div class="it-txt"><b>${productName(key)}</b><span${col ? ` style="color:${col}"` : ''}>${esc(fxs)}</span>${note ? `<small>${note}</small>` : ''}</div>`;
  }
  if (key === 'moonstone') [ic, ref, fx] = [resImg('moonstone'), 'res:moonstone', resFacts('moonstone').does[0]];
  else if (key === 'kit2' || kind === 'kit3') {
    const k = key === 'kit2' ? { tier: 2 as const } : { tier: 3 as const, line: ln };
    [ic, ref, fx] = [kitIcon(k.tier), kitRef({ ...k, uses: o.uses }), kitFx(k)];
  } else if (kind === 'seal' || kind === 'bright') {
    const s = { line: ln, grade: 'C' as const, roll: kind === 'bright' ? 10 : Number(roll), timing: o.timing ?? ('early' as const), mutated: o.mutated, uses: o.uses, bright: o.bright };
    [ic, ref, fx] = [sealIcon(ln), sealRef(s), `${sealWhen(ln)}: ${sealFx(s)}`];
  }
  return `${ref ? `<span class="it-big"${itemAttr(ref)} aria-label="${productName(key)}">${ic}</span>` : ''}<div class="it-txt"><b>${productName(key)}</b><span>${esc(fx)}</span>${note ? `<small>${note}</small>` : ''}</div>`;
}

export function marketHTML(): string {
  const m = market;
  if (!m) return `<p class="muted">${loading ? L('กำลังโหลด…', 'Loading…') : L('ต่อเซิร์ฟเวอร์ไม่ได้', 'Cannot reach the server')}</p>`;
  // with Tower equipment on, equipment takes Kit's place in the words (Kit is not traded then)
  const gearOn = !!vault?.gear;
  // chain mode: the market's accounts are not made on this network yet
  if (!m.open && m.unit === 'stardust') return `<p class="muted">${L('ตลาดยังไม่เปิดบนเครือข่ายนี้', 'The market is not open on this network yet')}</p>`;
  if (!m.open)
    return `<p class="muted">${
      gearOn
        ? L(
            'ตลาดเปิดเฉพาะในรอบทดสอบ: ผู้เล่นซื้อขายหินจันทร์ อุปกรณ์หอเวท และตราที่ขายได้กันเอง ด้วยเงินทดสอบ (ไม่ใช่เงินจริง)',
            'The market opens in the playtest only: players trade Moonstone, Tower equipment and tradable Seals with test money (not real money)',
          )
        : L(
            'ตลาดเปิดเฉพาะในรอบทดสอบ: ผู้เล่นซื้อขายหินจันทร์ Kit และตราที่ขายได้กันเอง ด้วยเงินทดสอบ (ไม่ใช่เงินจริง)',
            'The market opens in the playtest only: players trade Moonstone, Kit and tradable Seals with test money (not real money)',
          )
    }</p>`;
  // reveal flag: the market opens with the first thing to trade (Moonstone from the Tower, a tradable Kit or Seal)
  // (other players' offers open it too: a new player can browse and buy what is listed)
  if (!m.mine.moonstone && !m.mine.seals.length && !m.mine.kit.length && !m.mine.gear?.length && !m.listings.length && m.balance === 1000 && !m.products.some((p) => p.offer?.from === 'player'))
    return `<p class="muted">🔒 ${
      gearOn
        ? L(
            'ตลาดเปิดเมื่อมีของให้ซื้อขาย: หินจันทร์จากหอเวท F20, อุปกรณ์ T2 ขึ้นไปที่ยังไม่เคยใส่ หรือตรา C ค่า 7+',
            'The market opens when you have something to trade: Moonstone from Tower F20, equipment T2+ never worn, or a C Seal of roll 7+',
          )
        : L(
            'ตลาดเปิดเมื่อมีของให้ซื้อขาย: หินจันทร์จากหอเวท F20, Kit T2 หรือตรา C ค่า 7+',
            'The market opens when you have something to trade: Moonstone from Tower F20, a Kit T2 or a C Seal of roll 7+',
          )
    }</p>`;
  const fee = Math.round(m.fee * 100);
  const head = m.unit === 'stardust'
    ? `<p>${L('ผงดาวของคุณ', 'Your stardust')} <b>${money(m.balance)}</b> <small class="muted">${L(
        `ซื้อขายกับผู้เล่นบนเชน · ผู้ขายเสียค่าธรรมเนียม ${fee}% (เผาทิ้ง) · ของจากตลาดใช้ได้ในหอเวทเท่านั้น ไม่เข้าสนามประลอง`,
        `trade with players on chain · the seller pays a ${fee}% fee (burned) · market items work only in the Tower, never in the Arena`,
      )}</small></p>`
    : `<p>${L('เงินทดสอบ', 'Test money')} <b>${money(m.balance)}</b> <small class="muted">${L(
        `ไม่ใช่เงินจริง · ผู้ขายเสียค่าธรรมเนียม ${fee}% · ของจากตลาดใช้ได้ในหอเวทเท่านั้น ไม่เข้าสนามประลอง`,
        `not real money · the seller pays a ${fee}% fee · market items work only in the Tower, never in the Arena`,
      )}</small></p>`;
  const bidOf = (key: string) => m.products.find((p) => p.key === key)?.bid;
  const sellRow = (item: string, key: string, o: What = {}, note = '') => {
    const bid = bidOf(key);
    const net = bid !== undefined ? bid - Math.floor(bid * m.fee) : undefined;
    return `<div class="it-row mrow">${productCell(key, o, note)}<div class="it-act">
      ${net !== undefined ? `<button class="small primary" data-a="mktSell" data-i="${esc(item)}" ${busy ? 'disabled' : ''}>${L('ขายทันที', 'Sell now')} ${money(net)}</button>` : ''}
      <span class="mlist"><input class="mprice" type="number" min="1" step="1" placeholder="${inStardust() ? L('ราคา (ผงดาว)', 'price (stardust)') : L('ราคา (เซนต์)', 'price (cents)')}" aria-label="${esc(inStardust() ? L('ราคาตั้งขาย (ผงดาว)', 'listing price (stardust)') : L('ราคาตั้งขาย (เซนต์)', 'listing price (cents)'))}">
      <button class="small" data-a="mktList" data-i="${esc(item)}" ${busy ? 'disabled' : ''}>${L('ตั้งขาย', 'List')}</button></span></div></div>`;
  };
  const mine = m.mine;
  const sell = [
    mine.moonstone > 0 ? sellRow('moonstone', 'moonstone', {}, L(`มี ${mine.moonstone}`, `have ${mine.moonstone}`)) : '',
    ...mine.seals.map((s) => sellRow(s.id, s.key, { bright: s.bright }, s.bright ? `#${s.bright}` : '')),
    ...mine.kit.map((k) => sellRow(k.id, k.key, { uses: k.uses }, L(`ใช้ได้อีก ${k.uses}`, `${k.uses} uses left`))),
    // equipment: players only (no bot buys it), so a listing, never "Sell now"
    ...(mine.gear ?? []).map((g) => sellRow(g.id, g.key, { gear: g }, `${leftShort(g.left)} · ${L('ขายให้ผู้เล่นเท่านั้น', 'players only')}`)),
  ].join('');
  const buy = m.products
    .map((p) => {
      const o = p.offer;
      if (!o) return '';
      const from = o.from === 'player' ? L('ผู้เล่น', 'a player') : L('บอท', 'bot');
      // what exactly you get, before you pay
      const what = [
        o.uses !== undefined ? L(`ใช้ได้ ${o.uses}`, `${o.uses} uses`) : '',
        o.timing ? (o.timing === 'early' ? L('ต้นตา', 'early') : L('ท้ายตา', 'late')) : '',
        o.mutated ? L('กลายพันธุ์', 'mutated') : '',
        o.crack ? `Crack ${o.crack}` : '',
        o.bright ? `#${o.bright}` : '',
        o.left !== undefined ? leftShort(o.left) : '',
      ].filter(Boolean).join(' · ');
      const price = [what, p.ref !== undefined ? L(`ราคากลาง ${money(p.ref)}`, `reference ${money(p.ref)}`) : '', p.listed ? L(`ตั้งขาย ${p.listed}`, `${p.listed} listed`) : ''].filter(Boolean).join(' · ');
      return `<div class="it-row">${productCell(p.key, { uses: o.uses, timing: o.timing, mutated: o.mutated, bright: o.bright, gear: o }, esc(price))}
        <div class="it-act"><button class="small" data-a="mktBuy" data-i="${esc(p.key)}" data-max="${o.price}" data-from="${o.from}" ${o.id ? `data-id="${esc(o.id)}"` : ''} ${busy || m.balance < o.price ? 'disabled' : ''}>${L('ซื้อ', 'Buy')} ${money(o.price)} <small>(${from})</small></button></div></div>`;
    })
    .join('');
  const listings = m.listings.length
    ? `<h4>${L('ของที่ฉันตั้งขาย', 'My listings')}</h4>${m.listings
        .map((l) => `<div class="voffer"><span>${productName(l.key)} · ${money(l.price)}</span><button class="small ghost" data-a="mktCancel" data-i="${esc(l.id)}">${L('ยกเลิก', 'Cancel')}</button></div>`)
        .join('')}`
    : '';
  return `${head}
    <div class="fvault"><h4>${L('ขาย', 'Sell')}</h4>${sell || `<p class="muted small">${gearOn ? L('ยังไม่มีของที่ขายได้: หินจันทร์จาก F20, อุปกรณ์ T2 ขึ้นไปที่ยังไม่เคยใส่หรือตีบวก และตรา C ค่า 7+ หรือที่ Crack แล้ว', 'Nothing to sell yet: Moonstone from F20, equipment T2+ never worn or upgraded, and C Seals of roll 7+ or Cracked') : L('ยังไม่มีของที่ขายได้: หินจันทร์จาก F20, Kit T2 ที่ไม่ได้ใส่ และตรา C ค่า 7+ หรือที่ Crack แล้ว', 'Nothing to sell yet: Moonstone from F20, Kit T2 not worn, and C Seals of roll 7+ or Cracked')}</p>`}</div>
    <div class="fvault"><h4>${L('ซื้อ', 'Buy')}</h4>${buy}</div>
    ${listings}`;
}

const ERR_TH: Record<string, string> = {
  'the market is closed': 'ตลาดปิดอยู่', 'not enough balance': 'เงินทดสอบไม่พอ', 'nothing for sale': 'ไม่มีของขาย', 'no such listing': 'ไม่มีรายการนี้',
  'too many listings': 'ตั้งขายได้ไม่เกิน 10 รายการ', 'no tradable moonstone': 'ไม่มีหินจันทร์ที่ขายได้', 'no such item': 'ไม่มีของชิ้นนี้',
  'no bot buys this: list it for players': 'บอทไม่รับซื้อ: ตั้งขายให้ผู้เล่นแทน', 'stash full': 'ช่องเก็บตราเต็ม', 'kit full': 'ช่องเก็บ Kit เต็ม',
  'nothing stored yet: finish a run first': 'ยังไม่มีของ: เล่นให้จบสักรอบก่อน', 'the market is full, try later': 'ตลาดเต็ม ลองใหม่ภายหลัง',
  'the offer changed: look again': 'ราคาเปลี่ยนแล้ว ดูใหม่อีกครั้ง', 'not enough': 'ผงดาวไม่พอ', 'bad key': 'ไม่มีสินค้านี้', 'bad item': 'ไม่มีของชิ้นนี้',
  'bag full': 'กระเป๋าอุปกรณ์เต็ม', 'no equipment yet': 'ยังไม่มีอุปกรณ์',
};
const errText = (e: unknown) => {
  const mm = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = mm ? mm[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  if (why.startsWith('not tradable')) return L('ขายไม่ได้ (ใส่อยู่ ผูกบัญชี T1 รอเลือกค่าพิเศษ หรือไม่ใช่ของพลัง)', why);
  if (why.startsWith('price is')) return L(inStardust() ? 'ราคาต้องเป็นจำนวนเต็ม 1-100000 ผงดาว' : 'ราคาต้องเป็นจำนวนเต็ม 1-100000 เซนต์', why);
  if (why.startsWith('too many requests')) return L('ช้าลงหน่อย ลองใหม่อีกครู่', why);
  return L(ERR_TH[why] ?? why, why);
};

/** Run a market button (data-a="mkt…"). Returns a toast or ''. */
export async function marketAction(a: string, el: HTMLElement): Promise<string> {
  if (busy) return '';
  const i = el.dataset.i ?? '';
  const pid = M.playerId();
  let body: Parameters<typeof api.marketOp>[1];
  switch (a) {
    case 'mktSell': body = { op: 'sellNow', item: i }; break;
    case 'mktBuy': body = { op: 'buyNow', key: i, max: Number(el.dataset.max) || 0, from: el.dataset.from === 'player' ? 'player' : 'bot', ...(el.dataset.id ? { id: el.dataset.id } : {}) }; break;
    case 'mktCancel': body = { op: 'cancel', id: i }; break;
    case 'mktList': {
      const input = el.closest('.mrow')?.querySelector<HTMLInputElement>('.mprice');
      const price = Number(input?.value);
      if (!Number.isInteger(price) || price < 1)
        return inStardust() ? L('ใส่ราคาเป็นผงดาว (จำนวนเต็ม)', 'Enter a price in stardust (a whole number)') : L('ใส่ราคาเป็นเซนต์ (จำนวนเต็ม)', 'Enter a price in cents (a whole number)');
      body = { op: 'list', item: i, price };
      break;
    }
    default: return '';
  }
  busy = true;
  try {
    const r = await api.marketOp(pid, body);
    if (pid !== M.playerId()) return '';
    market = r.market;
    setVault(r.vault);
    if (r.sold) return L(`ขายแล้ว ${money(r.sold.price - r.sold.fee)}`, `Sold for ${money(r.sold.price - r.sold.fee)}`);
    if (r.bought) return L(`ซื้อแล้ว ${money(r.bought.price)}`, `Bought for ${money(r.bought.price)}`);
    if (r.listed) return L('ตั้งขายแล้ว', 'Listed');
    if (r.cancelled) return L('ยกเลิกแล้ว ของกลับเข้าคลัง', 'Cancelled: the item is back');
    return '';
  } catch (e) {
    return errText(e);
  } finally {
    busy = false;
  }
}
