/**
 * On-chain mode (opt-in: /play?chain=1; the server game is the default): a wallet button in the screen's top bar (network, wallet, SOL, connection
 * state; Connect when logged out) and a profile window with what the chain holds for this player.
 * Self-contained DOM + CSS: the game's screens are not touched (the button moves itself into their bars).
 */
import * as C from './chain';
import { phantomInstalled, type WalletKind } from './ownerWallet';
import { openChainSettings } from './chainSettings';
import { netHealth, netOffline, netTick, onNetHealth, type NetHealth } from './netHealth';
import { HEROES_BY_ID } from '../../../sim/heroes';
import { L } from '../../../shared/i18n';
import { mq } from '../../app/breakpoints';

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const fmtSol = (n: number) => (n / 1e9).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
let badge: HTMLElement;
let connectSince = 0;
// re-render once a second while connecting so the "stuck? reset" hint appears
setInterval(() => { const s = C.chainStatus().state; if (badge && (s === 'connecting' || s === 'approve' || (s === 'error' && errorAt && Date.now() - errorAt < ERROR_NOTE_MS + 1500))) renderBadge(); }, 1000);
/** set by the UI: log in (connect the wallet) and log out (forget this browser's session) */
/** `login(kind)`: connect with that wallet (none: the one this browser used last) */
let handlers: { login: (kind?: WalletKind) => void; logout: () => Promise<void>; take: () => void } = { login: () => {}, logout: async () => {}, take: () => {} };
/** A board score (lib.rs run_score: wins × 10,000 + (100 − losses) × 100 + (100 − end day)) back as "8W · 7L · day 15". */
export function bestRunText(score: number): string {
  if (!score) return L('ยังไม่มี', 'none yet');
  const wins = Math.floor(score / 10_000);
  const losses = 100 - Math.floor((score % 10_000) / 100);
  const day = 100 - (score % 100);
  return L(`ชนะ ${wins} · แพ้ ${losses} · วัน ${day}`, `${wins}W · ${losses}L · day ${day}`);
}

export const setChainHandlers = (h: typeof handlers) => { handlers = h; };
let modal: HTMLElement | null = null;
let solCache: number | null = null;

// ---------- the season banner: shown while the season is paused or over, or after a new one began ----------
let seasonEl: HTMLElement | null = null;
function mountSeason() {
  seasonEl = document.createElement('div');
  seasonEl.id = 'chain-season';
  seasonEl.setAttribute('role', 'status');
  document.body.appendChild(seasonEl);
  C.onChainSeason(renderSeason);
  renderSeason();
}
function renderSeason() {
  if (!seasonEl) return;
  const v = C.chainSeason();
  let html = '';
  if (v?.bound && v.current && v.current !== v.bound) {
    // the connection keeps its season (an action in flight finishes there); reconnecting moves to the new one, and
    // archives a run of the old season that already ended
    html = `<span>${esc(L(`ซีซัน ${v.current} เริ่มแล้ว (หน้านี้ยังเป็นซีซัน ${v.bound})`, `Season ${v.current} has started (this page is still on season ${v.bound}).`))}</span><button type="button" data-act="reload">${esc(L('ไปซีซันใหม่', 'Go to the new season'))}</button>`;
  } else if (v && v.phase !== 'active') {
    html = `<span>${esc(C.seasonProblem(v))}</span>`;
  }
  seasonEl.innerHTML = html;
  seasonEl.classList.toggle('on', !!html);
  seasonEl.querySelector('[data-act="reload"]')?.addEventListener('click', () => location.reload());
}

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
/* the network under a connected game (netHealth.ts): slow or on a fallback RPC, or not answering */
#chain-badge .dot.ready.net-slow{background:#facc15}#chain-badge .dot.ready.net-down{background:#f87171}
/* offline: a strip at the top while the browser has no network */
#chain-offline{position:fixed;top:0;left:50%;z-index:9002;transform:translate(-50%,-110%);transition:transform .2s ease;max-width:calc(100vw - 24px);
  padding:7px 14px;border-radius:0 0 14px 14px;font:500 13px/1.3 Kanit,${FONT};color:#fef3c7;text-align:center;
  background:rgba(92,52,8,.95);border:1px solid rgba(250,204,21,.55);border-top:0;box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:none}
#chain-offline.on{transform:translate(-50%,0)}
@media (prefers-reduced-motion:reduce){#chain-offline{transition:none}}
#chain-badge .dot.sending,#chain-badge .dot.connecting,#chain-badge .dot.approve{background:#facc15;animation:cw-pulse 1s ease-in-out infinite}
@keyframes cw-pulse{50%{opacity:.35}}
#chain-badge .cw-full{display:inline-flex;align-items:center;gap:8px}
#chain-badge .cw-net{font-size:max(var(--fs-min,0px),11px);font-weight:700;padding:3px 7px;border-radius:999px;background:rgba(212,200,247,.16);color:#d4c8f7}
#chain-badge .cw-sol{color:#ffe3a3}#chain-badge .cw-state{color:#d4c8f7;font-weight:500}
#chain-badge.cta{background:linear-gradient(180deg,#e0d6ff,#ab9ff2);color:#1c1530;border-color:transparent;font-weight:700}
#chain-badge.cta:hover{filter:brightness(1.06)}
#chain-badge .cw-note{position:absolute;top:calc(100% + 8px);right:0;z-index:70;width:max-content;max-width:min(320px,calc(100vw - 20px));
  white-space:normal;text-align:left;padding:8px 12px;border-radius:12px;background:#1f1829;color:#f4ecff;font:500 12px/1.4 ${FONT};
  border:1px solid rgba(255,255,255,.14);box-shadow:0 6px 24px rgba(0,0,0,.45);pointer-events:none}
#chain-badge .cw-note.err{border-color:#f87171}
/* the town's bar: the gear's size */
.tn-top>#chain-badge{height:38px;margin-left:auto}.tn-strip~#chain-badge{margin-left:0}
@media ${mq('upright')}{.tn-top>#chain-badge{grid-row:1;grid-column:2;justify-self:end;margin-right:8px}}
/* phones and short windows, and the floating button: icon and dot only (a call to act keeps its short word) */
@media ${mq('upright')},${mq('h-sm')}{
  #chain-badge .cw-full{display:none}#chain-badge{width:38px;height:38px;padding:0;justify-content:center}
  #chain-badge.cta{width:auto;padding:0 12px}.tn-top>#chain-badge{height:34px;width:34px}.tn-top>#chain-badge.cta{width:auto}}
/* the shop's own row (header folded away): its buttons' size */
.stats-right>#chain-badge{width:36px;height:36px;padding:0;justify-content:center;background:rgba(255,226,160,.1)}.stats-right>#chain-badge .cw-full{display:none}.stats-right>#chain-badge.cta{width:auto;padding:0 10px}
/* folded into the gear's menu (upright phones in the shop and the result): hidden until the gear opens the header;
   the gear carries the status dot */
body.cw-docked #chain-badge,#chain-badge.off{display:none}
/* the season: paused, over, or a new one began (chain.ts reads the Config again while playing) */
#chain-season{position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:65;display:none;align-items:center;gap:10px;
  width:max-content;max-width:min(560px,calc(100vw - 20px));padding:8px 12px;border-radius:12px;background:#2a2140;color:#ffe9c2;
  border:1px solid rgba(250,204,21,.45);box-shadow:0 6px 24px rgba(0,0,0,.45);font:500 13px/1.4 ${FONT}}
#chain-season.on{display:flex}
#chain-season button{flex:none;font:700 12px/1 ${FONT};padding:7px 12px;border-radius:999px;border:0;cursor:pointer;background:#ab9ff2;color:#1c1530}
body.cw-docked #panel .stats-right>.hdr-gear{position:relative}
body.cw-docked #panel .hdr-gear::after{content:"";position:absolute;top:2px;right:2px;width:9px;height:9px;border-radius:50%;
  background:#4ade80;box-shadow:0 0 0 2px #1e1646;pointer-events:none}
body.cw-docked[data-cw="connecting"] #panel .hdr-gear::after,body.cw-docked[data-cw="approve"] #panel .hdr-gear::after,
body.cw-docked[data-cw="sending"] #panel .hdr-gear::after{background:#facc15;animation:cw-pulse 1s ease-in-out infinite}
body.cw-docked[data-cw="error"] #panel .hdr-gear::after{background:#f87171}
body.cw-docked[data-cw="cta"] #panel .hdr-gear::after{background:#ab9ff2}
#chain-badge.float{position:fixed;top:10px;right:58px;z-index:20;width:40px;height:40px;padding:0;justify-content:center;background:rgba(21,14,39,.75)}
#chain-badge.float .cw-full{display:none}#chain-badge.float.cta{width:auto;padding:0 12px;background:linear-gradient(180deg,#e0d6ff,#ab9ff2)}
#chain-gate{position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;padding:16px;
  background:radial-gradient(ellipse at 50% 30%,rgba(40,26,90,.72),rgba(8,5,20,.9));backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);animation:cm-in .2s ease}
#chain-gate[hidden]{display:none}
#chain-gate .cg-card{width:min(420px,100%);text-align:center;color:var(--cream,#fff3e2);border-radius:24px;padding:26px 22px 20px;
  background:radial-gradient(120% 50% at 50% -8%,rgba(255,217,138,.16),transparent 62%),linear-gradient(180deg,rgba(46,34,104,.97),rgba(24,16,58,.98));
  border:1px solid var(--moon-line,rgba(255,217,138,.45));box-shadow:0 18px 50px rgba(6,3,24,.6),inset 0 1px 0 rgba(255,255,255,.08);font:400 14px/1.5 Kanit,${FONT}}
#chain-gate .cg-moon{font-size:44px;line-height:1;filter:drop-shadow(0 4px 14px rgba(255,217,138,.45))}
#chain-gate h2{margin:8px 0 4px;font:500 24px/1.25 Mitr,Kanit,${FONT};color:var(--moon,#ffe2a0)}
#chain-gate p{margin:0 0 14px;color:#cfc4ef}
#chain-gate .cg-go{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-width:220px;padding:12px 20px;border-radius:999px;border:0;cursor:pointer;
  font:500 16px/1 Mitr,Kanit,${FONT};color:#1a1030;background:linear-gradient(180deg,#ffe7ae,#f5c45e);box-shadow:0 6px 18px rgba(245,196,94,.35)}
#chain-gate .cg-go:disabled{opacity:.7;cursor:progress}
#chain-gate .cg-go svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8}
#chain-gate .cg-spin{width:16px;height:16px;border-radius:50%;border:2px solid rgba(26,16,48,.3);border-top-color:#1a1030;animation:cg-r .8s linear infinite}
@keyframes cg-r{to{transform:rotate(360deg)}}
#chain-gate .cg-msg{min-height:20px;margin:12px 0 0;font-size:12px;color:#b9addf;word-break:break-word}
#chain-gate .cg-msg.err{color:#fca5a5}
#chain-gate .cg-small{margin-top:10px;font-size:12px}
#chain-gate .cg-sol{display:flex;align-items:center;justify-content:center;gap:8px;margin:0 0 12px}
#chain-gate .cg-sol code{padding:4px 8px;border-radius:6px;background:rgba(255,255,255,.08);font-size:13px}
#chain-gate .cg-alt{display:block;margin:10px 0;font-size:13px;color:#c4b5fd}
#chain-gate .cg-wallets{display:flex;flex-direction:column;gap:10px;align-items:center}
#chain-gate .cg-wallets .cg-go{width:min(300px,100%);flex-wrap:wrap;text-decoration:none;min-height:52px}
#chain-gate .cg-go small{flex-basis:100%;font:400 12px/1.2 Kanit,${FONT};opacity:.75}
#chain-gate .cg-wallets .cg-go:disabled{cursor:not-allowed;opacity:.55}
#chain-gate [data-g="login"].ghost{margin-top:4px}
#chain-gate .cg-small a,#chain-gate .cg-small button{color:#ab9ff2;background:none;border:0;padding:0;font:inherit;text-decoration:underline;cursor:pointer}
#chain-gate .cg-net{display:inline-block;margin-top:14px;padding:3px 10px;border-radius:999px;background:rgba(171,159,242,.14);color:#ab9ff2;font-size:max(var(--fs-min,0px),11px);letter-spacing:.04em}
#chain-modal{position:fixed;inset:0;z-index:10000;background:radial-gradient(ellipse at 50% 20%,rgba(40,26,90,.55),rgba(8,5,20,.72));
  display:flex;align-items:flex-start;justify-content:center;padding:64px 16px 16px;overflow:auto;animation:cm-in .18s ease}
@keyframes cm-in{from{opacity:0}}
#chain-modal .card{position:relative;width:min(540px,100%);color:var(--cream,#fff3e2);border-radius:22px;padding:18px 20px 16px;
  background:radial-gradient(120% 50% at 50% -8%,rgba(255,217,138,.14),transparent 62%),linear-gradient(180deg,rgba(46,34,104,.96),rgba(24,16,58,.97));
  border:1px solid var(--moon-line,rgba(255,217,138,.45));box-shadow:0 18px 50px rgba(6,3,24,.6),inset 0 1px 0 rgba(255,255,255,.08);
  font:400 14px/1.45 Kanit,${FONT};animation:cm-up .22s ease}
@keyframes cm-up{from{transform:translateY(10px);opacity:0}}
#chain-modal h3{margin:0 0 2px;font:500 19px/1.3 Mitr,Kanit,${FONT};color:var(--moon,#ffe2a0);text-shadow:0 2px 10px rgba(0,0,0,.45);display:flex;align-items:center;gap:8px}
#chain-modal .sub{color:#b9addf;font-size:12px;margin-bottom:12px}
#chain-modal .cm-x{position:absolute;top:12px;right:12px;width:32px;height:32px;padding:0;border-radius:50%;font-size:16px;line-height:1}
#chain-modal .cm-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:4px 0 10px}
#chain-modal .cm-tile{background:rgba(20,14,50,.5);border:1px solid rgba(185,168,255,.25);border-radius:14px;padding:8px 10px;text-align:center}
#chain-modal .cm-tile b{display:block;font:500 20px/1.2 Mitr,Kanit,${FONT};color:var(--moon,#ffe2a0)}
#chain-modal .cm-tile small{color:#b9addf;font-size:max(var(--fs-min,0px),11px)}
#chain-modal .sec{background:rgba(20,14,50,.42);border:1px solid rgba(185,168,255,.18);border-radius:14px;padding:8px 12px;margin:8px 0}
#chain-modal .row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:3px 0;flex-wrap:wrap}
#chain-modal .k{color:#b9addf}#chain-modal .v{font-weight:500;text-align:right}
#chain-modal code{font-size:12px;background:rgba(255,255,255,.08);padding:1px 6px;border-radius:6px;color:#e3dbff}
#chain-modal a{color:var(--moon,#ffe2a0)}
#chain-modal button{font:500 13px/1 Kanit,${FONT};border:1px solid rgba(185,168,255,.45);background:rgba(62,50,134,.82);color:var(--cream,#fff3e2);
  border-radius:12px;padding:8px 14px;cursor:pointer}
#chain-modal button:hover{border-color:var(--moon,#ffe2a0)}
#chain-modal button[data-copy]{padding:3px 7px;font-size:max(var(--fs-min,0px),11px);border-radius:8px;background:rgba(20,14,50,.5)}
#chain-modal button.warn{background:rgba(120,30,60,.5);border-color:rgba(248,113,113,.6);color:#fecaca}
#chain-modal button.primary{background:linear-gradient(180deg,#fff0c2,#ffcf6b);color:#3a2400;border:none;box-shadow:0 0 18px rgba(255,217,138,.3)}
#chain-modal .actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px}
#chain-modal .note{font-size:12px;color:#a99fc6;margin-top:2px}
#chain-modal .cn-field{display:flex;align-items:center;gap:0;margin:12px 0 6px;border-radius:14px;border:1px solid var(--moon-line,rgba(255,217,138,.45));
  background:rgba(20,14,50,.6);overflow:hidden}
#chain-modal .cn-field input{flex:1;min-width:0;border:0;background:transparent;color:var(--cream,#fff3e2);font:500 18px/1 Mitr,Kanit,${FONT};padding:12px 14px;outline:none}
#chain-modal .cn-field span{padding:0 14px;font:500 18px/1 Mitr,Kanit,${FONT};color:#ab9ff2;white-space:nowrap}
#chain-modal .cn-err{min-height:18px;font-size:12px;color:#fca5a5}
/* the receipt after an action lands, and the moonlight sweep when a VRF roll came back */
#chain-receipt{position:fixed;left:50%;bottom:9vh;z-index:9001;transform:translate(-50%,8px);opacity:0;pointer-events:none;
  display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;font:500 13px/1.2 Kanit,${FONT};color:#f4ecff;white-space:nowrap;
  background:rgba(31,24,48,.92);border:1px solid rgba(134,239,172,.5);box-shadow:0 8px 26px rgba(0,0,0,.4);transition:opacity .2s ease,transform .2s ease}
#chain-receipt.on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#chain-receipt.top{bottom:auto;top:84px}
#chain-receipt b{color:#86efac;font-weight:600}
#chain-receipt.rolled{border-color:rgba(171,159,242,.7);background:linear-gradient(100deg,rgba(31,24,48,.94) 30%,rgba(92,74,170,.95) 50%,rgba(31,24,48,.94) 70%);
  background-size:250% 100%;animation:cr-shine 1.4s ease-out}
#chain-receipt.rolled b{color:#d4c8f7}
@keyframes cr-shine{from{background-position:100% 0}to{background-position:0 0}}
#chain-receipt small{color:#a99fc6}#chain-receipt a{color:var(--moon,#ffe2a0);text-decoration:none;font-size:12px}
#chain-receipt a:hover{text-decoration:underline}
#chain-receipt.tip{white-space:normal;max-width:min(460px,calc(100vw - 24px));border-radius:16px;border-color:var(--moon-line,rgba(255,217,138,.45))}
#chain-receipt.tip button{font:600 12px/1 Kanit,${FONT};padding:7px 12px;border-radius:10px;border:none;cursor:pointer;color:#3a2400;background:linear-gradient(180deg,#fff0c2,#ffcf6b)}
#chain-sweep{position:fixed;inset:0;z-index:8999;pointer-events:none;
  background:linear-gradient(105deg,transparent 35%,rgba(255,240,194,.16) 45%,rgba(171,159,242,.22) 50%,rgba(255,240,194,.16) 55%,transparent 65%);
  background-size:300% 100%;animation:cr-sweep .9s ease-out forwards}
@keyframes cr-sweep{from{background-position:100% 0}to{background-position:0 0;opacity:0}}
@media (prefers-reduced-motion:reduce){#chain-receipt,#chain-receipt.rolled{animation:none;transition:none}#chain-sweep{display:none}}
/* the busy layer: while an action is on its way to the chain the screen stays visible (a light veil), takes no
   clicks or keys, and a small card says which step it is on */
#chain-busy{position:fixed;inset:0;z-index:9000;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:10px;padding:0 16px 9vh;
  background:radial-gradient(ellipse at 50% 85%,rgba(20,12,44,.42),rgba(10,6,22,.22) 70%);cursor:progress;
  opacity:0;visibility:hidden;transition:opacity .18s ease,visibility 0s linear .18s}
#chain-busy.on{opacity:1;visibility:visible;transition:opacity .18s ease}
#chain-busy .cb-card{display:flex;align-items:center;gap:14px;min-width:min(300px,100%);max-width:420px;padding:12px 18px 12px 14px;
  border-radius:18px;background:rgba(31,24,48,.92);color:#f4ecff;border:1px solid var(--moon-line,rgba(255,217,138,.45));
  box-shadow:0 10px 34px rgba(0,0,0,.45),0 0 0 1px rgba(171,159,242,.12) inset;font:500 13px/1.35 ${FONT};
  transform:translateY(8px);transition:transform .22s ease}
#chain-busy.on .cb-card{transform:none}
#chain-busy .cb-orbit{position:relative;width:34px;height:34px;flex:none;border-radius:50%;border:2px solid rgba(171,159,242,.25)}
#chain-busy .cb-orbit::before{content:"";position:absolute;inset:8px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff4d6,#ffd98a 60%,#c9a24e)}
#chain-busy .cb-orbit::after{content:"";position:absolute;top:-4px;left:50%;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;
  background:#ab9ff2;box-shadow:0 0 8px #ab9ff2;transform-origin:3.5px 19px;animation:cb-spin 1.1s linear infinite}
@keyframes cb-spin{to{transform:rotate(360deg)}}
#chain-busy .cb-txt{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}
#chain-busy .cb-title{font-weight:700;font-size:14px;color:#ffe9c2}
#chain-busy .cb-steps{display:flex;gap:6px;align-items:center;font-size:max(var(--fs-min,0px),11px);color:#a99fc6;flex-wrap:wrap}
#chain-busy .cb-steps i{font-style:normal;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.06)}
#chain-busy .cb-steps i.done{color:#86efac}#chain-busy .cb-steps i.now{color:#1c1530;background:#ab9ff2;font-weight:700}
#chain-busy .cb-meta{font-size:max(var(--fs-min,0px),11px);color:#a99fc6;display:flex;gap:8px;flex-wrap:wrap}
#chain-busy .cb-meta code{font-size:max(var(--fs-min,0px),11px);color:#d4c8f7}
#chain-busy .cb-note{font-size:12px;color:#e9e1ff}
#chain-busy .cb-slow{font-size:max(var(--fs-min,0px),11px);color:#facc15}
/* a wait past BUSY_STUCK_MS: read the chain again, or reload */
#chain-busy .cb-acts{display:flex;gap:8px;justify-content:center;cursor:auto}
#chain-busy .cb-acts[hidden]{display:none}
#chain-busy .cb-acts button{font:600 13px/1 Kanit,${FONT};padding:9px 16px;border-radius:12px;cursor:pointer;border:none;color:#3a2400;
  background:linear-gradient(180deg,#fff0c2,#ffcf6b);box-shadow:0 6px 18px rgba(0,0,0,.35)}
#chain-busy .cb-acts button.ghost{background:rgba(31,24,48,.92);color:#f4ecff;border:1px solid rgba(185,168,255,.45)}
#chain-busy .cb-acts button:focus-visible{outline:2px solid var(--moon,#ffe2a0);outline-offset:2px}
@media (prefers-reduced-motion:reduce){#chain-busy .cb-orbit::after{animation:none}#chain-busy,#chain-busy .cb-card{transition:none}}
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
    return set(`${ico('')}<span>${L('เชื่อมต่อ', 'Connect')}</span>`, L(`เชื่อมต่อกระเป๋าเพื่อเล่นบน chain (${net})`, `Connect a wallet to play on chain (${net})`), true);
  }
  const busy = st.state === 'connecting' || st.state === 'approve';
  if (busy) { if (!connectSince) connectSince = Date.now(); } else connectSince = 0;
  if (st.state === 'error' && st.msg !== lastError) { lastError = st.msg ?? ''; errorAt = Date.now(); }
  if (st.state !== 'error') lastError = '';
  if (connectSince && Date.now() - connectSince > 25_000) {
    return set(`${ico(st.state)}<span>${L('ค้าง? รีเซ็ต', 'Stuck? Reset')}</span>`, L('ค้างอยู่ กดเพื่อล้างข้อมูล chain ของเบราว์เซอร์นี้แล้วเริ่มใหม่ (บัญชีบน chain ยังอยู่)', 'Stuck. Click to forget this browser\'s chain data and start over (your account on chain is kept).'), true);
  }
  const state = { connecting: L('กำลังเชื่อมต่อ…', 'Connecting…'), approve: L('รออนุมัติ…', 'Approve…'), error: L('ผิดพลาด', 'Error') }[st.state as 'connecting'] ?? '';
  const wallet = info ? `${info.wallet ?? 'burner'} ${short(info.owner)}` : '';
  const sol = solCache !== null ? `${solCache.toFixed(3)} SOL` : '';
  const full = `<span class="cw-full"><span class="cw-net">${net}</span>${state ? `<span class="cw-state">${state}</span>` : `${info ? `<span>${esc(short(info.owner))}</span>` : ''}${sol ? `<span class="cw-sol">${sol}</span>` : ''}`}</span>`;
  const msg = st.msg ?? '';
  const note = msg && (busy || (st.state === 'error' && Date.now() - errorAt < ERROR_NOTE_MS))
    ? `<span class="cw-note${st.state === 'error' ? ' err' : ''}" role="status">${esc(msg.length > 160 ? `${msg.slice(0, 160)}…` : msg)}</span>` : '';
  const lf = C.chainLastFight();
  const fight = lf ? ` · ${L('วัน', 'day')} ${lf.day} ${lf.won ? L('ชนะ', 'won') : lf.draw ? L('เสมอ', 'draw') : L('แพ้', 'lost')}` : '';
  const h = netHealth();
  const health = h.state === 'ok' || st.state !== 'ready' ? '' : `${netWhy(h.why)} · `;
  set(`${ico(`${st.state}${h.state === 'ok' ? '' : ` net-${h.state}`}`)}${full}${note}`, msg || `${health}${net} · ${wallet}${sol ? ` · ${sol}` : ''}${fight} · ${L('ดูโปรไฟล์บน chain', 'your on-chain profile')}`);
}
/** the badge's tooltip line for the network's state */
function netWhy(why: NetHealth['why']): string {
  return {
    '': '',
    fallback: L('เครือข่าย: ใช้ RPC สำรองอยู่', 'Network: on a backup RPC'),
    timeout: L('เครือข่าย: ตอบช้า', 'Network: slow to answer'),
    'rpc-down': L('เครือข่าย: Solana RPC ไม่ตอบ', 'Network: the Solana RPC is not answering'),
    'tee-down': L('เครือข่าย: MagicBlock TEE ไม่ตอบ', 'Network: the MagicBlock TEE is not answering'),
    offline: L('ออฟไลน์', 'Offline'),
  }[why];
}
/** the offline strip, and a fresh read of the chain once the network is back */
function mountOffline() {
  const el = document.createElement('div');
  el.id = 'chain-offline';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
  const show = () => {
    const off = !navigator.onLine;
    el.textContent = L('ออฟไลน์อยู่: ความคืบหน้าของคุณปลอดภัยบนเชน', 'You are offline: your progress is safe on chain');
    el.classList.toggle('on', off);
    netOffline(off);
  };
  addEventListener('offline', show);
  addEventListener('online', () => {
    show();
    // what landed while the page could not hear it (only when connected: a connect reads everything anyway)
    if (C.chainStatus().state === 'ready' && !C.chainBusy().n) busyCheck();
  });
  show();
  onNetHealth(renderBadge);
  // a 'slow' note ends by time alone
  setInterval(netTick, 5000);
}

/** keep the button in the bar the screen shows (screens redraw their bars, and the bars hide by screen size) */
const UPRIGHT = matchMedia(mq('upright'));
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
  // a fight has no bar of its own and nothing to do with the wallet: the button steps out (the busy layer still
  // shows a chain wait) instead of floating over the fighters' names
  const fight = !host && !docked && !!document.querySelector('#panel .fv-arena');
  badge.classList.toggle('off', fight);
  badge.classList.toggle('float', !host && !docked && !fight);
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
  modal.innerHTML = `<div class="card"><h3>⛓ ${L('โปรไฟล์บนเชน', 'On-chain profile')}</h3><div class="sub">${L('กำลังอ่านจาก chain…', 'reading the chain…')}</div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  modal.tabIndex = -1;
  document.body.appendChild(modal);
  const p = await C.chainProfile().catch((e) => { console.error('[chain] profile', e); return null; });
  if (!modal) return;
  if (!p) {
    modal.querySelector('.card')!.innerHTML = `<h3>⛓ ${L('โปรไฟล์บนเชน', 'On-chain profile')}</h3><div class="sub">${L('ยังไม่ได้เชื่อมต่อ chain', 'Not connected to the chain yet')}</div><div class="actions"><button data-x="close">${L('ปิด', 'Close')}</button></div>`;
    modal.querySelector('[data-x="close"]')!.addEventListener('click', closeModal);
    return;
  }
  solCache = p.ownerSol;
  renderBadge();
  const myName = await C.chainMyName().catch(() => null);
  if (!modal) return;
  const lf = C.chainLastFight();
  const left = p.sessionExpiresAt ? Math.max(0, p.sessionExpiresAt - Date.now()) : 0;
  const leftTxt = p.sessionExpiresAt ? (left > 86400e3 ? `${Math.floor(left / 86400e3)} ${L('วัน', 'd')} ${Math.floor((left % 86400e3) / 3600e3)} ${L('ชม.', 'h')}` : `${Math.floor(left / 3600e3)} ${L('ชม.', 'h')} ${Math.floor((left % 3600e3) / 60e3)} ${L('นาที', 'min')}`) : '–';
  const link = (addr: string) => `<a href="${C.explorerUrl(addr)}" target="_blank" rel="noopener">${short(addr)}</a> <button data-copy="${addr}" title="copy">⧉</button>`;
  const run = p.run;
  modal.querySelector('.card')!.innerHTML = `
    <button class="cm-x" data-x="close" aria-label="${L('ปิด', 'Close')}">✕</button>
    <h3>⛓ ${L('โปรไฟล์บนเชน', 'On-chain profile')}</h3>
    <div class="sub">${myName ? `<b>${esc(myName)}</b> · ` : ''}${esc(p.network)} · ${L('ซีซัน', 'season')} ${p.season}</div>
    <div class="cm-tiles">
      <div class="cm-tile"><b>${p.bestScore}</b><small>${L('คะแนนดีที่สุด', 'Personal best')}</small></div>
      <div class="cm-tile"><b>${p.runsStarted}</b><small>${L('รอบที่เริ่ม', 'Runs started')}</small></div>
      <div class="cm-tile"><b>${p.ownerSol.toFixed(3)}</b><small>SOL</small></div>
    </div>
    <div class="sec">
      <div class="row"><span class="k">${L('Wallet (เจ้าของ)', 'Wallet (owner)')}</span><span class="v">${p.wallet ? `${esc(p.wallet)} ` : ''}${link(p.owner)}</span></div>
      <div class="row"><span class="k">SOL</span><span class="v">${p.ownerSol.toFixed(4)} SOL</span></div>
      <div class="row"><span class="k">${L('บัญชีซีซันของคุณ', 'Your season account')}</span><span class="v">${link(p.player)}</span></div>
      <div class="row"><span class="k">Program</span><span class="v">${link(p.program)}</span></div>
    </div>
    <div class="sec">
      <div class="row"><span class="k">${L('สถานะ', 'Status')}</span><span class="v">${esc(p.status)}</span></div>
      <div class="row"><span class="k">${L('รอบ Ranked ที่ดีที่สุดในซีซัน', 'Best Ranked run this season')}</span><span class="v">${bestRunText(p.bestScore)}</span></div>
      ${run ? `<div class="row"><span class="k">${L('Run ปัจจุบัน (บน chain)', 'Current run (on chain)')}</span><span class="v">${esc(HEROES_BY_ID[run.hero]?.name ?? run.hero)} · ${L('วัน', 'day')} ${run.day} · ${L('ชนะ', 'W')} ${run.wins} ${L('แพ้', 'L')} ${run.losses} · ❤ ${run.hp} · 🪙 ${run.gold}</span></div>` : ''}
      <div class="note">${L('กระดานอันดับเปิดดูได้ทุกคน (รอบที่จบแล้วเท่านั้น) · เรียงตามชนะมากสุด แล้วแพ้น้อยสุด · จบซีซันแล้วคุณ claim รางวัลได้บน Solana', 'The board is public (finished runs only), ordered by most wins, then fewest losses · when the season ends you claim your reward on Solana')}</div>
    </div>
    <div class="sec">
      <div class="row"><span class="k">${L('Session key (เบราว์เซอร์นี้)', 'Session key (this browser)')}</span><span class="v"><code>${short(p.session)}</code> · ${p.sessionSol.toFixed(4)} SOL</span></div>
      <div class="row"><span class="k">${L('หมดอายุใน', 'Expires in')}</span><span class="v">${p.wallet ? leftTxt : L('— (burner)', '— (burner)')}</span></div>
      <div class="note">${L('Session key เล่นแทนคุณได้อย่างเดียว ย้ายเงินไม่ได้ · ทุกการกระทำส่งไป TEE โดยไม่ต้องกด wallet', 'The session key can only play — it cannot move funds · every action goes to the TEE without a wallet popup')}</div>
    </div>
    ${lf ? `<div class="sec">
      <div class="row"><span class="k">${L('ไฟต์ล่าสุด (บน chain)', 'Last fight (on chain)')}</span><span class="v">${L('วัน', 'day')} ${lf.day} · ${lf.won ? L('ชนะ', 'won') : lf.draw ? L('เสมอ', 'draw') : L('แพ้', 'lost')} · ${lf.ghost ? L('ghost ของผู้เล่น', 'player ghost') : 'bot'}</span></div>
      <div class="row"><span class="k">Seed</span><span class="v"><code>${lf.seed}</code></span></div>
      <div class="row"><span class="k">Tx</span><span class="v"><code>${short(lf.sig)}</code> <button data-copy="${lf.sig}" title="copy">⧉</button></span></div>
      <div class="note">${p.mode === 'tee' ? L('ธุรกรรมบน TEE เป็นส่วนตัว ไม่แสดงใน explorer สาธารณะ', 'TEE transactions are private and do not appear on public explorers') : ''}</div>
    </div>` : ''}
    <div class="actions">
      ${p.wallet ? `<button class="warn" data-x="revoke">${L('ยกเลิก session key', 'Revoke session key')}</button>` : ''}
      <button class="warn" data-x="logout">${L('ออกจากระบบ', 'Log out')}</button>
      <button data-x="refresh">${L('รีเฟรช', 'Refresh')}</button>
      <button class="primary" data-x="done">${L('กลับไปเล่น', 'Back to the game')}</button>
    </div>`;
  const card = modal.querySelector('.card')!;
  modal.focus();
  card.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => b.addEventListener('click', () => { void navigator.clipboard?.writeText(b.dataset.copy!); b.textContent = '✓'; }));
  card.querySelectorAll('[data-x="close"], [data-x="done"]').forEach((b) => b.addEventListener('click', closeModal));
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
// ---------- the busy layer (an action on its way to the chain) ----------
/** shown only past this (a quick action never flashes it) */
const BUSY_DELAY_MS = 300;
/** past this the card says the network is slow, and that nothing is lost */
const BUSY_SLOW_MS = 12_000;
/** past this the card offers a way out: read the chain again (the layer goes), or reload the page. Before, a call that
 * never ended held the whole game under the card until a reload the player had to think of (2026-12-21) */
const BUSY_STUCK_MS = 30_000;
/** set by the UI: what "Check again" does once the layer is gone (read the run and the town from the chain again) */
let busyCheck: () => void = () => {};
export const setBusyCheck = (f: () => void) => { busyCheck = f; };
let busyEl: HTMLElement | null = null;
/** set by the UI: true while a screen must not be veiled (a fight replaying while finish_run goes out behind it);
 * the layer shows once that screen is left, if the action is still running */
let busyQuiet: () => boolean = () => false;
export const setBusyQuiet = (f: () => boolean) => { busyQuiet = f; };
/** after the last call ends the layer stays this long: an action made of two calls (a send, then a roll) reads as one wait */
const BUSY_HOLD_MS = 450;
let busyEnded = 0;
let busyTimer = 0;
let busyShow = 0;
function renderBusy() {
  if (!busyEl) return;
  const b = C.chainBusy();
  const was = busyEl.classList.contains('on');
  const holding = !b.n && was && Date.now() - busyEnded < BUSY_HOLD_MS;
  const on = (holding || (b.n > 0 && (was || Date.now() - b.since >= BUSY_DELAY_MS))) && C.chainStatus().state !== 'connecting' && !busyQuiet();
  busyEl.classList.toggle('on', on);
  busyEl.setAttribute('aria-hidden', String(!on));
  if (on && receiptEl && !receiptEl.classList.contains('tip')) receiptEl.classList.remove('on');
  if (!on || holding) return;
  const sec = Math.floor((Date.now() - b.since) / 1000);
  const title = { sign: L('อนุมัติใน wallet ของคุณ', 'Approve in your wallet'), send: L('กำลังบันทึกลง Solana…', 'Writing to Solana…'), random: L('รอผลสุ่มจาก VRF…', 'Waiting for the VRF roll…') }[b.step];
  // the steps this action has shown so far (a roll is only listed once it is waited for: a plain action has none)
  const order: C.BusyStep[] = [...(C.chainInfo()?.wallet ? ['sign' as const] : []), 'send', ...(b.step === 'random' ? ['random' as const] : [])];
  const name = { sign: L('เซ็น', 'Sign'), send: L('ยืนยัน', 'Confirm'), random: L('สุ่ม', 'Roll') };
  const at = order.indexOf(b.step);
  const steps = order.map((k, i) => `<i class="${i < at ? 'done' : i === at ? 'now' : ''}">${i < at ? '✓ ' : ''}${name[k]}</i>`).join('<span aria-hidden="true">›</span>');
  const slow = Date.now() - b.since > BUSY_SLOW_MS
    ? `<span class="cb-slow">${L('เครือข่ายช้าอยู่ การกระทำของคุณปลอดภัยบน chain รอสักครู่', 'The network is slow. Your action is safe on chain: hang on.')}</span>` : '';
  // the card's text is drawn again every 500 ms (the seconds); its way out is not (a button swapped between its
  // pointerdown and its click loses the click)
  if (!busyEl.querySelector('.cb-card')) {
    busyEl.innerHTML = `<div class="cb-card" role="status" aria-live="polite"><span class="cb-orbit" aria-hidden="true"></span><span class="cb-txt"></span></div>
      <div class="cb-acts" hidden><button type="button" data-cb="check"></button><button type="button" class="ghost" data-cb="reload"></button></div>`;
  }
  const card = busyEl.querySelector<HTMLElement>('.cb-card')!;
  card.title = b.what;
  card.querySelector('.cb-txt')!.innerHTML = `<span class="cb-title">${title}</span><span class="cb-steps">${steps}</span>
    ${b.note ? `<span class="cb-note">${esc(stepText(b.note))}</span>` : ''}<span class="cb-meta"><span>${sec}s</span>${b.sig ? `<span>tx <code>${short(b.sig)}</code></span>` : ''}</span>${slow}`;
  const acts = busyEl.querySelector<HTMLElement>('.cb-acts')!;
  acts.hidden = Date.now() - b.since <= BUSY_STUCK_MS;
  acts.querySelector('[data-cb="check"]')!.textContent = L('ตรวจอีกครั้ง', 'Check again');
  acts.querySelector('[data-cb="reload"]')!.textContent = L('โหลดหน้าใหม่', 'Reload');
}
function mountBusy() {
  busyEl = document.createElement('div');
  busyEl.id = 'chain-busy';
  busyEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(busyEl);
  // no clicks reach the game under it (the element covers the screen); keys are held too while it shows. Not the
  // onboarding cards (#onboard: the email wallet's approval screen, which an outer step may open while busy)
  const hold = (e: Event) => {
    if (!busyEl?.classList.contains('on')) return;
    if (e.target instanceof Element && e.target.closest('#onboard')) return;
    // the card's own way out (Check again / Reload)
    const way = e.target instanceof Element ? e.target.closest<HTMLElement>('#chain-busy [data-cb]') : null;
    if (way) {
      if (e.type !== 'click') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (way.dataset.cb === 'reload') location.reload();
      else {
        console.info('[chain] the player left a long wait: reading the chain again');
        C.chainBusyLeave();
        busyCheck();
      }
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  for (const t of ['keydown', 'keyup', 'pointerdown', 'click', 'wheel']) addEventListener(t, hold, { capture: true, passive: false });
  C.onChainBusy(() => {
    if (!C.chainBusy().n) busyEnded = Date.now();
    renderBusy();
    clearInterval(busyTimer);
    clearTimeout(busyShow);
    // exactly at the delay, then the seconds counter
    if (C.chainBusy().n) { busyShow = window.setTimeout(renderBusy, BUSY_DELAY_MS + 5); busyTimer = window.setInterval(renderBusy, 500); }
    else busyShow = window.setTimeout(renderBusy, BUSY_HOLD_MS + 5);
  });
}

// ---------- the receipt (an action landed), the VRF reveal, the first-connect tip ----------
const RECEIPT_MS = 3200;
let receiptEl: HTMLElement | null = null;
let receiptHide = 0;
function showChip(html: string, cls: string, ms: number) {
  if (!receiptEl) return;
  clearTimeout(receiptHide);
  receiptEl.className = `on ${cls}${busyQuiet() ? ' top' : ''}`;
  receiptEl.innerHTML = html;
  if (ms) receiptHide = window.setTimeout(() => receiptEl?.classList.remove('on'), ms);
}
function showReceipt() {
  const r = C.chainReceipt();
  if (!r) return;
  const sec = `${(r.ms / 1000).toFixed(1)} s`;
  const link = `<a href="${C.explorerUrl(r.sig, 'tx')}" target="_blank" rel="noopener" title="${L('ดูธุรกรรมใน explorer', 'See the transaction in the explorer')}">tx ${short(r.sig)} ↗</a>`;
  const what = r.rolled
    ? `<b>🎲 ${L('สุ่มโดย VRF', 'Rolled by VRF')}</b><small>${L('ผลพิสูจน์ได้บนเชน', 'provable on chain')} · ${sec}</small>`
    : r.quiet ? `<b>✓ ${L('บันทึกบนเชนแล้ว', 'Saved on chain')}</b><small>${sec}</small>` : `<b>✓ ${L('บนเชนแล้ว', 'On chain')}</b><small>${sec}</small>`;
  showChip(`${what}${link}`, r.rolled ? 'rolled' : '', RECEIPT_MS);
  if (r.rolled && !busyQuiet()) {
    const sw = document.createElement('div');
    sw.id = 'chain-sweep';
    document.body.appendChild(sw);
    setTimeout(() => sw.remove(), 1000);
  }
}
const TIP_KEY = 'arena.chain.tipSeen';
/** once per browser, after the first connect: why no wallet window pops up while playing */
function showConnectTip() {
  try { if (localStorage.getItem(TIP_KEY)) return; localStorage.setItem(TIP_KEY, '1'); } catch { return; }
  const ph = !!C.chainInfo()?.wallet;
  const text = ph
    ? L('อนุมัติครั้งเดียวพอ: session key ในเบราว์เซอร์นี้เซ็นทุกการเล่นให้คุณ จึงไม่มีป๊อปอัป wallet ระหว่างเล่น (มันย้ายเงินไม่ได้) ทุกการกระทำเป็นธุรกรรมบน Solana', 'Approved once: a session key in this browser signs your moves, so no wallet popups while you play (it cannot move funds). Every move is a Solana transaction.')
    : L('กระเป๋าทดสอบในเบราว์เซอร์นี้เซ็นทุกการเล่นให้คุณ ไม่มีป๊อปอัประหว่างเล่น ทุกการกระทำเป็นธุรกรรมบน Solana', 'A test wallet in this browser signs your moves: no popups while you play. Every move is a Solana transaction.');
  showChip(`<span>⛓ ${text}</span><button type="button">${L('เข้าใจแล้ว', 'Got it')}</button>`, 'tip', 12_000);
  receiptEl?.querySelector('button')?.addEventListener('click', () => receiptEl?.classList.remove('on'));
}
function mountReceipt() {
  receiptEl = document.createElement('div');
  receiptEl.id = 'chain-receipt';
  receiptEl.setAttribute('role', 'status');
  receiptEl.setAttribute('aria-live', 'polite');
  document.body.appendChild(receiptEl);
  C.onChainReceipt(showReceipt);
  // the game key's approval ends within a day: offer the renewal once per page (one approval, nothing to pay)
  let keyAsked = false;
  C.onKeyExpiring(() => {
    if (keyAsked || C.chainStatus().state !== 'ready') return;
    keyAsked = true;
    const left = Math.max(0, C.chainKeyEnds() - Date.now() / 1000);
    const when = left < 3600 ? L('ภายในชั่วโมงนี้', 'within the hour') : L(`ในอีก ${Math.round(left / 3600)} ชม.`, `in ${Math.round(left / 3600)} h`);
    showChip(`<span>🔑 ${L(`กุญแจเกมของเบราว์เซอร์นี้จะหมดอายุ${when}`, `This browser's game key runs out ${when}`)}</span><button type="button" data-k="renew">${L(`ต่ออายุ ${C.SESSION_DAYS} วัน`, `Renew for ${C.SESSION_DAYS} days`)}</button>`, 'tip', 0);
    receiptEl?.querySelector('[data-k="renew"]')?.addEventListener('click', () => {
      receiptEl?.classList.remove('on');
      void C.chainRenewKey().then(
        () => showChip(`<b>✓ ${L('ต่ออายุกุญแจเกมแล้ว', 'Game key renewed')}</b>`, '', 3000),
        (e) => { keyAsked = false; showChip(`<span>${esc((e as Error).message)}</span>`, '', 6000); },
      );
    });
  });
  let wasReady = false;
  C.onChain(() => {
    const ready = C.chainStatus().state === 'ready';
    if (ready && !wasReady) {
      setTimeout(showConnectTip, 800);
      void C.chainMyName().then((n) => (n ? onNamed(n) : askName()), () => {});
    }
    wasReady = ready;
  });
}

// ---------- the wallet gate: no wallet connected = nothing in the game can be used ----------
let gate: HTMLElement;
/** the wallet was ready once since the last log out (an error after that is a failed action, not a lost wallet) */
let everReady = false;
let gateSince = 0;
function gateShown(): boolean {
  const s = C.chainStatus().state;
  if (s === 'ready' || s === 'sending') everReady = true;
  if (s === 'loggedout' || s === 'othertab') everReady = false;
  return s !== 'off' && !everReady;
}
/** the connect steps (chain.ts says them in English) in the player's language */
function stepText(m: string): string {
  const th: [RegExp, string][] = [
    [/^connecting Phantom/, 'กำลังเชื่อมต่อ Phantom…'],
    [/^logging in to the MagicBlock TEE/, 'กำลังเข้าสู่ระบบ MagicBlock TEE…'],
    [/^looking for your accounts/, 'กำลังหาบัญชีของคุณ…'],
    [/^reading your account/, 'กำลังอ่านบัญชีของคุณ…'],
    [/^waiting for your Tower storage/, 'รอพื้นที่หอคอยของคุณบน TEE…'],
    [/^waiting for your Tower/, 'รอหอคอยของคุณบน TEE…'],
    [/^waiting for your account/, 'รอบัญชีของคุณบน TEE…'],
    [/^approve in your wallet: let this browser play for 7 days/, 'อนุมัติใน wallet: ให้เบราว์เซอร์นี้เล่นได้ 7 วัน'],
    [/^approve in your wallet: keep your Tower fights private/, 'อนุมัติใน wallet: เก็บไฟต์หอคอยเป็นความลับ'],
    [/^approve in your wallet: storage for your Tower fights.*\(([\d.]+) SOL/, 'อนุมัติใน wallet: พื้นที่เก็บไฟต์หอคอย (ครั้งเดียว ก่อนปีนนับผลครั้งแรก: $1 SOL)'],
    [/^approve in your wallet: .*\(([\d.]+) SOL/, 'อนุมัติใน wallet: สร้างบัญชีเกม (รวม $1 SOL)'],
  ];
  if (L('th', 'en') === 'en') return m;
  for (const [re, t] of th) {
    const hit = m.match(re);
    if (hit) return t.replace('$1', hit[1] ?? '');
  }
  return m;
}
/** the wallet screen's small note (copied, …) */
let solNote = '', solErr = false;
/** the network allows the email wallet (a Privy app id in chain.json), read once */
let privyOn: boolean | null = null;
void C.chainNet().then((n) => { privyOn = !!n.privyAppId; if (gate && !gate.hidden) renderGate(); }, () => { privyOn = false; });
function renderGate() {
  const st = C.chainStatus();
  const show = gateShown();
  gate.hidden = !show;
  document.body.classList.toggle('chain-gated', show);
  if (!show) { gateSince = 0; return; }
  const info = C.chainInfo();
  const net = info?.mode === 'local' || new URLSearchParams(location.search).get('net') === 'local' ? 'Local' : 'Solana Devnet';
  const burner = new URLSearchParams(location.search).get('wallet') === 'burner';
  const hasPhantom = burner || phantomInstalled();
  const busy = st.state === 'connecting' || st.state === 'approve';
  if (busy) { if (!gateSince) gateSince = Date.now(); } else gateSince = 0;
  const stuck = busy && Date.now() - gateSince > 25_000;
  const who = burner ? L('กระเป๋าทดสอบ', 'test wallet') : 'Phantom';
  let btn: string, text: string, msg = '', err = false;
  if (st.state === 'othertab') {
    text = L('กระเป๋านี้เปิดเล่นอยู่ในอีกแท็บ เล่นได้ทีละแท็บ', 'This wallet is playing in another tab. It plays in one tab at a time.');
    btn = `<button class="cg-go" data-g="take">${L('เล่นที่แท็บนี้', 'Play in this tab')}</button>`;
  } else if (busy) {
    text = st.state === 'approve' ? L('อนุมัติในกระเป๋าของคุณเพื่อไปต่อ', 'Approve in your wallet to go on') : L('กำลังเชื่อมต่อกระเป๋าและบัญชีบนเชน…', 'Connecting your wallet and your account on chain…');
    btn = `<button class="cg-go" disabled><span class="cg-spin" aria-hidden="true"></span>${st.state === 'approve' ? L('รออนุมัติ…', 'Waiting for approval…') : L('กำลังเชื่อมต่อ…', 'Connecting…')}</button>`;
    msg = stepText(st.msg);
  } else {
    // the wallet choice: an email / Google wallet (Privy) or Phantom; the program and the flow after are the same
    text = L('เลือกกระเป๋าเพื่อเริ่มเล่น ฮีโร่ เมือง และทุกไฟต์ของคุณบันทึกบน Solana', 'Choose a wallet to play. Your heroes, your town and every fight are saved on Solana.');
    const ph = burner || hasPhantom;
    btn = `<div class="cg-wallets">
      <button class="cg-go" data-g="privy"${privyOn ? '' : ' disabled'}>✉️ ${L('อีเมล หรือ Google', 'Email or Google')}<small>${privyOn ? L('ไม่ต้องติดตั้งอะไร', 'nothing to install') : privyOn === null ? '…' : L('ยังไม่เปิดในเว็บนี้', 'not set up on this site yet')}</small></button>
      ${ph ? `<button class="cg-go" data-g="phantom">${WALLET_ICON}${L(`เชื่อมต่อ ${who}`, `Connect ${who}`)}<small>${L('กระเป๋าส่วนขยายเบราว์เซอร์', 'browser extension')}</small></button>`
        : `<a class="cg-go" href="https://phantom.app/download" target="_blank" rel="noopener">${WALLET_ICON}${L('ติดตั้ง Phantom', 'Install Phantom')}<small>${L('แล้วโหลดหน้านี้ใหม่', 'then reload this page')}</small></a>`}
    </div>`;
    if (st.state === 'error') { msg = st.msg; err = true; }
    else msg = L('เล่นอยู่แล้ว? เชื่อมต่อกระเป๋าเดิม บัญชีของคุณอยู่บนเชน', 'Already playing? Connect the same wallet: your accounts are on chain.');
    // a step stopped for want of SOL (not the onboarding's own check): where test SOL comes from
    const need = st.state === 'error' ? C.chainNoSol() : null;
    if (need) {
      text = L(`กระเป๋านี้ต้องมีประมาณ ${fmtSol(need.need)} SOL (มี ${fmtSol(need.have)} SOL)`, `This wallet needs about ${fmtSol(need.need)} SOL (it has ${fmtSol(need.have)} SOL).`);
      if (C.chainTestNet()) btn += `<a class="cg-alt" href="${C.FAUCET_URL}" target="_blank" rel="noopener">${L('ขอ SOL ทดสอบที่ faucet.solana.com (เลือก Devnet)', 'Get test SOL at faucet.solana.com (choose Devnet)')}</a>
        <div class="cg-sol"><code title="${esc(need.wallet)}">${esc(short(need.wallet))}</code><button class="ghost small" data-g="copy">${L('คัดลอกที่อยู่', 'Copy address')}</button></div>`;
      if (solNote) { msg = solNote; err = solErr; }
    }
  }
  gate.innerHTML = `<div class="cg-card" role="dialog" aria-modal="true" aria-labelledby="cg-h">
    <div class="cg-moon" aria-hidden="true">🌙</div>
    <h2 id="cg-h">Mochi Moon</h2>
    <p>${text}</p>
    ${btn}
    <div class="cg-msg${err ? ' err' : ''}" role="status">${esc(msg.length > 180 ? `${msg.slice(0, 180)}…` : msg)}</div>
    ${stuck ? `<div class="cg-small"><button data-g="reset">${L('ค้างอยู่? ล้างข้อมูลเชนของเบราว์เซอร์นี้แล้วเริ่มใหม่', 'Stuck? Forget this browser’s chain data and start over')}</button></div>` : ''}
    <div class="cg-small"><button class="cg-set" data-g="settings">⚙ ${L('ตั้งค่าและตัวเลือกอื่น', 'Settings and other options')}</button></div>
    <span class="cg-net">${net}</span>
  </div>`;
  const go = gate.querySelector<HTMLElement>('[data-g="take"],[data-g="privy"]:not([disabled]),[data-g="phantom"]');
  if (go && !gate.contains(document.activeElement)) go.focus();
}
function mountGate() {
  gate = document.createElement('div');
  gate.id = 'chain-gate';
  gate.hidden = true;
  document.body.appendChild(gate);
  gate.addEventListener('click', (e) => {
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-g]')?.dataset.g;
    if (g === 'login') handlers.login();
    else if (g === 'phantom') handlers.login('phantom');
    else if (g === 'privy') handlers.login('privy');
    else if (g === 'settings') void openChainSettings();
    else if (g === 'take') handlers.take();
    else if (g === 'reset') { C.chainResetBrowser(); location.reload(); }
    else if (g === 'copy') {
      const w = C.chainNoSol()?.wallet;
      if (w) void navigator.clipboard?.writeText(w).then(() => { solNote = L('คัดลอกที่อยู่แล้ว', 'Address copied'); solErr = false; renderGate(); }, () => {});
    }
  });
  // the game's keyboard shortcuts stay off behind the gate (Tab stays inside it). Not the windows above the gate: the
  // Knight demo and its story (the gate is not shown then), the onboarding steps, the tutorial question
  const ABOVE = '#demo, .st-root, #onboard, .gd-help';
  const above = (t: EventTarget | null) => t instanceof Element && !!t.closest(ABOVE);
  const block = (e: KeyboardEvent) => {
    if (gate.hidden || document.body.classList.contains('demo-on') || above(e.target) || (e.target instanceof Node && gate.contains(e.target))) return;
    e.stopPropagation();
    e.preventDefault();
    gate.querySelector<HTMLElement>('button,a')?.focus();
  };
  window.addEventListener('keydown', block, true);
  window.addEventListener('keyup', (e) => { if (!gate.hidden && !document.body.classList.contains('demo-on') && !above(e.target) && !(e.target instanceof Node && gate.contains(e.target))) e.stopPropagation(); }, true);
  C.onChain(renderGate);
  setInterval(() => { if (!gate.hidden && gateSince) renderGate(); }, 1000);
  renderGate();
  // Phantom can appear a moment after the page loads
  setTimeout(() => { if (!gate.hidden) renderGate(); }, 1200);
}

// ---------- the name, chosen once per wallet (claim_name) ----------
let naming = false;
/** Ask a wallet with no name yet for one (after its first connect): "name#TAG", unique, on Solana, kept for good. */
export async function askName() {
  if (naming || modal || (await C.chainMyName().catch(() => 'unknown')) !== null) return;
  naming = true;
  modal = document.createElement('div');
  modal.id = 'chain-modal';
  const ph = !!C.chainInfo()?.wallet;
  modal.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-labelledby="cn-h">
    <h3 id="cn-h">✨ ${L('ตั้งชื่อของคุณ', 'Choose your name')}</h3>
    <div class="sub">${L('ชื่อนี้ขึ้นกระดานผู้นำ และผู้เล่นที่เจอผีของคุณในสนามจะเห็นชื่อนี้ ระบบเติม #แท็ก 4 หลัก (เช่น #1A2B) ให้ไม่ซ้ำใคร ตั้งได้ครั้งเดียว', 'It shows on the leaderboard and to players who fight your ghost in the arena. A 4-digit #tag (like #1A2B) is added so it is yours alone. You choose it once.')}</div>
    <label class="cn-field"><input id="cn-name" maxlength="${C.NAME_CHARS}" autocomplete="off" spellcheck="false" placeholder="${L('ชื่อ', 'Name')}" aria-label="${L('ชื่อ', 'Name')}"><span aria-hidden="true">#????</span></label>
    <div class="cn-err" role="alert"></div>
    <div class="note">${L(`บันทึกบน Solana${ph ? ' (อนุมัติใน wallet ครั้งเดียว)' : ''} · ค่าเก็บข้อมูลประมาณ 0.003 SOL`, `Saved on Solana${ph ? ' (one wallet approval)' : ''} · about 0.003 SOL of storage rent`)}</div>
    <div class="actions"><button class="primary" data-x="save" disabled>${L('บันทึกชื่อบนเชน', 'Save my name on chain')}</button><button class="ghost" data-x="later">${L('ไว้ทีหลัง', 'Later')}</button><button class="ghost" data-x="logout">${L('ออกจากระบบ', 'Log out')}</button></div>
  </div>`;
  document.body.appendChild(modal);
  // not now: the next connect asks again; log out: leave this wallet (the name is asked at its next connect)
  const leave = () => { closeModal(); naming = false; };
  modal.querySelector('[data-x="later"]')!.addEventListener('click', leave);
  modal.querySelector('[data-x="logout"]')!.addEventListener('click', () => { leave(); void handlers.logout(); });
  const input = modal.querySelector<HTMLInputElement>('#cn-name')!;
  const err = modal.querySelector<HTMLElement>('.cn-err')!;
  const save = modal.querySelector<HTMLButtonElement>('[data-x="save"]')!;
  const why = (w: string | null) => (w === 'too long' ? L(`ชื่อยาวเกินไป (อักษรอังกฤษได้ ${C.NAME_CHARS} ตัว อักษรไทยได้ 14 ตัว)`, `Too long (up to ${C.NAME_CHARS} Latin letters, 14 Thai letters)`) : w === 'space at an end' ? L('ไม่เว้นวรรคหน้าหรือท้ายชื่อ', 'No space at the start or end') : w === 'empty' ? '' : w?.startsWith('no invisible') ? L('ใช้อักขระที่มองไม่เห็นหรืออักขระกำหนดทิศทางข้อความไม่ได้', 'No invisible or text-direction characters') : w ? L('ใช้ # หรืออักขระควบคุมไม่ได้', 'No # or control characters') : '');
  input.addEventListener('input', () => {
    const w = C.nameProblem(input.value);
    err.textContent = why(w);
    save.disabled = !!w;
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !save.disabled) save.click(); });
  save.addEventListener('click', async () => {
    save.disabled = true;
    input.disabled = true;
    err.textContent = '';
    save.textContent = L('กำลังบันทึก…', 'Saving…');
    try {
      const got = await C.chainClaimName(input.value);
      closeModal();
      naming = false;
      showChip(`<b>✓ ${L('ชื่อของคุณ', 'Your name')}</b><span>${esc(got)}</span>`, '', 5000);
      onNamed(got);
    } catch (e) {
      err.textContent = (e as Error).message;
      save.textContent = L('บันทึกชื่อบนเชน', 'Save my name on chain');
      save.disabled = false;
      input.disabled = false;
    }
  });
  setTimeout(() => input.focus(), 50);
}
/** set by the UI: the wallet's name is known (just chosen, or read at connect) */
let onNamed: (name: string) => void = () => {};
export const setOnNamed = (f: (name: string) => void) => { onNamed = f; };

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
  mountSeason();
  mountBusy();
  mountOffline();
  mountReceipt();
  mountGate();
  // a bar redrawn (the town's, or a screen change) or hidden (body classes, window size): put the button back
  new MutationObserver((ms) => {
    const bar = (n: Node) => n instanceof Element && (n.matches('.tn-top, header, .stats-right, .fv-arena') || !!n.querySelector('.tn-top, .stats-right, .fv-arena'));
    if (!badge.isConnected || ms.some((m) => [...m.addedNodes].some(bar))) placeBadge();
  }).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(placeBadge).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-view'] });
  addEventListener('resize', placeBadge);
  C.onChain(() => {
    renderBadge();
    if (C.chainStatus().state === 'ready') void refreshSol();
  });
}
