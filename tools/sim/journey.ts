// Player journey to the top of the Tower: how many days (and hours) until a player first clears F20.
// Joins the three parts with the real rules where they decide the Tower:
//  - Arena: the bot plays whole Classic runs (run.ts) against same-day bot builds; the Hero Book keeps each owned
//    hero's best build (Sprint builds never count for the Tower, vault.ts onRunEnd); every run with 3+ wins gives its
//    line's Seal (D, or C at 5+ wins once the line's rank is 30; rank from lineRankFor, first 5 runs a day).
//  - Idle town: heroes owned by week, from tools/farm-sim.ts (median of its players); the town is assumed to pay for
//    a T2 Kit and 2 Rations + 1 Spare Heart a climb, as farm-sim does.
//  - Tower: 1 counted climb a day (band 'full', today's floors), after up to 15 practice climbs to pick the team
//    (the game allows 30). Equipment (TOWER_GEAR) off, as on the server by default.
// npx tsx tools/sim/journey.ts [players=12] [days=60] [kitDay=2 (0-based: the 3rd day)]
import * as TW from '../../src/sim/tower';
import { aiBuild, botRules, botShopTurn, type BotTier } from '../../src/sim/bot';
import { simulate } from '../../src/sim/combat';
import { HEROES } from '../../src/sim/heroes';
import { Rng, hashSeed } from '../../src/sim/rng';
import { applyMark, chooseLastChance, newRun, pickRelic, recordResult, toBuild } from '../../src/sim/run';
import { lineRankFor } from '../../src/shared/rewards';
import { LINE_RANK_C, LINE_RANK_RUNS_PER_DAY, SEAL_C_WINS, SEAL_D_WINS, SEAL_USES } from '../../src/shared/vault';
import type { Build, Line } from '../../src/sim/types';

const PLAYERS = Number(process.argv[2] ?? 12);
const DAYS = Number(process.argv[3] ?? 60);
const MAX_DAY = 25;
const KIT_DAY = Number(process.argv[4] ?? 2); // day index (0 = first day)

interface Kind {
  name: string;
  runs: number; // Classic runs a day
  minutes: number; // minutes a day (runs + town + Tower)
  tier: BotTier; // how well the player drafts
  owned: number[]; // heroes owned in weeks 1..6 (farm-sim), then the last value
}
const KINDS: Kind[] = [
  { name: 'light  (1 run/day, ~25 min)', runs: 1, minutes: 25, tier: 'easy', owned: [5, 5, 5, 5, 5, 5] },
  { name: 'regular (3 runs/day, ~1 h)', runs: 3, minutes: 60, tier: 'normal', owned: [6, 6, 7, 7, 7, 7] },
  { name: 'regular, weak drafter (3 runs/day, ~1 h)', runs: 3, minutes: 60, tier: 'easy', owned: [6, 6, 7, 7, 7, 7] },
  { name: 'heavy  (8 runs/day, ~3 h)', runs: 8, minutes: 180, tier: 'hard', owned: [6, 7, 8, 8, 9, 9] },
];

// opponents: same-day bot builds of every hero (as tools/runs.ts)
const pool: Build[][] = [];
for (let d = 1; d <= MAX_DAY; d++) {
  pool[d] = [];
  for (let i = 0; i < 24; i++) {
    const h = HEROES[i % HEROES.length];
    pool[d].push(aiBuild(h.id, d, [h.line], hashSeed('pool', d, i)));
  }
}
const LINE_OF = Object.fromEntries(HEROES.map((h) => [h.id, h.line])) as Record<string, Line>;
// who stands in front: the sturdy lines first (the practice climbs also try other orders)
const FRONT: Line[] = ['shield', 'heal', 'poison', 'time', 'dodge', 'gold', 'ice', 'wind', 'burn', 'hit'];
const front = (a: string, b: string) => FRONT.indexOf(LINE_OF[a]) - FRONT.indexOf(LINE_OF[b]);

function playRun(hero: string, seed: number, tier: BotTier): { wins: number; build: Build } {
  const s = newRun(hero, seed, `j-${seed}`);
  const rng = new Rng(hashSeed('opp', seed));
  const rules = botRules([LINE_OF[hero]], tier);
  let k = 0;
  while (s.day <= MAX_DAY) {
    if (s.phase === 'lastchance') chooseLastChance(s, (['awaken', 'supply', 'mark'] as const)[k++ % 3]);
    if (s.phase === 'mark') applyMark(s, 0);
    if (s.phase === 'relic') pickRelic(s, 0);
    if (s.phase !== 'shop') break;
    botShopTurn(s, rules);
    const fight = simulate(toBuild(s), rng.pick(pool[Math.min(s.day, MAX_DAY)]), rng.int(2 ** 31), s.day);
    recordResult(s, fight.winner === 0, { opp: 'bot', ai: true });
  }
  return { wins: s.wins, build: toBuild(s) };
}

interface Seal { line: Line; grade: 'D' | 'C'; roll: number; timing: 'early' | 'late'; uses: number }
const sealScore = (s: Seal) => (s.grade === 'C' ? 100 : 0) + s.roll;

interface Out { firstClimb: number; f10: number; f15: number; f20: number; best: number[]; runs: number; book: number[] }

function player(kind: Kind, p: number): Out {
  const rng = new Rng(hashSeed('journey', kind.name, p));
  const order = [...HEROES.map((h) => h.id)].sort(() => rng.next() - 0.5); // the order the town adopts heroes
  const book: Record<string, { wins: number; build: Build }> = {};
  const seals: Seal[] = [];
  const rank = Object.fromEntries(HEROES.map((h) => [h.line, 0])) as Record<Line, number>;
  const out: Out = { firstClimb: -1, f10: -1, f15: -1, f20: -1, best: [], runs: 0, book: [] };
  let best = 0;
  for (let day = 0; day < DAYS; day++) {
    const owned = order.slice(0, kind.owned[Math.min(5, Math.floor(day / 7))]);
    const rotation = order.slice(owned.length).sort(() => rng.next() - 0.5).slice(0, 2);
    // Arena: 3 cards from the owned heroes + today's 2 trial heroes; the player picks an owned hero whose Hero Book
    // page is weakest (they are filling a Tower team), else the first card
    for (let r = 0; r < kind.runs; r++) {
      const cards = [...owned, ...rotation].sort(() => rng.next() - 0.5).slice(0, 3);
      const ownedCards = cards.filter((c) => owned.includes(c)).sort((a, b) => (book[a]?.wins ?? -1) - (book[b]?.wins ?? -1));
      const hero = ownedCards[0] ?? cards[0];
      const res = playRun(hero, hashSeed('run', kind.name, p, day, r), kind.tier);
      out.runs++;
      const line = LINE_OF[hero];
      if (r < LINE_RANK_RUNS_PER_DAY) rank[line] += lineRankFor('classic', res.wins);
      if (owned.includes(hero) && (!book[hero] || res.wins >= book[hero].wins)) book[hero] = res; // Keep the better one
      if (res.wins >= SEAL_D_WINS) {
        const grade = res.wins >= SEAL_C_WINS && rank[line] >= LINE_RANK_C ? 'C' : 'D';
        seals.push({ line, grade, roll: 1 + rng.int(10), timing: rng.next() < 0.5 ? 'early' : 'late', uses: SEAL_USES[grade] });
      }
    }
    const pages = Object.keys(book).filter((h) => owned.includes(h));
    out.book.push(pages.length);
    // Tower: opens with the first Seal; a counted climb needs 3 Hero Book builds
    if (!seals.length || pages.length < 3) { out.best.push(best); continue; }
    if (out.firstClimb < 0) out.firstClimb = day;
    const floors = TW.floorsFor(1, day);
    // the town pays for a T2 Kit and the supplies from day 3 (farm-sim keeps the ore for it from then)
    const crafted = day >= KIT_DAY;
    const teamOf = (ids: string[]): TW.TowerTeam => {
      const free = [...seals].filter((s) => s.uses > 0).sort((a, b) => sealScore(b) - sealScore(a));
      const heroes = ids.map((id) => {
        const i = free.findIndex((s) => s.line === LINE_OF[id]);
        const seal = i >= 0 ? free.splice(i, 1)[0] : free.shift();
        return { build: book[id].build, ...(seal ? { seal: { line: seal.line, grade: seal.grade, roll: seal.roll, timing: seal.timing } } : {}), ...(crafted ? { kit: { tier: 2 as const } } : {}) };
      });
      return { heroes: heroes as TW.TowerTeam['heroes'], supplyRule: 'auto', supplies: crafted ? { ration: 2, spareHeart: 1 } : { ration: 0, spareHeart: 0 } };
    };
    // practice: every 3 of the 5 best pages (sturdy in front), then other orders of the best trio
    const top = [...pages].sort((a, b) => book[b].wins - book[a].wins).slice(0, 5);
    const tries: string[][] = [];
    for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++) for (let c = b + 1; c < top.length; c++) tries.push([top[a], top[b], top[c]].sort(front));
    const t0 = tries[0];
    for (const o of [[1, 0, 2], [2, 1, 0], [0, 2, 1], [1, 2, 0], [2, 0, 1]]) tries.push(o.map((i) => t0[i]));
    let pick = tries[0];
    let pickScore = -1;
    tries.slice(0, 15).forEach((ids, k) => {
      const c = TW.climb(teamOf(ids), floors, hashSeed('practice', kind.name, p, day, k), { band: 'full' });
      const sc = c.reached * 1000 + c.hp.reduce((x, y) => x + y, 0) / 1e6;
      if (sc > pickScore) { pickScore = sc; pick = ids; }
    });
    const c = TW.climb(teamOf(pick), floors, hashSeed('counted', kind.name, p, day), { band: 'full' });
    // a counted climb wears 1 use of each Seal worn
    const worn = teamOf(pick).heroes.map((h) => h.seal);
    for (const w of worn) { const s = w && seals.find((x) => x.uses > 0 && x.line === w.line && x.grade === w.grade && x.roll === w.roll); if (s) s.uses--; }
    best = Math.max(best, c.reached);
    out.best.push(best);
    if (best >= 10 && out.f10 < 0) out.f10 = day;
    if (best >= 15 && out.f15 < 0) out.f15 = day;
    if (best >= 20 && out.f20 < 0) { out.f20 = day; break; }
  }
  return out;
}

const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
const pct = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] : NaN);
console.log(`Journey to the top of the Tower: ${PLAYERS} players per kind, up to ${DAYS} days (day 1 = first day played)\n`);
for (const k of KINDS) {
  const t = Date.now();
  const outs = Array.from({ length: PLAYERS }, (_, p) => player(k, p));
  const done = (f: (o: Out) => number) => outs.map(f).filter((d) => d >= 0).map((d) => d + 1);
  const row = (label: string, xs: number[]) =>
    `  ${label.padEnd(26)} ${xs.length}/${PLAYERS} players` + (xs.length ? `  median day ${med(xs)} (fastest ${Math.min(...xs)}, 75% by day ${pct(xs, 0.75)})  ≈ ${((med(xs) * k.minutes) / 60).toFixed(0)} h played` : '');
  console.log(k.name);
  console.log(row('Tower opens (3 pages + Seal)', done((o) => o.firstClimb)));
  console.log(row('best climb F10 (1st boss)', done((o) => o.f10)));
  console.log(row('best climb F15', done((o) => o.f15)));
  console.log(row('clears F20 (top)', done((o) => o.f20)));
  const stuck = outs.filter((o) => o.f20 < 0).map((o) => o.best.at(-1) ?? 0);
  if (stuck.length) console.log(`  not at the top by day ${DAYS}: best floors ${stuck.sort((a, b) => a - b).join(', ')}`);
  for (const w of [7, 14, 28, 42]) if (w <= DAYS) console.log(`  week ${String(w / 7).padStart(4)}: median best floor F${med(outs.map((o) => o.best[Math.min(w, o.best.length) - 1] ?? 0))}`);
  console.log(`  (${outs.reduce((n, o) => n + o.runs, 0)} runs, ${((Date.now() - t) / 1000).toFixed(0)} s)\n`);
}
