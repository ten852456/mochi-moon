# Mochi Moon on chain

The arena's rules as a Solana program, run inside a MagicBlock private ephemeral rollup (TEE) on devnet.
**Devnet prototype:** not audited; mainnet needs an audit, legal review, a multisig upgrade authority and
MagicBlock's production terms first.

> **Parity (2026-12-03):** fights and whole runs are bit-exact (20,000 / 20,000 fights, 20,000 / 20,000 runs,
> 1.9 M actions). `run.rs` now has the v0.0.1 run rules: random day-1 shop, first reroll of a day free, relic days
> 2 / 4 / 6 with `RELIC_LUCK` on and the line weight off (both generated from `relics.ts`), lone wolf from the second
> relic day, days 1–2 losses cost 1 HP, streak bonus cap +2. CI requires both. The deployed devnet program
> (`7yVgjz…`) still runs the old rules: rebuild, deploy and start a new season for this to take effect.
> On Windows without Visual Studio, `npm run ts-to-rust` uses the GNU toolchain
> (`rustup toolchain install stable-x86_64-pc-windows-gnu`).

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
  src/data.rs          GENERATED from src/sim by codegen.mts (do not edit)
  tests/               parity tests vs the TS sim (diff, run_diff, ghost_roundtrip, …)
engine/codegen.mts     src/sim → data.rs
engine/diff/           TS-side parity case generators (gen.mts fights, run-gen.mts runs, search.mts worst cases)
programs/mochi-game/   the Anchor program
scripts/               season setup + end-to-end tests (Node; `npm install` in scripts/ first)
idl/mochi_game.json    program IDL for the scripts
```

## TS → Rust

From the repo root: `npm run ts-to-rust` (see the main README). It regenerates `data.rs` from `src/sim`, generates
parity cases from the TS sim, and runs the Rust engine against them: every tick of every fight and every action of
every run must hash identically.

## The program

Accounts per season: `Season` (times), `Ranking` (top 16 + reward Merkle root), `Pool` shards (6 seats + ghosts),
one `Player` per wallet (run state, journal of every day's build, session key). Player, pool and ranking are
delegated to the TEE and private (permission program); only the season's final results come back to Solana.

Instructions (sim v22, layout 4; randomness: docs/RANDOMNESS.md):

- **delegation + privacy (one instruction each, `kind`: 0 Player, 1 RunSecret, 2 SeasonSecret, 3 Pool shard,
  4 Ranking; args `kind, season, shard`):** `delegate` (to the TEE validator) and `set_permission` (TEE). Player /
  RunSecret: their owner signs; SeasonSecret: the season admin signs (pass the Season account; the other kinds pass
  the program id for "none"). Permissions: Player = owner + session key, all others no members.
- **admin / season:** `init_season` (+ season secret commitment), `init_season_secret`, `delegate` + `set_permission`
  (kind 2), `set_season_secret` (TEE, must match the commitment), `set_season_end`, `init_pool`, `init_ranking`,
  `delegate` + `set_permission` (kinds 3, 4)
- **player setup (owner signs):** `init_player` (creates Player + RunSecret), `delegate` (kinds 0, 1), then on the TEE
  `set_session` + `set_permission` (kinds 0, 1); `revoke_session`
- **play (owner or session key, on the TEE):** `join_pool`, `begin_run` (VRF request), `vrf_callback` (VRF program only),
  `retry_vrf` (after VRF_TIMEOUT_SLOTS), `pick_hero`, `act`, `act_batch` (≤ 32 actions, atomic), `fight`, `finish_run`
- **season end:** `close_season`, `issue_proof`, `finalize_player` (scrub Player + RunSecret, commit back to Solana),
  `publish_root`, `clear_pool`, then players `claim_reward` with their Merkle proof
- `local_vrf` exists only with `--features local` (local validator: the admin answers VRF requests); `bench_*` only with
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
| devnet test (2026-12-03) | `CVDW5q2uzRwXDd5gGjjoSwYU9MAqawot6rdVZVgkBbBS` | SBPFv3, 678,224 B, v0.0.1 run rules | `DcU6JyYw…` (owner's WSL `~/.config/solana/mochi-dev-admin.json`) |

## Scripts

```bash
cd onchain/scripts && npm install
node chain-setup-devnet.mjs ../../src/client/public/chain.json   # new devnet season (7 days) for the client
node chain-setup.mjs <out.json>                                  # same on a local validator
node devnet-e2e.mjs                                              # end to end on devnet + TEE
node session-test.mjs <program id>                               # session key rules (local validator)
```

A new season gives everyone a fresh account; browsers clear their old chain keys automatically when the season in
`chain.json` changes.
