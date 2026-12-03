//! Tower chunked-combat proof of concept (feature `towerpoc`: test program only, never production).
//!
//! A Tower floor fight runs in one transaction when it fits; a fight that reaches the compute reserve stops between
//! two ticks, its whole state (engine `TSim`, TSIM_SIZE bytes) is copied into three slice accounts, and
//! `poc_fight_step` carries it on from there in the next transaction (the client sends it by itself). How a fight is
//! cut up never changes it (engine test `tower_chunk`: 2,000 climbs, every floor, random cuts).
//!
//! Accounts per wallet, made and delegated once at setup (a delegated account cannot be created or grown on the
//! TEE, and the delegation copies an account through a buffer made by CPI, so each account stays ≤ 10,240 bytes):
//!   header ["tfight", owner]          HEAD_SIZE bytes, PUBLIC on the TEE: status, fight id, chunk cursor, the start
//!                                     inputs (to restart the fight from them if the engine layout changed between
//!                                     chunks: same inputs → same fight), the result
//!   slice  ["tslice", owner, i] i<3   SLICE_SIZE bytes each, private with NO members: nobody reads a fight mid-way
//! Replay / order: a chunk names the fight id and the cursor it continues; anything else is refused (StaleChunk) and
//! changes nothing, so a retried or duplicated transaction is harmless. The result is written once, by the chunk
//! that ends the fight (status DONE); a new fight needs status != FIGHTING.
use crate::*;
use mochi_engine::rng::Fnv;
use mochi_engine::tower::*;
use mochi_engine::tower_data::TOWER_FIGHT_VERSION;
use mochi_engine::tower_fight::{fight_init, fight_out, fight_step, new_sim, FightOut, TSim, TSIM_SIZE};

pub const K_TFIGHT: u8 = 7;
pub const K_TSLICE: u8 = 8;
/// the >10 KB delegation probe (setup only)
pub const K_TBIG: u8 = 9;

pub const NSLICES: usize = 3;
pub const SLICE_SIZE: usize = (TSIM_SIZE.div_ceil(NSLICES) + 7) / 8 * 8;
const _: () = assert!(SLICE_SIZE * NSLICES >= TSIM_SIZE && SLICE_SIZE <= 10_240);
/// the fight state's layout: a stored state is only resumed by the engine that wrote it
pub const ENGINE_TAG: u32 = (TSIM_SIZE as u32) | ((TOWER_FIGHT_VERSION as u32) << 24);
/// compute kept back when a chunk stops: writing the slices + the header and the logs (and the last ticks between two
/// checks) must fit in it
pub const CHUNK_RESERVE: u64 = 200_000;
/// the remaining compute is checked every CHECK_EVERY ticks (the syscall costs 100 CU)
const CHECK_EVERY: u32 = 2;

pub const ST_IDLE: u8 = 0;
pub const ST_FIGHTING: u8 = 1;
pub const ST_DONE: u8 = 2;
pub const HEAD_MAGIC: u32 = 0x3146_544D; // "MTF1"
pub const HEAD_LAYOUT: u16 = 1;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct FightHead {
    pub fight_id: u64,
    /// result (status DONE)
    pub ticks: i64,
    pub hp: [i64; 3],
    pub foe_hp: i64,
    pub foe_max: i64,
    pub breaks: i64,
    pub start_slot: u64,
    pub owner: [u8; 32],
    pub magic: u32,
    pub engine_tag: u32,
    /// chunks played of the current fight (the next step must name it)
    pub cursor: u32,
    pub season: u32,
    pub day: u32,
    pub seed: u32,
    /// FNV of the whole FightOut (compare fights run in different cuts)
    pub out_hash: u32,
    pub restarts: u32,
    pub layout: u16,
    pub status: u8,
    pub floor: u8,
    /// 1 clear, 2 wipe, 3 time
    pub end: u8,
    pub nraised: u8,
    pub _p0: [u8; 2],
    pub builds: [u8; 3 * BUILD_BYTES],
    pub gear: [u8; 24],
    pub supply: [u8; 3],
    pub _p1: [u8; 6],
}
pub const HEAD_SIZE: usize = core::mem::size_of::<FightHead>();
const _: () = assert!(HEAD_SIZE % 8 == 0);

pub fn head_pda(owner: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"tfight", owner.as_ref()], &crate::ID)
}
pub fn slice_pda(owner: &Pubkey, i: u16) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"tslice", owner.as_ref(), &i.to_le_bytes()], &crate::ID)
}
pub fn big_pda(owner: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"tbig", owner.as_ref()], &crate::ID)
}

/// remaining compute of this transaction (u64::MAX off chain)
pub fn remaining_cu() -> u64 {
    #[cfg(target_os = "solana")]
    unsafe {
        solana_define_syscall::definitions::sol_remaining_compute_units()
    }
    #[cfg(not(target_os = "solana"))]
    u64::MAX
}

fn head_mut<'a>(acc: &'a AccountInfo, owner: &Pubkey) -> Result<core::cell::RefMut<'a, FightHead>> {
    require_keys_eq!(*acc.owner, crate::ID, GameError::BadAccount);
    require_keys_eq!(acc.key(), head_pda(owner).0, GameError::BadAccount);
    let d = acc.try_borrow_mut_data()?;
    require!(d.len() == HEAD_SIZE, GameError::BadAccount);
    let h = core::cell::RefMut::map(d, |d| bytemuck::from_bytes_mut::<FightHead>(&mut d[..HEAD_SIZE]));
    require!(h.magic == HEAD_MAGIC && h.layout == HEAD_LAYOUT && h.owner == owner.to_bytes(), GameError::BadLayout);
    Ok(h)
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
fn save(s: &mut TSim, sl: &[&AccountInfo; NSLICES]) -> Result<()> {
    let raw = sim_bytes(s);
    for (i, a) in sl.iter().enumerate() {
        let lo = i * SLICE_SIZE;
        let hi = core::cmp::min(TSIM_SIZE, lo + SLICE_SIZE);
        a.try_borrow_mut_data()?[..hi - lo].copy_from_slice(&raw[lo..hi]);
    }
    Ok(())
}
fn load(s: &mut TSim, sl: &[&AccountInfo; NSLICES]) -> Result<()> {
    let raw = sim_bytes(s);
    for (i, a) in sl.iter().enumerate() {
        let lo = i * SLICE_SIZE;
        let hi = core::cmp::min(TSIM_SIZE, lo + SLICE_SIZE);
        raw[lo..hi].copy_from_slice(&a.try_borrow_data()?[..hi - lo]);
    }
    Ok(())
}

/// the bench team of the start inputs (as bench_tower): builds, then per hero [seal?, line, grade D, roll, late,
/// mutated, Kit tier, Kit line], supplies [rule, ration, heart]
fn team_of(builds: &[u8; 3 * BUILD_BYTES], gear: &[u8; 24], supply: &[u8; 3]) -> Team {
    let mut team = Team::default();
    for i in 0..3 {
        let g = &gear[i * 8..i * 8 + 8];
        let b: &[u8; BUILD_BYTES] = builds[i * BUILD_BYTES..(i + 1) * BUILD_BYTES].try_into().unwrap();
        team.heroes[i] = TowerHero {
            build: read_build(b),
            seal: if g[0] == 1 { Some(TowerSeal { line: g[1], grade_d: g[2] == 1, roll: g[3] as i64, late: g[4] == 1, mutated: g[5] == 1 }) } else { None },
            kit_tier: g[6],
            kit_line: g[7],
        };
    }
    team.supply_rule = supply[0];
    team.ration = supply[1] as i64;
    team.spare_heart = supply[2] as i64;
    team
}
/// the fight's input from the stored start inputs (fresh HP on `floor` of the season's / day's floors, full band)
fn input_of(h: &FightHead) -> Result<mochi_engine::tower_fight::FightIn> {
    let team = team_of(&h.builds, &h.gear, &h.supply);
    let h0 = &team.heroes;
    require!(h0[0].build.hero != h0[1].build.hero && h0[0].build.hero != h0[2].build.hero && h0[1].build.hero != h0[2].build.hero, GameError::BadArgs);
    require!((h.floor as usize) < mochi_engine::tower_data::TOWER_FLOORS, GameError::BadArgs);
    let floors = floors_for(h.season as u64, h.day as u64);
    let mut c = climb_start(&team, BAND_FULL);
    c.fought = h.floor;
    floor_begin(&team, &floors, h.seed, &mut c, mochi_engine::tower_data::TOWER_FLOORS).ok_or_else(|| error!(GameError::BadStatus))
}
fn out_hash(r: &FightOut) -> u32 {
    let mut f = Fnv::new().n(r.end as u64).n(r.ticks as u64).n(r.foe_hp as u64).n(r.foe_max as u64).n(r.breaks as u64);
    for x in r.hp.iter().chain(r.max_hp.iter()).chain(r.seals_fired.iter()).chain(r.dealt.iter()) {
        f = f.n(*x as u64);
    }
    for k in 0..r.nraised {
        f = f.n(r.raised[k] as u64);
    }
    f.n(r.nraised as u64).n(r.foe_healed as u64).n(r.foe_dodged as u64).n(r.fatigue as u64).get()
}

/// Play one chunk: to the end, or until `max_ticks` ticks (0 = no limit) or the compute reserve; save or finish.
fn chunk(s: &mut TSim, h: &mut FightHead, sl: &[&AccountInfo; NSLICES], max_ticks: u32) -> Result<()> {
    let t0 = s.ticks();
    let mut n = 0u32;
    let mut stop = || {
        n += 1;
        n % CHECK_EVERY == 0 && remaining_cu() < CHUNK_RESERVE
    };
    let done = fight_step(s, max_ticks, &mut stop, None);
    h.cursor += 1;
    if done {
        let r = fight_out(s);
        h.status = ST_DONE;
        h.end = s.fin();
        h.ticks = r.ticks;
        h.hp = r.hp;
        h.foe_hp = r.foe_hp;
        h.foe_max = r.foe_max;
        h.breaks = r.breaks;
        h.nraised = r.nraised as u8;
        h.out_hash = out_hash(&r);
        msg!("tfight {} chunk {} ticks {}..{} DONE end {} hash {}", h.fight_id, h.cursor, t0, r.ticks, h.end, h.out_hash);
    } else {
        save(s, sl)?;
        h.status = ST_FIGHTING;
        msg!("tfight {} chunk {} ticks {}..{} continues", h.fight_id, h.cursor, t0, s.ticks());
    }
    anchor_lang::solana_program::program::set_return_data(&[&[h.status][..], &h.fight_id.to_le_bytes(), &h.cursor.to_le_bytes()].concat());
    Ok(())
}

fn signer_ok(profile: &AccountLoader<Profile>, signer: &Signer) -> Result<Pubkey> {
    let p = profile_mut(profile, signer)?;
    Ok(p.owner)
}

pub fn do_setup(ctx: Context<PocSetup>, which: u8) -> Result<()> {
    let a = &ctx.accounts;
    let owner = a.owner.key();
    let (pda, bump, size, seeds): (Pubkey, u8, usize, Vec<Vec<u8>>) = match which {
        255 => {
            let (p, b) = head_pda(&owner);
            (p, b, HEAD_SIZE, vec![b"tfight".to_vec(), owner.to_bytes().to_vec()])
        }
        254 => {
            let (p, b) = big_pda(&owner);
            (p, b, 10_240, vec![b"tbig".to_vec(), owner.to_bytes().to_vec()])
        }
        i if (i as usize) < NSLICES => {
            let (p, b) = slice_pda(&owner, i as u16);
            (p, b, SLICE_SIZE, vec![b"tslice".to_vec(), owner.to_bytes().to_vec(), (i as u16).to_le_bytes().to_vec()])
        }
        _ => return err!(GameError::BadArgs),
    };
    let acc = a.target.to_account_info();
    require_keys_eq!(acc.key(), pda, GameError::BadAccount);
    require!(acc.lamports() == 0, GameError::BadStatus);
    let lamports = Rent::get()?.minimum_balance(size);
    let bump_s = [bump];
    let mut signer: Vec<&[u8]> = seeds.iter().map(|x| x.as_slice()).collect();
    signer.push(&bump_s);
    anchor_lang::system_program::create_account(
        CpiContext::new_with_signer(
            a.system_program.key(),
            anchor_lang::system_program::CreateAccount { from: a.owner.to_account_info(), to: acc.clone() },
            &[&signer[..]],
        ),
        lamports,
        size as u64,
        &crate::ID,
    )?;
    if which == 255 {
        let mut d = acc.try_borrow_mut_data()?;
        let h = bytemuck::from_bytes_mut::<FightHead>(&mut d[..HEAD_SIZE]);
        h.magic = HEAD_MAGIC;
        h.layout = HEAD_LAYOUT;
        h.owner = owner.to_bytes();
        h.status = ST_IDLE;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn do_start(ctx: Context<PocFight>, builds: [u8; 3 * BUILD_BYTES], gear: [u8; 24], supply: [u8; 3], season: u32, day: u32, seed: u32, floor: u8, max_ticks: u32) -> Result<()> {
    let a = &ctx.accounts;
    let owner = signer_ok(&a.profile, &a.signer)?;
    let sl = [&a.s0.to_account_info(), &a.s1.to_account_info(), &a.s2.to_account_info()];
    check_slices(&sl, &owner)?;
    let head = a.head.to_account_info();
    let mut h = head_mut(&head, &owner)?;
    require!(h.status != ST_FIGHTING, GameError::FightInProgress);
    h.fight_id += 1;
    h.cursor = 0;
    h.restarts = 0;
    h.engine_tag = ENGINE_TAG;
    h.start_slot = Clock::get()?.slot;
    h.builds = builds;
    h.gear = gear;
    h.supply = supply;
    h.season = season;
    h.day = day;
    h.seed = seed;
    h.floor = floor;
    let input = input_of(&h)?;
    let mut s = new_sim();
    fight_init(&mut s, &input);
    chunk(&mut s, &mut h, &sl, max_ticks)
}

pub fn do_step(ctx: Context<PocFight>, fight_id: u64, cursor: u32, max_ticks: u32) -> Result<()> {
    let a = &ctx.accounts;
    let owner = signer_ok(&a.profile, &a.signer)?;
    let sl = [&a.s0.to_account_info(), &a.s1.to_account_info(), &a.s2.to_account_info()];
    check_slices(&sl, &owner)?;
    let head = a.head.to_account_info();
    let mut h = head_mut(&head, &owner)?;
    require!(h.status == ST_FIGHTING && h.fight_id == fight_id && h.cursor == cursor, GameError::StaleChunk);
    let mut s = new_sim();
    if h.engine_tag == ENGINE_TAG {
        load(&mut s, &sl)?;
    } else {
        // the program changed between two chunks: play the fight again from its inputs (the same fight)
        let input = input_of(&h)?;
        fight_init(&mut s, &input);
        h.engine_tag = ENGINE_TAG;
        h.restarts += 1;
        msg!("tfight {}: engine changed, restarted from the inputs", h.fight_id);
    }
    chunk(&mut s, &mut h, &sl, max_ticks)
}

/// Probe (item 4): grow (or shrink, negative) an account of this program by `delta` bytes: the header on the TEE
/// (delegated), or the big probe account on Solana (rent topped up by the owner).
pub fn do_probe_grow(ctx: Context<PocProbe>, delta: i32) -> Result<()> {
    let a = &ctx.accounts;
    let owner = a.owner.key();
    let acc = a.target.to_account_info();
    require!(acc.key() == head_pda(&owner).0 || acc.key() == big_pda(&owner).0, GameError::BadAccount);
    require_keys_eq!(*acc.owner, crate::ID, GameError::BadAccount);
    let new_len = (acc.data_len() as i64 + delta as i64) as usize;
    let need = Rent::get()?.minimum_balance(new_len);
    if need > acc.lamports() {
        transfer(CpiContext::new(a.system_program.key(), Transfer { from: a.owner.to_account_info(), to: acc.clone() }), need - acc.lamports())?;
    }
    acc.resize(new_len)?;
    msg!("probe grow: {} now {} bytes", acc.key(), new_len);
    Ok(())
}
/// Probe (item 4): create a new account of this program (["tprobe", owner], 64 bytes), on the TEE.
pub fn do_probe_create(ctx: Context<PocProbe>) -> Result<()> {
    let a = &ctx.accounts;
    let owner = a.owner.key();
    let (pda, bump) = Pubkey::find_program_address(&[b"tprobe", owner.as_ref()], &crate::ID);
    let acc = a.target.to_account_info();
    require_keys_eq!(acc.key(), pda, GameError::BadAccount);
    let bump_s = [bump];
    let seeds: [&[u8]; 3] = [b"tprobe", owner.as_ref(), &bump_s];
    anchor_lang::system_program::create_account(
        CpiContext::new_with_signer(
            a.system_program.key(),
            anchor_lang::system_program::CreateAccount { from: a.owner.to_account_info(), to: acc.clone() },
            &[&seeds[..]],
        ),
        Rent::get()?.minimum_balance(64),
        64,
        &crate::ID,
    )?;
    msg!("probe create: {} made", pda);
    Ok(())
}

#[derive(Accounts)]
pub struct PocSetup<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: the PDA of `which` (checked in the handler), created here
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PocFight<'info> {
    pub signer: Signer<'info>,
    /// owner + session key check (profile_mut)
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    /// CHECK: ["tfight", owner], checked in head_mut
    #[account(mut)]
    pub head: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 0], checked in check_slices
    #[account(mut)]
    pub s0: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 1]
    #[account(mut)]
    pub s1: UncheckedAccount<'info>,
    /// CHECK: ["tslice", owner, 2]
    #[account(mut)]
    pub s2: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct PocProbe<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: checked in the handler
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
