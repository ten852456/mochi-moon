//! Town differential test: replays every town of engine/diff/farm-gen.mts in Rust and compares, after EVERY action,
//! accepted/rejected and a hash of the whole town (jobs and their clocks, resources, levels, mastery, finds, tickets,
//! days, stamps, eggs, machines, looks owned and worn, pity, monument pour, head start, season rollover).
//! MOCHI_FARM=<file> (default ../diff/farm-2k.txt)
use mochi_engine::farm::*;
use mochi_engine::farm_data::*;
use mochi_engine::rng::Rng;
use mochi_engine::run::SeedHash;

fn fl(o: &mut Vec<i64>, x: f64) {
    let b = x.to_bits();
    o.push((b >> 32) as i64);
    o.push((b & 0xffff_ffff) as i64);
}

/// same layout as farm-gen.mts encodeFarm
pub fn encode(f: &Farm) -> Vec<i64> {
    let mut o = vec![];
    for b in 0..N_B {
        o.push(f.lv[b] as i64);
        o.push(f.job_n[b] as i64);
        for j in 0..f.job_n[b] as usize {
            o.push(f.job_hero[b][j] as i64);
            fl(&mut o, f.since[b][j]);
            let fast = f.job_fast[b][j] != 0;
            o.push(fast as i64);
            fl(&mut o, if fast { f.fast_used[b][j] } else { 0.0 });
            fl(&mut o, if fast { f.fast_cap[b][j] } else { 0.0 });
        }
    }
    o.extend(f.res.iter().copied());
    o.extend([f.owned as i64, f.tickets as i64, f.day as i64, f.casual_runs as i64]);
    o.push((f.flags & F_CASUAL_TICKET != 0) as i64);
    o.push((f.flags & F_CASUAL_EGG != 0) as i64);
    o.push((f.day_flags & DF_CASUAL_EGG3 != 0) as i64);
    o.extend(f.finds.iter().map(|&x| x as i64));
    o.push(f.find_rolls as i64);
    fl(&mut o, f.find_carry);
    o.extend([f.shinies as i64, f.shiny_rolls as i64, f.free as i64, f.crafted as i64, f.stamps as i64, f.stamp_day as i64]);
    o.push(f.season as i64);
    if f.flags & F_ROLLOVER != 0 {
        o.extend([1, f.roll_from as i64, f.roll_to as i64, f.roll_excess, f.roll_tickets as i64]);
        fl(&mut o, f.roll_head);
        o.push(f.roll_damaged as i64);
    } else {
        o.push(0);
    }
    for h in 0..N_HEROES {
        for b in 0..N_B {
            fl(&mut o, f.mastery[h][b]);
        }
    }
    o.extend([f.damaged as i64, f.created_at, (f.flags & F_PASS != 0) as i64, (f.flags & F_FIRST_SHIFT != 0) as i64]);
    let at = f.flags & F_FIRST_SHIFT_AT != 0;
    o.extend([at as i64, if at { f.first_shift_at } else { 0 }, f.fast_heroes as i64]);
    o.push(f.n_eggs as i64);
    for e in 0..f.n_eggs as usize {
        o.extend([f.egg_kind[e] as i64, f.egg_from[e]]);
    }
    o.push(f.machines as i64);
    for m in 0..MACHINES_MAX {
        if f.inc_kind[m] != NO_EGG {
            o.extend([1, f.inc_kind[m] as i64, f.inc_from[m], f.inc_start[m], f.inc_ms[m]]);
        } else {
            o.push(0);
        }
    }
    let cos: Vec<i64> = (0..(N_PARTS * COLOURS) as u16).filter(|&v| f.has_cos(v)).map(|v| v as i64).collect();
    o.push(cos.len() as i64);
    o.extend(cos);
    o.extend([f.pity as i64, f.pity_leg as i64]);
    for h in 0..N_HEROES {
        o.extend(f.wear[h].iter().map(|&x| x as i64));
    }
    fl(&mut o, f.poured);
    o.push(f.poured_season as i64);
    if f.flags & F_HEAD != 0 {
        o.push(1);
        fl(&mut o, f.head_mult);
        o.push(f.head_from);
    } else {
        o.push(0);
    }
    o.push(f.updated_at);
    o
}

fn hash(xs: &[i64]) -> u32 {
    let mut h: u32 = 2_166_136_261;
    for &x in xs {
        h = (h ^ (x as u32)).wrapping_mul(16_777_619);
        h = (h ^ ((x >> 32) as u32)).wrapping_mul(16_777_619);
    }
    h
}

const N_OP_ARGS: [usize; 12] = [2, 1, 1, 1, 1, 1, 2, 1, 0, 1 + N_SLOTS, 2, 0];
/// an out-of-range index from an adversarial case maps to a value that is out of range in Rust too
fn u8a(x: i64) -> u8 {
    if (0..255).contains(&x) { x as u8 } else { 254 }
}

/// farm-gen.mts apply
fn apply(f: &mut Farm, now: i64, code: i64, x: &[i64], seed: u32, k: usize, season: &mut u32) -> bool {
    let mut rng = Rng::new(SeedHash::new().num(seed as u64).str(b"act").num(k as u64).done());
    if code <= 11 {
        let sd = x[N_OP_ARGS[code as usize]];
        let op = match code {
            0 => Op::Send { b: u8a(x[0]), hero: u8a(x[1]) },
            1 => Op::Recall { hero: u8a(x[0]) },
            2 => Op::Collect { b: if x[0] == 255 { NO_B } else { u8a(x[0]) } },
            3 => Op::Craft { n: x[0] },
            4 => Op::Upgrade { b: u8a(x[0]) },
            5 => Op::Unlock { hero: u8a(x[0]) },
            6 => Op::Pour { res: u8a(x[0]), n: x[1] },
            7 => Op::PourFind { id: u8a(x[0]) },
            8 => Op::Repair,
            9 => {
                let mut look = [0u16; N_SLOTS];
                for s in 0..N_SLOTS {
                    look[s] = x[1 + s] as u16;
                }
                Op::Wear { hero: u8a(x[0]), look }
            }
            10 => Op::Incubate { egg: x[0], slot: x[1] },
            _ => Op::BuildMachine,
        };
        let mut c = Ctx { now, scale: 1.0, stardust: sd, season: *season, rng: Some(&mut rng) };
        return f.apply_op(&op, &mut c).is_ok();
    }
    match code {
        12 => {
            let roll = next01(&mut rng);
            let pick = next01(&mut rng);
            f.hatch(x[0], now, 1.0, roll, pick).is_ok()
        }
        13 => {
            f.run_ended(x[0] != 0, x[1], now);
            true
        }
        14 => f.spend_run(now).is_ok(),
        15 => {
            f.start_casual(now);
            true
        }
        16 => {
            let floors: Vec<FloorDrop> = (0..x[0] as usize).map(|i| FloorDrop { n: x[1 + 3 * i], boss: x[2 + 3 * i] != 0, cleared: x[3 + 3 * i] != 0 }).collect();
            f.tower_eggs(&floors, &mut rng, now);
            true
        }
        17 => {
            *season = x[0] as u32;
            let goal = if x[1] < 0 { None } else { Some(x[1] != 0) };
            f.season_rollover(x[0] as u32, goal, now, x[2] as u8)
        }
        _ => panic!("bad code {code}"),
    }
}

#[test]
fn farm_matches_ts_after_every_action() {
    let path = std::env::var("MOCHI_FARM").unwrap_or_else(|_| "../diff/farm-2k.txt".into());
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
    let (mut ok_towns, mut bad_towns, mut actions) = (0, 0, 0usize);
    let mut fails = vec![];
    // MOCHI_FARM_BYTES=<file>: the final Farm bytes of the first 300 towns + their hash, for the TS decoder check
    // (farm-gen.mts bytes <file>: src/web/features/chain/farmBytes.ts must read the Rust layout back exactly)
    let mut dump = String::new();
    for (ci, line) in text.lines().enumerate() {
        let t: Vec<i64> = line.split(' ').map(|x| x.parse().unwrap()).collect();
        let (seed, start) = (t[0] as u32, t[1]);
        let mut f = Farm::new(start);
        let mut bad: Option<String> = None;
        if hash(&encode(&f)) != t[2] as u32 {
            bad = Some(format!("start state {:?}", encode(&f)));
        }
        let mut p = 3;
        let mut k = 0;
        let mut season = 1u32;
        while p < t.len() && bad.is_none() {
            let (now, code, n) = (t[p], t[p + 1], t[p + 2] as usize);
            let args = &t[p + 3..p + 3 + n];
            p += 3 + n;
            let ok = apply(&mut f, now, code, args, seed, k, &mut season);
            let (want_ok, want_h) = (t[p] == 1, t[p + 1] as u32);
            p += 2;
            actions += 1;
            if ok != want_ok || hash(&encode(&f)) != want_h {
                bad = Some(format!("action {k} t {now} code {code} args {args:?}: rust ok {ok} ts ok {want_ok}; rust state {:?}", encode(&f)));
            }
            k += 1;
        }
        if ci < 300 && bad.is_none() {
            let hex: String = f.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
            dump.push_str(&format!("{} {}
", hash(&encode(&f)), hex));
        }
        match bad {
            None => ok_towns += 1,
            Some(m) => {
                bad_towns += 1;
                if fails.len() < 3 {
                    fails.push(format!("town {ci}: {m}"));
                }
            }
        }
    }
    if let Ok(out) = std::env::var("MOCHI_FARM_BYTES") {
        std::fs::write(&out, dump).unwrap();
    }
    println!("towns equal {ok_towns}, different {bad_towns}; actions compared {actions}");
    for m in &fails {
        println!("{m}");
    }
    assert_eq!(bad_towns, 0);
}

#[test]
fn farm_state_is_flat() {
    println!("Farm {} B", FARM_SIZE);
    assert_eq!(FARM_SIZE % 8, 0);
    let f = Farm::new(1_780_000_000_000);
    assert_eq!(Farm::from_bytes(f.as_bytes()), f);
}

#[test]
fn day_strings() {
    // 2026-12-03 = day 20790
    assert_eq!(&day_string(20790), b"2026-12-03");
    assert_eq!(&day_string(0), b"1970-01-01");
    assert_eq!(&day_string(11016), b"2000-02-29");
}
