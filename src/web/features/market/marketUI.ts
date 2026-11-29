// Moon Market screen (v5.1 build plan task 14, prototype): play money only. Sell now to the bot traders (never fails),
// list for other players, buy the cheapest offer. The server decides prices and moves items (src/server/routes/market.ts).
// Market items (Moonstone, Kit, Seals) work only in the Tower, never in the Arena.
import { api, type MarketView } from '../../app/api';
import { L } from '../../../shared/i18n';
import { lineLabel } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { setVault } from '../town/vaultUI';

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

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
/** "🌙 Moonstone", "Kit T2", "🔥 Burn C8", "✨ Ice Bright" */
export function productName(key: string): string {
  if (key === 'moonstone') return L('🌙 หินจันทร์', '🌙 Moonstone');
  if (key === 'kit2') return 'Kit T2';
  const [kind, line, roll] = key.split(':');
  if (kind === 'kit3') return `Kit T3 ${esc(lineLabel(line as Line))}`;
  if (kind === 'bright') return `✨ ${esc(lineLabel(line as Line))} Bright`;
  if (kind === 'seal') return `${esc(lineLabel(line as Line))} ${L('ตรา', 'Seal')} C${esc(roll ?? '')}`;
  return esc(key);
}

export function marketHTML(): string {
  const m = market;
  if (!m) return `<p class="muted">${loading ? L('กำลังโหลด…', 'Loading…') : L('ต่อเซิร์ฟเวอร์ไม่ได้', 'Cannot reach the server')}</p>`;
  if (!m.open)
    return `<p class="muted">${L(
      'ตลาดเปิดเฉพาะในรอบทดสอบ: ผู้เล่นซื้อขายหินจันทร์ Kit และตราที่ขายได้กันเอง ด้วยเงินทดสอบ (ไม่ใช่เงินจริง)',
      'The market opens in the playtest only: players trade Moonstone, Kit and tradable Seals with test money (not real money)',
    )}</p>`;
  // reveal flag: the market opens with the first thing to trade (Moonstone from the Tower, a tradable Kit or Seal)
  if (!m.mine.moonstone && !m.mine.seals.length && !m.mine.kit.length && !m.listings.length && m.balance === 1000)
    return `<p class="muted">🔒 ${L(
      'ตลาดเปิดเมื่อมีของให้ซื้อขาย: หินจันทร์จากหอเวท F20, Kit T2 หรือตรา C ค่า 7+',
      'The market opens when you have something to trade: Moonstone from Tower F20, a Kit T2 or a C Seal of roll 7+',
    )}</p>`;
  const fee = Math.round(m.fee * 100);
  const head = `<p>${L('เงินทดสอบ', 'Test money')} <b>${money(m.balance)}</b> <small class="muted">${L(
    `ไม่ใช่เงินจริง · ผู้ขายเสียค่าธรรมเนียม ${fee}% · ของจากตลาดใช้ได้ในหอเวทเท่านั้น ไม่เข้าสนามประลอง`,
    `not real money · the seller pays a ${fee}% fee · market items work only in the Tower, never in the Arena`,
  )}</small></p>`;
  const bidOf = (key: string) => m.products.find((p) => p.key === key)?.bid;
  const sellRow = (label: string, item: string, key: string, extra = '') => {
    const bid = bidOf(key);
    const net = bid !== undefined ? bid - Math.floor(bid * m.fee) : undefined;
    return `<div class="voffer mrow"><span>${label} ${extra}</span><span class="vbtns">
      ${net !== undefined ? `<button class="small primary" data-a="mktSell" data-i="${esc(item)}" ${busy ? 'disabled' : ''}>${L('ขายทันที', 'Sell now')} ${money(net)}</button>` : ''}
      <input class="mprice" type="number" min="1" step="1" placeholder="${L('ราคา (เซนต์)', 'price (cents)')}" aria-label="${esc(L('ราคาตั้งขาย (เซนต์)', 'listing price (cents)'))}">
      <button class="small" data-a="mktList" data-i="${esc(item)}" ${busy ? 'disabled' : ''}>${L('ตั้งขาย', 'List')}</button></span></div>`;
  };
  const mine = m.mine;
  const sell = [
    mine.moonstone > 0 ? sellRow(productName('moonstone'), 'moonstone', 'moonstone', `<small class="muted">× ${mine.moonstone}</small>`) : '',
    ...mine.seals.map((s) => sellRow(productName(s.key), s.id, s.key, s.bright ? `<small>#${s.bright}</small>` : '')),
    ...mine.kit.map((k) => sellRow(productName(k.key), k.id, k.key, `<small class="muted">${L(`ใช้ได้อีก ${k.uses}`, `${k.uses} uses`)}</small>`)),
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
      ].filter(Boolean).join(' · ');
      return `<tr><td>${productName(p.key)}${what ? `<br><small class="muted">${esc(what)}</small>` : ''}</td><td>${p.ref !== undefined ? money(p.ref) : '—'}</td><td>${p.listed}</td>
        <td><button class="small" data-a="mktBuy" data-i="${esc(p.key)}" data-max="${o.price}" data-from="${o.from}" ${o.id ? `data-id="${esc(o.id)}"` : ''} ${busy || m.balance < o.price ? 'disabled' : ''}>${L('ซื้อ', 'Buy')} ${money(o.price)} <small>(${from})</small></button></td></tr>`;
    })
    .join('');
  const listings = m.listings.length
    ? `<h4>${L('ของที่ฉันตั้งขาย', 'My listings')}</h4>${m.listings
        .map((l) => `<div class="voffer"><span>${productName(l.key)} · ${money(l.price)}</span><button class="small ghost" data-a="mktCancel" data-i="${esc(l.id)}">${L('ยกเลิก', 'Cancel')}</button></div>`)
        .join('')}`
    : '';
  return `${head}
    <div class="fvault"><h4>${L('ขาย', 'Sell')}</h4>${sell || `<p class="muted small">${L('ยังไม่มีของที่ขายได้: หินจันทร์จาก F20, Kit T2 ที่ไม่ได้ใส่ และตรา C ค่า 7+ หรือที่ Crack แล้ว', 'Nothing to sell yet: Moonstone from F20, Kit T2 not worn, and C Seals of roll 7+ or Cracked')}</p>`}</div>
    <div class="fvault"><h4>${L('ซื้อ', 'Buy')}</h4><table class="mtable"><thead><tr><th>${L('ของ', 'Item')}</th><th>${L('ราคากลาง', 'Reference')}</th><th>${L('ตั้งขาย', 'Listed')}</th><th></th></tr></thead><tbody>${buy}</tbody></table></div>
    ${listings}`;
}

const ERR_TH: Record<string, string> = {
  'the market is closed': 'ตลาดปิดอยู่', 'not enough balance': 'เงินทดสอบไม่พอ', 'nothing for sale': 'ไม่มีของขาย', 'no such listing': 'ไม่มีรายการนี้',
  'too many listings': 'ตั้งขายได้ไม่เกิน 10 รายการ', 'no tradable moonstone': 'ไม่มีหินจันทร์ที่ขายได้', 'no such item': 'ไม่มีของชิ้นนี้',
  'no bot buys this: list it for players': 'บอทไม่รับซื้อ: ตั้งขายให้ผู้เล่นแทน', 'stash full': 'ช่องเก็บตราเต็ม', 'kit full': 'ช่องเก็บ Kit เต็ม',
  'nothing stored yet: finish a run first': 'ยังไม่มีของ: เล่นให้จบสักรอบก่อน', 'the market is full, try later': 'ตลาดเต็ม ลองใหม่ภายหลัง',
  'the offer changed: look again': 'ราคาเปลี่ยนแล้ว ดูใหม่อีกครั้ง', 'bad key': 'ไม่มีสินค้านี้', 'bad item': 'ไม่มีของชิ้นนี้',
};
const errText = (e: unknown) => {
  const mm = /^\d+ (.*)$/s.exec(e instanceof Error ? e.message : String(e));
  let why = mm ? mm[1] : String(e);
  try { why = (JSON.parse(why) as { error?: string }).error ?? why; } catch { /* plain text */ }
  if (why.startsWith('not tradable')) return L('ขายไม่ได้ (ใส่อยู่ ผูกบัญชี หรือไม่ใช่ของพลัง)', why);
  if (why.startsWith('price is')) return L('ราคาต้องเป็นจำนวนเต็ม 1-100000 เซนต์', why);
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
      if (!Number.isInteger(price) || price < 1) return L('ใส่ราคาเป็นเซนต์ (จำนวนเต็ม)', 'Enter a price in cents (a whole number)');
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
