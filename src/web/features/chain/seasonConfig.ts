/**
 * The season the game plays is `Config.current_season` on chain (docs/design/SEASON-ADMIN.md), never a file:
 * /chain.json only says WHERE the game is (RPC, TEE, program). This module reads the Config and a GameSeason (the same
 * parsers serve /admin) and says what a client may do in that season. Pure, no RPC: chain.ts does the reads.
 */
import { PublicKey } from '@solana/web3.js';
import { sha256 } from '@noble/hashes/sha256';

export const SEASON_STATES = ['Draft', 'Scheduled', 'Active', 'Paused', 'Ended', 'Cancelled'] as const;
export const S = { DRAFT: 0, SCHEDULED: 1, ACTIVE: 2, PAUSED: 3, ENDED: 4, CANCELLED: 5 } as const;

export interface ConfigView { admin: PublicKey; pending: PublicKey; operator: PublicKey; current: number; next: number; count: number; notice: number }
export interface SeasonRow { id: number; legacy: boolean; state: number; start: number; end: number; sim: number; layout: number; tower: number; activated: number; paused: number; ended: number; pausedSecs: number; admin: PublicKey }

/** Anchor's account discriminator: sha256("account:<Name>")[0..8] */
export const accountDisc = (name: string) => sha256(new TextEncoder().encode(`account:${name}`)).slice(0, 8);
const DISC = { config: accountDisc('Config'), season: accountDisc('GameSeason'), legacy: accountDisc('Season') };
const hasDisc = (d: Uint8Array, disc: Uint8Array) => d.length >= 8 && disc.every((x, i) => d[i] === x);
export const isConfig = (d: Uint8Array) => hasDisc(d, DISC.config) && d.length >= 12 + 116;
export const isGameSeason = (d: Uint8Array) => hasDisc(d, DISC.season) && d.length >= 8 + 32 + 4 + 8 + 8 + 32 + 48;
export const isLegacySeason = (d: Uint8Array) => hasDisc(d, DISC.legacy) && d.length >= 60;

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
export function readLegacySeason(d: Uint8Array): SeasonRow {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), q = (o: number) => Number(v.getBigInt64(o, true));
  return { admin: new PublicKey(d.subarray(8, 40)), id: v.getUint32(40, true), legacy: true, start: q(44), end: q(52), state: -1, sim: 0, layout: 0, tower: 0, activated: 0, paused: 0, ended: 0, pausedSecs: 0 };
}

/**
 * What the season the Config names allows a client (mirrors season.rs check_active and init_player; the program decides):
 * - `active`: play;
 * - `paused`: connect and look; new actions are refused (SeasonPaused) until the admin resumes; callbacks, retries and
 *   climbs in progress still land;
 * - `over`: Ended, or Active / Paused past its end: no new account, no new action; a run already ended may still be
 *   archived (finish_run has no season check);
 * - `none`: the Config names no season yet; `noconfig`: no Config on this program; `bad`: the account is not a
 *   GameSeason (or not the id the Config names): never guessed around.
 */
export type SeasonPhase = 'active' | 'paused' | 'over' | 'none' | 'noconfig' | 'bad';
export function seasonPhase(cfg: ConfigView | null, s: SeasonRow | null, now: number): SeasonPhase {
  if (!cfg) return 'noconfig';
  if (cfg.current === 0) return 'none';
  if (!s || s.legacy || s.id !== cfg.current) return 'bad';
  if (s.state === S.ACTIVE || s.state === S.PAUSED) {
    if (now >= s.end) return 'over';
    // (Active before its start is only this browser's clock: activation moves an early start to then)
    return s.state === S.PAUSED ? 'paused' : 'active';
  }
  if (s.state === S.ENDED) return 'over';
  return 'bad'; // the Config's current season is never Draft / Scheduled / Cancelled
}
/** a wallet with no account in this season may make one (init_player: never once over) */
export const canJoin = (p: SeasonPhase) => p === 'active' || p === 'paused';
/** the client may connect at all: a season it can join, or one that is over where the wallet already plays */
export const canConnect = (p: SeasonPhase, hasPlayer: boolean) => canJoin(p) || (p === 'over' && hasPlayer);
