//! The program's heap (src/heap.rs) on the host: fights run on a 32 KiB region managed by the program's allocator, and
//! the same allocation trace is replayed on the old allocator (Solana's bump allocator, which never frees) to show the
//! failure it had. The guided run's training fight is now ONE fight against a fixed bot (lib.rs training_opponent,
//! 2026-12-18); the 8-try search it replaced (up to 9 fights in one instruction, the case that broke the old heap) is
//! kept below as the many-fights workload. No test harness (`harness = false` in Cargo.toml): one thread owns the heap.
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

use mochi_engine::combat::{simulate, NoProbe};
use mochi_engine::types::Build;
use mochi_game::heap::RewindBump;

const LEN: usize = 32 * 1024;
#[repr(C, align(16))]
struct Region(UnsafeCell<[u8; LEN]>);
unsafe impl Sync for Region {}
static R1: Region = Region(UnsafeCell::new([0; LEN]));
static R2: Region = Region(UnsafeCell::new([0; LEN]));
fn start(r: &Region) -> usize {
    r.0.get() as usize
}

/// 0: the system allocator; 1: the program's allocator over R1 (and the trace is recorded)
static MODE: AtomicUsize = AtomicUsize::new(0);
/// the allocation trace while MODE is 1: (kind 1 alloc / 2 free, size, align, index of the block)
static TRACE: [[AtomicUsize; 4]; 4096] = [const { [const { AtomicUsize::new(0) }; 4] }; 4096];
static TN: AtomicUsize = AtomicUsize::new(0);
static LIVE: [AtomicUsize; 4096] = [const { AtomicUsize::new(0) }; 4096];
static BLOCKS: AtomicUsize = AtomicUsize::new(0);

struct Switch;
unsafe impl GlobalAlloc for Switch {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        if MODE.load(SeqCst) == 0 {
            return System.alloc(l);
        }
        let a = RewindBump { start: start(&R1), len: LEN };
        let p = a.alloc(l);
        let b = BLOCKS.fetch_add(1, SeqCst);
        LIVE[b].store(p as usize, SeqCst);
        let t = TN.fetch_add(1, SeqCst);
        for (i, v) in [1, l.size(), l.align(), b].into_iter().enumerate() {
            TRACE[t][i].store(v, SeqCst);
        }
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        let (s, e) = (start(&R1), start(&R1) + LEN);
        if (p as usize) < s || (p as usize) >= e {
            return System.dealloc(p, l);
        }
        RewindBump { start: s, len: LEN }.dealloc(p, l);
        let b = (0..BLOCKS.load(SeqCst)).rev().find(|&b| LIVE[b].load(SeqCst) == p as usize).unwrap_or(usize::MAX);
        let t = TN.fetch_add(1, SeqCst);
        for (i, v) in [2, l.size(), l.align(), b].into_iter().enumerate() {
            TRACE[t][i].store(v, SeqCst);
        }
    }
}
#[global_allocator]
static A: Switch = Switch;

fn reset(r: &Region) {
    unsafe { std::ptr::write_bytes(r.0.get() as *mut u8, 0, 2 * size_of::<usize>()) };
}
/// run `f` with the program's allocator on a fresh R1; returns its result, the peak and the bytes still in use
fn on_program_heap<T: Copy>(f: impl FnOnce() -> T) -> (T, usize, usize) {
    reset(&R1);
    TN.store(0, SeqCst);
    BLOCKS.store(0, SeqCst);
    MODE.store(1, SeqCst);
    let out = f();
    MODE.store(0, SeqCst);
    let a = RewindBump { start: start(&R1), len: LEN };
    (out, unsafe { a.peak() }, unsafe { a.used() })
}
/// replay the recorded trace on the OLD allocator (never frees): the index of the first allocation that fails
/// (None: all fit) and the bytes it would have needed in all
fn replay_on_old_allocator() -> (Option<usize>, usize) {
    reset(&R2);
    let old = RewindBump { start: start(&R2), len: LEN };
    let (mut first_fail, mut need, mut k) = (None, 0usize, 0usize);
    for t in 0..TN.load(SeqCst) {
        let [kind, size, align, _] = [0, 1, 2, 3].map(|i| TRACE[t][i].load(SeqCst));
        if kind != 1 {
            continue; // the old allocator ignores every free
        }
        need += size;
        let p = unsafe { old.alloc(Layout::from_size_align(size, align).unwrap()) };
        if p.is_null() && first_fail.is_none() {
            first_fail = Some(k);
        }
        k += 1;
    }
    (first_fail, need)
}
fn allocs() -> usize {
    (0..TN.load(SeqCst)).filter(|&t| TRACE[t][0].load(SeqCst) == 1).count()
}

/// the REMOVED training search (lib.rs before 2026-12-18): up to 8 bots and seeds, each a fight, the first the player
/// wins is kept; here only as a workload of many fights in one instruction
const OLD_TRIES: usize = 8;
fn old_training_opponent(me: &Build, seed: u32, r: &mut u64) -> (Build, u32) {
    let mut rnd = || {
        *r ^= *r << 13;
        *r ^= *r >> 7;
        *r ^= *r << 17;
        *r
    };
    let mut last = (Build::default(), seed);
    for k in 0..OLD_TRIES {
        let mut b = mochi_engine::data::BOT_BUILDS[0][(rnd() % mochi_engine::data::BOT_K as u64) as usize];
        b.n = b.n.min(1);
        for i in b.n as usize..b.skills.len() {
            b.skills[i] = Default::default();
        }
        let s = if k == 0 { seed } else { rnd() as u32 };
        last = (b, s);
        if simulate(me, &b, s, 1, &mut NoProbe).winner == 0 {
            break;
        }
    }
    last
}
/// the old training fight: the search, then the fight (up to 9 fights in one instruction)
fn training_fight(me: &Build, seed: u32, mut r: u64) -> [i64; 6] {
    let (opp, s) = old_training_opponent(me, seed, &mut r);
    let o = simulate(me, &opp, s, 1, &mut NoProbe);
    [o.winner as i64, o.ticks, o.hp[0], o.hp[1], s as i64, opp.hero as i64]
}
/// a day-1 build with no skill: it loses every try (the four-loss case and worse: all 8)
fn weak(hero: u8) -> Build {
    Build { hero, ..Default::default() }
}
fn tries_lost(me: &Build, seed: u32, mut r: u64) -> usize {
    // the same loop as training_opponent, counting: every try is a fight
    let mut rnd = || {
        r ^= r << 13;
        r ^= r >> 7;
        r ^= r << 17;
        r
    };
    let mut lost = 0;
    for k in 0..OLD_TRIES {
        let mut b = mochi_engine::data::BOT_BUILDS[0][(rnd() % mochi_engine::data::BOT_K as u64) as usize];
        b.n = b.n.min(1);
        for i in b.n as usize..b.skills.len() {
            b.skills[i] = Default::default();
        }
        let s = if k == 0 { seed } else { rnd() as u32 };
        if simulate(me, &b, s, 1, &mut NoProbe).winner == 0 {
            break;
        }
        lost += 1;
    }
    lost
}

fn check(name: &str, ok: bool, detail: String) {
    println!("{} {name}{}", if ok { "ok  " } else { "FAIL" }, if detail.is_empty() { String::new() } else { format!(" · {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

fn main() {
    // 0. the training fight as the program plays it now: a fixed bot (no fight to choose it), then the one fight
    let me = weak(0);
    let ((opp, s), peak0, used0) = on_program_heap(|| mochi_game::training_opponent(0x1234_5678));
    check("training_opponent: no simulation, no allocation", allocs() == 0 && peak0 == 0 && used0 == 0, format!("{} allocations", allocs()));
    check("training_opponent: the fixed bot (day-1 template TRAINING_BOT, first skill only), the VRF seed kept", s == 0x1234_5678 && opp.hero == mochi_engine::data::BOT_BUILDS[0][mochi_game::TRAINING_BOT].hero && opp.n <= 1, format!("hero {}", opp.hero));
    let (_, peak1, used1) = on_program_heap(|| simulate(&me, &opp, s, 1, &mut NoProbe).ticks);
    check("the training callback runs one fight: one state on the heap", allocs() == 1 && peak1 <= 7_600 && used1 == 0, format!("peak {peak1} B"));

    // 1. nine fights in a row (8 lost tries + the fight), the worst case of the training fight
    let me = weak(0);
    let (seed, r) = (0x1234_5678u32, 0x9E37_79B9_7F4A_7C15u64 | 1);
    let lost = tries_lost(&me, seed, r);
    check("old search: a skill-less day-1 build loses all 8 tries (so 9 fights run)", lost == 8, format!("{lost} lost"));
    let reference = training_fight(&me, seed, r); // system allocator: the old program's results
    let (got, peak, used) = on_program_heap(|| training_fight(&me, seed, r));
    let n = allocs();
    check("9 fights in one instruction fit the 32 KiB heap", n == 9, format!("{n} allocations, peak {peak} B of {LEN}"));
    check("peak = one fight state (the blocks are reused)", peak <= 7_600, format!("peak {peak} B"));
    check("nothing left allocated after the fights", used == 0, format!("{used} B"));
    check("same result as with the system allocator (opponent, seed, winner, ticks, HP)", got == reference, format!("{got:?}"));
    let (fail, need) = replay_on_old_allocator();
    check("the OLD allocator (never frees) fails on this trace at the 5th fight", fail == Some(4), format!("first failure at allocation {:?}, it needed {need} B in all", fail.map(|i| i + 1)));

    // 2. four lost tries, then more: a build that wins later is still fine; a sweep of seeds and heroes (worst paths)
    let mut worst = 0usize;
    let mut cases = 0;
    let mut nine = 0;
    for hero in 0..mochi_engine::data::N_HEROES as u8 {
        for k in 0..25u32 {
            let seed = k.wrapping_mul(0x9E37_79B9) ^ 0x5bd1_e995;
            let r = (k as u64).wrapping_mul(0xD6E8_FEB8_6659_FD93) | 1;
            let me = weak(hero);
            let lost = tries_lost(&me, seed, r);
            let reference = training_fight(&me, seed, r);
            let (got, peak, used) = on_program_heap(|| training_fight(&me, seed, r));
            assert_eq!(got, reference, "hero {hero} seed {seed}: the result changed");
            assert_eq!(used, 0);
            assert_eq!(allocs(), lost.min(7) + 2, "hero {hero} seed {seed}: one allocation per fight");
            worst = worst.max(peak);
            cases += 1;
            if lost >= 8 {
                nine += 1;
            }
        }
    }
    check("every hero × 25 seeds: same results, one state per fight, nothing left", true, format!("{cases} training fights, {nine} with all 8 tries lost"));
    // 4 to 7 lost tries, then a won one (the exact case of the bug: the 5th fight and after): a one-skill build like
    // the training bot's own wins about half its tries
    let mut late = 0;
    for k in 0..2_000u32 {
        let mut me = mochi_engine::data::BOT_BUILDS[0][(k % 4) as usize];
        me.n = me.n.min(1);
        for i in me.n as usize..me.skills.len() {
            me.skills[i] = Default::default();
        }
        let seed = k.wrapping_mul(0x85EB_CA6B) ^ 0xC2B2_AE35;
        let r = (k as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let lost = tries_lost(&me, seed, r);
        if !(4..8).contains(&lost) {
            continue;
        }
        let reference = training_fight(&me, seed, r);
        let (got, peak, used) = on_program_heap(|| training_fight(&me, seed, r));
        assert_eq!(got, reference, "seed {seed}: the result changed");
        assert!(peak <= 7_600 && used == 0, "seed {seed}: peak {peak}, left {used}");
        assert_eq!(allocs(), lost + 2);
        let (fail, _) = replay_on_old_allocator();
        assert_eq!(fail, Some(4), "seed {seed}: the old allocator should fail at the 5th fight");
        late += 1;
    }
    check("4 to 7 lost tries then a win: same results, one state; the old allocator failed each of them", late > 0, format!("{late} cases"));
    check("worst peak over the sweep is one fight state", worst <= 7_600, format!("{worst} B"));

    // 3. heap across many fights in one instruction: it stays at one state
    let (_, peak, used) = on_program_heap(|| {
        let mut acc = 0i64;
        for i in 0..64u32 {
            let b = mochi_engine::data::BOT_BUILDS[(i % 20) as usize][(i % 4) as usize];
            acc += simulate(&b, &mochi_engine::data::BOT_BUILDS[19][(i % 4) as usize], i, 10, &mut NoProbe).ticks;
        }
        acc
    });
    check("64 fights in a row: peak one fight state, nothing left", peak <= 7_600 && used == 0, format!("peak {peak} B"));
    println!("heap tests: all passed");
}
