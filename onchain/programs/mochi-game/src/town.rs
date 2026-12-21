//! The town on chain (stage 1 of "everything on chain"): one lasting `Profile` per wallet (PDA ["profile", owner]) holds
//! the player's town (mochi_engine::farm::Farm, bit-exact with src/sim/farm.ts + cosmetics.ts) and their stardust; a
//! public `Monument` per season (PDA ["monument", season]) counts what the community poured.
//!
//! Two ways to change the town:
//! - `farm_act`: a batch of ops whose outcome needs no roll (send, craft, unlock, pour, repair, wear, incubate,
//!   build a machine), all-or-nothing, one transaction
//! - `farm_request` → VRF → `farm_apply`: a batch with a roll (collect / recall / upgrade turn up lucky finds, hatching
//!   rolls the look, the first visit of a season may damage a landmark). Nothing random is computed at request time;
//!   the batch is fixed (pending) until the callback applies it with randomness that did not exist when it was sent.
//!
//! Time is the cluster clock (seconds × 1000, the engine counts ms); the town's season is the Arena season id.
use crate::*;
use mochi_engine::farm::{decode_action, monument_goal_met, Action, Ctx, Farm, FARM_SIZE};
use mochi_engine::farm_data::{FARM_VERSION, MONUMENT_MIN_PERSONAL};
use mochi_engine::farm::next01;
use mochi_engine::rng::Rng;

pub const PROFILE_MAGIC: u32 = 0x4D50_5231; // "MPR1"
pub const MONUMENT_MAGIC: u32 = 0x4D4D_4E31; // "MMN1"
pub const PROFILE_LAYOUT: u16 = 1;
/// a pending request's batch (encoded actions)
pub const PEND_BYTES: usize = 256;
pub const MAX_TOWN_OPS: usize = 32;

const PROFILE_BODY: usize = 4 * 8 + 2 * 32 + 3 * 4 + 4 * 2 + 5 + PEND_BYTES + FARM_SIZE + 4 + 3;
pub const PROFILE_PAD: usize = (8 - PROFILE_BODY % 8) % 8;

/// One per wallet, for good (fresh start on chain). Private to its owner + session key (TEE permission).
#[account(zero_copy)]
pub struct Profile {
    pub session_expiry: i64,
    pub stardust: i64,
    /// slot of the pending request (retry after VRF_TIMEOUT_SLOTS)
    pub pend_slot: u64,
    pub created_at: i64,
    pub owner: Pubkey,
    pub session_key: Pubkey,
    pub magic: u32,
    /// the pending / last request id (monotonic)
    pub pend_req: u32,
    /// the last APPLIED request: id, whether its batch went through, and the failing action's index
    pub last_req: u32,
    pub layout: u16,
    pub farm_v: u16,
    /// the last hatch: variant + 1 (0 = none in the last request), dupe stardust
    pub last_hatch: u16,
    pub last_dupe: u16,
    pub pend_state: u8,
    pub pend_len: u8,
    pub last_ok: u8,
    pub last_at: u8,
    pub last_rarity: u8,
    pub pend: [u8; PEND_BYTES],
    /// mochi_engine::farm::Farm bytes (read and written as a copy: no alignment needed)
    pub farm: [u8; FARM_SIZE],
    /// Moon Gift (shared/daily.ts): the game day of the last claim + 1 (0 = never) and the claims in all, u16 LE.
    /// Taken from the padding (bytes, no alignment): the account's size and every other offset are unchanged.
    pub gift_day: [u8; 2],
    pub gift_n: [u8; 2],
    /// Moon Duel (duel.rs): the game day + 1 of the last counted duel (u16 LE) and the streak of days in a row
    pub duel_day: [u8; 2],
    pub duel_streak: u8,
    pub _pad: [u8; PROFILE_PAD],
}
const _: () = assert!(core::mem::size_of::<Profile>() == PROFILE_BODY + PROFILE_PAD && core::mem::size_of::<Profile>() == 1560);

/// The season monument (PDA ["monument", season]): public. `points` = what players poured (the ruler's gift is added
/// when it is read, engine::farm::monument_points); `players` = players who reached MONUMENT_MIN_PERSONAL.
#[account(zero_copy)]
pub struct Monument {
    pub points: f64,
    pub magic: u32,
    pub season: u32,
    pub players: u32,
    pub _r: u32,
    /// the town feed (routes/farm.ts feedPush): lucky finds and moonlit heroes, a ring of FEED_ROWS by `feed_n`
    /// (rows written in all); `found` = the finds (FINDS order, bit i) someone found this season: the next one of
    /// those is no "world first"
    pub found: u32,
    pub feed_n: u32,
    pub feed: [FeedRow; FEED_ROWS],
}
/// one row of the town feed (48 B): who (the client shows their name), when (ms), what
#[zero_copy]
pub struct FeedRow {
    pub owner: Pubkey,
    pub t: i64,
    /// FEED_FIND (id = the find, FINDS order) or FEED_SHINY (id = the hero)
    pub kind: u8,
    pub id: u8,
    pub first: u8,
    pub _p: [u8; 5],
}
pub const FEED_ROWS: usize = 16;
pub const FEED_FIND: u8 = 1;
pub const FEED_SHINY: u8 = 2;
const _: () = assert!(core::mem::size_of::<FeedRow>() == 48 && core::mem::size_of::<Monument>() == 32 + FEED_ROWS * 48);

/// one feed row; a find is a "world first" the first time it is found this season
pub fn feed_push(m: &mut Monument, owner: Pubkey, kind: u8, id: u8, now: i64) {
    let first = kind == FEED_FIND && id < 32 && m.found & (1 << id) == 0;
    if kind == FEED_FIND && id < 32 {
        m.found |= 1 << id;
    }
    let i = m.feed_n as usize % FEED_ROWS;
    m.feed[i] = FeedRow { owner, t: now, kind, id, first: first as u8, _p: [0; 5] };
    m.feed_n = m.feed_n.wrapping_add(1);
}

pub fn now_ms() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp * 1000)
}

/// owner or their unexpired session key
pub fn profile_mut<'a>(acc: &'a AccountLoader<'_, Profile>, signer: &Signer) -> Result<core::cell::RefMut<'a, Profile>> {
    let p = acc.load_mut()?;
    require!(p.magic == PROFILE_MAGIC && p.layout == PROFILE_LAYOUT, GameError::BadLayout);
    require!(p.farm_v == FARM_VERSION as u16, GameError::SimVersion);
    let k = signer.key();
    let session_ok = k != Pubkey::default() && p.session_key == k && Clock::get()?.unix_timestamp < p.session_expiry;
    require!(p.owner == k || session_ok, GameError::NotOwner);
    Ok(p)
}
pub fn profile_owner_mut<'a>(acc: &'a AccountLoader<'_, Profile>, owner: &Signer) -> Result<core::cell::RefMut<'a, Profile>> {
    let p = acc.load_mut()?;
    require!(p.magic == PROFILE_MAGIC && p.layout == PROFILE_LAYOUT, GameError::BadLayout);
    require_keys_eq!(p.owner, owner.key(), GameError::NotOwner);
    Ok(p)
}
fn check_monument(m: &Monument, season: u32) -> Result<()> {
    require!(m.magic == MONUMENT_MAGIC && m.season == season, GameError::BadAccount);
    Ok(())
}
/// the season a town turns over FROM (farm.ts seasonRollover `from`)
fn from_season(f: &Farm) -> u32 {
    if f.season != 0 { f.season } else { f.poured_season }
}
/// a season turn is due that needs the last season's monument (and maybe a roll for the damaged landmark)
fn turn_needs_roll(f: &Farm, sid: u32) -> bool {
    let from = from_season(f);
    f.season != sid && from != 0 && from != sid
}
/// the last season's monument, if there was one: goal met or not (routes/farm.ts seasonTurn)
fn prev_goal(prev: &AccountInfo, from: u32) -> Result<Option<bool>> {
    let (want, _) = Pubkey::find_program_address(&[b"monument", &from.to_le_bytes()], &crate::ID);
    require_keys_eq!(*prev.key, want, GameError::BadAccount);
    if *prev.owner != crate::ID {
        return Ok(None); // never created: no record, no calamity
    }
    let (points, players) = monument_head(&prev.try_borrow_data()?, from)?;
    Ok(Some(monument_goal_met(points, players)))
}
/// bytes of the Monument's head (points, magic, season, players, _r): the whole account before the town feed
const MONUMENT_HEAD: usize = 24;
/// A past season's Monument, read by its head only: points and players. The head is the same in every layout, but the
/// Monuments of seasons 1 and 2 were made before the town feed (8 + 24 bytes, not 8 + 800): reading them as the full
/// struct failed, so the season turn of a town last lived in in those seasons failed in every VRF callback and its
/// request stayed pending for good (staging, 2026-12-21: every Collect / Repair "waited too long").
fn monument_head(data: &[u8], from: u32) -> Result<(f64, u32)> {
    require!(data.len() >= 8 + MONUMENT_HEAD && data[..8] == *Monument::DISCRIMINATOR, GameError::BadAccount);
    let u32_at = |o: usize| u32::from_le_bytes(data[o..o + 4].try_into().unwrap());
    let points = f64::from_le_bytes(data[8..16].try_into().unwrap());
    let (magic, season, players) = (u32_at(16), u32_at(20), u32_at(24));
    require!(magic == MONUMENT_MAGIC && season == from, GameError::BadAccount);
    Ok((points, players))
}
/// what this town's pour this season adds to the monument (routes/farm.ts handleFarmOps)
fn monument_add(m: &mut Monument, before: f64, after: f64) {
    let d = after - before;
    if d > 0.0 {
        if before < MONUMENT_MIN_PERSONAL && after >= MONUMENT_MIN_PERSONAL {
            m.players += 1;
        }
        m.points += d;
    }
}
fn poured_in(f: &Farm, sid: u32) -> f64 {
    if f.poured_season == sid { f.poured } else { 0.0 }
}

/// decode a whole batch (well formed, at most MAX_TOWN_OPS) into a fixed array
fn decode_batch(b: &[u8]) -> Result<([Option<Action>; MAX_TOWN_OPS], usize)> {
    let mut out = [None; MAX_TOWN_OPS];
    let (mut i, mut n) = (0, 0);
    while i < b.len() {
        require!(n < MAX_TOWN_OPS, GameError::BatchSize);
        let (a, used) = decode_action(&b[i..]).ok_or(GameError::BadAction)?;
        out[n] = Some(a);
        n += 1;
        i += used;
    }
    Ok((out, n))
}

/// apply a decoded batch to `f` (all-or-nothing is the caller's: it passes a copy). Returns the stardust left, or the
/// index of the first action that failed. `rng` None = no roll allowed (farm_act).
fn run_batch(f: &mut Farm, acts: &[Option<Action>], now: i64, sid: u32, mut stardust: i64, mut rng: Option<&mut Rng>, hatch: &mut (u16, u8, u16)) -> core::result::Result<i64, u8> {
    for (i, a) in acts.iter().enumerate() {
        let a = a.unwrap();
        match a {
            Action::Op(op) => {
                let mut c = Ctx { now, scale: 1.0, stardust, season: sid, rng: rng.as_deref_mut() };
                match f.apply_op(&op, &mut c) {
                    Ok(spent) => stardust -= spent,
                    Err(_) => return Err(i as u8),
                }
            }
            Action::Hatch(slot) => {
                let Some(r) = rng.as_deref_mut() else { return Err(i as u8) };
                let (roll, pick) = (next01(r), next01(r));
                match f.hatch(slot, now, 1.0, roll, pick) {
                    Ok((v, rarity, dupe)) => {
                        stardust += dupe;
                        *hatch = (v + 1, rarity, dupe as u16);
                    }
                    Err(_) => return Err(i as u8),
                }
            }
        }
    }
    Ok(stardust)
}

// ---------------- handlers (lib.rs #[program] calls these) ----------------

pub fn do_init_profile(ctx: Context<InitProfile>) -> Result<()> {
    prefund(&ctx.accounts.owner, &ctx.accounts.profile.to_account_info(), &ctx.accounts.system_program, 2)?;
    let now = Clock::get()?.unix_timestamp;
    let mut p = ctx.accounts.profile.load_init()?;
    p.magic = PROFILE_MAGIC;
    p.layout = PROFILE_LAYOUT;
    p.farm_v = FARM_VERSION as u16;
    p.owner = ctx.accounts.owner.key();
    p.created_at = now;
    p.farm = *Farm::new(now * 1000).as_bytes();
    Ok(())
}

pub fn do_init_monument(ctx: Context<InitMonument>, season: u32) -> Result<()> {
    check_setup(&ctx.accounts.config, &ctx.accounts.season_acc, &ctx.accounts.payer.key(), false)?;
    prefund(&ctx.accounts.payer, &ctx.accounts.monument.to_account_info(), &ctx.accounts.system_program, 0)?;
    let mut m = ctx.accounts.monument.load_init()?;
    m.magic = MONUMENT_MAGIC;
    m.season = season;
    Ok(())
}

pub fn do_set_profile_session(ctx: Context<ProfileOwner>, key: Pubkey, expiry: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(expiry > now && expiry <= now + MAX_SESSION && key != Pubkey::default(), GameError::BadTime);
    let mut p = profile_owner_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    p.session_key = key;
    p.session_expiry = expiry;
    Ok(())
}
pub fn do_revoke_profile_session(ctx: Context<ProfileOwner>) -> Result<()> {
    let mut p = profile_owner_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    p.session_key = Pubkey::default();
    p.session_expiry = 0;
    Ok(())
}

pub fn do_farm_act(ctx: Context<FarmAct>, ops: Vec<u8>) -> Result<()> {
    // the Profile outlives the season: only THE season (Config) may turn it over and take its pour. The one place
    // that decides it (season_current): a later "town with no season" changes it here and in do_farm_request.
    season_current(&ctx.accounts.config, &ctx.accounts.season)?;
    let (now, sid) = (now_ms()?, ctx.accounts.season.id);
    let mut p = profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    require!(p.pend_state == PEND_NONE, GameError::Pending);
    require!(!ops.is_empty() && ops.len() <= PEND_BYTES, GameError::BatchSize);
    let (acts, n) = decode_batch(&ops)?;
    require!(acts[..n].iter().all(|a| !a.unwrap().rolls()), GameError::NeedsRequest);
    let mut f = Farm::from_bytes(&p.farm);
    // the season turn first (farmOf): a turn that needs the last monument (and a roll) goes through farm_request
    require!(!turn_needs_roll(&f, sid), GameError::NeedsRequest);
    f.season_rollover(sid, None, now, 0);
    f.roll_day(now);
    let before = poured_in(&f, sid);
    let mut g = f;
    let mut hatch = (0, 0, 0);
    let stardust = match run_batch(&mut g, &acts[..n], now, sid, p.stardust, None, &mut hatch) {
        Ok(s) => s,
        Err(i) => {
            msg!("town: action {} rejected", i);
            return err!(GameError::Rejected);
        }
    };
    let mut m = ctx.accounts.monument.load_mut()?;
    check_monument(&m, sid)?;
    monument_add(&mut m, before, poured_in(&g, sid));
    g.updated_at = now;
    p.stardust = stardust;
    p.farm = *g.as_bytes();
    Ok(())
}

/// REQUEST: the batch is checked against the town as it is (a dry run with a placeholder roll: whether an action is
/// allowed never depends on the roll) and fixed until the VRF callback applies it. An empty batch = only the season turn.
pub fn do_farm_request(ctx: Context<FarmRequest>, ops: Vec<u8>) -> Result<()> {
    season_current(&ctx.accounts.config, &ctx.accounts.season)?;
    let (now, sid, slot) = (now_ms()?, ctx.accounts.season.id, Clock::get()?.slot);
    let (owner, req) = {
        let mut p = profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
        require!(p.pend_state == PEND_NONE, GameError::Pending);
        // pend_len is a u8: a batch of exactly PEND_BYTES would be stored as 0 and applied as nothing
        require!(ops.len() < PEND_BYTES, GameError::BatchSize);
        let (acts, n) = decode_batch(&ops)?;
        let f = Farm::from_bytes(&p.farm);
        check_monument(&*ctx.accounts.monument.load()?, sid)?;
        let from = from_season(&f);
        let (want_prev, _) = Pubkey::find_program_address(&[b"monument", &(if turn_needs_roll(&f, sid) { from } else { sid }).to_le_bytes()], &crate::ID);
        require_keys_eq!(ctx.accounts.prev_monument.key(), want_prev, GameError::BadAccount);
        // dry run: a rollover without damage and a fixed roll stand in for the real ones
        let mut g = f;
        g.season_rollover(sid, None, now, 0);
        g.roll_day(now);
        let mut dry = Rng::new(0);
        let mut hatch = (0, 0, 0);
        if let Err(i) = run_batch(&mut g, &acts[..n], now, sid, p.stardust, Some(&mut dry), &mut hatch) {
            msg!("town: action {} rejected", i);
            return err!(GameError::Rejected);
        }
        p.pend[..ops.len()].copy_from_slice(&ops);
        p.pend_len = ops.len() as u8;
        p.pend_req += 1;
        p.pend_state = PEND_WAIT;
        p.pend_slot = slot;
        (p.owner, p.pend_req)
    };
    request_farm_vrf(&ctx, owner, req)
}

pub fn do_retry_farm_request(ctx: Context<FarmRequest>) -> Result<()> {
    let slot = Clock::get()?.slot;
    let (owner, req) = {
        let mut p = profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
        require!(p.pend_state == PEND_WAIT, GameError::BadStatus);
        require!(slot >= p.pend_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
        p.pend_slot = slot;
        (p.owner, p.pend_req)
    };
    request_farm_vrf(&ctx, owner, req)
}

fn request_farm_vrf(ctx: &Context<FarmRequest>, owner: Pubkey, req: u32) -> Result<()> {
    let a = &ctx.accounts;
    let caller_seed = hashv(&[&b"mochi-farm"[..], owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes();
    let metas = [(a.profile.key(), true), (a.season.key(), false), (a.monument.key(), true), (a.prev_monument.key(), false)];
    let ix = vrf_request_ix(a.owner.key(), a.oracle_queue.key(), &caller_seed, instruction::FarmApply::DISCRIMINATOR, &metas, &req.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // local validator: the admin answers with `local_farm_apply`
    }
    invoke_vrf(&ix, a.owner.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}

/// APPLY (the VRF callback): season turn, then the batch, all-or-nothing (a batch that no longer applies is spent and
/// changes nothing but the turn and the day). Once: the request is cleared first; another `req` is refused.
pub fn do_farm_apply<'info>(
    profile: &AccountLoader<'info, Profile>, season: &GameSeason, monument: &AccountLoader<'info, Monument>, prev: &AccountInfo<'info>,
    randomness: &[u8; 32], req: u32,
) -> Result<()> {
    let (now, sid) = (now_ms()?, season.id);
    let mut p = profile.load_mut()?;
    require!(p.magic == PROFILE_MAGIC && p.layout == PROFILE_LAYOUT, GameError::BadLayout);
    require!(p.pend_state == PEND_WAIT && req == p.pend_req, GameError::StaleCallback);
    p.pend_state = PEND_NONE;
    let seed = u32_of(&hashv(&[&b"mochi-farm"[..], &randomness[..], p.owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes());
    let mut rng = Rng::new(seed);
    let mut f = Farm::from_bytes(&p.farm);
    if f.season != sid {
        let need = turn_needs_roll(&f, sid);
        let goal = if need { prev_goal(prev, from_season(&f))? } else { None };
        let pick = rng.int(3) as u8;
        f.season_rollover(sid, goal, now, pick);
    }
    f.roll_day(now);
    let before = poured_in(&f, sid);
    let len = p.pend_len as usize;
    let ops = p.pend;
    let (acts, n) = decode_batch(&ops[..len])?;
    let mut g = f;
    let mut hatch = (0u16, 0u8, 0u16);
    p.last_req = req;
    p.last_hatch = 0;
    p.last_dupe = 0;
    match run_batch(&mut g, &acts[..n], now, sid, p.stardust, Some(&mut rng), &mut hatch) {
        Ok(stardust) => {
            let mut m = monument.load_mut()?;
            check_monument(&m, sid)?;
            monument_add(&mut m, before, poured_in(&g, sid));
            // the lucky finds of this batch go to the town feed: the count that grew (a find poured into the
            // monument in the same batch hides one from the feed; the town itself is exact)
            for x in 0..g.finds.len() {
                for _ in f.finds[x]..core::cmp::max(f.finds[x], g.finds[x]) {
                    feed_push(&mut m, p.owner, FEED_FIND, x as u8, now);
                }
            }
            g.updated_at = now;
            p.stardust = stardust;
            (p.last_hatch, p.last_rarity, p.last_dupe) = hatch;
            p.last_ok = 1;
            p.last_at = 0;
            f = g;
        }
        Err(i) => {
            msg!("town request {}: action {} no longer applies", req, i);
            p.last_ok = 0;
            p.last_at = i;
        }
    }
    p.farm = *f.as_bytes();
    Ok(())
}

// ---------------- accounts ----------------

#[derive(Accounts)]
pub struct InitProfile<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + core::mem::size_of::<Profile>(), seeds = [b"profile".as_ref(), owner.key().as_ref()], bump)]
    pub profile: AccountLoader<'info, Profile>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season: u32)]
pub struct InitMonument<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + core::mem::size_of::<Monument>(), seeds = [b"monument".as_ref(), &season.to_le_bytes()], bump)]
    pub monument: AccountLoader<'info, Monument>,
    pub system_program: Program<'info, System>,
    /// the Game Admin or the TEE Operator (`payer` above), for a season being set up
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"season".as_ref(), &season.to_le_bytes()], bump)]
    pub season_acc: Account<'info, GameSeason>,
}

#[derive(Accounts)]
pub struct ProfileOwner<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
}

/// owner or session key, their Profile, the running Season and its Monument
#[derive(Accounts)]
pub struct FarmAct<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(mut, seeds = [b"monument".as_ref(), &season.id.to_le_bytes()], bump)]
    pub monument: AccountLoader<'info, Monument>,
    /// the Config: the season must be THE current one
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

/// farm_request / retry_farm_request: as FarmAct + the last season's monument (the season turn reads it; = this
/// season's when no turn is due) + the VRF request accounts
#[derive(Accounts)]
pub struct FarmRequest<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(seeds = [b"monument".as_ref(), &season.id.to_le_bytes()], bump)]
    pub monument: AccountLoader<'info, Monument>,
    /// CHECK: the PDA of the season the town turns over from (checked in the handler); may not exist
    pub prev_monument: UncheckedAccount<'info>,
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
}

#[derive(Accounts)]
pub struct FarmApply<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(mut, seeds = [b"monument".as_ref(), &season.id.to_le_bytes()], bump)]
    pub monument: AccountLoader<'info, Monument>,
    /// CHECK: checked in the handler when a season turn reads it
    pub prev_monument: UncheckedAccount<'info>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalFarmApply<'info> {
    pub admin: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(mut, seeds = [b"monument".as_ref(), &season.id.to_le_bytes()], bump)]
    pub monument: AccountLoader<'info, Monument>,
    /// CHECK: checked in the handler when a season turn reads it
    pub prev_monument: UncheckedAccount<'info>,
}

/// the Profile of the wallet that owns a season's Player (a Profile is only ever made at ["profile", owner])
/// Moon Gift: claim today's gift (one per game day = Bangkok calendar day, by the chain's clock). The step is the count
/// of claims, so a missed day pauses the track and never resets it (routes/daily.ts). Outside the Arena: town
/// resources, a Ranked ticket and stardust only.
pub fn do_daily_claim(ctx: Context<DailyClaim>) -> Result<()> {
    let now = now_ms()?;
    let mut p = profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    require!(p.pend_state == PEND_NONE, GameError::Pending);
    let today = crate::climb::game_day(now) as u16;
    require!(u16::from_le_bytes(p.gift_day) != today + 1, GameError::BadTime);
    let n = u16::from_le_bytes(p.gift_n);
    let mut f = Farm::from_bytes(&p.farm);
    let stardust = mochi_engine::farm::daily_gift(&mut f, n as usize);
    p.farm = *f.as_bytes();
    p.stardust += stardust;
    p.gift_day = (today + 1).to_le_bytes();
    p.gift_n = n.saturating_add(1).to_le_bytes();
    Ok(())
}

/// owner or session key and their Profile (daily_claim)
#[derive(Accounts)]
pub struct DailyClaim<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
}

pub fn check_profile_of(p: &Profile, owner: &Pubkey) -> Result<()> {
    require!(p.magic == PROFILE_MAGIC && p.layout == PROFILE_LAYOUT, GameError::BadLayout);
    require_keys_eq!(p.owner, *owner, GameError::BadAccount);
    Ok(())
}

/// a run ended (archive): stardust (meta.ts rewardFor × stardustMult), eggs + ticket by mode (farm.ts runEnded).
/// `casual_nth`: 0 for a Ranked run, else which casual run of the day it was.
/// `sprint`: a Moon Sprint (Casual only) pays from the Sprint table (rewards.ts SPRINT_STARDUST_BY_WINS)
pub fn run_rewards(p: &mut Profile, wins: i64, losses: i64, now: i64, casual_nth: u8, sprint: bool) {
    let mut f = Farm::from_bytes(&p.farm);
    f.run_ended(casual_nth == 0, wins, now);
    p.farm = *f.as_bytes();
    p.stardust += if casual_nth == 0 {
        mochi_engine::farm::run_stardust(wins, losses)
    } else if sprint {
        mochi_engine::farm::run_stardust_sprint(wins, losses, casual_nth as i64)
    } else {
        mochi_engine::farm::run_stardust_casual(wins, losses, casual_nth as i64)
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    /// a Monument account's bytes: discriminator, the head, then `tail` more bytes (0 = the old layout, before the feed)
    fn mon(points: f64, season: u32, players: u32, tail: usize) -> Vec<u8> {
        let mut d = Monument::DISCRIMINATOR.to_vec();
        d.extend_from_slice(&points.to_le_bytes());
        d.extend_from_slice(&MONUMENT_MAGIC.to_le_bytes());
        d.extend_from_slice(&season.to_le_bytes());
        d.extend_from_slice(&players.to_le_bytes());
        d.extend_from_slice(&0u32.to_le_bytes());
        d.resize(d.len() + tail, 0);
        d
    }

    #[test]
    fn old_layout_monument_is_read() {
        // seasons 1 and 2 on devnet: 32 bytes (the full struct needs 808): the season turn must read it
        let old = mon(1234.5, 1, 3, 0);
        assert_eq!(old.len(), 32);
        assert_eq!(monument_head(&old, 1).unwrap(), (1234.5, 3));
    }

    #[test]
    fn new_layout_monument_is_read() {
        let new = mon(99.0, 8, 7, core::mem::size_of::<Monument>() - MONUMENT_HEAD);
        assert_eq!(new.len(), 8 + core::mem::size_of::<Monument>());
        assert_eq!(monument_head(&new, 8).unwrap(), (99.0, 7));
    }

    #[test]
    fn wrong_monument_is_refused() {
        assert!(monument_head(&mon(1.0, 2, 1, 0), 1).is_err(), "another season's monument");
        let mut bad = mon(1.0, 1, 1, 0);
        bad[0] ^= 1;
        assert!(monument_head(&bad, 1).is_err(), "not a Monument");
        let mut magic = mon(1.0, 1, 1, 0);
        magic[16] ^= 1;
        assert!(monument_head(&magic, 1).is_err(), "wrong magic");
        assert!(monument_head(&mon(1.0, 1, 1, 0)[..31], 1).is_err(), "too short for the head");
    }
}
