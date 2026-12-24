# Mochi Moon on chain

The arena's rules as a Solana program, run inside a MagicBlock private ephemeral rollup (TEE) on devnet.
**Devnet prototype:** not audited; mainnet needs an audit, legal review, a multisig upgrade authority and
MagicBlock's production terms first.

> **Chain mode and the server game (2026-12-11, branch feat/onchain-catchup):** on chain: Ranked / Casual / Moon
> Sprint runs, the Daily Event, shop Undo and Pick for me, the guided first run (`begin_guided`: the guide's seed, then
> the training fight; once per wallet), Tower v2 floors and the Seal link, the town, Hero Book, Seals and store, the
> Moon Gift (`daily_claim`), Moon Duel (`duel`), "While you were away" (defense results in the Pool, written at
> `finish_run`), the town feed (Monument), the Moon Market (its 4 shards made on devnet by
> `scripts/devnet-market.mts`), names and the public leaderboard. **Still different from the server game:**
> (1) Moon Points and the rank ladder are not on chain (off on the server too until `MOON_START`); (2) the
> leaderboard's "today" tab shows the season board (the Ranking keeps each wallet's season best only); (3) replays:
> the last fight and the last duel only, no lasting replay links (owner 2026-12-04); (4) the defense log keeps 4
> results a player, "seen" is kept per browser, and only finished runs write results; (5) a name is claimed once
> (`claim_name`) instead of typed; (6) the guided run is once per wallet (a replayed guide off chain picks a seed
> again). Played end to end in Chrome on devnet on 2026-12-11 (a guided run to the crown, the Moon Gift, a counted and
> a practice duel, the feed, the Market); that play found and fixed two client bugs: a 90 s wait on "waiting for your
> Tower on the TEE" for a wallet on a new browser, and the Market always shown closed in chain mode.
>
> **Board order (2026-12-11, owner: "yes"):** a finished Ranked run's board score is `run_score` (lib.rs):
> wins × 10,000 + (100 − losses) × 100 + (100 − end day), so the chain board sorts exactly like the server's
> (routes/meta.ts `better`: more wins, then fewer losses, then the earlier end day; a full tie: the first one, by
> slot). It was wins × 100 + HP left, which put a 10–2 run with more HP above a 10–0 run, and kept a 0-win run
> with 0 HP off the board. Now every finished Ranked run can enter it, as off chain. The wallet panel shows the
> best as "8W · 7L · day 15" (chainUi.ts `bestRunText`). Same account layout; the devnet test program runs it
> since slot 531831530, with season 6 (`65MuHAx3…`, Active until 2027-01-10; season 5 ended to make way).
> Local: program tests 26/26, game-e2e 102/102 (a check that the row's score is the server order), cost-e2e 32/32
> (season end and claim), social-e2e 12/13 (the miss: A's empty day-1 build won the fight the check expects it to
> lose; a roll of the fight, the score does not touch fights). The full devnet end-to-end was not run again for this
> change: it makes and ends its own season, so the players' season would have been number 7.
>
> **Sim v23 (2026-12-08, Moon Sprint):** the TS sim has per-run rules (`src/sim/rules.ts`); a build of a Moon Sprint
> run carries a mark and its ultimate reaches Lv2 with 1 line skill at Lv3 (Classic: 3). The Rust fight engine takes
> this as a parameter, `simulate_rules(a, b, [sprint_a, sprint_b], …)`; `simulate` is the Classic call and the stored
> `Build` layout is unchanged (chain mode plays Classic only), but `SIM_VERSION` went 22 → 23, and the program checks
> it on every Player and Pool (`player_mut`, `check_pool`): an upgrade built from this branch makes the accounts of a
> v22 season fail with `SimVersion`, so it needs a new season and a new `chain.json` (a Classic fight itself is
> computed exactly as in v22). **The devnet test program (below) runs this code since 2026-12-11** (branch
> feat/onchain-catchup, slot 531831530), with season 6. Fights
> are bit-exact for both rules: 2,000 / 2,000 cases, 1,256 of them with a Sprint build (`RUNS=0 npm run ts-to-rust`).
> `run.rs` has the Classic run rules (next note) and does not know the Sprint run rules.
>
> **Parity (2026-12-03):** fights and whole runs are bit-exact (20,000 / 20,000 fights, 20,000 / 20,000 runs,
> 1.9 M actions). `run.rs` now has the v0.0.1 run rules: random day-1 shop, first reroll of a day free, relic days
> 2 / 4 / 6 with `RELIC_LUCK` on and the line weight off (both generated from `relics.ts`), lone wolf from the second
> relic day, days 1–2 losses cost 1 HP, streak bonus cap +2. CI requires both. The deployed devnet program
> (`7yVgjz…`) still runs the old rules: rebuild, deploy and start a new season for this to take effect.
> On Windows without Visual Studio, `npm run ts-to-rust` uses the GNU toolchain
> (`rustup toolchain install stable-x86_64-pc-windows-gnu`).
>
> **Town (stage 1, 2026-12-03):** `farm.rs` = `src/sim/farm.ts` + `cosmetics.ts`, bit-exact on 2,000 towns /
> 380,000 actions (every visit op, hatch, run end, Tower egg drop, season turn; in CI). The town uses f64 where the TS
> does, only with IEEE-exact operations in the TS order; the two non-integer powers (upgrade costs, mastery XP) are
> tables from `codegen-farm.mts`. Deployed on the test program only.

| | |
|---|---|
| Program (devnet) | `7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r` |
| TEE validator | `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` (`https://devnet-tee.magicblock.app`) |
| Season the client plays | `../src/client/public/chain.json` |
| Toolchain | Anchor 1.0.2, ephemeral-rollups-sdk 0.16.2, Rust stable |

## Layout

```
engine/mochi-engine/   the game engine in Rust: integer-only, no heap, runs on SBF and natively
  src/combat.rs        the fight (port of src/sim/combat.ts, same order of operations)
  src/run.rs           one run: shop, gold, HP, marks, last chance (port of src/sim/run.ts)
  src/ghost.rs         compressed ghost storage: 6-byte skills, per-day journal, ring arena
  src/farm.rs          the town, eggs, hatching, looks (port of src/sim/farm.ts + cosmetics.ts) + the op encoding
  src/data.rs          GENERATED from src/sim by codegen.mts (do not edit)
  src/farm_data.rs     GENERATED from src/sim/farm.ts + cosmetics.ts by codegen-farm.mts (do not edit)
  tests/               parity tests vs the TS sim (diff, run_diff, ghost_roundtrip, farm_diff, …)
engine/codegen.mts     src/sim → data.rs
engine/codegen-farm.mts  src/sim/farm.ts + cosmetics.ts → farm_data.rs
engine/diff/           TS-side parity case generators (gen.mts fights, run-gen.mts runs, farm-gen.mts towns,
                       search.mts worst cases); farm-gen.mts `bytes` checks the web decoder against the Rust layout
programs/mochi-game/   the Anchor program (src/town.rs: Profile, Monument, the town instructions)
scripts/               season setup + end-to-end tests (Node; `npm install` in scripts/ first)
idl/mochi_game.json    program IDL for the scripts
```

## TS → Rust

From the repo root: `npm run ts-to-rust` (see the main README). It regenerates `data.rs` from `src/sim`, generates
parity cases from the TS sim, and runs the Rust engine against them: every tick of every fight and every action of
every run and every town must hash identically; then the web client's decoder (`src/web/features/chain/farmBytes.ts`)
must read the Rust `Farm` bytes back exactly.

## The program

Accounts per season: `Season` (times), `Ranking` (top 16 + reward Merkle root), 2 `RunIndex` (newest finished runs by last day, one per rules set),
one `Builds` per wallet (its last 5 finished runs and 4 newest defense results),
one `Player` per wallet (run state, journal of every day's build, session key), `Monument` (the community pour,
public). For good, one `Profile` per wallet (["profile", owner]: the town, resources, hero unlocks, tickets, free runs,
eggs, machines, looks, stardust; private to the owner + session key) and one `Tower` per wallet (["tower", owner]: the
Hero Book, the season's counted climbs, the climb in progress; private to the owner + session key) with its 3 fight
slices (["tslice", owner, i], 8,920 B each, private with no members; made before the wallet's first counted climb, not at
setup); per season a public Tower board
(["tboard", season], the top 20 climbs). Player and RunSecret are delegated to the TEE and private (permission
program); the run indexes, the Builds and the ranking are delegated and PUBLIC; only the season's final results come back to Solana.

**Public board, post-round disclosure, last-fight replay (owner decisions 2026-12-04; src/board.rs).** The leaderboard
is live and public: each Ranking row (160 B, top 16) holds the player's name, score, wins, losses and the final build
of their best finished Ranked run. A run's build becomes public only when its round (one Arena run) is over, never
before: `finish_run` (`archive`) is the one place that writes a Ranking row or a saved run (which opponents and Scout
read). Nothing else is published: no fight logs, no opponent builds, no lasting replays, and no per-player public
account. Replay = the last fight of the run in progress only, for its player: its inputs (`prev`, `last_opp`,
`last_seed`, `last_day`, about 190 B already in the private Player) are simulated again in the browser, also after a
reload; the next fight overwrites them, and `finish_run` and the next run's start clear them. The name is kept in the
private Player (`set_name`) and copied to the row only when a finished run makes the board. No instruction logs a
build. Trade-off accepted by the owner: a board score cannot be re-checked by replaying the run; it rests on the
program running in the attested TEE (top-16 verification records skipped for now).

Instructions (sim v22, layout 6; randomness: docs/RANDOMNESS.md):

- **delegation + privacy (one instruction each, `kind`: 0 Player, 1 RunSecret, 2 SeasonSecret, 3 Pool shard,
  4 Ranking, 5 Profile, 6 Monument, 7 Tower, 8 Tower fight slice (shard = its index), 9 Tower board, 10 market, 13 equipment
  shard; args
  `kind, season, shard`):** `delegate` (to the TEE validator) and
  `set_permission` (TEE). Player / RunSecret / Profile: their owner signs; SeasonSecret: the season admin signs (pass
  the Season account; the other kinds pass the program id for "none"). Permissions: Player and Profile = owner +
  session key, Tower = owner + session key; Monument, Tower board, market, Pool and Ranking = public; all others no
  members.
- **admin / season:** `init_season` (+ season secret commitment; only `SEASON_ADMIN` may sign it, the devnet test
  program's upgrade authority: an open `init_season` let any wallet make seasons, and each new season gives a Tower
  record a fresh banked climb and fresh first clears; a `--features local` build leaves it open for its scripts' new
  admins; another deployment changes the constant; run one season at a time, as the Tower record follows the season
  it is used with), `init_season_secret`, `delegate` + `set_permission`
  (kind 2), `set_season_secret` (TEE, must match the commitment), `set_season_end`, `init_pool`, `init_ranking`,
  `delegate` + `set_permission` (kinds 3, 4), `init_monument` + `delegate` + `set_permission` (kind 6),
  `init_tower_board` + `delegate` + `set_permission` (kind 9; `scripts/season-monument.mts` makes both)
- **player setup (owner signs):** `init_profile` (once per wallet), `init_player` (creates Player + RunSecret),
  `delegate` (kinds 0, 1, 5), then on the TEE `set_session` + `set_profile_session` + `set_permission` (kinds 0, 1, 5);
  `revoke_session`, `revoke_profile_session`; `init_tower` (once per wallet), `delegate` (kind 7), then on the TEE
  `set_tower_session` + `set_permission` (kind 7); before the first counted climb `init_tower_slices` (the 3 fight
  slices; idempotent: makes the missing ones), `delegate` (kind 8 × 3), then on the TEE `set_permission` (kind 8 × 3); `claim_name(name, tag, key)`
  (owner signs, on Solana, once per wallet: makes `PlayerName` `["pname", owner]` = owner, 4-hex tag 0001–FFFF,
  base name ≤ 43 bytes, and `NameClaim` `["name", sha256(ASCII-lowercased name), tag LE]`, so a name + tag is
  unique whatever the case; about 0.003 SOL rent on devnet, kept); `set_name()` (owner or session key, no
  arguments: copies `name#TAG` from `PlayerName` into the Player; the client sends it with `finish_run` only when the
  wallet has a name). The Player keeps `last_opp_seat` (seat + 1 of the last ghost fought, 0 for a bot) in a former
  padding byte, so the client shows the ghost's name; the Player stays 6,416 B
- **town (owner or session key, on the TEE; ops encoded as in engine `farm.rs` `decode_action`):** `farm_act` (ops
  without a roll, all-or-nothing), `farm_request` (collect / recall / upgrade, hatch, the season turn: checked and
  fixed, then the VRF callback `farm_apply` applies it), `retry_farm_request` (after VRF_TIMEOUT_SLOTS). `begin_run`
  spends the day's free run or a ticket from the Profile; the end of a run pays stardust, eggs and the ticket refund
  into it.
- **play (owner or session key, on the TEE):** `join_pool`, `begin_run` (VRF request), `vrf_callback` (VRF program only),
  `retry_vrf` (after VRF_TIMEOUT_SLOTS), `pick_hero`, `act`, `act_batch` (≤ 32 actions, atomic), `fight`, `finish_run`
- **Tower (stage 3, src/climb.rs; owner or session key, on the TEE):** `finish_run` takes
  the Tower as an optional last account and records the run's build in the Hero Book (an owned hero's first Save at
  once, later runs pending; kept or dropped with `store_act`), then the store's run end (line rank, the Seal offer
  rolled from the run's VRF secret). A counted climb: `tower_lock(heroes, rule, ration, spare)`
  (3 owned heroes with a Save, their worn Seal and equipment, the supplies taken; spends a banked climb, 1 a day up to 3;
  VRF request), `tower_seed` (VRF callback),
  `retry_tower_seed` (after VRF_TIMEOUT_SLOTS), then `tower_play(climb_no, cursor, budget)` until the climb is paid:
  floors are fought one after another; a transaction plays at most `budget` fight ticks (a new floor counts 64), then
  the fight stops between two ticks, is saved in the slices and goes on in the next `tower_play`. The client starts at
  1,200 ticks (about 700 CU a tick, measured locally) and halves the budget after a transaction that fails (one over
  the compute limit changes nothing). Not the remaining compute: devnet has the `sol_remaining_compute_units`
  syscall switched off (feature `5TuppMutoyzhUSfuYdhgzD47F92GL1g89KpCZQKqedxP`, 2026-12-04), and a build that calls it
  cannot be deployed there; the local validator script runs with `--deactivate-feature` for it. The last one pays the climb: ore
  (2 per floor F1-19) and eggs into the Profile's town, Moonstone (weekly F20, first clears F10 / F20), first clears,
  the season board, unused supplies back, worn Seals 1 use, and the equipment drops. Practice climbs run in the browser only.
- **store (stage 4, src/store.rs; in the Tower account; owner or session key, on the TEE):** `store_act(ops)`
  (claim, discard, take mail, keep / drop a Hero Book run, equip, unequip, glow, merge, dissolve, craft; up to 16,
  all-or-nothing; stardust and town resources from the Profile); `crack_request(id)` pays a Crack step, `crack_apply`
  (VRF callback) rolls it, `retry_crack` after VRF_TIMEOUT_SLOTS. New Kits cannot be crafted or listed.
- **equipment (src/gear.rs; Tower rules 3; owner or session key, on the TEE):** `init_gear` (on Solana, any time) makes
  the wallet's public `Gear` account (["gear", owner], kind 13, 1,008 B, 68 of them free for the lantern). `gear_act(ops)` (wear, take off, repair, take
  apart, pick a rerolled special, convert Kits; 4 bytes an op, up to 30, all-or-nothing). `gear_request(kind, id, arg)`
  pays an upgrade, a reroll or a slot pick, `gear_apply` (VRF callback) rolls it, `retry_gear` after
  VRF_TIMEOUT_SLOTS. `tower_lock` and `tower_play` take the account last: the lock takes one climb from every worn
  piece, the payout rolls the drops. Tower v3 seasons only. Rules: `docs/design/TOWER_GEAR.md`.
- **market (stage 4, src/market.rs):** `init_market(shard)` (any payer, 4 shards ["market", shard], public, kind 10),
  `market_list(kind, id, price)` (1 Moonstone, 2 Seal, 3 Kit; the item leaves the store; 10 a player),
  `market_cancel(slot, nonce)`, `market_buy(slot, nonce, max)` (the buyer's stardust; the seller's Profile gets the
  price less the 10% fee, burned; **the wallet signs a buy, never the session key**: a copied session key could buy
  its holder's own overpriced listing). Prices are whole stardust, 1-100,000. Nothing is listed while a counted climb
  is locked (`FightInProgress`). Log out sends `revoke_session`, `revoke_profile_session` and `revoke_tower_session`
  in one wallet approval.
- **season end:** `close_season`, `issue_proof`, `finalize_player` (scrub Player + RunSecret, commit back to Solana),
  `publish_root`, `clear_pool`, then players `claim_reward` with their Merkle proof; `close_player(season)` (Solana,
  anyone: a FINAL Player + its RunSecret are closed, everything they hold goes to the owner in their seeds; the
  client sends it for the wallet's ended seasons in its next season's setup approval). `init_player` refuses an
  ended season, so a closed season account cannot be made again.
- `local_vrf`, `local_apply`, `local_farm_apply`, `local_tower_seed`, `local_crack_apply`, `local_gear_apply`, `local_gear_grant`, `local_kit` exist only with `--features local` (local
  validator: the admin answers VRF requests, `scripts/local-vrf.mjs`); `bench_*` only with
  `--features bench`. Neither is ever deployed.

Session keys: the owner approves a browser key for at most 7 days; it can only call the play instructions, can be
revoked, and is a member of the account's privacy permission together with the owner.

## Build and deploy

**Devnet only accepts SBPFv3 since epoch 1224 (2026-12):** SIMD-0500 ("Disable deployment of SBPF v0, v1 and v2
programs") is active. Programs deployed before keep running (`7yVgjz…` is SBPFv0), but a new deploy **or an upgrade**
must be SBPFv3. `anchor build` (Anchor 1.0.2) pins platform-tools v1.52, which cannot build v3, and its deploy fails
with `invalid account data for instruction`. Build with the Agave 4.x `cargo-build-sbf` (platform-tools v1.57)
instead; with `--no-idl` it is the same build.

Linux / WSL with the Agave 4.x CLI, Rust, node and a C compiler (`build-essential`):

```bash
# any program id: copies onchain/ to ~/mochi-build, points the copy at the id (declare_id!, Anchor.toml and the two
# VRF identities derived from it: scripts/retarget.mjs), runs the program tests, builds SBPFv3, optionally deploys
onchain/scripts/build-devnet.sh <program-keypair.json> [deploy <payer-keypair.json>]
```

The program's `vrf_constants` test fails if `VRF_IDENTITY` / `VRF_SCOPED_IDENTITY` do not belong to `declare_id!`
(they are constants derived from the program id): `retarget.mjs` derives both, so never hand-copy them.

| Deployment | Program id | Format | Upgrade authority |
|---|---|---|---|
| devnet (JJ) | `7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r` | SBPFv0, 773,544 B, run rules of 2026-11-25 | JJ's admin key |
| devnet test (2026-12-03, last upgraded 2026-12-24, slot 536496717) | `CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS` | SBPFv3, 1,437,704 B (sha256 `121b56d2…`, equal to the build), `main` 3849d1a (#180: Tower equipment, daily Casual egg; layout 9, sim v23, Tower 3), season 10 | `DcU6JyYw…` (owner's WSL `~/.config/solana/mochi-dev-admin.json`) |
| the same program before (2026-12-23, slot 536151836; then #177's fix, slot 536174423, 1,377,768 B, sha256 `320f7973…`) | `CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS` | SBPFv3, 1,377,656 B (sha256 `24072110…`, the same on Solana and the TEE's program account), `main` 415ab47 (#174: no seats, layout 9; sim v23, Tower 2), season 9; docs/UNLIMITED-PLAYERS.md | `DcU6JyYw…` (owner's WSL `~/.config/solana/mochi-dev-admin.json`) |
| the same program before (2026-12-21 to 2026-12-23, slot 535360592) | `CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS` | SBPFv3, 1,346,416 B (sha256 `04178aab…`, the same on Solana and the TEE's program account), branch fix/guided-run-heap-and-devnet-validation (cross-shard matchmaking, layout 8, the heap fix, the fixed-bot training fight; sim v23, Tower 2) + fix/town-old-monument (a town's season turn reads an old season's Monument by its head; ProgramData extended by 10,240 B to 1,355,856), season 8 (4 shards); docs/DEVNET-LAYOUT8.md | `DcU6JyYw…` (owner's WSL `~/.config/solana/mochi-dev-admin.json`) |

`build-devnet.sh` needs node inside WSL for `retarget.mjs`; without it, retarget the copy with `sed` (id + both VRF
identities) as the script does, or install node in WSL. (2026-12-09: the copy was retargeted with the Windows node
over the WSL share, `node onchain/scripts/retarget.mjs '\\wsl.localhost\Ubuntu\home\<user>\mochi-build\onchain' <id>`
from PowerShell, then tested and built in WSL.)

### Which code runs, and how to check it

**One program id, on Solana and in the TEE.** The TEE (MagicBlock's ephemeral rollup) has no program id of its own:
it runs a copy of the program deployed on Solana, under the same id. The game's `chain.json` names that one id for
both the Solana RPC and the TEE. Nothing is deployed to MagicBlock separately.

Checked 2026-12-09 for `CVDW5q…` (code = the program data after the 45-byte ProgramData header, trailing zero
padding dropped):

| Where | Program account | Code sha256 | Upgrade authority |
|---|---|---|---|
| Solana devnet | upgradeable loader, executable | `8ea16fbe…` | `DcU6JyYw…` |
| MagicBlock TEE (`devnet-tee.magicblock.app`) | its copy (Loader v4), executable | `8ea16fbe…` | `DcU6JyYw…` |
| the local build (`~/mochi-build/.../deploy-v3/mochi_game.so`, 1,341,312 B) | | `8ea16fbe…` (whole file `6966df3f…`) | |

To check it yourself:

```bash
# the program, its ProgramData and the upgrade authority (only that key can change the code)
solana program show CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS -u devnet
# the deployed code, to hash and compare with a build of the repo at the same commit
solana program dump CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS deployed.so -u devnet && sha256sum deployed.so
# the TEE: getAccountInfo of the program id and of its ProgramData address on https://devnet-tee.magicblock.app
# returns the same program data (compare its hash the same way)
```

What is **not** verified yet:

- **Reproducible build.** The build is a normal local WSL build: someone else building the repo with another
  toolchain can get different bytes, so they cannot prove from the source alone that the deployed code matches it.
  Before mainnet: a verifiable build (`solana-verify build`, Docker with a pinned toolchain) and
  `solana-verify verify-from-repo`, which also shows a "verified" mark on explorers. This changes the build process,
  not the program.
- **Upgradeable.** While `DcU6JyYw…` holds the upgrade authority, players trust whoever holds that key. For mainnet: a
  multisig as upgrade authority, or upgrades frozen once the program is stable.
- **The TEE's hardware.** Same code is not the whole story: players also trust MagicBlock's TEE to run it as written
  and to keep the private accounts private. Its hardware attestation is how that is meant to be shown; how MagicBlock
  exposes it is not checked here yet (their docs) before any claim to players.

## Scripts

```bash
cd onchain/scripts && npm install
node chain-setup-devnet.mjs ../../src/client/public/chain.json   # new devnet season (7 days) for the client
node chain-setup.mjs <out.json>                                  # same on a local validator
node devnet-e2e.mjs                                              # end to end on devnet + TEE (town included)
cd ../.. && npx tsx onchain/scripts/devnet-e2e.mts [--take-over]  # same for the test program (43/43 on 2026-12-11; 42/42 on 2026-12-08, before
                                                                 #   the season lifecycle; needs the Config and the Game Admin
                                                                 #   key; --take-over ENDS the running season)
WALLET=<keypair.json> npx tsx onchain/scripts/devnet-cost-report.mts  # wait, CU and fee per player action
                                                                 #   → onchain/docs/devnet-cost.json
npx tsx season-monument.mts                                      # a queued season's missing monument / Tower board (+ TEE)
ADMIN_KEY=<payer> npx tsx onchain/scripts/devnet-market.mts     # the Moon Market's 4 shards (made once for every season, + TEE)
DEVNET_KEYS=<new file> npx tsx onchain/scripts/devnet-zero-key.mts [--yes]  # can a 0-SOL game key play? (Arena, Town,
                                                                 #   Tower, Store, Market, Duel, Crack; never-funded and drained
                                                                 #   key). Plan only without --yes; owners funded by hand at
                                                                 #   faucet.solana.com. Not run yet: until it passes, chain.json
                                                                 #   keeps sessionTopUp (0.01 SOL)
npx tsx onchain/scripts/season-e2e.mts prepare                   # season lifecycle + authority, adversarial: prints the
npx tsx onchain/scripts/season-e2e.mts run                       #   validator command, then 97 checks (97/97 on 2026-12-09)
```

A season takes any number of players: no seats, no shards (`docs/UNLIMITED-PLAYERS.md`). The setup makes 2 run indexes;
each wallet pays for its own accounts.

Every script that makes a season goes through `scripts/season-lifecycle.mjs` (the Config, then create → set up →
schedule → end the running season → activate). One season runs at a time: on a local validator each of
`session-test.mjs`, `engine/bench/local-e2e.mts`, `engine/bench/cost-e2e.mts` and `engine/bench/season-client-e2e.mts`
ENDS the running local season for its own (run `chain-setup.mjs` again to play). Local results on 2026-12-11 (one
validator, branch feat/onchain-catchup): `social-e2e.mts` 16/16, `game-e2e.mts` 94/94, `client-e2e.mts` 10/10, `local-e2e.mts` 51/51,
`cost-e2e.mts` 32/32, `session-test.mjs` 16/16, `season-client-e2e.mts` 34/34, `season-e2e.mts` 97/97; compute per
instruction from the validator's ledger: `npx tsx onchain/engine/bench/cu-report.mts`. Earlier, on 2026-12-09: `session-test.mjs` 16/16, `local-e2e.mts` 51/51, `game-e2e.mts` 80/80 (79 when the run's roll gives no
store Seal offer to claim; with `chain-setup.mjs` + `local-vrf.mjs`), `client-e2e.mts` 10/10, `cost-e2e.mts` 32/32,
`season-client-e2e.mts` 34/34, `season-e2e.mts` 97/97.
2026-12-23 (layout 9, branch feat/unlimited-players): `crowd-e2e.mts` 21/21 (60 wallets), `game-e2e.mts` 106/106,
`social-e2e.mts` 16/16, `client-e2e.mts` 10/10, `local-e2e.mts` 51/51, `cost-e2e.mts` 35/35, `session-test.mjs` 16/16,
`season-client-e2e.mts` 35/35, `season-e2e.mts` 98/98, `guided-heap-e2e.mts` 9/9, `slow-approval-e2e.mts` 3/3.

**The game's season is the Config's.** The browser reads `Config.current_season` at every connect (and every minute,
on a refusal that names the season, and when the tab comes back); `chain.json` / `chain-local.json` only say where the
game is (RPC, TEE, program, shard), and a `season` left in one is ignored. No Config, no season, or a season it cannot
read: the game does not start (no fallback). A page keeps the season it connected to (an action in flight never
changes accounts under it) and shows a banner when the season is paused, over, or replaced; reconnecting moves to the
new season and archives a run of an earlier season that ended but was never archived (the 3 seasons before, found
from the chain; with the browser's key, or the wallet's own signature when that key ran out). `local-vrf.mjs`
follows the Config too.

```bash
node onchain/scripts/session-test.mjs [program] [rpc]           # session key rules (local validator)
npx tsx onchain/engine/bench/local-e2e.mts [rpc]                 # randomness: request + apply, TS replay, S1-S8
npx tsx onchain/engine/bench/slow-approval-e2e.mts              # a wallet approval slower than a blockhash lasts: asked again (local validator, ~2 min)
npx tsx onchain/engine/bench/cost-e2e.mts [rpc]                  # player cost, season end, claim, close_player
npx tsx onchain/engine/bench/season-client-e2e.mts               # the browser client across pause / resume / a new
                                                                 #   season / no Config / RPC down / season over
```

### Play everything on a local validator (no TEE, no VRF oracle)

WSL with the Agave 4.x CLI (as for the devnet build); ports 18xxx:

```bash
# 1. build with the local feature (the admin answers randomness) for any program id, e.g. the test id
cargo-build-sbf --manifest-path programs/mochi-game/Cargo.toml --arch v3 --features local --sbf-out-dir target/local
# 2. a local validator with the program loaded at that id, and MagicBlock's VRF program cloned from devnet (a local
#    build never calls it, but Anchor 1.0 checks that the `vrf_program` account is an executable program), and any
#    executable at MagicBlock's program id Magic11111111111111111111111111111111111111 (the season-end instructions
#    name it; a local build's commit is a no-op), e.g. the same .so again: --bpf-program Magic111…111 target/local/mochi_game.so
#    The program is loaded UPGRADEABLE with a local upgrade authority: only that key may make the Config (init_config
#    checks the program's upgrade authority). Its pubkey (made once): node onchain/scripts/chain-setup.mjs --authority
solana-test-validator --rpc-port 18899 --faucet-port 18905 --dynamic-port-range 18910-18990 --reset \
  --upgradeable-program <program id> target/local/mochi_game.so <local upgrade authority pubkey> \
  --clone-upgradeable-program Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz --url https://api.devnet.solana.com   --ledger ~/mochi-ledger --limit-ledger-size 20000000
#    keep the ledger on disk: in WSL /tmp is in memory (3.9 GB) and the ledger filled it in ~20 min, which stopped the
#    validator ("Failed to fetch" in the game). Without --reset (and with the same --ledger) it resumes the old state.
# 3. the Config (first run), then the next season (7 days) with its ranking, run indexes, monument and Tower board, through
#    the season lifecycle (create → set up → schedule → end the running one → activate); writes
#    src/web/public/chain-local.json (the network only: the game reads the season from the Config). Keys:
#    onchain/.local-{upgrade,admin,operator,season}.json (git-ignored).
#    A re-run ends the running season and starts the next (ids 1, 2, 3, …).
node onchain/scripts/chain-setup.mjs <program id> http://127.0.0.1:18899
# 4. keep this running: it answers run, town and Tower randomness
node onchain/scripts/local-vrf.mjs
# 5. the game: npm run dev, then /play?chain=1&net=local&wallet=burner
```

The Tower on chain: play 3 Arena runs with 3 different owned heroes (each `finish_run` fills the hero's Save in the
Hero Book), then the Tower screen: practice climbs run in the browser, a counted climb runs on chain (lock → seed →
`tower_play` transactions until it is paid; the ore and eggs show in the town). The local validator has no TEE, so
privacy (permissions) is not tested there.

A new season gives everyone a fresh account; browsers clear their old chain keys automatically when the season in
`chain.json` changes. The opponents of a fight are up to 4 wallets the program rolled
(`Player.cand`); the request names their `Builds`, and `post_defense` writes the results `finish_run` did not take.

Moon Sprint (`begin_sprint`): a Casual run with the Sprint rules (`src/sim/rules.ts`; the run state keeps them in
byte 39), meeting Sprint bots and ghosts only. Casual and Sprint runs play under the day's Daily Event (byte 40, fixed
at begin). The Moon Gift (`daily_claim`): one claim per game day on the 7-step track of `src/shared/daily.ts`.
Moon Duel (`duel_roll`, then `duel`, duel.rs): one of my ghosts against another player's ghost of that day (else a bot), seeded from the
private season secret; a lost defense result can be fought again once. "While you were away": a run's fights against
other players' ghosts go into their owners' `Builds` (`def`) at `finish_run` / `post_defense`. The town feed: a ring of 16
rows in the season's Monument (lucky finds from `farm_apply`, moonlit heroes from `pick_hero`).
The guided first run (`begin_guided(seed)`): a Casual Classic run with no Daily Event whose hero offer and day-1 shop
come from the seed the tutorial picked (kept in the RunSecret until the VRF callback; later rolls keep their own VRF
outputs); its first fight is the training fight (a day-1 bot cut to one skill, the first of 8 tries the player wins).
Once per wallet: farm flag 128, then `GuidedUsed`.

Arena modes: `begin_casual` (free, unlimited, heroes from the owned ones and today's rotation, half stardust and a
quarter after 3 a day, never on the leaderboard) and `begin_run` (Ranked: the day's free run or a ticket). An
unpicked Casual offer can be dropped (`drop_pick`) to draw Ranked instead; a paid Ranked offer cannot. A run's last
fight leaves it ENDED and `finish_run` archives it (rewards, Hero Book, line rank, Seal offer): the VRF callback that
resolves the fight cannot take the Tower account.

End-to-end tests on the local stack (the browser's own chain client, run in Node; responder running, except for
`client-e2e`, which starts its own):

```bash
npx tsx onchain/engine/bench/client-e2e.mts   # one run: pick, shop, rolls, fights replayed in TS, finish
npx tsx onchain/engine/bench/social-e2e.mts   # Moon Duel, "While you were away", rematch, town feed (16 checks, two
                                              # wallets; needs a fresh season: chain-setup.mjs first)
npx tsx onchain/engine/bench/game-e2e.mts     # the whole loop + edge cases (94 checks; Sprint, event, gift, Undo): Casual / Ranked / no ticket,
                                              # rewards, Hero Book, store ops, crafting, Crack, Tower taster /
                                              # practice / counted climb with a worn Seal, Overtime, the market sold
                                              # between two wallets (fee burned), repeated and stale calls refused
npx tsx onchain/engine/bench/hatch-e2e.mts    # the Hatchery: 1 machine at first, an egg refused for a machine not
                                              # built, machine 2 built (local_grant), an egg in it stays (10 checks)
npx tsx onchain/engine/bench/guided-heap-e2e.mts [rpc] [n] # guided runs that buy nothing: the training fight (one
                                              # fixed bot) and the run in callbacks under CALLBACK_CU
                                              # (300000 = the VRF oracle's limit); responder NOT running
npx tsx onchain/engine/bench/crowd-e2e.mts [rpc] [n]  # matchmaking with 60 wallets playing at once (~2 min; responder NOT
                                              # running: it answers itself): bots only when nobody reached the day,
                                              # WrongOpponent / DefensePending refusals, results, a duel, callback CU
npx tsx onchain/engine/bench/cost-e2e.mts <rpc> # player cost (its own seasons and responder; ~32 checks): setup priced
                                              # exactly, not enough SOL refused before any tx, interrupted setup, Tower
                                              # storage on first climb, season end, claim, close_player, next season
```

`game-e2e` gives its test wallet resources with `local_grant` (feature `local` only, signed by the season admin in
`onchain/.local-season.json`) for what takes days of play: crafting a Kit T2, a C Seal for Crack, stardust for the
buyer wallet.
