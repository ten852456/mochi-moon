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
- Adding a shard while Active (`--id 8 --shards 4`, after the tests below): pool shard 3 `4N941h…`, delegated
  `3zEZdt…`, public on the TEE `2V25k6…`; read back: season 8 Active, `pools` 4. Game Admin cost 0.0297 SOL.

## 4. Tests run on devnet

`onchain/scripts/devnet-xshard.mts` (the browser's own client, chain.ts, burner wallets; 7 test wallets funded with
0.25 SOL each from the upgrade authority; keys `xshard_w0…6` in the same keys file). Results in
`onchain/docs/devnet-xshard.json` (183 fights in all).

### 4.1 First round: the training fight did not fit the oracle's CU limit

| test | result |
|---|---|
| connect ×7 (init_player, init_profile, delegate, permissions, join_pool) | **pass** ×7. Shard 0 seats 0–5 to w0–w5; after the 6th seat `fill` moved 0 → 1; w6 got shard 1 seat 0; `seated` 2. The client never chose the shard (join_pool reads `Ranking.fill`) |
| guided run, run start (begin_guided + VRF callback) | **pass** ×4 (the guided offer came back) |
| guided run, training fight with no skill bought (8 tries lost: 9 fight simulations in the VRF callback) | **FAIL** ×4 (w6, w0, w1, w2): the callback never landed; each run was left at status RUN, request pending, guided 1 |
| ranked run, w6 / w0 / w1 / w2 | started by a bug in the test's phase selection (`--only fund` ran every phase; fixed), refused by the client before any transaction ("your last run is not finished"). Not a result |

Cause, found in MagicBlock's oracle source (`magicblock-labs/ephemeral-vrf`, `vrf-oracle/src/oracle/processor.rs`,
last change 2026-09-14): the oracle sends every callback transaction with `set_compute_unit_limit(300_000)` (400,000
for a high-priority request, `RequestHighPriorityRandomness[Scoped]`; this program sends the normal scoped request,
discriminator 10). That limit covers the VRF proof check as well as this program's callback. The 9-simulation
training callback needed 388,000–412,000 CU in the program alone (local). Reproduced locally with the callback's
limit set like the oracle's (`CALLBACK_CU=… guided-heap-e2e.mts`, the old search):

| callback CU limit (local, program only, no VRF proof cost) | 9-simulation training callback |
|---|---|
| 1,400,000 | lands 4/4 (CU 399,115 – 412,122) |
| 400,000 | lands 2/3 (CU 387,967 and 393,065), fails 1/3 `exceeded CUs meter` |
| 300,000 | fails 2/2 `exceeded CUs meter`, run left pending (as on devnet) |

The heap fix held (the callback ran out of CU, not heap).

### 4.2 The fix: the training fight is one fixed bot (owner's decision, 2026-12-18)

`training_opponent` no longer searches 8 tries for a bot the build beats: the opponent is always day-1 bot template
`TRAINING_BOT = 1` (`BOT_BUILDS[0][1]`, the knight) cut to its first skill, at the fight's VRF seed. One simulation.
The client's guide picks its card pair against the same bot (`guidePlan.ts` `chainTrainingBot`, chain mode only; the
server game is unchanged). Measured before choosing (TS, 1,396 guided builds): bot 1 is beaten 98.0% (the old search
98.8%); buying nothing loses 100%, as before. `tests/guide-check.ts`: the guide's pair wins 1,200/1,200.

| | |
|---|---|
| tests (local) | `cargo test -p mochi-game` 38/38 + heap tests (training opponent: 0 allocations; callback peak 7,448 B); guided-heap-e2e on the SBF build: `CALLBACK_CU=300000` 9/9 (CU 57,265–57,800, heap peak 8,288 B), `CALLBACK_CU=200000` 5/5; local-e2e 51/51, session 16/16, xshard-e2e 30/30, client-e2e 10/10, social-e2e 16/16, game-e2e 106/106; `npm run typecheck`, `npm test`, `npm run build` pass |
| build | commit `4195316`, retargeted, 1,345,616 B, SBPFv3, sha256 `20edc3ce92878c7058152e686867218a5d05a19fb0750645b3a6124aeb89802a` |
| buffer | `B4brBpsK2gkwpxR4FpVrGznWCGGTiyqJUJRRv3B7GpSt` (created by `write-buffer.mjs`, read back = the build) |
| upgrade tx | `5sc9PstRMhQsi86qJkvP2P6gKFsEBur1pT5nhgA4SCxwtThVjJRC1K34rka9AeUKCFdPrxWtParKSoHAQfP7LhQR`, slot 534361157 |
| check | Solana ProgramData: slot 534361157, code = the build byte for byte. TEE: its ProgramData copy still showed the first upgrade (slot 534346643) more than 10 minutes later, but the TEE's executable program account (loader v4, `LoaderV411…`) holds the new build byte for byte, rest zero, and the TEE runs it: the fixed-bot callbacks below landed |
| cost | about 0.0045 SOL net (fees; the buffer's rent comes back at upgrade) |

### 4.3 Second round, on the fixed-bot program

| test | result |
|---|---|
| the 4 stuck guided runs (w6, w0, w1, w2): `retry_request`, then played out and finished | **pass** ×4. Each training fight landed (bot, the fixed knight); runs played 10–12 fights, finished, guided 2 |
| ranked run ×7 (real VRF picks the shard per fight) | **pass** ×6 (w0, w1, w2, w4, w5, w6, plus w3 in the first round). w3's second ranked run was refused by the client before any transaction: "today's free run is used and no ticket", the daily limit, correct |
| casual run | w1, w5 pass; w6, w0 marked fail by the test, not the chain: the test replayed each fight without the day's event (Casual runs have one; Ranked has none) and 5 of 23 fights disagreed. Fixed in the test (`eventFightOpts`, as the game's own replay in ui.ts); a new Casual run of w5 then replayed 14/14 equal to the chain's result |
| own ghost never met | 0 of 158 ghost fights met the player's own ghost |
| cross-shard encounters | 78 of 158 ghost fights met a ghost from the other shard (shard 0 ↔ shard 1) |
| empty-shard / bot fallback | w6 (alone in shard 1) rolled its own shard 11 times: a bot all 11 times. Empty shards 2 and 3 were never rolled (the roll only covers `seated` shards) |
| defense across shards + DefensePending | **pass** (w0, shard 0): after its run, results were pending for shard 1 (`vsPost` 12775); `begin_run` was refused with error 6048 (DefensePending); `post_defense` cleared it; the next run began |
| attacks (w1) | **pass**: each refused with an InstructionError: a fight with another shard's pool, with season 7's pool, with a shard past `pools`; a forged VRF callback signed by the player; init_pool, end_season and create_season from a player key |
| replayed VRF callback | **not run on devnet**: the test resends an earlier oracle callback byte for byte, and the TEE does not return callback transactions (`getTransaction` finds none; every fight shows `callback not found`). Local only: xshard-e2e C13 and local-e2e S4 refuse it |
| callback CU on devnet | **not measurable**: the TEE hides callback transactions and their logs. Local: 57K CU for the training fight, at most about 190K for a normal fight |
| global ranking | the browser's leaderboard (season 8 Ranking on the TEE) lists 7 players from both shards, ordered by wins (1st: w6, shard 1, 10–4) |
| adding a shard while Active | **pass** (section 3) |

### 4.4 Local browser against devnet season 8

The game server from this branch on `localhost:18180` (`npm start`, empty `DATA_DIR`, the QuickNode RPC in a git-ignored
env, `rpcBatch` 5), `?chain=1&wallet=burner`, a new burner wallet `G9ts…3kMr` funded with 0.25 SOL:

- The page bound to season 8 by itself (`Config.current`); no setting.
- Onboarding: name step, one approval (season account, town, Tower, name, 7-day game key, 0.1257 SOL); "ready" through
  the TEE.
- Guided run: hero pick, the guide's two skills, the training fight against "AI · Knight" (the fixed bot) won; then
  day 2 against a player ghost (lost), day 3 against another ghost (won by knockout). Reloading the page resumed the run
  (day 4).
- Leaderboard: see 4.3. Not tried in the browser: finishing the run, the social pages (local social-e2e 16/16).

## 5. Cost (devnet SOL)

| account | before | after | spent |
|---|---|---|---|
| upgrade authority `DcU6…` | 11.603176 (after upgrade 1 and funding w0–w6) | 11.348637 | 0.2545 (0.25 to the browser wallet, the rest upgrade 2) |
| Game Admin `3TKx…` | 4.300611 (after season 8) | 4.270948 | 0.0297 (shard 3) |
| browser wallet `G9ts…` | 0.25 | 0.124262 | 0.1257 (its accounts' rent) |
| test wallets w0–w6 | 0.25 each | about 0.2047 each | their accounts' rent; fights on the TEE cost nothing |

## 6. Still open

- Season 7's 3 Players stay locked (section 1).
- The live site's client (v0.0.16, layout 7) is not compatible with this program; accepted for this phase. No client
  was deployed to Railway.

Client: `onchain/idl/mochi_game.json` is regenerated from the build (`anchor idl build`, address `CVDW5q…`); the 56
instructions the client and admin pages send all exist with the same account counts and argument sizes. The client
needs no season setting: it plays `Config.current` (8 now).
