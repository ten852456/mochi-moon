// The town's social parts on chain (chain mode): the town feed, "While you were away" and Moon Duel. They answer in
// the shapes of the server's routes (routes/farm.ts feed, routes/defense.ts, routes/duel.ts), so the town's cards
// work unchanged.
//   feed     the season's public Monument (town.rs FeedRow ring): lucky finds and moonlit heroes, names from the
//            wallets' claimed names
//   defense  my seat's DefSet in the public Pool (lib.rs): what my ghosts did against other players' finished runs;
//            "shown" is kept in this browser (the server keeps it on its side)
//   duel     the `duel` instruction (duel.rs); my saved builds are my ghosts in the Pool; the last duel's two builds
//            and seed are in my Player, and the fight is replayed from them
import { PublicKey } from '@solana/web3.js';
import { L } from '../../../shared/i18n';
import { CLOCK_EPOCH, DAY_MS, dayOf } from '../../../shared/vault';
import { SIM_VERSION } from '../../../sim/combat';
import { bkDay, FINDS } from '../../../sim/farm';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import type { Build } from '../../../sim/types';
import type { DefenseView, DuelResult, DuelView, FeedRow } from '../../app/api';
import { buildAt, lineOf } from './boardChain';
import { buildOf, chainMyName, chainNameOf, chainParts, chainPlayerBytes, PLAYER_OFF as OFF } from './chain';
import { gameErrorOf } from './chainErrors';
import { FARM_SIZE } from './farmBytes';

/** the server's numbers (routes/duel.ts; program duel.rs) */
export const DUEL_WIN_WOOD = 12, DUEL_LOSS_WOOD = 5, DUEL_PRACTICE_PER_DAY = 30, DUEL_STREAK_DAYS = 7;
const DUEL_BUILDS = 6;
const DUEL_COUNTED = 1, DUEL_REMATCH = 2, DUEL_SPRINT = 4, DUEL_DAY_WON = 8;
const DEF_WON = 1, DEF_REMATCHED = 2, DEF_SPRINT = 4;

/** Pool (8 disc + lib.rs Pool): owners at 24, ghost sets at 216 (6 × 1,600 B), the defense sets after them (6 × 68 B) */
const PO = { used: 8 + 22, owners: 8 + 24, ghosts: 8 + 216, set: 1600, arena: 64, ring: 1536, maxGhosts: 5, def: 8 + 216 + 6 * 1600, defSet: 68, defLog: 4 } as const;
/** Monument (8 disc + town.rs Monument): the feed after points, magic, season, players, _r, found, feed_n */
const MO = { feedN: 8 + 28, feed: 8 + 32, row: 48, rows: 16 } as const;
/** Profile: after the farm, the gift (4 B), then the duel's day + 1 (u16) and streak */
const PROFILE_DUEL = 8 + 377 + FARM_SIZE + 4;

function parts() {
  const p = chainParts();
  if (!p) throw new Error('connect your wallet first (chain mode)');
  return p;
}
const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const heroId = (i: number) => HEROES[i]?.id ?? '?';
const short = (k: PublicKey) => { const s = k.toBase58(); return `${s.slice(0, 4)}…${s.slice(-4)}`; };
async function nameOf(k: PublicKey): Promise<string> {
  return (await chainNameOf(k).catch(() => null)) ?? short(k);
}
async function account(k: PublicKey): Promise<Uint8Array | null> {
  const a = await parts().game.getAccountInfo(k, 'confirmed');
  return a ? new Uint8Array(a.data) : null;
}

// ---------------- the pool ----------------
interface Ghost { seat: number; k: number; runNo: number; endDay: number; hero: string; sprint: boolean; buildOf: (day: number) => Build }
function ghostsOf(b: Uint8Array): Ghost[] {
  const d = dv(b);
  const out: Ghost[] = [];
  for (let seat = 0; seat < b[PO.used]; seat++) {
    const s = PO.ghosts + PO.set * seat;
    for (let k = 0; k < PO.maxGhosts; k++) {
      const r = s + 12 * k;
      if (b[r + 10] !== 1) continue;
      const off = d.getUint16(r + 4, true), len = d.getUint16(r + 6, true), hero = b[r + 9];
      out.push({ seat, k, runNo: d.getUint32(r, true), endDay: b[r + 8], hero: heroId(hero), sprint: b[r + 11] === 1, buildOf: (day) => buildAt(hero, len, day, (i) => b[s + PO.arena + ((off + i) % PO.ring)]) });
    }
  }
  return out;
}
const ownerAt = (b: Uint8Array, seat: number) => new PublicKey(b.subarray(PO.owners + 32 * seat, PO.owners + 32 * seat + 32));
/** `oppShard` / `oppSeat`: the attacker's shard and seat (DefEntry.opp_ref = shard × 6 + seat, layout 8) */
interface DefEntry { t: number; oppRun: number; n: number; day: number; won: boolean; rematched: boolean; sprint: boolean; hero: string; oppHero: string; oppShard: number; oppSeat: number }
function defOf(b: Uint8Array, seat: number): { wins: number; losses: number; log: DefEntry[] } {
  const d = dv(b);
  const o = PO.def + PO.defSet * seat;
  const log: DefEntry[] = [];
  for (let i = 0; i < PO.defLog; i++) {
    const e = o + 4 + 16 * i;
    const n = d.getUint16(e + 8, true);
    if (!n) continue;
    const f = b[e + 11];
    log.push({ t: d.getUint32(e, true) * 1000, oppRun: d.getUint32(e + 4, true), n, day: b[e + 10], won: !!(f & DEF_WON), rematched: !!(f & DEF_REMATCHED), sprint: !!(f & DEF_SPRINT), hero: heroId(b[e + 12]), oppHero: heroId(b[e + 13]), oppShard: Math.floor(d.getUint16(e + 14, true) / 6), oppSeat: d.getUint16(e + 14, true) % 6 });
  }
  return { wins: d.getUint16(o, true), losses: d.getUint16(o + 2, true), log: log.sort((x, y) => y.n - x.n) };
}
async function pool(): Promise<Uint8Array | null> {
  return account(parts().poolPda());
}
async function mySeat(): Promise<number | null> {
  const p = await chainPlayerBytes();
  return p ? p[OFF.seat] : null;
}

// ---------------- the town feed ----------------
/** the newest feed rows first (routes/farm.ts handleFeed: the last 30; the Monument keeps 16) */
export async function chainFeed(): Promise<{ rows: FeedRow[] }> {
  const c = parts();
  const b = await account(c.monumentPda());
  if (!b || b.length < MO.feed + MO.row * MO.rows) return { rows: [] };
  const d = dv(b);
  const n = d.getUint32(MO.feedN, true);
  // newest first; the names are read together (each wallet once a page: chainNameOf keeps them)
  const rows = await Promise.all(Array.from({ length: Math.min(n, MO.rows) }, async (_, i): Promise<FeedRow> => {
    const o = MO.feed + MO.row * ((n - 1 - i) % MO.rows);
    const kind = b[o + 40] === 2 ? 'shiny' : 'find';
    const id = kind === 'shiny' ? heroId(b[o + 41]) : (FINDS[b[o + 41]]?.id ?? '?');
    return { t: Number(d.getBigInt64(o + 32, true)), name: await nameOf(new PublicKey(b.subarray(o, o + 32))), kind, id, ...(b[o + 42] ? { first: true as const } : {}) };
  }));
  return { rows };
}

// ---------------- "While you were away" ----------------
const seenKey = () => { const c = parts(); return `mochi.chainDefSeen.${c.owner.toBase58()}.${c.cfg.season}`; };
function seenOf(): { wins: number; losses: number } {
  try {
    const x = JSON.parse(localStorage.getItem(seenKey()) ?? '') as { wins?: unknown; losses?: unknown };
    return { wins: Number(x.wins) || 0, losses: Number(x.losses) || 0 };
  } catch {
    return { wins: 0, losses: 0 };
  }
}
/** routes/defense.ts defenseView, from my seat's record in the Pool */
export async function chainDefense(): Promise<DefenseView> {
  const [b, seat] = await Promise.all([pool(), mySeat()]);
  if (!b || seat === null || seat >= b[PO.used]) return { wins: 0, losses: 0, total: { wins: 0, losses: 0 }, latest: [] };
  const def = defOf(b, seat);
  const seen = seenOf();
  const ghosts = ghostsOf(b);
  const seenN = Math.min(seen.wins, def.wins) + Math.min(seen.losses, def.losses);
  // attackers from other shards (cross-shard matchmaking): their names are in their own shard's pool
  const myShard = dv(b).getUint16(8 + 20, true);
  const others = [...new Set(def.log.map((e) => e.oppShard).filter((s) => s !== myShard))];
  const c = parts();
  const otherPools = new Map<number, Uint8Array | null>();
  if (others.length) {
    const accs = await c.game.getMultipleAccountsInfo(others.map((s) => c.poolOf(c.cfg.season, s)), 'confirmed').catch(() => others.map(() => null));
    others.forEach((s, i) => otherPools.set(s, accs[i] ? new Uint8Array(accs[i]!.data) : null));
  }
  const ownerOf = (e: DefEntry) => {
    const pb = e.oppShard === myShard ? b : otherPools.get(e.oppShard);
    return pb ? nameOf(ownerAt(pb, e.oppSeat)) : Promise.resolve('?');
  };
  const latest = await Promise.all(def.log.map(async (e) => ({
    n: e.n, t: e.t, won: e.won, day: e.day, hero: e.hero, opp: await ownerOf(e), oppHero: e.oppHero, fresh: e.n > seenN,
    // a rematch fights the attacker's ghost in MY pool (duel.rs): an attacker from another shard has none here
    rematch: !e.won && !e.rematched && e.oppShard === myShard && ghosts.some((g) => g.seat === e.oppSeat && g.runNo === e.oppRun),
  })));
  return { wins: Math.max(0, def.wins - seen.wins), losses: Math.max(0, def.losses - seen.losses), total: { wins: def.wins, losses: def.losses }, latest };
}
/** routes/defense.ts handleDefenseSeen: the totals only move forward (kept in this browser) */
export async function chainDefenseSeen(total: { wins: number; losses: number }): Promise<DefenseView> {
  const s = seenOf();
  localStorage.setItem(seenKey(), JSON.stringify({ wins: Math.max(s.wins, total.wins), losses: Math.max(s.losses, total.losses) }));
  return chainDefense();
}

// ---------------- Moon Duel ----------------
const buildId = (g: Ghost) => `${g.k}:${g.runNo}`;
/** the three accounts a duel reads (one read each) */
async function duelAccounts(): Promise<{ b: Uint8Array | null; p: Uint8Array | null; prof: Uint8Array | null }> {
  const c = parts();
  const [b, p, prof] = await Promise.all([pool(), chainPlayerBytes(), account(c.profilePda())]);
  return { b, p, prof };
}
/** routes/duel.ts duelView from those accounts: my saved builds are my live ghosts (each run's last day), newest first */
function duelViewOf({ b, p, prof }: { b: Uint8Array | null; p: Uint8Array | null; prof: Uint8Array | null }, now = Date.now()): DuelView {
  const today = dayOf(now);
  const last = prof ? dv(prof).getUint16(PROFILE_DUEL, true) : 0;
  const done = last === today + 1;
  const streak = prof && (last === today + 1 || last === today) ? prof[PROFILE_DUEL + 2] : 0;
  const pday = p ? dv(p).getUint16(OFF.duelPday, true) : 0;
  const used = p && pday === today + 1 ? p[OFF.duelPrac] : 0;
  const seat = p ? p[OFF.seat] : -1;
  const mine = b ? ghostsOf(b).filter((g) => g.seat === seat).sort((x, y) => y.runNo - x.runNo).slice(0, DUEL_BUILDS) : [];
  return {
    day: bkDay(now), done, ...(done ? { won: !!p && !!(p[OFF.duelFlags] & DUEL_DAY_WON) } : {}), streak, streakDays: DUEL_STREAK_DAYS,
    reward: { win: { wood: DUEL_WIN_WOOD }, loss: { wood: DUEL_LOSS_WOOD } }, practiceLeft: Math.max(0, DUEL_PRACTICE_PER_DAY - used),
    builds: mine.map((g) => {
      const bd = g.buildOf(g.endDay);
      return { id: buildId(g), day: g.endDay, hero: g.hero, line: lineOf(bd), skills: bd.skills.length, ...(g.sprint ? { rules: 'sprint' as const } : {}) };
    }),
  };
}
/** routes/duel.ts duelView */
export async function chainDuelView(now = Date.now()): Promise<DuelView> {
  return duelViewOf(await duelAccounts(), now);
}
/** a refusal in the server's words (ui.ts reads the code) */
const refused = (status: number, code: string) => new Error(`${status} {"code":"${code}"}`);
/** ms until the next game day: the duel row's day turns there */
export const duelTurnIn = (now = Date.now()) => DAY_MS - ((now - CLOCK_EPOCH) % DAY_MS);

/** routes/duel.ts handleDuel: one duel with my build `id`, or the rematch of my lost defense result `n` */
export async function chainDuelGo(pick: { build: string } | { rematch: number }): Promise<DuelResult> {
  const c = parts();
  const acc = await duelAccounts();
  const before = duelViewOf(acc);
  const seat = acc.p ? acc.p[OFF.seat] : -1;
  const counted = !('rematch' in pick) && !before.done;
  if (!counted && before.practiceLeft <= 0) throw refused(429, 'practice_limit');
  let kind = 0, arg = 0;
  if ('rematch' in pick) {
    // the same test as the defense card's Rematch button: my lost, not yet rematched result whose attacker's ghost is live
    const e = acc.b && seat >= 0 && seat < acc.b[PO.used] ? defOf(acc.b, seat).log.find((x) => x.n === pick.rematch) : undefined;
    if (!e || e.won || e.rematched || e.oppShard !== dv(acc.b!).getUint16(8 + 20, true) || !ghostsOf(acc.b!).some((g) => g.seat === e.oppSeat && g.runNo === e.oppRun)) throw refused(409, 'no_rematch');
    [kind, arg] = [1, pick.rematch];
  } else {
    const [k, run] = pick.build.split(':').map(Number);
    if (!acc.b || !ghostsOf(acc.b).some((g) => g.seat === seat && g.k === k && g.runNo === run)) throw refused(404, 'no_build');
    arg = k;
  }
  try {
    await c.sendSession([c.ix('duel', [kind, arg & 0xff, arg >> 8], [c.Rd(c.session.publicKey, true), c.W(c.playerPda()), c.W(c.poolPda()), c.W(c.profilePda()), c.Rd(c.seasonPda()), c.Rd(c.seasonSecretPda())])]);
  } catch (e) {
    const m = String((e as { raw?: string })?.raw ?? '') + String((e as Error)?.message ?? e);
    const g = gameErrorOf(m);
    if (g === 'NoRuns') throw refused(429, 'practice_limit');
    if (g === 'BadStatus') throw refused(kind ? 409 : 404, kind ? 'no_rematch' : 'no_build');
    throw e;
  }
  const after = await duelAccounts();
  const p = after.p!;
  const flags = p[OFF.duelFlags];
  const mark = flags & DUEL_SPRINT ? { rules: 'sprint' as const } : {};
  const me: Build = { ...buildOf(p.subarray(OFF.duelMe, OFF.duelMe + 93)), ...mark };
  const opp: Build = { ...buildOf(p.subarray(OFF.duelOpp, OFF.duelOpp + 93)), ...mark };
  const oppSeat = p[OFF.duelOppSeat];
  const ai = !oppSeat || !after.b;
  const [oppName, myName] = await Promise.all([
    ai ? Promise.resolve(`AI · ${HEROES_BY_ID[opp.hero]?.name ?? opp.hero}`) : nameOf(ownerAt(after.b!, oppSeat - 1)),
    chainMyName().catch(() => null),
  ]);
  const res = p[OFF.duelRes];
  return {
    ...duelViewOf(after),
    counted: !!(flags & DUEL_COUNTED), rematch: !!(flags & DUEL_REMATCH), won: res === 2, draw: res === 1, paid: { wood: p[OFF.duelPaid] },
    fight: { id: '', day: p[OFF.duelDay], seed: dv(p).getUint32(OFF.duelSeed, true), a: { name: myName ?? L('คุณ', 'You'), build: me }, b: { name: oppName, build: opp, ai }, winner: res === 2 ? 0 : res === 3 ? 1 : -1, v: SIM_VERSION },
    opponent: { name: oppName, ai, line: lineOf(opp) },
  };
}
