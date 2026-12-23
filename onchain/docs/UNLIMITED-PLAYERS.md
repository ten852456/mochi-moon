# Matchmaking without seats (layout 9, season 9)

Branch `feat/unlimited-players`, from `main` de1360d. Replaces the pool shards of [MATCHMAKING.md](MATCHMAKING.md).
**Status 2026-12-23: design + measured prototype** (`programs/mochi-game/src/arena.rs`, not wired into the game yet).
For JJ's review.

## Why

A pool shard holds 6 wallets and is made and paid by the Game Admin, so a season is full when nobody adds shards
(season 8: 24 of 24 on 2026-12-23). A fight also reads one shard, so it meets a bot when none of those wallets
reached the day.

## Accounts

| account | seeds | made by | size | readable by |
|---|---|---|---|---|
| `Builds` | `["builds", season, owner]` | the wallet, at setup | 1,848 B | everyone (finished runs only) |
| `RunIndex` ×2 | `["runs", season, rules]` | the admin, once a season | 10,128 B | everyone |

- `Builds`: the wallet's last 5 finished runs (the same `GhostSet` as a pool seat) and its 4 newest defense results,
  which name the attacker by wallet.
- `RunIndex`: one for Classic, one for Sprint. The 14 newest runs per last day reached (20 days, 280 runs), as
  (owner, run number). 10,240 B is the limit of an account copied by CPI at undelegation, hence 14.
- `Pool`, `init_pool`, `join_pool`, `clear_pool`, `Ranking.fill` / `seated` and `GameSeason.pools` are no longer used.

## A fight

1. The callback of the fight before (day 1: the run-start callback) rolls up to 4 different wallets from the index:
   only runs whose last day is the next fight's day or later, never the player's own. They are kept in `Player`.
2. `request_action` must name exactly those wallets' `Builds`; they become the VRF callback's accounts (read only).
3. The callback picks one run among all of theirs that reach the day, unmet ones first, and builds that day's build.
   Nothing to pick: a bot.

**Why 4 and not 1:** a transaction names its accounts and `Builds` is public, so with one candidate the player could
read the exact build before the fight and counter it. With 4 they see up to 20 builds (today: a shard's, up to 30).
With few players there are fewer candidates, down to one known opponent, as today.

## The end of a run

`finish_run` saves the run in the owner's `Builds` and files it in the index. The runs that `Builds` evicts leave the
index in the same instruction, so the index never names a run that is gone, and a wallet has at most 5 runs in it.
An opponent can still replace a run between a roll and its fight: the other candidates' runs are used, else a bot.

Defense results are written into the opponents' `Builds`: `finish_run` takes a few, `post_defense` the rest, and no new
run begins before all are written (as today).

## Moon Duel and rematch

A duel's opponents are rolled from the index and kept in `Player`, as for a fight. A rematch names the attacker's
`Builds`, so it works against any attacker (today: only one in the same shard).

## Measured (2026-12-23, local validator, Agave 4.5, SBPFv3, `engine/bench/arena-cu.mts`)

Compute units of a whole instruction, mean (max) of 40, full index:

| candidates | day 2 | day 8 | day 15 | slowest roll |
|---|---|---|---|---|
| 1 | 3,099 (3,269) | 5,772 (5,996) | 10,142 (10,254) | |
| **4** | 5,509 (5,887) | 8,056 (8,374) | **12,173 (12,351)** | 18,148 (18,546) |
| 10 | 11,082 (12,428) | 13,422 (13,930) | 17,418 (18,234) | 24,412 (24,987) |

- Pick + the next fight's roll; "slowest roll" = day 1, a full index held by fewer wallets than wanted.
- The callback limit is 300,000. The heaviest fight callback measured in layout 8 is 188,382, its own pick included,
  so 4 candidates stay under about 207,000.
- Filing a run: 5,798 (5,803), with a 250 B journal.
- 1,200 runs ending at once, all writing one index: all landed, none failed, in 1.35 s; up to 804 in one 400 ms slot.

**Not measured:** the MagicBlock TEE. Its scheduler and limits differ; check them on devnet before season 9.

## Cost

One more delegated account per wallet: about 0.0083 SOL on devnet (rent 0.0051, back at season end; delegation
0.0032, spent), from the rates in `setupCost.ts`. The admin pays 2 indexes a season, whatever the number of players.

## Limits

- An opponent comes from the 280 newest runs per rules set, not from every run of the season.
- One person with many wallets still adds up to 5 runs per wallet.
- The leaderboard keeps its top 16.
- Bots stay at a season's start and on days nobody else has reached.

## Release

Layout 9 refuses season 8's accounts: deploy together with season 9. The deployed program has 15 B of spare room, so
its account must be extended first.

## Left to do

Program wiring, the browser and admin, `setupCost.ts` and its test, `predeploy.ts` (free seats → indexes), the e2e
suites, and a local run with 50+ wallets.
