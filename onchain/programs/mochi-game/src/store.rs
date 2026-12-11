//! The account store on chain (stage 4, live rules: src/shared/vault.ts without equipment): Seals, Kit, supplies,
//! Moonstone, line rank, the Seal tray and mailbox, town crafting. It lives in the wallet's Tower account (`Tower.store`,
//! private to the owner + session key) next to the Hero Book. Stardust is the Profile's; crystal, wood and ore are the
//! town's (Profile farm). Nothing here ever enters a run (Arena equality): only the Tower reads it.
//!
//! Randomness: a run's Seal offer comes from the run's own VRF secret at finish_run (fixed when the run began, read by
//! nobody); a Crack step is a VRF request (`crack_request` → `crack_apply`), paid at the request.
use crate::*;
use mochi_engine::data::HERO_LINE;
use mochi_engine::farm::Farm;

pub const STASH_MAX: usize = 30;
pub const KIT_MAX: usize = 30;
pub const TRAY_MAX: usize = 3;
pub const MAIL_MAX: usize = 10;
pub const SUPPLY_MAX: u8 = 20;
pub const KIT_USES: u8 = 20;
pub const SEAL_USES_D: u8 = 30;
pub const SEAL_USES_C: u8 = 45;
pub const MOONSTONE_WEEK_CAP: u8 = 2;
pub const LINE_RANK_C: u16 = 30;
pub const LINE_RANK_RUNS_PER_DAY: u8 = 5;
pub const SEAL_D_WINS: i64 = 3;
pub const SEAL_C_WINS: i64 = 5;
pub const TRAY_SECS: u32 = 24 * 3600;
pub const FREE_D_SEALS: u8 = 5;
/// claim cost: D 50 stardust (the first FREE_D_SEALS free), C 150 stardust + 1 crystal
pub const SEAL_COST_D: i64 = 50;
pub const SEAL_COST_C: i64 = 150;
pub const MERGE_CRYSTAL: i64 = 1;
pub const MERGE_MAX_ROLL: u8 = 9;
pub const GLOW_MOON: u16 = 2;
pub const CRACK_MIN: u8 = 3;
pub const CRACK_MOON: u16 = 1;
pub const CRACK_FAIL_MAX: u8 = 4;
/// CRACK_ODDS by the roll stepped from (3-9), ppm
pub const CRACK_ODDS: [u32; 10] = [0, 0, 0, 800_000, 750_000, 700_000, 600_000, 500_000, 400_000, 300_000];
pub const CRAFTS_PER_DAY: u8 = 4;
/// shared/craft.ts CRAFT_COST [wood, ore, crystal]: kit1, kit2, ration, spareHeart
pub const CRAFT_COST: [[i64; 3]; 4] = [[20, 40, 0], [60, 120, 1], [15, 0, 0], [25, 5, 0]];
const WEEK_MS: i64 = 7 * 86_400_000;
const LINE_NONE: u8 = 10;

pub const SF_BOUND: u8 = 1;
pub const SF_MUTATED: u8 = 2;
pub const SF_GLOW: u8 = 4;

/// a Seal: grade 0 = D, 1 = C; late = timing late; on = hero + 1 (0 = not worn)
#[zero_copy]
#[derive(Default)]
pub struct SealRec {
    pub id: u16,
    pub bright: u16,
    pub paid: u16,
    pub line: u8,
    pub grade: u8,
    pub roll: u8,
    pub late: u8,
    pub uses: u8,
    pub flags: u8,
    pub crack: u8,
    pub crack_fail: u8,
    pub on: u8,
    pub _p: u8,
}
/// a Kit: tier 1-3, line LINE_NONE unless T3
#[zero_copy]
#[derive(Default)]
pub struct KitRec {
    pub id: u16,
    pub tier: u8,
    pub line: u8,
    pub uses: u8,
    pub on: u8,
    pub _p: [u8; 2],
}
/// a Seal offer in the tray or the mailbox (exp: unix seconds)
#[zero_copy]
#[derive(Default)]
pub struct OfferRec {
    pub exp: u32,
    pub id: u16,
    pub line: u8,
    pub grade: u8,
    pub roll: u8,
    pub late: u8,
    pub hero: u8,
    pub wins: u8,
    pub _p: [u8; 4],
}

pub const CR_NONE: u8 = 0;
pub const CR_WAIT: u8 = 1;

#[zero_copy]
pub struct Store {
    /// slot of the pending Crack request (retry after VRF_TIMEOUT_SLOTS)
    pub crack_slot: u64,
    pub moon_week: u32,
    pub rank_day: u32,
    /// game day of the last claim (u32::MAX = never)
    pub claim_day: u32,
    pub craft_day: u32,
    pub crack_req: u32,
    /// the last Crack's Bright serial (0 = none)
    pub crack_bright: u32,
    pub moon_bound: u16,
    pub moon_tradable: u16,
    pub line_rank: [u16; 10],
    pub next_id: u16,
    pub crack_seal: u16,
    pub week_earned: u8,
    pub rank_runs: u8,
    pub free_d: u8,
    pub crafts: u8,
    pub _l: u8,
    pub crack_state: u8,
    /// the last Crack: ok, roll from, roll to, odds in %
    pub crack_ok: u8,
    pub crack_from: u8,
    pub crack_to: u8,
    pub crack_odds: u8,
    pub ration: u8,
    pub spare: u8,
    pub n_seals: u8,
    pub n_kit: u8,
    pub n_tray: u8,
    pub n_mail: u8,
    pub seals: [SealRec; STASH_MAX],
    pub kit: [KitRec; KIT_MAX],
    pub tray: [OfferRec; TRAY_MAX],
    pub mail: [OfferRec; MAIL_MAX],
    /// the counted climb's gear as locked: per hero [seal?, line, grade D, roll, late, mutated, Kit tier, Kit line]
    pub climb_gear: [u8; 24],
    /// [supply rule, Rations taken, Spare Hearts taken] (taken out of the store at the lock)
    pub climb_take: [u8; 3],
    pub _q: u8,
    /// the worn Seal / Kit ids of each hero (0 = none): worn down at the climb's end
    pub worn: [u16; 6],
    /// the game day Overtime was last paid (u32::MAX = never)
    pub overtime_day: u32,
}
pub const STORE_SIZE: usize = core::mem::size_of::<Store>();
const _: () = assert!(STORE_SIZE == 1048);

fn week_of(now_ms: i64) -> u32 {
    core::cmp::max(0, (now_ms - climb::CLOCK_EPOCH_MS).div_euclid(WEEK_MS)) as u32
}
fn day_of(now_ms: i64) -> u32 {
    core::cmp::max(0, (now_ms - climb::CLOCK_EPOCH_MS).div_euclid(86_400_000)) as u32
}
fn new_id(s: &mut Store) -> u16 {
    s.next_id = s.next_id.wrapping_add(1);
    if s.next_id == 0 {
        s.next_id = 1;
    }
    s.next_id
}
pub fn seal_tradable(x: &SealRec) -> bool {
    x.flags & SF_BOUND == 0 && x.grade == 1 && (x.roll >= 7 || x.flags & SF_MUTATED != 0 || x.crack > 0)
}
pub fn kit_tradable(k: &KitRec) -> bool {
    k.tier >= 2 && k.on == 0
}
fn seal_at(s: &Store, id: u16) -> Option<usize> {
    if id == 0 {
        return None;
    }
    s.seals[..s.n_seals as usize].iter().position(|x| x.id == id)
}
fn kit_at(s: &Store, id: u16) -> Option<usize> {
    if id == 0 {
        return None;
    }
    s.kit[..s.n_kit as usize].iter().position(|x| x.id == id)
}
fn remove_seal(s: &mut Store, i: usize) -> SealRec {
    let n = s.n_seals as usize;
    let x = s.seals[i];
    s.seals.copy_within(i + 1..n, i);
    s.seals[n - 1] = SealRec::default();
    s.n_seals -= 1;
    x
}
fn remove_kit(s: &mut Store, i: usize) -> KitRec {
    let n = s.n_kit as usize;
    let x = s.kit[i];
    s.kit.copy_within(i + 1..n, i);
    s.kit[n - 1] = KitRec::default();
    s.n_kit -= 1;
    x
}
fn remove_offer(list: &mut [OfferRec], n: &mut u8, i: usize) -> OfferRec {
    let m = *n as usize;
    let x = list[i];
    list.copy_within(i + 1..m, i);
    list[m - 1] = OfferRec::default();
    *n -= 1;
    x
}

/// vault.ts addSeal (+2 line rank); a new id
pub fn add_seal(s: &mut Store, line: u8, grade: u8, roll: u8, late: u8, mutated: bool) -> Result<usize> {
    require!(line < 10 && grade <= 1 && (1..=10).contains(&roll), GameError::BadArgs);
    require!((s.n_seals as usize) < STASH_MAX, GameError::StoreFull);
    let i = s.n_seals as usize;
    s.seals[i] = SealRec {
        id: new_id(s),
        line,
        grade,
        roll,
        late,
        uses: if grade == 0 { SEAL_USES_D } else { SEAL_USES_C },
        flags: (if grade == 0 { SF_BOUND } else { 0 }) | (if mutated { SF_MUTATED } else { 0 }),
        ..SealRec::default()
    };
    s.n_seals += 1;
    s.line_rank[line as usize] = s.line_rank[line as usize].saturating_add(2);
    Ok(i)
}
pub fn add_kit(s: &mut Store, tier: u8, line: u8) -> Result<()> {
    require!((1..=3).contains(&tier) && (if tier == 3 { line < 10 } else { line == LINE_NONE }), GameError::BadArgs);
    require!((s.n_kit as usize) < KIT_MAX, GameError::StoreFull);
    let i = s.n_kit as usize;
    s.kit[i] = KitRec { id: new_id(s), tier, line, uses: KIT_USES, on: 0, _p: [0; 2] };
    s.n_kit += 1;
    Ok(())
}
/// one use of a worn Seal / Kit (a climb); gone at 0. An item that is no longer here is skipped.
fn wear(s: &mut Store, id: u16, n: u8) {
    if let Some(i) = seal_at(s, id) {
        s.seals[i].uses = s.seals[i].uses.saturating_sub(n);
        if s.seals[i].uses == 0 {
            remove_seal(s, i);
        }
    } else if let Some(i) = kit_at(s, id) {
        s.kit[i].uses = s.kit[i].uses.saturating_sub(n);
        if s.kit[i].uses == 0 {
            remove_kit(s, i);
        }
    }
}
fn moon_week(s: &mut Store, now: i64) {
    let w = week_of(now);
    if s.moon_week != w {
        s.moon_week = w;
        s.week_earned = 0;
    }
}
/// vault.ts grantMoonstone: weekly (capped, tradable: the market is open on chain) or a first clear (bound)
pub fn grant_moonstone(s: &mut Store, n: u8, weekly: bool, now: i64) -> u8 {
    moon_week(s, now);
    let mut give = n;
    if weekly {
        give = core::cmp::min(n, MOONSTONE_WEEK_CAP.saturating_sub(s.week_earned));
        if give == 0 {
            return 0;
        }
        s.week_earned += give;
        s.moon_tradable = s.moon_tradable.saturating_add(give as u16);
    } else {
        s.moon_bound = s.moon_bound.saturating_add(give as u16);
    }
    give
}
fn spend_moonstone(s: &mut Store, n: u16) -> Result<()> {
    require!(s.moon_bound as u32 + s.moon_tradable as u32 >= n as u32, GameError::NotEnough);
    let b = core::cmp::min(s.moon_bound, n);
    s.moon_bound -= b;
    s.moon_tradable -= n - b;
    Ok(())
}
fn prune(s: &mut Store, now_s: u32) {
    let mut i = 0;
    while i < s.n_tray as usize {
        if s.tray[i].exp <= now_s {
            remove_offer(&mut s.tray, &mut s.n_tray, i);
        } else {
            i += 1;
        }
    }
    let mut i = 0;
    while i < s.n_mail as usize {
        if s.mail[i].exp <= now_s {
            remove_offer(&mut s.mail, &mut s.n_mail, i);
        } else {
            i += 1;
        }
    }
}
/// vault.ts claimCost: nothing (owner 2026-12-03: Seals are free and unlimited; before, D 50 stardust after the first
/// FREE_D_SEALS free and C 150 stardust + 1 crystal, 1 claim a day). The old constants stay for the account layout notes.
fn claim_cost(_s: &Store, _grade: u8) -> (i64, i64) {
    (0, 0)
}

/// vault.ts onRunEnd without the Hero Book (climb::book_run does that): line rank (first 5 runs a day), and with 3+
/// wins the line's Seal (C at 5+ wins once the line has rank 30). `rnd`: two u32 from the run's VRF secret.
/// vault.ts offerSeal (owner 2026-12-03): the Seal goes straight into the stash while it has room; with a full stash it
/// waits in the tray, and a full tray sends it to the mailbox.
/// `sprint`: a Moon Sprint (rewards.ts lineRankFor / sealWinsFor: rank 1 whatever its wins; a Seal only for a clear
/// with SPRINT_SEAL_MAX_LOSSES losses or fewer, judged as 3 wins)
pub fn on_run_end(s: &mut Store, hero: u8, wins: i64, losses: i64, sprint: bool, now: i64, rnd: [u32; 2]) {
    let line = HERO_LINE[hero as usize];
    let day = day_of(now);
    if s.rank_day != day {
        s.rank_day = day;
        s.rank_runs = 0;
    }
    if s.rank_runs < LINE_RANK_RUNS_PER_DAY {
        s.rank_runs += 1;
        let r = if sprint { 1 } else { 1 + (wins >= 5) as u16 + (wins >= 10) as u16 };
        s.line_rank[line as usize] = s.line_rank[line as usize].saturating_add(r);
    }
    let wins = if !sprint {
        wins
    } else if wins >= mochi_engine::data::RULE_WIN_TARGET[mochi_engine::data::RULES_SPRINT as usize]
        && losses <= mochi_engine::farm_data::SPRINT_SEAL_MAX_LOSSES
    {
        3
    } else {
        0
    };
    let grade = if wins >= SEAL_C_WINS && s.line_rank[line as usize] >= LINE_RANK_C {
        1
    } else if wins >= SEAL_D_WINS {
        0
    } else {
        return;
    };
    let now_s = (now / 1000) as u32;
    prune(s, now_s);
    let roll = 1 + core::cmp::min(9, ((rnd[0] as u64 * 10) >> 32) as u8);
    let late = (rnd[1] >= 1 << 31) as u8;
    if (s.n_seals as usize) < STASH_MAX && add_seal(s, line, grade, roll, late, false).is_ok() {
        return;
    }
    let offer = OfferRec { exp: now_s + TRAY_SECS, id: new_id(s), line, grade, roll, late, hero, wins: wins.clamp(0, 255) as u8, _p: [0; 4] };
    if (s.n_tray as usize) < TRAY_MAX {
        s.tray[s.n_tray as usize] = offer;
        s.n_tray += 1;
    } else {
        // a full mailbox drops its oldest mail
        while s.n_mail as usize >= MAIL_MAX {
            remove_offer(&mut s.mail, &mut s.n_mail, 0);
        }
        s.mail[s.n_mail as usize] = offer;
        s.n_mail += 1;
    }
}

// ---------------- player ops (store_act: a batch, all-or-nothing) ----------------

pub const OP_CLAIM: u8 = 1;
pub const OP_DISCARD: u8 = 2;
pub const OP_TAKE_MAIL: u8 = 3;
pub const OP_KEEP: u8 = 4;
pub const OP_DROP: u8 = 5;
pub const OP_EQUIP: u8 = 6;
pub const OP_UNEQUIP: u8 = 7;
pub const OP_GLOW: u8 = 8;
pub const OP_MERGE: u8 = 9;
pub const OP_DISSOLVE: u8 = 10;
pub const OP_CRAFT: u8 = 11;
pub const MAX_STORE_OPS: usize = 16;

/// what a batch takes from / gives to the Profile: stardust (+ refund), town wood / ore / crystal
#[derive(Default)]
struct Wallet {
    stardust: i64,
    res: [i64; 3],
}

fn u16_at(b: &[u8], i: usize) -> Result<u16> {
    require!(i + 2 <= b.len(), GameError::BadAction);
    Ok(u16::from_le_bytes([b[i], b[i + 1]]))
}

/// apply one op at `b[i..]`; returns the bytes it used
#[allow(clippy::too_many_arguments)]
fn apply_op(t: &mut Tower, b: &[u8], i: usize, owned: &dyn Fn(u8) -> bool, w: &mut Wallet, have: &Wallet, now: i64) -> Result<usize> {
    let now_s = (now / 1000) as u32;
    let day = day_of(now);
    let arg = |k: usize| -> Result<u8> { b.get(i + k).copied().ok_or_else(|| error!(GameError::BadAction)) };
    let s = &mut t.store;
    match b[i] {
        OP_CLAIM => {
            let id = u16_at(b, i + 1)?;
            prune(s, now_s);
            let k = s.tray[..s.n_tray as usize].iter().position(|o| o.id == id).ok_or(GameError::NoItem)?;
            let o = s.tray[k];
            let (sd, cr) = claim_cost(s, o.grade);
            require!(have.stardust - w.stardust >= sd && have.res[2] - w.res[2] >= cr, GameError::NotEnough);
            let at = add_seal(s, o.line, o.grade, o.roll, o.late, false)?;
            s.seals[at].paid = sd as u16;
            if o.grade == 0 && sd == 0 {
                s.free_d += 1;
            }
            remove_offer(&mut s.tray, &mut s.n_tray, k);
            w.stardust += sd;
            w.res[2] += cr;
            Ok(3)
        }
        OP_DISCARD => {
            let id = u16_at(b, i + 1)?;
            prune(s, now_s);
            if let Some(k) = s.tray[..s.n_tray as usize].iter().position(|o| o.id == id) {
                remove_offer(&mut s.tray, &mut s.n_tray, k);
            } else {
                let k = s.mail[..s.n_mail as usize].iter().position(|o| o.id == id).ok_or(GameError::NoItem)?;
                remove_offer(&mut s.mail, &mut s.n_mail, k);
            }
            Ok(3)
        }
        OP_TAKE_MAIL => {
            let id = u16_at(b, i + 1)?;
            prune(s, now_s);
            let k = s.mail[..s.n_mail as usize].iter().position(|o| o.id == id).ok_or(GameError::NoItem)?;
            require!((s.n_tray as usize) < TRAY_MAX, GameError::StoreFull);
            let o = remove_offer(&mut s.mail, &mut s.n_mail, k);
            s.tray[s.n_tray as usize] = o;
            s.n_tray += 1;
            Ok(3)
        }
        OP_KEEP | OP_DROP => {
            let h = arg(1)? as usize;
            require!(h < climb::NH, GameError::BadArgs);
            let at = h * climb::SAVE_BYTES;
            require!(t.pending[at] == 1, GameError::NoSave);
            if b[i] == OP_KEEP {
                require!(owned(h as u8), GameError::NotOwner);
                let e: [u8; climb::SAVE_BYTES] = t.pending[at..at + climb::SAVE_BYTES].try_into().unwrap();
                t.saves[at..at + climb::SAVE_BYTES].copy_from_slice(&e);
            }
            t.pending[at] = 0;
            Ok(2)
        }
        OP_EQUIP => {
            let (id, h) = (u16_at(b, i + 1)?, arg(3)?);
            require!((h as usize) < climb::NH && owned(h), GameError::NotOwner);
            if let Some(k) = seal_at(s, id) {
                if s.seals[k].on == h + 1 {
                    return Ok(4);
                }
                require!(!s.seals[..s.n_seals as usize].iter().any(|x| x.on == h + 1), GameError::SlotTaken);
                s.seals[k].on = h + 1;
                s.seals[k].flags |= SF_BOUND; // a Seal binds on equip
            } else {
                let k = kit_at(s, id).ok_or(GameError::NoItem)?;
                if s.kit[k].on == h + 1 {
                    return Ok(4);
                }
                require!(!s.kit[..s.n_kit as usize].iter().any(|x| x.on == h + 1), GameError::SlotTaken);
                s.kit[k].on = h + 1;
            }
            Ok(4)
        }
        OP_UNEQUIP => {
            let id = u16_at(b, i + 1)?;
            if let Some(k) = seal_at(s, id) {
                s.seals[k].on = 0;
            } else {
                let k = kit_at(s, id).ok_or(GameError::NoItem)?;
                s.kit[k].on = 0;
            }
            Ok(3)
        }
        OP_GLOW => {
            let k = seal_at(s, u16_at(b, i + 1)?).ok_or(GameError::NoItem)?;
            require!(s.seals[k].flags & SF_GLOW == 0, GameError::BadStatus);
            spend_moonstone(s, GLOW_MOON)?;
            s.seals[k].flags |= SF_GLOW;
            Ok(3)
        }
        OP_MERGE => {
            let ids = [u16_at(b, i + 1)?, u16_at(b, i + 3)?, u16_at(b, i + 5)?];
            require!(ids[0] != ids[1] && ids[0] != ids[2] && ids[1] != ids[2], GameError::BadArgs);
            let mut list = [SealRec::default(); 3];
            for (j, &id) in ids.iter().enumerate() {
                list[j] = s.seals[seal_at(s, id).ok_or(GameError::NoItem)?];
            }
            require!(list.iter().all(|x| x.line == list[0].line), GameError::BadArgs);
            require!(list.iter().all(|x| x.on == 0 && x.bright == 0 && x.roll < 10), GameError::BadStatus);
            require!(have.res[2] - w.res[2] >= MERGE_CRYSTAL, GameError::NotEnough);
            // the best grade and roll, +1 roll (never above 9 by merging, never below the best put in)
            let grade = list.iter().any(|x| x.grade == 1) as u8;
            // the best of the kept grade (vault.ts: C first, then the highest roll, the earlier one on a tie) gives
            // the timing; +1 on its roll
            let mut first = list[0];
            let mut found = false;
            for x in list.iter().filter(|x| x.grade == grade) {
                if !found || x.roll > first.roll {
                    first = *x;
                    found = true;
                }
            }
            let top = first.roll;
            let roll = core::cmp::max(top, core::cmp::min(MERGE_MAX_ROLL, top + 1));
            let bound = grade == 0 || list.iter().any(|x| x.flags & SF_BOUND != 0);
            let mutated = list.iter().any(|x| x.flags & SF_MUTATED != 0);
            for &id in &ids {
                let k = seal_at(s, id).unwrap();
                remove_seal(s, k);
            }
            // a merged Seal is not a new line Seal: no line rank
            require!((s.n_seals as usize) < STASH_MAX, GameError::StoreFull);
            let n = s.n_seals as usize;
            s.seals[n] = SealRec {
                id: new_id(s),
                line: list[0].line,
                grade,
                roll,
                late: first.late,
                uses: if grade == 0 { SEAL_USES_D } else { SEAL_USES_C },
                flags: (if bound { SF_BOUND } else { 0 }) | (if mutated { SF_MUTATED } else { 0 }),
                ..SealRec::default()
            };
            s.n_seals += 1;
            w.res[2] += MERGE_CRYSTAL;
            Ok(7)
        }
        OP_DISSOLVE => {
            let k = seal_at(s, u16_at(b, i + 1)?).ok_or(GameError::NoItem)?;
            require!(s.seals[k].on == 0, GameError::BadStatus);
            let x = remove_seal(s, k);
            w.stardust -= x.paid as i64 / 2;
            Ok(3)
        }
        OP_CRAFT => {
            let item = arg(1)? as usize;
            require!(item < 4, GameError::BadArgs);
            if s.craft_day != day {
                s.craft_day = day;
                s.crafts = 0;
            }
            require!(s.crafts < CRAFTS_PER_DAY, GameError::NoClimbLeft);
            let cost = CRAFT_COST[item];
            for r in 0..3 {
                require!(have.res[r] - w.res[r] >= cost[r], GameError::NotEnough);
            }
            match item {
                0 | 1 => add_kit(s, item as u8 + 1, LINE_NONE)?,
                2 => {
                    require!(s.ration < SUPPLY_MAX, GameError::StoreFull);
                    s.ration += 1;
                }
                _ => {
                    require!(s.spare < SUPPLY_MAX, GameError::StoreFull);
                    s.spare += 1;
                }
            }
            s.crafts += 1;
            for r in 0..3 {
                w.res[r] += cost[r];
            }
            Ok(2)
        }
        _ => err!(GameError::BadAction),
    }
}

/// store_act: a batch of ops, all-or-nothing (applied to a copy of the Tower, kept only if every op passed; the
/// Profile pays the batch's stardust and town resources at the end)
pub fn do_store_act(ctx: Context<StoreAct>, ops: Vec<u8>) -> Result<()> {
    let a = &ctx.accounts;
    let now = town::now_ms()?;
    let mut t = a.tower.load_mut()?;
    climb::tower_signer(&t, &a.signer)?;
    require!(t.store.crack_state == CR_NONE, GameError::Pending);
    require!(!ops.is_empty() && ops.len() <= 8 * MAX_STORE_OPS, GameError::BatchSize);
    let mut p = a.profile.load_mut()?;
    town::check_profile_of(&p, &t.owner)?;
    let mut f = Farm::from_bytes(&p.farm);
    let have = Wallet { stardust: p.stardust, res: [f.res[0], f.res[1], f.res[2]] };
    let owned = |h: u8| f.owns_hero(h);
    // the copy (3.6 KB: on the heap, not the 4 KB stack frame)
    let mut buf = vec![0u64; core::mem::size_of::<Tower>() / 8];
    let c: &mut Tower = bytemuck::from_bytes_mut(bytemuck::cast_slice_mut(&mut buf));
    bytemuck::bytes_of_mut(c).copy_from_slice(bytemuck::bytes_of(&*t));
    let mut w = Wallet::default();
    let (mut i, mut n) = (0, 0);
    while i < ops.len() {
        require!(n < MAX_STORE_OPS, GameError::BatchSize);
        match apply_op(c, &ops, i, &owned, &mut w, &have, now) {
            Ok(used) => i += used,
            Err(e) => {
                msg!("store: op {} rejected", n);
                return Err(e);
            }
        }
        n += 1;
    }
    bytemuck::bytes_of_mut(&mut *t).copy_from_slice(bytemuck::bytes_of(c));
    p.stardust -= w.stardust;
    for r in 0..3 {
        f.res[r] -= w.res[r];
    }
    p.farm = *f.as_bytes();
    Ok(())
}

// ---------------- Crack (VRF) ----------------

/// REQUEST: one Crack step of a C Seal of roll 3-9: its cost (Moonstone, doubling after each failure; crystal by
/// roll) is paid now; the VRF callback rolls it. No other store op until it is answered.
pub fn do_crack_request(ctx: Context<CrackRequest>, id: u16) -> Result<()> {
    let a = &ctx.accounts;
    // a Bright Seal takes the next serial of THE season's board: no other season's board (Config)
    if let Some(b) = a.board.as_ref() {
        let want = Pubkey::find_program_address(&[b"tboard", &a.config.current_season.to_le_bytes()], &crate::ID).0;
        require_keys_eq!(b.key(), want, GameError::NotCurrentSeason);
    }
    let (owner, req) = {
        let mut t = a.tower.load_mut()?;
        climb::tower_signer(&t, &a.signer)?;
        let owner = t.owner;
        let s = &mut t.store;
        require!(s.crack_state == CR_NONE, GameError::Pending);
        let k = seal_at(s, id).ok_or(GameError::NoItem)?;
        let x = s.seals[k];
        require!(x.grade == 1 && x.roll >= CRACK_MIN && x.roll < 10, GameError::BadStatus);
        let moon = CRACK_MOON << core::cmp::min(CRACK_FAIL_MAX, x.crack_fail);
        let crystal = if x.roll < 6 { 1 } else if x.roll < 8 { 2 } else if x.roll == 8 { 3 } else { 4 };
        let mut p = a.profile.load_mut()?;
        town::check_profile_of(&p, &owner)?;
        let mut f = Farm::from_bytes(&p.farm);
        require!(f.res[2] >= crystal, GameError::NotEnough);
        spend_moonstone(s, moon)?;
        f.res[2] -= crystal;
        p.farm = *f.as_bytes();
        s.crack_state = CR_WAIT;
        s.crack_seal = id;
        s.crack_req += 1;
        s.crack_slot = Clock::get()?.slot;
        (owner, s.crack_req)
    };
    request_crack(&ctx, owner, req)
}
pub fn do_retry_crack(ctx: Context<CrackRequest>) -> Result<()> {
    let slot = Clock::get()?.slot;
    let (owner, req) = {
        let mut t = ctx.accounts.tower.load_mut()?;
        climb::tower_signer(&t, &ctx.accounts.signer)?;
        let owner = t.owner;
        let s = &mut t.store;
        require!(s.crack_state == CR_WAIT, GameError::BadStatus);
        require!(slot >= s.crack_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
        s.crack_slot = slot;
        (owner, s.crack_req)
    };
    request_crack(&ctx, owner, req)
}
fn request_crack(ctx: &Context<CrackRequest>, owner: Pubkey, req: u32) -> Result<()> {
    let a = &ctx.accounts;
    let caller_seed = hashv(&[&b"mochi-crack"[..], owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes();
    // the board (Bright serials) when the season has one, else "none" (the program id)
    let board = a.board.as_ref().map(|b| (b.key(), true)).unwrap_or((crate::ID, false));
    let metas = [(a.tower.key(), true), board];
    let ix = vrf_request_ix(a.signer.key(), a.oracle_queue.key(), &caller_seed, instruction::CrackApply::DISCRIMINATOR, &metas, &req.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // local validator: the admin answers with `local_crack_apply`
    }
    invoke_vrf(&ix, a.signer.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}

/// APPLY (the VRF callback): once per request. Roll 10 = Bright, with the season's next serial (from the board).
pub fn do_crack_apply(tower: &AccountLoader<Tower>, board: Option<&AccountInfo>, randomness: &[u8; 32], req: u32) -> Result<()> {
    let mut t = tower.load_mut()?;
    require!(t.magic == climb::TOWER_MAGIC, GameError::BadLayout);
    let owner = t.owner;
    let s = &mut t.store;
    require!(s.crack_state == CR_WAIT && s.crack_req == req, GameError::StaleCallback);
    s.crack_state = CR_NONE;
    s.crack_bright = 0;
    let Some(k) = seal_at(s, s.crack_seal) else {
        s.crack_ok = 0;
        return Ok(()); // the Seal is gone (cannot happen: store ops wait for the answer)
    };
    let r = u32_of(&hashv(&[&b"mochi-crack"[..], &randomness[..], owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes()) % 1_000_000;
    let from = s.seals[k].roll;
    let odds = CRACK_ODDS[from as usize];
    let ok = r < odds;
    s.crack_from = from;
    s.crack_odds = (odds / 10_000) as u8;
    s.crack_ok = ok as u8;
    s.seals[k].crack = s.seals[k].crack.saturating_add(1);
    if ok {
        s.seals[k].roll = from + 1;
        s.seals[k].crack_fail = 0;
        if from + 1 == 10 {
            let serial = match board {
                Some(b) if *b.owner == crate::ID => {
                    let mut bd = view_mut::<TowerBoard>(b)?;
                    bd.brights += 1;
                    bd.brights
                }
                _ => 0,
            };
            s.seals[k].bright = serial as u16;
            s.crack_bright = serial;
        }
    } else {
        s.seals[k].crack_fail = s.seals[k].crack_fail.saturating_add(1);
    }
    s.crack_to = s.seals[k].roll;
    Ok(())
}

// ---------------- Overtime (vault.ts: the one town effect of a Seal) ----------------

/// vault.ts overtimeHours: C7 = 1.2 h, scaled by roll / 7, a D Seal at 60%, to 0.1 h
fn overtime_hours(grade: u8, roll: u8) -> f64 {
    let h = 1.2 * (roll as f64 / 7.0) * if grade == 0 { 0.6 } else { 1.0 };
    (h * 10.0 + 0.5).floor() / 10.0
}

/// OVERTIME (routes/farm.ts, the day's first collect): once a game day, each hero working at a landmark who wears a
/// Seal adds its hours of that landmark's output, in whole units, never past the warehouse cap. The client sends it
/// with the day's first collect.
pub fn do_overtime(ctx: Context<StoreAct>) -> Result<()> {
    let a = &ctx.accounts;
    let now = town::now_ms()?;
    let day = day_of(now);
    let mut t = a.tower.load_mut()?;
    climb::tower_signer(&t, &a.signer)?;
    let mut p = a.profile.load_mut()?;
    town::check_profile_of(&p, &t.owner)?;
    let s = &mut t.store;
    require!(s.overtime_day != day, GameError::ClaimedToday);
    let mut f = Farm::from_bytes(&p.farm);
    let mut got = [0i64; 3];
    for b in 0..mochi_engine::farm::N_B {
        for j in 0..f.job_n[b] as usize {
            let h = f.job_hero[b][j];
            let Some(x) = s.seals[..s.n_seals as usize].iter().find(|x| x.on == h + 1) else { continue };
            // building b makes resource b (lumber wood, mine ore, shrine crystal)
            let n = (overtime_hours(x.grade, x.roll) * mochi_engine::farm_data::RATE[b] * mochi_engine::farm::output_mult(b, f.lv[b])).floor() as i64;
            let n = core::cmp::max(0, core::cmp::min(n, f.cap_of(b) - f.res[b]));
            f.res[b] += n;
            got[b] += n;
        }
    }
    s.overtime_day = day;
    p.farm = *f.as_bytes();
    msg!("overtime: wood {} ore {} crystal {}", got[0], got[1], got[2]);
    Ok(())
}

// ---------------- the Tower climb's gear ----------------

/// tower_lock: the team's worn Seal / Kit and the supplies taken (out of the store until the climb's end)
pub fn lock_gear(s: &mut Store, heroes: &[u8; 3], rule: u8, ration: u8, spare: u8) -> Result<()> {
    require!(rule <= 2 && ration <= 2 && spare <= 2, GameError::BadArgs);
    require!(s.ration >= ration && s.spare >= spare, GameError::NotEnough);
    s.ration -= ration;
    s.spare -= spare;
    s.climb_take = [rule, ration, spare];
    s.climb_gear = [0; 24];
    s.worn = [0; 6];
    for (i, &h) in heroes.iter().enumerate() {
        let g = &mut s.climb_gear[i * 8..i * 8 + 8];
        g[7] = LINE_NONE;
        if let Some(x) = s.seals[..s.n_seals as usize].iter().find(|x| x.on == h + 1) {
            g[..6].copy_from_slice(&[1, x.line, (x.grade == 0) as u8, x.roll, x.late, (x.flags & SF_MUTATED != 0) as u8]);
            s.worn[i * 2] = x.id;
        }
        if let Some(k) = s.kit[..s.n_kit as usize].iter().find(|k| k.on == h + 1) {
            g[6] = k.tier;
            g[7] = k.line;
            s.worn[i * 2 + 1] = k.id;
        }
    }
    Ok(())
}
/// the climb's end: unused supplies back, the worn Seals 1 use and Kit 2 uses (routes/tower.ts, rules 2)
pub fn climb_end_gear(s: &mut Store, used_ration: i64, used_heart: i64) {
    s.ration = core::cmp::min(SUPPLY_MAX, s.ration + s.climb_take[1].saturating_sub(used_ration.clamp(0, 2) as u8));
    s.spare = core::cmp::min(SUPPLY_MAX, s.spare + s.climb_take[2].saturating_sub(used_heart.clamp(0, 2) as u8));
    let worn = s.worn;
    for i in 0..3 {
        wear(s, worn[i * 2], 1);
        wear(s, worn[i * 2 + 1], 2);
    }
    s.worn = [0; 6];
}

// ---------------- market hand-over (market.rs) ----------------

/// a tradable item out of the store: 1 = one tradable Moonstone, 2 = a Seal, 3 = a Kit; its 16 bytes
pub fn take_tradable(s: &mut Store, kind: u8, id: u16) -> Result<[u8; 16]> {
    require!(s.crack_state == CR_NONE, GameError::Pending);
    let mut out = [0u8; 16];
    match kind {
        1 => {
            require!(s.moon_tradable >= 1, GameError::NotEnough);
            s.moon_tradable -= 1;
        }
        2 => {
            let k = seal_at(s, id).ok_or(GameError::NoItem)?;
            require!(s.seals[k].on == 0 && seal_tradable(&s.seals[k]), GameError::NotTradable);
            out.copy_from_slice(bytemuck::bytes_of(&remove_seal(s, k)));
        }
        3 => {
            let k = kit_at(s, id).ok_or(GameError::NoItem)?;
            require!(kit_tradable(&s.kit[k]), GameError::NotTradable);
            out[..8].copy_from_slice(bytemuck::bytes_of(&remove_kit(s, k)));
        }
        _ => return err!(GameError::BadArgs),
    }
    Ok(out)
}
/// an item bought (or a listing taken back) comes in with a new id; a Seal keeps its roll, Crack and serial, comes in
/// unbound and adds no line rank
pub fn put_item(s: &mut Store, kind: u8, item: &[u8; 16]) -> Result<()> {
    match kind {
        1 => s.moon_tradable = s.moon_tradable.saturating_add(1),
        2 => {
            require!((s.n_seals as usize) < STASH_MAX, GameError::StoreFull);
            let mut x: SealRec = bytemuck::pod_read_unaligned(item);
            x.id = new_id(s);
            x.on = 0;
            x.flags &= !SF_BOUND;
            s.seals[s.n_seals as usize] = x;
            s.n_seals += 1;
        }
        3 => {
            require!((s.n_kit as usize) < KIT_MAX, GameError::StoreFull);
            let mut k: KitRec = bytemuck::pod_read_unaligned(&item[..8]);
            k.id = new_id(s);
            k.on = 0;
            s.kit[s.n_kit as usize] = k;
            s.n_kit += 1;
        }
        _ => return err!(GameError::BadArgs),
    }
    Ok(())
}

// ---------------- accounts ----------------

#[derive(Accounts)]
pub struct StoreAct<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    /// stardust and the town's resources (checked: the Tower owner's)
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
}

#[derive(Accounts)]
pub struct CrackRequest<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    /// CHECK: the season's Tower board (Bright serials), or none
    pub board: Option<UncheckedAccount<'info>>,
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
    /// the Config: names THE season, whose board the serial comes from
    #[account(seeds = [b"config".as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct CrackApply<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    /// CHECK: the season's Tower board (checked in view_mut), or none
    #[account(mut)]
    pub board: Option<UncheckedAccount<'info>>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalCrackApply<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    /// CHECK: as CrackApply
    #[account(mut)]
    pub board: Option<UncheckedAccount<'info>>,
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: i64 = 1_800_000_000_000;
    // a zeroed Store is a valid empty one (zero_copy: Pod)
    fn empty() -> Store {
        unsafe { core::mem::zeroed() }
    }

    /// owner 2026-12-03 (vault.ts offerSeal): a 3+ win run's Seal goes straight into the stash, free
    #[test]
    fn a_run_seal_goes_straight_into_the_stash() {
        let mut s = empty();
        on_run_end(&mut s, 0, 3, 0, false, NOW, [0, 0]);
        assert_eq!((s.n_seals, s.n_tray, s.n_mail), (1, 0, 0));
        assert_eq!(s.seals[0].grade, 0);
        assert_eq!(s.seals[0].line, HERO_LINE[0]);
        on_run_end(&mut s, 0, 2, 0, false, NOW, [0, 0]);
        assert_eq!(s.n_seals, 1, "under 3 wins: no Seal");
    }

    /// with a full stash it waits in the tray, then the mailbox
    #[test]
    fn a_full_stash_sends_it_to_the_tray_then_the_mailbox() {
        let mut s = empty();
        s.n_seals = STASH_MAX as u8;
        for _ in 0..TRAY_MAX {
            on_run_end(&mut s, 0, 3, 0, false, NOW, [0, 0]);
        }
        assert_eq!((s.n_seals as usize, s.n_tray as usize, s.n_mail), (STASH_MAX, TRAY_MAX, 0));
        on_run_end(&mut s, 0, 3, 0, false, NOW, [0, 0]);
        assert_eq!(s.n_mail, 1);
    }

    /// Seals are free and unlimited (vault.ts claimCost)
    #[test]
    fn claiming_costs_nothing() {
        let mut s = empty();
        s.free_d = 200;
        assert_eq!(claim_cost(&s, 0), (0, 0));
        assert_eq!(claim_cost(&s, 1), (0, 0));
    }
}
