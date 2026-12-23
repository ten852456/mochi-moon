// Chain mode: the live public leaderboard and Scout, read from public chain accounts only (owner decisions
// 2026-12-04). Nothing here reads the server, and nothing reads a private account of another player:
// - Ranking (["ranking", season]): public; the top 16 by best Ranked score (lib.rs run_score: the server's order), each with its name, wins, losses and the
//   run's final build, written only by finish_run (program src/board.rs): an unfinished run is never there
// - Builds (["builds", season, wallet]): public; that wallet's ghosts, which are finished runs only (archive)
// No lasting replays: the last fight of a run in progress is replayed from the player's own private Player
// (chain.ts chainReadLastFight). Byte layouts follow program src/lib.rs (Ranking, Entry), src/arena.rs (Builds), engine src/ghost.rs.
import { PublicKey } from '@solana/web3.js';
import { runOfScore } from './runScore';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import { SKILLS } from '../../../sim/skills';
import { LINES, type Build, type Line } from '../../../sim/types';
import { L } from '../../../shared/i18n';
import type { LbEntry, Leaderboard, Scout } from '../records/meta';
import { buildOf, chainBoardNames, chainParts, chainPlayerBytes, keysAt, PLAYER_OFF } from './chain';

// ---------------- the ghost journal (engine ghost.rs) → a 93-byte engine Build → buildOf ----------------
const MAX_SKILLS = 8;
const PACKED = 7;
const NO_RELIC = 255;
const RELICS_SAME = 0xff;
const HEADER = 4;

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
export function buildAt(hero: number, len: number, day: number, at: (i: number) => number): Build {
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
/** a build packed as in board.rs pack_build: hero, n, relics[3], 8 × 7 */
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

/** Ranking: 8 disc + magic, season, used, closed, published, issued, _r[4], root[32] → 16 entries of 160 B:
 * player 0, score 32, issued 36, wins 37, losses 38, name_len 39, slot 40, name 48 (48 B), build 96 (61 B packed) */
const RK = { used: 8 + 8, entries: 8 + 48, entry: 160, name: 48, nameLen: 39, build: 96 } as const;
export interface RankRow { player: PublicKey; score: number; wins: number; losses: number; slot: bigint; name: string; build: Build | null }
export function decodeRanking(b: Uint8Array): RankRow[] {
  const d = dv(b);
  const out: RankRow[] = [];
  for (let i = 0; i < b[RK.used]; i++) {
    const o = RK.entries + RK.entry * i;
    const n = Math.min(b[o + RK.nameLen], 48);
    out.push({
      player: new PublicKey(b.subarray(o, o + 32)), score: d.getUint32(o + 32, true), wins: b[o + 37], losses: b[o + 38], slot: d.getBigUint64(o + 40, true),
      name: new TextDecoder().decode(b.subarray(o + RK.name, o + RK.name + n)),
      // a row is written with its run's final build; n = 0 only for a run that bought nothing
      build: b[o + RK.build + 1] || b[o + RK.build] ? unpackBuild(b, o + RK.build) : null,
    });
  }
  return out;
}

/** Builds (arena.rs): 8 disc + magic, season, layout, sim, wins, losses, owner, a GhostSet (1,600 B), 4 defense results
 * of 48 B (t, opp_run, opp, n, day, flags, hero, opp_hero) */
export const BUILDS = { size: 1848, wins: 8 + 12, losses: 8 + 14, owner: 8 + 16, ghosts: 8 + 48, arena: 64, ring: 1536, maxGhosts: 5, def: 8 + 48 + 1600, defSize: 48, defLog: 4 } as const;
export interface SavedRun { k: number; runNo: number; endDay: number; hero: string; sprint: boolean; buildOf: (day: number) => Build }
/** a wallet's saved runs (its ghosts) */
export function decodeBuilds(b: Uint8Array): SavedRun[] {
  if (b.length < BUILDS.size) return [];
  const d = dv(b), s = BUILDS.ghosts;
  const out: SavedRun[] = [];
  for (let k = 0; k < BUILDS.maxGhosts; k++) {
    const r = s + 12 * k;
    if (b[r + 10] !== 1) continue;
    const off = d.getUint16(r + 4, true), len = d.getUint16(r + 6, true), hero = b[r + 9];
    out.push({ k, runNo: d.getUint32(r, true), endDay: b[r + 8], hero: heroId(hero), sprint: b[r + 11] === 1, buildOf: (day) => buildAt(hero, len, day, (i) => b[s + BUILDS.arena + ((off + i) % BUILDS.ring)]) });
  }
  return out;
}

// ---------------- reads ----------------
const parts = () => {
  const c = chainParts();
  if (!c) throw new Error('chain not connected');
  return c;
};

/** The live public leaderboard: name, score, wins, losses and final build of each player's best finished Ranked run. */
export async function chainLeaderboard(): Promise<Leaderboard> {
  const c = parts();
  const a = await c.game.getAccountInfo(c.pda([c.enc('ranking'), c.u32(c.cfg.season)]), 'confirmed');
  const chain = { note: L('รอบแรงค์ที่ดีที่สุดของแต่ละคนในซีซันนี้ อ่านจากเชน: ชนะมากก่อน แพ้น้อยกว่า แล้วจบเร็วกว่า', "Each player's best Ranked run this season, read from the chain: most wins, then fewest losses, then the earlier day") };
  if (!a) return { entries: [], chain };
  const rows = decodeRanking(new Uint8Array(a.data));
  const me = c.owner.toBase58();
  // a row keeps the name its run ended with: a player who chose one later is looked up
  const late = await chainBoardNames(rows.filter((r) => !r.name).map((r) => r.player.toBase58()));
  const entries: LbEntry[] = rows.map((r, i) => {
    const key = r.player.toBase58();
    return {
      rank: i + 1, name: r.name || late.get(key)!, score: r.score, wins: r.wins, losses: r.losses,
      ...(r.build ? { hero: r.build.hero, build: r.build } : {}),
      ...(key === me ? { me: true } : {}),
      card: null,
      day: runOfScore(r.score).day,
    };
  });
  return { entries, players: rows.length, chain, scoreLabel: L('ชนะมากสุด แล้วแพ้น้อยสุด', 'most wins, then fewest losses'), me: entries.find((e) => e.me) };
}

/** Scout on chain: the lines of the runs the next fight picks from (the rolled wallets' saved runs of these rules that
 * reached the day), as the program's pick sees them; none = the next opponent is an AI. */
export async function chainScout(day: number): Promise<Scout | null> {
  const c = parts();
  const p = await chainPlayerBytes();
  const met = p ? keysAt(p, PLAYER_OFF.cand, p[PLAYER_OFF.candN]) : [];
  if (!p || !met.length) return null;
  const sprint = p[PLAYER_OFF.runRules] === 1;
  const accs = await c.game.getMultipleAccountsInfo(met.map((o) => c.buildsOf(c.cfg.season, o)), 'confirmed');
  const ghosts = accs.flatMap((a) => (a ? decodeBuilds(new Uint8Array(a.data)) : [])).filter((g) => g.endDay >= day && g.sprint === sprint);
  // no finished run reached this day yet: the next opponent is an AI (the chip shows nothing, as M.scout does)
  if (!ghosts.length) return null;
  const mix: Record<string, number> = {};
  for (const g of ghosts) {
    const l = lineOf(g.buildOf(day));
    mix[l] = (mix[l] ?? 0) + 1 / ghosts.length;
  }
  return { mix, total: ghosts.length, ai: 0 };
}
