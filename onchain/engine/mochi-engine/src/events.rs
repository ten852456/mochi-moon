//! The Daily Event (port of src/sim/events.ts): one rule a day for everybody, drawn from the game day. A Casual or
//! Moon Sprint run takes the event of the day it started and keeps it to its end (RunState.event); Ranked and the
//! Tower never get one.
//!
//! A run stores its event in one byte: 0 = none, else `(kind + 1) << 4 | param`, where `param` is the hero of a
//! Hero of the Day ('star') or the line of a Closed Line ('closed'), 0 otherwise.
use crate::combat::EventStart;
use crate::data::*;
use crate::rng::Rng;
use crate::run::SeedHash;
use crate::types::Build;

pub const EV_STAR: u8 = 0;
pub const EV_SHIELD: u8 = 1;
pub const EV_EMBER: u8 = 2;
pub const EV_BLOOM: u8 = 3;
pub const EV_GIANT: u8 = 4;
pub const EV_FURY: u8 = 5;
pub const EV_CLOSED: u8 = 6;
const N_KINDS: usize = EVENT_KINDS.len();
const _: () = assert!(N_KINDS == 7);
// EVENT_KINDS order is the TS order, which these indices assume
const _: () = assert!(EVENT_KINDS[EV_STAR as usize].as_bytes()[0] == b's' && EVENT_KINDS[EV_CLOSED as usize].as_bytes()[0] == b'c');

/// hashSeed(name, n) with a possibly negative n (TS joins numbers in decimal, "-1" for -1)
fn seed_of(name: &[u8], n: i64) -> u32 {
    let h = SeedHash::new().str(name);
    if n < 0 { h.str_neg(-n as u64).done() } else { h.num(n as u64).done() }
}

/// events.ts weekOrder: the raw shuffle of a 7-day block (kind indices)
fn week_order(block: i64) -> [u8; N_KINDS] {
    let mut rng = Rng::new(seed_of(b"daily-event-week", block));
    let mut a = [0u8; N_KINDS];
    for (i, x) in a.iter_mut().enumerate() {
        *x = i as u8;
    }
    let mut i = N_KINDS - 1;
    while i > 0 {
        let j = rng.int(i as u32 + 1) as usize;
        a.swap(i, j);
        i -= 1;
    }
    a
}

/// events.ts eventFor(day), encoded (never 0)
pub fn event_for(day: i64) -> u8 {
    let n = N_KINDS as i64;
    let block = day.div_euclid(n);
    let at = (day - block * n) as usize;
    let mut order = week_order(block);
    if order[0] == week_order(block - 1)[N_KINDS - 1] {
        order.swap(0, 1);
    }
    let kind = order[at];
    let mut rng = Rng::new(seed_of(b"daily-event", day));
    let param = match kind {
        EV_STAR => rng.int(N_HEROES) as u8,
        EV_CLOSED => rng.int(N_LINES) as u8,
        _ => 0,
    };
    ((kind + 1) << 4) | param
}

/// the kind of an encoded event (None = no event)
pub fn kind_of(ev: u8) -> Option<u8> {
    if ev == 0 { None } else { Some((ev >> 4) - 1) }
}

/// events.ts closedLineFor: the line this run may not buy (never the hero's own line)
pub fn closed_line_for(ev: u8, hero: u8) -> Option<u8> {
    if kind_of(ev) != Some(EV_CLOSED) {
        return None;
    }
    let line = ev & 15;
    if HERO_LINE[hero as usize] == line { None } else { Some(line) }
}

/// events.ts sideStart: one side's start state (None = nothing for this side)
fn side_start(ev: u8, b: &Build) -> Option<EventStart> {
    let n = EventStart::NONE;
    Some(match kind_of(ev)? {
        EV_STAR if b.hero == ev & 15 => EventStart { hp_p: EVENT_STAR_HP_P, atk_p: EVENT_STAR_ATK_P, ..n },
        EV_SHIELD => EventStart { shield_p: EVENT_SHIELD_P, ..n },
        EV_EMBER => EventStart { dot_p: EVENT_DOT_P, ..n },
        EV_BLOOM => EventStart { heal_p: EVENT_HEAL_P, ..n },
        EV_GIANT => EventStart { hp_p: EVENT_GIANT_HP_P, ..n },
        EV_FURY => EventStart { atk_p: EVENT_FURY_ATK_P, ..n },
        _ => return None,
    })
}

/// events.ts eventFightOpts: the start states of a fight under this event, None when it changes nothing in the fight
/// (no event, a shop-only event, a Hero of the Day nobody in this fight plays): that fight is then the plain one.
pub fn event_fight(ev: u8, a: &Build, b: &Build) -> Option<[EventStart; 2]> {
    let s = [side_start(ev, a), side_start(ev, b)];
    if s[0].is_none() && s[1].is_none() {
        return None;
    }
    Some([s[0].unwrap_or(EventStart::NONE), s[1].unwrap_or(EventStart::NONE)])
}
