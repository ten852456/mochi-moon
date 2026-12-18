//! Seasons, run by a Game Admin (docs/design/SEASON-ADMIN.md, owner decisions of 2026-12-09).
//!
//! - `Config` (["config"], once): the Game Admin, the TEE Operator and THE current season. The program upgrade
//!   authority signs `init_config` once and has no other game role.
//! - `GameSeason` (["season", id]): a season with a lifecycle, Draft → Scheduled → Active ⇄ Paused → Ended (or
//!   Draft / Scheduled → Cancelled). At most ONE season is ever Active: `activate` needs the current one Ended, and
//!   Ended / Cancelled are final (no instruction leaves them). New ids only grow (`Config.season_count`).
//! - The old `Season` accounts (random ids, no state) are "legacy": every gameplay instruction takes a `GameSeason`,
//!   so a legacy season is refused by its type; the end-of-season instructions read either kind (`season_view`).
//!
//! Who signs what (each one tested in onchain/scripts/season-e2e.mts):
//! - upgrade authority: `init_config`
//! - Game Admin: `propose_admin`, `set_operator`, `create / edit / schedule / unschedule / cancel`, `resume`,
//!   `set_season_end`, `set_season_metadata`, `activate` (early too), `end` (any time), pause, season setup
//! - TEE Operator: `pause_season` and the season setup (`init_season_secret`, `init_pool`, `init_ranking`,
//!   `init_monument`, `init_tower_board`, the SeasonSecret's `delegate` / `set_permission`, `set_season_secret`)
//! - anyone: `activate` once its start time came, `end` once its end time came (the crank); `accept_admin` by the
//!   proposed key only
use crate::*;
use anchor_lang::solana_program::bpf_loader_upgradeable;

pub const CONFIG_VERSION: u16 = 1;
pub const GAME_SEASON_VERSION: u8 = 2;

pub const S_DRAFT: u8 = 0;
pub const S_SCHEDULED: u8 = 1;
pub const S_ACTIVE: u8 = 2;
pub const S_PAUSED: u8 = 3;
pub const S_ENDED: u8 = 4;
pub const S_CANCELLED: u8 = 5;

/// shortening a running season's end needs at least this much notice unless `init_config` sets another (seconds)
pub const DEFAULT_MIN_END_NOTICE: i64 = 24 * 3600;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub version: u16,
    pub bump: u8,
    pub flags: u8,
    /// the Game Admin (a dedicated wallet; later a multisig vault)
    pub admin: Pubkey,
    /// the next admin, until they accept (`Pubkey::default()` = none)
    pub pending_admin: Pubkey,
    /// the TEE Operator (`Pubkey::default()` = none): pause + season setup only
    pub operator: Pubkey,
    /// the season that is (or last was) Active; 0 = none yet
    pub current_season: u32,
    /// the Scheduled season that comes next; 0 = none
    pub next_season: u32,
    /// the highest season id ever created: new ids are above it, so an id is never used twice
    pub season_count: u32,
    pub min_end_notice: i64,
    pub reserved: [u8; 64],
}

/// A season with a lifecycle. Same address as the old `Season` (["season", id]); a different type (discriminator).
/// The first five fields are the old `Season`'s, so the handlers that read `id`, `start_ts`, `end_ts`, `admin`
/// read the same names.
#[account]
#[derive(InitSpace)]
pub struct GameSeason {
    /// the Game Admin when the season was created (an audit record; authority is always `Config.admin`)
    pub admin: Pubkey,
    pub id: u32,
    pub start_ts: i64,
    /// once Ended, the moment it ended (an early end moves it to then): "over" is always `now >= end_ts`
    pub end_ts: i64,
    /// sha256(season secret) (RANDOMNESS.md §2): fixed while Draft, frozen from Scheduled on
    pub secret_commit: [u8; 32],
    pub version: u8,
    pub state: u8,
    /// the program's rules when it went Active (a season keeps them; a later upgrade must not change them silently)
    pub sim_version: u16,
    pub layout: u16,
    pub tower_version: u16,
    pub created_ts: i64,
    pub activated_ts: i64,
    pub paused_ts: i64,
    pub ended_ts: i64,
    /// total seconds spent Paused (shown; a pause does not move the end by itself)
    pub paused_secs: i64,
    /// sha256 of the season's off-chain metadata (name, text, art); editable any time
    pub metadata_hash: [u8; 32],
    /// layout 8: the pool shards made so far (init_pool makes shard `pools`, then counts it): shards 0..pools exist.
    /// Taken from `reserved` (same size; a season from before reads 0).
    pub pools: u16,
    pub reserved: [u8; 126],
}

pub fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[b"config"], &crate::ID).0
}
pub fn season_pda(id: u32) -> Pubkey {
    Pubkey::find_program_address(&[b"season", &id.to_le_bytes()], &crate::ID).0
}

// ---------------- the rules, as pure functions (unit tests below; the handlers only call these) ----------------

/// Who is asking, as the rules see it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Admin,
    Operator,
    Anyone,
}
pub fn role_of(c: &Config, k: &Pubkey) -> Role {
    if *k == c.admin {
        Role::Admin
    } else if c.operator != Pubkey::default() && *k == c.operator {
        Role::Operator
    } else {
        Role::Anyone
    }
}

/// may `role` run the season setup (secret, pool, ranking, monument, board) of a season in `state`?
pub fn setup_allowed(role: Role, state: u8, secret: bool) -> core::result::Result<(), GameError> {
    if role == Role::Anyone {
        return Err(GameError::NotAdmin);
    }
    // the secret reaches the TEE after it is delegated: also while the season runs (a late setup is not a hole, a
    // season with no secret only refuses begin_run)
    let ok = matches!(state, S_DRAFT | S_SCHEDULED) || (secret && matches!(state, S_ACTIVE | S_PAUSED));
    if ok { Ok(()) } else { Err(GameError::BadSeasonState) }
}

/// The season a gameplay instruction may act in: Active, inside its time.
pub fn check_active(s: &GameSeason, now: i64) -> core::result::Result<(), GameError> {
    match s.state {
        S_ACTIVE => {}
        S_PAUSED => return Err(GameError::SeasonPaused),
        _ => return Err(GameError::SeasonOver),
    }
    if now < s.start_ts || now >= s.end_ts {
        return Err(GameError::SeasonOver);
    }
    Ok(())
}

/// As `check_active`, and it is THE season (`Config.current_season`): for every instruction that writes an account
/// that outlives a season (the Tower, the Profile, the store, a board's Bright serials).
pub fn check_current(c: &Config, s: &GameSeason, now: i64) -> core::result::Result<(), GameError> {
    if c.current_season == 0 || s.id != c.current_season {
        return Err(GameError::NotCurrentSeason);
    }
    check_active(s, now)
}

/// activate: `s` (Scheduled, the queued `next`) becomes THE season. `current` is the season it replaces (required
/// when `Config.current_season` is set): it must be over (Ended, or Active / Paused past its end, which this ends).
pub fn activate(c: &mut Config, s: &mut GameSeason, current: Option<&mut GameSeason>, role: Role, now: i64) -> core::result::Result<(), GameError> {
    if s.state != S_SCHEDULED {
        return Err(GameError::BadSeasonState);
    }
    if c.next_season != s.id {
        return Err(GameError::NotNextSeason);
    }
    if role != Role::Admin && now < s.start_ts {
        return Err(GameError::TooEarly);
    }
    if now >= s.end_ts {
        return Err(GameError::BadTime);
    }
    match (c.current_season, current) {
        (0, None) => {}
        (0, Some(_)) => return Err(GameError::BadAccount),
        (_, None) => return Err(GameError::CurrentSeasonRunning),
        (id, Some(cur)) => {
            if cur.id != id {
                return Err(GameError::BadAccount);
            }
            match cur.state {
                S_ENDED => {}
                S_ACTIVE | S_PAUSED if now >= cur.end_ts => end_now(cur, now),
                _ => return Err(GameError::CurrentSeasonRunning),
            }
        }
    }
    if now < s.start_ts {
        s.start_ts = now; // the admin started it early
    }
    s.state = S_ACTIVE;
    s.activated_ts = now;
    s.sim_version = SIM_VERSION as u16;
    s.layout = LAYOUT;
    s.tower_version = mochi_engine::tower_data::TOWER_FIGHT_VERSION as u16;
    c.current_season = s.id;
    c.next_season = 0;
    Ok(())
}

fn end_now(s: &mut GameSeason, now: i64) {
    if s.state == S_PAUSED {
        s.paused_secs += now.max(s.paused_ts) - s.paused_ts;
    }
    s.state = S_ENDED;
    s.ended_ts = now;
    if s.end_ts > now {
        s.end_ts = now;
    }
}

/// end: the admin any time; anyone once its end time came (the crank)
pub fn end(s: &mut GameSeason, role: Role, now: i64) -> core::result::Result<(), GameError> {
    if !matches!(s.state, S_ACTIVE | S_PAUSED) {
        return Err(GameError::BadSeasonState);
    }
    if role != Role::Admin && now < s.end_ts {
        return Err(GameError::NotAdmin);
    }
    end_now(s, now);
    Ok(())
}

/// pause: the admin or the operator, only THE season while it runs
pub fn pause(c: &Config, s: &mut GameSeason, role: Role, now: i64) -> core::result::Result<(), GameError> {
    if role == Role::Anyone {
        return Err(GameError::NotAdmin);
    }
    if s.id != c.current_season {
        return Err(GameError::NotCurrentSeason);
    }
    if s.state != S_ACTIVE {
        return Err(GameError::BadSeasonState);
    }
    if now >= s.end_ts {
        return Err(GameError::SeasonOver);
    }
    s.state = S_PAUSED;
    s.paused_ts = now;
    Ok(())
}

/// resume: the admin only (an operator who paused cannot undo the admin's caution, nor its own mistake)
pub fn resume(s: &mut GameSeason, role: Role, now: i64) -> core::result::Result<(), GameError> {
    if role != Role::Admin {
        return Err(GameError::NotAdmin);
    }
    if s.state != S_PAUSED {
        return Err(GameError::BadSeasonState);
    }
    if now >= s.end_ts {
        return Err(GameError::SeasonOver);
    }
    s.paused_secs += now - s.paused_ts;
    s.state = S_ACTIVE;
    Ok(())
}

/// set_season_end: Draft / Scheduled freely (after the start); running: later any time, earlier only with notice
pub fn set_end(c: &Config, s: &mut GameSeason, new_end: i64, now: i64) -> core::result::Result<(), GameError> {
    if new_end <= s.start_ts {
        return Err(GameError::BadTime);
    }
    match s.state {
        S_DRAFT => {}
        S_SCHEDULED if new_end > now => {}
        S_ACTIVE | S_PAUSED => {
            if new_end <= now {
                return Err(GameError::BadTime);
            }
            if new_end < s.end_ts && new_end < now + c.min_end_notice {
                return Err(GameError::NoticeTooShort);
            }
        }
        S_SCHEDULED => return Err(GameError::BadTime),
        _ => return Err(GameError::BadSeasonState),
    }
    s.end_ts = new_end;
    Ok(())
}

/// schedule: a complete Draft becomes the next season (one queued at a time)
pub fn schedule(c: &mut Config, s: &mut GameSeason, now: i64) -> core::result::Result<(), GameError> {
    if s.state != S_DRAFT {
        return Err(GameError::BadSeasonState);
    }
    if c.next_season != 0 {
        return Err(GameError::NextSeasonTaken);
    }
    if s.secret_commit == [0; 32] || s.end_ts <= s.start_ts || s.end_ts <= now {
        return Err(GameError::BadTime);
    }
    s.state = S_SCHEDULED;
    c.next_season = s.id;
    Ok(())
}

/// unschedule: back to Draft (to edit it) before it started
pub fn unschedule(c: &mut Config, s: &mut GameSeason, now: i64) -> core::result::Result<(), GameError> {
    if s.state != S_SCHEDULED || now >= s.start_ts {
        return Err(GameError::BadSeasonState);
    }
    s.state = S_DRAFT;
    if c.next_season == s.id {
        c.next_season = 0;
    }
    Ok(())
}

/// cancel: a season that never ran, for good
pub fn cancel(c: &mut Config, s: &mut GameSeason) -> core::result::Result<(), GameError> {
    if !matches!(s.state, S_DRAFT | S_SCHEDULED) {
        return Err(GameError::BadSeasonState);
    }
    s.state = S_CANCELLED;
    if c.next_season == s.id {
        c.next_season = 0;
    }
    Ok(())
}

// ---------------- reading a season of either kind (the end-of-season instructions) ----------------

/// id and end of a season account, old (`Season`) or new (`GameSeason`); `over` = its end has come
pub struct SeasonView {
    pub id: u32,
    pub end_ts: i64,
}
pub fn season_view(acc: &AccountInfo) -> Result<SeasonView> {
    require_keys_eq!(*acc.owner, crate::ID, GameError::BadAccount);
    let data = acc.try_borrow_data()?;
    require!(data.len() >= 8, GameError::BadAccount);
    if data[..8] == *GameSeason::DISCRIMINATOR {
        let s = GameSeason::try_deserialize(&mut &data[..])?;
        return Ok(SeasonView { id: s.id, end_ts: s.end_ts });
    }
    let s = Season::try_deserialize(&mut &data[..])?;
    Ok(SeasonView { id: s.id, end_ts: s.end_ts })
}

// ---------------- accounts ----------------

#[derive(Accounts)]
pub struct InitConfig<'info> {
    /// the program's upgrade authority (pays)
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config".as_ref()], bump)]
    pub config: Account<'info, Config>,
    /// this program's ProgramData: names the upgrade authority
    #[account(
        address = Pubkey::find_program_address(&[crate::ID.as_ref()], &bpf_loader_upgradeable::ID).0,
        constraint = program_data.upgrade_authority_address == Some(authority.key()) @ GameError::NotUpgradeAuthority,
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

/// an admin-only change of the Config
#[derive(Accounts)]
pub struct ConfigAdmin<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump, has_one = admin @ GameError::NotAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(id: u32)]
pub struct CreateSeason<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump, has_one = admin @ GameError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + GameSeason::INIT_SPACE, seeds = [b"season".as_ref(), &id.to_le_bytes()], bump)]
    pub season: Account<'info, GameSeason>,
    pub system_program: Program<'info, System>,
}

/// an admin-only change of one season (and maybe the Config's `next`)
#[derive(Accounts)]
pub struct SeasonAdmin<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump, has_one = admin @ GameError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"season".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season: Account<'info, GameSeason>,
}

/// pause / end / activate: the signer's role is decided in the handler (admin, operator or anyone)
#[derive(Accounts)]
pub struct SeasonCall<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"season".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season: Account<'info, GameSeason>,
}

/// activate: + the season it replaces (none for the first) and the season's setup accounts, which must exist
/// (Solana sees them even once delegated: their address holds lamports)
#[derive(Accounts)]
pub struct ActivateSeason<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"season".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season: Account<'info, GameSeason>,
    #[account(mut, seeds = [b"season".as_ref(), &config.current_season.to_le_bytes()], bump)]
    pub current: Option<Account<'info, GameSeason>>,
    /// CHECK: existence only
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: UncheckedAccount<'info>,
    /// CHECK: existence only
    #[account(seeds = [b"ranking".as_ref(), &season.id.to_le_bytes()], bump)]
    pub ranking: UncheckedAccount<'info>,
    /// CHECK: existence only (shard 0; more shards are optional)
    #[account(seeds = [b"pool".as_ref(), &season.id.to_le_bytes(), &0u16.to_le_bytes()], bump)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: existence only
    #[account(seeds = [b"monument".as_ref(), &season.id.to_le_bytes()], bump)]
    pub monument: UncheckedAccount<'info>,
    /// CHECK: existence only
    #[account(seeds = [b"tboard".as_ref(), &season.id.to_le_bytes()], bump)]
    pub board: UncheckedAccount<'info>,
}

/// season setup by the admin or the operator: the Config and the season (Draft / Scheduled)
#[derive(Accounts)]
#[instruction(season: u32)]
pub struct SetupSeason<'info> {
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

// ---------------- handlers ----------------

pub fn do_init_config(ctx: Context<InitConfig>, admin: Pubkey, operator: Pubkey, min_end_notice: i64) -> Result<()> {
    require!(admin != Pubkey::default() && admin != operator && min_end_notice >= 0, GameError::BadArgs);
    let c = &mut ctx.accounts.config;
    c.version = CONFIG_VERSION;
    c.bump = ctx.bumps.config;
    c.admin = admin;
    c.pending_admin = Pubkey::default();
    c.operator = operator;
    c.min_end_notice = if min_end_notice == 0 { DEFAULT_MIN_END_NOTICE } else { min_end_notice };
    msg!("config: admin {} operator {}", admin, operator);
    Ok(())
}

pub fn do_propose_admin(ctx: Context<ConfigAdmin>, new_admin: Pubkey) -> Result<()> {
    let c = &mut ctx.accounts.config;
    require!(new_admin != c.operator, GameError::BadArgs);
    c.pending_admin = new_admin; // default() withdraws a proposal
    Ok(())
}

pub fn do_accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
    let c = &mut ctx.accounts.config;
    let k = ctx.accounts.new_admin.key();
    require!(c.pending_admin != Pubkey::default() && c.pending_admin == k, GameError::NotAdmin);
    c.admin = k;
    c.pending_admin = Pubkey::default();
    msg!("config: admin is now {}", k);
    Ok(())
}

pub fn do_set_operator(ctx: Context<ConfigAdmin>, operator: Pubkey) -> Result<()> {
    let c = &mut ctx.accounts.config;
    require!(operator != c.admin, GameError::BadArgs);
    c.operator = operator; // default() = no operator
    Ok(())
}

pub fn do_create_season(ctx: Context<CreateSeason>, id: u32, start_ts: i64, end_ts: i64, secret_commit: [u8; 32], metadata_hash: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let c = &mut ctx.accounts.config;
    // ids only grow (an id that is taken, e.g. by an old random-id season, is skipped by asking for a higher one)
    require!(id > c.season_count, GameError::BadSeasonId);
    require!(end_ts > start_ts && end_ts > now, GameError::BadTime);
    c.season_count = id;
    let s = &mut ctx.accounts.season;
    s.admin = c.admin;
    s.id = id;
    s.start_ts = start_ts;
    s.end_ts = end_ts;
    s.secret_commit = secret_commit;
    s.version = GAME_SEASON_VERSION;
    s.state = S_DRAFT;
    s.created_ts = now;
    s.metadata_hash = metadata_hash;
    msg!("season {}: draft", id);
    Ok(())
}

/// Draft only: times and the secret commitment
pub fn do_edit_season(ctx: Context<SeasonAdmin>, start_ts: i64, end_ts: i64, secret_commit: [u8; 32]) -> Result<()> {
    let s = &mut ctx.accounts.season;
    require!(s.state == S_DRAFT, GameError::BadSeasonState);
    require!(end_ts > start_ts, GameError::BadTime);
    s.start_ts = start_ts;
    s.end_ts = end_ts;
    s.secret_commit = secret_commit;
    Ok(())
}

pub fn do_set_season_metadata(ctx: Context<SeasonAdmin>, metadata_hash: [u8; 32]) -> Result<()> {
    ctx.accounts.season.metadata_hash = metadata_hash;
    Ok(())
}

pub fn do_schedule(ctx: Context<SeasonAdmin>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    schedule(&mut a.config, &mut a.season, now)?;
    msg!("season {}: scheduled", a.season.id);
    Ok(())
}

pub fn do_unschedule(ctx: Context<SeasonAdmin>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    unschedule(&mut a.config, &mut a.season, now)?;
    Ok(())
}

pub fn do_cancel_season(ctx: Context<SeasonAdmin>) -> Result<()> {
    let a = ctx.accounts;
    cancel(&mut a.config, &mut a.season)?;
    msg!("season {}: cancelled", a.season.id);
    Ok(())
}

pub fn do_set_end(ctx: Context<SeasonAdmin>, end_ts: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    set_end(&a.config, &mut a.season, end_ts, now)?;
    Ok(())
}

pub fn do_activate(ctx: Context<ActivateSeason>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    for acc in [&a.season_secret, &a.ranking, &a.pool, &a.monument, &a.board] {
        require!(acc.lamports() > 0, GameError::SeasonNotSetUp);
    }
    let role = role_of(&a.config, &a.signer.key());
    activate(&mut a.config, &mut a.season, a.current.as_deref_mut(), role, now)?;
    msg!("season {}: active", a.season.id);
    Ok(())
}

pub fn do_pause(ctx: Context<SeasonCall>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    let role = role_of(&a.config, &a.signer.key());
    pause(&a.config, &mut a.season, role, now)?;
    msg!("season {}: paused", a.season.id);
    Ok(())
}

pub fn do_resume(ctx: Context<SeasonCall>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    let role = role_of(&a.config, &a.signer.key());
    resume(&mut a.season, role, now)?;
    msg!("season {}: resumed", a.season.id);
    Ok(())
}

pub fn do_end(ctx: Context<SeasonCall>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    let role = role_of(&a.config, &a.signer.key());
    end(&mut a.season, role, now)?;
    msg!("season {}: ended", a.season.id);
    Ok(())
}

/// for the season setup instructions: the signer is the admin or the operator, the season is still being set up
pub fn check_setup(config: &Config, season: &GameSeason, signer: &Pubkey, secret: bool) -> Result<()> {
    setup_allowed(role_of(config, signer), season.state, secret)?;
    Ok(())
}
/// a pool shard: like the season secret, also while the season runs (a full season gets another shard)
pub fn check_pool_setup(config: &Config, season: &GameSeason, signer: &Pubkey) -> Result<()> {
    setup_allowed(role_of(config, signer), season.state, true)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn k(n: u8) -> Pubkey {
        Pubkey::new_from_array([n; 32])
    }
    fn cfg() -> Config {
        Config {
            version: 1, bump: 255, flags: 0, admin: k(1), pending_admin: Pubkey::default(), operator: k(2),
            current_season: 0, next_season: 0, season_count: 0, min_end_notice: 3600, reserved: [0; 64],
        }
    }
    fn season(id: u32, state: u8, start: i64, end: i64) -> GameSeason {
        GameSeason {
            admin: k(1), id, start_ts: start, end_ts: end, secret_commit: [7; 32], version: 2, state,
            sim_version: 0, layout: 0, tower_version: 0, created_ts: 0, activated_ts: 0, paused_ts: 0, ended_ts: 0,
            paused_secs: 0, metadata_hash: [0; 32], pools: 0, reserved: [0; 126],
        }
    }

    #[test]
    fn roles() {
        let c = cfg();
        assert_eq!(role_of(&c, &k(1)), Role::Admin);
        assert_eq!(role_of(&c, &k(2)), Role::Operator);
        assert_eq!(role_of(&c, &k(9)), Role::Anyone);
        let mut no_op = cfg();
        no_op.operator = Pubkey::default();
        assert_eq!(role_of(&no_op, &Pubkey::default()), Role::Anyone, "an unset operator is nobody");
    }

    #[test]
    fn only_one_season_is_ever_active() {
        let mut c = cfg();
        let mut a = season(1, S_DRAFT, 100, 1000);
        schedule(&mut c, &mut a, 50).unwrap();
        activate(&mut c, &mut a, None, Role::Anyone, 100).unwrap();
        assert_eq!((c.current_season, a.state), (1, S_ACTIVE));
        let mut b = season(2, S_DRAFT, 500, 2000);
        schedule(&mut c, &mut b, 120).unwrap();
        // B cannot start while A runs, whoever asks, and A must be named
        assert_eq!(activate(&mut c, &mut b, Some(&mut a), Role::Admin, 600), Err(GameError::CurrentSeasonRunning));
        assert_eq!(activate(&mut c, &mut b, None, Role::Admin, 600), Err(GameError::CurrentSeasonRunning));
        // a paused A still blocks B
        pause(&c, &mut a, Role::Operator, 600).unwrap();
        assert_eq!(activate(&mut c, &mut b, Some(&mut a), Role::Admin, 700), Err(GameError::CurrentSeasonRunning));
        // once A's end came, the crank ends A and starts B
        activate(&mut c, &mut b, Some(&mut a), Role::Anyone, 1000).unwrap();
        assert_eq!((a.state, b.state, c.current_season, c.next_season), (S_ENDED, S_ACTIVE, 2, 0));
        assert_eq!(a.paused_secs, 400);
    }

    #[test]
    fn an_ended_or_cancelled_season_never_comes_back() {
        let mut c = cfg();
        let mut a = season(1, S_DRAFT, 100, 1000);
        schedule(&mut c, &mut a, 50).unwrap();
        activate(&mut c, &mut a, None, Role::Admin, 100).unwrap();
        end(&mut a, Role::Admin, 200).unwrap();
        assert_eq!((a.state, a.end_ts), (S_ENDED, 200), "an early end moves end_ts to then");
        assert_eq!(schedule(&mut c, &mut a, 300), Err(GameError::BadSeasonState));
        assert_eq!(activate(&mut c, &mut a, None, Role::Admin, 300), Err(GameError::BadSeasonState));
        assert_eq!(resume(&mut a, Role::Admin, 300), Err(GameError::BadSeasonState));
        assert_eq!(pause(&c, &mut a, Role::Admin, 300), Err(GameError::BadSeasonState));
        assert_eq!(set_end(&c, &mut a, 5000, 300), Err(GameError::BadSeasonState));
        assert_eq!(cancel(&mut c, &mut a), Err(GameError::BadSeasonState));
        assert_eq!(check_active(&a, 150), Err(GameError::SeasonOver));
        let mut x = season(2, S_DRAFT, 100, 1000);
        cancel(&mut c, &mut x).unwrap();
        assert_eq!(schedule(&mut c, &mut x, 50), Err(GameError::BadSeasonState));
        assert_eq!(unschedule(&mut c, &mut x, 50), Err(GameError::BadSeasonState));
    }

    #[test]
    fn activation_needs_the_queued_season_at_its_time() {
        let mut c = cfg();
        let mut a = season(1, S_DRAFT, 100, 1000);
        assert_eq!(activate(&mut c, &mut a, None, Role::Admin, 100), Err(GameError::BadSeasonState), "a draft");
        schedule(&mut c, &mut a, 50).unwrap();
        let mut other = season(3, S_SCHEDULED, 100, 1000);
        assert_eq!(activate(&mut c, &mut other, None, Role::Admin, 100), Err(GameError::NotNextSeason));
        assert_eq!(activate(&mut c, &mut a, None, Role::Anyone, 99), Err(GameError::TooEarly));
        assert_eq!(activate(&mut c, &mut a, None, Role::Operator, 99), Err(GameError::TooEarly), "the operator is not the admin");
        assert_eq!(activate(&mut c, &mut a, None, Role::Admin, 1000), Err(GameError::BadTime), "past its end");
        // the admin may start it early: its start moves to now
        activate(&mut c, &mut a, None, Role::Admin, 60).unwrap();
        assert_eq!(a.start_ts, 60);
        assert_eq!(a.sim_version, SIM_VERSION as u16);
        let mut b = season(2, S_DRAFT, 500, 2000);
        assert_eq!(schedule(&mut c, &mut b, 70), Ok(()));
        let mut d = season(4, S_DRAFT, 500, 2000);
        assert_eq!(schedule(&mut c, &mut d, 70), Err(GameError::NextSeasonTaken), "one queued at a time");
        // a wrong "current" account is refused
        let mut fake = season(9, S_ENDED, 0, 10);
        assert_eq!(activate(&mut c, &mut b, Some(&mut fake), Role::Admin, 600), Err(GameError::BadAccount));
    }

    #[test]
    fn gameplay_sees_only_the_current_active_season() {
        let mut c = cfg();
        let mut a = season(1, S_DRAFT, 100, 1000);
        assert_eq!(check_current(&c, &a, 150), Err(GameError::NotCurrentSeason), "no season yet");
        schedule(&mut c, &mut a, 50).unwrap();
        assert_eq!(check_active(&a, 150), Err(GameError::SeasonOver), "scheduled is not active");
        activate(&mut c, &mut a, None, Role::Anyone, 100).unwrap();
        assert_eq!(check_current(&c, &a, 150), Ok(()));
        assert_eq!(check_current(&c, &a, 99), Err(GameError::SeasonOver), "before its start");
        assert_eq!(check_current(&c, &a, 1000), Err(GameError::SeasonOver), "its end came, even before the crank");
        let b = season(2, S_ACTIVE, 100, 1000);
        assert_eq!(check_current(&c, &b, 150), Err(GameError::NotCurrentSeason), "an Active-looking season that is not THE one");
        pause(&c, &mut a, Role::Admin, 200).unwrap();
        assert_eq!(check_current(&c, &a, 250), Err(GameError::SeasonPaused));
        resume(&mut a, Role::Admin, 300).unwrap();
        assert_eq!(check_current(&c, &a, 350), Ok(()));
        assert_eq!(a.paused_secs, 100);
    }

    #[test]
    fn operator_permissions() {
        let mut c = cfg();
        let mut a = season(1, S_DRAFT, 100, 1000);
        // setup: yes while Draft / Scheduled; the secret also while running; never for a stranger
        assert_eq!(setup_allowed(Role::Operator, S_DRAFT, false), Ok(()));
        assert_eq!(setup_allowed(Role::Anyone, S_DRAFT, false), Err(GameError::NotAdmin));
        assert_eq!(setup_allowed(Role::Operator, S_ACTIVE, false), Err(GameError::BadSeasonState));
        assert_eq!(setup_allowed(Role::Operator, S_ACTIVE, true), Ok(()));
        assert_eq!(setup_allowed(Role::Operator, S_ENDED, true), Err(GameError::BadSeasonState));
        // a pool shard may be added while the season runs (check_pool_setup), by the admin or the operator only
        assert_eq!(setup_allowed(Role::Admin, S_ACTIVE, true), Ok(()));
        assert_eq!(setup_allowed(Role::Admin, S_PAUSED, true), Ok(()));
        assert_eq!(setup_allowed(Role::Anyone, S_ACTIVE, true), Err(GameError::NotAdmin));
        schedule(&mut c, &mut a, 50).unwrap();
        // it cannot start a season early, nor end one before its time, nor resume
        assert_eq!(activate(&mut c, &mut a, None, Role::Operator, 90), Err(GameError::TooEarly));
        activate(&mut c, &mut a, None, Role::Admin, 100).unwrap();
        assert_eq!(end(&mut a, Role::Operator, 500), Err(GameError::NotAdmin));
        pause(&c, &mut a, Role::Operator, 500).unwrap();
        assert_eq!(resume(&mut a, Role::Operator, 600), Err(GameError::NotAdmin));
        assert_eq!(resume(&mut a, Role::Anyone, 600), Err(GameError::NotAdmin));
        assert_eq!(pause(&c, &mut a, Role::Anyone, 600), Err(GameError::NotAdmin));
        // the crank (anyone) ends it once due
        assert_eq!(end(&mut a, Role::Anyone, 999), Err(GameError::NotAdmin));
        end(&mut a, Role::Anyone, 1000).unwrap();
    }

    /// The Tower record (climb.rs roll_record) with the extra guard: one roll per season, never back, and a Tower
    /// made before (guard bytes zero, a legacy random season id in its record) rolls into the first new season.
    #[test]
    fn tower_record_rolls_once_per_season_and_never_back() {
        let mut t: crate::climb::Tower = bytemuck::Zeroable::zeroed();
        // a Tower from before: its record is in an old random-id season, its spare bytes are zero
        t.season = 2_208_955_428;
        t.bank = 0;
        t.first_clears = 0b0110;
        crate::climb::roll_record(&mut t, 1, 10).unwrap();
        assert_eq!((t.season, t.bank, t.first_clears, u32::from_le_bytes(t.season_guard)), (1, 1, 0, 1));
        // the same season again: no new record (first clears stay spent)
        t.first_clears = 0b0010;
        t.bank = 0;
        crate::climb::roll_record(&mut t, 1, 10).unwrap();
        assert_eq!((t.bank, t.first_clears), (0, 0b0010));
        // the next season: one new record
        crate::climb::roll_record(&mut t, 2, 11).unwrap();
        assert_eq!((t.season, t.bank, t.first_clears, u32::from_le_bytes(t.season_guard)), (2, 1, 0, 2));
        // back to season 1 (the switching attack), or to an old random id: refused, the record is untouched
        t.first_clears = 0b1111;
        assert!(crate::climb::roll_record(&mut t, 1, 12).is_err());
        assert!(crate::climb::roll_record(&mut t, 0, 12).is_err());
        assert_eq!((t.season, t.first_clears), (2, 0b1111));
    }

    #[test]
    fn the_end_moves_only_with_notice() {
        let c = cfg(); // notice 3600
        let mut a = season(1, S_ACTIVE, 0, 100_000);
        assert_eq!(set_end(&c, &mut a, 200_000, 1000), Ok(()), "later: any time");
        assert_eq!(set_end(&c, &mut a, 2000, 1000), Err(GameError::NoticeTooShort));
        assert_eq!(set_end(&c, &mut a, 4600, 1000), Ok(()), "earlier with the notice");
        assert_eq!(set_end(&c, &mut a, 900, 1000), Err(GameError::BadTime), "never into the past");
        let mut d = season(2, S_DRAFT, 500, 1000);
        assert_eq!(set_end(&c, &mut d, 400, 0), Err(GameError::BadTime), "before its start");
    }
}
