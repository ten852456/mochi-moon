//! Matchmaking without seats (docs/UNLIMITED-PLAYERS.md).
//!
//! - `Builds` (["builds", season, owner]): one per wallet, made and paid by the wallet: its last MAX_GHOSTS finished
//!   runs and what they did against others ("While you were away"). PUBLIC on the TEE: finished runs only.
//! - `RunIndex` (["runs", season, rules]): one per rules set, PUBLIC: the newest finished runs, filed ONCE under the
//!   last day they reached. A fight on day d draws only from the lists of days >= d, so every draw is a run that has a
//!   build of day d. The lists are fixed size: a new run drops the oldest of its day. Wallets are not limited.
//!
//! A Solana transaction names its accounts, so the player always learns whose `Builds` a fight may read. One name
//! would show the exact build to prepare against: CANDS wallets are rolled, and the fight's own randomness picks among
//! all their runs that reach the day.
use anchor_lang::prelude::*;
use mochi_engine::ghost::{GhostRef, GhostSet, MAX_GHOSTS};
use mochi_engine::types::Build;

use crate::{GameError, DEF_WON, GHOST_SET, LAYOUT, RULES_CLASSIC, RULES_SPRINT, SIM_VERSION};

pub const BUILDS_MAGIC: u32 = 0x4D42_4C31; // "MBL1"
pub const RUNS_MAGIC: u32 = 0x4D52_4E31; // "MRN1"
/// last days filed (a run that ended later is filed under the last one)
pub const RUN_DAYS: usize = 20;
/// newest runs kept per last day: the most that fits an account made by CPI and copied at undelegation (10,240 B)
pub const RUNS_PER_DAY: usize = 14;
/// wallets rolled for a fight
pub const CANDS: usize = 4;
/// the most the pick accepts (bench: 10)
pub const CANDS_MAX: usize = 10;
pub const DEF_LOG: usize = 4;

#[zero_copy]
#[derive(Default, PartialEq, Eq, Debug)]
pub struct RunRef {
    pub owner: Pubkey,
    pub run_no: u32,
}

#[account(zero_copy)]
pub struct RunIndex {
    pub magic: u32,
    pub season: u32,
    /// runs ever filed
    pub total: u32,
    pub layout: u16,
    pub sim: u16,
    pub rules: u8,
    pub _r: [u8; 3],
    /// runs filed per last day (list d-1 = day d), oldest first
    pub count: [u8; RUN_DAYS],
    pub refs: [[RunRef; RUNS_PER_DAY]; RUN_DAYS],
}
const _: () = assert!(core::mem::size_of::<RunRef>() == 36 && 8 + core::mem::size_of::<RunIndex>() <= 10_240);

/// (`opp_run`: the attacker's run, saved by the same finish_run: what a rematch fights; `n`: the owner's count of
/// results when this one came, what a rematch names; `t`: unix seconds)
/// One result of a wallet's ghost against another player's finished run (names the attacker by wallet)
#[zero_copy]
#[derive(Default)]
pub struct DefEntry {
    pub t: u32,
    pub opp_run: u32,
    pub opp: Pubkey,
    pub n: u16,
    pub day: u8,
    pub flags: u8,
    pub hero: u8,
    pub opp_hero: u8,
    pub _r: [u8; 2],
}

#[account(zero_copy)]
pub struct Builds {
    pub magic: u32,
    pub season: u32,
    pub layout: u16,
    pub sim: u16,
    pub wins: u16,
    pub losses: u16,
    pub owner: Pubkey,
    pub ghosts: [u8; GHOST_SET],
    pub def: [DefEntry; DEF_LOG],
}
const _: () = assert!(core::mem::offset_of!(Builds, ghosts) % 4 == 0 && core::mem::size_of::<DefEntry>() == 48 && 8 + core::mem::size_of::<Builds>() == 1848);

impl Builds {
    pub fn set(&self) -> &GhostSet {
        // integers only, 4-aligned (asserted above), GHOST_SET = size_of::<GhostSet>()
        unsafe { &*(self.ghosts.as_ptr() as *const GhostSet) }
    }
    pub fn set_mut(&mut self) -> &mut GhostSet {
        unsafe { &mut *(self.ghosts.as_mut_ptr() as *mut GhostSet) }
    }
    /// one result into the ring: its number is the count of results after it
    pub fn defense_add(&mut self, mut e: DefEntry) {
        if e.flags & DEF_WON != 0 {
            self.wins = self.wins.saturating_add(1);
        } else {
            self.losses = self.losses.saturating_add(1);
        }
        e.n = self.wins.wrapping_add(self.losses);
        self.def[e.n as usize % DEF_LOG] = e;
    }
}

/// `owner`'s Builds of the season (only init_player writes these fields, from the account's own seeds)
pub fn check_builds(b: &Builds, season: u32, owner: &Pubkey) -> Result<()> {
    require!(b.magic == BUILDS_MAGIC && b.layout == LAYOUT, GameError::BadLayout);
    require!(b.sim == SIM_VERSION as u16, GameError::SimVersion);
    require!(b.season == season && b.owner == *owner, GameError::BadAccount);
    Ok(())
}
/// the season's index of these rules (only init_runs writes these fields)
pub fn check_runs(x: &RunIndex, season: u32, rules: u8) -> Result<()> {
    require!(x.magic == RUNS_MAGIC && x.layout == LAYOUT, GameError::BadLayout);
    require!(x.sim == SIM_VERSION as u16, GameError::SimVersion);
    require!(x.season == season && x.rules == rules_of(rules), GameError::BadAccount);
    Ok(())
}
/// A Builds account read in place, with AccountLoader's checks (owner, discriminator, size)
pub fn view<'a>(acc: &'a AccountInfo) -> Result<core::cell::Ref<'a, Builds>> {
    require_keys_eq!(*acc.owner, crate::ID, GameError::BadAccount);
    let data = acc.try_borrow_data()?;
    let n = core::mem::size_of::<Builds>();
    require!(data.len() >= 8 + n && data[..8] == *Builds::DISCRIMINATOR, GameError::BadAccount);
    Ok(core::cell::Ref::map(data, |d| bytemuck::from_bytes(&d[8..8 + n])))
}
/// `accs` are exactly the Builds of the rolled wallets, in order
pub fn check_cands(cands: &[Pubkey], accs: &[AccountInfo], season: u32) -> Result<()> {
    require!(accs.len() == cands.len(), GameError::WrongOpponent);
    for (o, a) in cands.iter().zip(accs) {
        let b = view(a)?;
        require!(b.owner == *o, GameError::WrongOpponent);
        check_builds(&b, season, o)?;
    }
    Ok(())
}

fn rules_of(r: u8) -> u8 {
    if r == RULES_SPRINT { RULES_SPRINT } else { RULES_CLASSIC }
}
pub fn next(r: &mut u64) -> u64 {
    *r ^= *r << 13;
    *r ^= *r >> 7;
    *r ^= *r << 17;
    *r
}
fn list_of(end_day: u8) -> usize {
    (end_day as usize).clamp(1, RUN_DAYS) - 1
}

impl RunIndex {
    /// File a finished run under its last day; a full day drops its oldest run.
    pub fn add(&mut self, end_day: u8, run: RunRef) {
        let d = list_of(end_day);
        let mut n = self.count[d] as usize;
        if n == RUNS_PER_DAY {
            self.refs[d].copy_within(1.., 0);
            n -= 1;
        }
        self.refs[d][n] = run;
        self.count[d] = n as u8 + 1;
        self.total = self.total.wrapping_add(1);
    }
    /// Take a run out (its owner's `Builds` no longer keeps it). False: it had already been dropped.
    pub fn remove(&mut self, end_day: u8, run: &RunRef) -> bool {
        let d = list_of(end_day);
        let n = self.count[d] as usize;
        let Some(i) = self.refs[d][..n].iter().position(|x| x == run) else { return false };
        self.refs[d].copy_within(i + 1..n, i);
        self.refs[d][n - 1] = RunRef::default();
        self.count[d] = n as u8 - 1;
        true
    }
    /// The `k`-th run that reached `day` (over the lists of days >= `day`)
    fn at(&self, day: u8, mut k: usize) -> &RunRef {
        for d in list_of(day)..RUN_DAYS {
            let n = self.count[d] as usize;
            if k < n {
                return &self.refs[d][k];
            }
            k -= n;
        }
        &self.refs[RUN_DAYS - 1][0]
    }
    pub fn reaching(&self, day: u8) -> usize {
        self.count[list_of(day)..].iter().map(|&c| c as usize).sum()
    }
    /// Up to `out.len()` different wallets, never `me`, each with a run that reached `day`: random draws, then a walk
    /// from a random run, so a wallet that exists is always found. Returns how many.
    pub fn roll(&self, day: u8, me: &Pubkey, seed: u64, out: &mut [Pubkey]) -> usize {
        let total = self.reaching(day);
        let (mut n, mut r) = (0, seed | 1);
        if total == 0 {
            return 0;
        }
        for _ in 0..out.len() * 2 {
            if n == out.len() {
                return n;
            }
            let o = self.at(day, (next(&mut r) % total as u64) as usize).owner;
            if o != *me && !out[..n].contains(&o) {
                out[n] = o;
                n += 1;
            }
        }
        let (first, start) = (list_of(day), (next(&mut r) % total as u64) as usize);
        for pass in 0..2 {
            let mut k = 0;
            for d in first..RUN_DAYS {
                for x in &self.refs[d][..self.count[d] as usize] {
                    if n == out.len() {
                        return n;
                    }
                    if (k >= start) == (pass == 0) && x.owner != *me && !out[..n].contains(&x.owner) {
                        out[n] = x.owner;
                        n += 1;
                    }
                    k += 1;
                }
            }
        }
        n
    }
}

/// Keep a finished run: into the wallet's `Builds`, and into the index of its rules; the runs `Builds` evicted for it
/// leave their index, so the index never names a run that is gone. `other` = the other rules' index (an evicted run
/// may be of either).
pub fn keep_run(b: &mut Builds, own: &mut RunIndex, other: &mut RunIndex, run_no: u32, hero: u8, end_day: u8, journal: &[u8], rules: u8) {
    let owner = b.owner;
    let before: [GhostRef; MAX_GHOSTS] = b.set().refs;
    b.set_mut().add_rules(run_no, hero, end_day, journal, rules);
    for old in before.iter().filter(|g| g.live == 1) {
        if !b.set().refs.iter().any(|g| g.live == 1 && g.run_no == old.run_no) {
            let ix = if rules_of(old.rules) == rules_of(rules) { &mut *own } else { &mut *other };
            ix.remove(old.end_day, &RunRef { owner, run_no: old.run_no });
        }
    }
    own.add(end_day, RunRef { owner, run_no });
}

/// the `seen` filter's bit of a run: (wallet, run number) mixed to 0..63
pub fn seen_bit(owner: &Pubkey, run_no: u32) -> u8 {
    let w = u64::from_le_bytes(owner.as_ref()[..8].try_into().unwrap());
    ((w ^ (run_no as u64) << 32).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 58) as u8
}

pub struct Pick {
    /// which candidate, its run
    pub cand: usize,
    pub run_no: u32,
    pub build: Build,
    /// every run had been met: their marks were cleared
    pub reset: bool,
}

/// One run among all the candidates' runs of these rules that reached `day`, unmet ones first. None: a bot.
/// `avoid`: runs of another hero only, when there are any (a duel's avoidMirror).
pub fn pick(cands: &[&Builds], me: &Pubkey, rules: u8, day: u8, avoid: Option<u8>, seen: &mut u64, r: &mut u64) -> Option<Pick> {
    let mut found = [(0u8, 0u8, 0u8); CANDS_MAX * MAX_GHOSTS];
    let (mut n, mut fresh) = (0usize, 0usize);
    for (i, b) in cands.iter().take(CANDS_MAX).enumerate() {
        if b.owner == *me {
            continue;
        }
        for (k, g) in b.set().refs.iter().enumerate() {
            if g.live == 1 && g.end_day >= day && rules_of(g.rules) == rules_of(rules) && avoid != Some(g.hero) {
                let bit = seen_bit(&b.owner, g.run_no);
                found[n] = (i as u8, k as u8, bit);
                n += 1;
                fresh += (*seen >> bit & 1 == 0) as usize;
            }
        }
    }
    if n == 0 {
        return if avoid.is_some() { pick(cands, me, rules, day, None, seen, r) } else { None };
    }
    let reset = fresh == 0;
    if reset {
        for f in &found[..n] {
            *seen &= !(1u64 << f.2);
        }
        fresh = n;
    }
    let k = (next(r) % fresh as u64) as usize;
    let s = *seen;
    let &(i, slot, bit) = found[..n].iter().filter(|f| s >> f.2 & 1 == 0).nth(k)?;
    *seen |= 1 << bit;
    let set = cands[i as usize].set();
    Some(Pick { cand: i as usize, run_no: set.refs[slot as usize].run_no, build: set.build(slot as usize, day), reset })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use mochi_engine::data::{BOT_BUILDS, BOT_DAYS, BOT_K};
    use mochi_engine::ghost::journal_day;

    pub fn key(i: u32) -> Pubkey {
        let mut k = [7u8; 32];
        k[..4].copy_from_slice(&i.to_le_bytes());
        Pubkey::new_from_array(k)
    }
    pub fn index(rules: u8) -> Box<RunIndex> {
        let mut x: Box<RunIndex> = Box::new(bytemuck::Zeroable::zeroed());
        x.magic = RUNS_MAGIC;
        x.rules = rules;
        x
    }
    pub fn builds(owner: Pubkey) -> Box<Builds> {
        let mut b: Box<Builds> = Box::new(bytemuck::Zeroable::zeroed());
        b.magic = BUILDS_MAGIC;
        b.owner = owner;
        b
    }
    /// a journal whose build changes every day; `v` varies the builds
    pub fn journal(end: u8, v: usize) -> (u8, Vec<u8>, Vec<Build>) {
        let hero = BOT_BUILDS[0][v % BOT_K].hero;
        let (mut out, mut w, mut days) = (vec![0u8; 2048], 0, vec![]);
        let mut prev = Build { hero, ..Default::default() };
        for d in 1..=end {
            let mut b = BOT_BUILDS[(d as usize).min(BOT_DAYS) - 1][(v + d as usize) % BOT_K];
            b.hero = hero;
            w += journal_day(d, &prev, &b, &mut out[w..]);
            days.push(b);
            prev = b;
        }
        out.truncate(w);
        (hero, out, days)
    }

    #[test]
    fn a_day_8_fight_draws_only_runs_that_reached_day_8() {
        let mut x = index(0);
        for (day, n) in [(5u8, 14u32), (8, 6), (10, 4), (13, 2)] {
            for i in 0..n {
                x.add(day, RunRef { owner: key(day as u32 * 100 + i), run_no: 1 });
            }
        }
        assert_eq!(x.reaching(8), 12);
        let mut hits = std::collections::BTreeMap::new();
        for s in 0..60_000u64 {
            let mut o = [Pubkey::default(); 1];
            assert_eq!(x.roll(8, &key(1), s.wrapping_mul(0x9E37_79B9_7F4A_7C15), &mut o), 1);
            *hits.entry(u32::from_le_bytes(o[0].as_ref()[..4].try_into().unwrap())).or_insert(0) += 1;
        }
        assert_eq!(hits.len(), 12, "every run that reached day 8, no other: {hits:?}");
        assert!(hits.keys().all(|k| *k >= 800));
        assert!(hits.values().all(|c| (4_500..=5_500).contains(c)), "about 5,000 each: {hits:?}");
    }

    #[test]
    fn a_wallet_that_reached_the_day_is_always_found_and_never_me() {
        let mut x = index(0);
        for i in 0..13 {
            x.add(9, RunRef { owner: key(1), run_no: i });
        }
        let mut o = [Pubkey::default(); CANDS];
        assert_eq!(x.roll(9, &key(1), 5, &mut o), 0, "only my own runs");
        assert_eq!(x.roll(10, &key(2), 5, &mut o), 0, "nobody reached day 10");
        x.add(9, RunRef { owner: key(2), run_no: 1 });
        for s in 0..5_000 {
            assert_eq!(x.roll(3, &key(1), s, &mut o), 1);
            assert_eq!(o[0], key(2));
        }
        for i in 3..9 {
            x.add(12, RunRef { owner: key(i), run_no: 1 });
        }
        for s in 0..5_000 {
            assert_eq!(x.roll(3, &key(1), s, &mut o), CANDS);
            assert!((0..CANDS).all(|i| o[i] != key(1) && !o[..i].contains(&o[i])));
        }
    }

    #[test]
    fn a_full_day_drops_its_oldest_run_and_ten_thousand_wallets_fit() {
        let mut x = index(0);
        for i in 0..10_000 {
            x.add((i % 25) as u8, RunRef { owner: key(i), run_no: 1 });
        }
        assert_eq!(x.total, 10_000);
        assert!(x.count.iter().all(|&c| c as usize == RUNS_PER_DAY));
        assert_eq!(x.refs[7][RUNS_PER_DAY - 1].owner, key(9_983), "the newest day-8 run is kept, last");
        assert_eq!(x.refs[7][0].owner, key(9_983 - 25 * 13));
    }

    #[test]
    fn the_index_names_exactly_the_runs_the_wallets_still_keep() {
        let (mut c, mut s) = (index(RULES_CLASSIC), index(RULES_SPRINT));
        let mut b = builds(key(3));
        for run in 1..=60u32 {
            let end = 1 + (run * 7 % 20) as u8;
            let rules = if run % 3 == 0 { RULES_SPRINT } else { RULES_CLASSIC };
            let (hero, j, _) = journal(end, run as usize);
            let (own, other) = if rules == RULES_SPRINT { (&mut s, &mut c) } else { (&mut c, &mut s) };
            keep_run(&mut b, own, other, run, hero, end, &j, rules);
            let live: Vec<_> = b.set().refs.iter().filter(|g| g.live == 1).collect();
            assert_eq!(c.reaching(1) + s.reaching(1), live.len());
            for g in live {
                let x = if g.rules == RULES_SPRINT { &s } else { &c };
                let d = g.end_day as usize - 1;
                assert!(x.refs[d][..x.count[d] as usize].contains(&RunRef { owner: key(3), run_no: g.run_no }));
            }
        }
    }

    #[test]
    fn the_pick_is_the_runs_build_of_that_day_of_its_rules_and_not_mine() {
        let (hero, j, days) = journal(12, 1);
        let mut b = builds(key(2));
        b.set_mut().add_rules(4, hero, 12, &j, RULES_CLASSIC);
        let mut mine = builds(key(1));
        mine.set_mut().add_rules(5, hero, 12, &j, RULES_CLASSIC);
        for day in 1..=12u8 {
            let p = pick(&[&mine, &b], &key(1), RULES_CLASSIC, day, None, &mut 0, &mut 77).unwrap();
            assert_eq!((p.cand, p.run_no), (1, 4));
            assert!(p.build == days[day as usize - 1], "day {day}: the build of that day");
        }
        assert!(pick(&[&b], &key(1), RULES_CLASSIC, 13, None, &mut 0, &mut 77).is_none());
        assert!(pick(&[&b], &key(1), RULES_SPRINT, 3, None, &mut 0, &mut 77).is_none());
        assert!(pick(&[&mine], &key(1), RULES_CLASSIC, 3, None, &mut 0, &mut 77).is_none());
        assert!(pick(&[], &key(1), RULES_CLASSIC, 3, None, &mut 0, &mut 77).is_none());
    }

    #[test]
    fn unmet_runs_come_first_and_met_ones_return_only_when_none_is_left() {
        let mut all = vec![];
        for w in 0..4u32 {
            let mut b = builds(key(50 + w));
            let (hero, j, _) = journal(6, w as usize);
            b.set_mut().add_rules(w + 1, hero, 6, &j, RULES_CLASSIC);
            all.push(b);
        }
        let bits: std::collections::BTreeSet<_> = (0..4).map(|w| seen_bit(&key(50 + w), w + 1)).collect();
        assert_eq!(bits.len(), 4, "this test needs four different bits");
        let c: Vec<&Builds> = all.iter().map(|b| &**b).collect();
        let (mut seen, mut r, mut met) = (0u64, 9u64, std::collections::BTreeSet::new());
        for i in 0..5 {
            let p = pick(&c, &key(1), RULES_CLASSIC, 4, None, &mut seen, &mut r).unwrap();
            assert_eq!(p.reset, i == 4);
            assert_eq!(met.insert(p.cand), i < 4);
        }
    }

    #[test]
    fn the_defense_ring_keeps_the_newest() {
        let mut b = builds(key(1));
        for i in 1..=10u32 {
            b.defense_add(DefEntry { t: i, flags: if i % 3 == 0 { DEF_WON } else { 0 }, ..Default::default() });
        }
        assert_eq!((b.wins, b.losses), (3, 7));
        let mut t: Vec<_> = b.def.iter().map(|e| (e.t, e.n)).collect();
        t.sort();
        assert_eq!(t, [(7, 7), (8, 8), (9, 9), (10, 10)]);
    }

    #[test]
    fn a_duel_avoids_the_same_hero_only_when_it_can() {
        let mut b = builds(key(2));
        let (_, j, _) = journal(6, 0);
        b.set_mut().add_rules(1, 3, 6, &j, RULES_CLASSIC);
        assert_eq!(pick(&[&b], &key(1), RULES_CLASSIC, 2, Some(3), &mut 0, &mut 5).unwrap().run_no, 1, "no other hero");
        b.set_mut().add_rules(2, 4, 6, &j, RULES_CLASSIC);
        assert!((1..500u64).all(|s| pick(&[&b], &key(1), RULES_CLASSIC, 2, Some(3), &mut 0, &mut (s * 2 + 1)).unwrap().run_no == 2));
    }

    #[test]
    fn another_seasons_or_layouts_accounts_are_refused() {
        let (mut b, mut x) = (builds(key(1)), index(RULES_SPRINT));
        (b.season, b.layout, b.sim) = (9, LAYOUT, SIM_VERSION as u16);
        (x.season, x.layout, x.sim) = (9, LAYOUT, SIM_VERSION as u16);
        assert!(check_builds(&b, 9, &key(1)).is_ok() && check_runs(&x, 9, RULES_SPRINT).is_ok());
        assert!(check_builds(&b, 10, &key(1)).is_err() && check_builds(&b, 9, &key(2)).is_err());
        assert!(check_runs(&x, 10, RULES_SPRINT).is_err() && check_runs(&x, 9, RULES_CLASSIC).is_err());
        b.layout = 8;
        x.layout = 8;
        assert!(check_builds(&b, 9, &key(1)).is_err() && check_runs(&x, 9, RULES_SPRINT).is_err());
    }

    /// The accounts bench_match / bench_keep read, as solana-test-validator --account-dir files:
    /// BENCH_ACCOUNTS=<dir> cargo test -p mochi-game --lib write_bench_accounts -- --ignored
    #[test]
    #[ignore]
    fn write_bench_accounts() {
        let dir = std::env::var("BENCH_ACCOUNTS").unwrap();
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        let put = |name: &str, disc: &[u8], body: &[u8]| std::fs::write(format!("{dir}/{name}.hex"), hex(disc) + &hex(body)).unwrap();
        let (mut c, s) = (index(RULES_CLASSIC), index(RULES_SPRINT));
        let mut kept = vec![];
        for w in 0..60u32 {
            let mut b = builds(key(1000 + w));
            for run in 1..=5 {
                let (hero, j, _) = journal(16, (w + run) as usize);
                // five long runs do not fit the arena: end days 8..16 as in real sets
                let (hero, j) = if run < 4 { let (h, j, _) = journal(8, (w + run) as usize); (h, j) } else { (hero, j) };
                let end = if run < 4 { 8 } else { 16 };
                b.set_mut().add_rules(run, hero, end, &j, RULES_CLASSIC);
            }
            kept.push(b);
        }
        for i in 0..RUN_DAYS * RUNS_PER_DAY {
            c.add((i % RUN_DAYS) as u8 + 1, RunRef { owner: key(1000 + (i as u32 * 7) % 60), run_no: 1 + i as u32 % 5 });
        }
        std::fs::write(format!("{dir}/journal-8.txt"), hex(&journal(8, 2).1)).unwrap();
        put("index-classic", RunIndex::DISCRIMINATOR, bytemuck::bytes_of(&*c));
        // the slowest roll: a full index with fewer wallets than candidates wanted (every run is walked)
        let mut few = index(RULES_CLASSIC);
        for i in 0..RUN_DAYS * RUNS_PER_DAY {
            few.add((i % RUN_DAYS) as u8 + 1, RunRef { owner: key(1000 + i as u32 % 3), run_no: 1 });
        }
        put("index-few", RunIndex::DISCRIMINATOR, bytemuck::bytes_of(&*few));
        put("index-sprint", RunIndex::DISCRIMINATOR, bytemuck::bytes_of(&*s));
        for (i, b) in kept.iter().enumerate() {
            put(&format!("builds-{i:02}"), Builds::DISCRIMINATOR, bytemuck::bytes_of(&**b));
        }
    }
}
