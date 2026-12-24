//! The Magic Tower on chain (stage 3 of "everything on chain"): the Hero Book and counted climbs.
//!
//! One lasting `Tower` per wallet (PDA ["tower", owner], private to its owner + session key on the TEE) holds
//! - the Hero Book: per hero its Save (the build of a finished on-chain Arena run) and the newest run that could
//!   replace it (pending), as vault.ts onRunEnd: an owned hero's first Save is kept at once (finish_run), later runs
//!   wait until the player keeps one (`book_op`)
//! - the season's Tower record: counted climbs banked (1 a day, up to 3), first clears, the best score
//! - the counted climb in progress: the team (3 Saves copied at the lock), the VRF seed, the climb state
//!
//! - the account store (store.rs: Seals, Kit, supplies, Moonstone, line rank, the Seal tray)
//!
//! A counted climb (routes/tower.ts, rules 3: the worn Seal and equipment (gear.rs), supplies; no guiding lantern):
//!   tower_lock(heroes)  spends a banked climb, copies the 3 Saves, asks the VRF for the seed (the seed does not
//!                       exist yet when the team is locked, so a climb cannot be re-rolled)
//!   tower_seed          the VRF callback: the seed, the climb starts
//!   tower_play(no, cursor) again and again (the client sends them): floors are fought one after another; a fight
//!                       that reaches the compute reserve stops between two ticks, its whole state (TSIM_SIZE bytes)
//!                       goes into the 3 slice accounts ["tslice", owner, i] and the next tower_play carries it on.
//!                       How a fight is cut up never changes it (engine test tower_chunk). The cursor makes a retried
//!                       or duplicated transaction a no-op (refused).
//!   the transaction that ends the climb pays it: ore and eggs into the Profile's town, Moonstone (weekly F20 clear,
//!   first clears F10 / F20), first clears, the board, the unused supplies back, the worn Seals and Kit worn down.
//! Practice climbs run in the browser only (same engine, nothing to pay).
//! The slices are private with no members (nobody reads a fight mid-way). The Tower is made and delegated once, at
//! setup; the slices once, before the wallet's first counted climb (`init_tower_slices`: most of the Tower's rent, not
//! paid by a wallet that never climbs). A delegated account cannot be made or grown on the TEE, and a delegation
//! copies the account through a buffer made by CPI (≤ 10,240 bytes), hence 3 slices.
use crate::*;
use mochi_engine::farm::{Farm, FloorDrop};
use mochi_engine::rng::{Fnv, Rng};
use mochi_engine::tower::{climb_start, floor_begin, floor_end, floors_for, score, ClimbState, Team, TowerHero, TowerSeal, BAND_FAIR, BAND_FULL, BAND_PURE};
use mochi_engine::tower_data::{TOWER_FIGHT_VERSION, TOWER_FLOORS};
use mochi_engine::tower_fight::{fight_init, fight_out, fight_step, new_sim, TSim, TSIM_SIZE};

pub const TOWER_MAGIC: u32 = 0x4D54_5731; // "MTW1"
pub const TOWER_LAYOUT: u16 = 1;
pub const BOARD_MAGIC: u32 = 0x4D54_4231; // "MTB1"
/// heroes (HERO_IDS)
pub const NH: usize = 10;
/// a Hero Book entry: [has, wins, losses, build…]
pub const SAVE_BYTES: usize = 3 + BUILD_BYTES;
pub const CLIMB_BYTES: usize = core::mem::size_of::<ClimbState>();
pub const NSLICES: usize = 3;
pub const SLICE_SIZE: usize = (TSIM_SIZE.div_ceil(NSLICES) + 7) / 8 * 8;
const _: () = assert!(SLICE_SIZE * NSLICES >= TSIM_SIZE && SLICE_SIZE <= 10_240);
/// the layout of a stored fight / climb: a fight is only resumed by the engine that saved it (else it restarts from
/// its floor's start: the same fight); a climb state of another layout is refused
pub const ENGINE_TAG: u32 = (TSIM_SIZE as u32) ^ ((CLIMB_BYTES as u32) << 16) ^ ((TOWER_FIGHT_VERSION as u32) << 28);

/// routes/tower.ts rules
pub const BANK_MAX: u8 = 3;
pub const ORE_PER_FLOOR: i64 = 2;
/// with equipment ore goes on to F19 (its repairs, upgrades and rerolls cost ore)
pub const ORE_FLOORS: i64 = 19;
pub const FIRST_CLEARS: [u8; 4] = [5, 10, 15, 20];
/// stardust a cleared floor pays on chain (owner 2026-12-17: "each floor gets a little"): a monster floor 1, a boss
/// floor 3 (at most 28 a climb, about a 3-win Arena run); into the Profile like a run's stardust
pub const DUST_FLOOR: i64 = 1;
pub const DUST_BOSS: i64 = 3;
/// the stardust a climb that cleared floors 1..=reached pays (towerChain.ts climbDust mirrors it)
pub fn climb_dust(floors: &[mochi_engine::tower::Floor], reached: u8) -> i64 {
    floors.iter().take(reached as usize).map(|f| if f.kind != 0 { DUST_BOSS } else { DUST_FLOOR }).sum()
}
/// the town's ore (farm res index: wood, ore, crystal)
const RES_ORE: usize = 1;
/// vault.ts dayOf: game days count from 2026-11-30 00:00 (UTC+7)
pub const CLOCK_EPOCH_MS: i64 = 1_795_971_600_000;
const DAY_MS: i64 = 86_400_000;

/// A transaction plays at most `budget` fight ticks (the client's choice; a starting floor counts FLOOR_TICKS).
/// Not the remaining compute: devnet has the sol_remaining_compute_units syscall switched off (feature
/// 5TuppMutoyzhUSfuYdhgzD47F92GL1g89KpCZQKqedxP inactive, 2026-12-04), so a build that calls it cannot be deployed.
/// A budget too large for the compute limit fails the transaction with no change; the client retries with half.
/// The fight resumes bit-exact from its slices, so where a transaction stops never changes the result.
pub const FLOOR_TICKS: u32 = 64;
/// at least this many ticks (a budget of 0 would play nothing)
pub const MIN_BUDGET: u32 = 16;

pub const TS_IDLE: u8 = 0;
/// locked, waiting for the VRF seed
pub const TS_SEEDING: u8 = 1;
pub const TS_CLIMBING: u8 = 2;
/// the last climb is over and paid (its result stays readable)
pub const TS_DONE: u8 = 3;


const TOWER_BODY: usize = 4 * 8 + 2 * 32 + 11 * 4 + 2 + 10 + 3 * BUILD_BYTES + CLIMB_BYTES + 2 * NH * SAVE_BYTES + 1 + store::STORE_SIZE + 40;
pub const TOWER_PAD: usize = (8 - TOWER_BODY % 8) % 8;

/// One per wallet, for good. Private to its owner + session key (TEE permission).
#[account(zero_copy)]
pub struct Tower {
    pub session_expiry: i64,
    /// slot of the lock / the last seed request (retry after VRF_TIMEOUT_SLOTS)
    pub lock_slot: u64,
    /// the last climb's board score (routes/tower.ts score), the season's best
    pub score: i64,
    pub best: i64,
    pub owner: Pubkey,
    pub session_key: Pubkey,
    pub magic: u32,
    /// counted climbs ever locked (the current / last one's number)
    pub climb_no: u32,
    /// transactions played of the current climb (the next tower_play must name it)
    pub cursor: u32,
    pub seed: u32,
    /// the record's season and game day (bank, first clears)
    pub season: u32,
    pub day: u32,
    /// the climb's season and day (its floors)
    pub climb_season: u32,
    pub climb_day: u32,
    /// counted climbs finished this season
    pub climbs: u32,
    pub engine_tag: u32,
    /// Arena runs recorded in the Hero Book
    pub runs: u32,
    pub layout: u16,
    pub state: u8,
    pub bank: u8,
    /// bit k = FIRST_CLEARS[k] cleared this season
    pub first_clears: u8,
    /// a floor fight is saved in the slices
    pub fight_on: u8,
    /// the last climb's result: floor reached, ore paid, eggs got / missed (full bag), first clears it made (bits)
    pub reached: u8,
    pub ore: u8,
    pub eggs_got: u8,
    pub eggs_missed: u8,
    pub first_new: u8,
    /// Moonstone the last climb gave
    pub moon_new: u8,
    /// the climb's team: front, middle, back (builds as the Saves were at the lock)
    pub team: [u8; 3 * BUILD_BYTES],
    /// mochi_engine::tower::ClimbState (as before the current floor's start)
    pub climb: [u8; CLIMB_BYTES],
    /// Hero Book: per hero (HERO_IDS index) its Save and its pending run
    pub saves: [u8; NH * SAVE_BYTES],
    pub pending: [u8; NH * SAVE_BYTES],
    pub _p2: u8,
    /// the account store (offset 2,576)
    pub store: store::Store,
    /// the counted climb's pure / fair scores (routes/tower.ts board columns: played before the full climb when a
    /// hero wears a Seal or Kit, else equal to the full climb's)
    pub band_score: [i64; 2],
    /// the season's best pure / fair scores
    pub band_best: [i64; 2],
    /// the band being played: BAND_PURE, BAND_FAIR, then BAND_FULL (which pays)
    pub band: u8,
    pub band_reached: [u8; 2],
    /// defence in depth (owner 2026-12-09): the highest new-style season id (Config ids, which only grow) this
    /// Tower's record has rolled into, little-endian; 0 = none yet (these bytes were spare padding, zero in every
    /// Tower made before). roll_record refuses to roll into a lower or equal id. The Config current-season check
    /// is the real guard; this one holds even if that check were ever missed.
    pub season_guard: [u8; 4],
    /// stardust the last climb paid (climb_dust; was padding, 0 in every Tower made before)
    pub dust_new: u8,
    pub _pad: [u8; TOWER_PAD],
}
// the browser reads the Tower at fixed offsets (features/chain/towerChain.ts): climb state 224 B, the store at 2,576,
// the band scores at 3,624, Tower 3,664 B
const _: () = assert!(CLIMB_BYTES == 224 && core::mem::size_of::<Tower>() == TOWER_BODY + TOWER_PAD && TOWER_BODY + TOWER_PAD == 3664);
const _: () = assert!(core::mem::offset_of!(Tower, store) == 2576 && core::mem::offset_of!(Tower, band_score) == 3624);

#[zero_copy]
#[derive(Default)]
pub struct BoardEntry {
    pub score: i64,
    pub slot: u64,
    pub player: Pubkey,
    pub team: [u8; 3],
    pub reached: u8,
    pub _p: [u8; 4],
}
pub const BOARD_N: usize = 20;
/// A season's Tower board (PDA ["tboard", season]): public; per column (pure, fair, full) each player's best counted
/// climb, the top BOARD_N.
#[account(zero_copy)]
pub struct TowerBoard {
    pub magic: u32,
    pub season: u32,
    /// Bright Seals made this season (the next serial)
    pub brights: u32,
    pub _r: u32,
    /// entries used per column (pure, fair, full; the 4th unused)
    pub used: [u32; 4],
    pub cols: [[BoardEntry; BOARD_N]; 3],
}
const _: () = assert!(8 + core::mem::size_of::<TowerBoard>() <= 10_240);

pub fn tower_pda(owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"tower", owner.as_ref()], &crate::ID).0
}
fn slice_pda(owner: &Pubkey, i: u16) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"tslice", owner.as_ref(), &i.to_le_bytes()], &crate::ID)
}

pub(crate) fn game_day(now_ms: i64) -> u32 {
    core::cmp::max(0, (now_ms - CLOCK_EPOCH_MS).div_euclid(DAY_MS)) as u32
}

pub fn check_tower(t: &Tower) -> Result<()> {
    require!(t.magic == TOWER_MAGIC && t.layout == TOWER_LAYOUT, GameError::BadLayout);
    Ok(())
}
/// owner or their unexpired session key
pub fn tower_signer(t: &Tower, signer: &Signer) -> Result<()> {
    check_tower(t)?;
    let k = signer.key();
    let session_ok = k != Pubkey::default() && t.session_key == k && Clock::get()?.unix_timestamp < t.session_expiry;
    require!(t.owner == k || session_ok, GameError::NotOwner);
    Ok(())
}
/// the season's record: a new season starts at 1 banked climb, each new day banks one more (up to BANK_MAX). A new
/// record only for a season above every one this Tower rolled into before (season_guard): a record never goes back.
pub fn roll_record(t: &mut Tower, sid: u32, day: u32) -> Result<()> {
    if t.season != sid {
        let guard = u32::from_le_bytes(t.season_guard);
        require!(sid > guard, GameError::NotCurrentSeason);
        t.season_guard = sid.to_le_bytes();
        t.season = sid;
        t.day = day;
        t.bank = 1;
        t.first_clears = 0;
        t.climbs = 0;
        t.best = 0;
        t.band_best = [0; 2];
    } else if t.day != day {
        if day > t.day {
            t.bank = core::cmp::min(BANK_MAX as u32, t.bank as u32 + (day - t.day)) as u8;
        }
        t.day = day;
    }
    Ok(())
}

fn read_climb(t: &Tower) -> ClimbState {
    unsafe { core::ptr::read_unaligned(t.climb.as_ptr() as *const ClimbState) }
}
fn write_climb(t: &mut Tower, c: &ClimbState) {
    unsafe { core::ptr::write_unaligned(t.climb.as_mut_ptr() as *mut ClimbState, *c) }
}
/// the climb's team as locked: builds, the worn Seal and Kit, the supplies taken (store.rs lock_gear)
fn team_of(t: &Tower) -> Team {
    let s = &t.store;
    let mut team = Team { supply_rule: s.climb_take[0], ration: s.climb_take[1] as i64, spare_heart: s.climb_take[2] as i64, ..Team::default() };
    for i in 0..3 {
        let b: &[u8; BUILD_BYTES] = t.team[i * BUILD_BYTES..(i + 1) * BUILD_BYTES].try_into().unwrap();
        let g = &s.climb_gear[i * 8..i * 8 + 8];
        let kit = s.climb_rules != 3;
        team.heroes[i] = TowerHero {
            build: read_build(b),
            seal: if g[0] == 1 { Some(TowerSeal { line: g[1], grade_d: g[2] == 1, roll: g[3] as i64, late: g[4] == 1, mutated: g[5] == 1 }) } else { None },
            kit_tier: if kit { g[6] } else { 0 },
            kit_line: if kit { g[7] } else { 10 },
            gear: if kit { 0 } else { u16::from_le_bytes([g[6], g[7]]) },
        };
    }
    team
}

fn slice_infos<'a, 'info>(a: &'a TowerPlay<'info>) -> [&'a AccountInfo<'info>; NSLICES] {
    [a.s0.as_ref(), a.s1.as_ref(), a.s2.as_ref()]
}
fn check_slices(sl: &[&AccountInfo; NSLICES], owner: &Pubkey) -> Result<()> {
    for (i, a) in sl.iter().enumerate() {
        require_keys_eq!(*a.owner, crate::ID, GameError::BadAccount);
        require_keys_eq!(a.key(), slice_pda(owner, i as u16).0, GameError::BadAccount);
        require!(a.data_len() == SLICE_SIZE, GameError::BadAccount);
    }
    Ok(())
}
fn sim_bytes(s: &mut TSim) -> &mut [u8] {
    unsafe { core::slice::from_raw_parts_mut(s as *mut TSim as *mut u8, TSIM_SIZE) }
}
fn save_sim(s: &mut TSim, sl: &[&AccountInfo; NSLICES]) -> Result<()> {
    let raw = sim_bytes(s);
    for (i, a) in sl.iter().enumerate() {
        let lo = i * SLICE_SIZE;
        let hi = core::cmp::min(TSIM_SIZE, lo + SLICE_SIZE);
        a.try_borrow_mut_data()?[..hi - lo].copy_from_slice(&raw[lo..hi]);
    }
    Ok(())
}
fn load_sim(s: &mut TSim, sl: &[&AccountInfo; NSLICES]) -> Result<()> {
    let raw = sim_bytes(s);
    for (i, a) in sl.iter().enumerate() {
        let lo = i * SLICE_SIZE;
        let hi = core::cmp::min(TSIM_SIZE, lo + SLICE_SIZE);
        raw[lo..hi].copy_from_slice(&a.try_borrow_data()?[..hi - lo]);
    }
    Ok(())
}

// ---------------- setup (Solana) ----------------

/// Make the wallet's Tower (owner pays the rent + the TEE permission's rent). Its fight slices come later
/// (`init_tower_slices`, before the first counted climb): a wallet that never climbs never pays for them.
pub fn do_init_tower(ctx: Context<InitTower>) -> Result<()> {
    let a = &ctx.accounts;
    prefund(&a.owner, &a.tower.to_account_info(), &a.system_program, 2)?;
    let mut t = a.tower.load_init()?;
    t.magic = TOWER_MAGIC;
    t.layout = TOWER_LAYOUT;
    t.store.claim_day = u32::MAX;
    t.store.overtime_day = u32::MAX;
    t.band = BAND_FULL;
    t.owner = a.owner.key();
    t.state = TS_IDLE;
    Ok(())
}

/// Make the wallet's 3 Tower fight slices (only `tower_play` uses them; the owner pays the rent + the TEE permissions'
/// rent). Idempotent: a slice made before (by an interrupted attempt; here or delegated to the TEE) is left as it is.
/// Only this program can give data to a slice's address (it signs for the PDA), so the right size means it is ours.
pub fn do_init_tower_slices(ctx: Context<InitTowerSlices>) -> Result<()> {
    let a = &ctx.accounts;
    let owner = a.owner.key();
    let rent = Rent::get()?.minimum_balance(SLICE_SIZE);
    for (i, acc) in [&a.s0, &a.s1, &a.s2].into_iter().enumerate() {
        let acc = acc.to_account_info();
        let (pda, bump) = slice_pda(&owner, i as u16);
        require_keys_eq!(acc.key(), pda, GameError::BadAccount);
        if acc.data_len() == SLICE_SIZE && *acc.owner != anchor_lang::system_program::ID {
            continue;
        }
        require!(acc.data_len() == 0 && *acc.owner == anchor_lang::system_program::ID, GameError::BadAccount);
        let (ib, bb) = ((i as u16).to_le_bytes(), [bump]);
        let seeds: [&[u8]; 4] = [b"tslice", owner.as_ref(), &ib, &bb];
        let sys = a.system_program.key();
        // top up (lamports someone sent to the address count), then allocate + assign as the PDA: an address that
        // received lamports before can still be made (a plain create_account would fail on it for good)
        let need = rent.saturating_sub(acc.lamports());
        if need > 0 {
            transfer(CpiContext::new(sys, Transfer { from: a.owner.to_account_info(), to: acc.clone() }), need)?;
        }
        anchor_lang::system_program::allocate(
            CpiContext::new_with_signer(sys, anchor_lang::system_program::Allocate { account_to_allocate: acc.clone() }, &[&seeds[..]]),
            SLICE_SIZE as u64,
        )?;
        anchor_lang::system_program::assign(
            CpiContext::new_with_signer(sys, anchor_lang::system_program::Assign { account_to_assign: acc.clone() }, &[&seeds[..]]),
            &crate::ID,
        )?;
        prefund(&a.owner, &acc, &a.system_program, 0)?;
    }
    Ok(())
}

pub fn do_init_board(ctx: Context<InitTowerBoard>, season: u32) -> Result<()> {
    check_setup(&ctx.accounts.config, &ctx.accounts.season_acc, &ctx.accounts.payer.key(), false)?;
    prefund(&ctx.accounts.payer, &ctx.accounts.board.to_account_info(), &ctx.accounts.system_program, 0)?;
    let mut b = ctx.accounts.board.load_init()?;
    b.magic = BOARD_MAGIC;
    b.season = season;
    Ok(())
}

pub fn do_set_tower_session(ctx: Context<TowerOwner>, key: Pubkey, expiry: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(expiry > now && expiry <= now + MAX_SESSION && key != Pubkey::default(), GameError::BadTime);
    let mut t = ctx.accounts.tower.load_mut()?;
    check_tower(&t)?;
    require_keys_eq!(t.owner, ctx.accounts.owner.key(), GameError::NotOwner);
    t.session_key = key;
    t.session_expiry = expiry;
    Ok(())
}
pub fn do_revoke_tower_session(ctx: Context<TowerOwner>) -> Result<()> {
    let mut t = ctx.accounts.tower.load_mut()?;
    check_tower(&t)?;
    require_keys_eq!(t.owner, ctx.accounts.owner.key(), GameError::NotOwner);
    t.session_key = Pubkey::default();
    t.session_expiry = 0;
    Ok(())
}

// ---------------- Hero Book ----------------

/// finish_run: the run's build into the Hero Book (vault.ts onRunEnd): an owned hero's first Save is kept at once,
/// else the run waits as pending. `tower` = the owner's Tower (optional account of finish_run; skipped if not made).
/// Then the store's run end: line rank and the Seal offer (`rnd`: from the run's VRF secret).
#[allow(clippy::too_many_arguments)]
/// `sprint`: a Moon Sprint build is never a Hero Book Save (vault.ts onRunEnd: made with other run rules, it never
/// climbs the Tower); its line rank and Seal follow the Sprint rules (store.rs on_run_end)
pub fn book_run(tower: &AccountInfo, owner: &Pubkey, prof: &Profile, b: &[u8; BUILD_BYTES], wins: i64, losses: i64, sprint: bool, rnd: [u32; 2], now: i64) -> Result<()> {
    require_keys_eq!(tower.key(), tower_pda(owner), GameError::BadAccount);
    if *tower.owner != crate::ID {
        return Ok(()); // no Tower set up yet: the run is not recorded
    }
    let mut t = view_mut::<Tower>(tower)?;
    check_tower(&t)?;
    require_keys_eq!(t.owner, *owner, GameError::BadAccount);
    let h = b[0] as usize;
    require!(h < NH, GameError::BadArgs);
    let owned = Farm::from_bytes(&prof.farm).owns_hero(h as u8);
    let mut e = [0u8; SAVE_BYTES];
    e[0] = 1;
    e[1] = wins.clamp(0, 255) as u8;
    e[2] = losses.clamp(0, 255) as u8;
    e[3..].copy_from_slice(b);
    let at = h * SAVE_BYTES;
    if sprint {
        // no Save, and a Save or a pending run already there stays as it is
    } else if owned && t.saves[at] == 0 {
        t.saves[at..at + SAVE_BYTES].copy_from_slice(&e);
        t.pending[at] = 0;
    } else {
        t.pending[at..at + SAVE_BYTES].copy_from_slice(&e);
    }
    t.runs += 1;
    store::on_run_end(&mut t.store, h as u8, wins, losses, sprint, now, rnd);
    Ok(())
}

// ---------------- counted climb ----------------

/// LOCK: 3 different owned heroes with a Save, each with the Seal and Kit it wears; the supply rule and the supplies
/// taken (0-2 each, out of the store until the climb's end); spends a banked climb; asks the VRF for the seed.
pub fn do_lock(ctx: Context<TowerLock>, heroes: [u8; 3], rule: u8, ration: u8, spare: u8) -> Result<()> {
    let a = &ctx.accounts;
    // the Tower outlives the season: only THE season may open its record (Config), not any season passed in
    season_current(&a.config, &a.season)?;
    // a season keeps the Tower rules it went Active with: a program with other floors climbs only in a newer season
    require!(a.season.tower_version == TOWER_FIGHT_VERSION as u16, GameError::SimVersion);
    let (sid, day, slot) = (a.season.id, game_day(town::now_ms()?), Clock::get()?.slot);
    let (owner, no) = {
        let mut t = a.tower.load_mut()?;
        tower_signer(&t, &a.signer)?;
        let p = a.profile.load()?;
        town::check_profile_of(&p, &t.owner)?;
        require!(t.state == TS_IDLE || t.state == TS_DONE, GameError::FightInProgress);
        require!(heroes[0] != heroes[1] && heroes[0] != heroes[2] && heroes[1] != heroes[2], GameError::BadArgs);
        let f = Farm::from_bytes(&p.farm);
        for &h in &heroes {
            require!((h as usize) < NH && f.owns_hero(h), GameError::NotOwner);
            require!(t.saves[h as usize * SAVE_BYTES] == 1, GameError::NoSave);
        }
        require!(t.store.crack_state == store::CR_NONE, GameError::Pending);
        roll_record(&mut t, sid, day)?;
        require!(t.bank >= 1, GameError::NoClimbLeft);
        {
            let mut g = a.gear.load_mut()?;
            gear::check_gear(&g, &t.owner)?;
            let sets = gear::lock_sets(&mut g, &heroes, t.climb_no + 1);
            store::lock_gear(&mut t.store, &sets, &heroes, rule, ration, spare)?;
        }
        t.bank -= 1;
        for (i, &h) in heroes.iter().enumerate() {
            let at = h as usize * SAVE_BYTES + 3;
            let b: [u8; BUILD_BYTES] = t.saves[at..at + BUILD_BYTES].try_into().unwrap();
            t.team[i * BUILD_BYTES..(i + 1) * BUILD_BYTES].copy_from_slice(&b);
        }
        t.climb_no += 1;
        t.climb_season = sid;
        t.climb_day = day;
        t.cursor = 0;
        t.fight_on = 0;
        t.seed = 0;
        t.reached = 0;
        t.ore = 0;
        t.eggs_got = 0;
        t.eggs_missed = 0;
        t.first_new = 0;
        t.moon_new = 0;
        t.dust_new = 0;
        t.score = 0;
        t.state = TS_SEEDING;
        t.lock_slot = slot;
        (t.owner, t.climb_no)
    };
    request_seed(&ctx, owner, no)
}

/// the seed request again, once the last one timed out (VRF_TIMEOUT_SLOTS)
pub fn do_retry_seed(ctx: Context<TowerLock>) -> Result<()> {
    let slot = Clock::get()?.slot;
    let (owner, no) = {
        let mut t = ctx.accounts.tower.load_mut()?;
        tower_signer(&t, &ctx.accounts.signer)?;
        require!(t.state == TS_SEEDING, GameError::BadStatus);
        require!(slot >= t.lock_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
        t.lock_slot = slot;
        (t.owner, t.climb_no)
    };
    request_seed(&ctx, owner, no)
}

fn request_seed(ctx: &Context<TowerLock>, owner: Pubkey, no: u32) -> Result<()> {
    let a = &ctx.accounts;
    let caller_seed = hashv(&[&b"mochi-tower"[..], owner.as_ref(), &no.to_le_bytes()[..]]).to_bytes();
    let metas = [(a.tower.key(), true)];
    let ix = vrf_request_ix(a.signer.key(), a.oracle_queue.key(), &caller_seed, instruction::TowerSeed::DISCRIMINATOR, &metas, &no.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // local validator: the admin answers with `local_tower_seed`
    }
    invoke_vrf(&ix, a.signer.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}

/// SEED (the VRF callback): once per climb (another number is refused); the climb starts.
pub fn do_seed(tower: &AccountLoader<Tower>, randomness: &[u8; 32], no: u32) -> Result<()> {
    let mut t = tower.load_mut()?;
    check_tower(&t)?;
    require!(t.state == TS_SEEDING && t.climb_no == no, GameError::StaleCallback);
    t.seed = u32_of(&hashv(&[&b"mochi-tower"[..], &randomness[..], t.owner.as_ref(), &no.to_le_bytes()[..]]).to_bytes());
    let team = team_of(&t);
    // pure and fair differ from full only with a Seal or equipment worn: else only the full climb is played
    let band = if geared(&team) { BAND_PURE } else { BAND_FULL };
    t.band = band;
    t.band_score = [0; 2];
    t.band_reached = [0; 2];
    let c = climb_start(&team, band, t.store.climb_rules == 3);
    write_climb(&mut t, &c);
    t.engine_tag = ENGINE_TAG;
    t.state = TS_CLIMBING;
    Ok(())
}

/// PLAY: carry the climb on for up to `budget` fight ticks (whole floors, or a floor's fight in chunks); the
/// transaction that ends the climb pays it. `no` / `cursor` must name the climb and this transaction's place.
pub fn do_play(ctx: Context<TowerPlay>, no: u32, cursor: u32, budget: u32) -> Result<()> {
    let budget = core::cmp::max(budget, MIN_BUDGET);
    let a = &ctx.accounts;
    let sl = slice_infos(a);
    let mut t = a.tower.load_mut()?;
    tower_signer(&t, &a.signer)?;
    require!(t.state == TS_CLIMBING && t.climb_no == no && t.cursor == cursor, GameError::StaleChunk);
    require!(t.engine_tag == ENGINE_TAG || t.fight_on == 1, GameError::BadLayout);
    check_slices(&sl, &t.owner)?;
    t.cursor += 1;
    let team = team_of(&t);
    // a climb locked before the equipment program carries on by the Kit rules
    let rules3 = t.store.climb_rules == 3;
    let floors = floors_for(t.climb_season as u64, t.climb_day as u64, rules3);
    let seed = t.seed;
    // `c`: the climb as before the floor being fought (it changes only when a floor ends)
    let mut c = read_climb(&t);
    let mut sim: Option<Box<TSim>> = None;
    let used = core::cell::Cell::new(0u32);
    let mut stop = || {
        used.set(used.get() + 1);
        used.get() >= budget
    };
    loop {
        if used.get() >= budget {
            break;
        }
        let mut w = c;
        let Some(input) = floor_begin(&team, &floors, seed, &mut w, TOWER_FLOORS) else {
            if t.band != BAND_FULL {
                // a board column climb ended (pure, then fair): its score, then the next band from floor 1
                let k = if t.band == BAND_PURE { 0 } else { 1 };
                t.band_score[k] = score(&w);
                t.band_reached[k] = w.reached;
                t.band = if t.band == BAND_PURE { BAND_FAIR } else { BAND_FULL };
                c = climb_start(&team, t.band, rules3);
                t.fight_on = 0;
                write_climb(&mut t, &c);
                continue;
            }
            if !geared(&team) {
                t.band_score = [score(&w); 2];
                t.band_reached = [w.reached; 2];
            }
            write_climb(&mut t, &w);
            let mut p = a.profile.load_mut()?;
            town::check_profile_of(&p, &t.owner)?;
            pay_climb(&mut t, &mut p, &w, &floors, a.board.as_ref())?;
            if rules3 {
                let mut g = a.gear.load_mut()?;
                gear::check_gear(&g, &t.owner)?;
                gear::climb_drops(&mut g, w.reached, t.seed, t.climb_no);
            }
            msg!("tower_play ticks {} of {} (paid)", used.get(), budget);
            return Ok(());
        };
        let s = sim.get_or_insert_with(new_sim);
        if t.fight_on == 1 && t.engine_tag == ENGINE_TAG {
            load_sim(s, &sl)?;
        } else {
            // a new floor (or a fight saved by another engine: the same fight again from its start)
            fight_init(s, &input);
            used.set(used.get().saturating_add(FLOOR_TICKS));
            t.engine_tag = ENGINE_TAG;
            t.fight_on = 1;
        }
        if !fight_step(s, 0, &mut stop, None) {
            save_sim(s, &sl)?;
            break;
        }
        let r = fight_out(s);
        floor_end(&team, &floors, &mut w, TOWER_FLOORS, &r);
        c = w;
        t.fight_on = 0;
        write_climb(&mut t, &c);
    }
    write_climb(&mut t, &c);
    msg!("tower_play ticks {} of {}", used.get(), budget);
    Ok(())
}

/// a climb's end (routes/tower.ts, counted): ore F1-19, eggs from cleared floors, first clears, the board
fn pay_climb(t: &mut Tower, p: &mut Profile, c: &ClimbState, floors: &[mochi_engine::tower::Floor; TOWER_FLOORS], board: Option<&UncheckedAccount>) -> Result<()> {
    let now = town::now_ms()?;
    let sc = score(c);
    t.score = sc;
    t.reached = c.reached;
    let mut f = Farm::from_bytes(&p.farm);
    let ore = ORE_PER_FLOOR * core::cmp::min(ORE_FLOORS, c.reached as i64);
    f.res[RES_ORE] += ore;
    t.ore = ore as u8;
    // eggs: each cleared floor may drop one (randomness: the climb's VRF seed)
    let mut drops = [FloorDrop::default(); TOWER_FLOORS];
    let nf = c.fought as usize;
    for (k, d) in drops[..nf].iter_mut().enumerate() {
        *d = FloorDrop { n: floors[k].n as i64, boss: floors[k].kind != 0, cleared: k + 1 < nf || c.last_cleared };
    }
    let mut rng = Rng::new(Fnv::new().s("tower-eggs").n(t.seed as u64).n(t.climb_no as u64).get());
    let (got, missed) = f.tower_eggs(&drops[..nf], &mut rng, now);
    t.eggs_got = got as u8;
    t.eggs_missed = missed as u8;
    f.updated_at = now;
    p.farm = *f.as_bytes();
    // stardust: a little for every floor cleared
    let dust = climb_dust(floors, c.reached);
    p.stardust += dust;
    t.dust_new = dust as u8;
    // the store: unused supplies back, the worn Seals and Kit worn down
    store::climb_end_gear(&mut t.store, c.used_ration, c.used_heart);
    // Moonstone: a counted clear of F20 (weekly cap); first clears this season, F10 / F20 give 1 bound each
    let mut moon = 0;
    if c.reached as usize >= TOWER_FLOORS {
        moon += store::grant_moonstone(&mut t.store, 1, true, now);
    }
    t.first_new = 0;
    for (k, &fl) in FIRST_CLEARS.iter().enumerate() {
        if c.reached >= fl && t.first_clears & (1 << k) == 0 {
            t.first_clears |= 1 << k;
            t.first_new |= 1 << k;
            if fl == 10 || fl == 20 {
                moon += store::grant_moonstone(&mut t.store, 1, false, now);
            }
        }
    }
    t.moon_new = moon;
    // the season record (the climb counts in the season it was locked in)
    if t.season == t.climb_season {
        t.climbs += 1;
        t.best = core::cmp::max(t.best, sc);
        for k in 0..2 {
            t.band_best[k] = core::cmp::max(t.band_best[k], t.band_score[k]);
        }
    }
    let heroes: [u8; 3] = [t.team[0], t.team[BUILD_BYTES], t.team[2 * BUILD_BYTES]];
    if let Some(b) = board {
        let cols = [(t.band_score[0], t.band_reached[0]), (t.band_score[1], t.band_reached[1]), (sc, c.reached)];
        board_add(b, t.climb_season, t.owner, cols, heroes)?;
    }
    t.state = TS_DONE;
    t.fight_on = 0;
    msg!("tower climb {} done: F{} score {} ore {} dust {} eggs {}/{}", t.climb_no, c.reached, sc, ore, dust, got, missed);
    Ok(())
}

/// the season board: a player's best climb (a tie keeps the earlier one), the top BOARD_N. Skipped if the season's
/// board was never made.
fn board_add(acc: &AccountInfo, season: u32, player: Pubkey, cols: [(i64, u8); 3], team: [u8; 3]) -> Result<()> {
    let (want, _) = Pubkey::find_program_address(&[b"tboard", &season.to_le_bytes()], &crate::ID);
    require_keys_eq!(acc.key(), want, GameError::BadAccount);
    if *acc.owner != crate::ID {
        return Ok(());
    }
    let mut b = view_mut::<TowerBoard>(acc)?;
    require!(b.magic == BOARD_MAGIC && b.season == season, GameError::BadAccount);
    let slot = Clock::get()?.slot;
    for (k, &(sc, reached)) in cols.iter().enumerate() {
        let e = BoardEntry { score: sc, slot, player, team, reached, _p: [0; 4] };
        let n = b.used[k] as usize;
        let list = &mut b.cols[k];
        if let Some(i) = list[..n].iter().position(|x| x.player == player) {
            if sc > list[i].score {
                list[i] = e;
            }
        } else if n < BOARD_N {
            list[n] = e;
            b.used[k] += 1;
        } else {
            // replaces the lowest (the latest of the lowest) if better
            let (mut lo, mut li) = (i64::MAX, 0);
            for (i, x) in list.iter().enumerate() {
                if x.score < lo || (x.score == lo && x.slot > list[li].slot) {
                    lo = x.score;
                    li = i;
                }
            }
            if sc > lo {
                list[li] = e;
            }
        }
    }
    Ok(())
}
/// a hero of the team wears a Seal or equipment (the pure / fair / full climbs differ)
fn geared(team: &Team) -> bool {
    team.heroes.iter().any(|h| h.seal.is_some() || h.kit_tier > 0 || h.gear != 0)
}

// ---------------- accounts ----------------

#[derive(Accounts)]
pub struct InitTower<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + core::mem::size_of::<Tower>(), seeds = [b"tower".as_ref(), owner.key().as_ref()], bump)]
    pub tower: AccountLoader<'info, Tower>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitTowerSlices<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: ["tslice", owner, 0], created here (address checked against the owner)
    #[account(mut)]
    pub s0: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 1]
    #[account(mut)]
    pub s1: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 2]
    #[account(mut)]
    pub s2: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct InitTowerBoard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + core::mem::size_of::<TowerBoard>(), seeds = [b"tboard".as_ref(), &season.to_le_bytes()], bump)]
    pub board: AccountLoader<'info, TowerBoard>,
    pub system_program: Program<'info, System>,
    /// the Game Admin or the TEE Operator (`payer` above), for a season being set up
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

#[derive(Accounts)]
pub struct TowerOwner<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"tower".as_ref(), owner.key().as_ref()], bump)]
    pub tower: AccountLoader<'info, Tower>,
}

/// tower_lock / retry_tower_seed: + the VRF request accounts
#[derive(Accounts)]
pub struct TowerLock<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    pub profile: AccountLoader<'info, Profile>,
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
    /// the Config: the season must be THE current one
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// the wallet's equipment (gear.rs; checked: the Tower owner's)
    #[account(mut)]
    pub gear: AccountLoader<'info, gear::Gear>,
}

#[derive(Accounts)]
pub struct TowerSeed<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalTowerSeed<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
}

#[derive(Accounts)]
pub struct TowerPlay<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    /// the town the climb pays into (checked: the Tower owner's)
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    /// CHECK: ["tslice", owner, 0], checked in check_slices
    #[account(mut)]
    pub s0: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 1]
    #[account(mut)]
    pub s1: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 2]
    #[account(mut)]
    pub s2: UncheckedAccount<'info>,
    /// CHECK: ["tboard", the climb's season] (checked in board_add; may not exist)
    #[account(mut)]
    pub board: Option<UncheckedAccount<'info>>,
    /// the wallet's equipment: boss drops (checked at the payout)
    #[account(mut)]
    pub gear: AccountLoader<'info, gear::Gear>,
}

#[cfg(test)]
mod dust_tests {
    use super::*;
    #[test]
    fn floor_stardust_is_small() {
        let floors = floors_for(7, 20_000, true);
        let bosses: Vec<u8> = floors.iter().filter(|f| f.kind != 0).map(|f| f.n).collect();
        assert_eq!(bosses, vec![5, 10, 15, 20]);
        assert_eq!(climb_dust(&floors, 0), 0);
        assert_eq!(climb_dust(&floors, 4), 4);
        assert_eq!(climb_dust(&floors, 5), 7);
        assert_eq!(climb_dust(&floors, 20), 28);
        // the Tower's spare byte holds it
        assert!(climb_dust(&floors, 20) <= u8::MAX as i64);
        assert_eq!(core::mem::offset_of!(Tower, dust_new), 3663);
    }
    /// the browser replays the climb's egg rolls (towerChain.ts chainFloorLoot: hashSeed + Rng): the same numbers
    /// (tests/tower-loot-check.ts pins the same values on the TS side)
    #[test]
    fn egg_rolls_match_the_browser() {
        let h = Fnv::new().s("tower-eggs").n(3_000_000_123).n(7).get();
        assert_eq!(h, 3_058_075_991);
        let mut r = Rng::new(h);
        assert_eq!((r.next_u32(), r.next_u32()), (3_509_421_464, 3_040_203_307));
    }
}
