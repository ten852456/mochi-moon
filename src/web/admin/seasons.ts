// /admin → Seasons: the on-chain season lifecycle (docs/design/SEASON-ADMIN.md). Loaded only when the tab opens (it
// brings @solana/web3.js). Reads the program's Config and seasons; with Phantom connected it shows the wallet's role
// as the PROGRAM sees it (Config.admin / Config.operator) and offers that role's lifecycle calls, each with a
// preview (instruction, accounts, arguments) to confirm before the wallet signs.
//
// Security: none of this screen is. The program checks every signer and state on chain (season.rs); a button that is
// shown or hidden here only saves a failed transaction. Creating and setting up a season (its committed secret) stays
// a script for now: phase 2.
import { Connection, PublicKey, Transaction, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { esc } from '../ui/html';

interface Phantom {
  publicKey?: PublicKey;
  connect(): Promise<{ publicKey: PublicKey }>;
  signTransaction(tx: Transaction): Promise<Transaction>;
}
interface Net { rpc: string; program: string; season?: number; mode?: string }

const STATES = ['Draft', 'Scheduled', 'Active', 'Paused', 'Ended', 'Cancelled'] as const;
const S = { DRAFT: 0, SCHEDULED: 1, ACTIVE: 2, PAUSED: 3, ENDED: 4, CANCELLED: 5 };
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');

const enc = (s: string) => new TextEncoder().encode(s);
const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const i64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(n), true); return b; };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function disc(kind: 'global' | 'account', name: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc(`${kind}:${name}`))).slice(0, 8);
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const when = (t: number) => (t ? new Date(t * 1000).toLocaleString() : '–');
const short = (k: PublicKey | string) => { const s = String(k); return `${s.slice(0, 4)}…${s.slice(-4)}`; };

export interface ConfigView { admin: PublicKey; pending: PublicKey; operator: PublicKey; current: number; next: number; count: number; notice: number }
export interface SeasonRow { id: number; legacy: boolean; state: number; start: number; end: number; sim: number; layout: number; tower: number; activated: number; paused: number; ended: number; pausedSecs: number; admin: PublicKey }

/** Config (season.rs): disc 8, version u16, bump u8, flags u8, admin, pending_admin, operator, current u32, next u32, count u32, notice i64 */
export function readConfig(d: Uint8Array): ConfigView {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), o = 12;
  return {
    admin: new PublicKey(d.subarray(o, o + 32)), pending: new PublicKey(d.subarray(o + 32, o + 64)), operator: new PublicKey(d.subarray(o + 64, o + 96)),
    current: v.getUint32(o + 96, true), next: v.getUint32(o + 100, true), count: v.getUint32(o + 104, true), notice: Number(v.getBigInt64(o + 108, true)),
  };
}
/** GameSeason: admin, id, start, end, commit[32], version u8, state u8, sim u16, layout u16, tower u16, created, activated, paused, ended, paused_secs (i64) */
export function readGameSeason(d: Uint8Array): SeasonRow {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), q = (o: number) => Number(v.getBigInt64(o, true));
  const o = 8 + 32 + 4 + 8 + 8 + 32;
  return {
    admin: new PublicKey(d.subarray(8, 40)), id: v.getUint32(40, true), legacy: false, start: q(44), end: q(52), state: d[o + 1],
    sim: v.getUint16(o + 2, true), layout: v.getUint16(o + 4, true), tower: v.getUint16(o + 6, true), activated: q(o + 16), paused: q(o + 24), ended: q(o + 32), pausedSecs: q(o + 40),
  };
}
/** the old Season (before the Config): admin, id, start, end, commit. Never playable again; still wound up. */
function readLegacy(d: Uint8Array): SeasonRow {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), q = (o: number) => Number(v.getBigInt64(o, true));
  return { admin: new PublicKey(d.subarray(8, 40)), id: v.getUint32(40, true), legacy: true, start: q(44), end: q(52), state: -1, sim: 0, layout: 0, tower: 0, activated: 0, paused: 0, ended: 0, pausedSecs: 0 };
}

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
  const program = new PublicKey(net.program), c = new Connection(net.rpc, 'confirmed');
  const pda = (...s: Uint8Array[]) => PublicKey.findProgramAddressSync(s, program)[0];
  const config = pda(enc('config'));
  const programData = PublicKey.findProgramAddressSync([program.toBytes()], LOADER)[0];
  const [cfgAcc, pdAcc] = await c.getMultipleAccountsInfo([config, programData]);
  let upgradeAuthority: PublicKey | null = null;
  if (pdAcc && pdAcc.data[12] === 1) upgradeAuthority = new PublicKey(pdAcc.data.subarray(13, 45));
  const cfg = cfgAcc ? readConfig(new Uint8Array(cfgAcc.data)) : null;
  const ids = new Set<number>();
  if (cfg) for (let i = Math.max(1, cfg.count - 9); i <= cfg.count; i++) ids.add(i);
  if (net.season) ids.add(net.season);
  const list = [...ids].sort((a, b) => b - a);
  const accs = await c.getMultipleAccountsInfo(list.map((id) => pda(enc('season'), u32(id))));
  const [gs, old] = [await disc('account', 'GameSeason'), await disc('account', 'Season')];
  const rows: SeasonRow[] = [];
  accs.forEach((a) => {
    if (!a) return;
    const d = new Uint8Array(a.data);
    if (sameBytes(d.subarray(0, 8), gs)) rows.push(readGameSeason(d));
    else if (sameBytes(d.subarray(0, 8), old)) rows.push(readLegacy(d));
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
      <td>${acts.map((a) => `<button data-season-act="${a}" data-id="${r.id}">${esc(a.replace('_season', '').replace('_', ' '))}</button>`).join(' ')}</td></tr>`;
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
    <p class="note">Creating and setting up a season (its committed secret, ranking, pool, monument, Tower board) is a script for now.</p></section>
    <section class="card"><h2>Who may change what</h2>
    <table><thead><tr><th>Setting</th><th>Who</th><th>How</th></tr></thead><tbody>${SETTINGS.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}</tbody></table></section>
    <div data-season-slot></div>`;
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
  document.querySelectorAll<HTMLButtonElement>('[data-season-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      const name = b.dataset.seasonAct!, id = Number(b.dataset.id);
      const slot = document.querySelector('[data-season-slot]')!;
      // a new end: asked on the page (no browser dialog), then the same preview
      if (name === 'set_season_end' && !b.dataset.end) {
        slot.innerHTML = `<section class="card"><h2>New end · season ${id}</h2><p class="note">Later: any time. Earlier: at least the Config's notice from now, and never before now.</p>
          <p><input type="datetime-local" data-season-end> <button data-season-next>Preview</button> <button data-season-cancel>Cancel</button></p></section>`;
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
      slot.querySelector('[data-season-cancel]')!.addEventListener('click', () => { slot.innerHTML = ''; });
      slot.querySelector('[data-season-go]')!.addEventListener('click', async () => {
        try {
          status = `Sending ${name}…`;
          const tx = new Transaction().add(ix);
          tx.feePayer = wallet!;
          tx.recentBlockhash = (await s.c.getLatestBlockhash('confirmed')).blockhash;
          const signed = await phantom!.signTransaction(tx);
          const sig = await s.c.sendRawTransaction(signed.serialize());
          await s.c.confirmTransaction(sig, 'confirmed');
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

