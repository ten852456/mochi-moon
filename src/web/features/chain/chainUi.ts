/**
 * On-chain mode (opt-in with ?chain=1): a wallet button in the screen's top bar (network, wallet, SOL, connection
 * state; Connect when logged out) and a profile window with what the chain holds for this player.
 * Self-contained DOM + CSS: the game's screens are not touched (the button moves itself into their bars).
 */
import * as C from './chain';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { L } from '../../../shared/i18n';

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
let badge: HTMLElement;
let connectSince = 0;
// re-render once a second while connecting so the "stuck? reset" hint appears
setInterval(() => { const s = C.chainStatus().state; if (badge && (s === 'connecting' || s === 'approve' || (s === 'error' && errorAt && Date.now() - errorAt < ERROR_NOTE_MS + 1500))) renderBadge(); }, 1000);
/** set by the UI: log in (connect the wallet) and log out (forget this browser's session) */
let handlers: { login: () => void; logout: () => Promise<void>; take: () => void } = { login: () => {}, logout: async () => {}, take: () => {} };
export const setChainHandlers = (h: typeof handlers) => { handlers = h; };
let modal: HTMLElement | null = null;
let solCache: number | null = null;

// ---------- the wallet button, in the screen's own top bar ----------
// The town's bar when the town shows (beside its gear), else the site header (beside the 🔗 button); where neither
// shows (the shop and the fight on a phone or a short window), a small round button beside the screen's gear.
// Narrow screens (phones) show the wallet icon and its status dot only. Setup steps and errors drop down under it.
const WALLET_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><path d="M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5z"/><circle cx="16" cy="13.5" r="1.3"/></svg>';
const FONT = 'system-ui,-apple-system,"Segoe UI","Noto Sans Thai",sans-serif';
const CSS = `
#chain-badge{display:inline-flex;align-items:center;gap:8px;flex:none;position:relative;height:36px;padding:0 12px 0 10px;border-radius:999px;
  background:rgba(255,226,160,.1);color:#ffe9c2;border:1px solid var(--moon-line,rgba(255,217,138,.45));font:600 13px/1 ${FONT};
  cursor:pointer;user-select:none;white-space:nowrap;box-sizing:border-box}
#chain-badge:hover{background:rgba(255,226,160,.2);border-color:var(--moon,#ffe2a0)}
#chain-badge:focus-visible{outline:2px solid var(--moon,#ffe2a0);outline-offset:2px}
#chain-badge .cw-ico{position:relative;width:18px;height:18px;flex:none;display:block}
#chain-badge .cw-ico svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#chain-badge .dot{position:absolute;right:-4px;bottom:-3px;width:9px;height:9px;border-radius:50%;background:#8d86a3;box-shadow:0 0 0 2px #1e1646}
#chain-badge .dot.ready{background:#4ade80}#chain-badge .dot.error{background:#f87171}
#chain-badge .dot.sending,#chain-badge .dot.connecting,#chain-badge .dot.approve{background:#facc15;animation:cw-pulse 1s ease-in-out infinite}
@keyframes cw-pulse{50%{opacity:.35}}
#chain-badge .cw-full{display:inline-flex;align-items:center;gap:8px}
#chain-badge .cw-net{font-size:11px;font-weight:700;padding:3px 7px;border-radius:999px;background:rgba(212,200,247,.16);color:#d4c8f7}
#chain-badge .cw-sol{color:#ffe3a3}#chain-badge .cw-state{color:#d4c8f7;font-weight:500}
#chain-badge.cta{background:linear-gradient(180deg,#e0d6ff,#ab9ff2);color:#1c1530;border-color:transparent;font-weight:700}
#chain-badge.cta:hover{filter:brightness(1.06)}
#chain-badge .cw-note{position:absolute;top:calc(100% + 8px);right:0;z-index:70;width:max-content;max-width:min(320px,calc(100vw - 20px));
  white-space:normal;text-align:left;padding:8px 12px;border-radius:12px;background:#1f1829;color:#f4ecff;font:500 12px/1.4 ${FONT};
  border:1px solid rgba(255,255,255,.14);box-shadow:0 6px 24px rgba(0,0,0,.45);pointer-events:none}
#chain-badge .cw-note.err{border-color:#f87171}
/* the town's bar: the gear's size */
.tn-top>#chain-badge{height:38px;margin-left:auto}.tn-strip~#chain-badge{margin-left:0}
@media (max-aspect-ratio:1/1){.tn-top>#chain-badge{grid-row:1;grid-column:2;justify-self:end;margin-right:8px}}
/* phones and short windows, and the floating button: icon and dot only (a call to act keeps its short word) */
@media (max-aspect-ratio:1/1),(max-height:520px){
  #chain-badge .cw-full{display:none}#chain-badge{width:38px;height:38px;padding:0;justify-content:center}
  #chain-badge.cta{width:auto;padding:0 12px}.tn-top>#chain-badge{height:34px;width:34px}.tn-top>#chain-badge.cta{width:auto}}
/* the shop's own row (header folded away): its buttons' size */
.stats-right>#chain-badge{width:36px;height:36px;padding:0;justify-content:center;background:rgba(255,226,160,.1)}.stats-right>#chain-badge .cw-full{display:none}.stats-right>#chain-badge.cta{width:auto;padding:0 10px}
/* folded into the gear's menu (upright phones in the shop and the result): hidden until the gear opens the header;
   the gear carries the status dot */
body.cw-docked #chain-badge{display:none}
body.cw-docked #panel .stats-right>.hdr-gear{position:relative}
body.cw-docked #panel .hdr-gear::after{content:"";position:absolute;top:2px;right:2px;width:9px;height:9px;border-radius:50%;
  background:#4ade80;box-shadow:0 0 0 2px #1e1646;pointer-events:none}
body.cw-docked[data-cw="connecting"] #panel .hdr-gear::after,body.cw-docked[data-cw="approve"] #panel .hdr-gear::after,
body.cw-docked[data-cw="sending"] #panel .hdr-gear::after{background:#facc15;animation:cw-pulse 1s ease-in-out infinite}
body.cw-docked[data-cw="error"] #panel .hdr-gear::after{background:#f87171}
body.cw-docked[data-cw="cta"] #panel .hdr-gear::after{background:#ab9ff2}
#chain-badge.float{position:fixed;top:10px;right:58px;z-index:20;width:40px;height:40px;padding:0;justify-content:center;background:rgba(21,14,39,.75)}
#chain-badge.float .cw-full{display:none}#chain-badge.float.cta{width:auto;padding:0 12px;background:linear-gradient(180deg,#e0d6ff,#ab9ff2)}
#chain-modal{position:fixed;inset:0;z-index:10000;background:rgba(10,6,16,.6);display:flex;align-items:flex-start;justify-content:center;padding:56px 16px 16px;overflow:auto}
#chain-modal .card{width:min(520px,100%);background:#1f1829;color:#f4ecff;border-radius:16px;padding:16px 18px;border:1px solid rgba(255,255,255,.12);
  font:14px/1.45 ${FONT};box-shadow:0 10px 40px rgba(0,0,0,.5)}
#chain-modal h3{margin:0 0 4px;font-size:17px}#chain-modal .sub{opacity:.7;font-size:12px;margin-bottom:12px}
#chain-modal .sec{border-top:1px solid rgba(255,255,255,.1);padding:10px 0}
#chain-modal .row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:3px 0;flex-wrap:wrap}
#chain-modal .k{opacity:.7}#chain-modal .v{font-weight:600;text-align:right}
#chain-modal code{font-size:12px;background:rgba(255,255,255,.08);padding:1px 6px;border-radius:6px}
#chain-modal a{color:#f0a6ff}#chain-modal button{font:inherit;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;
  border-radius:10px;padding:6px 12px;cursor:pointer}#chain-modal button.warn{border-color:#f87171;color:#fecaca}
#chain-modal .actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:6px}
#chain-modal .note{font-size:12px;opacity:.7}
`;

/** an error stays under the button this long after it happens (it stays in the button's tooltip) */
const ERROR_NOTE_MS = 10_000;
let errorAt = 0;
let lastError = '';

function renderBadge() {
  const st = C.chainStatus();
  const info = C.chainInfo();
  const net = info ? (info.mode === 'tee' ? 'Devnet' : 'Local') : 'Solana';
  const ico = (dot: string) => `<span class="cw-ico">${WALLET_ICON}<i class="dot ${dot}"></i></span>`;
  const set = (html: string, title: string, cta = false) => {
    // the gear's status dot while the button is folded into its menu (CSS body.cw-docked)
    document.body.dataset.cw = cta ? 'cta' : st.state;
    badge.innerHTML = html;
    badge.title = title;
    badge.setAttribute('aria-label', title);
    badge.classList.toggle('cta', cta);
  };
  if (st.state === 'othertab') {
    return set(`${ico('')}<span>${L('เล่นที่นี่', 'Play here')}</span>`, L('กระเป๋านี้เล่นอยู่ในอีกแท็บ กดเพื่อย้ายมาเล่นที่แท็บนี้ (แท็บเดิมจะหยุด)', 'This wallet is playing in another tab. Click to move the game here (the other tab stops).'), true);
  }
  if (st.state === 'loggedout') {
    return set(`${ico('')}<span>${L('เชื่อมต่อ', 'Connect')}</span>`, L(`เชื่อมต่อ Phantom เพื่อเล่นบน chain (${net})`, `Connect Phantom to play on chain (${net})`), true);
  }
  const busy = st.state === 'connecting' || st.state === 'approve';
  if (busy) { if (!connectSince) connectSince = Date.now(); } else connectSince = 0;
  if (st.state === 'error' && st.msg !== lastError) { lastError = st.msg ?? ''; errorAt = Date.now(); }
  if (st.state !== 'error') lastError = '';
  if (connectSince && Date.now() - connectSince > 25_000) {
    return set(`${ico(st.state)}<span>${L('ค้าง? รีเซ็ต', 'Stuck? Reset')}</span>`, L('ค้างอยู่ กดเพื่อล้างข้อมูล chain ของเบราว์เซอร์นี้แล้วเริ่มใหม่ (บัญชีบน chain ยังอยู่)', 'Stuck. Click to forget this browser\'s chain data and start over (your account on chain is kept).'), true);
  }
  const state = { connecting: L('กำลังเชื่อมต่อ…', 'Connecting…'), approve: L('รออนุมัติ…', 'Approve…'), error: L('ผิดพลาด', 'Error') }[st.state as 'connecting'] ?? '';
  const wallet = info ? `${info.phantom ? 'Phantom' : 'burner'} ${short(info.owner)}` : '';
  const sol = solCache !== null ? `${solCache.toFixed(3)} SOL` : '';
  const full = `<span class="cw-full"><span class="cw-net">${net}</span>${state ? `<span class="cw-state">${state}</span>` : `${info ? `<span>${esc(short(info.owner))}</span>` : ''}${sol ? `<span class="cw-sol">${sol}</span>` : ''}`}</span>`;
  const msg = st.msg ?? '';
  const note = msg && (busy || (st.state === 'error' && Date.now() - errorAt < ERROR_NOTE_MS))
    ? `<span class="cw-note${st.state === 'error' ? ' err' : ''}" role="status">${esc(msg.length > 160 ? `${msg.slice(0, 160)}…` : msg)}</span>` : '';
  const lf = C.chainLastFight();
  const fight = lf ? ` · ${L('วัน', 'day')} ${lf.day} ${lf.won ? L('ชนะ', 'won') : lf.draw ? L('เสมอ', 'draw') : L('แพ้', 'lost')}` : '';
  set(`${ico(st.state)}${full}${note}`, msg || `${net} · ${wallet}${sol ? ` · ${sol}` : ''}${fight} · ${L('ดูโปรไฟล์บน chain', 'your on-chain profile')}`);
}

/** keep the button in the bar the screen shows (screens redraw their bars, and the bars hide by screen size) */
const UPRIGHT = matchMedia('(max-aspect-ratio: 1/1)');
function placeBadge() {
  const shown = (el: Element | null): el is HTMLElement => !!el && el.getClientRects().length > 0;
  const town = document.querySelector('#panel .tn-top');
  const header = document.querySelector('header');
  // the shop's own top row, when the header is folded away (phones, short windows): beside its gear
  // (an upright phone's row is full: there the button folds into the gear's menu with the header, and the gear
  // shows the status dot)
  const shop = UPRIGHT.matches ? null : document.querySelector('#panel .stats-right');
  const [host, before] = shown(town)
    ? [town, town.querySelector('.tn-gear')]
    : shown(header)
      ? [header, header.querySelector('.chain-open')]
      : shown(shop)
        ? [shop, shop.querySelector('.hdr-gear')]
        : [null, null];
  const docked = !host && shown(document.querySelector('#panel .hdr-gear'));
  badge.classList.toggle('float', !host && !docked);
  document.body.classList.toggle('cw-docked', docked);
  const parent = host ?? document.body;
  if (badge.parentElement !== parent || (before && badge.nextElementSibling !== before)) parent.insertBefore(badge, before && before.parentElement === parent ? before : null);
}

async function refreshSol() {
  const p = await C.chainProfile().catch(() => null);
  if (p) solCache = p.ownerSol;
  renderBadge();
}

async function openModal() {
  modal?.remove();
  modal = document.createElement('div');
  modal.id = 'chain-modal';
  modal.innerHTML = `<div class="card"><h3>${L('โปรไฟล์บน blockchain', 'On-chain profile')}</h3><div class="sub">${L('กำลังอ่านจาก chain…', 'reading the chain…')}</div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  document.body.appendChild(modal);
  const p = await C.chainProfile().catch((e) => { console.error('[chain] profile', e); return null; });
  if (!modal) return;
  if (!p) {
    modal.querySelector('.card')!.innerHTML = `<h3>${L('โปรไฟล์บน blockchain', 'On-chain profile')}</h3><div class="sub">${L('ยังไม่ได้เชื่อมต่อ chain', 'Not connected to the chain yet')}</div><div class="actions"><button data-x="close">${L('ปิด', 'Close')}</button></div>`;
    modal.querySelector('[data-x="close"]')!.addEventListener('click', closeModal);
    return;
  }
  solCache = p.ownerSol;
  renderBadge();
  const lf = C.chainLastFight();
  const left = p.sessionExpiresAt ? Math.max(0, p.sessionExpiresAt - Date.now()) : 0;
  const leftTxt = p.sessionExpiresAt ? (left > 86400e3 ? `${Math.floor(left / 86400e3)} ${L('วัน', 'd')} ${Math.floor((left % 86400e3) / 3600e3)} ${L('ชม.', 'h')}` : `${Math.floor(left / 3600e3)} ${L('ชม.', 'h')} ${Math.floor((left % 3600e3) / 60e3)} ${L('นาที', 'min')}`) : '–';
  const link = (addr: string) => `<a href="${C.explorerUrl(addr)}" target="_blank" rel="noopener">${short(addr)}</a> <button data-copy="${addr}" title="copy">⧉</button>`;
  const run = p.run;
  modal.querySelector('.card')!.innerHTML = `
    <h3>${L('โปรไฟล์บน blockchain', 'On-chain profile')}</h3>
    <div class="sub">${esc(p.network)} · ${L('ซีซัน', 'season')} ${p.season}</div>
    <div class="sec">
      <div class="row"><span class="k">${L('Wallet (เจ้าของ)', 'Wallet (owner)')}</span><span class="v">${p.phantom ? 'Phantom ' : ''}${link(p.owner)}</span></div>
      <div class="row"><span class="k">SOL</span><span class="v">${p.ownerSol.toFixed(4)} SOL</span></div>
      <div class="row"><span class="k">${L('บัญชีซีซันของคุณ', 'Your season account')}</span><span class="v">${link(p.player)}</span></div>
      <div class="row"><span class="k">Program</span><span class="v">${link(p.program)}</span></div>
    </div>
    <div class="sec">
      <div class="row"><span class="k">${L('สถานะ', 'Status')}</span><span class="v">${esc(p.status)}</span></div>
      <div class="row"><span class="k">${L('เริ่ม run ไปแล้ว', 'Runs started')}</span><span class="v">${p.runsStarted}</span></div>
      <div class="row"><span class="k">${L('คะแนนดีที่สุด (ชนะ×100+เลือด)', 'Personal best (wins×100+HP)')}</span><span class="v">${p.bestScore}</span></div>
      ${run ? `<div class="row"><span class="k">${L('Run ปัจจุบัน (บน chain)', 'Current run (on chain)')}</span><span class="v">${esc(HEROES_BY_ID[run.hero]?.name ?? run.hero)} · ${L('วัน', 'day')} ${run.day} · ${L('ชนะ', 'W')} ${run.wins} ${L('แพ้', 'L')} ${run.losses} · ❤ ${run.hp} · 🪙 ${run.gold}</span></div>` : ''}
      <div class="note">${L('อันดับของซีซันเป็นความลับใน TEE จนจบซีซัน แล้วคุณ claim รางวัลได้บน Solana', 'The season ranking stays private in the TEE until the season ends; then you claim your reward on Solana')}</div>
    </div>
    <div class="sec">
      <div class="row"><span class="k">${L('Session key (เบราว์เซอร์นี้)', 'Session key (this browser)')}</span><span class="v"><code>${short(p.session)}</code> · ${p.sessionSol.toFixed(4)} SOL</span></div>
      <div class="row"><span class="k">${L('หมดอายุใน', 'Expires in')}</span><span class="v">${p.phantom ? leftTxt : L('— (burner)', '— (burner)')}</span></div>
      <div class="note">${L('Session key เล่นแทนคุณได้อย่างเดียว ย้ายเงินไม่ได้ · ทุกการกระทำส่งไป TEE โดยไม่ต้องกด wallet', 'The session key can only play — it cannot move funds · every action goes to the TEE without a wallet popup')}</div>
    </div>
    ${lf ? `<div class="sec">
      <div class="row"><span class="k">${L('ไฟต์ล่าสุด (บน chain)', 'Last fight (on chain)')}</span><span class="v">${L('วัน', 'day')} ${lf.day} · ${lf.won ? L('ชนะ', 'won') : lf.draw ? L('เสมอ', 'draw') : L('แพ้', 'lost')} · ${lf.ghost ? L('ghost ของผู้เล่น', 'player ghost') : 'bot'}</span></div>
      <div class="row"><span class="k">Seed</span><span class="v"><code>${lf.seed}</code></span></div>
      <div class="row"><span class="k">Tx</span><span class="v"><code>${short(lf.sig)}</code> <button data-copy="${lf.sig}" title="copy">⧉</button></span></div>
      <div class="note">${p.mode === 'tee' ? L('ธุรกรรมบน TEE เป็นส่วนตัว ไม่แสดงใน explorer สาธารณะ', 'TEE transactions are private and do not appear on public explorers') : ''}</div>
    </div>` : ''}
    <div class="actions">
      ${p.phantom ? `<button class="warn" data-x="revoke">${L('ยกเลิก session key', 'Revoke session key')}</button>` : ''}
      <button class="warn" data-x="logout">${L('ออกจากระบบ', 'Log out')}</button>
      <button data-x="refresh">${L('รีเฟรช', 'Refresh')}</button>
      <button data-x="close">${L('ปิด', 'Close')}</button>
    </div>`;
  const card = modal.querySelector('.card')!;
  card.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => b.addEventListener('click', () => { void navigator.clipboard?.writeText(b.dataset.copy!); b.textContent = '✓'; }));
  card.querySelector('[data-x="close"]')!.addEventListener('click', closeModal);
  card.querySelector('[data-x="refresh"]')!.addEventListener('click', () => void openModal());
  card.querySelector('[data-x="logout"]')!.addEventListener('click', async () => {
    closeModal();
    await handlers.logout();
  });
  card.querySelector('[data-x="revoke"]')?.addEventListener('click', async () => {
    try {
      C.setChainStatus('approve', L('อนุมัติการยกเลิกใน wallet', 'approve the revoke in your wallet'));
      await C.chainRevoke();
      C.setChainStatus('ready', L('ยกเลิกแล้ว: โหลดหน้าใหม่เพื่ออนุมัติ session ใหม่', 'revoked: reload to approve a new session'));
      void openModal();
    } catch (e) {
      C.setChainStatus('error', (e as Error).message);
    }
  });
}
function closeModal() {
  modal?.remove();
  modal = null;
}
/** the on-chain profile window (wallet, season account, session key, revoke, log out); chain mode only */
export const openChainProfile = () => openModal();

/** Mount the badge (call once in chain mode). */
export function mountChainUi() {
  if (!C.chainOn() || document.getElementById('chain-badge')) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  badge = document.createElement('div');
  badge.id = 'chain-badge';
  badge.setAttribute('role', 'button');
  badge.tabIndex = 0;
  badge.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); badge.click(); } });
  badge.addEventListener('click', () => {
    const s = C.chainStatus().state;
    if (s === 'othertab') handlers.take();
    else if (s === 'loggedout' || s === 'error') handlers.login();
    else if ((s === 'connecting' || s === 'approve') && connectSince && Date.now() - connectSince > 25_000) {
      // stuck: forget this browser's chain data and start over (the account on chain is kept)
      C.chainResetBrowser();
      location.reload();
    } else if (s !== 'connecting' && s !== 'approve') void openModal();
  });
  renderBadge();
  placeBadge();
  // a bar redrawn (the town's, or a screen change) or hidden (body classes, window size): put the button back
  new MutationObserver((ms) => {
    const bar = (n: Node) => n instanceof Element && (n.matches('.tn-top, header, .stats-right') || !!n.querySelector('.tn-top, .stats-right'));
    if (!badge.isConnected || ms.some((m) => [...m.addedNodes].some(bar))) placeBadge();
  }).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(placeBadge).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-view'] });
  addEventListener('resize', placeBadge);
  C.onChain(() => {
    renderBadge();
    if (C.chainStatus().state === 'ready') void refreshSol();
  });
}
