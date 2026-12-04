// Chain mode: the live public leaderboard, Scout and replays, read from public chain accounts only (owner decision
// 2026-12-04). Nothing here reads the server, and nothing reads a private account of another player:
// - Ranking (["ranking", season]): public; top 16 by best Ranked score, with that run's wins and losses
// - Card (["card", season, owner]): public; the player's name, best Ranked run and last two FINISHED runs, every day's
//   build and every fight (program src/card.rs). A run reaches it only at finish_run: an unfinished run is not there.
// - Pool shard (["pool", season, shard]): public; the opponents' ghosts, which are finished runs only (archive)
// Byte layouts follow program src/lib.rs (Ranking, Pool) and src/card.rs (Card, RunRec), engine src/ghost.rs (journal).
import { PublicKey } from '@solana/web3.js';
import { SIM_VERSION, simulate } from '../../../sim/combat';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import { SKILLS } from '../../../sim/skills';
import { LINES, type Build, type Line } from '../../../sim/types';
import type { ReplayRecord } from '../../app/api';
import { L } from '../../../shared/i18n';
import type { LbEntry, Leaderboard, Scout } from '../records/meta';
import { buildOf, chainParts } from './chain';

// ---------------- the ghost journal (engine ghost.rs) → a 93-byte engine Build → buildOf ----------------
const MAX_SKILLS = 8;
const PACKED = 7;
const NO_RELIC = 255;
const RELICS_SAME = 0xff;
const HEADER = 4;
const JOURNAL_MAX = 1323;

/** a packed skill (7 bytes, 49 bits) → the engine's 11-byte SkillInst: id, v, mark, star, nb, 3 × (t, e) */
function unpackSkill(b: Uint8Array, o: number, out: Uint8Array, at: number) {
  let x = 0n;
  for (let k = 0; k < PACKED; k++) x |= BigInt(b[o + k]) << BigInt(8 * k);
  const bits = (sh: number, w: number) => Number((x >> BigInt(sh)) & ((1n << BigInt(w)) - 1n));
  out[at] = bits(0, 6);
  out[at + 1] = bits(6, 3);
  out[at + 2] = bits(9, 3);
  out[at + 3] = bits(12, 2);
  out[at + 4] = bits(14, 2);
  for (let j = 0; j < 3; j++) {
    out[at + 5 + 2 * j] = bits(16 + 11 * j, 8);
    out[at + 6 + 2 * j] = bits(24 + 11 * j, 3);
  }
}
/** engine Build bytes: hero, n, relics[3], skills 8 × 11 */
function emptyBuild(hero: number): Uint8Array {
  const o = new Uint8Array(5 + 11 * MAX_SKILLS);
  o[0] = hero;
  o.fill(NO_RELIC, 2, 5);
  return o;
}
/** the build of `day` from a journal read through `at(i)` (engine ghost.rs build_at) */
function buildAt(hero: number, len: number, day: number, at: (i: number) => number): Build {
  const o = emptyBuild(hero);
  let p = 0;
  const seven = new Uint8Array(PACKED);
  while (p < len) {
    if (at(p) > day) break;
    o[1] = at(p + 1);
    const mask = at(p + 2);
    const rc = at(p + 3);
    p += HEADER;
    if (rc !== RELICS_SAME) {
      o.fill(NO_RELIC, 2, 5);
      for (let i = 0; i < rc; i++) o[2 + i] = at(p + i);
      p += rc;
    }
    for (let j = 0; j < MAX_SKILLS; j++) {
      if (mask & (1 << j)) {
        for (let k = 0; k < PACKED; k++) seven[k] = at(p + k);
        unpackSkill(seven, 0, o, 5 + 11 * j);
        p += PACKED;
      }
    }
  }
  o.fill(0, 5 + 11 * o[1]);
  return buildOf(o);
}
/** a build packed as in card.rs pack_build: hero, n, relics[3], 8 × 7 */
function unpackBuild(b: Uint8Array, at: number): Build {
  const o = emptyBuild(b[at]);
  o[1] = b[at + 1];
  o.set(b.subarray(at + 2, at + 5), 2);
  for (let j = 0; j < o[1]; j++) unpackSkill(b, at + 5 + PACKED * j, o, 5 + 11 * j);
  return buildOf(o);
}

/** the line a build plays (as the server's Scout counts it: server/game/match.ts lineOf) */
export function lineOf(b: Build): Line {
  const hero = HEROES_BY_ID[b.hero];
  const n: Record<string, number> = { [hero.line]: 1.5 };
  for (const s of b.skills) {
    const a = SKILLS[s.id]?.line;
    if (a && a !== 'none') n[a] = (n[a] ?? 0) + 1;
  }
  return LINES.reduce((best, a) => ((n[a] ?? 0) > (n[best] ?? 0) ? a : best), hero.line);
}

// ---------------- account layouts ----------------
const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** the engine numbers heroes in HEROES order (as chain.ts buildOf) */
const heroId = (i: number) => HEROES[i]?.id ?? '?';

/** Ranking: 8 disc + magic, season, used, closed, published, issued, _r[4], root[32] → entries of 48 B */
const RK = { used: 8 + 8, entries: 8 + 48, entry: 48 } as const;
export interface RankRow { player: PublicKey; score: number; wins: number; losses: number; slot: bigint }
export function decodeRanking(b: Uint8Array): RankRow[] {
  const d = dv(b);
  const out: RankRow[] = [];
  for (let i = 0; i < b[RK.used]; i++) {
    const o = RK.entries + RK.entry * i;
    out.push({ player: new PublicKey(b.subarray(o, o + 32)), score: d.getUint32(o + 32, true), wins: b[o + 37], losses: b[o + 38], slot: d.getBigUint64(o + 40, true) });
  }
  return out;
}

/** Card: 8 disc + magic, season, owner[32], name[48], name_len, next, _p[6] → 3 RunRec of 2,856 B */
const CD = { owner: 8 + 8, name: 8 + 40, nameLen: 8 + 88, recs: 8 + 96, rec: 2856 } as const;
const RR = { slot: 0, runNo: 8, score: 12, secret: 16, vrf: 48, commit: 80, journalLen: 112, hero: 114, mode: 115, wins: 116, losses: 117, hp: 118, endDay: 119, fought: 120, flags: 121, journal: 126, fights: 126 + JOURNAL_MAX } as const;
const PACKED_BUILD = 5 + PACKED * MAX_SKILLS;
const FIGHT_REC = PACKED_BUILD + 6;
export interface ChainFightRec { day: number; opp: Build; seed: number; ghost: boolean; result: 'won' | 'lost' | 'draw' }
export interface ChainRunRec {
  runNo: number; score: number; hero: string; mode: 'ranked' | 'casual'; wins: number; losses: number; hp: number;
  endDay: number; fought: number; slot: bigint; secret: Uint8Array; commit: Uint8Array;
  /** the build of a day (1 … endDay) */
  buildOf: (day: number) => Build;
  fights: ChainFightRec[];
}
export interface ChainCard { owner: PublicKey; name: string; best: ChainRunRec | null; last: ChainRunRec[] }

function decodeRec(b: Uint8Array, o: number): ChainRunRec | null {
  if (!(b[o + RR.flags] & 1)) return null;
  const d = dv(b);
  const hero = b[o + RR.hero];
  const len = d.getUint16(o + RR.journalLen, true);
  const j0 = o + RR.journal;
  const fought = b[o + RR.fought];
  const fights: ChainFightRec[] = [];
  for (let day = 1; day <= fought; day++) {
    const f = o + RR.fights + (day - 1) * FIGHT_REC;
    const res = b[f + PACKED_BUILD + 5];
    if (!res) continue;
    fights.push({ day, opp: unpackBuild(b, f), seed: d.getUint32(f + PACKED_BUILD, true), ghost: b[f + PACKED_BUILD + 4] === 1, result: res === 2 ? 'won' : res === 1 ? 'draw' : 'lost' });
  }
  return {
    runNo: d.getUint32(o + RR.runNo, true), score: d.getUint32(o + RR.score, true), hero: heroId(hero), mode: b[o + RR.mode] === 1 ? 'casual' : 'ranked',
    wins: b[o + RR.wins], losses: b[o + RR.losses], hp: d.getInt8(o + RR.hp), endDay: b[o + RR.endDay], fought, slot: d.getBigUint64(o + RR.slot, true),
    secret: b.slice(o + RR.secret, o + RR.secret + 32), commit: b.slice(o + RR.commit, o + RR.commit + 32),
    buildOf: (day: number) => buildAt(hero, len, day, (i) => b[j0 + i]),
    fights,
  };
}
export function decodeCard(b: Uint8Array): ChainCard {
  const recs = [0, 1, 2].map((i) => decodeRec(b, CD.recs + CD.rec * i));
  return {
    owner: new PublicKey(b.subarray(CD.owner, CD.owner + 32)),
    name: new TextDecoder().decode(b.subarray(CD.name, CD.name + b[CD.nameLen])),
    best: recs[0],
    last: [recs[1], recs[2]].filter((r): r is ChainRunRec => !!r).sort((x, y) => y.runNo - x.runNo),
  };
}

/** Pool: 8 disc + nonce, magic, season, layout, sim, shard, used, _r, owners[6 × 32] → 6 GhostSets of 1,600 B */
const PL = { used: 8 + 22, ghosts: 8 + 216, set: 1600, arena: 64, ring: 1536, maxGhosts: 5 } as const;
export interface PoolGhost { runNo: number; endDay: number; hero: string; buildOf: (day: number) => Build }
export function decodePool(b: Uint8Array): PoolGhost[] {
  const d = dv(b);
  const out: PoolGhost[] = [];
  for (let seat = 0; seat < b[PL.used]; seat++) {
    const s = PL.ghosts + PL.set * seat;
    for (let k = 0; k < PL.maxGhosts; k++) {
      const r = s + 12 * k;
      if (b[r + 10] !== 1) continue;
      const off = d.getUint16(r + 4, true), len = d.getUint16(r + 6, true), hero = b[r + 9];
      out.push({ runNo: d.getUint32(r, true), endDay: b[r + 8], hero: heroId(hero), buildOf: (day) => buildAt(hero, len, day, (i) => b[s + PL.arena + ((off + i) % PL.ring)]) });
    }
  }
  return out;
}

// ---------------- reads ----------------
const parts = () => {
  const c = chainParts();
  if (!c) throw new Error('chain not connected');
  return c;
};
const cardPdaOf = (owner: PublicKey) => {
  const c = parts();
  return c.pda([c.enc('card'), c.u32(c.cfg.season), owner.toBytes()]);
};
async function cards(owners: PublicKey[]): Promise<(ChainCard | null)[]> {
  if (!owners.length) return [];
  const accs = await parts().game.getMultipleAccountsInfo(owners.map(cardPdaOf), 'confirmed');
  return accs.map((a) => (a ? decodeCard(new Uint8Array(a.data)) : null));
}
export async function readCard(owner = parts().owner): Promise<ChainCard | null> {
  return (await cards([owner]))[0];
}

/** a chain replay id: the run (owner, season, run number) and the day; public only once that run is finished */
export const replayId = (owner: PublicKey, runNo: number, day: number) => `c1.${owner.toBase58()}.${runNo}.${day}`;
export const isChainReplay = (id: string) => id.startsWith('c1.');

/** The live public leaderboard: the ranking, with each player's name and best run from their Card. */
export async function chainLeaderboard(): Promise<Leaderboard> {
  const c = parts();
  const a = await c.game.getAccountInfo(c.pda([c.enc('ranking'), c.u32(c.cfg.season)]), 'confirmed');
  if (!a) return { entries: [] };
  const rows = decodeRanking(new Uint8Array(a.data));
  const cs = await cards(rows.map((r) => r.player));
  const me = c.owner.toBase58();
  const entries: LbEntry[] = rows.map((r, i) => {
    const card = cs[i];
    const best = card?.best ?? null;
    const name = card?.name || `${r.player.toBase58().slice(0, 4)}…${r.player.toBase58().slice(-4)}`;
    return {
      rank: i + 1, name, score: r.score, wins: r.wins, losses: r.losses, ...(best ? { hero: best.hero, day: best.endDay } : {}),
      ...(r.player.toBase58() === me ? { me: true } : {}),
      // the best run's build, through its last fight (both builds of that day, replayable)
      ...(best?.fights.length ? { replay: replayId(r.player, best.runNo, best.fights[best.fights.length - 1].day) } : {}),
      card: null,
    };
  });
  return { entries, players: rows.length, scoreLabel: L('ชนะ × 100 + เลือดที่เหลือ', 'wins × 100 + HP left'), me: entries.find((e) => e.me) };
}

/** Scout on chain: the lines of the finished runs this day can draw (live ghosts that reached it), as the program's
 * pick_opponent sees them; no ghost = the next opponent is an AI. */
export async function chainScout(day: number): Promise<Scout | null> {
  const c = parts();
  const a = await c.game.getAccountInfo(c.pda([c.enc('pool'), c.u32(c.cfg.season), c.u16(c.cfg.shard)]), 'confirmed');
  if (!a) return null;
  const ghosts = decodePool(new Uint8Array(a.data)).filter((g) => g.endDay >= day);
  // no finished run reached this day yet: the next opponent is an AI (the chip shows nothing, as M.scout does)
  if (!ghosts.length) return null;
  const mix: Record<string, number> = {};
  for (const g of ghosts) {
    const l = lineOf(g.buildOf(day));
    mix[l] = (mix[l] ?? 0) + 1 / ghosts.length;
  }
  return { mix, total: ghosts.length, ai: 0 };
}

/** A replay from a finished run's Card record. The fight is re-run with the TS sim and must give the result the
 * program recorded, or the replay is refused (the record is then not what the program fought). */
export async function chainReplay(id: string): Promise<ReplayRecord> {
  const m = /^c1\.([1-9A-HJ-NP-Za-km-z]{32,44})\.(\d+)\.(\d+)$/.exec(id);
  if (!m) throw new Error('bad replay id');
  const owner = new PublicKey(m[1]);
  const runNo = Number(m[2]), day = Number(m[3]);
  const card = await readCard(owner);
  const rec = card && [card.best, ...card.last].find((r) => r && r.runNo === runNo);
  if (!rec) throw new Error(L('ยังไม่มี replay นี้: รอบนี้ยังไม่จบ หรือเก่าเกินไป', 'No replay yet: the run is not finished, or it is too old'));
  const f = rec.fights.find((x) => x.day === day);
  if (!f) throw new Error('no fight on that day');
  const mine = rec.buildOf(day);
  const result = simulate(mine, f.opp, f.seed, day);
  const winner = f.result === 'won' ? 0 : f.result === 'lost' ? 1 : -1;
  if (result.winner !== winner) throw new Error('replay does not match the chain record');
  const oppName = `${f.ghost ? 'Ghost' : 'AI'} · ${HEROES_BY_ID[f.opp.hero]?.name ?? f.opp.hero}`;
  return { id, day, seed: f.seed, a: { name: card!.name || 'Player', build: mine }, b: { name: oppName, build: f.opp, ai: !f.ghost }, winner, v: SIM_VERSION };
}
