// /admin → Seasons: the on-chain season lifecycle (docs/design/SEASON-ADMIN.md). Loaded only when the tab opens (it
// brings @solana/web3.js). Reads the program's Config and seasons; with Phantom connected it shows the wallet's role
// as the PROGRAM sees it (Config.admin / Config.operator) and offers that role's lifecycle calls, each with a
// preview (instruction, accounts, arguments) to confirm before the wallet signs.
//
// Security: none of this screen is. The program checks every signer and state on chain (season.rs); a button that is
// shown or hidden here only saves a failed transaction. The Game Admin creates and sets up a season here too
// (seasonSetup.ts: the committed secret, the accounts, the TEE hand-over, the start).
// Buffer for web3.js and the instruction data, before @solana/web3.js (the game page gets it from chain.ts)
import '../features/chain/chainPolyfill';
import { baseConnection, confirmPolling } from '../features/chain/rpcFallback';
import { PublicKey, Transaction, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { esc } from '../ui/html';
import { addPoolShards, MAX_SHARDS, POOL_SEATS, readPoolShards, readSetupForm, runSetup, setupCardHTML, type SetupCtx, type SetupPhantom } from './seasonSetup';
import { isConfig, isGameSeason, isLegacySeason, readConfig, readGameSeason, readLegacySeason, S, SEASON_STATES as STATES, type ConfigView, type SeasonRow } from '../features/chain/seasonConfig';

interface Phantom extends SetupPhantom {
  publicKey?: PublicKey;
  connect(): Promise<{ publicKey: PublicKey }>;
  signTransaction(tx: Transaction): Promise<Transaction>;
}
interface Net { rpc: string; program: string; mode?: string; tee?: string; validator?: string }

const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');

const enc = (s: string) => new TextEncoder().encode(s);
const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const i64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(n), true); return b; };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function disc(kind: 'global' | 'account', name: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc(`${kind}:${name}`))).slice(0, 8);
}
const when = (t: number) => (t ? new Date(t * 1000).toLocaleString() : '–');
const short = (k: PublicKey | string) => { const s = String(k); return `${s.slice(0, 4)}…${s.slice(-4)}`; };

export type { ConfigView, SeasonRow } from '../features/chain/seasonConfig';
export { readConfig, readGameSeason } from '../features/chain/seasonConfig';

/** which calls a role may try, for a season in a state (mirrors season.rs; the program decides) */
export type Role = 'admin' | 'operator' | 'pending' | 'anyone';
export function actionsFor(role: Role, s: SeasonRow, c: ConfigView, now: number): string[] {
  if (s.legacy) return [];
  const isCurrent = c.current === s.id, isNext = c.next === s.id;
  const out: string[] = [];
  const due = now >= s.end;
  if (role === 'admin') {
    if (s.state === S.DRAFT) out.push('schedule_season', 'cancel_season');
    if (s.state === S.SCHEDULED) out.push('unschedule_season', 'cancel_season', 'set_season_end');
    if (isCurrent && s.state === S.ACTIVE) out.push('pause_season', 'set_season_end', 'end_season');
    if (isCurrent && s.state === S.PAUSED) out.push('resume_season', 'set_season_end', 'end_season');
  }
  if (role === 'operator' && isCurrent && s.state === S.ACTIVE) out.push('pause_season');
  // the crank: anyone, once the time came (the admin may start the queued season early, after the current one ended)
  if (isNext && s.state === S.SCHEDULED && (now >= s.start || role === 'admin')) out.push('activate_season');
  if (isCurrent && (s.state === S.ACTIVE || s.state === S.PAUSED) && due && !out.includes('end_season')) out.push('end_season');
  return out;
}

/** settings: who may change what (docs/design/SEASON-ADMIN.md "Settings") */
const SETTINGS: [string, string, string][] = [
  ['Season start / end (Draft)', 'Game Admin', 'edit_season, before scheduling'],
  ['Season end (Scheduled / running)', 'Game Admin', `set_season_end: later at any time, earlier only with the Config's notice`],
  ['Pause', 'Game Admin or TEE Operator', 'pause_season (current season)'],
  ['Resume / end early / cancel', 'Game Admin', 'resume_season / end_season / cancel_season'],
  ['Start the queued season, end a season whose time came', 'Anyone (the crank)', 'activate_season / end_season'],
  ['TEE Operator, Game Admin hand-over', 'Game Admin (2 steps for the admin)', 'set_operator / propose_admin + accept_admin'],
  ['Season metadata hash', 'Game Admin', 'set_season_metadata'],
  ['Minimum notice for an earlier end', 'Upgrade authority, once', 'init_config (no setter yet)'],
  ['Fight and run rules, SIM_VERSION, layouts, rewards, pool seats, VRF timeouts', 'Upgrade only', 'a new program build (pinned per season at activation)'],
];

let phantom: Phantom | null = null;
let wallet: PublicKey | null = null;
let net: Net | null = null;
let status = '';

async function loadNet(): Promise<Net> {
  const local = new URLSearchParams(location.search).get('net') === 'local';
  const r = await fetch(local ? '/chain-local.json' : '/chain.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('no chain config');
  return (await r.json()) as Net;
}

async function snapshot() {
  net ??= await loadNet();
  const program = new PublicKey(net.program), c = baseConnection(net);
  const pda = (...s: Uint8Array[]) => PublicKey.findProgramAddressSync(s, program)[0];
  const config = pda(enc('config'));
  const programData = PublicKey.findProgramAddressSync([program.toBytes()], LOADER)[0];
  const [cfgAcc, pdAcc] = await c.getMultipleAccountsInfo([config, programData]);
  let upgradeAuthority: PublicKey | null = null;
  if (pdAcc && pdAcc.data[12] === 1) upgradeAuthority = new PublicKey(pdAcc.data.subarray(13, 45));
  const cfg = cfgAcc && isConfig(new Uint8Array(cfgAcc.data)) ? readConfig(new Uint8Array(cfgAcc.data)) : null;
  const ids = new Set<number>();
  if (cfg) for (let i = Math.max(1, cfg.count - 9); i <= cfg.count; i++) ids.add(i);
  const list = [...ids].sort((a, b) => b - a);
  const accs = await c.getMultipleAccountsInfo(list.map((id) => pda(enc('season'), u32(id))));
  const rows: SeasonRow[] = [];
  accs.forEach((a) => {
    if (!a) return;
    const d = new Uint8Array(a.data);
    if (isGameSeason(d)) rows.push(readGameSeason(d));
    else if (isLegacySeason(d)) rows.push(readLegacySeason(d));
  });
  return { c, program, pda, config, cfg, rows, upgradeAuthority, now: Math.floor(Date.now() / 1000) };
}
type Snap = Awaited<ReturnType<typeof snapshot>>;

function roleOf(cfg: ConfigView | null): Role {
  if (!cfg || !wallet) return 'anyone';
  if (wallet.equals(cfg.admin)) return 'admin';
  if (wallet.equals(cfg.operator)) return 'operator';
  if (wallet.equals(cfg.pending)) return 'pending';
  return 'anyone';
}

/** the instruction for one lifecycle call (account order = season.rs Accounts) */
async function buildIx(s: Snap, name: string, id: number, endTs?: number): Promise<{ ix: TransactionInstruction; args: string }> {
  const me = wallet!, seasonPda = (n: number) => s.pda(enc('season'), u32(n));
  const W = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true });
  const R = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });
  const signer: AccountMeta = { pubkey: me, isSigner: true, isWritable: false };
  let keys: AccountMeta[] = [signer, W(s.config), W(seasonPda(id))];
  let data: Uint8Array[] = [], args = '';
  if (name === 'set_season_end') {
    data = [i64(endTs!)];
    args = `end_ts ${endTs} (${when(endTs!)})`;
  }
  if (name === 'activate_season') {
    const cur = s.cfg!.current;
    keys = [signer, W(s.config), W(seasonPda(id)), cur ? W(seasonPda(cur)) : R(s.program),
      R(s.pda(enc('season_secret'), u32(id))), R(s.pda(enc('ranking'), u32(id))), R(s.pda(enc('pool'), u32(id), new Uint8Array([0, 0]))),
      R(s.pda(enc('monument'), u32(id))), R(s.pda(enc('tboard'), u32(id)))];
  }
  if (name === 'accept_admin') keys = [signer, W(s.config)];
  const ix = new TransactionInstruction({ programId: s.program, keys, data: Buffer.from(cat(await disc('global', name), ...data)) });
  return { ix, args };
}

function preview(name: string, id: number, ix: TransactionInstruction, args: string) {
  return `<section class="card seasons-preview"><h2>Confirm: ${esc(name)} · season ${id}</h2>
    <p class="note">The wallet shows this transaction next. The program checks the signer and the season's state; if it refuses, nothing changes.</p>
    <table><tbody><tr><th>Program</th><td><code>${esc(ix.programId.toBase58())}</code></td></tr>
    <tr><th>Instruction</th><td><code>${esc(name)}</code></td></tr>
    ${args ? `<tr><th>Arguments</th><td>${esc(args)}</td></tr>` : ''}
    ${ix.keys.map((k, i) => `<tr><th>Account ${i}</th><td><code>${esc(k.pubkey.toBase58())}</code> ${k.isSigner ? '· signer' : ''}${k.isWritable ? ' · writable' : ''}</td></tr>`).join('')}
    </tbody></table>
    <p><button data-season-go>Sign and send</button> <button data-season-cancel>Cancel</button></p></section>`;
}

export async function seasonsTab(rerender: (html: string) => void): Promise<string> {
  const s = await snapshot();
  const role = roleOf(s.cfg);
  const roleText = { admin: 'Game Admin', operator: 'TEE Operator', pending: 'proposed Game Admin (not yet accepted)', anyone: 'no role (anyone: only the crank)' }[role];
  const isUpgrade = !!(wallet && s.upgradeAuthority?.equals(wallet));
  const rows = s.rows.map((r) => {
    const acts = s.cfg ? actionsFor(role, r, s.cfg, s.now) : [];
    const tag = r.legacy ? 'Legacy (before the Config): not playable' : STATES[r.state] ?? `state ${r.state}`;
    const mark = s.cfg && s.cfg.current === r.id ? ' · current' : s.cfg && s.cfg.next === r.id ? ' · next' : '';
    return `<tr><td>${r.id}</td><td>${esc(tag + mark)}</td><td>${when(r.start)}</td><td>${when(r.end)}</td>
      <td>${r.legacy ? '–' : `sim ${r.sim} · layout ${r.layout} · tower ${r.tower}`}</td><td>${r.legacy ? '–' : `${when(r.activated)}${r.pausedSecs ? ` · paused ${Math.round(r.pausedSecs / 60)} min` : ''}`}</td>
      <td>${acts.map((a) => `<button data-season-act="${a}" data-id="${r.id}">${esc(a.replace('_season', '').replace('_', ' '))}</button>`).join(' ')}
        ${role === 'admin' && !r.legacy && (r.state === S.ACTIVE || r.state === S.PAUSED || r.state === S.SCHEDULED) ? `<button data-season-shards="${r.id}">pool shards</button>` : ''}</td></tr>`;
  });
  const html = `<section class="card"><h2>Seasons on chain</h2>
    <p class="note">${esc(net!.rpc)} · program <code>${esc(net!.program)}</code>. The program enforces every rule below; this screen only reads it and offers the calls your wallet's role may make.</p>
    ${!s.cfg ? `<p class="err">No Config yet: the program's upgrade authority makes it once (init_config). Until then no season can be created or played.</p>` : `
    <section class="tiles">
      <div><span>Current season</span><b>${s.cfg.current || '–'}</b></div><div><span>Next (queued)</span><b>${s.cfg.next || '–'}</b></div>
      <div><span>Seasons made</span><b>${s.cfg.count}</b></div><div><span>Notice for an earlier end</span><b>${Math.round(s.cfg.notice / 3600)} h</b></div>
    </section>
    <table><tbody><tr><th>Game Admin</th><td><code>${esc(s.cfg.admin.toBase58())}</code></td></tr>
    <tr><th>Proposed admin</th><td>${s.cfg.pending.equals(PublicKey.default) ? '–' : `<code>${esc(s.cfg.pending.toBase58())}</code>`}</td></tr>
    <tr><th>TEE Operator</th><td><code>${esc(s.cfg.operator.toBase58())}</code></td></tr>
    <tr><th>Upgrade authority</th><td>${s.upgradeAuthority ? `<code>${esc(s.upgradeAuthority.toBase58())}</code>` : 'none (not upgradeable)'}</td></tr></tbody></table>`}
    <p>${wallet ? `Wallet <code>${esc(short(wallet))}</code>: <b>${esc(roleText)}</b>${isUpgrade ? ' · also the upgrade authority (keep them apart: the upgrade key should not run seasons)' : ''}` : '<button data-season-connect>Connect Phantom</button>'}
      ${role === 'pending' ? ' <button data-season-act="accept_admin" data-id="0">Accept the admin role</button>' : ''}</p>
    <p class="note">${esc(status)}</p>
    </section>
    <section class="card"><h2>Seasons</h2>
    ${rows.length ? `<table><thead><tr><th>Id</th><th>State</th><th>Start</th><th>End</th><th>Pinned at activation</th><th>Started</th><th>Calls</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="note">No season yet.</p>'}
    ${role === 'admin' && s.cfg ? '' : '<p class="note">The Game Admin creates and sets up seasons here (connect that wallet).</p>'}
    <div data-season-slot></div></section>
    ${role === 'admin' && s.cfg ? setupCardHTML(s.cfg, s.rows, s.now) : ''}
    <section class="card"><h2>Who may change what</h2>
    <table><thead><tr><th>Setting</th><th>Who</th><th>How</th></tr></thead><tbody>${SETTINGS.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}</tbody></table></section>`;
  // after the caller puts the html on the page (a macrotask: a microtask could run before that)
  setTimeout(() => bind(s, rerender), 0);
  return html;
}

function bind(s: Snap, rerender: (html: string) => void) {
  const again = async () => rerender(await seasonsTab(rerender));
  document.querySelector('[data-season-connect]')?.addEventListener('click', async () => {
    const w = window as unknown as { phantom?: { solana?: Phantom } };
    phantom = w.phantom?.solana ?? null;
    if (!phantom) { status = 'Phantom is not installed in this browser.'; return void again(); }
    wallet = (await phantom.connect()).publicKey;
    status = '';
    void again();
  });
  // more seats: pool shards for a set-up season (seasonSetup.ts addPoolShards)
  document.querySelectorAll<HTMLButtonElement>('[data-season-shards]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.seasonShards);
      const slot = document.querySelector('[data-season-slot]')!;
      const f = await snapshot();
      if (!f.cfg || !wallet || !phantom) return;
      const lines: string[] = [];
      const ctx = (out: HTMLElement): SetupCtx => ({ c: f.c, program: f.program, config: f.config, cfg: f.cfg!, rows: f.rows, net: net!, wallet: wallet!, phantom: phantom!,
        log: (l) => { lines.push(l); out.hidden = false; out.textContent = lines.join('\n'); } });
      slot.innerHTML = `<section class="card"><h2>Pool shards · season ${id}</h2><p class="note">Reading…</p><pre class="setup-log" hidden></pre></section>`;
      const out = slot.querySelector<HTMLElement>('pre')!;
      const have = await readPoolShards(ctx(out), id).catch(() => [] as number[]);
      slot.querySelector('.note')!.innerHTML = `Shards now: <b>${have.length ? have.join(', ') : 'none'}</b> (${have.length * POOL_SEATS} seats; the in-game join fills them). Up to ${MAX_SHARDS} at a time (the program allows 10,922).
        Your wallet approves 3 times (Solana, TEE login, TEE permission); each shard costs its storage rent and delegation.
        <br>Add <input type="number" min="1" max="${Math.max(1, MAX_SHARDS - have.length)}" value="2" data-shards-n> shards <button data-shards-go>Add</button> <button data-shards-cancel>Cancel</button>`;
      slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
      slot.querySelector('[data-shards-cancel]')!.addEventListener('click', () => { slot.innerHTML = ''; });
      slot.querySelector<HTMLButtonElement>('[data-shards-go]')!.addEventListener('click', async (e) => {
        const go = e.currentTarget as HTMLButtonElement;
        const n = Number(slot.querySelector<HTMLInputElement>('[data-shards-n]')!.value);
        if (!Number.isInteger(n) || n < 1) return;
        go.disabled = true;
        try {
          const now = await addPoolShards(ctx(out), id, n);
          status = `Season ${id}: pool shards ${now.join(', ')}.`;
          void again();
        } catch (err) {
          ctx(out).log(`Stopped: ${(err as Error).message}. Press Add again to continue (what is done is skipped).`);
          go.disabled = false;
        }
      });
    }),
  );
  // the Game Admin's new season (or the Draft's continuation): seasonSetup.ts
  document.querySelector<HTMLButtonElement>('[data-setup-go]')?.addEventListener('click', async (e) => {
    const go = e.currentTarget as HTMLButtonElement;
    const card = go.closest('section')!;
    const out = card.querySelector<HTMLElement>('[data-setup-log]')!;
    const lines: string[] = [];
    const log = (l: string) => { lines.push(l); out.hidden = false; out.textContent = lines.join('\n'); };
    go.disabled = true;
    try {
      // read the chain again on every press: a press that stopped part-way may have made the season already (Draft)
      const f = await snapshot();
      if (!f.cfg) throw new Error('no Config');
      const o = readSetupForm(card, f.cfg, f.rows);
      if (typeof o === 'string') { log(o); go.disabled = false; return; }
      if (o.draft) log(`Season ${o.draft.id} is a Draft already: continuing its setup (what is done is skipped).`);
      const id = await runSetup({ c: f.c, program: f.program, config: f.config, cfg: f.cfg, rows: f.rows, net: net!, wallet: wallet!, phantom: phantom!, log }, o);
      status = `Season ${id} set up${o.activate ? ' and started' : ' and scheduled'}.`;
      void again();
    } catch (err) {
      log(`Stopped: ${(err as Error).message}`);
      log('Nothing after this step was sent. Press the button again to continue from here (what is done is skipped).');
      go.disabled = false;
      go.textContent = 'Continue setup';
    }
  });
  document.querySelectorAll<HTMLButtonElement>('[data-season-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      const name = b.dataset.seasonAct!, id = Number(b.dataset.id);
      const slot = document.querySelector('[data-season-slot]')!;
      // a new end: asked on the page (no browser dialog), then the same preview
      if (name === 'set_season_end' && !b.dataset.end) {
        slot.innerHTML = `<section class="card"><h2>New end · season ${id}</h2><p class="note">Later: any time. Earlier: at least the Config's notice from now, and never before now.</p>
          <p><input type="datetime-local" data-season-end> <button data-season-next>Preview</button> <button data-season-cancel>Cancel</button></p></section>`;
        slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
        slot.querySelector('[data-season-cancel]')!.addEventListener('click', () => { slot.innerHTML = ''; });
        slot.querySelector('[data-season-next]')!.addEventListener('click', () => {
          const v = (slot.querySelector('[data-season-end]') as HTMLInputElement).value;
          const t = Math.floor(new Date(v).getTime() / 1000);
          if (!v || !Number.isFinite(t)) return;
          b.dataset.end = String(t);
          b.click();
          delete b.dataset.end;
        });
        return;
      }
      const endTs = b.dataset.end ? Number(b.dataset.end) : undefined;
      const { ix, args } = await buildIx(s, name, id, endTs);
      slot.innerHTML = preview(name, id, ix, args);
      // the confirmation is right under the list: in view, and nothing is sent before "Sign and send"
      slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
      slot.querySelector('[data-season-cancel]')!.addEventListener('click', () => { slot.innerHTML = ''; });
      slot.querySelector('[data-season-go]')!.addEventListener('click', async () => {
        try {
          status = `Sending ${name}…`;
          (slot.querySelector('[data-season-go]') as HTMLButtonElement).disabled = true;
          const tx = new Transaction().add(ix);
          tx.feePayer = wallet!;
          tx.recentBlockhash = (await s.c.getLatestBlockhash('confirmed')).blockhash;
          const signed = await phantom!.signTransaction(tx);
          const sig = await s.c.sendRawTransaction(signed.serialize());
          const r = await confirmPolling(s.c, sig);
          if (r.value.err) throw new Error(`refused · ${JSON.stringify(r.value.err)} · ${sig}`);
          status = `${name} confirmed · ${sig}`;
        } catch (e) {
          const logs = (e as { logs?: string[] }).logs ?? [];
          const code = logs.join('\n').match(/Error Code: (\w+)/)?.[1];
          status = `${name} refused${code ? `: ${code}` : ''} · ${(e as Error).message.slice(0, 200)}`;
        }
        void again();
      });
    }),
  );
}

