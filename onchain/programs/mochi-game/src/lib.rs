//! Mochi Moon game program. The authoritative rules are `mochi-engine` (bit-exact with the TS game, sim v23 /
//! run v15, Classic rules only); this program adds what only the chain can enforce:
//! - the secret seed lifecycle (onchain/docs/RANDOMNESS.md): one VRF request per run, the secret in a `RunSecret`
//!   account nobody can read (zero-member permission), a public commitment at run start, the secret revealed at run
//!   end; every roll (shop, rerolls, bonuses, stars, wishes, relics, marks, fight seed, opponent) comes from it
//! - zero-copy state (Player, Builds, RunIndex, Ranking, RunSecret): account bytes used in place
//! - versioning (magic, layout version, sim version) checked on every access
//! - phase guards: shop actions and fights only in the shop phase, last chance / mark only in their phases
//! - batching: `act_batch` applies up to MAX_BATCH actions atomically
//! - compressed ghosts (engine::ghost): per-day delta journal, a ring arena in each wallet's Builds (arena.rs)
//! - the last fight (seed, day, opponent build) so the client replays it with the TS sim
//! - session keys: the owner (wallet) approves a browser key once (<= 7 days, revocable); it can only play
//!   (gameplay instructions of this program), never move SOL
//! - MagicBlock TEE: delegation + permissions (Player: owner + session key; Builds, RunIndex and Ranking: public, finished runs only)
//! - season end: ranking (personal best, tie → first achieved), Merkle root of rewards published on Solana,
//!   private proofs, scrub-before-commit, claim on Solana (proven in the PoC programs/mochi-v3)
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{EphemeralMembersArgs, EphemeralPermission, Member, PERMISSION_SEED, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG},
    },
    anchor::{commit, delegate, ephemeral},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
};
use anchor_lang::solana_program::instruction::{AccountMeta as Meta, Instruction};
use anchor_lang::solana_program::program::{invoke, invoke_signed};
use ephemeral_vrf_sdk::anchor::VrfProgram;
use ephemeral_vrf_sdk::consts::{DEFAULT_EPHEMERAL_QUEUE, VRF_PROGRAM_ID};
use mochi_engine::data::{BOT_BUILDS, BOT_DAYS, BOT_K, RULES_CLASSIC, RULES_SPRINT, SIM_VERSION, SPRINT_BOT_BUILDS};
use mochi_engine::ghost::{journal_day, GhostSet, JOURNAL_MAX, MAX_GHOSTS};
use mochi_engine::run::{hero_choices, RunState, PHASE_DEAD, PHASE_LASTCHANCE, PHASE_MARK, PHASE_RELIC, PHASE_SHOP, PHASE_WON, RUN_STATE_SIZE};
use mochi_engine::types::Build;
use solana_sha256_hasher::hashv;

pub mod town;
pub use town::*;
pub mod climb;
pub use climb::*;
pub mod store;
pub use store::*;
pub mod market;
/// Moon Duel (routes/duel.ts): one fight between saved builds (ghosts), outside the Arena
pub mod duel;
pub use duel::*;
/// the public board: name, score, wins, losses and final build of each best finished Ranked run (no lasting replays)
pub mod arena;
pub use arena::{Builds, DefEntry, RunIndex, CANDS, DEF_LOG};
pub mod board;
/// seasons: Config, the Game Admin and TEE Operator, the season lifecycle (docs/design/SEASON-ADMIN.md)
pub mod season;
/// the heap allocator (a bump allocator that takes back the most recent block: fights in a row reuse one state)
pub mod heap;
pub use season::*;
pub use market::*;

declare_id!("7yVgjzySuXwBeRJ18ZhunetqBz8ZTBNGiQVkw1or7w2r");

pub const PLAYER_MAGIC: u32 = 0x4D50_4C31; // "MPL1"
pub const RANK_MAGIC: u32 = 0x4D52_4B31; // "MRK1"
pub const SECRET_MAGIC: u32 = 0x4D53_4331; // "MSC1"
pub const SSECRET_MAGIC: u32 = 0x4D53_5331; // "MSS1"
/// Player / Builds / RunIndex account layout (RunState 184 B, 93-byte builds, 7-byte ghost skills, RunSecret); the fight rules are
/// checked apart, by SIM_VERSION (sim v23: a Classic fight is computed exactly as in v22)
/// 9 (matchmaking without seats, arena.rs): Builds per wallet and RunIndex instead of pool shards; Player.cand /
/// vs_owner / duel_cand
pub const LAYOUT: u16 = 9;
pub const BUILD_BYTES: usize = core::mem::size_of::<Build>();
/// a VRF request that got no callback for this many slots may be re-sent (same run, output never seen)
pub const VRF_TIMEOUT_SLOTS: u64 = if cfg!(feature = "local") { 20 } else { 3_000 }; // local: short, for the timeout tests
/// RunSecret.status
pub const SEC_NONE: u32 = 0;
pub const SEC_WAITING: u32 = 1;
pub const SEC_SET: u32 = 2;
/// Player.pend_state
pub const PEND_NONE: u8 = 0;
pub const PEND_WAIT: u8 = 1;
/// request_action codes (run-gen.mts codes; 10 = fight)
pub const CODE_FIGHT: u8 = 10;
pub const RANDOM_CODES: [u8; 5] = [3, 6, 7, 8, 12];
/// random actions logged per run (16 B each); the last RAND_FIGHT_RESERVE are kept for fights
pub const RAND_LOG: usize = 256;
pub const RAND_FIGHT_RESERVE: usize = 24;

/// a session key is valid for at most this long (the owner re-approves after)
pub const MAX_SESSION: i64 = 7 * 86_400;
/// fights against ghosts a run remembers for its ghosts' owners (Player.vs)
pub const VS_MAX: usize = 24;
pub const GHOST_SET: usize = core::mem::size_of::<GhostSet>();
pub const MAX_BATCH: usize = 32;
pub const LB_SIZE: usize = 16;
pub const LB_DEPTH: usize = 4;
pub const REWARDS: [u32; LB_SIZE] = [1000, 600, 400, 300, 250, 200, 150, 120, 100, 100, 80, 80, 60, 60, 50, 50];
/// Player.status
pub const ST_IDLE: u8 = 0;
pub const ST_PICK: u8 = 1;
pub const ST_RUN: u8 = 2;
pub const ST_ENDED: u8 = 3;
pub const ST_FINAL: u8 = 4;
/// begin_run sent the VRF request; nothing random exists yet
pub const ST_WAIT_VRF: u8 = 5;
/// Player.last_kind
pub const OPP_GHOST: u8 = 1;
pub const OPP_BOT: u8 = 2;

/// This program's VRF identity PDA (["identity"], this program): signs our VRF requests. Constant (+ bump) so no
/// request derives it at run time; test `vrf_constants` checks both against the derivation.
pub const VRF_IDENTITY: Pubkey = pubkey!("Hmy9b3w8RTiXEjdBPTYZKR2cWR7JLLxLjvje4Mp2QrAB");
pub const VRF_IDENTITY_BUMP: u8 = 255;
/// The VRF program's scoped identity for this program (["identity", this program], VRF program): the only signer
/// our VRF callbacks accept. The SDK's `#[vrf_callback]` derives it on every callback; here it is a constant.
pub const VRF_SCOPED_IDENTITY: Pubkey = pubkey!("Ca8vDCEQQmG1EsPLNDrZr9SZCzyEoaQcdM6Es7XLmtUh");

#[ephemeral]
#[program]
pub mod mochi_game {
    use super::*;

    // ======================= Solana (base layer) =======================

    // ---- seasons (season.rs): the Config, the Game Admin, the TEE Operator, the lifecycle ----

    /// Once, by the program's upgrade authority: name the Game Admin and the TEE Operator (default() = none).
    pub fn init_config(ctx: Context<InitConfig>, admin: Pubkey, operator: Pubkey, min_end_notice: i64) -> Result<()> {
        season::do_init_config(ctx, admin, operator, min_end_notice)
    }
    /// Admin: propose the next admin (default() withdraws); it takes effect when they `accept_admin`.
    pub fn propose_admin(ctx: Context<ConfigAdmin>, new_admin: Pubkey) -> Result<()> {
        season::do_propose_admin(ctx, new_admin)
    }
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        season::do_accept_admin(ctx)
    }
    /// Admin: name the TEE Operator (default() = none).
    pub fn set_operator(ctx: Context<ConfigAdmin>, operator: Pubkey) -> Result<()> {
        season::do_set_operator(ctx, operator)
    }
    /// Admin: a new season, Draft. `id` above every id used before. `secret_commit` = sha256(season secret)
    /// (RANDOMNESS.md §2), `metadata_hash` = sha256 of its off-chain name / text / art.
    pub fn create_season(ctx: Context<CreateSeason>, id: u32, start_ts: i64, end_ts: i64, secret_commit: [u8; 32], metadata_hash: [u8; 32]) -> Result<()> {
        season::do_create_season(ctx, id, start_ts, end_ts, secret_commit, metadata_hash)
    }
    /// Admin, Draft only: its times and secret commitment.
    pub fn edit_season(ctx: Context<SeasonAdmin>, start_ts: i64, end_ts: i64, secret_commit: [u8; 32]) -> Result<()> {
        season::do_edit_season(ctx, start_ts, end_ts, secret_commit)
    }
    pub fn set_season_metadata(ctx: Context<SeasonAdmin>, metadata_hash: [u8; 32]) -> Result<()> {
        season::do_set_season_metadata(ctx, metadata_hash)
    }
    /// Admin: Draft → Scheduled, the next season (one at a time).
    pub fn schedule_season(ctx: Context<SeasonAdmin>) -> Result<()> {
        season::do_schedule(ctx)
    }
    /// Admin: Scheduled → Draft, before its start.
    pub fn unschedule_season(ctx: Context<SeasonAdmin>) -> Result<()> {
        season::do_unschedule(ctx)
    }
    /// Admin: a Draft / Scheduled season is dropped for good.
    pub fn cancel_season(ctx: Context<SeasonAdmin>) -> Result<()> {
        season::do_cancel_season(ctx)
    }
    /// Admin: move the end (a running season: later any time, earlier only with `Config.min_end_notice`).
    pub fn set_season_end(ctx: Context<SeasonAdmin>, end_ts: i64) -> Result<()> {
        season::do_set_end(ctx, end_ts)
    }
    /// The next season starts: anyone once its start came (the crank), the admin earlier. The season it replaces
    /// must be over (this ends it when its end came).
    pub fn activate_season(ctx: Context<ActivateSeason>) -> Result<()> {
        season::do_activate(ctx)
    }
    /// Admin or operator: THE season pauses (new actions refused; callbacks and climbs in flight still land).
    pub fn pause_season(ctx: Context<SeasonCall>) -> Result<()> {
        season::do_pause(ctx)
    }
    /// Admin only.
    pub fn resume_season(ctx: Context<SeasonCall>) -> Result<()> {
        season::do_resume(ctx)
    }
    /// The admin any time; anyone once its end came. Final.
    pub fn end_season(ctx: Context<SeasonCall>) -> Result<()> {
        season::do_end(ctx)
    }

    /// The season's index of finished runs, one per rules set (`rules` 0 Classic, 1 Sprint: arena.rs). The Game Admin or
    /// the TEE Operator, while the season is set up. Two accounts serve any number of players.
    pub fn init_runs(ctx: Context<InitRuns>, season: u32, rules: u16) -> Result<()> {
        check_setup(&ctx.accounts.config, &ctx.accounts.season_acc, &ctx.accounts.admin.key(), false)?;
        require!(rules == RULES_CLASSIC as u16 || rules == RULES_SPRINT as u16, GameError::BadArgs);
        prefund(&ctx.accounts.admin, &ctx.accounts.runs.to_account_info(), &ctx.accounts.system_program, 0)?;
        let mut x = ctx.accounts.runs.load_init()?;
        x.magic = arena::RUNS_MAGIC;
        x.layout = LAYOUT;
        x.sim = SIM_VERSION as u16;
        x.season = season;
        x.rules = rules as u8;
        Ok(())
    }

    pub fn init_ranking(ctx: Context<InitRanking>, season: u32) -> Result<()> {
        check_setup(&ctx.accounts.config, &ctx.accounts.season_acc, &ctx.accounts.admin.key(), false)?;
        prefund(&ctx.accounts.admin, &ctx.accounts.ranking.to_account_info(), &ctx.accounts.system_program, 0)?;
        let mut r = ctx.accounts.ranking.load_init()?;
        r.magic = RANK_MAGIC;
        r.season = season;
        Ok(())
    }

    /// Create the player's season accounts on Solana (before delegation: no secrets yet): the Player, its run secret and
    /// its Builds. That is all it takes to play: there is no seat to take. Refused once the season is over
    /// (nothing could be played; and `close_player` must not be undone by making the account again).
    pub fn init_player(ctx: Context<InitPlayer>, season: u32) -> Result<()> {
        // a season that is coming or running (players may make their account before the start); never once over
        let sa = &ctx.accounts.season_acc;
        require!(matches!(sa.state, season::S_SCHEDULED | season::S_ACTIVE | season::S_PAUSED), GameError::SeasonOver);
        require!(Clock::get()?.unix_timestamp < sa.end_ts, GameError::SeasonOver);
        prefund(&ctx.accounts.owner, &ctx.accounts.player.to_account_info(), &ctx.accounts.system_program, 2)?;
        prefund(&ctx.accounts.owner, &ctx.accounts.run_secret.to_account_info(), &ctx.accounts.system_program, 0)?;
        let mut pl = ctx.accounts.player.load_init()?;
        pl.magic = PLAYER_MAGIC;
        pl.layout = LAYOUT;
        pl.sim = SIM_VERSION as u16;
        pl.owner = ctx.accounts.owner.key();
        pl.season = season;
        prefund(&ctx.accounts.owner, &ctx.accounts.builds.to_account_info(), &ctx.accounts.system_program, 0)?;
        let mut b = ctx.accounts.builds.load_init()?;
        b.magic = arena::BUILDS_MAGIC;
        b.layout = LAYOUT;
        b.sim = SIM_VERSION as u16;
        b.season = season;
        b.owner = ctx.accounts.owner.key();
        let mut sx = ctx.accounts.run_secret.load_init()?;
        sx.magic = SECRET_MAGIC;
        sx.season = season;
        sx.owner = ctx.accounts.owner.key();
        Ok(())
    }

    /// The season secret's account (on Solana, empty); filled on the TEE by `set_season_secret`.
    pub fn init_season_secret(ctx: Context<InitSeasonSecret>, season: u32) -> Result<()> {
        check_setup(&ctx.accounts.config, &ctx.accounts.season_acc, &ctx.accounts.admin.key(), false)?;
        prefund(&ctx.accounts.admin, &ctx.accounts.season_secret.to_account_info(), &ctx.accounts.system_program, 0)?;
        let mut ss = ctx.accounts.season_secret.load_init()?;
        ss.magic = SSECRET_MAGIC;
        ss.season = season;
        Ok(())
    }

    /// Delegate one of the program's PDAs to the TEE validator. `kind` (K_*) selects the account, its seeds and who
    /// may sign: Player / RunSecret / Builds = their owner (the seeds hold the signer's key); SeasonSecret = the season admin;
    /// RunIndex / Ranking = any payer (as before the merge). Wrong seeds for the given account fail the
    /// delegation CPI (the PDA cannot sign), so the account cannot be swapped.
    pub fn delegate(ctx: Context<Delegate>, kind: u8, season: u32, shard: u16) -> Result<()> {
        let a = &ctx.accounts;
        let (s, sh, signer) = (season.to_le_bytes(), shard.to_le_bytes(), a.payer.key());
        check_kind_signer(kind, a.season_acc.as_deref(), a.config.as_deref(), season, &signer)?;
        let (seeds, n) = kind_seeds(kind, &s, &sh, &signer)?;
        let v = a.validator.as_ref().map(|v| v.key());
        a.delegate_pda(&a.payer, &seeds[..n], DelegateConfig { validator: v, ..Default::default() })?;
        Ok(())
    }

    /// Claim a season reward on Solana with the proof the TEE gave the player (any time after the root is
    /// published; one-shot per player per season).
    pub fn claim_reward(ctx: Context<ClaimReward>, season: u32, rank: u8, reward: u32, proof: [[u8; 32]; LB_DEPTH]) -> Result<()> {
        let r = ctx.accounts.ranking.load()?;
        require!(r.magic == RANK_MAGIC && r.season == season && r.closed == 1 && r.published == 1, GameError::BadStatus);
        let owner = ctx.accounts.owner.key();
        let mut h = leaf(season, rank, &owner, reward);
        let mut idx = rank as usize;
        for sib in proof.iter() {
            h = if idx & 1 == 0 { hashv(&[&h[..], &sib[..]]).to_bytes() } else { hashv(&[&sib[..], &h[..]]).to_bytes() };
            idx >>= 1;
        }
        require!(h == r.root, GameError::BadProof);
        let rc = &mut ctx.accounts.receipt;
        rc.owner = owner;
        rc.season = season;
        rc.rank = rank;
        rc.reward = reward;
        let w = &mut ctx.accounts.wallet;
        w.owner = owner;
        w.currency = w.currency.saturating_add(reward as u64);
        Ok(())
    }

    // ======================= TEE: permissions =======================

    /// Owner approves a session key (the browser's) until `expiry` (at most MAX_SESSION from now).
    pub fn set_session(ctx: Context<OwnerOnly>, key: Pubkey, expiry: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expiry > now && expiry <= now + MAX_SESSION && key != Pubkey::default(), GameError::BadTime);
        let mut pl = owner_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        pl.session_key = key;
        pl.session_expiry = expiry;
        Ok(())
    }

    /// Owner revokes the session key immediately.
    pub fn revoke_session(ctx: Context<OwnerOnly>) -> Result<()> {
        let mut pl = owner_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        pl.session_key = Pubkey::default();
        pl.session_expiry = 0;
        Ok(())
    }
    /// The TEE permission of one of the program's PDAs (`kind` and signer rules as in `delegate`):
    /// - Player: private to its owner + the current session key (create, or update after a new session)
    /// - RunSecret / SeasonSecret: NO members, so no RPC caller (player, session key, admin) can read it; marks the
    ///   account private (begin_run / set_season_secret require it)
    /// - Builds / RunIndex / Ranking: public, created once
    pub fn set_permission(ctx: Context<SetPermission>, kind: u8, season: u32, shard: u16) -> Result<()> {
        let a = &ctx.accounts;
        let (s, sh, signer) = (season.to_le_bytes(), shard.to_le_bytes(), a.payer.key());
        check_kind_signer(kind, a.season_acc.as_deref(), a.config.as_deref(), season, &signer)?;
        let (seeds, n) = kind_seeds(kind, &s, &sh, &signer)?;
        let (pda, bump) = Pubkey::find_program_address(&seeds[..n], &crate::ID);
        let acc = a.target.to_account_info();
        require_keys_eq!(pda, acc.key(), GameError::BadAccount);
        let b = [bump];
        let mut full: [&[u8]; 4] = [&[]; 4];
        full[..n].copy_from_slice(&seeds[..n]);
        full[n] = &b;
        let signer_seeds = &full[..n + 1];
        // a permission made on the TEE holds no lamports (its rent is ephemeral), only data: checking lamports alone
        // took it for missing, so a second set_permission (a key renewal, a returning wallet's Profile in a new season)
        // tried to create it again and failed (devnet 2026-12-04)
        let exists = a.permission.lamports() > 0 || !a.permission.data_is_empty();
        let cpi = |members: Vec<Member>| permission_cpi(&acc, &a.permission, &a.permission_program, &a.ephemeral_vault, &a.magic_program, members, signer_seeds, true);
        match kind {
            K_MONUMENT => {
                // public: no members, not private (everyone reads the community total)
                view_mut::<Monument>(&acc)?;
                if !exists {
                    permission_cpi(&acc, &a.permission, &a.permission_program, &a.ephemeral_vault, &a.magic_program, vec![], signer_seeds, false)?;
                }
            }
            K_PLAYER | K_PROFILE | K_TOWER => {
                let session = if kind == K_PLAYER {
                    let pl = view_mut::<Player>(&acc)?;
                    require_keys_eq!(pl.owner, signer, GameError::NotOwner);
                    pl.session_key
                } else if kind == K_TOWER {
                    let t = view_mut::<Tower>(&acc)?;
                    require_keys_eq!(t.owner, signer, GameError::NotOwner);
                    t.session_key
                } else {
                    let p = view_mut::<Profile>(&acc)?;
                    require_keys_eq!(p.owner, signer, GameError::NotOwner);
                    p.session_key
                };
                let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
                let mut members = vec![Member { flags, pubkey: signer }];
                if session != Pubkey::default() {
                    members.push(Member { flags, pubkey: session });
                }
                if !exists {
                    return cpi(members);
                }
                UpdateEphemeralPermissionCpi {
                    payer: acc.clone(),
                    permissioned_account: acc.clone(),
                    permission: a.permission.to_account_info(),
                    vault: a.ephemeral_vault.to_account_info(),
                    magic_program: a.magic_program.to_account_info(),
                    permission_program: a.permission_program.to_account_info(),
                    authority: acc.clone(),
                    authority_is_signer: false,
                    args: EphemeralMembersArgs { is_private: true, members },
                }
                .invoke_signed(&[signer_seeds])?;
            }
            // public (everyone reads them): the Tower board, the market shards, and (owner 2026-12-04) the wallets' Builds and
            // their index, which only ever hold finished runs, and the live ranking (board.rs)
            K_TBOARD | K_MARKET | K_BUILDS | K_RUNS | K_RANKING => {
                match kind {
                    K_TBOARD => drop(view_mut::<TowerBoard>(&acc)?),
                    K_MARKET => drop(view_mut::<MarketShard>(&acc)?),
                    K_BUILDS => drop(view_mut::<Builds>(&acc)?),
                    K_RUNS => drop(view_mut::<RunIndex>(&acc)?),
                    _ => drop(view_mut::<Ranking>(&acc)?),
                }
                if !exists {
                    permission_cpi(&acc, &a.permission, &a.permission_program, &a.ephemeral_vault, &a.magic_program, vec![], signer_seeds, false)?;
                }
            }
            // a Tower fight slice: private with NO members (nobody reads a fight mid-way)
            K_TSLICE => {
                require_keys_eq!(*acc.owner, crate::ID, GameError::BadAccount);
                require!(acc.data_len() == SLICE_SIZE, GameError::BadAccount);
                if !exists {
                    cpi(vec![])?;
                }
            }
            K_SECRET | K_SEASON_SECRET => {
                // typed check first (owner + discriminator), then the CPI, then the flag
                if kind == K_SECRET {
                    view_mut::<RunSecret>(&acc)?;
                } else {
                    view_mut::<SeasonSecret>(&acc)?;
                }
                if !exists {
                    cpi(vec![])?;
                }
                if kind == K_SECRET {
                    view_mut::<RunSecret>(&acc)?.private = 1;
                } else {
                    view_mut::<SeasonSecret>(&acc)?.private = 1;
                }
            }
            _ => return err!(GameError::BadAccount),
        }
        Ok(())
    }

    // ======================= TEE: gameplay =======================

    /// The season secret (admin, on the TEE, once): must match the commitment published at `init_season`.
    pub fn set_season_secret(ctx: Context<SetSeasonSecret>, secret: [u8; 32]) -> Result<()> {
        check_setup(&ctx.accounts.config, &ctx.accounts.season, &ctx.accounts.admin.key(), true)?;
        let mut ss = ctx.accounts.season_secret.load_mut()?;
        require!(ss.magic == SSECRET_MAGIC && ss.season == ctx.accounts.season.id && ss.set == 0, GameError::BadStatus);
        require!(ss.private == 1 || cfg!(feature = "local"), GameError::NotPrivate);
        require!(hashv(&[&secret[..]]).to_bytes() == ctx.accounts.season.secret_commit, GameError::BadCommit);
        ss.secret = secret;
        ss.set = 1;
        Ok(())
    }

    /// Start a Ranked run (costs the day's free run, else a ticket): ONE VRF request; nothing random is computed here
    /// (RANDOMNESS.md §2 step 1).
    pub fn begin_run(ctx: Context<BeginRun>) -> Result<()> {
        begin(ctx, false)
    }
    /// Start a Casual run: free and unlimited; the heroes come from the owned ones and today's rotation; less
    /// stardust; never on the leaderboard (farm.ts startCasual, run.ts offerFor). Same accounts as begin_run.
    pub fn begin_casual(ctx: Context<BeginRun>) -> Result<()> {
        begin(ctx, true)
    }
    /// Start a Moon Sprint (rules.ts: the 5-win run): a Casual run in every other way (free, owned / rotation heroes,
    /// Casual stardust from the Sprint table, never on the leaderboard), with the Sprint rules and Sprint opponents.
    pub fn begin_sprint(ctx: Context<BeginRun>) -> Result<()> {
        begin_rules(ctx, true, RULES_SPRINT)
    }

    /// The guided first run (features/tutorial/guide.ts): a Casual Classic run with no Daily Event whose hero offer and
    /// day-1 shop come from `seed`, the seed the guide picked so every offered hero's first shop has a chaining pair
    /// that wins (off chain the client picks every Casual seed; here only this run's day 1 comes from it: every later
    /// roll still has its own VRF output, and the run secret is drawn as for any run). Its first fight is the training
    /// fight (routes/fight.ts tutorialOpponent). Once per wallet (the Profile's farm flag F_GUIDED, set here): a second
    /// one is refused with GuidedUsed, and the client starts a plain Casual run.
    pub fn begin_guided(ctx: Context<BeginRun>, seed: u32) -> Result<()> {
        begin_with(ctx, true, RULES_CLASSIC, Some(seed))
    }

    /// Leave a Casual hero offer without picking (to switch to Ranked): free, so it gives nothing back. A Ranked offer
    /// cannot be dropped (it was paid for; dropping it would let a ticket buy a second look at the heroes).
    pub fn drop_pick(ctx: Context<PlayerSeason>) -> Result<()> {
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        require!(pl.status == ST_PICK && pl.mode == MODE_CASUAL, GameError::BadStatus);
        pl.status = ST_IDLE;
        pl.choices = [0; 4];
        Ok(())
    }

    /// A VRF request that never came back (after VRF_TIMEOUT_SLOTS): ask again for the SAME run. Safe: the player
    /// never saw an output, so a re-request cannot be used to choose one.
    pub fn retry_vrf(ctx: Context<BeginRun>) -> Result<()> {
        let slot = Clock::get()?.slot;
        let (owner, run_no) = {
            let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
            let sx = ctx.accounts.run_secret.load()?;
            check_secret(&sx, &pl)?;
            require!(pl.status == ST_WAIT_VRF && sx.status == SEC_WAITING && sx.run_no == pl.run_no, GameError::BadStatus);
            require!(slot >= pl.vrf_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
            pl.vrf_slot = slot;
            (pl.owner, pl.run_no)
        };
        request_vrf(&ctx, owner, run_no)
    }

    /// VRF callback (signed by the VRF program's scoped identity for this program): derive the run secret, commit to
    /// it, offer the heroes (RANDOMNESS.md §2 step 2).
    /// `run_no` comes back as the request's callback argument: a late callback of an older run is refused.
    pub fn vrf_callback(ctx: Context<VrfCallback>, randomness: [u8; 32], run_no: u32) -> Result<()> {
        let mut pl = ctx.accounts.player.load_mut()?;
        let mut sx = ctx.accounts.run_secret.load_mut()?;
        let ss = ctx.accounts.season_secret.load()?;
        require!(run_no == pl.run_no, GameError::StaleCallback);
        fulfill(&mut pl, &mut sx, &ss, &*ctx.accounts.runs.load()?, &randomness)
    }

    /// LOCAL VALIDATOR ONLY (feature "local", never deployed): test resources for a wallet, so the local e2e can reach
    /// what takes days of play (crafting, Crack, the market): stardust, wood / ore / crystal, weekly (tradable)
    /// Moonstone and, if `grade` is 0 (D) or 1 (C), one Seal of `line` / `roll`. The season's admin signs.
    #[cfg(feature = "local")]
    pub fn local_grant(ctx: Context<LocalGrant>, stardust: u32, res: [u32; 3], moon: u8, line: u8, grade: u8, roll: u8) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        let now = town::now_ms()?;
        let mut t = ctx.accounts.tower.load_mut()?;
        let mut p = ctx.accounts.profile.load_mut()?;
        town::check_profile_of(&p, &t.owner)?;
        p.stardust += stardust as i64;
        let mut f = mochi_engine::farm::Farm::from_bytes(&p.farm);
        for (k, n) in res.iter().enumerate() {
            f.res[k] += *n as i64;
        }
        p.farm = *f.as_bytes();
        if moon > 0 {
            store::grant_moonstone(&mut t.store, moon, true, now);
        }
        if grade <= 1 {
            store::add_seal(&mut t.store, line, grade, roll, 0, false)?;
        }
        Ok(())
    }

    /// LOCAL VALIDATOR ONLY (feature "local", never deployed): a hero's Save in the Hero Book from a given build, so
    /// the local e2e climbs the Tower with a team that clears floors (an Arena run's Save is a day-1 build). The
    /// season's admin signs.
    #[cfg(feature = "local")]
    pub fn local_save(ctx: Context<LocalGrant>, build: Vec<u8>) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        require!(build.len() == BUILD_BYTES && (build[0] as usize) < NH, GameError::BadArgs);
        let mut t = ctx.accounts.tower.load_mut()?;
        let at = build[0] as usize * climb::SAVE_BYTES;
        t.saves[at] = 1;
        t.saves[at + 1] = 10;
        t.saves[at + 2] = 0;
        t.saves[at + 3..at + climb::SAVE_BYTES].copy_from_slice(&build);
        t.pending[at] = 0;
        Ok(())
    }

    /// LOCAL VALIDATOR ONLY (feature "local", never deployed): the admin stands in for the VRF oracle.
    #[cfg(feature = "local")]
    pub fn local_vrf(ctx: Context<LocalVrf>, randomness: [u8; 32], run_no: u32) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        let mut pl = ctx.accounts.player.load_mut()?;
        let mut sx = ctx.accounts.run_secret.load_mut()?;
        let ss = ctx.accounts.season_secret.load()?;
        require!(run_no == pl.run_no, GameError::StaleCallback);
        fulfill(&mut pl, &mut sx, &ss, &*ctx.accounts.runs.load()?, &randomness)
    }

    /// Pick one of the offered heroes; the run starts (run.ts newRun with the secret).
    pub fn pick_hero(ctx: Context<PlayerSeason>, choice: u8) -> Result<()> {
        season_active(&ctx.accounts.season)?;
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let sx = ctx.accounts.run_secret.load()?;
        require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
        check_secret(&sx, &pl)?;
        require!(pl.status == ST_PICK && (choice as usize) < 3 && sx.status == SEC_SET && sx.run_no == pl.run_no, GameError::BadStatus);
        let hero = pl.choices[choice as usize];
        // a Casual offer with fewer usable heroes than places leaves an empty place
        require!((hero as u32) < mochi_engine::data::N_HEROES, GameError::BadArgs);
        start_run(&mut pl, hero, sx.rs);
        // the moonlit (shiny) roll (routes/farm.ts startRunGate): once per run, at most SHINY_ROLLS_PER_DAY a day,
        // 1 in 1024, from the run's private secret. The wallet's Profile comes as the first remaining account (the
        // town's day counter and its moonlit heroes); choices[3] = 1 marks this run's hero moonlit. It is required:
        // left out, the roll would rest on the TEE's empty simulation to keep the 5-a-day cap.
        pl.choices[3] = 0;
        {
            let acc = ctx.remaining_accounts.first().ok_or(GameError::BadAccount)?;
            let mut p = view_mut::<Profile>(acc)?;
            town::check_profile_of(&p, &pl.owner)?;
            let now = town::now_ms()?;
            let mut f = mochi_engine::farm::Farm::from_bytes(&p.farm);
            f.roll_day(now);
            if (f.shiny_rolls as i64) < mochi_engine::farm_data::SHINY_ROLLS_PER_DAY {
                f.shiny_rolls += 1;
                let h = hashv(&[&b"mochi-shiny"[..], &sx.secret[..], &pl.run_no.to_le_bytes()[..]]).to_bytes();
                if u32_of(&h) % 1024 == 0 {
                    f.shinies |= 1 << hero;
                    pl.choices[3] = 1;
                    // the town feed (routes/farm.ts feedPush 'shiny'): the season's Monument, when it is passed
                    // second (a client that leaves it out still gets its moonlit hero, only the feed misses it)
                    if let Some(m) = ctx.remaining_accounts.get(1) {
                        if let Ok(mut m) = view_mut::<town::Monument>(m) {
                            if m.season == ctx.accounts.season.id {
                                town::feed_push(&mut m, pl.owner, town::FEED_SHINY, hero, now);
                            }
                        }
                    }
                }
                p.farm = *f.as_bytes();
            }
        }
        Ok(())
    }

    /// One DETERMINISTIC action (buy, sell, move, lock, slot, pick relic, concede), phase-guarded, one transaction.
    /// Actions with a random outcome go through `request_action` + the VRF callback `apply_random`.
    pub fn act(ctx: Context<PlayerSeason>, code: u8, a: i8, b: i8) -> Result<()> {
        season_active(&ctx.accounts.season)?;
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let sx = ctx.accounts.run_secret.load()?;
        require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
        check_secret(&sx, &pl)?;
        require!(pl.status == ST_RUN && sx.status == SEC_SET, GameError::BadStatus);
        require!(pl.pend_state == PEND_NONE, GameError::Pending);
        require!(is_deterministic(code), GameError::NeedsRequest);
        require!(apply(run_mut(&mut pl), code, a as i64, b as i64, sx.rs), GameError::Rejected);
        after_actions(&mut pl);
        Ok(())
    }

    /// Up to MAX_BATCH actions (3 bytes each: code, a, b), applied in order, each validated against the state left
    /// by the previous one. All-or-nothing: the state is changed on a copy and written back only if all pass.
    pub fn act_batch(ctx: Context<PlayerSeason>, actions: Vec<u8>) -> Result<()> {
        season_active(&ctx.accounts.season)?;
        require!(actions.len() % 3 == 0 && !actions.is_empty() && actions.len() / 3 <= MAX_BATCH, GameError::BatchSize);
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let sx = ctx.accounts.run_secret.load()?;
        require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
        check_secret(&sx, &pl)?;
        require!(pl.status == ST_RUN && sx.status == SEC_SET, GameError::BadStatus);
        require!(pl.pend_state == PEND_NONE, GameError::Pending);
        let mut s = *run_mut(&mut pl);
        let n = actions.len() / 3;
        for (i, x) in actions.chunks_exact(3).enumerate() {
            if !is_deterministic(x[0]) || !apply(&mut s, x[0], x[1] as i8 as i64, x[2] as i8 as i64, sx.rs) {
                msg!("batch: action {} rejected", i);
                return err!(GameError::Rejected);
            }
            if s.phase == PHASE_WON || s.phase == PHASE_DEAD {
                require!(i + 1 == n, GameError::Rejected);
            }
        }
        *run_mut(&mut pl) = s;
        after_actions(&mut pl);
        Ok(())
    }

    /// REQUEST (step 1 of 2) of an action with a random outcome: fight (code 10), shop reroll (3), wish (6), last
    /// chance (7), place the last chance's mark (8), relic reroll (12). The action is checked against the current
    /// state and COMMITTED (pending): no other action, no second request, no cancel until it is applied. Nothing random
    /// is computed here, so simulating this transaction reveals nothing (RANDOMNESS.md §3).
    pub fn request_action(ctx: Context<RequestAction>, code: u8, a: i8, b: i8) -> Result<()> {
        season_active(&ctx.accounts.season)?;
        let slot = Clock::get()?.slot;
        let (owner, req) = {
            let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
            let sx = ctx.accounts.run_secret.load()?;
            require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
            check_secret(&sx, &pl)?;
            arena::check_runs(&*ctx.accounts.runs.load()?, pl.season, run_mut(&mut pl).rules())?;
            if code == CODE_FIGHT {
                // the request names the accounts its callback gets: exactly the wallets rolled for this fight
                arena::check_cands(&pl.cand[..pl.cand_n as usize], ctx.remaining_accounts, pl.season)?;
            }
            require!(pl.status == ST_RUN && sx.status == SEC_SET, GameError::BadStatus);
            require!(pl.pend_state == PEND_NONE, GameError::Pending);
            require!(!is_deterministic(code) && (code == CODE_FIGHT || RANDOM_CODES.contains(&code)), GameError::BadAction);
            // the action must be legal now; legality never depends on the roll, so a dry run with any seed decides it
            let mut dry = *run_mut(&mut pl);
            let ok = if code == CODE_FIGHT { dry.phase == PHASE_SHOP } else { apply(&mut dry, code, a as i64, b as i64, 0) };
            require!(ok, GameError::Rejected);
            // keep room in the randomness log for the fights of the run
            let room = if code == CODE_FIGHT { RAND_LOG } else { RAND_LOG - RAND_FIGHT_RESERVE };
            require!((pl.rand_n as usize) < room, GameError::LogFull);
            pl.pend_req += 1;
            pl.pend_code = code;
            pl.pend_a = a as u8;
            pl.pend_b = b as u8;
            pl.pend_state = PEND_WAIT;
            pl.pend_slot = slot;
            (pl.owner, pl.pend_req)
        };
        request_act_vrf(&ctx, ctx.remaining_accounts, owner, req)
    }

    /// The pending request's VRF answer never came (after VRF_TIMEOUT_SLOTS): ask again for the SAME action. The
    /// action can't be changed or cancelled, and the first answer was never seen, so this can't pick an outcome.
    pub fn retry_request(ctx: Context<RequestAction>) -> Result<()> {
        let slot = Clock::get()?.slot;
        let (owner, req) = {
            let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
            let sx = ctx.accounts.run_secret.load()?;
            check_secret(&sx, &pl)?;
            require!(pl.pend_state == PEND_WAIT, GameError::BadStatus);
            require!(slot >= pl.pend_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
            arena::check_runs(&*ctx.accounts.runs.load()?, pl.season, run_mut(&mut pl).rules())?;
            if pl.pend_code == CODE_FIGHT {
                arena::check_cands(&pl.cand[..pl.cand_n as usize], ctx.remaining_accounts, pl.season)?;
            }
            pl.pend_slot = slot;
            (pl.owner, pl.pend_req)
        };
        request_act_vrf(&ctx, ctx.remaining_accounts, owner, req)
    }

    /// APPLY (step 2 of 2), the VRF callback: the roll uses randomness that did not exist when the request was sent.
    /// Processed once: the pending request is cleared before the action runs; a duplicate or late callback (another
    /// `req`) is refused.
    pub fn apply_random(ctx: Context<ApplyRandom>, randomness: [u8; 32], req: u32) -> Result<()> {
        let a = &ctx.accounts;
        do_apply(&a.player, &a.run_secret, &a.runs, ctx.remaining_accounts, &randomness, req)
    }

    /// LOCAL VALIDATOR ONLY (feature "local"): the admin stands in for the VRF oracle.
    #[cfg(feature = "local")]
    pub fn local_apply(ctx: Context<LocalApply>, randomness: [u8; 32], req: u32) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        let a = &ctx.accounts;
        do_apply(&a.player, &a.run_secret, &a.runs, ctx.remaining_accounts, &randomness, req)
    }

    /// After a concede: archive the run's ghost (final build included) and update the ranking. Optional first
    /// remaining account: the owner's Tower, whose Hero Book gets the run's build (climb::book_run).
    pub fn finish_run(ctx: Context<Fight>) -> Result<()> {
        let slot = Clock::get()?.slot;
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let mut sx = ctx.accounts.run_secret.load_mut()?;
        let mut mine = ctx.accounts.builds.load_mut()?;
        let (mut classic, mut sprint_ix) = (ctx.accounts.runs.load_mut()?, ctx.accounts.runs_sprint.load_mut()?);
        let mut rk = ctx.accounts.ranking.load_mut()?;
        let mut prof = ctx.accounts.profile.load_mut()?;
        require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
        arena::check_builds(&mine, pl.season, &pl.owner)?;
        arena::check_runs(&classic, pl.season, RULES_CLASSIC)?;
        arena::check_runs(&sprint_ix, pl.season, RULES_SPRINT)?;
        require!(rk.magic == RANK_MAGIC && rk.season == pl.season, GameError::BadAccount);
        town::check_profile_of(&prof, &pl.owner)?;
        check_secret(&sx, &pl)?;
        require!(pl.status == ST_ENDED && pl.pend_state == PEND_NONE, GameError::BadStatus);
        let (build, wins, losses, sprint) = {
            let run = run_mut(&mut pl);
            (build_bytes(&run.to_build()), run.wins as i64, run.losses as i64, run.sprint())
        };
        let (own, other) = if sprint { (&mut *sprint_ix, &mut *classic) } else { (&mut *classic, &mut *sprint_ix) };
        archive(&mut pl, &mut sx, &mut mine, own, other, &mut rk, &mut prof, slot)?;
        // remaining accounts: the Builds of wallets this run fought ghosts of (their defense results),
        // then optionally the owner's Tower
        let tower = post_defense_accounts(&mut pl, ctx.remaining_accounts)?;
        if let Some(tower) = tower {
            // the store's Seal offer rolls: from the run's VRF secret (fixed when the run began, read by nobody)
            let h = hashv(&[&b"mochi-seal"[..], &pl.revealed_secret[..], &pl.revealed_vrf[..], &pl.revealed_run.to_le_bytes()[..]]).to_bytes();
            let rnd = [u32::from_le_bytes(h[..4].try_into().unwrap()), u32::from_le_bytes(h[4..8].try_into().unwrap())];
            climb::book_run(tower, &pl.owner, &prof, &build, wins, losses, sprint, rnd, town::now_ms()?)?;
        }
        Ok(())
    }

    /// The defense results of the last run's fights that finish_run could not write (those wallets' Builds did not fit its
    /// transaction): the remaining accounts are those Builds (writable). Owner or session key. The next run can't begin
    /// until every one is written (`DefensePending`).
    pub fn post_defense(ctx: Context<PostDefense>) -> Result<()> {
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        require!(pl.magic == PLAYER_MAGIC && pl.layout == LAYOUT, GameError::BadLayout);
        require!(pl.status == ST_IDLE && pl.vs_post != 0, GameError::BadStatus);
        let before = pl.vs_post;
        post_defense_accounts(&mut pl, ctx.remaining_accounts)?;
        require!(pl.vs_post != before, GameError::WrongOpponent);
        Ok(())
    }

    // ======================= TEE: season end (permissionless after end_ts) =======================

    /// Freeze the ranking and build the Merkle root of (rank, player, reward).
    pub fn close_season(ctx: Context<CloseSeason>, _season: u32) -> Result<()> {
        let sv = season_over(&ctx.accounts.season)?;
        let mut r = ctx.accounts.ranking.load_mut()?;
        require!(r.magic == RANK_MAGIC && r.season == sv.id && r.closed == 0, GameError::BadStatus);
        let leaves = leaves_of(&r);
        r.root = merkle(&leaves);
        r.closed = 1;
        Ok(())
    }

    /// Give one ranked player their (rank, reward, proof), in their own private account.
    pub fn issue_proof(ctx: Context<IssueProof>, _season: u32) -> Result<()> {
        let mut r = ctx.accounts.ranking.load_mut()?;
        let mut pl = ctx.accounts.player.load_mut()?;
        require!(r.magic == RANK_MAGIC && r.season == pl.season && r.closed == 1 && r.published == 0, GameError::BadStatus);
        let n = r.used as usize;
        let rank = r.entries[..n].iter().position(|e| e.player == pl.owner).ok_or(GameError::NotRanked)?;
        let leaves = leaves_of(&r);
        pl.claim_rank = rank as u8;
        pl.claim_reward = REWARDS[rank];
        let proof = proof_of(&leaves, rank);
        for (k, p) in proof.iter().enumerate() {
            pl.claim_proof[k * 32..(k + 1) * 32].copy_from_slice(p);
        }
        pl.claim_ready = 1;
        if r.entries[rank].issued == 0 {
            r.entries[rank].issued = 1;
            r.issued += 1;
        }
        Ok(())
    }

    /// Player's season end: a run still going is cancelled (no ghost, no score), secrets are scrubbed BEFORE the
    /// commit (the committed copy is public), then commit + undelegate.
    pub fn finalize_player(ctx: Context<FinalizePlayer>, _season: u32) -> Result<()> {
        let sv = season_over(&ctx.accounts.season)?;
        {
            let mut pl = ctx.accounts.player.load_mut()?;
            require!(pl.magic == PLAYER_MAGIC && pl.season == sv.id, GameError::BadAccount);
            let mut sx = ctx.accounts.run_secret.load_mut()?;
            check_secret(&sx, &pl)?;
            // the committed copies are public: no secret, no unfinished run state leaves the TEE
            sx.secret = [0; 32];
            sx.vrf = [0; 32];
            sx.rs = 0;
            sx.status = SEC_NONE;
            pl.seen = 0;
            pl.look_seed = 0;
            pl.secret_commit = [0; 32];
            pl.choices = [0; 4];
            pl.run = [0; RUN_STATE_SIZE];
            pl.prev = [0; BUILD_BYTES];
            pl.journal = [0; JOURNAL_MAX];
            pl.journal_len = 0;
            pl.last_opp = [0; BUILD_BYTES];
            pl.last_seed = 0;
            pl.claim_proof = [0; 32 * LB_DEPTH];
            pl.claim_ready = 0;
            // the season is over: defense results not yet written are dropped with it
            pl.vs_post = 0;
            pl.status = ST_FINAL;
            // the wallet's ghosts go with the season
            let mut b = ctx.accounts.builds.load_mut()?;
            arena::check_builds(&b, pl.season, &pl.owner)?;
            b.ghosts = [0; GHOST_SET];
            b.def = [DefEntry::default(); DEF_LOG];
        }
        let a = &ctx.accounts;
        commit_undelegate(a.payer.to_account_info(), a.magic_context.to_account_info(), &a.magic_program.to_account_info(), &[a.player.to_account_info(), a.run_secret.to_account_info(), a.builds.to_account_info()])
    }

    /// After every ranked player got their proof: scrub the ranking, publish only the root.
    pub fn publish_root(ctx: Context<PublishRoot>, _season: u32) -> Result<()> {
        {
            let mut r = ctx.accounts.ranking.load_mut()?;
            require!(r.magic == RANK_MAGIC && r.closed == 1 && r.published == 0 && r.issued >= r.used, GameError::BadStatus);
            r.entries = bytemuck::Zeroable::zeroed();
            r.published = 1;
        }
        let a = &ctx.accounts;
        commit_undelegate(a.payer.to_account_info(), a.magic_context.to_account_info(), &a.magic_program.to_account_info(), &[a.ranking.to_account_info()])
    }

    /// Empty an index of the ended season, then commit + undelegate it.
    pub fn clear_runs(ctx: Context<ClearRuns>, _season: u32, _rules: u16) -> Result<()> {
        let sv = season_over(&ctx.accounts.season)?;
        {
            let mut x = ctx.accounts.runs.load_mut()?;
            require!(x.magic == arena::RUNS_MAGIC && x.season == sv.id, GameError::BadAccount);
            x.count = [0; arena::RUN_DAYS];
            x.refs = bytemuck::Zeroable::zeroed();
        }
        let a = &ctx.accounts;
        commit_undelegate(a.payer.to_account_info(), a.magic_context.to_account_info(), &a.magic_program.to_account_info(), &[a.runs.to_account_info()])
    }

    /// Solana, after `finalize_player`: close the player's season accounts (Player, RunSecret, Builds) and give everything
    /// they hold (their rent, and what is left of the TEE permission prefund) back to the owner who paid it. Anyone may
    /// send it (the lamports can only go to the owner in the accounts' seeds), so the operator can sweep for players
    /// who don't come back; the player can too, when they join a later season. Nothing needs the accounts any more:
    /// a FINAL Player is scrubbed (finalize_player), the reward claim reads only the published Ranking root, and the
    /// public board / Scout / replays never read it. A second close finds no account and fails; `init_player`
    /// refuses an ended season, so a closed season account cannot be made again.
    pub fn close_player(ctx: Context<ClosePlayer>, season: u32) -> Result<()> {
        let pl = ctx.accounts.player.load()?;
        require!(pl.magic == PLAYER_MAGIC && pl.season == season && pl.owner == ctx.accounts.owner.key(), GameError::BadAccount);
        require!(pl.status == ST_FINAL, GameError::BadStatus);
        check_secret(&*ctx.accounts.run_secret.load()?, &pl)?;
        arena::check_builds(&*ctx.accounts.builds.load()?, season, &pl.owner)?;
        Ok(())
    }

    // ======================= the town (town.rs): one lasting Profile per wallet =======================

    /// Create the wallet's Profile on Solana (once, for good; the player pays its rent + the TEE permission's).
    /// The name for the public leaderboard (owner or session key, on the TEE; UTF-8, at most 48 bytes). Kept in the
    /// private Player; `finish_run` copies it to the Ranking row when the run makes the board.
    /// The board name for this season: the wallet's claimed "name#TAG" (claim_name), copied from its PlayerName.
    /// The player cannot put any other name on the board.
    pub fn set_name(ctx: Context<SetName>) -> Result<()> {
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let n = &ctx.accounts.pname;
        require_keys_eq!(n.owner, pl.owner, GameError::NotOwner);
        let (name, len) = board::tagged(&n.name[..(n.len as usize).min(board::NAME_BASE_MAX)], n.tag);
        pl.name = name;
        pl.name_len = len;
        Ok(())
    }

    /// A wallet's name, once (on Solana, public): "name#TAG" with a #tag 0001-FFFF that no other player has with the
    /// same name. The NameClaim ["name", name_key(name), tag] is the proof: a taken name#tag cannot be made again
    /// (the client then picks another tag). Paid by the owner (two small accounts' rent).
    pub fn claim_name(ctx: Context<ClaimName>, name: Vec<u8>, tag: u16, key: [u8; 32]) -> Result<()> {
        require!(tag != 0 && board::check_base_name(&name) && key == board::name_key(&name), GameError::BadArgs);
        let owner = ctx.accounts.owner.key();
        let p = &mut ctx.accounts.pname;
        p.owner = owner;
        p.tag = tag;
        p.len = name.len() as u8;
        p.name[..name.len()].copy_from_slice(&name);
        ctx.accounts.claim.owner = owner;
        Ok(())
    }

    pub fn init_profile(ctx: Context<InitProfile>) -> Result<()> {
        town::do_init_profile(ctx)
    }
    /// A season's monument (on Solana; delegated with a PUBLIC permission: everyone sees the community total).
    pub fn init_monument(ctx: Context<InitMonument>, season: u32) -> Result<()> {
        town::do_init_monument(ctx, season)
    }
    /// Owner approves a session key for the town (as `set_session` for a season's Player).
    pub fn set_profile_session(ctx: Context<ProfileOwner>, key: Pubkey, expiry: i64) -> Result<()> {
        town::do_set_profile_session(ctx, key, expiry)
    }
    pub fn revoke_profile_session(ctx: Context<ProfileOwner>) -> Result<()> {
        town::do_revoke_profile_session(ctx)
    }
    /// A town visit without a roll (send, craft, unlock, pour, repair, wear, incubate, build), all-or-nothing.
    /// TEE, owner or session key: one Moon Duel (a saved build of mine against another player's) or a rematch of a
    /// lost defense result (duel.rs)
    pub fn duel_roll(ctx: Context<DuelRoll>, slot: u8) -> Result<()> {
        duel::do_duel_roll(ctx, slot)
    }
    /// fight it (duel.rs)
    pub fn duel(ctx: Context<Duel>, kind: u8, arg: u16) -> Result<()> {
        duel::do_duel(ctx, kind, arg)
    }
    /// TEE, owner or session key: claim today's Moon Gift (the daily track) into the Profile
    pub fn daily_claim(ctx: Context<DailyClaim>) -> Result<()> {
        town::do_daily_claim(ctx)
    }
    pub fn farm_act(ctx: Context<FarmAct>, ops: Vec<u8>) -> Result<()> {
        town::do_farm_act(ctx, ops)
    }
    /// A town visit with a roll (collect, recall, upgrade, hatch; the season turn): fixed now, applied by `farm_apply`.
    pub fn farm_request(ctx: Context<FarmRequest>, ops: Vec<u8>) -> Result<()> {
        town::do_farm_request(ctx, ops)
    }
    pub fn retry_farm_request(ctx: Context<FarmRequest>) -> Result<()> {
        town::do_retry_farm_request(ctx)
    }
    /// VRF callback of `farm_request`.
    pub fn farm_apply(ctx: Context<FarmApply>, randomness: [u8; 32], req: u32) -> Result<()> {
        let a = &ctx.accounts;
        town::do_farm_apply(&a.profile, &a.season, &a.monument, &a.prev_monument.to_account_info(), &randomness, req)
    }
    /// LOCAL VALIDATOR ONLY (feature "local"): the admin stands in for the VRF oracle.
    #[cfg(feature = "local")]
    pub fn local_farm_apply(ctx: Context<LocalFarmApply>, randomness: [u8; 32], req: u32) -> Result<()> {
        let a = &ctx.accounts;
        require_keys_eq!(a.season.admin, a.admin.key(), GameError::NotOwner);
        town::do_farm_apply(&a.profile, &a.season, &a.monument, &a.prev_monument.to_account_info(), &randomness, req)
    }

    // ======================= the Tower (src/climb.rs) =======================

    /// Solana, owner: the wallet's Tower (Hero Book, climbs) + its 3 fight slices (once, for good)
    pub fn init_tower(ctx: Context<InitTower>) -> Result<()> {
        climb::do_init_tower(ctx)
    }
    /// Solana, owner: the Tower's 3 fight slices, before the first counted climb (idempotent: makes the missing ones)
    pub fn init_tower_slices(ctx: Context<InitTowerSlices>) -> Result<()> {
        climb::do_init_tower_slices(ctx)
    }
    /// Solana, any payer: a season's public Tower board
    pub fn init_tower_board(ctx: Context<InitTowerBoard>, season: u32) -> Result<()> {
        climb::do_init_board(ctx, season)
    }
    /// owner: approve a session key for the Tower (as set_profile_session)
    pub fn set_tower_session(ctx: Context<TowerOwner>, key: Pubkey, expiry: i64) -> Result<()> {
        climb::do_set_tower_session(ctx, key, expiry)
    }
    /// owner: forget the Tower's session key at once (log out sends it with revoke_session / revoke_profile_session)
    pub fn revoke_tower_session(ctx: Context<TowerOwner>) -> Result<()> {
        climb::do_revoke_tower_session(ctx)
    }
    /// TEE, owner or session key: lock a team (with its worn Seals and Kit, the supply rule and the supplies taken)
    /// for a counted climb (spends a banked climb) and ask the VRF for its seed
    pub fn tower_lock(ctx: Context<TowerLock>, heroes: [u8; 3], rule: u8, ration: u8, spare: u8) -> Result<()> {
        climb::do_lock(ctx, heroes, rule, ration, spare)
    }
    pub fn retry_tower_seed(ctx: Context<TowerLock>) -> Result<()> {
        climb::do_retry_seed(ctx)
    }
    /// VRF callback of `tower_lock`
    pub fn tower_seed(ctx: Context<TowerSeed>, randomness: [u8; 32], climb_no: u32) -> Result<()> {
        climb::do_seed(&ctx.accounts.tower, &randomness, climb_no)
    }
    /// LOCAL VALIDATOR ONLY (feature "local"): the admin stands in for the VRF oracle.
    #[cfg(feature = "local")]
    pub fn local_tower_seed(ctx: Context<LocalTowerSeed>, randomness: [u8; 32], climb_no: u32) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        climb::do_seed(&ctx.accounts.tower, &randomness, climb_no)
    }
    // ======================= the account store (src/store.rs) and the market (src/market.rs) =======================

    /// TEE, owner or session key: store ops (claim / discard / take a mail, keep / drop a Hero Book run, equip /
    /// unequip, glow, merge, dissolve, craft), all-or-nothing
    pub fn store_act(ctx: Context<StoreAct>, ops: Vec<u8>) -> Result<()> {
        store::do_store_act(ctx, ops)
    }
    /// TEE: one Crack step of a C Seal (paid now, rolled by the VRF callback `crack_apply`)
    /// TEE, owner or session key: the day's Overtime (working heroes who wear a Seal add their morning hours)
    pub fn overtime(ctx: Context<StoreAct>) -> Result<()> {
        store::do_overtime(ctx)
    }
    pub fn crack_request(ctx: Context<CrackRequest>, id: u16) -> Result<()> {
        store::do_crack_request(ctx, id)
    }
    pub fn retry_crack(ctx: Context<CrackRequest>) -> Result<()> {
        store::do_retry_crack(ctx)
    }
    pub fn crack_apply(ctx: Context<CrackApply>, randomness: [u8; 32], req: u32) -> Result<()> {
        let b = ctx.accounts.board.as_ref().map(|b| b.to_account_info());
        store::do_crack_apply(&ctx.accounts.tower, b.as_ref(), &randomness, req)
    }
    /// LOCAL VALIDATOR ONLY (feature "local"): the admin stands in for the VRF oracle.
    #[cfg(feature = "local")]
    pub fn local_crack_apply(ctx: Context<LocalCrackApply>, randomness: [u8; 32], req: u32) -> Result<()> {
        require_keys_eq!(ctx.accounts.season.admin, ctx.accounts.admin.key(), GameError::NotOwner);
        let b = ctx.accounts.board.as_ref().map(|b| b.to_account_info());
        store::do_crack_apply(&ctx.accounts.tower, b.as_ref(), &randomness, req)
    }
    /// Solana, any payer: a market shard (["market", shard], public; made once, for every season)
    pub fn init_market(ctx: Context<InitMarket>, shard: u16) -> Result<()> {
        market::do_init_market(ctx, shard)
    }
    /// TEE, owner or session key: list a tradable item (1 Moonstone, 2 Seal, 3 Kit) for `price` stardust
    pub fn market_list(ctx: Context<MarketSell>, kind: u8, id: u16, price: u32) -> Result<()> {
        market::do_list(ctx, kind, id, price)
    }
    /// TEE: take a listing back
    pub fn market_cancel(ctx: Context<MarketSell>, slot: u16, nonce: u32) -> Result<()> {
        market::do_cancel(ctx, slot, nonce)
    }
    /// TEE: buy a listing (at most `max` stardust); the seller's town gets the price less the 10% fee (burned)
    pub fn market_buy(ctx: Context<MarketBuy>, slot: u16, nonce: u32, max: u32) -> Result<()> {
        market::do_buy(ctx, slot, nonce, max)
    }

    /// TEE, owner or session key: play the climb on (floors, or a long fight in chunks); the last one pays it.
    /// `budget`: at most this many fight ticks in this transaction (the client halves it after a failed one)
    pub fn tower_play(ctx: Context<TowerPlay>, climb_no: u32, cursor: u32, budget: u32) -> Result<()> {
        climb::do_play(ctx, climb_no, cursor, budget)
    }

    // ---------------- bench only (feature "bench"): replay recorded runs exactly ----------------
    /// compute of matchmaking without seats (arena.rs): remaining accounts = `n` candidates' Builds. `roll` = 1: also roll
    /// the next fight's candidates from the index
    #[cfg(feature = "bench")]
    pub fn bench_match(ctx: Context<BenchMatch>, day: u8, seed: u64, roll: u8) -> Result<()> {
        let views = ctx.remaining_accounts.iter().map(AccountLoader::<arena::Builds>::try_from).collect::<Result<Vec<_>>>()?;
        let loaded = views.iter().map(|v| v.load()).collect::<Result<Vec<_>>>()?;
        let refs: Vec<&arena::Builds> = loaded.iter().map(|v| &**v).collect();
        let (me, mut seen, mut r) = (ctx.accounts.signer.key(), 0u64, seed | 1);
        let p = arena::pick(&refs, &me, RULES_CLASSIC, day, None, &mut seen, &mut r);
        require!(p.is_some() || refs.is_empty(), GameError::BadStatus);
        core::hint::black_box(&p);
        if roll == 1 {
            let mut out = [Pubkey::default(); arena::CANDS_MAX];
            let n = refs.len();
            let got = ctx.accounts.index.load()?.roll(day + 1, &me, r, &mut out[..n]);
            require!(got > 0, GameError::BadStatus);
            core::hint::black_box(&out);
        }
        Ok(())
    }
    /// compute and write contention of filing a finished run (arena::keep_run)
    #[cfg(feature = "bench")]
    pub fn bench_keep(ctx: Context<BenchKeep>, run_no: u32, end_day: u8, journal: Vec<u8>) -> Result<()> {
        let (mut b, mut own, mut other) = (ctx.accounts.builds.load_mut()?, ctx.accounts.index.load_mut()?, ctx.accounts.other.load_mut()?);
        arena::keep_run(&mut b, &mut own, &mut other, run_no, 0, end_day, &journal, RULES_CLASSIC);
        Ok(())
    }
    #[cfg(feature = "bench")]
    pub fn bench_begin(ctx: Context<PlayerSeason>, seed: u32, secret: u32, hero: u8) -> Result<()> {
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        require!(pl.status == ST_IDLE, GameError::BadStatus);
        let mut sx = ctx.accounts.run_secret.load_mut()?;
        pl.run_no += 1;
        sx.run_no = pl.run_no;
        sx.status = SEC_SET;
        sx.rs = secret;
        pl.look_seed = seed;
        start_run(&mut pl, hero, secret);
        Ok(())
    }
    #[cfg(feature = "bench")]
    pub fn bench_fight_vs(ctx: Context<Fight>, opp: [u8; BUILD_BYTES], seed: u32) -> Result<()> {
        season_active(&ctx.accounts.season)?;
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let sx = ctx.accounts.run_secret.load()?;
        require!(pl.status == ST_RUN && run_mut(&mut pl).phase == PHASE_SHOP, GameError::BadPhase);
        do_fight(&mut pl, &read_build(&opp), None, seed, sx.rs)?;
        Ok(())
    }
    /// compute of one Tower floor: the team (3 Build byte blocks) at full HP on floor `floor` (0-based) of the
    /// season's / day's floors
    #[cfg(feature = "bench")]
    /// `prof` = 1: also log the engine's compute profile of the fight (tower_fight PROF_* parts; adds the probes' own cost)
    /// `gear`: per hero [seal?, line, grade D, roll, late, mutated, Kit tier, Kit line]; `supply`: [rule, ration, heart]
    pub fn bench_tower(_ctx: Context<BenchSigner>, builds: [[u8; BUILD_BYTES]; 3], gear: [u8; 24], supply: [u8; 3], season: u32, day: u32, seed: u32, floor: u8, prof: u8) -> Result<()> {
        use mochi_engine::tower::*;
        #[cfg(feature = "cuprof")]
        use mochi_engine::tower_fight::{PROF_N, PROF_NAMES};
        let mut team = Team::default();
        for i in 0..3 {
            let g = &gear[i * 8..i * 8 + 8];
            team.heroes[i] = TowerHero {
                build: read_build(&builds[i]),
                seal: if g[0] == 1 { Some(TowerSeal { line: g[1], grade_d: g[2] == 1, roll: g[3] as i64, late: g[4] == 1, mutated: g[5] == 1 }) } else { None },
                kit_tier: g[6],
                kit_line: g[7],
            };
        }
        team.supply_rule = supply[0];
        team.ration = supply[1] as i64;
        team.spare_heart = supply[2] as i64;
        let floors = floors_for(season as u64, day as u64);
        let mut c = climb_start(&team, BAND_FULL);
        c.fought = if floor == 255 { 0 } else { floor };
        // floor 255 = everything but the fight (the baseline: the transaction's compute minus it is the floor's)
        if floor != 255 {
            #[cfg(not(feature = "cuprof"))]
            {
                let _ = prof;
                climb_floor(&team, &floors, seed, &mut c, 20, None);
            }
            #[cfg(feature = "cuprof")]
            let mut bp = BenchProf { cu: [0; PROF_N], n: [0; PROF_N] };
            #[cfg(feature = "cuprof")]
            climb_floor(&team, &floors, seed, &mut c, 20, if prof == 1 { Some(&mut bp) } else { None });
            #[cfg(feature = "cuprof")]
            if prof == 1 {
                let pair = bp.cu[20] / core::cmp::max(1, bp.n[20] as u64);
                for k in 0..PROF_N {
                    if bp.n[k] > 0 {
                        msg!("prof {}: {} CU in {} calls (net {})", PROF_NAMES[k], bp.cu[k], bp.n[k], bp.cu[k].saturating_sub(pair * bp.n[k] as u64));
                    }
                }
            }
            msg!("tower bench: F{} monster {} ticks {} cleared {}", floor + 1, floors[floor as usize].monster, c.last_ticks, c.last_cleared);
        }
        Ok(())
    }
}

#[cfg(feature = "bench")]
#[derive(Accounts)]
pub struct BenchMatch<'info> {
    pub signer: Signer<'info>,
    pub index: AccountLoader<'info, arena::RunIndex>,
}
#[cfg(feature = "bench")]
#[derive(Accounts)]
pub struct BenchKeep<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub builds: AccountLoader<'info, arena::Builds>,
    #[account(mut)]
    pub index: AccountLoader<'info, arena::RunIndex>,
    #[account(mut)]
    pub other: AccountLoader<'info, arena::RunIndex>,
}

#[cfg(feature = "cuprof")]
struct BenchProf {
    cu: [u64; mochi_engine::tower_fight::PROF_N],
    n: [u32; mochi_engine::tower_fight::PROF_N],
}
#[cfg(feature = "cuprof")]
fn bench_remaining_cu() -> u64 {
    #[cfg(target_os = "solana")]
    unsafe {
        solana_define_syscall::definitions::sol_remaining_compute_units()
    }
    #[cfg(not(target_os = "solana"))]
    0
}
#[cfg(feature = "cuprof")]
impl mochi_engine::tower_fight::TProbe for BenchProf {
    fn row(&mut self, _r: &[i64]) {}
    fn clock(&self) -> Option<fn() -> u64> {
        Some(bench_remaining_cu)
    }
    fn prof(&mut self, cu: &[u64; mochi_engine::tower_fight::PROF_N], n: &[u32; mochi_engine::tower_fight::PROF_N]) {
        self.cu = *cu;
        self.n = *n;
    }
}
#[cfg(feature = "bench")]
#[derive(Accounts)]
pub struct BenchSigner<'info> {
    pub signer: Signer<'info>,
}

// ======================= rules the chain adds =======================

/// Phase guard + strict validity, then the engine action (codes as engine/diff/run-gen.mts). Returns accepted.
/// `rs` = the run's secret roll seed (RunSecret.rs): every roll of the run comes from it.
fn apply(s: &mut RunState, code: u8, a: i64, b: i64, rs: u32) -> bool {
    let n = s.n as i64;
    let sec = Some(rs);
    let idx = |x: i64| if x < 0 { usize::MAX } else { x as usize };
    match code {
        0..=6 if s.phase != PHASE_SHOP => false,
        11 | 12 if s.phase != PHASE_RELIC => false,
        // b = branch of an upgrade: -1 = the card's own, 0 / 1 = the first / second next branch
        0 => {
            if b < -1 || b > 1 { return false; }
            s.buy(idx(a), if b < 0 { None } else { Some(b as usize) })
        }
        1 => {
            if a < 0 || a >= n { return false; }
            s.sell(a as usize);
            true
        }
        2 => {
            if a < 0 || a >= n || !(b == 1 || b == -1) || a + b < 0 || a + b >= n { return false; }
            s.move_skill(a, b);
            true
        }
        3 => s.reroll(sec),
        4 => s.toggle_lock(idx(a)),
        5 => s.buy_slot(),
        6 => s.wish(sec),
        7 => {
            if s.phase != PHASE_LASTCHANCE || !(0..=2).contains(&a) { return false; }
            s.choose_last_chance(a as u8, sec);
            true
        }
        8 => s.phase == PHASE_MARK && s.apply_mark(a, sec),
        9 => {
            if s.phase == PHASE_WON || s.phase == PHASE_DEAD { return false; }
            s.concede();
            true
        }
        11 => s.pick_relic(a),
        12 => s.reroll_relic(sec),
        _ => false,
    }
}

/// codes without a random outcome: one transaction (`act`, `act_batch`)
fn is_deterministic(code: u8) -> bool {
    matches!(code, 0 | 1 | 2 | 4 | 5 | 9 | 11)
}

/// apply_random / local_apply: the one place a request's outcome is rolled (RANDOMNESS.md §2a)
fn do_apply<'info>(
    player: &AccountLoader<'info, Player>, run_secret: &AccountLoader<'info, RunSecret>, runs: &AccountLoader<'info, RunIndex>,
    cands: &[AccountInfo], randomness: &[u8; 32], req: u32,
) -> Result<()> {
    let mut pl = player.load_mut()?;
    let sx = run_secret.load()?;
    let ix = runs.load()?;
    require!(pl.magic == PLAYER_MAGIC && pl.layout == LAYOUT, GameError::BadLayout);
    check_secret(&sx, &pl)?;
    arena::check_runs(&ix, pl.season, run_mut(&mut pl).rules())?;
    require!(pl.pend_state == PEND_WAIT && req == pl.pend_req, GameError::StaleCallback);
    require!(pl.status == ST_RUN && sx.status == SEC_SET, GameError::BadStatus);
    // once: the request is consumed before anything else happens
    pl.pend_state = PEND_NONE;
    let r16: [u8; 16] = randomness[..16].try_into().unwrap();
    let n = pl.rand_n as usize;
    pl.rand_log[n * 16..(n + 1) * 16].copy_from_slice(&r16);
    pl.rand_n += 1;
    let reqb = req.to_le_bytes();
    let act_seed = u32_of(&hashv(&[&sx.secret[..], &r16[..], &reqb[..]]).to_bytes());
    let (code, a, b) = (pl.pend_code, pl.pend_a as i8 as i64, pl.pend_b as i8 as i64);
    if code == CODE_FIGHT {
        let day = run_mut(&mut pl).day;
        let h = hashv(&[&sx.secret[..], &r16[..], &reqb[..], &b"fight"[..]]).to_bytes();
        let seed = u32::from_le_bytes(h[..4].try_into().unwrap());
        let mut r = u64::from_le_bytes(h[8..16].try_into().unwrap()) | 1;
        if pl.guided == GUIDED_RUN && day == 1 {
            // the guided run's first fight: the training opponent, once
            pl.guided = GUIDED_DONE;
            let (opp, seed) = training_opponent(seed);
            do_fight(&mut pl, &opp, None, seed, act_seed)?;
        } else {
            let (opp, ghost) = pick_opponent(&mut pl, cands, day, &mut r)?;
            do_fight(&mut pl, &opp, ghost, seed, act_seed)?;
        }
        // the wallets of the NEXT fight: rolled now, from this callback's randomness, among the runs that reached its day.
        // Only a fight rolls them (a shop reroll can't fish for others), and the next request must name them.
        let hs = hashv(&[&sx.secret[..], &r16[..], &reqb[..], &b"cands"[..]]).to_bytes();
        roll_cands(&mut pl, &ix, &hs);
        // local builds: the heap's deepest point in this callback (src/heap.rs; the e2e scripts read it)
        #[cfg(feature = "local")]
        msg!("heap peak {} B", heap::peak());
    } else {
        // legal at request time and the state is locked since, so this is accepted; if not, the request is spent anyway
        let ok = apply(run_mut(&mut pl), code, a, b, act_seed);
        if !ok {
            msg!("request {} no longer applies", req);
        }
        after_actions(&mut pl);
    }
    Ok(())
}

/// the VRF request of request_action / retry_request; the callback gets Player, RunSecret, the
/// rules' RunIndex, for a fight the rolled wallets' Builds (read only: checked by the caller), and `req`
fn request_act_vrf(ctx: &Context<RequestAction>, cands: &[AccountInfo], owner: Pubkey, req: u32) -> Result<()> {
    let a = &ctx.accounts;
    let caller_seed = hashv(&[&b"mochi-act"[..], &a.season.id.to_le_bytes()[..], owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes();
    let mut metas = [(Pubkey::default(), false); 3 + CANDS];
    metas[..3].copy_from_slice(&[(a.player.key(), true), (a.run_secret.key(), false), (a.runs.key(), false)]);
    require!(cands.len() <= CANDS, GameError::WrongOpponent);
    for (m, c) in metas[3..].iter_mut().zip(cands) {
        *m = (c.key(), false);
    }
    let metas = &metas[..3 + cands.len()];
    let ix = vrf_request_ix(a.owner.key(), a.oracle_queue.key(), &caller_seed, instruction::ApplyRandom::DISCRIMINATOR, metas, &req.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // local validator: the admin answers with `local_apply`
    }
    invoke_vrf(&ix, a.owner.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}

/// The VRF program's RequestRandomness instruction, built here instead of with the SDK's builder (smaller, and no
/// identity derivation per request). Scoped identity, regular priority (discriminator 10, as the SDK's default
/// `create_request_randomness_ix` + `#[vrf]` send). Data = 8-byte discriminator, then borsh of
/// { caller_seed, callback_program_id, callback_discriminator: Vec<u8>, callback_accounts_metas: Vec<{pubkey,
/// is_signer, is_writable}>, callback_args: Vec<u8> }. Test `vrf_request_matches_sdk` checks it byte for byte.
fn vrf_request_ix(payer: Pubkey, queue: Pubkey, caller_seed: &[u8; 32], disc: &[u8], metas: &[(Pubkey, bool)], args: &[u8]) -> Instruction {
    let mut d = Vec::with_capacity(8 + 64 + 12 + disc.len() + metas.len() * 34 + args.len());
    d.extend_from_slice(&[10, 0, 0, 0, 0, 0, 0, 0]);
    d.extend_from_slice(caller_seed);
    d.extend_from_slice(crate::ID.as_ref());
    d.extend_from_slice(&(disc.len() as u32).to_le_bytes());
    d.extend_from_slice(disc);
    d.extend_from_slice(&(metas.len() as u32).to_le_bytes());
    for (k, w) in metas {
        d.extend_from_slice(k.as_ref());
        d.extend_from_slice(&[0, *w as u8]); // is_signer = false, is_writable
    }
    d.extend_from_slice(&(args.len() as u32).to_le_bytes());
    d.extend_from_slice(args);
    Instruction {
        program_id: VRF_PROGRAM_ID.to_bytes().into(),
        accounts: vec![
            Meta::new(payer, true),
            Meta::new_readonly(VRF_IDENTITY, true),
            Meta::new(queue, false),
            Meta::new_readonly(anchor_lang::system_program::ID, false),
            Meta::new_readonly(SLOT_HASHES_ID, false),
        ],
        data: d,
    }
}
/// The CPI, signed by this program's VRF identity (the same accounts as the SDK's `invoke_signed_vrf`).
fn invoke_vrf<'info>(ix: &Instruction, payer: AccountInfo<'info>, identity: AccountInfo<'info>, queue: AccountInfo<'info>, slot_hashes: AccountInfo<'info>) -> Result<()> {
    invoke_signed(ix, &[payer, identity, queue, slot_hashes], &[&[b"identity", &[VRF_IDENTITY_BUMP]]])?;
    Ok(())
}
const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

/// Commit + undelegate on the TEE: the magic program's `ScheduleCommitAndUndelegate`, built here instead of with
/// the SDK's intent builder (which pulls in bincode + serde, ~50 KB). Its bincode encoding is the variant index as
/// u32 LE = [2, 0, 0, 0] (test `commit_undelegate_encoding`). Accounts: payer (signer, writable), magic context
/// (writable), then the accounts to commit (as the SDK's `commit_and_undelegate_accounts` sends them).
fn commit_undelegate<'info>(payer: AccountInfo<'info>, magic_context: AccountInfo<'info>, magic_program: &AccountInfo<'info>, accs: &[AccountInfo<'info>]) -> Result<()> {
    if cfg!(feature = "local") {
        return Ok(()); // a local validator has no TEE: nothing is delegated, the accounts are on Solana already
    }
    require_keys_eq!(*magic_program.key, MAGIC_PROGRAM_ID.to_bytes().into(), GameError::BadAccount);
    let mut metas = vec![Meta::new(*payer.key, true), Meta::new(*magic_context.key, false)];
    metas.extend(accs.iter().map(|a| Meta { pubkey: *a.key, is_signer: a.is_signer, is_writable: a.is_writable }));
    let ix = Instruction { program_id: *magic_program.key, accounts: metas, data: vec![2, 0, 0, 0] };
    let mut infos = vec![payer, magic_context];
    infos.extend_from_slice(accs);
    invoke(&ix, &infos)?;
    Ok(())
}

/// RANDOMNESS.md §2 step 2: run secret = H(vrf ‖ season secret ‖ owner ‖ run), public commitment, hero choices.
fn fulfill(pl: &mut Player, sx: &mut RunSecret, ss: &SeasonSecret, ix: &RunIndex, randomness: &[u8; 32]) -> Result<()> {
    require!(pl.magic == PLAYER_MAGIC && pl.layout == LAYOUT, GameError::BadLayout);
    check_secret(sx, pl)?;
    require!(ss.magic == SSECRET_MAGIC && ss.season == pl.season && ss.set == 1, GameError::BadAccount);
    require!(pl.status == ST_WAIT_VRF && sx.status == SEC_WAITING && sx.run_no == pl.run_no, GameError::BadStatus);
    let run = pl.run_no.to_le_bytes();
    let secret = hashv(&[&b"mochi-run"[..], &randomness[..], &ss.secret[..], pl.owner.as_ref(), &run[..]]).to_bytes();
    sx.secret = secret;
    sx.vrf = *randomness;
    // the guided run (begin_guided): its seed is the roll seed, the look seed and the hero offer's seed (guide.ts
    // tutorialSeed plans with R.newRun(hero, seed) and offerFor('casual', seed, usable): the same day 1)
    let guided = if pl.guided == GUIDED_RUN { Some(sx.rs) } else { None };
    sx.rs = guided.unwrap_or_else(|| u32_of(&hashv(&[&secret[..], &b"run"[..]]).to_bytes()));
    sx.status = SEC_SET;
    pl.secret_commit = hashv(&[&b"mochi-commit"[..], &secret[..], &run[..]]).to_bytes();
    pl.look_seed = guided.unwrap_or_else(|| u32_of(&hashv(&[&secret[..], &b"look"[..]]).to_bytes()));
    // run.ts offerFor: Ranked offers 3 of all heroes (Arena equality), Casual 3 of the usable ones (owned + rotation)
    let hs = guided.unwrap_or_else(|| u32_of(&hashv(&[&secret[..], &b"heroes"[..]]).to_bytes()));
    let c = if pl.mode == MODE_CASUAL { mochi_engine::run::hero_choices_from(hs, pl.usable) } else { hero_choices(hs) };
    pl.choices = [c[0], c[1], c[2], 0];
    // the run's first fight: its wallets are rolled here (from the run secret: nobody, the player included, knows them
    // before this callback); every later fight's by the callback of the fight before it
    arena::check_runs(ix, pl.season, pl.run_rules)?;
    pl.cand_n = ix.roll(1, &pl.owner.clone(), seed64(&hashv(&[&secret[..], &b"cands"[..]]).to_bytes()), &mut pl.cand) as u8;
    for (i, &h) in c.iter().enumerate() {
        if h as u32 >= mochi_engine::data::N_HEROES {
            continue; // fewer usable heroes than choices: no offer in this place
        }
        let day1 = RunState::new_with(h, pl.look_seed, Some(sx.rs), pl.run_rules, pl.run_event).to_bytes();
        pl.preview[i * 55..(i + 1) * 55].copy_from_slice(&day1[129..184]);
    }
    pl.status = ST_PICK;
    Ok(())
}
fn u32_of(h: &[u8; 32]) -> u32 {
    u32::from_le_bytes(h[..4].try_into().unwrap())
}
pub const MODE_RANKED: u8 = 0;
pub const MODE_CASUAL: u8 = 1;
/// Player.guided: a guided run whose first fight is still the training fight, and one whose training fight was fought
pub const GUIDED_RUN: u8 = 1;
pub const GUIDED_DONE: u8 = 2;
/// the guided run's training opponent: day-1 bot template k (BOT_BUILDS[0][k]; guidePlan.ts CHAIN_TRAINING_BOT)
pub const TRAINING_BOT: usize = 1;
/// Profile farm flag (engine farm.rs keeps bits 1..64; this bit is the program's own): the wallet began its guided run
pub const F_GUIDED: u8 = 128;
/// begin_run / begin_casual: a Ranked run costs the day's free run, else a ticket (farm.ts spendRun); a Casual run is
/// free and counted per day (farm.ts startCasual) and keeps the heroes it may offer. Then ONE VRF request.
fn begin(ctx: Context<BeginRun>, casual: bool) -> Result<()> {
    begin_rules(ctx, casual, RULES_CLASSIC)
}
/// `rules`: RULES_CLASSIC or RULES_SPRINT (Casual only). A Casual run (Classic or Sprint) plays under the Daily Event
/// of the day it begins (events.rs; routes/fight.ts: never Ranked), fixed here so a run over midnight keeps it.
fn begin_rules(ctx: Context<BeginRun>, casual: bool, rules: u8) -> Result<()> {
    begin_with(ctx, casual, rules, None)
}
/// `guided`: begin_guided's seed (a Casual Classic run only)
fn begin_with(ctx: Context<BeginRun>, casual: bool, rules: u8, guided: Option<u32>) -> Result<()> {
    require!(rules == RULES_CLASSIC || casual, GameError::BadArgs);
    require!(guided.is_none() || (casual && rules == RULES_CLASSIC), GameError::BadArgs);
    season_active(&ctx.accounts.season)?;
    let slot = Clock::get()?.slot;
    let (owner, run_no) = {
        let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
        let mut sx = ctx.accounts.run_secret.load_mut()?;
        require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
        check_secret(&sx, &pl)?;
        require!(sx.private == 1 || cfg!(feature = "local"), GameError::NotPrivate);
        require!(pl.status == ST_IDLE, GameError::BadStatus);
        require!(pl.vs_post == 0, GameError::DefensePending);
        {
            let mut p = ctx.accounts.profile.load_mut()?;
            town::check_profile_of(&p, &pl.owner)?;
            let now = town::now_ms()?;
            let mut f = mochi_engine::farm::Farm::from_bytes(&p.farm);
            pl.run_rules = rules;
            // the guided run plays no Daily Event (routes/fight.ts: never the tutorial)
            pl.run_event = if casual && guided.is_none() { mochi_engine::events::event_for(climb::game_day(now) as i64) } else { 0 };
            pl.guided = 0;
            if let Some(seed) = guided {
                require!(f.flags & F_GUIDED == 0, GameError::GuidedUsed);
                f.flags |= F_GUIDED;
                pl.guided = GUIDED_RUN;
                // kept in the (private) run secret until the VRF callback, which takes it as the run's roll seed
                sx.rs = seed;
            }
            if casual {
                f.start_casual(now);
                pl.mode = MODE_CASUAL;
                pl.casual_nth = core::cmp::min(255, f.casual_runs) as u8;
                pl.usable = mochi_engine::farm::usable_heroes(&f, now);
            } else {
                f.spend_run(now).map_err(|_| GameError::NoRuns)?;
                pl.mode = MODE_RANKED;
                pl.casual_nth = 0;
                pl.usable = 0;
            }
            p.farm = *f.as_bytes();
        }
        pl.run_no += 1;
        pl.status = ST_WAIT_VRF;
        pl.vrf_slot = slot;
        // the previous run's commitment / choices go: until the callback this run has no random value at all
        pl.secret_commit = [0; 32];
        pl.choices = [0; 4];
        sx.run_no = pl.run_no;
        sx.status = SEC_WAITING;
        (pl.owner, pl.run_no)
    };
    request_vrf(&ctx, owner, run_no)
}
/// the VRF request of begin_run / retry_vrf; the callback gets Player, RunSecret, SeasonSecret and
/// the index of the run's rules (it rolls the first fight's wallets)
fn request_vrf(ctx: &Context<BeginRun>, owner: Pubkey, run_no: u32) -> Result<()> {
    let a = &ctx.accounts;
    {
        let pl = a.player.load()?;
        arena::check_runs(&*a.runs.load()?, pl.season, pl.run_rules)?;
    }
    let caller_seed = hashv(&[&b"mochi-vrf"[..], &a.season.id.to_le_bytes()[..], owner.as_ref(), &run_no.to_le_bytes()[..]]).to_bytes();
    let metas = [(a.player.key(), true), (a.run_secret.key(), true), (a.season_secret.key(), false), (a.runs.key(), false)];
    let ix = vrf_request_ix(a.owner.key(), a.oracle_queue.key(), &caller_seed, instruction::VrfCallback::DISCRIMINATOR, &metas, &run_no.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // no VRF oracle on a local validator: the admin answers with `local_vrf`
    }
    invoke_vrf(&ix, a.owner.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}
fn check_secret(sx: &RunSecret, pl: &Player) -> Result<()> {
    require!(sx.magic == SECRET_MAGIC && sx.season == pl.season && sx.owner == pl.owner, GameError::BadAccount);
    Ok(())
}

fn start_run(pl: &mut Player, hero: u8, rs: u32) {
    let s = RunState::new_with(hero, pl.look_seed, Some(rs), pl.run_rules, pl.run_event);
    *run_mut(pl) = s;
    pl.rand_n = 0;
    pl.rand_log = [0; 16 * RAND_LOG];
    pl.pend_state = PEND_NONE;
    pl.journal_len = 0;
    pl.fought = 0;
    pl.vs_n = 0;
    pl.prev = build_bytes(&Build { hero, ..Default::default() });
    clear_last_fight(pl);
    pl.status = ST_RUN;
}

fn after_actions(pl: &mut Player) {
    let ph = run_mut(pl).phase;
    if ph == PHASE_WON || ph == PHASE_DEAD {
        pl.status = ST_ENDED;
    }
}

/// The guided run's training fight: ONE fixed opponent, the day-1 bot template `TRAINING_BOT` cut to its first skill,
/// at the fight's VRF seed (src/web/features/tutorial/guidePlan.ts chainTrainingBot is the same build; the guide plans
/// the player's two cards against it). It used to search up to 8 bots and seeds for one the player beats, simulating
/// each: 9 fights in one VRF callback, about 400,000 CU, over the 300,000 the MagicBlock VRF oracle gives a callback
/// (onchain/docs/DEVNET-LAYOUT8.md). Owner 2026-12-18: a fixed bot. The guide's pair beats it 98.0% of the time
/// (the search: 98.8%); a build with no card loses either way.
pub fn training_opponent(seed: u32) -> (Build, u32) {
    let mut b = BOT_BUILDS[0][TRAINING_BOT];
    b.n = b.n.min(1);
    for i in b.n as usize..b.skills.len() {
        b.skills[i] = Default::default();
    }
    (b, seed)
}

/// `cands`: the Builds of the wallets rolled for this fight (Player.cand, checked again here). One of their runs of
/// the run's own rules that reached `day` (Moon Sprint and Classic builds never meet: match.ts), never the player's
/// own; `Player.seen` keeps a run from meeting the same one twice while others are left. None: a bot of those rules.
fn pick_opponent(pl: &mut Player, cands: &[AccountInfo], day: u8, r: &mut u64) -> Result<(Build, Option<Pubkey>)> {
    arena::check_cands(&pl.cand[..pl.cand_n as usize], cands, pl.season)?;
    let loaded = cands.iter().map(arena::view).collect::<Result<Vec<_>>>()?;
    let refs: Vec<&Builds> = loaded.iter().map(|b| &**b).collect();
    Ok(pick_among(pl, &refs, day, r))
}
fn pick_among(pl: &mut Player, refs: &[&Builds], day: u8, r: &mut u64) -> (Build, Option<Pubkey>) {
    let rules = run_mut(pl).rules();
    let mut seen = pl.seen;
    let p = arena::pick(refs, &pl.owner, rules, day, None, &mut seen, r);
    pl.seen = seen;
    match p {
        Some(p) => {
            pl.resets += p.reset as u32;
            (p.build, Some(refs[p.cand].owner))
        }
        None => {
            let d = (day as usize).clamp(1, BOT_DAYS) - 1;
            let bots = if rules == RULES_SPRINT { &SPRINT_BOT_BUILDS } else { &BOT_BUILDS };
            (bots[d][(arena::next(r) % BOT_K as u64) as usize], None)
        }
    }
}
fn seed64(h: &[u8; 32]) -> u64 {
    u64::from_le_bytes(h[..8].try_into().unwrap())
}
/// the wallets the run's next fight may meet (none once the run is over)
fn roll_cands(pl: &mut Player, ix: &RunIndex, h: &[u8; 32]) {
    // after the loss that opens the last chance the run's day moves on only with the player's choice
    let run = run_mut(pl);
    let day = run.day + (run.phase == mochi_engine::run::PHASE_LASTCHANCE) as u8;
    let owner = pl.owner;
    pl.cand = [Pubkey::default(); CANDS];
    pl.cand_n = if pl.status == ST_RUN { ix.roll(day, &owner, seed64(h), &mut pl.cand) as u8 } else { 0 };
}

/// `act_seed` = the engine's roll seed for this fight (the next day's shop, relic offer)
fn do_fight(pl: &mut Player, opp: &Build, ghost: Option<Pubkey>, seed: u32, act_seed: u32) -> Result<()> {
    let (day, cur) = {
        let run = run_mut(pl);
        (run.day, run.to_build())
    };
    let prev = read_build(&pl.prev);
    let len = pl.journal_len as usize;
    let w = journal_day(day, &prev, &cur, &mut pl.journal[len..]);
    pl.journal_len += w as u16;
    pl.prev = build_bytes(&cur);
    pl.fought = day;
    let o = run_mut(pl).fight(opp, seed, Some(act_seed));
    // the last fight, for the client's replay: simulate(build of `day`, last_opp, last_seed, day)
    pl.last_opp = build_bytes(opp);
    pl.last_seed = seed;
    pl.last_day = day;
    pl.last_kind = if ghost.is_some() { OPP_GHOST } else { OPP_BOT };
    pl.last_result = (o.winner + 2) as u8; // 1 draw, 2 won, 3 lost
    pl.last_opp_seat = ghost.is_some() as u8;
    pl.last_opp_owner = ghost.unwrap_or_default();
    // a fight against another player's ghost: kept for its owner's "While you were away" (written at finish_run)
    if let Some(o) = ghost.filter(|_| (pl.vs_n as usize) < VS_MAX) {
        let f = pl.vs_n as usize;
        pl.vs[4 * f..4 * f + 4].copy_from_slice(&[0, opp.hero, day, pl.last_result]);
        pl.vs_owner[f] = o;
        pl.vs_n += 1;
    }
    // the run's end: ENDED, archived by finish_run, which also has the owner's Tower (Hero Book, line rank, Seal
    // offer); the VRF callback that resolves this fight cannot take that account
    after_actions(pl);
    Ok(())
}

/// Store the run's ghost (final build + every fought day), update the personal best + ranking, and reveal the
/// run's secret (anyone can now re-check every roll of the run against `secret_commit`).
#[allow(clippy::too_many_arguments)]
fn archive(pl: &mut Player, sx: &mut RunSecret, mine: &mut Builds, own: &mut RunIndex, other: &mut RunIndex, rk: &mut Ranking, prof: &mut Profile, slot: u64) -> Result<()> {
    pl.revealed_secret = sx.secret;
    pl.revealed_vrf = sx.vrf;
    pl.revealed_run = pl.run_no;
    sx.secret = [0; 32];
    sx.vrf = [0; 32];
    sx.rs = 0;
    sx.status = SEC_NONE;

    let (cur, hero, wins, run_day, losses, rules) = {
        let run = run_mut(pl);
        (run.to_build(), run.hero, run.wins, run.day, run.losses, run.rules())
    };
    // the run's rewards go to the wallet's town: stardust, eggs at the win marks, the ticket back at 7+ wins
    let casual_nth = if pl.mode == MODE_CASUAL { core::cmp::max(1, pl.casual_nth) } else { 0 };
    town::run_rewards(prof, wins as i64, losses as i64, town::now_ms()?, casual_nth, rules == RULES_SPRINT);
    let prev = read_build(&pl.prev);
    let mut end = pl.fought;
    if pl.fought == 0 || cur != prev {
        end = pl.fought + 1;
        let len = pl.journal_len as usize;
        let w = journal_day(end, &prev, &cur, &mut pl.journal[len..]);
        pl.journal_len += w as u16;
    }
    let len = pl.journal_len as usize;
    arena::keep_run(mine, own, other, pl.run_no, hero, end, &pl.journal[..len], rules);
    // "While you were away": the run is public from here on, so its fights against other players' ghosts become
    // their owners' defense results (routes/fight.ts recordDefense: a draw is no result)
    // Each needs that wallet's Builds: finish_run's remaining accounts, else post_defense; until all are written
    // (`vs_post`) no new run begins, so an attacker can't drop them.
    pl.vs_post = 0;
    for f in 0..core::cmp::min(pl.vs_n as usize, VS_MAX) {
        if pl.vs[4 * f + 3] != 1 {
            pl.vs_post |= 1 << f;
        }
    }
    pl.vs_n = 0;
    let score = run_score(wins as u32, losses as u32, run_day as u32);
    // the leaderboard counts Ranked runs only (meta.ts: a casual run never sets the best). A ranking closed by
    // close_season is frozen: its Merkle root is over its rows, so a run archived later (finish_run has no season
    // check) gets its rewards but no row; one more row would break every proof issued from that root.
    if pl.mode == MODE_RANKED && score > pl.best_score && rk.closed == 0 {
        // strictly greater: an equal score later never replaces the first one (tie → first achieved)
        pl.best_score = score;
        pl.best_slot = slot;
        // the run is over: now (and only now) its name, score, wins, losses and final build go public (board.rs)
        let row = Row { score, slot, wins: wins as u8, losses: losses as u8, name: pl.name, name_len: pl.name_len, build: board::pack_build(&cur) };
        lb_update(rk, pl.owner, &row);
    }
    // no lasting replays: the last fight's inputs go with the run
    clear_last_fight(pl);
    pl.status = ST_IDLE;
    Ok(())
}

/// Write the pending defense results (`vs_post`) whose ghost is one of `b`'s (the attacker's run is over and public):
/// one entry each, naming the attacker by wallet. A draw is no result (routes/fight.ts recordDefense). Returns how many.
pub(crate) fn post_defense_to(pl: &mut Player, b: &mut Builds, now_s: u32) -> Result<u32> {
    if pl.vs_post == 0 {
        return Ok(0);
    }
    let owner = b.owner;
    arena::check_builds(b, pl.season, &owner)?;
    let (opp_hero, rules) = {
        let run = run_mut(pl);
        (run.hero, run.rules())
    };
    let mut n = 0;
    for f in 0..VS_MAX {
        if pl.vs_post & (1 << f) == 0 || pl.vs_owner[f] != owner {
            continue;
        }
        pl.vs_post &= !(1 << f);
        let [_, hero, day, res] = [pl.vs[4 * f], pl.vs[4 * f + 1], pl.vs[4 * f + 2], pl.vs[4 * f + 3]];
        if res == 1 || owner == pl.owner {
            continue;
        }
        let flags = if res == 3 { DEF_WON } else { 0 } | if rules == RULES_SPRINT { DEF_SPRINT } else { 0 };
        b.defense_add(DefEntry { t: now_s, opp_run: pl.revealed_run, opp: pl.owner, n: 0, day, flags, hero, opp_hero, _r: [0; 2] });
        n += 1;
    }
    Ok(n)
}
/// finish_run / post_defense: the remaining accounts that are this program's Builds get their pending
/// defense results (each one checked: owner, discriminator, season, writable); the first account that is not one
/// is returned (finish_run: the owner's Tower).
pub(crate) fn post_defense_accounts<'a, 'info>(pl: &mut Player, accs: &'a [AccountInfo<'info>]) -> Result<Option<&'a AccountInfo<'info>>> {
    let mut other = None;
    for acc in accs {
        let is_builds = *acc.owner == crate::ID && acc.try_borrow_data().map(|d| d.len() >= 8 && d[..8] == *Builds::DISCRIMINATOR).unwrap_or(false);
        if !is_builds {
            if other.is_none() {
                other = Some(acc);
            }
            continue;
        }
        require!(acc.is_writable, GameError::BadAccount);
        let mut b = view_mut::<Builds>(acc)?;
        post_defense_to(pl, &mut b, Clock::get()?.unix_timestamp as u32)?;
    }
    Ok(other)
}

/// A finished Ranked run's place on the board, as one number: the server's order (routes/meta.ts `better`): more
/// wins, then fewer losses, then the earlier end day (a tie after that: the first one achieved, by slot). Every
/// finished Ranked run scores above 0, so every one can enter the board, as off chain. (Until 2026-12-11 it was
/// wins × 100 + HP left: a 10-2 run with more HP ranked above a 10-0 run.)
pub const fn run_score(wins: u32, losses: u32, day: u32) -> u32 {
    let l = if losses > 99 { 99 } else { losses };
    let d = if day > 99 { 99 } else { day };
    wins * 10_000 + (100 - l) * 100 + (100 - d)
}

/// The last fight's inputs (its player's replay of it while the run lasts): gone once the run is over or a new one
/// starts. `prev` is kept: it is the next fight's journal base, and start_run resets it.
fn clear_last_fight(pl: &mut Player) {
    pl.last_opp = [0; BUILD_BYTES];
    pl.last_seed = 0;
    pl.last_day = 0;
    pl.last_kind = 0;
    pl.last_opp_seat = 0;
    pl.last_opp_owner = Pubkey::default();
    pl.last_result = 0;
}

/// What a finished best Ranked run puts on the public board.
struct Row {
    score: u32,
    slot: u64,
    wins: u8,
    losses: u8,
    name: [u8; board::NAME_MAX],
    name_len: u8,
    build: [u8; board::PACKED_BUILD],
}
fn fill_entry(e: &mut Entry, player: Pubkey, w: &Row) {
    e.player = player;
    e.score = w.score;
    e.slot = w.slot;
    e.wins = w.wins;
    e.losses = w.losses;
    e.name = w.name;
    e.name_len = w.name_len;
    e.build = w.build;
}

fn lb_update(r: &mut Ranking, player: Pubkey, w: &Row) {
    let n = r.used as usize;
    let better = |s: u32, t: u64, s2: u32, t2: u64| s > s2 || (s == s2 && t < t2);
    if let Some(i) = r.entries[..n].iter().position(|e| e.player == player) {
        fill_entry(&mut r.entries[i], player, w);
    } else if n < LB_SIZE {
        r.entries[n] = bytemuck::Zeroable::zeroed();
        fill_entry(&mut r.entries[n], player, w);
        r.used += 1;
    } else if better(w.score, w.slot, r.entries[LB_SIZE - 1].score, r.entries[LB_SIZE - 1].slot) {
        r.entries[LB_SIZE - 1] = bytemuck::Zeroable::zeroed();
        fill_entry(&mut r.entries[LB_SIZE - 1], player, w);
    } else {
        return;
    }
    let n = r.used as usize;
    for i in 1..n {
        let mut j = i;
        while j > 0 && better(r.entries[j].score, r.entries[j].slot, r.entries[j - 1].score, r.entries[j - 1].slot) {
            r.entries.swap(j, j - 1);
            j -= 1;
        }
    }
}

pub fn leaf(season: u32, rank: u8, player: &Pubkey, reward: u32) -> [u8; 32] {
    hashv(&[&b"mochi-leaf"[..], &season.to_le_bytes()[..], &[rank][..], player.as_ref(), &reward.to_le_bytes()[..]]).to_bytes()
}
fn leaves_of(r: &Ranking) -> [[u8; 32]; LB_SIZE] {
    let mut l = [[0u8; 32]; LB_SIZE];
    for i in 0..r.used as usize {
        l[i] = leaf(r.season, i as u8, &r.entries[i].player, REWARDS[i]);
    }
    l
}
fn merkle(leaves: &[[u8; 32]; LB_SIZE]) -> [u8; 32] {
    let mut level = *leaves;
    let mut n = LB_SIZE;
    while n > 1 {
        for i in 0..n / 2 {
            level[i] = hashv(&[&level[2 * i][..], &level[2 * i + 1][..]]).to_bytes();
        }
        n /= 2;
    }
    level[0]
}
fn proof_of(leaves: &[[u8; 32]; LB_SIZE], mut idx: usize) -> [[u8; 32]; LB_DEPTH] {
    let mut out = [[0u8; 32]; LB_DEPTH];
    let mut level = *leaves;
    let mut n = LB_SIZE;
    for d in 0..LB_DEPTH {
        out[d] = level[idx ^ 1];
        for i in 0..n / 2 {
            level[i] = hashv(&[&level[2 * i][..], &level[2 * i + 1][..]]).to_bytes();
        }
        n /= 2;
        idx >>= 1;
    }
    out
}

fn prefund<'info>(payer: &Signer<'info>, to: &AccountInfo<'info>, sys: &Program<'info, System>, members: u32) -> Result<()> {
    transfer(
        CpiContext::new(sys.key(), Transfer { from: payer.to_account_info(), to: to.clone() }),
        ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(members as usize) as u32),
    )
}

/// `delegate` / `set_permission` kinds
pub const K_PLAYER: u8 = 0;
pub const K_SECRET: u8 = 1;
pub const K_SEASON_SECRET: u8 = 2;
pub const K_RANKING: u8 = 4;
/// the wallet's lasting Profile (["profile", owner]) and a season's Monument (["monument", season])
pub const K_PROFILE: u8 = 5;
pub const K_MONUMENT: u8 = 6;
/// the wallet's Tower (["tower", owner]), its fight slices (["tslice", owner, i], i = the `shard` arg) and a season's
/// Tower board (["tboard", season])
pub const K_TOWER: u8 = 7;
pub const K_TSLICE: u8 = 8;
pub const K_TBOARD: u8 = 9;
/// a market shard (["market", shard]): public
pub const K_MARKET: u8 = 10;
/// a wallet's season Builds (["builds", season, owner]) and the season's index of finished runs (["runs", season,
/// rules], rules = the `shard` arg): public (arena.rs). Kind 3 was the pool shard of layouts 1 to 8.
pub const K_BUILDS: u8 = 11;
pub const K_RUNS: u8 = 12;

/// the seeds (without bump) of kind `kind`'s PDA; Player / RunSecret use the signer's key
fn kind_seeds<'a>(kind: u8, s: &'a [u8; 4], sh: &'a [u8; 2], signer: &'a Pubkey) -> Result<([&'a [u8]; 3], usize)> {
    Ok(match kind {
        K_PLAYER => ([b"player", s, signer.as_ref()], 3),
        K_SECRET => ([b"secret", s, signer.as_ref()], 3),
        K_SEASON_SECRET => ([b"season_secret", s, &[]], 2),
        K_BUILDS => ([b"builds", s, signer.as_ref()], 3),
        K_RUNS => ([b"runs", s, sh], 3),
        K_RANKING => ([b"ranking", s, &[]], 2),
        K_PROFILE => ([b"profile", signer.as_ref(), &[]], 2),
        K_MONUMENT => ([b"monument", s, &[]], 2),
        K_TOWER => ([b"tower", signer.as_ref(), &[]], 2),
        K_TSLICE => ([b"tslice", signer.as_ref(), sh], 3),
        K_TBOARD => ([b"tboard", s, &[]], 2),
        K_MARKET => ([b"market", sh, &[]], 2),
        _ => return err!(GameError::BadAccount),
    })
}
/// SeasonSecret: the signer must be the season's admin (Season accounts live at ["season", id], so `id` = the PDA).
/// The SeasonSecret is delegated / made private by the Game Admin or the TEE Operator (Config), while the season is
/// being set up or runs; other kinds: their own rules in `kind_seeds` / the handler.
fn check_kind_signer(kind: u8, season_acc: Option<&GameSeason>, config: Option<&Config>, season: u32, signer: &Pubkey) -> Result<()> {
    if kind == K_SEASON_SECRET {
        let sa = season_acc.ok_or(GameError::BadAccount)?;
        let c = config.ok_or(GameError::BadAccount)?;
        require!(sa.id == season, GameError::BadAccount);
        check_setup(c, sa, signer, true)?;
    }
    Ok(())
}
/// A zero-copy account of this program read in place, with AccountLoader's checks (owner, discriminator, size).
fn view_mut<'a, T: anchor_lang::ZeroCopy + Owner>(acc: &'a AccountInfo) -> Result<core::cell::RefMut<'a, T>> {
    require_keys_eq!(*acc.owner, T::owner(), GameError::BadAccount);
    let data = acc.try_borrow_mut_data()?;
    let n = core::mem::size_of::<T>();
    require!(data.len() >= 8 + n && data[..8] == *T::DISCRIMINATOR, GameError::BadAccount);
    Ok(core::cell::RefMut::map(data, |d| bytemuck::from_bytes_mut(&mut d[8..8 + n])))
}

fn permission_cpi<'info>(
    acc: &AccountInfo<'info>, permission: &UncheckedAccount<'info>, permission_program: &UncheckedAccount<'info>,
    vault: &UncheckedAccount<'info>, magic_program: &UncheckedAccount<'info>, members: Vec<Member>, seeds: &[&[u8]], is_private: bool,
) -> Result<()> {
    CreateEphemeralPermissionCpi {
        payer: acc.clone(),
        permissioned_account: acc.clone(),
        permission: permission.to_account_info(),
        vault: vault.to_account_info(),
        magic_program: magic_program.to_account_info(),
        permission_program: permission_program.to_account_info(),
        args: EphemeralMembersArgs { is_private, members },
    }
    .invoke_signed(&[seeds])?;
    Ok(())
}

// ======================= zero-copy views + checks =======================

const _: () = assert!(core::mem::offset_of!(Player, run) % 4 == 0 && core::mem::size_of::<Player>() % 8 == 0);
const _: () = assert!(GHOST_SET == 1600 && BUILD_BYTES == 93 && RUN_STATE_SIZE == 184);

fn run_mut(pl: &mut Player) -> &mut RunState {
    // run is 184 bytes at a 4-aligned offset of an 8-aligned account: a valid, aligned RunState (integers only)
    unsafe { &mut *(pl.run.as_mut_ptr() as *mut RunState) }
}
fn build_bytes(b: &Build) -> [u8; BUILD_BYTES] {
    unsafe { core::mem::transmute_copy(b) }
}
fn read_build(x: &[u8; BUILD_BYTES]) -> Build {
    unsafe { core::ptr::read_unaligned(x.as_ptr() as *const Build) }
}

/// The signer may play this account: its owner, or the session key the owner approved (until it expires).
fn player_mut<'a>(acc: &'a AccountLoader<'_, Player>, signer: &Signer) -> Result<core::cell::RefMut<'a, Player>> {
    let pl = acc.load_mut()?;
    require!(pl.magic == PLAYER_MAGIC && pl.layout == LAYOUT, GameError::BadLayout);
    require!(pl.sim == SIM_VERSION as u16, GameError::SimVersion);
    let k = signer.key();
    let session_ok = k != Pubkey::default() && pl.session_key == k && Clock::get()?.unix_timestamp < pl.session_expiry;
    require!(pl.owner == k || session_ok, GameError::NotOwner);
    Ok(pl)
}
/// Owner only (session management).
fn owner_mut<'a>(acc: &'a AccountLoader<'_, Player>, owner: &Signer) -> Result<core::cell::RefMut<'a, Player>> {
    let pl = acc.load_mut()?;
    require!(pl.magic == PLAYER_MAGIC && pl.layout == LAYOUT, GameError::BadLayout);
    require_keys_eq!(pl.owner, owner.key(), GameError::NotOwner);
    Ok(pl)
}
/// a gameplay instruction's season: Active (not Paused), inside its time (season.rs check_active)
fn season_active(s: &GameSeason) -> Result<()> {
    check_active(s, Clock::get()?.unix_timestamp)?;
    Ok(())
}
/// an instruction that writes an account outliving the season: also THE season (season.rs check_current)
pub fn season_current(c: &Config, s: &GameSeason) -> Result<()> {
    check_current(c, s, Clock::get()?.unix_timestamp)?;
    Ok(())
}
/// the end-of-season instructions: a season of either kind (old or new) whose end came
fn season_over(acc: &AccountInfo) -> Result<season::SeasonView> {
    let v = season_view(acc)?;
    require!(Clock::get()?.unix_timestamp >= v.end_ts, GameError::SeasonRunning);
    Ok(v)
}

// ======================= accounts =======================

/// The old season account (random id, no lifecycle): read only by the end-of-season instructions (season_view).
/// New seasons are `GameSeason` (season.rs), at the same address.
#[account]
#[derive(InitSpace)]
pub struct Season {
    pub admin: Pubkey,
    pub id: u32,
    pub start_ts: i64,
    pub end_ts: i64,
    /// sha256(season secret), published before the season starts (RANDOMNESS.md §2)
    pub secret_commit: [u8; 32],
}

const PLAYER_HEAD: usize = 5 * 8 + 5 * 32 + 11 * 4 + 4 * 2 + 12 + 4;
/// the day-1 shop (5 offers × 11 B) of each of the 3 offered heroes: shown openly before the pick (owner decision)
pub const PREVIEW_BYTES: usize = 3 * 5 * 11;
const PLAYER_BODY: usize = PLAYER_HEAD + RUN_STATE_SIZE + 2 * BUILD_BYTES + JOURNAL_MAX + 32 * LB_DEPTH + PREVIEW_BYTES + 16 * RAND_LOG + 4 + board::NAME_MAX + 1 + 1 + 2
    + 2 + 4 + 4 + 2 + 1 + 1 + 1 + 1 + 1 + 4 * VS_MAX + 2 * BUILD_BYTES + 1
    + 1 + 1 + 4 + 4 + 32 * (CANDS + CANDS + 2 + VS_MAX);
pub const PLAYER_PAD: usize = (8 - PLAYER_BODY % 8) % 8;

/// One per player per season. Zero-copy; `run` is a mochi_engine RunState, `prev` / `last_opp` are Builds.
/// Readable by its owner + session key (TEE permission). Holds NO secret of a run in progress: only the commitment
/// (`secret_commit`) and, after a run ended, that run's revealed secret.
#[account(zero_copy)]
pub struct Player {
    /// slot of the pending VRF request (retry_vrf after VRF_TIMEOUT_SLOTS)
    pub vrf_slot: u64,
    /// slot of the pending action request (retry_request after VRF_TIMEOUT_SLOTS)
    pub pend_slot: u64,
    pub seen: u64,
    pub best_slot: u64,
    /// session key the owner approved (wallet signs once); valid while now < session_expiry (unix ts)
    pub session_expiry: i64,
    pub owner: Pubkey,
    pub session_key: Pubkey,
    /// sha256("mochi-commit" ‖ secret ‖ run_no) of the run in progress
    pub secret_commit: [u8; 32],
    /// the last ENDED run (revealed_run): its secret and the VRF output it came from
    pub revealed_secret: [u8; 32],
    pub revealed_vrf: [u8; 32],
    pub magic: u32,
    pub season: u32,
    pub run_no: u32,
    pub resets: u32,
    pub best_score: u32,
    /// the run's cosmetic seed (RunState.seed): H(secret, "look"); no roll uses it
    pub look_seed: u32,
    pub last_seed: u32,
    pub claim_reward: u32,
    pub revealed_run: u32,
    /// the pending / last action request id (monotonic per player) and how many random actions this run applied
    pub pend_req: u32,
    pub rand_n: u32,
    pub layout: u16,
    pub sim: u16,
    /// layouts 1 to 8: the pool shard and seat (offsets kept)
    pub _shard: u16,
    pub journal_len: u16,
    pub _seat: u8,
    pub status: u8,
    pub fought: u8,
    /// the last fight (client replay): day, result (1 draw, 2 won, 3 lost), opponent kind
    pub last_day: u8,
    pub last_result: u8,
    pub last_kind: u8,
    pub claim_ready: u8,
    pub claim_rank: u8,
    /// the pending request: code, args (i8 as u8), PEND_NONE / PEND_WAIT
    pub pend_code: u8,
    pub pend_a: u8,
    pub pend_b: u8,
    pub pend_state: u8,
    pub choices: [u8; 4],
    pub run: [u8; RUN_STATE_SIZE],
    pub prev: [u8; BUILD_BYTES],
    pub last_opp: [u8; BUILD_BYTES],
    pub journal: [u8; JOURNAL_MAX],
    pub claim_proof: [u8; 32 * LB_DEPTH],
    /// day-1 shop of each offered hero (choices order), RunState shop bytes: public gameplay information. It comes
    /// from the run's roll seed `rs`, which nothing after day 1 rolls from (every later roll has its own VRF output).
    pub preview: [u8; PREVIEW_BYTES],
    /// first 16 bytes of the VRF output of each random action of this run, in order (public once applied; with the
    /// revealed secret anyone recomputes every roll: act seed = H(secret ‖ r16 ‖ req))
    pub rand_log: [u8; 16 * RAND_LOG],
    /// the run's arena mode: 0 Ranked (costs a run, counts on the leaderboard), 1 Casual (free, owned / rotation
    /// heroes, less stardust, never on the leaderboard)
    pub mode: u8,
    /// a Casual run: which casual run of the day it is (its stardust tapers after CASUAL_FULL_RUNS)
    pub casual_nth: u8,
    /// a Casual run: the heroes it may offer (owned + rotation, at begin_casual)
    pub usable: u16,
    /// the leaderboard name (set_name; UTF-8): copied to the Ranking row when a finished run makes the board
    pub name: [u8; board::NAME_MAX],
    pub name_len: u8,
    /// the last fight's opponent: 1 another player's ghost (`last_opp_owner`), 0 a bot.
    /// Taken from the padding: the account's size and every other offset are unchanged.
    pub last_opp_seat: u8,
    /// the next / current run's rules (RULES_CLASSIC, RULES_SPRINT) and Daily Event (events.rs encoding, 0 = none),
    /// fixed by begin_*: taken from the padding, so the account's size and every other offset are unchanged
    pub run_rules: u8,
    pub run_event: u8,
    // ---- layout 7 (2026-12-11): "While you were away" and Moon Duel (duel.rs) ----
    /// this run's fights against another player's ghost, in order (VS_MAX at most): 4 bytes each = 0, its
    /// hero, the run day, the result (1 draw, 2 won, 3 lost). finish_run turns them into the ghost owners'
    /// defense results (Builds.def): only once the run is public, never while it lasts.
    pub vs_n: u8,
    /// the last duel (its owner's replay): result 1 draw, 2 won, 3 lost (0 = none yet)
    pub duel_res: u8,
    pub duel_seed: u32,
    /// duels fought (the seed's counter)
    pub duel_no: u32,
    /// practice duels (and rematches) today: the game day + 1 they count for, and how many
    pub duel_pday: u16,
    pub duel_prac: u8,
    /// the last duel's run day, flags (DUEL_COUNTED, DUEL_REMATCH, DUEL_SPRINT), the wood it paid, the opponent
    /// (1 = a player's ghost, `duel_opp_owner`; 0 = a bot)
    pub duel_day: u8,
    pub duel_flags: u8,
    pub duel_paid: u8,
    pub duel_opp_seat: u8,
    pub vs: [u8; 4 * VS_MAX],
    /// the last duel's two builds as they fought (the ghosts they came from may be gone by the time it is watched)
    pub duel_me: [u8; BUILD_BYTES],
    pub duel_opp: [u8; BUILD_BYTES],
    /// the guided first run (begin_guided): GUIDED_RUN until its training fight, then GUIDED_DONE; 0 for any other run.
    /// Taken from the padding: the account's size and every other offset are unchanged.
    pub guided: u8,
    // ---- layout 9: matchmaking without seats (arena.rs) ----
    /// how many of `cand` / `duel_cand` are rolled
    pub cand_n: u8,
    pub duel_cand_n: u8,
    /// my run (its number) `duel_cand` was rolled for; 0 = none
    pub duel_cand_run: u32,
    /// `vs` entries whose defense result is still to be written into the ghost owner's Builds (bit f = entry f)
    pub vs_post: u32,
    /// the wallets the run's next fight may meet (rolled by the run's VRF callback for day 1, then by each fight's for
    /// the next); request_action must name exactly their Builds
    pub cand: [Pubkey; CANDS],
    pub duel_cand: [Pubkey; CANDS],
    /// the last fight's / duel's ghost owner (default() = a bot)
    pub last_opp_owner: Pubkey,
    pub duel_opp_owner: Pubkey,
    /// the wallet of each `vs` entry's ghost
    pub vs_owner: [Pubkey; VS_MAX],
    pub _pad: [u8; PLAYER_PAD],
}
const _: () = assert!(core::mem::size_of::<Player>() == 7808 && core::mem::offset_of!(Player, run_rules) == 6404);
const _: () = assert!(core::mem::offset_of!(Player, cand_n) == 6706 && core::mem::offset_of!(Player, vs_post) == 6712 && core::mem::offset_of!(Player, cand) == 6716 && core::mem::offset_of!(Player, vs_owner) == 7036);
const _: () = assert!(core::mem::offset_of!(Player, duel_seed) == 6408 && core::mem::offset_of!(Player, vs) == 6423 && core::mem::offset_of!(Player, duel_me) == 6519);
const _: () = assert!(core::mem::offset_of!(Player, mode) == 6350 && core::mem::offset_of!(Player, usable) == 6352);
const _: () = assert!(core::mem::offset_of!(Player, run) == PLAYER_HEAD && core::mem::size_of::<Player>() == PLAYER_BODY + PLAYER_PAD);

/// The run secret (PDA ["secret", season, owner]). Its TEE permission has NO members: no RPC caller can read it;
/// only this program, while executing, does. Scrubbed before it ever leaves the TEE.
#[account(zero_copy)]
pub struct RunSecret {
    pub magic: u32,
    pub season: u32,
    pub run_no: u32,
    /// SEC_NONE / SEC_WAITING (VRF requested) / SEC_SET
    pub status: u32,
    /// the engine's roll seed: u32(H(secret, "run"))
    pub rs: u32,
    /// 1 once the zero-member permission exists (begin_run requires it)
    pub private: u32,
    pub owner: Pubkey,
    pub secret: [u8; 32],
    pub vrf: [u8; 32],
}

/// The season secret (PDA ["season_secret", season]): mixed into every run secret so the VRF oracle alone can't
/// compute one. Zero-member permission; its hash is Season.secret_commit.
#[account(zero_copy)]
pub struct SeasonSecret {
    pub magic: u32,
    pub season: u32,
    pub set: u32,
    pub private: u32,
    pub secret: [u8; 32],
}

/// DefEntry.flags: the owner's ghost won; the owner fought the rematch; the fight was by Moon Sprint rules
pub const DEF_WON: u8 = 1;
pub const DEF_REMATCHED: u8 = 2;
pub const DEF_SPRINT: u8 = 4;
/// A public board row (board.rs): the player's best finished Ranked run. 160 B.
#[zero_copy]
pub struct Entry {
    pub player: Pubkey,
    pub score: u32,
    pub issued: u8,
    pub wins: u8,
    pub losses: u8,
    pub name_len: u8,
    pub slot: u64,
    /// UTF-8, `name_len` bytes
    pub name: [u8; board::NAME_MAX],
    /// the run's final build, packed (board::pack_build)
    pub build: [u8; board::PACKED_BUILD],
    pub _p: [u8; 3],
}
const _: () = assert!(core::mem::size_of::<Entry>() == 160);

/// Season ranking: PUBLIC on the TEE (owner 2026-12-04: a live public leaderboard of finished runs, board.rs); the
/// top 16 by best Ranked score, then the Merkle root of the rewards.
#[account(zero_copy)]
pub struct Ranking {
    pub magic: u32,
    pub season: u32,
    pub used: u8,
    pub closed: u8,
    pub published: u8,
    pub issued: u8,
    /// layout 8: the pool cursor
    pub _r: [u8; 4],
    pub root: [u8; 32],
    pub entries: [Entry; LB_SIZE],
}

#[account]
#[derive(InitSpace)]
pub struct ClaimReceipt {
    pub owner: Pubkey,
    pub season: u32,
    pub rank: u8,
    pub reward: u32,
}

/// In-game currency credited by claims (on Solana for now; requirement C6 is still open).
#[account]
#[derive(InitSpace)]
pub struct Wallet {
    pub owner: Pubkey,
    pub currency: u64,
}

#[derive(Accounts)]
#[instruction(season: u32, rules: u16)]
pub struct InitRuns<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + core::mem::size_of::<RunIndex>(), seeds = [b"runs".as_ref(), &season.to_le_bytes(), &rules.to_le_bytes()], bump)]
    pub runs: AccountLoader<'info, RunIndex>,
    pub system_program: Program<'info, System>,
    /// the Game Admin or the TEE Operator (`admin` above), for a season being set up
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct InitRanking<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + core::mem::size_of::<Ranking>(), seeds = [b"ranking".as_ref(), &season.to_le_bytes()], bump)]
    pub ranking: AccountLoader<'info, Ranking>,
    pub system_program: Program<'info, System>,
    /// the Game Admin or the TEE Operator (`admin` above), for a season being set up
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct InitPlayer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + core::mem::size_of::<Player>(), seeds = [b"player".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub player: AccountLoader<'info, Player>,
    #[account(init, payer = owner, space = 8 + core::mem::size_of::<RunSecret>(), seeds = [b"secret".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(init, payer = owner, space = 8 + core::mem::size_of::<Builds>(), seeds = [b"builds".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub builds: AccountLoader<'info, Builds>,
    pub system_program: Program<'info, System>,
    /// the season (its end): no season account for a season that is over
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct ClosePlayer<'info> {
    /// anyone (pays only the transaction fee)
    pub closer: Signer<'info>,
    /// CHECK: the wallet in the seeds below, which paid the accounts' rent; receives everything they hold
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    #[account(mut, close = owner, seeds = [b"player".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut, close = owner, seeds = [b"secret".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(mut, close = owner, seeds = [b"builds".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub builds: AccountLoader<'info, Builds>,
}

#[derive(Accounts)]
pub struct SetName<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    /// the wallet's claimed name (its owner must be the Player's owner)
    pub pname: Account<'info, PlayerName>,
}

#[derive(Accounts)]
#[instruction(name: Vec<u8>, tag: u16, key: [u8; 32])]
pub struct ClaimName<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + PlayerName::SPACE, seeds = [b"pname".as_ref(), owner.key().as_ref()], bump)]
    pub pname: Account<'info, PlayerName>,
    #[account(init, payer = owner, space = 8 + 32, seeds = [b"name".as_ref(), key.as_ref(), &tag.to_le_bytes()], bump)]
    pub claim: Account<'info, NameClaim>,
    pub system_program: Program<'info, System>,
}

/// A wallet's name (["pname", owner], on Solana, public): the chosen part and its #tag; shown "name#TAG".
#[account]
pub struct PlayerName {
    pub owner: Pubkey,
    pub tag: u16,
    pub len: u8,
    pub name: [u8; board::NAME_BASE_MAX],
}
impl PlayerName {
    pub const SPACE: usize = 32 + 2 + 1 + board::NAME_BASE_MAX;
}
/// Proof that a name#tag is taken (["name", name_key(name), tag]); holds who took it.
#[account]
pub struct NameClaim {
    pub owner: Pubkey,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct InitSeasonSecret<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
    #[account(init, payer = admin, space = 8 + core::mem::size_of::<SeasonSecret>(), seeds = [b"season_secret".as_ref(), &season.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
    pub system_program: Program<'info, System>,
    /// the Game Admin or the TEE Operator (`admin` above)
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct SetSeasonSecret<'info> {
    /// the Game Admin or the TEE Operator
    pub admin: Signer<'info>,
    #[account(seeds = [b"season".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season: Account<'info, GameSeason>,
    #[account(mut, seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

/// begin_run / retry_vrf: the player's accounts + the VRF request accounts (the same ones, in the same order, as the
/// SDK's `#[vrf]` adds: program_identity, vrf_program, slot_hashes, system_program)
#[derive(Accounts)]
pub struct BeginRun<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
    pub season: Account<'info, GameSeason>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
    /// the wallet's Profile: begin_run spends a free run or a ticket from it
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    /// CHECK: the ephemeral VRF queue
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE.to_bytes().into())]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: this program's VRF identity PDA (["identity"]); signs the request
    #[account(address = VRF_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    pub vrf_program: Program<'info, VrfProgram>,
    /// CHECK: slot hashes sysvar
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// The VRF callback (the scoped VRF identity signer first, as the SDK's `#[vrf_callback]` adds it)
#[derive(Accounts)]
pub struct VrfCallback<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    pub season_secret: AccountLoader<'info, SeasonSecret>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
}

/// request_action / retry_request: the player's accounts, the index of finished runs, for a fight the rolled wallets'
/// Builds as remaining accounts (Player.cand, in order),
/// and the VRF request accounts
#[derive(Accounts)]
pub struct RequestAction<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    pub run_secret: AccountLoader<'info, RunSecret>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
    pub season: Account<'info, GameSeason>,
    /// CHECK: the ephemeral VRF queue
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE.to_bytes().into())]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: this program's VRF identity PDA (["identity"]); signs the request
    #[account(address = VRF_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    pub vrf_program: Program<'info, VrfProgram>,
    /// CHECK: slot hashes sysvar
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ApplyRandom<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    pub run_secret: AccountLoader<'info, RunSecret>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalApply<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    pub run_secret: AccountLoader<'info, RunSecret>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalVrf<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
    /// the index of the run's rules (checked: season + rules)
    pub runs: AccountLoader<'info, RunIndex>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalGrant<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub tower: AccountLoader<'info, climb::Tower>,
    #[account(mut)]
    pub profile: AccountLoader<'info, town::Profile>,
}

/// post_defense: owner or session key, the Player; remaining accounts = the opponents' Builds (writable)
#[derive(Accounts)]
pub struct PostDefense<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct ClaimReward<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// program-owned again = the published copy on Solana
    #[account(seeds = [b"ranking".as_ref(), &season.to_le_bytes()], bump)]
    pub ranking: AccountLoader<'info, Ranking>,
    #[account(init, payer = owner, space = 8 + ClaimReceipt::INIT_SPACE, seeds = [b"claim".as_ref(), &season.to_le_bytes(), owner.key().as_ref()], bump)]
    pub receipt: Account<'info, ClaimReceipt>,
    #[account(init_if_needed, payer = owner, space = 8 + Wallet::INIT_SPACE, seeds = [b"wallet".as_ref(), owner.key().as_ref()], bump)]
    pub wallet: Account<'info, Wallet>,
    pub system_program: Program<'info, System>,
}

/// `delegate`: the payer (owner for Player / RunSecret, admin for SeasonSecret), the Season (SeasonSecret only), the
/// PDA (`kind` + args give its seeds; the delegation CPI fails on a mismatch), the TEE validator
#[delegate]
#[derive(Accounts)]
pub struct Delegate<'info> {
    pub payer: Signer<'info>,
    pub season_acc: Option<Account<'info, GameSeason>>,
    /// CHECK: delegated PDA; its seeds come from `kind` and are enforced by the delegation CPI
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
    /// CHECK: checked by the delegation program
    pub validator: Option<UncheckedAccount<'info>>,
    /// the Config (SeasonSecret only: its signer is the Game Admin or the TEE Operator)
    pub config: Option<Account<'info, Config>>,
}

/// `set_permission`: payer (rules as `delegate`), the Season (SeasonSecret only), the PDA (checked against its kind's
/// seeds, owner and type in the handler), its permission account and the TEE programs
#[derive(Accounts)]
pub struct SetPermission<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub season_acc: Option<Account<'info, GameSeason>>,
    /// CHECK: checked in the handler (PDA of `kind`, owner, discriminator)
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    /// CHECK: verified by the permission program
    #[account(mut, seeds = [PERMISSION_SEED, target.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by the magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// the Config (SeasonSecret only: its signer is the Game Admin or the TEE Operator)
    pub config: Option<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
}

/// Signer (owner or session key) + their Player + RunSecret + Season (all checked against the player's).
#[derive(Accounts)]
pub struct PlayerSeason<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    pub season: Account<'info, GameSeason>,
}

#[derive(Accounts)]
pub struct Fight<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(mut)]
    pub builds: AccountLoader<'info, Builds>,
    #[account(mut)]
    pub runs: AccountLoader<'info, RunIndex>,
    #[account(mut)]
    pub runs_sprint: AccountLoader<'info, RunIndex>,
    #[account(mut)]
    pub ranking: AccountLoader<'info, Ranking>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct CloseSeason<'info> {
    pub payer: Signer<'info>,
    /// CHECK: the season, old (`Season`) or new (`GameSeason`): owner and type checked by season_view
    #[account(seeds = [b"season".as_ref(), &season_id.to_le_bytes()], bump)]
    pub season: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"ranking".as_ref(), &season_id.to_le_bytes()], bump)]
    pub ranking: AccountLoader<'info, Ranking>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct IssueProof<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"ranking".as_ref(), &season_id.to_le_bytes()], bump)]
    pub ranking: AccountLoader<'info, Ranking>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
}

#[commit]
#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct FinalizePlayer<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the season, old (`Season`) or new (`GameSeason`): owner and type checked by season_view
    #[account(seeds = [b"season".as_ref(), &season_id.to_le_bytes()], bump)]
    pub season: UncheckedAccount<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub run_secret: AccountLoader<'info, RunSecret>,
    #[account(mut)]
    pub builds: AccountLoader<'info, Builds>,
}

#[commit]
#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct PublishRoot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"ranking".as_ref(), &season_id.to_le_bytes()], bump)]
    pub ranking: AccountLoader<'info, Ranking>,
}

#[commit]
#[derive(Accounts)]
#[instruction(season_id: u32, rules: u16)]
pub struct ClearRuns<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the season, old (`Season`) or new (`GameSeason`): owner and type checked by season_view
    #[account(seeds = [b"season".as_ref(), &season_id.to_le_bytes()], bump)]
    pub season: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"runs".as_ref(), &season_id.to_le_bytes(), &rules.to_le_bytes()], bump)]
    pub runs: AccountLoader<'info, RunIndex>,
}

#[error_code]
#[derive(PartialEq, Eq)]
pub enum GameError {
    #[msg("bad status")]
    BadStatus,
    #[msg("action not allowed in this phase")]
    BadPhase,
    #[msg("action rejected by the game rules")]
    Rejected,
    #[msg("batch size")]
    BatchSize,
    #[msg("season is not running")]
    SeasonOver,
    #[msg("season is still running")]
    SeasonRunning,
    #[msg("not used since layout 9 (a full pool shard)")]
    PoolFull,
    #[msg("account layout / magic mismatch")]
    BadLayout,
    #[msg("account was written by another sim version")]
    SimVersion,
    #[msg("not the owner")]
    NotOwner,
    #[msg("wrong account")]
    BadAccount,
    #[msg("bad time")]
    BadTime,
    #[msg("player is not ranked")]
    NotRanked,
    #[msg("bad merkle proof")]
    BadProof,
    #[msg("the secret account is not private yet (zero-member permission missing)")]
    NotPrivate,
    #[msg("value does not match its commitment")]
    BadCommit,
    #[msg("a random action is pending: wait for it to be applied")]
    Pending,
    #[msg("this action has a random outcome: use request_action")]
    NeedsRequest,
    #[msg("not a request action")]
    BadAction,
    #[msg("callback for another request / run (duplicate or late): ignored")]
    StaleCallback,
    #[msg("randomness log full for this run")]
    LogFull,
    #[msg("no runs left: the day's free run is used and there is no ticket (craft one in the town)")]
    NoRuns,
    // Tower chunked-combat PoC (appended: the codes above keep their numbers)
    #[msg("a Tower climb is still running")]
    FightInProgress,
    #[msg("not the current chunk of this fight (retried or out of order)")]
    StaleChunk,
    #[msg("bad arguments")]
    BadArgs,
    #[msg("that hero has no Save in the Hero Book")]
    NoSave,
    #[msg("no counted climb left today")]
    NoClimbLeft,
    #[msg("no room in the store")]
    StoreFull,
    #[msg("no such item")]
    NoItem,
    #[msg("a Seal was claimed today")]
    ClaimedToday,
    #[msg("not enough")]
    NotEnough,
    #[msg("that slot is taken")]
    SlotTaken,
    #[msg("this item cannot be traded")]
    NotTradable,
    #[msg("the listing is gone or costs more")]
    ListingGone,
    #[msg("only the game admin may do that")]
    NotAdmin,
    #[msg("the season is not in a state that allows that")]
    BadSeasonState,
    #[msg("the season is paused")]
    SeasonPaused,
    #[msg("that is not the current season")]
    NotCurrentSeason,
    #[msg("that is not the next season")]
    NotNextSeason,
    #[msg("the season's start has not come")]
    TooEarly,
    #[msg("the current season has not ended")]
    CurrentSeasonRunning,
    #[msg("an earlier end needs more notice")]
    NoticeTooShort,
    #[msg("another season is already scheduled next")]
    NextSeasonTaken,
    #[msg("season ids only grow")]
    BadSeasonId,
    #[msg("the season's accounts are not set up")]
    SeasonNotSetUp,
    #[msg("only the program's upgrade authority may do that")]
    NotUpgradeAuthority,
    #[msg("this wallet has had its guided first run")]
    GuidedUsed,
    // matchmaking (appended: the codes above keep their numbers)
    #[msg("a fight must name exactly the wallets rolled for it")]
    WrongOpponent,
    #[msg("the last run's defense results are not all written yet: send post_defense first")]
    DefensePending,
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_score_orders_like_the_server_board() {
        // more wins first; then fewer losses (HP no longer counts); then the earlier end day
        assert!(run_score(10, 0, 10) > run_score(10, 1, 11));
        assert!(run_score(10, 2, 12) < run_score(10, 0, 10));
        assert!(run_score(7, 2, 9) > run_score(7, 3, 10));
        assert!(run_score(8, 3, 11) > run_score(7, 0, 7));
        assert!(run_score(3, 2, 5) > run_score(3, 2, 6)); // conceded during day 6 vs ended after day 5
        // every finished run is on the board, as off chain: a 0-win run scores above 0
        assert!(run_score(0, 3, 3) > 0);
        // the clamps keep it in range
        assert_eq!(run_score(0, 200, 200), 101);
    }

    #[test]
    fn training_fight_is_a_fixed_bot_a_day1_build_beats() {
        // the guided run's training fight: always the same one-skill bot (no search: one fight in the VRF callback),
        // at the fight's own seed; a player's day-1 build (a full day-1 bot: two or three cards) nearly always wins it
        use mochi_engine::farm::{F_CASUAL_EGG, F_CASUAL_TICKET, F_FIRST_SHIFT, F_FIRST_SHIFT_AT, F_HEAD, F_PASS, F_ROLLOVER};
        assert_eq!(F_GUIDED & (F_CASUAL_TICKET | F_CASUAL_EGG | F_PASS | F_FIRST_SHIFT | F_FIRST_SHIFT_AT | F_HEAD | F_ROLLOVER), 0);
        let (first, _) = training_opponent(1);
        let (mut wins, mut n) = (0, 0);
        for k in 0..BOT_K {
            for s in 0..50u32 {
                let me = BOT_BUILDS[0][k];
                let seed = s.wrapping_mul(0x9E37_79B9) ^ 0x1234_5678;
                let (opp, fs) = training_opponent(seed);
                assert_eq!(fs, seed, "the fight's VRF seed is kept");
                assert!(opp == first, "always the same opponent");
                assert_eq!(opp.hero, BOT_BUILDS[0][TRAINING_BOT].hero);
                assert!(opp.n <= 1 && opp.skills[1..].iter().all(|x| *x == Default::default()));
                n += 1;
                if mochi_engine::combat::simulate(&me, &opp, fs, 1, &mut mochi_engine::combat::NoProbe).winner == 0 {
                    wins += 1;
                }
            }
        }
        assert!(wins * 100 >= n * 90, "training fight won {wins} of {n}");
    }

    /// the bytes a player's accounts take on Solana (8-byte discriminator included): the client prices the rent a
    /// setup needs from these (src/web/features/chain/setupCost.ts SIZES; keep them in step)
    const T_SEASON: u32 = 9;
    fn key(i: u8) -> Pubkey {
        Pubkey::new_from_array([i; 32])
    }
    fn t_player(owner: Pubkey, rules: u8) -> Box<Player> {
        let mut pl: Box<Player> = Box::new(bytemuck::Zeroable::zeroed());
        pl.magic = PLAYER_MAGIC;
        pl.layout = LAYOUT;
        pl.sim = SIM_VERSION as u16;
        pl.owner = owner;
        pl.season = T_SEASON;
        pl.run_rules = rules;
        start_run(&mut pl, 0, 12345);
        pl
    }
    fn t_ranking() -> Box<Ranking> {
        let mut r: Box<Ranking> = Box::new(bytemuck::Zeroable::zeroed());
        r.magic = RANK_MAGIC;
        r.season = T_SEASON;
        r
    }
    /// `owner`'s Builds with one ghost per (run number, rules), each reaching day 10
    fn t_builds(owner: Pubkey, ghosts: &[(u32, u8)]) -> Box<Builds> {
        let mut b = arena::tests::builds(owner);
        (b.season, b.layout, b.sim) = (T_SEASON, LAYOUT, SIM_VERSION as u16);
        for &(run_no, rules) in ghosts {
            let (hero, j, _) = arena::tests::journal(10, run_no as usize);
            b.set_mut().add_rules(run_no, hero, 10, &j, rules);
        }
        b
    }

    #[test]
    fn a_fight_records_whose_ghost_it_met_and_never_my_own() {
        let mut pl = t_player(key(1), RULES_CLASSIC);
        pl.status = ST_RUN;
        let (mine, other) = (t_builds(key(1), &[(1, RULES_CLASSIC)]), t_builds(key(2), &[(7, RULES_CLASSIC), (8, RULES_SPRINT)]));
        let (_, who) = pick_among(&mut pl, &[&mine], 3, &mut 9);
        assert_eq!(who, None, "only my own runs: a bot");
        for i in 0..2000u64 {
            assert_eq!(pick_among(&mut pl, &[&mine, &other], 3, &mut (i * 2 + 1)).1, Some(key(2)));
        }
        let (opp, who) = pick_among(&mut pl, &[&other], 1, &mut 5);
        do_fight(&mut pl, &opp, who, 77, 88).unwrap();
        assert_eq!((pl.vs_n, pl.vs_owner[0], pl.last_opp_owner, pl.last_opp_seat, pl.last_kind), (1, key(2), key(2), 1, OPP_GHOST));
        let mut bot = t_player(key(1), RULES_CLASSIC);
        do_fight(&mut bot, &opp, None, 77, 88).unwrap();
        assert_eq!((bot.vs_n, bot.last_opp_seat, bot.last_opp_owner, bot.last_kind), (0, 0, Pubkey::default(), OPP_BOT));
    }

    #[test]
    fn the_next_fights_wallets_reached_its_day_and_an_ended_run_rolls_none() {
        let mut x = arena::tests::index(RULES_CLASSIC);
        for i in 2..8u8 {
            x.add(i, arena::RunRef { owner: key(i), run_no: 1 });
        }
        let mut pl = t_player(key(1), RULES_CLASSIC);
        pl.status = ST_RUN;
        run_mut(&mut pl).day = 6;
        roll_cands(&mut pl, &x, &[3; 32]);
        assert_eq!(pl.cand_n, 2);
        assert!(pl.cand[..2].contains(&key(6)) && pl.cand[..2].contains(&key(7)) && pl.cand[2] == Pubkey::default());
        // the last-chance choice comes before the day moves on: the next fight is still a day later
        run_mut(&mut pl).phase = mochi_engine::run::PHASE_LASTCHANCE;
        roll_cands(&mut pl, &x, &[3; 32]);
        assert_eq!((pl.cand_n, pl.cand[0]), (1, key(7)), "day 7's wallet only: day 6's has no build for the next fight");
        pl.status = ST_ENDED;
        roll_cands(&mut pl, &x, &[3; 32]);
        assert_eq!((pl.cand_n, pl.cand[0]), (0, Pubkey::default()));
    }

    /// Whole runs of wins, losses, draws and every last-chance choice: after each fight the wallets are rolled for the
    /// day the next fight is really on, however the run gets there; nobody that far: none are rolled, and that is a bot.
    #[test]
    fn the_rolled_day_is_always_the_next_fights_day() {
        use mochi_engine::run::{LC_AWAKEN, LC_MARK, LC_SUPPLY};
        // key(d) has one run, to day d: the wallets rolled tell the day they were rolled for
        let mut x = arena::tests::index(RULES_CLASSIC);
        for d in 1..=16u8 {
            x.add(d, arena::RunRef { owner: key(100 + d), run_no: 1 });
        }
        let day_of = |k: &Pubkey| (1..=16u8).find(|&d| *k == key(100 + d)).unwrap();
        let (mut normal, mut draws, mut chances, mut bots, mut r) = (0, 0, [0; 3], 0, 77u64);
        for run in 0..3000u32 {
            let mut pl = t_player(key(1), RULES_CLASSIC);
            pl.status = ST_RUN;
            let lose = 2 + run as u64 % 7; // of 10: some runs end early, some late
            for _ in 0..40 {
                let roll = arena::next(&mut r) % 10;
                let (won, draw) = (roll > lose, roll == lose);
                let seed = arena::next(&mut r) as u32;
                run_mut(&mut pl).record_result(won, draw, Some(seed));
                after_actions(&mut pl);
                let h = hashv(&[&seed.to_le_bytes()]).to_bytes();
                roll_cands(&mut pl, &x, &h);
                if pl.status != ST_RUN {
                    assert_eq!(pl.cand_n, 0, "an ended run rolls none");
                    break;
                }
                let kind = if run_mut(&mut pl).phase == PHASE_LASTCHANCE {
                    let opt = [LC_AWAKEN, LC_SUPPLY, LC_MARK][seed as usize % 3];
                    run_mut(&mut pl).choose_last_chance(opt, Some(seed));
                    if run_mut(&mut pl).phase == PHASE_MARK {
                        assert!(run_mut(&mut pl).apply_mark(-1, Some(seed)));
                    }
                    chances[seed as usize % 3] += 1;
                    "last chance"
                } else if won {
                    "win"
                } else if draw {
                    draws += 1;
                    "draw"
                } else {
                    normal += 1;
                    "loss"
                };
                let day = run_mut(&mut pl).day;
                let n = pl.cand_n as usize;
                assert_eq!(n, (17usize.saturating_sub(day as usize)).min(CANDS), "day {day} after a {kind}");
                assert!(pl.cand[..n].iter().all(|k| day_of(k) >= day), "day {day} after a {kind}: a wallet that never reached it");
                if n == 0 {
                    bots += 1;
                    assert_eq!(pick_among(&mut pl, &[], day, &mut 9).1, None, "nobody that far: a bot");
                }
            }
        }
        assert!(normal > 1000 && draws > 1000 && bots > 0 && chances.iter().all(|&c| c > 100), "{normal} {draws} {bots} {chances:?}");
    }

    #[test]
    fn defense_results_go_to_the_ghosts_owner_and_name_the_attacker() {
        // key(1) beat a ghost of key(5), lost to and drew with ghosts of key(7)
        let mut pl = t_player(key(1), RULES_CLASSIC);
        pl.revealed_run = 4;
        pl.vs[..12].copy_from_slice(&[0, 5, 2, 2, 0, 6, 3, 3, 0, 6, 4, 1]);
        pl.vs_owner[..3].copy_from_slice(&[key(5), key(7), key(7)]);
        pl.vs_post = 0b111;
        let (mut five, mut seven) = (t_builds(key(5), &[]), t_builds(key(7), &[]));
        assert_eq!(post_defense_to(&mut pl, &mut seven, 1000).unwrap(), 1);
        assert_eq!(pl.vs_post, 0b001);
        let e = seven.def.iter().find(|e| e.t == 1000).copied().unwrap();
        assert_eq!((e.opp, e.opp_run, e.day, e.flags & DEF_WON), (key(1), 4, 3, DEF_WON));
        let mut wrong = t_builds(key(5), &[]);
        wrong.season += 1;
        assert!(post_defense_to(&mut pl, &mut wrong, 1001).is_err(), "another season's Builds");
        assert_eq!(post_defense_to(&mut pl, &mut t_builds(key(9), &[]), 1001).unwrap(), 0, "a wallet not fought");
        assert_eq!(pl.vs_post, 0b001);
        assert_eq!(post_defense_to(&mut pl, &mut five, 1002).unwrap(), 1);
        assert_eq!((pl.vs_post, five.wins, five.losses, seven.wins), (0, 0, 1, 1));
    }

    #[test]
    fn account_sizes_for_the_client() {
        assert_eq!(8 + core::mem::size_of::<Player>(), 7816);
        assert_eq!(8 + core::mem::size_of::<Builds>(), 1848);
        assert_eq!(8 + core::mem::size_of::<RunIndex>(), 10_128);
        assert_eq!(8 + core::mem::offset_of!(Player, cand), 8 + 6716);
        assert_eq!(8 + core::mem::offset_of!(Player, guided), 8 + 6705);
        assert_eq!(8 + core::mem::size_of::<RunSecret>(), 128);
        assert_eq!(8 + core::mem::size_of::<Profile>(), 1568);
        assert_eq!(8 + core::mem::size_of::<Tower>(), 3672);
        assert_eq!(SLICE_SIZE, 8920);
        assert_eq!(8 + ClaimReceipt::INIT_SPACE, 49);
        assert_eq!(8 + Wallet::INIT_SPACE, 48);
        // the name (claim_name): PlayerName + NameClaim, priced in the setup (setupCost.ts SIZES.pname / nameClaim)
        assert_eq!(8 + PlayerName::SPACE, 86);
        assert_eq!(8 + 32, 40);
        // the TEE permission prefund (ephemeral rent: (len + 60) × 32 lamports; 33-byte members)
        assert_eq!(EphemeralPermission::size_of(2), 134);
        assert_eq!(ephemeral_rollups_sdk::ephemeral_accounts::rent(134), 6208);
        assert_eq!(ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(0) as u32), 4096);
    }

    /// the town feed (town.rs feed_push): a ring of the newest FEED_ROWS; a find is a world first once a season
    #[test]
    fn town_feed_ring_and_world_first() {
        let mut m: town::Monument = bytemuck::Zeroable::zeroed();
        let a = Pubkey::new_unique();
        town::feed_push(&mut m, a, town::FEED_FIND, 2, 10);
        town::feed_push(&mut m, a, town::FEED_FIND, 2, 11);
        town::feed_push(&mut m, a, town::FEED_SHINY, 2, 12);
        assert_eq!((m.feed[0].first, m.feed[1].first, m.feed[2].first), (1, 0, 0));
        assert_eq!(m.found, 1 << 2);
        for t in 0..20 {
            town::feed_push(&mut m, a, town::FEED_FIND, 0, 100 + t);
        }
        assert_eq!(m.feed_n, 23);
        // the newest is at (n - 1) % FEED_ROWS, and only the first find of id 0 was a world first
        assert_eq!(m.feed[(m.feed_n as usize - 1) % town::FEED_ROWS].t, 119);
        assert_eq!(m.feed.iter().filter(|r| r.first == 1).count(), 0);
    }

    /// the constant identities = their derivations (fails if the program id changes: update the constants)
    #[test]
    fn vrf_constants() {
        assert_eq!(Pubkey::find_program_address(&[b"identity"], &crate::ID), (VRF_IDENTITY, VRF_IDENTITY_BUMP));
        assert_eq!(ephemeral_vrf_sdk::consts::scoped_vrf_identity(&crate::ID.to_bytes().into()).to_bytes(), VRF_SCOPED_IDENTITY.to_bytes());
        assert_eq!(ephemeral_vrf_sdk::compat::slot_hashes::ID.to_bytes(), SLOT_HASHES_ID.to_bytes());
    }

    /// the hand-built request = the SDK's `create_request_randomness_ix` (+ the discriminator `#[vrf]` would set)
    #[test]
    fn vrf_request_matches_sdk() {
        use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix, RequestRandomnessParams};
        use ephemeral_vrf_sdk::types::SerializableAccountMeta;
        let k = |i: u8| Pubkey::new_from_array([i; 32]);
        for (disc, metas, args) in [
            (instruction::VrfCallback::DISCRIMINATOR, vec![(k(1), true), (k(2), true), (k(3), false)], 7u32.to_le_bytes().to_vec()),
            (instruction::ApplyRandom::DISCRIMINATOR, vec![(k(1), true), (k(2), true), (k(4), true), (k(5), true)], 123456u32.to_le_bytes().to_vec()),
            (instruction::FarmApply::DISCRIMINATOR, vec![(k(1), true), (k(6), false), (k(7), true), (k(8), false)], 42u32.to_le_bytes().to_vec()),
        ] {
            let seed = [9u8; 32];
            let mine = vrf_request_ix(k(7), k(8), &seed, disc, &metas, &args);
            let sdk = create_request_randomness_ix(RequestRandomnessParams {
                payer: k(7).to_bytes().into(),
                oracle_queue: k(8).to_bytes().into(),
                callback_program_id: crate::ID.to_bytes().into(),
                callback_discriminator: disc.to_vec(),
                caller_seed: seed,
                accounts_metas: Some(metas.iter().map(|(p, w)| SerializableAccountMeta { pubkey: p.to_bytes().into(), is_signer: false, is_writable: *w }).collect()),
                callback_args: Some(args.clone()),
            });
            assert_eq!(mine.data, sdk.data);
            assert_eq!(mine.program_id.to_bytes(), sdk.program_id.to_bytes());
            let a: Vec<_> = mine.accounts.iter().map(|m| (m.pubkey.to_bytes(), m.is_signer, m.is_writable)).collect();
            let b: Vec<_> = sdk.accounts.iter().map(|m| (m.pubkey.to_bytes(), m.is_signer, m.is_writable)).collect();
            assert_eq!(a, b);
        }
    }

    /// [2, 0, 0, 0] = bincode of MagicBlockInstruction::ScheduleCommitAndUndelegate (what the SDK's
    /// `commit_and_undelegate_accounts` sends)
    /// `delegate`'s account order as clients must send it: the #[delegate] macro puts its buffer / record / metadata
    /// before the delegated PDA and appends owner program, delegation program and system program AFTER every field of
    /// the struct, so the Config sits between the validator and those (chain.ts delegateIx, devnet-e2e.mts).
    #[test]
    fn delegate_account_order() {
        use anchor_lang::ToAccountMetas;
        let k = |i: u8| Pubkey::new_from_array([i; 32]);
        let metas = crate::accounts::Delegate {
            payer: k(1),
            season_acc: Some(k(2)),
            buffer_pda: k(3),
            delegation_record_pda: k(4),
            delegation_metadata_pda: k(5),
            pda: k(6),
            validator: Some(k(7)),
            config: Some(k(8)),
            owner_program: k(9),
            delegation_program: k(10),
            system_program: k(11),
        }
        .to_account_metas(None);
        assert_eq!(metas.iter().map(|m| m.pubkey.to_bytes()[0]).collect::<Vec<_>>(), (1..=11).collect::<Vec<u8>>());
    }

    #[test]
    fn commit_undelegate_encoding() {
        let b = bincode::serialize(&magicblock_magic_program_api::instruction::MagicBlockInstruction::ScheduleCommitAndUndelegate).unwrap();
        assert_eq!(b, vec![2, 0, 0, 0]);
    }
}
