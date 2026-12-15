// Moon Market screen (v5.1 build plan task 14; screen redesign 2026-12-10, docs/design/MARKET_UI.md; look:
// styles/market.css). Play money only. Three tabs: Buy (categories, search, rarity / seller / max-price filters, sort),
// Sell (sell now to the bot traders, never fails; or list for other players) and My listings. A tap opens the item's
// sheet: what it does, the price facts (best offer, reference, cheapest listings, recent trades) and the action, which
// always asks for a confirmation. The server decides prices and moves items (src/server/routes/market.ts).
// Market items (Moonstone, Kit, Seals, Tower equipment) work only in the Tower, never in the Arena. Equipment is traded
// between players only: no bot sells or buys it (owner 2026-12-03), so it is listed, never sold now.
import { api, type MarketGear, type MarketView } from '../../app/api';
import { matches } from '../../app/breakpoints';
import { baseFx, gearName, leftShort, SLOT_WORD, SPECIAL_COL, specialFx, TIER_COL } from '../tower/gearFacts';
import { SLOT_ICON } from '../tower/gearUI';
import type { CharmKind, GearSlot, GearSpecial, GearTier } from '../../../sim/towerGear';
import { L } from '../../../shared/i18n';
import { lineLabel } from '../../../sim/skills';
import type { Line } from '../../../sim/types';
import * as M from '../records/meta';
import { esc } from '../../ui/html';
import { resIcon } from '../town/farmUI';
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

// ---------------------------------------------------------------- view state (kept across re-renders)
type Tab = 'buy' | 'sell' | 'mine';
type Cat = 'all' | 'mat' | 'seal' | 'equip';
type Rarity = 'common' | 'rare' | 'unique';
type Sort = 'cheap' | 'dear' | 'new' | 'listed';
/** the open sheet: a product to buy, one of my items to sell, or nothing (the tab's list) */
type Open = { kind: 'buy'; key: string } | { kind: 'sell'; item: string; key: string } | null;
/** the confirmation waiting on the sheet / a listing row */
type Step = '' | 'buy' | 'sell' | 'list' | `cancel:${string}`;
const ui = {
  tab: 'buy' as Tab,
  cat: 'all' as Cat,
  q: '',
  rarity: 'any' as Rarity | 'any',
  from: 'any' as 'any' | 'player' | 'bot',
  /** the highest price, as typed (money units) */
  max: '',
  sort: 'cheap' as Sort,
  open: null as Open,
  step: '' as Step,
  /** the listing price being typed (money units) */
  price: '',
};
const filtersOn = () => ui.cat !== 'all' || !!ui.q.trim() || ui.rarity !== 'any' || ui.from !== 'any' || !!ui.max.trim() || ui.sort !== 'cheap';

// ---------------------------------------------------------------- money
/** chain mode: whole stardust; the server's prototype: cents of test money */
const inStardust = () => market?.unit === 'stardust';
/** plain text (toasts, labels) */
const money = (c: number) => (inStardust() ? `${c} ${L('ผงดาว', 'stardust')}` : `$${(c / 100).toFixed(2)}`);
/** the price with its currency icon (a coin for test money, the stardust icon on chain) */
const moneyHTML = (c: number, cls = '') =>
  `<span class="mk-money${cls ? ` ${cls}` : ''}">${inStardust() ? `${resIcon('stardust')}<b>${c}</b>` : `<i class="mk-coin" aria-hidden="true">$</i><b>${(c / 100).toFixed(2)}</b>`}</span>`;
const PRICE_MAX = 100_000;
/** what the player typed ("0.25" / "25") as cents (test money) or whole stardust; null when it is not a price */
function parseMoney(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const v = inStardust() ? (t.includes('.') ? Number.NaN : Number(t)) : Math.round(Number(t) * 100);
  return Number.isInteger(v) && v >= 1 && v <= PRICE_MAX ? v : null;
}
/** cents / stardust back to what the price box shows */
const toInput = (c: number) => (inStardust() ? String(c) : (c / 100).toFixed(2));
const netOf = (price: number) => price - Math.floor(price * (market?.fee ?? 0.1));

// ---------------------------------------------------------------- products
/** a Tower equipment product key `gear:slot:tier:special-or-charm` as a piece (step and climbs left come per listing) */
function gearOfKey(key: string): (Pick<MarketGear, 'slot' | 'tier' | 'charm'> & { sp?: GearSpecial }) | null {
  const [kind, slot, tier, x] = key.split(':');
  if (kind !== 'gear') return null;
  return { slot: slot as GearSlot, tier: Number(tier) as GearTier, ...(slot === 'charm' ? { charm: x as CharmKind } : { sp: x as GearSpecial }) };
}
/** "Moonstone", "Kit T2", "Burn Seal C8", "✨ Ice Bright" (HTML-escaped) */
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
const catOf = (key: string): Cat => (key === 'moonstone' ? 'mat' : key.startsWith('seal:') || key.startsWith('bright:') ? 'seal' : 'equip');
/** Common: Moonstone, Seal C7-8, T2 · Rare: Seal C9-10, T3 · Unique: Bright Seals (one of a kind) */
function rarityOf(key: string): Rarity {
  const [kind, , b] = key.split(':');
  if (kind === 'bright') return 'unique';
  if (kind === 'seal') return Number(b) >= 9 ? 'rare' : 'common';
  if (kind === 'kit3') return 'rare';
  if (kind === 'gear') return Number(b) >= 3 ? 'rare' : 'common';
  return 'common';
}
const RARITY_WORD: Record<Rarity, () => string> = { common: () => L('ธรรมดา', 'Common'), rare: () => L('หายาก', 'Rare'), unique: () => L('ไม่ซ้ำใคร', 'Unique') };
const rarityChip = (key: string) => `<span class="mk-rar mk-r-${rarityOf(key)}">${RARITY_WORD[rarityOf(key)]()}</span>`;
const gearOn = () => !!vault?.gear;
const CAT_WORD: Record<Cat, () => string> = {
  all: () => L('ทั้งหมด', 'All'),
  mat: () => L('วัตถุดิบ', 'Materials'),
  seal: () => L('ตรา', 'Seals'),
  equip: () => (gearOn() ? L('อุปกรณ์', 'Equipment') : 'Kit'),
};

interface What { uses?: number; timing?: 'early' | 'late'; mutated?: boolean; bright?: number; gear?: Partial<MarketGear> }
/** the item's icon (with its card on hover / hold), one line of what it does, and the colour of that line */
function bitsOf(key: string, o: What = {}): { icon: string; fx: string; col?: string } {
  const [kind, line, roll] = key.split(':');
  const ln = line as Line;
  const gk = gearOfKey(key);
  if (gk) {
    // equipment: its slot icon framed in the tier colour; the base effect, and the special's number when known
    const sp = o.gear?.special;
    return {
      icon: `<span class="it-big mgear" style="--t:${TIER_COL[gk.tier]}" aria-hidden="true">${SLOT_ICON[gk.slot]}</span>`,
      fx: [baseFx(gk), sp ? specialFx(sp, gk.tier) : ''].filter(Boolean).join(' · '),
      ...(sp ? { col: SPECIAL_COL[sp.id] } : {}),
    };
  }
  let ic = '';
  let ref = '';
  let fx = '';
  if (key === 'moonstone') [ic, ref, fx] = [resImg('moonstone'), 'res:moonstone', resFacts('moonstone').does[0]];
  else if (key === 'kit2' || kind === 'kit3') {
    const k = key === 'kit2' ? { tier: 2 as const } : { tier: 3 as const, line: ln };
    [ic, ref, fx] = [kitIcon(k.tier), kitRef({ ...k, uses: o.uses }), kitFx(k)];
  } else if (kind === 'seal' || kind === 'bright') {
    const s = { line: ln, grade: 'C' as const, roll: kind === 'bright' ? 10 : Number(roll), timing: o.timing ?? ('early' as const), mutated: o.mutated, uses: o.uses, bright: o.bright };
    [ic, ref, fx] = [sealIcon(ln), sealRef(s), `${sealWhen(ln)}: ${sealFx(s)}`];
  }
  return { icon: ref ? `<span class="it-big"${itemAttr(ref)} aria-label="${productName(key)}">${ic}</span>` : '<span class="it-big"></span>', fx };
}
/** icon + name + what it does (+ a small note), the list rows' left part */
function productCell(key: string, o: What = {}, note = ''): string {
  const b = bitsOf(key, o);
  return `${b.icon}<div class="it-txt"><b>${productName(key)} ${rarityChip(key)}</b><span${b.col ? ` style="color:${b.col}"` : ''}>${esc(b.fx)}</span>${note ? `<small>${note}</small>` : ''}</div>`;
}
/** lower-case words a search matches: the name, the category, the line, what it does */
function searchText(key: string, o: What = {}): string {
  const [, line] = key.split(':');
  const words = [productName(key).replace(/<[^>]*>/g, ''), CAT_WORD[catOf(key)](), RARITY_WORD[rarityOf(key)](), bitsOf(key, o).fx, key, line ? lineLabel(line as Line) : ''];
  return words.join(' ').toLowerCase();
}
/** the details a listing / bot offer carries, as one line ("3 uses · early · Crack 1") */
function whatLine(o: { uses?: number; timing?: 'early' | 'late'; mutated?: boolean; crack?: number; bright?: number; left?: number }): string {
  return [
    o.uses !== undefined ? L(`ใช้ได้ ${o.uses}`, `${o.uses} uses`) : '',
    o.timing ? (o.timing === 'early' ? L('ต้นตา', 'early') : L('ท้ายตา', 'late')) : '',
    o.mutated ? L('กลายพันธุ์', 'mutated') : '',
    o.crack ? `Crack ${o.crack}` : '',
    o.bright ? `#${o.bright}` : '',
    o.left !== undefined ? leftShort(o.left) : '',
  ].filter(Boolean).join(' · ');
}
const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
  if (m < 1) return L('เพิ่งตั้ง', 'just now');
  if (m < 60) return L(`${m} นาทีที่แล้ว`, `${m}m ago`);
  if (m < 60 * 24) return L(`${Math.round(m / 60)} ชม.ที่แล้ว`, `${Math.round(m / 60)}h ago`);
  return L(`${Math.round(m / 1440)} วันที่แล้ว`, `${Math.round(m / 1440)}d ago`);
};

// ---------------------------------------------------------------- screen
/** wider than an upright phone: the filters stay unfolded (a phone folds them under "Filters & sort") */
const wideScreen = () => typeof matchMedia !== 'function' || matches('w-above-lg');
const muted = (s: string) => `<p class="muted">${s}</p>`;
const empty = (icon: string, title: string, hint: string, btn = '') => `<div class="mk-empty"><div class="mk-empty-i" aria-hidden="true">${icon}</div><b>${title}</b><p>${hint}</p>${btn}</div>`;
const whereToGet = () =>
  gearOn()
    ? L('หินจันทร์จากหอเวท F20, อุปกรณ์ T2 ขึ้นไปที่ยังไม่เคยใส่หรือตีบวก และตรา C ค่า 7+ หรือที่ Crack แล้ว', 'Moonstone from Tower F20, equipment T2+ never worn or upgraded, and C Seals of roll 7+ or Cracked')
    : L('หินจันทร์จากหอเวท F20, Kit T2 ที่ไม่ได้ใส่ และตรา C ค่า 7+ หรือที่ Crack แล้ว', 'Moonstone from Tower F20, Kit T2 not worn, and C Seals of roll 7+ or Cracked');

export function marketHTML(): string {
  const m = market;
  if (!m) return muted(loading ? L('กำลังโหลด…', 'Loading…') : L('ต่อเซิร์ฟเวอร์ไม่ได้', 'Cannot reach the server'));
  // chain mode: the market's accounts are not made on this network yet
  if (!m.open && m.unit === 'stardust') return muted(L('ตลาดยังไม่เปิดบนเครือข่ายนี้', 'The market is not open on this network yet'));
  if (!m.open)
    return muted(
      gearOn()
        ? L('ตลาดเปิดเฉพาะในรอบทดสอบ: ผู้เล่นซื้อขายหินจันทร์ อุปกรณ์หอเวท และตราที่ขายได้กันเอง ด้วยเงินทดสอบ (ไม่ใช่เงินจริง)', 'The market opens in the playtest only: players trade Moonstone, Tower equipment and tradable Seals with test money (not real money)')
        : L('ตลาดเปิดเฉพาะในรอบทดสอบ: ผู้เล่นซื้อขายหินจันทร์ Kit และตราที่ขายได้กันเอง ด้วยเงินทดสอบ (ไม่ใช่เงินจริง)', 'The market opens in the playtest only: players trade Moonstone, Kit and tradable Seals with test money (not real money)'),
    );
  // reveal flag: the market opens with the first thing to trade (Moonstone from the Tower, a tradable Kit or Seal)
  // (other players' offers open it too: a new player can browse and buy what is listed)
  if (!m.mine.moonstone && !m.mine.seals.length && !m.mine.kit.length && !m.mine.gear?.length && !m.listings.length && m.balance === 1000 && !m.products.some((p) => p.offer?.from === 'player'))
    return muted(`🔒 ${L(`ตลาดเปิดเมื่อมีของให้ซื้อขาย: ${gearOn() ? 'หินจันทร์จากหอเวท F20, อุปกรณ์ T2 ขึ้นไปที่ยังไม่เคยใส่ หรือตรา C ค่า 7+' : 'หินจันทร์จากหอเวท F20, Kit T2 หรือตรา C ค่า 7+'}`, `The market opens when you have something to trade: ${gearOn() ? 'Moonstone from Tower F20, equipment T2+ never worn, or a C Seal of roll 7+' : 'Moonstone from Tower F20, a Kit T2 or a C Seal of roll 7+'}`)}`);
  const fee = Math.round(m.fee * 100);
  const head = `<div class="mk-head"><div class="mk-bal"><small>${inStardust() ? L('ผงดาวของคุณ', 'Your stardust') : L('เงินทดสอบ', 'Test money')}</small>${moneyHTML(m.balance, 'big')}</div>
    <p class="mk-rules">${inStardust() ? L('ซื้อขายกับผู้เล่นบนเชน', 'trade with players on chain') : L('ไม่ใช่เงินจริง', 'not real money')} · ${L(`ผู้ขายเสียค่าธรรมเนียม ${fee}%`, `the seller pays a ${fee}% fee`)} · ${L('ของจากตลาดใช้ได้ในหอเวทเท่านั้น ไม่เข้าสนามประลอง', 'market items work only in the Tower, never in the Arena')}</p></div>`;
  const sheet = ui.open ? sheetHTML(m) : '';
  if (sheet) return head + sheet;
  ui.open = null;
  const nSell = (m.mine.moonstone > 0 ? 1 : 0) + m.mine.seals.length + m.mine.kit.length + (m.mine.gear?.length ?? 0);
  // a phone shows the short word (styles/market.css)
  const tab = (id: Tab, key: string, label: string, n: string, short = '') =>
    `<button role="tab" class="mk-tab${ui.tab === id ? ' on' : ''}" aria-selected="${ui.tab === id}" data-a="mktTab" data-i="${id}" data-key="${key}">${short ? `<span class="mk-long">${label}</span><span class="mk-short">${short}</span>` : label}${n ? ` <small>${n}</small>` : ''}</button>`;
  const tabs = `<div class="mk-tabs" role="tablist" aria-label="${esc(L('ตลาด', 'Market'))}">${tab('buy', 'b', L('ซื้อ', 'Buy'), '')}${tab('sell', 's', L('ขาย', 'Sell'), nSell ? String(nSell) : '')}${tab(
    'mine',
    'l',
    L('ของที่ฉันตั้งขาย', 'My listings'),
    `${m.listings.length}/10`,
    L('ของฉัน', 'Mine'),
  )}</div>`;
  const body = ui.tab === 'sell' ? sellHTML(m) : ui.tab === 'mine' ? mineHTML(m) : buyHTML(m);
  return `${head}${tabs}<div class="mk-body" role="tabpanel">${body}</div>`;
}

/** the Buy tab: category chips, search + filters + sort, then every product someone sells me */
function buyHTML(m: MarketView): string {
  const forSale = m.products.filter((p) => p.offer);
  if (!forSale.length)
    return empty('🛒', L('ยังไม่มีของขาย', 'Nothing for sale yet'), L('ยังไม่มีใครตั้งขาย ลองขายของของคุณ หรือกลับมาดูใหม่ภายหลัง', 'Nobody is selling right now. Sell something of yours, or look again later.'), `<button class="small" data-a="mktTab" data-i="sell">${L('ไปที่ขาย', 'Go to Sell')}</button>`);
  const cats: Cat[] = ['all', 'mat', 'seal', 'equip'];
  const chips = cats
    .map((c) => {
      const n = c === 'all' ? forSale.length : forSale.filter((p) => catOf(p.key) === c).length;
      return n || c === 'all' ? `<button class="mk-chip${ui.cat === c ? ' on' : ''}" aria-pressed="${ui.cat === c}" data-a="mktCat" data-i="${c}">${CAT_WORD[c]()} <small>${n}</small></button>` : '';
    })
    .join('');
  const opt = (v: string, label: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
  const controls = `<div class="mk-chips" role="group" aria-label="${esc(L('หมวด', 'Category'))}">${chips}</div>
    <div class="mk-find">
      <input type="search" class="mk-q" data-mkt="q" value="${esc(ui.q)}" placeholder="${esc(L('ค้นหา: ชื่อ สาย หรือผล', 'Search: name, line or effect'))}" aria-label="${esc(L('ค้นหาสินค้า', 'Search items'))}" data-key-focus="/" data-key-cap="/" enterkeyhint="search" autocomplete="off">
    </div>
    <details class="mk-more"${wideScreen() || ui.rarity !== 'any' || ui.from !== 'any' || ui.max.trim() || ui.sort !== 'cheap' ? ' open' : ''}><summary>${L('ตัวกรองและการเรียง', 'Filters & sort')}</summary>
    <div class="mk-filters">
      <label><span>${L('ความหายาก', 'Rarity')}</span><select data-mkt="rarity">${opt('any', L('ทุกระดับ', 'Any'), ui.rarity)}${(['common', 'rare', 'unique'] as Rarity[]).map((r) => opt(r, RARITY_WORD[r](), ui.rarity)).join('')}</select></label>
      <label><span>${L('ราคาดีสุดจาก', 'Best offer from')}</span><select data-mkt="from">${opt('any', L('ทุกคน', 'Anyone'), ui.from)}${opt('player', L('ผู้เล่น', 'Players'), ui.from)}${opt('bot', L('บอท', 'Bots'), ui.from)}</select></label>
      <label><span>${L('ราคาไม่เกิน', 'Max price')}</span><input type="text" inputmode="decimal" class="mk-max" data-mkt="max" value="${esc(ui.max)}" placeholder="${inStardust() ? '50' : '1.00'}" aria-label="${esc(L('ราคาสูงสุด', 'Highest price'))}"></label>
      <label><span>${L('เรียง', 'Sort')}</span><select data-mkt="sort">${opt('cheap', L('ถูกสุดก่อน', 'Cheapest'), ui.sort)}${opt('dear', L('แพงสุดก่อน', 'Priciest'), ui.sort)}${opt('new', L('ตั้งขายล่าสุด', 'Newest'), ui.sort)}${opt('listed', L('ตั้งขายมากสุด', 'Most listed'), ui.sort)}</select></label>
      <button class="small ghost mk-reset" data-a="mktReset"${filtersOn() ? '' : ' hidden'}>${L('ล้างตัวกรอง', 'Reset')}</button>
    </div></details>`;
  const shown = forSale
    .filter((p) => (ui.cat === 'all' || catOf(p.key) === ui.cat) && (ui.rarity === 'any' || rarityOf(p.key) === ui.rarity) && (ui.from === 'any' || p.offer!.from === ui.from)) // "Buy" takes the best offer only, so the filter is on who that is
    .sort((a, b) => {
      const pa = a.offer!.price;
      const pb = b.offer!.price;
      if (ui.sort === 'dear') return pb - pa || a.key.localeCompare(b.key);
      if (ui.sort === 'new') return (b.t ?? 0) - (a.t ?? 0) || pa - pb;
      if (ui.sort === 'listed') return b.listed - a.listed || pa - pb;
      return pa - pb || a.key.localeCompare(b.key);
    });
  const rows = shown
    .map((p) => {
      const o = p.offer!;
      const what: What = { uses: o.uses, timing: o.timing, mutated: o.mutated, bright: o.bright, gear: o };
      const note = [
        p.listed ? L(`ตั้งขาย ${p.listed}`, `${p.listed} listed`) : '',
        p.ref !== undefined ? L(`ราคากลาง ${money(p.ref)}`, `ref ${money(p.ref)}`) : '',
        whatLine(o),
      ].filter(Boolean).join(' · ');
      const from = o.from === 'player' ? L('จากผู้เล่น', 'from a player') : L('จากบอท', 'from a bot');
      return `<button class="it-row mk-row" data-a="mktOpen" data-i="${esc(p.key)}" data-s="${esc(searchText(p.key, what))}" data-p="${o.price}">
        ${productCell(p.key, what, esc(note))}<span class="mk-price">${moneyHTML(o.price)}<small>${from}</small></span></button>`;
    })
    .join('');
  const noMatch = empty('🔍', L('ไม่มีของที่ตรงกับตัวกรอง', 'Nothing matches'), L('ลองคำค้นอื่น หรือล้างตัวกรอง', 'Try other words, or reset the filters.'), `<button class="small" data-a="mktReset">${L('ล้างตัวกรอง', 'Reset filters')}</button>`);
  // the search box and the max price filter the rows in place (liveFilter); the "nothing matches" note is shown then
  return `${controls}<div class="mk-list">${rows}</div><div class="mk-none"${shown.length ? ' hidden' : ''}>${noMatch}</div>`;
}

/** the Sell tab: what I can sell; a tap opens the sheet (sell now / list) */
function sellHTML(m: MarketView): string {
  const mine = m.mine;
  const bidOf = (key: string) => m.products.find((p) => p.key === key)?.bid;
  const row = (item: string, key: string, o: What = {}, note = '') => {
    const bid = bidOf(key);
    const right = bid !== undefined ? `${moneyHTML(netOf(bid))}<small>${L('ขายทันที', 'sell now')}</small>` : `<span class="mk-pl">${L('ตั้งขาย', 'List')}</span><small>${L('ให้ผู้เล่นเท่านั้น', 'players only')}</small>`;
    return `<button class="it-row mk-row" data-a="mktOpenSell" data-i="${esc(item)}" data-k="${esc(key)}">${productCell(key, o, note)}<span class="mk-price">${right}</span></button>`;
  };
  const rows = [
    mine.moonstone > 0 ? row('moonstone', 'moonstone', {}, L(`มี ${mine.moonstone}`, `have ${mine.moonstone}`)) : '',
    ...mine.seals.map((s) => row(s.id, s.key, { bright: s.bright, mutated: s.mutated }, s.bright ? `#${s.bright}` : '')),
    ...mine.kit.map((k) => row(k.id, k.key, { uses: k.uses }, L(`ใช้ได้อีก ${k.uses}`, `${k.uses} uses left`))),
    ...(mine.gear ?? []).map((g) => row(g.id, g.key, { gear: g }, leftShort(g.left))),
  ].join('');
  if (!rows) return empty('🎒', L('ยังไม่มีของที่ขายได้', 'Nothing to sell yet'), whereToGet());
  return `<p class="mk-hint">${L('แตะของเพื่อขายทันทีให้บอท หรือตั้งราคาขายให้ผู้เล่น', 'Tap an item to sell it now to a bot, or set your price for players')}</p><div class="mk-list">${rows}</div>`;
}

/** the My listings tab: price, age, whether it is the cheapest, Cancel (asks first) */
function mineHTML(m: MarketView): string {
  if (!m.listings.length)
    return empty('🏷️', L('ยังไม่ได้ตั้งขายอะไร', 'No listings yet'), L('ตั้งขายได้ถึง 10 ชิ้น ของจะอยู่ในตลาดจนมีคนซื้อหรือคุณยกเลิก', 'You can list up to 10 items. They stay until someone buys them or you cancel.'), `<button class="small" data-a="mktTab" data-i="sell">${L('ไปที่ขาย', 'Go to Sell')}</button>`);
  const rows = [...m.listings]
    .sort((a, b) => b.t - a.t)
    .map((l) => {
      const p = m.products.find((x) => x.key === l.key);
      const low = p?.asks?.[0];
      const rank = low === undefined || l.price <= low ? `<span class="mk-ok">${L('ถูกสุดในตลาด', 'cheapest')}</span>` : `<span class="mk-warn">${L(`มีถูกกว่า ${money(low)}`, `cheaper one at ${money(low)}`)}</span>`;
      const note = `${ago(l.t)} · ${rank} · ${L(`ได้ ${money(netOf(l.price))} เมื่อขายได้`, `you get ${money(netOf(l.price))}`)}`;
      const asking = ui.step === `cancel:${l.id}`;
      const act = asking
        ? `<span class="mk-ask">${L('เอาคืน?', 'Take it back?')}</span><button class="small primary" data-a="mktCancel" data-i="${esc(l.id)}" data-key="Enter" ${busy ? 'disabled' : ''}>${L('ยกเลิกขาย', 'Cancel listing')}</button><button class="small ghost" data-a="mktStep" data-i="">${L('ไม่', 'No')}</button>`
        : `<button class="small ghost" data-a="mktStep" data-i="cancel:${esc(l.id)}">${L('ยกเลิก', 'Cancel')}</button>`;
      return `<div class="it-row mk-lrow">${productCell(l.key, {}, note)}<div class="it-act">${moneyHTML(l.price)}${act}</div></div>`;
    })
    .join('');
  return `<div class="mk-list">${rows}</div>`;
}

/** the item's sheet: what it does, the price facts, and the action with its confirmation */
function sheetHTML(m: MarketView): string {
  const open = ui.open!;
  const p = m.products.find((x) => x.key === open.key);
  const back = `<button class="small ghost mk-back" data-a="mktBack" data-key="Escape">← ${L('กลับ', 'Back')}</button>`;
  const fact = (label: string, v: string) => `<div class="mk-fact"><small>${label}</small>${v}</div>`;
  const history = p?.recent?.length ? `<p class="mk-hist"><small>${L('ซื้อขายล่าสุด', 'Recent trades')}</small> ${p.recent.map((c) => esc(money(c))).join(' · ')}</p>` : '';
  const book = p?.asks?.length ? `<p class="mk-hist"><small>${L('ราคาตั้งขายที่ถูกสุด', 'Cheapest listings')}</small> ${p.asks.map((c) => esc(money(c))).join(' · ')}</p>` : '';
  if (open.kind === 'buy') {
    const o = p?.offer;
    if (!p || !o) return `${back}${empty('💨', L('ของชิ้นนี้ไม่มีขายแล้ว', 'This is not for sale any more'), L('มีคนซื้อไปก่อน หรือผู้ขายยกเลิก', 'Someone bought it first, or the seller cancelled.'))}`;
    const what: What = { uses: o.uses, timing: o.timing, mutated: o.mutated, bright: o.bright, gear: o };
    const b = bitsOf(p.key, what);
    const facts = [
      fact(L('ราคาที่ซื้อได้', 'Best offer'), moneyHTML(o.price)),
      p.ref !== undefined ? fact(L('ราคากลาง', 'Reference'), moneyHTML(p.ref)) : '',
      p.last !== undefined ? fact(L('ขายล่าสุด', 'Last trade'), moneyHTML(p.last)) : '',
      fact(L('ตั้งขาย', 'Listed'), `<b>${p.listed}</b>`),
    ].join('');
    const short = m.balance < o.price;
    const act =
      ui.step === 'buy'
        ? `<div class="mk-confirm" data-key-layer><p>${L(`ซื้อ <b>${productName(p.key)}</b> ราคา <b>${esc(money(o.price))}</b>?`, `Buy <b>${productName(p.key)}</b> for <b>${esc(money(o.price))}</b>?`)}<br><small>${L(`เงินคงเหลือหลังซื้อ ${money(m.balance - o.price)}`, `Balance after: ${money(m.balance - o.price)}`)}</small></p>
          <div class="mk-btns"><button class="primary" data-a="mktBuy" data-i="${esc(p.key)}" data-max="${o.price}" data-from="${o.from}" ${o.id ? `data-id="${esc(o.id)}"` : ''} data-key="Enter" ${busy ? 'disabled' : ''}>${L('ยืนยันซื้อ', 'Confirm buy')}</button><button class="ghost" data-a="mktStep" data-i="" data-key="Escape">${L('ไม่ซื้อ', 'Not now')}</button></div></div>`
        : `<div class="mk-btns"><button class="primary" data-a="mktStep" data-i="buy" data-key="Enter" ${short ? 'disabled' : ''}>${L('ซื้อ', 'Buy for')} ${esc(money(o.price))}</button></div>${short ? `<p class="mk-warn">${inStardust() ? L('ผงดาวไม่พอ', 'Not enough stardust') : L('เงินทดสอบไม่พอ', 'Not enough test money')}</p>` : ''}`;
    return `${back}<div class="mk-sheet">
      <div class="mk-sh-top">${b.icon}<div><h4>${productName(p.key)} ${rarityChip(p.key)}</h4><p${b.col ? ` style="color:${b.col}"` : ''}>${esc(b.fx)}</p>
        <small>${[o.from === 'player' ? L('ผู้เล่นขาย', 'sold by a player') : L('บอทขาย (มีของเสมอ)', 'sold by a bot (always in stock)'), whatLine(o)].filter(Boolean).join(' · ')}</small></div></div>
      <div class="mk-facts">${facts}</div>${book}${history}${act}</div>`;
  }
  // sell: my item → sell now to a bot, or list it
  const mine = m.mine;
  const s = mine.seals.find((x) => x.id === open.item);
  const k = mine.kit.find((x) => x.id === open.item);
  const g = mine.gear?.find((x) => x.id === open.item);
  const have = open.item === 'moonstone' ? mine.moonstone > 0 : !!(s || k || g);
  if (!have) return `${back}${empty('💨', L('ไม่มีของชิ้นนี้แล้ว', 'You do not have this any more'), L('ขายหรือตั้งขายไปแล้ว', 'It was sold or listed already.'))}`;
  const what: What = s ? { bright: s.bright, mutated: s.mutated } : k ? { uses: k.uses } : g ? { gear: g } : {};
  const b = bitsOf(open.key, what);
  const bid = p?.bid;
  const low = p?.asks?.[0];
  // suggested price: just under the cheapest listing, else the reference, else the bots' buy price
  const suggest = low !== undefined ? Math.max(1, low - 1) : (p?.ref ?? bid ?? (inStardust() ? 10 : 25));
  if (!ui.price) ui.price = toInput(suggest);
  const typed = parseMoney(ui.price);
  const facts = [
    bid !== undefined ? fact(L('บอทรับซื้อ (หลังหักค่าธรรมเนียม)', 'Bot pays (after fee)'), moneyHTML(netOf(bid))) : '',
    low !== undefined ? fact(L('ตั้งขายถูกสุด', 'Cheapest listing'), moneyHTML(low)) : '',
    p?.ref !== undefined ? fact(L('ราคากลาง', 'Reference'), moneyHTML(p.ref)) : '',
    fact(L('ตั้งขายอยู่', 'Listed'), `<b>${p?.listed ?? 0}</b>`),
  ].join('');
  const full = m.listings.length >= 10;
  let act: string;
  if (ui.step === 'sell' && bid !== undefined)
    act = `<div class="mk-confirm" data-key-layer><p>${L(`ขาย <b>${productName(open.key)}</b> ให้บอทตอนนี้ ได้ <b>${esc(money(netOf(bid)))}</b>?`, `Sell <b>${productName(open.key)}</b> to a bot now for <b>${esc(money(netOf(bid)))}</b>?`)}<br><small>${L(`ราคา ${money(bid)} หักค่าธรรมเนียม ${money(bid - netOf(bid))}`, `price ${money(bid)} minus the ${money(bid - netOf(bid))} fee`)}</small></p>
      <div class="mk-btns"><button class="primary" data-a="mktSell" data-i="${esc(open.item)}" data-key="Enter" ${busy ? 'disabled' : ''}>${L('ยืนยันขาย', 'Confirm sale')}</button><button class="ghost" data-a="mktStep" data-i="" data-key="Escape">${L('ไม่ขาย', 'Not now')}</button></div></div>`;
  else if (ui.step === 'list' && typed !== null)
    act = `<div class="mk-confirm" data-key-layer><p>${L(`ตั้งขาย <b>${productName(open.key)}</b> ราคา <b>${esc(money(typed))}</b>?`, `List <b>${productName(open.key)}</b> for <b>${esc(money(typed))}</b>?`)}<br><small>${L(`ได้ ${money(netOf(typed))} เมื่อมีคนซื้อ · ของจะออกจากคลังจนกว่าขายได้หรือยกเลิก`, `You get ${money(netOf(typed))} when it sells · it leaves your store until it sells or you cancel`)}</small></p>
      <div class="mk-btns"><button class="primary" data-a="mktList" data-i="${esc(open.item)}" data-key="Enter" ${busy ? 'disabled' : ''}>${L('ยืนยันตั้งขาย', 'Confirm listing')}</button><button class="ghost" data-a="mktStep" data-i="" data-key="Escape">${L('ยังก่อน', 'Not now')}</button></div></div>`;
  else
    act = `${bid !== undefined ? `<div class="mk-btns"><button class="primary" data-a="mktStep" data-i="sell">${L('ขายทันที', 'Sell now')} ${esc(money(netOf(bid)))}</button></div>` : `<p class="mk-hint">${L('บอทไม่รับซื้อของชิ้นนี้: ตั้งขายให้ผู้เล่น', 'No bot buys this: list it for players')}</p>`}
      <div class="mk-listbox"><label><span>${L('ตั้งราคาขายให้ผู้เล่น', 'Your price for players')}</span>
        <span class="mk-pin">${inStardust() ? resIcon('stardust') : '<i class="mk-coin" aria-hidden="true">$</i>'}<input type="text" inputmode="decimal" class="mk-lp" data-mkt="price" value="${esc(ui.price)}" aria-label="${esc(L('ราคาตั้งขาย', 'Listing price'))}"></span></label>
        <p class="mk-net" data-net>${netLine(typed)}</p>
        <div class="mk-btns"><button data-a="mktStep" data-i="list" data-key="Enter" ${typed === null || full ? 'disabled' : ''}>${L('ตั้งขาย…', 'List for sale…')}</button></div>
        ${full ? `<p class="mk-warn">${L('ตั้งขายครบ 10 ชิ้นแล้ว: ยกเลิกบางชิ้นก่อน', 'You have 10 listings: cancel one first')}</p>` : ''}</div>`;
  return `${back}<div class="mk-sheet">
    <div class="mk-sh-top">${b.icon}<div><h4>${productName(open.key)} ${rarityChip(open.key)}</h4><p${b.col ? ` style="color:${b.col}"` : ''}>${esc(b.fx)}</p><small>${esc(whatLine({ ...what, ...(g ? { left: g.left } : {}) }))}</small></div></div>
    <div class="mk-facts">${facts}</div>${book}${history}${act}</div>`;
}
/** "Fee 10%: $0.02 · You get $0.23" under the price box (or what is wrong with the price) */
function netLine(c: number | null): string {
  if (c === null) return `<span class="mk-warn">${inStardust() ? L('ใส่ราคาเป็นผงดาว จำนวนเต็ม 1-100000', 'Enter whole stardust, 1-100000') : L('ใส่ราคา เช่น 0.25 (ไม่เกิน $1000)', 'Enter a price like 0.25 (up to $1000)')}</span>`;
  const fee = Math.round((market?.fee ?? 0.1) * 100);
  return L(`ค่าธรรมเนียม ${fee}%: ${money(c - netOf(c))} · คุณได้ <b>${money(netOf(c))}</b>`, `Fee ${fee}%: ${money(c - netOf(c))} · you get <b>${money(netOf(c))}</b>`);
}

// ---------------------------------------------------------------- input (no re-render while typing)
/** the search box and the max price hide rows in place, so the text box keeps its focus */
function liveFilter(root: ParentNode) {
  const q = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const max = ui.max.trim() ? parseMoney(ui.max) : null;
  let n = 0;
  let total = 0;
  for (const r of root.querySelectorAll<HTMLElement>('.mk-list .mk-row[data-s]')) {
    total++;
    const s = r.dataset.s ?? '';
    const ok = q.every((w) => s.includes(w)) && (max === null || Number(r.dataset.p) <= max);
    r.hidden = !ok;
    if (ok) n++;
  }
  const none = root.querySelector<HTMLElement>('.mk-none');
  // no rows at all: the chips / selects hid them, and the render already showed the note
  if (none && total) none.hidden = n > 0;
  const reset = root.querySelector<HTMLElement>('.mk-reset');
  if (reset) reset.hidden = !filtersOn();
}
/** after a render: the text filters apply to the fresh rows */
export function marketAfterRender(root: ParentNode) {
  if (ui.tab === 'buy' && !ui.open) liveFilter(root);
  // a new tab or sheet starts at its top (the window otherwise keeps its scroll through a render)
  if (toTop) {
    toTop = false;
    const box = root.querySelector<HTMLElement>('.town-box[data-b="market"]');
    if (box) box.scrollTop = 0;
  }
}
let toTop = false;

/** an input / change in the market (data-mkt). True when the screen should render again. */
export function marketInput(el: HTMLInputElement | HTMLSelectElement, type: string): boolean {
  const f = el.dataset.mkt;
  const root = el.closest('.town-box') ?? document;
  if (f === 'q' || f === 'max') {
    ui[f] = el.value;
    liveFilter(root);
    // never a re-render: a blur (the change event) comes right before the tap on a row, which must still land
    return false;
  }
  if (f === 'price') {
    ui.price = el.value;
    const typed = parseMoney(ui.price);
    const net = root.querySelector<HTMLElement>('[data-net]');
    if (net) net.innerHTML = netLine(typed);
    const btn = root.querySelector<HTMLButtonElement>('.mk-listbox [data-a="mktStep"][data-i="list"]');
    if (btn) btn.disabled = typed === null || (market?.listings.length ?? 0) >= 10;
    return false;
  }
  if (type !== 'change') return false;
  if (f === 'rarity') ui.rarity = (['common', 'rare', 'unique'] as string[]).includes(el.value) ? (el.value as Rarity) : 'any';
  else if (f === 'from') ui.from = el.value === 'player' || el.value === 'bot' ? el.value : 'any';
  else if (f === 'sort') ui.sort = (['dear', 'new', 'listed'] as string[]).includes(el.value) ? (el.value as Sort) : 'cheap';
  else return false;
  return true;
}

/** a market button that only changes the view (tabs, chips, sheet, confirm steps). True when it was one. */
export function marketUi(a: string, el: HTMLElement): boolean {
  const i = el.dataset.i ?? '';
  if (a === 'mktTab' || a === 'mktOpen' || a === 'mktOpenSell' || (a === 'mktBack' && !ui.step)) toTop = true;
  switch (a) {
    case 'mktTab':
      ui.tab = i === 'sell' || i === 'mine' ? i : 'buy';
      ui.open = null;
      ui.step = '';
      return true;
    case 'mktCat':
      ui.cat = (['mat', 'seal', 'equip'] as string[]).includes(i) ? (i as Cat) : 'all';
      return true;
    case 'mktReset':
      Object.assign(ui, { cat: 'all', q: '', rarity: 'any', from: 'any', max: '', sort: 'cheap' });
      return true;
    case 'mktOpen':
      ui.open = { kind: 'buy', key: i };
      ui.step = '';
      return true;
    case 'mktOpenSell':
      ui.open = { kind: 'sell', item: i, key: el.dataset.k ?? '' };
      ui.step = '';
      ui.price = '';
      return true;
    case 'mktBack':
      if (ui.step) ui.step = '';
      else ui.open = null;
      return true;
    case 'mktStep':
      // the listing step only with a price that is one (the button is disabled otherwise, this is the guard)
      if (i === 'list' && parseMoney(ui.price) === null) return true;
      ui.step = (i === 'buy' || i === 'sell' || i === 'list' || i.startsWith('cancel:') ? i : '') as Step;
      return true;
  }
  return false;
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
  if (why.startsWith('price is')) return L(inStardust() ? 'ราคาต้องเป็นจำนวนเต็ม 1-100000 ผงดาว' : 'ราคาต้องอยู่ระหว่าง $0.01-$1000', why);
  if (why.startsWith('too many requests')) return L('ช้าลงหน่อย ลองใหม่อีกครู่', why);
  return L(ERR_TH[why] ?? why, why);
};

/** Run a market button that talks to the server (data-a="mktSell|mktBuy|mktList|mktCancel"). Returns a toast or ''. */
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
      const price = parseMoney(ui.price);
      if (price === null) return inStardust() ? L('ใส่ราคาเป็นผงดาว (จำนวนเต็ม)', 'Enter a price in stardust (a whole number)') : L('ใส่ราคา เช่น 0.25', 'Enter a price like 0.25');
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
    ui.step = '';
    if (r.sold) {
      ui.open = null;
      return L(`ขายแล้ว ได้ ${money(r.sold.price - r.sold.fee)}`, `Sold: you got ${money(r.sold.price - r.sold.fee)}`);
    }
    if (r.bought) {
      ui.open = null;
      return L(`ซื้อแล้ว ${money(r.bought.price)} · ของอยู่ในคลังแล้ว`, `Bought for ${money(r.bought.price)} · it is in your store`);
    }
    if (r.listed) {
      ui.open = null;
      ui.tab = 'mine';
      return L('ตั้งขายแล้ว', 'Listed');
    }
    if (r.cancelled) return L('ยกเลิกแล้ว ของกลับเข้าคลัง', 'Cancelled: the item is back');
    return '';
  } catch (e) {
    ui.step = '';
    return errText(e);
  } finally {
    busy = false;
  }
}
