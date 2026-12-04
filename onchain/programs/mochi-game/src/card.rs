//! The public run card (owner decision 2026-12-04: a live public leaderboard; a player's builds become public once
//! their round is over, never before).
//!
//! One `Card` per wallet per season (["card", season, owner]), delegated to the TEE with a PUBLIC permission. It holds
//! the player's chosen name and up to three FINISHED runs: the best Ranked run (what the leaderboard shows) and the
//! last two finished runs (any mode). Each record has every day's build (the ghost journal), every fight (the
//! opponent's build, the fight seed, the result) and the run's revealed secret, so anyone can replay every fight with
//! the TS sim and re-check every roll against the commitment.
//!
//! Disclosure rule, enforced here and nowhere else: a record is written only by `finish_run` (`archive`), after the run
//! has ENDED. While a run goes on, its days and fights stay in the private Player account (owner + session key only);
//! opponents come from the pool, which only ever holds finished runs (archive), so it is public too. No instruction
//! logs a build.
use anchor_lang::prelude::*;
use mochi_engine::ghost::{pack, unpack, JOURNAL_MAX, PACKED};
use mochi_engine::types::{Build, MAX_SKILLS};

pub const CARD_MAGIC: u32 = 0x4D43_4431; // "MCD1"
/// the days a run can fight (MAX_DAY 20; one spare, as the journal)
pub const FIGHT_DAYS: usize = 21;
/// a build packed as in the ghost journal: hero, n, 3 relics, 8 skills of 7 bytes
pub const PACKED_BUILD: usize = 5 + PACKED * MAX_SKILLS;
/// one fight: the opponent (packed), the fight seed u32, kind (1 ghost, 0 bot), result (1 draw, 2 won, 3 lost)
pub const FIGHT_REC: usize = PACKED_BUILD + 4 + 2;
pub const FIGHTS_BYTES: usize = FIGHT_DAYS * FIGHT_REC;
pub const NAME_MAX: usize = 48;
/// records: 0 = the best Ranked run, 1 and 2 = the last two finished runs (a ring)
pub const RECORDS: usize = 3;
/// `RunRec.flags`
pub const REC_SET: u8 = 1;

pub fn pack_build(b: &Build) -> [u8; PACKED_BUILD] {
    let mut o = [0u8; PACKED_BUILD];
    o[0] = b.hero;
    o[1] = b.n;
    o[2..5].copy_from_slice(&b.relics);
    for j in 0..MAX_SKILLS {
        o[5 + PACKED * j..5 + PACKED * (j + 1)].copy_from_slice(&pack(&b.skills[j]));
    }
    o
}
pub fn unpack_build(o: &[u8]) -> Build {
    let mut b = Build { hero: o[0], n: o[1], ..Default::default() };
    b.relics.copy_from_slice(&o[2..5]);
    // relics travel as stored (NO_RELIC for an empty slot); slots past n stay empty, as in the engine's builds
    for j in 0..b.n as usize {
        b.skills[j] = unpack(&o[5 + PACKED * j..5 + PACKED * (j + 1)]);
    }
    b
}

/// One finished run, as the public sees it.
#[zero_copy]
pub struct RunRec {
    /// the slot `finish_run` ran in
    pub slot: u64,
    pub run_no: u32,
    /// wins × 100 + HP left (the leaderboard score)
    pub score: u32,
    /// the run's revealed secret and VRF output, and the commitment published when it began
    pub secret: [u8; 32],
    pub vrf: [u8; 32],
    pub commit: [u8; 32],
    pub journal_len: u16,
    pub hero: u8,
    /// 0 Ranked, 1 Casual (as Player.mode)
    pub mode: u8,
    pub wins: u8,
    pub losses: u8,
    /// HP left (i8 as u8)
    pub hp: u8,
    /// the last day of the journal (the final build's day)
    pub end_day: u8,
    /// days fought
    pub fought: u8,
    pub flags: u8,
    pub _p: [u8; 4],
    pub journal: [u8; JOURNAL_MAX],
    pub fights: [u8; FIGHTS_BYTES],
    pub _pad: [u8; REC_PAD],
}
const REC_BODY: usize = 8 + 4 + 4 + 96 + 2 + 8 + 4 + JOURNAL_MAX + FIGHTS_BYTES;
pub const REC_PAD: usize = (8 - REC_BODY % 8) % 8;
const _: () = assert!(core::mem::size_of::<RunRec>() == REC_BODY + REC_PAD);

#[account(zero_copy)]
pub struct Card {
    pub magic: u32,
    pub season: u32,
    pub owner: Pubkey,
    /// UTF-8, `name_len` bytes (set by the player; public)
    pub name: [u8; NAME_MAX],
    pub name_len: u8,
    /// the ring's next record (1 or 2)
    pub next: u8,
    pub _p: [u8; 6],
    pub recs: [RunRec; RECORDS],
}
const _: () = assert!(core::mem::size_of::<Card>() + 8 <= 10_240);

pub fn init(c: &mut Card, season: u32, owner: Pubkey) {
    c.magic = CARD_MAGIC;
    c.season = season;
    c.owner = owner;
    c.next = 1;
}

pub fn set_name(c: &mut Card, name: &[u8]) -> Result<()> {
    require!(name.len() <= NAME_MAX && core::str::from_utf8(name).is_ok(), crate::GameError::BadArgs);
    c.name = [0; NAME_MAX];
    c.name[..name.len()].copy_from_slice(name);
    c.name_len = name.len() as u8;
    Ok(())
}

/// What `archive` hands over: the finished run (its journal already holds the final day).
pub struct Finished<'a> {
    pub slot: u64,
    pub run_no: u32,
    pub score: u32,
    pub secret: [u8; 32],
    pub vrf: [u8; 32],
    pub commit: [u8; 32],
    pub hero: u8,
    pub mode: u8,
    pub wins: u8,
    pub losses: u8,
    pub hp: i8,
    pub end_day: u8,
    pub fought: u8,
    pub journal: &'a [u8],
    pub fights: &'a [u8; FIGHTS_BYTES],
}

fn write(r: &mut RunRec, f: &Finished) {
    r.slot = f.slot;
    r.run_no = f.run_no;
    r.score = f.score;
    r.secret = f.secret;
    r.vrf = f.vrf;
    r.commit = f.commit;
    r.hero = f.hero;
    r.mode = f.mode;
    r.wins = f.wins;
    r.losses = f.losses;
    r.hp = f.hp as u8;
    r.end_day = f.end_day;
    r.fought = f.fought;
    r.flags = REC_SET;
    // in place (an SBF stack frame is 4 KB: no whole-array temporaries)
    r.journal.fill(0);
    r.journal[..f.journal.len()].copy_from_slice(f.journal);
    r.journal_len = f.journal.len() as u16;
    r.fights.copy_from_slice(&f.fights[..]);
}

/// The one place a run becomes public: the last-runs ring always, the best record when it is a new best Ranked run.
pub fn record(c: &mut Card, f: &Finished, new_best: bool) {
    let i = if c.next == 2 { 2 } else { 1 };
    write(&mut c.recs[i], f);
    c.next = if i == 1 { 2 } else { 1 };
    if new_best {
        write(&mut c.recs[0], f);
    }
}

/// Write the fight of `day` (1-based) into a run's private fight log (Player.fights).
pub fn log_fight(fights: &mut [u8; FIGHTS_BYTES], day: u8, opp: &Build, seed: u32, kind: u8, result: u8) {
    let d = day as usize;
    if d == 0 || d > FIGHT_DAYS {
        return;
    }
    let o = (d - 1) * FIGHT_REC;
    fights[o..o + PACKED_BUILD].copy_from_slice(&pack_build(opp));
    fights[o + PACKED_BUILD..o + PACKED_BUILD + 4].copy_from_slice(&seed.to_le_bytes());
    fights[o + PACKED_BUILD + 4] = kind;
    fights[o + PACKED_BUILD + 5] = result;
}

#[cfg(test)]
mod tests {
    use super::*;
    use mochi_engine::types::{SkillInst, NO_RELIC};

    #[test]
    fn a_packed_build_comes_back_exact() {
        let mut b = Build { hero: 7, n: 3, ..Default::default() };
        b.relics = [4, 11, NO_RELIC];
        for j in 0..3 {
            b.skills[j] = SkillInst { id: 5 + j as u8, v: j as u8, mark: 1, star: 0, nb: 1, ..Default::default() };
            b.skills[j].bonus[0].t = 9;
            b.skills[j].bonus[0].e = 3;
        }
        assert!(unpack_build(&pack_build(&b)) == b);
    }

    #[test]
    fn the_ring_keeps_the_last_two_and_the_best() {
        let mut c: Card = unsafe { core::mem::zeroed() };
        init(&mut c, 1, Pubkey::default());
        let fights = [0u8; FIGHTS_BYTES];
        let f = |run_no: u32| Finished { slot: 1, run_no, score: 100, secret: [0; 32], vrf: [0; 32], commit: [0; 32], hero: 0, mode: 0, wins: 1, losses: 0, hp: 5, end_day: 1, fought: 1, journal: &[1, 0, 0, 0], fights: &fights };
        record(&mut c, &f(1), true);
        record(&mut c, &f(2), false);
        record(&mut c, &f(3), false);
        assert_eq!((c.recs[0].run_no, c.recs[1].run_no, c.recs[2].run_no), (1, 3, 2));
    }
}
