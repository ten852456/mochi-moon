/**
 * On-chain settings: a header button (🔗) on every screen that opens a window with what the on-chain version is and
 * where it stands, in or out of chain mode:
 *   - mode: the normal (server) game (the default) or the on-chain game (opt-in, `?chain=1`), and a button to switch (the page reloads);
 *   - network: Solana cluster, RPC, TEE, program (explorer link), season, the game rules version;
 *   - wallet: in chain mode, the connection state and a way to the on-chain profile (session key, revoke, log out);
 *   - what is on chain today and what still runs on the server.
 * Display only: it never signs or sends anything by itself. The config is the static `/chain.json` of the build.
 */
import * as C from './chain';
import { openChainProfile } from './chainUi';
import { SIM_VERSION } from '../../../sim/combat';
import { RUN_VERSION } from '../../../sim/run';
import { L } from '../../../shared/i18n';
import { icon } from '../../ui/icons';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const host = (u?: string) => {
  if (!u) return '—';
  try { return new URL(u, location.href).host; } catch { return u; }
};

/** What runs where (2026-12-03). `chain`: on chain now; `server`: on the game server (an on-chain record is planned). */
const SCOPE: { th: string; en: string; where: 'chain' | 'server' }[] = [
  { th: 'รันในอารีน่า (เลือกฮีโร่ ร้าน ไฟต์ ของวิเศษ)', en: 'Arena runs (hero pick, shop, fights, relics)', where: 'chain' },
  { th: 'การสุ่มทุกอย่างในรัน (VRF)', en: 'Every roll in a run (VRF)', where: 'chain' },
  { th: 'อันดับซีซันและรางวัล (claim)', en: 'Season ranking and reward claim', where: 'chain' },
  { th: 'เมือง ทรัพยากร ปลดล็อกฮีโร่ ตั๋ว ผงดาว (บัญชีเดียวต่อกระเป๋า ทุกซีซัน)', en: 'Town, resources, hero unlocks, tickets, stardust (one account per wallet, every season)', where: 'chain' },
  { th: 'ไข่ ตู้ฟัก และชุดแต่งตัว (สุ่มด้วย VRF)', en: 'Eggs, hatching machines and looks (VRF rolls)', where: 'chain' },
  { th: 'อนุสาวรีย์ประจำซีซัน (ยอดรวมทุกคน เปิดเผย)', en: 'Season monument (community total, public)', where: 'chain' },
  { th: 'หอคอย สมุดฮีโร่ ตรา และตลาด', en: 'Tower, Hero Book, Seals and the Market', where: 'chain' },
  { th: 'อุปกรณ์หอคอย: ดรอป อัปเกรด สุ่มใหม่ (ซีซันที่ใช้กติกาหอคอยใหม่)', en: 'Tower equipment: drops, upgrades, rerolls (seasons on the new Tower rules)', where: 'chain' },
  { th: 'ตะเกียงนำทาง และการซื้อขายอุปกรณ์', en: 'The guiding lantern and equipment trading', where: 'server' },
];

const CSS = `
header .chain-open{min-width:40px;height:40px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;padding:0}
header .chain-open.on{background:#ab9ff2;color:#1c1530}
#chain-set{position:fixed;inset:0;z-index:10000;background:rgba(10,6,16,.6);display:flex;align-items:flex-start;justify-content:center;padding:56px 16px 16px;overflow:auto}
#chain-set .card{width:min(540px,100%);background:#1f1829;color:#f4ecff;border-radius:16px;padding:16px 18px;border:1px solid rgba(255,255,255,.12);
  font:14px/1.45 system-ui,-apple-system,"Segoe UI","Noto Sans Thai",sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.5)}
#chain-set h3{margin:0 0 2px;font-size:17px}#chain-set .sub{opacity:.7;font-size:12px;margin-bottom:10px}
#chain-set h4{margin:0 0 4px;font-size:13px;opacity:.85;text-transform:uppercase;letter-spacing:.04em}
#chain-set .sec{border-top:1px solid rgba(255,255,255,.1);padding:10px 0}
#chain-set .row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:3px 0;flex-wrap:wrap}
#chain-set .k{opacity:.7}#chain-set .v{font-weight:600;text-align:right;word-break:break-all}
#chain-set code{font-size:12px;background:rgba(255,255,255,.08);padding:1px 6px;border-radius:6px}
#chain-set a{color:#f0a6ff}
#chain-set button{font:inherit;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;border-radius:10px;padding:6px 12px;cursor:pointer}
#chain-set button.main{background:#ab9ff2;color:#1c1530;border-color:#ab9ff2;font-weight:700}
#chain-set .actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:8px}
#chain-set .note{font-size:12px;opacity:.7}
#chain-set .warn{background:rgba(250,204,21,.12);border:1px solid rgba(250,204,21,.35);border-radius:10px;padding:8px 10px;font-size:12px;margin:6px 0 2px}
#chain-set .tag{font-size:max(var(--fs-min,0px),11px);font-weight:700;padding:2px 8px;border-radius:999px;white-space:nowrap}
#chain-set .tag.chain{background:rgba(74,222,128,.18);color:#86efac}#chain-set .tag.server{background:rgba(255,255,255,.1);color:#d6cce6}
`;

let cfgCache: C.ChainNet | null | undefined;
async function loadCfg(): Promise<C.ChainNet | null> {
  if (cfgCache !== undefined) return cfgCache;
  cfgCache = await fetch('/chain.json').then((r) => (r.ok ? (r.json() as Promise<C.ChainNet>) : null)).catch(() => null);
  return cfgCache;
}

/** the same page with chain mode on or off (the page reloads; the server game's progress is untouched) */
function switchUrl(on: boolean) {
  const u = new URL(location.href);
  // on: `?chain=1`, remembered in this browser (chainMode.ts); off: `?chain=0`, which forgets it
  u.searchParams.set('chain', on ? '1' : '0');
  return u.toString();
}

const STATE: Record<C.ChainStatus, [string, string]> = {
  off: ['ปิดอยู่', 'off'], loggedout: ['ยังไม่ได้เชื่อม wallet', 'wallet not connected'], othertab: ['เล่นอยู่ในแท็บอื่น', 'playing in another tab'],
  connecting: ['กำลังเชื่อมต่อ…', 'connecting…'], approve: ['รออนุมัติใน wallet', 'waiting for wallet approval'], ready: ['พร้อม', 'ready'],
  sending: ['กำลังส่ง…', 'sending…'], error: ['ผิดพลาด', 'error'],
};

let box: HTMLElement | null = null;
function close() {
  box?.remove();
  box = null;
}

/** Open the on-chain settings window. */
export async function openChainSettings() {
  close();
  box = document.createElement('div');
  box.id = 'chain-set';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.innerHTML = `<div class="card"><h3>${L('ตั้งค่าบน chain', 'On-chain settings')}</h3><div class="sub">${L('กำลังโหลด…', 'loading…')}</div></div>`;
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  document.body.appendChild(box);
  const cfg = await loadCfg();
  if (!box) return;
  const on = C.chainOn();
  const tee = cfg?.mode === 'tee';
  const st = C.chainStatus();
  const info = on ? C.chainInfo() : null;
  const link = (addr: string) => `<a href="${esc(tee ? `https://explorer.solana.com/address/${addr}?cluster=devnet` : C.explorerUrl(addr))}" target="_blank" rel="noopener">${esc(short(addr))}</a> <button data-copy="${esc(addr)}" title="copy" aria-label="copy">⧉</button>`;
  const row = (k: string, v: string) => `<div class="row"><span class="k">${k}</span><span class="v">${v}</span></div>`;
  const card = box.querySelector('.card')!;
  card.innerHTML = `
    <h3>${L('ตั้งค่าบน chain', 'On-chain settings')}</h3>
    <div class="sub">${on ? L('คุณกำลังเล่นเวอร์ชันบน chain', 'You are playing the on-chain version') : L('คุณกำลังเล่นเวอร์ชันปกติ (เซิร์ฟเวอร์)', 'You are playing the normal (server) version')}</div>
    <div class="warn">${L('ทดสอบบน devnet: ยังไม่ผ่าน audit · ใช้ SOL ทดสอบเท่านั้น ไม่มีมูลค่าจริง · ความคืบหน้าบน chain แยกจากเกมปกติ', 'Devnet test: not audited · test SOL only, no real value · on-chain progress is separate from the normal game')}</div>
    <div class="sec">
      <h4>${L('โหมด', 'Mode')}</h4>
      ${row(L('เล่นบน chain', 'Play on chain'), on ? L('เปิด', 'on') : L('ปิด', 'off'))}
      ${on ? row(L('สถานะ', 'Status'), esc(L(...STATE[st.state])) + (st.msg ? ` <span class="note">${esc(st.msg)}</span>` : '')) : ''}
      <div class="actions">${on
        ? `<button data-x="off">${L('เล่นแบบไม่ใช้กระเป๋า (เกมบนเซิร์ฟเวอร์)', 'Play without a wallet (server game)')}</button>`
        : `<button class="main" data-x="on"${cfg ? '' : ' disabled'}>${L('เล่นบน chain (devnet)', 'Play on chain (devnet)')}</button>`}</div>
      ${on ? '' : `<div class="note">${L('ต้องใช้กระเป๋า (อีเมล/Google หรือ Phantom) และ SOL ทดสอบจาก faucet.solana.com ครั้งเดียว (~0.1)', 'Needs a wallet (email / Google or Phantom) and test SOL from faucet.solana.com, once (~0.1)')}</div>`}
    </div>
    <div class="sec">
      <h4>${L('เครือข่าย', 'Network')}</h4>
      ${cfg ? `
      ${row(L('เครือข่าย', 'Network'), tee ? 'Solana devnet + MagicBlock TEE' : L('validator ในเครื่อง', 'local validator'))}
      ${row('Solana RPC', `<code>${esc(host(cfg.rpc))}</code>`)}
      ${tee ? row('TEE', `<code>${esc(host(cfg.tee))}</code>`) : ''}
      ${row('Program', link(cfg.program))}
      ${row(L('ซีซัน', 'Season'), C.chainInfo() ? `<code>${C.chainInfo()!.season}</code>` : L('อ่านจาก Config บนเชนตอนเชื่อมต่อ', 'read from the on-chain Config when you connect'))}
      ${row(L('กติกาเกม', 'Game rules'), `sim v${SIM_VERSION} · run v${RUN_VERSION}`)}
      <div class="note">${L('กติกาบน chain เป็น Rust ที่ตรวจทุก tick ว่าได้ผลเหมือนเกมนี้ทุกประการ · ความลับของรันอยู่ใน TEE จนรันจบ แล้วใครก็ตรวจย้อนหลังได้', 'The on-chain rules are a Rust port checked tick by tick to give exactly the same results as this game · a run\'s secret stays in the TEE until the run ends, then anyone can re-check every roll')}</div>`
      : `<div class="note">${L('บิลด์นี้ไม่มีการตั้งค่า chain (/chain.json)', 'This build has no chain config (/chain.json)')}</div>`}
    </div>
    ${on ? `<div class="sec">
      <h4>Wallet</h4>
      ${info ? `${row(L('เจ้าของ', 'Owner'), `${info.wallet ?? 'burner'} ${link(info.owner)}`)}
      ${row(L('Session key (เบราว์เซอร์นี้)', 'Session key (this browser)'), `<code>${esc(short(info.session))}</code>`)}
      ${row(L('บัญชีซีซัน', 'Season account'), link(info.player))}`
      : `<div class="note">${L('ยังไม่ได้เชื่อม wallet · กดปุ่ม ◎ มุมขวาบนเพื่อเลือกกระเป๋า', 'No wallet yet · tap the ◎ badge at the top right to choose a wallet')}</div>`}
      <div class="note">${L('Session key เล่นแทนคุณได้อย่างเดียว ย้ายเงินไม่ได้ และหมดอายุใน 7 วัน', 'The session key can only play for you, never move funds, and expires within 7 days')}</div>
      ${info ? `<div class="actions"><button data-x="profile">${L('โปรไฟล์บน chain · ยกเลิก session · ออกจากระบบ', 'On-chain profile · revoke · log out')}</button></div>` : ''}
    </div>` : ''}
    <div class="sec">
      <h4>${L('อะไรอยู่บน chain', 'What is on chain')}</h4>
      ${SCOPE.map((s) => row(L(s.th, s.en), `<span class="tag ${s.where}">${s.where === 'chain' ? L('บน chain', 'on chain') : L('เซิร์ฟเวอร์', 'server')}</span>`)).join('')}
      <div class="note">${L('ส่วนที่อยู่บนเซิร์ฟเวอร์จะบันทึกผลลง chain ในขั้นต่อไป', 'The server parts get an on-chain record in a later step')}</div>
    </div>
    <div class="actions"><button data-x="close">${L('ปิด', 'Close')}</button></div>`;
  card.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => b.addEventListener('click', () => { void navigator.clipboard?.writeText(b.dataset.copy!); b.textContent = '✓'; }));
  card.querySelector('[data-x="close"]')!.addEventListener('click', close);
  card.querySelector('[data-x="on"]')?.addEventListener('click', () => location.assign(switchUrl(true)));
  card.querySelector('[data-x="off"]')?.addEventListener('click', () => location.assign(switchUrl(false)));
  card.querySelector('[data-x="profile"]')?.addEventListener('click', () => { close(); void openChainProfile(); });
  (card.querySelector('[data-x="on"],[data-x="off"],[data-x="close"]') as HTMLElement | null)?.focus();
}

/** The 🔗 button in the header (every screen, chain mode or not). Call once after the other header buttons. */
export function mountChainSettings() {
  const header = document.querySelector('header');
  if (!header || header.querySelector('.chain-open')) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `chain-open small ghost${C.chainOn() ? ' on' : ''}`;
  b.dataset.sfx = 'none';
  b.innerHTML = icon('link');
  b.title = L('ตั้งค่าบน chain', 'On-chain settings');
  b.setAttribute('aria-label', b.title);
  b.addEventListener('click', () => void openChainSettings());
  header.appendChild(b);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box) close(); });
}
