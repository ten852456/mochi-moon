//! Tower parity: replays the TS climbs of diff/tower-gen.mts (MOCHI_TOWER, default ../diff/tower-2k.txt) and checks
//! today's floors, the hash of the full fight state after every tick of every floor, and the climb's result + score.
//! MOCHI_TOWER_DUMP="<case> <floor> <tick> [n]" prints the Rust rows of one floor (compare: tower-gen.mts dump).
use mochi_engine::data::{MAX_BONUS, MAX_RELICS};
use mochi_engine::tower::{climb_floor, climb_start, floors_for, score, Team, TowerHero, TowerSeal};
use mochi_engine::tower_data::TOWER_FLOORS;
use mochi_engine::tower_fight::TProbe;
use mochi_engine::types::{Bonus, Build, SkillInst, MAX_SKILLS};

struct Hasher {
    h: u32,
    ticks: usize,
    keep: Option<Vec<Vec<i64>>>,
}
impl TProbe for Hasher {
    fn row(&mut self, row: &[i64]) {
        for &x in row {
            self.h = (self.h ^ (x as u32)).wrapping_mul(16_777_619);
            self.h = (self.h ^ ((x >> 32) as u32)).wrapping_mul(16_777_619);
        }
        self.ticks += 1;
        if let Some(k) = self.keep.as_mut() {
            k.push(row.to_vec());
        }
    }
}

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

#[test]
fn tower_matches_ts() {
    let path = std::env::var("MOCHI_TOWER").unwrap_or_else(|_| "../diff/tower-2k.txt".into());
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    let dump: Option<Vec<usize>> = std::env::var("MOCHI_TOWER_DUMP").ok().map(|s| s.split(' ').map(|x| x.parse().unwrap()).collect());
    let (mut ok, mut bad, mut fights, mut ticks) = (0usize, 0usize, 0usize, 0usize);
    let mut failures = vec![];
    for (ci, line) in text.lines().enumerate() {
        let p: Vec<Vec<i64>> = line.split(" | ").map(|s| s.split(' ').map(|x| x.parse().unwrap()).collect()).collect();
        let h = &p[0];
        let (season, day, seed, band, up_to) = (h[0] as u64, h[1] as u64, h[2] as u32, h[3] as u8, h[4] as usize);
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
        let want_floors = &p[6];
        let want = &p[7];
        let want_per = &p[8];
        let floors = floors_for(season, day, h.get(8) == Some(&3));
        let mut why = String::new();
        for (k, f) in floors.iter().enumerate() {
            if f.monster as i64 != want_floors[2 * k] || f.modi as i64 != want_floors[2 * k + 1] {
                why = format!("floor {} monster/mod {} {} (TS {} {})", k + 1, f.monster, f.modi, want_floors[2 * k], want_floors[2 * k + 1]);
                break;
            }
        }
        let mut c = climb_start(&team, band, floors[0].gear);
        let mut k = 0;
        while why.is_empty() {
            let keep = dump.as_ref().filter(|d| d[0] == ci && d[1] == k).map(|_| vec![]);
            let mut hs = Hasher { h: 2_166_136_261, ticks: 0, keep };
            if !climb_floor(&team, &floors, seed, &mut c, up_to, Some(&mut hs)) {
                break;
            }
            if let (Some(d), Some(rows)) = (dump.as_ref(), hs.keep.as_ref()) {
                let (tick, n) = (d[2], d.get(3).copied().unwrap_or(1));
                for t in tick.saturating_sub(n).max(1)..=tick.min(rows.len()) {
                    println!("{}", rows[t - 1].iter().map(|x| x.to_string()).collect::<Vec<_>>().join(" "));
                }
            }
            fights += 1;
            ticks += hs.ticks;
            if 2 * k + 1 >= want_per.len() {
                why = format!("Rust fought floor {} more than TS", k + 1);
                break;
            }
            if hs.ticks as i64 != want_per[2 * k] || hs.h as i64 != want_per[2 * k + 1] {
                why = format!("floor index {} (F{}): ticks {} hash {} (TS {} {})", k, floors[k].n, hs.ticks, hs.h, want_per[2 * k], want_per[2 * k + 1]);
                break;
            }
            k += 1;
        }
        if why.is_empty() {
            let got = [c.reached as i64, c.fought as i64, c.used_ration, c.used_heart, score(&c), c.hp[0].max(0), c.hp[1].max(0), c.hp[2].max(0)];
            if got[..] != want[..] {
                why = format!("result {:?} (TS {:?})", got, want);
            }
        }
        if why.is_empty() {
            ok += 1;
        } else {
            bad += 1;
            if failures.len() < 10 {
                failures.push(format!("case {ci}: {why}"));
            }
        }
    }
    let _ = TOWER_FLOORS;
    println!("tower parity: {ok} / {} climbs exact, {fights} floor fights, {ticks} ticks", ok + bad);
    for f in &failures {
        println!("  {f}");
    }
    assert_eq!(bad, 0, "Tower climbs differ from the TS sim");
}
