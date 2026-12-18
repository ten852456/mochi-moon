# Devnet: layout 8 upgrade, season 8, first real tests (2026-12-18)

Branch `fix/guided-run-heap-and-devnet-validation`. Owner's approval (2026-12-18): upgrade the existing devnet
program `CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS` in place, end season 7, make a new season; the live website
may stay incompatible meanwhile; no client deploy to Railway.

Everything below marked **devnet** was measured on devnet + the MagicBlock TEE (`devnet-tee.magicblock.app`, the
real VRF oracle). **local** = a local validator (`solana-test-validator`, no TEE, the admin answering randomness).

## 1. Season 7 before the change (devnet, read-only snapshot)

`onchain/docs/devnet-season7-snapshot.json` (raw Config, GameSeason, setup accounts on Solana and the TEE):

| | |
|---|---|
| Config | admin `3TKx…qjib`, operator `9fm4…ycWr`, current 7, count 7 |
| GameSeason 7 | Active, 2026-12-17 → 2027-01-16 (end_ts 1800071866), layout 7 |
| Ranking 7 (TEE) | 1 row: `5tLD…FXNi`, score 59287, 5 wins, 8 losses, no name; not closed |
| Pool 7/0 (TEE) | 1 shard, 3 seats (`M5uq…`, `5tLD…`, `4VnR…`) |
| Players | 3 Player accounts (6,720 B, delegated) |

What ending it and upgrading means for these accounts:

- `end_season 7` (devnet tx `3AkMW3…fXdS`): season 7 is Ended. Nothing was closed or deleted; its Ranking, Pool and
  the 3 Player accounts stay as they were (delegated to the TEE).
- Layout 8 Players are 6,776 B. The new program cannot load a 6,720 B season-7 Player (Anchor's zero-copy load reads
  past its end), so `issue_proof`, `finalize_player` and `close_player` no longer work for season 7: its rewards
  cannot be issued through the Merkle flow and the 3 players' rent (about 0.05 SOL each, devnet) stays in those
  accounts. Config, GameSeason, Ranking and Pool keep their sizes; `close_season` / `publish_root` / `clear_pool`
  of season 7 were not run (not asked; `publish_root` zeroes the ranking rows).
- Towns (Profile), names and Towers are per wallet, not per season, and their layout did not change.

## 2. The upgrade (devnet)

| | |
|---|---|
| source | commit `2bc9cfe` (this branch), retargeted to `CVDW5q…` (`retarget.mjs`), `cargo test -p mochi-game` 38/38 + heap tests |
| build | Agave 4.5 `cargo-build-sbf --arch v3`, 1,346,824 B, e_flags 3 (SBPFv3), sha256 `531c59303a52def24ed3f34c069faad62382c3cd7ae11b224e1c40d4af5c33f0` |
| buffer | `DJe8E9gzq46UiF6EsuZXFW1UffZYD3SsVxWGTtR6jzwq`, filled with `onchain/scripts/write-buffer.mjs` (the CLI's batched requests get 413 from the QuickNode plan; 429 from the public RPCs), read back = the build |
| upgrade tx | `2nJtHNgNZhrX7TcktBbAj1kigwTRCdh97srsCTH44HzpRtujFoN3YwWBd7Nbgk11Kgrp2z4gntukuJRYpzmyXcar`, slot 534346643 (`onchain/scripts/upgrade-program.mjs`, one loader `Upgrade`) |
| check | ProgramData `7ZNU…XVsK` on Solana **and** the TEE's copy: slot 534346643, authority `DcU6…Bdvm`, code = the build byte for byte, rest zero |
| cost | about 0.0077 SOL of fees; the program data shrank 1,387,880 → 1,346,824 B and its extra 0.1057 SOL came back |

## 3. Season 8 (devnet)

`devnet-new-season.mts --days 30 --shards 3 --take-over` (Game Admin `3TKx…`), setup read back in
`onchain/docs/devnet-season8-setup.json`:

- create_season `2ZisvJ…`, ranking/pool/monument/board `2dFrn7…`, pool shards 1–2 `3bNUbb…`, delegations
  `2dMCyn…`, `5hSnHH…`, `5z6cqo…`, TEE permissions `2cB35p…`, `2BLi1M…`, `66jnAy…`, set_season_secret `3JEmZ5…`,
  schedule `czCUpF…`, end_season 7 `3AkMW3…`, activate `3zfgBh…`.
- Read back: GameSeason 8 version 2, layout 8, sim 23, Tower 2, `pools` 3, Active until 2027-01-17; Config current 8;
  Ranking fill 0 / seated 0; pools 0–2 delegated, layout 8, season 8, 0 seats, public on the TEE; season secret
  private. Game Admin cost 0.121 SOL.
- The season secret is saved with the earlier ones (`~/.config/solana/mochi-devnet-season-keys.json`, `season_8`).
- Not run yet: adding a 4th shard while Active (`--shards 4` again).

## 4. Tests run on devnet

`onchain/scripts/devnet-xshard.mts` (the browser's own client, chain.ts, burner wallets; 7 test wallets funded with
0.25 SOL each from the upgrade authority; keys `xshard_w0…6` in the same keys file). Results in
`onchain/docs/devnet-xshard.json`.

| test | result |
|---|---|
| connect ×7 (init_player, init_profile, delegate, permissions, join_pool) | **pass** ×7. Shard 0 seats 0–5 to w0–w5; after the 6th seat `fill` moved 0 → 1; w6 got shard 1 seat 0; `seated` 2. The client never chose the shard (join_pool reads `Ranking.fill`) |
| guided run, run start (begin_guided + VRF callback) | **pass** ×4 (the guided offer came back) |
| guided run, training fight with no skill bought (8 tries lost: 9 fight simulations in the VRF callback) | **FAIL** ×4 (w6, w0, w1, w2): the callback never landed; each run is left at status RUN, request pending, guided 1 |
| ranked run, w6 / w0 / w1 / w2 | started by a bug in the test's phase selection (`--only fund` ran every phase; fixed), refused by the client before any transaction: the guided run is still pending ("your last run is not finished"). Not a result |
| everything else (cross-shard runs, defense, attacks) | **not run**: the test stops at the first callback failure (owner's rule) |

Cause, found in MagicBlock's oracle source (`magicblock-labs/ephemeral-vrf`, `vrf-oracle/src/oracle/processor.rs`,
last change 2026-09-14): the oracle sends every callback transaction with `set_compute_unit_limit(300_000)` (400,000
for a high-priority request, `RequestHighPriorityRandomness[Scoped]`; this program sends the normal scoped request,
discriminator 10). That limit covers the VRF proof check as well as this program's callback. The 9-simulation
training callback needs 388,000–412,000 CU in the program alone (local). Reproduced locally with the callback's
limit set like the oracle's (`CALLBACK_CU=… guided-heap-e2e.mts`):

| callback CU limit (local, program only, no VRF proof cost) | 9-simulation training callback |
|---|---|
| 1,400,000 | lands 4/4 (CU 399,115 – 412,122) |
| 400,000 | lands 2/3 (CU 387,967 and 393,065), fails 1/3 `exceeded CUs meter` |
| 300,000 | fails 2/2 `exceeded CUs meter`, run left pending (as on devnet) |

So the heap fix holds (the callback runs out of CU, not heap), but on devnet a training fight that needs about 6 or
more simulations cannot finish inside the oracle's callback. About 44,000 CU per simulation; a normal fight callback
is up to about 190,000 CU, under the limit.

Fix options (not made; owner to choose):

1. **Finish the training search outside the callback** (recommended): the callback runs the first tries that fit
   (e.g. 4), and when none wins it stores the search state (the xorshift state and try number, both from the VRF
   output) and leaves a "training to finish" step; the player's next transaction (`finish_training`, sent by the
   client with its own CU limit up to 1.4M) runs the remaining tries from the stored state. Same tries, same seeds,
   same opponent as now (bit-exact); the player cannot change the outcome, only delay their own run.
2. Ask for the high-priority request (400,000): not enough alone (fails locally for some seeds even without the proof
   cost).
3. Fewer tries (`TRAINING_TRIES` 8 → 4): fits, but changes which opponent a weak build gets: a rule change, ruled out
   unless needed.
4. A cheaper fight simulation: not enough headroom (it would have to be about 2× faster).

The 4 stuck test runs (w0, w1, w2, w6): their requests can be retried once a fix is deployed (`retry_request`), or
they stay as test leftovers; they are test wallets only.

## 5. Not done yet (needs the fix first)

Cross-shard encounters through real VRF, self-ghost exclusion, empty-shard / bot fallback, defense across shards,
DefensePending, global ranking, the attack cases (wrong / old-season pool, forged and replayed callback, admin
instructions from a player key), the local browser run against devnet season 8, adding a shard while Active.
Local results for all of these: `xshard-e2e` 30/30, `local-e2e` 51/51, `game-e2e` 106/106, `season-e2e` 98/98
(local, not devnet).

Client: `onchain/idl/mochi_game.json` is regenerated from this build (`anchor idl build`, address `CVDW5q…`); the 56
instructions the client and admin pages send all exist with the same account counts and argument sizes. The client
needs no season setting: it plays `Config.current` (8 now). The live site's client (v0.0.16, layout 7) is not
compatible with this program; that was accepted for this phase.
