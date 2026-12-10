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

// ---------- player names: "name#1A2B", the name chosen once, the #tag unique with it (claim_name) ----------
/// the chosen part of a name: what is left of NAME_MAX after "#" and 4 hex digits
pub const NAME_BASE_MAX: usize = NAME_MAX - 5;

/// A name a player may choose: 1..=NAME_BASE_MAX bytes of UTF-8, no '#', no control character, no invisible or
/// direction character (a name could otherwise look exactly like another player's), no space at either end.
pub fn check_base_name(name: &[u8]) -> bool {
    let Ok(s) = core::str::from_utf8(name) else { return false };
    !s.is_empty() && name.len() <= NAME_BASE_MAX && s.trim() == s && !s.chars().any(|c| c == '#' || c.is_control() || invisible(c))
}

/// zero-width and bidi format characters (the web client's nameProblem refuses the same list)
pub fn invisible(c: char) -> bool {
    matches!(c as u32, 0x00AD | 0x034F | 0x061C | 0x115F | 0x1160 | 0x17B4 | 0x17B5 | 0x180B..=0x180F | 0x200B..=0x200F | 0x202A..=0x202E | 0x2060..=0x206F | 0x3164 | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0 | 0xFFF0..=0xFFF8 | 0xE0000..=0xE0FFF)
}

/// What a name is unique under: sha256 of it with ASCII letters in lower case ("Mochi" and "mochi" are one name; Thai
/// has no case). The NameClaim address is ["name", this, tag].
pub fn name_key(name: &[u8]) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[&name.to_ascii_lowercase()]).to_bytes()
}

/// "name#1A2B" (the tag as 4 upper-case hex digits) in a board name buffer; returns it and its length.
pub fn tagged(name: &[u8], tag: u16) -> ([u8; NAME_MAX], u8) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = [0u8; NAME_MAX];
    let n = name.len().min(NAME_BASE_MAX);
    out[..n].copy_from_slice(&name[..n]);
    out[n] = b'#';
    for i in 0..4 {
        out[n + 1 + i] = HEX[((tag >> (12 - 4 * i)) & 0xf) as usize];
    }
    (out, (n + 5) as u8)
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

    #[test]
    fn a_name_with_its_tag() {
        let (b, n) = tagged(b"Mochi", 0x1a2b);
        assert_eq!(&b[..n as usize], b"Mochi#1A2B");
        let (b, n) = tagged("มอนจิ".as_bytes(), 1);
        assert_eq!(core::str::from_utf8(&b[..n as usize]).unwrap(), "มอนจิ#0001");
        let (b, n) = tagged(&[b'x'; NAME_BASE_MAX], 0xffff);
        assert_eq!(n as usize, NAME_MAX);
        assert!(b.ends_with(b"#FFFF"));
    }

    #[test]
    fn names_a_player_may_choose() {
        assert!(check_base_name(b"Mochi"));
        assert!(check_base_name("มอนจิ 2".as_bytes()));
        assert!(!check_base_name(b""));
        assert!(!check_base_name("Mochi\u{200B}".as_bytes()), "zero-width space");
        assert!(!check_base_name("Mo\u{202E}chi".as_bytes()), "right-to-left override");
        assert!(!check_base_name("\u{FEFF}Mochi".as_bytes()), "byte order mark");
        assert!(!check_base_name(b"a#b"));
        assert!(!check_base_name(b" Mochi"));
        assert!(!check_base_name(b"Mo\nchi"));
        assert!(!check_base_name(&[0xff, 0xfe]));
        assert!(!check_base_name(&[b'a'; NAME_BASE_MAX + 1]));
        assert!(check_base_name(&[b'a'; NAME_BASE_MAX]));
    }

    #[test]
    fn one_name_whatever_the_case() {
        assert_eq!(name_key(b"Mochi"), name_key(b"mOCHI"));
        assert_ne!(name_key(b"Mochi"), name_key(b"Mochi2"));
    }
}
