// The showcase (server switch SHOWCASE=on, `npm run showcase`): the Guild's town from start to end in about 15 minutes,
// for people who see the game for the first time. The rules stay the game's own; only these things differ: the town clock
// runs fast, the first Arena run is shorter with gentle opponents, and after it three trained friends and supplies come.
// Never on a real server: the numbers here would break the town's economy.
import { Rng, hashSeed } from '../sim/rng';
import { type Team, teamFight } from '../sim/pick/board';
import { type PickRun, fightSeed, foeRun, teamOf, ultOpen } from '../sim/pick/run';
import { climb, climberOf, type FloorEnd } from './heroTower';
import { MARKET_FLOOR } from './heroMarket';
import type { Res } from '../sim/farm';
import { MAX_STARS, STAR_COST, grow, rollStats, rollWear, type Hero, type Roster, type TraitId } from './roster';

/** the town clock: 1 star to 5 stars is under 3 minutes of training, an egg hatches at once, a Guild pick is back in 9 s */
export const SHOW_SCALE = 1200;
/** wins that finish an Arena run (the game: 10) */
export const SHOW_WINS = 3;
/** heroes to pick at the start (the game: 5): one for the Arena, one for the town */
export const SHOW_PICKS = 2;
/** what the town gives after the first won run: enough for stars on several heroes, a bigger Hero Hall, a Market hero and a Ritual */
export const SHOW_GIFT = { wood: 5000, ore: 3500, crystal: 80, stardust: 2500 } as const;

/** a gentle opponent: a round 1 board, with 1 skill in the first fight and 2 in the second (a player who takes any card wins the first fight 2 times in 3, not 1 in 4) */
export function gentleFoe(round: number, seed: number): Team {
  const team = teamOf(foeRun(1, seed));
  let skills = 0;
  return { ...team, board: team.board.map((k) => (k?.kind === 'skill' && ++skills > round ? null : k)) };
}

/** not on the first posters: these need the right cards before their Ultimate is cast (measured: in 2 of 3 fights and 1 of 3) */
export const SHOW_LATER: readonly string[] = ['duelist', 'chrono'];
/** Once the Ultimate is open the player should see it: of some opponents, the first one it is cast against in a won fight. */
export function showFoe(s: PickRun, seed: number): Team {
  if (ultOpen(s)) {
    const me = teamOf(s);
    for (let k = 0; k < 200; k++) {
      const foe = teamOf(foeRun(1 + (k % 6), hashSeed(seed, 'show', k)));
      const r = teamFight(me, foe, fightSeed(s), s.round);
      if (r.winner === 0 && r.events.some((e) => e.type === 'ult' && e.side === 0)) return foe;
    }
  }
  return gentleFoe(s.round, seed);
}

const FRIENDS = ['berserker', 'witch', 'sage'];
/** three different ones: whatever the player's hero has, a friend can give something new at the Ritual */
const FRIEND_TRAITS: TraitId[] = ['thick', 'paws', 'team'];
/** always the same three: a team that is known to beat the first boss (tests/showcase-check.ts) */
const FRIEND_SEED = 4;
export function friends(from: number): Hero[] {
  return FRIENDS.map((t, i) => {
    const s = hashSeed(FRIEND_SEED, 'friend', i);
    const h: Hero = { t, n: from + i, st: 0, lv: 1, xp: 0, tr: [], w0: rollWear(t, s), iv: rollStats(s) };
    grow(h, 1, s);
    h.tr = [FRIEND_TRAITS[i]];
    h.build = teamOf(foeRun(10, s, [t]));
    return h;
  });
}
/** the friends move in (the Hero Hall may be over its size for a while) */
export function welcomeFriends(r: Roster) {
  const list = friends(r.seq + 1);
  r.seq += list.length;
  r.heroes.push(...list);
}

/** the stardust kept until then: a Market hero and a Ritual */
export const SHOW_DUST = 2000;
/** Nobody gets stuck: until the first 5-star hero there is always enough for the last star, whatever was bought before. */
export function keepGoing(r: Roster, f: { res: Record<Res, number> }): boolean {
  if (!r.wins || r.five || r.heroes.some((h) => h.st >= MAX_STARS)) return false;
  for (const [k, n] of Object.entries(STAR_COST[MAX_STARS]) as [Res, number][]) f.res[k] = Math.max(f.res[k], n);
  return true;
}

const won = (f: readonly FloorEnd[]) => f.filter((x) => x.ok).length;
/** A climb that shows the first boss and does not take long: of a few tries, the first that ends a little above it, else the best. */
export function showClimb(team: ReturnType<typeof climberOf>[], seed: number): FloorEnd[] {
  const rng = new Rng(seed);
  let best: FloorEnd[] = [];
  for (let k = 0; k < 8; k++) {
    const f = climb(team, rng.int(2 ** 31));
    if (won(f) >= MARKET_FLOOR && won(f) <= MARKET_FLOOR + 3) return f;
    if (!best.length || (won(best) < MARKET_FLOOR ? won(f) > won(best) : won(f) >= MARKET_FLOOR && won(f) < won(best))) best = f;
  }
  return best;
}
