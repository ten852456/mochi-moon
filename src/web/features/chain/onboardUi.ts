/**
 * The new player's wallet onboarding (on-chain game), after the Knight demo and the story:
 *   wallet choice (Phantom / email or Google via Privy) → [email login] → what the game key is → the name → the SOL
 *   check (sponsored with a code: sponsor.ts; else the faucet panel when short) → one approval for everything → the game (and the tutorial question).
 * The steps after the wallet are driven by chain.ts's `onSetup` (ConnectOpts): it is called only when the chain shows
 * something to set up, so a returning player (accounts made) never sees them. Every screen here only explains and
 * collects choices; chain.ts decides from chain state and the program checks everything.
 * Also: the email wallet's login screen and the game's own approval screen for a wallet without a popup (Privy).
 */
import * as C from './chain';
import { L } from '../../../shared/i18n';
import type { SetupChoice, SetupPlan } from './chain';
import type { EmailLogin } from './ownerWallet';
import { browserPollDeps, startBalancePoll, type PollState } from './balancePoll';
import { sol } from './setupCost';
import { askSponsor, sponsorCode } from './sponsor';
import { track } from '../../app/track';
import { openLayer } from '../../ui/layers';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const fmt = (lamports: number) => (lamports / 1e9).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
/** round a need up to what to ask the faucet for (it hands out fixed amounts; never less than 0.1) */
export const faucetAsk = (need: number) => Math.max(0.1, Math.ceil((need / 1e9) * 10) / 10);

const CSS = `
#onboard{position:fixed;inset:0;z-index:10050;background:rgba(12,8,22,.78);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto}
#onboard .ob-card{width:min(500px,100%);background:#1f1829;color:#f4ecff;border-radius:18px;padding:18px;border:1px solid rgba(255,255,255,.14);
  font:15px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans Thai",sans-serif;box-shadow:0 12px 44px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:10px}
#onboard h3{margin:0;font-size:19px}#onboard p{margin:0}
#onboard .ob-steps{display:flex;gap:6px;justify-content:center}#onboard .ob-steps i{width:8px;height:8px;border-radius:50%;background:rgba(255,255,255,.25)}
#onboard .ob-steps i.on{background:#ab9ff2}
#onboard button{font:inherit;min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.07);color:inherit;padding:8px 14px;cursor:pointer}
#onboard button.main{background:#ab9ff2;color:#1c1530;border-color:#ab9ff2;font-weight:800}
#onboard button:disabled{opacity:.5;cursor:default}
#onboard .ob-row{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
#onboard .ob-keys{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#onboard .ob-key{background:rgba(255,255,255,.06);border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:4px}
#onboard .ob-key b{font-size:15px}#onboard .ob-key span{font-size:13px;opacity:.85}
#onboard .ob-key .ic{font-size:26px}
#onboard ul{margin:0;padding-left:18px;font-size:14px}
#onboard .ob-note{font-size:13px;opacity:.75}
#onboard .ob-box{background:rgba(255,255,255,.06);border-radius:12px;padding:10px;font-size:14px}
#onboard input{font:inherit;width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:#120d1c;color:inherit}
#onboard .ob-err{color:#ffb4b4;font-size:13px;min-height:1em}
#onboard .ob-ok{color:#9ff0b8;font-weight:700}
#onboard .ob-big{font-size:22px;font-weight:800}
#onboard code{font-size:13px;background:rgba(255,255,255,.08);padding:2px 6px;border-radius:6px;word-break:break-all}
#onboard a{color:#f0a6ff}
#onboard label.ob-check{display:flex;gap:8px;align-items:flex-start;font-size:14px}
#onboard .ob-spin{display:inline-block;width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:ob-spin .8s linear infinite;vertical-align:-2px;margin-right:6px}
@keyframes ob-spin{to{transform:rotate(360deg)}}
@media (--w-md){#onboard .ob-keys{grid-template-columns:1fr}}
`;
let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
}

/** one onboarding card at a time (resolves the previous one's layer) */
let host: HTMLElement | null = null;
let closeLayer: (() => void) | null = null;
/** what Escape / Back does on the card shown now (its own cancel) */
let onEsc: () => void = () => {};
function card(html: string, onClose: () => void): HTMLElement {
  style();
  onEsc = onClose;
  if (!host) {
    host = document.createElement('div');
    host.id = 'onboard';
    document.body.appendChild(host);
    closeLayer = openLayer(host, () => {
      const f = onEsc;
      closeCard();
      f();
    });
  }
  host.innerHTML = `<div class="ob-card" role="dialog" aria-modal="true">${html}</div>`;
  host.querySelector<HTMLElement>('button.main:not([disabled]),input')?.focus();
  return host.querySelector<HTMLElement>('.ob-card')!;
}
function closeCard() {
  host?.remove();
  host = null;
  const c = closeLayer;
  closeLayer = null;
  c?.();
}
const dots = (n: number, of: number) => `<div class="ob-steps" aria-hidden="true">${Array.from({ length: of }, (_, i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>`;

// ---------------- the setup steps (chain.ts calls this when there is something to set up) ----------------
/** set when the player approved the whole setup on the last screen: the email wallet then signs without asking again */
let preApproved = false;

export async function onboardSetup(plan: SetupPlan): Promise<SetupChoice> {
  const steps = 4;
  // a sponsored player's SOL is on its way while they read the first screens and choose a name
  const gift = plan.testNet && sponsorCode() ? sponsorSol(plan) : null;
  // 1. what the wallet and the game key are
  track('onboard', { act: 'explain' });
  await new Promise<void>((resolve, reject) => {
    const el = card(`${dots(0, steps)}
      <h3>${L('กระเป๋าของคุณ กับ กุญแจเกม', 'Your wallet and your game key')}</h3>
      <div class="ob-keys">
        <div class="ob-key"><span class="ic">👛</span><b>${L('กระเป๋าหลัก', 'Your wallet')}</b><span>${L('เป็นเจ้าของบัญชีเกม ฮีโร่ และเมืองของคุณ ใช้อนุมัติแค่ตอนตั้งค่า', 'Owns your game account, heroes and town. Used only to approve the setup.')}</span></div>
        <div class="ob-key"><span class="ic">🔑</span><b>${L('กุญแจเกม', 'Game key')}</b><span>${L('กุญแจเล็กๆ ในเบราว์เซอร์นี้ เซ็นทุกการเล่นให้คุณ จึงไม่มีป๊อปอัประหว่างเล่น ย้ายเงินของคุณไม่ได้', 'A small key kept in this browser. It signs your moves for you, so no popups while you play. It can never move your funds.')}</span></div>
      </div>
      <ul>
        <li>${L(`อนุมัติครั้งเดียว กุญแจเกมใช้ได้ ${plan.sessionDays} วัน แล้วอนุมัติต่ออีกครั้งเดียว`, `Approve once: the game key works for ${plan.sessionDays} days, then one approval renews it.`)}</li>
        <li>${L('ไฟต์และการเล่นทุกอย่างบน rollup ส่วนตัวของ MagicBlock ไม่เสียค่าธรรมเนียม (0 SOL)', 'Fights and everything you do in the game run on MagicBlock’s private rollup at no fee (0 SOL).')}</li>
        <li>${L('ล้างข้อมูลเบราว์เซอร์หรือเปลี่ยนเครื่อง? ไม่เป็นไร บัญชีอยู่บนเชน แค่เชื่อมต่อกระเป๋าเดิมแล้วอนุมัติกุญแจใหม่', 'Cleared your browser or changed device? Your accounts stay on chain: connect the same wallet and approve a new key.')}</li>
      </ul>
      <div class="ob-row"><button data-o="cancel">${L('ยกเลิก', 'Cancel')}</button><button class="main" data-o="next">${L('เข้าใจแล้ว', 'Got it')}</button></div>`, () => reject(new C.SetupCancelled('cancelled')));
    el.addEventListener('click', (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
      if (o === 'next') resolve();
      else if (o === 'cancel') { closeCard(); reject(new C.SetupCancelled('cancelled')); }
    });
  });
  // 2. the name (claimed in the same approval)
  let name: string | undefined;
  if (!plan.named) {
    track('onboard', { act: 'name' });
    name = await new Promise<string | undefined>((resolve, reject) => {
      const el = card(`${dots(1, steps)}
        <h3>✨ ${L('ตั้งชื่อของคุณ', 'Choose your name')}</h3>
        <p>${L('ขึ้นกระดานผู้นำและให้ผู้เล่นที่เจอผีของคุณเห็น ระบบเติม #แท็ก 4 หลักให้ไม่ซ้ำใคร ตั้งได้ครั้งเดียว', 'It shows on the leaderboard and to players who meet your ghost. A 4-digit #tag makes it yours alone. You choose it once.')}</p>
        <input id="ob-name" maxlength="${C.NAME_CHARS}" autocomplete="off" spellcheck="false" placeholder="${L('ชื่อ', 'Name')}" aria-label="${L('ชื่อ', 'Name')}">
        <div class="ob-err" role="alert"></div>
        <div class="ob-row"><button data-o="skip">${L('ไว้ทีหลัง', 'Later')}</button><button class="main" data-o="next" disabled>${L('ต่อไป', 'Next')}</button></div>`, () => reject(new C.SetupCancelled('cancelled')));
      const input = el.querySelector<HTMLInputElement>('#ob-name')!;
      const err = el.querySelector<HTMLElement>('.ob-err')!;
      const next = el.querySelector<HTMLButtonElement>('[data-o="next"]')!;
      input.addEventListener('input', () => {
        const w = C.nameProblem(input.value);
        err.textContent = w && w !== 'empty' ? w : '';
        next.disabled = !!w;
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !next.disabled) next.click(); });
      el.addEventListener('click', (e) => {
        const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
        if (o === 'next' && !next.disabled) resolve(input.value);
        else if (o === 'skip') resolve(undefined);
      });
    });
  }
  // 3. the SOL: enough for the setup? The faucet panel when short
  const base = plan.price({ name: !!name, storage: false });
  const full = plan.price({ name: !!name, storage: true });
  const have = await fundStep(plan, base.need, full.need, steps, gift);
  const storage = plan.storageMissing && have >= full.need;
  const cost = storage ? full : base;
  const paid = !!gift && have >= full.need && (await gift);
  // 4. one approval for everything
  track('onboard', { act: 'approve' });
  await new Promise<void>((resolve, reject) => {
    const el = card(`${dots(3, steps)}
      <h3>${L('อนุมัติครั้งเดียว แล้วเล่นได้เลย', 'One approval, then play')}</h3>
      <div class="ob-box"><ul>
        ${plan.fresh ? `<li>${L('บัญชีซีซันของคุณ', 'Your season account')}</li>` : ''}
        <li>${L('เมือง และหอคอยของคุณ (บันทึกฮีโร่ทุกตัวที่เล่น)', 'Your town and your Tower (the Hero Book of every hero you play)')}</li>
        ${name ? `<li>${L('ชื่อ', 'Your name')} <b>${esc(name)}</b>#????</li>` : ''}
        ${storage ? `<li>${L('พื้นที่ไฟต์และอุปกรณ์หอคอย (ไม่ต้องอนุมัติอีกตอนปีนหอคอยครั้งแรก)', 'Tower fight and equipment storage (no extra approval before your first Tower climb)')}</li>` : ''}
        <li>${L(`กุญแจเกมของเบราว์เซอร์นี้ ${plan.sessionDays} วัน`, `This browser's game key for ${plan.sessionDays} days`)}</li>
      </ul></div>
      <p>${L('ค่าเก็บข้อมูลบนเชน', 'On-chain storage rent')}: <b>${sol(cost.total)} SOL</b> <span class="ob-note">${L('(ส่วนหนึ่งได้คืนตอนจบซีซัน)', '(part of it comes back at season end)')}</span>${paid ? `<br><span class="ob-ok">✓ ${L('เราออก SOL ทดสอบให้แล้ว คุณไม่ต้องจ่ายอะไร', 'We sent you the test SOL for this: you pay nothing')}</span>` : ''}</p>
      <p class="ob-note">${L('กระเป๋าจะขออนุมัติครั้งเดียวสำหรับทั้งหมด ถ้าเครือข่ายช้ามาก อาจขออีกครั้งเฉพาะกุญแจเกม', 'Your wallet asks once for all of it. If the network is very slow it may ask once more, for the game key only.')}</p>
      <div class="ob-row"><button data-o="cancel">${L('ยกเลิก', 'Cancel')}</button><button class="main" data-o="go">${L('อนุมัติและเริ่มเล่น', 'Approve and play')}</button></div>`, () => reject(new C.SetupCancelled('cancelled')));
    el.addEventListener('click', (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
      if (o === 'go') { preApproved = true; closeCard(); resolve(); }
      else if (o === 'cancel') { closeCard(); reject(new C.SetupCancelled('cancelled')); }
    });
  });
  return { name, storage };
}

/** our server's SOL for this setup: true when the wallet has been filled, or will be in a moment */
async function sponsorSol(plan: SetupPlan): Promise<boolean> {
  const full = plan.price({ name: !plan.named, storage: true }).need;
  const have = await C.chainOwnerBalance().catch(() => null);
  if (have !== null && have >= full) return false; // nothing to ask for
  const ok = await askSponsor(plan.wallet);
  track('onboard', { act: ok ? 'sponsored' : 'sponsor_no' });
  return ok;
}
/** wait for the sponsored SOL to show in the wallet; the last balance read (null: never read) */
async function waitSponsor(gift: Promise<boolean>, full: number, steps: number): Promise<number | null> {
  let have: number | null = null;
  let stop = false;
  const cancelled = new Promise<never>((_, reject) => {
    const cancel = () => { stop = true; reject(new C.SetupCancelled('cancelled')); };
    const el = card(`${dots(2, steps)}
      <h3>${L('กำลังเตรียม SOL ทดสอบให้คุณ', 'Preparing your test SOL')}</h3>
      <div class="ob-box" aria-live="polite"><span class="ob-spin" aria-hidden="true"></span>${L('เราออกให้ ไม่ต้องทำอะไร ใช้เวลาไม่กี่วินาที', 'It is on us. Nothing to do: this takes a few seconds')}</div>
      <div class="ob-row"><button data-o="cancel">${L('ยกเลิก', 'Cancel')}</button></div>`, cancel);
    el.querySelector('[data-o="cancel"]')!.addEventListener('click', () => { closeCard(); cancel(); });
  });
  const arrive = async () => {
    if (!(await gift)) return C.chainOwnerBalance().catch(() => null);
    for (let i = 0; i < 12 && !stop; i++) {
      have = await C.chainOwnerBalance().catch(() => have);
      if (have !== null && have >= full) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return have;
  };
  return Promise.race([arrive(), cancelled]);
}

/** The SOL check; the faucet panel while the wallet holds less than `need`. Resolves with the balance. */
async function fundStep(plan: SetupPlan, need: number, full: number, steps: number, gift: Promise<boolean> | null): Promise<number> {
  let first = await C.chainOwnerBalance().catch(() => null);
  if (gift && (first === null || first < full)) first = (await waitSponsor(gift, full, steps)) ?? first;
  if (first !== null && first >= need) return first;
  track('onboard', { act: 'fund' });
  return new Promise<number>((resolve, reject) => {
    const ask = faucetAsk(full);
    const el = card(`${dots(2, steps)}
      <h3>${L('เติม SOL ทดสอบ (ครั้งเดียว)', 'Get test SOL (once)')}</h3>
      <p>${L('การสร้างบัญชีเกมบนเชนต้องใช้ SOL เป็นค่าเก็บข้อมูลครั้งแรกเท่านั้น หลังจากนั้นการเล่นทุกอย่างไม่เสีย SOL', 'Making your game accounts on chain needs a little SOL once, for storage rent. After that, playing costs 0 SOL.')}</p>
      ${plan.testNet ? `<ol class="ob-box">
        <li>${L('คัดลอกที่อยู่กระเป๋า', 'Copy your wallet address')}: <code>${esc(plan.wallet)}</code> <button data-o="copy">${L('คัดลอก', 'Copy')}</button></li>
        <li>${L('เปิด', 'Open')} <a href="${C.FAUCET_URL}" target="_blank" rel="noopener">faucet.solana.com</a> ${L('เลือก Devnet วางที่อยู่ ขอ', 'choose Devnet, paste the address, ask for')} <b>${ask} SOL</b></li>
        <li>${L('กลับมาที่แท็บนี้ เกมตรวจยอดให้เอง', 'Come back to this tab: the game checks by itself')}</li>
      </ol>
      <p class="ob-note">${L(`ขั้นต่ำ ${fmt(need)} SOL · แนะนำ ${fmt(full)} SOL เพื่อสร้างพื้นที่หอคอยในการอนุมัติเดียวกัน`, `At least ${fmt(need)} SOL · ${fmt(full)} SOL also makes your Tower storage in the same approval`)}</p>` : `<p>${L(`ต้องมีอย่างน้อย ${fmt(need)} SOL ในกระเป๋านี้`, `This wallet needs at least ${fmt(need)} SOL.`)} <code>${esc(short(plan.wallet))}</code></p>`}
      <div class="ob-box" aria-live="polite"><span class="ob-stat"></span></div>
      <div class="ob-row"><button data-o="cancel">${L('ยกเลิก', 'Cancel')}</button><button data-o="done">${L('เติมแล้ว ตรวจเลย', 'Done, check now')}</button><button class="main" data-o="next" disabled>${L('ต่อไป', 'Continue')}</button></div>`, () => { poll.stop(); reject(new C.SetupCancelled('cancelled')); });
    const stat = el.querySelector<HTMLElement>('.ob-stat')!;
    const next = el.querySelector<HTMLButtonElement>('[data-o="next"]')!;
    const show = (s: PollState) => {
      const h = s.have === null ? '…' : `${fmt(s.have)} SOL`;
      const nextIn = s.nextAt ? Math.max(1, Math.round((s.nextAt - Date.now()) / 1000)) : 0;
      stat.innerHTML = s.status === 'checking' ? `<span class="ob-spin" aria-hidden="true"></span>${L('กำลังตรวจยอด…', 'Checking your balance…')}`
        : s.status === 'enough' ? `<span class="ob-ok">✓ ${L(`มี ${h} พอแล้ว`, `${h}: enough`)}</span>`
        : s.status === 'error' ? `${L('ตรวจยอดไม่ได้ตอนนี้ จะลองใหม่เอง', 'Could not check right now: trying again by itself')}${s.error === 'rate limited' ? L(' (เครือข่ายขอให้ช้าลง)', ' (the network asked us to slow down)') : ''}`
        : s.status === 'paused' ? L('หยุดตรวจอัตโนมัติแล้ว กด "เติมแล้ว ตรวจเลย"', 'Automatic checks stopped: press "Done, check now"')
        : `${L('ตอนนี้มี', 'You have')} ${h} · ${L('ต้องการ', 'need')} ${fmt(s.need)} SOL${nextIn ? ` · ${L(`ตรวจอีกครั้งใน ${nextIn} วิ`, `next check in ${nextIn} s`)}` : ''}`;
      next.disabled = s.status !== 'enough';
      if (s.status === 'enough' && !el.dataset.auto) {
        // enough: carry on by itself after a moment (the button does it at once)
        el.dataset.auto = '1';
        setTimeout(() => { if (host?.contains(el)) next.click(); }, 1200);
      }
    };
    const poll = startBalancePoll(need, browserPollDeps(async () => (await C.chainOwnerBalance()) ?? 0), show);
    const tick = setInterval(() => show(poll.state()), 1000);
    el.addEventListener('click', (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
      if (o === 'done') void poll.check(true);
      else if (o === 'copy') void navigator.clipboard?.writeText(plan.wallet).catch(() => {});
      else if (o === 'next' && !next.disabled) { clearInterval(tick); poll.stop(); resolve(poll.state().have ?? need); }
      else if (o === 'cancel') { clearInterval(tick); poll.stop(); closeCard(); reject(new C.SetupCancelled('cancelled')); }
    });
  });
}

// ---------------- the email wallet's login (Privy) ----------------
export function emailLogin(api: EmailLogin): Promise<void> {
  track('onboard', { act: 'login', kind: 'privy' });
  return new Promise((resolve, reject) => {
    let email = '';
    const ask = (err = '') => {
      const el = card(`<h3>${L('เข้าสู่ระบบด้วยอีเมลหรือ Google', 'Log in with email or Google')}</h3>
        <p class="ob-note">${L('สร้างกระเป๋า Solana ให้อัตโนมัติ ไม่ต้องติดตั้งอะไร', 'A Solana wallet is made for you. Nothing to install.')}</p>
        <button data-o="google">G&nbsp; ${L('ใช้ Google', 'Continue with Google')}</button>
        <input id="ob-mail" type="email" autocomplete="email" placeholder="you@example.com" aria-label="${L('อีเมล', 'Email')}" value="${esc(email)}">
        <div class="ob-err" role="alert">${esc(err)}</div>
        <div class="ob-row"><button data-o="cancel">${L('ยกเลิก', 'Cancel')}</button><button class="main" data-o="send">${L('ส่งรหัสทางอีเมล', 'Email me a code')}</button></div>`, () => reject(new Error('login closed')));
      const input = el.querySelector<HTMLInputElement>('#ob-mail')!;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector<HTMLElement>('[data-o="send"]')?.click(); });
      el.onclick = async (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-o]');
        const o = b?.dataset.o;
        if (o === 'cancel') { closeCard(); reject(new Error('login closed')); }
        else if (o === 'google') { b!.disabled = true; await api.google().catch((x) => ask((x as Error).message)); }
        else if (o === 'send') {
          email = input.value.trim();
          if (!/^\S+@\S+\.\S+$/.test(email)) return ask(L('อีเมลไม่ถูกต้อง', 'That email does not look right'));
          b!.disabled = true;
          try { await api.sendCode(email); code(); } catch (x) { ask((x as Error).message); }
        }
      };
    };
    const code = (err = '') => {
      const el = card(`<h3>${L('ใส่รหัสจากอีเมล', 'Enter the code from your email')}</h3>
        <p class="ob-note">${L('ส่งไปที่', 'Sent to')} ${esc(email)}</p>
        <input id="ob-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="${L('รหัส', 'Code')}">
        <div class="ob-err" role="alert">${esc(err)}</div>
        <div class="ob-row"><button data-o="back">${L('กลับ', 'Back')}</button><button class="main" data-o="verify">${L('เข้าสู่ระบบ', 'Log in')}</button></div>`, () => reject(new Error('login closed')));
      const input = el.querySelector<HTMLInputElement>('#ob-code')!;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector<HTMLElement>('[data-o="verify"]')?.click(); });
      el.onclick = async (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-o]');
        if (b?.dataset.o === 'back') return ask();
        if (b?.dataset.o !== 'verify') return;
        b.disabled = true;
        try { await api.verify(email, input.value.trim()); closeCard(); resolve(); } catch (x) { code((x as Error).message); }
      };
    };
    ask();
  });
}

// ---------------- the game's approval screen for a wallet with no popup (Privy) ----------------
export function confirmOwner(what: string, n: number): Promise<void> {
  // the onboarding's last screen was this approval: no second question
  if (preApproved) { preApproved = false; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const el = card(`<h3>🔏 ${L('อนุมัติด้วยกระเป๋าอีเมลของคุณ', 'Approve with your email wallet')}</h3>
      <div class="ob-box">${esc(what || L('ธุรกรรมของเกม', 'A game transaction'))}</div>
      <p class="ob-note">${L(`เซ็น ${n} ธุรกรรม ไม่มีการโอน SOL ออกนอกบัญชีเกมของคุณ`, `Signs ${n} transaction${n > 1 ? 's' : ''}. No SOL goes anywhere but your own game accounts.`)}</p>
      <div class="ob-row"><button data-o="no">${L('ไม่อนุมัติ', 'Reject')}</button><button class="main" data-o="yes">${L('อนุมัติ', 'Approve')}</button></div>`, () => reject(new Error('User rejected the request')));
    el.onclick = (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
      if (o === 'yes') { closeCard(); resolve(); }
      else if (o === 'no') { closeCard(); reject(new Error('User rejected the request')); }
    };
  });
}
