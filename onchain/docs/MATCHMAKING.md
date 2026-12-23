# Cross-shard matchmaking (layout 8)

> Replaced by [UNLIMITED-PLAYERS.md](UNLIMITED-PLAYERS.md) (layout 9, season 9). This describes season 8. Its test scripts
> (`xshard-e2e.mts`, `devnet-xshard.mts`) are in the git history.

Branch `feat/cross-shard-matchmaking`, from `main` 0c7d15d. Program `mochi-game`, client `src/web/features/chain/`.
Not deployed. Tested on the host (program unit tests) and on a local validator (no TEE, no VRF oracle: the season admin
answers randomness with `local_vrf` / `local_apply`, which run the same code as the VRF callbacks).

## 1. What changed

Before: a season's players sat in pool shards of 6 (`["pool", season, shard]`); a player's fights always read its own
shard, so a shard was a closed matchmaking group of at most 6 wallets. A wallet joined any shard with a free seat (the
client chose), so one person with 6 wallets could fill a shard and meet only their own ghosts. A player's own ghost was
skipped by seat number only.

After:

| | before (layout 7) | after (layout 8) |
|---|---|---|
| who a fight can meet | ghosts in the player's own shard (≤ 5 other wallets) | ghosts in any seated shard of the season |
| which pool a fight reads | the player's own | `Player.opp_shard`, rolled by the program from the VRF output |
| pools loaded per fight | 1 | 1 (unchanged) |
| own ghost | skipped by seat | skipped by owner key (`pool.owners[seat] == player.owner`), in every shard |
| joining | any shard with a free seat, client's choice | only the shard `Ranking.fill` names; its last seat moves the cursor |
| making shards | any shard id, any order | in order: `init_pool` needs `shard == GameSeason.pools` (also while Active), at most 10,922 |
| shard discovery | the client probed shards 0..N-1 (N = 16, max 64) | 2 reads: `GameSeason.pools`, `Ranking.fill` / `seated` |
| defense results ("While you were away") | written into the own pool at `finish_run` | own-shard ones at `finish_run`; other shards' through `finish_run`'s remaining accounts or `post_defense`; a new run waits for them |

## 2. How a fight's shard is chosen

- `Player.opp_shard` is the shard the next fight reads. It is set by the program only:
  - at the run's start (`fulfill`, the run-start VRF callback): `roll_shard(H(secret ‖ "shard"), known_shards, own)`;
  - after each fight (the fight's VRF callback, `do_apply`): `roll_shard(H(secret ‖ r16 ‖ req ‖ "shard"), known_shards, own)`.
  `secret` is the run's private secret (VRF output + season secret, in the TEE), `r16` the fight's VRF output,
  `req` its request id. `roll_shard(h, n, own)` is `u64(h[0..8]) mod n`, or the own shard when `n < 2`.
- `known_shards` is the number of shards with players (`Ranking.seated`), copied into the Player at `join_pool` and
  raised at every fight callback (the callback has the Ranking; the run-start callback does not).
- Only fights roll it: a shop reroll, a relic reroll or any other random action keeps it, so a player cannot fish for
  a shard by spending rerolls.
- `request_action` binds the request to the pool of `opp_shard` (`bind_shard`: a Pool account of this program, by
  Anchor's owner and discriminator check, whose `season` and `shard` are the player's season and `opp_shard`, else
  `BadAccount` / `WrongShard`; only `init_pool` writes those two fields, from the account's own PDA seeds); the VRF request's account metas then fix that pool for the callback,
  and `do_apply` checks `pool.shard == player.opp_shard` again (`WrongShard`). The browser names the pool because a
  Solana transaction must list its accounts, but it cannot choose it.
- In the chosen pool, `pick_opponent` takes the ghosts of the run's rules (Classic / Sprint) that reach the fight's day,
  leaves out every ghost whose seat owner is the player, and picks one from the run's secret with the `seen` filter
  (a run meets every candidate once before any repeat; the filter bit now hashes shard, seat and run number). No
  candidate: a bot (`BOT_BUILDS` / `SPRINT_BOT_BUILDS`), as before.
- The fight records the ghost's shard (`vs_shard[f]`, `last_opp_shard`) so the result can reach the ghost's owner.

## 3. Defense results across shards

`archive` (at `finish_run`) marks every non-draw fight against a ghost in `vs_post` (one bit per fight) and writes
those in the own shard. The others need their pool, writable:

- `finish_run` takes them as remaining accounts (Pool accounts of this program, detected by discriminator and owner;
  the first non-pool account is the optional Tower, as before). The client passes up to 4.
- `post_defense` (owner or session key, Player IDLE) writes the rest; each pool given must reduce `vs_post`
  (`WrongShard` otherwise). The client sends it after `finish_run`, and before a new run if a finish was cut short.
- `begin_run` / `begin_casual` / `begin_sprint` / `begin_guided` refuse while `vs_post != 0` (`DefensePending`), so a
  player cannot drop results that make them look worse; `finalize_player` (season end) clears it.
- A defense entry names the attacker as `opp_ref = shard × 6 + seat` (u16, was `opp_seat` u8 + a pad byte).
- A rematch (`duel.rs`) fights the attacker's ghost in the defender's own pool, so it works only when the attacker is
  in the same shard (`WrongShard` otherwise; the client hides the button). A cross-shard rematch would need a second
  pool in the duel transaction: left out.

## 4. Accounts (layout 8)

Layout 7 → 8: a season made before this program refuses its accounts (`BadLayout`); a new season is needed.

| account | change | size |
|---|---|---|
| Player | appended: `opp_shard` u16 @6706, `known_shards` u16 @6708, `vs_shard` [u16; 24] @6710, `last_opp_shard` u16 @6758, `vs_post` u32 @6760; existing offsets unchanged | 6,712 → 6,768 (+56 B; 8 + 6,768 = 6,776 on chain) |
| Ranking | `fill` u16 @+12, `seated` u16 @+14 (was `_r: [u8; 4]`) | unchanged |
| GameSeason | `pools` u16 @172 (first 2 bytes of `reserved`, now 126) | unchanged |
| Pool | `DefEntry.opp_seat` u8 + pad → `opp_ref` u16 | unchanged (10,232 B) |

## 5. Security review

| topic | how it is handled |
|---|---|
| PDA / account validation | the pool is checked at the request (`bind_shard`: owner, discriminator, season, shard), by `check_pool` (magic, layout, sim, season) and by `pool.shard == opp_shard` at the callback; remaining-account pools in `finish_run` / `post_defense` must be owned by the program, carry the Pool discriminator, be writable and pass `check_pool`; an entry is written only into the pool whose `shard` matches its `vs_shard` |
| player-to-shard ownership | the seat is taken by the program (`join_pool`, cursor shard only); `Player.shard` / `seat` are set there and nowhere else |
| VRF callback | unchanged: the callback signer must be the VRF program's scoped identity; the accounts are the ones fixed in the request's metas |
| replay / stale callbacks | unchanged: the pending request id is consumed first (`StaleCallback` for a second answer); the shard roll uses `req`, so each answer gives a fresh roll |
| season isolation | `check_pool` refuses another season's pool; the shard roll ranges over this season's `Ranking.seated` |
| own ghost | by owner key in any shard (also a seat in another shard), and the duel rematch checks the owner too |
| client trust | the browser cannot choose the shard (program roll), cannot pick an empty shard (rolled over seated shards only), cannot join a shard of its own choosing (cursor), cannot skip defense results (`DefensePending`) |
| TEE trust | as before: the run secret, the season secret and the `seen` filter's meaning stay in the TEE; `opp_shard` is readable by the player (it names the shard, not the ghost) |
| transaction size | a fight request is unchanged (same account count); `finish_run` grows by 32 B per other-shard pool (the client caps it at 4); `post_defense` takes up to 12 pools (header + 2 + 12 accounts) |
| compute | `pick_opponent` scans 30 slots as before plus an owner compare per seat; measured below |
| rent | Player +56 B per wallet per season (back at season end); Ranking / GameSeason / Pool unchanged |

### Limits (not solved)

- **Sybil flooding.** A person with many wallets still fills many seats; with the cursor they fill seats in order next
  to other players and their ghosts are met by everyone, but they also meet (and add) more ghosts of their own wallets
  in other shards: the program can only exclude the exact wallet, not wallets of the same person. Without identity or
  an economic gate, the only cost is the setup per wallet (about 0.077 SOL on mainnet, estimated, mostly rent that
  comes back at season end). This is a limitation, not a fix.
- **A rolled shard may have no eligible ghost** for that fight (another rules set, no ghost that reached the day, or
  only the player's own): the fight gets a bot, as before. Loading one pool per fight is kept on purpose (account and
  compute limits); a retry in another shard would need a second pool in the callback.
- **`known_shards` lags**: a shard seated after the player's last fight callback is first rolled at the next one.
- **Cross-shard rematch** is not supported (see §3), and the Moon Duel (`duel.rs`) still picks its opponent in the
  player's own shard.
- Equal chances per shard, not per ghost: a shard with fewer eligible ghosts gives each of them more fights.

## 6. Ranked fairness

One `Ranking` per season, as before: every shard's runs go to the same board. With cross-shard fights a player's
opponents come from the whole season instead of their 5 shard-mates, so no shard is easier by its make-up; Classic and
Sprint ghosts never meet (`pick_opponent` compares the rules), and nothing from outside a run enters a fight (CLAUDE.md
Arena equality).

## 7. Cost, before and after

Measured on a local validator (Agave 4.5 `--arch v3`, `--features local`), 2026-12-18: `local-e2e.mts` on the
`main` program (0c7d15d) and on this branch, same suite, different random runs; `xshard-e2e.mts` on this branch only
(13 wallets, 3 shards, 273 fights). Compute units are means (max); a fight callback's cost is mostly the fight
simulation, so its mean moves with how long the random fights last, not with this change.

| | before (main) | after (branch) | note |
|---|---|---|---|
| accounts in a fight request | 12 (7 + 5 VRF) | 12 | same list; the pool is the rolled shard's |
| accounts the fight callback gets | 5 (player, run secret, pool, ranking, profile) | 5 | one Pool (10,232 B) loaded in the TEE per fight, as before |
| fight request, CU | 5,932 (6,102) | 5,933 (6,103) | measured, `local-e2e` |
| fight callback, CU | 83,284 (164,330) | 78,483 (148,881) | measured; multi-shard run: 77,567 (188,382) over 273 fights |
| run-start callback, CU | 32,105 (32,862) | 32,197 (32,559) | measured: one more hash |
| `finish_run`, CU | 14,679 (16,426) | 15,515 (18,112) | measured, own pool only |
| `finish_run` + other pools, CU | — | +1 pool 15,974 (17,998), +2 pools 15,369 (17,026) | measured, `xshard-e2e` |
| `post_defense`, CU | — | 3,693 (2 pools) | measured |
| `join_pool`, CU | not measured | 2,269 (2,292) | measured |
| fight request tx size | 584 B | 584 B | same accounts (sizes include a compute-budget instruction) |
| fight callback tx size | 452 B | 452 B | `local_apply` (local stand-in) |
| `finish_run` tx size | 449 B | 449 B + 33 B per other-shard pool | room for about 23 pools under 1,232 B; the client sends at most 4 |
| `join_pool` tx size | about 284 B (estimate: 3 accounts) | 317 B | + the Ranking |
| Player rent per wallet and season | 6,720 B | 6,776 B | +56 B; the repo's cost model: devnet setup 0.0461 → 0.0463 SOL, mainnet 0.0767 → 0.0770 SOL (estimate); comes back at season end; `cost-e2e` confirmed the priced rent equals the cluster's for the real account |
| GameSeason / Ranking / Pool | 300 / 2,616 / 10,232 B | same | no extra rent for the admin |
| shard discovery (client) | 1 `getMultipleAccounts` of up to 16 pools (up to 163,712 B) | 2 reads in parallel: GameSeason (300 B) + Ranking (2,616 B) | measured sizes |
| RPC per fight | Player read after the callback | same read (it carries `opp_shard`) | no extra call |
| RPC at run end | `finish_run` | `finish_run`; + 1 Player read; + `post_defense` only if more than 4 other shards (or a cut-short finish) | |
| defense view | 1 pool read | + 1 `getMultipleAccounts` when attackers come from other shards | |
| VRF | 1 request + 1 callback per random action | same | the shard roll reuses the fight's VRF output |

### Tests (2026-12-18, this branch, local validator)

`cargo test -p mochi-game` 38/38 (8 new); TS→Rust parity (`npm run ts-to-rust`) all exact; `npm test`, `npm run
typecheck`, `npm run build` pass; `xshard-e2e` 30/30, `local-e2e` 51/51 (main: 51/51), `session-test` 16/16,
`season-e2e` 98/98 (main: 96/97, the same check failed there: it expected a running season to refuse a new shard,
which `main` already allows; updated to "in order"), `client-e2e` 10/10, `social-e2e` 16/16, `game-e2e` 106/106 (a
first try was 102/103: see below). `cost-e2e` 28/29 and `season-client-e2e` 17/18: both stop where the client calls
`location.reload()` for a new season (main 0e93f04), which the Node stub lacks; not this change.

Found while testing, on `main` too: the guided run's training fight simulates up to 8 tries plus the fight, each
allocating a 7,448 B fight state from the program's 32 KiB bump heap, so a training fight whose first 4 tries lose
panicked (`combat.rs` `assert!(!p.is_null())`) on every retry, and that run was stuck. Seen once in `game-e2e`
(request 30, `ProgramFailedToComplete`). **Fixed** on branch `fix/guided-run-heap-and-devnet-validation`: §8.

## 8. The program's heap (branch fix/guided-run-heap-and-devnet-validation)

Cause: the default allocator Anchor installs (`solana_program_entrypoint::BumpAllocator`) never frees ("I'm a bump
allocator, I don't free"). A fight keeps its whole state in one zeroed heap block (`combat::simulate_event`,
7,448 B) that is dropped when the fight ends, but its space never came back: 4 fights in one instruction were the
most the 32 KiB heap held, and the training fight runs up to 9.

Fix (`programs/mochi-game/src/heap.rs`, feature `custom-heap`, on by default): the same bump allocator (same region,
same downward bump and alignment), except that freeing the most recent block moves the pointer back over it. A
fight's state is always the most recent block when it is dropped (the engine allocates nothing during a fight), so
fights in a row reuse one state. Any other free is ignored, as before, so nothing alive is ever handed out twice.
No fight code, try count, RNG or rule changes: results are the same bit for bit (checked against the system
allocator). The program binary shrank by 63,304 B (1,425,280 → 1,361,976 B, same features).

| | before | after |
|---|---|---|
| heap per fight in one instruction | +7,448 B each, never freed | 7,448 B once (reused) |
| fights that fit in one instruction | 4 | any number |
| training fight, all 8 tries lost (9 fights), SBF on a local validator | panics at the 5th (`!p.is_null()`), run stuck (2/2 wallets) | lands, heap peak 8,288 B (one state + 840 B for Anchor), 4/4 wallets |
| same, host model (`tests/heap.rs`, real allocation trace) | the never-free replay fails at the 5th fight (it needed 67,032 B) | peak 7,448 B, nothing left after |
| CU of that callback | — (failed) | 399,115 – 412,122 (9 fight simulations) |

Tests: `cargo test -p mochi-game --test heap` (9 fights in a row; 250 training fights with all 8 tries lost and 246
with 4 to 7 lost then a win, each compared with the system allocator's result and replayed on the never-free
allocator; 64 fights in a row) and `onchain/engine/bench/guided-heap-e2e.mts` (local validator, SBF: guided runs that
buy nothing, so every try is lost). Checked on devnet 2026-12-18 (DEVNET-LAYOUT8.md): it does
NOT fit there. MagicBlock's VRF oracle gives a callback transaction 300,000 CU (400,000 for a high-priority request),
and the 9-fight training callback needs about 400,000 in the program alone; the heap is no longer the limit, the CU
budget is. Fixed the same day (owner's choice): the training fight is now one fixed bot (`TRAINING_BOT`, the day-1
knight cut to one skill), one simulation, about 57,000 CU; it lands on devnet (DEVNET-LAYOUT8.md §4.2–4.3). The
search above is kept in `tests/heap.rs` as a many-fights workload for the allocator.
