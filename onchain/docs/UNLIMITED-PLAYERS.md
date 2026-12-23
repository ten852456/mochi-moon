# Matchmaking without seats (layout 9, season 9)

Branch `feat/unlimited-players`, from `main` de1360d. Replaces the pool shards of [MATCHMAKING.md](MATCHMAKING.md).
**Status 2026-12-23: on devnet and the TEE (`CVDW5q…`, slot 536174423), season 9, played by staging v0.0.17.** Not on
the live site. Merged as #174 (approved by JJ).

## Why

A pool shard holds 6 wallets and is made and paid by the Game Admin, so a season is full when nobody adds shards
(season 8: 24 of 24 on 2026-12-23). A fight also reads one shard, so it meets a bot when none of those wallets
reached the day.

## Accounts

| account | seeds | made by | size | readable by |
|---|---|---|---|---|
| `Builds` | `["builds", season, owner]` | the wallet, at setup | 1,848 B | everyone (finished runs only) |
| `Player` | (as before) | the wallet, at setup | 7,816 B (was 6,776) | the wallet |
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
- The callback limit is 300,000. In the whole game (below) the heaviest fight callback used 218,755.
- Filing a run: 5,798 (5,803), with a 250 B journal.
- 1,200 runs ending at once, all writing one index: all landed, none failed, in 1.35 s; up to 804 in one 400 ms slot.

### 60 wallets in one season (`engine/bench/crowd-e2e.mts`)

60 wallets join at once, then play in 3 waves of 20, each wave at the same time; the program's own code answers the
randomness. Two runs; numbers of the first, callback maximum of both:

- all 60 joined in 1.8 s; 20 runs ending together were all saved within 1.3 s
- 743 fights in the waves: wave 1 met only bots (nobody had finished a run), waves 2 and 3 met **no bot at all** (519
  fights, up to day 16)
- the last wave met 40 different players; nobody met their own run
- every result reached its owner (519 of 519), and every run in the index was one its owner still keeps
- any other account than the rolled ones, in a request or an answer, is refused (`WrongOpponent`)
- fight callback: mean 84,913, maximum 218,755 CU

### Devnet, the MagicBlock TEE and the real VRF oracle (2026-12-23, `onchain/scripts/devnet-crowd.mts`)

On a separate test program made from this build (`D2PJRSuYzMNxmoQKSxNMa6vA6PEngDX9hgxA8SdPzBJA`, 1,377,656 B); the game's
program and season 8 were not touched.

- **50 wallets, 17/17 checks:** 10 played at the same time, then 40. 662 of 663 fights met another player, one a bot.
  4 wallets had finished a run before; season 1 of a new program starts with bots only.
- All 700 results reached their owners; every run in the index was one its owner still keeps; nobody met their own run.
- The oracle answered all 759 requests. 40 wallets finished at the same time: all saved in 14 s (this script held itself
  to 20 calls a second to the TEE, so the times are the script's, not the TEE's).
- Refused as they must be: other accounts than the rolled ones (request, duel), a second request at the same moment, a
  second rematch of one result, a new run while results wait. An interrupted `finish_run` is completed by `post_defense`.
- **6 wallets in a season made on the /admin page, 18/18:** the same, plus a guided run's training fight.
- **A real browser with a stand-in Phantom, 45/45** (`/play`: setup, town, a whole Sprint, a Ranked run, Tower, Moon Duel,
  profile, log out). That duel met the AI: nobody else had a Sprint build yet.
- **`devnet-e2e.mts`, 44/44**: privacy (who reads what, during and after a run), names, town, season end; a forged reward
  claim refused, the real one paid, a second one refused.
- **`devnet-close-season.mts`: 51 of 51 players refunded**, 1.3364 of 1.3371 SOL, 16 proofs, nothing failed.
- **/admin: a season created and started in 15 s**, 4 approvals, 0.0908 SOL.
- The callback's compute can't be read: the TEE hides it. That every request was answered is the evidence that it
  fits the oracle's 300,000 CU; the numbers above are from the local validator.

### Season 9 on the game's program (2026-12-23)

- Season 8 closed first: 26 of 26 players refunded, 0.479369392 of 0.479629904 SOL (about 0.00001 a player was gone
  from the accounts before they closed; not traced further).
- 50 wallets, second run (two browser wallets in the season too): 653 of 655 fights against players, 748 of 748
  requests answered, 16 of 17 checks. The failed one: a bot on day 17 although 4 wallets were rolled. After the
  last-chance loss the next wallets are rolled for the day just played, so none may reach the next one. At most once a
  run; fixed in #177, see below.
- The first run's 4 failed checks were the script's: it took itself to be alone in the season. It now counts the other
  players.
- Staging in a browser: 45/45 with a new wallet; 30/30 with a wallet that had a town and a name before.

### The upgrade for #177, with season 9 running (2026-12-23)

- Rehearsed on a separate devnet program first: upgraded while 20 wallets played, no request lost, no error. The old code
  gave 5 of 17 fights after a last chance a wallet that had not reached the day; the new one 0 of 40.
- Then on `CVDW5q…` with nobody in a run and nothing in the oracle's queue. The season's accounts were the same byte for
  byte before and after. The TEE ran the new code about 15 s later.
- After it, in season 9: 50 wallets 18/18, 634 of 634 fights against players, 37 after a last chance, 732 of 732 requests
  answered. 40 Sprint runs: 260 of 260 fights against players, and 6 of 6 against bots on days nobody had reached.
- **Going back:** deploy the build before it (1,377,656 B, sha256 `24072110…`); same layout, no season change. Tried on a
  local validator. A program that grows needs `solana program extend` (at least 10,240 B) some seconds before the upgrade.
- Public devnet now takes 20 `sendTransaction` in 10 s: `PAR=1 WAIT_MS=420` for `write-buffer.mjs`, one upload at a time.

## Cost

A new wallet's setup on devnet, from the rates in `setupCost.ts` (`tests/chain-cost-check.ts`):

| | layout 8 | layout 9 |
|---|---|---|
| spent or locked at setup (accounts, Tower, name) | 0.0463 SOL | 0.0572 SOL |
| the wallet must hold | 0.0641 | 0.0777 |
| with the Tower's fight storage | 0.1257 | 0.1367 |

That is 0.0110 more: `Builds` 0.0083 (rent 0.0051, back at season end; delegation 0.0032, spent) and the larger `Player`
0.0027 (back at season end). Mainnet estimate: 0.0770 → 0.0955. On the local validator the wallet paid the priced setup
to the lamport (`cost-e2e.mts`). Measured on devnet with the TEE: a fresh wallet in the browser spent 0.1367 with name, Tower
and its fight storage, as priced; season and town accounts alone cost 0.0433. The admin pays 2 indexes a season, whatever the number of players.

## Limits

- An opponent comes from the 280 newest runs per rules set, not from every run of the season.
- One person with many wallets still adds up to 5 runs per wallet.
- The leaderboard keeps its top 16.
- Bots stay at a season's start and on days nobody else has reached.

## Release

Devnet program `CVDW5q…`. Rehearsed on a local validator with the program that is deployed today (season with 4 players
closed, everyone refunded, upgrade, rewards claimed, towns and names unchanged, new season joined).

**Before anything:** JJ's approval of this change. Agave **4.x** CLI (3.1 refuses this SBPFv3 build), about 3.63 SOL in
the upgrade authority's wallet (3.55 for the upload buffer, returned by the upgrade, and about 0.08 for the longer account).

1. **With the old program still deployed**, close season 8. Anyone's refund needs the old program: the new one cannot read
   layout 8 accounts. Nobody can play from here until step 4.
   ```bash
   ADMIN_KEY=<game admin> npx tsx onchain/scripts/devnet-close-season.mts 8 season8.json              # the plan, sends nothing
   ADMIN_KEY=<game admin> npx tsx onchain/scripts/devnet-close-season.mts 8 season8.json --end --go
   ```
   Every player gets their proof saved, their row finalized and their rent back; then the ranking root and the shards. It
   can be started again after a stop and does not finish while a player is left. Do not upgrade before it says all are paid.
2. `solana program extend <program> 31240`, then `solana program deploy` with `--use-rpc`. Public devnet refuses an
   upload above about 40 transactions in 10 s: write the buffer first, slowly, and deploy from it.
3. Check that the code on Solana and on the TEE is the build's (sha256). The TEE went on running the old program for
   about 2 minutes after the upgrade (2026-12-23): make no season before its program account shows the new code.
4. Season 9 on /admin → Seasons (or `devnet-new-season.mts`), and the matching website at the same time: the old site
   cannot play on the new program, nor the new site on the old one.
5. `devnet-e2e.mts` or a browser run on it before players are told.

**Going back:** `deployed-layout8.so` is the build that runs today (1,346,416 B, sha256 `04178aab42b807d5…`; read from
devnet, equal to the local layout 8 build). Deploy it over the new one (the longer account stays), start a new season with
it and put the old website back. Close season 9 first, with the new program, or its players' rent is stuck. Season 8 itself
does not come back: once closed it is over. Before step 1 nothing needs undoing.
