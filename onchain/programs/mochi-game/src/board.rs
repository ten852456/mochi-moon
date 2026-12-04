//! The public board (owner decisions 2026-12-04): a live public leaderboard of each player's best FINISHED Ranked
//! run: name, score, wins, losses and the final build (the top 16 in the Ranking, public on the TEE). Nothing else
//! of a run is published: no fight logs, no opponent builds, no lasting replays.
//!
//! Disclosure rule, enforced by the program: a Ranking row is written only by `finish_run` (`archive`), after the run
//! has ENDED; the pool, which opponents and Scout read, also only ever gets finished runs (archive). While a run goes
//! on, everything about it is in the private Player (owner + session key). The last fight's inputs (`prev`,
//! `last_opp`, `last_seed`, `last_day`) are the replay of that fight for its player: overwritten by the next fight and
//! cleared by `finish_run` and by the next run's start. No instruction logs a build.
use anchor_lang::prelude::*;
use mochi_engine::ghost::{pack, unpack, PACKED};
use mochi_engine::types::{Build, MAX_SKILLS};

/// the leaderboard name: UTF-8, at most this many bytes
pub const NAME_MAX: usize = 48;
/// a build packed as in the ghost journal: hero, n, 3 relics, 8 skills of 7 bytes
pub const PACKED_BUILD: usize = 5 + PACKED * MAX_SKILLS;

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
    // slots past n stay empty, as in the engine's builds
    for j in 0..b.n as usize {
        b.skills[j] = unpack(&o[5 + PACKED * j..5 + PACKED * (j + 1)]);
    }
    b
}

/// A name the board accepts (UTF-8, at most NAME_MAX bytes), copied into `dst`; returns its length.
pub fn put_name(dst: &mut [u8; NAME_MAX], name: &[u8]) -> Result<u8> {
    require!(name.len() <= NAME_MAX && core::str::from_utf8(name).is_ok(), crate::GameError::BadArgs);
    *dst = [0; NAME_MAX];
    dst[..name.len()].copy_from_slice(name);
    Ok(name.len() as u8)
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
    fn names_are_utf8_and_short() {
        let mut n = [0u8; NAME_MAX];
        assert_eq!(put_name(&mut n, "มอนจิ".as_bytes()).unwrap() as usize, "มอนจิ".len());
        assert!(put_name(&mut n, &[0xff, 0xfe]).is_err());
        assert!(put_name(&mut n, &[b'a'; NAME_MAX + 1]).is_err());
    }
}
