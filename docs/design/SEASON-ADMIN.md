# Season management: design proposal (approved 2026-12-09, phase 1 in progress)

Status: **approved by the owner 2026-12-09 (decisions below); phase 1 being built on branch feat/onchain-names, not pushed, not deployed.** For review by the owner and JJ (`onchain/**`). Follows the review of PR #115.
Commit `fafda7a` (an interim `SEASON_ADMIN` constant on `init_season`) stays as it is until this is approved.

## Owner decisions (2026-12-09)

1. **A + B:** one on-chain `Config` with a current-season pointer and a strict single-Active lifecycle. An ended season stays ended for good.
2. **Between seasons:** seasons run back to back for now. The checks are written so that town actions can later be allowed with no Active season: one helper decides which instructions need a season, so the change is in one place.
3. **TEE Operator:** yes, restricted as proposed. It can't create seasons, change rules, end a season on its own, or move funds. Every permission is listed (§2) and tested (§8).
4. **SeasonRules:** deferred. Phase 1 is the lifecycle plus the dashboard foundation. The dashboard marks every setting as on chain, off chain, hard-coded, or needs an upgrade.
5. **Game Admin wallet:** a new dedicated devnet wallet now, separate from the upgrade authority. Squads later, keeping the TEE Operator for what a multisig can't sign.
6. **Extra Tower guard:** yes, in the existing spare bytes, as defence in depth next to the `Config` check.

## Choices made while designing phase 1

- **New account type for new seasons.** `GameSeason` (its own Anchor discriminator) lives at the same address `["season", id]`. Old seasons stay `Season` (version 1). Every gameplay instruction takes `Account<GameSeason>`, so an old season is refused by its type, before any handler code runs. The end-of-season instructions (`close_season`, `finalize_player`, `clear_pool`) read either type through one loader, so old seasons can still be wound up. No migration transaction is needed.
- **Ending a season also sets its `end_ts` to now** (when earlier). So "over" means `now >= end_ts` for both old and new seasons, and the existing end-of-season code keeps one rule.
- **The Tower guard** uses 4 of `_p3`'s 5 spare bytes (never written by any code, so zero in every existing Tower): the highest new-style season id this Tower has rolled into. A new record needs `id > guard`. Old Towers read 0, which counts as "no new season yet". `TOWER_LAYOUT` and the size stay as they are.
- **Who signs what** (enforced in the program; tested in `onchain/scripts/season-e2e.mts`):

| Instruction | Upgrade authority | Game admin | TEE Operator | Anyone |
|---|---|---|---|---|
| `init_config` (once) | ✅ | | | |
| `propose_admin` / `set_operator` | | ✅ | | |
| `accept_admin` | | the proposed key | | |
| `create_season` / `edit_season` / `schedule_season` / `unschedule_season` / `cancel_season` | | ✅ | | |
| `activate_season` | | ✅ (may start early) | | once `start_ts` is reached |
| `pause_season` | | ✅ | ✅ | |
| `resume_season` | | ✅ | | |
| `set_season_end` | | ✅ | | |
| `end_season` | | ✅ (any time) | | once `end_ts` is reached |
| season setup: `init_season_secret`, `init_pool`, `init_ranking`, `init_monument`, `init_tower_board`, SeasonSecret `delegate` / `set_permission`, `set_season_secret` | | ✅ | ✅ | |

  Setup is only for a Draft or Scheduled season (`set_season_secret` also while Active, because the secret has to reach the TEE). The Operator pays rent for what it creates, and nothing it can call moves a player's value.

## Remaining architectural risks (after the decisions)

1. **The base layer can't see the TEE.** `schedule` / `activate` run on Solana itself, while the SeasonSecret, Pool and Ranking are delegated to the TEE, so the program can't check from Solana that the secret was set. A season activated without its secret makes every `begin_run` fail (safe, but players see a dead season). Mitigation: the dashboard's checklist reads the TEE and won't offer Schedule until all rows are done; `activate` checks the parts Solana can see (Pool / Ranking / Monument / Board addresses exist).
2. **Pause and end reach the TEE late.** Gameplay on the TEE reads cloned copies of `Config` / `GameSeason`. A pause takes effect when the clone refreshes. This must be measured on devnet before we rely on pause for an incident.
3. **Liveness:** without a crank, the next season doesn't start and the town stops (back-to-back seasons). The dashboard and every client offer the crank; an off-chain watcher is later work.
4. **Id collision with old random ids:** a new id (1, 2, 3, …) that happens to equal an old random id fails `create_season`, because the address exists. The chance is about 1 in 4 million per season. If it happens, `create_season` takes the next free id (`Config.season_count` only ever grows).
5. **Transaction size:** `Config` is one more account in `tower_lock` / `farm_request` / `crack_request` (TEE). This must be measured against the 1,232-byte limit.
6. **Upgrade authority = old admin on devnet** (`DcU6JyYw…`). `init_config` must be sent by it once, then it plays no game role.
7. **Local builds:** the local validator must load the program with `--upgradeable-program` so `init_config`'s check works there too. Every local script needs the new setup (phase 2 updates the rest).
8. **The Operator key is hot.** If stolen, it can pause (the admin resumes and rotates it) and spend its own SOL on setup accounts. It can't do more.

## 0. What the code does today (branch feat/onchain-names, `fafda7a`)

| Fact | Where | Why it matters |
|---|---|---|
| `Season` is a small Anchor (borsh) account at `["season", id]`: `admin, id, start_ts, end_ts, secret_commit`. No state field. | `lib.rs` `Season` | "Active" today means only `start_ts <= now < end_ts` (`season_active`). Several seasons can be "active" at once. |
| Season ids are random u32s chosen by the script that creates them. | `devnet-e2e.mts`, `chain-setup.mjs` | Ids can't be ordered. "Only move forward" can't be checked from the id. |
| Nothing names *the* season. Every instruction trusts the `Season` account it is given (a time-window check at most). | all `Context`s with `season: Account<Season>` | This is the root of the farming bug: the client picks the season. |
| Per-season accounts are keyed by id: `Player` / `RunSecret` `["player"/"secret", id, owner]`, Pool, Ranking, SeasonSecret, Monument, TowerBoard, ClaimReceipt. | `lib.rs` seeds | Arena progress is already separate per season. A second season can't touch the first one's Player. |
| **Lasting accounts** that carry over between seasons: `Profile` (town, stardust), `Tower` (Hero Book, store, season record). | `town.rs`, `climb.rs` | The only places where switching seasons can pay twice. |
| Tower season record: `season, day, bank, first_clears, climbs, best, band_best`. `roll_record` resets it whenever `t.season != sid`, and `do_lock` is the only caller. | `climb.rs:201`, `:394` | Switching seasons gives a new banked climb and new first clears (F10 / F20 give 1 bound Moonstone each). |
| A climb in progress finishes without a season check (`do_play` has no `season_active`). | `climb.rs:486` | That's good (a climb never gets stuck when a season ends). Keep it. |
| Town: `farm_act` / `farm_request` require `season_active`. `Farm::season_rollover` runs once per change of season id. It caps resources, turns the pour into a head start, wipes tickets, and may damage a landmark. | `town.rs:212,246`, engine `farm.rs:1059` | The second cross-season state machine. Switching between seasons repeats the rollover (head start, ticket wipe). Today it isn't a clear profit, but it's the same class of bug. |
| `Tower` is 3,664 B and zero-copy at fixed offsets (the browser reads them). Spare bytes: `_p3: [u8; 5]`, `_pad`. `TOWER_LAYOUT = 1`. | `climb.rs:148` | A layout change means a new `TOWER_LAYOUT` and a migration for every Tower. Avoid it. |
| The season secret is set **on the TEE** (`set_season_secret`, signed by the season admin). So are `delegate` and `set_permission` for Pool, Ranking and Monument. | `lib.rs:380`, `devnet-e2e.mts:147` | A multisig can't sign a TEE transaction (Squads runs through CPI on Solana itself). See §2. |
| `claim_reward`: the player sends `reward` plus a Merkle proof against the ranking root (`issue_proof`). The amounts are computed off chain by the admin. | `lib.rs:228,665` | Ranking rewards are already set off chain. The chain only checks the proof. |
| `set_season_end` (admin): moves the end while the season runs, never into the past. | `lib.rs:133` | A season can already be extended or shortened. There's no rule on notice. |
| Devnet: the test program's upgrade authority is `DcU6JyYw…`, which is also the admin of UI season 2208955428. | read 2026-12-09 | Upgrade authority and game admin are one key today. |

## 1. The three approaches

| | A: one active season | B: lifecycle | C: several at once |
|---|---|---|---|
| Stops Tower / first-clear farming | Yes, if "one active" is **enforced on chain** (one pointer in `Config`, checked by the instructions that write lasting accounts) | Not alone: lifecycle states don't stop two seasons being Active together | Only by giving each season its own Tower record and town rollover state, i.e. new per-season accounts |
| Tower layout change | None | None | Yes: the record moves out of `Tower` into `["trecord", season, owner]` (new accounts plus migration), and the town too |
| Players' progress | Kept: Profile / Tower untouched | Kept | Kept, but every lasting reward needs per-season bookkeeping |
| Admin can schedule ahead | Needs B's Scheduled state | Yes | Yes |
| Complexity | Low | Medium | High: every reward path needs a per-season record and audit, the client must choose a season, and boards, monuments and the market split up |
| Fits the game | Yes: the design is "one season, one board" | Yes | No product need today |

**Recommendation: A + B, as you suggested**, with three additions that close the gaps:

1. **One pointer is the authority.** `Config.current_season` names the season. Instructions that write a lasting account (Tower, Profile, store, board / Bright serials) require `season.key() == config.current`. Instructions on per-season accounts (Player and the rest) require `season.state == Active`. That's enough because only one season can be Active (see 2), and checking the pointer as well is cheap defence in depth.
2. **"At most one Active" is a program invariant, not a habit.** `activate` refuses unless the current season is Ended (by state, or by time once a crank has run). Ended is terminal. Ids come from `Config.season_count` and are never reused, so an ended season can't come back. Nothing relies on the README or on admin discipline.
3. **Time still rules within a state.** An Active season with `now >= end_ts` counts as ended for new actions even before anyone sends `end`. Climbs in progress and VRF callbacks always finish.

## 2. Authority model

Two separate powers:

| Power | Holder (devnet now) | Holder (production) | Controls |
|---|---|---|---|
| **Upgrade authority** | `DcU6JyYw…` | Squads multisig **U** (e.g. 2 of 3, cold keys), different signers from G | Program code. It also signs `init_config` once, the only link between the two. |
| **Game admin** (`Config.admin`) | a new dedicated wallet (not the upgrade key) | Squads multisig **G** (e.g. 2 of 3) | Create / schedule / cancel / activate / end seasons, rules, set operator, transfer admin |
| **Operator** (`Config.operator`) | a hot wallet | a hot wallet | **Pause only** (never resume), the permissionless crank, and the **TEE-side setup** of a season the admin created (`set_season_secret`, `delegate`, `set_permission` for its Pool, Ranking and Monument) |

Why an operator: a multisig can't sign TEE transactions, and a pause should be fast. The operator's power is limited by the program. A stolen operator key can pause (G resumes and rotates it) and can run setup the admin already decided. It can't create, end, change rules or move value.

Rules the program enforces:
- `init_config`: once (the PDA exists afterwards), signed by the upgrade authority named in `ProgramData`. The local validator must load the program with `--upgradeable-program <id> <so> <admin>` (still to check on our Agave version). A `local` build could skip the check.
- Admin transfer in two steps: `propose_admin(new)` by admin, then `accept_admin` signed by the new key. A typo can't lock you out.
- Every admin instruction checks `signer == config.admin` (or `config.operator` where allowed). The dashboard reads `Config` to decide what to show, but **the program is the check**.
- With a multisig, the dashboard doesn't sign: it builds the instructions and creates a Squads proposal. Members approve in Squads, then anyone executes it.

## 3. Accounts

### Config (new, PDA `["config"]`, Solana base layer, never delegated; about 200 B)

```
version: u16, bump: u8, flags: u8
admin: Pubkey            // game admin (multisig vault in production)
pending_admin: Pubkey    // two-step transfer; default = none
operator: Pubkey         // pause + crank + TEE setup; default = none
current_season: u32      // 0 = none yet; stays on the last one after it ends, until the next activates
next_season: u32         // the scheduled successor (0 = none); only one queued
season_count: u32        // new ids are 1..=season_count, never reused
min_end_notice: i64      // shortening an Active season needs at least this much notice (e.g. 24 h)
reserved: [u8; 64]
```

### Season v2 (PDA `["season", id]`, same seeds as before)

```
version: u8 (2), state: u8, bump: u8
id: u32
admin_at_creation: Pubkey      // audit only; authority is always Config.admin
start_ts, end_ts: i64
activated_ts, paused_ts, ended_ts: i64
paused_secs: i64                // total time paused (shown; doesn't move end_ts by itself)
secret_commit: [u8; 32]         // set in Draft, frozen from Scheduled
sim_version, run_version, tower_version: u16   // pinned at activate; must equal the program's
rules: SeasonRules              // phase 4; space reserved now, zeros = today's constants
metadata_hash: [u8; 32]         // sha256 of the off-chain metadata JSON; editable any time
reserved: [u8; 128]
```

States: `Draft 0 → Scheduled 1 → Active 2 ⇄ Paused 3 → Ended 4`, plus `Cancelled 5` (from Draft / Scheduled only).

| Transition | Who | Conditions (checked on chain) |
|---|---|---|
| create (→ Draft) | admin | id = `season_count + 1`; start < end |
| edit | admin | Draft: anything. Scheduled: anything until `start_ts`, except `secret_commit` |
| schedule (Draft → Scheduled) | admin | `secret_commit` set; start in the future; Pool / Ranking / Monument / Board exist; `config.next_season == 0` → it becomes `next` |
| cancel (Draft / Scheduled → Cancelled) | admin | never activated; clears `next` if it was |
| activate (Scheduled → Active) | admin, or **anyone** (crank) once `now >= start_ts` | it is `config.next`; current is Ended (by state, or `now >= end_ts`, in which case the crank ends it first); SeasonSecret is set; versions match. Sets `current = id`, `next = 0` |
| pause (Active → Paused) | admin or operator | none |
| resume (Paused → Active) | admin | `now < end_ts` |
| set end (Active / Paused) | admin | extend: any later time; shorten: `new_end >= now + min_end_notice` |
| end (Active / Paused → Ended) | admin any time; anyone once `now >= end_ts` | idempotent |
| reopen an Ended / Cancelled season | nobody | no instruction exists |

**Legacy seasons** (version 1, the current random-id accounts) are read by a loader that accepts both sizes. They count as **Ended** for every new action, and stay valid for the end-of-season instructions (`close_season`, `issue_proof`, `finalize_player`, `close_player`, `claim_reward`) so players' rent and claims aren't stranded. They don't need a migration transaction. On devnet they're dead anyway: sim v22 accounts fail `SimVersion` after the v23 upgrade.

## 4. Instruction changes

New: `init_config`, `propose_admin`, `accept_admin`, `set_operator`, `create_season`, `edit_season`, `schedule_season`, `cancel_season`, `activate_season`, `pause_season`, `resume_season`, `set_season_end` (reworked), `end_season`, `crank_season` (end if due, then activate next if due). Later: `set_season_rules` (Draft / Scheduled only).

Changed checks, using one helper each so no instruction can drift:
- `require_current(config, season)`: `season.key() == pda(config.current_season)` and `state == Active` and `start <= now < end`. Used by: `tower_lock`, `retry_tower_seed`, `farm_act`, `farm_request`, `retry_farm_request`, `crack_request` (and its board must be the current season's), `finish_run`'s Tower / Hero Book part, `overtime`, `store_act` if it pays anything season-bound.
- `require_active(season)`: `state == Active` and time window. Used by every per-season Player instruction (`init_player`, `join_pool`, `begin_run`, `begin_casual`, `pick_hero`, `act`, `request_action`, fight requests). Because only one season can be Active, this matches `current`.
- Not checked (must keep working): VRF callbacks, `retry_*` of an action already accepted, `do_play` (a climb finishes; it pays into `t.season`'s record and `t.climb_season`'s board, which must match), end-of-season instructions, `claim_reward`.
- Admin setup instructions (`init_pool`, `init_ranking`, `init_season_secret`, `init_monument`, `init_tower_board`): `Config.admin` instead of `season.admin`, and only for Draft / Scheduled seasons. TEE-side setup also accepts `Config.operator`.
- `init_season` (today's) is removed, together with the `SEASON_ADMIN` constant from `fafda7a`.

Extra accounts: lasting-account instructions gain one read-only account (`Config`). Before building, check the TEE transaction size of the largest ones (`tower_lock` with the VRF tail, `finish_run`).

## 5. Tower and Profile layout: no change needed

- With one authoritative season, `t.season` only ever moves to the season the admin activated, and ended seasons can't be used again. So `roll_record`'s reset happens **once per real season**, as designed. That's the intended "new season, new first clears" rule, not farming.
- The town's `season_rollover` likewise runs once per real season.
- Optional defence in depth, still without a layout change: store the season's sequence number in 4 of `_p3`'s spare bytes and require it never decreases. Old Towers read 0 there, which means legacy. `TOWER_LAYOUT` stays 1 because the old bytes are zeros. I'd only do this if JJ wants the belt and braces. One pointer already makes it unnecessary.
- **Decision needed:** between seasons (no Active season) the town can't be played, because `farm_act` requires an active season. Either always schedule seasons back to back (the crank activates the next at its start time), or allow town actions with no season (no pour, no rollover). I recommend back to back plus a short "Intermission" season if needed. That keeps one code path.

## 6. Migration plan

1. Program upgrade (devnet test program; it needs the v23 upgrade anyway). Code reads both Season versions, and nothing else changes size.
2. `init_config` (upgrade authority signs once): admin = the new game admin wallet, operator = a hot wallet.
3. Existing seasons: nothing to send. They're legacy and count as Ended. Players finalize / close their old Player accounts as today.
4. Admin creates season 1 in the dashboard. Provisioning: 2 run indexes, Ranking, Monument, Board, SeasonSecret plus delegations and permissions; operator sets the secret on the TEE. Then schedule. At `start_ts` the crank (any player's client, or the dashboard) activates it.
5. Client: `chain.json` keeps the program id and RPCs only. The client reads `Config.current_season` (and `next`) instead of a fixed season.
6. Lasting progress: Profiles and Towers carry over untouched. At the first action in season 1, each Tower record rolls once (bank 1, first clears reset) and each town rolls over once from its legacy season (its prev Monument exists).

## 7. Settings and where they live

| Setting | Where | Changeable | Needs program work? |
|---|---|---|---|
| Name, description, art, banner, notes | off chain (metadata JSON), hash on chain | any time | No (only `metadata_hash`) |
| Start time | on chain | Draft / Scheduled before start | No (new instructions) |
| End time | on chain | extend any time; shorten with `min_end_notice` | Small (rework `set_season_end`) |
| Pause / resume | on chain state | Active ⇄ Paused | New instructions |
| Fight, monster, floor rules (engine) | code, pinned by `sim/run/tower_version` | **only by a program upgrade** (+ TS parity) | — by design |
| Tower economy: banked climbs a day, bank max, ore per floor, ore floors | on chain `SeasonRules` | Draft / Scheduled; **immutable once Active** | **Yes**: read from Season instead of `BANK_MAX` etc. Client predictions must read them too |
| First-clear table (floors 5/10/15/20, Moonstone on 10/20) | on chain `SeasonRules` | immutable once Active | **Yes** |
| F20 weekly Moonstone, weekly cap | on chain `SeasonRules` | immutable once Active | **Yes** (the cap is per week, not per season: keep it global?) |
| Ranking rewards per rank | off chain table, Merkle root on chain at the end; **cap per rank on chain** | table off chain any time before `issue_proof`; cap immutable once Active | Small: add the cap, check it in `claim_reward` |
| Entry: free Ranked runs a day, ticket rules, pass gate | on chain `SeasonRules` | immutable once Active | **Yes** (constants today; pass gate isn't built) |
| Monument goal and pour points | engine farm constants (TS parity) | program upgrade | — |
| Season secret commitment | on chain | Draft only | No |
| Pool shard count | on chain (`GameSeason.pools`; accounts made in order) | any time, also while Active (`init_pool`, layout 8) | No |

`SeasonRules` is a bounded struct: every field has an on-chain min / max (e.g. bank max 1-5), so even the admin can't set something absurd, and a zeroed struct means today's constants. It's checked at `schedule`.

## 8. Security risks and adversarial tests

Tests (Rust unit tests plus the local validator e2e), all expecting refusal unless noted:
1. A non-admin signs `init_config` / `create` / `schedule` / `activate` (before start) / `resume` / `end` / `edit` / `set_operator`.
2. `init_config` a second time; `init_config` not signed by the upgrade authority.
3. `activate` while another season is Active and not past its end; activate a season that isn't `next`.
4. Reactivate an Ended or Cancelled season; create with a used or skipped id.
5. Any gameplay with a Draft / Scheduled / Paused / Ended / legacy / past-`end_ts` season.
6. `tower_lock` with any season but the current one; alternate between two seasons (impossible: only one Active). Check that first clears pay exactly once per season.
7. `crack_request` with another season's board (Bright serials).
8. A fake `Config` (wrong address or owner) or a fake `Season` (another program's account with the same bytes).
9. Edit rules / secret / start after activation.
10. Shorten the end inside the notice; end before start.
11. Operator: `pause` succeeds; resume, create, end and rules are refused.
12. Paused: new actions refused; VRF callbacks and climbs in progress still apply (succeeds).
13. A season ends during a climb: the climb finishes, pays its own season's record and board (succeeds); the next lock is refused until a new season.
14. Crank twice in one slot is idempotent; the crank never activates without `next`.
15. Admin transfer: the old admin loses power at `accept`; `accept` by the wrong key fails.
16. Legacy season: `finalize_player`, `close_player`, `claim_reward` still work (succeeds).
17. Town: the first action in a new season rolls over once from the legacy season (succeeds); a second action doesn't roll again.
18. `claim_reward` above the per-rank cap.

Remaining risks to check before building:
- **TEE freshness:** gameplay runs on the TEE and reads `Config` / `Season` cloned from Solana itself. How quickly does a pause or end on Solana reach the TEE's copy? It must be measured. If it's slow, a pause lags.
- **Transaction size** of `tower_lock` / `finish_run` with one more account.
- **Admin key compromise:** G can end a season early (with notice), set bad rules for the *next* season (bounded by min / max) or change the operator. It can't touch players' stardust, items or claims. Production: multisig plus a dashboard warning on every irreversible step.
- **Liveness:** if nobody cranks, the next season doesn't start. Any client can crank, and the dashboard shows "due".

## 9. Admin dashboard

Route `/admin/seasons` (lazy-loaded like chain mode; no server auth, the wallet is the login).

- **Connect:** reads `Config`. Shows "You are: game admin / operator / viewer" from the connected key. If the admin is a Squads vault, it shows the multisig and its members, and actions become *proposals*.
- **Overview:** current season (state, time left, paused time), next (countdown, "crank due" button), history (all ids, state, dates, board / ranking published, claims open).
- **Create / edit (Draft):** form for times, rules (with the min / max shown), metadata (name and art; JSON saved off chain, hash on chain), secret (generated in the admin's browser, commitment shown, the secret downloaded once to the operator).
- **Provision checklist:** 2 run indexes, Ranking, Monument, Board, SeasonSecret, then delegation and permissions on the TEE, then secret set. Each row shows done / to do, can be resumed, and each is its own transaction.
- **Every action:** preview (instruction, accounts, a decoded "before → after" of the Season / Config fields, `simulateTransaction` result and fee), then a confirm step that names irreversible effects ("Ended can't be undone"), then status: signing → sent (signature, explorer link) → confirmed → read back from chain. With a multisig, the status says "proposal created, 1 of 2 approvals".
- **Danger zone:** end now, transfer admin, set operator. These need the typed season id to confirm.

## 10. Phases

| Phase | What | Depends on | Review |
|---|---|---|---|
| 0 (done) | `fafda7a`: `init_season` gated by a constant key (interim) | — | — |
| 1 | Program: Config, roles, Season v2 + legacy loader, lifecycle instructions, crank, `require_current` / `require_active` everywhere, unit + local e2e tests (§8) | approval of this design | JJ |
| 2 | Client: read `Config.current`, crank button, legacy seasons in history; scripts updated (`chain-setup`, `devnet-e2e`) | 1 | — |
| 3 | Dashboard MVP: view, create, provision, schedule, activate, pause / resume, end, extend; previews and status; single-wallet admin | 1, 2 | owner |
| 4 | `SeasonRules`: economy and first-clear knobs read from the Season; client predictions read them; ranking caps | 1 | JJ (touches `onchain/**`, maybe engine parity) |
| 5 | Squads multisig for G and U, operator rotation, runbook | 3 | owner |
| 6 | Devnet rollout: upgrade, `init_config`, season 1, e2e on devnet | 1-3 (4 optional) | owner says go |

Before mainnet: audit, legal review and MagicBlock's production terms, as `onchain/README.md` already says.

### Phase 1 status (2026-12-09, local only: nothing pushed or deployed)

Done:

- Program (`season.rs`, new): `Config` (`["config"]`, made once by the upgrade authority through `ProgramData`),
  `GameSeason` (new type at the old `["season", id]` seeds), roles (Admin / Operator / anyone), the lifecycle
  instructions, the crank, `check_current` (the season must be `Config.current` and Active) on every season-scoped
  play call that outlives a season (`tower_lock`, `farm_act`, `farm_request`; the retries only ask again for a
  roll already made in the season it was locked in), and `crack_request`'s board must be the current season's. Setup (`init_season_secret`,
  `set_season_secret`, `init_ranking`, `init_pool`, `init_monument`, `init_tower_board`, the season delegations and
  permissions) only by the admin or the operator, and only for a Draft / Scheduled season (the secret: also while
  it runs, write-once). `init_player` needs a Scheduled, Active or Paused season before its end. `init_season` is
  gone. End of season (`close_season`, `finalize_player`, `clear_pool`) reads either season type.
- Tower guard (owner decision 6): 4 of the Tower's 5 spare bytes (`_p3`, zero in every Tower) hold the highest new
  season id its record rolled into; `roll_record` refuses a lower or equal one. Size unchanged (3,664 B).
- Tests: `cargo test -p mochi-game` 21/21 (8 new: roles, single active season, no way back from Ended / Cancelled,
  activation timing, the current-season check, every operator permission, the end's notice, the Tower guard with a
  Tower made before). `onchain/scripts/season-e2e.mts` on a local validator (program loaded upgradeable, a legacy
  season and ranking as genesis accounts): **97/97**: Config only by the upgrade authority and once; creation,
  setup, scheduling and every lifecycle call by the wrong signer, in the wrong state, with a stale, legacy or
  foreign season; pause blocks the town and the Tower; resume only by the admin; the operator cannot create, end,
  move the end, resume, name an operator or propose an admin; two-step admin hand-over; season switching (the town
  and the Tower refuse a Scheduled, ended or legacy season; a Crack refuses another season's board); the town turns
  over once into the next season and only with its roll; the crank ends a season whose end came and starts the
  queued one, and cannot replace a running one.
- Browser: the town, Tower and Crack calls send the Config; `delegate` / `set_permission` send "no Config"; the
  error table knows the 12 new errors (`SeasonPaused`, `NotCurrentSeason` have player text).
- `chain-setup.mjs` uses the lifecycle (local upgrade authority → Config, local Game Admin; a re-run ends the
  running season and starts the next); `local-vrf.mjs` passes the previous monument on a town's season turn.
- Admin dashboard foundation: `/admin` → Seasons (lazy-loaded): Config, roles as the program sees the connected
  wallet, seasons (legacy ones marked not playable), the calls the role may make with a preview before Phantom
  signs, the result or the program's error, and the settings table (configurable / upgrade-only). `npm test` checks
  its role table against the program's rules.
- Devnet keys made in WSL, not funded, not used on chain: Game Admin `3TKxphcTRoo6azwP3uJZQxD3puPkB97B7L4QT2A9qjib`
  (`~/.config/solana/mochi-game-admin.json`), TEE Operator `9fm4bA2ZaB4VoR1m8NguG766rWeyWKjFQ79JEw6ruT51`
  (`~/.config/solana/mochi-tee-operator.json`). The upgrade authority stays `DcU6Jy…` and is not named in the Config.

Left (phase 1b / 2):

- ~~Move the five test scripts to the lifecycle~~: done in phase 1.1 (below).
- Browser: read `Config.current_season` instead of `chain.json`'s season; a "season paused / changed" state.
- Dashboard: create and set up a season (the secret must never be in the browser: operator script or a TEE call).
- Runs on a TEE: `check_current` reads the base-layer Config and Season from the ephemeral rollup (cloned, read
  only); pause propagation delay there is risk 2 above, not yet measured on devnet.
- Devnet rollout (phase 6) waits for the owner.

### Phase 1.3 status (2026-12-09, local only): tests settled, `finish_run` across seasons

- **Program fix (confirmed by a test first):** `archive` (in `finish_run`) wrote a row into the season's ranking even
  after `close_season` froze it and set its Merkle root. `season-client-e2e` showed it (`used 0 → 1` on a closed
  ranking): every proof issued from that root breaks for ranks that shift, and `publish_root` waits on
  `issued >= used`. Now a closed ranking takes no new row; the run is still archived and pays its town rewards. One
  line in `lib.rs` (archive); no layout or SIM_VERSION change.
- **`finish_run` across seasons, reviewed:**
  - no double rewards: it needs status ENDED and leaves IDLE, so a run is archived once; `finalize_player` sets FINAL
    (an unarchived run is cancelled there, never paid twice);
  - old season, late archive: the town rewards (stardust, eggs, ticket back) and the Tower's Hero Book entry and Seal
    offers (`book_run` → `store::on_run_end`, once per archive) still come. Recommendation: keep. The run was played
    in its season, and refusing it would strand earned rewards. The ranking is the only season-bound record, and it is
    now protected. A late archive counts toward today's town caps (eggs per day), which is harmless;
  - it stops working once the season's run indexes are cleared (`clear_runs` undelegates them) or the Player is finalized:
    the wind-down should leave players time after the end.
- **Archive recovery (client):** at every connect the client reads the wallet's Player in the season it played last
  and the 3 before the current one, from the chain (not this browser's memory). An ended, unarchived run is archived
  with the browser's key while that season still approves it, else with the wallet's own signature (`finish_run`
  accepts the owner): an expired key never strands it. If that fails, the page says so and the next connect retries.
  Tested: a Phantom-like wallet whose key expired (wallet signs), and a run archived after `close_season`.
- **Tests settled:** `game-e2e` forces its random branches (a hero the wallet doesn't own when offered, so the Hero Book
  "not owned" case runs; any run left spent, so the no-ticket case runs; a test Seal when the run gave none) → 80/80
  (79 when the run's roll gives no store Seal offer to claim). `cost-e2e`
  reports its "Ranked until one scores" runs as one check (every run still asserted) → 32/32.
- **Results:** `season-e2e` 97/97, `season-client-e2e` 34/34, `game-e2e` 80/80 (×3), `client-e2e` 10/10, `local-e2e`
  51/51, `session-test` 16/16, `cost-e2e` 32/32 (×2), program tests 22/22, engine tests pass.

### Phase 1.2 status (2026-12-09, local only): the Config is the game's season

- The browser reads `Config.current_season` at every connect (`src/web/features/chain/seasonConfig.ts` parses the
  Config and GameSeason for the game and /admin alike; a test pins the parsers to `season.rs`'s field order).
  `chain.json` names the network only; an old `season` in it is ignored.
- No fallback: no Config, a Config that names no season, a season account that is not the named GameSeason, or an RPC
  that does not answer stops the connect with the reason. A season that is over takes no new wallet (init_player would
  refuse it) but lets a wallet already in it connect (to see results, archive an ended run).
- The page keeps the season it connected to (PDAs never change under an action in flight). It reads the Config again
  every minute, when the tab comes back and on any refusal naming the season (SeasonOver, SeasonPaused,
  NotCurrentSeason, BadSeasonState), and shows a banner: paused, over, or "season N has started" with a button that
  reconnects. Reconnecting binds the new season, clears this browser's per-season data, and archives a run of the old
  season that ended but was not archived (`finish_run` has no season check).
- `local-vrf.mjs` follows the Config and answers each Player in its own season; `chain-setup.mjs` / `devnet-e2e.mts`
  no longer write a season into the network files.
- Tests: `season-client-e2e.mts` 27/27 (bind, pause by the operator, refusals re-read the Config, archive while
  paused, resume admin-only, a new season under an open page, old season refuses, reconnect + old run archived, no
  Config, RPC down, over for a new and an existing wallet); `chain-ui-check` +14 (phases, parsers, layouts).
- `finish_run` books the run into the lasting Tower with no season check, so an old season's run archived after the
  switch still adds its Hero Book entry and Seal offers: reviewed in phase 1.3 (kept).
- Rollout order this creates: the web build with this client needs the devnet Config and an Active season first;
  before them, chain mode on devnet says "not set up on this network".

### Phase 1.1 status (2026-12-09, local only)

- `scripts/season-lifecycle.mjs`: the lifecycle for scripts (Config, create → set up → schedule → end the running
  season → activate, the end), one place for the account orders. `chain-setup.mjs` uses it.
- Moved to it: `session-test.mjs`, `engine/bench/local-e2e.mts`, `engine/bench/cost-e2e.mts` (run, all pass),
  `devnet-e2e.mts`, `season-monument.mts` (type-checked, not run: they write to devnet).
- Local results, one validator: `session-test` 16/16, `local-e2e` 51/51, `game-e2e` 78/78 (the old 68/68 suite, grown
  since), `client-e2e` 10/10, `cost-e2e` 32/32; program tests 22/22.
- Found and fixed on the way:
  - **phase 1 bug**: the browser sent `delegate`'s Config in the wrong position (after the accounts the `#[delegate]`
    macro appends; it goes right after the validator). Every TEE delegation would have failed. The local build never
    delegates, so the local e2e could not see it; a program test (`delegate_account_order`) now pins the order.
  - older than this work, in the scripts: since 2026-12-06 (`184aa50`) only `ui.ts` connects the run's action queue to
    the chain, so `game-e2e` (and the other client scripts) sent no buys or relic picks; `local-e2e` and
    `session-test` predated the town Profile / Tower in `begin_run`, `request_action`, `apply`, `finish_run` and
    `pick_hero`, and Ranked runs needing a ticket after the day's free one; `session-test` still called the removed
    `set_salt` and `fight`; `game-e2e` expected the board name passed to `finish_run` (since 2026-12-08 it is the
    claimed name#TAG) and matched refusals on the player's translated text (it now matches the program's own error,
    kept by the client as `raw`).
- Flow differences: one season at a time, so each local test season ends the running one; a season ends with
  `end_season` (the admin, now) where the scripts used `set_season_end(now + a few s)`, which now needs the Config's
  notice; `devnet-e2e` takes the next id from the Config, uses the Game Admin key, sets up and delegates the Tower
  board too (activation needs it) and ends the running devnet season only with `--take-over`; `season-monument` can
  only complete a season still being set up (a running season gets no new monument or board).

## 11. Ending a season: runbook (devnet first; the same on mainnet)

The order the program needs, who signs, and the wait that keeps players' runs. Every step is an existing instruction,
signed by the Game Admin as in `onchain/scripts/devnet-e2e.mts` (its "season end" steps). Nothing here is a new
program behaviour.

1. **Announce** the end (in the game and the channel) at least the Config's `min_end_notice` (24 h) ahead if it
   comes before the season's planned `end`; at the planned end no notice is needed.
2. **`end_season`** (Solana, the Game Admin). From now no new run, pick or action (`season_active`); runs that
   already ENDED can still be archived (`finish_run` has no season check).
3. **Grace period: 24–48 h.** Players who open the game archive their ended run (the browser does it at connect,
   with the wallet's signature when the browser key has expired), so it is paid into the town and its Hero Book entry
   and Seal offers are kept. A run still in progress at the end is lost when its Player is finalized.
4. **`close_season`** (TEE, the Game Admin): freezes the ranking and builds the Merkle root of the rewards. A run
   archived after this still pays the town but adds no ranking row (phase 1.3 fix).
5. **`issue_proof`** for each ranked player (TEE): their (rank, reward, proof), private to them.
6. **`finalize_player`** for every Player of the season (TEE): an unarchived run is cancelled (no reward), secrets
   are scrubbed, then commit + undelegate. **Do this only after the grace period**: it is the step that ends
   archiving.
7. **`publish_root`** (TEE): scrub the ranking, publish the root only; **`clear_pool`** per shard (TEE): delete the
   ghosts, commit + undelegate.
8. **Players**: `claim_reward` on Solana with their proof (any time after the root is published, once);
   `close_player` (anyone may call it) returns the season accounts' rent to the player.
9. **Next season**: create, set up, delegate and activate it: `/admin` → Seasons → New season with the Game Admin
   wallet (about 4 wallet approvals and 0.06 SOL; a setup that stops part-way is continued from the same card), or
   `devnet-e2e.mts --ui`. The browser follows the Config; `devnet-status.mts` checks the result.

Season 1 on devnet (started 2026-12-09) ends on 2027-01-08 03:30 UTC: by this runbook, `finalize_player` and
`clear_pool` not before 2027-01-09.

## 12. Checkpoint (2026-12-09, work paused)

Paused by the owner here. Done and on the branch: the Config and the season lifecycle in the program (deployed to the
devnet test program), the browser following the Config, the admin page's lifecycle buttons and New season card, the
runbook (§11), `devnet-new-season.mts`. Not done: phases 1.4–1.6, Moon Duel on chain, the market shards on devnet,
a dedicated devnet RPC.

Devnet at the pause: Season 1 Ended, Season 2 Cancelled, Season 3 not started (maybe a Draft): **no season runs**.
To resume: a dedicated devnet RPC (the public one rate-limits by IP), then
`RPC=<url> ADMIN_KEY=… DEVNET_KEYS=… npx tsx onchain/scripts/devnet-new-season.mts --id 3 --days 30`.

## Decisions for the owner (answered 2026-12-09: see the top)

1. A + B with the single pointer (recommended), or something else?
2. Town between seasons: back-to-back seasons (recommended) or town actions with no season?
3. Operator role (pause plus TEE setup) as above?
4. `SeasonRules` in phase 4 (after the lifecycle) or together with phase 1?
5. Devnet game admin: a new dedicated wallet now, Squads later?
6. Optional Tower sequence guard in spare bytes: yes / no?
