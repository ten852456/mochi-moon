//! Compute bench helper (ignored by default): native time of every floor of every team of a cases file (fresh HP,
//! full band, the team's gear and supplies, as bench_tower runs it). Writes the heaviest as "case floorIndex ticks ns"
//! lines for onchain/scripts/tower-bench.mts. Native time only ranks the floors; the compute itself is measured on
//! a validator.
//!   MOCHI_SCAN=<cases.txt> MOCHI_SCAN_OUT=<picks.txt> cargo test --release --test tower_scan -- --ignored --nocapture
use mochi_engine::data::{MAX_BONUS, MAX_RELICS};
use mochi_engine::tower::*;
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

/// the team of a tower-gen line (head | seals | kits | b0 | b1 | b2 | ...)
pub fn team_of(p: &[Vec<i64>]) -> Team {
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

#[test]
#[ignore]
fn scan() {
    let path = std::env::var("MOCHI_SCAN").expect("MOCHI_SCAN=<cases.txt>");
    let text = std::fs::read_to_string(&path).unwrap();
    let mut all = vec![];
    let mut ticks_max = 0;
    for (ci, line) in text.lines().enumerate() {
        let p: Vec<Vec<i64>> = line.split(" | ").map(|s| s.split(' ').map(|x| x.parse().unwrap()).collect()).collect();
        let team = team_of(&p);
        let floors = floors_for(p[0][0] as u64, p[0][1] as u64, p[0].get(8) == Some(&3));
        for f in 0..20u8 {
            let mut best = u128::MAX;
            let mut ticks = 0;
            for _ in 0..3 {
                let mut c = climb_start(&team, BAND_FULL, floors[0].gear);
                c.fought = f;
                let t0 = std::time::Instant::now();
                climb_floor(&team, &floors, p[0][2] as u32, &mut c, 20, None);
                best = best.min(t0.elapsed().as_nanos());
                ticks = c.last_ticks;
            }
            ticks_max = ticks_max.max(ticks);
            all.push((best, ci, f, ticks));
        }
    }
    all.sort();
    all.reverse();
    let n: usize = std::env::var("MOCHI_SCAN_N").ok().and_then(|x| x.parse().ok()).unwrap_or(100);
    let out: Vec<String> = all.iter().take(n).map(|x| format!("{} {} {} {}", x.1, x.2, x.3, x.0)).collect();
    if let Ok(o) = std::env::var("MOCHI_SCAN_OUT") {
        std::fs::write(o, out.join("\n") + "\n").unwrap();
    }
    let mut by_ticks = all.clone();
    by_ticks.sort_by_key(|x| std::cmp::Reverse(x.3));
    println!("floors {} heaviest ns {} median ns {} longest fight {} ticks", all.len(), all[0].0, all[all.len() / 2].0, ticks_max);
    println!("longest: {:?}", &by_ticks[..5]);
    for cut in [450i64, 500, 550, 600, 650, 700, 750] {
        let n = all.iter().filter(|x| x.3 > cut).count();
        println!("  fights over {cut} ticks: {n} ({:.3}%)", n as f64 * 100.0 / all.len() as f64);
    }
}
