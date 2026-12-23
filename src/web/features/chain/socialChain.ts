// The town's social parts on chain (chain mode): the town feed, "While you were away" and Moon Duel. They answer in
// the shapes of the server's routes (routes/farm.ts feed, routes/defense.ts, routes/duel.ts), so the town's cards
// work unchanged.
//   feed     the season's public Monument (town.rs FeedRow ring): lucky finds and moonlit heroes, names from the
//            wallets' claimed names
//   defense  the results in my public Builds (arena.rs): what my ghosts did against other players' finished runs;
//            "shown" is kept in this browser (the server keeps it on its side)
//   duel     the `duel` instruction (duel.rs); my saved builds are my ghosts in my Builds; the last duel's two builds
//            and seed are in my Player, and the fight is replayed from them
import { PublicKey } from '@solana/web3.js';
import { L } from '../../../shared/i18n';
import { CLOCK_EPOCH, DAY_MS, dayOf } from '../../../shared/vault';
import { SIM_VERSION } from '../../../sim/combat';
import { bkDay, FINDS } from '../../../sim/farm';
import { HEROES, HEROES_BY_ID } from '../../../sim/heroes';
import type { Build } from '../../../sim/types';
import type { DefenseView, DuelResult, DuelView, FeedRow } from '../../app/api';
import { BUILDS, decodeBuilds, lineOf, type SavedRun } from './boardChain';
import { buildOf, chainMyName, chainNameOf, chainParts, chainPlayerBytes, keysAt, PLAYER_OFF as OFF } from './chain';
import { gameErrorOf } from './chainErrors';
import { FARM_SIZE } from './farmBytes';

/** the server's numbers (routes/duel.ts; program duel.rs) */
export const DUEL_WIN_WOOD = 12, DUEL_LOSS_WOOD = 5, DUEL_PRACTICE_PER_DAY = 30, DUEL_STREAK_DAYS = 7;
const DUEL_BUILDS = 6;
const DUEL_COUNTED = 1, DUEL_REMATCH = 2, DUEL_SPRINT = 4, DUEL_DAY_WON = 8;
const DEF_WON = 1, DEF_REMATCHED = 2, DEF_SPRINT = 4;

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

// ---------------- my Builds ----------------
/** `opp`: the attacker's wallet; `oppRun`: its run (what a rematch fights) */
interface DefEntry { t: number; oppRun: number; opp: PublicKey; n: number; day: number; won: boolean; rematched: boolean; sprint: boolean; hero: string; oppHero: string }
function defOf(b: Uint8Array): { wins: number; losses: number; log: DefEntry[] } {
  const d = dv(b);
  const log: DefEntry[] = [];
  for (let i = 0; i < BUILDS.defLog; i++) {
    const e = BUILDS.def + BUILDS.defSize * i;
    const n = d.getUint16(e + 40, true);
    if (!n) continue;
    const f = b[e + 43];
    log.push({
      t: d.getUint32(e, true) * 1000, oppRun: d.getUint32(e + 4, true), opp: new PublicKey(b.subarray(e + 8, e + 40)), n, day: b[e + 42],
      won: !!(f & DEF_WON), rematched: !!(f & DEF_REMATCHED), sprint: !!(f & DEF_SPRINT), hero: heroId(b[e + 44]), oppHero: heroId(b[e + 45]),
    });
  }
  return { wins: d.getUint16(BUILDS.wins, true), losses: d.getUint16(BUILDS.losses, true), log: log.sort((x, y) => y.n - x.n) };
}
const myBuilds = () => account(parts().buildsPda());
/** my lost results that can still be rematched: the attacker's Builds keep that run, and I have a build of those rules */
async function rematchable(b: Uint8Array, log: DefEntry[]): Promise<Set<number>> {
  const c = parts();
  const open = log.filter((e) => !e.won && !e.rematched && decodeBuilds(b).some((g) => g.sprint === e.sprint));
  if (!open.length) return new Set();
  const accs = await c.game.getMultipleAccountsInfo(open.map((e) => c.buildsOf(c.cfg.season, e.opp)), 'confirmed').catch(() => open.map(() => null));
  return new Set(open.filter((e, i) => accs[i] && decodeBuilds(new Uint8Array(accs[i]!.data)).some((g) => g.runNo === e.oppRun)).map((e) => e.n));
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
/** routes/defense.ts defenseView, from my Builds */
export async function chainDefense(): Promise<DefenseView> {
  const b = await myBuilds();
  if (!b || b.length < BUILDS.size) return { wins: 0, losses: 0, total: { wins: 0, losses: 0 }, latest: [] };
  const def = defOf(b);
  const seen = seenOf();
  const seenN = Math.min(seen.wins, def.wins) + Math.min(seen.losses, def.losses);
  const open = await rematchable(b, def.log);
  const latest = await Promise.all(def.log.map(async (e) => ({
    n: e.n, t: e.t, won: e.won, day: e.day, hero: e.hero, opp: await nameOf(e.opp), oppHero: e.oppHero, fresh: e.n > seenN, rematch: open.has(e.n),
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
const buildId = (g: SavedRun) => `${g.k}:${g.runNo}`;
/** the three accounts a duel reads (one read each) */
async function duelAccounts(): Promise<{ b: Uint8Array | null; p: Uint8Array | null; prof: Uint8Array | null }> {
  const c = parts();
  const [b, p, prof] = await Promise.all([myBuilds(), chainPlayerBytes(), account(c.profilePda())]);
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
  const mine = b ? decodeBuilds(b).sort((x, y) => y.runNo - x.runNo).slice(0, DUEL_BUILDS) : [];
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
  const counted = !('rematch' in pick) && !before.done;
  if (!counted && before.practiceLeft <= 0) throw refused(429, 'practice_limit');
  let kind = 0, arg = 0;
  let met: PublicKey[] = [];
  if ('rematch' in pick) {
    // the same test as the defense card's Rematch button: my lost, not yet rematched result whose attacker's ghost is live
    const e = acc.b ? defOf(acc.b).log.find((x) => x.n === pick.rematch) : undefined;
    if (!e || !(await rematchable(acc.b!, [e])).has(e.n)) throw refused(409, 'no_rematch');
    met = [e.opp];
    [kind, arg] = [1, pick.rematch];
  } else {
    const [k, run] = pick.build.split(':').map(Number);
    const mine = acc.b ? decodeBuilds(acc.b).find((g) => g.k === k && g.runNo === run) : undefined;
    if (!mine) throw refused(404, 'no_build');
    // step 1 (duel.rs): the program rolls the wallets this duel may meet; step 2 names their Builds
    if (dv(acc.p!).getUint32(OFF.duelCandRun, true) !== run) {
      await c.sendSession([c.ix('duel_roll', [k], [c.Rd(c.session.publicKey, true), c.W(c.playerPda()), c.Rd(c.buildsPda()), c.Rd(c.runsOf(c.cfg.season, mine.sprint ? 1 : 0)), c.Rd(c.seasonPda()), c.Rd(c.seasonSecretPda())])]);
    }
    const p = await chainPlayerBytes();
    met = p ? keysAt(p, OFF.duelCand, p[OFF.duelCandN]) : [];
    arg = k;
  }
  try {
    await c.sendSession([c.ix('duel', [kind, arg & 0xff, arg >> 8], [c.Rd(c.session.publicKey, true), c.W(c.playerPda()), c.W(c.buildsPda()), c.W(c.profilePda()), c.Rd(c.seasonPda()), c.Rd(c.seasonSecretPda()), ...met.map((o) => c.Rd(c.buildsOf(c.cfg.season, o)))])]);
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
  const ai = !p[OFF.duelOppSeat];
  const [oppName, myName] = await Promise.all([
    ai ? Promise.resolve(`AI · ${HEROES_BY_ID[opp.hero]?.name ?? opp.hero}`) : nameOf(keysAt(p, OFF.duelOppOwner, 1)[0]),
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
