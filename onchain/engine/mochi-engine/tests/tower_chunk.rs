//! Chunked Tower fights = one-go fights, exactly. Replays every climb of the parity file (MOCHI_TOWER, default
//! ../diff/tower-2k.txt) twice: in one go (climb_floor), and floor by floor with each fight cut into random chunks
//! (random tick counts and random stop() calls), the fight state moved to a fresh 8-aligned byte buffer between
//! chunks as an account would hold it. Every floor's FightOut and the whole ClimbState must be identical.
use mochi_engine::data::{MAX_BONUS, MAX_RELICS};
use mochi_engine::tower::*;
use mochi_engine::tower_fight::{fight_init, fight_out, fight_step, new_sim, sim_in, FightOut, TSIM_SIZE};
use mochi_engine::types::{Bonus, Build, SkillInst, MAX_SKILLS};

fn build_of(v: &[i64]) -> Build {
    let mut b = Build { hero: v[0] as u8, n: v[1] as u8, ..Build::default() };
    for i in 0..MAX_RELICS {
        b.relics[i] = v[3 + i] as u8;
    }
    let base = 3 + MAX_RELICS;
    let per = 5 + 2 * MAX_BONUS;
    for i in 0..MAX_SKILLS {
        let s = &v[base + i * per..base + (i + 1) * per];
        let mut bonus = [Bonus::default(); MAX_BONUS];
        for j in 0..MAX_BONUS {
            bonus[j] = Bonus { t: s[5 + 2 * j] as u8, e: s[6 + 2 * j] as u8 };
        }
        b.skills[i] = SkillInst { id: s[0] as u8, v: s[1] as u8, mark: s[2] as u8, star: s[3] as u8, nb: s[4] as u8, bonus };
    }
    b
}

fn team_of(p: &[Vec<i64>]) -> Team {
    let h = &p[0];
    let mut team = Team { supply_rule: h[5] as u8, ration: h[6], spare_heart: h[7], ..Team::default() };
    for k in 0..3 {
        let s = &p[1][k * 6..k * 6 + 6];
        let kit = &p[2][k * 2..k * 2 + 2];
        team.heroes[k] = TowerHero {
            build: build_of(&p[3 + k]),
            seal: if s[0] == 1 { Some(TowerSeal { line: s[1] as u8, grade_d: s[2] == 1, roll: s[3], late: s[4] == 1, mutated: s[5] == 1 }) } else { None },
            kit_tier: kit[0] as u8,
            kit_line: kit[1] as u8,
            gear: p[2].get(6 + k).copied().unwrap_or(0) as u16,
        };
    }
    team
}

/// an 8-aligned TSIM_SIZE-byte buffer, like account data
fn buffer() -> Vec<u64> {
    vec![0u64; TSIM_SIZE.div_ceil(8)]
}
fn bytes(b: &mut [u64]) -> &mut [u8] {
    unsafe { core::slice::from_raw_parts_mut(b.as_mut_ptr() as *mut u8, TSIM_SIZE) }
}

#[test]
fn chunked_fights_equal_one_go() {
    let path = std::env::var("MOCHI_TOWER").unwrap_or_else(|_| "../diff/tower-2k.txt".into());
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    let mut lcg = 0x2545_F491_4F6C_DD1Du64;
    let mut rnd = |n: u64| {
        lcg = lcg.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (lcg >> 33) % n
    };
    let (mut climbs, mut fights, mut chunks, mut multi) = (0usize, 0usize, 0usize, 0usize);
    for (ci, line) in text.lines().enumerate() {
        let p: Vec<Vec<i64>> = line.split(" | ").map(|s| s.split(' ').map(|x| x.parse().unwrap()).collect()).collect();
        let h = &p[0];
        let (season, day, seed, band, up_to) = (h[0] as u64, h[1] as u64, h[2] as u32, h[3] as u8, h[4] as usize);
        let team = team_of(&p);
        let floors = floors_for(season, day, h.get(8) == Some(&3));
        // one go
        let mut a = climb_start(&team, band, floors[0].gear);
        let mut outs_a: Vec<FightOut> = vec![];
        while let Some(input) = floor_begin(&team, &floors, seed, &mut a, up_to) {
            let r = mochi_engine::tower_fight::tower_fight(&input, None);
            outs_a.push(r);
            floor_end(&team, &floors, &mut a, up_to, &r);
        }
        let mut whole = climb_start(&team, band, floors[0].gear);
        while climb_floor(&team, &floors, seed, &mut whole, up_to, None) {}
        assert_eq!(a, whole, "case {ci}: floor_begin + floor_end differ from climb_floor");
        // in chunks, the state moved between buffers like account data between transactions
        let mut b = climb_start(&team, band, floors[0].gear);
        let mut k = 0;
        while let Some(input) = floor_begin(&team, &floors, seed, &mut b, up_to) {
            let mut acc = buffer();
            {
                let mut s = new_sim();
                fight_init(&mut s, &input);
                let raw = unsafe { core::slice::from_raw_parts(&*s as *const _ as *const u8, TSIM_SIZE) };
                bytes(&mut acc).copy_from_slice(raw);
            }
            let mut n = 0;
            loop {
                n += 1;
                let max_ticks = if rnd(4) == 0 { 0 } else { 1 + rnd(250) as u32 };
                let mut left = if rnd(3) == 0 { 1 + rnd(400) } else { u64::MAX };
                let done = fight_step(sim_in(bytes(&mut acc)), max_ticks, &mut || {
                    left = left.saturating_sub(1);
                    left == 0
                }, None);
                if done {
                    break;
                }
                let mut next = buffer();
                bytes(&mut next).copy_from_slice(bytes(&mut acc));
                acc = next;
            }
            chunks += n;
            if n > 1 {
                multi += 1;
            }
            let r = fight_out(sim_in(bytes(&mut acc)));
            assert_eq!(r, outs_a[k], "case {ci} floor index {k}: chunked fight differs ({n} chunks)");
            floor_end(&team, &floors, &mut b, up_to, &r);
            k += 1;
            fights += 1;
        }
        assert_eq!(b, a, "case {ci}: chunked climb differs");
        assert_eq!(score(&b), score(&a));
        climbs += 1;
    }
    println!("chunked = one go: {climbs} climbs, {fights} floor fights in {chunks} chunks ({multi} fights cut up), TSIM_SIZE {TSIM_SIZE} B");
}

/// the wallets' fight slices on chain were made for exactly this size (climb.rs SLICE_SIZE 8,920 × 3)
#[test]
fn fight_state_fits_the_slices_made_before_equipment() {
    assert_eq!((TSIM_SIZE.div_ceil(3) + 7) / 8 * 8, 8920);
}
